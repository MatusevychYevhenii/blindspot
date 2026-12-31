// Юніт-тести чистої логіки з telemetry.js. Бігаємо через node --test
// (вбудований runner в Node 18+), без додаткових залежностей.
//
// Покриваємо: findNearestCar, clamp01, parseTrackLength,
//             pushHistory, computeClosingRate, pruneStaleHistory, trackSideEntered.

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  findNearestCar, findNearestCars, clamp01, parseTrackLength,
  pushHistory, computeClosingRate, pruneStaleHistory, trackSideEntered,
} = require('../telemetry');

// ---------- clamp01 ----------

test('clamp01: 0 і 1 повертаються як є', () => {
  assert.equal(clamp01(0), 0);
  assert.equal(clamp01(1), 1);
});

test('clamp01: значення в межах не змінюється', () => {
  assert.equal(clamp01(0.5), 0.5);
  assert.equal(clamp01(0.0001), 0.0001);
  assert.equal(clamp01(0.9999), 0.9999);
});

test('clamp01: від\'ємні значення → 0', () => {
  assert.equal(clamp01(-0.0001), 0);
  assert.equal(clamp01(-1), 0);
  assert.equal(clamp01(-Infinity), 0);
});

test('clamp01: значення >1 → 1', () => {
  assert.equal(clamp01(1.0001), 1);
  assert.equal(clamp01(2), 1);
  assert.equal(clamp01(Infinity), 1);
});

test('clamp01: NaN дає NaN (Math.min/max семантика)', () => {
  // NaN — не очікуваний вхід, але ми хочемо знати поведінку: Math.max/min
  // повертає NaN, якщо хоч один аргумент NaN. Документуємо це як факт.
  assert.equal(Number.isNaN(clamp01(NaN)), true);
});

// ---------- parseTrackLength ----------

test('parseTrackLength: null/undefined session → null', () => {
  assert.equal(parseTrackLength(null), null);
  assert.equal(parseTrackLength(undefined), null);
});

test('parseTrackLength: відсутній WeekendInfo → null', () => {
  assert.equal(parseTrackLength({}), null);
});

test('parseTrackLength: відсутній TrackLength → null', () => {
  assert.equal(parseTrackLength({ WeekendInfo: {} }), null);
});

test('parseTrackLength: "5.149 km" → 5149 м', () => {
  const r = parseTrackLength({ WeekendInfo: { TrackLength: '5.149 km' } });
  assert.equal(r, 5149);
});

test('parseTrackLength: ціле число "7 km" → 7000 м', () => {
  const r = parseTrackLength({ WeekendInfo: { TrackLength: '7 km' } });
  assert.equal(r, 7000);
});

test('parseTrackLength: KM у верхньому регістрі теж парситься', () => {
  const r = parseTrackLength({ WeekendInfo: { TrackLength: '4.023 KM' } });
  // Float-арифметика: 4.023 * 1000 = 4022.9999... — порівнюємо з допуском.
  assert.ok(Math.abs(r - 4023) < 1e-6);
});

test('parseTrackLength: без пробілу теж парситься', () => {
  const r = parseTrackLength({ WeekendInfo: { TrackLength: '5.149km' } });
  assert.equal(r, 5149);
});

test('parseTrackLength: милі НЕ підтримуються (повертає null)', () => {
  // iRacing завжди віддає TrackLength у km у session string,
  // тому ми свідомо парсимо тільки km. Якщо колись зміниться — додамо.
  const r = parseTrackLength({ WeekendInfo: { TrackLength: '3.2 mi' } });
  assert.equal(r, null);
});

test('parseTrackLength: кома трактується як десятковий роздільник', () => {
  // iRacing віддає крапку, але парсер також приймає кому (європейський
  // десятковий формат). "5,149 km" → 5.149 km → 5149 м. Тисячний
  // роздільник для треку довжиною ~5км не має сенсу, тому свідомо
  // обираємо decimal-семантику.
  const r = parseTrackLength({ WeekendInfo: { TrackLength: '5,149 km' } });
  assert.equal(r, 5149);
});

test('parseTrackLength: повне сміття без km → null', () => {
  const r = parseTrackLength({ WeekendInfo: { TrackLength: 'unknown' } });
  assert.equal(r, null);
});

test('parseTrackLength: число замість рядка теж парситься (String() coerce)', () => {
  // Захист від випадку, якщо iRacing колись віддасть число.
  const r = parseTrackLength({ WeekendInfo: { TrackLength: 5.149 } });
  // "5.149" не містить "km", тому null. Документуємо як обмеження.
  assert.equal(r, null);
});

// ---------- findNearestCar ----------
//
// Поверхні (CarIdxTrackSurface):
//   -1 NotInWorld, 0 OffTrack, 1 InPitStall, 2 ApproachingPits, 3 OnTrack
// Виключаються: -1, 1, 2 (а також onPit[i] === true).
// 0 (OffTrack) НЕ виключається явно — машина на траві поруч все ще загроза.

const ON_TRACK = 3;
const TRACK_LEN = 5000;
const CAR_LEN = 4.7;
const FACTOR = 1.5;

function buildSnapshot({ positions, surfaces, onPit }) {
  return {
    CarIdxLapDistPct: positions,
    CarIdxTrackSurface: surfaces || positions.map(() => ON_TRACK),
    CarIdxOnPitRoad: onPit || positions.map(() => false),
  };
}

