# `src/ext/knowledge` (ADR 0016 Unified Knowledge & Session Taxonomy Projection)

Self-contained vertical frontend capability implementing **Node N7** of ADR 0016: a decoupled C2C WebSocket client, pure reducer/store, and thin sidebar UI projection for Logical Topic Folders, Dynamic Time Views (`Today / This Week / This Month / Earlier`), low-cardinality Canonical Tags with alias folding, and compact session filing/pinning.

## 1. Core Coupling (`src/core/` Dependencies)

- **`src/core/api`**: Consumes `HubSocket` via the minimal `KnowledgeSocketTransport` interface (`sendRpc`, `addEnvelopeListener`, `getStatus`) and `HubNodeInfo` / `RemoteSessionHeader` types.
- **`src/core/i18n`**: `Locale`.
- **`src/core/` imports zero modules from `src/ext/knowledge/`** — `Sidebar` hosts `KnowledgeSidebarSection` via a pure render-slot prop wired exclusively in `src/App.tsx`.

## 2. Exposed Modules

- **`types.ts`**: TypeScript domain models and all 7 `knowledge.*` wire envelopes aligned 1:1 with `polyglot-acpd/spec/knowledge-v1.schema.json`.
- **`knowledgeClient.ts`**: Zero-polling C2C WS client (`fetchSnapshot`, `fetchPatches`, `commitPatch` with RFC 4122 UUID `clientOpId`, `subscribeChanged`, `syncFromAuthority`).
- **`knowledgeStore.ts`**: Pure reducer, `normalizeTagName` / alias resolver, time-window grouper (`Today / This Week / This Month / Earlier`), Topic Folder grouper, and Dual-Glanceable session projection.
- **`useKnowledge.ts`**: React hook syncing exclusively on WS connect/reconnect, inbound `knowledge.changed` pushes, or explicit user mutations.
- **`KnowledgeSidebarSection.tsx`** & **`SessionFilingPopover.tsx`**: Thin sidebar view with Topics/Time switcher, canonical tag chips, `userPinned` badges, 1-line digest summaries, compact Radix filing popover, and graceful offline empty state.
