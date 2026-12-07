const test = require('node:test');
const assert = require('node:assert');
const emoji = require('./emoji');

test('every emoji is hardcoded as a custom Discord emoji', () => {
  for (const key of Object.keys(emoji.id)) {
    assert.match(emoji[key], new RegExp(`^<:ofa_${key}:\\d+>$`));
    assert.equal(emoji[key], `<:ofa_${key}:${emoji.id[key]}>`);
  }
});

test('button IDs match the emoji strings', () => {
  assert.equal(emoji.trash, `<:ofa_trash:${emoji.btn.trash}>`);
  assert.equal(emoji.btn.trash, '1573353290840801381');
});
