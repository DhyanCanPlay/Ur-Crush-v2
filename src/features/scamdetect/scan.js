/**
 * Comparing a message's images with the reference hashes, then reading their
 * text when no pixel match is found.
 *
 * The hash pass catches reposts of a known screenshot. The text pass catches
 * edited variants (different creator, amounts, domains, an extra popup) that
 * share the scam wording but not the pixels.
 */
const fs = require('node:fs/promises');
const sharp = require('sharp');
const { DEFAULT_THRESHOLD, MAX_TEXT_IMAGES, MIN_SCREENSHOT_RATIO } = require('./constants');
const { extractImageUrls, downloadImage } = require('./images');
const { computeHash, hammingDistance, normalizeThreshold } = require('./hash');
const { getReferenceHashes } = require('./references');
const { scoreScamText } = require('./phrases');
const { readText } = require('./ocr');

function loadImage(input) {
  return /^https?:\/\//i.test(input) ? downloadImage(input) : fs.readFile(input);
}

/** Phone screenshots are taller than they are wide; photos of text are not. */
async function looksLikeScreenshot(buffer) {
  try {
    const { width, height } = await sharp(buffer).metadata();
    return Boolean(width && height && height / width >= MIN_SCREENSHOT_RATIO);
  } catch {
    return false;
  }
}

/**
 * Returns the strongest match when one is found, otherwise null.
 *
 * An image match carries `reason: 'image'` and the Hamming distance; a text
 * match carries `reason: 'text'` and the scored phrases.
 */
async function checkMessageForScams(
  message,
  threshold = DEFAULT_THRESHOLD,
  references = getReferenceHashes(),
  options = {}
) {
  const urls = extractImageUrls(message);
  if (!urls.length || !references.length) return null;

  const limit = normalizeThreshold(threshold);
  const images = [];
  let best = null;

  for (const url of urls) {
    try {
      const buffer = await loadImage(url);
      images.push({ url, buffer });
      const hash = await computeHash(buffer);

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

  if (best && best.minDistance <= limit) {
    return { ...best, threshold: limit, isScam: true, reason: 'image' };
  }

  if (options.textScan === false) return null;

  let textBest = null;
  for (const { url, buffer } of images.slice(0, MAX_TEXT_IMAGES)) {
    if (!(await looksLikeScreenshot(buffer))) continue;

    const text = await readText(buffer);
    if (!text) continue;

    const result = scoreScamText(text);
    if (!result.isScam) continue;
    if (!textBest || result.score > textBest.score) {
      textBest = { url, score: result.score, hits: result.hits };
    }
  }

  if (textBest) {
    return { ...textBest, threshold: limit, isScam: true, reason: 'text' };
  }

  if (process.env.SCAM_DEBUG === 'true' && best) {
    console.log(`[ScamDetector][debug] closest=${best.minDistance} threshold=${limit} file=${best.matchedFile}`);
  }

  return null;
}

module.exports = { checkMessageForScams, looksLikeScreenshot };
