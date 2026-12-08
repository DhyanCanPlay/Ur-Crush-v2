const test = require('node:test');
const assert = require('node:assert/strict');
const {
  ButtonStyle,
  Collection,
  MessageFlags,
  OverwriteType,
  PermissionFlagsBits,
  PermissionsBitField
} = require('discord.js');

const prevOwnerId = process.env.OWNER_ID;
process.env.OWNER_ID = 'bot-owner-999';
delete require.cache[require.resolve('../../config')];
delete require.cache[require.resolve('../../utils/permissions')];

// Replace database module before loading tempVoice/panel so no Postgres pool is opened.
const databasePath = require.resolve('../../data/database');
const storedRows = new Map();

require.cache[databasePath] = {
  id: databasePath,
  filename: databasePath,
  loaded: true,
  exports: {
    getGuildConfig: async () => null,
    saveGuildConfig: async () => {},
    getTempVoiceChannel: async (channelId) => {
      const row = storedRows.get(channelId);
      return row ? structuredClone(row) : null;
    },
    listTempVoiceChannels: async () =>
      [...storedRows.values()].map((row) => structuredClone(row)),
    saveTempVoiceChannel: async (record) => {
      storedRows.set(record.channelId, structuredClone(record));
    },
    updateTempVoicePanelMessage: async (channelId, panelMessageId) => {
      const row = storedRows.get(channelId);
      if (!row) return false;
      row.panelMessageId = panelMessageId ?? null;
      return true;
    },
    deleteTempVoiceChannel: async (channelId) => {
      storedRows.delete(channelId);
    }
  }
};

const { clearTempVcCache, getTempVc, saveTempVc } = require('../../data/tempVoice');
const E = require('../../emoji');
const {
  buildPanelPayload,
  handleTempVcInteraction,
  checkRenameAllowance,
  recordRename,
  clearRenameHistory
} = require('./panel');

function makeRecord(overrides = {}) {
  return {
    channelId: 'vc-1',
    guildId: 'guild-1',
    ownerId: 'owner-1',
    panelMessageId: 'panel-msg-1',
    locked: false,
    hidden: false,
    voiceStatus: null,
    createdAt: new Date('2026-12-08T00:00:00.000Z'),
    ...overrides
  };
}

function inspectV2Panel(payload) {
  assert.equal(payload.embeds, undefined);
  assert.equal(payload.flags, MessageFlags.IsComponentsV2);
  assert.equal(payload.components.length, 1);
  const container = payload.components[0].toJSON();
  assert.equal(container.type, 17);
  const texts = container.components.filter((c) => c.type === 10).map((c) => c.content);
  const rows = container.components.filter((c) => c.type === 1).map((r) => r.components);
  const buttons = rows.flat().filter((c) => c.type === 2);
  const selects = rows.flat().filter((c) => c.type === 3);
  return { container, texts, joinedText: texts.join('\n'), rows, buttons, selects };
}

function makeMember({
  id,
  bot = false,
  permissions = [],
  voiceChannelId = null,
  disconnectError = null,
  dmError = null
}) {
  const disconnectCalls = [];
  const dmMessages = [];
  return {
    id,
    user: { id, bot },
    permissions: new PermissionsBitField(permissions),
    dmMessages,
    send: async (payload) => {
      if (dmError) throw dmError;
      dmMessages.push(payload);
      return { id: `dm-${id}` };
    },
    voice: {
      channelId: voiceChannelId,
      disconnectCalls,
      disconnect: async (reason) => {
        disconnectCalls.push(reason);
        if (disconnectError) throw disconnectError;
      }
    }
  };
}

function makeGuild({
  id = 'guild-1',
  name = 'Test Server',
  channels = [],
  cachedMembers = [],
  fetchedMembers = [],
  voiceStates = []
} = {}) {
  const fetchMap = new Map(fetchedMembers.map((m) => [m.id, m]));
  return {
    id,
    name,
    voiceStates: {
      cache: new Collection(voiceStates.map((vs) => [vs.id, vs]))
    },
    channels: {
      cache: new Collection(channels.map((c) => [c.id, c]))
    },
    members: {
      cache: new Collection(cachedMembers.map((m) => [m.id, m])),
      fetch: async (userId) => fetchMap.get(userId) || null
    }
  };
}

function makeChannel({
  id = 'vc-1',
  name = "Owner's VC",
  userLimit = 0,
  guild = null,
  panelMessageId = 'panel-msg-1',
  fetchError = null,
  setNameError = null,
  setUserLimitError = null,
  overwriteEditError = null,
  createInviteError = null,
  restPutError = null,
  events = null
} = {}) {
  const setNameCalls = [];
  const setUserLimitCalls = [];
  const overwriteEdits = [];
  const panelEdits = [];
  const inviteCalls = [];
  const restPutCalls = [];

  const panelMessage = {
    id: panelMessageId,
    edit: async (payload) => {
      panelEdits.push(payload);
      return panelMessage;
    }
  };

  const channel = {
    id,
    name,
    userLimit,
    guild: guild || { id: 'guild-1', name: 'Test Server' },
    client: {
      rest: {
        put: async (route, options) => {
          restPutCalls.push({ route, options });
          if (restPutError) throw restPutError;
          return {};
        }
      }
    },
    setNameCalls,
    setUserLimitCalls,
    overwriteEdits,
    panelEdits,
    inviteCalls,
    restPutCalls,
    setName: async (nextName) => {
      if (events) events.push('setName');
      setNameCalls.push(nextName);
      if (setNameError) throw setNameError;
      channel.name = nextName;
      return channel;
    },
    setUserLimit: async (nextLimit) => {
      if (events) events.push('setUserLimit');
      setUserLimitCalls.push(nextLimit);
      if (setUserLimitError) throw setUserLimitError;
      channel.userLimit = nextLimit;
      return channel;
    },
    createInvite: async (options) => {
      inviteCalls.push(options);
      if (createInviteError) throw createInviteError;
      return { code: 'abc123', url: 'https://discord.gg/abc123' };
    },
    permissionOverwrites: {
      edit: async (targetId, perms, options) => {
        if (overwriteEditError) throw overwriteEditError;
        overwriteEdits.push({ id: targetId, perms, options });
      }
    },
    messages: {
      cache: new Collection(),
      fetch: async (msgId) => {
        if (fetchError) throw fetchError;
        return msgId === panelMessageId ? panelMessage : null;
      }
    }
  };

  return channel;
}

