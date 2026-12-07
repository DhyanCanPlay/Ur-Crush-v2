/**
 * Temp-chat sessions: one per guild. A session remembers its channel and every
 * message ID posted while it was running.
 *
 * Lookups are cached per guild so message tracking does not cost a database
 * round trip for every chat message. Sessions are returned as copies; callers
 * mutate freely and saveSession() is what refreshes the cache.
 */
const { getTempChannel, saveTempChannel, deleteTempChannel } = require('./database');

/** guildId -> session | null */
const cache = new Map();

function clone(session) {
  return session ? structuredClone(session) : null;
}

async function findSession(guildId, channelId = null) {
  let session;
  if (cache.has(guildId)) {
    session = cache.get(guildId);
  } else {
    session = await getTempChannel(guildId);
    cache.set(guildId, session);
  }

  if (!session) return null;
  if (channelId && session.channelId !== channelId) return null;
  return clone(session);
}

async function saveSession(session) {
  await saveTempChannel(session);
  cache.set(session.guildId, clone(session));
  return session;
}

async function deleteSession(guildId) {
  await deleteTempChannel(guildId);
  cache.set(guildId, null);
}

module.exports = { findSession, saveSession, deleteSession };
