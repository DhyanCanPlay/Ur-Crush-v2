/**
 * Temp-chat sessions: track every message, then delete them all on stop.
 */
const { findSession, saveSession, deleteSession } = require('../data/tempChannel');

async function trackMessage(message) {
  const session = await findSession(message.guild.id, message.channelId);
  if (!session) return false;

  const hasImage = message.attachments.some((attachment) =>
    (attachment.contentType || '').startsWith('image/')
  );
  const stats = session.stats;

  session.messageIds.push(message.id);
  stats.total = (stats.total || 0) + 1;
  if (message.content) stats.text = (stats.text || 0) + 1;
  if (hasImage) stats.images = (stats.images || 0) + 1;
  if (message.stickers.size) stats.stickers = (stats.stickers || 0) + 1;
  if (message.attachments.size) stats.attachments = (stats.attachments || 0) + 1;

  await saveSession(session);
  return true;
}

async function startSession({ guildId, channelId, startedBy, messageIds }) {
  return saveSession({
    guildId,
    channelId,
    startedBy,
    messageIds,
    stats: {},
    startedAt: new Date()
  });
}

async function stopSession(guild, session) {
  let deleted = 0;
  const channel = guild.channels.cache.get(session.channelId);

  if (channel?.isTextBased()) {
    for (const messageId of session.messageIds) {
      const message = await channel.messages.fetch(messageId).catch(() => null);
      if (!message) continue;
      await message.delete().then(() => { deleted += 1; }).catch(() => {});
    }
  }

  await deleteSession(session.guildId);
  return {
    deleted,
    duration: Math.floor((Date.now() - new Date(session.startedAt).getTime()) / 1000)
  };
}

module.exports = { trackMessage, startSession, stopSession };
