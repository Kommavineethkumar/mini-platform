# Live Menu Bar and Notch Island Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the menu bar popover into a live Mini surface with in-place actions, let apps place content in it, and add a macOS notch island that can be switched on in Settings.

**Architecture:** The main shell webview stays the single owner of live state. It folds what it already holds into one redacted `GlanceModel` and posts it to native; native caches it and pushes it into the popover and notch webviews. Those two windows are presenters only: they draw the model and send `glance.act` messages back through native to the main shell, which checks each one against the current model and performs it with existing functions.

**Tech Stack:** Rust (`mini-desktop`, `mini-host`, `mini-contract`; tao/wry, objc2 on macOS), Preact + signals + TypeScript (`ui/shell`), vitest, `sdk/types`.

**Spec:** `docs/superpowers/specs/2026-11-21-menubar-island-design.md`

## Global Constraints

- No second registry of activities or status items anywhere. `state/islandActivities.ts` remains the only owner.
- The popover and notch windows never call the host API and never use the shell token.
- Redaction (locked, Presenting, Do Not Disturb) is applied in the main shell before the model is posted.
- No new host endpoint and no new token kind.
- Widget placements stay a closed set: `"topbar"`, `"sidebar"`, `"dashboard"`, and now `"menubar"`. The same list must change in `crates/mini-contract/src/widgets.rs`, `crates/mini-contract/src/surfaces.rs`, `sdk/types/widgets.ts`, `sdk/types/surfaces.ts`, the manifest JSON schema, and `docs/CONTRACT.md`.
- The notch is macOS only and off by default. On Windows and Linux the setting row says it is available on Mac.
- Only public AppKit API, through the objc2 crates already in the workspace. No new dependencies.
- Clippy runs per crate (`cargo clippy -p <crate>`), never `--workspace`.
- No sound, no animation loops, nothing that ignores Do Not Disturb.
- Popover size: 360 wide, height fits content up to 560.
- Caps: 3 requests shown then "N more"; 4 activities; 6 pinned quick actions; menu bar widgets max 4.

## Review Focus

1. Main window hidden (background running) while the popover is opened: the model must still be current and Allow must still work. Test: Task 2 `publishes while the document is hidden`.
2. A `glance.act` naming a request that was decided a moment ago elsewhere: nothing is sent to the host and the popover gets `ok: false`. Test: Task 2 `rejects an act that is not in the current model`.
3. Session locks while the popover is open: the next model carries no titles, no request summaries and no actions; widget watching stops. Test: Task 1 `locked model carries counts only`, Task 5 `stops watching on lock`.
4. A model larger than expected (an app with long text, many activities): the model is capped before posting and native refuses anything over 64 KiB rather than evaluating it. Tests: Task 1 `caps every list`, Task 3 `glance over 64 KiB is refused`.
5. A display without a notch, or the built-in display closed: the island falls back to a centred pill under the menu bar and never covers menu items. Test: Task 7 `geometry without a notch`.

---

### Task 1: The glance model (pure)

**Files:**
- Create: `ui/shell/src/state/glanceModel.ts`
- Test: `ui/shell/src/state/glanceModel.ui.test.ts`

**Interfaces:**
- Consumes: `PresentedActivity`, `AudienceContext`, `buildPresented` from `state/islandActivities.ts`; `ApprovalRequest` from the store; `ShownStatus` from `state/status.ts`; `redactWidgetOutput`.
- Produces:

