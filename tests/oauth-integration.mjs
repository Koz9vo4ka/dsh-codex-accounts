// Actual installed dsh-codex device OAuth + actual account store. Mock HTTP only;
// no user secrets or external requests; one disposable synthetic credential file.
import { registerHooks, createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
const anchor = process.env.DSH_INSTALL_DIR;
if (!anchor) throw new Error('Run using DSH Electron runtime and DSH_INSTALL_DIR');
const runtimeRequire = createRequire(path.join(anchor, 'package.json'));
const runtimeParent = pathToFileURL(path.join(anchor, 'package.json')).href;
let resolving = false;
registerHooks({ resolve(specifier, context, nextResolve) {
  if (!resolving && specifier.startsWith('@deepseek-ai/')) {
    let filename; resolving = true;
    try { filename=runtimeRequire.resolve(specifier); } finally { resolving=false; }
    return nextResolve(filename,context);
  }
  if (specifier.startsWith('@earendil-works/pi-ai')) return nextResolve(specifier,{...context,parentURL:runtimeParent});
  try { return nextResolve(specifier,context); } catch (error) {
    if (!specifier.startsWith('.') && !specifier.startsWith('/') && !specifier.includes(':')) return nextResolve(specifier,{...context,parentURL:runtimeParent});
    throw error;
  }
} });
const installedCodex=path.join(process.env.DSH_PROFILE_DIR ?? path.join((await import('node:os')).homedir(), '.dsh', 'profiles', 'desktop'),'node_modules/dsh-codex/lib/index.js');
const { loginOpenAICodex }=await import(pathToFileURL(installedCodex).href);
const { AccountCredentialStore, INNER_PROVIDER }=await import('../src/credential-store.js');
const { AccountManager }=await import('../src/accounts.js');
const { loginAccount }=await import('../src/oauth-login.ts');
const { refreshOpenAICodexCredential }=await import('../vendor/dsh-codex/oauth-provider.ts');
const { credentialKey }=await import('@deepseek-ai/dsh-credentials');
const jwt=claims => [Buffer.from('{"alg":"none"}').toString('base64url'),Buffer.from(JSON.stringify(claims)).toString('base64url'),'fake-signature'].join('.');
const access=jwt({'https://api.openai.com/auth':{chatgpt_account_id:'test-account'}});
const idToken=jwt({email:'test@example.invalid','https://api.openai.com/auth':{chatgpt_account_id:'test-account'}});
let requests=[], writes=0, record;
const backing={
  async readRecord() { return record===undefined?undefined:structuredClone(record); },
  async modifyRecord(key,fn) {
    const candidate=await fn(record===undefined?undefined:structuredClone(record));
    if(candidate!==undefined) { record=structuredClone(candidate);writes++; }
    return record;
  },
  async deleteRecord() {record=undefined;},
};
const key=credentialKey('codex-accounts','test');
const store=new AccountCredentialStore(backing,key);
const mockFetch=async (url,options)=>{
  const endpoint=String(url);requests.push(endpoint.replace('https://auth.openai.com',''));
  if(endpoint.endsWith('/deviceauth/usercode')) return Response.json({device_auth_id:'fake-device',user_code:'ABCD-EFGH',interval:0});
  if(endpoint.endsWith('/deviceauth/token')) return Response.json({authorization_code:'fake-auth-code',code_verifier:'fake-verifier'});
  if(endpoint.endsWith('/oauth/token')) {
    const params=new URLSearchParams(options.body);
    assert.ok(['authorization_code','refresh_token'].includes(params.get('grant_type')));
    return Response.json({access_token:access,refresh_token:'fake-refresh',id_token:idToken,expires_in:3600,token_type:'Bearer'});
  }
  throw new Error('Unexpected mock endpoint');
};
// A process-wide network tripwire is test-only. Every real OAuth request must use mockFetch.
globalThis.fetch=async()=>{throw new Error('External network forbidden in OAuth integration test');};
let notifications=0;
try {
  await loginOpenAICodex({signal:AbortSignal.timeout(10000),prompt:async()=> 'device_code',notify:event=>{ if(event.type==='device_code')notifications++; }},store,mockFetch);
  const saved=await store.read(INNER_PROVIDER);
  assert.equal(saved.accountId,'test-account');assert.equal(saved.email,'test@example.invalid');
  assert.equal(saved.idToken,idToken);assert.equal(writes,1);assert.equal(notifications,1);
  assert.equal(requests.length,4);
  console.log(JSON.stringify({stage:'direct-login',passed:true,mockedRequests:requests,writes,recordKind:record.kind}));
  record=undefined;requests=[];writes=0;
  const manager=new AccountManager([{id:'test',label:'Test'}],{
    createStore:()=>store, login:(interaction,target)=>loginOpenAICodex(interaction,target,mockFetch),readUsage:async()=>({}),
  });
  const challenge=await manager.signIn('test');assert.equal(challenge.userCode,'ABCD-EFGH');
  const operation=manager.get('test').operation;await operation.done;
  const status=await manager.status('test');assert.equal(status.status,'signed-in');assert.equal(writes,1);
  await manager.dispose();
  console.log(JSON.stringify({stage:'manager-login',passed:true,mockedRequests:requests,writes}));
  // Verify actual DSH grant-record JSON admission and lock/write implementation,
  // using only disposable synthetic credentials under a fresh temporary directory.
  const { Context }=await import('@deepseek-ai/cordis');
  const { LocalCredentialProvider }=await import('@deepseek-ai/dsh-credentials-local');
  const directory=await mkdtemp(path.join(tmpdir(),'dsh-codex-oauth-'));
  try {
    const local=new LocalCredentialProvider(new Context(),{path:path.join(directory,'synthetic-credentials.yaml'),watch:false});
    const localStore=new AccountCredentialStore(local,key);
    requests=[];
    await loginOpenAICodex({signal:AbortSignal.timeout(10000),prompt:async()=> 'device_code',notify:()=>{}},localStore,mockFetch);
    assert.equal((await localStore.read(INNER_PROVIDER)).accountId,'test-account');
    await localStore.delete(INNER_PROVIDER);
    assert.equal(await localStore.read(INNER_PROVIDER),undefined);
    console.log(JSON.stringify({stage:'actual-local-credential-provider',passed:true,mockedRequests:requests,userCredentialAccess:false}));
  } finally {
    assert.ok(path.isAbsolute(directory)&&directory.startsWith(path.join(tmpdir(),'dsh-codex-oauth-')));
    await rm(directory,{recursive:true,force:true});
  }
  // Regression: OpenAI may omit ID tokens; successful exchange must not force
  // an immediate token refresh. Exercise the new entry point, not a fake login.
  for (const includeId of [true,false]) {
    record=undefined;requests=[];writes=0;
    const transport=async(url,opts)=>{
      if(String(url).endsWith('/oauth/token')) {
        const params=new URLSearchParams(opts.body);
        assert.equal(params.get('grant_type'),'authorization_code','no immediate refresh after exchange');
        requests.push('/oauth/token');
        return Response.json({access_token:access,refresh_token:'fake-refresh',expires_in:3600,...(includeId?{id_token:idToken}:{})});
      }
      return mockFetch(url,opts);
    };
    const currentManager=new AccountManager([{id:'test',label:'Test'}],{createStore:()=>store,login:(i,s)=>loginAccount(i,s,transport),readUsage:async()=>({})});
    await currentManager.signIn('test');await currentManager.get('test').operation.done;
    assert.equal((await currentManager.status('test')).status,'signed-in');
    assert.equal(writes,1);assert.equal(requests.length,3);
    const before=await store.read(INNER_PROVIDER);
    const refreshed=await refreshOpenAICodexCredential(before,AbortSignal.timeout(5000),async()=>Response.json({access_token:access,expires_in:7200}));
    assert.equal(refreshed.refresh,before.refresh);assert.equal(refreshed.idToken,before.idToken);assert.equal(refreshed.accountId,'test-account');
    await currentManager.dispose();
    console.log(JSON.stringify({stage:'patched-login-and-optional-refresh',passed:true,includeId,mockedLoginRequests:requests.length,writes}));
  }
  record=undefined;requests=[];writes=0;
  const otherId=jwt({'https://api.openai.com/auth':{chatgpt_account_id:'DIFFERENT'}});
  await assert.rejects(()=>loginAccount({signal:AbortSignal.timeout(10000),prompt:async()=> 'device_code',notify:()=>{}},store,async(url,opts)=>String(url).endsWith('/oauth/token')?Response.json({access_token:access,refresh_token:'fake-refresh',expires_in:3600,id_token:otherId}):mockFetch(url,opts)),error=>error.code==='OAUTH_TOKEN_ACCOUNT_MISMATCH');
  assert.equal(writes,0);assert.equal(record,undefined);
  console.log(JSON.stringify({stage:'patched-login-account-mismatch',passed:true,writes}));
} catch(error) {
  console.error('MOCK-ONLY OAuth integration failure:',error);
  console.log(JSON.stringify({passed:false,mockedRequests:requests,writes,hasRecord:record!==undefined}));
  process.exitCode=1;
}
