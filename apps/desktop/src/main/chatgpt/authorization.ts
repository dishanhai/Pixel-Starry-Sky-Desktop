import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { app, safeStorage, shell } from 'electron'
import { createRemoteJWKSet, jwtVerify } from 'jose'

const ISSUER = 'https://auth.openai.com'
export const API = 'https://api.openai.com/v1'
const DIRECT = 'chatgpt.tokens.use.direct'
const REDIRECT_PATH = '/auth/callback'
const keyset = createRemoteJWKSet(new URL(ISSUER + '/.well-known/jwks.json'))
const random = () => randomBytes(32).toString('base64url')

type Grant = { access: string; refresh: string; expiry: number; scope: string }
type Connection = Grant & { clientId: string; subject: string }
let connection: Connection | null | undefined

export function oauthCallback(params: URLSearchParams, state: string, clientId?: string) {
  if (params.getAll('state').length !== 1 || params.get('state') !== state) return null
  if (params.has('error')) throw new Error('ChatGPT authorization was declined.')
  const code = params.get('code')
  const returned = params.get('client_id') ?? clientId
  if (!code || params.getAll('code').length !== 1 || params.getAll('client_id').length > 1 ||
    !returned || !/^oaiapp_[a-zA-Z0-9_-]{1,190}$/.test(returned) || (clientId && returned !== clientId))
    throw new Error('ChatGPT returned an invalid authorization callback.')
  return { code, clientId: returned }
}

function canEncrypt() {
  return safeStorage.isEncryptionAvailable() &&
    (process.platform !== 'linux' || ['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6'].includes(safeStorage.getSelectedStorageBackend()))
}

const credentialFile = () => join(app.getPath('userData'), 'chatgpt-native.enc')
async function atomicWrite(file: string, content: string | Buffer) {
  const tmp = file + '.' + randomUUID()
  try {
    await writeFile(tmp, content, { mode: 0o600 })
    await rename(tmp, file)
  } finally {
    await rm(tmp, { force: true })
  }
}

export async function loadConnection() {
  if (connection !== undefined) return connection
  if (!canEncrypt()) return null
  const raw = await readFile(credentialFile()).catch(e => {
    if (e.code !== 'ENOENT') throw e
    return null
  })
  connection = raw ? JSON.parse(safeStorage.decryptString(raw)) as Connection : null
  return connection
}

async function save(next: Connection) {
  await atomicWrite(credentialFile(), safeStorage.encryptString(JSON.stringify(next)))
  connection = next
}

async function exchange(parameters: Record<string, string>, signal: AbortSignal) {
  const result = await fetch(ISSUER + '/api/accounts/oauth/token', {
    method: 'POST', redirect: 'error', body: new URLSearchParams({ resource: API, ...parameters }), signal,
  })
  if (!result.ok) throw new Error('ChatGPT authorization failed (HTTP ' + result.status + '). Connect again.')
  return await result.json() as Record<string, unknown>
}

function grant(raw: Record<string, unknown>, prior?: Grant): Grant {
  const scope = raw.scope ?? prior?.scope
  const refresh = raw.refresh_token ?? prior?.refresh
  if (typeof scope !== 'string' || !scope.split(/\s+/).includes(DIRECT))
    throw new Error('This connection did not grant ChatGPT plan usage.')
  if (typeof raw.access_token !== 'string' || !raw.access_token || typeof refresh !== 'string' || !refresh ||
      typeof raw.expires_in !== 'number' || !Number.isFinite(raw.expires_in) || raw.expires_in <= 0)
    throw new Error('ChatGPT returned incomplete credentials.')
  return { access: raw.access_token, refresh, expiry: Date.now() + raw.expires_in * 1000, scope }
}

