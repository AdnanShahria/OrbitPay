# Task Breakdown: Monitor Mode, Profile & Merchant Switcher

> **Status**: Design Complete — Pending User Approval Before Starting Code Edits  
> **Companion Docs**: [spec.md](./spec.md) · [plan.md](./plan.md) · [android-compose-design.md](./android-compose-design.md)

---

## Batch A — Backend Security Foundation *(Owner: Logic / Security)*
- [ ] **A1 `[Security]`** Split `resolveJwtSecret()` into `resolveMerchantJwtSecret()`, `resolveAdminJwtSecret()`, and `resolveImpersonationJwtSecret()` in `backend/src/shared/middleware.ts` (fail-closed in prod; no fallback to `ENCRYPTION_PEPPER` / `MASTER_ADMIN_KEY`).
- [ ] **A2 `[Security]`** Harden `verifyJwt()` in `backend/src/shared/crypto.ts`: max length `2048`, exact `alg: 'HS256'`, reject unknown `crit`, require `exp`, `nbf`, `iat`, `iss`, `aud`, `typ`, `jti`, `<= 30s` skew.
- [ ] **A3 `[Security]`** Update `authenticateAdminJwt()` to load live `admin_users.role` & `isActive`; update `updateAdminUser()` in `admin-auth.service.ts` to revoke all `admin_sessions` (+ cascade `impersonation_sessions`) on role change, password reset, or deactivation.
- [ ] **A4 `[Security]`** Add `recordAdminAudit()` to `POST /api/v1/admin/projects/:id/payments/:paymentIntentId/resolve` in `admin.routes.ts` and ignore client-supplied `resolvedBy`.
- [ ] **A5 `[Security]`** Reject invalid/revoked `X-Device-Key` in `authDeviceMiddleware` even when combined with a valid Bearer JWT.
- [ ] **A6 `[Logic]`** Add `Number.isFinite(sms.amount) && sms.amount > 0` check, anomalous overpayment flag, and `consumed_trx_ids`-based partial-payment idempotency check in `verification.engine.ts`.

## Batch B — Backend Monitor Mode APIs & Diagnostics *(Owner: Logic — parallelizable after A1–A3)*
- [ ] **B1 `[Logic]`** Add `'SUPPORT_MONITOR'` to `ADMIN_ROLES`, add `deviceType`/`deviceName` to `adminSessions`, add `adminMerchantScopes` & `impersonationSessions` tables in `backend/src/db/schema.ts` and idempotent DDL/`ALTER TABLE` in `backend/src/db/bootstrap.ts`.
- [ ] **B2 `[Logic]`** Add `requireAdminWriteMiddleware` in `middleware.ts` and apply to all mutating/sensitive routes in `admin.routes.ts` (`/credentials`, `/rotate-keys`, `/wallets` writes, `/users`, `/settings`, `/seed-demo`, `/delete`, `/auth/security`).
- [ ] **B3 `[Logic]`** Extend `adminLoginSchema` & login services (`deviceType`, `deviceName`); add `impersonateProjectSchema`, `exitImpersonationSchema`, `adminQueueQuerySchema` in `admin.schema.ts`.
- [ ] **B4 `[Logic]`** Implement `issueImpersonationToken()`, `exitImpersonation()`, and `toMonitorMerchantView()` (strip secrets) in `admin-auth.service.ts`; mount `POST /api/v1/admin/projects/:id/impersonate` & `POST /api/v1/admin/auth/exit-impersonation` in `admin.routes.ts`.
- [ ] **B5 `[Logic]`** Update `authenticateJwtSession()` for `ORBIT_MONITOR_JWT` (single D1 JOIN verifying `impersonation_sessions` + parent `admin_sessions` + live `admin_users` + `merchants` + scope) + deny-by-default `assertImpersonationRouteAllowed()` (ignore `X-HTTP-Method-Override`). Block impersonation in `requireOwnerRoleMiddleware`, `/device/ingest`, `/device/heartbeat`, `/device/ws`, `/auth/logout`; skip `lastSeenAt` writes in `authDeviceMiddleware`.
- [ ] **B6 `[Logic]`** Update `getAdminProjects()` with `SUPPORT_MONITOR` scope filter, `webhookSecret` redaction, and **1 grouped SQL query** for `manualReviewCount`, `waitingCount`, `stuckCount`, `accessModeAllowed`.
- [ ] **B7 `[Logic]`** Add `buildEscalationSummary()` (EN/BN copy + authoritative `sms_ledger.amount` delta) in `verification.engine.ts`; attach to `formatPaymentIntentView()`, `getSyncPayload().reviewIntents[]`, and `getAdminQueue()` (add `?status=` filter to include `MANUAL_REVIEW_REQUIRED`).
- [ ] **B8 `[Security]`** Add `POST /api/v1/realtime/ticket` (30s single-use ticket); pass `scopedMerchantId` into `realtimeHub.subscribe()`; fix `isAdminStream` check to exclude `authType === 'impersonation'`; tag DO sockets with `imp:<sid>`/`admin_sid:<parentSid>` and close with `4001` on revocation.
- [ ] **B9 `[Logic]`** Update `inferResolutionSource()` and `resolvePaymentIntent()` in `payments.service.ts` / `transactions.service.ts` to record impersonation actor provenance in `resolvedByJson` and preserve actual `sms_ledger.amount` on shortfall approve.

