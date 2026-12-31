// @ts-check
// process(): orchestrator одного кадру телеметрії. Склейка детекційного та
// driver-count виводу у payload для overlay'я. Без власної математики —
// все обчислення винесено у ./detection.js.

const detection = require('./detection');
const { carLengthFor } = require('./car-lengths');

const {
  LR,
  FALLBACK_CAR_LENGTH,
  FALLBACK_SEARCH_FACTOR,
  HISTORY_FRAMES,
  clamp01,
  parseTrackLength,
  pushHistory,
  computeClosingRate,
  pruneStaleHistory,
  trackSideEntered,
  findNearestCars,
  computeDriverCount,
} = detection;

/**
 * @typedef {import('./state').State} State
 * @typedef {import('./detection').TelemetryValues} TelemetryValues
 */

/**
 * Config для process() / findNearestCar() — форвардиться worker'ом з main.
 * @typedef {{ carLength?: number, carLengthByModel?: boolean, searchRangeFactor?: number, showDriverCount?: boolean }} TelemetryCfg
 */

/**
 * Модель і довжина однієї машини. known = довжина взята з таблиці.
 * @param {string|undefined} path — CarPath @param {TelemetryCfg|null} cfg
 * @returns {{ path: string|null, length: number, known: boolean }}
 */
function describeCar(path, cfg) {
  const length = cfg?.carLengthByModel === false ? null : carLengthFor(path);
  return { path: path ?? null, length: length ?? (cfg?.carLength || FALLBACK_CAR_LENGTH), known: length !== null };
}

/**
 * Обробляє один кадр телеметрії і повертає payload для overlay'я.
 * @param {{ values: TelemetryValues }} evt  — кадр із polling-петлі або тесту
 * @param {object|null} sessionData           — { WeekendInfo: { TrackLength: "5.149 km" } } або null
 * @param {State} state                       — об'єкт із makeState()
 * @param {TelemetryCfg|null} cfg             — { carLength, searchRangeFactor }
 * @returns {object|null}  — payload для overlay'я; null якщо кадр невалідний
 */
