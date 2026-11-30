// src/index.js
import { AsyncLocalStorage } from "node:async_hooks";
import z from "@deepseek-ai/schemastery";
import { credentialKey } from "@deepseek-ai/dsh-credentials";
import { defineTool } from "@deepseek-ai/dsh-tools";

// src/oauth-login.ts
import { createModels } from "@earendil-works/pi-ai";

// vendor/dsh-codex/oauth-provider.ts
import { openaiCodexProvider as piOpenaiCodexProvider } from "@earendil-works/pi-ai/providers/openai-codex";

// vendor/dsh-codex/token-response.ts
function record(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function jwtClaims(token, fail2) {
  try {
    const parts = token.split(".");
    if (parts.length !== 3 || !parts[1]) return fail2("invalid token claims");
    const value = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    if (record(value)) return value;
  } catch {
  }
  return fail2("invalid token claims");
}
function account(claims2) {
  const auth2 = claims2["https://api.openai.com/auth"];
  return record(auth2) ? auth2.chatgpt_account_id : void 0;
}
function parseTokenResponse(raw, options = {}) {
  const previous = options.previous;
  const phase = previous === void 0 ? "exchange" : "refresh";
  const codes = {
    "invalid fields": "OAUTH_TOKEN_INVALID_RESPONSE",
    "missing access_token": "OAUTH_TOKEN_MISSING_ACCESS",
    "invalid access_token": "OAUTH_TOKEN_INVALID_ACCESS",
    "missing refresh_token": "OAUTH_TOKEN_MISSING_REFRESH",
    "invalid refresh_token": "OAUTH_TOKEN_INVALID_REFRESH",
    "missing id_token": "OAUTH_TOKEN_INVALID_ID",
    "invalid id_token": "OAUTH_TOKEN_INVALID_ID",
    "invalid stored id_token": "OAUTH_TOKEN_INVALID_ID",
    "missing stored id_token": "OAUTH_TOKEN_INVALID_ID",
    "missing account identity": "OAUTH_TOKEN_MISSING_ACCOUNT",
    "inconsistent account identity": "OAUTH_TOKEN_ACCOUNT_MISMATCH",
    "invalid expiry": "OAUTH_TOKEN_INVALID_EXPIRY"
  };
  const fail2 = (detail, hints) => {
    throw Object.assign(new Error(`OpenAI Codex token ${phase} returned ${detail}`), {
      code: codes[detail] ?? "OAUTH_TOKEN_INVALID_RESPONSE",
      phase,
      ...hints === void 0 ? {} : { hints }
    });
  };
  if (!record(raw)) return fail2("invalid fields");
  const nonempty2 = (value, field) => {
    if (value === void 0) return fail2(`missing ${field}`);
    if (typeof value !== "string" || value.length === 0) return fail2(`invalid ${field}`);
    return value;
  };
  const access = nonempty2(raw.access_token, "access_token");
  const refresh = nonempty2(raw.refresh_token === void 0 ? previous?.refresh : raw.refresh_token, "refresh_token");
  const now = options.now ?? Date.now();
  if (typeof raw.expires_in !== "number" || !Number.isFinite(raw.expires_in) || raw.expires_in <= 0 || !Number.isFinite(now)) return fail2("invalid expiry");
  const expires = now + raw.expires_in * 1e3;
  if (!Number.isFinite(expires) || expires <= now || expires > Number.MAX_SAFE_INTEGER) return fail2("invalid expiry");
  const accessClaims = jwtClaims(access, () => fail2("invalid access_token"));
  const accountId = account(accessClaims);
  if (typeof accountId !== "string" || !accountId) {
    const hasIdToken = typeof raw.id_token === "string" && raw.id_token.length > 0;
    let idHasAccount = false;
    if (hasIdToken) {
      try {
        const idAccount = account(jwtClaims(raw.id_token, () => {
          throw new Error("invalid ID token");
        }));
        idHasAccount = typeof idAccount === "string" && idAccount.length > 0;
      } catch {
      }
    }
    return fail2("missing account identity", {
      hasIdToken,
      idHasAccount,
      accessHasAuthNamespace: Object.hasOwn(accessClaims, "https://api.openai.com/auth"),
      accessHasAccount: false
    });
  }
  if (previous !== void 0) {
    const priorTokenAccount = account(jwtClaims(previous.access, () => fail2("invalid access_token")));
    const oldAccount = previous.accountId ?? priorTokenAccount;
    if (typeof oldAccount !== "string" || !oldAccount || oldAccount !== accountId || priorTokenAccount !== accountId) return fail2("inconsistent account identity");
  }
  const checkedIdAccount = (claims2) => {
    const auth2 = claims2["https://api.openai.com/auth"];
    if (auth2 !== void 0 && !record(auth2)) return fail2("invalid id_token");
    return account(claims2);
  };
  let idToken;
  let email;
  if (raw.id_token !== void 0) {
    idToken = nonempty2(raw.id_token, "id_token");
    const claims2 = jwtClaims(idToken, () => fail2("invalid id_token"));
    const idAccount = checkedIdAccount(claims2);
    if (idAccount !== void 0 && idAccount !== accountId) return fail2("inconsistent account identity");
    if (typeof claims2.email === "string" && claims2.email) email = claims2.email;
  } else if (previous !== void 0) {
    if (previous.idToken !== void 0) {
      idToken = nonempty2(previous.idToken, "stored id_token");
      const idClaims = jwtClaims(idToken, () => fail2("invalid id_token"));
      const idAccount = checkedIdAccount(idClaims);
      if (idAccount !== void 0 && idAccount !== accountId) {
        const user2 = (value) => {
          const auth2 = value["https://api.openai.com/auth"];
          return record(auth2) ? auth2.chatgpt_user_id ?? auth2.user_id : void 0;
        };
        const oldIdUser = user2(idClaims);
        const oldAccessUser = user2(jwtClaims(previous.access, () => fail2("invalid access_token")));
        const newAccessUser = user2(accessClaims);
        if (typeof idAccount !== "string" || !idAccount || typeof oldIdUser !== "string" || !oldIdUser || oldIdUser !== oldAccessUser || oldIdUser !== newAccessUser) return fail2("inconsistent account identity");
      }
    }
    if (typeof previous.email === "string" && previous.email) email = previous.email;
  }
  return {
    type: "oauth",
    access,
    refresh,
    expires,
    accountId,
    ...idToken === void 0 ? {} : { idToken },
    ...email === void 0 ? {} : { email }
  };
}

// vendor/dsh-codex/oauth-device-code.ts
var CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann";
var AUTH_BASE = "https://auth.openai.com";
var DEVICE_CODE_TIMEOUT_MS = 15 * 60 * 1e3;
var DEVICE_REDIRECT_URI = `${AUTH_BASE}/deviceauth/callback`;
function object(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new Error("OpenAI Codex authorization returned invalid JSON");
  return value;
}
function required(value, name2) {
  if (typeof value !== "string" || value.length === 0)
    throw new Error(`OpenAI Codex authorization returned invalid ${name2}`);
  return value;
}
async function postJson(url, body, signal, requestFetch) {
  return requestFetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal
  });
}
function wait(ms, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener("abort", abort, { once: true });
  });
}
async function loginOpenAICodexDeviceCode(interaction, requestFetch, finalize = parseTokenResponse) {
  const signal = interaction.signal;
  const codeResponse = await postJson(
    `${AUTH_BASE}/api/accounts/deviceauth/usercode`,
    { client_id: CLIENT_ID },
    signal,
    requestFetch
  );
  if (!codeResponse.ok)
    throw new Error(`OpenAI Codex device code request failed (${codeResponse.status})`);
  const code = object(await codeResponse.json());
  const deviceAuthId = required(code.device_auth_id, "device_auth_id");
  const userCode = required(code.user_code, "user_code");
  const rawInterval = typeof code.interval === "string" ? Number(code.interval.trim()) : code.interval;
  if (typeof rawInterval !== "number" || !Number.isFinite(rawInterval) || rawInterval < 0)
    throw new Error("OpenAI Codex authorization returned invalid interval");
  interaction.notify({
    type: "device_code",
    userCode,
    verificationUri: `${AUTH_BASE}/codex/device`,
    intervalSeconds: rawInterval,
    expiresInSeconds: DEVICE_CODE_TIMEOUT_MS / 1e3
  });
  let intervalMs = Math.max(1e3, rawInterval * 1e3);
  const deadline = Date.now() + DEVICE_CODE_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await wait(Math.min(intervalMs, Math.max(0, deadline - Date.now())), signal);
    signal.throwIfAborted();
    const pollResponse = await postJson(
      `${AUTH_BASE}/api/accounts/deviceauth/token`,
      { device_auth_id: deviceAuthId, user_code: userCode },
      signal,
      requestFetch
    );
    if (pollResponse.ok) {
      const result = object(await pollResponse.json());
      const exchangeResponse = await requestFetch(`${AUTH_BASE}/oauth/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          client_id: CLIENT_ID,
          code: required(result.authorization_code, "authorization_code"),
          code_verifier: required(result.code_verifier, "code_verifier"),
          redirect_uri: DEVICE_REDIRECT_URI
        }),
        signal
      });
      if (!exchangeResponse.ok)
        throw new Error(`OpenAI Codex token exchange failed (${exchangeResponse.status})`);
      let token;
      try {
        token = await exchangeResponse.json();
      } catch {
        throw new Error("OpenAI Codex token exchange returned invalid JSON");
      }
      signal.throwIfAborted();
      return finalize(token);
    }
    let errorCode;
    try {
      const body = object(await pollResponse.json());
      const error = body.error;
      errorCode = typeof error === "string" ? error : error !== null && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : void 0;
    } catch {
    }
    if (errorCode === "slow_down") {
      intervalMs += 5e3;
      continue;
    }
    if (errorCode === "deviceauth_authorization_pending" || errorCode === void 0 && (pollResponse.status === 403 || pollResponse.status === 404))
      continue;
    throw new Error(`OpenAI Codex device authorization failed (${pollResponse.status}${errorCode ? `: ${errorCode}` : ""})`);
  }
  throw new Error("OpenAI Codex device code expired");
}

// vendor/dsh-codex/oauth-browser.ts
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
var CLIENT_ID2 = "app_EMoamEEZ73f0CkXaXp7hrann";
var AUTH_BASE2 = "https://auth.openai.com";
var REDIRECT_URI = "http://localhost:1455/auth/callback";
function listenerError(error) {
  const occupied = typeof error === "object" && error !== null && "code" in error && error.code === "EADDRINUSE";
  return Object.assign(new Error(occupied ? "OpenAI Codex browser callback port 1455 is already in use. Finish the other sign-in and retry." : "OpenAI Codex browser callback could not start."), {
    code: occupied ? "OAUTH_CALLBACK_PORT_IN_USE" : "OAUTH_CALLBACK_UNAVAILABLE"
  });
}
async function loginOpenAICodexBrowser(interaction, requestFetch, finalize = parseTokenResponse) {
  const signal = interaction.signal;
  signal.throwIfAborted();
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const state = randomBytes(16).toString("hex");
  const url = new URL(`${AUTH_BASE2}/oauth/authorize`);
  for (const [key, value] of Object.entries({
    response_type: "code",
    client_id: CLIENT_ID2,
    redirect_uri: REDIRECT_URI,
    scope: "openid profile email offline_access",
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
    id_token_add_organizations: "true",
    codex_cli_simplified_flow: "true",
    originator: "pi"
  })) url.searchParams.set(key, value);
  let resolveCallback;
  let rejectCallback;
  let accepted = false;
  const callback = new Promise((resolve, reject) => {
    resolveCallback = resolve;
    rejectCallback = reject;
  });
  void callback.catch(() => {
  });
  const server = createServer((req, res) => {
    const reply = (status, message) => {
      res.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "connection": "close", "x-content-type-options": "nosniff" });
      res.end(message);
    };
    let received;
    try {
      received = new URL(req.url ?? "/", REDIRECT_URI);
    } catch {
      reply(400, "Invalid authorization callback.");
      return;
    }
    const states = received.searchParams.getAll("state");
    const codes = received.searchParams.getAll("code");
    if (req.method !== "GET" || req.socket.remoteAddress !== "127.0.0.1" || !["localhost:1455", "127.0.0.1:1455"].includes(req.headers.host ?? "") || received.origin !== "http://localhost:1455" || received.pathname !== "/auth/callback" || states.length !== 1 || states[0] !== state || accepted) {
      reply(400, "Invalid authorization callback.");
      return;
    }
    if (received.searchParams.has("error")) {
      accepted = true;
      reply(400, "OpenAI authorization was not completed. Return to DSH to retry.");
      rejectCallback(Object.assign(new Error("OpenAI Codex browser authorization was rejected."), { code: "OAUTH_CALLBACK_REJECTED" }));
      return;
    }
    if (codes.length !== 1 || !codes[0]) {
      reply(400, "Invalid authorization callback.");
      return;
    }
    accepted = true;
    reply(200, "Authorization received. Return to DSH to check the sign-in result.");
    resolveCallback(codes[0]);
  });
  const onAbort = () => rejectCallback(signal.reason);
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    await new Promise((resolve, reject) => {
      const onError = (error) => reject(listenerError(error));
      server.once("error", onError);
      server.listen(1455, "127.0.0.1", () => {
        server.off("error", onError);
        resolve();
      });
    });
    server.on("error", (error) => rejectCallback(listenerError(error)));
    signal.throwIfAborted();
    interaction.notify({ type: "auth_url", url: url.href });
    const code = await callback;
    signal.throwIfAborted();
    const response = await requestFetch(`${AUTH_BASE2}/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", client_id: CLIENT_ID2, code, code_verifier: verifier, redirect_uri: REDIRECT_URI }),
      redirect: "error",
      signal
    });
    if (!response.ok) throw new Error(`OpenAI Codex token exchange failed (${response.status})`);
    let raw;
    try {
      raw = await response.json();
    } catch {
      throw new Error("OpenAI Codex token exchange returned invalid JSON");
    }
    signal.throwIfAborted();
    return finalize(raw);
  } finally {
    signal.removeEventListener("abort", onAbort);
    if (server.listening) {
      const closed = new Promise((resolve) => {
        server.close(() => resolve());
      });
      server.closeAllConnections();
      await closed;
    }
  }
}

