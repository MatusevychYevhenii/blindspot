// @ts-check
// Чи писати рядок діагностики в лог. Помилки пишемо завжди, навіть коли
// діагностичні логи вимкнено в налаштуваннях.

/**
 * @param {unknown} line
 * @param {boolean|undefined} enabled — вимикач diagnosticLogs
 * @returns {boolean}
 */
function keepDiagLine(line, enabled) {
  return enabled !== false || /^\[(error|worker-error|worker-exit|worker-spawn-error)\]/.test(String(line));
}

module.exports = { keepDiagLine };
