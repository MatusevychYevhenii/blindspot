// @ts-check
// Ключ усього, що overlay реально малює з payload'а. Однаковий ключ = той самий
// кадр на екрані, тож main не шле його в renderer. Дзеркалить renderer/overlay.js.

/**
 * @param {any} d — payload телеметрії
 * @returns {string}
 */
function overlayKey(d) {
  if (d?.failed) return 'failed';
  if (!d || d.connected === false) return 'off';
  /** @param {any} has @param {any} two @param {any} overlap @param {any} phase */
  const side = (has, two, overlap, phase) =>
    has ? d.sidesUnknown ? `${two ? 2 : 1}:?` : `${two ? 2 : 1}:${Math.round((overlap ?? d.overlap) * 500)}:${(phase ?? d.phase) > 0 ? 'a' : 'b'}` : '-';
  return [
    side(d.hasLeft, d.twoLeft, d.overlapLeft, d.phaseLeft),
    side(d.hasRight, d.twoRight, d.overlapRight, d.phaseRight),
    d.driverCount?.total ?? '-',
  ].join('|');
}

module.exports = { overlayKey };