```ts
export const GLANCE_VERSION = 1;
export const GLANCE_REQUESTS_MAX = 3;
export const GLANCE_ACTIVITIES_MAX = 4;
export const GLANCE_ACTIONS_MAX = 6;
export const GLANCE_WIDGETS_MAX = 4;
export type GlanceAudience = "open" | "locked" | "presenting" | "dnd";
export interface GlanceRequest { id: string; appId: string; appName: string; summary: string; risk: "low" | "medium" | "high"; inPlace: boolean }
export interface GlanceActivity { key: string; appId: string; appName: string; title: string; subtitle?: string; icon?: string; progress?: number; tint?: string; actions: { id: string; label: string }[] }
export interface GlanceStatus { appId: string; id: string; text?: string; icon?: string; tint?: string }
export interface GlanceWidget { appId: string; widget: string; title: string; text: string }
export interface GlanceAction { appId: string; id: string; label: string; icon?: string }
export interface GlanceModel {
  v: 1; audience: GlanceAudience;
  requests: GlanceRequest[]; requestsMore: number;
  activities: GlanceActivity[]; status: GlanceStatus[];
  widgets: GlanceWidget[]; actions: GlanceAction[];
  counts: { requests: number; urgent: number; activities: number };
}
export interface GlanceInput { audience: GlanceAudience; requests: ApprovalRequest[]; activities: PresentedActivity[]; status: GlanceStatus[]; widgets: GlanceWidget[]; actions: GlanceAction[]; nameOf: (appId: string) => string }
export function buildGlance(input: GlanceInput): GlanceModel;
export function glanceAllows(model: GlanceModel, act: GlanceAct): boolean;
export type GlanceAct =
  | { kind: "decide"; id: string; decision: "allow" | "deny" }
  | { kind: "activity"; key: string; action: string }
  | { kind: "action"; appId: string; id: string }
  | { kind: "open"; target: "mini" | "requests" | "customize" | { appId: string } };
export function parseGlanceAct(raw: unknown): GlanceAct | null;
```

Rules the tests pin: `inPlace` is true only for risk `low` or `medium` and only when the request kind is not Credential, Install, Update or Question. `urgent` counts high-risk requests. Requests are newest first. With audience `locked`, every list is empty and only `counts` is filled. With `presenting`, request summaries become `"Details hidden"` and activities are those `forAudience` returns. With `dnd`, content is unchanged (DND only silences the tray badge). Strings are trimmed to 120 characters.

- [ ] **Step 1:** Write failing tests: `open model lists requests newest first`, `caps every list` (5 requests gives 3 and `requestsMore: 2`; 6 activities gives 4; 9 actions gives 6; 7 widgets gives 4), `high risk is never in place`, `credential and install are never in place`, `locked model carries counts only`, `presenting hides request summaries`, `glanceAllows accepts only what the model shows` (deny is allowed for any listed request, allow only when `inPlace`), `parseGlanceAct rejects unknown kinds and extra-long ids`.
- [ ] **Step 2:** Run `pnpm --filter shell test glanceModel` and see them fail.
- [ ] **Step 3:** Implement the module. No imports from the store's signals; inputs only.
- [ ] **Step 4:** Run the tests and `pnpm --filter shell typecheck`; both pass.
- [ ] **Step 5:** Commit: `Glance model: one redacted summary of what Mini is doing`.

### Task 2: Publish the model and perform acts in the main shell

**Files:**
- Create: `ui/shell/src/state/glanceWire.ts`
- Modify: `ui/shell/src/state/desktopBridge.ts`, `ui/shell/src/main.tsx`
- Test: `ui/shell/src/state/glanceWire.ui.test.ts`

**Interfaces:**
- Consumes: Task 1; `pendingRequests`, `activityState`, `statusItems`, audience signals; `api.decide`; `routeAct`; the existing topbar action invoker; existing open-app and open-requests navigation.
- Produces in `desktopBridge.ts`:

```ts
export const postGlance = (model: GlanceModel) => postDesktop({ type: "glance", model });
export const postGlanceResult = (to: string, id: string, ok: boolean, message?: string) => postDesktop({ type: "glance.result", to, id, ok, message });
export function receiveGlanceDispatch(raw: unknown): boolean;        // window.__MINI_SHELL__.glanceDispatch
export function setGlanceDispatchHandler(fn: (msg: { from: string; id: string; act: unknown }) => void): void;
export function receiveGlanceWatch(open: unknown): boolean;          // window.__MINI_SHELL__.glanceWatch
export const glancePopoverOpen: Signal<boolean>;
```

- Produces in `glanceWire.ts`: `export function wireGlance(env: GlanceEnv): () => void` and `export async function performGlanceAct(model: GlanceModel, act: GlanceAct, env: GlanceEnv): Promise<{ ok: boolean; message?: string }>`, where `GlanceEnv` holds the injected functions (`decide`, `routeActivity`, `invokeAction`, `open`, `post`, `model: () => GlanceModel`).

Decisions: publishing is driven by an `effect` on the model and coalesced with a 100 ms timer (not `requestAnimationFrame`, which stops in a hidden window). Nothing is posted when the JSON equals the last posted JSON. `performGlanceAct` returns `{ ok: false, message: "No longer available" }` when `glanceAllows` is false, without calling `env`. A decide passes `via: "menubar"`.

