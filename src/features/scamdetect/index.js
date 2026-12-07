/**
 * Scam-image detector public API.
 *
 *   constants.js  -> reference directory, limits, defaults
 *   images.js     -> find image URLs in a message and download them
 *   hash.js       -> dHash + Hamming distance
 *   references.js -> load/cache the reference screenshots
 *   scan.js       -> compare a message against the references
 *   punish.js     -> optional timeout/kick/ban
 *   enforce.js    -> delete + warn on a match
 */
const { DEFAULT_THRESHOLD } = require('./constants');
const { computeHash, hammingDistance, normalizeThreshold } = require('./hash');
const { isImageUrl, extractImageUrls } = require('./images');
const { loadScamImages, getReferenceHashes, getReferenceCount } = require('./references');
const { checkMessageForScams } = require('./scan');
const { applyPunishment } = require('./punish');
const { scoreScamText, MIN_SCORE } = require('./phrases');
const { enforceScamImages } = require('./enforce');

module.exports = {
  DEFAULT_THRESHOLD,
  computeHash,
  hammingDistance,
  normalizeThreshold,
  isImageUrl,
  extractImageUrls,
  loadScamImages,
  getReferenceHashes,
  getReferenceCount,
  checkMessageForScams,
  scoreScamText,
  MIN_SCORE,
  applyPunishment,
  enforceScamImages
};
