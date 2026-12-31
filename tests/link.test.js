const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makeLink, STALE_MS, LOST_MS } = require('../lib/link');

test('короткий затик гри не гасить бари і не рве з\'єднання', () => {
  const link = makeLink();
  assert.equal(link.frame(0), 'connected');
  for (let t = 16; t < STALE_MS; t += 16) assert.equal(link.miss(t, true), null);
  assert.equal(link.frame(STALE_MS), null);
  assert.equal(link.state, 'live');
});

test('довша пауза: спершу stale один раз, потім кадр повертає live без reconnect', () => {
  const link = makeLink();
  link.frame(0);
  assert.equal(link.miss(STALE_MS, true), 'stale');
  assert.equal(link.miss(STALE_MS + 16, true), null);
  assert.equal(link.frame(STALE_MS + 32), null);
  assert.equal(link.state, 'live');
});

test('iRacing закрито → lost одразу після stale-порогу; мовчить, але «живий» → lost пізніше', () => {
  const closed = makeLink();
  closed.frame(0);
  assert.equal(closed.miss(STALE_MS, false), 'lost');
  assert.equal(closed.miss(STALE_MS + 100, false), null);
  assert.equal(closed.frame(5000), 'connected');

  const silent = makeLink();
  silent.frame(0);
  silent.miss(STALE_MS, true);
  assert.equal(silent.miss(LOST_MS, true), 'lost');
});
