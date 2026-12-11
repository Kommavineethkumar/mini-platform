# Canvas expansion: one board engine for whiteboards, diagrams and design

Date: 11 Dec 2026
Status: design, nothing built. Baseline: branch `feat/canvas-expansion`, merge commit `26baab280` (`feat/canvas-whimsical`
plus `t3/liveboard-finish`), worktree `.t3/worktrees/mini-platform/canvas-expansion`.

Part A is the programme (seven projects). Part B is the full design of project 1, Foundation. Part C is a short outline
of projects 2 to 7, which are not designed here. The Appendix lists what I checked, what I took from reports, and what I
could not verify.

How claims are marked. A path and line (`apps/canvas/src/model.ts:153`) means I read that line in this worktree.
"(inferred)" means I reasoned from code I read but did not run it. "(from report, not re-read)" means a code map or the
review said it and I did not open the code again. "Not verified" means I could not check it. Competitor facts come from
memory (the gap analysis says so) and are direction, not specification. Nothing was built, run or measured for this
document: no builds, installs or tests were run. Numbers are from the repository or marked as my estimate.

Revision note. After a builder check and a code fact check this document was corrected: file, hook and effect counts (B1),
the transport with its poll fallback (A6), what `Scene`, the three text measures and the DOM use really are (B1, B5), the
perf script's usage (B6), and the phase table, whose tolerance and text-measure phases were re-cut so that each touches at
most five files, depends only on earlier phases and breaks no test (B7). The builder's open questions are sorted into
A4 calls 12 to 20 and the open questions in B8.

Paths are relative to the worktree root unless they start with `apps/canvas/src/`, which I shorten to `src/`.

# Part A. The programme

## A1. Intent

Canvas today is a shared board app: shapes, connectors, frames, stickies, a Mermaid and mind-map path, history,
review rounds, and an agent that can fill frames it owns. The owner wants it to grow into a product in the class of
Figma, Miro, tldraw, Excalidraw, FigJam, Whimsical and Cloudairy: whiteboard, diagram and design on one board, with
people and agents editing the same board, and with Canvas available as a capability that other creative apps embed.

The risk is not any one feature. It is that every feature added to the present code lands in `App.tsx`, in five
separate kind tables and in a document model that refuses what it does not know. This programme starts by making that
safe (Foundation), then removes the platform ceilings (2,000 entries, 4 MiB a room), then adds speed (Rust engine), then
features.

## A2. Honest scope

### What already exists on this baseline

"Complete" means it is built and has tests in `apps/canvas/test`; I did not run them. "Labs" means behind a setting that
defaults to off (`apps/canvas/manifest.json:102-137`, all five default false).

| Capability | Where | State |
| --- | --- | --- |
| Nine box kinds (rect, ellipse, text, frame, diamond, pill, hexagon, cylinder, sticky) | `src/model.ts:10` | complete |
| Connectors: elbow or straight, arrow or no head per end, dashed or thick, attached to a side or a point, no stored box | `src/model.ts:76-86`, `src/connector.ts` | complete; two routes and one arrowhead only |
| Frames with clip, parent/child tree, fractional order | `src/model.ts`, `src/clip.ts`, `src/fractional.ts` | complete |
| Hit-testing and layout index | `src/spatial.ts` (`Layout`, `GridIndex`, `CELL = 256`) | complete, pure |
| Undo and redo (200 steps), whole-value writes with `base` | `src/model.ts:204-220`, `src/collab.ts` | complete |
| Collaboration: one room entry per shape, presence, personal boards in `mini.kv` | `src/collab.ts`, `sdk/js/src/collab.ts` | complete up to the room cap |
| Pan, zoom, fit, snapping, align, tidy | `src/fit.ts`, `src/snap.ts`, `src/align.ts`, `src/Tidy.tsx` | complete |
| Mind map (fold, direction), outline, slides, present mode | `src/mindmap.tsx`, `src/mindOps.ts`, `src/outline.ts`, `src/slides.ts`, `src/PresentMode.tsx` | complete (not exercised here) |
| Mermaid: flowchart (`graph`/`flowchart`) and `mindmap` only, read and write; graph layout | `src/graph/mermaid.ts:21-26`, `src/graph/layout.ts` | complete for those two types; no sequence, class, state or ER |
| Export to SVG and PNG; board picture for the sidebar widget | `src/exportSvg.ts`, `src/exportImage.ts`, `src/boardPicture.ts`, `src/worker.ts` | complete |
| Board history with playback, thinned to stay under the caps | `src/history.ts`, `src/HistoryMode.tsx` | complete |
| Review round (propose, a person presses "Place") | `src/nextVersion.ts` | Labs (`labsReviewRound`) |
| Feedback, workshop, chat panels | `src/FeedbackPanel.tsx`, `src/WorkshopPanel.tsx`, `src/ChatPanel.tsx` | complete (from report, not re-read) |
| Tag bots, annotate, doorway, AI diagram | `src/boardBots.ts`, `src/annotate.ts`, `src/diagramAsk.ts` | Labs (`labsTagBots`, `labsAnnotate`, `labsDoorway`, `labsDiagram`) |
| Pins as places, one surface with Notes, living seams, copy board, link board | `src/place.ts`, `src/surface.ts`, `src/seams.ts`, `src/duplicate.ts`, `src/linkBoard.ts` | complete (from report, not re-read) |
| Agent edits on a live board | `src/liveboard.ts`, `apps/agent/src/core/liveboard/` | Labs on the agent side (`labsLiveBoard`, `apps/agent/manifest.json:3672`, default false); the agent writes only into frames it owns |

### What is missing, sized

Sizes are my estimate in effort, from small to very large, not measured.

| Missing | Size | Where it goes |
| --- | --- | --- |
| Room above 2,000 entries / 4 MiB; side rooms share the cap | very large (portal, SDK, app) | project 2 |
| Rust Wasm engine for large boards | very large | project 3 |
| Freehand, images and files, rich text, groups (frames are containers, not groups), locks | large | project 4 |
| More connector routes (curved) and arrowheads, templates, minimap, more Mermaid types | large | project 4 |
| Agent edits outside owned frames, propose-when-touching-teammates | large | project 5 |
| Embeddable canvas package for Creative (`apps/creative`) | large | project 6 |
| Vectors, components, auto-layout, constraints, variables, dev handoff | very large | project 7 |
| Tolerance for kinds this build does not know | medium | project 1 |

I found no image, freehand, lock or minimap kind in the model (`src/model.ts:10`). Which of these competitors treat as
table stakes comes from the gap analysis (`canvas-understand/gap-analysis.md`, from report, not re-read).

## A3. Decisions

Recorded as decided by the owner. Not reopened here.

1. Scope is everything above: whiteboard, diagram and design, with people and agents on one board.
2. Scale as far as possible. The 2,000-entry / 4 MiB room cap must go.
3. The platform (kit, SDK, host, portal) may change.
4. Agents edit the board directly. When a change touches or relates to other team members' work, the agent makes a
   proposal instead.
5. In-house Rust engine. No tldraw and no Excalidraw.
6. Engine placement is option C (A9): Rust on both sides, the portal for scale and a Rust WebAssembly engine in the app
   for speed. In-app Rust for large-board rendering is endorsed.
7. Canvas is a capability other creative apps embed: brainstorming and app building in creative sessions.
8. Images and files on boards are supported.
9. The 25 MiB binary budget stays unless shown necessary.
10. Version skew is accepted: an older build may show placeholders (or, before this work ships, nothing) for new kinds
    for one release.
11. The baseline is branch `feat/canvas-expansion` in this worktree.
12. Other agents may be working on Canvas elsewhere. Evidence: the main checkout's `git status` at the start of this
    session listed uncommitted edits to `apps/canvas/src/ChatPanel.tsx`, `FeedbackPanel.tsx`, `WorkshopPanel.tsx`,
    `apps/canvas/test/boardBots.ui.test.tsx`, `chat-panel.ui.test.tsx`, `collab.ui.test.tsx` and `workshop.ui.test.tsx`.
    I did not touch that checkout.

## A4. My calls

The owner delegated these ("whichever is best"), or they follow from the evidence. Each has a reason so it can be
overruled.

1. **New lane `canvas-app`** owns `apps/canvas/` and later the shared canvas package. `docs/AGENTS.md:7-20` has no
   Canvas row (and still says the repo is `/home/claude/mini`), so adding the row is a change request to the integrator
   through `docs/CHANGE_REQUESTS.md`. Reason: one owner for a package that other apps will depend on.
2. **Wasm minimum webviews:** macOS 13.3+ (Safari 16.4 WebKit), evergreen WebView2 on Windows, WebKitGTK 2.40+ on Linux.
   From memory, not verified. Project 3 confirms with a feature probe and keeps the TypeScript engine as the fallback.
3. **Performance gate for refactor phases:** five runs per board size, median frame time no more than 10% worse than the
   Phase 0 baseline median. Reason: `tools/e2e/canvas-perf.mjs` already repeats five times by default; one run is noise.
4. **Bots, agents and Labs switches behave exactly as today throughout Foundation.** No Labs default changes.
5. **Connectors stay as built:** ordinary entries with no stored box, geometry derived from the attached shapes. The
   versioned model describes that honestly (B4) instead of pretending every element has a box.
6. **Extension rule:** existing kinds only gain additive optional top-level fields. Foundation adds tolerance: an
   unknown kind, or an element newer than this build, is kept and shown as a labelled placeholder instead of being
   dropped on load and refused on write.
7. **Live-board is the base of agent participation.** `src/liveboard.ts`, `apps/agent/src/core/liveboard/` and the
   `canvas.liveboard.read.v1` / `apply.v1` actions are the foundation of project 5. The owner's rule extends it.
8. **Graph layout, Mermaid parsing and mind-map logic stay TypeScript for now.** Project 3 decides with measurements
   whether any moves to Rust.
9. **A built Canvas package and a release binary are Phase 0 prerequisites** (`pnpm build:apps` and the host build).
   This worktree has no `packages/*.minipkg` (`packages/` holds only `catalog.json`) and no `target/`.
10. **Size numbers come from a clean build of this branch.** On the main checkout the size check failed (30,055,776
    bytes against the 26,214,400 budget) for a binary built from a dirty tree. Phase 0 measures a clean build of this
    branch and reports it first. Foundation must not make it worse.
11. **Modes own their keys.** One key map for the board view only (B3), not for Present, History, mind map and so on.

