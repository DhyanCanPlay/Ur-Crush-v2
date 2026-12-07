/** Comparing a message's images with the reference hashes. */
const { DEFAULT_THRESHOLD } = require('./constants');
const { extractImageUrls } = require('./images');
const { computeHash, hammingDistance, normalizeThreshold } = require('./hash');
const { getReferenceHashes } = require('./references');

/**
 * Returns the closest reference match when it is within the threshold,
 * otherwise null.
 */
async function checkMessageForScams(message, threshold = DEFAULT_THRESHOLD, references = getReferenceHashes()) {
  const urls = extractImageUrls(message);
  if (!urls.length || !references.length) return null;

  const limit = normalizeThreshold(threshold);
  let best = null;

  for (const url of urls) {
    try {
      const hash = await computeHash(url);
      for (const reference of references) {
        const distance = hammingDistance(hash, reference.hash);
        if (!best || distance < best.minDistance) {
          best = { url, minDistance: distance, matchedFile: reference.file };
        }
      }
    } catch (error) {
      console.error(`[ScamDetector] Could not scan ${url}: ${error.message}`);
    }
  }

  if (process.env.SCAM_DEBUG === 'true' && best) {
    console.log(`[ScamDetector][debug] closest=${best.minDistance} threshold=${limit} file=${best.matchedFile}`);
  }

  return best && best.minDistance <= limit ? { ...best, threshold: limit, isScam: true } : null;
}

module.exports = { checkMessageForScams };
