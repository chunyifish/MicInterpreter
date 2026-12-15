const { randomBytes } = require('node:crypto')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { validateKey } = require('./cloud-store.cjs')

const API_BASE = 'https://api.cloudflare.com/client/v4'
const SCRIPT_NAME = 'mic-interpreter-cloud'
const COMPATIBILITY_DATE = '2026-12-15'

function formatApiError(status, payload, fallback) {
  const first = payload?.errors?.[0]
  if (status === 401 || status === 403 || first?.code === 10000 || first?.code === 9109) {
    return 'Cloudflare API Token 無效或權限不足。請確認使用「Edit Cloudflare Workers」範本，且「帳戶資源」已選取你的帳戶。'
  }
  if (first?.message) return `${fallback}（Cloudflare：${first.message}）`
  return `${fallback}（HTTP ${status}）`
}

async function cfRequest(fetchImpl, apiBase, token, method, endpoint, { body, headers = {} } = {}) {
  const isForm = body instanceof FormData
  const reqHeaders = {
    Authorization: 'Bearer ' + token,
    ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}),
    ...headers,
  }
  const response = await fetchImpl(`${apiBase}${endpoint}`, {
    method,
    headers: reqHeaders,
    body: body && !isForm ? JSON.stringify(body) : body,
    signal: AbortSignal.timeout(25_000),
  })
  let payload = null
  try { payload = await response.json() } catch { /* non-JSON body */ }
  return { status: response.status, ok: response.ok && payload?.success !== false, payload }
}

async function ensureSubdomain(fetchImpl, apiBase, token, accountId, onProgress) {
  const current = await cfRequest(fetchImpl, apiBase, token, 'GET', `/accounts/${accountId}/workers/subdomain`)
  if (current.ok && current.payload?.result?.subdomain) {
    return current.payload.result.subdomain
  }
  if (current.status !== 404 && current.payload?.errors?.[0]?.code !== 10007) {
    throw new Error(formatApiError(current.status, current.payload, '無法讀取 workers.dev 子網域'))
  }
  onProgress?.('正在為首次使用的帳戶建立 workers.dev 子網域…')
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const candidate = 'mic-class-' + randomBytes(4).toString('hex')
    const created = await cfRequest(fetchImpl, apiBase, token, 'PUT', `/accounts/${accountId}/workers/subdomain`, {
      body: { subdomain: candidate },
    })
    if (created.ok && created.payload?.result?.subdomain) {
      return created.payload.result.subdomain
    }
    if (created.payload?.errors?.[0]?.code === 10036) {
      const retry = await cfRequest(fetchImpl, apiBase, token, 'GET', `/accounts/${accountId}/workers/subdomain`)
      if (retry.ok && retry.payload?.result?.subdomain) return retry.payload.result.subdomain
    }
    if (attempt === 2) {
      throw new Error(formatApiError(created.status, created.payload, '無法建立 workers.dev 子網域'))
    }
  }
  throw new Error('無法建立 workers.dev 子網域。')
}

