/** `/vcmoveall` — move every member of one voice channel into another. */
const { PermissionFlagsBits } = require('discord.js');
const { data } = require('./data');
const { hasPermission } = require('../../utils/permissions');

/**
 * Resolve every member currently sitting in `channel`.
 *
 * Voice states come from the non-privileged GUILD_VOICE_STATES intent and are
 * always accurate, while `channel.members` is derived from the member cache,
 * which can be empty or stale. Voice states only carry IDs, so any member that
 * is not cached yet is fetched in a single request.
 */
async function membersInChannel(guild, channel) {
  const ids = [...guild.voiceStates.cache.values()]
    .filter((state) => state.channelId === channel.id)
    .map((state) => state.id);

  if (!ids.length) return [];

  const cached = ids.map((id) => guild.members.cache.get(id)).filter(Boolean);
  if (cached.length === ids.length) return cached;

  const fetched = await guild.members.fetch({ user: ids }).catch(() => null);
  return ids.map((id) => fetched?.get(id) ?? guild.members.cache.get(id)).filter(Boolean);
}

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
  const missing = [source, destination].filter(
    (channel) => !channel.permissionsFor(me)?.has(PermissionFlagsBits.MoveMembers)
  );
  if (missing.length) {
    await interaction.reply({
      content: `I need Move Members permission in ${missing.join(' and ')}.`,
      ephemeral: true
    });
    return;
  }

  const members = await membersInChannel(interaction.guild, source);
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

module.exports = { data, execute, membersInChannel };
