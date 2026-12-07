/** `/config` — read or write one setting, or reset everything. */
const { data } = require('./data');
const { definitions, getSettingDescription, parseSetting } = require('../../data/settings');
const { getGuildSettings, updateGuildSetting, resetGuildSettings } = require('../../data/guildConfig');
const { hasManageGuild } = require('../../utils/permissions');
const { formatValue } = require('../../utils/format');

async function execute(interaction) {
  if (!hasManageGuild(interaction)) {
    await interaction.reply({ content: 'You need Manage Server permission.', ephemeral: true });
    return;
  }

  const subcommand = interaction.options.getSubcommand();

  if (subcommand === 'list') {
    const settings = await getGuildSettings(interaction.guildId);
    await interaction.reply({
      content: Object.keys(definitions)
        .map((key) => `**${key}** — ${formatValue(settings[key], key)}\n${getSettingDescription(key)}`)
        .join('\n\n'),
      ephemeral: true
    });
    return;
  }

  if (subcommand === 'reset') {
    await resetGuildSettings(interaction.guildId);
    await interaction.reply({ content: 'Settings reset to defaults.', ephemeral: true });
    return;
  }

  const key = interaction.options.getString('key', true);

  if (subcommand === 'get') {
    const settings = await getGuildSettings(interaction.guildId);
    await interaction.reply({ content: `**${key}**: ${formatValue(settings[key], key)}`, ephemeral: true });
    return;
  }

  try {
    const value = parseSetting(key, interaction.options.getString('value', true));
    await updateGuildSetting(interaction.guildId, key, value);
    await interaction.reply({ content: `Saved **${key}** as **${formatValue(value, key)}**.`, ephemeral: true });
  } catch (error) {
    await interaction.reply({ content: error.message, ephemeral: true });
  }
}

module.exports = { data, execute };
