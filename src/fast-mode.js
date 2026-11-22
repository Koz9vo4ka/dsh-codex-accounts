/** Process-local overrides; never write global Codex preferences or credentials. */
export function validFastModeSession(value) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 256 && !/[\u0000-\u001f\u007f]/.test(value);
}
export const fastModeRevision = binding => JSON.stringify([binding.generation, binding.version ?? null]);
export class AccountFastModes {
  constructor(readDefault = () => false, capacity = 256) {
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 256) throw new Error('Invalid Fast Mode capacity');
    this.readDefault = readDefault; this.capacity = capacity; this.values = new Map();
  }
  key(account, revision, sessionId) { return JSON.stringify([account, revision, sessionId]); }
  get(account, revision, sessionId) {
    if (!validFastModeSession(sessionId)) return this.readDefault() === true;
    const key = this.key(account, revision, sessionId);
    if (!this.values.has(key)) return this.readDefault() === true;
    const value = this.values.get(key); this.values.delete(key); this.values.set(key, value); return value;
  }
  set(account, revision, sessionId, enabled) {
    if (!validFastModeSession(sessionId) || typeof enabled !== 'boolean') throw new Error('Invalid Fast Mode request');
    const key = this.key(account, revision, sessionId); this.values.delete(key);
    while (this.values.size >= this.capacity) this.values.delete(this.values.keys().next().value);
    this.values.set(key, enabled);
  }
  clear() { this.values.clear(); }
}
export function createFastModeActions(manager, registry) {
  async function current(id, sessionId) {
    if (!validFastModeSession(sessionId)) throw new Error('Invalid session id');
    const binding = await manager.binding(id);
    if (binding.mode !== 'codex' || (await manager.status(id, false)).status !== 'signed-in') throw new Error('Native Codex sign-in required');
    await manager.assertBinding(id, binding);
    return { binding, revision: fastModeRevision(binding) };
  }
  return {
    async read(id, sessionId) {
      const { revision } = await current(id, sessionId);
      return { enabled: registry.get(id, revision, sessionId), revision };
    },
    async set(id, sessionId, enabled, expectedRevision) {
      const { binding, revision } = await current(id, sessionId);
      if (typeof expectedRevision !== 'string' || expectedRevision !== revision) throw new Error('Account changed; reload Fast Mode');
      registry.set(id, revision, sessionId, enabled);
      await manager.assertBinding(id, binding);
      return { enabled: registry.get(id, revision, sessionId), revision };
    },
  };
}
