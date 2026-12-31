// Electron main: керує overlay-вікном, settings-вікном, конфігом і телеметрією.

const { app, BrowserWindow, ipcMain, globalShortcut, screen, Tray, Menu, nativeImage, shell } = require('electron');
const path = require('path');
const config = require('./config');
const { keepDiagLine } = require('./lib/diag-line');
const { overlayKey } = require('./lib/overlay-key');
const { createLogStore } = require('./lib/log-store');
const { createSpotterLog } = require('./lib/spotter-log');
const { isValidAccelerator } = require('./lib/accelerator');
const { createUpdater } = require('./updater');
const { startTelemetry, stopTelemetry, updateConfig: updateTelemetryConfig } = require('./telemetry');

// .ico має окремі малюнки для 16-24 px, тож у треї іконка чітка на будь-якому масштабі.
const APP_ICON_PATH = path.join(__dirname, 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png');

// Усі логи йдуть сюди: межа на диску — у lib/log-store.js.
const logs = createLogStore(app.getPath('logs'));

// Lazy boot-header: на перший запис у кожен stem за поточний run дописуємо
// boot-лінію (версія + electron/node/chrome/platform), потім сам рядок.
// Раніше logBootHeader() писав header у ВСІ 7 stems безумовно — runtime-errors
// та irsdk-load-errors зазвичай містили лише boot-лінії і нічого більше,
// це шум, який маскував реальні помилки коли вони з'являлися.
const bootedStems = new Set();
let cachedBootLine = null;
function bootLine() {
  if (cachedBootLine === null) {
    const v = process.versions || {};
    cachedBootLine = `[${new Date().toISOString()}] [boot] blindspot v${app.getVersion()} ` +
      `electron=${v.electron || '?'} node=${v.node || '?'} chrome=${v.chrome || '?'} ` +
      `platform=${process.platform || '?'}\n`;
  }
  return cachedBootLine;
}

// Універсальний запис у датований лог-файл. Best-effort — IO-помилки не
// мають перервати polling loop (telemetry) чи uncaughtException handler.
// На перший запис у stem за run lazy-додаємо boot-header, щоб контекст
// версії був перед першою подією.
function appendLog(stem, line) {
  try {
    if (!bootedStems.has(stem)) {
      logs.append(stem, bootLine());
      bootedStems.add(stem);
    }
    logs.append(stem, line);
  } catch (_) {} // eslint-disable-line no-empty -- best-effort log
}

// Записуємо необроблені помилки main-процесу у runtime-errors-YYYY-MM-DD.log.
// uncaughtException-handler може спрацювати ДО app.whenReady — appendLog
// безпечний (mkdirSync recursive, errors swallowed).
function logRuntimeError(label, err) {
  appendLog('runtime-errors', `[${new Date().toISOString()}] ${label}: ${err && err.stack ? err.stack : String(err)}\n`);
}

// uncaughtException — фіксуємо і виходимо через app.exit, щоб quit-хуки
// встигли зняти hotkeys/worker (best-effort: процес у непевному стані,
// гарантій нема, але кращі шанси за process.exit, який обходить before-quit).
process.on('uncaughtException', (err) => {
  logRuntimeError('uncaughtException', err);
  app.exit(1);
});

// unhandledRejection — фіксуємо, але процес живе далі.
process.on('unhandledRejection', (reason) => {
  logRuntimeError('unhandledRejection', reason);
});

// Блокування другого екземпляра: якщо app вже запущено, відкриваємо Settings
// у першому екземплярі і одразу виходимо з другого.
app.on('second-instance', () => {
  createSettingsWindow(); // вже обробляє null і destroyed
});

if (!app.requestSingleInstanceLock()) {
  // app.exit — синхронний вихід; loser-процес ще не має стану для cleanup,
  // а app.quit() async і дає коду нижче (whenReady → worker, irsdk.startup) встигнути запуститись.
  app.exit(0);
}

let overlayWin = null;
let lastOverlayKey = null; // що overlay зараз показує; null = надіслати наступний кадр
let settingsWin = null;
let tray = null;

// Прапор виходу: true коли app.quit() вже ініційовано (before-quit).
// Потрібен щоб window-all-closed не скасовував явний вихід.
let isQuitting = false;

const spotterLog = createSpotterLog();

// Повертає bounds, скориговані щоб вікно повністю потрапляло у робочу область дисплея.
// Викликається перед show() settings-вікна, щоб воно не опинилося за межами екрана
// після зміни роздільної здатності або підключення/відключення монітора.
function clampWindowToBounds(win) {
  const b = win.getBounds();
  const display = screen.getDisplayMatching(b);
  const wa = display.workArea;
  const x = Math.max(wa.x, Math.min(b.x, wa.x + wa.width  - b.width));
  const y = Math.max(wa.y, Math.min(b.y, wa.y + wa.height - b.height));
  if (x !== b.x || y !== b.y) win.setBounds({ x, y, width: b.width, height: b.height });
}

function createOverlay() {
  // Overlay завжди займає весь первинний дисплей (включно з панеллю задач).
  // Рівень вікна — pop-up-menu (HWND_TOPMOST), а не screen-saver: обидва рівні
  // не пробивають DXGI exclusive-fullscreen, але screen-saver блокує тригер-зону
  // авто-приховування панелі задач Windows. pop-up-menu цього не робить.
  const { bounds } = screen.getPrimaryDisplay();

  overlayWin = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    hasShadow: false,
    focusable: false,
    title: 'Blindspot',
    icon: APP_ICON_PATH,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Windows обрізає нове вікно по робочій області (без панелі задач), і центр
  // барів зсувається. Повторний setBounds ставить повний розмір.
  fitOverlayToPrimaryDisplay();

  // Без forward:true — він ставить глобальний low-level mouse hook, і кожен рух
  // миші у Windows проходить через наш процес. Overlay мишу не обробляє.
  overlayWin.setIgnoreMouseEvents(true);
  overlayWin.setAlwaysOnTop(true, 'pop-up-menu');
  overlayWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlayWin.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  overlayWin.webContents.on('did-finish-load', () => {
    overlayWin.webContents.send('config', config.get());
    lastOverlayKey = null;
    // Відмова могла статись раніше, ніж завантажилась сторінка, і більше не повториться.
    if (problems.telemetry) overlayWin.webContents.send('telemetry', { connected: false, failed: true });
  });

  // Renderer може впасти разом з GPU-процесом (оновлення/збій драйвера). Без
  // цього overlay мовчки зникає до перезапуску. Пауза — щоб не крутити цикл.
  overlayWin.webContents.on('render-process-gone', (_e, details) => {
    if (isQuitting || details.reason === 'clean-exit') return;
    logRuntimeError('overlay render-process-gone', details.reason);
    setTimeout(() => {
      if (overlayWin && !overlayWin.isDestroyed()) overlayWin.webContents.reload();
    }, 2000);
  });
}

// Роздільність, масштаб або основний монітор змінились після старту (напр.
// автозапуск з Windows, коли монітор ще вимкнений) — накриваємо його знову.
function fitOverlayToPrimaryDisplay() {
  if (!overlayWin || overlayWin.isDestroyed()) return;
  const { bounds } = screen.getPrimaryDisplay();
  const cur = overlayWin.getBounds();
  if (['x', 'y', 'width', 'height'].some((k) => cur[k] !== bounds[k])) overlayWin.setBounds(bounds);
}

function createSettingsWindow() {
  // Зайняту клавішу могли вже звільнити — пробуємо ще раз.
  for (const field of problems.hotkeys) delete hotkeyState[field];
  applyHotkeys(config.get());

  if (settingsWin && !settingsWin.isDestroyed()) {
    // Клампимо перед показом — вікно могло опинитися за межами після зміни монітора.
    clampWindowToBounds(settingsWin);
    settingsWin.show();
    settingsWin.focus();
    return;
  }
  settingsWin = new BrowserWindow({
    width: 900,
    height: 660, // влазить у 1920×1080 при масштабі Windows 150%
    minWidth: 760,
    minHeight: 420,
    title: 'Blindspot',
    backgroundColor: '#20262b',
    autoHideMenuBar: true,
    icon: APP_ICON_PATH,
    webPreferences: {
      preload: path.join(__dirname, 'preloadSettings.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  settingsWin.loadFile(path.join(__dirname, 'settings', 'settings.html'));
  // Клампимо одразу після створення: нові вікна Electron можуть розміститися
  // на вимкненому монітор або поза workArea якщо є saved position у ОС.
  clampWindowToBounds(settingsWin);
  // У налаштуваннях теж є намальовані бари (приклад).
  logSpotterEvent('[settings] opened');
  settingsWin.on('blur', () => globalShortcut.setSuspended(false));
  settingsWin.on('closed', () => {
    settingsWin = null;
    globalShortcut.setSuspended(false);
    logSpotterEvent('[settings] closed');
  });
}

function broadcastConfigChanged() {
  const cfg = config.get();
  if (overlayWin && !overlayWin.isDestroyed()) {
    overlayWin.webContents.send('config', cfg);
    lastOverlayKey = null;
  }
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.webContents.send('config:changed', cfg);
  }
  // Push detection params (carLength, searchRangeFactor) у telemetry-worker,
  // щоб live-edit Детекція-секції не вимагав рестарту телеметрії.
  try { updateTelemetryConfig(cfg); } catch (err) { logRuntimeError('broadcastConfigChanged → updateTelemetryConfig', err); }
  applyFeatures(cfg);
}

function applyConfigToWindow(cfg) {
  if (overlayWin && !overlayWin.isDestroyed()) {
    overlayWin.webContents.send('config', cfg);
    lastOverlayKey = null;
  }
  try { updateTelemetryConfig(cfg); } catch (err) { logRuntimeError('applyConfigToWindow → updateTelemetryConfig', err); }
  applyFeatures(cfg);
}

function toggleVisibility() {
  if (!overlayWin) return;
  if (overlayWin.isVisible()) overlayWin.hide();
  else overlayWin.showInactive(); // не забираємо фокус у гри
  logSpotterEvent(`[overlay] ${overlayWin.isVisible() ? 'shown' : 'hidden'} by the user`);
}

// Про нову версію повідомляємо лише рядком у меню трею — без спливаючих вікон.
function refreshTrayMenu() {
  if (!tray) return;
  const { status, version } = updater.getStatus();
  const ready = status === 'available' || status === 'downloaded';
  const problem = problems.telemetry ? 'Bars are not working' : problems.hotkeys.length ? 'A hotkey is taken' : null;
  tray.setToolTip(problem ? `Blindspot: ${problem}` : 'Blindspot');
  tray.setContextMenu(Menu.buildFromTemplate([
    ...(problem ? [{ label: `${problem}…`, click: createSettingsWindow }] : []),
    ...(ready ? [{ label: `Update to v${version}…`, click: createSettingsWindow }] : []),
    { label: 'Settings', click: createSettingsWindow },
    { label: 'Show / Hide', click: toggleVisibility },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]));
}

function setupTray() {
  const icon = nativeImage.createFromPath(APP_ICON_PATH);
  try {
    tray = new Tray(icon);
    refreshTrayMenu();
    tray.on('click', createSettingsWindow);
  } catch (e) {
    console.warn('[main] tray не створився:', e.message);
  }
}

// Вимикач у config → клавіша і дія. unregisterAll() є у will-quit.
const HOTKEYS = {
  hotkeyToggle: [() => 'Control+Shift+H', toggleVisibility],
  hotkeySettings: [settingsKey, createSettingsWindow],
  hotkeyQuit: [() => 'Control+Shift+Q', () => app.quit()],
};
const hotkeyState = {}; // field → застосована клавіша або null; config міняється на кожен рух слайдера

// Зіпсоване значення з config.json: register() від нього кидає помилку.
function settingsKey(cfg) {
  return isValidAccelerator(cfg.hotkeySettingsKey) ? cfg.hotkeySettingsKey : config.DEFAULTS.hotkeySettingsKey;
}

function applyHotkeys(cfg) {
  globalShortcut.setSuspended(false); // поки призупинено, register() завжди відмовляє
  for (const [field, [keyOf, handler]] of Object.entries(HOTKEYS)) {
    const key = cfg[field] ? keyOf(cfg) : null;
    if (hotkeyState[field] === key) continue;
    if (hotkeyState[field]) globalShortcut.unregister(hotkeyState[field]);
    hotkeyState[field] = key;
    // false = клавішу вже зайняла інша програма.
    const taken = key !== null && !globalShortcut.register(key, handler);
    if (taken && !problems.hotkeys.includes(field)) logRuntimeError('hotkey', `${key} is taken, not registered`);
    problems.hotkeys = problems.hotkeys.filter((f) => f !== field);
    if (taken) problems.hotkeys.push(field);
    publishProblems();
  }
}

// Нова клавіша для налаштувань. Спершу пробуємо її зайняти: зайняту не зберігаємо.
function setSettingsKey(key) {
  globalShortcut.setSuspended(false);
  const cfg = config.get();
  if (!isValidAccelerator(key)) return { ok: false, reason: 'invalid' };
  if (Object.entries(HOTKEYS).some(([f, [keyOf]]) => f !== 'hotkeySettings' && keyOf(cfg) === key)) return { ok: false, reason: 'own' };
  if (!globalShortcut.isRegistered(key)) {
    if (!globalShortcut.register(key, createSettingsWindow)) return { ok: false, reason: 'taken' };
    globalShortcut.unregister(key);
  }
  config.set({ hotkeySettingsKey: key });
  broadcastConfigChanged();
  return { ok: true };
}

// Що не працює і про що треба сказати користувачу, а не лише логу: налаштування
// показують це біля функції, трей — у підказці й меню.
const problems = { telemetry: null, hotkeys: [] };

function publishProblems() {
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('problems', problems);
  refreshTrayMenu();
}

// Застосовує вимикачі функцій: при старті і на кожну зміну config, без рестарту.
function applyFeatures(cfg) {
  applyHotkeys(cfg);
  updater.setEnabled(app.isPackaged && cfg.checkUpdates);
  if (!cfg.diagnosticLogs) spotterLog.reset();
}

// ------- IPC handlers (реєструються на module scope, до app.whenReady) -------
ipcMain.handle('config:get', () => config.get());
ipcMain.handle('config:set', (_e, patch) => {
  const next = config.set(patch || {});
  applyConfigToWindow(next);
  return next;
});
ipcMain.handle('config:reset', () => {
  const next = config.reset();
  broadcastConfigChanged();
  return next;
});

// Відкрити папку логів у провіднику файлів.
ipcMain.handle('logs:openFolder', () => {
  shell.openPath(app.getPath('logs'));
});

// Поки користувач натискає нову клавішу, наші власні не спрацьовують (Ctrl+Shift+Q закрив би програму).
ipcMain.handle('hotkey:capture', (_e, on) => globalShortcut.setSuspended(Boolean(on)));
ipcMain.handle('hotkey:setSettingsKey', (_e, key) => setSettingsKey(key));

ipcMain.handle('problems:get', () => problems);
// Worker, що завис у native-коді, інакше не зупинити.
ipcMain.handle('app:relaunch', () => {
  app.relaunch();
  app.quit();
});

// ------- Version, updates -------
const UPDATE_CHECK_DELAY_MS = 15000; // автозапуск з Windows: даємо мережі піднятись
const updater = createUpdater({
  load: () => require('electron-updater'),
  onStatus: (status) => {
    if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('update:status', status);
    if (status.status !== 'downloading') refreshTrayMenu();
  },
  log: (line) => logRuntimeError('update', line),
});
ipcMain.handle('app:version', () => app.getVersion());
ipcMain.handle('update:get', () => (app.isPackaged ? updater.getStatus() : { status: 'dev-mode' }));
ipcMain.handle('update:check', () => updater.check());
ipcMain.handle('update:download', () => updater.download());
ipcMain.handle('update:install', () => updater.install());

// ------- Startup -------
ipcMain.handle('startup:get', () => {
  if (!app.isPackaged) return { ok: false, reason: 'dev-mode' };
  return app.getLoginItemSettings().openAtLogin;
});
ipcMain.handle('startup:set', (_e, enable) => {
  if (!app.isPackaged) return { ok: false, reason: 'dev-mode' };
  app.setLoginItemSettings({ openAtLogin: Boolean(enable) });
  return { ok: true };
});

// ------- Lifecycle -------
app.whenReady().then(() => {
  // Старі й завеликі логи, також від попередніх версій. Помилка тут не блокує старт.
  try { logs.clean(); } catch (e) { console.warn('[main] логи не прибрано:', e.message); }

  // Безпека: блокуємо будь-яку навігацію та open-window — overlay/settings ніколи не
  // відкривають зовнішні URL. Якщо колись з'явиться кнопка "відкрити в браузері",
  // маршрутимо її через shell.openExternal з явним allowlist'ом.
  app.on('web-contents-created', (_event, wc) => {
    wc.on('will-navigate', (e) => e.preventDefault());
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  });

  config.init(app.getPath('userData'));

  createOverlay();
  for (const ev of ['display-metrics-changed', 'display-added', 'display-removed']) {
    screen.on(ev, fitOverlayToPrimaryDisplay);
  }
  setupTray();
  applyFeatures(config.get());
  setTimeout(() => updater.check(), UPDATE_CHECK_DELAY_MS);

  // Telemetry pipeline. Дублюємо payload в settings для діагностичної панелі —
  // щоб користувач міг бачити чи дані з iRacing тікають взагалі.
  try {
    startTelemetry((data) => {
      const failure = data.failed ? data.irsdkError || 'unknown' : null;
      if (failure !== problems.telemetry) {
        problems.telemetry = failure;
        publishProblems();
      }
      const key = overlayKey(data);
      if (key !== lastOverlayKey && overlayWin && !overlayWin.isDestroyed()) {
        lastOverlayKey = key;
        overlayWin.webContents.send('telemetry', data);
      }
      const features = config.get();
      if (features.telemetryDiag && settingsWin && !settingsWin.isDestroyed()) {
        settingsWin.webContents.send('telemetry', data);
      }
      if (!features.diagnosticLogs) return;

      for (const line of spotterLog.update(data, performance.now())) logSpotterEvent(line);
    }, () => config.get(), (errMessage) => {
      // iRSDK не завантажився — фіксуємо у лог-файл, щоб юзер міг його надіслати.
      // Шлях: %APPDATA%\blindspot\logs\irsdk-load-errors.log на Windows.
      logIrsdkError(errMessage);
    }, {
      // Перший Telemetry-кадр від реального iRSDK — пишемо у файл повний
      // список ключів. Допомагає діагностувати проблеми з полями iRSDK.
      onFieldsFirstSeen: (keys) => logIrsdkFields(keys),
      // Діагностика stuck-state (sessionStatusOK ніколи не True):
      // boot/transitions/heartbeat пишемо у irsdk-diagnostics.log,
      // щоб у баг-репорті було видно «петля жива, SDK мовчить».
      onDiag: (line) => logIrsdkDiag(line),
      // Версія app — для [boot]-діагу у worker'і. У telemetry.js пробрасується
      // у workerData. Однакове значення вже є у main-side logBootHeader().
      appVersion: app.getVersion(),
      // Помилки worker.postMessage (initial config / updateConfig)
      // — маршрутимо у runtime-errors-YYYY-MM-DD.log, щоб «мертвий worker»
      // не лишався невидимим.
      onWorkerSendError: (label, err) => logRuntimeError(label, err),
    });
  } catch (e) {
    console.error('[telemetry] startTelemetry threw:', e);
  }
});

// Спеціалізовані log-врапери. Кожен — однорядкова обгортка над appendLog,
// що додає таймстамп і префікс. Lazy boot-header пишеться у appendLog при
// першому записі у stem за run.
function logIrsdkError(message) {
  appendLog('irsdk-load-errors', `[${new Date().toISOString()}] iRSDK load failed: ${message}\n`);
}

// irsdk-fields: одна лінія зі списком ключів iRSDK на кожен успішний запуск
// з реальною телеметрією. Append-only зберігає історію між запусками — корисно
// якщо iRSDK раптом змінить іменування між сезонами (diff покаже зникле/нове).
function logIrsdkFields(keys) {
  if (!config.get().diagnosticLogs) return;
  appendLog('irsdk-fields', `[${new Date().toISOString()}] iRSDK fields seen: ${keys.join(', ')}\n`);
}

// irsdk-diagnostics: стрічковий лог від telemetry.js про boot, sessionStatusOK
// transitions, періодичні heartbeats і прихід першого Telemetry-кадру.
// Канал «що робить SDK у проді» — без нього stuck-state (irsdk-node завантажений,
// але sessionStatusOK завжди false) невидимий.
function logIrsdkDiag(line) {
  if (!keepDiagLine(line, config.get().diagnosticLogs)) return;
  appendLog('irsdk-diagnostics', `[${new Date().toISOString()}] ${line}\n`);
}

// spotter-events: що намальовано на барах (lib/spotter-log.js), і чи видно overlay та
// налаштування — щоб лог можна було звірити з тим, що бачив користувач.
function logSpotterEvent(msg) {
  if (!config.get().diagnosticLogs) return;
  appendLog('spotter-events', `[${new Date().toISOString()}] ${msg}\n`);
}

app.on('before-quit', () => {
  // Встановлюємо прапор щоб window-all-closed пропустив quit далі
  isQuitting = true;
});

app.on('window-all-closed', (e) => {
  // Тримаємось у tray якщо не ініційовано явний вихід (app.quit)
  if (!isQuitting) e.preventDefault?.();
});

let telemetryStopped = false;
app.on('will-quit', (e) => {
  globalShortcut.unregisterAll();
  if (telemetryStopped) return;
  // Чекаємо, поки worker вийде з native-коду, і лише тоді завершуємо процес.
  e.preventDefault();
  stopTelemetry().finally(() => {
    telemetryStopped = true;
    app.quit();
  });
});