// src/codex-workspace.ts
var CODEX_ACCOUNTS_URL = "https://chatgpt.com/backend-api/wham/accounts/check";
var CODEX_WORKSPACE_TOKEN_URL = "https://chatgpt.com/backend-api/accounts/switch-workspace-token";
var AUTH_CLAIM = "https://api.openai.com/auth";
var DIRECT_SCOPE = "chatgpt.tokens.use.direct";
function record2(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function failure(code, hints) {
  throw Object.assign(new Error("Native Codex workspace authorization could not be completed."), { code: `OAUTH_WORKSPACE_${code}`, phase: "workspace", ...hints === void 0 ? {} : { hints } });
}
function nonempty(value) {
  return typeof value === "string" && value.trim().length > 0;
}
function identifier(value) {
  return nonempty(value) && value.length <= 256 && !/[\u0000-\u0020\u007f]/.test(value);
}
function claims(token) {
  if (!nonempty(token)) return failure("INVALID_TOKEN");
  try {
    const parts = token.split(".");
    if (parts.length !== 3 || parts.some((part) => !/^[A-Za-z0-9_-]+$/.test(part))) return failure("INVALID_TOKEN");
    const decoded = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    if (record2(decoded) && record2(decoded[AUTH_CLAIM])) return decoded;
  } catch {
  }
  return failure("INVALID_TOKEN");
}
function auth(claim) {
  return claim[AUTH_CLAIM];
}
function user(claim) {
  const data = auth(claim), value = data.chatgpt_user_id ?? data.user_id;
  return identifier(value) ? value : void 0;
}
function label(value, fallback) {
  return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "").trim().slice(0, 120) || fallback : fallback;
}
function isProductionBackend(value) {
  if (value === void 0 || value === null || value === "NO_CONSTRAINT") return true;
  if (typeof value !== "string" || /[\u0000-\u0020\u007f\\?#@]/.test(value) || !/^https:\/\/chatgpt\.com(?::443)?(?:\/|$)/i.test(value)) return false;
  try {
    const url = new URL(value);
    const slash = value.indexOf("/", "https://".length);
    const rawPath = slash === -1 ? "/" : value.slice(slash);
    return url.origin === "https://chatgpt.com" && !url.username && !url.password && !url.search && !url.hash && rawPath === url.pathname && ["/", "/backend-api", "/backend-api/"].includes(url.pathname);
  } catch {
    return false;
  }
}
function parseCodexWorkspaces(raw) {
  if (!record2(raw)) return failure("INVALID_ACCOUNTS");
  let entries;
  if (Array.isArray(raw.accounts)) {
    if (raw.accounts.length > 200 || raw.accounts.some((entry) => !record2(entry))) return failure("INVALID_ACCOUNTS");
    entries = raw.accounts;
  } else if (record2(raw.accounts)) {
    const ordering = raw.account_ordering;
    if (!Array.isArray(ordering) || ordering.length > 200 || ordering.some((id) => !identifier(id)) || new Set(ordering).size !== ordering.length) return failure("INVALID_ACCOUNTS");
    entries = [];
    for (const key of ordering) {
      if (!Object.hasOwn(raw.accounts, key)) return failure("INVALID_ACCOUNTS");
      const entry = raw.accounts[key];
      if (!record2(entry) || !record2(entry.account)) return failure("INVALID_ACCOUNTS");
      entries.push({
        id: entry.account.account_id,
        can_access_with_session: entry.can_access_with_session,
        is_deactivated: entry.account.is_deactivated,
        is_fedramp_compliant_workspace: entry.account.is_fedramp_compliant_workspace,
        name: entry.account.name,
        plan_type: entry.account.plan_type
      });
    }
  } else return failure("INVALID_ACCOUNTS");
  const seen = /* @__PURE__ */ new Set(), available = [];
  const hints = { workspaceCount: entries.length, accessDenied: 0, deactivated: 0, unsupportedRouting: 0, accessFlagAbsent: 0, routingOverrideRejected: 0, backendOriginRejected: 0, fedramp: 0 };
  for (const entry of entries) {
    if (!identifier(entry.id) || seen.has(entry.id)) return failure("INVALID_ACCOUNTS");
    seen.add(entry.id);
    const access = entry.can_access_with_session;
    if (access !== void 0 && access !== null && typeof access !== "boolean") return failure("INVALID_ACCOUNTS");
    for (const key of ["is_deactivated", "is_fedramp_compliant_workspace"]) {
      if (entry[key] !== void 0 && typeof entry[key] !== "boolean") return failure("INVALID_ACCOUNTS");
    }
    if (access === void 0 || access === null) hints.accessFlagAbsent++;
    if (access === false) hints.accessDenied++;
    if (entry.is_deactivated === true) hints.deactivated++;
    const override = entry.account_routing_override;
    const overrideRejected = override !== void 0 && override !== null && override !== "NO_CONSTRAINT";
    const originRejected = !isProductionBackend(entry.workspace_backend_origin);
    const fedramp = entry.is_fedramp_compliant_workspace === true;
    if (overrideRejected) hints.routingOverrideRejected++;
    if (originRejected) hints.backendOriginRejected++;
    if (fedramp) hints.fedramp++;
    const routed = overrideRejected || originRejected || fedramp;
    if (routed) hints.unsupportedRouting++;
    if (access === false || entry.is_deactivated === true || routed) continue;
    const name2 = label(entry.name, "ChatGPT workspace"), plan = label(entry.plan_type, "");
    available.push({ id: entry.id, label: `${name2}${plan ? ` (${plan})` : ""} \xB7 ${entry.id}` });
  }
  if (!available.length) return failure("NO_ELIGIBLE_ACCOUNT", hints);
  return available;
}
function provisional(raw, previous) {
  if (!record2(raw)) return failure("INVALID_TOKEN");
  if (typeof raw.scope === "string" && raw.scope.split(/\s+/).includes(DIRECT_SCOPE) || raw.clientId !== void 0 || raw.scopes !== void 0 || previous?.clientId !== void 0 || previous?.scopes !== void 0) return failure("WRONG_GRANT");
  const access = raw.access_token, refresh = raw.refresh_token === void 0 ? previous?.refresh : raw.refresh_token;
  const idToken = raw.id_token === void 0 ? previous?.idToken : raw.id_token;
  if (!nonempty(access) || !nonempty(refresh) || !nonempty(idToken)) return failure("INCOMPLETE_GRANT");
  const accessClaims = claims(access), idClaims = claims(idToken), userId = user(idClaims);
  if (!userId) return failure("MISSING_USER");
  const accessUser = user(accessClaims);
  if (accessUser !== void 0 && accessUser !== userId) return failure("IDENTITY_MISMATCH");
  const account2 = auth(accessClaims).chatgpt_account_id;
  if (account2 !== void 0 && account2 !== null && account2 !== "") return failure("INVALID_TOKEN");
  if (previous !== void 0) {
    if (!identifier(previous.accountId)) return failure("INVALID_PREVIOUS");
    const oldAccess = claims(previous.access), oldId = claims(previous.idToken);
    if (auth(oldAccess).chatgpt_account_id !== previous.accountId || user(oldId) !== userId || user(oldAccess) !== void 0 && user(oldAccess) !== userId) return failure("IDENTITY_MISMATCH");
  }
  const expiresIn = raw.expires_in, now = Date.now();
  if (typeof expiresIn !== "number" || !Number.isFinite(expiresIn) || expiresIn <= 0) return failure("INVALID_EXPIRY");
  let expires = now + expiresIn * 1e3;
  if (!Number.isFinite(expires) || expires <= now || expires > Number.MAX_SAFE_INTEGER) return failure("INVALID_EXPIRY");
  if (accessClaims.exp !== void 0) {
    if (typeof accessClaims.exp !== "number" || !Number.isFinite(accessClaims.exp) || accessClaims.exp * 1e3 <= now || accessClaims.exp * 1e3 > Number.MAX_SAFE_INTEGER) return failure("INVALID_EXPIRY");
    expires = Math.min(expires, accessClaims.exp * 1e3);
  }
  return { access, refresh, idToken, userId, idClaims, expires };
}
async function jsonResponse(response) {
  if (!response.ok) throw Object.assign(new Error("Native Codex workspace request was rejected."), { code: "OAUTH_WORKSPACE_HTTP", status: response.status, phase: "workspace" });
  try {
    return await response.json();
  } catch {
    return failure("INVALID_RESPONSE");
  }
}
async function normalizeCodexTokenResponse(raw, options) {
  const { signal, requestFetch, previous, interaction } = options;
  signal.throwIfAborted();
  if (record2(raw) && (typeof raw.scope === "string" && raw.scope.split(/\s+/).includes(DIRECT_SCOPE) || raw.clientId !== void 0 || raw.scopes !== void 0) || previous?.clientId !== void 0 || previous?.scopes !== void 0) return failure("WRONG_GRANT");
  try {
    return parseTokenResponse(raw, { previous });
  } catch (error) {
    if (!record2(error) || error.code !== "OAUTH_TOKEN_MISSING_ACCOUNT") throw error;
  }
  const pending = provisional(raw, previous);
  const requestSignal2 = () => AbortSignal.any([signal, AbortSignal.timeout(15e3)]);
  const accounts = parseCodexWorkspaces(await jsonResponse(await requestFetch(CODEX_ACCOUNTS_URL, {
    method: "GET",
    redirect: "error",
    headers: { authorization: `Bearer ${pending.access}`, accept: "application/json", "cache-control": "no-store", "user-agent": "dsh-openai-codex" },
    signal: requestSignal2()
  })));
  signal.throwIfAborted();
  let selected;
  if (previous !== void 0) {
    if (!accounts.some((account2) => account2.id === previous.accountId)) return failure("PREVIOUS_UNAVAILABLE");
    selected = previous.accountId;
  } else {
    if (!interaction) return failure("SELECTION_REQUIRED");
    const answer = await interaction.prompt({ type: "select", message: "Select ChatGPT workspace", options: accounts.map((account2) => ({ id: `workspace:${account2.id}`, label: account2.label })) });
    signal.throwIfAborted();
    const chosen = accounts.find((account2) => `workspace:${account2.id}` === answer);
    if (!chosen) return failure("INVALID_SELECTION");
    selected = chosen.id;
  }
  signal.throwIfAborted();
  const exchanged = await jsonResponse(await requestFetch(CODEX_WORKSPACE_TOKEN_URL, {
    method: "POST",
    redirect: "error",
    headers: { authorization: `Bearer ${pending.access}`, "content-type": "application/json", accept: "application/json", "user-agent": "dsh-openai-codex" },
    body: JSON.stringify({ workspace_id: selected }),
    signal: requestSignal2()
  }));
  signal.throwIfAborted();
  if (!record2(exchanged) || !nonempty(exchanged.access_token)) return failure("INVALID_RESPONSE");
  const accessClaims = claims(exchanged.access_token);
  if (auth(accessClaims).chatgpt_account_id !== selected || user(accessClaims) !== pending.userId) return failure("IDENTITY_MISMATCH");
  let expires = pending.expires;
  if (accessClaims.exp !== void 0) {
    if (typeof accessClaims.exp !== "number" || !Number.isFinite(accessClaims.exp) || accessClaims.exp <= 0 || accessClaims.exp * 1e3 > Number.MAX_SAFE_INTEGER) return failure("INVALID_EXPIRY");
    expires = Math.min(expires, accessClaims.exp * 1e3);
  }
  if (expires <= Date.now()) return failure("INVALID_EXPIRY");
  const email = pending.idClaims.email;
  return { type: "oauth", access: exchanged.access_token, refresh: pending.refresh, expires, accountId: selected, idToken: pending.idToken, ...nonempty(email) ? { email } : {} };
}

// vendor/dsh-codex/oauth-provider.ts
var TOKEN_URL = "https://auth.openai.com/oauth/token";
var CLIENT_ID3 = "app_EMoamEEZ73f0CkXaXp7hrann";
async function refreshOpenAICodexCredential(credential, signal, requestFetch = globalThis.fetch) {
  signal.throwIfAborted();
  if (credential.clientId !== void 0 || credential.scopes !== void 0) throw Object.assign(new Error("A modern direct grant cannot be used for native Codex OAuth."), { code: "OAUTH_WORKSPACE_WRONG_GRANT", phase: "workspace" });
  const response = await requestFetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: credential.refresh, client_id: CLIENT_ID3 }),
    redirect: "error",
    signal
  });
  if (!response.ok) throw new Error(`OpenAI Codex token refresh failed (${response.status})`);
  let raw;
  try {
    raw = await response.json();
  } catch {
    throw new Error("OpenAI Codex token refresh returned invalid JSON");
  }
  signal.throwIfAborted();
  return normalizeCodexTokenResponse(raw, { previous: credential, signal, requestFetch });
}
function openaiCodexProvider(requestFetch) {
  const provider = piOpenaiCodexProvider();
  const oauth = provider.auth.oauth;
  return {
    ...provider,
    auth: {
      ...provider.auth,
      oauth: {
        ...oauth,
        refresh: (credential, signal) => refreshOpenAICodexCredential(credential, signal, requestFetch),
        async login(interaction) {
          const transport = requestFetch ?? globalThis.fetch;
          const method = await interaction.prompt({
            type: "select",
            message: "Select OpenAI Codex login method:",
            options: [
              { id: "browser", label: "Browser login" },
              { id: "device_code", label: "Device code login" }
            ]
          });
          const finalize = (raw) => normalizeCodexTokenResponse(raw, { interaction, signal: interaction.signal, requestFetch: transport });
          if (method === "device_code") return loginOpenAICodexDeviceCode(interaction, transport, finalize);
          if (method === "browser") return loginOpenAICodexBrowser(interaction, transport, finalize);
          throw new Error("Unknown OpenAI Codex login method");
        }
      }
    }
  };
}

// src/oauth-login.ts
async function loginAccount(interaction, store, requestFetch) {
  const models = createModels({ credentials: store });
  models.setProvider(openaiCodexProvider(requestFetch));
  await models.login("openai-codex", "oauth", interaction);
}

// src/account-usage.ts
import { createModels as createModels2 } from "@earendil-works/pi-ai";
import { parseOpenAICodexUsage, OPENAI_CODEX_USAGE_URL } from "dsh-codex";
async function accountUsage(store, requestFetch) {
  const models = createModels2({ credentials: store });
  models.setProvider(openaiCodexProvider(requestFetch));
  const auth2 = await models.getAuth("openai-codex");
  const credential = await store.read("openai-codex");
  const access = auth2?.auth.apiKey;
  const accountId = credential?.type === "oauth" ? credential.accountId : void 0;
  if (!access || typeof accountId !== "string" || !accountId) throw new Error("Account is signed out");
  const response = await requestFetch(OPENAI_CODEX_USAGE_URL, {
    method: "GET",
    redirect: "error",
    headers: { authorization: `Bearer ${access}`, "chatgpt-account-id": accountId, accept: "application/json", "cache-control": "no-store", "user-agent": "dsh-codex-accounts" },
    signal: AbortSignal.timeout(15e3)
  });
  if (!response.ok) throw new Error(`Codex quota request failed (HTTP ${response.status})`);
  let value;
  try {
    value = await response.json();
  } catch {
    throw new Error("Invalid quota response");
  }
  return parseOpenAICodexUsage(value);
}

// src/credential-store.js
import { randomUUID } from "node:crypto";
var INNER_PROVIDER = "openai-codex";
function validateCredential(value) {
  if (!value || value.type !== "oauth" || !Number.isFinite(value.expires) || value.expires <= 0)
    throw new Error("Invalid Codex OAuth credential");
  for (const name2 of ["access", "refresh", "accountId"]) {
    if (typeof value[name2] !== "string" || !value[name2]) throw new Error("Incomplete Codex OAuth credential");
  }
  for (const name2 of ["email", "idToken"]) {
    if (value[name2] !== void 0 && (typeof value[name2] !== "string" || !value[name2])) throw new Error("Invalid optional Codex credential field");
  }
  const allowed = /* @__PURE__ */ new Set(["type", "access", "refresh", "expires", "accountId", "idToken", "email"]);
  if (Object.keys(value).some((key) => !allowed.has(key))) throw new Error("Unsupported Codex credential fields");
  return structuredClone(value);
}
function validateChatGPTCredential(value) {
  if (!value || value.type !== "oauth" || !Number.isFinite(value.expires) || value.expires <= 0 || value.expires > Number.MAX_SAFE_INTEGER) throw new Error("Invalid ChatGPT OAuth credential");
  for (const key of ["access", "refresh", "clientId"]) if (typeof value[key] !== "string" || !value[key].trim()) throw new Error("Incomplete ChatGPT OAuth credential");
  if (!Array.isArray(value.scopes) || !value.scopes.includes("chatgpt.tokens.use.direct") || value.scopes.some((scope) => typeof scope !== "string" || !scope || /\s/.test(scope))) throw new Error("Invalid ChatGPT OAuth scope");
  const allowed = /* @__PURE__ */ new Set(["type", "access", "refresh", "expires", "clientId", "scopes"]);
  if (Object.keys(value).some((key) => !allowed.has(key))) throw new Error("Unsupported ChatGPT credential fields");
  return structuredClone(value);
}
var AccountCredentialStore = class {
  constructor(credentials, key, { provider = INNER_PROVIDER, validate = validateCredential, version = 1 } = {}) {
    this.credentials = credentials;
    this.key = key;
    this.provider = provider;
    this.validate = validate;
    this.version = version;
  }
  decode(record5) {
    if (record5 === void 0) return void 0;
    if (record5.kind !== "grant" || record5.payload?.version !== this.version || record5.payload.owner !== void 0 && (typeof record5.payload.owner !== "string" || !record5.payload.owner || record5.payload.owner.length > 128)) throw new Error("Invalid account credential record");
    if (record5.payload.empty === true && record5.payload.credential === void 0) return void 0;
    return this.validate(record5.payload.credential);
  }
  async read(provider) {
    return provider === this.provider ? this.decode(await this.credentials.readRecord(this.key)) : void 0;
  }
  async list() {
    return await this.read(this.provider) ? [{ providerId: this.provider, type: "oauth" }] : [];
  }
  /** Private stable grant identity, not an access/refresh token or public account field. */
  async readGrantVersion(provider) {
    this.assertProvider(provider);
    const record5 = await this.credentials.readRecord(this.key);
    const current = this.decode(record5);
    return current ? record5.payload.owner ?? (this.provider === "openai" ? `client:${current.clientId}` : void 0) : void 0;
  }
  async modify(provider, fn, options = {}) {
    this.assertProvider(provider);
    if (options.owner !== void 0 && (typeof options.owner !== "string" || !options.owner || options.owner.length > 128)) throw new Error("Invalid grant owner");
    let result;
    await this.credentials.modifyRecord(this.key, async (record5) => {
      const current = this.decode(record5);
      if (options.owner !== void 0 && current !== void 0 && record5.payload.owner !== options.owner) throw new Error("Account changed during sign-in");
      const candidate = await fn(current);
      result = candidate === void 0 ? current : this.validate(candidate);
      const owner = options.owner ?? (current === void 0 ? randomUUID() : record5.payload.owner);
      return candidate === void 0 ? void 0 : { kind: "grant", payload: { version: this.version, credential: result, ...owner === void 0 ? {} : { owner } } };
    });
    return result === void 0 ? void 0 : structuredClone(result);
  }
  /** Atomic compare-and-clear: cannot erase another login or a preexisting grant. */
  async clearOwned(provider, owner) {
    this.assertProvider(provider);
    if (typeof owner !== "string" || !owner) throw new Error("Invalid grant owner");
    let cleared = false;
    await this.credentials.modifyRecord(this.key, (record5) => {
      if (record5?.kind !== "grant" || record5.payload?.version !== this.version || record5.payload.owner !== owner || !this.decode(record5)) return void 0;
      cleared = true;
      return { kind: "grant", payload: { version: this.version, empty: true, owner } };
    });
    return cleared;
  }
  async delete(provider) {
    this.assertProvider(provider);
    await this.credentials.deleteRecord(this.key);
  }
  assertProvider(provider) {
    if (provider !== this.provider) throw new Error("Credential provider mismatch");
  }
};

// src/account-migration.js
async function stageNativeLogin(interaction, target, login, readUsage, requestFetch) {
  let credential;
  let pending = Promise.resolve();
  const staging = {
    async read(provider) {
      return provider === "openai-codex" && credential ? structuredClone(credential) : void 0;
    },
    async list() {
      return credential ? [{ providerId: "openai-codex", type: "oauth" }] : [];
    },
    async modify(provider, change) {
      if (provider !== "openai-codex") throw new Error("Credential provider mismatch");
      let result;
      pending = pending.catch(() => {
      }).then(async () => {
        interaction.signal.throwIfAborted();
        const candidate = await change(credential ? structuredClone(credential) : void 0);
        if (candidate !== void 0) credential = validateCredential(candidate);
        result = credential ? structuredClone(credential) : void 0;
      });
      await pending;
      return result;
    },
    async delete() {
      throw new Error("Staged login cannot delete credentials");
    }
  };
  try {
    await login(interaction, staging, requestFetch);
    interaction.signal.throwIfAborted();
    if (!credential) throw new Error("Missing staged native grant");
    interaction.notify({ type: "account-login-stage", stage: "quota-verification" });
    const usage = await readUsage(staging, requestFetch);
    const hasQuota = usage?.rateLimits?.some((limit) => Array.isArray(limit.windows) && limit.windows.length > 0) || usage?.credits !== void 0 || usage?.individualLimit !== void 0;
    if (!hasQuota) throw Object.assign(new Error("Native Codex quota response did not contain supported limits"), { code: "OAUTH_NATIVE_QUOTA_UNAVAILABLE" });
    interaction.signal.throwIfAborted();
    await target.modify("openai-codex", (current) => {
      if (current !== void 0) throw new Error("already signed in");
      return credential;
    });
  } finally {
    credential = void 0;
  }
}
function createAccountMigration(native, modern, onModelsChanged = () => {
}) {
  const transitions = /* @__PURE__ */ new Map();
  let disposed = false;
  async function mode(id, activeOnly = false) {
    const unavailable = () => disposed || transitions.has(id);
    if (unavailable()) {
      if (activeOnly) return void 0;
      throw new Error("Account operation in progress");
    }
    const visible = (selected) => activeOnly && unavailable() ? void 0 : selected;
    const entry = native.get(id);
    if (entry.rollbackFailed) {
      if (await modern.get(id).store.read("openai")) return visible("chatgpt");
      if (activeOnly) return void 0;
      throw new Error("Account cancellation requires cleanup");
    }
    const credential = await entry.store.read("openai-codex");
    if (credential && !entry.operation?.newLogin) return visible("codex");
    if (await modern.get(id).store.read("openai")) return visible("chatgpt");
    if (activeOnly) return void 0;
    if (entry.operation?.newLogin) throw new Error("Native account sign-in has not committed");
    return "codex";
  }
  function notify(id) {
    if (!disposed) onModelsChanged(native.get(id).provider);
  }
  async function binding(id) {
    const initial = { codex: native.get(id).generation, chatgpt: modern.get(id).generation };
    const selected = await mode(id), entry = (selected === "codex" ? native : modern).get(id);
    const provider = selected === "codex" ? "openai-codex" : "openai";
    const version = await entry.store.readGrantVersion(provider);
    const result = { mode: selected, generation: initial[selected], version };
    await assertBinding(id, result);
    return result;
  }
  async function assertBinding(id, captured) {
    if (disposed || transitions.has(id)) throw new Error("Account changed; prepare a new request");
    const entry = (captured.mode === "codex" ? native : modern).get(id);
    if (entry.generation !== captured.generation || entry.rollbackFailed || captured.mode === "codex" && entry.operation?.newLogin) throw new Error("Account changed; prepare a new request");
    const version = await entry.store.readGrantVersion(captured.mode === "codex" ? "openai-codex" : "openai");
    if (version !== captured.version || entry.generation !== captured.generation || disposed || transitions.has(id)) throw new Error("Account changed; prepare a new request");
  }
  async function status(id, includeChallenge = true) {
    const n = await native.status(id, includeChallenge);
    if (n.status === "signed-in") return n;
    const m = await modern.status(id, false);
    const oldActive = m.status === "signed-in";
    if (n.status === "signing-in") return { ...n, authMode: oldActive ? "chatgpt" : "codex", fallbackActive: oldActive, migrationTarget: "codex" };
    if (oldActive) return { ...m, fallbackActive: true, ...n.error ? { error: n.error, errorCode: n.errorCode, stage: n.stage, ...n.identityHints ? { identityHints: n.identityHints } : {}, migrationStatus: "error" } : {} };
    return n;
  }
  return {
    accounts: native.accounts,
    mode,
    binding,
    assertBinding,
    status,
    modelMode: (id) => mode(id, true),
    async list(includeChallenge = true) {
      return { accounts: await Promise.all([...native.accounts.keys()].map((id) => status(id, includeChallenge))), originalProvider: "openai-codex", version: "0.3.4" };
    },
    signIn(id, method = "browser") {
      if (transitions.has(id)) throw new Error("Account operation in progress");
      const entry = native.get(id);
      const previous = entry.operation;
      const challenge = native.signIn(id, method);
      if (entry.operation !== previous) void entry.operation.done.then(() => notify(id)).catch(() => {
      });
      return challenge;
    },
    selectWorkspace: (id, choice, attemptId) => native.selectWorkspace(id, choice, attemptId),
    cancel: (id) => native.cancel(id).finally(() => notify(id)),
    logout(id) {
      if (transitions.has(id)) return transitions.get(id);
      const task = Promise.resolve().then(async () => {
        await native.logout(id);
        await modern.logout(id);
        return { ok: true };
      }).finally(() => {
        if (transitions.get(id) === task) {
          transitions.delete(id);
          notify(id);
        }
      });
      transitions.set(id, task);
      return task;
    },
    async usage(id) {
      return await mode(id) === "codex" ? native.usage(id) : modern.usage(id);
    },
    async dispose() {
      disposed = true;
      await Promise.all([native.dispose(), modern.dispose()]);
    }
  };
}

