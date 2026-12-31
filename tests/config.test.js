// Юніт-тести config.js. Бігаємо через node --test.
//
// Покриваємо: init, load, get, set, DEFAULTS.
// Особливий фокус — orphan-keys filter (commit 06518a6) і дефолтний
// borderColor (commit e247da4).
//
// УВАГА: config.js тримає module-level стан (configPath, cache).
// Кожен тест дзвонить init(tmpDir), що перезаписує цей стан.
// Тому тести НЕ паралельні — node --test за замовчуванням бігає
// тести в одному файлі послідовно, цього достатньо.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const config = require('../config');
const { DEFAULTS } = config;

// --- helpers ---

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'blindspot-config-'));
}

function writeConfig(dir, obj) {
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(obj), 'utf-8');
}

function writeRaw(dir, raw) {
  fs.writeFileSync(path.join(dir, 'config.json'), raw, 'utf-8');
}

function cleanup(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {} // eslint-disable-line no-empty -- best-effort cleanup; test isolation важливіша за гарантовану зачистку
}

// Перехоплює console.warn / console.error на час колбека, повертає захоплені рядки.
function captureWarn(fn) {
  const origWarn = console.warn;
  const origErr = console.error;
  const captured = [];
  console.warn = (...args) => captured.push(['warn', args.join(' ')]);
  console.error = (...args) => captured.push(['error', args.join(' ')]);
  try {
    fn();
  } finally {
    console.warn = origWarn;
    console.error = origErr;
  }
  return captured;
}

// ---------- 1. load() з відсутнім config.json повертає DEFAULTS-клон ----------

test('load(): без config.json повертає клон DEFAULTS (не by-reference)', () => {
  const dir = tmpDir();
  try {
    config.init(dir);
    const result = config.load();
    // Усі ключі DEFAULTS присутні з тими ж значеннями.
    for (const k of Object.keys(DEFAULTS)) {
      assert.deepEqual(result[k], DEFAULTS[k], `ключ ${k} має дорівнювати дефолту`);
    }
    // Ключів не більше, ніж у DEFAULTS.
    assert.deepEqual(Object.keys(result).sort(), Object.keys(DEFAULTS).sort());
    // Клон, не reference.
    assert.notStrictEqual(result, DEFAULTS, 'результат має бути новим об\'єктом');
  } finally { cleanup(dir); }
});

// ---------- 2. load() з некоректним JSON повертає DEFAULTS і warn ----------

test('load(): malformed JSON → DEFAULTS + console.warn', () => {
  const dir = tmpDir();
  try {
    writeRaw(dir, 'not json {{{');
    let result;
    const logs = captureWarn(() => {
      config.init(dir);
      result = config.load();
    });
    // DEFAULTS повернулися.
    for (const k of Object.keys(DEFAULTS)) {
      assert.deepEqual(result[k], DEFAULTS[k]);
    }
    // Хоч один warn з префіксом [config].
    const warns = logs.filter(([lvl]) => lvl === 'warn');
    assert.ok(warns.length >= 1, 'має бути хоча б один console.warn');
    assert.ok(warns[0][1].includes('[config]'), 'warn має містити префікс [config]');
  } finally { cleanup(dir); }
});

// ---------- 3. load() з порожнім файлом повертає DEFAULTS і warn ----------

test('load(): порожній файл → DEFAULTS + console.warn', () => {
  // JSON.parse('') кидає SyntaxError, тож має піти в catch.
  const dir = tmpDir();
  try {
    writeRaw(dir, '');
    let result;
    const logs = captureWarn(() => {
      config.init(dir);
      result = config.load();
    });
    for (const k of Object.keys(DEFAULTS)) {
      assert.deepEqual(result[k], DEFAULTS[k]);
    }
    const warns = logs.filter(([lvl]) => lvl === 'warn');
    assert.ok(warns.length >= 1, 'порожній файл має дати warn');
  } finally { cleanup(dir); }
});

// ---------- 4. load() мерджить значення поверх DEFAULTS ----------

test('load(): мерджить значення поверх DEFAULTS', () => {
  const dir = tmpDir();
  try {
    writeConfig(dir, { color: '#abc123', barWidth: 50 });
    config.init(dir);
    const result = config.load();
    // Перезаписані ключі.
    assert.equal(result.color, '#abc123');
    assert.equal(result.barWidth, 50);
    // Решта = дефолти.
    assert.equal(result.opacity, DEFAULTS.opacity);
    assert.equal(result.barInset, DEFAULTS.barInset);
    assert.equal(result.borderColor, DEFAULTS.borderColor);
    assert.equal(result.carLength, DEFAULTS.carLength);
  } finally { cleanup(dir); }
});

// ---------- 5. load() фільтрує orphan keys, яких немає в DEFAULTS ----------