test('findNearestCar: знаходить найближчого сусіда попереду', () => {
  // playerIdx=0 на 50%, opp на 50.05% → +0.05% * 5000м = 2.5м (попереду)
  const v = buildSnapshot({ positions: [0.5, 0.5005] });
  const r = findNearestCar(v, 0, TRACK_LEN, CAR_LEN, FACTOR);
  assert.ok(r);
  assert.equal(r.idx, 1);
  assert.ok(Math.abs(r.deltaMeters - 2.5) < 1e-6);
});

test('findNearestCar: знаходить сусіда позаду (від\'ємна дельта)', () => {
  const v = buildSnapshot({ positions: [0.5, 0.4995] });
  const r = findNearestCar(v, 0, TRACK_LEN, CAR_LEN, FACTOR);
  assert.ok(r);
  assert.equal(r.idx, 1);
  assert.ok(Math.abs(r.deltaMeters - -2.5) < 1e-6);
});

test('findNearestCar: wrap-around — сусід через лінію старт/фініш', () => {
  // playerIdx=0 на 0.001 (одразу після фінішу), opp на 0.999 (одразу перед).
  // Без wrap: diff = 0.998 → +4990 м. З wrap: diff = -0.002 → -10 м.
  // 10м > carLen*1.5 = 7.05м → не повинен потрапити.
  const v = buildSnapshot({ positions: [0.001, 0.999] });
  let r = findNearestCar(v, 0, TRACK_LEN, CAR_LEN, FACTOR);
  assert.equal(r, null, 'на 10м не повинен бачити (поза вікном пошуку)');

  // Стискаємо: player 0.0005, opp 0.9995 → wrap diff = -0.001 → -5м, в межах 7.05м.
  const v2 = buildSnapshot({ positions: [0.0005, 0.9995] });
  r = findNearestCar(v2, 0, TRACK_LEN, CAR_LEN, FACTOR);
  assert.ok(r, 'після wrap сусід має знайтися');
  assert.equal(r.idx, 1);
  assert.ok(r.deltaMeters < 0, 'сусід ПОЗАДУ після wrap (від\'ємна дельта)');
  assert.ok(Math.abs(Math.abs(r.deltaMeters) - 5) < 1e-6);
});

test('findNearestCar: машини в піті ігноруються (CarIdxOnPitRoad=true)', () => {
  const v = buildSnapshot({
    positions: [0.5, 0.5001, 0.5002],
    onPit:    [false, true, false],   // idx 1 в піті
  });
  const r = findNearestCar(v, 0, TRACK_LEN, CAR_LEN, FACTOR);
  assert.ok(r);
  assert.equal(r.idx, 2, 'обрав idx=2, бо idx=1 у піті');
});

test('findNearestCar: NotInWorld (surface=-1) ігнорується', () => {
  const v = buildSnapshot({
    positions: [0.5, 0.5001, 0.5002],
    surfaces:  [ON_TRACK, -1, ON_TRACK],
  });
  const r = findNearestCar(v, 0, TRACK_LEN, CAR_LEN, FACTOR);
  assert.equal(r.idx, 2);
});

test('findNearestCar: InPitStall (surface=1) ігнорується', () => {
  const v = buildSnapshot({
    positions: [0.5, 0.5001, 0.5002],
    surfaces:  [ON_TRACK, 1, ON_TRACK],
  });
  const r = findNearestCar(v, 0, TRACK_LEN, CAR_LEN, FACTOR);
  assert.equal(r.idx, 2);
});

test('findNearestCar: ApproachingPits (surface=2) ігнорується', () => {
  const v = buildSnapshot({
    positions: [0.5, 0.5001, 0.5002],
    surfaces:  [ON_TRACK, 2, ON_TRACK],
  });
  const r = findNearestCar(v, 0, TRACK_LEN, CAR_LEN, FACTOR);
  assert.equal(r.idx, 2);
});

test('findNearestCar: OffTrack (surface=0) НЕ ігнорується', () => {
  // Машина на траві поруч все ще загроза — не виключаємо.
  const v = buildSnapshot({
    positions: [0.5, 0.5001],
    surfaces:  [ON_TRACK, 0],
  });
  const r = findNearestCar(v, 0, TRACK_LEN, CAR_LEN, FACTOR);
  assert.ok(r, 'OffTrack сусід має бути врахований');
  assert.equal(r.idx, 1);
});

test('findNearestCar: position < 0 (не в світі) ігнорується', () => {
  // iRacing іноді віддає -1 для CarIdxLapDistPct в неактивних слотах.
  const v = buildSnapshot({
    positions: [0.5, -1, 0.5002],
  });
  const r = findNearestCar(v, 0, TRACK_LEN, CAR_LEN, FACTOR);
  assert.equal(r.idx, 2);
});

test('findNearestCar: position == null ігнорується', () => {
  const v = buildSnapshot({
    positions: [0.5, null, 0.5002],
  });
  const r = findNearestCar(v, 0, TRACK_LEN, CAR_LEN, FACTOR);
  assert.equal(r.idx, 2);
});

test('findNearestCar: жоден сусід не в межах → null', () => {
  // Усі далеко: > carLen*1.5 = 7.05 м
  const v = buildSnapshot({
    positions: [0.5, 0.6, 0.7],
  });
  const r = findNearestCar(v, 0, TRACK_LEN, CAR_LEN, FACTOR);
  assert.equal(r, null);
});