function makeInteraction({
  customId,
  userId = 'owner-1',
  permissions = [],
  kind = 'button',
  fields = {},
  values = [],
  guild = null,
  clientUserId = 'bot-1',
  rest = null,
  events = null
}) {
  const calls = [];
  const interaction = {
    customId,
    user: { id: userId },
    memberPermissions: new PermissionsBitField(permissions),
    guild,
    client: { user: { id: clientUserId }, rest },
    values,
    deferred: false,
    replied: false,
    calls,
    fields: {
      getTextInputValue: (key) => fields[key]
    },
    isButton: () => kind === 'button',
    isUserSelectMenu: () => kind === 'select',
    isStringSelectMenu: () => kind === 'stringSelect',
    isModalSubmit: () => kind === 'modal',
    reply: async (payload) => {
      if (interaction.deferred || interaction.replied) {
        throw new Error('Interaction has already been acknowledged.');
      }
      interaction.replied = true;
      if (events) events.push('reply');
      calls.push({ type: 'reply', payload });
    },
    deferUpdate: async () => {
      if (interaction.deferred || interaction.replied) {
        throw new Error('Interaction has already been acknowledged.');
      }
      interaction.deferred = true;
      if (events) events.push('deferUpdate');
      calls.push({ type: 'deferUpdate' });
    },
    deferReply: async (payload) => {
      if (interaction.deferred || interaction.replied) {
        throw new Error('Interaction has already been acknowledged.');
      }
      interaction.deferred = true;
      if (events) events.push('deferReply');
      calls.push({ type: 'deferReply', payload });
    },
    editReply: async (payload) => {
      if (!interaction.deferred && !interaction.replied) {
        throw new Error('Interaction has not been deferred or replied to.');
      }
      if (events) events.push('editReply');
      calls.push({ type: 'editReply', payload });
    },
    followUp: async (payload) => {
      if (!interaction.deferred && !interaction.replied) {
        throw new Error('Interaction has not been deferred or replied to.');
      }
      if (events) events.push('followUp');
      calls.push({ type: 'followUp', payload });
    },
    showModal: async (modal) => {
      if (interaction.deferred || interaction.replied) {
        throw new Error('Cannot showModal after interaction was already acknowledged.');
      }
      interaction.replied = true;
      if (events) events.push('showModal');
      calls.push({ type: 'showModal', modal });
    }
  };
  return interaction;
}

test.beforeEach(() => {
  storedRows.clear();
  clearTempVcCache();
  clearRenameHistory('vc-1');
  clearRenameHistory('vc-2');
});

test.after(() => {
  if (prevOwnerId === undefined) delete process.env.OWNER_ID;
  else process.env.OWNER_ID = prevOwnerId;
});

test('buildPanelPayload renders Components V2 Container with metadata, 10 buttons, and preset select', () => {
  const unlockedRecord = makeRecord({ channelId: 'vc-1', ownerId: 'owner-1', locked: false, hidden: false });
  const channel = makeChannel({ id: 'vc-1', name: 'Chill Lounge', userLimit: 0 });

  const unlocked = buildPanelPayload(channel, unlockedRecord);
  const v2 = inspectV2Panel(unlocked);
  assert.equal(v2.container.accent_color, 0x5865f2);
  assert.match(v2.joinedText, /Temp VC Controls/);
  assert.match(v2.joinedText, /Chill Lounge/);
  assert.match(v2.joinedText, /<@owner-1>/);
  assert.match(v2.joinedText, /Unlocked/);
  assert.match(v2.joinedText, /Visible/);
  assert.match(v2.joinedText, /Unlimited/);
  assert.match(v2.joinedText, /Claim/);

  assert.equal(v2.buttons.length, 10);
  assert.deepEqual(
    v2.buttons.map((b) => ({ custom_id: b.custom_id, label: b.label, style: b.style })),
    [
      { custom_id: 'tempvc:rename:vc-1', label: 'Rename', style: ButtonStyle.Secondary },
      { custom_id: 'tempvc:limit:vc-1', label: 'Limit', style: ButtonStyle.Secondary },
      { custom_id: 'tempvc:status:vc-1', label: 'Status', style: ButtonStyle.Secondary },
      { custom_id: 'tempvc:lock:vc-1', label: 'Lock', style: ButtonStyle.Secondary },
      { custom_id: 'tempvc:ghost:vc-1', label: 'Ghost', style: ButtonStyle.Secondary },
      { custom_id: 'tempvc:permit:vc-1', label: 'Permit', style: ButtonStyle.Success },
      { custom_id: 'tempvc:reject:vc-1', label: 'Reject', style: ButtonStyle.Danger },
      { custom_id: 'tempvc:invite:vc-1', label: 'Invite', style: ButtonStyle.Primary },
      { custom_id: 'tempvc:transfer:vc-1', label: 'Transfer', style: ButtonStyle.Secondary },
      { custom_id: 'tempvc:claim:vc-1', label: 'Claim', style: ButtonStyle.Secondary }
    ]
  );

  assert.equal(v2.selects.length, 1);
  assert.equal(v2.selects[0].custom_id, 'tempvc:select:preset:vc-1');
  assert.deepEqual(
    v2.selects[0].options.map((o) => o.value),
    ['duo', 'trio', 'squad', 'unlimited']
  );

  channel.userLimit = 5;
  const lockedRecord = makeRecord({
    channelId: 'vc-1',
    ownerId: 'owner-1',
    locked: true,
    hidden: true,
    voiceStatus: 'Ranked Duo'
  });
  const locked = buildPanelPayload(channel, lockedRecord);
  const lockedV2 = inspectV2Panel(locked);
  assert.equal(lockedV2.container.accent_color, 0x99aab5);
  assert.match(lockedV2.joinedText, /Locked/);
  assert.match(lockedV2.joinedText, /Ghosted/);
  assert.match(lockedV2.joinedText, /5/);
  assert.match(lockedV2.joinedText, /Ranked Duo/);

  const lockBtn = lockedV2.buttons.find((b) => b.custom_id === 'tempvc:lock:vc-1');
  assert.equal(lockBtn.label, 'Unlock');
  assert.equal(lockBtn.style, ButtonStyle.Primary);

  const ghostBtn = lockedV2.buttons.find((b) => b.custom_id === 'tempvc:ghost:vc-1');
  assert.equal(ghostBtn.label, 'Unhide');
  assert.equal(ghostBtn.style, ButtonStyle.Primary);
});

test('rename rate-limit helpers allow 2 renames per 10m, block 3rd with retryAfterSeconds, expire, and clear', () => {
  assert.deepEqual(checkRenameAllowance('vc-1', 0), { allowed: true, retryAfterSeconds: 0 });

  recordRename('vc-1', 0);
  assert.deepEqual(checkRenameAllowance('vc-1', 10_000), { allowed: true, retryAfterSeconds: 0 });

  recordRename('vc-1', 100_000);
  // 348_000ms elapsed since oldest (0ms) -> 252_000ms (4m 12s) left
  assert.deepEqual(checkRenameAllowance('vc-1', 348_000), {
    allowed: false,
    retryAfterSeconds: 252
  });

  // Separate channel has independent bucket
  assert.deepEqual(checkRenameAllowance('vc-2', 348_000), { allowed: true, retryAfterSeconds: 0 });

  // After 10 minutes (600_000ms), oldest rename expires so 1 slot opens
  assert.deepEqual(checkRenameAllowance('vc-1', 600_000), { allowed: true, retryAfterSeconds: 0 });

  // Filling again and calling clearRenameHistory resets immediately
  recordRename('vc-1', 600_000);
  assert.equal(checkRenameAllowance('vc-1', 601_000).allowed, false);
  clearRenameHistory('vc-1');
  assert.deepEqual(checkRenameAllowance('vc-1', 601_000), { allowed: true, retryAfterSeconds: 0 });
});

