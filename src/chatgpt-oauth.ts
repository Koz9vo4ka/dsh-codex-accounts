/**
 * Modern Sign in with ChatGPT, adapted from pi-ai 1.4.0 (MIT).
 * See vendor/pi-ai/NOTICE.md. HTTP is scoped to the supplied fetch, never global.
 */
import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { createModels } from '@earendil-works/pi-ai'
import type { AuthInteraction, CredentialStore, LoginOptions, OAuthCredential, ProviderAuthInteraction } from '@earendil-works/pi-ai'
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai'
import { CHATGPT_DIRECT_SCOPE, chatGPTAuthError, parseChatGPTTokenResponse, validateChatGPTClientId } from './chatgpt-token-response.ts'

export const CHATGPT_PROVIDER = 'openai'
export const CHATGPT_TOKEN_URL = 'https://auth.openai.com/api/accounts/oauth/token'
const AUTHORIZE_URL = 'https://auth.openai.com/api/accounts/authorize'
const RESOURCE = 'https://api.openai.com/v1'
const REDIRECT_URI = 'http://127.0.0.1:1455/auth/callback'
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SCOPE = `openid profile email offline_access resource.invoke ${CHATGPT_DIRECT_SCOPE}`

async function requestToken(body: URLSearchParams, signal: AbortSignal, requestFetch: typeof globalThis.fetch): Promise<unknown> {
  signal.throwIfAborted()
  const response = await requestFetch(CHATGPT_TOKEN_URL, {
    method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
    body, signal, redirect: 'error',
  })
  if (!response.ok) {
    // Never read/return the server's error body: it can contain credentials.
    throw Object.assign(chatGPTAuthError('OAUTH_CHATGPT_TOKEN_HTTP', 'ChatGPT OAuth token request failed.'), { status: response.status })
  }
  let token: unknown
  try { token = await response.json() } catch { throw chatGPTAuthError('OAUTH_CHATGPT_INVALID_RESPONSE', 'ChatGPT OAuth token response was not valid JSON.') }
  signal.throwIfAborted()
  return token
}

function listenerError(error: unknown): Error {
  const occupied = typeof error === 'object' && error !== null && 'code' in error && error.code === 'EADDRINUSE'
  return chatGPTAuthError(occupied ? 'OAUTH_CALLBACK_PORT_IN_USE' : 'OAUTH_CALLBACK_UNAVAILABLE', occupied
    ? 'ChatGPT callback port 1455 is already in use. Finish the other sign-in and retry.'
    : 'ChatGPT callback could not start.')
}

