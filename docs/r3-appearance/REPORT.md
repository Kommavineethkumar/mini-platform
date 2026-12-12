# Appearance matrix: report

Branch `fix/r3-appearance-matrix` (pushed to `origin/fix/r3-appearance-matrix`), worktree `../mini-platform-r3-appearance`, port 7502.

**Branch name.** The task message named the branch `fix/r3-appearance`; the task file's first line and the existing worktree
name it `fix/r3-appearance-matrix`. The work is on `fix/r3-appearance-matrix`, where the earlier run had left it. No branch
called `fix/r3-appearance` was created.

**State at the end.** `pnpm -r typecheck` passes. `node tools/lint-style.mjs` says ok (no baseline raised). Kit suite: 35 files,
796 tests pass. Shell suite: 330 files pass, 2 skipped; 3652 tests pass, 10 skipped. Shell browser tests run here:
`switch.browser.mjs` (90 of 90 switches equal a fresh load) and `frames.tint.browser.mjs` (no failure). The other shell browser
files were not re-run. `origin/release/visual-combined` was fetched and merged before the last push: it had nothing this branch
lacked ("Already up to date"). Host, dev server and browsers are stopped.

Screenshots named below are in `docs/r3-appearance/shots/`. The full captures (about 1,100 states) are in the git-ignored
`.r3/out/` of the worktree and are not committed.

## Defects fixed

Contrast figures are measured from pixels (the capture, and the same capture with the ink hidden) unless marked otherwise.

| # | Theme | Scheme | Size | Option | Before | After | Commit | Screenshot |
|---|---|---|---|---|---|---|---|---|
| 1 | Pencil | dark | 1440 | Sidebar colour: Orange | key hint "⌘K" 4.03:1, account context "Personal" 4.14:1 | 5.37:1 lowest text | `3c05cbbe` | `sidebar-colour-pencil-dark-orange-before.png`, `-after.png` |
| 2 | Pencil | dark | 1440 | Sidebar colour: Green | 4.13:1, 4.24:1 | 5.51:1 | `3c05cbbe` | |
| 3 | Pencil | light | 1440 | Sidebar colour: Blue | 4.35:1, 4.36:1 (rest and hovered) | 5.56:1 | `3c05cbbe` | `sidebar-colour-pencil-light-blue-before.png`, `-after.png` |
| 4 | Pearl | dark | 1440 | Sidebar colour: Orange / Green / Blue | island label ("Home", "Settings") 3.49 / 3.55 / 3.85:1 | 4.85 / 4.92 / 5.34:1 | `3c05cbbe` | `sidebar-colour-pearl-dark-orange-before.png`, `-after.png` |
| 5 | Pearl | light | 1440 | Sidebar colour: Orange / Green / Blue | island label 4.17 / 4.20 / 4.00:1 | 5.33 / 5.37 / 5.11:1 | `3c05cbbe` | |
| 6 | Classic | light | 1440 | Sidebar colour, Tidy chip | rest 4.49:1 (Blue); hovered 4.38 (Orange), 4.41 (Green), 4.17 (Blue) | rest 5.20–5.48:1; hovered 4.83–5.11:1 | `3c05cbbe` | |
| 7 | Dial | light | 1440 | none (hovered row) | row hint 4.13–4.19:1 while hovered | no failure on re-measure (figure not recorded) | `8498ab06` | |
| 8 | Pearl | dark | 1440 | none (hovered search key) | shortcut 4.48:1 while hovered | no failure on re-measure (figure not recorded) | `49a38eb2` | |
| 9 | every pack | both | all | Increase contrast (setting and system) | did nothing to the pack's greys and hairlines; the kit's values would have lowered contrast in some packs | raises or keeps every grey: e.g. Night dark muted 9.01 → 11.74:1, hairline 1.17 → 1.62:1; Poster light faint 6.33 → 6.64:1. Muted ≥ 7:1 and faint ≥ 4.5:1 in every pack (unit test) | `bf39a5c2`, `06029f0c` | `pearl-increase-contrast-after.png` |
| 10 | Pearl | both | all | Accent | current app's pill kept the theme's own colour | follows the accent; 0 px of the own accent left | `6ae15e20` | |
| 11 | Night | both | all | Accent | lamp light, halo and marks kept the theme's own colour | follow the accent; 0 px left | `fd632b45` | |
| 12 | Matte | both | all | Accent | lit key, marks and focus rings kept the theme's own blue | follow the accent; 0 px left | `5956b743` | `accent-pink-matte-light-before.png`, `-after.png` |
| 13 | Pearl | both | all | Reduce transparency, Increase contrast | island stayed translucent with a backdrop blur | solid surface, no blur, 1px edge | `393d4a44` | `pearl-reduce-transparency-after.png` |
| 14 | Dial | both | all | Motion (system reduced) | the ring kept turning; Motion: Full was ignored in Dial and Tint when the system asked for reduced motion | nothing moves under reduced motion; Full is honoured | `5f4d2023` | |
| 15 | nine packs with no top bar | both | all | Top-bar island | offered, did nothing | the row is replaced by "This theme has no top bar; the island shows in the Classic look." | `fab991aa` | `appearance-no-top-bar-note-after.png` |
| 16 | any switch away from Classic | both | all | theme switch | `--tb-right-w: 278px` stayed on the root | removed; switch equals a fresh load | `e863431e` | |
| 17 | Poster | both | 1000 | Text size Large, Larger | Search, Inbox and Layout needed 217px (Large) and 238px (Larger) of a 200px row; Layout ran 12px over the page beside the rail | keys wrap; 0px over at every text size, density and width | `c5562b53`, `8f4a384b` | `poster-1000-larger-before.png`, `-after.png` |
| 18 | Classic | both | all | every Text size (found at Small) | "N loose tabs" button 15.4px tall at Small, 17.2 Default, 19.7 Large, 22.3 Larger (target is 24) | 32px at every size and density | `d21b98d0` | `loose-tabs-small-before.png`, `-after.png` |
| 19 | Tint | both | 390 and 420, Browser in view | none (base layout) | strip content needed 448px of 374px; More and the view's menu were 66px past the window edge and clipped | all nine strip controls inside the window at 390 and 420 as a web page | `546e2805` | `tint-390-strip-before.png`, `-after.png` |