test('handleTempVcInteraction returns false for non-tempvc or unsupported interactions', async () => {
  const settingsBtn = makeInteraction({ customId: 'settings:home', kind: 'button' });
  assert.equal(await handleTempVcInteraction(settingsBtn), false);

  const missingCustomId = makeInteraction({ customId: undefined, kind: 'button' });
  assert.equal(await handleTempVcInteraction(missingCustomId), false);

  const unsupportedKind = makeInteraction({ customId: 'tempvc:rename:vc-1', kind: 'other' });
  assert.equal(await handleTempVcInteraction(unsupportedKind), false);
});

test('handleTempVcInteraction handles missing temp VC and unauthorized users ephemerally', async () => {
  const guild = makeGuild({ id: 'guild-1', channels: [] });
  const missingInteraction = makeInteraction({ customId: 'tempvc:lock:vc-missing', guild });
  assert.equal(await handleTempVcInteraction(missingInteraction), true);
  assert.deepEqual(missingInteraction.calls, [
    {
      type: 'reply',
      payload: {
        content: 'This temporary voice channel is no longer active.',
        ephemeral: true
      }
    }
  ]);

  const record = makeRecord({ channelId: 'vc-1', ownerId: 'owner-1' });
  await saveTempVc(record);
  const channel = makeChannel({ id: 'vc-1' });
  const activeGuild = makeGuild({ id: 'guild-1', channels: [channel] });
  channel.guild = activeGuild;

  const stranger = makeInteraction({
    customId: 'tempvc:lock:vc-1',
    userId: 'stranger-1',
    permissions: [PermissionFlagsBits.Connect],
    guild: activeGuild
  });
  assert.equal(await handleTempVcInteraction(stranger), true);
  assert.deepEqual(stranger.calls, [
    {
      type: 'reply',
      payload: {
        content: 'Only the room owner or a server admin can manage this voice channel.',
        ephemeral: true
      }
    }
  ]);
});

test('rename and limit buttons open modals without deferring, and rename button blocks when rate-limited', async () => {
  await saveTempVc(makeRecord({ channelId: 'vc-1', ownerId: 'owner-1' }));
  const channel = makeChannel({ id: 'vc-1', name: 'Gaming Room', userLimit: 4 });
  const guild = makeGuild({ id: 'guild-1', channels: [channel] });
  channel.guild = guild;

  const renameBtn = makeInteraction({
    customId: 'tempvc:rename:vc-1',
    userId: 'owner-1',
    kind: 'button',
    guild
  });
  assert.equal(await handleTempVcInteraction(renameBtn), true);
  assert.equal(renameBtn.calls.length, 1);
  assert.equal(renameBtn.calls[0].type, 'showModal');
  const renameModal = renameBtn.calls[0].modal.toJSON();
  assert.equal(renameModal.custom_id, 'tempvc:modal:rename:vc-1');
  const nameInput = renameModal.components[0].components[0];
  assert.equal(nameInput.custom_id, 'name');
  assert.equal(nameInput.value, 'Gaming Room');
  assert.equal(nameInput.max_length, 100);
  assert.equal(nameInput.required, true);

  const limitBtn = makeInteraction({
    customId: 'tempvc:limit:vc-1',
    userId: 'owner-1',
    kind: 'button',
    guild
  });
  assert.equal(await handleTempVcInteraction(limitBtn), true);
  assert.equal(limitBtn.calls.length, 1);
  assert.equal(limitBtn.calls[0].type, 'showModal');
  const limitModal = limitBtn.calls[0].modal.toJSON();
  assert.equal(limitModal.custom_id, 'tempvc:modal:limit:vc-1');
  const limitInput = limitModal.components[0].components[0];
  assert.equal(limitInput.custom_id, 'limit');
  assert.equal(limitInput.value, '4');
  assert.equal(limitInput.max_length, 2);
  assert.equal(limitInput.required, true);

  // Rate-limit the channel (2 renames inside 10m window; oldest 348s ago -> 4m 12s remaining)
  const now = Date.now();
  recordRename('vc-1', now - 348_000);
  recordRename('vc-1', now - 100_000);

  const blockedBtn = makeInteraction({
    customId: 'tempvc:rename:vc-1',
    userId: 'owner-1',
    kind: 'button',
    guild
  });
  assert.equal(await handleTempVcInteraction(blockedBtn), true);
  assert.equal(blockedBtn.calls.length, 1);
  assert.equal(blockedBtn.calls[0].type, 'reply');
  assert.equal(blockedBtn.calls[0].payload.ephemeral, true);
  assert.equal(
    blockedBtn.calls[0].payload.content,
    'Discord limits channel renames to 2 every 10 minutes. Try again in 4m 12s.'
  );
  assert.deepEqual(channel.setNameCalls, []);
});

