import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { createRequire } from 'node:module'
import { extractAll } from '@electron/asar'
import { mkdtempSync } from 'node:fs'
import { resolve } from 'node:path'
import WebSocket from 'ws'

const folder = mkdtempSync('dist/qa-')
extractAll('../outputs/Windows-x64-cloud/resources/app.asar', folder)
const { connectRoom } = createRequire(import.meta.url)(resolve(folder, 'app/relay.cjs'))
const { normalizeOrigin, validateKey } = createRequire(import.meta.url)(resolve(folder, 'app/cloud-store.cjs'))
const remote = process.argv.includes('--remote')

test('cloud credential validation', () => {
  assert.equal(normalizeOrigin('https://my-room.user.workers.dev/'), 'https://my-room.user.workers.dev')
  assert.equal(normalizeOrigin('my-room.user.workers.dev/#secret'), 'https://my-room.user.workers.dev')
  assert.equal(normalizeOrigin('https://class.example.edu.tw/path'), 'https://class.example.edu.tw')
  assert.equal(normalizeOrigin('http://insecure.workers.dev'), '')
  assert.equal(normalizeOrigin('https://user:pass@my-room.workers.dev'), '')
  assert.equal(normalizeOrigin('not a url'), '')
  assert.equal(validateKey('MyClass-2026!'), 'MyClass-2026!')
  assert.equal(validateKey('a'.repeat(64)), 'a'.repeat(64))
  assert.equal(validateKey('short'), '')
  assert.equal(validateKey('has space 1234'), '')
  assert.equal(validateKey('中文密碼123456'), '')
})
async function until(check) {
  for (let i = 0; i < 160; i++) {
    if (check()) return
    await delay(50)
  }
  assert.fail('timeout: ' + check)
}

test('cloud classroom', { timeout: 60000 }, async t => {
  let key = randomBytes(32).toString('hex')
  let origin
  if (remote) {
    const config = JSON.parse(await Array.fromAsync(process.stdin).then(chunks => chunks.join('')))
    origin = config.origin
    key = config.key
  } else {
    process.env.WRANGLER_LOG_PATH = resolve('.wrangler/logs')
    process.env.WRANGLER_SEND_METRICS = 'false'
    const { unstable_dev } = await import('wrangler')
    const server = await unstable_dev('worker.js', { local: true, logLevel: 'error', vars: { HOST_KEY: key }, experimental: { disableExperimentalWarning: true, disableDevRegistry: true } })
    t.after(() => server.stop())
    origin = 'http://127.0.0.1:' + server.port
  }
  const base = origin.replace(/^http/, 'ws')
  const page = await fetch(origin)
  assert.match(await page.text(), /課堂口譯/)
  assert.equal(page.headers.get('referrer-policy'), 'no-referrer')
  assert.match(await (await fetch(origin + '/phone.js')).text(), /listen`, secret/)
  const fake = randomBytes(24).toString('base64url')
  async function rejected(path, token, from = origin) {
    const ws = new WebSocket(base + path, token, { origin: from })
    const [error] = await once(ws, 'error')
    assert.match(error.message, /403/)
  }
  await rejected('/host', fake)
  const statuses = []
  let teacherSocket
  const TeacherSocket = createRequire(import.meta.url)(resolve(folder, 'node_modules/ws'))
  const send = TeacherSocket.prototype.send
  t.mock.method(TeacherSocket.prototype, 'send', function (...args) {
    if (this.url.endsWith('/host')) teacherSocket = this
    return send.apply(this, args)
  })
  const host = connectRoom({ origin, key }, s => statuses.push(s), () => {})
  t.after(() => host.close())
  await until(() => statuses.some(s => s.state === 'ready'))
  const room = new URL(statuses[0].url).hash.slice(1)
  await rejected('/listen', fake)
  await rejected('/listen', room, 'https://wrong.invalid')
  async function student() {
    const ws = new WebSocket(base + '/listen', room, { origin })
    t.after(() => ws.terminate())
    ws.data = []
    ws.on('message', (data, binary) => ws.data.push(binary ? data : JSON.parse(data)))
    ws.choose = (language, selection = 1) => ws.send(JSON.stringify({ type: 'choose-language', language, selection }))
    await until(() => ws.data[0]?.state === 'choose-language')
    return ws
  }
  const [a,b,c] = await Promise.all([student(),student(),student()])
  a.choose('en')
  b.choose('ja')
  c.choose('xx')
  await until(() => host.requestedLanguages().size === 2)
  await until(() => a.data.at(-1).state === 'waiting')
  host.setTranslation({ language: 'en', state: 'live' })
  host.setLanguageState('ja', 'ready')
  const pcm = Buffer.alloc(4800, 16)
  host.publishCaption('en', { type: 'caption', text: 'simulated' })
  host.publish('en', pcm.toString('base64'))
  host.publishCaption('ja', { type: 'caption', text: 'mock' })
  await until(() => Buffer.isBuffer(a.data.at(-1)) && b.data.at(-1).text === 'mock')
  assert.deepEqual(a.data.at(-1), pcm)
  assert.equal(a.data.at(-2).text, 'simulated')
  assert.equal(b.data.some(x => x.text === 'simulated' || Buffer.isBuffer(x)), false)
  assert.equal(c.data.length, 1)
  b.choose('en', 2)
  b.choose('ja', 1)
  await until(() => host.requestedLanguages().size === 1 && b.data.at(-1).language === 'en')
  a.close()
  b.close()
  await until(() => !host.requestedLanguages().size)
  const d = await student()
  d.choose('vi')
  await until(() => host.requestedLanguages().has('vi'))
  const previous = teacherSocket
  previous.terminate()
  await until(() => teacherSocket !== previous && host.requestedLanguages().has('vi'))
  assert.ok(statuses.at(-1).url === statuses[0].url)
  host.publishCaption('vi', { type: 'caption', text: 'resumed' })
  await until(() => d.data.at(-1).text === 'resumed')
  if (!remote) {
    const group = [d]
    for (let i = 0; i < 9; i++) {
      const batch = await Promise.all(Array.from({ length: 11 }, student))
      batch.forEach(ws => ws.choose('vi'))
      group.push(...batch)
    }
    await until(() => group.every(ws => ws.data.some(msg => msg.type === 'state' && msg.language === 'vi')))
    host.publish('vi', pcm.toString('base64'))
    await until(() => group.every(ws => Buffer.isBuffer(ws.data.at(-1))))
    for (const ws of group) assert.deepEqual(ws.data.at(-1), pcm)
    console.log('100 local listeners received identical PCM')
  }
  host.close()
  await until(() => d.readyState === 3)
  await rejected('/listen', room)
})
