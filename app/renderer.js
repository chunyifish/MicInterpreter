const controls = Object.fromEntries(
  ['key', 'remember', 'key-status', 'mic', 'language', 'terms', 'fast', 'polish', 'start', 'stop', 'status', 'phone-toggle', 'phone-status', 'phone-link', 'phone-copy']
    .map((name) => [name, document.getElementById(name)]),
)
let active
let hasSavedKey = false
const phoneToggle = controls['phone-toggle']
const phoneStatus = controls['phone-status']
const phoneLink = controls['phone-link']
const phoneCopy = controls['phone-copy']
const phoneShare = document.getElementById('phone-share')
const phoneQr = document.getElementById('phone-qr')

function status(text, error = false) {
  controls.status.textContent = text
  controls.status.dataset.error = error
}

function toggleControls(running) {
  for (const name of ['key', 'remember', 'mic', 'language', 'terms', 'fast', 'polish', 'start']) controls[name].disabled = running
  controls.stop.disabled = !running
}

function stop(message = '已停止', error = false) {
  const run = active
  active = undefined
  window.interpreter.stop({ keepPhone: error })
  if (run) {
    run.worklet?.port.close()
    for (const track of run.stream?.getTracks() || []) track.stop()
    if (run.context) void run.context.close().catch(() => {})
  }
  toggleControls(false)
  status(message, error)
}

async function refreshMics() {
  const old = controls.mic.value
  try {
    const devices = await navigator.mediaDevices.enumerateDevices()
    const choices = devices.filter((item) => item.kind === 'audioinput' && item.deviceId && item.deviceId !== 'default')
    controls.mic.replaceChildren(
      new Option('系統預設', ''),
      ...choices.map((item, index) => new Option(item.label || `麥克風 ${index + 1}`, item.deviceId)),
    )
    if (choices.some((item) => item.deviceId === old)) controls.mic.value = old
  } catch { /* The default can still be requested. */ }
}

async function start() {
  if (active) return
  const key = controls.key.value.trim()
  if (!key && !hasSavedKey) {
    status('請輸入 Gemini API 金鑰。', true)
    controls.key.focus()
    return
  }

  const run = { language: controls.language.value, ready: false }
  active = run
  toggleControls(true)
  status('正在開啟麥克風…')
  try {
    run.context = new AudioContext({ sampleRate: 16_000 })
    await run.context.resume()
    const selected = controls.mic.value
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        ...(selected ? { deviceId: { exact: selected } } : {}),
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
      },
    })
    if (active !== run) {
      for (const track of stream.getTracks()) track.stop()
      return
    }
    run.stream = stream
    stream.getAudioTracks()[0]?.addEventListener('ended', () => {
      if (active === run) stop('麥克風已中斷，請重新選擇後再開始。', true)
    })
    void refreshMics()
    await run.context.audioWorklet.addModule('mic-worklet.js')
    if (active !== run) return
    const input = run.context.createMediaStreamSource(stream)
    run.worklet = new AudioWorkletNode(run.context, 'mic-pcm')
    run.worklet.port.onmessage = ({ data }) => {
      if (active === run) window.interpreter.audio(data)
    }
    const silence = run.context.createGain()
    silence.gain.value = 0
    input.connect(run.worklet).connect(silence).connect(run.context.destination)
    status('正在連線到 Gemini…')
    const error = await window.interpreter.start({
      key, language: run.language, terms: controls.terms.value, remember: controls.remember.checked,
      fast: controls.fast.checked,
      polish: controls.polish.checked,
    })
    if (error && active === run) stop(error, true)
  } catch (error) {
    if (active !== run) return
    const message = error.name === 'NotAllowedError' ? '麥克風無法使用，請檢查 Windows 麥克風權限。'
      : error.name === 'NotFoundError' || error.name === 'OverconstrainedError' ? '找不到選取的麥克風。'
        : '無法啟動麥克風或翻譯連線。'
    stop(message, true)
  }
}

window.interpreter.onUpdate((update) => {
  const run = active
  if (!run || update.language !== run.language) return
  if (update.type === 'ready') {
    run.ready = true
    controls.language.disabled = false
    status('正在翻譯，字幕顯示於螢幕下方。')
  } else if (update.type === 'reconnecting') {
    run.ready = false
    controls.language.disabled = true
    status('連線中斷，正在重新連線…')
  } else if (update.type === 'error') {
    stop(update.message, true)
  }
})

