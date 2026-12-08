const test = require('node:test');
const assert = require('node:assert/strict');
const { ChannelType, Collection, PermissionFlagsBits, PermissionsBitField } = require('discord.js');
const { defaults } = require('../../data/settings');

const guildConfigPath = require.resolve('../../data/guildConfig');
const tempVoicePath = require.resolve('../../data/tempVoice');

const storedSettings = new Map();
const storedTempVcs = new Map();
const dbCounts = {
  hydrate: 0,
  get: 0,
  findOwner: 0,
  save: 0,
  updatePanel: 0,
  remove: 0,
  updateSetting: 0
};
let nextSaveTempVcError = null;

function effectiveSettings(guildId) {
  return { ...defaults(), ...(storedSettings.get(guildId) || {}) };
}

require.cache[guildConfigPath] = {
  id: guildConfigPath,
  filename: guildConfigPath,
  loaded: true,
  exports: {
    getGuildSettings: async (guildId) => structuredClone(effectiveSettings(guildId)),
    updateGuildSetting: async (guildId, key, value) => {
      dbCounts.updateSetting += 1;
      const next = effectiveSettings(guildId);
      next[key] = value;
      storedSettings.set(guildId, next);
    }
  }
};

require.cache[tempVoicePath] = {
  id: tempVoicePath,
  filename: tempVoicePath,
  loaded: true,
  exports: {
    hydrateTempVcs: async () => {
      dbCounts.hydrate += 1;
      return [...storedTempVcs.values()].map((row) => structuredClone(row));
    },
    getTempVc: async (channelId) => {
      dbCounts.get += 1;
      const row = storedTempVcs.get(channelId);
      return row ? structuredClone(row) : null;
    },
    findOwnerTempVc: async (guildId, ownerId) => {
      dbCounts.findOwner += 1;
      for (const row of storedTempVcs.values()) {
        if (row.guildId === guildId && row.ownerId === ownerId) {
          return structuredClone(row);
        }
      }
      return null;
    },
    listGuildTempVcs: async (guildId) =>
      [...storedTempVcs.values()]
        .filter((row) => row.guildId === guildId)
        .map((row) => structuredClone(row)),
    saveTempVc: async (record) => {
      dbCounts.save += 1;
      if (nextSaveTempVcError) {
        const err = nextSaveTempVcError;
        nextSaveTempVcError = null;
        throw err;
      }
      const next = structuredClone(record);
      storedTempVcs.set(next.channelId, next);
      return structuredClone(next);
    },
    updateTempVcPanelMessage: async (channelId, panelMessageId) => {
      dbCounts.updatePanel += 1;
      const existing = storedTempVcs.get(channelId);
      if (!existing) return null;
      existing.panelMessageId = panelMessageId ?? null;
      return structuredClone(existing);
    },
    removeTempVc: async (channelId) => {
      dbCounts.remove += 1;
      storedTempVcs.delete(channelId);
    },
    clearTempVcCache: () => {
      storedTempVcs.clear();
    }
  }
};

const {
  countActiveNonBotMembers,
  handleVoiceStateUpdate,
  handleChannelDelete,
  reconcileTempVcs,
  resetTempVcRuntimeState
} = require('./index');
const { checkRenameAllowance, clearRenameHistory, recordRename } = require('./panel');
const { handleVoiceState } = require('../../bot/events/voiceStateUpdate');
const { handleInteraction } = require('../../bot/events/interactionCreate');

function makeVoiceChannel({
  id,
  name = 'Voice',
  parentId = null,
  parent = null,
  userLimit = 0,
  members = [],
  sendError = null,
  deleteError = null,
  guild = null
}) {
  const sentPayloads = [];
  const deleteReasons = [];

  const channel = {
    id,
    name,
    type: ChannelType.GuildVoice,
    parentId,
    parent,
    userLimit,
    guild,
    guildId: guild?.id || 'guild-1',
    members: new Collection(members.map((m) => [m.id, m])),
    sentPayloads,
    deleteReasons,
    send: async (payload) => {
      sentPayloads.push(payload);
      if (sendError) throw sendError;
      return { id: `panel-for-${id}` };
    },
    delete: async (reason) => {
      deleteReasons.push(reason);
      if (deleteError) throw deleteError;
      channel.guild?.channels?.cache?.delete(id);
    }
  };

  return channel;
}

function makeCategory({ id = 'cat-1', overwrites = [], permissions = null } = {}) {
  return {
    id,
    type: ChannelType.GuildCategory,
    permissionOverwrites: {
      cache: new Collection(overwrites.map((o) => [o.id, o]))
    },
    permissionsFor: permissions ? () => new PermissionsBitField(permissions) : undefined
  };
}

function makeMember({
  id = 'user-1',
  displayName = 'Alice',
  username = 'alice',
  bot = false,
  channelId = null,
  setChannelError = null,
  onSetChannel = null
} = {}) {
  const setChannelCalls = [];
  const member = {
    id,
    displayName,
    user: { id, username, bot },
    voice: {
      channelId,
      setChannelCalls,
      setChannel: async (target) => {
        setChannelCalls.push(target?.id ?? target ?? null);
        if (onSetChannel) await onSetChannel(target, member);
        if (setChannelError) throw setChannelError;
        member.voice.channelId = target?.id ?? null;
      }
    }
  };
  return member;
}

