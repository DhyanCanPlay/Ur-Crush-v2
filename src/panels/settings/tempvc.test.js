const test = require('node:test');
const assert = require('node:assert/strict');
const { ButtonStyle, ChannelType, PermissionFlagsBits, PermissionsBitField } = require('discord.js');
const { defaults } = require('../../data/settings');
const E = require('../../emoji');

const guildConfigPath = require.resolve('../../data/guildConfig');
const storedSettings = new Map();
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

const { homeView } = require('./views');
const { tempVcView, handleTempVcSection, handleTempVcModal } = require('./tempvc');
const { handleSettingsInteraction } = require('./interactions');

function resetStubs() {
  storedSettings.clear();
  updateCalls.length = 0;
}

function makeInteraction({
  customId,
  guildId = 'guild-1',
  userId = 'admin-1',
  ownerId = 'admin-1',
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
    guild,
    user: { id: userId },
    memberPermissions: new PermissionsBitField(permissions),
    message: ownerId ? { interactionMetadata: { user: { id: ownerId } } } : null,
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
    isRoleSelectMenu: () => kind === 'roleSelect',
    isUserSelectMenu: () => kind === 'userSelect',
    isStringSelectMenu: () => kind === 'stringSelect',
    isModalSubmit: () => kind === 'modal',
    isFromMessage: () => fromMessage,
    deferUpdate: async () => {
      if (interaction.deferred || interaction.replied) {
        throw new Error('Interaction has already been acknowledged.');
      }
      interaction.deferred = true;
      calls.push({ type: 'deferUpdate' });
    },
    update: async (payload) => {
      if (interaction.deferred || interaction.replied) {
        throw new Error('Interaction has already been acknowledged.');
      }
      interaction.replied = true;
      calls.push({ type: 'update', payload });
    },
    editReply: async (payload) => {
      if (!interaction.deferred && !interaction.replied) {
        throw new Error('Interaction has not been deferred or replied to.');
      }
      calls.push({ type: 'editReply', payload });
    },
    reply: async (payload) => {
      if (interaction.deferred || interaction.replied) {
        throw new Error('Interaction has already been acknowledged.');
      }
      interaction.replied = true;
      calls.push({ type: 'reply', payload });
    },
    followUp: async (payload) => {
      if (!interaction.deferred && !interaction.replied) {
        throw new Error('Interaction has not been deferred or replied to.');
      }
      calls.push({ type: 'followUp', payload });
    },
    showModal: async (modal) => {
      if (interaction.deferred || interaction.replied) {
        throw new Error('Cannot showModal after interaction was already acknowledged.');
      }
      interaction.replied = true;
      calls.push({ type: 'showModal', modal });
    }
  };
  return interaction;
}

