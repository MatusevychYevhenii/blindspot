const test = require('node:test');
const assert = require('node:assert/strict');
const { keepDiagLine } = require('../lib/diag-line');

test('keepDiagLine: вимкнені діагностичні логи не ховають помилки', () => {
  assert.equal(keepDiagLine('[heartbeat] tick=1', true), true);
  assert.equal(keepDiagLine('[heartbeat] tick=1', false), false);
  assert.equal(keepDiagLine(['Speed', 'RPM'], false), false);
  for (const line of ['[error] poll tick: x', '[worker-error] x', '[worker-exit] code=1']) {
    assert.equal(keepDiagLine(line, false), true);
  }
});
