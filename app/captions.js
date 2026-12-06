const line = document.getElementById('target')
const holdMs = 3000
let pending = ''
let hideTimer
let shownId

function clearCaption() {
  clearTimeout(hideTimer)
  pending = ''
  shownId = undefined
  delete line.dataset.original
  line.textContent = ''
}

function showLatestLines() {
  line.scrollTop = line.scrollHeight
}

new ResizeObserver(showLatestLines).observe(line)

function display(text) {
  line.textContent = text
  showLatestLines()
  clearTimeout(hideTimer)
  hideTimer = setTimeout(clearCaption, holdMs)
}

window.captions.onUpdate((update) => {
  if (update.type === 'caption-preview') {
    shownId = undefined
    delete line.dataset.original
    const label = update.language === 'zh-Hant' ? '暫稿' : '暫譯'
    display(`${label}｜${update.text}`)
    return
  }
  if (update.type === 'caption') {
    pending = (pending + update.text).slice(-650)
    if (pending.trim()) {
      shownId = update.id
      delete line.dataset.original
      display(pending.trim())
    }
    if (update.end) pending = ''
    return
  }
  if (update.type === 'caption-polished') {
    if (shownId === update.id && line.textContent === update.original) {
      line.dataset.original = update.original
      display(update.text)
    }
    return
  }

  if (update.type === 'boundary') {
    pending = ''
  } else {
    clearCaption()
  }
})