// vendor/dsh-codex/adapter.ts
import { createModels as createModels3 } from "@earendil-works/pi-ai";
import { resolveRetryPolicy } from "@deepseek-ai/dsh-llm";
import { PiAiAdapter } from "@deepseek-ai/dsh-llm-pi-ai";

// vendor/dsh-codex/compat.ts
var OPENAI_CODEX_PROVIDER = "openai-codex";

// vendor/dsh-codex/responses.ts
import {
  createAssistantMessageEventStream
} from "@earendil-works/pi-ai";
import {
  convertResponsesMessages,
  convertResponsesTools
} from "@earendil-works/pi-ai/api/openai-responses-shared";
var OPENAI_CODEX_RESPONSES_URL = "https://chatgpt.com/backend-api/codex/responses";
var CODEX_TOOL_CALL_PROVIDERS = /* @__PURE__ */ new Set(["openai", "openai-codex", "opencode"]);
var COMPACTION_MARKER_OPEN = "<dsh-openai-codex-compaction-4f5cf1b7-v1>";
var COMPACTION_MARKER_CLOSE = "</dsh-openai-codex-compaction-4f5cf1b7-v1>";
var NO_SESSION = "<no-session>";
var MAX_NATIVE_COMPACTION_RETRIES = 2;
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function usageNumber(record5, key) {
  const value = record5?.[key];
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}
function emptyUsage() {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
  };
}
function compactUsage(raw) {
  if (raw === void 0) return emptyUsage();
  const inputDetails = isRecord(raw["input_tokens_details"]) ? raw["input_tokens_details"] : void 0;
  const outputDetails = isRecord(raw["output_tokens_details"]) ? raw["output_tokens_details"] : void 0;
  const inputTokens = usageNumber(raw, "input_tokens");
  const cacheRead = usageNumber(inputDetails, "cached_tokens");
  const cacheWrite = usageNumber(inputDetails, "cache_write_tokens");
  const reasoning = usageNumber(outputDetails, "reasoning_tokens");
  return {
    input: Math.max(0, inputTokens - cacheRead - cacheWrite),
    output: usageNumber(raw, "output_tokens"),
    cacheRead,
    cacheWrite,
    reasoning,
    totalTokens: usageNumber(raw, "total_tokens"),
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
  };
}
function accountIdFromToken(access) {
  try {
    const parts = access.split(".");
    if (parts.length !== 3 || parts[1] === void 0) throw new Error("invalid JWT");
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    const auth2 = payload["https://api.openai.com/auth"];
    if (!isRecord(auth2)) throw new Error("missing auth claim");
    const accountId = auth2["chatgpt_account_id"];
    if (typeof accountId !== "string" || accountId.length === 0) throw new Error("missing account id");
    return accountId;
  } catch (error) {
    throw new Error("OpenAI Codex credential has no usable account id; sign in again", { cause: error });
  }
}
function nativeCompactionMarker(output) {
  if (!output.some((item) => isRecord(item) && item["type"] === "compaction")) {
    throw new Error("OpenAI Codex compact response did not contain a compaction item");
  }
  return `${COMPACTION_MARKER_OPEN}${JSON.stringify(output)}${COMPACTION_MARKER_CLOSE}`;
}
function markerOutput(text) {
  const start = text.indexOf(COMPACTION_MARKER_OPEN);
  if (start < 0) return void 0;
  const payloadStart = start + COMPACTION_MARKER_OPEN.length;
  const end = text.indexOf(COMPACTION_MARKER_CLOSE, payloadStart);
  if (end < 0) return void 0;
  const parsed = JSON.parse(text.slice(payloadStart, end));
  if (!Array.isArray(parsed) || !parsed.some((item) => isRecord(item) && item["type"] === "compaction")) {
    throw new Error("OpenAI Codex native compaction checkpoint is malformed");
  }
  return parsed;
}
function expandNativeCompactionMarkers(input) {
  const expanded = [];
  for (const item of input) {
    if (!isRecord(item) || item["role"] !== "user" || !Array.isArray(item["content"])) {
      expanded.push(item);
      continue;
    }
    let replacement;
    for (const content of item["content"]) {
      if (!isRecord(content) || content["type"] !== "input_text" || typeof content["text"] !== "string") continue;
      const decoded = markerOutput(content["text"]);
      if (decoded !== void 0) {
        replacement = decoded;
        break;
      }
    }
    if (replacement === void 0) expanded.push(item);
    else expanded.push(...replacement);
  }
  return expanded;
}
function sessionKey(sessionId) {
  return sessionId ?? NO_SESSION;
}
function markerStream(model, response) {
  const stream = createAssistantMessageEventStream();
  const text = nativeCompactionMarker(response.output);
  const partial = {
    role: "assistant",
    content: [],
    api: "openai-codex-responses",
    provider: model.provider,
    model: model.id,
    ...response.id === void 0 ? {} : { responseId: response.id },
    usage: compactUsage(response.usage),
    stopReason: "stop",
    timestamp: Date.now()
  };
  queueMicrotask(() => {
    stream.push({ type: "start", partial });
    partial.content.push({ type: "text", text: "" });
    stream.push({ type: "text_start", contentIndex: 0, partial });
    partial.content[0].text = text;
    stream.push({ type: "text_delta", contentIndex: 0, delta: text, partial });
    stream.push({ type: "text_end", contentIndex: 0, content: text, partial });
    stream.push({ type: "done", reason: "stop", message: partial });
  });
  return stream;
}
function failedStream(model, error, signal) {
  const stream = createAssistantMessageEventStream();
  const aborted = signal?.aborted === true;
  const failure2 = {
    role: "assistant",
    content: [],
    api: "openai-codex-responses",
    provider: model.provider,
    model: model.id,
    usage: emptyUsage(),
    stopReason: aborted ? "aborted" : "error",
    errorMessage: error instanceof Error ? error.message : String(error),
    timestamp: Date.now()
  };
  queueMicrotask(() => {
    stream.push({ type: "error", reason: aborted ? "aborted" : "error", error: failure2 });
  });
  return stream;
}
function responseHeaders(headers) {
  const result = {};
  headers.forEach((value, key) => {
    result[key] = value;
  });
  return result;
}
function retryDelayMs(response, attempt) {
  const retryAfterMsHeader = response.headers.get("retry-after-ms");
  if (retryAfterMsHeader !== null) {
    const retryAfterMs = Number(retryAfterMsHeader);
    if (Number.isFinite(retryAfterMs) && retryAfterMs >= 0) return retryAfterMs;
  }
  const retryAfter = response.headers.get("retry-after");
  if (retryAfter !== null) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1e3;
    const date = Date.parse(retryAfter);
    if (!Number.isNaN(date)) return Math.max(0, date - Date.now());
  }
  return Math.min(4e3, 500 * 2 ** attempt);
}
function retryableStatus(status) {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}
async function waitForRetry(delay, signal) {
  await new Promise((resolve, reject) => {
    if (signal === void 0) {
      setTimeout(resolve, delay);
      return;
    }
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = () => {
      clearTimeout(timeout);
      reject(signal.reason);
    };
    const timeout = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, delay);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
function requestSignal(signal, timeoutMs) {
  if (timeoutMs === void 0 || timeoutMs <= 0) return signal;
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal === void 0 ? timeout : AbortSignal.any([signal, timeout]);
}
async function compactResponse(response, retained) {
  if (response.body === null) throw new Error("OpenAI Codex compact response had no body");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let compaction;
  let responseId;
  let usage;
  let completed = false;
  const consumeEvent = (raw) => {
    const data = raw.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trimStart()).join("\n");
    if (data.length === 0 || data === "[DONE]") return;
    const event = JSON.parse(data);
    if (!isRecord(event)) return;
    if (event["type"] === "response.output_item.done") {
      const item = event["item"];
      if (isRecord(item) && item["type"] === "compaction") {
        if (compaction !== void 0) throw new Error("OpenAI Codex compact response contained multiple compaction items");
        compaction = item;
      }
      return;
    }
    if (event["type"] === "response.failed" || event["type"] === "error") {
      throw new Error(`OpenAI Codex compact stream failed: ${JSON.stringify(event).slice(0, 1e3)}`);
    }
    if (event["type"] !== "response.completed" && event["type"] !== "response.done") return;
    const terminal = event["response"];
    if (!isRecord(terminal)) throw new Error("OpenAI Codex compact stream returned a malformed terminal event");
    const id = terminal["id"];
    if (id !== void 0 && typeof id !== "string") throw new Error("OpenAI Codex returned a malformed compact response id");
    responseId = id;
    const rawUsage = terminal["usage"];
    if (rawUsage !== void 0 && !isRecord(rawUsage)) throw new Error("OpenAI Codex returned malformed compact usage");
    usage = rawUsage;
    completed = true;
  };
  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let boundary = buffer.search(/\r?\n\r?\n/);
      while (boundary >= 0) {
        const match = /\r?\n\r?\n/.exec(buffer);
        if (match === null) break;
        consumeEvent(buffer.slice(0, match.index));
        buffer = buffer.slice(match.index + match[0].length);
        boundary = buffer.search(/\r?\n\r?\n/);
      }
      if (done) break;
    }
    if (buffer.trim().length > 0) consumeEvent(buffer);
  } finally {
    reader.releaseLock();
  }
  if (!completed) throw new Error("OpenAI Codex compact stream ended before response.completed");
  if (compaction === void 0) throw new Error("OpenAI Codex compact response did not contain a compaction item");
  return {
    ...responseId === void 0 ? {} : { id: responseId },
    output: [...retained, compaction],
    ...usage === void 0 ? {} : { usage }
  };
}
function retainedCompactionInput(input) {
  return input.filter((item) => isRecord(item) && (item["role"] === "user" || item["role"] === "developer" || item["role"] === "system"));
}
var OpenAICodexResponseRuntime = class {
  constructor(preferences, requestFetch = globalThis.fetch) {
    this.preferences = preferences;
    this.requestFetch = requestFetch;
  }
  compactionCalls = /* @__PURE__ */ new Map();
  /** Mark one Harness stream call as compaction until its iterator closes. */
  enterCompaction(sessionId) {
    const key = sessionKey(sessionId);
    this.compactionCalls.set(key, (this.compactionCalls.get(key) ?? 0) + 1);
    return () => {
      const remaining = (this.compactionCalls.get(key) ?? 1) - 1;
      if (remaining <= 0) this.compactionCalls.delete(key);
      else this.compactionCalls.set(key, remaining);
    };
  }
  /** Add Codex-only request behavior without changing the provider catalog or OAuth flow. */
  wrap(provider) {
    return {
      ...provider,
      streamSimple: (model, context, options) => this.streamSimple(provider, model, context, options)
    };
  }
  streamSimple(provider, model, context, options) {
    const key = sessionKey(options?.sessionId);
    const compaction = (this.compactionCalls.get(key) ?? 0) > 0;
    const preferences = this.preferences();
    if (compaction && preferences.useNativeCompaction) {
      return this.nativeCompactionStream(provider, model, context, options);
    }
    return this.standardStream(provider, model, context, options, !compaction && preferences.useWebSocketContextReuse);
  }
  standardStream(provider, model, context, options, reuseWebSocketContext) {
    return provider.streamSimple(model, context, {
      ...options,
      transport: reuseWebSocketContext ? "websocket-cached" : "sse",
      onPayload: async (payload, payloadModel) => {
        if (!isRecord(payload)) throw new Error("OpenAI Codex generated a non-object Responses payload");
        const input = this.preferences().useNativeCheckpointReplay !== false && Array.isArray(payload["input"]) ? expandNativeCompactionMarkers(payload["input"]) : payload["input"];
        const transformed = { ...payload, input };
        return options?.onPayload === void 0 ? transformed : await options.onPayload(transformed, payloadModel);
      }
    });
  }
  nativeCompactionStream(provider, model, context, options) {
    const target = createAssistantMessageEventStream();
    void this.requestNativeCompaction(model, context, options).then(
      (response) => {
        const source = markerStream(model, response);
        void (async () => {
          for await (const event of source) target.push(event);
        })();
      },
      (error) => {
        const source = options?.signal?.aborted === true ? failedStream(model, error, options.signal) : this.standardStream(provider, model, context, options, false);
        void (async () => {
          for await (const event of source) target.push(event);
        })();
      }
    );
    return target;
  }
  async requestNativeCompaction(model, context, options) {
    const access = options?.apiKey;
    if (access === void 0 || access.length === 0) throw new Error("OpenAI Codex compact request has no OAuth token");
    const messages = context.messages.length === 0 ? [] : context.messages.slice(0, -1);
    const input = expandNativeCompactionMarkers(convertResponsesMessages(
      model,
      { ...context, messages },
      CODEX_TOOL_CALL_PROVIDERS,
      { includeSystemPrompt: false }
    ));
    const compat = model.compat;
    const supportsStrictMode = compat?.supportsStrictMode ?? true;
    const supportsOpenAIGrammarTools = compat?.supportsOpenAIGrammarTools ?? false;
    const tools = context.tools === void 0 || context.tools.length === 0 ? void 0 : convertResponsesTools(context.tools, {
      strict: null,
      supportsStrictMode,
      supportsOpenAIGrammarTools
    });
    const mappedEffort = options?.reasoning === void 0 ? void 0 : model.thinkingLevelMap?.[options.reasoning] ?? options.reasoning;
    const retained = retainedCompactionInput(input);
    let body = {
      model: model.id,
      store: false,
      stream: true,
      input: [...input, { type: "compaction_trigger" }],
      instructions: context.systemPrompt ?? "",
      ...tools === void 0 ? {} : { tools },
      tool_choice: "auto",
      parallel_tool_calls: true,
      include: ["reasoning.encrypted_content"],
      ...mappedEffort === void 0 || mappedEffort === null ? {} : { reasoning: { effort: mappedEffort, summary: "auto" } },
      ...options?.sessionId === void 0 ? {} : { prompt_cache_key: options.sessionId },
      text: { verbosity: "low" }
    };
    if (options?.onPayload !== void 0) {
      body = await options.onPayload(body, model) ?? body;
    }
    if (!isRecord(body)) throw new Error("OpenAI Codex generated a non-object compact Responses payload");
    const headers = new Headers(model.headers);
    for (const [key, value] of Object.entries(options?.headers ?? {})) {
      if (value === null) headers.delete(key);
      else headers.set(key, value);
    }
    headers.set("authorization", `Bearer ${access}`);
    headers.set("chatgpt-account-id", accountIdFromToken(access));
    headers.set("originator", "dsh-codex");
    headers.set("accept", "text/event-stream");
    headers.set("content-type", "application/json");
    headers.set("openai-beta", "responses=experimental");
    if (options?.sessionId !== void 0) {
      headers.set("session-id", options.sessionId);
      headers.set("thread-id", options.sessionId);
      headers.set("x-client-request-id", options.sessionId);
    }
    headers.set("x-codex-routing-hint", `model=${model.id}`);
    const maxRetries = Math.min(MAX_NATIVE_COMPACTION_RETRIES, Math.max(0, options?.maxRetries ?? MAX_NATIVE_COMPACTION_RETRIES));
    let lastError;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      let response;
      try {
        const signal = requestSignal(options?.signal, options?.timeoutMs);
        response = await (options?.fetch ?? this.requestFetch)(OPENAI_CODEX_RESPONSES_URL, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
          ...signal === void 0 ? {} : { signal }
        });
      } catch (error2) {
        if (options?.signal?.aborted === true || attempt === maxRetries) throw error2;
        lastError = error2;
        await waitForRetry(Math.min(4e3, 500 * 2 ** attempt), options?.signal);
        continue;
      }
      await options?.onResponse?.({ status: response.status, headers: responseHeaders(response.headers) }, model);
      if (response.ok) return await compactResponse(response, retained);
      const detail = (await response.text()).slice(0, 1e3);
      const error = new Error(`OpenAI Codex compact request failed with HTTP ${response.status}${detail.length === 0 ? "" : `: ${detail}`}`);
      if (!retryableStatus(response.status) || attempt === maxRetries) throw error;
      lastError = error;
      await waitForRetry(retryDelayMs(response, attempt), options?.signal);
    }
    throw lastError;
  }
};

