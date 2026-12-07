/** `/gifonly` — set, disable or inspect the GIF-only channel. */
const { data } = require('./data');
const { getGuildSettings, updateGuildSetting } = require('../../data/guildConfig');
const { hasManageGuild } = require('../../utils/permissions');
const { formatValue } = require('../../utils/format');

async function execute(interaction) {
  if (!hasManageGuild(interaction)) {
    await interaction.reply({ content: 'You need Manage Server permission.', ephemeral: true });
    return;
  }

  const subcommand = interaction.options.getSubcommand();

  if (subcommand === 'set') {
    const channel = interaction.options.getChannel('channel', true);
    await updateGuildSetting(interaction.guildId, 'gifOnlyEnabled', true);
    await updateGuildSetting(interaction.guildId, 'gifOnlyChannelId', channel.id);
    await interaction.reply({
      content: `${channel} is now GIF-only. Images and videos (up to 5 seconds) will be converted to GIFs, and original posts will be removed.`,
      ephemeral: true
    });
    return;
  }

  if (subcommand === 'disable') {
    await updateGuildSetting(interaction.guildId, 'gifOnlyEnabled', false);
    await interaction.reply({ content: 'GIF-only filtering disabled.', ephemeral: true });
    return;
  }

  const settings = await getGuildSettings(interaction.guildId);
  await interaction.reply({
    content: `GIF-only: **${settings.gifOnlyEnabled ? 'enabled' : 'disabled'}**\nChannel: ${formatValue(settings.gifOnlyChannelId)}`,
    ephemeral: true
  });
}

module.exports = { data, execute };