## Batch C — Android Storage Hardening & 3-Layer SMS Kill-Switch *(Owner: Android Logic — parallelizable with Batch B)*
- [ ] **C1 `[Security]`** Remove silent `.getOrElse { prefs }` fallback in `PreferencesManager.kt`; fail closed to re-auth state on Keystore error.
- [ ] **C2 `[Security]`** Complete `clearAuthSession()` in `PreferencesManager.kt` to clear all pending alert title/body/intent/ref/tab/SIM/FCM/heartbeat keys.
- [ ] **C3 `[Logic]`** Add `adminAccessToken`, `adminSessionId`, `adminEmail`, `adminRole`, `isMonitorMode`, `activeMonitorAccessMode`, `canUseSupportMode`, `impersonatedMerchantId/Name/Slug`, `cachedMonitorProjects`, `isSmsCaptureAllowed()`, `clearMonitorSession()`, and `clearImpersonationOnly()` to `PreferencesManager.kt`; update `isConfigured()` & `isLoggedIn()`.
- [ ] **C4 `[Security]`** Add `if (prefs.isMonitorMode) return` hard kill-switch across all 13 entry points: `SmsReceiver.kt`, `PushListener.kt`, `InboxScanner.kt`, `SyncWorker.kt`, `StickyForegroundService.kt`, `BootReceiver.kt`, `PackageReplacedReceiver.kt`, `SilentWatchdogReceiver.kt`, `SilentWatchdogScheduler.kt`, `FcmService.kt`, `PaymentActionReceiver.kt`, `PersistentOrderAlertManager.kt`, `OrbitApplication.kt`, and `MainActivity.kt` (`checkAndStartForegroundService()`).

## Batch D — Android API, State & Native Jetpack Compose UI *(Owner: Android UI / Logic — after C1–C4 & B4/B6/B7)*
- [ ] **D1 `[Logic]`** Create `data/remote/MonitorPayloads.kt` (`AdminLoginRequest/Data`, `MonitorMerchantSummaryDto`, `ImpersonateRequest/Data`, `EscalationSummaryDto`).
- [ ] **D2 `[Logic]`** Update `OrbitApiClient.kt`: `applyAdminAuthHeaders()`, omit `X-Device-Key` in Monitor Mode, hard-block `ingestBatch()` when `isMonitorMode == true`, add `adminLogin()`, `adminLogout()`, `fetchMonitorProjects()`, `impersonateMerchant()`, `exitImpersonation()`, `requestRealtimeTicket()`, preserve `adminAccessToken` on impersonated `401`.
- [ ] **D3 `[Logic]`** Update `MainViewModel.kt` & `VerifyViewModel.kt`: monitor state fields, `loginMonitorAdmin()`, `logoutMonitorAdmin()`, `refreshMonitorMerchants()`, atomic `switchMonitorMerchant()` with monotonic `switchEpoch`/`merchantSwitchVersion`, suppress Room SMS in Monitor Mode, clear widget in Monitor Mode, guard `syncNow()`.
- [ ] **D4 `[UI]`** Create `ui/components/MonitorModeComponents.kt` implementing BoardUI + Apple HIG translated native Compose components: `OrbitMotion` springs, `rememberReducedMotion()`, `MonitorStatusStrip`, `ActiveMerchantPill`, `MonitorProfileCard`, `MerchantSwitcherSheet` (`ModalBottomSheet` + search + skeleton rows), `SupportResolveSheet`, `UnderpaidDeltaBadge`, and `formatEscalationBadge()`.
- [ ] **D5 `[UI]`** Integrate `MonitorStatusStrip` + single shared `MerchantSwitcherSheet` in `MainActivity.kt`.
- [ ] **D6 `[UI]`** Add `Merchant` | `Support / Monitor` segmented pill in `LoginScreen.kt` (hide Manual Device Key in Monitor Mode).
- [ ] **D7 `[UI]`** Add `ActiveMerchantPill` (below TopAppBar on `DashboardScreen.kt` to avoid 4-icon crowding; in TopAppBar subtitle on `VerifyScreen.kt`), wrap feeds in `AnimatedContent`.
- [ ] **D8 `[UI]`** Replace raw `reason.replace("_", " ")` in `PaymentIntentCard.kt:519` with `UnderpaidDeltaBadge`; lock/hide mutation buttons in `READ_ONLY` mode; wire `SupportResolveSheet` in `SUPPORT` mode.
- [ ] **D9 `[UI]`** Insert `MonitorProfileCard` at top of `SettingsScreen.kt`, hide Widget Pin card & SIM diagnostics in Monitor Mode, replace raw `StatusRed` with `OrbitSemanticColors.statusRed`, ensure `>= 48.dp` touch targets.
- [ ] **D10 `[UI]`** Add complete English + Bangla copy in `res/values/strings.xml` and `res/values-bn/strings.xml`.

## Batch E — Verification & Convergence *(Owner: QA / Security)*
- [ ] **E1 `[QA]`** Execute Backend tests **T1–T8** (JWT isolation, `READ_ONLY` fuzz, IDOR sweep, revocation cascade, `SUPPORT_MONITOR` RBAC, realtime room isolation, audit integrity, verification engine boundaries).
- [ ] **E2 `[QA]`** Execute Android tests **T9–T10** (SMS/FCM kill-switch, `switchEpoch` race test, `shared_prefs` wipe check, simulated Keystore failure fail-closed).
- [ ] **E3 `[QA]`** Run backend typecheck/build + Android Gradle build/lint.
- [ ] **E4 `[UI]`** Complete Apple HIG 5-Lens check on White (Porcelain) + Dark (Obsidian) themes: contrast `>= 4.5:1`, min `11.sp`, `>= 48.dp` targets, `tabular-nums`, reduced motion, zero raw enums.