12. **The perf gate procedure, and what counts as noise.** The procedure is B6 item 3: `canvas-perf.mjs` once per size,
    `--repeats 5`, medians compared with the Phase 0 medians for the same size, more than 10% worse on any compared figure
    fails. Rerun rule: a phase that fails on a figure gets one more complete run at that size; if the second run is also
    more than 10% worse the phase fails and is fixed or reverted, if it is within 10% the phase passes and both runs are
    recorded. A failing Canvas-suite test is never treated as noise: the suite is always run alone (B6 item 2), the
    failing file is rerun alone once, and a file that passes alone in Phase 0 and fails alone later blocks. The two
    `liveboard.join.owner.test.tsx` failures count as noise only if Phase 0 shows they pass when the suite is run alone.
    `canvas-big-move` (a scenario in `collab.e2e.mjs`, about 1 run in 14 alone) blocks only if it fails in each of three
    alone runs; Phase 0 measures its failure rate on this baseline first. Reason: one run is noise, and one retry keeps a
    real regression from passing without making the gate depend on luck.
13. **Approval gates are real stops, not a checklist.** At the end of every phase the builder reports the guard results the
    row names (before and after) and waits for the owner's approval, relayed by the lead; it does not self-certify and does
    not start the next phase. The owner's standing rule is to approve after each phase; the four gates that carry a real
    decision are 0, 7b, 9b and 19 (B7). Provisional until the owner answers B8 open question 3.
14. **The 4,000-character `MAX_TEXT` stays in `model.ts`** (`model.ts:108`, used at `:144` and `:159`). The kind registry
    carries name, fill, size, tool entry, painter and writer and not this limit; opaque kinds get no text check. Reason: it
    is a validation rule, not a per-kind property today, and moving it would touch validation for no gain.
15. **The optional SDK refused-entry report (phase S) is not part of Foundation.** Tolerance needs no SDK change (B4), so
    Foundation stays inside `apps/canvas` and no cross-lane approval sits on its critical path. Phase S waits for project 2
    unless the owner says otherwise (B8 open question 1).
16. **An unknown kind is a typed `OpaqueShape`, and the consumers change before `validShape` does** (B4, phases 6a to 7b).
    Reason: a cast would hide the consumers that index kind tables (`graphBoard.ts:44` throws on an unknown kind) and a
    refactor that lets unknown kinds in first would crash them.
17. **The engine boundary keeps `Layout` as a handle and keeps today's call names** (B5). Reason: a plain-data `Scene` would
    rebuild the grid index on every call and break the perf rule, and renames would touch many call sites for no gain.
18. **`TextMeasure` is the one measurement interface at the boundary** (B5, phase 8). The one-argument `Measure` and the
    `wrapLines` closure stay as local conveniences. Reason: the three measures have three shapes, and no number may change
    in Foundation.
19. **If 5,000 shapes do not load in personal scope,** Phase 0 uses the largest of 4,000, 3,000 and 2,000 that does and
    says so in the baseline note (B6 item 3). Reason: the script's own note says it loads, so this is a fallback only.
