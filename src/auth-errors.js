/** Allowlisted diagnostics only: never send raw OAuth errors, bodies, tokens or codes to UI. */
export function authFailure(error, stage = 'unknown') {
  const stages = new Set(['device-code', 'browser-authorization', 'authorization', 'token-exchange', 'token-refresh', 'credential-save', 'workspace-selection', 'workspace-discovery', 'workspace-exchange', 'quota-verification', 'unknown']);
  const safeStage = stages.has(stage) ? stage : 'unknown';
  let current = error;
  const seen = new Set();
  for (let depth = 0; current && depth < 6 && !seen.has(current); depth++, current = current.cause) {
    seen.add(current);
    const tokenFailures = {
      OAUTH_NATIVE_QUOTA_UNAVAILABLE: 'Вход Codex получен, но OpenAI не вернул поддерживаемые квоты. Прежнее подключение сохранено.',
      OAUTH_WORKSPACE_INVALID_TOKEN: 'Некорректный токен рабочего пространства Codex',
      OAUTH_WORKSPACE_INVALID_ACCOUNTS: 'OpenAI вернул неподдерживаемый список рабочих пространств',
      OAUTH_WORKSPACE_NO_ELIGIBLE_ACCOUNT: 'Нет рабочего пространства, доступного для входа Codex с этой сессией',
      OAUTH_WORKSPACE_WRONG_GRANT: 'Этот grant не подходит для Codex. Требуется новый вход через dsh-codex.',
      OAUTH_WORKSPACE_INCOMPLETE_GRANT: 'OpenAI вернул неполную авторизацию Codex',
      OAUTH_WORKSPACE_MISSING_USER: 'В авторизации Codex нет данных для безопасной проверки пользователя',
      OAUTH_WORKSPACE_IDENTITY_MISMATCH: 'Выбранное рабочее пространство или пользователь не совпали с новым токеном; сохранение остановлено',
      OAUTH_WORKSPACE_INVALID_PREVIOUS: 'Предыдущая авторизация рабочего пространства несовместима; требуется повторный вход',
      OAUTH_WORKSPACE_INVALID_EXPIRY: 'Некорректный срок действия токена рабочего пространства',
      OAUTH_WORKSPACE_INVALID_RESPONSE: 'Некорректный ответ выбора рабочего пространства',
      OAUTH_WORKSPACE_PREVIOUS_UNAVAILABLE: 'Прежнее рабочее пространство больше недоступно. Другой аккаунт автоматически не выбран.',
      OAUTH_WORKSPACE_SELECTION_REQUIRED: 'Требуется выбрать рабочее пространство в настройках аккаунта',
      OAUTH_WORKSPACE_INVALID_SELECTION: 'Выбор рабочего пространства не соответствует предложенному списку',
      OAUTH_CHATGPT_INVALID_CLIENT: 'OpenAI не вернул корректный идентификатор OAuth-клиента',
      OAUTH_CHATGPT_INVALID_RESPONSE: 'Некорректный ответ Sign in with ChatGPT',
      OAUTH_CHATGPT_MISSING_ACCESS: 'OpenAI не вернул access token ChatGPT',
      OAUTH_CHATGPT_MISSING_REFRESH: 'OpenAI не вернул refresh token ChatGPT',
      OAUTH_CHATGPT_MISSING_SCOPE: 'OpenAI не вернул разрешения OAuth',
      OAUTH_CHATGPT_MISSING_DIRECT_SCOPE: 'OpenAI не предоставил разрешение chatgpt.tokens.use.direct',
      OAUTH_CHATGPT_MISSING_ID: 'OpenAI не вернул обязательный ID token при входе ChatGPT',
      OAUTH_CHATGPT_INVALID_EXPIRY: 'Некорректный срок действия токена ChatGPT',
      OAUTH_CHATGPT_INVALID_DEVICE: 'Некорректный идентификатор установки OAuth',
      OAUTH_CHATGPT_INVALID_STORED_GRANT: 'Сохранённая авторизация ChatGPT несовместима; требуется новый вход',
      OAUTH_TOKEN_INVALID_RESPONSE: 'Некорректный формат ответа авторизации',
      OAUTH_TOKEN_MISSING_ACCESS: 'OpenAI не вернул access token',
      OAUTH_TOKEN_INVALID_ACCESS: 'OpenAI вернул некорректный access token',
      OAUTH_TOKEN_MISSING_REFRESH: 'OpenAI не вернул refresh token при входе',
      OAUTH_TOKEN_INVALID_REFRESH: 'OpenAI вернул некорректный refresh token',
      OAUTH_TOKEN_INVALID_ID: 'OpenAI вернул некорректный ID token',
      OAUTH_TOKEN_MISSING_ACCOUNT: 'В ответе OpenAI отсутствует идентификатор аккаунта',
      OAUTH_TOKEN_ACCOUNT_MISMATCH: 'Идентификаторы аккаунтов в токенах не совпали; сохранение остановлено',
      OAUTH_TOKEN_INVALID_EXPIRY: 'OpenAI вернул некорректный срок действия токена',
    };
    if (Object.hasOwn(tokenFailures, current.code)) {
      const hints = {};
      for (const key of ['hasIdToken', 'idHasAccount', 'accessHasAuthNamespace', 'accessHasAccount']) {
        const value = current.hints?.[key] ?? current.identityHints?.[key];
        if (typeof value === 'boolean') hints[key] = value;
      }
      if (current.code === 'OAUTH_WORKSPACE_NO_ELIGIBLE_ACCOUNT') {
        for (const key of ['workspaceCount', 'accessDenied', 'deactivated', 'unsupportedRouting', 'accessFlagAbsent', 'routingOverrideRejected', 'backendOriginRejected', 'fedramp']) {
          const value = current.hints?.[key];
          if (Number.isInteger(value) && value >= 0 && value <= 200) hints[key] = value;
        }
      }
      return { code: current.code, stage: current.phase === 'refresh' ? 'token-refresh' : current.phase === 'exchange' ? 'token-exchange' : safeStage, message: current.code === 'OAUTH_WORKSPACE_NO_ELIGIBLE_ACCOUNT' && hints.unsupportedRouting > 0 && hints.accessDenied === 0 && hints.deactivated === 0 ? 'Рабочее пространство найдено, но его маршрутизация пока не поддерживается плагином. Это не отказ в доступе к аккаунту.' : tokenFailures[current.code], ...(Object.keys(hints).length ? { hints } : {}) };
    }
    if (['OAUTH_CHATGPT_TOKEN_HTTP', 'OAUTH_WORKSPACE_HTTP'].includes(current.code) && Number.isInteger(current.status) && current.status >= 100 && current.status <= 599) return { code: `OAUTH_HTTP_${current.status}`, stage: safeStage, message: `OpenAI отклонил запрос авторизации (HTTP ${current.status}, этап: ${safeStage}).` };
    const message = typeof current.message === 'string' ? current.message : '';
    const quotaStatus = /^Codex quota request failed \(HTTP (\d{3})\)$/.exec(message);
    if (quotaStatus) return { code: `NATIVE_QUOTA_HTTP_${quotaStatus[1]}`, stage: 'quota-verification', message: `OpenAI отклонил чтение квот Codex (HTTP ${quotaStatus[1]}). Прежнее подключение сохранено.` };
    const status = /^OpenAI Codex (device code request|device authorization|token exchange|token refresh) failed \((\d{3})(?::[^)]*)?\)$/.exec(message);
    if (status) {
      const stagesByMessage = { 'device code request': 'device-code', 'device authorization': 'authorization', 'token exchange': 'token-exchange', 'token refresh': 'token-refresh' };
      const actualStage = stagesByMessage[status[1]];
      return { code: `OAUTH_HTTP_${status[2]}`, stage: actualStage, message: `OpenAI отклонил вход (HTTP ${status[2]}, этап: ${actualStage}). Повторите вход; основной аккаунт не изменён.` };
    }
    if (current.code === 'EADDRINUSE' || current.code === 'OAUTH_CALLBACK_PORT_IN_USE') return { code: 'OAUTH_CALLBACK_BUSY', stage: 'browser-authorization', message: 'Порт входа 1455 занят. Завершите или отмените другой браузерный вход, затем повторите. Уже подключённые аккаунты могут работать параллельно.' };
    if (current.code === 'OAUTH_CALLBACK_UNAVAILABLE') return { code: current.code, stage: 'browser-authorization', message: 'Не удалось открыть локальный callback для входа. Проверьте доступность порта 1455.' };
    if (current.code === 'OAUTH_CALLBACK_REJECTED') return { code: current.code, stage: 'browser-authorization', message: 'OpenAI отклонил браузерную авторизацию. Откройте новую ссылку и завершите вход в нужный аккаунт.' };
    if (message === 'already signed in') return { code: 'ALREADY_SIGNED_IN', stage: safeStage, message: 'Этот слот уже подключён. Сначала выйдите из него, если хотите заменить аккаунт.' };
    if (['EACCES', 'EPERM', 'EROFS'].includes(current.code)) return { code: 'CREDENTIAL_STORAGE_DENIED', stage: 'credential-save', message: 'DSH не смог сохранить авторизацию: нет доступа к хранилищу учётных данных.' };
    if (['ENOTFOUND', 'ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED', 'UND_ERR_CONNECT_TIMEOUT'].includes(current.code) || message === 'fetch failed') return { code: 'OAUTH_NETWORK', stage: safeStage, message: `Ошибка сети при входе (${safeStage}). Проверьте прокси/доступ к auth.openai.com и повторите вход.` };
    if (/^OpenAI Codex token refresh (missing (access_token|refresh_token|id_token)|returned (invalid JSON|invalid fields|invalid expiry|inconsistent account identity))$/.test(message)) return { code: 'OAUTH_INVALID_REFRESH', stage: 'token-refresh', message: 'OpenAI вернул неполную или несовместимую авторизацию при обновлении токена. Повторите вход.' };
    if (/^(Invalid|Incomplete|Unsupported).*Codex (OAuth credential|credential)/.test(message)) return { code: 'OAUTH_INVALID_CREDENTIAL', stage: 'credential-save', message: 'Авторизация получена, но её формат не прошёл проверку перед сохранением.' };
  }
  return { code: 'OAUTH_FAILED', stage: safeStage, message: `Не удалось завершить вход (${safeStage}). Авторизация основного аккаунта не изменена.` };
}
export function loginStage(url, init) {
  const value = String(url);
  if (value === 'https://chatgpt.com/backend-api/wham/accounts/check') return 'workspace-discovery';
  if (value === 'https://chatgpt.com/backend-api/accounts/switch-workspace-token') return 'workspace-exchange';
  if (value === 'https://auth.openai.com/api/accounts/deviceauth/usercode') return 'device-code';
  if (value === 'https://auth.openai.com/api/accounts/deviceauth/token') return 'authorization';
  if (value === 'https://auth.openai.com/oauth/token' || value === 'https://auth.openai.com/api/accounts/oauth/token') {
    const grant = init?.body instanceof URLSearchParams ? init.body.get('grant_type') : undefined;
    return grant === 'refresh_token' ? 'token-refresh' : 'token-exchange';
  }
  return undefined;
}