async function deployClassroom({
  token,
  password,
  workerSource,
  onProgress,
  fetchImpl = global.fetch,
  apiBase = API_BASE,
}) {
  const cleanToken = typeof token === 'string' ? token.trim() : ''
  if (!cleanToken || cleanToken.length < 20 || /\s/.test(cleanToken)) {
    throw new Error('請貼上有效的 Cloudflare API Token。')
  }
  const cleanPassword = validateKey(password)
  if (!cleanPassword) {
    throw new Error('請輸入教師密碼（8 字元以上英數或符號，不可含空白）。')
  }

  const code = workerSource || readFileSync(path.join(__dirname, 'worker-bundle.mjs'), 'utf8')

  onProgress?.('1/4 正在驗證 Cloudflare 帳戶…')
  const accountsRes = await cfRequest(fetchImpl, apiBase, cleanToken, 'GET', '/accounts?per_page=20')
  if (!accountsRes.ok) {
    throw new Error(formatApiError(accountsRes.status, accountsRes.payload, '無法讀取 Cloudflare 帳戶'))
  }
  const accounts = accountsRes.payload?.result || []
  if (!accounts.length || !accounts[0]?.id) {
    throw new Error('這個 API Token 沒有對應到任何 Cloudflare 帳戶。請確認 Token 的「帳戶資源」已選取你的帳戶。')
  }
  const account = accounts[0]
  const accountId = account.id

  onProgress?.('2/4 正在確認 workers.dev 網址…')
  const subdomain = await ensureSubdomain(fetchImpl, apiBase, cleanToken, accountId, onProgress)

  onProgress?.('3/4 正在部署雲端教室程式與 Durable Object…')
  const settingsRes = await cfRequest(
    fetchImpl, apiBase, cleanToken, 'GET', `/accounts/${accountId}/workers/scripts/${SCRIPT_NAME}/settings`,
  )
  const existingBindings = settingsRes.ok ? (settingsRes.payload?.result?.bindings || []) : []
  const hasExistingRoom = Boolean(
    settingsRes.ok && (
      settingsRes.payload?.result?.migration_tag ||
      existingBindings.some((item) => item?.type === 'durable_object_namespace' && item?.name === 'ROOM')
    ),
  )

  const uploadWorker = (includeMigration) => {
    const metadata = {
      main_module: 'worker.js',
      compatibility_date: COMPATIBILITY_DATE,
      bindings: [
        { type: 'durable_object_namespace', name: 'ROOM', class_name: 'Classroom' },
      ],
      keep_bindings: ['secret_text'],
      ...(includeMigration ? {
        migrations: {
          new_tag: 'v1',
          new_sqlite_classes: ['Classroom'],
        },
      } : {}),
    }
    const form = new FormData()
    form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }), 'metadata.json')
    form.append('worker.js', new Blob([code], { type: 'application/javascript+module' }), 'worker.js')
    return cfRequest(
      fetchImpl, apiBase, cleanToken, 'PUT', `/accounts/${accountId}/workers/scripts/${SCRIPT_NAME}`,
      { body: form },
    )
  }

  let uploadRes = await uploadWorker(!hasExistingRoom)
  if (!uploadRes.ok) {
    const errText = uploadRes.payload?.errors?.map((e) => e.message).join(' ') || ''
    if (!hasExistingRoom && /migration tag precondition failed/i.test(errText)) {
      uploadRes = await uploadWorker(false)
    } else if (hasExistingRoom && /new_sqlite_classes|migration/i.test(errText)) {
      uploadRes = await uploadWorker(true)
    }
  }
  if (!uploadRes.ok) {
    throw new Error(formatApiError(uploadRes.status, uploadRes.payload, '部署雲端教室失敗'))
  }

  onProgress?.('4/4 正在寫入教師密碼並啟用教室網址…')
  const secretRes = await cfRequest(
    fetchImpl, apiBase, cleanToken, 'PUT', `/accounts/${accountId}/workers/scripts/${SCRIPT_NAME}/secrets`,
    { body: { name: 'HOST_KEY', text: cleanPassword, type: 'secret_text' } },
  )
  if (!secretRes.ok) {
    throw new Error(formatApiError(secretRes.status, secretRes.payload, '寫入教師密碼失敗'))
  }

  const enableRes = await cfRequest(
    fetchImpl, apiBase, cleanToken, 'POST', `/accounts/${accountId}/workers/scripts/${SCRIPT_NAME}/subdomain`,
    { body: { enabled: true, previews_enabled: false } },
  )
  if (!enableRes.ok) {
    throw new Error(formatApiError(enableRes.status, enableRes.payload, '啟用 workers.dev 網址失敗'))
  }

  return {
    origin: `https://${SCRIPT_NAME}.${subdomain}.workers.dev`,
    accountName: account.name || '',
    updated: hasExistingRoom,
  }
}

module.exports = { deployClassroom, SCRIPT_NAME }
