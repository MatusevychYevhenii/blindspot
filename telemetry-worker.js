// Worker thread для читання iRSDK. Винесено з main-процесу, бо
// irsdk.waitForData() — блокуючий native WaitForSingleObject.
//
// Архітектура:
//   main → Worker     { type:'config', payload:{ carLength, carLengthByModel, searchRangeFactor, showDriverCount, diagnosticLogs } }
//   main → Worker     { type:'shutdown' }
//   Worker → main     { type:'telemetry', payload:<process()-result | heartbeat> }
//   Worker → main     { type:'diag',      payload:'<line>' }
//   Worker → main     { type:'fields',    payload:[<sorted keys>] }
//   Worker → main     { type:'irsdkError', payload:'<message>' }
//
// SDK lifecycle (init / startSDK / stopSDK) повністю всередині worker'а.
// Файлові логи main пише сам, отримуючи 'diag'/'fields'/'irsdkError'.

const { parentPort, workerData } = require('node:worker_threads');
const core = require('./lib/telemetry-core');
const { keepDiagLine } = require('./lib/diag-line');
const { makeFrameReader } = require('./lib/frame-reader');
const { makeLink } = require('./lib/link');

// appVersion передається з main через workerData; включається у [boot]-діаг,
// щоб post-fact log analysis (irsdk-diagnostics) мав версію приложення поряд
// з electron/node/chrome/platform. null-safe — у тестах workerData може бути undefined.
const APP_VERSION = (workerData && typeof workerData.appVersion === 'string') ? workerData.appVersion : 'unknown';

let irsdk = null;
let reader = null;
let cfg = { carLength: core.FALLBACK_CAR_LENGTH, searchRangeFactor: core.FALLBACK_SEARCH_FACTOR };
const state = core.makeState();

// Diag state — переходи / first-frame guard.
let lastSessionStatus = null;
let framesReceivedCount = 0;
let lastLR = null;
let lastOnTrack = null;
let loggedFields = false;
let lastError = null;

// waitForData прокидається, щойно iRacing виклав кадр. Поки гра йде, перевіряємо
// ще й кожні 16 мс (мінімум native-модуля): сигнал може забрати інша програма.
const WAIT_LIVE_MS = 16;
const WAIT_IDLE_MS = 100;
// Повернулось швидше і без кадру — native не чекав. Один раз це норма: кадр узяли ще
// до очікування, а його сигнал лишився. Повторюється — пауза, щоб не крутити ядро;
// коротка, бо Windows розтягне її до свого кроку 15.6 мс, а кадр триває 16.7 мс.
const MIN_WAIT_MS = 5;
const SPIN_PAUSE_MS = 4;
let earlyMisses = 0;
const HEARTBEAT_MS = 1000;
const DIAG_HEARTBEAT_MS = 60000;
const RATE_LOG_MS = 60000;
const link = makeLink();
let heartbeatAt = 0;
let diagHeartbeatAt = 0;
let rate = { at: 0, frames: 0, gap: 0 };
let lastFrameAt = 0; // 0 = попереднього кадру в цьому з'єднанні не було

// Дані з session string читаємо лише коли змінилось з'єднання або SessionNum,
// а поки довжина траси невідома — раз на SESSION_RETRY_FRAMES кадрів. Пілоти
// заходять і міняють машини посеред сесії, тож оновлений рядок перечитуємо раз на
// SESSION_REREAD_MS, а коли поруч машина без моделі — раз на SESSION_UNKNOWN_MS.
// Pace-car CarIdx-и — Set, бо computeDriverCount робить .has(i) щокадру.
const SESSION_RETRY_FRAMES = 60;
const SESSION_REREAD_MS = 10000;
const SESSION_UNKNOWN_MS = 1000;
let lastSessionNum = null;
let sessionVersion = null;
let sessionReadAt = 0;
let lastSessionLine = '';
let lastCarsLine = '';
let playerIdx = null;
let unknownNear = false;
let sessionShim = null;            // { WeekendInfo: { TrackLength } } або null
let paceCarIdxSet = new Set();
let carPaths = new Map();         // CarIdx → CarPath

