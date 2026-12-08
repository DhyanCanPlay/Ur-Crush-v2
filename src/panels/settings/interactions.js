/**
 * Routes every click, select menu and modal whose customId starts with
 * `settings:`. Returns true when the interaction belonged to the panel.
 *
 * Permission is checked here, per interaction, so the panel message itself can
 * stay public in the channel. The panel is also locked to the user who opened
 * it, using the message's interaction metadata.
 */
const { normalizeDomains } = require('../../features/antilinks');
const { getGuildSettings, updateGuildSetting } = require('../../data/guildConfig');
const { hasManageGuild } = require('../../utils/permissions');
const { applyView } = require('../../utils/respond');
const { ruleModal, groupCreateModal, groupDomainModal } = require('./modals');
const { handleScamSection, handleScamModal } = require('./scam');
const { handleTempVcSection, handleTempVcModal } = require('./tempvc');
const {
  homeView,
  antiLinksView,
  antiUsersView,
  antiRolesView,
  antiGroupsView,
  antiGroupView,
  antiGroupFieldView,
  antiGroupPickerView,
  antiGroupDeleteView,
  gifView
} = require('./views');

const RULE_TYPES = {
  user: { key: 'antiLinksUserRules', targetKey: 'userId' },
  role: { key: 'antiLinksRoleRules', targetKey: 'roleId' }
};

const GROUP_FIELDS = {
  domains: { key: 'domains' },
  channels: { key: 'channelIds' },
  categories: { key: 'categoryIds' },
  roles: { key: 'roleIds' },
  users: { key: 'userIds' }
};

/**
 * Interactions that answer with a modal. Modals must be the acknowledgement
 * themselves, so these are the only panel interactions not deferred up front.
 */
const MODAL_IDS = new Set([
  'settings:anti:group-create',
  'settings:anti:user-select',
  'settings:anti:role-rule-select',
  'settings:scam:timeout-custom',
  'settings:scam:lifetime-custom',
  'settings:scam:msg-add',
  'settings:tempvc:edit'
]);

function opensModal(interaction) {
  if (MODAL_IDS.has(interaction.customId)) return true;

  if (interaction.isButton()) {
    const [, section, action, , verb, field] = interaction.customId.split(':');
    if (section === 'anti' && action === 'g' && verb === 'add' && field === 'domains') return true;
  }

  return false;
}

async function deny(interaction) {
  await interaction.reply({ content: 'You need Manage Server permission.', ephemeral: true });
  return true;
}