// vendor/dsh-codex/model-catalog.ts
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
function isSupportedOpenAICodexModel(id) {
  const version = /^gpt-(\d+)(?:\.(\d+))?(?:-|$)/u.exec(id);
  if (version === null) return true;
  const major = Number(version[1]);
  const minor = Number(version[2] ?? 0);
  return major > 5 || major === 5 && minor >= 5;
}
function openAICodexModelsCachePath() {
  return process.env["DSH_CODEX_MODELS_CACHE"]?.trim() || join(process.env["CODEX_HOME"]?.trim() || join(homedir(), ".codex"), "models_cache.json");
}
function record3(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value : void 0;
}
function positiveInteger(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}
function mergeOpenAICodexModels(bundled, document) {
  const filtered = bundled.filter((model) => isSupportedOpenAICodexModel(model.id));
  const available = filtered.length === bundled.length ? bundled : filtered;
  const entries = record3(document)?.["models"];
  const transport = available[0];
  if (!Array.isArray(entries) || transport === void 0) return available;
  const known = new Map(available.map((model) => [model.id, model]));
  const discovered = /* @__PURE__ */ new Map();
  for (const value of entries) {
    const entry = record3(value);
    const id = entry?.["slug"];
    const contextWindow = entry?.["context_window"];
    if (!entry || entry["visibility"] !== "list" || typeof id !== "string" || !isSupportedOpenAICodexModel(id) || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(id) || !positiveInteger(contextWindow) || discovered.has(id)) continue;
    const existing = known.get(id);
    const modalities = entry["input_modalities"];
    const input = Array.isArray(modalities) ? modalities.filter((item) => item === "text" || item === "image") : existing?.input ?? ["text", "image"];
    if (!input.includes("text")) continue;
    const levels = entry["supported_reasoning_levels"];
    const efforts = Array.isArray(levels) ? levels.flatMap((level) => {
      const effort = record3(level)?.["effort"];
      return typeof effort === "string" ? [effort] : [];
    }) : void 0;
    const thinkingLevelMap = {};
    if (efforts !== void 0) {
      for (const level of ["off", "minimal", "low", "medium", "high", "xhigh", "max"]) {
        thinkingLevelMap[level] = efforts.includes(level) ? level : null;
      }
      if (!efforts.includes("minimal") && efforts.includes("low")) thinkingLevelMap.minimal = "low";
    }
    discovered.set(id, {
      ...existing ?? {
        id,
        api: transport.api,
        provider: transport.provider,
        baseUrl: transport.baseUrl,
        // Subscription usage has no discoverable per-token price. Do not copy
        // an unrelated model's rates or its model-specific compatibility flags.
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
      },
      name: typeof entry["display_name"] === "string" && entry["display_name"].trim() ? entry["display_name"] : existing?.name ?? id,
      contextWindow,
      maxTokens: Math.min(existing?.maxTokens ?? 128e3, contextWindow),
      input,
      reasoning: efforts === void 0 ? existing?.reasoning ?? true : efforts.length > 0,
      ...efforts === void 0 ? {} : { thinkingLevelMap }
    });
  }
  if (discovered.size === 0) return available;
  const bundledIds = new Set(available.map((model) => model.id));
  return [
    ...available.map((model) => discovered.get(model.id) ?? model),
    ...[...discovered.values()].filter((model) => !bundledIds.has(model.id))
  ];
}
var OpenAICodexModelCatalog = class {
  constructor(bundled, filename = openAICodexModelsCachePath()) {
    this.filename = filename;
    const available = bundled.filter((model) => isSupportedOpenAICodexModel(model.id));
    this.bundled = available.length === bundled.length ? bundled : available;
    this.current = this.bundled;
  }
  signature;
  current;
  bundled;
  getModels() {
    try {
      const stat = statSync(this.filename);
      if (!stat.isFile() || stat.size > 10 * 1024 * 1024) return this.current;
      const signature = `${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
      if (signature === this.signature) return this.current;
      const document = JSON.parse(readFileSync(this.filename, "utf8").replace(/^\uFEFF/, ""));
      const next = mergeOpenAICodexModels(this.bundled, document);
      if (next !== this.bundled) this.current = next;
      this.signature = signature;
    } catch {
    }
    return this.current;
  }
};

// vendor/dsh-codex/adapter.ts
var GPT_6_ASTRA = "gpt-6-astra";
var GPT_6_SOL = "gpt-6-sol";
var GPT_6_LUNA = "gpt-6-luna";
var GPT_5_6_LUNA = "gpt-5.6-luna";
var OPENAI_CODEX_LUNA_RESERVE_MODEL = "gpt-reserve";
var OPENAI_CODEX_MODEL_ORDER = new Map(
  [
    GPT_6_ASTRA,
    GPT_6_SOL,
    GPT_6_LUNA,
    "gpt-5.6-sol",
    "gpt-5.6-terra",
    GPT_5_6_LUNA,
    "gpt-5.5"
  ].map((id, index) => [id, index])
);
var CURRENT_CODEX_MODELS = [
  {
    id: GPT_6_SOL,
    name: "GPT-6 Sol",
    template: "gpt-5.6-sol",
    cost: {
      input: 2,
      output: 10,
      cacheRead: 0.2,
      cacheWrite: 2.5,
      tiers: [
        {
          inputTokensAbove: 272e3,
          input: 4,
          output: 15,
          cacheRead: 0.4,
          cacheWrite: 5
        }
      ]
    }
  },
  {
    id: GPT_6_LUNA,
    name: "GPT-6 Luna",
    template: GPT_5_6_LUNA,
    cost: {
      input: 0.1,
      output: 0.5,
      cacheRead: 0.01,
      cacheWrite: 0.125,
      tiers: [
        {
          inputTokensAbove: 272e3,
          input: 0.2,
          output: 0.75,
          cacheRead: 0.02,
          cacheWrite: 0.25
        }
      ]
    }
  }
];
function withCurrentOpenAICodexModels(provider) {
  const getModels = provider.getModels;
  let sourceModels;
  let currentModels;
  return {
    ...provider,
    getModels() {
      const models = getModels.call(provider);
      if (models === sourceModels && currentModels !== void 0)
        return currentModels;
      const known = new Set(models.map((model) => model.id));
      const additions = CURRENT_CODEX_MODELS.flatMap((entry) => {
        if (known.has(entry.id)) return [];
        const template = models.find((model) => model.id === entry.template) ?? models.find((model) => model.id === GPT_6_ASTRA);
        if (template === void 0) return [];
        return [{
          ...template,
          id: entry.id,
          name: entry.name,
          cost: entry.cost,
          contextWindow: 272e3,
          maxTokens: 128e3,
          thinkingLevelMap: {
            off: "none",
            minimal: "low",
            low: "low",
            medium: "medium",
            high: "high",
            xhigh: "xhigh",
            max: "max"
          }
        }];
      });
      const next = additions.length === 0 ? models : [...models, ...additions];
      sourceModels = models;
      currentModels = next;
      return next;
    }
  };
}
function withOpenAICodexModelOrder(provider) {
  const getModels = provider.getModels;
  return {
    ...provider,
    getModels() {
      return [...getModels.call(provider)].map((model, index) => ({ model, index })).sort((left, right) => {
        const leftOrder = OPENAI_CODEX_MODEL_ORDER.get(left.model.id) ?? Number.MAX_SAFE_INTEGER;
        const rightOrder = OPENAI_CODEX_MODEL_ORDER.get(right.model.id) ?? Number.MAX_SAFE_INTEGER;
        return leftOrder - rightOrder || left.index - right.index;
      }).map(({ model }) => model);
    }
  };
}
function withOpenAICodexLunaReserve(provider) {
  const getModels = provider.getModels;
  let sourceModels;
  let reserveModels;
  return {
    ...provider,
    getModels() {
      const models = getModels.call(provider);
      if (models === sourceModels && reserveModels !== void 0)
        return reserveModels;
      if (models.some((model) => model.id === OPENAI_CODEX_LUNA_RESERVE_MODEL))
        return models;
      const luna = models.find((model) => model.id === GPT_5_6_LUNA);
      const next = luna === void 0 ? models : [
        ...models,
        {
          ...luna,
          id: OPENAI_CODEX_LUNA_RESERVE_MODEL,
          name: "Luna Reserve"
        }
      ];
      sourceModels = models;
      reserveModels = next;
      return next;
    }
  };
}
function createOpenAICodexModelProvider(requestFetch) {
  const upstream = openaiCodexProvider(requestFetch);
  const provider = withOpenAICodexModelOrder(
    withCurrentOpenAICodexModels({
      ...upstream,
      getModels: () => upstream.getModels().filter(
        (model) => isSupportedOpenAICodexModel(model.id)
      )
    })
  );
  const catalog = new OpenAICodexModelCatalog(provider.getModels());
  return withOpenAICodexLunaReserve({
    ...provider,
    getModels: () => catalog.getModels()
  });
}
var OPENAI_CODEX_STREAM_IDLE_TIMEOUT_MS = 3e5;
var OPENAI_CODEX_IMAGE_PATCH_SIZE = 32;
var OPENAI_CODEX_HIGH_DETAIL_MAX_PATCHES = 2500;
var OPENAI_CODEX_HIGH_DETAIL_MAX_DIMENSION = 2048;
var OPENAI_CODEX_REQUEST_IMAGE_PIXEL_BUDGET = OPENAI_CODEX_HIGH_DETAIL_MAX_PATCHES * OPENAI_CODEX_IMAGE_PATCH_SIZE ** 2;
var OPENAI_CODEX_PROMPT_IMAGE_INPUT_GUARD_BYTES = 1024 * 1024 * 1024;
function projectedImageDimensions(width, height, maxPixels) {
  const scale = Math.min(1, Math.sqrt(maxPixels / (width * height)));
  if (scale === 1) return { width, height };
  if (width >= height) {
    let projectedWidth2 = Math.max(1, Math.floor(width * scale));
    let projectedHeight2 = Math.max(
      1,
      Math.round(projectedWidth2 * height / width)
    );
    while (projectedWidth2 * projectedHeight2 > maxPixels && projectedWidth2 > 1) {
      projectedWidth2 -= 1;
      projectedHeight2 = Math.max(
        1,
        Math.round(projectedWidth2 * height / width)
      );
    }
    return { width: projectedWidth2, height: projectedHeight2 };
  }
  let projectedHeight = Math.max(1, Math.floor(height * scale));
  let projectedWidth = Math.max(
    1,
    Math.round(projectedHeight * width / height)
  );
  while (projectedWidth * projectedHeight > maxPixels && projectedHeight > 1) {
    projectedHeight -= 1;
    projectedWidth = Math.max(
      1,
      Math.round(projectedHeight * width / height)
    );
  }
  return { width: projectedWidth, height: projectedHeight };
}
function fitsOpenAICodexHighDetail(width, height) {
  const patchesWide = Math.ceil(width / OPENAI_CODEX_IMAGE_PATCH_SIZE);
  const patchesHigh = Math.ceil(height / OPENAI_CODEX_IMAGE_PATCH_SIZE);
  return width <= OPENAI_CODEX_HIGH_DETAIL_MAX_DIMENSION && height <= OPENAI_CODEX_HIGH_DETAIL_MAX_DIMENSION && patchesWide * patchesHigh <= OPENAI_CODEX_HIGH_DETAIL_MAX_PATCHES;
}
function openAICodexRequestImagePixelBudget(width, height, maxPixels) {
  const projected = projectedImageDimensions(width, height, maxPixels);
  if (fitsOpenAICodexHighDetail(projected.width, projected.height))
    return maxPixels;
  let lower = 1;
  let upper = Math.min(maxPixels, width * height - 1);
  let accepted = 1;
  while (lower <= upper) {
    const candidate = lower + Math.floor((upper - lower) / 2);
    const dimensions2 = projectedImageDimensions(width, height, candidate);
    if (fitsOpenAICodexHighDetail(dimensions2.width, dimensions2.height)) {
      accepted = candidate;
      lower = candidate + 1;
    } else {
      upper = candidate - 1;
    }
  }
  const dimensions = projectedImageDimensions(width, height, accepted);
  return dimensions.width * dimensions.height;
}
function withOpenAICodexImagePolicy(store) {
  return new Proxy(store, {
    get(target, property) {
      if (property === "readImageRequest") {
        return (ref, targetPolicy, signal) => {
          const maxPixels = openAICodexRequestImagePixelBudget(
            ref.width,
            ref.height,
            targetPolicy.width * targetPolicy.height
          );
          return target.readImageRequest(
            ref,
            {
              ...targetPolicy,
              ...projectedImageDimensions(ref.width, ref.height, maxPixels)
            },
            signal
          );
        };
      }
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    }
  });
}
var OPENAI_CODEX_AUTH_CONTEXT = {
  async env() {
    return void 0;
  },
  async fileExists() {
    return false;
  }
};
function record4(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value : void 0;
}
function migrateLegacyOpenAICodexReplayState(value) {
  const legacy = record4(value);
  if (legacy?.["kind"] !== "pi-ai" || legacy["version"] !== 1 || !Array.isArray(legacy["blocks"]))
    return value;
  const { blocks, kind: _kind, version: _version, ...response } = legacy;
  return {
    response: { ...response, kind: "pi-ai", version: 2 },
    blocks
  };
}
function migrateReplayHistory(options) {
  let changed = false;
  const messages = options.messages.map((message) => {
    if (message.role !== "assistant" || message.source.replayState === void 0)
      return message;
    const replayState = migrateLegacyOpenAICodexReplayState(
      message.source.replayState
    );
    if (replayState === message.source.replayState) return message;
    changed = true;
    return {
      ...message,
      source: { ...message.source, replayState }
    };
  });
  return changed ? { ...options, messages } : options;
}
var OPENAI_CODEX_RETRY_POLICY = resolveRetryPolicy(
  {
    mode: "normal",
    maxRetries: 5,
    backoff: { initialDelayMs: 1e3, maxDelayMs: 3e4, jitterRatio: 0.2 }
  },
  "dsh-openai-codex retryPolicy"
);
function isPayloadRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function withOpenAICodexFastMode(provider, fastMode, fastModeDefault) {
  const streamSimple = provider.streamSimple;
  return {
    ...provider,
    streamSimple(model, context, options) {
      const enabled = provider.id === OPENAI_CODEX_PROVIDER && model.provider === OPENAI_CODEX_PROVIDER && model.id !== OPENAI_CODEX_LUNA_RESERVE_MODEL && (fastModeDefault?.() === true || fastMode?.isEnabled(options?.sessionId) === true);
      if (!enabled) return streamSimple.call(provider, model, context, options);
      const previousOnPayload = options?.onPayload;
      return streamSimple.call(provider, model, context, {
        ...options,
        async onPayload(payload, payloadModel) {
          const replaced = await previousOnPayload?.(payload, payloadModel);
          const nextPayload = replaced === void 0 ? payload : replaced;
          return isPayloadRecord(nextPayload) ? { ...nextPayload, service_tier: "priority" } : nextPayload;
        }
      });
    }
  };
}
function withOpenAICodexContextWindow(provider, contextWindow) {
  if (contextWindow === null || contextWindow === void 0) return provider;
  const getModels = provider.getModels;
  return {
    ...provider,
    getModels() {
      return getModels.call(provider).map(
        (model) => model.id === OPENAI_CODEX_LUNA_RESERVE_MODEL ? model : { ...model, contextWindow }
      );
    }
  };
}
function requestProvider(provider, fastMode, fastModeDefault, requestFetch) {
  const configured = withOpenAICodexFastMode(
    provider,
    fastMode,
    fastModeDefault
  );
  const streamSimple = configured.streamSimple;
  return {
    ...configured,
    streamSimple(model, context, options) {
      return streamSimple.call(configured, model, context, {
        ...options,
        // Account-bound transport must win over a per-call fetch override.
        ...requestFetch === void 0 ? {} : { fetch: requestFetch }
      });
    },
    auth: {
      ...configured.auth,
      apiKey: {
        name: "OpenAI Codex OAuth bearer token",
        async resolve({ credential }) {
          const apiKey = credential?.key;
          return apiKey === void 0 || apiKey.length === 0 ? void 0 : { auth: { apiKey }, source: "OAuth" };
        }
      }
    }
  };
}
var OpenAICodexAdapter = class extends PiAiAdapter {
  constructor(options, responses, visibleModelIds) {
    super(options);
    this.responses = responses;
    this.visibleModelIds = visibleModelIds;
  }
  async listModels(provider) {
    const models = (await super.listModels(provider)).filter(
      (model) => model.id !== OPENAI_CODEX_LUNA_RESERVE_MODEL
    );
    const visibleModelIds = this.visibleModelIds?.();
    if (visibleModelIds === void 0) return models;
    const visible = new Set(visibleModelIds);
    return models.filter((model) => visible.has(model.id));
  }
  async *streamPrepared(stream, options) {
    const release = options.purpose === "compaction" ? this.responses.enterCompaction(
      options.sessionId === void 0 ? void 0 : String(options.sessionId)
    ) : void 0;
    try {
      for await (const chunk of stream(migrateReplayHistory(options)))
        yield chunk;
    } finally {
      release?.();
    }
  }
  async prepareCall(provider, model, signal) {
    const prepared = await super.prepareCall(provider, model, signal);
    return {
      model: prepared.model,
      stream: (options) => this.streamPrepared(prepared.stream, options)
    };
  }
  async *stream(options) {
    yield* this.streamPrepared((next) => super.stream(next), options);
  }
};
function createOpenAICodexAdapter(credentials, resolveAttachments, responsePreferences, fastMode, visibleModelIds, contextWindow, requestFetch, fastModeDefault, modelProvider = createOpenAICodexModelProvider()) {
  const provider = requestProvider(
    modelProvider,
    fastMode,
    fastModeDefault,
    requestFetch
  );
  const responses = new OpenAICodexResponseRuntime(
    responsePreferences,
    requestFetch
  );
  const unset = /* @__PURE__ */ Symbol("unset context window");
  let resolvedContextWindow = unset;
  let resolvedProfiles;
  let resolvedModelCatalog;
  const profiles = () => {
    const nextModelCatalog = provider.getModels();
    const nextContextWindow = contextWindow?.();
    if (resolvedProfiles !== void 0 && nextModelCatalog === resolvedModelCatalog && nextContextWindow === resolvedContextWindow)
      return resolvedProfiles;
    const configuredProvider = withOpenAICodexContextWindow(
      { ...provider, getModels: () => nextModelCatalog },
      nextContextWindow
    );
    const profile = {
      provider: OPENAI_CODEX_PROVIDER,
      displayName: "OpenAI Codex",
      streamIdleTimeoutMs: OPENAI_CODEX_STREAM_IDLE_TIMEOUT_MS,
      // pi-ai emits `detail: "auto"`. The profile carries Codex's patch-derived
      // area budget; the provider-scoped attachment wrapper below further
      // tightens it per image for the 2048px edge and rounded patch-grid limits.
      requestImagePixelBudget: OPENAI_CODEX_REQUEST_IMAGE_PIXEL_BUDGET,
      // DSH exposes an aggregate history limit rather than Codex's per-image
      // input guard. Reusing the 1GiB sanity ceiling keeps pathological history
      // bounded without evicting normal image turns at an arbitrary 20MiB.
      maxRequestImageBytes: OPENAI_CODEX_PROMPT_IMAGE_INPUT_GUARD_BYTES,
      requestImageMaxBytes: OPENAI_CODEX_PROMPT_IMAGE_INPUT_GUARD_BYTES,
      retryPolicy: OPENAI_CODEX_RETRY_POLICY,
      configuredMaxTokens: /* @__PURE__ */ new Map(),
      modelErrors: /* @__PURE__ */ new Map(),
      piProvider: responses.wrap(configuredProvider)
    };
    resolvedContextWindow = nextContextWindow;
    resolvedModelCatalog = nextModelCatalog;
    resolvedProfiles = /* @__PURE__ */ new Map([[OPENAI_CODEX_PROVIDER, profile]]);
    return resolvedProfiles;
  };
  const auth2 = { credentials, authContext: OPENAI_CODEX_AUTH_CONTEXT };
  const models = createModels3(auth2);
  models.setProvider(provider);
  let attachmentStore;
  let codexAttachmentStore;
  return new OpenAICodexAdapter(
    {
      profiles,
      resolveApiKey: async () => (await models.getAuth(OPENAI_CODEX_PROVIDER))?.auth.apiKey,
      auth: auth2,
      resolveAttachments: () => {
        const resolved = resolveAttachments();
        if (resolved === void 0) return void 0;
        if (resolved !== attachmentStore) {
          attachmentStore = resolved;
          codexAttachmentStore = withOpenAICodexImagePolicy(resolved);
        }
        return codexAttachmentStore;
      }
    },
    responses,
    visibleModelIds
  );
}

// src/checkpoint-recovery.js
var OPEN = "<dsh-openai-codex-compaction-4f5cf1b7-v1>";
var CLOSE = "</dsh-openai-codex-compaction-4f5cf1b7-v1>";
var PREAMBLE = "This is an automatically generated checkpoint condensing an earlier span of the conversation to free up context. Treat the captured context as established background and build on it without restating it. Continue the task directly from the messages that follow, without acknowledging this checkpoint.";
function fail() {
  const error = new Error("Native checkpoint history could not be verified; original context was not discarded.");
  error.code = "NATIVE_CHECKPOINT_RECOVERY_FAILED";
  throw error;
}
function isNativeCheckpoint(message) {
  if (message?.role !== "user" || message.source?.kind !== "compact-checkpoint") return false;
  const blocks = message.content;
  if (!Array.isArray(blocks) || blocks.length !== 3 || blocks.some((b) => b?.type !== "text")) return false;
  return blocks[0].text === `${PREAMBLE}

<compacted-summary>` && blocks[2].text === "</compacted-summary>" && typeof blocks[1].text === "string" && blocks[1].text.startsWith(OPEN) && blocks[1].text.endsWith(CLOSE);
}
function recoverNativeCheckpoints(messages, { events, fold, projectEvent }) {
  if (!Array.isArray(messages)) fail();
  if (!messages.some(isNativeCheckpoint)) return [...messages];
  if (!Array.isArray(events) || !Array.isArray(fold?.nodes) || !Array.isArray(fold?.replacements) || typeof projectEvent !== "function") fail();
  const byId = /* @__PURE__ */ new Map();
  for (let i = 0; i < events.length; i++) {
    const event = events[i];
    if (event?.seq !== i) fail();
    const message = event.type === "user/message" ? event.data : null;
    if (message?.id !== void 0) {
      if (byId.has(message.id)) fail();
      byId.set(message.id, event);
    }
  }
  const replacements = /* @__PURE__ */ new Map();
  for (const replacement of fold.replacements) {
    if (replacements.has(replacement.seq)) fail();
    replacements.set(replacement.seq, replacement);
  }
  const active = new Set(fold.nodes);
  const visiting = /* @__PURE__ */ new Set();
  const emitted = /* @__PURE__ */ new Set();
  function expand(message, root) {
    if (!isNativeCheckpoint(message)) return [message];
    const event = byId.get(message.id);
    if (!event || root && !active.has(event.seq) || visiting.has(event.seq)) fail();
    if (JSON.stringify(event.data) !== JSON.stringify(message)) fail();
    const source = message.source;
    if (typeof source.compactionId !== "string" || source.compactionId.length === 0) fail();
    const summary = events[event.seq - 1];
    const replacement = replacements.get(event.seq);
    if (summary?.type !== "compaction/summary" || summary.data?.compactionId !== source.compactionId || event.surfaceOp?.op !== "replace" || !replacement || event.surfaceOp.startSeq !== replacement.start || event.surfaceOp.endSeq !== replacement.end || summary.data.shadowedRange?.start !== replacement.start || summary.data.shadowedRange?.end !== replacement.end || JSON.stringify(summary.data.summary) !== JSON.stringify(message.content.slice(1, -1)) || JSON.stringify(summary.data.shadowedSeqs) !== JSON.stringify(replacement.shadowedSeqs)) fail();
    const seqs = replacement.shadowedSeqs;
    if (!Array.isArray(seqs) || seqs.length === 0 || new Set(seqs).size !== seqs.length) fail();
    visiting.add(event.seq);
    const result = [];
    for (const seq of seqs) {
      if (!Number.isSafeInteger(seq) || seq < 0 || seq >= event.seq || emitted.has(seq)) fail();
      const original = events[seq];
      if (!original || original.surfaceOp === void 0) fail();
      const projected = projectEvent(original);
      if (projected && typeof projected.then === "function") fail();
      emitted.add(seq);
      if (projected !== null && projected !== void 0) result.push(...expand(projected, false));
    }
    visiting.delete(event.seq);
    return result;
  }
  return messages.flatMap((message) => expand(message, true));
}

// src/alias-router.js
var INNER_PROVIDER2 = "openai-codex";
function rejectNativeCheckpoint(options) {
  if (options.messages.some(isNativeCheckpoint)) {
    throw new Error("Native checkpoint history must be restored before switching accounts. No request was sent.");
  }
}
function innerOptions(options, id, innerProvider = INNER_PROVIDER2) {
  if (options.provider !== id) throw new Error("Account adapter received a different provider route");
  rejectNativeCheckpoint(options);
  return {
    ...options,
    provider: innerProvider,
    messages: options.messages.map((message) => {
      if (message.role !== "assistant") return message;
      const source = message.source;
      if (source.replayState === void 0) return message;
      const { replayState: _nativeReplay, ...safeSource } = source;
      return { ...message, source: safeSource };
    })
  };
}
async function* outerStream(stream) {
  for await (const chunk of stream) {
    if (chunk.type === "finish" && chunk.replayState !== void 0) {
      const { replayState: _nativeReplay, ...safeChunk } = chunk;
      yield safeChunk;
    } else yield chunk;
  }
}
function createAliasRouter(inner, id, label2, innerProvider = INNER_PROVIDER2) {
  const check = (provider) => {
    if (provider !== id) throw new Error("Account adapter received a different provider route");
  };
  const modelInfo = (model) => ({ ...model, provider: id });
  return {
    providerInfo(provider) {
      check(provider);
      return { ...inner.providerInfo(innerProvider), id, name: label2 };
    },
    providerRetryPolicy(provider) {
      check(provider);
      return inner.providerRetryPolicy(innerProvider);
    },
    imageRequestPricing(provider, model) {
      check(provider);
      return inner.imageRequestPricing(innerProvider, model);
    },
    imageRequestTarget(provider, model, image) {
      check(provider);
      return inner.imageRequestTarget(innerProvider, model, image);
    },
    async listModels(provider) {
      check(provider);
      return (await inner.listModels(innerProvider)).map(modelInfo);
    },
    async resolveModel(provider, model, signal) {
      check(provider);
      return modelInfo(await inner.resolveModel(innerProvider, model, signal));
    },
    async prepareCall(provider, model, signal) {
      check(provider);
      const prepared = await inner.prepareCall(innerProvider, model, signal);
      return {
        model: modelInfo(prepared.model),
        // Capture this prepared generation, rather than calling inner.stream again.
        stream: (options) => outerStream(prepared.stream(innerOptions(options, id, innerProvider)))
      };
    },
    stream(options) {
      return outerStream(inner.stream(innerOptions(options, id, innerProvider)));
    }
  };
}

// src/native-adapter.ts
function createNativeAccountAdapter(options) {
  const inner = createOpenAICodexAdapter(
    options.credentials,
    options.resolveAttachments,
    // Account-bound native replay is deliberately not shared across slot logins.
    () => ({ useWebSocketContextReuse: false, useNativeCompaction: false, useNativeCheckpointReplay: false }),
    options.fastMode,
    options.visibleModels,
    options.contextWindow,
    options.requestFetch,
    options.fastModeDefault ?? (() => false),
    createOpenAICodexModelProvider(options.requestFetch)
  );
  return createAliasRouter(inner, options.id, options.label);
}

// src/migrating-adapter.js
function createMigratingAdapter(native, modern, resolveBinding, guards = {}) {
  let current = native;
  const assert = guards.assertBinding ?? (async () => {
  });
  const run = guards.runBound ?? ((_binding, action) => action());
  const choose = async () => {
    const value = await resolveBinding();
    const binding = typeof value === "string" ? { mode: value } : value;
    current = binding.mode === "chatgpt" ? modern : native;
    return { adapter: current, binding };
  };
  async function* boundStream(stream, options, binding) {
    await assert(binding);
    const portable = guards.prepareOptions ? await run(binding, () => guards.prepareOptions(options)) : options;
    await assert(binding);
    const iterator = stream(portable)[Symbol.asyncIterator]();
    try {
      for (; ; ) {
        const next = await run(binding, () => iterator.next());
        if (next.done) return;
        yield next.value;
      }
    } finally {
      if (iterator.return) await run(binding, () => iterator.return());
    }
  }
  return {
    providerInfo: (...args) => current.providerInfo(...args),
    providerRetryPolicy: (...args) => current.providerRetryPolicy(...args),
    imageRequestPricing: (...args) => current.imageRequestPricing(...args),
    imageRequestTarget: (...args) => current.imageRequestTarget(...args),
    async listModels(...args) {
      if (!guards.modelMode) return (await choose()).adapter.listModels(...args);
      const mode = await guards.modelMode();
      if (mode === void 0) return [];
      current = mode === "chatgpt" ? modern : native;
      return current.listModels(...args);
    },
    async resolveModel(...args) {
      return (await choose()).adapter.resolveModel(...args);
    },
    async prepareCall(...args) {
      const { adapter, binding } = await choose();
      const prepared = await adapter.prepareCall(...args);
      await assert(binding);
      return { ...prepared, stream: (options) => boundStream(prepared.stream, options, binding) };
    },
    async *stream(options) {
      const { adapter, binding } = await choose();
      yield* boundStream((value) => adapter.stream(value), options, binding);
    }
  };
}

// src/accounts.js
import { randomUUID as randomUUID2 } from "node:crypto";

// src/auth-errors.js
function authFailure(error, stage = "unknown") {
  const stages = /* @__PURE__ */ new Set(["device-code", "browser-authorization", "authorization", "token-exchange", "token-refresh", "credential-save", "workspace-selection", "workspace-discovery", "workspace-exchange", "quota-verification", "unknown"]);
  const safeStage = stages.has(stage) ? stage : "unknown";
  let current = error;
  const seen = /* @__PURE__ */ new Set();
  for (let depth = 0; current && depth < 6 && !seen.has(current); depth++, current = current.cause) {
    seen.add(current);
    const tokenFailures = {
      OAUTH_NATIVE_QUOTA_UNAVAILABLE: "\u0412\u0445\u043E\u0434 Codex \u043F\u043E\u043B\u0443\u0447\u0435\u043D, \u043D\u043E OpenAI \u043D\u0435 \u0432\u0435\u0440\u043D\u0443\u043B \u043F\u043E\u0434\u0434\u0435\u0440\u0436\u0438\u0432\u0430\u0435\u043C\u044B\u0435 \u043A\u0432\u043E\u0442\u044B. \u041F\u0440\u0435\u0436\u043D\u0435\u0435 \u043F\u043E\u0434\u043A\u043B\u044E\u0447\u0435\u043D\u0438\u0435 \u0441\u043E\u0445\u0440\u0430\u043D\u0435\u043D\u043E.",
      OAUTH_WORKSPACE_INVALID_TOKEN: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 \u0442\u043E\u043A\u0435\u043D \u0440\u0430\u0431\u043E\u0447\u0435\u0433\u043E \u043F\u0440\u043E\u0441\u0442\u0440\u0430\u043D\u0441\u0442\u0432\u0430 Codex",
      OAUTH_WORKSPACE_INVALID_ACCOUNTS: "OpenAI \u0432\u0435\u0440\u043D\u0443\u043B \u043D\u0435\u043F\u043E\u0434\u0434\u0435\u0440\u0436\u0438\u0432\u0430\u0435\u043C\u044B\u0439 \u0441\u043F\u0438\u0441\u043E\u043A \u0440\u0430\u0431\u043E\u0447\u0438\u0445 \u043F\u0440\u043E\u0441\u0442\u0440\u0430\u043D\u0441\u0442\u0432",
      OAUTH_WORKSPACE_NO_ELIGIBLE_ACCOUNT: "\u041D\u0435\u0442 \u0440\u0430\u0431\u043E\u0447\u0435\u0433\u043E \u043F\u0440\u043E\u0441\u0442\u0440\u0430\u043D\u0441\u0442\u0432\u0430, \u0434\u043E\u0441\u0442\u0443\u043F\u043D\u043E\u0433\u043E \u0434\u043B\u044F \u0432\u0445\u043E\u0434\u0430 Codex \u0441 \u044D\u0442\u043E\u0439 \u0441\u0435\u0441\u0441\u0438\u0435\u0439",
      OAUTH_WORKSPACE_WRONG_GRANT: "\u042D\u0442\u043E\u0442 grant \u043D\u0435 \u043F\u043E\u0434\u0445\u043E\u0434\u0438\u0442 \u0434\u043B\u044F Codex. \u0422\u0440\u0435\u0431\u0443\u0435\u0442\u0441\u044F \u043D\u043E\u0432\u044B\u0439 \u0432\u0445\u043E\u0434 \u0447\u0435\u0440\u0435\u0437 dsh-codex.",
      OAUTH_WORKSPACE_INCOMPLETE_GRANT: "OpenAI \u0432\u0435\u0440\u043D\u0443\u043B \u043D\u0435\u043F\u043E\u043B\u043D\u0443\u044E \u0430\u0432\u0442\u043E\u0440\u0438\u0437\u0430\u0446\u0438\u044E Codex",
      OAUTH_WORKSPACE_MISSING_USER: "\u0412 \u0430\u0432\u0442\u043E\u0440\u0438\u0437\u0430\u0446\u0438\u0438 Codex \u043D\u0435\u0442 \u0434\u0430\u043D\u043D\u044B\u0445 \u0434\u043B\u044F \u0431\u0435\u0437\u043E\u043F\u0430\u0441\u043D\u043E\u0439 \u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0438 \u043F\u043E\u043B\u044C\u0437\u043E\u0432\u0430\u0442\u0435\u043B\u044F",
      OAUTH_WORKSPACE_IDENTITY_MISMATCH: "\u0412\u044B\u0431\u0440\u0430\u043D\u043D\u043E\u0435 \u0440\u0430\u0431\u043E\u0447\u0435\u0435 \u043F\u0440\u043E\u0441\u0442\u0440\u0430\u043D\u0441\u0442\u0432\u043E \u0438\u043B\u0438 \u043F\u043E\u043B\u044C\u0437\u043E\u0432\u0430\u0442\u0435\u043B\u044C \u043D\u0435 \u0441\u043E\u0432\u043F\u0430\u043B\u0438 \u0441 \u043D\u043E\u0432\u044B\u043C \u0442\u043E\u043A\u0435\u043D\u043E\u043C; \u0441\u043E\u0445\u0440\u0430\u043D\u0435\u043D\u0438\u0435 \u043E\u0441\u0442\u0430\u043D\u043E\u0432\u043B\u0435\u043D\u043E",
      OAUTH_WORKSPACE_INVALID_PREVIOUS: "\u041F\u0440\u0435\u0434\u044B\u0434\u0443\u0449\u0430\u044F \u0430\u0432\u0442\u043E\u0440\u0438\u0437\u0430\u0446\u0438\u044F \u0440\u0430\u0431\u043E\u0447\u0435\u0433\u043E \u043F\u0440\u043E\u0441\u0442\u0440\u0430\u043D\u0441\u0442\u0432\u0430 \u043D\u0435\u0441\u043E\u0432\u043C\u0435\u0441\u0442\u0438\u043C\u0430; \u0442\u0440\u0435\u0431\u0443\u0435\u0442\u0441\u044F \u043F\u043E\u0432\u0442\u043E\u0440\u043D\u044B\u0439 \u0432\u0445\u043E\u0434",
      OAUTH_WORKSPACE_INVALID_EXPIRY: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 \u0441\u0440\u043E\u043A \u0434\u0435\u0439\u0441\u0442\u0432\u0438\u044F \u0442\u043E\u043A\u0435\u043D\u0430 \u0440\u0430\u0431\u043E\u0447\u0435\u0433\u043E \u043F\u0440\u043E\u0441\u0442\u0440\u0430\u043D\u0441\u0442\u0432\u0430",
      OAUTH_WORKSPACE_INVALID_RESPONSE: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 \u043E\u0442\u0432\u0435\u0442 \u0432\u044B\u0431\u043E\u0440\u0430 \u0440\u0430\u0431\u043E\u0447\u0435\u0433\u043E \u043F\u0440\u043E\u0441\u0442\u0440\u0430\u043D\u0441\u0442\u0432\u0430",
      OAUTH_WORKSPACE_PREVIOUS_UNAVAILABLE: "\u041F\u0440\u0435\u0436\u043D\u0435\u0435 \u0440\u0430\u0431\u043E\u0447\u0435\u0435 \u043F\u0440\u043E\u0441\u0442\u0440\u0430\u043D\u0441\u0442\u0432\u043E \u0431\u043E\u043B\u044C\u0448\u0435 \u043D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u043D\u043E. \u0414\u0440\u0443\u0433\u043E\u0439 \u0430\u043A\u043A\u0430\u0443\u043D\u0442 \u0430\u0432\u0442\u043E\u043C\u0430\u0442\u0438\u0447\u0435\u0441\u043A\u0438 \u043D\u0435 \u0432\u044B\u0431\u0440\u0430\u043D.",
      OAUTH_WORKSPACE_SELECTION_REQUIRED: "\u0422\u0440\u0435\u0431\u0443\u0435\u0442\u0441\u044F \u0432\u044B\u0431\u0440\u0430\u0442\u044C \u0440\u0430\u0431\u043E\u0447\u0435\u0435 \u043F\u0440\u043E\u0441\u0442\u0440\u0430\u043D\u0441\u0442\u0432\u043E \u0432 \u043D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0430\u0445 \u0430\u043A\u043A\u0430\u0443\u043D\u0442\u0430",
      OAUTH_WORKSPACE_INVALID_SELECTION: "\u0412\u044B\u0431\u043E\u0440 \u0440\u0430\u0431\u043E\u0447\u0435\u0433\u043E \u043F\u0440\u043E\u0441\u0442\u0440\u0430\u043D\u0441\u0442\u0432\u0430 \u043D\u0435 \u0441\u043E\u043E\u0442\u0432\u0435\u0442\u0441\u0442\u0432\u0443\u0435\u0442 \u043F\u0440\u0435\u0434\u043B\u043E\u0436\u0435\u043D\u043D\u043E\u043C\u0443 \u0441\u043F\u0438\u0441\u043A\u0443",
      OAUTH_CHATGPT_INVALID_CLIENT: "OpenAI \u043D\u0435 \u0432\u0435\u0440\u043D\u0443\u043B \u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 \u0438\u0434\u0435\u043D\u0442\u0438\u0444\u0438\u043A\u0430\u0442\u043E\u0440 OAuth-\u043A\u043B\u0438\u0435\u043D\u0442\u0430",
      OAUTH_CHATGPT_INVALID_RESPONSE: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 \u043E\u0442\u0432\u0435\u0442 Sign in with ChatGPT",
      OAUTH_CHATGPT_MISSING_ACCESS: "OpenAI \u043D\u0435 \u0432\u0435\u0440\u043D\u0443\u043B access token ChatGPT",
      OAUTH_CHATGPT_MISSING_REFRESH: "OpenAI \u043D\u0435 \u0432\u0435\u0440\u043D\u0443\u043B refresh token ChatGPT",
      OAUTH_CHATGPT_MISSING_SCOPE: "OpenAI \u043D\u0435 \u0432\u0435\u0440\u043D\u0443\u043B \u0440\u0430\u0437\u0440\u0435\u0448\u0435\u043D\u0438\u044F OAuth",
      OAUTH_CHATGPT_MISSING_DIRECT_SCOPE: "OpenAI \u043D\u0435 \u043F\u0440\u0435\u0434\u043E\u0441\u0442\u0430\u0432\u0438\u043B \u0440\u0430\u0437\u0440\u0435\u0448\u0435\u043D\u0438\u0435 chatgpt.tokens.use.direct",
      OAUTH_CHATGPT_MISSING_ID: "OpenAI \u043D\u0435 \u0432\u0435\u0440\u043D\u0443\u043B \u043E\u0431\u044F\u0437\u0430\u0442\u0435\u043B\u044C\u043D\u044B\u0439 ID token \u043F\u0440\u0438 \u0432\u0445\u043E\u0434\u0435 ChatGPT",
      OAUTH_CHATGPT_INVALID_EXPIRY: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 \u0441\u0440\u043E\u043A \u0434\u0435\u0439\u0441\u0442\u0432\u0438\u044F \u0442\u043E\u043A\u0435\u043D\u0430 ChatGPT",
      OAUTH_CHATGPT_INVALID_DEVICE: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 \u0438\u0434\u0435\u043D\u0442\u0438\u0444\u0438\u043A\u0430\u0442\u043E\u0440 \u0443\u0441\u0442\u0430\u043D\u043E\u0432\u043A\u0438 OAuth",
      OAUTH_CHATGPT_INVALID_STORED_GRANT: "\u0421\u043E\u0445\u0440\u0430\u043D\u0451\u043D\u043D\u0430\u044F \u0430\u0432\u0442\u043E\u0440\u0438\u0437\u0430\u0446\u0438\u044F ChatGPT \u043D\u0435\u0441\u043E\u0432\u043C\u0435\u0441\u0442\u0438\u043C\u0430; \u0442\u0440\u0435\u0431\u0443\u0435\u0442\u0441\u044F \u043D\u043E\u0432\u044B\u0439 \u0432\u0445\u043E\u0434",
      OAUTH_TOKEN_INVALID_RESPONSE: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 \u0444\u043E\u0440\u043C\u0430\u0442 \u043E\u0442\u0432\u0435\u0442\u0430 \u0430\u0432\u0442\u043E\u0440\u0438\u0437\u0430\u0446\u0438\u0438",
      OAUTH_TOKEN_MISSING_ACCESS: "OpenAI \u043D\u0435 \u0432\u0435\u0440\u043D\u0443\u043B access token",
      OAUTH_TOKEN_INVALID_ACCESS: "OpenAI \u0432\u0435\u0440\u043D\u0443\u043B \u043D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 access token",
      OAUTH_TOKEN_MISSING_REFRESH: "OpenAI \u043D\u0435 \u0432\u0435\u0440\u043D\u0443\u043B refresh token \u043F\u0440\u0438 \u0432\u0445\u043E\u0434\u0435",
      OAUTH_TOKEN_INVALID_REFRESH: "OpenAI \u0432\u0435\u0440\u043D\u0443\u043B \u043D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 refresh token",
      OAUTH_TOKEN_INVALID_ID: "OpenAI \u0432\u0435\u0440\u043D\u0443\u043B \u043D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 ID token",
      OAUTH_TOKEN_MISSING_ACCOUNT: "\u0412 \u043E\u0442\u0432\u0435\u0442\u0435 OpenAI \u043E\u0442\u0441\u0443\u0442\u0441\u0442\u0432\u0443\u0435\u0442 \u0438\u0434\u0435\u043D\u0442\u0438\u0444\u0438\u043A\u0430\u0442\u043E\u0440 \u0430\u043A\u043A\u0430\u0443\u043D\u0442\u0430",
      OAUTH_TOKEN_ACCOUNT_MISMATCH: "\u0418\u0434\u0435\u043D\u0442\u0438\u0444\u0438\u043A\u0430\u0442\u043E\u0440\u044B \u0430\u043A\u043A\u0430\u0443\u043D\u0442\u043E\u0432 \u0432 \u0442\u043E\u043A\u0435\u043D\u0430\u0445 \u043D\u0435 \u0441\u043E\u0432\u043F\u0430\u043B\u0438; \u0441\u043E\u0445\u0440\u0430\u043D\u0435\u043D\u0438\u0435 \u043E\u0441\u0442\u0430\u043D\u043E\u0432\u043B\u0435\u043D\u043E",
      OAUTH_TOKEN_INVALID_EXPIRY: "OpenAI \u0432\u0435\u0440\u043D\u0443\u043B \u043D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 \u0441\u0440\u043E\u043A \u0434\u0435\u0439\u0441\u0442\u0432\u0438\u044F \u0442\u043E\u043A\u0435\u043D\u0430"
    };
    if (Object.hasOwn(tokenFailures, current.code)) {
      const hints = {};
      for (const key of ["hasIdToken", "idHasAccount", "accessHasAuthNamespace", "accessHasAccount"]) {
        const value = current.hints?.[key] ?? current.identityHints?.[key];
        if (typeof value === "boolean") hints[key] = value;
      }
      if (current.code === "OAUTH_WORKSPACE_NO_ELIGIBLE_ACCOUNT") {
        for (const key of ["workspaceCount", "accessDenied", "deactivated", "unsupportedRouting", "accessFlagAbsent", "routingOverrideRejected", "backendOriginRejected", "fedramp"]) {
          const value = current.hints?.[key];
          if (Number.isInteger(value) && value >= 0 && value <= 200) hints[key] = value;
        }
      }
      return { code: current.code, stage: current.phase === "refresh" ? "token-refresh" : current.phase === "exchange" ? "token-exchange" : safeStage, message: current.code === "OAUTH_WORKSPACE_NO_ELIGIBLE_ACCOUNT" && hints.unsupportedRouting > 0 && hints.accessDenied === 0 && hints.deactivated === 0 ? "\u0420\u0430\u0431\u043E\u0447\u0435\u0435 \u043F\u0440\u043E\u0441\u0442\u0440\u0430\u043D\u0441\u0442\u0432\u043E \u043D\u0430\u0439\u0434\u0435\u043D\u043E, \u043D\u043E \u0435\u0433\u043E \u043C\u0430\u0440\u0448\u0440\u0443\u0442\u0438\u0437\u0430\u0446\u0438\u044F \u043F\u043E\u043A\u0430 \u043D\u0435 \u043F\u043E\u0434\u0434\u0435\u0440\u0436\u0438\u0432\u0430\u0435\u0442\u0441\u044F \u043F\u043B\u0430\u0433\u0438\u043D\u043E\u043C. \u042D\u0442\u043E \u043D\u0435 \u043E\u0442\u043A\u0430\u0437 \u0432 \u0434\u043E\u0441\u0442\u0443\u043F\u0435 \u043A \u0430\u043A\u043A\u0430\u0443\u043D\u0442\u0443." : tokenFailures[current.code], ...Object.keys(hints).length ? { hints } : {} };
    }
    if (["OAUTH_CHATGPT_TOKEN_HTTP", "OAUTH_WORKSPACE_HTTP"].includes(current.code) && Number.isInteger(current.status) && current.status >= 100 && current.status <= 599) return { code: `OAUTH_HTTP_${current.status}`, stage: safeStage, message: `OpenAI \u043E\u0442\u043A\u043B\u043E\u043D\u0438\u043B \u0437\u0430\u043F\u0440\u043E\u0441 \u0430\u0432\u0442\u043E\u0440\u0438\u0437\u0430\u0446\u0438\u0438 (HTTP ${current.status}, \u044D\u0442\u0430\u043F: ${safeStage}).` };
    const message = typeof current.message === "string" ? current.message : "";
    const quotaStatus = /^Codex quota request failed \(HTTP (\d{3})\)$/.exec(message);
    if (quotaStatus) return { code: `NATIVE_QUOTA_HTTP_${quotaStatus[1]}`, stage: "quota-verification", message: `OpenAI \u043E\u0442\u043A\u043B\u043E\u043D\u0438\u043B \u0447\u0442\u0435\u043D\u0438\u0435 \u043A\u0432\u043E\u0442 Codex (HTTP ${quotaStatus[1]}). \u041F\u0440\u0435\u0436\u043D\u0435\u0435 \u043F\u043E\u0434\u043A\u043B\u044E\u0447\u0435\u043D\u0438\u0435 \u0441\u043E\u0445\u0440\u0430\u043D\u0435\u043D\u043E.` };
    const status = /^OpenAI Codex (device code request|device authorization|token exchange|token refresh) failed \((\d{3})(?::[^)]*)?\)$/.exec(message);
    if (status) {
      const stagesByMessage = { "device code request": "device-code", "device authorization": "authorization", "token exchange": "token-exchange", "token refresh": "token-refresh" };
      const actualStage = stagesByMessage[status[1]];
      return { code: `OAUTH_HTTP_${status[2]}`, stage: actualStage, message: `OpenAI \u043E\u0442\u043A\u043B\u043E\u043D\u0438\u043B \u0432\u0445\u043E\u0434 (HTTP ${status[2]}, \u044D\u0442\u0430\u043F: ${actualStage}). \u041F\u043E\u0432\u0442\u043E\u0440\u0438\u0442\u0435 \u0432\u0445\u043E\u0434; \u043E\u0441\u043D\u043E\u0432\u043D\u043E\u0439 \u0430\u043A\u043A\u0430\u0443\u043D\u0442 \u043D\u0435 \u0438\u0437\u043C\u0435\u043D\u0451\u043D.` };
    }
    if (current.code === "EADDRINUSE" || current.code === "OAUTH_CALLBACK_PORT_IN_USE") return { code: "OAUTH_CALLBACK_BUSY", stage: "browser-authorization", message: "\u041F\u043E\u0440\u0442 \u0432\u0445\u043E\u0434\u0430 1455 \u0437\u0430\u043D\u044F\u0442. \u0417\u0430\u0432\u0435\u0440\u0448\u0438\u0442\u0435 \u0438\u043B\u0438 \u043E\u0442\u043C\u0435\u043D\u0438\u0442\u0435 \u0434\u0440\u0443\u0433\u043E\u0439 \u0431\u0440\u0430\u0443\u0437\u0435\u0440\u043D\u044B\u0439 \u0432\u0445\u043E\u0434, \u0437\u0430\u0442\u0435\u043C \u043F\u043E\u0432\u0442\u043E\u0440\u0438\u0442\u0435. \u0423\u0436\u0435 \u043F\u043E\u0434\u043A\u043B\u044E\u0447\u0451\u043D\u043D\u044B\u0435 \u0430\u043A\u043A\u0430\u0443\u043D\u0442\u044B \u043C\u043E\u0433\u0443\u0442 \u0440\u0430\u0431\u043E\u0442\u0430\u0442\u044C \u043F\u0430\u0440\u0430\u043B\u043B\u0435\u043B\u044C\u043D\u043E." };
    if (current.code === "OAUTH_CALLBACK_UNAVAILABLE") return { code: current.code, stage: "browser-authorization", message: "\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u043E\u0442\u043A\u0440\u044B\u0442\u044C \u043B\u043E\u043A\u0430\u043B\u044C\u043D\u044B\u0439 callback \u0434\u043B\u044F \u0432\u0445\u043E\u0434\u0430. \u041F\u0440\u043E\u0432\u0435\u0440\u044C\u0442\u0435 \u0434\u043E\u0441\u0442\u0443\u043F\u043D\u043E\u0441\u0442\u044C \u043F\u043E\u0440\u0442\u0430 1455." };
    if (current.code === "OAUTH_CALLBACK_REJECTED") return { code: current.code, stage: "browser-authorization", message: "OpenAI \u043E\u0442\u043A\u043B\u043E\u043D\u0438\u043B \u0431\u0440\u0430\u0443\u0437\u0435\u0440\u043D\u0443\u044E \u0430\u0432\u0442\u043E\u0440\u0438\u0437\u0430\u0446\u0438\u044E. \u041E\u0442\u043A\u0440\u043E\u0439\u0442\u0435 \u043D\u043E\u0432\u0443\u044E \u0441\u0441\u044B\u043B\u043A\u0443 \u0438 \u0437\u0430\u0432\u0435\u0440\u0448\u0438\u0442\u0435 \u0432\u0445\u043E\u0434 \u0432 \u043D\u0443\u0436\u043D\u044B\u0439 \u0430\u043A\u043A\u0430\u0443\u043D\u0442." };
    if (message === "already signed in") return { code: "ALREADY_SIGNED_IN", stage: safeStage, message: "\u042D\u0442\u043E\u0442 \u0441\u043B\u043E\u0442 \u0443\u0436\u0435 \u043F\u043E\u0434\u043A\u043B\u044E\u0447\u0451\u043D. \u0421\u043D\u0430\u0447\u0430\u043B\u0430 \u0432\u044B\u0439\u0434\u0438\u0442\u0435 \u0438\u0437 \u043D\u0435\u0433\u043E, \u0435\u0441\u043B\u0438 \u0445\u043E\u0442\u0438\u0442\u0435 \u0437\u0430\u043C\u0435\u043D\u0438\u0442\u044C \u0430\u043A\u043A\u0430\u0443\u043D\u0442." };
    if (["EACCES", "EPERM", "EROFS"].includes(current.code)) return { code: "CREDENTIAL_STORAGE_DENIED", stage: "credential-save", message: "DSH \u043D\u0435 \u0441\u043C\u043E\u0433 \u0441\u043E\u0445\u0440\u0430\u043D\u0438\u0442\u044C \u0430\u0432\u0442\u043E\u0440\u0438\u0437\u0430\u0446\u0438\u044E: \u043D\u0435\u0442 \u0434\u043E\u0441\u0442\u0443\u043F\u0430 \u043A \u0445\u0440\u0430\u043D\u0438\u043B\u0438\u0449\u0443 \u0443\u0447\u0451\u0442\u043D\u044B\u0445 \u0434\u0430\u043D\u043D\u044B\u0445." };
    if (["ENOTFOUND", "ECONNRESET", "ETIMEDOUT", "ECONNREFUSED", "UND_ERR_CONNECT_TIMEOUT"].includes(current.code) || message === "fetch failed") return { code: "OAUTH_NETWORK", stage: safeStage, message: `\u041E\u0448\u0438\u0431\u043A\u0430 \u0441\u0435\u0442\u0438 \u043F\u0440\u0438 \u0432\u0445\u043E\u0434\u0435 (${safeStage}). \u041F\u0440\u043E\u0432\u0435\u0440\u044C\u0442\u0435 \u043F\u0440\u043E\u043A\u0441\u0438/\u0434\u043E\u0441\u0442\u0443\u043F \u043A auth.openai.com \u0438 \u043F\u043E\u0432\u0442\u043E\u0440\u0438\u0442\u0435 \u0432\u0445\u043E\u0434.` };
    if (/^OpenAI Codex token refresh (missing (access_token|refresh_token|id_token)|returned (invalid JSON|invalid fields|invalid expiry|inconsistent account identity))$/.test(message)) return { code: "OAUTH_INVALID_REFRESH", stage: "token-refresh", message: "OpenAI \u0432\u0435\u0440\u043D\u0443\u043B \u043D\u0435\u043F\u043E\u043B\u043D\u0443\u044E \u0438\u043B\u0438 \u043D\u0435\u0441\u043E\u0432\u043C\u0435\u0441\u0442\u0438\u043C\u0443\u044E \u0430\u0432\u0442\u043E\u0440\u0438\u0437\u0430\u0446\u0438\u044E \u043F\u0440\u0438 \u043E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u0438\u0438 \u0442\u043E\u043A\u0435\u043D\u0430. \u041F\u043E\u0432\u0442\u043E\u0440\u0438\u0442\u0435 \u0432\u0445\u043E\u0434." };
    if (/^(Invalid|Incomplete|Unsupported).*Codex (OAuth credential|credential)/.test(message)) return { code: "OAUTH_INVALID_CREDENTIAL", stage: "credential-save", message: "\u0410\u0432\u0442\u043E\u0440\u0438\u0437\u0430\u0446\u0438\u044F \u043F\u043E\u043B\u0443\u0447\u0435\u043D\u0430, \u043D\u043E \u0435\u0451 \u0444\u043E\u0440\u043C\u0430\u0442 \u043D\u0435 \u043F\u0440\u043E\u0448\u0451\u043B \u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0443 \u043F\u0435\u0440\u0435\u0434 \u0441\u043E\u0445\u0440\u0430\u043D\u0435\u043D\u0438\u0435\u043C." };
  }
  return { code: "OAUTH_FAILED", stage: safeStage, message: `\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0437\u0430\u0432\u0435\u0440\u0448\u0438\u0442\u044C \u0432\u0445\u043E\u0434 (${safeStage}). \u0410\u0432\u0442\u043E\u0440\u0438\u0437\u0430\u0446\u0438\u044F \u043E\u0441\u043D\u043E\u0432\u043D\u043E\u0433\u043E \u0430\u043A\u043A\u0430\u0443\u043D\u0442\u0430 \u043D\u0435 \u0438\u0437\u043C\u0435\u043D\u0435\u043D\u0430.` };
}
function loginStage(url, init) {
  const value = String(url);
  if (value === "https://chatgpt.com/backend-api/wham/accounts/check") return "workspace-discovery";
  if (value === "https://chatgpt.com/backend-api/accounts/switch-workspace-token") return "workspace-exchange";
  if (value === "https://auth.openai.com/api/accounts/deviceauth/usercode") return "device-code";
  if (value === "https://auth.openai.com/api/accounts/deviceauth/token") return "authorization";
  if (value === "https://auth.openai.com/oauth/token" || value === "https://auth.openai.com/api/accounts/oauth/token") {
    const grant = init?.body instanceof URLSearchParams ? init.body.get("grant_type") : void 0;
    return grant === "refresh_token" ? "token-refresh" : "token-exchange";
  }
  return void 0;
}

// src/accounts.js
var DEFAULT_ACCOUNTS = [2, 3, 4].map((n) => ({ id: `account-${n}`, label: `Codex ${n}` }));
function validateAccounts(accounts) {
  if (!Array.isArray(accounts) || accounts.length < 1 || accounts.length > 12) throw new Error("Configure 1\u201312 additional accounts");
  const seen = /* @__PURE__ */ new Set();
  return accounts.map((account2) => {
    if (!account2 || !/^[a-z][a-z0-9-]{0,39}$/.test(account2.id) || seen.has(account2.id)) throw new Error("Account ids must be unique lowercase identifiers");
    if (typeof account2.label !== "string" || !account2.label.trim() || account2.label.length > 60) throw new Error("Account label must contain 1\u201360 characters");
    seen.add(account2.id);
    return { id: account2.id, label: account2.label.trim(), provider: `codex-${account2.id}` };
  });
}
function validChallenge(event) {
  if (event.type === "auth_url") {
    const url2 = new URL(event.url);
    if (url2.protocol !== "https:" || url2.hostname !== "auth.openai.com" || url2.username || url2.password || url2.port && url2.port !== "443") throw new Error("Invalid OpenAI browser challenge");
    return { method: "browser", url: url2.href };
  }
  if (event.type !== "device_code") return void 0;
  const url = new URL(event.verificationUri);
  if (url.protocol !== "https:" || url.hostname !== "auth.openai.com" || url.username || url.password || url.port && url.port !== "443" || typeof event.userCode !== "string" || !/^[A-Za-z0-9-]{3,40}$/.test(event.userCode)) throw new Error("Invalid OpenAI device challenge");
  return { verificationUri: url.href, userCode: event.userCode };
}
var AccountManager = class {
  constructor(accounts, { createStore, login, readUsage, innerProvider = INNER_PROVIDER, authMode = "codex", challengeTimeoutMs = 3e4, loginTimeoutMs = 16 * 6e4 }) {
    this.login = login;
    this.readUsage = readUsage;
    this.innerProvider = innerProvider;
    this.authMode = authMode;
    this.challengeTimeoutMs = challengeTimeoutMs;
    this.loginTimeoutMs = loginTimeoutMs;
    this.disposed = false;
    this.accounts = new Map(validateAccounts(accounts).map((meta) => [meta.id, { ...meta, store: createStore(meta.id), generation: 0, operation: void 0, error: void 0, usageCache: void 0 }]));
  }
  get(id) {
    const entry = this.accounts.get(id);
    if (!entry) throw new Error("Unknown account");
    return entry;
  }
  async status(id, includeChallenge = true) {
    const entry = this.get(id);
    const credential = await entry.store.read(this.innerProvider);
    return {
      id: entry.id,
      label: entry.label,
      provider: entry.provider,
      authMode: this.authMode,
      revision: entry.generation,
      status: entry.operation ? "signing-in" : entry.rollbackOwner ? "error" : credential ? "signed-in" : entry.error ? "error" : "signed-out",
      ...typeof credential?.email === "string" ? { email: credential.email } : {},
      ...entry.error ? { error: entry.error, errorCode: entry.errorCode, stage: entry.stage, ...entry.errorHints ? { identityHints: entry.errorHints } : {} } : {},
      ...includeChallenge && entry.operation?.challenge ? { challenge: entry.operation.challenge } : {},
      ...entry.usageCache?.value ? { usage: entry.usageCache.value } : {}
    };
  }
  async list(includeChallenge = true) {
    return { accounts: await Promise.all([...this.accounts.keys()].map((id) => this.status(id, includeChallenge))), originalProvider: INNER_PROVIDER, version: "0.3.4" };
  }
  async signIn(id, method = this.authMode === "chatgpt" ? "browser" : "device_code") {
    if (this.authMode === "chatgpt" && method !== "browser") throw new Error("Use Sign in with ChatGPT");
    if (!["browser", "device_code"].includes(method)) throw new Error("Unsupported sign-in method");
    if (this.disposed) throw new Error("Account manager stopped");
    const entry = this.get(id);
    if (entry.transition || entry.rollbackFailed) throw new Error("Account operation in progress");
    if (entry.operation) {
      if (entry.operation.method !== method) throw new Error("Cancel the pending sign-in before changing method");
      return entry.operation.challengePromise;
    }
    if (method === "browser" && [...this.accounts.values()].some((account2) => account2.operation?.method === "browser")) throw new Error("Complete or cancel the other browser sign-in first");
    const controller = new AbortController();
    let resolveChallenge, rejectChallenge;
    const challengePromise = new Promise((resolve, reject) => {
      resolveChallenge = resolve;
      rejectChallenge = reject;
    });
    challengePromise.catch(() => {
    });
    const op = { id: randomUUID2(), newLogin: false, controller, method, challengePromise, challenge: void 0, done: void 0 };
    entry.generation++;
    entry.usageCache = void 0;
    entry.operation = op;
    entry.error = void 0;
    entry.errorCode = void 0;
    entry.errorHints = void 0;
    entry.stage = method === "browser" ? "browser-authorization" : "device-code";
    const challengeTimer = setTimeout(() => controller.abort(new Error("challenge timeout")), this.challengeTimeoutMs);
    const loginTimer = setTimeout(() => controller.abort(new Error("login timeout")), this.loginTimeoutMs);
    challengeTimer.unref?.();
    loginTimer.unref?.();
    controller.signal.addEventListener("abort", () => rejectChallenge(new Error("Sign-in cancelled or timed out")), { once: true });
    const store = entry.store;
    const gatedStore = {
      read: (provider) => store.read(provider),
      list: () => store.list(),
      delete: () => {
        throw new Error("Login cannot delete credentials");
      },
      modify: async (provider, fn) => {
        const result = await store.modify(provider, async (current) => {
          controller.signal.throwIfAborted();
          entry.stage = "credential-save";
          const next = await fn(current);
          controller.signal.throwIfAborted();
          return next;
        }, { owner: op.id });
        controller.signal.throwIfAborted();
        return result;
      }
    };
    op.done = Promise.resolve().then(async () => {
      if (await store.read(this.innerProvider)) throw new Error("already signed in");
      op.newLogin = true;
      controller.signal.throwIfAborted();
      await this.login({
        signal: controller.signal,
        prompt: async (prompt) => {
          if (prompt.type === "select" && Array.isArray(prompt.options) && prompt.options.length && prompt.options.every((option) => typeof option.id === "string" && option.id.startsWith("workspace:"))) {
            controller.signal.throwIfAborted();
            if (prompt.options.length > 200 || prompt.options.some((option) => typeof option.label !== "string" || option.id.length > 300)) throw new Error("Invalid workspace choices");
            const options = prompt.options.map((option) => ({ id: option.id, label: option.label.slice(0, 160) }));
            entry.stage = "workspace-selection";
            op.challenge = { method: "workspace", options, attemptId: op.id };
            return new Promise((resolve, reject) => {
              const abort = () => reject(controller.signal.reason);
              controller.signal.addEventListener("abort", abort, { once: true });
              op.workspace = { options, resolve(choice) {
                controller.signal.removeEventListener("abort", abort);
                op.workspace = void 0;
                op.challenge = { method: "workspace", options, attemptId: op.id, submitted: true };
                resolve(choice);
              } };
            });
          }
          if (prompt.type === "select") return method;
          if (method === "browser" && prompt.type === "manual_code") {
            const signal = prompt.signal ?? controller.signal;
            signal.throwIfAborted();
            return new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
          }
          throw new Error("Interactive OAuth prompt not supported");
        },
        notify: (event) => {
          if (controller.signal.aborted) return;
          if (event.type === "account-login-stage") {
            if (["device-code", "authorization", "token-exchange", "token-refresh", "workspace-discovery", "workspace-exchange", "quota-verification"].includes(event.stage)) entry.stage = event.stage;
            return;
          }
          const challenge = validChallenge(event);
          if (!challenge) return;
          op.challenge = challenge;
          clearTimeout(challengeTimer);
          resolveChallenge(challenge);
        }
      }, gatedStore);
      controller.signal.throwIfAborted();
      if (!op.challenge) throw new Error("Missing authorization challenge");
      entry.usageCache = void 0;
    }).catch(async (error) => {
      if (op.newLogin) {
        try {
          await store.clearOwned(this.innerProvider, op.id);
        } catch {
          entry.rollbackFailed = true;
          entry.rollbackOwner = op.id;
        }
      }
      const failure2 = entry.rollbackFailed ? { code: "OAUTH_ROLLBACK_FAILED", stage: "credential-save", message: "\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0431\u0435\u0437\u043E\u043F\u0430\u0441\u043D\u043E \u043E\u0442\u043C\u0435\u043D\u0438\u0442\u044C \u0441\u043E\u0445\u0440\u0430\u043D\u0435\u043D\u0438\u0435 \u0432\u0445\u043E\u0434\u0430. \u041F\u043E\u0432\u0442\u043E\u0440\u0438\u0442\u0435 \u043E\u0442\u043C\u0435\u043D\u0443 \u0438\u043B\u0438 \u0432\u044B\u0445\u043E\u0434 \u0438\u0437 \u0430\u043A\u043A\u0430\u0443\u043D\u0442\u0430." } : controller.signal.aborted ? { code: "OAUTH_CANCELLED", stage: entry.stage, message: "\u0412\u0445\u043E\u0434 \u043E\u0442\u043C\u0435\u043D\u0451\u043D \u0438\u043B\u0438 \u0438\u0441\u0442\u0435\u043A\u043B\u043E \u0432\u0440\u0435\u043C\u044F \u043E\u0436\u0438\u0434\u0430\u043D\u0438\u044F. \u041F\u043E\u0432\u0442\u043E\u0440\u0438\u0442\u0435 \u0432\u0445\u043E\u0434." } : authFailure(error, entry.stage);
      entry.errorCode = failure2.code;
      entry.stage = failure2.stage;
      entry.errorHints = failure2.hints;
      entry.error = `${failure2.message} [${failure2.code}]`;
      rejectChallenge(new Error(entry.error));
    }).finally(() => {
      clearTimeout(challengeTimer);
      clearTimeout(loginTimer);
      if (entry.operation === op) entry.operation = void 0;
    });
    return challengePromise;
  }
  async selectWorkspace(id, choice, attemptId) {
    const operation = this.get(id).operation;
    if (!operation?.workspace || operation.controller.signal.aborted || typeof attemptId !== "string" || attemptId !== operation.id || typeof choice !== "string" || !operation.workspace.options.some((option) => option.id === choice)) throw new Error("No matching pending workspace choice");
    operation.workspace.resolve(choice);
    return { ok: true };
  }
  transition(id, removeCredential) {
    const entry = this.get(id);
    const previous = entry.transition ?? Promise.resolve();
    entry.generation++;
    entry.usageCache = void 0;
    entry.operation?.controller.abort();
    const task = previous.catch(() => {
    }).then(async () => {
      const op = entry.operation;
      op?.controller.abort();
      await op?.done;
      if (removeCredential) {
        await entry.store.delete(this.innerProvider);
        entry.usageCache = void 0;
        entry.rollbackFailed = false;
        entry.rollbackOwner = void 0;
      } else if (entry.rollbackFailed) {
        try {
          await entry.store.clearOwned(this.innerProvider, entry.rollbackOwner);
        } catch {
          throw Object.assign(new Error("Could not safely roll back account sign-in. Retry cancel or logout."), { code: "OAUTH_ROLLBACK_FAILED" });
        }
        entry.rollbackFailed = false;
        entry.rollbackOwner = void 0;
      }
      entry.error = void 0;
      return { ok: true };
    });
    const settled = task.finally(() => {
      if (entry.transition === settled) entry.transition = void 0;
    });
    entry.transition = settled;
    return settled;
  }
  cancel(id) {
    return this.transition(id, false);
  }
  logout(id) {
    return this.transition(id, true);
  }
  async usage(id) {
    const entry = this.get(id);
    if (entry.operation || entry.transition || entry.rollbackFailed) throw new Error("Wait for account operation to finish");
    const generation = entry.generation;
    if (!await entry.store.read(this.innerProvider)) throw new Error("Account is signed out");
    if (this.disposed || entry.transition || entry.generation !== generation) throw new Error("Account changed during quota request");
    if (entry.usageCache && Date.now() < entry.usageCache.expires) return entry.usageCache.request;
    const cache = { expires: Date.now() + 15e3, request: void 0, value: void 0 };
    cache.request = this.readUsage(entry.store).then((value) => {
      if (this.disposed || entry.generation !== generation) throw new Error("Account changed during quota request");
      cache.value = value;
      return value;
    }).catch(() => {
      if (entry.usageCache === cache) entry.usageCache = void 0;
      throw new Error("Cannot read quota. Retry or reconnect this account.");
    });
    entry.usageCache = cache;
    return cache.request;
  }
  async dispose() {
    this.disposed = true;
    await Promise.all([...this.accounts.keys()].map((id) => this.cancel(id)));
  }
};

// src/routes.js
var BASE_PATH = "/plugins/dsh-codex-accounts";
var LOOPBACK = /* @__PURE__ */ new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
function trustedRequest(req) {
  if (!LOOPBACK.has(req.socket?.remoteAddress)) return false;
  if (req.headers["sec-fetch-site"] === "cross-site") return false;
  const host = req.headers.host;
  if (typeof host !== "string" || !/^(localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/.test(host)) return false;
  const expected = `${req.socket.encrypted ? "https" : "http"}://${host}`;
  const origin = req.headers.origin;
  if (origin !== void 0 && origin !== expected) return false;
  if (req.method === "POST" && origin === void 0) {
    return req.headers["sec-fetch-site"] === void 0 && req.headers["x-dsh-accounts-action"] === "1" && /^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] ?? "");
  }
  return true;
}
function json(res, code, value) {
  res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  res.end(JSON.stringify(value));
}
async function readSmallJson(req) {
  const type = req.headers["content-type"];
  if (typeof type !== "string" || !/^application\/json(?:\s*;|$)/i.test(type)) throw new Error("JSON required");
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > 2048) throw new Error("Request body too large");
    chunks.push(buffer);
  }
  const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("JSON object required");
  return value;
}
function registerRoutes(ctx, manager, presentation, fastMode) {
  const disposers = [];
  const route = (path, method, operation) => disposers.push(ctx.webServer.register({
    kind: "exact",
    path: BASE_PATH + path,
    handler: async (req, res) => {
      if (!(Array.isArray(method) ? method.includes(req.method) : req.method === method)) return json(res, 405, { error: "Method not allowed" });
      if (!trustedRequest(req)) return json(res, 403, { error: "Only the local same-origin DSH interface may manage accounts" });
      try {
        json(res, 200, await operation(req));
      } catch {
        json(res, 400, { error: "Account operation failed. Refresh status, check your connection and try again." });
      }
    }
  }));
  route("/accounts", "GET", () => manager.list());
  if (presentation) {
    route("/metadata", "GET", () => presentation.metadata());
    for (const id of ["original", ...manager.accounts.keys()]) route(`/accounts/${id}/nickname`, "POST", async (req) => presentation.rename(id, (await readSmallJson(req)).nickname));
  }
  for (const id of manager.accounts.keys()) {
    route(`/accounts/${id}/login`, "POST", () => manager.signIn(id, "device_code"));
    route(`/accounts/${id}/login-browser`, "POST", () => manager.signIn(id, "browser"));
    if (typeof manager.selectWorkspace === "function") route(`/accounts/${id}/workspace`, "POST", async (req) => {
      const body = await readSmallJson(req);
      return manager.selectWorkspace(id, body.choice, body.attemptId);
    });
    route(`/accounts/${id}/cancel`, "POST", () => manager.cancel(id));
    route(`/accounts/${id}/logout`, "POST", () => manager.logout(id));
    route(`/accounts/${id}/usage`, "GET", () => manager.usage(id));
    if (fastMode) route(`/accounts/${id}/fast-mode`, ["GET", "POST"], async (req) => {
      if (req.method === "GET") return fastMode.read(id, new URL(req.url, "http://localhost").searchParams.get("sessionId"));
      const body = await readSmallJson(req);
      return fastMode.set(id, body.sessionId, body.enabled, body.revision);
    });
  }
  return () => {
    for (const dispose of disposers.reverse()) dispose();
  };
}

