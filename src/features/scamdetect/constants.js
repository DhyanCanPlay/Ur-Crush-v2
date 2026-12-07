/** Shared constants for the scam-image detector. */
const path = require('node:path');

// __dirname is src/features/scamdetect, so two levels up is src/.
const REFERENCE_DIR = path.join(__dirname, '..', '..', 'hacked-id-images');

const IMAGE_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.bmp',
  '.webp',
  '.tiff',
  '.tif',
  '.avif',
  '.gif'
]);

const MAX_DOWNLOAD_BYTES = 15 * 1024 * 1024;
const MAX_IMAGES_PER_MESSAGE = 5;
const MAX_TEXT_IMAGES = 2;
const MIN_SCREENSHOT_RATIO = 1.05;
const DEFAULT_THRESHOLD = 12;
const MIN_THRESHOLD = 0;
const MAX_THRESHOLD = 32;

module.exports = {
  REFERENCE_DIR,
  IMAGE_EXTENSIONS,
  MAX_DOWNLOAD_BYTES,
  MAX_IMAGES_PER_MESSAGE,
  MAX_TEXT_IMAGES,
  MIN_SCREENSHOT_RATIO,
  DEFAULT_THRESHOLD,
  MIN_THRESHOLD,
  MAX_THRESHOLD
};
