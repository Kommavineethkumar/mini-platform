# Frames fidelity

Per-frame comparison of the nine theme frames against their mocks in `ui/mock/` (`designs/*` for night, pearl, pencil, poster, shapes, spine, dial; `matte/`; `index.html` for Tint; shared `core/`). Measured with Playwright at 1280x800 and 390x844, light and dark, against the frames lab (`ui/shell/lab/frames`).

# Report: lamp frame (Night pack)

Edited only: ui/shell/src/frame/frames/lamp/lamp.css (worktree mini-platform-frames-fidelity).

## Mock files used
ui/mock/designs/night.html, night.css, night.js, core/core.css (body 15px/1.55), pack ui/shell/src/themes/night/theme.json, kit tokens.css.

## Table
| property | element | mock | before | after | status |
|---|---|---|---|---|---|
| color | .lamp-av (avatar initial) | inherits button colour: --dim at rest, --ink on hover/focus (light rgb(86,98,120), dark rgb(122,131,153)) | var(--ink) always (rgb(33,43,61) / rgb(225,229,238)) | color: inherit | fixed, measured light+dark, 1280+390 |
| letter-spacing | .lamp-hit, .lamp-tag, .lamp-av | normal | -0.052px (shell body tracking) | normal | fixed, measured |
| geometry: rail 44, strip 42, hit 30, rb 32/9px radius, x 20 drawn in 24 box, radius 6, light 2px/r2, dot sizes, svg sizes (17/11) and stroke widths, bar min-height 42 | various | same | same | already matched (measured) |
| font sizes: hit 12.5px, tag 12px, av 11px | | same (tokens/scale) | same | matched |
| transitions .2s/.15s/.3s/.4s/.5s, easings, breathe 1.8/1.4/2.4s, run 1.6s | | same | same | matched by reading |
| glow shadow dark (6px 1px .6 / 20px 3px .24) | .lamp-light | same | same colours via --x-glow | matched (light: transparent in both) |
| line-height | .lamp-hit span | 19.375px (1.55 inherited from mock body) | 18.125px (shell 1.45) | left | no visible effect: box has fixed height, text stays centred; adding a bare 1.55 would need a new property for sub-pixel gain |

## New custom properties
None.

## Radius-scalar decisions
Night radius = 1, so --r-sm (6px, close button ::after) equals the mock's 6px, and the 9px rail button radius is a literal that already doesn't scale. No change. --r-2xs (2px, unscaled) matches the 2px light.

## Pack changes proposed
None. Light/dark token values in theme.json equal night.css values exactly (checked all 16).

## Shared-file proposals
None. CASES.lamp pins nothing I changed.

## Remaining differences (not frame bugs)
- Lab harness insets stage by 20px (rail 780 vs 800 tall, strip 1224 vs 1236 wide).
- Label text and so widths differ (mock vs lab content). Tag/rail current-state colours differ because lab pane focus/current state differs from mock's default.
- Mock has no needs-attention badge or update button (.lamp-at, .lamp-upd are frame-only).
- Bar width is narrower in lab because two panes are shown.

## Verification
Measured with Playwright (computed style + rects, light/dark, 1280/390) for rail, rb, strip, hit, x, light, tag, av, svgs, bar. The two fixes were re-measured: zero mismatches on those properties. Motion, forced-colours, reduced-motion verified by reading only.
# Wall frame (Shapes pack) fidelity report

Edited: `ui/shell/src/frame/frames/wall/wall.css` only (worktree mini-platform-frames-fidelity). No tsx/shared/pack edits.

## Mock files used
ui/mock/designs/shapes.html, shapes.css, shapes.js; ui/mock/core/core.css (body 15px/1.55, --m-spring, m-spin); shapes theme.json; tokens.css.
Measurement script: scratchpad/wall/measure.mjs (mock vs lab `?pack=shapes&panes=2`, 1280 light/dark, 390 light).

## Table
| property | element | mock | before | after | status |
|---|---|---|---|---|---|
| font-size | .wall-hit (row label) | 15px (inherits body; button font:inherit) | 14px | var(--fs-lead) = 15px×scale | fixed, measured |
| border-radius | .wall-app | 14px fixed | var(--r-2xl) = 21px under radius 1.5 | var(--wall-app-r) = 14px | fixed, measured |
| colour | .wall-field .bb-pill text | --m-ink #12133a / dark #eeeeff | rgb(37,37,73) / rgb(220,220,237) (band default) | var(--ink) = exact | fixed, measured |
| font-size | .wall-h, .wall-who, .wall-av, .wall-ctx, .wall-hint, .wall-key kbd, .wall-ttl, .wall-status | 13/14/14/12/12/12/16/13 | calc(Npx*var(--text-scale,1)) | --fs-body/title/title/sm/sm/sm/lg/body (same px) | tidy, value unchanged |
| line-height | .wall-who / .wall-av | 1.25 / 1 | literals | var(--lh-tight) / var(--lh-flat) | tidy, value unchanged |
| everything else on the wall (apps grid, 44px cells, 38px shapes, 1.3 stroke, .5 opacity, 36px headers, 40px rows, 14/12 gaps, 44px me, 32px avatar, 30px key, 64px head row, 56/36/40/44 heights, 28px paper radius, spring .45s, 2.4s spin, .15/.2/.3s transitions, white alphas .72/.88/.11/.14/.16/.22, navy/butter/coral) | | | | | already matched (read, and measured where elements exist) |

