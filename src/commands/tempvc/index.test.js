const test = require('node:test');
const assert = require('node:assert/strict');
const { ChannelType, PermissionFlagsBits, PermissionsBitField } = require('discord.js');
const { defaults } = require('../../data/settings');

const guildConfigPath = require.resolve('../../data/guildConfig');
const tempVoicePath = require.resolve('../../data/tempVoice');

const storedSettings = new Map();
const storedTempVcs = new Map();
const updateCalls = [];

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
      updateCalls.push({ guildId, key, value });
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

const { data, execute } = require('./index');
const { commandMap } = require('../index');

function resetStubs() {
  storedSettings.clear();
  storedTempVcs.clear();
  updateCalls.length = 0;
}

function makeInteraction({
  guildId = 'guild-1',
  userId = 'user-1',
  inGuild = true,
  memberPermissions = new PermissionsBitField([PermissionFlagsBits.ManageGuild]),
  botPermissions = new PermissionsBitField([
    PermissionFlagsBits.ManageChannels,
    PermissionFlagsBits.MoveMembers,
    PermissionFlagsBits.ManageRoles
  ]),
  subcommandGroup = null,
  subcommand,
  channels = {},
  strings = {},
  integers = {},
  booleans = {},
  onCreateChannel = null,
  events = null
}) {
  const replies = [];
  const calls = [];
  const createdChannels = [];
  const createdChannelObjects = [];
  let nextChannelNum = 100;

  const guild = inGuild
    ? {
        id: guildId,
        members: {
          me: botPermissions ? { permissions: botPermissions } : null
        },
        channels: {
          create: async (options) => {
            if (events) events.push(`create:${options.name}`);
            if (onCreateChannel) await onCreateChannel(options);
            nextChannelNum += 1;
            const deletedReasons = [];
            const created = {
              id: `created-${nextChannelNum}`,
              name: options.name,
              type: options.type,
              parentId: options.parent || null,
              deletedReasons,
              delete: async (reason) => {
                deletedReasons.push(reason);
                if (events) events.push(`delete:${options.name}`);
              }
            };
            createdChannels.push(options);
            createdChannelObjects.push(created);
            return created;
          }
        }
      }
    : null;

  const interaction = {
    guildId: inGuild ? guildId : null,
    user: { id: userId },
    inGuild: () => inGuild,
    memberPermissions,
    guild,
    deferred: false,
    replied: false,
    options: {
      getSubcommandGroup: () => subcommandGroup,
      getSubcommand: () => subcommand,
      getChannel: (name) => channels[name] ?? null,
      getString: (name) => (name in strings ? strings[name] : null),
      getInteger: (name) => (name in integers ? integers[name] : null),
      getBoolean: (name) => (name in booleans ? booleans[name] : null)
    },
    reply: async (payload) => {
      if (interaction.deferred || interaction.replied) {
        throw new Error('Interaction has already been acknowledged.');
      }
      interaction.replied = true;
      if (events) events.push('reply');
      replies.push(payload);
      calls.push({ type: 'reply', payload });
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
    replies,
    calls,
    createdChannels,
    createdChannelObjects
  };
  return interaction;
}

test('command metadata and registry registration', () => {
  assert.equal(data.name, 'tempvc');
  const json = data.toJSON();
  assert.deepEqual(
    json.options.map((opt) => opt.name),
    ['setup', 'disable', 'status', 'config', 'hub']
  );
  assert.equal(commandMap.get('tempvc'), require('./index'));
});

test('non-guild invocation is rejected ephemerally', async () => {
  resetStubs();
  const interaction = makeInteraction({
    inGuild: false,
    subcommand: 'status'
  });

  await execute(interaction);

  assert.equal(interaction.replies.length, 1);
  assert.equal(interaction.replies[0].ephemeral, true);
  assert.equal(interaction.replies[0].content, 'This command can only be used inside a server.');
});

test('unauthorized member without ManageGuild gets ephemeral denial', async () => {
  resetStubs();
  const interaction = makeInteraction({
    memberPermissions: new PermissionsBitField(),
    subcommand: 'setup'
  });

  await execute(interaction);

  assert.equal(interaction.replies.length, 1);
  assert.equal(interaction.replies[0].ephemeral, true);
  assert.equal(interaction.replies[0].content, 'You need Manage Server permission.');
  assert.equal(interaction.createdChannels.length, 0);
  assert.equal(updateCalls.length, 0);
});

test('/tempvc setup with no options creates Temp Voice category and Join to Create hub VC', async () => {
  resetStubs();
  const events = [];
  const interaction = makeInteraction({ subcommand: 'setup', events });

  await execute(interaction);

  assert.equal(interaction.createdChannels.length, 2);
  assert.equal(interaction.createdChannels[0].name, 'Temp Voice');
  assert.equal(interaction.createdChannels[0].type, ChannelType.GuildCategory);
  assert.equal(interaction.createdChannels[1].name, 'Join to Create');
  assert.equal(interaction.createdChannels[1].type, ChannelType.GuildVoice);
  assert.equal(interaction.createdChannels[1].parent, 'created-101');

  const settings = effectiveSettings('guild-1');
  assert.equal(settings.tempVcEnabled, true);
  assert.equal(settings.tempVcCategoryId, 'created-101');
  assert.equal(settings.tempVcHubChannelId, 'created-102');

  assert.deepEqual(events, ['deferReply', 'create:Temp Voice', 'create:Join to Create', 'editReply']);
  assert.deepEqual(interaction.calls[0], { type: 'deferReply', payload: { ephemeral: true } });
  assert.equal(interaction.calls[1].type, 'editReply');
  assert.match(interaction.calls[1].payload.content, /<#created-102>/);
  assert.match(interaction.calls[1].payload.content, /<#created-101>/);
});

test('/tempvc setup with existing category and no hub creates only the hub VC in that category', async () => {
  resetStubs();
  const interaction = makeInteraction({
    subcommand: 'setup',
    channels: {
      category: { id: 'cat-55', type: ChannelType.GuildCategory }
    }
  });

  await execute(interaction);

  assert.equal(interaction.createdChannels.length, 1);
  assert.equal(interaction.createdChannels[0].name, 'Join to Create');
  assert.equal(interaction.createdChannels[0].type, ChannelType.GuildVoice);
  assert.equal(interaction.createdChannels[0].parent, 'cat-55');

  const settings = effectiveSettings('guild-1');
  assert.equal(settings.tempVcEnabled, true);
  assert.equal(settings.tempVcCategoryId, 'cat-55');
  assert.equal(settings.tempVcHubChannelId, 'created-101');
  assert.equal(interaction.calls[0].type, 'deferReply');
  assert.equal(interaction.calls[1].type, 'editReply');
});

test('/tempvc setup with existing hub binds without creating channels and applies options', async () => {
  resetStubs();
  const interaction = makeInteraction({
    subcommand: 'setup',
    channels: {
      hub: { id: 'hub-99', type: ChannelType.GuildVoice, parentId: 'cat-42' }
    },
    strings: {
      name_template: 'Room: {user}'
    },
    integers: {
      user_limit: 5
    }
  });

  await execute(interaction);

  assert.equal(interaction.createdChannels.length, 0);

  const settings = effectiveSettings('guild-1');
  assert.equal(settings.tempVcEnabled, true);
  assert.equal(settings.tempVcHubChannelId, 'hub-99');
  assert.equal(settings.tempVcCategoryId, 'cat-42');
  assert.equal(settings.tempVcNameTemplate, 'Room: {user}');
  assert.equal(settings.tempVcDefaultUserLimit, 5);

  assert.deepEqual(interaction.calls[0], { type: 'deferReply', payload: { ephemeral: true } });
  assert.equal(interaction.calls[1].type, 'editReply');
  assert.match(interaction.calls[1].payload.content, /<#hub-99>/);
  assert.match(interaction.calls[1].payload.content, /<#cat-42>/);
  assert.match(interaction.calls[1].payload.content, /Room: \{user\}/);
  assert.match(interaction.calls[1].payload.content, /5/);
});

test('/tempvc setup refuses cleanly when bot lacks ManageChannels, MoveMembers, or ManageRoles', async () => {
  resetStubs();
  const interaction = makeInteraction({
    subcommand: 'setup',
    botPermissions: new PermissionsBitField([
      PermissionFlagsBits.ManageChannels,
      PermissionFlagsBits.ManageRoles
    ])
  });

  await execute(interaction);

  assert.equal(interaction.createdChannels.length, 0);
  assert.equal(updateCalls.length, 0);
  assert.equal(interaction.replies.length, 1);
  assert.equal(interaction.replies[0].ephemeral, true);
  assert.match(interaction.replies[0].content, /Move Members/i);

  resetStubs();
  const missingManageRoles = makeInteraction({
    subcommand: 'setup',
    botPermissions: new PermissionsBitField([
      PermissionFlagsBits.ManageChannels,
      PermissionFlagsBits.MoveMembers
    ])
  });

  await execute(missingManageRoles);

  assert.equal(missingManageRoles.createdChannels.length, 0);
  assert.equal(updateCalls.length, 0);
  assert.equal(missingManageRoles.replies.length, 1);
  assert.equal(missingManageRoles.replies[0].ephemeral, true);
  assert.match(missingManageRoles.replies[0].content, /Manage Roles/i);
});

test('/tempvc setup checks category-level permissionsFor(me) when category is provided', async () => {
  resetStubs();
  const interaction = makeInteraction({
    subcommand: 'setup',
    botPermissions: new PermissionsBitField([
      PermissionFlagsBits.ManageChannels,
      PermissionFlagsBits.MoveMembers,
      PermissionFlagsBits.ManageRoles
    ]),
    channels: {
      category: {
        id: 'cat-restricted',
        type: ChannelType.GuildCategory,
        permissionsFor: () =>
          new PermissionsBitField([
            PermissionFlagsBits.ManageChannels,
            PermissionFlagsBits.MoveMembers
          ])
      }
    }
  });

  await execute(interaction);

  assert.equal(interaction.createdChannels.length, 0);
  assert.equal(updateCalls.length, 0);
  assert.equal(interaction.calls.length, 1);
  assert.equal(interaction.calls[0].type, 'reply');
  assert.equal(interaction.calls[0].payload.ephemeral, true);
  assert.match(interaction.calls[0].payload.content, /Manage Roles/i);
});

test('/tempvc setup rolls back auto-created Temp Voice category when Join to Create creation fails', async (t) => {
  resetStubs();
  t.mock.method(console, 'warn', () => {});
  const events = [];
  const interaction = makeInteraction({
    subcommand: 'setup',
    events,
    onCreateChannel: async (options) => {
      if (options.type === ChannelType.GuildVoice) {
        throw Object.assign(new Error('Missing Permissions'), { code: 50013 });
      }
    }
  });

  await execute(interaction);

  assert.equal(interaction.createdChannelObjects.length, 1);
  assert.deepEqual(interaction.createdChannelObjects[0].deletedReasons, [
    'Rollback failed Temp VC setup'
  ]);
  assert.equal(updateCalls.length, 0);
  assert.deepEqual(events, [
    'deferReply',
    'create:Temp Voice',
    'create:Join to Create',
    'delete:Temp Voice',
    'editReply'
  ]);
  assert.match(interaction.calls[1].payload.content, /Failed to create the \*\*Join to Create\*\*/);
});

test('/tempvc setup refuses when bot permissions object is missing', async () => {
  resetStubs();
  const interaction = makeInteraction({
    subcommand: 'setup',
    botPermissions: null
  });

  await execute(interaction);

  assert.equal(interaction.createdChannels.length, 0);
  assert.equal(updateCalls.length, 0);
  assert.equal(interaction.replies.length, 1);
  assert.equal(interaction.replies[0].ephemeral, true);
  assert.match(interaction.replies[0].content, /Manage Channels/i);
  assert.match(interaction.replies[0].content, /Move Members/i);
  assert.match(interaction.replies[0].content, /Manage Roles/i);
});

test('/tempvc setup validates name_template and user_limit before creating channels', async () => {
  resetStubs();
  const interaction = makeInteraction({
    subcommand: 'setup',
    strings: { name_template: '   ' }
  });

  await execute(interaction);

  assert.equal(interaction.createdChannels.length, 0);
  assert.equal(updateCalls.length, 0);
  assert.equal(interaction.replies.length, 1);
  assert.equal(interaction.replies[0].ephemeral, true);
  assert.match(interaction.replies[0].content, /cannot be empty/);
});

test('/tempvc disable sets tempVcEnabled to false', async () => {
  resetStubs();
  storedSettings.set('guild-1', { ...defaults(), tempVcEnabled: true });

  const interaction = makeInteraction({ subcommand: 'disable' });
  await execute(interaction);

  assert.equal(effectiveSettings('guild-1').tempVcEnabled, false);
  assert.equal(interaction.replies.length, 1);
  assert.equal(interaction.replies[0].ephemeral, true);
  assert.match(interaction.replies[0].content, /disabled/i);
});

test('/tempvc status displays config and active temp VCs from listGuildTempVcs', async () => {
  resetStubs();
  storedSettings.set('guild-1', {
    ...defaults(),
    tempVcEnabled: true,
    tempVcHubChannelId: 'hub-1',
    tempVcCategoryId: 'cat-1',
    tempVcNameTemplate: '{username} Lounge',
    tempVcDefaultUserLimit: 4
  });
  storedTempVcs.set('vc-1', {
    channelId: 'vc-1',
    guildId: 'guild-1',
    ownerId: 'owner-1',
    panelMessageId: 'msg-1',
    locked: false,
    createdAt: '2026-12-08T00:00:00.000Z'
  });
  storedTempVcs.set('vc-2', {
    channelId: 'vc-2',
    guildId: 'guild-1',
    ownerId: 'owner-2',
    panelMessageId: 'msg-2',
    locked: true,
    createdAt: '2026-12-08T00:00:00.000Z'
  });
  storedTempVcs.set('vc-other', {
    channelId: 'vc-other',
    guildId: 'guild-2',
    ownerId: 'owner-3',
    panelMessageId: 'msg-3',
    locked: false,
    createdAt: '2026-12-08T00:00:00.000Z'
  });

  const interaction = makeInteraction({ subcommand: 'status' });
  await execute(interaction);

  assert.equal(interaction.replies.length, 1);
  assert.equal(interaction.replies[0].ephemeral, true);
  const embed = interaction.replies[0].embeds[0].toJSON();
  const fieldByName = (needle) => embed.fields.find((f) => f.name.includes(needle));

  assert.equal(fieldByName('Status').value, 'Enabled');
  assert.equal(fieldByName('Hub').value, '<#hub-1>');
  assert.equal(fieldByName('Category').value, '<#cat-1>');
  assert.equal(fieldByName('Name Template').value, '{username} Lounge');
  assert.equal(fieldByName('Default User Limit').value, '4');
  assert.match(fieldByName('Active Temp VCs').value, /<#vc-1> — <@owner-1> \(Unlocked\)/);
  assert.match(fieldByName('Active Temp VCs').value, /<#vc-2> — <@owner-2> \(Locked\)/);
  assert.doesNotMatch(fieldByName('Active Temp VCs').value, /vc-other/);
});

test('/tempvc status shows defaults when unconfigured and no active temp VCs', async () => {
  resetStubs();
  const interaction = makeInteraction({ subcommand: 'status' });
  await execute(interaction);

  assert.equal(interaction.replies.length, 1);
  assert.equal(interaction.replies[0].ephemeral, true);
  const embed = interaction.replies[0].embeds[0].toJSON();
  const fieldByName = (needle) => embed.fields.find((f) => f.name.includes(needle));

  assert.equal(fieldByName('Status').value, 'Disabled');
  assert.equal(fieldByName('Hub').value, 'Not set');
  assert.equal(fieldByName('Category').value, 'Inherit hub category');
  assert.equal(fieldByName('Default User Limit').value, 'Unlimited');
  assert.equal(fieldByName('Active Temp VCs').value, 'None');
});

test('/tempvc config requires at least one option', async () => {
  resetStubs();
  const interaction = makeInteraction({ subcommand: 'config' });

  await execute(interaction);

  assert.equal(updateCalls.length, 0);
  assert.equal(interaction.replies.length, 1);
  assert.equal(interaction.replies[0].ephemeral, true);
  assert.equal(
    interaction.replies[0].content,
    'Provide at least one option to update (`name_template`, `user_limit`, `log_channel`, or `clear_log_channel`).'
  );
});

test('/tempvc setup and config set and clear tempVcLogChannelId', async () => {
  resetStubs();
  const setup = makeInteraction({
    subcommand: 'setup',
    channels: {
      hub: { id: 'hub-9', parentId: 'cat-9' },
      log_channel: { id: 'log-9' }
    }
  });
  await execute(setup);
  assert.equal(effectiveSettings('guild-1').tempVcLogChannelId, 'log-9');
  assert.match(setup.calls[1].payload.content, /<#log-9>/);

  const conflict = makeInteraction({
    subcommand: 'config',
    channels: { log_channel: { id: 'log-10' } },
    booleans: { clear_log_channel: true }
  });
  await execute(conflict);
  assert.match(conflict.replies[0].content, /not both/i);
  assert.equal(effectiveSettings('guild-1').tempVcLogChannelId, 'log-9');

  const clear = makeInteraction({
    subcommand: 'config',
    booleans: { clear_log_channel: true }
  });
  await execute(clear);
  assert.equal(effectiveSettings('guild-1').tempVcLogChannelId, null);
  assert.match(clear.calls[1].payload.content, /Cleared/i);
});

test('/tempvc config defers ephemerally, validates and saves name_template and user_limit', async () => {
  resetStubs();
  const interaction = makeInteraction({
    subcommand: 'config',
    strings: { name_template: 'Chill ({user})' },
    integers: { user_limit: 8 }
  });

  await execute(interaction);

  const settings = effectiveSettings('guild-1');
  assert.equal(settings.tempVcNameTemplate, 'Chill ({user})');
  assert.equal(settings.tempVcDefaultUserLimit, 8);
  assert.deepEqual(interaction.calls[0], { type: 'deferReply', payload: { ephemeral: true } });
  assert.equal(interaction.calls[1].type, 'editReply');
  assert.match(interaction.calls[1].payload.content, /Chill \(\{user\}\)/);
  assert.match(interaction.calls[1].payload.content, /8/);
});

test('/tempvc config rejects invalid values without saving partial updates', async () => {
  resetStubs();
  const interaction = makeInteraction({
    subcommand: 'config',
    strings: { name_template: 'Valid Name' },
    integers: { user_limit: 120 }
  });

  await execute(interaction);

  assert.equal(updateCalls.length, 0);
  assert.equal(interaction.replies.length, 1);
  assert.equal(interaction.replies[0].ephemeral, true);
  assert.match(interaction.replies[0].content, /between 0 and 99/);
});

test('/tempvc hub add, list, and remove manage multiple Duo/Trio/Squad hubs', async () => {
  resetStubs();

  const addDuo = makeInteraction({
    subcommandGroup: 'hub',
    subcommand: 'add',
    strings: { preset: 'duo' }
  });
  await execute(addDuo);
  assert.equal(addDuo.createdChannels[0].name, 'Temp Voice');
  assert.equal(addDuo.createdChannels[1].name, 'Join Duo');
  const afterDuo = effectiveSettings('guild-1');
  assert.equal(afterDuo.tempVcEnabled, true);
  assert.equal(afterDuo.tempVcHubs.length, 1);
  assert.equal(afterDuo.tempVcHubs[0].userLimit, 2);
  assert.equal(afterDuo.tempVcHubs[0].nameTemplate, "{user}'s Duo");

  const duoHubId = afterDuo.tempVcHubs[0].channelId;

  const addSquad = makeInteraction({
    subcommandGroup: 'hub',
    subcommand: 'add',
    strings: { preset: 'squad' },
    channels: { hub: { id: 'hub-squad', parentId: afterDuo.tempVcCategoryId } }
  });
  await execute(addSquad);
  assert.equal(addSquad.createdChannels.length, 0);
  const afterSquad = effectiveSettings('guild-1');
  assert.equal(afterSquad.tempVcHubs.length, 2);
  assert.equal(afterSquad.tempVcHubs[1].userLimit, 4);

  const list = makeInteraction({ subcommandGroup: 'hub', subcommand: 'list' });
  await execute(list);
  const listDesc = list.replies[0].embeds[0].toJSON().description;
  assert.match(listDesc, new RegExp(duoHubId));
  assert.match(listDesc, /hub-squad/);
  assert.match(listDesc, /DUO/);
  assert.match(listDesc, /SQUAD/);

  const removeFirst = makeInteraction({
    subcommandGroup: 'hub',
    subcommand: 'remove',
    channels: { hub: { id: duoHubId } }
  });
  await execute(removeFirst);
  assert.equal(effectiveSettings('guild-1').tempVcEnabled, true);
  assert.equal(effectiveSettings('guild-1').tempVcHubs.length, 1);
  assert.equal(effectiveSettings('guild-1').tempVcHubChannelId, 'hub-squad');

  const removeLast = makeInteraction({
    subcommandGroup: 'hub',
    subcommand: 'remove',
    channels: { hub: { id: 'hub-squad' } }
  });
  await execute(removeLast);
  assert.equal(effectiveSettings('guild-1').tempVcEnabled, false);
  assert.equal(effectiveSettings('guild-1').tempVcHubs.length, 0);
  assert.equal(effectiveSettings('guild-1').tempVcHubChannelId, null);
});

test('/tempvc hub presets and /tempvc setup create_presets:true create Duo, Trio, and Squad trigger VCs', async () => {
  resetStubs();
  const presetsCmd = makeInteraction({
    subcommandGroup: 'hub',
    subcommand: 'presets'
  });
  await execute(presetsCmd);
  assert.deepEqual(
    presetsCmd.createdChannels.map((c) => c.name),
    ['Temp Voice', 'Join Duo', 'Join Trio', 'Join Squad']
  );
  const afterPresets = effectiveSettings('guild-1');
  assert.equal(afterPresets.tempVcEnabled, true);
  assert.deepEqual(
    afterPresets.tempVcHubs.map((h) => [h.preset, h.userLimit]),
    [
      ['duo', 2],
      ['trio', 3],
      ['squad', 4]
    ]
  );

  resetStubs();
  const setupWithPresets = makeInteraction({
    subcommand: 'setup',
    booleans: { create_presets: true }
  });
  await execute(setupWithPresets);
  assert.deepEqual(
    setupWithPresets.createdChannels.map((c) => c.name),
    ['Temp Voice', 'Join to Create', 'Join Duo', 'Join Trio', 'Join Squad']
  );
  assert.equal(effectiveSettings('guild-1').tempVcHubs.length, 4);
});
