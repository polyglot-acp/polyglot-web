# `src/ext/chat` (Cloud Sessions & Sandbox-Free Direct Streaming)

Self-contained vertical frontend capability mirroring `polyglot-server/ext/chat`. Gracefully degrades when connected to a pure C2C relay (`404` / `501` / `503`).

## 1. Core Coupling (`src/core/` Dependencies)

- **`src/core/api`**: `PolyglotClient` (`listCloudSessions`, `createCloudSession`, `renameCloudSession`, `deleteCloudSession`, `switchCloudSessionTrack`, `streamDirectTurn`) and SoT types (`CloudSessionRecord`, `TranscriptEntry`, `SessionTelemetry`).
- **`src/core/ui`**: Unified `TranscriptEntryList` (renders all 6 SoT `TranscriptEntry` variants identically to C2C Desktop sessions) and `MarkdownView` (live SSE streaming draft).
- **`src/core/i18n`**: `Locale`, `Messages`.

## 2. Exposed APIs (Frontend Surfaces & Backend Endpoints Consumed)

- **Hook & View Exports:** `useCloudChat` (state & actions) and `CloudTranscriptView` (transcript surface).
- **Server Endpoints Consumed:** `GET /v1/cloud-sessions`, `POST /v1/cloud-sessions`, `PATCH /v1/cloud-sessions/{id}`, `DELETE /v1/cloud-sessions/{id}`, `POST /v1/cloud-sessions/{id}/turns` (SSE), `POST /v1/cloud-sessions/{id}/switch`.

## 3. Business Responsibility & Mechanism

Provides zero-cold-start cloud chat (`gemini-4-hydrogen` / OpenAI / Anthropic) with durable server-side persistence, inline rename/delete, live SSE delta rendering, token & grounding telemetry, and one-click `direct` <-> `worker` / `c2c` track switching. Renders canonical `session.entries` (`TranscriptEntry[]`) directly through `src/core/ui/TranscriptEntryList` so cloud chat and worker/C2C sessions share one rendering model.

## 4. Infrastructure & Configuration Footprint

- **Storage / State:** In-memory React state hydrated from `GET /v1/cloud-sessions` (durably backed by `polyglot-server` SQLite `cloud_sessions` + `cloud_entries` when enabled); zero extra `localStorage` keys.
- **Environment Variables:** None.

## 5. Cross-Extension Dependencies (DI/IoC Only)

- **None.** Imports zero sibling `src/ext/*` modules; wired exclusively by `src/App.tsx`.
