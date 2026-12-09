const { spawn } = require('node:child_process')
const { randomBytes } = require('node:crypto')
const dns = require('node:dns')
const { readFileSync } = require('node:fs')
const { createServer } = require('node:http')
const https = require('node:https')
const path = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { WebSocketServer } = require('ws')
const languages = require('./languages.json')

const CLOUDFLARE_NS_HOSTS = ['kevin.ns.cloudflare.com', 'dana.ns.cloudflare.com']
const CLOUDFLARE_NS_FALLBACK = ['173.245.59.191', '173.245.58.110']

async function getCloudflareAuthNsIps() {
  const settled = await Promise.all(
    CLOUDFLARE_NS_HOSTS.map((host) =>
      dns.promises.lookup(host, { family: 4 }).then((res) => res?.address || '').catch(() => ''),
    ),
  )
  const ips = [...new Set(settled.filter(Boolean))]
  return ips.length ? ips : CLOUDFLARE_NS_FALLBACK
}

async function querySingleAuthoritativeDns(hostname, authNsIp, timeoutMs = 1500) {
  try {
    const resolver = new dns.promises.Resolver()
    resolver.setServers([authNsIp])
    return await Promise.race([
      resolver.resolve4(hostname)
        .then((ips) => (ips.length ? { state: 'ready', ip: ips[0] } : { state: 'not_yet' }))
        .catch((error) => (
          error?.code === 'ENOTFOUND' || error?.code === 'ENODATA'
            ? { state: 'not_yet' }
            : { state: 'blocked' }
        )),
      delay(timeoutMs).then(() => ({ state: 'blocked' })),
    ])
  } catch {
    return { state: 'blocked' }
  }
}

async function queryAuthoritativeDns(hostname, authNsIps, timeoutMs = 1500) {
  const results = await Promise.all(
    authNsIps.map((ip) => querySingleAuthoritativeDns(hostname, ip, timeoutMs)),
  )
  const ready = results.find((item) => item.state === 'ready')
  if (ready) return ready
  if (results.some((item) => item.state === 'not_yet')) return { state: 'not_yet' }
  return { state: 'blocked' }
}

function probeHttpsWithIp(origin, overrideIp, timeoutMs = 3000) {
  return new Promise((resolve) => {
    try {
      const options = {
        timeout: timeoutMs,
        lookup: (_hostname, opts, cb) => {
          if (typeof opts === 'function') opts(null, overrideIp, 4)
          else if (opts?.all) cb(null, [{ address: overrideIp, family: 4 }])
          else cb(null, overrideIp, 4)
        },
      }
      const req = https.get(origin, options, (res) => {
        res.resume()
        resolve(res.statusCode === 200 && res.headers['referrer-policy'] === 'no-referrer')
      })
      req.on('timeout', () => { req.destroy(); resolve(false) })
      req.on('error', () => resolve(false))
    } catch {
      resolve(false)
    }
  })
}

