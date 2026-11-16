# Night Shift unification, seamless panes and saved layouts

Status: implemented on `main` across `ui/kit/src`, `ui/shell/src/{state,frame}`, `apps/agent/src/ui`, and all 21 apps under `apps/*/src`.
Shipped implementation map:
- **Tokens & host detection**: `ui/kit/src/tokens.css`, `ui/kit/src/fonts/`, `ui/kit/src/platform.ts` (`inShell()`).
- **Zero-redundancy & seamless 60/120fps panes**: `ui/shell/src/state/layout.ts` (`PANE_GAP = 1`), `ui/shell/src/state/store.ts` (`soloPane`, `BAND_TITLE_HIDDEN_AT`, `replaceLayout`), `ui/shell/src/frame/layer/geometry.ts` (`frameRadius`), `ui/shell/src/frame/layer/FrameLayer.tsx` (`syncFrameLayerNow`), `ui/shell/src/frame/Panes.tsx`, `ui/shell/src/frame/TopBand.tsx`, `ui/shell/src/frame/ViewActions.tsx`.
- **Arrangements, saved layouts & pins**: `ui/shell/src/state/savedLayouts.ts` (`ARRANGEMENT_PRESETS`, `SavedLayout`, `SAVED_LAYOUTS_KEY = "mini.savedLayouts.v1"`), `ui/shell/src/frame/LayoutPicker.tsx`, `ui/shell/src/frame/sidebar/PinnedLayouts.tsx`, `ui/shell/src/frame/commands.ts`.
- **Thread backdrop clarity**: `apps/agent/src/ui/DitherBackdrop.tsx` (`threadAlpha` spatial envelope + preserved palette luminance) and `apps/agent/src/ui/agent.css` (`.ag-art-thread` smoked-glass reading cushions + opaque accessibility fallbacks).

This specification covers four pillars:

1. **Night Shift across every app**: one token set, one type pair, and a rule that a view is never named twice on screen.
2. **Thread backdrop clarity**: the Agent's dithered forest was close to invisible behind an open thread; root cause and shipped spatial-alpha + reading-cushion fix.
3. **Seamless panes**: the dark trench between split apps becomes a 1 px hairline, and resizing stays locked in step with the pointer in a single animation frame.
4. **Arrangements and saved layouts**: eight built-in arrangements, user-saved layouts in two kinds (`"structure"` and `"bundle"` / with apps), a picker in the top band, pins in the sidebar (full and rail) and palette commands.

## 0. What the code does today

Audited on the `main` working tree, which has uncommitted work from other agents. Line numbers are from that tree.

| Area | Where | What exists |
|---|---|---|
| Fonts | `ui/kit/src/tokens.css:11-20`, `ui/kit/src/fonts/` | Two self-hosted variable fonts, Latin subsets, SIL OFL 1.1: `GoogleSans-Variable-Latin.woff2` (400 to 700) and `GoogleSansCode-Variable-Latin.woff2` (400 to 600), `font-display: swap`. |
| Type tokens | `tokens.css:107-110` | `--sans: "Google Sans", "Product Sans", -apple-system, …`; `--mono: "Google Sans Code", ui-monospace, …`. `--font` and `--font-display` alias `--sans`. |
| Surfaces | `tokens.css:24,27,69,72` | Light and dark values for `--desk`, `--side`, `--ground`, `--raised`, `--line` (table in § 1.2). |
| Glass and accents | `tokens.css:58-60,95-96` | `--ns-glass`, `--ns-glass-pill`, `--ns-glass-border`, `--ns-glass-filter`, `--ns-coral`, `--ns-emerald`. |
| Opaque fallbacks | `tokens.css:460-472` | `--ns-glass` becomes `var(--sheet)`, `--ns-glass-pill` becomes `var(--raised)` and the filter becomes `none` under `data-transparency="reduced"`, `prefers-reduced-transparency`, `prefers-contrast: more`, `forced-colors`, and where `backdrop-filter` is unsupported. |
| Host detection | `ui/kit/src/platform.ts:105-119` | `inShell()` is `window.parent !== window`; `applyPlatform()` sets `html[data-in-shell="true"]`. |
| Title bridge | `ui/shell/src/state/bridgeMsg.ts:10,119`, `frame/AppFrame.tsx:169`, `frame/TopBand.tsx:128` | `{ type: "setTitle", title, subtitle? }` is stored in `titles`; the band shows `title` with `subtitle` under it. |
| Thread backdrop | `apps/agent/src/ui/DitherBackdrop.tsx`, `agent.css:382-386`, `Chat.tsx:401` | 8×8 Bayer dither on two 13-step ramps (`MOSS`, `OLIVE`), `DITHER_CELL = 2`. `variant="thread"` multiplies luminance by 0.62 and applies a radial alpha. |
| Pane grid | `ui/shell/src/state/layout.ts:30-33`, `frame/Panes.tsx:293-294` | `MIN_PANE = 280`, `MIN_DOCK = 120`, `DEFAULT_DOCK = 220`, `PANE_GAP = 8`. Columns are `minmax(280px, {w}fr)` joined by `8px` tracks. |
| Pane corners | `ui/shell/src/styles.css:342,352-355` | `--stage-r: 16px`, `--pane-r: 14px`, `--pane-seam-r: 6px`; `.pane[data-pos="first" \| "mid" \| "last"]` tighten the facing corners. |
| Frame layer | `frame/layer/FrameLayer.tsx:70-77,131-193`, `frame/layer/geometry.ts:14` | Iframes live in one layer and follow their slot by `transform` and size. `placeIn` rounds edges. `radiusOf` caches one radius per pane element. Placement runs in `requestAnimationFrame`, looping while `.shell.is-resizing`. |
| Presets | `layout.ts:414-434`, `store.ts:470` | `Preset = "equal" \| "main-side" \| "side-main" \| "focus"`, applied by `applyPreset` and `presetLayout`. |
| Detents | `layout.ts:309-313` | `DETENTS = [0.25, 1/3, 0.5, 2/3, 0.75]`, catch 10 px, release 18 px. |
| Motion | `tokens.css:183` | `--e-glide: cubic-bezier(.45,0,.15,1)`; `--dur-layout` is 280 ms. |
| Palette | `frame/commands.ts:46-55` | `openApps`, `voice`, `stageStrip`, `stageFull`, `toggleSkin`, `openWindows`, `closeWindow`, `detachPane`, `layoutLab`. No layout or arrangement commands. |
| Sidebar keys | `state/sidebar.ts:20-21`, `state/launcher.ts:17` | `mini.sidebar.layout`, `mini.sidebar.layoutDefault`, `mini.sidebar.pinnedApps`. |