function makeGuild({
  id = 'guild-1',
  name = 'Test Guild',
  botUserId = 'bot-1',
  botPermissions = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.ManageChannels,
    PermissionFlagsBits.MoveMembers,
    PermissionFlagsBits.ManageRoles
  ],
  channels = [],
  voiceStates = [],
  cachedMembers = [],
  onCreateChannel = null,
  createError = null
} = {}) {
  const createdChannels = [];
  let seq = 1;

  const guild = {
    id,
    name,
    client: { user: { id: botUserId } },
    voiceStates: {
      cache: new Collection(voiceStates.map((vs) => [vs.id, vs]))
    },
    members: {
      me: {
        id: botUserId,
        permissions: new PermissionsBitField(botPermissions)
      },
      cache: new Collection(cachedMembers.map((m) => [m.id, m]))
    },
    createdChannels,
    channels: {
      cache: new Collection(),
      fetch: async (channelId) => guild.channels.cache.get(channelId) || null,
      create: async (options) => {
        if (onCreateChannel) await onCreateChannel(options);
        if (createError) throw createError;

        const createdId = `temp-vc-${seq++}`;
        const created = makeVoiceChannel({
          id: createdId,
          name: options.name,
          parentId: options.parent ?? null,
          userLimit: options.userLimit ?? 0,
          guild
        });
        created.createOptions = options;
        createdChannels.push(created);
        guild.channels.cache.set(created.id, created);
        return created;
      }
    }
  };

  for (const ch of channels) {
    ch.guild = guild;
    ch.guildId = guild.id;
    guild.channels.cache.set(ch.id, ch);
  }

  return guild;
}

test.beforeEach(() => {
  storedSettings.clear();
  storedTempVcs.clear();
  dbCounts.hydrate = 0;
  dbCounts.get = 0;
  dbCounts.findOwner = 0;
  dbCounts.save = 0;
  dbCounts.updatePanel = 0;
  dbCounts.remove = 0;
  dbCounts.updateSetting = 0;
  nextSaveTempVcError = null;
  resetTempVcRuntimeState();
  clearRenameHistory('vc-1');
  clearRenameHistory('temp-vc-1');
});

test('hub join creates VC in configured category or hub parent, saves record, moves member, and stores panelMessageId', async () => {
  const configuredCat = makeCategory({
    id: 'cat-config',
    overwrites: [{ id: 'role-vip', type: 0, allow: 1024n, deny: 0n }]
  });
  const hubParentCat = makeCategory({ id: 'cat-hub-parent' });
  const hub = makeVoiceChannel({ id: 'hub-1', name: 'Join to Create', parentId: 'cat-hub-parent', parent: hubParentCat });
  const guild = makeGuild({
    id: 'guild-1',
    channels: [configuredCat, hubParentCat, hub]
  });

  storedSettings.set('guild-1', {
    tempVcEnabled: true,
    tempVcHubChannelId: 'hub-1',
    tempVcCategoryId: 'cat-config',
    tempVcNameTemplate: '{user} Lounge',
    tempVcDefaultUserLimit: 6
  });

  const alice = makeMember({ id: 'alice-1', displayName: 'Alice', username: 'alice', channelId: 'hub-1' });
  await handleVoiceStateUpdate(
    { channelId: null, guild, member: alice },
    { channelId: 'hub-1', channel: hub, guild, member: alice }
  );

  assert.equal(guild.createdChannels.length, 1);
  const created = guild.createdChannels[0];
  assert.equal(created.name, 'Alice Lounge');
  assert.equal(created.createOptions.type, ChannelType.GuildVoice);
  assert.equal(created.createOptions.parent, 'cat-config');
  assert.equal(created.createOptions.userLimit, 6);
  assert.ok(created.createOptions.permissionOverwrites.some((o) => o.id === 'role-vip'));
  assert.ok(created.createOptions.permissionOverwrites.some((o) => o.id === 'bot-1'));
  assert.ok(created.createOptions.permissionOverwrites.some((o) => o.id === 'alice-1'));

  assert.deepEqual(alice.voice.setChannelCalls, [created.id]);
  assert.equal(created.sentPayloads.length, 1);
  assert.equal(created.sentPayloads[0].embeds, undefined);
  assert.equal(created.sentPayloads[0].components.length, 1);
  assert.equal(created.sentPayloads[0].components[0].toJSON().type, 17);

  const saved = storedTempVcs.get(created.id);
  assert.equal(saved.guildId, 'guild-1');
  assert.equal(saved.ownerId, 'alice-1');
  assert.equal(saved.panelMessageId, `panel-for-${created.id}`);
  assert.equal(saved.locked, false);

  // Fallback to hub's parent category when tempVcCategoryId is null
  storedSettings.set('guild-1', {
    tempVcEnabled: true,
    tempVcHubChannelId: 'hub-1',
    tempVcCategoryId: null,
    tempVcNameTemplate: "{user}'s VC",
    tempVcDefaultUserLimit: 0
  });
  const bob = makeMember({ id: 'bob-1', displayName: 'Bob', username: 'bob', channelId: 'hub-1' });
  await handleVoiceStateUpdate(
    { channelId: null, guild, member: bob },
    { channelId: 'hub-1', channel: hub, guild, member: bob }
  );

  assert.equal(guild.createdChannels.length, 2);
  const bobRoom = guild.createdChannels[1];
  assert.equal(bobRoom.createOptions.parent, 'cat-hub-parent');
  assert.equal(bobRoom.name, "Bob's VC");
});

