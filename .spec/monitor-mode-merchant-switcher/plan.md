# Technical Implementation Plan: Monitor Mode, Profile & Merchant Switcher

> **Companion Docs**: [spec.md](./spec.md) · [tasks.md](./tasks.md) · [android-compose-design.md](./android-compose-design.md)  
> **Architecture Principle**: Reconciles Backend Architect, Android UI/Compose Translator, and `/claude-red` Security Auditor findings into one single conflict-free contract.

---

## 1. Reconciled Design Decisions (Single Source of Truth)

| Decision Area | Final Canonical Contract | Why |
|---|---|---|
| **Endpoint Naming** | Reuse existing `GET /api/v1/admin/projects`, `POST /api/v1/admin/projects/:id/impersonate`, `POST /api/v1/admin/auth/exit-impersonation`, `GET /api/v1/admin/queue`, `POST /api/v1/realtime/ticket` | Matches existing `admin.routes.ts` conventions (no duplicate `/merchants` aliases). |
| **Token Secrets** | Split into 3 independent Worker secrets: `JWT_SECRET_MERCHANT`, `JWT_SECRET_ADMIN`, `JWT_SECRET_IMPERSONATION` (fail-closed in production; **zero** fallback to `ENCRYPTION_PEPPER` or `MASTER_ADMIN_KEY`). | Eliminates Admin ↔ Merchant ↔ Monitor forgery & blast radius (P0 AppSec fix). |
| **Monitor JWT Class** | `ORBIT_MONITOR_JWT` (`typ`, `aud: 'orbit-monitor-api'`, `iss: 'orbit-payment-hub'`, required `exp`, `nbf`, `iat`, `jti`, `15m` TTL, `2h` absolute cap) backed by `impersonation_sessions` table. | Supports instant server-side revocation cascade when parent `admin_sessions` ends or scope changes. |
| **Access Modes** | Default **`READ_ONLY`** (deny-by-default GET allow-list). Opt-in **`SUPPORT`** mode (requires `SUPER_ADMIN`, `ADMIN_OPERATOR`, or `admin_merchant_scopes.can_resolve_payments = true`) permitting **only** explicit audited payment/order resolution. | Safe monitoring by default; full 1-tap shortfall resolution when authorized. |
| **Realtime Auth** | Replace `?token=` / `?adminToken=` query params with `POST /api/v1/realtime/ticket` (`30s` single-use opaque ticket) + route Monitor streams strictly to `merchantId` room (never `__admin__` or `globalListeners`). | Prevents JWT leakage in edge logs & cross-tenant SSE/WS leaks. |
| **SMS / Presence Guard** | **4-layer hard block**: Android Interceptor → Android Worker/Service → Android `OrbitApiClient.ingestBatch()` → Backend `403` on `/device/ingest`, `/device/heartbeat`, `/device/ws` + skip `lastSeenAt` writes in `authDeviceMiddleware`. | Guarantees zero personal SMS leakage & zero fake online status. |
| **Underpaid UX** | Compute `escalationSummary` on read using authoritative `sms_ledger.amount` (fallback to buyer-submitted `paidAmount` only when no SMS linked) — **no silent auto-verify**. | Fixes real data gap in `checkout.service.ts` / `device.service.ts` while preventing underpayment abuse. |
| **Android Storage** | Remove silent `.getOrElse { prefs }` fallback on `EncryptedSharedPreferences`; complete `clearAuthSession()` wipe; isolate `admin*` & `impersonated*` keys from `deviceKey`. | Closes P0 plaintext token & residual PII leak on Android. |

---

## 2. Backend Changes (`backend/src/`)

### 2.1 Database Schema (`backend/src/db/schema.ts` & `bootstrap.ts`)
1. **Extend `ADMIN_ROLES`**:
   ```ts
   export const ADMIN_ROLES = ['SUPER_ADMIN', 'ADMIN_OPERATOR', 'SUPPORT_MONITOR'] as const;
   ```
2. **Extend `admin_sessions`** (`ALTER TABLE` in `bootstrap.ts`):
   - `device_type TEXT DEFAULT 'WEB' NOT NULL` (`'WEB' | 'ANDROID'`)
   - `device_name TEXT`
3. **New Table: `admin_merchant_scopes`** (per-monitor scoping, default-deny for `SUPPORT_MONITOR`):
   - `admin_user_id TEXT NOT NULL REFERENCES admin_users(id)`
   - `merchant_id TEXT NOT NULL REFERENCES merchants(id)`
   - `can_resolve_payments INTEGER NOT NULL DEFAULT 0`
   - `created_by_admin_id TEXT`
   - `created_at INTEGER NOT NULL`
   - `PRIMARY KEY (admin_user_id, merchant_id)`, `INDEX idx_admin_merchant_scopes_merchant (merchant_id)`
