// @ts-check
// Читає з iRSDK лише потрібні змінні. irsdk.getTelemetry() щокадру копіює УСІ
// ~300+ змінних (масиви по 64+ машини) — на 60 Гц це десятки тисяч зайвих
// об'єктів за секунду.

const FIELDS = [
  'CarIdxLapDistPct', 'CarIdxTrackSurface', 'CarIdxOnPitRoad', 'CarLeftRight',
  'PlayerCarIdx', 'CamCarIdx', 'IsOnTrack', 'SessionNum',
];
const ARRAY_FIELDS = new Set(['CarIdxLapDistPct', 'CarIdxTrackSurface', 'CarIdxOnPitRoad']);

/**
 * @param {any} irsdk — екземпляр IRacingSDK (або сумісний fake у тестах)
 */
function makeFrameReader(irsdk) {
  /** @type {string[]|null} */
  let available = null;
  let connectionId = null;

  // Повне читання: дає список наявних змінних і скидає кеш індексів. Індекси
  // залежать від машини, а запит неіснуючої змінної валить native-модуль, тому
  // далі питаємо лише те, що точно є.
  function readAll() {
    irsdk.resetTelemetryVariableCache();
    connectionId = irsdk.getSessionConnectionID();
    const telem = irsdk.getTelemetry();
    available = FIELDS.filter((f) => telem[f]);
    return telem;
  }

  function readSome() {
    /** @type {Record<string, any>} */
    const telem = {};
    for (const f of /** @type {string[]} */ (available)) {
      const entry = irsdk.getTelemetryVariable(f);
      if (!entry || entry.name !== f) return null; // розкладка змінилась
      telem[f] = entry;
    }
    return telem;
  }

  return {
    /** Викликати на disconnect: наступний read() перечитає розкладку. */
    reset() { available = null; },
    /** @returns {{ values: Record<string, any>, allFields: string[]|null }} */
    read() {
      const fresh = available === null || irsdk.getSessionConnectionID() !== connectionId;
      let telem = fresh ? null : readSome();
      let allFields = null;
      if (!telem) {
        telem = readAll();
        allFields = Object.keys(telem).sort();
      }
      /** @type {Record<string, any>} */
      const values = {};
      for (const f of FIELDS) {
        values[f] = ARRAY_FIELDS.has(f) ? telem[f]?.value : telem[f]?.value?.[0];
      }
      return { values, allFields };
    },
  };
}

module.exports = { makeFrameReader, FIELDS };
