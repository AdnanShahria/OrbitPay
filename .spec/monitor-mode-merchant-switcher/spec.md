# Feature Specification: Monitor Mode, Profile & Merchant Switcher (Android-First)

> **Status**: Design Complete — Pending User Approval Before Implementation  
> **Primary Target**: Android Companion App (Kotlin + Jetpack Compose Material 3) + Backend (Cloudflare Workers + D1 + Drizzle)  
> **Secondary / Deferred**: Web Portal UI (reuses exact same Backend endpoints later; zero extra web work required now)  
> **Governance**: Transparent Support Policy — merchants are informed during onboarding that authorized Orbit Support may occasionally inspect accounts to verify transactions and keep operations optimal. **No hidden `merchant_users` backdoors.**

---

## 1. Problem Statement

Currently, Orbit Payment merchants who are unfamiliar with verification rules (for example, why a customer who paid ৳2 or ৳5 less is stuck in manual review) ask the platform owner for help. Checking each store currently forces the owner to:
- Request each merchant's ID and password.
- Repeatedly log out and log back in across 3+ accounts.
- Risk accidentally pairing their personal Android phone as a merchant's SMS-listening device.

---

## 2. Goals & Non-Goals

### Goals
1. **Single Support / Monitor Login on Android**: Log in once with an Admin / `SUPPORT_MONITOR` account via `/api/v1/admin/auth/login`.
2. **Instant Merchant Switcher (Zero Logout/Login)**: Open a searchable `ModalBottomSheet` from Top Bar, Dashboard, Verify, or Settings (`MonitorProfileCard`) to switch between merchants smoothly with stuck/underpaid count badges.
3. **Default `READ_ONLY` + Opt-In `SUPPORT` Mode**: Inspect dashboards, orders, intents, and SMS logs safely in `READ_ONLY`; switch to audited `SUPPORT` mode (when permitted by role/scope) solely to resolve stuck payments.
4. **3-Layer Personal SMS & Push Protection**: Monitor's own phone SMS, notifications, FCM token, and heartbeats can **never** pollute any client's `sms_ledger`, `merchant_devices`, or online presence.
5. **Root-Cause Underpaid Clarity (৳2 / ৳5)**: Display authoritative Bangla + English shortfall deltas (`sms_ledger.amount` vs `baseAmount`) directly on pending review cards without needing to decode raw `UNDERPAID_AMOUNT` enums.
6. **Hardened Security & Auditability**: Separate JWT secrets & claims, server-side `impersonation_sessions` revocation cascade, deny-by-default `READ_ONLY` guard, and immutable `admin_audit_logs`.

### Non-Goals
- Building a dedicated Web Monitor / Switcher UI right now (backend supports `deviceType: 'WEB'` seamlessly when needed later).
- Creating silent hidden `merchant_users` accounts or bypassing audit logs.
- Auto-verifying underpaid amounts silently (auto-verify stays strict; humans approve shortfalls explicitly with audit trails).
- Embedding WebViews or CSS hacks inside Android (100% native 60/120fps Jetpack Compose Material 3).

---

## 3. User Stories

- **US-1 (Monitor Login)**: As a Support Operator, I can toggle to `Support / Monitor` on the Android login screen and sign in once with my Admin/Monitor email and password without registering my phone as an SMS listener.
- **US-2 (Merchant Switcher)**: As a Support Operator, I can tap the active-merchant pill (or `"Switch Merchant"` in Settings) to open a searchable bottom sheet showing all authorized merchants, their live status dot + text label, and their stuck/underpaid payment count badge, and switch instantaneously with no data bleed from the previous store.
- **US-3 (Monitor Profile in Settings)**: As a Support Operator, I can view my Monitor email, role badge, active merchant, SMS protection status (`SMS Sync: Off`), toggle `Read-Only` ↔ `Support` (if authorized), switch merchants, or exit Monitor Mode cleanly with confirmation.
- **US-4 (Underpaid Diagnostics)**: As a Merchant or Support Operator, I can immediately read why a payment did not auto-verify in Bangla or English (e.g., `"৳5 কম পেয়েছেন (৳500 / ৳495)"` / `"Short by ৳5 (৳500 / ৳495)"`) derived from the authoritative received `sms_ledger.amount`, and optionally resolve it in `SUPPORT` mode.
- **US-5 (Complete Session Safety)**: As a Platform SuperAdmin, I can revoke an operator's session, demote their role, or remove a merchant scope row and immediately terminate all active impersonation sessions and WebSockets.

