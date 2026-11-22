import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCodexTokenResponse, parseCodexWorkspaces, CODEX_ACCOUNTS_URL, CODEX_WORKSPACE_TOKEN_URL } from '../src/codex-workspace.ts';
const namespace = 'https://api.openai.com/auth';
const jwt = fields => `header.${Buffer.from(JSON.stringify(fields)).toString('base64url')}.signature`;
const pending = () => ({ access_token: jwt({ [namespace]: { chatgpt_user_id: 'user-A' } }), refresh_token: 'synthetic-refresh', id_token: jwt({ [namespace]: { chatgpt_user_id: 'user-A' }, email: 'fixture@example.invalid' }), expires_in: 3600 });
const bound = (account = 'account-A', user = 'user-A', exp = Math.floor(Date.now()/1000)+7200) => jwt({ [namespace]: { chatgpt_account_id: account, chatgpt_user_id: user }, exp });
const accounts = () => ({ accounts: [{ id: 'account-A', can_access_with_session: true, name: 'Personal', plan_type: 'plus' }, { id: 'account-B', can_access_with_session: true, name: 'Team' }], default_account_id: 'account-B' });
const code = expected => error => error.code === `OAUTH_WORKSPACE_${expected}`;
function setup({ answer = 'workspace:account-A', list = accounts(), access = bound(), controller = new AbortController() } = {}) {
  const requests = [], prompts = [];
  return { requests, prompts, controller, exchangedAccess: access,
    options: { signal: controller.signal, interaction: { signal: controller.signal, notify() {}, async prompt(prompt) { prompts.push(prompt); return answer; } }, requestFetch: async (url, init) => {
      requests.push({ url, init });
      if (url === CODEX_ACCOUNTS_URL) return Response.json(list);
      if (url === CODEX_WORKSPACE_TOKEN_URL) return Response.json({ access_token: access });
      throw new Error('Unexpected synthetic request');
    } },
  };
}
test('native valid tokens take strict upstream path without discovery or prompt', async () => {
  const fixture = setup(), raw = { ...pending(), access_token: bound() };
  const value = await normalizeCodexTokenResponse(raw, fixture.options);
  assert.equal(value.access, raw.access_token); assert.equal(value.accountId, 'account-A');
  assert.equal(fixture.requests.length, 0); assert.equal(fixture.prompts.length, 0);
});
test('missing account prompts explicitly and exchanges actual legacy bearer for server token', async () => {
  const fixture = setup(), raw = pending(), before = Date.now();
  const value = await normalizeCodexTokenResponse(raw, fixture.options);
  assert.equal(value.accountId, 'account-A'); assert.equal(value.access, fixture.exchangedAccess);
  assert.equal(value.refresh, raw.refresh_token); assert.equal(value.idToken, raw.id_token);
  assert.ok(value.expires >= before + 3600000 && value.expires <= Date.now() + 3600000);
  assert.equal(fixture.prompts[0].options[0].id, 'workspace:account-A');
  assert.deepEqual(fixture.requests.map(request => request.url), [CODEX_ACCOUNTS_URL, CODEX_WORKSPACE_TOKEN_URL]);
  assert.equal(fixture.requests[1].init.headers.authorization, `Bearer ${raw.access_token}`);
  assert.deepEqual(JSON.parse(fixture.requests[1].init.body), { workspace_id: 'account-A' });
  assert.equal(fixture.requests[1].init.redirect, 'error');
});
test('accounts schemas normalize map identities and refuse malformed, denied or deactivated options', () => {
  const parsed = parseCodexWorkspaces({ accounts: { a: { account: { account_id: 'account-A', name: 'Test\nName' }, can_access_with_session: true } }, account_ordering: ['a'] });
  assert.equal(parsed[0].id, 'account-A'); assert.ok(!parsed[0].label.includes('\n'));
  for (const entry of [{ id: 'a', can_access_with_session: false }, { id: 'a', can_access_with_session: true, is_deactivated: true }, { id: 'a', can_access_with_session: true, is_fedramp_compliant_workspace: true }]) assert.throws(() => parseCodexWorkspaces({ accounts: [entry] }), code('NO_ELIGIBLE_ACCOUNT'));
  for (const raw of [null, {}, { accounts: [null] }, { accounts: [{ id: 'x y', can_access_with_session: true }] }, { accounts: accounts().accounts.concat(accounts().accounts) }, { accounts: {}, account_ordering: ['missing'] }]) assert.throws(() => parseCodexWorkspaces(raw), code('INVALID_ACCOUNTS'));
});
test('official absent/null access flags reach explicit selection and validated token exchange', async () => {
  for (const access of [undefined, null, true]) {
    for (const shape of ['list', 'map']) {
      const fields = access === undefined ? {} : { can_access_with_session: access };
      const list = shape === 'list'
        ? { accounts: [{ id: 'account-A', ...fields }] }
        : { accounts: { key: { account: { account_id: 'account-A' }, ...fields } }, account_ordering: ['key'] };
      const fixture = setup({ list });
      const value = await normalizeCodexTokenResponse(pending(), fixture.options);
      assert.equal(value.accountId, 'account-A'); assert.equal(value.access, fixture.exchangedAccess);
      assert.equal(fixture.prompts.length, 1); assert.equal(fixture.requests.length, 2);
    }
  }
});
test('explicit false requires reauth, malformed optional bool never dispatches exchange', async () => {
  for (const access of [false, 'true', 'false', 0, 1, {}, []]) {
    const fixture = setup({ list: { accounts: [{ id: 'account-A', can_access_with_session: access }] } });
    await assert.rejects(normalizeCodexTokenResponse(pending(), fixture.options), code(access === false ? 'NO_ELIGIBLE_ACCOUNT' : 'INVALID_ACCOUNTS'));
    assert.equal(fixture.prompts.length, 0); assert.equal(fixture.requests.length, 1);
    assert.throws(() => parseCodexWorkspaces({ accounts: { key: { account: { account_id: 'account-A' }, can_access_with_session: access } }, account_ordering: ['key'] }), code(access === false ? 'NO_ELIGIBLE_ACCOUNT' : 'INVALID_ACCOUNTS'));
  }
  for (const field of ['is_deactivated', 'is_fedramp_compliant_workspace']) {
    for (const value of [null, 'false', 0]) assert.throws(() => parseCodexWorkspaces({ accounts: [{ id: 'account-A', [field]: value }] }), code('INVALID_ACCOUNTS'));
  }
});
test('official map projection ignores unknown nested routing/access while list routing remains blocked', () => {
  const routing = { workspace_backend_origin: 'https://unrecognized.invalid', account_routing_override: 'unknown', can_access_with_session: false };
  assert.equal(parseCodexWorkspaces({ accounts: { key: { account: { account_id: 'account-A', ...routing } } }, account_ordering: ['key'] })[0].id, 'account-A');
  assert.throws(() => parseCodexWorkspaces({ accounts: [{ id: 'account-A', ...routing, can_access_with_session: true }] }), code('NO_ELIGIBLE_ACCOUNT'));
  // The OUTER denial is authoritative, regardless of an unknown nested true field.
  assert.throws(() => parseCodexWorkspaces({ accounts: { key: { account: { account_id: 'account-A', can_access_with_session: true }, can_access_with_session: false } }, account_ordering: ['key'] }), code('NO_ELIGIBLE_ACCOUNT'));
});
test('no-eligible diagnostics contain only eight bounded aggregate counters and no server text', () => {
  const entries = [
    { id: 'private-id-1', name: 'private-name-1', can_access_with_session: false },
    { id: 'private-id-2', name: 'private-name-2', is_deactivated: true },
    { id: 'private-id-3', name: 'private-name-3', can_access_with_session: null, workspace_backend_origin: 'https://private.invalid' },
  ];
  assert.throws(() => parseCodexWorkspaces({ accounts: entries }), error => {
    assert.equal(error.code, 'OAUTH_WORKSPACE_NO_ELIGIBLE_ACCOUNT');
    assert.deepEqual(error.hints, { workspaceCount: 3, accessDenied: 1, deactivated: 1, unsupportedRouting: 1, accessFlagAbsent: 2, routingOverrideRejected: 0, backendOriginRejected: 1, fedramp: 0 });
    assert.ok(Object.values(error.hints).every(value => Number.isInteger(value) && value >= 0 && value <= 200));
    assert.ok(!JSON.stringify(error).includes('private')); return true;
  });
  assert.throws(() => parseCodexWorkspaces({ accounts: [] }), error => error.hints.workspaceCount === 0);
  const maximum = Array.from({ length: 200 }, (_, id) => ({ id: `fixture-${id}`, can_access_with_session: false }));
  assert.throws(() => parseCodexWorkspaces({ accounts: maximum }), error => error.hints.accessDenied === 200);
  assert.throws(() => parseCodexWorkspaces({ accounts: [...maximum, { id: 'overflow' }] }), code('INVALID_ACCOUNTS'));
});

