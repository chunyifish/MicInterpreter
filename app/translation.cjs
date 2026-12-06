const languages = require('./languages.json')
const endpoint = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent'
const model = 'models/gemini-4-live-translate'
const chunkBytes = 3_200
const maxQueuedAudioMs = 2_000
const maxQueuedChunks = maxQueuedAudioMs / 100

function connectTranslation({ apiKey, language, terms = '', notify, openSocket = (url) => new WebSocket(url) }) {
  if (!Object.hasOwn(languages, language)) throw new Error('請選擇翻譯語言。')
  if (!apiKey) throw new Error('請先輸入 Gemini API 金鑰。')

  const url = new URL(endpoint)
  url.searchParams.set('key', apiKey)
  let socket
  let ready = false
  let stopped = false
  let resumeHandle = ''
  let failures = 0
  let timer
  const queuedAudio = []

  function stop() {
    stopped = true
    ready = false
    clearTimeout(timer)
    queuedAudio.length = 0
    socket?.close()
  }

  function sendAudio(chunk) {
    if (socket.readyState !== 1 || socket.bufferedAmount > 256_000) return
    socket.send(JSON.stringify({
      realtimeInput: { audio: { data: Buffer.from(chunk).toString('base64'), mimeType: 'audio/pcm;rate=16000' } },
    }))
  }

  function fail(message) {
    stop()
    notify({ type: 'error', message })
  }

  function handleContent(content) {
    if (!content) return
    for (const [lane, item] of [['source', content.inputTranscription], ['target', content.outputTranscription]]) {
      if (item && (typeof item.text === 'string' || item.finished)) {
        notify({
          type: 'caption',
          lane,
          text: item.text || '',
          end: Boolean(item.finished),
          ...(lane === 'source' && typeof item.languageCode === 'string' ? { languageCode: item.languageCode } : {}),
        })
      }
    }
    for (const part of content.modelTurn?.parts ?? []) {
      const audio = part.inlineData
      if (audio?.mimeType?.startsWith('audio/pcm') && typeof audio.data === 'string') {
        notify({ type: 'audio', data: audio.data })
      }
    }
    if (content.turnComplete || content.generationComplete) notify({ type: 'boundary' })
  }

  function open() {
    ready = false
    const current = openSocket(url.toString())
    socket = current
    current.binaryType = 'arraybuffer'
    timer = setTimeout(() => {
      if (!ready && current === socket) current.close()
    }, 12_000)

    current.addEventListener('open', () => {
      if (current !== socket || stopped) return
      current.send(JSON.stringify({
        setup: {
          model,
          ...(terms ? {
            systemInstruction: { parts: [{
              text: `Use these classroom terms and proper names when relevant. Apply a provided equivalent only when it matches the target language.\n${terms}`,
            }] },
          } : {}),
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          generationConfig: {
            responseModalities: ['AUDIO'],
            translationConfig: {
              targetLanguageCode: language,
              echoTargetLanguage: language === 'zh-Hant',
            },
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } },
          },
          sessionResumption: resumeHandle ? { handle: resumeHandle } : {},
        },
      }))
    })
    current.addEventListener('message', ({ data }) => {
      if (current !== socket || stopped) return
      let packet
      try { packet = JSON.parse(typeof data === 'string' ? data : Buffer.from(data).toString('utf8')) } catch { return }
      if (packet.error) {
        fail('Gemini 拒絕了這次連線。請確認 API 金鑰與專案用量。')
        return
      }
      if (packet.setupComplete && !ready) {
        clearTimeout(timer)
        ready = true
        failures = 0
        notify({ type: 'ready' })
        const cutoff = Date.now() - maxQueuedAudioMs
        for (const { chunk, time } of queuedAudio.splice(0)) {
          if (time >= cutoff) sendAudio(chunk)
        }
      }
      const resumption = packet.sessionResumptionUpdate
      if (resumption?.resumable !== false && resumption?.newHandle) resumeHandle = resumption.newHandle
      if (ready) {
        if (packet.voiceActivity?.type === 'ACTIVITY_START') notify({ type: 'speech-start' })
        handleContent(packet.serverContent)
      }
      if (packet.goAway && ready) current.close()
    })
    current.addEventListener('close', ({ code }) => {
      if (current !== socket || stopped) return
      clearTimeout(timer)
      ready = false
      if (code === 1008) {
        fail('Gemini 結束了連線。請確認 API 金鑰、專案額度及模型存取。')
        return
      }
      failures += 1
      if (failures > 3) {
        fail('無法連線到 Gemini。請檢查網路和 API 金鑰，再重新開始。')
        return
      }
      notify({ type: 'reconnecting' })
      timer = setTimeout(() => {
        try { open() } catch { fail('無法重新連線到 Gemini。') }
      }, failures * 750)
    })
  }

  open()
  return {
    send(chunk) {
      if (stopped || !(chunk instanceof ArrayBuffer) || chunk.byteLength !== chunkBytes) return
      if (ready) {
        sendAudio(chunk)
        return
      }
      if (queuedAudio.length === maxQueuedChunks) queuedAudio.shift()
      queuedAudio.push({ chunk, time: Date.now() })
    },
    stop,
  }
}

module.exports = { connectTranslation }