test('rename modal validates input, enforces rate limit, defers before setName, renames channel, refreshes panel (ignoring 10008), and formats exact-minute / sub-minute cooldowns', async () => {
  await saveTempVc(makeRecord({ channelId: 'vc-1', ownerId: 'owner-1', panelMessageId: 'panel-msg-1' }));
  const events = [];
  const channel = makeChannel({ id: 'vc-1', name: 'Old Name', events });
  const guild = makeGuild({ id: 'guild-1', channels: [channel] });
  channel.guild = guild;

  // Blank name rejected without deferring
  const blankSubmit = makeInteraction({
    customId: 'tempvc:modal:rename:vc-1',
    kind: 'modal',
    fields: { name: '   \n\t  ' },
    guild
  });
  assert.equal(await handleTempVcInteraction(blankSubmit), true);
  assert.equal(blankSubmit.calls[0].type, 'reply');
  assert.equal(blankSubmit.calls[0].payload.ephemeral, true);
  assert.deepEqual(channel.setNameCalls, []);

  // 1st valid rename (by ManageChannels admin) defers ephemerally before setName, then uses editReply
  const adminSubmit = makeInteraction({
    customId: 'tempvc:modal:rename:vc-1',
    userId: 'mod-1',
    permissions: [PermissionFlagsBits.ManageChannels],
    kind: 'modal',
    fields: { name: '  Late\nNight\tTalk  ' },
    guild,
    events
  });
  assert.equal(await handleTempVcInteraction(adminSubmit), true);
  assert.deepEqual(events, ['deferReply', 'setName', 'editReply']);
  assert.deepEqual(channel.setNameCalls, ['Late Night Talk']);
  assert.equal(channel.panelEdits.length, 1);
  assert.match(inspectV2Panel(channel.panelEdits[0]).joinedText, /Late Night Talk/);
  assert.deepEqual(adminSubmit.calls[0], { type: 'deferReply', payload: { ephemeral: true } });
  assert.equal(adminSubmit.calls[1].type, 'editReply');
  assert.match(adminSubmit.calls[1].payload.content, /Late Night Talk/);

  // 2nd valid rename when panel message was deleted (10008 error ignored)
  const deletedPanelChannel = makeChannel({
    id: 'vc-1',
    name: 'Late Night Talk',
    fetchError: Object.assign(new Error('Unknown Message'), { code: 10008 })
  });
  deletedPanelChannel.guild = guild;
  guild.channels.cache.set('vc-1', deletedPanelChannel);

  const secondSubmit = makeInteraction({
    customId: 'tempvc:modal:rename:vc-1',
    userId: 'owner-1',
    kind: 'modal',
    fields: { name: 'Second Name' },
    guild
  });
  assert.equal(await handleTempVcInteraction(secondSubmit), true);
  assert.deepEqual(deletedPanelChannel.setNameCalls, ['Second Name']);
  assert.deepEqual(secondSubmit.calls[0], { type: 'deferReply', payload: { ephemeral: true } });
  assert.equal(secondSubmit.calls[1].type, 'editReply');

  // 3rd modal submit immediately blocked before deferring or calling setName
  const thirdSubmit = makeInteraction({
    customId: 'tempvc:modal:rename:vc-1',
    userId: 'owner-1',
    kind: 'modal',
    fields: { name: 'Third Name' },
    guild
  });
  assert.equal(await handleTempVcInteraction(thirdSubmit), true);
  assert.deepEqual(deletedPanelChannel.setNameCalls, ['Second Name']);
  assert.equal(thirdSubmit.calls[0].type, 'reply');
  assert.equal(thirdSubmit.calls[0].payload.ephemeral, true);
  assert.match(thirdSubmit.calls[0].payload.content, /Try again in (10m|9m 59s)\./);

  // Sub-minute formatting check ("45s") and exact-minute formatting check ("4m")
  clearRenameHistory('vc-1');
  const now = Date.now();
  recordRename('vc-1', now - 555_000);
  recordRename('vc-1', now - 100_000);
  const subMinBtn = makeInteraction({ customId: 'tempvc:rename:vc-1', kind: 'button', guild });
  await handleTempVcInteraction(subMinBtn);
  assert.equal(
    subMinBtn.calls[0].payload.content,
    'Discord limits channel renames to 2 every 10 minutes. Try again in 45s.'
  );

  clearRenameHistory('vc-1');
  const now2 = Date.now();
  recordRename('vc-1', now2 - 360_000);
  recordRename('vc-1', now2 - 100_000);
  const exactMinBtn = makeInteraction({ customId: 'tempvc:rename:vc-1', kind: 'button', guild });
  await handleTempVcInteraction(exactMinBtn);
  assert.equal(
    exactMinBtn.calls[0].payload.content,
    'Discord limits channel renames to 2 every 10 minutes. Try again in 4m.'
  );
});

test('limit modal validates integers 0..99, defers before setUserLimit, updates channel userLimit, and refreshes panel', async () => {
  await saveTempVc(makeRecord({ channelId: 'vc-1', ownerId: 'owner-1' }));
  const events = [];
  const channel = makeChannel({ id: 'vc-1', name: 'Study Room', userLimit: 0, events });
  const guild = makeGuild({ id: 'guild-1', channels: [channel] });
  channel.guild = guild;

  for (const invalid of ['-1', '100', 'abc', '5.5', '   ']) {
    const badSubmit = makeInteraction({
      customId: 'tempvc:modal:limit:vc-1',
      kind: 'modal',
      fields: { limit: invalid },
      guild
    });
    assert.equal(await handleTempVcInteraction(badSubmit), true);
    assert.equal(badSubmit.calls[0].type, 'reply');
    assert.equal(badSubmit.calls[0].payload.ephemeral, true);
  }
  assert.deepEqual(channel.setUserLimitCalls, []);

  const validSubmit = makeInteraction({
    customId: 'tempvc:modal:limit:vc-1',
    kind: 'modal',
    fields: { limit: ' 5 ' },
    guild,
    events
  });
  assert.equal(await handleTempVcInteraction(validSubmit), true);
  assert.deepEqual(events, ['deferReply', 'setUserLimit', 'editReply']);
  assert.deepEqual(channel.setUserLimitCalls, [5]);
  assert.equal(channel.panelEdits.length, 1);
  assert.match(inspectV2Panel(channel.panelEdits[0]).joinedText, /\*\*User Limit:\*\* 5/);
  assert.deepEqual(validSubmit.calls[0], { type: 'deferReply', payload: { ephemeral: true } });
  assert.equal(validSubmit.calls[1].type, 'editReply');
  assert.match(validSubmit.calls[1].payload.content, /\*\*5\*\*/);

  // Limit 0 resets to Unlimited and works via messages.edit (MessageManager path)
  const msgEditCalls = [];
  channel.messages = {
    cache: new Collection(),
    edit: async (msgId, payload) => {
      msgEditCalls.push({ msgId, payload });
    }
  };
  const zeroSubmit = makeInteraction({
    customId: 'tempvc:modal:limit:vc-1',
    userId: 'bot-owner-999',
    kind: 'modal',
    fields: { limit: '0' },
    guild
  });
  assert.equal(await handleTempVcInteraction(zeroSubmit), true);
  assert.deepEqual(channel.setUserLimitCalls, [5, 0]);
  assert.equal(msgEditCalls.length, 1);
  assert.equal(msgEditCalls[0].msgId, 'panel-msg-1');
  assert.match(inspectV2Panel(msgEditCalls[0].payload).joinedText, /\*\*User Limit:\*\* Unlimited/);
  assert.deepEqual(zeroSubmit.calls[0], { type: 'deferReply', payload: { ephemeral: true } });
  assert.equal(zeroSubmit.calls[1].type, 'editReply');
  assert.match(zeroSubmit.calls[1].payload.content, /Unlimited/);
});

