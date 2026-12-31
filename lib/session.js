// @ts-check
// Читання потрібних полів прямо з session string iRSDK, без повного YAML-парсу.
//
// Чому не irsdk.getWeekendInfo(): кеш усередині irsdk-node 4.4.0 ніколи не
// спрацьовує (_dataVer не оновлюється), тож кожен виклик парсить увесь YAML.
// А ще YAML-парс падає цілком, якщо одне ім'я пілота чи команди містить
// спецсимвол, і тоді губиться довжина траси, а з нею й відсоток overlap.

/**
 * @param {string|null|undefined} raw — session string від iRSDK
 * @returns {{ trackName: string|null, trackLength: string|null, paceCarIdxs: number[] }}
 */
function parseSessionString(raw) {
  const text = typeof raw === 'string' ? raw : '';
  /** @param {string} key */
  const field = (key) => {
    // Лише початок рядка: значення іншого поля (напр. ім'я пілота) не збіжиться.
    const m = text.match(new RegExp(`^[ \\t]*${key}:[ \\t]*["']?([^"'\\r\\n]+)`, 'm'));
    return m ? m[1].trim() : null;
  };

  /** @type {number[]} */
  const paceCarIdxs = [];
  let carIdx = null;
  for (const m of text.matchAll(/^[ \t]*(?:-[ \t]+)?(CarIdx|CarIsPaceCar):[ \t]*["']?(\d+)/gm)) {
    if (m[1] === 'CarIdx') carIdx = Number(m[2]);
    else if (Number(m[2]) === 1 && carIdx !== null) paceCarIdxs.push(carIdx);
  }

  return { trackName: field('TrackName'), trackLength: field('TrackLength'), paceCarIdxs };
}

module.exports = { parseSessionString };
