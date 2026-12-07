/** Loading and caching the reference scam-image hashes. */
const fs = require('node:fs');
const path = require('node:path');
const { REFERENCE_DIR, IMAGE_EXTENSIONS } = require('./constants');
const { computeHash } = require('./hash');

let referenceHashes = [];
let loadPromise = null;

async function hashReferenceImages() {
  const entries = [];

  try {
    const files = fs
      .readdirSync(REFERENCE_DIR)
      .filter((file) => IMAGE_EXTENSIONS.has(path.extname(file).toLowerCase()));

    for (const file of files) {
      try {
        entries.push({ file, hash: await computeHash(path.join(REFERENCE_DIR, file)) });
      } catch (error) {
        console.error(`[ScamDetector] Could not hash ${file}: ${error.message}`);
      }
    }
  } catch (error) {
    console.error(`[ScamDetector] Cannot read ${REFERENCE_DIR}: ${error.message}`);
  }

  return entries;
}

/** Hash every reference image once. Safe to call repeatedly. */
function loadScamImages() {
  if (!loadPromise) {
    loadPromise = hashReferenceImages().then((entries) => {
      referenceHashes = entries;
      console.log(`[ScamDetector] Loaded ${entries.length} scam reference image(s).`);
      return entries;
    });
  }
  return loadPromise;
}

function getReferenceHashes() {
  return referenceHashes;
}

function getReferenceCount() {
  return referenceHashes.length;
}

module.exports = { loadScamImages, getReferenceHashes, getReferenceCount };
