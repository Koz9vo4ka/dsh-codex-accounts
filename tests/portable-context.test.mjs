import test from 'node:test';
import assert from 'node:assert/strict';
import { createPortableContextResolver } from '../src/portable-context.js';
const preamble = 'This is an automatically generated checkpoint condensing an earlier span of the conversation to free up context. Treat the captured context as established background and build on it without restating it. Continue the task directly from the messages that follow, without acknowledging this checkpoint.';
const checkpoint = { role:'user', source:{kind:'compact-checkpoint',compactionId:'c'}, content:[{type:'text',text:`${preamble}\n\n<compacted-summary>`},{type:'text',text:'<dsh-openai-codex-compaction-4f5cf1b7-v1>[{"type":"compaction"}]</dsh-openai-codex-compaction-4f5cf1b7-v1>'},{type:'text',text:'</compacted-summary>'}] };
const options = {sessionId:'current-session',messages:[checkpoint]};
test('ordinary conversations and quoted source markers do not read history',async()=>{
  const resolve=createPortableContextResolver({get(){throw new Error('Must not read any service');}});
  const ordinary={messages:[{role:'user',content:checkpoint.content}]};
  assert.equal(await resolve(ordinary),ordinary);
});
test('missing original history rejects without querying other sessions',async()=>{
  const ids=[];
  const resolve=createPortableContextResolver({get(name){assert.ok(['sessions','sessionPersistence'].includes(name));return name==='sessions'?{get(id){ids.push(id);}}:undefined;}});
  await assert.rejects(resolve(options),/history is unavailable/);
  assert.deepEqual(ids,['current-session']);
});
test('read-only recovery closes readers on failure, cancellation and changed projections',async()=>{
  for(const mode of ['failure','cancel','changed','incomplete']) {
    let closed=0;
    const controller=new AbortController();
    const session={id:'current-session',seq:3,surface:{contentGeneration:1}};
    const sessions={get(id){assert.equal(id,session.id);return session;},async flush(s){assert.equal(s,session);}};
    const persistence={async open(id,access){assert.equal(id,session.id);assert.equal(access,'read');return{
      async read(offset,length){assert.equal(offset,0);assert.equal(length,3);if(mode==='failure')throw new Error('Fixture read failed');if(mode==='cancel')controller.abort();if(mode==='changed')session.surface.contentGeneration++;return{events:[]};},async close(){closed++;},
    };}};
    const resolve=createPortableContextResolver({get(name){return name==='sessions'?sessions:persistence;}},async()=>({foldSurface(){throw new Error('Should not fold');}}));
    await assert.rejects(resolve({...options,signal:controller.signal}));
    assert.equal(closed,1);
  }
});
