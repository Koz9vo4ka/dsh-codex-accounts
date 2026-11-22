// Modern pi-ai provider/model registry with mocked OAuth fetch and test-owned loopback callback.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { createHash } from 'node:crypto';
import { createChatGPTProvider, loginChatGPT, refreshChatGPTCredential, CHATGPT_TOKEN_URL } from '../src/chatgpt-oauth.ts';
const device='12345678-ABCD-4321-1234-123456789ABC';
const direct='chatgpt.tokens.use.direct';
const tokens=(extras={})=>({access_token:'opaque-modern-access',refresh_token:'opaque-modern-refresh',id_token:'opaque-id',scope:`openid offline_access resource.invoke ${direct}`,expires_in:3600,...extras});
function listen(server){return new Promise((resolve,reject)=>{server.once('error',reject);server.listen(1455,'127.0.0.1',resolve);});}
function close(server){return new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});}
async function freePort(){const fixture=createServer();try{await listen(fixture);await close(fixture);return true;}catch(error){if(error.code==='EADDRINUSE')return false;throw error;}}
const available=await freePort();
const loopback={skip:available?false:'Port 1455 belongs to another listener; left untouched',timeout:10000};
function callback(path,method='GET',host='127.0.0.1:1455'){
  return new Promise((resolve,reject)=>{const req=request({host:'127.0.0.1',port:1455,path,method,headers:{Host:host},agent:false,timeout:2000},res=>{res.resume();res.on('end',()=>resolve(res.statusCode));});req.on('error',reject);req.on('timeout',()=>req.destroy(new Error('fixture timeout')));req.end();});
}
globalThis.fetch=async()=>{throw new Error('External network forbidden');};

test('modern dynamic registration callback and exchange use exact issued client + resource contract',loopback,async()=>{
  let authUrl,checks=Promise.resolve(),saved,writes=0,calls=0;
  const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),5000);
  const store={read:async()=>saved,list:async()=>[],modify:async(provider,fn)=>{assert.equal(provider,'openai');saved=await fn(saved);writes++;return saved;},delete:async()=>{throw new Error('unexpected delete');}};
  const transport=async(url,opts)=>{
    assert.equal(url,CHATGPT_TOKEN_URL);calls++;
    const body=new URLSearchParams(opts.body);
    assert.equal(body.get('client_id'),'client_issued');assert.equal(body.get('grant_type'),'authorization_code');
    assert.equal(body.get('resource'),'https://api.openai.com/v1');assert.equal(body.get('redirect_uri'),'http://127.0.0.1:1455/auth/callback');
    assert.equal(body.get('code'),'synthetic-code');
    assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'),authUrl.searchParams.get('code_challenge'));
    return Response.json(tokens());
  };
  try{
    await loginChatGPT({signal:controller.signal,prompt:async()=>{throw new Error('No manual prompts permitted');},notify:event=>{
      if(event.type==='progress')return;
      assert.equal(event.type,'auth_url');authUrl=new URL(event.url);
      assert.equal(authUrl.origin,'https://auth.openai.com');assert.equal(authUrl.pathname,'/api/accounts/authorize');
      assert.equal(authUrl.searchParams.get('client_id'),'dynamic_agent_client');
      assert.equal(authUrl.searchParams.get('ext_agent_host_id'),`urn:uuid:${device.toLowerCase()}`);
      assert.equal(authUrl.searchParams.get('resource'),'https://api.openai.com/v1');
      assert.ok(authUrl.searchParams.get('scope').split(' ').includes(direct));assert.ok(authUrl.searchParams.get('nonce'));
      const state=authUrl.searchParams.get('state');
      checks=(async()=>{
        assert.equal(await callback(`/auth/callback?state=wrong&code=x&client_id=client_issued`),400);
        assert.equal(await callback(`/wrong?state=${state}&code=x&client_id=client_issued`),400);
        assert.equal(await callback(`/auth/callback?state=${state}&code=x`),400);
        assert.equal(await callback(`/auth/callback?state=${state}&code=x&client_id=dynamic_agent_client`),400);
        assert.equal(await callback(`/auth/callback?state=${state}&code=x&client_id=one&client_id=two`),400);
        assert.equal(await callback(`/auth/callback?state=${state}&code=x&client_id=client_issued`,'POST'),400);
        assert.equal(await callback(`/auth/callback?state=${state}&code=x&client_id=client_issued`,'GET','attacker.invalid'),400);
        assert.equal(await callback(`/auth/callback?state=${state}&code=synthetic-code&client_id=client_issued`),200);
      })();checks.catch(error=>controller.abort(error));
    }},store,transport,device);
    await checks;assert.equal(calls,1);assert.equal(writes,1);assert.equal(saved.clientId,'client_issued');assert.equal(saved.accountId,undefined);
    assert.deepEqual(await createChatGPTProvider(transport).auth.oauth.toAuth(saved),{apiKey:'opaque-modern-access'});
    assert.equal(await freePort(),true);
  }finally{clearTimeout(timer);controller.abort();}
});

