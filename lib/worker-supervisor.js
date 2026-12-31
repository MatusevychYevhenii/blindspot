// @ts-check
// Тримає telemetry-worker живим: перезапускає після падіння з паузами, що
// зростають, і стежить, чи він узагалі відповідає.

const RESTART_DELAYS_MS = [500, 2000, 5000, 10000, 30000];
const STABLE_MS = 60000; // стільки пропрацював — попередні падіння забуваємо
const WATCH_MS = 250;
const STALE_MS = 500;    // бар на екрані, а worker мовчить (кадри йдуть щокожні 17 мс)
const HUNG_MS = 10000;   // мовчить навіть без гри, хоч має озиватись щосекунди

/**
 * @typedef {'restarting'|'stale'|'failed'|'running'} Status
 * @param {{
 *   spawn: () => any,
 *   onMessage: (msg: any) => void,
 *   onStatus: (status: Status, error: string|null) => void,
 * }} deps — spawn() створює Worker; terminate() не викликаємо ніколи (див. CLAUDE.md)
 */
function createSupervisor({ spawn, onMessage, onStatus }) {
  /** @type {any} */
  let worker = null;
  let stopping = false;
  let failed = false;  // здались: далі лише перезапуск програми
  let hung = false;
  let stale = false;
  let barShown = false;
  let crashes = 0;
  let startedAt = 0;
  let lastMessageAt = 0;
  let lastWatchAt = 0;
  /** @type {any} */
  let restartTimer = null;
  /** @type {any} */
  let watchTimer = null;

  function start() {
    startedAt = lastMessageAt = Date.now();
    barShown = false;
    let error = null;
    let ended = false;
    /** @param {string} reason */
    const onEnd = (reason) => {
      if (ended) return;
      ended = true;
      worker = null;
      if (!stopping && !failed) crashed(reason);
    };
    try {
      const w = spawn();
      worker = w;
      w.on('message', onWorkerMessage);
      w.on('error', (/** @type {any} */ e) => { error = e?.message || String(e); });
      w.on('exit', (/** @type {number} */ code) => onEnd(error || `exit code ${code}`));
    } catch (e) {
      onEnd(/** @type {any} */ (e)?.message || String(e));
    }
  }

  /** @param {string} error */
  function crashed(error) {
    if (Date.now() - startedAt >= STABLE_MS) crashes = 0;
    hung = stale = false;
    const delay = RESTART_DELAYS_MS[crashes++];
    if (delay === undefined) {
      fail(error);
      return;
    }
    onStatus('restarting', error);
    restartTimer = setTimeout(start, delay);
  }

  /** @param {string} error */
  function fail(error) {
    failed = true;
    onStatus('failed', error);
  }

  /** @param {any} msg */
  function onWorkerMessage(msg) {
    if (stopping || !msg || typeof msg !== 'object') return;
    lastMessageAt = Date.now();
    if (hung) {
      hung = false;
      onStatus('running', null);
    }
    stale = false;
    if (msg.type === 'telemetry') barShown = !!(msg.payload?.hasLeft || msg.payload?.hasRight);
    onMessage(msg);
    // iRSDK не завантажився: перезапуск worker'а цього не виправить.
    if (msg.type === 'irsdkError') fail(msg.payload);
  }

  function watch() {
    const now = Date.now();
    // Наш власний таймер спізнився (сон ПК, зайнятий main) — тиша тут не вина worker'а.
    const late = now - lastWatchAt > WATCH_MS * 2;
    lastWatchAt = now;
    if (late) { lastMessageAt = now; return; }
    if (!worker || failed || hung) return;
    const silence = now - lastMessageAt;
    if (silence >= HUNG_MS) {
      hung = true;
      onStatus('failed', 'telemetry worker does not respond');
    } else if (silence >= STALE_MS && barShown && !stale) {
      stale = true;
      onStatus('stale', null);
    }
  }

  return {
    start() {
      lastWatchAt = Date.now();
      watchTimer = setInterval(watch, WATCH_MS);
      start();
    },
    /** @param {any} msg */
    post(msg) { worker?.postMessage(msg); },
    /** Просить worker зупинитись і чекає на вихід. @param {number} timeoutMs @returns {Promise<void>} */
    stop(timeoutMs) {
      stopping = true;
      clearTimeout(restartTimer);
      clearInterval(watchTimer);
      const w = worker;
      if (!w) return Promise.resolve();
      return new Promise((resolve) => {
        w.once('exit', () => resolve());
        setTimeout(resolve, timeoutMs);
        w.postMessage({ type: 'shutdown' });
      });
    },
  };
}

module.exports = { createSupervisor, RESTART_DELAYS_MS, STABLE_MS, STALE_MS, HUNG_MS };
