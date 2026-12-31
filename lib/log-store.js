// @ts-check
// Лог-файли з жорсткою межею на диску. Перед кожним записом рахуємо, чи влізе
// рядок; якщо ні — видаляємо найстаріше. Межа діє на всі *.log у папці, також від
// старих версій, і не залежить від того, скільки програма працює.
//
// Назви: <stem>-YYYY-MM-DD.log (дата UTC), далі частини <stem>-YYYY-MM-DD.2.log …

const fs = require('node:fs');
const path = require('node:path');

const MB = 1024 * 1024;
const LIMITS = {
  total: 5 * MB, // уся папка
  stem: MB,      // один вид логу: балакучий не витісняє помилки
  part: MB / 2,  // один файл: старе видаляється частинами, а не цілим днем
  line: 16 * 1024,
  ageMs: 7 * 24 * 60 * 60 * 1000,
};

/** @typedef {{ name: string, stem: string, part: number, size: number, mtime: number }} LogFile */

/** @param {string} name @returns {{ stem: string, part: number }|null} */
function parseName(name) {
  const m = /^(.+?)(?:-\d{4}-\d{2}-\d{2})?(?:\.(\d+))?\.log$/i.exec(name);
  return m && { stem: m[1], part: Number(m[2] || 1) };
}

/**
 * @param {string} dir
 * @param {Partial<typeof LIMITS>} [limits] — лише для тестів
 */
function createLogStore(dir, limits) {
  const max = { ...LIMITS, ...limits };
  /** @type {LogFile[]} найстаріші спершу */
  let files = [];
  let scanned = false;

  /** @param {(f: LogFile) => boolean} [only] */
  const sum = (only) => files.reduce((n, f) => (!only || only(f) ? n + f.size : n), 0);

  function scan() {
    files = [];
    for (const name of fs.readdirSync(dir)) {
      const parsed = parseName(name);
      if (!parsed) continue;
      try {
        const st = fs.statSync(path.join(dir, name));
        if (st.isFile()) files.push({ name, ...parsed, size: st.size, mtime: st.mtimeMs });
      } catch { /* файл щойно зник */ }
    }
    files.sort((a, b) => a.mtime - b.mtime || a.part - b.part);
    scanned = true;
  }

  /** @param {LogFile} f */
  function remove(f) {
    try {
      fs.unlinkSync(path.join(dir, f.name));
    } catch (e) {
      if (/** @type {any} */ (e).code !== 'ENOENT') return false; // зайнятий — далі рахуємо його
    }
    files = files.filter((x) => x !== f);
    return true;
  }

  /** Видаляє найстаріші, поки не звільниться місце. @param {number} limit @param {(f: LogFile) => boolean} [only] */
  function shrink(limit, only) {
    for (const f of [...files]) {
      if (sum(only) <= limit) return;
      if (!only || only(f)) remove(f);
    }
  }

  /** Прибирання при старті. */
  function clean() {
    fs.mkdirSync(dir, { recursive: true });
    scan();
    const cutoff = Date.now() - max.ageMs;
    for (const f of [...files]) if (f.mtime < cutoff) remove(f);
    for (const stem of new Set(files.map((f) => f.stem))) shrink(max.stem, (f) => f.stem === stem);
    shrink(max.total);
  }

  /** @param {string} stem @param {string} text */
  function append(stem, text) {
    let data = Buffer.from(text);
    if (data.length > max.line) data = Buffer.concat([data.subarray(0, max.line - 5), Buffer.from(' …\n')]);
    if (!scanned) clean();

    const day = `${stem}-${new Date().toISOString().slice(0, 10)}`;
    const ofDay = files.filter((f) => f.name.startsWith(day));
    const last = ofDay.reduce((n, f) => Math.max(n, f.part), 0);
    let file = ofDay.find((f) => f.part === last);
    if (!file || file.size + data.length > max.part) {
      file = undefined;
      clean(); // новий файл — добра нагода звірити розміри з диском
      shrink(max.stem - max.part, (f) => f.stem === stem);
    }
    shrink(max.total - data.length);
    if (sum() + data.length > max.total) return; // видалити не вдалось: краще без рядка, ніж понад межу

    if (!file || !files.includes(file)) {
      const part = last + 1;
      file = { name: part === 1 ? `${day}.log` : `${day}.${part}.log`, stem, part, size: 0, mtime: 0 };
      files.push(file);
    }
    try {
      fs.appendFileSync(path.join(dir, file.name), data);
    } catch (e) {
      scanned = false; // папку могли видалити: наступний запис почне з чистого аркуша
      throw e;
    }
    file.size += data.length;
    file.mtime = Date.now();
    files.sort((a, b) => a.mtime - b.mtime || a.part - b.part);
  }

  return { clean, append };
}

module.exports = { createLogStore, LIMITS };
