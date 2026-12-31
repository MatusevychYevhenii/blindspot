// @ts-check
// Маленький helper: '#rrggbb' → 'rgba(r,g,b,a)'. Без модулів, без валідації —
// у конфіг попадає лише значення з <input type="color">, тому формат гарантований.
//
// Dual-pattern: файл одночасно і CommonJS-модуль (require у тестах),
// і звичайний <script> у renderer (без бандлера, оголошення function на
// верхньому рівні саме лягає у window). Свідомо тримаємо просто.

/**
 * Конвертує hex-колір у рядок rgba().
 * @param {string} hex    — шестизначний hex без або з '#' (напр. '#ff0000')
 * @param {number} alpha  — прозорість 0..1
 * @returns {string}      — наприклад 'rgba(255,0,0,0.5)'
 */
function hexToRgba(hex, alpha) {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { hexToRgba };
}
