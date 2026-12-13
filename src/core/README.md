# `src/core` (Minimal Frozen Frontend Core)

Self-contained browser Core capable of running a complete **pure C2C Desktop Remote Workbench** against a zero-plugin `polyglot-server` relay.

## Ownership

- **`core/api/`**: `PolyglotClient` (REST + SSE + paginated cloud session/entry APIs + `POST /v1/ws-ticket` + `normalizeCloudSession`), `HubSocket` (single-use ticket WS upgrade, exponential backoff reconnect, `fromSeq`/`tailLimit` resubscribe, `session.entries.page`, `node.sessions.list`, and C2C RPCs), and `types.ts` aligned 1:1 with `polyglot-acpd/spec/hub-protocol-v1.schema.json`.
- **`core/c2c/`**: `useC2CRemote` hook (with snapshot timeout/retry & pagination), pure `remoteSessionState` reducers, `RemoteTranscriptView` (Deep Space C2C telemetry bar + interactive single-winner `ApprovalCard`), `FilePreviewDrawer`, and **`core/c2c/preview/`** (`PreviewPluginRegistry` mirroring Desktop `DefaultPreviewPlugins`: lazy Monaco Editor & Diff, `react-zoom-pan-pinch` + Radix Lightbox, rendered Markdown, native PDF/Audio/Video).
- **`core/ui/`**: Unified SoT `TranscriptEntryList` (with `@tanstack/react-virtual` & ANSI coloring), `HeroStage` (centered Home + first-class Deep Space remote launcher), `Sidebar`, `Composer`, `AerospaceSelect` (Radix Popover), `CommandPalette` (`cmdk` + Radix Dialog), `ContextPanel`, `ConnectGate`, `MarkdownView` (KaTeX + `highlight.js` core + lazy Mermaid + sandboxed HTML), and `ErrorBoundary`.
- **`core/i18n/`**, **`core/theme/`**, **`core/demo/`**: Bilingual `zh`/`en` copy, Aerospace theme presets, and isolated demo fixtures.

## Coupling

- **Zero imports from `src/ext/*`.**
