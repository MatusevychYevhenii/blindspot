// Запускає справжній main.js у mock-режимі й перевіряє overlay-вікно.
//   npx electron tests/e2e/overlay-window.js [файл.png]     (лише Windows CI)
// Поруч із файлом кладе знімок вікна налаштувань: settings.png.
const { app, BrowserWindow, globalShortcut, nativeImage, screen } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.IRACING_MOCK = '1';
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'blindspot-e2e-'));
app.setPath('userData', userData);
app.setPath('logs', path.join(userData, 'logs'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, fn) {
  for (let i = 0; i < 100; i++) {
    // executeJavaScript, надісланий під час перезавантаження сторінки, може не
    // завершитись ніколи — тому кожна спроба має власний ліміт.
    if (await Promise.race([Promise.resolve(fn()).catch(() => false), sleep(1000)])) return;
    await sleep(100);
  }
  throw new Error('timeout: ' + what);
}
const bail = (e) => { console.error(e); app.exit(1); };
setTimeout(() => bail(new Error('overlay-window test: global timeout')), 75000);

// Клавішу налаштувань «зайняла» інша програма.
const SETTINGS_KEY = 'Control+Shift+F9';
const realRegister = globalShortcut.register;
globalShortcut.register = (key, fn) => key !== SETTINGS_KEY && realRegister.call(globalShortcut, key, fn);

require('../../main.js');

app.whenReady().then(async () => {
  await until('overlay window', () => BrowserWindow.getAllWindows().length === 1);
  const win = BrowserWindow.getAllWindows()[0];
  const js = (code) => win.webContents.executeJavaScript(code);
  const primary = screen.getPrimaryDisplay().bounds;

  assert.deepEqual(win.getBounds(), primary, 'covers the primary display');
  assert.equal(win.isAlwaysOnTop(), true);
  assert.equal(win.isFocusable(), false);
  const icon = path.join(__dirname, '../../assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
  assert.equal(nativeImage.createFromPath(icon).isEmpty(), false, 'icon loads');

  // Mock проходить усі фази за 8 с: лівий бар, обидва, правий.
  const bar = (id) => js(`document.getElementById('${id}').classList.contains('visible')`);
  const height = (id) => js(`parseInt(document.getElementById('${id}').style.height)`);
  await until('left bar with a fill', async () => (await bar('leftBar')) && (await height('leftFill')) > 20);
  if (process.argv.at(-1).endsWith('.png')) {
    fs.writeFileSync(process.argv.at(-1), (await win.webContents.capturePage()).toPNG());
  }
  await until('right bar only', async () => (await bar('rightBar')) && !(await bar('leftBar')));
  await until('all clear', async () => !(await bar('rightBar')) && !(await bar('leftBar')));

  // Віджет водіїв: одна вісь не чіпає іншу, «право/низ» лишає його на екрані.
  const { DEFAULTS } = require('../../config');
  const widget = async (patch) => {
    win.webContents.send('config', { ...DEFAULTS, ...patch });
    await sleep(300);
    return js(`(() => { const r = document.getElementById('driverCountWidget').getBoundingClientRect();
      return { left: r.left, top: r.top, right: innerWidth - r.right, bottom: innerHeight - r.bottom }; })()`);
  };
  let r = await widget({ driverCountLeft: 300 });
  assert.deepEqual([r.left, r.top], [300, 8]);
  r = await widget({ driverCountLeft: primary.width, driverCountTop: primary.height, driverCountScale: 2 });
  assert.ok(Math.abs(r.right - 8) < 1 && Math.abs(r.bottom - 8) < 1, JSON.stringify(r));

  // Зміна дисплея повертає вікно на весь екран.
  win.setBounds({ x: 0, y: 0, width: 640, height: 480 });
  screen.emit('display-metrics-changed', {}, screen.getPrimaryDisplay(), ['bounds']);
  await sleep(200);
  assert.deepEqual(win.getBounds(), primary, 'refits after a display change');

  // Бар іде за даними в тому ж кадрі, без анімації; невідомі сторони — смугасті.
  const draw = (d) => js(`(() => { update(${JSON.stringify({ connected: true, ...d })});
    const css = (id) => { const f = document.getElementById(id); const s = getComputedStyle(f);
      return [Math.round(f.offsetHeight / f.parentElement.clientHeight * 100), s.opacity, f.classList.contains('unsure')]; };
    return { left: css('leftFill'), right: css('rightFill'), notice: document.getElementById('notice').offsetHeight > 0 }; })()`);
  const lone = { hasLeft: true, overlapLeft: 0.2, phaseLeft: 1 };
  assert.deepEqual((await draw(lone)).left, [20, '0.9', false]);
  assert.deepEqual((await draw({ ...lone, overlapLeft: 0.8 })).left, [80, '0.9', false]);
  const wide = await draw({ hasLeft: true, hasRight: true, sidesUnknown: true, overlapLeft: 0, overlapRight: 0 });
  assert.deepEqual([wide.left, wide.right], [[100, '0.9', true], [100, '0.9', true]]);
  assert.deepEqual((await draw(lone)).left, [20, '0.9', false], 'stripes go away');
  assert.equal((await draw({ connected: false, failed: true })).notice, true);
  assert.equal((await draw(lone)).notice, false);

  // Смуги видно тоді й лише тоді, коли sidesUnknown, у будь-якому порядку кадрів.
  const wrong = await js(`(() => { const pick = (a) => a[Math.floor(Math.random() * a.length)]; const bad = [];
    for (let i = 0; i < 5000; i++) {
      const lr = pick([0, 1, 1, 2, 3, 4, 4, 5, 6]); const hasLeft = [2, 4, 5].includes(lr); const hasRight = [3, 4, 6].includes(lr);
      const d = pick([true, true, true, false]) ? { connected: true, lr, hasLeft, hasRight, sidesUnknown: lr === 4 && pick([true, false]),
        twoLeft: lr === 5, twoRight: lr === 6, overlapLeft: 0.1 + Math.random() * 0.9, overlapRight: 0.1 + Math.random() * 0.9, phaseLeft: pick([-1, 1]), phaseRight: pick([-1, 1]) } : { connected: false };
      update(d);
      for (const [id, has] of [['leftFill', d.hasLeft], ['rightFill', d.hasRight]]) {
        const f = document.getElementById(id);
        if (f.classList.contains('unsure') !== !!(has && d.sidesUnknown) || (f.offsetHeight > 0) !== !!has) bad.push(JSON.stringify(d));
      }
    } return bad.slice(0, 3); })()`);
  assert.deepEqual(wrong, [], 'stripes match the data');

  // Вимикачі діють одразу і зберігаються: вимикаємо все через справжнє вікно налаштувань.
  app.emit('second-instance');
  const settings = BrowserWindow.getAllWindows().find((w) => w !== win);
  const inSettings = (code) => settings.webContents.executeJavaScript(code);
  const ticks = () => inSettings(`Number(document.getElementById('diagTicks').textContent)`);
  await until('live data in settings', async () => (await ticks()) > 0);
  const shown = (id) => inSettings(`document.getElementById('${id}').offsetHeight > 0`);
  assert.equal(await shown('hotkeySettingsTaken'), true, 'a taken hotkey is visible in settings');
  assert.equal(await shown('hotkeyToggleTaken'), false);
  globalShortcut.register = realRegister;
  app.emit('second-instance'); // повторне відкриття пробує ще раз
  await until('hotkey warning gone', async () => !(await shown('hotkeySettingsTaken')));
  assert.equal(globalShortcut.isRegistered(SETTINGS_KEY), true);

  // Вибір клавіші: справжні натискання у вікні, перевірка зайнятих, збереження.
  const label = () => inSettings(`document.getElementById('hotkeySettingsKey').textContent`);
  const hint = () => inSettings(`document.getElementById('hotkeySettingsHint').textContent`);
  const press = (code, ctrlKey, altKey, shiftKey) => inSettings(`document.getElementById('hotkeySettingsKey')
    .dispatchEvent(new KeyboardEvent('keydown', ${JSON.stringify({ code, ctrlKey, altKey, shiftKey, cancelable: true })}))`);
  assert.equal(await label(), 'Ctrl+Shift+F9');
  await inSettings(`document.getElementById('hotkeySettingsKey').click()`);
  await until('own hotkeys paused', () => globalShortcut.isSuspended());
  await press('KeyC', true, false, false);
  await until('plain Ctrl+C refused', async () => (await hint()).startsWith('Потрібні'));
  await press('KeyQ', true, false, true);
  await until('own key refused', async () => (await hint()).includes('в Blindspot'));
  globalShortcut.register = (key, fn) => key !== 'Control+Alt+K' && realRegister.call(globalShortcut, key, fn);
  await press('KeyK', true, true, false);
  await until('taken key refused', async () => (await hint()).includes('інша програма. Натисни'));
  await until('still listening', () => globalShortcut.isSuspended());
  globalShortcut.register = realRegister;
  await press('KeyB', true, true, false);
  await until('new key saved', async () => (await label()) === 'Ctrl+Alt+B');
  assert.equal(globalShortcut.isRegistered('Control+Alt+B'), true);
  assert.equal(globalShortcut.isRegistered(SETTINGS_KEY), false, 'the old key is released');
  await until('own hotkeys back', () => !globalShortcut.isSuspended());
  assert.equal(JSON.parse(fs.readFileSync(path.join(userData, 'config.json'), 'utf8')).hotkeySettingsKey, 'Control+Alt+B');

  // Приклад у налаштуваннях: суперник на чверть машини попереду → 75% від верху.
  const demo = await inSettings(`(() => { const s = document.getElementById('scrub'); s.value = 0.25;
    s.dispatchEvent(new Event('input')); const f = document.getElementById('demoFill').style; return [f.top, f.height]; })()`);
  assert.deepEqual(demo, ['0%', '75%']);
  if (process.argv.at(-1).endsWith('.png')) {
    await sleep(500);
    fs.writeFileSync(path.join(path.dirname(process.argv.at(-1)), 'settings.png'), (await settings.webContents.capturePage()).toPNG());
  }
  const combo = 'Control+Shift+H';
  assert.equal(globalShortcut.isRegistered(combo), true);
  const clickAll = (ids) => inSettings(`for (const id of ${JSON.stringify(ids)}) document.getElementById(id).click()`);
  const switches = ['showDriverCount', 'twoCarPulse', 'carLengthByModel', 'hotkeyToggle', 'hotkeySettings', 'hotkeyQuit', 'checkUpdates', 'telemetryDiag', 'diagnosticLogs'];
  await clickAll(switches);
  await until('hotkey off', () => !globalShortcut.isRegistered(combo));
  await sleep(300);
  const saved = JSON.parse(fs.readFileSync(path.join(userData, 'config.json'), 'utf8'));
  for (const k of switches) assert.equal(saved[k], false, k + ' saved as off');
  const before = await ticks();
  await sleep(300);
  assert.equal(await ticks(), before, 'no telemetry to settings when the live data is off');
  assert.equal(await inSettings(`document.getElementById('diagBody').offsetHeight`), 0);
  assert.equal(await js(`document.getElementById('driverCountWidget').offsetHeight`), 0);
  await until('bars with everything off', () => bar('leftBar'));
  await clickAll(switches);
  await until('hotkey back on', () => globalShortcut.isRegistered(combo));
  await until('live data again', async () => (await ticks()) > before);
  assert.equal(globalShortcut.isRegistered('Control+Alt+B'), true, 'the chosen key survives the switch');
  settings.close();

  // Renderer впав → overlay повертається сам і знову малює бари.
  win.webContents.forcefullyCrashRenderer();
  await sleep(500);
  await until('bars after a renderer crash', () => bar('leftBar'));

  const logDir = path.join(userData, 'logs');
  const spotter = fs.readdirSync(logDir).filter((f) => f.startsWith('spotter-events')).map((f) => fs.readFileSync(path.join(logDir, f), 'utf8')).join('');
  assert.match(spotter, /bars: left \d+% from (top|bottom), [+-]?\d+\.\d\d m/);
  assert.match(spotter, /bars: off after .* longest frame gap/);
  assert.match(spotter, /\[settings\] opened[^]*\[settings\] closed/);
  console.log(spotter.split('\n').slice(0, 25).join('\n'));

  console.log('overlay window ok, electron', process.versions.electron);
  app.exit(0);
}).catch(bail);