### Findings that change the brief

- **The names in the brief are targets, not code.** `soloPane`, `BAND_TITLE_HIDDEN_AT` and `frameRadius` are imported by `frame/zeroRedundancy.ui.test.ts` but no non-test file under `ui/shell/src` defines them. `syncFrameLayerNow`, `SavedLayout` and `LayoutPicker` appear nowhere. `PANE_GAP` is still 8. This document specifies them; the test file is the acceptance contract for § 1.4.
- **"Layout" already means something in the sidebar.** `mini.sidebar.layout` selects one of the five sidebar layouts (`frame/sidebar/layouts.ui.test.ts`). Saved pane layouts must not reuse that word in keys or types without a qualifier. This plan uses `mini.layouts.saved` and the type `SavedLayout`, and the UI says "Layouts" only for pane layouts; the sidebar's own choice stays "Sidebar style" in settings.
- **`inShell` is defined three times**: `ui/kit/src/platform.ts`, `apps/agent/src/ui/common.tsx:21` and `apps/agent/src/ui/askBridge.ts:30`. The Agent is the only app that calls any of them.
- **Only the Agent reads Night Shift tokens.** `var(--ns-…)` occurs 7 times in `apps/agent/src` and zero times in the other 20 apps.
- **`placeIn` already rounds edges.** The subpixel problem is narrower than "bounds are not snapped"; see § 4.1.

### Not verified

- Nothing was run or measured. The contrast figures in § 3 are computed by hand from token values and must be pinned by tests before they are quoted as fact.
- Whether WebKit (wry) interpolates `grid-template-columns` between `fr` lists was not tested. § 4.4 avoids depending on it.
- `apps/focus` has `setTitle` identifiers but no `mini.ui.setTitle(` call was found by grep; it may go through a wrapper.

## 1. Night Shift visual system and cross-app unification

### 1.1 Rules

1. Every app imports `@mini/kit` tokens and sets no `font-family` except through `--sans` or `--mono`. Three exceptions are content, not chrome, and stay: the browser's reader mode faces, the reader's maths face, and the terminal's user-chosen font.
2. Chrome colours come from the surface tokens. An app does not paint a surface darker than `--desk` or invent a sixth surface.
3. Glass is `background: var(--ns-glass); backdrop-filter: var(--ns-glass-filter); border: 1px solid var(--ns-glass-border)`, all three together. An app never hard-codes a blur, so the opaque fallbacks in `tokens.css:460-472` reach it without app code.
4. `--ns-coral` means the agent or something the agent is doing. `--ns-emerald` means live or done. Neither is decoration, and neither carries meaning without a glyph or a word beside it.
5. A view is named once on screen (§ 1.4).

### 1.2 Token architecture

| Token | Daylight | Night Shift | Role |
|---|---|---|---|
| `--desk` | `#e9e9ea` | `#050505` | The stage behind everything; shows only at window edges. |
| `--side` | `#f2f2f3` | `#111112` | Shell plane: sidebar and top band. |
| `--ground` | `#ffffff` | `#0c0c0e` | A pane's own background; where content is read. |
| `--raised` | `#ffffff` | `#18181b` | Cards and controls one step above ground. |
| `--line` | `rgba(0,0,0,.075)` | `rgba(255,255,255,.07)` | 1 px separators, including the pane seam (§ 4.2). |
| `--ns-glass` | `rgba(250,250,252,.82)` | `rgba(14,15,13,.78)` | Smoked-glass cards. |
| `--ns-glass-pill` | `rgba(255,255,255,.76)` | `rgba(12,14,11,.72)` | Chips and pills on artwork. |
| `--ns-glass-border` | `rgba(0,0,0,.09)` | `rgba(255,255,255,.09)` | Rim of any glass element. |
| `--ns-glass-filter` | `blur(28px) saturate(1.5)` | same | The only blur an app uses. |
| `--ns-coral` | `#e2531a` | `#ff7a45` | Agent accent. |
| `--ns-emerald` | `#12924a` | `#4ade80` | Live and done. |

Fallbacks, all already in the kit and inherited by any app that follows rule 3:

| Condition | `--ns-glass` | `--ns-glass-pill` | `--ns-glass-filter` | Extra |
|---|---|---|---|---|
| `html[data-transparency="reduced"]`, `prefers-reduced-transparency: reduce` | `var(--sheet)` | `var(--raised)` | `none` | |
| `prefers-contrast: more` | `var(--sheet)` | `var(--raised)` | `none` | Hairlines darken to .22 / .32 / .48 alpha (light) and `--muted` to `#3d3f48`; focus outline 3 px. |
| `forced-colors: active` | `var(--sheet)` | `var(--raised)` | `none` | Kit controls get `1px solid ButtonText`; selection uses `Highlight`. Accents must not be the only signal. |
| No `backdrop-filter` support | `var(--sheet)` | `var(--raised)` | unchanged, has no effect | |

