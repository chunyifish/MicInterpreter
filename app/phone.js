const button = document.getElementById('listen')
const languagePicker = document.getElementById('listen-language')
const status = document.getElementById('listen-status')
const hint = document.getElementById('audio-hint')
const reading = document.getElementById('reading')
const captions = document.getElementById('captions')
const languageLabel = document.getElementById('caption-language')
const emptyCaption = document.getElementById('empty-caption')
const secret = location.hash.slice(1)
const states = {
  joining: ['正在連線…', '正在連線…'],
  'choose-language': ['已連線', '請先選擇字幕與口譯語言'],
  waiting: ['已連線', '等待老師開講'],
  connecting: ['準備翻譯…', '等待老師開講'],
  ready: ['已連線', '等待老師開講'],
  live: ['正在翻譯', '等待第一段字幕…'],
  switching: ['正在切換語言…', '等待新語言的字幕…'],
  reconnecting: ['老師端正在重新連線…', '等待老師端重新連線'],
  error: ['翻譯已中斷', '等待老師重新開始翻譯'],
  disconnected: ['連線中斷', '連線中斷，請重新連線。'],
  invalid: ['無法加入', '請向老師索取完整的課堂連結。'],
}
const playable = new Set(['waiting', 'connecting', 'ready', 'live', 'switching', 'reconnecting', 'error'])
let state = 'joining'
let socket
let audio
let language = ''
let paragraph
let selection = 0
let waitingForSelection = false

function updateControls() {
  button.textContent = state === 'disconnected' ? '重新連線' : audio ? '停止收聽' : '開始收聽'
  button.disabled = state !== 'disconnected' && !playable.has(state)
  button.dataset.listening = Boolean(audio)
  languagePicker.disabled = socket?.readyState !== WebSocket.OPEN
}

function setState(next) {
  if (!Object.hasOwn(states, next)) return
  state = next
  status.dataset.state = state
  status.textContent = states[state][0]
  emptyCaption.textContent = states[state][1]
  updateControls()
}

function resetPlayback() {
  if (!audio) return
  for (const source of audio.sources) source.stop()
  audio.sources.clear()
  audio.playAt = 0
}

function stopAudio() {
  if (!audio) return
  const current = audio
  resetPlayback()
  audio = undefined
  void current.context.close().catch(() => {})
  updateControls()
}

function play(data) {
  if (audio?.context.state !== 'running' || !data.byteLength || data.byteLength % 2) return
  const current = audio
  const now = current.context.currentTime
  if (current.playAt > now + 1.5) return
  const pcm = new DataView(data)
  const buffer = current.context.createBuffer(1, pcm.byteLength / 2, 24_000)
  const samples = buffer.getChannelData(0)
  for (let index = 0; index < samples.length; index += 1) {
    samples[index] = pcm.getInt16(index * 2, true) / 0x8000
  }
  const source = current.context.createBufferSource()
  source.buffer = buffer
  source.connect(current.context.destination)
  current.sources.add(source)
  source.onended = () => {
    current.sources.delete(source)
    source.disconnect()
  }
  const at = Math.max(now + 0.1, current.playAt)
  source.start(at)
  current.playAt = at + buffer.duration
}

function showCaption({ text, end, id }) {
  if (typeof text === 'string' && (paragraph || text.trim())) {
    const follow = reading.scrollHeight - reading.scrollTop - reading.clientHeight < 32
    if (!paragraph) {
      paragraph = document.createElement('p')
      if (id !== undefined) paragraph.dataset.captionId = id
      captions.append(paragraph)
      if (captions.childElementCount > 30) captions.firstElementChild.remove()
      emptyCaption.hidden = true
      languageLabel.hidden = !languageLabel.textContent
    }
    paragraph.textContent = (paragraph.textContent + text).slice(-2000)
    if (follow) reading.scrollTop = reading.scrollHeight
  }
  if (end) paragraph = undefined
}

function handleMessage(data) {
  if (typeof data !== 'string') {
    if (!waitingForSelection) play(data)
    return
  }
  const update = JSON.parse(data)
  if (update.type === 'state') {
    if (update.selection !== selection) return
    waitingForSelection = false
  } else if (waitingForSelection) return
  if (update.type === 'caption') {
    showCaption(update)
  } else if (update.type === 'caption-polished') {
    const target = Array.from(captions.children).find((item) => item.dataset.captionId === String(update.id))
    if (target && target.textContent.trim() === update.original) {
      const follow = reading.scrollHeight - reading.scrollTop - reading.clientHeight < 32
      target.dataset.original = update.original
      target.textContent = update.text
      if (follow) reading.scrollTop = reading.scrollHeight
    }
  } else if (update.type === 'boundary') {
    paragraph = undefined
  } else if (update.type === 'state') {
    if (['switching', 'reconnecting', 'error', 'waiting', 'connecting'].includes(update.state)) {
      paragraph = undefined
      resetPlayback()
    }
    if (typeof update.language === 'string' && update.language !== language) {
      language = update.language
      captions.lang = language
      captions.replaceChildren()
      paragraph = undefined
      languageLabel.hidden = true
      emptyCaption.hidden = false
      reading.scrollTop = 0
    }
    languageLabel.textContent = update.label || ''
    setState(update.state)
  }
}

function chooseLanguage() {
  if (socket?.readyState !== WebSocket.OPEN || !languagePicker.value) return
  waitingForSelection = true
  paragraph = undefined
  resetPlayback()
  setState('switching')
  socket.send(JSON.stringify({ type: 'choose-language', language: languagePicker.value, selection: ++selection }))
}

function connect() {
  if (!/^[a-zA-Z0-9_-]{32}$/.test(secret)) {
    setState('invalid')
    return
  }
  selection = 0
  waitingForSelection = Boolean(languagePicker.value)
  setState('joining')
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  const current = new WebSocket(`${protocol}//${location.host}/listen/${secret}`)
  socket = current
  current.binaryType = 'arraybuffer'
  current.onopen = () => {
    if (socket !== current) return
    if (languagePicker.value) chooseLanguage()
    else updateControls()
  }
  current.onmessage = ({ data }) => {
    if (socket === current) handleMessage(data)
  }
  current.onclose = () => {
    if (socket !== current) return
    socket = undefined
    paragraph = undefined
    stopAudio()
    setState('disconnected')
  }
}

languagePicker.addEventListener('change', chooseLanguage)
fetch('/languages.json').then((response) => response.json()).then((languages) => {
  const nativeNames = { en: 'English', ja: '日本語', vi: 'Tiếng Việt', th: 'ภาษาไทย' }
  for (const [code, label] of Object.entries(languages)) {
    const nativeName = nativeNames[code]
    languagePicker.add(new Option(nativeName ? `${label} · ${nativeName}` : label, code))
  }
}).catch(() => { hint.textContent = '無法載入語言選單，請重新整理頁面。' })

button.addEventListener('click', async () => {
  if (state === 'disconnected') {
    connect()
    return
  }
  if (audio) {
    stopAudio()
    return
  }
  let current
  try {
    current = { context: new AudioContext(), playAt: 0, sources: new Set() }
    audio = current
    updateControls()
    await current.context.resume()
    if (audio === current) hint.textContent = '收聽時請戴上耳機。'
  } catch {
    if (audio === current) {
      stopAudio()
      hint.textContent = '無法開始收聽。請再試一次。'
    }
  }
})

window.addEventListener('pagehide', () => {
  const current = socket
  socket = undefined
  current?.close()
  stopAudio()
})
window.addEventListener('pageshow', ({ persisted }) => {
  if (persisted) connect()
})
connect()
