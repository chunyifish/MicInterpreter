// Run with Electron. Gemini and the tunnel are simulated unless MIC_INTERPRETER_TEST_PHONE is set for a real tunnel.
const { app, BrowserWindow, screen } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { EventEmitter } = require('node:events')
const { PassThrough } = require('node:stream')
const childProcess = require('node:child_process')

const profile = process.env.MIC_INTERPRETER_TEST_PROFILE || fs.mkdtempSync(path.join(os.tmpdir(), 'mic-interpreter-smoke-'))
const savedKeyPath = path.join(profile, 'gemini-key.dpapi')
const reopen = process.env.MIC_INTERPRETER_TEST_REOPEN === '1'
app.setPath('userData', profile)
app.commandLine.appendSwitch('use-fake-device-for-media-stream')
let packets = 0
let audiblePackets = 0
let socket
const sockets = []
const fakePcm = Buffer.alloc(4_800).fill(16).toString('base64')
const longCaption = '這是一段連續口述的模擬字幕，用來檢查換行後畫面底部仍能顯示完整兩行文字。'.repeat(9)
const originalFetch = global.fetch
const previewRequests = []
const polishRequests = []
const pendingPolish = new Map()
const realTunnel = Boolean(process.env.MIC_INTERPRETER_TEST_PHONE)
if (!realTunnel) process.env.MIC_INTERPRETER_SKIP_AUTH_DNS = '1'
const tunnelOrigin = 'https://fixture.trycloudflare.com'
let localPhoneOrigin
if (!realTunnel) {
  const originalSpawn = childProcess.spawn
  childProcess.spawn = (command, args, options) => {
    if (path.basename(command) !== 'cloudflared.exe') return originalSpawn(command, args, options)
    localPhoneOrigin = args.at(-1)
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill() {} })
    setImmediate(() => child.stdout.write(tunnelOrigin + '\n'))
    return child
  }
}
global.fetch = async (url, options) => {
  if (!realTunnel && String(url) === tunnelOrigin) return originalFetch(localPhoneOrigin, options)
  if (new URL(url).hostname !== 'generativelanguage.googleapis.com') return originalFetch(url, options)
  assert.equal(new URL(url).pathname, '/v1beta/models/gemini-3.8-flash:generateContent')
  assert.equal(options.headers['x-goog-api-key'], 'fixture')
  const body = JSON.parse(options.body)
  const input = JSON.parse(body.contents[0].parts[0].text)
  if (body.systemInstruction.parts[0].text.startsWith('輕度潤飾')) {
    polishRequests.push(input)
    if (input.text.startsWith('呃，')) {
      return new Promise((resolve) => pendingPolish.set(input.text, (text) => {
        resolve(Response.json({ candidates: [{ content: { parts: [{ text }] } }] }))
      }))
    }
    if (input.text === '這句字幕需要保留。') {
      return Response.json({ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '這句字幕' }] } }] })
    }
    return Response.json({ candidates: [{ content: { parts: [{ text: input.text }] } }] })
  }
  previewRequests.push(input)
  return Response.json({ candidates: [{ content: { parts: [{ text: 'Let us begin the lesson.' }] } }] })
}
global.WebSocket = class extends EventEmitter {
  readyState = 1
  bufferedAmount = 0
  audioPackets = 0
  constructor(url) {
    super()
    assert.equal(new URL(url).hostname, 'generativelanguage.googleapis.com')
    assert.equal(new URL(url).searchParams.get('key'), 'fixture')
    socket = this
    sockets.push(this)
    setImmediate(() => this.emit('open'))
  }
  addEventListener(event, callback) { this.on(event, callback) }
  send(value) {
    const packet = JSON.parse(value)
    if (packet.setup) {
      assert.equal(packet.setup.model, 'models/gemini-4-live-translate')
      const config = packet.setup.generationConfig.translationConfig
      this.language = config.targetLanguageCode
      this.terms = packet.setup.systemInstruction?.parts[0]?.text
      this.echoTargetLanguage = config.echoTargetLanguage
      if (this.language === 'zh-Hant') {
        setImmediate(() => this.emit('message', { data: JSON.stringify({ setupComplete: {} }) }))
      }
    } else {
      const audio = Buffer.from(packet.realtimeInput.audio.data, 'base64')
      assert.equal(audio.length, 3_200)
      if (audio.some((byte) => byte !== 0)) audiblePackets += 1
      packets += 1
      if (this.audioPackets++ > 0) return
      if (this.language === 'en') return
      if (this.language === 'ja') {
        this.emit('message', { data: JSON.stringify({
          serverContent: {
            outputTranscription: { text: 'こんにちは。', languageCode: 'ja', finished: true },
            modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: fakePcm } }] },
          },
        }) })
        return
      }
      this.emit('message', {
        data: JSON.stringify({
          serverContent: {
            ...(this.echoTargetLanguage && reopen ? {
              outputTranscription: { text: '大家好。', languageCode: 'zh-Hant', finished: true },
              modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: fakePcm } }] },
            } : {}),
          },
        }),
      })
    }
  }
  close() {
    this.readyState = 3
    this.emit('close', { code: 1000 })
  }
}

