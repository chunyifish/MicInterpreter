import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const source = fileURLToPath(new URL('.', import.meta.url))
const target = source + '../outputs/Windows-x64-cloud/'
mkdirSync(target + 'transfer', { recursive: true })
cpSync(source + 'README.md', target + 'README.md')
cpSync(source + 'guide-images', target + 'guide-images', { recursive: true })
for (const guide of ['01_自己的電腦換機.html', '02_其他老師首次安裝.html']) {
  cpSync(source + guide, target + guide)
}
// Only public deployment inputs. Never copy Wrangler state or teacher settings.
const setup = target + 'cloud-setup/'
cpSync(source + 'public/languages.json', setup + 'app/languages.json')
for (const file of ['worker.js', 'wrangler.jsonc', 'package.json', 'package-lock.json',
  'public/_headers', 'public/index.html', 'public/phone.js', 'public/phone.css', 'public/languages.json']) {
  cpSync(source + file, setup + 'cloud/' + file)
}
cpSync(source + 'transfer/transfer.cjs', target + 'transfer/transfer.cjs')
// Windows PowerShell 5.1 requires a BOM for Traditional Chinese source.
writeFileSync(target + 'transfer/transfer.ps1', '\uFEFF' + readFileSync(source + 'transfer/transfer.ps1', 'utf8').replace(/^\uFEFF/, ''))
for (const [name, action] of [['匯出', 'Export'], ['匯入', 'Import']]) {
  const lines = [
    '@echo off',
    'setlocal',
    'set "PSModulePath=%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\Modules"',
    '"%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -STA -ExecutionPolicy Bypass -File "%~dp0transfer\\transfer.ps1" -Mode ' + action,
    'set "result=%errorlevel%"',
    'pause',
    'exit /b %result%',
  ]
  writeFileSync(target + name + '教師憑證.bat', lines.join('\r\n') + '\r\n', 'ascii')
}
