const test = require('node:test');
const assert = require('node:assert/strict');
const { definitions, defaults, parseSetting } = require('./settings');
const { formatValue } = require('../utils/format');

test('tempVc defaults are defined and total definitions stay <= 25 for /config choices', () => {
  const d = defaults();
  assert.equal(d.tempVcEnabled, false);
  assert.equal(d.tempVcHubChannelId, null);
  assert.equal(d.tempVcCategoryId, null);
  assert.equal(d.tempVcNameTemplate, "{user}'s VC");
  assert.equal(d.tempVcDefaultUserLimit, 0);
  assert.equal(d.tempVcLogChannelId, null);
  assert.ok(Object.keys(definitions).length <= 25);
});

test('parseSetting validates string and bounded integer number settings', () => {
  assert.equal(parseSetting('tempVcNameTemplate', "  {user}'s Lounge  "), "{user}'s Lounge");
  assert.throws(() => parseSetting('tempVcNameTemplate', '   '), /cannot be empty/i);
  assert.throws(() => parseSetting('tempVcNameTemplate', 'a'.repeat(101)), /100/);

  assert.equal(parseSetting('tempVcDefaultUserLimit', '0'), 0);
  assert.equal(parseSetting('tempVcDefaultUserLimit', '12'), 12);
  assert.equal(parseSetting('tempVcDefaultUserLimit', '99'), 99);
  assert.throws(() => parseSetting('tempVcDefaultUserLimit', '-1'), /between 0 and 99/i);
  assert.throws(() => parseSetting('tempVcDefaultUserLimit', '100'), /between 0 and 99/i);
  assert.throws(() => parseSetting('tempVcDefaultUserLimit', '5.5'), /whole number/i);
  assert.throws(() => parseSetting('tempVcDefaultUserLimit', '   '), /must be a number/i);
});

test('formatValue renders *CategoryId as a channel mention', () => {
  assert.equal(formatValue('123456789012345678', 'tempVcCategoryId'), '<#123456789012345678>');
  assert.equal(formatValue('123456789012345678', 'tempVcHubChannelId'), '<#123456789012345678>');
  assert.equal(formatValue(0, 'tempVcDefaultUserLimit'), '0');
});
