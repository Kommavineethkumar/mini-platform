# Theme Frames Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Choosing a theme pack makes Mini's window chrome match that pack's mock in `ui/mock/`, layout and drawn pieces included, while packs stay data-only.

**Architecture:** A pack names a `frame`. The shell holds one frame per design under `ui/shell/src/frame/frames/<name>/` (a Preact component plus one CSS file) and a registry. `Frame.tsx` keeps panes, app iframes and overlays and hands the chrome (switcher, lists, field placement, pane heads, working signal, narrow behaviour) to the chosen frame. Frames read shared, tested selectors over the existing store; no frame keeps its own model.

**Tech Stack:** TypeScript 5.9, Preact 10 with `@preact/signals` (read `signal.value` in render), plain global CSS with kit tokens, Vitest (node environment, `src/**/*.test.ts`), playwright-core with system Chrome for `*.browser.mjs`, Biome through `tools/lint-ratchet.mjs`.

**Spec:** `docs/superpowers/specs/2026-11-26-theme-frames-design.md`. The mocks are the reference for every value: `ui/mock/designs/<name>.{html,css,js}`, `ui/mock/core/`, `ui/mock/matte/`, and for Tint `ui/mock/{index.html,mock.css,shell.js}`.

## Global Constraints

- Packs stay data-only: no script, no free CSS, no `url()`, no font loading.
- No pack chosen, or `frame` absent, renders exactly today's shell (`classic`), Liquid Glass included.
- Frames other than `classic` are solid; `island` draws its own glass.
- Frame CSS is scoped under `:root[data-frame="<name>"]`. `noDescendingSpecificity` is at 251 in `tools/lint-baseline.json` and must not rise; no new lint rule may appear.
- Each frame uses its mock's narrow layout. The 1100px forced rail and the 800px rule apply to `classic` only.
- Mock faults are fixed, not copied: targets at least 44px on coarse pointers; the seam has `aria-valuenow` and works at narrow width; every frame has `forced-colors` rules; reduced motion (`data-motion="reduced"` on `<html>` and `prefers-reduced-motion`) stops loops and leaves a steady signal.
- The shell has no bookmarks data and no shell-level "new tab" or "new chat" action. Frames draw the lists the shell has (`entries` from `state/sidebar.ts`). A mock's Bookmarks section is left out. An add button appears only where the classic `Sidebar` already offers the same action for that section; reuse its handler.
- Pack colour tokens are opaque 6-digit hex, except `hair` and `x-*`, which may be 8-digit. Every pack must pass `parseThemePack`, contrast checks included.
- After every task: `pnpm --filter @mini/shell typecheck`, `pnpm --filter @mini/shell test`, `pnpm lint`. A task that changes SDK or app files also runs `pnpm -r typecheck`.
- At most five files per task. Re-read a file before editing it. One commit per task, on branch `theme-frames`, staging only that task's files. Commit subject style: `Theme frames: <what changed, in a plain sentence>`.

## Review Focus

1. A saved choice names a pack whose `frame` this build does not know (older build, newer pack file): the pack is refused with a plain error, and the shell stays on `classic`. Test in Task 1.
2. A window resized across a frame's narrow breakpoint while its drawer, shelf or fan is open: the open part closes and focus returns to its opener, nothing is left `inert` or off-screen. Test in each frame's browser test (Task 7 template, step 5).
3. Three panes, or two panes where only one app publishes a toolbar: every pane still shows a head, and a pane without a toolbar shows its title where the field would be. Test in Task 4.
4. Switching pack while a frame part is open, and switching back to no pack: no stale `data-frame`, `data-fo-*` or `--fo-*` is left on `<html>`, and `--sbw` is correct for `classic`. Test in Task 1 and Task 3.
5. Zero open views (first run) and an app with no list entries: the frame draws its switcher and an empty state, never an empty heading or a collapsed island. Test in Task 2 and each frame's browser test.

---

## File structure

