/** Original Codex's global tools retain its original credential store. Never leak alias usage to it. */
const ORIGINAL_ACCOUNT_TOOLS = new Set(['web_search', 'imagegen']);

/** Synchronous ToolGuard; reads live and request-bound routes on EVERY dispatch. */
export function createToolIsolationGuard(providers, resolveInitiator = () => undefined) {
  const isolatedProviders = new Set(providers);
  return execution => {
    if (!ORIGINAL_ACCOUNT_TOOLS.has(execution.name)) return undefined;
    const agent = execution.agent ?? resolveInitiator();
    if (agent === undefined) return undefined;
    const currentProvider = agent.model.current()?.provider;
    // A user can select the original provider while an alias turn is still
    // finishing. Its already generated tool calls still belong to that alias.
    const requestProvider = agent.session.requestHeader()?.config?.provider;
    if (!isolatedProviders.has(currentProvider) && !isolatedProviders.has(requestProvider)) return undefined;
    return `${execution.name} is disabled for additional Codex accounts: the installed tool uses the original account. Use the original OpenAI Codex route for this tool; no request was sent.`;
  };
}

/** Registration is owned/disposed by this plugin context; applies to existing and new agents. */
export function installToolIsolation(ctx, providers) {
  return ctx.tools.guard(createToolIsolationGuard(
    providers,
    () => ctx.get('agents')?.currentInitiator(),
  ));
}
