// @ts-check
// Стан process()-конвеєра: factory + lifecycle helpers. Без обчислень — лише
// форма даних і операції reset/preserve. Імпортується з ./process.js і з
// telemetry-worker.js (через facade ./telemetry-core.js).

/**
 * Контейнер стану для process(). Створюється через makeState().
 * @typedef {{
 *   sideAttr: { leftIdx: number|null, rightIdx: number|null }
 * }} State
 */

/**
 * Створює свіжий контейнер стану для process().
 * @returns {State}
 */
function makeState() {
  return {
    // Side-attribution: який carIdx закріплений за лівим/правим баром.
    // Заповнюється у process() через CarLeftRight state-машину; reset на
    // disconnect (preserveAcrossDisconnect не зберігає, бо carIdx-маппінг
    // після реконнекту вже невалідний — учасники могли перезайти у слоти).
    sideAttr: { leftIdx: null, rightIdx: null },
  };
}

/**
 * Скидає sideAttr при disconnect.
 * @param {State} state
 * @returns {void}
 */
function preserveAcrossDisconnect(state) {
  // sideAttr — НЕ зберігаємо: після реконнекту carIdx-маппінг невалідний
  // (учасники могли перезайти у слоти, leave/join). Перший наступний
  // CarLeft/CarRight/CarLeftRight кадр перепризначить через state-машину.
  if (state.sideAttr) {
    state.sideAttr.leftIdx = null;
    state.sideAttr.rightIdx = null;
  }
}

/**
 * Скидає sideAttr при зміні SessionNum (всередині одного конекту).
 * @param {State} state
 * @returns {void}
 */
function resetForNewSession(state) {
  if (state.sideAttr) {
    state.sideAttr.leftIdx = null;
    state.sideAttr.rightIdx = null;
  }
}

module.exports = {
  makeState,
  preserveAcrossDisconnect,
  resetForNewSession,
};
