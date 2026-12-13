# `src/core` (Minimal Frozen Frontend Core)

Self-contained browser Core capable of running a complete **pure C2C Desktop Remote Workbench** against a zero-plugin `polyglot-server` relay.

## Ownership

- **`core/api/`**: `PolyglotClient` (REST + SSE + `POST /v1/ws-ticket` + `normalizeCloudSession`), `HubSocket` (single-use ticket WS upgrade, exponential backoff reconnect, `fromSeq` resubscribe, C2C RPCs), and `types.ts` aligned 1:1 with `polyglot-acpd/spec/hub-protocol-v1.schema.json`.
- **`core/c2c/`**: `useC2CRemote` hook, pure `remoteSessionState` reducers, and `RemoteTranscriptView` (C2C telemetry bar + interactive single-winner `ApprovalCard`).
- **`core/ui/`**: Unified SoT `TranscriptEntryList` (all 6 `TranscriptEntry` variants shared by C2C and `ext/chat`), `Sidebar`, `Composer`, `ContextPanel`, `CommandPalette`, `ConnectGate`, `MarkdownView`, and `ErrorBoundary`.
- **`core/i18n/`**, **`core/theme/`**, **`core/demo/`**: Bilingual `zh`/`en` copy, Aerospace theme presets, and isolated demo fixtures.

## Coupling

- **Zero imports from `src/ext/*`.**
