import test from 'node:test';
import assert from 'node:assert/strict';
import { parseChatGPTTokenResponse, validateChatGPTClientId, CHATGPT_DIRECT_SCOPE } from '../src/chatgpt-token-response.ts';
const now=1700000000000;
const raw=(extra={})=>({access_token:'opaque-access',refresh_token:'opaque-refresh',expires_in:3600,scope:`openid offline_access resource.invoke ${CHATGPT_DIRECT_SCOPE}`,id_token:'opaque-id-token',...extra});
const code=value=>error=>error.code===value;
test('modern grant permits opaque access and requires no legacy account identity',()=>{
  const value=parseChatGPTTokenResponse(raw(),'client_issued',{initial:true,now});
  assert.equal(value.access,'opaque-access');assert.equal(value.clientId,'client_issued');
  assert.equal(value.expires,now+3600000-180000);assert.ok(value.scopes.includes(CHATGPT_DIRECT_SCOPE));
  assert.equal(Object.hasOwn(value,'accountId'),false);assert.equal(Object.hasOwn(value,'idToken'),false);
});
test('initial exchange requires ID token presence but refresh does not',()=>{
  assert.throws(()=>parseChatGPTTokenResponse(raw({id_token:undefined}),'client_issued',{initial:true,now}),code('OAUTH_CHATGPT_MISSING_ID'));
  assert.equal(parseChatGPTTokenResponse(raw({id_token:undefined}),'client_issued',{now}).clientId,'client_issued');
});
test('direct scope, issued client ID and complete token contract are mandatory',()=>{
  assert.throws(()=>parseChatGPTTokenResponse(raw({scope:'openid profile'}),'client_issued',{now}),code('OAUTH_CHATGPT_MISSING_DIRECT_SCOPE'));
  for(const client of ['',undefined,null,'dynamic_agent_client','  ','bad\nclient']) assert.throws(()=>validateChatGPTClientId(client),code('OAUTH_CHATGPT_INVALID_CLIENT'));
  // Issued client IDs are opaque OAuth identifiers, not destinations. No invented alphabet restriction.
  assert.equal(validateChatGPTClientId('https://client.example/issued'), 'https://client.example/issued');
  for(const [key,expected] of [['access_token','OAUTH_CHATGPT_MISSING_ACCESS'],['refresh_token','OAUTH_CHATGPT_MISSING_REFRESH'],['scope','OAUTH_CHATGPT_MISSING_SCOPE']]){
    for(const value of [undefined,null,'',{},123]) assert.throws(()=>parseChatGPTTokenResponse(raw({[key]:value}),'client_issued',{now}),code(expected));
  }
});
test('malformed responses and invalid expiry fail with fixed nonsecret diagnostics',()=>{
  for(const value of [undefined,0,-1,'3600',NaN,Infinity,1e300]) assert.throws(()=>parseChatGPTTokenResponse(raw({expires_in:value}),'client_issued',{now}),code('OAUTH_CHATGPT_INVALID_EXPIRY'));
  assert.throws(()=>parseChatGPTTokenResponse(null,'client_issued',{now}),code('OAUTH_CHATGPT_INVALID_RESPONSE'));
  assert.throws(()=>parseChatGPTTokenResponse(raw({scope:'sensitive-server-body'}),'client_issued',{now}),error=>{assert.ok(!error.message.includes('sensitive'));return true;});
});