function readSession(now) {
  sessionVersion = irsdk.currDataVersion;
  sessionReadAt = now;
  // _sdk.getSessionData() віддає сирий рядок; публічний getSessionData()
  // щоразу парсить увесь YAML (див. lib/session.js).
  const s = core.parseSessionString(irsdk._sdk.getSessionData());
  sessionShim = s.trackLength ? { WeekendInfo: { TrackLength: s.trackLength } } : null;
  paceCarIdxSet = new Set(s.paceCarIdxs);
  carPaths = s.carPaths;
  const line = `[session] SessionNum=${lastSessionNum}, TrackName=${s.trackName || '?'}, TrackLength=${s.trackLength || '?'}, paceCarIdxs=[${s.paceCarIdxs.join(',')}]`;
  if (line !== lastSessionLine) post('diag', lastSessionLine = line);
  logCars();
}

// Моделі сесії й довжини, з якими рахується перекриття. Лише коли щось змінилось.
function logCars() {
  if (!carPaths.size) return;
  const text = (path) => {
    const c = core.describeCar(path, cfg);
    return `${c.path ?? 'model unknown'} ${c.length.toFixed(2)} m${c.known ? '' : ' (from settings)'}`;
  };
  const others = [...new Set([...carPaths].filter(([idx]) => !paceCarIdxSet.has(idx)).map(([, path]) => path))].sort();
  const line = `[cars] yours: ${text(carPaths.get(playerIdx))} | in session: ${others.map(text).join(', ')}`;
  if (line !== lastCarsLine) post('diag', lastCarsLine = line);
}

function post(type, payload) {
  if ((type === 'diag' || type === 'fields') && !keepDiagLine(payload, cfg.diagnosticLogs)) return;
  parentPort.postMessage({ type, payload });
}

// Підключено, але показувати поруч нікого.
function blankPayload(driverCount) {
  return { connected: true, onTrack: false, lr: core.LR.Off, overlap: 0, hasLeft: false, hasRight: false, driverCount };
}

function shutdown() {
  if (irsdk && typeof irsdk.stopSDK === 'function') {
    try { irsdk.stopSDK(); } catch (_) {} // eslint-disable-line no-empty -- SDK teardown best-effort; збій stopSDK не блокує shutdown
  }
  irsdk = null; // poll() більше не планує себе
  parentPort.close(); // більше нічого не тримає event loop — worker завершується сам
}

parentPort.on('message', (msg) => {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'config' && msg.payload && typeof msg.payload === 'object') {
    cfg = {
      carLength: msg.payload.carLength || core.FALLBACK_CAR_LENGTH,
      carLengthByModel: msg.payload.carLengthByModel,
      searchRangeFactor: msg.payload.searchRangeFactor || core.FALLBACK_SEARCH_FACTOR,
      showDriverCount: msg.payload.showDriverCount,
      diagnosticLogs: msg.payload.diagnosticLogs,
    };
    logCars();
    return;
  }
  if (msg.type === 'shutdown') {
    shutdown();
    return;
  }
});

