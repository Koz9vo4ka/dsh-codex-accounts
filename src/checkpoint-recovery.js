// Pure recovery: no credentials, transport, model calls, or session writes.
const OPEN = '<dsh-openai-codex-compaction-4f5cf1b7-v1>';
const CLOSE = '</dsh-openai-codex-compaction-4f5cf1b7-v1>';
const PREAMBLE = 'This is an automatically generated checkpoint condensing an earlier span of the conversation to free up context. Treat the captured context as established background and build on it without restating it. Continue the task directly from the messages that follow, without acknowledging this checkpoint.';

function fail() {
  const error = new Error('Native checkpoint history could not be verified; original context was not discarded.');
  error.code = 'NATIVE_CHECKPOINT_RECOVERY_FAILED';
  throw error;
}

// Recognize the installed basic-compaction framing, not quoted marker substrings.
// A malformed *whole* native envelope still requires recovery, never passthrough.
export function isNativeCheckpoint(message) {
  if (message?.role !== 'user' || message.source?.kind !== 'compact-checkpoint') return false;
  const blocks = message.content;
  if (!Array.isArray(blocks) || blocks.length !== 3 || blocks.some(b => b?.type !== 'text')) return false;
  return blocks[0].text === `${PREAMBLE}\n\n<compacted-summary>`
    && blocks[2].text === '</compacted-summary>'
    && typeof blocks[1].text === 'string'
    && blocks[1].text.startsWith(OPEN)
    && blocks[1].text.endsWith(CLOSE);
}

/**
 * Expand ONLY verified native checkpoint messages already present in a request.
 * snapshot.events: complete immutable contiguous log at the caller's checked cut.
 * snapshot.fold: foldSurface(events, ctx.sessions.messageProjections), same cut.
 * snapshot.projectEvent: event => session.deriveEventMessage(event), with registered
 * projections applied (including image offload/pruning); must be synchronous.
 * Caller owns read/flush lifetime, concurrent-cut checks, cancellation, token
 * budgeting and durable request audit. This function never truncates or compacts.
 * Preserves non-checkpoint request messages by reference, including live suffixes.
 */
export function recoverNativeCheckpoints(messages, { events, fold, projectEvent }) {
  if (!Array.isArray(messages)) fail();
  if (!messages.some(isNativeCheckpoint)) return [...messages];
  if (!Array.isArray(events) || !Array.isArray(fold?.nodes)
      || !Array.isArray(fold?.replacements) || typeof projectEvent !== 'function') fail();
  const byId = new Map();
  for (let i = 0; i < events.length; i++) {
    const event = events[i];
    if (event?.seq !== i) fail();
    const message = event.type === 'user/message' ? event.data : null;
    // User events store their identified message directly, unlike assistant events.
    if (message?.id !== undefined) {
      if (byId.has(message.id)) fail();
      byId.set(message.id, event);
    }
  }
  const replacements = new Map();
  for (const replacement of fold.replacements) {
    if (replacements.has(replacement.seq)) fail();
    replacements.set(replacement.seq, replacement);
  }
  const active = new Set(fold.nodes);
  const visiting = new Set();
  const emitted = new Set();
  function expand(message, root) {
    if (!isNativeCheckpoint(message)) return [message];
    const event = byId.get(message.id);
    if (!event || (root && !active.has(event.seq)) || visiting.has(event.seq)) fail();
    if (JSON.stringify(event.data) !== JSON.stringify(message)) fail();
    const source = message.source;
    if (typeof source.compactionId !== 'string' || source.compactionId.length === 0) fail();
    const summary = events[event.seq - 1];
    const replacement = replacements.get(event.seq);
    if (summary?.type !== 'compaction/summary' || summary.data?.compactionId !== source.compactionId
        || event.surfaceOp?.op !== 'replace' || !replacement
        || event.surfaceOp.startSeq !== replacement.start || event.surfaceOp.endSeq !== replacement.end
        || summary.data.shadowedRange?.start !== replacement.start
        || summary.data.shadowedRange?.end !== replacement.end
        || JSON.stringify(summary.data.summary) !== JSON.stringify(message.content.slice(1, -1))
        || JSON.stringify(summary.data.shadowedSeqs) !== JSON.stringify(replacement.shadowedSeqs)) fail();
    const seqs = replacement.shadowedSeqs;
    if (!Array.isArray(seqs) || seqs.length === 0 || new Set(seqs).size !== seqs.length) fail();
    visiting.add(event.seq);
    const result = [];
    for (const seq of seqs) {
      if (!Number.isSafeInteger(seq) || seq < 0 || seq >= event.seq || emitted.has(seq)) fail();
      const original = events[seq];
      if (!original || original.surfaceOp === undefined) fail();
      const projected = projectEvent(original);
      if (projected && typeof projected.then === 'function') fail();
      emitted.add(seq);
      if (projected !== null && projected !== undefined) result.push(...expand(projected, false));
    }
    visiting.delete(event.seq);
    return result;
  }
  return messages.flatMap(message => expand(message, true));
}
