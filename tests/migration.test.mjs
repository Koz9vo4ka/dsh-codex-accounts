import test from 'node:test';
import assert from 'node:assert/strict';
import { AccountManager } from '../src/accounts.js';
import { AccountCredentialStore, validateChatGPTCredential } from '../src/credential-store.js';
import { stageNativeLogin, createAccountMigration } from '../src/account-migration.js';
import { createMigratingAdapter } from '../src/migrating-adapter.js';
const nativeGrant = { type: 'oauth', access: 'native-fixture', refresh: 'native-refresh', expires: Date.now() + 3600000, accountId: 'workspace-fixture' };
const modernGrant = { type: 'oauth', access: 'modern-fixture', refresh: 'modern-refresh', expires: Date.now() + 3600000, clientId: 'issued-client', scopes: ['chatgpt.tokens.use.direct'] };
const quota = { rateLimits: [{ id: 'codex', windows: [{ remainingPercent: 83, windowSeconds: 604800, resetAt: 2000000000 }] }] };
function deferred() { let resolve, reject; const promise = new Promise((a,b) => { resolve=a; reject=b; }); return { promise, resolve, reject }; }
async function fixture(readUsage, { legacy = true, onModelsChanged } = {}) {
  const data = new Map();
  const records = { async readRecord(key) { return structuredClone(data.get(key)); }, async modifyRecord(key, fn) { const next = await fn(structuredClone(data.get(key))); if (next !== undefined) data.set(key, structuredClone(next)); }, async deleteRecord(key) { data.delete(key); } };
  const accounts = [{ id: 'account-2', label: 'Codex 2' }];
  const modern = new AccountManager(accounts, { innerProvider: 'openai', authMode: 'chatgpt', createStore: id => new AccountCredentialStore(records, `modern/${id}`, { provider: 'openai', validate: validateChatGPTCredential, version: 2 }), login: async()=>{}, readUsage: async()=>({ rateLimits: [] }) });
  if (legacy) await modern.get('account-2').store.modify('openai', () => modernGrant);
  const native = new AccountManager(accounts, { createStore: id => new AccountCredentialStore(records, `native/${id}`), readUsage,
    login: (interaction, store) => stageNativeLogin(interaction, store, async (ui, staging) => {
      ui.notify({ type: 'auth_url', url: 'https://auth.openai.com/oauth/authorize?state=test' });
      await staging.modify('openai-codex', () => nativeGrant);
    }, readUsage, async()=>{ throw new Error('No network'); }),
  });
  return { facade: createAccountMigration(native, modern, onModelsChanged), native, modern, data };
}