test('lock button defers update, toggles permissions + DB state, and refreshes panel message', async () => {
  await saveTempVc(makeRecord({ channelId: 'vc-1', ownerId: 'owner-1', locked: false }));
  const channel = makeChannel({ id: 'vc-1', name: 'Private Room', userLimit: 0 });
  const guild = makeGuild({ id: 'guild-1', channels: [channel] });
  channel.guild = guild;

  const lockBtn = makeInteraction({
    customId: 'tempvc:lock:vc-1',
    userId: 'owner-1',
    kind: 'button',
    guild
  });
  assert.equal(await handleTempVcInteraction(lockBtn), true);
  assert.equal(lockBtn.calls[0].type, 'deferUpdate');
  assert.equal(lockBtn.calls[1].type, 'editReply');

  assert.deepEqual(
    channel.overwriteEdits.find((e) => e.id === 'guild-1')?.perms,
    { Connect: false }
  );
  assert.deepEqual(
    channel.overwriteEdits.find((e) => e.id === 'owner-1')?.perms,
    { ViewChannel: true, Connect: true }
  );
  assert.equal(storedRows.get('vc-1').locked, true);
  assert.equal(
    inspectV2Panel(lockBtn.calls[1].payload).buttons.find((b) => b.custom_id === 'tempvc:lock:vc-1')
      .label,
    'Unlock'
  );

  channel.overwriteEdits.length = 0;
  const unlockBtn = makeInteraction({
    customId: 'tempvc:lock:vc-1',
    userId: 'owner-1',
    kind: 'button',
    guild
  });
  assert.equal(await handleTempVcInteraction(unlockBtn), true);
  assert.equal(unlockBtn.calls[0].type, 'deferUpdate');
  assert.equal(unlockBtn.calls[1].type, 'editReply');
  assert.deepEqual(
    channel.overwriteEdits.find((e) => e.id === 'guild-1')?.perms,
    { Connect: null }
  );
  assert.equal(storedRows.get('vc-1').locked, false);
  assert.equal(
    inspectV2Panel(unlockBtn.calls[1].payload).buttons.find((b) => b.custom_id === 'tempvc:lock:vc-1')
      .label,
    'Lock'
  );
});

test('permit and reject buttons show user select menus and handle selections properly', async () => {
  await saveTempVc(makeRecord({ channelId: 'vc-1', ownerId: 'owner-1' }));

  const regularConnected = makeMember({ id: 'user-regular', voiceChannelId: 'vc-1' });
  const regularElsewhere = makeMember({ id: 'user-away', voiceChannelId: 'other-vc' });
  const adminTarget = makeMember({
    id: 'user-admin',
    permissions: [PermissionFlagsBits.ManageGuild],
    voiceChannelId: 'vc-1'
  });
  const ownerMember = makeMember({ id: 'owner-1', voiceChannelId: 'vc-1' });
  const botMember = makeMember({ id: 'bot-1', voiceChannelId: 'vc-1' });

  const channel = makeChannel({ id: 'vc-1', name: 'VIP Room' });
  const guild = makeGuild({
    id: 'guild-1',
    channels: [channel],
    cachedMembers: [ownerMember, adminTarget],
    fetchedMembers: [regularConnected, regularElsewhere, botMember]
  });
  channel.guild = guild;

  // Permit button -> ephemeral UserSelectMenuBuilder
  const permitBtn = makeInteraction({ customId: 'tempvc:permit:vc-1', kind: 'button', guild });
  assert.equal(await handleTempVcInteraction(permitBtn), true);
  assert.equal(permitBtn.calls[0].type, 'reply');
  assert.equal(permitBtn.calls[0].payload.ephemeral, true);
  const permitSelect = permitBtn.calls[0].payload.components[0].toJSON().components[0];
  assert.equal(permitSelect.custom_id, 'tempvc:select:permit:vc-1');
  assert.equal(permitSelect.min_values, 1);
  assert.equal(permitSelect.max_values, 5);

  // Reject button -> ephemeral UserSelectMenuBuilder
  const rejectBtn = makeInteraction({ customId: 'tempvc:reject:vc-1', kind: 'button', guild });
  assert.equal(await handleTempVcInteraction(rejectBtn), true);
  assert.equal(rejectBtn.calls[0].type, 'reply');
  assert.equal(rejectBtn.calls[0].payload.ephemeral, true);
  const rejectSelect = rejectBtn.calls[0].payload.components[0].toJSON().components[0];
  assert.equal(rejectSelect.custom_id, 'tempvc:select:reject:vc-1');
  assert.equal(rejectSelect.min_values, 1);
  assert.equal(rejectSelect.max_values, 5);

  // Select permit -> deferReply ephemeral + OverwriteType.Member Connect: true
  const permitSelectInteraction = makeInteraction({
    customId: 'tempvc:select:permit:vc-1',
    kind: 'select',
    values: ['user-regular', 'user-away'],
    guild
  });
  assert.equal(await handleTempVcInteraction(permitSelectInteraction), true);
  assert.deepEqual(permitSelectInteraction.calls[0], {
    type: 'deferReply',
    payload: { ephemeral: true }
  });
  assert.equal(permitSelectInteraction.calls[1].type, 'editReply');
  assert.deepEqual(channel.overwriteEdits, [
    {
      id: 'user-regular',
      perms: { ViewChannel: true, Connect: true },
      options: { type: OverwriteType.Member }
    },
    {
      id: 'user-away',
      perms: { ViewChannel: true, Connect: true },
      options: { type: OverwriteType.Member }
    }
  ]);
  assert.match(permitSelectInteraction.calls[1].payload.content, /<@user-regular>/);
  assert.match(permitSelectInteraction.calls[1].payload.content, /<@user-away>/);

  // Select reject -> denies Connect for allowed targets, disconnects only connected ones, skips protected
  channel.overwriteEdits.length = 0;
  const rejectSelectInteraction = makeInteraction({
    customId: 'tempvc:select:reject:vc-1',
    userId: 'owner-1',
    kind: 'select',
    values: ['user-regular', 'user-away', 'owner-1', 'user-admin', 'bot-1', 'user-missing'],
    guild
  });
  assert.equal(await handleTempVcInteraction(rejectSelectInteraction), true);
  assert.deepEqual(rejectSelectInteraction.calls[0], {
    type: 'deferReply',
    payload: { ephemeral: true }
  });
  assert.equal(rejectSelectInteraction.calls[1].type, 'editReply');

  assert.deepEqual(channel.overwriteEdits, [
    { id: 'user-regular', perms: { Connect: false }, options: { type: OverwriteType.Member } },
    { id: 'user-away', perms: { Connect: false }, options: { type: OverwriteType.Member } }
  ]);
  assert.equal(regularConnected.voice.disconnectCalls.length, 1);
  assert.equal(regularElsewhere.voice.disconnectCalls.length, 0);
  assert.equal(adminTarget.voice.disconnectCalls.length, 0);
  assert.equal(ownerMember.voice.disconnectCalls.length, 0);
  assert.equal(botMember.voice.disconnectCalls.length, 0);

  const rejectSummary = rejectSelectInteraction.calls[1].payload.content;
  assert.match(rejectSummary, /<@user-regular>/);
  assert.match(rejectSummary, /<@user-away>/);
  assert.match(rejectSummary, /You cannot reject yourself\./);
  assert.match(rejectSummary, /You cannot reject a server administrator\./);
  assert.match(rejectSummary, /You cannot reject the bot\./);
  assert.match(rejectSummary, /Member not found in this server\./);

  // Disconnect failure (e.g. 40032 Target user is not connected to voice) is caught cleanly
  const disconnectFailingMember = makeMember({
    id: 'user-flaky',
    voiceChannelId: 'vc-1',
    disconnectError: Object.assign(new Error('Target user is not connected to voice.'), { code: 40032 })
  });
  guild.members.cache.set('user-flaky', disconnectFailingMember);
  channel.overwriteEdits.length = 0;
  const flakyReject = makeInteraction({
    customId: 'tempvc:select:reject:vc-1',
    userId: 'owner-1',
    kind: 'select',
    values: ['user-flaky'],
    guild
  });
  assert.equal(await handleTempVcInteraction(flakyReject), true);
  assert.equal(channel.overwriteEdits.length, 1);
  assert.equal(disconnectFailingMember.voice.disconnectCalls.length, 1);
  assert.match(flakyReject.calls[1].payload.content, /Rejected <@user-flaky>/);
});

