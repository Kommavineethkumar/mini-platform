# Research: the `theme-frames` branch

Read-only research, 2026-12-08. Worktree: `/Users/vineeth-14679/Documents/Vinny/projects/mini-platform-theme-frames`. Nothing was run (no tests, no builds). "V" = verified by reading/git output; "I" = inference.

## 0. Shape of the branch (V)

- Merge base `5786140dbace81d9c71bea1c52b9962b8455690c` (2026-11-26). 75 commits ahead, 72 behind main. `git diff --shortstat main...theme-frames`: 137 files, 13,127 insertions, 515 deletions. Last commit `5f254582` (2026-11-27). All work is two days (11-26 and 11-27).
- Main since the base: its last commit touching themePack/themes is `943aeba2` (2026-12-07, "Accumulated work: ..."). Main has not touched `ui/shell/src/themes/*` since the base.
- The primary repo has no `docs/design/design-system/` content apart from the file this note creates (I only checked `ls`; empty output).

## 1. What a frame is (V)

A frame is a named, shell-built chrome layout (everything outside the panes: switcher, lists, field placement, pane heads, working signal, narrow behaviour). A theme pack selects one by name and tunes it with validated data. The pack stays data-only.

- Decision text: spec `docs/superpowers/specs/2026-11-26-theme-frames-design.md:14-16` ("the shell builds each mock's layout and drawn pieces as named parts; a pack selects and tunes them and stays data-only") and `:97-102` (one frame per design, chosen; a kit of mix-and-match parts rejected because "the mocks are not combinations of shared parts").
- Names: `ui/shell/src/state/frameOptions.ts:6` `PACK_FRAMES = ["classic","lamp","ruler","leaf","wall","poster","island","dial","sheet","tint"]`; `:22` `FRAME_OPTIONS` (closed per-frame option set); 80 lines. `classic` is the default when `frame` is absent.
- Pack parsing: `ui/shell/src/state/themePack.ts:13-14` imports/re-exports; `:160` rejects an unknown `theme.frame`; `:163` `parseFrameOptions`; `:265` `applyThemePack`; `:280` `paintPack` (shared by the live page and the preview page).
- Registry: `ui/shell/src/frame/frames/registry.ts:23-31` `FrameDef { id; Chrome; PaneHead?; field: "pane"|"focused"|"none" }`; `:51` `FRAMES = { lamp, ruler, leaf, wall, poster, island, dial, sheet, tint }`; `:54` `frameDef()` returns null for classic.
- Shell rendering: `ui/shell/src/frame/Frame.tsx:266` `const def = frameDef(packFrame.value)`; `:319` `{def ? <def.Chrome /> : (classic Sidebar/TopBand path)}`. `ui/shell/src/frame/Panes.tsx:225` does the same for pane heads.
- Scoping: every frame rule sits under `:root[data-frame="<name>"]` (registry.ts:35-36 comment).
- A pack names a frame with `"frame": "<name>"` in `theme.json` and optional `frameOptions`. All 9 built-in `theme.json` files set `frame`. Count of `frameOptions` keys in them: 0 by my grep (I: possibly the grep missed a different key spelling; I did not open them).
- Design limits (spec `:128-129`): shadows, gradients, masks, easings and SVG marks are frame-owned, not pack data. An installed pack can select and tune a frame but cannot add one (spec Goals 3).

## 2. Frames and mock themes (V unless marked)

| Frame | Mock | Pack dir | non-test ts/tsx + css LOC | field |
|---|---|---|---|---|
| `tint` | Tint | `themes/tint` | 444 + 262 | pane |
| `wall` | Shapes | `themes/shapes` | 249 + 230 | pane |
| `ruler` | Spine | `themes/spine` | 323 + 164 | pane |
| `island` | Pearl | `themes/pearl` | 354 + 264 | focused |
| `leaf` | Pencil | `themes/pencil` | 318 + 209 | pane |
| `lamp` | Night | `themes/night` | 151 + 179 | pane |
| `poster` | Poster | `themes/poster` | 286 + 238 | pane |
| `dial` | Dial | `themes/dial` | 492 + 220 | pane |
| `sheet` | Matte | `themes/matte` | 520 + 300 | focused |

