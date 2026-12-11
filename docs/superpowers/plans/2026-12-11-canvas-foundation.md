# Canvas Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restructure `apps/canvas` so a new element kind is one registration, an element this build does not know is kept and shown as a placeholder, the engine calls sit behind a named boundary, and `App()` is divided along its seams, with no other behaviour change.
**Architecture:** A kind registry (`src/kinds.ts`) replaces five scattered kind tables; `model.ts` gains a typed `OpaqueShape` and every consumer learns to cope with it before `validShape` starts accepting unknown kinds; `src/engine.ts` names the existing draw/hit-test/export calls as the boundary a later Wasm engine sits behind; `App()` shrinks by extracting one seam per task into hooks and a `BoardView`.
**Tech Stack:** Preact 10.29.8, TypeScript 5.9.3, vite 7.3.7, vitest 3.2.7 (happy-dom per file), Biome lint ratchet, 2D canvas.
**Spec:** docs/superpowers/specs/2026-12-11-canvas-expansion-design.md

## Global Constraints

- Worktree `/Users/vineeth-14679/.t3/worktrees/mini-platform/canvas-expansion`, branch `feat/canvas-expansion`. Work only there. Every command below runs from that directory (the worktree root).
- At most five files per task, test files counted. One task per spec phase; every task ends at a STOP (verify, commit, wait for the owner's approval). Decision gates: 0, 7b, 9b, 19.
- No behaviour change except tolerating an unknown kind (task 7b is the only task that changes behaviour). No Labs default, bot, agent, panel, room layout, portal, SDK, host or `COLLAB_LIMITS` change. No new dependency. No Wasm.
- Room limits stay as they are: 2,000 entries (app allows `ROOM_MAX` = 1,999), 4 MiB per room, 32 KiB per entry (64 KiB for `HISTORY_ENTRY_MAX`), 50 ops per request. Undo depth 200 (`HISTORY_MAX`). Drag writes every 250 ms (`WRITE_EVERY_MS`). `MAX_TEXT` = 4000 stays in `model.ts` and is not part of the registry.
- Connectors stay boxless (D77): unknown keys pass, box fields and bad values of known keys are refused. Extension rule: existing kinds gain only additive optional top-level fields.
- `src/kinds.ts` imports only types from `src/model.ts` (no cycle). Tests import `BOX_KINDS`, `KIND_NAME`, `DEFAULT_FILL` from `model.ts` and `DEFAULT_SIZE` from `tools.ts`; those re-exports stay.
- Foundation writes no schema marker and emits no new kind. Phase S (SDK refused-entry report) is not in this plan.
- Performance gate (tasks 5, 6b, 7a, 10, 13, 14, 18): `canvas-perf.mjs`, one `--shapes N` per run at 500, 2,000, 5,000 (or the largest of 4,000/3,000/2,000 that loads, per Phase 0), `--repeats 5`; pass = median frame p50, frame p95, paint p50, paint p95 of the pan, fit and drag scenarios each no more than 10% worse than the Phase 0 median at the same size, and the idle scenario paints 0 times. One complete rerun at the failing size is allowed (A4 call 12): fail twice = fix or revert.
- Binary size: the release binary must not exceed the Phase 0 clean-build size in bytes (`BASE`). The hard limit is 26,214,400 bytes (25 MiB) and moves only on shown necessity. If Phase 0 finds `BASE` already above 26,214,400, Foundation holds at `BASE` ("no worse"). Package limits: 2 MiB each, 8 MiB total.
- Flaky tests: run the Canvas suite alone, never beside other suites. A failing file is rerun alone once; a file that passes alone in Phase 0 and fails alone later blocks. `liveboard.join.owner.test.tsx` counts as noise only if Phase 0 shows it passing alone. `canvas-big-move` (a `collab.e2e.mjs` scenario, about 1 run in 14) blocks only if it fails in each of three alone runs.
- Files over 300 lines get a separate cleanup commit (dead props, unused exports/imports, debug logs) before the first real change to them; the cleanup touches only files the task lists.
- Re-read a file before editing it. Line numbers in this plan are from the baseline commit and shift as tasks land (`App.tsx` most of all); function and type names are the anchors.
- Commit subjects: `type(canvas): imperative subject`, at most ~70 characters, with `type` one of `refactor`, `test`, `feat`, `docs`, `chore`.

## Review Focus

Five inputs a real user will meet that no phase's own tests would exercise. Each has its pinning test in the task named.

1. **A hidden element and Select all / Delete.** A newer build wrote an element of an unknown kind with no usable geometry (hidden). Ctrl/Cmd+A, the layer list and Delete must neither select, list nor delete it; the element survives untouched. Pin: `drawnOrder` unit test in task 6b; wiring in task 6h; the App-level test in task 7c (select-all, layer list, Delete, seeded through a validator override, with task 7b asserting the real `validShape` accepts the same seeds).
2. **A kind named like an `Object.prototype` member** (`"constructor"`, `"toString"`, `"__proto__"`, `"hasOwnProperty"`). Every kind lookup must treat it as unknown (name = the string, fill = the `rect` fill, not drawn from a table, no throw). Pin: `test/kinds.test.ts` in task 4, `OUTLINES` in task 5, `test/tolerant.draw.test.ts` in task 7a.
3. **A known connector attached to a placeholder box.** A connector whose end is attached to an element of an unknown kind that has a usable box must still be drawn and hit-tested, ending on the placeholder's outline. Pin: `boxesOf` case in task 6f; `Layout` + `draw` case in task 7a.
4. **Known children of an unknown container.** A shape whose `parent.id` is an element of an unknown kind (a future group) is drawn at its stored x, y as a top-level shape (the parent is not a frame, so `effectiveParents` already says `"root"`), never at NaN and never dropped. Pin: `buildTree` case in task 6b; draw case in task 7a.
5. **Moving a placeholder preserves every unknown field, nested ones included.** The written value is the whole stored value with only `x`, `y` changed; arrays and nested objects come back deep-equal; resize handles, text editing and the Inspect panel's field editors never act on it. Pin: `moveOps`/`roomOps` case in task 7b; `ReviewPanel` read-only branch in task 6d; double-click and handle cases in `test/tolerant.app.ui.test.tsx` (task 6h).

## Plan notes: splits, order, decisions

- **Spec phases kept 1:1 with these additions, all lettered:** 6d, 6e, 6f, 6g, 6h split spec phase 6c (the spec itself allows "6d, 6e and so on"). A type-check probe on a copy of this baseline (widening `Shape` with the `OpaqueShape` below, nothing else) flagged 19 `src` files and 2 test files, not the five the spec guessed. 7c is a test-only task that sits between 7a and 7b so the release point (7b) has an App-level pin. Task numbers therefore run 0, 1–5, 6a–6h, 7a, 7c, 7b, 8, 9a, 9b, 10–19 (30 tasks).
- **Moved, not changed:** the one-line widening `Shape = BoxShape | Connector | OpaqueShape` moves from spec phase 6b to task 7a. Reason: widened in 6b, the type-checker fails in 19 files, so 6b could not be "verifiable alone" or stay within five files. Tasks 6b–6h instead make every consumer compile and behave under *both* the current and the widened type (they use the guards `isKnown`, `isBox`, `isOpaque`), and 7a widens last. Tasks 6c–6h use the **probe**: apply the widening locally, list the errors in the task's files, fix them, revert the widening before commit.
- **Task 11, 14, 16, 17 drop files the spec lists** (`collab.ts`, `tools.ts`, `surface.ts`, `place.ts`) and task 10 drops `fit.ts`, task 5 drops `exportSvg.ts`; see Spec corrections. If the type-checker disagrees, add the file: each of those tasks stays at five or fewer.
- **Where the spec left a choice open and this plan decided** (the owner may overrule): the exact `OpaqueShape` definition (below); `shifted` moves a placeholder box and leaves a hidden element as the same reference; a placeholder's label is its kind name with whitespace collapsed and cut to 40 characters plus `…`; hidden elements stay in `Layout.doc` and `Layout.tree` but not in the grid index; `BoxKind` is derived from the registry (`keyof typeof KINDS`) so a registration is the only edit; the size rule compares to `BASE` in bytes and a larger binary is put to the owner at the STOP rather than failing silently.
- **Lint is already over its ratchet on this branch** (see Spec corrections). Lint pass rule in every task: `pnpm lint:biome` lists the rules that rose against `tools/lint-baseline.json`; the listed rules and their "now" counts must be identical to Phase 0's, never higher, and no rule may appear that Phase 0 did not list.
- **E2E scripts** (`canvas.e2e.mjs`, `canvas-features.e2e.mjs`) run where the spec marks e2e (5, 9b, 10, 13, 14, 15, 18) and additionally at 6h and 7b (both touch `App.tsx` behaviour).

### The `OpaqueShape` definition (used by tasks 6b and 7a)

```ts
export type OpaqueKind = string & { readonly opaque: true };
export interface OpaqueShape { kind: OpaqueKind; parent: { id: ParentId; pos: string }; [k: string]: unknown }
export type KnownShape = BoxShape | Connector;
```

### Procedures referenced by the tasks

**CHECK** (every task, step 5): run each, fix everything they report.
```
pnpm --filter @mini-app/canvas typecheck
pnpm lint:biome        # exits 1 on this baseline; compare its list with Phase 0 (see notes)
pnpm lint:style        # must print "lint-style: ok"
```

**SUITE** (tasks that change source): `pnpm --filter @mini-app/canvas test`, run alone. Expected: 0 failed (Phase 0 records the exact passed count).

**ONE(files)**: `pnpm --filter @mini-app/canvas exec vitest run <paths relative to apps/canvas>`, e.g. `test/kinds.test.ts`.

**PROBE** (tasks 6c–6h, 7a): in `apps/canvas/src/model.ts` change `export type Shape = BoxShape | Connector;` to `export type Shape = BoxShape | Connector | OpaqueShape;`, run `pnpm --filter @mini-app/canvas typecheck 2>&1 | grep -E '^(src|test)/(<files of the task, joined by |>)'`. Before the fixes it prints errors; after, nothing. Revert the line with `git checkout apps/canvas/src/model.ts` (6c–6h do not list `model.ts`, so nothing else is lost). The probe line never enters a commit before 7a.

**BUILD** (perf, e2e, size): `pnpm build && cargo build --release -p mini`. The apps are embedded in the binary at compile time (`include_dir!` in `crates/mini-host/src/apps.rs`), so any source change needs both steps before a measurement.

**PERF**: set `P=<label>` (for example `p5`), `PERF_DIR=$HOME/mini-perf/canvas-foundation`, then for each size N (500 2000 5000, or the fallback sizes Phase 0 recorded) run
```
node tools/e2e/canvas-perf.mjs --shapes $N --repeats 5 --dpr 2 --binary target/release/mini --out $PERF_DIR/$P/n$N
```
Compare `$PERF_DIR/$P/n$N/summary.txt` with `$PERF_DIR/p0/n$N/summary.txt`: frame p50, frame p95, paint p50, paint p95 for the pan, fit and drag rows; idle must paint 0 times. More than 10% worse on any figure: one complete rerun of that size into `$PERF_DIR/$P-rerun/n$N`; worse again: the task fails. Report both runs' tables at the STOP.

**SIZE**: `node tools/binary-budget.mjs --json --binary target/release/mini > $PERF_DIR/$P/budget.json`; read the binary bytes and the Canvas package bytes; pass = binary bytes ≤ `BASE` (Phase 0 `budget.json`). Report the byte delta and the Canvas package delta at the STOP.

**E2E**: `node tools/e2e/canvas.e2e.mjs --binary target/release/mini` and `node tools/e2e/canvas-features.e2e.mjs --binary target/release/mini`; both must pass (they are gate-list entries 189 and 207). Chrome comes from `CHROME_PATH`/`CHROME` or `tools/chrome-path.mjs`.

**GATE**: `tools/gate.sh --fast`, and with `--e2e --binary target/release/mini` where a task says so. Compare the PASS/FAIL list with Phase 0's; a step that failed in Phase 0 may keep failing, no other step may.

## File structure

New (`apps/canvas/src`):
- `kinds.ts`: the kind registry (name, fill, size, tool entry per kind), `BoxKind` derived from it, and the total lookups `kindName`, `defaultFillOf`, `isKnownKind`.
- `engine.ts`: type-only naming of the engine boundary (`draw`, `hitTest`, `exportSvg`, `exportScene`, `drawnBounds`, `boundsOfAll` and the types they take).
- `palette.ts`: `readPalette(el)`, the one `getComputedStyle` caller (shell side).
- `keymap.ts`: the board view's key table and its two window listeners.
- `useViewport.ts`: viewport state, zoom clamp, debounce, wheel, fit.
- `useBoardRoom.ts`: room open, `write`, `reread`, `convert`, `roomFor`, history length.
- `useEditHistory.ts`: `commit` and `travel` over the 200-step stack.
- `useDrawLoop.ts`: `paint`, `invalidate`, `moved`, `peers`, comment-pin placement, resize/theme observers.
- `usePointerInput.ts`: tool state-machine glue and pointer/double-click handlers.
- `useSurface.ts`: Labs surface sync (notes link, sticky put/separate).
- `usePins.ts`: pinned boards and place actions.
- `BoardView.tsx`: the JSX return of `App()`.

New tests (`apps/canvas/test`): `fixtures/boards.ts`, `pin.draw.test.ts`, `pin.model.test.ts`, `olderBuild.tolerant.ts`, `kinds.test.ts`, `tolerant.consumers.test.ts`, `tolerant.test.ts`, `tolerant.draw.test.ts`, `tolerant.app.ui.test.tsx`, `textMeasure.test.ts`, `engine.contract.test.ts`, `useViewport.test.tsx`, `useBoardRoom.test.tsx`, `useEditHistory.test.tsx`, `useDrawLoop.test.tsx`, `usePointerInput.test.tsx`, `keymap.test.tsx`, `useSurface.test.tsx`, `usePins.test.tsx`, `BoardView.test.tsx`.

Modified source: `model.ts` (re-exports, `OpaqueShape`, guards, widening, `validShape`), `tools.ts` (`DEFAULT_SIZE` re-export), `render.ts` (outline table, placeholder branch, `TEXT_SIZE` import, `readPalette` removed), `spatial.ts` (placeholder/hidden in `Layout`), `textLayout.ts` (`TEXT_SIZE`), `graph/measure.ts` (imports instead of copies), `graphBoard.ts`, `connectorOps.ts`, `connector.ts` (opaque-aware), `annotate.ts`, `boardBots.ts`, `review.ts`, `ReviewPanel.tsx`, `nextVersion.ts`, `useVersions.ts`, `history.ts`, `collab.ts`, `exportScope.ts`, `clip.ts`, `exportSvg.ts`, `ExportMenu.tsx`, `surface.ts`, `liveboard.ts`, `navigation.tsx` (all opaque-aware, no behaviour change before 7b), `HistoryMode.tsx` (import line), `Tidy.tsx` (`useTidyKeys`/`useSnapKeys` leave), `App.tsx` (shrinks every task).
Modified tests: `model.test.ts`, `spatial.test.ts`, `history.older.test.ts`, `palette.test.ts` (import line only), `review.ui.test.tsx` and `liveboard.join.verdicts.test.tsx` (type fixes only).
Docs: `docs/superpowers/specs/2026-12-11-canvas-expansion-design.md` (task 19: as-built record), `docs/CHANGE_REQUESTS.md` (task 19: `canvas-app` lane row).

## Tasks

### Task 0: Baseline, no code change   (spec phase 0, decision gate)
**Files:** none changed. Output: a note at `$HOME/mini-perf/canvas-foundation/p0/baseline.md` (outside the repo) plus the raw outputs beside it.
**Interfaces:** Produces the numbers every later gate compares against: `BASE` (release binary bytes), Canvas package bytes, the Canvas suite pass count, the lint-ratchet readings, the perf `summary.txt` at each size, the `canvas-big-move` failure count, the gate PASS/FAIL list.
Case: measurement only; there is nothing to test-drive.
- [ ] Step 1: Confirm the tree is clean: `git status --short` prints only `?? docs/superpowers/specs/2026-12-11-canvas-expansion-design.md` (and this plan). Set `PERF_DIR=$HOME/mini-perf/canvas-foundation`; `mkdir -p $PERF_DIR/p0`.
- [ ] Step 2: Clean build, sizes first. `pnpm build && cargo build --release -p mini` (this worktree has no `target/` and no `packages/*.minipkg`, so it is clean by construction). Then `node tools/binary-budget.mjs --json --binary target/release/mini > $PERF_DIR/p0/budget.json`. Record `BASE` = the binary's byte size and the Canvas package's byte size. State whether `BASE` ≤ 26,214,400.
- [ ] Step 3: Canvas suite alone: `pnpm --filter @mini-app/canvas test` (record passed/failed/skipped), then `pnpm --filter @mini-app/canvas exec vitest run test/liveboard.join.owner.test.tsx` alone (the spec says it failed only in a parallel run). Then `pnpm --filter @mini-app/canvas typecheck` (passes on the baseline; confirmed while writing this plan).
- [ ] Step 4: Lint readings: `pnpm lint:biome 2>&1 | tee $PERF_DIR/p0/lint.txt` and `pnpm lint:style`. On the baseline this plan was written against, `lint:biome` exits 1 with `noUnusedImports` baseline 47 now 49, `noNonNullAssertion` baseline 10610 now 10620, `useTemplate` baseline 602 now 603 (biome 15,642 diagnostics in 82 rules). Record whatever it prints; these become the lint readings every later task must not exceed.
- [ ] Step 5: Perf, one run per size: `for N in 500 2000 5000; do node tools/e2e/canvas-perf.mjs --shapes $N --repeats 5 --dpr 2 --binary target/release/mini --out $PERF_DIR/p0/n$N; done`. The script's own note says the personal driver does not enforce the 2,000-entry cap and checks that a second fresh room loads exactly N entries; if 5,000 fails to load, run 4,000, then 3,000, then 2,000, record the largest that loads, and use it in place of 5,000 in every later PERF step. Confirm each `summary.txt` shows idle painting 0 times.
- [ ] Step 6: E2E and flake rates: `node tools/e2e/canvas.e2e.mjs --binary target/release/mini`; `node tools/e2e/canvas-features.e2e.mjs --binary target/release/mini`; then three alone runs `node tools/e2e/collab.e2e.mjs --binary target/release/mini --only canvas-big-move` and count failures (spec: about 1 in 14). `tools/gate.sh --fast` once; record each step's PASS/FAIL.
- [ ] Step 7: Commit: none; nothing in the repo changed. Write the numbers into `$PERF_DIR/p0/baseline.md`.
- [ ] Step 8: STOP for approval. **Decision for the owner:** (a) accept these numbers as the Phase 0 baseline and the 10% median rule with its one-rerun clause; (b) if `BASE` > 26,214,400, "hold at no worse" (this plan's default, B8 open question 2) or recover the overage first (inserts a size-recovery phase before task 1); (c) accept the lint overage above as the lint baseline for all later tasks; (d) name who approves each stop (B8 open question 3); this plan stops after every task regardless. **Evidence put in front of them:** `budget.json` figures and `BASE` vs 26,214,400; suite counts and the alone-run result for `liveboard.join.owner.test.tsx`; the three lint rule readings; the perf tables at each size with the size actually used instead of 5,000; the `canvas-big-move` count out of 3; the gate PASS/FAIL list.

### Task 1: Step 0 cleanup of `App.tsx`   (spec phase 1)
**Files:** Modify `apps/canvas/src/App.tsx` (whole file; 1,458 lines).
**Interfaces:** none produced or consumed.
Case: pure cleanup; existing tests pin it, no new test.
- [ ] Step 1: Find dead code with the three checks that were run while writing this plan (all returned nothing for `App.tsx`): `pnpm exec biome lint --only=lint/correctness/noUnusedImports --only=lint/correctness/noUnusedVariables apps/canvas/src/App.tsx`; `grep -n 'console\.' apps/canvas/src/App.tsx`; the single export is `App`, used by `main.tsx` and every UI test. Also read the 22 `useEffect` calls and 44 `useRef` declarations for a ref that is written and never read.
- [ ] Step 2: Run `pnpm --filter @mini-app/canvas test` alone; record the pass count (the "before").
- [ ] Step 3: Remove what Step 1 found. If it found nothing, record "no-op" and skip the commit; the stop still happens.
- [ ] Step 4: Run the suite again; the pass count and the passing files must equal Step 2's.
- [ ] Step 5: CHECK.
- [ ] Step 6: Commit: `git add apps/canvas/src/App.tsx && git commit -m "chore(canvas): remove dead code from App.tsx"` (or none if a no-op).
- [ ] Step 7: STOP for approval. Report the before/after suite counts and the list removed (or the no-op).

### Task 2: Step 0 cleanup of `model.ts`, `render.ts`, `spatial.ts`, `navigation.tsx`   (spec phase 2)
**Files:** Modify `apps/canvas/src/model.ts` (462 lines), `apps/canvas/src/render.ts` (340), `apps/canvas/src/spatial.ts` (355), `apps/canvas/src/navigation.tsx` (372).
**Interfaces:** none.
Case: pure cleanup; existing tests pin it.
- [ ] Step 1: Same three checks as task 1 on the four files (Biome unused imports/variables, `console.`, exports with no importer). Measured while writing this plan: Biome reports 0 across `apps/canvas/src`; 0 `console.` calls in all four files; no export of these four is unreferenced elsewhere (exports used only inside their own file: `model.ts` `BOX_KINDS`, `LINES`, `effectiveParents`; `render.ts` `PeerMarks`; `spatial.ts` `CELL`, `LINE_SLOP`; `navigation.tsx` `MENU_SHORTCUT`, `NavigationHost`, `Navigation`). Do **not** un-export those: `BOX_KINDS` is re-exported by task 4 and the rest are type/constant surface.
- [ ] Step 2: Suite alone, record the pass count.
- [ ] Step 3: Remove what was found; if nothing, record "no-op".
- [ ] Step 4: Suite again, identical counts.
- [ ] Step 5: CHECK.
- [ ] Step 6: Commit (skip if no-op): `git add apps/canvas/src/model.ts apps/canvas/src/render.ts apps/canvas/src/spatial.ts apps/canvas/src/navigation.tsx && git commit -m "chore(canvas): remove dead code from model, render, spatial, navigation"`.
- [ ] Step 7: STOP for approval; report before/after counts.

### Task 3: Pin today   (spec phase 3, tests only)
**Files:** Create `apps/canvas/test/fixtures/boards.ts` (the `test/fixtures/` directory is new), `apps/canvas/test/pin.draw.test.ts`, `apps/canvas/test/pin.model.test.ts`, `apps/canvas/test/olderBuild.tolerant.ts` (4).
**Interfaces:**
- Consumes (exist today): `draw(g, scene, vp, size, pal)` and `Scene`, `Palette` (`render.ts:233,38,12`); `Layout` (`spatial.ts:99`); `exportSvg(doc, scope, opts)` (`exportSvg.ts:277`); `validShape`, `transact`, `roomOps` (`collab.ts:79`), `duplicateOps` (`connectorOps.ts:95`), `moveOps`; `TextMeasure` (`textLayout.ts:35`); the frozen validator pattern of `test/olderBuild.ts` (`olderValidShape`).
- Produces (`test/fixtures/boards.ts`): `allKindsDoc(): Map<ShapeId, Shape>` (one box of each of the nine kinds, ids `f:1`..`f:9`, plus connectors `f:10` (straight, rect→ellipse, arrow at the head) and `f:11` (elbow, diamond→pill)); `FIXED_PALETTE: Palette` (same shape as `pal` in `boardPicture.test.ts`); `FIXED_MEASURE: TextMeasure = { width: (t, px) => t.length * px * 0.5, ascent: 0.8, descent: 0.2 }`; `recorder(): { g: CanvasRenderingContext2D; calls: { op: string; args: unknown[] }[] }` (the Proxy recorder in `boardPicture.test.ts`, `measureText` returning `{ width: s.length * 7 }`); `sceneOf(layout: Layout, over?: Partial<Scene>): Scene`; `rect(o?: Partial<BoxShape>): BoxShape` and `connector(o?: Partial<Connector>): Connector` (defaults as in `tidy.ui.test.tsx`'s `rect`). Later tasks (7a, 9b) extend this file.
- Produces (`test/olderBuild.tolerant.ts`): `export function tolerantBaselineValidShape(id: string, value: unknown): string | null`, a verbatim copy of today's `validShape` (`model.ts:149-164`) with `validConnector`, `validMind`, `validEnd`, `BOX_ONLY` copied beside it, in the style of `olderBuild.ts`.
- [ ] Step 1: Write the tests (they describe today and must pass on the untouched baseline):
```ts
// pin.model.test.ts
it("refuses an unknown shape kind today", () => {
  expect(validShape("a:1", { kind: "sparkle", parent: { id: "root", pos: "V" } })).toBe("unknown shape kind");
});
it("keeps an unknown extra field through transact, inverse and roomOps", () => {
  const extra = { nested: [1, { a: true }], s: "x" };
  const doc = new Map([["a:1" as ShapeId, { ...rect(), futureField: extra } as Shape]]);
  const t = transact(doc, [{ op: "update", id: "a:1" as ShapeId, patch: { x: 5 } }]);
  expect((t.doc.get("a:1" as ShapeId) as any).futureField).toEqual(extra);
  expect((transact(t.doc, t.inverse).doc.get("a:1" as ShapeId) as any).futureField).toEqual(extra);
  const [op] = roomOps(doc, t.doc, ["a:1" as ShapeId]);
  expect(op).toMatchObject({ op: "set", id: "a:1", base: doc.get("a:1" as ShapeId) });
  expect((op as any).value.futureField).toEqual(extra);
});
it("duplicateOps copies the unknown field", () => { /* create op's shape.futureField toEqual(extra), x = 24 more than the source */ });
it("the frozen copy agrees with validShape on every fixture value", () => { /* for each value in allKindsDoc() plus the refused cases above: tolerantBaselineValidShape(id, v) === validShape(id, v) */ });
// pin.draw.test.ts
it("draw call log for the nine kinds and two connectors", () => {
  const { g, calls } = recorder();
  draw(g, sceneOf(new Layout(allKindsDoc())), { x: 0, y: 0, zoom: 1 }, { w: 800, h: 600, dpr: 1 }, FIXED_PALETTE);
  expect(calls).toMatchInlineSnapshot();
});
it("SVG for the board scope", () => {
  expect(exportSvg(allKindsDoc(), { kind: "board" }, { palette: FIXED_PALETTE, text: FIXED_MEASURE })).toMatchInlineSnapshot();
});
```
- [ ] Step 2: Run `pnpm --filter @mini-app/canvas exec vitest run test/pin.model.test.ts test/pin.draw.test.ts -u` once so the two inline snapshots are written from today's code; expect PASS (a characterization test: there is no red state, because it pins existing behaviour; the proof it can fail is that task 5 and 7b run it against changed code). Then run without `-u` and expect PASS with 0 snapshots written.
- [ ] Step 3: Implement the fixtures and the frozen validator (test code only; no `src` file changes).
- [ ] Step 4: `pnpm --filter @mini-app/canvas exec vitest run test/pin.model.test.ts test/pin.draw.test.ts` PASS; then SUITE.
- [ ] Step 5: CHECK.
- [ ] Step 6: Commit: `git add apps/canvas/test/fixtures/boards.ts apps/canvas/test/pin.draw.test.ts apps/canvas/test/pin.model.test.ts apps/canvas/test/olderBuild.tolerant.ts && git commit -m "test(canvas): pin draw log, SVG, unknown-field round trip and kind refusal"`.
- [ ] Step 7: STOP for approval. Report that the pins pass on the untouched baseline and show the two snapshot sizes (call count, SVG length).

### Task 4: Kind registry   (spec phase 4)
**Files:** Create `apps/canvas/src/kinds.ts`, `apps/canvas/test/kinds.test.ts`. Modify `apps/canvas/src/model.ts` (lines 10-13 kind types and tables, 94-97 `KIND_NAME`, 447-454 `DEFAULT_FILL`), `apps/canvas/src/tools.ts` (line 76 `DEFAULT_SIZE`) (4).
**Interfaces:**
- Consumes: `Fill`, `ShapeKind` types (type-only import from `./model`).
- Produces in `kinds.ts`:
```ts
export interface KindDef { name: string; fill: Fill; stroke: Fill; size: { w: number; h: number }; tool: { label: string; key: string } }
export const KINDS: { rect: KindDef; ellipse: KindDef; text: KindDef; frame: KindDef; diamond: KindDef; pill: KindDef; hexagon: KindDef; cylinder: KindDef; sticky: KindDef }; // values copied from today's tables
export type BoxKind = keyof typeof KINDS;
export const BOX_KINDS: readonly BoxKind[];                                   // registry order: rect, ellipse, text, frame, diamond, pill, hexagon, cylinder, sticky
export const KIND_NAME: Record<BoxKind | "connector", string>;               // + connector: "Connector"
export const DEFAULT_FILL: Record<BoxKind, { fill: Fill; stroke: Fill }>;
export const DEFAULT_SIZE: Record<BoxKind, { w: number; h: number }>;
export const isKnownKind: (kind: string) => kind is BoxKind | "connector";    // Object.hasOwn-based, not `in`
export const kindName: (kind: string) => string;                              // KIND_NAME for the ten known kinds, else the stored string
export const defaultFillOf: (kind: string) => { fill: Fill; stroke: Fill };  // DEFAULT_FILL for the nine box kinds, else DEFAULT_FILL.rect
```
`model.ts` re-exports `BOX_KINDS`, `KIND_NAME`, `DEFAULT_FILL` and `export type { BoxKind } from "./kinds"` (keeps `ShapeKind = BoxKind | "connector"`, `SHAPE_KINDS`); `tools.ts` re-exports `DEFAULT_SIZE` from `./kinds`. No test file's import changes.
Values (today's): names Rectangle, Ellipse, Text, Frame, Diamond, Pill, Hexagon, Cylinder, Sticky note, Connector; fills rect accent/accent, ellipse ok/ok, text none/none, frame neutral/neutral, diamond progress/progress, pill accent/accent, hexagon private/private, cylinder neutral/neutral, sticky progress/none; sizes rect 120×90, ellipse 100×100, text 200×40, frame 400×300, diamond 120×100, pill 140×56, hexagon 140×100, cylinder 100×120, sticky 160×160; tool keys v r o t f d p h y s l (select first, connector last).
- [ ] Step 1: Write `test/kinds.test.ts`:
```ts
import { BOX_KINDS, DEFAULT_FILL, KIND_NAME } from "../src/model";
import { DEFAULT_SIZE } from "../src/tools";
import { defaultFillOf, isKnownKind, kindName } from "../src/kinds";
it("keeps today's names, fills and sizes", () => {
  expect(BOX_KINDS).toEqual(["rect","ellipse","text","frame","diamond","pill","hexagon","cylinder","sticky"]);
  expect(KIND_NAME.sticky).toBe("Sticky note"); expect(KIND_NAME.connector).toBe("Connector");
  expect(DEFAULT_FILL.sticky).toEqual({ fill: "progress", stroke: "none" });
  expect(DEFAULT_SIZE.frame).toEqual({ w: 400, h: 300 });
});
it("falls back for a kind this build does not know", () => {
  expect(kindName("sparkle")).toBe("sparkle");
  expect(defaultFillOf("sparkle")).toEqual({ fill: "accent", stroke: "accent" });
});
it("treats Object.prototype names as unknown", () => {
  for (const k of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
    expect(isKnownKind(k)).toBe(false); expect(kindName(k)).toBe(k);
    expect(defaultFillOf(k)).toEqual({ fill: "accent", stroke: "accent" });
  }
});
```
- [ ] Step 2: `pnpm --filter @mini-app/canvas exec vitest run test/kinds.test.ts` → FAIL: `Failed to resolve import "../src/kinds"`.
- [ ] Step 3: Implement `src/kinds.ts` as above (move the three tables' values; `BoxKind` derived from `KINDS`), replace the tables in `model.ts` and `tools.ts` with re-exports.
- [ ] Step 4: `pnpm --filter @mini-app/canvas exec vitest run test/kinds.test.ts test/model.test.ts test/tools.test.ts test/graphBoard.test.ts test/pin.model.test.ts test/pin.draw.test.ts` PASS (the last two unchanged); then SUITE.
- [ ] Step 5: CHECK.
- [ ] Step 6: Commit: `git add apps/canvas/src/kinds.ts apps/canvas/src/model.ts apps/canvas/src/tools.ts apps/canvas/test/kinds.test.ts && git commit -m "refactor(canvas): add the kind registry, re-export the old tables"`.
- [ ] Step 7: STOP for approval. Report guard tests before/after (unchanged) and that no test file changed.

### Task 5: Registry consumers   (spec phase 5, perf gate, e2e)
**Files:** Modify `apps/canvas/src/render.ts` (the `path` switch, lines 83-109), `apps/canvas/src/App.tsx` (`TOOLS`, lines 89-95), `apps/canvas/src/kinds.ts`, `apps/canvas/test/kinds.test.ts` (4; the spec's fifth file `exportSvg.ts` needs no edit: `SHAPE_WRITERS: Record<BoxKind, ShapeWriter>` is already typed by `BoxKind`, which now derives from the registry).
**Interfaces:**
- Consumes: `KINDS`, `BoxKind`, `BOX_KINDS` (task 4).
- Produces: in `kinds.ts` `export interface ToolEntry { value: "select" | BoxKind | "connector"; label: string; key: string }` and `export const TOOL_ENTRIES: ToolEntry[]` (select, the nine kinds in registry order, connector; labels = kind names except `Select`). In `render.ts` `export type Outline = (g: CanvasRenderingContext2D, r: Rect) => void` and `export const OUTLINES: Record<BoxKind, Outline>` (the nine cases of today's switch, one entry each, `rect` being `g.rect(r.x, r.y, r.w, r.h)`); `path(g, kind, r)` does `g.beginPath()` then `Object.hasOwn(OUTLINES, kind) ? OUTLINES[kind] : OUTLINES.rect`. `App.tsx`: `const TOOLS = TOOL_ENTRIES`.
- [ ] Step 1: Extend `test/kinds.test.ts`:
```ts
it("TOOL_ENTRIES is today's toolbar", () => {
  expect(TOOL_ENTRIES.map((t) => `${t.value}:${t.label}:${t.key}`)).toEqual(
    ["select:Select:v","rect:Rectangle:r","ellipse:Ellipse:o","text:Text:t","frame:Frame:f","diamond:Diamond:d","pill:Pill:p","hexagon:Hexagon:h","cylinder:Cylinder:y","sticky:Sticky note:s","connector:Connector:l"]);
});
it("has one outline per registered kind and none for prototype names", () => {
  expect(Object.keys(OUTLINES).sort()).toEqual([...BOX_KINDS].sort());
  for (const k of ["constructor", "toString", "__proto__"]) expect(Object.hasOwn(OUTLINES, k)).toBe(false);
});
```
- [ ] Step 2: Run `pnpm --filter @mini-app/canvas exec vitest run test/kinds.test.ts` → FAIL: `TOOL_ENTRIES is not exported` / `OUTLINES is not exported` (undefined import).
- [ ] Step 3: Implement as above in `kinds.ts`, `render.ts`, `App.tsx`. Behaviour must not change: same default (`rect`) for an unknown kind.
- [ ] Step 4: ONE(`test/kinds.test.ts test/exportSvg.test.ts test/pin.draw.test.ts test/pin.model.test.ts`) PASS (pins unchanged: the draw log and SVG golden prove nothing moved); then SUITE.
- [ ] Step 5: CHECK; BUILD; E2E; PERF with `P=p5`; SIZE with `P=p5`.
- [ ] Step 6: Commit: `git add apps/canvas/src/render.ts apps/canvas/src/App.tsx apps/canvas/src/kinds.ts apps/canvas/test/kinds.test.ts && git commit -m "refactor(canvas): draw outlines and toolbar from the kind registry"`.
- [ ] Step 7: STOP for approval. Report the perf tables vs Phase 0 at each size (with any rerun), the byte delta vs `BASE`, e2e results.

### Task 6a: Tolerant consumers, text lookups   (spec phase 6a)
**Files:** Modify `apps/canvas/src/annotate.ts` (lines 28-32 `NOUN`, 41, 62, 64, 70), `apps/canvas/src/boardBots.ts` (line 212), `apps/canvas/src/review.ts` (lines 14, 23), `apps/canvas/src/ReviewPanel.tsx` (line 105). Create `apps/canvas/test/tolerant.consumers.test.ts` (5). Cleanup commit first on `boardBots.ts` (499 lines) and `ReviewPanel.tsx` (422): the three checks of task 1, separate commit, skip if nothing found.
**Interfaces:**
- Consumes: `kindName(kind: string): string` (task 4).
- Produces: nothing exported except behaviour: `annotate.ts` gets a local `const nounOf = (kind: string): string => (Object.hasOwn(NOUN, kind) ? NOUN[kind as ShapeKind] : "shape")`; `KIND_NAME[...]` reads become `kindName(...)`; `review.ts` keeps exporting `KIND_LABEL: Record<ShapeKind, string>` (tests import it) but `shapeName` reads `kindName(s.kind)`; `boardBots.ts` `frameBoard` and `ReviewPanel.tsx` read `kindName(...)`.
- [ ] Step 1: Write `tolerant.consumers.test.ts` (opaque inputs are hand-built and cast, as no opaque element can exist yet):
```ts
const unk = (o: object = {}) => ({ kind: "sparkle", ...o }) as never;
it("annotate names an unknown kind by its stored string", () => {
  expect(shapeLabel(unk())).toBe("sparkle");
  expect(targetPhrase({ label: "sparkle", kind: "sparkle" as ShapeKind })).toBe("a shape");
  expect(shapeDetails({ shape: "a:1" as ShapeId, label: "sparkle", kind: "sparkle" as ShapeKind, rect: { x: 1, y: 2, w: 3, h: 4 } })).toContain('sparkle "sparkle" at x 1, y 2, 3 × 4');
});
it("review names an unknown kind", () => { expect(shapeName(unk())).toBe("sparkle"); });
it("frameBoard pins an unknown-kind shape by its stored string", () => { /* frame f:1 holding unknown shape u:1 with x,y,w,h; frameBoard(layout, "f:1", "u:1")?.pinned === "sparkle" */ });
```
- [ ] Step 2: ONE(`test/tolerant.consumers.test.ts`) → FAIL: `expected undefined to be 'sparkle'` (the `KIND_NAME[...]` read returns `undefined`) and `NOUN["sparkle"]` renders `a undefined`.
- [ ] Step 3: Implement the changes above. No other logic edits.
- [ ] Step 4: ONE(`test/tolerant.consumers.test.ts test/kinds.test.ts test/annotate.test.ts test/annotate.ui.test.tsx test/boardBots.test.ts test/boardBots.ui.test.tsx test/review.test.ts test/review.ui.test.tsx`) PASS; the six existing files unchanged.
- [ ] Step 5: CHECK. (ReviewPanel line 105 has no unit test; `review.ui.test.tsx` covers the known-kind path.)
- [ ] Step 6: Commit: `git add apps/canvas/src/annotate.ts apps/canvas/src/boardBots.ts apps/canvas/src/review.ts apps/canvas/src/ReviewPanel.tsx apps/canvas/test/tolerant.consumers.test.ts && git commit -m "refactor(canvas): name unknown kinds through kindName in annotate, bots, review"`.
- [ ] Step 7: STOP for approval.

### Task 6b: Opaque type and the known consumers   (spec phase 6b, perf gate)
**Files:** Modify `apps/canvas/src/model.ts` (line 87 `Shape`; 89 `isBox`; `shifted` 352; `moveOps` 402), `apps/canvas/src/graphBoard.ts` (lines 21, 38, 43-44), `apps/canvas/src/connectorOps.ts` (`duplicateOps` 95-125). Create `apps/canvas/test/tolerant.test.ts` (4). Cleanup commit first on `graphBoard.ts` (421 lines).
**Interfaces:**
- Consumes: `isKnownKind`, `defaultFillOf` (task 4). `effectiveParents` (`model.ts:266`) already maps a missing or non-frame parent to `"root"`: it needs no change, only the pin below.
- Produces in `model.ts` (`Shape` itself is **not** widened here; see Plan notes):
```ts
export type OpaqueKind = string & { readonly opaque: true };
export interface OpaqueShape { kind: OpaqueKind; parent: { id: ParentId; pos: string }; [k: string]: unknown }
export type KnownShape = BoxShape | Connector;
export const isKnown: (s: { kind: string } | undefined) => s is KnownShape;        // isKnownKind(s.kind)
export const isBox: (s: { kind: string } | undefined) => s is BoxShape;            // known box kinds only: BOX_KINDS Set lookup
export const isOpaque: (s: { kind: string } | undefined) => s is OpaqueShape;      // !isKnownKind(s.kind)
export const isPlaceholderBox: (s: { kind: string } | undefined) => s is OpaqueShape; // opaque, x y w h finite, w >= 0, h >= 0, rot finite if present
export const isDrawn: (s: { kind: string } | undefined) => boolean;                // !isOpaque(s) || isPlaceholderBox(s)
export function drawnOrder(doc: Doc, tree: Tree): ShapeId[];                       // tree.order filtered by isDrawn(doc.get(id))
export const textOf: (s: { kind: string } | undefined) => string | undefined;      // s.text for a known shape, undefined for an opaque one
```
`shifted` moves a placeholder box (new object with x, y adjusted) and returns a hidden opaque element as the same reference; `moveOps` emits `update` ops for placeholder boxes like boxes (`patch: { x, y }`) and no op for a hidden one; `duplicateOps` copies an opaque element whole (`{ ...at, parent: home }`, unknown fields included); `graphBoard.ts` `colorOfBox` and line 38 use `defaultFillOf(kind)` instead of `DEFAULT_FILL[kind]` (removes the `TypeError`).
- [ ] Step 1: Write `test/tolerant.test.ts` (hand-built opaque docs, cast to `Shape`):
```ts
const OP = (o: Record<string, unknown> = {}) => ({ kind: "sparkle", parent: { id: "root", pos: "V" }, ...o }) as unknown as Shape;
it("isBox is true for the nine kinds only", () => {
  expect(isBox(rect())).toBe(true); expect(isBox(OP({ x: 0, y: 0, w: 10, h: 10 }))).toBe(false); expect(isBox(connector())).toBe(false);
});
it("classifies placeholder box vs hidden", () => {
  expect(isPlaceholderBox(OP({ x: 1, y: 2, w: 3, h: 4 }))).toBe(true);
  for (const bad of [{ x: 1, y: 2, w: 3 }, { x: NaN, y: 2, w: 3, h: 4 }, { x: 1, y: 2, w: -3, h: 4 }, { x: 1, y: 2, w: 3, h: 4, rot: Infinity }]) expect(isPlaceholderBox(OP(bad))).toBe(false);
  expect(isDrawn(OP())).toBe(false); expect(isDrawn(OP({ x: 1, y: 2, w: 3, h: 4 }))).toBe(true); expect(isDrawn(rect())).toBe(true);
});
it("drawnOrder leaves hidden elements out and keeps them in the doc", () => { /* doc: rect a:1, hidden OP b:1, placeholder c:1 -> drawnOrder(doc, buildTree(doc)) === ["a:1","c:1"]; doc.has("b:1") */ });
it("shifted moves a placeholder and leaves a hidden element alone", () => {
  const ph = OP({ x: 10, y: 20, w: 30, h: 40, extra: { a: [1] } });
  expect(shifted(ph, { x: 5, y: 6 })).toEqual({ ...(ph as object), x: 15, y: 26 });
  const hidden = OP({ extra: 1 }); expect(shifted(hidden, { x: 5, y: 6 })).toBe(hidden);
});
it("moveOps moves a placeholder with only x and y in the patch", () => { /* Layout over {c:1: placeholder 10,20,30,40}; moveOps(layout, ["c:1"], 24, 24, false) toEqual [{ op: "update", id: "c:1", patch: { x: 34, y: 44 } }] */ });
it("duplicateOps copies an opaque element whole", () => { /* create op's shape toEqual { ...ph, x: 34, y: 44, parent: { id: "root", pos: expect.any(String) } } */ });
it("colorOfBox no longer throws for an unknown kind", () => {
  expect(() => colorOfBox({ kind: "sparkle", fill: "accent" } as never)).not.toThrow();
  expect(colorOfBox({ kind: "sparkle", fill: "accent" } as never)).toBeUndefined();
});
it("a child of an unknown container, or of a missing frame, is top level", () => {
  const doc = new Map([["u:1", OP({ x: 0, y: 0, w: 50, h: 50 })], ["k:1", rect({ parent: { id: "u:1", pos: "V" } })], ["k:2", rect({ parent: { id: "gone:1", pos: "W" } })]]) as Doc;
  expect(buildTree(doc).parents.get("k:1" as ShapeId)).toBe("root"); expect(buildTree(doc).parents.get("k:2" as ShapeId)).toBe("root");
});
```
- [ ] Step 2: ONE(`test/tolerant.test.ts`) → FAIL: `isPlaceholderBox is not a function` (names not exported), and `colorOfBox` TypeError `Cannot read properties of undefined (reading 'fill')`.
- [ ] Step 3: Implement the signatures above in `model.ts`, `graphBoard.ts`, `connectorOps.ts`. `isBox` stays a type guard with the same call shape, so no caller changes; run the type-check to confirm.
- [ ] Step 4: ONE(`test/tolerant.test.ts test/model.test.ts test/graphBoard.test.ts test/duplicate.test.ts test/connector.test.ts test/pin.model.test.ts test/pin.draw.test.ts`) PASS; SUITE.
- [ ] Step 5: CHECK; BUILD; PERF with `P=p6b` (`isBox` is called per shape); SIZE with `P=p6b`.
- [ ] Step 6: Commit: `git add apps/canvas/src/model.ts apps/canvas/src/graphBoard.ts apps/canvas/src/connectorOps.ts apps/canvas/test/tolerant.test.ts && git commit -m "refactor(canvas): add OpaqueShape and its guards; copy and move opaque whole"`.
- [ ] Step 7: STOP for approval. Perf vs Phase 0, byte delta, and the note that `Shape` is not yet widened.

### Task 6c: Consumers the type-checker flags, batch 1   (spec phase 6c)
**Files:** Modify `apps/canvas/src/annotate.ts`, `apps/canvas/src/boardBots.ts`, `apps/canvas/src/review.ts`, `apps/canvas/test/tolerant.consumers.test.ts` (4).
**Interfaces:** Consumes `KnownShape`, `isKnown`, `isBox`, `isOpaque`, `textOf` (task 6b). Produces: the three files compile and behave identically under the widened `Shape`; the rule for all of tasks 6c–6h: **a reader that describes a shape in words or numbers (labels, bot views, agent text, diffs) treats an opaque element as absent; an operation that copies or restores carries it whole.** Parameter types written `Pick<Shape, "kind" | "text">` become `Pick<KnownShape, "kind" | "text">`, and each flagged `.text`/`.x`/`.w` access is narrowed with `isKnown`/`isBox`.
Case: behaviour-neutral compile fix; the existing files below pin it. The red state is the PROBE.
- [ ] Step 1: Apply PROBE for files `annotate|boardBots|review`. Expect errors (the plan's probe saw 5 in `annotate.ts`, 3 in `boardBots.ts`, 2 in `review.ts`). Add to `tolerant.consumers.test.ts`: `shapeLabel`, `target` and `frameBoard` given a placeholder-shaped opaque element return no `text` and never read `.w`/`.h` as NaN (`target("a:1", unk({ text: 42 }), bounds).text` is `undefined`).
- [ ] Step 2: ONE(`test/tolerant.consumers.test.ts`) → FAIL on the new case (`expected '42'…` / a `trim is not a function` TypeError on the non-string `text`).
- [ ] Step 3: Narrow every flagged site as described; revert the probe line (`git checkout apps/canvas/src/model.ts`).
- [ ] Step 4: ONE(`test/tolerant.consumers.test.ts test/annotate.test.ts test/annotate.ui.test.tsx test/boardBots.test.ts test/boardBots.ui.test.tsx test/review.test.ts`) PASS. Re-apply PROBE: no errors in the three files; revert again.
- [ ] Step 5: CHECK; SUITE.
- [ ] Step 6: Commit: `git add apps/canvas/src/annotate.ts apps/canvas/src/boardBots.ts apps/canvas/src/review.ts apps/canvas/test/tolerant.consumers.test.ts && git commit -m "refactor(canvas): make annotate, bots and review opaque-safe"`.
- [ ] Step 7: STOP for approval; report the probe's before/after error counts for these files.

### Task 6d: Batch 2 (Inspect panel, version diffs)   (spec phase 6c, continued)
**Files:** Modify `apps/canvas/src/ReviewPanel.tsx`, `apps/canvas/test/review.ui.test.tsx` (type fix only, probe error at line 247), `apps/canvas/src/nextVersion.ts`, `apps/canvas/src/useVersions.ts`, `apps/canvas/test/tolerant.consumers.test.ts` (5).
**Interfaces:** same rule as 6c. `ReviewPanel` renders the Inspect panel's field editors (number fields, text, colours) only when the one selected shape passes `isKnown`; for an opaque element it shows its `kindName` and nothing editable (an opaque element is never edited, B4 read rule 5). `nextVersion.ts` skips opaque elements when it describes what changed (probe: 5 errors there).
Case: behaviour-neutral for known kinds; the red state is the PROBE.
- [ ] Step 1: PROBE for `ReviewPanel|review.ui|nextVersion|useVersions`; add to `tolerant.consumers.test.ts`: `pieces(doc, buildTree(doc), "f:1")` (`nextVersion.ts:52`) for a frame holding one known rect and one opaque element returns exactly one piece (the rect), and `frameLabel(unk())` is `"Frame"` without throwing.
- [ ] Step 2: ONE(`test/tolerant.consumers.test.ts`) → FAIL (`NaN` or `undefined` in the summary).
- [ ] Step 3: Narrow the flagged sites; implement the read-only Inspect branch; revert the probe line.
- [ ] Step 4: ONE(`test/tolerant.consumers.test.ts test/review.ui.test.tsx test/nextVersion.test.ts test/nextVersion.ui.test.tsx`) PASS; PROBE again: clean; revert.
- [ ] Step 5: CHECK; SUITE.
- [ ] Step 6: Commit: `git add apps/canvas/src/ReviewPanel.tsx apps/canvas/test/review.ui.test.tsx apps/canvas/src/nextVersion.ts apps/canvas/src/useVersions.ts apps/canvas/test/tolerant.consumers.test.ts && git commit -m "refactor(canvas): make the Inspect panel and version diffs opaque-safe"`.
- [ ] Step 7: STOP for approval.

### Task 6e: Batch 3 (history, room read, export scope, clip)   (spec phase 6c, continued)
**Files:** Modify `apps/canvas/src/history.ts`, `apps/canvas/src/collab.ts`, `apps/canvas/src/exportScope.ts`, `apps/canvas/src/clip.ts`, `apps/canvas/test/tolerant.consumers.test.ts` (5). Cleanup commit first on `history.ts` (558 lines).
**Interfaces:** same rule. Carry-whole sites (`readRoom`/`roomOps` in `collab.ts`, history restore in `history.ts`) must keep the opaque value untouched; describe-sites (history labels, `exportScope.ts` bounds) skip it. `exportScope.ts` `drawnBounds`/`exportScene` give an opaque element no bounds (placeholders are never exported, B4 read rule 5). `readRoom` never converts an opaque element (it is never put in `stale`) and gives it a world matrix only when `isPlaceholderBox`, so the legacy-coordinates path never writes `x`/`y` into one.
- [ ] Step 1: PROBE for `history|collab|exportScope|clip`; add cases: `exportScene(doc, { kind: "board" }, FIXED_MEASURE)` for a doc of one rect plus one opaque element returns a scene whose ids are exactly the rect's; `readRoom` over entries containing an opaque value returns it in `doc` unchanged (deep equality with the entry value), `stale.size` stays 0 for a frame child that is opaque, and the result has no `NaN` anywhere (`JSON.stringify` of the placeholder equals the entry's).
- [ ] Step 2: ONE(`test/tolerant.consumers.test.ts`) → FAIL (`exportScene` includes the opaque id or yields `NaN` bounds).
- [ ] Step 3: Fix flagged sites; revert the probe line.
- [ ] Step 4: ONE(`test/tolerant.consumers.test.ts test/history.test.ts test/history.ui.test.tsx test/history.older.test.ts test/collab.test.ts test/exportScope.test.ts test/clip.test.ts test/pin.draw.test.ts`) PASS; PROBE clean; revert.
- [ ] Step 5: CHECK; SUITE.
- [ ] Step 6: Commit: `git add apps/canvas/src/history.ts apps/canvas/src/collab.ts apps/canvas/src/exportScope.ts apps/canvas/src/clip.ts apps/canvas/test/tolerant.consumers.test.ts && git commit -m "refactor(canvas): make history, room read, export scope and clip opaque-safe"`.
- [ ] Step 7: STOP for approval.

### Task 6f: Batch 4 (SVG, export menu, surface, connector ends)   (spec phase 6c, continued)
**Files:** Modify `apps/canvas/src/exportSvg.ts`, `apps/canvas/src/ExportMenu.tsx`, `apps/canvas/src/surface.ts`, `apps/canvas/src/connector.ts` (lines 181-188 `boxesOf`, `connectable`), `apps/canvas/test/tolerant.consumers.test.ts` (5).
**Interfaces:** same rule. `connector.ts` `boxesOf(doc, transform)(id)` returns `{ shape, m }` when `isBox(shape) || isPlaceholderBox(shape)` and a transform exists (so a connector may end on a placeholder), and `undefined` for a hidden opaque element; the check at line 188 (`[c.from, c.to].every(e => !attached(e) || isBox(doc.get(e.shape)))`) accepts the same set. `BoxAt` stays typed with `BoxShape`; the placeholder is passed as `BoxShape`-shaped (cast once, inside `boxesOf`, documented by a comment).
- [ ] Step 1: PROBE for `exportSvg|ExportMenu|surface|connector`; add to `tolerant.consumers.test.ts`: `boxesOf(doc, () => IDENTITY)("c:1")` returns a box for a placeholder (`{x:10,y:20,w:30,h:40}`), `undefined` for a hidden one, a box for a rect; and `connectorPath` between a rect and a placeholder is non-null (review focus 3).
- [ ] Step 2: ONE(`test/tolerant.consumers.test.ts`) → FAIL: `expected undefined to be defined` for the placeholder case.
- [ ] Step 3: Implement; fix flagged sites in the other three files; revert the probe line.
- [ ] Step 4: ONE(`test/tolerant.consumers.test.ts test/exportSvg.test.ts test/exportMenu.ui.test.tsx test/surface.test.ts test/surface.ui.test.tsx test/connector.test.ts test/connector.ui.test.tsx test/pin.draw.test.ts`) PASS; PROBE clean; revert.
- [ ] Step 5: CHECK; SUITE.
- [ ] Step 6: Commit: `git add apps/canvas/src/exportSvg.ts apps/canvas/src/ExportMenu.tsx apps/canvas/src/surface.ts apps/canvas/src/connector.ts apps/canvas/test/tolerant.consumers.test.ts && git commit -m "refactor(canvas): make SVG, export menu, surface and connector ends opaque-safe"`.
- [ ] Step 7: STOP for approval.

### Task 6g: Batch 5 (live board)   (spec phase 6c, continued)
**Files:** Modify `apps/canvas/src/liveboard.ts`, `apps/canvas/test/liveboard.join.verdicts.test.tsx` (type fix only: probe errors at lines 60-66 read `.x`, `.y`, `.w` off a `Shape`), `apps/canvas/test/tolerant.consumers.test.ts` (3). Cleanup commit first on `liveboard.ts` (846 lines).
**Interfaces:** same rule, with one exception: `topRects` includes placeholder boxes (they occupy space) and skips hidden elements; `sumOf` of an opaque element hashes its `kind` and `parent` only. The other flagged sites narrow with `isKnown` (`liveboard.ts` has 21 `isBox` uses and 13 kind comparisons; most compile unchanged because `isBox` is known-only). In the verdicts test, replace `s.kind === "connector"` guards with `!isBox(s)`.
- [ ] Step 1: PROBE for `liveboard|liveboard.join.verdicts`; add cases: `topRects(doc, tree)` (`liveboard.ts:268`) over a rect, a placeholder box and a hidden opaque element returns two rects (new agent content must not land on a placeholder; the hidden one has no rect), and `sumOf(opaque)` (`:218`) returns a number without throwing.
- [ ] Step 2: ONE(`test/tolerant.consumers.test.ts`) → FAIL (`expected 2 to be 1`).
- [ ] Step 3: Fix sites; revert probe line.
- [ ] Step 4: ONE(`test/tolerant.consumers.test.ts test/liveboard.test.ts test/liveboard.contract.test.ts test/liveboard.frames.test.ts test/liveboard.join.verdicts.test.tsx test/liveboard.ui.test.tsx`) PASS; then SUITE alone (twelve liveboard files in all); PROBE clean; revert.
- [ ] Step 5: CHECK.
- [ ] Step 6: Commit: `git add apps/canvas/src/liveboard.ts apps/canvas/test/liveboard.join.verdicts.test.tsx apps/canvas/test/tolerant.consumers.test.ts && git commit -m "refactor(canvas): make the live board opaque-safe"`.
- [ ] Step 7: STOP for approval.

### Task 6h: Batch 6 (App and navigation), App-level pins   (spec phase 6c, continued; e2e)
**Files:** Modify `apps/canvas/src/App.tsx` (probe: 7 errors; select-all at the key handler `mod && k === "a"`, layer list `order` at line 1018 and its map at ~1406, `onDblClick` at 698), `apps/canvas/src/navigation.tsx` (`selectAll` at line 202; probe: 1 error). Create `apps/canvas/test/tolerant.app.ui.test.tsx`. Modify `apps/canvas/test/tolerant.consumers.test.ts` (4).
**Interfaces:** Consumes `drawnOrder`, `isKnown`, `isBox`, `isPlaceholderBox` (6b). Select-all (`Ctrl/Cmd+A` and the navigation command `selectAll`) selects `drawnOrder(doc, tree)`; the layer list renders `[...drawnOrder(...)].reverse()`; `onDblClick` starts a text edit only when `isKnown(doc.get(hit))` and the kind is not `frame`; `handleUnder` already refuses non-`isBox` shapes (no resize handles for a placeholder).
- [ ] Step 1: Write `tolerant.app.ui.test.tsx` (mount `<App/>` as `tidy.ui.test.tsx` does: SDK personal room over a fake kv, `// @vitest-environment happy-dom`; seed through a fake `mini.collab.room` whose options are replaced by `validate: () => null`, simulating the build after 7b). This task seeds only what the code can already draw, a rect and a placeholder box; task 7c adds the hidden element after 7a makes `Layout` safe for it:
```ts
const SEED = { "a:1": rect(), "p:1": { kind: "sparkle", parent: { id: "root", pos: "X" }, x: 200, y: 0, w: 80, h: 40, future: { k: [1] } } };
it("double-click on a placeholder opens no text editor", () => { /* dblclick at its centre: container.querySelector("textarea, input[type=text]") is null */ });
it("a selected placeholder has no resize handle: dragging its corner leaves w and h alone", () => { /* room entry p:1 still w 80, h 40 and future toEqual { k: [1] } */ });
it("Ctrl+A then Delete removes the rect and the placeholder", () => { /* room entries empty */ });
```
Add to `tolerant.consumers.test.ts`: `drawnOrder`-backed `selectAll` from `navigation.tsx` returns only drawn ids (a doc of rect + placeholder returns both).
- [ ] Step 2: ONE(`test/tolerant.app.ui.test.tsx test/tolerant.consumers.test.ts`) → FAIL on the double-click case: a text editor opened (`expected null, received <textarea>`). The other two cases pin behaviour that already holds (`handleUnder` refuses non-`isBox`; select-all takes every id).
- [ ] Step 3: Implement the wiring above in `App.tsx` and `navigation.tsx`. PROBE for `App|navigation`: fix the remaining flagged sites; revert the probe line.
- [ ] Step 4: ONE(`test/tolerant.app.ui.test.tsx test/tolerant.consumers.test.ts test/navigation.ui.test.tsx test/navigation.test.ts test/tidy.ui.test.tsx test/surface.ui.test.tsx`) PASS; SUITE.
- [ ] Step 5: CHECK; BUILD; E2E.
- [ ] Step 6: Commit: `git add apps/canvas/src/App.tsx apps/canvas/src/navigation.tsx apps/canvas/test/tolerant.app.ui.test.tsx apps/canvas/test/tolerant.consumers.test.ts && git commit -m "refactor(canvas): select-all, layer list and double-click skip hidden opaque elements"`.
- [ ] Step 7: STOP for approval; report PROBE errors left (must be only in `model.ts`, `render.ts`, `spatial.ts`, the files task 7a owns). If the probe shows any other file, add a task 6i for it before 7a.

### Task 7a: Tolerant draw and hit-test   (spec phase 7a, perf gate)
**Files:** Modify `apps/canvas/src/model.ts` (line 87 only, plus any `model.ts` error the PROBE still reports), `apps/canvas/src/render.ts`, `apps/canvas/src/spatial.ts`, `apps/canvas/test/spatial.test.ts` (extended). Create `apps/canvas/test/tolerant.draw.test.ts` (5). Everything else was made compile-clean in 6b–6h; if the PROBE (Step 1) reports any other file, stop and add task 6i for it first.
**Interfaces:**
- Consumes: `OpaqueShape`, `isOpaque`, `isPlaceholderBox`, `isDrawn`, `isKnown` (6b); `kindName` (4); `LINE_DASH = [4, 3]` and `TEXT_SIZE` (`render.ts`); the fixtures of task 3.
- Produces: `model.ts`: `export type Shape = BoxShape | Connector | OpaqueShape;`. `render.ts`: `draw` gives a placeholder box a labelled outline: `setLineDash(LINE_DASH)`, an outline stroke in `pal.muted`, no fill, and a single `fillText` of `placeholderLabel(kind)` in `pal.muted` at `TEXT_SIZE` inset at its top-left; no resize handles when the selected element is opaque. `export function placeholderLabel(kind: string): string`: `kindName(kind)` with runs of whitespace and control characters collapsed to one space, trimmed, cut to 40 characters plus `…` when longer. `spatial.ts`: `Layout` puts a placeholder box in `world`, `box` and the grid index like a box (identity turn, `rot` honoured if finite) and keeps a hidden opaque element in `doc` and `tree` but in none of `world`, `box`, `index`; so `bounds`, `transform`, `seen`, `hitTest` and `boxAt` never return it, and `space(parentId)` for an opaque parent is `IDENTITY` (already the fallback).
- [ ] Step 1: Apply PROBE (all files); expect errors only in `render.ts` and `spatial.ts` (the probe saw 3 and 17) and possibly `model.ts`. Write `tolerant.draw.test.ts`:
```ts
const PH = { kind: "sparkle", parent: { id: "root", pos: "X" }, x: 200, y: 0, w: 80, h: 40, future: { k: [1] } };
const HID = { kind: "sparkle", parent: { id: "root", pos: "Y" }, future: true };
it("draws a placeholder as a dashed labelled outline and nothing else", () => {
  const { g, calls } = recorder();
  draw(g, sceneOf(new Layout(new Map([["p:1", PH]]) as Doc)), { x: 0, y: 0, zoom: 1 }, { w: 800, h: 600, dpr: 1 }, FIXED_PALETTE);
  expect(calls.filter((c) => c.op === "fillText").map((c) => c.args[0])).toEqual(["sparkle"]);
  expect(calls.some((c) => c.op === "setLineDash" && JSON.stringify(c.args[0]) === "[4,3]")).toBe(true);
  expect(calls.some((c) => c.op === "fill")).toBe(false);
});
it("a hidden element is not drawn, indexed, bounded or hit", () => {
  const layout = new Layout(new Map([["h:1", HID], ["a:1", rect()]]) as Doc);
  expect(layout.bounds("h:1" as ShapeId)).toBeUndefined();
  expect(layout.seen({ x: -1e6, y: -1e6, w: 2e6, h: 2e6 })).toEqual(["a:1"]);
  expect(hitTest(layout, 0, 0, 1e6)).not.toBe("h:1");
  expect(layout.doc.has("h:1" as ShapeId)).toBe(true);
});
it("placeholderLabel is one short line and never a table lookup", () => {
  expect(placeholderLabel("x".repeat(5000))).toBe(`${"x".repeat(40)}…`);
  expect(placeholderLabel("a\n\t b")).toBe("a b");
  for (const k of ["constructor", "toString", "__proto__"]) expect(placeholderLabel(k)).toBe(k);
});
it("a known child of an unknown container is drawn at its stored place, top level", () => {
  const doc = new Map([["u:1", PH], ["k:1", rect({ parent: { id: "u:1", pos: "V" }, x: 5, y: 6 })]]) as Doc;
  expect(new Layout(doc).bounds("k:1" as ShapeId)).toMatchObject({ x: 5, y: 6 });
});
it("a connector attached to a placeholder is drawn and hit", () => {
  const doc = new Map([["r:1", rect({ x: 0, y: 0, w: 100, h: 50 })], ["p:1", PH], ["c:1", connector({ from: { shape: "r:1", side: "auto" }, to: { shape: "p:1", side: "auto" } })]]) as Doc;
  const layout = new Layout(doc);
  expect(layout.path("c:1" as ShapeId)).toBeDefined();
  expect(hitTest(layout, 150, 25, 4)).toBe("c:1");
});
it("export skips a placeholder and does not throw", () => { expect(exportSvg(new Map([["p:1", PH], ["a:1", rect()]]) as Doc, { kind: "board" }, { palette: FIXED_PALETTE, text: FIXED_MEASURE })).not.toContain("sparkle"); });
```
Extend `test/spatial.test.ts` with: a doc of 2,000 boxes plus one hidden opaque element builds a `Layout` whose `index.query` of the whole plane returns 2,000 ids.
- [ ] Step 2: ONE(`test/tolerant.draw.test.ts test/spatial.test.ts`) → FAIL: `placeholderLabel is not a function` (import) and, for a Layout holding the hidden element, `TypeError`/`NaN` bounds.
- [ ] Step 3: Implement the signatures above. Remove the PROBE line's temporary status: the widening is now permanent in `model.ts`.
- [ ] Step 4: ONE(`test/tolerant.draw.test.ts test/spatial.test.ts test/exportSvg.test.ts test/pin.draw.test.ts test/pin.model.test.ts`) PASS (pins unchanged); `pnpm --filter @mini-app/canvas typecheck` clean with the widening in place; then SUITE.
- [ ] Step 5: CHECK; BUILD; PERF with `P=p7a`; SIZE with `P=p7a`.
- [ ] Step 6: Commit: `git add apps/canvas/src/model.ts apps/canvas/src/render.ts apps/canvas/src/spatial.ts apps/canvas/test/tolerant.draw.test.ts apps/canvas/test/spatial.test.ts && git commit -m "feat(canvas): draw and hit-test placeholder boxes; widen Shape with OpaqueShape"`.
- [ ] Step 7: STOP for approval. Perf vs Phase 0, byte delta. No opaque element can reach a room yet: `validShape` still refuses them.

### Task 7c: App-level pins for hidden and placeholder elements   (added; runs between 7a and 7b)
**Files:** Modify `apps/canvas/test/fixtures/boards.ts` (extended), `apps/canvas/test/tolerant.app.ui.test.tsx` (2).
**Interfaces:** Produces in `fixtures/boards.ts`: `export const OPAQUE_SEED: Record<string, unknown>` = `{ "a:1": rect(), "h:1": { kind: "sparkle", parent: { id: "root", pos: "W" } }, "p:1": { kind: "sparkle", parent: { id: "root", pos: "X" }, x: 200, y: 0, w: 80, h: 40, future: { k: [1] } } }`; task 7b asserts the real `validShape` accepts each entry. Test-only task; the code under test exists after 7a.
- [ ] Step 1: Extend `tolerant.app.ui.test.tsx` to seed `OPAQUE_SEED` (validator override as in 6h):
```ts
it("Ctrl+A then Delete removes the rect and the placeholder and keeps the hidden element untouched", () => { /* room entries: only "h:1", deep-equal to its seed */ });
it("the layer list shows two rows, not three", () => { /* rect and placeholder */ });
it("the aria-label counts what is on the board", () => { /* "Canvas with 3 shapes": the count is the room's entries, hidden included; assert it, do not change it */ });
it("fit to board frames the rect and placeholder only", () => { /* viewport after fit equals the fit for bounds of a:1 and p:1 */ });
```
- [ ] Step 2: ONE(`test/tolerant.app.ui.test.tsx`) → expected PASS now (7a and 6h made the code right). If a case fails, the failing line names the consumer missed in 6c–6h: fix it there (it is the owner of that file's task; add task 6i), do not patch it here.
- [ ] Step 3: Nothing to implement (test-only).
- [ ] Step 4: ONE(`test/tolerant.app.ui.test.tsx test/tolerant.draw.test.ts`) PASS; SUITE.
- [ ] Step 5: CHECK.
- [ ] Step 6: Commit: `git add apps/canvas/test/fixtures/boards.ts apps/canvas/test/tolerant.app.ui.test.tsx && git commit -m "test(canvas): pin select-all, layers and delete against hidden elements"`.
- [ ] Step 7: STOP for approval.

### Task 7b: Tolerant model   (spec phase 7b, decision gate, release point, e2e)
**Files:** Modify `apps/canvas/src/model.ts` (`validShape`, lines 149-164), `apps/canvas/test/model.test.ts` (gains cases only), `apps/canvas/test/pin.model.test.ts` (the one flip), `apps/canvas/test/tolerant.test.ts` (extended), `apps/canvas/test/history.older.test.ts` (existing; extended) (5).
**Interfaces:** Consumes everything above and `tolerantBaselineValidShape` (task 3). Produces: `validShape(id, value)` accepts a well-formed envelope with a string, non-empty `kind` this build does not know: an object, `isShapeId(id)`, `parent` = `{ id: "root" | ShapeId, pos: validPos }`. Everything else it refused before, it refuses with the same message (a missing or non-string `kind` keeps `"unknown shape kind"`). Known kinds keep every check; connectors keep D77.
- [ ] Step 1: Write the tests.
```ts
// pin.model.test.ts: the flip
it("accepts an unknown kind with a good envelope", () => { expect(validShape("a:1", { kind: "sparkle", parent: { id: "root", pos: "V" } })).toBeNull(); });
// model.test.ts (new cases)
it.each([null, [], "x", {}, { kind: 5, parent: ok }, { kind: "", parent: ok }, { kind: "sparkle" }, { kind: "sparkle", parent: { id: "bad id", pos: "V" } }, { kind: "sparkle", parent: { id: "root", pos: "" } }])("still refuses %j", (v) => { expect(validShape("a:1", v)).not.toBeNull(); });
it("known kinds keep every check", () => { /* every fixture value of allKindsDoc() and every refused value in pin.model.test.ts: validShape(id, v) === tolerantBaselineValidShape(id, v) */ });
// tolerant.test.ts (extended)
it("the real validShape accepts the seeds the App test uses", () => { for (const [id, v] of Object.entries(OPAQUE_SEED)) expect(validShape(id, v)).toBeNull(); });
it("moving a placeholder keeps every unknown field byte-identical", () => {
  const ph = { kind: "sparkle", parent: { id: "root", pos: "V" }, x: 10, y: 20, w: 30, h: 40, future: { nested: [1, { a: true }], s: "x" } };
  const doc = new Map([["p:1" as ShapeId, ph as never]]), ops = moveOps(new Layout(doc), ["p:1" as ShapeId], 24, 24, false);
  expect(ops).toEqual([{ op: "update", id: "p:1", patch: { x: 34, y: 44 } }]);
  const t = transact(doc, ops), [w] = roomOps(doc, t.doc, ["p:1" as ShapeId]);
  expect((w as any).value).toEqual({ ...ph, x: 34, y: 44 });
  expect(transact(t.doc, t.inverse).doc.get("p:1" as ShapeId)).toEqual(ph);
});
it("deleting a frame removes the opaque children inside it", () => { /* removeOps(doc, buildTree(doc), ["f:1"]) deletes f:1, a placeholder child and a hidden child */ });
it("linkBoard counts a copy holding only an opaque element as present", async () => { /* boardOnDevice(fakeCollab, `${COPY_PREFIX}abc`) with a fake collab.room that filters entries by opts.validate: true */ });
// history.older.test.ts (extended)
it("a moment holding an unknown kind is now readable; the frozen older validator still refuses it", () => { /* validMoment accepts {set:{"a:1": opaque}, del:[]}; olderValidShape("a:1", opaque) === "unknown shape kind" */ });
```
- [ ] Step 2: ONE(`test/pin.model.test.ts test/model.test.ts test/tolerant.test.ts test/history.older.test.ts`) → FAIL: `expected 'unknown shape kind' to be null` (and the seeds/linkBoard/moment cases for the same reason).
- [ ] Step 3: Implement `validShape` in `model.ts`: after the envelope checks, if `isKnownKind(kind)` continue with today's checks unchanged, else return `null`. No other file changes.
- [ ] Step 4: ONE(`test/pin.model.test.ts test/model.test.ts test/tolerant.test.ts test/history.older.test.ts test/history.test.ts test/history.ui.test.tsx test/olderBuild.tolerant.ts`) PASS (the flipped pin is the only pin that changed); then SUITE.
- [ ] Step 5: CHECK; `pnpm typecheck` (all packages); BUILD; E2E; `tools/gate.sh --fast` (same PASS/FAIL list as Phase 0); SIZE with `P=p7b`. Optional evidence: `node tools/e2e/collab.e2e.mjs --binary target/release/mini --only canvas-big-move` three alone runs, same failure count rule as Phase 0.
- [ ] Step 6: Commit: `git add apps/canvas/src/model.ts apps/canvas/test/model.test.ts apps/canvas/test/pin.model.test.ts apps/canvas/test/tolerant.test.ts apps/canvas/test/history.older.test.ts && git commit -m "feat(canvas): keep elements of a kind this build does not know"`.
- [ ] Step 7: STOP for approval. **Decision for the owner:** approve the one behaviour change (unknown kinds are kept, shown as placeholders or hidden, never edited) and name tasks 1–7b as the release point (one release, no staged rollout; older builds will drop newer kinds locally and may orphan children of a frame they delete, as accepted in A3 decision 10). **Evidence:** the diff of `validShape` only; the pin that flipped; the five Review Focus pins and their results; `tolerantBaselineValidShape` agreeing with `validShape` on every known-kind fixture; history readability test result; e2e and gate lists; byte delta vs `BASE`.

### Task 8: Text measure   (spec phase 8)
**Files:** Modify `apps/canvas/src/textLayout.ts`, `apps/canvas/src/render.ts` (line 55), `apps/canvas/src/graph/measure.ts` (lines 7-9, 30-43). Create `apps/canvas/test/textMeasure.test.ts` (4).
**Interfaces:**
- Consumes: `wrapLines(text, width, measure)` (`textLayout.ts:16`), `LINE = 1.3` (already in `textLayout.ts`).
- Produces: `textLayout.ts` `export const TEXT_SIZE = 16;`. `render.ts`: `import { TEXT_SIZE } from "./textLayout"; export { TEXT_SIZE };` (so `App.tsx`, `surface.ts`, `exportSvg.ts` change nothing). `graph/measure.ts`: `import { LINE, TEXT_SIZE } from "../textLayout"; export { LINE, TEXT_SIZE };` and `export function wrapText(text, width, measure: Measure = approxMeasure): string[] { return wrapLines(text, width, measure); }`; `Measure`, `approxMeasure`, `nodeSize` unchanged. The three measure shapes stay (`Measure`, `TextMeasure`, the `wrapLines` closure).
- [ ] Step 1: Write `test/textMeasure.test.ts`:
```ts
import * as render from "../src/render"; import * as measure from "../src/graph/measure"; import { LINE, TEXT_SIZE, wrapLines } from "../src/textLayout";
it("one TEXT_SIZE and one LINE, shared", () => {
  expect(TEXT_SIZE).toBe(16); expect(LINE).toBe(1.3);
  expect(render.TEXT_SIZE).toBe(TEXT_SIZE); expect(measure.TEXT_SIZE).toBe(TEXT_SIZE); expect(measure.LINE).toBe(LINE);
});
it("wrapText is wrapLines with the default estimate", () => {
  for (const [t, w] of [["one two three four", 75], ["a\n\nb", 100], ["unbreakablyLongWord x", 50], ["", 50]] as const)
    expect(measure.wrapText(t, w)).toEqual(wrapLines(t, w, measure.approxMeasure));
});
it("approxMeasure still estimates in TEXT_SIZE units", () => { expect(measure.approxMeasure("abc")).toBeCloseTo(0.54 * 3 * 16, 5); });
```
- [ ] Step 2: ONE(`test/textMeasure.test.ts`) → FAIL: `expected undefined to be 16` (`TEXT_SIZE` not exported from `textLayout`; `import { TEXT_SIZE } from "../src/textLayout"` resolves to `undefined`).
- [ ] Step 3: Implement as above.
- [ ] Step 4: ONE(`test/textMeasure.test.ts test/graph/types.test.ts test/graph/layout.test.ts test/graph/mermaid.test.ts test/graph/mindmap.test.ts test/exportImage.test.ts test/graphBoard.test.ts test/pin.draw.test.ts`) PASS (guard files unchanged); SUITE.
- [ ] Step 5: CHECK.
- [ ] Step 6: Commit: `git add apps/canvas/src/textLayout.ts apps/canvas/src/render.ts apps/canvas/src/graph/measure.ts apps/canvas/test/textMeasure.test.ts && git commit -m "refactor(canvas): one TEXT_SIZE and one wrap algorithm"`.
- [ ] Step 7: STOP for approval.

### Task 9a: `readPalette` to the shell side   (spec phase 9a)
**Files:** Create `apps/canvas/src/palette.ts`. Modify `apps/canvas/src/render.ts` (lines 24-34 removed), `apps/canvas/src/App.tsx` (line 25 import), `apps/canvas/src/HistoryMode.tsx` (line 12 import), `apps/canvas/test/palette.test.ts` (line 5, import path only) (5).
**Interfaces:** Consumes `FILL_TOKENS`, `Palette` (`render.ts:18,12`). Produces `palette.ts`: `export function readPalette(el: Element): Palette` (body moved unchanged; the only `getComputedStyle` caller). `render.ts` imports nothing from `palette.ts`; `draw` already takes a `Palette`.
Case: pure move; `palette.test.ts` pins it, changing only its import line.
- [ ] Step 1: Before editing, run ONE(`test/palette.test.ts test/boardPicture.test.ts test/history.ui.test.tsx test/pin.draw.test.ts`): PASS ("before"). Add no test; the existing `palette.test.ts` is the characterization.
- [ ] Step 2: Change only `palette.test.ts`'s import to `../src/palette` and run it → FAIL: `Failed to resolve import "../src/palette"`.
- [ ] Step 3: Implement `palette.ts`; delete `readPalette` from `render.ts` (keep `FILL_TOKENS`, `Palette`); update the two imports.
- [ ] Step 4: Same four files PASS; `grep -n getComputedStyle apps/canvas/src/*.ts apps/canvas/src/*.tsx` shows only `palette.ts`; SUITE.
- [ ] Step 5: CHECK.
- [ ] Step 6: Commit: `git add apps/canvas/src/palette.ts apps/canvas/src/render.ts apps/canvas/src/App.tsx apps/canvas/src/HistoryMode.tsx apps/canvas/test/palette.test.ts && git commit -m "refactor(canvas): move readPalette to the shell side"`.
- [ ] Step 7: STOP for approval.

### Task 9b: Engine boundary   (spec phase 9b, decision gate, e2e)
**Files:** Create `apps/canvas/src/engine.ts`, `apps/canvas/test/engine.contract.test.ts`. Modify `apps/canvas/test/fixtures/boards.ts` (extended with an opaque element) (3).
**Interfaces:**
- Consumes (all exist): `draw` and `Scene`, `Palette` (`render.ts:233,38,12`); `Viewport` (`tools.ts:9`; note it is exported from `tools.ts`, not `render.ts`); `hitTest`, `Layout` (`spatial.ts:293,99`); `exportSvg`, `SvgOptions` (`exportSvg.ts:277,22`); `exportScene`, `drawnBounds`, `ExportScope` (`exportScope.ts:67,36,12`); `boundsOfAll` (`fit.ts:19`); `TextMeasure` (`textLayout.ts:35`); `Doc` (`model.ts`).
- Produces `engine.ts`, type-only (`import type` and `export type`, no value exports, nothing renamed):
```ts
export type EngineDraw = typeof draw;           // (g, scene, vp, size, pal) => number
export type EngineHitTest = typeof hitTest;     // (layout, px, py, slop?) => ShapeId | null
export type EngineExportSvg = typeof exportSvg;
export type EngineExportScene = typeof exportScene;
export type EngineDrawnBounds = typeof drawnBounds;
export type EngineBoundsOfAll = typeof boundsOfAll;
export type { Scene, Viewport, Palette, TextMeasure, Doc, Layout, ExportScope, SvgOptions };
export interface EngineSize { w: number; h: number; dpr: number }
```
`typeof` needs value imports for the five functions; use `import type { draw } from ...` is not allowed for `typeof`, so write `typeof import("./render").draw` etc. so the file has no runtime import.
- Produces in `fixtures/boards.ts`: `allKindsDocWithOpaque(): Map<ShapeId, Shape>` (the nine kinds, connectors, one placeholder `{ kind: "sparkle", x: 600, y: 300, w: 80, h: 40 }` and one hidden `{ kind: "sparkle" }`).
- [ ] Step 1: Write `engine.contract.test.ts` (`// @vitest-environment happy-dom`, so the globals exist to be replaced), importing the calls **only through `../src/engine` types** and the functions from their modules; DOM stubs installed after the imports:
```ts
beforeAll(() => { for (const k of ["document", "window", "getComputedStyle"]) vi.stubGlobal(k, new Proxy({}, { get() { throw new Error(`DOM access: ${k}`); } })); });
afterAll(() => vi.unstubAllGlobals());
it("draw logs the same calls for the same scene, twice", () => { const a = log(), b = log(); expect(a).toEqual(b); expect(a.length).toBeGreaterThan(0); });
it("draw touches no DOM", () => { expect(() => log()).not.toThrow(); });
it("hitTest is deterministic and DOM-free", () => { /* same ids for the same points on two Layouts built from one Doc */ });
it("exportSvg is deterministic for a fixed TextMeasure and DOM-free", () => { expect(svg()).toBe(svg()); });
it("exportScene and drawnBounds are DOM-free and agree on bounds", () => {});
it("an opaque element draws the placeholder and nothing else", () => { /* the doc holds only the placeholder: fillText args ["sparkle"], and no other text-or-fill calls */ });
it("a hidden element contributes no call at all", () => { /* log for doc + hidden === log for doc */ });
```
- [ ] Step 2: ONE(`test/engine.contract.test.ts`) → FAIL: `Failed to resolve import "../src/engine"`.
- [ ] Step 3: Implement `engine.ts` as above; no other `src` file changes.
- [ ] Step 4: ONE(`test/engine.contract.test.ts test/pin.draw.test.ts test/boardPicture.test.ts`) PASS; SUITE.
- [ ] Step 5: CHECK; BUILD; E2E.
- [ ] Step 6: Commit: `git add apps/canvas/src/engine.ts apps/canvas/test/engine.contract.test.ts apps/canvas/test/fixtures/boards.ts && git commit -m "feat(canvas): name the engine boundary and pin it with a contract suite"`.
- [ ] Step 7: STOP for approval. **Decision for the owner:** whether this boundary is the one project 3 builds a second engine behind: the five named calls with today's names and signatures, `Layout` kept as an opaque handle (a plain-data `Scene` would rebuild the grid index per call and break the perf rule), `TextMeasure` as the one boundary measure, the shell side (`readPalette`, `canvasTextMeasure`, `paintBoard`) outside it. **Evidence:** `engine.ts` in full; contract suite output; `grep` showing `getComputedStyle` only in `palette.ts` and `document.createElement` only in `exportImage.ts`/`boardPicture.ts`; e2e results.

### Hook extraction conventions (tasks 10–18)

Every extraction task below is a **pure move** of named lines of `App()` into a hook or component with no behaviour change. Case for each: the existing tests named in the task pin the behaviour and must pass **unchanged before and after**; a new hook test (the file the spec lists) is written first against the hook's interface (red state: the module does not exist) and records the moved code's values. Conventions that make the moves safe:
- `App()` keeps owning every `useState`/`useRef` that another seam also reads; a hook receives refs and callbacks through one `host` object whose members are exactly the identifiers the moved lines read from `App()` (found by scanning the range; the lists below come from such a scan, which also matches property names, so delete a member the type-checker shows unused). Ref members are typed `{ current: T }`.
- Hooks are called in `App()` in the order of the tasks. A callback that `App()` declares **later** than the hook call (for example `local`, `mind`, `elsewhere`) is passed as a thunk, `(...a) => later(...a)`, resolved at call time, never at render time.
- Module-level helpers only the moved code uses move with it. Helpers `App()` still uses (`explain`, `tell`, `collabApi`, `sidebarApi`) stay and are passed in `host` as functions.
- Effect order inside `App()` must not change: a moved effect keeps its dependency array and its position relative to the other hooks' effects; the hook is called where the first moved line was.
- The perf script wraps `window.requestAnimationFrame` and the canvas instance's `getContext` without touching source: `raf`/`unraf` keep looking `requestAnimationFrame`/`cancelAnimationFrame` up on every call.
- A moved file keeps every export name tests import; no test file changes except the new one.

### Task 10: Viewport extraction   (spec phase 10, perf gate, e2e)
**Files:** Create `apps/canvas/src/useViewport.ts`, `apps/canvas/test/useViewport.test.tsx`. Modify `apps/canvas/src/App.tsx` (lines 127-129 constants, 146 `vp`, 202 `vpRef`, 225 `vpTimer`, 404-433 `setViewport`/`zoomAt`/`zoomBy`/`fit`, 706-711 `onWheel`, and the `vpTimer` clear in the effect cleanup near line 1003) (3). The spec also lists `fit.ts`: not needed. `App()`'s `fit` is an inline calculation that differs from `fit.ts` `fitViewport` (it caps zoom at 1, pads 40 px a side and does not skip unusable bounds), so calling `fitViewport` would change numbers; `fit` moves verbatim.
**Interfaces:**
- Consumes: `Viewport`, `Pt` (`tools.ts:9,7`), `Layout` (`spatial.ts:99`).
- Produces:
```ts
export const ZOOM_MIN = 0.1, ZOOM_MAX = 8, VP_DEBOUNCE_MS = 100;
export const HOME: Viewport = { x: -40, y: -40, zoom: 1 };
export interface ViewportHost { stageRef: { current: HTMLDivElement | null }; layout: () => Layout; invalidate: () => void; local: (e: MouseEvent) => Pt }
export interface ViewportApi { vp: Viewport; vpRef: { current: Viewport }; setViewport(v: Viewport, immediate?: boolean): void; zoomAt(p: Pt, factor: number, immediate?: boolean): void; zoomBy(factor: number): void; fit(): void; onWheel(e: WheelEvent): void }
export function useViewport(host: ViewportHost): ViewportApi
```
`App()` passes `local: (e) => local(e)` (declared later) and `layout: () => store.current`. The hook owns the debounce timer and clears it in its own unmount effect.
- [ ] Step 1: Write `useViewport.test.tsx` (`// @vitest-environment happy-dom`; a probe component renders the hook; fake timers):
```ts
it("clamps zoom to 0.1..8", () => { api.setViewport({ x: 0, y: 0, zoom: 50 }, true); expect(api.vpRef.current.zoom).toBe(8); api.setViewport({ x: 0, y: 0, zoom: 0.001 }, true); expect(api.vpRef.current.zoom).toBe(0.1); });
it("updates the ref now and the state after 100 ms", () => { api.setViewport({ x: 5, y: 6, zoom: 2 }); expect(api.vpRef.current).toEqual({ x: 5, y: 6, zoom: 2 }); expect(api.vp).toEqual(HOME); vi.advanceTimersByTime(100); expect(api.vp).toEqual({ x: 5, y: 6, zoom: 2 }); });
it("zoomAt keeps the point under the cursor fixed", () => { api.zoomAt({ x: 100, y: 50 }, 2, true); expect(api.vpRef.current).toEqual({ x: 50, y: 25, zoom: 2 }); }); // from {x:0,y:0,zoom:1}
it("fit on an empty board goes HOME at once; on one 100x100 rect in an 800x600 stage it centres at zoom 1", () => { /* x -350, y -250, zoom 1 */ });
it("wheel: plain pans by delta/zoom, ctrl zooms by exp(-deltaY*0.01)", () => { /* zoom 2: deltaX 20, deltaY 40 -> x +10, y +20; ctrl deltaY -100 -> zoom *= Math.E */ });
it("unmount leaves no timer behind", () => { api.setViewport({ x: 1, y: 1, zoom: 1 }); unmount(); expect(vi.getTimerCount()).toBe(0); });
```
- [ ] Step 2: ONE(`test/useViewport.test.tsx`) → FAIL: `Failed to resolve import "../src/useViewport"`.
- [ ] Step 3: Move the listed lines into `useViewport` verbatim; `App()` calls it where `setViewport` was declared (before `invalidate` is used) and destructures `vp, vpRef, setViewport, zoomBy, fit, onWheel`.
- [ ] Step 4: ONE(`test/useViewport.test.tsx test/navigation.ui.test.tsx test/navigation.test.ts test/tidy.ui.test.tsx test/pin.draw.test.ts`) PASS; SUITE.
- [ ] Step 5: CHECK; BUILD; E2E; PERF `P=p10`; SIZE `P=p10`.
- [ ] Step 6: Commit: `git add apps/canvas/src/useViewport.ts apps/canvas/test/useViewport.test.tsx apps/canvas/src/App.tsx && git commit -m "refactor(canvas): extract useViewport from App"`.
- [ ] Step 7: STOP for approval; perf vs Phase 0, byte delta, e2e. Rebase on the previous task's commit first if other Canvas work landed (A3 decision 12).

### Task 11: Board room   (spec phase 11)
**Files:** Create `apps/canvas/src/useBoardRoom.ts`, `apps/canvas/test/useBoardRoom.test.tsx`. Modify `apps/canvas/src/App.tsx` (lines 177 `historyLen`, 198-200 `legacy`/`converting`, 194 `roomRef`, 218 `openGen`, 445-473 `failed`/`write`/`reread`/`convert`/`syncHistory`/`roomFor`, 755-788 the room-open effect) (3). The spec also lists `collab.ts`: not needed; `roomOps`, `readRoom`, `conversion`, `ROOM_MAX`, `fullMessage` are already exported there.
**Interfaces:**
- Consumes: `CanvasRoom`, `Coords`, `roomOps`, `readRoom`, `conversion`, `ROOM_MAX`, `fullMessage`, `CANVAS_ROOM` (`collab.ts`); `validShape`, `Layout`, `History`, `emptyHistory`, `DocOp`; `Mode` (`tools.ts`).
- Produces:
```ts
export interface BoardRoomHost {
  copyBoard: string | null; collabApi: () => MiniCollab | undefined; explain: (e: unknown) => string;
  store: { current: Layout }; mode: { current: Mode }; selRef: { current: ShapeId[] }; history: { current: History };
  gesture: { current: boolean }; frameReq: { current: number };
  setRoom(r: CanvasRoom | null): void; setRoomBoard(b: string | null | undefined): void; setError(e: string | null): void;
  setSelectionState(ids: ShapeId[]): void; setEditing(id: ShapeId | null): void; setToast(t: string | null): void; invalidate(): void;
}
export interface BoardRoomApi {
  roomRef: { current: CanvasRoom | null }; legacy: { current: boolean }; converting: { current: Set<string> };
  historyLen: { undo: number; redo: number }; syncHistory(): void;
  write(before: ReadonlyMap<ShapeId, Shape>, after: ReadonlyMap<ShapeId, Shape>, ops: DocOp[], restore?: boolean): void;
  reread(r: CanvasRoom): Map<ShapeId, Shape>; convert(r: CanvasRoom): void;
  roomFor(before: ReadonlyMap<ShapeId, Shape>, after: ReadonlyMap<ShapeId, Shape>): boolean;
}
export function useBoardRoom(host: BoardRoomHost): BoardRoomApi
```
`history` stays owned by `App()` (tasks 11 and 12 both receive it). The subscription effect at lines 790-830 stays in `App()` and reads `legacy`, `converting`, `reread` from the API.
- [ ] Step 1: Write `useBoardRoom.test.tsx` (happy-dom; a probe component; a stub room `{ batch: vi.fn().mockResolvedValue(undefined), readOnly: false, close: vi.fn() }` placed in `api.roomRef.current`):
```ts
it("roomFor allows a change that adds nothing, or fits under 1,999, and refuses and toasts otherwise", () => {
  expect(api.roomFor(sized(10), sized(10))).toBe(true); expect(api.roomFor(sized(1990), sized(1999))).toBe(true);
  expect(api.roomFor(sized(1998), sized(2000))).toBe(false); expect(host.setToast).toHaveBeenCalledWith(fullMessage());
  expect(api.roomFor(sized(2005), sized(2005))).toBe(true);   // a room a teammate overfilled still takes changes that add nothing
});
it("write sends roomOps and nothing for no ops", () => { api.write(before, after, []); expect(room.batch).not.toHaveBeenCalled(); api.write(before, after, ops); expect(room.batch).toHaveBeenCalledWith(roomOps(before, after, ops.map((o) => o.id), false)); });
it("a read-only room is never converted", () => { room.readOnly = true; api.convert(room as never); expect(room.batch).not.toHaveBeenCalled(); });
it("opens the board room with validShape; a copy board opens personal", async () => {
  /* collabApi().room called with ("canvas", { validate: validShape }); with copyBoard "canvas.copy.abc": ("canvas.copy.abc", { validate: validShape, scope: "personal" }) */
});
it("a stale open is closed and ignored", async () => { /* two opens, first resolves last: its room.close() is called and setRoom is not called with it */ });
```
- [ ] Step 2: ONE(`test/useBoardRoom.test.tsx`) → FAIL: `Failed to resolve import "../src/useBoardRoom"`.
- [ ] Step 3: Move the lines into the hook verbatim; call it in `App()` where `write` was declared.
- [ ] Step 4: ONE(`test/useBoardRoom.test.tsx test/collab.ui.test.tsx test/collab.test.ts test/history.ui.test.tsx`) PASS; SUITE. (`collab.ui.test.tsx` has env-skipped cases; note the skipped count equals Phase 0's.)
- [ ] Step 5: CHECK.
- [ ] Step 6: Commit: `git add apps/canvas/src/useBoardRoom.ts apps/canvas/test/useBoardRoom.test.tsx apps/canvas/src/App.tsx && git commit -m "refactor(canvas): extract useBoardRoom from App"`.
- [ ] Step 7: STOP for approval.

### Task 12: Edit history   (spec phase 12)
**Files:** Create `apps/canvas/src/useEditHistory.ts`, `apps/canvas/test/useEditHistory.test.tsx`. Modify `apps/canvas/src/App.tsx` (lines 476-497 `commit`, `travel`) (3).
**Interfaces:**
- Consumes: `BoardRoomApi.write/roomFor/syncHistory` and `roomRef` (task 11); `transact`, `record`, `stepHistory` (`model.ts`), `History`, `Mode`.
- Produces:
```ts
export interface EditHistoryHost {
  roomRef: { current: CanvasRoom | null }; store: { current: Layout }; mode: { current: Mode }; selRef: { current: ShapeId[] }; history: { current: History };
  write: BoardRoomApi["write"]; roomFor: BoardRoomApi["roomFor"]; syncHistory(): void; setSelection(ids: ShapeId[]): void;
}
export interface EditHistoryApi { commit(ops: DocOp[], extend?: boolean, restore?: boolean): boolean; travel(dir: "undo" | "redo"): void }
export function useEditHistory(host: EditHistoryHost): EditHistoryApi
```
- [ ] Step 1: Write `useEditHistory.test.tsx` (a stub host, real `Layout`):
```ts
it("commit refuses with no room, a read-only room, or no ops", () => { expect(api.commit([op])).toBe(false); /* roomRef null */ });
it("commit records one undo step and writes the applied ops", () => { expect(api.commit([createOp])).toBe(true); expect(host.history.current.undo).toHaveLength(1); expect(host.write).toHaveBeenCalledWith(before, expect.anything(), [createOp], false); expect(host.syncHistory).toHaveBeenCalled(); });
it("the stack holds 200 steps", () => { for (let i = 0; i < 201; i++) api.commit([distinctOp(i)]); expect(host.history.current.undo).toHaveLength(200); });
it("commit with extend folds into the last step", () => { api.commit([a]); api.commit([b], true); expect(host.history.current.undo).toHaveLength(1); });
it("travel undoes, writes with restore=true and trims the selection; it does nothing mid-gesture", () => { host.mode.current = { kind: "dragging", /* … */ } as Mode; api.travel("undo"); expect(host.write).not.toHaveBeenCalled(); });
it("commit refuses when roomFor says the room is full", () => { host.roomFor = vi.fn(() => false); expect(api.commit([createOp])).toBe(false); });
```
- [ ] Step 2: ONE(`test/useEditHistory.test.tsx`) → FAIL: `Failed to resolve import "../src/useEditHistory"`.
- [ ] Step 3: Move `commit` and `travel` verbatim; `create` stays in `App()`.
- [ ] Step 4: ONE(`test/useEditHistory.test.tsx test/model.test.ts test/collab.ui.test.tsx test/tidy.ui.test.tsx`) PASS; SUITE.
- [ ] Step 5: CHECK.
- [ ] Step 6: Commit: `git add apps/canvas/src/useEditHistory.ts apps/canvas/test/useEditHistory.test.tsx apps/canvas/src/App.tsx && git commit -m "refactor(canvas): extract useEditHistory from App"`.
- [ ] Step 7: STOP for approval.

### Task 13: Draw loop   (spec phase 13, perf gate, e2e)
**Files:** Create `apps/canvas/src/useDrawLoop.ts`, `apps/canvas/test/useDrawLoop.test.tsx`. Modify `apps/canvas/src/App.tsx` (lines 78-79 `raf`/`unraf`, 224 `dirty`, 320-402 `peers`, `moved`, `localRect`, `pinsRef`, `placePins`, `draftLine`, `paint`, `paintRef`, `invalidate`, the `useLayoutEffect` at 402, and the observer effect at ~986-1007) (3).
**Interfaces:**
- Consumes: `draw`, `Scene` (`render.ts`), `Layout.preview`, `liveDrag`, `shifted`, `topLevel`, `reattachOps`, `rectFrom`; `Palette`; `useViewport`'s `vpRef` (task 10).
- Produces:
```ts
export const raf: (cb: () => void) => number;   // moved from App.tsx:78, body unchanged
export const unraf: (n: number) => void;        // moved from App.tsx:79
export interface DrawLoopHost {
  roomRef: { current: CanvasRoom | null }; store: { current: Layout }; mode: { current: Mode }; vpRef: { current: Viewport }; selRef: { current: ShapeId[] };
  snapper: ReturnType<typeof createSnapper>; canvasRef: { current: HTMLCanvasElement | null }; stageRef: { current: HTMLDivElement | null };
  annotPinsRef: { current: HTMLDivElement | null }; palette: { current: Palette | null }; canvasRect: { current: DOMRect | null };
  frameReq: { current: number }; dirty: { current: boolean };
  mindOver: (ids: ShapeId[], at: Pt) => ShapeId | null;        // thunk over `mind.over`, declared later
  deps: readonly unknown[];                                    // [pins, vp, rs.entries], the `useLayoutEffect` dependencies
}
export interface DrawLoopApi { invalidate(): void; moved(): Map<ShapeId, Placed>; peers(): readonly CollabPeer[]; localRect(id: ShapeId, r: Rect): Rect; pinsRef: { current: HTMLDivElement | null }; placePins(placed: ReadonlyMap<ShapeId, Placed>): void }
export function useDrawLoop(host: DrawLoopHost): DrawLoopApi
```
`useViewport` gets its `invalidate` through a late-bound ref: `const invalidateRef = useRef(() => {})` in `App()`, `useViewport({ ..., invalidate: () => invalidateRef.current() })`, and after `useDrawLoop` returns, `invalidateRef.current = loop.invalidate`. The cursor-throttle timer clear stays in `App()` in a one-line unmount effect until task 14 moves it.
- [ ] Step 1: Write `useDrawLoop.test.tsx` (happy-dom; a stub `requestAnimationFrame` queue and a stub canvas `getContext` returning the fixtures' `recorder().g`; `canvasRef`/`stageRef` pointing at elements with `clientWidth` 800 and `clientHeight` 600):
```ts
it("invalidate schedules one frame however often it is called, and paints once", () => { api.invalidate(); api.invalidate(); api.invalidate(); expect(frames.length).toBe(1); flush(); expect(paints()).toBe(1); });
it("an idle board paints 0 times", () => { flush(); expect(paints()).toBe(0); });
it("a change of <html> classes forgets the palette and repaints", async () => { host.palette.current = FIXED_PALETTE; document.documentElement.className = "dark"; await tick(); expect(host.palette.current).toBeNull(); flush(); expect(paints()).toBe(1); });
it("moved() shifts a peer's live drag", () => { /* a peer with live { drag: { ids: ["a:1"], dx: 10, dy: 5 } } -> moved().get("a:1") bounds x+10, y+5 */ });
it("unmount disconnects the observers and cancels the frame", () => { unmount(); expect(cancelled).toBe(true); });
```
- [ ] Step 2: ONE(`test/useDrawLoop.test.tsx`) → FAIL: `Failed to resolve import "../src/useDrawLoop"`.
- [ ] Step 3: Move the listed lines verbatim.
- [ ] Step 4: ONE(`test/useDrawLoop.test.tsx test/pin.draw.test.ts test/boardPicture.test.ts test/tidy.ui.test.tsx test/tolerant.app.ui.test.tsx`) PASS; SUITE.
- [ ] Step 5: CHECK; BUILD; E2E; PERF `P=p13`; SIZE `P=p13`.
- [ ] Step 6: Commit: `git add apps/canvas/src/useDrawLoop.ts apps/canvas/test/useDrawLoop.test.tsx apps/canvas/src/App.tsx && git commit -m "refactor(canvas): extract useDrawLoop from App"`.
- [ ] Step 7: STOP for approval; perf vs Phase 0 (idle must still paint 0 times), byte delta, e2e.

### Task 14: Pointer input   (spec phase 14, perf gate, e2e)
**Files:** Create `apps/canvas/src/usePointerInput.ts`, `apps/canvas/test/usePointerInput.test.tsx`. Modify `apps/canvas/src/App.tsx` (lines 568-705: `liveParts`, `sendLive`, `apply`, `dispatch`, `finishText`, `readCanvasRect`, `local`, `toWorld`, `sendCursor`, `onPointerDown`, `handleUnder`, `onPointerMove`, `onDblClick`; the `cursorThrottle` ref at ~226 and its unmount clear) (3). The spec also lists `tools.ts`: not needed (`Mode`, `Input`, `Effect`, `Ctx`, `step` are already exported, `tools.ts:18-56,159`).
**Interfaces:**
- Consumes: `step`, `handleCursor`, `rectFrom`, `Effect`, `Input`, `Mode`, `Tool`, `Handle`, `Pt` (`tools.ts`); `hitTest`, `handleAt`, `ownBox`, `endAt`, `boxAtPoint` (`spatial.ts`); `useViewport`, `useEditHistory`, `useDrawLoop` APIs.
- Produces:
```ts
export const CURSOR_THROTTLE_MS = 60;
export interface PointerHost {
  roomRef; store; mode; vpRef; toolRef; selRef; snapper; snapKeys; fresh: { current: ShapeId | null }; spaceDown: { current: boolean };
  annotating: { current: { allowed: boolean; picking: boolean } }; canvasRef; canvasRect;
  readOnly: boolean; moved: DrawLoopApi["moved"]; invalidate: () => void; setViewport: ViewportApi["setViewport"];
  setSelection(ids: ShapeId[]): void; setEditing(id: ShapeId | null): void; setDraft(t: string): void; setComposeFor(id: ShapeId | null): void;
  commit: EditHistoryApi["commit"]; travel: EditHistoryApi["travel"];
  create: (kind: BoxKind, rect: Rect) => void; moveBy: (ids: ShapeId[], dx: number, dy: number) => void; resizeTo: (id: ShapeId, r: Rect) => void;
  connect: (e: Extract<Effect, { type: "connect" }>) => void; mind: ReturnType<typeof useMindMap>;   // thunks where declared later
}
export interface PointerApi { dispatch(i: Input): void; finishText(id: ShapeId, text: string): void; local(e: MouseEvent): Pt; sendCursor(c: { x: number; y: number } | null): void; onPointerDown(e: PointerEvent): void; onPointerMove(e: PointerEvent): void; onDblClick(e: MouseEvent): void }
export function usePointerInput(host: PointerHost): PointerApi
```
(Each member typed as in `App.tsx` today; drop any the type-checker shows unused.)
- [ ] Step 1: Write `usePointerInput.test.tsx` (happy-dom; stub host; `canvasRef.current.getBoundingClientRect = () => ({ left: 10, top: 20 } as DOMRect)`):
```ts
it("local subtracts the canvas rect", () => { expect(api.local({ clientX: 110, clientY: 70 } as MouseEvent)).toEqual({ x: 100, y: 50 }); });
it("local throws when the canvas is not mounted", () => { host.canvasRef.current = null; host.canvasRect.current = null; expect(() => api.local({ clientX: 0, clientY: 0 } as MouseEvent)).toThrow("The canvas is not mounted."); });
it("sendCursor sends at once, defers within 60 ms, and null clears", () => {
  api.sendCursor({ x: 1, y: 2 }); expect(setPresence).toHaveBeenLastCalledWith({ cursor: { x: 1, y: 2 } });
  vi.advanceTimersByTime(10); api.sendCursor({ x: 3, y: 4 }); expect(setPresence).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(50); expect(setPresence).toHaveBeenLastCalledWith({ cursor: { x: 3, y: 4 } });
  api.sendCursor(null); expect(setPresence).toHaveBeenLastCalledWith({ cursor: null });
});
it("pointerdown on a read-only room starts nothing", () => { host.readOnly = true; api.onPointerDown(down(50, 50)); expect(host.mode.current).toEqual({ kind: "idle" }); });
it("double-click on a frame starts no text edit; on a rect it does", () => { /* dispatch called with { type: "edit", id } only for the rect */ });
it("unmount clears the cursor timer", () => { api.sendCursor({ x: 1, y: 1 }); api.sendCursor({ x: 2, y: 2 }); unmount(); expect(vi.getTimerCount()).toBe(0); });
```
- [ ] Step 2: ONE(`test/usePointerInput.test.tsx`) → FAIL: `Failed to resolve import "../src/usePointerInput"`.
- [ ] Step 3: Move the lines verbatim; the cursor-throttle unmount clear moves into the hook.
- [ ] Step 4: ONE(`test/usePointerInput.test.tsx test/tools.test.ts test/resizeTurned.test.ts test/tidy.ui.test.tsx test/connector.ui.test.tsx test/tolerant.app.ui.test.tsx`) PASS; SUITE.
- [ ] Step 5: CHECK; BUILD; E2E; PERF `P=p14`; SIZE `P=p14`; and `node tools/e2e/collab.e2e.mjs --binary target/release/mini --only canvas-big-move` up to three alone runs: block only if all three fail (A4 call 12).
- [ ] Step 6: Commit: `git add apps/canvas/src/usePointerInput.ts apps/canvas/test/usePointerInput.test.tsx apps/canvas/src/App.tsx && git commit -m "refactor(canvas): extract usePointerInput from App"`.
- [ ] Step 7: STOP for approval; perf vs Phase 0 (drag rows matter most), `canvas-big-move` runs, e2e.

### Task 15: Key map   (spec phase 15, e2e)
**Files:** Create `apps/canvas/src/keymap.ts`, `apps/canvas/test/keymap.test.tsx`. Modify `apps/canvas/src/App.tsx` (lines 96 `QUICK_DIR`, 713-753 the keydown/keyup effect and `acts`, the `useTidyKeys` call at ~555, `useSnapKeys` at 207), `apps/canvas/src/Tidy.tsx` (lines 46-78: `useTidyKeys` and `useSnapKeys` leave; `tidyActionFor`, `TidyBar`, `TidyAction`, `SnapKeys` stay) (4).
**Interfaces:**
- Consumes: `ToolEntry`/`TOOL_ENTRIES` (task 5), `tidyActionFor` (`Tidy.tsx:40`), `Input`, `Mode`, `Tool`, `Dir`.
- Produces in `keymap.ts`: `export const QUICK_DIR: Record<string, Dir>` (moved); `export interface KeyActs { dispatch(i: Input): void; travel(d: "undo" | "redo"): void; removeSelection(): void; reorderSelection(side: "front" | "back"): void; nudge(dx: number, dy: number): void; setTool(t: Tool): void; setSelection(ids: ShapeId[]): void; setComposeFor(id: ShapeId | null): void; quickAdd(dir: Dir): void; duplicateSelection(): void; mindKey(e: KeyboardEvent): boolean }`; `export interface KeyHost { acts: { current: KeyActs }; mode; canvasRef; layersRef: { current: HTMLUListElement | null }; spaceDown; store; selRef; roomRef; annotating; tools: ToolEntry[] }`; `export function useBoardKeys(host: KeyHost): void` (the window `keydown` and `keyup` listeners of `App.tsx:716-752`, same order of checks); `export function useTidyKeys(onAction: (a: TidyAction) => void, accepts: (target: HTMLElement | null) => boolean): void` and `export function useSnapKeys(): { readonly current: SnapKeys }` (moved from `Tidy.tsx`, bodies unchanged). Present, History, mind map, command menu and Annotate keep their own keys (A4 call 11). `keymap.ts` maps keys to command ids or board actions; it is not a second command registry (`commands.ts` `createRegistry` stays the one).
- [ ] Step 1: Write `keymap.test.tsx`: one table row per key the window handler knows, run before the move against `App`-extracted behaviour (the table is the "list every key before and after" the spec asks for):
```ts
const ROWS: [chord: string, ctx: string, expected: string][] = [
  [" ", "canvas focus", "spaceDown=true, default prevented"],
  ["Escape", "mode not idle", "dispatch({type:'cancel'})"], ["Escape", "idle, canvas focus", "setSelection([])"],
  ["Mod+z", "idle", "travel('undo')"], ["Mod+Shift+z", "idle", "travel('redo')"], ["Mod+y", "idle", "travel('redo')"],
  ["Mod+a", "canvas focus", "setSelection(store.tree.order)"],
  ["Mod+d", "canvas focus, selection, can write", "duplicateSelection()"],
  ["Alt+ArrowRight", "one selected, can write", "quickAdd('right')"],
  ["ArrowLeft", "selection", "nudge(-1,0)"], ["Shift+ArrowUp", "selection", "nudge(0,-10)"],
  ["Delete", "selection", "removeSelection()"], ["Backspace", "selection", "removeSelection()"],
  ["]", "canvas focus", "reorderSelection('front')"], ["[", "canvas focus", "reorderSelection('back')"],
  ["c", "annotating.allowed, one selected", "setComposeFor(id)"],
  ["v r o t f d p h y s l", "canvas focus, can write", "setTool(select rect ellipse text frame diamond pill hexagon cylinder sticky connector)"],
  ["any of the above", "target is INPUT, TEXTAREA or contenteditable", "nothing"],
  ["Alt+Shift+<code> from tidyActionFor", "canvas focus", "onAction(action), default prevented"],
  ["`", "any", "snapKeys.off true while held; Mod held sets snapKeys.mod"],
];
it.each(ROWS)("%s (%s) -> %s", (chord, ctx, expected) => { /* dispatch a KeyboardEvent on window with the chord against a stub KeyActs and assert exactly that call and no other */ });
it("mind-map keys win when a mind node is selected", () => { /* acts.mindKey returns true: no other act is called */ });
```
Write and run the table against the **unmoved** `App` code first by mounting `App` (the same mount as `tidy.ui.test.tsx`) for the rows that have observable effects (tool buttons' `aria-pressed`, selection count in the canvas `aria-label`); keep the stub-based table for the rest. Both pass before the move.
- [ ] Step 2: ONE(`test/keymap.test.tsx`) → FAIL: `Failed to resolve import "../src/keymap"` (for the stub-based rows).
- [ ] Step 3: Move the handler and the two hooks verbatim; `Tidy.tsx` keeps what is listed above; `App.tsx` imports `useBoardKeys`, `useTidyKeys`, `useSnapKeys` from `./keymap`.
- [ ] Step 4: ONE(`test/keymap.test.tsx test/tidy.ui.test.tsx test/snap.test.ts test/mindKeys.test.ts test/navigation.ui.test.tsx`) PASS; SUITE.
- [ ] Step 5: CHECK; BUILD; E2E.
- [ ] Step 6: Commit: `git add apps/canvas/src/keymap.ts apps/canvas/test/keymap.test.tsx apps/canvas/src/App.tsx apps/canvas/src/Tidy.tsx && git commit -m "refactor(canvas): one key map for the board view"`.
- [ ] Step 7: STOP for approval; include the key table as evidence that every key does what it did.

### Task 16: Surface and Labs   (spec phase 16)
**Files:** Create `apps/canvas/src/useSurface.ts`, `apps/canvas/test/useSurface.test.tsx`. Modify `apps/canvas/src/App.tsx` (lines 833-960: `surfaceApi`, `surf`, `surfRef`, `surfSync`, `wantShape`, `surfaceNow`, `showShape`, the `useEffect`s at 856-935, `selectedLink`, `selectedSticky`, `canPutHere`, `putInNotes`, `separateSticky`) (3). `surface.ts` (listed by the spec) needs no edit: the moved code only calls its exports.
**Interfaces:**
- Consumes: `surfaceRefusal`, `surfaceOf`, `surfaceShapeParam`, `textOfShape`, `separateWords`, `boardWhere`, `SURFACE_PARAM`, `SurfaceState` (`surface.ts`); `capacity` (`collab.ts`); `ViewportApi.setViewport`; `EditHistoryApi.commit`.
- Produces:
```ts
export interface SurfaceHost {
  copyBoard: string | null; room: CanvasRoom | null; entries: readonly unknown[]; selection: readonly ShapeId[]; editing: ShapeId | null; team: boolean; readOnly: boolean; status: string;
  roomRef; store; vpRef; client: { current: { id: string; n: number } }; stageRef;
  setToast(t: string | null): void; say(t: string): void; setViewport: ViewportApi["setViewport"]; setSelection(ids: ShapeId[]): void;
  commit: EditHistoryApi["commit"]; create: (kind: BoxKind, rect: Rect) => void; elsewhere: (id: string) => void;   // thunk: declared later (task 17)
  surfaceShow: { current: (params: unknown) => void };
}
export interface SurfaceApi { surfaceApi(): typeof mini.surface | undefined; surf: SurfaceState; selectedLink: ReturnType<typeof surfaceOf>; selectedSticky: ShapeId | null; canPutHere(): boolean; putInNotes(): void; separateSticky(): void }
export function useSurface(host: SurfaceHost): SurfaceApi
```
- [ ] Step 1: Write `useSurface.test.tsx` (happy-dom; stub host; `mini.surface` absent unless a case installs one):
```ts
it("showShape centres an on-board shape and selects it", () => { /* bounds {x:100,y:100,w:50,h:50}, stage 800x600, zoom 1 -> setViewport({ zoom: 1, x: -275, y: -175 }, true); setSelection(["a:1"]); returns true */ });
it("showShape for a shape the board does not have yet waits for it", () => { /* returns false; setViewport not called */ });
it("canPutHere is false on a team board and on a read-only room", () => {});
it("putInNotes does nothing without mini.surface or a selected sticky", () => { api.putInNotes(); expect(host.setToast).not.toHaveBeenCalled(); });
```
- [ ] Step 2: ONE(`test/useSurface.test.tsx`) → FAIL: `Failed to resolve import "../src/useSurface"`.
- [ ] Step 3: Move verbatim; `App()` passes `elsewhere: (id) => elsewhere(id)`.
- [ ] Step 4: ONE(`test/useSurface.test.tsx test/surface.test.ts test/surface.ui.test.tsx test/seams.ui.test.tsx test/seamPlace.ui.test.tsx`) PASS; SUITE. (Spec: contents of the surface/seam UI tests were not re-read; report their pass counts before and after.)
- [ ] Step 5: CHECK.
- [ ] Step 6: Commit: `git add apps/canvas/src/useSurface.ts apps/canvas/test/useSurface.test.tsx apps/canvas/src/App.tsx && git commit -m "refactor(canvas): extract useSurface from App"`.
- [ ] Step 7: STOP for approval.

### Task 17: Pins and places   (spec phase 17)
**Files:** Create `apps/canvas/src/usePins.ts`, `apps/canvas/test/usePins.test.tsx`. Modify `apps/canvas/src/App.tsx` (lines 961-1013 pinned-board effects; 1094-1215 `inTurn`, `stageSize`, `boundsNow`, `fitBoard`, `boardReady`, `stateOf`, `publishPlaces`, `refreshPlaces`, `changePlaces`, `spotHere`, `togglePin`, `elsewhere`, `openPlace`, `placeAction`; 1279 `pinnedNow`) (3). `place.ts` (listed by the spec) needs no edit.
**Interfaces:**
- Consumes: `placeStateOf`, `spotAt`, `pinnable`, `withPin`, `withoutPin`, `sidebarEntries`, `PlaceState`, `Places` (`place.ts`); `useViewport` (`fit`, `setViewport`), `useDrawLoop` (`moved`).
- Produces:
```ts
export interface PinsHost {
  selection: readonly ShapeId[]; vp: Viewport; pins: readonly unknown[]; status: string; focus: ShapeId | null;
  roomRef; store; mode; vpRef; selRef; canvasRef; stageRef; ws: unknown; kv: Kv | undefined;
  pinnedKeys: ReadonlySet<string>; setPinnedKeys(s: Set<string>): void; placeTurn: { current: Promise<unknown> }; publishSeq: { current: number };
  placesRef: { current: Places | null }; placeStates: { current: Map<string, PlaceState> }; placeActs: { current: { refreshPlaces(): Promise<void> } | null };
  moved: DrawLoopApi["moved"]; setViewport: ViewportApi["setViewport"]; fit: ViewportApi["fit"]; setSelection(ids: ShapeId[]): void;
  setToast(t: string | null): void; say(t: string): void; only: (w: "chat" | "feedback" | "workshop" | "review") => void;
  tell: (t: string) => void; explain: (e: unknown) => string; sidebarApi: () => Sidebar | undefined;
}
export interface PinsApi { stageSize(): { w: number; h: number }; boundsNow(id: string): Rect | undefined; boardReady(): Promise<CanvasRoom | null>; stateOf(key: string, spot: unknown): PlaceState; publishPlaces(p: Places): Promise<void>; refreshPlaces(): void; togglePin(): Promise<void>; elsewhere(id: string): void; openPlace(id: string): Promise<boolean>; placeAction(id: string, action: string): Promise<unknown>; pinnedNow: boolean }
export function usePins(host: PinsHost): PinsApi
```
(Each member typed as in `App.tsx`; drop any the type-checker shows unused.)
- [ ] Step 1: Write `usePins.test.tsx`:
```ts
it("stageSize reads the stage, 0 by 0 without one", () => { expect(api.stageSize()).toEqual({ w: 800, h: 600 }); host.stageRef.current = null; expect(api.stageSize()).toEqual({ w: 0, h: 0 }); });
it("boardReady resolves the room once it is no longer loading", async () => { room.status = "live"; await expect(api.boardReady()).resolves.toBe(room); });
it("boardReady gives up after 100 polls of 50 ms", async () => { room.status = "loading"; const p = api.boardReady(); await vi.advanceTimersByTimeAsync(5000); await expect(p).resolves.toBeNull(); });
it("elsewhere tells which board is not open", () => { api.elsewhere("x"); expect(host.tell).toHaveBeenCalledWith("That board is not the board open here. Open Canvas there to go back to it."); });
it("inTurn-ordered place actions run one after another", async () => { /* two openPlace calls: the second starts after the first settles */ });
```
- [ ] Step 2: ONE(`test/usePins.test.tsx`) → FAIL: `Failed to resolve import "../src/usePins"`.
- [ ] Step 3: Move verbatim; `elsewhere` returned to `App()` feeds `useSurface`'s thunk.
- [ ] Step 4: ONE(`test/usePins.test.tsx test/navigation.ui.test.tsx test/place.test.ts test/places.ui.test.tsx`) PASS; SUITE. (`places.ui.test.tsx` contents were not re-read by the spec; report counts before/after.)
- [ ] Step 5: CHECK.
- [ ] Step 6: Commit: `git add apps/canvas/src/usePins.ts apps/canvas/test/usePins.test.tsx apps/canvas/src/App.tsx && git commit -m "refactor(canvas): extract usePins from App"`.
- [ ] Step 7: STOP for approval.

### Task 18: JSX split   (spec phase 18, perf gate, e2e)
**Files:** Create `apps/canvas/src/BoardView.tsx`, `apps/canvas/test/BoardView.test.tsx`. Modify `apps/canvas/src/App.tsx` (the `return (` at line 1280 through the end of `App()`, ~1453; the trailing `depth` helper at 1454 moves with the JSX if only it uses it) (3).
**Interfaces:**
- Produces: `export function BoardView(p: BoardViewProps): JSX.Element` and `export interface BoardViewProps` with **one member per identifier the JSX reads from `App()`**, each typed as declared there. A scan of lines 1280-1453 found these (delete any the type-checker shows unused): `room error rs tool selection editing draft setDraft vp toast setToast said say layersOpen setLayersOpen chatOpen feedbackOpen workshopOpen reviewOpen only setChatOpen setFeedbackOpen setWorkshopOpen setReviewOpen composeRequest historyLen doorwayOn door chipAnchors commenting setCommenting composeFor setComposeFor store annotating annotPinsRef canvasRef stageRef layersRef palette readOnly team chat feedback fs views reviewOn shapeExists pins openThreads me workshop ws kv request chatMod chatDraftKey draftWorkspace feedbackMod tagBots workshopMod reviewMod liveboard peers moved pinsRef placePins zoomBy fit setSelection setTool commit travel removeSelection reorderSelection tidy mind dispatch finishText sendCursor onPointerDown onPointerMove onDblClick onWheel surfaceApi surf selectedLink selectedSticky canPutHere putInNotes separateSticky count status editShape hasSel order frameNo frameName onlySelected focus sayDone mermaid diagram canComment commentOnFrame canAnnotate past nav describeShape pictureOf annotateKey annotateSentKey pinName reviewFrame togglePin elsewhere nextVersionPanel pinnedNow`. `App()` computes them as now and returns `<BoardView {...props} />`; `order` is `drawnOrder(...)` from task 6h.
Case: pure move; characterization test = a DOM snapshot taken before the move.
- [ ] Step 1: Write `BoardView.test.tsx`: mount `<App/>` as `tidy.ui.test.tsx` does (empty personal room, fake kv, 800×600 stage) and assert `normalise(container.innerHTML)` `toMatchInlineSnapshot()` (`normalise` strips generated ids and `useId` values); also with the `OPAQUE_SEED` room (validator override): the layer list has two rows. Run with `-u` once **on the unmoved code** to write the snapshots; then without `-u`: PASS.
- [ ] Step 2: ONE(`test/BoardView.test.tsx`) PASS on unmoved code (characterization: there is no red state; the proof it can fail is that the next step changes the file it pins). Then add `import { BoardView } from "../src/BoardView";` and a `expect(typeof BoardView).toBe("function")` case → FAIL: `Failed to resolve import "../src/BoardView"`.
- [ ] Step 3: Move the JSX into `BoardView.tsx`; `App()` builds the props object and returns the component.
- [ ] Step 4: ONE(`test/BoardView.test.tsx`) PASS with the same snapshots, then the **whole** suite: SUITE (every UI test mounts `App`; all must pass unchanged).
- [ ] Step 5: CHECK; BUILD; E2E; PERF `P=p18`; SIZE `P=p18`.
- [ ] Step 6: Commit: `git add apps/canvas/src/BoardView.tsx apps/canvas/test/BoardView.test.tsx apps/canvas/src/App.tsx && git commit -m "refactor(canvas): split the board JSX out of App into BoardView"`.
- [ ] Step 7: STOP for approval; report `wc -l apps/canvas/src/App.tsx` and the longest function left in it (the target is that no single function exceeds a few hundred lines), perf vs Phase 0, byte delta, e2e.

### Task 19: Close-out   (spec phase 19, decision gate)
**Files:** Modify `docs/superpowers/specs/2026-12-11-canvas-expansion-design.md` (append a section "Foundation as built" after Part B), `docs/CHANGE_REQUESTS.md` (one new row) (2).
**Interfaces:** Consumes the final module list and numbers. Produces: in the spec, the module map (each new file with its one responsibility, from this plan's File structure section), the three **kind-registration steps** (1. add the kind's `KindDef` to `KINDS` in `src/kinds.ts`; 2. add its outline to `OUTLINES` in `src/render.ts`; 3. add its writer to `SHAPE_WRITERS` in `src/exportSvg.ts`; each missing step is a compile error because all three tables are typed by `BoxKind`) and the **tolerance rule** (a build keeps an element of an unknown kind; draws it as a labelled outline if it has a usable box, hides it otherwise; never edits it except a move, a re-parent or a delete; the room-level schema marker is written by the first project that adds a kind, marker first, then dependants). In `CHANGE_REQUESTS.md` a row in the existing table format: `| CA1 | canvas-app (Foundation close-out) | \`docs/AGENTS.md\`: add a \`canvas-app\` lane row owning \`apps/canvas/\` (and later the shared canvas package); the file has no Canvas row today. | open |`.
- [ ] Step 1: Test: none (documents). Verify before writing: `grep -n canvas docs/AGENTS.md` shows no lane row; the table rows in `CHANGE_REQUESTS.md` use `| id | from | needs | status |`; every file named in the module map exists (`ls apps/canvas/src/{kinds,engine,palette,keymap,useViewport,useBoardRoom,useEditHistory,useDrawLoop,usePointerInput,useSurface,usePins}.ts apps/canvas/src/BoardView.tsx`).
- [ ] Step 2: Not applicable (no test).
- [ ] Step 3: Write the spec section and the change-request row.
- [ ] Step 4: Final measurements, all alone: SUITE; `pnpm typecheck`; `tools/gate.sh --fast` and `tools/gate.sh --e2e --binary target/release/mini` after BUILD (same PASS/FAIL list as Phase 0); SIZE `P=p19`; one last PERF `P=p19` at every size.
- [ ] Step 5: CHECK.
- [ ] Step 6: Commit: `git add docs/superpowers/specs/2026-12-11-canvas-expansion-design.md docs/CHANGE_REQUESTS.md && git commit -m "docs(canvas): record the Foundation module map, registration steps and tolerance rule"`.
- [ ] Step 7: STOP for approval. **Decision for the owner:** accept Foundation as done (all tasks approved, one behaviour change shipped at 7b) and file change request `CA1` with the integrator. **Evidence:** the module map; `git log --oneline` of the Foundation commits; final perf tables vs Phase 0 at each size; final binary bytes vs `BASE` and vs 26,214,400; the lint readings vs Phase 0; the gate list; `wc -l apps/canvas/src/App.tsx` against 1,458; the Spec corrections below.

## Spec corrections

Where the code disagrees with the spec; the plan follows the code.
- `docs/superpowers/specs/...` B6 item 2 and B7 gate: `pnpm lint:biome` already exits 1 on this branch before any change (`noUnusedImports` baseline 47, now 49; `noNonNullAssertion` 10610 → 10620; `useTemplate` 602 → 603; checked while writing this plan). The plan's lint rule is "no rule above Phase 0's reading" instead of "ratchet passes".
- `apps/canvas/src/fit.ts` (B7 phase 10): the spec has the viewport hook "call `fit.ts`". `fit.ts` is 37 lines and exports `worldBounds`, `boundsOfAll`, `fitViewport`; `App()`'s own `fit` (App.tsx:426-434) is an inline calculation that differs from `fitViewport` (zoom capped at 1, 80 px total pad, no unusable-bounds filter), so using it would change numbers. Task 10 moves `fit` verbatim and does not touch `fit.ts`.
- `apps/canvas/src/model.ts` (`effectiveParents`, B4 and B8 risk): the spec says it "is made to treat a missing parent as top level". It already does (model.ts:266-273: a parent that is missing, not a frame, or in a loop counts as root); task 6b only adds the pin.
- `apps/canvas/src/model.ts` (`validShape`): the spec's placeholder rule says `rot` "if present"; the box path requires a finite `rot` always (`[s.x, s.y, s.w, s.h, s.rot].every(finite)`). The plan keeps the box rule for known kinds and uses "finite if present" for the opaque classification as the spec says.
- `apps/canvas/src/tools.ts` (phase 14), `apps/canvas/src/surface.ts` (16), `apps/canvas/src/place.ts` (17), `apps/canvas/src/collab.ts` (11), `apps/canvas/src/exportSvg.ts` (5): listed by the spec as modified; the moved code only calls their existing exports (or, for `exportSvg.ts`, `SHAPE_WRITERS: Record<BoxKind, ShapeWriter>` is already typed by `BoxKind`), so the plan does not list them. Each of those tasks has room for the file if the type-checker disagrees.
- `Viewport` (B5 `engine.ts`): the spec lists it with the `render.ts` types; it is exported from `tools.ts:9`.
- `apps/canvas/src/render.ts` kind switch: the spec's "kind switch at render.ts:86-108" is the private `path(g, kind, r)` (lines 83-109); `default: g.rect(...)` is at line 108.
- B7 phase 6c's candidate list (`mindTree`, `slides`, `align`, `connector`, `nextVersion`, `diagramRefine`, `mindRefine`, `mermaidBoard`, `diagram.tsx`, `App.tsx`, `liveboard`) is mostly wrong in kind: a probe widening `Shape` flagged 19 `src` files (`spatial` 17 errors, `model` 9, `App` 7, `nextVersion` 5, `annotate` 5, `history` 4, `exportScope` 4, `collab` 4, `ReviewPanel` 3, `render` 3, `boardBots` 3, `review` 2, `liveboard` 2, `ExportMenu` 2, `clip` 2, `useVersions`, `surface`, `navigation`, `exportSvg` 1 each) and 2 tests (`liveboard.join.verdicts.test.tsx` 15, `review.ui.test.tsx` 1); `mindTree`, `slides`, `align`, `diagramRefine`, `mindRefine`, `mermaidBoard`, `diagram.tsx` were not flagged because they use `isBox`. Widening in 6b would have failed the type-check, hence the split in Plan notes.
- B4 "How unknown things survive": `connector.ts` `boxesOf` (line 181-188) uses `isBox`, so a known connector attached to a placeholder box would lose that end; the spec does not list `connector.ts`. Task 6f adds it.
- B4 read rule 5 ("never edited"): `onDblClick` (App.tsx:698-705) starts a text edit for any hit shape whose kind is not `frame`, and `ReviewPanel` offers field editors for the selected shape; both would edit an opaque element. Tasks 6h and 6d close them.
- Minor: model.ts comments cite D76 where the spec cites D77 for connector unknown keys; behaviour is as the spec says.