| File | Responsibility |
|---|---|
| `ui/shell/src/state/themePack.ts` | Pack format: `frame`, `frameOptions`, new tokens, root attributes |
| `ui/shell/src/state/frameOptions.ts` | The closed option table per frame and its validation |
| `ui/shell/src/frame/frames/model.ts` | Pure selectors every frame reads (apps, lists, working) |
| `ui/shell/src/frame/frames/registry.ts` | `PackFrame` to `FrameDef` |
| `ui/shell/src/frame/frames/FrameField.tsx` | Hosts Browser's toolbar for one pane, measured against its own box |
| `ui/shell/src/frame/frames/Seam.tsx` | The split seam with `aria-valuenow`, shared by frames that draw one |
| `ui/shell/src/frame/frames/<name>/<Name>Frame.tsx`, `<name>.css` | One frame |
| `ui/shell/lab/frames/{index.html,main.tsx}` | Host-less page that renders `<Frame />` with fixture data and a chosen pack |
| `ui/shell/src/frame/frames/frames.browser.mjs` | Geometry assertions and screenshots per frame |
| `ui/shell/src/pages/themes/*` | The theme gallery |

---

## Phase 0: foundation

### Task 1: `frame`, `frameOptions` and the new tokens in the pack format

**Files:**
- Create: `ui/shell/src/state/frameOptions.ts`
- Modify: `ui/shell/src/state/themePack.ts`
- Test: `ui/shell/src/state/themePack.test.ts`, `ui/shell/src/state/frameOptions.test.ts`

**Interfaces (produces):**
```ts
// themePack.ts
export const PACK_FRAMES = ["classic", "lamp", "ruler", "leaf", "wall", "poster", "island", "dial", "sheet", "tint"] as const;
export type PackFrame = (typeof PACK_FRAMES)[number];
// ThemePack gains:  frame: PackFrame;  options: FrameOptions;
// PackPalette gains: hair: string | null; find: string | null; onFind: string | null;
export const packFrame: ReadonlySignal<PackFrame>;   // computed from themePackPref; "classic" when no pack

// frameOptions.ts
export type OptionSpec =
  | { kind: "px"; min: number; max: number; def: number }
  | { kind: "choice"; values: readonly string[]; def: string }
  | { kind: "bool"; def: boolean };
export type FrameOptions = Readonly<Record<string, number | string | boolean>>;
export const FRAME_OPTIONS: Record<PackFrame, Readonly<Record<string, OptionSpec>>>; // every frame starts as {}
export function parseFrameOptions(frame: PackFrame, raw: unknown): { ok: true; options: FrameOptions } | { ok: false; errors: string[] };
export function frameOptionCss(options: FrameOptions, specs: Readonly<Record<string, OptionSpec>>): Record<string, string>; // px only: { "fo-<name>": "<n>px" }
export function frameOptionAttrs(options: FrameOptions, specs: Readonly<Record<string, OptionSpec>>): Record<string, string>; // choice and bool: { "data-fo-<name>": value }
```

- [ ] **Step 1: Failing tests.** In `frameOptions.test.ts`: an unknown option name is an error `frameOptions.<k> is not an option of the <frame> frame`; a `px` value outside `min..max` is clamped, not refused; a non-number for `px` is an error; a `choice` value outside `values` is an error; missing options take `def`. In `themePack.test.ts`, using the existing `changed`, `pack` and `errors` helpers:
  - `pack(nightFile()).frame === "classic"` and `.options` equals `{}` when the file has no `frame`.
  - `errors(changed(f => { f.theme.frame = "nope"; }))` contains `theme.frame "nope" is not a frame this Mini has`.
  - `frame` and `frameOptions` are accepted top-level keys; `tokens.light.hair = "#00000022"` is accepted; `tokens.light.find = "#ffe24d"` without `on-find` is an error; `find` with `on-find` below 4.5:1 is an error.
  - `themePackCss` output contains `--hair:`, `--find:` and `--on-find:` when set and none of them when absent.
  - `applyThemePack(pack)` on a stub document sets `data-frame="<frame>"` on the root; `applyThemePack(null)` removes `data-frame` and every `data-fo-*` attribute it set.
  - `packFile(pack)` round-trips `frame` and `frameOptions`.
- [ ] **Step 2:** `pnpm --filter @mini/shell test -- themePack frameOptions`. Expected: the new cases fail.
- [ ] **Step 3: Implement.** Add `frame`, `frameOptions` to the accepted top-level keys (L161) and `hair`, `find`, `on-find` to the optional tokens (L111 list). `hair` accepts 6 or 8 digit hex. `themePackCss` writes option px values as `--fo-*` in the `:root[data-theme-pack]` radius rule. `applyThemePack` writes `data-frame` and `data-fo-*`, and keeps the list of attributes it wrote so removal is exact.
- [ ] **Step 4:** Run the tests again, then typecheck and lint. Expected: all pass, lint counts unchanged.
- [ ] **Step 5:** Commit.

