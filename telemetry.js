// Тонкий wrapper над telemetry-worker.js (Windows + real iRSDK) і mock-петлею
// (Mac/Linux або IRACING_MOCK=1). Уся важка логіка (детекція, smoothing) —
// у lib/telemetry-core.js. SDK-init + polling — у telemetry-worker.js,
// бо waitForData(16) — блокуючий native call, і тримати його у main thread
// Electron'а starve'ить cursor-forwarding overlay'я (P0: 144Hz → ~30Hz).
//
// Контракт експорту: re-export усіх pure-helpers з lib/telemetry-core.js,
// щоб старі importи (`require('./telemetry')` у tests/, в main.js) не зламались.

const { Worker } = require('node:worker_threads');
const path = require('node:path');
const core = require('./lib/telemetry-core');

let worker = null;
let mockTimer = null;
let onUpdate = null;
let onIrsdkError = null;
let onFieldsFirstSeen = null;
let onDiag = null;
let onWorkerSendError = null;  // (label, err) — main маршрутить у logRuntimeError
let appVersion = null;  // отримуємо з main через opts; пробрасуємо у worker як workerData
let getConfig = () => ({ carLength: core.FALLBACK_CAR_LENGTH, searchRangeFactor: core.FALLBACK_SEARCH_FACTOR });
let irsdkLoadError = null;

// Mock-локальний state — окремо від worker-state, бо mock крутиться у main.
let mockSideEntered = { left: null, right: null };

function getIrsdkLoadError() {
  return irsdkLoadError;
}

// Підпис: startTelemetry(cb, cfgProvider, errorCb, opts?)
//   opts.onFieldsFirstSeen(keysSorted) — викликається ОДИН РАЗ, на першому
//     реальному (не mock) Telemetry-кадрі від iRSDK (через worker → main).
//   opts.onDiag(line) — діагностичний канал: boot/transitions/heartbeat.
function startTelemetry(cb, cfgProvider, errorCb, opts) {
  onUpdate = cb;
  if (typeof cfgProvider === 'function') getConfig = cfgProvider;
  if (typeof errorCb === 'function') onIrsdkError = errorCb;
  if (opts && typeof opts.onFieldsFirstSeen === 'function') onFieldsFirstSeen = opts.onFieldsFirstSeen;
  if (opts && typeof opts.onDiag === 'function') onDiag = opts.onDiag;
  if (opts && typeof opts.onWorkerSendError === 'function') onWorkerSendError = opts.onWorkerSendError;
  if (opts && typeof opts.appVersion === 'string') appVersion = opts.appVersion;

  // Безпечний доступ: на деяких target-платформах process.env / process.platform
  // можуть бути undefined у певних фазах ініціалізації Electron.
  const proc = globalThis.process;
  const env = (proc && proc.env) || {};
  const isMockForced = env.IRACING_MOCK === '1';
  const isWindows = proc && proc.platform === 'win32';

  // Не-Windows або примусовий mock → mock-петля у main thread'і. Mock не
  // блокує main, тому виносити його у worker сенсу немає.
  if (isMockForced || !isWindows) {
    irsdkLoadError = null;
    startMockLoop();
    return;
  }

  // Windows + real iRSDK → spawn worker. Уся blocking-робота — там.
  // workerData передає appVersion, щоб worker'ський [boot]-діаг включав версію.
  try {
    worker = new Worker(path.join(__dirname, 'telemetry-worker.js'), {
      workerData: { appVersion },
    });
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    irsdkLoadError = msg;
    onIrsdkError?.(msg);
    onDiag?.(`[worker-spawn-error] ${msg}`);
    onUpdate?.({ connected: false, irsdkError: msg });
    return;
  }

  worker.on('message', (msg) => {
    if (!msg || typeof msg !== 'object') return;
    switch (msg.type) {
      case 'telemetry':
        onUpdate?.(msg.payload);
        break;
      case 'diag':
        onDiag?.(msg.payload);
        break;
      case 'fields':
        onFieldsFirstSeen?.(msg.payload);
        break;
      case 'irsdkError': {
        irsdkLoadError = msg.payload;
        onIrsdkError?.(msg.payload);
        // Windows non-mock guard: якщо iRSDK не завантажився — емітимо
        // одиничний disconnect з причиною, mock НЕ запускаємо. Юзер встановив
        // на Windows і очікує реальної телеметрії, не тихого mock-фолбеку.
        onUpdate?.({ connected: false, irsdkError: msg.payload });
        break;
      }
      default:
        break;
    }
  });

  worker.on('error', (err) => {
    const msg = err && err.message ? err.message : String(err);
    onDiag?.(`[worker-error] ${msg}`);
    onUpdate?.({ connected: false, irsdkError: 'Worker crashed: ' + msg });
  });

  worker.on('exit', (code) => {
    if (code !== 0) {
      onDiag?.(`[worker-exit] code=${code}`);
      onUpdate?.({ connected: false, irsdkError: `Worker exited with code ${code}` });
    }
    worker = null;
  });

  // Початковий config — щоб worker мав carLength/searchRangeFactor одразу.
  try {
    worker.postMessage({ type: 'config', payload: workerConfig(getConfig()) });
  } catch (err) { onWorkerSendError?.('telemetry: initial config postMessage', err); }
}

