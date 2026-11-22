import { test } from 'node:test';
import assert from 'node:assert/strict';
import { authFailure, loginStage } from '../src/auth-errors.js';

test('reports allowlisted OAuth stages and HTTP statuses without provider response text', () => {
  assert.equal(authFailure(new Error('OpenAI Codex token refresh failed (403)')).code, 'OAUTH_HTTP_403');
  assert.equal(authFailure(new Error('OpenAI Codex token exchange failed (400)')).stage, 'token-exchange');
  const error = new Error('OpenAI Codex device authorization failed (400: secret-token-value)');
  assert.ok(!JSON.stringify(authFailure(error)).includes('secret-token-value'));
});
test('walks credential error causes but never displays raw values', () => {
  const outer = new Error('Credential store modify failed for openai-codex', { cause: Object.assign(new Error('sensitive path and token'), { code: 'EACCES' }) });
  assert.equal(authFailure(outer).code, 'CREDENTIAL_STORAGE_DENIED');
  assert.ok(!JSON.stringify(authFailure(outer)).includes('sensitive'));
  assert.equal(authFailure(new Error('OpenAI Codex token refresh missing id_token')).code, 'OAUTH_INVALID_REFRESH');
  assert.equal(authFailure(new Error('access=secret refresh=secret'), 'token-refresh').code, 'OAUTH_FAILED');
  assert.ok(!JSON.stringify(authFailure(new Error('access=secret'))).includes('secret'));
});
test('uses detailed safe parser codes without forwarding raw messages', () => {
  const failure = authFailure(Object.assign(new Error('secret-token-value'), { code: 'OAUTH_TOKEN_ACCOUNT_MISMATCH', phase: 'exchange' }));
  assert.equal(failure.code, 'OAUTH_TOKEN_ACCOUNT_MISMATCH');
  assert.equal(failure.stage, 'token-exchange');
  assert.ok(!JSON.stringify(failure).includes('secret-token-value'));
  const withHints = authFailure(Object.assign(new Error('secret'), { code: 'OAUTH_TOKEN_MISSING_ACCOUNT', phase: 'exchange', identityHints: { hasIdToken: true, idHasAccount: false, accessHasAuthNamespace: 'secret', accessHasAccount: false, raw: 'secret' } }));
  assert.deepEqual(withHints.hints, { hasIdToken: true, idHasAccount: false, accessHasAccount: false });
  assert.ok(!JSON.stringify(withHints).includes('secret'));
  assert.equal(authFailure(Object.assign(new Error('secret'), { code: 'secret' })).code, 'OAUTH_FAILED');
});
test('workspace diagnostics allow only bounded aggregate counters', () => {
  const error = Object.assign(new Error('secret response'), { code: 'OAUTH_WORKSPACE_NO_ELIGIBLE_ACCOUNT', hints: { workspaceCount: 3, accessDenied: 1, deactivated: -1, unsupportedRouting: 201, accessFlagAbsent: 'secret', accountId: 'secret' } });
  const result = authFailure(error, 'workspace-discovery');
  assert.deepEqual(result.hints, { workspaceCount: 3, accessDenied: 1 });
  assert.ok(!JSON.stringify(result).includes('secret'));
});
test('derives stage only from known endpoint and grant type', () => {
  assert.equal(loginStage('https://auth.openai.com/oauth/token', { body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: 'secret' }) }), 'token-refresh');
  assert.equal(loginStage('https://auth.openai.com/api/accounts/deviceauth/token'), 'authorization');
  assert.equal(loginStage('https://evil.test/oauth/token'), undefined);
});
