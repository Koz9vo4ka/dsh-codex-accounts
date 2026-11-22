import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTokenResponse } from '../vendor/dsh-codex/token-response.ts';
const jwt=claims=>[Buffer.from('{"alg":"none"}').toString('base64url'),Buffer.from(JSON.stringify(claims)).toString('base64url'),'synthetic'].join('.');
const auth=id=>({'https://api.openai.com/auth':{chatgpt_account_id:id}});
const access=jwt(auth('A'));
const idToken=jwt({...auth('A'),email:'a@example.invalid'});
const raw=(extras={})=>({access_token:access,refresh_token:'refresh-A',expires_in:3600,...extras});
const initial=()=>parseTokenResponse(raw({id_token:idToken}),{now:1000});
const code=expected=>error=>{assert.equal(error.code,expected);assert.ok(!error.message.includes('synthetic'));return true;};

test('initial exchange preserves complete tokens, identity and optional email',()=>{
  assert.deepEqual(initial(),{type:'oauth',access,refresh:'refresh-A',expires:3601000,accountId:'A',idToken,email:'a@example.invalid'});
});
test('initial exchange accepts absent ID token without an unnecessary refresh',()=>{
  const value=parseTokenResponse(raw(),{now:1000});assert.equal(value.accountId,'A');assert.equal(Object.hasOwn(value,'idToken'),false);
});
test('refresh omitting refresh_token and id_token retains same-account data',()=>{
  const previous=initial();const refreshed=parseTokenResponse({access_token:access,expires_in:7200},{previous,now:2000});
  assert.equal(refreshed.refresh,previous.refresh);assert.equal(refreshed.idToken,idToken);assert.equal(refreshed.email,previous.email);assert.equal(refreshed.expires,7202000);
  const withoutId=parseTokenResponse(raw(),{now:1000});
  assert.equal(parseTokenResponse({access_token:access,expires_in:5},{previous:withoutId}).idToken,undefined);
});
test('refresh rotates token when returned and uses new validated ID metadata',()=>{
  const nextId=jwt({...auth('A'),email:'new@example.invalid'});
  const value=parseTokenResponse(raw({refresh_token:'rotated',id_token:nextId}),{previous:initial()});
  assert.equal(value.refresh,'rotated');assert.equal(value.idToken,nextId);assert.equal(value.email,'new@example.invalid');
});
test('never accepts a change of account or mismatched ID token',()=>{
  assert.throws(()=>parseTokenResponse(raw({access_token:jwt(auth('B'))}),{previous:initial()}),code('OAUTH_TOKEN_ACCOUNT_MISMATCH'));
  assert.throws(()=>parseTokenResponse(raw({id_token:jwt(auth('B'))})),code('OAUTH_TOKEN_ACCOUNT_MISMATCH'));
  assert.throws(()=>parseTokenResponse(raw(),{previous:{...initial(),accountId:'B'}}),code('OAUTH_TOKEN_ACCOUNT_MISMATCH'));
  assert.throws(()=>parseTokenResponse(raw(),{previous:{...initial(),idToken:jwt(auth('B'))}}),code('OAUTH_TOKEN_ACCOUNT_MISMATCH'));
});
test('workspace-bound refresh retains stale raw ID only with three-way same-user proof',()=>{
  const token=(workspace,user)=>jwt({'https://api.openai.com/auth':{chatgpt_account_id:workspace,...(user===undefined?{}:{chatgpt_user_id:user})}});
  const staleId=token('old-workspace','user-A');
  const previous={type:'oauth',access:token('selected-workspace','user-A'),refresh:'original-refresh',accountId:'selected-workspace',idToken:staleId,expires:1000};
  const refreshed=parseTokenResponse(raw({access_token:token('selected-workspace','user-A')}),{previous});
  assert.equal(refreshed.accountId,'selected-workspace');assert.equal(refreshed.idToken,staleId);
  for(const newUser of ['user-B',undefined]) assert.throws(()=>parseTokenResponse(raw({access_token:token('selected-workspace',newUser)}),{previous}),code('OAUTH_TOKEN_ACCOUNT_MISMATCH'));
  assert.throws(()=>parseTokenResponse(raw({access_token:token('selected-workspace','user-A')}),{previous:{...previous,access:token('selected-workspace','user-B')}}),code('OAUTH_TOKEN_ACCOUNT_MISMATCH'));
  // A newly returned inconsistent ID token still fails; only retained metadata has this exception.
  assert.throws(()=>parseTokenResponse(raw({access_token:token('selected-workspace','user-A'),id_token:staleId}),{previous}),code('OAUTH_TOKEN_ACCOUNT_MISMATCH'));
  assert.throws(()=>parseTokenResponse(raw({access_token:token('other-workspace','user-A')}),{previous}),code('OAUTH_TOKEN_ACCOUNT_MISMATCH'));
});
test('rejects malformed nested identity claims and missing identity',()=>{
  for(const claims of [{},{'https://api.openai.com/auth':null},{'https://api.openai.com/auth':[]},{'https://api.openai.com/auth':'A'},auth(null),auth({}),auth(123),auth('')]){
    assert.throws(()=>parseTokenResponse(raw({access_token:jwt(claims)})),code('OAUTH_TOKEN_MISSING_ACCOUNT'));
  }
  assert.throws(()=>parseTokenResponse(raw({id_token:jwt(auth({}))})),code('OAUTH_TOKEN_ACCOUNT_MISMATCH'));
  for(const malformed of [null,[],123,'A']) assert.throws(()=>parseTokenResponse(raw({id_token:jwt({'https://api.openai.com/auth':malformed})})),code('OAUTH_TOKEN_INVALID_ID'));
  // Standard OIDC ID tokens may have no ChatGPT account extension at all.
  assert.equal(parseTokenResponse(raw({id_token:jwt({email:'oidc@example.invalid'})})).accountId,'A');
});
test('missing-account diagnostics expose only allowlisted booleans and never accept ID-only identity',()=>{
  assert.throws(()=>parseTokenResponse(raw({access_token:jwt({}),id_token:idToken})),error=>{
    assert.equal(error.code,'OAUTH_TOKEN_MISSING_ACCOUNT');
    assert.deepEqual(error.hints,{hasIdToken:true,idHasAccount:true,accessHasAuthNamespace:false,accessHasAccount:false});
    assert.ok(Object.values(error.hints).every(value=>typeof value==='boolean'));
    assert.ok(!JSON.stringify(error).includes('example.invalid'));return true;
  });
  assert.throws(()=>parseTokenResponse(raw({access_token:jwt({'https://api.openai.com/auth':{}})})),error=>{
    assert.deepEqual(error.hints,{hasIdToken:false,idHasAccount:false,accessHasAuthNamespace:true,accessHasAccount:false});return true;
  });
});

