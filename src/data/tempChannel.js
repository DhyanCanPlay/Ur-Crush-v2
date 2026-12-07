/**
 * Temp-chat sessions: one per guild. A session remembers its channel and every
 * message ID posted while it was running.
 */
const { getTempChannel, saveTempChannel, deleteTempChannel } = require('./sqlite');

function findSession(guildId, channelId = null) {
  const session = getTempChannel(guildId);
  if (!session) return null;
  if (channelId && session.channelId !== channelId) return null;
  return session;
}

function saveSession(session) {
  saveTempChannel(session);
  return session;
}

function deleteSession(guildId) {
  deleteTempChannel(guildId);
}

module.exports = { findSession, saveSession, deleteSession };
