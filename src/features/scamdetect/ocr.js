/**
 * OCR for scam screenshots.
 *
 * Tesseract runs in its own worker thread, so recognition never blocks the
 * gateway or the Discord REST calls. Everything here is sized for the free
 * Oracle 1 GB / 1 vCPU instance:
 *
 *   - one worker, one job at a time, at most two queued
 *   - images are downscaled and normalised before recognition
 *   - a job that runs too long kills the worker instead of piling up
 *   - the worker shuts itself down when idle to give the RAM back
 *   - nothing runs when the process is already close to the memory limit
 */
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const sharp = require('sharp');

const CACHE_LIMIT = 200;
const MAX_QUEUE = 2;
const IDLE_SHUTDOWN_MS = 5 * 60 * 1000;
const OCR_TIMEOUT_MS = 25_000;
const MAX_RSS_BYTES = 550 * 1024 * 1024;
const TARGET_WIDTH = 1000;

// Trained language data is cached at the project root and left out of git.
const CACHE_DIR = path.join(__dirname, '..', '..', '..', '.tessdata');

const cache = new Map();
const pending = new Map();

let workerPromise = null;
let failure = null;
let queue = Promise.resolve();
let queued = 0;
let idleTimer = null;

function terminateWorker() {
  const current = workerPromise;
  workerPromise = null;
  if (!current) return;
  Promise.resolve(current)
    .then((worker) => worker?.terminate())
    .catch(() => {});
}

function scheduleIdleShutdown() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (queued === 0) terminateWorker();
  }, IDLE_SHUTDOWN_MS);
  if (typeof idleTimer.unref === 'function') idleTimer.unref();
}

function getWorker() {
  if (failure) return Promise.reject(new Error(failure));

  if (!workerPromise) {
    workerPromise = Promise.resolve()
      .then(() => {
        fs.mkdirSync(CACHE_DIR, { recursive: true });
        const { createWorker } = require('tesseract.js');
        return createWorker('eng', 1, { cachePath: CACHE_DIR, logger: () => {} }).then(
          async (worker) => {
            // Screenshots carry no DPI metadata; this silences tesseract's guess.
            await worker.setParameters({ user_defined_dpi: '96' }).catch(() => {});
            return worker;
          }
        );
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

/** Shrink and flatten the image so recognition is cheap on one core. */
async function prepare(buffer) {
  return sharp(buffer)
    .rotate()
    .resize({ width: TARGET_WIDTH, withoutEnlargement: true })
    .grayscale()
    .normalize()
    .png()
    .toBuffer();
}

function enqueue(task) {
  const run = queue.then(task, task);
  queue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function recognise(image) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      terminateWorker();
      reject(new Error('OCR timed out.'));
    }, OCR_TIMEOUT_MS);
    timer.unref();

    getWorker()
      .then((worker) => worker.recognize(image))
      .then((result) => {
        clearTimeout(timer);
        resolve(result?.data?.text || '');
      })
      .catch((error) => {
        clearTimeout(timer);
        reject(error);
      });
  });
}

/** Recognise text in an image buffer. Resolves to an empty string on failure. */
async function readText(buffer) {
  if (process.memoryUsage().rss > MAX_RSS_BYTES) return '';

  const key = crypto.createHash('sha256').update(buffer).digest('hex');
  if (cache.has(key)) return cache.get(key);

  const inFlight = pending.get(key);
  if (inFlight) return inFlight;

  if (queued >= MAX_QUEUE) return '';

  queued += 1;
  const promise = enqueue(async () => {
    const image = await prepare(buffer);
    return recognise(image);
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
      scheduleIdleShutdown();
    });

  pending.set(key, promise);
  return promise;
}

module.exports = { readText };
