# Magnetic layout, runtime windows and independent window lifecycles

Status: design plan, nothing implemented. Scope: `crates/mini-desktop`, `ui/shell/src/state`, `ui/shell/src/frame`, `docs/CONTRACT.md` § 5 "Windows".

This plan covers three things that build on each other:

1. **Window lifecycle**: closing the main window must not kill pop-out windows.
2. **Runtimes**: a window is a *runtime* that can hold several panes; runtimes can be torn off, attached and merged, with magnetic proximity feedback.
3. **Arrangement**: snap detents while resizing, richer drop zones, presets, and a runtime switcher with a guided demo.

Each part ships on its own. Part 1 is a bug fix and should land first.

---

## 0. What the code does today

All line numbers are from the tree as inspected and will drift.

| Area | File | Behaviour |
|---|---|---|
| Close decision | `background.rs` `close_decision` (≈ l. 46) | `!is_main` → `CloseWindow`. Main → `HideMain` only if `keep_running && allowed && icon_shown`, else `Quit`. It never looks at other windows. |
| Main close | `app.rs` ≈ l. 286 (shell `window/close` → `UserEvent::CloseMain`), ≈ l. 511 and ≈ l. 517 (`CloseMain`, `CloseRequested` on main) | Both call `bgrt.close_main(&native)` and send `UserEvent::Quit` on `Quit`. |
| Pop close | `app.rs` ≈ l. 410 and ≈ l. 501 | `native.close_pop(id)` then `push_windows(None)`. Never quits. |
| Open window | `app.rs` ≈ l. 442 | `if win == MAIN_WINDOW { open_window } else { Err("Only the main Mini window opens new windows.") }` |
| Move back | `app.rs` ≈ l. 415 | `close_pop` → `push_windows` → `pop_back_script` into main → `focus_main()`. |
| Main visibility | `native.rs` `focus_main` / `hide_main` / `main_visible` (≈ l. 590–610) | `focus_main` already un-hides a hidden main. `close_pop` only refocuses main when it is visible. |
| New window placement | `native.rs` `open_window` (≈ l. 623) | Anchors to the *main* window's position, even when main is hidden. One view per window (`Pop { app_id, view_id, params, … }`). Cap `MAX_POP_WINDOWS = 12`. |
| Dock icon | `background.rs` `dock_visible`, `bgrun.rs` `sync_dock` | Already counts pop-outs as windows. |
| Shell pop mode | `store.ts` `popMode` (l. 74), `App.tsx` l. 35 | `?pop=<app>/<view>` renders `PopWindow`: one `AppFrame`, no layout, no save (`scheduleSave` returns early). |
| Opening from a pop-out | `store.ts` `openView` (l. 350) → `forwardOpen` | Goes to the host as `view.open`; only the main shell handles it (`if (popMode) break`, l. 683). |
| Layout | `layout.ts` | `ShellLayout { mode: 1|2|3, items }`, slots `pane | dock | sidebar-panel`. `resizePair`, `applyWidths`, `clampDock` are pure. No snapping. |
| Panes | `Panes.tsx` | CSS grid, 8 px grips, drag-to-move with whole-column drop zones (swap) plus a dock zone. Releasing outside the window calls `popOut`. |

### Findings that change the brief

- **The quit bug is confirmed.** With background Mini off, closing main while `win_2` is open reaches `CloseDecision::Quit` and the Agent window dies with the process.
- **`MoveBack` is closer to correct than assumed.** `focus_main()` already shows a hidden main window. The gap is ordering (the `popBack` script is evaluated before the window is shown), and that `report_windows` is not called on this path. The path was only ever reachable with background Mini on, because that was the only way main could be hidden.
- **A hidden main window silently swallows opens.** `forwardOpen` from a pop-out makes the *main* shell open the view. Once main can be hidden while pop-outs live, that view opens where nobody can see it. This must be fixed in the same change as the lifecycle fix (§ 1.5).
- **`CONTRACT.md` l. 964 is stale**: it documents `/?pop=<appId>&view=<viewId>`, the code uses `/?pop=<appId>%2F<viewId>[&params=…]` (`ipc.rs` `pop_url`, `popWindows.ts` `popUrl`). Fix when § 5 is rewritten.

### Not verified during research

- Where the shell installs `window.__MINI_SHELL__` (`popBack`, `windowResult`, `windows`). A grep of `ui/shell/src` for those names outside tests found nothing; the hook table is probably built somewhere under a different spelling. New hooks below go in the same place.
- How `registry.rs` maps a `pop_<windowId>` view instance back to a window (only `pop_instance()` was read). § 2.4 depends on it.
- Whether all desktop windows share one `localStorage` (same origin; depends on the web context/data store set up in `build_shell`). § 2.3 assumes yes and names a fallback.
- `layoutModeModel.ts` (the "sidebar-first" modes) and `ui/kit/src/tactile.tsx` were not read.
- Whether pop-outs are restored after a restart. Assumed not.

---

## 1. Independent window lifecycles

### 1.1 Rules

Let *app windows* be main (when visible) plus every pop-out/runtime window. Inspector windows never count.