test('rejects required missing values and present-but-invalid optional tokens',()=>{
  assert.throws(()=>parseTokenResponse(raw({access_token:undefined})),code('OAUTH_TOKEN_MISSING_ACCESS'));
  assert.throws(()=>parseTokenResponse(raw({refresh_token:undefined})),code('OAUTH_TOKEN_MISSING_REFRESH'));
  for(const value of [null,'',{},123]){
    assert.throws(()=>parseTokenResponse(raw({access_token:value})),code('OAUTH_TOKEN_INVALID_ACCESS'));
    assert.throws(()=>parseTokenResponse(raw({refresh_token:value}),{previous:initial()}),code('OAUTH_TOKEN_INVALID_REFRESH'));
    assert.throws(()=>parseTokenResponse(raw({id_token:value})),code('OAUTH_TOKEN_INVALID_ID'));
  }
});
test('rejects invalid expiry and malformed JWT without leaking bodies',()=>{
  for(const value of [undefined,0,-1,'3600',NaN,Infinity,1e300]) assert.throws(()=>parseTokenResponse(raw({expires_in:value})),code('OAUTH_TOKEN_INVALID_EXPIRY'));
  assert.throws(()=>parseTokenResponse(raw({access_token:'secret-response-body'})),code('OAUTH_TOKEN_INVALID_ACCESS'));
  assert.throws(()=>parseTokenResponse(raw({id_token:'secret-response-body'})),code('OAUTH_TOKEN_INVALID_ID'));
  assert.throws(()=>parseTokenResponse(null),code('OAUTH_TOKEN_INVALID_RESPONSE'));
});
