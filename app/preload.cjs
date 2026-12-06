const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('interpreter', {
  start: (input) => ipcRenderer.invoke('translation:start', input),
  changeLanguage: (language) => ipcRenderer.invoke('translation:language', language),
  listLanguages: () => ipcRenderer.invoke('languages:list'),
  onLanguageChoice: (callback) => ipcRenderer.on('language-button:choose', (_event, language) => callback(language)),
  hasSavedKey: () => ipcRenderer.invoke('key:saved'),
  forgetKey: () => ipcRenderer.invoke('key:forget'),
  onKeySaved: (callback) => ipcRenderer.on('key:stored', (_event, saved) => callback(saved)),
  audio: (chunk) => ipcRenderer.send('translation:audio', chunk),
  stop: (options) => ipcRenderer.send('translation:stop', options),
  onUpdate: (callback) => ipcRenderer.on('translation:update', (_event, update) => callback(update)),
  togglePhone: () => ipcRenderer.send('phone:toggle'),
  onPhoneStatus: (callback) => ipcRenderer.on('phone:status', (_event, update) => callback(update)),
})
