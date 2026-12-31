// Справжній telemetry-worker + native irsdk проти FakeSim.cs. Лише Windows.
//   node tests/e2e/worker-e2e.js [шлях до кореня застосунку] [--measure-only] [--stuck-event]
const { Worker } = require('node:worker_threads');
const { spawn } = require('node:child_process');
const path = require('node:path');
const assert = require('node:assert/strict');

const measureOnly = process.argv.includes('--measure-only');
const stuckEvent = process.argv.includes('--stuck-event');
const root = path.resolve(process.argv.slice(2).find((a) => !a.startsWith('--')) || path.join(__dirname, '../..'));
const cs = path.join(__dirname, 'FakeSim.cs').replaceAll("'", "''");
const sim = spawn('pwsh', ['-NoProfile', '-Command',
  `$ErrorActionPreference='Stop'; Add-Type -TypeDefinition (Get-Content -Raw '${cs}'); [FakeSim]::Run($${stuckEvent})`],
{ stdio: ['ignore', 'pipe', 'inherit'] });

const events = [];
let started = false;
let cpu = null;
let worker = null;
let exitCode = null;
const probe = new SharedArrayBuffer(16);
const probed = new Float64Array(probe);

sim.stdout.on('data', () => {
  if (started) return;
  started = true;
  worker = new Worker(path.join(root, 'telemetry-worker.js'), {
    workerData: { appVersion: 'e2e', probe },
    execArgv: ['--require', path.join(__dirname, 'probe.js')],
  });
  worker.on('exit', (c) => { exitCode = c; });
  worker.on('message', (m) => events.push({ at: performance.now(), ...m }));
  worker.on('error', (e) => { console.error('worker crashed:', e); process.exit(1); });
  // Вікно вимірювання: 2..7 с усередині фази A, після прогріву.
  setTimeout(() => { cpu = { from: performance.now(), busy: probed[0], frames: probed[1] }; }, 2000);
  setTimeout(() => {
    cpu.to = performance.now();
    cpu.perFrame = (probed[0] - cpu.busy) / (probed[1] - cpu.frames);
    cpu.percent = (probed[0] - cpu.busy) / (cpu.to - cpu.from) * 100;
  }, 7000);
});

sim.on('exit', async (code) => {
  if (code !== 0 || !started) { console.error('fake sim failed, exit', code); process.exit(1); }
  const tel = events.filter((e) => e.type === 'telemetry');
  const window = tel.filter((e) => e.at >= cpu.from && e.at < cpu.to);
  const seconds = (cpu.to - cpu.from) / 1000;
  const gaps = window.slice(1).map((e, i) => e.at - window[i].at).sort((a, b) => a - b);
  console.log(`RESULT ${path.basename(root)}: ${(window.length / seconds).toFixed(1)} frames/s of 60, ` +
    `work ${cpu.perFrame.toFixed(2)} ms/frame = ${cpu.percent.toFixed(1)}% of one core, gap p95 ${gaps[Math.floor(gaps.length * 0.95)]?.toFixed(1)} ms, max ${gaps.at(-1)?.toFixed(1)} ms`);
  const diag = events.filter((e) => e.type === 'diag').map((e) => e.payload);
  const p = tel.map((e) => e.payload);
  const left = p.filter((x) => x.hasLeft);
  const right = p.filter((x) => x.hasRight);
  const range = (list, key) => [Math.min(...list.map((x) => x[key])), Math.max(...list.map((x) => x[key]))];
  console.log(`left n=${left.length} overlap=${range(left, 'overlapLeft')}; right n=${right.length} overlap=${range(right, 'overlapRight')}`);
  // terminate() посеред native-виклику валить увесь процес, тому просимо
  // worker зупинитись самому — так само робить stopTelemetry().
  worker.postMessage({ type: 'shutdown' });
  await new Promise((r) => setTimeout(r, 500));
  if (measureOnly) process.exit(0);

  console.log(diag.join('\n'));
  // Перехід через старт/фініш, float32 і native-читання: похибка до 1%.
  const near = (list, key, want) => list.every((x) => Math.abs(x[key] - want) < 0.01);
  // Довжини: гравець і суперник з таблиці, невідома модель — carLength (4.7 м).
  const { carLengthFor } = require(path.join(root, 'lib/car-lengths'));
  const own = carLengthFor('mx5 mx52016');
  const fill = (metres, other) => 1 - metres / ((own + other) / 2);
  const early = left.filter((x) => !x.cars.left.known);
  const later = left.filter((x) => x.cars.left.known);
  assert.ok(early.length > 60 && early.length < 270 && near(early, 'overlapLeft', fill(1.411, 4.7)), `phase A: length from settings until the model is known, ${early.length} frames`);
  assert.ok(later.length > 200 && near(later, 'overlapLeft', fill(1.411, carLengthFor('bmwm4gt3'))), 'phase A: both lengths from the table');
  assert.ok(diag.some((d) => d.startsWith('[cars] yours: mx5 mx52016') && d.includes('bmwm4gt3') && d.includes('not in the table 4.70 m (from settings)')), 'models and lengths are in the log');
  assert.ok(diag.filter((d) => /^\[(cars|session)\]/.test(d)).length < 10, 'session lines are logged only when they change');
  assert.ok(left.every((x) => x.phaseLeft === 1 && !x.hasRight), 'phase A: car ahead, left only');
  assert.ok(right.length > 100 && near(right, 'overlapRight', fill(2.35, 4.7)), 'phase B: unknown model on the right');
  assert.ok(right.every((x) => x.phaseRight === -1 && !x.hasLeft), 'phase B: car behind, right only');
  assert.equal(right.at(-1).driverCount.total, 59, 'pace car excluded');
  const lastLeft = p.lastIndexOf(left.at(-1));
  const firstRight = p.indexOf(right[0]);
  assert.ok(p.slice(lastLeft, firstRight).some((x) => x.connected === false), 'disconnect reported between sessions');
  // iRacing віддає 60 кадрів/с; таймери у worker'і навмисно грубі (probe.js).
  assert.ok(window.length / seconds > 58, `reads every frame, got ${(window.length / seconds).toFixed(1)}/s`);
  // Затик 120 мс непомітний, 700 мс гасить бари, але не рве з'єднання.
  const phaseA = p.slice(p.indexOf(left[0]), lastLeft);
  assert.ok(phaseA.every((x) => x.connected), 'a stall is not a disconnect');
  assert.ok(phaseA.some((x) => x.stale && !x.hasLeft), 'bars hidden while the data is stale');
  assert.equal(diag.filter((d) => d.includes('bars hidden')).length, 1, 'only the long stall hides the bars');
  const gap = Number(diag.find((d) => d.startsWith('[rate]'))?.match(/longest gap (\d+) ms/)?.[1]);
  assert.ok(gap >= 650 && gap < 1000, `the log names the 700 ms stall, got ${gap}`);
  assert.ok(Math.max(...right.map((x) => x.frameGapMs)) < 200, 'the gap between sessions is not a frame gap');
  assert.ok(!diag.some((d) => d.startsWith('[error]')), 'no poll errors');
  assert.equal(exitCode, 0, 'worker stops by itself on shutdown');
  console.log('e2e ok');
});
