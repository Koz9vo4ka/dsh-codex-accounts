import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AccountCredentialStore, INNER_PROVIDER, validateChatGPTCredential } from '../src/credential-store.js';
import { installationId } from '../src/installation-id.js';
import { AccountManager, DEFAULT_ACCOUNTS, validateAccounts, validChallenge } from '../src/accounts.js';
import { trustedRequest, registerRoutes, BASE_PATH } from '../src/routes.js';
const fixture = email => ({ type: 'oauth', access: `test-${email}`, refresh: `refresh-${email}`, accountId: email, email, expires: Date.now() + 60000 });
function memory() {
  const data = new Map(), pending = new Map();
  return { data,
    async readRecord(k) { return structuredClone(data.get(k)); },
    async modifyRecord(k, fn) {
      const task = (pending.get(k) ?? Promise.resolve()).catch(() => {}).then(async () => {
        const next = await fn(structuredClone(data.get(k)));
        if (next !== undefined) data.set(k, structuredClone(next));
      }); pending.set(k, task); await task;
    },
    async deleteRecord(k) { await pending.get(k)?.catch(() => {}); data.delete(k); },
  };
}
function setup(login = async () => {}, readUsage = async () => ({ rateLimits: [] })) {
  const records = memory();
  const manager = new AccountManager(DEFAULT_ACCOUNTS, {
    createStore: id => new AccountCredentialStore(records, `codex-accounts/${id}`), login, readUsage,
  });
  return { manager, records };
}
const challenge = { type: 'device_code', verificationUri: 'https://auth.openai.com/codex/device', userCode: 'TEST-1234' };

