/** Codex browser OAuth with a strict loopback-only PKCE callback and scoped fetch. */
import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { OAuthCredential, ProviderAuthInteraction } from '@earendil-works/pi-ai'
import { parseTokenResponse } from './token-response.ts'

const CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann'
const AUTH_BASE = 'https://auth.openai.com'
const REDIRECT_URI = 'http://localhost:1455/auth/callback'

function listenerError(error: unknown): Error {
  const occupied = typeof error === 'object' && error !== null && 'code' in error && error.code === 'EADDRINUSE'
  return Object.assign(new Error(occupied
    ? 'OpenAI Codex browser callback port 1455 is already in use. Finish the other sign-in and retry.'
    : 'OpenAI Codex browser callback could not start.'), {
    code: occupied ? 'OAUTH_CALLBACK_PORT_IN_USE' : 'OAUTH_CALLBACK_UNAVAILABLE',
  })
}

/** No manual pasted codes: only an exact-state callback from this loopback listener is accepted. */
export async function loginOpenAICodexBrowser(
  interaction: ProviderAuthInteraction,
  requestFetch: typeof globalThis.fetch,
  finalize: (raw: unknown) => OAuthCredential | Promise<OAuthCredential> = parseTokenResponse,
): Promise<OAuthCredential> {
  const signal = interaction.signal
  signal.throwIfAborted()
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  const state = randomBytes(16).toString('hex')
  const url = new URL(`${AUTH_BASE}/oauth/authorize`)
  for (const [key, value] of Object.entries({
    response_type: 'code', client_id: CLIENT_ID, redirect_uri: REDIRECT_URI,
    scope: 'openid profile email offline_access', code_challenge: challenge,
    code_challenge_method: 'S256', state, id_token_add_organizations: 'true',
    codex_cli_simplified_flow: 'true', originator: 'pi',
  })) url.searchParams.set(key, value)

  let resolveCallback!: (code: string) => void
  let rejectCallback!: (reason: unknown) => void
  let accepted = false
  const callback = new Promise<string>((resolve, reject) => { resolveCallback = resolve; rejectCallback = reject })
  // Cancellation while listen() is pending must not create an unhandled rejection.
  void callback.catch(() => {})
  const server = createServer((req, res) => {
    const reply = (status: number, message: string) => {
      res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'connection': 'close', 'x-content-type-options': 'nosniff' })
      res.end(message)
    }
    let received: URL
    try { received = new URL(req.url ?? '/', REDIRECT_URI) }
    catch { reply(400, 'Invalid authorization callback.'); return }
    const states = received.searchParams.getAll('state')
    const codes = received.searchParams.getAll('code')
    if (req.method !== 'GET' || req.socket.remoteAddress !== '127.0.0.1' ||
        !['localhost:1455', '127.0.0.1:1455'].includes(req.headers.host ?? '') ||
        received.origin !== 'http://localhost:1455' || received.pathname !== '/auth/callback' ||
        states.length !== 1 || states[0] !== state || accepted) {
      reply(400, 'Invalid authorization callback.'); return
    }
    if (received.searchParams.has('error')) {
      accepted = true
      reply(400, 'OpenAI authorization was not completed. Return to DSH to retry.')
      rejectCallback(Object.assign(new Error('OpenAI Codex browser authorization was rejected.'), { code: 'OAUTH_CALLBACK_REJECTED' }))
      return
    }
    if (codes.length !== 1 || !codes[0]) { reply(400, 'Invalid authorization callback.'); return }
    accepted = true
    reply(200, 'Authorization received. Return to DSH to check the sign-in result.')
    resolveCallback(codes[0])
  })
  const onAbort = () => rejectCallback(signal.reason)
  signal.addEventListener('abort', onAbort, { once: true })
  try {
    await new Promise<void>((resolve, reject) => {
      const onError = (error: unknown) => reject(listenerError(error))
      server.once('error', onError)
      // Never honor PI_OAUTH_CALLBACK_HOST: this listener must not be public.
      server.listen(1455, '127.0.0.1', () => { server.off('error', onError); resolve() })
    })
    server.on('error', error => rejectCallback(listenerError(error)))
    signal.throwIfAborted()
    interaction.notify({ type: 'auth_url', url: url.href })
    const code = await callback
    signal.throwIfAborted()
    const response = await requestFetch(`${AUTH_BASE}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', client_id: CLIENT_ID, code, code_verifier: verifier, redirect_uri: REDIRECT_URI }),
      redirect: 'error', signal,
    })
    if (!response.ok) throw new Error(`OpenAI Codex token exchange failed (${response.status})`)
    let raw: unknown
    try { raw = await response.json() } catch { throw new Error('OpenAI Codex token exchange returned invalid JSON') }
    signal.throwIfAborted()
    return finalize(raw)
  } finally {
    signal.removeEventListener('abort', onAbort)
    if (server.listening) {
      const closed = new Promise<void>(resolve => { server.close(() => resolve()) })
      server.closeAllConnections()
      await closed
    }
  }
}
