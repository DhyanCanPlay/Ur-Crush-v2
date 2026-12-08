const test = require('node:test');
const assert = require('node:assert/strict');

// Replace the database module before anything imports it, so these tests never
// open a real connection or touch Postgres.
const databasePath = require.resolve('./database');
const stored = new Map();
const counts = { get: 0, list: 0, save: 0, updatePanel: 0, delete: 0 };
let nextSaveError = null;
let listGate = null;

require.cache[databasePath] = {
  id: databasePath,
  filename: databasePath,
  loaded: true,
  exports: {
    getTempVoiceChannel: async (channelId) => {
      counts.get += 1;
      const row = stored.get(channelId);
      return row ? structuredClone(row) : null;
    },
    listTempVoiceChannels: async () => {
      counts.list += 1;
      const snapshot = [...stored.values()].map((row) => structuredClone(row));
      if (listGate) {
        const gate = listGate;
        listGate = null;
        await gate;
      }
      return snapshot;
    },
    saveTempVoiceChannel: async (record) => {
      counts.save += 1;
      if (nextSaveError) {
        const err = nextSaveError;
        nextSaveError = null;
        throw err;
      }
      stored.set(record.channelId, structuredClone(record));
    },
    updateTempVoicePanelMessage: async (channelId, panelMessageId) => {
      counts.updatePanel += 1;
      const row = stored.get(channelId);
      if (!row) return false;
      row.panelMessageId = panelMessageId ?? null;
      return true;
    },
    deleteTempVoiceChannel: async (channelId) => {
      counts.delete += 1;
      stored.delete(channelId);
    }
  }
};

const {
  hydrateTempVcs,
  getTempVc,
  findOwnerTempVc,
  listGuildTempVcs,
  saveTempVc,
  updateTempVcPanelMessage,
  removeTempVc,
  clearTempVcCache
} = require('./tempVoice');

function makeRecord(overrides = {}) {
  return {
    channelId: 'vc-1',
    guildId: 'guild-1',
    ownerId: 'user-1',
    panelMessageId: 'msg-1',
    locked: false,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides
  };
}

test.beforeEach(() => {
  stored.clear();
  counts.get = 0;
  counts.list = 0;
  counts.save = 0;
  counts.updatePanel = 0;
  counts.delete = 0;
  nextSaveError = null;
  listGate = null;
  clearTempVcCache();
});

test('hydrateTempVcs loads all rows once and serves reads from cache with 0 extra DB reads', async () => {
  const vc1 = makeRecord({ channelId: 'vc-1', guildId: 'guild-1', ownerId: 'user-1' });
  const vc2 = makeRecord({ channelId: 'vc-2', guildId: 'guild-1', ownerId: 'user-2', locked: true });
  const vc3 = makeRecord({ channelId: 'vc-3', guildId: 'guild-2', ownerId: 'user-1' });
  stored.set(vc1.channelId, vc1);
  stored.set(vc2.channelId, vc2);
  stored.set(vc3.channelId, vc3);

  const hydrated = await hydrateTempVcs();
  assert.equal(hydrated.length, 3);
  assert.equal(counts.list, 1);
  assert.equal(counts.get, 0);

  // Mutating hydrated output must not corrupt the cache.
  hydrated[0].locked = true;

  const got = await getTempVc('vc-1');
  assert.deepEqual(got, vc1);

  const missing = await getTempVc('vc-does-not-exist');
  assert.equal(missing, null);

  const ownerVc = await findOwnerTempVc('guild-1', 'user-2');
  assert.deepEqual(ownerVc, vc2);

  const missingOwner = await findOwnerTempVc('guild-1', 'user-999');
  assert.equal(missingOwner, null);

  const guildVcs = await listGuildTempVcs('guild-1');
  assert.deepEqual(guildVcs, [vc1, vc2]);

  assert.equal(counts.list, 1);
  assert.equal(counts.get, 0);
});

test('findOwnerTempVc and listGuildTempVcs auto-hydrate once if not hydrated yet', async () => {
  const vc1 = makeRecord({ channelId: 'vc-1', guildId: 'guild-1', ownerId: 'user-1' });
  stored.set(vc1.channelId, vc1);

  const found = await findOwnerTempVc('guild-1', 'user-1');
  assert.deepEqual(found, vc1);
  assert.equal(counts.list, 1);

  const list = await listGuildTempVcs('guild-1');
  assert.deepEqual(list, [vc1]);
  assert.equal(counts.list, 1);
  assert.equal(counts.get, 0);
});

test('saveTempVc writes to DB before cache, returns a defensive clone, and does not mutate cache on DB failure', async () => {
  const initial = makeRecord({ channelId: 'vc-1', panelMessageId: 'msg-1', locked: false });
  await saveTempVc(initial);
  assert.equal(counts.save, 1);

  // Mutating input object or returned object must not affect cache.
  initial.locked = true;
  const returned = await saveTempVc(makeRecord({ channelId: 'vc-2', ownerId: 'user-2' }));
  returned.ownerId = 'mutated-user';

  const cached1 = await getTempVc('vc-1');
  assert.equal(cached1.locked, false);
  const cached2 = await getTempVc('vc-2');
  assert.equal(cached2.ownerId, 'user-2');
  assert.equal(counts.get, 0);

  // Verify DB write happens before cache update and failure leaves cache untouched.
  nextSaveError = new Error('DB write failed');
  const updatedAttempt = makeRecord({ channelId: 'vc-1', panelMessageId: 'msg-new', locked: true });
  await assert.rejects(() => saveTempVc(updatedAttempt), /DB write failed/);

  const stillCached = await getTempVc('vc-1');
  assert.equal(stillCached.panelMessageId, 'msg-1');
  assert.equal(stillCached.locked, false);
});