async function browserLogin(interaction: ProviderAuthInteraction, options: LoginOptions | undefined, requestFetch: typeof globalThis.fetch): Promise<OAuthCredential> {
  const deviceId = options?.getDeviceId?.()
  if (typeof deviceId !== 'string' || !UUID_PATTERN.test(deviceId)) throw chatGPTAuthError('OAUTH_CHATGPT_INVALID_DEVICE', 'ChatGPT sign-in requires a stable installation UUID.')
  const signal = interaction.signal
  signal.throwIfAborted()
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  const state = randomBytes(32).toString('base64url')
  const nonce = randomBytes(32).toString('base64url')
  const authorizationUrl = new URL(AUTHORIZE_URL)
  authorizationUrl.search = new URLSearchParams({
    client_id: 'dynamic_agent_client', agent_name_hint: options?.agentName ?? 'DeepSeek Harness',
    ext_agent_host_id: `urn:uuid:${deviceId.toLowerCase()}`, response_type: 'code', redirect_uri: REDIRECT_URI,
    resource: RESOURCE, scope: SCOPE, state, code_challenge: challenge, code_challenge_method: 'S256', nonce,
  }).toString()

  let resolveCallback!: (result: { code: string; clientId: string }) => void
  let rejectCallback!: (reason: unknown) => void
  let accepted = false
  const callback = new Promise<{ code: string; clientId: string }>((resolve, reject) => { resolveCallback = resolve; rejectCallback = reject })
  void callback.catch(() => {})
  const server = createServer((req, res) => {
    const reply = (status: number, message: string) => {
      res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', connection: 'close', 'x-content-type-options': 'nosniff' })
      res.end(message)
    }
    let received: URL
    try { received = new URL(req.url ?? '/', REDIRECT_URI) } catch { reply(400, 'Invalid callback.'); return }
    const states = received.searchParams.getAll('state')
    if (req.method !== 'GET' || req.socket.remoteAddress !== '127.0.0.1' || req.headers.host !== '127.0.0.1:1455' ||
        received.origin !== 'http://127.0.0.1:1455' || received.pathname !== '/auth/callback' || states.length !== 1 || states[0] !== state || accepted) {
      reply(400, 'Invalid callback.'); return
    }
    if (received.searchParams.has('error')) {
      accepted = true; reply(400, 'ChatGPT authorization was not completed. Return to DSH to retry.')
      rejectCallback(chatGPTAuthError('OAUTH_CALLBACK_REJECTED', 'ChatGPT authorization was rejected.')); return
    }
    const codes = received.searchParams.getAll('code'), clients = received.searchParams.getAll('client_id')
    if (codes.length !== 1 || !codes[0] || clients.length !== 1) { reply(400, 'Missing authorization code or issued client ID.'); return }
    let clientId: string
    try { clientId = validateChatGPTClientId(clients[0]?.trim()) } catch { reply(400, 'Invalid issued client ID.'); return }
    accepted = true
    reply(200, 'Authorization received. Return to DSH to check the sign-in result.')
    resolveCallback({ code: codes[0], clientId })
  })
  const onAbort = () => rejectCallback(signal.reason)
  signal.addEventListener('abort', onAbort, { once: true })
  try {
    await new Promise<void>((resolve, reject) => {
      const onError = (error: unknown) => reject(listenerError(error))
      server.once('error', onError)
      server.listen(1455, '127.0.0.1', () => { server.off('error', onError); resolve() })
    })
    server.on('error', error => rejectCallback(listenerError(error)))
    signal.throwIfAborted()
    interaction.notify({ type: 'auth_url', url: authorizationUrl.href, instructions: 'Complete sign-in in your browser, then return to DSH.' })
    const { code, clientId } = await callback
    signal.throwIfAborted()
    interaction.notify({ type: 'progress', message: 'Exchanging ChatGPT authorization code for tokens...' })
    const token = await requestToken(new URLSearchParams({
      grant_type: 'authorization_code', client_id: clientId, code, code_verifier: verifier,
      redirect_uri: REDIRECT_URI, resource: RESOURCE,
    }), signal, requestFetch)
    return parseChatGPTTokenResponse(token, clientId, { initial: true })
  } finally {
    signal.removeEventListener('abort', onAbort)
    if (server.listening) {
      const closed = new Promise<void>(resolve => { server.close(() => resolve()) })
      server.closeAllConnections(); await closed
    }
  }
}

function assertModernGrant(credential: OAuthCredential): string {
  const clientId = validateChatGPTClientId(credential.clientId)
  if (credential.type !== 'oauth' || !Array.isArray(credential.scopes) || !credential.scopes.every(scope => typeof scope === 'string') ||
      !credential.scopes.includes(CHATGPT_DIRECT_SCOPE) || typeof credential.refresh !== 'string' || !credential.refresh.trim() ||
      typeof credential.access !== 'string' || !credential.access.trim()) {
    throw chatGPTAuthError('OAUTH_CHATGPT_INVALID_STORED_GRANT', 'Reconnect this account using Sign in with ChatGPT.')
  }
  return clientId
}

/** Refresh through modern endpoint, bound to the registration's issued client ID. */
export async function refreshChatGPTCredential(credential: OAuthCredential, signal: AbortSignal, requestFetch: typeof globalThis.fetch = globalThis.fetch): Promise<OAuthCredential> {
  const clientId = assertModernGrant(credential)
  const token = await requestToken(new URLSearchParams({ grant_type: 'refresh_token', client_id: clientId, refresh_token: credential.refresh, resource: RESOURCE }), signal, requestFetch)
  return parseChatGPTTokenResponse(token, clientId)
}

/** Native Responses provider with only its OAuth implementation replaced by scoped networking. */
export function createChatGPTProvider(requestFetch: typeof globalThis.fetch = globalThis.fetch): ReturnType<typeof openaiProvider> {
  const provider = openaiProvider()
  return {
    ...provider,
    auth: {
      ...provider.auth,
      oauth: {
        name: 'OpenAI (ChatGPT subscription)', isSubscription: true, loginLabel: 'Sign in with ChatGPT',
        login: (interaction, options) => browserLogin(interaction, options, requestFetch),
        refresh: (credential, signal) => refreshChatGPTCredential(credential, signal, requestFetch),
        async toAuth(credential) { assertModernGrant(credential); return { apiKey: credential.access } },
      },
    },
  }
}

/** Caller supplies the stable UUID and account-specific store; this function owns no persistence. */
export async function loginChatGPT(interaction: AuthInteraction, store: CredentialStore, requestFetch: typeof globalThis.fetch | undefined, deviceId: string): Promise<void> {
  const models = createModels({ credentials: store })
  models.setProvider(createChatGPTProvider(requestFetch))
  await models.login(CHATGPT_PROVIDER, 'oauth', interaction, { getDeviceId: () => deviceId, agentName: 'DeepSeek Harness' })
}