async function authorize(signal: AbortSignal) {
  if (!canEncrypt()) throw new Error('Secure credential storage is unavailable on this device.')
  const prior = await loadConnection()
  const hostFile = join(app.getPath('userData'), 'chatgpt-native-host')
  let host = await readFile(hostFile, 'utf8').catch(e => {
    if (e.code !== 'ENOENT') throw e
    return ''
  })
  if (!host) {
    host = 'urn:uuid:' + randomUUID()
    await atomicWrite(hostFile, host)
  }
  const state = random(), nonce = random(), verifier = random()
  let resolveReturn!: (result: { code: string; clientId: string }) => void
  let rejectReturn!: (reason: unknown) => void
  const returned = new Promise<{ code: string; clientId: string }>((resolve, reject) => {
    resolveReturn = resolve; rejectReturn = reject
  })
  void returned.catch(() => {})
  const server = createServer((req, res) => {
    const [path, query] = (req.url ?? '').split('?', 2)
    if (req.method !== 'GET' || req.headers.host !== '127.0.0.1:' + port || path !== REDIRECT_PATH) {
      res.writeHead(404).end()
      return
    }
    try {
      const result = oauthCallback(new URLSearchParams(query), state, prior?.clientId)
      if (!result) { res.writeHead(400).end('This authorization request does not match.'); return }
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
        .end('Authorization received. Return to PixelSky.')
      resolveReturn(result)
    } catch (error) {
      res.writeHead(400).end('Authorization did not complete. Return to PixelSky.')
      rejectReturn(error)
    }
  })
  let port = 0
  const abort = () => rejectReturn(new Error('ChatGPT authorization timed out or was cancelled.'))
  signal.addEventListener('abort', abort, { once: true })
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Cannot open local authorization callback.')
    port = address.port
    const redirect = 'http://127.0.0.1:' + port + REDIRECT_PATH
    const url = new URL(ISSUER + '/api/accounts/authorize')
    url.search = new URLSearchParams({
      client_id: prior?.clientId ?? 'dynamic_agent_client', response_type: 'code', redirect_uri: redirect,
      scope: 'openid profile email offline_access resource.invoke ' + DIRECT, resource: API, state, nonce,
      code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      ext_agent_host_id: host, ...(prior ? {} : { agent_name_hint: 'Pixel Starry Sky' }),
    }).toString()
    signal.throwIfAborted()
    await shell.openExternal(url.href)
    const result = await returned
    const raw = await exchange({ grant_type: 'authorization_code', client_id: result.clientId, code: result.code,
      code_verifier: verifier, redirect_uri: redirect }, signal)
    if (typeof raw.id_token !== 'string') throw new Error('ChatGPT did not confirm an account.')
    const { payload } = await jwtVerify(raw.id_token, keyset, {
      issuer: ISSUER, audience: result.clientId, requiredClaims: ['exp', 'sub', 'nonce'],
    })
    if (!payload.sub || payload.nonce !== nonce || (prior && prior.subject !== payload.sub))
      throw new Error('ChatGPT returned a different account or an invalid session.')
    await save({ ...grant(raw), clientId: result.clientId, subject: payload.sub })
  } finally {
    signal.removeEventListener('abort', abort)
    server.closeAllConnections()
    server.close()
  }
}

let signingIn: Promise<void> | undefined
export function signIn() {
  signingIn ??= authorize(AbortSignal.timeout(180_000)).finally(() => { signingIn = undefined })
  return signingIn
}

let refreshing: Promise<string> | undefined
export async function accessToken() {
  if (signingIn) throw new Error('Finish connecting the ChatGPT account first.')
  const current = await loadConnection()
  if (!current) throw new Error('Connect a ChatGPT account first.')
  if (current.expiry > Date.now() + 60_000) return current.access
  refreshing ??= exchange({ grant_type: 'refresh_token', client_id: current.clientId, refresh_token: current.refresh },
    AbortSignal.timeout(15_000)).then(async raw => {
    const next = { ...current, ...grant(raw, current) }
    await save(next)
    return next.access
  }).finally(() => { refreshing = undefined })
  return refreshing
}

export async function disconnect() {
  if (signingIn || refreshing) throw new Error('Wait for the ChatGPT account operation to finish.')
  await rm(credentialFile(), { force: true })
  connection = null
}
