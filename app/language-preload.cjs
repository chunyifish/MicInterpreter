const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('languagePicker', {
  listLanguages: () => ipcRenderer.invoke('languages:list'),
  choose: (language) => ipcRenderer.send('language-button:choose', language),
  onUpdate: (callback) => ipcRenderer.on('language-button:update', (_event, update) => callback(update)),
})
