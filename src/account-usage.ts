import { createModels } from '@earendil-works/pi-ai';
import type { CredentialStore } from '@earendil-works/pi-ai';
import { parseOpenAICodexUsage, OPENAI_CODEX_USAGE_URL } from 'dsh-codex';
import { openaiCodexProvider } from '../vendor/dsh-codex/oauth-provider.ts';

/** Uses the same corrected refresh implementation as this account's model adapter. */
export async function accountUsage(store: CredentialStore, requestFetch: typeof globalThis.fetch) {
  const models = createModels({ credentials: store });
  models.setProvider(openaiCodexProvider(requestFetch));
  const auth = await models.getAuth('openai-codex');
  const credential = await store.read('openai-codex');
  const access = auth?.auth.apiKey;
  const accountId = credential?.type === 'oauth' ? credential.accountId : undefined;
  if (!access || typeof accountId !== 'string' || !accountId) throw new Error('Account is signed out');
  const response = await requestFetch(OPENAI_CODEX_USAGE_URL, {
    method: 'GET', redirect: 'error',
    headers: { authorization: `Bearer ${access}`, 'chatgpt-account-id': accountId, accept: 'application/json', 'cache-control': 'no-store', 'user-agent': 'dsh-codex-accounts' },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`Codex quota request failed (HTTP ${response.status})`);
  let value: unknown;
  try { value = await response.json(); } catch { throw new Error('Invalid quota response'); }
  return parseOpenAICodexUsage(value);
}
