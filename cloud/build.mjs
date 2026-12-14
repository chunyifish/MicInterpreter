import { createPackage } from '@electron/asar'
import { cpSync, readFileSync, writeFileSync, mkdirSync, renameSync, existsSync, mkdtempSync } from 'node:fs'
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
edit(app + 'index.html', '手機字幕與口譯</h2>', '雲端手機口譯</h2>')
edit(app + 'main.cjs', /    const binary = app.isPackaged[\s\S]*?    phoneStatus\(\{ state: 'opening' \}\)/, "    phoneStatus({ state: 'opening', message: '正在連線至雲端教室…' })")
edit(app + 'main.cjs', 'startPhoneBroadcast(binary, ', 'startPhoneBroadcast(')
for (const file of ['phone.cjs', 'relay.cjs']) cpSync(file, app + file)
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
