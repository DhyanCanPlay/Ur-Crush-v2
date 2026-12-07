const test = require('node:test');
const assert = require('node:assert');
const { parseDuration, formatDuration } = require('./duration');

test('bare numbers use the default unit', () => {
  assert.equal(parseDuration('30', 'm'), 1800);
  assert.equal(parseDuration('30', 's'), 30);
  assert.equal(parseDuration(' 0 ', 's'), 0);
});

test('units are accepted in short and long form', () => {
  assert.equal(parseDuration('45s'), 45);
  assert.equal(parseDuration('45 sec'), 45);
  assert.equal(parseDuration('10m'), 600);
  assert.equal(parseDuration('10 min'), 600);
  assert.equal(parseDuration('2h'), 7200);
  assert.equal(parseDuration('2 hours'), 7200);
  assert.equal(parseDuration('1d'), 86400);
  assert.equal(parseDuration('3 days'), 259200);
  assert.equal(parseDuration('1w'), 604800);
  assert.equal(parseDuration('2 weeks'), 1209600);
  assert.equal(parseDuration('1 month'), 2592000);
  assert.equal(parseDuration('1.5h'), 5400);
});

test('invalid durations return null', () => {
  assert.equal(parseDuration(''), null);
  assert.equal(parseDuration('soon'), null);
  assert.equal(parseDuration('-5m'), null);
  assert.equal(parseDuration('10 lightyears'), null);
  assert.equal(parseDuration(30), null);
});

test('durations format back into short labels', () => {
  assert.equal(formatDuration(45), '45s');
  assert.equal(formatDuration(600), '10m');
  assert.equal(formatDuration(7200), '2h');
  assert.equal(formatDuration(604800), '7d');
  assert.equal(formatDuration(0), '0s');
});