## New custom properties
- `--wall-app-r: 14px` (root rule): the mock's app cell radius is a fixed 14px, not its `--m-r`; `--r-2xl` is also 14px but is scaled by the pack radius (×1.5 → 21px) and `--r-3xl` is 16px. No token fits.

## Radius-scalar decisions
- .wall-app: was `var(--r-2xl)` from migration 0bab05b0 → fixed shape, named property (above).
- Other radii use --r-pill / --r-round (unscaled) or 28px --frame-radius: no change.

## Pack changes proposed
None. theme.json ink/muted/faint/ground/field/raised/hair/accent/x-* match the mock's values for light and dark.

## Shared-file changes proposed
None. frames.browser.mjs has no wall-specific pinned values affected.

## Remaining differences
- Current row shows its × always (frame) vs only on hover/focus (mock): intentional for touch/keyboard; the lab's current row is 34px narrower as a result. Left.
- Press feedback `.wall-app:active { scale(.96) }` and .15s transform transition: frame-only, not in mock; left.
- Containers inherit the shell's 13px body/−0.004em tracking/1.45 lh rather than the mock's 15px/1.55 (the "13px body stays" rule); no visual effect on fixed-height boxes.
- Lab vs mock layout widths (pill 324 vs 560, ttl/status visibility, stage selector) are state/content differences, not CSS mismatches. Status chip and paper not measured (absent in lab state).
- Zero-size/ `0s` transition rows for .add/.key/.ib are the hit-box button vs ::after drawn shape structure.

## Verified
Measured: hit font-size, app radius, pill colour, plus the unchanged geometry/typography/colour comparisons above (computed style/rect, light, dark, 390). Inferred by reading: motion durations, hover/focus rules, forced-colors/reduced-motion (untouched). No screenshots taken.
# Tint (Tint pack) — fidelity report (saved by lead; the subagent could not write files)
Edited: ui/shell/src/frame/frames/tint/tint.css only.
Fixed: rows font 12.5->14px (--tint-fs-body), weight 500->400 (500 on current .tint-hit); .tint-ws plain item (400, ink2, muted icon);
kbd weight 500 + line-height 1; radii rows/search/icon btns/tiles/lead/field 8->10 (--tint-r-md), .tint-add 6->8 (--tint-r-sm);
.tint-lead + field pill 28->30 (--tint-btn); nav/tool buttons 26->30, radius 6->10; .tint-nav 84->96; grip easing -> --tint-spring;
.pbody card radius --tint-r-view 14 (no longer scales with pack scalar); glyph 7 / hidden card 18 named.
New props: --tint-fs-meta 11.5, --tint-fs-sm 12.5, --tint-fs-body 14 (×--text-scale; kit steps 11/12/13);
--tint-r-sm 8, --tint-r-md 10, --tint-r-view 14, --tint-r-glyph 7, --tint-r-card 18 (mock radii not a uniform multiple of kit);
--tint-btn 30 (44 coarse; kit --icon-hit 26); --tint-spring cubic-bezier(.3,1.4,.5,1) (no kit token).
Pack proposals (NOT made, contrast): light muted #666474 vs mock #6b6979; faint #666374 vs mock #a09eac (fails AA); ink2 derived rgb(44,43,52) vs #3b3a47. Dark not compared in detail.
Left: footer (mock: name + bell/settings buttons; frame: two rows); mock-only browser content/working chip/quiet nav; pinned tiles 1 row of 6 vs mock 7 over 2 rows;
field width 404.4 vs 406.4 (lab grip padding 5px); current tile radius drawn on ::after; durations 140/220/340 already equal mock; stage 1016x792 vs 1024x800 (insets); 390 sidebar structurally different.
Verified by Playwright computed-style/rect diffs at 1280 light+dark and 390 light; screenshots scratchpad/tint/after-{light,dark}.png (light viewed).
Read only, not measured: coarse 44px path, grip spring, hidden-card radius, forced-colors.
# Poster frame fidelity report

## Mock files used
ui/mock/designs/poster.html, poster.css, poster.js (+ ui/mock/core/core.css: body `400 15px/1.55`). Light/dark key `mini.core.theme`.
Edited: ui/shell/src/frame/frames/poster/poster.css only. Read: PosterFrame.tsx, theme.json, tokens.css.

## Changes
| property | element | mock | frame before | after | status |
|---|---|---|---|---|---|
| line-height (inherited) | .po-field / .po-band text (rows, h3, me/key, tag, blk b/span) | 1.55 (core.css body) | 1.45 (--lh), e.g. .po-h 17.4px, .po-pick 18.85px | 1.55 (`--po-lh`) → .po-h 18.6px (group head 32.6px tall, was 31.4), .po-pick 20.15px | fixed (measured) |
| letter-spacing (inherited) | same | normal | -0.004em (-0.052px, kit body tracking) | normal | fixed (measured) |
| font-family | .po-name, .po-h, .po-tag | Helvetica Neue stack | shell heading face ("Google Sans"…), since they are h2/h3 | var(--po-font) | fixed (measured) |
| flex-shrink / height | .po-blk span (current block, 10px bottom rule) | 23.25px (overflow visible, not shrunk) | 19.4px (overflow:hidden let it shrink, clipping descenders/hover underline) | flex: none → 23.25px | fixed (measured) |
| box-sizing / height | .po-band .po-line (hosted address) | 40px total incl. 4px rule (border-box input) | 44px (content-box 40 + 4 rule); band 104px at 390 vs mock 100 | border-box → 40px; band 100 at 390 | fixed (measured) |
| focus rule | .po-line:focus-within | border 8px drawn inside 40px, bottom stays 8px off | margin-bottom 4px (compensated the content-box) | margin override removed | fixed (by reading + bottom gap measured at rest = 16px = mock 8 border + 8 pad) |
| animation duration | .po-band[data-working]::after | 1s steps(16) (poster.css line 127) | 1.5s | 1s | fixed (reading; mock sets its own duration) |
| gap | .po-foot | 0 | normal (same for one column) | 0 | fixed (cosmetic) |

