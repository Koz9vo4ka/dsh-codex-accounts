import { createModels } from '@earendil-works/pi-ai';
import type { CredentialStore, Provider } from '@earendil-works/pi-ai';
import type { AttachmentStore } from '@deepseek-ai/dsh-attachment';
import { resolveRetryPolicy } from '@deepseek-ai/dsh-llm';
import type { LlmAdapter } from '@deepseek-ai/dsh-llm';
import { PiAiAdapter } from '@deepseek-ai/dsh-llm-pi-ai';
import type { ResolvedPiAiProviderProfile } from '@deepseek-ai/dsh-llm-pi-ai';
import { createChatGPTProvider } from './chatgpt-oauth.ts';
import { createAliasRouter } from './alias-router.js';

export interface AccountAdapterOptions {
  id: string;
  label: string;
  credentials: CredentialStore;
  resolveAttachments: () => AttachmentStore | undefined;
  requestFetch?: typeof globalThis.fetch;
}
const MODEL_ORDER = ['gpt-6-astra', 'gpt-6-sol', 'gpt-6-luna', 'gpt-6.1-sol', 'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna'];
// Never discover an API key or another account from environment/files.
const authContext = { async env() { return undefined; }, async fileExists() { return false; } };

/** Modern Sign in with ChatGPT + native Responses API, one store per durable alias. */
export function createAccountAdapter(options: AccountAdapterOptions): LlmAdapter {
  if (!/^codex-[a-z0-9][a-z0-9-]{0,63}$/.test(options.id)) throw new Error('Account provider id must be codex-<stable-id>');
  if (typeof options.label !== 'string' || !options.label.trim()) throw new Error('Account provider label is required');
  const upstream = createChatGPTProvider(options.requestFetch);
  const catalogue = upstream.getModels().filter(model => model.type === 'chat' && MODEL_ORDER.includes(model.id))
    .sort((a, b) => MODEL_ORDER.indexOf(a.id) - MODEL_ORDER.indexOf(b.id));
  const provider: Provider = {
    ...upstream,
    getModels: () => catalogue,
    streamSimple(model, context, streamOptions) {
      return upstream.streamSimple(model, context, { ...streamOptions, ...(options.requestFetch ? { fetch: options.requestFetch } : {}) });
    },
    auth: {
      ...upstream.auth,
      // The generic DSH adapter passes this slot's resolved OAuth bearer as an
      // explicit request credential. No env/API-key discovery is allowed.
      apiKey: { name: 'ChatGPT OAuth bearer', async resolve({ credential }) {
        const apiKey = credential?.key;
        return typeof apiKey === 'string' && apiKey ? { auth: { apiKey }, source: 'OAuth' } : undefined;
      } },
    },
  };
  const auth = { credentials: options.credentials, authContext };
  const models = createModels(auth);
  models.setProvider(provider);
  const profile: ResolvedPiAiProviderProfile = {
    provider: 'openai', displayName: options.label,
    streamIdleTimeoutMs: 300000,
    retryPolicy: resolveRetryPolicy({ mode: 'normal', maxRetries: 2 }, 'ChatGPT account retry policy'),
    configuredMaxTokens: new Map(), modelErrors: new Map(), piProvider: provider,
  };
  const profiles = new Map([['openai', profile]]);
  const inner = new PiAiAdapter({
    profiles: () => profiles,
    auth,
    resolveApiKey: async () => (await models.getAuth('openai'))?.auth.apiKey,
    resolveAttachments: options.resolveAttachments,
  });
  return createAliasRouter(inner, options.id, options.label, 'openai') as LlmAdapter;
}
