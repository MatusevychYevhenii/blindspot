const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLogStore, LIMITS } = require('../lib/log-store');

const today = new Date().toISOString().slice(0, 10);
function setup(t, limits) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blindspot-logs-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const put = (name, size, daysAgo) => {
    fs.writeFileSync(path.join(dir, name), 'x'.repeat(size));
    const at = Date.now() / 1000 - daysAgo * 86400;
    fs.utimesSync(path.join(dir, name), at, at);
  };
  const names = () => fs.readdirSync(dir).sort();
  const total = () => names().reduce((n, f) => n + fs.statSync(path.join(dir, f)).size, 0);
  return { dir, put, names, total, store: createLogStore(dir, limits) };
}

test('межа не перевищується ні після жодного запису, скільки б не писали', (t) => {
  const { dir, store, total, names } = setup(t, { total: 5000, stem: 1000, part: 500, line: 200 });
  const stems = ['spotter-events', 'irsdk-diagnostics', 'runtime-errors', 'irsdk-fields', 'irsdk-load-errors', 'future-log'];
  let peak = 0;
  for (let i = 0; i < 3000; i++) {
    store.append(stems[i % stems.length], `${i} ${'я'.repeat(i % 60)}\n`);
    peak = Math.max(peak, total());
  }
  assert.ok(peak <= 5000, `peak ${peak}`);
  const last = names().filter((f) => f.startsWith('future-log')).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('');
  assert.match(last, /2999 /, 'найновіший рядок на місці');
});

test('балакучий лог не витісняє помилки', (t) => {
  const { dir, store, total } = setup(t, { total: 5000, stem: 1000, part: 500 });
  store.append('runtime-errors', 'important\n');
  for (let i = 0; i < 2000; i++) store.append('spotter-events', `line ${i}\n`);
  assert.equal(fs.readFileSync(path.join(dir, `runtime-errors-${today}.log`), 'utf8'), 'important\n');
  assert.ok(total() <= 1010);
});

test('старт: величезні, старі й недатовані логи попередніх версій вкладаються в межу', (t) => {
  const { store, put, names, total } = setup(t);
  put('race-state-2026-12-30.log', 9 * 1024 * 1024, 1);
  put('fuel-events-2026-05-12.log', 100, 200);
  put('irsdk-load-errors.log', 600 * 1024, 3);
  put(`spotter-events-${today}.log`, 700 * 1024, 0);
  put('notes.txt', 100, 300);
  store.clean();
  assert.deepEqual(names(), ['irsdk-load-errors.log', 'notes.txt', `spotter-events-${today}.log`]);
  store.append('spotter-events', 'next\n');
  assert.ok(total() <= LIMITS.total);
  assert.ok(names().includes(`spotter-events-${today}.2.log`), 'завеликий файл більше не росте');
});

test('багато дрібних старих файлів теж рахуються', (t) => {
  const { store, put, names, total } = setup(t, { total: 1000 });
  for (let i = 0; i < 30; i++) put(`old${i}-2026-12-2${i % 10}.log`, 100, 1 + i / 100);
  store.append('spotter-events', 'x'.repeat(100));
  assert.ok(total() <= 1000);
  assert.ok(names().includes('old0-2026-12-20.log') && !names().includes('old29-2026-12-29.log'), 'першими зникають найстаріші');
});

test('файл, який не видаляється, не дає перевищити межу', (t) => {
  const { store, put, total } = setup(t, { total: 1000 });
  put('locked.log', 990, 1);
  t.mock.method(fs, 'unlinkSync', () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); });
  store.append('spotter-events', 'x'.repeat(100));
  assert.equal(total(), 990);
});

test('перезапуск дописує в той самий файл; довгий рядок обрізається; видалена папка повертається', (t) => {
  const { dir, store, names } = setup(t);
  store.append('a', 'one\n');
  createLogStore(dir).append('a', 'two\n');
  assert.equal(fs.readFileSync(path.join(dir, `a-${today}.log`), 'utf8'), 'one\ntwo\n');
  store.append('b', 'я'.repeat(100000));
  assert.ok(fs.statSync(path.join(dir, `b-${today}.log`)).size <= LIMITS.line + 10);
  fs.rmSync(dir, { recursive: true });
  assert.throws(() => store.append('a', 'lost\n'));
  store.append('a', 'back\n');
  assert.deepEqual(names(), [`a-${today}.log`]);
});
