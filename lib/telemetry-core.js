// @ts-check
// Facade: re-експортує API з sub-модулів. Після видалення fuel-монітора лишилися:
//   ./detection.js — геометрія, closing rate, nearest car, driver count
//   ./state.js     — makeState / preserveAcrossDisconnect / resetForNewSession / resetForNewCar
//   ./process.js   — per-frame orchestrator
//   ./session.js   — поля з session string iRSDK
//   ./car-lengths.js — довжина машини за моделлю (використовує process.js)
//
// Зовнішні споживачі (telemetry.js, telemetry-worker.js, tests/*) імпортують
// через цей файл — facade є єдиною публічною точкою входу.
//
// ВАЖЛИВО: ніяких electron / fs / require('electron') у sub-модулях —
// усе має працювати у Node Worker без завантаження Electron-середовища.

const detection = require('./detection');
const state = require('./state');
const proc = require('./process');
const session = require('./session');

module.exports = {
  ...detection,
  ...state,
  ...proc,
  ...session,
};
