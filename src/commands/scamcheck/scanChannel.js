/**
 * Paginated historical scan used by `/scamcheck`.
 * Returns counts so the command can render a result embed.
 *
 * Matches are removed in bulk only (99 per call). Individual deletes are never
 * used. Messages older than 14 days are skipped by Discord's bulk delete and
 * are reported as `skipped`.
 */
const { checkMessageForScams } = require('../../features/scamdetect');

const MAX_MESSAGES = 500;
const PAGE_SIZE = 100;
const BULK_SIZE = 99;

/** Split a list into batches of at most `size`, never leaving a batch of one. */
function batchMessages(messages, size = BULK_SIZE) {
  const batches = [];
  for (let index = 0; index < messages.length; index += size) {
    batches.push(messages.slice(index, index + size));
  }

  const last = batches[batches.length - 1];
  if (last && last.length === 1 && batches.length > 1) {
    const previous = batches[batches.length - 2];
    last.unshift(previous.pop());
  }
  return batches;
}

/**
 * Bulk-delete a list of messages. Returns `{ deleted, failed, skipped }`.
 * A batch that fails is reported as failed; nothing falls back to individual
 * deletes.
 */
async function deleteMessages(channel, messages) {
  let deleted = 0;
  let failed = 0;
  let skipped = 0;

  for (const batch of batchMessages(messages)) {
    if (batch.length < 2) {
      skipped += batch.length;
      continue;
    }

    try {
      const removed = await channel.bulkDelete(batch, true);
      deleted += removed.size;
      skipped += batch.length - removed.size;
    } catch (error) {
      failed += batch.length;
      console.error(`[ScamCheck] Bulk delete failed for ${batch.length} message(s):`, error.message);
    }
  }

  return { deleted, failed, skipped };
}

async function scanChannel(channel, { limit, textScan = true }) {
  let scanned = 0;
  let deleted = 0;
  let failed = 0;
  let skipped = 0;
  let lastId = null;
  let remaining = Math.min(Math.max(limit, 1), MAX_MESSAGES);

  while (remaining > 0) {
    const fetchOptions = { limit: Math.min(remaining, PAGE_SIZE) };
    if (lastId) fetchOptions.before = lastId;

    const messages = await channel.messages.fetch(fetchOptions);
    if (messages.size === 0) break;

    const matches = [];
    for (const message of messages.values()) {
      scanned += 1;
      lastId = message.id;
      if (message.author.bot) continue;

      const match = await checkMessageForScams(message, undefined, undefined, { textScan });
      if (match) matches.push(message);
    }

    const result = await deleteMessages(channel, matches);
    deleted += result.deleted;
    failed += result.failed;
    skipped += result.skipped;

    remaining -= messages.size;
  }

  return { scanned, deleted, failed, skipped };
}

module.exports = {
  scanChannel,
  deleteMessages,
  batchMessages,
  MAX_MESSAGES,
  BULK_SIZE
};
