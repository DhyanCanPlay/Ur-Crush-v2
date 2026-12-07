const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const {
  computeHash,
  hammingDistance,
  normalizeThreshold,
  extractImageUrls,
  loadScamImages,
  getReferenceCount,
  getReferenceHashes,
  checkMessageForScams
} = require('./index');
const {
  DEFAULT_WARNING_MESSAGE,
  pickWarningTemplate,
  renderWarning
} = require('./warning');
const { parseSetting, defaults } = require('../../data/settings');

const REFERENCE_DIR = path.join(__dirname, '..', '..', 'hacked-id-images');

function gradient(direction) {
  const vector = direction === 'horizontal' ? 'x1="0" y1="0" x2="1" y2="0"' : 'x1="0" y1="0" x2="0" y2="1"';
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="90" height="80">` +
      `<defs><linearGradient id="g" ${vector}>` +
      `<stop offset="0" stop-color="#000"/><stop offset="1" stop-color="#fff"/>` +
      `</linearGradient></defs><rect width="90" height="80" fill="url(#g)"/></svg>`
  );
}

test('hashes are stable and distance is zero for the same image', async () => {
  const hash = await computeHash(gradient('horizontal'));
  assert.equal(hash.length, 16);
  assert.equal(await computeHash(gradient('horizontal')), hash);
  assert.equal(hammingDistance(hash, hash), 0);
});

test('different layouts produce different hashes', async () => {
  const horizontal = await computeHash(gradient('horizontal'));
  const vertical = await computeHash(gradient('vertical'));
  assert.ok(hammingDistance(horizontal, vertical) > 12);
});

test('thresholds are clamped to the supported range', () => {
  assert.equal(normalizeThreshold('10'), 10);
  assert.equal(normalizeThreshold(-5), 0);
  assert.equal(normalizeThreshold(999), 32);
  assert.equal(normalizeThreshold('nope'), 12);
});

test('image URLs are found in attachments, embeds and text', () => {
  const message = {
    attachments: new Map([
      ['a', { contentType: 'image/png', url: 'https://cdn.discordapp.com/a.png' }],
      ['b', { contentType: 'video/mp4', url: 'https://cdn.discordapp.com/b.mp4' }]
    ]),
    embeds: [{ image: { url: 'https://cdn.discordapp.com/c.jpg' } }],
    content: 'see https://example.com/d.webp and https://example.com/page'
  };

  assert.deepEqual(extractImageUrls(message).sort(), [
    'https://cdn.discordapp.com/a.png',
    'https://cdn.discordapp.com/c.jpg',
    'https://example.com/d.webp'
  ]);
});

test('reference images load and match themselves', async () => {
  const entries = await loadScamImages();
  assert.ok(entries.length > 0);
  assert.equal(getReferenceCount(), entries.length);

  const file = path.join(REFERENCE_DIR, entries[0].file);
  const hash = await computeHash(file);
  assert.equal(hammingDistance(hash, entries[0].hash), 0);
});

test('a message containing a reference screenshot is detected', async () => {
  await loadScamImages();
  const file = path.join(REFERENCE_DIR, getReferenceHashes()[0].file);

  const message = {
    attachments: new Map([['a', { contentType: 'image/jpeg', url: file }]]),
    embeds: [],
    content: ''
  };

  const match = await checkMessageForScams(message, 12);
  assert.ok(match);
  assert.equal(match.isScam, true);
  assert.equal(match.minDistance, 0);
});

test('messages without images are ignored', async () => {
  const message = { attachments: new Map(), embeds: [], content: 'just text' };
  assert.equal(await checkMessageForScams(message, 12), null);
});

test('scam settings default and parse correctly', () => {
  assert.equal(defaults().scamDetectEnabled, true);
  assert.equal(defaults().scamDetectWarningEnabled, true);
  assert.equal(defaults().scamDetectWarningLifetimeSeconds, 5);
  assert.deepEqual(defaults().scamDetectMessages, []);
  assert.equal(parseSetting('scamDetectPunishment', 'timeout'), 'timeout');
  assert.throws(() => parseSetting('scamDetectPunishment', 'nuke'));
  assert.throws(() => parseSetting('scamDetectMessages', 'hello'));
});

test('warning templates fall back to the default text', () => {
  assert.equal(pickWarningTemplate([]), DEFAULT_WARNING_MESSAGE);
  assert.equal(pickWarningTemplate(undefined), DEFAULT_WARNING_MESSAGE);
  assert.equal(pickWarningTemplate(['  ']), DEFAULT_WARNING_MESSAGE);

  const template = 'Scam removed. {action}';
  assert.equal(pickWarningTemplate([template]), template);
  assert.equal(renderWarning(template, { userId: '123', outcome: 'Member kicked' }), 'Scam removed. Member kicked');
  assert.equal(
    renderWarning('{user} posted a scam', { userId: '123', outcome: '' }),
    '<@123> posted a scam'
  );
});
