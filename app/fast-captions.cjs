const { requestCaptionText } = require('./caption-text.cjs')
const previewIntervalMs = 1400

function translateEnglishPreview({ key, text, context, terms, signal }) {
  return requestCaptionText({
    key, signal, maxOutputTokens: 180,
    instruction: 'Translate the Traditional Chinese classroom speech fragment into concise English. Preserve meaning and proper names. Use the recent context and glossary only as references. Do not finish incomplete ideas. Output only the English translation.',
    input: { text, context, terms },
  })
}

function createFastCaptions({ language, key, terms, recent, show }) {
  let speech = ''
  let speechLanguage = ''
  let boundary = false
  let hasLiveText = false
  let request
  let lastRequestAt = -Infinity

  function cancelRequest() {
    request?.abort()
    request = undefined
  }

  function reset() {
    cancelRequest()
    speech = ''
    speechLanguage = ''
    boundary = false
    hasLiveText = false
  }

  return {
    close: reset,
    update(update) {
      if (update.type === 'speech-start' || update.type === 'reconnecting') reset()
      if (update.type === 'boundary') boundary = true
      if (update.type !== 'caption') return
      if (update.lane === 'target') {
        if (update.text.trim()) {
          cancelRequest()
          hasLiveText = true
        }
        return
      }

      if (boundary && !speech && update.text.trim()) {
        if (hasLiveText && update.end) return
        reset()
      }
      speech = (speech + update.text).slice(0, 240)
      speechLanguage = update.languageCode || speechLanguage
      if (!update.end) return

      const text = speech.trim()
      const isMandarin = /^(?:zh|cmn)(?:-|$)/i.test(speechLanguage)
      speech = ''
      speechLanguage = ''
      if (!text || !isMandarin || hasLiveText) return

      const context = recent.slice(-2)
      recent.push(text)
      if (recent.length > 2) recent.shift()
      if (language === 'zh-Hant') {
        show(text)
        return
      }

      if (request || Date.now() - lastRequestAt < previewIntervalMs) return
      const current = new AbortController()
      request = current
      lastRequestAt = Date.now()
      void translateEnglishPreview({ key, text, context, terms, signal: current.signal })
        .then((translation) => {
          if (request === current && translation) show(translation)
        })
        .catch(() => { /* The Live caption continues independently. */ })
        .finally(() => {
          if (request === current) request = undefined
        })
    },
  }
}

module.exports = { createFastCaptions }