test('findNearestCar: гравця власна позиція пропускається (i === playerIdx)', () => {
  const v = buildSnapshot({
    positions: [0.5, 0.6],
  });
  const r = findNearestCar(v, 0, TRACK_LEN, CAR_LEN, FACTOR);
  assert.equal(r, null, '0.6 поза вікном; 0.5 (свою) не повинен взяти');
});

test('findNearestCar: відсутній playerPct → null', () => {
  const v = buildSnapshot({
    positions: [null, 0.5],
  });
  const r = findNearestCar(v, 0, TRACK_LEN, CAR_LEN, FACTOR);
  assert.equal(r, null);
});

test('findNearestCar: серед декількох обирає НАЙБЛИЖЧОГО за |delta|', () => {
  // idx1 +5м, idx2 -3м, idx3 +1м. Очікуємо idx3.
  const positions = [0.5, 0.5 + 5/TRACK_LEN, 0.5 - 3/TRACK_LEN, 0.5 + 1/TRACK_LEN];
  const v = buildSnapshot({ positions });
  const r = findNearestCar(v, 0, TRACK_LEN, CAR_LEN, FACTOR);
  assert.equal(r.idx, 3);
  assert.ok(Math.abs(r.deltaMeters - 1) < 1e-6);
});

test('findNearestCar: точна нічия по |delta| → перший в порядку перебору', () => {
  // idx1 на +2м, idx2 на -2м. Цикл йде i=0..N, тому виграє idx1
  // (умова "<", не "<="). Документуємо детермінізм.
  const positions = [0.5, 0.5 + 2/TRACK_LEN, 0.5 - 2/TRACK_LEN];
  const v = buildSnapshot({ positions });
  const r = findNearestCar(v, 0, TRACK_LEN, CAR_LEN, FACTOR);
  assert.equal(r.idx, 1);
});

test('findNearestCar: searchRangeFactor розширює вікно', () => {
  // Сусід на 10м. carLen=4.7, factor=1.5 → ліміт 7.05м (відкидає).
  // factor=2.5 → ліміт 11.75м (приймає).
  const v = buildSnapshot({
    positions: [0.5, 0.5 + 10/TRACK_LEN],
  });
  assert.equal(findNearestCar(v, 0, TRACK_LEN, CAR_LEN, 1.5), null);
  const r = findNearestCar(v, 0, TRACK_LEN, CAR_LEN, 2.5);
  assert.ok(r);
  assert.equal(r.idx, 1);
});

test('findNearestCar: порожній positions → null', () => {
  const v = { CarIdxLapDistPct: [], CarIdxTrackSurface: [], CarIdxOnPitRoad: [] };
  const r = findNearestCar(v, 0, TRACK_LEN, CAR_LEN, FACTOR);
  assert.equal(r, null);
});

// ---------- pushHistory ----------

test('pushHistory: звичайне додавання запису', () => {
  const h = new Map();
  pushHistory(h, 5, 2.3, 1000, 12);
  const arr = h.get(5);
  assert.ok(arr);
  assert.equal(arr.length, 1);
  assert.equal(arr[0].t, 1000);
  assert.equal(arr[0].delta, 2.3);
});

test('pushHistory: витісняє найстаріший запис при перевищенні windowSize', () => {
  const h = new Map();
  // Заповнюємо рівно windowSize=3 записів.
  pushHistory(h, 1, 1.0, 100, 3);
  pushHistory(h, 1, 2.0, 200, 3);
  pushHistory(h, 1, 3.0, 300, 3);
  // Четвертий: oldest (t=100) має витіснитись.
  pushHistory(h, 1, 4.0, 400, 3);
  const arr = h.get(1);
  assert.equal(arr.length, 3);
  assert.equal(arr[0].t, 200, 'найстаріший (t=100) має бути витіснений');
  assert.equal(arr[2].t, 400, 'новий запис на кінці');
});

test('pushHistory: windowSize=1 — зберігає тільки останній запис', () => {
  const h = new Map();
  pushHistory(h, 7, 1.0, 100, 1);
  pushHistory(h, 7, 2.0, 200, 1);
  const arr = h.get(7);
  assert.equal(arr.length, 1);
  assert.equal(arr[0].t, 200);
  assert.equal(arr[0].delta, 2.0);
});

// ---------- computeClosingRate ----------

test('computeClosingRate: < 2 семплів → 0', () => {
  const h = new Map();
  // Жодного запису.
  assert.equal(computeClosingRate(h, 3), 0);
  // Один запис.
  pushHistory(h, 3, 5.0, 1000, 12);
  assert.equal(computeClosingRate(h, 3), 0);
});

test('computeClosingRate: dt == 0 → 0', () => {
  const h = new Map();
  // Два записи з однаковим timestamp.
  pushHistory(h, 2, 5.0, 1000, 12);
  pushHistory(h, 2, 3.0, 1000, 12);
  assert.equal(computeClosingRate(h, 2), 0);
});

test('computeClosingRate: |delta| зменшується → додатний closing rate', () => {
  // Машина наближається: |delta| зменшилась з 6м до 2м за 2с → rate=2 m/s.
  const h = new Map();
  pushHistory(h, 1, 6.0, 1000, 12);
  pushHistory(h, 1, 2.0, 3000, 12);
  const rate = computeClosingRate(h, 1);
  assert.ok(Math.abs(rate - 2.0) < 1e-9, `очікувано 2.0, отримано ${rate}`);
});

