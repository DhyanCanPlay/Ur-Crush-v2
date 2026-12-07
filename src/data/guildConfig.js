/**
 * Guild setting reads and writes.
 *
 * Every read fills missing keys with defaults, so an old database keeps working
 * after a new setting is added to the schema.
 */
const { getGuildConfig, saveGuildConfig } = require('./sqlite');
const { defaults } = require('./settings');

async function getGuildSettings(guildId) {
  const config = getGuildConfig(guildId);
  return { ...defaults(), ...(config?.settings || {}) };
}

async function updateGuildSetting(guildId, key, value) {
  const current = getGuildConfig(guildId)?.settings || {};
  saveGuildConfig(guildId, { ...current, [key]: value });
}

async function resetGuildSettings(guildId) {
  const reset = defaults();
  saveGuildConfig(guildId, reset);
  return reset;
}

module.exports = { getGuildSettings, updateGuildSetting, resetGuildSettings };
