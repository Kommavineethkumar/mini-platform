# Design-system and vision-replica plan

This plan goes with [SPEC.md](SPEC.md). It does not repeat the spec. It sets the order of the work and cites spec sections by number (§).

Written 2026-12-08, 02:59–03:15 IST. Updated 03:16–03:31 IST with the rewritten `browse.md` and `shell-sidebar.md` and the owner's new branch state.

Every number below comes from a named source. "State" means the branch and commit list the owner supplied for this plan. Gap reports live in `docs/design/mini-vision-gap/`. Where two sources disagree, both values are shown and the newer source is named.

When each input was read (file modification time / time read):
- `shell-sidebar.md`: first read at 03:04 (mtime 02:51:47). Re-read after its third-pass rewrite (mtime 03:12:43, 462 lines); counts, §6 build order, §9 largest gaps and §11 ROOMS-SPEC reconciliation re-taken from it.
- `browse.md`: first read at 03:04 (mtime 03:03:21), table parsed at 03:08. Re-read after its pass-3 rewrite (mtime 03:23:57); counts, §6, §10 native list and §12 re-taken from it.
- Both rewrites are reflected here; the 03:04/03:08 values are kept only where marked "was".
- All other gap reports: mtimes from 02:24 to 02:58, read at about 03:00.

## Check first in the running app

Nothing from the night of 2026-12-08 was launched in Mini. Every result below rests on tests, type-checks or reading code. Ordered by risk.

1. **Theme frames, window buttons** (`design-system/theme-frames-rebased`): only Tint's clearance is measured by a test. Check all nine frames on macOS; Leaf, Wall and Tint with its side panel hidden are known to overlap in a narrow top-left column.
2. **Theme frames, window drag**: drag each of the nine frames by its chrome and confirm tabs and buttons still take their own clicks. Ruler, Island and Dial have no drag area on Windows. The button space stays reserved in full screen.
3. **Token migration** (`design-system/foundation`, 8957a960): 3,008 lines changed. Equivalence was proven by resolving tokens back to values, and by screenshots of the kit gallery and two lab pages in light and dark only. No real shell screen or app was captured. Check the shell and a few apps at default and non-default text size (tokenised font sizes now follow the text-size setting; hard-coded ones did not), at compact density, and under Liquid Glass.
4. **Portal blocked-version UI** (`design-system/portal-replica`, a07d6c0e): no new tests. Check the member notice, the hidden Install, and Unblock with its confirmation and error toast.
5. **Portal visual and wording fixes** (fda298d1): compare the 11 fixed items against the vision screens.
6. **Kit parts** (`design-system/kit-parts`, aa9025ce): none of the 11 has been seen on screen. Check light, dark, compact, Liquid Glass, reduced motion and keyboard focus; BecauseLine's "you" lead word in the accent colour was not contrast-tested.
7. **Screenshot harness**: the `lab/band` page logs one console problem per run; not investigated.

## 1. Where things stand

| Branch | Worktree | Base | Contents | Verified? | Merge order |
|---|---|---|---|---|---|
| `main` | this checkout | — | Head 75f58ae9 per `theme-frames-rebase.md`. The git snapshot at session start shows a4ef7b50, which is newer. | — | — |
| `design-system/foundation` | `../mini-platform-design-system` | main at bc430340 | 5 commits (State): aacc604a scales in `ui/kit/src/tokens.css`; bec57a97 `--fs-xs`/`--fs-md` fix; 37e10bac `tools/lint-style.mjs` ratchet; 994b9bbf `tools/tokenize-style.mjs` codemod; 8957a960 codemod output, 3,008 lines across 67 CSS files, 0 mismatches | Codemod output: yes, 0 mismatches (State) | **1** |
| same branch, commit a4af5ff0 | same | — | Kit gallery page (`ui/shell/lab/kit`) and `tools/shots` (capture and compare between two commits) | Partly (State, updated). Quick matrix 37e10bac (before token migration) vs HEAD: 41 of 42 images identical; 1 differs by 25 px at a popover's rounded corners, within the harness's 64 px noise tolerance. Not bit-exact: two runs of identical code differ by 1–33 px on Button, IconButton and Popover. Covers the kit gallery and two lab pages only, not real shell screens or apps. | after 1 |
| `design-system/kit-parts` | `../mini-platform-ds-kit` | 37e10bac | aa9025ce: 11 kit parts under `ui/kit/src/parts` (ApprovalCard, BecauseLine, PaneMark, FailureCard, PermissionMark, Toolbar, EmptyState, ListRow, LinkButton, Chip, Banner), exported from `ui/kit/src/index.ts` | Checks pass (State, updated): typecheck; kit tests 775 pass; shell tests 2885 pass, 10 skipped; style lint ok. **Not done:** no call site uses them; none seen on screen; not in the kit gallery (that is on foundation); no `kit-parts.md`; Banner and FailureCard duplicate an error icon; EmptyState copies two lookup tables (rest of the owner's list: see the owner's note) | **2** (consumes tokens from 1; base 37e10bac predates the codemod commits, so rebase onto foundation and re-run the steps below) |
| `design-system/theme-frames-rebased` | `../mini-platform-theme-frames-rebased` | Merge (not a rebase) of theme-frames 5f254582 with main e4f47168; merge base 5786140d | 787f50af conflict resolution; 7aface24 fixes; e6c17c3c and 6206ffff window drag and traffic-light insets for all nine frames (`theme-frames-rebase.md`) | Typecheck pass; kit 22 files / 372 tests; shell 284 / 3123. Lint fails on main's overshoots. Drag fix: `frameWindow.ui.test.ts` and browser suites pass, but not checked in the real app; narrow widths, full screen and Windows drag still open (`theme-frames-rebase.md`) | **3** |
| `design-system/portal-replica` | `../mini-platform-portal-replica` | `design-system/foundation` | fda298d1: 11 of 19 Portal visual mismatches fixed (8 skipped: no token for 9/18/26px, or app-wide `.card`/`.chip`/table styles), 5 of 10 wording differences fixed (4 skipped, 1 not real). a07d6c0e: blocked-version UI (LIB-23 now Partial, see §4 row 166). Re-recorded `tools/lint-style-baseline.json`, so regenerate it after merging | Typecheck and style lint pass; shell 2885, builder 297, kit 394 tests pass; portal 751 pass, 1 fails (`policy-enforcement.test.ts`, needs `cargo`); no new tests for the blocked UI; not run in the app | **4** (independent of 1–3; can go earlier if 1 is late) |

**Why this order:**
- Foundation changes 67 CSS files. Kit-parts and the frames should be built on the new tokens, not merged against literals.
- Theme-frames-rebased must take main's head first. Main has moved two commits since e4f47168, and foundation is based on the older bc430340.

**Re-run after any rebase, because the outputs are generated and conflicts resolve badly by hand:**
1. `node tools/tokenize-style.mjs` on the rebased tree. It is exact-match and re-runnable (State). Any CSS that main added since bc430340 gets tokenised then.
2. `tools/lint-style.mjs --update` to reset the per-file ratchet baseline. Run it only after step 1, and only if the counts went down.
3. For theme-frames-rebased: typecheck, kit tests and shell tests, plus the cargo host test, which needs a shell build first (`theme-frames-rebase.md`). Never run `pnpm lint --update` while main's overshoots are open (see F4).

**Ratchet totals after foundation** (State, before → after):

| Category | Before | After |
|---|---|---|
| Font size | 1110 | 776 |
| Radius | 929 | 335 |
| Spacing | 4597 | 1913 |
| Colour | 644 | 644 (unchanged) |
| Shadow | 217 | 217 (unchanged) |
| Z-index | 165 | 165 (unchanged) |

**Disagreement on the baseline.** SPEC §6 quotes a survey baseline over 306 files: colour 1054, font-size 1256, radius 1029, spacing 8088, shadow 536. The ratchet counts 288 files. The two tools count differently; the ratchet at 37e10bac is newer. Which one is canonical is SPEC §8 Q15, still open.

**Decided** (State):
- No z-index tokens yet. The proposed 40/50/60/100/1000 ladder (SPEC §7) contradicts the kit's real layers.
- Solid packs, not Liquid Glass; the notch is `#000` (`visual-bugs.md`, owner decisions).

**Open with the owner:**
- The replica target. Working assumption: the 99 screens, which means shipped colours and the 13px body stay.
- SPEC §8 Q1–Q15.

## 2. Foundation phases still to do

Sizes are this plan's estimate: S ≤ 1 day, M 2–4 days, L ≥ 1 week. Counts are from the named reports.

| # | Phase | Goal | Scope (counts with source) | Verified by | Risk | Size |
|---|---|---|---|---|---|---|
| F1 | TSX inline styles | Bring `style={{…}}` literals under the same ratchet | Not yet done (State). No count of inline-style literals exists in the reports read; `kit-inventory-and-bypasses.md` scanned 507 `.tsx` files for components only. **Could not determine the size.** | Extend `lint-style.mjs` to TSX in report-only mode first; ratchet goes down; screenshot diff | Dynamic values (computed widths, drag positions) must stay literal (SPEC §2.5) | M (estimate) |
| F2 | Off-scale values | One decision per value family, then codemod | 12.5px ×251, 11.5px ×156, 13.5px ×29 (SPEC §8 Q5). Other off-scale radius and spacing values make up the rest of the post-codemod 776 / 335 / 1913 (State). The split was not determined. | Codemod rerun; ratchet down; screenshot diff | Each family changes pixels. Gate behind F5. | M |
| F2a | — 12.5px / 11.5px / 13.5px | Decision: snap to nearest step, or add half-steps | Blocked on Q5 and the replica target (13px body stays under the working assumption) | — | — | S once decided |
| F2b | — radius and spacing remainders | Decision: map to scale or keep with a `/* literal: reason */` (SPEC §2.5) | Radius scalar and spacing contradictions are listed in SPEC §8 | — | — | S–M |
| F3 | Colours onto semantic roles | Literals → §2.2 roles; then make packs set `--sheet`, `--pop`, `--mat-*`, `--hair`, `--sel`, `--scrim` | 644 colour literals (State). Bug 1 in `visual-bugs.md` (inferred, `themePack.ts:207-249`). `tools/relay-web` holds a 647-line drifted token copy (bug 8). | Ratchet; every pack rendered in the gallery; contrast check | Highest pixel risk; dark mode and the 7 packs multiply the screens to check | L |
| F3a | Shadows | Literals → elevation roles | 217 (State); survey count 536 (SPEC §6, older and broader) | Ratchet; gallery | Glass filters are "about half as blurry" as the vision (`settings-looks.md` §6); this needs a decision | M |
| F3b | Layering pass (not tokens) | Write down the real layer map, then decide on tokens | 165 z-index literals (State). Menus z35 in `geometry.ts` vs 70 in the kit (`visual-bugs.md` bug 10). `.sl-modal` 10050, lightbox 3000, upd-tip 2000, toasts 80, 2147483647 with no owner (SPEC §7) | An audit table plus a popup stacking test (`popups.audit.test.ts` exists, per `theme-frames-rebase.md`) | Re-ordering layers breaks overlays silently | M |
| F4 | Fix main's lint overshoots | Make `pnpm lint` green so the Biome ratchet can be locked again | 8 Biome rules over baseline: useAriaPropsSupportedByRole 81/79, noCommaOperator 74/73, noUnusedFunctionParameters 20/19, noNonNullAssertion 7445/7427, useTemplate 522/519, noAssignInExpressions 208/207, noExplicitAny 1603/1601, noImplicitAnyLet 9/8; plus clippy dead_code 1/0 (`theme-frames-rebase.md`). `guardrails-survey.md` §0: main is already over the Biome baseline, 11,980 vs 11,956. | `pnpm lint` passes on main; then `pnpm lint --update` locks noUnusedImports at 40 (`theme-frames-rebase.md` item 6) | Low | S |
| F5 | Screenshot gate in CI | Catch pixel regressions from F2/F3 | Gallery and `tools/shots` committed (a4af5ff0). 37e10bac vs HEAD: 41 of 42 identical, 1 within the 64 px tolerance (State, updated). Two runs of identical code still differ by 1–33 px on Button, IconButton, Popover, so not bit-exact (earlier: 51 of 52 PNGs differed, SPEC §6). Covers the kit gallery and two lab pages only, no shell screens or apps. CI config in `guardrails-survey.md` §1.3; capture matrix and determinism in §4.5–4.6, which were **not fully read**. | Two clean runs give identical PNGs; then the gate is enabled as non-blocking, then blocking | Flaky baselines block everyone; fonts and animation must be pinned | M |
| F6 | Kit adoption | Replace raw elements with kit parts, one variant at a time | Call sites (`kit-inventory-and-bypasses.md` §7): toolbar about 140, passthrough attrs 93, EmptyState 74, ListRow 72, link 49, chip 47, listbox 47, banner 31, dialogs 30, SearchField about 27, segmented 26+39, context menu 23, Breadcrumb 12, Tree 11, Resize 14, Table 22, Toast 6. Adoption-only work: 212 reason-A raw buttons, 21 checkboxes, 2 radios. Raw buttons per package (raw/kit): shell 230/352, agent 107/359, remote 72/15, portal 54/594, reader 51/13, builder 44/0, vault 20/0, capital 15/0, focus 7/0. | Codemod or hand swap per package; count of raw buttons goes down; a11y counts improve (dialogs: 5 unlabelled, 11 do not close on Escape, only 8 trap focus) | Behaviour change in dialogs and listboxes | L in total; S–M per variant |
| F7 | Kit tests | Cover untested components before adoption depends on them | 44 of 80 components untested (SPEC §5.1) | `pnpm -F kit test` | Low | M |

