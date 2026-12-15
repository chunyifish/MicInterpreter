// Offline Electron UI test for cloud in-app URL + password + Windows DPAPI save/reopen/forget.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')

const expectedKey = 'MyClass-2026!'

if (!process.versions.electron) {
  const { WebSocketServer } = require('ws')
  const electronExe = require('electron')
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'mic-cloud-ui-'))
  const wss = new WebSocketServer({ noServer: true })
  const server = http.createServer((_req, res) => res.writeHead(404).end())
  server.on('upgrade', (req, socket, head) => {
    if (req.url !== '/host' || req.headers.authorization !== 'Bearer ' + expectedKey) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      return
    }
    wss.handleUpgrade(req, socket, head, (ws) => ws.send('[]'))
  })
  server.listen(0, '127.0.0.1', async () => {
    const origin = `http://127.0.0.1:${server.address().port}`
    const runPhase = (reopen) => new Promise((resolve, reject) => {
      const child = spawn(electronExe, [__filename], {
        stdio: 'inherit',
        env: {
          ...process.env,
          MIC_INTERPRETER_CLOUD_ALLOW_HTTP: '1',
          MIC_CLOUD_UI_PROFILE: profile,
          MIC_CLOUD_UI_ORIGIN: origin,
          MIC_CLOUD_UI_REOPEN: reopen ? '1' : '0',
        },
      })
      child.on('error', reject)
      child.on('exit', (code) => resolve(code))
    })
    let status = 1
    try {
      const first = await runPhase(false)
      assert.equal(first, 0, 'phase 1 (login & DPAPI save) failed')
      const second = await runPhase(true)
      assert.equal(second, 0, 'phase 2 (reopen saved login & forget) failed')
      console.log('PASS cloud UI custom password, wrong-password guard, DPAPI save, reopen, and forget')
      status = 0
    } catch (error) {
      console.error(error)
    } finally {
      for (const client of wss.clients) client.terminate()
      wss.close()
      server.close()
      try { fs.rmSync(profile, { recursive: true, force: true }) } catch { /* ignore */ }
      process.exit(status)
    }
  })
} else {
  const { app, BrowserWindow } = require('electron')
  const profile = process.env.MIC_CLOUD_UI_PROFILE
  const origin = process.env.MIC_CLOUD_UI_ORIGIN
  const reopen = process.env.MIC_CLOUD_UI_REOPEN === '1'
  app.setPath('userData', profile)
  app.on('browser-window-created', (_, win) => win.on('show', () => win.hide()))

  async function until(check, reason) {
    for (let i = 0; i < 120; i += 1) {
      if (await check()) return
      await delay(50)
    }
    throw new Error('timeout: ' + reason)
  }

  require(path.resolve(__dirname, '../outputs/Windows-x64-cloud/resources/app.asar/app/main.cjs'))

  app.whenReady().then(async () => {
    let teacher
    await until(() => {
      teacher = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('/index.html'))
      return teacher && !teacher.webContents.isLoading()
    }, 'teacher window')
    const run = (code) => teacher.webContents.executeJavaScript(code)
    await until(() => run("Boolean(document.getElementById('cloud-origin')) && !document.getElementById('cloud-remember').disabled"), 'cloud UI ready')

    if (reopen) {
      assert.equal(await run("document.getElementById('cloud-origin').value"), origin)
      assert.equal(await run("document.getElementById('cloud-key').value"), '')
      assert.equal(await run("document.getElementById('cloud-remember').checked"), true)
      await run("document.getElementById('phone-toggle').click()")
      await until(() => run("document.getElementById('phone-status').dataset.state === 'ready'"), 'saved credential login')
      assert.equal(await run("document.getElementById('cloud-config').hidden"), true)
      await run("document.getElementById('phone-toggle').click()")
      await until(() => run("document.getElementById('phone-status').dataset.state === 'off'"), 'closed room')
      assert.equal(await run("document.getElementById('cloud-config').hidden"), false)
      await run("document.getElementById('cloud-remember').click()")
      await until(() => run("document.getElementById('cloud-status').textContent.includes('已清除')"), 'forget saved cloud')
      assert.equal(fs.existsSync(path.join(profile, 'cloud-room.dpapi')), false)
      app.exit(0)
      return
    }

    // 1. Wrong password must fail (403) and must NOT save DPAPI file
    await run(`(() => {
      document.getElementById('cloud-origin').value = ${JSON.stringify(origin)}
      document.getElementById('cloud-key').value = 'WrongPassword-99'
      document.getElementById('cloud-remember').checked = true
      document.getElementById('phone-toggle').click()
    })()`)
    await until(() => run("document.getElementById('phone-status').dataset.state === 'error'"), 'wrong password rejected')
    assert.equal(fs.existsSync(path.join(profile, 'cloud-room.dpapi')), false, 'wrong password must not be saved')

    // 2. Correct custom password + remember -> ready, hides form, saves DPAPI
    await run(`(() => {
      document.getElementById('cloud-key').value = ${JSON.stringify(expectedKey)}
      document.getElementById('cloud-remember').checked = true
      document.getElementById('phone-toggle').click()
    })()`)
    await until(() => run("document.getElementById('phone-status').dataset.state === 'ready'"), 'correct password connected')
    assert.equal(await run("document.getElementById('cloud-config').hidden"), true)
    await until(() => fs.existsSync(path.join(profile, 'cloud-room.dpapi')), 'dpapi file saved')
    assert.equal(await run("document.getElementById('cloud-key').value"), '')
    await run("document.getElementById('phone-toggle').click()")
    await until(() => run("document.getElementById('phone-status').dataset.state === 'off'"), 'room closed')
    app.exit(0)
  }).catch((error) => {
    console.error(error)
    app.exit(1)
  })
}
