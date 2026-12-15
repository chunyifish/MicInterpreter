const { execFileSync } = require('node:child_process')
const { existsSync, readFileSync, renameSync, rmSync, writeFileSync } = require('node:fs')
const path = require('node:path')

function normalizeOrigin(raw) {
  if (typeof raw !== 'string') return ''
  let text = raw.trim()
  if (!text || text.length > 256 || /\s/.test(text)) return ''
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(text)) text = 'https://' + text
  let parsed
  try { parsed = new URL(text) } catch { return '' }
  if (parsed.username || parsed.password) return ''
  const allowLocalHttp = process.env.MIC_INTERPRETER_CLOUD_ALLOW_HTTP === '1' &&
    parsed.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(parsed.hostname)
  if (parsed.protocol !== 'https:' && !allowLocalHttp) return ''
  if (!allowLocalHttp && (!parsed.hostname.includes('.') || parsed.hostname.startsWith('.') || parsed.hostname.endsWith('.'))) {
    return ''
  }
  return parsed.origin
}

function validateKey(raw) {
  if (typeof raw !== 'string') return ''
  const text = raw.trim()
  return /^[\x21-\x7e]{8,256}$/.test(text) ? text : ''
}

function storePath() {
  const { app } = require('electron')
  return path.join(app.getPath('userData'), 'cloud-room.dpapi')
}

function legacyPath() {
  if (process.platform !== 'win32' || !process.env.LOCALAPPDATA) return ''
  return path.join(process.env.LOCALAPPDATA, 'MicInterpreterCloud', 'teacher.dpapi')
}

function readLegacyTeacher() {
  const file = legacyPath()
  if (!file || !existsSync(file)) return null
  try {
    const shell = process.env.SystemRoot + '\\System32\\WindowsPowerShell\\v1.0'
    const command = [
      "$ErrorActionPreference = 'Stop'",
      '$encrypted = Get-Content -LiteralPath $env:MIC_LEGACY_DPAPI -Raw',
      '$secure = ConvertTo-SecureString ($encrypted.Trim())',
      "[Net.NetworkCredential]::new('', $secure).Password",
    ].join('\n')
    const output = execFileSync(shell + '\\powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
      windowsHide: true,
      timeout: 10_000,
      encoding: 'utf8',
      env: { ...process.env, PSModulePath: shell + '\\Modules', MIC_LEGACY_DPAPI: file },
    })
    const parsed = JSON.parse(output)
    const origin = normalizeOrigin(parsed?.origin)
    const key = validateKey(parsed?.key)
    return origin && key ? { origin, key, legacy: true } : null
  } catch {
    return null
  }
}

function readSavedCloud() {
  try {
    const { safeStorage } = require('electron')
    if (process.platform === 'win32' && safeStorage.isEncryptionAvailable()) {
      const file = storePath()
      if (existsSync(file)) {
        const parsed = JSON.parse(safeStorage.decryptString(readFileSync(file)))
        const origin = normalizeOrigin(parsed?.origin)
        const key = validateKey(parsed?.key)
        if (origin && key) return { origin, key, legacy: false }
      }
    }
  } catch { /* Fall back to legacy teacher.dpapi or manual entry. */ }
  return readLegacyTeacher()
}

function saveCloud({ origin, key }) {
  const cleanOrigin = normalizeOrigin(origin)
  const cleanKey = validateKey(key)
  if (!cleanOrigin || !cleanKey) return false
  const destination = storePath()
  const temporary = `${destination}.${process.pid}.tmp`
  try {
    const { safeStorage } = require('electron')
    if (process.platform !== 'win32' || !safeStorage.isEncryptionAvailable()) return false
    writeFileSync(temporary, safeStorage.encryptString(JSON.stringify({ origin: cleanOrigin, key: cleanKey })))
    renameSync(temporary, destination)
    return true
  } catch {
    try { rmSync(temporary, { force: true }) } catch { /* ignore */ }
    return false
  }
}

function forgetCloud() {
  let ok = true
  for (const file of [storePath(), legacyPath()].filter(Boolean)) {
    try { rmSync(file, { force: true }) } catch { ok = false }
  }
  return ok
}

module.exports = { normalizeOrigin, validateKey, readSavedCloud, saveCloud, forgetCloud }
