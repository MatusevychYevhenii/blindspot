// @ts-check
// Комбінація клавіш, яку вибирає користувач. Підключається і в settings (<script>),
// і в main (require).

const MODIFIERS = ['Control', 'Alt', 'Shift'];
// Фізична клавіша (KeyboardEvent.code) → назва в Electron. Не e.key: в українській
// розкладці це була б літера, якої Electron не знає.
/** @type {Record<string, string>} */
const NAMED_KEYS = {
  Insert: 'Insert', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown',
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
};

/** @param {string} code @returns {string|null} */
function keyFromCode(code) {
  const m = /^(?:Key([A-Z])|Digit(\d)|(F(?:[1-9]|1\d|2[0-4]))|Numpad(\d))$/.exec(code);
  if (m) return m[1] || m[2] || m[3] || 'num' + m[4];
  return NAMED_KEYS[code] || null;
}

/**
 * Глобальна клавіша відбирає комбінацію в усіх програм, тож звичайні (Ctrl+C, F5)
 * не приймаємо: потрібні два модифікатори, а для F-клавіш хоча б Ctrl або Alt.
 * F13–F24 є лише на макроклавіатурах, вони вільні й самі.
 * @param {unknown} accelerator @returns {boolean}
 */
function isValidAccelerator(accelerator) {
  if (typeof accelerator !== 'string') return false;
  const parts = accelerator.split('+');
  const key = parts.pop() || '';
  if (parts.join() !== MODIFIERS.filter((m) => parts.includes(m)).join()) return false;
  if (/^F(1[3-9]|2[0-4])$/.test(key)) return true;
  if (/^F([1-9]|1[0-2])$/.test(key)) return (parts.includes('Control') || parts.includes('Alt')) && accelerator !== 'Alt+F4';
  return parts.length >= 2 && (/^([A-Z]|\d|num\d)$/.test(key) || Object.values(NAMED_KEYS).includes(key));
}

/** @param {{ code: string, ctrlKey: boolean, altKey: boolean, shiftKey: boolean }} e @returns {string|null} */
function acceleratorFromEvent(e) {
  const key = keyFromCode(e.code);
  if (!key) return null;
  return [e.ctrlKey && 'Control', e.altKey && 'Alt', e.shiftKey && 'Shift', key].filter(Boolean).join('+');
}

/** @param {string} accelerator */
function acceleratorLabel(accelerator) {
  return accelerator.replace('Control', 'Ctrl').replace(/num(\d)$/, 'Num $1');
}

if (typeof module !== 'undefined') module.exports = { isValidAccelerator, acceleratorFromEvent, acceleratorLabel };
