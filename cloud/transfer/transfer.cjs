const { randomBytes, scryptSync, createCipheriv, createDecipheriv } = require('node:crypto')
const { readFileSync } = require('node:fs')

const magic = Buffer.from('MICROOM1')
function derive(password, salt) {
  return scryptSync(password, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024 })
}

function teacher(json) {
  const { origin, key } = JSON.parse(json)
  if (typeof origin !== 'string' || !/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(origin) ||
      typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key)) throw new Error()
  return JSON.stringify({ origin, key })
}

function transfer({ mode, password, value }) {
  if (mode === 'Export') {
    const salt = randomBytes(16)
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', derive(password, salt), iv)
    const encrypted = Buffer.concat([cipher.update(teacher(value)), cipher.final()])
    return Buffer.concat([magic, salt, iv, cipher.getAuthTag(), encrypted]).toString('base64')
  }
  const data = Buffer.from(value, 'base64')
  if (mode !== 'Import' || !data.subarray(0, 8).equals(magic) || data.toString('base64') !== value) throw new Error()
  const key = derive(password, data.subarray(8, 24))
  const cipher = createDecipheriv('aes-256-gcm', key, data.subarray(24, 36))
  cipher.setAuthTag(data.subarray(36, 52))
  return teacher(Buffer.concat([cipher.update(data.subarray(52)), cipher.final()]).toString())
}

try {
  process.stdout.write(transfer(JSON.parse(readFileSync(0, 'utf8'))))
} catch {
  process.exitCode = 1
}