function slugify(name) {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

function findGroup(groups, name) {
  const needle = name.trim().toLowerCase();
  return groups.find((group) => group.id === needle || group.name.toLowerCase() === needle) || null;
}

function newGroup(name, id) {
  return { id, name, domains: [], channelIds: [], categoryIds: [], roleIds: [], userIds: [] };
}

async function handleModal(interaction) {
  if (!interaction.inGuild() || !hasManageGuild(interaction)) return deny(interaction);

  const customId = interaction.customId;

  if (customId.startsWith('settings:scam:')) {
    return handleScamModal(interaction);
  }
  if (customId.startsWith('settings:tempvc:')) {
    return handleTempVcModal(interaction);
  }

  if (customId === 'settings:anti:group-create') {
    const name = interaction.fields.getTextInputValue('name').trim();
    const id = slugify(name);

    if (!id) {
      await interaction.reply({ content: 'Group name needs at least one letter or number.', ephemeral: true });
      return true;
    }

    const settings = await getGuildSettings(interaction.guildId);
    const groups = settings.antiLinksGroups;

    if (findGroup(groups, name)) {
      await interaction.reply({ content: `A group named **${name}** already exists.`, ephemeral: true });
      return true;
    }

    groups.push(newGroup(name, id));
    await updateGuildSetting(interaction.guildId, 'antiLinksGroups', groups);

    if (interaction.isFromMessage()) {
      await applyView(interaction, antiGroupsView(settings));
    } else {
      await interaction.reply({ content: `Created group **${name}**.`, ephemeral: true });
    }
    return true;
  }

  if (customId.startsWith('settings:anti:g:')) {
    const [, , , groupId, verb, field] = customId.split(':');
    if (verb !== 'add' || field !== 'domains') return true;

    const settings = await getGuildSettings(interaction.guildId);
    const groups = settings.antiLinksGroups;
    const group = groups.find((entry) => entry.id === groupId);

    if (!group) {
      await interaction.reply({ content: 'That group no longer exists.', ephemeral: true });
      return true;
    }

    const domains = normalizeDomains(interaction.fields.getTextInputValue('domains'));
    if (!domains.length) {
      await interaction.reply({ content: 'Provide at least one valid domain, such as `youtube.com`.', ephemeral: true });
      return true;
    }

    group.domains = [...new Set([...group.domains, ...domains])];
    await updateGuildSetting(interaction.guildId, 'antiLinksGroups', groups);

    if (interaction.isFromMessage()) {
      await applyView(interaction, antiGroupFieldView(group, 'domains', interaction.guild));
    } else {
      await interaction.reply({ content: `Added ${domains.join(', ')}.`, ephemeral: true });
    }
    return true;
  }

  const [, , typePart, targetId] = customId.split(':');
  const type = typePart.replace('-modal', '');
  const rule = RULE_TYPES[type];
  if (!rule || !targetId) return true;

  const domains = normalizeDomains(interaction.fields.getTextInputValue('domains'));
  const settings = await getGuildSettings(interaction.guildId);
  const rules = settings[rule.key].filter((entry) => entry[rule.targetKey] !== targetId);
  if (domains.length) rules.push({ [rule.targetKey]: targetId, domains });

  await updateGuildSetting(interaction.guildId, rule.key, rules);
  await interaction.reply({
    content: domains.length ? `Saved allowed domains: ${domains.join(', ')}` : 'Rule removed.',
    ephemeral: true
  });
  return true;
}

async function handleGroupSection(interaction, settings, rest) {
  const [groupId, verb, field, extra] = rest;
  const groups = settings.antiLinksGroups;
  const group = groups.find((entry) => entry.id === groupId);

  if (!group) {
    await applyView(interaction, antiGroupsView(settings));
    return true;
  }

  if (verb === 'view') {
    await applyView(interaction, antiGroupView(group));
    return true;
  }
  if (verb === 'field') {
    await applyView(interaction, antiGroupFieldView(group, field, interaction.guild));
    return true;
  }
  if (verb === 'delete') {
    await applyView(interaction, antiGroupDeleteView(group));
    return true;
  }
  if (verb === 'delete-yes') {
    await updateGuildSetting(
      interaction.guildId,
      'antiLinksGroups',
      groups.filter((entry) => entry.id !== groupId)
    );
    await applyView(interaction, antiGroupsView(await getGuildSettings(interaction.guildId)));
    return true;
  }

  if (verb === 'rmitem') {
    const definition = GROUP_FIELDS[field];
    const index = Number(extra);
    if (definition && Number.isInteger(index) && index >= 0 && index < (group[definition.key] || []).length) {
      group[definition.key].splice(index, 1);
      await updateGuildSetting(interaction.guildId, 'antiLinksGroups', groups);
    }
    await applyView(interaction, antiGroupFieldView(group, field, interaction.guild));
    return true;
  }

  if (verb === 'add') {
    if (field === 'domains') {
      if (interaction.isButton()) await interaction.showModal(groupDomainModal(group));
      return true;
    }

    if (interaction.isButton()) {
      await applyView(interaction, antiGroupPickerView(group, field));
      return true;
    }

    const definition = GROUP_FIELDS[field];
    group[definition.key] = [...new Set([...(group[definition.key] || []), ...interaction.values])];
    await updateGuildSetting(interaction.guildId, 'antiLinksGroups', groups);
    await applyView(interaction, antiGroupFieldView(group, field, interaction.guild));
    return true;
  }

  if (verb === 'remove') {
    const definition = GROUP_FIELDS[field];
    const removed = new Set(interaction.values);
    group[definition.key] = (group[definition.key] || []).filter((value) => !removed.has(value));
    await updateGuildSetting(interaction.guildId, 'antiLinksGroups', groups);
    await applyView(interaction, antiGroupFieldView(group, field, interaction.guild));
    return true;
  }

  return true;
}

async function handleAntiSection(interaction, settings, action, rest) {
  const { guildId } = interaction;

  if (!action) {
    await applyView(interaction, antiLinksView(settings));
    return true;
  }
  if (action === 'users') {
    await applyView(interaction, antiUsersView(settings));
    return true;
  }
  if (action === 'roles') {
    await applyView(interaction, antiRolesView(settings));
    return true;
  }
  if (action === 'groups') {
    await applyView(interaction, antiGroupsView(settings));
    return true;
  }
  if (action === 'group-create') {
    await interaction.showModal(groupCreateModal());
    return true;
  }
  if (action === 'group-open') {
    const group = settings.antiLinksGroups.find((entry) => entry.id === interaction.values[0]);
    await applyView(interaction, group ? antiGroupView(group) : antiGroupsView(settings));
    return true;
  }
  if (action === 'user-select' && interaction.isUserSelectMenu()) {
    await interaction.showModal(ruleModal('user', interaction.values[0]));
    return true;
  }
  if (action === 'role-rule-select' && interaction.isRoleSelectMenu()) {
    await interaction.showModal(ruleModal('role', interaction.values[0]));
    return true;
  }
  if (action === 'toggle') {
    await updateGuildSetting(guildId, 'antiLinksEnabled', !settings.antiLinksEnabled);
  }

  await applyView(interaction, antiLinksView(await getGuildSettings(guildId)));
  return true;
}

async function handleGifSection(interaction, action) {
  const { guildId } = interaction;

  if (action === 'disable') {
    await updateGuildSetting(guildId, 'gifOnlyEnabled', false);
  } else if (interaction.isChannelSelectMenu()) {
    await updateGuildSetting(guildId, 'gifOnlyChannelId', interaction.values[0]);
    await updateGuildSetting(guildId, 'gifOnlyEnabled', true);
  }

  await applyView(interaction, gifView(await getGuildSettings(guildId)));
  return true;
}

async function handleSettingsInteraction(interaction) {
  const isComponent =
    interaction.isButton() ||
    interaction.isChannelSelectMenu() ||
    interaction.isRoleSelectMenu() ||
    interaction.isUserSelectMenu() ||
    interaction.isStringSelectMenu();

  if (!isComponent && !interaction.isModalSubmit()) return false;
  if (!interaction.customId?.startsWith('settings:')) return false;

  const ownerId =
    interaction.message?.interactionMetadata?.user?.id ||
    interaction.message?.interaction?.user?.id ||
    null;
  if (ownerId && ownerId !== interaction.user.id) {
    await interaction.reply({
      content: `This panel belongs to <@${ownerId}>. Run /settings to open your own.`,
      ephemeral: true
    });
    return true;
  }

  if (interaction.isModalSubmit()) return handleModal(interaction);

  if (!interaction.inGuild()) {
    await interaction.reply({ content: 'Settings can only be used inside a server.', ephemeral: true });
    return true;
  }
  if (!hasManageGuild(interaction)) return deny(interaction);

  if (!opensModal(interaction)) await interaction.deferUpdate();

  const settings = await getGuildSettings(interaction.guildId);
  const [, section, action, ...rest] = interaction.customId.split(':');

  if (section === 'home') {
    await applyView(interaction, homeView(await getGuildSettings(interaction.guildId)));
    return true;
  }
  if (section === 'close') {
    await applyView(interaction, { content: 'Settings closed.', embeds: [], components: [] });
    return true;
  }
  if (section === 'anti') {
    if (action === 'g') return handleGroupSection(interaction, settings, rest);
    return handleAntiSection(interaction, settings, action, rest);
  }
  if (section === 'gif') return handleGifSection(interaction, action);
  if (section === 'scam') return handleScamSection(interaction, action, rest);
  if (section === 'tempvc') return handleTempVcSection(interaction, action, rest);

  return false;
}

module.exports = { handleSettingsInteraction };