test('handleRejectSelect ignores 10003 disconnect errors and reports 50013 disconnect failures clearly', async (t) => {
  const warns = [];
  t.mock.method(console, 'warn', (...args) => warns.push(args.join(' ')));

  await saveTempVc(makeRecord({ channelId: 'vc-1', ownerId: 'owner-1' }));

  const goneChannelMember = makeMember({
    id: 'user-10003',
    voiceChannelId: 'vc-1',
    disconnectError: Object.assign(new Error('Unknown Channel'), { code: 10003 })
  });
  const missingMoveMember = makeMember({
    id: 'user-50013',
    voiceChannelId: 'vc-1',
    disconnectError: Object.assign(new Error('Missing Permissions'), { code: 50013 })
  });

  const channel = makeChannel({ id: 'vc-1', name: 'VIP Room' });
  const guild = makeGuild({
    id: 'guild-1',
    channels: [channel],
    cachedMembers: [goneChannelMember, missingMoveMember]
  });
  channel.guild = guild;

  const rejectInteraction = makeInteraction({
    customId: 'tempvc:select:reject:vc-1',
    userId: 'owner-1',
    kind: 'select',
    values: ['user-10003', 'user-50013'],
    guild
  });
  assert.equal(await handleTempVcInteraction(rejectInteraction), true);
  assert.equal(rejectInteraction.calls[1].type, 'editReply');
  const content = rejectInteraction.calls[1].payload.content;
  assert.match(content, /Rejected <@user-10003>/);
  assert.match(
    content,
    /Denied access for <@user-50013>, but could not disconnect them \(missing Move Members permission\)\./
  );
  assert.equal(warns.length, 1);
  assert.match(warns[0], /user-50013/);
});

test('panel actions handle 50013 Missing Permissions cleanly without corrupting state', async () => {
  const err50013 = Object.assign(new Error('Missing Permissions'), { code: 50013 });
  await saveTempVc(makeRecord({ channelId: 'vc-1', ownerId: 'owner-1', locked: false }));
  const target = makeMember({ id: 'user-1', voiceChannelId: 'vc-1' });
  const channel = makeChannel({
    id: 'vc-1',
    name: 'Room',
    setNameError: err50013,
    setUserLimitError: err50013,
    overwriteEditError: err50013
  });
  const guild = makeGuild({ id: 'guild-1', channels: [channel], cachedMembers: [target] });
  channel.guild = guild;

  // Lock 50013 -> ephemeral followUp, DB locked stays false
  const lockBtn = makeInteraction({ customId: 'tempvc:lock:vc-1', kind: 'button', guild });
  assert.equal(await handleTempVcInteraction(lockBtn), true);
  assert.equal(lockBtn.calls[0].type, 'deferUpdate');
  assert.equal(lockBtn.calls[1].type, 'followUp');
  assert.equal(lockBtn.calls[1].payload.ephemeral, true);
  assert.match(lockBtn.calls[1].payload.content, /missing permissions/i);
  assert.equal(storedRows.get('vc-1').locked, false);

  // Rename 50013 -> editReply, does not consume rename cooldown
  const renameModal = makeInteraction({
    customId: 'tempvc:modal:rename:vc-1',
    kind: 'modal',
    fields: { name: 'Blocked' },
    guild
  });
  assert.equal(await handleTempVcInteraction(renameModal), true);
  assert.equal(renameModal.calls[0].type, 'deferReply');
  assert.equal(renameModal.calls[1].type, 'editReply');
  assert.match(renameModal.calls[1].payload.content, /missing permissions/i);
  assert.equal(checkRenameAllowance('vc-1').allowed, true);

  // Limit 50013 -> editReply
  const limitModal = makeInteraction({
    customId: 'tempvc:modal:limit:vc-1',
    kind: 'modal',
    fields: { limit: '5' },
    guild
  });
  assert.equal(await handleTempVcInteraction(limitModal), true);
  assert.equal(limitModal.calls[0].type, 'deferReply');
  assert.equal(limitModal.calls[1].type, 'editReply');
  assert.match(limitModal.calls[1].payload.content, /missing permissions/i);

  // Permit 50013 -> editReply
  const permitSelect = makeInteraction({
    customId: 'tempvc:select:permit:vc-1',
    kind: 'select',
    values: ['user-1'],
    guild
  });
  assert.equal(await handleTempVcInteraction(permitSelect), true);
  assert.match(permitSelect.calls[1].payload.content, /missing permissions/i);

  // Reject 50013 -> editReply
  const rejectSelect = makeInteraction({
    customId: 'tempvc:select:reject:vc-1',
    kind: 'select',
    values: ['user-1'],
    guild
  });
  assert.equal(await handleTempVcInteraction(rejectSelect), true);
  assert.match(rejectSelect.calls[1].payload.content, /missing permissions/i);
});

