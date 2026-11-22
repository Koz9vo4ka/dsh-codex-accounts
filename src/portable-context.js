import { isNativeCheckpoint, recoverNativeCheckpoints } from './checkpoint-recovery.js';

/** Read only this request's session through the supported persistence seam.
 * Never write/replace the durable surface, read credentials, or ask the original
 * account to decrypt a checkpoint. A literal marker in code is ordinary text.
 */
export function createPortableContextResolver(ctx, loadSessionModule = () => import('@deepseek-ai/dsh-session')) {
  return async options => {
    if (!options.messages.some(isNativeCheckpoint)) return options;
    options.signal?.throwIfAborted();
    const sessions = ctx.get('sessions'), persistence = ctx.get('sessionPersistence');
    const session = typeof options.sessionId === 'string' ? sessions?.get(options.sessionId) : undefined;
    if (!session || !persistence) throw new Error('Cannot switch account: original checkpoint history is unavailable in this session. No request was sent.');
    const end = session.seq;
    const generation = session.surface.contentGeneration;
    await sessions.flush(session);
    options.signal?.throwIfAborted();
    const reader = await persistence.open(session.id, 'read');
    try {
      const { events } = await reader.read(0, end);
      const { foldSurface } = await loadSessionModule();
      options.signal?.throwIfAborted();
      if (sessions.get(session.id) !== session || session.surface.contentGeneration !== generation) throw new Error('Session context changed during account switch; retry the request.');
      if (events.length !== end) throw new Error('Cannot switch account: the original session history is incomplete. No request was sent.');
      const fold = foldSurface(events, sessions.messageProjections);
      const messages = recoverNativeCheckpoints(options.messages, { events, fold, projectEvent: event => session.deriveEventMessage(event) });
      return { ...options, messages };
    } finally { await reader.close(); }
  };
}
