/** Device-login entry point sharing the adapter's account-safe OAuth implementation. */
import { createModels } from '@earendil-works/pi-ai'
import type { AuthInteraction, CredentialStore } from '@earendil-works/pi-ai'
import { openaiCodexProvider } from '../vendor/dsh-codex/oauth-provider.ts'

/** Persists only the selected independent store; never touches the original login. */
export async function loginAccount(
  interaction: AuthInteraction,
  store: CredentialStore,
  requestFetch?: typeof globalThis.fetch,
): Promise<void> {
  const models = createModels({ credentials: store })
  models.setProvider(openaiCodexProvider(requestFetch))
  await models.login('openai-codex', 'oauth', interaction)
}
