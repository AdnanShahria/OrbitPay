# Android Native Jetpack Compose UI/UX Translation Spec

> **Design Source**: Pulled directly from **BoardUI MCP** (`segmented-control`, `dropdown`, `chip`), aligned with existing [white-black-boardui-apple-hig/spec.md](../white-black-boardui-apple-hig/spec.md), and filtered through **Apple HIG 5 Lenses** + **`unslop`**.  
> **Target**: 100% Native Kotlin + Jetpack Compose Material 3 (60/120fps GPU-rendered). **Zero WebView. Zero CSS hacks. Zero hardcoded hex colors.**

---

## 1. BoardUI / Transitions.dev / Bencho → Jetpack Compose M3 Translation Matrix

| Web Source (Pulled Spec / Physics) | Exact Web Tokens | Native Jetpack Compose M3 Translation |
|---|---|---|
| **BoardUI `segmented-control`** | Track `bg-segmented-control-background`, `p-1` (`4px`), `radius 10px` (`rounded-2lg`), `gap-0.5` (`2px`); Selected thumb white/`shadow-2xs`, `radius 6px`, `Body 1/Medium` (`14/20/500`); `200ms ease` sliding transform | `Surface(color = colorScheme.surfaceVariant, shape = RoundedCornerShape(10.dp))` with `4.dp` padding, sliding thumb animated via `animateDpAsState(spring(dampingRatio = Spring.DampingRatioNoBouncy, stiffness = Spring.StiffnessMediumLow))`, `RoundedCornerShape(6.dp)`, `colorScheme.surface`, `heightIn(min = 48.dp)` touch target (`>= 48.dp` mobile floor). |
| **BoardUI `dropdown` (Team / Account Switcher)** | Popover panel `p-2`, `gap-2`, grouped rows `px-2 py-1.5`, leading icon `size-5`, primary label + muted description, chevron rotation `200ms` | Material 3 `ModalBottomSheet(sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true))` with native `BottomSheetDefaults.DragHandle()`, `imePadding()`, searchable `OutlinedTextField`, grouped `LazyColumn` rows (`minHeight = 64.dp`, `16.dp` horizontal padding), active `Icons.Default.Check` + `surfaceVariant` highlight. |
| **BoardUI `chip` (Status / Delta Chips)** | `rounded-md` (`6px`), `px-1.5` (`6px`), `bold py-0.5 14/20/500`, `caption py-1 12/16/500`, semantic pairs (`lime`, `rose`, `yellow`, `cyan`, `neutral`, `soft`) | `Surface(shape = RoundedCornerShape(6.dp))` using `OrbitSemanticColors` semantic pairs (`statusGreen`/`StatusGreenBg`, `statusAmber`/`StatusAmberBg`, `statusRed`/`StatusRedBg`, `statusGray`/`StatusGrayBg`) + **`labelMedium` (`11.sp`) minimum floor** + `fontFeatureSettings = "tnum"` on numeric deltas + leading icon/dot **paired with text** (never color alone). |
| **Porcelain & Obsidian Theme Tokens** | Light: `#FAFAFA` / `#FFFFFF` / `#F4F4F6` / `#E4E4E7`; Dark: `#050506` / `#0D0D0F` / `#141417` / `#1FFFFFFF` | Use `MaterialTheme.colorScheme.*` & `OrbitSemanticColors.*` (`Theme.kt:18–48`, `Color.kt:6–66`). **Replace** legacy raw `StatusRed` (`#EF4444`) in `SettingsScreen.kt:751` with `OrbitSemanticColors.statusRed`. |
| **Transitions.dev Spring / Pill Motion** | Purposeful, brief, cancellable `180–220ms` transform/opacity | `OrbitMotion.SnapSpring = spring<Dp>(dampingRatio = Spring.DampingRatioNoBouncy, stiffness = Spring.StiffnessMediumLow)` + `rememberReducedMotion()` checking `Settings.Global.ANIMATOR_DURATION_SCALE == 0f` (switches to `snap()` / `tween(80)`). |
| **Bencho Crossfade / Tactile Press** | Smooth state swap without layout thrash or flash | `AnimatedContent(targetState = state.impersonatedMerchantId, transitionSpec = { (fadeIn(tween(180)) + scaleIn(0.98f, tween(180))) togetherWith fadeOut(tween(120)) })` + `Modifier.graphicsLayer { scaleX = s; scaleY = s }` (draw-phase only, zero recomposition cost!). |
| **Liquid Glass Layer Rule (Apple HIG)** | Blur/translucency only on floating functional chrome | Solid opaque surfaces (`alpha >= 0.96f`) for all scrolling list cards, profiles, and rows. Translucent scrim/elevation reserved strictly for the floating `ModalBottomSheet` scrim & sticky top chrome (`tonalElevation = 0.dp` + `1.dp` hairline divider). |

---

## 2. Mobile Screen Hierarchy & Wireframes

### A. `LoginScreen.kt` (Dual-Mode Entry)
- Default remains familiar **Merchant Login**.
- Segmented pill above form: **`[ Merchant | Support / Monitor ]`** (`48.dp` min height).
- In `Support / Monitor` mode:
  - Quiet helper caption: *"View client dashboards safely. Personal SMS stays private."*
  - CTA: **`Sign in as Monitor`** → calls `POST /api/v1/admin/auth/login`.
  - Hides `Manual Setup (Device Key)` button completely.
  - Auto-opens `MerchantSwitcherSheet` on first sign-in.

