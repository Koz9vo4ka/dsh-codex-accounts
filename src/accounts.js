import { INNER_PROVIDER } from './credential-store.js';
import { randomUUID } from 'node:crypto';
import { authFailure } from './auth-errors.js';

export const DEFAULT_ACCOUNTS = [2, 3, 4].map(n => ({ id: `account-${n}`, label: `Codex ${n}` }));
export function validateAccounts(accounts) {
  if (!Array.isArray(accounts) || accounts.length < 1 || accounts.length > 12) throw new Error('Configure 1–12 additional accounts');
  const seen = new Set();
  return accounts.map(account => {
    if (!account || !/^[a-z][a-z0-9-]{0,39}$/.test(account.id) || seen.has(account.id)) throw new Error('Account ids must be unique lowercase identifiers');
    if (typeof account.label !== 'string' || !account.label.trim() || account.label.length > 60) throw new Error('Account label must contain 1–60 characters');
    seen.add(account.id);
    return { id: account.id, label: account.label.trim(), provider: `codex-${account.id}` };
  });
}
export function validChallenge(event) {
  if (event.type === 'auth_url') {
    const url = new URL(event.url);
    if (url.protocol !== 'https:' || url.hostname !== 'auth.openai.com' || url.username || url.password || (url.port && url.port !== '443')) throw new Error('Invalid OpenAI browser challenge');
    return { method: 'browser', url: url.href };
  }
  if (event.type !== 'device_code') return undefined;
  const url = new URL(event.verificationUri);
  if (url.protocol !== 'https:' || url.hostname !== 'auth.openai.com' || url.username || url.password || (url.port && url.port !== '443') || typeof event.userCode !== 'string' || !/^[A-Za-z0-9-]{3,40}$/.test(event.userCode)) throw new Error('Invalid OpenAI device challenge');
  return { verificationUri: url.href, userCode: event.userCode };
}
/** Errors crossing the UI boundary are intentionally fixed, never raw OAuth responses. */
export class AccountManager {
  constructor(accounts, { createStore, login, readUsage, innerProvider = INNER_PROVIDER, authMode = 'codex', challengeTimeoutMs = 30000, loginTimeoutMs = 16 * 60000 }) {
    this.login = login; this.readUsage = readUsage; this.innerProvider = innerProvider; this.authMode = authMode;
    this.challengeTimeoutMs = challengeTimeoutMs; this.loginTimeoutMs = loginTimeoutMs;
    this.disposed = false;
    this.accounts = new Map(validateAccounts(accounts).map(meta => [meta.id, { ...meta, store: createStore(meta.id), generation: 0, operation: undefined, error: undefined, usageCache: undefined }]));
  }
  get(id) { const entry = this.accounts.get(id); if (!entry) throw new Error('Unknown account'); return entry; }
  async status(id, includeChallenge = true) {
    const entry = this.get(id);
    const credential = await entry.store.read(this.innerProvider);
    return {
      id: entry.id, label: entry.label, provider: entry.provider, authMode: this.authMode, revision: entry.generation,
      status: entry.operation ? 'signing-in' : entry.rollbackOwner ? 'error' : credential ? 'signed-in' : entry.error ? 'error' : 'signed-out',
      ...(typeof credential?.email === 'string' ? { email: credential.email } : {}),
      ...(entry.error ? { error: entry.error, errorCode: entry.errorCode, stage: entry.stage, ...(entry.errorHints ? { identityHints: entry.errorHints } : {}) } : {}),
      ...(includeChallenge && entry.operation?.challenge ? { challenge: entry.operation.challenge } : {}),
      ...(entry.usageCache?.value ? { usage: entry.usageCache.value } : {}),
    };
  }
  async list(includeChallenge = true) { return { accounts: await Promise.all([...this.accounts.keys()].map(id => this.status(id, includeChallenge))), originalProvider: INNER_PROVIDER, version: '0.3.4' }; }
  async signIn(id, method = this.authMode === 'chatgpt' ? 'browser' : 'device_code') {
    if (this.authMode === 'chatgpt' && method !== 'browser') throw new Error('Use Sign in with ChatGPT');
    if (!['browser', 'device_code'].includes(method)) throw new Error('Unsupported sign-in method');
    if (this.disposed) throw new Error('Account manager stopped');
    const entry = this.get(id);
    if (entry.transition || entry.rollbackFailed) throw new Error('Account operation in progress');
    if (entry.operation) {
      if (entry.operation.method !== method) throw new Error('Cancel the pending sign-in before changing method');
      return entry.operation.challengePromise;
    }
    if (method === 'browser' && [...this.accounts.values()].some(account => account.operation?.method === 'browser')) throw new Error('Complete or cancel the other browser sign-in first');
    // Claim the slot before the first await so two requests cannot start two flows.
    const controller = new AbortController();
    let resolveChallenge, rejectChallenge;
    const challengePromise = new Promise((resolve, reject) => { resolveChallenge = resolve; rejectChallenge = reject; });
    // Attach a handler immediately, including when cancellation precedes the caller's await.
    challengePromise.catch(() => {});
    const op = { id: randomUUID(), newLogin: false, controller, method, challengePromise, challenge: undefined, done: undefined };
    entry.generation++; entry.usageCache = undefined;
    entry.operation = op; entry.error = undefined; entry.errorCode = undefined; entry.errorHints = undefined; entry.stage = method === 'browser' ? 'browser-authorization' : 'device-code';
    const challengeTimer = setTimeout(() => controller.abort(new Error('challenge timeout')), this.challengeTimeoutMs);
    const loginTimer = setTimeout(() => controller.abort(new Error('login timeout')), this.loginTimeoutMs);
    challengeTimer.unref?.(); loginTimer.unref?.();
    controller.signal.addEventListener('abort', () => rejectChallenge(new Error('Sign-in cancelled or timed out')), { once: true });
    const store = entry.store;
    const gatedStore = {
      read: provider => store.read(provider), list: () => store.list(),
      delete: () => { throw new Error('Login cannot delete credentials'); },
      modify: async (provider, fn) => {
        const result = await store.modify(provider, async current => {
          controller.signal.throwIfAborted();
          entry.stage = 'credential-save';
          const next = await fn(current);
          controller.signal.throwIfAborted();
          return next;
        }, { owner: op.id });
        // Persistence can finish AFTER cancellation, despite the callback's guards.
        // The operation catch performs an atomic owner-scoped rollback in that case.
        controller.signal.throwIfAborted();
        return result;
      },
    };
    op.done = Promise.resolve().then(async () => {
      if (await store.read(this.innerProvider)) throw new Error('already signed in');
      op.newLogin = true;
      controller.signal.throwIfAborted();
      await this.login({
        signal: controller.signal,
        prompt: async prompt => {
          if (prompt.type === 'select' && Array.isArray(prompt.options) && prompt.options.length && prompt.options.every(option => typeof option.id === 'string' && option.id.startsWith('workspace:'))) {
            controller.signal.throwIfAborted();
            if (prompt.options.length > 200 || prompt.options.some(option => typeof option.label !== 'string' || option.id.length > 300)) throw new Error('Invalid workspace choices');
            const options = prompt.options.map(option => ({ id: option.id, label: option.label.slice(0, 160) }));
            entry.stage = 'workspace-selection';
            op.challenge = { method: 'workspace', options, attemptId: op.id };
            return new Promise((resolve, reject) => {
              const abort = () => reject(controller.signal.reason);
              controller.signal.addEventListener('abort', abort, { once: true });
              op.workspace = { options, resolve(choice) {
                controller.signal.removeEventListener('abort', abort);
                op.workspace = undefined;
                op.challenge = { method: 'workspace', options, attemptId: op.id, submitted: true };
                resolve(choice);
              } };
            });
          }
          if (prompt.type === 'select') return method;
          if (method === 'browser' && prompt.type === 'manual_code') {
            const signal = prompt.signal ?? controller.signal;
            signal.throwIfAborted();
            return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
          }
          throw new Error('Interactive OAuth prompt not supported');
        },
        notify: event => {
          if (controller.signal.aborted) return;
          if (event.type === 'account-login-stage') {
            if (['device-code', 'authorization', 'token-exchange', 'token-refresh', 'workspace-discovery', 'workspace-exchange', 'quota-verification'].includes(event.stage)) entry.stage = event.stage;
            return;
          }
          const challenge = validChallenge(event);
          if (!challenge) return;
          op.challenge = challenge; clearTimeout(challengeTimer); resolveChallenge(challenge);
        },
      }, gatedStore);
      controller.signal.throwIfAborted();
      if (!op.challenge) throw new Error('Missing authorization challenge');
      entry.usageCache = undefined;
    }).catch(async error => {
      if (op.newLogin) {
        try { await store.clearOwned(this.innerProvider, op.id); }
        catch {
          entry.rollbackFailed = true; entry.rollbackOwner = op.id;
        }
      }
      const failure = entry.rollbackFailed
        ? { code: 'OAUTH_ROLLBACK_FAILED', stage: 'credential-save', message: 'Не удалось безопасно отменить сохранение входа. Повторите отмену или выход из аккаунта.' }
        : controller.signal.aborted
          ? { code: 'OAUTH_CANCELLED', stage: entry.stage, message: 'Вход отменён или истекло время ожидания. Повторите вход.' }
          : authFailure(error, entry.stage);
      entry.errorCode = failure.code; entry.stage = failure.stage; entry.errorHints = failure.hints;
      entry.error = `${failure.message} [${failure.code}]`;
      rejectChallenge(new Error(entry.error));
    }).finally(() => {
      clearTimeout(challengeTimer); clearTimeout(loginTimer);
      if (entry.operation === op) entry.operation = undefined;
    });
    return challengePromise;
  }
  async selectWorkspace(id, choice, attemptId) {
    const operation = this.get(id).operation;
    if (!operation?.workspace || operation.controller.signal.aborted || typeof attemptId !== 'string' || attemptId !== operation.id || typeof choice !== 'string' || !operation.workspace.options.some(option => option.id === choice)) throw new Error('No matching pending workspace choice');
    operation.workspace.resolve(choice);
    return { ok: true };
  }
  transition(id, removeCredential) {
    const entry = this.get(id);
    const previous = entry.transition ?? Promise.resolve();
    entry.generation++; entry.usageCache = undefined;
    entry.operation?.controller.abort();
    const task = previous.catch(() => {}).then(async () => {
      const op = entry.operation;
      op?.controller.abort(); await op?.done;
      if (removeCredential) {
        await entry.store.delete(this.innerProvider);
        entry.usageCache = undefined;
        entry.rollbackFailed = false; entry.rollbackOwner = undefined;
      } else if (entry.rollbackFailed) {
        try { await entry.store.clearOwned(this.innerProvider, entry.rollbackOwner); }
        catch { throw Object.assign(new Error('Could not safely roll back account sign-in. Retry cancel or logout.'), { code: 'OAUTH_ROLLBACK_FAILED' }); }
        entry.rollbackFailed = false; entry.rollbackOwner = undefined;
      }
      entry.error = undefined;
      return { ok: true };
    });
    const settled = task.finally(() => { if (entry.transition === settled) entry.transition = undefined; });
    entry.transition = settled;
    return settled;
  }
  cancel(id) { return this.transition(id, false); }
  logout(id) { return this.transition(id, true); }
  async usage(id) {
    const entry = this.get(id);
    if (entry.operation || entry.transition || entry.rollbackFailed) throw new Error('Wait for account operation to finish');
    const generation = entry.generation;
    if (!await entry.store.read(this.innerProvider)) throw new Error('Account is signed out');
    if (this.disposed || entry.transition || entry.generation !== generation) throw new Error('Account changed during quota request');
    if (entry.usageCache && Date.now() < entry.usageCache.expires) return entry.usageCache.request;
    const cache = { expires: Date.now() + 15000, request: undefined, value: undefined };
    cache.request = this.readUsage(entry.store).then(value => {
      if (this.disposed || entry.generation !== generation) throw new Error('Account changed during quota request');
      cache.value = value; return value;
    }).catch(() => { if (entry.usageCache === cache) entry.usageCache = undefined; throw new Error('Cannot read quota. Retry or reconnect this account.'); });
    entry.usageCache = cache;
    return cache.request;
  }
  async dispose() { this.disposed = true; await Promise.all([...this.accounts.keys()].map(id => this.cancel(id))); }
}
