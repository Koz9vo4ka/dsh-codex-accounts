/** Modern ChatGPT direct-token contract; never reinterpret legacy Codex tokens. */
import type { OAuthCredential } from '@earendil-works/pi-ai'
export const CHATGPT_DIRECT_SCOPE = 'chatgpt.tokens.use.direct'
export const CHATGPT_EXPIRY_MARGIN_MS = 3 * 60 * 1000

export function chatGPTAuthError(code: string, message: string, phase?: string): Error {
  return Object.assign(new Error(message), { code, ...(phase === undefined ? {} : { phase }) })
}
export function validateChatGPTClientId(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || /[\u0000-\u001f\u007f]/.test(value) || value === 'dynamic_agent_client') {
    throw chatGPTAuthError('OAUTH_CHATGPT_INVALID_CLIENT', 'ChatGPT OAuth did not provide a valid issued client ID.')
  }
  return value
}

/** Mirrors pi-ai 1.4.0 modern response schema and its three-minute expiry margin. */
export function parseChatGPTTokenResponse(
  raw: unknown,
  clientId: string,
  options: { initial?: boolean; now?: number } = {},
): OAuthCredential {
  const phase = options.initial ? 'exchange' : 'refresh'
  const fail = (suffix: string, detail: string): never => {
    throw chatGPTAuthError(`OAUTH_CHATGPT_${suffix}`, `ChatGPT OAuth token ${phase} returned ${detail}.`, phase)
  }
  const issuedClientId = validateChatGPTClientId(clientId)
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return fail('INVALID_RESPONSE', 'invalid fields')
  const token = raw as Record<string, unknown>
  const string = (value: unknown, suffix: string, detail: string): string => {
    if (typeof value !== 'string' || !value.trim()) return fail(suffix, detail)
    return value
  }
  const access = string(token.access_token, 'MISSING_ACCESS', 'no usable access token')
  const refresh = string(token.refresh_token, 'MISSING_REFRESH', 'no usable refresh token')
  const scope = string(token.scope, 'MISSING_SCOPE', 'no scope grant')
  const scopes = [...new Set(scope.trim().split(/\s+/))]
  if (!scopes.includes(CHATGPT_DIRECT_SCOPE)) return fail('MISSING_DIRECT_SCOPE', 'no direct subscription scope')
  if (options.initial) string(token.id_token, 'MISSING_ID', 'no ID token')
  const now = options.now ?? Date.now()
  if (typeof token.expires_in !== 'number' || !Number.isFinite(token.expires_in) || token.expires_in <= 0 || !Number.isFinite(now)) return fail('INVALID_EXPIRY', 'invalid expiry')
  const actualExpires = now + token.expires_in * 1000
  const expires = actualExpires - CHATGPT_EXPIRY_MARGIN_MS
  if (!Number.isFinite(expires) || actualExpires <= now || expires <= 0 || actualExpires > Number.MAX_SAFE_INTEGER) return fail('INVALID_EXPIRY', 'invalid expiry')
  return { type: 'oauth', access, refresh, expires, clientId: issuedClientId, scopes }
}
