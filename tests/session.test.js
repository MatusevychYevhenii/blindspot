const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseSessionString } = require('../lib/session');
const { parseTrackLength } = require('../lib/telemetry-core');

const RAW = `---
WeekendInfo:
 TrackName: spa 2024 up
 TrackLength: 6.93 km
 TrackLengthOfficial: 7.00 km
SessionInfo:
 Sessions:
 - SessionNum: 0
   ResultsPositions:
   - Position: 1
     CarIdx: 7
DriverInfo:
 DriverCarIdx: 3
 PaceCarIdx: 0
 Drivers:
 - CarIdx: 0
   UserName: Pace Car
   CarIsPaceCar: 1
 - CarIdx: 3
   UserName: TrackLength: 1.00 km
   CarIsPaceCar: 0
...
`;

test('parseSessionString: довжина траси, назва і pace car', () => {
  const s = parseSessionString(RAW);
  assert.deepEqual(s, { trackName: 'spa 2024 up', trackLength: '6.93 km', paceCarIdxs: [0] });
  assert.equal(parseTrackLength({ WeekendInfo: { TrackLength: s.trackLength } }), 6930);
});

test('parseSessionString: лапки (формат 2027 Season 1) і CRLF', () => {
  const s = parseSessionString('WeekendInfo:\r\n TrackName: "spa"\r\n TrackLength: "6.93 km"\r\nDriverInfo:\r\n Drivers:\r\n - CarIdx: 64\r\n   CarIsPaceCar: 1\r\n');
  assert.deepEqual(s, { trackName: 'spa', trackLength: '6.93 km', paceCarIdxs: [64] });
});

test("parseSessionString: ім'я, що ламає YAML, не губить довжину траси", () => {
  const broken = RAW.replace('UserName: Pace Car', 'UserName: "Bad" name: @x\t{');
  assert.throws(() => require('js-yaml').load(broken));
  assert.equal(parseSessionString(broken).trackLength, '6.93 km');
});

test('parseSessionString: порожній рядок / null', () => {
  for (const x of ['', null, undefined]) {
    assert.deepEqual(parseSessionString(x), { trackName: null, trackLength: null, paceCarIdxs: [] });
  }
});
