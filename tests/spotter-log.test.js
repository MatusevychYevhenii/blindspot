const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createSpotterLog } = require('../lib/spotter-log');

const base = { connected: true, onTrack: true, lr: 1, hasLeft: false, hasRight: false, frameGapMs: 17 };
const left = { ...base, lr: 2, hasLeft: true, overlapLeft: 0.6, phaseLeft: 1, deltaLeftMeters: 1.88 };

test('відстань, заливка і підсумок однієї події', () => {
  const log = createSpotterLog();
  assert.deepEqual(log.update(base, 0), ['[startup] spotter-events log started', 'connected: undefined → true', 'onTrack: undefined → true', 'lr: undefined → 1']);
  assert.deepEqual(log.update(base, 17), []);
  assert.deepEqual(log.update(left, 34), ['lr: 1 → 2', 'bars: left 60% from top, +1.88 m']);
  assert.deepEqual(log.update({ ...left, overlapLeft: 0.9, deltaLeftMeters: -0.47, phaseLeft: -1, frameGapMs: 41 }, 75), []);
  assert.deepEqual(log.update(base, 164), ['lr: 2 → 1', 'bars: off after 0.13 s, nearest 0.47 m, max fill 90%, striped 0.00 s, longest frame gap 41 ms']);
});

test('поки машина поруч — рядок двічі на секунду, а не щокадру', () => {
  const log = createSpotterLog();
  let lines = 0;
  for (let i = 0; i < 600; i++) lines += log.update(left, i * 1000 / 60).filter((l) => l.startsWith('bars')).length;
  assert.ok(lines >= 19 && lines <= 21, String(lines));
});

test('смугастий режим видно окремо, з тривалістю', () => {
  const log = createSpotterLog();
  const striped = { ...base, lr: 4, hasLeft: true, hasRight: true, sidesUnknown: true, deltaMeters: -2, overlapLeft: 0, overlapRight: 0 };
  assert.equal(log.update(striped, 0).at(-1), 'bars: left STRIPED | right STRIPED | nearest -2.00 m');
  log.update(striped, 200);
  assert.equal(log.update(left, 300).at(-1), 'bars: left 60% from top, +1.88 m');
  assert.match(log.update({ connected: false }, 400).at(-1), /off after 0\.40 s, nearest 1\.88 m, max fill 60%, striped 0\.30 s/);
});

test('після reset лог починається заново', () => {
  const log = createSpotterLog();
  log.update(left, 0);
  log.reset();
  assert.equal(log.update(left, 1).at(-1), 'bars: left 60% from top, +1.88 m');
});

test('моделі й довжини двох машин видно в рядку бара', () => {
  const cars = { own: { path: 'a', length: 4.2, known: true }, near: null, left: { path: 'bmwm4gt3', length: 5, known: true }, right: null };
  assert.equal(createSpotterLog().update({ ...left, cars }, 0).at(-1), 'bars: left 60% from top, +1.88 m, bmwm4gt3 5.00 m, empty at 4.60 m');
});
