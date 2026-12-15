const { connectRoom } = require('./relay.cjs')
const { normalizeOrigin, validateKey, readSavedCloud } = require('./cloud-store.cjs')

function startPhoneBroadcast(config, notify, changed) {
  if (typeof config === 'function') {
    changed = notify
    notify = config
    config = readSavedCloud()
  }
  const origin = normalizeOrigin(config?.origin)
  const key = validateKey(config?.key)
  if (!origin || !key) {
    setImmediate(() => notify({ state: 'error', message: '請先輸入教室網址與教師密碼。' }))
    return {
      close() {},
      requestedLanguages: () => new Set(),
      setTranslation() {},
      setLanguageState() {},
      publishCaption() {},
      publish() {},
    }
  }
  return connectRoom({ origin, key }, notify, changed)
}

module.exports = { startPhoneBroadcast }