function process(evt, sessionData, state, cfg) {
  const v = evt.values || {};
  // null = довжина траси ще невідома. Відсоток тоді не рахуємо: вигадана довжина
  // давала б помилку у рази (Nordschleife 25 км, короткий овал 0.8 км).
  const trackLength = parseTrackLength(sessionData);
  const SEARCH_FACTOR = (cfg && cfg.searchRangeFactor) || FALLBACK_SEARCH_FACTOR;

  const playerIdx = (v.PlayerCarIdx != null) ? v.PlayerCarIdx : v.CamCarIdx;
  const lr = v.CarLeftRight != null ? v.CarLeftRight : LR.Off;
  const positions = v.CarIdxLapDistPct || [];
  const playerPct = positions[playerIdx];

  if (playerPct == null) return null;

  // Довжина кожної машини: з таблиці за моделлю, інакше carLength з налаштувань.
  // Бампери розходяться на півсумі двох довжин — там бар порожній.
  /** @param {number|null|undefined} idx */
  const car = (idx) => idx == null ? null : describeCar(v.carPaths?.get(idx), cfg);
  const own = describeCar(v.carPaths?.get(playerIdx), cfg);
  /** @param {number} idx */
  const reach = (idx) => (own.length + describeCar(v.carPaths?.get(idx), cfg).length) / 2;

  // Беремо двох найближчих кандидатів — потрібно для 3-wide розподілу
  // ліво/право. Для звичайного CarLeft/CarRight cars[0] = nearest.
  const cars = trackLength
    ? findNearestCars(v, playerIdx, trackLength, reach, SEARCH_FACTOR, 2)
    : [];
  const nearest = cars.length > 0 ? cars[0] : null;
  const t = Date.now();

  let closingRate = 0;
  if (nearest) {
    pushHistory(state.history, nearest.idx, nearest.deltaMeters, t, HISTORY_FRAMES);
    closingRate = computeClosingRate(state.history, nearest.idx);
  }

  pruneStaleHistory(state.history, nearest ? nearest.idx : null, t);

  const hasLeft  = lr === LR.CarLeft  || lr === LR.CarLeftRight || lr === LR.TwoCarsLeft;
  const hasRight = lr === LR.CarRight || lr === LR.CarLeftRight || lr === LR.TwoCarsRight;

  const sideTimeLeft  = trackSideEntered(state.sideEntered, 'left',  hasLeft,  t);
  const sideTimeRight = trackSideEntered(state.sideEntered, 'right', hasRight, t);

  // Side-attribution: оновлюємо state.sideAttr згідно з прапором CarLeftRight.
  // iRSDK не дає бічної координати — лише глобальний прапор сторони.
  // Стратегія: коли стан переходить Clear → CarLeft, запам'ятовуємо carIdx
  // як "лівий"; те саме для CarRight. У 3-wide маємо двох найближчих —
  // reconcile з попереднім mapping'ом дає чіткий розподіл (~90% реальних
  // 3-wide мають сторінку CarLeft або CarRight перед переходом у CarLeftRight).
  // Якщо історії немає (одразу 3-wide), дізнатися сторони НЕМА звідки. Не вгадуємо:
  // sidesUnknown = true, і overlay малює обидва бари смугастими замість хибної заливки.
  if (!state.sideAttr) state.sideAttr = { leftIdx: null, rightIdx: null };
  if (!hasLeft) state.sideAttr.leftIdx = null;
  if (!hasRight) state.sideAttr.rightIdx = null;

  let sidesUnknown = false;
  if (hasLeft && hasRight) {
    const prevL = state.sideAttr.leftIdx;
    const prevR = state.sideAttr.rightIdx;
    if (cars.length >= 2) {
      const a = cars[0];
      const b = cars[1];
      let lIdx, rIdx;
      // 1. Reconcile зі state з попереднього кадру.
      if (prevL != null && (a.idx === prevL || b.idx === prevL)) {
        lIdx = prevL;
        rIdx = a.idx === prevL ? b.idx : a.idx;
      } else if (prevR != null && (a.idx === prevR || b.idx === prevR)) {
        rIdx = prevR;
        lIdx = a.idx === prevR ? b.idx : a.idx;
      } else {
        lIdx = rIdx = null; // 2. Хто де — невідомо.
      }
      state.sideAttr.leftIdx = lIdx;
      state.sideAttr.rightIdx = rIdx;
      sidesUnknown = lIdx === null;
    } else if (cars.length === 1) {
      // 3-wide за iRSDK, але радіус пошуку повертає лише одного кандидата
      // (інша машина за межами carLength * searchFactor). Якщо вона вже
      // закріплена за стороною — лишаємо як є; інакше сторона невідома.
      const c = cars[0];
      sidesUnknown = c.idx !== prevL && c.idx !== prevR;
      if (sidesUnknown) state.sideAttr.leftIdx = state.sideAttr.rightIdx = null;
    }
  } else if (hasLeft && cars.length > 0) {
    state.sideAttr.leftIdx = cars[0].idx;
  } else if (hasRight && cars.length > 0) {
    state.sideAttr.rightIdx = cars[0].idx;
  }

  // Per-side overlap/phase/delta з positions[carIdx] (а не з nearest).
  // Обидва бари тепер незалежні: лівий рендериться за overlapLeft, правий — overlapRight.
  function computeSideMetrics(carIdx) {
    if (carIdx == null || !trackLength) return { overlap: 0, phase: 0, delta: null };
    const p = positions[carIdx];
    if (p == null || p < 0) return { overlap: 0, phase: 0, delta: null };
    let diff = p - playerPct;
    if (diff > 0.5)  diff -= 1;
    if (diff < -0.5) diff += 1;
    const meters = diff * trackLength;
    return {
      overlap: clamp01(1 - Math.abs(meters) / reach(carIdx)),
      phase: Math.sign(meters),
      delta: meters,
    };
  }
  const sideL = computeSideMetrics(state.sideAttr.leftIdx);
  const sideR = computeSideMetrics(state.sideAttr.rightIdx);

  // Backward-compat: загальний overlap/phase/deltaMeters від найближчої.
  // Використовується у settings telemetry diag (єдиний loadable summary).
  const overlap = nearest ? clamp01(1 - Math.abs(nearest.deltaMeters) / reach(nearest.idx)) : 0;
  const phase   = nearest ? Math.sign(nearest.deltaMeters) : 0;

  const driverCount = cfg && cfg.showDriverCount === false ? null : computeDriverCount(v);
  const onTrack = !!v.IsOnTrack;

  return {
    connected: true,
    onTrack,
    lr,
    overlap,
    closingRate,
    phase,
    deltaMeters: nearest ? nearest.deltaMeters : null,
    // Per-side метрики — використовуються у renderer'і для незалежних барів.
    // Без них лівий і правий бар показували б однаковий overlap (від найближчого
    // сусіда) у 3-wide ситуаціях.
    overlapLeft:  sideL.overlap,
    overlapRight: sideR.overlap,
    phaseLeft:    sideL.phase,
    phaseRight:   sideR.phase,
    deltaLeftMeters:  sideL.delta,
    deltaRightMeters: sideR.delta,
    // Чиї довжини використано: для логу і вікна налаштувань.
    cars: { own, near: car(nearest?.idx), left: car(state.sideAttr.leftIdx), right: car(state.sideAttr.rightIdx) },
    sideTime: {
      left:  sideTimeLeft  / 1000,
      right: sideTimeRight / 1000,
    },
    hasLeft,
    hasRight,
    sidesUnknown,
    twoLeft:  lr === LR.TwoCarsLeft,
    twoRight: lr === LR.TwoCarsRight,
    threeWide: lr === LR.CarLeftRight,
    driverCount,
  };
}

module.exports = {
  process,
  describeCar,
};
