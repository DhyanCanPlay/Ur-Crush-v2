/** `/scamcheck` — historical scan for known scam images in this channel. */
const { EmbedBuilder } = require('discord.js');
const { data } = require('./data');
const { scanChannel } = require('./scanChannel');
const { getGuildSettings } = require('../../data/guildConfig');
const { loadScamImages, getReferenceCount } = require('../../features/scamdetect');
const { hasPermission } = require('../../utils/permissions');
const E = require('../../emoji');

async function execute(interaction) {
  if (!interaction.inGuild()) {
    await interaction.reply({ content: 'This command only works inside a server.', ephemeral: true });
    return;
  }
  if (!hasPermission(interaction, 'ManageMessages')) {
    await interaction.reply({ content: 'You need Manage Messages permission.', ephemeral: true });
    return;
  }

  const settings = await getGuildSettings(interaction.guildId);
  if (!settings.scamDetectEnabled) {
    await interaction.reply({
      content: 'Scam image detection is disabled. Enable it from `/settings` → Scam images first.',
      ephemeral: true
    });
    return;
  }

  const limit = interaction.options.getInteger('limit') || 100;

  await interaction.deferReply({ ephemeral: true });
  await loadScamImages();

  if (!getReferenceCount()) {
    await interaction.editReply('No reference scam images are loaded, so there is nothing to scan for.');
    return;
  }

  await interaction.editReply(`Scanning up to **${limit}** recent messages in <#${interaction.channelId}>…`);

  try {
    const { scanned, deleted, failed, skipped } = await scanChannel(interaction.channel, {
      limit,
      textScan: settings.scamDetectTextScan !== false
    });

    const embed = new EmbedBuilder()
      .setColor(deleted ? 0xed4245 : 0x57f287)
      .setTitle(`${E.gavel} Scam scan complete`)
      .setDescription(deleted ? 'Known scam images were removed.' : 'No known scam images were found.')
      .addFields(
        { name: 'Messages scanned', value: `${scanned}`, inline: true },
        { name: 'Scam images deleted', value: `${deleted}`, inline: true },
        { name: 'Failed deletes', value: `${failed}`, inline: true },
        { name: 'Skipped (too old)', value: `${skipped}`, inline: true },
        { name: 'Reference images', value: `${getReferenceCount()}`, inline: true }
      )
      .setFooter({ text: `Channel: #${interaction.channel?.name || interaction.channelId}` })
      .setTimestamp();

    await interaction.editReply({ content: null, embeds: [embed] });
  } catch (error) {
    console.error('[ScamCheck] Scan failed:', error);
    await interaction.editReply(`The scan failed: ${error.message}`);
  }
}

module.exports = { data, execute };