- [ ] **Step 1:** Write failing tests: `publishes once for a burst of changes`, `does not republish an identical model`, `publishes while the document is hidden` (stub `document.hidden = true`), `rejects an act that is not in the current model` (env functions not called), `decide passes via menubar`, `a failed decide reports the message`.
- [ ] **Step 2:** Run them; they fail.
- [ ] **Step 3:** Implement; register `glanceDispatch` and `glanceWatch` on `window.__MINI_SHELL__` in `main.tsx` beside `paletteDispatch`, and call `wireGlance` only in the main window (not when `isAuxiliaryWindow`).
- [ ] **Step 4:** Tests and typecheck pass.
- [ ] **Step 5:** Commit: `Main shell publishes the glance model and performs glance actions`.

### Task 3: Native relay

**Files:**
- Modify: `crates/mini-desktop/src/ipc.rs`, `crates/mini-desktop/src/scripts.rs`, `crates/mini-desktop/src/app.rs`, `crates/mini-desktop/src/native.rs`
- Create: `crates/mini-desktop/src/glance.rs`

**Interfaces:**
- Produces in `ipc.rs`: `ShellIpc::Glance { model: Value }`, `ShellIpc::GlanceAct { id: String, act: Value }`, `ShellIpc::GlanceResult { to: String, id: String, ok: bool, message: Option<String> }`, parsed from `{type:"glance"}`, `{type:"glance.act"}`, `{type:"glance.result"}`.
- Produces in `scripts.rs`: `glance_script(model: &Value) -> String` (calls `window.__MINI_SHELL__.glance`), `glance_dispatch_script(from: &str, id: &str, act: &Value) -> String`, `glance_result_script(id: &str, ok: bool, message: Option<&str>) -> String`, `glance_watch_script(open: bool) -> String`.
- Produces in `glance.rs`: `pub const GLANCE_MAX_BYTES: usize = 64 * 1024;` `pub struct GlanceCache` with `fn accept(&mut self, model: Value) -> bool` (false when over the limit or `v != 1`), `fn latest(&self) -> Option<&Value>`, `fn counts(&self) -> GlanceCounts { requests: u32, urgent: u32, activities: u32 }`.

Rules: `glance` is accepted only from `MAIN_WINDOW`; `glance.act` only from `MENUBAR_WINDOW` or the island window; `glance.result` only from `MAIN_WINDOW` and delivered only to the window named in `to` if it is one of those two. On accept, push to the popover and island if they exist. When the popover sends `menubar.ready`, push the cached model after the existing snapshot. Popover show and hide send `glance_watch_script(true|false)` to the main shell.

- [ ] **Step 1:** Write failing tests in `ipc.rs` (parse each message; `id` over 64 chars rejected), `scripts.rs` (each script escapes `</script>` and U+2028 as the palette tests do), `glance.rs` (`glance over 64 KiB is refused`, `wrong version is refused`, `counts read from the model`, `counts default to zero`).
- [ ] **Step 2:** `cargo test -p mini-desktop --lib glance` fails.
- [ ] **Step 3:** Implement, then wire the three arms in `app.rs` beside `ShellIpc::PaletteDispatch`.
- [ ] **Step 4:** `cargo test -p mini-desktop --lib` and `cargo clippy -p mini-desktop` pass.
- [ ] **Step 5:** Commit: `Desktop relays the glance model and glance actions`.

### Task 4: `via` on decide

**Files:**
- Modify: `crates/mini-host/src/api.rs` (decide handler), `ui/shell/src/state/api.ts`
- Test: existing decide tests in `mini-host`

- [ ] **Step 1:** Failing test: `decide records via when given` (body `{decision:"allow", via:"menubar"}` stores `via: "menubar"`), `decide rejects an unknown via` (only `"shell"`, `"menubar"`, `"island"`; absent means `"shell"`).
- [ ] **Step 2–4:** Implement, `cargo test -p mini-host decide`, clippy.
- [ ] **Step 5:** Commit: `Record where a request was decided`.

### Task 5: The live popover

**Files:**
- Modify: `ui/shell/src/pages/menubar/MenuBarPopover.tsx`, its stylesheet, `ui/shell/src/state/desktopBridge.ts`
- Create: `ui/shell/src/pages/menubar/GlanceSections.tsx`, `ui/shell/src/state/glancePresenter.ts`
- Test: `ui/shell/src/pages/menubar/MenuBarPopover.ui.test.tsx`, `ui/shell/src/state/glancePresenter.ui.test.ts`

