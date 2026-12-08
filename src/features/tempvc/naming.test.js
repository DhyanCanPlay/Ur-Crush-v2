const test = require('node:test');
const assert = require('node:assert/strict');

const {
  DEFAULT_NAME_TEMPLATE,
  MAX_CHANNEL_NAME_LENGTH,
  formatTempVcName,
  sanitizeChannelName
} = require('./naming');

test('exports expected defaults and limits', () => {
  assert.equal(DEFAULT_NAME_TEMPLATE, "{user}'s VC");
  assert.equal(MAX_CHANNEL_NAME_LENGTH, 100);
});

test('sanitizeChannelName trims, collapses CR/LF/tabs to single spaces, and returns null when blank', () => {
  assert.equal(sanitizeChannelName('  Chill Zone  '), 'Chill Zone');
  assert.equal(sanitizeChannelName('Line1\r\n\tLine2\n\nLine3'), 'Line1 Line2 Line3');
  assert.equal(sanitizeChannelName('   \r\n\t   '), null);
  assert.equal(sanitizeChannelName(''), null);
  assert.equal(sanitizeChannelName(null), null);
  assert.equal(sanitizeChannelName(undefined), null);
});

test('sanitizeChannelName clamps to 100 characters and trims trailing whitespace after clamping', () => {
  const long = 'a'.repeat(125);
  assert.equal(sanitizeChannelName(long), 'a'.repeat(100));

  const boundarySpace = `${'b'.repeat(99)}   tail`;
  assert.equal(sanitizeChannelName(boundarySpace), 'b'.repeat(99));
});

test('formatTempVcName substitutes {user} and {username} including multiple occurrences', () => {
  const member = {
    displayName: 'Prince',
    user: { username: 'prince_dev' }
  };

  assert.equal(
    formatTempVcName("{user}'s Lounge ({username}) - {user} [{username}]", member),
    "Prince's Lounge (prince_dev) - Prince [prince_dev]"
  );
});

test('formatTempVcName does not re-substitute tokens inside displayName', () => {
  const member = {
    displayName: 'Bob {username}',
    user: { username: 'bob99' }
  };

  assert.equal(formatTempVcName('{user} - {username}', member), 'Bob {username} - bob99');
});

test('formatTempVcName falls back to DEFAULT_NAME_TEMPLATE on blank template or blank formatted result', () => {
  const member = {
    displayName: 'Alice',
    user: { username: 'alice_u' }
  };

  assert.equal(formatTempVcName('', member), "Alice's VC");
  assert.equal(formatTempVcName('   \n\t  ', member), "Alice's VC");
  assert.equal(formatTempVcName(null, member), "Alice's VC");

  const blankDisplayMember = {
    displayName: '   ',
    user: { username: 'alice_u' }
  };
  assert.equal(formatTempVcName('{user}', blankDisplayMember), "alice_u's VC");
});

test('formatTempVcName clamps output to 100 characters', () => {
  const member = {
    displayName: 'X'.repeat(110),
    user: { username: 'x' }
  };

  const result = formatTempVcName("{user}'s VC", member);
  assert.equal(result.length, 100);
  assert.equal(result, 'X'.repeat(100));
});