const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
function delayedPersistence(behaviour = {}) {
  const base = memory(), ready = deferred(), release = deferred(); let first = true;
  return { ...base, ready, release, async modifyRecord(key, fn) {
    let delayed = false;
    await base.modifyRecord(key, async record => {
      const next = await fn(record);
      if (next?.payload?.empty && behaviour.failRollback) throw new Error('synthetic rollback failure');
      if (first && next?.payload?.credential) { first = false; delayed = true; ready.resolve(); await release.promise; }
      return next;
    });
    if (delayed && behaviour.failAfterCommit) throw new Error('synthetic commit completed but response failed');
  } };
}
function managerWithRecords(records) {
  return new AccountManager(DEFAULT_ACCOUNTS, { createStore: id => new AccountCredentialStore(records, `native/${id}`), readUsage: async () => ({ rateLimits: [] }), login: async (interaction, store) => {
    interaction.notify(challenge);
    await store.modify(INNER_PROVIDER, () => fixture('pending'));
  } });
}
test('cancel during persistence tail atomically clears only its new owned login', async () => {
  const records = delayedPersistence(), manager = managerWithRecords(records);
  await manager.signIn('account-2'); await records.ready.promise;
  const owner = manager.get('account-2').operation.id;
  assert.equal(manager.get('account-2').operation.newLogin, true);
  const cancelled = manager.cancel('account-2'); records.release.resolve();
  await cancelled;
  assert.equal(await manager.get('account-2').store.read(INNER_PROVIDER), undefined);
  assert.equal((await manager.status('account-2')).status, 'signed-out');
  assert.equal(records.data.get('native/account-2').payload.owner, owner);
  assert.equal(records.data.get('native/account-2').payload.empty, true);
  await manager.dispose();
});
test('late persistence error after commit also rolls back owned initial grant', async () => {
  const records = delayedPersistence({ failAfterCommit: true }), manager = managerWithRecords(records);
  await manager.signIn('account-2'); await records.ready.promise;
  const done = manager.get('account-2').operation.done; records.release.resolve(); await done;
  assert.equal(await manager.get('account-2').store.read(INNER_PROVIDER), undefined);
  assert.equal((await manager.status('account-2')).status, 'error');
  await manager.dispose();
});
test('rollback failure quarantines grant, rejects cancellation and permits safe retry', async () => {
  const behaviour = { failRollback: true }, records = delayedPersistence(behaviour), manager = managerWithRecords(records);
  await manager.signIn('account-2'); await records.ready.promise;
  const cancelled = manager.cancel('account-2'); records.release.resolve();
  await assert.rejects(cancelled, error => error.code === 'OAUTH_ROLLBACK_FAILED');
  assert.equal(manager.get('account-2').rollbackFailed, true);
  assert.equal((await manager.status('account-2')).status, 'error');
  await assert.rejects(manager.signIn('account-2'), /progress/);
  await assert.rejects(manager.usage('account-2'), /operation/);
  behaviour.failRollback = false; await manager.cancel('account-2');
  assert.equal(manager.get('account-2').rollbackFailed, false);
  assert.equal(await manager.get('account-2').store.read(INNER_PROVIDER), undefined);
  await manager.dispose();
});
test('grant owner survives refresh, CAS rollback preserves other owner and tombstones are reusable', async () => {
  const records = memory(), store = new AccountCredentialStore(records, 'owned');
  await store.modify(INNER_PROVIDER, () => fixture('a'), { owner: 'owner-A' });
  await store.modify(INNER_PROVIDER, old => ({ ...old, access: 'refreshed' }));
  assert.equal(await store.readGrantVersion(INNER_PROVIDER), 'owner-A');
  assert.equal(await store.clearOwned(INNER_PROVIDER, 'owner-B'), false);
  assert.equal((await store.read(INNER_PROVIDER)).access, 'refreshed');
  await assert.rejects(store.modify(INNER_PROVIDER, () => fixture('b'), { owner: 'owner-B' }), /changed/);
  assert.equal(await store.clearOwned(INNER_PROVIDER, 'owner-A'), true);
  assert.equal(await store.clearOwned(INNER_PROVIDER, 'owner-A'), false);
  assert.equal(await store.readGrantVersion(INNER_PROVIDER), undefined);
  assert.deepEqual(await store.list(), []);
  await store.modify(INNER_PROVIDER, () => fixture('b'), { owner: 'owner-B' });
  assert.equal(await store.clearOwned(INNER_PROVIDER, 'owner-A'), false);
  assert.equal(await store.readGrantVersion(INNER_PROVIDER), 'owner-B');
});
test('unowned modern grants retain client identity across ordinary refresh', async () => {
  const records = memory(), store = new AccountCredentialStore(records, 'modern', { provider: 'openai', validate: validateChatGPTCredential, version: 2 });
  const grant = { type: 'oauth', access: 'opaque', refresh: 'refresh', expires: Date.now()+60000, clientId: 'client-fixture', scopes: ['chatgpt.tokens.use.direct'] };
  records.data.set('modern', { kind: 'grant', payload: { version: 2, credential: grant } });
  const version = await store.readGrantVersion('openai');
  assert.equal(version, 'client:client-fixture');
  await store.modify('openai', old => ({ ...old, access: 'refreshed' }));
  assert.equal(await store.readGrantVersion('openai'), version);
  assert.equal(records.data.get('modern').payload.owner, undefined);
});
test('workspace choice is bound to exact login attempt even when options repeat', async () => {
  const { manager } = setup(async interaction => {
    interaction.notify(challenge);
    await interaction.prompt({ type: 'select', options: [{ id: 'workspace:shared', label: 'Shared' }] });
  });
  await manager.signIn('account-2');
  const first = (await manager.status('account-2')).challenge.attemptId;
  assert.equal(typeof first, 'string');
  await manager.cancel('account-2'); await manager.signIn('account-2');
  const second = (await manager.status('account-2')).challenge.attemptId;
  assert.notEqual(second, first);
  await assert.rejects(manager.selectWorkspace('account-2', 'workspace:shared', first));
  await assert.rejects(manager.selectWorkspace('account-2', 'workspace:shared'));
  await manager.selectWorkspace('account-2', 'workspace:shared', second);
  await manager.dispose();
});

test('record stores isolate accounts and serialize concurrent refreshes', async () => {
  const records = memory(), a = new AccountCredentialStore(records, 'codex-accounts/a'), b = new AccountCredentialStore(records, 'codex-accounts/b');
  await a.modify(INNER_PROVIDER, async () => fixture('a'));
  await b.modify(INNER_PROVIDER, async () => fixture('b'));
  await Promise.all(Array.from({ length: 8 }, () => a.modify(INNER_PROVIDER, async old => ({ ...old, expires: old.expires + 1 }))));
  assert.equal((await a.read(INNER_PROVIDER)).email, 'a');
  assert.equal((await b.read(INNER_PROVIDER)).email, 'b');
  await a.delete(INNER_PROVIDER);
  assert.equal(await a.read(INNER_PROVIDER), undefined);
  assert.equal((await b.read(INNER_PROVIDER)).email, 'b');
  await assert.rejects(a.modify('other', async () => fixture('x')), /mismatch/);
  assert.equal(await a.read('other'), undefined);
});

test('modern grants keep separate versioned records without accountId or legacy fallback', async () => {
  const records = memory();
  const old = new AccountCredentialStore(records, 'codex-accounts/account-2');
  await old.modify(INNER_PROVIDER, () => fixture('old'));
  const modern = new AccountCredentialStore(records, 'codex-accounts/chatgpt-account-2', { provider: 'openai', validate: validateChatGPTCredential, version: 2 });
  const grant = { type: 'oauth', access: 'opaque-test', refresh: 'refresh-test', expires: Date.now() + 600000, clientId: 'issued-client', scopes: ['chatgpt.tokens.use.direct'] };
  await modern.modify('openai', () => grant);
  assert.deepEqual(await modern.read('openai'), grant);
  assert.equal(await modern.read(INNER_PROVIDER), undefined);
  await assert.rejects(modern.modify('openai', () => fixture('legacy')));
  await assert.rejects(modern.modify('openai', () => ({ ...grant, scopes: [] })));
  await modern.delete('openai');
  assert.equal((await old.read(INNER_PROVIDER)).email, 'old');
});

