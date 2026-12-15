(() => {
  const box = document.getElementById('cloud-config')
  const originInput = document.getElementById('cloud-origin')
  const keyInput = document.getElementById('cloud-key')
  const rememberInput = document.getElementById('cloud-remember')
  const cloudStatus = document.getElementById('cloud-status')
  const wizardOpen = document.getElementById('cloud-wizard-open')
  const wizard = document.getElementById('cloud-wizard')
  const wizardToken = document.getElementById('wizard-token')
  const wizardPassword = document.getElementById('wizard-password')
  const wizardRemember = document.getElementById('wizard-remember')
  const wizardStatus = document.getElementById('wizard-status')
  const wizardOpenCf = document.getElementById('wizard-open-cf')
  const wizardDeploy = document.getElementById('wizard-deploy')
  const wizardClose = document.getElementById('wizard-close')
  if (!box || !originInput || !keyInput || !rememberInput || !cloudStatus) return

  let hasSavedCloud = false
  let savedOrigin = ''
  let deploying = false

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
    if (wizardOpen) wizardOpen.hidden = sharing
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

  if (wizard && wizardOpen) {
    const setWizardBusy = (busy) => {
      deploying = busy
      wizardToken.disabled = busy
      wizardPassword.disabled = busy
      wizardRemember.disabled = busy
      wizardDeploy.disabled = busy
      wizardClose.disabled = busy
      wizardDeploy.textContent = busy ? '正在建立雲端教室…' : '一鍵建立雲端教室'
    }

    wizardOpen.addEventListener('click', () => {
      wizardStatus.textContent = ''
      wizardStatus.dataset.state = ''
      wizardToken.value = ''
      wizardPassword.value = ''
      wizardRemember.checked = true
      wizard.showModal()
      wizardToken.focus()
    })

    wizardClose.addEventListener('click', () => {
      if (!deploying) {
        wizardToken.value = ''
        wizard.close()
      }
    })

    wizard.addEventListener('cancel', (event) => {
      if (deploying) event.preventDefault()
    })

    wizardOpenCf.addEventListener('click', () => {
      window.interpreter.openCloudflareTokenPage()
    })

    window.interpreter.onCloudDeployProgress((message) => {
      if (!deploying) return
      wizardStatus.dataset.state = 'working'
      wizardStatus.textContent = message
    })

    wizardDeploy.addEventListener('click', async () => {
      if (deploying) return
      const token = wizardToken.value.trim()
      const password = wizardPassword.value.trim()
      const remember = wizardRemember.checked
      if (!token) {
        wizardStatus.dataset.state = 'error'
        wizardStatus.textContent = '請先貼上 Cloudflare API Token。'
        wizardToken.focus()
        return
      }
      if (!/^[\x21-\x7e]{8,256}$/.test(password)) {
        wizardStatus.dataset.state = 'error'
        wizardStatus.textContent = '教師密碼需為 8 字元以上的英數或符號，不可含空白。'
        wizardPassword.focus()
        return
      }
      setWizardBusy(true)
      wizardStatus.dataset.state = 'working'
      wizardStatus.textContent = '正在連線至 Cloudflare…'
      try {
        const result = await window.interpreter.deployCloud({ token, password, remember })
        if (!result?.ok) {
          wizardStatus.dataset.state = 'error'
          wizardStatus.textContent = result?.error || '建立雲端教室失敗，請重試。'
          return
        }
        wizardToken.value = ''
        originInput.value = result.origin
        if (result.saved) {
          keyInput.value = ''
          updateSavedCloud(true, result.origin)
          cloudStatus.textContent = '已建立雲端教室並使用 Windows 加密保存。'
        } else {
          keyInput.value = password
          rememberInput.checked = false
          cloudStatus.textContent = '已建立雲端教室（僅供本次使用，未儲存於本機）。'
        }
        wizardPassword.value = ''
        wizardStatus.dataset.state = 'ready'
        wizardStatus.textContent = `建立完成！教室網址：${result.origin}（已自動填入主畫面，關閉此視窗後按「開啟手機口譯」即可）`
      } catch {
        wizardStatus.dataset.state = 'error'
        wizardStatus.textContent = '建立雲端教室時發生連線錯誤，請檢查網路後重試。'
      } finally {
        setWizardBusy(false)
      }
    })
  }

  window.interpreter.getCloudConfig().then(({ saved, origin }) => {
    updateSavedCloud(saved, origin)
    rememberInput.disabled = false
  }).catch(() => {
    rememberInput.disabled = false
  })
})()
