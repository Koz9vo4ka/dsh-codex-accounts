import test from 'node:test';
import assert from 'node:assert/strict';
import { trustedRequest } from '../src/routes.js';

test('Desktop forwarded actions keep local, origin and non-simple request checks', () => {
  const headers = {host: '127.0.0.1:10000', 'content-type':'application/json', 'x-dsh-accounts-action':'1'};
  const allowed = (extra, remoteAddress='127.0.0.1') => trustedRequest({method:'POST', headers:{...headers,...extra}, socket:{remoteAddress}});
  assert.equal(allowed({}), true);
  for (const change of [{'x-dsh-accounts-action':undefined},{'content-type':'text/plain'},{origin:'null'},{origin:'https://other.example'},{'sec-fetch-site':'cross-site'},{host:'other.example'}]) assert.equal(allowed(change),false);
  assert.equal(allowed({},'192.0.2.1'),false);
  assert.equal(allowed({origin:'http://127.0.0.1:10000','x-dsh-accounts-action':undefined}),true);
});