### Task 2: shared selectors for frames

**Files:**
- Create: `ui/shell/src/frame/frames/model.ts`
- Test: `ui/shell/src/frame/frames/model.test.ts`

**Interfaces (produces):**
```ts
export interface ChromeApp { app: InstalledApp; open: boolean; current: boolean; working: boolean; badge: number }
export interface ChromeList { kind: SbEntry["kind"]; title: string; entries: readonly SbEntry[] }
export function chromeApps(apps: readonly InstalledApp[], layout: ShellLayout, focused: ViewItem | null, islands: IslandMap, badges: Readonly<Record<string, number>>): ChromeApp[];
export function chromeLists(entries: readonly SbEntry[], focusedAppId: string | null): ChromeList[];
export const frameApps: ReadonlySignal<ChromeApp[]>;   // chromeApps over the store signals
export const frameLists: ReadonlySignal<ChromeList[]>; // chromeLists over state/sidebar `entries`
export const frameUserName: ReadonlySignal<string>;    // the expression at Sidebar.tsx:250
```
`chromeLists` orders tabs, then chats, then the focused app's remaining kinds, and drops empty lists. Titles: `tab` "Tabs", `chat` "Chats", `session` "Sessions", `task` "Tasks", `run` "Runs", `item` the focused app's name.

- [ ] **Step 1: Failing tests** over the pure functions: an app with a view in `layout.items` is `open`; the focused view's app is `current`; an app with an island entry is `working`; no views yields every app closed and none current; `chromeLists([], null)` is `[]`; entries of an unfocused app's `item` kind are left out; order is tabs, chats, rest.
- [ ] **Step 2:** Run, expect failures. **Step 3:** Implement. **Step 4:** Run, typecheck, lint. **Step 5:** Commit.

### Task 3: the registry and `Frame.tsx` delegation

**Files:**
- Create: `ui/shell/src/frame/frames/registry.ts`
- Modify: `ui/shell/src/frame/Frame.tsx` (the render at L311-339), `ui/shell/src/frame/Panes.tsx` (`Pane`, L220)
- Test: `ui/shell/src/frame/frames/registry.test.ts`

**Interfaces (produces):**
```ts
export interface PaneHeadProps { item: ViewItem; focusedPane: boolean; multi: boolean; pos?: "first" | "mid" | "last" }
export interface FrameDef {
  id: PackFrame;
  /** Everything outside the panes: switcher, lists, island, strip. Rendered where Sidebar and TopBand are today. */
  Chrome: ComponentType;
  /** Replaces PaneHeader inside each pane. Absent: the pane has no head. */
  PaneHead?: ComponentType<PaneHeadProps>;
  /** Where Browser's hosted toolbar goes: one per pane, one for the focused pane, or none. */
  field: "pane" | "focused" | "none";
}
export const FRAMES: Partial<Record<PackFrame, FrameDef>>; // classic is absent: it is Frame.tsx's own path
export function frameDef(frame: PackFrame): FrameDef | null; // null for classic and for a frame not yet registered
```

