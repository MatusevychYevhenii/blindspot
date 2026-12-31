const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Worker } = require('node:worker_threads');
const { createSupervisor, RESTART_DELAYS_MS, STABLE_MS, HUNG_MS } = require('../lib/worker-supervisor');

function setup() {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const workers = [];
  const statuses = [];
  const messages = [];
  const sup = createSupervisor({
    spawn() {
      const w = new EventEmitter();
      w.postMessage = (m) => { w.posted = m; };
      workers.push(w);
      return w;
    },
    onMessage: (m) => messages.push(m),
    onStatus: (s, e) => statuses.push([s, e]),
  });
  sup.start();
  // Крок 250 мс, як у справжнього таймера нагляду.
  const wait = (ms) => { for (let t = 0; t < ms; t += 250) mock.timers.tick(250); };
  const crash = (msg) => { workers.at(-1).emit('error', new Error(msg)); workers.at(-1).emit('exit', 1); };
  return { sup, workers, statuses, messages, wait, crash };
}
const bars = { type: 'telemetry', payload: { connected: true, hasLeft: true } };

test('падіння → перезапуск із паузами, після ліміту — failed', (t) => {
  t.after(() => mock.timers.reset());
  const { workers, statuses, wait, crash } = setup();
  for (const delay of RESTART_DELAYS_MS) {
    const before = workers.length;
    crash('boom');
    assert.deepEqual(statuses.at(-1), ['restarting', 'boom']);
    wait(delay - 250);
    assert.equal(workers.length, before, 'раніше паузи не стартує');
    wait(250);
    assert.equal(workers.length, before + 1);
  }
  crash('boom');
  assert.deepEqual(statuses.at(-1), ['failed', 'boom']);
  const total = workers.length;
  wait(120000);
  assert.equal(workers.length, total, 'після failed спроб немає');
});

test('довга стабільна робота скидає лічильник падінь', (t) => {
  t.after(() => mock.timers.reset());
  const { workers, statuses, wait, crash } = setup();
  for (let i = 0; i < RESTART_DELAYS_MS.length * 2; i++) {
    for (let s = 0; s < STABLE_MS; s += 1000) { workers.at(-1).emit('message', { type: 'telemetry', payload: {} }); wait(1000); }
    crash('rare');
    wait(RESTART_DELAYS_MS[0]);
  }
  assert.ok(statuses.every(([s]) => s === 'restarting'));
});

test('бар на екрані, а worker мовчить → stale один раз; довга тиша → failed; ожив → running', (t) => {
  t.after(() => mock.timers.reset());
  const { workers, statuses, wait } = setup();
  workers[0].emit('message', bars);
  wait(250);
  assert.equal(statuses.length, 0);
  wait(1000);
  assert.deepEqual(statuses, [['stale', null]]);
  wait(HUNG_MS);
  assert.equal(statuses.at(-1)[0], 'failed');
  assert.equal(workers.length, 1, 'другий worker поруч із завислим не стартує');
  workers[0].emit('message', bars);
  assert.equal(statuses.at(-1)[0], 'running');
});

test('без бара секундна тиша між heartbeat — норма', (t) => {
  t.after(() => mock.timers.reset());
  const { workers, statuses, wait } = setup();
  for (let i = 0; i < 20; i++) { workers[0].emit('message', { type: 'telemetry', payload: { connected: false } }); wait(1000); }
  assert.deepEqual(statuses, []);
});

test('iRSDK не завантажився → failed без перезапусків', (t) => {
  t.after(() => mock.timers.reset());
  const { workers, statuses, messages, wait } = setup();
  workers[0].emit('message', { type: 'irsdkError', payload: 'no module' });
  wait(60000);
  assert.deepEqual(statuses, [['failed', 'no module']]);
  assert.equal(messages.length, 1);
  assert.equal(workers.length, 1);
});

test('stop: вихід на прохання не вважається падінням', async (t) => {
  t.after(() => mock.timers.reset());
  const { sup, workers, statuses } = setup();
  const stopped = sup.stop(1000);
  assert.deepEqual(workers[0].posted, { type: 'shutdown' });
  workers[0].emit('exit', 0);
  await stopped;
  assert.deepEqual(statuses, []);
});

test('справжній Worker: падає, перезапускається і знову шле дані', async () => {
  let n = 0;
  const statuses = [];
  const got = Promise.withResolvers();
  const sup = createSupervisor({
    spawn: () => new Worker(n++ === 0
      ? 'throw new Error("first run")'
      : 'const { parentPort: p } = require("node:worker_threads"); p.on("message", () => p.close()); p.postMessage({ type: "telemetry", payload: { ok: 1 } })',
    { eval: true }),
    onMessage: got.resolve,
    onStatus: (s, e) => statuses.push([s, e]),
  });
  sup.start();
  assert.deepEqual((await got.promise).payload, { ok: 1 });
  assert.deepEqual(statuses, [['restarting', 'first run']]);
  await sup.stop(1000);
});