// src/alias-adapter.ts
import { createModels as createModels5 } from "@earendil-works/pi-ai";
import { resolveRetryPolicy as resolveRetryPolicy2 } from "@deepseek-ai/dsh-llm";
import { PiAiAdapter as PiAiAdapter2 } from "@deepseek-ai/dsh-llm-pi-ai";

// src/chatgpt-oauth.ts
import { createHash as createHash2, randomBytes as randomBytes2 } from "node:crypto";
import { createServer as createServer2 } from "node:http";
import { createModels as createModels4 } from "@earendil-works/pi-ai";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";

// src/chatgpt-token-response.ts
var CHATGPT_DIRECT_SCOPE = "chatgpt.tokens.use.direct";
var CHATGPT_EXPIRY_MARGIN_MS = 3 * 60 * 1e3;
function chatGPTAuthError(code, message, phase) {
  return Object.assign(new Error(message), { code, ...phase === void 0 ? {} : { phase } });
}
function validateChatGPTClientId(value) {
  if (typeof value !== "string" || !value.trim() || /[\u0000-\u001f\u007f]/.test(value) || value === "dynamic_agent_client") {
    throw chatGPTAuthError("OAUTH_CHATGPT_INVALID_CLIENT", "ChatGPT OAuth did not provide a valid issued client ID.");
  }
  return value;
}
function parseChatGPTTokenResponse(raw, clientId, options = {}) {
  const phase = options.initial ? "exchange" : "refresh";
  const fail2 = (suffix, detail) => {
    throw chatGPTAuthError(`OAUTH_CHATGPT_${suffix}`, `ChatGPT OAuth token ${phase} returned ${detail}.`, phase);
  };
  const issuedClientId = validateChatGPTClientId(clientId);
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return fail2("INVALID_RESPONSE", "invalid fields");
  const token = raw;
  const string = (value, suffix, detail) => {
    if (typeof value !== "string" || !value.trim()) return fail2(suffix, detail);
    return value;
  };
  const access = string(token.access_token, "MISSING_ACCESS", "no usable access token");
  const refresh = string(token.refresh_token, "MISSING_REFRESH", "no usable refresh token");
  const scope = string(token.scope, "MISSING_SCOPE", "no scope grant");
  const scopes = [...new Set(scope.trim().split(/\s+/))];
  if (!scopes.includes(CHATGPT_DIRECT_SCOPE)) return fail2("MISSING_DIRECT_SCOPE", "no direct subscription scope");
  if (options.initial) string(token.id_token, "MISSING_ID", "no ID token");
  const now = options.now ?? Date.now();
  if (typeof token.expires_in !== "number" || !Number.isFinite(token.expires_in) || token.expires_in <= 0 || !Number.isFinite(now)) return fail2("INVALID_EXPIRY", "invalid expiry");
  const actualExpires = now + token.expires_in * 1e3;
  const expires = actualExpires - CHATGPT_EXPIRY_MARGIN_MS;
  if (!Number.isFinite(expires) || actualExpires <= now || expires <= 0 || actualExpires > Number.MAX_SAFE_INTEGER) return fail2("INVALID_EXPIRY", "invalid expiry");
  return { type: "oauth", access, refresh, expires, clientId: issuedClientId, scopes };
}

