const { test } = require('node:test');
const assert = require('node:assert/strict');
const core = require('../lib/telemetry-core');
const { CARS, carLengthFor } = require('../lib/car-lengths');

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≈ ${b}`);
const SESSION = { WeekendInfo: { TrackLength: '5.00 km' } };
const CFG = { carLength: 4.7, carLengthByModel: true, searchRangeFactor: 1.5 };
const [SHORT, LONG] = ['mx5 mx52016', 'bmwm4gt3'];
const [S, L] = [carLengthFor(SHORT), carLengthFor(LONG)];

// Гравець — idx 0; інші машини на deltas метрів від нього.
const frame = (paths, deltas, lr = core.LR.CarLeft) => ({ values: {
  CarIdxLapDistPct: [0.5, ...deltas.map((d) => 0.5 + d / 5000)],
  CarIdxTrackSurface: [3, ...deltas.map(() => 3)],
  CarLeftRight: lr, PlayerCarIdx: 0,
  carPaths: new Map(paths.map((p, i) => [i, p]).filter(([, p]) => p)),
} });
const run = (paths, deltas, cfg = CFG, lr) => core.process(frame(paths, deltas, lr), SESSION, core.makeState(), cfg);

test('таблиця: кожна довжина правдоподібна, кожна має джерело, ключі нормалізовані', () => {
  assert.ok(Object.keys(CARS).length > 30);
  for (const [key, [mm, source]] of Object.entries(CARS)) {
    assert.match(key, /^[a-z0-9]+$/);
    assert.ok(Number.isInteger(mm) && mm > 2500 && mm < 6000, `${key}: ${mm}`);
    assert.match(source, /^https:\/\//, key);
    assert.doesNotMatch(source, /\.(ru|su)(\/|$)/, key);
  }
});

test('carLengthFor: пробіл, регістр і слеш у CarPath не заважають; чуже імʼя — null', () => {
  assert.equal(carLengthFor('MX5\\mx52016'), S);
  for (const p of ['some new car', '', null, undefined, 'constructor']) assert.equal(carLengthFor(p), null);
});

test('бар порожній на півсумі довжин і повний, коли машини поруч', () => {
  assert.ok(L > S);
  const edge = (S + L) / 2;
  near(run([SHORT, LONG], [edge / 2]).overlapLeft, 0.5);
  near(run([SHORT, LONG], [edge]).overlapLeft, 0);
  near(run([LONG, SHORT], [-edge / 2]).overlapLeft, 0.5); // байдуже, чия машина довша
  near(run([LONG, LONG], [L / 2]).overlapLeft, 0.5);
  assert.equal(run([SHORT, LONG], [0]).overlapLeft, 1);
});

test('невідома модель рахується з carLength, відома поруч — зі своєю довжиною', () => {
  const r = run(['new car', LONG], [1]);
  near(r.overlapLeft, 1 - 1 / ((4.7 + L) / 2));
  assert.deepEqual(r.cars.own, { path: 'new car', length: 4.7, known: false });
  assert.deepEqual(r.cars.left, { path: LONG, length: L, known: true });
  near(run([null, null], [1]).overlapLeft, 1 - 1 / 4.7);
});

test('вимкнена таблиця: довжина з налаштувань для всіх', () => {
  near(run([SHORT, LONG], [1], { ...CFG, carLengthByModel: false, carLength: 5.5 }).overlapLeft, 1 - 1 / 5.5);
});

test('3-wide: кожен бар має довжину своєї машини', () => {
  const state = core.makeState();
  const paths = [SHORT, LONG, SHORT];
  core.process(frame(paths, [1, 40]), SESSION, state, CFG);
  const r = core.process(frame(paths, [1, 1], core.LR.CarLeftRight), SESSION, state, CFG);
  near(r.overlapLeft, 1 - 1 / ((S + L) / 2));
  near(r.overlapRight, 1 - 1 / S);
});

test('дальність пошуку росте разом із довжиною машин', () => {
  const at = (paths) => run(paths, [1.5 * S + 0.1]).cars.left;
  assert.equal(at([SHORT, SHORT]), null);
  assert.equal(at([SHORT, LONG]).path, LONG);
});
