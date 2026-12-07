const test = require('node:test');
const assert = require('node:assert');

// Replace the database module before anything imports it, so these tests never
// open a real connection or touch Supabase.
const databasePath = require.resolve('./database');
const stored = new Map();
const counts = { reads: 0, writes: 0 };

require.cache[databasePath] = {
  id: databasePath,
  filename: databasePath,
  loaded: true,
  exports: {
    getGuildConfig: async (guildId) => {
      counts.reads += 1;
      const settings = stored.get(guildId);
      return settings ? { guildId, settings: structuredClone(settings) } : null;
    },
    saveGuildConfig: async (guildId, settings) => {
      counts.writes += 1;
      stored.set(guildId, structuredClone(settings));
    },
    getTempChannel: async () => null,
    saveTempChannel: async () => {},
    deleteTempChannel: async () => {}
  }
};

const { getGuildSettings, updateGuildSetting } = require('./guildConfig');
const { findSession, saveSession, deleteSession } = require('./tempChannel');

test('repeated setting reads hit the database once', async () => {
  counts.reads = 0;
  await getGuildSettings('guild-a');
  await getGuildSettings('guild-a');
  await getGuildSettings('guild-a');

  assert.equal(counts.reads, 1);
});

test('an update writes once and is visible without another read', async () => {
  await getGuildSettings('guild-b');
  counts.reads = 0;
  counts.writes = 0;

  await updateGuildSetting('guild-b', 'antiLinksEnabled', false);
  const settings = await getGuildSettings('guild-b');

  assert.equal(counts.writes, 1);
  assert.equal(counts.reads, 0);
  assert.equal(settings.antiLinksEnabled, false);
});

test('mutating a returned object does not corrupt the cache', async () => {
  const first = await getGuildSettings('guild-c');
  first.antiLinksExcludedChannels.push('123');

  const second = await getGuildSettings('guild-c');
  assert.deepEqual(second.antiLinksExcludedChannels, []);
});

test('a saved temp-chat session is found without touching the database', async () => {
  await saveSession({
    guildId: 'guild-d',
    channelId: 'channel-1',
    startedBy: 'user-1',
    messageIds: ['1'],
    stats: { total: 1 },
    startedAt: new Date()
  });

  const session = await findSession('guild-d', 'channel-1');
  assert.equal(session.messageIds[0], '1');

  await deleteSession('guild-d');
  assert.equal(await findSession('guild-d', 'channel-1'), null);
});