// src/chatgpt-oauth.ts
var CHATGPT_TOKEN_URL = "https://auth.openai.com/api/accounts/oauth/token";
var AUTHORIZE_URL = "https://auth.openai.com/api/accounts/authorize";
var RESOURCE = "https://api.openai.com/v1";
var REDIRECT_URI2 = "http://127.0.0.1:1455/auth/callback";
var UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var SCOPE = `openid profile email offline_access resource.invoke ${CHATGPT_DIRECT_SCOPE}`;
async function requestToken(body, signal, requestFetch) {
  signal.throwIfAborted();
  const response = await requestFetch(CHATGPT_TOKEN_URL, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
    body,
    signal,
    redirect: "error"
  });
  if (!response.ok) {
    throw Object.assign(chatGPTAuthError("OAUTH_CHATGPT_TOKEN_HTTP", "ChatGPT OAuth token request failed."), { status: response.status });
  }
  let token;
  try {
    token = await response.json();
  } catch {
    throw chatGPTAuthError("OAUTH_CHATGPT_INVALID_RESPONSE", "ChatGPT OAuth token response was not valid JSON.");
  }
  signal.throwIfAborted();
  return token;
}
function listenerError2(error) {
  const occupied = typeof error === "object" && error !== null && "code" in error && error.code === "EADDRINUSE";
  return chatGPTAuthError(occupied ? "OAUTH_CALLBACK_PORT_IN_USE" : "OAUTH_CALLBACK_UNAVAILABLE", occupied ? "ChatGPT callback port 1455 is already in use. Finish the other sign-in and retry." : "ChatGPT callback could not start.");
}
async function browserLogin(interaction, options, requestFetch) {
  const deviceId = options?.getDeviceId?.();
  if (typeof deviceId !== "string" || !UUID_PATTERN.test(deviceId)) throw chatGPTAuthError("OAUTH_CHATGPT_INVALID_DEVICE", "ChatGPT sign-in requires a stable installation UUID.");
  const signal = interaction.signal;
  signal.throwIfAborted();
  const verifier = randomBytes2(32).toString("base64url");
  const challenge = createHash2("sha256").update(verifier).digest("base64url");
  const state = randomBytes2(32).toString("base64url");
  const nonce = randomBytes2(32).toString("base64url");
  const authorizationUrl = new URL(AUTHORIZE_URL);
  authorizationUrl.search = new URLSearchParams({
    client_id: "dynamic_agent_client",
    agent_name_hint: options?.agentName ?? "DeepSeek Harness",
    ext_agent_host_id: `urn:uuid:${deviceId.toLowerCase()}`,
    response_type: "code",
    redirect_uri: REDIRECT_URI2,
    resource: RESOURCE,
    scope: SCOPE,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    nonce
  }).toString();
  let resolveCallback;
  let rejectCallback;
  let accepted = false;
  const callback = new Promise((resolve, reject) => {
    resolveCallback = resolve;
    rejectCallback = reject;
  });
  void callback.catch(() => {
  });
  const server = createServer2((req, res) => {
    const reply = (status, message) => {
      res.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", connection: "close", "x-content-type-options": "nosniff" });
      res.end(message);
    };
    let received;
    try {
      received = new URL(req.url ?? "/", REDIRECT_URI2);
    } catch {
      reply(400, "Invalid callback.");
      return;
    }
    const states = received.searchParams.getAll("state");
    if (req.method !== "GET" || req.socket.remoteAddress !== "127.0.0.1" || req.headers.host !== "127.0.0.1:1455" || received.origin !== "http://127.0.0.1:1455" || received.pathname !== "/auth/callback" || states.length !== 1 || states[0] !== state || accepted) {
      reply(400, "Invalid callback.");
      return;
    }
    if (received.searchParams.has("error")) {
      accepted = true;
      reply(400, "ChatGPT authorization was not completed. Return to DSH to retry.");
      rejectCallback(chatGPTAuthError("OAUTH_CALLBACK_REJECTED", "ChatGPT authorization was rejected."));
      return;
    }
    const codes = received.searchParams.getAll("code"), clients = received.searchParams.getAll("client_id");
    if (codes.length !== 1 || !codes[0] || clients.length !== 1) {
      reply(400, "Missing authorization code or issued client ID.");
      return;
    }
    let clientId;
    try {
      clientId = validateChatGPTClientId(clients[0]?.trim());
    } catch {
      reply(400, "Invalid issued client ID.");
      return;
    }
    accepted = true;
    reply(200, "Authorization received. Return to DSH to check the sign-in result.");
    resolveCallback({ code: codes[0], clientId });
  });
  const onAbort = () => rejectCallback(signal.reason);
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    await new Promise((resolve, reject) => {
      const onError = (error) => reject(listenerError2(error));
      server.once("error", onError);
      server.listen(1455, "127.0.0.1", () => {
        server.off("error", onError);
        resolve();
      });
    });
    server.on("error", (error) => rejectCallback(listenerError2(error)));
    signal.throwIfAborted();
    interaction.notify({ type: "auth_url", url: authorizationUrl.href, instructions: "Complete sign-in in your browser, then return to DSH." });
    const { code, clientId } = await callback;
    signal.throwIfAborted();
    interaction.notify({ type: "progress", message: "Exchanging ChatGPT authorization code for tokens..." });
    const token = await requestToken(new URLSearchParams({
      grant_type: "authorization_code",
      client_id: clientId,
      code,
      code_verifier: verifier,
      redirect_uri: REDIRECT_URI2,
      resource: RESOURCE
    }), signal, requestFetch);
    return parseChatGPTTokenResponse(token, clientId, { initial: true });
  } finally {
    signal.removeEventListener("abort", onAbort);
    if (server.listening) {
      const closed = new Promise((resolve) => {
        server.close(() => resolve());
      });
      server.closeAllConnections();
      await closed;
    }
  }
}
function assertModernGrant(credential) {
  const clientId = validateChatGPTClientId(credential.clientId);
  if (credential.type !== "oauth" || !Array.isArray(credential.scopes) || !credential.scopes.every((scope) => typeof scope === "string") || !credential.scopes.includes(CHATGPT_DIRECT_SCOPE) || typeof credential.refresh !== "string" || !credential.refresh.trim() || typeof credential.access !== "string" || !credential.access.trim()) {
    throw chatGPTAuthError("OAUTH_CHATGPT_INVALID_STORED_GRANT", "Reconnect this account using Sign in with ChatGPT.");
  }
  return clientId;
}
async function refreshChatGPTCredential(credential, signal, requestFetch = globalThis.fetch) {
  const clientId = assertModernGrant(credential);
  const token = await requestToken(new URLSearchParams({ grant_type: "refresh_token", client_id: clientId, refresh_token: credential.refresh, resource: RESOURCE }), signal, requestFetch);
  return parseChatGPTTokenResponse(token, clientId);
}
function createChatGPTProvider(requestFetch = globalThis.fetch) {
  const provider = openaiProvider();
  return {
    ...provider,
    auth: {
      ...provider.auth,
      oauth: {
        name: "OpenAI (ChatGPT subscription)",
        isSubscription: true,
        loginLabel: "Sign in with ChatGPT",
        login: (interaction, options) => browserLogin(interaction, options, requestFetch),
        refresh: (credential, signal) => refreshChatGPTCredential(credential, signal, requestFetch),
        async toAuth(credential) {
          assertModernGrant(credential);
          return { apiKey: credential.access };
        }
      }
    }
  };
}