---

## 4. Functional Acceptance Criteria (Given / When / Then)

- **AC-FUNC-1 (Unified Single Login)**: *Given* a user selects `Support / Monitor` on Android `LoginScreen`, *when* they sign in with valid `admin_users` credentials, *then* the app calls `POST /api/v1/admin/auth/login`, stores the admin token strictly in `EncryptedSharedPreferences`, sets `isMonitorMode = true`, **does not** register a `merchant_devices` row, **does not** show Manual Device-Key setup, and opens the Merchant Switcher sheet.
- **AC-FUNC-2 (Instant Atomic Switch)**: *Given* the operator is viewing Merchant A in Monitor Mode, *when* they pick Merchant B in `MerchantSwitcherSheet`, *then* the app calls `POST /api/v1/admin/projects/:id/impersonate`, cancels old coroutines/sockets, wipes Merchant A's in-memory lists/alerts/widget, bumps `switchEpoch`, clears local `deviceKey`, and crossfades smoothly into Merchant B. If the API call fails, Merchant A stays intact with an inline error.
- **AC-FUNC-3 (Zero SMS/Presence Pollution)**: *Given* `isMonitorMode == true`, *when* an MFS SMS, push notification, inbox scan, periodic `SyncWorker`, boot receiver, or heartbeat runs on the operator's phone, *then* nothing is uploaded to the server, local Room SMS rows are hidden from UI, the home widget stays cleared, and the client's `merchants.last_seen_at` / `fcm_token` / `androidSockets` remain untouched.
- **AC-FUNC-4 (Switcher Stuck Badges)**: *Given* `GET /api/v1/admin/projects` is called by an Admin/Monitor, *when* the response returns, *then* each merchant summary includes `manualReviewCount`, `waitingCount`, `stuckCount`, and `accessModeAllowed` computed in **one grouped SQL query** (zero N+1 overhead).
- **AC-FUNC-5 (Authoritative Underpaid Delta)**: *Given* a payment intent has `baseAmount = 500` and linked `sms_ledger.amount = 495` (even if buyer typed `500`), *when* the intent is returned in `/payment-intents`, `/device/sync`, `/admin/queue`, or `/admin/projects/:id/inspect`, *then* `escalationSummary` reports `receivedAmountBdt: 495`, `amountDeltaBdt: -5`, `receivedAmountSource: 'SMS_LEDGER'`, plus Bangla and English explanations.
- **AC-FUNC-6 (Mode-Aware Controls)**: *Given* `activeMonitorAccessMode == 'READ_ONLY'`, *when* viewing `DashboardScreen` or `VerifyScreen`, *then* Approve/Reject/Unverify/Manual Match/Webhook buttons are hidden and replaced by a calm `"Read-Only Monitor — switch to Support mode to resolve."` label. Switching to `SUPPORT` (if allowed) reveals a single `"Support Resolve"` sheet requiring an explicit audit reason.
- **AC-FUNC-7 (UI Craft & Accessibility)**: *Given* Light (Porcelain `#FAFAFA`) and Dark (Obsidian `#050506`) themes on Android, *when* inspecting any new Monitor UI, *then* text uses `>= 11.sp` (`labelMedium` minimum), contrast is `>= 4.5:1`, all interactive controls are `>= 48.dp`, all amounts/badges use `tabular-nums`, status dots always pair with text labels, and `rememberReducedMotion()` disables springs/scaling when animator scale is `0`.

---

