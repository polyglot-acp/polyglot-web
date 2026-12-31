# `src/core` (Minimal Frozen Frontend Core)

Self-contained browser Core capable of running a complete **pure C2C Desktop Remote Workbench** against a zero-plugin `polyglot-server` relay.

## Ownership

- **`core/api/`**: `PolyglotClient` (REST + SSE + paginated cloud session/entry APIs + `POST /v1/ws-ticket` + `GET /v1/nodes/{nodeId}/files/raw` binary image/asset stream + `normalizeCloudSession`), `catalogProtocol` (strict ADR 0007 catalog/detail/approval wire validators with zero legacy fallback), `HubPageScheduler` (connection-wide single-flight page scheduler with ADR 0007 §4.3 4-lane priorities, 15s per-page deadline, idempotent slot release, and late-response request-ID isolation), `HubSocket` (single-use ticket WS upgrade, exponential backoff reconnect, single-flight `session.subscribe` / `session.entries.page` / `session.entry.detail.get`, `node.sessions.list`, and C2C RPCs), and `types.ts` aligned 1:1 with `polyglot-acpd/spec/hub-protocol-v1.schema.json`.
- **`core/c2c/`**: `useC2CRemote` hook (with single-flight subscribe timeout/retry, cursor pagination, and on-demand detail pulling), pure `remoteSessionState` catalog reducers, `detailReassembler` (UTF-8 byte-slice reassemblers, multi-part `EntryDetailReassembler`, and `RunningDetailPullController`), `remoteBlobImageCache` (bounded LRU HTTP `Blob` URL cache with deterministic `URL.revokeObjectURL` lifecycle), `RemoteTranscriptView` (Deep Space C2C telemetry bar + interactive single-winner paginated `ApprovalCard`), `FilePreviewDrawer`, and **`core/c2c/preview/`** (`PreviewPluginRegistry` mirroring Desktop `DefaultPreviewPlugins`: lazy Monaco Editor & Diff, `react-zoom-pan-pinch` + Radix Lightbox, rendered Markdown, native PDF/Audio/Video).
- **`core/ui/`**: Unified SoT `TranscriptEntryList` (with `@tanstack/react-virtual` & ANSI coloring), `HeroStage` (centered Home + first-class Deep Space remote launcher), `Sidebar`, modular `Composer` (`composerTypes`, vertical hooks `useComposerShell` / `useComposerAttachments` / `useComposerBroadcast` / `useComposerCompletion`, presentation components `ComposerControlsBar` / `ComposerModeStrips`, and thin root orchestrator `Composer`), `AerospaceSelect` (Radix Popover), `CommandPalette` (`cmdk` + Radix Dialog), `ContextPanel`, `ConnectGate`, `MarkdownView` (KaTeX + `highlight.js` core + lazy Mermaid + sandboxed HTML), and `ErrorBoundary`.
- **`core/i18n/`**, **`core/theme/`**, **`core/demo/`**: Bilingual `zh`/`en` copy, Aerospace theme presets, and isolated demo fixtures.

## Coupling

- **Zero imports from `src/ext/*`.**
