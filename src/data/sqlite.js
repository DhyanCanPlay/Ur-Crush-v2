/**
 * SQLite storage for guild settings and temp-chat sessions.
 *
 * The database file lives at the project root (json.sqlite) so it survives
 * restarts. Only this file talks SQL; the rest of the app uses the helpers in
 * guildConfig.js and tempChannel.js.
 */
const path = require('path');
const Database = require('better-sqlite3');

const database = new Database(path.join(__dirname, '..', '..', 'json.sqlite'));

database.pragma('journal_mode = WAL');
database.exec(`
  CREATE TABLE IF NOT EXISTS guild_configs (
    guild_id TEXT PRIMARY KEY,
    settings_json TEXT NOT NULL DEFAULT '{}',
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS temp_channels (
    guild_id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL,
    started_by TEXT NOT NULL,
    message_ids_json TEXT NOT NULL DEFAULT '[]',
    stats_json TEXT NOT NULL DEFAULT '{}',
    started_at INTEGER NOT NULL
  );
`);

function parseJson(value, fallback) {
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function getGuildConfig(guildId) {
  const row = database
    .prepare('SELECT guild_id, settings_json FROM guild_configs WHERE guild_id = ?')
    .get(guildId);
  if (!row) return null;
  return { guildId: row.guild_id, settings: parseJson(row.settings_json, {}) };
}

function saveGuildConfig(guildId, settings) {
  database
    .prepare(`
      INSERT INTO guild_configs (guild_id, settings_json, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(guild_id) DO UPDATE SET
        settings_json = excluded.settings_json,
        updated_at = excluded.updated_at
    `)
    .run(guildId, JSON.stringify(settings), Date.now());
}

function getTempChannel(guildId) {
  const row = database
    .prepare('SELECT * FROM temp_channels WHERE guild_id = ?')
    .get(guildId);
  if (!row) return null;
  return {
    guildId: row.guild_id,
    channelId: row.channel_id,
    startedBy: row.started_by,
    messageIds: parseJson(row.message_ids_json, []),
    stats: parseJson(row.stats_json, {}),
    startedAt: new Date(row.started_at)
  };
}

function saveTempChannel(session) {
  database
    .prepare(`
      INSERT INTO temp_channels
        (guild_id, channel_id, started_by, message_ids_json, stats_json, started_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(guild_id) DO UPDATE SET
        channel_id = excluded.channel_id,
        started_by = excluded.started_by,
        message_ids_json = excluded.message_ids_json,
        stats_json = excluded.stats_json,
        started_at = excluded.started_at
    `)
    .run(
      session.guildId,
      session.channelId,
      session.startedBy,
      JSON.stringify(session.messageIds || []),
      JSON.stringify(session.stats || {}),
      new Date(session.startedAt).getTime()
    );
}

function deleteTempChannel(guildId) {
  database.prepare('DELETE FROM temp_channels WHERE guild_id = ?').run(guildId);
}

async function connectDatabase() {
  console.log('Connected to local SQLite database: json.sqlite');
}

module.exports = {
  database,
  connectDatabase,
  getGuildConfig,
  saveGuildConfig,
  getTempChannel,
  saveTempChannel,
  deleteTempChannel
};
