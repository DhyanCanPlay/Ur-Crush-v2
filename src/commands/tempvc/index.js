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
  { flag: PermissionFlagsBits.MoveMembers, label: 'Move Members' }
];

const EMBED_FIELD_VALUE_LIMIT = 1024;

function findMissingBotPermissions(guild) {
  const permissions = guild?.members?.me?.permissions;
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
  const missingPermissions = findMissingBotPermissions(interaction.guild);
  if (missingPermissions.length) {
    await interaction.reply({
      content: `${E.warning} I need the following permission(s) to set up Temp VC: ${missingPermissions.join(', ')}.`,
      ephemeral: true
    });
    return;
  }

  const nameTemplate = interaction.options.getString('name_template');
  const userLimit = interaction.options.getInteger('user_limit');
  let updates;
  try {
    updates = parseConfigUpdates(nameTemplate, userLimit);
  } catch (error) {
    await interaction.reply({ content: error.message, ephemeral: true });
    return;
  }

  const hub = interaction.options.getChannel('hub');
  const category = interaction.options.getChannel('category');

  let targetHub = hub;
  let targetCategoryId;

  if (!targetHub) {
    const targetCategory =
      category ||
      (await interaction.guild.channels.create({
        name: 'Temp Voice',
        type: ChannelType.GuildCategory,
        reason: 'Temp VC setup'
      }));

    targetCategoryId = targetCategory.id;
    targetHub = await interaction.guild.channels.create({
      name: 'Join to Create',
      type: ChannelType.GuildVoice,
      parent: targetCategoryId,
      reason: 'Temp VC setup'
    });
  } else {
    targetCategoryId = category?.id ?? targetHub.parentId ?? null;
  }

  await updateGuildSetting(interaction.guildId, 'tempVcHubChannelId', targetHub.id);
  await updateGuildSetting(interaction.guildId, 'tempVcCategoryId', targetCategoryId);
  for (const [key, value] of Object.entries(updates)) {
    await updateGuildSetting(interaction.guildId, key, value);
  }
  await updateGuildSetting(interaction.guildId, 'tempVcEnabled', true);

  const settings = await getGuildSettings(interaction.guildId);
  const categoryLabel = targetCategoryId ? `<#${targetCategoryId}>` : 'Inherit hub category';

  await interaction.reply({
    content: [
      `${E.check} Temp VC setup complete and enabled.`,
      `**Hub:** <#${targetHub.id}>`,
      `**Category:** ${categoryLabel}`,
      `**Name Template:** ${settings.tempVcNameTemplate}`,
      `**Default User Limit:** ${formatUserLimit(settings.tempVcDefaultUserLimit)}`
    ].join('\n'),
    ephemeral: true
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

  if (nameTemplate === null && userLimit === null) {
    await interaction.reply({
      content: 'Provide at least one option to update (`name_template` or `user_limit`).',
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

  await interaction.reply({ content: lines.join('\n'), ephemeral: true });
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
