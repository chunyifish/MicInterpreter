// Runs against the deployed personal room. Do not run during a class.
const { app, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const path = require('node:path')
const { mkdtempSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { setTimeout: delay } = require('node:timers/promises')
app.setPath('userData', mkdtempSync(path.join(tmpdir(), 'cloud-qr-')))
app.commandLine.appendSwitch('use-fake-device-for-media-stream')
app.on('browser-window-created', (_, win) => win.on('show', () => win.hide()))
require('../outputs/Windows-x64-cloud/resources/app.asar/app/main.cjs')

async function until(check, reason) {
  for (let i = 0; i < 200; i++) {
    if (await check()) return
    await delay(100)
  }
  throw new Error(reason)
}
app.whenReady().then(async () => {
  let teacher
  await until(() => {
    teacher = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith('/index.html'))
    return teacher && !teacher.webContents.isLoading()
  }, 'teacher window')
  const run = code => teacher.webContents.executeJavaScript(code)
  assert.ok(await run("document.title.includes('雲端版')"))
  const toggle = () => run("document.querySelector('#phone-toggle').click()")
  await toggle()
  await until(() => run("['ready','error'].includes(document.querySelector('#phone-status').dataset.state)"), 'cloud connection')
  const { width, pixels, url, status } = await run(`(() => {
    const c = document.querySelector('#phone-qr')
    return { width: c.width, pixels: c.width && c.getContext('2d').getImageData(0,0,c.width,c.width).data,
      url: document.querySelector('#phone-link').value, status: document.querySelector('#phone-status').textContent }
  })()`)
  assert.ok(width, status)
  const qr = require('jsqr')(pixels, width, width)
  assert.ok(qr && qr.data === url, 'QR content')
  const student = new BrowserWindow({ show: false, webPreferences: { sandbox: true } })
  await student.loadURL(qr.data)
  const mobile = code => student.webContents.executeJavaScript(code)
  await until(() => mobile("!document.querySelector('select').disabled && document.querySelector('select').options.length >= 5"), 'student joined')
  await mobile("document.querySelector('select').value='vi';document.querySelector('select').dispatchEvent(new Event('change'))")
  await until(() => mobile("document.querySelector('#caption-language').textContent.includes('越南文')"), 'Vietnamese')
  await toggle()
  await until(() => mobile("document.querySelector('#listen-status').textContent.includes('連線中斷')"), 'room closed')
  assert.ok(await run("document.querySelector('#phone-qr').hidden"))
  console.log('PASS cloud Windows QR decode, student join, Vietnamese, shutdown')
  app.exit(0)
}).catch(error => { console.error(error.message.split('#')[0]); app.exit(1) })