- [ ] **Step 1: Failing test:** `frameDef("classic")` is `null`; `frameDef` of an unregistered frame is `null`; every key of `FRAMES` equals its def's `id`.
- [ ] **Step 2: Implement the registry** (empty `FRAMES`).
- [ ] **Step 3: Delegate in `Frame.tsx`.** `const def = frameDef(packFrame.value)`. When `def` is null the JSX is unchanged. When set: do not render `Sidebar`, `.sb-edge`, `TopBand` or the sheet `Sidebar`; render `<def.Chrome />` in their place; treat `mode` as `"hidden"` for the class string; do not set `--sbw` inline (the frame's CSS owns the stage inset). `main`, `Panes`, `FrameLayer`, overlays stay. In `Panes.tsx`, `Pane` renders `<def.PaneHead …/>` in place of `PaneHeader` when a def is set.
- [ ] **Step 4:** Typecheck, unit tests, lint, and `pnpm --filter @mini/shell test:browser` (the existing layout browser test must still pass: `classic` is untouched).
- [ ] **Step 5:** Commit.

### Task 4: hosting Browser's toolbar per pane

**Files:**
- Modify: `ui/shell/src/state/toolbar.ts` (`bandView` L43-55, `settle` inside `wireToolbar`)
- Create: `ui/shell/src/frame/frames/FrameField.tsx`, `ui/shell/src/frame/frames/Seam.tsx`
- Test: `ui/shell/src/state/toolbar.test.ts` (create beside the file if absent)

**Interfaces (produces):**
```ts
// toolbar.ts
/** The panes whose toolbar the shell is drawing. classic: bandView's one pane. frame.field "pane": every pane with a state. "focused": the focused pane, else the last owner. "none": empty. */
export const hostedBands: ReadonlySignal<ReadonlyMap<string, BandView>>;
// bandView: the packFieldPlace test is replaced by `frameDef(packFrame.value) !== null` -> null.
// settle(id): `on` becomes hostedBands.value.has(id).

// FrameField.tsx
/** Draws BandLeft and BandRight for one pane inside its own box; measures room from that box with a ResizeObserver. Renders `fallback` when the pane has no hosted band. */
export function FrameField(props: { item: ViewItem; fallback?: ComponentChildren; class?: string }): JSX.Element;

// Seam.tsx
/** role="separator", aria-orientation, aria-valuenow (0-100 from the two panes' weights), arrow keys move by 4, pointer drag at every width. */
export function Seam(props: { before: ViewItem; after: ViewItem; vertical?: boolean }): JSX.Element;
```
`chromeTier` returning `"off"` at narrow width no longer removes the band for frames: with a frame set, tier `off` is treated as the smallest non-off tier.

- [ ] **Step 1: Failing tests** on a pure helper extracted from `hostedBands` (`hostedIds(field, cols, focusedId, previous): string[]`): `"pane"` with two panes, one with state, returns that one; `"pane"` with three panes all with state returns three; `"focused"` returns the focused pane when it has state, else `previous`, else the first with state; `"none"` returns `[]`; classic behaviour equals today's `bandOwner`.
- [ ] **Step 2:** Run, expect failures. **Step 3:** Implement. Read `useBandRooms` and `useBandFit` in `frame/BrowserBand.tsx` first; `FrameField` supplies `room` as `{ left: floor(width * 0.6), right: floor(width * 0.4) }` of its own box and passes `hidden={false}`.
- [ ] **Step 4:** Unit tests, typecheck, lint, `test:browser`.
- [ ] **Step 5:** Commit.

### Task 5: tell the apps which frame is on

**Files:**
- Modify: `sdk/types/index.ts` (L448), `sdk/js/src/mini.ts` (L238), `ui/shell/src/state/appLooks.ts` (L138, L155), `ui/shell/src/state/store.ts` (remove the stale comment at L1585)
- Test: `ui/shell/src/state/appLooks.test.ts`

**Interfaces (produces):** the `pack` message type becomes `{ mini: 1; type: "pack"; tokens: Record<string, string> | null; layout?: { field?: PackField } | null; frame?: string | null }`. The SDK writes `data-pack-frame` on the app's root, and removes it when `frame` is null or `"classic"`.

- [ ] **Step 1: Failing test:** the look message for a pack with `frame: "lamp"` carries `frame: "lamp"`; for no pack it carries `frame: null`.
- [ ] **Step 2-4:** Implement; `pnpm -r typecheck`; `pnpm -r test`; lint.
- [ ] **Step 5:** Commit.

No app CSS changes here: Agent's composer already sits at the bottom, as every mock draws it, and Browser's own bar steps aside whenever its toolbar is hosted. An app rule keyed on `data-pack-frame` is added only in a frame task whose browser test shows a mismatch.

### Task 6: the frames lab and the browser test harness

**Files:**
- Create: `ui/shell/lab/frames/index.html`, `ui/shell/lab/frames/main.tsx`, `ui/shell/src/frame/frames/frames.browser.mjs`
- Modify: `ui/shell/package.json` (`test:browser` runs both files)

**Interfaces (produces):**
- `/lab/frames/index.html?pack=<id>&dark=1&panes=<1|2|3>&working=1`: renders the real `<Frame />` following `lab/band/main.tsx`. Fixture: six apps (Browser, Agent, Notes, Files, Terminal, Editor), four tab entries, three chat entries, three `item` entries for the focused app, one fake Browser frame publishing a `ToolbarState` through `__lab.fake`. Sets `themePackPref` to `pack` and exposes `window.__lab`.
- `frames.browser.mjs`: `const CASES = { <frameId>: (page, width) => Promise<void> }`. For every registered frame's built-in pack it loads the lab at 1280x800 and 390x800, light and dark, runs the frame's case, and, when `FRAME_SHOTS` is set, writes `$FRAME_SHOTS/<pack>-<width>-<mode>.png` and a screenshot of the mock (`file://…/ui/mock/designs/<pack>.html`) as `<pack>-<width>-<mode>.mock.png`. Shared checks for every frame: no horizontal page scroll; every `[data-do], button, a` inside the chrome is at least 24px, and at least 44px under an emulated coarse pointer; with zero open views the chrome renders and has no empty heading; after `page.setViewportSize` from 1280 to 390 nothing in the chrome is `inert` and `document.activeElement` is inside the document body.

- [ ] **Step 1:** Write the lab and the harness with an empty `CASES`.
- [ ] **Step 2:** `pnpm --filter @mini/shell test:browser`. Expected: both browser files pass (the new one has no frames to visit and exits 0 with "0 frames").
- [ ] **Step 3:** Commit.

---

## Phases 1-9: one frame per phase

### Task 7 (template): build frame `<name>` for pack `<pack>`

Each frame below is one run of this template. A frame may take two commits (component, then CSS and pack) to stay within five files each.

**Files:**
- Create: `ui/shell/src/frame/frames/<name>/<Name>Frame.tsx`, `ui/shell/src/frame/frames/<name>/<name>.css`
- Modify: `ui/shell/src/frame/frames/registry.ts`, `ui/shell/src/state/frameOptions.ts`, `ui/shell/src/themes/<pack>/theme.json`, `ui/shell/src/frame/frames/frames.browser.mjs`, `ui/shell/src/main.tsx` (import the CSS after `sidebar.css`)
- Test: the frame's entry in `CASES`; `themePack.test.ts` gains "`<pack>` selects the `<name>` frame and still parses"

**Consumes:** `frameApps`, `frameLists`, `frameUserName` (Task 2); `FrameDef`, `PaneHeadProps` (Task 3); `FrameField`, `Seam` (Task 4); `focusView`, `openView`, `closeView`, `setMode`, `sidebarCommand`, `runCommand("openPalette")`, `islands` from the store.

- [ ] **Step 1: Read the mock in full** (`.html`, `.css`, `.js`, in chunks) and the part of `core.css` it builds on. Every size, colour, radius, shadow, easing and duration in the frame comes from there.
- [ ] **Step 2: Write the frame's case** in `CASES` with the geometry listed for the frame below, at 1280 and 390. Run `test:browser`: expected to fail (frame not registered).
- [ ] **Step 3: Component.** `Chrome` and, where the frame has one, `PaneHead`. Open parts (drawer, shelf, fan, popover) follow one contract: a button with `aria-expanded`; the part is `inert` while closed; Escape closes and returns focus to the button; a pointerdown outside closes; a resize across the narrow breakpoint closes.
- [ ] **Step 4: CSS** under `:root[data-frame="<name>"]`, including the stage inset, the `forced-colors` block and the reduced-motion block. Drawn pieces (masks, SVG, gradients) live here or inline in the component.
- [ ] **Step 5: Pack.** Set `frame`, the mock's missing colours (`field` and `wash` from the mock's fill, `hair` from its line, `find`/`on-find`, and `x-*` for the rest), and remove `layout.switcher`, `layout.lists`, `layout.field` and `style` rules the frame now owns. Add the frame's options to `FRAME_OPTIONS`.
- [ ] **Step 6:** `test:browser` passes; unit tests, typecheck, lint pass. Run once with `FRAME_SHOTS=/tmp/frame-shots` and compare each pair of screenshots by eye; fix differences that are not listed departures.
- [ ] **Step 7:** Commit.

