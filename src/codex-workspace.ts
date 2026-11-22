/**
 * Native Codex workspace binding, following the official Codex implementation.
 * Protocol provenance: vendor/dsh-codex/NOTICE.md. Never accept a modern direct
 * grant, fabricate JWTs, infer account IDs from user IDs, or persist provisional tokens.
 */
import type { OAuthCredential, ProviderAuthInteraction } from '@earendil-works/pi-ai'
import { parseTokenResponse } from '../vendor/dsh-codex/token-response.ts'

export const CODEX_ACCOUNTS_URL = 'https://chatgpt.com/backend-api/wham/accounts/check'
export const CODEX_WORKSPACE_TOKEN_URL = 'https://chatgpt.com/backend-api/accounts/switch-workspace-token'
const AUTH_CLAIM = 'https://api.openai.com/auth'
const DIRECT_SCOPE = 'chatgpt.tokens.use.direct'
type JsonRecord = Record<string, unknown>
type Workspace = { id: string; label: string }
function record(value: unknown): value is JsonRecord { return value !== null && typeof value === 'object' && !Array.isArray(value) }
function failure(code: string, hints?: Record<string, number>): never { throw Object.assign(new Error('Native Codex workspace authorization could not be completed.'), { code: `OAUTH_WORKSPACE_${code}`, phase: 'workspace', ...(hints === undefined ? {} : { hints }) }) }
function nonempty(value: unknown): value is string { return typeof value === 'string' && value.trim().length > 0 }
function identifier(value: unknown): value is string { return nonempty(value) && value.length <= 256 && !/[\u0000-\u0020\u007f]/.test(value) }
function claims(token: unknown): JsonRecord {
  if (!nonempty(token)) return failure('INVALID_TOKEN')
  try {
    const parts = token.split('.')
    if (parts.length !== 3 || parts.some(part => !/^[A-Za-z0-9_-]+$/.test(part))) return failure('INVALID_TOKEN')
    const decoded: unknown = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
    if (record(decoded) && record(decoded[AUTH_CLAIM])) return decoded
  } catch { /* Never leak response bodies, tokens or parse errors. */ }
  return failure('INVALID_TOKEN')
}
function auth(claim: JsonRecord): JsonRecord { return claim[AUTH_CLAIM] as JsonRecord }
function user(claim: JsonRecord): string | undefined {
  const data = auth(claim), value = data.chatgpt_user_id ?? data.user_id
  return identifier(value) ? value : undefined
}
function label(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0,120) || fallback : fallback
}