test('hub join redirects user who already owns an active temp VC and replaces stale records', async () => {
  const hub = makeVoiceChannel({ id: 'hub-1', name: 'Join to Create' });
  const existingVc = makeVoiceChannel({ id: 'vc-existing', name: "Alice's VC" });
  const guild = makeGuild({
    id: 'guild-1',
    channels: [hub, existingVc]
  });

  storedSettings.set('guild-1', {
    tempVcEnabled: true,
    tempVcHubChannelId: 'hub-1'
  });
  storedTempVcs.set('vc-existing', {
    channelId: 'vc-existing',
    guildId: 'guild-1',
    ownerId: 'alice-1',
    panelMessageId: 'panel-1',
    locked: false,
    createdAt: new Date()
  });

  const alice = makeMember({ id: 'alice-1', displayName: 'Alice', channelId: 'hub-1' });
  await handleVoiceStateUpdate(
    { channelId: null, guild, member: alice },
    { channelId: 'hub-1', channel: hub, guild, member: alice }
  );

  assert.equal(guild.createdChannels.length, 0);
  assert.deepEqual(alice.voice.setChannelCalls, ['vc-existing']);

  // If the stored channel is missing in Discord, drop the stale record and create a fresh one
  guild.channels.cache.delete('vc-existing');
  alice.voice.setChannelCalls.length = 0;
  alice.voice.channelId = 'hub-1';

  await handleVoiceStateUpdate(
    { channelId: null, guild, member: alice },
    { channelId: 'hub-1', channel: hub, guild, member: alice }
  );

  assert.equal(storedTempVcs.has('vc-existing'), false);
  assert.equal(guild.createdChannels.length, 1);
  assert.deepEqual(alice.voice.setChannelCalls, [guild.createdChannels[0].id]);
});

test('concurrent hub joins only create one VC and rapid re-joins respect the 5s cooldown', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] });

  const hub = makeVoiceChannel({ id: 'hub-1', name: 'Join to Create' });
  let releaseCreate;
  const createPaused = new Promise((resolve) => {
    releaseCreate = resolve;
  });

  let pauseNextCreate = true;
  const guild = makeGuild({
    id: 'guild-1',
    channels: [hub],
    onCreateChannel: async () => {
      if (pauseNextCreate) {
        pauseNextCreate = false;
        await createPaused;
      }
    }
  });

  storedSettings.set('guild-1', {
    tempVcEnabled: true,
    tempVcHubChannelId: 'hub-1'
  });

  const alice = makeMember({ id: 'alice-1', displayName: 'Alice', channelId: 'hub-1' });

  const firstJoin = handleVoiceStateUpdate(
    { channelId: null, guild, member: alice },
    { channelId: 'hub-1', channel: hub, guild, member: alice }
  );
  const secondJoin = handleVoiceStateUpdate(
    { channelId: null, guild, member: alice },
    { channelId: 'hub-1', channel: hub, guild, member: alice }
  );

  releaseCreate();
  await Promise.all([firstJoin, secondJoin]);

  assert.equal(guild.createdChannels.length, 1);

  // Room gets deleted (user leaves), then user immediately rejoins within 5s -> blocked by cooldown
  const created = guild.createdChannels[0];
  alice.voice.channelId = null;
  await handleVoiceStateUpdate(
    { channelId: created.id, channel: created, guild, member: alice },
    { channelId: null, guild, member: alice }
  );
  assert.equal(storedTempVcs.size, 0);

  alice.voice.channelId = 'hub-1';
  t.mock.timers.tick(3000);
  await handleVoiceStateUpdate(
    { channelId: null, guild, member: alice },
    { channelId: 'hub-1', channel: hub, guild, member: alice }
  );
  assert.equal(guild.createdChannels.length, 1);

  // After 5s cooldown expires, joining hub creates a new VC
  t.mock.timers.tick(2500);
  await handleVoiceStateUpdate(
    { channelId: null, guild, member: alice },
    { channelId: 'hub-1', channel: hub, guild, member: alice }
  );
  assert.equal(guild.createdChannels.length, 2);
});