test('computeClosingRate: |delta| збільшується → від\'ємний rate (розходження)', () => {
  // Машина віддаляється: |delta| збільшилась з 2м до 6м за 2с → rate=-2 m/s.
  const h = new Map();
  pushHistory(h, 1, 2.0, 1000, 12);
  pushHistory(h, 1, 6.0, 3000, 12);
  const rate = computeClosingRate(h, 1);
  assert.ok(Math.abs(rate - (-2.0)) < 1e-9, `очікувано -2.0, отримано ${rate}`);
});

// ---------- pruneStaleHistory ----------

test('pruneStaleHistory: записи старіші за maxAgeMs видаляються', () => {
  const h = new Map();
  // Запис для idx=1, остання відмітка t=100.
  pushHistory(h, 1, 5.0, 100, 12);
  // nowMs=700, maxAgeMs=500 → 700-100=600 > 500 → видалити.
  pruneStaleHistory(h, null, 700, 500);
  assert.equal(h.has(1), false, 'стаілий запис має бути видалений');
});

test('pruneStaleHistory: поточний currentIdx зберігається навіть якщо старий', () => {
  const h = new Map();
  pushHistory(h, 1, 5.0, 100, 12);
  // idx=1 — поточний (currentIdx), тому не видаляємо незалежно від віку.
  pruneStaleHistory(h, 1, 700, 500);
  assert.equal(h.has(1), true, 'currentIdx не видаляється');
});

test('pruneStaleHistory: свіжі записи виживають', () => {
  const h = new Map();
  // Запис для idx=2 зроблений нещодавно (400ms тому при maxAge=500).
  pushHistory(h, 2, 3.0, 300, 12);
  pruneStaleHistory(h, null, 700, 500);
  assert.equal(h.has(2), true, 'свіжий запис має зберігатися');
});

test('pruneStaleHistory: видаляє тільки стаілі — свіжі залишаються', () => {
  const h = new Map();
  pushHistory(h, 10, 1.0, 100, 12); // стаілий (вік 600ms)
  pushHistory(h, 20, 1.0, 400, 12); // свіжий  (вік 300ms)
  pruneStaleHistory(h, null, 700, 500);
  assert.equal(h.has(10), false, 'idx=10 старий — видалити');
  assert.equal(h.has(20), true,  'idx=20 свіжий — зберегти');
});

// ---------- trackSideEntered ----------

test('trackSideEntered: встановлює timestamp коли машина з\'являється на боці', () => {
  const sideMap = { left: null, right: null };
  const result = trackSideEntered(sideMap, 'left', true, 5000);
  // При першій появі timestamp = 5000, тривалість = 0.
  assert.equal(sideMap.left, 5000, 'timestamp має бути встановлений');
  assert.equal(result, 0, 'тривалість = 0 у момент появи');
});

test('trackSideEntered: тривалість збільшується на наступних тіках', () => {
  const sideMap = { left: null, right: null };
  trackSideEntered(sideMap, 'left', true, 5000);
  const result = trackSideEntered(sideMap, 'left', true, 5200);
  assert.equal(result, 200, 'тривалість = 200ms');
});

test('trackSideEntered: не змінює timestamp коли машина вже на боці', () => {
  const sideMap = { left: 3000, right: null };
  // Машина вже на лівому боці з t=3000, зараз t=4000.
  trackSideEntered(sideMap, 'left', true, 4000);
  assert.equal(sideMap.left, 3000, 'timestamp не має перезаписатись');
});

test('trackSideEntered: очищає timestamp коли машина залишає бік', () => {
  const sideMap = { left: 3000, right: null };
  const result = trackSideEntered(sideMap, 'left', false, 4000);
  assert.equal(sideMap.left, null, 'timestamp має бути очищено');
  assert.equal(result, 0, 'тривалість = 0 після виходу');
});

test('trackSideEntered: правий та лівий боки незалежні', () => {
  const sideMap = { left: null, right: null };
  trackSideEntered(sideMap, 'left',  true, 1000);
  trackSideEntered(sideMap, 'right', true, 2000);
  assert.equal(sideMap.left,  1000);
  assert.equal(sideMap.right, 2000);
  // Прибираємо зліва — правий не зачіпається.
  trackSideEntered(sideMap, 'left', false, 3000);
  assert.equal(sideMap.left,  null);
  assert.equal(sideMap.right, 2000);
});

// ---------- computeDriverCount ----------
const { computeDriverCount } = require('../telemetry');

test('computeDriverCount: null CarIdxTrackSurface → null', () => {
  assert.equal(computeDriverCount({ CarIdxTrackSurface: null }), null);
});

test('computeDriverCount: missing field → null', () => {
  assert.equal(computeDriverCount({}), null);
});

test('computeDriverCount: empty array → null', () => {
  assert.equal(computeDriverCount({ CarIdxTrackSurface: [] }), null);
});

test('computeDriverCount: all -1 (none in world) → { total: 0 }', () => {
  assert.deepEqual(computeDriverCount({ CarIdxTrackSurface: [-1, -1, -1] }), { total: 0 });
});

