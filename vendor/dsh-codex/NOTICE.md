# Vendored dsh-codex adapter

Source: https://github.com/Yan-Zero/dsh-codex, installed package `dsh-codex` version **0.3.2**. Copied from the installed package's `src/` on 2026-11-18. Upstream license: Apache-2.0; full license included in `LICENSE`.

Files copied: `adapter.ts`, `responses.ts`, `model-catalog.ts`, `oauth-provider.ts`, `oauth-browser.ts`, `oauth-device-code.ts`.

Local changes: `adapter.ts` credential-store input uses the public structural pi-ai `CredentialStore`, not the upstream private concrete class. Local constants/preferences/FastMode type imports in `adapter.ts` and `responses.ts` refer to the minimal `compat.ts`. No upstream source files in the installed package were changed.

Version 0.1.2 additionally modifies the vendored `oauth-device-code.ts` to preserve the full token exchange and `oauth-provider.ts` to avoid an unnecessary immediate refresh after device login. New local `token-response.ts` validates account identity and expiry, accepts omitted optional ID tokens, and retains an omitted refresh token only during a same-account refresh. Invalid or mismatched identities fail closed with fixed non-secret error codes. Version 0.1.3 adds browser OAuth as a user-selectable alternative: the locally modified `oauth-browser.ts` binds only 127.0.0.1:1455, validates exact callback state/path/method, removes manual code input, preserves full exchange metadata and closes its listener on all exits. The browser branch no longer forces an immediate refresh. Missing-account diagnostics expose only fixed boolean identity-presence hints, not values or claim names.

## Composer progress-bar presentation (2026-11-18)

The local client adapts the visual track/fill presentation of upstream `src/client/OpenAICodexQuotaIndicator.tsx` (dsh-codex 0.3.2): 48×6px track, 28px wrapper, rounded corners, theme tokens and 60/40/20 percent color boundaries. Account-scoped quota fetching is retained instead of upstream's original-account endpoint. The nickname and percentage remain beside the bar; the existing details panel exposes quota/reset information. No upstream installed files are modified.

## Portable context and session Fast Mode (0.3.3–0.3.4)

The local client also adapts the lightning SVG and active color from upstream `src/client/OpenAICodexFastModeToggle.tsx`. Its routes and overrides are account/login/session-scoped rather than mutating the original provider's settings.

Version 0.3.4 adds optional `useNativeCheckpointReplay` to local compat preferences and skips `expandNativeCompactionMarkers` in the vendored standard stream when explicitly false. Alias adapters set false: literal marker examples stay text. Actual native checkpoints are identified using the installed DSH basic-compaction framing and compact-checkpoint source, then recovered from verified persisted event ancestry through public Session APIs before the alias safety gate. Durable history is not rewritten; missing/corrupt ancestry fails closed. Replay sanitization is retained. These are local changes, not upstream behavior or a claim of unlimited context.

## Native workspace authorization extension (2026-11-18)

The local `src/codex-workspace.ts` independently implements the native workspace-binding protocol used by the official Apache-2.0 OpenAI Codex project. No Rust implementation is bundled. Protocol sources inspected:

- https://github.com/openai/codex/blob/main/codex-rs/backend-client/src/client.rs#L561-L570 — authenticated accounts/check.
- https://github.com/openai/codex/blob/main/codex-rs/backend-client/src/types.rs#L130-L240 — list/map workspace schema.
- https://github.com/openai/codex/blob/main/codex-rs/login/src/auth/manager/workspace_switching.rs#L153-L220 — original-grant-bound selection and conditional persistence.
- https://github.com/openai/codex/blob/main/codex-rs/login/src/auth/manager/workspace_switching.rs#L272-L319 — server token exchange and same-user/workspace checks.
- https://github.com/openai/codex/blob/main/codex-rs/login/src/token_data.rs — optional account identity, user_id fallback only for user identity.
- https://github.com/openai/codex/blob/main/codex-rs/agent-identity/src/lib.rs#L77-L82 — production backend base URL.
- https://github.com/openai/codex/blob/main/LICENSE — official project Apache-2.0 license.

