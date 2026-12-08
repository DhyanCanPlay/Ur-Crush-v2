/**
 * Write-through in-memory cache for temporary voice channels.
 *
 * All reads return defensive structured clones so callers cannot mutate cached
 * entries. Writes persist to Postgres before updating the cache, and guild-wide
 * queries hydrate the full table once on demand.
 */
const {
  getTempVoiceChannel,
  listTempVoiceChannels,
  saveTempVoiceChannel,
  deleteTempVoiceChannel
} = require('./database');

/** channelId -> TempVcRecord | null */
const cache = new Map();
let hydrated = false;
let hydrating = null;

function clone(record) {
  return record ? structuredClone(record) : null;
}

/**
 * Loads all temp voice channel rows from Postgres into the in-memory cache.
 * Concurrent calls share the same in-flight query.
 */
async function hydrateTempVcs() {
  if (hydrating) return hydrating;
  hydrating = (async () => {
    try {
      const rows = await listTempVoiceChannels();
      cache.clear();
      for (const row of rows) {
        cache.set(row.channelId, clone(row));
      }
      hydrated = true;
      return rows.map(clone);
    } finally {
      hydrating = null;
    }
  })();
  return hydrating;
}

async function ensureHydrated() {
  if (!hydrated) {
    await hydrateTempVcs();
  }
}

/**
 * Fetches a temp voice channel record by channel ID, using the cache when
 * populated and falling back to Postgres before hydration.
 */
async function getTempVc(channelId) {
  if (cache.has(channelId)) {
    return clone(cache.get(channelId));
  }
  if (hydrated) {
    return null;
  }
  const row = await getTempVoiceChannel(channelId);
  cache.set(channelId, clone(row));
  return clone(row);
}

/**
 * Finds the active temp voice channel owned by a user within a guild.
 */
async function findOwnerTempVc(guildId, ownerId) {
  await ensureHydrated();
  for (const entry of cache.values()) {
    if (entry && entry.guildId === guildId && entry.ownerId === ownerId) {
      return clone(entry);
    }
  }
  return null;
}

/**
 * Lists all active temp voice channels for a guild.
 */
async function listGuildTempVcs(guildId) {
  await ensureHydrated();
  const records = [];
  for (const entry of cache.values()) {
    if (entry && entry.guildId === guildId) {
      records.push(clone(entry));
    }
  }
  return records;
}

/**
 * Persists a temp voice channel record to Postgres, then updates the cache.
 */
async function saveTempVc(record) {
  const next = clone(record);
  await saveTempVoiceChannel(next);
  cache.set(next.channelId, clone(next));
  return clone(next);
}

/**
 * Deletes a temp voice channel record from Postgres and evicts it from cache.
 */
async function removeTempVc(channelId) {
  await deleteTempVoiceChannel(channelId);
  cache.delete(channelId);
}

/**
 * Resets the in-memory cache and hydration state (primarily for tests).
 */
function clearTempVcCache() {
  cache.clear();
  hydrated = false;
  hydrating = null;
}

module.exports = {
  hydrateTempVcs,
  getTempVc,
  findOwnerTempVc,
  listGuildTempVcs,
  saveTempVc,
  removeTempVc,
  clearTempVcCache
};