async function probeWithFetch(origin, timeoutMs = 3000) {
  try {
    const response = await fetch(origin, { signal: AbortSignal.timeout(timeoutMs) })
    void response.body?.cancel().catch(() => {})
    return response.ok && response.headers.get('referrer-policy') === 'no-referrer'
  } catch {
    return false
  }
}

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
  let ready = false
  let stopped = false
  let retryTimer
  let phaseTimer
  let attempts = 0
  const skipAuthDns = process.env.MIC_INTERPRETER_SKIP_AUTH_DNS === '1'
  const timeout = setTimeout(() => fail('建立連結逾時，請檢查網路後重試。'), 60_000)

  function clearPhaseTimer() {
    clearTimeout(phaseTimer)
    phaseTimer = undefined
  }

  function cleanupTransports() {
    clearTimeout(retryTimer)
    clearPhaseTimer()
    try { tunnel?.kill() } catch { /* ignore */ }
    tunnel = undefined
  }

  function close() {
    if (stopped) return
    stopped = true
    clearTimeout(timeout)
    cleanupTransports()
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

  function markReady(origin) {
    if (stopped || ready) return
    ready = true
    publicOrigin = origin
    clearTimeout(timeout)
    clearPhaseTimer()
    notify({ state: 'ready', url: `${origin}/#${secret}` })
  }

  async function waitForDirectPage(origin, maxWaitMs = 15_000) {
    const deadline = Date.now() + maxWaitMs
    while (!stopped && !ready && Date.now() < deadline) {
      if (await probeWithFetch(origin, 2500)) {
        if (!stopped && !ready) markReady(origin)
        return true
      }
      if (!stopped && !ready) await delay(500)
    }
    return false
  }

  async function waitForCloudflarePage(origin, proc) {
    if (skipAuthDns) {
      return waitForDirectPage(origin, 15_000)
    }
    let hostname = ''
    try { hostname = new URL(origin).hostname } catch { return false }

    // Poll Cloudflare authoritative NS directly to avoid poisoning local OS/router DNS negative cache.
    const authNsIps = await getCloudflareAuthNsIps()
    const deadline = Date.now() + 22_000
    let resolvedIp
    let udpBlocked = 0
    let udpFallback = false

    while (!stopped && !ready && tunnel === proc && Date.now() < deadline) {
      const check = await queryAuthoritativeDns(hostname, authNsIps, 1500)
      if (stopped || ready || tunnel !== proc) return false
      if (check.state === 'ready') {
        resolvedIp = check.ip
        break
      }
      if (check.state === 'blocked') {
        udpBlocked += 1
        if (udpBlocked >= 2) {
          udpFallback = true
          break
        }
      } else {
        udpBlocked = 0
      }
      await delay(500)
    }

    if (stopped || ready || tunnel !== proc) return false

    if (udpFallback) {
      await delay(10_000)
      if (stopped || ready || tunnel !== proc) return false
      return waitForDirectPage(origin, 15_000)
    }

    if (!resolvedIp) return false

    for (let index = 0; index < 8; index += 1) {
      if (stopped || ready || tunnel !== proc) return false
      if (await probeHttpsWithIp(origin, resolvedIp, 2500)) {
        await delay(300)
        if (!stopped && !ready && tunnel === proc) markReady(origin)
        return true
      }
      await delay(700)
    }
    return false
  }

  function sendState(listener) {
    const language = listener.language || ''
    let state = 'choose-language'
    if (language) {
      state = language === currentState.language || ['waiting', 'error'].includes(currentState.state)
        ? currentState.state : languageStates.get(language) || 'connecting'
    }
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
            !Object.hasOwn(languages, request.language) ||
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

  function openLocalhostRun(primaryReason) {
    if (stopped || ready) return
    cleanupTransports()
    publicOrigin = undefined
    notify({ state: 'opening', message: `${primaryReason}，正在切換備援通道…` })

    const port = server.address().port
    const sshCmd = process.platform === 'win32' ? 'ssh.exe' : 'ssh'
    const nullDevice = process.platform === 'win32' ? 'NUL' : '/dev/null'
    const proc = spawn(sshCmd, [
      '-T',
      '-o', 'StrictHostKeyChecking=no',
      '-o', `UserKnownHostsFile=${nullDevice}`,
      '-o', 'PubkeyAuthentication=no',
      '-o', 'BatchMode=yes',
      '-o', 'ServerAliveInterval=15',
      '-o', 'ServerAliveCountMax=3',
      '-o', 'ConnectTimeout=8',
      '-R', `80:127.0.0.1:${port}`,
      'nokey@localhost.run',
      '--',
      '--output', 'json',
    ], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    tunnel = proc
    let fallbackHandled = false
    let urlFound = false
    let lineBuffer = ''
    let rawTail = ''

    const failFallback = (detail) => {
      if (fallbackHandled || stopped || tunnel !== proc) return
      fallbackHandled = true
      clearPhaseTimer()
      try { proc.kill() } catch { /* ignore */ }
      if (tunnel === proc) tunnel = undefined
      if (ready) {
        fail('備援連線已中斷。請重新開啟手機口譯。')
      } else {
        fail(`無法建立手機口譯連結（${primaryReason}；備援通道：${detail}），請檢查網路後重試。`)
      }
    }

    const onUrl = (origin) => {
      if (urlFound || stopped || tunnel !== proc) return
      urlFound = true
      clearPhaseTimer()
      publicOrigin = origin
      notify({ state: 'opening', message: '已取得備援網址，正在確認外部連線…' })
      void waitForDirectPage(origin, 15_000).then((ok) => {
        if (!ok && !stopped && !ready && tunnel === proc) {
          failFallback('外部連線確認逾時')
        }
      })
    }

    phaseTimer = setTimeout(() => {
      if (!urlFound) failFallback('建立逾時')
    }, 15_000)

    const parseChunk = (chunk) => {
      if (stopped || tunnel !== proc || urlFound) return
      const text = chunk.toString('utf8')
      rawTail = (rawTail + text).slice(-8192)
      lineBuffer += text
      const lines = lineBuffer.split(/\r?\n/)
      lineBuffer = lines.pop() || ''
      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed.startsWith('{')) continue
        try {
          const event = JSON.parse(trimmed)
          const address = event?.data?.address || event?.address
          if (typeof address === 'string' && /^[a-z0-9.-]+\.lhr\.life$/i.test(address)) {
            onUrl(`https://${address}`)
            return
          }
        } catch { /* Non-JSON output; fall back to regex below. */ }
      }
      const match = rawTail.match(/https:\/\/[a-z0-9.-]+\.lhr\.life(?=["\s\r\n]|$)/i)
      if (match) onUrl(match[0])
    }

    proc.stdout.on('data', parseChunk)
    proc.stderr.on('data', parseChunk)
    proc.on('error', () => failFallback('無法啟動系統 SSH'))
    proc.on('close', () => {
      if (tunnel === proc && !stopped) failFallback('連線中斷')
    })
  }

  function openTunnel() {
    if (stopped || ready) return
    attempts += 1
    let logTail = ''
    let candidateUrl = ''
    let tunnelRegistered = skipAuthDns
    let probeStarted = false
    let handledFailure = false
    const local = `http://127.0.0.1:${server.address().port}`
    const proc = spawn(binary, ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', local], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    tunnel = proc

    const handleCloudflareFailure = (reason, canRetry) => {
      if (handledFailure || stopped || ready || tunnel !== proc) return
      handledFailure = true
      clearPhaseTimer()
      try { proc.kill() } catch { /* ignore */ }
      if (tunnel === proc) tunnel = undefined
      if (canRetry && attempts < 2) {
        retryTimer = setTimeout(openTunnel, 1500)
        return
      }
      openLocalhostRun(reason)
    }

    const startProbe = () => {
      if (probeStarted || !candidateUrl || !tunnelRegistered || stopped || ready || tunnel !== proc) return
      probeStarted = true
      clearPhaseTimer()
      publicOrigin = candidateUrl
      notify({ state: 'opening', message: '已取得臨時網址，正在確認外部連線…' })
      void waitForCloudflarePage(candidateUrl, proc).then((ok) => {
        if (!ok && !stopped && !ready && tunnel === proc) {
          handleCloudflareFailure('Cloudflare DNS 生效較慢', false)
        }
      })
    }

    phaseTimer = setTimeout(() => {
      if (stopped || ready || tunnel !== proc || probeStarted) return
      if (candidateUrl) {
        tunnelRegistered = true
        startProbe()
      } else {
        handleCloudflareFailure('Cloudflare 建立逾時', false)
      }
    }, 15_000)

    const readOutput = (chunk) => {
      if (stopped || tunnel !== proc) return
      const text = chunk.toString()
      logTail = (logTail + text).slice(-8192)
      if (!candidateUrl) {
        const url = logTail.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com(?=\s)/)?.[0]
        if (url) candidateUrl = url
      }
      if (/Registered tunnel connection/i.test(text)) {
        tunnelRegistered = true
      }
      if (candidateUrl && tunnelRegistered) startProbe()
    }
    proc.stdout.on('data', readOutput)
    proc.stderr.on('data', readOutput)
    proc.on('error', () => handleCloudflareFailure('無法執行 Cloudflare 連線程式', false))
    proc.on('close', (code) => {
      if (stopped || tunnel !== proc) return
      if (process.env.MIC_INTERPRETER_TEST_PHONE) {
        const errors = logTail.split(/\r?\n/).filter((line) => /\bERR\b|failed|error/i.test(line))
        console.error('Cloudflare exit', code, errors.slice(-4).join('\n').replace(/https:\/\/[^\s]+/g, '<url>'))
      }
      if (ready) {
        fail('Cloudflare 連線已結束。請重新開啟手機口譯。')
        return
      }
      const isRateLimit = /429|rate|limit|Tunnelstore|provisioning failed with status (?:429|5\d\d)\b/i.test(logTail)
      handleCloudflareFailure(isRateLimit ? 'Cloudflare 暫時限流 (429)' : 'Cloudflare 連線失敗', isRateLimit)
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
      if (listener.language === language) send(listener, data)
    }
  }

  return {
    requestedLanguages() {
      return new Set([...listeners.clients].filter((listener) => listener.readyState === 1)
        .map((listener) => listener.language).filter(Boolean))
    },
    setTranslation(update) {
      currentState = update
      for (const listener of listeners.clients) sendState(listener)
    },
    setLanguageState(language, state) {
      if (state) languageStates.set(language, state)
      else languageStates.delete(language)
      for (const listener of listeners.clients) {
        if (listener.language === language) sendState(listener)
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
