# Continuous sidebar and modular app surfaces

Status: design plan, ready for implementation. No source files were changed while writing it.
Scope: `ui/shell` (frame, state, CSS), a small addition to `ui/kit`, and one new desktop window op.

## 0. Summary of decisions

| # | Decision | Why |
|---|---|---|
| D1 | The docked sidebar stops painting its own box. It sits on the shell's `--side` plane; only the floating sheet keeps `--sb-bg`. | `.shell` already paints `--side` and the top band is transparent over it, so the sidebar is the only part with a second colour. |
| D2 | `.sidebar .drag` and `.topband` share one token, `--band-h` (48 px). | Today the sidebar band is `max(46px, …)` and the top band is `48px`: a 2 px step at the seam. |
| D3 | Width detents are 212 / 252 / 300 with a 6 px magnetic radius. Rail (68) is a detent for keyboard and double-click only; a pointer release below 160 still hides. | `sidebarResize.ui.test.ts` pins both the 160 threshold and a free 220 width. See § 2.4. |
| D4 | A new signal `shellStageMode` (`"launcher-strip" \| "full-shell" \| "full-skin"`) is a second axis beside `layoutMode`. `layoutMode` is not changed. | `layoutMode` is a synced core setting that picks a surface app; stage mode is per-window chrome. Merging them breaks `layoutMode.ui.test.ts` and the settings contract. |
| D5 | Strip mode on desktop needs a new window op, `{type:"window", op:"stage"}`. Until the host reports support, the shell uses the in-window stage reveal on every platform. | `crates/mini-desktop/src/ipc.rs` has no resize op, and `window_state.rs` sets `MIN_WIDTH = 960`. |
| D6 | The launcher gets an arrange bar (four targets) and pin reordering. Opening by click and by Return is unchanged. | Keeps `launcherModel.test.ts` and the combobox behaviour intact. |

Two things in the brief differ from the tree:

- `launcher.css` is at `ui/shell/src/frame/launcher.css`, not `ui/shell/src/launcher.css`.
- `ui/shell` has no ESLint config. Verification is `tsc` plus `vitest` (§ 7).

## 1. What is there today

| Area | File | Facts the design relies on |
|---|---|---|
| Shell plane | `styles.css:7` | `.shell { background: var(--side); --sbw: 252px }`; `.rail` sets `--sbw: 68px`, `.nosb` sets `0px`. |
| Top band | `styles.css:18` | `position: absolute; left: var(--sbw); height: 48px`, no background of its own. |
| Main | `styles.css:56` | `left: var(--sbw); right: 10px; top: 48px; bottom: 10px`. Panes are `--ground` with `--canvas-shadow` and an 11 px radius. |
| Sidebar box | `sidebar.css:21,27` | `--sb-bg: rgba(234,236,242,.72)` (dark: `rgba(32,32,37,.72)`), painted under `--sb-tint`. `.sidebar.glass` paints the tint only. |
| Sidebar band | `sidebar.css:59` | `.sidebar .drag { min-height: max(46px, calc(var(--hit, 28px) + 8px)) }`. |
| Grip | `sidebar.css:189-192`, `Sidebar.tsx:222-236,314-316` | 7 px hit area, 1 px line on hover. Clamp 200–320, hide when the release candidate is below 160, arrow keys step 16, double-click resets to 252. |
| Width state | `store.ts:95-98,806-812` | `SIDEBAR_WIDTH_DEFAULT = 252`, the legacy 238 migration, and no persistence while `sidebarResizing` is true. |
| Sidebar mode | `store.ts:105` | `hidden` when `layoutMode !== "shell"`, `winW < 800` or `sidebarHidden`; `rail` below 1100 or when collapsed. |
| Layout modes | `layoutModeModel.ts` | `"shell" \| "browser" \| "harness" \| "ide" \| "terminal"`, core setting `layout.mode`. `Frame.tsx:140` adds `focus-mode` and `data-layout-mode`. |
| Launcher | `Launcher.tsx`, `launcherModel.ts`, `launcher.ts` | A centred sheet with groups Pinned / Recent / All. Pins are an ordered id list in `sidebar.pinnedApps`. `openApp` focuses or opens. |
| Placement | `layout.ts:9,22,45`, `store.ts:348,473` | `ItemSlot = "pane" \| "dock" \| "sidebar-panel"`, `placement: "replace" \| "beside"`, `popOut()` for a separate window. |
| Desktop | `ipc.rs:139-152` | Window ops: `minimize`, `zoom`, `close`, `startDrag`, `moveBack`, `title`, `appearance`. |
| Kit | `ui/kit/src` | `gridStep`, `useRovingGrid`, `reducedMotion`, motion tokens (`--dur-fast` 120 ms, `--dur-base` 150 ms, `--dur-layout` 280 ms, `--ease`, `--ease-pop`, `--e-glide`). |

## 2. Continuous sidebar

### 2.1 One surface plane

The docked sidebar becomes transparent over `.shell`. The plane is `--side` on the web and the window's vibrancy on macOS, so the sidebar, the top band and the gutter around the panes are one material. The panes are the only raised thing.

`sidebar.css`:

```css
/* docked: no box of its own; the shell's plane shows through, under the tint */
.sidebar { background: linear-gradient(var(--sb-tint, transparent), var(--sb-tint, transparent)); }
/* the floating sheet keeps its material (unchanged rule at :193) */
```

- `--sb-bg` stays defined; only `.sidebar.sheet` and the `data-sidebar-transparency` rules read it.
- `.sidebar.glass` (`:52`) becomes redundant with the base rule. Keep the selector with the same declaration so `Sidebar.tsx`'s class logic and any audit that greps for it are untouched.
- The tint must not stop dead at the sidebar's right edge. Fade it:

```css
.sidebar::before { content: ""; position: absolute; inset: 0 calc(-1 * var(--seam-fade)) 0 0; z-index: -1; pointer-events: none;
  background: linear-gradient(to right, var(--sb-tint, transparent) calc(100% - var(--seam-fade)), transparent); }
```

  With this in place the base rule's tint gradient is dropped and the pseudo-element carries it. `.sidebar` already has `z-index: 6`, so it is a stacking context and `z-index: -1` stays inside it.

- `frame/native.css:26` paints `linear-gradient(to right, transparent var(--sbw), var(--side) var(--sbw))` on `.shell` when sidebar transparency is set. That is a hard edge. Change the second stop to `calc(var(--sbw) + var(--seam-fade))`.

New tokens, declared on `.shell` in `styles.css` (shell-level, not kit, because nothing outside the frame uses them):

| Token | Value | Use |
|---|---|---|
| `--band-h` | `48px` | Sidebar band and top band height. |
| `--seam-fade` | `24px` | Width over which tint and transparency dissolve into the plane. |
| `--canvas-recess` | `inset 1px 0 0 var(--hair)` | The one hairline left between sidebar and canvas, drawn by `.main`. |
| `--sb-sel-ground` | `var(--ground)` | Fill of the selected row when it connects to the focused pane. |
| `--detent-tick` | `var(--sys-accent)` | Grip detent mark. |

### 2.2 Header alignment

```css
/* sidebar.css:59 */ .sidebar .drag { min-height: max(var(--band-h), calc(var(--hit, 28px) + 8px)); }
/* styles.css:18  */ .topband { height: var(--band-h); }
/* styles.css:56,272 */ .main { top: var(--band-h); }  /* and calc(var(--band-h) + var(--safe-top)) */
```

The workspace button, the sidebar-toggle `IconButton` and the title then share a centre line at 24 px. Under a coarse pointer the sidebar band may grow past 48 px through `--hit`; the top band stays at 48 px as its comment requires. That mismatch exists today and is accepted.

`.sidebar.rail .drag` (`:204`) inherits the new height. `.sidebar .drag.traffic` keeps its 80 px inset (gated on macOS, as `titlebar.ui.test.ts` requires).

### 2.3 Canvas transition and the selection cue

**Recess.** `.main` gets no background. The seam is the pane's own `--canvas-shadow` plus 8 px of plane between the sidebar content and the first pane:

```css
.main { left: calc(var(--sbw) + var(--safe-left)); }           /* unchanged */
.shell:not(.nosb) .panes { padding-left: 0; }                   /* unchanged */
.shell.sb-live .sidebar { box-shadow: var(--canvas-recess); }   /* only while resizing, see 2.4 */
```

At rest there is no line between the sidebar and the canvas.

**Selection connects to the focused pane.** When the focused pane is the leftmost column, the selected sidebar row takes the pane's colour and reaches the sidebar's right edge, so the row and the pane read as one shape.

- `Frame.tsx` adds `data-focus-col` to `.shell`: `"first"` when `columns(layout.value)[0]?.id === focused.value?.id`, otherwise `"other"`, and `"none"` with no panes. This also removes the dead `void columns; void layout; …` line at `Frame.tsx:176`, since `columns` becomes used.
- `sidebar.css`:

```css
.shell[data-focus-col="first"] .sidebar:not(.sheet):not(.rail) .sb-item.sel {
  background: var(--sb-sel-ground); box-shadow: var(--canvas-shadow);
  margin-right: 0; border-top-right-radius: 0; border-bottom-right-radius: 0;
}
.shell[data-focus-col="other"] .sb-item.sel { background: var(--sb-sel); }   /* today's look */
```

- Pinned app buttons (`.sb-pin[aria-pressed="true"]`) get the `--sb-sel-ground` fill and the pane shadow but keep their radius; they are a grid, not a list, and cannot reach the edge.
- The rail keeps `.sidebar.rail .app-btn[aria-current="true"]` exactly as written (`rail.ui.test.ts:104` asserts the string).
- Selection is still carried by `aria-current` / `aria-pressed`; the cue is visual only.

### 2.4 Resize grip with detents

**Model** — new pure file `state/sidebarDetents.ts`:

```ts
export const SIDEBAR_MIN = 200;
export const SIDEBAR_MAX = 320;
export const SIDEBAR_HIDE_BELOW = 160;
export const SIDEBAR_RAIL = 68;
export interface Detent { id: "rail" | "compact" | "default" | "comfortable"; width: number; label: string }
export const DETENTS: readonly Detent[] = [
  { id: "rail", width: 68, label: "Rail" },
  { id: "compact", width: 212, label: "Compact" },
  { id: "default", width: 252, label: "Default" },
  { id: "comfortable", width: 300, label: "Comfortable" },
];
export const DRAG_DETENTS = DETENTS.filter((d) => d.id !== "rail");
export const SNAP_RADIUS = 6;

/** Clamp to 200–320, then pull to a drag detent within `radius`. */
export function snapWidth(candidate: number, radius = SNAP_RADIUS): { width: number; detent: Detent | null };
/** The next detent in a direction, from any width (keyboard, double-click). Includes rail. */
export function stepDetent(width: number, dir: -1 | 1): Detent | null;
/** What a pointer release does. */
export function releaseAction(candidate: number): "hide" | "keep";   // candidate < 160 → "hide"
```

`SIDEBAR_WIDTH_DEFAULT` stays exported from `store.ts`; `sidebarDetents.ts` must not import the store.

**Why rail is not a pointer detent.** `sidebarResize.ui.test.ts` asserts: a release at 150 or 159 hides the sidebar and restores the starting width; a release at 160 leaves it docked at 200; a drag to 220 stays 220. Making the 160–200 band collapse to the rail would unmount the grip mid-test and change the first two. So the pointer has three outcomes (free width, a magnetic detent, hide) and the rail is reached by keyboard, double-click, or the existing "Collapse to a rail" menu item. If rail-by-drag is wanted, it is a deliberate change to that test file and should be decided before phase 2.

**Why the radius is 6.** 220 must not snap to 212 (distance 8). 6 leaves it free.

**State** — one new signal in `store.ts`:

```ts
/** The detent the grip is held in right now, for the tick mark and the announcement. Null when free or idle. */
export const sidebarDetent = signal<Detent["id"] | null>(null);
```

**Behaviour** (`Sidebar.tsx` `dragResize`, extracted to `frame/sidebar/Grip.tsx`):

| Input | Result |
|---|---|
| Pointer move | `snapWidth(w0 + dx)` → `sidebarWidth`, `sidebarDetent`. Entering a detent fires `navigator.vibrate?.(8)` once. |
| Pointer move, candidate below 160 | Width holds at 200; the grip shows the "release to hide" state (`data-release="hide"`). |
| Pointer up | `releaseAction(candidate)`: hide restores `w0` and sets `sidebarHidden` (as today); otherwise keep. |
| Cancel / lost capture | Restore `w0` (as today). |
| `ArrowLeft` / `ArrowRight` | ±16 px, clamped (as today). |
| `Shift+Arrow` | `stepDetent`; from 212 leftwards sets `sidebarCollapsed = true` (rail). |
| `Home` / `End` | 200 / 320. |
| `Enter` or double-click | Reset to 252 (double-click as today). |

`Grip` props:

```ts
interface GripProps {
  width: number;                                   // sidebarWidth.value
  onStart(): void;                                 // sidebarResizing = true
  onPreview(width: number, detent: Detent["id"] | null, willHide: boolean): void;
  onCommit(action: "keep" | "hide"): void;
  onCancel(): void;
  onReset(): void;
  onCollapse(): void;                              // rail detent
  registerCancel(fn: (() => void) | undefined): void;   // keeps Sidebar's cancelResize ref behaviour
}
```

The element stays `div.sb-grip[role=separator][aria-orientation=vertical][tabIndex=0]`, with `aria-valuemin=200`, `aria-valuemax=320`, `aria-valuenow`, and `aria-valuetext` such as `"252 pixels, Default"`. Detent changes are spoken through the existing `sbAnnounce` live region.

**Visuals** (`sidebar.css`):

```css
.sb-grip { right: -5px; width: 11px; }                    /* was -3px / 7px: an easier target */
.sb-grip::after { left: 5px; width: 1px; border-radius: 1px; transition: background var(--t-quick), width var(--dur-fast) var(--ease), left var(--dur-fast) var(--ease); }
.sb-grip:hover::after, .sb-grip:focus-visible::after { background: var(--sb-accent); }
.sb-grip[data-active]::after { left: 4px; width: 3px; background: var(--sb-accent); }
.sb-grip::before { content: ""; position: absolute; left: 2px; top: 50%; width: 7px; height: 28px; margin-top: -14px; border-radius: 4px;
  background: var(--detent-tick); opacity: 0; transform: scaleY(.6); transition: opacity var(--dur-fast) var(--ease), transform var(--dur-fast) var(--ease-pop); }
.sb-grip[data-detent]::before { opacity: 1; transform: none; }
.sb-grip[data-release="hide"]::after { background: var(--sb-label3); }
.shell.sb-live .sidebar, .shell.sb-live .topband, .shell.sb-live .main { transition: none; }
.shell:not(.sb-live) .sidebar { transition: width var(--dur-layout) var(--e-glide); }
.shell:not(.sb-live) .topband, .shell:not(.sb-live) .main { transition: left var(--dur-layout) var(--e-glide); }
```

`sb-live` is added by `Frame.tsx` while `sidebarResizing` is true. The width transition gives keyboard steps, detent steps and the double-click reset a glide; during a drag there is none, so the edge tracks the pointer. Reduced motion (`:root[data-motion="reduced"]` and the `prefers-reduced-motion` block, same pattern as `launcher.css:6-7`) removes the transitions and the tick's scale.