test('official NO_CONSTRAINT routing fixture exchanges only against fixed production URLs', async () => {
  const list = { accounts: [{ id: 'account-A', workspace_backend_origin: 'NO_CONSTRAINT', account_routing_override: 'NO_CONSTRAINT' }] };
  const fixture = setup({ list });
  const value = await normalizeCodexTokenResponse(pending(), fixture.options);
  assert.equal(value.accountId, 'account-A'); assert.equal(value.access, fixture.exchangedAccess);
  assert.equal(fixture.prompts.length, 1);
  assert.deepEqual(fixture.requests.map(request => request.url), [CODEX_ACCOUNTS_URL, CODEX_WORKSPACE_TOKEN_URL]);
  assert.ok(fixture.requests.every(request => request.init.redirect === 'error'));
  const mismatched = setup({ list, access: bound('account-A', 'wrong-user') });
  await assert.rejects(normalizeCodexTokenResponse(pending(), mismatched.options), code('IDENTITY_MISMATCH'));
});
test('neutral routing allows only normalized production origin and existing fixed API base', () => {
  for (const origin of [undefined, null, 'NO_CONSTRAINT', 'https://chatgpt.com', 'https://chatgpt.com/', 'https://CHATGPT.COM:443/', 'HTTPS://chatgpt.com', 'https://chatgpt.com/backend-api', 'https://chatgpt.com:443/backend-api/']) {
    for (const override of [undefined, null, 'NO_CONSTRAINT']) {
      const choices = parseCodexWorkspaces({ accounts: [{ id: 'account-A', workspace_backend_origin: origin, account_routing_override: override }] });
      assert.equal(choices[0].id, 'account-A');
    }
  }
});
test('routing rejects constrained overrides, FedRAMP and unsafe or spoofed origins with separate counts', () => {
  for (const override of ['us', 'us_cr', 'default', 'unknown', '', false, 0, {}]) {
    assert.throws(() => parseCodexWorkspaces({ accounts: [{ id: 'account-A', account_routing_override: override }] }), error => error.code === 'OAUTH_WORKSPACE_NO_ELIGIBLE_ACCOUNT' && error.hints.routingOverrideRejected === 1 && error.hints.backendOriginRejected === 0);
  }
  for (const origin of ['https://gov.chatgpt.com', 'https://us.chatgpt.com', 'https://evil.invalid', 'https://chatgpt.com.evil.invalid', 'https://evil.invalid@chatgpt.com', 'https://@chatgpt.com', 'https://%63hatgpt.com', 'http://chatgpt.com', 'https://chatgpt.com:444', 'https://chatgpt.com/other', 'https://chatgpt.com/x/../', 'https://chatgpt.com/%2e/', 'https://chatgpt.com?x', 'https://chatgpt.com?', 'https://chatgpt.com#x', 'https://chatgpt.com#', ' https://chatgpt.com', 'https://chatgpt.com ', 'https://chatgpt.com\n', 'https://chatgpt.com\\other', '', false, {}]) {
    assert.throws(() => parseCodexWorkspaces({ accounts: [{ id: 'account-A', workspace_backend_origin: origin }] }), error => error.code === 'OAUTH_WORKSPACE_NO_ELIGIBLE_ACCOUNT' && error.hints.backendOriginRejected === 1 && error.hints.routingOverrideRejected === 0);
  }
  assert.throws(() => parseCodexWorkspaces({ accounts: [{ id: 'account-A', is_fedramp_compliant_workspace: true, workspace_backend_origin: 'NO_CONSTRAINT', account_routing_override: 'NO_CONSTRAINT' }] }), error => error.hints.fedramp === 1 && error.hints.unsupportedRouting === 1 && error.hints.backendOriginRejected === 0 && error.hints.routingOverrideRejected === 0);
});

