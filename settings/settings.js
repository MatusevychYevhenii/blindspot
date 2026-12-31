// Логіка settings-вікна. Зчитує конфіг через bridge, прив'язує input-и,
// відправляє patch при кожній зміні (live-apply).

const $ = (id) => document.getElementById(id);

// 3-tuple: [key, fmt, hasNumInput?]
// hasNumInput=true — поруч зі слайдером є <input type="number">; значення
// записується через .value, а зворотній напрямок (число→слайдер) прив'язується
// у bindEvents. Щоб додати ще один числовий companion — встановіть true тут
// і замініть відповідний <output> у settings.html на <input type="number">.
const SLIDER_FIELDS = [
  ['opacity',          (v) => Number(v).toFixed(2)],
  ['barWidth',         (v) => String(v),                       true],
  ['barHeight',        (v) => v + ' px',                       true],
  ['barInset',         (v) => v + ' px',                       true],
  ['borderRadius',     (v) => String(v),                       true],
  ['borderOpacity',    (v) => Number(v).toFixed(2)],
  ['carLength',        (v) => Number(v).toFixed(1) + ' м'],
  ['searchRangeFactor',(v) => Number(v).toFixed(1) + '×'],
  ['driverCountScale', (v) => Number(v).toFixed(2)],
];

const CHECKBOX_FIELDS = [
  'hideWhenClear', 'showDriverCount', 'twoCarPulse',
  'hotkeyToggle', 'hotkeySettings', 'hotkeyQuit', 'checkUpdates', 'telemetryDiag', 'diagnosticLogs',
];

let cfg = null;
let suppressEvents = false;

async function init() {
  cfg = await window.settings.getConfig();
  fillForm(cfg);
  bindEvents();
  await initVersion();
  await initUpdates();
  await initStartup();
  await initDriverCount();
  initTelemetryDiag();
}

// ----- Telemetry diagnostic -----
const LR_LABELS = ['Off', 'Clear', 'CarLeft', 'CarRight', '3-Wide', '2 Cars Left', '2 Cars Right'];
let tickCount = 0;

function initTelemetryDiag() {
  window.settings.onTelemetry((data) => {
    if (!data) return;
    tickCount++;
    $('diagTicks').textContent = String(tickCount);

    // iRSDK error — показуємо причину mock-фолбеку, якщо є.
    // Раніше при провалі require('irsdk-node') на packaged Windows
    // юзер бачив тільки "mock-режим" без жодного натяку чому.
    const errEl = $('diagIrsdkError');
    if (errEl) {
      // Використовуємо .hidden замість inline style.display (CSP-сумісно).
      const hasErr = !!data.irsdkError;
      errEl.classList.toggle('hidden', !hasErr);
      errEl.textContent = hasErr ? 'iRSDK помилка: ' + data.irsdkError : '';
    }

    if (data.connected === false) {
      // sdkLoaded: true — irsdk-node module завантажився, ми просто чекаємо
      // поки sessionStatusOK стане true (iRacing у меню/гаражі чи stuck).
      // Без цього розрізнення юзер бачив «не підключено» і не розумів, чи
      // app взагалі живий — особливо при stuck-state коли irsdkError теж
      // порожній. Heartbeat від telemetry.js крутить тіки кожну секунду.
      $('diagConnected').textContent = data.sdkLoaded
        ? '— SDK завантажений, чекаю iRacing'
        : '— не підключено';
      return;
    }
    $('diagConnected').textContent = data.mock ? 'mock-режим' : 'підключено';
    $('diagLR').textContent = LR_LABELS[data.lr] || `lr=${data.lr}`;
    $('diagNeighbor').textContent =
      data.deltaMeters != null
        ? `${data.deltaMeters > 0 ? '+' : ''}${data.deltaMeters.toFixed(2)} m`
        : '—';
    $('diagOverlap').textContent =
      data.overlap != null ? `${Math.round(data.overlap * 100)}%` : '—';
  });
}