test('panel actions evict stale DB/cache record and rename history on 10003 Unknown Channel', async () => {
  const err10003 = Object.assign(new Error('Unknown Channel'), { code: 10003 });
  const scenarios = [
    {
      name: 'lock',
      make: (guild) => makeInteraction({ customId: 'tempvc:lock:vc-1', kind: 'button', guild }),
      replyType: 'followUp'
    },
    {
      name: 'rename',
      make: (guild) =>
        makeInteraction({
          customId: 'tempvc:modal:rename:vc-1',
          kind: 'modal',
          fields: { name: 'New' },
          guild
        }),
      replyType: 'editReply'
    },
    {
      name: 'limit',
      make: (guild) =>
        makeInteraction({
          customId: 'tempvc:modal:limit:vc-1',
          kind: 'modal',
          fields: { limit: '4' },
          guild
        }),
      replyType: 'editReply'
    },
    {
      name: 'permit',
      make: (guild) =>
        makeInteraction({
          customId: 'tempvc:select:permit:vc-1',
          kind: 'select',
          values: ['user-1'],
          guild
        }),
      replyType: 'editReply'
    },
    {
      name: 'reject',
      make: (guild) =>
        makeInteraction({
          customId: 'tempvc:select:reject:vc-1',
          kind: 'select',
          values: ['user-1'],
          guild
        }),
      replyType: 'editReply'
    }
  ];

  for (const scenario of scenarios) {
    storedRows.clear();
    clearTempVcCache();
    clearRenameHistory('vc-1');

    await saveTempVc(makeRecord({ channelId: 'vc-1', ownerId: 'owner-1' }));
    recordRename('vc-1', Date.now());
    if (scenario.name !== 'rename') {
      recordRename('vc-1', Date.now());
      assert.equal(checkRenameAllowance('vc-1').allowed, false);
    }

    const target = makeMember({ id: 'user-1', voiceChannelId: 'vc-1' });
    const channel = makeChannel({
      id: 'vc-1',
      name: 'Gone',
      setNameError: err10003,
      setUserLimitError: err10003,
      overwriteEditError: err10003
    });
    const guild = makeGuild({ id: 'guild-1', channels: [channel], cachedMembers: [target] });
    channel.guild = guild;

    const interaction = scenario.make(guild);
    assert.equal(await handleTempVcInteraction(interaction), true, scenario.name);
    assert.equal(interaction.calls[1].type, scenario.replyType, scenario.name);
    assert.match(interaction.calls[1].payload.content, /no longer exists/i, scenario.name);
    assert.equal(storedRows.has('vc-1'), false, scenario.name);
    assert.equal(await getTempVc('vc-1'), null, scenario.name);
    if (scenario.name === 'rename') {
      recordRename('vc-1', Date.now());
    }
    assert.equal(checkRenameAllowance('vc-1').allowed, true, scenario.name);
  }
});

test('ghost button toggles ViewChannel visibility, persists hidden state, and refreshes V2 panel', async () => {
  await saveTempVc(makeRecord({ channelId: 'vc-1', ownerId: 'owner-1', hidden: false }));
  const channel = makeChannel({ id: 'vc-1', name: 'Secret Room' });
  const guild = makeGuild({ id: 'guild-1', channels: [channel] });
  channel.guild = guild;

  const ghostBtn = makeInteraction({ customId: 'tempvc:ghost:vc-1', kind: 'button', guild });
  assert.equal(await handleTempVcInteraction(ghostBtn), true);
  assert.equal(ghostBtn.calls[0].type, 'deferUpdate');
  assert.deepEqual(channel.overwriteEdits.find((e) => e.id === 'guild-1')?.perms, {
    ViewChannel: false
  });
  assert.equal(storedRows.get('vc-1').hidden, true);
  const ghostedPanel = inspectV2Panel(ghostBtn.calls[1].payload);
  assert.match(ghostedPanel.joinedText, /Ghosted/);
  assert.equal(
    ghostedPanel.buttons.find((b) => b.custom_id === 'tempvc:ghost:vc-1').label,
    'Unhide'
  );

  channel.overwriteEdits.length = 0;
  const unhideBtn = makeInteraction({ customId: 'tempvc:ghost:vc-1', kind: 'button', guild });
  assert.equal(await handleTempVcInteraction(unhideBtn), true);
  assert.deepEqual(channel.overwriteEdits.find((e) => e.id === 'guild-1')?.perms, {
    ViewChannel: null
  });
  assert.equal(storedRows.get('vc-1').hidden, false);
  assert.equal(
    inspectV2Panel(unhideBtn.calls[1].payload).buttons.find((b) => b.custom_id === 'tempvc:ghost:vc-1')
      .label,
    'Ghost'
  );
});

test('status button opens modal and modal updates or clears Discord voice channel status', async () => {
  await saveTempVc(makeRecord({ channelId: 'vc-1', ownerId: 'owner-1', voiceStatus: null }));
  const channel = makeChannel({ id: 'vc-1', name: 'Chill Room' });
  const guild = makeGuild({ id: 'guild-1', channels: [channel] });
  channel.guild = guild;

  const statusBtn = makeInteraction({ customId: 'tempvc:status:vc-1', kind: 'button', guild });
  assert.equal(await handleTempVcInteraction(statusBtn), true);
  assert.equal(statusBtn.calls[0].type, 'showModal');
  assert.equal(statusBtn.calls[0].modal.toJSON().custom_id, 'tempvc:modal:status:vc-1');

  const setSubmit = makeInteraction({
    customId: 'tempvc:modal:status:vc-1',
    kind: 'modal',
    fields: { status: '  Playing Valorant  ' },
    guild
  });
  assert.equal(await handleTempVcInteraction(setSubmit), true);
  assert.equal(channel.restPutCalls.length, 1);
  assert.equal(channel.restPutCalls[0].route, '/channels/vc-1/voice-status');
  assert.deepEqual(channel.restPutCalls[0].options, { body: { status: 'Playing Valorant' } });
  assert.equal(storedRows.get('vc-1').voiceStatus, 'Playing Valorant');
  assert.match(inspectV2Panel(channel.panelEdits[0]).joinedText, /Playing Valorant/);

  const clearSubmit = makeInteraction({
    customId: 'tempvc:modal:status:vc-1',
    kind: 'modal',
    fields: { status: '   ' },
    guild
  });
  assert.equal(await handleTempVcInteraction(clearSubmit), true);
  assert.deepEqual(channel.restPutCalls[1].options, { body: { status: '' } });
  assert.equal(storedRows.get('vc-1').voiceStatus, null);
  assert.match(clearSubmit.calls[1].payload.content, /cleared/i);
});