const appRoot = process.env.MIC_INTERPRETER_TEST_APP || path.join(__dirname, '..')
require(path.join(appRoot, 'app', 'main.cjs'))

async function openPhone(link, partition) {
  const window = new BrowserWindow({ show: false, width: 320, height: 620, useContentSize: true,
    webPreferences: { backgroundThrottling: false, partition } })
  if (!realTunnel) {
    // The local browser reaches the same server directly. A real tunnel preserves the HTTPS Origin.
    window.webContents.session.webRequest.onBeforeSendHeaders((details, callback) => {
      if (details.url.startsWith(localPhoneOrigin.replace('http:', 'ws:') + '/listen/')) {
        details.requestHeaders.Origin = tunnelOrigin
      }
      callback({ requestHeaders: details.requestHeaders })
    })
  }
  window.webContents.setAudioMuted(true)
  await window.loadURL(realTunnel ? link : localPhoneOrigin + '/' + new URL(link).hash)
  await waitFor(window, "document.getElementById('listen-language').options.length === 6")
  return window
}

async function choosePhoneLanguage(window, language) {
  await window.webContents.executeJavaScript(`(() => {
    const menu = document.getElementById('listen-language')
    menu.value = ${JSON.stringify(language)}
    menu.dispatchEvent(new Event('change'))
  })()`)
  await waitFor(window, '!waitingForSelection && language === ' + JSON.stringify(language))
}

async function waitFor(window, expression, attempts = 80) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (await window.webContents.executeJavaScript(expression)) return
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  const status = await window.webContents.executeJavaScript(
    "document.getElementById('phone-status')?.textContent || document.querySelector('[role=status]')?.textContent",
  )
  throw new Error(`Timed out waiting for ${expression}. Status: ${status}`)
}