`:root[data-pointer="coarse"] .sb-grip { display: none }` (`:311`) stays.

## 3. Stage modes

### 3.1 Model

New pure file `state/stageModeModel.ts`:

```ts
export type ShellStageMode = "launcher-strip" | "full-shell" | "full-skin";
export type SkinTarget =
  | { kind: "view"; id: string }       // one pane fills the window
  | { kind: "sidebar" }                // the sidebar fills the window
  | { kind: "island" };                // the top island fills the window
export const STAGE_KEY = "mini.stageMode";
export const STRIP_WIDTH = 300;        // comfortable detent
export const parseStageMode: (v: unknown) => ShellStageMode;      // unknown → "full-shell"

export interface StageInputs {
  requested: ShellStageMode;           // what the person chose
  layoutMode: LayoutMode;              // existing setting
  paneCount: number;
  startInStrip: boolean;               // setting `shell.startInStrip`
  winW: number;
}
/** The mode the frame draws. */
export function resolveStage(i: StageInputs): ShellStageMode;
```

`resolveStage` rules, in order:

1. `layoutMode !== "shell"` → `"full-skin"`. The existing single-surface modes are full-skin with a named surface; nothing about them changes.
2. `requested === "full-skin"` → `"full-skin"`.
3. `requested === "launcher-strip"` → `"launcher-strip"`.
4. `paneCount === 0 && startInStrip` → `"launcher-strip"`.
5. Otherwise `"full-shell"`.

Below 800 px the strip is the whole window anyway; `resolveStage` returns `"full-shell"` there and the existing sheet behaviour applies.

Wiring file `state/stageMode.ts`:

```ts
export const stageRequested = signal<ShellStageMode>(/* localStorage mini.stageMode */);
export const skinTarget = signal<SkinTarget | null>(null);
export const startInStrip = signal(false);                 // core setting shell.startInStrip
export const shellStageMode = computed<ShellStageMode>(() => resolveStage({ … }));
export const stageHostResize = signal(false);              // the desktop can resize for us (3.4)

export function enterStrip(): void;                        // requested = "launcher-strip"
export function attachStage(): void;                       // requested = "full-shell"
export function enterSkin(t: SkinTarget): void;            // remembers the mode to return to
export function exitSkin(): void;
export function wireStageMode(): void;                     // idempotent; called by Frame beside wireLayoutMode
```

Stage mode is per window and per device (`localStorage`), like `mini.sidebarCollapsed`. Only `shell.startInStrip` is a core setting, because it is a preference rather than window state.

`store.ts` needs one change: `sidebarMode` must be `"full"` in strip mode regardless of `winW` and `sidebarCollapsed`, and `"hidden"` in full-skin unless the skin target is the sidebar. To avoid an import cycle, `stageModeModel.ts` holds the `stageRequested` and `skinTarget` signals (the same arrangement `layoutModeModel.ts` uses for `layoutMode`), and `store.ts` reads them.

### 3.2 Launcher-strip mode

The window (or, on the web, the stage) shows only the sidebar.

- `Frame.tsx` adds `data-stage={shellStageMode.value}` to `.shell` and renders `TopBand`, `main` and `FrameLayer` as today. They are hidden by CSS, not unmounted, so app iframes are never re-parented or reloaded.
- `--sbw` in strip mode is `sidebarWidth`, not the window width, so the sidebar's layout does not change when the stage attaches.

```css
.shell[data-stage="launcher-strip"] .topband,
.shell[data-stage="launcher-strip"] .main { opacity: 0; pointer-events: none; transform: translateX(-12px); }
.shell[data-stage="full-shell"] .topband,
.shell[data-stage="full-shell"] .main { transition: opacity var(--dur-layout) var(--ease), transform var(--dur-layout) var(--e-glide); }
.shell[data-stage="launcher-strip"] .sb-grip { display: none; }
```

- Hidden parts also get `inert` and `aria-hidden` (the `TopBand` already does this for `covered`).
- Web / no host support: the sidebar is centred horizontally in the window with the plane around it (`.shell[data-stage="launcher-strip"]:not(.host-stage) .sidebar { left: calc(50% - var(--sbw) / 2); border-radius: 14px; box-shadow: var(--pop-shadow) }`). On attach it glides to `left: 0` as the stage fades in.
- Desktop with host support: the window itself is `STRIP_WIDTH` wide, so the sidebar is the window.
- In the strip, the sidebar's foot gets one extra control, "Open workspace" (`IconButton icon="sidebar"`), which calls `attachStage()`.

### 3.3 Attach: clicking an app in the strip

One function owns it, in `state/stageMode.ts`:

```ts
/** Run `open` and make sure the stage is showing. Used by every sidebar and launcher open path. */
export function openOnStage(open: () => void): void {
  if (shellStageMode.peek() !== "launcher-strip") { open(); return; }
  batch(() => { open(); stageRequested.value = "full-shell"; });
  requestHostStage("full");            // no-op without host support
}
```

Call sites: `openApp` in `state/launcher.ts`, `sidebarCommand(e, "activate")`, `openCore` from the sidebar foot, and `toggleAgentPanel`. Wrapping `openApp` covers the sidebar's app buttons, the launcher and the app context menu in one place.

Sequence on desktop:

1. Click Agent. `openView` adds the pane; `stageRequested` becomes `full-shell` in the same batch.
2. The shell posts `{type:"window", op:"stage", value:"full"}`.
3. The host grows the window to the right from its current left edge, to the last full-shell size, clamped to the screen. The sidebar does not move on screen.
4. The window `resize` event updates `winW`; `.main` is already laid out and fades in.

Closing the last pane does not return to the strip on its own. It returns only when `startInStrip` is on (rule 4) or when the person chooses "Sidebar only" (palette command and sidebar layout menu).

### 3.4 Desktop window op

Addition to `docs/CONTRACT.md` (shell ↔ desktop messages) and `crates/mini-desktop`:

```jsonc
{ "type": "window", "op": "stage", "value": "strip", "width": 300 }   // shrink to the strip, keep the left edge and height
{ "type": "window", "op": "stage", "value": "full" }                  // restore the last full size, keep the left edge
```

- `ipc.rs`: a `WindowOp::Stage(StageOp)` arm beside `"appearance"`.
- `window_state.rs`: `MIN_WIDTH` (720; 960 until December 2026) applies to the full stage only; the strip minimum is 200. The saved geometry is the full-stage size, so a relaunch into the strip can still restore it.
- The host advertises support the same way multi-window support is detected today (`windowsSupported()` in `store.ts`); `wireStageMode` sets `stageHostResize` from it. The exact flag name should follow that existing mechanism and is the first thing to confirm in phase 4.
- `crates/mini-desktop/src/native.rs` and `cap.rs` have uncommitted changes in the working tree. Phase 4 must start from whatever those become.

Without the op the feature is complete on the web path; the op only makes the strip a small window.

### 3.5 Full-skin

Chrome shrinks away and one surface fills the window.

| Target | What shows | How to enter | How to leave |
|---|---|---|---|
| `view` | That pane, no sidebar, no top band, no pane header, no 10 px gutter | Pane header menu "Fill window"; `Mod+Shift+F`; palette | `Esc` twice, `Mod+Shift+F`, or the hover pill |
| `sidebar` | The sidebar at full window width, capped at 420 px and centred above that | Sidebar layout menu "Fill window" | Same |
| `island` | The island card centred on the plane | Island menu "Fill window" | Same |
| (layout mode) | The surface app, as today, with the top band | Existing `setLayoutMode` | Existing `.tb-mode` chip |

```css
.shell[data-stage="full-skin"][data-skin="view"] .topband { transform: translateY(-100%); opacity: 0; pointer-events: none; }
.shell[data-stage="full-skin"][data-skin="view"] .main { inset: var(--safe-top) var(--safe-right) var(--safe-bottom) var(--safe-left); }
.shell[data-stage="full-skin"][data-skin="view"] .pane { border-radius: 0; box-shadow: none; }
.shell[data-stage="full-skin"][data-skin="view"] .pane:not([data-skin-target]) { display: none; }
.shell[data-stage="full-skin"][data-skin="view"] .phead { display: none; }
.skin-exit { position: fixed; top: calc(8px + var(--safe-top)); left: 50%; transform: translate(-50%, -140%); transition: transform var(--dur-base) var(--ease); z-index: 30; }
.skin-edge:hover + .skin-exit, .skin-exit:focus-visible, .skin-exit:hover { transform: translate(-50%, 0); }
```