Notes on the fixes:

- Rows 1–6 are one change. A coloured sidebar now steps its muted and faint greys toward the ink (`--muted-washed`,
  `--faint-washed`, `--agent-ink-washed` in `ui/shell/src/styles.css`), and each frame's washed surface takes the stepped greys.
  The "before" figures in rows 1–5 come from the running build with that step switched off by an injected style rule, not from
  an older build.
- Row 7's commit (`8498ab06`) also carries the one-line Dial part of the sidebar-colour change; it was staged with it by mistake.
- Row 19 is fixed for a 390px window as a web page. With macOS window buttons present the strip still clips at 390 and 420, but
  the Mac main window cannot be narrower than 960px (`crates/mini-desktop/src/window_state.rs`), so that case was left.
- Tests added: `ui/shell/src/frame/sidebarColour.test.ts`, the Increase-contrast cases in `ui/shell/src/state/themePack.test.ts`,
  `capabilities.test.ts`, and stylesheet assertions for Poster, Tint and the loose-tabs row.

## The theme-switch check

`ui/shell/src/frame/frames/switch.browser.mjs` is in the shell's `test:browser` list (commit `19c315c9`). It walks all 90 ordered
theme pairs through the Theme pack control, in dark with accent Pink, Increase contrast on and Compact density, and compares the
root attributes, inline style, body attributes, injected style sheets, resolved tokens and shell structure with a fresh load of
the target theme. Result: 90 of 90 equal, in 22–42 seconds. With fix 16 reverted it fails with
`inline.--tb-right-w: "278px" after the switch, undefined on a fresh load`.

One thing it allows by design: a pack that places the sidebar as a rail leaves the sidebar collapsed after you move on
(`state/packLayout.ts`, covered by its own test), so each switch is compared with a fresh load in the same sidebar state.

## Checked and found clean

