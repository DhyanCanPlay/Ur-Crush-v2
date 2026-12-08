/**
 * Postgres (Supabase) storage for guild settings, temp-chat sessions, and
 * temporary voice channels.
 *
 * `SUPABASE_POOLER_URL` is used when present (Supabase's IPv4 session pooler);
 * otherwise `SUPABASEURL` is used. Only this file talks SQL; the rest of the
 * app uses the helpers in guildConfig.js, tempChannel.js, and tempVoice.js.
 */
require('dotenv').config();
const { Pool } = require('pg');

const connectionString = process.env.SUPABASE_POOLER_URL || process.env.SUPABASEURL;
if (!connectionString) {
  throw new Error('Missing required environment variable: SUPABASEURL');
}

function isLocalHost(host) {
  return /^(localhost|127\.0\.0\.1|\[::1\])$/.test(host);
}

let host = 'unknown';
try {
  host = new URL(connectionString).hostname;
} catch {
  // Let `pg` report a malformed connection string when it connects.
}

const pool = new Pool({
  connectionString,
  ssl: isLocalHost(host) ? undefined : { rejectUnauthorized: false },
  max: 5,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 15_000
});

pool.on('error', (error) => {
  console.error('[Database] Idle client error:', error.message);
});

function parseJson(value, fallback) {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

async function connectDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS guild_configs (
      guild_id TEXT PRIMARY KEY,
      settings_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at BIGINT NOT NULL
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS temp_channels (
      guild_id TEXT PRIMARY KEY,
      channel_id TEXT NOT NULL,
      started_by TEXT NOT NULL,
      message_ids_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      stats_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      started_at BIGINT NOT NULL
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS temp_voice_channels (
      channel_id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      panel_message_id TEXT,
      locked BOOLEAN NOT NULL DEFAULT FALSE,
      hidden BOOLEAN NOT NULL DEFAULT FALSE,
      voice_status TEXT,
      created_at BIGINT NOT NULL
    )
  `);

  await pool.query(`
    ALTER TABLE temp_voice_channels
      ADD COLUMN IF NOT EXISTS hidden BOOLEAN NOT NULL DEFAULT FALSE
  `);

  await pool.query(`
    ALTER TABLE temp_voice_channels
      ADD COLUMN IF NOT EXISTS voice_status TEXT
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_temp_voice_channels_guild ON temp_voice_channels (guild_id)
  `);

  const { rows } = await pool.query('SELECT current_database() AS database');
  console.log(`Connected to Supabase Postgres: ${host}/${rows[0].database}`);
}

async function getGuildConfig(guildId) {
  const { rows } = await pool.query(
    'SELECT guild_id, settings_json FROM guild_configs WHERE guild_id = $1',
    [guildId]
  );
  if (!rows.length) return null;
  return { guildId: rows[0].guild_id, settings: parseJson(rows[0].settings_json, {}) };
}

async function saveGuildConfig(guildId, settings) {
  await pool.query(
    `
      INSERT INTO guild_configs (guild_id, settings_json, updated_at)
      VALUES ($1, $2, $3)
      ON CONFLICT (guild_id) DO UPDATE SET
        settings_json = EXCLUDED.settings_json,
        updated_at = EXCLUDED.updated_at
    `,
    [guildId, JSON.stringify(settings), Date.now()]
  );
}

async function getTempChannel(guildId) {
  const { rows } = await pool.query('SELECT * FROM temp_channels WHERE guild_id = $1', [guildId]);
  if (!rows.length) return null;
  const row = rows[0];
  return {
    guildId: row.guild_id,
    channelId: row.channel_id,
    startedBy: row.started_by,
    messageIds: parseJson(row.message_ids_json, []),
    stats: parseJson(row.stats_json, {}),
    startedAt: new Date(Number(row.started_at))
  };
}

async function saveTempChannel(session) {
  await pool.query(
    `
      INSERT INTO temp_channels
        (guild_id, channel_id, started_by, message_ids_json, stats_json, started_at)
      VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT (guild_id) DO UPDATE SET
        channel_id = EXCLUDED.channel_id,
        started_by = EXCLUDED.started_by,
        message_ids_json = EXCLUDED.message_ids_json,
        stats_json = EXCLUDED.stats_json,
        started_at = EXCLUDED.started_at
    `,
    [
      session.guildId,
      session.channelId,
      session.startedBy,
      JSON.stringify(session.messageIds || []),
      JSON.stringify(session.stats || {}),
      new Date(session.startedAt).getTime()
    ]
  );
}

async function deleteTempChannel(guildId) {
  await pool.query('DELETE FROM temp_channels WHERE guild_id = $1', [guildId]);
}

function mapTempVoiceRow(row) {
  return {
    channelId: row.channel_id,
    guildId: row.guild_id,
    ownerId: row.owner_id,
    panelMessageId: row.panel_message_id ?? null,
    locked: Boolean(row.locked),
    hidden: Boolean(row.hidden),
    voiceStatus: row.voice_status ?? null,
    createdAt: new Date(Number(row.created_at))
  };
}

async function getTempVoiceChannel(channelId) {
  const { rows } = await pool.query('SELECT * FROM temp_voice_channels WHERE channel_id = $1', [channelId]);
  if (!rows.length) return null;
  return mapTempVoiceRow(rows[0]);
}

async function listTempVoiceChannels() {
  const { rows } = await pool.query('SELECT * FROM temp_voice_channels ORDER BY created_at ASC');
  return rows.map(mapTempVoiceRow);
}

async function saveTempVoiceChannel(record) {
  await pool.query(
    `
      INSERT INTO temp_voice_channels
        (channel_id, guild_id, owner_id, panel_message_id, locked, hidden, voice_status, created_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      ON CONFLICT (channel_id) DO UPDATE SET
        guild_id = EXCLUDED.guild_id,
        owner_id = EXCLUDED.owner_id,
        panel_message_id = EXCLUDED.panel_message_id,
        locked = EXCLUDED.locked,
        hidden = EXCLUDED.hidden,
        voice_status = EXCLUDED.voice_status,
        created_at = EXCLUDED.created_at
    `,
    [
      record.channelId,
      record.guildId,
      record.ownerId,
      record.panelMessageId ?? null,
      Boolean(record.locked),
      Boolean(record.hidden),
      record.voiceStatus ?? null,
      new Date(record.createdAt || Date.now()).getTime()
    ]
  );
}

async function updateTempVoicePanelMessage(channelId, panelMessageId) {
  const { rowCount } = await pool.query(
    'UPDATE temp_voice_channels SET panel_message_id = $2 WHERE channel_id = $1',
    [channelId, panelMessageId ?? null]
  );
  return rowCount > 0;
}

async function deleteTempVoiceChannel(channelId) {
  await pool.query('DELETE FROM temp_voice_channels WHERE channel_id = $1', [channelId]);
}

async function closeDatabase() {
  await pool.end();
}

module.exports = {
  pool,
  connectDatabase,
  closeDatabase,
  getGuildConfig,
  saveGuildConfig,
  getTempChannel,
  saveTempChannel,
  deleteTempChannel,
  getTempVoiceChannel,
  listTempVoiceChannels,
  saveTempVoiceChannel,
  updateTempVoicePanelMessage,
  deleteTempVoiceChannel
};