test('instant disconnect before move or setChannel failure deletes created VC and DB row', async () => {
  const hub = makeVoiceChannel({ id: 'hub-1', name: 'Join to Create' });
  const alice = makeMember({ id: 'alice-1', displayName: 'Alice', channelId: 'hub-1' });

  let disconnectOnNextCreate = true;
  const guild = makeGuild({
    id: 'guild-1',
    channels: [hub],
    onCreateChannel: async () => {
      if (disconnectOnNextCreate) {
        disconnectOnNextCreate = false;
        alice.voice.channelId = null;
      }
    }
  });

  storedSettings.set('guild-1', {
    tempVcEnabled: true,
    tempVcHubChannelId: 'hub-1'
  });

  await handleVoiceStateUpdate(
    { channelId: null, guild, member: alice },
    { channelId: 'hub-1', channel: hub, guild, member: alice }
  );

  assert.equal(guild.createdChannels.length, 1);
  assert.equal(guild.createdChannels[0].deleteReasons.length, 1);
  assert.equal(alice.voice.setChannelCalls.length, 0);
  assert.equal(storedTempVcs.size, 0);

  // Also when setChannel throws (e.g. Discord 40032 Target user is not connected to voice)
  const bob = makeMember({
    id: 'bob-1',
    displayName: 'Bob',
    channelId: 'hub-1',
    setChannelError: Object.assign(new Error('Target user is not connected to voice.'), { code: 40032 })
  });
  await handleVoiceStateUpdate(
    { channelId: null, guild, member: bob },
    { channelId: 'hub-1', channel: hub, guild, member: bob }
  );

  assert.equal(guild.createdChannels.length, 2);
  assert.equal(bob.voice.setChannelCalls.length, 1);
  assert.equal(guild.createdChannels[1].deleteReasons.length, 1);
  assert.equal(storedTempVcs.size, 0);
});

test('saveTempVc DB failure rolls back by deleting the created Discord channel', async () => {
  const hub = makeVoiceChannel({ id: 'hub-1', name: 'Join to Create' });
  const guild = makeGuild({ id: 'guild-1', channels: [hub] });
  const alice = makeMember({ id: 'alice-1', displayName: 'Alice', channelId: 'hub-1' });

  storedSettings.set('guild-1', {
    tempVcEnabled: true,
    tempVcHubChannelId: 'hub-1'
  });
  nextSaveTempVcError = new Error('Postgres write failed');

  await assert.rejects(
    () =>
      handleVoiceStateUpdate(
        { channelId: null, guild, member: alice },
        { channelId: 'hub-1', channel: hub, guild, member: alice }
      ),
    /Postgres write failed/
  );

  assert.equal(guild.createdChannels.length, 1);
  assert.equal(guild.createdChannels[0].deleteReasons.length, 1);
  assert.equal(alice.voice.setChannelCalls.length, 0);
  assert.equal(storedTempVcs.size, 0);
});

test('leaving a temp VC keeps it alive when another non-bot member remains, even if the owner leaves', async () => {
  const owner = makeMember({ id: 'owner-1', displayName: 'Owner', channelId: null });
  const guest = makeMember({ id: 'guest-1', displayName: 'Guest', channelId: 'vc-1' });
  const vc = makeVoiceChannel({ id: 'vc-1', name: "Owner's VC", members: [guest] });
  const guild = makeGuild({
    id: 'guild-1',
    channels: [vc],
    voiceStates: [{ id: 'guest-1', channelId: 'vc-1', member: guest }]
  });

  storedTempVcs.set('vc-1', {
    channelId: 'vc-1',
    guildId: 'guild-1',
    ownerId: 'owner-1',
    panelMessageId: 'panel-1',
    locked: false,
    createdAt: new Date()
  });

  await handleVoiceStateUpdate(
    { channelId: 'vc-1', channel: vc, guild, member: owner },
    { channelId: null, guild, member: owner }
  );

  assert.equal(vc.deleteReasons.length, 0);
  assert.equal(storedTempVcs.has('vc-1'), true);
});

test('leaving a temp VC deletes it when empty or only bots remain, tolerating 10003 and double leaves', async () => {
  const human = makeMember({ id: 'user-1', displayName: 'User', channelId: null });
  const musicBot = makeMember({ id: 'music-bot', displayName: 'Music', bot: true, channelId: 'vc-1' });
  const vc = makeVoiceChannel({ id: 'vc-1', name: 'Music VC', members: [musicBot] });
  const guild = makeGuild({
    id: 'guild-1',
    channels: [vc],
    voiceStates: [{ id: 'music-bot', channelId: 'vc-1', member: musicBot }]
  });

  storedTempVcs.set('vc-1', {
    channelId: 'vc-1',
    guildId: 'guild-1',
    ownerId: 'user-1',
    panelMessageId: 'panel-1',
    locked: false,
    createdAt: new Date()
  });
  recordRename('vc-1', Date.now());

  await Promise.all([
    handleVoiceStateUpdate(
      { channelId: 'vc-1', channel: vc, guild, member: human },
      { channelId: null, guild, member: human }
    ),
    handleVoiceStateUpdate(
      { channelId: 'vc-1', channel: vc, guild, member: human },
      { channelId: null, guild, member: human }
    )
  ]);

  assert.equal(vc.deleteReasons.length, 1);
  assert.equal(storedTempVcs.has('vc-1'), false);
  assert.equal(checkRenameAllowance('vc-1').allowed, true);

  // 10003 Unknown Channel on delete still removes the DB row cleanly
  const vcGone = makeVoiceChannel({
    id: 'vc-gone',
    name: 'Gone VC',
    deleteError: Object.assign(new Error('Unknown Channel'), { code: 10003 })
  });
  const guild2 = makeGuild({ id: 'guild-2', channels: [vcGone] });
  storedTempVcs.set('vc-gone', {
    channelId: 'vc-gone',
    guildId: 'guild-2',
    ownerId: 'user-2',
    panelMessageId: null,
    locked: false,
    createdAt: new Date()
  });

  await handleVoiceStateUpdate(
    { channelId: 'vc-gone', channel: vcGone, guild: guild2, member: human },
    { channelId: null, guild: guild2, member: human }
  );
  assert.equal(storedTempVcs.has('vc-gone'), false);
});

