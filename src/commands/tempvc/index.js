/** `/tempvc` — setup, disable, inspect, or configure Join-to-Create temp voice channels. */
const { ChannelType, EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const { data } = require('./data');
const { getGuildSettings, updateGuildSetting } = require('../../data/guildConfig');
const { listGuildTempVcs } = require('../../data/tempVoice');
const { parseSetting } = require('../../data/settings');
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

function formatActiveVcs(active) {
  if (!active.length) return 'None';

  const lines = active.map(
    (vc) => `<#${vc.channelId}> — <@${vc.ownerId}> (${vc.locked ? 'Locked' : 'Unlocked'})`
  );

  let output = '';
  for (let i = 0; i < lines.length; i += 1) {
    const suffix = i < lines.length - 1 ? `\n...and ${lines.length - i} more` : '';
    const candidate = output ? `${output}\n${lines[i]}` : lines[i];
    if (candidate.length + suffix.length > EMBED_FIELD_VALUE_LIMIT) {
      return output ? `${output}\n...and ${lines.length - i} more` : lines[i].slice(0, EMBED_FIELD_VALUE_LIMIT);
    }
    output = candidate;
  }
  return output;
}

async function handleSetup(interaction) {
  const nameTemplate = interaction.options.getString('name_template');
  const userLimit = interaction.options.getInteger('user_limit');
  const hub = interaction.options.getChannel('hub');
  const category = interaction.options.getChannel('category');
  const logChannel = interaction.options.getChannel('log_channel');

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

  let targetHub = hub;
  let targetCategoryId;

  if (!targetHub) {
    let createdCategory = null;
    let targetCategory = category;

    if (!targetCategory) {
      try {
        createdCategory = await interaction.guild.channels.create({
          name: 'Temp Voice',
          type: ChannelType.GuildCategory,
          reason: 'Temp VC setup'
        });
        targetCategory = createdCategory;
      } catch (error) {
        console.warn('[TempVC] Setup failed while creating Temp Voice category:', error?.message || error);
        await interaction.editReply({
          content: `${E.warning} Failed to create the **Temp Voice** category (${error?.message || 'unknown error'}). No settings were changed.`
        });
        return;
      }
    }

    targetCategoryId = targetCategory.id;
    try {
      targetHub = await interaction.guild.channels.create({
        name: 'Join to Create',
        type: ChannelType.GuildVoice,
        parent: targetCategoryId,
        reason: 'Temp VC setup'
      });
    } catch (error) {
      if (createdCategory) {
        await createdCategory.delete?.('Rollback failed Temp VC setup').catch(() => {});
      }
      console.warn('[TempVC] Setup failed while creating Join to Create channel:', error?.message || error);
      await interaction.editReply({
        content: `${E.warning} Failed to create the **Join to Create** voice channel (${error?.message || 'unknown error'}). No settings were changed.`
      });
      return;
    }
  } else {
    targetCategoryId = category?.id ?? targetHub.parentId ?? null;
  }

  await updateGuildSetting(interaction.guildId, 'tempVcHubChannelId', targetHub.id);
  await updateGuildSetting(interaction.guildId, 'tempVcCategoryId', targetCategoryId);
  if (logChannel) {
    await updateGuildSetting(interaction.guildId, 'tempVcLogChannelId', logChannel.id);
  }
  for (const [key, value] of Object.entries(updates)) {
    await updateGuildSetting(interaction.guildId, key, value);
  }
  await updateGuildSetting(interaction.guildId, 'tempVcEnabled', true);

  const settings = await getGuildSettings(interaction.guildId);
  const categoryLabel = targetCategoryId ? `<#${targetCategoryId}>` : 'Inherit hub category';
  const logLabel = settings.tempVcLogChannelId ? `<#${settings.tempVcLogChannelId}>` : 'Not set';

  await interaction.editReply({
    content: [
      `${E.check} Temp VC setup complete and enabled.`,
      `**Hub:** <#${targetHub.id}>`,
      `**Category:** ${categoryLabel}`,
      `**Log Channel:** ${logLabel}`,
      `**Name Template:** ${settings.tempVcNameTemplate}`,
      `**Default User Limit:** ${formatUserLimit(settings.tempVcDefaultUserLimit)}`
    ].join('\n')
  });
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
        name: `${E.channel} Hub`,
        value: settings.tempVcHubChannelId ? `<#${settings.tempVcHubChannelId}>` : 'Not set',
        inline: true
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

async function execute(interaction) {
  if (!interaction.inGuild()) {
    await interaction.reply({ content: 'This command can only be used inside a server.', ephemeral: true });
    return;
  }
  if (!hasManageGuild(interaction)) {
    await interaction.reply({ content: 'You need Manage Server permission.', ephemeral: true });
    return;
  }

  const subcommand = interaction.options.getSubcommand();
  const handler = SUBCOMMAND_HANDLERS[subcommand];
  if (handler) {
    await handler(interaction);
  }
}

module.exports = { data, execute };