4. **New Table: `impersonation_sessions`** (server-side revocation & hard absolute expiry):
   - `id TEXT PRIMARY KEY` (`imp_xxxx`)
   - `parent_admin_session_id TEXT NOT NULL REFERENCES admin_sessions(id)`
   - `admin_user_id TEXT NOT NULL`
   - `target_merchant_id TEXT NOT NULL REFERENCES merchants(id)`
   - `access_mode TEXT NOT NULL` (`'READ_ONLY' | 'SUPPORT'`)
   - `device_type TEXT NOT NULL DEFAULT 'WEB'`
   - `ip_address TEXT`, `user_agent TEXT`
   - `expires_at INTEGER NOT NULL` (`+15m`), `absolute_expires_at INTEGER NOT NULL` (`+2h`)
   - `revoked_at INTEGER`, `created_at INTEGER NOT NULL`
   - Indexes: `(parent_admin_session_id, revoked_at)`, `(target_merchant_id, revoked_at)`
5. **No `merchants.underpaidToleranceBdt` auto-verify column** in Phase 1 (keeps auto-verify strictly safe).

### 2.2 Crypto, Secrets & Middleware (`crypto.ts`, `types.ts`, `middleware.ts`)
- Add `resolveMerchantJwtSecret(env)`, `resolveAdminJwtSecret(env)`, `resolveImpersonationJwtSecret(env)` — each fail-closed in prod, zero cross-fallback to `ENCRYPTION_PEPPER` / `MASTER_ADMIN_KEY`.
- Harden `verifyJwt()` in `crypto.ts`: max token length `<= 2048`, exact `alg === 'HS256'`, reject unknown `crit`, **require** `exp`, `nbf`, `iat`, `iss`, `aud`, `typ`, `jti`, clock skew `<= 30s`.
- Fix `authenticateAdminJwt()`: read live `admin_users.role` & `isActive` from D1 on every request (never stale `admin_sessions.role`). In `updateAdminUser()`, revoke all `admin_sessions` (and cascade-revoke `impersonation_sessions`) whenever `role` changes, password resets, or `isActive` becomes `false`.
- Add `requireAdminWriteMiddleware` (blocks `SUPPORT_MONITOR` on all mutating admin routes & sensitive reads like `/credentials`, `/rotate-keys`, `/auth/security`, `/settings`, `/users`, `/seed-demo`, `/delete`).
- Update `authenticateJwtSession()`:
  - Branch strictly on `ORBIT_MONITOR_JWT` (verified with `JWT_SECRET_IMPERSONATION`, `aud: 'orbit-monitor-api'`).
  - Single D1 JOIN validating `impersonation_sessions` + parent `admin_sessions` + live `admin_users` + `merchants` + (`admin_merchant_scopes` for `SUPPORT_MONITOR`).
  - Enforce **deny-by-default `assertImpersonationRouteAllowed()`**:
    - **Always `403`** (even in `SUPPORT` mode): `/device/ingest`, `/device/heartbeat`, `/device/ws`, `/device/devices/:id` (`DELETE`), `/merchants/settings`, `/merchants/keys/rotate`, `/merchants/setup-lock/*`, `/merchants/webhooks/:id/replay`, `/merchants/webhook/test`, `/wallets` writes, `/projects/:id` writes, `/payment-links` writes, `/payment-intents` create/backfill, `/orders/notify`, `/auth/logout`.
    - **`READ_ONLY` allow-list**: Explicit safe `GET`/`HEAD` endpoints only (ignore `X-HTTP-Method-Override`).
    - **`SUPPORT` additions**: Explicit `POST` allow-list for `/payments/:id/resolve`, `/payments/:id/action`, `/transactions/manual-match`, `/device/manual-match`, `/orders/:externalOrderId/action`, `/device/orders/:externalOrderId/action`, `/device/preflight/check` (read-only diagnostic — no presence write).
  - Never set a fake `userId` (`merchant_users.id`); set `authType = 'impersonation'` and `c.set('impersonation', ...)`.
  - Block `authType === 'impersonation'` in `requireOwnerRoleMiddleware`.
  - Skip `merchants.lastSeenAt` / `merchantDevices.lastSeenAt` writes in `authDeviceMiddleware` when `authType === 'impersonation'`.
  - Reject revoked/invalid `X-Device-Key` in `authDeviceMiddleware` even if a valid Bearer JWT is also present.

