# `src/ext/settings` (Appearance, Locale & Hub Diagnostics)

Lazy-loaded vertical capability for local UI preferences and active Hub connection diagnostics.

## 1. Core Coupling (`src/core/` Dependencies)

- **`src/core/api`**: Types (`ConnectionConfig`, `HealthResponse`, `MeResponse`).
- **`src/core/i18n`**: `Locale`, `Messages`.
- **`src/core/theme`**: `ACCENT_PRESETS`, `AccentId`, `ResolvedTheme`, `ThemeMode`.

## 2. Exposed APIs (Frontend Surfaces & Backend Endpoints Consumed)

- **View Export:** `SettingsView` (lazy-loaded via `React.lazy` in `src/App.tsx`).
- **Server Endpoints Consumed:** None directly (receives `health` and `me` snapshots as props from `src/App.tsx`).

## 3. Business Responsibility & Mechanism

Allows switching theme mode (`system` / `dark` / `light`), Aerospace accent preset, UI language (`zh` / `en`), inspecting Hub version/storage/Vault status, and disconnecting from the active Hub.

## 4. Infrastructure & Configuration Footprint

- **Storage / State:** Pure controlled props persisted by `src/App.tsx` (`polyglot_web_prefs_v1`, `polyglot_web_connection_v1`).
- **Environment Variables:** None.

## 5. Cross-Extension Dependencies (DI/IoC Only)

- **None.** Imports zero sibling `src/ext/*` modules; wired exclusively by `src/App.tsx`.