// ---- Boot ----
//
// Будь-яка помилка тут — фатальна для worker'а: post irsdkError і не запускаємо
// poll-петлю. Main потім вирішить що з цим робити (на Windows non-mock — емітне
// одиничний {connected:false, irsdkError}; на Mac/Linux mock-петля живе у main).
try {
  const v = (globalThis.process && globalThis.process.versions) || {};
  const envInfo = (globalThis.process && globalThis.process.env) || {};
  post('diag', `[boot] blindspot v${APP_VERSION}, electron=${v.electron || '?'}, node=${v.node || '?'}, chrome=${v.chrome || '?'}, platform=${globalThis.process?.platform || '?'}, IRACING_MOCK=${envInfo.IRACING_MOCK || 'unset'}`);

  const { IRacingSDK } = require('irsdk-node');
  // autoEnableTelemetry вмикав би запис .ibt-файлів на диск (TelemCommand Start).
  // Живі дані йдуть через shared memory і цього не потребують.
  irsdk = new IRacingSDK({ autoEnableTelemetry: false });
  reader = makeFrameReader(irsdk);
  post('diag', '[boot] irsdk-node loaded successfully');

  const startResult = irsdk.startSDK();
  post('diag', `[boot] startSDK() returned ${startResult}, sessionStatusOK=${irsdk.sessionStatusOK}`);
} catch (err) {
  const msg = err && err.message ? err.message : String(err);
  post('irsdkError', msg);
  // Worker далі не робить нічого. main отримає irsdkError і обробить fallback.
  return;
}

// ---- Polling loop ----
//
// Жодного таймера між читаннями: ритм задає сам iRacing. SDK віддає лише найновіший
// кадр, а таймер Windows спрацьовує кроками до 15.6 мс, тож пауза в 16 мс тривала
// ~26 мс і губила третину кадрів. setImmediate лише дає обробити config і shutdown.
//
// ВАЖЛИВО: waitForData() має викликатись ПЕРШИМ. У @irsdk-node/native буфер _data
// алокується ЛІНИВО всередині waitForData() на першому успішному кадрі. До цього
// sessionStatusOK теж false, тож перевірка його наперед — вічне очікування.
function poll() {
  if (!irsdk) return;
  const started = performance.now();
  let gotFrame = false;
  try {
    gotFrame = irsdk.waitForData(link.state === 'lost' ? WAIT_IDLE_MS : WAIT_LIVE_MS);
    const now = performance.now();
    logSdkStatus();
    if (gotFrame) onFrame(now);
    else onMiss(now);
    if (gotFrame) lastError = null;
  } catch (e) {
    // Однакова помилка щокадру = один рядок у лозі, а не 60 за секунду. Бари
    // гасимо, щоб не показувати застарілий стан.
    const msg = e && e.message ? e.message : String(e);
    if (msg !== lastError) {
      lastError = msg;
      post('diag', `[error] poll tick: ${msg}`);
      post('telemetry', blankPayload(null));
    }
  }
  const early = !gotFrame && performance.now() - started < MIN_WAIT_MS;
  earlyMisses = early ? earlyMisses + 1 : 0;
  if (earlyMisses > 1) setTimeout(poll, link.state === 'lost' ? WAIT_IDLE_MS : SPIN_PAUSE_MS);
  else setImmediate(poll);
}

function logSdkStatus() {
  const currentStatus = irsdk.sessionStatusOK;
  if (currentStatus === lastSessionStatus) return;
  post('diag', `[transition] sessionStatusOK ${lastSessionStatus} -> ${currentStatus}`);
  lastSessionStatus = currentStatus;
}

function onMiss(now) {
  const event = link.miss(now, irsdk.sessionStatusOK);
  if (event === 'stale') {
    post('diag', `[transition] no frames, bars hidden (frame ${framesReceivedCount})`);
    post('telemetry', { ...blankPayload(null), stale: true });
  } else if (event === 'lost') {
    logRate(now);
    lastFrameAt = 0;
    post('diag', `[transition] iRacing disconnected (frame ${framesReceivedCount})`);
    // Скидаємо detection-state: history Map та sideEntered/sideAttr.
    core.preserveAcrossDisconnect(state);
    // Після reconnect це може бути інша траса — перечитуємо session string.
    lastSessionNum = null;
    sessionShim = null;
    paceCarIdxSet = new Set();
    carPaths = new Map();
    reader.reset();
    post('telemetry', { connected: false });
  }
  // Щосекунди озиваємось: main бачить, що worker живий, а settings — що SDK чекає.
  if (link.state !== 'live' && now - heartbeatAt >= HEARTBEAT_MS) {
    heartbeatAt = now;
    post('telemetry', link.state === 'lost' ? { connected: false, sdkLoaded: true } : { ...blankPayload(null), stale: true });
  }
  if (link.state === 'lost' && now - diagHeartbeatAt >= DIAG_HEARTBEAT_MS) {
    diagHeartbeatAt = now;
    post('diag', `[heartbeat] sessionStatusOK=${irsdk.sessionStatusOK}, dataVer=${irsdk.currDataVersion}, framesReceived=${framesReceivedCount}`);
  }
}