## 5. Security Acceptance Criteria (Given / When / Then)

- **AC-SEC-1 (Token Isolation)**: *Given* a valid `ORBIT_MERCHANT_JWT` or `ORBIT_MONITOR_JWT`, *when* sent to `/api/v1/admin/*` (excluding `/auth/exit-impersonation`), *then* the backend returns `401 Unauthorized`.
- **AC-SEC-2 (Split Secrets & Strict Claims)**: *Given* a JWT missing `exp`, `nbf`, `iss`, `aud`, `typ`, or `jti`, using `alg: none`, or signed with the wrong token-class secret (`JWT_SECRET_MERCHANT` vs `JWT_SECRET_ADMIN` vs `JWT_SECRET_IMPERSONATION`), *then* it is rejected with `401 Unauthorized`.
- **AC-SEC-3 (Deny-by-Default `READ_ONLY`)**: *Given* an `ORBIT_MONITOR_JWT` with `accessMode: 'READ_ONLY'`, *when* issuing any non-allow-listed `POST`/`PUT`/`PATCH`/`DELETE` (including `X-HTTP-Method-Override`), *then* the backend returns `403 READ_ONLY_MONITOR_MODE`, leaves D1 unchanged, and audits the attempt (rate-limited).
- **AC-SEC-4 (Strict Tenant Scoping / Anti-IDOR)**: *Given* an `ORBIT_MONITOR_JWT` scoped to Merchant A, *when* passing `X-Merchant-Id: mer_B`, `X-Project-Id: prj_of_mer_B`, or `/projects/mer_B/...`, *then* the backend returns `403 Forbidden` with zero Merchant B data.
- **AC-SEC-5 (Parent Session & Scope Revocation Cascade)**: *Given* an active `ORBIT_MONITOR_JWT` tied to `admin_session` S1 and `impersonation_sessions` row I1, *when* S1 is revoked (logout, logout-all, deactivation, password reset, or role downgrade) or the `admin_merchant_scopes` row is deleted, *then* the next HTTP call returns `401` and any open Monitor SSE/WS disconnects within 5 seconds.
- **AC-SEC-6 (`SUPPORT_MONITOR` Least Privilege)**: *Given* role `SUPPORT_MONITOR`, *when* calling `/credentials`, `/rotate-keys`, `/users`, `/settings`, `/wallets` writes, `/delete`, `/seed-demo`, or `/payments/:id/resolve` (without scope `canResolvePayments`), *then* the backend returns `403 Forbidden`.
- **AC-SEC-7 (Zero Cross-Merchant SMS / Push Hijack)**: *Given* an `ORBIT_MONITOR_JWT` (even in `SUPPORT` mode), *when* calling `/api/v1/device/ingest`, `/api/v1/device/heartbeat`, `/api/v1/device/ws`, or `/api/v1/auth/logout`, *then* the backend returns `403 Forbidden`.
- **AC-SEC-8 (Secret Redaction)**: *Given* an `ORBIT_MONITOR_JWT` or `SUPPORT_MONITOR` session, *when* reading merchant/project profiles, *then* `webhookSecret`, `apiKey`, `apiKeyEncrypted`, `deviceApiKey`, `telegramBotToken`, and raw `fcmToken` are omitted/redacted.
- **AC-SEC-9 (Atomic Switch Race Protection)**: *Given* a slow HTTP response for Merchant A resolves after switching to Merchant B, *when* the coroutine resumes, *then* the stale payload is discarded via `switchEpoch` and never rendered under Merchant B.
- **AC-SEC-10 (Fail-Closed Android Storage & Audit Integrity)**: *Given* `EncryptedSharedPreferences` fails to initialize on Android, *when* the app boots or saves tokens, *then* it fails closed to a re-auth screen without writing secrets to plaintext `SharedPreferences`. *Given* any Monitor start/switch/exit or manual payment resolution, *when* executed, *then* `admin_audit_logs` records an immutable server-derived actor (client-supplied `resolvedBy` is ignored).
