import { validateCredential } from './credential-store.js';

/** Do not replace a working modern grant until native OAuth AND WHAM have succeeded. */
export async function stageNativeLogin(interaction, target, login, readUsage, requestFetch) {
  let credential; let pending = Promise.resolve();
  const staging = {
    async read(provider) { return provider === 'openai-codex' && credential ? structuredClone(credential) : undefined; },
    async list() { return credential ? [{ providerId: 'openai-codex', type: 'oauth' }] : []; },
    async modify(provider, change) {
      if (provider !== 'openai-codex') throw new Error('Credential provider mismatch');
      let result;
      pending = pending.catch(() => {}).then(async () => {
        interaction.signal.throwIfAborted();
        const candidate = await change(credential ? structuredClone(credential) : undefined);
        if (candidate !== undefined) credential = validateCredential(candidate);
        result = credential ? structuredClone(credential) : undefined;
      });
      await pending; return result;
    },
    async delete() { throw new Error('Staged login cannot delete credentials'); },
  };
  try {
    await login(interaction, staging, requestFetch);
    interaction.signal.throwIfAborted();
    if (!credential) throw new Error('Missing staged native grant');
    interaction.notify({ type: 'account-login-stage', stage: 'quota-verification' });
    const usage = await readUsage(staging, requestFetch);
    const hasQuota = usage?.rateLimits?.some(limit => Array.isArray(limit.windows) && limit.windows.length > 0) || usage?.credits !== undefined || usage?.individualLimit !== undefined;
    if (!hasQuota) throw Object.assign(new Error('Native Codex quota response did not contain supported limits'), { code: 'OAUTH_NATIVE_QUOTA_UNAVAILABLE' });
    interaction.signal.throwIfAborted();
    await target.modify('openai-codex', current => {
      if (current !== undefined) throw new Error('already signed in');
      return credential;
    });
  } finally { credential = undefined; }
}

/** The old grant remains explicit compatibility mode, never an error fallback for a native request. */
export function createAccountMigration(native, modern, onModelsChanged = () => {}) {
  const transitions = new Map(); let disposed = false;
  async function mode(id, activeOnly = false) {
    const unavailable = () => disposed || transitions.has(id);
    if (unavailable()) {
      if (activeOnly) return undefined;
      throw new Error('Account operation in progress');
    }
    const visible = selected => activeOnly && unavailable() ? undefined : selected;
    const entry = native.get(id);
    if (entry.rollbackFailed) {
      if (await modern.get(id).store.read('openai')) return visible('chatgpt');
      if (activeOnly) return undefined;
      throw new Error('Account cancellation requires cleanup');
    }
    const credential = await entry.store.read('openai-codex');
    if (credential && !entry.operation?.newLogin) return visible('codex');
    if (await modern.get(id).store.read('openai')) return visible('chatgpt');
    if (activeOnly) return undefined;
    if (entry.operation?.newLogin) throw new Error('Native account sign-in has not committed');
    return 'codex';
  }
  function notify(id) {
    if (!disposed) onModelsChanged(native.get(id).provider);
  }
  async function binding(id) {
    const initial = { codex: native.get(id).generation, chatgpt: modern.get(id).generation };
    const selected = await mode(id), entry = (selected === 'codex' ? native : modern).get(id);
    const provider = selected === 'codex' ? 'openai-codex' : 'openai';
    const version = await entry.store.readGrantVersion(provider);
    const result = { mode: selected, generation: initial[selected], version };
    await assertBinding(id, result);
    return result;
  }
  async function assertBinding(id, captured) {
    if (disposed || transitions.has(id)) throw new Error('Account changed; prepare a new request');
    const entry = (captured.mode === 'codex' ? native : modern).get(id);
    if (entry.generation !== captured.generation || entry.rollbackFailed || (captured.mode === 'codex' && entry.operation?.newLogin)) throw new Error('Account changed; prepare a new request');
    const version = await entry.store.readGrantVersion(captured.mode === 'codex' ? 'openai-codex' : 'openai');
    if (version !== captured.version || entry.generation !== captured.generation || disposed || transitions.has(id)) throw new Error('Account changed; prepare a new request');
  }
  async function status(id, includeChallenge = true) {
    const n = await native.status(id, includeChallenge);
    if (n.status === 'signed-in') return n;
    const m = await modern.status(id, false);
    const oldActive = m.status === 'signed-in';
    if (n.status === 'signing-in') return { ...n, authMode: oldActive ? 'chatgpt' : 'codex', fallbackActive: oldActive, migrationTarget: 'codex' };
    if (oldActive) return { ...m, fallbackActive: true, ...(n.error ? { error: n.error, errorCode: n.errorCode, stage: n.stage, ...(n.identityHints ? { identityHints: n.identityHints } : {}), migrationStatus: 'error' } : {}) };
    return n;
  }
  return {
    accounts: native.accounts, mode, binding, assertBinding, status,
    modelMode: id => mode(id, true),
    async list(includeChallenge = true) { return { accounts: await Promise.all([...native.accounts.keys()].map(id => status(id, includeChallenge))), originalProvider: 'openai-codex', version: '0.3.4' }; },
    signIn(id, method = 'browser') {
      if (transitions.has(id)) throw new Error('Account operation in progress');
      const entry = native.get(id);
      const previous = entry.operation;
      const challenge = native.signIn(id, method);
      // A credential-write event may run while the login is still provisional.
      if (entry.operation !== previous) void entry.operation.done.then(() => notify(id)).catch(() => {});
      return challenge;
    },
    selectWorkspace: (id, choice, attemptId) => native.selectWorkspace(id, choice, attemptId),
    cancel: id => native.cancel(id).finally(() => notify(id)),
    logout(id) {
      if (transitions.has(id)) return transitions.get(id);
      // Explicit slot logout clears its retained migration grant too; never the original provider.
      const task = Promise.resolve().then(async () => { await native.logout(id); await modern.logout(id); return { ok: true }; }).finally(() => { if (transitions.get(id) === task) { transitions.delete(id); notify(id); } });
      transitions.set(id, task);
      return task;
    },
    async usage(id) { return (await mode(id)) === 'codex' ? native.usage(id) : modern.usage(id); },
    async dispose() { disposed = true; await Promise.all([native.dispose(), modern.dispose()]); },
  };
}