One addition to the kit: `--ns-cushion`, the reading cushion used in § 3.3, defined beside `--ns-glass` and included in the same four fallback blocks (it becomes `var(--ground)`).

### 1.3 Audit of the 21 apps

Columns: files importing `@mini/kit`; what the app sends through `mini.ui.setTitle`; own `<h1>` that repeats the app name; font declarations outside the tokens.

| App | Kit files | Band title sent | Repeating `<h1>` | Off-token fonts | Action |
|---|---|---|---|---|---|
| `agent` | 15 | view title, `"Agent"` | `Tasks` page | none | Reference implementation. Delete the two local `inShell` copies and import the kit's. |
| `browser` | 11 | page title, group and tab count | none | reader mode faces (content) | None for chrome. |
| `browser-chromium` | 1 | none | 16 px inline | none | Send a title; drop the inline heading when hosted. |
| `builder` | 14 | `"Builder"`, draft name | `Builder` | none | Swap order (draft name first); hide `<h1>` when hosted. |
| `capital` | 1 | none found | `Capital` | none | Send section, `"Capital"`; hide `<h1>` when hosted. |
| `checkin` | 2 | `"Check-ins"` | `Check-ins` | none | Hide `<h1>` when hosted. |
| `dashboard` | 15 | `"Dashboard"` | `Dashboard` | `ui-monospace` ×2 | Hide `<h1>`; move both to `var(--mono)`. |
| `editor` | 4 | file name, `Editor · path` | none | none | Conforms. |
| `files` | 2 | `"Files"`, path | none | none | Swap order: folder name, `"Files"`. |
| `focus` | 1 | not found (verify) | `Focus` | none | Send a title; hide `<h1>` when hosted. |
| `island` | 3 | none | `Island` | none | Settings surface only; send `"Island"` and hide `<h1>`. |
| `notes` | 2 | `"Notes"`, note count | none | none | Send the open note's title, `Notes · n notes`. |
| `portal` | 31 | org name, `Portal · section` | none | none | Conforms. |
| `reader` | 3 | document title, page x of y | `Reader` (empty state) | maths face (content) | Hide the empty-state `<h1>` when hosted. |
| `recipes` | 8 | `"Recipes"`, counts | none | `ui-monospace` ×1 | Move to `var(--mono)`. |
| `sysmon` | 1 | `"System status"` or `"Diagnostics"` | `Diagnostics` | none | Hide `<h1>` when hosted. |
| `teamboard` | 14 | `"My tasks"` or `"Team board"`, context | none | none | Conforms. |
| `terminal` | 3 | `"Terminal"`, session title | none | user font (content) | Swap order: session title, `"Terminal"`. |
| `vault` | 1 | none | marketing line | `var(--font-sans, Inter, …)` | Use `var(--sans)`; send a title. |
| `voice` | 3 | `"Voice"`, status | none | none | Conforms (single-view app). |
| `voice-island` | 1 | `"Voice Island"` | `Voice Island` | none | Hide `<h1>` when hosted. |

Totals: 10 apps repeat their name in an `<h1>` the band already shows; 4 have off-token chrome fonts; 4 or 5 send no title; 20 use no `--ns-` token.

### 1.4 Zero-redundancy contract

A user who sees "Notes" in the sidebar row, "Notes" in the band and "Notes" in the pane header has been told one thing three times. The rule: **the most specific name of what is on screen appears once, in the highest chrome that has room for it.**

**App side.**

- `mini.ui.setTitle(title, appName)`: `title` is the thing being viewed (a note, a file, a chat, a board). The second argument is the app's name, optionally followed by ` · ` and context. A single-view app with nothing more specific sends its name as `title` and no second argument. The wire shape stays `{ title, subtitle? }`; this is a convention over the existing message, not a protocol change.
- `html[data-in-shell="true"]` is the only switch an app's CSS uses. Under it the app hides its name heading, its own window controls and any back-to-home affordance the shell provides. Controls that act on the content (search, filters, new item) stay.
- Standalone (not framed), the same markup shows the full header, so an app works alone with no second code path. JS that must branch calls the kit's `inShell()`, read once at mount.

**Shell side.**

- `soloPane`: a computed signal in `state/store.ts`, the single pane item when exactly one column is shown, no dock is open and `winW >= BAND_TITLE_HIDDEN_AT`; otherwise `null`. It counts columns shown, not columns open.
- When `soloPane` is set, the pane's `.phead` is not rendered and its title, subtitle and view actions are promoted into the top band. The pane lies flush on the stage with the stage's corners.
- When a second view is on screen, each pane gets its header back and the band shows the workspace only.
- Below `BAND_TITLE_HIDDEN_AT` the band has no room: the pane header stays and the band title is hidden by a media query at the same width the store uses.
- The product name "Mini" appears only while nothing is open.

| State | Top band | Pane header | App's own header |
|---|---|---|---|
| Hosted, one view | title, app name, view actions | not rendered | hidden |
| Hosted, two or more views | workspace name | title and actions per pane | hidden |
| Hosted, narrow window | workspace or nothing | title and actions | hidden |
| Hosted, nothing open | "Mini" | n/a | n/a |
| Standalone | n/a | n/a | shown in full |

Acceptance is `frame/zeroRedundancy.ui.test.ts` as written: its seven cases match the five rows above plus the CSS/store width agreement. A second test in each affected app asserts that the `<h1>` has `display: none` under `data-in-shell`.

## 2. Product frame for parts 3 and 4

### 2.1 Personas