20. **No staged rollout.** Phases 1 to 7b ship as one release; an older build then drops a newer board's unknown kinds
    locally (today's behaviour) and may orphan children of a frame it deletes. The owner accepted this (A3 decision 10);
    new kinds are not written until one release later (B4).


## A5. Goals, non-goals, anti-goals

Goals of the programme:

- A board that stays fast and complete far past today's cap, with people and agents on it together.
- New element kinds added by registering them, not by editing five tables.
- Old boards open in new builds; new boards open (with placeholders) in builds that know less.
- Canvas usable as a package by other apps.

Non-goals (this programme, not forever): a plugin store; a public file format; real-time video; leaving the Preact
shell for another UI framework.

Anti-goals (we will not do these, even if tempting):

- Rewriting the shell, panels, Mermaid, graph layout or history playback in Rust as a side effect of the engine work.
- A flag day. No release may require every build to update together.
- Silent data loss: an element a build cannot show must be kept, not dropped and not rewritten.
- Changing a Labs default, or any bot or agent behaviour, as a side effect of a refactor.
- Trading away the connector rule (D77, below) for a tidier model.

## A6. Constraints

| Constraint | Value | Source |
| --- | --- | --- |
| Binary budget | 25 MiB = 26,214,400 bytes | `tools/binary-budget.mjs` header |
| Package budget | one package at most 2 MiB; all packages at most 8 MiB | same |
| Entries per room | 2,000 (the app allows 1,999: `ROOM_MAX = roomEntries - 1`; the `coords` marker takes one) | `sdk/types/collab.ts:143-149`, `src/collab.ts` (`ROOM_MAX`, `capacity()`, `fullMessage`) |
| Bytes per room | 4 MiB | `sdk/types/collab.ts:143-149` |
| Bytes per entry | 32 KiB normal, 64 KiB at most | same; history uses `HISTORY_ENTRY_MAX = 64 * 1024` (`src/history.ts:52`) |
| Ops per request | 50 | same |
| Presence | at most 4 KiB; heartbeat 20 s; sends at least 100 ms apart | same; `sdk/js/src/collab.ts:1491`, `:2029` |
| Tombstones kept | 30 days | same |
| Peer silence | 45 s | same |
| Drag durable writes | every 250 ms (`WRITE_EVERY_MS`) | `src/tools.ts:73` |
| Undo depth | 200 (`HISTORY_MAX`) | `src/model.ts:220` |
| Side rooms share the same caps | `canvas-history`, `canvas-versions`, `canvas-feedback`, `canvas-workshop`, `canvas-liveboard` | `src/history.ts:19`, `nextVersion.ts:23`, `feedback.ts:8`, `workshop.ts:16`, `liveboard.ts:27` |
| Transport | HTTP POST writes (line 28); the host subscribes to the portal over SSE **with a poll fallback** (line 14, `crates/mini-host/src/portal.rs`) and re-emits on `/api/v1/events` | `docs/design/collaboration-framework.md:14,28` |
| Portal merge | 3-way recursive object merge per entry, strings merged as text | `crates/mini-portal/src/service/collab_merge.rs:32-46` |
| CSP | `default-src 'self' 'unsafe-inline' data: blob: ...`, no `script-src`, no `wasm-unsafe-eval`, ends `sandbox allow-scripts ...` | `crates/mini-host/src/assets.rs` (about 214-238) |
| UI framework | Preact 10.29.8, vite 7.3.7, vitest 3.2.7, TypeScript 5.9.3 | `apps/canvas/package.json` |
| Dependency and style rules | `docs/dev/CONVENTIONS.md` | (from report, not re-read) |
| Lanes | `docs/AGENTS.md:7-20`; cross-lane changes go through `docs/CHANGE_REQUESTS.md` | read |
| Phase size | at most five files per phase, test files counted; Step 0 dead-code cleanup, committed separately, before restructuring a file over 300 lines | owner's standing rules |
| Gate | `tools/gate.sh [--fast] [--e2e --binary <path>]`: check-case, typecheck, lint ratchet (Biome and Clippy), lint-style, JS tests, cargo test, cargo-deny; per step `GATE_STEP_TIMEOUT` 1200 s | `tools/gate.sh` header |

Wasm and the CSP. The host builds the CSP in `assets.rs`; I found no `wasm-unsafe-eval`, so loading a Wasm module will
probably need a host CSP change (inferred, not tested). That is a host-core lane change and goes through a change
request. `assets.rs:85` already lists `application/wasm` as compressible. (The review cited `api.rs:1144`; that line is
the CSP of an SVG icon response, not the app CSP.)

Known flaky or broken tests the gate has to live with (from `tools/e2e/gate-list.txt`):

- `canvas.e2e.mjs` (line 189) and `canvas-features.e2e.mjs` (line 207) are real gate entries.
- `collab.e2e.mjs` appears only in comments (103-136): its baseline says it fails in every run. It is not a gate entry.
- `canvas-big-move` (a scenario inside `collab.e2e.mjs`) is intermittent (about 1 in 14 alone; failed 1 of 2 full runs on 2026-12-10).
- `canvas-perf.mjs` (line 177) is a benchmark, not pass or fail. `canvas-diagram-live.e2e.mjs` exists in `tools/e2e` but
  is not in the list. Lines 168-176 explain that `--app` variants cannot be gated in this list format.
- Merge verification on this baseline (reported to me, not re-run): type-check passes for the agent app, the shell and
  Canvas. Tests: agent 4,411 passed; shell 8,971 passed with one timeout failure in `handshake.ui.test.ts`; Canvas 1,332
  passed with two failures in `liveboard.join.owner.test.tsx`. The failing files passed when re-run alone, and the
  suites had run in parallel. Phase 0 re-runs the Canvas suite alone to settle whether they are real.
- Skips in Canvas tests (from report, not re-read): `collab.ui.test.tsx` (`MINI_P81_PACKAGED_PORTAL`, `MINI_P95_PORTAL`),
  `workshop.ui.test.tsx` (`packagedWorkshop`).

## A7. The projects, in order

| # | Project | Needs | Done when |
| --- | --- | --- | --- |
| 1 | Foundation: kind registry, tolerant versioned model, engine boundary, `App.tsx` split | nothing | all Foundation phases accepted; no behaviour change except unknown kinds are kept and shown as placeholders; perf within 10%; sizes no worse |
| 2 | Scale beyond the cap (platform) | 1 (tolerance, so a new storage layout can ship alongside old builds) | a board of the agreed target size (set in project 2 from the Phase 0 numbers) opens, edits and syncs; the 2,000 / 4 MiB cap is gone for Canvas rooms; side rooms no longer compete with the board |
| 3 | Rust Wasm engine in the app | 1 (boundary and contract suite) | a measured win on the large sizes; fallback to the TypeScript engine on webviews that fail the feature probe; package and binary budgets held or changed by the owner |
| 4 | Whiteboard and diagram completion: freehand, images and files, rich text, groups, locks, templates, curved connectors and more arrowheads, more Mermaid types, minimap | 1; 3 for large boards | each item ships as a registered kind or tool and shows as a placeholder in an older build |
| 5 | Agent participation: edit directly, propose when touching teammates' work | 1; 4 for the new kinds | an agent edits anywhere on the board; a change that touches or relates to another member's work arrives as a proposal a person accepts |
| 6 | Shared canvas package for creative apps | 1; 3 helps | `apps/creative` hosts a canvas for brainstorming and app building from the package, with no copy of Canvas code |
| 7 | Design mode: vectors, components, auto-layout, constraints, variables, dev handoff | 3 and 4 | a design file can be built, reused through components, and handed off |

Projects 2 and 3 can run in parallel after Foundation. Project 4 can start after Foundation on the TypeScript engine, and
its new kinds are drawn by the Wasm engine when project 3 lands. Project 5 needs the new kinds only for the features that
use them.

## A8. Cross-cutting decisions

- **One extension rule.** Existing kinds gain additive optional top-level fields only. A build must not give an
  existing key a new meaning; a new value for a known key is refused by older builds, so add a new key instead. This is
  DECISIONS D77 (`docs/DECISIONS.md:33`) for connectors; it becomes the rule for every kind.
- **Tolerance before features.** No project ships a new kind before the tolerant reader (Foundation phases 6a to 7b) has
  been released for one release.
- **Plain-data boundary to the engine.** The document, the layout handle, the viewport, the palette and a text measure in; draw calls or SVG out; no DOM, no Preact, no `getComputedStyle` inside (B5).
- **One kind registry.** A kind is data plus a painter plus a writer, registered once (B3).
- **Platform changes go through lanes.** SDK (`sdk/js/`, sdk-apps), `sdk/types/` and root configs (integrator), host
  (`crates/mini-host/`, host-core), portal (`crates/mini-portal/`, portal-server).
- **Measure before moving code to Rust.** Graph layout, Mermaid and mind-map stay TypeScript until a measurement says
  otherwise (A4 call 8).
- **Every project names its old-build behaviour** before it merges.

## A9. Approaches considered for engine placement

The owner chose C. Shortened.

- **A. TypeScript only, in the app.** Cheapest; no new toolchain. Large boards stay bound by JS and by the 2,000-entry
  room. Rejected by the owner's "scale as far as possible".
- **B. Rust in the portal only.** The portal can hold large boards and serve visible regions, which removes the cap.
  The app still draws in JS, so frame time on large boards does not improve.
- **C. Rust on both sides.** The portal for scale (storage, merge, region queries) and a Rust WebAssembly engine in the
  app for drawing and hit-testing speed. Highest cost and the most to prove. Chosen.

What C commits us to: a Wasm build step, a CSP change (inferred), a feature probe and a TypeScript fallback, and a
plain-data boundary good enough that the same scene feeds both engines (project 1, B5).

# Part B. Project 1: Foundation

## B1. Starting point

Everything below is on this baseline.

- `apps/canvas/src` has 86 files (61 `.ts`, 20 `.tsx`, 5 `.css`; five of the 86 are in `graph/`, the only subfolder); `apps/canvas/test` has 88 files (84 `*.test.ts[x]`, including four under `test/graph/`;
  three helpers `olderBuild.ts`, `teamNet.ts`, `liveboardJoin.tsx`; and `graph/gen.ts`), 25,071 test lines.
- **`src/App.tsx` is 1,458 lines.** `export function App()` starts at line 133 and the next top-level function
  (`depth`) is at 1454, so one function of about 1,320 lines with 30 `useState`, 44 `useRef` and 21 `useEffect` calls (counted by grep inside lines 133-1453; the whole file has 22 `useEffect`).
  Imports are lines 3-52; module-level helpers (`kvApi`, `handleAction`, `TOOLS`, `useLazyPanel`) are lines 54-131.
- **`src/model.ts` is 462 lines.** `BoxKind` (line 10) has nine values; `ShapeKind = BoxKind | "connector"` (12);
  `SHAPE_KINDS` (13). `BoxShape` (21-48) has kind, parent `{id, pos}`, x, y, w, h, rot, fill, stroke, optional text,
  `mind` (`{dir?, folded?}`), `skip`, `clip`. `Connector` (76-86) has kind, parent, `from`, `to`, `route`
  (elbow or straight), `fromHead`/`toHead` (none or arrow), stroke, optional `line`, optional text, and **no box**.
  `End` is `{shape, side | "auto"}` or `{x, y}`.
- **The model refuses what it does not know.** `validShape` (149-164) returns "unknown shape kind" at line 153 when the kind
  is not in `SHAPE_KINDS`.
- **The SDK then drops it locally.** `validate` is a callback the app gives the room
  (`CollabRoomOptions.validate`, `sdk/js/src/collab.ts:29`). A remote op that fails it is dropped (`:1568`); a snapshot
  entry that fails it is deleted from `next.entries` (`:1587`), the same for an ops load (`:1589`); a local write that
  fails it throws `collab_invalid` (`checkValue`, `:1792`). The SDK is kind-agnostic. The portal checks no kinds either
  (no `kind` check in `crates/mini-portal/src/service/collab.rs`).
- **Connectors accept unknown keys.** `validConnector` (134-146) has no whitelist and refuses only box fields
  (`BOX_ONLY`, 127) and bad values of known keys. This is D77 working as written.
- **Kind knowledge lives in five places.** `model.ts` (`BOX_KINDS`, `KIND_NAME` 94, `DEFAULT_FILL` 447);
  `src/tools.ts:76` (`DEFAULT_SIZE`); the kind switch in `src/render.ts:86-108` (with `default: g.rect(...)`);
  `SHAPE_WRITERS: Record<BoxKind, ShapeWriter>` in `src/exportSvg.ts:190`; and `TOOLS` in `src/App.tsx:89-95`.
- **Code that indexes kind tables and would break on an unknown kind** (found by grep; the compiler's list in phase 6b
  governs): `graphBoard.ts:44` does `DEFAULT_FILL[s.kind].fill` and **throws a TypeError** for an unknown kind (reached
  from `colorOfBox`, called at `graphBoard.ts:388`); `annotate.ts:41,62,64,70` (`KIND_NAME`, `NOUN`), `boardBots.ts:212`
  and `review.ts:23` (`KIND_LABEL`) get `undefined`; `ReviewPanel.tsx:105` does `KIND_LABEL[one.kind]`. `isBox` is
  `(s): s is BoxShape` (`model.ts:89`) and is true for anything but a connector, so an unknown kind would pass it with
  a type it does not have.
- **Registries that already exist and are reused:** the command registry (`src/commands.ts:7` `CommandContext`, `:18`
  `Command`, `:31` `Registry`, `:42` `createRegistry`, `:59` `commands`), fed by `src/boardCommands.ts` through
  `registerAll` (`src/navigation.tsx:214,219`); and `SHAPE_WRITERS`. `writerOf` (`exportSvg.ts:195`) uses
  `Object.hasOwn`, so SVG export already skips unknown kinds without throwing (header comment 11-12).
- **Three text measures, in three shapes.** (1) The canvas `measureText` inside `src/render.ts` (lines 67, 150, 223;
  `TEXT_SIZE = 16` at `render.ts:55`), handed to `wrapLines` as a one-argument closure `(text) => number`. (2) `TextMeasure`
  = `{ width(text, px), ascent, descent }` (`src/textLayout.ts:35`), implemented by `canvasTextMeasure`
  (`src/exportImage.ts:24-45`, a DOM canvas, fallback `t.length * px * 0.55`) and used by SVG export. (3) `Measure =
  (text) => number` and `approxMeasure` in `src/graph/measure.ts:12,17`, which copies `TEXT_SIZE` and `LINE` instead of
  importing them and has its own `wrapText` (`:30`), the same algorithm as `wrapLines` (`src/textLayout.ts:16`).
  `mermaid.tsx:78`, `mindmap.tsx:110` and `diagram.tsx:137` already turn (2) into (3) with `(text) => m.width(text,
  TEXT_SIZE)`. `textLayout.ts` also defines `LINE = 1.3` and `FRAME_LABEL`. `src/liveboard.ts:539` has a further ad hoc
  estimate.
- **Two renderers sharing writers' data, not code:** `draw(g, scene, vp, size, pal)` in `src/render.ts:233` (it already
  receives a resolved `Palette`), and SVG export `exportSvg(doc, scope, opts)` (`src/exportSvg.ts:277`, over
  `exportScene(doc, scope, text)`, `src/exportScope.ts:67`). `Scene` (`render.ts:38-53`) is **not** plain data: it holds
  `layout: Layout`, the class in `spatial.ts:99` that owns a `GridIndex`, plus `moved` maps, the selection and snap
  guides. `hitTest(layout, px, py, slop)` is `spatial.ts:293`. The DOM is touched in exactly three places:
  `readPalette(el)` calls `getComputedStyle` (`render.ts:24-25`); `canvasTextMeasure` calls
  `document.createElement("canvas")` (`exportImage.ts:27`); and `paintBoard` (`src/boardPicture.ts:71-80`) creates a
  canvas before it calls `draw`. The rest of `render.ts`, `spatial.ts`, `connector.ts`, `textLayout.ts` and
  `exportSvg.ts` is DOM-free. `src/worker.ts` is a QuickJS headless action host with one action
  (`canvas.widget.boards.v1`) and cannot draw. There is no OffscreenCanvas, WebGL or Wasm in `src`.
- **Pure parts that already exist:** `spatial.ts` (355 lines; `Layout` at 99, `hitTest` 293, `update` 207, `preview` 242,
  no DOM), `connector.ts` (205 lines; `connectorPath`, `elbow`, `arrowhead`, `resolveEnds`), `tools.ts` (251 lines;
  `step(mode, e, c)` at 159 is a pure state machine), `fit.ts` (37 lines; fit zoom).
- **Hooks that already exist:** `useBoardHistory` (`useBoardHistory.tsx:141`), `useNavigation` (`navigation.tsx:104`),
  `useMermaid`, `useDiagram`, `useMindMap`, `useLiveboard`, `useBoardBots`, `useReview`, `useVersions`, and
  `panelHooks.ts` (218 lines). `useSurfaceSync` and `usePlaces` do **not** exist: surface and places logic is inline in
  `App()` and calls the pure modules `surface.ts`, `place.ts`, `seams.ts`.
- **Keys are handled in nine places:** `App.tsx:716-752` (window keydown; text editor `onKeyDown` at 1396),
  `Tidy.tsx:46-57` (`useTidyKeys`) and `64-78` (`useSnapKeys`), `mindmap.tsx` (`mind.key`), `PresentMode.tsx:84`,
  `HistoryMode.tsx:116`, `navigation.tsx:257`, `CommandMenu.tsx:43-47`, `AnnotateLayer.tsx:118,250`.
- **Seam map of `App()`** (line ranges I read; section names are mine):

| Section | Lines |
| --- | --- |
| Labs switches | 178-190 |
| Review round, versions | 243-270 |
| Live board (`useLiveboard`, team board that is not a copy) | 274-283 |
| Pins, places | 284-297 |
| Copy board | 298-318 |
| Draw loop | 320-445 |
| `write`, `reread`, `convert`, `roomFor` | 446-473 |
| `commit`; `travel` (undo, redo); `create` | 476; ~495; ~503 |
| Align, mind, presence | 547-570 |
| `onPointerDown`; `onWheel` | 658; 706 |
| Key handler | 713-752 |
| Room open | 755-787 |
| Surface (Labs) | 833-960 |
| Pinned boards | 961-1015 |
| Frame names; Mermaid and diagram | 1019; 1026-1042 |
| `useBoardHistory`; command menu and navigation | 1043-1050; 1050+ |
| Place actions | 1094-1215 |
| Seams | 1216+ |
| JSX return (canvas element 1359-1361) | 1280+ |