### Phase 1: `lamp` (pack `night`), `field: "pane"`

- Chrome: 44px rail (apps, then Bookmarks left out, palette button and avatar at the bottom) and a 42px strip listing the focused app's tabs or chats with a 2px lamp under the current title. The lamp's `--lx`/`--lw` are measured from the current title relative to the strip's scroll box (the mock measures against the wrong parent; do not copy that).
- PaneHead: a 28px tag, shown only when split; the field is an underline (1px line, 2px lamp on focus) below it for Browser.
- Options: `glow` bool (def true). Own colours: `x-lamp`, `x-lamp-hot`, `x-dim`.
- Geometry to assert: rail width 44 at both widths; strip height 42 (52 coarse); lamp height 2 and its left edge within 1px of the current title's left edge after switching tabs; rail buttons 32 (40 coarse).

### Phase 2: `ruler` (pack `spine`), `field: "pane"`

- Chrome: a 56px ruler on the left edge that widens to 300px over the page on hover (guarded by `(hover: hover)`) or focus-visible. Rows: lists, then Apps, then a 44px foot. Each row's mark grows by the lens rule `m = max(0, 1 - (|centre - y| / 64)^2)`, written to `--m` in one `requestAnimationFrame` pass. Labels are `visibility: hidden` while closed.
- PaneHead: a 56px row, title or nav, underline field capped at 420px (620px for Browser), tools.
- Options: `width` px 48-72 def 56; `open` px 240-360 def 300. Own colour: `x-pale`.
- Geometry: ruler 56 wide closed, 300 on hover, stage left edge stays at 56 in both states; rows 28 (44 coarse).

