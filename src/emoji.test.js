const test = require('node:test');
const assert = require('node:assert');
const emoji = require('./emoji');

function fakeEmoji(name, id) {
  return { name, id, toString: () => `<:${name}:${id}>` };
}

test('application emojis are used when the bot owns them', () => {
  emoji.applyEmojis(new Map([['111', fakeEmoji('ofa_shield', '111')]]), []);

  assert.equal(emoji.shield, '<:ofa_shield:111>');
  assert.equal(emoji.btn.shield, '111');
  // Not in the application set, so the built-in ID stays.
  assert.match(emoji.play, /^<:ofa_play:\d+>$/);
});

test('guild emojis fill in when the application has none', () => {
  const counts = emoji.applyEmojis(new Map(), [fakeEmoji('ofa_play', '222')]);

  assert.equal(emoji.play, '<:ofa_play:222>');
  assert.equal(emoji.btn.play, '222');
  assert.equal(counts.guild, 1);
});

test('unmatched emojis keep the built-in IDs, with no Unicode fallback', () => {
  emoji.applyEmojis(new Map(), []);

  for (const key of Object.keys(emoji.id)) {
    assert.match(emoji[key], new RegExp(`^<:ofa_${key}:\\d+>$`));
  }
});