**Interfaces:**
- Produces in `glancePresenter.ts`: `export const glance: Signal<GlanceModel | null>`; `export function receiveGlance(raw: unknown): boolean` (validates `v === 1`, registered as `window.__MINI_SHELL__.glance`); `export function sendGlanceAct(act: GlanceAct): Promise<{ ok: boolean; message?: string }>` (posts `{type:"glance.act", id, act}`, resolves on `glanceResult`, times out after 8 s with `"Mini did not answer"`); `export function receiveGlanceResult(raw: unknown): boolean`.
- Produces in `GlanceSections.tsx`: `NeedsYou`, `NowList`, `StatusRow`, `QuickActions`, each taking `{ model: GlanceModel }`.

Layout top to bottom: header (state, Pause/Resume, palette, settings); Needs you; Now; status and widgets; quick actions; footer (Open Mini, Customize…, Quit Mini). A section with nothing is not drawn. With everything empty the body is the single line `All quiet`. When `glance` is null the popover draws today's snapshot rows unchanged. Deny and Allow buttons are disabled while their act is pending; a failed act shows its message under the row. A request with `inPlace: false` shows `Review in Mini` instead of Allow. Tab order follows the layout, Escape closes, the first Needs-you row takes focus on open, and new requests are announced through one polite live region.

- [ ] **Step 1:** Failing tests: `draws today's rows when no model has arrived`, `all quiet when the model is empty`, `allow sends a decide act and disables the buttons`, `a failed act shows the message`, `high risk offers Review in Mini`, `locked model shows counts and no actions`, `more row opens requests`, `sendGlanceAct times out`, `stops watching on lock` (main-shell side: holder `"menubar"` is unwatched when audience becomes locked or `glancePopoverOpen` is false).
- [ ] **Step 2–4:** Implement; tests, typecheck and `pnpm --filter shell lint` pass.
- [ ] **Step 5:** Commit: `Menu bar popover shows live Mini state with in-place actions`.

### Task 6: The `menubar` placement and Customize

**Files:**
- Modify: `crates/mini-contract/src/widgets.rs`, `crates/mini-contract/src/surfaces.rs`, `sdk/types/widgets.ts`, `sdk/types/surfaces.ts`, the manifest JSON schema, `docs/CONTRACT.md`, `docs/APPS.md`, `ui/shell/src/state/widgets.ts`, `ui/shell/src/state/glanceWire.ts`, widget gallery placement labels
- Create: `ui/shell/src/state/menubarPrefs.ts`, `ui/shell/src/frame/MenubarCustomize.tsx`
- Test: contract tests, `menubarPrefs.ui.test.ts`

**Interfaces:**
- Produces: `"menubar"` in `PLACEMENTS`, `WIDGET_PLACEMENTS`, `STATUS_PLACEMENTS`, `PLACEMENT_LABEL` (`"Menu bar"`).
- Produces in `menubarPrefs.ts`: `export const MENUBAR_KEY = "menubar.surface"`; `export interface MenubarPrefs { widgets: { app: string; widget: string }[]; actions: { appId: string; id: string }[]; hideActivities: string[]; hideStatus: string[] }`; `parseMenubarPrefs(raw: unknown): MenubarPrefs`; `addMenubarWidget`, `removeMenubarWidget`, `pinMenubarAction`, `unpinMenubarAction`, `setMenubarAppShown(appId, kind, shown)`, `resetMenubar()`; saved with `api.saveCoreSettings` as the top bar does.

Decisions: a widget may be placed in the menu bar only if its manifest lists `"menubar"`. Pinnable actions are the apps' declared `topbar.actions`. Activities and status items appear by default and are hidden per app. `Customize…` in the popover sends `{kind:"open", target:"customize"}`; the main window shows itself and opens `MenubarCustomize`, modelled on the "Customize actions" dialog. Bundled apps get `"menubar"` added only where their widget already renders at glance size; decide per manifest and list the ones changed in the commit message.

- [ ] **Step 1:** Failing tests: contract accepts `"menubar"` and still rejects `"dock"`; schema regenerated and the Rust/TS parity test passes; prefs parse drops unknown apps and enforces the caps of 4 and 6; `resetMenubar` clears everything.
- [ ] **Step 2–4:** Implement; `cargo test -p mini-contract`, `cargo clippy -p mini-contract`, shell tests, SDK tests, typecheck.
- [ ] **Step 5:** Commit: `Apps can place widgets and status in the menu bar`.

