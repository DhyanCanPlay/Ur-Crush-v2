const test = require('node:test');
const assert = require('node:assert/strict');
const { Collection } = require('discord.js');

const guildConfigPath = require.resolve('../../data/guildConfig');
const settingsByGuild = new Map();

require.cache[guildConfigPath] = {
  id: guildConfigPath,
  filename: guildConfigPath,
  loaded: true,
  exports: {
    getGuildSettings: async (guildId) => ({
      tempVcLogChannelId: null,
      ...(settingsByGuild.get(guildId) || {})
    })
  }
};

const { buildLogEmbed, formatElapsed, logTempVcEvent } = require('./logger');

test.beforeEach(() => {
  settingsByGuild.clear();
});

test('formatElapsed formats seconds, minutes, and hours cleanly', () => {
  assert.equal(formatElapsed(0), '0s');
  assert.equal(formatElapsed(45_000), '45s');
  assert.equal(formatElapsed(12 * 60_000 + 34_000), '12m 34s');
  assert.equal(formatElapsed(3600_000 + 5 * 60_000 + 2_000), '1h 5m 2s');
});

test('buildLogEmbed builds descriptive embeds for all lifecycle and panel event types', () => {
  const created = buildLogEmbed({ type: 'created', channelId: 'vc-1', channelName: "Sam's VC", ownerId: 'u-1' }).toJSON();
  assert.match(created.title, /Created/);
  assert.ok(created.fields.some((f) => f.value.includes('<@u-1>')));

  const deleted = buildLogEmbed({
    type: 'deleted',
    channelId: 'vc-1',
    channelName: "Sam's VC",
    ownerId: 'u-1',
    durationMs: 65_000,
    reason: 'Empty'
  }).toJSON();
  assert.match(deleted.title, /Deleted/);
  assert.ok(deleted.fields.some((f) => f.name === 'Duration' && f.value === '1m 5s'));
  assert.ok(deleted.fields.some((f) => f.name === 'Reason' && f.value === 'Empty'));

  const renamed = buildLogEmbed({
    type: 'renamed',
    channelId: 'vc-1',
    oldName: 'Old',
    newName: 'New',
    actorId: 'u-1'
  }).toJSON();
  assert.match(renamed.title, /Renamed/);
  assert.ok(renamed.fields.some((f) => f.value.includes('Old') && f.value.includes('New')));

  const limit = buildLogEmbed({ type: 'limit', channelId: 'vc-1', channelName: 'Room', actorId: 'u-1', limit: 0 }).toJSON();
  assert.ok(limit.fields.some((f) => f.name === 'New Limit' && f.value === 'Unlimited'));

  const locked = buildLogEmbed({ type: 'lock', channelId: 'vc-1', channelName: 'Room', actorId: 'u-1', locked: true }).toJSON();
  assert.match(locked.title, /Locked/);

  const unlocked = buildLogEmbed({ type: 'lock', channelId: 'vc-1', channelName: 'Room', actorId: 'u-1', locked: false }).toJSON();
  assert.match(unlocked.title, /Unlocked/);

  const permit = buildLogEmbed({
    type: 'permit',
    channelId: 'vc-1',
    channelName: 'Room',
    actorId: 'u-1',
    targets: ['<@u-2>']
  }).toJSON();
  assert.ok(permit.fields.some((f) => f.value.includes('<@u-2>')));

  const reject = buildLogEmbed({
    type: 'reject',
    channelId: 'vc-1',
    channelName: 'Room',
    actorId: 'u-1',
    targets: ['<@u-3>'],
    disconnectFailed: ['<@u-4>']
  }).toJSON();
  assert.ok(reject.fields.some((f) => f.value.includes('<@u-3>')));
  assert.ok(reject.fields.some((f) => f.value.includes('<@u-4>')));

  const presetLimit = buildLogEmbed({
    type: 'limit',
    channelId: 'vc-1',
    channelName: 'Room',
    actorId: 'u-1',
    limit: 2,
    preset: 'Duo'
  }).toJSON();
  assert.ok(presetLimit.fields.some((f) => f.name === 'New Limit' && f.value === '2 (Duo)'));

  const ghosted = buildLogEmbed({
    type: 'ghost',
    channelId: 'vc-1',
    channelName: 'Room',
    actorId: 'u-1',
    hidden: true
  }).toJSON();
  assert.match(ghosted.title, /Ghosted/);

  const unhidden = buildLogEmbed({
    type: 'ghost',
    channelId: 'vc-1',
    channelName: 'Room',
    actorId: 'u-1',
    hidden: false
  }).toJSON();
  assert.match(unhidden.title, /Unhidden/);

  const statusSet = buildLogEmbed({
    type: 'status',
    channelId: 'vc-1',
    channelName: 'Room',
    actorId: 'u-1',
    status: 'Ranked Duo'
  }).toJSON();
  assert.match(statusSet.title, /Status Updated/);
  assert.ok(statusSet.fields.some((f) => f.value === 'Ranked Duo'));

  const statusCleared = buildLogEmbed({
    type: 'status',
    channelId: 'vc-1',
    channelName: 'Room',
    actorId: 'u-1',
    status: null
  }).toJSON();
  assert.match(statusCleared.title, /Status Cleared/);

  const invite = buildLogEmbed({
    type: 'invite',
    channelId: 'vc-1',
    channelName: 'Room',
    actorId: 'u-1',
    targets: ['<@u-2>'],
    dmClosed: ['<@u-3>']
  }).toJSON();
  assert.match(invite.title, /Invited/);
  assert.ok(invite.fields.some((f) => f.value.includes('<@u-2>')));
  assert.ok(invite.fields.some((f) => f.value.includes('<@u-3>')));

  const transfer = buildLogEmbed({
    type: 'transfer',
    channelId: 'vc-1',
    channelName: 'Room',
    actorId: 'u-1',
    previousOwnerId: 'u-1',
    newOwnerId: 'u-2'
  }).toJSON();
  assert.match(transfer.title, /Transferred/);
  assert.ok(transfer.fields.some((f) => f.value.includes('<@u-1>') && f.value.includes('<@u-2>')));

  const claim = buildLogEmbed({
    type: 'claim',
    channelId: 'vc-1',
    channelName: 'Room',
    previousOwnerId: 'u-1',
    newOwnerId: 'u-5'
  }).toJSON();
  assert.match(claim.title, /Claimed/);
  assert.ok(claim.fields.some((f) => f.value.includes('<@u-5>')));
});

