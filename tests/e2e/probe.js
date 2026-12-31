// Завантажується у worker через --require: міряє роботу на кадр без часу очікування
// у waitForData. process.cpuUsage() на Windows для таких коротких ривків дає 0.
const { workerData } = require('node:worker_threads');
const { IRacingSDK } = require('irsdk-node');

const out = new Float64Array(workerData.probe); // [зайнято мс, кадрів]
let waited = 0;
let gotData = false;
const wait = IRacingSDK.prototype.waitForData;
IRacingSDK.prototype.waitForData = function (ms) {
  const t = performance.now();
  gotData = wait.call(this, ms);
  waited = performance.now() - t;
  return gotData;
};
const realSetInterval = globalThis.setInterval;
globalThis.setInterval = (fn, ms) => realSetInterval(() => {
  const t = performance.now();
  fn();
  if (gotData) { out[0] += performance.now() - t - waited; out[1]++; }
}, ms);