test('homeView includes Temp VC inline field and settings:tempvc button on the 5-button row', () => {
  const disabledPayload = homeView(defaults());
  const disabledEmbed = disabledPayload.embeds[0].toJSON();
  const disabledField = disabledEmbed.fields.find((f) => f.name.includes('Temp VC'));
  assert.ok(disabledField);
  assert.equal(disabledField.inline, true);
  assert.match(disabledField.value, /Disabled/);

  assert.equal(disabledPayload.components.length, 1);
  const buttons = disabledPayload.components[0].toJSON().components;
  assert.equal(buttons.length, 5);
  assert.deepEqual(
    buttons.map((b) => b.custom_id),
    ['settings:anti', 'settings:gif', 'settings:scam', 'settings:tempvc', 'settings:close']
  );
  const tempVcButton = buttons[3];
  assert.equal(tempVcButton.label, 'Temp VC');
  assert.equal(tempVcButton.style, ButtonStyle.Secondary);
  assert.equal(tempVcButton.emoji.id, E.btn.channel);

  const enabledPayload = homeView({
    ...defaults(),
    tempVcEnabled: true,
    tempVcHubChannelId: 'hub-9'
  });
  const enabledField = enabledPayload.embeds[0].toJSON().fields.find((f) => f.name.includes('Temp VC'));
  assert.ok(enabledField);
  assert.match(enabledField.value, /Enabled/);
  assert.match(enabledField.value, /<#hub-9>/);
});

test('tempVcView renders embed fields, Hub/Category/Log selects, and 5 action buttons', () => {
  const unconfigured = tempVcView(defaults());
  const embed = unconfigured.embeds[0].toJSON();
  const field = (needle) => embed.fields.find((f) => f.name.toLowerCase().includes(needle));

  assert.equal(field('status').value, 'Disabled');
  assert.equal(field('hub').value, 'Not set');
  assert.equal(field('category').value, 'Inherit hub category');
  assert.equal(field('template').value, "{user}'s VC");
  assert.equal(field('limit').value, 'Unlimited');
  assert.equal(field('log').value, 'Not set');

  assert.equal(unconfigured.components.length, 5);
  const hubSelect = unconfigured.components[0].toJSON().components[0];
  assert.equal(hubSelect.custom_id, 'settings:tempvc:hub');
  assert.deepEqual(hubSelect.channel_types, [ChannelType.GuildVoice]);
  assert.equal(hubSelect.min_values, 1);
  assert.equal(hubSelect.max_values, 1);

  const categorySelect = unconfigured.components[1].toJSON().components[0];
  assert.equal(categorySelect.custom_id, 'settings:tempvc:category');
  assert.deepEqual(categorySelect.channel_types, [ChannelType.GuildCategory]);
  assert.equal(categorySelect.min_values, 1);
  assert.equal(categorySelect.max_values, 1);

  const logSelect = unconfigured.components[2].toJSON().components[0];
  assert.equal(logSelect.custom_id, 'settings:tempvc:log');
  assert.deepEqual(logSelect.channel_types, [ChannelType.GuildText, ChannelType.GuildAnnouncement]);
  assert.equal(logSelect.min_values, 1);
  assert.equal(logSelect.max_values, 1);

  const buttons = unconfigured.components[3].toJSON().components;
  assert.deepEqual(
    buttons.map((b) => ({ custom_id: b.custom_id, label: b.label, style: b.style })),
    [
      { custom_id: 'settings:tempvc:toggle', label: 'Enable', style: ButtonStyle.Success },
      { custom_id: 'settings:tempvc:edit', label: 'Name & Limit', style: ButtonStyle.Secondary },
      { custom_id: 'settings:tempvc:clear-category', label: 'Clear Category', style: ButtonStyle.Secondary },
      { custom_id: 'settings:tempvc:clear-log', label: 'Clear Log', style: ButtonStyle.Secondary },
      { custom_id: 'settings:home', label: 'Back', style: ButtonStyle.Secondary }
    ]
  );
  assert.equal(buttons[0].emoji.id, E.btn.play);
  assert.equal(buttons[1].emoji.id, E.btn.settings);
  assert.equal(buttons[2].emoji.id, E.btn.trash);
  assert.equal(buttons[3].emoji.id, E.btn.trash);
  assert.equal(buttons[4].emoji.id, E.btn.back);

  const configured = tempVcView({
    ...defaults(),
    tempVcEnabled: true,
    tempVcHubChannelId: 'hub-1',
    tempVcCategoryId: 'cat-1',
    tempVcLogChannelId: 'log-1',
    tempVcNameTemplate: 'Room: {username}',
    tempVcDefaultUserLimit: 6
  });
  const cfgEmbed = configured.embeds[0].toJSON();
  const cfgField = (needle) => cfgEmbed.fields.find((f) => f.name.toLowerCase().includes(needle));

  assert.equal(cfgField('status').value, 'Enabled');
  assert.equal(cfgField('hub').value, '<#hub-1>');
  assert.equal(cfgField('category').value, '<#cat-1>');
  assert.equal(cfgField('template').value, 'Room: {username}');
  assert.equal(cfgField('limit').value, '6');
  assert.equal(cfgField('log').value, '<#log-1>');

  const toggleBtn = configured.components[3].toJSON().components[0];
  assert.equal(toggleBtn.label, 'Disable');
  assert.equal(toggleBtn.style, ButtonStyle.Danger);
  assert.equal(toggleBtn.emoji.id, E.btn.pause);
});

test('opening Temp VC sub-panel via handleSettingsInteraction renders tempVcView', async () => {
  resetStubs();
  const interaction = makeInteraction({ customId: 'settings:tempvc', kind: 'button' });

  const handled = await handleSettingsInteraction(interaction);

  assert.equal(handled, true);
  assert.equal(interaction.calls.length, 2);
  assert.equal(interaction.calls[0].type, 'deferUpdate');
  assert.equal(interaction.calls[1].type, 'editReply');
  assert.equal(interaction.calls[1].payload.components.length, 5);
  assert.equal(
    interaction.calls[1].payload.components[0].toJSON().components[0].custom_id,
    'settings:tempvc:hub'
  );
  assert.equal(
    interaction.calls[1].payload.components[4].toJSON().components[0].custom_id,
    'settings:tempvc:hubs'
  );
});

test('toggle when hub is unset sends ephemeral followUp instead of reply, keeps disabled, and refreshes view', async () => {
  resetStubs();
  const interaction = makeInteraction({ customId: 'settings:tempvc:toggle', kind: 'button' });

  const handled = await handleSettingsInteraction(interaction);

  assert.equal(handled, true);
  assert.equal(updateCalls.length, 0);
  assert.equal(effectiveSettings('guild-1').tempVcEnabled, false);
  assert.deepEqual(
    interaction.calls.map((c) => c.type),
    ['deferUpdate', 'followUp', 'editReply']
  );
  assert.deepEqual(interaction.calls[1].payload, {
    content: 'Pick a Join-to-Create hub voice channel first (or run `/tempvc setup`).',
    ephemeral: true
  });
  assert.equal(
    interaction.calls[2].payload.components[3].toJSON().components[0].label,
    'Enable'
  );
});

test('toggle flips tempVcEnabled when hub channel is configured', async () => {
  resetStubs();
  storedSettings.set('guild-1', {
    ...defaults(),
    tempVcEnabled: false,
    tempVcHubChannelId: 'hub-1'
  });

  const enableClick = makeInteraction({ customId: 'settings:tempvc:toggle', kind: 'button' });
  assert.equal(await handleSettingsInteraction(enableClick), true);
  assert.equal(effectiveSettings('guild-1').tempVcEnabled, true);
  assert.deepEqual(enableClick.calls.map((c) => c.type), ['deferUpdate', 'editReply']);
  assert.equal(enableClick.calls[1].payload.components[3].toJSON().components[0].label, 'Disable');

  const disableClick = makeInteraction({ customId: 'settings:tempvc:toggle', kind: 'button' });
  assert.equal(await handleSettingsInteraction(disableClick), true);
  assert.equal(effectiveSettings('guild-1').tempVcEnabled, false);
  assert.deepEqual(disableClick.calls.map((c) => c.type), ['deferUpdate', 'editReply']);
  assert.equal(disableClick.calls[1].payload.components[3].toJSON().components[0].label, 'Enable');
});

test('log channel select and clear-log update tempVcLogChannelId', async () => {
  resetStubs();
  const logSelect = makeInteraction({
    customId: 'settings:tempvc:log',
    kind: 'channelSelect',
    values: ['log-42']
  });
  assert.equal(await handleSettingsInteraction(logSelect), true);
  assert.equal(effectiveSettings('guild-1').tempVcLogChannelId, 'log-42');

  const clearLog = makeInteraction({
    customId: 'settings:tempvc:clear-log',
    kind: 'button'
  });
  assert.equal(await handleSettingsInteraction(clearLog), true);
  assert.equal(effectiveSettings('guild-1').tempVcLogChannelId, null);
});

test('hub select, category select, and clear-category update settings and refresh tempVcView', async () => {
  resetStubs();

  const hubSelect = makeInteraction({
    customId: 'settings:tempvc:hub',
    kind: 'channelSelect',
    values: ['hub-55']
  });
  assert.equal(await handleSettingsInteraction(hubSelect), true);
  assert.equal(effectiveSettings('guild-1').tempVcHubChannelId, 'hub-55');
  assert.equal(effectiveSettings('guild-1').tempVcEnabled, true);
  assert.deepEqual(hubSelect.calls.map((c) => c.type), ['deferUpdate', 'editReply']);
  assert.equal(
    hubSelect.calls[1].payload.embeds[0].toJSON().fields.find((f) => f.name.includes('Hub')).value,
    '<#hub-55>'
  );

  const catSelect = makeInteraction({
    customId: 'settings:tempvc:category',
    kind: 'channelSelect',
    values: ['cat-88']
  });
  assert.equal(await handleSettingsInteraction(catSelect), true);
  assert.equal(effectiveSettings('guild-1').tempVcCategoryId, 'cat-88');
  assert.deepEqual(catSelect.calls.map((c) => c.type), ['deferUpdate', 'editReply']);
  assert.equal(
    catSelect.calls[1].payload.embeds[0].toJSON().fields.find((f) => f.name.includes('category')).value,
    '<#cat-88>'
  );

  const clearBtn = makeInteraction({
    customId: 'settings:tempvc:clear-category',
    kind: 'button'
  });
  assert.equal(await handleSettingsInteraction(clearBtn), true);
  assert.equal(effectiveSettings('guild-1').tempVcCategoryId, null);
  assert.deepEqual(clearBtn.calls.map((c) => c.type), ['deferUpdate', 'editReply']);
  assert.equal(
    clearBtn.calls[1].payload.embeds[0].toJSON().fields.find((f) => f.name.includes('category')).value,
    'Inherit hub category'
  );
});

test('settings:tempvc:edit opens modal without deferUpdate and modal submit validates and saves settings', async () => {
  resetStubs();
  storedSettings.set('guild-1', {
    ...defaults(),
    tempVcNameTemplate: 'Squad: {user}',
    tempVcDefaultUserLimit: 4
  });

  const editBtn = makeInteraction({ customId: 'settings:tempvc:edit', kind: 'button' });
  assert.equal(await handleSettingsInteraction(editBtn), true);
  assert.deepEqual(editBtn.calls.map((c) => c.type), ['showModal']);

  const modalJson = editBtn.calls[0].modal.toJSON();
  assert.equal(modalJson.custom_id, 'settings:tempvc:modal');
  const templateInput = modalJson.components[0].components[0];
  const limitInput = modalJson.components[1].components[0];
  assert.equal(templateInput.custom_id, 'name_template');
  assert.equal(templateInput.value, 'Squad: {user}');
  assert.equal(limitInput.custom_id, 'user_limit');
  assert.equal(limitInput.value, '4');

  // Invalid limit rejects ephemerally without saving partial template update
  for (const badLimit of ['100', '-1', 'abc', '3.5']) {
    updateCalls.length = 0;
    const badSubmit = makeInteraction({
      customId: 'settings:tempvc:modal',
      kind: 'modal',
      fields: { name_template: 'Valid Name', user_limit: badLimit }
    });
    assert.equal(await handleSettingsInteraction(badSubmit), true);
    assert.equal(updateCalls.length, 0);
    assert.deepEqual(badSubmit.calls.map((c) => c.type), ['reply']);
    assert.equal(badSubmit.calls[0].payload.ephemeral, true);
    assert.match(badSubmit.calls[0].payload.content, /tempVcDefaultUserLimit/);
  }

  // Blank name_template rejects ephemerally without saving
  updateCalls.length = 0;
  const blankSubmit = makeInteraction({
    customId: 'settings:tempvc:modal',
    kind: 'modal',
    fields: { name_template: '   ', user_limit: '5' }
  });
  assert.equal(await handleSettingsInteraction(blankSubmit), true);
  assert.equal(updateCalls.length, 0);
  assert.deepEqual(blankSubmit.calls.map((c) => c.type), ['reply']);
  assert.equal(blankSubmit.calls[0].payload.ephemeral, true);
  assert.match(blankSubmit.calls[0].payload.content, /cannot be empty/);

  // Valid submit from message updates the panel view in place
  const validSubmit = makeInteraction({
    customId: 'settings:tempvc:modal',
    kind: 'modal',
    fromMessage: true,
    fields: { name_template: '  Chill ({username})  ', user_limit: '12' }
  });
  assert.equal(await handleSettingsInteraction(validSubmit), true);
  assert.equal(effectiveSettings('guild-1').tempVcNameTemplate, 'Chill ({username})');
  assert.equal(effectiveSettings('guild-1').tempVcDefaultUserLimit, 12);
  assert.deepEqual(validSubmit.calls.map((c) => c.type), ['update']);
  const updatedEmbed = validSubmit.calls[0].payload.embeds[0].toJSON();
  assert.equal(updatedEmbed.fields.find((f) => f.name.includes('template')).value, 'Chill ({username})');
  assert.equal(updatedEmbed.fields.find((f) => f.name.includes('limit')).value, '12');

  // Valid submit not from message replies ephemerally with Saved.
  const standaloneSubmit = makeInteraction({
    customId: 'settings:tempvc:modal',
    kind: 'modal',
    fromMessage: false,
    fields: { name_template: 'Voice Room', user_limit: '0' }
  });
  assert.equal(await handleSettingsInteraction(standaloneSubmit), true);
  assert.equal(effectiveSettings('guild-1').tempVcNameTemplate, 'Voice Room');
  assert.equal(effectiveSettings('guild-1').tempVcDefaultUserLimit, 0);
  assert.deepEqual(standaloneSubmit.calls, [{ type: 'reply', payload: { content: 'Saved.', ephemeral: true } }]);
});

test('non-ManageGuild member is denied ephemerally for tempvc buttons and modals', async () => {
  resetStubs();
  const btn = makeInteraction({
    customId: 'settings:tempvc:toggle',
    kind: 'button',
    permissions: []
  });
  assert.equal(await handleSettingsInteraction(btn), true);
  assert.deepEqual(btn.calls, [
    { type: 'reply', payload: { content: 'You need Manage Server permission.', ephemeral: true } }
  ]);
  assert.equal(updateCalls.length, 0);

  const modal = makeInteraction({
    customId: 'settings:tempvc:modal',
    kind: 'modal',
    permissions: []
  });
  assert.equal(await handleSettingsInteraction(modal), true);
  assert.deepEqual(modal.calls, [
    { type: 'reply', payload: { content: 'You need Manage Server permission.', ephemeral: true } }
  ]);
  assert.equal(updateCalls.length, 0);
});

test('direct handleTempVcSection and handleTempVcModal guard unknown modal customIds', async () => {
  resetStubs();
  const unknownModal = makeInteraction({ customId: 'settings:tempvc:other', kind: 'modal' });
  assert.equal(await handleTempVcModal(unknownModal), false);
  assert.equal(unknownModal.calls.length, 0);

  const openPanel = makeInteraction({ customId: 'settings:tempvc', kind: 'button' });
  await openPanel.deferUpdate();
  assert.equal(await handleTempVcSection(openPanel, undefined), true);
  assert.equal(openPanel.calls[1].type, 'editReply');
});

test('Temp VC Manage Hubs sub-view creates Duo preset hub and unlinks hubs via string select', async () => {
  resetStubs();
  const created = [];
  let seq = 1;
  const mockGuild = {
    id: 'guild-1',
    channels: {
      create: async (opts) => {
        const ch = { id: `ch-${seq++}`, name: opts.name, type: opts.type, parentId: opts.parent ?? null };
        created.push(ch);
        return ch;
      }
    }
  };

  const openHubs = makeInteraction({ customId: 'settings:tempvc:hubs', kind: 'button', guild: mockGuild });
  assert.equal(await handleSettingsInteraction(openHubs), true);
  const hubsRow = openHubs.calls[1].payload.components[0].toJSON().components;
  assert.deepEqual(
    hubsRow.map((b) => b.custom_id),
    [
      'settings:tempvc:hub-create:duo',
      'settings:tempvc:hub-create:trio',
      'settings:tempvc:hub-create:squad',
      'settings:tempvc:hub-create:all',
      'settings:tempvc'
    ]
  );

  const createAll = makeInteraction({
    customId: 'settings:tempvc:hub-create:all',
    kind: 'button',
    guild: mockGuild
  });
  assert.equal(await handleSettingsInteraction(createAll), true);
  assert.deepEqual(
    created.map((c) => c.name),
    ['Temp Voice', 'Join Duo', 'Join Trio', 'Join Squad']
  );
  const settingsAfterCreate = effectiveSettings('guild-1');
  assert.equal(settingsAfterCreate.tempVcEnabled, true);
  assert.equal(settingsAfterCreate.tempVcHubs.length, 3);

  const removeSelect = makeInteraction({
    customId: 'settings:tempvc:hub-remove',
    kind: 'stringSelect',
    values: [created[1].id],
    guild: mockGuild
  });
  assert.equal(await handleSettingsInteraction(removeSelect), true);
  const settingsAfterRemove = effectiveSettings('guild-1');
  assert.equal(settingsAfterRemove.tempVcHubs.length, 2);
  assert.equal(settingsAfterRemove.tempVcEnabled, true);
});
