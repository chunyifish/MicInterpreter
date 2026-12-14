const { execFile } = require('node:child_process')
const { connectRoom } = require('./relay.cjs')

function startPhoneBroadcast(notify, changed) {
  let relay, current, closed = false
  const command = `
    $ErrorActionPreference = 'Stop'
    $encrypted = Get-Content -LiteralPath "$env:LOCALAPPDATA\\MicInterpreterCloud\\teacher.dpapi" -Raw
    $secure = ConvertTo-SecureString ($encrypted.Trim())
    [Net.NetworkCredential]::new('', $secure).Password
  `
  const shell = process.env.SystemRoot + '\\System32\\WindowsPowerShell\\v1.0'
  execFile(shell + '\\powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command],
    { windowsHide: true, timeout: 10000, env: { ...process.env, PSModulePath: shell + '\\Modules' } }, (error, output) => {
      if (closed) return
      try {
        if (error) throw error
        const config = JSON.parse(output)
        if (!/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(config.origin) ||
            !/^[a-f0-9]{64}$/.test(config.key)) throw new Error()
        relay = connectRoom(config, notify, changed)
        relay.setTranslation(current)
      } catch {
        notify({ state: 'error', message: '尚未設定雲端教室。請先依雲端版說明完成部署與教師端設定。' })
      }
    })
  return {
    close() { closed = true; relay?.close() },
    requestedLanguages: () => relay?.requestedLanguages() || new Set(),
    setTranslation(update) { current = update; relay?.setTranslation(update) },
    setLanguageState(...args) { relay?.setLanguageState(...args) },
    publishCaption(...args) { relay?.publishCaption(...args) },
    publish(...args) { relay?.publish(...args) },
  }
}
module.exports = { startPhoneBroadcast }
