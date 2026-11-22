import { validateAccounts, DEFAULT_ACCOUNTS } from './accounts.js';

export function normalizeNickname(value) {
  if (typeof value !== 'string') throw new Error('Nickname must be text');
  const result = value.trim().normalize('NFC');
  if ([...result].length > 60 || /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(result)) throw new Error('Invalid nickname');
  return result;
}
function readNicknames(config) {
  const value = typeof config.nicknames?.get === 'function' ? config.nicknames.get() : config.nicknames;
  return Array.isArray(value) ? value : [];
}
export function createNicknameService(ctx, config, manager) {
  const known = id => id === 'original' || manager.accounts.has(id);
  function nickname(id, fallback) {
    const found = readNicknames(config).find(entry => entry.id === id);
    try { return found ? normalizeNickname(found.nickname) || fallback : fallback; } catch { return fallback; }
  }
  return {
    nickname,
    async metadata() {
      const result = await manager.list(false);
      return { accounts: [
        { id: 'original', provider: 'openai-codex', label: 'OpenAI Codex', nickname: nickname('original', 'OpenAI Codex'), status: 'external', authMode: 'original' },
        ...result.accounts.map(account => ({ id: account.id, provider: account.provider, label: account.label, nickname: nickname(account.id, account.label), status: account.status, authMode: account.authMode, revision: account.revision })),
      ] };
    },
    async rename(id, value) {
      if (!known(id)) throw new Error('Unknown account');
      const next = normalizeNickname(value);
      const editor = ctx.get('configEditor'), entry = ctx.fiber?.entry;
      if (editor === undefined || entry === undefined) throw new Error('Nickname configuration cannot be saved');
      await editor.edit(entry, current => {
        // Recheck against the latest configuration, not a stale settings page.
        const accounts = validateAccounts(current.accounts ?? DEFAULT_ACCOUNTS);
        if (id !== 'original' && !accounts.some(account => account.id === id)) throw new Error('Account configuration changed');
        const previous = Array.isArray(current.nicknames) ? current.nicknames : [];
        const nicknames = previous.filter(item => item.id !== id);
        if (next) nicknames.push({ id, nickname: next });
        return { ...current, nicknames };
      });
      return { ok: true };
    },
  };
}