test('removeTempVc deletes from DB and evicts from cache', async () => {
  const vc1 = makeRecord({ channelId: 'vc-1', guildId: 'guild-1', ownerId: 'user-1' });
  stored.set(vc1.channelId, vc1);
  await hydrateTempVcs();
  assert.equal((await getTempVc('vc-1')).channelId, 'vc-1');

  await removeTempVc('vc-1');
  assert.equal(counts.delete, 1);
  assert.equal(stored.has('vc-1'), false);
  assert.equal(await getTempVc('vc-1'), null);
  assert.equal(await findOwnerTempVc('guild-1', 'user-1'), null);
  assert.deepEqual(await listGuildTempVcs('guild-1'), []);
  assert.equal(counts.get, 0);
});

test('getTempVc before hydration fetches from DB, caches hits and misses', async () => {
  const vc1 = makeRecord({ channelId: 'vc-1' });
  stored.set(vc1.channelId, vc1);

  const first = await getTempVc('vc-1');
  assert.deepEqual(first, vc1);
  assert.equal(counts.get, 1);

  // Mutating returned object does not corrupt cached entry.
  first.locked = true;
  const second = await getTempVc('vc-1');
  assert.equal(second.locked, false);
  assert.equal(counts.get, 1);

  // Absent record returns null and is cached so repeated lookups do not re-query.
  const absent1 = await getTempVc('vc-missing');
  assert.equal(absent1, null);
  assert.equal(counts.get, 2);

  const absent2 = await getTempVc('vc-missing');
  assert.equal(absent2, null);
  assert.equal(counts.get, 2);
});

test('saveTempVc normalizes optional fields to match DB shape', async () => {
  const saved = await saveTempVc({
    channelId: 'vc-norm',
    guildId: 'guild-1',
    ownerId: 'user-1'
  });

  assert.equal(saved.panelMessageId, null);
  assert.equal(saved.locked, false);
  assert.ok(saved.createdAt instanceof Date);
  assert.deepEqual(await getTempVc('vc-norm'), saved);
});

test('concurrent saveTempVc, removeTempVc, and getTempVc during hydrateTempVcs do not lose or resurrect entries', async () => {
  const existingUpdated = makeRecord({ channelId: 'vc-updated', ownerId: 'u-1', locked: false });
  const existingDeleted = makeRecord({ channelId: 'vc-deleted', ownerId: 'u-2', locked: false });
  const untouched = makeRecord({ channelId: 'vc-keep', ownerId: 'u-3', locked: false });
  stored.set(existingUpdated.channelId, existingUpdated);
  stored.set(existingDeleted.channelId, existingDeleted);
  stored.set(untouched.channelId, untouched);

  let releaseHydration;
  listGate = new Promise((resolve) => {
    releaseHydration = resolve;
  });

  const hydrationPromise = hydrateTempVcs();
  const concurrentGetExisting = getTempVc('vc-keep');
  const concurrentGetDeleted = getTempVc('vc-deleted');

  // While listTempVoiceChannels is still awaiting DB, mutate entries concurrently:
  await saveTempVc({ ...existingUpdated, locked: true, panelMessageId: 'msg-updated' });
  await removeTempVc('vc-deleted');
  const brandNew = await saveTempVc(makeRecord({ channelId: 'vc-new', ownerId: 'u-4' }));

  releaseHydration();
  await hydrationPromise;

  assert.equal((await concurrentGetExisting)?.channelId, 'vc-keep');
  assert.equal(await concurrentGetDeleted, null);

  assert.equal((await getTempVc('vc-updated')).locked, true);
  assert.equal((await getTempVc('vc-updated')).panelMessageId, 'msg-updated');
  assert.equal(await getTempVc('vc-deleted'), null);
  assert.deepEqual(await getTempVc('vc-new'), brandNew);
  assert.equal((await getTempVc('vc-keep')).channelId, 'vc-keep');
  assert.equal(counts.get, 0);
});

test('updateTempVcPanelMessage updates existing rows without resurrecting deleted rows or populating missing cache keys', async () => {
  const vc1 = makeRecord({ channelId: 'vc-1', panelMessageId: null });
  await saveTempVc(vc1);

  const updated = await updateTempVcPanelMessage('vc-1', 'panel-99');
  assert.equal(counts.updatePanel, 1);
  assert.equal(updated.panelMessageId, 'panel-99');
  assert.equal((await getTempVc('vc-1')).panelMessageId, 'panel-99');
  assert.equal(stored.get('vc-1').panelMessageId, 'panel-99');

  // When row was deleted before updateTempVcPanelMessage runs, DB row is NOT resurrected.
  await removeTempVc('vc-1');
  const resurrected = await updateTempVcPanelMessage('vc-1', 'panel-ghost');
  assert.equal(resurrected, null);
  assert.equal(stored.has('vc-1'), false);
  assert.equal(await getTempVc('vc-1'), null);

  // When row exists in DB but is not present in cache, cache is not populated with a partial record.
  stored.set('vc-uncached', makeRecord({ channelId: 'vc-uncached', panelMessageId: null }));
  const uncachedResult = await updateTempVcPanelMessage('vc-uncached', 'panel-uncached');
  assert.equal(uncachedResult, null);
  assert.equal(stored.get('vc-uncached').panelMessageId, 'panel-uncached');
});