| Persona | Works like | Pain today |
|---|---|---|
| **Asha, engineer** | Editor and terminal side by side all day, agent on demand. | Rebuilds the same split every morning; the gap between panes reads as two separate windows. |
| **Ravi, lead** | Moves between portal, team board and check-ins several times an hour. | Each context needs different apps open; switching means closing and reopening views. |
| **Meena, analyst** | Reader beside notes, long reading sessions. | Wants 67/33 exactly; drags to roughly right and the content judders while dragging. |
| **Keyboard and screen reader users** | Never touch a grip. | Presets exist only in the Layout Lab; no command names an arrangement. |

### 2.2 Jobs to be done

1. When I start a kind of work, I want the right apps in the right places in one action.
2. When I like the current shape but not the apps in it, I want to keep the shape and change the apps.
3. When I resize, I want the content to move with my hand and stop on sensible proportions.
4. When two apps sit side by side, I want them to read as one workspace.

## 3. Thread backdrop clarity (`apps/agent`)

### 3.1 Diagnosis

`paintDither(…, "thread")` does two things to the hero artwork, and `agent.css` a third.

**Luminance crush.** `level = lum * 0.62 * TOP`, with `TOP = 12`. The highest reachable ramp index is 7 (`#647341` moss, `#66881e` olive). The five brightest steps, which are the sunbeam and its cream haze, cannot be painted. Most of the scene has `lum` between 0.15 and 0.4, which lands on indices 1 to 3: `#0b1008`, `#131b0d`, `#1b2612`. Those sit within a few levels of `--ground` (`#0c0c0e`). A dither needs two neighbouring colours that differ; here neighbours are indistinguishable from each other and from the page.

**A hole where the picture is.** Alpha is `0.5 * smoothstep(0.55, 1.25, hypot((nx − 0.5) * 2, (ny − 0.5) * 1.2))`. Evaluated:

