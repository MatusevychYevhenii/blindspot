// Справжній electron-updater проти локального сервера: перевірка → завантаження →
// звірка SHA-512. Інсталятор не запускається.   npx electron tests/e2e/updater.js
const { app } = require('electron');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createUpdater } = require('../../updater');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blindspot-update-'));
app.setPath('userData', dir);
const bail = (e) => { console.error(e); app.exit(1); };
setTimeout(() => bail(new Error('updater test: global timeout')), 50000);

const payload = crypto.randomBytes(300000);
let sha512 = crypto.createHash('sha512').update('wrong').digest('base64');
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/latest.yml')) {
    res.end(`version: 99.0.0\nfiles:\n  - url: Setup.exe\n    sha512: ${sha512}\n    size: ${payload.length}\npath: Setup.exe\nsha512: ${sha512}\nreleaseDate: '2026-12-31T00:00:00.000Z'\n`);
  } else if (req.url.startsWith('/Setup.exe') && !req.url.includes('blockmap')) res.end(payload);
  else { res.statusCode = 404; res.end(); }
});

app.whenReady().then(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const yml = path.join(dir, 'dev-app-update.yml');
  fs.writeFileSync(yml, `provider: generic\nurl: http://127.0.0.1:${server.address().port}/\nupdaterCacheDirName: ${path.basename(dir)}\n`);
  const logs = [];
  const updater = createUpdater({
    load: () => {
      const lib = require('electron-updater');
      lib.autoUpdater.forceDevUpdateConfig = true;
      lib.autoUpdater.updateConfigPath = yml;
      return lib;
    },
    onStatus: () => {},
    log: (l) => logs.push(l),
  });
  updater.setEnabled(true);
  await updater.check();
  assert.deepEqual(updater.getStatus(), { status: 'available', version: '99.0.0' }, logs.join());
  await updater.download();
  assert.deepEqual(updater.getStatus(), { status: 'error', reason: 'corrupt' }, 'wrong hash is refused: ' + logs.join());

  sha512 = crypto.createHash('sha512').update(payload).digest('base64');
  await updater.check();
  await updater.download();
  assert.deepEqual(updater.getStatus(), { status: 'downloaded', version: '99.0.0' }, logs.join());

  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  updater.setEnabled(false); // інакше electron-updater запустив би «інсталятор» при виході
  console.log('updater ok');
  app.exit(0);
}).catch(bail);