### Task 7: The notch island (macOS)

**Files:**
- Create: `crates/mini-desktop/src/island.rs`, `ui/shell/src/pages/island/NotchIsland.tsx` and stylesheet
- Modify: `crates/mini-desktop/src/native.rs`, `crates/mini-desktop/src/macos.rs`, `crates/mini-desktop/src/ipc.rs`, `crates/mini-desktop/src/background.rs`, `crates/mini-host/src/background.rs`, `ui/shell/src/main.tsx`, the Background settings page
- Test: `island.rs` unit tests, `NotchIsland.ui.test.tsx`

**Interfaces:**
- Produces in `ipc.rs`: `pub const ISLAND_WINDOW: &str = "island";` and `island_url(host_url) -> String` (`?island=1`).
- Produces in `island.rs`:

```rust
pub struct ScreenInfo { pub frame: Rect, pub safe_top: f64, pub left_ear: Option<Rect>, pub right_ear: Option<Rect>, pub menu_bar_h: f64 }
pub struct IslandGeometry { pub compact: Rect, pub expanded: Rect, pub has_notch: bool }
pub fn geometry(screen: &ScreenInfo) -> IslandGeometry;
pub fn should_show(setting_on: bool, counts: &GlanceCounts, fullscreen: bool, presenting: bool) -> bool;
```

- Produces: setting `island.notch` (bool, default false) carried in `Snapshot.prefs` beside `keep_running`.

Decisions: compact size is the notch width plus 96 points each side, notch height tall; without a notch it is a 220 × 28 pill centred directly under the menu bar. Expanded is 380 × 132 hanging from the same top centre. The window uses the floating panel builder at status level, joins all Spaces, ignores the window cycle, and ignores mouse events when there is nothing to show so it never blocks the menu bar. It is created when the setting turns on and destroyed when it turns off, with no restart. It exists only while Mini runs. The compact view shows the first activity's icon on the left and its short value on the right; hover or click expands to title, subtitle, progress, up to 2 actions, and a pending-request row. It moves with screen-change notifications.

- [ ] **Step 1:** Failing tests: `geometry with a notch` (ears 600 wide each on a 1512-wide screen gives a 312-wide notch, compact width 504, centred), `geometry without a notch` (220 × 28, top at `frame.top + menu_bar_h`), `expanded stays on screen`, `hidden when off`, `hidden in fullscreen`, `hidden while presenting`, `hidden with nothing to show`; setting validation rejects a non-boolean; component tests `compact shows the first activity`, `expands on hover`, `action sends an activity act`.
- [ ] **Step 2–4:** Implement; `cargo test -p mini-desktop --lib island`, `cargo test -p mini-host background`, clippy for both crates, shell tests and typecheck. On a non-macOS build `island.rs` geometry still compiles and tests; window creation is `cfg(target_os = "macos")`.
- [ ] **Step 5:** Commit: `Notch island on macOS, switchable in Settings`.

### Task 8: Tray badge, docs, full verification

**Files:**
- Modify: `crates/mini-desktop/src/tray.rs`, `docs/APPS.md`, `docs/design/app-kinds.md` (§9.1a status), `README.md`

- [ ] **Step 1:** Failing test: `tray shows a dot when something needs the person` (from `GlanceCounts.requests > 0`), `tray shows the urgent mark for a high-risk request`, `no mark while Do Not Disturb` (audience `dnd` in the cached model).
- [ ] **Step 2:** Implement with the existing template-image path.
- [ ] **Step 3:** Docs: a "Menu bar" section in `docs/APPS.md` with the one-line manifest change and what the person sees; README line for the notch island.
- [ ] **Step 4:** Full run: `pnpm typecheck`, `pnpm lint`, `pnpm test`, `cargo test --workspace --exclude mini-desktop`, `cargo test -p mini-desktop --lib`, `cargo clippy -p mini-desktop -p mini-host -p mini-contract`, `cargo build -p mini-desktop`.
- [ ] **Step 5:** Manual on macOS: popover updates with the main window closed; allow and deny from the popover; island toggles without restart; island on a display without a notch.
- [ ] **Step 6:** Commit: `Tray mark for pending requests; menu bar and island docs`.
