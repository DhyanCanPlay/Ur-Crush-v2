/** `/tempchat` — start, stop or inspect the session in this guild. */
const { PermissionFlagsBits } = require('discord.js');
const { data } = require('./data');
const { hasPermission } = require('../../utils/permissions');
const { findSession } = require('../../data/tempChannel');
const { startSession, stopSession } = require('../../features/tempchat');

async function execute(interaction) {
  if (!interaction.inGuild()) {
    await interaction.reply({ content: 'This command can only be used in a server.', ephemeral: true });
    return;
  }
  if (!hasPermission(interaction, PermissionFlagsBits.ManageMessages)) {
    await interaction.reply({ content: 'You need Manage Messages permission.', ephemeral: true });
    return;
  }

  const existing = await findSession(interaction.guildId);
  const subcommand = interaction.options.getSubcommand();

  if (subcommand === 'status') {
    await interaction.reply({
      content: existing
        ? `Temporary chat is active in <#${existing.channelId}> with ${existing.stats.total} tracked message(s).`
        : 'No temporary chat is active.',
      ephemeral: true
    });
    return;
  }

  if (subcommand === 'stop') {
    if (!existing) {
      await interaction.reply({ content: 'No temporary chat is active.', ephemeral: true });
      return;
    }

    const { deleted, duration } = await stopSession(interaction.guild, existing);
    await interaction.reply({
      content: `Temporary chat ended. Deleted ${deleted} tracked message(s) after ${duration}s.`,
      ephemeral: true
    });
    return;
  }

  if (existing) {
    await interaction.reply({
      content: `Temporary chat is already active in <#${existing.channelId}>.`,
      ephemeral: true
    });
    return;
  }

  const reply = await interaction.reply({
    content: `Temporary chat started in <#${interaction.channelId}>. All messages here will be deleted when it is stopped.`,
    fetchReply: true
  });

  await startSession({
    guildId: interaction.guildId,
    channelId: interaction.channelId,
    startedBy: interaction.user.id,
    messageIds: [reply.id]
  });
}

module.exports = { data, execute };