test('installation identity persists atomically without modifying account records', async () => {
  const records = memory();
  records.data.set('unrelated', { untouched: true });
  const ids = await Promise.all([installationId(records), installationId(records), installationId(records)]);
  assert.equal(new Set(ids).size, 1);
  assert.match(ids[0], /^[a-f0-9-]{36}$/);
  assert.deepEqual(records.data.get('unrelated'), { untouched: true });
});

test('store rejects malformed credentials without echoing secrets', async () => {
  const records = memory(), store = new AccountCredentialStore(records, 'codex-accounts/a');
  await assert.rejects(store.modify(INNER_PROVIDER, async () => ({ ...fixture('a'), unknown: 'SECRET' })), error => !error.message.includes('SECRET'));
  assert.equal(records.data.size, 0);
});

test('parallel login routes save to their own records, no original record touched', async () => {
  let n = 0;
  const { manager, records } = setup(async (interaction, store) => {
    const email = `account${++n}`;
    assert.equal(await interaction.prompt({ type: 'select' }), 'device_code');
    interaction.notify(challenge);
    await store.modify(INNER_PROVIDER, async () => fixture(email));
  });
  await Promise.all([manager.signIn('account-2'), manager.signIn('account-3')]);
  await Promise.all([...manager.accounts.values()].map(a => a.operation?.done));
  assert.equal((await manager.status('account-2')).email, 'account1');
  assert.equal((await manager.status('account-3')).email, 'account2');
  assert.equal(records.data.size, 2);
  assert.deepEqual([...records.data.keys()].sort(), ['codex-accounts/account-2', 'codex-accounts/account-3']);
  const publicJson = JSON.stringify(await manager.list(false));
  assert.ok(!publicJson.includes('refresh-'));
  assert.ok(!publicJson.includes('TEST-1234'));
  await manager.dispose();
});

test('duplicate login joins operation; cancel prevents late credential commit', async () => {
  let calls = 0, release;
  const barrier = new Promise(resolve => { release = resolve; });
  const { manager, records } = setup(async (interaction, store) => {
    calls++; interaction.notify(challenge); await barrier;
    await store.modify(INNER_PROVIDER, async () => fixture('late'));
  });
  const [a, b] = await Promise.all([manager.signIn('account-2'), manager.signIn('account-2')]);
  assert.deepEqual(a, b); assert.equal(calls, 1);
  const cancelled = manager.cancel('account-2'); release(); await cancelled;
  assert.equal(records.data.size, 0);
  assert.equal((await manager.status('account-2')).status, 'signed-out');
});

test('quotas cache per account and logout only clears selected record', async () => {
  let reads = 0;
  const { manager } = setup(undefined, async store => ({ rateLimits: [], marker: (await store.read(INNER_PROVIDER)).email, reads: ++reads }));
  for (const id of ['account-2', 'account-3']) await manager.get(id).store.modify(INNER_PROVIDER, async () => fixture(id));
  const [a, b, aa] = await Promise.all([manager.usage('account-2'), manager.usage('account-3'), manager.usage('account-2')]);
  assert.equal(a.marker, 'account-2'); assert.equal(b.marker, 'account-3'); assert.deepEqual(a, aa); assert.equal(reads, 2);
  await manager.logout('account-2');
  assert.equal((await manager.status('account-2')).status, 'signed-out');
  assert.equal((await manager.status('account-3')).status, 'signed-in');
  await assert.rejects(manager.usage('account-2'), /signed out/);
});

test('logout excludes new sign-in until deletion completes', async () => {
  const { manager } = setup();
  const entry = manager.get('account-2');
  await entry.store.modify(INNER_PROVIDER, async () => fixture('old'));
  let release, started;
  const deleting = new Promise(resolve => { started = resolve; });
  const originalDelete = entry.store.delete.bind(entry.store);
  entry.store.delete = async provider => { await new Promise(resolve => { release = resolve; started(); }); await originalDelete(provider); };
  const logout = manager.logout('account-2');
  await assert.rejects(manager.signIn('account-2'), /in progress/);
  await deleting;
  await assert.rejects(manager.signIn('account-2'), /in progress/);
  release(); await logout;
  assert.equal((await manager.status('account-2')).status, 'signed-out');
});

