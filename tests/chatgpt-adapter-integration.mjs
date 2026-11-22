// Actual installed DSH adapter/SDK, in-memory grants and mocked HTTP only.
import { registerHooks, createRequire } from 'node:module';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { zstdDecompressSync } from 'node:zlib';
import { Readable } from 'node:stream';
const runtimeRequire = createRequire(path.join(process.env.DSH_INSTALL_DIR, 'package.json'));
let resolving = false;
registerHooks({ resolve(specifier, context, nextResolve) {
  if (!resolving && specifier.startsWith('@deepseek-ai/')) {
    let filename; resolving = true;
    try { filename = runtimeRequire.resolve(specifier); } finally { resolving = false; }
    return nextResolve(Array.from(context.conditions).includes('require') ? filename : pathToFileURL(filename).href, context);
  }
  return nextResolve(specifier, context);
} });
const { apply } = await import('../lib/index-0.3.4.js');
const adapters = new Map(), records = new Map(), requests = [], cleanups = [];
let fetchCalls = 0, readHook, globalFastDefault = false;
const routes = new Map();
let sessionServices = {};
const nativeMode = process.env.DSH_TEST_NATIVE_CODEX === '1';
const jwt = n => `e30.${Buffer.from(JSON.stringify({ 'https://api.openai.com/auth': { chatgpt_account_id: `workspace-${n}`, chatgpt_user_id: `user-${n}` } })).toString('base64url')}.c2ln`;
const access = n => nativeMode ? jwt(n) : `opaque-fixture-account-${n}`;
for (const n of [2, 3]) records.set(`codex-accounts/${nativeMode ? 'native' : 'chatgpt'}-account-${n}`, { kind: 'grant', payload: { version: nativeMode ? 1 : 2, credential: {
  type: 'oauth', access: access(n), refresh: `fixture-refresh-${n}`, expires: Date.now() + 3600000,
  ...(nativeMode ? { accountId: `workspace-${n}` } : { clientId: `fixture-client-${n}`, scopes: ['chatgpt.tokens.use.direct'] }),
} } });
function responseSSE() {
  const item = { id: 'msg_fixture', type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'ok', annotations: [] }] };
  const response = { id: 'resp_fixture', object: 'response', created_at: 1, model: 'gpt-6-astra', output: [], status: 'in_progress' };
  const events = [
    { type: 'response.created', response },
    { type: 'response.output_item.added', output_index: 0, item: { ...item, status: 'in_progress', content: [] } },
    { type: 'response.content_part.added', output_index: 0, content_index: 0, item_id: item.id, part: { type: 'output_text', text: '', annotations: [] } },
    { type: 'response.output_text.delta', output_index: 0, content_index: 0, item_id: item.id, delta: 'ok' },
    { type: 'response.output_item.done', output_index: 0, item },
    { type: 'response.completed', response: { ...response, status: 'completed', output: [item], usage: { input_tokens: 2, output_tokens: 1, total_tokens: 3, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } } },
  ];
  return new Response(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });
}
const mockFetch = async (url, init) => {
  fetchCalls++;
  if (nativeMode && String(url) === 'https://chatgpt.com/backend-api/wham/usage') {
    assert.equal(new Headers(init.headers).get('authorization'), `Bearer ${access(2)}`);
    assert.equal(new Headers(init.headers).get('chatgpt-account-id'), 'workspace-2');
    return Response.json({ rate_limit: { allowed: true, primary_window: { used_percent: 17, limit_window_seconds: 604800, reset_at: 2000000000 } } });
  }
  assert.equal(String(url), nativeMode ? 'https://chatgpt.com/backend-api/codex/responses' : 'https://api.openai.com/v1/responses');
  const headers = new Headers(init.headers);
  const rawBody = headers.get('content-encoding') === 'zstd' ? zstdDecompressSync(Buffer.from(init.body)).toString('utf8') : typeof init.body === 'string' ? init.body : Buffer.from(init.body).toString('utf8');
  const body = JSON.parse(rawBody);
  assert.equal(body.model, 'gpt-6-astra'); assert.equal(body.store, false);
  if (nativeMode) assert.ok(['workspace-2', 'workspace-3'].includes(headers.get('chatgpt-account-id')));
  else assert.equal(headers.get('chatgpt-account-id'), null);
  assert.ok(!headers.get('authorization').includes('sk-forbidden'));
  requests.push({ bearer: headers.get('authorization'), body });
  return responseSSE();
};
let tool;
const ctx = {
  openAICodex: { proxy: { fetch() { throw new Error('stale proxy transport'); } }, fastModePreferences() { return { fastModeDefault: globalFastDefault }; } },
  credentials: {
    async readRecord(key) { if (readHook) await readHook(key); return structuredClone(records.get(key)); },
    async modifyRecord(key, fn) { const next = await fn(structuredClone(records.get(key))); if (next !== undefined) records.set(key, next); },
    async deleteRecord() { throw new Error('No deletes expected'); },
  },
  effect(fn) { const cleanup = fn(); if (cleanup) cleanups.push(cleanup); }, get(name) { return sessionServices[name]; },
  llm: { listProviders() { return [{ id: 'openai-codex' }]; }, registerAdapter(ids, adapter) { ids.forEach(id => adapters.set(id, adapter)); } },
  webServer: { register(route) { routes.set(route.path, route); return () => routes.delete(route.path); } },
  tools: { register(value) { tool = value; }, guard() { return () => {}; } },
};
process.env.OPENAI_API_KEY = 'sk-forbidden-environment-fallback';
apply(ctx, { accounts: [2, 3, 4].map(n => ({ id: `account-${n}`, label: `Codex ${n}` })) });
// A transport replacement must affect adapters that are already registered.
ctx.openAICodex.proxy = { fetch: mockFetch };
const collect = async stream => { const chunks = []; for await (const chunk of stream) chunks.push(chunk); return chunks; };
const options = provider => ({ provider, model: 'gpt-6-astra', sessionId: `test-${provider}`, system: 'Be concise.', messages: [{ role: 'user', content: [{ type: 'text', text: 'ping' }] }], tools: [] });
const outputs = await Promise.all([2, 3].map(async n => {
  const provider = `codex-account-${n}`, adapter = adapters.get(provider);
  const prepared = await adapter.prepareCall(provider, 'gpt-6-astra');
  assert.equal(prepared.model.provider, provider);
  return collect(prepared.stream(options(provider)));
}));
assert.equal(requests.length, 2, JSON.stringify(outputs));
assert.deepEqual(new Set(requests.map(request => request.bearer)), new Set([`Bearer ${access(2)}`, `Bearer ${access(3)}`]));
for (const chunks of outputs) {
  assert.ok(chunks.some(chunk => chunk.type === 'finish'), JSON.stringify(chunks));
  assert.ok(chunks.some(chunk => Object.values(chunk).includes('ok')), JSON.stringify(chunks));
  assert.ok(chunks.every(chunk => chunk.type !== 'finish' || chunk.replayState === undefined));
  assert.ok(!chunks.some(chunk => chunk.type === 'error'), JSON.stringify(chunks));
}
// An unsigned slot must not silently use the process-wide OpenAI API key.
try { await collect(adapters.get('codex-account-4').stream(options('codex-account-4'))); } catch { /* Expected auth rejection. */ }
assert.equal(requests.length, 2, JSON.stringify(outputs));
const status = JSON.parse(await tool.execute({ action: 'list' }));
assert.equal(status.originalProvider, 'openai-codex');
assert.deepEqual(status.accounts.map(account => account.status), ['signed-in', 'signed-in', 'signed-out']);
assert.deepEqual(status.accounts.map(account => account.authMode), [nativeMode ? 'codex' : 'chatgpt', nativeMode ? 'codex' : 'chatgpt', 'codex']);
if (nativeMode) {
  const usage = JSON.parse(await tool.execute({ action: 'usage', account: 'account-2' }));
  assert.equal(usage.rateLimits[0].windows[0].remainingPercent, 83);
}
if (nativeMode) {
  async function fastRequest(method, body) {
    const path = '/plugins/dsh-codex-accounts/accounts/account-2/fast-mode';
    const req = Object.assign(Readable.from(body ? [JSON.stringify(body)] : []), { method, url: `${path}?sessionId=test-codex-account-2`, socket: { remoteAddress: '127.0.0.1' }, headers: { host: 'localhost:123', origin: 'http://localhost:123', 'content-type': 'application/json' } });
    let code, result;
    await routes.get(path).handler(req, { writeHead(value) { code = value; }, end(value) { result = JSON.parse(value); } });
    assert.equal(code, 200, JSON.stringify(result)); return result;
  }
  assert.ok(requests.every(value => value.body.service_tier === undefined));
  const setting = await fastRequest('GET');
  await fastRequest('POST', { sessionId: 'test-codex-account-2', enabled: true, revision: setting.revision });
  await collect(adapters.get('codex-account-2').stream(options('codex-account-2')));
  assert.equal(requests.at(-1).body.service_tier, 'priority');
  await collect(adapters.get('codex-account-3').stream(options('codex-account-3')));
  assert.equal(requests.at(-1).body.service_tier, undefined, 'other account stays normal');
  await collect(adapters.get('codex-account-2').stream({ ...options('codex-account-2'), sessionId: 'other-session' }));
  assert.equal(requests.at(-1).body.service_tier, undefined, 'other session stays normal');
  await fastRequest('POST', { sessionId: 'test-codex-account-2', enabled: false, revision: setting.revision });
  globalFastDefault = true;
  await collect(adapters.get('codex-account-2').stream(options('codex-account-2')));
  assert.equal(requests.at(-1).body.service_tier, undefined, 'explicit OFF overrides inherited ON');
  globalFastDefault = false;
}
if (nativeMode) {
  const { Session } = await import('@deepseek-ai/dsh-session');
  const { compactCheckpointSource } = await import('@deepseek-ai/dsh-compaction/checkpoint');
  const session = Session.create('same-chat-across-accounts'), events = [];
  const append = (type, data, opts) => { const event = session.append(type, data, ...(opts ? [opts] : [])); events.push(event); return event; };
  const text = value => [{ type: 'text', text: value }];
  append('user/message', { id: 'original-task', role: 'user', source: { kind: 'user' }, content: text('Remember original task before account switch') }, { surfaceOp: 'append' });
  append('compaction/start', { compactionId: 'native-history', turn: null });
  const summary = text('<dsh-openai-codex-compaction-4f5cf1b7-v1>[{"type":"compaction","encrypted_content":"NEVER-SEND-OPAQUE-STATE"}]</dsh-openai-codex-compaction-4f5cf1b7-v1>');
  append('compaction/summary', { compactionId: 'native-history', summary, shadowedRange: { start: 0, end: 0 }, shadowedSeqs: [0], shadowedTokenCount: 100, provider: 'openai-codex', model: 'gpt-6-astra' });
  const preamble = 'This is an automatically generated checkpoint condensing an earlier span of the conversation to free up context. Treat the captured context as established background and build on it without restating it. Continue the task directly from the messages that follow, without acknowledging this checkpoint.';
  append('user/message', { id: 'checkpoint', role: 'user', source: compactCheckpointSource('native-history'), content: [...text(`${preamble}\n\n<compacted-summary>`), ...summary, ...text('</compacted-summary>')] }, { surfaceOp: { op: 'replace', startSeq: 0, endSeq: 0 }, sourceEventSeqs: [0] });
  append('compaction/end', { compactionId: 'native-history', turn: null });
  let readersClosed = 0;
  sessionServices = {
    sessions: { get(id) { assert.equal(id, session.id); return session; }, messageProjections: [], async flush() {} },
    sessionPersistence: { async open(id, mode) { assert.equal(id, session.id); assert.equal(mode, 'read'); return { async read(start, count) { return { events: events.slice(start, start + count) }; }, async close() { readersClosed++; } }; } },
  };
  const messages = [...session.deriveMessages(), { role: 'user', content: text('Continue in this same chat') }];
  for (const n of [2, 3]) {
    const provider = `codex-account-${n}`;
    await collect(adapters.get(provider).stream({ ...options(provider), sessionId: session.id, messages }));
    const request = requests.at(-1), body = JSON.stringify(request.body);
    assert.equal(request.bearer, `Bearer ${access(n)}`);
    assert.ok(body.includes('Remember original task before account switch'));
    assert.ok(body.includes('Continue in this same chat'));
    assert.ok(!body.includes('NEVER-SEND-OPAQUE-STATE'));
    assert.ok(request.body.input.every(item => item.type !== 'compaction'));
  }
  assert.equal(readersClosed, 2);
  assert.equal(session.deriveMessages()[0].source.kind, 'compact-checkpoint', 'durable history was not rewritten');
  sessionServices = {};
}
// Mentioning or discussing a complete marker is ordinary conversation, not a
// native checkpoint: it must remain text, never expand into an opaque input item.
const quotedMarker = '<dsh-openai-codex-compaction-4f5cf1b7-v1>[{"type":"compaction","encrypted_content":"synthetic-example-only"}]</dsh-openai-codex-compaction-4f5cf1b7-v1>';
await collect(adapters.get('codex-account-2').stream({ ...options('codex-account-2'), messages: [{ role: 'user', content: [{ type: 'text', text: quotedMarker }] }] }));
assert.ok(JSON.stringify(requests.at(-1).body.input).includes('synthetic-example-only'));
assert.ok(requests.at(-1).body.input.every(item => item.type !== 'compaction'));
// Changing credentials after preparation or during an async auth read must never dispatch.
const provider = 'codex-account-2', key = `codex-accounts/${nativeMode ? 'native' : 'chatgpt'}-account-2`;
const saved = structuredClone(records.get(key));
const replacement = { ...saved, payload: { ...saved.payload, owner: 'replacement-login-fixture', credential: { ...saved.payload.credential, access: access(3) } } };
let prepared = await adapters.get(provider).prepareCall(provider, 'gpt-6-astra');
const beforeStale = fetchCalls;
records.set(key, replacement);
await assert.rejects(collect(prepared.stream(options(provider))), /Account changed/);
assert.equal(fetchCalls, beforeStale);
records.set(key, saved);
prepared = await adapters.get(provider).prepareCall(provider, 'gpt-6-astra');
let reads = 0;
readHook = async requested => { if (requested === key && ++reads === 2) { readHook = undefined; records.set(key, replacement); } };
const late = await collect(prepared.stream(options(provider))).catch(error => [{ error: String(error) }]);
readHook = undefined;
assert.ok(late.some(chunk => chunk.error || (chunk.type === 'finish' && chunk.reason?.kind === 'error')), JSON.stringify(late));
assert.equal(fetchCalls, beforeStale, 'replacement account must not reach transport after asynchronous auth lookup');
records.set(key, saved);
for (const cleanup of cleanups.reverse()) await cleanup();
console.log(JSON.stringify({ passed: true, backend: nativeMode ? 'dsh-codex' : 'modern-compatibility', independentRequests: 2, quotaFixtureVerified: nativeMode, networkRequests: 0, userCredentialAccess: false, environmentFallback: false }));