function fillForm(c) {
  suppressEvents = true;
  $('color').value = c.color;
  if ($('borderColor')) $('borderColor').value = c.borderColor;

  for (const [key, fmt, hasNumInput] of SLIDER_FIELDS) {
    const inp = $(key);
    if (inp) {
      inp.value = c[key];
      const o = $(key + 'Out');
      if (o) {
        if (hasNumInput) {
          o.value = c[key];
        } else {
          o.textContent = fmt(c[key]);
        }
      }
    }
  }

  for (const k of CHECKBOX_FIELDS) {
    const inp = $(k);
    if (inp) inp.checked = !!c[k];
  }

  applyFeatureUI(c);

  // Позиція і колір віджета лічильника водіїв
  if ($('driverCountColor')) $('driverCountColor').value = c.driverCountColor || '#ff8c1a';
  const dcLeftOut = $('driverCountLeftOut');
  const dcTopOut  = $('driverCountTopOut');
  if (dcLeftOut) dcLeftOut.value = c.driverCountLeft != null ? c.driverCountLeft : 8;
  if (dcTopOut)  dcTopOut.value  = c.driverCountTop  != null ? c.driverCountTop  : 8;
  suppressEvents = false;
}

// Ховає те, що вимкнено перемикачем.
function applyFeatureUI(c) {
  $('diagBody').classList.toggle('hidden', !c.telemetryDiag);
}

function showStatus(text, ok = true) {
  const s = $('status');
  s.textContent = text;
  s.style.color = ok ? '#6cd17c' : '#ff7676';
  s.classList.add('show');
  clearTimeout(showStatus._t);
  showStatus._t = setTimeout(() => s.classList.remove('show'), 1200);
}

async function patch(p) {
  cfg = await window.settings.setConfig(p);
  applyFeatureUI(cfg);
  showStatus('saved');
}

// Значення для snap-кнопки. Для «право»/«низ» — край екрана: overlay сам
// притисне віджет, щоб він помістився (див. applyDriverCountPosition).
function snapValue(snap) {
  switch (snap) {
    case 'center': return Math.round(window.screen.height / 2);
    case 'right':  return window.screen.width;
    case 'bottom': return window.screen.height;
    default:       return 8;
  }
}

function bindEvents() {
  // Color
  $('color').addEventListener('input', (e) => {
    if (suppressEvents) return;
    patch({ color: e.target.value });
  });

  // Border color
  if ($('borderColor')) {
    $('borderColor').addEventListener('input', (e) => {
      if (suppressEvents) return;
      patch({ borderColor: e.target.value });
    });
  }

  // Sliders
  for (const [key, fmt, hasNumInput] of SLIDER_FIELDS) {
    const inp = $(key);
    const o = $(key + 'Out');
    if (!inp) continue;
    inp.addEventListener('input', (e) => {
      const val = parseFloat(e.target.value);
      if (hasNumInput) {
        if (o) o.value = val;
      } else {
        if (o) o.textContent = fmt(val);
      }
      if (suppressEvents) return;
      patch({ [key]: val });
    });
    // Зворотній напрямок: число → слайдер → patch
    if (hasNumInput && o) {
      o.addEventListener('input', () => {
        const parsed = parseFloat(o.value);
        if (!isFinite(parsed) || o.value === '') return;
        const min = parseFloat(inp.min);
        const max = parseFloat(inp.max);
        const clamped = Math.min(max, Math.max(min, parsed));
        inp.value = clamped;
        if (suppressEvents) return;
        patch({ [key]: clamped });
      });
    }
  }

  // Checkboxes
  for (const k of CHECKBOX_FIELDS) {
    const inp = $(k);
    if (!inp) continue;
    inp.addEventListener('change', (e) => {
      if (suppressEvents) return;
      patch({ [k]: e.target.checked });
    });
  }

  // Кнопка у секції Система — відкриває папку логів у провіднику.
  if ($('openLogsBtn')) {
    $('openLogsBtn').addEventListener('click', () => window.settings.openLogsFolder());
  }

  $('resetBtn').addEventListener('click', async () => {
    cfg = await window.settings.resetConfig();
    fillForm(cfg);
    showStatus('reset to defaults');
  });

  // Listen for external config changes (наприклад після reset)
  window.settings.onConfigChanged((c) => {
    cfg = c;
    fillForm(c);
  });
}

