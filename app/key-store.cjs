const { app, safeStorage } = require('electron')
const { readFileSync, renameSync, rmSync, writeFileSync } = require('node:fs')
const path = require('node:path')

function keyPath() {
  return path.join(app.getPath('userData'), 'gemini-key.dpapi')
}

function readKey() {
  try {
    if (process.platform === 'win32' && safeStorage.isEncryptionAvailable()) {
      return safeStorage.decryptString(readFileSync(keyPath()))
    }
  } catch { /* An unavailable or unreadable key can be replaced by entering a new one. */ }
  return ''
}

function saveKey(key) {
  const destination = keyPath()
  const temporary = `${destination}.${process.pid}.tmp`
  try {
    if (process.platform !== 'win32' || !safeStorage.isEncryptionAvailable()) return false
    writeFileSync(temporary, safeStorage.encryptString(key))
    renameSync(temporary, destination)
    return true
  } catch {
    try { rmSync(temporary, { force: true }) } catch { /* The temporary file is encrypted. */ }
    return false
  }
}

function forgetKey() {
  try {
    rmSync(keyPath(), { force: true })
    return true
  } catch {
    return false
  }
}

module.exports = { readKey, saveKey, forgetKey }