| Event | Other app windows open | Background Mini usable¹ | Result |
|---|---|---|---|
| Close main | yes | any | Hide main. Process, hosts and every other window stay. |
| Close main | no | yes | Hide main (today's behaviour). |
| Close main | no | no | Quit (today's behaviour). |
| Close pop-out | main visible or other pop-outs | any | Close that window only. |
| Close pop-out | none, main hidden | yes | Close that window; Mini keeps running behind its icon. |
| Close pop-out | none, main hidden | no | Close that window, then quit. **New.** |
| Quit (menu, ⌘Q, tray Quit) | any | any | Quit. Unchanged. |

¹ `prefs.keep_running && prefs.allowed && icon_shown`, exactly today's test.

This is a count of visible app windows, not a per-window reference count: the process lives while the count is above zero or background Mini is usable.

A hidden main window keeps its shell, layout and pages alive (as it does under background Mini today), so showing it again reloads nothing.

**Getting main back** when it is hidden and background Mini is off:
- macOS Dock click (`Event::Reopen`) and a second launch (`UserEvent::OpenRequest`): both already call `bgrt.open`, which calls `focus_main`. No change.
- "Move back to main window" from a pop-out (existing).
- New pop-out menu item "Show main window" (§ 1.4).
- Any `view.open` the main shell answers (§ 1.5).

### 1.2 `background.rs`

```rust
pub enum CloseDecision {
    Quit,
    HideMain,
    CloseWindow,
    /// The last window on screen was a pop-out and nothing keeps Mini alive: close it, then quit.
    CloseWindowThenQuit,
}

pub struct Closing {
    pub is_main: bool,
    pub prefs: Prefs,
    pub icon_shown: bool,
    /// The main window is on screen (not hidden).
    pub main_visible: bool,
    /// Pop-out / runtime windows open, not counting the one asking.
    pub other_pops: usize,
}

pub fn close_decision(c: &Closing) -> CloseDecision {
    let background = c.prefs.keep_running && c.prefs.allowed && c.icon_shown;
    if c.is_main {
        return if c.other_pops > 0 || background { CloseDecision::HideMain } else { CloseDecision::Quit };
    }
    if c.main_visible || c.other_pops > 0 || background { CloseDecision::CloseWindow } else { CloseDecision::CloseWindowThenQuit }
}
```

`dock_visible` is unchanged; it already treats a pop-out as a window.

### 1.3 `bgrun.rs`

```rust
pub fn close_main(&mut self, native: &Native) -> CloseDecision   // now passes main_visible: true, other_pops: native.pop_count()

/// A pop-out asked to close (its button, ⌘W, the shell's close). Decide before the window is removed.
pub fn close_pop(&mut self, native: &Native) -> CloseDecision {
    background::close_decision(&Closing {
        is_main: false, prefs: self.snap.prefs, icon_shown: self.icon_shown(),
        main_visible: native.main_visible(), other_pops: native.pop_count().saturating_sub(1),
    })
}
```

Change the log line in `close_main` to say why main was hidden (`background` or `other windows`).

### 1.4 `app.rs`, `ipc.rs`, `native.rs`

**One close helper**, used by the three places that close a pop-out today (shell `WindowOp::Close`, native `CloseRequested`, and `MoveBack`'s close):

```rust
fn close_pop_window(native: &mut Native, bgrt: &mut BgRuntime, proxy: &EventLoopProxy<UserEvent>, delivery: &Delivery, id: &str) -> Option<PopClosed> {
    let decision = bgrt.close_pop(native);
    let closed = native.close_pop(id)?;
    native.push_windows(None);
    crate::notifications::report_windows(delivery, native.main_visible(), native.pop_count(), false);
    if decision == CloseDecision::CloseWindowThenQuit { let _ = proxy.send_event(UserEvent::Quit); }
    Some(closed)
}
```

`MoveBack` must not quit between closing the pop-out and showing main, so it calls `native.close_pop` directly and then:

```rust
ShellIpc::Window(WindowOp::MoveBack) => {
    if let Some(closed) = native.close_pop(&win) {
        native.focus_main();                       // show + unminimize + focus FIRST
        native.restore_main_size();                // see below
        native.run_in_shell(&scripts::pop_back_script(&json!({ … })));
        native.push_windows(None);
        crate::notifications::report_windows(&delivery, true, native.pop_count(), true);
    }
}
```

**Open from any window:**

```rust
ShellIpc::OpenWindow(req) => {
    let outcome = native.open_window(target, &req, &win);   // `win` = the asking window, used as the placement anchor
    …
}
```

Only shell webviews carry the IPC nonce, so this does not widen who may ask. Inspector windows have no IPC. `MAX_POP_WINDOWS` still bounds it. `ShellIpc::Shortcut` stays main-only. Update the doc comment on `ShellIpc::OpenWindow`.

**`native.rs`:**

- `open_window(&mut self, target, req, from: &str)`: anchor on `self.windows.get(from)` when it exists and is on screen, else main if visible, else no anchor (`place_pop` already takes `Option`).
- `close_pop`: when main is hidden, focus the most recently focused remaining pop-out instead of nothing. Track `last_focused: Vec<String>` updated from `WindowEvent::Focused(true)` (also needed in § 1.5 and § 2).
- `restore_main_size()`: if main is smaller than `MIN_WIDTH × MIN_HEIGHT` or off every monitor, apply `WindowState::sanitized(monitors)`; otherwise leave the size alone. "Resizes" in the brief means "make sure it is usable", not "change what the person set".
- New `WindowOp::ShowMain` (`{"type":"window","op":"showMain"}`): `focus_main()` + `report_windows`. Allowed from any shell window.

### 1.5 Shell changes for part 1

`store.ts`, `view.open` handler: the main shell still answers, and now reveals itself first.

```ts
case "view.open": {
  if (popMode) break;
  if (isDesktop()) postDesktop({ type: "window", op: "showMain" });   // no-op when already visible and focused is NOT implied
  …
```

To avoid stealing focus on every background `view.open`, the desktop pushes main's visibility with the window list (`__MINI_SHELL__.windows(list, { mainVisible })`, second argument ignored by old shells) and the shell only posts `showMain` when `mainVisible === false`. § 2.6 later moves this decision to the most recently focused runtime window.

`PopWindow.tsx` menu: add `<MenuItem icon="window" onClick={showMain}>Show main window</MenuItem>` above "Move back to main window". `popWindows.ts`: `export function showMainWindow()`; in a browser popup it focuses `window.opener` or, with no opener, opens `location.origin`.

### 1.6 Tests for part 1

`background.rs` (extend the existing table tests):

- `closing_main_with_a_pop_out_open_hides_it_whatever_the_setting`: all 8 combinations of keep/allowed/icon with `other_pops: 1` → `HideMain`.
- `closing_the_last_window_quits_unless_background_mini_is_on`: existing assertions with `other_pops: 0`.
- `the_last_pop_out_quits_when_main_is_hidden_and_nothing_keeps_mini_alive`: `CloseWindowThenQuit` only for `!main_visible && other_pops == 0 && !background`.
- `a_pop_out_just_closes` keeps passing with `main_visible: true`.

`ipc.rs`: `showMain` parses; unknown ops still error.

Desktop automation (the existing `automation.rs` / `windows_json` harness): open `win_2` → close main → assert process alive, `windows_json` has `win_2`, main hidden → open a second window *from* `win_2` → `moveBack` from `win_2` → main visible and focused → close everything → process exits.

`popWindows.test.ts`: `showMainWindow` posts the right message on desktop and focuses the opener in a browser.

`store` test: `view.open` in the main shell posts `showMain` only when the last windows push said `mainVisible: false`.

---

## 2. Runtimes

### 2.1 Model

A **runtime** is one window's set of open views plus a small amount of shared state. Every app window is exactly one runtime.

```ts
// ui/shell/src/state/runtime.ts (new, pure)
export type RuntimeId = string;                       // "rt_" + 10 base36 chars
export interface RuntimeSession {
  id: RuntimeId;
  windowId: string;                                   // "main", "win_3", or "browser:<tabId>" in mini serve
  workspace: string;                                  // activeWorkspaceId when the runtime was created
  createdAt: number;
  /** Small values apps in the same runtime hand each other. Never persisted. */
  handoff: Record<string, unknown>;
}
/** What crosses a window boundary when a view moves. Nothing else does. */
export interface ViewTransfer { appId: string; viewId: string; params?: unknown; size?: number; handoff?: { title?: string; subtitle?: string } }
export const MAX_TRANSFER_JSON = 8000;                // per view, like MAX_PARAMS_JSON
export const MAX_TRANSFER_VIEWS = 4;                  // 3 columns + dock
```

- The main window's runtime is created when the first view opens and lives until the process ends, including while main is hidden.
- Opening an app from the Launcher or Sidebar adds a pane to the *current* window's runtime: same `runtimeId`, same workspace, same `handoff` map.
- Tearing a pane off creates a new window with a new `runtimeId`. The view's iframe reloads in the new window, as `popOut` already documents; what the app saved in the host is still there. `handoff` does not follow.
- Workspace is per process today (`contexts.active`). A runtime records the workspace it was created in for display only; switching workspace in main while other runtimes are open keeps today's behaviour for pop-outs. Making workspace truly per-runtime is out of scope.

**What "shared runtime" does not mean:** apps in one runtime do not share an origin, token or storage. They share the window, the workspace context and the `handoff` map, which only the shell can read and write.

### 2.2 URLs and shell modes

| URL | Mode | Renders |
|---|---|---|
| `/` | main | `Frame` (sidebar, top band, `Panes`). Unchanged. |
| `/?pop=<app>%2F<view>[&params=]` | runtime, seeded with one view | `RuntimeWindow` |
| `/?runtime=<rt_id>` | runtime, seeded from a stored transfer | `RuntimeWindow` |

`?pop=` stays as the entry point so the desktop URL builder and browser popups keep working; it is now a one-pane runtime rather than a special case. `?runtime=` is used when a window is created with more than one view (tear-off of a group, session restore later).

`store.ts`:

```ts
export const windowMode: { kind: "main" } | { kind: "runtime"; seed?: { appId: string; viewId: string }; runtimeId?: string } = …;
export const popMode = windowMode.kind === "runtime" ? (windowMode.seed ?? null) : null;   // kept for existing callers during migration
export const runtime = signal<RuntimeSession>(…);
```

Callers of `popMode` move over one at a time:

| Today | After |
|---|---|
| `scheduleSave` / `flushSave` return early | Runtime windows save to `runtimeStore` (§ 2.3) instead of `api.saveLayout`. Main is unchanged. |
| `openView` → `forwardOpen` | Runtime windows open locally through the same reducer. `forwardOpen` remains only for `context` (other-workspace) opens, which main handles. |
| `view.open` event ignored | See § 2.6. |
| `init` skips the start page | Still skipped. |
| `useLockScreen(…, !popMode)` | Unchanged: `windowMode.kind === "main"`. |

### 2.3 Runtime window UI

`frame/RuntimeWindow.tsx` replaces `PopWindow.tsx` (keep the file name exporting the new component until imports are moved; `pop.css` stays).

```
┌ pop-bar ──────────────────────────────────────────────┐
│ ● ● ●  [icon] Agent / Thread title      [+] [⧉] [⋯]   │
├───────────────────────────────────────────────────────┤
│ <Panes/>   (1–3 columns + dock, same component)        │
│ <FrameLayer/>                                          │
└───────────────────────────────────────────────────────┘
```

- With one pane the pane header is hidden (`.rt.single .phead { display: none }`) and the bar shows that view's title, so a one-view window looks like today's pop-out.
- `[+]` opens the Launcher scoped to this window ("Add app to this window").
- `[⧉]` opens the runtime switcher (§ 3.5).
- `[⋯]`: Show main window · Move all to main window · Attach to window… · Close window.
- No sidebar and no `sidebar-panel` slot: `moveView` to `sidebar-panel` is not offered (`slotsOf` filtered by `windowMode`).
- `maxPanes` already derives from `winW`, so a 420 px-wide window is single-column automatically.

**Layout storage** for runtime windows: `state/runtimeStore.ts`, `localStorage["mini.runtime.<rt_id>"] = { v: 1, layout: Layout, at }`, written with the same 600 ms debounce, deleted on window close. A `mini.runtimes` index lists live ids so stale entries older than 7 days are swept at boot. If windows turn out not to share `localStorage`, the transfer for `?runtime=` moves into the `window.open` IPC and comes back through the init script instead; the layout cache then stays per window, which is all it needs.

### 2.4 Desktop: a window holds views, not one view

`native.rs`:

```rust
struct Pop {
    runtime_id: String,                 // new; made by the desktop, "rt_" + nonce
    /// The view the window was opened with; geometry key and reuse lookup still use it.
    app_id: String, view_id: String, params: Option<Value>,
    /// What the window shows now, as its shell last reported (≤ 4).
    views: Vec<WindowInfo>,
    title: String, key: String, state: WindowState, dirty: bool,
}
```

New shell → desktop message, sent by a runtime window whenever its set of views changes:

```json
{ "type": "runtime.views", "views": [ { "appId": "dev.mini.agent", "viewId": "main" }, … ] }
```

Parsed in `ipc.rs` with the existing `is_id` checks, max 4 entries. Effects:

- `pop_list()` emits one row per view (`{id, appId, viewId, runtimeId}`), so `shouldAnswerUi` keeps working unchanged: the oldest window showing the app answers.
- `open_window`'s "already open → focus it" lookup also matches on `views`.
- `registry.add_window` / `WindowInfo` become a list per window.
- `windows_json` gains `runtimeId` and `views`.

`scripts.rs`: `WindowInit` gains `runtime_id`; `__MINI__` gets `runtimeId`. Main's is created once in `Native::new`.

**Native pages in multi-pane windows.** Today the single frame in a pop-out is named `pop_<windowId>` and the registry treats that as "this page belongs in that window". With several frames per window the instance must stay unique per frame *and* still name the window:

```
pop_<windowId>.<itemId>        e.g. pop_win_3.v_lx2k9a1
```

`registry.rs`: `window_of_instance(s)` = the text between `pop_` and the first `.` (or the end, for old ids). `popWindows.ts` `popFrameId(appId, viewId, windowId, itemId?)`. Window ids are `win_N` and item ids are `v_[a-z0-9]+`, so `.` is unambiguous. **This needs the registry's current parsing checked first** (see § 0).

### 2.5 Moving views between windows

Three operations, all built from one primitive: *send transfers to a window, wait for it to say what it took, then remove those from the source.*

| Operation | Source | Target | Trigger |
|---|---|---|---|
| Tear off | any window | new window | drag a pane past the window edge; pane menu "Open in new window" |
| Attach | any window | any existing window | switcher "Attach to…"; magnetic banner; menu |
| Merge | a whole runtime window | any existing window | same as attach, with every view; closes the source window |

`MoveBack` becomes "merge into main" and keeps its IPC name for old shells.

**Protocol (desktop):**

```
source shell → desktop   { type:"runtime.send", to:"main"|"win_N", edge:"left"|"right"|"dock"|"side"|"top"|"auto",
                           nonce, views:[ViewTransfer…], closeSource: bool }
desktop → target shell   __MINI_SHELL__.runtimeAbsorb({ from, edge, nonce, views })
target shell → desktop   { type:"runtime.absorbed", nonce, accepted:[index…], reason? }
desktop → source shell   __MINI_SHELL__.runtimeSent({ nonce, accepted:[index…], reason? })
desktop                  if closeSource && all accepted → close source window (close_pop path, never quits here);
                         focus target; if target is main → focus_main() + restore_main_size()
```

- The desktop validates ids and sizes (`MAX_TRANSFER_JSON`, `MAX_TRANSFER_VIEWS`), checks both windows exist, and keeps the pending nonce for 8 s (`ANSWER_MS`). On timeout the source gets `accepted: []` and nothing is closed.
- The source removes only accepted views. A view is never in zero windows; for a moment it is in two, and the source's copy closes when `runtimeSent` arrives.
- The target is shown *before* `runtimeAbsorb` is evaluated when it is a hidden main.
- `ipc.rs`: `ShellIpc::RuntimeSend(RuntimeSend)`, `ShellIpc::RuntimeAbsorbed { nonce, accepted }`, `ShellIpc::RuntimeViews(Vec<WindowInfo>)`. `app.rs` holds `pending_sends: HashMap<String /*nonce*/, PendingSend { from, to, close_source, at }>`.

**Browser (`mini serve`):** the same messages over `BroadcastChannel("mini.runtimes")` (same origin, works between a tab and its popups), with `windowId = "browser:<random>"`. Between browser windows each view a window says it shows may also carry `id`, its item id in that window (the `ownerInstance` its rows carry; Kin uses it to name the window that holds a tab, LABS-BUILT round one hundred and forty-seven); the desktop's `runtime.views` stays `{appId, viewId}`. `state/runtimeBus.ts` hides the difference:

```ts
export interface RuntimeBus {
  self: string;
  send(msg: RuntimeSend): Promise<{ accepted: number[]; reason?: string }>;
  onAbsorb(fn: (m: AbsorbMsg) => number[]): void;
  peers: ReadonlySignal<RuntimePeer[]>;      // { windowId, runtimeId, title, views, rect?, focusedAt }
  focus(windowId: string): void;
}
```

**Reducer (`layout.ts`):**

```ts
export interface AbsorbResult { layout: ShellLayout; accepted: number[]; ids: string[] }
/** Add transferred views at an edge. Fills free columns up to `maxCols`, then the dock if empty; the rest is refused. Never closes an existing view. */
export function absorb(l: ShellLayout, views: ViewTransfer[], edge: "left" | "right" | "dock" | "side" | "auto", maxCols: Mode): AbsorbResult
/** Remove views by id without pushing them to recents (they moved, they were not closed). */
export function release(l: ShellLayout, ids: string[]): ShellLayout
```

Rules: a view already open in the target (same app, view and params) is accepted and focused, not duplicated. `edge: "top"` never reaches `absorb`: the main window keeps that one app view in the strip under its top bar (`state/bandDock.ts`) and refuses when the strip is taken. `edge: "left"` inserts columns before index 0, `"right"` appends, `"dock"` fills an empty dock only, `"side"` fills an empty sidebar panel only, with one view that declares the `sidebar-panel` slot, and counts a copy already open in a column as a new request for the panel, `"auto"` is right then dock. `mode` grows to fit, capped by `maxCols` (`maxPanes.value`). Absorbed columns get `size: undefined` when the target had unset sizes, else the average weight, so nothing collapses. The strip starts 300 px tall; its lower edge drags (or takes the arrow keys, Home and End) between 120 and 720 px, double-click resets it, and the height is kept with the docked view on this device. A short window caps it so 280 px stay for the top bar and workspace.

`store.ts`: `absorbViews(msg)`, `sendViews(ids, to, edge, { closeSource })`, `tearOff(ids)` (replaces the body of `popOut`; `popOut` stays as a thin wrapper).

### 2.6 Who answers a host `view.open`

Every shell receives the event. Exactly one must act:

1. The most recently focused *visible* app window, by the desktop's `last_focused` list, pushed as `{ primary: "<windowId>" }` alongside the window list.
2. If none is visible: main, which asks to be shown (§ 1.5).

`popWindows.ts`: `export function isPrimary(self, info): boolean`. Opens that carry a `context` (another workspace) are always main's, as today.

### 2.7 Magnetic proximity

**Geometry is pure and shared in shape between Rust and TypeScript.**

```rust
// crates/mini-desktop/src/magnet.rs (new, no window types, unit-testable)
pub const REACH: f64 = 28.0;        // logical px between facing edges
pub const RELEASE: f64 = 44.0;      // hysteresis: stay "near" until farther than this
pub const MIN_OVERLAP: f64 = 0.35;  // share of the shorter facing edge that must overlap

#[derive(Debug, Clone, Copy, PartialEq)] pub struct Rect { pub x: f64, pub y: f64, pub w: f64, pub h: f64 }
#[derive(Debug, Clone, Copy, PartialEq, Eq)] pub enum Side { Left, Right, Top, Bottom }
#[derive(Debug, Clone, PartialEq)] pub struct Near { pub peer: String, /** the moving window's side that faces the peer */ pub side: Side, pub gap: f64 }

/// The closest window `moving` could attach to, or None. `was` gives hysteresis.
pub fn nearest(moving: (&str, Rect), others: &[(String, Rect)], was: Option<&Near>) -> Option<Near>
```

Only `Left`/`Right` produce an attach offer in v1 (a column merge); `Bottom` offers "dock"; `Top` is ignored.

**Desktop flow (`app.rs`, `WindowEvent::Moved` for a pop-out):**

1. `native.window_rects()` → logical outer rects of visible app windows (same maths as `windows_json`).
2. `magnet::nearest(...)`; compare with `magnet_state: Option<(String /*moving*/, Near)>`.
3. On change, evaluate in both shells (rate-limited to one per 50 ms per window with a `Debounce`-style gate, like `edge.rs`):
   - moving window: `__MINI_SHELL__.magnet({ role: "source", peer, side, gap })`
   - peer window: `__MINI_SHELL__.magnet({ role: "target", peer: moving, side: opposite(side), gap })`
   - on leaving: `__MINI_SHELL__.magnet(null)` to both.
4. Main being dragged toward a pop-out is symmetric: the moving window is always the source.

**Deciding that the person let go.** tao reports `Moved` but no "drag ended".

| Platform | Signal |
|---|---|
| macOS | On each tick while `magnet_state` is set: `NSEvent::pressedMouseButtons() == 0`. |
| Windows | `WM_EXITSIZEMOVE` via the existing `win.rs` subclassing if present, else `GetAsyncKeyState(VK_LBUTTON)` on tick. |
| Linux X11 | Settle timer only: no `Moved` for 400 ms while still near. |
| Linux Wayland | Window positions are not available to clients. No proximity; attach is by menu and switcher only. |
| Browser | `screenX/screenY/outerWidth/outerHeight` sampled every 120 ms while a window is focused and broadcast on the bus; settle timer 600 ms. |

On release while near the desktop sends `__MINI_SHELL__.magnet({ …, armed: true })` to the source. The source shell then **does not merge immediately**: it shows the banner with a 1.2 s fill ("Attaching to Main…  Cancel") and sends `runtime.send { closeSource: true }` when it completes, or at once on click/Enter. Moving the window away or pressing Esc cancels. This keeps "drag near and drop" as the gesture, while giving a way out of an accidental merge, and makes the settle-timer platforms behave the same as the ones with a real release signal. Setting `layout.magneticAttach` (core settings, default on) turns the offer off; the banner then never appears.

**Shell (`state/magnet.ts`, `frame/MagnetOverlay.tsx`):**

```ts
export interface MagnetState { role: "source" | "target"; peer: string; peerTitle: string; side: "left" | "right" | "bottom"; gap: number; armed?: boolean }
export const magnet = signal<MagnetState | null>(null);
export function receiveMagnet(raw: unknown): boolean     // validates; installed as __MINI_SHELL__.magnet
```

`MagnetOverlay` is rendered by both `Frame` and `RuntimeWindow`:

- `.magnet-edge[data-side]`: a 3 px bar on the facing edge with an inward glow; opacity follows `1 - gap / REACH`.
- Target only: `.magnet-preview`, a dashed column (or dock strip) where the views would land, sized from `absorb()` run on a copy of the layout, so the preview is exactly what the merge would produce.
- Source only: `.magnet-banner` centred near the facing edge: icon, "Attach to {peerTitle}", `Attach` button, countdown ring when `armed`.
- Both are `aria-live="polite"`; the banner button is focusable and the same action is in the `[⋯]` menu, so nothing depends on dragging.
- App iframes sit in the frame layer above panes; the edge bar and preview must be in an element above `layer.css`'s z-index and report themselves through the existing occlusion mechanism (`state/occlusion.ts`) when they overlap a *native* page, as pop-up menus do.

---

## 3. Resizing, detents and arrangement

### 3.1 Detents

```ts
// layout.ts
export const DETENTS = [0.25, 1 / 3, 0.5, 2 / 3, 0.75] as const;
export const DETENT_CATCH = 10;     // px: within this, the grip is held on the detent
export const DETENT_RELEASE = 18;   // px: once held, the pointer must travel this far to break free

export interface DetentState { held: number | null }      // the detent fraction currently holding the grip
/**
 * Where the grip goes for a raw pointer position. `raw` and `total` are px along the resized axis
 * (`total` = the pair's combined width for columns, the panes area height for the dock).
 * Detents that would break `min` on either side are skipped.
 */
export function magnetize(raw: number, total: number, min: number, s: DetentState, detents: readonly number[] = DETENTS): { pos: number; state: DetentState; at: number | null }
export function detentPositions(total: number, min: number, detents?: readonly number[]): { f: number; px: number }[]
```

- **Columns, two visible:** fractions are of the pair, which is the whole row. **Three visible:** fractions are of the whole row, measured at the grip's absolute position, so "50%" means the grip sits at the middle of the window whichever pair is being dragged. `resizePair` keeps its meaning; `Panes.tsx` converts `magnetize`'s position back into a delta for it.
- **Dock:** fractions of the panes area height; `clampDock` still applies after, so 66.7% and 75% are usually skipped on short windows.
- **Resistance** is the catch/release hysteresis: the grip stops moving for the last 10 px into a detent and the next 18 px out of it. There is no easing toward the detent while dragging; a grip that lags the pointer feels broken.
- **Alt/Option held** bypasses detents (`ev.altKey`). Keyboard resize (arrow keys, 24 px) is unchanged; add `Shift+Arrow` = jump to the next detent in that direction.
- Double-click still resets (`resetWidths`, `DEFAULT_DOCK`).
- **Haptics:** web content cannot produce them. Optional, macOS only: `{ type: "haptic", kind: "alignment" }` → `NSHapticFeedbackManager` `.alignment`, sent once on catching a detent, gated by the motion setting. Treat as a follow-up; check `ui/kit/src/tactile.tsx` for an existing convention first.

**`Panes.tsx`:**

- `startColResize` / `startDockResize` keep a `DetentState` in the closure and call `magnetize` in `move`.
- A `detent = signal<{ axis: "x" | "y"; ticks: { f: number; px: number }[]; at: number | null } | null>(null)` drives `<SnapTicks/>`, rendered inside `.panes` only while `resizing`.
- The grip gets `data-snapped` while held.

### 3.2 Drop zones

Today each column is one zone (swap). New zones while dragging a pane, per column:

| Zone | Area | Effect | Reducer |
|---|---|---|---|
| Left | left 26% of a column | insert before that column | `insertView(l, id, index)` |
| Right | right 26% | insert after | `insertView(l, id, index + 1)` |
| Centre | the rest | swap (today's behaviour) | `moveView` |
| Bottom dock | bottom 30% of the area, full width | dock | `moveView` |
| Tear off | 24 px rim inside the window edge, and anywhere outside | new runtime | `tearOff` |

```ts
export type DropTarget = { kind: "insert"; index: number } | { kind: "swap"; index: number } | { kind: "dock" } | { kind: "side" } | { kind: "tear" };
/** Reorder: put `id` at column `index`, shifting the others. From dock/sidebar it becomes a column when one is free (mode < maxCols), else it swaps with the nearest column. */
export function insertView(l: ShellLayout, id: string, index: number, maxCols: Mode): ShellLayout
```

`parseDrop` understands `insert:<i>`, `swap:<i>` (and the old `pane:<i>` as swap), `dock`, `side`, `tear`. Left/right zones show as a 6 px insertion bar with a glow rather than a filled rectangle, so the three zones of one column do not read as three boxes. The tear rim shows a "New window" chip that follows the pointer along the edge. Insert zones adjacent to the dragged pane's own position are not rendered (they would be no-ops).

### 3.3 Presets and swap

```ts
export type Preset = "equal" | "main-side" | "side-main" | "focus";
/** equal: all sizes unset. main-side: first column 2/3, the rest share 1/3. side-main: mirror. focus: mode 1 with the focused view, others released to recents. */
export function applyPreset(l: ShellLayout, p: Preset, focusedId: string | null): Change
export function swapColumns(l: ShellLayout, i: number, j: number): ShellLayout
```

Reached from the top band's existing layout control (add a row of four glyph buttons), the palette ("Layout: Main and side", …), and shortcuts `Mod+Alt+1…4`. Check `commands.ts` and the shortcut registry for collisions before fixing the keys.

### 3.4 Dock span and split rows

The dock sits under column 0 only (`place(i)` gives `gridRow: "1"` to `i === 0`). Add one optional layout field:

```ts
export interface ShellLayout { mode: Mode; items: ViewItem[]; dockSpan?: "first" | "all" }
```

`"all"` puts the dock in `gridColumn: "1 / -1"` and every column in row 1. Toggle from the dock's pane menu ("Span all columns"). `sdk/types` `Layout.dock` gains optional `span`; `toLayout`/`fromLayout` round-trip it and old hosts ignore it. **This touches the SDK contract and needs a change request.**

A general per-column vertical split is deliberately not in this plan. It changes `ViewItem`, the grid, `FrameLayer` placement and every reducer; the dock plus `dockSpan` covers "two rows" for now.

### 3.5 Runtime switcher and demo

`frame/RuntimeSwitcher.tsx`, opened from the top band, the runtime window bar, the palette ("Windows…") and `Mod+Shift+\``:

```
┌ Windows ─────────────────────────────────────────────┐
│ ▣ Main                  Notes │ Agent        ● here  │
│   rt_8f2k…  · 2 panes                                │
│ ▣ Agent                 Agent                Focus   │
│   rt_1c9x…  · 1 pane                [Attach here] [⋯]│
│ ▢ Main (hidden)                              Show    │
├──────────────────────────────────────────────────────┤
│ Detach focused pane        Merge all into this window│
│ Try the layout tour                                  │
└──────────────────────────────────────────────────────┘
```

- Rows come from `runtimeBus.peers`. Each has a thumbnail drawn from its `views` (column blocks with app icons; no screenshots).
- `Focus` → `{ type: "runtime.focus", windowId }` (desktop: unminimize + focus, showing main if hidden; browser: `window.open("", name)` focus, which browsers may refuse, in which case the row says "Switch to it from your window list").
- `Attach here` → asks that window to send everything to this one (`runtime.pull`, which the desktop turns into a `runtimeSendAll` call in the other shell; the normal send protocol follows).
- Up/Down moves between rows, Enter focuses, `A` attaches, Esc closes.
- For the desktop to describe peers it adds `title` and `rect` to the windows push; `parseWindows` accepts and ignores unknown fields today only if it is loosened: it currently returns `null` on a bad row but reads only three fields, so extra fields already pass.

**Layout tour** (`pages/layout-lab` core page, linked from the switcher and Settings › General): a checklist that advances on real state, not on a timer.

| Step | Advances when |
|---|---|
| 1. Start sidebar-first | one column open |
| 2. Open Agent beside it | `columns(layout).length === 2` and one is the agent app (`agentApp`) |
| 3. Drag the grip until it clicks | a detent was caught (`detent.at !== null` on pointer up) |
| 4. Tear Agent off into its own window | `peers.length` grew |
| 5. Drag that window back to the edge | `magnet.value?.role === "target"` |
| 6. Let go to merge | an `absorb` completed |

Each step has a "Do it for me" button that calls the same store action, so the tour works with a keyboard and on Wayland. Step 2's "right-side expand": when the window is too narrow for two columns (`maxPanesFor(winW) === 1`), opening beside asks the desktop to grow the window to the right (`{ type: "window", op: "grow", edge: "right", by: 420 }`, clamped to the monitor's work area; no-op when maximized or full screen) and then opens the column, instead of replacing the only pane. In the browser the column simply replaces, as today. How this interacts with the existing layout modes in `layoutModeModel.ts` must be read before building it.

### 3.6 CSS

New file `ui/shell/src/frame/magnet.css`, imported by `Panes.tsx`. Tokens are the existing ones (`--progress`, `--progress-wash`, `--t-quick`, `--t-settle`, `--e-settle`, `--ease-pop`, `--win-shadow`).

```css
/* detent ticks */
.snap-ticks { position: absolute; inset: 0; pointer-events: none; z-index: 4; }
.snap-tick { position: absolute; background: var(--progress); opacity: .28; border-radius: 1px; transition: opacity var(--t-quick) var(--e-quick), transform var(--t-quick) var(--ease-pop); }
.snap-tick.x { top: 6px; height: 10px; width: 2px; margin-left: -1px; }
.snap-tick.y { left: 6px; width: 10px; height: 2px; margin-top: -1px; }
.snap-tick.on { opacity: 1; transform: scale(1.6); }
.snap-tick .lbl { position: absolute; top: 14px; left: 50%; translate: -50% 0; font-size: var(--fs-xs); color: var(--progress-ink); opacity: 0; }
.snap-tick.on .lbl { opacity: 1; }
.grip[data-snapped]::after { background: var(--progress); opacity: .9; }

/* insertion + tear zones */
.zone.ins { width: 6px; padding: 0; background: var(--progress); box-shadow: 0 0 0 4px var(--progress-wash); opacity: 0; transition: opacity var(--t-quick); }
.zone.ins.hot { opacity: 1; animation: ins-pulse 900ms var(--ease) infinite alternate; }
.zone.tear { border: 1.5px dashed var(--progress); background: transparent; }
@keyframes ins-pulse { to { box-shadow: 0 0 0 7px var(--progress-wash); } }

/* window-to-window magnet */
.magnet-edge { position: fixed; z-index: 90; pointer-events: none; background: var(--progress); opacity: var(--pull, .4); transition: opacity var(--t-quick); }
.magnet-edge[data-side="left"]  { left: 0;  top: 0; bottom: 0; width: 3px;  box-shadow:  10px 0 28px 2px var(--progress); }
.magnet-edge[data-side="right"] { right: 0; top: 0; bottom: 0; width: 3px;  box-shadow: -10px 0 28px 2px var(--progress); }
.magnet-edge[data-side="bottom"]{ bottom: 0; left: 0; right: 0; height: 3px; box-shadow: 0 -10px 28px 2px var(--progress); }
.magnet-preview { position: absolute; z-index: 45; border-radius: 11px; border: 1.5px dashed var(--progress); background: var(--progress-wash); animation: magnet-in var(--t-settle) var(--ease-pop); }
.magnet-banner { position: fixed; z-index: 95; display: flex; align-items: center; gap: 8px; padding: 6px 8px 6px 12px; border-radius: 999px; background: var(--raised); box-shadow: var(--win-shadow); animation: magnet-in var(--t-settle) var(--ease-pop); }
.magnet-banner .ring { --p: 0; width: 16px; height: 16px; border-radius: 50%; background: conic-gradient(var(--progress) calc(var(--p) * 1turn), var(--progress-wash) 0); }
.magnet-banner.armed .ring { animation: ring-fill 1200ms linear forwards; }
@property --p { syntax: "<number>"; inherits: false; initial-value: 0; }
@keyframes ring-fill { to { --p: 1; } }
@keyframes magnet-in { from { opacity: 0; transform: scale(.96); } }

/* absorbed panes arrive from the edge they were attached at */
.pane.absorbing { animation: absorb-in var(--t-move) var(--e-move); }
.pane.absorbing[data-from="right"] { --dx: 28px; } .pane.absorbing[data-from="left"] { --dx: -28px; }
@keyframes absorb-in { from { opacity: 0; transform: translateX(var(--dx, 0)); } }

:root[data-motion="reduced"] .zone.ins.hot, :root[data-motion="reduced"] .pane.absorbing,
:root[data-motion="reduced"] .magnet-preview, :root[data-motion="reduced"] .magnet-banner { animation: none; }
:root[data-motion="reduced"] .magnet-banner.armed .ring { animation: none; --p: 1; }
@media (prefers-reduced-motion: reduce) { :root:not([data-motion="full"]) .zone.ins.hot, :root:not([data-motion="full"]) .pane.absorbing { animation: none; } }
```

The reduced-motion selectors follow the pattern already in `sidebar.css` (`:root[data-motion="reduced"]`, `:root:not([data-motion="full"])` inside the media query). With reduced motion the armed countdown still waits 1.2 s; only the animation is dropped.

---

## 4. Tests

### Rust (`crates/mini-desktop`)

| File | Tests |
|---|---|
| `background.rs` | § 1.6. |
| `magnet.rs` | Facing edges within `REACH` and overlapping → `Near`; diagonal neighbours (no overlap) → none; overlap just under and over `MIN_OVERLAP`; closest of two peers wins; hysteresis (near at 27, still near at 40, gone at 45); overlapping windows → none; `Top` never offered. |
| `ipc.rs` | `runtime.views` (≤ 4, valid ids), `runtime.send` (size and count caps, bad `to`, bad `edge`, missing nonce), `runtime.absorbed`, `runtime.focus`, `window`/`showMain`, `window`/`grow`. Each rejects the malformed shapes listed beside the existing `window.open` cases. |
| `registry.rs` | `window_of_instance("pop_win_3")`, `("pop_win_3.v_ab1")`, non-pop ids. |
| `scripts.rs` | `magnet`, `runtimeAbsorb`, `runtimeSent` scripts escape U+2028/U+2029 like `js_json`. |
| `app.rs` (pure helper) | `PendingSend` bookkeeping: answer with the right nonce resolves; wrong window's answer is ignored; expiry after `ANSWER_MS`; source closed only when every view was accepted. Extract it as a small struct so it tests without an event loop. |
| automation | § 1.6 scenario, plus: open two windows, `runtime.send` from one to the other, assert `windows_json` shows one window with two views. |

### TypeScript (`ui/shell`, vitest)

| File | Tests |
|---|---|
| `state/layout.test.ts` | `magnetize`: catches within 10 px, holds until 18 px, skips detents that break `min`, Alt bypass is the caller's job (covered in UI test), monotonic outside catch zones. `detentPositions`. `insertView`: reorder within columns, dock → column with and without room, no-op positions. `absorb`: each edge, dedupe, overflow refused, sizes preserved, mode growth capped by `maxCols`. `release` does not report closed views. `applyPreset` for each preset; `dockSpan` round-trips through `toLayout`/`fromLayout`; old layouts without it load. |
| `state/runtime.test.ts` | id format; transfer size limits; `ViewTransfer` built from a `ViewItem` drops everything but the five fields. |
| `state/runtimeBus.test.ts` | Desktop transport: send resolves on `runtimeSent`, times out to `accepted: []`. Browser transport over a fake `BroadcastChannel`: two buses see each other as peers, send/absorb round trip, a closed peer disappears. |
| `state/magnet.test.ts` | `receiveMagnet` rejects bad shapes; `null` clears; `armed` only honoured for `role: "source"`. |
| `state/popWindows.test.ts` | `popFrameId` with an item id; `isPrimary`; windows push with `mainVisible`/`primary`/extra fields. |
| `frame/panesDetent.ui.test.ts` | happy-dom, pattern of `sidebarResize.ui.test.ts`: drag the grip near 50% → widths equal and `[data-snapped]` set; ticks render only while resizing; `altKey` → no snap; `Shift+ArrowRight` jumps to the next detent. |
| `frame/dropZones.ui.test.ts` | Drag a header: insert/swap/dock/tear zones exist for the right slots; dropping on `insert:0` reorders; releasing in the rim calls `tearOff`. `elementsFromPoint` needs stubbing in happy-dom. |
| `frame/runtimeWindow.ui.test.ts` | `?pop=` seeds one pane and hides the pane header; adding a second view shows headers; no `sidebar-panel` option; layout saved to `runtimeStore`, never `api.saveLayout`. |
| `frame/magnetOverlay.ui.test.ts` | Target shows edge + preview matching `absorb`; source shows the banner; `armed` starts the countdown, Esc cancels, click sends at once; setting off → nothing renders. |
| `frame/runtimeSwitcher.ui.test.ts` | Lists peers, marks self, keyboard navigation, Attach sends the pull. |
| `frame/popups.audit.test.ts` | Add the switcher, banner and tour to whatever inventory this audit keeps. |

Run: `cargo test -p mini-desktop`, and in `ui/shell` `npm run typecheck` and `npm test`.

---

## 5. Contract and docs

- `docs/CONTRACT.md` § 5 "Windows": correct the pop URL; document `?runtime=`, window lifecycle rules (§ 1.1), `pop_<windowId>.<itemId>` instances, and the new IPC messages and `__MINI_SHELL__` hooks.
- `sdk/types` `Layout.dock.span`: change request (the repo has `docs/CHANGE_REQUESTS`).
- Exposing `runtimeId` or the `handoff` map to apps through the bridge is **not** in this plan. It would be a new app-facing API with permission questions; propose it separately once the shell-side model has settled.

---

## 6. Order of work

| Phase | Contents | Risk |
|---|---|---|
| 1 | § 1 complete: close rules, open from any window, `showMain`, `view.open` reveal, tests. | Low. Small, fixes the reported bug. |
| 2 | § 3.1–3.3: detents, drop zones, presets. Shell only. | Low. |
| 3 | § 2.1–2.4: `RuntimeWindow`, `runtime.views`, multi-frame instance ids, runtime layout storage. | Medium: native page routing, UI-invoke routing. |
| 4 | § 2.5–2.6: send/absorb protocol, merge, primary window, switcher (§ 3.5) without the tour. | Medium. |
| 5 | § 2.7: proximity, release detection per platform, overlay, banner; the tour; `window.grow`. | Highest: platform-specific, hardest to test automatically. |
| 6 | § 3.4 `dockSpan` after its change request. | Low. |

## 7. Open questions

1. Should closing main with pop-outs open ever quit instead of hiding (a setting)? This plan says no: the person closed one window, not the app, and ⌘Q is the way to quit.
2. On Windows and Linux a hidden main with no tray icon has no Dock to click. The ways back are the pop-out menu, the switcher and launching Mini again. Is that enough, or should a pop-out's taskbar entry get a jump-list item?
3. Auto-merge after the 1.2 s countdown versus requiring a click on the banner. The countdown is the default here because the brief asks for drop-to-merge; a click-only default is safer.
4. Do runtime windows come back after a restart? Not in this plan.
5. `MAX_POP_WINDOWS = 12` with up to 4 views each raises the worst-case frame count. Check it against `MAX_PER_APP = 24` / `MAX_TOTAL = 64` in `registry.rs` and the frame LRU (`frameLru.ts`).
