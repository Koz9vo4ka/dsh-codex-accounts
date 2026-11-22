import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { createNicknameService, normalizeNickname } from '../src/nickname.js';
import { readSmallJson } from '../src/routes.js';

function fixture() {
  let current = { accounts: [{ id: 'account-2', label: 'Codex 2' }], nicknames: [{ id: 'original', nickname: 'Main' }], unrelated: { preserved: true } };
  let edits = 0;
  const manager = { accounts: new Map([['account-2', {}]]), async list() { return { accounts: [{ id: 'account-2', provider: 'codex-account-2', label: 'Codex 2', status: 'signed-in', authMode: 'codex', challenge: { secret: 'never-public' }, accountId: 'never-public' }] }; } };
  const config = { nicknames: { get: () => current.nicknames } };
  const ctx = { fiber: { entry: 'row' }, get() { return { async edit(entry, change) { assert.equal(entry, 'row'); current = change(current); edits++; } }; } };
  return { service: createNicknameService(ctx, config, manager), get: () => current, edits: () => edits, ctx, config, manager };
}
test('nickname edits persist through current config and update volatile metadata without auth changes', async () => {
  const f = fixture();
  await f.service.rename('account-2', '  Работа  ');
  assert.equal((await f.service.metadata()).accounts[1].nickname, 'Работа');
  assert.equal(f.get().nicknames[0].nickname, 'Main');
  assert.deepEqual(f.get().unrelated, { preserved: true });
  assert.deepEqual(f.get().accounts, [{ id: 'account-2', label: 'Codex 2' }]);
  assert.ok(!JSON.stringify(await f.service.metadata()).includes('never-public'));
  await f.service.rename('account-2', '');
  assert.equal((await f.service.metadata()).accounts[1].nickname, 'Codex 2');
  assert.equal(f.edits(), 2);
});
test('nickname rejects unknown slots, long/control/bidi input and unavailable config editor', async () => {
  const f = fixture();
  await assert.rejects(f.service.rename('unknown', 'x'));
  for (const value of [null, 1, 'x'.repeat(61), 'a\nb', 'a\u202eb']) assert.throws(() => normalizeNickname(value));
  assert.equal(normalizeNickname('   '), '');
  const unavailable = createNicknameService({ get() {}, fiber: {} }, f.config, f.manager);
  await assert.rejects(unavailable.rename('original', 'X'));
  assert.equal(f.edits(), 0);
});
test('small JSON parser enforces content type, object shape and byte budget', async () => {
  const request = (body, type = 'application/json') => Object.assign(Readable.from([body]), { headers: { 'content-type': type } });
  assert.deepEqual(await readSmallJson(request('{"nickname":"Работа"}')), { nickname: 'Работа' });
  await assert.rejects(readSmallJson(request('[]')));
  await assert.rejects(readSmallJson(request('{}', 'text/plain')));
  await assert.rejects(readSmallJson(request('x'.repeat(2049))));
  await assert.rejects(readSmallJson(request('{bad')));
});
