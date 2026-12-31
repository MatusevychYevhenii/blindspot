// Preload для вікна налаштувань.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('settings', {
  getConfig:    () => ipcRenderer.invoke('config:get'),
  setConfig:    (patch) => ipcRenderer.invoke('config:set', patch),
  resetConfig:  () => ipcRenderer.invoke('config:reset'),
  onConfigChanged: (cb) => ipcRenderer.on('config:changed', (_, cfg) => cb(cfg)),

  getVersion: () => ipcRenderer.invoke('app:version'),

  update: {
    get:      () => ipcRenderer.invoke('update:get'),
    check:    () => ipcRenderer.invoke('update:check'),
    download: () => ipcRenderer.invoke('update:download'),
    install:  () => ipcRenderer.invoke('update:install'),
    onStatus: (cb) => ipcRenderer.on('update:status', (_, s) => cb(s)),
  },

  startup: {
    get: () => ipcRenderer.invoke('startup:get'),
    set: (v) => ipcRenderer.invoke('startup:set', v),
  },

  hotkey: {
    capture:        (on) => ipcRenderer.invoke('hotkey:capture', on),
    setSettingsKey: (key) => ipcRenderer.invoke('hotkey:setSettingsKey', key),
  },

  problems: {
    get:      () => ipcRenderer.invoke('problems:get'),
    onChange: (cb) => ipcRenderer.on('problems', (_, p) => cb(p)),
  },
  relaunch: () => ipcRenderer.invoke('app:relaunch'),

  onTelemetry: (cb) => ipcRenderer.on('telemetry', (_, data) => cb(data)),

  openLogsFolder: () => ipcRenderer.invoke('logs:openFolder'),
});
