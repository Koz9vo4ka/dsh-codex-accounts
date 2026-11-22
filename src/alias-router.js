/** Keep the durable DSH account route distinct from Codex's internal wire provider. */
export const INNER_PROVIDER = 'openai-codex';
import { isNativeCheckpoint } from './checkpoint-recovery.js';

/** The outer adapter restores actual checkpoints before this last safety gate.
 * A marker mentioned in source code or ordinary conversation is not a checkpoint.
 */
function rejectNativeCheckpoint(options) {
  if (options.messages.some(isNativeCheckpoint)) {
    throw new Error('Native checkpoint history must be restored before switching accounts. No request was sent.');
  }
}

/**
 * Detach, never mutate frozen session history. A slot can be reauthenticated
 * with a different account, so even this route's native state is not reusable.
 * v1 deliberately uses provider-neutral text/tool replay for ALL assistants.
 */
export function innerOptions(options, id, innerProvider = INNER_PROVIDER) {
  if (options.provider !== id) throw new Error('Account adapter received a different provider route');
  rejectNativeCheckpoint(options);
  return {
    ...options,
    provider: innerProvider,
    messages: options.messages.map(message => {
      if (message.role !== 'assistant') return message;
      const source = message.source;
      // Text and tool-call ids/arguments remain authoritative. Drop encrypted
      // reasoning, response ids and signatures regardless of provider identity.
      if (source.replayState === undefined) return message;
      const { replayState: _nativeReplay, ...safeSource } = source;
      return { ...message, source: safeSource };
    }),
  };
}

async function* outerStream(stream) {
  for await (const chunk of stream) {
    if (chunk.type === 'finish' && chunk.replayState !== undefined) {
      const { replayState: _nativeReplay, ...safeChunk } = chunk;
      yield safeChunk;
    } else yield chunk;
  }
}

/** Full current LlmAdapter facade. Each instance owns exactly one immutable account route. */
export function createAliasRouter(inner, id, label, innerProvider = INNER_PROVIDER) {
  const check = provider => {
    if (provider !== id) throw new Error('Account adapter received a different provider route');
  };
  const modelInfo = model => ({ ...model, provider: id });
  return {
    providerInfo(provider) { check(provider); return { ...inner.providerInfo(innerProvider), id, name: label }; },
    providerRetryPolicy(provider) { check(provider); return inner.providerRetryPolicy(innerProvider); },
    imageRequestPricing(provider, model) { check(provider); return inner.imageRequestPricing(innerProvider, model); },
    imageRequestTarget(provider, model, image) { check(provider); return inner.imageRequestTarget(innerProvider, model, image); },
    async listModels(provider) { check(provider); return (await inner.listModels(innerProvider)).map(modelInfo); },
    async resolveModel(provider, model, signal) { check(provider); return modelInfo(await inner.resolveModel(innerProvider, model, signal)); },
    async prepareCall(provider, model, signal) {
      check(provider);
      const prepared = await inner.prepareCall(innerProvider, model, signal);
      return {
        model: modelInfo(prepared.model),
        // Capture this prepared generation, rather than calling inner.stream again.
        stream: options => outerStream(prepared.stream(innerOptions(options, id, innerProvider))),
      };
    },
    stream(options) { return outerStream(inner.stream(innerOptions(options, id, innerProvider))); },
  };
}
