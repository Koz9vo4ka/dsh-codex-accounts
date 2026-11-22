/** pi-ai credential interface backed exclusively by DSH credential records. */
import { randomUUID } from 'node:crypto';
export const INNER_PROVIDER = 'openai-codex';
export function validateCredential(value) {
  if (!value || value.type !== 'oauth' || !Number.isFinite(value.expires) || value.expires <= 0)
    throw new Error('Invalid Codex OAuth credential');
  for (const name of ['access', 'refresh', 'accountId']) {
    if (typeof value[name] !== 'string' || !value[name]) throw new Error('Incomplete Codex OAuth credential');
  }
  for (const name of ['email', 'idToken']) {
    if (value[name] !== undefined && (typeof value[name] !== 'string' || !value[name])) throw new Error('Invalid optional Codex credential field');
  }
  const allowed = new Set(['type', 'access', 'refresh', 'expires', 'accountId', 'idToken', 'email']);
  if (Object.keys(value).some(key => !allowed.has(key))) throw new Error('Unsupported Codex credential fields');
  return structuredClone(value);
}
export function validateChatGPTCredential(value) {
  if (!value || value.type !== 'oauth' || !Number.isFinite(value.expires) || value.expires <= 0 || value.expires > Number.MAX_SAFE_INTEGER) throw new Error('Invalid ChatGPT OAuth credential');
  for (const key of ['access', 'refresh', 'clientId']) if (typeof value[key] !== 'string' || !value[key].trim()) throw new Error('Incomplete ChatGPT OAuth credential');
  if (!Array.isArray(value.scopes) || !value.scopes.includes('chatgpt.tokens.use.direct') || value.scopes.some(scope => typeof scope !== 'string' || !scope || /\s/.test(scope))) throw new Error('Invalid ChatGPT OAuth scope');
  const allowed = new Set(['type', 'access', 'refresh', 'expires', 'clientId', 'scopes']);
  if (Object.keys(value).some(key => !allowed.has(key))) throw new Error('Unsupported ChatGPT credential fields');
  return structuredClone(value);
}
export class AccountCredentialStore {
  constructor(credentials, key, { provider = INNER_PROVIDER, validate = validateCredential, version = 1 } = {}) { this.credentials = credentials; this.key = key; this.provider = provider; this.validate = validate; this.version = version; }
  decode(record) {
    if (record === undefined) return undefined;
    if (record.kind !== 'grant' || record.payload?.version !== this.version || (record.payload.owner !== undefined && (typeof record.payload.owner !== 'string' || !record.payload.owner || record.payload.owner.length > 128))) throw new Error('Invalid account credential record');
    if (record.payload.empty === true && record.payload.credential === undefined) return undefined;
    return this.validate(record.payload.credential);
  }
  async read(provider) {
    return provider === this.provider ? this.decode(await this.credentials.readRecord(this.key)) : undefined;
  }
  async list() { return await this.read(this.provider) ? [{ providerId: this.provider, type: 'oauth' }] : []; }
  /** Private stable grant identity, not an access/refresh token or public account field. */
  async readGrantVersion(provider) {
    this.assertProvider(provider);
    const record = await this.credentials.readRecord(this.key);
    const current = this.decode(record);
    return current ? record.payload.owner ?? (this.provider === 'openai' ? `client:${current.clientId}` : undefined) : undefined;
  }
  async modify(provider, fn, options = {}) {
    this.assertProvider(provider);
    if (options.owner !== undefined && (typeof options.owner !== 'string' || !options.owner || options.owner.length > 128)) throw new Error('Invalid grant owner');
    let result;
    await this.credentials.modifyRecord(this.key, async record => {
      const current = this.decode(record);
      if (options.owner !== undefined && current !== undefined && record.payload.owner !== options.owner) throw new Error('Account changed during sign-in');
      const candidate = await fn(current);
      result = candidate === undefined ? current : this.validate(candidate);
      // Existing unowned modern records retain their stable clientId identity across refresh.
      const owner = options.owner ?? (current === undefined ? randomUUID() : record.payload.owner);
      return candidate === undefined ? undefined : { kind: 'grant', payload: { version: this.version, credential: result, ...(owner === undefined ? {} : { owner }) } };
    });
    return result === undefined ? undefined : structuredClone(result);
  }
  /** Atomic compare-and-clear: cannot erase another login or a preexisting grant. */
  async clearOwned(provider, owner) {
    this.assertProvider(provider);
    if (typeof owner !== 'string' || !owner) throw new Error('Invalid grant owner');
    let cleared = false;
    await this.credentials.modifyRecord(this.key, record => {
      if (record?.kind !== 'grant' || record.payload?.version !== this.version || record.payload.owner !== owner || !this.decode(record)) return undefined;
      cleared = true;
      return { kind: 'grant', payload: { version: this.version, empty: true, owner } };
    });
    return cleared;
  }
  async delete(provider) { this.assertProvider(provider); await this.credentials.deleteRecord(this.key); }
  assertProvider(provider) { if (provider !== this.provider) throw new Error('Credential provider mismatch'); }
}