async function changeLanguage(language) {
  const run = active
  if (!run?.ready || language === run.language || !language) return

  const previousLanguage = run.language
  run.language = language
  controls.language.value = language
  run.ready = false
  controls.language.disabled = true
  status('正在切換翻譯語言…')
  const error = await window.interpreter.changeLanguage(language)
  if (!error || active !== run) return
  run.language = previousLanguage
  run.ready = true
  controls.language.value = previousLanguage
  controls.language.disabled = false
  status(error, true)
}

controls.language.addEventListener('change', () => void changeLanguage(controls.language.value))
window.interpreter.onLanguageChoice((language) => void changeLanguage(language))

function updateSavedKey(saved) {
  hasSavedKey = saved
  controls.remember.checked = saved
  controls.key.placeholder = saved ? '已儲存金鑰，留空即可使用' : '貼上 Gemini API 金鑰'
}

window.interpreter.onKeySaved((saved) => {
  updateSavedKey(saved || hasSavedKey)
  controls['key-status'].textContent = saved ? '已使用 Windows 加密保存。' : '無法加密保存，翻譯仍可繼續。'
})

controls.remember.addEventListener('change', async () => {
  if (controls.remember.checked || !hasSavedKey) return
  controls.remember.disabled = true
  const removed = await window.interpreter.forgetKey()
  if (removed) controls.key.value = ''
  updateSavedKey(!removed)
  controls['key-status'].textContent = removed ? '已清除儲存的金鑰。' : '無法清除儲存的金鑰。'
  controls.remember.disabled = Boolean(active)
})

Promise.all([window.interpreter.listLanguages(), window.interpreter.hasSavedKey()]).then(([languages, saved]) => {
  controls.language.replaceChildren(...Object.entries(languages).map(([code, label]) => new Option(label, code)))
  updateSavedKey(saved)
  toggleControls(false)
})

function drawPhoneQr(qr) {
  phoneQr.hidden = !qr
  phoneQr.width = phoneQr.height = 0
  if (!qr) return
  const quietZone = 4
  const scale = 8
  const dimension = (qr.size + 2 * quietZone) * scale
  phoneQr.width = phoneQr.height = dimension
  const context = phoneQr.getContext('2d')
  context.fillStyle = '#fff'
  context.fillRect(0, 0, dimension, dimension)
  context.fillStyle = '#000'
  qr.data.forEach((dark, index) => {
    if (!dark) return
    const x = (index % qr.size + quietZone) * scale
    const y = (Math.floor(index / qr.size) + quietZone) * scale
    context.fillRect(x, y, scale, scale)
  })
}

window.interpreter.onPhoneStatus(({ state, url, message, qr }) => {
  const sharing = state === 'opening' || state === 'ready'
  phoneToggle.textContent = sharing ? '關閉手機口譯' : '開啟手機口譯'
  phoneToggle.dataset.open = sharing
  phoneStatus.dataset.state = state
  phoneStatus.textContent = {
    off: '可在開講前先產生 QR Code。',
    opening: message || '正在建立手機收聽連結…',
    ready: qr ? '連結已就緒，學生可掃碼看字幕。' : '連結已就緒，可複製給學生。',
    error: message,
  }[state]
  phoneLink.value = url || ''
  phoneLink.hidden = true
  drawPhoneQr(qr)
  phoneShare.hidden = state !== 'ready'
})

phoneToggle.addEventListener('click', () => window.interpreter.togglePhone())
phoneCopy.addEventListener('click', async () => {
  const link = phoneLink.value
  if (!link) return
  try {
    await navigator.clipboard.writeText(link)
    if (phoneLink.value === link) phoneStatus.textContent = '已複製連結。'
  } catch {
    if (phoneLink.value !== link) return
    phoneLink.hidden = false
    phoneLink.select()
    phoneStatus.textContent = '連結已選取，請按 Ctrl+C 複製。'
  }
})

controls.start.addEventListener('click', () => void start())
controls.stop.addEventListener('click', () => stop())
navigator.mediaDevices.addEventListener('devicechange', () => void refreshMics())
void refreshMics()
