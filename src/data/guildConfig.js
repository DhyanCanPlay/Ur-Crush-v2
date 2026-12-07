/**
 * Guild setting reads and writes.
 *
 * Every read fills missing keys with defaults, so an old database keeps working
 * after a new setting is added to the schema.
 *
 * Settings are cached in memory because Supabase lives in another region: one
 * round trip per panel click or chat message adds hundreds of milliseconds and
 * queues interactions behind message traffic. Writes go to the database first
 * and then update the cache, so a failed write never leaves stale data behind.
 */
const { getGuildConfig, saveGuildConfig } = require('./database');
const { defaults } = require('./settings');

const CACHE_TTL_MS = 30_000;

/** guildId -> { settings, expires } */
const cache = new Map();

function clone(settings) {
  return structuredClone(settings);
}

function readCache(guildId) {
  const entry = cache.get(guildId);
  if (!entry) return null;
  if (entry.expires <= Date.now()) {
    cache.delete(guildId);
    return null;
  }
  return entry.settings;
}

function writeCache(guildId, settings) {
  cache.set(guildId, { settings: clone(settings), expires: Date.now() + CACHE_TTL_MS });
}

async function loadSettings(guildId) {
  const config = await getGuildConfig(guildId);
  return { ...defaults(), ...(config?.settings || {}) };
}

async function getGuildSettings(guildId) {
  const cached = readCache(guildId);
  if (cached) return clone(cached);

  const settings = await loadSettings(guildId);
  writeCache(guildId, settings);
  return clone(settings);
}

async function updateGuildSetting(guildId, key, value) {
  const base = readCache(guildId) || (await loadSettings(guildId));
  const next = { ...clone(base), [key]: value };

  await saveGuildConfig(guildId, next);
  writeCache(guildId, next);
}

async function resetGuildSettings(guildId) {
  const reset = defaults();
  await saveGuildConfig(guildId, reset);
  writeCache(guildId, reset);
  return clone(reset);
}

module.exports = { getGuildSettings, updateGuildSetting, resetGuildSettings };