test('computeDriverCount: mixed surfaces → counts non-(-1)', () => {
  // -1=NotInWorld, 0=OffTrack, 1=InPitStall, 2=ApproachingPits, 3=OnTrack
  assert.deepEqual(computeDriverCount({ CarIdxTrackSurface: [-1, 3, 1, -1, 0] }), { total: 3 });
});

test('computeDriverCount: all in-world (no -1 entries) → { total: 3 }', () => {
  assert.deepEqual(computeDriverCount({ CarIdxTrackSurface: [3, 3, 3] }), { total: 3 });
});

test('computeDriverCount: pace car CarIdx with valid surface is excluded', () => {
  // Rolling-start formation lap: pace-car (CarIdx 0) має валідну track-surface
  // (3=OnTrack), без paceCarIdxSet driver-count показав би N+1 (=3 замість 2).
  assert.deepEqual(
    computeDriverCount({ CarIdxTrackSurface: [3, 3, 3], paceCarIdxSet: new Set([0]) }),
    { total: 2 },
  );
});

test('computeDriverCount: no paceCarIdxSet provided → existing behaviour preserved', () => {
  // Regression-lock byte-identical для legacy / mock / pre-identification window.
  assert.deepEqual(computeDriverCount({ CarIdxTrackSurface: [3, 3, 3] }), { total: 3 });
});

// ---------- findNearestCars (top-N) ----------
//
// findNearestCars(v, playerIdx, trackLength, carLen, factor, n) повертає
// до n найближчих кандидатів, відсортованих за |delta| ASC. Ті ж фільтри,
// що й findNearestCar (NotInWorld, OnPitRoad, InPitStall, ApproachingPits, OffSearch).

test('findNearestCars: повертає масив відсортовано за |delta| ASC', () => {
  // idx1 +5м, idx2 -3м, idx3 +1м. Очікуємо порядок: idx3, idx2, idx1.
  const positions = [0.5, 0.5 + 5/TRACK_LEN, 0.5 - 3/TRACK_LEN, 0.5 + 1/TRACK_LEN];
  const v = buildSnapshot({ positions });
  const list = findNearestCars(v, 0, TRACK_LEN, CAR_LEN, FACTOR, 3);
  assert.equal(list.length, 3);
  assert.equal(list[0].idx, 3, '+1м найближчий');
  assert.equal(list[1].idx, 2, '-3м другий');
  assert.equal(list[2].idx, 1, '+5м третій');
});

test('findNearestCars: cap n обмежує довжину результату', () => {
  const positions = [0.5, 0.5 + 5/TRACK_LEN, 0.5 - 3/TRACK_LEN, 0.5 + 1/TRACK_LEN];
  const v = buildSnapshot({ positions });
  const list = findNearestCars(v, 0, TRACK_LEN, CAR_LEN, FACTOR, 2);
  assert.equal(list.length, 2);
  assert.equal(list[0].idx, 3);
  assert.equal(list[1].idx, 2);
});

test('findNearestCars: n за замовчуванням = 2', () => {
  const positions = [0.5, 0.5 + 5/TRACK_LEN, 0.5 - 3/TRACK_LEN, 0.5 + 1/TRACK_LEN];
  const v = buildSnapshot({ positions });
  const list = findNearestCars(v, 0, TRACK_LEN, CAR_LEN, FACTOR);
  assert.equal(list.length, 2);
});

test('findNearestCars: пустий результат при відсутності кандидатів у радіусі', () => {
  const v = buildSnapshot({ positions: [0.5, 0.6, 0.7] });
  const list = findNearestCars(v, 0, TRACK_LEN, CAR_LEN, FACTOR, 5);
  assert.deepEqual(list, []);
});

test('findNearestCars: відсутній playerPct → []', () => {
  const v = buildSnapshot({ positions: [null, 0.5] });
  const list = findNearestCars(v, 0, TRACK_LEN, CAR_LEN, FACTOR, 2);
  assert.deepEqual(list, []);
});

test('findNearestCars: фільтрація піт/NotInWorld застосовується (як у findNearestCar)', () => {
  // idx1 в піті (близько), idx2 NotInWorld, idx3 валідний далеко
  const v = buildSnapshot({
    positions: [0.5, 0.5001, 0.5002, 0.5 + 5/TRACK_LEN],
    surfaces:  [3, 3, -1, 3],
    onPit:     [false, true, false, false],
  });
  const list = findNearestCars(v, 0, TRACK_LEN, CAR_LEN, FACTOR, 5);
  assert.equal(list.length, 1, 'тільки idx3 проходить');
  assert.equal(list[0].idx, 3);
});

test('findNearestCar: тонкий wrapper навколо findNearestCars(...)[0]', () => {
  // Dual-call перевірка: findNearestCar повертає те ж саме, що cars[0].
  const positions = [0.5, 0.5 + 5/TRACK_LEN, 0.5 - 3/TRACK_LEN, 0.5 + 1/TRACK_LEN];
  const v = buildSnapshot({ positions });
  const single = findNearestCar(v, 0, TRACK_LEN, CAR_LEN, FACTOR);
  const list = findNearestCars(v, 0, TRACK_LEN, CAR_LEN, FACTOR, 5);
  assert.deepEqual(single, list[0]);
});

