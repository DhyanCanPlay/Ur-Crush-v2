const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const fetch = require('node-fetch');

class ScamDetector {
  constructor(imageDir = null, maxDistanceThreshold = 12) {
    this.customImageDir = imageDir;
    this.maxDistanceThreshold = maxDistanceThreshold;
    this.scamHashes = [];
    this.imageDir = this.resolveImageDir(imageDir);
  }

  resolveImageDir(dir) {
    if (dir && fs.existsSync(dir)) return dir;
    const candidates = [
      path.join(__dirname, '..', 'image'),
      path.join(__dirname, 'image'),
      path.join(process.cwd(), 'image'),
      path.join(process.cwd(), 'bot', 'image')
    ];
    for (const c of candidates) {
      if (fs.existsSync(c)) return c;
    }
    return path.join(__dirname, '..', 'image');
  }

  /**
   * Calculates Hamming distance between two hex string hashes of equal length
   */
  getHammingDistance(hex1, hex2) {
    if (!hex1 || !hex2 || hex1.length !== hex2.length) return 64;
    let distance = 0;
    for (let i = 0; i < hex1.length; i++) {
      const val1 = parseInt(hex1[i], 16);
      const val2 = parseInt(hex2[i], 16);
      let xor = val1 ^ val2;
      while (xor > 0) {
        if (xor & 1) distance++;
        xor >>= 1;
      }
    }
    return distance;
  }

  /**
   * Compute 64-bit dHash (difference hash) using sharp.
   * Sharp natively decodes WebP, PNG, JPEG, GIF, TIFF, AVIF, BMP, etc.
   * Resizes image to 9x8 grayscale raw pixels (72 bytes).
   * Compares adjacent pixels horizontally: 8 comparisons per row * 8 rows = 64 bits.
   */
  async computeHash(input) {
    let buffer;
    if (Buffer.isBuffer(input)) {
      buffer = input;
    } else if (typeof input === 'string') {
      if (input.startsWith('http://') || input.startsWith('https://')) {
        const res = await fetch(input);
        if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
        buffer = await res.buffer();
      } else {
        buffer = fs.readFileSync(input);
      }
    } else {
      throw new Error('Invalid input format');
    }

    const { data } = await sharp(buffer)
      .grayscale()
      .resize(9, 8, { fit: 'fill' })
      .raw()
      .toBuffer({ resolveWithObject: true });

    let hashBits = '';
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const leftPixel = data[row * 9 + col];
        const rightPixel = data[row * 9 + col + 1];
        hashBits += leftPixel < rightPixel ? '1' : '0';
      }
    }

    // Convert 64 binary bits to 16 hex characters
    let hexHash = '';
    for (let i = 0; i < 64; i += 4) {
      const nibble = parseInt(hashBits.slice(i, i + 4), 2);
      hexHash += nibble.toString(16);
    }

    return hexHash;
  }

  /**
   * Load and pre-compute perceptual hashes for all reference scam images in the image folder
   */
  async loadScamImages() {
    this.scamHashes = [];
    this.imageDir = this.resolveImageDir(this.customImageDir);
    if (!fs.existsSync(this.imageDir)) {
      fs.mkdirSync(this.imageDir, { recursive: true });
      console.warn(`[ScamDetector] Created empty directory at ${this.imageDir}`);
      return;
    }

    const files = fs.readdirSync(this.imageDir).filter(file => {
      const ext = path.extname(file).toLowerCase();
      return ['.jpg', '.jpeg', '.png', '.bmp', '.webp', '.tiff', '.avif', '.gif'].includes(ext);
    });

    console.log(`[ScamDetector] Loading ${files.length} scam reference images for training...`);

    for (const file of files) {
      const filePath = path.join(this.imageDir, file);
      try {
        const hash = await this.computeHash(filePath);
        this.scamHashes.push({ file, hash });
        console.log(`  ✓ Hashed [${file}]: ${hash}`);
      } catch (err) {
        console.error(`  ✗ Failed to process [${file}]: ${err.message}`);
      }
    }

    console.log(`[ScamDetector] Successfully cached ${this.scamHashes.length} scam image hashes.`);
  }

  /**
   * Check if an image (URL or Buffer or file path) matches any reference scam image
   * @param {string|Buffer} source Image URL, file path, or Buffer
   * @param {number} customThreshold Optional custom max distance threshold
   * @returns {Promise<{isScam: boolean, minDistance: number, matchedFile: string|null, imageHash: string|null}>}
   */
  async isScamImage(source, customThreshold = null) {
    const threshold = customThreshold !== null ? customThreshold : this.maxDistanceThreshold;

    if (this.scamHashes.length === 0) {
      return { isScam: false, minDistance: 64, matchedFile: null, imageHash: null };
    }

    try {
      const targetHash = await this.computeHash(source);

      let minDistance = 64;
      let matchedFile = null;

      for (const reference of this.scamHashes) {
        const dist = this.getHammingDistance(targetHash, reference.hash);
        if (dist < minDistance) {
          minDistance = dist;
          matchedFile = reference.file;
        }
      }

      const isScam = minDistance <= threshold;
      return { isScam, minDistance, matchedFile, imageHash: targetHash };
    } catch (err) {
      console.error(`[ScamDetector] Error analyzing image: ${err.message}`);
      return { isScam: false, minDistance: 64, matchedFile: null, imageHash: null, error: err.message };
    }
  }
}

const scamDetectorInstance = new ScamDetector();
module.exports = { ScamDetector, scamDetector: scamDetectorInstance };