test('countActiveNonBotMembers reads guild.voiceStates.cache and treats uncached state.member as occupied', () => {
  const botMember = makeMember({ id: 'bot-1', bot: true });
  const vc = makeVoiceChannel({ id: 'vc-1', members: [] });
  const guild = makeGuild({
    id: 'guild-1',
    channels: [vc],
    voiceStates: [
      { id: 'uncached-user', channelId: 'vc-1', member: null },
      { id: 'bot-1', channelId: 'vc-1', member: botMember },
      { id: 'other-user', channelId: 'vc-2', member: null }
    ]
  });

  assert.equal(countActiveNonBotMembers(guild, vc), 1);

  // Falls back to channel.members when guild.voiceStates.cache is absent
  const human = makeMember({ id: 'human-1', bot: false });
  const vcFallback = makeVoiceChannel({ id: 'vc-fallback', members: [human, botMember] });
  assert.equal(countActiveNonBotMembers({ id: 'guild-no-vs' }, vcFallback), 1);
});

test('handleChannelDelete cleans up deleted temp VCs and auto-disables Temp VC if the hub channel is deleted', async () => {
  const vc = makeVoiceChannel({ id: 'vc-1', name: "Owner's VC" });
  const hub = makeVoiceChannel({ id: 'hub-1', name: 'Join to Create' });
  const guild = makeGuild({ id: 'guild-1', channels: [vc, hub] });

  storedTempVcs.set('vc-1', {
    channelId: 'vc-1',
    guildId: 'guild-1',
    ownerId: 'owner-1',
    panelMessageId: 'panel-1',
    locked: false,
    createdAt: new Date()
  });
  recordRename('vc-1', Date.now());
  recordRename('vc-1', Date.now());
  assert.equal(checkRenameAllowance('vc-1').allowed, false);

  await handleChannelDelete(vc);
  assert.equal(storedTempVcs.has('vc-1'), false);
  assert.equal(checkRenameAllowance('vc-1').allowed, true);

  storedSettings.set('guild-1', {
    tempVcEnabled: true,
    tempVcHubChannelId: 'hub-1',
    tempVcCategoryId: 'cat-1'
  });

  await handleChannelDelete(hub);
  const updated = storedSettings.get('guild-1');
  assert.equal(updated.tempVcEnabled, false);
  assert.equal(updated.tempVcHubChannelId, null);
  assert.equal(updated.tempVcCategoryId, 'cat-1');
});

test('reconcileTempVcs drops missing channels/guilds, deletes empty rooms, and keeps occupied rooms including uncached voiceStates', async () => {
  const occupiedVc = makeVoiceChannel({ id: 'vc-occupied', members: [] });
  const emptyVc = makeVoiceChannel({ id: 'vc-empty', members: [] });
  const guild = makeGuild({
    id: 'guild-1',
    channels: [occupiedVc, emptyVc],
    voiceStates: [{ id: 'uncached-human', channelId: 'vc-occupied', member: null }]
  });

  const client = {
    guilds: {
      cache: new Collection([['guild-1', guild]])
    }
  };

  storedTempVcs.set('vc-occupied', {
    channelId: 'vc-occupied',
    guildId: 'guild-1',
    ownerId: 'u-1',
    panelMessageId: 'p-1',
    locked: false,
    createdAt: new Date()
  });
  storedTempVcs.set('vc-empty', {
    channelId: 'vc-empty',
    guildId: 'guild-1',
    ownerId: 'u-2',
    panelMessageId: 'p-2',
    locked: false,
    createdAt: new Date()
  });
  storedTempVcs.set('vc-missing-channel', {
    channelId: 'vc-missing-channel',
    guildId: 'guild-1',
    ownerId: 'u-3',
    panelMessageId: null,
    locked: false,
    createdAt: new Date()
  });
  storedTempVcs.set('vc-missing-guild', {
    channelId: 'vc-missing-guild',
    guildId: 'guild-missing',
    ownerId: 'u-4',
    panelMessageId: null,
    locked: false,
    createdAt: new Date()
  });

  await reconcileTempVcs(client);

  assert.equal(dbCounts.hydrate, 1);
  assert.equal(storedTempVcs.has('vc-occupied'), true);
  assert.equal(occupiedVc.deleteReasons.length, 0);

  assert.equal(storedTempVcs.has('vc-empty'), false);
  assert.equal(emptyVc.deleteReasons.length, 1);

  assert.equal(storedTempVcs.has('vc-missing-channel'), false);
  assert.equal(storedTempVcs.has('vc-missing-guild'), false);
});

