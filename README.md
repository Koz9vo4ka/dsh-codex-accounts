# Codex Accounts for DeepSeek Harness

Use more than one ChatGPT account in DeepSeek Harness (DSH) without signing out of your main Codex account. This plugin adds three providers to the model picker: **Codex 2**, **Codex 3**, and **Codex 4**. Only signed-in slots appear in the model picker. Choose one per chat, or switch accounts in an existing conversation. Each account keeps its own sign-in and quota.

## Install

You need DeepSeek Harness with [`dsh-codex` 0.3.2](https://www.npmjs.com/package/dsh-codex/v/0.3.2) enabled. The accounts plugin extends that provider; it does not replace it.

1. Clone the plugin into a directory you intend to keep:

   ```sh
   git clone https://github.com/Koz9vo4ka/dsh-codex-accounts.git
   cd dsh-codex-accounts
   npm ci --ignore-scripts --legacy-peer-deps
   ```

2. In DSH, open **Plugins → Add plugin** and enter the absolute path to the cloned directory, without a `file:` prefix. The repository includes the built plugin.
3. Open **Settings → Codex accounts**. If the page does not appear, quit DSH and reopen it.

## Connect your first account

1. Under **Codex 2**, select **Connect through dsh-codex**.
2. Open the sign-in link on the same computer as DSH. If your browser already has a ChatGPT session, check which account you are authorizing. Choose a workspace if prompted.
3. Return to DSH. Once the slot shows **Signed in**, select `codex-account-2` in the chat’s model picker and send a message.

To use a second account in parallel, repeat these steps under **Codex 3** and choose `codex-account-3` in another chat. Finish one browser sign-in before starting the next: both use the local callback on port `1455`. You can run chats in parallel after sign-in.

## Using accounts

- **Switch accounts mid-chat.** Choose another provider before sending your next message. A request already in progress stays with the account that started it.
- **Check quota.** Open the account badge in chat to see the usage windows reported by Codex. Quotas belong to individual accounts; the plugin does not pool them or switch accounts when one runs out.
- **Use a proxy.** Set the proxy in the main **OpenAI Codex** plugin. The extra accounts use the same transport for sign-in requests from DSH, quota checks, and model calls. Your external browser keeps its own network settings.
- **Use a subagent.** Allow the account provider in DSH’s subagent settings, start a new session, and select that provider for the subagent.

Coding tools and image input work with the extra accounts. For web search or image generation, choose the original `openai-codex` provider. Older ChatGPT connections can still send messages, but they do not show Codex quotas until you reconnect through **Connect through dsh-codex**.

## Credentials

Each slot stores its authorization in a separate DSH credential record. Signing out of **Codex 2** removes that slot’s credentials without changing the main provider or the other slots. Removing the plugin does not sign you out; sign out of a slot first if you want to remove its credentials.

## Development

After installing dependencies, run `npm run check` to execute the unit tests and rebuild the plugin. The integration fixtures in [`tests/`](tests/) exercise the installed DSH runtime with mock HTTP responses, without using a personal ChatGPT account.

## License

Apache-2.0, with MIT-licensed portions adapted from pi-ai. See [NOTICE](NOTICE) and the upstream notices for [dsh-codex](vendor/dsh-codex/NOTICE.md) and [pi-ai](vendor/pi-ai/NOTICE.md).
