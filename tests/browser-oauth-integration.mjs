// Real patched OAuth provider; mocked OpenAI HTTP. Only test-owned localhost:1455
// callback traffic is allowed. If occupied by another process, skip without touching it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { createHash } from 'node:crypto';
import { loginOpenAICodexBrowser } from '../vendor/dsh-codex/oauth-browser.ts';
import { openaiCodexProvider } from '../vendor/dsh-codex/oauth-provider.ts';
const jwt=claims=>[Buffer.from('{"alg":"none"}').toString('base64url'),Buffer.from(JSON.stringify(claims)).toString('base64url'),'synthetic'].join('.');
const access=jwt({'https://api.openai.com/auth':{chatgpt_account_id:'test-account'}});
const idToken=jwt({'https://api.openai.com/auth':{chatgpt_account_id:'test-account'},email:'test@example.invalid'});
function listen(server) { return new Promise((resolve,reject)=>{server.once('error',reject);server.listen(1455,'127.0.0.1',resolve);}); }
function close(server) { return new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}); }
async function portAvailable() {
  const probe=createServer();
  try { await listen(probe); await close(probe); return true; }
  catch(error) { if(error.code==='EADDRINUSE') return false;throw error; }
}
const available=await portAvailable();
const options={skip:available?false:'Port 1455 already in use; existing listener left untouched',timeout:10000};
function callback(path, method='GET', host='127.0.0.1:1455') {
  return new Promise((resolve,reject)=>{
    const req=request({host:'127.0.0.1',port:1455,path,method,headers:{Host:host},agent:false,timeout:2000},res=>{
      res.resume();res.once('end',()=>resolve(res.statusCode));
    });
    req.once('error',reject);req.once('timeout',()=>req.destroy(new Error('test callback timeout')));req.end();
  });
}
globalThis.fetch=async()=>{throw new Error('External network forbidden in browser OAuth tests');};

test('browser provider uses full exchange, exact PKCE/state and no eager refresh',options,async()=>{
  let published, exchangeCount=0, callbackChecks=Promise.resolve();
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),5000);
  const transport=async(url,opts)=>{
    assert.equal(url,'https://auth.openai.com/oauth/token');exchangeCount++;
    const body=new URLSearchParams(opts.body);
    assert.equal(body.get('grant_type'),'authorization_code');assert.equal(body.get('code'),'synthetic-code');
    assert.equal(body.get('redirect_uri'),'http://localhost:1455/auth/callback');
    assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'),published.searchParams.get('code_challenge'));
    return Response.json({access_token:access,refresh_token:'synthetic-refresh',expires_in:3600,id_token:idToken});
  };
  try {
    const provider=openaiCodexProvider(transport);
    const credential=await provider.auth.oauth.login({signal:controller.signal,
      prompt:async prompt=>{assert.equal(prompt.type,'select');return 'browser';},
      notify:event=>{
        assert.equal(event.type,'auth_url');published=new URL(event.url);
        assert.equal(published.origin,'https://auth.openai.com');
        assert.equal(published.searchParams.get('id_token_add_organizations'),'true');
        const state=published.searchParams.get('state');assert.ok(state);
        callbackChecks=(async()=>{
          assert.equal(await callback(`/wrong-path?state=${state}&code=bad`),400);
          assert.equal(await callback('/auth/callback?state=wrong&code=bad'),400);
          assert.equal(await callback(`/auth/callback?state=${state}&state=${state}&code=bad`),400);
          assert.equal(await callback(`/auth/callback?state=${state}&code=bad`,'POST'),400);
          assert.equal(await callback(`/auth/callback?state=${state}&code=bad`,'GET','attacker.invalid'),400);
          assert.equal(await callback(`/auth/callback?state=${state}&code=synthetic-code`),200);
        })();
        callbackChecks.catch(error=>controller.abort(error));
      },
    });
    await callbackChecks;
    assert.equal(credential.accountId,'test-account');assert.equal(credential.idToken,idToken);assert.equal(exchangeCount,1);
    assert.equal(await portAvailable(),true,'listener closed after success');
  } finally {clearTimeout(timeout);controller.abort();}
});

test('abort closes only its own pending callback server',options,async()=>{
  const controller=new AbortController();let notified=false;
  await assert.rejects(()=>loginOpenAICodexBrowser({signal:controller.signal,prompt:async()=>{throw new Error('manual prompt must not be used');},notify:()=>{notified=true;controller.abort(new Error('test cancellation'));}},async()=>{throw new Error('token request after cancellation');}),/test cancellation/);
  assert.equal(notified,true);assert.equal(await portAvailable(),true);
});

test('occupied port reports safe error and leaves existing listener active',options,async()=>{
  const fixture=createServer((_req,res)=>res.end('test-owned listener'));await listen(fixture);
  try {
    await assert.rejects(()=>loginOpenAICodexBrowser({signal:AbortSignal.timeout(2000),prompt:async()=>'',notify:()=>{throw new Error('should not notify on occupied port');}},async()=>{throw new Error('no token request');}),error=>error.code==='OAUTH_CALLBACK_PORT_IN_USE');
    assert.equal(fixture.listening,true);assert.equal(await callback('/still-active'),200);
  } finally {await close(fixture);}
});

test('missing access account remains rejected after browser callback, listener closes',options,async()=>{
  let callbackTask;
  const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),5000);
  try {
    await assert.rejects(()=>loginOpenAICodexBrowser({signal:controller.signal,prompt:async()=>'',notify:event=>{
      const state=new URL(event.url).searchParams.get('state');
      callbackTask=callback(`/auth/callback?state=${state}&code=synthetic-code`);callbackTask.catch(error=>controller.abort(error));
    }},async()=>Response.json({access_token:jwt({}),refresh_token:'synthetic-refresh',expires_in:3600,id_token:idToken})),error=>error.code==='OAUTH_TOKEN_MISSING_ACCOUNT'&&error.hints.idHasAccount===true);
    await callbackTask;assert.equal(await portAvailable(),true);
  } finally {clearTimeout(timeout);controller.abort();}
});