// ---------- Side-attribution через process() ----------
//
// iRSDK не дає бічної координати — тільки global CarLeftRight flag.
// process() підтримує state.sideAttr.{leftIdx,rightIdx} і призначає машини
// до сторін через state-машину (CarLeft → запам'ятати idx як left,
// CarRight → як right, у CarLeftRight reconcile зі state, інакше sidesUnknown). overlapLeft/overlapRight тоді обчислюються
// окремо з positions[leftIdx] та positions[rightIdx].

const core = require('../lib/telemetry-core');
const LR = core.LR;

function makeFrameLR({ positions, lr, lapDistPct = 0.5 }) {
  return {
    values: {
      CarIdxLapDistPct:   positions,
      CarIdxTrackSurface: positions.map(() => 3),
      CarIdxOnPitRoad:    positions.map(() => false),
      CarLeftRight:       lr,
      PlayerCarIdx:       0,
      LapDistPct:         lapDistPct,
    },
  };
}

const SA_CFG = { carLength: 4.7, searchRangeFactor: 1.5 };
const SA_SESSION = { WeekendInfo: { TrackLength: '5.00 km' } };

test('side-attr: Clear → leftIdx/rightIdx обнулені', () => {
  const state = core.makeState();
  const r = core.process(makeFrameLR({ positions: [0.5, 0.5 + 2/5000], lr: LR.Clear }), SA_SESSION, state, SA_CFG);
  assert.equal(state.sideAttr.leftIdx, null);
  assert.equal(state.sideAttr.rightIdx, null);
  assert.equal(r.overlapLeft, 0);
  assert.equal(r.overlapRight, 0);
});

test('side-attr: CarLeft → leftIdx = nearest, rightIdx = null', () => {
  const state = core.makeState();
  // playerIdx=0; idx1 на +2м (попереду)
  const r = core.process(makeFrameLR({ positions: [0.5, 0.5 + 2/5000], lr: LR.CarLeft }), SA_SESSION, state, SA_CFG);
  assert.equal(state.sideAttr.leftIdx, 1);
  assert.equal(state.sideAttr.rightIdx, null);
  assert.ok(r.overlapLeft > 0, 'лівий бар має overlap > 0');
  assert.equal(r.overlapRight, 0, 'правий бар порожній');
});

test('side-attr: CarRight → rightIdx = nearest, leftIdx = null', () => {
  const state = core.makeState();
  const r = core.process(makeFrameLR({ positions: [0.5, 0.5 - 2/5000], lr: LR.CarRight }), SA_SESSION, state, SA_CFG);
  assert.equal(state.sideAttr.leftIdx, null);
  assert.equal(state.sideAttr.rightIdx, 1);
  assert.equal(r.overlapLeft, 0);
  assert.ok(r.overlapRight > 0);
});

test('side-attr: CarLeft → CarLeftRight reconcile: leftIdx preserved, інший → rightIdx', () => {
  const state = core.makeState();
  // Frame 1: CarLeft, idx1 поруч → leftIdx = 1.
  core.process(makeFrameLR({ positions: [0.5, 0.5 + 2/5000], lr: LR.CarLeft }), SA_SESSION, state, SA_CFG);
  assert.equal(state.sideAttr.leftIdx, 1);

  // Frame 2: CarLeftRight, idx1 (попередній лівий) + idx2 (новий справа).
  // idx1 на +2м, idx2 на -3м. cars[0]=idx1 (ближчий), cars[1]=idx2.
  // Reconcile: idx1 == prevL → leftIdx=1, rightIdx=2.
  const r = core.process(makeFrameLR({
    positions: [0.5, 0.5 + 2/5000, 0.5 - 3/5000],
    lr: LR.CarLeftRight,
  }), SA_SESSION, state, SA_CFG);
  assert.equal(state.sideAttr.leftIdx, 1, 'lefIdx preserved через reconcile');
  assert.equal(state.sideAttr.rightIdx, 2);
  // overlap для idx1: 1 - 2/4.7 ≈ 0.574
  // overlap для idx2: 1 - 3/4.7 ≈ 0.362
  assert.ok(Math.abs(r.overlapLeft - (1 - 2/4.7)) < 1e-6);
  assert.ok(Math.abs(r.overlapRight - (1 - 3/4.7)) < 1e-6);
  assert.notEqual(r.overlapLeft, r.overlapRight, 'бари НЕ однакові');
});

test('side-attr: CarRight → CarLeftRight reconcile: rightIdx preserved, інший → leftIdx', () => {
  const state = core.makeState();
  // Frame 1: CarRight, idx1 поруч → rightIdx = 1.
  core.process(makeFrameLR({ positions: [0.5, 0.5 - 1/5000], lr: LR.CarRight }), SA_SESSION, state, SA_CFG);
  assert.equal(state.sideAttr.rightIdx, 1);

  // Frame 2: CarLeftRight, idx1 (попередній правий) + idx2 (новий зліва).
  const r = core.process(makeFrameLR({
    positions: [0.5, 0.5 - 1/5000, 0.5 + 2/5000],
    lr: LR.CarLeftRight,
  }), SA_SESSION, state, SA_CFG);
  assert.equal(state.sideAttr.rightIdx, 1, 'rightIdx preserved через reconcile');
  assert.equal(state.sideAttr.leftIdx, 2);
  assert.notEqual(r.overlapLeft, r.overlapRight);
});