| Point | Distance term | Alpha |
|---|---|---|
| Centre ellipse, 55% of the width by 92% of the height (about 40% of the pane's area) | < 0.55 | 0 exactly |
| Top centre | 0.60 | 0.007 |
| Where the beam enters (`nx` ≈ 0.7, top edge) | 0.72 | about 0.08 |
| Left and right edge, mid height | 1.00 | about 0.35 |
| Corners | 1.17 | about 0.48 |

The envelope is brightest in the corners, where the scene is shaded on purpose, and almost nothing along the top, where the beam and the sky are. The subject of the picture gets 8% alpha; the vignette gets 48%.

**Theme opacity.** `.ag-dither.thread { opacity: .2 }` in daylight multiplies everything again: peak effective alpha about 0.10, of a dark image, on white.

Result: a slightly dirty tint at the left and right edges and nothing else. The comment in the source says this was the intent ("only a faint rim"), so this is a design correction, not a regression.

### 3.2 Fix: keep the ramp, move the envelope

1. **Do not scale luminance.** Replace `lum * 0.62` with a clamp that keeps contrast and trims only the top: `level = min(lum, 0.84) * TOP`. Index 10 (`#b7bc98`, `#bac684`) is the brightest painted; the two cream steps are left to the hero. Neighbouring dither colours stay as far apart as in the hero.
2. **Envelope follows the layout, not a radius.** Alpha is the larger of two terms:
   - *Canopy*: `0.90 * (1 − smoothstep(0.00, 0.36, ny))`. Full strength along the top edge, gone by 36% of the height. This is where the beam and sky are.
   - *Margin*: `0.85 * smoothstep(c, c + 0.16, |nx − 0.5| * 2)`, where `c` is the reading column's half-width as a fraction of the pane (passed in from the measured `.ag-scroll` content width; 1 when the column fills the pane, so the term vanishes on narrow panes).
   - A floor of `0.06` under the column so the reading area is never a flat rectangle cut into the art.
3. **`paintDither` gains one parameter**, `column: number`, and stays pure. `DitherBackdrop` reads the column width in the same `ResizeObserver` callback that already repaints after `RESIZE_SETTLE_MS`.
4. **Daylight.** Replace `opacity: .2` with `.5`. The artwork stays dark in both themes, as `agent.css` already assumes with `--on-art`.

### 3.3 Reading cushions

With the canopy at 0.9 alpha, prose can no longer sit directly on the backdrop in the top third. Each message block that can scroll under the canopy gets a cushion:

- `--ns-cushion`: `rgba(12,12,14,.86)` in Night Shift, `rgba(255,255,255,.88)` in daylight, with `backdrop-filter: var(--ns-glass-filter)` and a `1px` `--ns-glass-border` rim. Assistant prose, user bubbles, the step list and the composer use it; the thread header uses `--ns-glass-pill`.
- The cushion hugs the text block (12 px padding, 14 px radius) so the art shows between and beside messages.

Contrast budget, worst case and before blur (the blur only helps, by averaging the dither):

| Text | On | Backdrop behind | Estimated ratio | Requirement |
|---|---|---|---|---|
| `--ink` `#f4f4f6` | cushion, Night Shift | brightest painted step at 0.9 alpha | about 13:1 | 4.5:1 |
| `--muted` `#a0a0ab` | cushion, Night Shift | same | about 5.5:1 | 4.5:1 |
| `--ink` `#131418` | cushion, daylight | darkest step at 0.5 opacity | above 12:1 | 4.5:1 |

At `--ns-glass`'s own 0.78 alpha the `--muted` case computes to about 4.2:1, which is why the cushion is a separate, denser token. These numbers are estimates; `ui/kit/src/contrast.test.ts` gets a case that composites each ramp step at the envelope's maximum under the cushion and asserts 4.5:1 for `--ink` and `--muted` in both themes.

Fallbacks are unchanged in kind: `prefers-contrast: more` and `forced-colors` keep `.ag-dither { display: none }`; reduced transparency makes the cushion `var(--ground)` with no filter. No motion is added: the backdrop is still painted once per size.

Tests (`apps/agent/test`): the thread variant paints at least 9 distinct ramp indices on a 400×300 grid; alpha at top centre is at least 0.8; alpha at the centre is at most 0.08; mean alpha inside the column band below 40% height is at most 0.08.

## 4. Seamless panes and smooth resizing (`ui/shell`)

### 4.1 Root causes of the black artifact

1. **An 8 px trench.** `PANE_GAP = 8` leaves 8 px of the shell plane between panes. In Night Shift that is `--side` `#111112` (or `--desk` `#050505` at the edges) between two `--ground` panes: a black bar. In daylight the same gap is pale grey and reads as intended, which is why it went unnoticed.
2. **One cached radius for four corners.** `radiusOf` reads only `borderBottomLeftRadius`, writes `0 0 v v`, and caches the string per pane element in a `WeakMap` that is never invalidated. Since `.pane[data-pos]` gives a first or last pane different left and right radii (14 px against 6 px), the iframe host's bottom corners are wrong on one side for every edge pane. When `data-pos` changes (a pane is added, removed or swapped) the cache keeps the old value. Where the host is rounder than the pane, a wedge of the layer behind shows; where it is squarer, the iframe overhangs the pane's curve.
3. **Rounded hosts over fractional panes.** `placeIn` rounds the host's edges, but the pane it sits in is laid out by `fr` tracks and has fractional edges. The host and its pane can disagree by up to half a pixel on each side, so a sliver of `.pane` background or of the gap shows beside the iframe, and it flickers from frame to frame while resizing. The lifted-pane path (`untransformed`) rounds position but takes `offsetWidth` as-is.
4. **One frame of lag.** A pointer move updates the layout signal, the grid re-renders, and the frame layer reads the new slot boxes on its *next* animation frame. During a drag the pane chrome is one frame ahead of its iframe; the strip between them shows the pane background. At 60 Hz that is a 16 ms wide ghost on the trailing edge.

### 4.2 Hairline seam

| Constant | Today | Target | Notes |
|---|---|---|---|
| `PANE_GAP` | 8 | 1 | Still a real grid track, so `columnDetents` and the tick maths (`PANE_GAP / 2`) keep working. |
| Seam colour | shell plane | `var(--line)` over `var(--ground)` | Painted by `.panes`, so the track shows a hairline, not a trench. |
| Grip hit zone | the 8 px track | 11 px, centred on the seam, invisible | The grip is absolutely positioned across the track, 5 px over each neighbour. It sits at `z-index: 3`, above pane frames (`zFor("pane")` is 1), so it receives the pointer over the iframes. 44 px tall targets on `pointer: coarse` come from widening to `--hit-lg`. |
| Grip affordance | 4 px bar on hover | 3 px `--progress` bar on hover, focus and drag | Focus-visible shows it without hover. |
| Facing corners | `--pane-seam-r` 6 px | 0 | With a 1 px seam, rounded facing corners would open four notches. Outer corners keep `--pane-r`; a solo pane takes `--stage-r`. |
| Dock seam | 8 px row | 1 px row, same rules | |

**`frameRadius`** replaces `radiusOf`. Pure, in `frame/layer/geometry.ts`:

```ts
export type PanePos = "solo" | "first" | "mid" | "last";
/** The host's four corners (CSS order: tl tr br bl) for a pane at `pos`. The host covers the pane body only, so its
 *  top corners are square under a pane header and follow the pane where the header is gone. */
export function frameRadius(o: { pos: PanePos; head: boolean; dockBelow: boolean; r: number; stageR: number }): string
```

It is computed from `data-pos`, header presence and dock presence on every placement and compared as a string, so there is no element cache to go stale. `--pane-r` and `--stage-r` are read once per placement pass from `.shell`, not per pane.

**Pixel-snapped `placeIn`.** Two changes:

- The pane grid itself is snapped: `Panes.tsx` converts weights to whole-pixel column widths (largest-remainder rounding so they sum to the container) and writes `px` tracks while a drag or glide is live, `fr` tracks at rest only if they resolve to the same integers. Panes and hosts then share integer edges.
- `placeIn` snaps to device pixels, `Math.round(v * dpr) / dpr`, so a host edge lands on a physical pixel at 1.25×, 1.5× and 2× scale. The `untransformed` path uses the same helper for width and height.

### 4.3 Synchronous resize pipeline

One frame, one read, one write:

1. `pointermove` only records the latest pointer position. It does no layout work. Coalesced events are dropped; the newest wins.
2. A single `requestAnimationFrame` callback per frame:
   a. computes widths from the pointer through `resizePair` and `magnetizePoints`;
   b. writes `grid-template-columns` to `.panes` directly;
   c. calls **`syncFrameLayerNow()`**, exported from `FrameLayer.tsx`, which runs the layer's `place` in the same callback instead of scheduling another frame.
3. The layout signal is committed on `pointerup` (and on a detent catch, for the announcement), so Preact does not re-render the pane tree on every frame.

`syncFrameLayerNow` cancels any pending layer frame, so the layer never places twice in one frame. The existing `requestPlace(followMs)` loop stays for drags and settles. The step order means a forced layout happens once (the `getBoundingClientRect` reads in `place`, after the single style write), which is the minimum possible.

Budgets: shell work per frame under 2 ms on the reference laptop, leaving the rest of the 8.3 ms (120 Hz) or 16.7 ms (60 Hz) frame to the apps' own reflow. `requestAnimationFrame` follows the display, so the same code serves both rates. `.fl-host` keeps `contain: strict`. The Agent's backdrop already waits `RESIZE_SETTLE_MS` before repainting; other apps with expensive resize handlers should do the same, and the SDK docs say so.

### 4.4 Glide for presets and detents

Applying an arrangement, double-clicking a seam to reset, or a keyboard step moves widths without a pointer. These tween rather than jump:

- A small tween in `Panes.tsx` interpolates the pixel widths over `--dur-layout` (280 ms) with `--e-glide`, driving the same per-frame function as § 4.3, so iframes stay locked to their panes throughout. It does not rely on CSS interpolating grid tracks.
- A new pointer or key input cancels the tween at its current widths.
- `data-motion="reduced"` or `prefers-reduced-motion`: widths are set in one frame.
- A pane being added or removed keeps its existing enter and exit transition; only width changes glide.

## 5. Arrangements, saved layouts and pins (`ui/shell`)

### 5.1 Built-in arrangements

An arrangement is a shape: column count, column weights and whether there is a dock. It names no apps.

| Id | Name | Columns | Dock | Needs width | Maps to today |
|---|---|---|---|---|---|
| `full` | Full Stage | 1 | no | any | `setMode(l, 1)` (not `focus`, see below) |
| `half` | 50/50 | 1 : 1 | no | 562 | `equal` in mode 2 |
| `main-side` | 67/33 | 2 : 1 | no | 842 | `main-side` |
| `side-main` | 33/67 | 1 : 2 | no | 842 | `side-main` |
| `equal-3` | Equal 3 | 1 : 1 : 1 | no | 842 | `equal` in mode 3 |
| `center-3` | 25/50/25 | 1 : 2 : 1 | no | 1122 | new |
| `main-dock` | Main + Dock | 1 | under it | any, height 400 | new |
| `split-dock` | Split + Dock | 1 : 1 | `dockSpan: "all"` | 562, height 400 | new |

"Needs width" is the stage width at which every column clears `MIN_PANE` (280) with 1 px seams. An arrangement the stage cannot hold is shown disabled with the reason ("Needs a wider window"), consistent with `maxPanesFor`.

`ARRANGEMENTS` replaces `PRESETS` as the table; `Preset` ids `equal`, `main-side`, `side-main` and `focus` remain accepted by `applyPreset` so the Layout Lab and its tests keep passing.

Applying an arrangement, in a pure function `applyArrangement(l, a, focusedId): Change`:

- **Same or more columns than views**: existing views keep their left-to-right order; extra columns are empty slots (the model already supports sparse columns through `col` and `columnSlots`). An empty slot shows a quiet placeholder with "Choose an app", which opens the launcher targeted at that slot.
- **Fewer columns than views**: the focused view is kept first, then views in order. The rest are closed into recents and returned in `closed`. One toast says "2 views moved to Recents" with Undo, which restores the previous `ShellLayout` whole. Nothing is closed silently, and Full Stage is not the destructive `focus` preset under a friendlier name.
- **Dock**: if the arrangement has a dock and none is open, an empty dock slot appears at `DEFAULT_DOCK`. If it has none and one is open, the dock view is treated as an overflow view.

### 5.2 Saved layouts

Two kinds, chosen when saving:

- **Structure only**: the shape. Applying it rearranges whatever is open, exactly as a built-in does.
- **With apps** (a workspace scene): the shape plus which view sits in each slot. Applying it opens those views in those slots.

```ts
export interface Arrangement { mode: Mode; weights: number[]; dock: null | { span: "first" | "all"; height?: number } }
export interface SavedSlot { slot: "pane" | "dock"; col?: 0 | 1 | 2; appId: string; viewId: string; params?: unknown }

export interface SavedLayout {
  v: 1;
  id: string;                       // `ly_…`, stable across renames
  name: string;                     // 1 to 32 characters, unique ignoring case
  kind: "structure" | "bundle";
  arrangement: Arrangement;
  slots?: SavedSlot[];              // present only when kind is "bundle"
  pinned?: boolean;
  order: number;                    // position among pins, then among the rest
  createdAt: number;
  updatedAt: number;
}
```

Rules:

- **Weights are stored normalised** (they sum to 1) and rounded to three places, so a layout saved at 1440 px applies cleanly at 1100 px. Dock height is stored in px and clamped by `clampDock` on apply.
- **`params` are saved only if** they are JSON, under 2 KB, and the view's manifest does not mark them private. Private browser tabs, vault views and anything marked sensitive are saved as the app's default view. A bundle stores which app and view, never content.
- **Limits**: 24 saved layouts, 6 pinned. At the limit, Save explains and offers Manage.
- **Persistence**: one core setting, `mini.layouts.saved`, an array of `SavedLayout`, written through the same path as `mini.sidebar.pinnedApps` so it follows the user's settings sync. A `localStorage` mirror gives the first paint. Pure parse and migrate functions live in `state/savedLayoutsModel.ts`; unknown `v` or malformed entries are dropped one by one, never the whole list.
- **Sync conflicts**: last write wins per layout id by `updatedAt`. A delete is a tombstone kept for 30 days so an offline device does not resurrect it.
- **Scope**: saved layouts belong to the user, not to a workspace. A bundle applies into the active workspace.

**Applying a bundle** (`applyBundle(l, saved, available): Change & { missing: SavedSlot[] }`):

1. Apply the arrangement.
2. For each slot, if a matching view (`appId` + `viewId`, and `params` when saved) is already open, move it there with `moveView`; its iframe is not reloaded. Otherwise open it.
3. Views open now but not in the bundle follow the overflow rule in § 5.1 (recents, one toast, Undo).
4. Focus goes to the first column.

**Missing or unavailable apps.** An app can be uninstalled, disabled by policy, or its view removed in an update.

| Case | Behaviour |
|---|---|
| App missing | The slot becomes an empty slot labelled "Notes is not installed" with Install (if the catalogue has it) and Choose another. The rest of the bundle applies. |
| View id gone, app present | The app's default view opens in the slot; no error. |
| App blocked by policy | Empty slot, "Not available in this workspace". No install offer. |
| Every slot missing | The structure applies; one toast: "None of this layout's apps are available." |
| Stage too narrow | Columns that do not fit are held back; the toast offers "Open remaining 1" when the window grows, and the pinned row shows the same disabled reason as built-ins. |

The saved layout is never rewritten by a degraded apply. Manage shows a small warning mark on layouts with missing apps.

### 5.3 User flows

**Save.** Arrange panes → open the picker → "Save current layout…" → a small form in the popover: name (prefilled, for example "Editor + Terminal"), a two-option segmented control "Structure only" / "With apps" (default With apps when two or more views are open), "Pin to sidebar" checkbox → Save. A toast confirms. Three interactions for the default case.

**Apply.** One click on a pinned row, or picker → click, or palette → name → Return. Widths glide (§ 4.4).

**Update.** After applying a saved layout and changing it, the picker shows that layout as "edited" with "Update" beside it. Nothing is overwritten without that click.

**Manage.** Picker → "Manage layouts…" opens a sheet: rename, reorder, pin, duplicate, convert a bundle to structure only, delete (with Undo toast).

### 5.4 `LayoutPicker` in the top band

- **Trigger**: an icon button in the band's action group, a small glyph of the current shape, `aria-label="Layouts"`, `aria-haspopup="dialog"`. Hidden in full-skin stage mode and when the window is too narrow for two columns and there are no saved layouts.
- **Popover**: kit `Popover`, 320 px wide, on `--ns-glass` with the standard fallbacks. Three sections:
  1. *Arrange*: the eight built-ins as a 4×2 grid of 64×44 thumbnails. Each is drawn from its `Arrangement` by one component (`LayoutGlyph`), which also draws the trigger, the sidebar rows and the Manage list, so a shape always looks the same. The current one is marked.
  2. *Saved*: a list, pinned first. Each row: glyph, name, and for bundles up to three app icons. Row actions on hover or focus: pin, more.
  3. *Footer*: "Save current layout…", "Manage layouts…".
- **Hover preview**: after 150 ms, hovering a thumbnail draws the target shape as outlines over the stage (the existing `MagnetOverlay` style). It previews; it does not apply. Skipped under reduced motion.
- **Empty state**: the Saved section reads "Save an arrangement to bring it back in one click."

### 5.5 Pinned layouts in the sidebar

A "Layouts" section, shown only when at least one layout is pinned, placed under pinned apps. It is rendered once and shared by all five sidebar styles.

| Sidebar mode | Row | Detail |
|---|---|---|
| Full | `LayoutGlyph` (20 px), name, bundle app icons right-aligned (up to 3) | The active layout has `aria-current="true"` and the standard selected-row ground. Context menu: Apply, Update, Rename, Unpin, Delete. Rows reorder by drag through the existing `sidebar/dnd.ts`. |
| Rail (68 px) | `LayoutGlyph` (24 px) alone | Tooltip: name, then "With apps: Editor, Terminal" or "Structure only". Same context menu. |
| Hidden | none | Picker and palette remain. |

"Active" means the current `ShellLayout` matches the saved arrangement within 1% per weight and, for a bundle, the same views sit in the same slots. It is derived, not stored, so dragging a seam clears it honestly.

### 5.6 Command palette

Added to `frame/commands.ts`, all `available` only in `layoutMode === "shell"`:

| Command | Title | Keywords |
|---|---|---|
| `arrange:<id>` (eight) | "Arrange: 50/50", … | split, columns, layout, the ratio |
| `layout:<savedId>` (dynamic) | "Layout: Editor + Terminal" | the name, the bundle's app names |
| `saveLayout` | "Save current layout…" | save, workspace, scene |
| `manageLayouts` | "Manage layouts…" | rename, delete, pin |
| `openLayouts` | "Layouts…" | opens the picker |

Unavailable arrangements stay listed with their reason as the subtitle, so a search never comes up empty without explanation. Applying routes through `createArrangeOps` (`state/arrange.ts`), so pointer, keyboard and palette share one code path and one announcement.

### 5.7 Keyboard and accessibility contract

| Key | Where | Action |
|---|---|---|
| `⌘⌥L` / `Ctrl+Alt+L` | anywhere in the shell | Open the picker. |
| `⌘⌥1` … `⌘⌥6` | anywhere | Apply pinned layout 1 to 6. |
| Arrow keys | Arrange grid | Move by cell (`useRovingGrid`). |
| `↑` `↓`, `Home`, `End` | Saved list | Move by row. |
| `Return` or `Space` | thumbnail or row | Apply and close. |
| `P` | Saved row | Toggle pin. |
| `F2` | Saved row | Rename in place. |
| `Delete` | Saved row | Delete, with Undo toast. |
| `Shift+F10` or the menu key | Saved row, sidebar row | Open the row menu. |
| `Esc` | picker | Close, focus returns to the trigger. |
| `←` `→` (24 px, `FINE_STEP`), with `Shift` to the next detent | focused seam | Resize. `Home` / `End` go to the limits; `Return` resets to equal. |

Shortcuts are registered through the kit's `keys.ts` so they appear in the shortcuts sheet and can be rebound; the two chords above must be checked against the registry for clashes before landing.

- The picker is `role="dialog"` with a label; the Arrange grid is `role="grid"`; saved rows are a `listbox` with `aria-current` on the active one. Thumbnails have text names ("67/33, two columns"), never only a picture.
- The seam keeps `role="separator"`, `aria-orientation`, and `aria-valuenow` / `min` / `max` as a percentage. Its focus ring is visible at 1 px seam width because the ring is drawn on the 11 px hit zone.
- Every apply announces once through `state/announce.ts`: "Layout: Editor + Terminal. 2 views. Terminal moved to Recents." Degraded applies name what is missing.
- Disabled items use `aria-disabled` and stay focusable so the reason can be read.
- Forced colours: the seam is `1px solid CanvasText`; thumbnails draw with `CanvasText` strokes; the active item has a `Highlight` outline. Reduced transparency: the picker is `var(--sheet)`. Reduced motion: no glide, no hover preview.
- Pointer targets are at least 24×24 px, 44 px on coarse pointers.

### 5.8 Success metrics

Recorded through the local `state/usage.ts` counters; nothing leaves the device unless the user has opted into diagnostics.

| Metric | Target at 30 days |
|---|---|
| Weekly active users who apply any arrangement | 40% |
| Users with two or more views open weekly who have saved a layout | 25% |
| Median time from picker open to arrangement applied | under 2 s |
| Share of applies from a pinned row or shortcut (one action) | 50% of saved-layout applies |
| Bundle applies that degrade (missing app or too narrow) | under 3% |
| Undo within 10 s of an apply (a proxy for surprise) | under 5% |
| Manual seam drags per session among users with saved layouts | down 30% from baseline |
| Dropped frames during a seam drag, shell-attributed | 0 at 60 Hz, under 1% at 120 Hz |
| Bug reports mentioning a gap, bar or line between panes | 0 after release |

Guardrails: cold start must not regress (saved layouts are parsed lazily after first paint), and the settings payload stays under 16 KB at the 24-layout limit.

## 6. Tests

Existing tests that must pass unchanged: `state/layout.test.ts`, `frame/panesDetent.ui.test.ts`, `frame/dropZones.ui.test.ts`, `frame/sidebar/layouts.ui.test.ts`, `frame/layer/geometry.test.ts`, `ui/kit/src/tokens.test.ts`. Any that pin `PANE_GAP` as 8 are updated in the same change, by name, not loosened.

New:

| File | Pins |
|---|---|
| `frame/zeroRedundancy.ui.test.ts` (present) | § 1.4. |
| `frame/layer/geometry.test.ts` | `frameRadius` for all four positions, with and without header and dock; `placeIn` at dpr 1, 1.25, 1.5, 2. |
| `frame/seam.ui.test.ts` | 1 px track, 11 px hit zone, grip receives the pointer above a frame host, facing corners are 0. |
| `frame/resizeSync.ui.test.ts` | Within one animation frame, the host's box equals its pane body's box at every step of a simulated drag; `place` runs once per frame. |
| `state/arrangements.test.ts` | Eight arrangements; overflow goes to `closed`; sparse slots; width gating. |
| `state/savedLayoutsModel.test.ts` | Parse, migrate, limits, name rules, tombstones, `params` filtering. |
| `state/applyBundle.test.ts` | Every row of the missing-app table; already-open views are moved, not reopened. |
| `frame/layoutPicker.ui.test.ts` | Keyboard contract, roles, announcements, focus return. |
| `frame/sidebar/pinnedLayouts.ui.test.ts` | Full and rail rows, `aria-current`, reorder. |
| `apps/agent/test/dither.test.ts` | § 3 assertions. |
| `ui/kit/src/contrast.test.ts` | Cushion contrast in both themes. |
| Per app | The repeating heading is hidden under `data-in-shell`. |

## 7. Phases and file boundaries

Each phase is at most five files outside tests and ships alone.

| Phase | Files | Depends on |
|---|---|---|
| A. Seam and radius | `state/layout.ts`, `frame/layer/geometry.ts`, `frame/layer/FrameLayer.tsx`, `frame/Panes.tsx`, `styles.css` | none |
| B. Sync resize and glide | `frame/Panes.tsx`, `frame/layer/FrameLayer.tsx`, `state/motion.ts` | A |
| C. Zero-redundancy, shell | `state/store.ts`, `frame/TopBand.tsx`, `frame/Panes.tsx`, `styles.css` | none |
| D. Thread backdrop | `apps/agent/src/ui/DitherBackdrop.tsx`, `agent.css`, `Chat.tsx`, `ui/kit/src/tokens.css` | none |
| E. App cleanup | Three batches of about seven apps, one CSS and one entry file each | C |
| F. Arrangements | `state/layout.ts`, `state/arrange.ts`, `state/store.ts`, `frame/commands.ts` | A, B |
| G. Saved layouts model | `state/savedLayoutsModel.ts`, `state/savedLayouts.ts`, `state/store.ts` | F |
| H. Picker | `frame/LayoutPicker.tsx`, `frame/LayoutGlyph.tsx`, `frame/layoutPicker.css`, `frame/TopBand.tsx`, `frame/commands.ts` | G |
| I. Sidebar pins and Manage | `frame/sidebar/Layouts.tsx`, `frame/Sidebar.tsx`, `sidebar.css`, `frame/ManageLayouts.tsx` | H |

A to D are independent and can run in parallel. E is mechanical and suits parallel workers with disjoint app sets.

## 8. Open questions

1. **Daylight backdrop.** § 3.2 raises opacity to 0.5 on a dark image. A daylight ramp (pale canopy on white) may read better; that is a new palette and needs a design pass.
2. **Bundles and pop-out windows.** Should a bundle remember that a view lived in a separate runtime window? This plan says no for v1: a bundle describes one stage.
3. **Per-workspace layouts.** Ravi's case suggests binding a bundle to a workspace so applying it also switches workspace. Deferred; the data model leaves room for an optional `workspaceId`.
4. **Sidebar panel slot.** `ItemSlot` includes `"sidebar-panel"`. `SavedSlot` omits it deliberately; confirm that pinned sidebar panels should be untouched by an apply.
5. **Title convention migration.** Swapping `setTitle("Notes", "3 notes")` to title-first changes what recents and the window switcher show for those apps. Confirm no consumer keys on the old strings.
6. **Shortcut clashes.** `⌘⌥L` and `⌘⌥1…6` are proposals pending a check against `keys.ts` and the browser app's tab shortcuts.