/** NO_CONSTRAINT means keep our fixed production backend, never follow a server URL. */
function isProductionBackend(value: unknown): boolean {
  if (value === undefined || value === null || value === 'NO_CONSTRAINT') return true
  if (typeof value !== 'string' || /[\u0000-\u0020\u007f\\?#@]/.test(value) || !/^https:\/\/chatgpt\.com(?::443)?(?:\/|$)/i.test(value)) return false
  try {
    const url = new URL(value)
    const slash = value.indexOf('/', 'https://'.length)
    const rawPath = slash === -1 ? '/' : value.slice(slash)
    return url.origin === 'https://chatgpt.com' && !url.username && !url.password && !url.search && !url.hash && rawPath === url.pathname &&
      ['/', '/backend-api', '/backend-api/'].includes(url.pathname)
  } catch { return false }
}

/** Official Codex blocks explicit false, not absent/null; the exchange remains authoritative. */
export function parseCodexWorkspaces(raw: unknown): Workspace[] {
  if (!record(raw)) return failure('INVALID_ACCOUNTS')
  let entries: JsonRecord[]
  if (Array.isArray(raw.accounts)) {
    if (raw.accounts.length > 200 || raw.accounts.some(entry => !record(entry))) return failure('INVALID_ACCOUNTS')
    entries = raw.accounts as JsonRecord[]
  } else if (record(raw.accounts)) {
    const ordering = raw.account_ordering
    if (!Array.isArray(ordering) || ordering.length > 200 || ordering.some(id => !identifier(id)) || new Set(ordering).size !== ordering.length) return failure('INVALID_ACCOUNTS')
    entries = []
    for (const key of ordering as string[]) {
      if (!Object.hasOwn(raw.accounts, key)) return failure('INVALID_ACCOUNTS')
      const entry = raw.accounts[key]
      if (!record(entry) || !record(entry.account)) return failure('INVALID_ACCOUNTS')
      // Mirror ChatGptAccountInfo -> AccountEntry, not a spread of unknown fields.
      // Official map decoding sets both routing fields to None; access is OUTER.
      entries.push({ id: entry.account.account_id, can_access_with_session: entry.can_access_with_session,
        is_deactivated: entry.account.is_deactivated, is_fedramp_compliant_workspace: entry.account.is_fedramp_compliant_workspace,
        name: entry.account.name, plan_type: entry.account.plan_type })
    }
  } else return failure('INVALID_ACCOUNTS')
  const seen = new Set<string>(), available: Workspace[] = []
  // Aggregate counts only: no names, IDs, token claims, response bodies or arbitrary keys.
  const hints = { workspaceCount: entries.length, accessDenied: 0, deactivated: 0, unsupportedRouting: 0, accessFlagAbsent: 0, routingOverrideRejected: 0, backendOriginRejected: 0, fedramp: 0 }
  for (const entry of entries) {
    if (!identifier(entry.id) || seen.has(entry.id)) return failure('INVALID_ACCOUNTS')
    seen.add(entry.id)
    const access = entry.can_access_with_session
    if (access !== undefined && access !== null && typeof access !== 'boolean') return failure('INVALID_ACCOUNTS')
    for (const key of ['is_deactivated', 'is_fedramp_compliant_workspace']) {
      if (entry[key] !== undefined && typeof entry[key] !== 'boolean') return failure('INVALID_ACCOUNTS')
    }
    // Official switch_account_session checks == Some(false), then exchanges for true/None.
    // Absence is not proof of authorization: user selection + server exchange + JWT/WHAM
    // verification remain mandatory. Explicit false still requires a separate sign-in.
    if (access === undefined || access === null) hints.accessFlagAbsent++
    if (access === false) hints.accessDenied++
    if (entry.is_deactivated === true) hints.deactivated++
    // Official NO_CONSTRAINT is neutral, not a residency restriction. us/us_cr
    // require routing support that this fixed-production transport does not claim.
    const override = entry.account_routing_override
    const overrideRejected = override !== undefined && override !== null && override !== 'NO_CONSTRAINT'
    const originRejected = !isProductionBackend(entry.workspace_backend_origin)
    const fedramp = entry.is_fedramp_compliant_workspace === true
    if (overrideRejected) hints.routingOverrideRejected++
    if (originRejected) hints.backendOriginRejected++
    if (fedramp) hints.fedramp++
    const routed = overrideRejected || originRejected || fedramp
    if (routed) hints.unsupportedRouting++
    if (access === false || entry.is_deactivated === true || routed) continue
    const name = label(entry.name, 'ChatGPT workspace'), plan = label(entry.plan_type, '')
    available.push({ id: entry.id, label: `${name}${plan ? ` (${plan})` : ''} · ${entry.id}` })
  }
  if (!available.length) return failure('NO_ELIGIBLE_ACCOUNT', hints)
  return available
}

function provisional(raw: unknown, previous?: OAuthCredential) {
  if (!record(raw)) return failure('INVALID_TOKEN')
  if ((typeof raw.scope === 'string' && raw.scope.split(/\s+/).includes(DIRECT_SCOPE)) || raw.clientId !== undefined || raw.scopes !== undefined || previous?.clientId !== undefined || previous?.scopes !== undefined) return failure('WRONG_GRANT')
  const access = raw.access_token, refresh = raw.refresh_token === undefined ? previous?.refresh : raw.refresh_token
  const idToken = raw.id_token === undefined ? previous?.idToken : raw.id_token
  if (!nonempty(access) || !nonempty(refresh) || !nonempty(idToken)) return failure('INCOMPLETE_GRANT')
  const accessClaims = claims(access), idClaims = claims(idToken), userId = user(idClaims)
  if (!userId) return failure('MISSING_USER')
  const accessUser = user(accessClaims)
  if (accessUser !== undefined && accessUser !== userId) return failure('IDENTITY_MISMATCH')
  // A present-but-malformed account claim is not a missing account and must not be repaired.
  const account = auth(accessClaims).chatgpt_account_id
  if (account !== undefined && account !== null && account !== '') return failure('INVALID_TOKEN')
  if (previous !== undefined) {
    if (!identifier(previous.accountId)) return failure('INVALID_PREVIOUS')
    const oldAccess = claims(previous.access), oldId = claims(previous.idToken)
    if (auth(oldAccess).chatgpt_account_id !== previous.accountId || user(oldId) !== userId || (user(oldAccess) !== undefined && user(oldAccess) !== userId)) return failure('IDENTITY_MISMATCH')
  }
  const expiresIn = raw.expires_in, now = Date.now()
  if (typeof expiresIn !== 'number' || !Number.isFinite(expiresIn) || expiresIn <= 0) return failure('INVALID_EXPIRY')
  let expires = now + expiresIn * 1000
  if (!Number.isFinite(expires) || expires <= now || expires > Number.MAX_SAFE_INTEGER) return failure('INVALID_EXPIRY')
  if (accessClaims.exp !== undefined) {
    if (typeof accessClaims.exp !== 'number' || !Number.isFinite(accessClaims.exp) || accessClaims.exp * 1000 <= now || accessClaims.exp * 1000 > Number.MAX_SAFE_INTEGER) return failure('INVALID_EXPIRY')
    expires = Math.min(expires, accessClaims.exp * 1000)
  }
  return { access, refresh, idToken, userId, idClaims, expires }
}
async function jsonResponse(response: Response): Promise<unknown> {
  if (!response.ok) throw Object.assign(new Error('Native Codex workspace request was rejected.'), { code: 'OAUTH_WORKSPACE_HTTP', status: response.status, phase: 'workspace' })
  try { return await response.json() } catch { return failure('INVALID_RESPONSE') }
}

/**
 * Only the legacy OAuth endpoint's response may enter this finalizer. Valid existing
 * Codex credentials take the unchanged strict path. Missing account identity stays
 * in memory until an explicit workspace exchange returns a real bound access JWT.
 */
export async function normalizeCodexTokenResponse(raw: unknown, options: {
  interaction?: ProviderAuthInteraction;
  previous?: OAuthCredential;
  signal: AbortSignal;
  requestFetch: typeof globalThis.fetch;
}): Promise<OAuthCredential> {
  const { signal, requestFetch, previous, interaction } = options
  signal.throwIfAborted()
  // Reject known modern grants before ANY legacy request, even when an incidental JWT claim exists.
  if ((record(raw) && ((typeof raw.scope === 'string' && raw.scope.split(/\s+/).includes(DIRECT_SCOPE)) || raw.clientId !== undefined || raw.scopes !== undefined)) || previous?.clientId !== undefined || previous?.scopes !== undefined) return failure('WRONG_GRANT')
  try { return parseTokenResponse(raw, { previous }) } catch (error) {
    if (!record(error) || error.code !== 'OAUTH_TOKEN_MISSING_ACCOUNT') throw error
  }
  const pending = provisional(raw, previous)
  const requestSignal = () => AbortSignal.any([signal, AbortSignal.timeout(15000)])
  const accounts = parseCodexWorkspaces(await jsonResponse(await requestFetch(CODEX_ACCOUNTS_URL, {
    method: 'GET', redirect: 'error', headers: { authorization: `Bearer ${pending.access}`, accept: 'application/json', 'cache-control': 'no-store', 'user-agent': 'dsh-openai-codex' }, signal: requestSignal(),
  })))
  signal.throwIfAborted()
  let selected: string
  if (previous !== undefined) {
    // Refresh restoration is bound to the previously selected account, never a default or first item.
    if (!accounts.some(account => account.id === previous.accountId)) return failure('PREVIOUS_UNAVAILABLE')
    selected = previous.accountId as string
  } else {
    if (!interaction) return failure('SELECTION_REQUIRED')
    const answer = await interaction.prompt({ type: 'select', message: 'Select ChatGPT workspace', options: accounts.map(account => ({ id: `workspace:${account.id}`, label: account.label })) })
    signal.throwIfAborted()
    const chosen = accounts.find(account => `workspace:${account.id}` === answer)
    if (!chosen) return failure('INVALID_SELECTION')
    selected = chosen.id
  }
  signal.throwIfAborted()
  const exchanged = await jsonResponse(await requestFetch(CODEX_WORKSPACE_TOKEN_URL, {
    method: 'POST', redirect: 'error', headers: { authorization: `Bearer ${pending.access}`, 'content-type': 'application/json', accept: 'application/json', 'user-agent': 'dsh-openai-codex' },
    body: JSON.stringify({ workspace_id: selected }), signal: requestSignal(),
  }))
  signal.throwIfAborted()
  if (!record(exchanged) || !nonempty(exchanged.access_token)) return failure('INVALID_RESPONSE')
  const accessClaims = claims(exchanged.access_token)
  if (auth(accessClaims).chatgpt_account_id !== selected || user(accessClaims) !== pending.userId) return failure('IDENTITY_MISMATCH')
  // Workspace exchange does not renew the grant. Never invent a fresh lifetime.
  let expires = pending.expires
  if (accessClaims.exp !== undefined) {
    if (typeof accessClaims.exp !== 'number' || !Number.isFinite(accessClaims.exp) || accessClaims.exp <= 0 || accessClaims.exp * 1000 > Number.MAX_SAFE_INTEGER) return failure('INVALID_EXPIRY')
    expires = Math.min(expires, accessClaims.exp * 1000)
  }
  if (expires <= Date.now()) return failure('INVALID_EXPIRY')
  const email = pending.idClaims.email
  return { type: 'oauth', access: exchanged.access_token, refresh: pending.refresh, expires, accountId: selected, idToken: pending.idToken, ...(nonempty(email) ? { email } : {}) }
}
