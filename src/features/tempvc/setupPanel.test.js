const test = require('node:test');
const assert = require('node:assert/strict');
const {
  ChannelType,
  Collection,
  MessageFlags,
  PermissionFlagsBits,
  PermissionsBitField
} = require('discord.js');
const { defaults } = require('../../data/settings');

const guildConfigPath = require.resolve('../../data/guildConfig');
const tempVoicePath = require.resolve('../../data/tempVoice');

const storedSettings = new Map();
const storedTempVcs = new Map();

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
    listGuildTempVcs: async (guildId) =>
      [...storedTempVcs.values()]
        .filter((row) => row.guildId === guildId)
        .map((row) => structuredClone(row))
  }
};

const {
  buildTempVcSetupPayload,
  buildTempVcHubsSetupPayload,
  handleTempVcSetupInteraction
} = require('./setupPanel');

function inspectContainer(payload) {
  assert.equal(payload.embeds, undefined);
  assert.equal((payload.flags & MessageFlags.IsComponentsV2) === MessageFlags.IsComponentsV2, true);
  assert.equal(payload.components.length, 1);
  const container = payload.components[0].toJSON();
  assert.equal(container.type, 17);
  const texts = container.components.filter((c) => c.type === 10).map((c) => c.content);
  const rows = container.components.filter((c) => c.type === 1).map((r) => r.components);
  const buttons = rows.flat().filter((c) => c.type === 2);
  return { container, joinedText: texts.join('\n'), rows, buttons };
}

function makeGuild({
  id = 'guild-1',
  botPermissions = [
    PermissionFlagsBits.ManageChannels,
    PermissionFlagsBits.MoveMembers,
    PermissionFlagsBits.ManageRoles
  ]
} = {}) {
  const createdChannels = [];
  let seq = 1;
  const cache = new Collection();
  return {
    id,
    createdChannels,
    members: {
      me: botPermissions ? { permissions: new PermissionsBitField(botPermissions) } : null
    },
    channels: {
      cache,
      create: async (opts) => {
        const ch = {
          id: `ch-${seq++}`,
          name: opts.name,
          type: opts.type,
          parentId: opts.parent ?? null,
          delete: async () => {}
        };
        createdChannels.push(ch);
        cache.set(ch.id, ch);
        return ch;
      }
    }
  };
}

function makeInteraction({
  customId,
  guildId = 'guild-1',
  userId = 'admin-1',
  inGuild = true,
  permissions = [PermissionFlagsBits.ManageGuild],
  kind = 'button',
  values = [],
  fields = {},
  fromMessage = true,
  guild = null
}) {
  const calls = [];
  const interaction = {
    customId,
    guildId: inGuild ? guildId : null,
    user: { id: userId },
    memberPermissions: new PermissionsBitField(permissions),
    guild: guild || makeGuild({ id: guildId }),
    values,
    deferred: false,
    replied: false,
    calls,
    fields: {
      getTextInputValue: (key) => fields[key]
    },
    inGuild: () => inGuild,
    isButton: () => kind === 'button',
    isChannelSelectMenu: () => kind === 'channelSelect',
    isStringSelectMenu: () => kind === 'stringSelect',
    isModalSubmit: () => kind === 'modal',
    isFromMessage: () => fromMessage,
    deferUpdate: async () => {
      interaction.deferred = true;
      calls.push({ type: 'deferUpdate' });
    },
    update: async (payload) => {
      interaction.replied = true;
      calls.push({ type: 'update', payload });
    },
    editReply: async (payload) => {
      calls.push({ type: 'editReply', payload });
    },
    reply: async (payload) => {
      interaction.replied = true;
      calls.push({ type: 'reply', payload });
    },
    followUp: async (payload) => {
      calls.push({ type: 'followUp', payload });
    },
    showModal: async (modal) => {
      interaction.replied = true;
      calls.push({ type: 'showModal', modal });
    }
  };
  return interaction;
}

test.beforeEach(() => {
  storedSettings.clear();
  storedTempVcs.clear();
});

