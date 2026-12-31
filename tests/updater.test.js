// Юніт-тести updater.js з підставним electron-updater.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createUpdater, errorReason } = require('../updater');

class CancellationToken {
  cancelled = false;
  cancel() { this.cancelled = true; this.onCancel?.(); }
}

function setup(overrides = {}) {
  const autoUpdater = Object.assign(new EventEmitter(), {
    installs: 0,
    async checkForUpdates() { this.emit('update-available', { version: '9.0.0' }); },
    async downloadUpdate() { this.emit('download-progress', { percent: 50.4 }); this.emit('update-downloaded', { version: '9.0.0' }); },
    quitAndInstall() { this.installs++; },
  }, overrides);
  const seen = [];
  const logs = [];
  let loads = 0;
  const updater = createUpdater({
    load: () => { loads++; return { autoUpdater, CancellationToken }; },
    onStatus: (s) => seen.push(s),
    log: (l) => logs.push(l),
  });
  return { updater, autoUpdater, seen, logs, loads: () => loads };
}

test('updater: вимкнено → бібліотека не завантажується, нічого не робиться', async () => {
  const t = setup();
  await t.updater.check();
  await t.updater.download();
  t.updater.install();
  assert.equal(t.loads(), 0);
  assert.deepEqual(t.updater.getStatus(), { status: 'disabled' });
});

test('updater: перевірка не завантажує сама; далі кнопками до встановлення', async () => {
  const t = setup();
  t.updater.setEnabled(true);
  await t.updater.check();
  assert.equal(t.autoUpdater.autoDownload, false);
  assert.equal(t.autoUpdater.allowPrerelease, false);
  assert.deepEqual(t.updater.getStatus(), { status: 'available', version: '9.0.0' });
  t.updater.install();
  assert.equal(t.autoUpdater.installs, 0, 'нема чого встановлювати до завантаження');
  await t.updater.download();
  assert.ok(t.seen.some((s) => s.status === 'downloading' && s.percent === 50));
  assert.equal(t.updater.getStatus().status, 'downloaded');
  await t.updater.check();
  assert.equal(t.updater.getStatus().status, 'downloaded', 'повторна перевірка не губить завантажене');
  t.updater.install();
  assert.equal(t.autoUpdater.installs, 1);
});

test('updater: приватне репо (404) → один рядок у лозі, стан error, можна повторити', async () => {
  let fail = true;
  const t = setup({
    async checkForUpdates() {
      if (!fail) return void this.emit('update-not-available', {});
      const err = new Error('404 \n"method: GET url: https://github.com/x/y/releases.atom"\nbody');
      this.emit('error', err);
      throw err;
    },
  });
  t.updater.setEnabled(true);
  await t.updater.check();
  assert.deepEqual(t.updater.getStatus(), { status: 'error', reason: 'no-releases' });
  assert.deepEqual(t.logs, ['404 ']);
  fail = false;
  await t.updater.check();
  assert.equal(t.updater.getStatus().status, 'not-available');
});

test('updater: вимкнення під час завантаження скасовує його і встановлення при виході', async () => {
  const t = setup({
    downloadUpdate: (token) => new Promise((_, reject) => { token.onCancel = () => reject(new Error('cancelled')); }),
  });
  t.updater.setEnabled(true);
  await t.updater.check();
  const done = t.updater.download();
  t.updater.setEnabled(false);
  await done;
  assert.equal(t.autoUpdater.autoInstallOnAppQuit, false);
  assert.deepEqual(t.updater.getStatus(), { status: 'disabled' });
  assert.deepEqual(t.logs, []);
  t.updater.setEnabled(true);
  assert.equal(t.autoUpdater.autoInstallOnAppQuit, true);
  assert.equal(t.updater.getStatus().status, 'available');
});

test('errorReason: причини для UI', () => {
  assert.equal(errorReason(new Error('net::ERR_INTERNET_DISCONNECTED')), 'offline');
  assert.equal(errorReason(new Error('429 too many')), 'rate-limit');
  assert.equal(errorReason(new Error('sha512 checksum mismatch, expected a, got b')), 'corrupt');
  assert.equal(errorReason(new Error('boom')), 'other');
});