test('ignores bots, disabled feature, non-hub joins, missing permissions, and keeps VC if panel send fails', async () => {
  const hub = makeVoiceChannel({ id: 'hub-1', name: 'Join to Create' });
  const other = makeVoiceChannel({ id: 'other-1', name: 'General' });
  const guildNoPerm = makeGuild({
    id: 'guild-noperm',
    botPermissions: [PermissionFlagsBits.ManageChannels],
    channels: [hub, other]
  });

  storedSettings.set('guild-noperm', {
    tempVcEnabled: true,
    tempVcHubChannelId: 'hub-1'
  });

  const botMember = makeMember({ id: 'bot-user', bot: true, channelId: 'hub-1' });
  await handleVoiceStateUpdate(
    { channelId: null, guild: guildNoPerm, member: botMember },
    { channelId: 'hub-1', channel: hub, guild: guildNoPerm, member: botMember }
  );
  assert.equal(guildNoPerm.createdChannels.length, 0);

  const human = makeMember({ id: 'u-1', displayName: 'User', channelId: 'other-1' });
  await handleVoiceStateUpdate(
    { channelId: null, guild: guildNoPerm, member: human },
    { channelId: 'other-1', channel: other, guild: guildNoPerm, member: human }
  );
  assert.equal(guildNoPerm.createdChannels.length, 0);

  // Missing MoveMembers aborts cleanly
  human.voice.channelId = 'hub-1';
  await handleVoiceStateUpdate(
    { channelId: null, guild: guildNoPerm, member: human },
    { channelId: 'hub-1', channel: hub, guild: guildNoPerm, member: human }
  );
  assert.equal(guildNoPerm.createdChannels.length, 0);

  // Disabled tempVcEnabled aborts cleanly even with full permissions
  const guildOk = makeGuild({ id: 'guild-ok', channels: [hub] });
  storedSettings.set('guild-ok', {
    tempVcEnabled: false,
    tempVcHubChannelId: 'hub-1'
  });
  await handleVoiceStateUpdate(
    { channelId: null, guild: guildOk, member: human },
    { channelId: 'hub-1', channel: hub, guild: guildOk, member: human }
  );
  assert.equal(guildOk.createdChannels.length, 0);

  // Panel send failure (e.g. missing SendMessages) keeps VC functional with panelMessageId: null
  storedSettings.set('guild-ok', {
    tempVcEnabled: true,
    tempVcHubChannelId: 'hub-1'
  });
  const origCreate = guildOk.channels.create;
  guildOk.channels.create = async (options) => {
    const ch = await origCreate(options);
    ch.send = async () => {
      throw Object.assign(new Error('Missing Access'), { code: 50013 });
    };
    return ch;
  };

  await handleVoiceStateUpdate(
    { channelId: null, guild: guildOk, member: human },
    { channelId: 'hub-1', channel: hub, guild: guildOk, member: human }
  );
  assert.equal(guildOk.createdChannels.length, 1);
  const createdId = guildOk.createdChannels[0].id;
  assert.equal(guildOk.createdChannels[0].deleteReasons.length, 0);
  assert.equal(storedTempVcs.get(createdId).panelMessageId, null);
});

test('voiceStateUpdate and interactionCreate wrappers route tempvc lifecycle and panel interactions', async () => {
  const hub = makeVoiceChannel({ id: 'hub-1', name: 'Join to Create' });
  const guild = makeGuild({ id: 'guild-1', channels: [hub] });
  storedSettings.set('guild-1', {
    tempVcEnabled: true,
    tempVcHubChannelId: 'hub-1'
  });

  const alice = makeMember({ id: 'alice-1', displayName: 'Alice', channelId: 'hub-1' });
  await handleVoiceState(
    { channelId: null, guild, member: alice },
    { channelId: 'hub-1', channel: hub, guild, member: alice }
  );
  assert.equal(guild.createdChannels.length, 1);

  const created = guild.createdChannels[0];
  const replies = [];
  const tempVcBtn = {
    customId: `tempvc:lock:${created.id}`,
    createdTimestamp: Date.now(),
    user: { id: 'stranger-1' },
    memberPermissions: new PermissionsBitField([]),
    guild,
    client: guild.client,
    deferred: false,
    replied: false,
    isButton: () => true,
    isUserSelectMenu: () => false,
    isModalSubmit: () => false,
    isChatInputCommand: () => false,
    reply: async (payload) => {
      tempVcBtn.replied = true;
      replies.push(payload);
    }
  };

  await handleInteraction(tempVcBtn);
  assert.equal(replies.length, 1);
  assert.equal(replies[0].ephemeral, true);
  assert.match(replies[0].content, /Only the room owner or a server admin/);
});

