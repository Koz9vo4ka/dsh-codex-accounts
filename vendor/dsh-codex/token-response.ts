/** Account-safe OAuth token parsing. Never include token values or response bodies in errors. */
import type { OAuthCredential } from '@earendil-works/pi-ai'

type RecordValue = Record<string, unknown>
function record(value: unknown): value is RecordValue {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
function jwtClaims(token: string, fail: (detail: string) => never): RecordValue {
  try {
    const parts = token.split('.')
    if (parts.length !== 3 || !parts[1]) return fail('invalid token claims')
    const value: unknown = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
    if (record(value)) return value
  } catch { /* The fixed error below never contains source text. */ }
  return fail('invalid token claims')
}
function account(claims: RecordValue): unknown {
  const auth = claims['https://api.openai.com/auth']
  return record(auth) ? auth.chatgpt_account_id : undefined
}

/**
 * Initial exchange requires access + refresh tokens. Refresh can legitimately
 * omit refresh_token and id_token. Only retain old metadata for the SAME account.
 * JWT claims identify tokens returned by the HTTPS endpoint; this is not an
 * independent JWT signature verifier and never accepts caller-provided identity.
 */
export function parseTokenResponse(raw: unknown, options: { previous?: OAuthCredential; now?: number } = {}): OAuthCredential {
  const previous = options.previous
  const phase = previous === undefined ? 'exchange' : 'refresh'
  const codes: Record<string, string> = {
    'invalid fields': 'OAUTH_TOKEN_INVALID_RESPONSE',
    'missing access_token': 'OAUTH_TOKEN_MISSING_ACCESS',
    'invalid access_token': 'OAUTH_TOKEN_INVALID_ACCESS',
    'missing refresh_token': 'OAUTH_TOKEN_MISSING_REFRESH',
    'invalid refresh_token': 'OAUTH_TOKEN_INVALID_REFRESH',
    'missing id_token': 'OAUTH_TOKEN_INVALID_ID',
    'invalid id_token': 'OAUTH_TOKEN_INVALID_ID',
    'invalid stored id_token': 'OAUTH_TOKEN_INVALID_ID',
    'missing stored id_token': 'OAUTH_TOKEN_INVALID_ID',
    'missing account identity': 'OAUTH_TOKEN_MISSING_ACCOUNT',
    'inconsistent account identity': 'OAUTH_TOKEN_ACCOUNT_MISMATCH',
    'invalid expiry': 'OAUTH_TOKEN_INVALID_EXPIRY',
  }
  const fail = (detail: string, hints?: Record<string, boolean>): never => {
    throw Object.assign(new Error(`OpenAI Codex token ${phase} returned ${detail}`), {
      code: codes[detail] ?? 'OAUTH_TOKEN_INVALID_RESPONSE', phase,
      ...(hints === undefined ? {} : { hints }),
    })
  }
  if (!record(raw)) return fail('invalid fields')
  const nonempty = (value: unknown, field: string): string => {
    if (value === undefined) return fail(`missing ${field}`)
    if (typeof value !== 'string' || value.length === 0) return fail(`invalid ${field}`)
    return value
  }
  const access = nonempty(raw.access_token, 'access_token')
  const refresh = nonempty(raw.refresh_token === undefined ? previous?.refresh : raw.refresh_token, 'refresh_token')
  const now = options.now ?? Date.now()
  if (typeof raw.expires_in !== 'number' || !Number.isFinite(raw.expires_in) || raw.expires_in <= 0 || !Number.isFinite(now)) return fail('invalid expiry')
  const expires = now + raw.expires_in * 1000
  if (!Number.isFinite(expires) || expires <= now || expires > Number.MAX_SAFE_INTEGER) return fail('invalid expiry')
  const accessClaims = jwtClaims(access, () => fail('invalid access_token'))
  const accountId = account(accessClaims)
  if (typeof accountId !== 'string' || !accountId) {
    const hasIdToken = typeof raw.id_token === 'string' && raw.id_token.length > 0
    let idHasAccount = false
    if (hasIdToken) {
      try {
        const idAccount = account(jwtClaims(raw.id_token as string, () => { throw new Error('invalid ID token') }))
        idHasAccount = typeof idAccount === 'string' && idAccount.length > 0
      } catch { /* Hints contain booleans only, never parsed values or diagnostics. */ }
    }
    return fail('missing account identity', {
      hasIdToken, idHasAccount,
      accessHasAuthNamespace: Object.hasOwn(accessClaims, 'https://api.openai.com/auth'),
      accessHasAccount: false,
    })
  }
  if (previous !== undefined) {
    const priorTokenAccount = account(jwtClaims(previous.access, () => fail('invalid access_token')))
    const oldAccount = previous.accountId ?? priorTokenAccount
    if (typeof oldAccount !== 'string' || !oldAccount || oldAccount !== accountId || priorTokenAccount !== accountId) return fail('inconsistent account identity')
  }
  const checkedIdAccount = (claims: RecordValue): unknown => {
    const auth = claims['https://api.openai.com/auth']
    if (auth !== undefined && !record(auth)) return fail('invalid id_token')
    return account(claims)
  }
  let idToken: string | undefined
  let email: string | undefined
  if (raw.id_token !== undefined) {
    idToken = nonempty(raw.id_token, 'id_token')
    const claims = jwtClaims(idToken, () => fail('invalid id_token'))
    const idAccount = checkedIdAccount(claims)
    if (idAccount !== undefined && idAccount !== accountId) return fail('inconsistent account identity')
    if (typeof claims.email === 'string' && claims.email) email = claims.email
  } else if (previous !== undefined) {
    // Official workspace exchange retains the RAW ID token from the earlier
    // workspace. Its account metadata may be stale, but its USER must match both
    // the previous bound access token and this refresh. Never rewrite the JWT.
    if (previous.idToken !== undefined) {
      idToken = nonempty(previous.idToken, 'stored id_token')
      const idClaims = jwtClaims(idToken, () => fail('invalid id_token'))
      const idAccount = checkedIdAccount(idClaims)
      if (idAccount !== undefined && idAccount !== accountId) {
        const user = (value: RecordValue): unknown => {
          const auth = value['https://api.openai.com/auth']
          return record(auth) ? auth.chatgpt_user_id ?? auth.user_id : undefined
        }
        const oldIdUser = user(idClaims)
        const oldAccessUser = user(jwtClaims(previous.access, () => fail('invalid access_token')))
        const newAccessUser = user(accessClaims)
        if (typeof idAccount !== 'string' || !idAccount || typeof oldIdUser !== 'string' || !oldIdUser || oldIdUser !== oldAccessUser || oldIdUser !== newAccessUser) return fail('inconsistent account identity')
      }
    }
    if (typeof previous.email === 'string' && previous.email) email = previous.email
  }
  return {
    type: 'oauth', access, refresh, expires, accountId,
    ...(idToken === undefined ? {} : { idToken }),
    ...(email === undefined ? {} : { email }),
  }
}