app.whenReady().then(async () => {
  let window
  let overlay
  let languageButton
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const windows = BrowserWindow.getAllWindows()
    window = windows.find((item) => item.webContents.getURL().endsWith('/index.html'))
    overlay = windows.find((item) => item.webContents.getURL().endsWith('/captions.html'))
    languageButton = windows.find((item) => item.webContents.getURL().endsWith('/language.html'))
    if (window && overlay && languageButton) break
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  assert(window && overlay && languageButton, 'Settings, captions, and the language button should all load.')
  window.webContents.setAudioMuted(true)
  await waitFor(window, "typeof interpreter !== 'undefined' && !document.getElementById('start').disabled")
  assert(await window.webContents.executeJavaScript("!document.getElementById('polish').checked"))
  assert(!overlay.isVisible())
  assert(!languageButton.isVisible())
  if (reopen) {
    assert(await window.webContents.executeJavaScript("document.getElementById('remember').checked && !document.getElementById('key').value"))
    await window.webContents.executeJavaScript(`
      document.getElementById('language').value = 'zh-Hant'
      document.getElementById('start').click()
    `, true)
    await waitFor(overlay, "document.body.textContent.trim() === '大家好。'")
    window.restore()
    await window.webContents.executeJavaScript("document.getElementById('stop').click()")
    await waitFor(window, "document.getElementById('status').textContent === '已停止'")
    await window.webContents.executeJavaScript("document.getElementById('remember').click()")
    await waitFor(window, "document.getElementById('key-status').textContent.includes('已清除')")
    assert(!fs.existsSync(savedKeyPath))
    console.log('PASS: Started a new process with an empty key field and removed the saved key')
    app.exit(0)
    return
  }
  assert(!fs.existsSync(savedKeyPath))
  await window.webContents.executeJavaScript(`
    window.testAudioStarts = 0
    window.testMicOpens = 0
    const getUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    navigator.mediaDevices.getUserMedia = (...args) => { testMicOpens += 1; return getUserMedia(...args) }
    const originalStart = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) { testAudioStarts += 1; return originalStart.apply(this, args) }
    document.getElementById('start').click()
  `)
  await waitFor(window, "document.getElementById('status').textContent.includes('請輸入')")
  let phone
  let phoneLink
  {
    const openedAt = Date.now()
    await window.webContents.executeJavaScript("document.getElementById('phone-toggle').click()")
    await waitFor(window, "document.getElementById('phone-link').value.startsWith('https://')", 380)
    assert(await window.webContents.executeJavaScript(`(() => {
      const settings = document.querySelector('.settings').getBoundingClientRect()
      const phone = document.querySelector('.phone').getBoundingClientRect()
      const share = document.getElementById('phone-toggle').getBoundingClientRect()
      const start = document.getElementById('start').getBoundingClientRect()
      return settings.right <= phone.left && share.bottom <= innerHeight && start.bottom <= innerHeight
    })()`), 'The desktop controls and QR column should fit in the normal window.')
    phoneLink = await window.webContents.executeJavaScript("document.getElementById('phone-link').value")
    assert(!socket, 'The phone link must be ready without starting Gemini Live.')
    assert.equal(await window.webContents.executeJavaScript('testMicOpens'), 0)
    const expectedLanguages = ['zh-Hant', 'en', 'ja', 'vi', 'th']
    for (const [surface, id] of [[window, 'language'], [languageButton, 'floating-language']]) {
      const choices = await surface.webContents.executeJavaScript(
        `Array.from(document.getElementById('${id}').options, option => option.value)`,
      )
      assert.deepEqual(choices, expectedLanguages)
    }
    phone = await openPhone(phoneLink, 'mic-interpreter-phone-test')
    assert.deepEqual(await phone.webContents.executeJavaScript(
      "Array.from(document.getElementById('listen-language').options, option => option.value).filter(Boolean)",
    ), expectedLanguages)
    assert(await phone.webContents.executeJavaScript(
      "document.querySelector('#listen-language option[value=vi]').textContent.includes('Tiếng Việt')",
    ))
    await waitFor(phone, "document.getElementById('empty-caption').textContent === '請先選擇字幕與口譯語言'")
    assert(await phone.webContents.executeJavaScript("!document.getElementById('listen-language').value && document.getElementById('listen').disabled"))
    assert(await phone.webContents.executeJavaScript('document.documentElement.scrollWidth === innerWidth'))
    await choosePhoneLanguage(phone, 'ja')
    assert(!socket, 'Selecting a language before class must not start a paid stream.')
    await choosePhoneLanguage(phone, 'zh-Hant')
    await waitFor(phone, "document.getElementById('empty-caption').textContent === '等待老師開講'")
    console.log(`PASS: Phone link verified before microphone or translation in ${Date.now() - openedAt} ms`)
  }
  await window.webContents.executeJavaScript(`
    document.getElementById('key').value = 'fixture'
    document.getElementById('remember').checked = true
    document.getElementById('fast').checked = true
    document.getElementById('polish').checked = true
    document.getElementById('language').value = 'zh-Hant'
    document.getElementById('terms').value = 'SOIL 保留英文'
    document.getElementById('start').click()
  `, true)
  await waitFor(window, "document.getElementById('status').textContent.includes('正在翻譯')")
  socket.emit('message', { data: JSON.stringify({
    serverContent: { inputTranscription: { text: '大家好', languageCode: 'zh-Hant' } },
  }) })
  assert.equal(await overlay.webContents.executeJavaScript("document.getElementById('target').textContent"), '')
  socket.emit('message', { data: JSON.stringify({
    serverContent: { inputTranscription: { finished: true } },
  }) })
  await waitFor(overlay, "document.body.textContent.trim() === '暫稿｜大家好'")
  socket.emit('message', { data: JSON.stringify({
    serverContent: { outputTranscription: { text: '大家好。', finished: true }, turnComplete: true },
  }) })
  await waitFor(overlay, "document.body.textContent.trim() === '大家好。'")
  socket.emit('message', { data: JSON.stringify({
    serverContent: { inputTranscription: { text: '過時的辨識文字', languageCode: 'zh', finished: true } },
  }) })
  assert.equal(await overlay.webContents.executeJavaScript("document.getElementById('target').textContent"), '大家好。')
  await waitFor(phone, "document.getElementById('captions').textContent === '大家好。' && document.getElementById('caption-language').textContent === '繁體中文'")
  assert.match(socket.terms, /SOIL 保留英文/)
  await waitFor(window, "document.getElementById('key-status').textContent.includes('已使用 Windows 加密保存')")
  assert(!fs.readFileSync(savedKeyPath).includes(Buffer.from('fixture')))
  assert(overlay.isVisible())
  assert(overlay.isAlwaysOnTop())
  assert(!overlay.isFocusable())
  assert(window.isMinimized())
  const { workArea } = screen.getDisplayMatching(window.getNormalBounds())
  const bounds = overlay.getBounds()
  assert.equal(bounds.y + bounds.height, workArea.y + workArea.height)
  assert(Math.abs(bounds.x + bounds.width / 2 - workArea.x - workArea.width / 2) <= 1)
  assert(bounds.width <= 740 && bounds.height < 100)
  assert(languageButton.isVisible() && languageButton.isAlwaysOnTop() && languageButton.isFocusable())
  const buttonBounds = languageButton.getBounds()
  assert(buttonBounds.x >= bounds.x + bounds.width)
  assert(buttonBounds.x + buttonBounds.width <= workArea.x + workArea.width)
  socket.emit('message', { data: JSON.stringify({ voiceActivity: { type: 'ACTIVITY_START' } }) })
  await waitFor(overlay, "!document.getElementById('target').textContent", 10)
  socket.emit('message', { data: JSON.stringify({
    serverContent: {
      inputTranscription: { text: 'This is a long caption.', languageCode: 'en', finished: true },
      outputTranscription: { text: longCaption, languageCode: 'zh-Hant', finished: true },
    },
  }) })
  await waitFor(overlay, `document.getElementById('target').textContent === ${JSON.stringify(longCaption)}`)
  const visibleRows = await overlay.webContents.executeJavaScript(`(() => {
    const caption = document.getElementById('target')
    const viewport = caption.getBoundingClientRect()
    const range = document.createRange()
    range.selectNodeContents(caption)
    const rows = [...range.getClientRects()].filter((row) => row.bottom > viewport.top && row.top < viewport.bottom)
    return { count: rows.length, clipped: rows.some((row) => row.top < viewport.top || row.bottom > viewport.bottom) }
  })()`)
  assert.deepEqual(visibleRows, { count: 2, clipped: false })
  const lastCaptionAt = Date.now()
  await waitFor(overlay, "!document.getElementById('target').textContent", 55)
  assert(Date.now() - lastCaptionAt >= 2500, 'The final line should remain visible briefly.')
  socket.emit('message', { data: JSON.stringify({
    serverContent: { outputTranscription: { text: '下一段開始。', finished: true } },
  }) })
  await waitFor(overlay, "document.getElementById('target').textContent === '下一段開始。'")
  const raw = '呃，今天有 3 題，我覺得辨識率不太高。'
  const polished = '今天有 3 題，我覺得辨識率不太高。'
  const sendCaption = (text, finished = false) => socket.emit('message', {
    data: JSON.stringify({ serverContent: { outputTranscription: { text, finished } } }),
  })
  const count = polishRequests.length
  sendCaption(raw)
  await waitFor(overlay, `document.getElementById('target').textContent === ${JSON.stringify(raw)}`)
  assert.equal(polishRequests.length, count, 'An unfinished caption should not make a text request.')
  sendCaption('', true)
  assert.deepEqual(polishRequests.at(-1), { text: raw, terms: 'SOIL 保留英文' })
  pendingPolish.get(raw)(polished)
  await waitFor(overlay, `document.getElementById('target').textContent === ${JSON.stringify(polished)} && document.getElementById('target').dataset.original === ${JSON.stringify(raw)}`)
  await waitFor(phone, `[...document.getElementById('captions').children].some(p => p.textContent === ${JSON.stringify(polished)} && p.dataset.original === ${JSON.stringify(raw)})`)

  sendCaption('呃，總共 8 組。', true)
  pendingPolish.get('呃，總共 8 組。')('總共 9 組。')
  sendCaption('呃，等待一段。', true)
  sendCaption('現在看下一段。', true)
  pendingPolish.get('呃，等待一段。')('等待一段。')
  await waitFor(phone, "[...document.getElementById('captions').children].some(p => p.textContent === '等待一段。')")
  assert(await phone.webContents.executeJavaScript("[...document.getElementById('captions').children].some(p => p.textContent === '呃，總共 8 組。')"))
  assert.equal(await overlay.webContents.executeJavaScript("document.getElementById('target').textContent"), '現在看下一段。')
  sendCaption('這句字幕需要保留。', true)
  assert.equal(polishRequests.at(-1).text, '這句字幕需要保留。')
  await waitFor(overlay, "document.getElementById('target').textContent === '這句字幕需要保留。'")
  await waitFor(phone, "document.getElementById('captions').lastElementChild.textContent === '這句字幕需要保留。'")
  console.log('PASS: Traditional Chinese display polishing, original fallback, and no late overlay replacement')
  const finalPolishRequestCount = polishRequests.length
  assert.equal(await window.webContents.executeJavaScript('testAudioStarts'), 0)
  window.restore()
  if (phoneLink) {
    assert.equal(await window.webContents.executeJavaScript("document.getElementById('phone-link').value"), phoneLink)
    const qr = await window.webContents.executeJavaScript(`(() => {
      const canvas = document.getElementById('phone-qr')
      if (canvas.hidden || !canvas.getBoundingClientRect().width) throw new Error('The QR Code must be visible.')
      const { data, width, height } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
      return { data: new Uint8ClampedArray(data), width, height }
    })()`)
    const decodeQr = require('jsqr')
    const scanned = decodeQr(new Uint8ClampedArray(qr.data), qr.width, qr.height)?.data
    assert(scanned === phoneLink, 'The QR Code must encode the complete active link.')
    const invalidLinkRejected = await phone.webContents.executeJavaScript(`new Promise((resolve) => {
      const socket = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/listen/invalid')
      socket.onerror = () => resolve(true)
      socket.onopen = () => { socket.close(); resolve(false) }
    })`)
    assert(invalidLinkRejected)
    await phone.webContents.executeJavaScript(`
      window.testPhoneAudio = 0
      window.testPhoneStops = 0
      const originalStart = AudioBufferSourceNode.prototype.start
      const originalStop = AudioBufferSourceNode.prototype.stop
      AudioBufferSourceNode.prototype.start = function (...args) { testPhoneAudio += 1; return originalStart.apply(this, args) }
      AudioBufferSourceNode.prototype.stop = function (...args) { testPhoneStops += 1; return originalStop.apply(this, args) }
      document.getElementById('listen').click()
    `, true)
    await waitFor(phone, "document.getElementById('listen').textContent === '停止收聽'")
    socket.emit('message', { data: JSON.stringify({
      serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: Buffer.alloc(96_000).fill(16).toString('base64') } }] } },
    }) })
    await waitFor(phone, 'testPhoneAudio === 1')
    assert.equal(await window.webContents.executeJavaScript('testAudioStarts'), 0)
  }
  const firstSocket = socket
  firstSocket.emit('message', { data: JSON.stringify({
    serverContent: { outputTranscription: { text: '切換前的字幕。', finished: true } },
  }) })
  await waitFor(overlay, "document.getElementById('target').textContent === '切換前的字幕。'")
  await choosePhoneLanguage(phone, 'ja')
  window.minimize()
  await languageButton.webContents.executeJavaScript(`
    const language = document.getElementById('floating-language')
    if (language.disabled) throw new Error('Language selection must be available during translation.')
    if (language.value !== 'zh-Hant') throw new Error('The button must show the active language.')
    language.value = 'ja'
    language.dispatchEvent(new Event('change'))
  `)
  await waitFor(window, "document.getElementById('status').textContent.includes('正在切換')")
  await waitFor(overlay, "!document.getElementById('target').textContent", 10)
  assert.equal(firstSocket.readyState, 3)
  assert.notEqual(socket, firstSocket)
  assert.equal(socket.language, 'ja')
  assert.equal(socket.echoTargetLanguage, false)
  assert.match(socket.terms, /SOIL 保留英文/)
  firstSocket.emit('message', { data: JSON.stringify({
    serverContent: { outputTranscription: { text: '舊字幕。', finished: true } },
  }) })
  assert.equal(await overlay.webContents.executeJavaScript("document.getElementById('target').textContent"), '')
  if (phone) {
    await waitFor(phone, "testPhoneStops >= 1 && document.getElementById('listen-status').textContent.includes('切換語言') && !document.getElementById('captions').textContent")
    assert.equal(await window.webContents.executeJavaScript("document.getElementById('phone-link').value"), phoneLink)
  }
  await new Promise((resolve) => setTimeout(resolve, 350))
  assert.equal(socket.audioPackets, 0)
  socket.emit('message', { data: JSON.stringify({ setupComplete: {} }) })
  assert(socket.audioPackets > 0, 'Buffered speech should be sent as soon as the new session is ready.')
  await waitFor(overlay, "document.getElementById('target').textContent === 'こんにちは。'")
  assert(window.isMinimized())
  assert.equal(await window.webContents.executeJavaScript('testMicOpens'), 1)
  await waitFor(languageButton, "document.getElementById('floating-language').value === 'ja' && !document.getElementById('floating-language').disabled")
  assert.equal(await window.webContents.executeJavaScript("document.getElementById('language').value"), 'ja')
  if (phone) await waitFor(phone, "testPhoneAudio === 2 && document.getElementById('captions').textContent === 'こんにちは。'")
  const japaneseSocket = socket
  await choosePhoneLanguage(phone, 'en')
  await languageButton.webContents.executeJavaScript(`
    (() => {
      const menu = document.getElementById('floating-language')
      menu.value = 'en'
      menu.dispatchEvent(new Event('change'))
    })()
  `)
  await waitFor(window, "document.getElementById('status').textContent.includes('正在切換')")
  await waitFor(overlay, "!document.getElementById('target').textContent", 10)
  assert.notEqual(socket, japaneseSocket)
  socket.emit('message', { data: JSON.stringify({ setupComplete: {} }) })
  socket.emit('message', { data: JSON.stringify({ voiceActivity: { type: 'ACTIVITY_START' } }) })
  socket.emit('message', { data: JSON.stringify({
    serverContent: { inputTranscription: { text: '我們現在開始今天的課程。', languageCode: 'zh-TW' } },
  }) })
  assert.equal(previewRequests.length, 0)
  socket.emit('message', { data: JSON.stringify({
    serverContent: { inputTranscription: { finished: true } },
  }) })
  await waitFor(overlay, "document.getElementById('target').textContent === '暫譯｜Let us begin the lesson.'")
  assert.deepEqual(previewRequests, [{
    text: '我們現在開始今天的課程。', context: ['大家好'], terms: 'SOIL 保留英文',
  }])
  socket.emit('message', { data: JSON.stringify({
    serverContent: { outputTranscription: { text: "Let's start today's lesson.", finished: true } },
  }) })
  await waitFor(overlay, `document.getElementById('target').textContent === ${JSON.stringify("Let's start today's lesson.")}`)
  console.log('PASS: Unfinished speech is hidden, completed previews are labeled, and Live output takes priority')
  window.restore()
  await phone.webContents.executeJavaScript("document.getElementById('listen').click()", true)
  for (const [code, label, caption] of [
    ['vi', '越南文', 'Bây giờ chúng ta bắt đầu.'],
    ['th', '泰文', 'เรามาเริ่มบทเรียนกันเลย'],
  ]) {
    await choosePhoneLanguage(phone, code)
    await window.webContents.executeJavaScript(`(() => {
      const menu = document.getElementById('language')
      menu.value = ${JSON.stringify(code)}
      menu.dispatchEvent(new Event('change'))
    })()`)
    await waitFor(window, "document.getElementById('status').textContent.includes('正在切換')")
    assert.equal(socket.language, code)
    socket.emit('message', { data: JSON.stringify({ setupComplete: {} }) })
    socket.emit('message', { data: JSON.stringify({ serverContent: {
      outputTranscription: { text: caption, finished: true },
      modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: fakePcm } }] },
    } }) })
    await waitFor(overlay, `document.getElementById('target').textContent === ${JSON.stringify(caption)}`)
    await waitFor(languageButton, `document.getElementById('floating-language').value === ${JSON.stringify(code)} && !document.getElementById('floating-language').disabled`)
    await waitFor(phone, `document.getElementById('caption-language').textContent === ${JSON.stringify(label)} && document.getElementById('captions').textContent === ${JSON.stringify(caption)}`)
    assert.equal(await phone.webContents.executeJavaScript('testPhoneAudio'), 2)
    assert.equal(await window.webContents.executeJavaScript('testMicOpens'), 1)
  }
  await phone.webContents.executeJavaScript('socket.close()')
  await waitFor(phone, "document.getElementById('listen').textContent === '重新連線' && document.getElementById('captions').textContent === 'เรามาเริ่มบทเรียนกันเลย'")
  await phone.webContents.executeJavaScript("document.getElementById('listen').click()", true)
  await waitFor(phone, "document.getElementById('listen-status').textContent === '正在翻譯'")
  const teacher = socket
  const otherPhone = await openPhone(phoneLink, 'mic-interpreter-other-phone-test')
  await waitFor(otherPhone, "state === 'choose-language'")
  assert.equal(socket, teacher, 'Joining without a selection must not open another stream.')
  teacher.emit('message', { data: JSON.stringify({
    serverContent: { outputTranscription: { text: 'ยังไม่ได้เลือกภาษา', finished: true } },
  }) })
  await waitFor(overlay, "document.getElementById('target').textContent === 'ยังไม่ได้เลือกภาษา'")
  assert(await otherPhone.webContents.executeJavaScript("!document.getElementById('captions').textContent && document.getElementById('listen').disabled"))
  await choosePhoneLanguage(phone, 'en')
  const english = socket
  assert.notEqual(english, teacher)
  assert.equal(english.language, 'en')
  const beforeSecondPhone = sockets.length
  await choosePhoneLanguage(otherPhone, 'en')
  assert.equal(sockets.length, beforeSecondPhone, 'Two students selecting English must share the same stream.')
  await choosePhoneLanguage(otherPhone, 'vi')
  const vietnamese = socket
  assert.equal(vietnamese.language, 'vi')
  await phone.webContents.executeJavaScript("document.getElementById('listen').click()", true)
  await waitFor(phone, "document.getElementById('listen').textContent === '停止收聽'")
  function readSample(stream, text) {
    stream.emit('message', { data: JSON.stringify({
      serverContent: {
        outputTranscription: { text, finished: true },
        modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: fakePcm } }] },
      },
    }) })
  }
  for (const stream of [english, vietnamese]) {
    stream.emit('message', { data: JSON.stringify({ setupComplete: {} }) })
  }
  await new Promise((resolve) => setTimeout(resolve, 250))
  assert(english.audioPackets > 0 && vietnamese.audioPackets > 0,
    'Each independently selected language should receive microphone audio.')
  readSample(teacher, 'ครูเลือกภาษาไทย')
  readSample(vietnamese, 'Học sinh chọn tiếng Việt.')
  readSample(english, 'The student chose English.')
  await waitFor(phone, "document.getElementById('captions').textContent === 'The student chose English.' && testPhoneAudio === 3")
  await waitFor(otherPhone, "document.getElementById('captions').textContent === 'Học sinh chọn tiếng Việt.'")
  await waitFor(overlay, "document.getElementById('target').textContent === 'ครูเลือกภาษาไทย'")
  assert.equal(await window.webContents.executeJavaScript("document.getElementById('language').value"), 'th')
  await window.webContents.executeJavaScript(`(() => {
    const menu = document.getElementById('language')
    menu.value = 'ja'
    menu.dispatchEvent(new Event('change'))
  })()`)
  await waitFor(window, "document.getElementById('status').textContent.includes('正在切換')")
  assert.equal(socket.language, 'ja')
  socket.emit('message', { data: JSON.stringify({ setupComplete: {} }) })
  await waitFor(overlay, "document.getElementById('target').textContent === 'こんにちは。'")
  assert.equal(english.readyState, 1)
  assert.equal(vietnamese.readyState, 1)
  assert(await phone.webContents.executeJavaScript("language === 'en' && testPhoneAudio === 3"))
  assert(await otherPhone.webContents.executeJavaScript("language === 'vi'"))
  otherPhone.destroy()
  await waitFor(phone, "document.getElementById('listen-status').textContent === '正在翻譯'")
  await phone.webContents.executeJavaScript('socket.close()')
  await waitFor(phone, "document.getElementById('listen').textContent === '重新連線' && document.getElementById('listen-language').value === 'en'")
  await phone.webContents.executeJavaScript("document.getElementById('listen').click()", true)
  await waitFor(phone, "language === 'en' && !waitingForSelection")
  assert.notEqual(socket, english)
  console.log('PASS: Independent phone languages, shared same-language streams, isolated audio and subtitles, and selection restored after reconnect')
  await window.webContents.executeJavaScript("document.getElementById('stop').click()")
  await waitFor(window, "document.getElementById('status').textContent === '已停止'")
  await waitFor(overlay, "!document.getElementById('target').textContent")
  assert(!overlay.isVisible())
  assert(!languageButton.isVisible())
  assert.equal(socket.readyState, 3)
  assert.equal(polishRequests.length, finalPolishRequestCount + 1, 'Only the final Traditional Chinese caption before switching should request more polishing.')
  assert(packets > 0)
  assert(audiblePackets > 0, 'The resampled microphone should send non-silent PCM.')
  if (phone) {
    await waitFor(phone, "document.getElementById('listen-status').textContent === '連線中斷'")
    await waitFor(window, "document.getElementById('phone-share').hidden && document.getElementById('phone-qr').width === 0")
    phone.destroy()
    console.log('PASS: QR, phone captions and audio, five target languages, reconnect, and QR cleanup')
  }
  console.log('PASS: Electron bottom overlay, floating language button, live language change, and encrypted key')
  app.exit(0)
}).catch((error) => {
  console.error(error)
  BrowserWindow.getAllWindows().find((item) => item.webContents.getURL().endsWith('/index.html'))?.destroy()
  app.exit(1)
})
