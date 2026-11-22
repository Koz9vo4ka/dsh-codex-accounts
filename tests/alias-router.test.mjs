import test from 'node:test';
import assert from 'node:assert/strict';
import { createAliasRouter, innerOptions } from '../src/alias-router.js';
const A = 'openai-codex-account-a';
const B = 'openai-codex-account-b';
const replay = provider => ({ response: { kind: 'pi-ai', version: 2, provider, model: 'model', responseId: 'secret-native-id' }, blocks: [] });
const options = provider => ({ provider, model: 'model', sessionId: 'session', messages: [] });
function fake(tag) {
  const seen = [];
  return { seen,
    providerInfo: p => ({ id: p, name: 'Codex' }),
    providerRetryPolicy: p => ({ provider: p }),
    imageRequestPricing: (p, m) => ({ p, m }),
    imageRequestTarget: (p,m,i) => ({ ...i, p,m }),
    listModels: async p => [{ provider: p, id: 'model', contextWindow: 200000 }],
    resolveModel: async (p,m) => ({ provider: p, id: m, contextWindow: 200000 }),
    async prepareCall(p,m) {
      return { model: { provider: p, id:m }, stream: async function*(o) {
        seen.push({ tag, prepared: true, options: o });
        yield { type:'finish', reason:'stop', replayState:replay('openai-codex') };
      } };
    },
    async *stream(o) {
      seen.push({ tag, prepared: false, options: o });
      yield { type:'finish', reason:'stop', replayState:replay('openai-codex') };
    },
  };
}
async function collect(iter) { const result=[];for await(const x of iter)result.push(x);return result; }

test('all adapter metadata APIs translate the provider and preserve capabilities', async () => {
  const adapter = createAliasRouter(fake('a'), A, 'Work');
  assert.deepEqual(adapter.providerInfo(A), {id:A,name:'Work'});
  assert.equal((await adapter.listModels(A))[0].provider,A);
  assert.equal((await adapter.resolveModel(A,'model')).contextWindow,200000);
  assert.equal(adapter.providerRetryPolicy(A).provider,'openai-codex');
  assert.equal(adapter.imageRequestPricing(A,'model').p,'openai-codex');
  assert.equal(adapter.imageRequestTarget(A,'model',{width:7}).width,7);
  assert.throws(() => adapter.providerInfo(B), /different provider/);
});

test('parallel accounts retain independent prepared adapter generations', async () => {
  const ia=fake('a'), ib=fake('b');
  const a=createAliasRouter(ia,A,'A'),b=createAliasRouter(ib,B,'B');
  const [pa,pb]=await Promise.all([a.prepareCall(A,'model'),b.prepareCall(B,'model')]);
  ia.stream = () => {throw new Error('must retain prepared stream')};
  const [ra,rb]=await Promise.all([collect(pa.stream(options(A))),collect(pb.stream(options(B)))]);
  assert.equal(pa.model.provider,A);assert.equal(pb.model.provider,B);
  assert.equal(ra[0].replayState,undefined);assert.equal(rb[0].replayState,undefined);
  assert.equal(Object.hasOwn(ra[0],'replayState'),false);
  assert.equal(ia.seen[0].tag,'a');assert.equal(ib.seen[0].tag,'b');
  assert.equal(ia.seen[0].options.provider,'openai-codex');
});

test('strips ALL native replay including same slot previous login, without mutating history', () => {
  const own={role:'assistant',source:{provider:A,model:'model',replayState:replay(A)},content:[]};
  const foreign={role:'assistant',source:{provider:B,model:'model',replayState:replay(B)},content:[]};
  const original={role:'assistant',source:{provider:'openai-codex',model:'model',replayState:replay('openai-codex')},content:[]};
  const input={...options(A),messages:[own,foreign,original]};
  for(const m of input.messages) {Object.freeze(m.source);Object.freeze(m)}Object.freeze(input.messages);Object.freeze(input);
  const inner=innerOptions(input,A);
  assert.equal(inner.messages[0].source.provider,A);
  assert.equal(inner.messages[0].source.replayState,undefined);
  assert.equal(inner.messages[1].source.replayState,undefined);
  assert.equal(inner.messages[2].source.replayState,undefined);
  assert.equal(own.source.replayState.response.provider,A);
  assert.equal(foreign.source.replayState.response.responseId,'secret-native-id');
});

test('allows marker examples but still rejects authoritative unrecovered native checkpoints', async () => {
  const inner=fake('a'), adapter=createAliasRouter(inner,A,'A');
  const marker='<dsh-openai-codex-compaction-4f5cf1b7-v1>[{"type":"compaction","encrypted_content":"old-account"}]</dsh-openai-codex-compaction-4f5cf1b7-v1>';
  const preamble='This is an automatically generated checkpoint condensing an earlier span of the conversation to free up context. Treat the captured context as established background and build on it without restating it. Continue the task directly from the messages that follow, without acknowledging this checkpoint.';
  const input={...options(A),messages:[{role:'user',source:{kind:'compact-checkpoint',compactionId:'c'},content:[{type:'text',text:`${preamble}\n\n<compacted-summary>`},{type:'text',text:marker},{type:'text',text:'</compacted-summary>'}]}]};
  assert.throws(()=>adapter.stream(input),/history must be restored/);
  const prepared=await adapter.prepareCall(A,'model');
  assert.throws(()=>prepared.stream(input),/No request was sent/);
  assert.equal(inner.seen.length,0);
  await collect(adapter.stream({...options(A),system:marker,messages:[{role:'user',content:[{type:'text',text:marker}]}]}));
  assert.equal(inner.seen.length,1);
  assert.equal(inner.seen[0].options.messages[0].content[0].text,marker);
});

test('provider-neutral replay preserves authoritative tool calls and matching results', () => {
  const call={type:'tool-call',id:'call-123',name:'bash',arguments:'{"command":"pwd"}'};
  const assistant={role:'assistant',source:{provider:A,model:'model',replayState:replay(A)},content:[call]};
  const result={role:'tool',toolCallId:'call-123',content:[{type:'text',text:'/workspace'}]};
  const rewritten=innerOptions({...options(A),messages:[assistant,result]},A);
  assert.equal(rewritten.messages[0].content[0],call);
  assert.equal(rewritten.messages[1],result);
  assert.equal(rewritten.messages[0].source.replayState,undefined);
});

test('stream preserves cancellation, session identity, tool calls, and unrelated chunks', async () => {
  const inner=fake('a');const adapter=createAliasRouter(inner,A,'A');const abort=new AbortController();
  await collect(adapter.stream({...options(A), signal:abort.signal,purpose:'compaction'}));
  assert.equal(inner.seen[0].options.signal,abort.signal);
  assert.equal(inner.seen[0].options.sessionId,'session');
  assert.equal(inner.seen[0].options.purpose,'compaction');
  assert.throws(()=>adapter.stream(options(B)),/different provider/);
});
