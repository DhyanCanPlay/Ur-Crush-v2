/**
 * Temp-chat sessions: one per guild. A session remembers its channel and every
 * message ID posted while it was running.
 */
const { getTempChannel, saveTempChannel, deleteTempChannel } = require('./database');

async function findSession(guildId, channelId = null) {
  const session = await getTempChannel(guildId);
  if (!session) return null;
  if (channelId && session.channelId !== channelId) return null;
  return session;
}

async function saveSession(session) {
  await saveTempChannel(session);
  return session;
}

async function deleteSession(guildId) {
  await deleteTempChannel(guildId);
}

module.exports = { findSession, saveSession, deleteSession };