## B2. Goals and non-goals

Goals:

1. One registered description per element kind, so a new kind is one registration.
2. A document model that states what an element is (including boxless connectors and mind marks), keeps what it does not
   understand, and can be extended without a flag day.
3. A narrow engine boundary (plain-data inputs plus the `Layout` handle, B5) with a contract test suite, so project 3 can put a second engine behind it.
4. `App.tsx` divided along the seams above, so project 4 to 7 work does not all land in one function.
5. A regression net strong enough to prove 3 and 4 changed no behaviour.

Non-goals: no new features; no behaviour change except tolerating unknown kinds and newer elements (B4); no change to
any Labs default, bot, agent or panel; no new dependency; no change to the room layout, the portal, or the
`COLLAB_LIMITS` (project 2); no Wasm (project 3); no change to Mermaid, graph layout or history playback.

## B3. Target module structure

Rule: move as little as possible; the 86-file flat `src` stays flat (only `graph/` is a subfolder). New files only where a seam needs one.

**New files** (names are proposals):

| New file | What it holds | Replaces or absorbs |
| --- | --- | --- |
| `src/kinds.ts` | the kind registry: per kind, name, default fill, default size, tool entry, and which painter and writer apply | `BOX_KINDS`, `KIND_NAME`, `DEFAULT_FILL` (model.ts), `DEFAULT_SIZE` (tools.ts:76), `TOOLS` data (App.tsx:89-95) |
| `src/engine.ts` | type-only: names the engine calls as they are today (`draw`, `hitTest`, `exportSvg`, `exportScene`, `drawnBounds`) together with the types they take (`Scene`, `Viewport`, `Palette`, `TextMeasure`, `Doc`) | nothing moves and nothing is renamed (B5) |
| `src/palette.ts` | `readPalette(el)`, the only `getComputedStyle` caller; shell side. It imports `FILL_TOKENS` and `Palette` from `render.ts`; `render.ts` imports nothing from it, so there is no cycle | `readPalette` at `render.ts:24-34`; phase 9a |
| `src/keymap.ts` | one key table for the board view | App.tsx:716-752, Tidy.tsx:46-78 |
| `src/useViewport.ts` | pan, zoom, wheel, fit state | App.tsx:706 and the viewport state; calls `fit.ts` |
| `src/useBoardRoom.ts` | room open, `write`, `reread`, `convert`, `roomFor` | App.tsx:446-473, 755-787 |
| `src/useEditHistory.ts` | `commit` and `travel` over the 200-step stack | App.tsx:476-503 |
| `src/useDrawLoop.ts` | the draw effect | App.tsx:320-445 |
| `src/usePointerInput.ts` | `onPointerDown` and the tool state machine glue | App.tsx:658 |
| `src/useSurface.ts`, `src/usePins.ts` | Labs surface sync; pinned boards and place actions | App.tsx:833-1015, 1094-1215 |
| `src/BoardView.tsx` | the JSX return, split from `App()` | App.tsx:1280+ |

**Reused, not replaced:**

- `commands.ts` `createRegistry` stays the one command registry. The key map in `keymap.ts` maps keys to command ids
  or to board actions; it does not become a second registry.
- `SHAPE_WRITERS` stays in `exportSvg.ts`, typed against the registry. `model.ts` re-exports `BOX_KINDS`, `KIND_NAME`,
  `DEFAULT_FILL`; `tools.ts` keeps exporting what tests import. Tests import these names (`exportSvg.test.ts` asserts the
  nine `SHAPE_WRITERS` keys near line 72; `graphBoard.test.ts` and `graphBoard.ts:21,38,44,221` use `DEFAULT_FILL`;
  `annotate.ts:5,194` and `test/olderBuild.ts` use `SHAPE_KINDS`; `boardBots.ts:11,212`, `review.ts:7,14` and
  `ReviewPanel.tsx` use `KIND_NAME`/`KIND_LABEL`). Re-exports keep all of them unchanged, and the registry file must
  not import values from `model.ts` (types only) to avoid a cycle.
- `spatial.ts`, `connector.ts`, `tools.ts` `step`, `fit.ts`, `surface.ts`, `place.ts`, `seams.ts` stay as they are.
- Mode-local keys (Present, History, mind map, command menu, annotate) stay in their modules (A4 call 11).

**What `App.tsx` becomes:** `App()` composes `useBoardRoom`, `useEditHistory`, `useViewport`, `useDrawLoop`,
`usePointerInput`, `keymap`, `useSurface`, `usePins` and the existing hooks, and returns `<BoardView>`. The target is
that no single function in it exceeds a few hundred lines. I do not set a hard line count, since the split follows seams.

`panelHooks.ts` is not changed. Unlike the review claimed, the panel-hook and host-hook phases are not skipped on the
grounds that `useSurfaceSync` and `usePlaces` already exist; they do not (B1), so they are phases 16 and 17.

## B4. The versioned, tolerant document model

### The real element shape

An element is one room entry whose key is a shape id (`SHAPE_ID`, `model.ts:109`) and whose value is a plain object.
Three families exist:

- **Box shapes:** nine kinds; geometry stored (x, y, w, h, rot); optional `mind`, `skip`, `clip`.
- **Connectors:** no stored box. Geometry is derived from the shapes at the ends (`resolveEnds`, `boxesOf` in
  `connector.ts`). `isBox(s)` is true for every kind except `"connector"`, so it would treat an unknown kind as a box.
- **Parent links:** every element has `parent {id, pos}` (`pos` is a fractional order key).

The old draft said every element has a box and described a `refs` schema. Neither matches this code.

### What a version marker means, and where it lives

- **Elements carry no version field.** The extension rule (A8) plus tolerant reading makes one unnecessary, and a
  per-element field would cost bytes against the 32 KiB entry limit across thousands of entries.
- **A room-level marker says "this room may hold elements of schema N or later".** It is for newer builds and for
  diagnostics (a "made with a newer Mini" note). It is **not a gate**: older builds ignore it, so compatibility comes
  from tolerance, not from the marker.
- **Where it lives:** as a room entry written by the first writer that needs it, with the discipline of the `coords`
  arrangement key. `coords` is `{relativeAfter: seq}`. The first Canvas stored absolute coordinates with no marker; a
  writer converts once: the marker is set first, then each stale entry is set with `base` (`src/collab.ts:11-30, 60-80`,
  `conversion()`; App.tsx `convert`/`reread` around 450-470; documented at `docs/design/collaboration-framework.md:115-122`,
  from report). Converting twice or concurrently never offsets twice. A schema marker follows the same order: marker
  first, then dependants. It takes one entry from the 2,000 until project 2 lifts the cap.
- **Foundation writes no marker.** Nothing in Foundation emits a new kind, so there is nothing to mark. Foundation fixes
  the rule and the reader; the first project that adds a kind (project 4) writes the marker. Whether old builds ignore
  an unknown arrangement key is inferred from `collab.ts`, not tested; project 4 adds that test.

### Read rules

`validShape` (`model.ts:149-164`) changes in one place, and it changes **last** (phase 7b), after every consumer can already cope with what it will now let through:

1. A value that is not an object, has no string `kind`, an unusable `parent`, or fails the checks already applied to
   `parent` stays refused: that is malformed, not unknown.
2. A well-formed envelope with a kind this build does not know is **accepted as opaque**.
3. Known kinds keep every check they have today. Connectors keep D77: unknown keys pass; box fields and bad values of
   known keys are refused.
4. New classification: an opaque element with finite numeric `x`, `y`, `w`, `h` (and `rot` if present), using the checks
   the box path already applies, is a **placeholder box**: drawn as a labelled outline with the kind name, selectable,
   movable, deletable. Otherwise it is **hidden**: kept in the document, not drawn, not hit-tested.
5. Placeholders are never exported (`exportSvg` already skips unknown kinds, `exportSvg.ts:195`) and never edited
   (no text edit, no resize handles for fields we do not understand).

Why this is enough without SDK behaviour change: `validate` is supplied by the app, so accepting more in `validShape`
makes the SDK keep what it used to drop. No `sdk/js/src/collab.ts` change is required.

### Typing an element this build does not know

An unknown kind is typed, not cast. `model.ts` gains `OpaqueShape`: the stored value with `kind` typed as a branded
string (`string & { readonly opaque: true }`), which is not assignable to any literal kind, and
`Shape = BoxShape | Connector | OpaqueShape`. `isBox` becomes true only for a known box kind (a `Set` lookup over
`BOX_KINDS`); `isOpaque` is true for the rest; `isPlaceholderBox` (opaque with finite `x`, `y`, `w`, `h`) tells a drawable
placeholder from a hidden element. Because `kind` is no longer a literal on `OpaqueShape`, every `table[s.kind]` that does
not narrow first becomes a compile error: the type-checker, not a grep, is the final list of consumers (B1 lists the ones
a grep found). Until `validShape` changes in phase 7b no opaque element can exist, so phases 6a to 7a change no
behaviour.

### Write rules

- `roomOps` (`src/collab.ts`) emits `set` ops with the **whole value** and `base: was` (or `ifSeq: 0` on create, or
  `del`). Whole values mean unknown fields on an element survive any edit this build makes to it (inferred, from reading
  `roomOps`, `patched` and `inverseOf`; phase 3 pins it with a test).
- The portal merges per field (`collab_merge.rs:32-46`), so an old build and a new build editing different fields of one
  element both survive.
- A build never writes an element it classified as opaque, except `x`/`y` for a move, `parent` for a re-parent, and
  `del`.
- A new field is added only as an optional top-level key, never as a new meaning for an old key.

### How unknown things survive each operation

| Operation | What happens to an opaque element | Where (all inferred until the phase 7b tests exist) |
| --- | --- | --- |
| Move | placeholder box: `x`,`y` patched on the whole stored value; hidden: not moved with its frame, unchanged | `shifted` (`model.ts:352`) reads `box.x + by.x` and gives NaN without x, so opaque must be excluded explicitly; `moveOps` (402) |
| Delete | removed like any entry; deleting a parent frame removes opaque children too | `withContents` |
| Duplicate | copied whole, unknown fields included | `duplicateOps` (`src/connectorOps.ts:95`) spreads `{...at, parent: home}` |
| Undo and redo | `inverseOf` (190) stores the whole current value; restore writes it back | `transact` (204) |
| Merge with a remote edit | per-field, portal side | `collab_merge.rs:32-46` |
| Load order and orphans | an opaque child of a frame an older build deleted is an orphan; `effectiveParents` (266) must treat a missing parent as top level | inferred, must be tested |
| History playback | `validMoment` (`history.ts:120`) uses `validShape`, as does `linkBoard.ts:19`. Tolerance makes moments containing a new kind readable where they were "unread" before (D76). The `olderBuild.ts` pattern (D76: a verbatim old validator, tested in `history.older.test.ts`) gets a second frozen copy of today's validator | `history.ts`, `test/olderBuild.ts` |

