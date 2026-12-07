/**
 * OCR for scam screenshots.
 *
 * Tesseract runs in its own worker thread, so recognition never blocks the
 * gateway or the Discord REST calls. Jobs are serialised (a single worker), and
 * results are cached by image hash because scam posts are frequently reposted
 * byte-for-byte.
 */
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

const CACHE_LIMIT = 300;
const MAX_QUEUE = 8;

// Trained language data is cached at the project root and left out of git.
const CACHE_DIR = path.join(__dirname, '..', '..', '..', '.tessdata');

const cache = new Map();
const pending = new Map();

let workerPromise = null;
let failure = null;
let queue = Promise.resolve();
let queued = 0;

function getWorker() {
  if (failure) return Promise.reject(new Error(failure));

  if (!workerPromise) {
    workerPromise = Promise.resolve()
      .then(() => {
        fs.mkdirSync(CACHE_DIR, { recursive: true });
        const { createWorker } = require('tesseract.js');
        return createWorker('eng', 1, {
          cachePath: CACHE_DIR,
          logger: () => {}
        });
      })
      .catch((error) => {
        failure = error.message;
        workerPromise = null;
        console.error('[ScamDetector] OCR unavailable:', error.message);
        throw error;
      });
  }

  return workerPromise;
}

function enqueue(task) {
  const run = queue.then(task, task);
  queue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

/** Recognise text in an image buffer. Resolves to an empty string on failure. */
async function readText(buffer) {
  const key = crypto.createHash('sha256').update(buffer).digest('hex');
  if (cache.has(key)) return cache.get(key);

  const inFlight = pending.get(key);
  if (inFlight) return inFlight;

  if (queued >= MAX_QUEUE) return '';

  queued += 1;
  const promise = enqueue(async () => {
    const worker = await getWorker();
    const { data } = await worker.recognize(buffer);
    return data?.text || '';
  })
    .then((text) => {
      if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value);
      cache.set(key, text);
      return text;
    })
    .catch((error) => {
      if (process.env.SCAM_DEBUG === 'true') {
        console.error('[ScamDetector] OCR failed:', error.message);
      }
      return '';
    })
    .finally(() => {
      queued -= 1;
      pending.delete(key);
    });

  pending.set(key, promise);
  return promise;
}

module.exports = { readText };