test('side-attr: одразу 3-wide → сторони невідомі, поки одна з машин не лишиться сама', () => {
  const state = core.makeState();
  const positions = [0.5, 0.5 + 2/5000, 0.5 - 3/5000];
  const wide = makeFrameLR({ positions, lr: LR.CarLeftRight });
  core.process(makeFrameLR({ positions, lr: LR.Clear }), SA_SESSION, state, SA_CFG);

  for (let i = 0; i < 3; i++) {
    const r = core.process(wide, SA_SESSION, state, SA_CFG);
    assert.equal(r.sidesUnknown, true);
    assert.ok(r.hasLeft && r.hasRight, 'що машини є з обох боків — відомо точно');
    assert.deepEqual(state.sideAttr, { leftIdx: null, rightIdx: null }, 'здогад не запам\'ятовується');
  }
  // Права поїхала: ліва — це idx1. Далі 3-wide вже з відомими сторонами.
  core.process(makeFrameLR({ positions, lr: LR.CarLeft }), SA_SESSION, state, SA_CFG);
  const r = core.process(wide, SA_SESSION, state, SA_CFG);
  assert.equal(r.sidesUnknown, false);
  assert.deepEqual(state.sideAttr, { leftIdx: 1, rightIdx: 2 });
});

test('side-attr: одразу 3-wide, а в радіусі одна машина → сторона теж невідома', () => {
  const r = core.process(makeFrameLR({ positions: [0.5, 0.5 + 2/5000], lr: LR.CarLeftRight }), SA_SESSION, core.makeState(), SA_CFG);
  assert.equal(r.sidesUnknown, true);
});

test('side-attr: 3-wide → Clear → leftIdx/rightIdx обнулені', () => {
  const state = core.makeState();
  const positions = [0.5, 0.5 + 2/5000, 0.5 - 3/5000];
  core.process(makeFrameLR({ positions, lr: LR.CarLeft }), SA_SESSION, state, SA_CFG);
  core.process(makeFrameLR({ positions, lr: LR.CarLeftRight }), SA_SESSION, state, SA_CFG);
  assert.notEqual(state.sideAttr.rightIdx, null);
  core.process(makeFrameLR({ positions, lr: LR.Clear }), SA_SESSION, state, SA_CFG);
  assert.deepEqual(state.sideAttr, { leftIdx: null, rightIdx: null });
});

test('side-attr: TwoCarsLeft → leftIdx = nearest, rightIdx = null', () => {
  const state = core.makeState();
  const r = core.process(makeFrameLR({
    positions: [0.5, 0.5 + 1/5000, 0.5 + 3/5000],
    lr: LR.TwoCarsLeft,
  }), SA_SESSION, state, SA_CFG);
  assert.equal(state.sideAttr.leftIdx, 1, 'nearest (idx1 +1м) → лівий');
  assert.equal(state.sideAttr.rightIdx, null);
  assert.ok(r.overlapLeft > 0);
  assert.equal(r.overlapRight, 0);
});

test('side-attr: TwoCarsRight → rightIdx = nearest, leftIdx = null', () => {
  const state = core.makeState();
  const r = core.process(makeFrameLR({
    positions: [0.5, 0.5 - 1/5000, 0.5 - 3/5000],
    lr: LR.TwoCarsRight,
  }), SA_SESSION, state, SA_CFG);
  assert.equal(state.sideAttr.rightIdx, 1);
  assert.equal(state.sideAttr.leftIdx, null);
  assert.equal(r.overlapLeft, 0);
  assert.ok(r.overlapRight > 0);
});

test('side-attr: payload містить overlapLeft/overlapRight/phaseLeft/phaseRight', () => {
  const state = core.makeState();
  const r = core.process(makeFrameLR({
    positions: [0.5, 0.5 + 2/5000, 0.5 - 3/5000],
    lr: LR.CarLeftRight,
  }), SA_SESSION, state, SA_CFG);
  assert.ok('overlapLeft' in r);
  assert.ok('overlapRight' in r);
  assert.ok('phaseLeft' in r);
  assert.ok('phaseRight' in r);
  assert.ok('deltaLeftMeters' in r);
  assert.ok('deltaRightMeters' in r);
  // Backward-compat fields лишаються:
  assert.ok('overlap' in r);
  assert.ok('phase' in r);
  assert.ok('deltaMeters' in r);
});

test('side-attr: preserveAcrossDisconnect скидає sideAttr (carIdx-маппінг невалідний)', () => {
  const state = core.makeState();
  core.process(makeFrameLR({ positions: [0.5, 0.5 + 2/5000], lr: LR.CarLeft }), SA_SESSION, state, SA_CFG);
  assert.equal(state.sideAttr.leftIdx, 1);

  core.preserveAcrossDisconnect(state);
  assert.equal(state.sideAttr.leftIdx, null, 'після disconnect carIdx-маппінг очищено');
  assert.equal(state.sideAttr.rightIdx, null);
});

test('preserveAcrossDisconnect: detection history очищується (carIdx-слоти невалідні)', () => {
  const state = core.makeState();
  state.history.set(1, [{ t: 100, delta: 5 }]);
  state.history.set(2, [{ t: 100, delta: -3 }]);

  core.preserveAcrossDisconnect(state);

  assert.equal(state.history.size, 0,
    'history скидається на disconnect — closing-rate вікно з минулого конекту невалідне');
});

test('preserveAcrossDisconnect: sideEntered скидається (час-поруч не переживає disconnect)', () => {
  const state = core.makeState();
  state.sideEntered = { left: 1000, right: 2000 };

  core.preserveAcrossDisconnect(state);

  assert.equal(state.sideEntered.left, null);
  assert.equal(state.sideEntered.right, null);
});

