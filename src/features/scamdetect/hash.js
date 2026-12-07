/** 64-bit difference hashing (dHash) and Hamming distance. */
const fs = require('node:fs');
const sharp = require('sharp');
const { DEFAULT_THRESHOLD, MIN_THRESHOLD, MAX_THRESHOLD } = require('./constants');
const { downloadImage } = require('./images');

function normalizeThreshold(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return DEFAULT_THRESHOLD;
  return Math.min(Math.max(Math.round(number), MIN_THRESHOLD), MAX_THRESHOLD);
}

function hammingDistance(hex1, hex2) {
  if (!hex1 || !hex2 || hex1.length !== hex2.length) return 64;
  let distance = 0;
  for (let index = 0; index < hex1.length; index += 1) {
    let xor = parseInt(hex1[index], 16) ^ parseInt(hex2[index], 16);
    while (xor) {
      distance += xor & 1;
      xor >>= 1;
    }
  }
  return distance;
}

/**
 * Compute a 64-bit dHash as 16 hex characters.
 * Accepts a Buffer, a local file path, or an http(s) URL.
 */
async function computeHash(input) {
  let buffer;
  if (Buffer.isBuffer(input)) {
    buffer = input;
  } else if (input instanceof Uint8Array) {
    buffer = Buffer.from(input);
  } else if (typeof input === 'string') {
    buffer = /^https?:\/\//i.test(input) ? await downloadImage(input) : await fs.promises.readFile(input);
  } else {
    throw new Error('Unsupported image input.');
  }

  const { data } = await sharp(buffer)
    .grayscale()
    .resize(9, 8, { fit: 'fill' })
    .raw()
    .toBuffer({ resolveWithObject: true });

  let bits = '';
  for (let row = 0; row < 8; row += 1) {
    for (let column = 0; column < 8; column += 1) {
      const left = data[row * 9 + column];
      const right = data[row * 9 + column + 1];
      bits += left < right ? '1' : '0';
    }
  }

  let hash = '';
  for (let index = 0; index < 64; index += 4) {
    hash += parseInt(bits.slice(index, index + 4), 2).toString(16);
  }
  return hash;
}

module.exports = { normalizeThreshold, hammingDistance, computeHash };
