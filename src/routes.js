export const BASE_PATH = '/plugins/dsh-codex-accounts';
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
/** Deliberately local-only. Host + peer + origin checks prevent DNS rebinding/CSRF. */
export function trustedRequest(req) {
  if (!LOOPBACK.has(req.socket?.remoteAddress)) return false;
  if (req.headers['sec-fetch-site'] === 'cross-site') return false;
  const host = req.headers.host;
  if (typeof host !== 'string' || !/^(localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/.test(host)) return false;
  const expected = `${req.socket.encrypted ? 'https' : 'http'}://${host}`;
  const origin = req.headers.origin;
  if (origin !== undefined && origin !== expected) return false;
  // Desktop's forwardWebRequest checks the renderer origin, then strips Origin
  // and Sec-Fetch-Site. Require a non-simple header on this path: cross-origin
  // browser JS cannot send it without a successful CORS preflight (not served).
  if (req.method === 'POST' && origin === undefined) {
    return req.headers['sec-fetch-site'] === undefined &&
      req.headers['x-dsh-accounts-action'] === '1' &&
      /^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '');
  }
  return true;
}
function json(res, code, value) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(JSON.stringify(value));
}
export async function readSmallJson(req) {
  const type = req.headers['content-type'];
  if (typeof type !== 'string' || !/^application\/json(?:\s*;|$)/i.test(type)) throw new Error('JSON required');
  let size = 0; const chunks = [];
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > 2048) throw new Error('Request body too large');
    chunks.push(buffer);
  }
  const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('JSON object required');
  return value;
}
export function registerRoutes(ctx, manager, presentation, fastMode) {
  const disposers = [];
  const route = (path, method, operation) => disposers.push(ctx.webServer.register({
    kind: 'exact', path: BASE_PATH + path,
    handler: async (req, res) => {
      if (!(Array.isArray(method) ? method.includes(req.method) : req.method === method)) return json(res, 405, { error: 'Method not allowed' });
      if (!trustedRequest(req)) return json(res, 403, { error: 'Only the local same-origin DSH interface may manage accounts' });
      try { json(res, 200, await operation(req)); }
      catch { json(res, 400, { error: 'Account operation failed. Refresh status, check your connection and try again.' }); }
    },
  }));
  route('/accounts', 'GET', () => manager.list());
  if (presentation) {
    route('/metadata', 'GET', () => presentation.metadata());
    for (const id of ['original', ...manager.accounts.keys()]) route(`/accounts/${id}/nickname`, 'POST', async req => presentation.rename(id, (await readSmallJson(req)).nickname));
  }
  for (const id of manager.accounts.keys()) {
    route(`/accounts/${id}/login`, 'POST', () => manager.signIn(id, 'device_code'));
    route(`/accounts/${id}/login-browser`, 'POST', () => manager.signIn(id, 'browser'));
    if (typeof manager.selectWorkspace === 'function') route(`/accounts/${id}/workspace`, 'POST', async req => { const body = await readSmallJson(req); return manager.selectWorkspace(id, body.choice, body.attemptId); });
    route(`/accounts/${id}/cancel`, 'POST', () => manager.cancel(id));
    route(`/accounts/${id}/logout`, 'POST', () => manager.logout(id));
    route(`/accounts/${id}/usage`, 'GET', () => manager.usage(id));
    if (fastMode) route(`/accounts/${id}/fast-mode`, ['GET', 'POST'], async req => {
      if (req.method === 'GET') return fastMode.read(id, new URL(req.url, 'http://localhost').searchParams.get('sessionId'));
      const body = await readSmallJson(req);
      return fastMode.set(id, body.sessionId, body.enabled, body.revision);
    });
  }
  return () => { for (const dispose of disposers.reverse()) dispose(); };
}
