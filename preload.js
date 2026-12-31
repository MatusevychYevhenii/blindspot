// Preload для overlay-вікна.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('overlay', {
  onTelemetry: (cb) => ipcRenderer.on('telemetry', (_, data) => cb(data)),
  onConfig:    (cb) => ipcRenderer.on('config', (_, cfg) => cb(cfg)),
});
