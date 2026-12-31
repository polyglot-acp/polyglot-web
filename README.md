# polyglot-web

Aerospace-styled React + TypeScript + Vite web client for [Polyglot](https://github.com/polyglot-acp).

`polyglot-web` implements the **Aerospace / Flight Manual** design system shared with `polyglot-client` (`Deep Field` dark mode, `Flight Manual` warm paper light mode, 5 NASA status-safe accent presets, editorial `Newsreader` + `Inter` + `JetBrains Mono` typography, and document-style transcripts with zero chat bubbles).

## Capabilities

- **Family Chat & Direct LLM Streaming**: Sub-second Server-Sent Events (`SSE`) streaming over `POST /v1/cloud-sessions/{id}/turns` targeting `polyglot-server`'s sandbox-free direct track (`gemini-4-hydrogen` default with optional Google Search grounding, plus OpenAI and Anthropic providers).
- **Seamless Execution Track Switching**: Inspect session routing telemetry in the collapsible right **Context Panel** (`Ctrl+J` / `⌘J`) and upgrade/switch active sessions between `direct`, isolated `worker`, and paired personal desktop `c2c` nodes via `POST /v1/cloud-sessions/{id}/switch`.
- **C2C Desktop Remote Workbench (First-Class & Zero-Plugin Ready)**: Connects over a single reconnecting WebSocket (`POST /v1/ws-ticket` -> `/v1/ws?ticket=...`) for live `node.presence`/`node.inventory` pushes, first-class **Deep Space** remote session launch directly from the centered Home/Hero screen, `fromSeq` delta streaming, paginated history (`session.subscribe` tail limit + `session.entries.page` + `node.sessions.list`), and interactive permission approvals—working even on a pure C2C relay with zero cloud extensions enabled.
- **Unified SoT Transcript & Durable Session Lifecycle**: Renders canonical `hub-protocol-v1.schema.json` `TranscriptEntry` items identically across C2C Desktop sessions and SQLite-persisted cloud sessions, with `@tanstack/react-virtual` virtualization for long threads, KaTeX math, `highlight.js` syntax highlighting, lazy Mermaid diagrams, sandboxed HTML preview cards, ANSI terminal coloring, and inline session rename (`PATCH /v1/cloud-sessions/{id}`) and delete (`DELETE /v1/cloud-sessions/{id}`).
- **Extensible Preview Plugin Registry**: Mirrors Desktop `DefaultPreviewPlugins` inside `src/core/c2c/preview/` — lazy-loaded Monaco Editor & Diff Editor (`@monaco-editor/react`), hardware-accelerated pan/zoom images & fullscreen Radix Lightbox (`react-zoom-pan-pinch`), rendered Markdown, and native PDF/Audio/Video preview.
- **Admin & Vault Console**: Manage Profiles, bind encrypted AES-256-GCM provider credentials (`api_key`), create member accounts, mint 12-character single-use pairing codes, inspect Roles & Capability Policies, and revoke paired devices.

## Architecture (Mirrors `polyglot-server` Loose Federation)

```text
src/
├── App.tsx                 # Thin composition root wiring Core + optional vertical capabilities
├── core/                   # Minimal Frozen Core (runs complete pure C2C Desktop Workbench alone)
│   ├── api/                # PolyglotClient (HTTP/SSE), HubSocket (WS ticket + reconnect), SoT types
│   ├── c2c/                # useC2CRemote hook, remoteSessionState reducers, RemoteTranscriptView, preview/ plugin registry
│   ├── ui/                 # Unified SoT TranscriptEntryList, HeroStage, Sidebar, Composer, Radix/cmdk primitives, Shell UI
│   ├── i18n/               # Bilingual zh/en messages
│   ├── theme/              # Aerospace Deep Field / Flight Manual presets
│   └── demo/               # Isolated local preview fixtures
└── ext/                    # Independent Vertical Capabilities (zero sibling cross-imports)
    ├── chat/               # useCloudChat hook & CloudTranscriptView (gracefully degrades on pure C2C)
    ├── admin/              # Lazy-loaded BYOK Vault & SA/A/M AdminView
    └── settings/           # Lazy-loaded Appearance, Locale & Diagnostics SettingsView
```
- **Keyboard-First Flight Deck**:
  - `⌘K` / `Ctrl+K` — Command Palette
  - `⌘B` / `Ctrl+B` — Toggle Sidebar
  - `⌘J` / `Ctrl+J` — Toggle Right Context Panel (closed by default)
  - `⌘N` / `Ctrl+N` — New Session
  - `⌘L` / `Ctrl+L` — Focus Composer
  - Full CJK IME composition guard (`Enter` sends, `Shift+Enter` inserts newline)
- **Built-in Local Preview (Demo Mode)**: Explore the full UI and interactions locally without requiring a running Hub.

## Quick Start

```bash
npm install
npm run dev
```

Open the local Vite URL printed in the terminal. You can either:

1. Click **Preview Locally (Demo Mode)** to inspect the full Aerospace UI immediately; or
2. Enter your self-hosted `polyglot-server` Hub URL and authenticate using a 12-character pairing code (`POST /v1/pair`) or an existing Bearer token (`pgt_...`).

## Configuration

| Environment Variable | Description |
| --- | --- |
| `VITE_DEFAULT_HUB_URL` | Optional default Hub origin pre-filled on the Connect screen. When omitted, defaults to `window.location.origin` (ideal for same-origin hosting behind Caddy or a reverse proxy). |
| `VITE_DEV_PROXY_TARGET` | Optional target Hub URL for `vite` dev server (`/v1/*` proxy). Lets you test locally against a remote HTTPS Hub without adding `http://localhost:5173` to production `POLYGLOT_CORS_ALLOWED_ORIGINS`. |

## Scripts

```bash
npm run lint        # ESLint import DAG (no-cycle error) & complexity advisory (eslint.config.js)
npm run typecheck   # Strict TypeScript check
npm test            # Vitest + React Testing Library suite (shuffled order)
npm run build       # Production static bundle in dist/
npm run preview     # Preview built dist/ bundle locally
```

## Hosting

`npm run build` produces a static SPA bundle in `dist/` that can be served either:

- **Same-origin behind the Hub reverse proxy** (e.g. Caddy serving static assets for `/` while proxying `/v1/*` to `polyglot-server`, eliminating CORS overhead); or
- **Standalone static host** (e.g. Cloudflare Pages / S3 + CDN) with the frontend origin added to `POLYGLOT_CORS_ALLOWED_ORIGINS` on `polyglot-server`.

## License

Apache-2.0 — see [LICENSE](LICENSE).