// Лише те, що потрібно worker'у.
function workerConfig(cfg) {
  const { carLength, searchRangeFactor, showDriverCount, diagnosticLogs } = cfg;
  return { carLength, searchRangeFactor, showDriverCount, diagnosticLogs };
}

// updateConfig: викликається з main.js при кожній зміні конфігу
// (broadcastConfigChanged). Pushes carLength/searchRangeFactor у worker, щоб
// детекція реагувала на зміну Детекція-секції без рестарту телеметрії.
function updateConfig(cfg) {
  if (!worker || !cfg) return;
  try {
    worker.postMessage({ type: 'config', payload: workerConfig(cfg) });
  } catch (err) { onWorkerSendError?.('telemetry: updateConfig postMessage', err); }
}

// Просимо worker зупинитись і чекаємо на його вихід (зазвичай < 50 мс).
// terminate() тут не можна: якщо worker саме у native waitForData, N-API кидає
// fatal error і валить увесь процес.
const STOP_TIMEOUT_MS = 1000;
function stopTelemetry() {
  if (mockTimer) {
    clearInterval(mockTimer);
    mockTimer = null;
  }
  if (!worker) return Promise.resolve();
  const w = worker;
  worker = null;
  return new Promise((resolve) => {
    w.once('exit', () => resolve());
    setTimeout(resolve, STOP_TIMEOUT_MS);
    w.postMessage({ type: 'shutdown' });
  });
}

// ----- Mock-петля для розробки на Mac/Linux або без iRacing -----
//
// Залишається у main thread'і: setInterval тут не блокуючий, тому cursor-проблеми
// (P0 — причина worker-винесення) у mock-режимі немає. Винесення mock-у в worker
// додало б тільки overhead без виграшу.
function startMockLoop() {
  let t = 0;

  mockTimer = setInterval(() => {
    t += 0.05;

    const phasePeriod = (t * 0.5) % 4;
    let lr;
    if (phasePeriod < 1)      lr = core.LR.Clear;
    else if (phasePeriod < 2) lr = core.LR.CarLeft;
    else if (phasePeriod < 3) lr = core.LR.CarLeftRight;
    else                      lr = core.LR.CarRight;

    // Per-side mock-сигнали: різні фази/амплітуди, щоб у 3-wide бари
    // НЕ заповнювалися однаково (демонстрація side-attribution у dev).
    const overlapLeft  = (Math.sin(t * 1.5) + 1) / 2;
    const overlapRight = (Math.sin(t * 1.7 + 1.0) + 1) / 2;
    const phaseLeft  = Math.sin(t * 0.4) > 0 ? 1 : -1;
    const phaseRight = Math.cos(t * 0.4) > 0 ? 1 : -1;
    const closingRate = Math.sin(t * 0.8) * 2.5;
    const carLen = (getConfig().carLength) || core.FALLBACK_CAR_LENGTH;
    const deltaLeftMeters  = (1 - overlapLeft)  * carLen * phaseLeft;
    const deltaRightMeters = (1 - overlapRight) * carLen * phaseRight;
    // Backward-compat overlap/phase/deltaMeters: беремо ту сторону, що активна
    // зараз (для діагностики у settings-вікні).
    const overlap = lr === core.LR.CarRight ? overlapRight : overlapLeft;
    const phaseSign = lr === core.LR.CarRight ? phaseRight : phaseLeft;
    const deltaMeters = lr === core.LR.CarRight ? deltaRightMeters : deltaLeftMeters;

    const hasLeft  = lr === core.LR.CarLeft  || lr === core.LR.CarLeftRight;
    const hasRight = lr === core.LR.CarRight || lr === core.LR.CarLeftRight;

    const now = Date.now();
    const sideTimeLeft  = core.trackSideEntered(mockSideEntered, 'left',  hasLeft,  now);
    const sideTimeRight = core.trackSideEntered(mockSideEntered, 'right', hasRight, now);

    onUpdate && onUpdate({
      connected: true,
      mock: true,
      onTrack: true,
      lr,
      overlap,
      closingRate,
      phase: phaseSign,
      deltaMeters,
      overlapLeft,
      overlapRight,
      phaseLeft,
      phaseRight,
      deltaLeftMeters,
      deltaRightMeters,
      sideTime: {
        left:  sideTimeLeft  / 1000,
        right: sideTimeRight / 1000,
      },
      hasLeft,
      hasRight,
      twoLeft: lr === core.LR.CarLeftRight,
      twoRight: false,
      threeWide: lr === core.LR.CarLeftRight,
      driverCount: null,    // mock — немає CarIdxTrackSurface
    });
  }, 50);
}

// Експорти: re-export pure helpers з core (щоб tests/ не міняли import path),
// плюс worker-керуючі функції startTelemetry / stopTelemetry / updateConfig.
module.exports = {
  // Lifecycle
  startTelemetry,
  stopTelemetry,
  updateConfig,
  // Public getters
  getIrsdkLoadError,
  // Re-exports з core (для тестів і будь-яких external imports)
  LR: core.LR,
  findNearestCar: core.findNearestCar,
  findNearestCars: core.findNearestCars,
  clamp01: core.clamp01,
  parseTrackLength: core.parseTrackLength,
  pushHistory: core.pushHistory,
  computeClosingRate: core.computeClosingRate,
  pruneStaleHistory: core.pruneStaleHistory,
  trackSideEntered: core.trackSideEntered,
  computeDriverCount: core.computeDriverCount,
};