### 2.3 API Contracts (`admin.routes.ts`, `admin.service.ts`, `admin-auth.service.ts`, `admin.schema.ts`)
1. `POST /api/v1/admin/auth/login` — optional `deviceType: 'WEB' | 'ANDROID'`, `deviceName`. Returns `ORBIT_ADMIN_JWT` (`12h` password / `2h` master key), `session`, `admin`, `canUseSupportMode`.
2. `GET /api/v1/admin/projects` — scope-filtered for `SUPPORT_MONITOR`, redacts `webhookSecret` for `SUPPORT_MONITOR`, adds **1 grouped SQL query** returning `manualReviewCount`, `waitingCount`, `stuckCount`, `accessModeAllowed` per merchant.
3. `POST /api/v1/admin/projects/:id/impersonate` — requires Bearer `ORBIT_ADMIN_JWT` session (rejects bare `X-Admin-Key`), checks scope & `canResolvePayments`, creates `impersonation_sessions` row, logs `MONITOR_START` / `MONITOR_SWITCH` in `admin_audit_logs`, returns `{ impersonationToken, expiresAt, absoluteExpiresAt, accessMode, adminSessionId, impersonatedByAdminId, merchant: toMonitorMerchantView(...) }` (strips `webhookSecret`, `apiKey*`, `deviceApiKey*`, `fcmToken`).
4. `POST /api/v1/admin/auth/exit-impersonation` — revokes active `impersonation_sessions` row, logs `MONITOR_EXIT`, closes DO sockets tagged `imp:<sid>` with code `4001`.
5. `POST /api/v1/admin/projects/:id/payments/:paymentIntentId/resolve` — **add `recordAdminAudit()`** and **ignore client-supplied `resolvedBy`**; always record server-derived actor (`id`, `email`, `role`, `sessionId`, `impersonationSessionId`, `ipAddress`). Preserve authoritative `sms_ledger.amount` in `paidAmount` on shortfall approval.
6. `GET /api/v1/admin/queue` — accept `?status=ALL|MANUAL_REVIEW_REQUIRED|WAITING_FOR_SMS&merchantId=...`, join `payment_intents` & `sms_ledger`, include `escalationSummary`.

### 2.4 Realtime Hardening (`realtime.routes.ts`, `realtime.service.ts`, `merchant-push-hub.ts`)
- Add `POST /api/v1/realtime/ticket` (returns `30s` single-use opaque ticket bound to `sid`, `merchantId`, `authType`). Deprecate `?token=` / `?adminToken=` query params.
- Fix `GET /realtime/stream` to pass `scopedMerchantId` directly to `realtimeHub.subscribe(cb, scopedMerchantId)` (never `globalListeners` or `__admin__`).
- Fix `isAdminStream` / `isAdmin` check: `c.get('authType') !== 'impersonation' && Boolean(c.get('adminUserId'))`.
- In `MerchantPushHub`, tag sockets with `imp:<sid>` / `admin_sid:<parentSid>` and close with `4001` on session/impersonation revocation; keep `webSocketMessage` restricted strictly to `'ping' → 'pong'`.

### 2.5 Root-Cause Underpaid Summary (`verification.engine.ts`, `payments.service.ts`, `device.service.ts`)
- Add `buildEscalationSummary()` returning `code`, `expectedAmountBdt`, `uniqueAmountBdt`, `receivedAmountBdt`, `amountDeltaBdt`, `receivedAmountSource` (`'SMS_LEDGER' | 'BUYER_SUBMITTED' | 'NONE'`), `titleEn`, `explanationEn`, `explanationBn`, `recommendedAction`.
- Guard F4 with `Number.isFinite(sms.amount) && sms.amount > 0` and flag extreme overpayments for manual review; track partial-payment TrxIDs via `consumed_trx_ids` rather than a single `merchantOrders.trxId` column.
- Attach `escalationSummary` in `formatPaymentIntentView()`, `getSyncPayload().reviewIntents[]`, and `getAdminQueue()`.

---

## 3. Android App Changes (`app/app/src/main/java/com/orbitsaas/payment/`)

Full UI/UX component & motion translation spec lives in [android-compose-design.md](./android-compose-design.md).

