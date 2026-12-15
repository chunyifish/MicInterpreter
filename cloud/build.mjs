import { createPackage } from '@electron/asar'
import { cpSync, readFileSync, writeFileSync, mkdirSync, renameSync, existsSync, mkdtempSync, appendFileSync } from 'node:fs'
import { stageProductionDependencies, assertCleanTree } from '../scripts/pack-win.cjs'
import { fileURLToPath } from 'node:url'
process.chdir(fileURLToPath(new URL('.', import.meta.url)))

mkdirSync('dist', { recursive: true })
const stage = mkdtempSync('dist/build-')
cpSync('../app', stage + '/app', { recursive: true })
function edit(file, pattern, replacement) {
  const original = readFileSync(file, 'utf8')
  const updated = original.replace(pattern, replacement)
  if (updated === original) throw new Error(file + ' missing pattern')
  writeFileSync(file, updated)
}
const app = stage + '/app/'
const { version, main, dependencies } = JSON.parse(readFileSync('../package.json'))
const pkg = { version, main, dependencies, private: true }
stageProductionDependencies(pkg, stage)
pkg.name = 'mic-interpreter-cloud'
pkg.productName = '麥克風即時翻譯雲端版'
writeFileSync(stage + '/package.json', JSON.stringify(pkg))

edit(app + 'index.html', /麥克風即時翻譯/g, '麥克風即時翻譯 · 雲端版')
edit(
  app + 'index.html',
  '<script defer src="renderer.js"></script>',
  '<script defer src="renderer.js"></script>\n  <script defer src="cloud-ui.js"></script>',
)
edit(
  app + 'index.html',
  '手機字幕與口譯</h2>',
  `雲端手機口譯</h2>
      <div id="cloud-config" class="cloud-config">
        <label class="field">教室網址
          <input id="cloud-origin" type="text" autocomplete="off" spellcheck="false" placeholder="https://你的教室.workers.dev">
        </label>
        <div class="field">
          <div class="key-heading">
            <label for="cloud-key">教師密碼</label>
            <label class="check"><input id="cloud-remember" type="checkbox" disabled> 記住教室設定</label>
          </div>
          <input id="cloud-key" type="password" autocomplete="off" spellcheck="false" placeholder="輸入教師密碼或金鑰">
          <span id="cloud-status" role="status"></span>
        </div>
      </div>`,
)
appendFileSync(
  app + 'style.css',
  `\n.cloud-config { display: grid; gap: 8px; width: 100%; text-align: left; }
#cloud-status { color: var(--muted); font-size: 12px; font-weight: 400; }
#cloud-status:empty { display: none; }\n`,
)
edit(
  app + 'preload.cjs',
  "togglePhone: () => ipcRenderer.send('phone:toggle'),",
  `togglePhone: (input) => ipcRenderer.send('phone:toggle', input),
  getCloudConfig: () => ipcRenderer.invoke('cloud:config'),
  forgetCloudConfig: () => ipcRenderer.invoke('cloud:forget'),
  onCloudSaved: (callback) => ipcRenderer.on('cloud:stored', (_event, update) => callback(update)),`,
)
edit(
  app + 'renderer.js',
  'window.interpreter.togglePhone()',
  'window.interpreter.togglePhone(window.cloudConfigInput?.())',
)
edit(
  app + 'main.cjs',
  "const { readKey, saveKey, forgetKey } = require('./key-store.cjs')",
  "const { readKey, saveKey, forgetKey } = require('./key-store.cjs')\nconst { normalizeOrigin, validateKey, readSavedCloud, saveCloud, forgetCloud } = require('./cloud-store.cjs')",
)
edit(
  app + 'main.cjs',
  "ipcMain.handle('key:forget', (event) => Boolean(owns(event) && forgetKey()))",
  `ipcMain.handle('key:forget', (event) => Boolean(owns(event) && forgetKey()))
  ipcMain.handle('cloud:config', (event) => {
    if (!owns(event)) return { saved: false, origin: '' }
    const saved = readSavedCloud()
    return { saved: Boolean(saved), origin: saved?.origin || '' }
  })
  ipcMain.handle('cloud:forget', (event) => Boolean(owns(event) && forgetCloud()))`,
)
edit(
  app + 'main.cjs',
  /  ipcMain\.on\('phone:toggle', \(event\) => \{[\s\S]*?  \}\)/,
  `  ipcMain.on('phone:toggle', (event, input) => {
    if (!owns(event)) return
    if (phone) {
      stopPhone()
      return
    }
    const saved = readSavedCloud()
    const rawOrigin = typeof input?.origin === 'string' ? input.origin.trim() : ''
    const rawKey = typeof input?.key === 'string' ? input.key.trim() : ''
    const origin = rawOrigin ? normalizeOrigin(rawOrigin) : (saved?.origin || '')
    const key = rawKey ? validateKey(rawKey) : (saved?.key || '')
    if (!origin) {
      phoneStatus({ state: 'error', message: '請輸入有效的 HTTPS 教室網址（例如 https://你的教室.workers.dev）。' })
      return
    }
    if (!key) {
      phoneStatus({ state: 'error', message: '請輸入教師密碼（8 字元以上英數或符號，不可含空白）。' })
      return
    }
    let shouldSave = input?.remember === true && (Boolean(rawKey) || origin !== saved?.origin || saved?.legacy === true)
    phoneStatus({ state: 'opening', message: '正在連線至雲端教室…' })
    phone = startPhoneBroadcast({ origin, key }, (update) => {
      if (update.state === 'ready' && shouldSave) {
        shouldSave = false
        view?.webContents.send('cloud:stored', { saved: saveCloud({ origin, key }), origin })
      }
      if (update.state === 'error') {
        stopPhone()
      }
      phoneStatus(update)
    }, syncPhoneStreams)
    phone.setTranslation(phoneTranslation)
  })`,
)

for (const file of ['cloud-store.cjs', 'cloud-ui.js', 'phone.cjs', 'relay.cjs']) cpSync(file, app + file)
edit(app + 'phone.js', '/listen/${secret}`)', '/listen`, secret)')
mkdirSync('public', { recursive: true })
for (const file of ['phone.js', 'phone.css', 'languages.json', 'phone.html']) {
  cpSync(app + file, 'public/' + (file === 'phone.html' ? 'index.html' : file))
}
cpSync('public-headers.txt', 'public/_headers')
const target = '../outputs/Windows-x64-cloud'
if (!existsSync(target)) {
  cpSync('../node_modules/electron/dist', target, { recursive: true, filter: path => !path.endsWith('default_app.asar') })
  renameSync(target + '/electron.exe', target + '/MicInterpreterCloud.exe')
}
assertCleanTree(stage)
await createPackage(stage, target + '/resources/app.asar')
await import('./install-transfer.mjs')
console.log(target + '/MicInterpreterCloud.exe')
