// Юніт-тести для lib/color.js (hexToRgba).
// Бігаємо через node --test (вбудований runner, без залежностей).

const test = require('node:test');
const assert = require('node:assert/strict');

const { hexToRgba } = require('../lib/color');

// ---------- hexToRgba ----------

test('hexToRgba: #ff8c1a з opacity 1.0 → rgba(255,140,26,1)', () => {
  assert.equal(hexToRgba('#ff8c1a', 1), 'rgba(255,140,26,1)');
});

test('hexToRgba: #000000 з opacity 0.0 → rgba(0,0,0,0)', () => {
  assert.equal(hexToRgba('#000000', 0), 'rgba(0,0,0,0)');
});

test('hexToRgba: #ffffff з opacity 0.5 → rgba(255,255,255,0.5)', () => {
  assert.equal(hexToRgba('#ffffff', 0.5), 'rgba(255,255,255,0.5)');
});