- `Panes.tsx` sets `data-skin-target` on the pane whose id matches `skinTarget`. If that view closes, `exitSkin()` runs.
- On macOS the traffic lights overlap the top-left corner. In `view` skin a 28 px drag strip (`.skin-edge`, `-webkit-app-region: drag`, calling `windowDrag`) stays at the top; any 80 px inset must be under `.shell.traffic` (`titlebar.ui.test.ts:64`).
- `Mod+K` and `Mod+\` keep working, as they do in focus modes. `Mod+\` in full-skin opens the sidebar as a sheet (the existing `toggleSidebar` path for `sidebarMode === "hidden"`).
- New component `frame/SkinExit.tsx`: `{ label: string; onExit(): void }`, a kit `Button kind="ghost" size="sm"` reading "Exit full window".

`data-skin` is only set when `layoutMode === "shell"`, so the existing focus modes keep their top band and `.tb-mode` chip, and `layoutMode.ui.test.ts` is unaffected.

## 4. Arrangeable launcher

### 4.1 Arrangement targets

```ts
// state/arrange.ts (pure planning + one store-facing runner)
export type ArrangeTarget = "attach-right" | "split" | "dock-bottom" | "window";
export interface ArrangeOption { id: ArrangeTarget; label: string; icon: string; shortcut: string; enabled: boolean; reason?: string }
export function arrangeOptions(app: InstalledApp, ctx: { paneCount: number; maxPanes: Mode; slots: readonly Slot[]; windows: boolean }): ArrangeOption[];
export function arrange(app: InstalledApp, target: ArrangeTarget): void;
```

| Target | Maps to | Disabled when |
|---|---|---|
| Attach Right | `openView({ appId, placement: "beside" })` | Panes already at `maxPanes` (it then replaces the focused pane; label becomes "Replace focused") |
| Split | `openView({ appId, placement: "beside", newInstance: true })` after `setMode(2)` if the mode is 1 | Window too narrow for two panes (`maxPanes === 1`) |
| Dock Bottom | `openView({ appId, slot: "dock" })` | The app's views do not offer the `dock` slot (`slotsOf`) |
| Separate window | `popOut({ appId, viewId }, { keep: true })` | Desktop without multi-window support; `popOut` already explains browser pop-up blocking |

All four go through `openOnStage`, so they work from strip mode. Disabled options stay visible with `aria-disabled` and their `reason` as the title.

### 4.2 Interaction

- **Click / Return**: unchanged. Opens or focuses in the active runtime and closes the launcher.
- **Pick a target**: each tile shows a small arrange button on hover and focus (beside the pin). It opens an inline bar of the four targets for that app. Keyboard: `Alt+Return` on a tile opens the bar; `1`–`4` or arrows and Return choose; `Esc` closes the bar, not the launcher.
- **Drag a tile**: after a 6 px move the panel lifts and four drop targets appear at the edges of the window (right, centre-split, bottom, and a "New window" chip top-right). Releasing on one runs `arrange`; releasing elsewhere cancels. The drag uses pointer events with capture, not HTML5 drag and drop, so it works over the occlusion pictures of native pages.
- **Reorder pins**: dragging a tile inside the Pinned group reorders it; neighbours move aside with a FLIP transform. Keyboard: `Alt+Shift+Arrow` moves the focused pinned tile one place; the live region says "Agent, position 2 of 6". Dragging an unpinned tile into the Pinned group pins it at that position.

### 4.3 State and model

`launcherModel.ts` additions (pure, tested):

```ts
/** Move `id` to `toIndex` in the pinned order. Unknown id or same place: the same array. */
export function movePinned(effective: readonly string[], id: string, toIndex: number): string[];
/** Pin `id` at `toIndex` (used when an unpinned tile is dropped into Pinned). */
export function insertPinned(effective: readonly string[], id: string, toIndex: number): string[];
// LauncherState gains:
reorderPin(id: string, toIndex: number, current: readonly string[]): void;   // sets pinned, calls storage.savePinned
```

`state/launcher.ts` additions:

```ts
export interface LauncherDrag { appId: string; from: "pinned" | "recent" | "all" | "results"; x: number; y: number; over: ArrangeTarget | { pinIndex: number } | null }
export const launcherDrag = signal<LauncherDrag | null>(null);
export const arrangeFor = signal<string | null>(null);          // app id whose arrange bar is open
export function reorderPin(app: InstalledApp, toIndex: number): void;
```

### 4.4 Components

`Launcher.tsx` keeps `launcherOptionId`, the combobox, `neighbour` and the group structure. `Row` is split out so the file stays readable:

```ts
// frame/launcher/Tile.tsx
interface TileProps {
  row: LauncherApp;
  group: "pinned" | "recent" | "all" | "results";
  index: number;
  arranging: boolean;                               // arrangeFor === app.id
  onOpen(row: LauncherApp): void;
  onArrange(row: LauncherApp, target: ArrangeTarget): void;
  onToggleArrange(row: LauncherApp): void;
  onDragStart(row: LauncherApp, e: PointerEvent): void;
  onMovePin?(row: LauncherApp, dir: -1 | 1): void;  // pinned group only
}
// frame/launcher/ArrangeBar.tsx
interface ArrangeBarProps { options: ArrangeOption[]; onPick(t: ArrangeTarget): void; onClose(): void }
// frame/launcher/DropTargets.tsx  (portalled over the frame while launcherDrag is set)
interface DropTargetsProps { options: ArrangeOption[]; over: ArrangeTarget | null }
```

DOM that must not change: `.lc-panel[role=dialog]`, `.lc-row[data-app]`, `.lc-open#lc-opt-…`, `.lc-pin[aria-pressed]`, `#lc-body`. The arrange bar is `role="toolbar"` with `aria-label="Open Agent as"`.

### 4.5 CSS (`frame/launcher.css`)

```css
.lc-grid { grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); }            /* unchanged for Recent, All, Results */
.lc-grid[data-group="pinned"] { grid-template-columns: repeat(auto-fill, minmax(104px, 1fr)); gap: 8px; }
.lc-grid[data-group="pinned"] .lc-open { flex-direction: column; align-items: center; text-align: center; padding: 12px 6px 8px; min-height: 96px; }
.lc-grid[data-group="pinned"] .lc-ico { width: 48px; height: 48px; border-radius: 13px; }
.lc-grid[data-group="pinned"] .lc-s, .lc-grid[data-group="pinned"] .lc-badges { display: none; }
.lc-row { transition: background-color var(--dur-fast) var(--ease), transform var(--dur-layout) var(--e-glide); }
.lc-row[data-lift] { transform: scale(1.04); box-shadow: var(--pop-shadow); background: var(--raised); z-index: 2; transition: none; }
.lc-row[data-gap="before"]::before { content: ""; position: absolute; left: -5px; top: 8px; bottom: 8px; width: 2px; border-radius: 1px; background: var(--sys-accent); }
.lc-arr { /* same box as .lc-pin */ }
.lc-arrbar { display: flex; gap: 4px; padding: 4px 8px 8px 50px; }
.lc-arrbar button { min-height: var(--hit); padding: 0 10px; border-radius: var(--r-sm); font-size: var(--fs-sm); }
.lc-panel[data-dragging] { transform: translateX(-50%) scale(.96); opacity: .55; transition: transform var(--dur-base) var(--ease), opacity var(--dur-base) var(--ease); }
.lc-drop { position: fixed; z-index: 62; border-radius: 14px; border: 2px dashed var(--hair3); background: color-mix(in srgb, var(--sys-accent) 8%, transparent); display: grid; place-items: center; font-size: var(--fs-body); color: var(--muted); }
.lc-drop.hot { border-color: var(--sys-accent); color: var(--ink); background: color-mix(in srgb, var(--sys-accent) 16%, transparent); }
```

