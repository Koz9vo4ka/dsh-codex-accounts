import test from 'node:test';
import assert from 'node:assert/strict';
import { createToolIsolationGuard, installToolIsolation } from '../src/tool-isolation.js';
const alias='codex-account-2';
function agent(current, request=current) {
  return { model:{current:()=>current===undefined?undefined:{provider:current}},session:{requestHeader:()=>request===undefined?undefined:{config:{provider:request}}} };
}
test('blocks original-account tools but not ordinary tools for aliases',()=>{
  const guard=createToolIsolationGuard([alias]);
  for(const name of ['web_search','imagegen']) assert.match(guard({name,agent:agent(alias)}),/original account/);
  assert.equal(guard({name:'bash',agent:agent(alias)}),undefined);
  assert.equal(guard({name:'read_image',agent:agent(alias)}),undefined);
  assert.equal(guard({name:'imagegen',agent:agent('openai-codex')}),undefined);
});
test('checks route on every execution and covers pending model switches',()=>{
  const guard=createToolIsolationGuard([alias]);
  let current='openai-codex',request='openai-codex';
  const live={model:{current:()=>({provider:current})},session:{requestHeader:()=>({config:{provider:request}})}};
  assert.equal(guard({name:'web_search',agent:live}),undefined);
  current=alias;assert.ok(guard({name:'web_search',agent:live}));
  current='openai-codex';request=alias;assert.ok(guard({name:'web_search',agent:live}));
  request='openai-codex';assert.equal(guard({name:'web_search',agent:live}),undefined);
});
test('uses execution agent before initiator fallback, including nested dispatches',()=>{
  const guard=createToolIsolationGuard([alias],()=>agent(alias));
  assert.ok(guard({name:'imagegen'}));
  assert.equal(guard({name:'imagegen',agent:agent('openai-codex')}),undefined);
  assert.ok(guard({name:'imagegen',agent:agent(alias),parent:Symbol()}));
});
test('registration returns context-owned disposer',()=>{
  const dispose=()=>{};let guard;
  const ctx={tools:{guard:g=>(guard=g,dispose)},get:()=>undefined};
  assert.equal(installToolIsolation(ctx,[alias]),dispose);
  assert.ok(guard({name:'web_search',agent:agent(alias)}));
});
