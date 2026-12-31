// Оновлення з GitHub Releases цього репо (electron-updater, provider github).
// Токена немає: поки репо приватне, перевірка тихо закінчується станом 'error'.
//
// Правила: перевірка при старті й кнопкою; завантаження лише кнопкою; встановлення
// кнопкою або при виході. Жодних спливаючих вікон. Чернетки й pre-release сюди не
// потрапляють: provider бере /releases/latest, а allowPrerelease вимкнено.
// Вимкнено = electron-updater навіть не завантажується.

// Причина помилки для UI. Повний текст іде лише в лог.
function errorReason(err) {
  const text = String((err && err.message) || err);
  if (/\b(403|429)\b/.test(text)) return 'rate-limit';
  if (/\b404\b|No published versions|LATEST_VERSION_NOT_FOUND/.test(text)) return 'no-releases';
  if (/net::ERR_|ENOTFOUND|ECONN|ETIMEDOUT|EAI_AGAIN|timed out/i.test(text)) return 'offline';
  if (/sha512|checksum/i.test(text)) return 'corrupt';
  return 'other';
}

/**
 * load() повертає модуль electron-updater — викликається лише коли функцію ввімкнено.
 * onStatus(status) отримує { status, version?, percent?, reason? }.
 */
function createUpdater({ load, onStatus, log }) {
  let enabled = false;
  let state = { status: 'idle' };
  let lib = null;
  let cancelToken = null;

  const getStatus = () => (enabled ? state : { status: 'disabled' });
  function setState(next) {
    state = next;
    if (enabled) onStatus(state);
  }
  function fail(err) {
    if (state.status === 'error') return; // подія 'error' і відхилений promise — та сама помилка
    log(String((err && err.message) || err).split('\n')[0].slice(0, 300));
    setState({ status: 'error', reason: errorReason(err) });
  }

  function getLib() {
    if (lib) return lib;
    lib = load();
    const u = lib.autoUpdater;
    u.logger = null;
    u.autoDownload = false;
    u.autoInstallOnAppQuit = true;
    u.allowPrerelease = false;
    u.on('update-available', (i) => setState({ status: 'available', version: i.version }));
    u.on('update-not-available', () => setState({ status: 'not-available' }));
    u.on('download-progress', (p) => {
      const percent = Math.floor(p.percent || 0);
      if (state.status === 'downloading' && state.percent !== percent) setState({ ...state, percent });
    });
    u.on('update-downloaded', (i) => setState({ status: 'downloaded', version: i.version }));
    u.on('error', fail);
    return lib;
  }

  return {
    getStatus,

    setEnabled(on) {
      if (on === enabled) return;
      enabled = on;
      if (lib) lib.autoUpdater.autoInstallOnAppQuit = on;
      if (!on && cancelToken) cancelToken.cancel();
      onStatus(getStatus());
    },

    async check() {
      if (!enabled || ['checking', 'downloading', 'downloaded'].includes(state.status)) return;
      setState({ status: 'checking' });
      try {
        await getLib().autoUpdater.checkForUpdates();
      } catch (err) { fail(err); }
    },

    async download() {
      if (!enabled || state.status !== 'available') return;
      const { version } = state;
      setState({ status: 'downloading', version, percent: 0 });
      cancelToken = new lib.CancellationToken();
      try {
        await lib.autoUpdater.downloadUpdate(cancelToken);
      } catch (err) {
        if (cancelToken.cancelled) setState({ status: 'available', version });
        else fail(err);
      } finally { cancelToken = null; }
    },

    /** Закриває програму, запускає інсталятор, після нього — нову версію. */
    install() {
      if (enabled && state.status === 'downloaded') lib.autoUpdater.quitAndInstall();
    },
  };
}

module.exports = { createUpdater, errorReason };