- **Every option, every theme, 1440 and 390**: 10 themes × light/dark, 19 option states each (380 states per width). Every option
  applies through its Settings control, the control shows the applied value, and every option restores. No page errors.
- **1000 and 700**: 40 cells, 320 states. The only findings were row 17 and the two borderline readings listed below.
- **Pencil and Pearl sidebar colour on the running build** (port 7502, built shell, real API, Notes/Files/Dashboard installed):
  light and dark × Clear/Orange/Green/Blue, rest and every row hovered, selected row included. Text: 0 failures, lowest 4.54:1
  (Pearl dark, Clear), lowest with a colour 4.85:1. Icons: 17 measured per Pencil cell, 6 per Pearl cell, lowest 4.25:1
  (Pencil light Blue, hovered Notes row). No control on these surfaces draws a border or ring, so there was no boundary to measure.
- **Sidebar colour in the other themes that offer it** (Classic, Night, Spine, Dial, Tint), in the lab build: 0 failures.
  Shapes, Poster and Matte do not offer Sidebar colour.
- **Reload on the running build**: 20 cells (10 themes × light/dark) with Motion Reduced, Text size Large, accent Pink, Compact,
  Reduce transparency on, Increase contrast on, Sidebar colour Green. Root state, tokens, sizes and control values are identical
  after reload, and every animation frame of the reload (about 240 per cell) already carries the settled values: no flash.
- **Accent reaching every surface**: after rows 10–12, no pixel keeps a theme's own accent once another is picked, in shell,
  menu, palette, dialog, toast and the Appearance page. Leftovers examined and not accent: the app-pile illustration in Classic,
  the agent-coloured "Open agent panel" item, Shapes light's wall colour (the pack's own named colour), and Poster and Pearl,
  whose accent is their ink.
- **Accent text contrast**: already covered for every preset × pack × scheme by the existing unit tests (`accentText.test.ts`,
  `accentMark.test.ts`, `accentFillUse.test.ts`), so the kit contrast matrix was not extended.
- **Reduced motion** (system and setting): nothing moving or stuck in any theme after row 14.
- **System scheme change while open**: equals a fresh dark load in every theme, and returns.
- **Reduce transparency**: no backdrop blur left in any theme after row 13.
- **Forced colours**: every theme draws its text, borders and selected row in system colours. Judged by eye from contact sheets
  (`forced-colours-dark-all-themes.png`, `forced-colours-light-all-themes.png`), not measured.

Borderline readings left unchanged, both anti-aliasing on thin glyphs where the colours themselves pass:

- Spine light, Text size Small, menu shortcut "⇧⌘E": 4.38:1 from pixels, 4.85:1 from the colours.
- Matte dark, Text size Small, segmented control "On": 4.41:1 from pixels, 4.51:1 from the colours.

## Not checked, and why

- **Liquid Glass look**: needs macOS 26 native glass; the control is disabled in a browser and there is no desktop build here.
- **WebKit**: every measurement is from Chromium. A WebKit pass was not run.
- **First paint of the theme pack before the bundle loads**: belongs to the unmerged `origin/fix/r2-first-paint`. On this branch
  the first animation frame already has the pack applied, but anything earlier than the first frame was not captured.
- **Full shell browser suite**: only the two files named above were run. There is no Google Chrome on this machine; they ran on
  Playwright's headless Chromium through `CHROME_PATH`.
- **Dial and Pearl hover fixes (rows 7, 8)**: re-measured as passing, but the after figures were not recorded.
- **Night and Pearl accent (rows 10, 11)**: no before picture was kept; the after state is the pixel count above.

## For whoever merges

- A trial merge with `origin/fix/r3-interaction-states` conflicts in three files: `ui/shell/package.json` (both add a file to
  `test:browser`; keep both), `ui/shell/src/frame/frames/lamp/lamp.css` and `ui/shell/src/frame/frames/sheet/sheet.css` (take
  their selectors and extra rules, keep this branch's `--lamp-c` and `--mt-ring` so the marks follow the accent).
  `origin/feat/r3-motion` merges cleanly.
- On Node 26 the shell tests need `NODE_OPTIONS=--no-experimental-webstorage`; CI's Node 22 does not.
