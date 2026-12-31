// Worker thread для polling-петлі iRSDK. Винесено з main-процесу, бо
// irsdk.waitForData(16) — блокуючий native WaitForSingleObject — тримає
// main thread Electron'а на ~60Hz, через що cursor-forwarding для
// transparent overlay (setIgnoreMouseEvents forward:true) starve'иться,
// і курсор «дропається» до ~30fps на 144Hz моніторах.
//
// Архітектура:
//   main → Worker     { type:'config', payload:{ carLength, searchRangeFactor, showDriverCount, diagnosticLogs } }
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

// appVersion передається з main через workerData; включається у [boot]-діаг,
// щоб post-fact log analysis (irsdk-diagnostics) мав версію приложення поряд
// з electron/node/chrome/platform. null-safe — у тестах workerData може бути undefined.
const APP_VERSION = (workerData && typeof workerData.appVersion === 'string') ? workerData.appVersion : 'unknown';

let irsdk = null;
let reader = null;
let pollTimer = null;
let sdkConnected = false;
let cfg = { carLength: core.FALLBACK_CAR_LENGTH, searchRangeFactor: core.FALLBACK_SEARCH_FACTOR };
const state = core.makeState();

// Diag state — рахунок тіків / переходи / first-frame guard.
let lastSessionStatus = null;
let pollTickCount = 0;
let framesReceivedCount = 0;
let firstDataReceivedAt = null;
let lastLR = null;
let lastOnTrack = null;
let loggedFields = false;
let lastError = null;

// Дебаунс розриву з'єднання: Windows-планувальник може пропустити 1–2 кадри
// при jitter'і, waitForData(16) поверне false — без порогу це дає хибний
// disconnect/reconnect та скидає history/sideEntered. Мінімум 3 послідовні
// промахи (~48мс) перед тим, як вважати iRacing справді відключеним.
// Скидається до 0 на КОЖНОМУ успішному кадрі (поза if-sdkConnected),
// щоб накопичений jitter від попередніх мікро-пропусків не знижував поріг.
const DISCONNECT_MISS_THRESHOLD = 3;
let consecutiveMisses = 0;

// Дані з session string читаємо лише коли змінилось з'єднання або SessionNum,
// а поки довжина траси невідома — раз на SESSION_RETRY_FRAMES кадрів.
// Pace-car CarIdx-и — Set, бо computeDriverCount робить .has(i) щокадру.
const SESSION_RETRY_FRAMES = 60;
let lastSessionNum = null;
let sessionShim = null;            // { WeekendInfo: { TrackLength } } або null
let paceCarIdxSet = new Set();

function readSession() {
  // _sdk.getSessionData() віддає сирий рядок; публічний getSessionData()
  // щоразу парсить увесь YAML (див. lib/session.js).
  const s = core.parseSessionString(irsdk._sdk.getSessionData());
  sessionShim = s.trackLength ? { WeekendInfo: { TrackLength: s.trackLength } } : null;
  paceCarIdxSet = new Set(s.paceCarIdxs);
  post('diag', `[session] SessionNum=${lastSessionNum}, TrackName=${s.trackName || '?'}, TrackLength=${s.trackLength || '?'}, paceCarIdxs=[${s.paceCarIdxs.join(',')}]`);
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
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  if (irsdk && typeof irsdk.stopSDK === 'function') {
    try { irsdk.stopSDK(); } catch (_) {} // eslint-disable-line no-empty -- SDK teardown best-effort; збій stopSDK не блокує shutdown
  }
  irsdk = null;
  parentPort.close(); // більше нічого не тримає event loop — worker завершується сам
}

