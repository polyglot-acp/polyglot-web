# `src/ext/admin` (BYOK Vault & SA/A/M Admin Console)

Lazy-loaded vertical capability mirroring `polyglot-server/ext/credentials` and `internal/auth` Admin endpoints.

## 1. Core Coupling (`src/core/` Dependencies)

- **`src/core/api`**: `PolyglotClient` (`/v1/profiles*`, `/v1/admin/*`) and types (`MeResponse`, `ProfileRecord`, `CredentialBindingView`, `RoleRecord`, `UserRecord`, `DeviceView`).
- **`src/core/i18n`**: `Messages`.

## 2. Exposed APIs (Frontend Surfaces & Backend Endpoints Consumed)

- **View Export:** `AdminView` (lazy-loaded via `React.lazy` in `src/App.tsx`).
- **Server Endpoints Consumed:** `GET/POST /v1/profiles`, `GET/PUT/DELETE /v1/profiles/{id}/credentials*`, `GET /v1/admin/roles`, `GET/POST /v1/admin/users`, `POST /v1/admin/users/{id}/invitations`, `GET /v1/admin/devices`, `POST /v1/admin/devices/{id}/revoke`.

## 3. Business Responsibility & Mechanism

Provides self-service Profile & AES-256-GCM API key vault binding plus single-org `SA`/`A`/`M` user invitations, role policy inspection, and device revocation without adding bundle weight to the initial workbench load.

## 4. Infrastructure & Configuration Footprint

- **Storage / State:** Local tab state inside `AdminView`; triggers `onRefreshMe` callback injected from `src/App.tsx` after mutations.
- **Environment Variables:** None.

## 5. Cross-Extension Dependencies (DI/IoC Only)

- **None.** Imports zero sibling `src/ext/*` modules; wired exclusively by `src/App.tsx`.