test('missing ManageRoles (guild or category-level) aborts cleanly, non-Admin overwrites drop ManageRoles/unheld bits, and 50013 on create warns cleanly', async (t) => {
  const warns = [];
  t.mock.method(console, 'warn', (...args) => warns.push(args.join(' ')));

  const hub = makeVoiceChannel({ id: 'hub-1', name: 'Join to Create' });
  const guildMissingRoles = makeGuild({
    id: 'guild-no-roles',
    botPermissions: [PermissionFlagsBits.ManageChannels, PermissionFlagsBits.MoveMembers],
    channels: [hub]
  });
  storedSettings.set('guild-no-roles', {
    tempVcEnabled: true,
    tempVcHubChannelId: 'hub-1'
  });

  const alice = makeMember({ id: 'alice-1', displayName: 'Alice', channelId: 'hub-1' });
  await handleVoiceStateUpdate(
    { channelId: null, guild: guildMissingRoles, member: alice },
    { channelId: 'hub-1', channel: hub, guild: guildMissingRoles, member: alice }
  );
  assert.equal(guildMissingRoles.createdChannels.length, 0);

  // Category-level permissionsFor(me) missing ManageRoles also aborts
  const restrictedCat = makeCategory({
    id: 'cat-restricted',
    permissions: [PermissionFlagsBits.ManageChannels, PermissionFlagsBits.MoveMembers]
  });
  const hubInRestricted = makeVoiceChannel({
    id: 'hub-r',
    name: 'Join',
    parentId: 'cat-restricted',
    parent: restrictedCat
  });
  const guildCatDenied = makeGuild({
    id: 'guild-cat-denied',
    channels: [restrictedCat, hubInRestricted]
  });
  storedSettings.set('guild-cat-denied', {
    tempVcEnabled: true,
    tempVcHubChannelId: 'hub-r',
    tempVcCategoryId: 'cat-restricted'
  });
  alice.voice.channelId = 'hub-r';
  await handleVoiceStateUpdate(
    { channelId: null, guild: guildCatDenied, member: alice },
    { channelId: 'hub-r', channel: hubInRestricted, guild: guildCatDenied, member: alice }
  );
  assert.equal(guildCatDenied.createdChannels.length, 0);

  // Non-Admin bot strips ManageRoles and unheld bits (ManageWebhooks) from category overwrites
  const catWithElevatedOverwrites = makeCategory({
    id: 'cat-elevated',
    permissions: [
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.ManageChannels,
      PermissionFlagsBits.MoveMembers,
      PermissionFlagsBits.ManageRoles
    ],
    overwrites: [
      {
        id: 'role-mod',
        type: 0,
        allow: new PermissionsBitField([
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.ManageRoles,
          PermissionFlagsBits.ManageWebhooks
        ]),
        deny: new PermissionsBitField([PermissionFlagsBits.ManageChannels])
      }
    ]
  });
  const hubElevated = makeVoiceChannel({
    id: 'hub-e',
    name: 'Join',
    parentId: 'cat-elevated',
    parent: catWithElevatedOverwrites
  });
  const guildNonAdmin = makeGuild({
    id: 'guild-non-admin',
    channels: [catWithElevatedOverwrites, hubElevated]
  });
  storedSettings.set('guild-non-admin', {
    tempVcEnabled: true,
    tempVcHubChannelId: 'hub-e',
    tempVcCategoryId: 'cat-elevated'
  });
  alice.voice.channelId = 'hub-e';
  await handleVoiceStateUpdate(
    { channelId: null, guild: guildNonAdmin, member: alice },
    { channelId: 'hub-e', channel: hubElevated, guild: guildNonAdmin, member: alice }
  );
  assert.equal(guildNonAdmin.createdChannels.length, 1);
  const modOverwrite = guildNonAdmin.createdChannels[0].createOptions.permissionOverwrites.find(
    (o) => o.id === 'role-mod'
  );
  const modAllow = new PermissionsBitField(modOverwrite.allow);
  assert.equal(modAllow.has(PermissionFlagsBits.ViewChannel), true);
  assert.equal(modAllow.has(PermissionFlagsBits.ManageRoles), false);
  assert.equal(modAllow.has(PermissionFlagsBits.ManageWebhooks), false);

  // 50013 during guild.channels.create logs descriptive warning and does not throw or save DB record
  storedTempVcs.clear();
  const hub50013 = makeVoiceChannel({ id: 'hub-50013', name: 'Join to Create' });
  const guildCreate50013 = makeGuild({
    id: 'guild-50013',
    channels: [hub50013],
    createError: Object.assign(new Error('Missing Permissions'), { code: 50013 })
  });
  storedSettings.set('guild-50013', {
    tempVcEnabled: true,
    tempVcHubChannelId: 'hub-50013'
  });
  const bob = makeMember({ id: 'bob-50013', displayName: 'Bob', channelId: 'hub-50013' });
  await handleVoiceStateUpdate(
    { channelId: null, guild: guildCreate50013, member: bob },
    { channelId: 'hub-50013', channel: hub50013, guild: guildCreate50013, member: bob }
  );
  assert.equal(storedTempVcs.size, 0);
  assert.ok(warns.some((msg) => /50013/.test(msg)));
});

test('postControlPanel uses updateTempVcPanelMessage so concurrently deleted channel is never resurrected', async () => {
  const hub = makeVoiceChannel({ id: 'hub-1', name: 'Join to Create' });
  const guild = makeGuild({ id: 'guild-1', channels: [hub] });
  storedSettings.set('guild-1', {
    tempVcEnabled: true,
    tempVcHubChannelId: 'hub-1'
  });

  const origCreate = guild.channels.create;
  guild.channels.create = async (options) => {
    const ch = await origCreate(options);
    ch.send = async () => {
      // Simulate channel deletion removing DB record while panel send is in flight.
      storedTempVcs.delete(ch.id);
      return { id: 'panel-late-msg' };
    };
    return ch;
  };

  const alice = makeMember({ id: 'alice-1', displayName: 'Alice', channelId: 'hub-1' });
  await handleVoiceStateUpdate(
    { channelId: null, guild, member: alice },
    { channelId: 'hub-1', channel: hub, guild, member: alice }
  );

  assert.equal(dbCounts.save, 1);
  assert.equal(storedTempVcs.size, 0);
});

