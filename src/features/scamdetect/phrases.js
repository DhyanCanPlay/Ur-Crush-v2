/**
 * Text patterns that identify giveaway/crypto scam screenshots.
 *
 * These scams reuse the same wording across creators: the profile, avatar,
 * amounts and domains change, but "How to claim your reward" and "This post
 * will be deleted" survive. Matching words rather than pixels is what catches
 * a recoloured or edited repost that perceptual hashing misses.
 */
const VERY_STRONG = [
  'how to claim your reward',
  'this post will be deleted',
  'only the fastest will find out',
  'withdraw the bonus',
  'claim your reward'
];

const STRONG = [
  'special promo code',
  'withdraw immediately',
  'after publication',
  'withdrawal success',
  'withdrawal of',
  'was successful',
  'withdraw funds'
];

const MEDIUM = [
  'promo code',
  'withdraw',
  'withdrawal',
  'giving away',
  'register',
  'registration',
  'bonus',
  'giveaway',
  'casino',
  'crypto',
  'promotion',
  'subscribe',
  'successful'
];

const WEAK = ['dont miss', 'reward', 'claim', 'instant', 'free', 'success', 'receive'];

/** A screenshot is only worth comparing when most of these line up. */
const MIN_SCORE = 9;

function normalizeWords(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

function distance(a, b) {
  const rows = a.length + 1;
  const columns = b.length + 1;
  let previous = Array.from({ length: columns }, (_, index) => index);

  for (let row = 1; row < rows; row += 1) {
    const current = [row];
    for (let column = 1; column < columns; column += 1) {
      current[column] = Math.min(
        previous[column] + 1,
        current[column - 1] + 1,
        previous[column - 1] + (a[row - 1] === b[column - 1] ? 0 : 1)
      );
    }
    previous = current;
  }

  return previous[columns - 1];
}

/** One-character OCR slips ("rewerd") still count as the same word. */
function sameWord(a, b) {
  if (a === b) return true;
  if (a.length < 4 || b.length < 4) return false;
  return distance(a, b) <= 1;
}

function containsPhrase(words, phrase) {
  const target = normalizeWords(phrase);
  if (!target.length) return false;
  for (let start = 0; start + target.length <= words.length; start += 1) {
    let matched = true;
    for (let index = 0; index < target.length; index += 1) {
      if (!sameWord(words[start + index], target[index])) {
        matched = false;
        break;
      }
    }
    if (matched) return true;
  }
  return false;
}

/**
 * Score a block of OCR text. Returns the total, the matched rules, and whether
 * the score clears the bar needed to treat an image as a scam.
 */
function scoreScamText(text) {
  const words = normalizeWords(text || '');
  const hits = [];
  let score = 0;
  let veryStrong = 0;
  let strong = 0;

  for (const phrase of VERY_STRONG) {
    if (containsPhrase(words, phrase)) {
      score += 5;
      veryStrong += 1;
      hits.push(`+5 ${phrase}`);
    }
  }

  for (const phrase of STRONG) {
    if (containsPhrase(words, phrase)) {
      score += 3;
      strong += 1;
      hits.push(`+3 ${phrase}`);
    }
  }

  for (const phrase of MEDIUM) {
    if (containsPhrase(words, phrase)) {
      score += 2;
      hits.push(`+2 ${phrase}`);
    }
  }

  for (const phrase of WEAK) {
    if (containsPhrase(words, phrase)) {
      score += 1;
      hits.push(`+1 ${phrase}`);
    }
  }

  if (/\$\s?\d[\d,.]*/.test(text || '')) {
    score += 1;
    hits.push('+1 $amount');
  }

  return {
    score,
    hits,
    veryStrong,
    strong,
    isScam: score >= MIN_SCORE && (veryStrong >= 1 || strong >= 2)
  };
}

module.exports = { scoreScamText, MIN_SCORE };