// Скільки кадрів дійшло і найдовша пауза між двома сусідніми.
function logRate(now) {
  if (now > rate.at) post('diag', `[rate] ${(rate.frames / (now - rate.at) * 1000).toFixed(1)} frames/s, longest gap ${Math.round(rate.gap)} ms, frames=${framesReceivedCount}, dataVer=${irsdk.currDataVersion}`);
  rate = { at: now, frames: 0, gap: 0 };
}

function onFrame(now) {
  framesReceivedCount++;
  if (link.frame(now) === 'connected') {
    post('diag', `[transition] iRacing connected, sessionStatusOK=${irsdk.sessionStatusOK}`);
    post('telemetry', { connected: true, lr: core.LR.Clear, overlap: 0, hasLeft: false, hasRight: false });
    rate = { at: now, frames: 0, gap: 0 };
  }
  const frameGapMs = lastFrameAt ? now - lastFrameAt : 0;
  lastFrameAt = now;
  rate.gap = Math.max(rate.gap, frameGapMs);
  rate.frames++;
  if (now - rate.at >= RATE_LOG_MS) logRate(now);

  const { values: v, allFields } = reader.read();
  playerIdx = v.PlayerCarIdx ?? v.CamCarIdx;

  if (!loggedFields && allFields) {
    loggedFields = true;
    post('fields', allFields);
    post('diag', `[first-frame] fields: ${allFields.length} keys`);
    const sample = { IsOnTrack: v.IsOnTrack, PlayerCarIdx: v.PlayerCarIdx, CarLeftRight: v.CarLeftRight };
    post('diag', `[first-frame] sample: ${JSON.stringify(sample)}`);
  }

  if (typeof v.SessionNum === 'number' && v.SessionNum !== lastSessionNum) {
    // Скидаємо sideAttr при зміні сесії: carIdx-маппінг між сесіями невалідний.
    core.resetForNewSession(state);
    lastSessionNum = v.SessionNum;
    readSession(now);
  } else if (!sessionShim && framesReceivedCount % SESSION_RETRY_FRAMES === 0) {
    readSession(now);
  } else if (now - sessionReadAt >= (unknownNear ? SESSION_UNKNOWN_MS : SESSION_REREAD_MS) && irsdk.currDataVersion !== sessionVersion) {
    readSession(now);
  }

  // Спредуємо paceCarIdxSet у v — підхоплюється computeDriverCount,
  // який виключає pace-car зі загального лічильника учасників.
  const vWithPace = { ...v, paceCarIdxSet, carPaths };

  if (v.CarLeftRight !== lastLR) {
    post('diag', `[lr] ${lastLR} -> ${v.CarLeftRight} (frame ${framesReceivedCount})`);
    lastLR = v.CarLeftRight;
  }
  if (v.IsOnTrack !== lastOnTrack) {
    post('diag', `[onTrack] ${lastOnTrack} -> ${v.IsOnTrack} (frame ${framesReceivedCount})`);
    lastOnTrack = v.IsOnTrack;
  }

  // null = гравця немає у масивах кадру. Гасимо бари, щоб на екрані не лишився
  // останній стан.
  const payload = core.process({ values: vWithPace }, sessionShim, state, cfg)
    || blankPayload(cfg.showDriverCount === false ? null : core.computeDriverCount(vWithPace));
  unknownNear = !!payload.cars?.near && payload.cars.near.path === null;
  post('telemetry', { ...payload, frameGapMs });
}

poll();