### Summary of Kotlin Architecture
- **`PreferencesManager.kt`**: Fail-closed `EncryptedSharedPreferences` (remove `.getOrElse { prefs }`); store `adminAccessToken`, `adminSessionId`, `adminEmail`, `adminRole`, `isMonitorMode`, `activeMonitorAccessMode`, `canUseSupportMode`, `impersonatedMerchantId/Name/Slug`, `cachedMonitorProjects`; add `isSmsCaptureAllowed() = !isMonitorMode && isConfigured()`; complete `clearAuthSession()` wipe (including alert body/title/intent/ref/tab/SIM/FCM keys).
- **`OrbitApiClient.kt`**: Separate `applyAdminAuthHeaders()` vs `applyAuthHeaders()` (omit `X-Device-Key` in Monitor Mode); hard-block `ingestBatch()` when `isMonitorMode == true`; add `adminLogin()`, `adminLogout()`, `fetchMonitorProjects()`, `impersonateMerchant()`, `exitImpersonation()`, `requestRealtimeTicket()`. Handle `401` on impersonation without nuking `adminAccessToken`.
- **`MainViewModel.kt` & `VerifyViewModel.kt`**: Add atomic `switchMonitorMerchant()` with monotonic `switchEpoch` / `merchantSwitchVersion` (drops stale responses, clears all lists/cooldowns/alerts/widget, keeps old merchant on failure, suppresses local Room SMS in Monitor Mode).
- **3-Layer SMS Kill-Switch (13 files)**: Guard `SmsReceiver`, `PushListener`, `InboxScanner`, `SyncWorker`, `StickyForegroundService`, `BootReceiver`, `PackageReplacedReceiver`, `SilentWatchdogReceiver`, `SilentWatchdogScheduler`, `FcmService`, `PaymentActionReceiver`, `PersistentOrderAlertManager`, `OrbitApplication`, `MainActivity`.
- **New Native Compose Files**: `ui/components/MonitorModeComponents.kt` and `data/remote/MonitorPayloads.kt`.

---

## 4. Verification & Test Matrix (T1–T10)

| ID | Layer | Check |
|---|---|---|
| **T1** | Backend | Cross-secret JWT, missing `exp`/`nbf`/`iss`/`aud`/`typ`/`jti`, `alg: none` all return `401`. |
| **T2** | Backend | `READ_ONLY` fuzz across all mutating `POST`/`PUT`/`PATCH`/`DELETE` + `X-HTTP-Method-Override` returns `403 READ_ONLY_MONITOR_MODE`. |
| **T3** | Backend | IDOR sweep (`X-Merchant-Id`, `X-Project-Id`, URL path, JSON body) returns `403` with zero cross-tenant records. |
| **T4** | Backend | Revoking parent `admin_sessions` (logout/reset/deactivate/role change) or deleting `admin_merchant_scopes` kills Monitor HTTP (`401`) & WS/SSE (`4001`) immediately. |
| **T5** | Backend | `SUPPORT_MONITOR` denied `/credentials`, `/rotate-keys`, `/wallets` writes, `/users`, `/settings`, `/delete`, `/payments/:id/resolve` (without scope). Zero secrets in Monitor DTOs. |
| **T6** | Backend | Realtime isolation: Merchant A Monitor receives **0** Merchant B events; `?token=` query auth rejected after ticket cutover. |
| **T7** | Backend | Forged `resolvedBy` ignored; `admin_audit_logs` captures `MONITOR_START`, `MONITOR_SWITCH`, `MONITOR_EXIT`, `PAYMENT_MANUAL_RESOLVE` with server-verified actor. |
| **T8** | Backend | `verification.engine` boundary tests: `NaN/0/-10`, underpaid delta from authoritative `sms_ledger.amount`, extreme overpayment flag, partial-payment replay blocked. |
| **T9** | Android | Monitor Mode SMS/FCM isolation: mock `SMS_RECEIVED`, notification, inbox scan, heartbeat → **0** uploads, **0** `merchant_devices` created, `fcm_token` untouched. |
| **T10** | Android | Delayed Merchant A HTTP response after switch dropped via `switchEpoch`; `shared_prefs` wiped on exit; simulated Keystore failure fails closed to re-auth. |

---

## 5. Rollout Order (Zero Breaking Changes)

1. **Batch A (Backend Security Foundation)**: Split JWT secrets, tighten `verifyJwt`, live `admin_users.role` lookup + revoke on role change, add `recordAdminAudit` on manual resolve (ignore client `resolvedBy`).
2. **Batch B (Backend Monitor Mode APIs)**: `SUPPORT_MONITOR`, `admin_merchant_scopes`, `impersonation_sessions`, `ORBIT_MONITOR_JWT`, deny-by-default guard, `GET /projects` stuck counts, `impersonate` / `exit-impersonation`, `escalationSummary`, `POST /realtime/ticket`, presence/SMS safeguards.
3. **Batch C (Android Storage & Kill-Switch)**: Fail-closed `EncryptedSharedPreferences`, complete `clearAuthSession()`, `PreferencesManager` Monitor fields, 13-file SMS/service hard guards.
4. **Batch D (Android API, ViewModel & Native Compose UI)**: `MonitorPayloads`, `OrbitApiClient`, `switchEpoch` atomic switch, `MonitorModeComponents.kt`, `LoginScreen`, `DashboardScreen`, `VerifyScreen`, `PaymentIntentCard`, `SettingsScreen`, EN/BN strings.
5. **Batch E (QA & Verification)**: Run T1–T10, Gradle assemble/lint, backend typecheck/tests, Apple HIG 5-lens audit on White + Obsidian themes.