### Phase 3: `leaf` (pack `pencil`), `field: "pane"`

- Chrome: a 236px ruled leaf with a 1.5px margin line at its right edge; sections from `frameLists` plus Apps as a list with a tick on open apps; the four SVG masks (`wave`, `scrawl`, `tick`, `circle`) as CSS custom properties poured with the accent. The working scrawl gets an explicit box (36x8) on every working row. At 720px and below: a 44px strip with a drawer of `min(300px, 100% - 44px)`.
- PaneHead: 48px head with crumb and title, then a ruled field 44px tall.
- Options: `width` px 200-280 def 236. Forced colours: marks fall back to a solid `Highlight` underline.
- Geometry: leaf 236 at 1280; 44 strip and closed drawer at 390; margin line x equals leaf width - 1.

### Phase 4: `wall` (pack `shapes`), `field: "pane"`

- Chrome: a 272px wall in `x-ultra` with a 6-column grid of 44px app cells drawn as the six shapes (circle, clover, squircle, arch, pill, diamond; apps beyond six cycle), 40px pill rows, a footer. The stage is paper: 10px inset top, right and bottom, 28px radius. At 860px and below the wall is a 64px rail.
- PaneHead: 64px row; 44px pill field capped at 480px (560px Browser).
- Options: `width` px 240-300 def 272. Own colours: `x-ultra`, `x-coral`, `x-butter`, `x-navy`.
- Geometry: wall 272 at 1280 and 64 at 390; paper radius 28; paper inset 10 on three sides and 0 on the left.

### Phase 5: `poster` (pack `poster`), `field: "pane"`

- Chrome: a field column `clamp(240px, 21vw, 340px)` wide with the app's two-digit number, its name at `21cqi`, the lists, and a 2-column dock of six 64px blocks at the bottom. Per-app colour pairs come from `x-c-<n>`/`x-k-<n>` for n 1-6 (12 own colours); apps beyond six reuse them in order. At 720px and below: a 56px band with a "Lists" dropdown and a six-across dock of 40px blocks.
- PaneHead: a 72px band with an 8px bottom rule, tag, three nav buttons, a 40px field with a 4px underline.
- Palette and menus get radius 0 under this frame. Fix the pack's dark `raised` to `#0a0a0a`.
- Geometry: column 268.8 at 1280 (within 1px); band 72 at 1280 and 56 at 390; every corner radius in the chrome is 0.

### Phase 6: `island` (pack `pearl`), `field: "focused"`

- Chrome: no sidebar and no top bar. One glass island centred at the bottom (`min(100% - 24px, 760px)`, 16px from the bottom, 28px radius): pearl button, nav, the hosted field as a 44px well, tools; above the bar, a shelf of pill rows from `frameLists` and Apps that opens upward with `grid-template-rows: 0fr -> 1fr`. Gradient page background. The pearl and the rim turn while any app is working; under reduced motion the rim is shown still.
- PaneHead: a glass tag pill centred 12px from the top, hidden for a single Browser pane.
- At 600px and below the bar is two rows (field on top).
- Options: `glass` bool def true (false draws the island in `raised`). Glass, glass edge, the page gradient, the bead and pearl gradients are the frame's, built with `color-mix` from the pack's tokens.
- Geometry: island bottom 16 and height 56 at 1280; about 100 high and 12 from the bottom at 390; shelf closed height 0 and `inert`.

