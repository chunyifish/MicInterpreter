const { app, BrowserWindow, ipcMain, screen, session } = require('electron')
const path = require('node:path')
const QRCode = require('qrcode')
const languages = require('./languages.json')
const { connectTranslation } = require('./translation.cjs')
const { createFastCaptions } = require('./fast-captions.cjs')
const { createPolishedCaptions } = require('./polished-captions.cjs')
const { startPhoneBroadcast } = require('./phone.cjs')
const { readKey, saveKey, forgetKey } = require('./key-store.cjs')

let view
let overlay
let languageButton
let translation
let sessionKey = ''
let sessionTerms = ''
let sessionFastCaptions = false
let sessionPolish = false
let fastCaptions
let polishedCaptions
const recentMandarin = []
let phone
let phoneTranslation = { state: 'waiting', language: '' }
const phoneStreams = new Map()

function updatePhoneTranslation(state, language = phoneTranslation.language) {
  phoneTranslation = { state, language }
  phone?.setTranslation(phoneTranslation)
}

function syncPhoneStreams() {
  const wanted = phone && sessionKey && phoneTranslation.state !== 'error'
    ? phone.requestedLanguages() : new Set()
  wanted.delete(phoneTranslation.language)
  for (const [language, stream] of phoneStreams) {
    if (wanted.has(language)) continue
    stream.translation?.stop()
    stream.editor?.reset()
    phoneStreams.delete(language)
    phone?.setLanguageState(language)
  }
  for (const language of wanted) {
    if (phoneStreams.has(language)) continue
    const stream = { state: 'connecting' }
    phoneStreams.set(language, stream)
    phone.setLanguageState(language, stream.state)
    if (sessionPolish && language === 'zh-Hant') {
      stream.editor = createPolishedCaptions({
        key: sessionKey, terms: sessionTerms,
        show: (update) => phone?.publishCaption(language, update),
      })
    }
    function setState(state) {
      stream.state = state
      phone?.setLanguageState(language, state)
    }
    try {
      stream.translation = connectTranslation({
        apiKey: sessionKey, language, terms: sessionTerms,
        notify(update) {
          if (phoneStreams.get(language) !== stream) return
          if (['ready', 'reconnecting', 'error'].includes(update.type)) {
            if (update.type !== 'ready') stream.editor?.reset()
            setState(update.type)
          } else if (update.type === 'caption' && update.lane === 'target') {
            if (stream.state === 'ready' && update.text.trim()) setState('live')
            phone?.publishCaption(language, stream.editor?.caption(update) ?? update)
          } else if (update.type === 'audio') {
            if (stream.state === 'ready') setState('live')
            phone?.publish(language, update.data)
          } else if (update.type === 'boundary') {
            stream.editor?.finish()
            phone?.publishCaption(language, update)
          }
        },
      })
    } catch {
      setState('error')
    }
  }
}

function phoneStatus(update) {
  if (!view || view.isDestroyed()) return
  if (update.state === 'ready') {
    try {
      const { size, data } = QRCode.create(update.url, { errorCorrectionLevel: 'M' }).modules
      update = { ...update, qr: { size, data } }
    } catch { /* The listener link remains available if QR generation fails. */ }
  }
  view.webContents.send('phone:status', update)
}

function stopPhone() {
  phone?.close()
  phone = undefined
  syncPhoneStreams()
  phoneStatus({ state: 'off' })
}

function stopTranslation({ keepPhone = false } = {}) {
  translation?.stop()
  translation = undefined
  fastCaptions?.close()
  fastCaptions = undefined
  polishedCaptions?.reset()
  polishedCaptions = undefined
  recentMandarin.length = 0
  sessionKey = ''
  sessionTerms = ''
  sessionFastCaptions = false
  sessionPolish = false
  syncPhoneStreams()
  if (!keepPhone) {
    stopPhone()
    updatePhoneTranslation('waiting', '')
  }
  overlay.hide()
  languageButton.hide()
  overlay.webContents.send('captions:update', { type: 'clear' })
}

function owns(event) {
  return view && event.sender === view.webContents && event.senderFrame === view.webContents.mainFrame
}