test('logTempVcEvent skips when tempVcLogChannelId is unset and sends when configured', async () => {
  const sent = [];
  const logChannel = {
    id: 'log-1',
    isTextBased: () => true,
    send: async (payload) => sent.push(payload)
  };
  const guild = {
    id: 'g-1',
    channels: { cache: new Collection([['log-1', logChannel]]) }
  };

  assert.equal(await logTempVcEvent(guild, { type: 'created', channelId: 'vc-1', ownerId: 'u-1' }), false);
  assert.equal(sent.length, 0);

  settingsByGuild.set('g-1', { tempVcLogChannelId: 'log-1' });
  assert.equal(await logTempVcEvent(guild, { type: 'created', channelId: 'vc-1', channelName: 'Room', ownerId: 'u-1' }), true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].embeds.length, 1);
});

test('logTempVcEvent never throws when channel is missing or send fails (e.g., 50013)', async () => {
  settingsByGuild.set('g-1', { tempVcLogChannelId: 'log-missing' });
  const guildMissing = {
    id: 'g-1',
    channels: { cache: new Collection(), fetch: async () => null }
  };
  assert.equal(await logTempVcEvent(guildMissing, { type: 'created', channelId: 'vc-1', ownerId: 'u-1' }), false);

  settingsByGuild.set('g-2', { tempVcLogChannelId: 'log-denied' });
  const guildDenied = {
    id: 'g-2',
    channels: {
      cache: new Collection([
        [
          'log-denied',
          {
            id: 'log-denied',
            isTextBased: () => true,
            send: async () => {
              const err = new Error('Missing Permissions');
              err.code = 50013;
              throw err;
            }
          }
        ]
      ])
    }
  };
  assert.equal(await logTempVcEvent(guildDenied, { type: 'created', channelId: 'vc-1', ownerId: 'u-1' }), false);
});
