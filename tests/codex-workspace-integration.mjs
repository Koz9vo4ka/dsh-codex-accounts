// Actual installed OAuth/usage libraries, synthetic grants, mocked HTTP; no real credentials/network.
import assert from 'node:assert/strict';
import { createRequire, registerHooks } from 'node:module';
import path from 'node:path';
const runtimeRequire = createRequire(path.join(process.env.DSH_INSTALL_DIR, 'package.json'));
let resolving = false;
registerHooks({ resolve(specifier, context, nextResolve) {
  if (!resolving && specifier.startsWith('@deepseek-ai/')) {
    let file; resolving = true; try { file = runtimeRequire.resolve(specifier); } finally { resolving = false; }
    return nextResolve(file, context);
  }
  return nextResolve(specifier, context);
} });
const { loginAccount } = await import('../src/oauth-login.ts');
const { readOpenAICodexRateLimits } = await import('dsh-codex');
const { refreshOpenAICodexCredential } = await import('../vendor/dsh-codex/oauth-provider.ts');
const namespace = 'https://api.openai.com/auth';
const jwt = claim => `header.${Buffer.from(JSON.stringify(claim)).toString('base64url')}.signature`;
const originalAccess = jwt({ [namespace]: { chatgpt_user_id: 'fixture-user' } });
const boundAccess = jwt({ [namespace]: { chatgpt_user_id: 'fixture-user', chatgpt_account_id: 'fixture-workspace' }, exp: Math.floor(Date.now()/1000)+7200 });
const idToken = jwt({ [namespace]: { chatgpt_user_id: 'fixture-user' }, email: 'fixture@example.invalid' });
let staged, durable, stagedWrites = 0, quotaReads = 0;
const seen = [], prompts = [];
const store = {
  async read(provider) { assert.equal(provider, 'openai-codex'); return staged; }, async list() { return staged ? [{ providerId: 'openai-codex', type: 'oauth' }] : []; },
  async modify(provider, fn) { assert.equal(provider, 'openai-codex'); const next = await fn(staged); if (next !== undefined) { staged = next; stagedWrites++; } return staged; },
  async delete() { throw new Error('No credential deletion allowed'); },
};
const transport = async (url, init) => {
  const pathname = new URL(String(url)).pathname; seen.push(pathname);
  if (pathname.endsWith('/usercode')) return Response.json({ device_auth_id: 'fixture-device', user_code: 'TEST-1234', interval: 0 });
  if (pathname.endsWith('/deviceauth/token')) return Response.json({ authorization_code: 'fixture-code', code_verifier: 'fixture-verifier' });
  if (pathname === '/oauth/token') return Response.json({ access_token: originalAccess, refresh_token: 'fixture-refresh', id_token: idToken, expires_in: 3600 });
  if (pathname === '/backend-api/wham/accounts/check') {
    assert.equal(init.headers.authorization, `Bearer ${originalAccess}`); assert.equal(stagedWrites, 0);
    return Response.json({ accounts: [{ id: 'fixture-workspace', can_access_with_session: true, name: 'Fixture', plan_type: 'plus', account_routing_override: 'NO_CONSTRAINT', workspace_backend_origin: 'NO_CONSTRAINT' }] });
  }
  if (pathname === '/backend-api/accounts/switch-workspace-token') {
    assert.deepEqual(JSON.parse(init.body), { workspace_id: 'fixture-workspace' }); assert.equal(stagedWrites, 0);
    return Response.json({ access_token: boundAccess });
  }
  if (pathname === '/backend-api/wham/usage') {
    assert.equal(init.headers.authorization, `Bearer ${boundAccess}`); assert.equal(init.headers['chatgpt-account-id'], 'fixture-workspace'); assert.equal(durable, undefined); quotaReads++;
    return Response.json({ rate_limit: { primary_window: { used_percent: 17, limit_window_seconds: 18000 } } });
  }
  throw new Error('Unexpected fixture request');
};
await loginAccount({ signal: AbortSignal.timeout(10000), notify() {}, async prompt(prompt) {
  prompts.push(prompt);
  return prompt.options.some(option => option.id === 'device_code') ? 'device_code' : 'workspace:fixture-workspace';
} }, store, transport);
assert.equal(stagedWrites, 1); assert.equal(staged.accountId, 'fixture-workspace'); assert.equal(staged.access, boundAccess);
assert.equal(staged.idToken, idToken); assert.equal(durable, undefined);
const usage = await readOpenAICodexRateLimits(store, transport);
assert.equal(usage.rateLimits[0].windows[0].remainingPercent, 83); assert.equal(quotaReads, 1);
// Main manager owns this commit boundary; the helper never commits provisional credentials.
durable = structuredClone(staged);
assert.equal(durable.accountId, 'fixture-workspace');
assert.equal(prompts.length, 2);
assert.deepEqual(seen, ['/api/accounts/deviceauth/usercode','/api/accounts/deviceauth/token','/oauth/token','/backend-api/wham/accounts/check','/backend-api/accounts/switch-workspace-token','/backend-api/wham/usage']);
let leakedModernRequest = false;
await assert.rejects(refreshOpenAICodexCredential({ type: 'oauth', access: 'opaque', refresh: 'modern-refresh', expires: 1, clientId: 'issued-client', scopes: ['chatgpt.tokens.use.direct'] }, AbortSignal.timeout(1000), async () => { leakedModernRequest = true; throw new Error('Forbidden'); }), error => error.code === 'OAUTH_WORKSPACE_WRONG_GRANT');
assert.equal(leakedModernRequest, false);
// Even actual Models.login must not call modify/persist when the workspace JWT names another user.
const successRequests = seen.length;
staged = undefined; stagedWrites = 0;
let rejectedWrites = 0;
const rejectedStore = { ...store, async modify() { rejectedWrites++; throw new Error('Mismatched identity must not reach persistence'); } };
await assert.rejects(loginAccount({ signal: AbortSignal.timeout(10000), notify() {}, async prompt(prompt) {
  return prompt.options.some(option => option.id === 'device_code') ? 'device_code' : 'workspace:fixture-workspace';
} }, rejectedStore, async (url, init) => String(url).endsWith('/accounts/switch-workspace-token')
  ? Response.json({ access_token: jwt({ [namespace]: { chatgpt_user_id: 'another-user', chatgpt_account_id: 'fixture-workspace' } }) })
  : transport(url, init)), error => error.code === 'OAUTH_WORKSPACE_IDENTITY_MISMATCH');
assert.equal(rejectedWrites, 0); assert.equal(durable.accountId, 'fixture-workspace');
console.log(JSON.stringify({ passed: true, stages: ['legacy-oauth','official-no-constraint-routing','explicit-workspace','server-issued-token','upstream-real-quota-parser','staged-commit','mismatch-zero-writes'], remainingPercent: 83, successfulFlowMockedRequests: successRequests, actualNetworkRequests: 0, userCredentialAccess: false }));
