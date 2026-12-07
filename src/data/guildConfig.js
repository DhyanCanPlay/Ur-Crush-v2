/**
 * Guild setting reads and writes.
 *
 * Every read fills missing keys with defaults, so an old database keeps working
 * after a new setting is added to the schema.
 */
const { getGuildConfig, saveGuildConfig } = require('./database');
const { defaults } = require('./settings');

async function getGuildSettings(guildId) {
  const config = await getGuildConfig(guildId);
  return { ...defaults(), ...(config?.settings || {}) };
}

async function updateGuildSetting(guildId, key, value) {
  const current = (await getGuildConfig(guildId))?.settings || {};
  await saveGuildConfig(guildId, { ...current, [key]: value });
}

async function resetGuildSettings(guildId) {
  const reset = defaults();
  await saveGuildConfig(guildId, reset);
  return reset;
}

module.exports = { getGuildSettings, updateGuildSetting, resetGuildSettings };
