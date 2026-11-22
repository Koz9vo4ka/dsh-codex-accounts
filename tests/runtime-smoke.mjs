// Run with the installed Electron runtime (ASAR-aware). No network or user credentials.
import { registerHooks, createRequire } from 'node:module';
import assert from 'node:assert/strict';
import path from 'node:path';
const anchor = process.env.DSH_INSTALL_DIR;
if (!anchor) throw new Error('DSH_INSTALL_DIR required');
const runtimeRequire = createRequire(path.join(anchor, 'package.json'));
let resolving = false;
registerHooks({ resolve(specifier, context, nextResolve) {
  if (!resolving && specifier.startsWith('@deepseek-ai/')) {
    let filename;
    resolving = true;
    try { filename = runtimeRequire.resolve(specifier); } finally { resolving = false; }
    return nextResolve(filename, context);
  }
  return nextResolve(specifier, context);
} });
const { apply } = await import('../lib/index-0.3.4.js');
const adapters = new Map(), routes = new Map(), cleanups = [];
let registeredTool, guard;
const noNetwork = async () => { throw new Error('Network forbidden in smoke test'); };
const ctx = {
  openAICodex: { proxy: { fetch: noNetwork } },
  credentials: { async readRecord() { return undefined; }, async modifyRecord() { throw new Error('Credential writes forbidden in smoke test'); }, async deleteRecord() { throw new Error('Credential deletion forbidden in smoke test'); } },
  effect(fn) { const cleanup = fn(); if (cleanup) cleanups.push(cleanup); },
  get() { return undefined; },
  llm: {
    listProviders() { return [{ id: 'openai-codex' }, ...[...adapters.keys()].map(id => ({ id }))]; },
    registerAdapter(ids, adapter) { for (const id of ids) adapters.set(id, adapter); },
  },
  webServer: { register(route) { routes.set(route.path, route); return () => routes.delete(route.path); } },
  tools: { register(tool) { registeredTool = tool; }, guard(fn) { guard = fn; return () => {}; } },
};
apply(ctx, { accounts: [2, 3, 4].map(n => ({ id: `account-${n}`, label: `Codex ${n}` })) });
assert.equal(adapters.size, 3); assert.equal(routes.size, 27); assert.equal(typeof guard, 'function');
const summaries = await Promise.all([...adapters].map(async ([provider, adapter]) => {
  const models = await adapter.listModels(provider);
  assert.ok(models.length > 0, `${provider} has models`);
  assert.ok(models.every(model => model.provider === provider));
  const prepared = await adapter.prepareCall(provider, models[0].id);
  assert.equal(prepared.model.provider, provider);
  assert.equal(typeof prepared.stream, 'function');
  return { provider, name: adapter.providerInfo(provider).name, models: models.length, firstModel: models[0].id };
}));
const status = JSON.parse(await registeredTool.execute({ action: 'list' }));
assert.equal(status.accounts.length, 3);
assert.ok(status.accounts.every(account => account.status === 'signed-out'));
for (const dispose of cleanups.reverse()) await dispose();
assert.equal(routes.size, 0);
console.log(JSON.stringify({ passed: true, networkRequests: 0, credentialWrites: 0, providers: summaries }, null, 2));
