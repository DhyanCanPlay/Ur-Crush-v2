/**
 * Temp VC activity logger.
 *
 * Posts compact, color-coded embeds to the guild's configured
 * `tempVcLogChannelId`. Failures (missing channel, missing permissions, etc.)
 * are logged as warnings and never throw back into voice or panel handlers.
 */
const { EmbedBuilder } = require('discord.js');
const { getGuildSettings } = require('../../data/guildConfig');
const E = require('../../emoji');

const COLORS = {
  created: 0x57f287,
  deleted: 0xed4245,
  renamed: 0x5865f2,
  limit: 0x5865f2,
  locked: 0xfee75c,
  unlocked: 0x57f287,
  permit: 0x57f287,
  reject: 0xed4245
};

/** Formats an elapsed duration in milliseconds as `Xh Ym Zs`, `Ym Zs`, or `Zs`. */
function formatElapsed(ms) {
  const totalSeconds = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}h ${minutes}m ${seconds}s`;
  }
  if (minutes > 0) {
    return `${minutes}m ${seconds}s`;
  }
  return `${seconds}s`;
}

function channelLabel(event) {
  if (event.channelName && event.channelId) {
    return `${event.channelName} (<#${event.channelId}>)`;
  }
  if (event.channelId) return `<#${event.channelId}>`;
  return event.channelName || 'Unknown channel';
}

function buildLogEmbed(event) {
  const embed = new EmbedBuilder().setTimestamp();

  if (event.type === 'created') {
    return embed
      .setColor(COLORS.created)
      .setTitle(`${E.add} Temp VC Created`)
      .addFields(
        { name: 'Channel', value: channelLabel(event), inline: true },
        { name: 'Owner', value: `<@${event.ownerId}>`, inline: true }
      );
  }

  if (event.type === 'deleted') {
    const durationMs = event.createdAt
      ? Date.now() - new Date(event.createdAt).getTime()
      : event.durationMs ?? 0;
    const fields = [
      { name: 'Channel', value: event.channelName || event.channelId || 'Unknown', inline: true },
      { name: 'Owner', value: `<@${event.ownerId}>`, inline: true },
      { name: 'Duration', value: formatElapsed(durationMs), inline: true }
    ];
    if (event.reason) {
      fields.push({ name: 'Reason', value: event.reason, inline: false });
    }
    return embed
      .setColor(COLORS.deleted)
      .setTitle(`${E.trash} Temp VC Deleted`)
      .addFields(fields);
  }

  if (event.type === 'renamed') {
    return embed
      .setColor(COLORS.renamed)
      .setTitle(`${E.settings} Temp VC Renamed`)
      .addFields(
        { name: 'Channel', value: `<#${event.channelId}>`, inline: true },
        { name: 'By', value: `<@${event.actorId}>`, inline: true },
        {
          name: 'Change',
          value: `**${event.oldName || 'Unknown'}** → **${event.newName}**`,
          inline: false
        }
      );
  }

  if (event.type === 'limit') {
    return embed
      .setColor(COLORS.limit)
      .setTitle(`${E.settings} Temp VC User Limit Updated`)
      .addFields(
        { name: 'Channel', value: channelLabel(event), inline: true },
        { name: 'By', value: `<@${event.actorId}>`, inline: true },
        {
          name: 'New Limit',
          value: event.limit ? String(event.limit) : 'Unlimited',
          inline: true
        }
      );
  }

  if (event.type === 'lock') {
    const locked = Boolean(event.locked);
    return embed
      .setColor(locked ? COLORS.locked : COLORS.unlocked)
      .setTitle(`${locked ? E.shield : E.online} Temp VC ${locked ? 'Locked' : 'Unlocked'}`)
      .addFields(
        { name: 'Channel', value: channelLabel(event), inline: true },
        { name: 'By', value: `<@${event.actorId}>`, inline: true }
      );
  }

  if (event.type === 'permit') {
    return embed
      .setColor(COLORS.permit)
      .setTitle(`${E.check} Temp VC User Permitted`)
      .addFields(
        { name: 'Channel', value: channelLabel(event), inline: true },
        { name: 'By', value: `<@${event.actorId}>`, inline: true },
        { name: 'Permitted', value: (event.targets || []).join(', ') || 'None', inline: false }
      );
  }

  if (event.type === 'reject') {
    const fields = [
      { name: 'Channel', value: channelLabel(event), inline: true },
      { name: 'By', value: `<@${event.actorId}>`, inline: true }
    ];
    if (event.targets?.length) {
      fields.push({ name: 'Rejected', value: event.targets.join(', '), inline: false });
    }
    if (event.disconnectFailed?.length) {
      fields.push({
        name: 'Denied (disconnect failed)',
        value: event.disconnectFailed.join(', '),
        inline: false
      });
    }
    return embed
      .setColor(COLORS.reject)
      .setTitle(`${E.gavel} Temp VC User Rejected`)
      .addFields(fields);
  }

  return embed
    .setColor(0x5865f2)
    .setTitle(`${E.info} Temp VC Event`)
    .setDescription(channelLabel(event));
}

async function resolveLogChannel(guild, channelId) {
  if (!guild?.channels) return null;
  const cached = guild.channels.cache?.get?.(channelId);
  if (cached) return cached;
  if (typeof guild.channels.fetch === 'function') {
    return guild.channels.fetch(channelId).catch(() => null);
  }
  return null;
}

/**
 * Posts a Temp VC log embed to the guild's configured `tempVcLogChannelId`.
 * Returns `true` if sent, `false` if skipped or failed. Never throws.
 */
async function logTempVcEvent(guild, event) {
  if (!guild?.id || !event?.type) return false;

  try {
    const settings = await getGuildSettings(guild.id);
    const logChannelId = settings?.tempVcLogChannelId;
    if (!logChannelId) return false;

    const channel = await resolveLogChannel(guild, logChannelId);
    if (!channel || typeof channel.send !== 'function') return false;
    if (typeof channel.isTextBased === 'function' && !channel.isTextBased()) return false;

    await channel.send({ embeds: [buildLogEmbed(event)] });
    return true;
  } catch (error) {
    console.warn('[TempVC] Failed to send log event:', error?.message || error);
    return false;
  }
}

module.exports = {
  buildLogEmbed,
  formatElapsed,
  logTempVcEvent
};
