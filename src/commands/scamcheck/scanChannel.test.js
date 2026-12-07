const test = require('node:test');
const assert = require('node:assert');
const { Collection } = require('discord.js');
const { deleteMessages, batchMessages, BULK_SIZE } = require('./scanChannel');

function fakeMessage(id, ageMs = 0) {
  return {
    id,
    createdTimestamp: Date.now() - ageMs,
    delete: async () => {
      throw new Error('individual delete must not be used');
    }
  };
}

test('recent messages are bulk-deleted in batches of 99', async () => {
  const messages = Array.from({ length: 250 }, (_, index) => fakeMessage(String(index)));
  const chunks = [];

  const channel = {
    bulkDelete: async (batch) => {
      chunks.push(batch.length);
      return new Collection(batch.map((message) => [message.id, message]));
    }
  };

  const result = await deleteMessages(channel, messages);

  assert.deepEqual(chunks, [BULK_SIZE, BULK_SIZE, 52]);
  assert.equal(result.deleted, 250);
  assert.equal(result.failed, 0);
  assert.equal(result.skipped, 0);
});

test('a lone leftover is merged so no batch of one is sent', async () => {
  assert.deepEqual(
    batchMessages(Array.from({ length: 100 }, (_, index) => index)).map((batch) => batch.length),
    [98, 2]
  );
  assert.deepEqual(batchMessages([1]).map((batch) => batch.length), [1]);
  assert.deepEqual(
    batchMessages(Array.from({ length: 199 }, (_, index) => index)).map((batch) => batch.length),
    [99, 98, 2]
  );
});

test('messages skipped by bulk delete are counted, never deleted individually', async () => {
  const oldAge = 20 * 24 * 60 * 60 * 1000;
  const recent = fakeMessage('recent');
  const old = fakeMessage('old', oldAge);

  const channel = {
    // Discord with filterOld=true silently drops messages older than 14 days.
    bulkDelete: async (batch) => new Collection(
      batch.filter((message) => message.id === 'recent').map((message) => [message.id, message])
    )
  };

  const result = await deleteMessages(channel, [recent, old]);

  assert.equal(result.deleted, 1);
  assert.equal(result.skipped, 1);
  assert.equal(result.failed, 0);
});

test('a failed bulk delete is reported as failed with no fallback', async () => {
  const messages = [fakeMessage('a'), fakeMessage('b')];

  const channel = {
    bulkDelete: async () => {
      throw new Error('Missing Permissions');
    }
  };

  const result = await deleteMessages(channel, messages);

  assert.equal(result.deleted, 0);
  assert.equal(result.failed, 2);
  assert.equal(result.skipped, 0);
});

test('a single match is skipped because bulk delete needs two messages', async () => {
  let called = false;
  const channel = {
    bulkDelete: async () => {
      called = true;
      return new Collection();
    }
  };

  const result = await deleteMessages(channel, [fakeMessage('only')]);

  assert.equal(called, false);
  assert.equal(result.deleted, 0);
  assert.equal(result.skipped, 1);
});
