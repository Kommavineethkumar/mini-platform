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