test('invite button permits selected users, sends DM invites, falls back with link on closed DMs, and skips bots', async () => {
  await saveTempVc(makeRecord({ channelId: 'vc-1', ownerId: 'owner-1' }));
  const friendOpen = makeMember({ id: 'friend-1' });
  const friendClosed = makeMember({
    id: 'friend-2',
    dmError: Object.assign(new Error('Cannot send messages to this user'), { code: 50007 })
  });
  const botMember = makeMember({ id: 'bot-2', bot: true });

  const channel = makeChannel({ id: 'vc-1', name: 'Duo Room' });
  const guild = makeGuild({
    id: 'guild-1',
    name: 'Ur Crush',
    channels: [channel],
    cachedMembers: [friendOpen, friendClosed, botMember]
  });
  channel.guild = guild;

  const inviteBtn = makeInteraction({ customId: 'tempvc:invite:vc-1', kind: 'button', guild });
  assert.equal(await handleTempVcInteraction(inviteBtn), true);
  assert.equal(inviteBtn.calls[0].payload.components[0].toJSON().components[0].custom_id, 'tempvc:select:invite:vc-1');

  const inviteSelect = makeInteraction({
    customId: 'tempvc:select:invite:vc-1',
    kind: 'select',
    values: ['friend-1', 'friend-2', 'bot-2'],
    guild
  });
  assert.equal(await handleTempVcInteraction(inviteSelect), true);
  assert.equal(channel.inviteCalls.length, 1);
  assert.deepEqual(channel.overwriteEdits, [
    {
      id: 'friend-1',
      perms: { ViewChannel: true, Connect: true },
      options: { type: OverwriteType.Member }
    },
    {
      id: 'friend-2',
      perms: { ViewChannel: true, Connect: true },
      options: { type: OverwriteType.Member }
    }
  ]);
  assert.equal(friendOpen.dmMessages.length, 1);
  assert.match(friendOpen.dmMessages[0].content, /https:\/\/discord\.gg\/abc123/);

  const summary = inviteSelect.calls[1].payload.content;
  assert.match(summary, /<@friend-1>/);
  assert.match(summary, /<@friend-2>/);
  assert.match(summary, /https:\/\/discord\.gg\/abc123/);
  assert.match(summary, /cannot invite bots/i);
});

test('transfer button hands ownership to another non-bot member and refreshes V2 panel', async () => {
  await saveTempVc(makeRecord({ channelId: 'vc-1', ownerId: 'owner-1' }));
  const nextOwner = makeMember({ id: 'member-2', voiceChannelId: 'vc-1' });
  const botUser = makeMember({ id: 'bot-2', bot: true });
  const channel = makeChannel({ id: 'vc-1', name: 'Squad VC' });
  const guild = makeGuild({
    id: 'guild-1',
    channels: [channel],
    cachedMembers: [nextOwner, botUser]
  });
  channel.guild = guild;

  const transferBtn = makeInteraction({ customId: 'tempvc:transfer:vc-1', kind: 'button', guild });
  assert.equal(await handleTempVcInteraction(transferBtn), true);
  const selectJson = transferBtn.calls[0].payload.components[0].toJSON().components[0];
  assert.equal(selectJson.custom_id, 'tempvc:select:transfer:vc-1');
  assert.equal(selectJson.max_values, 1);

  const botTransfer = makeInteraction({
    customId: 'tempvc:select:transfer:vc-1',
    kind: 'select',
    values: ['bot-2'],
    guild
  });
  assert.equal(await handleTempVcInteraction(botTransfer), true);
  assert.match(botTransfer.calls[1].payload.content, /bot/i);
  assert.equal(storedRows.get('vc-1').ownerId, 'owner-1');

  const validTransfer = makeInteraction({
    customId: 'tempvc:select:transfer:vc-1',
    kind: 'select',
    values: ['member-2'],
    guild
  });
  assert.equal(await handleTempVcInteraction(validTransfer), true);
  assert.equal(storedRows.get('vc-1').ownerId, 'member-2');
  assert.deepEqual(channel.overwriteEdits, [
    {
      id: 'member-2',
      perms: { ViewChannel: true, Connect: true },
      options: { type: OverwriteType.Member }
    }
  ]);
  assert.match(inspectV2Panel(channel.panelEdits[0]).joinedText, /<@member-2>/);
});

test('claim button lets a connected member claim an abandoned VC and blocks ineligible callers', async () => {
  await saveTempVc(makeRecord({ channelId: 'vc-1', ownerId: 'owner-1' }));
  const channel = makeChannel({ id: 'vc-1', name: 'Open VC' });
  const guild = makeGuild({
    id: 'guild-1',
    channels: [channel],
    voiceStates: [
      { id: 'owner-1', channelId: 'vc-1' },
      { id: 'member-2', channelId: 'vc-1' }
    ]
  });
  channel.guild = guild;

  // Blocked while owner is still present
  const blockedWhilePresent = makeInteraction({
    customId: 'tempvc:claim:vc-1',
    userId: 'member-2',
    kind: 'button',
    guild
  });
  assert.equal(await handleTempVcInteraction(blockedWhilePresent), true);
  assert.match(blockedWhilePresent.calls[0].payload.content, /still in this voice channel/i);

  // Blocked if caller is not connected to this VC
  guild.voiceStates.cache.delete('owner-1');
  const blockedOutsider = makeInteraction({
    customId: 'tempvc:claim:vc-1',
    userId: 'outsider-3',
    kind: 'button',
    guild
  });
  assert.equal(await handleTempVcInteraction(blockedOutsider), true);
  assert.match(blockedOutsider.calls[0].payload.content, /must be connected/i);

  // Allowed once owner leaves and caller is inside
  const claimSuccess = makeInteraction({
    customId: 'tempvc:claim:vc-1',
    userId: 'member-2',
    kind: 'button',
    guild
  });
  assert.equal(await handleTempVcInteraction(claimSuccess), true);
  assert.equal(claimSuccess.calls[0].type, 'deferUpdate');
  assert.equal(storedRows.get('vc-1').ownerId, 'member-2');
  assert.match(inspectV2Panel(claimSuccess.calls[1].payload).joinedText, /<@member-2>/);
  assert.equal(claimSuccess.calls[2].type, 'followUp');
  assert.match(claimSuccess.calls[2].payload.content, /claimed ownership/i);
});

test('preset string select applies Duo / Trio / Squad / Unlimited limits and updates V2 panel', async () => {
  await saveTempVc(makeRecord({ channelId: 'vc-1', ownerId: 'owner-1' }));
  const channel = makeChannel({ id: 'vc-1', name: 'Gaming Room', userLimit: 0 });
  const guild = makeGuild({ id: 'guild-1', channels: [channel] });
  channel.guild = guild;

  for (const [presetId, expectedLimit, expectedLabel] of [
    ['duo', 2, 'Duo'],
    ['trio', 3, 'Trio'],
    ['squad', 4, 'Squad'],
    ['unlimited', 0, 'Unlimited']
  ]) {
    const select = makeInteraction({
      customId: 'tempvc:select:preset:vc-1',
      kind: 'stringSelect',
      values: [presetId],
      guild
    });
    assert.equal(await handleTempVcInteraction(select), true);
    assert.equal(select.calls[0].type, 'deferUpdate');
    assert.equal(channel.userLimit, expectedLimit);
    assert.match(
      inspectV2Panel(select.calls[1].payload).joinedText,
      new RegExp(`\\*\\*User Limit:\\*\\* ${expectedLimit || 'Unlimited'}`)
    );
    assert.match(select.calls[2].payload.content, new RegExp(expectedLabel));
  }
});