test('model discovery hides unsigned and provisional slots and refreshes after login and logout', async () => {
  const id = 'account-2';
  const reading = deferred(), result = deferred();
  const updates = [];
  const f = await fixture(async () => { reading.resolve(); return result.promise; }, {
    legacy: false, onModelsChanged: provider => updates.push(provider),
  });
  const adapter = tag => ({ async listModels() { return [tag]; }, async resolveModel() { return tag; } });
  const mixed = createMigratingAdapter(adapter('native'), adapter('modern'), () => f.facade.binding(id), {
    modelMode: () => f.facade.modelMode(id),
  });
  try {
    assert.deepEqual(await mixed.listModels(), []);
    assert.equal(await mixed.resolveModel(), 'native'); // saved selections aren't rewritten
    await f.facade.signIn(id); await reading.promise;
    assert.deepEqual(await mixed.listModels(), []);
    const login = f.native.get(id).operation.done;
    result.resolve(quota); await login;
    assert.deepEqual(updates, ['codex-account-2']);
    assert.deepEqual(await mixed.listModels(), ['native']);
    const logout = f.facade.logout(id);
    assert.deepEqual(await mixed.listModels(), []);
    await logout;
    assert.deepEqual(updates, ['codex-account-2', 'codex-account-2']);
    assert.deepEqual(await mixed.listModels(), []);
  } finally { result.resolve(quota); await f.facade.dispose(); }
});
test('migration retains working modern route until real quota read succeeds', async () => {
  const reading = deferred(), result = deferred();
  const f = await fixture(async () => { reading.resolve(); return result.promise; });
  const oldBinding = await f.facade.binding('account-2');
  await f.facade.signIn('account-2'); await reading.promise;
  assert.equal(await f.facade.mode('account-2'), 'chatgpt');
  assert.equal((await f.facade.status('account-2')).fallbackActive, true);
  assert.equal(await f.facade.modelMode('account-2'), 'chatgpt');
  assert.equal(await f.native.get('account-2').store.read('openai-codex'), undefined);
  result.resolve(quota); await f.native.get('account-2').operation.done;
  assert.equal(await f.facade.mode('account-2'), 'codex');
  assert.equal((await f.facade.status('account-2')).status, 'signed-in');
  await f.facade.assertBinding('account-2', oldBinding); // retained modern prepared calls do not switch backend
  const nativeBinding = await f.facade.binding('account-2');
  assert.deepEqual(await f.modern.get('account-2').store.read('openai'), modernGrant);
  await f.facade.logout('account-2');
  await f.native.get('account-2').store.modify('openai-codex', () => nativeGrant);
  await assert.rejects(f.facade.assertBinding('account-2', nativeBinding), /Account changed/);
  await assert.rejects(f.facade.assertBinding('account-2', oldBinding), /Account changed/);
  await f.facade.dispose();
});
test('failed or unsupported quota leaves modern account intact and native uncommitted', async () => {
  for (const readUsage of [async()=>{ throw new Error('quota failed'); }, async()=>({ rateLimits: [] })]) {
    const f = await fixture(readUsage);
    await f.facade.signIn('account-2'); await f.native.get('account-2').operation?.done;
    assert.equal(await f.facade.mode('account-2'), 'chatgpt');
    const status = await f.facade.status('account-2');
    assert.equal(status.status, 'signed-in'); assert.equal(status.migrationStatus, 'error');
    assert.equal(await f.native.get('account-2').store.read('openai-codex'), undefined);
    await f.facade.dispose();
  }
});
test('cancel during staged quota verification cannot commit or delete old authorization', async () => {
  const reading = deferred(), result = deferred();
  const f = await fixture(async()=>{ reading.resolve(); return result.promise; });
  await f.facade.signIn('account-2'); await reading.promise;
  const cancellation = f.facade.cancel('account-2'); result.resolve(quota); await cancellation;
  assert.equal(await f.facade.mode('account-2'), 'chatgpt');
  assert.equal(await f.native.get('account-2').store.read('openai-codex'), undefined);
  await f.facade.dispose();
});
test('workspace selection validates offered id and keeps challenge out of agent status', async () => {
  const shown = deferred(); let chosen;
  const f = await fixture(async()=>quota);
  f.native.login = async (interaction, store) => {
    interaction.notify({ type: 'auth_url', url: 'https://auth.openai.com/oauth/authorize' });
    const answer = interaction.prompt({ type: 'select', options: [{ id: 'workspace:allowed', label: 'Personal (Plus)' }] });
    shown.resolve(); chosen = await answer;
    await store.modify('openai-codex', ()=>nativeGrant);
  };
  await f.facade.signIn('account-2'); await shown.promise;
  assert.equal((await f.facade.status('account-2')).challenge.method, 'workspace');
  assert.equal((await f.facade.list(false)).accounts[0].challenge, undefined);
  const attemptId = (await f.facade.status('account-2')).challenge.attemptId;
  await assert.rejects(f.facade.selectWorkspace('account-2', 'workspace:other', attemptId));
  await assert.rejects(f.facade.selectWorkspace('account-2', 'workspace:allowed', 'stale-attempt'));
  await f.facade.selectWorkspace('account-2', 'workspace:allowed', attemptId);
  await f.native.get('account-2').operation?.done;
  assert.equal(chosen, 'workspace:allowed'); await f.facade.dispose();
});
test('prepared calls keep their backend generation when the slot migrates', async () => {
  let mode = 'chatgpt';
  const adapter = tag => ({ async prepareCall() { return { model: { id: 'test' }, async *stream() { yield tag; } }; }, async *stream(){ yield tag; } });
  const mixed = createMigratingAdapter(adapter('native'), adapter('modern'), async()=>mode);
  const old = await mixed.prepareCall(); mode = 'codex'; const next = await mixed.prepareCall();
  const collect = async source => { const out=[]; for await(const value of source)out.push(value); return out; };
  assert.deepEqual(await collect(old.stream()), ['modern']); assert.deepEqual(await collect(next.stream()), ['native']);
});