`render.ts` currently ends its kind switch with `default: g.rect(...)` (86-108), so an opaque kind would draw as a plain
rectangle. Phase 7a adds an explicit placeholder branch.

### SDK and app validator changes, exactly

- **App (required, canvas lane):** the order matters. Phases 6a to 6c make every consumer cope with an opaque kind while
  none can exist yet: the `OpaqueShape` type, total kind lookups (`kindName`, `defaultFillOf`), and explicit `isBox`,
  `shifted` and `duplicateOps` handling. Phase 7a adds the placeholder branch in `render.ts` and `spatial.ts`. Only
  then does phase 7b change `validShape`.
- **SDK (optional, sdk-apps lane, an allowed platform change):** `sdk/js/src/collab.ts:1568, 1587, 1589` discard refused
  entries silently. A small addition would report how many were refused and why, and separate "malformed" from "unknown
  but well-formed", so the app can show "N elements could not be read". This is not needed for tolerance. It is phase S. It is not part of Foundation unless the owner says yes (B8 open question 1); the default is that it waits for project 2, where the SDK changes anyway. If it is done it also touches
  `sdk/types/collab.ts` (integrator lane), which needs a change request.
- **Portal and host:** no change.

### Migration and release order

1. Ship Foundation phases 1 to 7b in one release. There is no staged rollout: one build, one release, and the owner has accepted the skew below. After it, a build keeps and shows unknown kinds.
2. Wait one release. Builds older than this one will not show the new kinds (they drop them locally, the baseline
   behaviour above), and may leave orphans if they delete a frame holding new kinds. The owner accepted this skew.
3. Only then may a project write a new kind or a schema marker (project 4 first).
4. No data conversion is needed for existing boards: every existing element is already valid under the new rules.

## B5. Engine boundary

A narrow interface between "what is on the board and how it looks" and "putting pixels or SVG out". It is a
**hypothesis**: it is drawn from reading the code, and project 3 confirms or changes it with a second engine behind it.
The contract suite exists so that change is visible. A fact check against the code corrected the first draft, which had
called `Scene` plain data, renamed the calls and put DOM code inside the boundary (B1 has the facts). This version names
the calls as they are.

**Inside the boundary (engine side), all DOM-free today:**

- derived connector geometry (`connectorPath`, `elbow`, `arrowhead`, `resolveEnds`; `connector.ts`);
- the layout index and hit-testing (`spatial.ts`: `Layout`, `hitTest`);
- text layout rules (`textLayout.ts`: `wrapLines`, `LINE`, `FRAME_LABEL`, `TextMeasure`);
- the two renderers: canvas `draw` and SVG export (`exportSvg`, `exportScene`), which share the kind registry.

**Shell side (touches the DOM, stays outside):** `readPalette` (`getComputedStyle`; phase 9a moves it to `palette.ts`),
`canvasTextMeasure` (`exportImage.ts:24`) and `paintBoard` (`boardPicture.ts:71`, which creates a canvas and then calls
`draw`). They produce the plain values the engine takes: a `Palette`, a `TextMeasure`, a 2D context. The QuickJS worker
(`worker.ts`) cannot draw today and Foundation does not change that; what it needs is only that engine functions can be
called without a DOM, which this split gives it.

**Outside the boundary:** the Preact shell, panels, graph layout, Mermaid, mind-map logic, history playback,
collaboration.

**The interface, as the code has it:**

- Plain-data inputs: `Doc` (the id-keyed map of shapes), `Viewport` (`x`, `y`, `zoom`) with the `{ w, h, dpr }` size
  passed beside it, `Palette`, `TextMeasure`, `ExportScope`.
- A handle that is **not** plain data, and stays: `Layout` (`spatial.ts:99`), a class the engine builds from a `Doc` with
  `Layout.update` and that holds a `GridIndex`. `Scene` (`render.ts:38-53`) carries it, with the `moved` maps, selection,
  peers, marquee, draft, link, editing flag and snap guides. Making `Scene` plain would mean rebuilding the index on every
  call and would break the perf rule (A4 call 3), so Foundation does not. The boundary treats `Layout` as an opaque
  handle made by the engine from a `Doc`; project 3 decides whether a Wasm engine keeps its own index behind the same
  handle.