The pinned group becomes an icon grid (the Launchpad part); the other groups stay lists, because their descriptions and install badges are what make search results readable.

Rules the stylesheet tests enforce, which every new rule above follows: sizes through kit tokens (`--hit`, `--fs-*`, `--text-scale`), no `vh`, no pointer media queries, launcher kept above the keyboard and home indicator (`density.ui.test.ts`); reduced-motion variants for every new animation.

## 5. Kit

One addition, `ui/kit/src/flip.ts`, exported from `index.ts`:

```ts
/** Record rects before a reorder; after render, animate each moved element from its old place. Does nothing under reduced motion. */
export function useFlip<T extends HTMLElement>(keys: readonly string[], container: RefObject<T>, opts?: { selector?: string; duration?: number }): void;
```

Used by the launcher's pinned grid, and available to the sidebar's pinned row later. Everything else (`gridStep`, `reducedMotion`, tokens) is used as it is. No kit tokens are added or changed.

## 6. Tests

### 6.1 Existing tests that must keep passing unchanged

| Test | What constrains this design |
|---|---|
| `state/sidebarWidth.test.ts` | The 238 migration and explicit-238 persistence. `store.ts` lines 95-97 and 806-812 are not touched. |
| `frame/sidebarResize.ui.test.ts` | Free 220; clamp to 200 at a 100 candidate; hide strictly below 160 with the start width restored; cancel and lost capture restore and do not persist; grip absent in rail and below 1100; `.sb-grip`, `.sb-edge`, `.sidebar.sheet`, `.sidebar.rail` selectors. |
| `frame/rail.ui.test.ts` | No bare `.rail .x` selectors in `sidebar.css`; the string `.sidebar.rail .app-btn[aria-current="true"]`. |
| `frame/titlebar.ui.test.ts` | Every traffic-light inset gated on macOS. |
| `frame/density.ui.test.ts` | 32 px sidebar rows, 30 px island, token-only sizing, no `vh`, launcher above the keyboard. Run it after the `--band-h` change in particular. |
| `frame/layoutMode.ui.test.ts`, `state/layoutMode.test.ts` | `focus-mode` class, `data-layout-mode`, `.tb-mode` chip, sidebar absent in focus modes. |
| `state/launcherModel.test.ts` | `pinnedApps`, `sidebarApps`, `togglePinned`, `groupApps`, `createLauncherState` keep their signatures. |
| `frame/sidebarShortcut.ui.test.ts`, `frame/windowDrag.ui.test.ts`, `frame/popups.audit.test.ts`, `frame/sidebar/*.ui.test.ts` | Sidebar toggle, drag regions, pop-up audit, sidebar layouts and drag and drop. |

### 6.2 New tests

| File | Cases |
|---|---|
| `state/sidebarDetents.test.ts` | 215 → 212; 220 → 220; 246 and 258 → 252; 297 → 300; 100 → 200; 400 → 320; `releaseAction(159)` hide, `(160)` keep; `stepDetent` in both directions including rail. |
| `frame/sidebarDetent.ui.test.ts` | A drag to 249 commits 252 and sets `data-detent`; `Shift+ArrowLeft` from 212 collapses to the rail; `aria-valuenow` and `aria-valuetext`; `sb-live` on `.shell` only during a drag. |
| `frame/continuity.ui.test.ts` | Stylesheet checks in the style of `rail.ui.test.ts`: the docked `.sidebar` rule does not reference `--sb-bg`; `.sidebar .drag` and `.topband` both read `--band-h`; `data-focus-col` is `first` / `other` / `none` for the three cases. |
| `state/stageModeModel.test.ts` | Each `resolveStage` rule; `parseStageMode` on junk; layout mode wins over a strip request. |
| `frame/stageMode.ui.test.ts` | Strip: `data-stage="launcher-strip"`, top band and main inert, sidebar full even at `winW` 900; clicking an app button attaches (`data-stage="full-shell"`) and posts `{type:"window", op:"stage", value:"full"}` only when `stageHostResize`; full-skin view hides the sidebar and marks one pane; `Mod+Shift+F` toggles; closing the skinned view exits. |
| `state/launcherModel.test.ts` (added cases) | `movePinned` forwards, backwards, out of range, unknown id; `insertPinned`; `reorderPin` saves once. |
| `state/arrange.test.ts` | Option enablement for each target against pane count, `maxPanes`, slots and window support. |
| `frame/launcherArrange.ui.test.ts` | `Alt+Return` opens the arrange bar and `2` splits; `Alt+Shift+ArrowRight` reorders and announces; Return still opens the first result; `Esc` closes the bar before the launcher. |
| `ui/kit/src/flip.test.tsx` | Moved elements get a transform; nothing happens under reduced motion. |
| `crates/mini-desktop` | `ipc.rs` parse tests for `op: "stage"` (both values, bad value rejected). |

