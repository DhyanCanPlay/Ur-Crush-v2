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
    PermissionFlagsBits.MoveMembers
  ]),
  subcommand,
  channels = {},
  strings = {},
  integers = {}
}) {
  const replies = [];
  const createdChannels = [];
  let nextChannelNum = 100;

  const guild = inGuild
    ? {
        id: guildId,
        members: {
          me: botPermissions ? { permissions: botPermissions } : null
        },
        channels: {
          create: async (options) => {
            nextChannelNum += 1;
            const created = {
              id: `created-${nextChannelNum}`,
              name: options.name,
              type: options.type,
              parentId: options.parent || null
            };
            createdChannels.push(options);
            return created;
          }
        }
      }
    : null;

  return {
    guildId: inGuild ? guildId : null,
    user: { id: userId },
    inGuild: () => inGuild,
    memberPermissions,
    guild,
    options: {
      getSubcommand: () => subcommand,
      getChannel: (name) => channels[name] ?? null,
      getString: (name) => (name in strings ? strings[name] : null),
      getInteger: (name) => (name in integers ? integers[name] : null)
    },
    reply: async (payload) => {
      replies.push(payload);
    },
    replies,
    createdChannels
  };
}

test('command metadata and registry registration', () => {
  assert.equal(data.name, 'tempvc');
  const json = data.toJSON();
  assert.deepEqual(
    json.options.map((opt) => opt.name),
    ['setup', 'disable', 'status', 'config']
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
  const interaction = makeInteraction({ subcommand: 'setup' });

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

  assert.equal(interaction.replies.length, 1);
  assert.equal(interaction.replies[0].ephemeral, true);
  assert.match(interaction.replies[0].content, /<#created-102>/);
  assert.match(interaction.replies[0].content, /<#created-101>/);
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

  assert.equal(interaction.replies.length, 1);
  assert.equal(interaction.replies[0].ephemeral, true);
  assert.match(interaction.replies[0].content, /<#hub-99>/);
  assert.match(interaction.replies[0].content, /<#cat-42>/);
  assert.match(interaction.replies[0].content, /Room: \{user\}/);
  assert.match(interaction.replies[0].content, /5/);
});

test('/tempvc setup refuses cleanly when bot lacks ManageChannels or MoveMembers', async () => {
  resetStubs();
  const interaction = makeInteraction({
    subcommand: 'setup',
    botPermissions: new PermissionsBitField([PermissionFlagsBits.ManageChannels])
  });

  await execute(interaction);

  assert.equal(interaction.createdChannels.length, 0);
  assert.equal(updateCalls.length, 0);
  assert.equal(interaction.replies.length, 1);
  assert.equal(interaction.replies[0].ephemeral, true);
  assert.match(interaction.replies[0].content, /Move Members/i);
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
    'Provide at least one option to update (`name_template` or `user_limit`).'
  );
});

test('/tempvc config validates and saves name_template and user_limit', async () => {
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
  assert.equal(interaction.replies.length, 1);
  assert.equal(interaction.replies[0].ephemeral, true);
  assert.match(interaction.replies[0].content, /Chill \(\{user\}\)/);
  assert.match(interaction.replies[0].content, /8/);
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