parentPort.on('message', (msg) => {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'config' && msg.payload && typeof msg.payload === 'object') {
    cfg = {
      carLength: msg.payload.carLength || core.FALLBACK_CAR_LENGTH,
      searchRangeFactor: msg.payload.searchRangeFactor || core.FALLBACK_SEARCH_FACTOR,
      showDriverCount: msg.payload.showDriverCount,
      diagnosticLogs: msg.payload.diagnosticLogs,
    };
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
// ВАЖЛИВО: waitForData(16) має викликатись ПЕРШИМ кожен тік. У @irsdk-node/native
// буфер _data алокується ЛІНИВО всередині waitForData() на першому успішному
// кадрі. До цього isConnected() повертає false (бо _data == NULL), а
// sessionStatusOK теж false. Якщо гейтити на sessionStatusOK ПЕРЕД waitForData —
// chicken-and-egg deadlock. Підтверджено у irsdk_node.cpp.
pollTimer = setInterval(() => {
  if (!irsdk) return;
  try {
    pollTickCount++;
    const hasNewData = irsdk.waitForData(16);

    if (!hasNewData) {
      // Немає нового кадру — iRacing не запущений / не виробляє телеметрію.
      consecutiveMisses++;
      // Оголошуємо disconnect тільки після DISCONNECT_MISS_THRESHOLD послідовних
      // промахів (~48мс), щоб ігнорувати jitter Windows-планувальника.
      if (sdkConnected && consecutiveMisses >= DISCONNECT_MISS_THRESHOLD) {
        sdkConnected = false;
        post('diag', `[transition] iRacing disconnected at tick ${pollTickCount} (misses=${consecutiveMisses})`);
        // Скидаємо detection-state: history Map та sideEntered/sideAttr.
        core.preserveAcrossDisconnect(state);
        // Після reconnect це може бути інша траса — перечитуємо session string.
        lastSessionNum = null;
        sessionShim = null;
        paceCarIdxSet = new Set();
        reader.reset();
        post('telemetry', { connected: false });
      }

      // Heartbeat у settings UI ~раз на секунду (63 тіків × 16мс = ~1с).
      // Лише коли disconnect уже оголошено: інакше один пропущений кадр, що збігся
      // з 63-м тіком, гасив би бари в обхід DISCONNECT_MISS_THRESHOLD.
      if (!sdkConnected && pollTickCount % 63 === 0) {
        post('telemetry', { connected: false, sdkLoaded: true });
      }

      // Heartbeat у diag-лог ~раз на 5с (313 тіків × 16мс).
      if (pollTickCount % 313 === 0) {
        post('diag', `[heartbeat] tick=${pollTickCount}, sessionStatusOK=${irsdk.sessionStatusOK}, dataVer=${irsdk.currDataVersion}, framesReceived=${framesReceivedCount}`);
      }

      const currentStatus = irsdk.sessionStatusOK;
      if (currentStatus !== lastSessionStatus) {
        post('diag', `[transition] sessionStatusOK ${lastSessionStatus} -> ${currentStatus}`);
        lastSessionStatus = currentStatus;
      }
      return;
    }

    // Скидаємо лічильник промахів на КОЖНОМУ успішному кадрі — поза блоком
    // if(sdkConnected), бо накопичений jitter між сесіями не повинен
    // знижувати ефективний поріг при наступному burst'і.
    consecutiveMisses = 0;
    framesReceivedCount++;
    if (!firstDataReceivedAt) {
      firstDataReceivedAt = Date.now();
      post('diag', `[transition] first telemetry frame received at tick ${pollTickCount}, sessionStatusOK=${irsdk.sessionStatusOK}`);
    }

    if (!sdkConnected) {
      sdkConnected = true;
      post('diag', `[transition] iRacing connected at tick ${pollTickCount}`);
      post('telemetry', { connected: true, lr: core.LR.Clear, overlap: 0, hasLeft: false, hasRight: false });
    }

    const currentStatus = irsdk.sessionStatusOK;
    if (currentStatus !== lastSessionStatus) {
      post('diag', `[transition] sessionStatusOK ${lastSessionStatus} -> ${currentStatus}`);
      lastSessionStatus = currentStatus;
    }

    const { values: v, allFields } = reader.read();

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
      readSession();
    } else if (!sessionShim && framesReceivedCount % SESSION_RETRY_FRAMES === 0) {
      readSession();
    }

    // Спредуємо paceCarIdxSet у v — підхоплюється computeDriverCount,
    // який виключає pace-car зі загального лічильника учасників.
    const vWithPace = { ...v, paceCarIdxSet };

    // Snapshot ~раз на 60с (3750 кадрів × 16мс) — без per-tick спаму.
    if (framesReceivedCount % 3750 === 0 && framesReceivedCount > 0) {
      post('diag', `[snapshot] frames=${framesReceivedCount}, lr=${v.CarLeftRight}, onTrack=${v.IsOnTrack}, dataVer=${irsdk.currDataVersion}`);
    }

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
    post('telemetry', core.process({ values: vWithPace }, sessionShim, state, cfg)
      || blankPayload(cfg.showDriverCount === false ? null : core.computeDriverCount(vWithPace)));
    lastError = null;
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
}, 16);
