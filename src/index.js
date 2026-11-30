import { AsyncLocalStorage } from 'node:async_hooks';
import z from '@deepseek-ai/schemastery';
import { credentialKey } from '@deepseek-ai/dsh-credentials';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { loginAccount } from './oauth-login.ts';
import { accountUsage } from './account-usage.ts';
import { createAccountMigration, stageNativeLogin } from './account-migration.js';
import { createNativeAccountAdapter } from './native-adapter.ts';
import { createMigratingAdapter } from './migrating-adapter.js';
import { AccountCredentialStore, validateChatGPTCredential } from './credential-store.js';
import { AccountManager, DEFAULT_ACCOUNTS } from './accounts.js';
import { registerRoutes } from './routes.js';
import { createAccountAdapter } from './alias-adapter.ts';
import { installToolIsolation } from './tool-isolation.js';
import { loginStage } from './auth-errors.js';
import { createNicknameService } from './nickname.js';
import { AccountFastModes, createFastModeActions, fastModeRevision } from './fast-mode.js';
import { createPortableContextResolver } from './portable-context.js';

export const name = 'codex-accounts';
export const inject = ['llm', 'credentials', 'webServer', 'tools', 'agents', 'openAICodex'];
export const Config = z.object({
  accounts: z.array(z.object({ id: z.string(), label: z.string() })).default(DEFAULT_ACCOUNTS),
  nicknames: z.array(z.object({ id: z.string(), nickname: z.string() })).default([]).volatile(),
});
export function apply(ctx, config) {
  // Resolve the shared transport per request, including after a service reload.
  const requestFetch = (input, init) => ctx.openAICodex.proxy.fetch(input, init);
  const requestContext = new AsyncLocalStorage();
  const prepareOptions = createPortableContextResolver(ctx);
  const accounts = config.accounts ?? DEFAULT_ACCOUNTS;
  const modern = new AccountManager(accounts, {
    innerProvider: 'openai', authMode: 'chatgpt',
    createStore: id => new AccountCredentialStore(ctx.credentials, credentialKey(name, `chatgpt-${id}`), { provider: 'openai', validate: validateChatGPTCredential, version: 2 }),
    login: async () => { throw new Error('Use dsh-codex sign-in for new accounts'); },
    readUsage: async () => ({ rateLimits: [], unavailableReason: 'CHATGPT_DIRECT_QUOTAS_UNAVAILABLE' }),
  });
  const native = new AccountManager(accounts, {
    innerProvider: 'openai-codex', authMode: 'codex',
    createStore: id => new AccountCredentialStore(ctx.credentials, credentialKey(name, `native-${id}`)),
    login: (interaction, store) => stageNativeLogin(interaction, store, loginAccount, accountUsage, async (url, init = {}) => {
      const stage = loginStage(url, init);
      if (stage) interaction.notify({ type: 'account-login-stage', stage });
      return requestFetch(url, { ...init, signal: init.signal ? AbortSignal.any([interaction.signal, init.signal]) : interaction.signal });
    }),
    readUsage: store => accountUsage(store, requestFetch),
  });
  const manager = createAccountMigration(native, modern, provider => {
    try { ctx.emit('llm/models-updated', provider); }
    catch (error) { ctx.logger.warn('Could not refresh Codex account models', error); }
  });
  const fastModes = new AccountFastModes(() => ctx.openAICodex.fastModePreferences?.().fastModeDefault === true);
  const fastModeActions = createFastModeActions(manager, fastModes);
  ctx.effect(() => () => { fastModes.clear(); return manager.dispose(); });
  for (const entry of manager.accounts.values()) {
    if (ctx.llm.listProviders().some(provider => provider.id === entry.provider)) throw new Error(`Account provider already registered: ${entry.provider}`);
    const guardedFetch = mode => async (url, init) => {
      const captured = requestContext.getStore();
      if (!captured || captured.id !== entry.id || captured.binding.mode !== mode) throw new Error('Account request context mismatch');
      await manager.assertBinding(entry.id, captured.binding);
      return requestFetch(url, init);
    };
    const common = { id: entry.provider, label: entry.label, resolveAttachments: () => ctx.get('attachments') };
    const nativeAdapter = createNativeAccountAdapter({
      ...common, credentials: entry.store, requestFetch: guardedFetch('codex'),
      visibleModels: ctx.openAICodex.modelCatalogSettings ? () => ctx.openAICodex.modelCatalogSettings().models : undefined,
      contextWindow: ctx.openAICodex.contextWindowPreferences ? () => ctx.openAICodex.contextWindowPreferences().contextWindow : undefined,
      // Resolve defaults inside our per-login/session registry so explicit OFF
      // can override the global default without changing that preference.
      fastModeDefault: () => false,
      fastMode: { isEnabled(sessionId) {
        const captured = requestContext.getStore();
        if (!captured || captured.id !== entry.id || captured.binding.mode !== 'codex') return false;
        return fastModes.get(entry.id, fastModeRevision(captured.binding), sessionId);
      } },
    });
    const oldAdapter = createAccountAdapter({ ...common, credentials: modern.get(entry.id).store, requestFetch: guardedFetch('chatgpt') });
    ctx.llm.registerAdapter([entry.provider], createMigratingAdapter(nativeAdapter, oldAdapter, () => manager.binding(entry.id), {
      prepareOptions,
      modelMode: () => manager.modelMode(entry.id),
      assertBinding: captured => manager.assertBinding(entry.id, captured),
      runBound: (binding, action) => requestContext.run({ id: entry.id, binding }, action),
    }));
  }
  const presentation = createNicknameService(ctx, config, manager);
  ctx.effect(() => registerRoutes(ctx, manager, presentation, fastModeActions));
  installToolIsolation(ctx, new Set([...manager.accounts.values()].map(entry => entry.provider)));
  ctx.tools.register(defineTool({
    name: 'codex_accounts',
    description: 'List independent dsh-codex accounts and read their real remaining subscription quotas. Existing modern ChatGPT connections remain explicit compatibility mode until native migration succeeds; their quota counters are unavailable. Cancel sign-in or sign out only at the user’s explicit request. Signing in and granting account access are user-only actions in Settings → Codex accounts. Does not return credentials or sign-in codes. Choose an account provider using the normal model selector or subagent provider argument.',
    parameters: {
      action: { type: 'string', enum: ['list', 'usage', 'cancel', 'logout'], required: true },
      account: { type: 'string', description: 'Account id such as account-2; required except for list.' },
    },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    isConcurrencySafe: args => args.action === 'list' || args.action === 'usage',
    async execute(args) {
      if (args.action === 'list') {
        const result = await manager.list(false);
        return JSON.stringify({ ...result, accounts: result.accounts.map(account => ({ ...account, nickname: presentation.nickname(account.id, account.label) })) });
      }
      if (typeof args.account !== 'string') throw new Error('Account id required');
      const operations = { usage: id => manager.usage(id), cancel: id => manager.cancel(id), logout: id => manager.logout(id) };
      const operation = operations[args.action];
      if (!operation) throw new Error('Unsupported account operation');
      return JSON.stringify(await operation(args.account));
    },
  }));
}
