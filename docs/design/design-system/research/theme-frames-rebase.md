# Theme frames brought up to date with main

2026-12-08. Worktree `../mini-platform-theme-frames-rebased`, branch `design-system/theme-frames-rebased`, cut from
`theme-frames` at `5f254582`. Main at `e4f47168`. Merge base `5786140d`. Nothing pushed; `theme-frames` and `main` untouched.
Follows `theme-frames-branch.md` (the assessment, in the main checkout, untracked).

## What was done

- **Merge, not rebase.** `git merge --no-ff main`. Of the eight files that conflict, `ui/shell/src/main.tsx` is changed by 10
  branch commits and `ui/shell/src/state/themePack.ts` by 8, so a 75-commit rebase would resolve the same files many times
  over. A merge resolves each file once and keeps the branch's history as it was.
- Commits on the branch:
  - `787f50af` Merge main into theme frames (conflict resolutions only)
  - `7aface24` Theme frames: take main's ShellApp, and count Matte and Tint among the lazily checked packs (fixes for code
    that merged cleanly but no longer type-checked or tested)
  - this document

## Conflicts and how each was resolved

| File | Main's side | Branch's side | Resolution |
|---|---|---|---|
| `crates/mini-host/src/assets.rs` | Shell files embedded at build time (`ShellFile` table), the stored gzip served as is | `frame-ancestors 'none'` → `'self'` on every shell response, so the Themes gallery can iframe the shell's own page (`?preview=`) | Main's code, branch's `'self'`. All 4 CSP sites in the file now say `'self'`; `tests/host.rs::the_local_shell_may_frame_itself_and_nothing_else` passes (after a shell build, see below). |
| `tools/lint-baseline.json` | Lowered 26 Biome rules and 4 clippy lints (Biome total 12701 → 11956, clippy 96 → 87) | Lowered 2 counts (`noUnusedImports` 44 → 43, `noNonNullAssertion` 7810 → 7809) | Main's file. Both branch decreases are lower still on main. `pnpm lint --update` was run to regenerate and refused ("refusing to raise counts"), because main itself already overshoots 8 Biome rules (below). The file is byte-identical to main's. |
| `ui/shell/src/api/client.ts` | `RelayRpc` from `@mini/sdk/relay-rpc` | Added `PREVIEW` import (a pack preview makes no request) | Both: main's import path, branch's `PREVIEW`. |
| `ui/shell/src/frame/Frame.tsx` | Shell `ref`, `--sbw` via `sidebarWidthPx()` and `useSidebarWidthVar`, `BandDock` in `<main>`, `bandDockResizing` in `.is-resizing` | `def ? <def.Chrome/> : (Sidebar, sb-edge, TopBand)`, `style` unset under a frame | Main's root element and `<main>`, with the branch's switch around the sidebar and top band and `style={def ? undefined : …}`. The conditional is a single child slot, so `<main>` (and the panes) keeps its position when the frame changes. |
| `ui/shell/src/frame/Sidebar.tsx` (imports) | `beginPaneDrag` import, `Grip, type GripProps` (new `WidthGrip`) | `attention`/`useAppButton` from `sidebar/appButton`, `AccountMenu` from `sidebar/AccountMenu` | Union, minus `beginPaneDrag`: the branch moved the app button's drag into `appButton.tsx`, so Sidebar no longer calls it. |
| `ui/shell/src/frame/popups.audit.test.ts` | Registered `frame/lasso.css`, `frame/lassoCapture.css` | Registered `pages/themes/themes.css` | All three entries. |
| `ui/shell/src/main.tsx` (4 hunks) | Lazy command list (`commandsLoader`), `preloadWindow()`, idle prefetch of Palette/PopWindow, `void init()` moved out of App | Frame CSS imports; all boot code inside `bootShell()`; `?preview=` mounts `PackPreview` instead | Main's boot sequence, wholly inside `bootShell()`, so a preview boots nothing (no bridge, no `init`, no request). One change of mine: `PackPreview` is now `import()`ed on demand instead of statically, since it reaches Sidebar/TopBand/the registry and main had split the frame out of the entry; the build shows `PackPreview-*.js` as its own 3 kB chunk. The 10 frame CSS imports stay in the entry, as on the branch. |
| `ui/shell/src/state/themePack.ts` | Built-ins checked lazily on first read (`BUILTIN_FILES` + getters, `BUILTIN_IDS` read unchecked) | Added `matte` and `tint` to the eager `BUILTIN_PACKS` | Main's lazy structure, with `matte` and `tint` appended to `BUILTIN_FILES`. |

