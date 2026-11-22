import test from 'node:test';
import assert from 'node:assert/strict';
import { isNativeCheckpoint, recoverNativeCheckpoints } from '../src/checkpoint-recovery.js';
const preamble = 'This is an automatically generated checkpoint condensing an earlier span of the conversation to free up context. Treat the captured context as established background and build on it without restating it. Continue the task directly from the messages that follow, without acknowledging this checkpoint.';
const marker = '<dsh-openai-codex-compaction-4f5cf1b7-v1>[{"type":"compaction","encrypted_content":"synthetic"}]</dsh-openai-codex-compaction-4f5cf1b7-v1>';
const user = (id, text) => ({id, role:'user', source:{kind:'user'}, content:[{type:'text',text}]});
function fixture() {
  const events = [], replacements = [], nodes = [];
  const append = (message, type = 'user/message') => {
    const seq = events.length;
    events.push({seq, type, data:message, surfaceOp:'append'});
    nodes.push(seq);
    return message;
  };
  function compact(seqs, text = marker) {
    const compactionId = `compact-${events.length}`;
    const summary = [{type:'text',text}];
    const start = seqs[0], end = seqs.at(-1);
    events.push({seq:events.length, type:'compaction/summary', data:{compactionId,summary,shadowedSeqs:seqs,shadowedRange:{start,end}}});
    const seq = events.length;
    const message = {id:`message-${seq}`,role:'user',source:{kind:'compact-checkpoint',compactionId},content:[{type:'text',text:`${preamble}\n\n<compacted-summary>`},...summary,{type:'text',text:'</compacted-summary>'}]};
    events.push({seq,type:'user/message',data:message,surfaceOp:{op:'replace',startSeq:start,endSeq:end}});
    replacements.push({seq,start,end,shadowedSeqs:seqs});
    const index = nodes.indexOf(start);
    nodes.splice(index, seqs.length, seq);
    return message;
  }
  return {events,fold:{nodes,replacements},projectEvent:event=>event.data,append,compact};
}
test('literal marker in user, system, tool and quoted summary is not native', () => {
  const f = fixture();
  const checkpoint = f.compact([0], `Source says: ${marker}`);
  for (const role of ['user','system','tool']) assert.equal(isNativeCheckpoint({...user('x',marker),role}),false);
  assert.equal(isNativeCheckpoint(checkpoint),false);
  assert.deepEqual(recoverNativeCheckpoints([checkpoint], {}),[checkpoint]);
});
test('recursively restores ordered originals and preserves current suffix', () => {
  const f = fixture();
  const a=f.append(user('a','original')), b=f.append(user('b','second'));
  f.compact([0,1]);
  const c=f.append(user('c','retained'));
  const checkpoint=f.compact([3,4]);
  const suffix=user('new','not yet in snapshot');
  const before=JSON.stringify(f.events);
  const result=recoverNativeCheckpoints([checkpoint,suffix],f);
  assert.deepEqual(result,[a,b,c,suffix]);
  assert.equal(result.at(-1),suffix);
  assert.equal(JSON.stringify(f.events),before);
  assert.equal(JSON.stringify(result).includes('encrypted_content'),false);
});
test('retains ordinary text checkpoints instead of expanding every replacement', () => {
  const f=fixture(); f.append(user('a','old')); const neutral=f.compact([0],'portable summary');
  const checkpoint=f.compact([2]);
  assert.deepEqual(recoverNativeCheckpoints([checkpoint],f),[neutral]);
});
test('uses supplied registered projection for shadowed originals', () => {
  const f=fixture(); f.append(user('a','raw')); const checkpoint=f.compact([0]);
  const projected=user('a','policy projected');
  f.projectEvent=()=>projected;
  assert.deepEqual(recoverNativeCheckpoints([checkpoint],f),[projected]);
});
test('rejects missing, stale, altered, cyclic, duplicate or malformed provenance', () => {
  const changes=[
    f=>{f.events[0].seq=99;},
    f=>{f.fold.nodes=[];},
    f=>{f.events[1].data.compactionId='other';},
    f=>{f.fold.replacements[0].shadowedSeqs=[2];f.events[1].data.shadowedSeqs=[2];},
    f=>{f.fold.replacements[0].shadowedSeqs=[0,0];f.events[1].data.shadowedSeqs=[0,0];},
    f=>{f.fold.replacements=[];},
    f=>{f.projectEvent=async()=>user('a','bad');},
  ];
  for(const change of changes){
    const f=fixture();f.append(user('a','old'));const checkpoint=f.compact([0]);change(f);
    assert.throws(()=>recoverNativeCheckpoints([checkpoint],f),{code:'NATIVE_CHECKPOINT_RECOVERY_FAILED'});
  }
  const f=fixture();f.append(user('a','old'));const checkpoint=f.compact([0]);
  const forged={...checkpoint,source:{...checkpoint.source,compactionId:'forged'}};
  assert.throws(()=>recoverNativeCheckpoints([forged],f),{code:'NATIVE_CHECKPOINT_RECOVERY_FAILED'});
});
test('malformed whole native payload is recovered rather than sent as ciphertext', () => {
  const f=fixture();const original=f.append(user('a','old'));
  const checkpoint=f.compact([0],'<dsh-openai-codex-compaction-4f5cf1b7-v1>broken</dsh-openai-codex-compaction-4f5cf1b7-v1>');
  assert.equal(isNativeCheckpoint(checkpoint),true);
  assert.deepEqual(recoverNativeCheckpoints([checkpoint],f),[original]);
});