Vendored browser/device helpers now accept an optional response finalizer; their default direct behavior remains strict. The provider opts into the workspace finalizer only for native legacy OAuth. Provisional missing-account grants remain in memory until explicit selection returns a server-issued access JWT whose user/workspace match. Raw JWTs are never rewritten. Refresh can restore only the previously selected workspace, never an arbitrary/default account. If refresh omits `id_token`, a retained raw ID token may still describe the pre-exchange workspace; its stale account metadata is accepted only when its user ID matches BOTH the previous bound access token and the new access token. The previous/current access account IDs must still match. Freshly returned inconsistent ID tokens and missing/different user proofs remain rejected; no credential schema extension or JWT rewriting is used. Modern direct grants are rejected before native network dispatch. Federated/custom-origin workspace routing and SSO-only workspaces are not silently guessed or bypassed. This internal first-party protocol still requires real-account validation before deployment; tests use only mock HTTP and synthetic grants.

## Workspace eligibility compatibility correction (0.3.1)

The initial local filter incorrectly required `can_access_with_session === true`. Official Codex explicitly branches to reauthentication only for `Some(false)`; both `Some(true)` and `None` proceed to the server-authoritative workspace exchange:

- https://github.com/openai/codex/blob/main/codex-rs/app-server/src/request_processors/account_processor/workspace_switching.rs#L141-L194
- https://github.com/openai/codex/blob/main/codex-rs/backend-client/src/types.rs#L181-L240

The corrected optional-boolean parser accepts absent/null/true, excludes explicit false, and rejects other types. In map responses the access flag belongs to the OUTER entry; nested unknown access/routing fields are ignored, matching official `ChatGptAccountInfo` projection, which sets routing fields to `None`. Recognized list-shape routing restrictions, deactivated/FedRAMP exclusions, explicit user selection, same-user/workspace checks on the server-issued token and native quota verification are unchanged. Absence of the flag is not itself treated as authorization.

`OAUTH_WORKSPACE_NO_ELIGIBLE_ACCOUNT` may expose only these aggregate integer counters (each 0–200): `workspaceCount`, `accessDenied`, `deactivated`, `unsupportedRouting`, `accessFlagAbsent`. Counters can overlap; `accessFlagAbsent` counts absent and null values. Diagnostics never contain account/workspace IDs, names, token claims, credentials or raw response bodies.

## Neutral routing compatibility correction (0.3.2)

Official routing accepts the exact `NO_CONSTRAINT` sentinel in both `account_routing_override` and `workspace_backend_origin`; the latter selects the existing configured backend. The initial truthy-override/exact-URL filter incorrectly rejected this ordinary production case. Sources and an exact positive upstream fixture:

- https://github.com/openai/codex/blob/main/codex-rs/app-server/src/request_processors/account_processor/workspace_routing.rs#L597-L653
- https://github.com/openai/codex/blob/main/codex-rs/app-server/src/request_processors/account_processor/workspace_routing_tests.rs#L170-L187

The wrapper now accepts neutral absent/null/`NO_CONSTRAINT` metadata, canonical HTTPS `chatgpt.com` origins (case-normalized host, default port 443, optional trailing slash), and the existing fixed `/backend-api` base. It never follows returned URLs: all request destinations remain fixed constants and redirects remain errors. Credentials, query/fragment, whitespace/control characters, alternate ports, other paths/hosts, `us`/`us_cr`, unknown overrides and FedRAMP remain excluded; this does not claim support for government or regional routing. Three additional 0–200 aggregate counters distinguish refusal reasons without exposing routing values: `routingOverrideRejected`, `backendOriginRejected`, `fedramp`. Identity binding and quota verification are unchanged.

## Historical alias wrapper behavior

The initial wrapper in ../../src/alias-adapter.ts fixed SSE-only transport and disabled native compaction. The wrapper in ../../src/alias-router.js maps outer durable account routes to the inner Codex provider. v1 deliberately strips ALL assistant native replay metadata on input and drops finish replay metadata on output, including metadata from the same route: a slot may be reauthenticated with a different actual account. Provider-neutral text/tool history remains, but encrypted reasoning/signatures/response IDs cannot cross account boundaries. Requests containing upstream native-compaction text markers are rejected before dispatch instead of expanding account-bound encrypted checkpoints or silently dropping history. These wrappers are not part of upstream dsh-codex.