Carried forward from `kit-inventory-and-bypasses.md`, **could not determine**:
- whether the bypass sites predate the kit
- the split of the 199 long-tail buttons
- whether menuitems sit inside Popovers
- the CSS mapping
- whether the a11y heuristics are accurate

Also not determined: the TSX inline-style count (F1 above).

## 3. Theme phases

Starting point: theme-frames is merged with main on `design-system/theme-frames-rebased`. The mock → frame mapping is in SPEC §3.4. Each mock has a frame: tint→Tint, wall→Shapes, ruler→Spine, island→Pearl, leaf→Pencil, lamp→Night, poster→Poster, dial→Dial, sheet→Matte.

| # | Phase | Goal | Scope / evidence | Verified by | Blocked by | Size |
|---|---|---|---|---|---|---|
| T1 | Window drag | Every frame can drag the window | 8 of 9 frames cannot; only lamp has a drag region (`theme-frames-rebase.md`; State). Drag works only through the `windowDrag` IPC, from DragRegion, `.tb-title` or `.window-drag-space`. | Manual run in the app for each frame; browser suites (not yet run) | — | S–M (in progress) |
| T2 | Traffic-light clearance | No content under the window buttons | 4 frames are affected: ruler, island, leaf, dial. Cause: `--frame-traffic-top` is 0 wherever `--frame-top` is 0 (`theme-frames-rebase.md`). | Screenshot per frame | — | S (in progress) |
| T3 | Run the unrun suites | Close the gaps in the merge's verification | test:browser, other workspace tests, full cargo test, and a run of the app were all **not run** (`theme-frames-rebase.md`) | Green runs | Shell build needed before the cargo host test | S |
| T4 | Main's new surfaces inside frames | Frames do not break newer main UI | BandDock, Thread sidebar, Lasso, WebKit lifecycle (e4f47168/102afabc) (`theme-frames-rebase.md` item 4) | Screenshot each surface × 9 frames | T1, T2 | M |
| T5 | Review the merge choices | CSP set to `'self'` in `assets.rs`; the themePackLazy test change; the lazy PackPreview chunk (3 kB); entry weight of the 10 frame stylesheets | `theme-frames-rebase.md` items 5 and 7 | Owner review; bundle-size check | — | S |
| T6 | Frames on tokens | Frames consume §2 roles and §4.3 geometry tokens, not literals | Geometry tokens (SPEC §4.3) and frame registry `ui/shell/src/frame/frames/registry.ts`. Top bar 48px appears as a literal 4 times; rail 68 is written twice; pane/palette radius are literals (`visual-bugs.md` bugs 2, 6, 7) | Ratchet; screenshots | Foundation merged (step 1); F3 for colours | M |
| T7 | Missing packs and pack scope | Tint and Matte as packs; pack sets the full role list | Main ships 7 packs; Tint and Matte are missing (`visual-bugs.md` bug 9, `themePack.ts:300-311`). "8 vs 7 packs" disagreement (`settings-looks.md` §8). SDK token cap 48, pack carries 41 (SPEC §3.6). | Pack validation (SPEC §6, item to extend) | SPEC §8 Q12, Q15-adjacent pack questions; F3 | M |
| T8 | Replica pass per mock | Each of 9 mocks matches at replica quality | Per-frame visual diff against the mock | Screenshot gate (F5) with mock references | Replica target (Q3); T1–T7; motion durations (Q1); there are four conflicting duration sets (SPEC §8) | L (9 × S–M) |
| T9 | Saved-pack migration | Existing user packs survive the new tiers | SPEC §3.5 | Migration test | T7 | S–M |

## 4. Feature backlog

This table lists every Partial and Missing flow from the newest report for each area: 297 rows, all listed, none summarised. (Was 289 at 03:15; Browse went from 39 to 42 rows and Shell/Sidebar from 24 to 29 after both reports were rewritten. 226 + 42 + 29 = 297.)

Areas and sources:

| Area | Source | Note |
|---|---|---|
| Start/Command | `start-command.md` | |
| Agent | `agent-flows-01-40.md`, `agent-flows-41-79.md` | Newer behaviour checks |
| Settings/Looks | `settings-looks.md` | |
| Portal | `portal-flows-checked.md` | Supersedes `portal.md` statuses |
| Apps | `apps.md` | |
| Browse | `browse.md` | Pass 3 rewrite (mtime 03:23:57); table re-parsed after it |
| Shell/Sidebar | `shell-sidebar.md` | Third pass (mtime 03:12:43); table re-parsed after it |

The rows were extracted from each report's status tables by a script. The "Missing or different" text is the report's own last column, cut to 150 characters.

**Evidence labels:**
- **read**: the report opened the code.
- **read (shallow)**: the report says it was read shallowly.
- **read (shallow)†** (Apps): `apps.md` "Verified" means the steps were located by targeted grep with file:line. That is not a full read.
- **read (shallow)‡** (Browse): `read-by-line-ref`, meaning a line was cited but the behaviour was not traced. No row carries it any more: `browse.md` pass 3 traced all such rows, and all 107 Browse rows are now `read`.
- **read (V)**: `shell-sidebar.md` V, the code was opened. All 25 Shell/Sidebar Partial rows are V.
- **search (M)**: `shell-sidebar.md` M, a behaviour-level search found nothing (TAB-18 to 21). These four are search results, not code reads.
- **name-only**: matched by name only. **Not verified.**
- **read (grep)**: established by grep.

**Native/server and Size columns:**
- Values come from the reports' build-order, largest-gap and native lists: `start-command.md` §5/§7, `portal-flows-checked.md` largest gaps, `apps.md`, `browse.md` §6/§10/§12, `shell-sidebar.md` §6/§9/§11. Where two sections of one report give different sizes, both are shown with their section.
- `unknown` and `—` mean the report gave no value. None were inferred here.

Rows the table does not include:
- AGT-31 to AGT-40 are **not checked** (`agent-flows-01-40.md`), so they do not appear.
- PTL-18, PTL-23 and PTL-37 are Partial in the older `portal.md` (read) but unchecked in `portal-flows-checked.md`, so they are not listed.
- LIB-25 is Undetermined.

**Disagreement: Agent, `agent-trust.md` (older, name-only) vs the agent-flows behaviour checks (newer, read).**
- agent-trust calls AGT-54, 59, 64 and 65 Partial. The behaviour checks do not; the newer checks win, and those flows are not listed.
- AGT-75 is Missing in agent-trust and Partial in `agent-flows-41-79.md`.
- AGT-76 and AGT-77 are Partial in agent-trust and Missing in the newer checks.

**Browse ENG-07 (resolved).** At 03:08 the table said "P (was M)" but §2 said Missing. The rewritten `browse.md` lists ENG-07 as Partial in both the table and §2.

**Disagreement: Lasso.** `browse.md` lists BRW-22 "Lasso a region" as Missing. `theme-frames-rebase.md` lists "Lasso" among main's new surfaces. The rewritten `browse.md` row now says the shipped `lasso.ts` is text-selection only, and that the host can already capture a rectangle (`cap.rs:37-39`). **Could not determine** whether main's "Lasso" surface is that text-selection lasso or something newer.