test('buildTempVcSetupPayload renders V2 Container with 3 selects and 2 balanced button rows', () => {
  const payload = buildTempVcSetupPayload(defaults(), [], { ephemeral: true });
  assert.equal(payload.flags, MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral);

  const v2 = inspectContainer(payload);
  assert.equal(v2.rows.length, 5);
  assert.deepEqual(
    v2.rows.slice(0, 3).map((r) => r[0].custom_id),
    ['tempvc-setup:hub', 'tempvc-setup:category', 'tempvc-setup:log']
  );
  assert.deepEqual(
    v2.rows[3].map((b) => b.custom_id),
    [
      'tempvc-setup:toggle',
      'tempvc-setup:auto-setup',
      'tempvc-setup:presets',
      'tempvc-setup:edit',
      'tempvc-setup:hubs'
    ]
  );
  assert.deepEqual(
    v2.rows[4].map((b) => b.custom_id),
    [
      'tempvc-setup:clear-category',
      'tempvc-setup:clear-log',
      'tempvc-setup:refresh',
      'tempvc-setup:close'
    ]
  );
});

test('handleTempVcSetupInteraction ignores non-setup customIds and blocks non-admins', async () => {
  const other = makeInteraction({ customId: 'tempvc:lock:vc-1' });
  assert.equal(await handleTempVcSetupInteraction(other), false);

  const nonAdmin = makeInteraction({
    customId: 'tempvc-setup:toggle',
    permissions: []
  });
  assert.equal(await handleTempVcSetupInteraction(nonAdmin), true);
  assert.equal(nonAdmin.calls[0].type, 'reply');
  assert.match(nonAdmin.calls[0].payload.content, /Manage Server/i);
});

test('auto-setup and + Duo/Trio/Squad buttons create trigger VCs and enable Temp VC', async () => {
  const guild = makeGuild();

  const autoBtn = makeInteraction({ customId: 'tempvc-setup:auto-setup', guild });
  assert.equal(await handleTempVcSetupInteraction(autoBtn), true);
  assert.deepEqual(
    guild.createdChannels.map((c) => c.name),
    ['Temp Voice', 'Join to Create']
  );
  assert.equal(effectiveSettings('guild-1').tempVcEnabled, true);
  assert.equal(effectiveSettings('guild-1').tempVcHubs.length, 1);

  const presetsBtn = makeInteraction({ customId: 'tempvc-setup:presets', guild });
  assert.equal(await handleTempVcSetupInteraction(presetsBtn), true);
  assert.deepEqual(
    guild.createdChannels.map((c) => c.name),
    ['Temp Voice', 'Join to Create', 'Join Duo', 'Join Trio', 'Join Squad']
  );
  assert.equal(effectiveSettings('guild-1').tempVcHubs.length, 4);
  const refreshed = inspectContainer(presetsBtn.calls.find((c) => c.type === 'editReply').payload);
  assert.match(refreshed.joinedText, /Trigger VCs \(4\)/);
});

test('auto-setup blocks cleanly when bot lacks required permissions', async () => {
  const guild = makeGuild({ botPermissions: [PermissionFlagsBits.ManageChannels] });
  const autoBtn = makeInteraction({ customId: 'tempvc-setup:auto-setup', guild });
  assert.equal(await handleTempVcSetupInteraction(autoBtn), true);
  assert.equal(guild.createdChannels.length, 0);
  const followUp = autoBtn.calls.find((c) => c.type === 'followUp');
  assert.match(followUp.payload.content, /Move Members/);
  assert.match(followUp.payload.content, /Manage Roles/);
});