function positionOverlay() {
  const { workArea } = screen.getDisplayMatching(view.getNormalBounds())
  const buttonWidth = 112
  const gap = 8
  const width = Math.min(740, Math.round(workArea.width * 0.76), workArea.width - 2 * (buttonWidth + gap))
  const height = 94
  const x = workArea.x + Math.floor((workArea.width - width) / 2)
  const bottom = workArea.y + workArea.height
  overlay.setBounds({
    x,
    y: bottom - height,
    width,
    height,
  })
  languageButton.setBounds({ x: x + width + gap, y: bottom - 42, width: buttonWidth, height: 34 })
}

function startTranslation({ key, language, terms = '', remember = false, fast = false, polish = false }) {
  if (typeof key !== 'string' || !key.trim() || key.length > 256) {
    return '請輸入有效的 Gemini API 金鑰。'
  }
  try {
    const preview = fast && ['zh-Hant', 'en'].includes(language) ? createFastCaptions({
      key, language, terms, recent: recentMandarin,
      show: (text) => overlay.webContents.send('captions:update', { type: 'caption-preview', language, text }),
    }) : undefined
    const editor = polish && language === 'zh-Hant' ? createPolishedCaptions({
      key, terms,
      show(update) {
        if (!view || view.isDestroyed()) return
        overlay.webContents.send('captions:update', update)
        phone?.publishCaption(language, update)
      },
    }) : undefined
    const next = connectTranslation({
      apiKey: key,
      language,
      terms,
      notify: (update) => {
        if (!view || view.isDestroyed()) return
        preview?.update(update)
        if (update.type === 'ready' && !overlay.isVisible()) {
          positionOverlay()
          overlay.showInactive()
          languageButton.showInactive()
          view.minimize()
        }
        if (update.type === 'ready') {
          updatePhoneTranslation('ready', language)
          if (remember) {
            remember = false
            view.webContents.send('key:stored', saveKey(key))
          }
          languageButton.webContents.send('language-button:update', { language, enabled: true })
        } else if (update.type === 'reconnecting' || update.type === 'error') {
          editor?.reset()
          updatePhoneTranslation(update.type, language)
          if (update.type === 'error') syncPhoneStreams()
          languageButton.webContents.send('language-button:update', { language, enabled: false })
        }
        if (update.type === 'caption' && update.lane === 'target') {
          const caption = editor?.caption(update) ?? update
          overlay.webContents.send('captions:update', caption)
          if (update.text.trim() && phoneTranslation.state === 'ready') updatePhoneTranslation('live', language)
          phone?.publishCaption(language, caption)
        } else if (update.type === 'boundary' || update.type === 'speech-start' || update.type === 'reconnecting') {
          overlay.webContents.send('captions:update', update)
          if (update.type === 'boundary') {
            editor?.finish()
            phone?.publishCaption(language, update)
          }
        }
        if (update.type === 'error' && view.isMinimized()) view.restore()
        if (update.type === 'audio') {
          if (phoneTranslation.state === 'ready') updatePhoneTranslation('live', language)
          phone?.publish(language, update.data)
        }
        if (['ready', 'reconnecting', 'error'].includes(update.type)) {
          view.webContents.send('translation:update', { ...update, language })
        }
      },
    })
    updatePhoneTranslation(translation ? 'switching' : 'connecting', language)
    translation?.stop()
    fastCaptions?.close()
    fastCaptions = preview
    polishedCaptions?.reset()
    polishedCaptions = editor
    translation = next
    sessionKey = key
    sessionTerms = terms
    sessionFastCaptions = fast
    sessionPolish = polish
    syncPhoneStreams()
    languageButton.webContents.send('language-button:update', { language, enabled: false })
    overlay.webContents.send('captions:update', { type: 'clear' })
    return ''
  } catch {
    return '無法啟動 Gemini。請確認目標語言和網路連線。'
  }
}