Follow-up commit `7aface24` (merged cleanly, then failed checks):

- `pnpm typecheck`: main narrowed the shell's app list to `ShellApp` (slim manifest). `frame/frames/model.ts` (`ChromeApp`,
  `chromeApps`), its test, and `frame/sidebar/appButton.tsx` (`useAppButton`) took `InstalledApp`; now `ShellApp` (type-only import).
- `state/themePackLazy.test.ts` (new on main): expected 7 built-ins (now 9: Matte, Tint) and read `packFieldPlace`, which the
  branch retired in `b449fce4` ("the field's place comes from the frame"). The assertion now reads `packFrame` and expects
  `"classic"`: the same promise (no built-in is read when no pack is chosen) through the signal that replaced it. Judged a
  mechanical consequence of the branch's deliberate removal, not a behaviour the two sides disagree about. Flagging it for review.

## Checks (merged tree = commit `7aface24`) versus main (`e4f47168`, exported with `git archive` to a scratch dir)

| Command | Merged | Main |
|---|---|---|
| `pnpm install --frozen-lockfile` | ok | ok |
| `pnpm typecheck` | pass (after `7aface24`; 3 errors before it) | pass |
| `pnpm --filter ./ui/kit test` | pass, 22 files / 372 tests | pass, 22 / 372 |
| `pnpm --filter ./ui/shell test` | pass, 284 files (+2 skipped) / 3123 tests (+10 skipped) | pass, 257 (+2) / 2885 (+10) |
| `pnpm lint` | fail: same 8 Biome rises as main; `noNonNullAssertion` 7444 (main 7445); `noUnusedImports` fell to 40 (baseline 41); clippy 87 in 38 lints, no rise | fail: 8 Biome rises (`useAriaPropsSupportedByRole` 81/79, `noCommaOperator` 74/73, `noUnusedFunctionParameters` 20/19, `noNonNullAssertion` 7445/7427, `useTemplate` 522/519, `noAssignInExpressions` 208/207, `noExplicitAny` 1603/1601, `noImplicitAnyLet` 9/8) plus `clippy:dead_code` 1/0 |
| `pnpm lint --update` | refused (main's rises), baseline unchanged | not run |
| `cargo check -p mini-host --tests` | pass (1 warning: `ShellFile::new` unused when `ui/shell/dist` is absent) | not run |
| `cargo test -p mini-host --test host the_local_shell_may_frame_itself` | pass after `pnpm --filter ./ui/shell build`; fails with 404 on a fresh worktree with no `ui/shell/dist` | not run |

The merge adds no lint diagnostics; the ratchet fails on main's own overshoots. Main's `clippy:dead_code` is the same
`ShellFile::new` warning and appears only without a shell build (the scratch export had none; the worktree had one).

Not run: `pnpm test:browser` (includes `frames.*.browser.mjs`, the only checks of frame geometry, traffic-light clearance and
the gallery preview), `pnpm test` for the other workspace packages, the full `cargo test`, and the app itself.

## The nine frames (read from code, not run)

Drag: the shell drags the window only through `windowDrag` (JS mousedown → `{"type":"window","op":"startDrag"}` IPC), which
starts a drag only when the press lands on the region element itself, a `.tb-title`, or a `.window-drag-space`.
`-webkit-app-region` does nothing in WKWebView. Traffic lights: `frames.css` sets `--frame-traffic-left: 76px` and
`--frame-traffic-top: var(--frame-top)` on `.shell.traffic`, so `--frame-traffic-top` is 0 for every frame whose `--frame-top` is 0.

| Frame | Registered | Built-in pack | Drag region in its chrome | macOS traffic-light inset |
|---|---|---|---|---|
| tint | yes | Tint | **none** | yes: `.tint-top` starts at `--frame-traffic-left`; strip padding uses it; browser test checks it |
| wall | yes | Shapes | **none** | yes: `.shell.traffic .wall { padding-top: 40px }` |
| ruler | yes | Spine | **none** | **no**: `.ruler-run` pads `6px + --frame-traffic-top` = 6px; 56px ruler and stage start at y 0 under the lights |
| island | yes | Pearl | **none** | **no**: chrome is at the bottom centre (clear), but the stage starts at (0,0) under the lights |
| leaf | yes | Pencil | **none** | **no**: `.leaf` pads `16px + --frame-traffic-top` = 16px, x from 20px: its top row sits under the lights |
| lamp | yes | Night | yes: `DragRegion` `.lamp-strip` + `.window-drag-space` | yes: strip left pad from `--frame-traffic-left`, rail top from `--frame-traffic-top` (= strip height) |
| poster | yes | Poster | **none** | yes: `--po-traffic: 28px` wide; `--frame-traffic-left` narrow |
| dial | yes | Dial | **none** | **no**: dial is bottom-left (clear), but the stage starts at (0,0) under the lights |
| sheet | yes | Matte | **none** | yes: `--mt-top: 36px` and strip padding under `.shell.traffic` |

All nine render `WindowCaption` (Windows caption buttons only).

## Remaining work before this branch can merge

1. **Window dragging in 8 of 9 frames.** Only Lamp wraps chrome in `DragRegion`. Under Tint, Wall, Ruler, Island, Leaf,
   Poster, Dial and Sheet the macOS window can't be moved, because the classic sidebar's and top band's drag areas aren't drawn.
   Each needs a `DragRegion` (or a `.window-drag-space`) on bare chrome, plus a test like `windowDrag`'s.
2. **Traffic lights in Ruler, Leaf, Island, Dial.** `--frame-traffic-top` is 0 for frames with `--frame-top: 0`, so those
   frames don't clear the lights. They need a real top inset (Wall's `40px`, Poster's `28px`) and a browser case like Tint's.
3. **Browser suites.** Run `pnpm --filter ./ui/shell test:browser` (frames, night, shapes, dial, themes gallery) on the merged tree.
4. **Main's new surfaces under a frame.** Check the band dock (`BandDock`, `--bdock-h`), the Thread sidebar layout (Classic
   only), Lasso, and the WebKit-view lifecycle (`e4f47168`, `102afabc`) with a frame chosen: switching frames must not
   remount `<main>`/panes (by reading, it doesn't), and a frame's stage inset must leave room for the dock.
5. **Entry weight.** The 10 frame stylesheets load in every window's entry CSS, including the palette, menu-bar and island windows.
   Main has been moving code out of the entry; consider loading them with the frame.
6. **Lint ratchet.** Not caused by the merge: main's 8 Biome overshoots must be fixed on main. Then run `pnpm lint --update` here
   to lock in `noUnusedImports` 40.
7. **Review** the `themePackLazy.test.ts` change (`packFieldPlace` → `packFrame`) and the `'self'` CSP with whoever owns the host.
8. The assessment's open items (unchecked plan boxes, per-frame keyboard and narrow behaviour, the spec's "later" items) still apply.

