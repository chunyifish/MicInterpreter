const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('captions', {
  onUpdate: (callback) => ipcRenderer.on('captions:update', (_event, update) => callback(update)),
})
