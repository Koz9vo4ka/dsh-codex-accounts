import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { AccountFastModes, createFastModeActions, validFastModeSession } from '../src/fast-mode.js';
import { registerRoutes, BASE_PATH } from '../src/routes.js';

test('Fast Mode isolates account, login generation and session; explicit OFF overrides default', () => {
  let defaultValue = false;
  const state = new AccountFastModes(() => defaultValue);
  state.set('a', 'login-1', 'session-1', true);
  assert.equal(state.get('a', 'login-1', 'session-1'), true);
  for (const args of [['b','login-1','session-1'], ['a','login-2','session-1'], ['a','login-1','session-2']]) assert.equal(state.get(...args), false);
  defaultValue = true; state.set('a', 'login-1', 'session-1', false);
  assert.equal(state.get('a', 'login-1', 'session-1'), false);
  assert.equal(state.get('b', 'login-1', 'session-1'), true);
  state.clear(); assert.equal(state.get('a', 'login-1', 'session-1'), true);
});
test('Fast Mode storage bounded and rejects malformed values', () => {
  const state = new AccountFastModes(() => false, 2);
  for (const id of ['1','2','3']) state.set('a','v',id,true);
  assert.equal(state.get('a','v','1'),false); assert.equal(state.values.size,2);
  for(const value of ['', ' ', null, 'x'.repeat(257), 'x\ny']) assert.equal(validFastModeSession(value),false);
  assert.throws(()=>state.set('a','v','s','true'));
});
test('Fast Mode actions reject stale login revision and non-native accounts', async () => {
  let version = 'one', mode = 'codex';
  const manager = { async binding(id) { if(id!=='a')throw new Error('unknown'); return {mode,generation:0,version}; }, async status(){return{status:'signed-in'};}, async assertBinding(_id,b){assert.equal(b.version,version);} };
  const actions = createFastModeActions(manager,new AccountFastModes());
  const initial = await actions.read('a','session');
  assert.equal((await actions.set('a','session',true,initial.revision)).enabled,true);
  version='two'; await assert.rejects(actions.set('a','session',true,initial.revision));
  assert.equal((await actions.read('a','session')).enabled,false);
  mode='chatgpt'; await assert.rejects(actions.read('a','session'));
  await assert.rejects(actions.read('unknown','session'));
});
test('Fast Mode HTTP uses same-origin bounded JSON and exact session address', async () => {
  const routes = new Map(), calls=[];
  const manager={accounts:new Map([['a',{}]])};
  registerRoutes({webServer:{register(route){routes.set(route.path,route);return()=>{};}}},manager,undefined,{
    async read(id,sessionId){calls.push([id,sessionId]);return{enabled:false,revision:'v'};},
    async set(...args){calls.push(args);return{enabled:args[2],revision:'v'};},
  });
  const route=routes.get(`${BASE_PATH}/accounts/a/fast-mode`);
  async function request(method,body,origin='http://localhost:123'){
    const req=Object.assign(Readable.from(body===undefined?[]:[JSON.stringify(body)]),{method,url:`${BASE_PATH}/accounts/a/fast-mode?sessionId=s%2F1`,socket:{remoteAddress:'127.0.0.1'},headers:{host:'localhost:123',origin,'content-type':'application/json'}});
    let code,value; await route.handler(req,{writeHead(c){code=c;},end(text){value=JSON.parse(text);}});return{code,value};
  }
  assert.equal((await request('GET')).code,200);
  assert.deepEqual(calls.pop(),['a','s/1']);
  assert.equal((await request('POST',{sessionId:'s2',enabled:true,revision:'v'})).code,200);
  assert.deepEqual(calls.pop(),['a','s2',true,'v']);
  assert.equal((await request('POST',{},'https://evil.test')).code,403);
  assert.equal((await request('DELETE')).code,405);
});