All nine mock themes have a frame, a pack and a registry entry on the branch. The spec said Matte had no pack and Tint was unaudited; both now ship (`themes/matte/theme.json`, `themes/tint/theme.json` are new files).

Completeness evidence (counts of grep matches in each frame's non-test source plus css; these show a feature is addressed, not that it is correct):

- Native window drag: only `lamp` uses `DragRegion` (`lamp/LampFrame.tsx:85`, defined `frames/actions.tsx:102`). The other eight frames do not reference it by name. I did not trace whether they get drag from another path (`windowDrag.ts` is not referenced). **Undetermined.**
- Traffic-light room: shared in `frames/frames.css:24-30` (`--frame-traffic-left/top`, 76px under `.shell.traffic`) and every frame mounts `<WindowCaption />` (e.g. `dial/DialFrame.tsx:322`, `sheet/SheetFrame.tsx:426`). V that the mechanism exists for all nine.
- Keyboard: `onKeyDown/Arrow*/Escape` matches: lamp 0, wall 0, tint 4, ruler 7, leaf 4, poster 3, island 4, dial 13, sheet 3. Lamp and wall have none in their own files (I: they rely on shared buttons; unverified). Commit `5f254582` is a Tint tab-order check.
- Narrow: matches for `narrow`: dial 0, lamp 1, island 1; ruler 6, leaf 11, wall 8, poster 10, sheet 23, tint 21. Spec says Pearl and Matte keep their own layout, so low counts may be by design (I).
- Overlays/palette/account menu/split/new: every frame references palette, account/context menu and split/new actions through `frames/actions.tsx`. Overlays themselves stay in `Frame.tsx` (spec `:135-137`).
- Pane heads: every frame defines `PaneHead` or none (field `"pane"` frames host Browser's band in the pane head via `frames/FrameField.tsx`).
- Per-frame tests: 23 test files under `frames/`, 135 `it(`/`test(` calls; per-frame browser cases in `frames.browser.mjs`, `frames.dial.browser.mjs`, `frames.night.browser.mjs`, `frames.shapes.browser.mjs`. `lamp` has the thinnest unit coverage (15 test LOC).

## 3. Frames vs classic shell (V)

- Shared state, forked presentation. `frames/model.ts` (99 lines) is "shared, pure selectors every theme frame reads", built on the same store data the sidebar reads (apps, tabs, chats, focused app rows, working state). `actions.tsx` (105), `useCurrent.ts` (60), `indicator.ts` (112, sliding mark), `FrameField.tsx` (88), `Seam.tsx` (159), `drawer.ts` (41), `narrow.ts` (26), `frames.css` (84) are the shared kit. Shared total about 830 lines including `registry.ts`.
- Per-frame code is 150-520 lines of TS + 160-300 lines of CSS, about 3,000 TS + 2,100 CSS across nine frames. Presentation is forked (each frame has its own component tree and CSS); state and actions are not. Rendering of panes, app iframes, overlays, palette and layout editor stays in `Frame.tsx` (V).
- Classic path: `Frame.tsx` diff is small (20 lines changed); `Sidebar.tsx` -47 lines (it stops drawing pack switcher/list placements; commit "the classic shell no longer draws a pack's switcher or list placements"); `Panes.tsx` 7 lines; `TopBand.tsx` unchanged.
- Import discipline: registry.ts:47-50 forbids frame modules from importing `commands`, `paneCommands`, `TopBand`, `ViewActions`, `Frame`, `Panes` (import cycle); guarded by `src/importOrder.ui.test.ts` (named in the comment; I did not open it).
- Duplication I observe: each frame re-implements its own app list, row rendering and narrow layout on top of the shared selectors. `wall` 14, `tint` 40, `sheet` 7 raw hex literals in CSS; the rest use `var()`. No frame has `!important`.

## 4. Theme format changes (V)

- `theme.frame` added; default `classic`. `theme.frameOptions` added: closed, per-frame, clamped numbers, colours contrast-checked (spec `:117-120`).
- New optional tokens `fill`, `line`, `find`, `on-find`, with `find` and `on-find` required together (`themePack.ts:81,110,148`); `field` formerly fell back to `raised` (spec `:114-116`).
- Retired: `layout.switcher`, `layout.lists`, `layout.field` (`themePack.ts:48` `RETIRED_LAYOUT`). Commit `bf790b76`: "a retired layout key loads with any value and is dropped on save". So saved user packs still load; the key is ignored (`:195`) and removed when saved. Commit `b449fce4`: "the pack message stops sending layout.field". `data-pack-switcher`/`data-pack-lists` attributes: my grep of non-test source found none left (output empty).
- `PACK_SIDEBARS`, `PACK_NARROW`, etc. remain as layout fields for classic.
- Docs: `ui/mock/THEME-FORMAT.md` (58 lines changed), `docs/CONTRACT.md` (2), `sdk/js/src/{index,mini,protocol}.ts`, `sdk/types/index.ts`, `sdk/js/test/pack.test.ts` (+36), `crates/mini-host/src/assets.rs` and `tests/host.rs` (+15).
- Migration: no migration script; compatibility is by tolerance on load (retired keys accepted and dropped on save). The spec said retired keys would stay parsed "for one release" (`:124-126`); the branch retires them outright (I: a change from the spec).

## 5. Gallery of live previews (V)

- `ui/shell/src/pages/themes/index.tsx` (92 lines, `ThemesPage`) and `pages/themes/FramePreview.tsx` (62). Opened from Settings: `pages/settings/ThemePacks.tsx:51` button "Open the gallery" calls `openCore("themes")`. Preview rendering uses `applyPreview` in `state/packPreview.ts`, sharing `paintPack` so a preview "cannot draw a pack differently" (`themePack.ts:278`). Tests: `pages/themes/themes.ui.test.ts`, `themes.browser.mjs`. Lab pages: `ui/shell/lab/{frames,themes,band,widgets}/`.

## 6. Tests and status (partly undetermined)

- Added: per-frame `*.ui.test.ts`, pure-logic tests (`model`, `registry`, `useCurrent`, `indicator`, `drawer`, `Seam`, `lens`, `pairs`, `dock`, `pull`, `shelf`, `side`, `shapes`, `dial`), `FrameField.ui.test.ts`, `narrow.ui.test.ts`, `browserBand.ui.test.ts`, SDK `pack.test.ts`, Rust `host.rs`, `apps/editor/test/run-browser.mjs`, themes gallery tests.
- Final status: no status note, TODO or failing-test marker found. Grep for `TODO|FIXME|not yet|later project|pending` in the spec, plan and THEME-FORMAT returned only the spec's "app interiors are a later project" (`:242,:255`) and a plan comment about "not yet registered" frames (plan `:136`). The plan has 35 unticked checkboxes and 0 ticked (V), yet commits show all phases built (I: plan boxes just weren't maintained). Whether checks pass: **not determined** (tests not run, no CI info read).
- Last commit `5f254582` fixes a Tint tab-order check flake ("waits for a settled list, starts from a fixed point, ... app frames inert"), so the final day was still stabilising tests (I).

## 7. Docs on the branch about this work

1. `docs/superpowers/specs/2026-11-26-theme-frames-design.md` (268 lines). Audit of why seven packs only carry colour; defines `frame`/`frameOptions`, frame registry, field hosting, 11 phases. Header: "Status: draft for approval. Nothing is built." (stale; owner approval recorded at `:236-238`).
   - Goal (`:62-63`): "With a pack chosen, Mini's window chrome matches that pack's mock at 1280px and 390px, in light and dark: layout, drawn pieces, type, motion."
   - Remaining: "app interiors are a later project" (`:241-242`); "Left to the builder" (`:260-268`): how frames measure room for Browser's toolbar and behaviour in runtime window/locked/narrow tiers, exact `frameOptions`, how `classic` and the layout editor (`LayoutEditHost`) interact with non-classic frames.
   - Reason not merged: none stated.
2. `docs/superpowers/plans/2026-11-26-theme-frames.md` (333 lines). Task-by-task plan, one commit per phase, at most five files each, 35 unticked boxes. No stated unmerged reason.
3. `ui/mock/THEME-FORMAT.md` (rewritten): the format contract for packs with frames. Retired fields listed.
4. `docs/CONTRACT.md` (2-line tweak).

Also on main and the branch (not by this work): `docs/design/liquid-glass-and-widget-themes.md`, `docs/design/continuous-sidebar-and-modular-surfaces.md`, `docs/design/browser-chrome-in-topbar.md`, `docs/design/mini-vision/*`. I did not read them.

No reason for non-merge is recorded anywhere I looked (spec, plan, commit subjects, last four commit bodies empty).

## 8. Mergeability (V)

`git merge-tree --write-tree --name-only main theme-frames` result tree `67311f6d9a64...`: **8 conflicted files**:

| File | Main commits since base | Main change (shortstat vs base) |
|---|---|---|
| `crates/mini-host/src/assets.rs` | 1 | +368/-119 |
| `tools/lint-baseline.json` | 3 | +29/-30 |
| `ui/shell/src/api/client.ts` | 2 | +96/-9 |
| `ui/shell/src/frame/Frame.tsx` | 1 | +38/-78 |
| `ui/shell/src/frame/Sidebar.tsx` | 3 | +20/-14 |
| `ui/shell/src/frame/popups.audit.test.ts` | 1 | +2 |
| `ui/shell/src/main.tsx` | 1 | +24/-5 |
| `ui/shell/src/state/themePack.ts` | 1 | +31/-13 |

Auto-merged cleanly: `agent.css`, `host.rs`, `CONTRACT.md`, sdk files, `Panes.tsx`, `FrameLayer.tsx`, `sidebar.css`, `launcher.ts`, `store.ts`. Textual merge success does not prove semantic success (I). `themePack.ts` and `Frame.tsx` are the load-bearing conflicts; `assets.rs`, `lint-baseline.json` are mechanical (I).

## 9. What the branch does not address (mixed)

- Type scale: not addressed. The branch's pack data is colours, one radius (clamped at `PACK_RADIUS_MAX`), density enum and `frameOptions`; no type/space tokens (V from themePack.ts grep). Kit `ui/kit/src/tokens.css` on main already has `--fs-micro/-sm/-meta/-body/-lead/-title/-head`, `--r-xs…--r-2xl`, `--text-scale`; no space scale seen in my grep (I: may exist under another name).
- Hard-coded values: each frame CSS has 90-264 literal px values (lamp 101, ruler 90, leaf 103, wall 124, poster 141, island 180, dial 146, sheet 264, tint 182) and some hex (tint 40, wall 14, sheet 7), copied from mocks. They do not use the kit's radius/type/space tokens as a scale. V on counts; the interpretation is I.
- Kit components: frames draw their own rows, buttons and indicators instead of kit components (I from the registry comment and file layout; not audited component by component).
- `docs/design/mini-vision` feature set: nothing on the branch relates to it (V: no changes under that path).
- Matches the owner's "chrome structure per theme" need, not "consistent design system across the product". App interiors (Browser new-tab, chat, plan steps) explicitly out of scope.

## 10. Assessment (I)

Recommendation: **adopt as the foundation, via a rebase/port rather than a literal merge, and treat the frame layer as the structural half of the design system.** Reasons: it already covers all nine themes with a data-only pack contract; shared model/actions keep state single-sourced; scoping is by `data-frame`; the pack format change has a tolerant load path. A fresh plan would redo the same audit and the same nine components.

Do not merge blindly: (a) 72 main commits and 8 conflicts, and it is two days of fast work with no recorded verification; (b) nine forked CSS files full of mock-derived literals fight a fixed type/radius/space scale; (c) native drag for eight frames and the layout-editor interaction are unverified.

Finishing would take: rebase onto main (resolve 8 files, `Frame.tsx`/`themePack.ts` by hand); run the branch's own check suite and the new browser cases and fix failures; confirm window drag, traffic-light room, keyboard and narrow behaviour per frame; resolve the spec's "left to the builder" items; then a token pass replacing literals with kit scales (the real design-system work, separate phases of at most five files). Cherry-picking alone is weaker because the frame files depend on the `themePack.ts`/`frameOptions.ts`/registry changes.

## Not determined

Whether any checks pass; per-frame native drag outside `lamp`; contents of `frameOptions` in built-in packs; any reason the branch was stopped (none recorded).
