import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
const locale = language => JSON.parse(readFileSync(new URL(`../locale/${language}.json`, import.meta.url), 'utf8'));
function dictionary(language) {
  const match = source.match(new RegExp(`    const ${language} = (\\{[\\s\\S]*?\\n    \\});`));
  assert.ok(match, `${language} dictionary exists`);
  return JSON.parse(JSON.stringify(vm.runInNewContext(`(${match[1]})`)));
}

test('client parses and registers the correct lazy module without executing UI', () => {
  let definition;
  vm.runInNewContext(source, { window: { __ModuleLoader__: { load(value) { definition = value; } } } });
  assert.equal(definition.id, '@local/dsh-codex-accounts');
  assert.equal(typeof definition.factory, 'function');
  // Deliberately no fake React or component rendering: check source-level registration.
  assert.match(source, /require\('react'\)/);
  assert.equal((source.match(/require\(/g) || []).length, 1);
  assert.match(source, /inject: \['slots', 'locale'\]/);
  assert.match(source, /ctx\.locale\.register\(namespace, \{ en, ru \}\)/);
  assert.match(source, /ctx\.slots\.inject\('settings\.section'/);
  assert.match(source, /id: 'codex-accounts', order: 16/);
});

test('composer progress bar matches upstream dimensions and color thresholds without fake quotas', () => {
  const match = source.match(/    function quotaProgressColor\(percent\) \{[\s\S]*?\n    \}/);
  assert.ok(match);
  const color = vm.runInNewContext(`(${match[0]})`);
  for (const value of [60, 99, 100]) assert.equal(color(value), 'var(--dsw-alias-state-success-primary, #22c55e)');
  for (const value of [40, 59.9]) assert.equal(color(value), 'var(--dsw-alias-state-warn-primary, #eab308)');
  for (const value of [20, 39.9]) assert.equal(color(value), '#f97316');
  for (const value of [0, 19.9]) assert.equal(color(value), 'var(--dsw-alias-state-error-primary, #ef4444)');
  for (const value of [undefined, null, NaN, Infinity, -1, 101]) assert.equal(color(value), undefined);
  const component = source.match(/    function QuotaProgress\([\s\S]*?\n    \}/)[0];
  assert.match(component, /width: '48px', height: '6px'/);
  assert.match(component, /role: 'progressbar'/);
  assert.match(component, /'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': percent/);
  assert.match(source, /percent !== undefined && h\(QuotaProgress, \{ percent, label:/);
});

test('English and Russian UI dictionaries match locale artifacts and contain metadata', () => {
  assert.deepEqual(Object.keys(dictionary('en')).sort(), Object.keys(dictionary('ru')).sort());
  for (const language of ['en', 'ru']) {
    const { meta, ...ui } = locale(language);
    assert.deepEqual(ui, dictionary(language));
    assert.ok(meta.title.length > 0);
    assert.ok(meta.description.length > 0);
  }
});

test('verification links allow only HTTPS OpenAI auth origin', () => {
  const match = source.match(/    function safeVerificationUri\(value\) \{[\s\S]*?\n    \}/);
  assert.ok(match);
  const safe = vm.runInNewContext(`(${match[0]})`, { URL });
  assert.equal(safe('https://auth.openai.com/codex/device'), 'https://auth.openai.com/codex/device');
  for (const url of ['javascript:alert(1)', 'http://auth.openai.com/device', 'https://auth.openai.com.evil.test/device', 'https://evil.test', 'https://auth.openai.com:444/device', 'https://user:pass@auth.openai.com/device', 'not a url']) assert.equal(safe(url), null);
});

test('browser and device challenges use distinct validated shapes', () => {
  const match = source.match(/    function validLoginChallenge\(value, action\) \{[\s\S]*?\n    \}/);
  assert.ok(match);
  const valid = vm.runInNewContext(`(${match[0]})`);
  const browser = { method: 'browser', url: 'https://auth.openai.com/oauth/authorize?state=test' };
  const device = { verificationUri: 'https://auth.openai.com/codex/device', userCode: 'TEST-CODE' };
  assert.equal(valid(browser, 'login-browser'), true);
  assert.equal(valid(device, 'login'), true);
  assert.equal(valid(browser, 'login'), false);
  assert.equal(valid(device, 'login-browser'), false);
  for (const malformed of [null, {}, { method: 'browser' }, { method: 'browser', url: '' }]) assert.equal(valid(malformed, 'login-browser'), false);
  assert.equal(valid({ verificationUri: device.verificationUri, userCode: '' }, 'login'), false);
  assert.match(source, /!browserChallenge && h\('p', null, `\$\{t\('code'\)\}/);
  assert.match(source, /safeVerificationUri\(browserChallenge \? challenge.url : challenge.verificationUri\)/);
  assert.match(source, /button\(t\('browserLogin'\), \(\) => run\(account.id, 'login-browser'\), true\)/);
  assert.doesNotMatch(source, /button\(t\('login'\), \(\) => run\(account.id, 'login'\)\)/);
  assert.doesNotMatch(source, /window\.open|location\.(?:href\s*=|assign|replace)/);
});

test('modern ChatGPT accounts never imply available quota data', () => {
  const match = source.match(/    function quotaUnavailable\(account\) \{[\s\S]*?\n    \}/);
  assert.ok(match);
  const unavailable = vm.runInNewContext(`(${match[0]})`);
  assert.equal(unavailable({ authMode: 'chatgpt' }), true);
  assert.equal(unavailable({ usage: { rateLimits: [], unavailableReason: 'CHATGPT_DIRECT_QUOTAS_UNAVAILABLE' } }), true);
  assert.equal(unavailable({ usage: { rateLimits: [] } }), false);
  assert.equal(unavailable({}), false);
  assert.match(source, /signedIn && !quotaUnavailable\(account\) && button\(t\('usage'\)/);
  assert.match(source, /signedIn && \(quotaUnavailable\(account\) \? h\('p'/);
  assert.match(source, /if \(usage.unavailableReason === 'CHATGPT_DIRECT_QUOTAS_UNAVAILABLE'\) return h\('p'/);
  assert.equal(dictionary('en').browserLogin, 'Connect through dsh-codex');
  assert.equal(dictionary('ru').browserLogin, 'Подключить через dsh-codex');
  assert.ok(dictionary('en').quotaUnavailable);
  assert.ok(dictionary('ru').quotaUnavailable);
});

function helper(name, context = {}) {
  const match = source.match(new RegExp(`    function ${name}\\([^]*?\\n    \\}`));
  assert.ok(match, `${name} exists`);
  return vm.runInNewContext(`(${match[0]})`, context);
}

test('chat nickname follows exact session selection, never the pending or global account', () => {
  const select = helper('selectedAccount');
  const accounts = [{ id: 'a', provider: 'route-a', nickname: 'Work' }, { id: 'b', provider: 'route-b', nickname: 'Personal' }];
  assert.equal(select({ status: 'ready', current: { provider: 'route-a' } }, accounts).nickname, 'Work');
  assert.equal(select({ status: 'selecting', current: { provider: 'route-a' }, pending: { provider: 'route-b' } }, accounts).nickname, 'Work');
  assert.equal(select({ status: 'ready', current: { provider: 'route-b' } }, accounts).nickname, 'Personal');
  assert.equal(select({ status: 'loading', current: { provider: 'route-a' } }, accounts), undefined);
  assert.equal(select({ status: 'ready', current: { provider: 'unknown' } }, accounts), undefined);
  assert.match(source, /modelDirectories\.directoryFor\(sessionId\)\.store/);
  assert.match(source, /name: 'conversation\.input\.right', id: 'codex-accounts-nickname'/);
  assert.match(source, /useSyncExternalStore\(listener => directory\.subscribe\(listener\)/);
  assert.doesNotMatch(source, /querySelector|MutationObserver|account\.email/);
});

test('workspace selection requires offered distinct IDs and an explicit confirmation', () => {
  const valid = helper('validWorkspaceChallenge');
  const option = { id: 'workspace:test', label: 'Personal' };
  const attemptId = '3ba31805-f0e2-4dfc-a550-79d84b4c2b01';
  assert.equal(valid({ method: 'workspace', attemptId, options: [option] }), true);
  for (const value of [{ method: 'workspace', options: [option] }, { method: 'workspace', attemptId: 'bad', options: [option] }, { method: 'workspace', attemptId, options: [] }, { method: 'workspace', attemptId, options: [option, option] }, { method: 'workspace', attemptId, options: [{ id: 'other', label: 'Other' }] }]) assert.equal(valid(value), false);
  assert.match(source, /run\(account\.id, 'workspace', payload\)/);
  assert.match(source, /key: JSON\.stringify\(\[challenge\.attemptId, challenge\.options\]\)/);
  assert.match(source, /disabled: busy \|\| !valid/);
  assert.match(source, /challenge && !workspaceChallenge/);
  assert.match(source, /account\.fallbackActive/);
  assert.match(source, /!signedIn \|\| account\.authMode === 'chatgpt'/);
  assert.doesNotMatch(source, /status: 'signed-out', challenge: undefined/);
});

test('workspace POST and acknowledgement remain bound to the rendered login attempt', () => {
  const validWorkspaceChallenge = helper('validWorkspaceChallenge');
  const payload = helper('workspaceChoicePayload', { validWorkspaceChallenge });
  const mark = helper('markWorkspaceSubmitted');
  const oldId = '3ba31805-f0e2-4dfc-a550-79d84b4c2b01', newId = '3ba31805-f0e2-4dfc-a550-79d84b4c2b02';
  const oldChallenge = { method: 'workspace', attemptId: oldId, options: [{ id: 'workspace:same', label: 'Personal' }] };
  const newChallenge = { ...oldChallenge, attemptId: newId };
  const oldPayload = payload(oldChallenge, 'workspace:same');
  assert.deepEqual(JSON.parse(JSON.stringify(oldPayload)), { choice: 'workspace:same', attemptId: oldId });
  assert.equal(payload(newChallenge, 'workspace:same').attemptId, newId);
  assert.equal(payload(newChallenge, 'workspace:not-offered'), undefined);
  assert.equal(payload({ ...newChallenge, submitted: true }, 'workspace:same'), undefined);
  const newAccount = { id: 'a', challenge: newChallenge };
  assert.equal(mark(newAccount, oldPayload.attemptId), newAccount);
  assert.equal(mark(newAccount, oldPayload.attemptId).challenge.submitted, undefined);
  assert.equal(mark(newAccount, newId).challenge.submitted, true);
  assert.match(source, /markWorkspaceSubmitted\(account, body\.attemptId\)/);
});

test('quota badges use only real matching weekly Codex values including zero', () => {
  const percent = helper('quotaPercent');
  const usage = remainingPercent => ({ rateLimits: [{ id: 'codex', windows: [{ windowSeconds: 604800, remainingPercent }] }] });
  assert.equal(percent(usage(0)), 0); assert.equal(percent(usage(68.5)), 68.5);
  for (const value of [-1, 101, '80', NaN]) assert.equal(percent(usage(value)), undefined);
  for (const value of [undefined, {}, { rateLimits: {} }, { rateLimits: [null] }, { rateLimits: [{ id: 'codex', windows: {} }] }]) assert.equal(percent(value), undefined);
  assert.match(source, /account\.id === 'original' \|\| account\.authMode !== 'codex'/);
  assert.match(source, /document\.visibilityState !== 'visible'/);
});

test('nickname forms send only local display names and expose save failures', () => {
  assert.match(source, /run\(account\.id, 'nickname', \{ nickname \}\)/);
  assert.match(source, /if \(await run\(account\.id, 'nickname'/);
  assert.match(source, /JSON\.stringify\(body\)/);
  assert.match(source, /shared\.refresh\(t, true\)/);
  assert.match(source, /NicknameEditor, \{ account: originalAccount/);
  assert.match(source, /nicknameSaved/);
});

test('accounts come from backend without hardcoded slots', () => {
  assert.match(source, /setAccounts\(data\.accounts\)/);
  assert.match(source, /accounts\.map\(account => h\(Account/);
  assert.doesNotMatch(source, /account-[234]/);
  assert.match(source, /!loading && accounts\.length === 0/);
});

test('shared account cache deduplicates requests and discards cancelled or invalidated responses', async () => {
  const pending = [];
  const create = helper('createAccountData', { AbortController, Date, document: { visibilityState: 'visible' }, setInterval: () => 1, clearInterval() {}, request: (path, method, signal) => new Promise(resolve => pending.push({ path, signal, resolve })) });
  const shared = create(), t = key => key;
  const accounts = ['a', 'b'].map(id => ({ id, provider: `route-${id}`, nickname: id, status: 'signed-in', authMode: 'codex' }));
  const metadata = shared.refresh(t);
  pending.shift().resolve({ accounts }); await metadata;
  const a = shared.loadUsage(accounts[0], t);
  await shared.loadUsage(accounts[0], t);
  assert.equal(pending.length, 1);
  const b = shared.loadUsage(accounts[1], t);
  assert.equal(pending.length, 2);
  const oldA = pending.shift(), requestB = pending.shift();
  assert.equal(oldA.path, '/accounts/a/usage'); assert.equal(requestB.path, '/accounts/b/usage');
  shared.invalidate('a'); assert.equal(oldA.signal.aborted, true);
  oldA.resolve({ rateLimits: [] }); requestB.resolve({ rateLimits: [] });
  await Promise.all([a, b]);
  assert.equal(shared.getSnapshot().quotas.a, undefined);
  assert.equal(shared.getSnapshot().quotas.b.status, 'ready');
  await shared.loadUsage(accounts[1], t); assert.equal(pending.length, 0);
  await shared.loadUsage({ ...accounts[0], authMode: 'chatgpt' }, t); assert.equal(pending.length, 0);
  await shared.loadUsage({ ...accounts[0], id: 'original' }, t); assert.equal(pending.length, 0);
  const unwatch = shared.watch(t), request = pending.shift();
  unwatch(); assert.equal(request.signal.aborted, true);
  shared.dispose(); request.resolve({ accounts: [] });
  await Promise.resolve(); await Promise.resolve();
  assert.equal(shared.getSnapshot().accounts.length, 2);
});

test('Fast Mode only targets native extra GPT accounts and validates server revisions', () => {
  const eligible = helper('fastModeEligible');
  const ready = helper('fastModeReady', { fastModeEligible: eligible });
  const account = { id: 'a', provider: 'route-a', authMode: 'codex', status: 'signed-in' };
  const state = { status: 'ready', current: { provider: 'route-a', model: 'gpt-5' } };
  assert.equal(ready(state, account), true);
  for (const patch of [{ id: 'original' }, { authMode: 'chatgpt' }, { status: 'signed-out' }, { provider: 'route-b' }]) assert.equal(ready(state, { ...account, ...patch }), false);
  for (const patch of [{ pending: { provider: 'route-b' } }, { status: 'loading' }, { status: 'selecting' }, { current: { provider: 'route-a', model: 'o3' } }]) assert.equal(ready({ ...state, ...patch }, account), false);
  const read = helper('readFastMode');
  assert.deepEqual(JSON.parse(JSON.stringify(read({ enabled: false, revision: 'generation-1' }))), { enabled: false, revision: 'generation-1' });
  for (const value of [null, [], {}, { enabled: true }, { enabled: 'true', revision: 'g' }, { enabled: false, revision: '' }]) assert.equal(read(value), undefined);
  assert.match(source, /key: JSON.stringify\(\[sessionId, account.id, account.revision\]\)/);
  assert.match(source, /inject: sessionId => \(\{ sessionId,/);
  assert.match(source, /credentials: 'same-origin', cache: 'no-store'/);
});

// Deterministic hook harness exercises requests/lifecycles, not visual/browser rendering.
function fastModeHarness(sessionId = 'session /1') {
  const requests = [], cells = [];
  let cursor = 0, effects = [], live = { status: 'ready', current: { provider: 'route-a', model: 'gpt-5' } };
  const account = { id: 'a', provider: 'route-a', authMode: 'codex', status: 'signed-in', revision: 'meta-1' };
  const component = helper('FastModeToggle', {
    AbortController, encodeURIComponent,
    fastModeReady: helper('fastModeReady', { fastModeEligible: helper('fastModeEligible') }), readFastMode: helper('readFastMode'),
    h: (type, props, ...children) => ({ type, props, children }),
    useState(initial) { const index = cursor++; cells[index] ??= { value: initial }; return [cells[index].value, value => { cells[index].value = typeof value === 'function' ? value(cells[index].value) : value; }]; },
    useRef(initial) { const index = cursor++; return cells[index] ??= { current: initial }; },
    useEffect(effect, deps) { const index = cursor++; const previous = cells[index]; if (!previous || deps.some((value, i) => value !== previous.deps[i])) effects.push(() => { previous?.cleanup?.(); cells[index] = { deps, cleanup: effect() }; }); },
    request(path, method, signal, t, body) { return new Promise((resolve, reject) => requests.push({ path, method, signal, body, resolve, reject })); },
  });
  const t = key => key;
  return {
    requests, account,
    setDirectory(value) { live = value; },
    render() { cursor = 0; effects = []; const button = component({ directory: { getSnapshot: () => live }, directoryState: live, sessionId, account, t }); effects.forEach(run => run()); return button; },
    unmount() { cells.forEach(cell => cell.cleanup?.()); },
  };
}

const flushFastMode = async () => { await Promise.resolve(); await Promise.resolve(); };
test('Fast Mode reads scoped state and posts confirmed revision without optimistic success', async () => {
  const ui = fastModeHarness();
  assert.equal(ui.render().props.disabled, true);
  const get = ui.requests.shift();
  assert.equal(get.path, '/accounts/a/fast-mode?sessionId=session%20%2F1'); assert.equal(get.method, 'GET');
  get.resolve({ enabled: false, revision: 'generation-1' }); await flushFastMode();
  let button = ui.render(); assert.equal(button.props.disabled, false); assert.equal(button.props['aria-pressed'], false);
  const saving = button.props.onClick();
  const post = ui.requests.shift();
  assert.equal(post.method, 'POST'); assert.equal(post.path, '/accounts/a/fast-mode');
  assert.deepEqual(JSON.parse(JSON.stringify(post.body)), { sessionId: 'session /1', enabled: true, revision: 'generation-1' });
  button = ui.render(); assert.equal(button.props.disabled, true); assert.equal(button.props['aria-pressed'], false);
  post.reject(new Error('failed')); await saving;
  button = ui.render(); assert.equal(button.props['aria-pressed'], false); assert.equal(button.props.title, 'fastModeUnavailableTitle');
  ui.unmount();
});

test('Fast Mode blocks stale clicks, aborts selection/unmount requests and isolates sessions', async () => {
  const ui = fastModeHarness('one'), other = fastModeHarness('two');
  ui.render(); other.render();
  ui.requests[0].resolve({ enabled: true, revision: 'g' }); await flushFastMode();
  const button = ui.render();
  ui.setDirectory({ status: 'ready', current: { provider: 'route-a', model: 'gpt-5' }, pending: { provider: 'route-b' } });
  await button.props.onClick(); assert.equal(ui.requests.length, 1, 'no write from pre-switch handler');
  assert.equal(ui.render().props.disabled, true);
  assert.equal(other.render().props['aria-pressed'], false, 'other session has not loaded');
  other.unmount(); assert.equal(other.requests[0].signal.aborted, true);
  other.requests[0].resolve({ enabled: true, revision: 'g' }); await flushFastMode();
  assert.equal(other.render().props['aria-pressed'], false, 'late response ignored');
  ui.unmount();
});

test('Fast Mode confirms server results and aborts saves on model changes', async () => {
  const ui = fastModeHarness(); ui.render();
  ui.requests.shift().resolve({ enabled: false, revision: 'g1' }); await flushFastMode();
  let saving = ui.render().props.onClick();
  ui.requests.shift().resolve({ enabled: true, revision: 'g2' }); await saving;
  assert.equal(ui.render().props['aria-pressed'], true);
  saving = ui.render().props.onClick(); const post = ui.requests.shift();
  assert.equal(post.body.revision, 'g2'); assert.equal(post.body.enabled, false);
  ui.setDirectory({ status: 'ready', current: { provider: 'route-a', model: 'gpt-6' } }); ui.render();
  assert.equal(post.signal.aborted, true);
  post.resolve({ enabled: false, revision: 'stale' }); await saving;
  ui.requests.shift().resolve({ enabled: true }); await flushFastMode();
  assert.equal(ui.render().props.title, 'fastModeUnavailableTitle', 'missing revision fails closed');
  ui.unmount();
});

test('Fast Mode uses upstream lightning geometry and accessible adjacent button', () => {
  assert.match(source, /M13\.1 2\.75 5\.35 13\.1h5\.8l-\.95 8\.15 8\.45-11\.2h-5\.9l\.35-7\.3Z/);
  assert.match(source, /'aria-label': title, 'aria-pressed': state.enabled, 'aria-busy': busy/);
  assert.match(source, /fill: state.enabled \? 'currentColor' : 'none'/);
  assert.match(source, /dca-fast-mode:focus-visible/);
  const badge = source.match(/    function AccountBadge\([^]*?\n    \}/)[0];
  const tree = helper('AccountBadge', {
    useSyncExternalStore: (subscribe, snapshot) => snapshot(), useRef: () => ({}), useVisible: () => false, useEffect() {},
    selectedAccount: helper('selectedAccount'), quotaPercent: helper('quotaPercent'), fastModeEligible: helper('fastModeEligible'),
    h: (type, props, ...children) => ({ type, props, children }), css: '', FastModeToggle: 'FastModeToggle',
  })({ directory: { getSnapshot: () => ({ status: 'ready', current: { provider: 'a', model: 'gpt-5' } }) }, shared: { getSnapshot: () => ({ accounts: [{ id: 'a', provider: 'a', authMode: 'codex', status: 'signed-in' }], quotas: {} }) }, sessionId: 's', t: key => key });
  assert.equal(tree.children[1].type, 'details'); assert.equal(tree.children[2].type, 'FastModeToggle');
  assert.ok(badge.includes('account.revision'));
});

test('polling and requests retain lifecycle cleanup guards', () => {
  assert.match(source, /if \(!visible \|\| !pending\) return/);
  assert.match(source, /}, 3000\)/);
  assert.match(source, /clearInterval\(timer\)/);
  assert.match(source, /observer\?\.disconnect\(\)/);
  assert.match(source, /removeEventListener\('visibilitychange', update\)/);
  assert.match(source, /controllers\.current\) controller\.abort\(\)/);
});
