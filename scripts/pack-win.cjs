const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const CLOUDFLARED_URL = 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe'
const FORBIDDEN_PATTERNS = [/\.dpapi($|\.)/i, /\.micteacher$/i, /^\.env($|\.)/i, /\.log$/i]

const root = path.resolve(__dirname, '..')
const outputsDir = path.join(root, 'outputs')
const portableDir = path.join(outputsDir, 'Windows-x64')
const cacheDir = path.join(outputsDir, '.cache')
const cloudflaredCache = path.join(cacheDir, 'cloudflared.exe')
const stageAppDir = path.join(outputsDir, '.stage-app')
const stageZipDir = path.join(outputsDir, '.stage-zip')
const stagedPortableDir = path.join(stageZipDir, 'MicInterpreter')
const zipPath = path.join(outputsDir, 'MicInterpreter-Windows-x64.zip')
const shaPath = `${zipPath}.sha256`

function sha256(filePath) {
  const hash = createHash('sha256')
  hash.update(fs.readFileSync(filePath))
  return hash.digest('hex').toUpperCase()
}

function assertCleanTree(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name)
    if (FORBIDDEN_PATTERNS.some((pattern) => pattern.test(entry.name))) {
      throw new Error(`Refusing to package sensitive or log file: ${fullPath}`)
    }
    if (entry.isDirectory()) assertCleanTree(fullPath)
  }
}

async function ensureCloudflared() {
  fs.mkdirSync(cacheDir, { recursive: true })
  const existing = path.join(portableDir, 'resources', 'cloudflared.exe')
  if (fs.existsSync(existing) && fs.statSync(existing).size > 1_000_000) {
    fs.copyFileSync(existing, cloudflaredCache)
    return cloudflaredCache
  }
  if (fs.existsSync(cloudflaredCache) && fs.statSync(cloudflaredCache).size > 1_000_000) {
    return cloudflaredCache
  }
  console.log('Downloading cloudflared.exe...')
  const response = await fetch(CLOUDFLARED_URL)
  if (!response.ok) {
    throw new Error(`Failed to download cloudflared.exe: HTTP ${response.status}`)
  }
  const tmpPath = `${cloudflaredCache}.tmp`
  fs.writeFileSync(tmpPath, Buffer.from(await response.arrayBuffer()))
  fs.renameSync(tmpPath, cloudflaredCache)
  return cloudflaredCache
}

function resolvePackageDir(fromDir, name) {
  let current = fromDir
  while (true) {
    const candidate = path.join(current, 'node_modules', ...name.split('/'))
    if (fs.existsSync(path.join(candidate, 'package.json'))) return candidate
    const parent = path.dirname(current)
    if (parent === current) return undefined
    current = parent
  }
}

function stageProductionDependencies(rootPkg, destRoot) {
  const queue = Object.keys(rootPkg.dependencies || {}).map((name) => ({ from: root, name, optional: false }))
  const copied = new Set()

  while (queue.length > 0) {
    const { from, name, optional } = queue.shift()
    const sourceDir = resolvePackageDir(from, name)
    if (!sourceDir) {
      if (optional) continue
      throw new Error(`Missing production dependency "${name}" (resolved from ${from})`)
    }
    const realSource = fs.realpathSync(sourceDir)
    const relativeTarget = path.relative(root, sourceDir)
    if (relativeTarget.startsWith('..')) {
      throw new Error(`Dependency outside project root is not supported: ${sourceDir}`)
    }
    if (copied.has(relativeTarget)) continue
    copied.add(relativeTarget)

    const targetDir = path.join(destRoot, relativeTarget)
    fs.mkdirSync(path.dirname(targetDir), { recursive: true })
    fs.cpSync(realSource, targetDir, {
      recursive: true,
      filter: (src) => path.basename(src) !== 'node_modules',
    })

    const pkg = JSON.parse(fs.readFileSync(path.join(realSource, 'package.json'), 'utf8'))
    for (const dep of Object.keys(pkg.dependencies || {})) {
      queue.push({ from: sourceDir, name: dep, optional: false })
    }
    for (const dep of Object.keys(pkg.optionalDependencies || {})) {
      queue.push({ from: sourceDir, name: dep, optional: true })
    }
  }
}

function createZipArchive() {
  fs.rmSync(zipPath, { force: true })
  execFileSync('tar.exe', ['-a', '-c', '-f', zipPath, '-C', stageZipDir, 'MicInterpreter'], {
    stdio: 'inherit',
  })
}

async function main() {
  const asar = require('@electron/asar')
  if (process.platform !== 'win32') {
    throw new Error('scripts/pack-win.cjs must be run on Windows x64.')
  }
  const electronExe = require('electron')
  const electronDist = path.dirname(electronExe)
  if (!fs.existsSync(electronExe)) {
    throw new Error('Electron binary not found. Run "node node_modules/electron/install.js" first.')
  }

  const rootPkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  const cloudflaredPath = await ensureCloudflared()

  fs.rmSync(stageAppDir, { recursive: true, force: true })
  fs.rmSync(stageZipDir, { recursive: true, force: true })
  fs.mkdirSync(stageAppDir, { recursive: true })

  fs.cpSync(path.join(root, 'app'), path.join(stageAppDir, 'app'), { recursive: true })
  const packagedManifest = {
    name: rootPkg.name,
    productName: rootPkg.productName,
    version: rootPkg.version,
    private: true,
    main: rootPkg.main,
    dependencies: rootPkg.dependencies,
  }
  fs.writeFileSync(path.join(stageAppDir, 'package.json'), JSON.stringify(packagedManifest, null, 2) + '\n')
  stageProductionDependencies(rootPkg, stageAppDir)
  assertCleanTree(stageAppDir)

  fs.mkdirSync(stageZipDir, { recursive: true })
  fs.cpSync(electronDist, stagedPortableDir, { recursive: true })
  fs.renameSync(path.join(stagedPortableDir, 'electron.exe'), path.join(stagedPortableDir, 'MicInterpreter.exe'))
  fs.rmSync(path.join(stagedPortableDir, 'resources', 'default_app.asar'), { force: true })

  const appAsarPath = path.join(stagedPortableDir, 'resources', 'app.asar')
  await asar.createPackage(stageAppDir, appAsarPath)
  fs.copyFileSync(cloudflaredPath, path.join(stagedPortableDir, 'resources', 'cloudflared.exe'))

  console.log('Creating MicInterpreter-Windows-x64.zip...')
  createZipArchive()

  fs.rmSync(portableDir, { recursive: true, force: true })
  fs.renameSync(stagedPortableDir, portableDir)
  fs.rmSync(stageAppDir, { recursive: true, force: true })
  fs.rmSync(stageZipDir, { recursive: true, force: true })

  const zipHash = sha256(zipPath)
  const asarHash = sha256(path.join(portableDir, 'resources', 'app.asar'))
  fs.writeFileSync(shaPath, `${zipHash}  ${path.basename(zipPath)}\n`)

  const zipSizeMb = (fs.statSync(zipPath).size / (1024 * 1024)).toFixed(1)
  console.log(`Portable folder: ${portableDir}`)
  console.log(`Portable ZIP:    ${zipPath} (${zipSizeMb} MB)`)
  console.log(`app.asar SHA256: ${asarHash}`)
  console.log(`ZIP SHA256:      ${zipHash}`)
}

module.exports = { stageProductionDependencies, assertCleanTree }

if (require.main === module) {
  main().catch((error) => {
    console.error(error)
    process.exit(1)
  })
}
