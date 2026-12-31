// @ts-check
// Лог того, що намальовано на барах: відстань, заливка, смугастий режим. Рядок —
// коли картинка міняється, далі раз на SAMPLE_MS, поки хтось поруч, і підсумок у кінці.

const SAMPLE_MS = 500;
const STATE_FIELDS = ['connected', 'onTrack', 'lr'];

/** @param {number} m */
const metres = (m) => `${m > 0 ? '+' : ''}${m.toFixed(2)} m`;

/**
 * Один бар словами. Правила ті самі, що в renderer/overlay.js.
 * @param {any} d @param {'Left'|'Right'} side
 */
function describeSide(d, side) {
  if (!d['has' + side]) return null;
  const name = side.toLowerCase();
  if (d.sidesUnknown) return `${name} STRIPED`;
  const delta = d[`delta${side}Meters`];
  const fill = `${Math.round((d['overlap' + side] ?? d.overlap ?? 0) * 100)}%`;
  const from = (d['phase' + side] ?? d.phase) > 0 ? 'top' : 'bottom';
  const car = d.cars?.[name];
  const lengths = car ? `, ${car.path ?? 'model unknown'} ${car.length.toFixed(2)} m, empty at ${((d.cars.own.length + car.length) / 2).toFixed(2)} m` : '';
  return `${name} ${fill} from ${from}, ${delta == null ? 'distance unknown' : metres(delta)}${lengths}${d['two' + side] ? ', two cars' : ''}`;
}

/** Найменша відстань і найбільша заливка серед намальованих барів. @param {any} d */
function extremes(d) {
  const sides = d.sidesUnknown ? [] : ['Left', 'Right'].filter((s) => d['has' + s]);
  const deltas = sides.map((s) => d[`delta${s}Meters`]).filter((m) => m != null);
  if (d.sidesUnknown && d.deltaMeters != null) deltas.push(d.deltaMeters);
  return {
    near: Math.min(Infinity, ...deltas.map(Math.abs)),
    fill: Math.max(0, ...sides.map((s) => d['overlap' + s] ?? 0)),
  };
}

function createSpotterLog() {
  /** @type {Record<string, any>|null} */
  let prev = null;
  let shape = '';
  let sampledAt = 0;
  let at = 0;
  /** @type {{ from: number, near: number, fill: number, gap: number, striped: number }|null} */
  let run = null;

  return {
    /** @param {any} d — payload @param {number} now — мс @returns {string[]} */
    update(d, now) {
      /** @type {string[]} */
      const lines = [];
      if (!prev) lines.push('[startup] spotter-events log started');
      const before = prev || {};
      const next = Object.fromEntries(STATE_FIELDS.map((f) => [f, d[f]]));
      for (const f of STATE_FIELDS) {
        if (before[f] !== next[f]) lines.push(`${f}: ${before[f]} → ${next[f]}`);
      }
      prev = next;

      const on = d.connected !== false && (d.hasLeft || d.hasRight);
      if (on) {
        if (!run) run = { from: now, near: Infinity, fill: 0, gap: 0, striped: 0 };
        else if (shape.endsWith('S')) run.striped += now - at;
        const e = extremes(d);
        run.near = Math.min(run.near, e.near);
        run.fill = Math.max(run.fill, e.fill);
        run.gap = Math.max(run.gap, d.frameGapMs || 0);
        const s = [d.hasLeft, d.hasRight, d.twoLeft, d.twoRight].map(Number).join('') + (d.sidesUnknown ? 'S' : '');
        if (s !== shape || now - sampledAt >= SAMPLE_MS) {
          const nearest = d.sidesUnknown && d.deltaMeters != null ? ` | nearest ${metres(d.deltaMeters)}` : '';
          lines.push(`bars: ${[describeSide(d, 'Left'), describeSide(d, 'Right')].filter(Boolean).join(' | ')}${nearest}`);
          shape = s;
          sampledAt = now;
        }
      } else if (run) {
        if (shape.endsWith('S')) run.striped += now - at;
        lines.push(`bars: off after ${((now - run.from) / 1000).toFixed(2)} s, ` +
          `nearest ${run.near === Infinity ? 'unknown' : run.near.toFixed(2) + ' m'}, max fill ${Math.round(run.fill * 100)}%, ` +
          `striped ${(run.striped / 1000).toFixed(2)} s, longest frame gap ${Math.round(run.gap)} ms`);
        run = null;
        shape = '';
      }
      at = now;
      return lines;
    },
    /** Після ввімкнення лог починається заново. */
    reset() { prev = run = null; shape = ''; },
  };
}

module.exports = { createSpotterLog, SAMPLE_MS };
