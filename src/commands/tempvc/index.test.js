const test = require('node:test');
const assert = require('node:assert/strict');
const { MessageFlags, PermissionFlagsBits, PermissionsBitField } = require('discord.js');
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

const { data, execute } = require('./index');
const { commandMap } = require('../index');

function makeInteraction({
  guildId = 'guild-1',
  userId = 'admin-1',
  inGuild = true,
  memberPermissions = new PermissionsBitField([PermissionFlagsBits.ManageGuild])
} = {}) {
  const replies = [];
  return {
    guildId: inGuild ? guildId : null,
    user: { id: userId },
    inGuild: () => inGuild,
    memberPermissions,
    options: {
      getSubcommand: () => 'setup'
    },
    reply: async (payload) => {
      replies.push(payload);
    },
    replies
  };
}

test.beforeEach(() => {
  storedSettings.clear();
  storedTempVcs.clear();
});

test('command metadata exposes only /tempvc setup and is registered in commandMap', () => {
  assert.equal(data.name, 'tempvc');
  const json = data.toJSON();
  assert.deepEqual(
    json.options.map((opt) => opt.name),
    ['setup']
  );
  assert.equal(commandMap.get('tempvc')?.data.name, 'tempvc');
});

test('/tempvc setup rejects non-guild and unauthorized callers ephemerally', async () => {
  const dm = makeInteraction({ inGuild: false });
  await execute(dm);
  assert.equal(dm.replies.length, 1);
  assert.equal(dm.replies[0].ephemeral, true);
  assert.match(dm.replies[0].content, /inside a server/i);

  const nonAdmin = makeInteraction({ memberPermissions: new PermissionsBitField([]) });
  await execute(nonAdmin);
  assert.equal(nonAdmin.replies.length, 1);
  assert.equal(nonAdmin.replies[0].ephemeral, true);
  assert.match(nonAdmin.replies[0].content, /Manage Server/i);
});

test('/tempvc setup replies with an ephemeral Components V2 Container showing config and active VCs', async () => {
  storedSettings.set('guild-1', {
    tempVcEnabled: true,
    tempVcHubChannelId: 'hub-1',
    tempVcCategoryId: 'cat-1',
    tempVcLogChannelId: 'log-1',
    tempVcNameTemplate: '{user} Room',
    tempVcDefaultUserLimit: 4,
    tempVcHubs: [
      { channelId: 'hub-1', categoryId: 'cat-1', nameTemplate: "{user}'s Duo", userLimit: 2, preset: 'duo' }
    ]
  });
  storedTempVcs.set('vc-1', {
    channelId: 'vc-1',
    guildId: 'guild-1',
    ownerId: 'owner-1',
    locked: true,
    hidden: true
  });

  const interaction = makeInteraction();
  await execute(interaction);

  assert.equal(interaction.replies.length, 1);
  const payload = interaction.replies[0];
  assert.equal(payload.embeds, undefined);
  assert.equal(payload.flags, MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral);
  assert.equal(payload.components.length, 1);

  const container = payload.components[0].toJSON();
  assert.equal(container.type, 17);
  const text = container.components
    .filter((c) => c.type === 10)
    .map((c) => c.content)
    .join('\n');
  assert.match(text, /Temp VC Setup/);
  assert.match(text, /Enabled/);
  assert.match(text, /<#hub-1>/);
  assert.match(text, /<#cat-1>/);
  assert.match(text, /<#log-1>/);
  assert.match(text, /<#vc-1>/);
  assert.match(text, /Locked, Ghosted/);
});
