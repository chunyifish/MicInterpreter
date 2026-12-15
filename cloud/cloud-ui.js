(() => {
  const box = document.getElementById('cloud-config')
  const originInput = document.getElementById('cloud-origin')
  const keyInput = document.getElementById('cloud-key')
  const rememberInput = document.getElementById('cloud-remember')
  const cloudStatus = document.getElementById('cloud-status')
  if (!box || !originInput || !keyInput || !rememberInput || !cloudStatus) return

  let hasSavedCloud = false
  let savedOrigin = ''

  function updateSavedCloud(saved, origin) {
    hasSavedCloud = Boolean(saved)
    savedOrigin = origin || ''
    rememberInput.checked = hasSavedCloud
    if (savedOrigin && !originInput.value.trim()) originInput.value = savedOrigin
    keyInput.placeholder = hasSavedCloud ? '已儲存密碼，留空即可使用' : '輸入教師密碼或金鑰'
  }

  window.cloudConfigInput = () => ({
    origin: originInput.value,
    key: keyInput.value,
    remember: rememberInput.checked,
  })

  window.interpreter.onCloudSaved(({ saved, origin }) => {
    updateSavedCloud(saved || hasSavedCloud, origin || savedOrigin)
    if (saved) keyInput.value = ''
    cloudStatus.textContent = saved ? '已使用 Windows 加密保存。' : '無法加密保存，本次仍可使用。'
  })

  window.interpreter.onPhoneStatus(({ state }) => {
    const sharing = state === 'opening' || state === 'ready'
    box.hidden = sharing
  })

  rememberInput.addEventListener('change', async () => {
    if (rememberInput.checked || !hasSavedCloud) return
    rememberInput.disabled = true
    const removed = await window.interpreter.forgetCloudConfig()
    if (removed) keyInput.value = ''
    updateSavedCloud(!removed, removed ? '' : savedOrigin)
    cloudStatus.textContent = removed ? '已清除儲存的教室設定。' : '無法清除儲存的教室設定。'
    rememberInput.disabled = false
  })

  window.interpreter.getCloudConfig().then(({ saved, origin }) => {
    updateSavedCloud(saved, origin)
    rememberInput.disabled = false
  }).catch(() => {
    rememberInput.disabled = false
  })
})()