test('load(): orphan keys не в DEFAULTS відкидаються (regression: 06518a6)', () => {
  const dir = tmpDir();
  try {
    // showPhaseMarker — реальний прикладний removed key.
    // ghost — синтетичний для перевірки.
    writeConfig(dir, {
      showPhaseMarker: true,
      ghost: 42,
      color: '#ff0000',
    });
    config.init(dir);
    const result = config.load();
    // Orphans дропнуті.
    assert.equal('showPhaseMarker' in result, false, 'showPhaseMarker має бути дропнутий');
    assert.equal('ghost' in result, false, 'ghost має бути дропнутий');
    // Валідний ключ застосувався.
    assert.equal(result.color, '#ff0000');
    // Кеш містить тільки ключі з DEFAULTS.
    assert.deepEqual(Object.keys(result).sort(), Object.keys(DEFAULTS).sort());
  } finally { cleanup(dir); }
});

// ---------- 6. load() зберігає null-значення для ключів з DEFAULTS ----------

test('load(): null для ключа з DEFAULTS зберігається (auto-position семантика)', () => {
  const dir = tmpDir();
  try {
    // x/y/width — нативно null у DEFAULTS; перевіряємо, що файл з x:null
    // не валиться і x залишається null.
    writeConfig(dir, { x: null, y: 100 });
    config.init(dir);
    const result = config.load();
    assert.equal(result.x, null, 'x: null має пройти через filter і shallow merge');
    assert.equal(result.y, 100);
    // width не в файлі → дефолт (теж null).
    assert.equal(result.width, DEFAULTS.width);
  } finally { cleanup(dir); }
});

// ---------- 7. set() персистить patch і виживає reload ----------

test('set(): patch персиститься, виживає reload', () => {
  const dir = tmpDir();
  try {
    config.init(dir);
    config.set({ color: '#abc' });
    // Перезаряджаємо з диску.
    const reloaded = config.load();
    assert.equal(reloaded.color, '#abc');
  } finally { cleanup(dir); }
});

// ---------- 8. set() фільтрує orphan keys на вході (defense-in-depth) ----------

test('set(): orphan keys фільтруються до cache/disk (security audit v0.1.18)', () => {
  const dir = tmpDir();
  try {
    config.init(dir);
    // Defense-in-depth: set() сам фільтрує patch проти DEFAULTS перед merge.
    // Дзеркалить load()-фільтр і перекриває потенційні prototype-pollution
    // спроби між записами.
    config.set({ foo: 'bar', color: '#abc' });
    // Файл НЕ містить foo — фільтр на set() не пускає orphan на диск.
    const onDisk = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf-8'));
    assert.equal('foo' in onDisk, false, 'set() має відсіяти orphan keys ще до save()');
    assert.equal(onDisk.color, '#abc', 'валідний ключ має зберегтися');
    // get() теж не містить orphan.
    const cached = config.get();
    assert.equal('foo' in cached, false, 'cache не повинен містити orphan');
    assert.equal(cached.color, '#abc');
    // Reload з диску — orphan відсутній (бо його ніколи не було).
    const reloaded = config.load();
    assert.equal('foo' in reloaded, false);
    assert.equal(reloaded.color, '#abc');
  } finally { cleanup(dir); }
});

// ---------- 8b. set() ігнорує не-object patch (null/string/array захист) ----------

test('set(): non-object patch — no-op, повертає поточний cache', () => {
  const dir = tmpDir();
  try {
    config.init(dir);
    const before = config.get();
    // null / undefined / non-object не повинні валити процес.
    const r1 = config.set(null);
    const r2 = config.set(undefined);
    const r3 = config.set('hello');
    const r4 = config.set(42);
    // Усі повертають той самий кеш, без побічних змін.
    assert.deepEqual(r1, before);
    assert.deepEqual(r2, before);
    assert.deepEqual(r3, before);
    assert.deepEqual(r4, before);
  } finally { cleanup(dir); }
});

// ---------- 8c. set() блокує __proto__ prototype-pollution attempt ----------

test('set(): __proto__ patch не забруднює Object.prototype (defense-in-depth)', () => {
  const dir = tmpDir();
  try {
    config.init(dir);
    // Передаємо patch з __proto__ — фільтр відкине його, бо __proto__ не в DEFAULTS.
    config.set({ __proto__: { polluted: true }, color: '#abc' });
    // Object.prototype чистий.
    assert.equal(({}).polluted, undefined, 'Object.prototype не має бути забруднений');
    // Валідний ключ зберігся.
    assert.equal(config.get().color, '#abc');
    // Кеш не містить polluted.
    assert.equal('polluted' in config.get(), false);
  } finally { cleanup(dir); }
});

// ---------- 9. set() shallow-merge ----------

test('set(): два послідовні set() мерджаться (shallow), обидва персистяться', () => {
  const dir = tmpDir();
  try {
    config.init(dir);
    config.set({ color: '#a' });
    config.set({ opacity: 0.5 });
    const reloaded = config.load();
    assert.equal(reloaded.color, '#a');
    assert.equal(reloaded.opacity, 0.5);
    // Інші — дефолти.
    assert.equal(reloaded.barWidth, DEFAULTS.barWidth);
  } finally { cleanup(dir); }
});

