/** `/tempvc` — setup, disable, inspect, or configure Join-to-Create temp voice channels and hubs. */
const { ChannelType, EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const { data } = require('./data');
const { getGuildSettings, updateGuildSetting } = require('../../data/guildConfig');
const { listGuildTempVcs } = require('../../data/tempVoice');
const { parseSetting } = require('../../data/settings');
const {
  createPresetTriggerHubs,
  formatHubSummary,
  getConfiguredHubs,
  getPreset,
  removeHub,
  upsertHub
} = require('../../features/tempvc/hubs');
const { hasManageGuild } = require('../../utils/permissions');
const E = require('../../emoji');

const REQUIRED_BOT_PERMISSIONS = [
  { flag: PermissionFlagsBits.ManageChannels, label: 'Manage Channels' },
  { flag: PermissionFlagsBits.MoveMembers, label: 'Move Members' },
  { flag: PermissionFlagsBits.ManageRoles, label: 'Manage Roles (Permissions)' }
];

const EMBED_FIELD_VALUE_LIMIT = 1024;

function findMissingBotPermissions(guild, category = null) {
  const botUserId = guild?.client?.user?.id || guild?.members?.me?.id || null;
  const me = guild?.members?.me || (botUserId ? guild?.members?.cache?.get?.(botUserId) : null);
  const permissions =
    category && me && typeof category.permissionsFor === 'function'
      ? category.permissionsFor(me) ?? me.permissions
      : me?.permissions;
  return REQUIRED_BOT_PERMISSIONS.filter((perm) => !permissions?.has(perm.flag)).map((perm) => perm.label);
}

function parseConfigUpdates(nameTemplate, userLimit) {
  const updates = {};
  if (nameTemplate !== null) {
    updates.tempVcNameTemplate = parseSetting('tempVcNameTemplate', nameTemplate);
  }
  if (userLimit !== null) {
    updates.tempVcDefaultUserLimit = parseSetting('tempVcDefaultUserLimit', userLimit);
  }
  return updates;
}

function formatUserLimit(limit) {
  return limit ? String(limit) : 'Unlimited';
}

function clipLines(lines, max = EMBED_FIELD_VALUE_LIMIT) {
  let output = '';
  for (let i = 0; i < lines.length; i += 1) {
    const suffix = i < lines.length - 1 ? `\n...and ${lines.length - i} more` : '';
    const candidate = output ? `${output}\n${lines[i]}` : lines[i];
    if (candidate.length + suffix.length > max) {
      return output ? `${output}\n...and ${lines.length - i} more` : lines[i].slice(0, max);
    }
    output = candidate;
  }
  return output;
}

function formatActiveVcs(active) {
  if (!active.length) return 'None';

  const lines = active.map((vc) => {
    const flags = [vc.locked ? 'Locked' : 'Unlocked'];
    if (vc.hidden) flags.push('Ghosted');
    return `<#${vc.channelId}> — <@${vc.ownerId}> (${flags.join(', ')})`;
  });

  return clipLines(lines);
}

function formatConfiguredHubs(settings) {
  const hubs = getConfiguredHubs(settings);
  if (!hubs.length) return 'Not set';
  if (hubs.length === 1 && hubs[0].preset === 'custom') {
    return `<#${hubs[0].channelId}>`;
  }
  return clipLines(hubs.map(formatHubSummary));
}

async function provisionHubChannel(interaction, { hub, category, fallbackCategoryId, hubChannelName, reason }) {
  if (hub) {
    return {
      targetHub: hub,
      targetCategoryId: category?.id ?? hub.parentId ?? null,
      errorMessage: null
    };
  }

  let createdCategory = null;
  let targetCategoryId = category?.id ?? fallbackCategoryId ?? null;

  if (!targetCategoryId) {
    try {
      createdCategory = await interaction.guild.channels.create({
        name: 'Temp Voice',
        type: ChannelType.GuildCategory,
        reason
      });
      targetCategoryId = createdCategory.id;
    } catch (error) {
      console.warn('[TempVC] Failed while creating Temp Voice category:', error?.message || error);
      return {
        targetHub: null,
        targetCategoryId: null,
        errorMessage: `${E.warning} Failed to create the **Temp Voice** category (${error?.message || 'unknown error'}). No settings were changed.`
      };
    }
  }

  try {
    const createdHub = await interaction.guild.channels.create({
      name: hubChannelName,
      type: ChannelType.GuildVoice,
      parent: targetCategoryId,
      reason
    });
    return { targetHub: createdHub, targetCategoryId, errorMessage: null };
  } catch (error) {
    if (createdCategory) {
      await createdCategory.delete?.('Rollback failed Temp VC setup').catch(() => {});
    }
    console.warn(`[TempVC] Failed while creating ${hubChannelName} channel:`, error?.message || error);
    return {
      targetHub: null,
      targetCategoryId: null,
      errorMessage: `${E.warning} Failed to create the **${hubChannelName}** voice channel (${error?.message || 'unknown error'}). No settings were changed.`
    };
  }
}

async function handleSetup(interaction) {
  const presetKey = interaction.options.getString('preset');
  const preset = getPreset(presetKey);
  const nameTemplate = interaction.options.getString('name_template');
  const userLimit = interaction.options.getInteger('user_limit');
  const hub = interaction.options.getChannel('hub');
  const category = interaction.options.getChannel('category');
  const logChannel = interaction.options.getChannel('log_channel');
  const createPresets = interaction.options.getBoolean?.('create_presets') ?? false;

  let updates;
  try {
    updates = parseConfigUpdates(nameTemplate, userLimit);
  } catch (error) {
    await interaction.reply({ content: error.message, ephemeral: true });
    return;
  }

  const missingPermissions = findMissingBotPermissions(interaction.guild, category);
  if (missingPermissions.length) {
    await interaction.reply({
      content: `${E.warning} I need the following permission(s) to set up Temp VC: ${missingPermissions.join(', ')}.`,
      ephemeral: true
    });
    return;
  }

  await interaction.deferReply({ ephemeral: true });

  const currentSettings = await getGuildSettings(interaction.guildId);
  const effectiveTemplate =
    updates.tempVcNameTemplate ?? preset?.defaultNameTemplate ?? currentSettings.tempVcNameTemplate;
  const effectiveLimit =
    'tempVcDefaultUserLimit' in updates
      ? updates.tempVcDefaultUserLimit
      : preset
        ? preset.userLimit
        : currentSettings.tempVcDefaultUserLimit;

  const provisioned = await provisionHubChannel(interaction, {
    hub,
    category,
    fallbackCategoryId: null,
    hubChannelName: preset?.defaultHubName || 'Join to Create',
    reason: 'Temp VC setup'
  });
  if (provisioned.errorMessage) {
    await interaction.editReply({ content: provisioned.errorMessage });
    return;
  }

  const { targetHub, targetCategoryId } = provisioned;

  let hubResult;
  try {
    hubResult = upsertHub(currentSettings, {
      channelId: targetHub.id,
      categoryId: targetCategoryId,
      nameTemplate: effectiveTemplate,
      userLimit: effectiveLimit,
      preset: preset?.id || 'custom'
    });
  } catch (error) {
    await interaction.editReply({ content: `${E.warning} ${error.message}` });
    return;
  }

  let finalHubs = hubResult.hubs;
  let primaryHubId = targetHub.id;
  let createdPresetHubs = [];

  if (createPresets) {
    try {
      const presetResult = await createPresetTriggerHubs({
        guild: interaction.guild,
        settings: {
          ...currentSettings,
          tempVcHubs: finalHubs,
          tempVcHubChannelId: primaryHubId,
          tempVcCategoryId: targetCategoryId
        },
        category: targetCategoryId ? { id: targetCategoryId } : null,
        reason: 'Temp VC setup trigger presets'
      });
      finalHubs = presetResult.hubs;
      primaryHubId = presetResult.primaryHubChannelId || primaryHubId;
      createdPresetHubs = presetResult.created;
    } catch (error) {
      await interaction.editReply({
        content: `${E.warning} Primary hub was created, but failed to create Duo/Trio/Squad trigger VCs (${error?.message || 'unknown error'}).`
      });
      return;
    }
  }

  await updateGuildSetting(interaction.guildId, 'tempVcHubs', finalHubs);
  await updateGuildSetting(interaction.guildId, 'tempVcHubChannelId', primaryHubId);
  await updateGuildSetting(interaction.guildId, 'tempVcCategoryId', targetCategoryId);
  if (logChannel) {
    await updateGuildSetting(interaction.guildId, 'tempVcLogChannelId', logChannel.id);
  }
  if (preset && !('tempVcNameTemplate' in updates)) {
    updates.tempVcNameTemplate = preset.defaultNameTemplate;
  }
  if (preset && !('tempVcDefaultUserLimit' in updates)) {
    updates.tempVcDefaultUserLimit = preset.userLimit;
  }
  for (const [key, value] of Object.entries(updates)) {
    await updateGuildSetting(interaction.guildId, key, value);
  }
  await updateGuildSetting(interaction.guildId, 'tempVcEnabled', true);

  const settings = await getGuildSettings(interaction.guildId);
  const categoryLabel = targetCategoryId ? `<#${targetCategoryId}>` : 'Inherit hub category';
  const logLabel = settings.tempVcLogChannelId ? `<#${settings.tempVcLogChannelId}>` : 'Not set';

  const lines = [
    `${E.check} Temp VC setup complete and enabled.`,
    `**Hub:** <#${targetHub.id}>`,
    `**Category:** ${categoryLabel}`,
    `**Log Channel:** ${logLabel}`,
    `**Name Template:** ${effectiveTemplate}`,
    `**Default User Limit:** ${formatUserLimit(effectiveLimit)}`
  ];
  if (createdPresetHubs.length) {
    lines.push(
      `**Trigger VCs Created:** ${createdPresetHubs.map((h) => formatHubSummary(h)).join(', ')}`
    );
  }

  await interaction.editReply({ content: lines.join('\n') });
}

async function handleHubAdd(interaction) {
  const presetKey = interaction.options.getString('preset');
  const preset = getPreset(presetKey);
  const nameTemplate = interaction.options.getString('name_template');
  const userLimit = interaction.options.getInteger('user_limit');
  const hub = interaction.options.getChannel('hub');
  const category = interaction.options.getChannel('category');

  let updates;
  try {
    updates = parseConfigUpdates(nameTemplate, userLimit);
  } catch (error) {
    await interaction.reply({ content: error.message, ephemeral: true });
    return;
  }

  const missingPermissions = findMissingBotPermissions(interaction.guild, category);
  if (missingPermissions.length) {
    await interaction.reply({
      content: `${E.warning} I need the following permission(s) to add a Temp VC hub: ${missingPermissions.join(', ')}.`,
      ephemeral: true
    });
    return;
  }

  await interaction.deferReply({ ephemeral: true });

  const currentSettings = await getGuildSettings(interaction.guildId);
  const effectiveTemplate =
    updates.tempVcNameTemplate ?? preset?.defaultNameTemplate ?? currentSettings.tempVcNameTemplate;
  const effectiveLimit =
    'tempVcDefaultUserLimit' in updates
      ? updates.tempVcDefaultUserLimit
      : preset
        ? preset.userLimit
        : currentSettings.tempVcDefaultUserLimit;

  const provisioned = await provisionHubChannel(interaction, {
    hub,
    category,
    fallbackCategoryId: currentSettings.tempVcCategoryId || null,
    hubChannelName: preset?.defaultHubName || 'Join to Create',
    reason: 'Temp VC hub add'
  });
  if (provisioned.errorMessage) {
    await interaction.editReply({ content: provisioned.errorMessage });
    return;
  }

  const { targetHub, targetCategoryId } = provisioned;

  let hubResult;
  try {
    hubResult = upsertHub(currentSettings, {
      channelId: targetHub.id,
      categoryId: targetCategoryId,
      nameTemplate: effectiveTemplate,
      userLimit: effectiveLimit,
      preset: preset?.id || 'custom'
    });
  } catch (error) {
    await interaction.editReply({ content: `${E.warning} ${error.message}` });
    return;
  }

  await updateGuildSetting(interaction.guildId, 'tempVcHubs', hubResult.hubs);
  await updateGuildSetting(interaction.guildId, 'tempVcHubChannelId', hubResult.primaryHubChannelId);
  if (!currentSettings.tempVcCategoryId && targetCategoryId) {
    await updateGuildSetting(interaction.guildId, 'tempVcCategoryId', targetCategoryId);
  }
  await updateGuildSetting(interaction.guildId, 'tempVcEnabled', true);

  const verb = hubResult.updated ? 'Updated' : 'Added';
  const categoryLabel = targetCategoryId ? `<#${targetCategoryId}>` : 'Inherit hub category';
  await interaction.editReply({
    content: [
      `${E.check} ${verb} Temp VC hub and ensured Temp VC is enabled.`,
      `**Hub:** ${formatHubSummary(hubResult.hub)}`,
      `**Category:** ${categoryLabel}`,
      `**Total Hubs:** ${hubResult.hubs.length}`
    ].join('\n')
  });
}

async function handleHubRemove(interaction) {
  const hub = interaction.options.getChannel('hub');
  const settings = await getGuildSettings(interaction.guildId);
  const { hubs, primaryHubChannelId, removed } = removeHub(settings, hub.id);

  if (!removed) {
    await interaction.reply({
      content: `<#${hub.id}> is not configured as a Temp VC hub.`,
      ephemeral: true
    });
    return;
  }

  await updateGuildSetting(interaction.guildId, 'tempVcHubs', hubs);
  await updateGuildSetting(interaction.guildId, 'tempVcHubChannelId', primaryHubChannelId);
  if (hubs.length === 0) {
    await updateGuildSetting(interaction.guildId, 'tempVcEnabled', false);
  }

  const suffix =
    hubs.length === 0
      ? ' No hubs remain, so Temp VC has been disabled.'
      : ` ${hubs.length} hub(s) remain active.`;
  await interaction.reply({
    content: `${E.check} Removed <#${hub.id}> from Temp VC hubs.${suffix}`,
    ephemeral: true
  });
}

async function handleHubPresets(interaction) {
  const category = interaction.options.getChannel('category');
  const missingPermissions = findMissingBotPermissions(interaction.guild, category);
  if (missingPermissions.length) {
    await interaction.reply({
      content: `${E.warning} I need the following permission(s) to create trigger VCs: ${missingPermissions.join(', ')}.`,
      ephemeral: true
    });
    return;
  }

  await interaction.deferReply({ ephemeral: true });
  const settings = await getGuildSettings(interaction.guildId);

  let result;
  try {
    result = await createPresetTriggerHubs({
      guild: interaction.guild,
      settings,
      category,
      reason: 'Temp VC Duo/Trio/Squad trigger VCs'
    });
  } catch (error) {
    await interaction.editReply({
      content: `${E.warning} Failed to create Duo/Trio/Squad trigger VCs (${error?.message || 'unknown error'}).`
    });
    return;
  }

  if (result.created.length) {
    await updateGuildSetting(interaction.guildId, 'tempVcHubs', result.hubs);
    await updateGuildSetting(interaction.guildId, 'tempVcHubChannelId', result.primaryHubChannelId);
    if (!settings.tempVcCategoryId && result.categoryId) {
      await updateGuildSetting(interaction.guildId, 'tempVcCategoryId', result.categoryId);
    }
    await updateGuildSetting(interaction.guildId, 'tempVcEnabled', true);
  }

  const lines = [];
  if (result.created.length) {
    lines.push(`${E.check} Created Duo/Trio/Squad trigger voice channels and enabled Temp VC:`);
    lines.push(...result.created.map((hub) => `• ${formatHubSummary(hub)}`));
  } else {
    lines.push(`${E.info} Duo, Trio, and Squad trigger VCs are already configured.`);
  }
  if (result.skipped.length && result.created.length) {
    lines.push(`**Already configured:** ${result.skipped.map((h) => `<#${h.channelId}>`).join(', ')}`);
  }

  await interaction.editReply({ content: lines.join('\n') });
}

async function handleHubList(interaction) {
  const settings = await getGuildSettings(interaction.guildId);
  const hubs = getConfiguredHubs(settings);

  const embed = new EmbedBuilder()
    .setColor(settings.tempVcEnabled ? 0x57f287 : 0x99aab5)
    .setTitle(`${E.channel} Temp VC Hubs (${hubs.length})`)
    .setDescription(
      hubs.length
        ? clipLines(
            hubs.map((hub) => {
              const cat = hub.categoryId ? `<#${hub.categoryId}>` : 'Inherit hub category';
              return `• ${formatHubSummary(hub)} → ${cat}`;
            }),
            4000
          )
        : 'No Join-to-Create hubs configured. Run `/tempvc setup` or `/tempvc hub add` to create one.'
    );

  await interaction.reply({ embeds: [embed], ephemeral: true });
}

async function handleDisable(interaction) {
  await updateGuildSetting(interaction.guildId, 'tempVcEnabled', false);
  await interaction.reply({
    content: `${E.check} Temp VC disabled. Existing active temporary voice channels will remain until empty.`,
    ephemeral: true
  });
}

async function handleStatus(interaction) {
  const [settings, active] = await Promise.all([
    getGuildSettings(interaction.guildId),
    listGuildTempVcs(interaction.guildId)
  ]);

  const hubs = getConfiguredHubs(settings);
  const embed = new EmbedBuilder()
    .setColor(settings.tempVcEnabled ? 0x57f287 : 0x99aab5)
    .setTitle(`${E.channel} Temp VC Status`)
    .addFields(
      {
        name: `${settings.tempVcEnabled ? E.online : E.offline} Status`,
        value: settings.tempVcEnabled ? 'Enabled' : 'Disabled',
        inline: true
      },
      {
        name: `${E.channel} ${hubs.length > 1 ? `Hubs (${hubs.length})` : 'Hub'}`,
        value: formatConfiguredHubs(settings),
        inline: hubs.length <= 1
      },
      {
        name: `${E.settings} Category`,
        value: settings.tempVcCategoryId ? `<#${settings.tempVcCategoryId}>` : 'Inherit hub category',
        inline: true
      },
      {
        name: 'Name Template',
        value: settings.tempVcNameTemplate,
        inline: true
      },
      {
        name: 'Default User Limit',
        value: formatUserLimit(settings.tempVcDefaultUserLimit),
        inline: true
      },
      {
        name: `${E.info} Log Channel`,
        value: settings.tempVcLogChannelId ? `<#${settings.tempVcLogChannelId}>` : 'Not set',
        inline: true
      },
      {
        name: `Active Temp VCs (${active.length})`,
        value: formatActiveVcs(active),
        inline: false
      }
    );

  await interaction.reply({ embeds: [embed], ephemeral: true });
}

async function handleConfig(interaction) {
  const nameTemplate = interaction.options.getString('name_template');
  const userLimit = interaction.options.getInteger('user_limit');
  const logChannel = interaction.options.getChannel?.('log_channel') ?? null;
  const clearLogChannel = interaction.options.getBoolean?.('clear_log_channel') ?? null;

  if (nameTemplate === null && userLimit === null && logChannel === null && !clearLogChannel) {
    await interaction.reply({
      content: 'Provide at least one option to update (`name_template`, `user_limit`, `log_channel`, or `clear_log_channel`).',
      ephemeral: true
    });
    return;
  }

  if (logChannel && clearLogChannel) {
    await interaction.reply({
      content: 'Choose either `log_channel` or `clear_log_channel`, not both.',
      ephemeral: true
    });
    return;
  }

  let updates;
  try {
    updates = parseConfigUpdates(nameTemplate, userLimit);
  } catch (error) {
    await interaction.reply({ content: error.message, ephemeral: true });
    return;
  }

  if (logChannel) {
    updates.tempVcLogChannelId = logChannel.id;
  } else if (clearLogChannel) {
    updates.tempVcLogChannelId = null;
  }

  await interaction.deferReply({ ephemeral: true });

  for (const [key, value] of Object.entries(updates)) {
    await updateGuildSetting(interaction.guildId, key, value);
  }

  const lines = [`${E.check} Temp VC configuration updated:`];
  if ('tempVcNameTemplate' in updates) {
    lines.push(`**Name Template:** ${updates.tempVcNameTemplate}`);
  }
  if ('tempVcDefaultUserLimit' in updates) {
    lines.push(`**Default User Limit:** ${formatUserLimit(updates.tempVcDefaultUserLimit)}`);
  }
  if ('tempVcLogChannelId' in updates) {
    lines.push(
      `**Log Channel:** ${updates.tempVcLogChannelId ? `<#${updates.tempVcLogChannelId}>` : 'Cleared (disabled)'}`
    );
  }

  await interaction.editReply({ content: lines.join('\n') });
}

const SUBCOMMAND_HANDLERS = {
  setup: handleSetup,
  disable: handleDisable,
  status: handleStatus,
  config: handleConfig
};

const HUB_SUBCOMMAND_HANDLERS = {
  add: handleHubAdd,
  remove: handleHubRemove,
  presets: handleHubPresets,
  list: handleHubList
};

async function execute(interaction) {
  if (!interaction.inGuild()) {
    await interaction.reply({ content: 'This command can only be used inside a server.', ephemeral: true });
    return;
  }
  if (!hasManageGuild(interaction)) {
    await interaction.reply({ content: 'You need Manage Server permission.', ephemeral: true });
    return;
  }

  const group = interaction.options.getSubcommandGroup?.(false) ?? null;
  const subcommand = interaction.options.getSubcommand();

  if (group === 'hub') {
    const hubHandler = HUB_SUBCOMMAND_HANDLERS[subcommand];
    if (hubHandler) await hubHandler(interaction);
    return;
  }

  const handler = SUBCOMMAND_HANDLERS[subcommand];
  if (handler) {
    await handler(interaction);
  }
}

module.exports = { data, execute };
