/** `/vcmoveall` — move every member of one voice channel into another. */
const { PermissionFlagsBits } = require('discord.js');
const { data } = require('./data');
const { hasPermission } = require('../../utils/permissions');

async function execute(interaction) {
  if (!interaction.inGuild()) {
    await interaction.reply({ content: 'This command can only be used in a server.', ephemeral: true });
    return;
  }

  if (!hasPermission(interaction, PermissionFlagsBits.MoveMembers)) {
    await interaction.reply({ content: 'You need Move Members permission.', ephemeral: true });
    return;
  }

  const destination = interaction.options.getChannel('to', true);
  const source = interaction.options.getChannel('from', true);

  if (source.id === destination.id) {
    await interaction.reply({
      content: 'The `from` and `to` channels are the same.',
      ephemeral: true
    });
    return;
  }

  const me = interaction.guild.members.me;
  if (!destination.permissionsFor(me)?.has(PermissionFlagsBits.MoveMembers)) {
    await interaction.reply({
      content: `I need Move Members permission in ${destination}.`,
      ephemeral: true
    });
    return;
  }

  const members = [...source.members.values()];
  if (!members.length) {
    await interaction.reply({ content: `${source} is empty.`, ephemeral: true });
    return;
  }

  const results = await Promise.allSettled(
    members.map((member) =>
      member.voice.setChannel(destination, `Moved by ${interaction.user.tag} with /vcmoveall`)
    )
  );

  const moved = results.filter((result) => result.status === 'fulfilled').length;
  const failed = results.length - moved;
  const lines = [`Moved **${moved}** member(s) from ${source} to ${destination}.`];
  if (failed) lines.push(`${failed} member(s) could not be moved.`);

  await interaction.reply({ content: lines.join('\n'), ephemeral: true });
}

module.exports = { data, execute };