## 7. Phases and file boundaries

Each phase touches at most five source files, ends with verification, and waits for approval before the next.

Verification for every phase:

```
pnpm --filter @mini/shell typecheck
pnpm --filter @mini/shell test
pnpm --filter @mini/kit typecheck && pnpm --filter @mini/kit test     # phases that touch the kit
```

No linter is configured for `ui/shell` or `ui/kit`.

| Phase | Outcome | Files |
|---|---|---|
| 0 | Cleanup, committed alone: remove the `void columns; …` line and the imports only it kept alive in `Frame.tsx`; drop unused imports in `Sidebar.tsx` (326 lines, so this precedes its refactor). | `Frame.tsx`, `Sidebar.tsx` |
| 1 | One plane, 48 px band, selection cue. | `sidebar.css`, `styles.css`, `frame/native.css`, `Frame.tsx`, `frame/continuity.ui.test.ts` |
| 2 | Detents and the grip. | `state/sidebarDetents.ts` (+ test), `frame/sidebar/Grip.tsx`, `Sidebar.tsx`, `sidebar.css`, `store.ts` (the `sidebarDetent` signal only) |
| 3 | Stage modes on the web path: strip, attach, full-skin. | `state/stageModeModel.ts` (+ test), `state/stageMode.ts`, `store.ts` (`sidebarMode`), `Frame.tsx`, `styles.css` |
| 3b | Entry points and exit: palette commands, menus, `SkinExit`, `openOnStage` call sites. | `frame/SkinExit.tsx`, `frame/commands.ts`, `state/launcher.ts`, `Sidebar.tsx`, `Panes.tsx` |
| 4 | Desktop window op. | `crates/mini-desktop/src/ipc.rs`, `window_state.rs`, `native.rs`, `docs/CONTRACT.md`, `state/stageMode.ts` |
| 5 | Launcher model and kit FLIP. | `launcherModel.ts` (+ test), `state/launcher.ts`, `state/arrange.ts` (+ test), `ui/kit/src/flip.ts`, `ui/kit/src/index.ts` |
| 6 | Launcher UI. | `Launcher.tsx`, `frame/launcher/Tile.tsx`, `frame/launcher/ArrangeBar.tsx`, `frame/launcher/DropTargets.tsx`, `frame/launcher.css` |

Phases 1–2, 3–4 and 5–6 are independent tracks and can be done in any order between tracks.

## 8. Open questions

1. **Rail by pointer drag.** Should dragging into the 160–200 band collapse to the rail instead of clamping at 200? It needs agreed changes to `sidebarResize.ui.test.ts`. This plan says no.
2. **Strip width.** The plan uses the comfortable detent (300). The person's own `sidebarWidth` is the alternative; it makes the desktop window width vary between people.
3. **Host capability flag.** The name and place of the "stage resize supported" flag should match however `windowsSupported()` reads multi-window support. Not verified in this pass.
4. **Split semantics.** "Split" is specified as a second pane beside the focused one in a two-pane layout. If it should mean a vertical split of one column, the layout model (`ItemSlot`, `MoveTarget`) has no slot for that and it becomes its own piece of work.
5. **Density test and the sidebar band.** Whether `density.ui.test.ts` measures `.sidebar .drag` was not checked line by line; phase 1 should run it first and adjust only the token, not the test.

## 9. Side panel (right)

Added after this plan. The side panel is a column on the right of the window for a view you keep beside your work (an inspector, the Agent, notes beside a design), the way a design tool keeps its properties on the right while the list of pages stays on the left. It draws the layout's one `sidebar-panel` view.

- **Where it is drawn.** On the right, as its own full-height column, when the window is at least 900 px wide, the layout is the ordinary shell, and the window is not a phone or a runtime window. Otherwise it is drawn inside the sidebar, as before. While one view fills the window it is hidden and comes back with the shell.
- **Left or right.** Settings › Appearance › Sidebar › "Side panel" chooses "Right of the window" (the default) or "Inside the sidebar". The commands "Move side panel to the left" and "Move side panel to the right" do the same.
- **Width.** 240 to 520 px (300 by default). Drag its edge, or focus the edge and press the arrow keys. The stage always keeps at least 360 px. The width, the side and whether it is open are remembered per device.
- **Show and hide.** "Show side panel" / "Hide side panel" (`Mod+;`) opens and closes the right column.
- **Full view.** "Hide side panels" (`Mod+Shift+;`) hides the sidebar and the side panel together so the stage has the whole width; the same shortcut shows them again exactly as they were (if only one was showing, only that one returns).
- **What does not change.** The layout model and the app contract are the same: an app still asks for the `sidebar-panel` slot, and drag, the pane menu, `openView({slot: "sidebar-panel"})` and saved layouts all work as before. Only where the shell draws that one view is new.

State and the pure placement rules live in `ui/shell/src/state/toolsPanel.ts` (`toolsPlacement`, `clampToolsWidth`, `hideSidePanels`, `showSidePanels`), with unit tests beside it.
