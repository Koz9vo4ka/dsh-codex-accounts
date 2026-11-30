/** Resolve backend and grant generation per prepared call, never substitute another login. */
export function createMigratingAdapter(native, modern, resolveBinding, guards = {}) {
  let current = native;
  const assert = guards.assertBinding ?? (async () => {});
  const run = guards.runBound ?? ((_binding, action) => action());
  const choose = async () => {
    const value = await resolveBinding();
    const binding = typeof value === 'string' ? { mode: value } : value;
    current = binding.mode === 'chatgpt' ? modern : native;
    return { adapter: current, binding };
  };
  async function* boundStream(stream, options, binding) {
    await assert(binding);
    const portable = guards.prepareOptions ? await run(binding, () => guards.prepareOptions(options)) : options;
    // History reconstruction may await storage; a logout/re-login during that
    // work must not redirect a prepared request to replacement credentials.
    await assert(binding);
    const iterator = stream(portable)[Symbol.asyncIterator]();
    try {
      for (;;) {
        // Async request/auth work inherits the captured account context. Network
        // dispatch validates it again after any asynchronous credential reads.
        const next = await run(binding, () => iterator.next());
        if (next.done) return;
        yield next.value;
      }
    } finally { if (iterator.return) await run(binding, () => iterator.return()); }
  }
  return {
    providerInfo: (...args) => current.providerInfo(...args),
    providerRetryPolicy: (...args) => current.providerRetryPolicy(...args),
    imageRequestPricing: (...args) => current.imageRequestPricing(...args),
    imageRequestTarget: (...args) => current.imageRequestTarget(...args),
    async listModels(...args) {
      if (!guards.modelMode) return (await choose()).adapter.listModels(...args);
      const mode = await guards.modelMode();
      // Keep the adapter registered for saved conversations, but advertise no
      // models until this slot has a committed authorization.
      if (mode === undefined) return [];
      current = mode === 'chatgpt' ? modern : native;
      return current.listModels(...args);
    },
    async resolveModel(...args) { return (await choose()).adapter.resolveModel(...args); },
    async prepareCall(...args) {
      const { adapter, binding } = await choose();
      const prepared = await adapter.prepareCall(...args);
      await assert(binding);
      return { ...prepared, stream: options => boundStream(prepared.stream, options, binding) };
    },
    async *stream(options) {
      const { adapter, binding } = await choose();
      yield* boundStream(value => adapter.stream(value), options, binding);
    },
  };
}