// src/alias-adapter.ts
var MODEL_ORDER = ["gpt-6-astra", "gpt-6-sol", "gpt-6-luna", "gpt-6.1-sol", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna"];
var authContext = { async env() {
  return void 0;
}, async fileExists() {
  return false;
} };
function createAccountAdapter(options) {
  if (!/^codex-[a-z0-9][a-z0-9-]{0,63}$/.test(options.id)) throw new Error("Account provider id must be codex-<stable-id>");
  if (typeof options.label !== "string" || !options.label.trim()) throw new Error("Account provider label is required");
  const upstream = createChatGPTProvider(options.requestFetch);
  const catalogue = upstream.getModels().filter((model) => model.type === "chat" && MODEL_ORDER.includes(model.id)).sort((a, b) => MODEL_ORDER.indexOf(a.id) - MODEL_ORDER.indexOf(b.id));
  const provider = {
    ...upstream,
    getModels: () => catalogue,
    streamSimple(model, context, streamOptions) {
      return upstream.streamSimple(model, context, { ...streamOptions, ...options.requestFetch ? { fetch: options.requestFetch } : {} });
    },
    auth: {
      ...upstream.auth,
      // The generic DSH adapter passes this slot's resolved OAuth bearer as an
      // explicit request credential. No env/API-key discovery is allowed.
      apiKey: { name: "ChatGPT OAuth bearer", async resolve({ credential }) {
        const apiKey = credential?.key;
        return typeof apiKey === "string" && apiKey ? { auth: { apiKey }, source: "OAuth" } : void 0;
      } }
    }
  };
  const auth2 = { credentials: options.credentials, authContext };
  const models = createModels5(auth2);
  models.setProvider(provider);
  const profile = {
    provider: "openai",
    displayName: options.label,
    streamIdleTimeoutMs: 3e5,
    retryPolicy: resolveRetryPolicy2({ mode: "normal", maxRetries: 2 }, "ChatGPT account retry policy"),
    configuredMaxTokens: /* @__PURE__ */ new Map(),
    modelErrors: /* @__PURE__ */ new Map(),
    piProvider: provider
  };
  const profiles = /* @__PURE__ */ new Map([["openai", profile]]);
  const inner = new PiAiAdapter2({
    profiles: () => profiles,
    auth: auth2,
    resolveApiKey: async () => (await models.getAuth("openai"))?.auth.apiKey,
    resolveAttachments: options.resolveAttachments
  });
  return createAliasRouter(inner, options.id, options.label, "openai");
}

// src/tool-isolation.js
var ORIGINAL_ACCOUNT_TOOLS = /* @__PURE__ */ new Set(["web_search", "imagegen"]);
function createToolIsolationGuard(providers, resolveInitiator = () => void 0) {
  const isolatedProviders = new Set(providers);
  return (execution) => {
    if (!ORIGINAL_ACCOUNT_TOOLS.has(execution.name)) return void 0;
    const agent = execution.agent ?? resolveInitiator();
    if (agent === void 0) return void 0;
    const currentProvider = agent.model.current()?.provider;
    const requestProvider2 = agent.session.requestHeader()?.config?.provider;
    if (!isolatedProviders.has(currentProvider) && !isolatedProviders.has(requestProvider2)) return void 0;
    return `${execution.name} is disabled for additional Codex accounts: the installed tool uses the original account. Use the original OpenAI Codex route for this tool; no request was sent.`;
  };
}
function installToolIsolation(ctx, providers) {
  return ctx.tools.guard(createToolIsolationGuard(
    providers,
    () => ctx.get("agents")?.currentInitiator()
  ));
}

// src/nickname.js
function normalizeNickname(value) {
  if (typeof value !== "string") throw new Error("Nickname must be text");
  const result = value.trim().normalize("NFC");
  if ([...result].length > 60 || /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(result)) throw new Error("Invalid nickname");
  return result;
}
function readNicknames(config) {
  const value = typeof config.nicknames?.get === "function" ? config.nicknames.get() : config.nicknames;
  return Array.isArray(value) ? value : [];
}
function createNicknameService(ctx, config, manager) {
  const known = (id) => id === "original" || manager.accounts.has(id);
  function nickname(id, fallback) {
    const found = readNicknames(config).find((entry) => entry.id === id);
    try {
      return found ? normalizeNickname(found.nickname) || fallback : fallback;
    } catch {
      return fallback;
    }
  }
  return {
    nickname,
    async metadata() {
      const result = await manager.list(false);
      return { accounts: [
        { id: "original", provider: "openai-codex", label: "OpenAI Codex", nickname: nickname("original", "OpenAI Codex"), status: "external", authMode: "original" },
        ...result.accounts.map((account2) => ({ id: account2.id, provider: account2.provider, label: account2.label, nickname: nickname(account2.id, account2.label), status: account2.status, authMode: account2.authMode, revision: account2.revision }))
      ] };
    },
    async rename(id, value) {
      if (!known(id)) throw new Error("Unknown account");
      const next = normalizeNickname(value);
      const editor = ctx.get("configEditor"), entry = ctx.fiber?.entry;
      if (editor === void 0 || entry === void 0) throw new Error("Nickname configuration cannot be saved");
      await editor.edit(entry, (current) => {
        const accounts = validateAccounts(current.accounts ?? DEFAULT_ACCOUNTS);
        if (id !== "original" && !accounts.some((account2) => account2.id === id)) throw new Error("Account configuration changed");
        const previous = Array.isArray(current.nicknames) ? current.nicknames : [];
        const nicknames = previous.filter((item) => item.id !== id);
        if (next) nicknames.push({ id, nickname: next });
        return { ...current, nicknames };
      });
      return { ok: true };
    }
  };
}

// src/fast-mode.js
function validFastModeSession(value) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 256 && !/[\u0000-\u001f\u007f]/.test(value);
}
var fastModeRevision = (binding) => JSON.stringify([binding.generation, binding.version ?? null]);
var AccountFastModes = class {
  constructor(readDefault = () => false, capacity = 256) {
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 256) throw new Error("Invalid Fast Mode capacity");
    this.readDefault = readDefault;
    this.capacity = capacity;
    this.values = /* @__PURE__ */ new Map();
  }
  key(account2, revision, sessionId) {
    return JSON.stringify([account2, revision, sessionId]);
  }
  get(account2, revision, sessionId) {
    if (!validFastModeSession(sessionId)) return this.readDefault() === true;
    const key = this.key(account2, revision, sessionId);
    if (!this.values.has(key)) return this.readDefault() === true;
    const value = this.values.get(key);
    this.values.delete(key);
    this.values.set(key, value);
    return value;
  }
  set(account2, revision, sessionId, enabled) {
    if (!validFastModeSession(sessionId) || typeof enabled !== "boolean") throw new Error("Invalid Fast Mode request");
    const key = this.key(account2, revision, sessionId);
    this.values.delete(key);
    while (this.values.size >= this.capacity) this.values.delete(this.values.keys().next().value);
    this.values.set(key, enabled);
  }
  clear() {
    this.values.clear();
  }
};
function createFastModeActions(manager, registry) {
  async function current(id, sessionId) {
    if (!validFastModeSession(sessionId)) throw new Error("Invalid session id");
    const binding = await manager.binding(id);
    if (binding.mode !== "codex" || (await manager.status(id, false)).status !== "signed-in") throw new Error("Native Codex sign-in required");
    await manager.assertBinding(id, binding);
    return { binding, revision: fastModeRevision(binding) };
  }
  return {
    async read(id, sessionId) {
      const { revision } = await current(id, sessionId);
      return { enabled: registry.get(id, revision, sessionId), revision };
    },
    async set(id, sessionId, enabled, expectedRevision) {
      const { binding, revision } = await current(id, sessionId);
      if (typeof expectedRevision !== "string" || expectedRevision !== revision) throw new Error("Account changed; reload Fast Mode");
      registry.set(id, revision, sessionId, enabled);
      await manager.assertBinding(id, binding);
      return { enabled: registry.get(id, revision, sessionId), revision };
    }
  };
}

