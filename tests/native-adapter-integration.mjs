// Reuse identical actual-runtime streaming fixture, selecting dsh-codex instead of modern compatibility.
process.env.DSH_TEST_NATIVE_CODEX = '1';
await import('./chatgpt-adapter-integration.mjs');
