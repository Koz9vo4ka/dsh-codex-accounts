// Synthetic fixtures only. Run with installed ASAR-aware Electron, no network.
import { registerHooks, createRequire } from 'node:module';
import assert from 'node:assert/strict';
import path from 'node:path';
import { isNativeCheckpoint, recoverNativeCheckpoints } from '../src/checkpoint-recovery.js';
const anchor=process.env.DSH_INSTALL_DIR;
if(!anchor) throw new Error('DSH_INSTALL_DIR required');
const runtimeRequire=createRequire(path.join(anchor,'package.json'));
let resolving=false;
registerHooks({resolve(specifier,context,nextResolve){
  if(!resolving && specifier.startsWith('@deepseek-ai/')){
    let filename;resolving=true;
    try{filename=runtimeRequire.resolve(specifier);}finally{resolving=false;}
    return nextResolve(filename,context);
  }
  return nextResolve(specifier,context);
}});
const { Session, foldSurface, deriveEventMessage }=await import('@deepseek-ai/dsh-session');
const { compactCheckpointSource }=await import('@deepseek-ai/dsh-compaction/checkpoint');
const preamble='This is an automatically generated checkpoint condensing an earlier span of the conversation to free up context. Treat the captured context as established background and build on it without restating it. Continue the task directly from the messages that follow, without acknowledging this checkpoint.';
const marker='<dsh-openai-codex-compaction-4f5cf1b7-v1>[{"type":"compaction","encrypted_content":"synthetic-not-a-credential"}]</dsh-openai-codex-compaction-4f5cf1b7-v1>';
const text=value=>[{type:'text',text:value}];
const user=(id,value)=>({id,role:'user',source:{kind:'user'},content:text(value)});
const projection={type:'test/projection',project(event,context){
  const original=deriveEventMessage(context.events[event.data.seq],context.messages);
  return new Map([[event.data.seq,{...original,content:text(event.data.text)}]]);
}};
const session=Session.create('synthetic-checkpoint-integration',undefined,undefined,undefined,[projection]);
const events=[];
function append(type,data,opts){const event=session.append(type,data,...(opts ? [opts] : []));events.push(event);return event;}
const system={id:'system',role:'system',source:{kind:'system-prompt'},content:text('Synthetic instruction')};
append('system/message',{turn:0,step:0,message:system},{surfaceOp:'append'});
const original=user('original','Original task');
append('user/message',original,{surfaceOp:'append'});
const assistant={id:'assistant',role:'assistant',source:{kind:'model',provider:'synthetic',model:'synthetic'},content:[{type:'tool-call',id:'call-1',name:'read',arguments:'{}'}]};
append('assistant/message',{turn:0,step:0,message:assistant,stream:[]},{surfaceOp:'append'});
const tool={id:'tool',role:'tool',toolCallId:'call-1',source:{kind:'tool',name:'read'},content:text('original tool payload')};
append('tool/result',{turn:0,step:0,message:tool},{surfaceOp:'append'});
append('test/projection',{seq:3,text:'projected safe tool payload'});
function compact(seqs,summaryText=marker){
  const compactionId=`synthetic-compaction-${events.length}`;
  append('compaction/start',{compactionId,turn:null});
  const summary=text(summaryText),start=seqs[0],end=seqs.at(-1);
  append('compaction/summary',{compactionId,summary,shadowedRange:{start,end},shadowedSeqs:seqs,shadowedTokenCount:100,provider:'synthetic',model:'synthetic'});
  const checkpoint={id:`checkpoint-${events.length}`,role:'user',source:compactCheckpointSource(compactionId),content:[{type:'text',text:`${preamble}\n\n<compacted-summary>`},...summary,{type:'text',text:'</compacted-summary>'}]};
  const event=append('user/message',checkpoint,{surfaceOp:{op:'replace',startSeq:start,endSeq:end},sourceEventSeqs:seqs});
  append('compaction/end',{compactionId,turn:null});
  return event;
}
const first=compact([1,2,3]);
const retained=user('retained','Current intermediate task');
const retainedEvent=append('user/message',retained,{surfaceOp:'append'});
const second=compact([first.seq,retainedEvent.seq]);
const suffix=user('suffix','Pending current request only');
const live=session.deriveMessages();
assert.equal(live.length,2);
assert.equal(isNativeCheckpoint(live[1]),true);
const fold=foldSurface(events,[projection]);
assert.deepEqual(fold.nodes,session.surface.nodes);
const before=JSON.stringify(events);
const snapshot={events,fold,projectEvent:event=>deriveEventMessage(event,fold.projectedMessages)};
const recovered=recoverNativeCheckpoints([...live,suffix],snapshot);
assert.deepEqual(recovered.map(message=>message.id),['system','original','assistant','tool','retained','suffix']);
assert.equal(recovered[3].content[0].text,'projected safe tool payload');
assert.equal(recovered[2].content[0].id,recovered[3].toolCallId);
assert.equal(recovered.at(-1),suffix);
assert.equal(JSON.stringify(events),before);
assert.equal(JSON.stringify(recovered).includes('encrypted_content'),false);
const liveRecovered=recoverNativeCheckpoints([...live,suffix],{events,fold,projectEvent:event=>session.deriveEventMessage(event)});
assert.deepEqual(liveRecovered,recovered);
// Exercise root's resolver with actual Session/projectors and an in-memory reader.
const { createPortableContextResolver }=await import('../src/portable-context.js');
let flushed=false,closed=false;
const services={
  sessions:{get:id=>id===session.id?session:undefined,messageProjections:[projection],async flush(value){assert.equal(value,session);flushed=true;}},
  sessionPersistence:{async open(id,mode){assert.equal(id,session.id);assert.equal(mode,'read');assert.equal(flushed,true);return {async read(offset,length){assert.equal(offset,0);assert.equal(length,session.seq);return {events:events.slice(offset,offset+length)};},async close(){closed=true;}};}},
};
const resolve=createPortableContextResolver({get:key=>services[key]});
const options={sessionId:session.id,messages:[...live,suffix],provider:'synthetic-alias',model:'synthetic'};
const portable=await resolve(options);
assert.deepEqual(portable.messages,recovered);
assert.equal(portable.provider,options.provider);
assert.equal(closed,true);
assert.equal(options.messages[1],live[1]);
// A native marker quoted by a legitimate neutral summary is not native state.
const quoted=compact([second.seq],`The source code contains ${marker}`);
assert.equal(isNativeCheckpoint(quoted.data),false);
const quotedFold=foldSurface(events,[projection]);
assert.deepEqual(recoverNativeCheckpoints(session.deriveMessages(),{events,fold:quotedFold,projectEvent:event=>session.deriveEventMessage(event)}),session.deriveMessages());
// Public fold rejects invalid replacements rather than inventing ancestry.
const corrupt=structuredClone(events);
corrupt[second.seq].surfaceOp.startSeq=99999;
assert.throws(()=>foldSurface(corrupt,[projection]));
assert.throws(()=>recoverNativeCheckpoints(live,{events,fold:quotedFold,projectEvent:event=>session.deriveEventMessage(event)}),{code:'NATIVE_CHECKPOINT_RECOVERY_FAILED'});
console.log(JSON.stringify({passed:true,checks:['real Session append','real foldSurface ancestry','nested recovery','user assistant tool ordering','registered projection','live deriveEventMessage equivalence','suffix identity','quoted marker','stale and corrupt history refusal'],networkRequests:0,credentialReads:0}));
