/** Narrow structural types extracted from dsh-codex's Apache-2.0 sources. */
export const OPENAI_CODEX_PROVIDER = 'openai-codex';
export interface ResponseApiPreferences {
  useWebSocketContextReuse: boolean;
  useNativeCompaction: boolean;
  /** Aliases send portable history only, including literal marker examples. */
  useNativeCheckpointReplay?: boolean;
}
export interface ModelCatalogEntry { id: string; name: string; contextWindow: number }
export interface FastModeRegistry { isEnabled(sessionId: string | undefined): boolean }