test('quota request started before logout cannot republish old account data', async () => {
  let release, started;
  const fetching = new Promise(resolve => { started = resolve; });
  const { manager } = setup(undefined, async () => { started(); return new Promise(resolve => { release = resolve; }); });
  await manager.get('account-2').store.modify(INNER_PROVIDER, async () => fixture('old'));
  const usage = manager.usage('account-2');
  const rejected = assert.rejects(usage, /Cannot read quota/);
  await fetching;
  await manager.logout('account-2');
  release({ rateLimits: [], marker: 'old' });
  await rejected;
  assert.equal((await manager.status('account-2')).usage, undefined);
});

test('browser sign-ins serialize while device sign-ins remain independent', async () => {
  const { manager } = setup(async interaction => {
    const method = await interaction.prompt({ type: 'select' });
    interaction.notify(method === 'browser' ? { type: 'auth_url', url: 'https://auth.openai.com/oauth/authorize?state=test' } : challenge);
    await new Promise((_resolve, reject) => interaction.signal.addEventListener('abort', () => reject(interaction.signal.reason), { once: true }));
  });
  assert.equal((await manager.signIn('account-2', 'browser')).method, 'browser');
  await assert.rejects(manager.signIn('account-3', 'browser'), /other browser/);
  await assert.rejects(manager.signIn('account-2', 'device_code'), /changing method/);
  assert.equal((await manager.signIn('account-3', 'device_code')).userCode, challenge.userCode);
  assert.equal((await manager.list(false)).accounts[0].challenge, undefined);
  await manager.dispose();
});

test('browser authorization URLs are strict and never opened by the host', () => {
  const good = 'https://auth.openai.com/oauth/authorize?state=test';
  assert.deepEqual(validChallenge({ type: 'auth_url', url: good }), { method: 'browser', url: good });
  for (const url of ['http://auth.openai.com/', 'https://auth.openai.com:444/', 'https://user@auth.openai.com/', 'https://auth.openai.com.evil/']) assert.throws(() => validChallenge({ type: 'auth_url', url }));
});

test('account configuration and device links are bounded and validated', () => {
  assert.equal(validateAccounts(DEFAULT_ACCOUNTS)[0].provider, 'codex-account-2');
  assert.throws(() => validateAccounts([{ id: '../../a', label: 'bad' }]));
  assert.throws(() => validateAccounts([DEFAULT_ACCOUNTS[0], DEFAULT_ACCOUNTS[0]]));
  for (const url of ['http://auth.openai.com/a', 'https://auth.openai.com.evil/a', 'https://user@auth.openai.com/a', 'javascript:alert(1)']) assert.throws(() => validChallenge({ ...challenge, verificationUri: url }));
  assert.deepEqual(validChallenge(challenge), { verificationUri: challenge.verificationUri, userCode: challenge.userCode });
});

test('HTTP rejects cross origin, DNS rebinding, remote peers and originless POST', () => {
  const req = { method: 'GET', socket: { remoteAddress: '127.0.0.1' }, headers: { host: '127.0.0.1:45495' } };
  assert.ok(trustedRequest(req));
  assert.ok(!trustedRequest({ ...req, headers: { ...req.headers, origin: 'https://evil.test' } }));
  assert.ok(!trustedRequest({ ...req, headers: { host: 'evil.test:45495' } }));
  assert.ok(!trustedRequest({ ...req, socket: { remoteAddress: '192.168.1.9' } }));
  assert.ok(!trustedRequest({ ...req, headers: { ...req.headers, 'sec-fetch-site': 'cross-site' } }));
  assert.ok(!trustedRequest({ ...req, method: 'POST' }));
  assert.ok(trustedRequest({ ...req, method: 'POST', headers: { ...req.headers, origin: 'http://127.0.0.1:45495' } }));
});

test('routes share manager operations, reject methods and dispose all registrations', async () => {
  const { manager } = setup(); const routes = new Map();
  const dispose = registerRoutes({ webServer: { register(route) { routes.set(route.path, route); return () => routes.delete(route.path); } } }, manager);
  assert.equal(routes.size, 19);
  const response = { writeHead(code, headers) { this.code = code; this.headers = headers; }, end(body) { this.body = JSON.parse(body); } };
  const request = { method: 'GET', socket: { remoteAddress: '127.0.0.1' }, headers: { host: 'localhost:45495' } };
  await routes.get(BASE_PATH + '/accounts').handler(request, response);
  assert.equal(response.code, 200); assert.equal(response.headers['cache-control'], 'no-store'); assert.equal(response.body.accounts.length, 3);
  await routes.get(BASE_PATH + '/accounts/account-2/logout').handler(request, response);
  assert.equal(response.code, 405);
  dispose(); assert.equal(routes.size, 0);
});
