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
  updateTempVoicePanelMessage,
  deleteTempVoiceChannel
} = require('./database');

/** channelId -> TempVcRecord | null */
const cache = new Map();
let hydrated = false;
let hydrating = null;
let activeHydrationMutations = null;
let writeSeq = 0;

function clone(record) {
  return record ? structuredClone(record) : null;
}

function normalizeRecord(record) {
  return {
    ...clone(record),
    panelMessageId: record.panelMessageId ?? null,
    locked: Boolean(record.locked),
    hidden: Boolean(record.hidden),
    voiceStatus: record.voiceStatus ? String(record.voiceStatus) : null,
    createdAt: record.createdAt ? new Date(record.createdAt) : new Date()
  };
}

/**
 * Loads all temp voice channel rows from Postgres into the in-memory cache.
 * Concurrent calls share the same in-flight query without clobbering concurrent writes.
 */
async function hydrateTempVcs() {
  if (hydrating) return hydrating;
  const mutatedDuringHydration = new Set();
  activeHydrationMutations = mutatedDuringHydration;
  hydrating = (async () => {
    try {
      const rows = await listTempVoiceChannels();
      for (const row of rows) {
        if (!mutatedDuringHydration.has(row.channelId)) {
          cache.set(row.channelId, clone(row));
        }
      }
      for (const [key, value] of cache.entries()) {
        if (value === null && !mutatedDuringHydration.has(key)) {
          cache.delete(key);
        }
      }
      hydrated = true;
      return rows
        .map((row) => cache.get(row.channelId))
        .filter(Boolean)
        .map(clone);
    } finally {
      activeHydrationMutations = null;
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
  if (hydrating) {
    await hydrating;
  }
  if (cache.has(channelId)) {
    return clone(cache.get(channelId));
  }
  if (hydrated) {
    return null;
  }
  const seenSeq = writeSeq;
  const row = await getTempVoiceChannel(channelId);
  if (!hydrated && !hydrating && writeSeq === seenSeq && !cache.has(channelId)) {
    cache.set(channelId, clone(row));
  }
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
  const next = normalizeRecord(record);
  await saveTempVoiceChannel(clone(next));
  writeSeq += 1;
  if (activeHydrationMutations) {
    activeHydrationMutations.add(next.channelId);
  }
  cache.set(next.channelId, clone(next));
  return clone(next);
}

/**
 * Updates `panelMessageId` for an existing temp voice channel in Postgres
 * without resurrecting deleted rows, and updates the cache entry if present.
 */
async function updateTempVcPanelMessage(channelId, panelMessageId) {
  const nextPanelMessageId = panelMessageId ?? null;
  const updated =
    typeof updateTempVoicePanelMessage === 'function'
      ? await updateTempVoicePanelMessage(channelId, nextPanelMessageId)
      : Boolean(cache.get(channelId)) &&
        (await saveTempVoiceChannel({
          ...clone(cache.get(channelId)),
          panelMessageId: nextPanelMessageId
        }),
        true);

  if (hydrating) {
    await hydrating;
  }

  writeSeq += 1;
  if (!updated) {
    cache.delete(channelId);
    return null;
  }

  const existing = cache.get(channelId);
  if (!existing) {
    return null;
  }

  const next = { ...clone(existing), panelMessageId: nextPanelMessageId };
  cache.set(channelId, clone(next));
  return clone(next);
}

/**
 * Deletes a temp voice channel record from Postgres and evicts it from cache.
 */
async function removeTempVc(channelId) {
  await deleteTempVoiceChannel(channelId);
  writeSeq += 1;
  if (activeHydrationMutations) {
    activeHydrationMutations.add(channelId);
  }
  cache.delete(channelId);
}

/**
 * Resets the in-memory cache and hydration state (primarily for tests).
 */
function clearTempVcCache() {
  cache.clear();
  hydrated = false;
  hydrating = null;
  activeHydrationMutations = null;
  writeSeq += 1;
}

module.exports = {
  hydrateTempVcs,
  getTempVc,
  findOwnerTempVc,
  listGuildTempVcs,
  saveTempVc,
  updateTempVcPanelMessage,
  removeTempVc,
  clearTempVcCache
};
