// The only bridge between the page and the main process.
const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, cb) {
  const listener = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('api', {
  checkEnv: () => ipcRenderer.invoke('env:check'),
  installEnv: (upgrade = false) => ipcRenderer.invoke('env:install', { upgrade }),
  onSetupLog: (cb) => subscribe('setup:log', cb),

  defaults: () => ipcRenderer.invoke('app:defaults'),
  chooseFolder: (current) => ipcRenderer.invoke('dialog:folder', current),
  openFolder: (dir) => ipcRenderer.invoke('shell:openFolder', dir),
  showFile: (file) => ipcRenderer.invoke('shell:showFile', file),
  openFile: (file) => ipcRenderer.invoke('shell:openFile', file),
  openUrl: (url) => ipcRenderer.invoke('shell:openUrl', url),

  authStatus: () => ipcRenderer.invoke('auth:status'),
  login: () => ipcRenderer.invoke('auth:login'),
  logout: () => ipcRenderer.invoke('auth:logout'),
  onAuthChanged: (cb) => subscribe('auth:changed', cb),

  start: (opts) => ipcRenderer.invoke('job:start', opts),
  cancel: () => ipcRenderer.invoke('job:cancel'),
  onEvent: (cb) => subscribe('job:event', cb),
  onExit: (cb) => subscribe('job:exit', cb),
});
