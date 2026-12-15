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
edit(
  app + 'index.html',
  '<button id="phone-toggle" type="button">開啟手機口譯</button>',
  `<button id="phone-toggle" type="button">開啟手機口譯</button>
      <button id="cloud-wizard-open" type="button" class="link-button">首次使用？一鍵建立我的雲端教室</button>`,
)
edit(
  app + 'index.html',
  '</body>',
  `  <dialog id="cloud-wizard" class="cloud-wizard" aria-labelledby="wizard-title">
    <h2 id="wizard-title">一鍵建立我的雲端教室</h2>
    <ol class="wizard-steps">
      <li>點下方按鈕 → 按 <b>Create token</b> → 點 <b>Edit Cloudflare Workers</b> → 刪掉 <b>Zone policy</b>（🗑️）→ 點 <b>Account policy</b> 鉛筆（✏️）選你的帳戶 → <b>Continue to summary</b> → <b>Create token</b> 並複製。</li>
      <li>貼上 Token（僅用於本次部署，不會保存），再設定一組自訂<b>教師密碼</b>，按「一鍵建立雲端教室」。</li>
    </ol>
    <button id="wizard-open-cf" type="button" class="wizard-link-btn">開啟 Cloudflare API Token 頁面 ↗</button>
    <label class="field">Cloudflare API Token（用完即丟，不會保存）
      <input id="wizard-token" type="password" autocomplete="off" spellcheck="false" placeholder="貼上 Edit Cloudflare Workers 的 API Token">
    </label>
    <label class="field">設定教師密碼（8 字元以上英數或符號，不可含空白）
      <input id="wizard-password" type="password" autocomplete="off" spellcheck="false" placeholder="例如：MyClass-2026!">
    </label>
    <label class="check"><input id="wizard-remember" type="checkbox" checked> 部署完成後記住在此電腦（Windows 加密保存）</label>
    <p id="wizard-status" role="status"></p>
    <div class="wizard-actions">
      <button id="wizard-deploy" type="button" class="primary">一鍵建立雲端教室</button>
      <button id="wizard-close" type="button">關閉</button>
    </div>
  </dialog>
</body>`,
)
appendFileSync(
  app + 'style.css',
  `\n.cloud-config { display: grid; gap: 8px; width: 100%; text-align: left; }
#cloud-status { color: var(--muted); font-size: 12px; font-weight: 400; }
#cloud-status:empty { display: none; }
.link-button { min-height: 28px; padding: 2px 6px; border: 0; background: transparent; color: var(--accent); font-size: 13px; font-weight: 600; text-decoration: underline; }
.cloud-wizard { width: min(520px, 94vw); max-height: calc(100vh - 20px); overflow: auto; padding: 14px 18px; border: 1px solid var(--line); border-radius: 8px; color: #141b2b; }
.cloud-wizard::backdrop { background: rgba(20, 27, 43, .45); }
.cloud-wizard[open] { display: grid; gap: 8px; }
.cloud-wizard h2 { margin: 0; font-size: 17px; }
.wizard-steps { margin: 0; padding-left: 18px; font-size: 12.5px; line-height: 1.5; }
.wizard-link-btn { justify-self: start; min-height: 32px; padding: 4px 12px; border-color: var(--accent); color: var(--accent); background: #f0fdfa; font-size: 13px; }
#wizard-status { margin: 0; font-size: 13px; color: var(--muted); overflow-wrap: anywhere; }
#wizard-status:empty { display: none; }
#wizard-status[data-state="error"] { color: #a22f29; }
#wizard-status[data-state="ready"] { color: #005c55; font-weight: 600; }
.wizard-actions { display: flex; gap: 10px; margin-top: 2px; }
.wizard-actions .primary { flex: 1; background: var(--accent); border-color: var(--accent); color: #fff; }\n`,
)
edit(
  app + 'preload.cjs',
  "togglePhone: () => ipcRenderer.send('phone:toggle'),",
  `togglePhone: (input) => ipcRenderer.send('phone:toggle', input),
  getCloudConfig: () => ipcRenderer.invoke('cloud:config'),
  forgetCloudConfig: () => ipcRenderer.invoke('cloud:forget'),
  onCloudSaved: (callback) => ipcRenderer.on('cloud:stored', (_event, update) => callback(update)),
  openCloudflareTokenPage: () => ipcRenderer.send('cloud:open-token-page'),
  deployCloud: (input) => ipcRenderer.invoke('cloud:deploy', input),
  onCloudDeployProgress: (callback) => ipcRenderer.on('cloud:deploy-progress', (_event, message) => callback(message)),`,
)
edit(
  app + 'renderer.js',
  'window.interpreter.togglePhone()',
  'window.interpreter.togglePhone(window.cloudConfigInput?.())',
)
edit(
  app + 'main.cjs',
  "const { app, BrowserWindow, ipcMain, screen, session } = require('electron')",
  "const { app, BrowserWindow, ipcMain, screen, session, shell } = require('electron')",
)
edit(
  app + 'main.cjs',
  "const { readKey, saveKey, forgetKey } = require('./key-store.cjs')",
  "const { readKey, saveKey, forgetKey } = require('./key-store.cjs')\nconst { normalizeOrigin, validateKey, readSavedCloud, saveCloud, forgetCloud } = require('./cloud-store.cjs')\nconst { deployClassroom } = require('./deploy-cloudflare.cjs')",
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
  ipcMain.handle('cloud:forget', (event) => Boolean(owns(event) && forgetCloud()))
  ipcMain.on('cloud:open-token-page', (event) => {
    if (owns(event)) void shell.openExternal('https://dash.cloudflare.com/profile/api-tokens')
  })
  ipcMain.handle('cloud:deploy', async (event, input) => {
    if (!owns(event)) return { ok: false, error: '無法從此視窗執行部署。' }
    try {
      const result = await deployClassroom({
        token: input?.token,
        password: input?.password,
        onProgress: (message) => {
          if (view && !view.isDestroyed()) view.webContents.send('cloud:deploy-progress', message)
        },
      })
      const saved = input?.remember === true ? saveCloud({ origin: result.origin, key: input.password }) : false
      return { ok: true, origin: result.origin, accountName: result.accountName, saved }
    } catch (error) {
      return { ok: false, error: error?.message || '建立雲端教室失敗，請檢查網路與 Token 權限後重試。' }
    }
  })`,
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

for (const file of ['cloud-store.cjs', 'cloud-ui.js', 'deploy-cloudflare.cjs', 'phone.cjs', 'relay.cjs']) {
  cpSync(file, app + file)
}
edit(app + 'phone.js', '/listen/${secret}`)', '/listen`, secret)')
mkdirSync('public', { recursive: true })
for (const file of ['phone.js', 'phone.css', 'languages.json', 'phone.html']) {
  cpSync(app + file, 'public/' + (file === 'phone.html' ? 'index.html' : file))
}
cpSync('public-headers.txt', 'public/_headers')

// Generate self-contained ES module Worker bundle (inlining the 4 tiny static assets + security headers)
// so one-click REST API deployment uploads the entire classroom in a single atomic request.
const inlineAssets = {
  '/': { body: readFileSync('public/index.html', 'utf8'), type: 'text/html; charset=utf-8' },
  '/phone.js': { body: readFileSync('public/phone.js', 'utf8'), type: 'text/javascript; charset=utf-8' },
  '/phone.css': { body: readFileSync('public/phone.css', 'utf8'), type: 'text/css; charset=utf-8' },
  '/languages.json': { body: readFileSync('public/languages.json', 'utf8'), type: 'application/json; charset=utf-8' },
}
const rawWorker = readFileSync('worker.js', 'utf8')
const bundledWorker = rawWorker
  .replace(
    "import languages from '../app/languages.json'",
    `const languages = ${readFileSync('public/languages.json', 'utf8').trim()}\nconst INLINE_ASSETS = ${JSON.stringify(inlineAssets)}\nconst ASSET_HEADERS = {\n  'Cache-Control': 'no-store',\n  'Referrer-Policy': 'no-referrer',\n  'X-Content-Type-Options': 'nosniff',\n  'Content-Security-Policy': "default-src 'self'; connect-src 'self' wss:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",\n}`,
  )
  .replace(
    /if \(\['\/', '\/phone\.js', '\/phone\.css', '\/languages\.json'\]\.includes\(pathname\)\) \{\r?\n\s*return env\.ASSETS\.fetch\(request\)\r?\n\s*\}/,
    `if (Object.hasOwn(INLINE_ASSETS, pathname)) {\n      const asset = INLINE_ASSETS[pathname]\n      return new Response(asset.body, { headers: { 'Content-Type': asset.type, ...ASSET_HEADERS } })\n    }`,
  )
if (!bundledWorker.includes('INLINE_ASSETS') || bundledWorker.includes('env.ASSETS.fetch')) {
  throw new Error('Failed to generate self-contained worker-bundle.mjs')
}
writeFileSync(app + 'worker-bundle.mjs', bundledWorker)

const target = '../outputs/Windows-x64-cloud'
if (!existsSync(target)) {
  cpSync('../node_modules/electron/dist', target, { recursive: true, filter: path => !path.endsWith('default_app.asar') })
  renameSync(target + '/electron.exe', target + '/MicInterpreterCloud.exe')
}
assertCleanTree(stage)
await createPackage(stage, target + '/resources/app.asar')
await import('./install-transfer.mjs')
console.log(target + '/MicInterpreterCloud.exe')