// src/portable-context.js
function createPortableContextResolver(ctx, loadSessionModule = () => import("@deepseek-ai/dsh-session")) {
  return async (options) => {
    if (!options.messages.some(isNativeCheckpoint)) return options;
    options.signal?.throwIfAborted();
    const sessions = ctx.get("sessions"), persistence = ctx.get("sessionPersistence");
    const session = typeof options.sessionId === "string" ? sessions?.get(options.sessionId) : void 0;
    if (!session || !persistence) throw new Error("Cannot switch account: original checkpoint history is unavailable in this session. No request was sent.");
    const end = session.seq;
    const generation = session.surface.contentGeneration;
    await sessions.flush(session);
    options.signal?.throwIfAborted();
    const reader = await persistence.open(session.id, "read");
    try {
      const { events } = await reader.read(0, end);
      const { foldSurface } = await loadSessionModule();
      options.signal?.throwIfAborted();
      if (sessions.get(session.id) !== session || session.surface.contentGeneration !== generation) throw new Error("Session context changed during account switch; retry the request.");
      if (events.length !== end) throw new Error("Cannot switch account: the original session history is incomplete. No request was sent.");
      const fold = foldSurface(events, sessions.messageProjections);
      const messages = recoverNativeCheckpoints(options.messages, { events, fold, projectEvent: (event) => session.deriveEventMessage(event) });
      return { ...options, messages };
    } finally {
      await reader.close();
    }
  };
}

// src/index.js
var name = "codex-accounts";
var inject = ["llm", "credentials", "webServer", "tools", "agents", "openAICodex"];
var Config = z.object({
  accounts: z.array(z.object({ id: z.string(), label: z.string() })).default(DEFAULT_ACCOUNTS),
  nicknames: z.array(z.object({ id: z.string(), nickname: z.string() })).default([]).volatile()
});
function apply(ctx, config) {
  const requestFetch = (input, init) => ctx.openAICodex.proxy.fetch(input, init);
  const requestContext = new AsyncLocalStorage();
  const prepareOptions = createPortableContextResolver(ctx);
  const accounts = config.accounts ?? DEFAULT_ACCOUNTS;
  const modern = new AccountManager(accounts, {
    innerProvider: "openai",
    authMode: "chatgpt",
    createStore: (id) => new AccountCredentialStore(ctx.credentials, credentialKey(name, `chatgpt-${id}`), { provider: "openai", validate: validateChatGPTCredential, version: 2 }),
    login: async () => {
      throw new Error("Use dsh-codex sign-in for new accounts");
    },
    readUsage: async () => ({ rateLimits: [], unavailableReason: "CHATGPT_DIRECT_QUOTAS_UNAVAILABLE" })
  });
  const native = new AccountManager(accounts, {
    innerProvider: "openai-codex",
    authMode: "codex",
    createStore: (id) => new AccountCredentialStore(ctx.credentials, credentialKey(name, `native-${id}`)),
    login: (interaction, store) => stageNativeLogin(interaction, store, loginAccount, accountUsage, async (url, init = {}) => {
      const stage = loginStage(url, init);
      if (stage) interaction.notify({ type: "account-login-stage", stage });
      return requestFetch(url, { ...init, signal: init.signal ? AbortSignal.any([interaction.signal, init.signal]) : interaction.signal });
    }),
    readUsage: (store) => accountUsage(store, requestFetch)
  });
  const manager = createAccountMigration(native, modern, (provider) => {
    try {
      ctx.emit("llm/models-updated", provider);
    } catch (error) {
      ctx.logger.warn("Could not refresh Codex account models", error);
    }
  });
  const fastModes = new AccountFastModes(() => ctx.openAICodex.fastModePreferences?.().fastModeDefault === true);
  const fastModeActions = createFastModeActions(manager, fastModes);
  ctx.effect(() => () => {
    fastModes.clear();
    return manager.dispose();
  });
  for (const entry of manager.accounts.values()) {
    if (ctx.llm.listProviders().some((provider) => provider.id === entry.provider)) throw new Error(`Account provider already registered: ${entry.provider}`);
    const guardedFetch = (mode) => async (url, init) => {
      const captured = requestContext.getStore();
      if (!captured || captured.id !== entry.id || captured.binding.mode !== mode) throw new Error("Account request context mismatch");
      await manager.assertBinding(entry.id, captured.binding);
      return requestFetch(url, init);
    };
    const common = { id: entry.provider, label: entry.label, resolveAttachments: () => ctx.get("attachments") };
    const nativeAdapter = createNativeAccountAdapter({
      ...common,
      credentials: entry.store,
      requestFetch: guardedFetch("codex"),
      visibleModels: ctx.openAICodex.modelCatalogSettings ? () => ctx.openAICodex.modelCatalogSettings().models : void 0,
      contextWindow: ctx.openAICodex.contextWindowPreferences ? () => ctx.openAICodex.contextWindowPreferences().contextWindow : void 0,
      // Resolve defaults inside our per-login/session registry so explicit OFF
      // can override the global default without changing that preference.
      fastModeDefault: () => false,
      fastMode: { isEnabled(sessionId) {
        const captured = requestContext.getStore();
        if (!captured || captured.id !== entry.id || captured.binding.mode !== "codex") return false;
        return fastModes.get(entry.id, fastModeRevision(captured.binding), sessionId);
      } }
    });
    const oldAdapter = createAccountAdapter({ ...common, credentials: modern.get(entry.id).store, requestFetch: guardedFetch("chatgpt") });
    ctx.llm.registerAdapter([entry.provider], createMigratingAdapter(nativeAdapter, oldAdapter, () => manager.binding(entry.id), {
      prepareOptions,
      modelMode: () => manager.modelMode(entry.id),
      assertBinding: (captured) => manager.assertBinding(entry.id, captured),
      runBound: (binding, action) => requestContext.run({ id: entry.id, binding }, action)
    }));
  }
  const presentation = createNicknameService(ctx, config, manager);
  ctx.effect(() => registerRoutes(ctx, manager, presentation, fastModeActions));
  installToolIsolation(ctx, new Set([...manager.accounts.values()].map((entry) => entry.provider)));
  ctx.tools.register(defineTool({
    name: "codex_accounts",
    description: "List independent dsh-codex accounts and read their real remaining subscription quotas. Existing modern ChatGPT connections remain explicit compatibility mode until native migration succeeds; their quota counters are unavailable. Cancel sign-in or sign out only at the user\u2019s explicit request. Signing in and granting account access are user-only actions in Settings \u2192 Codex accounts. Does not return credentials or sign-in codes. Choose an account provider using the normal model selector or subagent provider argument.",
    parameters: {
      action: { type: "string", enum: ["list", "usage", "cancel", "logout"], required: true },
      account: { type: "string", description: "Account id such as account-2; required except for list." }
    },
    output: { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] },
    isConcurrencySafe: (args) => args.action === "list" || args.action === "usage",
    async execute(args) {
      if (args.action === "list") {
        const result = await manager.list(false);
        return JSON.stringify({ ...result, accounts: result.accounts.map((account2) => ({ ...account2, nickname: presentation.nickname(account2.id, account2.label) })) });
      }
      if (typeof args.account !== "string") throw new Error("Account id required");
      const operations = { usage: (id) => manager.usage(id), cancel: (id) => manager.cancel(id), logout: (id) => manager.logout(id) };
      const operation = operations[args.action];
      if (!operation) throw new Error("Unsupported account operation");
      return JSON.stringify(await operation(args.account));
    }
  }));
}
export {
  Config,
  apply,
  inject,
  name
};
//# sourceMappingURL=index-0.3.4.js.map
