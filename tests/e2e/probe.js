// Завантажується у worker через --require.
// 1. Міряє роботу на кадр: час від повернення waitForData до наступного виклику.
// 2. Робить таймери грубими, як у Windows без timeBeginPeriod (крок 15.6 мс). На
//    CI-машині вони точні, і цикл, що залежить від таймера, виглядав би здоровим.
const { workerData } = require('node:worker_threads');
const { IRacingSDK } = require('irsdk-node');

const TIMER_STEP_MS = 15.625;
const coarse = (ms) => {
  const now = performance.now();
  return Math.ceil((now + (ms || 1)) / TIMER_STEP_MS) * TIMER_STEP_MS - now;
};
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...args) => realSetTimeout(fn, coarse(ms), ...args);
globalThis.setInterval = (fn, ms) => {
  const run = () => { fn(); realSetTimeout(run, coarse(ms)); };
  return realSetTimeout(run, coarse(ms));
};

const out = new Float64Array(workerData.probe); // [зайнято мс, кадрів]
let frameAt = 0;
const wait = IRacingSDK.prototype.waitForData;
IRacingSDK.prototype.waitForData = function (ms) {
  if (frameAt) { out[0] += performance.now() - frameAt; out[1]++; }
  const gotData = wait.call(this, ms);
  frameAt = gotData ? performance.now() : 0;
  return gotData;
};
