# Modern ChatGPT OAuth attribution

The modern protocol implementation in `../../src/chatgpt-oauth.ts` and token-response contract in `../../src/chatgpt-token-response.ts` are adapted from **@earendil-works/pi-ai 1.4.0**, authored by Mario Zechner, MIT licensed.

Source inspected from the installed package: `dist/auth/oauth/openai-chatgpt.js`, `dist/providers/openai.js`, and `dist/auth/types.d.ts`.

Upstream repository: https://github.com/earendil-works/pi (packages/ai).
License retrieved from https://raw.githubusercontent.com/earendil-works/pi/main/LICENSE on 2026-11-18 and included as `LICENSE`.

Local changes: inject a provider-local fetch instead of global fetch; fixed nonsecret errors; loopback-only strict state/path/host callback; issued client ID validation; no pasted manual codes; cancellation closes only the owned server. Preserve modern dynamic client registration, host UUID, nonce, PKCE, resource, direct scope, issued client ID token exchange and refresh, initial ID-token presence, three-minute expiry margin, and bearer-token `toAuth` semantics. No legacy Codex token is reinterpreted as a modern grant.
