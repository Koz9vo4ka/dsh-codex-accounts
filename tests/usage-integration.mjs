// Synthetic quota refresh test. No network or user credentials.
import { registerHooks, createRequire } from 'node:module';
import path from 'node:path';
import assert from 'node:assert/strict';
const runtimeRequire = createRequire(path.join(process.env.DSH_INSTALL_DIR, 'package.json'));
let resolving = false;
registerHooks({ resolve(specifier, context, nextResolve) {
  if (!resolving && specifier.startsWith('@deepseek-ai/')) {
    let filename; resolving = true;
    try { filename = runtimeRequire.resolve(specifier); } finally { resolving = false; }
    return nextResolve(filename, context);
  }
  return nextResolve(specifier, context);
} });
const { accountUsage } = await import('../src/account-usage.ts');
const jwt = claims => `test.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.test`;
const expiredAccess = jwt({ 'https://api.openai.com/auth': { chatgpt_account_id: 'test-account' }, exp: 1 });
let credential = { type: 'oauth', access: expiredAccess, refresh: 'synthetic-refresh', accountId: 'test-account', expires: Date.now() - 60000 };
let refreshes = 0, quotaReads = 0;
const store = { async read() { return structuredClone(credential); }, async modify(_id, fn) { const result = await fn(structuredClone(credential)); if (result !== undefined) credential = result; return credential; }, async list() { return [{ providerId: 'openai-codex', type: 'oauth' }]; }, async delete() { throw new Error('Unexpected deletion'); } };
globalThis.fetch = async () => { throw new Error('Real network forbidden'); };
const result = await accountUsage(store, async (url, init) => {
  if (String(url) === 'https://auth.openai.com/oauth/token') {
    refreshes++;
    return Response.json({ access_token: jwt({ 'https://api.openai.com/auth': { chatgpt_account_id: 'test-account' } }), expires_in: 3600 });
  }
  assert.equal(String(url), 'https://chatgpt.com/backend-api/wham/usage');
  assert.equal(init.headers['chatgpt-account-id'], 'test-account');
  assert.notEqual(init.headers.authorization, `Bearer ${expiredAccess}`);
  quotaReads++;
  return Response.json({ rate_limit: { primary_window: { used_percent: 25, limit_window_seconds: 18000 } } });
});
assert.equal(refreshes, 1); assert.equal(quotaReads, 1);
assert.equal(result.rateLimits[0].windows[0].remainingPercent, 75);
assert.equal(credential.refresh, 'synthetic-refresh');
assert.ok(!JSON.stringify(result).includes('synthetic-refresh'));
console.log(JSON.stringify({ passed: true, phase: 'quota-refresh-with-optional-fields-omitted', refreshes, quotaReads, networkRequests: 0 }));
