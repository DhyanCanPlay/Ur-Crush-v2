/** `/antilinks` — status, toggle, exclusions and per-user/role domain rules. */
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } = require('discord.js');
const { data } = require('./data');
const { getGuildSettings, updateGuildSetting } = require('../../data/guildConfig');
const { normalizeDomains } = require('../../features/antilinks');
const { hasManageGuild } = require('../../utils/permissions');
const E = require('../../emoji');

function clip(text, max = 1024) {
  const value = String(text);
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function mentionList(ids, formatter) {
  return ids.length ? clip(ids.map(formatter).join(', ')) : 'None';
}

function ruleSummary(rules, key) {
  if (!rules.length) return 'None';
  const lines = rules
    .slice(0, 5)
    .map((rule) => `${key === 'userId' ? `<@${rule.userId}>` : `<@&${rule.roleId}>`}: ${rule.domains.join(', ')}`);
  if (rules.length > 5) lines.push(`…and ${rules.length - 5} more`);
  return clip(lines.join('\n'));
}

function statusView(settings) {
  const enabled = settings.antiLinksEnabled;

  const embed = new EmbedBuilder()
    .setColor(enabled ? 0x57f287 : 0x95a5a6)
    .setTitle(`${E.shield} Anti-links status`)
    .setDescription(
      enabled
        ? 'Link filtering is **enabled**. Messages containing links are deleted unless the link is allowed by a user rule, role rule, or group.'
        : 'Link filtering is **disabled**. Links are currently allowed everywhere.'
    )
    .addFields(
      { name: `${enabled ? E.online : E.offline} Status`, value: enabled ? 'Enabled' : 'Disabled', inline: true },
      { name: `${E.globe} Groups`, value: `${settings.antiLinksGroups.length} configured`, inline: true },
      {
        name: `${E.channel} Excluded channels`,
        value: mentionList(settings.antiLinksExcludedChannels, (id) => `<#${id}>`),
        inline: false
      },
      {
        name: `${E.crown} Excluded roles`,
        value: mentionList(settings.antiLinksExcludedRoles, (id) => `<@&${id}>`),
        inline: false
      },
      { name: `${E.user} User rules`, value: ruleSummary(settings.antiLinksUserRules, 'userId'), inline: false },
      { name: `${E.crown} Role rules`, value: ruleSummary(settings.antiLinksRoleRules, 'roleId'), inline: false }
    )
    .setFooter({ text: 'Manage these from /settings → Anti-links' });

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('settings:home')
      .setLabel('Open settings')
      .setStyle(ButtonStyle.Primary)
      .setEmoji(E.settings)
  );

  return { embeds: [embed], components: [row] };
}

async function handleRuleList(interaction, settings, subcommand) {
  const action = interaction.options.getString('action', true);
  const isUser = subcommand === 'allow-user';
  const key = isUser ? 'antiLinksUserRules' : 'antiLinksRoleRules';
  const target = isUser ? interaction.options.getUser('user') : interaction.options.getRole('role');
  const targetId = target?.id;
  const rules = settings[key];

  if (action === 'list') {
    const output = rules.length
      ? rules
          .map((rule) => `${isUser ? `<@${rule.userId}>` : `<@&${rule.roleId}>`}: ${rule.domains.join(', ')}`)
          .join('\n')
      : 'No domain rules configured.';
    await interaction.reply({ content: output, ephemeral: true });
    return;
  }

  if (!targetId) {
    await interaction.reply({ content: `Select a ${isUser ? 'user' : 'role'}.`, ephemeral: true });
    return;
  }

  const filtered = rules.filter((rule) => (isUser ? rule.userId : rule.roleId) !== targetId);

  if (action === 'remove') {
    await updateGuildSetting(interaction.guildId, key, filtered);
    await interaction.reply({ content: 'Domain rule removed.', ephemeral: true });
    return;
  }

  const domains = normalizeDomains(interaction.options.getString('domains') || '');
  if (!domains.length) {
    await interaction.reply({ content: 'Provide at least one valid domain, such as `youtube.com`.', ephemeral: true });
    return;
  }

  filtered.push(isUser ? { userId: targetId, domains } : { roleId: targetId, domains });
  await updateGuildSetting(interaction.guildId, key, filtered);
  await interaction.reply({ content: `Allowed domains saved: ${domains.join(', ')}`, ephemeral: true });
}

async function execute(interaction) {
  if (!hasManageGuild(interaction)) {
    await interaction.reply({ content: 'You need Manage Server permission.', ephemeral: true });
    return;
  }

  const settings = await getGuildSettings(interaction.guildId);
  const subcommand = interaction.options.getSubcommand();

  if (subcommand === 'status') {
    await interaction.reply({ ...statusView(settings), ephemeral: true });
    return;
  }

  if (subcommand === 'toggle') {
    const enabled = interaction.options.getBoolean('enabled', true);
    await updateGuildSetting(interaction.guildId, 'antiLinksEnabled', enabled);
    await interaction.reply({ content: `Anti-links ${enabled ? 'enabled' : 'disabled'}.`, ephemeral: true });
    return;
  }

  if (subcommand === 'allow-user' || subcommand === 'allow-role') {
    await handleRuleList(interaction, settings, subcommand);
    return;
  }

  const action = interaction.options.getString('action', true);
  const key = subcommand === 'exclude-channel' ? 'antiLinksExcludedChannels' : 'antiLinksExcludedRoles';
  const id = subcommand === 'exclude-channel'
    ? interaction.options.getChannel('channel', true).id
    : interaction.options.getRole('role', true).id;

  const values = new Set(settings[key]);
  if (action === 'add') values.add(id);
  else values.delete(id);

  await updateGuildSetting(interaction.guildId, key, [...values]);
  await interaction.reply({ content: `${action === 'add' ? 'Added' : 'Removed'} exclusion.`, ephemeral: true });
}

module.exports = { data, execute };