// ---------- 10. get() повертає кеш ----------

test('get(): повертає поточний кеш', () => {
  const dir = tmpDir();
  try {
    config.init(dir);
    const c1 = config.get();
    assert.ok(c1, 'кеш має бути ініціалізований');
    assert.equal(c1.color, DEFAULTS.color);
    // Після set — get віддає оновлене.
    config.set({ color: '#zzz' });
    const c2 = config.get();
    assert.equal(c2.color, '#zzz');
  } finally { cleanup(dir); }
});

// ---------- 11. init() виставляє configPath ----------

test('init(): виставляє configPath, наступний load() не падає на порожній директорії', () => {
  const dir = tmpDir();
  try {
    // У свіжій папці немає config.json — load всередині init має бути no-op
    // (повернути DEFAULTS-клон), без exception.
    const cache = config.init(dir);
    assert.ok(cache, 'init має повернути кеш');
    // Прямий load() теж не падає.
    const reloaded = config.load();
    for (const k of Object.keys(DEFAULTS)) {
      assert.deepEqual(reloaded[k], DEFAULTS[k]);
    }
    // Файл досі не створено (load сам по собі не пише).
    assert.equal(fs.existsSync(path.join(dir, 'config.json')), false);
  } finally { cleanup(dir); }
});

// ---------- 12. reset() відновлює DEFAULTS та персистить на диск ----------

test('reset(): відновлює DEFAULTS, персистить, і get() повертає дефолтні значення', () => {
  const dir = tmpDir();
  try {
    config.init(dir);
    // Змінюємо кілька значень.
    config.set({ color: '#abcdef', barWidth: 99, opacity: 0.1 });
    // Скидаємо.
    const afterReset = config.reset();
    // Повернені значення відповідають DEFAULTS.
    assert.deepEqual(afterReset, DEFAULTS, 'reset() повертає клон DEFAULTS');
    // get() теж показує DEFAULTS.
    const fromGet = config.get();
    assert.deepEqual(fromGet, DEFAULTS, 'get() після reset() = DEFAULTS');
    // Файл на диску теж оновлено — reload дає DEFAULTS.
    const reloaded = config.load();
    assert.deepEqual(reloaded, DEFAULTS, 'load() після reset() = DEFAULTS');
    assert.equal(reloaded.barHeight, 480);
  } finally { cleanup(dir); }
});

// ---------- 13. Regression: borderColor НЕ білий і НЕ дорівнює color ----------

test('DEFAULTS.borderColor: не #ffffff і не дорівнює color (regression: e247da4)', () => {
  // Гард проти "make border match fill" PR-ів, що тихо відкочують Option A
  // зі сторони PM. Якщо хтось колись зробить borderColor === color, цей
  // тест зламається і змусить ревьювера перечитати сценарій.
  assert.notEqual(DEFAULTS.borderColor.toLowerCase(), '#ffffff', 'borderColor не має бути #ffffff');
  assert.notEqual(
    DEFAULTS.borderColor.toLowerCase(),
    DEFAULTS.color.toLowerCase(),
    'borderColor не має дорівнювати color (рамка має читатися окремо від fill)'
  );
});

// ---------- 14. Вимикачі функцій ----------

test('вимикачі: старий config.json без нових ключів нічого не вимикає', () => {
  const dir = tmpDir();
  try {
    writeConfig(dir, { color: '#abc123', showDriverCount: false });
    const cfg = config.init(dir);
    for (const k of ['twoCarPulse', 'hotkeyToggle', 'hotkeySettings', 'hotkeyQuit', 'checkUpdates', 'telemetryDiag', 'diagnosticLogs']) {
      assert.equal(cfg[k], true, `${k} має лишитись увімкненим`);
    }
    assert.equal(cfg.showDriverCount, false, 'вибір користувача збережено');
  } finally { cleanup(dir); }
});

test('вимикачі: вимкнене лишається вимкненим після перезапуску', () => {
  const dir = tmpDir();
  try {
    config.init(dir);
    config.set({ hotkeyQuit: false });
    assert.equal(config.init(dir).hotkeyQuit, false);
  } finally { cleanup(dir); }
});

// ---------- carLengthByModel: довжина, поставлена рукою, лишається чинною ----------

test('load(): своя carLength зі старого config.json вимикає таблицю, стандартна — ні', () => {
  const cases = [
    [{ carLength: 5.2 }, false, 5.2],
    [{ carLength: 4.7 }, true, 4.7],
    [{ color: '#abc123' }, true, 4.7],
    [{ carLength: 5.2, carLengthByModel: true }, true, 5.2], // вибір уже зроблено в налаштуваннях
    [{ carLength: 4.7, carLengthByModel: false }, false, 4.7],
  ];
  for (const [file, byModel, length] of cases) {
    const dir = tmpDir();
    try {
      writeConfig(dir, file);
      const c = config.init(dir);
      assert.deepEqual([c.carLengthByModel, c.carLength], [byModel, length], JSON.stringify(file));
    } finally { cleanup(dir); }
  }
});
