import type { LlmAdapter } from '@deepseek-ai/dsh-llm';
import type { AccountAdapterOptions } from './alias-adapter.ts';
import { createOpenAICodexAdapter, createOpenAICodexModelProvider } from '../vendor/dsh-codex/adapter.ts';
import { createAliasRouter } from './alias-router.js';

/** dsh-codex adapter and model catalogue, with a slot-owned credential store. */
export function createNativeAccountAdapter(options: AccountAdapterOptions & {
  visibleModels?: () => readonly string[];
  contextWindow?: () => number | null | undefined;
  fastModeDefault?: () => boolean;
  fastMode?: { isEnabled(sessionId: string | undefined): boolean };
}): LlmAdapter {
  const inner = createOpenAICodexAdapter(
    options.credentials,
    options.resolveAttachments,
    // Account-bound native replay is deliberately not shared across slot logins.
    () => ({ useWebSocketContextReuse: false, useNativeCompaction: false, useNativeCheckpointReplay: false }),
    options.fastMode,
    options.visibleModels,
    options.contextWindow,
    options.requestFetch,
    options.fastModeDefault ?? (() => false),
    createOpenAICodexModelProvider(options.requestFetch),
  );
  return createAliasRouter(inner, options.id, options.label) as LlmAdapter;
}