### B. Slim Global `MonitorStatusStrip` (`MainActivity.kt`)
- Visible **only** when `isMonitorMode == true`, docked above `NavHost` (below status bar).
- `36.dp` visual surface, `1.dp` bottom `outline` divider, `48.dp` touch target on **`Switch`**.
- Text: `● Viewing: <StoreName> · Read-Only · SMS Off` (or `Support` when in `SUPPORT` mode).

### C. `ActiveMerchantPill` Placement (Avoids TopAppBar Crowding!)
- **`DashboardScreen.kt`**: Existing `TopAppBar.actions` already has **4 icons** (`Search`, `Theme`, `Sync`, `Settings` = `192dp`). Place `ActiveMerchantPill` cleanly at the top of the `LazyColumn` content feed (`[●] <StoreName> · [3 stuck] ▾`, `minHeight = 48.dp`, `tnum`), while keeping store title clickable too.
- **`VerifyScreen.kt`**: Only 2 action icons — embed compact `ActiveMerchantPill` directly in `TopAppBar.title` subtitle area.

### D. `MonitorProfileCard` (Top of `SettingsScreen.kt` when `isMonitorMode == true`)
- `44.dp` avatar (`RoundedCornerShape(12.dp)`), `adminEmail`, **Role Chip** (`SUPPORT MONITOR` / `SUPER ADMIN`).
- Active Merchant summary: `Viewing: <StoreName>` + slug + **`SMS Sync: Off (Protected)`** green pill.
- Access Mode segmented toggle (shown only if `canUseSupportMode == true`): **`[ Read-Only | Support ]`** with inline note *"Audit-logged actions enabled."*
- **`Switch Merchant`** (`OutlinedButton`, `48.dp`) → opens shared `MerchantSwitcherSheet`.
- **`Exit Monitor Mode`** (`OutlinedButton`, `48.dp`, `OrbitSemanticColors.statusRed`) → confirmation `AlertDialog` with `Cancel`.
- Hide Merchant-only **Home Screen Widget** pin card and **SIM Preflight** prompts while in Monitor Mode.

### E. Shared `MerchantSwitcherSheet` (`ModalBottomSheet` in `MainActivity.kt`)
- Header: `"Switch Merchant"` + total count (`tnum`) + close icon (`48.dp`).
- Live search `OutlinedTextField`: `"Search store, slug, or ID…"`.
- Rows (`minHeight = 64.dp`):
  - Semantic status dot + text (`Online` / `Offline`).
  - Store name (`titleMedium`, `SemiBold`) + slug (`labelMedium`, monospace muted).
  - Right: Stuck delta badge (`3 stuck`, `statusAmber`/`StatusAmberBg`, `tnum`) when `stuckCount > 0`.
  - Active row: `Icons.Default.Check` + `surfaceVariant` background.
  - Access mode chip (`Read-Only` / `Support`).
- Loading state: 3–4 calm shimmer skeleton rows (never a blank sheet).

### F. Plain-Language `UnderpaidDeltaBadge` (`PaymentIntentCard.kt` & `VerifyScreen.kt`)
- Replaces raw `reason.replace("_", " ")` (`PaymentIntentCard.kt:519`).
- Driven directly by server `escalationSummary` (authoritative `sms_ledger.amount` vs `baseAmount`):
  - **Underpaid (EN)**: `Short by ৳5 (৳500 / ৳495)`
  - **Underpaid (BN)**: `৳5 কম পেয়েছেন (৳500 / ৳495)`
  - **Overpaid (EN / BN)**: `Extra ৳10 received` / `৳10 বেশি পেয়েছেন`
  - **Base amount fallback off / Stale SMS**: clear human sentence (zero `SCREAMING_SNAKE_CASE`).
- **`READ_ONLY` mode**: Hides Approve/Reject/Unverify/Manual Match/Webhook buttons; displays quiet note `"Read-Only Monitor — switch to Support mode to resolve."`
- **`SUPPORT` mode**: Shows `"Support Resolve"` button opening `SupportResolveSheet` with expected/received/delta readout + mandatory audit reason field.

---

## 3. Apple HIG 5-Lens & `unslop` Gate

- **Lens 1 — Accessibility (Critical)**:
  - Typography floor **`>= 11.sp`** (`labelMedium`) on all new/touched Monitor UI (avoiding existing `Type.kt:64` `10.sp` `labelSmall`).
  - Contrast verified WCAG AA: `StatusGreenLight` `#047857`/white = `5.5:1`, `StatusAmberLight` `#B45309`/white = `5.0:1`, `StatusRedLight` `#B91C1C`/white = `6.5:1`.
  - All pills, rows, close buttons, toggles, and action buttons **`>= 48.dp`**.
  - Never color alone (every status dot pairs with explicit text).
  - `rememberReducedMotion()` honored on every transition & spring.
- **Lens 2 — Platform Conventions (High)**: Native M3 `ModalBottomSheet` with grabber & swipe-to-dismiss; one sheet at a time; safe-area & `imePadding()`; respects Light/Dark toggle without forced hacks.
- **Lens 3 — Visual Craft & `unslop` (High)**: Neutral Porcelain/Obsidian palette; zero purple/neon glows, zero emoji clutter, zero uppercase tracked labels, `tabular-nums` on every monetary figure & badge count. **One signature moment**: the tactile `ActiveMerchantPill` + `AnimatedContent` switch crossfade showing live stuck counts.
- **Lens 4 — Interaction (Medium)**: Skeleton loading rows; atomic switch failure leaves prior merchant intact; destructive Exit confirmation; `READ_ONLY` hides unavailable controls instead of throwing error toasts.
- **Lens 5 — Copy & Writing (Medium)**: Plain Bangla + English; action-specific labels (`"Switch Merchant"`, `"Exit Monitor Mode"`, `"Sign in as Monitor"`, `"Support Resolve"`).