| # | Area | Flow | Title | Status | Missing or different (one line, from the report) | Evidence | Native/server | Size |
|---|---|---|---|---|---|---|---|---|
| 1 | Start/Command | ONB-02 | Welcome: choose a path | Partial | Radio list with arrow keys instead of the three-card bento; no lead card, no expand-in-place | read | unknown | — |
| 2 | Start/Command | ONB-14 | Dashboard setup checklist | Partial | Steps are ask, widgets, customize and requests, instead of recovery key, model, engine, invite team and try agent; no deep links into Settings | read | unknown | — |
| 3 | Start/Command | ONB-15 | Revisit welcome tour | Partial | Button says "Open" and reruns full onboarding, not a "Replay" tour | read | no | M |
| 4 | Start/Command | ONB-18 | Import bookmarks file | Partial | No folder preview before import (only a summary afterwards); offered in the Browser's Pages, not at first run | read | unknown | — |
| 5 | Start/Command | ONB-19 | Import browser profile | Missing | No profile readers, history or cookie import, read-only preview, or first-run offer | read | yes | L |
| 6 | Start/Command | ONB-20 | Import passwords | Missing | Nothing in apps/vault or crates | read | yes | L |
| 7 | Start/Command | ONB-21 | Default browser | Missing | No OS registration (see win.rs:141) | read | yes | M |
| 8 | Start/Command | ONB-22 | First-run hints | Missing | No hint component, no seen-state | read | no | M |
| 9 | Start/Command | ACC-03 | Accept an invite | Partial | No preview of the org, role and inviter before accepting; no result for the template apps install | read | unknown | — |
| 10 | Start/Command | ACC-04 | Join org in onboarding | Partial | The Managed step lists only Required apps; no list of suggested apps; the order and copy of the org step differ | read | unknown | — |
| 11 | Start/Command | ACC-05 | SSO (OIDC) | Missing | No desktop button, browser hand-off or code exchange | read | yes | M |
| 12 | Start/Command | ACC-06 | Org template on join | Partial | No accept or skip UI for suggested apps; no "sidebar updated" summary | read | unknown | — |
| 13 | Start/Command | ACC-08 | Local workspace CRUD | Partial | Delete offers no choice between keeping and deleting the workspace data | read | unknown | — |
| 14 | Start/Command | ACC-10 | Next/previous workspace | Partial | No toast naming the workspace after a switch; shortcut binding not verified | read | unknown | — |
| 15 | Start/Command | ACC-11 | Publish team kit | Partial | No explicit version field (the server assigns it on republish) | read | unknown | — |
| 16 | Start/Command | ACC-14 | Save recipe and launch | Partial | Save does not ask for a name (it auto-names; rename later) | read | unknown | — |
| 17 | Start/Command | ACC-22 | Choose start page | Partial | No "New tab" option; the locked copy differs ("Your organization decides…") | read | unknown | — |
| 18 | Start/Command | ACC-24 | Guest member | Partial | Names-only directory and the app limits were not found | read (shallow) | unknown | — |
| 19 | Start/Command | SRC-05 | Open app or view | Partial | No "attach stage to the strip" choice | read (shallow) | unknown | — |
| 20 | Start/Command | SRC-06 | Action with a form | Partial | No confirm step for risky actions | read | unknown | — |
| 21 | Start/Command | SRC-10 | Clipboard history | Partial | Enter copies but does not paste; no opt-in toggle; no concealed or password filtering; watched only while Mini is active | read | yes | M |
| 22 | Start/Command | SRC-11 | Snippets, emoji | Partial | Copies instead of inserting; no `{name}`; only 12 symbols | read | yes | M |
| 23 | Start/Command | SRC-13 | System commands | Partial | Quit has no "work is running" confirm | read | unknown | — |
| 24 | Start/Command | SRC-15 | Frecency and pins | Partial | No palette pin, Pin/Unpin menu or "Used N times" | read | no | S |
| 25 | Start/Command | SRC-16 | Seed from selection | Partial | No capture from other apps; no chip; no Ask/Save/Add rows | read (shallow) | yes | M |
| 26 | Start/Command | SRC-17 | Keyboard-only | Partial | No ⌘1–9; Esc closes instead of first clearing the query | read | no | S |
| 27 | Start/Command | SRC-18 | No results | Partial | No "Search the web"; wording differs | read | no | S |
| 28 | Start/Command | SRC-20 | Search this workspace | Partial | Grouped by kind, not by app; no "scoped to" label | read (shallow) | unknown | — |
| 29 | Start/Command | SRC-21 | Agent palette | Partial | Skills are not palette rows | read (shallow) | unknown | — |
| 30 | Start/Command | NTF-01 | Toast | Partial | Fixed timer (7.0 s with an action, 4.5 s without) that does not pause on hover or focus; no countdown bar; no 10-minute undo window; bottom-right ins… | read | no | S |
| 31 | Start/Command | NTF-02 | Top-bar inbox | Partial | No "Mark all read"; no avatar per row; Portal items only (no Calendar or other sources) | read | yes (Portal API) | M |
| 32 | Start/Command | NTF-03 | Open Requests | Partial | No filter chips (app, agent, status); rows show a kind icon instead of the requester's avatar and risk | read | unknown ("maybe") | S |
| 33 | Start/Command | NTF-04 | Decide a request | Partial | "Always allow" is offered even for a push to a shared remote; countdown is a text pill, not a draining bar; "Deny" instead of "Don't allow" | read | unknown ("yes, if policy comes from host") | S |
| 34 | Start/Command | NTF-05 | Approve inline in Dashboard | Partial | Approve and Deny only open Requests; the row does not clear in place. Probable bug: Requests reads only `params.id`/`params.sub` (index.tsx:23), so `… | read | no | S |
| 35 | Start/Command | NTF-06 | Request expires | Partial | No "Request expired" toast with "Tell the agent" | read | yes (small host route) | M |
| 36 | Start/Command | NTF-09 | Proactive top-bar activity | Partial | Recipes' `routine-failed` has no actions, so there is no "Open run log" | read | no | S |
| 37 | Start/Command | NTF-10 | Island card | Partial | Pending requests show "Not now"/"Review" instead of inline "Don't allow"/"Allow once" | read | no | S |
| 38 | Start/Command | NTF-13 | Remote approvals | Partial | No "Confirm approve" step; Touch Bar is a web emulation; the desktop shows no "Answered from your phone" toast | read | yes (small) | S/M |
| 39 | Start/Command | VOI-01 | Hold to talk | Partial | No voice-tinted window rim; live words only with Web Speech | read | unknown | — |
| 40 | Start/Command | VOI-02 | Tap to keep listening | Partial | No visible "Closing in N s"; stops after 90 s of silence with a notice | read | no | M |
| 41 | Start/Command | VOI-04 | Spoken replies, barge-in | Partial | No barge-in on speech (TTS stops only when a new recording starts); narration is one line, not per step | read | no | M |
| 42 | Start/Command | VOI-05 | Mic permission | Partial | Text and Retry only; no "Open System Settings" button or deep link | read | yes | S |
| 43 | Start/Command | VOI-06 | Voice app main | Partial | History rows have only "Open Agent" (no Replay or Stop per session); provider and shortcut are on the Settings tab, not on a status card | read | no | M |
| 44 | Start/Command | VOI-11 | Replace Voice Island | Partial | Toast with a Switch button instead of the "Switch to Voice and Island?" sheet; no "Moving your settings" progress step | read | unknown | S |
| 45 | Start/Command | VOI-13 | Customize menu bar | Partial | A dialog instead of Settings › Menu bar in the main window; Settings has no Menu bar section | read | no | S |
| 46 | Start/Command | VOI-16 | Lock-screen widgets | Partial | No "Locked: unlock Mini to open anything here" toast (widgets are inert); the default auto-lock (5 min in the vision) was not confirmed | read | no | S |
| 47 | Agent | AGT-02 | Ask and watch a run | Partial | Streaming and step list exist; island carries text. Sidebar live row is always "Working…", not the current step ("Comparing 212 rows…"). Footer "4 st… | read | unknown | — |
| 48 | Agent | AGT-03 | Composer pickers | Partial | Mode/model/effort, Research, Ensemble, meter all exist. Differences: attach menu headed "Add context" (vision "Add to this message" with Attach files… | read | unknown | — |
| 49 | Agent | AGT-04 | Steer or queue during a run | Partial | Steer and queue both work and a queued message can be flipped between them. Vision asks at that moment with two buttons "Steer now" / "Queue for next… | read | unknown | — |
| 50 | Agent | AGT-06 | Review mode report | Partial | Severity scale is Critical / Warning / Suggestion / Praise, vision is High / Medium / Low. Fix button reads "Fix this" / "Asked for the fix", vision… | read | unknown | — |
| 51 | Agent | AGT-07 | Task graph | Partial | Per-node status, Approve/Reject, Retry, Run, Stop exist. Rendered as a vertical list with "at a glance" counts, vision draws node boxes with dependen… | read | unknown | — |
| 52 | Agent | AGT-08 | Run inspector | Partial | Step list, trace on a shared axis, "What it can touch" panel exist. Big number is "N of M" with a progress bar, vision "14 steps" plus "3 reads · 1 w… | read | unknown | — |
| 53 | Agent | AGT-09 | Pause, cancel, take over | Partial | Pause, Take over, Stop, Resume, Hand back all exist as inline buttons (vision: a row menu with a help sentence). The "Halted safely" card is missing:… | read | unknown | — |
| 54 | Agent | AGT-11 | Tasks page | Partial | In-progress, "Waiting for a free slot (N of M slots in use)", recent runs and the 7-day bars exist. Missing: "7-day use 61%" in the header; a Remove… | read | unknown | — |
| 55 | Agent | AGT-12 | Choose autonomy mode | Partial | Ask/Full/Read exist as a composer menu (one line sub-text) and as Choice cards in Settings (default mode). Missing: the "Autonomy: How long is the le… | read | unknown | — |
| 56 | Agent | AGT-13 | Approval card | Partial | In-thread card says "Allow {what}?" with risk pill and "Review"; the decision is a shell dialog titled with the summary. Missing: the four cells What… | read | unknown | — |
| 57 | Agent | AGT-15 | Always allow or deny: rules | Partial | Rules table, add/edit dialog, org rules locked, first match wins. Missing: Scope select (Everywhere / This workspace) in the dialog (dialog fields: A… | read | unknown | — |
| 58 | Agent | AGT-16 | Org policy caps the agent | Partial | Org rules show a lock and "Set by <org>" (rules.ts:47). Missing: a mode row "Cannot go above Ask" with "Set by <org>"; the mode control shown as lock… | read | unknown | — |
| 59 | Agent | AGT-17 | Inspector beside the thread | Partial | Opens beside the thread with tabs. Tabs are Run, Plan, Changes, Timeline, Context, Bot (bots only); vision is Run, Plan, Changed files, Context, Rule… | read | unknown | — |
| 60 | Agent | AGT-18 | What the run received | Partial | Review before launch with Remove / Put back (struck-through, dimmed), "Review again", and a record of what was sent. Missing: any token sizes (the vi… | read | unknown | — |
| 61 | Agent | AGT-19 | Review a diff | Partial | Diff with line numbers, +/− counts, spoken "added/removed", per-hunk Open in Editor. The Editor review is read-only ("approve or deny it in Agent");… | read | unknown | — |
| 62 | Agent | AGT-20 | Change set | Partial | Change-set card with "Not atomic" pill, per-file outcome pills, Approve and write / Reject / Revert what was written, cut-off warning. Differences: l… | read | unknown | — |
| 63 | Agent | AGT-22 | Checkpoint and rewind | Partial | Per-run file rewind with preview, conflict handling, overwrite checkbox. Missing: turn picker with "Rewind to here"/"Later", tab restore, manual "Add… | read | unknown | — |
| 64 | Agent | AGT-23 | Fork / branch a chat | Partial | Fork is an icon on a message with a "Forked from" badge and an inline 1/2 stepper. Missing: message ⋯ menu (Copy / Fork / Delete), confirm card, side… | read | unknown | — |
| 65 | Agent | AGT-25 | Worktree thread | Partial | Fields "What is it for?", Branch, Base branch, "Start from"; button "Make thread". No Repository field. Remove worktree and Create PR exist; the "Don… | read | unknown | — |
| 66 | Agent | AGT-26 | Memory sheet | Partial | Tabs Items / Remembered / Suggested / Tasks / Faded / Files / History with Pin/Edit/Forget (icon-only). Tab set differs from vision; "Move scope" not… | read | unknown | — |
| 67 | Agent | AGT-27 | Suggested memories | Partial | Save / "No thanks" exist. Vision's held-in-red "a page tried to instruct" state is only mentioned in a code comment; UI not verified. | read | unknown | — |
| 68 | Agent | AGT-28 | Memory files, history, tidy | Partial | Files, History, "Tidy now", "Undo this tidy" exist. The Off/Propose/Apply tidy select was not found. | read | unknown | — |
| 69 | Agent | AGT-29 | Share to team memory | Missing | No share-to-team UI found in MemorySheet or ui/core by grep. | read | unknown | — |
| 70 | Agent | AGT-30 | Skills | Partial | "/" opens a skill list, chips list skills and built-ins, team skills carry a source label ("your team (org)"), SaveRecipe in RunView. Not verified: t… | read | unknown | — |
| 71 | Agent | AGT-43 | Bot version history | Partial | Rows show a one-line list of changed field names, not the Removed / Added plain-words cards. No "open a version" view. No Undo button on the restored… | read | unknown | — |
| 72 | Agent | AGT-47 | Bot working memory | Partial | Edit / add / delete keys work. Vision shows a sixth "Memory" tab; shipped puts memory in a card on the Behaviour tab, so the tab strip differs. | read | unknown | — |
| 73 | Agent | AGT-48 | Fleet, export, import | Partial | Vision chips are Needs you / Idle / Scheduled with a "Next run" column. Shipped uses Circuit open / Needs attention / Recovering / Paused / On demand… | read | unknown | — |
| 74 | Agent | AGT-49 | Bot mail | Partial | Vision has Inbox / Answers / Held tabs with a count, and a held card with "Start it / Delete". Shipped is one list per bot; held mail gets Start / Ig… | read | unknown | — |
| 75 | Agent | AGT-50 | Bot takes work from boards | Partial | Start / Post / Turn down exist. Vision rule is "only tasks tagged #invoice, max 3 at once" plus two toggles; shipped is a per-source table (Starts on… | read | unknown | — |
| 76 | Agent | AGT-53 | Connect external agent (MCP) | Partial | Copy blocks for Claude Code, generic stdio JSON and HTTP only. Vision has Claude Code / Codex / Cursor / Any client tabs. The "wants to connect" requ… | read | unknown | — |
| 77 | Agent | AGT-55 | Review and revoke connected agents | Partial | Table has Agent / Kind / Status / Last seen and Revoke with confirm. Vision detail panel (tools allowed, calls this week, token in use over HTTP) is… | read | unknown | — |
| 78 | Agent | AGT-56 | Filter Activity by agent | Partial | "Who" filter is All / Agent / You / Apps / Mini; Agent lumps built-in and external agents together. No filter for one named external agent. Export JS… | read | unknown | — |
| 79 | Agent | AGT-57 | Choose the agent harness | Partial | Agents are enabled per registration ("Enable in Agent"), models then appear in the picker. No explicit choice list "built-in loop / ACP / Claude Code… | read (shallow) | unknown | — |
| 80 | Agent | AGT-60 | Connect a model provider | Partial | Add provider, detected agents, routing per task exist. No "Test connection" step in the add-provider dialog (only validation); ACP rows have Check. | read | unknown | — |
| 81 | Agent | AGT-74 | Research mode | Partial | Toggle exists and the flag is passed on. I found no separate research store and no cited-report view in apps/agent/src. | read | unknown | — |
| 82 | Agent | AGT-75 | Watchers | Partial | Only a compare-page primitive (`page-watch:` baseline and changed flag). No watch schedule, selector diff, or notify / run-task UI. agent-trust.md sa… | read | unknown | — |
| 83 | Agent | AGT-76 | Agent over Slack, Telegram, Discord | Missing | No Telegram or Discord code under apps/, ui/, crates/ (grep). Slack not separately grepped. No pairing code, no four-cell card mirror. | read (grep) | unknown | — |
| 84 | Agent | AGT-77 | Computer use | Missing | No computer-use code or desktop-access grant found (grep). | read (grep) | unknown | — |
| 85 | Agent | AGT-78 | Team bots and shared compute | Partial | Team bots can be added to my agent; shared compute is a separate page of structured data jobs with a "Your team's share" line. Bot work is not routed… | read | unknown | — |
| 86 | Settings/Looks | NTF-08 | Do Not Disturb and per-app mute | Partial | DND is a plain toggle (TopbarAlerts.tsx:16-19); no "on until 6:00 pm" banner; no "Approvals always show" tag on Agent row; duration is set elsewhere… | read | unknown | — |
| 87 | Settings/Looks | VOI-08 | Record a new talk shortcut | Partial | Record/Esc/modifier-required/warn all ship. Missing: "How each platform says it" three-platform preview, "Try it: hold the keys and speak" step, expl… | read | unknown | — |
| 88 | Settings/Looks | VOI-18 | Start Mini at login | Partial | Toggle and OS Login-Items approval wording ship. Missing: the "Mini started in the background" login summary card (what happened / what is safe / one… | read | unknown | — |
| 89 | Settings/Looks | SET-04 | Hyper key and shortcuts | Partial | No Settings › Shortcuts page, no chord recorder for palette/voice in Shell settings other than Voice talk shortcut, no "Find an action" list built fr… | name-only | unknown | — |
| 90 | Settings/Looks | SET-05 | Keyboard shortcuts sheet | Partial | Sheet exists (Mod+/) as a Dialog with groups. Missing: "Find a binding" search field; groups are a hand-written table (Overlays.tsx:123), not built f… | read | unknown | — |
| 91 | Settings/Looks | SET-09 | Top bar and island appearance | Partial | Only the island row ("Manage" → Library) exists. The three toggles (Search entry, Relay chip, Voice button) are not in Settings; hiding top-bar items… | read | unknown | — |
| 92 | Settings/Looks | SET-10 | Look: Classic, Dusk or Glass | Partial | Classic + Liquid Glass ship (macOS 26 host only; effectiveLook falls to classic when unsupported or Reduce transparency on, glass.ts:115) with far mo… | read | unknown | — |
| 93 | Settings/Looks | SET-11 | Theme packs | Partial | Pack select, add theme.json, save as file, remove, reasons list ship. Missing: list-style row with "Your packs", drop target, "Checked: contrast 4.8:… | read | unknown | — |
| 94 | Settings/Looks | SET-15 | Quick Style: Auto rules | Partial | Rule conditions shipped: schedule (time, days, crosses midnight), display (external/builtin/count), window width. Vision wants Time, App (focused app… | read | unknown | — |
| 95 | Settings/Looks | SET-19 | Voice settings | Partial | Device, engine, noise gate, autosend, voice, rate, narrate and a speak preview ship. Missing: mic test panel (level meter + heard text), listening-mo… | read | unknown | — |
| 96 | Settings/Looks | SET-23 | Delete browsing data | Partial | Only one confirm "Delete all browsing history?". Missing: time range (hour/day/7 days/all), kinds (history/cookies/site data), result line "Cleared N… | read | unknown | — |
| 97 | Settings/Looks | SET-25 | Backup and restore | Partial | Sealed backup and add-only restore with inspect, secret prompt and summary ship. Missing: the Added/Skipped/Changed report table with counts (shipped… | read | unknown | — |
| 98 | Settings/Looks | SET-29 | Diagnostics | Partial | Page links to System Monitor (open/turn on/install) and Running. Copy-diagnostics report lives in the sysmon app and was not read; no in-page Host/Sh… | name-only | unknown | — |
| 99 | Settings/Looks | SET-31 | About and licences | Partial | Version in header, licence and notice, searchable third-party list, engine packs ship. Missing: build/host/engine/updates rows and Copy version. | read | unknown | — |
| 100 | Settings/Looks | SET-33 | Developer tools | Partial | Install from file, Link a dev app, Host, Installed versions and a copyable `mini call` command ship. Missing: drop zone with signature/grant preview… | read | unknown | — |
| 101 | Settings/Looks | SET-34 | App settings of an app | Partial | Typed fields (boolean, enum, string, secret, number as text) with per-field errors ship. json-typed field and number range hint ("2 to 60") not found… | read | unknown | — |
| 102 | Settings/Looks | SET-35 | Settings under org policy | Partial | Locked pill "Set by your organization" shown on org rules and the start page. Missing: a generic lock pattern for every setting, "who and when" (Acme… | read | unknown | — |
| 103 | Settings/Looks | SET-37 | Settings on a phone-width window | Partial | At 390 px the nav stacks above the content (flex column). Missing: drill-down list with a back button "‹ Settings". | read | unknown | — |
| 104 | Settings/Looks | SET-39 | Run Mini headless and open in a browser | Partial | `mini serve [--port] [--profile] [--dev]` ships. Missing: the iframe-fallback state "This site does not allow embedding" with Open in a new tab (only… | read | unknown | — |
| 105 | Settings/Looks | SET-41 | Read the log | Partial | `mini logs --tail N \/ --path` and scrubbing ship. Scrubber writes [redacted] not [removed]; no home-path masking (/Users/[user]) found by grep in hy… | read | unknown | — |
| 106 | Settings/Looks | SET-42 | Try the demo org | Partial | `--seed-demo` exists. Accounts sign-in and workspace switching were not read; nothing verified of the Personal/Acme switcher. | name-only | unknown | — |
| 107 | Settings/Looks | SYN-01 | Mini Relay: choose a connection | Partial | Quick and Named tunnel, hostname, DNS protocol, DNS test and WARP test ship. Missing: the "This network only" (LAN, no tunnel) connection choice; the… | read | unknown | — |
| 108 | Settings/Looks | SYN-04 | Remembered devices | Partial | Remembered list with scope, last used, auto-forget date and Forget ship. Missing: online/offline state, Reconnect, and the "Forget X?" confirmation (… | read | unknown | — |
| 109 | Settings/Looks | SYN-05 | Relay sessions and diagnostics | Partial | Paired sessions with Revoke, keep-awake toggle and status ship. Missing: browser/IP/since per session, tunnel protocol/edge/latency readout, an avail… | read | unknown | — |
| 110 | Settings/Looks | SYN-07 | Relay indicator | Partial | Top-bar chip "Relay · state · N" with aria label ships; hidden when stopped. Missing: popover with session names and "Relay settings…" (click navigat… | read | unknown | — |
| 111 | Settings/Looks | SYN-09 | Switch environment and bind a window | Partial | Bound-environment badge (name + state) ships in the sidebar. Missing: the per-window/pane "· on studio-mac" tag with link glyph in the header; the cl… | read | unknown | — |
| 112 | Settings/Looks | SYN-10 | Remote environment offline or errors | Partial | Link states connected/connecting/offline/pair again/update needed/port in use show in the badge. Missing: a Reconnect button, "last output from 3:10… | read | unknown | — |
| 113 | Settings/Looks | SYN-11 | Follow host apps from a relay session | Partial | Follow-host-apps state and set_relay_follow command are wired (relayFollowHostApps). No desktop UI row for it found by grep in ui/shell tsx; the togg… | read | unknown | — |
| 114 | Settings/Looks | SYN-12 | Personal sync across devices | Missing | No Mini account personal sync, no what-syncs chooser, no device keys. Vision itself marks it NEW and fixture-tested only. | read | unknown | — |
| 115 | Settings/Looks | SYN-13 | Continue a task on another device | Partial | Remote app exists with agent runs, action sheet and live output. Run list, request Allow/Deny and follow-up send were not read. | name-only | unknown | — |
| 116 | Settings/Looks | SYN-14 | Pair a phone as a full host (mobile) | Missing | No phone-as-full-host pairing (QR, Noise handshake, device grant). Vision marks it NEW. Relay pairing (SYN-02) is a different mechanism. | read | unknown | — |
| 117 | Settings/Looks | SYN-15 | Phone routes a capability to a paired desktop | Missing | No "Terminal · on studio-mac" capability routing from a phone. Vision marks it NEW. | read | unknown | — |
| 118 | Settings/Looks | SYN-16 | Org workspace runner | Missing | No org workspace-runner policy or audit entry. Vision marks it NEW. | read | unknown | — |
| 119 | Settings/Looks | SYN-17 | Hide, don't break on unsupported platform | Missing | No platform-capability filtering of the palette/sidebar and no remote-only "needs your Mac" state. Vision marks it NEW. Absence by name and behaviour… | read | unknown | — |
| 120 | Settings/Looks | SYN-18 | Phone shell: a room is the unit | Missing | No phone shell (Rooms miniature, one pane at a time, native sheets). Only isolated narrow-width rules (e.g. quickStyle.css:104-106) and the Settings… | read | unknown | — |
| 121 | Settings/Looks | UPD-01 | Download and verify an install | Partial | Release workflow builds macOS universal DMG, Windows NSIS/portable ZIP/MSIX and references SHA256SUMS/minisig (counts only). Linux .deb and the relea… | name-only | unknown | — |
| 122 | Settings/Looks | UPD-02 | Command-line install and uninstall | Partial | install.sh exists with --uninstall; --version, checksum verify and PATH install not read. Vision cites README; script lives under scripts/. | name-only | unknown | — |
| 123 | Settings/Looks | UPD-03 | Update Mini (manual today) | Partial | About header links "View desktop releases". Missing: the Updates row ("Updates are manual today", Open release page) and the Version/build/Copy rows. | read | unknown | — |
| 124 | Settings/Looks | UPD-04 | In-app update of the binary | Missing | No in-app self-update (icon, notes+size, signed download, swap at quit). updatesModel serves app updates only. Vision marks it NEW. | read | unknown | — |
| 125 | Settings/Looks | UPD-05 | Update available with org policy | Missing | No managed-update state (lock icon, "Updates are managed by your organisation"). Vision marks it NEW. | read | unknown | — |
| 126 | Settings/Looks | UPD-06 | Relaunch and restore after update | Partial | Restored-session strip with Dismiss and focus-return ships (names panes). Missing: tabs/unsaved-draft counts and the post-update "What's new" note. | read | unknown | — |
| 127 | Settings/Looks | UPD-07 | Data location and uninstall | Missing | No "Where your data lives" row (profile folder, Reveal, size, uninstall note). MINI_HOME exists only in CLI/docs. | read | unknown | — |
| 128 | Settings/Looks | STA-01 | Empty app or list | Partial | Kit Empty (icon tile, title, sub, action) exists; the zero-empty-state rule (one sentence + one primary action in every app/pane) was not audited per… | name-only | unknown | — |
| 129 | Settings/Looks | STA-02 | Page failed to open | Partial | Card over the page with the failure text, Try again and Open in Built-in ships. Missing: structured What happened / What is safe / One thing to do, D… | read | unknown | — |
| 130 | Settings/Looks | STA-03 | Page crashed twice | Missing | No renderer-crash reload-then-"This page crashed twice" Try-again page with exit code and 10 s rule. | read | unknown | — |
| 131 | Settings/Looks | STA-04 | Mini is offline | Partial | Connect failures clear when the browser comes back online. No offline banner ("You're offline. Local apps keep working."), no "Last synced" stamps fo… | name-only | unknown | — |
| 132 | Settings/Looks | STA-05 | Portal unreachable | Missing | No Portal cached-data view with Last updated, Retry back-off ("Next try in 30 s") or queued/disabled org actions. | read | unknown | — |
| 133 | Settings/Looks | STA-06 | Older portal lacks a feature | Missing | No "this portal is older" notice on a 404 section. | read | unknown | — |
| 134 | Settings/Looks | STA-07 | Permission denied for an action | Partial | denied_by_rule maps to one generic line ("A rule blocks this. Check Settings > Agent and access."). Missing: who/when/which rule, rule vs denied vs e… | read | unknown | — |
| 135 | Settings/Looks | STA-08 | Blocked by org policy | Partial | Browser org policy (blocked domains, downloads, https-only) exists and a "blocked by your organisation" phrase appears in browser code. A unified mes… | name-only | unknown | — |
| 136 | Settings/Looks | STA-09 | Capability not granted | Partial | Capability requests are decided on the Requests page (Allow/Deny). No inline prompt inside the app frame ("Notes Plus wants to reach the network", Le… | name-only | unknown | — |
| 137 | Settings/Looks | STA-10 | Host unreachable | Missing | No host-unreachable full-window state with Restart host / Open logs / auto-resume. Pages show their own ErrorState (ui.tsx:32-41). | read | unknown | — |
| 138 | Settings/Looks | STA-11 | App crashed or failed to load | Partial | Frame note "<App> could not start. <err>" with Try again ships (start errors only). Missing: "This app stopped" for later crashes, three-part message… | read | unknown | — |
| 139 | Settings/Looks | STA-12 | Crash recovery on relaunch | Partial | Restored-session strip ships. Missing: unclean-exit detection, "2 unsaved Editor drafts: notes.md, todo.md" line (apps/editor/src/drafts.ts not read)… | read | unknown | — |
| 140 | Settings/Looks | STA-13 | Page cannot be opened for this member (walkthro… | Partial | Walkthrough header states a followed page uses the follower's own sign-in and treats a refusal/sign-in detour as a problem. The card with Ask present… | name-only | unknown | — |
| 141 | Settings/Looks | STA-14 | Load failed with retry | Partial | ErrorState (icon, title, one sentence, Try again) ships; empty list is not drawn as "no items" by it. Missing: What happened / What is safe / One thi… | read | unknown | — |
| 142 | Settings/Looks | STA-16 | Model not connected | Partial | "No model connected" empty state and a Detected agents list ship in Settings. Missing: the inline state inside the agent composer, "question is kept… | read | unknown | — |
| 143 | Settings/Looks | STA-17 | Storage full or write failed | Missing | No "Couldn't save X: <path>: disk is full" card with Retry / choose another folder. Absence by behaviour search; hits for "no space" were unrelated s… | read | unknown | — |
| 144 | Settings/Looks | STA-18 | Rate limited | Partial | rate_limited maps to "Too many attempts. Wait N seconds, then try again." Missing: automatic retry with countdown, Retry now, queued changes, portal-… | read | unknown | — |
| 145 | Settings/Looks | STA-19 | Draft recovered | Partial | Header says a panel keeps drafts when a write cannot land and offers compare/recover (draftStore, diffLines imported). Behaviour and the "N drafts ke… | name-only | unknown | — |
| 146 | Settings/Looks | STA-20 | Wrong platform or engine unavailable | Missing | No "feature needs X" state offering engine install or pair. Vision marks mobile § 5 as design. | read | unknown | — |
| 147 | Settings/Looks | STA-21 | Sealed content while locked | Partial | Lock screen exists (LockedPanel, unlock, erase option). The agent-asked-to-read explanation and the Activity "Refused: Mini is locked" row were not t… | name-only | unknown | — |
| 148 | Settings/Looks | A11Y-01 | Keyboard-only through the shell | Partial | Visible focus ring (2px, var(--focus-ring)) and forced-colors Highlight outline ship. Region cycling (1 Sidebar 2 Top band 3 Pane 4 Composer) and the… | read | unknown | — |
| 149 | Settings/Looks | A11Y-02 | Screen reader announcements | Partial | Polite/assertive live regions with coalescing ship. Which events call announce (toast, layout, restore, search count) not traced. | read | unknown | — |
| 150 | Settings/Looks | A11Y-03 | Text size | Partial | Text size setting (Small/Default/Large/Larger, 90–130 %) ships. Mod+= / Mod+- is bound to browser page zoom (browser.zoomIn/zoomOut), not to UI text… | read | unknown | — |
| 151 | Settings/Looks | A11Y-06 | Forced colors | Partial | Forced-colors rules exist (Highlight outline, flash outline). Seams/selection coverage across all surfaces not read. | name-only | unknown | — |
| 152 | Settings/Looks | A11Y-07 | Sidebar and layout by keyboard | Partial | Band dock grip is a role=separator with aria-valuenow. Sidebar divider Shift+Arrow resize, per-step announce and Esc-cancel were not read. | name-only | unknown | — |
| 153 | Settings/Looks | A11Y-11 | Hit targets and touch | Partial | @media (pointer: coarse) and html[data-pointer="coarse"] touch sizing exist. 44 px targets, no hover-only actions and long-press replacing right-clic… | name-only | unknown | — |
| 154 | Settings/Looks | A11Y-12 | Terminal scrollback for VoiceOver | Partial | No aria-live or log-role scrollback found by grep in apps/terminal/src; screen-reader scrollback and navigable command/result blocks are unconfirmed.… | name-only | unknown | — |
| 155 | Settings/Looks | A11Y-13 | Voice as an input alternative | Partial | Hold-to-talk and tap-to-keep-listening shortcut ship in the Voice app. Missing: captions on stage, words routed to Agent as an input alternative not… | read | unknown | — |
| 156 | Portal | NTF-11 | Mentions and collaboration inbox | Partial | Lives as a "Mentions inbox" card on Home (Home.tsx:90), not Messages › Inbox with Channels/DMs tabs. Rows have Mark as read / Open thread, no Mention… | read | unknown | — |
| 157 | Portal | LIB-02 | App detail | Partial | Primary button says "Get" not "Install". No Verified publisher pill; versions list has no per-version notes or "Signed" pill. | read | unknown | — |
| 158 | Portal | LIB-03 | Install an app | Partial | Scope picker and permission review shipped. No separate Confirm sheet ("Install X 0.9.2 for ..."), no Installing/progress step, no installed screen (… | read | no | M |
| 159 | Portal | LIB-05 | Install from a file | Partial | Entry is a button, not a ⋯ menu (Install from file / Publish / Catalog sources). Dialog takes a path field; no "Choose file…" with size. No "publishe… | read | no | M |
| 160 | Portal | LIB-09 | Update that adds permissions | Partial | Reuses ReviewDialog: title "Review update", buttons Not now / Update without new permission / Update and allow instead of Keep current / Accept and u… | read | unknown | — |
| 161 | Portal | LIB-13 | Enable or disable an app | Partial | Toggle shipped (api.enable). No "Off · stopped, widgets paused" subline or Paused widget placeholder found. | read | unknown | — |
| 162 | Portal | LIB-15 | Add-on performance warning | Missing | No grep hit for add-on frame count warning, Add-ons settings note, Library note or System Monitor link. | read | yes (native/runtime) | L |
| 163 | Portal | LIB-16 | Theme pack from the Library | Partial | Theme pack select in Appearance shipped (Classic/Dusk). No dedicated Themes chip/shelf in Library found, no Dusk preview panel. apps/theme-dusk exist… | read | no | M |
| 164 | Portal | LIB-17 | App launcher | Partial | Opens from "All apps" / ⌘⇧A, not ⌘Space. No ⌘1–⌘9 tile shortcuts or ⌘N hints on tiles found. No hover update icon in Launcher.tsx/launcherModel.ts (w… | read | unknown | — |
| 165 | Portal | LIB-21 | Suggested widgets shelf | Partial | Add / Not now shipped with reason. Don't-suggest is two buttons ("Don't suggest from my usage" / "Don't suggest this"), not one. Mounted only in widg… | read | unknown | — |
| 166 | Portal | LIB-23 | App blocked by an admin or yanked | Partial (on `design-system/portal-replica`, not merged; Missing on main per the report) | Report: no "Blocked by <person>" card pill, no blocked date/reason line, no "Rolled back to 0.9.2" installed row, no Portal Catalog "Block version" dialog (g… **Branch (owner, fda298d1/a07d6c0e):** Library detail marks blocked versions with a member notice and hides Install; Portal Catalog shows the notice, Unblock for the operator and a block/unblock form. **Remains:** pill on the Library card; separate yanked state; "rolled back to" line; blocker and reason (server sends only `blockedAt`); tests. | read (report); branch not run | yes (server) | L (remaining size not estimated) |
| 167 | Portal | LIB-24 | Catalog sources | Partial | dedupeCatalog merges by packageId, newest wins. Source is not shown on the card (only "From" in AppDetail.tsx:64); "both sources kept" not retained.… | read | unknown | — |
| 168 | Portal | LIB-27 | Offline Library | Partial | Only generic ErrorState with retry. No "You're offline" note, per-source offline status or "saved on <date>". | read | no | M |
| 169 | Portal | BLD-01 | Start from a blueprint | Partial | Picker lists 6 starters (focus, quick, watch, triage, live, botpack), not the four kinds App / Add-on / Theme / Widget. No Name step with Create; app… | read | unknown | — |
| 170 | Portal | BLD-03 | Describe it and review the draft | Partial | Describe box, proposed-draft sheet, per-file +/- diff, Discard shipped. Button is "Apply to project" not Accept. No example chips ("A standup bot"),… | read | unknown | — |
| 171 | Portal | BLD-06 | Visual studio | Partial | Drag reorder shipped, but flow is intent chooser (App/Skill/Bot) + prompt + blocks, not Parts / Canvas / Generated code. No inline generated-code pan… | read | no | L |
| 172 | Portal | BLD-07 | Problems and readiness | Partial | Rows in words, per-row safe Fix button, score of 100 with progress bar shipped. Heading is "Check" / "Valid manifest" not "Problems · 3"; no "Repair… | read | unknown | — |
| 173 | Portal | BLD-08 | Simulate a bot | Partial | Free-text chat with a flow trace. No sample-event chips (mention, weekday 09:30, task assigned), no Send per event, no "Actions it took" dry-run log. | read | unknown | — |
| 174 | Portal | BLD-10 | Install locally to try | Partial | "Install / Update in Mini" posts mini.builder.install, only for visual drafts (draft.visual). installedRuntime.ts is a runtime renderer, not the flow… | read | unknown | — |
| 175 | Portal | BLD-13 | Publish | Partial | One dialog (path field, portal account, who can install, approver note) instead of five steps. Package is typed not chosen. No permission summary, no… | read | yes (server) | M |
| 176 | Portal | BLD-20 | Builder visual launch dialog | Missing | Shipped dialog is "Build a widget" with a copyable scaffold command. No "Open visual Builder" palette row, no "Prepared for you" package review, no "… | read | no | L |
| 177 | Portal | PTL-01 | Portal home | Partial | Greeting, Your work stats, workspaces, shared, apps, catalog, mentions inbox. No organisation summary card (People / Workspaces / Your role), no Appr… | read | unknown | — |
| 178 | Portal | PTL-15 | Workspaces (member) | Missing | Page is the manage view (new, rename, projects, members). No Mine / Available split, no Needs access pill, no Request access. grep for request access… | read | unknown ("probably no") | M |
| 179 | Portal | PTL-16 | Team bots | Partial | Org-published roles with "Add X to my agent" and an editor. No owner and who-can-use line, no You can use / Request pill, no request flow. | read | unknown | — |
| 180 | Portal | PTL-27 | Offboard a member | Partial | Pick, Transfer to, When, confirm dialog, schedule shipped. No "What moves" preview cards (bots, tasks, workspace access counts); no done note. | read | unknown | — |
| 181 | Portal | PTL-38 | Device approval | Partial | Pending list, Approve, Revoke with confirm, Mini version column. No disk-encrypted attribute, no link to the audit entry. | read | unknown | — |
| 182 | Portal | PTL-41 | Federation settings | Partial | Toggle plus Allow list and policy form under "Mail outside the organisation". No peers table with Delivery "Signed ✓" and Policy columns, no Test act… | read | unknown | — |
| 183 | Portal | PTL-48 | Live updates in the Portal | Partial | SSE scopes plus 400 ms coalescer shipped. No "updated just now" indicator found ("just now" only in network.ts:273, externalReview.ts:18). | read (no mock) | unknown | — |
| 184 | Portal | LIB-20 | Widget Gallery | Partial | Targets (sidebar, dashboard, top bar, menu bar, team layout) shipped. Preview hard-coded to glass preset (:44); no Glass/Flat style picker found. | read | unknown | — |
| 185 | Portal | BLD-15 | Approve or reject a submission | Partial | Approvals page handles agent requests only (Waiting / Decided). Listing approve/reject lives in Catalog admin (decideListing). No Listings / Agent re… | read | unknown | — |
| 186 | Portal | LIB-01 | Browse the Library | Partial | Tabs Apps / Installed / Updates · n, search and kind chips shipped. Kind chips are All / Apps / Add-ons / Services / Packs / Extensions (with counts)… | read | no | M |
| 187 | Portal | LIB-04 | Permission and capability consent | Partial | Plain-sentence capability list and Accept/Cancel review shipped (InstallFlow). Runtime request dialog shows Deny / Allow once / Allow for this task /… | read | unknown | — |
| 188 | Portal | LIB-06 | Install started elsewhere (CLI) | Partial | Behaviour shipped: `mini app install` posts the install, the review opens in Mini, confirm answers the CLI. The dialog is the Library ReviewDialog ti… | read | unknown | — |
| 189 | Portal | LIB-07 | Updates tab | Partial | Updates · n tab, empty/error/"Couldn't check updates" states shipped. The tab reuses the Apps card grid with a per-card Update button: no list rows w… | read | unknown | — |
| 190 | Portal | LIB-08 | One-click update | Partial | Update icon on sidebar entry, launcher tile and Library card with "Update available - click to update" tip, click updates, review when new permission… | read | unknown | — |
| 191 | Portal | LIB-10 | Probation and rollback | Partial | Host keeps the old version 24 h and restores it on a failed start (server side shipped). The shell never calls `api.started` and never reads `probati… | read (shallow) | no | S |
| 192 | Portal | LIB-11 | Installed app settings | Partial | Granted with Revoke, settings form from manifest, exported actions, Data (size), Updates policy, uninstall with Keep my data / Delete my data now: sh… | read | unknown | — |
| 193 | Portal | LIB-14 | Add-ons (plugins) | Partial | Add-ons kind chip and "Add-on: <name>" lines in App detail shipped. No "Adds to Editor" foot on cards, no host-slot diagram (panel / toolbar item / r… | read | yes (runtime) | — |
| 194 | Portal | BLD-04 | Edit code beside a live preview | Partial | Plain textarea, no syntax highlighting; preview reloads on a debounce, not on ⌘S; no "Saved" / "Reloaded in N ms" pill. Preview has View/Widget tabs,… | read | no | L |
| 195 | Portal | BLD-05 | Design the widget tile | Partial | Simulator exists (size s/m, Live/Sample data). No Widget authoring tab: no data-action / face / size pickers, no "Add a widget"; widgets only come fr… | read | no | L |
| 196 | Portal | BLD-11 | Link a dev app (hot reload) | Partial | Link by path field + "Link folder", toast promises reload. No reload log ("src/App.tsx changed · reloaded in 84 ms"); pill is warn "Dev build" not in… | read | yes (host) | S |
| 197 | Portal | BLD-14 | Follow a submission | Partial | Table with status, reviewer note, Withdraw+confirm. Missing: status filter chips with counts, Resubmit after "sent back", entry from shell Library. L… | read | yes (server) | M |
| 198 | Portal | BLD-16 | Self-approve rule | Partial | Self-approval is role-derived ("You can approve this yourself"). No org `sharing.selfApprove` toggle (server + portal setting) and no "You can't appr… | read | yes (server) | M |
| 199 | Portal | BLD-18 | Staged rollout to pilot workspaces | Partial | Start rollout with pilot workspace checkboxes, pilot checks, promotion review/confirm all shipped. Missing: people counts per pilot, per-workspace "W… | read | no | S–M |
| 200 | Portal | BLD-21 | Import a signed private catalog | Partial | Import and signature/sha/version checks exist but only via CLI. Portal shows last-import Note and "Imported from … signed by" origin line. No Server… | read | yes (server) | M |
| 201 | Portal | PTL-03 | Mail and messages outside the org | Partial | Sending to user@host works when federation is on; "@host" tag and the portal's "Not delivered" notice exist. Missing: "Outside Halcyon Works" warn pi… | read | yes (server) | M |
| 202 | Portal | PTL-09 | Shared snapshots and team skills | Partial | Snapshots and team skills are shipped as tabs. Missing: "Pin to your Dashboard" with a "Pinned ✓" state and toast (no pin code in Shared.tsx). The vi… | read | no | S |
| 203 | Portal | PTL-10 | Organisation knowledge | Partial | Repository status Note, entry counts, refresh/sync and a visibility-triggered refresh are shipped. Missing: unreadable entries listed with "You can't… | read | yes (server) | S |
| 204 | Portal | PTL-17 | Shared compute | Partial | Pools (owned and granted), runners, job submit, Cancel with confirm and job states are shipped. Missing: the summary stat strip ("6 / 8 runners busy… | read | yes (server) | M |
| 205 | Portal | PTL-19 | Control room | Partial | Table of work orders (Team, State) and a runs table with the current step, pending decision and outcome. Different: the action is "Pause new dispatch… | read | unknown | — |
| 206 | Portal | PTL-20 | Blocked job escalation | Partial | Shows why the job is blocked, who the escalation went to, and an acknowledgement both teams see. Different entry point: it appears in Mentions and Ap… | read (shallow) | unknown | — |
| 207 | Portal | PTL-22 | Partner review (pilot) | Partial | Origin preview (who receives, what leaves, blockers), sharing record and Revoke with confirm are shipped. Missing: an access end date ("can read unti… | read | yes (server) | S |
| 208 | Portal | PTL-24 | Admin overview | Partial | Clickable stat cards (members, devices, approvals waiting, catalog, activity heat map) are shipped. Missing: a health row ("Gateway, SSO and SIEM · A… | read | yes (server) | M |
| 209 | Portal | PTL-26 | Change a role or remove a member | Partial | Role Select per row; confirm only when owner is involved; Remove with confirm, 30-day restore and an Undo toast. Missing: a per-role consequence shee… | read | no | S |
| 210 | Portal | PTL-35 | AI Gateway and budgets | Partial | Providers with status, org and per-workspace budgets, decision log and run reconciliation are shipped. Missing: a member's own "My AI spend" stat wit… | read (shallow) | unknown | — |
| 211 | Portal | PTL-36 | Catalog admin | Partial | Listings, review, Block with confirm, and templates (required/available per org or workspace) are shipped. Missing: Unblock in the portal UI (the ser… `design-system/portal-replica` (not merged) adds Unblock and a block/unblock form in Portal Catalog. | read | yes (server) | L |
| 212 | Portal | PTL-40 | Organisation settings: SSO and SIEM | Partial | OIDC form with status pill and redirect URL; signed SIEM webhooks with "Send test event" (result in a toast) and "Last sent". Missing: a delivery his… | read | yes (server) | M |
| 213 | Portal | PTL-43 | Joint runs across teams | Partial | The shipped model is funding: "Propose who pays", approve, reconcile. Missing: the per-team consent row (Allow once / Allow for this task / Don't all… | read (shallow) | yes (server) | M |
| 214 | Portal | PTL-44 | Portal operator server page | Partial | Organisations table (name, short name, members, created) and service health with "Export" download are shipped. Missing: a Storage column; a "Block a… | read | yes (server) | L |
| 215 | Portal | PTL-46 | Portal on a narrow pane | Partial | Under 640 px the side nav becomes a native `<select>` section picker in a top bar, and the roadmap becomes an agenda. The vision has a drill-down sec… | read | no | S |
| 216 | Portal | PTL-49 | Edit the org template | Partial | Template per org or workspace with a per-app Segmented control (required/available), save and delete. Missing: a "preview what a new member gets" ste… | read | no | S |
| 217 | Apps | NOTES-09 | Team notes live | Partial | Offline-edits-wait-and-merge not found | read (shallow)† | unknown | L |
| 218 | Apps | NOTES-11 | Export a note | Partial | Only Markdown export found; HTML/PDF/DOCX/print not found | read (shallow)† | unknown | M |
| 219 | Apps | TEAM-07 | Timeline view | Partial | Drag-to-reschedule not found (no pointer/drag handlers in file) | read (shallow)† | unknown | M |
| 220 | Apps | TEAM-17 | Keyboard shortcuts | Partial | `e` edit key not in keyIntent | read (shallow)† | unknown | S |
| 221 | Apps | DASH-04 | Gallery from Dashboard | Partial | Shows "Install X first" text only; no install prompt | read (shallow)† | unknown | S/M |
| 222 | Apps | DASH-09 | Layout preset | Partial | No undo after apply found | read (shallow)† | unknown | S |
| 223 | Apps | DASH-13 | Refresh and failure | Partial | Link to diagnostics page not found | read (shallow)† | unknown | S/M |
| 224 | Apps | CAP-05 | Weekly patterns | Partial | KPIs + `<progress>` bars only; no leverage chart; no "adjust next week's plan" | read (shallow)† | unknown | M |
| 225 | Apps | CANVAS-06 | Read-only member | Partial | Request-access / leave action not confirmed | read (shallow)† | unknown | M |
| 226 | Apps | CREATE-02 | Sort and vote | Partial | No drag-into-groups found | read (shallow)† | unknown | M |
| 227 | Browse | ENG-03 | Switch default engine | Partial | Toast says "Moved N cookies" only when moved>0 (`engineLogic.ts:224`); no "skipped" count anywhere (grep `skipped` in settings: none). Web only, S | read | unknown | S (§12) |
| 228 | Browse | ENG-06 | Ask before opening in another engine | Partial | Vision offers allow once, **always** or decline; shipped has only Open in X (once) and Open here. No "always, stop asking" choice. Web only, S | read | unknown | — |
| 229 | Browse | ENG-07 | Engine per site | Partial | The earlier claim "no per-site rule" was wrong. Rule store, menu items and the lookup order (tab choice → site rule → default) are shipped. **Missing:… | read | no (web only, §10) | M (§6 slice 6) |
| 230 | Browse | ENG-08 | Stale or refused engine | Partial | Backend complete. **Missing in UI:** the 21-42 day `warning` the host sends on the engine row is never read (`warning` in `engine.tsx`/`engineLogic.ts… | read | no (web only, §10) | M (§6 slice 6) |
| 231 | Browse | BRW-02 | Ask Mini from address bar | Partial | No "Ask Mini" suggestion row in the list (`core/suggest.ts:5` kinds: tab/bookmark/history/url/search); plain Enter on a question searches. ⌥↵ opens be… | read | unknown | — |
| 232 | Browse | BRW-04 | Chrome in top band | Partial | Collapse is measured overflow (`:280`), not the vision's under-1000 px rule; customize dialog exists. Web only, S | read | unknown | — |
| 233 | Browse | BRW-06 | Zoom | Partial | Not remembered per site (zoom lives on the tab). Web only, S | read | no (§6 slice 1) | M (§6 slice 1) |
| 234 | Browse | BRW-07 | Reader mode | Partial | Shortcut is ⌥⌘R, not ⇧⌘R; button defaults to the menu, not the top bar. Web only, S | read | unknown | S (§12) |
| 235 | Browse | BRW-08 | Print and export PDF | Missing | All of it. **Native needed:** a host op for the system print dialog and for PDF export (WKWebView `printOperation`/`createPDF`, WebView2 `PrintToPdf`)… | read | yes (mini-desktop) | L (§6) / M (§12) |
| 236 | Browse | BRW-10 | Picture in picture | Missing | All. **Native needed:** the host must enable and drive PiP on the page's video (WKWebView `allowsPictureInPictureMediaPlayback` / presentation mode; W… | read | yes (mini-desktop) | L (§6) / M (§12) |
| 237 | Browse | BRW-11 | Private tab or window | Partial | Private **tab** only, no private window. Agent-cannot-see not traced. Window would need host work only if a separate window is wanted (`crates/mini-de… | read | unknown | — |
| 238 | Browse | BRW-12 | Site permission prompt | Partial | Revoke exists (earlier note was wrong). Remaining difference: a bar with a checkbox, not the three Allow once / Always / Deny buttons of screen 10. We… | read | unknown | M (§6 slice 1–2) / S (§12) |
| 239 | Browse | BRW-15 | Download a file | Partial | No "Open" (with the default app) and no "Show in folder". **Native:** the host has a reveal only for logs (`crates/mini-host/src/logs_api.rs:34`); a d… | read | yes (mini-host, not mini-desktop) | — |
| 240 | Browse | BRW-16 | Bookmark a page | Partial | No "name and folder" step on ⌘D; it saves silently with the title and no folder. Web only, S | read | unknown | S (§12) |
| 241 | Browse | BRW-17 | Bookmarks manager | Partial | Search, folders, move, delete and import exist. No rename of a bookmark or folder in the page. Web only, S | read | unknown | — |
| 242 | Browse | BRW-18 | History page | Partial | No ⌘Y binding (grep of `Main.tsx` keys and manifest); delete a **range** (last hour/day) missing, only one entry or all. Web only, S | read | unknown | S (§12) |
| 243 | Browse | BRW-19 | Extensions (v1 answer, v2 guest) | Missing | v1: recognise a pasted store link, one-sentence answer, offer the built-in or a recipe (shell/app work, M). v2 guest with the four-cell card and dated… | read | v1 no; v2 guest yes | M (v1) / L (v2) (§12); L+ (§6) |
| 244 | Browse | BRW-20 | Content blocking per site | Missing | All. **Native needed:** request filtering in the host (WKContentRuleList on macOS, `WebResourceRequested` on WebView2) with a blocked count per page,… | read | yes (mini-desktop) | L |
| 245 | Browse | BRW-21 | Ask about a selection | Partial | Right-click offers only Ask; Summarize/Translate/Explain live in the lasso card. Web only, S | read | unknown | — |
| 246 | Browse | BRW-22 | Lasso a region | Missing | page | read | mostly web; native only for OCR | L (§6) / M (§12) |
| 247 | Browse | BRW-23 | Page layout | Partial | Save per site and "Revert This Site's Layout" exist. Entry differs: edit mode starts from the shell (⇧⌘E / palette "Edit layout", `ui/shell/src/frame/… | read | unknown | — |
| 248 | Browse | BRW-24 | Open a link sent from another app | Partial | No "which handler" chooser. Web only, S | read | unknown | — |
| 249 | Browse | BRW-26 | Walkthrough: follower | Partial | Join, own sign-in, pause-to-explore/Rejoin and the cannot-open problem are shipped. **Different:** the invite does not "arrive": the follower pastes a… | read | unknown | — |
| 250 | Browse | BRW-29 | Tabs sleep and wake | Partial | Works as described, but the default is 30 min (`manifest.json` `sleepAfterMinutes` default 30), not the vision's 3 min. Restore is reload of the addre… | read | unknown | S (§12) |
| 251 | Browse | BRW-31 | Autofill from Vault | Partial | No offer on focusing a login field (no focus hook in `apps/browser/src`, no autofill in `crates/mini-desktop/src`); no save-new-login offer (grep `sav… | read | yes (native/host page event) | M (§12) |
| 252 | Browse | BRW-32 | Passkey handoff | Missing | All. **Native needed:** the macOS browser passkey entitlement and WebAuthn delegation in WKWebView (WebView2 hands to Windows Hello itself), then the… | read | yes (mini-desktop) | L (§6) / M (§12) |
| 253 | Browse | BRW-33 | Open a PDF link | Partial | Clicking a PDF link is not intercepted: no `open.pdf` sender in `apps/browser/src`, so the page engine shows or downloads it, and Reader opens only fr… | read | unknown | — |
| 254 | Browse | APP-READER-02 | Read and navigate | Partial | **Different:** the position is kept only for workspace PDFs. A file picked or dropped from the computer "has no path, so no saved position" (`session.… | read | unknown | — |
| 255 | Browse | APP-READER-12 | Shortcuts sheet | Partial | **Missing:** "find a binding": no search field in the 39-line sheet. Shell/app only, S | read | unknown | — |
| 256 | Browse | APP-FILES-01 | Browse and preview | Partial | **Different:** a flat one-folder list with breadcrumbs, not the vision's expandable tree of the workspace folder. Preview shipped. App only, S-M | read | unknown | — |
| 257 | Browse | APP-FILES-03 | Create checkpoint | Partial | **Different:** a checkpoint saves the one selected file ("Select a file before creating a checkpoint."), not a snapshot of all tracked files, and is a… | read | unknown | — |
| 258 | Browse | APP-FILES-05 | Bookmark folders | Partial | **Different:** bookmarks never reach the Recent files widget: `files.widget.recent.v1` lists only recently opened files (`worker.ts:369-373`). Bookmar… | read | unknown | — |
| 259 | Browse | APP-FILES-07 | No folder yet | Missing | Empty state explaining why, a Choose folder button and reload of the tree. Whether the shell can set a workspace folder from here was not traced. App… | read | unknown | — |
| 260 | Browse | APP-TERM-06 | Command history | Partial | **Different:** picking inserts the command; it does not rerun it (deliberate safety choice), and history covers this session only. S if rerun is wante… | read | unknown | — |
| 261 | Browse | APP-TERM-12 | Drop files to paste paths | Missing | All. **Native needed:** a web view does not expose the real path of a dropped Finder file, so the host must forward drop paths (wry drag-drop handler)… | read | yes (wry drag-drop) | — |
| 262 | Browse | APP-EDIT-06 | Markdown preview | Partial | **Different:** Preview replaces the source (`showEditor` only in Edit mode, `:753`) instead of rendering beside it. App only, S | read | unknown | — |
| 263 | Browse | APP-EDIT-07 | Diff | Partial | No git base (grep `git` in `apps/editor/src`: none); no next/previous hunk in `DiffView.tsx`. S-M | read | unknown | S (§12) |
| 264 | Browse | APP-EDIT-11 | Language packs | Missing | Library install and review of a pack, LSP plumbing between the service and the Editor, diagnostics/completion/build-task UI. **Host work needed** (pro… | read | yes (mini-host, not mini-desktop) | L |
| 265 | Browse | APP-VAULT-01 | Add an item | Partial | No card type. S | read | unknown | S (§12) |
| 266 | Browse | APP-VAULT-05 | Per-item agent rule | Missing | Per-item Ask/Allow/Never, its storage and enforcement in the agent login tool. Host + shell, M | read | yes (mini-host, not mini-desktop) | — |
| 267 | Browse | APP-VAULT-06 | Vault unreachable | Partial | Settings matches. **Different in the Vault app:** the error is dropped and the message wrongly says the app runs outside Mini instead of naming the pr… | read | unknown | — |
| 268 | Browse | APP-VAULT-07 | Export vault | Partial | A passphrase-sealed file with the vault items exists, but only as part of the whole-profile backup; no Export in the Vault app or vault-only file. S | read | unknown | — |
| 269 | Shell/Sidebar | SHL-01 | Window chrome per platform | Partial | Read. macOS: transparent title bar, traffic lights placed by `macos::place_traffic_lights` (titlebar.rs:3-4, `overlay` :64-66). Linux: native WM bar (… | read (V) | unknown | — |
| 270 | Shell/Sidebar | SHL-02 | Top band anatomy | Partial | Read. Band has sidebar toggle, title/workspace (TopBand.tsx:229-234), Browser chrome (`BandLeft`/`BandRight`), island centre (:238), app action strip… | read (V) | unknown | — |
| 271 | Shell/Sidebar | SHL-07 | Sidebar panel (agent) | Partial | Manifest exists: apps/agent/manifest.json:29-34 has a `panel` view with slot `sidebar-panel` (the earlier "no manifest" note was wrong). Sidebar rende… | read (V) | unknown | M (§9) |
| 272 | Shell/Sidebar | SHL-15 | Apply/rename/delete saved layout | Partial | `renameSavedLayout` exists (savedLayouts.ts:602) but LayoutPicker.tsx has no rename control (grep "rename": none); delete has no Undo toast in the fil… | read (V) | unknown | M (§9) |
| 273 | Shell/Sidebar | SHL-19 | Receive shared layout | Partial | Received layouts: Preview, Save a copy, Apply, Accept proposal (LayoutPicker.tsx:33-37); params stripped (sharedLayouts.ts:42); suggested/fixed (share… | read (V) | unknown | — |
| 274 | Shell/Sidebar | SHL-22 | Undo / restore default layout | Partial | V. Palette commands "Restore default layout" and "Undo layout change" exist. Different: no confirm step; restore acts at once and a toast is the way b… | read (V) | unknown | S (§9) |
| 275 | Shell/Sidebar | SHL-25 | Start in the strip | Partial | Read. Logic shipped: `resolveStage` returns `launcher-strip` when `paneCount === 0 && startInStrip` (stageModeModel.ts:48); the core setting `shell.st… | read (V) | unknown | — |
| 276 | Shell/Sidebar | SHL-30 | Narrow window | Partial | Panes cap by window width: 3 at 1280, 2 at 1100, else 1 (state/layout.ts:264); `sidebarSheet` signal exists. The vision's 800 px sidebar-to-sheet thre… | read (V) | unknown | — |
| 277 | Shell/Sidebar | SHL-32 | Close window | Partial | Read. `close_decision` hides the main window and keeps the process when background Mini is usable (keep-running pref, org allows, icon shown) or pop-o… | read (V) | unknown | — |
| 278 | Shell/Sidebar | SHL-33 | Split view from the Browser | Partial | The flow's chord is Cmd+Shift+\\, which shipped Mini uses for **Focus mode** (Frame.tsx:163-166): a key conflict. Restore-after-relaunch of the two-ta… | read (V) | unknown | — |
| 279 | Shell/Sidebar | SHL-34 | New window / drag tab out | Partial | Read. Dragging a Browser tab out of the window tears it into a new window (`outsideTabDrop`, store.ts:594); with three panes the drop zone reads "New… | read (V) | unknown | — |
| 280 | Shell/Sidebar | TAB-02 | Switch tabs | Partial | Arrow keys and `PANE_LABEL` exist. No Cmd/Ctrl+1-9 handler found (grep Digit / Mod+N: none). | read (V) | unknown | M (§9) |
| 281 | Shell/Sidebar | TAB-03 | Close/reopen closed tab | Partial | Read. × on hover and Close in the row menu (rows.tsx:101,153); closed ring of 20 (`CLOSED_CAP`), private/agent/blank never recorded (closed.ts:21-23);… | read (V) | unknown | — |
| 282 | Shell/Sidebar | TAB-04 | Pin as favourite | Partial | Read. Row menu "Pin tab / Unpin tab" (core/sidebar.ts:75); pinned tabs become tiles in the favourites grid with apps (Sidebar.tsx:362-367, `PinButton`… | read (V) | unknown | — |
| 283 | Shell/Sidebar | TAB-05 | Make a stack | Partial | Read. A stack is a Browser tab group. The row menu offers "Add to new group" / "Move to …" / "Remove from group" (core/sidebar.ts:78-81); "new" create… | read (V) | unknown | — |
| 284 | Shell/Sidebar | TAB-07 | Tidy loose tabs | Partial | V. Tidy sends a prompt to the Agent panel (`openView … prompt: tidyPrompt, send: true`). The vision has a review-groupings step, accept-all/edit, tabs… | read (V) | unknown | M (§6) |
| 285 | Shell/Sidebar | TAB-08 | Snooze | Partial | V for Tonight, Tomorrow, Weekend, Next week (`SnoozeChoice.id` is exactly those four, sidebarModel.ts:124). Missing: "Pick" a custom time (no date/tim… | read (V) | unknown | S (§9) |
| 286 | Shell/Sidebar | TAB-11 | Time ribbon: scrub back | Partial | V. A 24-hour ribbon coloured by stack opens from the Now marker. No scrubbing, no "list shows what was open at that hour" and no restore tab/hour (no… | read (V) | unknown | S/M (§6) |
| 287 | Shell/Sidebar | TAB-14 | Tabs lens | Partial | V for the flat recency list. Missing: filter by typing inside the list (no filter/query in the lens or ThreadList; typing goes to the search pill/pale… | read (V) | unknown | S (§9) |
| 288 | Shell/Sidebar | TAB-18 | Rooms | Missing | M. `room` only matches unrelated variables (`dnd.ts` `const room`). No sidebar-as-mini-screen, no per-stack live split diagram, and nothing that rebui… | search (M) | unknown | M (§6) / L (§9, §11) |
| 289 | Shell/Sidebar | TAB-19 | Lanes | Missing | M. | search (M) | unknown | L (§6, §9) |
| 290 | Shell/Sidebar | TAB-20 | Journal | Missing | M. 0 hits for "journal" in ui/shell and ui/kit. | search (M) | unknown | M/L (§6); L (§9) |
| 291 | Shell/Sidebar | TAB-21 | Tape | Missing | M. 0 hits for "tape" (only the `stageStrip` name, which is unrelated). | search (M) | unknown | M/L (§6); L (§9) |
| 292 | Shell/Sidebar | TAB-22 | Agent presence in sidebar | Partial | V. An agent row gets a zap badge (`state.agent`) and an agent-coloured spinner. The vision has a live-line and 2 px progress hairline, stack pulse and… | read (V) | unknown | S (§6) |
| 293 | Shell/Sidebar | TAB-25 | Sites | Partial | Sites.tsx (22 lines) groups by site and shows an empty text; no collapse/fold control found. | read (V) | unknown | — |
| 294 | Shell/Sidebar | TAB-27 | Resize, collapse, rail | Partial | V. Detents, announce, and Shift+← to the rail (Grip.tsx:120-137). Missing: hover-to-reveal when hidden (no hover/reveal/peek in Grip.tsx or sidebarDet… | read (V) | unknown | S (§9) |
| 295 | Shell/Sidebar | TAB-30 | Apps put items in sidebar | Partial | V for the shell side. Publishers today: Terminal (apps/terminal/src/App.tsx:736-744), Team board (apps/teamboard/src/sidebar.ts:46), Agent (apps/agent… | read (V) | unknown | S (§9) |
| 296 | Shell/Sidebar | TAB-31 | Keyboard reorder | Partial | Read. `keyMove`: Alt+↑/↓ on a row moves it past its neighbour in the same list and announces "Moved X above Y" or "X is already first/last" (dnd.ts:16… | read (V) | unknown | — |
| 297 | Shell/Sidebar | TAB-33 | Earlier today and history | Partial | Read. Older rows fold into one "Earlier today" / "Earlier" row that expands (`folded`/`toggleFold`, sidebarModel.ts:239-242; `EarlierRow` Arc.tsx:35).… | read (V) | unknown | — |

## 5. Ranked list: 25 largest missing features

**How the list is ranked:**
1. Size as given by the reports, L first.
2. Then the number of reports that name the item.
3. Then whether other items depend on it.

Size "not sized" means no report gave a size. Evidence carries the source's label; name-only items are marked.

| Rank | Feature | Area | Why it matters (source) | Depends on | Native/server | Size |
|---|---|---|---|---|---|---|
| 1 | Rooms with Kin | Shell / Portal | #1 largest gap in `shell-sidebar.md` §9; §11 (all 462 lines of ROOMS-SPEC.md read): 0 of 26 requirements covered by Rooms code, 7 have shipped building blocks; "02 Rooms with Kin: Missing" in `portal.md` | Sidebar slot model (SPEC §4); pane-targeted `sidebar.activate` (ROOMS-SPEC step 0, not done); Kin needs a contract change in `packages/types` plus Browser/Notes/Agent publishers (`shell-sidebar.md` §11) | unknown | L (`shell-sidebar.md` §9, §11; §6 says M for Rooms alone) |
| 2 | Trust ledger + earned leash / proposals | Agent / Portal | Missing, read negative (`agent-trust.md`); "Trust ledger / earned leash / 64 Leash: Missing" (`portal.md`) | Grant record and run receipt state (`agent-trust.md` proposal); leash picker (kit lacks it, `agent-flows-01-40.md`) | Host largely there for leash scope; ledger unknown | not sized |
| 3 | Blocked / yanked app (LIB-23), now **Partial** on the portal-replica branch | Portal | #1 in `portal-flows-checked.md`. Branch (fda298d1, a07d6c0e, not merged): blocked notice and hidden Install in Library detail; notice, Unblock and block/unblock form in Portal Catalog | Remains: card pill; separate yanked state; "rolled back to" line; blocker and reason (server sends only `blockedAt`, so a server change comes first); tests | yes (server) | L at 03:15; remaining part not sized |
| 4 | Builder IA incl. BLD-20 visual launch dialog, BLD-04 code beside preview | Portal | #2 in `portal-flows-checked.md` | Code block / diff kit parts (`agent-flows-41-79.md` lists them missing) | no | L |
| 5 | Phone shell | Settings | Slice 11 in `settings-looks.md` ("whole subsystems") | Slot model; sync | unknown (whole subsystem) | L |
| 6 | Personal sync | Settings | Slice 11; SYN-12, SYN-14..18 marked NEW (`settings-looks.md` §8) | Server storage | unknown (likely server, not stated) | L |
| 7 | Self-update | Settings | Slice 11; UPD-04/05 NEW (`settings-looks.md` §8) | Release pipeline | unknown | L |
| 8 | Ambient rim + approvals surface (85), with shape by pointing | Shell / Settings | #3 (M) in `shell-sidebar.md` §9; slice 10 (L) in `settings-looks.md` | ApprovalCard (kit-parts, no call site yet); layering pass F3b | unknown | L (`settings-looks.md`) / M (`shell-sidebar.md`) |
| 9 | Lanes / Journal / Tape (TAB-19, 20, 21) + Rewind desk 54, Zoom desk 55 | Shell | #2 in `shell-sidebar.md` §9; behaviour-level search found nothing (search M) | Slot model; Journal before Tape (shared snapshot format, §6) | unknown | L (`shell-sidebar.md` §9; §6: Journal/Tape M/L, Lanes L) |
| 10 | Dry-run replay over the real audit log | Portal | Partial: PolicyImpact uses synthetic orders (`portal.md`) | Audit log query API | unknown (likely server, not stated) | not sized |
| 11 | Import browser profile and passwords (ONB-19, ONB-20) | Start | `start-command.md` §7 build order | Vault | yes | L each |
| 12 | LIB-15 add-on performance warning | Portal | #3 in `portal-flows-checked.md` | Runtime frame counting | yes (native/runtime) | L |
| 13 | Catalog admin and operator page (PTL-36, PTL-44) | Portal | `portal-flows-checked.md`; portal-replica branch adds PTL-36's Unblock (not merged) | Admin summaries | yes (server) | L each |
| 14 | Lasso a region (BRW-22) | Browse | Missing in `browse.md` (pass 3, read); see the Lasso disagreement in §4 | Host rect capture already exists (`cap.rs:37-39`); needs `area` passed through `webview.ts` | mostly web; native only for OCR (`browse.md` §10) | L (§6 slice 10) / M (row and §12) |
| 15 | Look again / reload states (BRW-03; concept 08) | Browse / Agent | `browse.md` pass 3 moved BRW-03 from Partial to **Shipped**, but its §6 slice 7 still lists "Look again snapshots and diff (BRW-03, screen 08)" as L. "Look again (08): missing, read negative" (`agent-trust.md`). **Could not determine** which `browse.md` statement is current; the concept-08 part stays open | — | unknown | L (§6) |
| 16 | Team notes live (NOTES-09) | Apps | Offline merge not found (`apps.md`) | Sync engine | unknown | L |
| 17 | Dusk | Settings | Slice 8 in `settings-looks.md`; "Dusk is an app" ambiguity (§8) | Per-OS work | yes (per-OS native) | L |
| 18 | Library street (34) and Library structure | Portal | "Library street: Missing" (`portal.md`); Library structure #5 (M) in `portal-flows-checked.md` | — | no (Library structure) / unknown (street) | M + not sized |
| 19 | Data receipt (82) / run receipt | Portal / Agent | Missing (`portal.md`); run receipt proposed in `agent-trust.md` | Trust ledger (rank 2) | unknown | not sized |
| 20 | Agent over Slack, Telegram, Discord (AGT-76) | Agent | Missing (`agent-flows-41-79.md`, grep) | Server relay | unknown | not sized |
| 21 | Computer use (AGT-77) | Agent | Missing (`agent-flows-41-79.md`, grep); "partial (grep)" for terminal copilot (`agent-trust.md`) | Desktop-access grant; leash | yes (native, implied by "desktop-access grant"; not stated as such) | not sized |
| 22 | Publish wizard | Portal | #4 (M) in `portal-flows-checked.md` | selfApprove | yes (server selfApprove) | M |
| 23 | Hyper key / shortcut rebinding | Settings | Slice 7 (M, Rust) in `settings-looks.md` | — | yes (Rust) | M |
| 24 | Seams and Gravity (56, 57) | Shell | #4 in `shell-sidebar.md` §9 (screens rest on name greps, §10) | Slot model | unknown | M (`shell-sidebar.md` §9) |
| 25 | Agent trust parts: Failure card (name-only), Permission mark, Because line, Stain/provenance (09, name-only) | Agent | Missing in `agent-trust.md` | Kit-parts branch (aa9025ce) has FailureCard, PermissionMark, BecauseLine: typecheck and tests pass (owner), but no call site, not seen on screen | no for UI; provenance unknown | M (UI parts exist) |

Ranks were not re-sorted after the 2026-12-08 update: ranks 1 and 9 gained an L size and rank 24 an M size from the rewritten `shell-sidebar.md`. Under the ranking rules, rank 24 would move above the unsized items (ranks 10, 19–21).

Not ranked, but carried forward:
- AGT-29 share to team memory (Missing).
- Guests at the door (67) and Recipes by doing (66), both read negative (`agent-trust.md`).
- Apps that grow, Org floor plan, Passing paper (92), Night crew (93), all Missing (`portal.md`).
- Commons (96), with no status (`portal.md`).
- Materials (M) and photo → theme (M) (`settings-looks.md`).
- PTL-15, PTL-03, BLD-21, PTL-43 (M, `portal-flows-checked.md`).

## 6. Coverage honesty

Table counts were re-tallied from each report's status table (03:08). Browse and Shell/Sidebar were re-tallied again after their rewrites (2026-12-08 update); both tables now match their reports' own counts. Where a report's summary text disagrees with its own table, both are shown.

| Area | Source (newer first) | Flows | Shipped | Partial | Missing | Other | Evidence | Never compared / could not determine |
|---|---|---|---|---|---|---|---|---|
| Start/Command | `start-command.md` | 93 | 47 | 41 | 5 | — | 86 read, 7 read (shallow), 0 name-only | Runtime behaviour; screen 01 name-only; screens 28/29 copy only; VOI-12; VOI-14; VOI-16 idle time; SRC-10 concealed types; ACC-24 directory; ONB-14, ACC-03/04/06/08/10/11/14/22 not re-read; NTF-07 on Windows/Linux not exercised |
| Agent | `agent-flows-01-40.md` + `agent-flows-41-79.md` | 79 | 30 (6+24) | 36 (23+13) | 3 | 10 not checked (AGT-31–40) | 01-40: per row (CSS, colour, size, spacing, radius not measured); 41-79: 13 rows shallow | 01-40 **contradicts itself**: its count says 27 Partial, its list and table have 23. Older `agent-trust.md`: 67 Shipped\* (all name-only, **not verified**), 11 Partial, 1 Missing. Token list not compared. |
| Settings/Looks | `settings-looks.md` | 104 | 34 | 55 | 15 | — | 17 name-only (none counted as Shipped) | Screens 12, 43, 44, 45, 59, 62, 87 skimmed; ambiguities 1–12 (§8) |
| Portal | `portal-flows-checked.md` | 92 checked (+7 unchecked of 99) | 31 | 57 | 4 | 7 unchecked | 77 read, 14 shallow, 1 read (no mock), 0 name-only | BLD-11 hot reload; PTL-47; PTL-17 compute; PTL-15 server need; motion, dark mode, keyboard, runtime; live mocks; the 7 unchecked ids (older `portal.md` gives LIB-12, LIB-18, PTL-39 Shipped; PTL-18/23/37 Partial; LIB-25 Undetermined) |
| Apps | `apps.md` | 91 | 81 (upper bound) | 10 | 0 | — | All grep-located (file:line), shallow | TEAM-12 wording; DASH-06; DASH-08; NOTES-11 formats; CHECK-04/05/06 and TEAM-16 need a manual run |
| Browse | `browse.md` (pass 3) | 107 (97 table rows; Remote's 11 flows share one row) | 65 | 32 | 10 | — | 107 read, 0 read-by-line-ref, 0 name-only (§12). Table: 95 rows tagged `[evidence: read]`; ENG-04 and ENG-11 say `read` in an extra cell. §2, §12 and the table agree. Was 76/18/13 (summary) and 58/29/10 (table) at 03:08 | Nothing run; renderers not read in full; CSS tokens diffed only for band, address field, tab list and reader (§11); screens 05, 10, 11, 42, 62, 74, 76 inferred; Touch ID gate on vault fill; Remote "row clears on desktop"; workspace folder pick (APP-FILES-07). §10 says the native split for Missing flows is inference. §6 still lists BRW-03 as an L slice though the table now says Shipped |
| Shell/Sidebar | `shell-sidebar.md` (third pass) | 67 | 38 | 25 | 4 (TAB-18 to 21) | ROOMS-SPEC.md: 0 of 26 requirements covered by Rooms code; 7 have shipped building blocks (§11) | 63 read (V), 4 search (M), 0 F-only, 0 unread. §2 and the table agree. Was 43/20/4 at 03:08 | Screens 52/62 beyond strings; screens 54–58, 84, 85 on name greps; dark tokens; motion timing; manual group order (TAB-13); ROOMS-SPEC open questions. The file's "Read this first" note still says ROOMS-SPEC was not read, which §11 supersedes |

**Share of vision flows fully shipped.** These are the areas covered by these reports. Whether other vision areas exist was **not determined**.

| Variant | Shipped | Total | Share |
|---|---|---|---|
| A. Newest tables | 47 + 30 + 34 + 31 + 81 + 65 + 38 = **326** | 93 + 79 + 104 + 92 + 91 + 107 + 67 = **633** | 326 / 633 = 51.5% |
| B. Report summaries (Portal 34/99 with the 3 Shipped from `portal.md`; Browse 65/107; Shell/Sidebar 38/67) | 47 + 30 + 34 + 34 + 81 + 65 + 38 = **329** | 93 + 79 + 104 + 99 + 91 + 107 + 67 = **640** | 329 / 640 = 51.4% |
| C. Read-backed only (Apps Shipped treated as unverified, counted 0; Browse now counts because all 107 rows are read) | 47 + 30 + 34 + 31 + 65 + 38 = **245** | **633** | 245 / 633 = 38.7% |
| C′. The six read-backed areas alone (code actually read) | **245** | 93 + 79 + 104 + 92 + 107 + 67 = **542** | 245 / 542 = 45.2% |

At 03:15 these were A 324/623 = 52.0%, B 345/640 = 53.9%, C 185/623 = 29.7%, C′ 185/435 = 42.5%. A's total changed from 623 to 633 because Browse is now counted by flow (107), not by table row (97). C and C′ rose mainly because Browse moved from unverified to read.

**Owner's estimate: under 50%.**
- Variants A and B put the share just over half (51.5%, 51.4%). Both lean on Apps (81/91, grep-located, an upper bound). Without Apps, A is 245/542 = 45.2%.
- Where Shipped was actually read, the share is 45.2% (C′). Every area except Apps is under 65% (highest: Browse 65/107 = 60.7%, Shell/Sidebar 38/67 = 56.7%).
- Area by area, the reports disagree on whether "under half" holds:
  - `settings-looks.md` supports it (34/104).
  - `apps.md` says it is not supported for apps.
- None of the reports ran the app. "Shipped" everywhere means present in code, not observed working.

## 7. Suggested sequence for the next two weeks

| Days | Lane A: foundation | Lane B: theme | Lane C: kit | Lane D: features | Blocked by |
|---|---|---|---|---|---|
| 1–2 | F4 lint overshoots on main; merge foundation (rebase on main, rerun codemod and `--update`) | T1 drag + T2 traffic lights: fixed in code (e6c17c3c, 6206ffff), check in the real app; T3 browser suites now pass | Kit-parts checks pass; remaining: add to gallery, look on screen, dedupe error icon and EmptyState tables, `kit-parts.md` | Verify and merge portal-replica (LIB-23 UI, 19 visual, 10 wording) | F4: none. Foundation merge: owner review. |
| 3–4 | F5 make screenshots deterministic (1–33 px run-to-run noise today) and extend `tools/shots` to real shell screens | Merge theme-frames-rebased after foundation; T5 review | Merge kit-parts; F7 tests for adopted components | Start-command S items from §7 build order (NTF-05/04/10/01/03/09, VOI-16/13/11, SRC-15/17/18) | T5: owner (CSP, lazy chunk) |
| 5–6 | F2 off-scale families | T4 main's surfaces in frames | F6 Toolbar (about 140) and ListRow (72) adoption | Settings slices 1–3 (glass/motion tokens S, error card S, decouple Looks S) | F2: **Q5** (half-steps) + replica target. Slice 1: **Q1** durations, glass decision. |
| 7–8 | F3b layering audit | T6 frames on tokens | F6 EmptyState (74), LinkButton (49), Chip (47), Banner (31) | Agent: ApprovalCard into four-cell approval; BecauseLine/PermissionMark | F3b: **Q7**. Agent parts: kit-parts merged. |
| 9–10 | F3 colours, phase 1 (roles in kit + shell) | T7 Tint/Matte packs + full role set | F6 dialogs (30): Escape, labels, focus trap | Portal M items: publish wizard; Library structure | F3: replica target (shipped colours stay?) **Q3**, accent **Q4**. T7: **Q12**. Publish: server selfApprove. |
| 11–14 | F5 gate on (non-blocking → blocking); F3a shadows; F1 TSX inline styles (count first) | T8 replica pass on first 3 mocks | Remaining variants (listbox, SearchField, segmented) | Pick from §5 ranks 1–2 (Rooms with Kin, trust ledger), design spike only. Rooms starts with ROOMS-SPEC step 0, pane-targeted `sidebar.activate` (`shell-sidebar.md` §11) | Rooms: all 26 ROOMS-SPEC requirements now read and mapped (0 covered); Kin needs a `packages/types` contract change; owner scope. T8: F5 gate, Q1, Q3. |

**What can run in parallel:**
- Lanes A–D run at the same time, with two exceptions:
  - Lane B's merge waits for the foundation merge (§1 order).
  - Lane C's merge waits for foundation tokens.
- Lane D is independent except where it uses kit-parts components.

**Decisions that block items** (SPEC §8):
- Q3 replica target: blocks F2, F3, T8.
- Q5 body size and half-steps: blocks F2.
- Q1 motion durations: blocks settings slice 1 and T8.
- Q7 z-index: blocks the F3b follow-up.
- Q4 accent: blocks F3.
- Q12 Tint/Matte packs: blocks T7.
- Q15 canonical baseline: affects how F-phase progress is reported.

## Reports not fully read

- `guardrails-survey.md` (404 lines): only lines 1–60 and the section headings were read. §2.2, §3 and §4–§7 were not read, so the capture-matrix and determinism details behind F5 are unverified.
- `browse.md` and `shell-sidebar.md`: re-read after their rewrites (mtimes at the top). Only the status tables, the counting sections, the build-order, largest-gap and native sections and §11 of `shell-sidebar.md` were read again; other prose sections were not re-read.
- `theme-frames-rebase.md` (on the theme-frames-rebased branch, mtime 03:09:06): "Remaining work" and the window-drag section were read for this update.
- SPEC.md's own unread list (SPEC §8 area) carries over unchanged:
  - PRODUCT.md
  - CRITIQUE §2–5 and §7–8
  - canvas concepts
  - language.html part specs
  - GAPS.md A/C/D/E
  - TOKEN-MAP lines 40–136
  - THEME-FORMAT lines 1–143 and 200–245
  - the aacc604a diff
  - theme-format-today §7