app.whenReady().then(async () => {
  view = new BrowserWindow({
    show: false,
    width: 860,
    height: 500,
    minWidth: 440,
    minHeight: 420,
    backgroundColor: '#ffffff',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  })
  overlay = new BrowserWindow({
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'captions-preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  overlay.setIgnoreMouseEvents(true)
  overlay.webContents.on('will-navigate', (event) => event.preventDefault())
  overlay.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  languageButton = new BrowserWindow({
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    closable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'language-preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  languageButton.webContents.on('will-navigate', (event) => event.preventDefault())
  languageButton.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  const reposition = () => {
    if (overlay.isVisible()) positionOverlay()
  }
  screen.on('display-metrics-changed', reposition)
  screen.on('display-removed', reposition)
  const localAudio = (contents, permission, mediaTypes) =>
    contents === view?.webContents && permission === 'media' && mediaTypes?.length === 1 && mediaTypes[0] === 'audio'
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(Boolean(localAudio(contents, permission, details.mediaTypes)))
  })
  session.defaultSession.setPermissionCheckHandler((contents, permission, _origin, details) =>
    Boolean(localAudio(contents, permission, [details.mediaType])))
  view.webContents.on('will-navigate', (event) => event.preventDefault())
  view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  ipcMain.handle('translation:start', (event, input) => {
    if (!owns(event)) return '無法從此視窗開始翻譯。'
    stopTranslation({ keepPhone: true })
    if (typeof input?.key !== 'string') return '請輸入有效的 Gemini API 金鑰。'
    return startTranslation({
      key: input.key.trim() || readKey(),
      language: input.language,
      terms: typeof input.terms === 'string' ? input.terms.trim().slice(0, 500) : '',
      remember: input.remember === true && Boolean(input.key.trim()),
      fast: input.fast === true,
      polish: input.polish === true,
    })
  })
  ipcMain.handle('translation:language', (event, language) => {
    if (!owns(event) || !translation) return '請先開始翻譯。'
    return startTranslation({ key: sessionKey, language, terms: sessionTerms, fast: sessionFastCaptions, polish: sessionPolish })
  })
  ipcMain.handle('languages:list', (event) => {
    if (owns(event) || event.senderFrame === languageButton.webContents.mainFrame) return languages
    return {}
  })
  ipcMain.on('language-button:choose', (event, language) => {
    if (event.senderFrame !== languageButton.webContents.mainFrame || !translation || !Object.hasOwn(languages, language)) return
    view.webContents.send('language-button:choose', language)
  })
  ipcMain.handle('key:saved', (event) => Boolean(owns(event) && readKey()))
  ipcMain.handle('key:forget', (event) => Boolean(owns(event) && forgetKey()))
  ipcMain.on('translation:audio', (event, chunk) => {
    if (!owns(event)) return
    translation?.send(chunk)
    for (const stream of phoneStreams.values()) stream.translation?.send(chunk)
  })
  ipcMain.on('translation:stop', (event, options) => {
    if (owns(event)) {
      const keepPhone = options?.keepPhone === true
      stopTranslation({ keepPhone })
      if (keepPhone) updatePhoneTranslation('error')
    }
  })
  ipcMain.on('phone:toggle', (event) => {
    if (!owns(event)) return
    if (phone) {
      stopPhone()
      return
    }
    const binary = app.isPackaged
      ? path.join(process.resourcesPath, 'cloudflared.exe')
      : path.join(__dirname, '..', 'outputs', 'Windows-x64', 'resources', 'cloudflared.exe')
    phoneStatus({ state: 'opening' })
    phone = startPhoneBroadcast(binary, (update) => {
      if (update.state === 'error') {
        stopPhone()
      }
      phoneStatus(update)
    }, syncPhoneStreams)
    phone.setTranslation(phoneTranslation)
  })
  view.on('closed', () => {
    stopTranslation()
    view = undefined
    screen.removeListener('display-metrics-changed', reposition)
    screen.removeListener('display-removed', reposition)
    overlay.destroy()
    languageButton.destroy()
  })
  await overlay.loadFile(path.join(__dirname, 'captions.html'))
  await languageButton.loadFile(path.join(__dirname, 'language.html'))
  await view.loadFile(path.join(__dirname, 'index.html'))
  view.show()
})

app.on('window-all-closed', () => app.quit())