test('selects, toggle, edit modal, manage hubs view, unlink, and close all work inside V2 containers', async () => {
  const guild = makeGuild();

  // Toggle without hubs warns and stays disabled
  const toggleEmpty = makeInteraction({ customId: 'tempvc-setup:toggle', guild });
  await handleTempVcSetupInteraction(toggleEmpty);
  assert.equal(effectiveSettings('guild-1').tempVcEnabled, false);
  assert.equal(toggleEmpty.calls.some((c) => c.type === 'followUp'), true);

  // Bind hub, category, log via selects
  const pickHub = makeInteraction({
    customId: 'tempvc-setup:hub',
    kind: 'channelSelect',
    values: ['hub-99'],
    guild
  });
  await handleTempVcSetupInteraction(pickHub);
  assert.equal(effectiveSettings('guild-1').tempVcEnabled, true);
  assert.equal(effectiveSettings('guild-1').tempVcHubChannelId, 'hub-99');

  const pickCat = makeInteraction({
    customId: 'tempvc-setup:category',
    kind: 'channelSelect',
    values: ['cat-99'],
    guild
  });
  await handleTempVcSetupInteraction(pickCat);
  assert.equal(effectiveSettings('guild-1').tempVcCategoryId, 'cat-99');

  const pickLog = makeInteraction({
    customId: 'tempvc-setup:log',
    kind: 'channelSelect',
    values: ['log-99'],
    guild
  });
  await handleTempVcSetupInteraction(pickLog);
  assert.equal(effectiveSettings('guild-1').tempVcLogChannelId, 'log-99');

  // Clear category and log
  await handleTempVcSetupInteraction(makeInteraction({ customId: 'tempvc-setup:clear-category', guild }));
  await handleTempVcSetupInteraction(makeInteraction({ customId: 'tempvc-setup:clear-log', guild }));
  assert.equal(effectiveSettings('guild-1').tempVcCategoryId, null);
  assert.equal(effectiveSettings('guild-1').tempVcLogChannelId, null);

  // Edit button opens modal without deferring, modal submit updates V2 container
  const editBtn = makeInteraction({ customId: 'tempvc-setup:edit', guild });
  await handleTempVcSetupInteraction(editBtn);
  assert.equal(editBtn.calls[0].type, 'showModal');
  assert.equal(editBtn.calls[0].modal.toJSON().custom_id, 'tempvc-setup:modal');

  const modalSubmit = makeInteraction({
    customId: 'tempvc-setup:modal',
    kind: 'modal',
    fields: { name_template: '{user} Chill', user_limit: '6' },
    guild
  });
  await handleTempVcSetupInteraction(modalSubmit);
  assert.equal(effectiveSettings('guild-1').tempVcNameTemplate, '{user} Chill');
  assert.equal(effectiveSettings('guild-1').tempVcDefaultUserLimit, 6);
  assert.equal(modalSubmit.calls[0].type, 'update');
  assert.match(inspectContainer(modalSubmit.calls[0].payload).joinedText, /\{user\} Chill/);

  // Manage Hubs sub-view -> create Duo -> unlink hub-99 -> Back
  const hubsPayload = buildTempVcHubsSetupPayload(effectiveSettings('guild-1'));
  assert.equal(inspectContainer(hubsPayload).rows.length, 2);

  const openHubs = makeInteraction({ customId: 'tempvc-setup:hubs', guild });
  await handleTempVcSetupInteraction(openHubs);
  assert.match(inspectContainer(openHubs.calls[1].payload).joinedText, /Trigger Channels/);

  const createDuo = makeInteraction({ customId: 'tempvc-setup:hub-create:duo', guild });
  await handleTempVcSetupInteraction(createDuo);
  assert.equal(effectiveSettings('guild-1').tempVcHubs.length, 2);

  const removeHub99 = makeInteraction({
    customId: 'tempvc-setup:hub-remove',
    kind: 'stringSelect',
    values: ['hub-99'],
    guild
  });
  await handleTempVcSetupInteraction(removeHub99);
  assert.equal(effectiveSettings('guild-1').tempVcHubs.length, 1);

  // Close edits into a valid V2 container (no legacy content field)
  const closeBtn = makeInteraction({ customId: 'tempvc-setup:close', guild });
  await handleTempVcSetupInteraction(closeBtn);
  const closed = inspectContainer(closeBtn.calls[1].payload);
  assert.match(closed.joinedText, /closed/i);
});
