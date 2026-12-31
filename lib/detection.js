// @ts-check
// Детекція машин і утиліти геометрії: closing rate, side-tracking, nearest car,
// driver count. Також shared-utils (clamp01, parseTrackLength) — використовуються
// тільки тут у production, але історично експортувалися з telemetry-core.js,
// тому facade ./telemetry-core.js їх продовжує re-експортувати.

/**
 * Сирі значення одного телеметричного кадру (шим з polling-петлі або тесту).
 * Усі поля опціональні — відсутнє поле трактується як відсутнє значення.
 * @typedef {Object} TelemetryValues
 * @property {number[]} [CarIdxLapDistPct]
 * @property {number[]} [CarIdxTrackSurface]
 * @property {boolean[]} [CarIdxOnPitRoad]
 * @property {number} [CarLeftRight]
 * @property {number} [PlayerCarIdx]
 * @property {number} [CamCarIdx]
 * @property {boolean} [IsOnTrack]
 * @property {number} [SessionNum]
 * @property {Set<number>} [paceCarIdxSet]
 * @property {Map<number, string>} [carPaths]  — CarIdx → CarPath із session string
 */

const FALLBACK_CAR_LENGTH = 4.7;       // метри
const HISTORY_FRAMES = 12;             // вікно для згладжування closing rate (~200ms)
const FALLBACK_SEARCH_FACTOR = 1.5;

const LR = {
  Off: 0,
  Clear: 1,
  CarLeft: 2,
  CarRight: 3,
  CarLeftRight: 4,
  TwoCarsLeft: 5,
  TwoCarsRight: 6,
};

/**
 * Обмежує число до відрізку [0, 1].
 * @param {number} x
 * @returns {number}
 */
function clamp01(x) {
  return Math.max(0, Math.min(1, x));
}

/**
 * Витягує довжину треку в метрах із sessionData iRSDK.
 * Приклад формату: "5.149 km". Повертає null якщо поле відсутнє або непарсовне.
 * @param {object|null|undefined} session  — об'єкт sessionData ({ WeekendInfo: ... })
 * @returns {number|null}
 */
function parseTrackLength(session) {
  if (!session) return null;
  const wi = session.WeekendInfo;
  if (!wi || !wi.TrackLength) return null;
  // приклад: "5.149 km". iRacing віддає крапку як десятковий роздільник,
  // але якщо колись локаль підкине кому ("5,149 km") — трактуємо її як
  // десятковий роздільник (європейський формат), не як тисячі.
  const raw = String(wi.TrackLength).replace(',', '.');
  const m = raw.match(/([\d.]+)\s*km/i);
  if (m) return parseFloat(m[1]) * 1000;
  return null;
}

/**
 * Додає семпл { t, delta } у вікно по carIdx, тримає не більше windowSize.
 * @param {Map<number, Array<{t: number, delta: number}>>} historyMap
 * @param {number} carIdx
 * @param {number} deltaMeters
 * @param {number} ts  — мітка часу (мс, Date.now())
 * @param {number} [windowSize]
 * @returns {Array<{t: number, delta: number}>}  — оновлений масив семплів для carIdx
 */
function pushHistory(historyMap, carIdx, deltaMeters, ts, windowSize = HISTORY_FRAMES) {
  const h = historyMap.get(carIdx) || [];
  h.push({ t: ts, delta: deltaMeters });
  while (h.length > windowSize) h.shift();
  historyMap.set(carIdx, h);
  return h;
}

/**
 * Повертає швидкість зближення (m/s) за вікном семплів для carIdx.
 * Формула: (|delta_first| - |delta_last|) / dt. 0 якщо < 2 семплів або dt == 0.
 * @param {Map<number, Array<{t: number, delta: number}>>} historyMap
 * @param {number} carIdx
 * @returns {number}
 */
function computeClosingRate(historyMap, carIdx) {
  const h = historyMap.get(carIdx);
  if (!h || h.length < 2) return 0;
  const first = h[0];
  const last = h[h.length - 1];
  const dt = (last.t - first.t) / 1000;
  if (dt <= 0) return 0;
  return (Math.abs(first.delta) - Math.abs(last.delta)) / dt;
}

/**
 * Прибирає з historyMap записи для машин, які не оновлювались > staleMs мс,
 * зберігаючи currentIdx (найближча машина у поточному кадрі).
 * @param {Map<number, Array<{t: number, delta: number}>>} historyMap
 * @param {number|null} currentIdx
 * @param {number} ts  — поточна мітка часу (мс)
 * @param {number} [staleMs]
 * @returns {void}
 */
function pruneStaleHistory(historyMap, currentIdx, ts, staleMs = 500) {
  for (const idx of Array.from(historyMap.keys())) {
    if (currentIdx == null || idx !== currentIdx) {
      const h = historyMap.get(idx);
      if (h && h.length > 0 && ts - h[h.length - 1].t > staleMs) {
        historyMap.delete(idx);
      }
    }
  }
}

