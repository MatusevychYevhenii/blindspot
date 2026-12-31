const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makeFrameReader } = require('../lib/frame-reader');
const { overlayKey } = require('../lib/overlay-key');

// Fake IRacingSDK: індекси кешуються за іменем, як у irsdk-node.
function fakeSdk(layout) {
  const sdk = {
    layout, connId: 1, full: 0, cache: {},
    getSessionConnectionID: () => sdk.connId,
    resetTelemetryVariableCache: () => { sdk.cache = {}; },
    getTelemetry: () => {
      sdk.full++;
      return Object.fromEntries(sdk.layout.map(([name, value]) => [name, { name, value }]));
    },
    getTelemetryVariable: (name) => {
      const idx = sdk.cache[name] ?? (sdk.cache[name] = sdk.layout.findIndex((x) => x[0] === name));
      // Справжній native-модуль тут розіменовує NULL і валить процес.
      if (idx < 0 || idx >= sdk.layout.length) throw new Error('native crash: ' + name);
      const [n, value] = sdk.layout[idx];
      return { name: n, value };
    },
  };
  return sdk;
}
const BASE = [['Speed', [50]], ['CarLeftRight', [2]], ['PlayerCarIdx', [3]], ['CarIdxLapDistPct', [0.1, 0.2]], ['SessionNum', [0]]];

test('frame-reader: повне читання лише на першому кадрі', () => {
  const sdk = fakeSdk(BASE);
  const r = makeFrameReader(sdk);
  assert.deepEqual(r.read().allFields, ['CarIdxLapDistPct', 'CarLeftRight', 'PlayerCarIdx', 'SessionNum', 'Speed']);
  const second = r.read();
  assert.equal(second.allFields, null);
  assert.equal(second.values.CarLeftRight, 2);
  assert.deepEqual(second.values.CarIdxLapDistPct, [0.1, 0.2]);
  assert.equal(second.values.CamCarIdx, undefined, 'відсутню змінну не запитуємо');
  assert.equal(sdk.full, 1);
});

test('frame-reader: інша машина (інші індекси) не дає чужих значень', () => {
  const sdk = fakeSdk(BASE);
  const r = makeFrameReader(sdk);
  r.read();
  sdk.layout = [['PlayerCarIdx', [7]], ['CarLeftRight', [3]], ['Speed', [60]], ['SessionNum', [0]], ['CarIdxLapDistPct', [0.5]]];
  assert.equal(r.read().values.CarLeftRight, 3, 'виявлено за іменем');
  sdk.layout = [['CarLeftRight', [4]]];
  sdk.connId = 2;
  assert.equal(r.read().values.CarLeftRight, 4, 'виявлено за connection id');
  sdk.layout = [['PlayerCarIdx', [1]]];
  r.reset();
  assert.equal(r.read().values.CarLeftRight, undefined);
});

test('overlayKey: міняється лише від того, що видно на екрані', () => {
  const base = { connected: true, hasLeft: true, hasRight: false, overlapLeft: 0.702, phaseLeft: 1, overlapRight: 0, driverCount: { total: 20 } };
  const k = overlayKey(base);
  assert.equal(overlayKey({ ...base, overlapLeft: 0.7012, closingRate: 9, deltaMeters: 1 }), k);
  assert.equal(overlayKey({ ...base, overlapRight: 0.5 }), k, 'права сторона схована');
  for (const change of [{ overlapLeft: 0.706 }, { phaseLeft: -1 }, { hasLeft: false }, { hasRight: true }, { twoLeft: true }, { driverCount: { total: 21 } }, { connected: false }, { failed: true }, { sidesUnknown: true }]) {
    assert.notEqual(overlayKey({ ...base, ...change }), k, JSON.stringify(change));
  }
  assert.equal(overlayKey({ connected: false }), overlayKey({ connected: false, sdkLoaded: true }));
  const unsure = { ...base, hasRight: true, sidesUnknown: true };
  assert.equal(overlayKey(unsure), overlayKey({ ...unsure, overlapLeft: 0.1 }), 'смугастий бар не залежить від перекриття');
});