test('modern refresh preserves issued client and never accepts legacy credential fallback',async()=>{
  const credential={type:'oauth',access:'opaque-old',refresh:'refresh-old',expires:1,clientId:'client_issued',scopes:[direct]};let calls=0;
  const refreshed=await refreshChatGPTCredential(credential,AbortSignal.timeout(5000),async(url,opts)=>{
    calls++;assert.equal(url,CHATGPT_TOKEN_URL);const body=new URLSearchParams(opts.body);
    assert.equal(body.get('grant_type'),'refresh_token');assert.equal(body.get('client_id'),'client_issued');assert.equal(body.get('refresh_token'),'refresh-old');assert.equal(body.get('resource'),'https://api.openai.com/v1');
    return Response.json(tokens({id_token:undefined,refresh_token:'rotated'}));
  });
  assert.equal(refreshed.clientId,'client_issued');assert.equal(refreshed.refresh,'rotated');assert.equal(calls,1);
  await assert.rejects(()=>refreshChatGPTCredential({type:'oauth',access:'legacy',refresh:'legacy',expires:1,accountId:'legacy-account'},AbortSignal.timeout(5000),async()=>{throw new Error('must reject before request');}),error=>error.code==='OAUTH_CHATGPT_INVALID_CLIENT');
  await assert.rejects(()=>refreshChatGPTCredential({...credential,scopes:['openid']},AbortSignal.timeout(5000),async()=>{throw new Error('must reject before request');}),error=>error.code==='OAUTH_CHATGPT_INVALID_STORED_GRANT');
  await assert.rejects(()=>createChatGPTProvider().auth.oauth.toAuth({type:'oauth',access:'legacy',refresh:'legacy',expires:1,accountId:'legacy-account'}),error=>error.code==='OAUTH_CHATGPT_INVALID_CLIENT');
});

test('HTTP failures do not read or expose server token bodies',async()=>{
  const credential={type:'oauth',access:'opaque',refresh:'refresh',expires:1,clientId:'client_issued',scopes:[direct]};
  await assert.rejects(()=>refreshChatGPTCredential(credential,AbortSignal.timeout(2000),async()=>({ok:false,status:401,text:()=>{throw new Error('response body must never be read');}})),error=>error.code==='OAUTH_CHATGPT_TOKEN_HTTP'&&error.status===401&&!error.message.includes('opaque'));
});

test('abort cleans owned listener; occupied listener is never interrupted',loopback,async()=>{
  const controller=new AbortController();const provider=createChatGPTProvider(async()=>{throw new Error('no request');});
  await assert.rejects(()=>provider.auth.oauth.login({signal:controller.signal,prompt:async()=>'',notify:()=>controller.abort(new Error('test abort'))},{getDeviceId:()=>device}),/test abort/);
  assert.equal(await freePort(),true);
  const fixture=createServer((_req,res)=>res.end('still owned'));await listen(fixture);
  try{
    await assert.rejects(()=>provider.auth.oauth.login({signal:AbortSignal.timeout(2000),prompt:async()=>'',notify:()=>{throw new Error('no notification');}},{getDeviceId:()=>device}),error=>error.code==='OAUTH_CALLBACK_PORT_IN_USE');
    assert.equal(fixture.listening,true);assert.equal(await callback('/probe'),200);
  }finally{await close(fixture);}
});

test('invalid installation UUID fails before binding or OAuth',async()=>{
  const provider=createChatGPTProvider(async()=>{throw new Error('no request');});
  await assert.rejects(()=>provider.auth.oauth.login({signal:AbortSignal.timeout(2000),prompt:async()=>'',notify:()=>{throw new Error('no notification');}},{getDeviceId:()=> 'not-a-uuid'}),error=>error.code==='OAUTH_CHATGPT_INVALID_DEVICE');
});