### Phase 7: `dial` (pack `dial`), `field: "pane"`

- Chrome: a hub 46px across, centred 50px from the left and bottom edges, showing the current app's icon inside a 68px tick ring (one tick per tab and chat, capped at 36 with the rest dropped evenly, not cut off). A press opens the fan: apps on an arc of radius 148px from 3 to 87 degrees, actions (palette, profile) on an arc of radius 212px from 8 to 82 degrees, a lists card 300px wide beside it, and a scrim. Arrow keys move along and between arcs. At 560px and below: 32px items, radii 128 and 184, the card above the fan.
- PaneHead: a slim wrapping line (about 48px) with a 34px well capped at 680px.
- The gauge needle is drawn outside the mask so it shows.
- Options: `corner` choice `["bottom-left", "bottom-right"]` def `"bottom-left"`.
- Geometry: hub centre at (50, height - 50); with the fan open, each app item's centre is 148px (within 1px) from the hub centre.

### Phase 8: `sheet` (new pack `matte`), `field: "focused"`

- New files: `ui/shell/src/themes/matte/theme.json`, and `matte` appended to `BUILTIN_PACKS`.
- Tokens from `ui/mock/matte/matte.css:6-37`: ground from `--sheet`, `desk` and `side` from `--under`, raised, `field` from `--well`, ink, muted from `--ink-2`, faint from `--ink-3` darkened or lightened until it is at least 4.5:1 on `raised`, accent from `--lit` adjusted until white on it is at least 4.5:1. Own colours: `x-tray`, `x-dash`, `x-hover`, `x-grip`.
- Chrome: an under-layer of a 60px strip (pin key, 44px app keys with a lit squircle that slides to the current app, search, avatar) and a 268px list; the stage is a sheet 8px from top, right and bottom with a 26px radius that slides aside when the strip is hovered and moves over by 268px when pinned. A 64px bar centred 18px from the bottom (`min(780px, 100% - 132px)`) with a tray, keys and the hosted field; the tray drags the bar to the top. Grain overlay and dashed seams.
- At 760px and below pinning is disabled (the mock would leave a 54px sheet); the list only peeks.
- Options: `dock` choice `["bottom", "top"]` def `"bottom"`; `grain` bool def true.
- Geometry: strip 60; sheet left 60 unpinned and 328 pinned at 1280; bar height 64 and 18 from the bottom.

### Phase 9: `tint` (new pack `tint`), `field: "pane"`

- New files: `ui/shell/src/themes/tint/theme.json`, and `tint` appended to `BUILTIN_PACKS`.
- Tokens from `ui/mock/mock.css:22-30, 63-82` (lilac): ground `#ffffff`/`#1b1a21`, raised `#ffffff`/`#292831`, ink `#1a1922`/`#ededf2`, muted `#6b6979`/`#9a98a7` darkened in light until 4.5:1 on `desk`, faint adjusted until 3:1 on every surface, accent `#5b4bdb`/`#a99dff`, on-accent `#ffffff`/`#15122e`, `field`/`wash` `#f4f3f8`/`#24232b`. Own colours: `x-tint-a`, `x-tint-b`, `x-tint-c` per preset are the frame's, not the pack's (see options); the pack carries `x-ink-bg`, `x-ink-fg`, `x-agent`.
- Chrome: the window background is grain over three radial gradients over `desk`; a 256px sidebar of plain rows on the tint (workspace row, search pill, lists, 34px pinned-app tiles, footer). No window-wide top bar.
- PaneHead: a 44px strip per pane (app button, nav, a centred field `clamp(200px, 40cqi, 460px)` growing to `clamp(240px, 52cqi, 600px)` on focus, tools) above a card with a 14px radius; an 8px gap between cards is the seam.
- Palette, toast and tooltips are near-black "ink" surfaces in both modes.
- The mock has no narrow layout. At 720px and below the sidebar becomes the mock's own "hidden" card (inset 6px, 18px radius) opened from a button in the first strip.
- Options: `preset` choice of the five `data-tint` names in `mock.css:58-61, 83-86`, def the lilac one; the preset selects the three tint colours in the frame's CSS.
- Geometry: sidebar 256 at 1280 and absent at 390; strip 44; card radius 14.

