const { spawn } = require('node:child_process')
const { randomBytes } = require('node:crypto')
const { readFileSync } = require('node:fs')
const { createServer } = require('node:http')
const path = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { WebSocketServer } = require('ws')
const languages = require('./languages.json')

function startPhoneBroadcast(binary, notify, onSelectionChange) {
  const secret = randomBytes(24).toString('base64url')
  const routes = new Map([
    ['/', ['phone.html', 'text/html; charset=utf-8']],
    ['/phone.css', ['phone.css', 'text/css; charset=utf-8']],
    ['/phone.js', ['phone.js', 'text/javascript; charset=utf-8']],
    ['/languages.json', ['languages.json', 'application/json; charset=utf-8']],
  ])
  const listeners = new WebSocketServer({ noServer: true, maxPayload: 1024 })
  let currentState = { state: 'waiting', language: '' }
  const languageStates = new Map()
  const server = createServer((request, response) => {
    const resource = request.method === 'GET' && routes.get(request.url)
    if (!resource) {
      response.writeHead(404).end()
      return
    }
    const [filename, contentType] = resource
    response.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'self'; connect-src 'self' wss:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
    })
    response.end(readFileSync(path.join(__dirname, filename)))
  })

  let tunnel
  let publicOrigin
  let stopped = false
  let retryTimer
  let attempts = 0
  const timeout = setTimeout(() => fail('建立連結逾時，請檢查網路後重試。'), 35_000)

  function close() {
    if (stopped) return
    stopped = true
    clearTimeout(timeout)
    clearTimeout(retryTimer)
    tunnel?.kill()
    for (const listener of listeners.clients) listener.terminate()
    listeners.close()
    server.close()
    server.closeAllConnections()
  }

  function fail(message) {
    if (stopped) return
    close()
    notify({ state: 'error', message })
  }

  async function waitForPublicPage() {
    while (!stopped) {
      try {
        const response = await fetch(publicOrigin, { signal: AbortSignal.timeout(2500) })
        void response.body?.cancel().catch(() => {})
        if (response.ok && response.headers.get('referrer-policy') === 'no-referrer') {
          if (stopped) return
          clearTimeout(timeout)
          notify({ state: 'ready', url: `${publicOrigin}/#${secret}` })
          return
        }
      } catch { /* The temporary hostname may take a few seconds to become reachable. */ }
      if (!stopped) await delay(500)
    }
  }

  function listenerLanguage(listener) {
    return listener.language || currentState.language
  }

  function sendState(listener) {
    const language = listenerLanguage(listener)
    const state = language === currentState.language || ['waiting', 'error'].includes(currentState.state)
      ? currentState.state : languageStates.get(language) || 'connecting'
    const payload = JSON.stringify({
      type: 'state', state, language, label: languages[language], selection: listener.selection ?? 0,
    })
    if (payload === listener.lastState) return
    listener.lastState = payload
    send(listener, payload)
  }

  server.on('upgrade', (request, socket, head) => {
    if (!publicOrigin || request.headers.origin !== publicOrigin || request.url !== `/listen/${secret}`) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      return
    }
    listeners.handleUpgrade(request, socket, head, (listener) => {
      listener.on('error', () => listener.terminate())
      listener.on('message', (data, binary) => {
        let request
        try { request = !binary && JSON.parse(data.toString()) } catch { /* Reject malformed requests. */ }
        if (request?.type !== 'choose-language' || typeof request.language !== 'string' ||
            (request.language && !Object.hasOwn(languages, request.language)) ||
            !Number.isSafeInteger(request.selection) || request.selection <= (listener.selection ?? 0)) {
          listener.close(1008)
          return
        }
        listener.language = request.language
        listener.selection = request.selection
        sendState(listener)
        onSelectionChange()
      })
      listener.on('close', () => { if (!stopped) onSelectionChange() })
      sendState(listener)
    })
  })

  function openTunnel() {
    if (stopped) return
    attempts += 1
    let logTail = ''
    const local = `http://127.0.0.1:${server.address().port}`
    tunnel = spawn(binary, ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', local], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const readOutput = (chunk) => {
      if (stopped) return
      logTail = (logTail + chunk.toString()).slice(-8192)
      if (publicOrigin) return
      const url = logTail.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com(?=\s)/)?.[0]
      if (!url) return
      publicOrigin = url
      notify({ state: 'opening', message: '已取得臨時網址，正在確認外部連線…' })
      void waitForPublicPage()
    }
    tunnel.stdout.on('data', readOutput)
    tunnel.stderr.on('data', readOutput)
    tunnel.on('error', () => fail('無法執行 Cloudflare 連線程式。請確認免安裝資料夾完整。'))
    tunnel.on('close', (code) => {
      if (stopped) return
      if (process.env.MIC_INTERPRETER_TEST_PHONE) {
        const errors = logTail.split(/\r?\n/).filter((line) => /\bERR\b|failed|error/i.test(line))
        console.error('Cloudflare exit', code, errors.slice(-4).join('\n').replace(/https:\/\/[^\s]+/g, '<url>'))
      }
      if (!publicOrigin && /provisioning failed with status (?:429|5\d\d)\b/i.test(logTail)) {
        if (attempts < 3) {
          retryTimer = setTimeout(openTunnel, attempts * 2500)
        } else {
          fail('Cloudflare 暫時無法建立收聽連結，請稍後再試。')
        }
        return
      }
      fail('Cloudflare 連線已結束。請重新開啟手機口譯。')
    })
  }

  server.on('error', () => fail('無法啟動手機收聽服務。'))
  server.listen(0, '127.0.0.1', openTunnel)

  function send(listener, data) {
    if (listener.readyState !== 1) return
    if (listener.bufferedAmount > 96_000) {
      listener.terminate()
      return
    }
    listener.send(data)
  }

  function broadcast(language, data) {
    for (const listener of listeners.clients) {
      if (listenerLanguage(listener) === language) send(listener, data)
    }
  }

  return {
    requestedLanguages() {
      return new Set([...listeners.clients].filter((listener) => listener.readyState === 1)
        .map(listenerLanguage).filter(Boolean))
    },
    setTranslation(update) {
      currentState = update
      for (const listener of listeners.clients) sendState(listener)
    },
    setLanguageState(language, state) {
      if (state) languageStates.set(language, state)
      else languageStates.delete(language)
      for (const listener of listeners.clients) {
        if (listenerLanguage(listener) === language) sendState(listener)
      }
    },
    publishCaption(language, { type, text, end, id, original }) {
      if (listeners.clients.size) broadcast(language, JSON.stringify({ type, text: text?.slice(0, 650), end, id, original }))
    },
    publish(language, data) {
      if (!listeners.clients.size || data.length > 256_000) return
      const pcm = Buffer.from(data, 'base64')
      if (!pcm.length || pcm.length % 2) return
      broadcast(language, pcm)
    },
    close,
  }
}

module.exports = { startPhoneBroadcast }
