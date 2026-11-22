import type { OAuthCredential } from '@earendil-works/pi-ai'
import { openaiCodexProvider as piOpenaiCodexProvider } from '@earendil-works/pi-ai/providers/openai-codex'
import { loginOpenAICodexDeviceCode } from './oauth-device-code.ts'
import { loginOpenAICodexBrowser } from './oauth-browser.ts'
import { normalizeCodexTokenResponse } from '../../src/codex-workspace.ts'

// Match pi-ai 0.85.1's Codex OAuth client and refresh grant. Keep login UI,
// cancellation, auth resolution and expiry scheduling owned by pi-ai.
const TOKEN_URL = 'https://auth.openai.com/oauth/token'
const CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann'

/** Full token response, unlike pi-ai's projection which discards id_token. */
export async function refreshOpenAICodexCredential(
  credential: OAuthCredential,
  signal: AbortSignal,
  requestFetch: typeof globalThis.fetch = globalThis.fetch,
): Promise<OAuthCredential> {
  signal.throwIfAborted()
  if (credential.clientId !== undefined || credential.scopes !== undefined) throw Object.assign(new Error('A modern direct grant cannot be used for native Codex OAuth.'), { code: 'OAUTH_WORKSPACE_WRONG_GRANT', phase: 'workspace' })
  const response = await requestFetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: credential.refresh, client_id: CLIENT_ID }),
    redirect: 'error',
    signal,
  })
  // Never include the token endpoint's response body in diagnostics.
  if (!response.ok) throw new Error(`OpenAI Codex token refresh failed (${response.status})`)
  let raw: unknown
  try { raw = await response.json() } catch { throw new Error('OpenAI Codex token refresh returned invalid JSON') }
  signal.throwIfAborted()
  return normalizeCodexTokenResponse(raw, { previous: credential, signal, requestFetch })
}

/** Provider-local OAuth override: no global fetch hook or dependency mutation. */
export function openaiCodexProvider(requestFetch?: typeof globalThis.fetch): ReturnType<typeof piOpenaiCodexProvider> {
  const provider = piOpenaiCodexProvider()
  const oauth = provider.auth.oauth!
  return {
    ...provider,
    auth: {
      ...provider.auth,
      oauth: {
        ...oauth,
        refresh: (credential, signal) => refreshOpenAICodexCredential(credential, signal, requestFetch),
        async login(interaction) {
          const transport = requestFetch ?? globalThis.fetch
          const method = await interaction.prompt({
            type: 'select',
            message: 'Select OpenAI Codex login method:',
            options: [
              { id: 'browser', label: 'Browser login' },
              { id: 'device_code', label: 'Device code login' },
            ],
          })
          // Both exchanges preserve full token metadata. Never force an eager
          // refresh or fall back to a flow accepting unvalidated pasted codes.
          const finalize = (raw: unknown) => normalizeCodexTokenResponse(raw, { interaction, signal: interaction.signal, requestFetch: transport })
          if (method === 'device_code') return loginOpenAICodexDeviceCode(interaction, transport, finalize)
          if (method === 'browser') return loginOpenAICodexBrowser(interaction, transport, finalize)
          throw new Error('Unknown OpenAI Codex login method')
        },
      },
    },
  }
}