async function initStartup() {
  const checkbox = $('launchAtStartup');
  const hint = $('startupHint');
  const result = await window.settings.startup.get();
  if (result && result.ok === false) {
    checkbox.disabled = true;
    // CSP-сумісно: знімаємо .hidden замість inline style.display.
    hint.classList.remove('hidden');
    return;
  }
  checkbox.checked = Boolean(result);
  checkbox.addEventListener('change', (e) => {
    window.settings.startup.set(e.target.checked);
  });
}

async function initVersion() {
  const version = await window.settings.getVersion();
  $('currentVersion').textContent = 'v' + version;

  // Оновлює <span class="version"> у хедері
  const headerVer = document.querySelector('header .version');
  if (headerVer) headerVer.textContent = 'v' + version;
}

// ----- Updates -----
const UPDATE_ERRORS = {
  'no-releases': 'релізи недоступні: репозиторій приватний або релізів ще немає',
  'rate-limit':  'GitHub обмежив запити, спробуй пізніше',
  offline:       'немає зв\'язку з GitHub',
  corrupt:       'файл пошкоджено, спробуй ще раз',
  other:         'не вдалося, деталі в логах (runtime-errors)',
};

// Стан → [текст статусу, напис на кнопці, дія кнопки (null = неактивна)].
function describeUpdate({ status, version, percent, reason }) {
  const { check, download, install } = window.settings.update;
  const again = 'Перевірити оновлення';
  switch (status) {
    case 'disabled':      return ['вимкнено', again, null];
    case 'dev-mode':      return ['лише у встановленій програмі', again, null];
    case 'checking':      return ['перевіряю…', again, null];
    case 'not-available': return ['остання версія', again, check];
    case 'available':     return [`доступна v${version}`, `Завантажити v${version}`, download];
    case 'downloading':   return [`завантаження ${percent}%`, 'Завантажую…', null];
    case 'downloaded':    return [`v${version} встановиться при виході`, 'Перезапустити і встановити', install];
    case 'error':         return [UPDATE_ERRORS[reason] || UPDATE_ERRORS.other, again, check];
    default:              return ['не перевірено', again, check];
  }
}

async function initUpdates() {
  const btn = $('updateBtn');
  let action = null;
  const show = (s) => {
    const [text, label, next] = describeUpdate(s);
    $('updateStatus').textContent = text;
    btn.textContent = label;
    btn.disabled = !next;
    action = next;
  };
  window.settings.update.onStatus(show);
  btn.addEventListener('click', () => action?.());
  show(await window.settings.update.get());
}

// ----- Driver Count -----
async function initDriverCount() {
  const c = cfg || {};

  // Колір
  const colorEl = $('driverCountColor');
  if (colorEl) {
    colorEl.value = c.driverCountColor || '#ff8c1a';
    colorEl.addEventListener('input', (e) => {
      if (suppressEvents) return;
      patch({ driverCountColor: e.target.value });
    });
  }

  // Числові поля driverCountLeftOut / driverCountTopOut
  ['driverCountLeftOut', 'driverCountTopOut'].forEach((id) => {
    const numEl = $(id);
    if (!numEl) return;
    const cfgKey = id.replace('Out', '');
    numEl.addEventListener('input', () => {
      const v = parseInt(numEl.value, 10);
      if (!isFinite(v)) return;
      if (suppressEvents) return;
      patch({ [cfgKey]: v });
    });
  });

  // Snap-кнопки для driverCount
  document.querySelectorAll('.pos-btn[data-field^="driverCount"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const field = btn.dataset.field;
      const snap  = btn.dataset.snap;
      const value = snapValue(snap);
      const numEl = $(field + 'Out');
      if (numEl) numEl.value = value;
      patch({ [field]: value });
    });
  });

  if ($('resetDriverCountPosBtn')) {
    $('resetDriverCountPosBtn').addEventListener('click', async () => {
      if ($('driverCountLeftOut'))  $('driverCountLeftOut').value  = '8';
      if ($('driverCountTopOut'))   $('driverCountTopOut').value   = '8';
      if ($('driverCountScale'))    $('driverCountScale').value    = '1';
      if ($('driverCountScaleOut')) $('driverCountScaleOut').textContent = '1.00';
      await patch({ driverCountLeft: null, driverCountTop: null, driverCountScale: 1.0 });
    });
  }
}

init().catch((e) => {
  console.error(e);
  showStatus('error: ' + e.message, false);
});