## Window drag and traffic lights in the frames (commits `e6c17c3c`, `6206ffff`)

Remaining items 1 and 2 above, fixed in code; not checked in the real app (nothing here runs the macOS window).

**Shared mechanism.** Chrome that drags the window carries `data-window-drag` (`DragRegion` now sets it instead of its own
`onMouseDown`); `windowDrag.ts` delegates `mousedown` for it as it already did for `.pop-bar`, so the rules stay one: bare ground
or a `.window-drag-space` drags, a double press zooms, controls and `.nodrag` keep their presses. The room for macOS's buttons
is `--traffic-w: 80px` / `--traffic-h: 40px` in `styles.css` (the native lights cover x 16–70, y 18–32: `macos.rs`
`LIGHTS_X` 16, `LIGHTS_CENTRE_Y` 25, 14px buttons 20px apart). `frames.css` reads them into `--frame-traffic-left` (was a 76px
literal) and `--frame-traffic-top` (now at least `--traffic-h`, was `--frame-top`, i.e. 0 for most frames). The element a frame
puts at the window's top-left spreads `trafficProps()` (`data-traffic`, macOS only, the same test as Frame's `.traffic`, which
now calls `trafficLights()`). A frame with no top bar renders `WindowBand`: a strip above the stage that on macOS is
`--traffic-h` tall, drops the stage below it (`:has(.frame-band[data-traffic])`) and drags the window; it lies above the stage,
not over it, so it takes no press from a tab or pane. Classic keeps its own `80px` literals: three existing tests pin them as text.

