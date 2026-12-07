const test = require('node:test');
const assert = require('node:assert');
const { scoreScamText } = require('./phrases');

test('the giveaway template is recognised', () => {
  const text = `
    MrBeast @MrBeast
    I am pleased to announce the launch of my own cryptocurrency casino
    linked to our recent launch of the Vyro project! To celebrate this big event, I
    am giving away $2,500 to everyone who registers, and you can withdraw the
    bonus immediately.
    How to claim your reward:
    1. Go to hero[.]win
    2. Enter the special promo code: KITE
    3. Receive your $2,500 bonus - play or withdraw.
    This post will be deleted an hour after publication, so only the fastest will
    find out about the bonus!
  `;

  const result = scoreScamText(text);
  assert.equal(result.isScam, true);
  assert.ok(result.score >= 10, `score was ${result.score}`);
});

test('gaveaway wording with a different creator still matches', () => {
  const text = `
    Andrew Tate @Cobratate
    giving away $5000 to everyone who registers
    how to claim your reward
    enter the special promo code: TATE
    this post will be deleted soon
  `;

  const result = scoreScamText(text);
  assert.equal(result.isScam, true);
});

test('one-character OCR slips are tolerated', () => {
  const result = scoreScamText('How to claim your rewerd\nThis post will be delted');
  assert.equal(result.isScam, true);
});

test('ordinary giveaway chat does not match', () => {
  const text = `
    Hey everyone, giving away $50 steam keys in chat tonight.
    Register on the website if you want to join the tournament.
    Bonus points for the funniest clip.
  `;

  const result = scoreScamText(text);
  assert.equal(result.isScam, false);
});

test('normal conversation does not match', () => {
  const result = scoreScamText('lets play some games later, I will be on around 8pm');
  assert.equal(result.isScam, false);
  assert.equal(result.score, 0);
});

test('empty text never matches', () => {
  assert.equal(scoreScamText('').isScam, false);
  assert.equal(scoreScamText(undefined).isScam, false);
});
