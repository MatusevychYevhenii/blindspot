// Конфіг overlay: зчитування / збереження в userData/config.json.
// Чисті дефолти + неглибокий merge з тим, що в файлі.

const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  // Вікно (нативне) — tombstone-ключі; overlay завжди full-screen на primary display.
  // Залишаємо в DEFAULTS щоб orphan-filter у load() не прибирав їх зі старих конфігів.
  x: null,
  y: null,
  width: null,
  height: null,

  // Бари
  color: '#ff8c1a',   // помаранчевий, високий контраст
  opacity: 0.9,       // прозорість заповнення (0..1)
  barWidth: 36,       // ширина бара в px
  barHeight: 480,     // висота бара в px (відцентрований по вертикалі у вікні)
  barInset: 132,      // відступ бара від краю вікна в px
  borderRadius: 8,
  borderColor: '#5a6a7a',  // прохолодний сірий — навмисно НЕ білий і НЕ колір заливки,
                           // щоб рамка читалася окремо від помаранчевого fill'а
  borderOpacity: 0.25,
  hideWhenClear: true, // ховати бари коли CarLeftRight = clear

  // Детекція
  carLengthByModel: true, // довжина з таблиці lib/car-lengths.js за моделлю машини
  carLength: 4.7,         // метри: коли моделі немає в таблиці або carLengthByModel вимкнено
  searchRangeFactor: 1.5, // у скількох довжинах машини шукати сусіда

  // Водії
  showDriverCount:  true,       // показувати лічильник водіїв на overlay
  driverCountLeft:  null,       // null = 8px від лівого краю (CSS default)
  driverCountTop:   null,       // null = 8px від верхнього краю (CSS default)
  driverCountScale: 1.0,        // масштаб через transform: scale()
  driverCountColor: '#ff8c1a',  // колір іконки та числа

  // Вимикачі решти функцій. Бари перекриття вимикача не мають — це суть програми.
  // Дефолт true = поведінка до появи вимикача, тож старий config.json нічого не вимкне.
  twoCarPulse:    true,  // пульсація бара, коли з одного боку дві машини
  hotkeyToggle:   true,  // Ctrl+Shift+H — показати/сховати overlay
  hotkeySettings: true,  // відкрити налаштування
  hotkeySettingsKey: 'Control+Shift+F9', // її можна змінити; F12 сама по собі неможлива, її тримає Windows
  hotkeyQuit:     true,  // Ctrl+Shift+Q — вихід
  telemetryDiag:  true,  // живі дані телеметрії у вікні налаштувань
  checkUpdates:   true,  // оновлення з GitHub Releases
  diagnosticLogs: true,  // діагностичні логи (помилки пишуться завжди)
};

let configPath = null;
let cache = null;

function init(userDataPath) {
  configPath = path.join(userDataPath, 'config.json');
  load();
  return cache;
}

function load() {
  if (!configPath) {
    cache = { ...DEFAULTS };
    return cache;
  }
  try {
    if (fs.existsSync(configPath)) {
      const raw = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
      // Ігноруємо ключі, яких немає в DEFAULTS (наприклад, removed-features
      // на кшталт showPhaseMarker зі старих версій). Це чистить orphan keys
      // на наступному save().
      const filtered = {};
      for (const k of Object.keys(raw)) {
        if (Object.prototype.hasOwnProperty.call(DEFAULTS, k)) filtered[k] = raw[k];
      }
      // Довжина, яку поставили рукою до появи таблиці, і далі діє для всіх машин.
      if (!('carLengthByModel' in filtered) && 'carLength' in filtered && filtered.carLength !== DEFAULTS.carLength) {
        filtered.carLengthByModel = false;
      }
      cache = { ...DEFAULTS, ...filtered };
    } else {
      cache = { ...DEFAULTS };
    }
  } catch (e) {
    console.warn('[config] не зміг прочитати, юзаю defaults:', e.message);
    cache = { ...DEFAULTS };
  }
  return cache;
}

function get() {
  return cache || { ...DEFAULTS };
}

function set(patch) {
  if (!patch || typeof patch !== 'object') return cache || { ...DEFAULTS };
  // Defense-in-depth: фільтруємо patch проти DEFAULTS-ключів перед merge'ом.
  // Дзеркалить load()-фільтр (рядок ~60) — щоб orphan keys (видалені фічі,
  // спроби prototype-pollution через __proto__ і т.д.) не потрапляли ні в кеш,
  // ні в config.json між записами. Object spread сам по собі не викликає
  // setter'и __proto__, але hasOwnProperty-чек гарантує що ми беремо тільки
  // явні ключі з DEFAULTS.
  const filtered = {};
  for (const k of Object.keys(patch)) {
    if (Object.prototype.hasOwnProperty.call(DEFAULTS, k)) {
      filtered[k] = patch[k];
    }
  }
  cache = { ...(cache || DEFAULTS), ...filtered };
  save();
  return cache;
}

function save() {
  if (!configPath) return;
  try {
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    fs.writeFileSync(configPath, JSON.stringify(cache, null, 2), 'utf-8');
  } catch (e) {
    console.error('[config] помилка збереження:', e.message);
  }
}

function reset() {
  cache = { ...DEFAULTS };
  save();
  return cache;
}

module.exports = { init, load, get, set, save, reset, DEFAULTS };
