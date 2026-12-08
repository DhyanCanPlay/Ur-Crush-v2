const test = require('node:test');
const assert = require('node:assert/strict');
const {
  MAX_HUBS_PER_GUILD,
  TEMP_VC_PRESETS,
  getPreset,
  getConfiguredHubs,
  findHubByChannelId,
  upsertHub,
  removeHub,
  formatHubSummary,
  createPresetTriggerHubs
} = require('./hubs');

test('getPreset resolves Duo, Trio, Squad, and Unlimited presets case-insensitively', () => {
  assert.equal(getPreset('duo').userLimit, 2);
  assert.equal(getPreset('TRIO').userLimit, 3);
  assert.equal(getPreset('Squad').userLimit, 4);
  assert.equal(getPreset('unlimited').userLimit, 0);
  assert.equal(getPreset('unknown'), null);
  assert.equal(TEMP_VC_PRESETS.duo.defaultHubName, 'Join Duo');
});

test('getConfiguredHubs migrates legacy tempVcHubChannelId and deduplicates entries', () => {
  const legacy = getConfiguredHubs({
    tempVcHubChannelId: 'hub-1',
    tempVcCategoryId: 'cat-1',
    tempVcNameTemplate: '{user} Room',
    tempVcDefaultUserLimit: 5,
    tempVcHubs: []
  });
  assert.equal(legacy.length, 1);
  assert.deepEqual(legacy[0], {
    channelId: 'hub-1',
    categoryId: 'cat-1',
    nameTemplate: '{user} Room',
    userLimit: 5,
    preset: 'custom'
  });

  const combined = getConfiguredHubs({
    tempVcHubChannelId: 'hub-1',
    tempVcHubs: [
      { channelId: 'hub-1', categoryId: 'cat-1', nameTemplate: "{user}'s Duo", userLimit: 2, preset: 'duo' },
      { channelId: 'hub-2', categoryId: 'cat-2', nameTemplate: "{user}'s Squad", userLimit: 4, preset: 'squad' },
      { channelId: 'hub-2', categoryId: 'cat-dup', nameTemplate: 'Dup', userLimit: 9, preset: 'custom' }
    ]
  });
  assert.equal(combined.length, 2);
  assert.equal(findHubByChannelId({ tempVcHubs: combined }, 'hub-2').userLimit, 4);
});

test('upsertHub inserts, updates existing hub, enforces MAX_HUBS_PER_GUILD, and removeHub cleans up', () => {
  let settings = { tempVcHubs: [], tempVcHubChannelId: null };

  const added1 = upsertHub(settings, { channelId: 'h-1', preset: 'duo' });
  assert.equal(added1.updated, false);
  assert.equal(added1.hub.userLimit, 2);
  assert.equal(added1.hub.nameTemplate, "{user}'s Duo");
  assert.equal(added1.primaryHubChannelId, 'h-1');
  assert.match(formatHubSummary(added1.hub), /DUO/);

  settings = { tempVcHubs: added1.hubs, tempVcHubChannelId: added1.primaryHubChannelId };
  const updated1 = upsertHub(settings, { channelId: 'h-1', preset: 'squad' });
  assert.equal(updated1.updated, true);
  assert.equal(updated1.hubs.length, 1);
  assert.equal(updated1.hub.userLimit, 4);

  // Fill up to MAX_HUBS_PER_GUILD
  const fullHubs = Array.from({ length: MAX_HUBS_PER_GUILD }, (_, i) => ({
    channelId: `hub-${i}`,
    categoryId: null,
    nameTemplate: "{user}'s VC",
    userLimit: 0,
    preset: 'custom'
  }));
  assert.throws(
    () => upsertHub({ tempVcHubs: fullHubs }, { channelId: 'hub-overflow', preset: 'duo' }),
    /at most/
  );

  const removed = removeHub({ tempVcHubs: fullHubs }, 'hub-0');
  assert.equal(removed.removed, true);
  assert.equal(removed.hubs.length, MAX_HUBS_PER_GUILD - 1);
  assert.equal(removed.primaryHubChannelId, 'hub-1');

  const notRemoved = removeHub({ tempVcHubs: removed.hubs }, 'nonexistent');
  assert.equal(notRemoved.removed, false);
});

test('createPresetTriggerHubs creates Join Duo, Join Trio, and Join Squad trigger VCs and skips existing presets', async () => {
  const createdChannels = [];
  let seq = 1;
  const guild = {
    channels: {
      cache: new Map(),
      create: async (opts) => {
        const ch = { id: `trig-${seq++}`, name: opts.name, type: opts.type, parentId: opts.parent ?? null };
        createdChannels.push(ch);
        guild.channels.cache.set(ch.id, ch);
        return ch;
      }
    }
  };

  const first = await createPresetTriggerHubs({
    guild,
    settings: { tempVcHubs: [], tempVcHubChannelId: null, tempVcCategoryId: null }
  });
  assert.equal(first.created.length, 3);
  assert.equal(first.skipped.length, 0);
  assert.deepEqual(
    createdChannels.map((c) => c.name),
    ['Temp Voice', 'Join Duo', 'Join Trio', 'Join Squad']
  );
  assert.deepEqual(
    first.created.map((h) => [h.preset, h.userLimit]),
    [
      ['duo', 2],
      ['trio', 3],
      ['squad', 4]
    ]
  );

  // Calling again skips all 3 already-existing trigger VCs
  const second = await createPresetTriggerHubs({
    guild,
    settings: {
      tempVcHubs: first.hubs,
      tempVcHubChannelId: first.primaryHubChannelId,
      tempVcCategoryId: first.categoryId
    }
  });
  assert.equal(second.created.length, 0);
  assert.equal(second.skipped.length, 3);
});