---

## Phase 10: the gallery

### Task 17: preview scoping

**Files:** Modify `ui/shell/src/state/themePack.ts`; test `themePack.test.ts`.

**Interfaces (produces):** `export function packPreviewCss(pack: ThemePack): string` writes the same custom properties as `themePackCss` under `[data-pack-preview="<id>"]`, with dark as `:root.dark [data-pack-preview="<id>"]`, plus the frame option variables. It never emits a `:root[data-theme-pack]` rule.

- [ ] Failing test (selectors as above; no rule matches `:root[data-theme-pack`), implement, run, commit.

### Task 18: frame previews

**Files:** Create `ui/shell/src/pages/themes/FramePreview.tsx`, `ui/shell/src/pages/themes/fixture.ts`; modify the frames' CSS scope only if a selector needs `[data-frame]` on a non-root element (then scope becomes `:is(:root, [data-pack-preview])[data-frame="<name>"]`, changed in one commit across frames).

**Interfaces (produces):** `export function FramePreview(props: { pack: ThemePack; width: number }): JSX.Element` renders the pack's frame `Chrome` and one `PaneHead` over fixture data in a 1280x800 box scaled by `width / 1280` (the `PreviewCard` pattern in `pages/widgets/Gallery.tsx:35-48`), `inert` and `aria-hidden`. Frames take their data through the Task 2 pure functions, so the preview passes fixture values instead of the store signals; where a frame reads a signal directly, give it an optional `data` prop in this task.

- [ ] Browser check added to `frames.browser.mjs`: each preview's box is `width` wide and `width * 0.625` high and contains the frame's chrome root. Implement, run, commit.

### Task 19: the Theme gallery page

**Files:** Create `ui/shell/src/pages/themes/index.tsx`, `ui/shell/src/pages/themes/themes.css`; modify `ui/shell/src/pages/index.ts` (register `themes: { title: "Theme gallery", icon: "layers", … }` like `widgets` at L43), `ui/shell/src/pages/settings/ThemePacks.tsx`.

- Behaviour, following `ui/mock/themes/themes.js`: a tab per pack ("Mini" first, then built-ins, installed, yours); the chosen tab's preview in the middle with its neighbours either side; Left, Right, Home and End move between tabs; "Use" calls `choosePack(id, live)`; Escape leaves the page. Add a theme file, Save as a file and Remove move here from `ThemePacks.tsx`, with the same error list (`role="alert"`).
- `ThemePackSetting` keeps the `Select` and gains an "Open the gallery" button calling `openCore("themes")`.
- [ ] Browser test `ui/shell/src/pages/themes/themes.browser.mjs`: Right arrow moves `aria-selected` to the next tab; "Use" sets `data-theme-pack` and `data-frame` on `<html>`; choosing "Mini" removes both. Add it to `test:browser`. Implement, run, commit.

## Phase 11: clean up

### Task 20: remove the old variants

**Files:** Modify `ui/shell/src/sidebar.css` (the `data-pack-switcher` and `data-pack-lists` rules at L417-476), `ui/shell/src/state/themePack.ts` (stop writing those two attributes; `layout.switcher`, `layout.lists`, `layout.field` still parse and are ignored), `ui/shell/src/state/toolbar.ts` (drop the last `packFieldPlace` use), `ui/mock/THEME-FORMAT.md` ("What is built" rewritten for frames), `apps/browser/src/ui/styles.css` (L316-325, the `data-pack-field` rules, now unreachable).

- [ ] Search separately for `data-pack-switcher`, `data-pack-lists`, `data-pack-field`, `packFieldPlace`, `PACK_SWITCHERS`, `PACK_LISTS` in code, CSS, tests, string literals and the SDK before deleting; keep `data-pack-working` and `data-pack-narrow` for `classic`.
- [ ] If the removal lowers a lint count, run `node tools/lint-ratchet.mjs --update` and commit the baseline with it.
- [ ] `pnpm -r typecheck`, `pnpm -r test`, `pnpm lint`, `pnpm test:browser`. Commit.