/**
 * Оновлює мітку часу входу машини на заданий бік і повертає тривалість (мс)
 * перебування на цьому боці. Повертає 0 якщо машина не на цьому боці зараз.
 * @param {{ left: number|null, right: number|null }} sideMap
 * @param {'left'|'right'} sideKey
 * @param {boolean} currentlyOnSide
 * @param {number} ts  — поточна мітка часу (мс)
 * @returns {number}
 */
function trackSideEntered(sideMap, sideKey, currentlyOnSide, ts) {
  if (currentlyOnSide && !sideMap[sideKey]) sideMap[sideKey] = ts;
  if (!currentlyOnSide) sideMap[sideKey] = null;
  return sideMap[sideKey] ? (ts - sideMap[sideKey]) : 0;
}

/**
 * Знаходить до N найближчих машин до гравця у межах reach(i) * searchFactor м.
 * Ігнорує машини на піт-роуді, поза трасою або NotInWorld. Сортує за |delta| ASC.
 * @param {TelemetryValues} v
 * @param {number} playerIdx
 * @param {number} trackLength  — метри
 * @param {number|((idx: number) => number)} reach — метри: на якій відстані машини перестають перекриватись
 * @param {number} searchFactor — множник зони пошуку
 * @param {number} [n=2]        — скільки найближчих повертати
 * @returns {Array<{ idx: number, deltaMeters: number }>}  — відсортовано за |delta| ASC
 */
function findNearestCars(v, playerIdx, trackLength, reach, searchFactor, n = 2) {
  const positions = v.CarIdxLapDistPct || [];
  const surfaces  = v.CarIdxTrackSurface || [];
  const onPit     = v.CarIdxOnPitRoad || [];
  const playerPct = positions[playerIdx];
  if (playerPct == null || playerPct < 0) return []; // -1 = гравець не у світі

  const reachOf = typeof reach === 'function' ? reach : () => reach;
  const candidates = [];

  for (let i = 0; i < positions.length; i++) {
    if (i === playerIdx) continue;
    const p = positions[i];
    if (p == null || p < 0) continue;
    if (onPit[i]) continue;
    // -1: NotInWorld, 0: OffTrack, 1: InPitStall, 2: AproachingPits, 3: OnTrack
    const s = surfaces[i];
    if (s === -1 || s === 1 || s === 2) continue;

    let diff = p - playerPct;
    if (diff > 0.5)  diff -= 1;
    if (diff < -0.5) diff += 1;
    const meters = diff * trackLength;

    if (Math.abs(meters) > reachOf(i) * searchFactor) continue;

    candidates.push({ idx: i, deltaMeters: meters });
  }

  candidates.sort((a, b) => Math.abs(a.deltaMeters) - Math.abs(b.deltaMeters));
  return candidates.slice(0, n);
}

/**
 * Знаходить найближчу машину (тонкий wrapper над findNearestCars(..., 1)).
 * Лишилась як публічний export для backward-compat (settings telemetry diag,
 * unit-tests). Side-attribution у process() використовує findNearestCars(2).
 * @param {TelemetryValues} v
 * @param {number} playerIdx
 * @param {number} trackLength
 * @param {number} carLen
 * @param {number} searchFactor
 * @returns {{ idx: number, deltaMeters: number }|null}
 */
function findNearestCar(v, playerIdx, trackLength, carLen, searchFactor) {
  const list = findNearestCars(v, playerIdx, trackLength, carLen, searchFactor, 1);
  return list.length > 0 ? list[0] : null;
}

/**
 * Рахує активних учасників сесії: усі машини де CarIdxTrackSurface !== -1
 * (включаючи гравця, pit-road, off-track — всі "у світі"), за винятком
 * iRacing pace-car'а (rolling-start formation lap). Pace-car має валідну
 * track-surface (зазвичай 3=OnTrack), тому без явного фільтру він додається
 * до загального лічильника і дає N+1 на formation lap. Worker формує
 * `paceCarIdxSet` з `DriverInfo.Drivers[].CarIsPaceCar === 1` на зміну
 * SessionNum (YAML-парс кешований), і спредує його у `v`.
 *
 * Якщо `v.paceCarIdxSet` відсутній (legacy / mock / pre-identification
 * window) — fallback на стару поведінку byte-identical: filter лише по -1.
 *
 * @param {TelemetryValues} v
 * @returns {{ total: number }|null}
 */
function computeDriverCount(v) {
  const surfaces = v.CarIdxTrackSurface;
  if (!Array.isArray(surfaces) || surfaces.length === 0) return null;
  const paceSet = (v.paceCarIdxSet instanceof Set) ? v.paceCarIdxSet : null;
  let total = 0;
  for (let i = 0; i < surfaces.length; i++) {
    if (surfaces[i] === -1) continue;
    if (paceSet && paceSet.has(i)) continue;
    total++;
  }
  return { total };
}

module.exports = {
  // Constants
  LR,
  FALLBACK_CAR_LENGTH,
  FALLBACK_SEARCH_FACTOR,
  HISTORY_FRAMES,
  // Pure helpers
  clamp01,
  parseTrackLength,
  pushHistory,
  computeClosingRate,
  pruneStaleHistory,
  trackSideEntered,
  findNearestCar,
  findNearestCars,
  computeDriverCount,
};
