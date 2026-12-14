import { DurableObject } from 'cloudflare:workers'
import languages from '../app/languages.json'

const codes = Object.keys(languages)
const deny = (status = 403) => new Response(null, { status })

export default {
  async fetch(request, env) {
    const { pathname, origin } = new URL(request.url)
    if (request.method !== 'GET') return deny(405)
    if (['/', '/phone.js', '/phone.css', '/languages.json'].includes(pathname)) {
      return env.ASSETS.fetch(request)
    }
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return deny(404)
    if (pathname === '/host') {
      if (!env.HOST_KEY || request.headers.get('Authorization') !== 'Bearer ' + env.HOST_KEY) return deny()
    } else if (pathname !== '/listen' || request.headers.get('Origin') !== origin) return deny()
    return env.ROOM.getByName('personal').fetch(request)
  },
}

export class Classroom extends DurableObject {
  listeners = new Map()
  states = {}
  wanted = ''

  fetch(request) {
    const teacher = new URL(request.url).pathname === '/host'
    const room = request.headers.get('Sec-WebSocket-Protocol')
    if (!/^[a-zA-Z0-9_-]{32}$/.test(room || '')) return deny()
    if (!teacher && (!this.host || room !== this.room)) return deny()
    const [client, socket] = Object.values(new WebSocketPair())
    socket.binaryType = 'arraybuffer'
    socket.accept()
    if (teacher) {
      if (room !== this.room) this.end()
      clearTimeout(this.expiry)
      this.host?.close(1000, 'replaced')
      this.host = socket
      this.room = room
      this.wanted = ''
      socket.addEventListener('message', ({ data }) => {
        if (socket !== this.host) return
        if (typeof data !== 'string') {
          const bytes = new Uint8Array(data)
          if (bytes.length > 1 && bytes.length <= 192001 && bytes.length % 2 && codes[bytes[0]]) {
            this.broadcast(codes[bytes[0]], bytes.subarray(1))
          }
          return
        }
        if (data.length > 32000) return
        let message
        try { message = JSON.parse(data) } catch { return }
        if (message?.type === 'end') this.end()
        if (message?.type === 'states') {
          this.states = message.states || {}
          for (const [ws, info] of this.listeners) this.status(ws, info)
        }
        if (message?.type === 'text' && codes.includes(message.language)) {
          this.broadcast(message.language, JSON.stringify(message.caption))
        }
      })
      const disconnect = () => {
        if (socket !== this.host) return
        this.host = undefined
        this.states = Object.fromEntries(codes.map(code => [code, 'reconnecting']))
        for (const [ws, info] of this.listeners) this.status(ws, info)
        this.expiry = setTimeout(() => this.end(), 45000)
      }
      socket.addEventListener('close', disconnect)
      socket.addEventListener('error', disconnect)
      this.sync()
    } else {
      const info = { language: '', selection: 0 }
      this.listeners.set(socket, info)
      this.status(socket, info)
      socket.addEventListener('message', ({ data }) => {
        if (!this.listeners.has(socket) || typeof data !== 'string' || data.length > 1024) return
        let msg
        try { msg = JSON.parse(data) } catch { return }
        if (msg?.type !== 'choose-language' || !codes.includes(msg.language) ||
            !Number.isSafeInteger(msg.selection) || msg.selection <= info.selection) return
        info.language = msg.language
        info.selection = msg.selection
        this.status(socket, info)
        this.sync()
      })
      const remove = () => { if (this.listeners.delete(socket)) this.sync() }
      socket.addEventListener('close', remove)
      socket.addEventListener('error', remove)
    }
    return new Response(null, { status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': room } })
  }

  sync() {
    const wanted = JSON.stringify([...new Set([...this.listeners.values()].map(i => i.language).filter(Boolean))])
    if (this.host && wanted !== this.wanted) {
      this.host.send(wanted)
      this.wanted = wanted
    }
  }

  status(ws, info) {
    const { language, selection } = info
    const state = language ? this.states[language] || 'waiting' : 'choose-language'
    const payload = JSON.stringify({ type: 'state', state, language, label: languages[language], selection })
    if (info.last !== payload && ws.readyState === 1) ws.send(payload)
    info.last = payload
  }

  broadcast(language, data) {
    for (const [ws, info] of this.listeners) {
      if (info.language === language && ws.readyState === 1) ws.send(data)
    }
  }

  end() {
    clearTimeout(this.expiry)
    this.room = undefined
    this.states = {}
    const host = this.host
    this.host = undefined
    host?.close(1000, 'ended')
    for (const ws of this.listeners.keys()) ws.close(1000, 'ended')
    this.listeners.clear()
  }
}
