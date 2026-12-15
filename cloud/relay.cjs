const WebSocket = require('ws')
const { randomBytes } = require('node:crypto')
const codes = Object.keys(require('./languages.json'))

function connectRoom({ origin, key }, notify, changed) {
  const room = randomBytes(24).toString('base64url')
  let socket, retry, heartbeat, stopped = false, failures = 0
  let wanted = new Set()
  let current = { state: 'waiting' }
  const extra = new Map()

  function send(data) {
    if (socket?.readyState === WebSocket.OPEN) socket.send(data)
  }

  function states() {
    const all = {}
    for (const language of codes) {
      all[language] = language === current.language || ['waiting', 'error'].includes(current.state)
        ? current.state : extra.get(language) || 'connecting'
    }
    send(JSON.stringify({ type: 'states', states: all }))
  }

  function close() {
    stopped = true
    clearTimeout(retry)
    clearInterval(heartbeat)
    send('{"type":"end"}')
    socket?.close()
  }

  function fail(message) {
    close()
    notify({ state: 'error', message })
  }

  function connect() {
    if (stopped) return
    const ws = socket = new WebSocket(origin.replace(/^http/, 'ws') + '/host', room, {
      headers: { Authorization: 'Bearer ' + key }, handshakeTimeout: 8000, maxPayload: 1024,
    })
    let alive = true
    ws.on('open', () => {
      if (stopped) return
      states()
      heartbeat = setInterval(() => {
        if (!alive) return ws.terminate()
        alive = false
        ws.ping()
      }, 12000)
    })
    ws.on('pong', () => { alive = true })
    ws.on('message', data => {
      if (stopped) return
      let list
      try { list = JSON.parse(data.toString()) } catch { return }
      if (!Array.isArray(list)) return
      failures = 0
      wanted = new Set(list.filter(code => codes.includes(code)))
      changed()
      notify({ state: 'ready', url: origin + '/#' + room })
    })
    ws.on('error', error => {
      if (!stopped && error.message.includes('403')) fail('雲端教室驗證失敗，請確認教室網址與教師密碼是否正確。')
    })
    ws.on('close', code => {
      clearInterval(heartbeat)
      if (stopped) return
      if (code === 1000) return fail('雲端教室已關閉或由另一台電腦開啟。')
      wanted.clear()
      changed()
      if (++failures > 3) return fail('雲端連線失敗。請確認網路允許 WSS 443，或改用手機熱點。')
      notify({ state: 'opening', message: '正在重新連線至雲端教室…' })
      retry = setTimeout(connect, failures * 1000)
    })
  }

  connect()
  return {
    close,
    requestedLanguages: () => new Set(wanted),
    setTranslation(update) { current = update; states() },
    setLanguageState(language, state) {
      if (state) extra.set(language, state)
      else extra.delete(language)
      states()
    },
    publishCaption(language, { type, text, end, id, original }) {
      if (!wanted.has(language)) return
      send(JSON.stringify({ type: 'text', language, caption: { type, text: text?.slice(0, 650), end, id, original } }))
    },
    publish(language, data) {
      if (!wanted.has(language) || data.length > 256000 || socket.bufferedAmount > 192000) return
      const pcm = Buffer.from(data, 'base64')
      if (pcm.length && !(pcm.length % 2)) send(Buffer.concat([Buffer.from([codes.indexOf(language)]), pcm]))
    },
  }
}

module.exports = { connectRoom }