test('unknown selection cannot dispatch exchange', async () => {
  const fixture = setup({ answer: 'workspace:invented' });
  await assert.rejects(normalizeCodexTokenResponse(pending(), fixture.options), code('INVALID_SELECTION'));
  assert.equal(fixture.requests.length, 1);
});
test('exchanged user or workspace mismatch never returns usable credentials', async () => {
  for (const access of [bound('account-B'), bound('account-A', 'other-user'), 'malformed', bound('account-A', 'user-A', 1)]) {
    const fixture = setup({ access });
    await assert.rejects(normalizeCodexTokenResponse(pending(), fixture.options), error => ['OAUTH_WORKSPACE_IDENTITY_MISMATCH','OAUTH_WORKSPACE_INVALID_TOKEN','OAUTH_WORKSPACE_INVALID_EXPIRY'].includes(error.code));
  }
});
test('provisional grants require trusted ID user and reject modern grant before network', async () => {
  for (const raw of [{ ...pending(), id_token: undefined }, { ...pending(), id_token: jwt({ [namespace]: {} }) }, { ...pending(), id_token: jwt({ [namespace]: { user_id: 'other-user' } }) }, { ...pending(), scope: 'openid chatgpt.tokens.use.direct' }]) {
    const fixture = setup();
    await assert.rejects(normalizeCodexTokenResponse(raw, fixture.options));
    assert.equal(fixture.requests.length, 0);
  }
  const fixture = setup();
  const value = await normalizeCodexTokenResponse({ ...pending(), id_token: jwt({ [namespace]: { user_id: 'user-A' } }) }, fixture.options);
  assert.equal(value.accountId, 'account-A');
});
test('refresh restores only previously selected workspace, retains rotation and never prompts', async () => {
  const original = pending();
  const previous = { type: 'oauth', access: bound(), refresh: 'previous-refresh', expires: Date.now()-1000, accountId: 'account-A', idToken: original.id_token };
  const fixture = setup();
  const value = await normalizeCodexTokenResponse({ ...original, id_token: undefined, refresh_token: 'rotated-refresh' }, { ...fixture.options, previous });
  assert.equal(value.accountId, previous.accountId); assert.equal(value.refresh, 'rotated-refresh'); assert.equal(value.idToken, previous.idToken);
  assert.equal(fixture.prompts.length, 0);
  const denied = setup({ list: { accounts: [accounts().accounts[1]] } });
  await assert.rejects(normalizeCodexTokenResponse(original, { ...denied.options, previous }), code('PREVIOUS_UNAVAILABLE'));
  assert.equal(denied.requests.length, 1);
});
test('selected workspace can refresh while original raw ID token still describes prior workspace', async () => {
  const fixture = setup();
  const raw = { ...pending(), id_token: jwt({ [namespace]: { chatgpt_user_id: 'user-A', chatgpt_account_id: 'previous-workspace' } }) };
  const selected = await normalizeCodexTokenResponse(raw, fixture.options);
  assert.equal(selected.accountId, 'account-A'); assert.equal(selected.idToken, raw.id_token);
  const refreshed = await normalizeCodexTokenResponse({ access_token: fixture.exchangedAccess, expires_in: 3600 }, { ...fixture.options, previous: selected });
  assert.equal(refreshed.accountId, 'account-A'); assert.equal(refreshed.idToken, raw.id_token);
  assert.equal(fixture.requests.length, 2); assert.equal(fixture.prompts.length, 1);
});

test('cancellation and non-success responses cannot expose tokens or dispatch later steps', async () => {
  const fixture = setup(); fixture.controller.abort();
  await assert.rejects(normalizeCodexTokenResponse(pending(), fixture.options)); assert.equal(fixture.requests.length, 0);
  const mid = setup(); mid.options.interaction.prompt = async () => { mid.controller.abort(); return 'workspace:account-A'; };
  await assert.rejects(normalizeCodexTokenResponse(pending(), mid.options)); assert.equal(mid.requests.length, 1);
  let readErrorBody = false;
  const denied = setup(); denied.options.requestFetch = async () => ({ ok: false, status: 403, async json() { readErrorBody = true; return { access_token: 'secret' }; } });
  await assert.rejects(normalizeCodexTokenResponse(pending(), denied.options), error => error.code === 'OAUTH_WORKSPACE_HTTP' && error.status === 403 && !error.message.includes('secret'));
  assert.equal(readErrorBody, false);
});