// ---------- resetForNewSession ----------

test('resetForNewSession: sideAttr скидається (carIdx-маппінг між сесіями невалідний)', () => {
  const state = core.makeState();
  state.sideAttr.leftIdx = 3;
  state.sideAttr.rightIdx = 7;

  core.resetForNewSession(state);

  assert.equal(state.sideAttr.leftIdx, null);
  assert.equal(state.sideAttr.rightIdx, null);
});

test('resetForNewSession: detection history зберігається', () => {
  const state = core.makeState();
  state.history.set(1, [{ t: 100, delta: 5 }]);

  core.resetForNewSession(state);

  assert.equal(state.history.size, 1,
    'detection history ЗБЕРІГАЄТЬСЯ — resetForNewSession не повинен її чіпати (vs. resetForNewCar)');
});

// ---------- resetForNewCar ----------

test('resetForNewCar: detection history + sideAttr + sideEntered обнулені', () => {
  const state = core.makeState();
  state.history.set(1, [{ t: 100, delta: 5 }]);
  state.sideEntered = { left: 1000, right: null };
  state.sideAttr.leftIdx = 3;
  state.sideAttr.rightIdx = 7;

  core.resetForNewCar(state);

  assert.equal(state.history.size, 0, 'detection history скидається — carIdx-маппінг невалідний');
  assert.equal(state.sideEntered.left, null);
  assert.equal(state.sideEntered.right, null);
  assert.equal(state.sideAttr.leftIdx, null);
  assert.equal(state.sideAttr.rightIdx, null);
});

// ===== Точність overlap: довжина траси, S/F, прив'язка сторони =====

const TRACK = (km) => ({ WeekendInfo: { TrackLength: `${km} km` } });

test('overlap: невідома довжина траси → сторона видима, але без вигаданого відсотка', () => {
  // На Nordschleife (25 км) дельта 0.0004 кола = 10 м. Зі старим fallback 5000 м
  // виходило 2 м і overlap 57% замість 0.
  const state = core.makeState();
  const r = core.process(makeFrameLR({ positions: [0.5, 0.5004], lr: LR.CarLeft }), null, state, SA_CFG);
  assert.equal(r.hasLeft, true, 'сторону iRacing повідомив — показуємо');
  assert.equal(r.overlapLeft, 0);
  assert.equal(r.deltaLeftMeters, null);
  assert.equal(r.deltaMeters, null);
});

test('overlap: відсоток правильний через лінію старт/фініш в обидва боки', () => {
  // 7 км траса, дельта 1.41 м = 30% довжини 4.7 → overlap 70%.
  const d = 1.41 / 7000;
  const ahead = core.process(makeFrameLR({ positions: [1 - d / 2, d / 2], lr: LR.CarLeft }), TRACK(7), core.makeState(), SA_CFG);
  assert.ok(Math.abs(ahead.overlapLeft - 0.7) < 0.001, `got ${ahead.overlapLeft}`);
  assert.equal(ahead.phaseLeft, 1);
  const behind = core.process(makeFrameLR({ positions: [d / 2, 1 - d / 2], lr: LR.CarRight }), TRACK(7), core.makeState(), SA_CFG);
  assert.ok(Math.abs(behind.overlapRight - 0.7) < 0.001, `got ${behind.overlapRight}`);
  assert.equal(behind.phaseRight, -1);
});

test('side-attr: 3-wide з одним кандидатом не малює одну машину на обох барах', () => {
  const state = core.makeState();
  const s = TRACK(5);
  // Машина 1 їде ліворуч, трохи попереду.
  core.process(makeFrameLR({ positions: [0.5, 0.5 + 1 / 5000], lr: LR.CarLeft }), s, state, SA_CFG);
  // Праворуч з'явилась друга, але у радіус пошуку вона не потрапила.
  const r = core.process(makeFrameLR({ positions: [0.5, 0.5 + 1 / 5000], lr: LR.CarLeftRight }), s, state, SA_CFG);
  assert.equal(state.sideAttr.leftIdx, 1, 'ліва лишається лівою');
  assert.equal(state.sideAttr.rightIdx, null, 'права невідома');
  assert.ok(r.overlapLeft > 0.7);
  assert.equal(r.overlapRight, 0);
});

test('findNearestCars: гравець поза світом (LapDistPct = -1) не має сусідів', () => {
  const v = { CarIdxLapDistPct: [-1, 0.0001], CarIdxTrackSurface: [-1, 3], CarIdxOnPitRoad: [false, false] };
  assert.deepEqual(core.findNearestCars(v, 0, 5000, 4.7, 1.5), []);
});

test('process: showDriverCount=false → лічильник не рахується, бари працюють', () => {
  const frame = makeFrameLR({ positions: [0.5, 0.5 + 2 / 5000], lr: LR.CarLeft });
  frame.values.CarIdxTrackSurface = [3, 3];
  assert.deepEqual(core.process(frame, SA_SESSION, core.makeState(), SA_CFG).driverCount, { total: 2 });
  const off = core.process(frame, SA_SESSION, core.makeState(), { ...SA_CFG, showDriverCount: false });
  assert.equal(off.driverCount, null);
  assert.ok(off.overlapLeft > 0);
});