- Calls, with today's signatures and names: `draw(g, scene, vp, size, pal)` (`render.ts:233`); `hitTest(layout, px, py,
  slop)` (`spatial.ts:293`); `exportSvg(doc, scope, opts)` (`exportSvg.ts:277`); `exportScene(doc, scope, text)`
  (`exportScope.ts:67`); `drawnBounds(layout, id, text)` (`exportScope.ts:36`); `boundsOfAll(layout, ids)`
  (`fit.ts:19`). `engine.ts` only names them and their types. Nothing is renamed: renaming would touch many call sites for
  no gain.
- Measurement: one interface at the boundary, `TextMeasure` (`width(text, px)`, `ascent`, `descent`;
  `textLayout.ts:35`). The one-argument `Measure` of `graph/measure.ts` and the closure given to `wrapLines` stay as local
  conveniences derived from it at `TEXT_SIZE`, as `mermaid.tsx:78` already does; they are not engine interface. Phase 8
  removes the copied constants and the duplicate `wrapText` body but keeps every exported name.
- Rule: an engine call never reads the DOM, `getComputedStyle`, the room or the clock. This holds for every function
  above today; `readPalette`, `canvasTextMeasure` and `paintBoard` are the shell side.

**Contract test suite** (`test/engine.contract.test.ts`): runs each engine call on fixture scenes through the `engine.ts`
types only, with a recording 2D context (a Proxy stub, as the existing tests do) and a fixed `TextMeasure`. It asserts
the same call log for the same scene, no DOM access during a call (`document`, `window` and `getComputedStyle` replaced
by stubs that throw, installed after the modules are imported), deterministic output for a fixed `TextMeasure`, and
that an opaque element draws the placeholder and nothing else. Project 3 runs the same suite against the Wasm engine.

## B6. Behaviour that must not change, and how that is proven

The net, from the files that exist (sizes in lines, from `wc`, test directory):

| Area | Test files | Notes |
| --- | --- | --- |
| Model, undo | `model.test.ts` (272), `collab.test.ts` (57), `olderBuild.ts` helper | no test pins the refusal of an unknown kind (grep of `test/*.ts`: only the frozen `olderBuild.ts:39` has the message); phase 3 adds one, phase 7b flips it on purpose |
| Hit-testing, tools | `spatial.test.ts` (60), `tools.test.ts` (149), `connector.test.ts` (336), `resizeTurned.test.ts` (407), `clip.test.ts` (230) | |
| Export | `exportSvg.test.ts` (311), `exportImage.test.ts` (72), `boardPicture.test.ts` (103) | `exportSvg.test.ts` asserts the nine writer keys |
| Collaboration UI | `collab.ui.test.tsx` (3,040), `workshop.ui.test.tsx` (2,107) | the two largest; some cases are env-skipped |
| History | `history.test.ts` (388), `history.ui.test.tsx` (415), `history.older.test.ts` | D76 |
| Diagram, mind map | `diagram.ui.test.tsx` (750), `graph/mermaid.test.ts` (397), `mindRefine.test.ts` (551), `mindOps.test.ts` (445), `graphBoard.test.ts` (430) | |
| Navigation, live board | `navigation.ui.test.tsx` (556), `liveboard.test.ts` (613), `liveboard.join.frames.test.tsx` (467), 12 liveboard test files in all | the two `liveboard.join.owner.test.tsx` failures seen in the parallel run |

There is no `render.test.ts`. Tests use happy-dom with fake 2D contexts (Proxy or stub `getContext` with a `measureText`
stub, `vi.spyOn(document, "createElement")`); there is no node-canvas dependency. So the draw golden is a **recorded call
log from a stub context**, not an image.

**How "nothing changed" is proven, per phase:**

1. The phase's named guard tests, before and after, unchanged.
2. `pnpm --filter @mini-app/canvas typecheck` and `pnpm --filter @mini-app/canvas test`, run alone, not in parallel with
   other suites (the two flaky failures came from a parallel run). `pnpm -r typecheck` before accepting. Gate:
   `tools/gate.sh --fast`, and `tools/gate.sh --e2e --binary <path>` at the phases marked in B7.
3. For phases marked **perf** in B7, and any phase that touches drawing or `App.tsx`: `canvas.e2e.mjs` and
   `canvas-features.e2e.mjs` (gate list 189, 207), and `canvas-perf.mjs`, once per size. The script takes **one**
   `--shapes N` per run (`Number(val("--shapes", 2000))`; a comma list gives NaN), so run `node tools/e2e/canvas-perf.mjs
   --shapes 500 --repeats 5 --dpr 2 --binary <path> --out <dir>` and again for 2000 and 5000, each with its own `--out`.
   One run repeats every scenario five times and reports the median over those five (`summary.txt`, `metrics.json`).
   Compare, per size, the median frame p50 and p95 and paint p50 and p95 of the pan, fit and drag scenarios with the Phase 0
   medians for the same size; the idle scenario must paint 0 times. More than 10% worse on any of these fails the phase,
   subject to the rerun rule (A4 call 12).
   Whether 5,000 shapes load: the script's own note says the personal driver does not enforce the 2,000-entry cap
   (`canvas-perf.mjs:229`), and it checks that a second fresh room loads exactly N entries, so 5,000 is expected to load.
   Phase 0 confirms it by running it. If it does not load, Phase 0 records the largest of 4,000, 3,000 and 2,000 that
   does, and the gate uses that size instead of 5,000; the baseline note says which.
4. Sizes: `node tools/binary-budget.mjs` on a clean build; Canvas package no larger than Phase 0 plus what the phase
   adds in source (a refactor adds almost none).
5. Known intermittent tests: `canvas-big-move` is a scenario inside `collab.e2e.mjs`, which is not a gate entry and fails
   about 1 run in 14 alone (`gate-list.txt:130`). It is run only where a phase's guard column names it, and the rule in
   A4 call 12 decides whether a failure blocks.

Two warnings from the critique that shape the tests:

- A draw-call golden must not break when a writer table is re-exported or reordered. The golden records calls for given
  scenes, not the identity of the table.
- Tests that import constants constrain where those constants may move. That is why B3 keeps re-exports in `model.ts`
  and `tools.ts`, and why phase 4 changes no import in any test file.

**New tests** (written in phase 3, before any refactor): fixture scenes covering all nine kinds and connectors; the draw
call log; the SVG output; a round trip of an element with an unknown extra field through `roomOps`, `transact`,
`inverseOf` and `duplicateOps`; today's refusal of an unknown kind (pinning the current behaviour phase 7b changes); and a
frozen verbatim copy of today's `validShape`, `test/olderBuild.tolerant.ts`, used later to show an old build still opens
what a new build writes.

## B7. Phases

Rules for every phase: at most five files, test files counted; verifiable alone; names its guard tests; and, before it
touches a file over 300 lines that has not had a cleanup phase, it first runs a cleanup step on that file (dead props,
unused exports and imports, debug logs), committed separately. The owner's standing rule also says to wait for approval
before the next phase, so every phase ends at an approval gate; the ones marked below are where a real decision is
needed.

Files over 300 lines in `src` (cleanup candidates): `App.tsx` 1458, `liveboard.ts` 846, `WorkshopPanel.tsx` 835,
`graph/mermaid.ts` 741, `history.ts` 558, `mindOps.ts` 539, `boardBots.ts` 499, `FeedbackPanel.tsx` 483, `model.ts` 462,
`ReviewPanel.tsx` 422, `graphBoard.ts` 421, `graph/layout.ts` 391, `ChatPanel.tsx` 381, `nextVersion.ts` 377,
`navigation.tsx` 372, `graph/mindmap.ts` 365, `spatial.ts` 355, `workshop.ts` 341, `render.ts` 340, `diagramAsk.ts` 319,
`snap.ts` 315, `useLiveboard.ts` 314. Under 300: `collab.ts` 131, `Tidy.tsx` 85, `mindmap.tsx` 256, `exportSvg.ts` 280,
`tools.ts` 251, `connector.ts` 205, `useBoardHistory.tsx` 276.

Rules added by the fact check: (a) a phase depends only on earlier phases, and "verifiable alone" means the Canvas suite
and typecheck pass with that phase applied and nothing after it; (b) the file list counts every file changed, including a
re-export fix, a moved import and new test files; if the type-checker or a test shows that a sixth file is needed, the
phase is split, never stretched; (c) the cleanup step on a file over 300 lines touches only files the phase already lists,
so it adds no file (the files first touched after phases 1 and 2 that are over 300 lines are `boardBots.ts`,
`ReviewPanel.tsx`, `graphBoard.ts` and, in phase 6c, possibly `liveboard.ts`); (d) no existing test may fail, and an
existing test file may change only where its row says so (an import path in 9a, extended cases in 7a and 7b).

| # | Phase | Files (max 5, tests counted) | Guards | Gate |
| --- | --- | --- | --- | --- |
| 0 | **Baseline, no code change.** Build the Canvas package and a release binary; measure binary and package sizes on a clean build and report them first; run the Canvas suite alone; run `canvas-perf.mjs` once per size (500, 2,000, 5,000; B6 item 3), `--repeats 5` each; run `collab.e2e.mjs` alone three times and count `canvas-big-move` failures; record the numbers in a note in the scratchpad or the PR | none | n/a | **Owner approval** of the numbers and of the 10% rule |
| 1 | Step 0 cleanup: `App.tsx` | `App.tsx` | Canvas suite, typecheck | approval |
| 2 | Step 0 cleanup: `model.ts`, `render.ts`, `spatial.ts`, `navigation.tsx` | those four | Canvas suite, typecheck | approval |
| 3 | **Pin today** (tests only): fixtures, draw call log, SVG golden, unknown-field round trip, unknown-kind refusal, frozen `olderBuild.tolerant.ts` | `test/fixtures/boards.ts` (the `test/fixtures/` directory is new), `test/pin.draw.test.ts`, `test/pin.model.test.ts`, `test/olderBuild.tolerant.ts` (4) | itself; must pass on the untouched baseline | approval |
| 4 | Kind registry: `kinds.ts` (per-kind data plus the total lookups `kindName` and `defaultFillOf`, which fall back for an unknown kind: the stored kind string, and the `rect` fill); `model.ts` re-exports `BOX_KINDS`, `KIND_NAME`, `DEFAULT_FILL`; `tools.ts` reads size from it | `kinds.ts`, `model.ts`, `tools.ts`, `test/kinds.test.ts` (4) | `model.test.ts`, `tools.test.ts`, `graphBoard.test.ts`, phase 3 pins | approval |
| 5 | Registry consumers: render switch and writers typed against the registry (exhaustive, same `default` behaviour as today); `TOOLS` from the registry | `render.ts`, `exportSvg.ts`, `App.tsx`, `kinds.ts`, `test/kinds.test.ts` (5) | `exportSvg.test.ts`, phase 3 draw log and SVG golden, **perf** | approval |
| 6a | **Tolerant consumers, text lookups** (no behaviour change: no opaque element can exist yet): `annotate.ts`, `boardBots.ts`, `review.ts` and `ReviewPanel.tsx` look kind names up through `kindName` (`annotate.ts`'s local `NOUN` falls back to "shape"); cleanup step first on `boardBots.ts` (499) and `ReviewPanel.tsx` (422) | `annotate.ts`, `boardBots.ts`, `review.ts`, `ReviewPanel.tsx`, `test/tolerant.consumers.test.ts` (new) (5) | `annotate.test.ts`, `annotate.ui.test.tsx`, `boardBots.test.ts`, `boardBots.ui.test.tsx`, `review.test.ts`, `review.ui.test.tsx`, `kinds.test.ts` | approval |
| 6b | **Opaque type and the other known consumers** (no behaviour change): `OpaqueShape`, `isBox` (known kinds only), `isOpaque`, `isPlaceholderBox`; `shifted` skips opaque elements explicitly; `graphBoard.ts` uses `defaultFillOf`, which removes the `colorOfBox` TypeError path; `duplicateOps` copies an opaque element whole; cleanup step first on `graphBoard.ts` (421) | `model.ts`, `graphBoard.ts`, `connectorOps.ts`, `test/tolerant.test.ts` (new, hand-built opaque docs) (4) | `model.test.ts`, `graphBoard.test.ts`, `duplicate.test.ts`, `connector.test.ts`, phase 3 pins, **perf** (`isBox` is called per shape) | approval |
| 6c | **What the type-checker flags after 6b** (no behaviour change). Candidates: the other `isBox` users (`liveboard.ts` with 21 uses, `mindTree.ts`, `slides.ts`, `align.ts`, `connector.ts`, `nextVersion.ts`, `diagramRefine.ts`, `mindRefine.ts`, `mermaidBoard.ts`, `diagram.tsx`, `App.tsx`); a file over 300 lines gets its cleanup step first | the flagged files with their tests, at most five; more than five means a 6d, 6e and so on, each named in the PR | each flagged file's own tests, Canvas suite, typecheck | approval; a recorded no-op if nothing is flagged |
| 7a | **Tolerant draw and hit-test:** a placeholder branch in `render.ts` (a labelled outline with the kind name, for placeholder boxes only; hidden elements are not drawn); `spatial.ts` indexes placeholder boxes and leaves hidden elements out of `Layout` and hit-testing; the new test also exports a doc holding an opaque element (`exportSvg` already skips unknown kinds; if `exportScope.ts` needs a change it is the fifth file) | `render.ts`, `spatial.ts`, `test/tolerant.draw.test.ts` (new), `test/spatial.test.ts` (extended) (4) | phase 3 draw log, `spatial.test.ts`, `exportSvg.test.ts`, **perf** | approval |
| 7b | **Tolerant model: the one behaviour change.** `validShape` accepts a well-formed envelope with an unknown kind as opaque (B4 read rules). History readability (D76) and `linkBoard.ts` follow because both call `validShape`; no existing test covers `linkBoard.ts`, so `tolerant.test.ts` does. The phase 3 pin of the refusal flips. No existing test asserts the refusal (only the frozen `olderBuild.ts:39` has the message), so `model.test.ts` only gains cases | `model.ts`, `test/model.test.ts`, `test/pin.model.test.ts`, `test/tolerant.test.ts` (extended), `test/history.older.test.ts` (existing, extended) (5) | phase 3 pins (except the one flipped), `olderBuild.tolerant.ts`, `history.test.ts`, `history.ui.test.tsx` | **Owner approval: the only behaviour change**; **release point** (B4 order) |
| 8 | Text measure (no change to any number): `TEXT_SIZE` moves to `textLayout.ts` and `render.ts` imports and re-exports it (`App.tsx`, `surface.ts`, `exportSvg.ts` change nothing); `graph/measure.ts` imports `TEXT_SIZE` and `LINE` from `textLayout.ts` and re-exports them (`diagram.tsx`, `mermaid.tsx`, `mindmap.tsx` change nothing); `wrapText` becomes a call to `wrapLines` with the same default `approxMeasure`, every export kept. The three measure shapes stay (B5) | `textLayout.ts`, `render.ts`, `graph/measure.ts`, `test/textMeasure.test.ts` (new) (4) | `test/graph/types.test.ts` (imports `wrapText`, `approxMeasure`, `nodeSize`), `graph/*` tests, `exportImage.test.ts`, `graphBoard.test.ts`, phase 3 draw log | approval |
| 9a | **`readPalette` to the shell side:** new `palette.ts` holds it; `render.ts` no longer defines it; `App.tsx` and `HistoryMode.tsx` import it from `palette.ts`; `test/palette.test.ts` changes its import line only. `draw` already takes a `Palette`, so it does not change | `palette.ts` (new), `render.ts`, `App.tsx`, `HistoryMode.tsx`, `test/palette.test.ts` (5) | `palette.test.ts`, `boardPicture.test.ts`, `history.ui.test.tsx`, phase 3 draw log | approval |
| 9b | **Engine boundary:** `engine.ts` (types only, B5) and the contract suite | `engine.ts`, `test/engine.contract.test.ts`, `test/fixtures/boards.ts` (extended with an opaque element) (3) | phase 3 draw log, `boardPicture.test.ts`, e2e | **Owner approval: the boundary** |
| 10 | Viewport extraction | `App.tsx`, `useViewport.ts`, `fit.ts`, `test/useViewport.test.tsx` (4) | `navigation.ui.test.tsx`, e2e, **perf** | approval |
| 11 | Board room: `useBoardRoom` (open, write, reread, convert, roomFor) | `App.tsx`, `useBoardRoom.ts`, `collab.ts`, `test/useBoardRoom.test.tsx` (4) | `collab.ui.test.tsx`, `collab.test.ts`, `history.ui.test.tsx` | approval |
| 12 | Edit history: `useEditHistory` (commit, travel) | `App.tsx`, `useEditHistory.ts`, `test/useEditHistory.test.tsx` (3) | `model.test.ts` undo cases, `collab.ui.test.tsx` | approval |
| 13 | Draw loop: `useDrawLoop` | `App.tsx`, `useDrawLoop.ts`, `test/useDrawLoop.test.tsx` (3) | draw log, e2e, **perf** | approval |
| 14 | Pointer input: `usePointerInput` | `App.tsx`, `usePointerInput.ts`, `tools.ts`, `test/usePointerInput.test.tsx` (4) | `tools.test.ts`, e2e, `canvas-big-move` by the A4 call 12 rule, **perf** | approval |
| 15 | Key map: `keymap.ts` replaces the window handler and the two `Tidy.tsx` hooks | `App.tsx`, `Tidy.tsx`, `keymap.ts`, `test/keymap.test.tsx` (4) | `tidy.ui.test.tsx`, `snap.test.ts`, e2e | approval |
| 16 | Surface and Labs: `useSurface` | `App.tsx`, `useSurface.ts`, `surface.ts`, `test/useSurface.test.tsx` (4) | `surface.test.ts`, `surface.ui.test.tsx`, `seams.ui.test.tsx`, `seamPlace.ui.test.tsx` (names exist; contents not re-read) | approval |
| 17 | Pins and places: `usePins` | `App.tsx`, `usePins.ts`, `place.ts`, `test/usePins.test.tsx` (4) | `navigation.ui.test.tsx`, `place.test.ts`, `places.ui.test.tsx` (contents not re-read) | approval |
| 18 | JSX split: `BoardView.tsx` | `App.tsx`, `BoardView.tsx`, `test/BoardView.test.tsx` (3) | all UI tests, e2e, **perf** | approval |
| 19 | Close-out: record the module map, the kind-registration steps and the tolerance rule; request the `canvas-app` row | `docs/superpowers/specs/2026-12-11-canvas-expansion-design.md`, `docs/CHANGE_REQUESTS.md` (2) | n/a | **Owner approval of the close-out** |
| S | Optional: SDK reports refused entries (B4) | `sdk/js/src/collab.ts`, `sdk/types/collab.ts`, `test` (2-3) | SDK tests | needs integrator and sdk-apps; **not in Foundation** unless the owner says yes (B8 open question 1) |

**Foundation has 23 phases after Phase 0 (24 counting it): 1 to 5, 6a to 6c, 7a and 7b, 8, 9a and 9b, and 10 to 19; the
optional phase S is outside the count.** Phase 6c is conditional (a recorded no-op if the type-checker flags nothing
beyond 6a and 6b), so the least it can be is 22 after Phase 0. The count is large because the five-file rule is strict and
`App()` is one function. Dependencies, all backwards: 6a needs 4; 6b needs 6a; 6c needs 6b; 7a needs 6b; 7b needs 3, 6a
to 6c and 7a; 8 needs 2; 9a needs 2; 9b needs 3, 7a, 8 and 9a. Phases 10 to 18 do not depend on 4 to 9b and may be
reordered among themselves; every one of them edits `App.tsx` and must be rebased on the one before it. Phases 1
and 2 may turn out empty (no dead code); a no-op is recorded, not skipped silently.

Approval gates: every phase ends at one. The builder stops, reports the guard results named in the row (before and after
the change) and waits for the owner's approval before starting the next phase; a gate is not a checklist the builder may
self-certify (A4 call 13). The gates that carry a real decision are 0 (the numbers and the 10% rule), 7b (the one
behaviour change and the release point), 9b (the boundary) and 19 (the close-out). The perf gate (A4 call 12) applies to
phases 5, 6b, 7a, 10, 13, 14 and 18.


## B8. Risks, what is answered, my calls, open questions

**Risks**

- `App.tsx` extraction can change effect order or closure capture (21 effects and 44 refs inside `App()`). Mitigation: one section per
  phase; draw log, e2e and perf per phase; no phase moves two sections.
- The perf gate has noise. Mitigation: five runs, median, 10%, one rerun (A4 calls 3 and 12). `canvas-big-move` is a `collab.e2e.mjs` scenario, not part of the perf script, and is handled by the same call.
- Tolerance changes history readability (D76) and `linkBoard.ts`. Mitigation: phase 7b tests with the frozen validator.
- Concurrent work elsewhere on Canvas files (A3 decision 12) can conflict with the `App.tsx` phases. Mitigation: small
  phases, rebase before each, tell the integrator which files are in flight.
- The key map could change which handler wins a key. Mitigation: phase 15 lists every key before and after and tests the
  list.
- The Wasm engine may need a boundary shape this design does not predict. Mitigation: B5 is a hypothesis and the contract
  suite makes the change visible.
- Orphans from older builds deleting frames that hold unknown kinds (B4). Mitigation: `effectiveParents` is made to treat a missing parent as top level and tested in phases 6b and 7b.
- Size: Phase 0 may show the clean binary already over budget. Then Foundation is held to "no worse" and the owner
  decides about the budget (A3 decision 9).

**Already answered.** By the owner (A3): scope, scale, platform change, Rust placement, embedding, images and files,
budget, version skew, baseline, concurrency. By the repository or by those decisions, for questions a builder raised:

- Whether older builds may drop a newer board's unknown kinds and orphan children of a deleted frame, and whether there
  is a staged rollout: accepted (A3 decision 10); no staged rollout (A4 call 20, B4).
- Whether 5,000 shapes load against the room cap in personal scope: the perf script's own note says the personal driver
  does not enforce the cap, so they should load; Phase 0 confirms, with a fallback (B6 item 3, A4 call 19).
- How reliable the perf gate is and whether a failure blocks: B6 item 3 and A4 call 12. `canvas-big-move` is not part of
  the perf gate; it is a `collab.e2e.mjs` scenario.
- Whether the 4,000-character `MAX_TEXT` is part of the registry: no (A4 call 14).

**My calls for Foundation** (A4): connectors stay boxless; tolerance as designed, typed and sequenced (calls 6, 16);
modes own their keys; panel hooks are untouched; no marker written; the perf gate and its rerun rule (call 12); gates
are real stops (call 13); `MAX_TEXT` stays out of the registry (call 14); phase S is not in Foundation (call 15); the
boundary keeps `Layout` as a handle and today's names (call 17); `TextMeasure` is the one boundary measure (call 18); no
staged rollout (call 20).

**Open questions that need the owner** (only these):

1. Is the optional SDK reporting change (phase S) worth a change request now, or does it wait for project 2? A yes adds
   phase S: a platform change through `docs/CHANGE_REQUESTS.md` with the integrator and sdk-apps approving on the critical
   path, and a touch to `sdk/types/collab.ts`; a no (my default) keeps Foundation inside `apps/canvas`.
2. If Phase 0 shows the clean binary over 26,214,400 bytes, does Foundation hold at "no worse" (my call) or must it first
   recover the overage? A "must recover" inserts a size-recovery phase before phase 1 and turns "under the budget" into
   the gate for every later phase; "no worse" keeps the plan as written.
3. Who gives the approval at each phase gate, and may the builder self-certify the gates that carry no decision (all but
   0, 7b, 9b and 19)? The answer decides whether the builder stops and waits 24 times for a named approver or only four
   times; until it is answered the builder stops at every gate (A4 call 13).


## B9. Foundation as built

Written at close-out (plan Task 19). Where this section and B3 to B5 disagree, this section is what the code does.

### Module map

All paths are under `apps/canvas/src/`. `App.tsx` went from 1,458 lines to 588; no new file is over 361.

| File | Lines | Its one responsibility |
| --- | --- | --- |
| `kinds.ts` | 56 | The kind registry: one `KindDef` per box kind (name, fill, default size, tool entry) in `KINDS`; `BoxKind` is derived from it, and `kindName`, `defaultFillOf` and `isKnownKind` read it. |
| `palette.ts` | 17 | `readPalette(el)`: the one `getComputedStyle` read of the theme's colours. |
| `engine.ts` | 30 | Type-only names for the engine boundary (B5). No runtime code. |
| `fit.ts` | 37 | `worldBounds`, `boundsOfAll` and `fitViewport`: the zoom-to-fit arithmetic. |
| `keymap.ts` | 130 | One key table for the board view: `useBoardKeys` (window keydown/keyup), `useTidyKeys`, `useSnapKeys`. |
| `useViewport.ts` | 82 | Pan, zoom, wheel, fit state and the persisted viewport per board. |
| `useBoardRoom.ts` | 128 | Opening and closing the room, the first-Canvas conversion, the capacity check (`roomFor`), and writing a diff as room ops. |
| `useEditHistory.ts` | 64 | `commit` (one undo step, one room write) and `travel` (undo/redo), with the 200-step cap. |
| `useDrawLoop.ts` | 166 | At most one paint per animation frame: `invalidate`, the live picture (`moved`, peers), comment-pin placement, resize and theme observers. |
| `usePointerInput.ts` | 234 | Pointer and double-click handlers, the tool state machine's effects, and the throttled cursor/live-drag presence. |
| `useSurface.ts` | 177 | The Labs surface link: a sticky that is the same object as a note in Notes. |
| `usePins.ts` | 217 | Pinned boards as places in Mini's sidebar, and the sidebar's actions. |
| `BoardView.tsx` | 361 | The board's JSX. Holds no state and talks to no room. |

`App.tsx` now composes these hooks, in an order that matters in two places: `useViewport` receives `invalidate` through a late-bound ref because `useDrawLoop` is called after it, and `useSurface` is called before `usePins` because the pin effects read what it returns.

### Adding a kind: three steps

1. Add the kind's `KindDef` to `KINDS` in `kinds.ts`.
2. Add its outline to `OUTLINES` in `render.ts`.
3. Add its writer to `SHAPE_WRITERS` in `exportSvg.ts`.

All three tables are typed by `BoxKind`, so a missing step is a compile error rather than a shape that silently does not draw or export.

### Tolerance rule

A build keeps an element whose kind it does not know. It draws it as a labelled outline if the element has a usable box (finite `x`, `y`, `w`, `h`, no negative size, and a finite `rot` if it has one), and hides it otherwise. It never edits it, with three exceptions: a move, a re-parent and a delete. A non-empty string `kind` it does not recognise is accepted by `validShape`; a missing, empty or non-string `kind` is still refused. This is the one behaviour change in Foundation (Task 7b). The validator as it stood before the change is frozen in `test/olderBuild.tolerant.ts`, so tests can stand in for a teammate on the older build.

The room-level schema marker is not written by Foundation. It is written by the first project that adds a kind: marker first, then the dependants.

### Known debts

- `BoardView` takes about 115 loose props. Their names survive minification on both sides of the split and cost about 1.5 KB gzipped. Passing the hook APIs whole would recover that and is the better shape; it was not done because Task 18 was specified as a move with unchanged markup.
- The release binary must be built with `CARGO_TARGET_DIR=<worktree>/target`. The target directory shared with the main checkout holds another branch's generated `shell_files.rs`, which this branch's `mini-host` cannot compile.
- The release binary is 30,786,512 bytes, 16,512 over the Phase 0 figure of 30,770,000. The size gate failed at Task 18 and was passed over; the `BoardView` props above are the cause.

### Final measurements

Taken on the last Foundation commit; raw outputs are in `~/mini-perf/canvas-foundation/p19`, Phase 0 in `p0`.

- Canvas suite: 102 files, 1,559 passed, 8 skipped (Phase 0: 84 files, 1,334 passed, 8 skipped). Typecheck clean.
- `canvas.e2e.mjs` and `canvas-features.e2e.mjs` pass.
- Perf at 500, 2,000 and 5,000 shapes: no dropped frames, frame p50 16.7 ms. At 5,000, fit paint is 6.8 ms median (p95 7.7, p99 7.8) against 10.1 (10.7, 11.0) at Phase 0; drag and pan paint stay under 1 ms.
- Lint ratchet fails as it did at Phase 0: `noUnusedImports` 49 (baseline 47), `noNonNullAssertion` 10,618 (10,610), `useTemplate` 603 (602). None of the three rose during Foundation.


# Part C. Later projects (outlines, not designs)

## C2. Scale beyond the cap

Purpose: remove the 2,000-entry and 4 MiB room limit and stop side rooms competing with the board.

Main design questions: shard one board into several rooms, or a new storage layout in the portal with region queries
(option C)? How do the `coords` conversion discipline and the schema marker migrate existing boards? How do history,
versions, feedback, workshop and live-board data stop sharing the same cap? What replaces `ROOM_MAX`, `capacity()` and
`fullMessage`? What do 4 MiB and 2,000 imply for ops per request (50) and presence rate when thousands of shapes move?

Needs from Foundation: tolerance (a new layout must coexist with old builds), the room layer split out of `App.tsx`
(phase 11), the kind registry (per-kind size estimates).

Constraints: `COLLAB_LIMITS` in `sdk/types/collab.ts:143-149` (integrator), `crates/mini-portal/src/service/collab.rs`
(portal-server), `sdk/js/src/collab.ts` (sdk-apps). Three lanes, so change requests. Old builds must keep reading what they
can. The portal merge stays per entry.

## C3. Rust Wasm engine

Purpose: draw and hit-test large boards fast.

Main design questions: what exactly crosses the Wasm boundary (B5 is a hypothesis)? Does the scene live in Wasm memory
or is it copied per frame? Which of the three text measures wins, and does text layout move into Rust? Does anything
else (graph layout, Mermaid) earn a move, by measurement? How is the webview minimum probed (A4 call 2)? What does the
fallback cost in bytes?

Needs from Foundation: the boundary types and contract suite (phases 9a and 9b), the kind registry, `readPalette` on the shell side, `TextMeasure` as the one boundary
measure.

Constraints: CSP needs `wasm-unsafe-eval` or equivalent (inferred) in `assets.rs`, a host-core change; package cap of 2
MiB per package and 8 MiB total; the binary budget; no new UI dependency; the TypeScript engine stays as the fallback.

## C4. Whiteboard and diagram completion

Purpose: the features a whiteboard user expects and that are absent here: freehand, images and files, rich text, groups,
locks, templates, curved connectors and more arrowheads, more Mermaid types, minimap.

Main design questions: how are images and files stored given 32 KiB / 64 KiB entries (a reference to a stored blob, not
bytes in the entry)? Rich text inside a 4,000-character `MAX_TEXT` (`model.ts:108`)? Groups versus frames? Lock as a field
or a separate kind? Which Mermaid types (sequence, class, state, ER) and whether they map to boxes and connectors? How do
new connector routes and arrowheads respect D77 (new key, not a new value of `route`)?

Needs from Foundation: the registry, tolerance and the release-order rule; the schema marker (first writer).

Constraints: each kind is an optional additive field or a registered kind; old builds show placeholders; exports (SVG,
PNG) handle new kinds or skip them like `writerOf` does.

## C5. Agent participation

Purpose: agents edit the board directly and propose when a change touches teammates' work.

Main design questions: what does "touches or relates to another member's work" mean in data (ownership per frame today;
per element, per region, per author)? Where does a proposal live (extend the Review round in `nextVersion.ts`, or a new
room)? Can an agent run without the Canvas pane open (today `canvas.liveboard.apply.v1` has `"handler": "ui"`, so the
pane must be open, `manifest.json:65`)? How do the agent caps change (`apps/agent/src/core/liveboard/types.ts:138-152`:
MAX_STEPS 60, MAX_EDITS 200; Canvas side `MAX_STEPS = 150`, `EDITS_PER_CALL = 200`, `liveboard.ts:84,99`)? Who made what stays
beside the board in `canvas-liveboard` (entries `t:<task>`, `c:<task>`) so the shape model does not change; does that hold?

Needs from Foundation: tolerance, the registry (agents learn kinds from it), the room layer.

Constraints: Labs `labsLiveBoard` default false and `liveBoard` mode (auto, always, ask) stay the switch
(`apps/agent/manifest.json:3672,3679`); the live-board design (`docs/superpowers/specs/2026-12-11-live-board-design.md`) is
the base and is extended, not replaced; agent-app and canvas lanes both involved.

## C6. Shared canvas package for creative apps

Purpose: let `apps/creative` (live sessions with a shared board of cards and its own `model.ts`) host a real canvas.

Main design questions: what does a host app supply (room, identity, palette) and what does the package own? Is the
package a library inside the app bundle, or a separate package a host app embeds? How do the Creative cards map onto
Canvas kinds? How does the package version relate to the Canvas app's?

Needs from Foundation: `engine.ts`, the room layer and viewport hooks as importable units, the `canvas-app` lane.

Constraints: `pnpm-workspace.yaml` has `sdk/*`, `ui/*`, `apps/*`, so a shared package needs a home that suits
those globs (an open choice); Preact-only; package size caps; no copy of Canvas code in Creative.

## C7. Design mode

Purpose: vectors, components, auto-layout, constraints, variables, dev handoff.

Main design questions: what is a vector in the element model (path data in one entry, split paths)? Components and
instances as references (rules for overrides under per-field merge)? Auto-layout and constraints: engine-side layout
that reads the same scene? Variables and themes: a document-level table (another entry type)? Handoff: derived
read-only views and export?

Needs from Foundation: the registry, tolerance, the engine boundary; from 3 and 4: Wasm speed and the new kinds.

Constraints: every new concept is an optional additive field or a new registered kind (A8); instance overrides must
merge sensibly under the portal's 3-way merge; the entry-size limits.

# Appendix. What I checked, took from reports, and could not verify

**Checked myself in this worktree (read or grepped):** `src/model.ts` lines 1-200 plus a grep outline of the rest;
`src/collab.ts` in full (131 lines); `sdk/js/src/collab.ts` at the validate sites (`:29, :1568, :1587, :1589, :1792,
:1491, :2029`); `sdk/types/collab.ts:135-160`; `crates/mini-portal/src/service/collab_merge.rs:32-51` and the constants
of `collab.rs`; `crates/mini-host/src/assets.rs` CSP; targeted reads of `exportSvg.ts`, `render.ts`, `textLayout.ts`,
`exportImage.ts`, `graph/measure.ts`, `spatial.ts`, `tools.ts`, `connectorOps.ts`, `commands.ts`, `navigation.tsx`,
`worker.ts`, `boardPicture.ts`, `liveboard.ts`, `history.ts`, `fit.ts`, `surface.ts`, `place.ts`, `seams.ts`; the structure
of `App.tsx` and its `commit`, `travel` and key handler; `apps/canvas/manifest.json`; `apps/agent/manifest.json` at the
live-board settings; `apps/agent/src/core/liveboard/types.ts`; `tools/binary-budget.mjs`, `tools/gate.sh`,
`tools/e2e/gate-list.txt`, `tools/e2e/canvas-perf.mjs` headers; `docs/AGENTS.md`; `docs/DECISIONS.md` D75-D77;
`apps/canvas/package.json`; `pnpm-workspace.yaml`; file counts and line counts of `src` and `test`.

**Taken from reports (design review, critique, code maps), not re-read:** the capability rows marked so in A2; the test
skips; the `collab.ui.test.tsx` and `workshop.ui.test.tsx` details; `docs/design/collaboration-framework.md:115-122`;
the conventions in `docs/dev/CONVENTIONS.md`; the merge-verification test counts; the previous draft's package totals
(6,720,369 bytes over 26 files, Canvas package 202,351) and a 26,011,392-byte binary figure, which I could not
re-measure here and have not used as facts.

**Where the review and the critique disagreed, and how I settled it in code:**

- Unknown connector keys: the review said connectors refuse them; `validConnector` has no whitelist and D77 keeps unknown
  keys, so the critique is right. The real break is an unknown kind (`model.ts:153`).
- The critique cited D76 for the connector rule; the entry is D77.
- Transport: HTTP POST writes and SSE delivery, with a poll fallback in the host subscriber (`collaboration-framework.md:14`). An earlier draft said "not polling"; that overstated it.
- CSP: `assets.rs`, not `api.rs:1144`.
- Gate coverage: `collab.e2e.mjs` and `canvas-diagram-live.e2e.mjs` are not gate entries.
- Live board: behind the agent Labs switch `labsLiveBoard`.
- "No registries exist": partly refuted (`createRegistry`, `SHAPE_WRITERS`).
- Neither report caught: `useSurfaceSync` and `usePlaces` do not exist, so the review's reason to drop those phases fails.

**Could not verify:** Wasm webview minimums (A4 call 2) and whether the CSP needs `wasm-unsafe-eval`; every competitor
fact; clean-build binary and package sizes; all performance numbers (no build or run was allowed); whether the two
`liveboard.join.owner.test.tsx` failures are real; whether `canvas-perf.mjs` really seeds 5,000 shapes in personal scope (its own note, read in the fact-check pass, says the personal driver does not enforce the cap; nothing was run);
whether the current `apps/canvas/dist/` matches the source; the portal's own constant values (only their line numbers in
`collab.rs` 29-39 were noted, values taken from the SDK types); whether older builds ignore an unknown arrangement key;
the exact line numbers of `commit`, `travel`, `create` in `App.tsx` (marked with `~`); and the contents of
`core.md`, `app-ui.md`, `diagram.md`, `collab-agents.md` and the gap analysis, which I used only through the review and
critique and direct code checks.
