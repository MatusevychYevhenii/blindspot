// @ts-check
// Чи живий потік кадрів від iRacing. За часом, а не за кількістю промахів: гра
// завмирає на частки секунди, коли вантажить машину чи трасу, і це не розрив.

const STALE_MS = 250;  // довше без кадру — бари вже не показують правду, ховаємо
const LOST_MS = 2000;  // довше без кадру — вважаємо iRacing відключеним

function makeLink() {
  /** @type {'lost'|'live'|'stale'} */
  let state = 'lost';
  let lastFrameAt = 0;
  return {
    get state() { return state; },
    /** Прийшов кадр. @param {number} now @returns {'connected'|null} */
    frame(now) {
      const wasLost = state === 'lost';
      state = 'live';
      lastFrameAt = now;
      return wasLost ? 'connected' : null;
    },
    /**
     * Чекали і не дочекались.
     * @param {number} now
     * @param {boolean} sdkAlive — iRacing досі каже, що підключений
     * @returns {'stale'|'lost'|null} — подія, коли стан змінився
     */
    miss(now, sdkAlive) {
      if (state === 'lost') return null;
      const gap = now - lastFrameAt;
      if (gap >= LOST_MS || (gap >= STALE_MS && !sdkAlive)) {
        state = 'lost';
        return 'lost';
      }
      if (gap >= STALE_MS && state === 'live') {
        state = 'stale';
        return 'stale';
      }
      return null;
    },
  };
}

module.exports = { makeLink, STALE_MS, LOST_MS };
