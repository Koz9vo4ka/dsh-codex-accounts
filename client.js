/* Standalone DSH lazy client module. UI locale dictionaries are mirrored in locale/*.json. */
window.__ModuleLoader__.load({
  id: '@local/dsh-codex-accounts',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef, useCallback, useSyncExternalStore } = React;
    const namespace = 'settings.codex-accounts';
    const base = '/plugins/dsh-codex-accounts';
    const en = {
      nav: 'Codex accounts', title: 'Codex accounts', description: 'Connect multiple additional ChatGPT accounts (three slots by default). Each account keeps its own authorization and quota.',
      original: 'Original account', originalHelp: 'Manage original authorization in Settings → OpenAI Codex. Only its local chat nickname can be changed here.',
      selection: 'For each session, select the account provider below in the standard model picker, then choose a model. For subagents, first allow the desired routes in DSH subagent settings and start a new session, then specify the provider and model. Accounts can run in parallel; their quotas are not combined.',
      limitation: 'Additional accounts support coding tools and image input. Web search and image generation are available only through the original account in this version.',
      refresh: 'Refresh accounts', refreshing: 'Refreshing…', loading: 'Loading accounts…', unavailable: 'Account information unavailable. Refresh to retry.',
      'signed-out': 'Signed out', 'signing-in': 'Waiting for authorization', 'signed-in': 'Signed in', error: 'Account error',
      browserLogin: 'Connect through dsh-codex', browserRecommended: 'Native Codex sign-in restores the Codex transport and quota counters after verification. An existing ChatGPT connection stays available until the new connection is verified.',
      nickname: 'Nickname in chat', nicknameHelp: 'A local display name, not a verified OpenAI identity. Leave blank to use the slot label.', editNickname: 'Edit nickname', save: 'Save', discard: 'Cancel', nicknameSaved: 'Nickname saved.', nicknameInvalid: 'Use up to 60 characters without control characters.',
      selectedAccount: 'Selected account', nextRequest: 'Selected for following requests; a running request keeps its original account.', switching: 'Switch pending', disconnected: 'Not connected', chatQuotaUnavailable: 'Quota unavailable', quotaError: 'Could not refresh quota', quotaLoading: 'Loading quota…',
      fastModeLoadingTitle: 'Loading Fast Mode…', fastModeUnavailableTitle: 'Fast Mode unavailable. Reselect the account to retry.', fastModeEnabledTitle: 'Fast Mode on — disable for this session. May consume quota faster.', fastModeDisabledTitle: 'Fast Mode off — enable for this session. May consume quota faster.',
      workspaceTitle: 'Choose a ChatGPT workspace', workspaceHelp: 'Select the workspace whose Codex subscription and quotas you want to use.', chooseWorkspace: 'Use this workspace', workspaceSubmitted: 'Checking workspace and Codex quota…', fallbackHelp: 'Your existing connection remains available while the Codex connection is checked.', migrationHelp: 'This slot currently uses modern ChatGPT sign-in. Connect through dsh-codex to restore native Codex quota reporting.',
      quotaUnavailable: 'Quota details are not available for this ChatGPT sign-in method. This does not mean your quota is unlimited or exhausted.',
      browserHelp: 'Open the link in a browser on the same computer as DSH. Use the intended browser profile and check the ChatGPT account before approving; do not accidentally authorize your original account again.',
      browserSequential: 'Complete or cancel each browser sign-in before starting the next: the callback uses 127.0.0.1:1455. This does not restrict parallel sessions or model requests.',
      provider: 'Provider', login: 'Sign in with device code', cancel: 'Cancel sign-in', logout: 'Sign out', busy: 'Working…',
      confirmLogout: 'Sign out of this slot and remove its retained previous connection? Requests may fail until you sign in again. The original account and other slots are not affected.',
      confirm: 'Yes, sign out', keep: 'Keep signed in', deviceHelp: 'Open the OpenAI verification page yourself and enter this code. Check that you are authorizing the intended ChatGPT account.',
      open: 'Open auth.openai.com (new tab)', code: 'Device code', unsafeLink: 'The server returned an untrusted verification URL. Cancel sign-in and try again.',
      pending: 'Waiting for OpenAI. Status refreshes every 3 seconds while this page is visible.', usage: 'Refresh quota', noUsage: 'Quota has not been loaded. Refresh quota to check availability.',
      remaining: 'remaining', window: 'Window', hours: 'h', days: 'd', seconds: 's', resets: 'Resets', credits: 'Credits', unlimited: 'Unlimited',
      member: 'Workspace member limit', used: 'Used', limit: 'Limit', balance: 'Remaining', noLimits: 'No quota windows were supplied by OpenAI.',
      requestError: 'Request failed. Try again.', invalidResponse: 'The server returned an invalid response.', quotaUpdated: 'Quota updated.', cancelled: 'Sign-in cancelled.', loggedOut: 'Signed out.',
    };
    const ru = {
      nav: 'Аккаунты Codex', title: 'Аккаунты Codex', description: 'Подключите несколько дополнительных аккаунтов ChatGPT (по умолчанию три слота). Авторизация и квоты каждого аккаунта хранятся отдельно.',
      original: 'Основной аккаунт', originalHelp: 'Авторизация основного аккаунта управляется в Настройки → OpenAI Codex. Здесь меняется только его локальный ник в чате.',
      selection: 'Для каждой сессии выберите указанный ниже провайдер аккаунта в стандартном списке моделей, затем модель. Для субагентов сначала разрешите нужные маршруты в настройках субагентов DSH и создайте новую сессию, затем укажите провайдер и модель. Аккаунты могут работать параллельно; их квоты не суммируются.',
      limitation: 'Дополнительные аккаунты поддерживают инструменты разработки и просмотр изображений. В этой версии веб-поиск и генерация изображений доступны только через основной аккаунт.',
      refresh: 'Обновить аккаунты', refreshing: 'Обновление…', loading: 'Загрузка аккаунтов…', unavailable: 'Данные аккаунта недоступны. Нажмите «Обновить аккаунты».',
      'signed-out': 'Вход не выполнен', 'signing-in': 'Ожидание авторизации', 'signed-in': 'Вход выполнен', error: 'Ошибка аккаунта',
      browserLogin: 'Подключить через dsh-codex', browserRecommended: 'Вход через Codex восстанавливает его транспорт и счётчики квот после проверки. Уже работающий вход ChatGPT сохраняется, пока новое подключение не проверено.',
      nickname: 'Ник в чате', nicknameHelp: 'Локальное имя, не подтверждённый логин OpenAI. Пустое поле возвращает название слота.', editNickname: 'Изменить ник', save: 'Сохранить', discard: 'Отмена', nicknameSaved: 'Ник сохранён.', nicknameInvalid: 'Не более 60 символов, без управляющих символов.',
      selectedAccount: 'Выбранный аккаунт', nextRequest: 'Выбран для следующих запросов; выполняющийся запрос сохраняет исходный аккаунт.', switching: 'Ожидание переключения', disconnected: 'Не подключён', chatQuotaUnavailable: 'Квота недоступна', quotaError: 'Не удалось обновить квоту', quotaLoading: 'Загрузка квоты…',
      fastModeLoadingTitle: 'Загрузка Fast Mode…', fastModeUnavailableTitle: 'Fast Mode недоступен. Выберите аккаунт повторно.', fastModeEnabledTitle: 'Fast Mode включён — выключить для этой сессии. Квота может расходоваться быстрее.', fastModeDisabledTitle: 'Fast Mode выключен — включить для этой сессии. Квота может расходоваться быстрее.',
      workspaceTitle: 'Выберите рабочее пространство ChatGPT', workspaceHelp: 'Выберите пространство, подписку Codex и квоты которого хотите использовать.', chooseWorkspace: 'Использовать это пространство', workspaceSubmitted: 'Проверяем пространство и квоту Codex…', fallbackHelp: 'Текущее подключение остаётся доступным, пока проверяется вход Codex.', migrationHelp: 'Слот пока использует современный вход ChatGPT. Подключите его через dsh-codex для восстановления штатных квот Codex.',
      quotaUnavailable: 'Данные о квоте недоступны для этого способа входа с ChatGPT. Это не означает, что квота безлимитная или исчерпана.',
      browserHelp: 'Откройте ссылку в браузере на том же компьютере, где работает DSH. Выберите нужный профиль браузера и проверьте аккаунт ChatGPT перед подтверждением, чтобы случайно не подключить основной аккаунт повторно.',
      browserSequential: 'Завершите или отмените текущий вход через браузер перед следующим: обратный вызов использует 127.0.0.1:1455. Это не ограничивает параллельную работу сессий и запросов к моделям.',
      provider: 'Провайдер', login: 'Войти по коду устройства', cancel: 'Отменить вход', logout: 'Выйти', busy: 'Выполняется…',
      confirmLogout: 'Выйти из этого слота и удалить его сохранённое прежнее подключение? Запросы могут завершаться ошибкой до повторного входа. Основной аккаунт и другие слоты не затронуты.',
      confirm: 'Да, выйти', keep: 'Остаться в аккаунте', deviceHelp: 'Откройте страницу проверки OpenAI и введите этот код. Убедитесь, что авторизуете нужный аккаунт ChatGPT.',
      open: 'Открыть auth.openai.com (новая вкладка)', code: 'Код устройства', unsafeLink: 'Сервер вернул недоверенный адрес авторизации. Отмените вход и попробуйте снова.',
      pending: 'Ожидание OpenAI. Статус обновляется каждые 3 секунды, пока страница видима.', usage: 'Обновить квоту', noUsage: 'Квота ещё не загружена. Обновите её для проверки доступности.',
      remaining: 'осталось', window: 'Окно', hours: 'ч', days: 'дн.', seconds: 'с', resets: 'Сброс', credits: 'Кредиты', unlimited: 'Без ограничений',
      member: 'Лимит участника рабочего пространства', used: 'Использовано', limit: 'Лимит', balance: 'Остаток', noLimits: 'OpenAI не предоставил окна квот.',
      requestError: 'Запрос не выполнен. Попробуйте снова.', invalidResponse: 'Сервер вернул некорректный ответ.', quotaUpdated: 'Квота обновлена.', cancelled: 'Вход отменён.', loggedOut: 'Выход выполнен.',
    };
    const css = `
.dca-page{display:flex;flex-direction:column;gap:18px;max-width:720px;width:100%;min-width:0;color:var(--dsw-alias-label-primary);font-size:14px;line-height:1.6}
.dca-page *{box-sizing:border-box}.dca-page h2{margin:0;font-size:20px;line-height:28px;font-weight:600}.dca-page h3{margin:0;font-size:16px;font-weight:600}.dca-page p{margin:0}
.dca-card{display:flex;flex-direction:column;gap:12px;padding:18px 20px;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-module-platform);min-width:0}
.dca-row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}.dca-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dca-secondary{color:var(--dsw-alias-label-secondary)}.dca-page code,.dca-wrap{overflow-wrap:anywhere}.dca-code{font-size:20px;font-weight:600;letter-spacing:.08em;user-select:all}
.dca-page button,.dca-link{min-height:44px;padding:8px 14px;border:1px solid var(--dsw-alias-border-l2);border-radius:18px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;cursor:pointer;text-align:center}
.dca-link{display:inline-flex;align-items:center;text-decoration:underline;overflow-wrap:anywhere}.dca-page button:hover:not(:disabled),.dca-link:hover{border-color:var(--dsw-alias-label-primary)}
.dca-page button:focus-visible,.dca-page a:focus-visible{outline:2px solid var(--dsw-alias-label-primary);outline-offset:3px}.dca-page button:disabled{opacity:.55;cursor:default}
.dca-page .dca-primary{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground);border-color:var(--dsw-alias-button-primary-fill)}
.dca-error{color:var(--dsw-alias-state-error-primary);overflow-wrap:anywhere}.dca-confirm{padding:12px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;display:flex;flex-direction:column;gap:12px}
.dca-quota{display:flex;flex-direction:column;gap:8px}.dca-page progress{display:block;width:100%;height:10px;accent-color:var(--dsw-alias-button-primary-fill)}
.dca-nickname{display:flex;flex-direction:column;gap:8px}.dca-nickname input,.dca-workspace select{min-height:44px;max-width:100%;padding:8px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit}.dca-nickname input:focus-visible,.dca-workspace select:focus-visible{outline:2px solid var(--dsw-alias-label-primary);outline-offset:2px}
.dca-workspace{display:flex;flex-direction:column;gap:8px}.dca-chat{font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary);min-width:0;max-width:min(20rem,60vw)}.dca-chat summary{cursor:pointer;display:flex;align-items:center;gap:6px;min-height:32px;padding:4px 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)}.dca-chat summary:focus-visible{outline:2px solid var(--dsw-alias-label-primary);outline-offset:2px}.dca-chat-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.dca-chat-quota{white-space:nowrap}.dca-chat-panel{padding:10px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-module-platform);overflow-wrap:anywhere}.dca-chat-panel p{margin:0 0 6px}.dca-chat-panel progress{width:100%;height:8px;accent-color:var(--dsw-alias-button-primary-fill)}
@media(max-width:480px){.dca-card{padding:16px}.dca-actions{align-items:stretch}.dca-actions button{flex:1 1 auto}.dca-chat{max-width:52vw}.dca-chat summary{min-height:44px}}
.dca-fast-mode{display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;width:30px;height:30px;padding:0;border:0;border-radius:8px;background:transparent;cursor:pointer}.dca-fast-mode:disabled{opacity:.6;cursor:default}.dca-fast-mode:focus-visible{outline:2px solid var(--dsw-alias-label-primary);outline-offset:2px}
@media(pointer:coarse){.dca-chat summary{min-height:44px}.dca-fast-mode{width:44px;height:44px}}
`;
    function safeVerificationUri(value) {
      try {
        const url = new URL(value);
        return url.protocol === 'https:' && url.hostname === 'auth.openai.com' && !url.username && !url.password && (!url.port || url.port === '443') ? url.href : null;
      } catch { return null; }
    }
    function validLoginChallenge(value, action) {
      if (!value || typeof value !== 'object') return false;
      if (action === 'login-browser') return value.method === 'browser' && typeof value.url === 'string' && value.url.length > 0;
      return action === 'login' && value.method !== 'browser' && typeof value.verificationUri === 'string' && value.verificationUri.length > 0 && typeof value.userCode === 'string' && value.userCode.length > 0;
    }
    async function request(path, method, signal, t, body = {}) {
      const response = await fetch(base + path, { method, signal, credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json', ...(method === 'POST' ? { 'Content-Type': 'application/json', 'X-DSH-Accounts-Action': '1' } : {}) }, ...(method === 'POST' ? { body: JSON.stringify(body) } : {}) });
      if (!response.ok) throw new Error(`${t('requestError')} (HTTP ${response.status})`);
      try { return await response.json(); } catch { throw new Error(t('invalidResponse')); }
    }
    function validWorkspaceChallenge(value) {
      return value?.method === 'workspace' && typeof value.attemptId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.attemptId) && Array.isArray(value.options) && value.options.length > 0 && value.options.length <= 200 && value.options.every(option => option && typeof option.id === 'string' && option.id.startsWith('workspace:') && typeof option.label === 'string' && option.label.length > 0) && new Set(value.options.map(option => option.id)).size === value.options.length;
    }
    function workspaceChoicePayload(challenge, choice) {
      if (!validWorkspaceChallenge(challenge) || challenge.submitted || !challenge.options.some(option => option.id === choice)) return undefined;
      return { choice, attemptId: challenge.attemptId };
    }
    function markWorkspaceSubmitted(account, attemptId) {
      if (account.challenge?.method !== 'workspace' || account.challenge.attemptId !== attemptId) return account;
      return { ...account, challenge: { ...account.challenge, submitted: true } };
    }
    function selectedAccount(state, accounts) {
      if (!state.current || state.status === 'loading' || state.status === 'idle') return undefined;
      return accounts.find(account => account.provider === state.current.provider);
    }
    function quotaPercent(usage) {
      const limits = Array.isArray(usage?.rateLimits) ? usage.rateLimits : [];
      const windows = limits.find(limit => limit?.id === 'codex')?.windows;
      const window = Array.isArray(windows) ? windows.find(value => value?.windowSeconds === 604800) : undefined;
      return Number.isFinite(window?.remainingPercent) && window.remainingPercent >= 0 && window.remainingPercent <= 100 ? window.remainingPercent : undefined;
    }
    /** One account metadata/quota cache per plugin, never a global active-account selection. */
    function createAccountData() {
      let snapshot = { accounts: [], quotas: {} }, stopped = false, metadataRequest, watchers = 0, timer;
      const listeners = new Set(), requests = new Map();
      const publish = next => { if (!stopped) { snapshot = next; for (const listener of listeners) listener(); } };
      const refresh = async (t, force = false) => {
        if (stopped || (metadataRequest && !force)) return;
        if (force) metadataRequest?.abort();
        const controller = new AbortController(); metadataRequest = controller;
        try {
          const data = await request('/metadata', 'GET', controller.signal, t);
          if (!Array.isArray(data.accounts) || data.accounts.some(account => !account || typeof account.id !== 'string' || typeof account.provider !== 'string' || typeof account.nickname !== 'string')) throw new Error(t('invalidResponse'));
          if (stopped || controller.signal.aborted) return;
          const quotas = { ...snapshot.quotas };
          const activeIds = new Set(data.accounts.map(account => account.id));
          for (const id of Object.keys(quotas)) if (!activeIds.has(id)) { delete quotas[id]; requests.get(id)?.abort(); requests.delete(id); }
          for (const account of data.accounts) {
            const previous = snapshot.accounts.find(value => value.id === account.id);
            if (!previous || previous.authMode !== account.authMode || previous.status !== account.status || previous.revision !== account.revision) {
              delete quotas[account.id]; requests.get(account.id)?.abort(); requests.delete(account.id);
            }
          }
          publish({ accounts: data.accounts, quotas });
        } catch { /* A missing metadata baseline never borrows another account's identity. */ }
        finally { if (metadataRequest === controller) metadataRequest = undefined; }
      };
      const loadUsage = async (account, t) => {
        if (stopped || document.visibilityState !== 'visible' || account.id === 'original' || account.authMode !== 'codex' || account.status !== 'signed-in' || requests.has(account.id)) return;
        if (snapshot.quotas[account.id]?.status !== 'loading' && snapshot.quotas[account.id]?.at > Date.now() - 60000) return;
        const controller = new AbortController(); requests.set(account.id, controller);
        publish({ ...snapshot, quotas: { ...snapshot.quotas, [account.id]: { status: 'loading', at: Date.now() } } });
        try {
          const usage = await request(`/accounts/${encodeURIComponent(account.id)}/usage`, 'GET', controller.signal, t);
          if (!Array.isArray(usage?.rateLimits)) throw new Error(t('invalidResponse'));
          if (!stopped && !controller.signal.aborted && requests.get(account.id) === controller) publish({ ...snapshot, quotas: { ...snapshot.quotas, [account.id]: { status: 'ready', usage, at: Date.now() } } });
        } catch (error) {
          if (!stopped && !controller.signal.aborted && requests.get(account.id) === controller) publish({ ...snapshot, quotas: { ...snapshot.quotas, [account.id]: { status: 'error', at: Date.now() } } });
        } finally { if (requests.get(account.id) === controller) requests.delete(account.id); }
      };
      return {
        getSnapshot: () => snapshot,
        subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
        refresh, loadUsage,
        invalidate(id) { requests.get(id)?.abort(); requests.delete(id); const quotas = { ...snapshot.quotas }; delete quotas[id]; publish({ ...snapshot, quotas }); },
        watch(t) {
          watchers++; refresh(t);
          if (!timer) timer = setInterval(() => { if (document.visibilityState === 'visible') refresh(t); }, 30000);
          return () => { if (--watchers === 0) { clearInterval(timer); timer = undefined; metadataRequest?.abort(); for (const controller of requests.values()) controller.abort(); requests.clear(); } };
        },
        dispose() { stopped = true; clearInterval(timer); metadataRequest?.abort(); for (const controller of requests.values()) controller.abort(); requests.clear(); listeners.clear(); },
      };
    }
    function useVisible(root) {
      const [visible, setVisible] = useState(false);
      useEffect(() => {
        let intersecting = true;
        const update = () => setVisible(intersecting && document.visibilityState === 'visible');
        const observer = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => { intersecting = entries.some(entry => entry.isIntersecting); update(); }) : null;
        if (root.current) observer?.observe(root.current);
        document.addEventListener('visibilitychange', update); update();
        return () => { observer?.disconnect(); document.removeEventListener('visibilitychange', update); };
      }, []);
      return visible;
    }
    // Visual geometry/tokens ported from dsh-codex 0.3.2 OpenAICodexQuotaIndicator.
    // Only the presentation is reused: quota data belongs to the selected slot.
    function quotaProgressColor(percent) {
      if (!Number.isFinite(percent) || percent < 0 || percent > 100) return undefined;
      return percent >= 60 ? 'var(--dsw-alias-state-success-primary, #22c55e)' : percent >= 40 ? 'var(--dsw-alias-state-warn-primary, #eab308)' : percent >= 20 ? '#f97316' : 'var(--dsw-alias-state-error-primary, #ef4444)';
    }
    function QuotaProgress({ percent, label }) {
      const color = quotaProgressColor(percent);
      if (!color) return null;
      return h('span', {
        role: 'progressbar', 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': percent,
        title: `${label}: ${percent.toLocaleString(undefined, { maximumFractionDigits: 1 })}%`,
        style: { display: 'inline-flex', width: '48px', height: '28px', flexShrink: 0, alignItems: 'center', justifyContent: 'center' },
      }, h('span', { 'aria-hidden': true, style: { display: 'block', width: '48px', height: '6px', borderRadius: '999px', backgroundColor: 'var(--dsw-alias-border-l2)', overflow: 'hidden' } },
        h('span', { style: { display: 'block', width: `${percent}%`, height: '100%', borderRadius: 'inherit', backgroundColor: color } })));
    }
    function fastModeEligible(state, account) {
      return !!account && account.id !== 'original' && account.authMode === 'codex' && account.status === 'signed-in'
        && state.current?.provider === account.provider && typeof state.current.model === 'string' && state.current.model.startsWith('gpt-');
    }
    function fastModeReady(state, account) {
      return fastModeEligible(state, account) && state.status === 'ready' && !state.pending;
    }
    function readFastMode(value) {
      return value && !Array.isArray(value) && typeof value.enabled === 'boolean' && typeof value.revision === 'string' && value.revision.length > 0 ? { enabled: value.enabled, revision: value.revision } : undefined;
    }
    // Mounted with a session/account key: neither state nor requests cross selections.
    function FastModeToggle({ directory, directoryState, sessionId, account, t }) {
      const [state, setState] = useState({ status: 'loading', enabled: false });
      const controllerRef = useRef(null);
      const ready = fastModeReady(directoryState, account);
      const path = `/accounts/${encodeURIComponent(account.id)}/fast-mode`;
      useEffect(() => {
        controllerRef.current?.abort();
        controllerRef.current = null;
        setState({ status: 'loading', enabled: false });
        if (!ready) return;
        const controller = new AbortController();
        controllerRef.current = controller;
        const load = async () => {
          try {
            const enabled = readFastMode(await request(`${path}?sessionId=${encodeURIComponent(sessionId)}`, 'GET', controller.signal, t));
            if (!controller.signal.aborted) setState({ status: enabled === undefined ? 'error' : 'ready', enabled: enabled?.enabled ?? false, revision: enabled?.revision });
          } catch {
            if (!controller.signal.aborted) setState({ status: 'error', enabled: false });
          } finally {
            if (controllerRef.current === controller) controllerRef.current = null;
          }
        };
        void load();
        return () => { controller.abort(); controllerRef.current?.abort(); controllerRef.current = null; };
      }, [ready, sessionId, path, directoryState.current?.model, account.revision, t]);
      const busy = !ready || state.status !== 'ready';
      const title = t(!ready || state.status === 'loading' ? 'fastModeLoadingTitle' : state.status === 'error' ? 'fastModeUnavailableTitle' : state.enabled ? 'fastModeEnabledTitle' : 'fastModeDisabledTitle');
      const toggle = async () => {
        // Re-read at click time, including before React has rendered a pending switch.
        if (busy || controllerRef.current || !fastModeReady(directory.getSnapshot(), account)) return;
        const controller = new AbortController();
        controllerRef.current = controller;
        setState(current => ({ ...current, status: 'loading' }));
        try {
          const enabled = readFastMode(await request(path, 'POST', controller.signal, t, { sessionId, enabled: !state.enabled, revision: state.revision }));
          if (!controller.signal.aborted) setState({ status: enabled === undefined ? 'error' : 'ready', enabled: enabled?.enabled ?? state.enabled, revision: enabled?.revision ?? state.revision });
        } catch {
          if (!controller.signal.aborted) setState({ status: 'error', enabled: state.enabled });
        } finally {
          if (controllerRef.current === controller) controllerRef.current = null;
        }
      };
      // SVG geometry and active color match upstream OpenAICodexFastModeToggle.
      return h('button', {
        type: 'button', className: 'dca-fast-mode', title, 'aria-label': title, 'aria-pressed': state.enabled, 'aria-busy': busy,
        disabled: busy, onClick: toggle, 'data-dca-fast-mode': state.enabled ? 'on' : 'off',
        style: { color: state.enabled ? '#f97316' : 'var(--dsw-alias-label-secondary)' },
      }, h('svg', { width: 16, height: 16, viewBox: '0 0 24 24', 'aria-hidden': true, focusable: false },
        h('path', { d: 'M13.1 2.75 5.35 13.1h5.8l-.95 8.15 8.45-11.2h-5.9l.35-7.3Z', fill: state.enabled ? 'currentColor' : 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinejoin: 'round' })));
    }
    function AccountBadge({ directory, shared, sessionId, t }) {
      const state = useSyncExternalStore(listener => directory.subscribe(listener), () => directory.getSnapshot(), () => directory.getSnapshot());
      const data = useSyncExternalStore(shared.subscribe, shared.getSnapshot, shared.getSnapshot);
      const root = useRef(null), visible = useVisible(root);
      const account = selectedAccount(state, data.accounts);
      useEffect(() => { shared.refresh(t); }, [shared, t]);
      useEffect(() => visible ? shared.watch(t) : undefined, [visible, shared, t]);
      useEffect(() => {
        if (!visible || !account) return;
        shared.loadUsage(account, t);
        const timer = setInterval(() => shared.loadUsage(account, t), 60000);
        return () => clearInterval(timer);
      }, [visible, account, shared, t]);
      const quota = account && data.quotas[account.id];
      const percent = quota?.status === 'ready' ? quotaPercent(quota.usage) : undefined;
      const nickname = account?.nickname || account?.label || '';
      // The permanent tiny wrapper lets visibility tracking recover from an unloaded baseline.
      return h('span', { ref: root, style: { minWidth: 0, display: 'inline-flex', alignItems: 'flex-start', gap: 8 } }, h('style', null, css), account && h('details', { className: 'dca-chat' },
        h('summary', { 'aria-label': `${t('selectedAccount')}: ${nickname}. ${t('nextRequest')}${percent !== undefined ? `. ${percent}% ${t('remaining')}` : ''}` }, h('span', { className: 'dca-chat-label' }, nickname), percent !== undefined && h(QuotaProgress, { percent, label: `${nickname}: ${t('remaining')}` }), percent !== undefined && h('span', { className: 'dca-chat-quota' }, `${percent.toLocaleString(undefined, { maximumFractionDigits: 1 })}%`)),
        h('div', { className: 'dca-chat-panel' }, h('p', null, `${t('selectedAccount')}: ${nickname}`), h('p', null, account.label), h('p', null, t('nextRequest')),
          state.pending && h('p', { role: 'status' }, t('switching')),
          account.id !== 'original' && account.status !== 'signed-in' && h('p', null, t(account.status === 'signing-in' ? 'signing-in' : 'disconnected')),
          account.authMode === 'chatgpt' && h('p', null, t('quotaUnavailable')),
          account.id !== 'original' && account.authMode === 'codex' && account.status === 'signed-in' && (quota?.status === 'ready' ? h(Quota, { usage: quota.usage, t }) : h('p', null, t(quota?.status === 'error' ? 'quotaError' : 'quotaLoading'))))),
        fastModeEligible(state, account) && h(FastModeToggle, { key: JSON.stringify([sessionId, account.id, account.revision]), directory, directoryState: state, sessionId, account, t }));
    }
    function NicknameEditor({ account, t, run, busy }) {
      const [editing, setEditing] = useState(false), [value, setValue] = useState(''), [error, setError] = useState('');
      const begin = () => { setValue(account.nickname || ''); setError(''); setEditing(true); };
      const save = async event => {
        event.preventDefault();
        const nickname = value.trim().normalize('NFC');
        if ([...nickname].length > 60 || /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(nickname)) { setError(t('nicknameInvalid')); return; }
        if (await run(account.id, 'nickname', { nickname })) setEditing(false);
      };
      return h('div', { className: 'dca-nickname' }, editing ? h('form', { onSubmit: save },
        h('label', { htmlFor: `dca-nickname-${account.id}` }, t('nickname')), h('input', { id: `dca-nickname-${account.id}`, value, onChange: event => setValue(event.target.value), disabled: busy, 'aria-describedby': `dca-nickname-help-${account.id}`, autoComplete: 'off' }),
        h('p', { id: `dca-nickname-help-${account.id}`, className: 'dca-secondary' }, t('nicknameHelp')), error && h('p', { className: 'dca-error', role: 'alert' }, error),
        h('div', { className: 'dca-actions' }, h('button', { type: 'submit', disabled: busy }, t('save')), h('button', { type: 'button', disabled: busy, onClick: () => setEditing(false) }, t('discard'))))
        : h('div', { className: 'dca-row' }, h('span', { className: 'dca-wrap' }, `${t('nickname')}: ${account.nickname || account.label || account.id}`), h('button', { type: 'button', disabled: busy, onClick: begin }, t('editNickname'))));
    }
    function WorkspaceChoice({ challenge, busy, t, submit }) {
      const [choice, setChoice] = useState('');
      const options = validWorkspaceChallenge(challenge) ? challenge.options : [];
      const valid = options.some(option => option.id === choice);
      return h('div', { className: 'dca-workspace' }, h('label', null, t('workspaceTitle'), h('select', { value: valid ? choice : '', disabled: busy || challenge.submitted, onChange: event => setChoice(event.target.value) }, h('option', { value: '' }, t('workspaceTitle')), ...options.map(option => h('option', { key: option.id, value: option.id }, option.label)))), h('p', { className: 'dca-secondary' }, t('workspaceHelp')),
        challenge.submitted ? h('p', { role: 'status' }, t('workspaceSubmitted')) : h('button', { type: 'button', disabled: busy || !valid, onClick: () => submit(choice) }, t('chooseWorkspace')));
    }
    function quotaUnavailable(account) {
      return account.authMode === 'chatgpt' || account.usage?.unavailableReason === 'CHATGPT_DIRECT_QUOTAS_UNAVAILABLE';
    }
    function Quota({ usage, t }) {
      if (usage.unavailableReason === 'CHATGPT_DIRECT_QUOTAS_UNAVAILABLE') return h('p', { className: 'dca-secondary' }, t('quotaUnavailable'));
      const limits = Array.isArray(usage.rateLimits) ? usage.rateLimits : [];
      function windowLabel(seconds) {
        if (seconds >= 86400 && seconds % 86400 === 0) return `${seconds / 86400} ${t('days')}`;
        if (seconds >= 3600 && seconds % 3600 === 0) return `${seconds / 3600} ${t('hours')}`;
        return `${seconds} ${t('seconds')}`;
      }
      return h('div', { className: 'dca-quota' },
        limits.length === 0 && h('p', { className: 'dca-secondary' }, t('noLimits')),
        ...limits.flatMap((limit, index) => (Array.isArray(limit?.windows) ? limit.windows : []).map((window, wi) => {
          const percent = window?.remainingPercent;
          if (!Number.isFinite(percent) || percent < 0 || percent > 100 || !Number.isFinite(window?.windowSeconds) || window.windowSeconds <= 0) return null;
          const label = `${limit.name || limit.id || 'Codex'} · ${t('window')} ${windowLabel(window.windowSeconds)}`;
          const reset = new Date(window.resetAt * 1000);
          return h('div', { key: `${index}-${wi}` }, h('div', { className: 'dca-row' }, h('span', null, label), h('span', null, `${percent.toLocaleString(undefined, { maximumFractionDigits: 1 })}% ${t('remaining')}`)), h('progress', { max: 100, value: percent, 'aria-label': label }), Number.isFinite(reset.getTime()) && h('p', { className: 'dca-secondary' }, `${t('resets')}: ${reset.toLocaleString()}`));
        })),
        usage.credits && h('p', null, `${t('credits')}: ${usage.credits.unlimited ? t('unlimited') : (usage.credits.balance ?? '—')}`),
        usage.individualLimit && h('p', null, `${t('member')}: ${t('used')} ${usage.individualLimit.used} / ${t('limit')} ${usage.individualLimit.limit} · ${t('balance')} ${usage.individualLimit.remaining}`));
    }
    function Account({ account, t, run, state, confirm, setConfirm }) {
      const pending = account.status === 'signing-in';
      const signedIn = account.status === 'signed-in';
      const challenge = pending && account.challenge;
      const browserChallenge = challenge && challenge.method === 'browser';
      const workspaceChallenge = challenge && challenge.method === 'workspace';
      const url = challenge && !workspaceChallenge && safeVerificationUri(browserChallenge ? challenge.url : challenge.verificationUri);
      const titleId = `dca-${account.id}`;
      const button = (label, action, primary) => h('button', { type: 'button', disabled: !!state.busy, className: primary ? 'dca-primary' : undefined, onClick: action }, label);
      return h('section', { className: 'dca-card', 'aria-labelledby': titleId, 'aria-busy': !!state.busy },
        h('div', { className: 'dca-row' }, h('h3', { id: titleId }, account.label || account.id), h('span', { role: 'status' }, account.status ? t(account.status) : t('unavailable'))),
        account.provider && h('p', { className: 'dca-secondary dca-wrap' }, `${t('provider')}: `, h('code', null, account.provider)),
        h(NicknameEditor, { account, t, run, busy: !!state.busy }),
        pending && !workspaceChallenge && h('p', { className: 'dca-secondary' }, t('pending')),
        account.fallbackActive && h('p', { className: 'dca-secondary' }, t('fallbackHelp')),
        workspaceChallenge && (validWorkspaceChallenge(challenge) ? h(WorkspaceChoice, { key: JSON.stringify([challenge.attemptId, challenge.options]), challenge, busy: !!state.busy, t, submit: choice => { const payload = workspaceChoicePayload(challenge, choice); if (payload) run(account.id, 'workspace', payload); } }) : h('p', { role: 'alert', className: 'dca-error' }, t('invalidResponse'))),
        challenge && !workspaceChallenge && h('div', { className: 'dca-quota' }, h('p', null, t(browserChallenge ? 'browserHelp' : 'deviceHelp')), !browserChallenge && h('p', null, `${t('code')}: `, h('code', { className: 'dca-code' }, challenge.userCode)), url ? h('a', { className: 'dca-link', href: url, target: '_blank', rel: 'noopener noreferrer', referrerPolicy: 'no-referrer' }, t('open')) : h('p', { className: 'dca-error', role: 'alert' }, t('unsafeLink'))),
        signedIn && account.authMode === 'chatgpt' && h('p', { className: 'dca-secondary' }, t('migrationHelp')),
        signedIn && (quotaUnavailable(account) ? h('p', { className: 'dca-secondary' }, t('quotaUnavailable')) : account.usage ? h(Quota, { usage: account.usage, t }) : h('p', { className: 'dca-secondary' }, t('noUsage'))),
        (state.error || account.error) && h('p', { className: 'dca-error', role: 'alert' }, state.error || account.error),
        state.notice && h('p', { role: 'status' }, state.notice),
        state.busy && h('p', { role: 'status' }, t('busy')),
        h('div', { className: 'dca-actions' },
          account.status && !pending && (!signedIn || account.authMode === 'chatgpt') && button(t('browserLogin'), () => run(account.id, 'login-browser'), true),
          pending && button(t('cancel'), () => run(account.id, 'cancel')),
          signedIn && !quotaUnavailable(account) && button(t('usage'), () => run(account.id, 'usage')),
          signedIn && !confirm && button(t('logout'), () => setConfirm(account.id))),
        confirm && h('div', { className: 'dca-confirm' }, h('p', null, t('confirmLogout')), h('div', { className: 'dca-actions' }, button(t('keep'), () => setConfirm(null)), button(t('confirm'), () => { setConfirm(null); run(account.id, 'logout'); }))));
    }
    function AccountsPage({ t, shared }) {
      const metadata = useSyncExternalStore(shared.subscribe, shared.getSnapshot, shared.getSnapshot);
      const originalAccount = metadata.accounts.find(account => account.id === 'original') || { id: 'original', label: t('original'), nickname: t('original') };
      const [accounts, setAccounts] = useState([]);
      const [original, setOriginal] = useState('openai-codex');
      const [loading, setLoading] = useState(true);
      const [error, setError] = useState('');
      const [states, setStates] = useState({});
      const [confirm, setConfirm] = useState(null);
      const [visible, setVisible] = useState(false);
      const root = useRef(null);
      const mounted = useRef(false);
      const controllers = useRef(new Set());
      const busy = useRef(new Set());
      const listRequest = useRef(null);
      const revision = useRef(0);
      const sequence = useRef(0);
      const refresh = useCallback(async (quiet = false) => {
        if (!mounted.current) return;
        if (listRequest.current) listRequest.current.abort();
        const controller = new AbortController();
        listRequest.current = controller;
        const seq = ++sequence.current;
        const version = revision.current;
        if (!quiet) setLoading(true);
        try {
          const [data] = await Promise.all([request('/accounts', 'GET', controller.signal, t), shared.refresh(t)]);
          if (!Array.isArray(data.accounts) || data.accounts.some(a => !a || typeof a.id !== 'string' || typeof a.provider !== 'string' || !['signed-in', 'signed-out', 'signing-in', 'error'].includes(a.status))) throw new Error(t('invalidResponse'));
          if (mounted.current && seq === sequence.current && version === revision.current) {
            setAccounts(data.accounts);
            setOriginal(typeof data.originalProvider === 'string' ? data.originalProvider : 'openai-codex');
            setError('');
          }
        } catch (err) {
          if (mounted.current && seq === sequence.current && err.name !== 'AbortError') setError(err.message || t('requestError'));
        } finally {
          if (seq === sequence.current) {
            listRequest.current = null;
            if (mounted.current) setLoading(false);
          }
        }
      }, [t, shared]);
      useEffect(() => {
        mounted.current = true;
        refresh();
        return () => { mounted.current = false; sequence.current++; listRequest.current?.abort(); for (const controller of controllers.current) controller.abort(); controllers.current.clear(); };
      }, [refresh]);
      useEffect(() => {
        let intersecting = true;
        const update = () => setVisible(intersecting && document.visibilityState === 'visible');
        const observer = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => { intersecting = entries.some(entry => entry.isIntersecting); update(); }) : null;
        if (root.current) observer?.observe(root.current);
        document.addEventListener('visibilitychange', update);
        update();
        return () => { observer?.disconnect(); document.removeEventListener('visibilitychange', update); };
      }, []);
      const pending = accounts.some(account => account.status === 'signing-in');
      useEffect(() => {
        if (!visible || !pending) return;
        const timer = setInterval(() => { if (!listRequest.current && !busy.current.size) refresh(true); }, 3000);
        return () => clearInterval(timer);
      }, [visible, pending, refresh]);
      const run = async (id, action, body = {}) => {
        if (busy.current.has(id)) return;
        busy.current.add(id);
        revision.current++;
        const controller = new AbortController();
        controllers.current.add(controller);
        setStates(old => ({ ...old, [id]: { busy: true } }));
        let successful = false;
        try {
          const data = await request(`/accounts/${encodeURIComponent(id)}/${action}`, action === 'usage' ? 'GET' : 'POST', controller.signal, t, body);
          if (!mounted.current) return;
          if (action === 'login' || action === 'login-browser') {
            if (!validLoginChallenge(data, action)) throw new Error(t('invalidResponse'));
            setAccounts(old => old.map(account => account.id === id ? { ...account, status: 'signing-in', challenge: data, error: undefined } : account));
          } else if (action === 'usage') {
            if (!data || !Array.isArray(data.rateLimits)) throw new Error(t('invalidResponse'));
            setAccounts(old => old.map(account => account.id === id ? { ...account, usage: data } : account));
          } else {
            if (data.ok !== true) throw new Error(t('invalidResponse'));
            if (action === 'workspace') setAccounts(old => old.map(account => account.id === id ? markWorkspaceSubmitted(account, body.attemptId) : account));
            // Cancel during migration may preserve a working fallback: wait for authoritative status.
            if (action !== 'nickname') shared.invalidate(id);
            await shared.refresh(t, true);
          }
          successful = true;
          setStates(old => ({ ...old, [id]: { notice: action === 'nickname' ? t('nicknameSaved') : action === 'usage' ? t('quotaUpdated') : action === 'cancel' ? t('cancelled') : action === 'logout' ? t('loggedOut') : '' } }));
        } catch (err) {
          if (mounted.current && err.name !== 'AbortError') setStates(old => ({ ...old, [id]: { error: err.message || t('requestError') } }));
        } finally {
          controllers.current.delete(controller);
          busy.current.delete(id);
          revision.current++;
          if (mounted.current) {
            setStates(old => ({ ...old, [id]: { ...old[id], busy: false } }));
            if (action !== 'usage') refresh(true);
          }
        }
        return successful;
      };
      return h('div', { className: 'dca-page', ref: root }, h('style', null, css),
        h('div', { className: 'dca-row' }, h('h2', null, t('title')), h('button', { type: 'button', disabled: loading, onClick: () => refresh() }, t(loading ? 'refreshing' : 'refresh'))),
        h('p', { className: 'dca-secondary' }, t('description')),
        h('p', null, t('selection')),
        h('p', { className: 'dca-secondary' }, t('limitation')),
        h('p', null, t('browserRecommended')),
        h('p', { className: 'dca-secondary' }, t('browserSequential')),
        h('section', { className: 'dca-card', 'aria-labelledby': 'dca-original' }, h('h3', { id: 'dca-original' }, t('original')), h('p', null, t('originalHelp')), h('p', { className: 'dca-secondary' }, `${t('provider')}: `, h('code', null, original)), h(NicknameEditor, { account: originalAccount, t, run, busy: !!states.original?.busy }), states.original?.error && h('p', { className: 'dca-error', role: 'alert' }, states.original.error), states.original?.notice && h('p', { role: 'status' }, states.original.notice)), 
        error && h('p', { className: 'dca-error', role: 'alert' }, error),
        loading && accounts.length === 0 && h('p', { role: 'status' }, t('loading')),
        !loading && accounts.length === 0 && h('p', { role: 'status' }, t('unavailable')),
        ...accounts.map(account => h(Account, { key: account.id, account: { ...account, nickname: metadata.accounts.find(item => item.id === account.id)?.nickname ?? account.nickname }, state: states[account.id] || {}, t, run, confirm: confirm === account.id, setConfirm })));
    }
    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(namespace, { en, ru }), 'codex-accounts: UI locales');
        const t = ctx.locale.bind(namespace);
        const shared = createAccountData();
        ctx.effect(() => () => shared.dispose(), 'codex-accounts: account metadata cache');
        ctx.slots.inject('settings.section', () => ctx.slots.register({ name: 'settings.section', id: 'codex-accounts', order: 16, label: () => t('nav'), inject: () => ({ t, shared }) }, AccountsPage));
        ctx.inject(['slots', 'modelDirectories'], scope => {
          scope.slots.inject('conversation.input.right', () => scope.slots.register({
            name: 'conversation.input.right', id: 'codex-accounts-nickname', order: 15,
            inject: sessionId => ({ sessionId, directory: scope.modelDirectories.directoryFor(sessionId).store, t, shared }),
          }, AccountBadge));
        });
      },
    };
  },
});