| Frame | Drag area | Traffic inset |
|---|---|---|
| tint | `.tint-side` bare ground, `.tint-top` row | `.tint-top` from `--frame-traffic-left` (80px) |
| wall | `.wall` bare ground | `.wall[data-traffic]` pads `--traffic-h` |
| ruler | `WindowBand` right of the ruler, `.ruler` bare ground | band drops the stage 40px; `.ruler-run` pads 6px + 40px |
| island | `WindowBand` across the top | band drops the stage 40px |
| leaf | `.leaf` and `.leaf-strip` bare ground | both pad their top by `--frame-traffic-top` (40px) |
| lamp | `.lamp-strip` (`DragRegion`) + `.lamp-grow` | unchanged: strip left, rail top |
| poster | `.po-field` bare ground | unchanged: `--po-traffic` 28px (wide), `--frame-traffic-left` (narrow) |
| dial | `WindowBand` across the top | band drops the stage 40px |
| sheet | `.mt-strip` bare ground + `.mt-grow` | unchanged: `--mt-top` 36px |

`frames/frameWindow.ui.test.ts` runs over `FRAMES`: per frame, every `[data-window-drag]` region and its `.window-drag-space`
posts `startDrag` once (a double press `zoom`), no button, link, tab or `[tabindex]` press posts anything, secondary/modified
presses and a non-desktop window post nothing, and `data-traffic` is present on macOS and absent on Windows and in a browser.
A frame added to `FRAMES` without a drag region or `trafficProps` fails it.

Still open:
- **Not verified in the app or in a real layout.** happy-dom applies no CSS; whether each inset clears the lights is by
  reading, except Tint's top row: `pnpm --filter ./ui/shell test:browser` (all nine packs, themes, gallery) passes with no
  FAIL, and its Tint check measures the top row at the inset with `.traffic` on. No other pack's check measures the lights.
- **Narrow widths.** Where the column at the top-left is narrower than the lights (leaf's 44px strip, wall's 64px rail, tint's
  hidden side, which starts the stage at x 8) the lights still overlap the stage's top-left corner. A `WindowBand` (or
  `--frame-top` on those media queries) would fix it.
- **Full screen.** macOS hides the lights in full screen (`place_traffic_lights` skips it) but the shell has no full-screen
  signal, so the inset stays, as Classic's does.
- **Windows.** The band is 0px tall off macOS, so Ruler, Island and Dial have no drag area under Windows' own caption buttons.
- Poster's 28px and Sheet's 36px are still per-frame literals (both clear the 32px button bottom); they could read `--traffic-h`.
- Lamp's strip now starts 36px into the strip (was 32px) and Tint's top row at 80px (was 76px), from the single `--traffic-w`.

## Follow-up pass (commits `8f1f70d2`, `d08cf384`)

Done:
- **Narrow top-left columns clear the window buttons.** Under `.shell.traffic`, narrow Leaf (≤720px, 44px strip) and narrow Wall (≤860px, 64px rail) now set `--frame-top: var(--traffic-h)`, so the stage starts below the buttons. Tint's top row now pads to the full `--frame-traffic-left` minus `--frame-left`; it used to subtract a hard-coded 10px. New shared lab check "clears the window buttons": for leaf, wall and tint at their narrow widths it turns on `.traffic`, reads `--traffic-w`/`--traffic-h`, and fails if any visible leaf element of `.main` overlaps that box. Before the fix it failed for narrow Leaf (span at 60,19).
- **Drag area off macOS.** The Ruler column (`nav.ruler`), Island's pane header (`.is-head`) and Dial's pane header (`.dl-head`) now carry `data-window-drag`. New shared lab check "a drag area off macOS" requires a visible marked area of at least 8×8. I removed Dial's attribute to confirm the check fails without it, then put it back.

Checks: `pnpm typecheck` passes. `ui/shell` `pnpm test`: 3160 passed, 10 skipped, 0 failed. Both new browser checks pass for every pack I ran them on (night, spine, pencil, shapes, tint, pearl, dial). The full `pnpm test:browser` did not complete green in this session. The machine's load average was 60–85 (another agent's builds), and packs ran past the runner's 30s unit limit ("browser closed during the unit"). On the earlier unchanged commit the night shard also failed to complete under the same load.

Not done (out of time):
- Full screen: detect it, release the reserved button space, and apply that to Classic too. I have not checked what `crates/mini-desktop` reports.
- Token pass on the frame CSS, and comparing each frame's values with its mock.
- Re-run `pnpm test:browser` on an idle machine.

Unverified without the running app: the real button box under WKWebView, and whether native drag starts from the new regions on Windows.