## New custom properties
- `--po-lh: 1.55` — mock body line height; kit lh steps are 1, 1.25, 1.45, 1.65.

## Radius-scalar decisions
poster.css uses no `--r-*`; every corner is a literal 0 / pack radius 0 (the mock's `--m-r: 0`). Nothing to decide.

## Pack changes proposed
None. theme.json light/dark ground, ink, muted, faint, field, hair, find, accent and all x-c1..6 / x-k1..6 match the mock values (checked token by token).

## Shared-file changes proposed
None. frames.browser.mjs CASES.poster pins only widths of the address line/pill (lines 843/27), unaffected by the 44→40px height.

## Remaining differences
- Structure: mock `.nav` (back/forward) + `[data-field]` input vs frame's hosted FrameField (`.po-line` holds bb-left controls and the pill); mock input has `padding 0 4px`, frame line 0 (inner controls own their padding). Field height/border/position now equal.
- Frame adds ellipsis/overflow:hidden on .po-tag, .po-me span/small, .po-name (narrow) — robustness for real titles, mock has overflow visible.
- Frame `.po-x` is `position: relative; opacity` gated by hover/current/`(hover: none)`; the mock also shows it on `:focus-within` — same, plus frame shows it on the current row (documented in CSS).
- Narrow: tag min-height 44 and tools 40px wide vs mock 2 icons (82px): browser pane hides the split toggle there; not CSS.
- Mock `.ib:disabled { opacity: .5 }`: not set in poster.css; not verified whether shared frame-hit styles cover it (no `disabled` rule in frames.css) — left, would be a one-line `.po-band .po-ib:disabled { opacity: .5 }` if a disabled button appears in the pane head.
- Field `font-size` inherited 13px vs mock 15px: only affects empty containers; all text has explicit sizes (13px body stays by rule 7).
- Colour comparisons between mock browser and lab agent pane differ only because they are different apps (pair 1 vs 2), verified equal by token values.

## Verification
Measured (Playwright, getComputedStyle + rect, light/dark × 1280/390, mock vs lab `?pack=poster&panes=2`): all rows above marked measured; icon sizes/stroke (.x svg, .ib svg), .po-ib 40px hit, band 72/56 min-height, field width 268.8, rows 32px, blocks 64px, dock, work/lbtn (not on screen in lab: .po-work needs a working agent, .po-lbtn is narrow-only and closed) — work bar, lbtn, hover underlines, focus outlines, forced-colors and reduced-motion compared by reading only.
Scripts: scratchpad/poster/measure.mjs, probe.mjs.
# Report: sheet frame (Matte pack) — PARTIAL

Edited only: ui/shell/src/frame/frames/sheet/sheet.css

## Changed
Radius-scalar fix (pack radius 1.5 inflated the mock's fixed shapes: 14px->21px, 8px->12px).
New frame props (line 21): --frame-key-radius: 14px (rows, keys, pin, lit, apps, pal); --frame-tile-radius: 8px (tx tile).
Replaced var(--r-2xl)/var(--r-md) in sheet.css with them. No token fits: mock radii are fixed shapes.
Measured (Playwright, 1280/390, light/dark, closed/open): borderRadius diffs 54 -> 6; the remaining 6 are `show` (mock 0 vs lab 24px), structural.

## Not fixed
- Font 15px/22.5 lh in mock vs 13px in lab; letter-spacing normal vs -0.052px: shell-wide text-scale, proposed shared change.
- Row text colour mock rgb(69,71,74) vs lab ink (26,27,29); lab rows have raised bg/shadow, mock none.
- Lab .mt-sheet absolute vs fixed; transition left only vs left+transform.
- Missing in lab: x, perf, edge, input; .mt-well display:contents vs flex; keys1 x offset 284 vs 434.
- Content differs (mock MDN demo vs lab error panes).
- Not run: lint/tests. r-xl still used at line 121 (.mt-add), unchecked.

Tools: sheet/cmp.mjs (fixed PROPS arg bug); diff in sheet/after-diff.txt.


---

# Island (Pearl)

# Island (Pearl) — frame fidelity report

Edited only `ui/shell/src/frame/frames/island/island.css`. Not committed. Scripts and screenshots are in `scratchpad/island/`.

## Mock files used
`ui/mock/designs/pearl.html`, `pearl.css`, `pearl.js`, on `ui/mock/core/core.css` (body `15px/1.55`, `button, input { font: inherit }`). Light/dark is set through `localStorage['mini.core.theme']`, which is the default branch of `mockPage()`. The pack is `ui/shell/src/themes/pearl/theme.json` (`radius` 1.35). The research doc was not read separately. I measured against the mock instead.

## Measured
`measure.mjs` loads the mock and the lab at 1280 and 390 (light and dark, shelf open), dumps computed style and box for about 30 mapped pairs, and prints the differences. Colours are normalised from `color(srgb …)` to `rgba`.
- Already equal before my edits: the island (width, 56px height, radius 28, glass, edge, blur), the bar padding and grid, the orb and pearl, the tools, the shelf, rows, run padding and mask, pills, dot, x, foot, avatar, and the tag's geometry, type and colour.
- Dark and 390 show the same set of differences as light, plus those listed under Remaining.

## Fixes
| property | element | mock | frame before | after | status |
|---|---|---|---|---|---|
| gap between nav buttons | `.is-nav .bb-left` | 0 (3×36 = 108 wide) | `--sp-1` (4px) plus the Browser's own 2px left margin, so 118 | `gap: 0; margin: 0` → 108 | fixed |
| nav icon size | `.is-nav .bb-left > button svg` | 18px | 16px | 18px | fixed |
| gap inside the well | `.is-field` | 2px | 4px | `--sp-05` | fixed |
| well text size | `.is-field .bb-pill`, `.is-ttl` | 15px (input inherits the body) | 14px | `--is-well-fs` (15px × text-scale) | fixed |
| field's right-hand buttons | `.is-field .bb-right` buttons | 32×32, svg 18 (`.in`) | 26×26, svg 15 | 32, svg 18 (44 under coarse pointer) | fixed |
| `kbd` line height | `.is-key kbd` | `font: 500 12px/1` | 1.45 (17.4px) | `--lh-flat` | fixed |
| chrome tracking | `.is-isle`, `.is-tag`, `.is-row h3` | normal | -0.004em inherited (h3 -0.011em) | `letter-spacing: normal` | fixed |
| chrome line height | same | 1.55 | 1.45 | `--is-lh` | fixed (inherited, so invisible except `row h3`'s position, which moved 0.6px) |
| tag radius | `.is-tag`, coarse `.is-tag::before` | 14px | `var(--r-2xl)` = 18.9px at 1.35 | `--is-tag-r` = 14px | fixed |

After the edits, the field box is 428/508×44 against the mock's well at 428/508×44. The nav is 108 wide in both.

## New custom properties
All in `:root[data-frame="island"]`, with comments.
- `--is-lh: 1.55` — mock body line height. `--lh` is 1.45 and `--lh-loose` 1.65.
- `--is-well-fs: calc(15px * var(--text-scale, 1))` — no `--fs-*` token is 15px (token sizes are 13, 14 and 16).
- `--is-tag-r: 14px` — see below.

## Radius-scalar decisions
Pearl's `radius` is 1.35, so `--r-xs` through `--r-2xl` scale and `--r-3xl`, `--r-round` and `--r-pill` do not.
- Tag (and its coarse `::before`) used `--r-2xl` (14px × 1.35 = 18.9px). The mock's 14px is half the tag's 28px height, a fixed pill and not `--m-r`. Now a named fixed property. This was a computed-value difference only, because CSS clamps 18.9px to 14px at a 28px height.
- `--r-3xl` (16px, unscaled) is kept for the pill and hit (`border-radius` 16px in the mock), and `--r-round` for the circles.
- The 28px island, 22px well, 20px `me` and 18px `key` radii are still literals. They are fixed shapes (half of each height) and are correctly not scaled. I did not rename them.
- The mock's `--m-r: 16px` is unused by the chrome.

## Pack changes proposed
- None needed for the chrome. The dark `--is-edge` is built from `--ink` and `--ground`, so it comes out as `rgba(241,242,244,…)` and `rgba(11,12,14,.85)` against the mock's white and black. This is sub-perceptible. If exactness is wanted, a pack `x-` token for the edge colour would be needed.

## Shared-file changes proposed
- None. The `ISLAND` constants in `frames.browser.mjs` (760, 56, 16, 28, 12, 28, 12) are unchanged by my edits. The 390 `heightNarrow` is also unchanged.

## Remaining differences
- The mock's well is an `<input>` with a star. The frame hosts the real Browser field, which has a lock button (24px) and text padding `0 9px 0 7px`, so the address text starts about 28px further right. This is structure (the shell's Browser).
- Frame pills have no 16px icon where the mock has one (`.hit svg`), so the pills are 24px narrower. This is content.
- `key` label is "Search⌘K" in the frame and "Search ⌘ K" in the mock, in a different font stack, so it is 2.8px narrower. This is content.
- `ib`, `add` and `x` have `border-radius` 0 on the element and the circle on `::after`, because the shell's hit-box mechanism draws them that way. The drawn sizes (36, 32, 24) match.
- A title-only well (non-hosted) has padding `0 18px`. The mock has `0 6px 0 18px`, because buttons sit at its right. No buttons are there, so symmetrical padding is kept.
- The `me` container's font size is 15px in the mock and 13px in the frame, but its children set their own sizes. Not visible.
- At 390 the `.nav` container is stretched in the mock and content-sized in the frame. Not visible.

## Verified vs inferred
- Verified by measurement: every row under Fixes (before and after, 1280 light; the dark and 390-light runs after the edits).
- Verified by screenshot: `scratchpad/island/a1280lo.frame.png` looks right with the shelf open.
- Inferred by reading only: the coarse-pointer 44px rule for the field buttons (I did not emulate a touch device). I added it because the shell's own rule was losing to my 32px at higher specificity. Run the harness (`frames.browser.mjs` coarse checks) to confirm.
- Not run (forbidden): vitest, the style-lint baseline, the frames harness.


---

# Dial

# Dial frame fidelity report

Edited only `ui/shell/src/frame/frames/dial/dial.css` (no tsx, no shared files, no git writes).

## Mock files used
`ui/mock/designs/dial.html`, `dial.css`, `dial.js`; `ui/mock/core/core.css` (`--m-ease`, `--m-font`, body 15px: not chrome); research `themes-shapes-spine-pearl-dial.md` §2.4. Pack `ui/shell/src/themes/dial/theme.json` (radius 0.85). Mock at 1280/390, light and dark; split via the mock's `[data-do=split]`; open state via `.hub` / `.dl-hub`. Scripts and shots are in `scratchpad/dial/`.

## Measured
Table of what was compared (computed style and rects, mock vs lab, 1280 light; dark and 390 spot-checked).

| property | element | mock | frame before | after | status |
|---|---|---|---|---|---|
| font-size | card row `.hit` / `.dl-row` | 14px | 13px | calc(14px × --text-scale) | fixed |
| padding-inline | `.hit` / `.dl-row` | 8px | 10px | var(--sp-2) | fixed |
| border-radius | `.hit` / `.dl-row`, `.card li` | 10px | var(--r-lg) = 8.5px under the pack | var(--dl-row-r) = 10px | fixed (see Radius) |
| font-size | well text (`.well input` / `.bb-pill`, `.dl-ttl`) | 14px | 13px | calc(14px × --text-scale) | fixed |
| box-shadow + transition | `.well` | inset 0 0 0 1px transparent; box-shadow .15s | none; none | same, via --dl-fade | fixed |
| hover fill on `.x` | close x | var(--m-line) → --hair | --raised | --hair | fixed |
| box-sizing | `.guide` arcs | border-box (296 / 424 px) | content-box (298 / 426 px) | border-box | fixed |
| status chip | `.status` / `.dl-status` | no fill, colour ink2 → ink on hover, fill on hover, 500 12px, padding 0 8px, radius 16 | fill always, colour ink, 400, padding 0 12px | as mock (measured on an injected chip: only subpixel width left, from shell letter-spacing) | fixed |
| pulse dip | `@keyframes pulse` | opacity .3 | .35 | .3 (--dl-pulse-dip) | fixed |
| hover/focus | `.side` (split button) | fill --m-fill, colour ink | none | --field fill, --ink (current stays accent) | fixed |
| colour/fill ease | `.ib`, `.side`, `.x` | .15s colour and background | none | .15s on colour and ::after background | fixed |

Already equal, left as is: line padding 8/10 and gap 6, line height 50, focus bar (2px, 10px inset), well 34 high, radius 17, max 680, flex 1 1 240, hub 46 (shadow, bg, 22px icon, .15s scale), ring 68 at centre (50,50), item 36/32, radii 148/212 (276 third arc is a frame extra), item stagger 28ms, .26s/.18s transitions, card 300 / radius 18 / padding 8 / position, h3 (11px mono .08em), dot 7px, x 28, dark colours and shadows, 390px geometry of card, arcs, rows.

## Fixes
All in the table above.

## New custom properties
- `--dl-row-r: 10px`: list row and its li radius. No token fits: `--r-lg` is 10px only at scalar 1 and the pack scalar is 0.85.
- `--dl-fade: .15s`: mock's own control fade (`dial.css` `.ib`, `.well`, `.side`); `--dur-*` has no 150ms (140 and 170 only).
- `--dl-pulse-dip: .3`: pulse minimum opacity from the mock; no token.

## Radius-scalar decisions
- Row and li radius 10px: the mock writes a literal 10px (not `var(--m-r)`) on `.hit` and `.card li`, so it is a fixed shape and does not scale. Under radius 0.85 `--r-lg` rendered 8.5px (measured). Now a named property.
- Well 17px, card 18px, status `--r-3xl` (16px, not scaled, equals the mock), `--r-round` circles: unchanged, none scale.

## Pack changes proposed
None required. Optional: `theme.json` `radius` 0.85 → 1 would make the kit's scaled radii (`--r-lg` etc.) equal the mock's `--m-r: 10px` for kit components inside the dial's pages; I did not touch it. Colours (light and dark, every token) already equal the mock's `--m-*` values, including `x-pop-ring`/`x-pop-drop`.

## Shared-file changes proposed
None. No CASES entry pins a number I changed (row height 36 and hit sizes are untouched).

## Remaining differences
- Card header row (`.dl-sec h3`) is 24px high vs the mock's 14px because the frame adds a 24px "+" button (`.dl-add`, no mock counterpart); rows sit 10px lower. Kept: negative margin would overlap row hit areas (more so under coarse pointer).
- The unfocused split pane's view is 72% opacity in the mock; the lab has no such rule. It is pane content (`.pane .pbody`), and 72% opacity would lower text contrast, so not added. A shared change in frames.css or styles.css would be needed.
- Seam hover (3px accent line, 14px grab area, .15s fade) lives in shared `frames.css`: not touched.
- Well internals: lock icon and extra "more" button in the frame, mock has star and page icons; text starts 4px further in (lab 16px vs mock 12px from the well edge) because of the lock; mock shows no title-only well.
- Head background is `--ground` (mock transparent over the same colour); no visual difference.
- Shell body letter-spacing (-0.052px) and 13px body vs mock 15px/1.55: global, not chrome.
- Colour fade is not disabled under reduced motion (it is not movement); the mock does the same.
- Hover on back/forward buttons (`.bb-left`) is the app's own styling, unchanged.

## Verified vs inferred
Verified by measurement (Playwright, computed style and rects): every row in the table except as noted below; dark-mode hub/card/row colours and shadows; 390px card/arc/row geometry. The status chip was verified on a chip injected into the lab head with the real classes (the lab cannot make Browser "working" without code). Inferred by reading CSS only: hover fills for `.side` and `.x`, the .15s colour/fill eases (the transition lists show in computed style, hover itself not triggered), reduced-motion and forced-colours rules (unchanged), coarse-pointer status chip (`inset: calc((var(--hit) - 32px)/2) 0` keeps the drawn chip at 32px).


---

# Leaf (Pencil)

# Leaf frame vs Pencil mock — fidelity report
Files edited: ui/shell/src/frame/frames/leaf/leaf.css, LeafFrame.tsx (icon sizes only). Not committed. The leaf-strip ::before margin line (from --frame-traffic-top) is kept.
Method: Playwright, getBoundingClientRect/getComputedStyle on mapped elements, mock (file://ui/mock/designs/pencil.html, localStorage mini.core.theme) vs lab (?pack=pencil&panes=1), 1280 light+dark, and 390 narrow. Scripts: scratchpad/leafm/{m,d,n}.mjs.

## Measured (before -> after; mock value)
| Property | Element | Before | After | Mock |
|---|---|---|---|---|
| width | key / rows / foot | 196 | 200 | 200 |
| y | search key | 30 | 14 | 14 |
| icon | key svg | 15 | 18 | 18 |
| colour | section h3 | --faint (110,103,93) | --muted (88,82,74) | ink2 |
| margin-right | .leaf-add | -6 | -4 | -4 |
| gap | .leaf-hit | 8 | 10 | 10 |
| label | .leaf-lb | block, no padding, h 26.3 | 2/0/4 padding, as wide as words, h 27.69 | 27.69 |
| foot | .leaf-me | h 44 in 53 foot | 51 inside 52 foot (border incl.) | 52 |
| name size | .leaf-me | 13.5 | 14 | 14 |
| head height | .leaf-head | 54 | 48 | 48 |
| ttl y / line-height | .leaf-ttl | 19.13 / 21.75 | 15.38 / 23.25 | 15.38 / 23.25 |
| title gap | .leaf-ttl | 6 | 10 | 10 |
| crumb colour | | muted | faint | ink3 |
| tools gap | .leaf-tools | 2 | 0 | 0 |
| bar | .leaf-bar | y54 h51, field 680 centred | y48 h44, field full width | y48 h44 |
| drawer shadow (narrow) | .leaf | 40px 0 80px -40px | none | none |
Dark mode: all colours equal after the fixes.

## Fixes
- Leaf padding: 16px extra top removed (now only --frame-traffic-top); right inset 16 (--sp-4) instead of per-item 20 margins (key margin, .leaf-run padding-right, .leaf-foot margin-right removed).
- Key text --fs-lead (15), kbd --fs-sm, foot name --fs-title; Icon search 18/1.7, user 18/1.7 (mock stroke 1.7).
- h3 colour muted; add margin calc(var(--sp-1) * -1); hit gap --sp-25.
- .leaf-hit .leaf-lb: flex 0 1 auto, padding var(--sp-05) 0 var(--sp-1), line-height --leaf-lh, so the wave under it sits where the mock's does.
- Foot: border-box, me stretches (height:auto; frame-hit sets a fixed --hit height otherwise).
- Head: border-box (the mock's min-height 48 includes the 6px top padding); ttl gap --sp-25, line-height --leaf-lh; crumb faint; tools gap 0.
- Bar: no bottom padding; field flex:1 full width, border-box, focus = ink underline + 0 var(--bw) 0 var(--ink) shadow (mock .rule:focus-within; was accent), transitions .15s.
- --leaf-ease now var(--ease) (identical curve).
- Narrow drawer shadow removed (mock has none) — net shadow count in leaf.css is down 1, up 1 (field focus), so budget unchanged.

## New custom properties
- --leaf-lh: 1.55 (in :root[data-frame="leaf"]). Why no token: mock body line-height 1.55; kit steps are 1.45/1.65.

## Radius-scalar decisions
None needed. Leaf has no border-radius values of its own; the mock radius (--m-r 4px) is used only on buttons by core. Measured .model/.go radius 2.1px in lab comes from the shared FrameField/frame-hit (pencil scalar 0.35 × 6px) — left alone.

## Pack changes proposed (pencil/theme.json, not made)
- Tracking: the shell base sets --track-body: -.004em (letter-spacing -0.052px at 13px); the mock has letter-spacing normal everywhere. Set --track-body: 0 for pencil (affects all text width by ~1%).
- Body line height: mock 1.55 vs kit --lh 1.45 for the whole page (stage/app text too). Could be a pack --lh: 1.55; I only applied it to the leaf's labels and title.

## Shared-file changes proposed
- None required. tools/lint-baseline.json: no leaf entry found; nothing to change.

## Remaining differences
- Narrow drawer: mock opens at x=0 over the strip (300 wide); lab opens at x=44 beside the strip, so two margin lines show (44 and 344). Deliberate (macOS window buttons); left.
- Browser pane chrome: mock has nav buttons (back/forward/reload) outside the field and star inside; lab FrameField puts buttons inside the field (shared FrameField, structure not CSS). Agent bar (bottom, 680 centred) not rendered by this frame.
- Head background is --ground (opaque), mock transparent; same colour on the paper.
- Transitions .15s have no kit duration token (nearest --dur-layout 140ms); left as literals.
- kbd box height 17.4 vs 15 (line-height 1.45 vs normal); no visual difference.
- Lab sample content differs from mock (label text, widths), so widths of labels/crumb differ; heights match.
- Strip (narrow) vs mock .strip: mock icon at y8 only, lab strip full-height with background; not changed.

## Verified vs inferred
Verified by measurement: every row in the Measured table (light, dark, 1280); narrow drawer rects and shadow (390, opened by click).
Inferred: wave position (matched label box; not pixel-diffed), hover/focus states (read from CSS, not triggered), coarse-pointer sizes, split (panes=2) seam, status/scrawl. Style lint, tests and typecheck not run (brief forbids).


---

# Ruler (Spine)

# Ruler (Spine pack) fidelity report

Mock files used: ui/mock/designs/spine.html, spine.css, spine.js; ui/mock/core/core.css (body 15px/1.55, border-box reset, button/input reset). Research doc and THEME-FORMAT/TOKEN-MAP were not opened (values came from the mock CSS and measurement). Edited: ui/shell/src/frame/frames/ruler/ruler.css, and RulerFrame.tsx (one minimal edit, see Fixes). Kept: resume-strip clamp, .ruler-cover data-window-drag, --frame-traffic-* padding.

## Measured (headless Chrome-for-Testing, 1280x800, light + dark open/closed shadow checked; scripts in scratchpad/ruler/)
Rails (ruler, h3, add, row, hit, mark, ::before mark 16/9px x 2px at left 18, current mark 3px, x, av 28px, key, tools, ib 36, status/caret CSS) already matched; width/height/rect of those equal.

| property | element | mock | frame before | after | status |
|---|---|---|---|---|---|
| foot position | .foot / .ruler-foot | y 748 (8px under foot; base padding-bottom wraps the foot) | y 756 (flush bottom; the 8px sat above the foot) | y 748; rows unchanged at the same y (margin 6 0 8, base padding 0) | fixed |
| foot width | .ruler-foot | 300 (border-box, padding-right 14) | 314 content-box, key right edge 300 | 300, key right edge 286 | fixed (box-sizing) |
| field height | .line / .ruler-field | 36 incl. 1px border, y 10 | 37, y 9.5 (content-box) | 36, y 10 | fixed (box-sizing) |
| open shadow colour | .spine:hover | rgba(0,0,0,.2) both modes | color-mix(ink 20%) = pale glow in dark | rgba(0,0,0,.2) | fixed |
| transition | .spine | width, box-shadow, background .3s | no background | + background .3s | fixed |
| tracking | chrome text (h3, ttl, me, key, status, field) | normal (only .hit span -.01em) | -.004em body / -.011em h2,h3 inherited | letter-spacing: normal on .ruler, .ruler-head, .ruler-h, .ruler-ttl; me/key labels inherit | fixed |
| title colour / weight | .ttl | crumb (app) 400 faint, "/" pale, title 600 ink (ink even unfocused) | one span 600, muted (ink only when pane focused) | same as mock | fixed (TSX) |
| title gap | .ttl | 8px | none | var(--sp-2) | fixed |
| crumb at narrow pane | .crumb, .sl | hidden at <=540px | n/a | hidden in the ruler-head container query | fixed |
| address size | .line input | 15px | 13px | calc(15px * --text-scale) | fixed (see new property) |

## Fixes
TSX: RulerPaneHead now renders `<span data-crumb>{app}</span>` and, when the view has a different title, `<span class="ruler-sl">/</span><span data-ttl>{title}</span>` (before: one span with title || app). Needed because the mock colours the app crumb and the title differently; CSS cannot split one span. No tests reference data-crumb/ruler-ttl (grep).

## New custom properties (declared in :root[data-frame="ruler"])
- --ruler-shade = rgba(0, 0, 0, .2): mock's open-ruler shadow is black in both modes; no kit shadow/colour token is that.
- --ruler-field-fs = calc(15px * var(--text-scale, 1)): mock's address is 15px (core.css inherited); no --fs-* is 15px.

## Radius-scalar decisions
Spine radius = 0.5. ruler.css uses no scaled radius token: avatar uses --r-round (not scaled, mock 50%); marks use the literal 1px (mock 1px, a drawn line, must not scale); mock --m-r (6px, toast) is not chrome here. Nothing to change.

## Pack changes proposed
None. theme.json colours equal the mock's (verified: ink/faint/hair/pale/accent computed values match).

## Shared-file changes proposed
None needed. frames.browser.mjs CASES for ruler: I did not open them; if one pins the foot rect (y 756 / height) or the title colour (muted unfocused), update to foot y 748 and title colour var(--ink). Unverified.

## Remaining differences
- Foot: mock "Vinny" + small profile line (two-line grid, line-height 1.25) and "Search ⌘K" text; frame shows name and "Search" only (content/structure in TSX).
- Row labels: mock line-height is core.css 1.55 (20.15px) vs shipped 1.45 (18.85px): sub-pixel 0.7px label offset; left (13px body/shipped lh stays).
- Mock rows carry a hint (<em>) text and the frame's Apps rows carry app icons; frame lens/rows otherwise identical.
- Mock Agent pane has its own composer line (52px, 16px, clip/model/go); the frame's Agent head has no field (structure).
- Mock nav (back/forward/reload) and star live in the head; the frame places those inside FrameField.
- Frame keeps visibility:hidden on closed labels and focus/forced-colors rules (accessibility); mock lacks them.

## Verified vs inferred
Verified by measurement: foot, field, key, shadow (dark computed value), tracking, title rects/colours (mock agent pane vs lab), and a dark open screenshot (scratchpad/ruler/after-dark-open.png). Inferred by reading: status/caret, transitions of rows, coarse-pointer sizes, container-query crumb hiding, forced-colors. Not measured: 390px width, working-status state (lab did not show it).

## Sheet: the `show` radius (mock 0, ours 24px), resolved

This is a pairing error in the measuring script, not a styling difference. `scratchpad/sheet/cmp.mjs` paired the mock's `.bar .show` with the lab's `.mt-field`. In the mock, `.show` is a transparent title span *inside* the well (no fill, radius 0, 476.5×26). The lab's `.mt-field` is the well itself: it measures 555.5,718 492.5×48 with radius 24px and fill `--field`. That is exactly the mock's `.well` box (`matte.css:145`: height 48px, border-radius 24px, background var(--well)). The lab has no element that matches the mock's `.show`, because the hosted Browser field puts its title in `.bb-pill`, and that measures 15px/500 like the mock's `.show b`. The `well` row of the same diff reported 13px text because it measured `.mt-well[data-hosted]`, which has `display: contents`. The rendered text is in `.mt-field .bb-pill` at 15px. Nothing changed. The 24px literal is half of the 48px well height (a fixed pill shape), so it stays a literal and does not use the pack radius scalar.

---

# Theme customisation under each frame (rendered, not CSS review)

Script: `scratchpad/custom.mjs`. For each pack it renders the frames lab at 1280×800, first in the default light state, then in dark (`dark=1`) with `data-accent="orange"` and `data-density="compact"` set on `<html>`. These are the attributes `state/appearance.ts` applies. I set them directly, because the lab page does not read the `mini.*` localStorage copies. Readings come from computed styles. Screenshots are `scratchpad/custom/<pack>-default-light.png` and `<pack>-dark-orange-compact.png`. I looked at the Tint and Spine renders myself.

| Pack (frame) | `--accent` → orange | ground light → dark | `--row`/`--hit` | chrome button heights (sum) | chrome elements painted in the accent |
|---|---|---|---|---|---|
| night (lamp) | #1d4ed8 → #c2570a | #eaeff5 → #07080c | 28 → 26 | 798 → 788 | skip link only (no accent-coloured chrome at rest) |
| tint (tint) | #5b4bdb → #c2570a | #ffffff → #1b1a21 | 28 → 26 | 1218 → 1172 (was unchanged before the fix below) | 16 |
| shapes (wall) | #2a33c9 → #c2570a | #fbfaf5 → #0c0d1f | 28 → 26 | 1268 → 1258 | 7 |
| poster (poster) | #0a0a0a → #c2570a | #ffffff → #0a0a0a | 28 → 26 | 1368 → 1360 | skip link only |
| matte (sheet) | #0978d1 → #c2570a | #f2f2ef → #1e1f21 | 28 → 26 | 1630 → 1626 | skip link only |
| spine (ruler) | #1c2cff → #c2570a | #ffffff → #0b0b0c | 28 → 26 | 1698 → 1688 | 12 |
| pencil (leaf) | #c6302a → #c2570a | #f8f3e8 → #252624 | 28 → 26 | 1185 → 1175 | 13 |
| pearl (island) | #16171a → #c2570a | #eceef2 → #0b0c0e | 28 → 26 | 1348 → 1338 (was unchanged before the fix below) | skip link only |
| dial (dial) | #c2410c → #c2570a | #f4f4f2 → #131314 | 28 → 26 | 1228 → 1224 | 16 |

Accent and light/dark reach every frame. In Night, Poster, Matte and Pearl, no chrome uses the accent at rest. Their mocks use ink for the selected state, so this matches the mocks (inferred from the mocks' CSS; not re-checked by hover or focus). **Defect found and fixed:** Tint and Pearl sized their chrome with the mock's fixed pixel values, so compact density changed nothing in them. Both now have compact-only rules (fine pointer) that take the kit's 2px off: `--tint-row: calc(var(--row) + 4px)`, `--tint-btn: calc(var(--icon-hit) + 4px)`, and for Island the nav keys, the field buttons and the shelf rows. The comfortable values and the coarse-pointer values are unchanged; the frames harness for both packs still passes. In the other frames, compact shrinks only the controls that use the kit's density tokens (about 4 to 10px in total), because their bar heights are the mock's fixed geometry. Text size and Classic vs Liquid Glass were not rendered.

---

# Re-capture after the fixes: before / after / mock

All nine packs were re-captured in light and dark at 1280 and 390 with `FRAME_SHOTS=<dir>` through `ui/shell/src/frame/frames/frames.browser.mjs`, one pack per browser run. All 9 runs passed (430 checks, screenshots included). Contact sheets (before | after | mock) are in `scratchpad/compare/{1280,390}-{light,dark}.png`. I looked at both 1280 sheets. At that scale the chrome of every frame matches its mock in both modes. The differences that remain are:

- **Content, all frames.** The mock panes show a page. The lab panes are empty or show "could not start", because the lab does not serve the apps. The mock's sidebar items, the "Agent is working" chip and the profile sublines are mock data, not frame styling.
- **Structural, listed per frame above.** Tint: hosted field with a lock and a split in the strip. Island: real Browser field with a lock, and pills without icons. Dial: 24px card header for the "+" button. Leaf: narrow drawer opens beside the strip so it stays clear of the macOS buttons. Ruler: no foot profile line, Agent composer line. Sheet: well icons.
- **Matte dark, after shot.** The split seam's dashed line and app loading glyphs show in the panes. This is pane state at capture time, not chrome (inferred from the shot; not re-run).

**Capture path.** The frames were not added to `tools/shots/`. `frames.browser.mjs` already captures every pack in light and dark at both widths, together with the mock render (`FRAME_SHOTS=<dir> FRAME_PACKS=<pack> node ../../apps/editor/test/run-browser.mjs src/frame/frames/frames.browser.mjs` from `ui/shell`). `tools/shots` is a lab-page matrix with its own determinism compare (`compare.mjs`). Adding nine packs × 2 modes there would duplicate that capture path without the mock pairing, so I left it out.