test('lifecycle posts created/deleted logs to tempVcLogChannelId and clears it if the log channel is deleted', async () => {
  const logMessages = [];
  const logChannel = {
    id: 'log-1',
    isTextBased: () => true,
    send: async (payload) => logMessages.push(payload)
  };
  const hub = makeVoiceChannel({ id: 'hub-1', name: 'Join to Create' });
  const guild = makeGuild({ id: 'guild-1', channels: [hub, logChannel] });
  storedSettings.set('guild-1', {
    tempVcEnabled: true,
    tempVcHubChannelId: 'hub-1',
    tempVcLogChannelId: 'log-1'
  });

  const alice = makeMember({ id: 'alice-1', displayName: 'Alice', channelId: 'hub-1' });
  await handleVoiceStateUpdate(
    { channelId: null, guild, member: alice },
    { channelId: 'hub-1', channel: hub, guild, member: alice }
  );
  // Allow non-blocking log promise to settle
  await new Promise((r) => setImmediate(r));
  assert.equal(logMessages.length, 1);
  assert.match(logMessages[0].embeds[0].toJSON().title, /Created/);

  const createdVcId = [...storedTempVcs.keys()][0];
  const createdVc = guild.channels.cache.get(createdVcId);
  guild.voiceStates.cache.clear();
  await handleVoiceStateUpdate(
    { channelId: createdVcId, channel: createdVc, guild, member: alice },
    { channelId: null, channel: null, guild, member: alice }
  );
  await new Promise((r) => setImmediate(r));
  assert.equal(logMessages.length, 2);
  assert.match(logMessages[1].embeds[0].toJSON().title, /Deleted/);

  await handleChannelDelete({ id: 'log-1', guildId: 'guild-1', guild });
  assert.equal(storedSettings.get('guild-1').tempVcLogChannelId, null);
});

test('multi-hub spawns rooms using each hub preset/template/limit and keeps Temp VC enabled until last hub is deleted', async () => {
  const catGames = makeCategory({ id: 'cat-games' });
  const duoHub = makeVoiceChannel({ id: 'hub-duo', name: 'Join Duo', parentId: 'cat-games', parent: catGames });
  const squadHub = makeVoiceChannel({ id: 'hub-squad', name: 'Join Squad', parentId: 'cat-games', parent: catGames });
  const guild = makeGuild({ id: 'guild-1', channels: [catGames, duoHub, squadHub] });

  storedSettings.set('guild-1', {
    tempVcEnabled: true,
    tempVcHubChannelId: 'hub-duo',
    tempVcHubs: [
      { channelId: 'hub-duo', categoryId: 'cat-games', nameTemplate: "{user}'s Duo", userLimit: 2, preset: 'duo' },
      { channelId: 'hub-squad', categoryId: 'cat-games', nameTemplate: "{user}'s Squad", userLimit: 4, preset: 'squad' }
    ]
  });

  const alice = makeMember({ id: 'alice-1', displayName: 'Alice', channelId: 'hub-duo' });
  await handleVoiceStateUpdate(
    { channelId: null, guild, member: alice },
    { channelId: 'hub-duo', channel: duoHub, guild, member: alice }
  );

  const bob = makeMember({ id: 'bob-1', displayName: 'Bob', channelId: 'hub-squad' });
  await handleVoiceStateUpdate(
    { channelId: null, guild, member: bob },
    { channelId: 'hub-squad', channel: squadHub, guild, member: bob }
  );

  assert.equal(guild.createdChannels.length, 2);
  assert.equal(guild.createdChannels[0].name, "Alice's Duo");
  assert.equal(guild.createdChannels[0].createOptions.userLimit, 2);
  assert.equal(guild.createdChannels[1].name, "Bob's Squad");
  assert.equal(guild.createdChannels[1].createOptions.userLimit, 4);

  // Deleting one hub keeps Temp VC enabled with the remaining hub
  await handleChannelDelete({ id: 'hub-duo', guildId: 'guild-1', guild });
  assert.equal(storedSettings.get('guild-1').tempVcEnabled, true);
  assert.equal(storedSettings.get('guild-1').tempVcHubChannelId, 'hub-squad');
  assert.equal(storedSettings.get('guild-1').tempVcHubs.length, 1);

  // Deleting the final hub disables Temp VC
  await handleChannelDelete({ id: 'hub-squad', guildId: 'guild-1', guild });
  assert.equal(storedSettings.get('guild-1').tempVcEnabled, false);
  assert.equal(storedSettings.get('guild-1').tempVcHubChannelId, null);
  assert.equal(storedSettings.get('guild-1').tempVcHubs.length, 0);
});


