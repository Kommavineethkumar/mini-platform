# One picker, Plan 1: the engine — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the markup-free engine of the merged picker under `ui/shell/src/frame/picker/`, beside the old palette and pinned by recordings of today's behaviour, without changing what Cmd+K does.

**Architecture:** Pure modules (types, item builders, `buildList`, `createCrossSearch`, `formReduce`, the place tree, `runRow`/`runEffect`, the plug-in registry, open state) plus one hook, `useEngine`, that owns query, place, selection, list, forms and running. Golden recordings made from today's `Palette.tsx` and `barRows.ts` pin parity; `Palette.tsx` reads from the engine step by step and stays the only view in Plan 1.

**Tech Stack:** TypeScript 5.9.3, Preact 10.29.8 with `@preact/signals` ^2.5.0, Vite 7.3.7, Vitest 3.2.7 (`// @vitest-environment happy-dom` on tests that need a DOM; the default is `node`), pnpm workspace, Biome through `tools/lint-ratchet.mjs` (no ESLint). Package: `ui/shell` (`@mini/shell`).

**Spec:** Design `docs/superpowers/specs/2026-12-16-one-picker-design.md`; contract `docs/superpowers/specs/2026-12-16-one-picker-contract.md`; roadmap `docs/superpowers/plans/2026-12-16-one-picker-roadmap.md` (Plan 1 is its phases 1-20; this file's Tasks 1-20 are those phases in the same order). A task's Depends on line may list more tasks than the roadmap's phase (tasks that edit the same file or supply fixtures it uses); all of them come earlier in this order.

> **What the plan rests on.** The check commands below (`pnpm typecheck`, `pnpm lint`, `pnpm lint:style`, `pnpm --filter @mini/shell test`, `node tools/test-js.mjs --filter @mini/shell`, `tools/gate.sh --fast`, and `node tools/typecheck.mjs --filter @mini/shell --force` for the timing of a real type-check) have a known start: "Starting point" gives what each prints on the untouched tree (HEAD `bdcf575af`, branch `main`). Four of them do not pass at the start: `pnpm lint` (exit 1), `pnpm --filter @mini/shell test` (exit 1), `node tools/test-js.mjs --filter @mini/shell` (stops at its 300 s limit, exit 1) and `tools/gate.sh --fast` (does not finish in 15 minutes, exit 124). Tasks 1-20 therefore compare against the start and never against "exit 0" (see "Verify"). Not established by any run: the code, tests and recordings this plan asks for (a task proves its own); Biome on a single file; `src/importOrder.ui.test.ts` on its own (it is known only inside the full shell run, where it times out). The files of Tasks 1-14 did not exist when Tasks 15-20 were written, so those tasks name them as the contract declares them. Anchors in `Palette.tsx` are text; line numbers are as of writing and can move. Where a task and the code disagree, the code wins: stop and report.

## Global Constraints

- **Size:** a task touches at most five files, counting tests, new files and deleted files; stop after each task and wait for approval before the next. `tools/lint-baseline.json` is not one of a task's files: no task edits it and no agent runs `pnpm lint --update`, which refuses to write while any count is above the baseline (so it cannot succeed today; see "Starting point"). A rule whose count fell goes in the hand-over with both numbers; re-recording the baseline is the owner's or the integrator's own baseline-only commit, after the baseline has been brought up to the tree. A rise or a new rule is never recorded; it is an edit mistake.
- **Git:** agents run no git commands; the integrator commits (each task ends with a hand-over step that lists the files and suggests a message).
- **Performance gates:** `CROSS_MIN_CHARS` = 2 characters, `CROSS_DEBOUNCE_MS` = 180 ms, `SEARCH_SOURCE_TIMEOUT_MS` = 2,500 ms per source.
- **Untouched:** `ui/shell/src/state/rank.ts` and `ui/shell/src/frame/commandsLoader.ts` do not change.
- **Base chunk:** no lab code in it; a lab experiment is imported only when its switch is on. The imports below are known and decided, so do not stop on them:
  - `commandRisky` stays in `state/sayIt.ts` (today's behaviour), and `picker/risk.ts` imports it from there. That module is the model of a lab ("Say it, see it", `labs.sayit`), but it is already in the base graph: `Frame.tsx:23` imports `sayItRun.ts` statically, and `sayItRun.ts:16` imports `state/sayIt`, while `Palette.tsx` is loaded lazily (`App.tsx:21`). So the import adds no lab code to the base chunk. Moving `commandRisky` is a separate decision, not part of Plan 1.
  - `picker/run.ts` imports `planRun` from `../paneRun`, and `paneRun.ts` imports lab code statically (`palette/bar`, `palette/barAnswers`, `palette/barUndo`, `palette/barRows` and `state/labSignals`, `paneRun.ts:21-28`; the contract admits this at `paneRun.ts:24,27`). The old palette chunk carries the same imports today. A task's grep for direct `../palette/` imports does not see this path. Plan 1 neither checks nor changes it; it ends in the roadmap's bar phases 27-31 (phase 31 lists `paneRun.ts`), and the contract keeps the undo state in a thin base module.
  - From Task 7, `picker/rankPool.ts` imports `groupByApp` from `../palette/scope`, `LINK_GROUP_KEY` and `LINK_GROUP_TITLE` from `../palette/linkRow`, and `placeSkills`, `skillRows` and `SKILLS_GROUP_KEY` from `../palette/agentSkills`. From Task 18, `picker/useEngine.ts` imports `loadPaneSkills` from `../palette/agentSkills`. `scope.ts` (a type-only import of `PaletteGroup` from `./bar`) and `linkRow.ts` import no lab code. `agentSkills.ts` imports three lab modules statically, only for group-key constants (`OWN_GROUP_KEY` from `./bar`, `ANSWERS_GROUP_KEY` from `./barAnswers`, `UNDO_GROUP_KEY` from `./barUndo`; `agentSkills.ts:12-14`), and `barUndo` and `barAnswers` reach `state/recdo` and `palette/system`. Plan 1 adds no lab code to the base chunk through either file: both are reached only from the lazily loaded `Palette.tsx` (`App.tsx:21`), which already imports `agentSkills` (`Palette.tsx:82`), `linkRow` (`:77`) and `scope` (`:80`) itself and, from Task 18, calls `useEngine`. A task that checks its own files for `../palette/` imports does not stop on these. The stop rule in the next bullet applies to `run.ts` and to every other non-test picker file: its `../palette/` imports are the ones its own task lists (`items.ts` takes `actionSource` and `symbols`, Task 3), and any other one is a stop.
  - From Task 15, `picker/run.ts` imports `isSkillRow` and `startPaneSkill` from `../palette/agentSkills`. Skills are core (D4), so this file is not a plug-in. It still imports three lab modules statically, only for their group-key constants (`OWN_GROUP_KEY` from `palette/bar`, `ANSWERS_GROUP_KEY` from `palette/barAnswers`, `UNDO_GROUP_KEY` from `palette/barUndo`; `agentSkills.ts:12-14`, used at line 83), and `barUndo` and `barAnswers` bring `state/recdo` and `palette/system`. Plan 1 adds no lab code to the base chunk through it: `run.ts` is reached only from the lazily loaded `Palette.tsx`, which already imports `agentSkills` itself (`Palette.tsx:82`). No guard test exists in Plan 1: the one that would fail on it is roadmap phase 60 (`noLabsInBase.test.ts`), and contract 1.4's allow-list for that test names only `palette/linkRow.ts` and `palette/barPanes.ts`. Before phase 60, the contract's allow-list gains `palette/agentSkills.ts`, or the three group keys move out of the lab modules into a core module; that is the contract owner's decision and Plan 1 does not make it. The `../palette/` imports of `run.ts` after Task 15 are exactly `agentSkills` and `linkRow` (`LINK_ROW_ID`, `LINK_MISS_ID`; link is core, D4); any other one is a stop. Task 14 adds none, so its check that `run.ts` has no `../palette/` import still holds at that point.
  - From Task 15, `picker/run.ts` imports `commandQuestion` from `../paneCommands` (`paneCommands.ts:83`). That module imports lab code statically: `labPair` from `../state/labSignals`, `canRestorePair` and `restorePair` from `../state/pair` (the Pair lab), and `./Panes` (`paneCommands.ts:8-10`). It is not under `../palette/`, so a grep for `../palette/` imports does not see it. Plan 1 adds no lab code to the base chunk through it: `run.ts` is reached only from the lazily loaded `Palette.tsx` (`App.tsx:21`), which already imports `commandQuestion` from `./paneCommands` itself (`Palette.tsx:70`). Plan 1 neither checks nor changes this path, and no guard test covers it; roadmap phase 60 settles it (see the last bullet of this list); it is a decided import, not a stop.
  - From Task 3, `picker/items.ts` imports `paletteCommands` from `../commands` (`commands.ts:4-82` imports many lab command modules statically: `sayItCommands`, `recdoCommands`, `cairnCommands`, `layoutEdit/pointCommands`, `tabletRoomsCommands`, `palette/barPanes` and others) and `launcherApps` from `../../state/launcher` (`launcher.ts:16-17` imports `labPair` from `./labSignals` and `tapPair` from `./pair`, the Pair lab). From Task 14, `picker/run.ts` imports `sidebarCommand` from `../sidebar/commands` (`sidebar/commands.ts:13-14` import `labGravity` from `../../state/labSignals` and `paneForPlace` from `../../state/gravityPlacePane`, the Gravity lab). None of these is under `../palette/`, so a grep for `../palette/` imports does not see them. Plan 1 adds no lab code to the base chunk through them: `items.ts` and `run.ts` are reached only from the lazily loaded `Palette.tsx` (`App.tsx:21`), which already imports `./commands` (`Palette.tsx:66`), `./sidebar/commands` (`Palette.tsx:84`) and `state/launcher` itself. Plan 1 neither checks nor changes these paths, and no guard test covers them; roadmap phase 60 settles each (see the last bullet of this list); they are decided imports, not a stop. `picker/rest.fixtures.ts` (a test fixture) also reaches lab modules and is covered the same way.
  - Phase 60 settles every static lab import above, in one list: `paneRun.ts` (`palette/bar`, `palette/barAnswers`, `palette/barUndo`, `palette/barRows`, `state/labSignals`; the bar phases 27-31 change this file before the guard), `palette/agentSkills.ts` (the `bar`, `barAnswers` and `barUndo` group keys), `paneCommands.ts` (`state/pair`), `commands.ts` (the lab command modules), `state/launcher.ts` (`state/pair`), `sidebar/commands.ts` (`state/gravityPlacePane`) and `picker/rest.fixtures.ts`. Before the `noLabsInBase` guard lands there, each either joins the contract 1.4 allow-list or is changed (the roadmap's open items for Plan 3 name `agentSkills.ts`, `picker/rest.fixtures.ts`, `paneCommands.ts` and `commands.ts` and give the same rule; the others follow it); until then Plan 1 changes none of them. The `commandRisky` import in `picker/risk.ts` needs no entry: it is already in the base graph (see above).
- **Old palette:** Cmd+K opens the old palette, unchanged in behaviour, through all of Plan 1; its tests keep running against it until the cut-over and are ported in batches of at most fifteen files. Its behaviour stays; its code does not stay as it is. `Palette.tsx` moves onto the engine step by step: with every lab switch off and either a typed query or a place other than the top, its list, `found` and `noMatch` come from `buildList` after Task 7 and the old memos return early; 18 row kinds run through `runCore` in `run.ts` after Task 14 (19 after Task 15); and its form state is the engine's reducer after Tasks 12 and 19. So "unchanged" is proved only by the recordings (`rank.json`, `rest.json`, `run.json`) and the existing palette tests, not by the old code being the same code. A behaviour that none of them covers is an unpinned risk: say so in the hand-over. A palette test that passed at the start and fails now is a stop, not something to fix by editing the test.
- **Edits:** re-read a file before every edit and after it; verify after at most three edits to one file. Read files in ranges of at most 500 lines (about 150 if a read comes back as a picture).
- **Test figures:** a task never states what a test run prints after its own edits as a fixed number. It compares with a run of the same command made before the task's own first edit, and the pass is the difference that the task's new or changed test files explain: the same failures as before, the count of test files and tests raised by exactly the task's own. A figure written in a task is a figure from the untouched tree and is labelled as such.
- **Places in changed files:** a task names a place in a file it changes by a name or a line that matches once in that file (a function, a constant, an import line). Search for it before editing; if it matches zero times or more than once, stop and report. Line numbers are the starting point's, a rough guide that moves as earlier tasks edit the file, never the anchor.
- **Verify** means, from the repo root, no worse than the start (see "Starting point" for the start): `pnpm typecheck`, `pnpm lint`, `pnpm lint:style`, the shell tests, and the task's own named test files. "Passes" and "green" in a task mean this, except for the task's own new or named test files, which must pass outright. One spelling each, wherever a task writes another form it means the same check:
  - Type-check while working: `node tools/typecheck.mjs --filter @mini/shell` (the filter matches the package name, `tools/typecheck.mjs:73-75`). It caches by content hash, so it is a real run only after an edit; `--force` makes it one (about 67 s). At the end of a task: `pnpm typecheck`, which must exit 0.
  - Lint: `pnpm lint` (Biome, then clippy) exits 1 today, so exit 0 is not the pass condition. Pass: no rule's count rises against the "now" figures in "Starting point", and no rule appears that is not there. Save the output before the first edit and compare it rule by rule after the last (each line reads `baseline N, now M`). A fall is fine; it goes in the hand-over. Do not run `pnpm lint --update`. The Biome-only form is `pnpm lint:biome` (`tools/lint-ratchet.mjs --biome-only`; read from the script, not run). The baseline is per rule for the whole repo and holds no figure for one file.
  - Style: `pnpm lint:style` exits 0 and its baseline file does not change. A file with no entry in `tools/lint-style-baseline.json` has a budget of zero, so every new non-test file under `picker/` holds none of the style literals the tool counts (colours, font sizes, radii, spacing, shadows, z-indexes, durations).
  - Tests: `pnpm --filter @mini/shell test` is the check for the whole package. Pass: compared with a run of the same command made before the task's own first edit, the same failing file or files, a count of test files raised by exactly the task's own new test files, and no other file or error (the figures under "Starting point" are the untouched tree's and are not the result to expect after a task). The other spelling, `node tools/test-js.mjs --filter @mini/shell`, is not used (see "Starting point"). One file: `pnpm --filter @mini/shell test src/frame/picker/X.test.ts`; the script runs with `--passWithNoTests`, so a mistyped path also exits 0: read the `Test Files` and `Tests` counts. A picker test is picked up only if its name ends in `.test.ts` (`.test.tsx` is not), and a DOM test needs `// @vitest-environment happy-dom`.
  - Time limit: the full shell test (about 138 s on the untouched tree) and the shell build run with a command timeout of at least 600000 ms, or in the background and waited for. A run cut off by the shell tool's default 120 s limit is not a result: do not read it as a pass or as a failure, run it again with the longer limit.
  - The gate: an agent does not run `tools/gate.sh --fast`: it calls `git status --porcelain` and `git hash-object` (`tools/gate.sh:198-200`, checked), and agents run no git. The integrator runs it after each task, and reads it against the same start: it does not finish in 15 minutes on today's tree and fails steps that no task here touches.
- **Cold import:** every task that adds a non-test module under `picker/` (`types.ts`, `items.ts`, `digits.ts`, `risk.ts`, `registry.ts`, `rankPool.ts`, `crossSearch.ts`, `places.ts`, `placeLabels.ts`, `forms.ts`, `run.ts`, `exerciser.ts`, `open.ts`, `useEngine.ts`, `testkit.ts` and every `*.fixtures.ts`) proves its own cold first import, since `importOrder` cannot (see "Starting point"). In a new test file the task already lists (never add a file, and never add the `happy-dom` line to a test file that already exists), put one test per new module: `vi.resetModules(); await expect(import("./X")).resolves.toBeDefined();` with a timeout of `30_000`, and `// @vitest-environment happy-dom` as the first line of the new file if the module's graph needs a DOM. The dynamic import after `resetModules` loads that module's graph with the module first, which is what `importOrder` does. A failure that names a file and says "Cannot access … before initialization" is an import cycle in the new file and is the task's to fix. Whether `pnpm --filter @mini/shell test src/importOrder.ui.test.ts` finishes inside its 120 s when run alone has not been measured: the integrator may run it once per task, and a timeout there is the baseline, not a finding, while a pass is a bonus and does not replace the task's own cold-import test.
- **Starting point:** what the checks print on the untouched tree (HEAD `bdcf575af`), run from the repo root with no edit. Every "no worse" above is read against this.
  - `pnpm typecheck`: exit 0 (`✓ typecheck: 9 checked, 22 cached`, 31 packages, 27 s). `pnpm lint:style`: exit 0 (`lint-style: 194 files with literals`, then `lint-style: ok`).
  - `pnpm lint`: **exit 1**, `lint-ratchet: biome 15115 diagnostics in 82 rules; clippy 1 in 1 lints`. Biome counts above `tools/lint-baseline.json` ("now"): noAriaHiddenOnFocusable 4; noStaticElementInteractions 47; useSemanticElements 269; noExtraBooleanCast 1 (a rule the baseline lacks); noImportantStyles 109; useLiteralKeys 37; useOptionalChain 153; noUnusedImports 42; noUnusedVariables 45; noDescendingSpecificity 256; noNonNullAssertion 10274; useConst 26; useImportType 29; noConfusingVoidType 22; noPrototypeBuiltins 14; noShorthandPropertyOverrides 2. Below the baseline: noExplicitAny 1652; useIterableCallbackReturn 213. Every Biome rule not named here equals its baseline. Clippy gives `duplicated_attributes` 1 and 29 lints at 0 (clippy finished in about 5 s against about 60 recorded), so its figures are not trusted either way; a task does not look for a clippy change. A new `noNonNullAssertion` (`!`) in test code raises a count: write tests without `!`.
  - `pnpm --filter @mini/shell test`: **exit 1**, about 138 s: `Test Files 1 failed | 1232 passed | 2 skipped (1235)`, `Tests 1 failed | 14072 passed | 12 skipped (14085)`, `Errors 3 errors`. The failing test is `src/importOrder.ui.test.ts > module import order > every module loads when it is the first import of a fresh module graph` (`Test timed out in 120000ms`; the timeout is the baseline, do not fix it). The 3 errors are `ReferenceError: document is not defined` at `src/frame/paneSettle.ts:110`, reported against `sidebarPair.ui.test.ts` twice and `sidebarDndPanes.ui.test.ts`. These figures are the untouched tree's only: after a task they are not the result to expect, because earlier tasks have added files and tests. A task compares with a run made before its own first edit (see "Test figures"). That test imports every non-test module under `ui/shell/src` one by one as the first module of a fresh graph, and it collects every failure and asserts only after the loop (it skips only names ending `.test.ts(x)`, `.ui.test.ts(x)`, `.fixture.ts(x)`, `.d.ts` and `.css`, so `*.fixtures.ts`, `testkit.ts` and every other helper under `picker/` are imported). Because it already ends in the timeout, it cannot report which module failed: a cycle or a `ReferenceError` in a new `picker/` file would show as the same one failing test, and the rule "the same failing file as in the run before the task's first edit" would pass. The full run therefore does not check new files for import cycles; see "Cold import" above. The ECONNREFUSED traces in the output are noise at the start.
  - `node tools/test-js.mjs --filter @mini/shell`: **does not pass**. It stops the package at 300 s (`FAIL ui/shell 5m 0.2s (timeout)`), and it runs without isolation, where two tests of `src/frame/palette.ui.test.ts` failed before the stop although the file passes 9 of 9 in the plain run. So it is not the test check here.
  - `tools/gate.sh --fast`: not finished after 15 minutes (stopped, exit 124, before its `cargo-test` step). Its `check-look-adoption` step fails on two rules in `apps/creative/src/styles.css`, its `lint` step fails as above, and its test step had not finished: `ui/kit`, `ui/shell` (timeout), `apps/browser` (timeout), `apps/portal` and about 17 apps failed in it, the apps with `ERR_MODULE_NOT_FOUND` on `/sdk/types/languagePack` when loading their `vite.config.ts`. Integrator only.
- **Golden files:** three recorders exist on purpose, each with its own switch so one cannot overwrite another: Task 5 `RECORD_GOLDEN=1` (list; the repo's own look-golden test uses `UPDATE_LOOK_GOLDEN=1`, which is a different recorder and is not used here), Task 10 `UPDATE_REST_GOLDEN=1` (resting sheet), Task 11 `UPDATE_RUN_GOLDEN=1` (run). Each switch is read by that task's own test, which writes the file when it is set and compares the file byte for byte when it is not; none of them is Vitest's `-u` or `toMatchFileSnapshot`, so a snapshot-update flag does nothing for them. A recording is never regenerated to make a test pass; a change that is meant goes in the hand-over.
- **Plan 1 is a partial engine:** after Task 20 the engine holds the query, the place, the selection, the list, cross search, forms and confirms, and the core keys. Running a row, the kinds `action`, `view`, `system` and `verb`, `runConfirmed` and the plug-in `RunAgain` operations are NOT in Plan 1: roadmap phases 24a and 24b (Plan 2) own them. `run.ts` keeps temporary names for them (`CoreEnv`, `CORE_KINDS`, `runCore`, `runIdRow`, and a second copy of `commandQuestion`/`commandAsks`); roadmap phase 99a deletes them. Contract section 9.5 lists them.
- **Checks outside a build:** `ui/shell/src/perf.bench.test.ts` runs in the full shell test (`ui/shell/vite.config.ts` `test.include` is `src/**/*.test.ts`) but benchmarks only `rankItems`, `groupByKind` and `pinCommandTitleMatch` of `state/rank.ts`, which Plan 1 does not touch; it cannot catch a `buildList` slowdown. The chunk-size limit (`chunkSizeWarningLimit: 400`) is checked only by a build, so Tasks 18 and 19 each ask for a build before their first edit and one after their last (Task 20 asks for none).
- **D1, numbers:** Cmd/Ctrl+1-9 pick the numbered things on screen: pinned apps at rest, the first nine results while typing, exactly as the sheet does today. `launcherNumbers.ui.test.ts` passes without edits. (This replaces call 4 in section 11 of the design.)
- **D2, nothing matches:** core offers "Ask the agent" and the Library. Searching the web stays with the bar lab.
- **D3, resting wording:** the resting sheet's search field keeps today's wording; call 6's new wording is dropped.
- **D4, link:** "link" is not behind a lab switch in the code, so it is core, not a plug-in.
- **D5, rule behind D1-D4:** where the design and today's code disagree and the owner has not decided, today's behaviour stays.

## Review Focus

Six conditions the design implies and no task's own tests would have caught, most likely to bite a person first. Each has a test inside the task that owns the code.

1. **Task 18:** a field holding `"a "` (one character and a space) does not search other apps, and `"  ab "` searches once, 180 ms after the last key, with the query `"ab"`.
2. **Task 18:** a lab plug-in chunk that fails to load (offline) must not leave the sheet "loading" for ever: `pluginsLoading` ends once `ensurePlugins()` settles, a rejection counts, and the list works meanwhile.
3. **Tasks 17 and 18:** a plug-in's close hook that throws must not keep the sheet open or stop the hooks after it. Task 17 holds "does not stop the hooks after it" (test 13 on `runPickerCloseHooks`); Task 18's `close` test holds "the sheet still closes".
4. **Task 15:** Cmd+Return on padded text where only the trimmed text fits the floating picker's limit sends it, rather than refusing it as too long.
5. **Task 20:** Return with no row (an empty list, or nothing matches) does nothing, throws nothing, still prevents the default, and leaves the typed text.
6. **Task 16:** a plug-in's `replace` takes the whole list and the engine skips other plug-ins' `list()` (contract 4.1 step 2). Task 7 owns the skip and Task 16's "replace" test pins it: if that test fails on `ex:never`, stop and report a gap in Task 7, and never weaken the test. Also check that the `noMatch`, `list().add` and `replace` fixtures are built so the hook's effect is the only reason their test can pass.

## Tasks

### Task 1: Clear dead code from Palette.tsx

Cleanup only. No behaviour changes, no new names, no moves. In `ui/shell/src/frame/Palette.tsx`: drop the unused `launchable` import and stop exporting six names nothing else uses. The diff removes words and `export` keywords only; no line is added. Paths are from the repo root. The task changes exactly one file.

Add no test file: Step 1 and Step 4 are the check, and Step 5 is the regression guard.

**Files:**
All `:NNN` line numbers in this task are as of the untouched file. No edit adds or deletes a line, so they stay true throughout. Still find every place by its anchor text, not by number.
- Modify: `ui/shell/src/frame/Palette.tsx:20` (anchor: the line that starts `import { activeWorkspaceId, agentApp, appById, catalogVersion` and ends `from "../state/store";`)
- Modify: `ui/shell/src/frame/Palette.tsx:144` (anchor: `export function topItems(`)
- Modify: `ui/shell/src/frame/Palette.tsx:156` (anchor: `export const crossItems =`)
- Modify: `ui/shell/src/frame/Palette.tsx:159` (anchor: `export function verbItems(`)
- Modify: `ui/shell/src/frame/Palette.tsx:192` (anchor: `export const symbolItem =`)
- Modify: `ui/shell/src/frame/Palette.tsx:256` (anchor: `export function askAgent(`)
- Modify: `ui/shell/src/frame/Palette.tsx:270` (anchor: `export function readBarSelection(`)
- Test: no new file. Existing tests run in Step 5: `ui/shell/src/frame/leadTile.test.ts`, `ui/shell/src/frame/popups.audit.test.ts`, `ui/shell/src/frame/palette.ui.test.ts`, `ui/shell/src/frame/palette.actionSource.ui.test.ts`, `ui/shell/src/frame/computerOnlyBar.ui.test.ts`, `ui/shell/src/frame/teamFrameReserve.ui.test.ts`, `ui/shell/src/frame/palette.unlisted.ui.test.ts`, then the whole shell suite.

**Interfaces:**
- Consumes: nothing. The roadmap lists none and this task needs none.
- Produces: nothing. After this task `Palette.tsx` exports 8 names instead of 14. Every name an outside file uses stays exported. It still exports `Palette`, `buildItems`, `phoneLeftOut`, `settingsSectionItems`, `optionId`, `rowKeyHint`, `ItemMark` and `LEAD_KINDS`. `askAgent` only loses its `export` here, because nothing outside `Palette.tsx` uses it; task 15 moves it to `picker/run.ts`, where it is exported.

**Out of scope (do not do these here):**
- Do not add exports.
- Do not move, rename or change `askAgent`: it only loses `export`.
- Do not reformat. The double space after `paletteSeed,` on line 20 stays as it is.

- [ ] **Step 1: Write the failing check** (a search check, not a vitest test; see the note at the top). Run these from the repo root and note the numbers A to C. They are the "before".

```sh
F=ui/shell/src/frame/Palette.tsx
# A: occurrences of the word launchable in the file
grep -cw 'launchable' $F
# B: the six exports to drop
grep -cE '^export (function|const) (topItems|crossItems|verbItems|symbolItem|askAgent|readBarSelection)\b' $F
# C: all top-level exports (must fall by exactly six), and buildItems must still be one of them
grep -c '^export ' $F
grep -c '^export function buildItems(' $F
```

Also record the lint "before", because `pnpm lint` already exits 1 on the untouched tree and Step 5.2 compares against this run. Save the output outside the repo, then keep only the Biome figures (the clippy half of this command is not a reliable number on this tree, and this change is TypeScript only, so it is ignored):

```sh
pnpm lint > "${TMPDIR:-/tmp}/lint-before.txt" 2>&1; echo "exit $?"
grep -E '^(  biome:|lint-ratchet: biome )' "${TMPDIR:-/tmp}/lint-before.txt" | sed 's/; clippy.*//' > "${TMPDIR:-/tmp}/lint-before-biome.txt"; wc -l "${TMPDIR:-/tmp}/lint-before-biome.txt"
```

Expected: `exit 1`. The filtered file holds the head line `lint-ratchet: biome N diagnostics in 82 rules` and one line per Biome rule that differs from the baseline, among them `  biome:lint/correctness/noUnusedImports: baseline 41, now 42`. A rule whose count equals its baseline prints no line. Lines that start with `  clippy:` are not kept.

Also run the shell suite once, before any edit, and write down its `Test Files` and `Tests` lines, its `Errors` line and the name of the failing file: `pnpm --filter @mini/shell test` (about 140 s; it exits 1 on the untouched tree, see "Starting point" in the plan header). Step 5.4 compares with what you wrote down.

- [ ] **Step 2: Run it and see it fail.** The checks are the commands above. The expected output today, which is the failure the task fixes, is A `1`, B `6`, C `14`, then `1`. A and B should be `0`, and C should be `8`.

- [ ] **Step 3: Implement.** Re-read `Palette.tsx` first: lines 1-300, in ranges of at most 100 lines (many lines are very long; if a read comes back cut short or as a picture, read a smaller range). The last anchor is at line 270, so nothing past line 300 is needed. Line numbers shift if an earlier task touched the file, so find each place by its anchor. Make exactly seven edits, in the order below. Read the changed lines again after edit 3, after edit 6 and after edit 7 (no more than three edits go unchecked), and confirm each edit applied and nothing else moved:
  1. Line 20, the `../state/store` import: delete the specifier `launchable, ` (the text `itemTitle, launchable, layout,` becomes `itemTitle, layout,`). Nothing else on the line changes. `launchable` is declared at `ui/shell/src/state/store.ts:360` and other files still use it. Only this import goes. Checked: the word appears once in `Palette.tsx` (the import) and `launchable(` is never called.
  2. `export function topItems(` becomes `function topItems(`. Same signature `(calc: CalcResult | null, links: readonly QuicklinkMatch[]): PaletteItem[]`. Used inside the file at `:797`.
  3. `export const crossItems =` becomes `const crossItems =`. Used inside the file at `:699`, `:710` and `:797`.
  4. `export function verbItems(` becomes `function verbItems(`. Used inside the file at `:798`.
  5. `export const symbolItem =` becomes `const symbolItem =`. Used inside the file at `:790` and `:791`.
  6. `export function askAgent(` becomes `function askAgent(`. Same signature `(text: string)`. Used inside the file at `:1412`, `:1581` and `:1955`.
  7. `export function readBarSelection(` becomes `function readBarSelection(`. Used inside the file at `:573`.

  Nothing is renamed or moved, so nothing needs repointing. All of these must hold afterwards:
  - no import of the six names exists in another file (searches below);
  - `buildItems` stays exported (`:216`). These importers need it: `ui/shell/src/frame/computerOnlyBar.ui.test.ts:15` (also takes `phoneLeftOut` and `Palette`), `teamFrameReserve.ui.test.ts:10`, `palette.unlisted.ui.test.ts:6`, `palette.actionSource.ui.test.ts:21,34,56` (dynamic `await import("./Palette")`) and `ui/shell/src/pages/settings/PalettePins.tsx:14` (dynamic `await import("../../frame/Palette")`);
  - every other name an outside file imports from `Palette.tsx` stays exported. A search of `ui` for static named imports from `./Palette`, `../Palette` and `../../frame/Palette` finds: `Palette` (66 static imports: 60 from `./Palette` and 6 from `../Palette` in `ui/shell/src/frame/sidebar/`; also `ui/shell/src/frame/leadTile.surfaces.browser.mjs:25` and the dynamic imports at `App.tsx:21` and `FrameOverlays.tsx:51`), `buildItems` (3), `settingsSectionItems` (`palette.settingsSections.ui.test.ts:7` and `ui/shell/src/pages/settings/trustLedgerKeyboard.ui.test.ts:12`), `phoneLeftOut` (`computerOnlyBar.ui.test.ts`), and one each of `optionId` (`palette.ui.test.ts:9`), `rowKeyHint` (`palette.keyHint.ui.test.ts:10`), `ItemMark` and `LEAD_KINDS` (`leadTile.marks.ui.test.ts:6`). None is one of the six names;
  - the source-text tests still match. `leadTile.test.ts:27-30` (reads the file at `:27`, asserts at `:28-30`) matches the `LEAD_KINDS` line (`:299`) and two `<ItemMark ...>` lines. `popups.audit.test.ts:32` matches `occlude("palette")`. None of those lines is edited.

  Search to run, expecting no hit outside `Palette.tsx` for the six names. One word search over all of `ui` and `tools` (every file type, so `.mjs` and `.json` count) finds direct calls, type references, string literals, multi-line imports and `await import(...)` destructuring alike, because the name must appear as a word somewhere. It is the check that counts:
  ```sh
  for n in topItems crossItems verbItems symbolItem askAgent readBarSelection; do
    echo "== $n"
    # direct references, type references and string literals (a word search covers all three)
    grep -rnw "$n" ui tools --exclude-dir=node_modules --exclude-dir=dist | grep -v 'ui/shell/src/frame/Palette.tsx:' | grep -vE 'browser\.askAgent|^ui/mock/browser\.js:'
  done
  ```
  Expected: nothing printed under any `== name` line. The last filter hides only text that is not this function: the string `browser.askAgent` (a command name: `ui/shell/src/state/store.ts:1337`, comments at `ui/shell/src/state/agentPanel.ts:4` and `ui/shell/src/frame/agentPanel.ui.test.ts:4`, the string at `:77` there) and `ui/mock/browser.js`, a plain mock script with its own local `askAgent` function. If a name does print a hit in another file, leave that name exported, report the hit and go on with the others; do not stop the task. (Today `Palette.tsx` itself, and `tools/lint-style-baseline.json:481`, which names the file but none of the six, are the only places that mention the module near these names.) Checked today: also nothing in `crates`, `sdk`, `apps`, `docs` or `developer` for code, except that `askAgent` there is a host method name and the name of functions of their own (`apps/`); no file naming `askAgent` there names the `Palette` module. Two prose mentions exist and are not edited: `docs/superpowers/specs/2026-12-16-one-picker-design.md:237` and `docs/design/mini-vision/SHELL-IDEAS-BUILT.md:3543`. There is no barrel file that re-exports `Palette`: the importers found are `ui/shell/src/App.tsx:21`, `ui/shell/src/main.tsx:168` and `ui/shell/src/frame/FrameOverlays.tsx:51`, and each takes only `Palette`. The tests that mock the module (`ui/shell/src/palettePrefetch.ui.test.ts:22,44,53`) take no named exports at all.
- [ ] **Step 4: Run the check and see it pass.** Run the four search commands from Step 1 again. Expected output: A `0`, B `0`, C `8`, and `1` for `buildItems`. Then confirm the diff is only what was asked, by hand with an editor or the integrator's diff view. The agent runs no git command. It must be: line 20 changed (the word `launchable, ` removed, nothing added) and six declaration lines changed (the word `export ` removed, nothing else). Seven changed lines, none added, none deleted, none reordered.

- [ ] **Step 5: Verify the phase.** Run, from the repo root:
  1. `pnpm typecheck`. Passing: exit code 0, no errors. A new error would mean a name was used outside the file, so go back to the Step 3 searches. (No `noUnusedLocals` option is set in the shell tsconfig, so `tsc` would not have flagged `launchable` before either.)
  2. `pnpm lint`. It already exits 1 on the untouched tree (several Biome counts differ from `tools/lint-baseline.json`), so exit 0 is not the pass condition, and `tools/lint-baseline.json` is not touched: do not run `pnpm lint --update` (it refuses to write while any count is above the baseline). The task must not make any Biome count worse; the clippy figures are ignored. Save the new output, keep only the Biome figures as in Step 1, and compare with the "before" from Step 1: `pnpm lint > "${TMPDIR:-/tmp}/lint-after.txt" 2>&1; grep -E '^(  biome:|lint-ratchet: biome )' "${TMPDIR:-/tmp}/lint-after.txt" | sed 's/; clippy.*//' > "${TMPDIR:-/tmp}/lint-after-biome.txt"; diff "${TMPDIR:-/tmp}/lint-before-biome.txt" "${TMPDIR:-/tmp}/lint-after-biome.txt"`. Passing: the only differences are (a) the whole line `  biome:lint/correctness/noUnusedImports: baseline 41, now 42` is gone from the after file (the removed `launchable` import brings the count to 41, equal to its baseline, and a rule at its baseline prints no line), and (b) the total in the head line (`biome N diagnostics in 82 rules`) is one lower. Any other changed, added or removed line (including a different `now` figure for another rule, or a rule that appeared) is a mistake in the edits: go back to Step 3.
  3. `pnpm lint:style`. Passing: exit code 0 and no change. `tools/lint-style-baseline.json:481-483` holds `"ui/shell/src/frame/Palette.tsx": { "spacing": 1 }`, a count per file and rule. Import and `export` words carry no spacing literal, so it stays `1`. Do not run `--update` here.
  4. The shell tests. First the files this change can touch, from the repo root, in one run: `pnpm --filter @mini/shell test src/frame/leadTile.test.ts src/frame/popups.audit.test.ts src/frame/palette.ui.test.ts src/frame/palette.actionSource.ui.test.ts src/frame/computerOnlyBar.ui.test.ts src/frame/teamFrameReserve.ui.test.ts src/frame/palette.unlisted.ui.test.ts` (paths are relative to `ui/shell`). Passing: exit code 0, the line `Test Files 7 passed (7)`, and a `Tests` line with a count above zero (the runner passes when a path matches nothing, so read both lines). Then the whole shell suite: `pnpm --filter @mini/shell test` (about 140 s). It already exits 1 today, so compare with the figures you wrote down in Step 1: the `Test Files` and `Tests` lines must show the same numbers (this task adds no test file or test) and the `Errors` line the same count. The one failure at the start is `src/importOrder.ui.test.ts` (its one test has a 120 s limit and times out under load; this task does not touch module order, so if it is the only failure, run `pnpm --filter @mini/shell test src/importOrder.ui.test.ts` once and report whether it passed or timed out; either result is acceptable, because its result on its own on the untouched tree is not known), and the 3 errors are `ReferenceError: document is not defined` at `src/frame/paneSettle.ts:110`. The same single failure and no new one is acceptable. The only allowed difference from your Step 1 figures is that `importOrder` passes in the after run: then `Test Files` and `Tests` each show one more passed and one fewer failed than your Step 1 figures. Any other difference in a count, or a failing file other than `importOrder`, is a mistake in the edits. Do not write `pnpm test --filter ...`: pnpm would take `--filter` for its own flag. The gate runner `node tools/test-js.mjs --filter @mini/shell` times out at 300 s on this tree today, so it is not run here; the integrator runs the gate.
  5. Phase-specific: Step 4's diff check again. The Step 3 searches must still print nothing.

  Also say so in the handover if any of the four commands could not be run in the agent's environment. Do not report the phase as done on a partial run.

- [ ] **Step 6: Hand over to the integrator.** Files changed: `ui/shell/src/frame/Palette.tsx` only. Suggested commit message: `Palette: drop the unused launchable import and unexport what nothing else uses`. This must be its own commit, before phase 2 starts (the user's rule: cleanup is committed separately). The agent runs no git commands in this repo. Name the Biome count that fell, with both numbers: `noUnusedImports` went from 42 to 41, and 41 is its baseline in `tools/lint-baseline.json`, so no baseline-only commit is needed for this task. `tools/lint-baseline.json` is not a file of this task.

### Task 2: All the types, as types only

Roadmap phase 2. Contract: `docs/superpowers/specs/2026-12-16-one-picker-contract.md`, section 2 (2.1 to 2.10). Paths below are from the repo root.

**Files: 3 (limit 5).**
1. `ui/shell/src/frame/picker/types.ts` (new)
2. `ui/shell/src/frame/picker/types.test.ts` (new)
3. `ui/shell/src/frame/palette/bar.ts` (edit)

**Goal.** Land every type of contract section 2 (2.1 to 2.10) in one file, copied from the contract. After this task no task in Plan 1 edits `types.ts`: it already carries the temporary names (`EngineHost`, `KeyOutcome`, `KeyRows`, `EngineProps.host`, `legacyEscClearsText`, `legacyClose`; contract 2.9) and the `form` member of `FormState` kind `confirm` (contract 2.5: the draft form the confirm came from, or `null`), and Tasks 8, 12, 18, 19 and 20 only check it. A task that finds it must edit `types.ts` stops and tells the integrator; the fix goes into the contract and into this task's file together. Plans 2 and 3 may edit it only when the contract changes first. No runtime code. Cmd+K still opens the old palette exactly as today: nothing imports the new file except `bar.ts`.

**Depends on:** Task 1 (dead-code cleanup of `Palette.tsx`). This task does not touch `Palette.tsx`, so it holds whether or not Task 1 has landed.

#### What was checked in the code (read-only, for this task)

Every import in contract 2.1 resolves today (file:line of the declaration; the line numbers are today's, a rough guide only, so find each declaration by its name):
- `frame/palette/insert.ts:13` `CaretSpot`, `:67` `Said`
- `state/lasso.ts:52` `LassoSelection`
- `state/rank.ts:7` `PaletteKind`, `:11` `Scope`, `:13` `PaletteItem`, `:52` `UsageCounts`
- `state/schema.ts:19` `FormValues = Record<string, string | boolean>`
- `state/calc.ts:7` `CalcResult`; `state/quicklinks.ts:5` `Quicklink`, `:6` `QuicklinkMatch`
- `state/crossSearch.ts:14` `CrossKind`, `:15` `CrossHit`, `:182` `CrossResult`
- `state/desktopBridge.ts:8` `ClipboardEntry`, `:16` `SystemApp`
- `frame/palette/content.ts:4` `Snippet`; `frame/palette/agentSkills.ts:28` `PaneSkill`
- `frame/paneRun.ts:56` `RunPlan`
- `state/launcherModel.ts:110` `LauncherGroups`, `:152` `NumberedTile`
- `frame/palette/bar.ts:25` `BarPlacement`, `:63` `PaletteGroup` (the one to move)
- `ActionInfo`: `sdk/types/index.ts:440`, and `Context`: `sdk/types/index.ts:336`, both imported from `@mini/types`. `ComponentType` from `preact`, `ReadonlySignal` from `@preact/signals` (both already used in `src/frame/frames/`).
- `Palette.tsx` holds `type PaletteScope = Scope | "clipboard" | "windows" | "snippets" | "emoji"` (anchor: `type PaletteScope =`; today's line 111, a rough guide). The new `PaletteScope` is the same type; `Palette.tsx` keeps its own copy until Task 7, which moves `scopeOf` out and deletes that local type. Do not edit it here.
- `PaletteGroup` is referenced in 5 files: `Palette.tsx` (imports it from `./palette/bar` in the line that starts `import { OWN_GROUP_KEY, barPlacement, leadWithApp`), `palette/agentSkills.ts`, `palette/bar.ts`, `palette/scope.ts` (`ScopeGroup extends PaletteGroup`), `palette/scope.test.ts`. All import from `./bar`, so the re-export in `bar.ts` keeps them compiling.
- `frame/picker/` does not exist yet. vitest includes only `src/**/*.test.ts` (`ui/shell/vite.config.ts:143`); `.tsx` tests are skipped. `tsconfig.json` includes `src`, so `tsc` checks test files. `isolatedModules` is on, so type-only exports need `export type`.

Step 5 compares Biome's counts before and after: no rule's "now" figure may be higher than in Step 1, with no exception for contract lines. If a copied line raises a count, stop and tell the integrator so the contract is changed. 2.10's line is `open?(env: OpenEnv): undefined | (() => void);`.

On today's tree, before any edit, `pnpm lint` exits 1 (existing rises in several Biome rules, and a clippy result that cannot be trusted), `pnpm --filter @mini/shell test` exits 1 (one timeout in `src/importOrder.ui.test.ts` and 3 unhandled `document is not defined` errors), while `pnpm typecheck` and `pnpm lint:style` exit 0. So Step 5 asks for "no worse than the start", not for exit 0, where the start already fails.

#### Steps

- [ ] **Step 1: Re-read before you edit.** Read in full: contract section 2; `ui/shell/src/frame/palette/bar.ts` lines 1-70 (anchors: `import type { PaletteItem, PaletteKind }`, `export interface BarPlacement`, `export interface PaletteGroup`). Confirm the three facts above that the edit depends on: `PaletteGroup` is declared once, at the line starting `export interface PaletteGroup { kind: PaletteKind;`; `bar.ts` uses it at `leadWithApp(groups: PaletteGroup[]` and `const section: PaletteGroup`; `ui/shell/src/frame/picker/` does not exist. If a line differs, trust the code and the anchor. Then, before any edit, run `pnpm lint` from the repo root and keep its output: it prints `lint-ratchet: biome N diagnostics in M rules; clippy P in Q lints` and, for each rule whose count differs from `tools/lint-baseline.json`, a line `<rule>: baseline X, now Y`. It exits 1 on today's tree; that is expected. The Biome "now" figures are Step 5's starting point. Ignore the clippy figures: this task touches no Rust, and clippy's result on today's tree cannot be trusted. Then, still before any edit, run `pnpm --filter @mini/shell test` once from the repo root (about 2.5 minutes) and write down the `Test Files` and `Tests` lines it ends with (passed, failed, skipped and total): Step 5 compares against them. Expect it to exit 1 with exactly one failing file, `src/importOrder.ui.test.ts` (see the plan header's "Starting point").

- [ ] **Step 2: Create `ui/shell/src/frame/picker/types.ts`.** Copy the TypeScript blocks of contract 2.1 to 2.10 in order, with these rules:
  1. Imports exactly as in 2.1, every one `import type`. Add no others. Copy every comment exactly as the contract writes it, including trailing `// file:line` comments and `P:nnnn` references. Drop none and add none (one rule, so two implementers write the same file). A Biome diagnostic on a copied line does not change the line; Step 5 says what to do with it.
  2. Declarations exactly as contract 2.2 to 2.10 give them: 62 `export interface` / `export type` declarations (`Plat`, `PaletteScope`, `PaletteGroup`, `GroupHead`, `PaneRef`, `PluginId`, `CorePlace`, `Place`, `OpenRequest`, `CrossView`, `CrossRequest`, `Pools`, `BuildListInput`, `BuiltList`, `RestList`, `FocusTarget`, `RunOpts`, `RunAgain`, `FormState`, `FormSeed`, `FormEvent`, `FormStep`, `CoreAct`, `Effect`, `RowAction`, `ActionsCtx`, `RowInfo`, `ActionsMenu`, `KeyData`, `Intent`, `SheetPlacement`, `Phase`, `Hint`, `Note`, `Footer`, `Banner`, `Empty`, `EngineView`, `FieldAttrs`, `EngineHost`, `KeyOutcome`, `KeyRows`, `EngineProps`, `Engine`, `PlugCtx`, `KeyCtx`, `ListBase`, `PoolEdit`, `Slot`, `Placed`, `ListEdit`, `PluginPlace`, `RunResult`, `KeyClaim`, `Captured`, `ReadEnv`, `OpenEnv`, `RunEnv`, `PluginViewProps`, `PickerPlugin`, `PluginEntry`, `PerformArg`). `PaletteGroup` is declared here with the extra optional member `head?: GroupHead`, as in 2.2.
  3. Re-exports from 2.1: `export type { PaletteItem, PaletteKind, UsageCounts } from "../../state/rank";` and `export type { RunPlan } from "../paneRun";`. The roadmap's Produces line omits `RunPlan`; the contract says to re-export it, so do.
  4. The file must not contain `export const`, `export function`, `export class`, `export enum`, or any non-type `import`. It imports nothing from `frame/picker/`.
  5. Declare `Plat` as `"mac" | "other"`, as contract 2.1 does.
  6. `P:nnnn` references in the contract point at `Palette.tsx` line numbers. They are comments only, and they are copied as written (rule 1); they may be stale once Task 1 has landed.
  7. These names also exist in other modules: `PaneRef` (`state/passingPaper.ts:77`), `Placed` (`state/surfacesModel.ts:5`), `Slot` (`state/shortcutsModel.ts:11`, and `@mini/types` is imported as `type Slot` in `frame/AppFrame.tsx:5`), `Phase` (local, `frame/Glide.tsx:41`, `frame/TeamFramePreview.tsx:29`; exported `state/layoutEdit.ts:27`), `OpenRequest` (`state/store.ts:829`), `Place` (`state/places.ts:52`). They are separate modules, so nothing clashes. Declare the picker's own versions and do not import these. A later task that needs both aliases one of them.
  8. `FormState` kind `confirm` ends with the member `form: Extract<FormState, { kind: "fields" }> | null`, exactly as contract 2.5 gives it, with its comment. Task 12 relies on it and has no fallback; Step 4 pins it. Do not drop it, make it optional, or rename it.
  Done when the file type-checks on its own (Step 5).

- [ ] **Step 3: Move `PaletteGroup` out of `bar.ts`.** Edit `ui/shell/src/frame/palette/bar.ts`:
  1. Delete the line `export interface PaletteGroup { kind: PaletteKind; title: string; items: PaletteItem[]; key?: string }` (anchor above; currently line 63).
  2. Under the existing `import type { PaletteItem, PaletteKind } from "../../state/rank";` add `import type { PaletteGroup } from "../picker/types";`, and below the imports add `export type { PaletteGroup };` with the comment `// Moved to frame/picker/types.ts; re-exported until the cut-over (the other importers still read it from here).`
  3. Leave `PaletteKind` and `PaletteItem` imported: `bar.ts` still uses `PaletteKind` in `SCORED`/`LEADING` and `PaletteItem` in signatures. If Biome reports one as unused after the edit, remove it.
  Note: `types.ts` imports `BarPlacement` from `bar.ts` and `bar.ts` imports `PaletteGroup` from `types.ts`. Both are `import type`, which is erased at build, so there is no runtime cycle and `tsc` accepts it. Do not "fix" it by moving `BarPlacement`.
  Searches to run (separately, each over `ui/shell/src`, `ui/`, `tools/`, `docs/` as noted), because `PaletteGroup` moved:
  - direct references: `grep -rn "PaletteGroup" ui/shell/src` (expect the 5 files listed above plus the 2 new ones);
  - type references and generics (`PaletteGroup[]`, `Readonly<...PaletteGroup`): same grep, read each hit's use;
  - string literals: `grep -rn '"PaletteGroup"\|'"'"'PaletteGroup'"'"'' ui tools --exclude-dir=node_modules`; expect none;
  - dynamic imports: `grep -rnE "import\(.*(palette/bar|\./bar)" ui/shell/src`; expect none;
  - re-exports and barrels: `grep -rnE "export .* from \"(\./bar|.*palette/bar)\"" ui/shell/src`, and `ls ui/shell/src/frame/palette/index.ts ui/shell/src/frame/index.ts`; expect none;
  - importers of `bar.ts` (tests and mocks included): `grep -rnE "palette/bar\"|\"\./bar\"" ui/shell/src` (anchored on the closing quote, so `barPanes`, `barAnswers`, `barUndo` and the CSS path in `scrimTokens.test.ts` do not match) and, for mocks, `grep -rnE "vi\.(mock|doMock)\(\"[^\"]*(palette/bar|\./bar)\"" ui/shell/src` (expect no output; the looser `vi.mock(.*bar` also matches the many mocks of `sidebar`, `toolbar` and similar paths, so do not use it). Expected: the 5 `PaletteGroup` files (above) plus value-only importers (today's lines): `palette.bar.ui.test.ts:12`, `palette.lens.ui.test.ts:13`, `paneRun.ts:23`, `paneRun.test.ts:12`, `palette/barWhy.ts:6`, `palette/barWhy.test.ts:4`, `palette/appPreview.ts:8`, `palette/barPanes.ts:8` (`BAR_BOOST`, `BAR_MIN_PANE`, `BAR_OWN_CAP`, `BAR_PANE_INSET`, `OWN_GROUP_KEY`, `barPlacement`, `leadWithApp`, `isOwnItem`). They need no edit. No `vi.mock` of `bar`, no dynamic import, no barrel. For the `ui tools` greps above add `--exclude-dir=node_modules`.
  Nothing else is renamed or moved in this task.

- [ ] **Step 4: Create `ui/shell/src/frame/picker/types.test.ts`.** No `// @vitest-environment` line: `ui/shell/vite.config.ts:140` already sets `environment: "node"`, and the file needs no DOM (test 4 says why). Imports: `readFileSync` from `node:fs`, `describe, expect, expectTypeOf, it, vi` from `vitest`, and `import type { ... } from "./types"`. Patterns to follow: reading a source file with `readFileSync(new URL("./types.ts", import.meta.url), "utf8")` is `ui/shell/src/frame/paletteFit.test.ts:29` (`bridgeTypes.test.ts` reads files with `dirname(fileURLToPath(import.meta.url))` and `join`, so do not copy its path code); literal-union pins with `expectTypeOf<...>().toEqualTypeOf<...>()` are `ui/shell/src/state/appearanceSettings.test.ts:76-84`. Four tests:
  1. **"declares exactly the contract's types"**: a constant `DECLARED` holding the 62 names listed in rule 2 of Step 2. Read `types.ts` with `readFileSync(new URL("./types.ts", import.meta.url), "utf8")`, collect every `^export (interface|type) (\w+)` match (multiline regex), and `expect([...found].sort()).toEqual([...DECLARED].sort())`. A rename, deletion or addition fails here. Also `expect(found).toHaveLength(new Set(found).size)` (no name twice).
  2. **"re-exports and has no runtime code"**: the source contains `export type { PaletteItem, PaletteKind, UsageCounts } from "../../state/rank"` and `export type { RunPlan } from "../paneRun"` (match each with `toContain`); and no line matches `/^export (const|function|class|enum|let|var|default)\b/m`, and no line matches `/^import (?!type\b)/m`.
  3. **"keeps the discriminants"**: compile-time, using `expectTypeOf<...>().toEqualTypeOf<...>()` (these are checked by `tsc`, not by vitest at run time; the test body needs no filler `expect`, because vitest does not require an assertion by default and `expect.hasAssertions` appears nowhere under `ui/shell/src` or in `ui/shell/vite.config.ts`. If the test run reports "no assertions", add `expect(true).toBe(true)`). Pin: `Place["kind"]` = `"top" | "scope" | "workspace" | "plugin"`; `PluginId` = the 8 ids in contract 2.2; `CorePlace` = `"actions" | "apps" | "views" | "settings" | "clipboard" | "windows" | "snippets" | "emoji"`; `FormState["kind"]` = `"idle" | "fields" | "confirm" | "ask" | "fill" | "snippets-editor"`; `FormEvent["type"]` = `"show" | "edit" | "plan" | "ask" | "suggest" | "confirm" | "editor" | "fill" | "back" | "row" | "query" | "confirmed"`; `RunAgain["op"]` = `"row" | "action" | "plugin"`; `Phase` = `"rest" | "typed" | "place" | "form"`; `CoreAct` = `"unlock" | "keep-clipboard" | "clear-clipboard" | "widen" | "retry" | "snippet-editor" | "library" | "manage-apps"` (8, contract 2.6); `Effect["do"]` = `"run" | "step" | "arrange" | "pin" | "route" | "copy" | "core" | "deliver" | "standalone" | "again" | "hit-run" | "command" | "plugin"` (13, contract 2.6); `Intent["type"]` = `"text" | "moveTo" | "moveId" | "run" | "ask-agent" | "step" | "back" | "menu" | "menu-text" | "menu-pick" | "form" | "said" | "plugin" | "placement" | "key" | "handled" | "focus" | "core" | "close"` (19, contract 2.7); and the member Task 12 relies on, `expectTypeOf<Extract<FormState, { kind: "confirm" }>["form"]>().toEqualTypeOf<Extract<FormState, { kind: "fields" }> | null>()` (contract 2.5). If the contract is edited, change these lists with it. Last, the move check: `import type { PaletteGroup as FromBar } from "../palette/bar"` and `expectTypeOf<FromBar>().toEqualTypeOf<PaletteGroup>()`.
  In test 3, write the literal unions out (do not derive them from the type you are testing).
  4. **"loads cold"**: `vi.resetModules(); await expect(import("./types")).resolves.toBeDefined();`, with `30_000` as the third argument of `it(...)` (a fresh module graph with `types.ts` as its first import; `types.ts` has the longest import list of the picker modules). No `happy-dom` line: every import in `types.ts` is `import type` (rule 4 of Step 2), which the build erases, so the module's graph at run time is the file alone and loads in `node`. If the test fails with a missing-DOM error, a non-type import crept into `types.ts`: remove it there, and do not add the `happy-dom` line.

- [ ] **Step 5: Verify the phase.** From the repo root:
  - `pnpm typecheck` (runs `node tools/typecheck.mjs`; the shell package alone: `node tools/typecheck.mjs --filter @mini/shell`; after an edit the cache key has changed, so it is a real run of about 1 minute, and a line reading `cached` with no `checked` means nothing was re-checked: add `--force`). Passing: exit 0, no diagnostics. This is the gate for the `expectTypeOf` lines.
  - Biome: run `pnpm lint` again. Compare its Biome figures with the Step 1 run, rule by rule: no rule's "now" figure may be higher than in Step 1, and no new rule may appear, with no exception for contract lines; if a copied line raises a count, stop and tell the integrator so the contract is changed. Leave the clippy figures out of the comparison (no Rust is touched). It exits 1 on today's tree and still will; that is not a failure of yours, so do not look for exit 0. Do not run `pnpm lint --update`: it refuses to write while any count has risen, and `tools/lint-baseline.json` is not one of this task's files. Do not edit `tools/lint-baseline.json`. If a figure fell, that is fine; say so in the hand-over. If a figure rose, find the diagnostics with `node_modules/.bin/biome lint ui/shell/src/frame/picker/types.ts ui/shell/src/frame/picker/types.test.ts ui/shell/src/frame/palette/bar.ts` (read-only). A diagnostic on code you wrote or edited (usual cause: an unused import in `types.ts` or `bar.ts`; remove it) is yours to fix. A diagnostic on a line copied verbatim from the contract is not yours to fix: do not change the contract's text; stop and tell the integrator, giving the rule and the line, so the contract is changed. Then run `pnpm lint:style`. Passing: exit 0 (it passes today; the new files have no style literals).
  - Tests. First the files this task touches, each with its full command: `pnpm --filter @mini/shell test src/frame/picker/types.test.ts` (expect `Test Files 1 passed (1)` and `Tests 4 passed (4)`), then `pnpm --filter @mini/shell test src/frame/palette/scope.test.ts src/frame/palette.bar.ui.test.ts` (these import `palette/bar`; expect `Test Files 2 passed (2)`). The script runs with `--passWithNoTests`, so a path that matches nothing also exits 0: read the counts, and if the output says no test files were found, the path is wrong. Then the whole shell package: `pnpm --filter @mini/shell test` (about 2.5 minutes). It is not green on today's tree: it exits 1 with one failing file and `Errors 3 errors`, as at the start in Step 1. Pass means: the `Test Files` passed figure and its total are the Step 1 figures plus 1 (`types.test.ts`), the `Tests` passed figure is the Step 1 figure plus 4 (the four tests of `types.test.ts`), and the failed and skipped figures are unchanged. The only failure allowed is `src/importOrder.ui.test.ts > module import order > every module loads when it is the first import of a fresh module graph`, as `Test timed out in 120000ms`, together with the 3 unhandled `ReferenceError: document is not defined` errors (at `src/frame/paneSettle.ts:110`, reported against `sidebarPair.ui.test.ts` twice and `sidebarDndPanes.ui.test.ts`). Any other failing file, any other error, or an `importOrder` failure that names a file and says "Cannot access ... before initialization" is yours: fix it. Do not fix the timeout.
  - Phase-specific: `grep -cE "^export (interface|type) \w+" ui/shell/src/frame/picker/types.ts` prints 62 (the plain `grep -c "^export \(interface\|type\) "` prints 64, because it also counts the 2 re-export lines `export type { ... } from`), and `grep -rn "export interface PaletteGroup" ui/shell/src` prints only `picker/types.ts`.
  - Cmd+K behaviour is unchanged by construction: `grep -rn "picker/types" ui/shell/src` shows the `bar.ts` import (`"../picker/types"`) and its `// Moved to frame/picker/types.ts` comment. `types.test.ts` imports `"./types"` so it does not appear; that is expected. To list every importer: `grep -rnE "from \"(\.\./picker/|\./types)" ui/shell/src/frame/picker ui/shell/src/frame/palette`; expect only `bar.ts` outside `picker/`.

- [ ] **Step 6: Hand over to the integrator.** List the files changed: `ui/shell/src/frame/picker/types.ts` (new), `ui/shell/src/frame/picker/types.test.ts` (new), `ui/shell/src/frame/palette/bar.ts` (edited); exactly these three. Add the Biome rules whose count fell or rose, if any (Step 5). Suggested commit message: `picker: declare every engine, plug-in and view type in picker/types.ts; palette/bar.ts re-exports PaletteGroup`. Run no git command.

### Task 3: Move the item builders and the item type

Paths are from the repo root. `P` = `ui/shell/src/frame/Palette.tsx`. Line numbers are today's; every one has an anchor to find it again. Task 1 changes no line count (it only removes words in place: one import name and some `export` keywords) and task 2 does not touch `P`, so the numbers below hold. They are still only a guide: find each block by its anchor text (the first line of its declaration), not by number.

**Four files (limit is five):** `ui/shell/src/frame/picker/items.ts` (new), `ui/shell/src/frame/picker/items.test.ts` (new), `ui/shell/src/frame/Palette.tsx` (edit), `ui/shell/src/pages/settings/PalettePins.tsx` (edit).

**Depends on:** task 2 (`picker/types.ts` exists and re-exports `PaletteItem`, `PaletteKind`). If `picker/types.ts` does not exist when you start, stop and say so.

**Scope limit.** The contract (section 3) also lists four NEW functions: `agentAskItem`, `rowLine`, `placeItems`, `searchSaid`. They are NOT in this task (roadmap phase 3 lists only the nine moved names). Do not write them. Do not touch `askAgent`, `copyText`, `copyAnswer`, `readBarSelection`, `ItemMark`, `LEAD_KINDS`, `SIDE_LABEL`, `SIDE_KIND`: they stay where they are.

**Tests in this repo:** Vitest 3.2.7, `.test.ts` only (a `.tsx` test is not picked up: `ui/shell/vite.config.ts` `include: ["src/**/*.test.ts"]`), no globals (import `describe, it, expect, beforeEach, afterEach` from `"vitest"`).

#### What moves (all in `P`)

| Name | Anchor in `P` | Line | Notes |
|---|---|---|---|
| `settingsSectionItems` | `export function settingsSectionItems(flags: NavFlags)` | 128 | uses `sectionEntries` (`pages/settings/nav`) |
| `CROSS_ICON` | `const CROSS_ICON: Record<CrossKind, string>` | 131 | **also used at 1991** (reel card, `fallback={CROSS_ICON[card.kind]}`): it must be `export`ed from `items.ts` and imported back into `P` |
| `CALC_ICON` | `const CALC_ICON: Record<CalcResult["kind"]` | 134 | used only by `topItems` (grep: lines 134, 146) |
| `NOTE_CREATE`, `TASK_CREATE` | `const NOTE_CREATE = "notes.create.v1", TASK_CREATE = ...` | 136 | used only by `verbItems` (164, 166). `RECIPE_RUN` and `BOT_TRIGGER` on the same line are used at 1751 and 1760: they **stay** in `P`; split the line |
| `optionId` | `export const optionId = (id: string)` | 141 | |
| `topItems` | `export function topItems(calc` | 144 | |
| `crossItems` | `export const crossItems = (hits` | 156 | |
| `verbItems` | `export function verbItems(text` | 159 | |
| `symbolItem` | `export const symbolItem = (s: SymbolEntry)` | 192 | |
| `rowKeyHint` | `export function rowKeyHint(it: PaletteItem` | 198 | |
| `needsComputerApp` | `function needsComputerApp(appId: string)` | 205 | private helper of `buildItems` only (grep: 205, 221); `phoneLeftOut` calls `needsComputer` directly. Moves, stays unexported. Both functions need the `needsComputer` import |
| `phoneLeftOut` | `export function phoneLeftOut()` | 210 | |
| `buildItems` | `export function buildItems(actions: ActionInfo[])` | 216 | |

Stay in `P`, untouched, in the middle of this region: `copyAnswer` (172), `copyText` (179), `SIDE_LABEL`/`SIDE_KIND` (188-189), `const NO_ANSWERS` (137), the line `effect(() => { if (!labBar.value) forgetBarUndo(); });` (139, anchor: `The bar switched off: its one undo goes with it`), `askAgent` (256) and everything after it. Also staying, inside the region: `APP_SEARCHED` (132-133), `OPEN_KINDS` (135), and the shortened line 136 (only `RECIPE_RUN` and `BOT_TRIGGER` left on it).

**Doc comments move with their row** (the table gives the function line; the comment above it goes too). First line of each moved block, comment included: `settingsSectionItems` 126, `CROSS_ICON` 131, `CALC_ICON` 134, `optionId` 140 (blank 142 goes with it), `topItems` 143, `crossItems` 156, `verbItems` 158, `symbolItem` 191, `rowKeyHint` 197, `needsComputerApp` 204, `phoneLeftOut` 209, `buildItems` 215 (its comment is replaced, Step 3b). Task 1 removed `export` from `topItems`, `crossItems`, `verbItems`, `symbolItem`; they get it back in `items.ts` (Step 3c).

#### Steps

- [ ] **Step 1: Re-read and confirm the map.** Read `P` as text in ranges of at most 60 lines: 1-130 (imports), then 124-260 (or `sed -n '124,183p' ui/shell/src/frame/Palette.tsx` and so on). `P` has very long lines: if a read comes back cut short or as a picture, read a smaller range, because the blocks of Step 3 must be copied exactly. Confirm each row of the table by its anchor. Run these separate searches (use `grep -nw`) and confirm the counts below; if one differs, stop and report instead of guessing:
  - `grep -nw "needsComputer" P` → four lines (today's numbers): the import (11), a doc comment (204), and the 2 uses inside `needsComputerApp`/`phoneLeftOut` (206, 212).
  - `grep -nw "CALC_ICON" P` → 2 lines. `grep -nw "NOTE_CREATE\|TASK_CREATE" P` → the definition line and 2 uses inside `verbItems`.
  - `grep -nw "CROSS_ICON" P` → definition, `crossItems`, and the reel card (today 131, 156, 1991).
  - Before any edit, run `pnpm lint` from the repo root and keep its output: it exits 1 on today's tree (expected) and prints `lint-ratchet: biome N diagnostics in M rules; clippy P in Q lints` and, for each rule whose count differs from `tools/lint-baseline.json`, `<rule>: baseline X, now Y`. Leave the clippy figures out of every comparison (no Rust is touched). These figures are Step 7.2's starting point.
  - Then, still before any edit, run `pnpm --filter @mini/shell test` once from the repo root (about 140 s) and write down the `Test Files` and `Tests` lines it ends with: Step 7.4 compares against them. Expect exit 1 with exactly one failing file, `src/importOrder.ui.test.ts`, and 3 unhandled `document is not defined` errors (see the plan header's "Starting point"). Do not compare with the untouched-tree figures in the header: tasks 1 and 2 have run since.

- [ ] **Step 2: Write the pinning test first, against the OLD location.** Create `ui/shell/src/frame/picker/items.test.ts`. First line `// @vitest-environment happy-dom` (the builders read the shell store, and `Palette.tsx` itself loads CSS; the existing palette tests do the same). Import the five exported names from `"../Palette"` for now (`settingsSectionItems`, `optionId`, `rowKeyHint`, `phoneLeftOut`, `buildItems`; `topItems`, `crossItems`, `verbItems`, `symbolItem` are un-exported by task 1 and cannot be imported yet, so in this step test only the five exported ones and add the other four in Step 4 once they come from `./items`). In `beforeEach` set `labPhoneShell.value = false; winW.value = 1280; apps.value = []; labCairn.value = false;` and in `afterEach` set the same four values again (`labPhoneShell`, `labCairn` from `../../state/labs`; `apps`, `winW` from `../../state/store`); do not rely on defaults. Eight cases, one `it` each, with the exact expectations:
  1. `optionId("calc")` is `"pal-calc"`; `optionId("https://a.b/c?d")` is `"pal-https:__a.b_c_d"` (`[^\w:.-]` becomes `_`).
  2. `rowKeyHint`: with `hints = new Map([["toggleSkin", "Mod+Shift+F"]])`, `{ id: "command:toggleSkin", kind: "view", title: "x", data: { command: "toggleSkin" } }` gives `formatChord("Mod+Shift+F", shortcutOs)` (import both from `../../state/shortcutsModel` and `../../state/shortcuts`, as `ui/shell/src/frame/palette.keyHint.ui.test.ts` does); command `"openApps"` (not in hints) gives `null`; `{ id: "app:toggleSkin", kind: "app", title: "x", data: { command: "toggleSkin" } }` gives `null`.
  3. `settingsSectionItems({ cairn: true })`: non-empty; every item has `kind: "setting"`, an `id` starting `"page:settings/"`, and `data.route` equal to `id` minus `"page:"`.
  4. `phoneMode.value` is `false` (it is a `computed` at `state/store.ts:234`, so it cannot be set: it follows `labPhoneShell` and `winW`, which `beforeEach` has set) and `phoneLeftOut()` is `[]`.
  5. The phone width: copy the `app(...)` helper from `ui/shell/src/frame/computerOnlyBar.ui.test.ts` (lines 28-29), set `labPhoneShell.value = true`, `winW.value = 390` and `apps.value = [app("dev.test.lathe", "Lathe", { needsComputer: true }), app("dev.test.notes", "Notes")]`, then assert `phoneMode.value` is `true` and `phoneLeftOut()` equals `["Lathe"]` (same as the "leaves out the commands, views and row" test in that file). `afterEach` resets the values.
  6. `buildItems([])`: the returned ids include `"page:settings"` and `"page:library"` (both are pushed either from `getPages()` or by the two fallbacks at the end of `buildItems`, so this holds either way).
  7. Copy lines 6-7 of `ui/shell/src/frame/palette.actionSource.ui.test.ts` (the `action(id, appId, appName?, title?)` helper, cast `as unknown as ActionInfo`) into the test, with `import type { ActionInfo } from "@mini/types"`. `buildItems([action("dev.acme.vim.add", "dev.acme", "Vim", "Add")])`: the item with id `"action:dev.acme.vim.add"` has `kind: "action"` and `icon: "zap"`.
  8. The lab switch is read inside `buildItems`. With `labCairn.value = true`, the ids of `buildItems([])` include every id of `settingsSectionItems({ cairn: true })`, among them `"page:settings/handoff"`. With `labCairn.value = false`, they include every id of `settingsSectionItems({ cairn: false })` and do not include `"page:settings/handoff"`.
  Run it: `pnpm --filter @mini/shell test src/frame/picker/items.test.ts`. Expected: all pass, against the unmoved code, and the output shows `Test Files 1 passed (1)` and `Tests 8 passed (8)`. The script runs with `--passWithNoTests`, so if the output says no test files were found, or the test count is not 8, the path or the file name is wrong (a `.tsx` name is not picked up): fix that before going on. If a case fails, the test is wrong, not the code: fix the test.

- [ ] **Step 3: Create `picker/items.ts` and move the code.** Cut the rows of the table out of `P` and paste them unchanged (bodies, comments and all; do not rewrite) into `ui/shell/src/frame/picker/items.ts`, in this order: constants (`CROSS_ICON` exported, `CALC_ICON`, `NOTE_CREATE`, `TASK_CREATE`), then `optionId`, `settingsSectionItems`, `topItems`, `crossItems`, `verbItems`, `symbolItem`, `rowKeyHint`, `needsComputerApp`, `phoneLeftOut`, `buildItems`. Signatures exactly as in contract section 3. The file starts with two comment lines: `// The picker's item builders: the rows built from settings, the calculator, quicklinks, cross-search hits, typed-text verbs, symbols, apps and actions.` and `// Spec: docs/superpowers/specs/2026-12-16-one-picker-contract.md, section 3.`, then the imports. Edits to the moved text, and only these: (a) `PaletteItem` is imported as `import type { PaletteItem } from "./types";`; (b) the comment above `buildItems` (`Everything the palette can search...`, anchor) is replaced by: `The ONE impure member. Reads phoneMode, apps, launcherApps, addOnReadFailed.peek(), labCairn, getPages() (module cache), paletteCommands(), commandFor (pluginCommands). Its output is Pools.all.`; (c) `export` is put back on `topItems`, `crossItems`, `verbItems`, `symbolItem` (task 1 removed it; contract section 3 lists them), and `CROSS_ICON` gets `export`; `CALC_ICON`, `NOTE_CREATE`, `TASK_CREATE` and `needsComputerApp` stay private (`CROSS_ICON` is in contract section 3 as the one exported constant of `items.ts`; `P`'s reel card imports it from there until the reel plug-in's view takes over at phase 32).
  Imports for `items.ts`, with the paths rewritten for the new folder (`../` becomes `../../`, `./palette/x` becomes `../palette/x`, `./commands` becomes `../commands`); take each from `P`'s import block (line in `P` in brackets, found by the name):
  `ActionInfo` type from `@mini/types` [10]; `needsComputer` from `@mini/types/needsComputer` [11]; `shortcutOs` from `../../state/shortcuts` [13]; `formatChord` from `../../state/shortcutsModel` [14]; `PaletteItem` from `./types`; `getPages` from `../../state/pages` [19]; `apps`, `phoneMode` from `../../state/store` [20]; `offeredHere` from `../../state/phoneShell` [21]; `isTeamFrameReader` from `../../state/teamFrameRoute` [23]; `labCairn` from `../../state/labs` [24]; `sectionEntries`, type `NavFlags` from `../../pages/settings/nav` [25]; `launcherApps` from `../../state/launcher` [60]; `actionSource` from `../palette/actionSource` [61]; `commandFor` from `../../state/contributions` [62]; `addOnReadFailed` from `../../state/addOnLoad` [63]; `paletteCommands` from `../commands` [66]; type `CalcResult` from `../../state/calc` [72]; type `QuicklinkMatch` from `../../state/quicklinks` [73]; types `CrossHit`, `CrossKind` from `../../state/crossSearch` [75]; `codePoint`, `symbolWords` and type `SymbolEntry` from `../palette/symbols` [86; `SymbolEntry` is declared at `palette/symbols.ts:7`; `P` gets it from `./palette/content` at [85], which only re-exports it, and the contract imports it from `../palette/symbols`].
  Import style (Biome `useImportType` must not rise): an import that brings in only types (`ActionInfo`, `PaletteItem`, `CalcResult`, `QuicklinkMatch`, `CrossHit`, `CrossKind`) is its own `import type { ... } from "...";` line; an import that brings in a value and a type from one module (`sectionEntries` with `NavFlags`, `codePoint` and `symbolWords` with `SymbolEntry`) is one line with `type` before the type name, as `P` writes them.
  `items.ts` must import nothing from `../Palette` and nothing from `preact`: it is markup-free.

- [ ] **Step 4: Rewire `Palette.tsx`.** Re-read `P` lines 1-130 and 124-300, in ranges of at most 60 lines. Then:
  1. Confirm the moved code is gone from `P` (Step 3 cut it); split the `NOTE_CREATE ... BOT_TRIGGER` line (136) so only `RECIPE_RUN` and `BOT_TRIGGER` remain. Nothing is cut twice.
  2. Add one import `import { CROSS_ICON, buildItems, crossItems, optionId, phoneLeftOut, rowKeyHint, symbolItem, topItems, verbItems } from "./picker/items";` (these are the names `P` itself still uses: today lines 667, 668, 699/710/797, 790-791, 797-798, 1109/1546/1892/1972/1978, 1970, 1991). Put it as the LAST JavaScript import of `P`: directly after `import { isDesktop } from "../state/popWindows";` and above the side-effect `import "./palette.css";` lines. The shell's store and bridge cycles only work in the order `P` already imports them in, so `picker/items` must load after everything `P` loads today; do not put it anywhere else.
  3. Add `export { buildItems, optionId, phoneLeftOut, rowKeyHint, settingsSectionItems } from "./picker/items";` directly below the import of 4.2 (and above the `import "./palette.css";` lines). This is what keeps the tests that import from `./Palette` unedited (`palette.ui.test.ts` `optionId`; `palette.keyHint.ui.test.ts` `rowKeyHint`; `computerOnlyBar.ui.test.ts` `buildItems`, `phoneLeftOut`; `teamFrameReserve.ui.test.ts`, `palette.unlisted.ui.test.ts`, `palette.actionSource.ui.test.ts` `buildItems`; `palette.settingsSections.ui.test.ts` and `pages/settings/trustLedgerKeyboard.ui.test.ts:12` `settingsSectionItems`). `topItems`, `crossItems`, `verbItems`, `symbolItem` are not re-exported: no file outside `P` imports them.
  4. Remove each import that is now unused. For each name run `grep -nw "<name>" P` and delete the name from its import only if the only remaining hit is the import itself. Expected to go (today's single-use lines): `needsComputer` [11], `shortcutOs` [13] (keep `activeChordHints`), `formatChord` [14], `getPages` [19], `offeredHere` [21] (keep `leftOutLine`), `isTeamFrameReader` [23], `labCairn` [24] (keep the other labs), `sectionEntries`/`NavFlags` [25], `launcherApps` [60] (keep `isPinned`, `togglePin`), `commandFor` [62] (keep `pluginCommands`), `paletteCommands` [66] (keep `runCommand`), `SymbolEntry` [85], `codePoint` and `symbolWords` [86]. Expected to stay: `actionSource` (also 553, 1628), `addOnReadFailed` (654, 657, 667), `phoneMode` (658), `CalcResult` (1416), `QuicklinkMatch` (1418), `CrossKind` (133), `CrossHit`, `ActionInfo`, `apps`, `PaletteItem`. The grep is the authority, not this list.
  5. In `items.test.ts` change the import to `from "./items"`, add `vi` to the `"vitest"` import, add four cases, one `it` per function, for `topItems`, `crossItems`, `verbItems`, `symbolItem` (each `it` holds all the expectations of that function's bullet(s) below), and add the cold-import test as the LAST `describe` of the file:
     - `topItems(null, [])` is `[]`. `topItems({ kind: "math", value: 4, display: "4", copy: "4", detail: "2+2" }, [])` is one row `{ id: "calc", kind: "calc", title: "4", sub: "2+2 =", icon: "plus", data: <the same object> }`; with `kind: "unit"` the `sub` is `detail` alone and `icon` is `"move"`.
     - `topItems(null, [m])` with `m = { link: { title: "Maps", url: "https://m/{q}" }, query: "", url: "https://m/", needsQuery: true, score: 1 }` gives `id: "quicklink:0"`, `title: "Maps"`, `sub: 'Type what to search for after "Maps"'`, `icon: "link"`; with `query: "oslo"` and `needsQuery: true` the title is `"Maps: oslo"` and `sub` is `m.url`.
     - `crossItems([{ id: "n1", kind: "note", title: "T", sub: "S", appId: "dev.mini.notes" }])` is one row with `kind: "note"`, `icon: "note"`, `data` the hit itself (`toBe`). `kind: "task"` gives icon `"kanban"`.
     - `verbItems("   ", actions)` is `[]`. With `actions = [action("notes.create.v1", "dev.mini.notes"), action("teamboard.task.create.v1", "dev.mini.teamboard")]` (the `action(...)` helper of Step 2 case 7) and text `"buy milk"`: ids `["verb:note", "verb:task"]`, titles `Save as a note: "buy milk"` and `Add a board task: "buy milk"`, `sub` equal to each action id, `data.input` `{ text: "buy milk" }` and `{ title: "buy milk" }`. With only the note action offered, one row. With a 50-character text the title holds the first 40 characters then `…`.
     - `symbolItem({ name: "heart", value: "❤", aliases: ["love"], group: "Emoji" })` has `id: "symbol:heart"`, `kind: "view"`, `title: "❤ heart"`, `sub: "Emoji · U+2764"`, `data: { symbol: "❤" }`.
     - `describe("cold import", ...)` with one test: `vi.resetModules(); await expect(import("./items")).resolves.toBeDefined();`, timeout `30_000` as the third argument of `it`. It goes last so that the module reset cannot touch the cases above, and it needs no new `happy-dom` line: the file already starts with it (the graph reads the shell store). It loads `items.ts` and its whole graph as the first module of a fresh graph, which is what `src/importOrder.ui.test.ts` does for every module but cannot report here (it times out on today's tree). If it fails with a message that names a file and says "Cannot access … before initialization", the cycle runs through `items.ts`'s imports: stop and report the file named in the message. Do not reorder imports by guesswork and do not change a moved body to make it pass. No fetch stub is needed: `items.ts` makes no network call at load, and the existing tests that load `Palette.tsx` do not stub `fetch` before importing it. If the import fails with a fetch error, stop and report it instead of adding a stub.
  6. Run the test again (command in Step 2). Expected: all pass, now against `./items`, the cold-import test included, and the output shows `Test Files 1 passed (1)` and `Tests 13 passed (13)` (8 cases from Step 2, 4 for the moved functions, 1 cold import). A smaller count means a case is missing, or the path is wrong.

- [ ] **Step 5: Repoint `PalettePins.tsx`.** Re-read `ui/shell/src/pages/settings/PalettePins.tsx` lines 1-20. In `loadTitles` (anchor: `async function loadTitles`, line 13-16) change `await import("../../frame/Palette")` to `await import("../../frame/picker/items")`. Keep it a dynamic import (the comment above it says the palette module is split out of the first load; `items.ts` keeps that: it is still only loaded on demand). Replace the doc comment on line 12 (`/** The palette's titles by item id. Loaded with the palette module (it is split out of the first load). */`) with exactly: `/** The palette's titles by item id. Loaded with the picker's item builders (they are split out of the first load). */`. Nothing else. `ui/shell/src/pages/settings/palettePins.ui.test.ts` does not mock `Palette` and must pass unedited.

- [ ] **Step 6: Searches for the moved names.** For each of `settingsSectionItems`, `optionId`, `topItems`, `crossItems`, `verbItems`, `symbolItem`, `rowKeyHint`, `phoneLeftOut`, `buildItems`, `needsComputerApp`, `CROSS_ICON`, `CALC_ICON`, `NOTE_CREATE`, `TASK_CREATE` run each of these separately over `ui sdk apps tools` (`--include='*.ts' --include='*.tsx' --include='*.mjs' --include='*.js' --include='*.json' --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=target`), with `-rnw`:
  1. direct references and calls: `grep -rnw "<name>"`;
  2. type-level references (`typeof buildItems`, `ReturnType<typeof ...>`): `grep -rn "typeof <name>\|ReturnType<typeof <name>"`;
  3. string literals holding the name (`"buildItems"`, `'phoneLeftOut'`, `vi.spyOn(..., "name")`): `grep -rn "[\"'\`]<name>[\"'\`]"`;
  4. dynamic imports of the module: `grep -rn "import(.*frame/Palette\|import(.*/Palette\"" `;
  5. re-exports and barrels: `grep -rn "export .* from .*Palette\|export \* from"` in `ui/shell/src/frame` and `ui/shell/src`;
  6. tests and mocks: `grep -rn "vi.mock(.*Palette\|vi.doMock(.*Palette"`;
  7. tests and scripts that read `Palette.tsx` as text, once for the module: `grep -rn "Palette.tsx" ui sdk apps tools --include='*.test.ts' --include='*.mjs' --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=target`.
  Expected today: no other source file than those named in Step 4.3 and `PalettePins.tsx` imports any of them. Two exceptions that need no change: `ui/shell/src/frame/palette/barRows.ts` (21, 57, 59, 119) has its own separate `NOTE_CREATE`/`TASK_CREATE` constants (not imports; leave it alone); and searches 4-7 are per module, not per name, so run them once: searches 4-6 hit `App.tsx:21`, `main.tsx:168`, `FrameOverlays.tsx:51`, `palettePrefetch.ui.test.ts`, `paletteModK.ui.test.ts`, `PalettePins.tsx:14` (repointed in Step 5) and the many `palette.*.ui.test.ts` mocks, which load only the `Palette` component and need no change; search 7 hits `leadTile.test.ts` (reads `LEAD_KINDS` and `<LeadTile>` in `Palette.tsx`), `popups.audit.test.ts` (`occlude("palette")`), `leadTile.surfaces.browser.mjs` (imports `Palette`) and two comments (`palette.confirms.ui.test.ts`, `rooms.kinFoundFocusPalette.ui.test.ts`), none of them on moved code. A test that reads the text of a moved name from `Palette.tsx` is a fault: stop and report it. Act only on a hit that imports a moved name. Report any other hit.

- [ ] **Step 7: Verify the phase.** From the repo root, in this order:
  1. Type-check: `node tools/typecheck.mjs --filter @mini/shell --force` (a real run, about 1 minute; tests are type-checked: `ui/shell/tsconfig.json` includes `src`). Passing: exit code 0, no error lines. Then `pnpm typecheck`: exit 0.
  2. Lint: `pnpm lint`, compared with the output kept in Step 1 (Biome rules only). It exits 1 on today's tree, so "exit 0" cannot be the test. Passing: no rule's "now" count is higher than in Step 1 and no new rule appears. A rule whose count fell (unused imports removed) is not an error: put the rule and both counts in the hand-over, and do not run `pnpm lint --update` (it refuses while any count has risen, and it would make `tools/lint-baseline.json` a fifth file; the integrator records it). Then `pnpm lint:style`: exit 0 (new files under `picker/` have no budget, so they must hold none of the literals it counts).
  3. Shell tests, the ten files that cover what moved (the new test and nine existing ones) plus the import-order check, eleven files in all, from the repo root: `pnpm --filter @mini/shell test src/frame/picker/items.test.ts src/frame/palette.ui.test.ts src/frame/palette.keyHint.ui.test.ts src/frame/computerOnlyBar.ui.test.ts src/frame/teamFrameReserve.ui.test.ts src/frame/palette.unlisted.ui.test.ts src/frame/palette.actionSource.ui.test.ts src/frame/palette.settingsSections.ui.test.ts src/pages/settings/trustLedgerKeyboard.ui.test.ts src/pages/settings/palettePins.ui.test.ts src/importOrder.ui.test.ts`. Passing: the output shows `Test Files 11 passed (11)`. The one allowed exception is `src/importOrder.ui.test.ts`, which timed out at 120000 ms on the untouched tree: `Test Files 1 failed | 10 passed (11)` is accepted when the one failed file is that one and its message is only `Test timed out in 120000ms`; say so in the hand-over. Anything else is a fault: stop and report it. That covers another failed file, a file count other than 11 (`--passWithNoTests` reports success for a path that matches nothing, so a wrong path shows as a smaller count), and an unhandled-error report that names `Palette`, `picker/items` or a moved name. `importOrder.ui.test.ts` loads every non-test module, `picker/items.ts` included, as the FIRST module of a fresh graph (`items.ts` pulls in `../commands`, `state/store`, `state/launcher`, `state/pages` without the imports `Palette.tsx` loads before them). If it reports `picker/items.ts`, stop and report it: do not reorder imports by guesswork (the remedy named in that test's header is a lazy `import()` or a leaf module). Because that test may time out before it reaches `items.ts`, the cold-import test in `items.test.ts` (Step 4.5) is the check of this task that does not depend on it, and it must pass.
  4. Whole shell suite: `pnpm --filter @mini/shell test` (about 2.5 minutes). (`node tools/test-js.mjs --filter @mini/shell` is killed by its 300-second limit on today's tree, so it is not used here.) Passing: the same figures as the ones written down in Step 1, plus this task's own new file and tests: the `Test Files` total and its passed figure are each the Step 1 figure plus 1 (`items.test.ts`), the passed `Tests` figure is the Step 1 figure plus 13, and the failed and skipped figures are unchanged. The one failure is still the `importOrder.ui.test.ts` timeout above, with the same 3 unhandled `document is not defined` errors from `src/frame/paneSettle.ts:110` reported against `sidebarPair.ui.test.ts` and `sidebarDndPanes.ui.test.ts`. Any other failed file, or a failure naming `Palette`, `picker/items` or a moved name, is a fault: stop and report it.
  5. Phase-specific: `grep -nw "buildItems\|settingsSectionItems\|phoneLeftOut" ui/shell/src/frame/Palette.tsx` shows only the import line, the re-export line, and the uses at today's 667-668 (`useMemo(() => buildItems(...))`, `phoneLeftOut()`); `wc -l ui/shell/src/frame/Palette.tsx` is about 105 lines lower than before this task (2062 to about 1956 on an untouched file; the grep is the authority); `items.ts` has no `preact` or `Palette` import (`grep -n "preact\|/Palette" ui/shell/src/frame/picker/items.ts` prints nothing).

- [ ] **Step 8: Hand over to the integrator.** List: `ui/shell/src/frame/picker/items.ts` (new), `ui/shell/src/frame/picker/items.test.ts` (new), `ui/shell/src/frame/Palette.tsx`, `ui/shell/src/pages/settings/PalettePins.tsx`. Also list, from Step 7.2, each lint rule whose count fell, with both counts, and say whether `importOrder.ui.test.ts` timed out. Say that `CROSS_ICON` is exported from `items.ts` as contract section 3 declares; `P`'s reel card imports it. Suggested commit message: `Picker: move the palette's item builders into picker/items.ts, pinned by a test written first`. Run no git commands.

### Task 4: Split risk and digit rules out of barRows.ts

**Depends on:** task 2 (`picker/types.ts`).

Five files, no more. All paths are under `ui/shell/src/frame/` (paths are from the repo root). Agents run no git commands in this repo.

**What this task is.** `palette/barRows.ts` holds two groups of pure rules that the merged picker needs outside the bar: the "ask first" rules (`isRisky`, `riskSentence`, `commandAsks`, `commandAskSentence`) and the ⌘/Ctrl+1-9 rule (`digitPick`). Move them, unchanged, into new files under `picker/`. `barRows.ts` re-exports them, so no importer changes and `barRows.test.ts` passes without an edit. Nothing about behaviour changes.

**Files:**
- Create: `ui/shell/src/frame/picker/risk.ts`
- Create: `ui/shell/src/frame/picker/digits.ts`
- Modify: `ui/shell/src/frame/palette/barRows.ts:175-209` (anchor: the divider comment `// ---------------------------------------------------------------- confirm if risky (SRC-06)` through the end of `digitPick`, the last function in the file) and `:11` (anchor: `import { commandRisky } from "../../state/sayIt";`)
- Test: `ui/shell/src/frame/picker/risk.test.ts` (new)
- Test: `ui/shell/src/frame/picker/digits.test.ts` (new)
- Not touched, must pass unedited: `ui/shell/src/frame/palette/barRows.test.ts` (it imports all five names from `./barRows`, line 7).

**Interfaces:**
- Consumes:
  - `PaletteItem` from `./types` (made by task 2; contract 2.1 re-exports it: `export type { PaletteItem, PaletteKind, UsageCounts } from "../../state/rank"`). `ui/shell/src/frame/picker/types.ts` must exist before you start. If it does not, task 2 has not landed: stop and tell the integrator. Do not import from `../../state/rank` instead.
  - `ActionInfo` from `@mini/types` (type only), and `commandRisky(c: { icon?: string; keywords: readonly string[] }): boolean` from `../../state/sayIt` (`state/sayIt.ts:371`; that module has no imports, so a test needs no DOM).
- Produces (exact, copied from `barRows.ts:177-209`):
  - `picker/risk.ts`:
    - `export const isRisky: (a: Pick<ActionInfo, "sideEffect">) => boolean`
    - `export function riskSentence(a: Pick<ActionInfo, "sideEffect" | "title" | "appName">): string`
    - `export function commandAsks(it: Pick<PaletteItem, "kind" | "icon" | "keywords" | "data">): boolean`
    - `export function commandAskSentence(it: Pick<PaletteItem, "title" | "sub">): string`
  - `picker/digits.ts`:
    - `export function digitPick(e: Pick<KeyboardEvent, "code" | "key" | "altKey" | "shiftKey">, mod: boolean): number | null`

**What `barRows.test.ts` already pins (do not repeat it).** `barRows.test.ts:44-83`:
- `isRisky` over `none, local, external, destructive` (`:46`).
- `riskSentence`: external with `appName: "Mail"`, and destructive with no `appName` (`:47-48`).
- `commandAsks`: the `trash` icon, the `discard` word, a `system` row with `systemId: "clipboardClear"`, `quitMini` and `history/rewind/undo` giving false, view rows with `appId`/`viewId` or `route` giving false, a `kind: "action"` row, and a view row with `command: "x"` but no icon (`:53-62`).
- `commandAskSentence`: a normal `sub`, `sub: "Wipe history; "`, and no `sub` (`:66-69`).
- `digitPick`: `Digit1`→0, `Digit9`→8, `Digit0`→null, `mod=false`→null, `shiftKey`→null, `altKey`→null (`:76-81`).

The new tests below cover only what that list leaves out.

---

- [ ] **Step 1: Write the failing tests**

First, before you create any file, run `pnpm lint` from the repo root and keep its per-rule counts: step 5 compares against them. The untouched tree already fails the ratchet, so a failing exit is expected here.

Create `ui/shell/src/frame/picker/risk.test.ts`. There is no `// @vitest-environment happy-dom` line: nothing here touches the DOM, and `state/sayIt.ts` imports nothing (`state/sayItRisk.test.ts` is the same kind of test and has no directive). Style copies `barRows.test.ts`: `describe`/`it` from vitest, `toBe`, a small row helper, one-line `expect`s. Each of the two new test files opens with one cold first-import test for its own module: `vi.resetModules()`, then `await expect(import("./risk")).resolves.toBeDefined()` (`./digits` in the other file), with a `30_000` limit. `src/importOrder.ui.test.ts` ends in its own timeout on this tree and cannot name a module that fails, so this test is what proves a new module loads first, in a fresh graph, without an import cycle. A failure that says "Cannot access … before initialization" is a cycle in the new file: fix the file.

```ts
// The picker's ask-first rules (SRC-06), pure. What `palette/barRows.test.ts` already pins is not repeated here:
// these are the corners it leaves out, as the rules behave today.
import { describe, expect, it, vi } from "vitest";
import type { PaletteItem } from "./types";
import { commandAskSentence, commandAsks, isRisky, riskSentence } from "./risk";

describe("risk, first import", () => {
  it("loads as the first module of a fresh graph", async () => {
    vi.resetModules();
    await expect(import("./risk")).resolves.toBeDefined();
  }, 30_000);
});

const cmd = (kind: PaletteItem["kind"], data: unknown, icon?: string, keywords?: string[]): Pick<PaletteItem, "kind" | "icon" | "keywords" | "data"> => ({ kind, icon, keywords, data });

describe("riskSentence", () => {
  it("names the app on a delete too", () => {
    expect(riskSentence({ sideEffect: "destructive", title: "Purge", appName: "Mail" })).toBe("Purge deletes or overwrites something in Mail and may not be undone.");
  });
  it("says Mini when the app name is empty on a send", () => {
    expect(riskSentence({ sideEffect: "external", title: "Send", appName: "" })).toBe("Send sends data out of Mini.");
  });
  it("does not check isRisky itself: anything that is not destructive reads as a send", () => {
    expect(isRisky({ sideEffect: "local" })).toBe(false);
    expect(riskSentence({ sideEffect: "local", title: "Save", appName: "Notes" })).toBe("Save sends data out of Mini through Notes.");
  });
});

describe("commandAsks, the corners", () => {
  it("counts the trash icon alone, with no keywords at all", () => {
    expect(commandAsks(cmd("view", { command: "tape.forgetHour" }, "trash"))).toBe(true);
  });
  it("counts the delete word alone, on any icon", () => {
    expect(commandAsks(cmd("view", { command: "x" }, "gear", ["delete"]))).toBe(true);
  });
  it("needs the row's own kind to match the data it carries", () => {
    expect(commandAsks(cmd("system", { command: "tape.forgetHour" }, "trash"))).toBe(false);
    expect(commandAsks(cmd("view", { systemId: "clipboardClear" }, "trash"))).toBe(false);
  });
  it("needs a string command or systemId, and some data", () => {
    expect(commandAsks(cmd("view", { command: 5 }, "trash"))).toBe(false);
    expect(commandAsks(cmd("system", { systemId: 5 }, "trash", ["delete"]))).toBe(false);
    expect(commandAsks(cmd("view", undefined, "trash", ["delete"]))).toBe(false);
  });
});

describe("commandAskSentence, the corners", () => {
  it("falls back to the title when the line is only blanks or marks", () => {
    expect(commandAskSentence({ title: "Clear", sub: "   " })).toBe("Clear. This may not be undone.");
    expect(commandAskSentence({ title: "Clear", sub: ";. " })).toBe("Clear. This may not be undone.");
  });
  it("cuts every mark at the end, not just one", () => {
    expect(commandAskSentence({ title: "Clear", sub: "  Wipe it all.;: " })).toBe("Wipe it all. This may not be undone.");
  });
});
```

Create `ui/shell/src/frame/picker/digits.test.ts`. It pins the rule the bar keeps at the cut-over (contract 9.4): `code` `Digit1-9` first, else `key` `1-9`; no Numpad branch; no composing or repeat guard; `ctrlKey`/`metaKey` are never read (the caller passes `mod`).

```ts
// ⌘1 to ⌘9 on the bar's numbered list (SRC-17), as `digitPick` reads it today (contract 9.4: the bar keeps this rule).
// `palette/barRows.test.ts` pins Digit1/9/0, no mod, Shift and Alt: not repeated here.
import { describe, expect, it, vi } from "vitest";
import { digitPick } from "./digits";

describe("digits, first import", () => {
  it("loads as the first module of a fresh graph", async () => {
    vi.resetModules();
    await expect(import("./digits")).resolves.toBeDefined();
  }, 30_000);
});

const k = (code: string, key: string, o: Partial<KeyboardEvent> = {}) => ({ code, key, altKey: false, shiftKey: false, ...o });

describe("digitPick, the corners", () => {
  it("reads `code` first, so a layout that types other characters on the number row still works", () => {
    expect(digitPick(k("Digit1", "&"), true)).toBe(0);
    expect(digitPick(k("Digit3", "9"), true)).toBe(2);
  });
  it("falls back to `key` when `code` is no Digit", () => {
    expect(digitPick(k("KeyQ", "5"), true)).toBe(4);
    expect(digitPick(k("", "7"), true)).toBe(6);
  });
  it("has no Numpad branch: a Numpad code counts only when `key` itself is the digit", () => {
    expect(digitPick(k("Numpad1", "End"), true)).toBeNull();
    expect(digitPick(k("Numpad1", "1"), true)).toBe(0);
  });
  it("takes only a single digit 1-9 on `key`", () => {
    expect(digitPick(k("KeyQ", "0"), true)).toBeNull();
    expect(digitPick(k("KeyQ", "10"), true)).toBeNull();
    expect(digitPick(k("KeyQ", "a"), true)).toBeNull();
  });
  it("has no composing or repeat guard, and reads no ctrlKey or metaKey: `mod` is the caller's", () => {
    const held = { ...k("Digit1", "1"), isComposing: true, repeat: true, ctrlKey: false, metaKey: false };
    expect(digitPick(held, true)).toBe(0);
  });
  it("reads a missing `code` or `key` as empty", () => {
    expect(digitPick({ key: "4", altKey: false, shiftKey: false } as never, true)).toBe(3);
    expect(digitPick({ code: "Digit2", altKey: false, shiftKey: false } as never, true)).toBe(1);
    expect(digitPick({ code: "KeyQ", altKey: false, shiftKey: false } as never, true)).toBeNull();
  });
});
```

Result to check: both files exist and are type-correct once step 3 lands. (The `held` object is passed through a variable on purpose: a literal with extra keys would fail TypeScript's excess-property check against `Pick<KeyboardEvent, ...>`.)

- [ ] **Step 2: Run them and see them fail**

```
pnpm --filter @mini/shell test src/frame/picker/risk.test.ts src/frame/picker/digits.test.ts
```

Expected: both files fail to load (no tests run), each with a Vite import error like `Failed to resolve import "./risk" from "src/frame/picker/risk.test.ts". Does the file exist?` and the same for `./digits`. Summary: `Test Files  2 failed (2)`. If instead a test fails on an assertion, the module already exists: stop, the task is not at the state this plan assumes.

- [ ] **Step 3: Implement (move, unchanged)**

Re-read `palette/barRows.ts` (line numbers shift if an earlier task touched it). Then, in this order:

1. **Create `picker/risk.ts`.** Header comment, exactly: `// The ask-first rules (SRC-06): which actions and commands wait for a second press, and what they say. Pure. Moved out of palette/barRows.ts.` Imports, exactly:
   ```ts
   import type { ActionInfo } from "@mini/types";
   import { commandRisky } from "../../state/sayIt";
   import type { PaletteItem } from "./types";
   ```
   `commandRisky` stays in `state/sayIt.ts`; it is already in the base graph (head, Base chunk), so this import is allowed. Do not move it and do not stop on it. Body: **move unchanged** `barRows.ts:177-199`, from `export const isRisky = ...` (`:177`; it has no doc comment) to the closing `}` of `commandAskSentence`. That is four exports: `isRisky`, `riskSentence`, `commandAsks` and `commandAskSentence`. The one-line comment at `:178` goes directly above `riskSentence`, the long comment at `:185-189` above `commandAsks`, and the one at `:195` above `commandAskSentence`; keep the blank lines between the functions as they are. Do not change a word of the sentences: they are fixed copy, pinned by `barRows.test.ts:47-48, 66-69`. It must not import from `palette/barRows` (that would be a cycle once `barRows.ts` re-exports from here).
2. **Create `picker/digits.ts`.** Header comment, exactly: `// The Cmd/Ctrl+1-9 rule of the bar's numbered list (SRC-17). Pure. Moved out of palette/barRows.ts.` No imports (the type `KeyboardEvent` is the global DOM one). Body: **move unchanged** `barRows.ts:203-209`, the doc comment starting `/** The row ⌘1 … ⌘9 (Ctrl elsewhere) picks` and `export function digitPick(...)`. Keep the regex line as it is: `/^Digit([1-9])$/.exec(e.code ?? "") ?? /^([1-9])$/.exec(e.key ?? "")`.
3. **Compare before you cut.** Re-read `barRows.ts:177-209` and the two new files side by side. Each moved body must match the old text character for character: the sentences, the regex line and every doc comment. Only the new header comment and the import lines are new. Fix a difference in the new file before you go on: after the next item the old lines are gone.
4. **Edit `palette/barRows.ts`.**
   - Delete `:175-209` (from the `// ---- confirm if risky (SRC-06)` divider to the end of the file; this includes the `// ---- ⌘1 to ⌘9 (SRC-17)` divider at `:201`) and put this in its place:
     ```ts
     // ---------------------------------------------------------------- moved: confirm if risky (SRC-06), ⌘1 to ⌘9 (SRC-17)

     // These live in ../picker/risk and ../picker/digits now. Re-exported here so the files that import them from "./barRows" need no change.
     export { commandAskSentence, commandAsks, isRisky, riskSentence } from "../picker/risk";
     export { digitPick } from "../picker/digits";
     ```
   - Delete the line `import { commandRisky } from "../../state/sayIt";` (`:11`): after the move nothing else in the file uses it (`:187` is a comment). **Keep** `import type { ActionInfo } from "@mini/types"` (`:9`) and `import type { PaletteItem } from "../../state/rank"` (`:10`): `selectionItems`, `selectionKey`, `becomeItems`, `webItem` and `nothingMatches` still use them (`:47, 104, 127, 158, 167`).
   - Leave the header comment at the top of `barRows.ts` alone.

**Importers: none are repointed in this task.** The four importers of the moved names stay on `./barRows`; no Plan 1 task repoints them: `Palette.tsx` (all five names; the import line that starts `import { SELECTION_GROUP_KEY, SEL_FIND_ID`), `paneRun.ts:28` (`isRisky`, `riskSentence`), `PhoneShell.tsx:26` (`isRisky`), `palette/barRows.test.ts:7` (all five). `palette/barWhy.ts:8` and `palette/barWhy.test.ts:6` import `SELECTION_GROUP_KEY`, which does not move.

**Searches to run (one each, separately).** Search the whole `ui/`, `sdk/`, `tools/` and `docs/` trees, not just `ui/shell/src`; skip `node_modules`:
1. Direct references: `isRisky`, `riskSentence`, `commandAsks`, `commandAskSentence`, `digitPick`. Expected hits, as counts per file (matching lines, whole-word search): `Palette.tsx` 10 lines (1 import at the top, 9 uses); `paneRun.ts` 6 lines (`:28, 73, 79, 80, 87, 170`); `PhoneShell.tsx` 2 lines (`:26, 97`); `barRows.ts` (the five definitions, then the two re-export lines); `barRows.test.ts`; the new `picker/` files. The `Palette.tsx` line numbers are not fixed, because tasks 1 and 3 edit that file first: compare the count, not the numbers. `paneRun.ts` and `PhoneShell.tsx` are not edited by any earlier task, so their lines should hold. `docs/design/mini-vision/SHELL-IDEAS-BUILT.md:3415, 3418` mentions `commandAskSentence` in prose: leave it. The files under `docs/superpowers/` (the plan, the roadmap and the contract) name these functions too: ignore them.
2. Type-level references: `Pick<ActionInfo, "sideEffect"` and `Pick<PaletteItem, "kind" | "icon"` signatures, and `typeof isRisky` / `ReturnType<typeof digitPick>`. Expect none outside the moved code.
3. String literals: `"isRisky"`, `"riskSentence"`, `"commandAsks"`, `"commandAskSentence"`, `"digitPick"`. Expect none, except the `describe("riskSentence", ...)` title in your own `picker/risk.test.ts`; hits under `docs/superpowers/` are the plan's own text: ignore them.
4. Dynamic imports and `require(`: any `import("…/barRows")` or `require("…/barRows")`. None today (all six importers are static).
5. Re-exports and barrels: any `export … from "…/barRows"`. None today; after this task the only ones are the two you add in `barRows.ts`.
6. Tests and mocks: `vi.mock("…/barRows")` and the tests listed under item 1. None mock it today.

- [ ] **Step 4: Run the tests and see them pass**

```
pnpm --filter @mini/shell test src/frame/picker/risk.test.ts src/frame/picker/digits.test.ts src/frame/palette/barRows.test.ts
```

Expected: `Test Files  3 passed (3)`; `risk.test.ts` shows 10 tests (1 + 3 + 4 + 2), `digits.test.ts` 7 (1 + 6), `barRows.test.ts` unchanged from before (its file is not edited). No `.skip`, no snapshot written.

If a new assertion fails because the expected string differs from what the moved code returns, the code is the truth: compare the expected string with the strings `barRows.test.ts:47-48, 66-69` pins (they pass on the old text) and fix the **test**, not the sentence. Only if `picker/risk.ts` or `picker/digits.ts` differs from what you compared in step 3, item 3, is there a bug in your move.

- [ ] **Step 5: Verify the phase**

Run from the repo root unless noted. Do not run git.
1. Types (the shell's tests are type-checked, `ui/shell/tsconfig.json` `include: ["src", "*.ts"]`): `node tools/typecheck.mjs --filter @mini/shell`, then `pnpm typecheck` once at the end. Pass: exit 0 and a `✓ typecheck:` line (the cache key is a content hash, so the run after your edits is a real one). Typical failure: an unused import left in `barRows.ts` is not a tsc error here, so check step 3's list by eye too: `commandRisky` must be gone from `barRows.ts`.
2. Lint: `pnpm lint`, then `pnpm lint:style`. The untouched tree already fails the `pnpm lint` ratchet, so a failing exit alone is not this task's fault. Pass: no rule's count is higher than in the run you kept at the start of step 1, and no rule appears that is not in that run (the ones these files can move are `noUnusedImports` and `useImportType`); report any changed count by rule name. `pnpm lint:style` must pass: no CSS is touched and this task adds no style literals. This repo has no ESLint; do not run `eslint`. If Biome flags the re-export lines in `barRows.ts`, report it to the integrator instead of changing the baseline. The shell tests for this task are the files in item 3. The full shell suite (`pnpm --filter @mini/shell test`, about 138 s) is the integrator's gate after the task; it already fails before any edit, on the one `importOrder` test that times out (see item 3), so read it against that start: the same one failing file, the file count up by 2 and the test count up by 17. Do not use `node tools/test-js.mjs --filter @mini/shell`: it stops at 300 s on the untouched tree.
3. Shell tests that load the moved names: `pnpm --filter @mini/shell test src/frame/palette src/frame/picker src/frame/paneRun src/frame/phoneShell.ui.test.ts src/frame/recdo.ui.test.ts`. Vitest filters match by substring, so `src/frame/palette` runs the whole `src/frame/palette/` folder and every `src/frame/palette.*.ui.test.ts` file (about 60, including `palette.confirms.ui.test.ts` and `palette.keyboard.ui.test.ts`), and `src/frame/paneRun` runs `paneRun.test.ts`. `src/frame/phoneShell.ui.test.ts` loads `PhoneShell.tsx` and `src/frame/recdo.ui.test.ts` loads `paneRun.ts`. That width is intended: those are the tests that load the moved names through `Palette.tsx`, `PhoneShell.tsx` and `paneRun.ts`. Pass: every file passes. If `phoneShell.ui.test.ts` or `recdo.ui.test.ts` fails, say whether it would also fail with your edit to `barRows.ts` undone: the only change these two can see is the re-export. Report it and stop. The two new files must import nothing but `@mini/types` (type only), `../../state/sayIt` and `./types` (type only); the cold first-import tests in step 1 prove they load first in a fresh graph. `commandRisky` stays in `state/sayIt.ts`; it is already in the base graph (head, Base chunk), so the import is allowed. Do not run `src/importOrder.ui.test.ts` yourself: it loads every module under `src/` with a 120 s limit, times out on the untouched tree, and cannot name a module that fails. The integrator may run it once; a timeout there is the start, not a finding.
4. Phase-specific checks:
   - `barRows.test.ts` is byte-identical to before: you did not open it for editing.
   - `barRows.ts` has no function bodies for the five names any more; it re-exports them (read `barRows.ts` again after the edit, from the divider to the end, and confirm exactly the two `export … from` lines).
   - `picker/risk.ts` and `picker/digits.ts` hold the old bodies unchanged: you compared them in step 3, item 3, before the cut; the tests in step 4 pass on them.
   - Each of `risk.test.ts` and `digits.test.ts` has its cold first-import test (`vi.resetModules()`, dynamic `import()`, `30_000`) and it passes.
   - Neither new file imports from `palette/barRows` or any `Palette.tsx` path.
   - No other file under `ui/shell/src/` changed (five files only: two created, one modified, two tests created).

- [ ] **Step 6: Hand over to the integrator**

Files changed:
- Created: `ui/shell/src/frame/picker/risk.ts`, `ui/shell/src/frame/picker/digits.ts`, `ui/shell/src/frame/picker/risk.test.ts`, `ui/shell/src/frame/picker/digits.test.ts`
- Modified: `ui/shell/src/frame/palette/barRows.ts` (the ask-first rules and `digitPick` now re-exported from `../picker/risk` and `../picker/digits`; the unused `commandRisky` import removed)

Suggested commit message:
```
Picker: move the ask-first and digit rules out of barRows.ts

isRisky, riskSentence, commandAsks and commandAskSentence now live in frame/picker/risk.ts, digitPick in
frame/picker/digits.ts, moved unchanged. barRows.ts re-exports them for its importers, so no importer
changes and barRows.test.ts passes as it was. New tests pin the corners barRows.test.ts left out, including
the bar's digit rule (Digit or `key`, no Numpad branch, no composing or repeat guard) that the picker keeps.
```

Report any check in step 5 you could not run, by name. Say so plainly rather than marking the step done.

### Task 5: Record the ranked list from today's code

**Depends on:** tasks 2 and 3 (`types.ts`; the item builders `buildItems`, `topItems` and the rest it records).

Recording only. No behaviour change, no edit to any existing file. Four new files, so the five-file limit holds. Paths are from the repo root. Cut the work in two halves if you like (fixtures and recording first, DOM test second), but hand it over as one phase.

**Line numbers.** Every `Palette.tsx:N` in this task is a line of the file as it is before task 1. Tasks 1 and 3 change that file (task 3 moves the lines `:126-262`, among them `buildItems`, `optionId` and `topItems`, into `picker/items.ts`), so find each cited line by the code quoted next to it, never by its number. Every number is today's line, kept only as a rough guide. `picker/types.ts` and `picker/items.ts` are created by earlier tasks and are read in Step 3.

**Goal.** Freeze what today's list code gives for the nine places and the locked state, with every lab switch off, so that task 7 (`buildList`) can be proved equal to it. "Nine places": the top list (`"all"`) plus the eight scopes of `CorePlace`: `actions`, `apps`, `views`, `settings`, `clipboard`, `windows`, `snippets`, `emoji` (`type PaletteScope =` and `const SCOPES: { value: PaletteScope; label: string }[] = [` in `Palette.tsx`; today's lines 111 and 115-125). It also freezes the workspace place ("This workspace", `scopedOn` at `:483`): other apps' hits grouped by app through `groupByApp` (the `if (scopedOn) {` block in `ranked` and the `if (scopedOn) return` line in `groups`; today's lines 703-711 and 819). That place is core, not a lab, so it is recorded here, with one case.

**Files:**
- Create: `ui/shell/src/frame/picker/rankPool.fixtures.ts`
- Create: `ui/shell/src/frame/picker/__golden__/rank.json` (written by the recording run in Step 3, then committed)
- Create: `ui/shell/src/frame/picker/rankPool.golden.test.ts`
- Create: `ui/shell/src/frame/picker/rankPool.dom.ui.test.ts` (it needs happy-dom, so the name ends `.ui.test.ts`; `.tsx` tests are skipped by `vitest` `include`)
- Read only (do not edit): `ui/shell/src/frame/Palette.tsx`, `ui/shell/src/state/rank.ts`, `ui/shell/src/frame/palette.ui.test.ts` (its mock block, lines 1-52 (`beforeEach` at 47, `afterEach` at 52), is the model for the DOM test).

**Interfaces:**
- Consumes (from tasks 2 and 3): `PaletteItem`, `PaletteGroup`, `PaletteScope`, `Place`, `Pools`, `BuildListInput`, `BuiltList` from `./types`; `topItems`, `crossItems`, `verbItems`, `symbolItem`, `buildItems`, `optionId` from `./items` (task 3 moved them; their signatures are unchanged, contract 3). From outside `picker/`, unchanged (imports as in `Palette.tsx`, paths rewritten for `picker/`): `rankItems`, `recentItems`, `groupByKind`, `pinCommandTitleMatch` from `../../state/rank` (the import near the top of `Palette.tsx`; do not import `SCOPE_KINDS` or `type Scope`: only the `pinned` block read them and Rule R deletes it, so they would be unused imports. Import only what the kept code reads); `CROSS_MIN_CHARS`, `currentHits`, `matches`, `type CrossKind` from `../../state/crossSearch` (`:75`); `calculate` from `../../state/calc` (`:72`); `BUILTIN_SNIPPETS`, `SYMBOLS`, `symbolMatches` from `../palette/content` (`:85`); `formatRelativeTime` from `../palette/system` (`:89`); `LINK_GROUP_KEY`, `LINK_GROUP_TITLE` from `../palette/linkRow` (`:77`); `placeSkills`, `skillRows`, `SKILLS_GROUP_KEY` from `../palette/agentSkills` (`:82`); `groupByApp` from `../palette/scope` (`:80`; `scope.ts:24`, outside `picker/`, imported unchanged). `type ActionInfo` from the SDK types, the way `Palette.tsx` imports it (find it by name).
- **`APP_SEARCHED` is not an import.** It is a local, unexported const at `Palette.tsx:133` (`const APP_SEARCHED: ReadonlySet<CrossKind> = new Set<CrossKind>(["note", "file", "task"]);`). Task 7 does not move it either: `rankPool.ts` gets a private copy, `Palette.tsx` keeps its const, and the fixtures keep theirs. Here, copy that one line into the fixtures file, above `legacyBuildList`, with the comment `// as in Palette.tsx (const APP_SEARCHED)`.
- Produces, all exported from `rankPool.fixtures.ts`:
  - `legacyBuildList(input: BuildListInput): BuiltList`, a frozen copy of the `Palette.tsx` memos at `:680-867` (anchors below), nothing imported from `./rankPool`.
  - `ACTIONS: ActionInfo[]`, the two actions both tests use.
  - `interface Case { id: string; query: string; place: Place; locked: boolean }` and `CASES: readonly Case[]`.
  - `inputFor(c: Case): BuildListInput`, the one place where the fixture pools are built.
  - `PENDING: readonly { id: string; why: string }[]`.
  - `shape(b: BuiltList): RecordedCase` with `interface RecordedCase { groups: [string, string, string[]][]; flat: string[]; found: number; noMatch: boolean }` (a group is `[g.key ?? g.kind, g.title, item ids]`).
  `rankPool.fixtures.ts` has no top-level effects: at module level it declares types, constants and functions and nothing else (no signal write, no `buildItems` call, no file access, no `console` call). Every pool is built inside `inputFor`.
  `DOM_SKIPPED` is not produced here; it is a local constant in `rankPool.dom.ui.test.ts`. Nothing else is defined or used by this task.

**Rule that matters most.** `legacyBuildList` is a copy, not a refactor. Do not tidy, rename, "fix" or simplify the copied code. Task 7 is only worth anything if this copy still says what `Palette.tsx` says today. If a line looks wrong, copy it anyway and put a comment `// as in Palette.tsx` above it. The only allowed departures are the lab removals below.

---

#### What `legacyBuildList` is made of

Anchors (find these again by search; line numbers shift if earlier tasks touched the file):
- Start: `const ranked = useMemo(() => {` (`:680`), the first statement is `const query = q.trim();`.
- Middle: `const groups = useMemo(() => {` (`:818`).
- End: the line `}, [ranked, q, ownLead, paneApp, usage, reelFocus, pastedRow, linkItem, undoAsk, scopedOn, installedApps, wsName, all, scope, locked, standalone]);` (`:867`).

The function body is those two memos in order, `ranked` first and `groups` second (without `useMemo` and without the dependency arrays), with `return { groups, flat: groups.flatMap((g) => g.items), found: ranked.found, noMatch }`.

Write each memo as an immediately called arrow function so that its `return` statements keep today's meaning: `const ranked = (() => { <ranked body> })();` and `const groups = (() => { <groups body> })();`. The copied bodies keep their early returns (`if (scopedOn) { return ... }` in `ranked`, `if (scopedOn) return ...` in `groups`); a plain statement list would end `legacyBuildList` at the first early return and the second memo would never run. Declare `const noMatch = false; // lab branch removed: bar verdict` ONCE, as a statement of `legacyBuildList` itself, after `ranked` and before `groups` (write it `const noMatch: boolean = false;` if `tsc` narrows it to the literal and complains). Do not declare it inside the `groups` body: the line `"noMatch" in ranked && ranked.noMatch` at `:821` and its two readers (`noMatchOrder`, `leadWithApp`) are deleted, so a copy left in the body would be an unused local and the lint ratchet fails on a new `noUnusedVariables`. The final `return` reads the outer constant. In the workspace place the early return at `:819` means `noMatch` stays `false`, which is today's value too (the old code never reads it on that path).

Type adjustments in the copy (items 1 and 3; item 2 needs none), and no others besides the Rule R deletions (each gets a one-line comment saying why, so task 7's reader sees it was deliberate):
1. `input.cross` is a `CrossView` whose `hits` are `readonly`, while `currentHits` takes a mutable `Pick<CrossResult, "workspace" | "hits">` (`state/crossSearch.ts`, contract 2.4). Write `currentHits({ workspace: cross.workspace, hits: [...cross.hits] }, ws)`, as task 8 does.
2. `skillRows` takes `readonly PaneSkill[]` and `Pools.skills.skills` is typed `readonly PaneSkill[]` in contract 2.4, so the call needs no cast and no `PaneSkill` import (task 7 writes it the same way). If `tsc` still reports a mismatch, `types.ts` differs from the contract: report it to the integrator, do not cast.
3. `all` is `readonly PaletteItem[]` (from `input.pools.all`) and `rankItems` takes a mutable `PaletteItem[]`. Write `let pool: PaletteItem[] = [...all];` where the old code has `let pool = all` (behaviour unchanged: the old code only reassigns `pool` to new arrays and filters it, it never mutates it).

**Substitutions.** Every free name in the copied lines must come from `input`. Source lines are in `Palette.tsx`.

| Name in `Palette.tsx` | In `legacyBuildList` | Source line (today's, a rough guide) |
|---|---|---|
| `q` | `input.query` (raw, untrimmed; the old code uses both `q` and `q.trim()`) | `:363` |
| `scope` | `legacyScope(input)` (below) | `:370` |
| `all` | `input.pools.all` | `:667` |
| `calc`, `linkHits` | `input.pools.calc`, `input.pools.links` | `:672`, `:673` |
| `agent` | `input.agent` | `:671` |
| `cross`, `ws` | `input.cross`, `input.workspace.id` | `:494`, `:481` |
| `usage` | `input.usage` (a `Map`, see the fixtures) | `:502` |
| `actions` | `input.pools.actions` | `:387` |
| `snippets` | `input.pools.snippets` | `:374` |
| `locked`, `standalone` | `input.locked`, `input.standalone` | `:404`, `:362` |
| `clipEntries`, `osApps` | `input.pools.clipboard`, `input.pools.sysApps` | `:406` |
| `tilingItems`, `systemItems` | `input.pools.tiling`, `input.pools.system` | `:669`, `:670` |
| `linkItem` | `input.pools.link` | `:559` |
| `skillPane` | `!input.locked && input.pane && input.agent && input.pane.appId === input.agent.id ? input.pane.id : null` (the line at `:534` with `input` names; skills are core, not a lab) | `:534` |
| `paneSkills` | `input.pools.skills`. Today a `useState` of `{ itemId, skills }`; the contract's `Pools.skills` is `{ paneId, itemId, skills } \| null` (2.4). Keep the copied test `paneSkills.itemId === skillPane` as it is | `:535` |
| `paneApp` | `input.pane ? input.pane.appName : ""` (`:532` is `pane ? itemTitle(pane).app : ""`; one-picker-contract.md section 2.2 `PaneRef.appName`) | `:532` |
| `formatRelativeTime(entry.copiedAt)` | unchanged call (one argument; it reads the real clock for the second). The fixtures keep `clipboard` empty, so it is never reached in the recording | `:747` |
| `const now = Date.now()` | deleted with the `answers` and `undo` code that was its only reader (a lab branch, see below) | `:810` |

(`installedApps` becomes `input.pools.installed`, read only by the workspace branch's app-name lookup (`(id) => installed.get(id)?.name`; the host builds that map from `appById`, task 7). `wsName` was read only by the deleted recall title, so it leaves the dependency array; the copy does not read `input.workspace.name`.)

**Lab-off constants and what a lab-only branch becomes.** The names below are the lab-driven values and have these values when every switch is off: `barOn = false`, `recallOn = false`, `pinIds: string[] = []`, `seedSel = null`, `ownLead = null`, `barApp = null`, `pastedRow = null`, `undoAsk = null`, `undoNow = null`, `answerList = []`, `stops = []`. Write a name as a literal `const` at the top of the function, with the comment `// labs off` so task 7's reader sees what was frozen, only if a line the copy keeps still reads it; give it a type annotation that keeps TypeScript from narrowing it to a literal where a copied line compares it (`const source: string = "everywhere"` style). A name that no kept line reads is not written: Rule R deletes its readers, and the `// lab branch removed` comment at each deletion names it. The finished copy has no unused local (an unused `const` raises Biome's `noUnusedVariables` count, and the lint ratchet fails on a rise). Check each name against the `ranked` memo's dependency array (`:816`) so that none is missed. `scopedOn` is not on this list: it is core, and the copy defines it from the input (see the table row for `:483`).

**One rule for every branch (Rule R).** Delete a statement or branch when it reads a name from the list above or calls a function from a lab module. Keep every other line character for character. If a variable is left that only deleted code read, delete it too. Mark each deletion with a one-line comment `// lab branch removed: <names>`. Do not leave a dead `if` whose body needs a lab import, and do not leave a copy that would fail `tsc` (for example `source === "themes"` on a constant `"everywhere"` is TS2367, which is why those branches are deleted, not kept dead).

The table gives the call for every lab-touched piece. **Line numbers are `Palette.tsx`.**

| Piece | Lines | Keep / delete | Why |
|---|---|---|---|
| `if (source === "themes") {...}` (needs `BUILTIN_PACKS`, `userPacks`, `galleryList`, `installedPacks`, `themePackPref`, `isUserPack`, `themeRows`) | `:686-694` | delete | reel lab off; `// lab branch removed: themes reel` |
| `if (reelFocus) {...}` (reads `cross.source`, which `CrossView` does not have; uses `reelKinds`, `stops`) | `:695-702` | delete | same; `// lab branch removed: reelFocus` |
| `const scopedOn = !standalone && !locked && paletteScoped.value && scope === "all";` (outside the copied range; add it as the first line of the function) | `:483` | keep, with `paletteScoped.value` replaced by `input.place.kind === "workspace"` | `paletteScoped` is a signal the old code sets from the place; the input carries the place |
| `if (scopedOn) {...}` in `ranked` | `:703-711` | keep; delete only the `const recall = ...` statement (reads `recallOn`, `recallThingItems`, `recallPaletteItems`) and the `recall` property of the returned object | `// lab branch removed: recallOn`. The return is `{ items: crossItems(shownCross), own: undefined, found: shownCross.length }` |
| `if (scopedOn) return withScopedRecall(groupByApp(...), ...)` in `groups` | `:819` | keep as `return groupByApp(ranked.items, (id) => input.pools.installed.get(id)?.name);` | `// lab branch removed: recallOn (recall rows, withScopedRecall)`. With no recall rows `withScopedRecall` returns the app groups unchanged, so nothing is lost |
| `recallThingItems`, `recallPaletteItems`, `recallClueItems` push | `:780` | delete outright (not behind a lab test at the call site; the functions return `[]` themselves when `labRecall` is off: `recallCommands.ts:111,165,214`) | `// lab branch removed: recall` |
| `intentTilePaletteItems` push | `:782` | delete outright (self-gated on `labIntentTile`, `intentTileCommands.ts:21`) | `// lab branch removed: intenttile` |
| `kinOneRowsCapped(rankItems(...))` | `:795` | keep the inner call: `const standard = standardScope ? [] : rankItems(locked ? pool.filter((i) => i.kind !== "action") : pool, q, scope, 6, usage);` (the wrapper returns its input when `labKin` is off, `roomsCommands.ts:738`) | `// lab branch removed: kinOneRowsCapped` |
| `rankedExtra` (the `3` cap) | `:796` | keep | core |
| the `pinned` block (`pinIds`, `pinnedLead`), the `selRows` block (`selectionItems`, `becomeItems`), the `own` block (`ownCommands`), `words` (`wordsItems`), `noMatch`/`webItem`/`nothingMatches`, `answers` (`answerItems`, `answersFor`), `undoAct`/`undo` (`undoAction`, `undoItem`) | `:722-742`, `:806-814` (`skills` at `:803` stays) | delete | all read lab names; `// lab branch removed: <names>` |
| `if (q.trim() && agent && scope === "all" && !selRows.length)` (the `agent:ask` push) | `:800` | keep, with `&& !selRows.length` removed (`selRows` is gone) | core; the fixtures set `agent: null`, so the row is not recorded |
| `if (query) r.push(...selRows)` | `:801` | delete | `selRows` |
| `skills` (`skillRows(paneSkills.skills, ...)`) | `:803` | keep | core; `paneSkills` and `skillPane` come from `input` as in the table above |
| the `ranked` return | `:815` | `return { items: r, found: shownCross.length, skills };` | the other fields only fed deleted code |
| `groups` memo start | `:819-825` | `let gs: PaletteGroup[] = groupByKind(ranked.items);` then `gs = pinCommandTitleMatch(gs, q);` (keep, pure rank code from `state/rank`), and `const noMatch = false; // lab branch removed: bar verdict` declared in the function body, not in the `groups` body, as above | `noMatchOrder` (`:823`), `leadWithApp` (`:824`) and the `ANSWERS`/`UNDO` placements are deleted |
| `placeSkills(...)` line | `:841` | keep | core |
| the `lead` array | `:843-848` | keep `const lead: PaletteGroup[] = [];` and delete the three pushes (`words`, `sel`, `pinned`; this also removes the one `!` in the copied code, `ranked.pinned[0]!.kind`) | lab outputs, always empty |
| `pastedLead` | `:850-852` | `const pastedLead: PaletteGroup[] = linkItem ? [{ kind: linkItem.kind, key: LINK_GROUP_KEY, title: LINK_GROUP_TITLE, items: [linkItem] }] : [];` | `pastedRow` and `PASTED_GROUP_KEY` are copycall (lab) |
| `at`, `out` lines | `:853-854` | keep | core |
| `asked` / `first` / `ordered` (undo) and the whole kin tail (`kinName`, `kinItem`, `rest`, `kinGroup`, `kinFocusName()` at `:861`) | `:855-866` (`:856-858` undo, `:859-866` kin) | replace with `const ordered = out; // lab branch removed: undoAsk, kin` and `return ordered;` | lab only |
| `*_GROUP_KEY` / `UNDO_PREFIX` constants of lab modules | | not imported | `PASTED_GROUP_KEY` comes from `./palette/pasteCall`, the rest from `barAnswers`, `barUndo`, `barWords`, `barRows`, `bar`, `pins`, `kinFoundFocus` |

`found` is `ranked.found`, a number (`shownCross.length`).

**Places that need a different treatment than a rename:**
1. `scope` is today a state value of type `PaletteScope`. `legacyScope(input)` (not exported): `top` gives `"all"`; `scope` gives its `.scope`; `workspace` gives `"all"` (the old code keeps `scope` at `"all"` while the palette is scoped to the workspace, `:483`); `plugin` gives `"all"` (lab places are not recorded here, see PENDING). Standalone or locked changes nothing here, because the old code reads `scope` from the tab the person picked, and a person in the locked floating palette is on the top list.
2. `snippets`: the old memo reads `[...BUILTIN_SNIPPETS, ...snippets]` (`:784`). Keep that.
3. `flat` and `noMatch` are not memo outputs today. `flat = groups.flatMap((g) => g.items)`. The render code does the same (`const flat = groups.flatMap((g) => g.items);`, `Palette.tsx:896`, anchor `const flat = groups.flatMap`). `noMatch` is the `const noMatch = false` above (the old line is `"noMatch" in ranked && ranked.noMatch`, `:821`; false with labs off; in the workspace place the early return at `:819` runs first and `noMatch` stays `false`, which is today's value too); it is recorded anyway.
4. `found = ranked.found`, a number today. The typed `BuiltList.found` (2.4) is `number`, and so is the recording shape in contract 1.3 (`found: number`). **Record `found` as a number** and use `RecordedCase.found: number`. If the contract's 1.3 or the roadmap's phase 5 text says `boolean` where you read it, the typed block wins: say so in your handover (this task does not edit the contract).

---

#### What the fixtures hold (`inputFor`)

Every pool is explicit and small, so a later change in what the real app puts in the pool cannot move the recording, **except `pools.all`, see below**.

- `pools.actions`: `ACTIONS`, two actions copied from `palette.ui.test.ts:13-16` (`browser.tabs.list.v1` "List tabs", `agent.conversations.list.v1` "List chats"), with the same fields, **annotated `ACTIONS: ActionInfo[]`**. The original has no `handler` and its `sideEffect: "none"` widens to `string`, which does not satisfy `ActionInfo` (`ActionDef` requires `handler: Handler` and `sideEffect: SideEffect`, `sdk/types/index.ts:73-76`, `:440`). Add `handler: "worker"` to both, and write `sideEffect: "none"` so it is typed as the literal. `buildItems` does not read `handler` (checked in `buildItems`, which task 3 moved into `picker/items.ts`). The DOM test's `api.actions` mock returns this same `ACTIONS` (imported, not repeated).
- `pools.all`: `buildItems(ACTIONS)` called inside `inputFor` (`ACTIONS` is the fixture list from the bullet just above; `inputFor` has no `input` to read) with the store `apps.value = []` (the DOM test sets the same). `buildItems` is impure: it reads `apps.value`, `launcherApps.value`, `phoneMode.value`, `addOnReadFailed.peek()`, `labCairn.value`, `getPages()`, `paletteCommands()` and `settingsSectionItems(...)` (all read inside `buildItems`). So `rankPool.golden.test.ts` must set `apps.value = []` in `beforeEach` and must not touch other signals. **The golden file therefore freezes today's page, command and settings list as well.** If someone later adds a settings page or a palette command, `rank.json` goes stale for reasons unrelated to this refactor; the fix is `RECORD_GOLDEN=1` again, and the diff must show only that new id. Put this sentence in a comment above `inputFor`. If the recording turns out to depend on state you did not set, say so in the handover instead of patching around it.
- `pools.calc`: `place.kind === "top" ? calculate(query) : null`, matching `:672`.
- `pools.links`, `clipboard`, `sysApps`, `tiling`, `system`, `snippets`: `[]`. (Snippet rows still appear through `BUILTIN_SNIPPETS`.) `pools.clipHeld: false`. `pools.link: null`. `pools.skills: null`. `pools.installed: new Map([["app.notes", { name: "Notes" }], ["app.editor", { name: "Editor" }]])` (`app.browser` is left out on purpose: the workspace case needs one hit whose app is not installed, so its group title falls back to the app id, as `groupByApp` does today). **`pools.now: 1_700_000_000_000`** (the type requires it; it is `Pools`' own `now`, next to the top-level `now`, and both are set to the same value).
- `agent: null`. So the "Ask the agent" row is not recorded. (A person with an Agent app gets that row; it is core, so list it in `PENDING`, id `top-ask-agent`, why "pinned by Task 7's `rankPool.test.ts`, block 'the core Ask the agent row', against Palette.tsx:800". That block exists, so the row has an owner.)
- `pane: null`, **`usage: new Map()`** (`UsageCounts` is a `ReadonlyMap`, `state/rank.ts:52`; the old code builds it with `usageCounts(...)`, `rank.ts:61`, which returns a `Map`), `snaps: {}`, `plugins: []`, top-level `now: 1_700_000_000_000`, `workspace: { id: "w1" }`, `cross: { q: "", workspace: "w1", hits: [], failed: [] }`. Only the workspace case differs: its `cross` is `{ q: <the case's query>, workspace: "w1", hits: HITS, failed: [] }`, where `HITS` is a local, unexported `CrossHit[]` of five hits (type from `../../state/crossSearch`): `tab:1` (kind `tab`, title "Plan review", appId `app.browser`), `note:1` (kind `note`, title "Roadmap", `app.notes`), `file:1` (kind `file`, title "plan.md", `app.editor`), `note:2` (kind `note`, title "Plan draft", `app.notes`) and `tab:2` (kind `tab`, title "Inbox", `app.browser`). They are built to exercise the old filter (the `currentHits(cross, ws).filter(` line in the `shownCross` constant; today's line 683): `note:1` passes without matching the text (kind `note` is in `APP_SEARCHED` and `cross.q` equals the query), `tab:2` is dropped (a `tab` hit whose text does not match), and `app.browser` has no installed entry. No hit sets `workspace`.
- `locked` and `standalone`: `standalone` is `true` exactly when `locked` is `true` (the old code has `locked = standalone && session.locked`, `:404`). Locked cases pass `pools.system = []` and `pools.tiling = []` too.

**The cases (`CASES`).** The `id` is the key in `rank.json`'s `queries` (the contract's `[q]` is this id, because the same text is used at several places). Build `id` as `${placeName}|${locked ? "locked" : "open"}|${query}`, `placeName` being `top` or the scope name. Exactly these 30:
- top, open: `""`, `"settings"`, `"list"`, `"tabs"`, `"(1420 * 1.18) / 3"` (calculator row first), `"zzzqqq"` (nothing found), `"smile"` (a few emoji rows from `symbolMatches`, `:791`), `"snippet"`: 8 cases.
- each of the eight scopes, open: `""` and `"set"`: 16 cases.
- top, locked: `""`, `"settings"`, `"list"`: the locked groups must hold no `action` row (contract 1.3, 4.1 step 2). Add the check to the golden test (Step 1).
- scope `actions`, locked: `"list"`. Scope `apps`, locked: `""`.
- the workspace place (`place: { kind: "workspace" }`, id `workspace|open|plan`, `placeName` being `workspace`), open: `"plan"`: 1 case. `inputFor` gives it the `HITS` above.

Total 8 + 16 + 3 + 2 + 1 = 30. The open cases of the top place and the scopes are 8 + 16 = **24**; the locked ones are 5; the workspace case is the thirtieth.

**`PENDING`.** One entry for each of these, in this order, each with a `why` of one sentence naming the owner of the recording:
- `top-ask-agent` (above).
- `top-skills` (Agent pane skills, `:803`; needs a focused Agent pane, so `pane` and `pools.skills` stay null here): pinned by task 7's `rankPool.test.ts` block "the core Agent skills group" (one case: `pane` is the Agent's pane, `pools.skills` holds two skills for that pane id, empty query; expect the `SKILLS_GROUP_KEY` group after `calc` and before `action`, as `placeSkills` does, `palette/scope.test.ts:75-80`), and by the old `palette.scoped.ui.test.ts:118`.
- one entry per lab, id `lab-bar`, `lab-barAnswers`, `lab-recall`, `lab-reel`, `lab-kin`, `lab-sayit`, `lab-intenttile`, `lab-copycall`, why "recorded by the phase that ports this lab" (contract 10.1 names the eight; they are the `PluginId` values in contract 2.2). The `why` of `lab-recall` reads instead: "recorded by the phase that ports this lab, including the recall group after the app groups in the workspace place (`withScopedRecall`, Palette.tsx:705-711 and :819)".
`PENDING` has **10** entries (2 + 8). The golden test skips nothing silently: it prints `PENDING` ids with `console.info` once.

---

- [ ] **Step 1: Record the test figures, then write the failing tests.** Before you create any file, run `pnpm --filter @mini/shell test` once from the repo root (about 140 s; it ends with the one `importOrder` timeout and the 3 `ReferenceError` errors, as in "Starting point") and write down the `Test Files` and `Tests` totals it prints. Earlier tasks have already added test files, so these totals are higher than the figures in "Starting point"; Step 5.4 compares against what you write down here, not against those figures.

`rankPool.golden.test.ts`. First line `// @vitest-environment happy-dom`: `buildItems` loads `getPages()` (`state/pages.ts` imports `pages/index`) and `paletteCommands()`, and every existing test that loads `state/pages` runs in happy-dom; the default is `node` (`vite.config.ts:140`). The docblock works whatever the file name is, so the name stays `.golden.test.ts` (other tasks name it). Imports: `describe`, `it`, `expect`, `beforeEach`, `vi` from `vitest`; `mkdirSync`, `readFileSync`, `writeFileSync` from `node:fs`; `dirname`, `join` from `node:path`; `fileURLToPath` from `node:url`; `apps` from `../../state/store`; `CASES`, `PENDING`, `inputFor`, `legacyBuildList`, `shape` from `./rankPool.fixtures`. Use the style of `state/lookZero.test.ts:4-13`: `const GOLDEN = join(dirname(fileURLToPath(import.meta.url)), "__golden__", "rank.json");` (`URL` is a global and is not imported).
- If `process.env.RECORD_GOLDEN === "1"`, a first test named `records` computes `{ queries: { [c.id]: shape(legacyBuildList(inputFor(c))) } }` for every case, calls `mkdirSync(dirname(GOLDEN), { recursive: true })` (the `__golden__` folder does not exist yet), and writes it with `JSON.stringify(x, null, 2) + "\n"` to `GOLDEN`. Without the variable this test does not exist (use `it.skipIf`). (The repo's own golden test uses `UPDATE_LOOK_GOLDEN=1`; this task keeps `RECORD_GOLDEN=1` because the contract and later tasks name it.)
- One test per case, `it(c.id, ...)`: reads `GOLDEN`, `expect(shape(legacyBuildList(inputFor(c)))).toEqual(golden.queries[c.id])`. A missing key fails with a message naming the case.
- A test `every case is recorded`: `Object.keys(golden.queries).sort()` equals `CASES.map(c => c.id).sort()`.
- A test `case and pending counts`: `CASES.length` is 30 and `PENDING.length` is 10.
- A test `locked lists hold no action row`: for every case with `locked: true`, no item of `flat` has `kind === "action"`.
- A test `PENDING lists every left-out lab`: the ids of `PENDING` include the eight `lab-*` ids.
- A test `rankPool.fixtures loads cold`, put last: `vi.resetModules(); await expect(import("./rankPool.fixtures")).resolves.toBeDefined();` with a timeout of `30_000` as the third argument of `it`. This proves the fixtures' own cold first import. `importOrder` also loads the file (the plural `.fixtures.ts` does not match its skip pattern), but it times out on today's tree, so it cannot be the proof. A failure that says "Cannot access … before initialization" is an import cycle in the fixtures file, and is this task's to fix.
Set `apps.value = []` in `beforeEach`. In tests, do not use `!`; use `must(...)` from `../../testSupport` (`testSupport.ts:2`). This rule covers both test files, including the copied DOM helpers.

`rankPool.dom.ui.test.ts` (`// @vitest-environment happy-dom` first line). Copy the mock block and helpers of `palette.ui.test.ts:1-52` (that is, from its `vi.mock` calls through `beforeEach`/`afterEach`, with the `ACTIONS` constant replaced by the import named below; the `api/client` mock, the `sidebarCommand` mock, `field`, `options`, `flush`, `type`, mount in `beforeEach`, unmount in `afterEach`), with **these rewritten paths** (the test moves into `frame/picker/`): `vi.mock("../../api/client", ...)` (the original is `"../api/client"`, `:21`), `vi.mock("../sidebar/commands", ...)` (original `"./sidebar/commands"`, `:34`; the import of `sidebarCommand` in `Palette.tsx` is `./sidebar/commands`), `apps`, `paletteOpen` from `../../state/store`, `Palette` from `../Palette` (and `optionId` from `./items`), `must` from `../../testSupport`. The imports the DOM test needs in all: `afterEach`, `beforeEach`, `describe`, `expect`, `it`, `vi` from `vitest`; `h`, `render` from `preact`; `act` from `preact/test-utils`; and the five above. Its `api` mock keeps `...m.api` and overrides only `actions`, `coreSettings`, `invoke` and `iconUrl: () => ""`; the `sidebarCommand` mock is `vi.fn()`. The copied `field` helper is written `const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'));` (the original ends in `!`, which the lint ratchet counts). With the paths unchanged `api.actions` would not be mocked and the real palette would have no actions while the fixture pool has two. Use the same two actions as the fixtures (`import { ACTIONS } from "./rankPool.fixtures"` instead of repeating them; the `actions: async () => ACTIONS` mock then returns the same objects). For the DOM test, quicklinks must be empty: leave `coreSettings` returning `{}`. **Do not copy the `invoke` success mock.** With two or more characters typed, the real palette's cross search calls `api.invoke`, and the original mock answers with a tab row and a chat row, which the fixtures' empty `cross.hits` do not have. Mock `invoke` as `vi.fn(() => new Promise(() => {}))` so no hit arrives; if a cross row still appears for some case, drop that case to `DOM_SKIPPED` with that reason and name it in the handover.
- For each open case of the top place and each scope place (24 open cases; the `""` and the typed ones alike), mount `<Palette />` with `paletteOpen.value = true` and `apps.value = []`, click the scope button when the place is a scope, type the query, and compare. Compare **only item ids**: `options().map((o) => o.id)` must equal `legacy.flat.map((i) => optionId(i.id))`, and the `data-group` attributes of `[role="group"]` elements, in order, must equal the group keys (`g.key` where it has one; groups without a key have no `data-group`, so compare only groups with a key).
- Scope button: `root.querySelector(".scopes")` holds `button[role="tab"]` elements (the `Segmented` component, `ui/kit/src/components.tsx`); click the one whose text equals the scope's label from `SCOPES` (the list in `Palette.tsx`: All, Actions, Apps, Views, Settings, Clipboard, Windows, Snippets, Emoji). If no button has that text, stop and say so in the handover rather than guessing a selector.
- If a case differs because the old palette adds something the fixture pools do not (for example snippets read from `readSnippets()`), do not weaken the test: add the missing pool to `inputFor`, re-record, and note it in the handover. If the difference comes from the real app state (`isDesktop()`, the desktop bridge) and cannot be set, drop that one case from the DOM list, add it to a local `DOM_SKIPPED` constant with the reason, and name it in the handover. The only reason that counts is state that no test can set (`isDesktop()`, the desktop bridge); a case that merely fails is not skippable: fix `inputFor` or the fixture instead. Each entry in the handover carries the case id, the exact state, and the file and line of the code that reads it (read from the code). If more than three cases would be skipped, stop and report: the DOM test is then not proving what it is meant to. `PENDING` is for the golden file only.
- Locked cases are not in the DOM test (`locked` needs a standalone palette with a locked session). Nor is the workspace case (it needs the `paletteScoped` signal and a cross result that the mocked `invoke` never delivers; the golden file and task 7's loop carry it). Say so in a comment.

- [ ] **Step 2: Run them and see them fail.**
```sh
pnpm --filter @mini/shell test src/frame/picker/rankPool.golden.test.ts
pnpm --filter @mini/shell test src/frame/picker/rankPool.dom.ui.test.ts
```
Expected: both files fail to load with a "cannot find module `./rankPool.fixtures`" error (and `rank.json` missing). That is the failure this task fixes. If they fail with anything else (for example "cannot find module `./items`"), an earlier task is not finished: stop and tell the integrator.

- [ ] **Step 3: Implement.** Re-read `Palette.tsx` in ranges of at most 500 lines first, and `ui/shell/src/frame/picker/types.ts` and `items.ts` (they exist after tasks 2 and 3; if a name in the Consumes list is missing there, stop).
  1. Write `rankPool.fixtures.ts`: `ACTIONS`, `Case`, `CASES`, `inputFor`, `legacyScope` (not exported), `legacyBuildList`, `shape`, `PENDING`, and the one copied `APP_SEARCHED` line. Put at the top a comment: `// Frozen copy of Palette.tsx ranked and groups memos, labs off. Deleted with Palette.tsx in roadmap phase 99; rankPool.ts replaces it as the thing the golden file is checked against.`
  2. Record: `RECORD_GOLDEN=1 pnpm --filter @mini/shell test src/frame/picker/rankPool.golden.test.ts -t records` (the one-file test form of baseline.md with the env var and a `-t` name filter added). This writes `picker/__golden__/rank.json`. Open it and check by eye: `top|open|(1420 * 1.18) / 3` starts with a `calc` row; `top|open|zzzqqq` has no `calc` row and `noMatch` is `false`; the locked cases have no id starting with `action:`... (check against how `buildItems` names action ids; the check that counts is the golden test's `kind` test); `top|open|` (empty text) has at most 6 rows per kind from `rankItems` (`state/rank.ts:233`, empty-query cap, `:795` call with cap `6`), **plus the three built-in snippet rows** (`palette/content.ts:8-10`, kind `view`, added at `:784-785`, cap 3 at `:796`); `groupByKind` merges same kinds, so the `view` group can hold more than 6.  3. Write `rankPool.dom.ui.test.ts` as described.
  4. Delete nothing and edit nothing else.
  **Searches to run (nothing is renamed or moved in this task, so these only confirm that you left no trace):** direct references: `grep -rn "legacyBuildList" ui/shell/src` finds only the three new `.ts` files (fixtures, golden test, DOM test; `rank.json` holds no such token); type references: `grep -rn "RecordedCase" ui/shell/src`; string literals: `grep -rn "rank.json" ui tools`; dynamic imports and re-exports: `grep -rn "rankPool.fixtures" ui/shell/src` finds only the two tests (and `importOrder.ui.test.ts` loads it by walking the folder, see Step 4); tests: the two new tests.

- [ ] **Step 4: Run the tests and see them pass.** Run the first command from Step 2 (the golden test, one file) without `RECORD_GOLDEN`, then the second (the DOM test). Expected: golden file, 30 case tests + 5 checks green (every case recorded, counts, locked, PENDING, cold import of the fixtures); DOM file green for every case not named in `DOM_SKIPPED`. Then run `pnpm --filter @mini/shell test src/importOrder.ui.test.ts`: it walks every `.ts` file under `src` and skips only names matching `\.(test|ui\.test|fixture)\.tsx?$` (`importOrder.ui.test.ts:16,19-27`), so `rankPool.fixtures.ts` (plural, not skipped) is imported first in a fresh module graph (120 s limit). Expected: the same result as at the start, where this one test already fails by timing out at 120000 ms (the baseline; do not fix it). Report a failure there only if it differs from the start: a "Cannot access ... before initialization" error naming one of your files means an import cycle. Do not rename the fixtures file (other tasks name it); report the difference to the integrator. Then prove the golden test can fail: in the copy of the `rankedExtra` line (`Palette.tsx:796`) change the cap `3` to `2`; with nothing typed on the top list only the three built-in snippet rows go through that call (they are added for scope `all` whether or not the palette is locked, `:783-785`), so the cases `top|open|` and `top|locked|` must go red (both have empty text on the top list); no case with typed text and no scope case may go red. Put it back. If neither case goes red, change the cap `6` in the `standard` line (copy of `:795`) to `5` instead and see which cases go red (only cases with empty text on the top list can); say in the handover which mutation you used. Do not leave the change in.

- [ ] **Step 5: Verify the phase** from the repo root:
  1. `pnpm typecheck`. Passing: exit code 0. A type error in the fixtures usually means `BuildListInput` or `Pools` in `types.ts` differs from contract 2.4; fix the fixtures, not `types.ts`, and report the difference.
  2. `pnpm lint`. It exits 1 on the untouched tree, so exit 0 is not the pass condition. Passing: no rule's count rises against the "now" figures in the header's "Starting point" (save the output before your first edit and compare it rule by rule after the last), and no rule appears that is not there. The ratchet fails on any rise of a count per rule (`tools/lint-ratchet.mjs:2-3`). The `lint/style/noNonNullAssertion` count is 10274 now: write no `!` in the new files (the tests use `must(...)`, `testSupport.ts:2`; the one `!` of the copied code, `ranked.pinned[0]!.kind`, is deleted with the `pinned` lead), and leave no unused local or import (`noUnusedVariables`, `noUnusedImports`). If a count rose, fix the cause. Do not run `pnpm lint --update`. If a rule's count fell, leave the baseline alone and list the rule in the hand-over with both counts (before and after).
  3. `pnpm lint:style`. Passing: exit code 0. The tests set no style.
  4. `pnpm --filter @mini/shell test`. Passing: the same single `importOrder` failure as at the start (the 120000 ms timeout in `src/importOrder.ui.test.ts`) and nothing else red; the `Test Files` total is the total you wrote down in Step 1 plus 2 files (`rankPool.golden.test.ts` and `rankPool.dom.ui.test.ts`), the `Tests` total is the one you wrote down plus the tests in those two files, and the two new files pass outright. The 3 unhandled `ReferenceError: document is not defined` errors of the start are not yours. One flaky file: run it alone with `pnpm --filter @mini/shell test <file>`.
  5. Phase-specific: this task edits no existing file, so `Palette.tsx` is untouched (do not open it for writing). `rank.json` is valid JSON because the golden test reads it with `JSON.parse` in Step 4 and passes.
  Say in the handover if any command could not run.

- [ ] **Step 6: Hand over to the integrator.** Files changed (all new): `ui/shell/src/frame/picker/rankPool.fixtures.ts`, `ui/shell/src/frame/picker/__golden__/rank.json`, `ui/shell/src/frame/picker/rankPool.golden.test.ts`, `ui/shell/src/frame/picker/rankPool.dom.ui.test.ts`. List also: the `PENDING` ids, any `DOM_SKIPPED` case, the `found` note (contract 1.3 and 2.4 and the code say `number`; report it only if you find `boolean` anywhere), the `APP_SEARCHED` note (the contract's section 4.2 table row for `APP_SEARCHED`, "stay imports", is wrong for that name: it is a local const at `Palette.tsx` (`const APP_SEARCHED`); task 7 does not move it: `rankPool.ts` gets a private copy, `Palette.tsx` keeps its const and the fixtures keep theirs), that `rank.json` also freezes today's pages, commands and settings list (via `pools.all`), that the workspace place is recorded with one case (`workspace|open|plan`) without recall rows (they are left to `lab-recall`), which mutation you used in Step 4, anything in `inputFor` you had to add, and every lint rule whose count fell, with both counts (before and after). Suggested commit message: `Picker: record today's ranked list for every place, labs off`. The agent runs no git commands in this repo.

### Task 6: The plug-in registry and its types

**Depends on:** task 2 (`picker/types.ts`: `PickerPlugin`, `PluginEntry`, `PluginId`, `PaletteItem`).

Two files, both new. Nothing existing is edited.

**Files:**
- Create: `ui/shell/src/frame/picker/registry.ts`
- Create: `ui/shell/src/frame/picker/registry.test.ts`
- Modify: none. Nothing in `ui/shell/src` uses these names yet. (`ui/shell/src/frame/frames/registry.ts` is an unrelated module.)
- Test: `ui/shell/src/frame/picker/registry.test.ts`

**Before you start (check, do not assume):** `ui/shell/src/frame/picker/types.ts` must exist (task 2) and export `PickerPlugin`, `PluginEntry`, `PluginId` and `PaletteItem`. If it does not, stop: task 2 is not done. Then, before you create either file, run `pnpm --filter @mini/shell test` once from the repo root (about 140 s) and write down the `Test Files` and `Tests` lines it ends with: Step 5.4 compares against them. Expect it to exit 1 with exactly one failing file, `src/importOrder.ui.test.ts` (see the plan header's "Starting point").

**Interfaces:**
- Consumes (all from `./types`, declared by task 2: `PluginId` in contract 2.2, `PluginEntry` and `PickerPlugin` in 2.10, the `PaletteItem` re-export in 2.1):
  ```ts
  export type PluginId = "bar" | "barAnswers" | "recall" | "reel" | "kin" | "sayit" | "intenttile" | "copycall";
  export interface PluginEntry {
    id: PluginId;
    on: ReadonlySignal<boolean>;                              // the existing lab switch; barAnswers is `labBar && labBarAnswers`
    load: () => Promise<{ default: PickerPlugin }>;           // a literal import(): one chunk per lab
    refresh?: () => Promise<unknown>;                         // run once, inside this entry's first load chain, before `on` is read; resolving bumps pluginsVersion
  }
  export interface PickerPlugin<S = unknown> {
    id: PluginId;
    owns?: readonly string[];                                 // row id prefixes
    off?(): void;                                             // on -> off while loaded
    // ...the other hooks; this task touches only `id`, `owns` and `off`
  }
  export type { PaletteItem } from "../../state/rank";        // { id: string; kind: PaletteKind; title: string; sub?; keywords?; icon?; data? }  (state/rank.ts:13-22)
  ```
  `ReadonlySignal` comes from `@preact/signals` (already a dependency of `ui/shell`, `ui/shell/package.json` `"@preact/signals": "^2.5.0"`, installed 2.11.4; it exports `signal`, `effect`, `batch`, `untracked`, `ReadonlySignal`, checked in `ui/shell/node_modules/@preact/signals/dist/signals.d.ts:1-2`).
- Produces (contract 11, exact):
  ```ts
  export const ENTRIES: readonly PluginEntry[];
  export function definePlugin<S>(p: PickerPlugin<S>): PickerPlugin;
  export const pluginsVersion: ReadonlySignal<number>;
  export function loadedPlugins(): readonly PickerPlugin[];
  export function ownerOf(item: PaletteItem): PickerPlugin | null;
  export function ensurePlugins(): Promise<void>;
  export function prefetchPlugins(): () => void;
  ```

**Decisions this task makes (where the contract leaves the detail open, and the rules it fixes for this module):**
1. `ENTRIES` is the empty array `[]` in this task. Contract 11 says each lab has one line with a literal `import()`, but no plug-in file exists yet, and a literal `import("./plugins/kin")` of a missing file would break loading of the module in the test run (vite resolves literal dynamic imports; not run here). Each later plug-in task adds its own line, in the order `sayit, reel, bar, barAnswers, recall, kin, intenttile, copycall`. Write that order in the doc comment of `ENTRIES`.
2. The test seam for `ENTRIES` is in-place mutation of the array, not `vi.mock`. A `vi.mock` of `./registry` replaces the module for its importers only; the functions inside `registry.ts` keep reading their own `ENTRIES`, so a mock cannot feed them fake entries. So: `ENTRIES` is declared as a plain mutable array literal with the public type `readonly PluginEntry[]`, every function reads it at call time (never copies it at import), and the test does `(ENTRIES as PluginEntry[]).splice(0, ENTRIES.length, ...fakes)`. This keeps working after later tasks add real lines.
3. Per-entry state lives in a module-level `Map<PluginEntry, State>` keyed by the entry object, so tests that build fresh fake entries never see each other's state and need no `vi.resetModules()`.
4. `refresh` runs once per entry, inside the first load chain, before that entry's `on` is read; the registry bumps `pluginsVersion` when that run resolves. A second `ensurePlugins()` does not re-run it, and the registry exports nothing that does. Re-running it on a standalone mount is built with the sheet as the floating window (Plan 2); Plan 1 builds no such re-run.
5. `pluginsVersion` is written only here, by `bump()`. A plug-in's `env.touch()` cannot reach it (no export), so `touch()` has its own signal, built with the plug-in host in Plan 2. The doc comment on `pluginsVersion` (Step 3) is contract 11's, word for word.
6. A throwing `off()` is swallowed (Step 3, `prefetchPlugins`), because it runs inside the write to a lab switch and must not break the toggle. Contract 11 does not say.

- [ ] **Step 1: Write the failing test**

Create `ui/shell/src/frame/picker/registry.test.ts`. Style copied from `ui/shell/src/frame/palette/scope.test.ts:1-30` (one comment line on top, `describe`/`it` from `vitest`, long descriptive test names, the design's words in the names) and the `deferred` helper from `ui/shell/src/frame/teamFramePreview.ui.test.ts:29-33`. The test is pure, so it keeps vitest's default `node` environment (`ui/shell/vite.config.ts:140`); no `// @vitest-environment` line.

```ts
// The plug-in registry (one picker, contract 11): nothing is imported while its switch is off, each plug-in loads once when it is on, a failed import is retried.
import { signal } from "@preact/signals";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PaletteItem } from "../../state/rank";
import { ENTRIES, definePlugin, ensurePlugins, loadedPlugins, ownerOf, pluginsVersion, prefetchPlugins } from "./registry";
import type { PickerPlugin, PluginEntry, PluginId } from "./types";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

/** A fake entry: its switch, and a `load` that counts the chunk requests. */
function fake(id: PluginId, plugin: Partial<PickerPlugin> = {}, extra: Partial<PluginEntry> = {}) {
  const on = signal(false);
  const made = definePlugin({ id, ...plugin });
  const load = vi.fn<PluginEntry["load"]>(async () => ({ default: made }));
  const entry: PluginEntry = { id, on, load, ...extra };
  return { entry, on, load };
}
const seed = (...entries: PluginEntry[]) => { (ENTRIES as PluginEntry[]).splice(0, ENTRIES.length, ...entries); };
const row = (id: string): PaletteItem => ({ id, kind: "action", title: id });
const ids = () => loadedPlugins().map((p) => p.id);

let stop: (() => void) | null = null;
beforeEach(() => { seed(); });
afterEach(() => { stop?.(); stop = null; seed(); });

describe("ensurePlugins", () => {
  it("requests no chunk while every switch is off", async () => {
    const a = fake("kin"); const b = fake("reel");
    seed(a.entry, b.entry);
    const before = pluginsVersion.value;
    await ensurePlugins();
    expect(a.load).not.toHaveBeenCalled();
    expect(b.load).not.toHaveBeenCalled();
    expect(loadedPlugins()).toEqual([]);
    expect(pluginsVersion.value).toBe(before);
  });

  it("loads a plug-in whose switch was off at the first call once the switch is turned on and it is asked again", async () => {
    const a = fake("kin");
    seed(a.entry);
    await ensurePlugins();
    expect(a.load).not.toHaveBeenCalled();
    a.on.value = true;
    await ensurePlugins();
    expect(a.load).toHaveBeenCalledTimes(1);
    expect(ids()).toEqual(["kin"]);
  });

  it("loads a plug-in once its switch is on, and only that one, and only once however often it is asked", async () => {
    const a = fake("kin"); const b = fake("reel");
    seed(a.entry, b.entry);
    a.on.value = true;
    await Promise.all([ensurePlugins(), ensurePlugins()]);
    await ensurePlugins();
    expect(a.load).toHaveBeenCalledTimes(1);
    expect(b.load).not.toHaveBeenCalled();
    expect(ids()).toEqual(["kin"]);
  });

  it("lists loaded plug-ins in ENTRIES order whichever chunk lands first", async () => {
    const slow = deferred<{ default: PickerPlugin }>();
    const reel = fake("reel"); const kin = fake("kin");
    reel.load.mockImplementation(() => slow.promise);
    seed(reel.entry, kin.entry);
    reel.on.value = true; kin.on.value = true;
    const done = ensurePlugins();
    await vi.waitFor(() => { expect(ids()).toEqual(["kin"]); });
    slow.resolve({ default: definePlugin({ id: "reel" }) });
    await done;
    expect(ids()).toEqual(["reel", "kin"]);
  });

  it("retries a failed import on the next call, and the failure is swallowed", async () => {
    const a = fake("kin");
    a.load.mockRejectedValueOnce(new Error("offline"));
    seed(a.entry);
    a.on.value = true;
    const before = pluginsVersion.value;
    await expect(ensurePlugins()).resolves.toBeUndefined();
    expect(loadedPlugins()).toEqual([]);
    expect(pluginsVersion.value).toBe(before);
    await ensurePlugins();
    expect(a.load).toHaveBeenCalledTimes(2);
    expect(ids()).toEqual(["kin"]);
  });

  it("keeps a plug-in in memory when its switch goes off: it contributes nothing, and turning it on again does not import it again", async () => {
    const a = fake("kin", { owns: ["kin:"] });
    seed(a.entry);
    a.on.value = true;
    await ensurePlugins();
    expect(ownerOf(row("kin:one"))?.id).toBe("kin");
    a.on.value = false;
    expect(loadedPlugins()).toEqual([]);
    expect(ownerOf(row("kin:one"))).toBeNull();
    a.on.value = true;
    await ensurePlugins();
    expect(ids()).toEqual(["kin"]);
    expect(a.load).toHaveBeenCalledTimes(1);
  });

  it("bumps pluginsVersion once when a late plug-in lands, and not before", async () => {
    const late = deferred<{ default: PickerPlugin }>();
    const a = fake("kin");
    a.load.mockImplementation(() => late.promise);
    seed(a.entry);
    a.on.value = true;
    const before = pluginsVersion.value;
    const done = ensurePlugins();
    expect(pluginsVersion.value).toBe(before);
    expect(loadedPlugins()).toEqual([]);
    late.resolve({ default: definePlugin({ id: "kin" }) });
    await done;
    expect(pluginsVersion.value).toBe(before + 1);
    expect(ids()).toEqual(["kin"]);
  });

  it("awaits an entry's refresh before it reads the switch, runs refresh once, and never lets a slow refresh hold up another entry", async () => {
    const slowRefresh = deferred<void>();
    const recall = fake("recall");
    recall.entry.refresh = vi.fn(() => slowRefresh.promise.then(() => { recall.on.value = true; }));
    const kin = fake("kin");
    seed(recall.entry, kin.entry);
    kin.on.value = true;
    const before = pluginsVersion.value;
    const done = ensurePlugins();
    await vi.waitFor(() => { expect(kin.load).toHaveBeenCalledTimes(1); });
    expect(recall.load).not.toHaveBeenCalled();
    slowRefresh.resolve();
    await done;
    await ensurePlugins();
    expect(recall.entry.refresh).toHaveBeenCalledTimes(1);
    expect(recall.load).toHaveBeenCalledTimes(1);
    expect(ids()).toEqual(["recall", "kin"]);
    // kin landed (+1), recall's refresh resolved (+1), recall landed (+1)
    expect(pluginsVersion.value).toBe(before + 3);
  });

  it("runs refresh once even when it rejects and the first import then fails: refresh is not repeated, the import is retried", async () => {
    const recall = fake("recall");
    recall.entry.refresh = vi.fn(async () => { throw new Error("store offline"); });
    recall.load.mockRejectedValueOnce(new Error("offline"));
    seed(recall.entry);
    recall.on.value = true;
    const before = pluginsVersion.value;
    await expect(ensurePlugins()).resolves.toBeUndefined();
    expect(pluginsVersion.value).toBe(before);       // a rejected refresh counts as refreshed, but is not a change: no bump
    expect(loadedPlugins()).toEqual([]);
    await ensurePlugins();
    expect(recall.entry.refresh).toHaveBeenCalledTimes(1);
    expect(recall.load).toHaveBeenCalledTimes(2);
    expect(ids()).toEqual(["recall"]);
    expect(pluginsVersion.value).toBe(before + 1);   // the landing
  });
});

describe("ownerOf", () => {
  it("names the loaded plug-in whose id prefix a row carries, and nothing for a core row", async () => {
    const reel = fake("reel", { owns: ["theme:"] });
    const kin = fake("kin", { owns: ["kin:"] });
    seed(reel.entry, kin.entry);
    expect(ownerOf(row("theme:forest"))).toBeNull();     // not loaded yet
    reel.on.value = true; kin.on.value = true;
    await ensurePlugins();
    expect(ownerOf(row("theme:forest"))?.id).toBe("reel");
    expect(ownerOf(row("kin:window-3"))?.id).toBe("kin");
    expect(ownerOf(row("app:notes"))).toBeNull();
  });
});

describe("prefetchPlugins", () => {
  it("loads what is on now, then follows each switch: loads on a later turn-on, calls off() once on a turn-off, bumps the version on every change, and stops when unsubscribed", async () => {
    const off = vi.fn();
    const a = fake("kin", { off }); const b = fake("reel");
    seed(a.entry, b.entry);
    a.on.value = true;
    const start = pluginsVersion.value;
    stop = prefetchPlugins();
    await vi.waitFor(() => { expect(ids()).toEqual(["kin"]); });
    expect(b.load).not.toHaveBeenCalled();
    expect(pluginsVersion.value).toBe(start + 1);   // only kin's landing: subscribing to a switch is not a change

    b.on.value = true;
    await vi.waitFor(() => { expect(ids()).toEqual(["kin", "reel"]); });
    expect(b.load).toHaveBeenCalledTimes(1);

    const beforeOff = pluginsVersion.value;
    a.on.value = false;
    expect(off).toHaveBeenCalledTimes(1);
    expect(pluginsVersion.value).toBeGreaterThan(beforeOff);
    expect(ids()).toEqual(["reel"]);

    a.on.value = true;                       // back on: already in memory, so no second import
    expect(ids()).toEqual(["kin", "reel"]);
    expect(a.load).toHaveBeenCalledTimes(1);
    a.on.value = false;
    expect(off).toHaveBeenCalledTimes(2);    // once per turn-off

    stop();
    stop = null;
    const afterStop = pluginsVersion.value;
    b.on.value = false;
    expect(pluginsVersion.value).toBe(afterStop);
  });

  it("swallows an off() that throws: the switch write does not throw, and the version still bumps", async () => {
    const a = fake("kin", { off: () => { throw new Error("boom"); } });
    seed(a.entry);
    a.on.value = true;
    stop = prefetchPlugins();
    await vi.waitFor(() => { expect(ids()).toEqual(["kin"]); });
    const before = pluginsVersion.value;
    expect(() => { a.on.value = false; }).not.toThrow();
    expect(pluginsVersion.value).toBeGreaterThan(before);
  });
});

describe("cold import", () => {
  it("loads registry.ts as the first import of a fresh module graph, with no import cycle", async () => {
    vi.resetModules();
    await expect(import("./registry")).resolves.toBeDefined();
  }, 30_000);
});
```

Checkable result: the file exists, has 13 `it(...)` cases in four `describe` blocks, and imports only from `vitest`, `@preact/signals`, `../../state/rank`, `./registry`, `./types`. The last case is this task's cold-import proof for `registry.ts`, its only new non-test module (plan header, "Cold import"): `registry.ts` imports only `@preact/signals` at run time, so it needs no DOM and the file stays in the default `node` environment.

- [ ] **Step 2: Run it and see it fail**

From the repo root:
```
pnpm --filter @mini/shell test src/frame/picker/registry.test.ts
```
Expected: the file fails to load, not individual assertions: an error naming `./registry` that cannot be resolved (for example `Failed to resolve import "./registry" from "src/frame/picker/registry.test.ts"`), and `Test Files  1 failed`. The imports of `./types` and `../../state/rank` are `import type`, erased before vite resolves them, so a missing `types.ts` would not fail this run; the "Before you start" check and the Step 5.1 typecheck are what prove it.

- [ ] **Step 3: Implement**

Create `ui/shell/src/frame/picker/registry.ts`. Its imports are exactly these two lines, and no other import (the repo writes `ReadonlySignal` inline with `type`, as in `ui/shell/src/state/glass.ts:5`; `types.ts` has no runtime exports, so its import must be `import type`):

```ts
import { signal, type ReadonlySignal } from "@preact/signals";
import type { PaletteItem, PickerPlugin, PluginEntry } from "./types";
```

Declare exactly the seven names above, each with the doc comment below, word for word:

- `ENTRIES`: `/** The ONE place a lab's name is written in the picker chunk. One line per lab, each with a literal `import()`; a later task adds each line. Order of the lines: sayit, reel, bar, barAnswers, recall, kin, intenttile, copycall. */`
- `definePlugin`: `/** The one cast that erases a plug-in's snapshot type. */`
- `pluginsVersion`: `/** Bumps each time a plug-in lands, a refresh resolves, or (after prefetchPlugins() has been called) a switch changes. The list memo reads it. A plug-in's touch() is not counted here; the engine keeps its own signal for that. */`
- `loadedPlugins`: `/** Loaded and switched on, in ENTRIES order. Never awaits. */`
- `ownerOf`: `/** The plug-in that owns a row, by id prefix (`owns`); null for core rows. */`
- `ensurePlugins`: `/** Starts loading every plug-in whose switch is on, once each. An entry's `refresh` runs once, before that entry's own `on` is read: the chains run in parallel, so a slow or failing `refresh` never delays another entry's load. Resolves when they settle. A failed import is swallowed and retried on the next call. */`
- `prefetchPlugins`: `/** Idle prefetch: `ensurePlugins()`, plus a subscription to every `on` signal that (a) loads a plug-in when its switch turns on later and (b) calls `off()` once on a loaded plug-in when its switch turns off, whether or not a sheet is open. Returns the unsubscribe. */`

The body is determined by the signatures and the test except for these rules, which the implementer must follow:

- `ENTRIES`: `export const ENTRIES: readonly PluginEntry[] = [];`. Every function below reads `ENTRIES` when called.
- `definePlugin<S>(p: PickerPlugin<S>): PickerPlugin`: returns `p as PickerPlugin`. This is the only cast that erases `S` in the picker chunk (contract 10, 11.2).
- State: `const states = new Map<PluginEntry, { plugin: PickerPlugin | null; loading: Promise<void> | null; refreshed: boolean }>()`, created on first touch of an entry. `const version = signal(0)`; `export const pluginsVersion: ReadonlySignal<number> = version`; one private `bump()` that does `version.value = version.peek() + 1` (use `peek` so a caller inside an effect does not subscribe to what it writes).
- `loadedPlugins()`: for each entry in `ENTRIES` order whose state has a `plugin` **and** whose `entry.on.value` is true, the plug-in. Read `entry.on.value` (not `peek`) so a caller that renders subscribes to the switch. Never awaits.
- `ownerOf(item)`: the first of `loadedPlugins()` whose `owns` has a prefix that `item.id` starts with, else `null`. A switched-off plug-in owns nothing.
- Per-entry load chain, private, returns a promise that never rejects:
  1. If `state.plugin` is set, resolve (nothing to do). If `state.loading` is set, return it (one import in flight per entry).
  2. Otherwise set `state.loading` to a chain that: (a) if `entry.refresh` exists and `state.refreshed` is false, awaits `entry.refresh()` inside try/catch and, when it resolves, calls `bump()` (a rejection is swallowed and does not bump); it sets `state.refreshed = true` either way; (b) reads `entry.on.value`, and if false stops (no import); (c) if true, awaits `entry.load()`, stores `.default` in `state.plugin`, and calls `bump()` once; (d) a rejection of `load()` is swallowed and leaves `state.plugin` null; (e) once the chain has settled, sets `state.loading = null`, so the next call retries a failed import. Assign first, clear after, in this shape (the chain, `run`, is an async function with a try/catch inside it and no clearing of `state.loading`): `const p = run(); state.loading = p; void p.finally(() => { if (state.loading === p) state.loading = null; }); return p;`. Never clear `state.loading` from inside `run`: a chain that ends without awaiting (no `refresh`, switch off) would clear the field before `state.loading = p` is written, and the settled `p` would then stay there for ever, so a lab whose switch was off at first would never load once it is turned on. A retry does not run `refresh` again (`refreshed` is already true), whether the earlier `refresh` resolved or was swallowed. `refresh` runs once per entry for the life of the module; Plan 1 builds no per-mount run (decision 4 of this task, above).
  3. Each entry has its own chain, started in the same tick with no awaiting between entries, so one entry's slow `refresh` never delays another's load.
- `ensurePlugins()`: starts the chain for every entry in `ENTRIES` and resolves when all have settled (`Promise.all`; the chains never reject). With every switch off it requests no chunk and bumps nothing.
- `prefetchPlugins()`: calls `void ensurePlugins()` once, then for each entry in `ENTRIES` subscribes with `entry.on.subscribe(fn)` (verified: `Signal.subscribe` calls `fn` at once with the current value and runs it untracked, `node_modules/.pnpm/@preact+signals-core@1.14.5/node_modules/@preact/signals-core/dist/signals-core.js`, `subscribe=function(i){…f(function(){return i(r)})…}`). Skip that first call with one `let first = true` flag per entry, declared inside the loop body (a flag shared by the whole call would skip only the first entry's initial call, and every later entry's initial call would count as a change and bump the version), cleared after the first call (the signal notifies only on change, so no previous value is needed). On a later change: bump first; then, if now on, start that entry's chain (a plug-in already in memory just gets the bump); if now off and `state.plugin` is set, call `state.plugin.off?.()` once inside a try/catch that swallows the error (the callback runs inside the write to the lab switch, so a throwing hook must not make that write throw). Return one function that runs every unsubscribe; after it runs, a switch change does nothing.
- `off()` is called by the registry only here. The open-sheet cleanup (`open`'s returned function) is the engine's job in a later task, not this one.
- Not produced here: a bump on `env.touch()`. `env.touch()` gets its own signal, built with the plug-in host in Plan 2; nothing in Plan 1 writes `pluginsVersion` outside `registry.ts`.

Do not add anything not listed (no `reset`, no extra export). The module must not import any `plugins/` file or any lab module (the later source test, roadmap task 60 (`noLabsInBase.test.ts`), greps for that).

- [ ] **Step 4: Run the test and see it pass**

```
pnpm --filter @mini/shell test src/frame/picker/registry.test.ts
```
Expected: `Test Files  1 passed (1)` and `Tests  13 passed (13)`. If the `refresh` test fails on the count (`before + 3`), check that the bump happens once when a refresh resolves (not when it rejects) and once for each landing, and nowhere else. If the cold-import case fails with "Cannot access … before initialization", `registry.ts` has an import cycle; fix it here.

- [ ] **Step 5: Verify the phase**

From the repo root, "no worse than the start" as the plan's header defines it (the repo has no ESLint; lint is Biome through the ratchet, `package.json:23`). This task adds two files in `ui/shell` and no Rust. Two repo-wide gates are already red on the untouched tree (items 2 and 4); for those, the pass condition is that this task makes nothing worse, not that the gate is green.
1. `node tools/typecheck.mjs --filter @mini/shell` — passes with no error output (the `--filter` form matches the package name, `tools/typecheck.mjs:73-75`). With the two new files this is a real run of about a minute, not a cached pass. Pass means the `as PluginEntry[]` cast, the `vi.fn<PluginEntry["load"]>` generic and every import resolve. At the end of the task, `pnpm typecheck` must exit 0.
2. `pnpm lint` — exits 1 on today's untouched tree (`lint-ratchet: biome 15115 diagnostics in 82 rules; clippy 1 in 1 lints`), because the Biome counts have drifted from `tools/lint-baseline.json`; it fails on a fall as well as on a rise. Pass: no rule's count rises against the "now" figures in the plan header's "Starting point", and no rule appears that is not there. Compare rule by rule (each line reads `baseline N, now M`). Do not run it with `--update` and do not edit `tools/lint-baseline.json`. The two new files must trigger no rule; the test is written without `!` non-null assertions for that reason.
3. `pnpm lint:style` — exits 0 (`lint-style: ok`) and `tools/lint-style-baseline.json` does not change. The two files hold no CSS and the tool skips `*.test.*`.
4. `pnpm --filter @mini/shell test` — the shell suite is not green on today's untouched tree: exactly one file fails, because `src/importOrder.ui.test.ts > module import order > every module loads when it is the first import of a fresh module graph` times out after 120000 ms, plus 3 unhandled `ReferenceError: document is not defined` errors from `src/frame/paneSettle.ts`. Pass means: the new file passes (Step 4), no other file fails, the one failing file is that same `importOrder` one, the `Test Files` total is the total you wrote down in "Before you start" plus 1 (`registry.test.ts`), and the number of passed tests is the one you wrote down plus 13. The proof that `registry.ts` loads cold is this task's own cold-import case in `registry.test.ts` (Step 4); `src/importOrder.ui.test.ts` is not that proof. If you also run it alone (`pnpm --filter @mini/shell test src/importOrder.ui.test.ts`; whether it finishes inside its 120 s alone has not been measured), a timeout there is the baseline and proves nothing about this task, and a pass is a bonus that does not replace the cold-import case.
5. Phase-specific: no other file imports the registry yet, so no bundle changes. Search `ui/shell/src` for `from "./registry"` inside `ui/shell/src/frame/picker/` — the only hit is `registry.test.ts`; search the rest of `ui/shell/src` for `picker/registry` — no hit (the unrelated `frame/frames/registry.ts` is imported as `"./registry"` from `frame/frames/`, not from here). Search `registry.ts` for code imports of a plug-in: `import\s*\(\s*["'`]` and `from ["'].*plugins/` — no hit.

No name is renamed or moved in this task, so there are no repointing searches to run.

- [ ] **Step 6: Hand over to the integrator**

Files changed:
- `ui/shell/src/frame/picker/registry.ts` (new)
- `ui/shell/src/frame/picker/registry.test.ts` (new)

Flags for the integrator:
- The contract already matches this module; Plan 2 owns the per-mount `refresh` re-run. Nothing in Plan 1 writes `pluginsVersion` outside `registry.ts`.

Suggested commit message: `picker: the plug-in registry (ENTRIES, definePlugin, loadedPlugins, ensurePlugins, prefetchPlugins) with fake-entry tests; no plug-in yet`

Agents run no git commands in this repo.

### Task 7: Move the ranked list into buildList

**Depends on:** tasks 5 (`rankPool.fixtures.ts` and the `rank.json` recording its golden test extends) and 6 (`registry.ts`: `loadedPlugins`).

**File count: 4 (cap is 5).** Line numbers below are today's (`Palette.tsx` is 2,062 lines). Tasks 1 and 3 shift them, so find each range by its anchor, not its number.

**Files:**
- Create: `ui/shell/src/frame/picker/rankPool.ts`
- Create: `ui/shell/src/frame/picker/rankPool.test.ts`
- Modify: `ui/shell/src/frame/picker/rankPool.golden.test.ts` (created by task 5). Add one `buildList` assertion beside task 5's `legacyBuildList` assertion.
- Modify: `ui/shell/src/frame/Palette.tsx`
  - `:17` — anchor `from "../state/rank"` (import line).
  - `:24` — anchor `from "../state/labs"` (the import line, whatever names it holds; task 3 has already taken `labCairn` off it). Add `labIntentTile` to it.
  - `:111` — anchor `type PaletteScope = Scope |` (delete the local type, import it from `./picker/types`).
  - `:680-816` — anchor `const ranked = useMemo` ... dependency array `[all, q, scope, agent, calc, linkHits, cross, ws, usage,` (becomes `legacyRanked`).
  - `:818-867` — anchor `const groups = useMemo` ... dependency array `[ranked, q, ownLead, paneApp, usage,` (becomes `legacyGroups`).
  - `:1067`, `:1108` — anchors `count: ranked.found` and `reelPillText(`.
  - `:1851` — anchor `const noMatchText = "noMatch" in ranked` (the other `"noMatch" in ranked` line, inside the `groups` memo, is not touched).
- Test: `rankPool.golden.test.ts` and `rankPool.test.ts`.

**Interfaces:**
- Consumes (contract 2.4, 2.10, 4, 11):
  - `BuildListInput`, `BuiltList`, `Pools`, `Place`, `PaletteScope` from `picker/types.ts`.
  - `ListEdit`, `PoolEdit`, `Placed`, `Slot`, `PickerPlugin` from `picker/types.ts`.
  - `loadedPlugins(): readonly PickerPlugin[]` from the registry. It returns `[]` today.
  - `topItems`, `crossItems`, `verbItems` from `picker/items.ts` (task 3).
  - From `state/rank`: `rankItems`, `groupByKind`, `pinCommandTitleMatch`, `recentItems`, `PaletteItem`.
  - `groupByApp` from `palette/scope`.
  - `placeSkills`, `skillRows`, `SKILLS_GROUP_KEY` from `palette/agentSkills`.
  - `LINK_GROUP_KEY`, `LINK_GROUP_TITLE` from `palette/linkRow`.
- Produces (contract section 4, exact):
  - `export const ORDER = { kinds: 0, rewrite: 10, titlePin: 20, answers: 30, undo: 40, skills: 50, lead: 60, pasted: 70, undoAsked: 80, kinFocus: 90 } as const`
  - `export function buildList(input: BuildListInput): BuiltList`
  - `export function scopeOf(place: Place): PaletteScope` (contract 4, `rankPool.ts`: top, workspace and plugin places give `"all"`, a scope place gives its scope; it is the wider `PaletteScope`, not `Scope`, because a scope place can be `clipboard`, `windows`, `snippets` or `emoji`)
  - `export function rankScopeOf(place: Place): Scope | null`
  - Not produced here, on purpose: contract 4 also declares `restGroups` and `emptyOf` in `rankPool.ts`. They are phases 46 (`restGroups`) and 35 (`emptyOf`), because the resting list and the nothing-found state are not part of the typed list this task moves. `Palette.tsx` keeps its resting code until then.
  - Not produced, on purpose: `APP_SEARCHED`. Contract 4 keeps the filter of old hits inside `buildList`, so `rankPool.ts` holds its own module-private `const APP_SEARCHED: ReadonlySet<CrossKind>` with the same three kinds as `Palette.tsx:133` (anchor `const APP_SEARCHED`; `note`, `file`, `task`). Nothing imports it. `Palette.tsx` keeps its local constant for the old memo code, and `rankPool.fixtures.ts` (task 5) keeps its own for the frozen `legacyBuildList`. The copies in `Palette.tsx` and the fixtures go with `Palette.tsx` at the cut-over.

**Gate (C1).** `Palette.tsx` calls `buildList` only when every lab switch is off and (the text is non-blank or the place is not top). Otherwise the old memo code runs untouched.

**This task changes a code path.** With every lab off, a typed query or a non-top place no longer runs the old `ranked` and `groups` memos: its list, `found` and `noMatch` come from `buildList`. Only the `rank.json` recording (through `rankPool.golden.test.ts`) and the existing palette tests pin that the two paths agree. Behaviour that neither covers is unpinned; the hand-over says so.

**Before you start (check, do not assume):** `rankPool.fixtures.ts` (task 5), `registry.ts` (task 6) and `items.ts` (task 3) must exist in `ui/shell/src/frame/picker/`. If one does not, stop: that task is not done. Then, before you create or edit any file, run `pnpm --filter @mini/shell test` once from the repo root (about 140 s) and write down the `Test Files` and `Tests` lines it ends with: Step 5 compares against them. Expect it to exit 1 with exactly one failing file, `src/importOrder.ui.test.ts`, and 3 unhandled `ReferenceError: document is not defined` errors from `src/frame/paneSettle.ts` (see the plan header's "Starting point").

- [ ] **Step 1: Write the failing tests**

(a) In `rankPool.golden.test.ts`, find task 5's `it(c.id, ...)` test, one per entry of `CASES` (the `PENDING` ids are not cases and have no test there). It compares `shape(legacyBuildList(inputFor(c)))` to `golden.queries[c.id]`, the recorded `{groups:[key|kind, title, itemIds[]][], flat, found, noMatch}`. Inside that same test, directly after that `expect`, add the second `expect` below. Keep task 5's names (`c`, `inputFor`, `shape`) and reuse the variable task 5's test already holds the parsed `GOLDEN` file in (the one in its `golden.queries[c.id]`); if the test has none, parse the file the way task 5's own `expect` does. Add only the import and the one `expect` line.

```ts
import { buildList } from "./rankPool";
// inside the same it(c.id, ...) test, after the legacyBuildList expect (`golden` is that test's parsed GOLDEN file):
expect(shape(buildList(inputFor(c)))).toEqual(golden.queries[c.id]);
```

(b) New `rankPool.test.ts`. Single-kind lists, assertions on ids only. Expected values are worked out by hand, because the test cannot be run while it is being written. The first line of the file is `// @vitest-environment happy-dom`, because the shell's test default is `node` and `rankPool.ts` loads `items.ts`, which loads the shell store, and the store reads `window.innerWidth` when it loads. The file keeps the `.test.ts` name. It also holds the cold-import test for `rankPool.ts` (the first `describe` below): `vi.resetModules()`, then a dynamic `import("./rankPool")`, with a timeout of `30_000`. A failure that says "Cannot access … before initialization" is an import cycle in `rankPool.ts` and is this task's to fix.

```ts
// @vitest-environment happy-dom
// rankPool.test.ts — the pure ranked list: ORDER, place helpers, plug-in edits.
import { describe, expect, it, vi } from "vitest";
import { ORDER, buildList, rankScopeOf, scopeOf } from "./rankPool";
import type { BuildListInput, BuiltList, PaletteGroup, PaletteItem, PickerPlugin, Place } from "./types";
import { inputFor } from "./rankPool.fixtures";
import { SKILLS_GROUP_KEY } from "../palette/agentSkills";

describe("cold import", () => {
  it("rankPool.ts loads first in a fresh module graph", async () => {
    vi.resetModules();
    await expect(import("./rankPool")).resolves.toBeDefined();
  }, 30_000);
});

describe("ORDER", () => {
  it("has the contract values", () => {
    expect(ORDER).toEqual({ kinds: 0, rewrite: 10, titlePin: 20, answers: 30, undo: 40,
      skills: 50, lead: 60, pasted: 70, undoAsked: 80, kinFocus: 90 });
  });
});

describe("place helpers", () => {
  it("scopeOf: top and workspace places give all, a scope place gives its scope", () => {
    expect(scopeOf({ kind: "top" })).toBe("all");
    expect(scopeOf({ kind: "workspace" })).toBe("all");
    expect(scopeOf({ kind: "scope", scope: "apps" })).toBe("apps");
  });
  it("scopeOf: a plugin place gives all", () => {
    expect(scopeOf({ kind: "plugin", plugin: "reel", id: "themes" })).toBe("all");
  });
  it("rankScopeOf: a scope place gives that scope, top gives all", () => {
    expect(rankScopeOf({ kind: "scope", scope: "actions" })).toBe("actions");
    expect(rankScopeOf({ kind: "top" })).toBe("all");
  });
  it("rankScopeOf: clipboard, windows, snippets and emoji give null", () => {
    for (const s of ["clipboard", "windows", "snippets", "emoji"] as const)
      expect(rankScopeOf({ kind: "scope", scope: s })).toBeNull();
  });
});

// Helpers for the edit tests. Every test row id starts with "t:", and each test keeps only those ids, so the system
// rows the actions scope adds (`Palette.tsx`, anchor `extra.push(...systemItems)`) never matter. Empty query keeps the given order inside a kind.
const row = (id: string, kind: PaletteItem["kind"] = "action") => ({ id, kind, title: id }) as PaletteItem;
const fake = (edit: Partial<PickerPlugin>): PickerPlugin => ({ id: "bar", ...edit });
const run = (all: PaletteItem[], plugins: PickerPlugin[], place: Place = { kind: "scope", scope: "actions" }): BuiltList => {
  const b: BuildListInput = inputFor({ id: "t", query: "", place, locked: false });
  return buildList({ ...b, pools: { ...b.pools, all }, plugins });
};
const mine = (b: BuiltList) => b.flat.map((i) => i.id).filter((id) => id.startsWith("t:"));

describe("plug-in edits", () => {
  const two = [row("t:1"), row("t:2")];
  it("pool().hide removes a row before ranking", () => {
    expect(mine(run(two, [fake({ pool: () => ({ hide: ["t:1"] }) })]))).toEqual(["t:2"]);
  });
  it("list().hide removes a row by id from the assembled list", () => {
    expect(mine(run(two, [fake({ list: () => ({ hide: ["t:2"] }) })]))).toEqual(["t:1"]);
  });
  it("list().add joins after the ranked rows", () => {
    expect(mine(run(two, [fake({ list: () => ({ add: [row("t:9")] }) })]))).toEqual(["t:1", "t:2", "t:9"]);
  });
  it("list().kindOrder moves the named kinds first", () => {
    const mixed = [row("t:v", "view"), row("t:a", "action")];
    // Place top: the actions scope keeps only `action` rows, so a `view` row would never reach the list there.
    const views = mine(run(mixed, [fake({ list: () => ({ kindOrder: ["view"] }) })], { kind: "top" }));
    const actions = mine(run(mixed, [fake({ list: () => ({ kindOrder: ["action"] }) })], { kind: "top" }));
    expect(views).toEqual(["t:v", "t:a"]);
    expect(actions).toEqual(["t:a", "t:v"]);
  });
  it("list().noMatch sets BuiltList.noMatch", () => {
    expect(run(two, []).noMatch).toBe(false);
    expect(run(two, [fake({ list: () => ({ noMatch: true }) })]).noMatch).toBe(true);
  });
  it("a placed group with slot front sorts before the kind groups", () => {
    const g = { kind: "action", key: "t-front", title: "Front", items: [row("t:f")] } as PaletteGroup;
    const b = run(two, [fake({ list: () => ({ groups: [{ group: g, order: ORDER.lead, slot: "front" }] }) })]);
    expect(b.groups[0].key).toBe("t-front");
    expect(mine(b)).toEqual(["t:f", "t:1", "t:2"]);
  });
  it("takes removes its ids from the other groups and an emptied group is dropped", () => {
    const g = { kind: "action", key: "t-took", title: "Took", items: [row("t:1"), row("t:2")] } as PaletteGroup;
    const b = run(two, [fake({ list: () => ({ groups: [{ group: g, order: ORDER.kinFocus, slot: "front", takes: ["t:1", "t:2"] }] }) })]);
    expect(mine(b)).toEqual(["t:1", "t:2"]);
    expect(b.groups.filter((x) => x.items.some((i) => i.id.startsWith("t:")))).toHaveLength(1);
    expect(b.groups.every((x) => x.items.length > 0)).toBe(true);
  });
  // Temporary: the contract gives `flat` no meaning yet. The phase that defines it deletes this test with the throw.
  it("a pool replace with shape flat throws until a later phase defines it", () => {
    const flat = fake({ pool: () => ({ replace: { items: [row("t:f")], shape: "flat" } }) });
    expect(() => run(two, [flat])).toThrow('buildList: replace shape "flat" is not supported yet');
    const kind = fake({ pool: () => ({ replace: { items: [row("t:k")], shape: "kind" } }) });
    expect(() => run(two, [kind])).not.toThrow();
  });
  it("a pool replace takes the whole pool and the engine skips other plug-ins' list()", () => {
    const replacer = fake({ pool: () => ({ replace: { items: [row("t:k")], shape: "kind" } }), list: () => ({ add: [row("t:own")] }) });
    const other: PickerPlugin = { id: "reel", list: () => ({ add: [row("t:never")] }) };
    expect(mine(run(two, [replacer, other]))).toEqual(["t:k", "t:own"]);
  });
  it("workspace place runs only workspace(): pool() and list() are never called", () => {
    const g = { kind: "view", key: "t-ws", title: "Here", items: [row("t:w", "view")] } as PaletteGroup;
    const boom = () => { throw new Error("must not run in the workspace place"); };
    const b = run(two, [fake({ pool: boom, list: boom, workspace: () => [{ group: g, order: ORDER.lead, slot: "end" }] })], { kind: "workspace" });
    expect(mine(b)).toEqual(["t:w"]);
    // Grouping by app is recorded by task 5's `workspace|open|plan` case and checked by task 5's golden test (one `it` per case).
  });
});

// Slots and ties for placed groups (contract 2.10 `lead`, contract 4.1 step 7). Group keys start with "t-" so they are
// told apart from the engine's own groups.
describe("placing groups", () => {
  const grp = (key: string, kind = "action") => ({ kind, key, title: key, items: [row(`t:${key}`, kind as PaletteItem["kind"])] }) as PaletteGroup;
  const keys = (b: BuiltList, prefix: string) => b.groups.map((g) => g.key).filter((k) => k.startsWith(prefix));
  it("lead lands directly before the first group that is not calc or quicklink", () => {
    const calc = fake({ list: () => ({ groups: [
      { group: grp("t-calc", "calc"), order: ORDER.kinds, slot: "front" },
      { group: grp("t-lead"), order: ORDER.lead, slot: "lead" },
    ] }) });
    const b = run(two, [calc]);
    expect(b.groups[0].key).toBe("t-calc");
    expect(b.groups[1].key).toBe("t-lead");
    expect(b.groups[2].items.some((i) => i.id === "t:1")).toBe(true);
  });
  it("lead goes last when every group is calc or quicklink", () => {
    const only = fake({
      pool: () => ({ replace: { items: [row("t:c", "calc")], shape: "kind" } }),
      list: () => ({ groups: [{ group: grp("t-lead"), order: ORDER.lead, slot: "lead" }] }),
    });
    const b = run(two, [only], { kind: "top" });
    expect(b.groups.slice(0, -1).every((g) => g.kind === "calc" || g.kind === "quicklink")).toBe(true);
    expect(b.groups.at(-1)?.key).toBe("t-lead");
  });
  it("groups with the same order go in plug-in order, and one plug-in's groups stay a block in array order", () => {
    const edit = (id: PickerPlugin["id"], ...ks: string[]): PickerPlugin => ({
      id, list: () => ({ groups: ks.map((k) => ({ group: grp(k), order: ORDER.pasted, slot: "end" as const })) }),
    });
    const bar = edit("bar", "t-tie-b1", "t-tie-b2");
    const reel = edit("reel", "t-tie-r1");
    expect(keys(run(two, [bar, reel]), "t-tie-")).toEqual(["t-tie-b1", "t-tie-b2", "t-tie-r1"]);
    expect(keys(run(two, [reel, bar]), "t-tie-")).toEqual(["t-tie-r1", "t-tie-b1", "t-tie-b2"]);
  });
});

// The core "Ask the agent" row. Task 5 cannot record it (its fixtures have `agent: null`), so this block pins it
// against `Palette.tsx` (checked), the `ranked` memo line `if (q.trim() && agent && scope === "all" && !selRows.length)`: it pushes
// `{ id: "agent:ask", kind: "agent", title: `Ask the agent: "${q.length > 40 ? `${q.slice(0, 40)}…` : q}"`,
// sub: "agent.session.create.v1", icon: "agent", data: { text: q } }` where `q` is the RAW, untrimmed text.
// `!selRows.length` is not in buildList: `selRows` is empty whenever the labs are off (`seedSel` is null; `Palette.tsx`, anchor `const seedSel = barOn`), and
// buildList only runs then.
describe("the core Ask the agent row", () => {
  const AGENT = { id: "dev.acme.agent" };
  const withQuery = (query: string, over: Partial<BuildListInput> = {}): BuildListInput =>
    ({ ...inputFor({ id: "t", query, place: { kind: "top" }, locked: false }), agent: AGENT, ...over });
  const ask = (b: BuiltList) => b.flat.find((i) => i.id === "agent:ask");
  it("is built from the raw text: the title and data.text keep the spaces as typed", () => {
    const row = ask(buildList(withQuery("  mini ")));
    expect(row?.kind).toBe("agent");
    expect(row?.title).toBe('Ask the agent: "  mini "');
    expect(row?.sub).toBe("agent.session.create.v1");
    expect(row?.icon).toBe("agent");
    expect(row?.data).toEqual({ text: "  mini " });
  });
  it("cuts the quoted text at 40 characters and adds an ellipsis", () => {
    const q = "x".repeat(41);
    expect(ask(buildList(withQuery(q)))?.title).toBe(`Ask the agent: "${"x".repeat(40)}…"`);
    expect(ask(buildList(withQuery("y".repeat(40))))?.title).toBe(`Ask the agent: "${"y".repeat(40)}"`);
  });
  it("sits in a group of kind agent", () => {
    const b = buildList(withQuery("mini"));
    expect(b.groups.some((g) => g.kind === "agent" && g.items.some((i) => i.id === "agent:ask"))).toBe(true);
  });
  it("is not offered for blank text, without an agent, or outside the all scope", () => {
    expect(ask(buildList(withQuery("   ")))).toBeUndefined();
    expect(ask(buildList(withQuery("mini", { agent: null })))).toBeUndefined();
    expect(ask(buildList(withQuery("mini", { place: { kind: "scope", scope: "apps" } })))).toBeUndefined();
  });
});

// The core Agent skills group. Task 5 cannot record it (its fixtures have `pane: null` and `pools.skills: null`), so this
// block owns it. Today it is built at `const skills = scope === "all"` and placed at `if ("skills" in ranked && ranked.skills?.length)` (both in `Palette.tsx`) only when it has rows, through `placeSkills`
// (`palette/scope.test.ts:75-80`). The ask row is switched on so the weak-match test has a trailing group to sit before.
describe("the core Agent skills group", () => {
  const PANE = { id: "p1", appId: "dev.acme.agent", appName: "Agent" };
  const SKILLS = [{ name: "triage", description: "Sort the inbox", source: "" }, { name: "review", description: "Review a change", source: "" }];
  const withSkills = (query: string, over: Partial<BuildListInput> = {}): BuildListInput => {
    const base = inputFor({ id: "t", query, place: { kind: "top" }, locked: false });
    return { ...base, pane: PANE, agent: { id: "dev.acme.agent" },
      pools: { ...base.pools, skills: { paneId: "p1", itemId: "p1", skills: SKILLS } }, ...over };
  };
  const groupsOf = (i: BuildListInput) => buildList(i).groups;
  const at = (gs: readonly PaletteGroup[]) => gs.findIndex((g) => g.key === SKILLS_GROUP_KEY);
  // The groups `placeSkills` calls trailing: kind verb, agent or web, with no key.
  const trailing = (g: PaletteGroup) => ["verb", "agent", "web"].includes(g.kind) && !g.key;
  it("is keyed SKILLS_GROUP_KEY, titled 'Skills in Agent', and holds both skills for blank text", () => {
    const g = groupsOf(withSkills("")).find((x) => x.key === SKILLS_GROUP_KEY);
    expect(g?.title).toBe("Skills in Agent");
    expect(g?.items.map((i) => i.title)).toEqual(["/triage", "/review"]);
  });
  it("leads, after any calc or quicklink group, for blank text and for a name match", () => {
    for (const q of ["", "tri"]) {
      const gs = groupsOf(withSkills(q));
      expect(at(gs)).toBeGreaterThanOrEqual(0);
      expect(gs.slice(0, at(gs)).every((g) => g.kind === "calc" || g.kind === "quicklink")).toBe(true);
    }
  });
  it("waits before the verb, ask and web groups for a description-only match such as inbox", () => {
    const gs = groupsOf(withSkills("inbox"));
    const i = at(gs);
    expect(i).toBeGreaterThanOrEqual(0);
    expect(gs.slice(0, i).some(trailing)).toBe(false);
    expect(trailing(gs[i + 1] as PaletteGroup)).toBe(true);
  });
  it("is absent when no skill matches, when pools.skills is null, outside the all scope, and when locked", () => {
    expect(at(groupsOf(withSkills("zzzz")))).toBe(-1);
    const base = withSkills("");
    expect(at(groupsOf({ ...base, pools: { ...base.pools, skills: null } }))).toBe(-1);
    expect(at(groupsOf(withSkills("", { place: { kind: "scope", scope: "apps" } })))).toBe(-1);
    expect(at(groupsOf(withSkills("", { locked: true })))).toBe(-1);
  });
});
```

(c) At the end of `rankPool.test.ts`, pin the lab gate in `Palette.tsx` to `PluginId`. Add `import { readFileSync } from "node:fs";`, `import { dirname, join } from "node:path";`, `import { fileURLToPath } from "node:url";` and `PluginId` (type, from `./types`) to the imports at the top of the file. The path is built with `join(dirname(fileURLToPath(import.meta.url)), …)` and not with `new URL(…, import.meta.url)`, because the file runs under happy-dom and its global `URL` may not be Node's; `AutoLook.ui.test.ts:51` reads a source file the same way. The `satisfies` line stops compiling when `PluginId` gains a ninth member, which forces whoever adds it to name its signal here and then in the gate.

```ts
const GATE_SIGNAL = { bar: "labBar", barAnswers: "labBarAnswers", recall: "labRecall", reel: "labReel",
  kin: "labKin", sayit: "labSayIt", intenttile: "labIntentTile", copycall: "labCopyCall" } satisfies Record<PluginId, string>;

describe("the Palette.tsx lab gate", () => {
  it("reads the signal of every PluginId", () => {
    const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../Palette.tsx"), "utf8");
    const gate = /const labsOff = [^;]*;/.exec(src)?.[0] ?? "";
    expect(gate).not.toBe("");
    for (const signal of Object.values(GATE_SIGNAL)) expect(gate).toContain(`${signal}.value`);
  });
});
```

Before saving, check that each expected list above still holds for the fixtures' `inputFor` (its empty-query order). For the "lead goes last" test, check that `"calc"` is a `PaletteItem` kind and that, with the replaced pool at place top and an empty query, `inputFor` leaves no non-calc group. `verbItems` returns nothing for blank text (`verbItems` in `picker/items.ts`, which task 3 moved out of `Palette.tsx`; today's `Palette.tsx:161`, anchor `export function verbItems(text`) and a replaced pool drops the extra pool. Task 5's `inputFor` gives blank text `calc: null` (`calculate("")` is `null`), `links: []`, `link: null`, `skills: null`, `agent: null` and `cross.hits: []`, so with the replaced pool the only group before `t-lead` is the `calc` one. Do not null anything in the test.

- [ ] **Step 2: Run the tests and see them fail**

```
pnpm --filter @mini/shell test src/frame/picker/rankPool.golden.test.ts src/frame/picker/rankPool.test.ts
```

Expected: both files fail to load with `Failed to resolve import "./rankPool"` (Vite). That is the intended red.

- [ ] **Step 3: Implement**

**3a. `picker/rankPool.ts` (new).** Imports only `./types`, `./items`, `../state/rank`, `../state/crossSearch`, `../palette/*` and `./registry`, so `importOrder.ui.test.ts` still loads it in a fresh graph.

The body below follows contract 4.1. Write it as pure functions. The signature and contract determine everything not listed here.

- Names inside `buildList`: `const q = input.query` (the raw text, as typed), `const query = q.trim()`, and `const scope = scopeOf(place)`, taken after the place is normalised (step 1). Every `q`, `query` and `scope` below means these, as in today's `ranked` memo (`Palette.tsx:681-682`, anchor `const shownCross = !locked && scope === "all"` and the `const query = q.trim();` line directly above it).
- `buildList` runs in this order:
  1. Normalise the place. A workspace place with `locked` or `standalone` becomes top.
  2. Workspace place: return `groupByApp(crossItems(shownCross), id => installed.get(id)?.name)` plus every plug-in `workspace()` group (slot end), with `found = shownCross.length`. Do not run `pool()`, `list()` or `rest()`.
  3. Build the pool from `pools.all`.
     - If `query` is empty, order it `[...recentItems(all, usage, all.length), ...rest]`. This is today's code at `Palette.tsx:713-718` (anchor `recentItems(all, usage, all.length)`). The contract omits it, and without it the empty-text order differs.
     - Build the extra pool in today's order (`Palette.tsx:744-791`, anchor `const extra`): clipboard, tiling, sysApps, system, snippets, emoji. Keep the same scope gates. Gate clipboard and sysApps on `!locked`. Do not build the recall or intent-tiling rows (they belong to plug-ins).
     - Apply each plug-in's `pool()` in this order: `hide`, `extra` (joins before snippets and emoji), `replace`. `replace.shape: "flat"` is not defined by the contract or the roadmap (checked: contract 2.10, `PoolEdit.replace`, only names the two values), so for now `buildList` throws `buildList: replace shape "flat" is not supported yet` for it. This is a temporary stand-in, not a decision: one temporary test pins the throw. The plug-in that first needs `flat` (reel, phase 32, or recall, phase 51) has the contract define it first, then replaces the throw and deletes that test in its own phase.
     - A `replace` with shape `kind` makes its `items` the whole pool: they take the place of the standard pool and the extra pool, and `pools.all` rows (and every extra row) are not ranked. The engine then does not call the `list()` of any plug-in other than the one that replaced (contract 4.1 step 2), so no other plug-in's `list().hide`, `add`, `kindOrder`, `rewrite`, `groups` or `noMatch` takes part in steps 4 to 8. The replacing plug-in's own `list()` still runs. The link group stays (contract 4.1 step 2: the core link and pasted groups still lead). The rows `topItems`, `crossItems`, `verbItems` and the ask row are built as in step 4: the contract lists them with the core pool but does not say whether a `replace` removes them. This is a temporary stand-in, not a decision; today the reel keeps fewer (Themes returns only the theme rows, and a stop only its cross rows and the ask: `Palette.tsx`, the two reel branches at the top of the `ranked` memo, from the comment `// Reel on Themes:`). The reel phase (32) decides and records it, and no test in this task pins it (the edit tests above look only at their own `t:` ids). `replace.found` is not read in this task either: no plug-in has landed to set it, and `found` stays `shownCross.length` (step 8).
  4. Rank and assemble:
     - `standard = rankScopeOf(place) === null ? [] : rankItems(locked ? pool.filter(i => i.kind !== "action") : pool, q, scope, 6, usage)`. The old `kinOneRowsCapped` wrapper is dropped; it only acts when `labKin` is on, and the kin plug-in takes it over through `list().hide`.
     - `rankedExtra = rankItems(extra, q, "all", query || scope !== "all" ? extra.length : 3)`.
     - `rows = [...topItems(calc, links), ...standard, ...rankedExtra, ...crossItems(shownCross)]`.
     - If `scope === "all" && !locked`, push `verbItems(query, actions)`.
     - If `query && agent && scope === "all"`, push the ask row, built by a module-private `askRow(q)`. It returns the same row as today (`Palette.tsx:800`, anchor `if (q.trim() && agent && scope === "all" && !selRows.length)`). `askRow` stands in for the contract's `agentAskItem` until task 35 produces that function and replaces `askRow` with it.
     - Then each `list().hide` is applied by id to all rows. Then each `list().add` is appended.
     - `shownCross` is computed as today (`Palette.tsx:682-684`, anchor `const shownCross`), using the module-private `APP_SEARCHED`.
  5. Group: `groupByKind(rows)`, then `kindOrder` (move the named kinds first), then each `rewrite`, then `pinCommandTitleMatch(groups, q)`, then `placeSkills` (core, `ORDER.skills`; title `Skills in ${pane?.appName || "Agent"}`; key `SKILLS_GROUP_KEY`; rows from `skillRows(pools.skills.skills, query, pools.skills.itemId)` (no cast: `Pools.skills.skills` is `readonly PaneSkill[]` and `skillRows` takes `readonly PaneSkill[]`, `palette/agentSkills.ts:57`). Build the rows only when `scope === "all" && !locked && pools.skills` is set (`Palette.tsx`, anchor `const skills = scope === "all"`), and place the group only when that gives at least one row (the line with `if ("skills" in ranked && ranked.skills?.length)` tests it); with no rows no group is placed. Pass the raw text `q` to `placeSkills` as its query, as that line does (`placeSkills` trims it itself).
  6. Place the plug-in `list().groups` by `order` ascending, then `slot`, with a private `placeGroups(base, placed)`:
     - front: index 0.
     - end: last.
     - lead: directly before the first group whose kind is not `calc` or `quicklink`, and at the end when there is none (`Palette.tsx`, anchor `const at = gs.findIndex((g) => g.kind !== "calc" && g.kind !== "quicklink")`; contract 2.10).
     - `{after, else}` / `{before, else}`: next to that key, else the `else` slot.
     - `after-pinned`: resolves to index 0 for now (`pinned` is ignored). Task 46 extends it for the rest list.
     - `takes`: remove those ids from every other group, then drop empty groups (as `Palette.tsx`, anchor `const rest = ordered.map((g) => ({ ...g, items: g.items.filter(`).
     - Ties (contract 4.1 step 7): groups with the same `order` are inserted in the order of the plug-ins in `plugins` (`ENTRIES` order). Several groups from one plug-in with the same `order` and `slot` go in as one block, in array order, at that slot.
  7. The link group `{kind: link.kind, key: LINK_GROUP_KEY, title: LINK_GROUP_TITLE, items: [link]}` goes at "front" when `pools.link` is set. It is only set when not locked.
  8. Return `{groups, flat: groups.flatMap(g => g.items), found: shownCross.length, noMatch}`. `noMatch` comes from the first plug-in `list().noMatch`.
- `scopeOf` and `rankScopeOf` follow the Produces list above.
- `APP_SEARCHED`: a module-private copy of `Palette.tsx:133` (anchor `const APP_SEARCHED`), not exported. Import `CrossKind` (type) from `../state/crossSearch`.

**3b. `Palette.tsx`.**
- Imports: add `labIntentTile` to the line that imports from `"../state/labs"`, whatever names it holds after task 3 (`labCairn` is no longer on it). Add `import { buildList } from "./picker/rankPool"`, `import { loadedPlugins } from "./picker/registry"` and `import type { PaletteScope, Place } from "./picker/types"`. Delete the local `PaletteScope`. Leave the local `APP_SEARCHED` where it is: the old memo code reads it.
- Gate, just above the `ranked` memo:

```ts
const labsOff = !(labBar.value || labBarAnswers.value || labRecall.value || labReel.value
  || labKin.value || labSayIt.value || labIntentTile.value || labCopyCall.value);
const builtPlace: Place = scopedOn ? { kind: "workspace" }
  : scope === "all" ? { kind: "top" } : { kind: "scope", scope };
const useBuilt = labsOff && (q.trim() !== "" || builtPlace.kind !== "top");
```

  The gate reads the eight lab signals, not the registry, because the registry is empty until the plug-ins exist and an `every(off)` check would always be true. The eight signals are the eight `PluginId` values (contract 10.1), one signal each. A lab that is on keeps the old memo code in `Palette.tsx` whatever plug-ins have landed, so the gate does not change as plug-ins arrive. It goes, with the old memos, when `Palette.tsx` is deleted (phase 99). The `GATE_SIGNAL` test in Step 1 (c) ties the list to `PluginId`. Call the place `builtPlace`, not `place`, because `place` is already a bar-placement `useState` (anchor `const [place, setPlace] = useState<BarPlacement | null>(null)`).
- Add a `built` memo that returns `buildList(input)` when `useBuilt`, else `null`. Build `input` as follows:
  - `query: q`, `place: builtPlace`, `now: Date.now()`, `locked`, `standalone`, `agent`, `usage`, `cross`.
  - `workspace: { id: ws, name: wsName }`.
  - `pane: pane ? { id: pane.id, appId: pane.appId, appName: paneApp } : null`.
  - `pools`:
    - `all`, `actions`, `calc`, `links: linkHits`, `clipboard: clipEntries`, `clipHeld: clipHeld > 0` (the code holds a number, the contract a boolean), `snippets`, `sysApps: osApps`, `tiling: tilingItems`, `system: systemItems`, `link: linkItem`, `now`.
    - `skills: paneSkills && paneSkills.itemId === skillPane ? { paneId: paneSkills.itemId, itemId: paneSkills.itemId, skills: paneSkills.skills } : null`.
    - `installed`: a `useMemo` `new Map([...installedApps].map(([id, a]) => [id, { name: a.manifest.name }]))`.
  - `snaps: {}`, `plugins: loadedPlugins()`.
  - Dependencies: the union of the two old arrays (anchors `[all, q, scope, agent, calc,` and `[ranked, q, ownLead, paneApp,`, with `ranked` removed) plus `useBuilt`. This keeps the triggers as today (C2).
- Rename `ranked` to `legacyRanked` and `groups` to `legacyGroups`.
  - Add an early return to each when `useBuilt` (ranked returns `{ items: [], own: undefined, found: 0 }`).
  - Add `useBuilt` to each dependency array.
  - Leave every other line unchanged, except that every read of `ranked` inside the old group memo (and `ranked` in its dependency array) now reads `legacyRanked`.
- Define `const groups = built ? built.groups : legacyGroups`, `const found = built ? built.found : legacyRanked.found` and `const noMatch = built ? built.noMatch : ("noMatch" in legacyRanked && !!legacyRanked.noMatch)`.
  - The readers outside the two memos change as follows: `ranked.found` in `count: ranked.found` and in `reelPillText(phase, reelStop, ranked.found)` (today's `:1067` and `:1108`) becomes `found`, and the `ranked.noMatch` test in `const noMatchText = "noMatch" in ranked && ranked.noMatch ? …` (today's `:1851`) becomes `noMatch`. The `const noMatch = "noMatch" in ranked && ranked.noMatch;` line inside the group memo is one of the memo's own reads: it becomes `"noMatch" in legacyRanked && legacyRanked.noMatch`, like the rest.
  - After the edit, `rg -n "\branked\b" ui/shell/src/frame/Palette.tsx` finds no code reader (comments aside).

**Moves and repoints (searched separately; run each before editing).**
- Direct references:
  - `rg -n "APP_SEARCHED|PaletteScope" ui/shell/src`. Before this task `APP_SEARCHED` appears in `Palette.tsx` as the declaration (`const APP_SEARCHED`) and one use in the `shownCross` expression (anchor `APP_SEARCHED.has(h.kind) && cross.q === query`); check that nothing else appears except task 5's copy in `rankPool.fixtures.ts`. It stays there, and after this task `rankPool.ts` holds a second, private copy.
  - `rg -n "\branked\b|\bgroups\b" ui/shell/src/frame/Palette.tsx` to find every reader of the renamed memos.
- Type references: `rg -n "PaletteScope" ui/shell/src --type ts` and the same in `.tsx`.
- String literals: `rg -n '"APP_SEARCHED"|"PaletteScope"' ui/shell/src tools`.
- Dynamic imports and `require`: `rg -n "import\(.*Palette|require\(.*Palette" ui/shell/src`.
- Re-exports: `rg -n "export .* from .*(rankPool|Palette)" ui/shell/src`.
- Tests and mocks: `rg -ln "APP_SEARCHED|PaletteScope|Palette\.tsx" ui/shell/src --glob "*.test.*"`. Two tests read `Palette.tsx` as text: `leadTile.test.ts` matches `LEAD_KINDS`, `<LeadTile>{tile}</LeadTile>` and two `<ItemMark …>` strings, and `popups.audit.test.ts` matches `occlude("palette")`. None of those strings sits in a line this task edits. `palette.confirms.ui.test.ts` and `rooms.kinFoundFocusPalette.ui.test.ts` name the file only in comments. If the search finds another test that reads the file as text, check its matched string against the lines this task edits.

Not checked: whether `Snippet` and `SymbolEntry` import cleanly into `rankPool.ts`. (`PaneSkill` is exported from `palette/agentSkills.ts:28`, and `rankPool.ts` does not need to import it.)

- [ ] **Step 4: Run the tests and see them pass**

```
pnpm --filter @mini/shell test src/frame/picker/rankPool.golden.test.ts src/frame/picker/rankPool.test.ts src/frame/picker/rankPool.dom.ui.test.ts
```

Expected: PASS, with `Test Files  3 passed (3)` and a `Tests` count above zero (a mistyped path also exits 0, with no tests run). `buildList` output equals the recorded `rank.json` for every case in `CASES`, and the DOM test from task 5 still passes.

- [ ] **Step 5: Verify the phase**

```
node tools/typecheck.mjs --filter @mini/shell
pnpm typecheck
pnpm lint
pnpm lint:style
pnpm --filter @mini/shell test
```

`Palette.tsx` loses the local `PaletteScope`. `pnpm lint` exits 1 on today's tree, so exit 0 is not the pass condition. It passes when no rule's count rises against the "now" figures in the plan header's "Starting point" and no new rule appears. A fall goes in the hand-over with both numbers. Nobody edits `tools/lint-baseline.json`, and no agent runs `pnpm lint --update`. `tools/lint-style-baseline.json:481-483` covers `Palette.tsx` spacing, so check it if `lint:style` moves. There is no ESLint in this repo. Expected: no new errors and the old palette tests pass unchanged. The shell suite exits 1 with the same known failures as at the start: exactly one failing file, `src/importOrder.ui.test.ts` (a timeout), and the 3 `paneSettle.ts` errors. `Test Files` is the total you wrote down in "Before you start" plus 1 (`rankPool.test.ts`), and the passed-test count is the one you wrote down plus 28 (the `it` cases of `rankPool.test.ts`; `rankPool.golden.test.ts` gains an `expect` in its existing cases, not new tests).

- [ ] **Step 6: Hand over to the integrator**

Files changed:
- `ui/shell/src/frame/picker/rankPool.ts` (new)
- `ui/shell/src/frame/picker/rankPool.test.ts` (new)
- `ui/shell/src/frame/picker/rankPool.golden.test.ts`
- `ui/shell/src/frame/Palette.tsx`

Also list each lint rule whose count fell, with both counts, from Step 5.

Say that, with every lab off, the typed and non-top paths of `Palette.tsx` now run through `buildList`, and that only `rank.json` and the existing palette tests pin them. Name any behaviour of those paths that you found neither covers.

Grouping of cross hits by app is covered by task 5's golden case `workspace|open|plan`, not by a hand-worked test in `rankPool.test.ts`.

Suggested commit message: `Picker: build the typed and non-top ranked list in buildList`

### Task 8: Move search of other apps into createCrossSearch

**Files (3, limit is 5):**
1. `ui/shell/src/frame/picker/crossSearch.ts` (new)
2. `ui/shell/src/frame/picker/crossSearch.test.ts` (new)
3. `ui/shell/src/frame/Palette.tsx` (edit)

`picker/types.ts` is read (Step 2), not edited.

**Depends on:** tasks 2, 3 and 7. Task 2 creates `picker/types.ts` with `CrossView`, `CrossRequest` and `PaletteScope`; this task cannot start without it (Step 1). Tasks 3 and 7 edit `Palette.tsx` before this one: they shift its line numbers, and task 7 renames the `ranked` memo to `legacyRanked`. Every anchor in this task is a piece of text to search for, so find each one by its text and treat the line numbers as "about". **Consumes:** `CrossView` and `CrossRequest` from `./types` only; `PaletteScope` is not used in this task, so do not import it. **Produces:** `CROSS_DEBOUNCE_MS`, `crossOpen`, `CrossSearch`, `createCrossSearch`, plus re-exports of `CROSS_MIN_CHARS` and `SEARCH_SOURCE_TIMEOUT_MS`.

**Goal:** the debounce, the minimum characters, the per-source timeout, the locked rule and the stale-answer rule leave the component. Behaviour does not change. `ui/shell/src/state/crossSearch.ts` is NOT edited (`searchWorkspace` already does the per-source timeout). That includes `currentHits` (`:246`): it takes a mutable `CrossHit[]`, so Step 5c-bis wraps the call in `Palette.tsx` instead of widening it.

#### What the code does today (checked)
`Palette.tsx`, anchor `// Other apps' things (P6)` (about 480) to `useEffect(() => { clearBotPictures(); return clearBotPictures; }, [ws]);` (about 525):
- State: `const [cross, setCross] = useState<CrossResult & { q: string; source?: ReelSource }>({ q: "", workspace: ws, hits: [], failed: [] })` (anchor `const [cross, setCross]`, ~494).
- One effect, deps `[q, scope, actions, locked, ws, source, stops]` (anchor: `useEffect(() => {` immediately followed by `const query = q.trim();` and ending at `}, [q, scope, actions, locked, ws, source, stops]);`, lines 503-518. The line `const query = q.trim();` alone is NOT unique: it is also at about line 681, the first line of the old ranked memo (`const legacyRanked = useMemo(() => {`). Do not edit that one):
  - Gate closed when `locked || scope !== "all" || query.length < CROSS_MIN_CHARS || !actions.length || source === "themes"`: `setCross({ q: "", workspace: ws, hits: [], failed: [] })` and return. Nothing is searched.
  - Otherwise `kinds = source !== "everywhere" ? reelKinds(stops, source) : undefined`, then after `setTimeout(..., 180)` calls `searchWorkspace(query, actions, api.invoke, contexts.value?.active, kinds, accept).then(accept)`. `accept` is called for each early snapshot and once more with the final one.
  - `accept(r)`: ignored if `!live || r.workspace !== activeWorkspaceId.value`; else `if (!follow.current) follow.current = searchSelection.current;` then `setCross({ ...r, q: query, source })`.
  - Cleanup: `live = false; clearTimeout(t)`. It does not clear the view; old hits stay on screen until the new answer or a closed gate.
- `locked` is `standalone && session.locked` (anchor `const locked = standalone && session.locked;`, ~404). It stays in Palette and is passed in as `req.locked`.
- Readers of `cross` that must keep working: `cross.workspace !== ws` and `loadBotPictures(cross.hits, ...)` (~522), `cross.q === q.trim()` and `failureNotice(cross.failed)` (anchor `const notice =`, ~526), `currentHits(cross, ws)` and `cross.q === query` (anchor `const shownCross`, ~682), `(cross.source ?? "everywhere") === source` (~698), `answered: cross.q ? { q: cross.q, source: cross.source ?? "everywhere" } : null` (anchor `reelPhase({`, ~1067), `cross.q !== q.trim()` (anchor `Searching ${wsName`, ~1853), and `cross` in the memo deps array (anchor `}, [all, q, scope, agent, calc, linkHits, cross,`, ~816). Line numbers are from today's file; find by anchor.

#### Steps

- [ ] **Step 1: Re-read before touching anything.** Read `Palette.tsx` in ranges of at most 150 lines around the anchors above, `ui/shell/src/state/crossSearch.ts` lines 179-250, `ui/shell/src/frame/picker/types.ts` (the `CrossView`/`CrossRequest` block), and `ui/shell/src/state/crossSearch.test.ts` (the `vi.useFakeTimers` test at its end shows the fake-timer style). Confirm `picker/types.ts` exists. If it does not, stop and report "task 2 not landed" in the hand-over; do not create it. Then, before any edit, run `pnpm lint` and `pnpm --filter @mini/shell test` once and keep their output: both can already fail on the untouched tree, and Step 6 compares against these two runs. Write down, in the hand-over, the `Test Files` and `Tests` lines of the suite run (passed, failed, skipped and the totals in brackets), the names of the failing files and the count of unhandled errors; Step 6.3 adds this task's own figures to those numbers.

- [ ] **Step 2: Check `picker/types.ts` (read only, no edit).** Confirm that `CrossRequest.context` is `() => Context | undefined`, that the file imports `Context` from `@mini/types`, and that `CrossRequest` has no `workspaceId` field. If any of these is not so, stop and tell the integrator: `picker/types.ts` does not match contract 2.3. Do not edit `types.ts`.

- [ ] **Step 3: Write the tests first** in `ui/shell/src/frame/picker/crossSearch.test.ts` (node environment, no DOM). Imports: `import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";`, `import type { ActionInfo, InvokeResponse } from "@mini/types";`, `import type { CrossRequest } from "./types";` and `import { CROSS_DEBOUNCE_MS, SEARCH_SOURCE_TIMEOUT_MS, createCrossSearch, crossOpen } from "./crossSearch";`. `vi.useFakeTimers()` in `beforeEach`, `vi.useRealTimers()` in `afterEach`. Copy the helpers `act(...)` and `ok(...)` from `ui/shell/src/state/crossSearch.test.ts` lines 5-6 (copy, do not import; no shared test helper exists). Also copy the `OUT`-style invoke map (see `state/crossSearch.test.ts:8-13`) with only what is needed here.

  **Fixtures (use these literally):**
  - `const tabsAction = act("browser.tabs.list.v1", "browser");` `const chatsAction = act("agent.conversations.list.v1", "agent");` `const notesAction = act("notes.search.v1", "notes");` (`act` sets `appName` to the `appId`, so a failed source is named `"browser"`, `"agent"` or `"notes"`.)
  - `const OUT: Record<string, unknown> = { "browser.tabs.list.v1": { tabs: [{ id: "t1", title: "Mini docs", url: "https://docs.mini.dev/sdk" }] }, "agent.conversations.list.v1": { conversations: [{ id: "c1", title: "Plan the Mini launch" }] }, "notes.search.v1": { notes: [{ id: "n1", title: "Mini notes", text: "mini" }] } }`. A helper `answer = vi.fn(async (r: { action: string }) => ok(OUT[r.action]))` is the default `invoke`. (`hitsFromTabs`/`hitsFromConversations` keep a row only when it matches the query; "mini" matches all three rows; "docs" matches the tab row only.)
  - **Waiting:** `searchWorkspace` resolves through `await` and `Promise.race`, so every test that advances a timer uses `await vi.advanceTimersByTimeAsync(ms)` (the style of `state/crossSearch.test.ts:89`), never the sync `advanceTimersByTime`. After the last advance of a step, add `await vi.advanceTimersByTimeAsync(0)` to flush the answer.
  - A local `req(over?: Partial<CrossRequest>): CrossRequest` helper: `{ query: "mini", actions: [tabsAction], locked: false, scope: "all", kinds: null, tag: null, context: () => ({ workspace: "w1" }), ...over }`. Build the search with `createCrossSearch({ invoke, activeWorkspaceId: () => active, onAccept })` where `active` is a `let` (starts `"w1"`) the test can change and `onAccept = vi.fn()`.
  - A source that has not answered yet: a promise made with `let release!: (r: InvokeResponse) => void; const slow = new Promise<InvokeResponse>((res) => { release = res; });`, returned by `invoke` for the tabs action; `release(ok(OUT["browser.tabs.list.v1"]))` answers it later.

  Write exactly these tests (each name is the `it` text). **Count: test 1 is ONE `it.each` with 7 rows (the open case plus the 6 closed ones); tests 2 to 13 are 13 `it`s (test 8 has two). So the file has 20 tests as vitest counts them (14 `it`/`it.each` calls).**
  1. One `it.each`, written exactly as `it.each<[open: boolean, why: string, over: Partial<CrossRequest>]>([ ...the 7 rows... ])("crossOpen is %s when %s", (open, _why, over) => { expect(crossOpen(req(over))).toBe(open); });`. The rows, in this order: `[true, "nothing changes", {}]`, `[false, "locked", { locked: true }]`, `[false, "the scope is not All", { scope: "apps" }]`, `[false, "the query is one character", { query: "m" }]`, `[false, "the query is empty", { query: "" }]`, `[false, "there are no actions", { actions: [] }]`, `[false, "kinds is off", { kinds: "off" }]`.
  2. `"asks nothing before 180 ms and every source after"`: `start(req({ actions: [tabsAction, chatsAction] }))`; advance 179 ms, `invoke` not called; advance 1 more ms, called twice (once per action); `CROSS_DEBOUNCE_MS` equals 180.
  3. `"a gate that is closed clears the view and asks nothing"`: start an open request and let it answer; then `start(req({ locked: true }))`; view is `{ q: "", workspace: "w1", hits: [], failed: [] }` (`toMatchObject`; the cleared workspace is `deps.activeWorkspaceId()`, here `"w1"`, which pins that choice, since `CrossRequest` has no workspace field), a different object than before (`not.toBe`), advance 10 s, `invoke` call count unchanged. Then, in the same `it` (there is no room for another `it` in the count), run the same steps again for `start(null)`: first start an open request again with `start(req())`, advance 180 ms and flush, so the view is no longer the cleared one; take that view and the `invoke` call count; then `start(null)`; the view is cleared again (`toMatchObject`) and is not the object taken just before (`not.toBe`); advance 10 s; the call count has not changed from the one just taken.
  4. `"a new start keeps the old hits until the new answer arrives"`: answer "mini"; `start(req({ query: "docs" }))` (tabs only, so "docs" still matches the tab row); before the debounce ends `view.value.q` is still `"mini"` and `hits` non-empty; after the answer it is `"docs"`.
  5. `"an answer from a workspace the person has left is dropped"`: `start(req())`, then set `active = "w2"` before the timers advance; after everything settles `view.value.hits` is `[]`, `onAccept` was not called, and `pending.value` is `false`.
  6. `"a source that does not answer is named after 2,500 ms and the others still show"`: tabs never resolves, chats resolves. After `CROSS_DEBOUNCE_MS` the chat hit is in the view (early arrival) and `pending.value` is `true`; after `SEARCH_SOURCE_TIMEOUT_MS` more, `view.value.failed` equals `["browser"]` (`failed` is an array of app names) and `pending.value` is `false`. Setup: `actions: [tabsAction, chatsAction]`; `invoke` returns `new Promise(() => {})` for the tabs action and `ok(OUT[...])` for chats.
  7. `"each arrival calls onAccept and carries the tag"`: with `tag: "notes"`, `view.value.tag === "notes"` after an arrival; with `tag: null`, `view.value.tag` is `undefined`; `onAccept` is called once per snapshot `searchWorkspace` delivers. `searchWorkspace` (`state/crossSearch.ts:232-236`) sends an early snapshot whenever a source that has hits finishes while another is still pending, then the final one. So: with ONLY `chatsAction` given (exactly one source has hits, and it finishes last) `onAccept` is called once; with the slow-source setup of test 6 it is called twice (advance `CROSS_DEBOUNCE_MS` and flush: one call, the early snapshot with the chat hit; then advance `SEARCH_SOURCE_TIMEOUT_MS` and flush: two calls, the second being the final snapshot). Do NOT give tabs and chats both hits and expect 1: tabs finishes first with chats pending, so that gives 2 (`state/crossSearch.test.ts:68-80` shows the early snapshot). Also, `onAccept` runs before the view changes: with a local instance (only `chatsAction`) whose `onAccept` records `search.view.value.q` when it is called, the recorded value is `""` (the view from before the arrival).
  8. `"cancel stops a waiting search and leaves the view"` (`start`, `cancel`, advance 10 s: `invoke` not called, view unchanged, `pending.value` false) and `"dispose clears the view and cancels"` (first `start(req())`, advance `CROSS_DEBOUNCE_MS` and flush, so `view.value.hits` is non-empty; take that view and the `invoke` call count; then `dispose()`: `view.value` matches `{ q: "", hits: [], failed: [] }` (`toMatchObject`) and is not the object taken (`not.toBe`); then `start(req())` again, advance 10 s: the `invoke` call count is unchanged, so a `start` after `dispose` does nothing).
  9. `"kinds is handed to the search"`: with `kinds: new Set(["note"])` and `actions: [tabsAction, notesAction]`, only the notes action (`"notes.search.v1"`) is invoked (this is `searchWorkspace`'s own `want` rule at `state/crossSearch.ts` anchor `const want =`; the test pins that `createCrossSearch` hands `kinds` over).
  10. `"context is read when the timer fires, not at start"`: `context = vi.fn(() => ({ workspace: "w1" }))` and `start(req({ context }))`; advance 179 ms, `context` not called; advance 1 more ms, `context` called once; after the flush, the first `invoke` call's argument matches `{ action: "browser.tabs.list.v1", context: { workspace: "w1" } }` (`toMatchObject`).
  11. `"a newer start retires the older search"`: `invoke` returns the `slow` promise for the tabs action and `ok(OUT[...])` for chats. `start(req({ query: "docs" }))`, advance `CROSS_DEBOUNCE_MS` (the tabs source is now asked and unanswered). Then `start(req({ actions: [chatsAction] }))`. Release `slow` and flush: `view.value.q` is still `""`, `onAccept` was not called, and `pending.value` is still `true` (the older search does not end the newer one's wait). Advance `CROSS_DEBOUNCE_MS` and flush: `view.value.q` is `"mini"` with the chat hit, `onAccept` was called once, `pending.value` is `false`.
  12. `"cancel stops a search that is already asked"`: the tabs action returns the `slow` promise. `start(req())`, advance `CROSS_DEBOUNCE_MS`; `pending.value` is `true`. Call `cancel()`; `pending.value` is `false`. Release `slow` and flush: `view.value` is the same object as before the release (`toBe`), `onAccept` was not called, `pending.value` is still `false`.
  13. `"loads as the first module of a fresh graph"`, the last test in the file: `vi.resetModules(); await expect(import("./crossSearch")).resolves.toBeDefined();` (start the test body with `vi.useRealTimers();`, because the file's `beforeEach` installed fake timers and this test does not want them) with a timeout of `30_000` as the third argument of `it`. It proves a cold first import of `picker/crossSearch.ts` (the full shell run cannot: `importOrder.ui.test.ts` already times out). The module's graph needs no DOM, so the file keeps the node environment and gets no `happy-dom` line. An error that says "Cannot access … before initialization" is an import cycle in `crossSearch.ts` and is this task's to fix.
  Do not assert on the exact `invoke` argument beyond `action` and `context` (the input shapes belong to `state/crossSearch.ts`). Run the file now; it must fail to load because `./crossSearch` does not exist: vitest reports the whole file as failed with 0 tests run, not 20 failing tests. Command in Step 6.1.

- [ ] **Step 4: Write `ui/shell/src/frame/picker/crossSearch.ts`.** Markup-free: no Preact, no DOM, imports only `@preact/signals` (`signal`, and `type ReadonlySignal` for the `CrossSearch` interface, contract section 5), `@mini/types` (types), `../../state/crossSearch` (`CROSS_MIN_CHARS`, `searchWorkspace`, `type CrossResult`) and `./types`. Exactly the exports declared in contract section 5 (see `one-picker-contract.md` section 5, "Wraps the effect at `Palette.tsx:503-518`"). Rules, all taken from the code above:
  - `export { CROSS_MIN_CHARS, SEARCH_SOURCE_TIMEOUT_MS } from "../../state/crossSearch";` and `export const CROSS_DEBOUNCE_MS = 180;`. Do not redefine the two re-exported numbers.
  - `crossOpen(req)` returns `!req.locked && req.scope === "all" && req.query.length >= CROSS_MIN_CHARS && req.actions.length > 0 && req.kinds !== "off"`. `req.query` is already trimmed by the caller; do not trim again.
  - `createCrossSearch(deps)`: `invoke` is declared `(...args: never[]) => unknown` by the contract, so cast ONCE inside: `const invoke = deps.invoke as unknown as (r: InvokeRequest) => Promise<InvokeResponse>` (types from `@mini/types`). Do not export that cast.
  - Two signals: `view` (initial `{ q: "", workspace: deps.activeWorkspaceId(), hits: [], failed: [] }`) and `pending` (initial `false`). The clear operation always assigns a NEW object (so the identity changes), sets `pending` false, and writes `workspace: deps.activeWorkspaceId()` (read at clear time; the old code wrote `ws`, which is `activeWorkspaceId.value` (anchor `const ws = activeWorkspaceId.value;` in `Palette.tsx`), so nothing changes). `CrossRequest` has no workspace field: the cleared view and the stale check both use `deps.activeWorkspaceId()`.
  - `start(req)`: first cancel whatever runs (clear the timer, retire the previous token). If `req === null` or `!crossOpen(req)`: clear and return. Otherwise set `pending` true and set one timer of `CROSS_DEBOUNCE_MS`. Do NOT clear the view here (old hits stay until the new answer; test 4).
  - When the timer fires: read `req.context()` then, not at `start`. `context` returns a `Context` (`{ account?, org?, workspace, project? }`, from `@mini/types`) and it is passed to `searchWorkspace` as it is, so `invoke` gets the whole context. Write `const kinds = req.kinds === null || req.kinds === "off" ? undefined : req.kinds;` (the gate keeps `"off"` from reaching here; the check narrows the type, no cast), then call `searchWorkspace(req.query, req.actions, invoke, req.context(), kinds, accept).then(accept)`. When the final `.then(accept)` has run, set `pending` false only if this start's token is still the current one.
  - `accept(r: CrossResult)`: ignore if this start's token is retired or `r.workspace !== deps.activeWorkspaceId()`; else call `deps.onAccept?.()` FIRST (the old code set `follow.current` before it set the state), then write `view.value = { ...r, q: req.query, tag: req.tag ?? undefined }`. (`CrossResult` has `hits: CrossHit[]`; `CrossView.hits` is `readonly CrossHit[]`; no cast needed.)
  - `cancel()`: clear the timer, retire the token (this also marks a search already asked as stale), set `pending` false; leave `view` alone. `dispose()`: `cancel()`, clear the view, and set a `disposed` flag after which `start` does nothing.
  - No `any`, no logging, no module-level state (two instances must not share anything).
  Run the test file; all 20 pass (see the count in Step 3).

- [ ] **Step 5: Wire `Palette.tsx` (behaviour unchanged).** Re-read the anchors again first (line numbers may have moved). Then, in this order, with a re-read after each:
  a. Imports: add `import { createCrossSearch } from "./picker/crossSearch";`. In the `../state/crossSearch` import (anchor `import { CROSS_MIN_CHARS, botTriggerInput`) remove `searchWorkspace` and `type CrossResult` ONLY after (c) leaves them unused (`CrossResult` is used at the `useState<CrossResult & {` line (anchor `const [cross, setCross]`) and at `const accept = (r: CrossResult)`, `searchWorkspace` at the `void searchWorkspace(` call inside the `setTimeout`; all three are inside what (b) and (c) replace; (d) only touches `cross.source`). Keep `currentHits` (still used, see 5c-bis); keep `CROSS_MIN_CHARS`, `type CrossHit`, `type CrossKind` if still used (search the file for each name, separately, before removing). Leave `useState` (used elsewhere).
  b. Replace the `useState` line (anchor `const [cross, setCross]`) with a once-built instance and a signal read, in this shape (`follow` and `searchSelection` stay declared above it, anchor `const follow = useRef`):
     ```
     const search = useMemo(() => createCrossSearch({
       invoke: (...args: never[]) => (api.invoke as (...a: never[]) => unknown)(...args),
       activeWorkspaceId: () => activeWorkspaceId.value,
       onAccept: () => {
         // A new result group can move the row selected with the arrow keys.
         if (!follow.current) follow.current = searchSelection.current;
       },
     }), []);
     // An answer for a workspace the person has since left is dropped (in the search, and in `currentHits` below).
     const cross = search.view.value;
     ```
     `invoke` is a wrapper so that `api.invoke` is read on every call, as the old effect did (a test may replace it with `vi.spyOn(api, "invoke")`). Add `useEffect(() => () => search.dispose(), [search]);` directly under the `const cross = search.view.value;` line, at the top level of the component. The palette tests in Step 6.2 must stay green; if the palette does not redraw when `search.view` changes, stop and report.
  c. Replace the body of the effect. The effect is the `useEffect(() => {` whose first statement is `const query = q.trim();` and whose deps array is `[q, scope, actions, locked, ws, source, stops]` (the only such effect, about line 503; the other `const query = q.trim();` at about 681 is inside the `legacyRanked` memo, so do not touch that one). Delete every line between that `useEffect(() => {` line and its closing `}, [q, scope, actions, locked, ws, source, stops]);` line, keep those two lines, and put in their place a body that builds the request and starts it:
     ```
     search.start({
       query: q.trim(),
       actions,
       locked,
       scope,
       // On a Reel stop, only that place's apps are asked.
       kinds: source === "themes" ? "off" : source !== "everywhere" ? (reelKinds(stops, source) ?? null) : null,
       tag: source,
       context: () => contexts.value?.active,
     });
     return () => search.cancel();
     ```
     Keep the deps array exactly `[q, scope, actions, locked, ws, source, stops]` (`search` is not added; `ws` stays because a workspace switch must restart the search).
  c-bis. **Typecheck fix.** `currentHits(result: Pick<CrossResult, "workspace" | "hits">, ...)` (`state/crossSearch.ts:246`) wants a mutable `CrossHit[]`, but `cross.hits` is now `readonly CrossHit[]` (contract 2.3), and TypeScript rejects a readonly array there. `state/crossSearch.ts` is not edited, so at the call in the `shownCross` memo (anchor `currentHits(cross, ws)`, ~683) write `currentHits({ workspace: cross.workspace, hits: [...cross.hits] }, ws)`. The return stays `CrossHit[]`. The other readers are fine: `loadBotPictures` (`state/botPictures.ts:29`, `hits: readonly CrossHit[]`) and `failureNotice(failed: readonly string[])` (`state/crossSearch.ts:252`) already take readonly types. (The `CrossResult` to `CrossView` direction in `accept` needs no cast either.)
  d. Replace the `cross.source` readers: at the `(cross.source ?? "everywhere") === source` line use `(cross.tag ?? "everywhere") === source`; at the `reelPhase({` call use `source: (cross.tag ?? "everywhere") as ReelSource` inside `answered` (the one cast; `ReelSource` is already imported in the file). Nothing else that reads `cross` changes.
  e. Delete nothing else. `loadBotPictures`, `clearBotPictures`, `notice`, `shownCross` stay.
  **Searches to run after the edit (separately, each across `ui/shell/src` and `tools`):**
  - Direct references: `setCross`, `searchWorkspace` (still imported by `ui/shell/src/frame/CueSheet.tsx:18` and `state/*.test.ts`; those do not change), `CrossResult`, `cross.source`, `.source` on any cross value.
  - Type references: `CrossResult & {` and `ReelSource` uses touching `cross`.
  - String literals: `"themes"` near the gate, `"everywhere"`.
  - Dynamic imports/`require`: `import("../frame/Palette")`, `import("./Palette")`. `Palette` is still the module that exports what it did; no export is added or removed.
  - Re-exports/barrels: any `index.ts` under `ui/shell/src/frame` re-exporting from `picker/` (none exists today; confirm).
  - Tests and mocks: `ui/shell/src/frame/palette*.ui.test.ts` (they mock `../api/client` or spy on `api.invoke` and give `invoke`; the instance calls `api.invoke` on every call, so `vi.mock` and `vi.spyOn(api, "invoke")` still take effect) and `ui/shell/src/state/crossSearch*.test.ts`.
  - Tests that read `Palette.tsx` as text: `ui/shell/src/frame/picker/rankPool.test.ts` (added by task 7) reads only the `const labsOff = …;` line; this task does not touch that line.

- [ ] **Step 6: Verify the phase.** From the repo root, run all of these; fix every error before reporting. `pnpm lint` and the whole shell suite already fail on the untouched tree, so for those two the rule is "no worse than the runs kept in Step 1":
  1. `pnpm --filter @mini/shell test src/frame/picker/crossSearch.test.ts` passes. Read the counts: `Test Files 1 passed (1)` and `Tests 20 passed (20)` (the script runs with `--passWithNoTests`, so a mistyped path also exits 0; test 1's `it.each` has 7 rows and counts per row; tests 2 to 13 are 13 `it`s).
  2. Old palette tests unedited and green: `pnpm --filter @mini/shell test src/frame/palette.ui.test.ts src/frame/palette.workspace.ui.test.ts src/frame/palette.scoped.ui.test.ts src/frame/palette.reel.ui.test.ts src/frame/palette.keyboard.ui.test.ts src/frame/palette.omni.ui.test.ts src/frame/palette.words.ui.test.ts src/frame/palette.wordsBoth.ui.test.ts src/frame/palette.wordsNumbers.ui.test.ts src/frame/palette.panePreview.ui.test.ts` (`palette.omni` drives the cross search: `notes.search.v1` at line 96 and the bot-picture call `agent.bot.picture.v1` at line 184, which depends on the `[cross, actions, ws]` effect seeing the same `cross` identity) and `pnpm --filter @mini/shell test src/state/crossSearch.test.ts src/state/crossSearch.workspace.test.ts src/state/crossSearch.reel.test.ts src/state/crossSearch.omni.test.ts`.
  3. `pnpm --filter @mini/shell test` (whole shell suite) gives the same result as the run kept in Step 1, plus this task: the `Test Files` passed figure is the Step 1 passed figure plus 1 and its total in brackets is plus 1 (failed and skipped unchanged), and the `Tests` passed figure is the Step 1 passed figure plus 20 and its total in brackets is plus 20 (failed and skipped unchanged). The numbers are relative to the run kept in Step 1, not to the untouched tree, because earlier tasks have already added test files and tests. The one failing file is the same as at the start, `src/importOrder.ui.test.ts` (timed out at 120000 ms), with the same 3 unhandled errors, and no other file or error. If `importOrder.ui.test.ts` now fails with "Cannot access ... before initialization" instead of a timeout, a new file has created an import cycle: that is a real failure, fix it.
  4. `node tools/typecheck.mjs --filter @mini/shell --force` exits 0 and prints `typecheck: 1 checked, 0 cached` (about 1 minute; `--force` makes it a real pass, not a cached one). Then `pnpm typecheck` exits 0.
  5. `pnpm lint:style` exits 0 (`lint-style: ok`) and `tools/lint-style-baseline.json` does not change (the two new files contain no colours, sizes or z-index, so none is expected). `pnpm lint` exits 1 today, so exit 0 is not its pass condition: run it again and compare its Biome lines with the run kept in Step 1, rule by rule. No rule count may rise and no rule may appear that was not listed before; a count that fell (removed unused imports) is fine and goes in the hand-over with both numbers. Write the test file with no `!` after an expression (a new `noNonNullAssertion` raises a count). Ignore the clippy lines (this task touches no Rust). Do NOT run `pnpm lint --update` and do not edit `tools/lint-baseline.json`.
  6. Phase-specific: search `Palette.tsx` for `setTimeout(` near the cross effect and for `180`; neither remains in the cross effect. `grep` that `picker/crossSearch.ts` has no import of `preact` (only `@preact/signals`) and no `document`/`window`.
  **Done when:** items 1, 2, 4, 5 and 6 pass, item 3 shows no new failing file or error compared with the start, no lint rule count rose and no new rule appeared, and no skipped test was added.

- [ ] **Step 7: Hand over to the integrator.** Do not run git. List: `ui/shell/src/frame/picker/crossSearch.ts` (new), `ui/shell/src/frame/picker/crossSearch.test.ts` (new) and `ui/shell/src/frame/Palette.tsx`. `picker/types.ts` is not in the list. Also say whether Step 2's check found the `Context` import, `context: () => Context | undefined` and no `workspaceId`, and give the whole-suite `Test Files` and `Tests` counts before and after, and every lint rule whose count fell, with both numbers (none rose). Suggested commit message: `Picker: move the search of other apps out of the palette into createCrossSearch`.

### Task 9: Pin the confirm and form rules

**Goal.** Write tests for wording, default focus and refused cases against the OLD palette, before any flow moves. They pin only what `palette.confirms`, `palette.flows` (`:212-245`), `palette.longPaste` (`:53`), `palette.snippets` and the shell's `schema.ts` do not. Already pinned there, so NOT repeated except where a sketch below adds a new assertion: the external sentence and focus on `Run Send the digest`, Escape backing out of a step with focus back on the field, a destructive step landing on `Back` with "may not be undone" and a second Return cancelling, Escape clearing and then closing, with the footer reading "esc clear" (`palette.flows:155-165`), and the agent-path `TOO_LONG` text with no dispatch, no close and the field kept (`longPaste:53-60`). `palette.clipboard` has nothing to do with these rules. New here: an edit putting the step away, the full destructive sentence, the footer words, the required and numeric errors, the action path of `TOO_LONG`, the risky long-payload step, the blank snippet, and a cold first import of `testkit.ts`. No source file changes. Keep every selector in ONE place (`testkit.ts`), so that a later view repoints one file and not the tests.

**If a test fails against the old palette,** correct the test (the selector, or the wording copied from the source anchor cited below), never the source. If the old palette truly breaks the rule stated, stop and tell the integrator.

**Depends on:** 3, by the roadmap's build order only; this task uses nothing from it. **Must land before:** tasks 10, 11 and 14, which use `mountPicker`, `pickerView` and the handle from `testkit.ts`.

**Files:** (3 new, max 5)
- Create: `ui/shell/src/frame/picker/testkit.ts`
- Create: `ui/shell/src/frame/picker/forms.rules.ui.test.ts`
- Create: `ui/shell/src/frame/picker/forms.refused.ui.test.ts`
- Modify: none. Test: the two `*.ui.test.ts` files above. (Step 4's mutation check edits `ui/shell/src/frame/Palette.tsx` for a moment, after a copy of it is saved outside the repo, and restores it from that copy, checked with `cmp`; the finished change holds only the three new files.)

**Interfaces**
- Consumes: none from other tasks. At runtime it imports the old `Palette` from `ui/shell/src/frame/Palette.tsx` (via `../Palette`) and these signals (paths checked): `paletteOpen` (`state/store.ts:158`), `winW` (`state/store.ts:227`), `apps` and `toasts` (`state/store`), all as `../../state/store`; `labBar` as `../../state/labs` (re-exported at `state/labs.ts:1224`, defined at `state/labSignals.ts:15`; `palette.confirms.ui.test.ts:15` imports it from `../state/labs`); `usageInfo` from `../../state/usage`; `palettePins` from `../palette/pins` (`palette.flows.ui.test.ts:19`). There is no `state/palette` module.
- Produces (test support, not contract; the contract has no `mountPicker` signature): `PickerView`, `MountOpts`, `PickerHandle`, `mountPicker`, and `pickerView(opts?: MountOpts): PickerView` (the exported chooser that later tasks and the roadmap's phase-24 testkit edit call to pick the view; Task 14's tests import it).

```ts
export type PickerView = "palette" | "sheet";
export interface MountOpts {
  view?: PickerView;                       // default: env PICKER_VIEW === "sheet" ? "sheet" : "palette"
  standalone?: boolean;                    // the floating palette window (Palette prop `standalone`)
  labs?: readonly { value: boolean }[];    // signals set true on mount, restored on unmount
}
export interface PickerHandle {
  root: HTMLElement;
  flush(): Promise<void>;
  field(): HTMLInputElement;               // the search field
  type(text: string): Promise<void>;       // into the search field
  typeInto(el: HTMLInputElement, text: string): Promise<void>; // focuses el, sets the value, fires `input`, flushes
  press(key: string, init?: KeyboardEventInit): Promise<void>; // on document.activeElement
  selected(): string;                      // text of the aria-selected row ("" if none)
  arrowTo(title: string): Promise<void>;   // throws if the row is not reached
  step(): HTMLElement | null;              // the confirm/ask step (`.pal-confirm`)
  stepButtons(): HTMLButtonElement[];      // [] when no step is up
  formField(key: string): HTMLInputElement; // `#pf_<key>`; throws (through `must`) when it is absent
  fieldError(): string;                    // text of `.hint[role=alert]`
  footText(): string;                      // `.pal-foot-text` (the refusal note), exact
  escHint(): string;                       // the last span of `.pal-foot`: "esc back" / "esc clear" / "esc close"
  status(): string;                        // `.sr-only[role=status]`: contains more than the refusal, assert with toContain
  unmount(): void;
}
export function mountPicker(opts?: MountOpts): Promise<PickerHandle>;
```

**Hard constraint on `testkit.ts`.** `ui/shell/src/importOrder.ui.test.ts` (anchor `const skip = (f: string)`; it skips only `/\.(test|ui\.test|fixture)\.tsx?$/`, `.d.ts`, `.css`) imports every other `.ts/.tsx` under `src/` as the first module in a fresh graph. `testkit.ts` is not skipped, so it must have NO top-level side effects: no top-level `beforeEach`/`afterEach`/`vi.mock`/`vi.stubGlobal`, only exported functions and private helpers. It also must not import `vitest` (throw `Error` instead of calling `expect`). `vi.mock` is hoisted per file and cannot live here; each test file keeps its own mocks. `tools/lint-style.mjs` skips only `*.test.*` files, so it scans `testkit.ts` as production code: no colour, size or spacing literals in it (it needs none). Do not name anything in this task `*.fixtures.ts`. The last test of `forms.rules.ui.test.ts` proves the cold first import of `testkit.ts` itself (Step 1), because `importOrder.ui.test.ts` times out at the baseline and cannot be relied on to reach it. That test runs under the file's own `vi.mock` calls (`api/client`, `sidebar/commands`, `popWindows`, `commands`), so it shows that the kit's imports resolve and that nothing in the kit runs at load, in a fresh module graph; it is not the unmocked graph of `importOrder.ui.test.ts`, which stays the guard for that.

**Lint rules for all three files.** Biome has no test-file exception and a new file must add nothing to any rule's count. So: no non-null assertion `!` anywhere (the largest rule, `noNonNullAssertion`); wrap each lookup that can be null with `must(x, "what it is")` from `../../testSupport` (`must` throws `expected <what> to be present`); use template strings (`` `#pf_${key}` ``), not `"#pf_" + key` (`useTemplate`); no unused import or variable; write `import type` (or an inline `type` specifier) for type-only imports; no `any`.

**Verified source facts the tests rely on** (all in `ui/shell/src/frame/Palette.tsx` unless noted; each anchor is a string to search for, line numbers move)
- Too-long text, anchor `const TOO_LONG = "That is too long to send from here. Open Mini and paste it there."`. Refused only when `standalone && !paletteFits(payload)` (anchor `const tooLong = (payload`); it calls `setSaid(TOO_LONG)` and `setRefusedLong(true)`. `paletteFits` is exported by `state/desktopBridge.ts`: 7000 bytes of the JSON envelope `{type:"palette.dispatch",payload}` (its comment says "8 KB"; the code says 7000). `barOn` is `!standalone && labBar.value` (anchor `const barOn = `): the floating palette never shows the bar's behaviour.
- Esc order, anchor `escape.current = () => {`: filling, then confirm, then ask, then (`barOn` and text typed) clear text, then `close()`. It never closes while a step is up, and the step rungs are not tied to the bar. Escape from a step puts focus on the field.
- Default focus, anchor `box.hasAttribute("data-destructive") ? ".pal-back" : "button"`: `.pal-back` for a destructive step, else the first `button`.
- `runWith` (anchor `const runWith = (a: ActionInfo`), via `const plan = planRun(a, fs, vals`: errors call `setErrors`; `fromList` focuses the first field; a confirm plan calls `setConfirm(...)`. `runConfirmed` (anchor `const runConfirmed = () => {`) is refused by `tooLong` before `close()`, so the step stays. `planRun` (`frame/paneRun.ts`) returns `errors` only for a required-empty or invalid field: an empty OPTIONAL field is fine, so a local action with no required field runs at once on Return, and a destructive or external action with no required field goes straight to its step.
- Enter on a form field goes through `FieldInput` (`frame/PaneField.tsx`): its `onKeyDown` calls `onEnter()` on Enter, which the palette wires to `run(cur)` (no `fromList`). So `p.press("Enter")` on a focused form field works; do not dispatch `submit`. happy-dom keeps `"2.5"` in an `input[type=number]` (its value sanitizer only rejects what `parseFloat` cannot read), so type `2.5` into the numeric field.
- Clearing: the effect with anchor `setRefusedLong(false); setRowMenu(null); }, [q]);` clears confirm/ask on every change of the text; the effect `[cur?.id]` right above it puts a step away when the current row changes; the form effect with dependencies `[cur?.id, fetched !== null, pastedForm]` resets values/touched/errors. A field edit calls `setConfirm(null)` (first line of the `onChange={(v) => {` of the `<FieldInput key={`${cur.id}:${f.key}`}` inside the form), which removes the Run button, so focus drops to `body` unless the edited field was focused: `typeInto` focuses the field first (as a person does).
- Confirm markup, anchor `class="pal-confirm" role="group"`: `div.pal-confirm[role=group]`, `aria-label="Confirm <title>"`, `data-destructive`, text `<confirmWhy> Run it?`, buttons `Run <title>` (class `danger` when destructive) and `Back` (`.pal-back`). `confirmWhy` (`frame/paneRun.ts`) returns `riskSentence` for a line that was not pasted; `riskSentence` lives in `frame/picker/risk.ts` (`frame/palette/barRows.ts` re-exports it). Its sentences: external "`<title>` sends data out of Mini through `<App>`."; destructive "`<title>` deletes or overwrites something in `<App>` and may not be undone."
- Field errors: `coerceInput` in `state/schema.ts`: "Required", "Enter a number", "Enter a whole number", "At least N", "At most N". The schema keys are JSON-schema `minimum`/`maximum`. Rendered by `PaneField.tsx` as `<input id="pf_<key>" aria-invalid>` plus `<div class="hint" role="alert">`.
- Snippet blank, anchor `const finishSnippet = (snippet: Snippet`: the message is set only when the expanded text is empty. `SnippetFill` (`palette/SnippetFill.tsx`) starts with `{name: ""}` for each placeholder and `onDone(values)` has no guard; `expandSnippet` (`palette/content.ts`) fills a typed `""` as `""`. So `Hi {name}` expands to `"Hi "` (truthy, delivered), but a snippet whose whole text is `{name}` expands to `""`. Seed that one.
- Status text, anchor `<span class="sr-only" role="status"`: that span is `{said} ` + calc + no-match + `N results`/empty text + notice. After a refusal it reads `That is too long … paste it there. N results`, so use `toContain`. The `.pal-foot-text` that holds `{TOO_LONG}` is exactly `TOO_LONG` (the other `.pal-foot-text`, "Results may be incomplete", shows only when `!refusedLong`).
- Footer hint, anchor `barOn && (confirm || q) ? (confirm ? "back" : "clear") : "close"` (last `span` of `.pal-foot`): with `labBar` on and the full (not floating) palette, `esc back` while a step is up, `esc clear` with text, else `esc close`. With the bar off it reads `esc close` even while a step is up. The ask step still reads "clear"/"close" (a quirk): do NOT pin it.
- `InvokeRequest` carries `action` and `input`; assert those two separately.

- [ ] **Step 1: Write the tests**

First run `pnpm lint > "${TMPDIR:-/tmp}/lint.before.txt" 2>&1` (a file outside the repo) and keep it: `pnpm lint` already fails today (baseline), and Step 5 compares it with the run after your change. Then write the two test files (testkit comes in Step 3). Each starts with `// @vitest-environment happy-dom`, imports `afterEach, beforeEach, describe, expect, it, vi` from `vitest` (no globals), uses no JSX, and carries its OWN imports, constants and mocks. Imports (both files): `type InvokeRequest` from `@mini/types`; `apps`, `paletteOpen`, `toasts`, `winW` from `../../state/store`; `labBar` from `../../state/labs`; `usageInfo` from `../../state/usage`; `palettePins` from `../palette/pins`; `must` from `../../testSupport`; `mountPicker`, `type MountOpts`, `type PickerHandle` from `./testkit`. Do not import `Palette`: testkit mounts it. Mocks, in the shape used by `palette.flows.ui.test.ts` and `palette.confirms.ui.test.ts`, with the prefixes adjusted because the new tests sit one folder deeper (`frame/picker/`): `../../api/client` (spread `await orig()` and `m.api`, then set `actions: async () => HOST_ACTIONS`, `coreSettings: async () => ({})`, `iconUrl: () => ""`, `invoke: async (r: InvokeRequest) => { invokes.push(r); return { status: "ok", invocation: "i", output: {} }; }`, `usage: async () => ({ enabled: false, apps: [] })` and `usageRecord: async () => ({})`; `invokes` is `const invokes: InvokeRequest[] = []`; the factory touches `invokes` and `HOST_ACTIONS` only inside those functions, because `vi.mock` is hoisted), `../sidebar/commands` (`{ sidebarCommand: vi.fn() }`), `../../state/popWindows` (spread `await orig()`, `isDesktop: () => true`) and `../commands` (spread `await orig()`, `runCommand: vi.fn(() => true)`). `forms.refused.ui.test.ts` also imports `act` from `preact/test-utils` and `closeFloatingPalette`, `dispatchPalettePayload`, `paletteFits`, `paletteSession` from `../../state/desktopBridge`; it mocks that module the way `palette.longPaste.ui.test.ts` does (anchor `vi.mock("../state/desktopBridge"`: spread `await orig<typeof import("../../state/desktopBridge")>()`, then `dispatchPalettePayload: vi.fn()`, `closeFloatingPalette: vi.fn()`); and it declares its own copy of the refusal text, because `Palette.tsx` does not export it: `const TOO_LONG = "That is too long to send from here. Open Mini and paste it there.";`. A file mocks a module once: that one mock serves every test in it, snippet test included.

`beforeEach` (both files): `vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})))`, `localStorage.clear()`, `invokes.length = 0`, `winW.value = 1400`, `labBar.value = true`, `toasts.value = []`, `palettePins.value = []`, `usageInfo.value = null`, `apps.value = [app(NOTES, "Notes"), app(MAIL, "Mail")] as never`. `forms.refused.ui.test.ts` also sets `paletteSession.value = { shown: true, locked: false, seq: 1 }` there and puts `{ shown: true, locked: false, seq: 0 }` (its default) back in `afterEach`, so it cannot leak. Each file keeps `let handle: PickerHandle | null = null` and one helper, `open`, that unmounts the current handle before it mounts the next (two palettes cannot share the document and the signals):
```ts
async function open(opts?: MountOpts): Promise<PickerHandle> { handle?.unmount(); handle = await mountPicker(opts); return handle; }
```
`afterEach`: `handle?.unmount(); handle = null; vi.unstubAllGlobals(); vi.clearAllMocks();`. The app ids, host actions and the `app` helper, defined in each file (the shape of `NOTES`/`MAIL`, `HOST_ACTIONS` and `app` in `palette.flows.ui.test.ts`; every action has `handler: "worker"`, an `appId` and an `appName`):
```ts
const NOTES = "dev.mini.notes", MAIL = "dev.mini.mail";
const HOST_ACTIONS = [
  { id: "notes.create.v1", title: "Create a note", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes",
    input: { type: "object", required: ["text"], properties: { text: { type: "string", title: "Text" } } } },
  { id: "mail.forward.v1", title: "Forward the digest", sideEffect: "external", handler: "worker", appId: MAIL, appName: "Mail",
    input: { type: "object", required: ["to"], properties: { to: { type: "string", title: "To" } } } },
  { id: "mail.purge.v1", title: "Purge the outbox", sideEffect: "destructive", handler: "worker", appId: MAIL, appName: "Mail",
    input: { type: "object", properties: { note: { type: "string", title: "Note" } } } },
  { id: "print.copies.v1", title: "Print copies", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes",
    input: { type: "object", required: ["copies"], properties: { copies: { type: "integer", title: "Copies", minimum: 1, maximum: 5 } } } },
];
const app = (id: string, name: string) => ({
  id, enabled: true, version: "1", scope: { kind: "personal" },
  manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }],
    actions: HOST_ACTIONS.filter((a) => a.appId === id).map(({ id: aid, title, sideEffect, handler, input }) => ({ id: aid, title, sideEffect, handler, input })) },
});
```
`copies` must stay required: with an optional field, Return on the list row runs at once with `{}` and the palette closes.

In every sketch that picks a row, write `await p.type(title); await p.arrowTo(title); await p.press("Enter")` (the first ranked row is not guaranteed to be the action; `isDesktop: () => true` adds system and tiling rows). Every run goes through the async `runAction`: put `await p.flush();` before each assertion on `invokes`. `type` and `typeInto` already flush inside the kit; `press` and `arrowTo` only run inside `act`, so after a `press` or a `click()` that starts a run or opens or closes a step, call `await p.flush();` before the next assertion on the page too (the extra rounds do no harm).

`forms.rules.ui.test.ts`:
```ts
describe("the confirm step and its form (palette view; ported tests run once per view)", () => {
  it("editing a field puts the confirm away, and the second Run runs the new input", async () => {
    const p = await open();
    const t = "Forward the digest";
    await p.type(t); await p.arrowTo(t); await p.press("Enter");
    expect(p.fieldError()).toBe("Required");                       // Return from the list shows the form
    await p.typeInto(p.formField("to"), "ann@x.io"); await p.press("Enter");
    expect(must(p.step(), "the confirm step").textContent).toContain("Forward the digest sends data out of Mini through Mail. Run it?");
    expect(document.activeElement).toBe(p.stepButtons()[0]);       // external: first button
    expect(p.stepButtons()[0].textContent).toBe("Run Forward the digest");
    await p.typeInto(p.formField("to"), "bo@x.io");                // focuses the field, then edits: the confirm goes
    expect(p.step()).toBeNull();
    await p.press("Enter"); await p.press("Enter");                // field Enter -> confirm again; Run button Enter -> runs
    await p.flush();
    expect(invokes.map((r) => r.action)).toEqual(["mail.forward.v1"]);
    expect(invokes[0].input).toEqual({ to: "bo@x.io" });
  });
  it("a destructive step starts on Back and marks itself", async () => { /* const p = await open(); t = "Purge the outbox";
      p.type(t); p.arrowTo(t); p.press("Enter"); then assert at once (its only field is optional, so Return goes straight to the step; there is no form to fill):
      the step has attribute data-destructive, stepButtons()[0] has class "danger", document.activeElement is stepButtons()[1] (`.pal-back`),
      the step text contains "Purge the outbox deletes or overwrites something in Mail and may not be undone. Run it?"
      (the full sentence: new; the focus and "may not be undone" are already in palette.flows:228-245). */ });
  it("Esc: removes the step, then clears the text, then closes", async () => { /* labBar is on (beforeEach); const p = await open();
      route: t = "Forward the digest"; p.type(t); p.arrowTo(t); p.press("Enter") (Required, focus on the `to` field);
      p.typeInto(p.formField("to"), "ann@x.io"); p.press("Enter") -> the step is up. Then:
      escHint() contains "back";
      press("Escape") 1 -> step() null; the search field keeps its text (p.field().value === t); the form stays on screen (p.formField("to") does not throw);
        paletteOpen true; document.activeElement is p.field(); escHint() contains "clear" (that word alone is already in palette.flows:158);
      press("Escape") 2 -> p.field().value is "", escHint() contains "close"; press("Escape") 3 -> paletteOpen false. */ });
});

describe("the picker test kit", () => {   // LAST in the file: the reset below must not precede any other test
  it("loads as the first import of a fresh module graph", async () => {
    vi.resetModules();
    await expect(import("./testkit")).resolves.toBeDefined();
  }, 30_000);
});
```

`forms.refused.ui.test.ts` (also imports `act` from `preact/test-utils`):
```ts
describe("refused cases leave the form up and run nothing", () => {
  it("a required field left empty says Required, focuses the field and runs nothing", async () => {
    // const p = await open(); Return on "Create a note" (arrowTo first): fieldError() "Required"; formField("text") aria-invalid "true";
    // document.activeElement is that field; invokes empty; paletteOpen true.
    // Typing "Buy milk" (typeInto) clears the error (fieldError() ""); Enter; await p.flush(): invokes actions ["notes.create.v1"],
    // invokes[0].input toEqual {text:"Buy milk"}, and paletteOpen is false.
  });
  it.each([["0", "At least 1"], ["9", "At most 5"], ["2.5", "Enter a whole number"]])(
    "copies %s says %s", async (v, msg) => { /* const p = await open(); Return on "Print copies" (arrowTo first): "Required", then typeInto v, Enter:
      fieldError() === msg, invokes empty; then typeInto "3", Enter, await p.flush(): runs input {copies:3}. */ });
  it("the floating palette refuses a long text and keeps what was typed", async () => {
    // const p = await open({ standalone: true }) (paletteSession is already set by beforeEach);
    // long = "x".repeat(7000) is refused (the envelope pushes it over 7000). First assert in the test that
    // paletteFits({kind:"action",actionId:"notes.create.v1",title:"Create a note",input:{text:long}}) is false,
    // and that the same with "x".repeat(100) is true (import paletteFits from the REAL desktopBridge: the mock spreads it).
    // Return on "Create a note", typeInto the text field, Enter.
    // Expect p.footText() toBe TOO_LONG and p.status() toContain TOO_LONG; dispatchPalettePayload and closeFloatingPalette not called;
    // the form's text field keeps the long text (p.formField("text").value toBe long) and the search field still reads "Create a note" (p.field().value).
    // Contrast, in the same test: const q = await open() (it unmounts the floating palette first; `standalone` omitted), the same route with the
    // same text; await q.flush(): invokes length is 1.
  });
  it("a risky long payload: the step appears, Run is refused with TOO_LONG and the step stays", async () => {
    // const p = await open({ standalone: true }); "Forward the digest" (arrowTo first), Return (Required), long `to` typed with typeInto, Enter -> step;
    // press Run (focus is on it: p.press("Enter")) -> p.status() toContain TOO_LONG, step() not null, dispatchPalettePayload not called;
    // then Back: act(() => p.stepButtons()[1].click()) and await p.flush(): step() is null.
  });
  it("a snippet submitted blank closes the form, uses nothing and says so", async () => {
    // Before opening, in this test only: localStorage.setItem("mini.palette.snippets.v1", JSON.stringify([{ id: "s1", title: "Blank", text: "{name}" }]))
    // (the shape of palette.snippets.ui.test.ts `save`; a whole-text placeholder, so a blank submit expands to "");
    // const writeText = vi.fn(); vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText, readText: vi.fn(async () => "never read") } })
    // (the file's afterEach unstubs it). const p = await open(); await p.type("Blank");
    // act(() => must([...p.root.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.includes("Blank")), "the Blank row").click()); await p.flush();
    // const form = must(p.root.querySelector<HTMLFormElement>('form[aria-label="Fill in Blank"]'), "the fill form");
    // act(() => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }) with the name left empty; await p.flush().
    // Expect: the form is gone (p.root.querySelector('form[aria-label="Fill in Blank"]') is null); writeText not called; p.status() toContain
    // "That snippet came out empty. Nothing was used."; paletteOpen true.
  });
});
```
Write out the tests in full from the sketches; each sketch comment is the exact assertion list. Do not add assertions about the ask step's footer word.

- [ ] **Step 2: Run them before the testkit exists**

Before `testkit.ts` exists, run:
```
pnpm --filter @mini/shell test src/frame/picker/forms.rules.ui.test.ts src/frame/picker/forms.refused.ui.test.ts
```
Expected: both files fail with `Failed to resolve import "./testkit"`. (There is no source change to fail against afterwards: these tests pin existing behaviour, so "red" here is the missing testkit. Step 4 adds a mutation check, the only real proof that the tests can fail.)

- [ ] **Step 3: Implement**

Create `ui/shell/src/frame/picker/testkit.ts` with exactly this content. There is no moved production code, so no importer list is needed.

```ts
// ui/shell/src/frame/picker/testkit.ts  (no top-level side effects: see importOrder.ui.test.ts)
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { paletteOpen } from "../../state/store";
import { Palette } from "../Palette";
import { must } from "../../testSupport";

export type PickerView = "palette" | "sheet";
export interface MountOpts {
  view?: PickerView;
  standalone?: boolean;
  labs?: readonly { value: boolean }[];
}
export interface PickerHandle {
  root: HTMLElement;
  flush(): Promise<void>;
  field(): HTMLInputElement;
  type(text: string): Promise<void>;
  typeInto(el: HTMLInputElement, text: string): Promise<void>;
  press(key: string, init?: KeyboardEventInit): Promise<void>;
  selected(): string;
  arrowTo(title: string): Promise<void>;
  step(): HTMLElement | null;
  stepButtons(): HTMLButtonElement[];
  formField(key: string): HTMLInputElement;
  fieldError(): string;
  footText(): string;
  escHint(): string;
  status(): string;
  unmount(): void;
}

export function pickerView(opts?: MountOpts): PickerView {
  return opts?.view ?? (process.env.PICKER_VIEW === "sheet" ? "sheet" : "palette");
}
/** 4 rounds of act + setTimeout(0). */
async function flush(): Promise<void> {
  for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}
/** A bubbling, cancelable keydown on document.activeElement; Enter/Space on a button not defaultPrevented also click it. */
async function press(key: string, init: KeyboardEventInit = {}): Promise<void> {
  const t = (document.activeElement ?? document.body) as HTMLElement;
  await act(async () => {
    const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    t.dispatchEvent(ev);
    if ((key === "Enter" || key === " ") && !ev.defaultPrevented && t instanceof HTMLButtonElement) t.click();
  });
}
export async function mountPicker(opts: MountOpts = {}): Promise<PickerHandle> {
  if (pickerView(opts) === "sheet") throw new Error("mountPicker: the sheet view is not available yet");
  const labs = opts.labs ?? [];
  const saved = labs.map((s) => s.value);
  labs.forEach((s) => { s.value = true; });
  const root = document.createElement("div");
  document.body.appendChild(root);
  paletteOpen.value = true;
  act(() => render(h(Palette, opts.standalone ? { standalone: true } : {}), root));
  // every selector lives in this one object, so a later view repoints one place
  const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'), "the search field");
  const selected = () => root.querySelector<HTMLElement>('[role="option"][aria-selected="true"] .tl .a')?.textContent ?? "";
  const step = () => root.querySelector<HTMLElement>(".pal-confirm");
  const typeInto = async (el: HTMLInputElement, text: string) => {
    el.focus();
    act(() => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); });
    await flush();
  };
  const handle: PickerHandle = {
    root, flush, field, selected, step, press, typeInto,
    type: (text) => typeInto(field(), text),
    arrowTo: async (title) => {
      for (let i = 0; i < 40 && selected() !== title; i++) await press("ArrowDown");
      if (selected() !== title) throw new Error(`arrowTo: "${title}" was not reached (selected: "${selected()}")`);
    },
    stepButtons: () => [...(step()?.querySelectorAll<HTMLButtonElement>("button") ?? [])],
    formField: (key) => must(root.querySelector<HTMLInputElement>(`#pf_${key}`), `the form field ${key}`),
    fieldError: () => root.querySelector(".hint[role=alert]")?.textContent ?? "",
    footText: () => root.querySelector(".pal-foot-text")?.textContent ?? "",
    escHint: () => root.querySelector(".pal-foot > span:last-child")?.textContent?.trim() ?? "",
    status: () => root.querySelector(".sr-only[role=status]")?.textContent ?? "",
    unmount: () => {
      act(() => render(null, root));
      root.remove();
      paletteOpen.value = false;
      labs.forEach((s, i) => { s.value = saved[i] ?? false; });
    },
  };
  await flush();
  return handle;
}
```

- [ ] **Step 4: Run the tests and see them pass**
```
pnpm --filter @mini/shell test src/frame/picker/forms.rules.ui.test.ts src/frame/picker/forms.refused.ui.test.ts
```
Expected: `Test Files  2 passed` and `Tests  11 passed` (read the counts: the script runs with `--passWithNoTests`, so a mistyped path would also "pass"). The last test of `forms.rules.ui.test.ts` is the cold-import proof for `testkit.ts`: it loads the kit as the first module of a fresh graph, under that file's mocks. An error that names `testkit.ts` (for example "Cannot access … before initialization") is an import cycle in the kit: fix `testkit.ts`. `src/importOrder.ui.test.ts` already hit its 120000 ms limit in the full shell run before this task (baseline), so you do not run it here; the integrator may run it once and reads a timeout there as the baseline. If one assertion in the new tests fails, correct the test per the rule above (re-read the cited anchor).

Then run `ls ui/shell/src/frame/picker/` and confirm that `testkit.ts`, `forms.rules.ui.test.ts` and `forms.refused.ui.test.ts` are present, beside the files earlier tasks put there. This task adds those three and nothing else. Agents run no git commands, so the integrator checks that the finished change is exactly those three new files.

Mutation check (proves the tests can fail). It edits `Palette.tsx` for a moment, so first copy it outside the repo: `cp ui/shell/src/frame/Palette.tsx "${TMPDIR:-/tmp}/Palette.tsx.orig"`. If a command fails or you stop at any point in this check, restore it before anything else: `cp "${TMPDIR:-/tmp}/Palette.tsx.orig" ui/shell/src/frame/Palette.tsx`. Before each temporary edit read the target lines, and after it read them again to confirm the change landed, before you run the tests. (a) Change `".pal-back"` to `"button"` in the line containing `box.hasAttribute("data-destructive") ? ".pal-back" : "button"` and expect the destructive test to fail. Restore the original with the `cp` above and re-run the two test files until green. (b) Delete the `setConfirm(null);` line that is the first line of the `onChange={(v) => {` of the `<FieldInput key={`${cur.id}:${f.key}`}` in the form (other `setConfirm(null)` calls stay) and expect the edit test to fail. Restore the original with the `cp` above and re-run the two test files until green. Finish with `cmp ui/shell/src/frame/Palette.tsx "${TMPDIR:-/tmp}/Palette.tsx.orig"`: it must print nothing. If you cannot make it print nothing, stop and tell the integrator.

- [ ] **Step 5: Verify the phase**
```
node tools/typecheck.mjs --filter @mini/shell
pnpm lint
pnpm lint:style
pnpm --filter @mini/shell test
```
Expected, "no worse than the start" (`facts/baseline.md`: `pnpm lint` and the full shell suite already fail on the untouched tree):
- type-check passes (the first run after an edit is a real `tsc`, about a minute; a "cached" line means it did not re-check);
- `pnpm lint` still exits 1 for the baseline reasons, but the `biome N diagnostics` total is unchanged, and every `baseline B, now N` line that appears has the same `now` as in `${TMPDIR:-/tmp}/lint.before.txt` (`pnpm lint` prints such a line only for a rule whose count differs from `tools/lint-baseline.json`). A rule that is new to the list, or whose `now` rose (in particular `noNonNullAssertion`, `useTemplate`, `noUnusedImports`, `noUnusedVariables`, `useImportType`), comes from these three files, so fix them. Ignore the clippy line;
- `pnpm lint:style` prints `lint-style: ok`;
- the full shell suite shows the same single failure as the baseline (`src/importOrder.ui.test.ts`, "Test timed out in 120000ms") and the same 3 unhandled `document is not defined` errors from `paneSettle.ts`; no other failing test, and `Test Files  1 failed` at most. The pass/fail gate for this task is the two new files passing as in Step 4.

- [ ] **Step 6: Hand over to the integrator**
Files changed: `ui/shell/src/frame/picker/testkit.ts`, `ui/shell/src/frame/picker/forms.rules.ui.test.ts`, `ui/shell/src/frame/picker/forms.refused.ui.test.ts` (all new). Suggested commit message: `Tests: pin the picker's confirm and form rules (wording, default focus, refused cases) before the flow moves`.

**Done when:** the two new test files pass against the old palette; the cold-import test of `testkit.ts` passes; the lint counts and the shell suite are no worse than at the start; `Palette.tsx` is byte for byte as it was; the finished change is the three new files.

### Task 10: Record the resting list from today's code

**Depends on:** task 9 (`picker/testkit.ts`: `mountPicker`).

**Goal.** Before `restGroups` replaces the memos, record what the old palette shows at empty text. Record it with every lab switch off, then with each of the eight switches on in turn: `bar`, `barAnswers`, `recall`, `reel`, `kin`, `copycall`, `sayit`, `intenttile`. The recording is the diff the owner sees before the cut-over drops the standard and extra rows (contract 4.3, owner decision O10: the old palette keeps these rows until the cut-over, when they go away). Task 46 (`restGroups`, `rankPool.rest.test.ts`) is checked against it.

**What the code does.** Every `Palette.tsx` line number below is today's, from before tasks 1-9. Tasks 1, 3, 7 and 8 remove, move and rename code in that file, so find each place by its anchor text or its name, not its line: a line number is only a rough guide. What task 3 moved is in `picker/items.ts` (`optionId`, `buildItems`, `settingsSectionItems`); `Palette.tsx` re-exports `optionId`, so the `pal-` rule is the same wherever it lives.
- `ui/shell/src/frame/Palette.tsx:795`, anchor `const standard = standardScope ? [] : kinOneRowsCapped(rankItems(`: the standard rows come from `rankItems(pool, q, scope, 6, usage)`, capped at 6 per kind.
- `Palette.tsx:796`, anchor `const rankedExtra = rankItems(extra, q, "all", query || scope !== "all" ? extra.length : 3);`: the extra pool, capped at 3 per kind at rest.
- Caps are per kind (contract 4.3), so one `view` group can hold 6 standard and 3 extra rows. The recording keeps every row id.
- Extra rows that can exist at rest in happy-dom, where `isDesktop()` is false (`state/popWindows.ts:32`): clipboard rows `clip:<id>` (only when `shownClipboard` is non-empty, anchor `export const shownClipboard` in `state/desktopBridge.ts`, line 58: it needs `clipboardKeep.value?.keep` true, and `clipboardKeep` is null until the mount effect `void loadClipKeep(standalone)` in `Palette.tsx` (line 452) has read the mocked `coreSettings`) and snippet rows `snippet:<id>` (the three `BUILTIN_SNIPPETS` at `frame/palette/content.ts:7-11`, plus user snippets in localStorage `mini.palette.snippets.v1`).
- `tile:` and `system:` rows (`frame/palette/system.ts:53,65`) need `isDesktop() || standalone` (`Palette.tsx:669-670`, anchors `const tilingItems = useMemo(` and `const systemItems = useMemo(`). `sysapp:` rows are built in `Palette.tsx` (line 763, anchor `for (const sys of osApps)`) from `systemApps.value` (anchor `export const systemApps` in `state/desktopBridge.ts`, line 59, default `[]`) with no `isDesktop()` gate; nothing fills `systemApps` in happy-dom, and the world below sets it to `[]`. None of the three can appear in this recording (non-standalone, `systemApps` empty). The world does not reset `window.__MINI__` (it decides `isDesktop()`): a test file that left it set to desktop would add `tile:` and `system:` rows under `--no-isolate`.
- Recall rows are empty at rest: `recallThingItems`, `recallPaletteItems` and `recallClueItems` return `[]` when `!query.trim()` (`frame/recallCommands.ts:112,166,215`). `intentTilePaletteItems("")` returns `[]` (`frame/intentTileCommands.ts:21`). `copycall` adds rows only when `parseCallLine(q)` gives a result (`Palette.tsx:548-549`, anchor `const pasteOn = labCopyCall.value`). `sayit` is only a mic button (`Palette.tsx:1894`, anchor `labSayIt.value && voiceAvailable()`). `reel` adds a head chip and stops, and `source` stays `"everywhere"` until someone rolls it (`Palette.tsx:496-499`, anchor `const reelOn = labReel.value`).
- A second route can add rows at rest: `buildItems` pushes every available `paletteCommands()` entry as a `command:<name>` row of kind `view` (`frame/commands.ts`, function `paletteCommands`). Labs add entries there: `intenttile` adds "Arrange for what you're doing…" (`intentTilePaletteCommands()`, `frame/intentTileCommands.ts`, `available: () => labIntentTile.value`), `sayit` adds `SAYIT_PALETTE_COMMANDS`, and `kin` adds more. These rows enter the pool of kind `view`, where the cap of 6 keeps the first 6 in pool order. With `recall`, `reel`, `copycall`, `sayit` and `intenttile` on, the resting list is expected to equal `off` (test 4 checks it; see its fallback).
- `off` also means `cairn` off: `labCairn` (`Palette.tsx:24,249`, anchor `settingsSectionItems({ cairn: labCairn.value })`, now in `picker/items.ts`) changes `settingsSectionItems`, it is not one of the eight, and `resetLabsForTest()` (`state/labs.ts:1317`) sets every core lab signal in `CORE_SIGNALS` (`labs.ts:1226`, `cairn` included) to false.

**Files:**
- Create: `ui/shell/src/frame/picker/rest.fixtures.ts`
- Create: `ui/shell/src/frame/picker/rankPool.rest.golden.test.ts`
- Create: `ui/shell/src/frame/picker/__golden__/rest.json` (generated in Step 3, never hand-written)
- Modify: none. `ui/shell/src/frame/picker/` is created by Task 2 and the tasks after it, so it must exist when this task starts.
- Test: `rankPool.rest.golden.test.ts`

**Interfaces:**
- Consumes (from Task 9, `ui/shell/src/frame/picker/testkit.ts`, see Task 9): `mountPicker(opts?: MountOpts): Promise<PickerHandle>` with `MountOpts { view?: PickerView; standalone?: boolean; labs?: readonly { value: boolean }[] }` and `PickerHandle { root: HTMLElement; flush(): Promise<void>; unmount(): void; ... }`. `mountPicker` renders `Palette`, sets `paletteOpen.value = true`, and ends with `await flush()` (four `act`/`setTimeout(0)` rounds) before it returns the handle (Task 9, `mountPicker`). It does not mock `api/client` and does not set the lab signals unless `opts.labs` is passed; this task does not pass `labs`, `setupRestCase` sets them. `unmount()` also sets `paletteOpen.value = false`. `PICKER_VIEW` decides `view` when omitted, and `view: "sheet"` throws until phase 24, so every call here passes `view: "palette"`. The only place that touches this shape is `mountRest` in `rest.fixtures.ts`.
- Consumes (state, set in the fixtures): `contexts` (`state/store.ts:98`), `savedLayouts` (`state/savedLayouts.ts:492`), `now` and `sidebarLayout` (`state/sidebar.ts:350`, `:36`), `labBar`, `labBarAnswers`, `labRecall`, `labReel`, `labKin`, `labCopyCall`, `labSayIt`, `labIntentTile` (`state/labSignals.ts`, lines 15, 116, 17, 44, 10, 22, 92, 62; all re-exported from `state/labs`), `resetLabsForTest()` (`state/labs.ts:1317`), `receiveClipboardHistory` (`state/desktopBridge.ts:147`), `systemApps` (`state/desktopBridge.ts:59`), `pluginCommands` (`state/contributions.ts:78`) and `paletteOpen` (`state/store.ts:158`).
- Produces (`rest.fixtures.ts`). **No top-level side effects** (see "Hard constraint" below):
  - `export type RestCaseId = "off" | "bar" | "barAnswers" | "recall" | "reel" | "kin" | "copycall" | "sayit" | "intenttile"`
  - `export const REST_CASES: readonly RestCaseId[]` (in that order)
  - `export interface RestRecording { labs: string[]; groups: [string | null, string, string[]][]; flat: string[]; extra: string[] }`. `labs` is the `LabId`s (`state/labs.ts:11`, all lower case) switched on for the case, read from `REST_LABS[id]`. The case id `barAnswers` is the contract's `PluginId`; its signal is `labBarAnswers` and its `LabId` is `baranswers` (`state/labs.ts:144`).
  - Inside `rest.fixtures.ts`, not exported: `const REST_LABS: Record<RestCaseId, string[]> = { off: [], bar: ["bar"], barAnswers: ["bar", "baranswers"], recall: ["recall"], reel: ["reel"], kin: ["kin"], copycall: ["copycall"], sayit: ["sayit"], intenttile: ["intenttile"] }`.
  - `export const REST_ACTIONS: unknown[]`: the four `HOST_ACTIONS` of `frame/palette.answers.ui.test.ts:20-25` (browser fixture read, notes list, notes archive, files count), copied.
  - `export const REST_APPS`: the apps Notes, Files and Browser (`dev.mini.notes`, `dev.mini.files`, `dev.mini.browser`, `palette.answers.ui.test.ts:19`) built by the `app(id, name)` helper of that test (`:47`, cast `as never` where it is assigned to `apps.value`). Copy the helper under the name `restApp`; do not import from the test. (The `kin` case has its own helper, `kinApp`, below.)
  - `export function setupRestCase(id: RestCaseId): Promise<() => void>` (sets labs and world, returns its teardown)
  - `export function mountRest(): Promise<PickerHandle>` (calls `mountPicker({ view: "palette" })`; no extra flush is needed, `mountPicker` flushes)
  - `export function readRestDom(root: HTMLElement): RestRecording` (with `labs` left `[]`; `recordCase` fills it)
  - `export function recordCase(id: RestCaseId): Promise<RestRecording>`: `const teardown = await setupRestCase(id); let handle: PickerHandle | null = null; try { handle = await mountRest(); return { ...readRestDom(handle.root), labs: REST_LABS[id] } } finally { handle?.unmount(); teardown(); }`. The `finally` must cope with a throw in `mountRest` (no handle yet), and the teardown must run even then: `mountPicker` has already appended its root to `document.body` and set `paletteOpen.value = true` by the time it can throw, so the teardown's removal of every body child that was not there before the setup, and its `paletteOpen.value = false`, are what clean up after it. If `setupRestCase` throws part-way, its own `catch` must run the teardown steps before it rethrows: write the teardown as a function defined first and call it on that path too, so no signal it already set stays set for the next case.
  - `export function recordAll(): Promise<{ cases: Record<RestCaseId, RestRecording> }>`: `recordCase` for each id of `REST_CASES`, one after the other.
- Produces (`rest.json`): `{ cases: { [caseId]: RestRecording } }`, the output of `recordAll()`. This is for contract 4.1/4.3 and Task 46.

**Hard constraint on `rest.fixtures.ts`.** `ui/shell/src/importOrder.ui.test.ts:18` (anchor `const skip = (f: string)`) skips `/\.(test|ui\.test|fixture)\.tsx?$/`. That is the singular `fixture`, so `rest.fixtures.ts` is not skipped and is imported cold as the first module of a fresh graph (Task 9 says the same for `testkit.ts`). It must have no top-level side effects: no `vi.mock`, no `vi.hoisted`, no `vi.stubGlobal`, no `beforeEach`/`afterEach`, no state read or write at import, and it must not import `vitest`. The mocks and `h2` live in the test file. `rankPool.rest.golden.test.ts` is skipped (`.test.ts`).

**Recording rules (fixed wording).**
- Heads: each `[role="group"]` gives `[data-group or null, aria-label, option ids]`. The DOM carries no kind, so a kind-only group has `null` as its key (`Palette.tsx:1960-1965`, anchor `data-group={g.key}`).
- Row ids are DOM ids from `optionId` (anchor `export const optionId`, at `Palette.tsx:141` today and in `picker/items.ts` once task 3 has moved it; `Palette.tsx` re-exports it): `pal-` plus the id with `/[^\w:.-]/g` replaced by `_`. This is lossy. The file says so in the test header comment.
- `flat` is every `[role="option"]` id in DOM order.
- `extra` is the `flat` entries that match `/^pal-(clip|snippet|tile|sysapp|system):/`. This is the part the cut-over drops.
- Every case must call `mountRest()` with an explicit `view: "palette"`, so `PICKER_VIEW` cannot change the recording.

**Not recorded (say so in the test header).** The locked state, standalone mode, the selection group, the undo group, the workspace scope (its grouping of other apps' hits through `groupByApp` is recorded by task 5, case `workspace|open|plan`; this task records only the sheet's own rows), paneSkills, and the desktop rows (`tile`, `sysapp`, `system`). Task 46 has no golden for those.

**World per case (the fixtures own it).** The integrator's gate runs the shell tests with `--no-isolate`, as Step 4's last command does, so state from earlier files can leak in. `setupRestCase` therefore sets every item below, for every case, to the fixed value given. Items 1-14 are the base world (`off`). The teardown is listed once, after the cases.
1. `resetLabsForTest()`; then only the case's own switches on.
2. `localStorage.clear()` and `sessionStorage.clear()` (this drops pins, user snippets and `mini.palette.*`).
3. `apps.value = REST_APPS as never`; `contexts.value = null` (so `activeWorkspaceId` is `""` and there are no workspace rows); `savedLayouts.value = []` (it is read from storage once, at import, so clearing storage does not empty it; `paletteCommands()` lists one row per saved layout). Other test files assign `contexts` and `savedLayouts`, so under `--no-isolate` a leftover value would change the recording. Also `systemApps.value = []` and `pluginCommands.value = new Map()` (the first feeds the `sysapp:` rows, the second is a dep of the `buildItems` memo; another file may have filled either).
4. `layout.value = emptyLayout()`, `focusedId.value = null`, `winW.value = 1400`, `winH.value = 900` (phone mode off; `buildItems` reads `launcherApps`, `getPages()` and `phoneMode`).
5. `palettePins.value = []`, `barAnswers.value = []`.
6. `paletteSeed.value = ""` (`Palette.tsx:363`, anchor `useState(standalone ? "" : paletteSeed.value)`; a non-standalone palette reads the seed, so the field starts empty only if the seed is `""`).
7. `lassoSelection.value = null`, `usageInfo.value = null`, `toasts.value = []`.
8. `paletteSession.value = { shown: true, locked: false, seq: 1 }` (as `palette.clipboard.ui.test.ts`).
9. `__resetClipKeepForTests()` (`state/clipKeepStore.ts:62`, only nulls `clipboardKeep`), then `clipboardHistory.value = []`, then `receiveClipboardHistory([...])` with exactly two entries `{ id: "c1", text: "dark-mode tokens v2", copiedAt: Date.now() - 4 * 60_000 }` and `{ id: "c2", text: "https://harbour.dev/release", copiedAt: Date.now() - 11 * 60_000 }` (the shape of the entries `c1` and `c3` of the `const PUSH` array in `palette.clipboard.ui.test.ts`; a text that looks like a code or secret would be dropped). With `clipboardKeep` null, `receiveClipboardHistory` keeps them, and the mount effect then reads the mocked `coreSettings` (`{}` means keep on), so `shownClipboard` fills during `mountPicker`'s flush. Setting `clipboardHistory.value` directly would need `preview` and `byteLen` too (`desktopBridge.ts:8-14`); do not.
10. Nothing to set: the test file's `coreSettings` mock returns `{}` (clipboard keep on) for every case.
11. No user snippets (the three built-ins stay).
12. `sidebarEntries.value = []`, `folded.value = new Set()` (the `kin` case overrides, item below).
13. `releaseFoundFocus()` and `__resetRoomsForTests("")`.
14. `paletteOpen.value = false`. The first line of `setupRestCase` is `const before = new Set(document.body.children)`; the teardown removes every child of `document.body` that is not in `before`. This covers the palette root that `mountPicker` appends, even when it throws before it returns a handle, and the `kin` case's sidebar row.

Cases:
- `off`: the base world; no switch on.
- `bar`: base world, `labBar.value = true`, with a pane: `layout.value = { ...emptyLayout(), mode: 2, items: [notes, files] }` and `focusedId.value = "n1"` (`notes: ViewItem = { id: "n1", appId: NOTES, viewId: "main", slot: "pane" }`, `files` likewise with `"f1"` and `FILES`), `winW`/`winH` as above, as `frame/palette.answers.ui.test.ts:84-103` does. One pin, `app:dev.mini.notes` (ids come from `export function buildItems(`, in `Palette.tsx` today (about lines 216-245) and in `picker/items.ts` once task 3 has moved it: `app:<id>`, `action:<id>`, `view:<app>/<view>`), is set in localStorage `mini.palette.pins` (`frame/palette/pins.ts:7`, a JSON array of ids; ids must start with `action:`, `app:`, `view:`, `command:` or `page:`). The pin must be a real row of the pool, because `pinnedLead` only keeps pins found there (`Palette.tsx:723-727`, anchor `pinned = pinnedLead(`); `app:dev.mini.notes` is one, from `REST_APPS`. Setting only the signal is not enough, because `reloadPalettePins()` re-reads storage on mount.
- `barAnswers`: as `bar`, plus `labBarAnswers.value = true` and one `BarAnswer` (`frame/palette/barAnswers.ts:28-41`, all nine fields are required) seeded straight into `barAnswers` (`barAnswers.ts:178`): `{ id: "r1", appId: NOTES, appName: "Notes", workspace: "", action: { id: "notes.list.v1", appId: NOTES, title: "List notes", sideEffect: "none", input: { type: "object", properties: {} } }, text: "2 notes", lines: [], at: Date.now(), again: null }`, where `NOTES` is `"dev.mini.notes"` and the pane of `n1` is Notes. The four conditions that `answersFor` and `canUseAnswer` check hold: `appId` matches the pane, `workspace` equals `activeWorkspaceId` (`""` with null contexts, `state/store.ts:369`), `action.appId` equals `appId`, and the app is not in `BROWSER_APPS`. Without all four, `answersFor` hides it. Do not use `recordBarAnswer`: its ids are time-derived and would break determinism.
- `recall`, `reel`, `copycall`, `sayit`, `intenttile`: the base world, plus the one switch on (`labRecall`, `labReel`, `labCopyCall`, `labSayIt`, `labIntentTile`).
- `kin`: `labKin.value = true`, and the whole world of `frame/sidebar/rooms.kinFoundFocusPalette.ui.test.ts`, copied (its lines 35-100; its constants `A`, `B`, `N`, `E`, `T`, `v`, `app` (copy it as `kinApp`, because `restApp` is the other helper), `allApps` (copy it as `kinApps`), `FILE_OPEN`, `NOTE_OPEN`, the `SbEntry` rows `QUEUES`...`STAND_IN`, `focusRow` without its `rowEls` push (item 14 removes the row), and the `beforeEach` body), minus the `paletteOpen`, `vi.mock` and `vi.mocked(...)` lines. Concretely, first read `const nowBefore = now.value` and `const layoutBefore = sidebarLayout.value`, before anything is changed for `kin`. Then, before mount: `winW.value = 1400`; `apps.value = kinApps() as never` (Agent, Browser, Notes, Editor; this replaces `REST_APPS` for this case, while `h2.actions` stays `REST_ACTIONS` as in every case: the kin test's own `actions: async () => []` is not copied); `sidebarEntries.value = [QUEUES, LUNCH, PAGE, FILE, NOTE, MENU, TAB, SECRET, STAND_IN]`; `folded.value = new Set()`; `now.value = T`; `layout.value = { mode: 2, items: [v("a", A), v("n", N)] }`; `focusedId.value = "a"`; `setSidebarLayout("thread", "window")`; `__resetRoomsForTests("")`; `releaseFoundFocus()`; then `focusRow(FILE)`, which makes a `div.sb-item` with `dataset.entry = keyOf(e)` and a focused `button.sb-r`, appended to `document.body`. `holdFoundFocus(focusOrigin())` then runs in a `useState` initialiser of `Palette.tsx` (anchor `holdFoundFocus(focusOrigin()); checkKinFileTargets(); checkKinClosedTargets();`, today's line 368) and reads that focused button (`focusReturn.ts:6`), and the "From the sidebar" row comes from `kinFocusName()`, which uses `heldFoundRow(roomEntries.value)` (`frame/roomsCommands.ts:562-564`); the row is looked up in `all` as `command:<name>`. Expected group: `data-group="${KIN_FOCUS_GROUP_KEY}"`, label "From the sidebar", first row "Open queue.ts in the Editor". The teardown adds, for `kin`: `now.value = nowBefore` and `sidebarLayout.value = layoutBefore`. (The row `focusRow` appends goes with the other body children, item 14: a focused `button.sb-r` left behind would be read by `focusOrigin()` in the next mount.) The test file needs `vi.mock("../sidebar/commands", ...)` (below). Copy the helpers; do not import from that test.
- **The teardown** (returned by `setupRestCase`, run for every case, in this order): `resetLabsForTest()`; `localStorage.clear()` and `sessionStorage.clear()`; `apps.value = []`; `contexts.value = null`; `savedLayouts.value = []`; `layout.value = emptyLayout()`; `focusedId.value = null`; `palettePins.value = []`; `barAnswers.value = []`; `__resetClipKeepForTests()` and `clipboardHistory.value = []`; `sidebarEntries.value = []` and `folded.value = new Set()`; `releaseFoundFocus()` and `__resetRoomsForTests("")`; `systemApps.value = []` and `pluginCommands.value = new Map()`; `paletteOpen.value = false`; every child of `document.body` that is not in `before` (item 14) removed. `winW`, `winH`, `paletteSeed`, `lassoSelection`, `usageInfo`, `toasts` and `paletteSession` are set by every setup, so the teardown leaves them. The `kin` additions above come after this list.

- [ ] **Step 1: Write the failing test.**
  Before you create any file, run `pnpm --filter @mini/shell test` once from the repo root (about 140 s) and write down the `Test Files` and `Tests` lines it ends with: Step 5 compares against them. Expect it to exit 1 with exactly one failing file, `src/importOrder.ui.test.ts` (see the plan header's "Starting point"). Then, still before you create any file, run `node tools/lint-ratchet.mjs --biome-only > "${TMPDIR:-/tmp}/biome.before.txt" 2>&1` (a file outside the repo; it exits 1 today) and keep it: Step 5 compares the run after your change with it.
  Then create `ui/shell/src/frame/picker/rankPool.rest.golden.test.ts`. Header, in this order:
  1. `// @vitest-environment happy-dom` on line 1. The filename is not `*.ui.test.ts`, so the file needs this line. `ui/shell/vite.config.ts` includes `src/**/*.test.ts` only.
  2. A comment block: what the file records, the per-kind caps finding, the lossy ids, the not-recorded list, and the regenerate command `UPDATE_REST_GOLDEN=1 pnpm --filter @mini/shell test src/frame/picker/rankPool.rest.golden.test.ts`.
  3. `vi.hoisted` holder `h2 = { actions: [] as unknown[] }`, and `vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})))` in `beforeEach`, with `vi.unstubAllGlobals()` in `afterEach`.
  4. `vi.mock("../../api/client", async (orig) => ...)` with `api.actions: async () => h2.actions`, `coreSettings: async () => ({})`, `iconUrl: () => ""`, `usage: async () => ({ enabled: false, apps: [] })` and `usageRecord: async () => ({})`. The mock pattern is the `const h2 = vi.hoisted` block and the `vi.mock("../api/client"` call of `frame/palette.clipboard.ui.test.ts` (lines 15-27; it has the `vi.hoisted` holder, `usage` and `usageRecord`; `frame/palette.ui.test.ts:21-33` has neither). The pane world is `frame/palette.answers.ui.test.ts`. The mock lives in this file. Do not dynamically import the mocked module inside the factory, because that deadlocks. Fixtures are read through `h2`, set in `beforeEach` from `REST_ACTIONS`.
  5. `vi.mock("../sidebar/commands", () => ({ sidebarCommand: vi.fn(), sidebarQuery: vi.fn() }))`. `sidebarQuery` is needed because, with `kin` on, `checkKinFileTargets()` and `checkKinClosedTargets()` (called together in the `useState` initialiser of `Palette.tsx` named above) reach it (`kinFoundFile.ts:189`, `kinReopen.ts:167,191,347`); the kin test mocks both (`rooms.kinFoundFocusPalette.ui.test.ts:32`).

  The tests. Only tests 1 and 3 mount the palette (18 and 9 times), and each mount flushes through four timer rounds. `ui/shell/vite.config.ts:139-146` sets no `testTimeout` (default 5 s). So give tests 1 and 3 an explicit timeout, `, 60_000`, as `importOrder.ui.test.ts` does for its heavy tests. Test 5 mounts nothing but loads the whole palette graph again, so it has its own timeout, `, 30_000`. Tests 2 and 4 mount nothing: test 1 keeps its first result in a module-level `let recorded: Awaited<ReturnType<typeof recordAll>> | null = null`, and tests 2 and 4, which run after it in file order, read `must(recorded, "the recording of test 1")` (`must` from `ui/shell/src/testSupport.ts`) and add no timeout.
  - `it("records the resting list for every case, twice, and the two recordings match", async () => {...}, 60_000)`: `const first = await recordAll(); recorded = first; const second = await recordAll(); expect(second).toEqual(first)`. Then `expect(first.cases.off.flat.length).toBeGreaterThan(0)`.
  - `it("names the group heads and row ids in order, for every case")`: `const rec = must(recorded, ...)`, then `expect(Object.keys(rec.cases)).toEqual([...REST_CASES])`. For each id of `REST_CASES`, with `const c = rec.cases[id]`, `c.groups.flatMap((g) => g[2])` must equal `c.flat`, and every `c.extra` id must appear in `c.flat`.
  - `it("matches rest.json", async () => {...}, 60_000)`: like `state/lookZero.test.ts:12-13,59-60`. Use `const here = dirname(fileURLToPath(import.meta.url))` and `const GOLDEN = join(here, "__golden__", "rest.json")`. `const now = await recordAll()`. If `process.env.UPDATE_REST_GOLDEN` is set, call `mkdirSync(dirname(GOLDEN), { recursive: true })` (the folder already exists from Task 5, and `recursive: true` makes that no error) and `writeFileSync(GOLDEN, JSON.stringify(now, null, 1) + "\n")`. Then `readFileSync` and `expect(now).toEqual(JSON.parse(...))`. The file imports `mkdirSync`, `readFileSync` and `writeFileSync` from `node:fs`, `dirname` and `join` from `node:path`, and `fileURLToPath` from `node:url`.
  - `it("shows the extra rows the cut-over will drop")`, reading `must(recorded, ...)`: in `off`, `extra` has both a `pal-clip:` row and a `pal-snippet:` row (the clip rows prove the clipboard setup worked; the three built-in snippets alone would not). In `recall`, `reel`, `copycall`, `sayit` and `intenttile`, the `flat` list equals the `off` one. The world setups of the three cases that matter most are also checked, so a silent setup failure cannot record a list equal to `off`: in `bar`, a group with key `bar:pinned` (`PINNED_GROUP_KEY`, `frame/palette/pins.ts:11`) that holds `pal-app:dev.mini.notes`; in `barAnswers`, a group with key `bar:answers` (`ANSWERS_GROUP_KEY`, `frame/palette/barAnswers.ts:14`); in `kin`, a group with key `kin:focus` (`KIN_FOCUS_GROUP_KEY`, `frame/sidebar/kinFoundFocus.ts:23`), whose label (the second entry of the group) is "From the sidebar", with at least one row (the recording holds ids and group labels only, not row titles). The equal-to-`off` check is an expectation, not a recording. If it fails on first generation, first suspect `setupRestCase` (a lab switch or a signal not set), and fix that. Only when the setup is right and the code reads differently, find the row that makes the lab's list differ from `off`: look in `Palette.tsx`, in `frame/commands.ts` (`paletteCommands`, which adds lab-gated `command:` rows) and in the lab's own command file. Then replace the check for that lab by one that names the exact ids by which it differs (`expect(extraIds).toEqual([...])`, not a looser test), with that line number in a comment, and put the lab, the ids and the line in the hand-over as a finding for the integrator. If you cannot find the line, do not weaken the check: stop and report.
  - `it("loads rest.fixtures.ts as the first import of a fresh module graph", async () => { vi.resetModules(); await expect(import("./rest.fixtures")).resolves.toBeDefined(); }, 30_000)`. This is the last test in the file, so that the module reset cannot reach tests 1-4. It proves the Hard constraint, which `importOrder.ui.test.ts` cannot (see Step 5). The file's `vi.mock` calls stay in force after `resetModules`. A failure that names a file and says "Cannot access … before initialization" is an import cycle. If the named file is `rest.fixtures.ts`, fix it there. If it is `testkit.ts` or another file this task does not own, do not edit it: report the file and the message in the hand-over.

  Style for both new files: no Biome diagnostics (`tools/lint-ratchet.mjs` fails on any rise in a rule count, test files included); use `must` (`ui/shell/src/testSupport.ts:2`) instead of `!`, no `forEach`. `tools/lint-style.mjs` skips `*.test.*` but scans `rest.fixtures.ts`.

- [ ] **Step 2: Run it and see it fail.**
  `pnpm --filter @mini/shell test src/frame/picker/rankPool.rest.golden.test.ts`
  Expected: the suite fails to load with `Failed to resolve import "./rest.fixtures"` (the module does not exist yet; the test imports only `./rest.fixtures`).

- [ ] **Step 3: Implement.**
  Create `rest.fixtures.ts` with the exports listed under Produces. No bodies are spelled out here, except that `readRestDom` must follow the recording rules above, and `setupRestCase` must apply the per-case world above. If this fails because `./testkit` or `mountPicker` is missing, Task 9 has not landed. Stop and report that. Then generate the golden once:
  `UPDATE_REST_GOLDEN=1 pnpm --filter @mini/shell test src/frame/picker/rankPool.rest.golden.test.ts`
  This writes `__golden__/rest.json`, and test 4 checks the points below in the same run. Read the file. It has nine cases. Write what you saw in the hand-over: the `off` case has both a `clip:` and a `snippet:` row in `extra`; `recall`, `reel`, `copycall`, `sayit` and `intenttile` match `off`; `bar` has the pinned group (`data-group="bar:pinned"`); `barAnswers` has `bar:answers`; `kin` has the "From the sidebar" group, with its key `kin:focus`. If one of these is missing, the world setup for that case is wrong. Fix the setup. Do not edit the JSON.

- [ ] **Step 4: Run it and see it pass.**
  `pnpm --filter @mini/shell test src/frame/picker/rankPool.rest.golden.test.ts`
  Expected: the output says `Tests  5 passed (5)` with no env var set (the package script has `--passWithNoTests`, so a file filter that matches nothing also exits 0: look for the count). Run it a second time to check that nothing leaks between runs.
  Then run it the way the integrator's gate does, without isolation between files, next to three files that set the same state. First run the three companion files alone, without the golden, and note which pass:
  `pnpm --filter @mini/shell test src/frame/palette.answers.ui.test.ts src/frame/palette.clipboard.ui.test.ts src/frame/sidebar/rooms.kinFoundFocusPalette.ui.test.ts --no-isolate --pool=threads`
  Then run all four:
  `pnpm --filter @mini/shell test src/frame/picker/rankPool.rest.golden.test.ts src/frame/palette.answers.ui.test.ts src/frame/palette.clipboard.ui.test.ts src/frame/sidebar/rooms.kinFoundFocusPalette.ui.test.ts --no-isolate --pool=threads`
  Expected: all four files pass, the golden test among them. If the golden fails only here, a signal of the world is not set or not torn down: fix the fixtures, not the JSON. If a companion file fails in both runs, it is not this task's: report it in the hand-over and go on. If a companion file passes alone and fails only with the golden present, the teardown leaves state behind: fix the fixtures. On today's tree `tools/test-js.mjs`, which runs with `--no-isolate --pool=threads`, was seen failing 2 of 9 tests in `src/frame/palette.ui.test.ts`, while the same file passes 9 of 9 in the plain run (baseline). That file is not one of the three companions; if any other file fails, apply the two rules above. If a command is rejected as written, say so in the hand-over and run the golden file alone twice instead.

- [ ] **Step 5: Verify the phase.**
  - Type-check: `node tools/typecheck.mjs --filter @mini/shell`
  - Lint: `node tools/lint-ratchet.mjs --biome-only` and `pnpm lint:style`. `pnpm lint` already exits 1 on the untouched tree (Biome counts have risen against the recorded baseline, and it also runs `cargo clippy`), so the rule is "no worse than the start": run the Biome command again now and compare it per rule with `"${TMPDIR:-/tmp}/biome.before.txt"` from Step 1. No rule's count may be higher than in that file, and no rule may appear that is not in it. `pnpm lint:style` passes today and must still pass (the new files have no budget).
  - Shell tests: `pnpm --filter @mini/shell test`. This does not pass on the untouched tree either: exactly one test fails, `src/importOrder.ui.test.ts > module import order > every module loads when it is the first import of a fresh module graph` (`Test timed out in 120000ms`), and there are 3 unhandled errors. The rule is: the same one failing file and the same 3 errors as in the run you wrote down in Step 1; the `Test Files` total is the total you wrote down plus 1 (`rankPool.rest.golden.test.ts`) and the number of passed tests is the one you wrote down plus 5 (its five tests); no new failed test; and no failure or error that names `rest.fixtures.ts`, `testkit.ts` or `rankPool.rest.golden.test.ts`. Because that import-order test times out today, it cannot prove that `rest.fixtures.ts` loads as the first module of a fresh graph, or that it has no side effects; test 5 proves the first, and the Hard constraint above and a read of the file cover the second. The `--no-isolate` command of Step 4 is the check for state leaking between files.
  Nothing is renamed or moved in this task, so no reference searches are needed.

- [ ] **Step 6: Hand over to the integrator.**
  Files changed (3, all new): `ui/shell/src/frame/picker/rest.fixtures.ts`, `ui/shell/src/frame/picker/rankPool.rest.golden.test.ts`, `ui/shell/src/frame/picker/__golden__/rest.json`.
  Suggested commit message: `Tests: record the old palette's resting list for every lab switch, before its standard and extra rows go`.
  Agents run no git. Tell the integrator the golden has to stay unchanged until Task 46, and that its diff after Task 46 must be exactly the standard rows (up to 6 per kind) and the extra rows (up to 3 per kind), per contract 4.3 (owner decision O10). Tell the integrator too that this golden mounts the old palette, so it is retired or pointed at the sheet at the cut-over (phase 84).
  Tell the integrator too if the `--no-isolate` command of Step 4 did not run as written, and name any signal that `paletteCommands()` reads which you found and the world does not set (`contexts` and `savedLayouts` are the two it sets).

### Task 11: Record the run switch from today's code

**Depends on task 9** (`picker/testkit.ts` exists and exports `mountPicker`). **Source change: none.** `testkit.ts` and `Palette.tsx` are not touched. Every file here is test support or a recording. **3 new files.**

#### What you build and why
`Palette.tsx` function `run` (anchor: `const run = (item: PaletteItem | undefined, opts: { fromList?: boolean; asked?: boolean } = {}) =>`; it ends with `};` before the comment `Put the bar on pane`) decides what happens when a row is chosen. Contract section 9 moves it to `picker/run.ts` (`runRow`). Before that move, this task records what `run` does for each row kind, as JSON. Tasks 14 and 15 re-run the same cases against `run.ts` and must match the file byte for byte. A change in the file is a change in behaviour.

Find things in `Palette.tsx` by the anchor strings given here, never by line number: earlier tasks edit the file. At the start of the task run `wc -l ui/shell/src/frame/Palette.tsx` and write the number down; at the end it must be the same (this task does not touch the file). Also, before you create any file, run `pnpm --filter @mini/shell test` once from the repo root (about 140 s) and write down the `Test Files` and `Tests` lines it ends with: Step 5 compares against them. Expect it to exit 1 with exactly one failing file, `src/importOrder.ui.test.ts` (see the plan header's "Starting point").

#### Files
| File | State | Role |
|---|---|---|
| `ui/shell/src/frame/picker/runRecording.fixtures.ts` | new | the case list, `installRunSpies(log)` and `recordRun(c, log)`; **no top-level side effects** |
| `ui/shell/src/frame/picker/run.golden.test.ts` | new | holds the `vi.mock` calls and the log; records every case twice, compares the passes with each other and with the golden; proves the cold first import of `runRecording.fixtures.ts` |
| `ui/shell/src/frame/picker/__golden__/run.json` | new, generated | the recording |

Do not edit `testkit.ts`.

#### Interfaces
- Consumes: `mountPicker(opts?: MountOpts): Promise<PickerHandle>` from `ui/shell/src/frame/picker/testkit.ts` (task 9), **as it stands**. `testkit.ts` is not edited and needs no new seam: the spies are `vi.mock` calls in `run.golden.test.ts` plus plain functions in `runRecording.fixtures.ts`. Used from it: `MountOpts.standalone` and `MountOpts.labs`; on `PickerHandle`: `root`, `flush`, `field`, `type`, `press`, `arrowTo`, `step`, `status`, `unmount`.
- Produces (test support, not contract; read by tasks 14 and 15):
  - `runRecording.fixtures.ts` exports `RunSpyLog`, `plain`, `installRunSpies`, `RunLab`, `RunCase`, `RUN_CASES`, `PendingLab`, `RUN_PENDING`, `NO_STANDALONE_BRANCH`, `EMPTY_CALLS_OK`, `RunRecord`, `recordRun` (signatures in Steps 2 and 3). It has no top-level side effects.
  - `__golden__/run.json`: the text of `{ "records": RunRecord[] (sorted by id), "pending": RUN_PENDING, "noStandaloneBranch": NO_STANDALONE_BRANCH }`, written with `JSON.stringify(obj, null, 2) + "\n"`. Tasks 14 and 15 must match it byte for byte; it is never edited after this task.

**Hard constraint on `runRecording.fixtures.ts`.** `ui/shell/src/importOrder.ui.test.ts` skips only files matching `/\.(test|ui\.test|fixture)\.tsx?$/`. `runRecording.fixtures.ts` (plural) is **not** skipped, so `importOrder` imports it cold in a fresh module graph. It must have no top-level `vi.mock`, `vi.stubGlobal`, `beforeEach` or other effect, and it must **not import `vitest`**: only `export`ed functions and constants. The name stays as the contract's file table ("3b run recording" row) gives it.

#### The 23 row kinds (checked at the `switch (item.kind)` in `run`)
`action, app, view, setting, clipboard, tiling, sysapp, system, agent, web, calc, quicklink, tab, recent, chat, bookmark, history, note, file, task, recipe, bot, verb` (23). The contract says `ui/shell/src/state/rank.ts` declares them (the `PaletteKind` union at the top, `export type PaletteKind`); check that the two lists are equal and stop if not.
**Every one of the 23 kinds has at least one case in `RUN_CASES`.** Task 14's routing test loops over `RUN_CASES` and relies on it. Two kinds need a lab to exist at all: `web` (bar lab, window only: `barOn = !standalone && labBar.value`; the only emitters are in `palette/barRows.ts`) and the pasted rows (copycall lab). Rows reached only through the other lab switches are **pending**, not recorded: `answer:` rows (`answerOfItem`; bar/barAnswers), the bar's undo row (`barOn && undoOfItem`), the Reel theme row (`theme:` with `reelTheme`), `SEL_FIND_ID` (bar, needs `seedSel`), the recall clue (`RECALL_CLUE`). List them in the golden under `"pending"` with the lab name.

#### Steps

- [ ] **Step 1: Read, with these searches.** Re-read `run` (anchor above) from its first line to its closing `};` in ranges of at most 60 lines. Then search `Palette.tsx` (separately each) for the import line of each name below and write the module path, as `Palette.tsx` imports it, in a comment block at the top of `runRecording.fixtures.ts`. Today's modules, to check, not to copy: `openView`, `navigate`, `focusView`, `toast`, `paletteOpen` from `../state/store`; `runAction` from `./paneRun`; `runCommand` from `./commands`; `focusFrontView` from `./focusReturn`; `openLink`, `openUrl` from `../state/openUrl`; `startPaneSkill`, `isSkillRow`, `loadPaneSkills` from `./palette/agentSkills`; `sidebarCommand` from `./sidebar/commands`; `isDesktop` from `../state/popWindows`; `dispatchPalettePayload`, `sendMenubarAction`, `tileActiveWindow`, `launchSystemApp`, `clearClipboardHistory`, `closeFloatingPalette` from `../state/desktopBridge`; `askAgent` and `copyText` are defined in `Palette.tsx` itself (`askAgent` calls `toast` or `openView`; `copyText` calls `navigator.clipboard.writeText` and `toast`).
  Both new files live in `frame/picker/`, so every module path in them is **one level deeper** than in `Palette.tsx`: `./paneRun` becomes `../paneRun`, `../state/store` becomes `../../state/store`, and so on. `frame/picker/state/` does not exist; the shell's state modules are `frame/../state/`.
  Read `testkit.ts` as task 9 left it. Read `palette.confirms.ui.test.ts` (in `ui/shell/src/frame/`) lines 1-110 for the mock **pattern** (copy the idea, not the text; its paths are one level shallower): the `../api/client` mock (the real `api` spread, with `actions`, `invoke`, `coreSettings`, `iconUrl`, `usage`, `usageRecord` replaced), `./sidebar/commands` mocked to `{ sidebarCommand: vi.fn() }`, `../state/popWindows` with `isDesktop: () => true`, `../state/desktopBridge` with the real module spread and `vi.fn()` for the bridge calls, `./commands` with `runCommand: vi.fn(() => true)`, and its `app()` helper that builds an installed app whose manifest carries actions. The `vi.stubGlobal("fetch", () => new Promise(() => {}))` there only keeps `fetch` from resolving; the host's action list comes through the `api.actions` mock, **not** through `fetch`.

- [ ] **Step 2: Write the log and the spies (in the fixtures file, as plain functions).**
  ```ts
  export interface RunSpyLog {
    calls: Array<{ fn: string; args: unknown[] }>;
    skill: "ok" | "fail";                                  // what startPaneSkill resolves
    actions: () => Promise<ActionInfo[]>;                  // what api.actions returns
    invoke: (req: unknown) => Promise<{ status: string; invocation: unknown; output: unknown }>; // what api.invoke returns
    core: () => Promise<Record<string, unknown>>;          // what api.coreSettings returns
  }
  export function plain(x: unknown): unknown;               // JSON-safe copy: JSON.stringify with a replacer that turns a function into "[fn]"; undefined keys vanish
  /** Plain function, no vi.mock inside. Stubs navigator.clipboard.writeText and subscribes to paletteOpen. Returns the restore function. */
  export function installRunSpies(log: RunSpyLog): () => void;
  ```
  `ActionInfo` is a type-only import (`import type`) from the module `Palette.tsx` takes it from (search it).
  The `vi.mock(...)` calls live in **`run.golden.test.ts`**, with the log made by `const spy = vi.hoisted((): RunSpyLog => ({ calls: [], skill: "ok", actions: async () => [], invoke: async () => ({ status: "ok", invocation: null, output: {} }), core: async () => ({}) }))` (the `RunSpyLog` import is `import type`, which is erased, so it is safe in `vi.hoisted`). A mock factory touches `spy` **only inside the body of the function it returns**, never while the factory runs. Each mock pushes `{ fn, args: plain(args) }` to `spy.calls`. The test file passes `spy` to `recordRun(c, spy)`; `recordRun` assigns `log.skill`, `log.actions` and `log.invoke` from the case before it mounts.
  Mocked modules, as paths **from `frame/picker/`**. Each factory is `async (orig) => ({ ...(await orig()), <the named replacements> })`, so everything not named stays real. Nothing else is mocked:
  - `../../state/store`: `openView`, `navigate`, `focusView`, `toast` (recorded). The signals stay the real ones.
  - `../../state/openUrl`: `openUrl`, `openLink` (recorded).
  - `../paneRun`: `runAction` (recorded; resolves `undefined`, because the "pasted line ran" hand only shows on `"ok"`).
  - `../palette/agentSkills`: `startPaneSkill` (recorded; resolves `{ ok: true }` when `spy.skill === "ok"`, else `{ ok: false, message: "No." }`), `loadPaneSkills` (not recorded; resolves `[{ name: "triage", description: "Sort the inbox", source: "your skills folder" }, { name: "summarize", description: "Short summary", source: "your skills folder" }]`).
  - `../commands`: `runCommand` (recorded; returns `true`).
  - `../focusReturn`: `focusFrontView` (recorded).
  - `../../state/desktopBridge`: `dispatchPalettePayload`, `sendMenubarAction`, `tileActiveWindow`, `launchSystemApp`, `clearClipboardHistory` (recorded), `closeFloatingPalette` (writes `{ fn: "close", args: [] }`), `requestPaletteReady` (not recorded). `paletteFits` and every signal stay real.
  - `../sidebar/commands`: `{ ...orig, sidebarCommand }` (recorded; returns `true`).
  - `../../state/popWindows`: `isDesktop: () => true`.
  - `../../api/client`: `api: { ...orig.api, actions: () => spy.actions(), invoke: (r) => spy.invoke(r), coreSettings: () => spy.core(), saveCoreSettings: async () => ({}), iconUrl: () => "", usage: async () => ({}), usageRecord: async () => undefined, app: async () => null }`. (`coreSettings` resolving `{}` by default means no default-on lab is applied.)
  Do not mock a module that step 1 shows the old palette does not import.
  The log gets one entry per call, in order, for exactly these functions: `dispatchPalettePayload`, `openView`, `navigate`, `runCommand`, `openUrl`, `openLink`, `launchSystemApp`, `tileActiveWindow`, `sendMenubarAction`, `startPaneSkill`, `focusFrontView`, `runAction`, `focusView`, `clearClipboardHistory`, `sidebarCommand`. `toast` is recorded as `(text, opts)`, for example `{ fn: "toast", args: ["Copied 4", { private: true, icon: "copy" }] }`. Two more kinds of entry are written by `installRunSpies`, not by the module mocks:
  - `{ fn: "clipboard.writeText", args: [text] }` from the `navigator.clipboard.writeText` stub (`copyText` and `deliver` both call it; `deliver` does it through `setTimeout(…, 0)`, which the settle rule below waits for). Install it with `Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true })`; the restore function puts back the saved own descriptor of `navigator.clipboard`, or deletes the property if there was none.
  - `{ fn: "close", args: [] }`: written **at the moment the picker closes**, so the order of the close against each call is in the log (contract 1.3: "closed before or after"). In the window `close()` sets `paletteOpen.value = false`, so `installRunSpies` subscribes to `paletteOpen` (ignore the first, immediate callback; write the entry on a true-to-false change). In standalone `close()` does **not** touch `paletteOpen`; it calls `closeFloatingPalette()`, so that mock writes the entry. The record's `open` field is **derived**: `open = !calls.some(c => c.fn === "close")`.
  Rules: no real network, no real clock. Only `Date` is frozen, by the **test file** (see Step 4), never by the fixtures; `setTimeout` stays real.

- [ ] **Step 3: Write `runRecording.fixtures.ts`.** Export:
  ```ts
  export type RunLab = "bar" | "copycall";        // the lab switches a case turns on; every other lab the palette reads is off in every case
  export interface RunCase {
    id: string;                 // "<kind>.<variant>.<window|standalone>", e.g. "app.plain.window"; kind "pre" for the checks before the switch
    kind: string;               // the row kind, or "pre"
    standalone: boolean;
    labs?: readonly RunLab[];   // default none. "bar" → labBar, "copycall" → labCopyCall (both from ../../state/labs)
    query: string;              // typed into the field to make the row appear
    title: string;              // the row's title as the list shows it (the one selection method: handle.arrowTo(title))
    cross?: boolean;            // the row comes from cross search (it arrives after a debounce); `recordRun` waits for it either way
    how: "enter" | "click";     // "enter": Return in the field, which runs `run(cur, { fromList: true })`.
                                // "click": a click on the row, which runs `run(it)` with NO opts (and on an action row
                                // with fields only focuses the first field; it never calls run).
    answers?: Array<"confirm">; // presses for the ask step, in order: Return while handle.step() is up, as the confirms test does for its Run
    seed?: () => void;          // sets the signals / localStorage this case needs, after the reset and before the mount (see "Host data", "Seed data" and "State to reset")
    invoke?: Record<string, unknown>; // api.invoke outputs by action id, merged over the base table (see "Host data" and "Seed data")
    stubs?: {
      fetchActions?: "ready" | "never" | "late"; // api.actions: a fixed ActionInfo[] (default "ready"; every cross-search and verb case says "never", see "Seed data"); a promise that never settles; a promise `recordRun` resolves right after `how`
      skill?: "ok" | "fail";                      // startPaneSkill resolves { ok: true } / { ok: false, message: "No." }
      layoutNonDefault?: boolean;                 // window only: the layout must be non-default for the `layout.restoreDefault` question to be asked
      coreSettings?: Record<string, unknown>;     // what api.coreSettings resolves (default {}); only the quicklink cases set it
    };
  }
  export const RUN_CASES: readonly RunCase[];
  export type PendingLab = "bar" | "barAnswers" | "reel" | "recall";
  export const RUN_PENDING: ReadonlyArray<{ id: string; lab: PendingLab | null; why: string }>;
  export const NO_STANDALONE_BRANCH: readonly string[];   // row kinds only
  export const EMPTY_CALLS_OK: readonly string[];         // case ids allowed to record `calls: []` (step 4)
  export interface RunRecord {
    id: string; kind: string; calls: RunSpyLog["calls"]; open: boolean;
    said: string | null;        // handle.status(): the text of `.sr-only[role=status]` (the last span in `Palette.tsx`: `role="status" aria-live="polite" aria-atomic="true"`); it joins `said`, the calc display, the no-match text, the result count and the notice, so the golden holds the FULL string
    asked: string | null;       // handle.step()?.textContent (the `.pal-confirm` step)
    scope: string | null;       // text of `.scopes button[aria-selected="true"]` (kit Segmented, role="tab"); there is no chip and no aria-label
    scoped: boolean;            // paletteScoped.value ("Search this workspace…" leaves scope "all" and only sets this)
    field: string;              // handle.field().value
  }
  export async function recordRun(c: RunCase, log: RunSpyLog): Promise<RunRecord>;
  ```
  **`recordRun(c, log)`, in this order:**
  1. `await import("../palette/quit")` (pre-warms the module the window `quitMini` path imports, so its first load cannot outlast the settle rule).
  2. `log.calls.length = 0`; `localStorage.clear()`; **reset the state** (list below); then `c.seed?.()`.
  3. Set `log.skill`, `log.actions`, `log.invoke` and `log.core` from `c`: `fetchActions` `"ready"` → `async () => READY_ACTIONS`; `"never"` → `() => new Promise(() => {})`; `"late"` → a function returning a promise that the recorder resolves with `READY_ACTIONS` right after `how` (make the deferred here, before the mount). `log.invoke` answers by action id from the base table plus `c.invoke`; `log.core` resolves `c.stubs?.coreSettings ?? {}`. This is **before** the mount, because the palette calls `api.actions()` when it mounts.
  4. `mountPicker({ standalone: c.standalone, labs })` with `labs` the signals named by `c.labs` (the handle sets them true and restores them on unmount; do **not** pass `view`: `mountPicker` reads it through `pickerView()` itself; do not read `process.env`). `mountPicker` sets `paletteOpen.value = true` itself.
  5. `const restore = installRunSpies(log)` (after the mount, so the mount's own writes are not logged).
  6. `await handle.type(c.query)`; wait for the row with `waitUntil(() => handle.root.textContent?.includes(c.title) === true)`; `await handle.arrowTo(c.title)`.
  7. `log.calls.length = 0` (the calls the typing caused are not the run's).
  8. Perform `how`: `"enter"` → `await handle.press("Enter")`; `"click"` → `act(() => option.click())`, `act` from `preact/test-utils`, `option` the `[role="option"]` inside `handle.root` whose text includes `c.title`. Then release the `"late"` deferred. Then, for each `answers` entry, `await handle.press("Enter")` while `handle.step()` is not null.
  9. Settle (below); read the record.
  10. In a `finally`: **`restore()` first, then `handle.unmount()`** (`unmount` flips `paletteOpen`, which would write a false `close` entry if the spies were still installed).
  **`waitUntil(test)`** is a helper in the fixtures file, because Date is frozen: up to 100 iterations of `await handle.flush()` then a 10 ms real `setTimeout`; throws an error naming the case id if the test never holds.
  **State to reset before every case** (import each from the module `Palette.tsx` takes it from): `apps` (`[]`), `contexts` (`{ local: [{ id: "ws-a", name: "Design" }], accounts: [], active: { workspace: "ws-a" } }`), `layout` (`{ mode: 1, items: [] }`), `focusedId` (`null`), `layoutMode` (`"shell"`; `state/layoutModeModel.ts`), `usageInfo` (`null`; `state/usage.ts`, whose `loadUsage` writes the mock's answer into it on every mount), `toasts` (`[]`), `confirmDlg` (`null`), `activityState` (`emptyActivities()`), `winW` (`1400`), `paletteSeed` (`""`), `paletteScoped` (`false`), `palettePins` (`[]`; from `../palette/pins`), `systemApps` (`[]`), `sidebarEntries` (`[]`; the raw signal exported by `../../state/sidebar`, **not** its computed `entries`, which nothing can assign), `clipboardHistory` (`[]`), `clipboardKeep` (`null`), `clipboardHeld` (`0`), and **every lab signal**: `import * as labSignals from "../../state/labSignals"` and set `.value = false` on each export that is a signal (all 77 live there; `state/labs.ts` re-exports them; `labA11yPreview` starts `true` and the palette never reads it, so setting it `false` changes no record).
  **Settle rule (exact):** `await handle.flush()`; then repeat `await new Promise((r) => setTimeout(r, 0))` followed by `await handle.flush()`; stop after **3 rounds in a row** in which both `log.calls.length` and `handle.status()` are unchanged; give up with an error after 50 rounds. All work the spies wait for (`deliver`'s `setTimeout 0`, the pre-warmed `import("../palette/quit")`, the awaited `api` mocks) finishes in microtasks and zero-delay timers.
  **Host data.** `api.actions` is `req<ActionInfo[]>("GET", "/api/v1/actions?context=current")`: an array, not `{ actions: [...] }`. The palette lists actions from the **fetched** list as soon as `api.actions` resolves (`const actions = fetched ?? slimActions` in `Palette.tsx`), and only before that from the installed apps' manifests (`shellAppActions` in `state/nativeAppMenu.ts`: each enabled app's `manifest.actions`, with `appId` and `appName` added). The two lists never mix, so a case that needs actions other than `READY_ACTIONS` must not leave `fetchActions` at `"ready"`. `READY_ACTIONS` is a fixed `ActionInfo[]` in the fixtures file, with the shape of `HOST_ACTIONS` in `palette.confirms.ui.test.ts`, two entries: `{ id: "notes.archive.v1", title: "Archive old notes", sideEffect: "none", handler: "worker", appId: "dev.mini.notes", appName: "Notes", input: { type: "object", properties: { days: { type: "integer" } } } }` (safe: one optional field, so its row shows a field, and no required one, so Return runs it) and `{ id: "mail.send.v1", title: "Send the digest", sideEffect: "external", handler: "worker", appId: "dev.mini.mail", appName: "Mail", input: { type: "object", properties: {} } }` (risky: it asks first; no case presses it). Every `action.*` case except `action.pastedNever` seeds installed apps whose manifests carry the same two actions (see "Seed data"), so its row exists before and after the fetch.
  Cross-search rows come through `api.invoke`, not through `fetch`. The base `invoke` table is the `ACTIONS` list and `OUT` table of `palette.omni.ui.test.ts` (near its top, lines 12-33 today; notes, files, tasks, recipes, bots); name that file in a comment. Cross-search arrives after a 180 ms debounce (in `picker/crossSearch.ts` once task 8 has run, in `Palette.tsx` before); rely on `waitUntil`, never on that number.

  **Seed data.** For every case that needs actions other than `READY_ACTIONS`, `seed` installs the apps that carry them and the case sets `stubs.fetchActions: "never"`, so the palette uses those apps' actions (see "Host data"). This holds for every cross-search case (`tab.*`, `recent.plain`, `chat.plain`, `bookmark.plain`, `history.*`, `note.plain`, `file.plain`, `task.plain`, `recipe.plain`, `bot.plain`), every `verb.*` case and `action.pastedNever`.
  A helper in the fixtures file that is **not exported**, `installed(id, name, category, actions)`, builds each app like `app()` in `palette.confirms.ui.test.ts`: `{ id, enabled: true, version: "1", scope: { kind: "personal" }, manifest: { name, category, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }], actions } }`, each action `{ id, title, sideEffect, handler: "worker", input: { type: "object", properties } }`. Every search or check action has `sideEffect: "none"` (the palette searches only read-only actions) and is carried by the app whose id the hit then carries (`checkHit` matches on `appId`). App ids, names and categories are those of `INSTALLED` in `palette.omni.ui.test.ts`. Each case installs only the apps in its line:
  - `tab.sidebar`, `tab.view`, `bookmark.plain`, `history.url`, `history.noUrl`: `dev.mini.browser` (`Browser`, category `browser`) with the action the case searches: `browser.tabs.list.v1` (both tab cases), `browser.bookmarks.list.v1`, `browser.history.search.v1`.
  - `recent.plain`: `dev.mini.editor` (`Editor`, `developer`) with `editor.files.recent.v1`.
  - `chat.plain`: `dev.mini.agent` (`Agent`, `agent`) with `agent.conversations.search.v1` and `agent.conversations.list.v1`. `bot.plain`: the same app with `agent.bots.list.v1`.
  - `note.plain`: `dev.mini.notes` with `notes.search.v1`. `file.plain`: `dev.mini.files` with `files.search.v1`. `task.plain`: `dev.mini.teamboard` with `teamboard.tasks.list.v1`. `recipe.plain`: `dev.mini.recipes` with `recipes.list.v1`.
  - `verb.safe` and `verb.tooLong.standalone`: `dev.mini.notes` with `notes.create.v1` (title `Create a note`, `sideEffect: "local"`, properties `{ text: { type: "string" } }`). `verb.risky`: `dev.mini.teamboard` with `teamboard.task.create.v1` (title `Create a task`, `"external"`, properties `{ title: { type: "string" } }`). The verb rows exist only for these exact ids (`NOTE_CREATE`, `TASK_CREATE` in `Palette.tsx`), and installing one app per case leaves exactly one verb row.
  - `action.pastedNever`: `dev.mini.notes` with `notes.create.v2` (title `Create note`, `"local"`, as `HOST_ACTIONS` in `palette.pasteCall.ui.test.ts`: properties `{ title: { type: "string" }, size: { type: "integer" } }`, `required: ["title"]`), so the pasted-line row exists before the fetch.
  - `action.ready`, `action.never`, `action.late`, `action.paneFill.window`, `action.clickFields.window`: `dev.mini.notes` with `notes.archive.v1` and `dev.mini.mail` (`Mail`, `productivity`) with `mail.send.v1` (the two `READY_ACTIONS`; build them from that constant). Unless its line says otherwise, an `action.*` case types `archive` and expects the title `Archive old notes`.

  **Case ids and what each does.** Every id is `<kind>.<variant>.<window|standalone>` and every case is both window and standalone unless the line says otherwise. A case is one row, one `how` (default `"enter"`), one record. The table "Full case ids" below gives every id with its suffix.

  *Before the switch (`kind: "pre"`):*
  - `pre.layoutAsk`, `pre.layoutConfirm`: query `restore default layout`, title `Restore default layout` (the `layout.restoreDefault` row; `COMMAND_QUESTIONS` in `frame/paneCommands.ts`). The question is asked in the window **only when the layout is not the default** (`stubs.layoutNonDefault`: set `layout.value` to two panes, the way an existing test does; if `layoutIsDefault` is still true, make the layout differ from `restoreDefault`'s result), and always in standalone (`commandQuestion(name, { always: standalone })`). `Ask`: no `answers` (asks, runs nothing). `Confirm`: `answers: ["confirm"]`.
  - `pre.clipClearAsk`, `pre.clipClearConfirm`: query `clear clipboard`, title `Clear Clipboard History` (the `system` row `clipboardClear`, which `commandAsks` makes ask because `commandRisky` is true for its `trash` icon; check that, and stop if it is not true). Same `answers` as above.
  - `pre.skillOk.window`, `pre.skillFail.window` (**window only**: the skill row needs `skillPane`, which needs a focused pane, and `pane` is `null` in standalone): query `triage`, title `/triage`, `stubs.skill` `"ok"` / `"fail"` (fail: the warn toast `{ icon: "warn" }` with message `No.`). `seed`: `apps` holds an agent app (id `dev.mini.agent`, name `Agent`, category `agent`, built like the `app()` helper of `palette.scoped.ui.test.ts`); `layout.value = { mode: 1, items: [{ id: "ag1", appId: "dev.mini.agent", viewId: "main", slot: "pane" }] }`; `focusedId.value = "ag1"`. The run is `close()`, `focusView`, `focusFrontView`, `startPaneSkill`.
  - `pre.linkMiss`: query `mini://open?app=dev.mini.nothere&view=main` (the miss lines of `palette.link.ui.test.ts`), title as the row shows it (`LINK_MISS_ID`); `said` is `Nothing opens from that link.`.
  - `pre.linkOpen`: query `mini://open?app=dev.mini.canvas&view=main&go=s1:2` (`LINK` in `palette.link.ui.test.ts`), the `LINK_ROW_ID` row: window `openLink`; standalone `dispatchPalettePayload` with `kind: "openUrl"`. The link row's own `tooLong` guard cannot be reached (a link is at most `LINK_MAX_LENGTH` = 2,048 characters, far under the 7,000-byte limit), so no too-long link case exists; say so in a comment.
  - `pre.pastedMiss` (`labs: ["copycall"]`): query `mini call nobody.offers.v1`, title `No app in Mini offers nobody.offers.v1`; `said` is `Nothing runs from that line.`.

  *`action`:*
  - `action.ready`: `fetchActions: "ready"`, the safe action's row (query `archive`, title `Archive old notes`), `how: "enter"`; `runAction` is called.
  - `action.never`: `"never"`, an ordinary row; the press calls nothing (the fetch has not arrived). Goes in `EMPTY_CALLS_OK` unless `said`/`asked` is set.
  - `action.late`: `"late"`; records what is called once the fetch is released.
  - `action.pastedNever` (`labs: ["copycall"]`, `"never"`): query `mini call notes.create.v2 '{"title":"Plan"}'` (the test in `palette.pasteCall.ui.test.ts` that types it, line 83 today; the row is `Run the pasted line: <title>`; the action must be in the seeded apps' manifests so the row exists before the fetch); `said` is `Mini is still reading the actions. Try again in a moment.`.
  - `action.paneFill.window` (**window only**): `how: "enter"`, on a row the pane filled (the branch is `opts.fromList && paneFilled.length && item.id === cur?.id`): focus goes to the first field, no call. Take the setup from `palette.paneFillAnchor.ui.test.ts`; if it needs more than 40 lines, put the id in `RUN_PENDING` (lab `null`, why "pane fill setup") and say so in the hand-over. In `EMPTY_CALLS_OK`.
  - `action.clickFields.window` (**window only**): `how: "click"` on an action row that has input fields: it only focuses the first field, and calls nothing. In `EMPTY_CALLS_OK`.
  - The words row (`bar` lab and a pane) goes to `RUN_PENDING`, lab `bar`.

  *One case per kind (each both modes unless marked):*
  - `app.plain`: an installed app; title is its `manifest.name`; window: `openView`, `focusFrontView`; standalone: `dispatchPalettePayload` with `kind: "view"`.
  - `view.appId` (title `<app name> · <view title>`), `view.route` (query `library`, title `Library`), `view.command` (query `inbox`, title `Open inbox`, the `openInbox` command: `runCommand`; check that its `available()` is true in the case and that it is not risky), `view.symbol` (query `heart`, a row titled `<symbol> <name>`; check with `SYMBOLS`), `view.snippet` (query `date`, title `Today's date`, a built-in snippet with no blanks), `view.snippetBlanks` (seed `localStorage["mini.palette.snippets.v1"] = JSON.stringify([{ id: "greet", title: "Greeting", text: "Hello {name}" }])`; opens the fill step, calls nothing; in `EMPTY_CALLS_OK`), `view.openApps` (query `open app`, title `Open app…`; stays open and scope becomes `Apps`; window and standalone; in `EMPTY_CALLS_OK`), `view.workspaceSearch` (query `search this workspace`, title `Search this workspace…`; window: stays open and `scoped` is `true`, in `EMPTY_CALLS_OK`; standalone: closes and dispatches the command).
  - `setting` (query `settings`, title `Settings`, route `settings`), `clipboard` (seed `clipboardKeep.value = { keep: true, from: 0 }` and `clipboardHistory.value = [{ id: "c1", text: "alpha beta", copiedAt: 1766000000000, preview: "alpha beta", byteLen: 10 }]`; title `alpha beta`; records the `copyText` toast flag: shown in the window, not in standalone), `tiling` (query `tile left`, title `Tile Window Left Half`; **window only**; `tileActiveWindow`), `sysapp` (seed `systemApps.value = [{ name: "Calculator", path: "/System/Applications/Calculator.app", bundleId: "com.apple.calculator" }]`; **window only**; `launchSystemApp`).
  - `system.lockMini` (`Lock Mini`), `system.clipboardClear` (`Clear Clipboard History`, answered `["confirm"]` so it runs), `system.toggleTheme` (`Toggle Light / Dark Appearance`), `system.quitMini` (`Quit Mini`). `runSystem` calls `close()` first. Standalone: `sendMenubarAction("quit")` at once for `quitMini`, otherwise a `dispatchPalettePayload` with `kind: "command"`. Window: `runCommand` (and, for `quitMini`, `import("./palette/quit").then((m) => m.quitFromBar(quit), quit)`, which with nothing running ends in `sendMenubarAction("quit")`; a running job asks through the shell's `confirmDlg`, not the `.pal-confirm` step, so record the nothing-running case only and do not use `answers`).
  - `agent.plain` (query `plan the week`, title `Ask the agent: "plan the week"`. The title keeps the first 40 characters of the text and adds `…` when the text is longer, as `Palette.tsx` builds the `agent:ask` row. Window: `askAgent` → `openView` with `params: { prompt, source: "palette" }, placement: "beside"`), `agent.tooLong.standalone` (standalone only: a text over **7,000 bytes**, `"x".repeat(9 * 1024)` as in `palette.longPaste.ui.test.ts`; title `Ask the agent: "` + 40 `x` + `…"`; `paletteFits` is true up to 7,000 bytes; nothing closes and `said` is the `TOO_LONG` text). Both cases seed the Agent app in `apps`, as `pre.skillOk.window` does (id `dev.mini.agent`, name `Agent`, category `agent`, built like the `app()` helper of `palette.scoped.ui.test.ts`, with `entry.ui` and one view): the `agent` row exists only while `agentApp.value` is set, and that computed reads `apps`. `RunCase.stubs` has no agent field.
  - `web.plain.window` (**window only**, `labs: ["bar"]`): query `zzqqxx`, title `Search the web for "zzqqxx"`; `openUrl`.
  - `calc.plain`: query `2+2`; records the copied text and the toast flag.
  - `quicklink.query` (a search quicklink and a query: window `openUrl`, standalone payload) and `quicklink.needsQuery` (the same link with no query yet: the field becomes `<title> `, nothing closes; in `EMPTY_CALLS_OK`). The quicklink list is a core setting, not `localStorage`: for these two cases `api.coreSettings` resolves `{ "palette.quicklinks": [{ title: "Docs", url: "https://example.com/?q={query}" }] }` (`readSetting` accepts the dotted key). These two cases set `stubs.coreSettings` to that object; `recordRun` assigns `log.core` from it (default `{}`).
  - `tab`, `recent`, `chat` go through `openChecked`, which branches on `standalone` first (standalone: `dispatchPalettePayload` with `kind: "view"`; window: `sidebarCommand(row, "activate")` for a tab that has a sidebar row, else `openView`, then `focusFrontView`). `openChecked` first asks the source again through `api.invoke` (`checkHit` in `state/crossSearch.ts`), so each case's `invoke` table needs both the search action and the read-only check action, and `contexts` must match (the reset sets it):
    - `tab.sidebar` (**window only**: a tab that also has a row in the sidebar) and `tab.view` (no sidebar row): query `brief`, title `Design brief`; search `browser.tabs.list.v1` → `{ tabs: [{ id: "t1", title: "Design brief", url: "https://example.com/brief" }] }`; the check reads the same action and needs `t.id === ref` and not private. For `tab.sidebar`, `seed` also assigns the raw signal `sidebarEntries.value` (see "State to reset") to `[{ appId: "dev.mini.browser", id: "t1", kind: "tab", title: "Design brief", openedAt: 1766000000000, lastActiveAt: 1766000000000 }]`: `openChecked` looks the row up by `appId`, `id === ref` and `kind: "tab"` (it is shown only for an enabled installed app, which the Browser app above is). The reset empties it before every case, so no other case sees it.
    - `recent.plain`: query `plan`, title `plan.md` (the row shows the file name, not the path); search `editor.files.recent.v1` → `{ files: [{ path: "/work/plan.md", active: false, exists: true }] }`; the check calls it with `{ path }` and needs `f.path === ref && f.exists === true`.
    - `chat.plain`: query `quarterly`, title `Quarterly plan`; search `agent.conversations.search.v1` and check `agent.conversations.list.v1`, both → `{ conversations: [{ id: "k1", title: "Quarterly plan" }] }`.
    The apps and actions that carry these are in "Seed data". Read `state/crossSearch.ts` (`checkHit`) only to confirm the request shapes; the read-only filter (`sideEffect: "none"`, matching `appId`) is already met by the seed.
  - `bookmark.plain` (query `recipe`, title `Recipe box`; `browser.bookmarks.list.v1` → `{ bookmarks: [{ id: "b1", title: "Recipe box", url: "https://example.com/recipes", folder: "" }] }`), `history.url` (query `old`, title `Old page`; `browser.history.search.v1` → `{ entries: [{ title: "Old page", url: "https://example.com/old" }] }`), `history.noUrl` (same query and title, an entry with only a title: closes, then calls nothing; records `calls: [{ fn: "close" }]`).
  - `note.plain`, `file.plain`, `task.plain`, `recipe.plain`, `bot.plain`: one case each, from the `OUT` table of `palette.omni.ui.test.ts`; every one types `roadmap`, and the titles are `Launch thoughts`, `roadmap.md` (the file name), `Write the roadmap`, `Roadmap digest` and `Roadmap bot`; target found: window `openView` and `focusFrontView`; standalone `dispatchPalettePayload`. (A null target is unreachable for these kinds: `hitTarget` returns `null` only for `bookmark` and `history`.)
  - `verb.safe` (query `zzqx`, the `verb:note` row, title `Save as a note: "zzqx"`; `notes.create.v1` is `local`, so it runs without asking), `verb.risky` (query `zzqx`, the `verb:task` row, title `Add a board task: "zzqx"`; `teamboard.task.create.v1` is `external`, hence risky: it asks, then `answers: ["confirm"]`), `verb.tooLong.standalone` (standalone only: `verb.safe`'s seed with the text `"x".repeat(9 * 1024)`, title `Save as a note: "` + 40 `x` + `…"`; over 7,000 bytes; `tooLong` sets `said`; nothing closes). `zzqx` is what `palette.flows.ui.test.ts` types to get the same two rows.

  **Full case ids** (each name below ends in `.window` or `.standalone` in `RunCase.id`; a name alone in the bullets above, such as `setting`, `clipboard`, `tiling`, `sysapp`, `recent`, `chat`, `note`, `file`, `task`, `recipe` or `bot`, has the variant `plain`):
  - both modes, so two cases each: `pre.layoutAsk`, `pre.layoutConfirm`, `pre.clipClearAsk`, `pre.clipClearConfirm`, `pre.linkMiss`, `pre.linkOpen`, `pre.pastedMiss`, `action.ready`, `action.never`, `action.late`, `action.pastedNever`, `app.plain`, `view.appId`, `view.route`, `view.command`, `view.symbol`, `view.snippet`, `view.snippetBlanks`, `view.openApps`, `view.workspaceSearch`, `setting.plain`, `clipboard.plain`, `system.lockMini`, `system.clipboardClear`, `system.toggleTheme`, `system.quitMini`, `agent.plain`, `calc.plain`, `quicklink.query`, `quicklink.needsQuery`, `tab.view`, `recent.plain`, `chat.plain`, `bookmark.plain`, `history.url`, `history.noUrl`, `note.plain`, `file.plain`, `task.plain`, `recipe.plain`, `bot.plain`, `verb.safe`, `verb.risky`.
  - window only: `pre.skillOk`, `pre.skillFail`, `action.paneFill`, `action.clickFields`, `tab.sidebar`, `tiling.plain`, `sysapp.plain`, `web.plain`.
  - standalone only: `agent.tooLong`, `verb.tooLong`.
  `RUN_PENDING` ids (`answer`, `undo`, `again.action` and the rest) are labels, not case ids, and carry no suffix.

  Window and standalone differ only for kinds that branch on `standalone`. A standalone branch may sit **inside a helper**, not only in the `switch`: `openChecked` (tab, recent, chat), `runSystem` (system), `copyText`'s toast flag (clipboard, calc). The kinds with no standalone branch anywhere are `tiling`, `sysapp` and `web`. For these, record the window case only; the kind is listed in `NO_STANDALONE_BRANCH` (`["tiling", "sysapp", "web"]`, kinds only, in this order). `"standalone": "same"` is not allowed.
  `RUN_PENDING` lists: `answer` (lab `barAnswers`), `undo` (`bar`), `theme` (`reel`), `sel-find` (`bar`), `recall-clue` (`recall`), `action.words` (`bar`, why: "a words row needs the bar lab and a pane"), `again.action` (lab `null`, why: "RunAgain `action` (runHit's `go(true)`, from the detail pane's Run button) needs a recipe or bot hit and the detail pane; not recorded in this task"), `again.plugin` (lab `null`, why: "no plug-in is loaded in the old palette; tested in the phase that builds the plug-in host"), `view.command-queued` (lab `null`, why: "a `view` row with `command` while the command list is still loading: `runCommandSoon` queues it; Task 15's `run.command.test.ts` pins the queued case, so this file leaves it"; drop this entry if you can build the case in about 40 lines with `commandsLoader` mocked, and record it instead), plus anything the steps above deferred (only the **extra variants** named above may move here, never the last case of a kind), each with a `why` of one sentence.

- [ ] **Step 4: Write `run.golden.test.ts`.**
  - The file keeps the roadmap's name (`run.golden.test.ts`, also used by tasks 14 and 15). Its first line is `// @vitest-environment happy-dom` (the shell's vitest default is node; the confirms test does the same). The shell's `include` is `src/**/*.test.ts`, so it is collected.
  - It holds the `vi.hoisted` log and all `vi.mock` calls of step 2, and imports from the fixtures file only plain functions and constants.
  - `beforeAll` (timeout `300_000`): `vi.useFakeTimers({ toFake: ["Date"] })`; `vi.setSystemTime(new Date("2026-12-17T10:00:00Z"))`; `vi.stubGlobal("fetch", () => new Promise(() => {}))`; then record every case of `RUN_CASES`, in order, **twice** (pass 1, then pass 2), into two arrays. `afterAll`: `vi.useRealTimers()` and `vi.unstubAllGlobals()`. Tests 1 and 2 read those arrays; no test records anything itself.
  - Test 1 (determinism): `expect(pass2).toEqual(pass1)`.
  - Test 2 (the golden): `obj` is `{ records: <the records of pass 1, sorted by id>, pending: RUN_PENDING, noStandaloneBranch: NO_STANDALONE_BRANCH }`, and the text is `JSON.stringify(obj, null, 2) + "\n"`. If `process.env.UPDATE_RUN_GOLDEN === "1"`, create the directory (`mkdirSync(dir, { recursive: true })`) and write the file. Then, always, `expect(readFileSync(path, "utf8")).toBe(text)`; a missing file fails the test. (Tasks 5 and 10 use the same kind of switch. The only environment variable this file reads is `UPDATE_RUN_GOLDEN`.)
    Generate the file once with `UPDATE_RUN_GOLDEN=1 pnpm --filter @mini/shell test src/frame/picker/run.golden.test.ts`, open it, and read it: every case must have at least one call, **or** a non-null `said` or `asked`, **or** its id must be in `EMPTY_CALLS_OK`. `EMPTY_CALLS_OK` lists only the cases that never close and leave `calls: []`, by their full ids: `action.never.window` and `action.never.standalone` (when `said` is null), `action.paneFill.window`, `action.clickFields.window`, `view.snippetBlanks.window` and `.standalone`, `view.openApps.window` and `.standalone`, `view.workspaceSearch.window`, `quicklink.needsQuery.window` and `.standalone`. For each, the record's `field`, `scope`, `scoped` and `open` show it did something, so read them. `history.noUrl.*` is not in the list (it records a `close`), and neither are `pre.linkMiss.*` and `pre.pastedMiss.*` (`said` is set). A case with nothing recorded and not in the list means the case did not reach the row: fix the case, not the golden.
  - Test 3 (coverage): `expect(new Set(RUN_CASES.map((c) => c.kind))).toEqual(new Set([...ALL_23_KINDS, "pre"]))`, with the 23 kinds written out in the test as one explicit list (checked against the `PaletteKind` union in `ui/shell/src/state/rank.ts`, as in the section "The 23 row kinds").
  - Test 4: `RUN_PENDING` is a non-empty list; every `lab` is `null` or one of `bar`, `barAnswers`, `reel`, `recall`; an entry with `lab: null` has a non-empty `why`. Every `RunCase.labs` value is `bar` or `copycall`. Every `RunCase.id` is unique and ends in `.window` or `.standalone`, and every `EMPTY_CALLS_OK` id is the id of a case in `RUN_CASES` (this catches a missing suffix).
  - Test 5 (cold import of the fixtures file; written after tests 1-4): `vi.resetModules(); await expect(import("./runRecording.fixtures")).resolves.toBeDefined();` with a timeout of `30_000`. The file's first line is already the `happy-dom` line, which the fixtures file's graph needs. The dynamic import after `resetModules` loads the fixtures file's graph with that file first, as `importOrder` does. A failure that names a file and says "Cannot access … before initialization" is an import cycle in the fixtures file and is this task's to fix. This test is the fixtures file's own cold-import proof: `importOrder` times out on today's tree, so it cannot give one.
  The test must pass **now**, against the old palette. It is the same test tasks 14 and 15 run against `run.ts` or the sheet; the view comes from `mountPicker`'s own `pickerView()` (env `PICKER_VIEW`; task 9: `"sheet"` throws until phase 24).

- [ ] **Step 5: Verify the phase.** From the repo root:
  - `pnpm --filter @mini/shell test src/frame/picker/run.golden.test.ts` run **three times** (without `UPDATE_RUN_GOLDEN`): all pass, and `run.json` is the same file each time (compare a file hash).
  - Proof that `runRecording.fixtures.ts` has no top-level effect, which is what `importOrder` checks: its top level holds only `import`, `export` and `const`/`function` definitions: `grep -n -E '^(vi\.|beforeEach|afterEach|describe|it\(|test\()' ui/shell/src/frame/picker/runRecording.fixtures.ts` finds nothing, and `grep -n 'from "vitest"' ui/shell/src/frame/picker/runRecording.fixtures.ts` finds nothing. Test 5 of `run.golden.test.ts` (the cold import) passes in every one of the three runs. Also run `pnpm --filter @mini/shell test src/importOrder.ui.test.ts`; on the untouched tree its "every module loads when it is the first import of a fresh module graph" test already times out at 120 s, so a timeout there is not caused by this task, but a different failure message is.
  - `pnpm --filter @mini/shell test src/frame/palette` and the old palette tests (`src/frame/palette.*.ui.test.ts`): the same pass count as before the task (this task adds new files only).
  - `pnpm typecheck` exits 0.
  - `pnpm lint:style` exits 0 (a new file has a budget of zero).
  - `pnpm lint` already **fails** on the untouched tree (Biome counts have risen, and clippy), so exit 0 is not the pass condition. Pass: no rule's count rises against the "now" figures, and no rule appears that is not there. Run it before the task and save the output to a file in the scratchpad (those are the "now" figures), run it again after the last edit, and compare rule by rule (each line reads `baseline N, now M`). A fall is fine; it goes in the hand-over. In the new files avoid `!` (non-null assertion), `any`, unused variables and unused imports, and use `import type` for types. This task changes no baseline file.
  - `pnpm --filter @mini/shell test` (the whole suite): the shell suite is not green on today's untouched tree: exactly one file fails (the `importOrder` test above) and three unhandled errors are printed (`paneSettle.ts` "document is not defined"). Pass means: `run.golden.test.ts` passes (its 5 tests), the one failing file is that same `importOrder` one, no other file fails and no new unhandled error appears, the `Test Files` total is the total you wrote down before the task plus 1, and the number of passed tests is the one you wrote down plus 5. (`node tools/test-js.mjs --filter @mini/shell` times out on the untouched tree; do not use it as the gate for this task.)
  Passing looks like: the three runs agree, `run.json` has records for all 23 kinds plus `pre`, every empty `"calls": []` is a case in `EMPTY_CALLS_OK`.
  Phase-specific: `git`-free check that `Palette.tsx` is untouched: `wc -l ui/shell/src/frame/Palette.tsx` equals the number written down at the start of the task.

- [ ] **Step 6: Hand over to the integrator.** List: `ui/shell/src/frame/picker/runRecording.fixtures.ts`, `ui/shell/src/frame/picker/run.golden.test.ts`, `ui/shell/src/frame/picker/__golden__/run.json` (new). Also report: any case moved to `RUN_PENDING`; the before/after `pnpm lint` comparison; that `run.json` records the old behaviour only and is frozen once recorded (see below). Suggested commit message: `Picker: record what each row kind does when run, before run.ts exists`. Run no git commands.

#### Done when
`run.golden.test.ts` passes three times in a row against the old palette and `run.json` is byte-identical each time; `run.json` has a record for every one of the 23 row kinds plus `pre`, every empty `"calls": []` belongs to a case in `EMPTY_CALLS_OK`, and the lab-only rows are listed under `pending`; the cold import of `runRecording.fixtures.ts` passes; `testkit.ts` and `Palette.tsx` are untouched (`wc -l` equals the number written down); the lint counts and the shell suite are no worse than at the start of the task.

#### Renames and moves
None in this task. New names: `installRunSpies`, `plain`, `RunSpyLog`, `RunCase`, `RunLab`, `RunRecord`, `RUN_CASES`, `RUN_PENDING`, `PendingLab`, `NO_STANDALONE_BRANCH`, `EMPTY_CALLS_OK`, `READY_ACTIONS`, `recordRun`, `waitUntil`. (`RUN_CASES` and `RUN_PENDING` are not `CASES` and `PENDING`, which task 5 exports from `rankPool.fixtures.ts`; task 10 uses `REST_CASES` the same way.) Search `picker/` for each to confirm no earlier task declared the same name before adding it.

#### Open points the implementer must report, not guess
- `mountPicker` already has a `standalone` option (task 9 `MountOpts`); nothing to add. If it is missing in the file task 9 left, say so and adapt to task 9's file.
- If a case cannot be built in 40 lines of setup, move it to `RUN_PENDING` with a reason, but only an extra variant of a kind, never the last case of one; the golden lists it. If a kind cannot be recorded at all, stop and report it: task 14 needs every kind.
- What the recording does **not** cover of contract section 1.3 (the run switch): (a) the `RunAgain` ops other than `row` (the `row` op is covered by the ask cases; `action` and `plugin` are in `RUN_PENDING`: the `action` op gets its own test file in roadmap phase 24a, the `plugin` op in the phase that builds it (26 or 27), and `view.command-queued` is pinned by task 15); (b) the outcomes that contract section 12.2 changes on purpose. The policy for (b), in contract section 9.5: `run.json` is frozen once this task records it from today's code, and no later phase edits, re-records or annotates it; a later phase that changes an outcome on purpose writes that outcome in its own test file and says in its hand-over which recorded case it departs from. Tasks 14 and 15 themselves must match `run.json` byte for byte.

### Task 12: Move the form rules into formReduce

Paths are from the repo root. `P` means `ui/shell/src/frame/Palette.tsx`. Four files (forms.ts, forms.test.ts, paneRun.ts, Palette.tsx), so one file of room is left. If a step needs another file, stop and tell the integrator. Every `P:NNN` below is a line of `P` as it stood before task 1 (2,062 lines then), a rough guide only: tasks 1, 3, 7 and 8 move lines, so never find a place by its number. Each place to change is named by a name or a quoted line that matches exactly once in `P`; find it by that. No earlier task edits `paneRun.ts`, so its line numbers hold.

**Depends on:** task 2 (`picker/types.ts`, with `FormState.confirm.form` already in it), task 4 (`isRisky`, `riskSentence`) and task 9 (the roadmap lists it: its tests must keep passing, and Step 5's test-file count assumes its two files are already counted).

**Three facts the reducer rests on.** Contract 2.5 and 6 carry each one, and task 2 copies them into `types.ts`, so this task does not edit `types.ts`.

1. **`confirm` carries its form.** Contract 2.5 gives the `confirm` step `form: Extract<FormState, { kind: "fields" }> | null`. In today's palette the form stays on screen under its confirm step and keeps its draft (P:1636-1655: the fields render, then the confirm box), so Back must return to the typed draft. `form` is the form the confirm came from, and null when there was none (the bar's asked undo has no form).
2. **`row` closes a `fields` step that belongs to another row.** Contract 6 says so: a `row` for the same row leaves `fields` alone (a same-row refresh is a `show` from the view), and a `row` for another row, or null, closes it to `idle`. The draft effect at P:954-958 resets the draft on every `cur?.id` change, and a row that is not an action row sends no `show`; so A, then a command row, then A again must not keep A's old draft.
3. **`confirmWhy` lives in `picker/forms.ts`.** Contract 2.5 (the `confirm` event line) says so. Today it is in `ui/shell/src/frame/paneRun.ts:78`. `paneRun.ts` imports `@preact/signals`, `../api/client` and `../state/store` (paneRun.ts:13-28), and `state/store.ts:227-228` runs `signal(window.innerWidth)` at load, while the shell's vitest environment is `node` (`ui/shell/vite.config.ts:140`). So a `forms.ts` that imported `confirmWhy` from `paneRun.ts` could not be tested without a DOM. This task moves the function (body unchanged) into `forms.ts` and has `paneRun.ts` re-export it, so Palette.tsx, PhoneShell.tsx:27 and paneRun.test.ts:13 keep importing it from `./paneRun` with no edit.

The `confirmed` event's `opts` are `{ asked: true }` for a normal row, plus `undoId` and `viaBar: true` for an undo (contract 6). The old palette passes `viaBar: true` for a normal row too (P:1202: `{ asked: true, viaBar: true }`), so the caller in `Palette.tsx` adds `viaBar: true` (Step 3, `runConfirmed`); contract 6 says the view that runs the step does this.

Not touched by this task: the pane-fill effect (`askPaneFill`, P:974), `PastedPerform.tsx`, `PastedNote` and the `SnippetFill` view. `picker/types.ts` and the phase 9 tests (`forms.rules.ui.test.ts`, `forms.refused.ui.test.ts`) come from tasks 2 and 9; the tests are view tests (they drive the palette's DOM), so the `form` field does not change what they assert.

**Files:**
- Create: `ui/shell/src/frame/picker/forms.ts`
- Create: `ui/shell/src/frame/picker/forms.test.ts`
- Modify: `ui/shell/src/frame/paneRun.ts` (anchor: `export function confirmWhy(`)
- Modify: `ui/shell/src/frame/Palette.tsx` (sites in Step 3, edit 4)
- Test (existing, must pass unedited): `ui/shell/src/frame/palette.confirms.ui.test.ts`, `palette.flows.ui.test.ts`, `palette.longPaste.ui.test.ts`, `palette.snippets.ui.test.ts`, `palette.clipboard.ui.test.ts` (five files), `ui/shell/src/frame/paneRun.test.ts` (it tests `confirmWhy` through the re-export), and the two phase 9 files `picker/forms.rules.ui.test.ts`, `picker/forms.refused.ui.test.ts`.

**Interfaces:**
- Consumes: `FormState`, `FormEvent`, `FormStep`, `FormSeed`, `FocusTarget`, `RunOpts`, `RunAgain`, `PaletteItem` (all from `./types`, contract 2.5); `ActionInfo` (type only, from `@mini/types`); `schemaToFields`, `initialValues`, `FormValues` (existing, `ui/shell/src/state/schema.ts:28,56,19`); `isRisky`, `riskSentence` (task 4, `ui/shell/src/frame/picker/risk.ts`; `palette/barRows.ts` re-exports them). No lab module: `forms.ts` declares its own `UNDO_PREFIX = "undo:"` and `PASTED_ID = "pasted:call:"` (not exported), the same strings as `palette/barUndo.ts:15` and `palette/pasteCall.ts:167`. Those two are lab modules and must not enter the base chunk. A pasted row is one whose id starts with `PASTED_ID`.
- Produces (contract 6, signatures unchanged): `idleForm`, `formReduce(state, event): FormStep`, `confirmFocus(state)`, `formRow(state)`, `formTitle(state)`. Also produces `confirmWhy(a, pasted?)` (moved from `paneRun.ts:78`, body unchanged; `paneRun.ts` re-exports it).

`forms.ts` imports only those. It has no markup, no `useState`, no focus calls, no signal of its own, no `api` calls. It must load in plain node: `picker/risk.ts` (task 4) imports only types and `state/sayIt`, and `sayIt.ts` has no imports (the `risk.ts` import of `state/sayIt` is allowed: see the head, Base chunk); `state/schema.ts` has no imports. Do not import from `paneRun.ts`, `state/store`, `state/rank` (types only) or anything under `palette/` in `forms.ts`. `paneRun.ts` importing `forms.ts` adds no cycle: `forms.ts` imports nothing that imports `paneRun.ts`.

- [ ] **Step 1: Write the failing test.** Before you create or edit anything, run `pnpm --filter @mini/shell test` once from the repo root (about 140 s) and write down the `Test Files` and `Tests` lines it ends with (Step 5.4 compares with them). Expect it to exit 1 with the same known failures as the plan header's "Starting point" names. Then save the output of `pnpm lint` (Step 5.2 compares with it) and record the output of `grep -c 'useState' ui/shell/src/frame/Palette.tsx` (Step 5.5 compares with it). Create `forms.test.ts` (plain vitest, no DOM header). Import from `./forms`, so every test fails now ("module not found"). Imports: `ActionInfo` from `@mini/types`; `FormEvent`, `FormState`, `FormStep`, `PaletteItem` from `./types`. Helpers, local to the file: ``const SCHEMA = { type: "object", properties: { title: { type: "string" } }, required: ["title"] };``; ``const act = (id: string, sideEffect: ActionInfo["sideEffect"] = "none", input: unknown = SCHEMA): ActionInfo => ({ id, appId: "dev.mini.notes", appName: "Notes", title: id, sideEffect, handler: "worker", input }) as unknown as ActionInfo;`` (the shape `barUndo.test.ts:7` builds); ``const row = (a: ActionInfo, id = `action:${a.id}`): PaletteItem => ({ id, kind: "action", title: a.title, data: a });``; and `dispatch(state: FormState, ...events: FormEvent[]): FormStep`, which folds `formReduce` over the events from `state` and returns the last step (with no events: a step whose `state` is `state` and whose `focus`, `said` and `run` are null). The action's `input` is a JSON schema, which `schemaToFields` (`state/schema.ts:28-33`) reads through `properties` and `required`; a `Field`-shaped object (`{ key, type }`) would give no fields. Do not copy inputs from `palette.confirms.ui.test.ts`: its inputs have no properties. A `plan` event's `plan` is `{ kind: "errors", errors }`, `{ kind: "confirm", input }` or `{ kind: "run", input }`. One `it` per line below; the expected values are the rule, so write them as asserts.
  1. `idleForm` is `{ kind: "idle" }`.
  2. `show` from idle: state `fields`, `rowId` = row.id, `title` = row.title, `values` = the schema's initial values, empty `touched`, `errors`, `overlay`, `filled`; `focus` "first-field".
  3. `show` with `seed.values` and `seed.touched`: they land in `values` and `touched` (seed wins over the initial value).
  4. `show` for the row that is already open as `fields`: the `values` the person typed under keys the seed does not name, and `touched`, stay; the keys `seed.values` names take the seed's value, touched or not (today's words effects overwrite a words field the same way, P:959-965), and `touched` itself is unchanged; `seed.filled` replaces `filled`; `focus` null.
  5. `show` for another row replaces the state, with fresh values. This holds whatever step was up (`fields`, `confirm`, `ask`).
  6. `edit` on `fields`: sets the value, adds the key to `touched`, drops that key from `errors`, `focus` null.
  7. `edit` on `confirm` with a form: state becomes that form, with the edit applied (this is "edit clears a confirm", P:1638). `edit` on `confirm` with `form` null: state `idle`. `edit` on `ask`: state unchanged.
  8. `plan` with `kind: "errors"` while `fields` is open for that row: `errors` set, `focus` "first-field". For another row or no open form: state unchanged.
  9. `plan` with `kind: "confirm"`: state `confirm` with `title` = action.title, `input` = plan.input, `destructive` = (sideEffect is "destructive"), `why` = `confirmWhy(action, pasted)`, where `pasted` is true when `rowId` starts with `PASTED_ID`, `form` = the open `fields` state for that row (or, when a `confirm` for that row is already up, its `form`), otherwise null; `focus` = `confirmFocus(state)`.
  10. `plan` with `kind: "run"`: state unchanged; `run` is null (run.ts runs it itself, contract 6 last bullets).
  11. `ask`: state is the given `ask`; `focus` = `confirmFocus`. This replaces any state, including `fields` (no ask site is for an action row, see Step 3).
  12. `confirmFocus`: "back" for a destructive `confirm` and for an `ask` with `danger: true`; "primary" otherwise (P:1647-1648 and P:993: today's rule is `data-destructive` means focus Back).
  13. `confirm` event: puts a `confirm` up with `form` null (or the open form for that row), `why` as given; a second `confirm` event for a row whose step is already up returns the same state object (once per row, P:998-1005, `askedDone`).
  14. `row` event: clears `confirm` and `ask` unless `state.rowId === event.rowId`; on `fields`, the same `rowId` is no change (same object) and another `rowId` or null gives `idle` (point 2 above); `idle` stays (same object) except that `idle.suggest` is cleared unless it is for that row.
  15. `query`: a `confirm` with a `form` returns that same form object (`toBe`; the draft stays, because P:987 clears only the confirm, ask and said, never the draft); a `confirm` with `form` null, an `ask` and a `fill` go to `idle`; `fields` stays (same object).
  16. `back` order: `fill` → `idle`; then `confirm` → its `form` if not null, else `idle`; then `ask` → `idle`; on `fields` and `idle` it returns the state unchanged (Esc never closes while a step is up; closing is the ladder's job, 7.1), with `focus` null. `focus` is "field" after `back` on `fill`, `confirm` or `ask`.
  17. `suggest`. While `idle`: the suggestion is always kept, as `idle.suggest` with the event's `rowId`, `values`, `filled` and `said` (the reducer has no selected row, so it never drops one); the step's `said` is null. While `fields` is open for that `rowId`: `overlay` = the event's `values`, `filled` = the event's `filled`, the step's `said` = the event's `said`; `values` and `touched` are the same objects as before. With an empty `filled` while `fields` is open: `overlay` is `{}`, `filled` is `[]` and the step's `said` is `""`. While `fields` is open for another row, and on `confirm`, `ask`, `fill` and `snippets-editor`: the same state object.
  18. `confirmed` on `confirm`: `run` = `{ action, input, asked: true, rowId, opts }`, with `opts` = `{ asked: true }` for a normal row and `{ asked: true, undoId: id.slice(UNDO_PREFIX.length), viaBar: true }` when `rowId` starts with `UNDO_PREFIX` (P:1202, `runConfirmed`; the old call also passes `viaBar: true` for a normal row, so the caller adds it, see Step 3); the state goes to `idle`. On `ask`: `run` is null and the state goes to `idle`, because the caller runs `ask.then` (see Step 3). On any other state: unchanged, `run` null.
  19. `fill` event: `fill` state with the snippet's title, id, fields and empty values; `editor` open true: `snippets-editor`; open false: `idle`.
  20. `formRow`: `rowId` for `fields`, `confirm`, `ask`; null for `fill`, `snippets-editor`, `idle`. `formTitle`: `title` for the steps that have one; null for `idle` and `snippets-editor`.
  21. `show` for the same row on `confirm` whose `form` is null: the state stays `confirm` (`action` and `input` are the same objects as before) and its `form` is the fresh `fields` state for that row. With a non-null `form`: the form is updated as in rule 4 and `action` and `input` are still the same objects. (This is the P:1251 path: the confirm is put up for the row the same handler selects.)
  22. `show` for the same row on `ask`: the same state object (`toBe`).
  23. `show` for the same row on `fields` after the schema gained a field (first `show` with `input: { type: "object", properties: {} }`, the second with the `title` schema above): `values` now holds the new key's initial value (`""`), and what the person typed under another key, and `touched`, stay.
  24. `back` from a `confirm` whose `form` holds a typed draft returns that same form object (`toBe` the `fields` state the confirm was made from), so the draft is not lost.
  25. `plan` with `kind: "confirm"` for a row other than the open `fields` step's: `form` is null (the other row's draft is dropped; see Step 3, "Decisions").
  26. `dispatch` order: `show` then `row` for the same row, then `row` null: `fields` after the first two (same object as after `show`), `idle` after the third; a `show` for the same row after that gives fresh `values` and empty `touched` and `errors` (the reset the draft effect sends, Step 3).
  27. An event a state has no rule for returns the same state object, with `focus`, `said` and `run` null: `edit` on `idle`, `query` on `snippets-editor`, `show` on `fill`, `show` on `snippets-editor`, `confirmed` on `idle`.
  28. `show` for the row already open as `fields`, with a new `action` object and a new row title: `action` and `title` are the new ones (the full schema replaces the slim row), `rowId` is the same, and `errors` is the same object as before.
  29. A fresh `show` with `seed.values`, `seed.touched` and `seed.filled` together: all three land. After an `idle.suggest` for that row (made by a `suggest` event): `overlay` = the suggest's `values`, and `filled` = `seed.filled` when the seed has it, else the suggest's `filled` (the seed replaces it; no merge). The step's `said` is the suggest's `said` (give it a non-empty line in the test) when `filled` came from the suggest, and null when the seed's `filled` won. After an `idle.suggest` for another row: `overlay` is `{}`, `filled` is `[]` and `said` is null.
  30. A pasted row: `plan` with `kind: "confirm"` for the row id ``${PASTED_ID}1`` gives `why` = `confirmWhy(action, true)`, which ends with "This line came from outside Mini, so Mini asks before it runs."; for `action:x` it is `confirmWhy(action, false)`. The test imports `PASTED_ID` from `../palette/pasteCall` (the test only, never `forms.ts`): this pins `forms.ts`'s own copy of the string to the original.
  31. An undo row: `confirmed` on a `confirm` whose `rowId` is ``${UNDO_PREFIX}abc`` gives `run.opts` = `{ asked: true, undoId: "abc", viaBar: true }`; a normal row gives `{ asked: true }`. The test imports `UNDO_PREFIX` from `../palette/barUndo` (the test only; it loads in node): this pins `forms.ts`'s own copy of the string to the original.
  32. Cold import of `forms.ts` (head, Cold import): `it("loads as the first module of a fresh graph", async () => { vi.resetModules(); await expect(import("./forms")).resolves.toBeDefined(); }, 30_000);`, written last in the file, with `vi` imported from `vitest`. No `happy-dom` line: the graph of `forms.ts` is node-safe (Interfaces). A failure that says "Cannot access … before initialization" is an import cycle through `forms.ts`, `risk.ts` or `schema.ts`: fix the import, not the test.

- [ ] **Step 2: Run it and see it fail.** `pnpm --filter @mini/shell test src/frame/picker/forms.test.ts`. Expected: the file fails to load (no `./forms`). Do not continue until you have seen this.

- [ ] **Step 3: Implement.** Re-read each file before editing it and again after. `Palette.tsx` is about 2,000 lines: read it in ranges of at most 500 lines. Earlier tasks shift line numbers, so find each place by its name or quoted line, never by its `P:NNN` number.

  **Edit 1 (a check, not an edit): `picker/types.ts`.** Task 2 copied contract 2.5, so the `confirm` member of `FormState` (it may be written over two lines) must already end with the member `form: Extract<FormState, { kind: "fields" }> | null`. This task never edits `types.ts`: if the field is missing, or the file does not type-check, stop and tell the integrator.

  **Edit 2: `paneRun.ts`.** Cut `confirmWhy` (with its doc comment, `paneRun.ts:77-81`) from `paneRun.ts` and paste it, unchanged, into `forms.ts`, which imports `isRisky` and `riskSentence` from `./risk` for it. Put `export { confirmWhy } from "./picker/forms";` where the function was. Take `riskSentence` out of the import at `paneRun.ts:28` (the line becomes `import { isRisky } from "./palette/barRows";`; `isRisky` is still used at paneRun.ts:73, 87 and 170, and `riskSentence` has no other use there). Update the header comment at `paneRun.ts:9` to say `confirmWhy` now lives in `picker/forms.ts`. `paneRun.test.ts` (lines 69-72) must pass unedited.

  **Edit 3: write `forms.ts`.** Implement the rules in Step 1, written as a `switch (event.type)` over `state.kind`, returning `{ state, focus, said, run }` (`said` null except for `suggest`). Declare `UNDO_PREFIX = "undo:"` and `PASTED_ID = "pasted:call:"` at the top, not exported, with a one-line comment that they copy the strings of two lab modules (kept out of the base chunk; Interfaces names them) and that tests 30 and 31 pin them. An event with no rule for the current state returns the same state object with `focus`, `said` and `run` null (test 27). Imports: `import type { ActionInfo } from "@mini/types";`, and from `./types` only the type names the code of `forms.ts` really uses, as `import type { ... }` (the Consumes list above names every type the contract declares for this task; the reducer reads `event.row`, `event.seed` and the events and state types and builds `run.opts` as a literal, so a literal implementer may need `RunAgain`, `FormSeed`, `RunOpts` and `PaletteItem` only if its own code names them). An unused import raises Biome's `noUnusedImports`, and a value import of a type raises `useImportType`; both are rules in the "Starting point" lint baseline, so after the last edit `pnpm lint` must show no rise in either (Step 5.2). Decisions the contract leaves open (made here so the engineer does not have to):
  - `show` values = `{ ...initialValues(schemaToFields(action.input)), ...seed?.values }`. On the same row (rules 4, 23 and 28) the merge is `{ ...initial, ...state.values, ...seed?.values }`, with `action` and `title` replaced by the new ones; `touched` and `errors` are unchanged there, and `seed.touched` is read only by a fresh `show`. A fresh `show` has `errors` `{}`, `touched` = `new Set(seed?.touched)`, `overlay` = `idle.suggest.values` when `idle.suggest.rowId` is the row (else `{}`), `filled` = `seed.filled`, else `idle.suggest.filled` for that row, else `[]` (test 29), and the step's `said` = `idle.suggest.said` when `filled` was taken from that suggest, else null (`fields` has no slot for the line, so it leaves through the step, and goes with the `filled` it describes; test 29). `seed.alwaysConfirm` is not read by the reducer (the state has no slot for it); `run.ts` (a later task) reads it when it calls `planRun` with `pasted: true`.
  - `show` on a `confirm` or `ask` step: for the same row, rules 21 and 22. For another row, the step is replaced by `fields` (rule 5). This is what the old palette did: the draft reset on every `cur?.id` change (the effect with the `setValues(pastedForm ?` line, P:954-958 today) and the row effect put the old row's step away (the effect that starts `useEffect(() => { setConfirm((c) =>`, P:986 today).
  - `plan` `confirm` → `form`: the open `fields` state if its `rowId` equals the plan's `rowId`; the `form` of a `confirm` already up for that row; otherwise null. A plan for another row drops the open draft. This is accepted: today the draft is reset as soon as `cur` changes (the `setValues(pastedForm ?` effect), and the only site that plans for a row that is not `cur` is the selection handler's `runWith(a, fs, initialValues(fs), { fromList: true })` line, which selects that row in the same handler (its `setSel(i)` line just above; action row ids are `action:${a.id}`, so the `rowId` built in `runWith` is the row's own id). `runOnceFull` also plans without an `itemId`; its callers are the same handler (same `setSel`) and `run(item)`, reached from a row click, which calls `setSel` first. (All of these are P:1178-1251 and P:1342 today.)
  - `suggest` `said` goes into `FormStep.said` while a form is open, and into `idle.suggest.said` while idle (test 17), and a fresh `show` for that row passes it on (test 29); the view shows it. `Palette.tsx` sends no `suggest` in this task.
  - `plan` `why` uses `confirmWhy(action, rowId.startsWith(PASTED_ID))`, exactly as the old view did in the `{confirm?.itemId === cur.id ? (` block; the `confirm` event takes `why` from the caller.
  - `focus` is "first-field" for `show` and `plan` errors, "primary"/"back" from `confirmFocus` for steps that appear, "field" for `back`, and null for everything else. Which of these `dispatchForm` acts on is fixed in Edit 4 (not all of them).
  - Return the same state object when nothing changes (tests 7, 8, 10, 13, 14, 16, 22, 26 use `toBe`).

  **Edit 4: `Palette.tsx`.** The old palette becomes a caller of the reducer.

  *State and the helper.* Where the three draft `useState`s were (the line `const [draftValues, setValues] = useState<FormValues>({});` and the two after it, P:391-393), declare `const [form, setForm] = useState<FormState>(idleForm);` and `const formRef = useRef<FormState>(idleForm);` (it always holds the latest state, so two events in one tick compose). Put `const NO_VALUES: FormValues = {}`, `const NO_TOUCHED: ReadonlySet<string> = new Set()` and `const NO_ERRORS: Readonly<Record<string, string>> = {}` beside the line `const NO_ANSWERS: BarAnswer[] = [];` (P:137 today). Add `import { formReduce, idleForm } from "./picker/forms";`. Task 7 already added one `import type { PaletteScope, Place } from "./picker/types";` line, so do not add a second import line from that module: extend that line to `import type { FormEvent, FormState, FormStep, PaletteScope, Place, RunAgain } from "./picker/types";` (if no such line is there yet, add one with the four names `FormEvent`, `FormState`, `FormStep`, `RunAgain`). No import is removed: `FormValues` (the `runWith` signature and `NO_VALUES`), `initialValues` and `seededValues` (the effect that starts `setValues(pastedForm ?` and the pane-fill memo below it), `schemaToFields` and `confirmWhy` (imported from `./paneRun`) are all still used. Right after the line `const [said, setSaid] = useState("");` (P:587 today; the helper calls `setSaid`) define one helper `dispatchForm(event: FormEvent, { focus = true }: { focus?: boolean } = {}): FormStep`. It calls `formReduce(formRef.current, event)`, stores `step.state` in both `formRef` and `setForm`, calls `setSaid(step.said)` if `step.said` is not null, and returns `step`. Focus: `dispatchForm` acts on one target only: when `focus` is true and `step.focus === "field"` it calls `input.current?.focus()` (the search box, as the old `Back` buttons and the `confirm` and `ask` branches of `escape.current` did). It never acts on `"first-field"`: `runWith` does that itself, only when `opts.fromList` (the old `if (plan.kind === "errors")` line of `runWith`). `show` never moves focus in pane mode. It never acts on `"primary"` or `"back"`: the existing focus effect on the confirm box (the effect that ends `}, [confirm, ask]);`) does that, reading `data-destructive` as today.

  *Derived values, so the JSX keeps its names.* All derived objects must be stable between renders, because two effects depend on their identity (the focus effect, the one that ends `}, [confirm, ask]);`, depends on `[confirm, ask]`, and `pastedAsk` (the line `const pastedAsk =`) is the dependency of the effect that calls `probeDash`; a new object per render would steal focus back to the confirm button on every render and call `probeDash` on every render).
  - `const open = form.kind === "fields" ? form : form.kind === "confirm" ? form.form : null;` and `draftValues`, `touchedFields`, `errors` are `open?.values ?? NO_VALUES`, `open?.touched ?? NO_TOUCHED`, `open?.errors ?? NO_ERRORS`, where the three are the module-level constants `NO_VALUES`, `NO_TOUCHED` and `NO_ERRORS` declared above (`{}`, `new Set()`, `{}`), so `values` (the memo `const values = useMemo(`) and the memo deps keep a stable identity. If `typecheck` complains about `Readonly`/`ReadonlySet` against `applyPaneFill`'s or `FieldInput`'s parameter types, widen those parameter types; do not cast.
  - `const confirmStep = form.kind === "confirm" ? form : null; const confirm = useMemo(() => (confirmStep ? { itemId: confirmStep.rowId, action: confirmStep.action, input: confirmStep.input } : null), [confirmStep?.rowId, confirmStep?.action, confirmStep?.input]);` The keys are the three members, not `form`, because a `show` that refreshes `confirm.form` makes a new state object and must not re-run the focus effect. `pastedWhere` and `pastedAsk` (the lines `const pastedWhere =` and `const pastedAsk =`) keep their code and read this `confirm`; `pastedAsk` is `confirm` itself, so it is stable too.
  - `const askStep = form.kind === "ask" ? form : null; const ask = useMemo(() => (askStep ? { itemId: askStep.rowId, sentence: askStep.sentence, label: askStep.label, danger: askStep.danger, question: askStep.question, name: askStep.name, then: askStep.then } : null), [askStep]);`
  - Everything else that reads `confirm` or `ask` keeps working through these names: `performConfirmed`; the line `const asking = !!cur &&`; the `{confirm?.itemId === cur.id ? (` block of the action detail; the `{ask?.itemId === cur.id && (` block; the verb-answer block that starts at `const u = barOn ? undoOfItem(cur) : null;` (its `const asking = confirm?.itemId === cur.id;` line); and the footer line that holds `<Kbd>esc</Kbd>`.

  Then replace these, found by anchor, and delete the old state lines once nothing reads them:

  | Old (anchor) | Becomes |
  |---|---|
  | `const [draftValues, setValues] = useState<FormValues>({});`, `const [touchedFields, ...`, `const [errors, setErrors] = ...` (three adjacent lines, P:391-393 today) | `form` and `formRef` (declared there, see "State and the helper") and the three derived consts above |
  | `const [confirm, setConfirm] = useState<{ itemId` (P:576 today) | the derived `confirm` above |
  | `const [ask, setAsk] = useState<{ itemId` (P:582 today) | the derived `ask` above |
  | `useEffect(() => { setValues(pastedForm ? ... }` (the effect with that `setValues(pastedForm ?` line), deps `[cur?.id, fetched !== null, pastedForm]` | the same deps, and the body: `if (cur?.kind !== "action") return;` (a row that is not an action row sends no `show`; the `row` effect below closes a draft that belongs to another row), then `if (formRef.current.kind === "fields") dispatchForm({ type: "row", rowId: null });`, then `dispatchForm({ type: "show", row: cur, action: cur.data as ActionInfo, seed: pastedForm ? { values: pastedForm.values } : wordsSeedOf })`. The `row` with a null id closes an open draft, so the `show` after it starts again from fresh `values` and empty `touched` and `errors`: that is what the old three setters did when the pasted line, the row or `fetched` changed. It is sent only while `fields` is open: a `confirm` or `ask` that is up for the row stays (the selection handler that holds the line `if (isPastedRow(it.id) || it.id === PASTED_MISS_ID) return;` puts a confirm up for the row it selects, through `runWith`, in the same handler, and rule 21 gives that confirm its fresh form). `wordsSeedOf` is declared as a plain `const` (not a hook) on the line right after the `const wordsNow = useMemo(...)` statement, above the draft-reset effect and the effects below it that read it: `const wordsSeedOf = wordsNow ? { values: seededValues({}, wordsNow), filled: [wordsNow.key, ...(wordsNow.also ? [wordsNow.also.key] : [])] } : undefined;`; the old effect seeded the words text through `seededValues(initialValues(fields), wordsNow)`, so dropping the seed would lose the text on a change to another words row whose key and text are the same. A slim row has no schema (see the comment in `runHit` that starts `// A slim row has no input schema`): when `fetched` flips the effect runs again and the draft restarts with the full schema's initial values |
  | the two effects that read `wordsNow` and call `setValues` (the two directly after the `const wordsNow = useMemo(` line and its comments; P:959-965 today) | one effect with deps `[wordsNow?.key, wordsNow?.text, wordsNow?.also?.key, wordsNow?.also?.text]`: `if (wordsNow && cur?.kind === "action") dispatchForm({ type: "show", row: cur, action: cur.data as ActionInfo, seed: wordsSeedOf })`. On the open row `show` overwrites the keys the seed names and nothing else (rule 4), touched or not, which is what the two old effects did: each set its words field unless it already held the text |
  | `useEffect(() => { setConfirm((c) => ...; setAsk(...) }, [cur?.id])` and the `[q]` one, which starts `useEffect(() => { setConfirm(null); setAsk(null); setSaid("")` (the two lines just before the focus effect) | `dispatchForm({ type: "row", rowId: cur?.id ?? null })` and `dispatchForm({ type: "query" })`; the `setSaid("")`, `setRefusedLong(false)`, `setRowMenu(null)` in the `[q]` effect stay. Call these two with `{ focus: false }` (they return no focus target anyway) |
  | the focus effect that ends `}, [confirm, ask]);` | stays unchanged; it reads the derived (stable) `confirm` and `ask`, which still mount `confirmBox` |
  | the asked undo (the effect after the line `const askedDone = useRef<string | null>(null);`, whose line `if (u) { setSel(0); setConfirm({ itemId: askedRow.id, ...` is the first call, and `setConfirm({ itemId: row.id, ...` in `runUndo` the second; P:1004 and P:1228 today) | `dispatchForm({ type: "confirm", rowId, action: u.action, input: u.undo.input, destructive: u.action.sideEffect === "destructive", why: confirmWhy(u.action) })`, with `rowId` = `askedRow.id` in the first and `row.id` in the second. (The old view computed `why` at render, in the `{confirm?.itemId === cur.id ? (` block, as `confirmWhy(a, isPastedRow(confirm.itemId))`; an undo row is not a pasted row, so `confirmWhy(u.action)` is the same text.) |
  | `setSeedSel(null); setConfirm(null); setQ(text); setSel(0);` (the `SEL_FIND_ID` branch) and the `setConfirm(null);` line between `setSel(0);` and the line `setSaid(`The bar is now on` in `moveBar` (P:1473-1475 today) | replace `setConfirm(null)` with `if (formRef.current.kind === "confirm") dispatchForm({ type: "back" }, { focus: false });`. `back` puts a confirm away and shows its form again, exactly as `setConfirm(null)` did (the draft stays); the old code did not focus the search box at either place, so `focus: false` keeps that. The guard means an open `ask` is never touched, as today (`back` would also clear it) |
  | `escape.current` (the arrow function that starts `escape.current = () => {`) | keep the `filling` branch first and unchanged (`if (filling) { setFilling(null); input.current?.focus(); return; }`). Then replace the two branches that start `if (confirm) { setConfirm(null);` and `if (ask) { setAsk(null);` with `if (form.kind === "confirm" \|\| form.kind === "ask") { dispatchForm({ type: "back" }); return; }`; the `"field"` focus that `back` returns is what keeps the old `input.current?.focus()` (so do not call it a second time). The `barOn && q` and `close()` lines stay |
  | `runWith`'s two lines (the `if (plan.kind === "errors") { setErrors(plan.errors);` line and the `if (plan.kind === "confirm") { setConfirm({` line) | `const step = dispatchForm({ type: "plan", plan, rowId: opts.pastedId ?? opts.itemId ?? \`action:${a.id}\`, action: a });` then `if (plan.kind === "errors") { if (opts.fromList) firstField.current?.focus(); return; }` and `if (plan.kind === "confirm") return;` (`step` is only needed if you want the focus value; `runWith` itself acts only on `"first-field"`, and only when `opts.fromList`) |
  | the four `setAsk({ itemId, sentence ... go })` calls (the one in `runHit` that starts `const act = a; setAsk({`, and the ones whose `sentence:` is `own.line`, `commandAskSentence(item)` and `riskSentence(d.action)`) | `dispatchForm({ type: "ask", ask: { kind: "ask", title, rowId, sentence, label, danger, question, name, then } })`. Keep each call's old `sentence`, `label` and `danger`; `rowId` is the old `itemId`; leave `name` out where the old call had none. The two members the old state lacked: the `own.line` call has `title: item.title`, `name: item.title`, `question: true` (the only `question: true`) and `then: { op: "row", item, opts }`; the `commandAskSentence(item)` call and the `riskSentence(d.action)` call have `title: item.title`, `question: false` and `then: { op: "row", item, opts }`; the `runHit` call has `title: cur.title`, `question: false` and `then: { op: "action", actionId: act.id, input: payload, viaBar: true }`. (The `riskSentence(d.action)` call is in the `case "verb"` branch of `run`.) None of the four is for an action row: the first two are for a view/command row (`run(item)`), the `riskSentence(d.action)` one is a `verb` row, and the `runHit` one is `runHit`'s `cur` (a hit). So `ask` never replaces an open form that is on screen |
  | `runConfirmed` (the arrow function that starts `const runConfirmed = () => {`) | keep the first lines in this order: `const c = confirm; if (!c) return;`, then the `tooLong(...)` check (the line `if (tooLong({ kind: "action", actionId: c.action.id`: the step stays up when the text is too long, so `confirmed` must be dispatched after it). Then `const r = dispatchForm({ type: "confirmed" }).run; if (!r) return;` and the old body with `r.action`, `r.input`, and `{ ...r.opts, viaBar: true }` (the old call passed `viaBar: true` for a normal row; the undo case already has it). `isPastedRow(c.itemId)` in the `if (isPastedRow(c.itemId)) {` line becomes `isPastedRow(r.rowId)`, and the `showPastedHand` call keeps using `r.action` and `r.input` |
  | the `ask` Run button (`const go = ask.go; setAsk(null); go();`) | `const then = ask.then; dispatchForm({ type: "confirmed" }); runAgain(then);` (read `then` before the dispatch; rule 18 puts the state at `idle` with `run` null) |
  | `onChange` of `FieldInput` (the one in the `fields.map((f) => (` block, whose body starts `setConfirm(null);`; the other `onChange={(v) => {` in the file is the scope tabs' and is not touched) | `dispatchForm({ type: "edit", key: f.key, value: v })`, with `{ focus: false }`; it replaces `setConfirm(null)`, `setTouchedFields`, `setValues` and `setErrors`. If the confirm was up (`confirm.form` is the open form), the edit lands in that form, as in rule 7 |
  | the three `Back` buttons (`class="pal-back"`) whose `onClick` is `{ setConfirm(null); input.current?.focus(); }` (twice: the action confirm box and the undo confirm box) or `{ setAsk(null); input.current?.focus(); }` (once: the `ask` fieldset) | `dispatchForm({ type: "back" })` (its `"field"` focus replaces the `input.current?.focus()` the buttons had) |

  *`runHit`, `goAction` and `runAgain`.* In `runHit` (the arrow function that starts `const runHit = async`):
  - Lift the lines from `let a = actions.find((x) => x.id === actionId);` to the `if (!a) { toast("No app provides that action."` line (the `actions.find`, and the wait for the host's full row when `fetched === null`, with its `failToast` and its "No app provides that action." toast) into `findFullAction(actionId: string): Promise<ActionInfo | undefined>`, placed next to `runHit`. The lifted lines keep their text, but every bare `return;` in them becomes `return undefined;` (the `if (!a)` line, the one in `catch`, the `if (!mounted.current)` line and the one after the "No app provides that action." toast), and the function ends with `return a;`. So the body is: `let a = actions.find((x) => x.id === actionId); if (!a) return undefined; if (fetched === null) { const slim = a; try { a = (await (fullList.current ?? api.actions())).find((x) => x.appId === slim.appId && x.id === slim.id); } catch (e) { if (mounted.current) failToast(e); return undefined; } if (!mounted.current) return undefined; if (!a) { toast("No app provides that action.", { icon: "warn" }); return undefined; } } return a;`.
  - Lift the body of `go` (the `const go = (asked: boolean) => {` arrow function) into `goAction(a: ActionInfo, payload: Record<string, unknown>, asked: boolean)`: the `tooLong(...)` check, `close()`, the standalone `dispatchPalettePayload(...)` branch, then `runAction`. It always passes `viaBar: true`, as `go` did.
  - `runHit`: `const a = await findFullAction(actionId); if (!a) return;`, `const payload = inputFn(a);`, then `goAction(a, payload, false)` for a run that needs no ask; at the line `if (isRisky(a) && cur) { const act = a; setAsk({` the `ask` dispatch from the table above, with `act` as before.
  - `runAgain(then: RunAgain)`, written once next to `run`. `"row"`: `run(then.item, { ...then.opts, asked: true })`. `"action"`: `const a = await findFullAction(then.actionId); if (a) goAction(a, then.input, true);` (so it waits for the full list when `fetched === null`, exactly as `runHit` does). `"plugin"`: not reachable from the old palette; leave it `return`.

  Not in this task: `filling`, `editingSnippet`, `snippetTitle` (declared together, P:375-379 today) keep their `useState`s; the snippet `fill` state is never entered from `Palette.tsx` in this task (so the `form` state is never `fill` or `snippets-editor` there). The `fill` and `editor` events exist and are tested, but the snippet view keeps calling its own setters until the sheet's task. `refusedLong` and `said` stay in `Palette.tsx` (`said` is also set at about 25 other places). `formMode` stays `"pane"`; do not add the flag here.

  **Renames and moves.** `draftValues`, `touchedFields`, `errors`, `confirm`, `ask`, `setConfirm`, `setAsk`, `setValues`, `setTouchedFields`, `setErrors` are local to the `Palette()` function (the one declared `export function Palette`). Other files use some of the same local names for unrelated state (`frame/EnvironmentMenu.tsx`, `frame/palette/SnippetFill.tsx`, `pages/settings/*`, `pages/library/AppSettings.tsx` and more); they are not the palette and need no edit. Run these as separate searches, each from the old name's point of view:
  1. Direct references: `grep -nw 'setConfirm\|setAsk\|setValues\|setTouchedFields\|setErrors' ui/shell/src/frame/Palette.tsx` (32 lines today; it must print nothing after, unless a hit is a different state that happens to have that name: check its declaration).
  2. Type references: `grep -n 'FormValues\|ActionInfo\|FormState\|RunAgain' ui/shell/src/frame/Palette.tsx`: `FormValues` stays imported (the `runWith` signature and `NO_VALUES`). Also `grep -n 'initialValues\|seededValues\|schemaToFields' ui/shell/src/frame/Palette.tsx`: all three are still used (`initialValues` in the pane-fill memo, in `runOnceFull` and in the selection handler; `seededValues` in the pane-fill memo and `wordsSeedOf`; `schemaToFields` in `callOf`, in the `fields` memo, in `runOnceFull`, in the selection handler and in the row's `onClick`) and stay imported; this task removes no import.
  3. String literals: `grep -rn '"confirm"\|"ask"\|"pal-confirm\|pal-ask' ui/shell/src --include='*.ts' --include='*.tsx'` (tests select by class and `aria-label`, not by state names; no change expected). Hits in `paneRun.ts` (`RunPlan`) and `PhoneShell.tsx` (its own view state) are unrelated.
  4. Dynamic and static importers of the module: `grep -rn 'frame/Palette"\|/Palette")' ui/shell/src --include='*.ts' --include='*.tsx'`. This finds `App.tsx:21`, `main.tsx:168`, `frame/FrameOverlays.tsx:51`, `palettePrefetch.ui.test.ts`, `pages/settings/trustLedgerKeyboard.ui.test.ts:12`, `frame/paletteModK.ui.test.ts`, `frame/palette.actions.ui.test.ts` and `frame/palette.actionSource.ui.test.ts`. `pages/settings/PalettePins.tsx` is not among them: task 3 repointed its dynamic import to `frame/picker/items`. None of the hits uses a moved name, so no edit follows. Also `grep -rn 'confirmWhy' ui/shell/src --include='*.ts' --include='*.tsx'`: importers are `Palette.tsx:30`, `PhoneShell.tsx:27` and `paneRun.test.ts:13`, all from `./paneRun`, which still exports it.
  5. Re-exports: `grep -n '^export' ui/shell/src/frame/Palette.tsx` (unchanged; this task adds none).
  6. Tests and mocks: 54 test files mention `Palette` and `confirm` or `ask`, so do not run them all while working: run only the files named in Files (Step 4). Step 5.4 runs the whole package. If one of the named files needs an edit, the reducer is wrong; fix the reducer.

- [ ] **Step 4: Run the new test and see it pass.** `pnpm --filter @mini/shell test src/frame/picker/forms.test.ts`. Expected: all 32 tests green, the cold-import test included (read the `Test Files` and `Tests` counts: a mistyped path also exits 0). If it stops with `window is not defined`, something in the import chain of `forms.ts` is not node-safe: find the import and fix it; do not add a DOM header to `forms.test.ts`. Then run the two phase 9 files, the five existing palette tests and `paneRun.test.ts` from Files the same way. Expected: green, with zero edits to them. If one is flaky, run it alone once more before you change anything.

- [ ] **Step 5: Verify the phase.** From the repo root:
  1. `pnpm typecheck`. Passing: exit code 0, no errors.
  2. `pnpm lint`. It exits 1 on this tree before any edit, so exit 0 is not the pass condition (head, Verify). Passing: against the output saved in Step 1, no rule's count rises and no rule appears that was not there. Deleting five `useState`s (and adding one) may lower a count: a fall is fine and goes in the hand-over with both numbers. A rise or a new rule is an edit mistake: fix it.
  3. `pnpm lint:style`. Passing: exit 0 with no change to `tools/lint-style-baseline.json`. This task adds no `pal-` class and no style.
  4. `pnpm --filter @mini/shell test`. Passing: the same known failures as the run in Step 1 and the head's Starting point (the one failing file `src/importOrder.ui.test.ts`, with its 3 unhandled `ReferenceError: document is not defined` errors from `src/frame/paneSettle.ts`), no other file or error, `Test Files` equal to the total you wrote down in Step 1 plus 1 (`forms.test.ts`), and `Tests` passed equal to the number you wrote down plus 32 (this task's own tests). Task 9's two files are already in the figures from Step 1.
  5. Phase-specific: `grep -c 'useState' ui/shell/src/frame/Palette.tsx` counts lines, the import line included. Compare it with the count you recorded in Step 1, before any edit. Five `useState`s go (`draftValues`, `touchedFields`, `errors`, `confirm`, `ask`: the three adjacent lines `const [draftValues, setValues]`, `const [touchedFields, setTouchedFields]`, `const [errors, setErrors]`, then `const [confirm, setConfirm]` and `const [ask, setAsk]`) and one is added (`form`), so the count after is the count from Step 1 minus 4. Earlier tasks change the count (task 8 replaces the `cross` `useState` with a `useMemo`), so do not compare with a fixed number. Record the before and after numbers in the handover. `grep -n 'setConfirm\|setAsk' ui/shell/src/frame/Palette.tsx` must print nothing.

- [ ] **Step 6: Hand over to the integrator.** List: `ui/shell/src/frame/picker/forms.ts` (new), `ui/shell/src/frame/picker/forms.test.ts` (new), `ui/shell/src/frame/paneRun.ts`, `ui/shell/src/frame/Palette.tsx`, and any lint rule whose count fell (rule, old number, new number). Say, in this order: (1) `confirm.form`, the `row` close of a `fields` step and the move of `confirmWhy` match contract 2.5 and 6 and what the reducer does (say if not); (2) `Palette.tsx` adds `viaBar: true` to a normal row's `confirmed` opts, as contract 6 says; (3) the `useState` counts before and after (Step 5.5). Suggested commit message: `Picker: move the form and confirm rules into formReduce; the old palette calls it`. Agents run no git commands in this repo.

### Task 13: Move the place tree

**Files: four written, plus one read-only, under the five-file limit.**
1. `ui/shell/src/frame/picker/placeLabels.ts` (new, a leaf: it holds `PLACE_LABELS` only, so that `items.ts` need not import `places.ts`; see "Import layering")
2. `ui/shell/src/frame/picker/places.ts` (new)
3. `ui/shell/src/frame/picker/places.test.ts` (new)
4. `ui/shell/src/frame/picker/items.ts` (add one function)
5. `ui/shell/src/frame/Palette.tsx` is **read only**. The roadmap lists it, but no edit to it keeps behaviour unchanged (reason in "What the old palette does today"). Do not edit it. Your check is that its hash is the same in step 5 as in step 1.

**Depends on:** tasks 2, 3 and 7. `picker/types.ts` (`Place`, `CorePlace`, `PaletteScope`, `FormState`, `PickerPlugin`, `PlugCtx`, `PluginId`), `picker/items.ts` and `picker/rankPool.ts` (exports `scopeOf`) must already exist. If one is missing, stop and tell the integrator. Order inside this task: `placeLabels.ts`, then `places.ts` and its test, then `items.ts`.

**Goal:** the place tree becomes plain data and pure functions: chip text, parent, Esc ladder, Esc label and the eight "step into" rows. Nothing calls them yet. The old palette keeps today's Esc until the cut-over (contract 12.2).

#### What the old palette does today (checked in code)

Anchors are text to search for, because line numbers shift.
- `Palette.tsx:370` `useState<PaletteScope>("all")` is today's one scope. Anchor: `const [scope, setScope]`.
- `Palette.tsx:115-125` `const SCOPES` has nine tab labels: All, Actions, Apps, Views, Settings, **Clipboard**, Windows, Snippets, Emoji. Tests click the tab by the word "Clipboard" (`palette.clipboard.ui.test.ts:41`). The new chip says "Clipboard history" (contract 7), so the old tabs cannot reuse `PLACE_LABELS`. This is why `Palette.tsx` gets no edit.
- `Palette.tsx:1014-1022` anchor `escape.current = () => {`. Today's Esc: `filling` goes back; then `confirm`; then `ask`; then `barOn && q` clears the text; else `close()`. A scope tab or the workspace-only search never gets an Esc rung today, so Esc closes the palette from them. Task 12 has already replaced the `confirm` and `ask` branches of `escape.current` with one branch on `form.kind === "confirm" || form.kind === "ask"` (the footer keeps reading `confirm` through a derived name), so search by the anchors only; the order of the rungs (filling, confirm or ask, bar text, close) is unchanged.
- `Palette.tsx:2056` anchor `<Kbd>esc</Kbd>`. Footer word today: `barOn && (confirm || q) ? (confirm ? "back" : "clear") : "close"`.
- `Palette.tsx:1360` `if (d.command === "openApps")` sets scope "apps" and clears the text. `:1362` `workspaceSearch` sets `paletteScoped.value = true`. Workspace-only search is the `workspace` place.
- Checked: `Palette.tsx` has no "This workspace" string, so that chip wording is new. "Clipboard history" already exists elsewhere (`state/rank.ts` kind title, `palette.clipboard.ui.test.ts`, privacy settings files). The `PLACE_LABELS` strings are only data until the cut-over; nothing reads them yet.

#### Import layering
`placeItems` lives in `items.ts` (contract section 3) and needs the labels. `places.ts` re-exports `scopeOf` from `rankPool.ts`, and `rankPool.ts` imports `./items` (task 7: `topItems`, `crossItems`, `verbItems`). If `items.ts` imported `./places` there would be a runtime cycle `items → places → rankPool → items`. So `PLACE_LABELS` is defined in the leaf `picker/placeLabels.ts` (it imports only the type `CorePlace` from `./types`). `items.ts` imports it from `./placeLabels`. `places.ts` imports and re-exports it (step 3), so every importer that follows contract 7 (`import { PLACE_LABELS } from "./places"`) still works.

#### Contract this task implements
Contract sections 7 and 7.1 and, in section 3, `placeItems`. The code below is the whole interface.

#### Steps

- [ ] **Step 1: Read first.** Read `picker/types.ts`, the exports of `picker/rankPool.ts`, and `picker/items.ts` (at most 500 lines per read, re-read before each edit). Confirm these names exist: `Place`, `CorePlace`, `FormState` (kinds `idle`, `fields`, `confirm`, `ask`, `fill`, `snippets-editor`), `PickerPlugin`, `PlugCtx`, `PluginId`, `PluginPlace`, `scopeOf`. Also read `Palette.tsx` at the five anchors above (`:370`, `:115-125`, `:1014-1022`, `:1360-1362`, `:2056`). Then run `shasum -a 256 ui/shell/src/frame/Palette.tsx` from the repo root and write the hash down. Also run `pnpm lint` (it exits 1 on this tree before any edit, which is not your fault) and write down its per-rule lines (`rule: baseline X, now Y`) and its summary line. Step 5 needs both.

- [ ] **Step 2: Write the failing tests** in `picker/places.test.ts` (file name ends `.test.ts`, as `include: ["src/**/*.test.ts"]` at `ui/shell/vite.config.ts:143` needs). First line `// @vitest-environment happy-dom`, as `items.test.ts` has: the default environment is `"node"` (`vite.config.ts:140`), and `places.ts` loads `rankPool.ts`, which loads `items.ts`, which reads the shell store, so a node load of the whole chain is not checked. Imports (only what the file uses, or lint fails): `describe`, `expect`, `it`, `vi` from `vitest`; the types `FormState`, `PickerPlugin`, `Place`, `PlugCtx` from `./types` (not `PluginId`: no test value needs that annotation); `PLACE_LABELS as LEAF_LABELS` from `./placeLabels`; `PLACE_LABELS`, `TOP`, `chipOf`, `escLabel`, `escStep`, `parentOf` from `./places`; `placeItems` from `./items`. Build the stub values with casts: `const ctx = {} as PlugCtx`; `{ kind: "confirm" } as FormState` (and so on, as `barWords.test.ts` casts an `ActionInfo`). A stub plug-in is a `{ id: "recall", ... } as unknown as PickerPlugin`; a `plugin: "recall"` literal inside a `Place` takes its type from the context, so write no `PluginId` annotation. Every stub function needs explicitly typed parameters, because the `as unknown as` cast gives them no contextual type and `strict` turns an untyped parameter into a type error: write `place: vi.fn((id: string) => ({ label: "Clue " + id }))`, never `(id) => ...`. Tests, each one a table row or `it`:
  1. `chipOf`: top is `null`; each of the eight core scopes gives the wording in `PLACE_LABELS` (actions "Actions", apps "Apps", views "Views", settings "Settings", clipboard "Clipboard history", windows "Windows", snippets "Snippets", emoji "Emoji"); workspace gives "This workspace"; a plug-in place gives `label` of what that plug-in's `place(id, ctx, snap)` returns. Plug-in case: the stub is the `vi.fn` above on the `recall` stub, `snap = { n: 1 }`, and `chipOf({ kind: "plugin", plugin: "recall", id: "c1" }, [stub], ctx, { recall: snap })` returns "Clue c1" with `place` called once with `"c1"`, the same `ctx` object and the same `snap` object (compare the call's arguments with `toBe`); with `snaps = {}` the third argument is `undefined`. Three null cases, each with its own stub: the list is empty; the listed plug-in has no `place` (`{ id: "recall" }`); its `place` is `vi.fn(() => null)`.
  2. `parentOf`: top, every scope and workspace return the `TOP` constant itself (`toBe(TOP)`); a plug-in place with `from` returns that same `from` object (`toBe`); one without `from` returns `TOP` itself.
  3. `escStep`, one row per line (`menu` is `null` unless the row says `{}`; "top" is `TOP`; "scope" is `{ kind: "scope", scope: "apps" }`; "clue" is a plug-in place):

     | menu | form kind | place | escClearsText | query | `escStep` |
     |---|---|---|---|---|---|
     | `{}` | `confirm` | scope | true | "x" | `menu` |
     | null | `fill`, `confirm`, `ask` (one row each) | top | false | "" | `form` |
     | null | `confirm` | scope | true | "x" | `form` (a form step comes before the place and text rungs) |
     | null | `idle` | scope, workspace, clue (one row each) | false | "" | `place` |
     | null | `idle` | scope, workspace, clue (one row each) | true | "x" | `place` (the place steps back before the typed text clears) |
     | null | `idle` | scope, workspace (one row each) | true | "" | `place` |
     | null | `idle` | scope | false | "x" | `place` (the place rung comes before the text rung, whatever the flag) |
     | null | `fields` | top | true | "x" | `text` (`fields` has no rung of its own, contract 7.1) |
     | null | `snippets-editor` | top | false | "x" | `close` (no rung of its own) |
     | null | `idle` | top | true | "x" | `text` |
     | null | `idle` | top | true | "" | `close` |
     | null | `idle` | top | false | "abc" | `close` |
  4. `escStep` where the form step and the text rung meet, today's behaviour kept on purpose: `fill` at top with `escClearsText: true` and query "x" gives `form`, not `text`.
  5. `escLabel`, same row layout:

     | menu | form kind | place | escClearsText | query | `escLabel` |
     |---|---|---|---|---|---|
     | `{}` | `idle` | top | false | "" | "back" |
     | null | `idle` | scope | false | "" | "back" |
     | null | `confirm` | scope | true | "x" | "back" (a non-top place says "back" whatever the form) |
     | null | `idle` | scope | true | "x" | "back" (Esc steps back out of the place before it clears the text) |
     | null | `idle` | scope | false | "x" | "back" |
     | null | `confirm` | top | true | "" | "back" |
     | null | `confirm` | top | false | "x" | "close" (confirm with the bar off says close) |
     | null | `fill` | top | true | "x" | "clear" (today's `:2056` word, though `escStep` is `form`) |
     | null | `ask` | top | true | "" | "close" |
     | null | `idle` | top | true | "x" | "clear" |
     | null | `idle` | top | true | "" | "close" |
     | null | `idle` | top | false | "x" | "close" |
  6. `placeItems("")` is `[]`; `placeItems("clip")` is one row; `placeItems("history")` is the same clipboard row (second word); `placeItems("  APPS ")` is the apps row; `placeItems("zzz")` is `[]`. Every row: `kind: "view"`, `id: "place:<scope>"`, `title` equals `PLACE_LABELS[scope]`, `data` deep-equals `{ place: { kind: "scope", scope } }`. `placeItems("a")` returns exactly the rows Actions then Apps, in that order (the order of `PLACE_LABELS`; "Clipboard history" has no word starting with "a"); `placeItems("s")` returns Settings then Snippets; `placeItems("e")` returns only Emoji. There is never a workspace row: `placeItems("this")` and `placeItems("work")` are `[]` (the workspace has its own entry, not a `PLACE_LABELS` key). Also: `PLACE_LABELS` has exactly eight keys, and `PLACE_LABELS` imported from `./places` is the same object (`toBe`) as `LEAF_LABELS` from `./placeLabels`.
  7. Cold first import, one test per new module, in this file (never a new test file; the `happy-dom` first line is already there and `places.ts`'s graph needs it). Two tests, `loads picker/placeLabels.ts cold` and `loads picker/places.ts cold`, each of this form with its own module path and a timeout of `30_000` as the `it` third argument: `vi.resetModules(); await expect(import("./placeLabels")).resolves.toBeDefined();` (and `import("./places")` in the other). `import("./places")` loads `places.ts` first in a fresh graph (`places → rankPool → items → placeLabels`), so it proves that `items.ts` importing the leaf makes no cycle. A failure that names a file and says "Cannot access … before initialization" is an import cycle in the new files: fix its cause (for example an `items.ts` import of `./places`), never the test.
  Run the file. It must fail because `places.ts` does not exist.

- [ ] **Step 3a: Write `picker/placeLabels.ts`**: `import type { CorePlace } from "./types";` and `export const PLACE_LABELS: Readonly<Record<CorePlace, string>>` with the eight words of test 1, in the key order actions, apps, views, settings, clipboard, windows, snippets, emoji. Nothing else; no other import.

- [ ] **Step 3: Write `picker/places.ts`** with this interface (it is the contract's; `PLACE_LABELS` is defined in `./placeLabels` and only re-exported here, see "Import layering"):
  ```ts
  import type { FormState, PickerPlugin, PlugCtx, PluginId, Place } from "./types";
  import { PLACE_LABELS } from "./placeLabels";
  export { scopeOf } from "./rankPool";
  export { PLACE_LABELS };
  export const TOP: Place = { kind: "top" };
  export const WORKSPACE_LABEL = "This workspace";
  /** Chip text: null for top; a plug-in place asks its plug-in, `place(id, ctx, snaps[plugin])`. */
  export function chipOf(place: Place, plugins: readonly PickerPlugin[], ctx: PlugCtx, snaps: Readonly<Partial<Record<PluginId, unknown>>>): string | null;
  export function parentOf(place: Place): Place;
  export type EscStep = "menu" | "form" | "place" | "text" | "close";
  export type EscView = { menu: unknown | null; form: FormState; place: Place; query: string; escClearsText: boolean };
  export function escStep(v: EscView): EscStep;
  export function escLabel(v: EscView): "back" | "clear" | "close";
  ```
  Rules (contract 7.1, and the code at `Palette.tsx:1014-1022` / `:2056`):
  - `chipOf` for a plug-in place finds the plug-in whose `id` equals `place.plugin`, calls `place(place.id, ctx, snaps[place.plugin])`, and returns its `label`; `PluginPlace` is the contract's `{ label: string; crossKinds?; closeOnText? }` (2.10).
  - `parentOf` returns the `TOP` constant itself (not a fresh object), or the place's own `from` object. A closed menu is `null`: `escStep` and `escLabel` test `v.menu !== null`, and callers pass `null`, never `undefined`.
  - `PaletteScope` and `CorePlace` are not imported in `places.ts` (no signature uses them); do not add them (lint).
  - `escStep` order: `menu` → `form` (kind is `fill`, `confirm` or `ask`) → `place` (place is not top) → `text` (`escClearsText && query !== ""`) → `close`: close a menu, go back a form step, step back out of a place, clear the typed text, then close (O8). `escClearsText` is an input of the view, not a plug-in flag (`PickerPlugin` has none): it is `true` for every view except the old palette. The old palette's order is filling, confirm, ask, then text (checked), then close; the `place` rung is new (contract 7.1, a recorded behaviour change at cut-over, not now: task 20 feeds `escStep` the top place and `escClearsText = props.legacyEscClearsText ?? true`).
  - `escLabel`: `menu` gives "back"; a place that is not top gives "back"; otherwise `escClearsText && (confirm || query !== "") ? (confirm ? "back" : "clear") : "close"`, with `confirm = form.kind === "confirm"` only, as `:2056` does (an `ask` or `fill` step with no text still says "close" at top today; keep that).
  Run `places.test.ts` for tests 1-5 and 7: they pass; test 6 still fails.

- [ ] **Step 4: Add `placeItems` to `picker/items.ts`.** Append it at the end of the file, after the last export. Signature `export function placeItems(query: string): PaletteItem[]` with a doc comment. Import `PLACE_LABELS` from `./placeLabels` (never from `./places`: that would make the cycle `items → places → rankPool → items`), and the type `CorePlace` from `./types`: add `CorePlace` to the existing `import type { ... } from "./types"` line; if the file has several `./types` import lines, use the one that already imports types; if it has none, add `import type { CorePlace } from "./types";` at the top with the other imports. **Decisions this task makes where the contract is silent** (list them to the integrator in step 6):
  - Row `kind` is `"view"`, because `PaletteKind` (`state/rank.ts:7-10`) has no place kind and task 2 adds none. Contract 9.2 already lists the `view` kind as the one that handles `d.command === "openApps"`. No code handles the place row yet: `Palette.tsx` has no `d.place` handling and never receives a place row, because `placeItems` is not wired in until tasks 18-20. When roadmap phase 24b moves `view` into `run.ts`, it must handle `d.place` by returning `{ stay: [{ type: "step", place: d.place }] }` (contract 9.2, the `view` row).
  - Row `id` is `` `place:${scope}` ``; `title` is `PLACE_LABELS[scope]`; no `sub`, `icon` or `keywords`.
  - A row matches when the trimmed, lower-cased query is non-empty and the lower-cased title starts with it or contains it right after a space (so "hist" finds "Clipboard history"). No fuzzy ranking.
  - Rows come in `PLACE_LABELS` key order, eight at most.
  Run `places.test.ts`: all pass.

- [ ] **Step 5: Verify the phase.** From the repo root:
  - `node tools/typecheck.mjs --filter @mini/shell` must exit 0 (a pass reported as cached is real after an edit: the cache key is a content hash). Last of all, `pnpm typecheck` must exit 0.
  - `pnpm lint` exits 1 on this tree even before an edit (drift from earlier work), so its exit code is not the check. Run it and compare its per-rule lines (`rule: baseline X, now Y`) with the ones you wrote down in step 1: no rule's `now` count may be higher than it was then, and no rule may appear that was not listed then. A higher count or a new rule is your edit's mistake: fix the cause. Do not run `pnpm lint --update` and do not touch `tools/lint-baseline.json`. (No `pnpm lint:style`: this task adds no style literals.)
  - `pnpm --filter @mini/shell test src/frame/picker/places.test.ts` must exit 0. Its two cold-import tests (test 7) are this task's check that `placeLabels.ts`, `places.ts` and the edited `items.ts` make no import cycle; the output must name both tests as passed.
  - `pnpm --filter @mini/shell test src/frame/picker/items.test.ts src/frame/picker/rankPool.test.ts src/frame/picker/rankPool.golden.test.ts` (tasks 3, 7 and 5 created these; they load `items.ts`, which this task edited) must exit 0. If a name does not exist, list `ui/shell/src/frame/picker/*.test.ts` and run the files that import `./items` or `./rankPool`; a filter that matches nothing also exits 0 and proves nothing, so check the output names each file.
  - Do not run `src/importOrder.ui.test.ts`: on the untouched tree it already ends in its 120 s timeout, so it cannot name a failing module and cannot replace the cold-import tests above. The integrator may run it once; a timeout there is the baseline, not a finding.
  - The old tests unedited: `pnpm --filter @mini/shell test src/frame/palette.scoped.ui.test.ts src/frame/palette.workspace.ui.test.ts src/frame/palette.omni.ui.test.ts src/frame/palette.recallWorkspace.ui.test.ts src/frame/palette.keyboard.ui.test.ts` (the roadmap's "scoped, workspace and omni" plus the two Esc and recall tests; all five files exist).
  Run `shasum -a 256 ui/shell/src/frame/Palette.tsx` again: it must print the same hash as in step 1.
  Passing means: no type errors, no higher lint count and no new lint rule, every listed test green with no test file under `ui/shell/src/frame/` modified, and `Palette.tsx` with the same hash. Also check no import of `picker/places` exists outside `picker/` (search `from "./picker/places"` and `picker/places` in `ui/shell/src`); this task wires nothing in.
  Names added and not renamed, so no rename searches are needed. Do run one check for clashes with the new exports: search separately for `chipOf`, `parentOf`, `escStep`, `escLabel`, `PLACE_LABELS`, `WORKSPACE_LABEL`, `placeItems` in `ui/shell/src` (direct references, type references, string literals, dynamic imports `import(`, re-exports `export {`/`export *`, test files). Known unrelated hits that are expected and fine (different modules, no clash): `placeItems` from `@mini/types/toolbar` in `src/sidebar_topbar.perf.bench.test.ts` and `src/state/toolbarModel.test.ts`, and in `src/state/toolbar.ts`; a local `const parentOf` in `src/state/sidebarModel.ts`; `scopeOf` in `src/frame/layoutEdit/Toolbar.tsx` and `src/pages/common/fixKeep.ts` (imported by `McpServers.tsx` and `Models.tsx`, tested in `src/pages/tests/fixKeep.test.ts`). `chipOf`, `escStep`, `escLabel`, `PLACE_LABELS` and `WORKSPACE_LABEL` have no hit in `ui/shell/src` today. Pass condition: no other module under `ui/shell/src` exports these names from, or imports them from, `picker/`, apart from your new files and the contract-derived later tasks.

- [ ] **Step 6: Hand over to the integrator.** List the four written files above (`placeLabels.ts`, `places.ts`, `places.test.ts`, `items.ts`; `Palette.tsx` unchanged). Suggested commit message: `picker: place tree (chips, parents, Esc ladder, place rows) as pure code, not wired in yet`. Report to the integrator the place-row decisions in step 4, notably `kind: "view"` with `data: { place }`, which nothing handles yet (the old palette never receives a place row), and that the `place` rung built here is unused until roadmap phase 43, because the engine of tasks 18-20 feeds `escStep` the top place. Agents run no git commands.

### Task 14: Move running a row, part 1: core kinds

**Depends on:** tasks 2 (`types.ts`), 6 (`registry.ts`), 9 (`testkit.ts`), 11 (`run.json` and its golden test, which this task keeps passing), 12 (it edits `Palette.tsx` too, so it must come first: same file) and 13 (it reads `Palette.tsx`).

**Phase size: 4 files (2 new, 2 edited). Within the limit of five.**

**What this task does.** Eighteen of the 23 row kinds run in `Palette.tsx`'s `run` (a `switch (item.kind)`). They only open, copy or route, with no ask, no form and no command. They move to `picker/run.ts`. The old `run` calls `run.ts` for those 18 and keeps `action`, `view`, `system`, `agent` and `verb` (Task 15 moves `agent`; the other four stay, see Task 15's open points). This is the step that sends 18 row kinds from `Palette.tsx` through `runCore`; the recording `run.json` and the existing palette tests pin that nothing a person sees changes. `planFor` and a partial `runEffect` are written and tested here, but nothing in Plan 1 calls them: Task 19 keeps running rows in `Palette.tsx`.

**Six places where this task departs from the contract or the roadmap. Read them before step 3. Every `Palette.tsx` line number in this task is a line of the file before task 1, for orientation only; find the code by its name.**
1. **A narrower environment, `CoreEnv`.** Contract 9 types `runRow`'s third parameter as `RunEnv`. The old palette cannot build a `RunEnv`: that needs `EngineView`, `OpenRequest` and `Captured`, which only `useEngine` (tasks 18-19) creates. So the 18 kinds are run by `runCore(item, opts, env: CoreEnv)`. `CoreEnv` is `Pick<RunEnv, "standalone" | "close" | "actions">` plus `afterOpen: () => void`. `runRow` (the contract's function) does the owner step, then calls `runCore`. The old `Palette` calls `runCore` directly. These temporary names (`CoreEnv`, `CORE_KINDS`, `runCore`, and `runIdRow` of Task 15) have one owner for their removal: roadmap phase 99a deletes them once phase 24a has made `runRow` run on a real `RunEnv`; contract 9.5 lists them. Task 19 does not touch them (it states why it builds no `RunEnv`).
2. **`afterOpen`.** The contract has the bar plug-in's `afterOpen` run after `openView` and before `focusFrontView`. Today that is `onStage()` (the `const onStage =` line in `Palette.tsx`, today's line 1236, a no-op unless `barOn`). `runRow` builds `afterOpen` so that it reads `loadedPlugins()` when it is called, which is only after an `app` row has opened in the window, and calls each plug-in's `afterOpen?.(item, env)`. A plug-in's `afterOpen` that throws is not caught: the error leaves `runRow` and `focusFrontView()` does not run, as a throw from `onStage()` does today. The old `Palette` passes `onStage`. The order stays: open, stage, focus.
3. **Standalone picks are sent inside `run.ts`.** `runCore` calls `dispatchPalettePayload` right after `env.close()` and returns `{ closed: true }` with no `then`. This is the old order. Contract 9.2 says "`Effect standalone`", and `runEffect`'s `standalone` case is the same send. Roadmap phase 24a may move the send into `then` if the engine needs to order it after its own cleanup.
4. **A kind that is not moved is refused.** `runCore` and `runRow` throw for the five kinds still in the old switch. Task 15 (part 2) removes the throw for `agent` and edits the test that expects it; the other four kinds (`action`, `view`, `system`, `verb`) still throw after Task 15, and roadmap phase 24b gives them their owner in `run.ts` (the old switch keeps running them until then).
5. **`runRow` has steps 2 and 4 of contract 9.1 only.** Step 1 (`commandQuestion`, `view` rows only; `commandAsks`, any row; today's lines in `Palette.tsx` are 1283 and 1289, found by those names inside `run`) and step 3 (`isSkillRow`, `LINK_MISS_ID`, `LINK_ROW_ID`, found by those names inside `run`, today's lines 1311, 1322, 1323; `PASTED_MISS_ID`, today's line 1320, belongs to the copycall owner in contract 9.1) stay in the old `run`, above the new block, as today. This task does not add them. Task 15 adds steps 1 and 3 (`PASTED_MISS_ID` stays in the old `run`). Until then `runRow` cannot ask a command's question and `runCore` does not guard against a row with no `data`: it reads `item.data` as the shape of its kind, as the old switch does.
6. **Replaying `run.json` through `runRow` is phase 24a's, as the roadmap says.** `run.json` is recorded through the mounted palette (`recordRun` mounts it), and its `said`, `asked`, `scope` and `field` come from the view, so `runRow` alone cannot reproduce them. This task proves what the roadmap asks of it: (a) `run.test.ts` runs `runCore` directly for every moved kind, and `runRow` for the owner and `afterOpen` paths; (b) the old palette now runs those kinds through `runCore`, and task 11's byte-for-byte comparison with `run.json` still passes; (c) the new routing test names the kinds that reach `run.ts`. Replaying `run.json` where `runRow` is what runs (`PICKER_VIEW=sheet`) cannot happen before the sheet view exists (task 9: `"sheet"` throws until phase 24); phase 24a does that replay.

**Files:**
- Create: `ui/shell/src/frame/picker/run.ts`
- Create: `ui/shell/src/frame/picker/run.test.ts`
- Modify: `ui/shell/src/frame/picker/run.golden.test.ts` (task 11's file: add one hoisted mock and one test, between its `RUN_PENDING` test and its cold-import test)
- Modify: `ui/shell/src/frame/Palette.tsx`: the import block (the `import` lines from `../state/crossSearch` to the `} from "../state/desktopBridge";` that closes the multi-line import; today's lines 75-100), `async function copyText(` (179-186), `const TOO_LONG =` (360), `const openChecked = async` (1112-1125), and the `switch (item.kind) {` inside `run` (1331-1449). These numbers are lines of the file before task 1, for orientation only: earlier tasks have moved them. Find each place by the anchor text in step 3b.
- Test: `ui/shell/src/frame/picker/run.test.ts`, `ui/shell/src/frame/picker/run.golden.test.ts`

**Interfaces:**
- Consumes (contract 2.5-2.7 and 11, `picker/types.ts` and `picker/registry.ts`):
  - `PaletteItem`, `PaletteKind`, `RunOpts`, `RunResult`, `Effect`, `FormEvent`, `RunEnv`, from `./types`. Contract 9 imports `PaletteItem`, `Effect`, `FormEvent`, `RunEnv`, `RunOpts` and `RunResult` from `./types`. `PaletteKind` is re-exported there too (contract 2.1: `export type { PaletteItem, PaletteKind, UsageCounts } from "../../state/rank"`; the 23 kinds are `state/rank.ts:7-10`). Import it from `./types`, with the others, in `run.ts`'s type import line.
  - `RunOpts = { fromList?: boolean; asked?: boolean; pastedId?: string; undoId?: string; viaBar?: boolean; digit?: boolean }`
  - `RunResult = { closed: true; then?: readonly Effect[] } | { stay: readonly Intent[] }`
  - `FormEvent` plan member: `{ type: "plan"; plan: RunPlan; rowId: string; action: ActionInfo }`
  - `Intent` text member: `{ type: "text"; value: string }`
  - `Effect` members used here: `{ do: "run"; opts?: RunOpts }` and `{ do: "standalone"; payload: Record<string, unknown> }`
  - `ownerOf(item: PaletteItem): PickerPlugin | null` and `loadedPlugins(): readonly PickerPlugin[]` from `./registry`.
  - `PickerPlugin.run?(item, opts, env: RunEnv): RunResult | null` and `PickerPlugin.afterOpen?(item, env: RunEnv): void`.
  - Existing code: `planRun` and `RunPlan` from `../paneRun` (`paneRun.ts:56,69`), `Field` and `FormValues` from `../../state/schema` (`schema.ts:5,19`).
- Produces (all from `picker/run.ts`):
  ```ts
  export type CoreEnv = Pick<RunEnv, "standalone" | "close" | "actions"> & { afterOpen: () => void };
  export const CORE_KINDS: ReadonlySet<PaletteKind>;   // the 18 kinds below
  export const TOO_LONG: string;                        // "That is too long to send from here. Open Mini and paste it there."
  export function copyText(text: string, showToast?: boolean): Promise<void>;
  export function runCore(item: PaletteItem, _opts: RunOpts, env: CoreEnv): RunResult;   // no core kind reads the options; the underscore keeps Biome's noUnusedFunctionParameters quiet
  export function runRow(item: PaletteItem, opts: RunOpts, env: RunEnv): RunResult;
  export function runEffect(effect: Effect, item: PaletteItem | null, env: RunEnv): RunResult;
  export function planFor(row: PaletteItem, action: ActionInfo, fields: readonly Field[], values: FormValues, opts: { pasted?: boolean }): FormEvent;
  ```
  `runRow`, `runEffect`, `copyText`, `TOO_LONG` and `planFor` are the contract's signatures. `CoreEnv`, `CORE_KINDS` and `runCore` are new in this task and temporary (point 1 above). `digitOf` and `runNumbered` (contract 9) are not built here: roadmap phase 45 owns them.
- The 18 kinds: `app, setting, clipboard, tiling, sysapp, web, calc, quicklink, tab, recent, chat, bookmark, history, note, file, task, recipe, bot`. Kinds left in the old switch: `action, view, system, agent, verb`. Together they are the 23 of `state/rank.ts:7-10`, checked.

**Behaviour of the 18 kinds.** Checked against the `switch (item.kind) {` inside `run` in `Palette.tsx` as it is today (lines 1331-1449 before task 1). The line numbers in the table below are today's and a rough guide only; each row's case label is the anchor. `runCore` must do exactly this, in this order.

| Kind (old lines) | Window (`standalone` false) | Standalone |
|---|---|---|
| `app` (1348-1354), `data: { appId }` | `env.close()`; `openView({ appId })`; `env.afterOpen()`; `focusFrontView()` | `env.close()`; send `{ kind: "view", appId }` |
| `setting` (1377-1383), `data: { route }` | `env.close()`; `navigate(route)` | `env.close()`; send `{ kind: "route", route }` |
| `clipboard` (1384-1389), `data: ClipboardEntry` | `env.close()`; `void copyText(entry.text, true)` | same, with `copyText(entry.text, false)` |
| `calc` (1416), `data: CalcResult` | `env.close()`; `void copyText(calc.copy, true)` | same, with `false` |
| `tiling` (1390-1395), `data: { op: TileOp }` | `env.close()`; `tileActiveWindow(op)` | same (no branch) |
| `sysapp` (1396-1401), `data: SystemApp` | `env.close()`; `launchSystemApp(sys.path)` | same (no branch) |
| `web` (1415), `data: { url }` | `env.close()`; `openUrl(url)` | same (no branch) |
| `quicklink` (1417-1425), `data: QuicklinkMatch` | if `m.needsQuery && !m.query`: return `{ stay: [{ type: "text", value: `${m.link.title} ` }] }`, with no close. Else `env.close()`; `openUrl(m.url)` | else `env.close()`; send `{ kind: "openUrl", url: m.url }` |
| `tab`, `recent`, `chat` (1426-1430), `data: CrossHit` | `env.close()`; `void openChecked(hit)` | same, with the standalone branch inside `openChecked` |
| `bookmark`, `history` (1431-1439), `data: CrossHit` | `env.close()`; if `h.url`: `openUrl(h.url, h.appId)`; else nothing | `env.close()`; if `h.url`: send `{ kind: "openUrl", url: h.url, appId: h.appId }` |
| `note`, `file`, `task`, `recipe`, `bot` (1440-1449), `data: CrossHit` | `t = hitTarget(h, installed)` **before** the close; `env.close()`; if `t`: `openView({ appId: t.appId, params: t.params })`; `focusFrontView()` (no `afterOpen`). A null `t` only closes | `t` as before; `env.close()`; if `t`: send `{ kind: "view", appId: t.appId, params: t.params }` |

- Every branch returns `{ closed: true }`, except the quicklink stay.
- `installed` is `(id: string) => appById.value.get(id)?.enabled === true` (the `const installed =` line in `Palette.tsx`, today's line 1111). Make it a private function of `run.ts`.
- `openChecked` is a private async function of `run.ts`. Its body is the body of `const openChecked = async` in `Palette.tsx` (today's lines 1116-1125): move it unchanged except that `actions` and `standalone` come from `env`. It calls `checkHit(h, { actions: env.actions, invoke: api.invoke, context: () => contexts.value?.active, installed })`. A failed check calls `toast(r.message, { icon: "warn" })` and stops. Standalone sends `{ kind: "view", appId: r.target.appId, params: r.target.params }`. In the window, a `tab` hit that the sidebar shows (`sidebarEntries.value.find((e) => e.appId === h.appId && e.id === h.ref && e.kind === "tab")`) goes to `void sidebarCommand(row, "activate")`. Any other goes to `openView({ appId: r.target.appId, params: r.target.params })`. Then `focusFrontView()`.
- The private `sendStandalone(payload)` helper is `dispatchPalettePayload(payload)` (`state/desktopBridge.ts:274`, which takes `Record<string, unknown>`). `runCore` and `runEffect` both use it.

**Steps**

- [ ] **Step 1: Write the failing tests.**

  **Start. Before any edit, record the starting figures** (write them down; steps 4 and 5 compare with them). From the repo root:
  - `shasum -a 256 ui/shell/src/frame/picker/__golden__/run.json`: the hash of the recording. (`shasum` is not a git command.)
  - `wc -l ui/shell/src/frame/Palette.tsx`: 2062 on the tree this was written against; tasks 1-13 change it, so record the real number.
  - The palette tests, one file per command, the single-file form that was measured on the untouched tree (`pnpm --filter @mini/shell test src/frame/palette/barRows.test.ts` gave `Tests 21 passed (21)`). Run `pnpm --filter @mini/shell test src/frame/<file>` for each of `palette.ui.test.ts`, `palette.copycall.ui.test.ts`, `palette.longPaste.ui.test.ts`, `palette.confirms.ui.test.ts`, `palette.flows.ui.test.ts`, `palette.pasteCall.ui.test.ts`, `palette.link.ui.test.ts`, `palette.omni.ui.test.ts`, `palette.keyboard.ui.test.ts`, `palette.workspace.ui.test.ts` and `palette.appPreview.ui.test.ts`, all in `ui/shell/src/frame/`, and write down each file's `Test Files` and `Tests` lines. These files exercise the paths this task moves (copy, the too-long sentence, links, apps, tiling, the sidebar). A mistyped path matches nothing and still reports success, so check that each `Tests` count is above zero.
  - `pnpm --filter @mini/shell test` (the full shell suite, about 140 s): write down the `Test Files` and `Tests` lines (the `passed` counts), the failed file, and the unhandled errors. Tasks 1-13 add tests, so the figure is higher than the 14072 measured on the untouched tree; step 5 compares with your figure, not with 14072.
  - `pnpm lint`: keep its output. It already exits 1 before this task (the baseline file is older than the code, so some counts have risen). Write down each rule it lists with its `now` count.

  **(a)** Create `ui/shell/src/frame/picker/run.test.ts` with the code below. The style follows `palette.confirms.ui.test.ts:1-60` (happy-dom, `vi.mock` with the original spread) and `palette/barUndo.test.ts` (`describe` with a sentence, `it` with a sentence). The `// @vitest-environment happy-dom` line stays because the unmocked modules (`store`, `crossSearch`) are loaded for real.
  ```ts
  // @vitest-environment happy-dom
  // What choosing a core row does (contract 9.2): the 18 kinds that only open, copy or route.
  import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
  import type { ActionInfo } from "@mini/types";
  import { navigate, openView, toast } from "../../state/store";
  import { dispatchPalettePayload, launchSystemApp, tileActiveWindow } from "../../state/desktopBridge";
  import { openUrl } from "../../state/openUrl";
  import { checkHit, hitTarget } from "../../state/crossSearch";
  import { focusFrontView } from "../focusReturn";
  import { sidebarCommand } from "../sidebar/commands";
  import { loadedPlugins, ownerOf } from "./registry";
  import { CORE_KINDS, TOO_LONG, copyText, planFor, runCore, runEffect, runRow } from "./run";
  import type { Effect, PaletteItem, RunEnv } from "./types";

  const sidebar = vi.hoisted(() => ({ value: [] as Array<{ appId: string; id: string; kind: string }> }));
  vi.mock("../../state/store", async (orig) => ({ ...(await orig<typeof import("../../state/store")>()), openView: vi.fn(() => null), navigate: vi.fn(), toast: vi.fn() }));
  vi.mock("../../state/desktopBridge", async (orig) => ({ ...(await orig<typeof import("../../state/desktopBridge")>()), dispatchPalettePayload: vi.fn(), tileActiveWindow: vi.fn(), launchSystemApp: vi.fn() }));
  vi.mock("../../state/openUrl", async (orig) => ({ ...(await orig<typeof import("../../state/openUrl")>()), openUrl: vi.fn(() => true) }));
  vi.mock("../../state/crossSearch", async (orig) => ({ ...(await orig<typeof import("../../state/crossSearch")>()), hitTarget: vi.fn(), checkHit: vi.fn() }));
  vi.mock("../../state/sidebar", async (orig) => ({ ...(await orig<typeof import("../../state/sidebar")>()), entries: sidebar }));
  vi.mock("../focusReturn", async (orig) => ({ ...(await orig<typeof import("../focusReturn")>()), focusFrontView: vi.fn() }));
  vi.mock("../sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
  vi.mock("./registry", () => ({ ownerOf: vi.fn(() => null), loadedPlugins: vi.fn(() => []) }));

  const NOTES = "dev.mini.notes", BROWSER = "dev.mini.browser";
  const close = vi.fn();
  const afterOpen = vi.fn();
  const writeText = vi.fn(() => Promise.resolve());
  const row = (kind: PaletteItem["kind"], data: unknown, id = `${kind}:1`): PaletteItem => ({ id, kind, title: "T", data });
  const core = (standalone = false) => ({ standalone, actions: [] as ActionInfo[], close, afterOpen });
  // A RunEnv has many more fields (view, request, captured...); the code under test reads only these three. `unknown` first: the literal is not comparable to RunEnv, so a direct `as RunEnv` does not compile.
  const full = (standalone = false) => ({ standalone, actions: [] as ActionInfo[], close }) as unknown as RunEnv;
  const before = (a: ReturnType<typeof vi.fn>, b: ReturnType<typeof vi.fn>) => expect(a.mock.invocationCallOrder[0]).toBeLessThan(b.mock.invocationCallOrder[0]);
  const hit = (kind: string, extra: Record<string, unknown> = {}) => ({ id: `${kind}:h1`, kind, title: "H", appId: BROWSER, ref: "t1", ...extra });
  const action = (sideEffect: ActionInfo["sideEffect"]) =>
    ({ id: "notes.create.v1", appId: NOTES, appName: "Notes", title: "Create a note", sideEffect, handler: "worker", input: { type: "object", properties: {} } }) as ActionInfo;

  let clipboardSpy: { mockRestore: () => void } | undefined;
  beforeEach(() => { clipboardSpy = vi.spyOn(navigator, "clipboard", "get").mockReturnValue({ writeText } as never); sidebar.value = []; });
  afterEach(() => { clipboardSpy?.mockRestore(); vi.clearAllMocks(); vi.mocked(loadedPlugins).mockReturnValue([]); });

  describe("the core kinds", () => {
    it("names the 18 kinds this file runs and none of the five still in the old switch", () => {
      expect([...CORE_KINDS].sort()).toEqual(["app", "bookmark", "bot", "calc", "chat", "clipboard", "file", "history", "note", "quicklink", "recent", "recipe", "setting", "sysapp", "tab", "task", "tiling", "web"]);
      for (const k of ["action", "view", "system", "agent", "verb"] as const) expect(CORE_KINDS.has(k)).toBe(false);
    });

    it("refuses a kind that is not moved yet, before it closes anything", () => {
      expect(() => runCore(row("agent", { text: "hi" }), {}, core())).toThrow('runCore: the "agent" row is not run here yet');
      expect(close).not.toHaveBeenCalled();
    });

    it("opens an app in the window: close, open, afterOpen, then focus the front view", () => {
      expect(runCore(row("app", { appId: NOTES }), {}, core())).toEqual({ closed: true });
      expect(openView).toHaveBeenCalledWith({ appId: NOTES });
      before(close, vi.mocked(openView)); before(vi.mocked(openView), afterOpen); before(afterOpen, vi.mocked(focusFrontView));
      expect(dispatchPalettePayload).not.toHaveBeenCalled();
    });

    it("sends an app pick from the floating palette as a view payload and opens nothing", () => {
      expect(runCore(row("app", { appId: NOTES }), {}, core(true))).toEqual({ closed: true });
      expect(dispatchPalettePayload).toHaveBeenCalledWith({ kind: "view", appId: NOTES });
      expect(openView).not.toHaveBeenCalled(); expect(afterOpen).not.toHaveBeenCalled();
    });

    it("goes to a setting's route: navigate in the window, a route payload in the floating palette", () => {
      runCore(row("setting", { route: "settings/appearance" }), {}, core());
      expect(navigate).toHaveBeenCalledWith("settings/appearance"); before(close, vi.mocked(navigate));
      runCore(row("setting", { route: "settings/appearance" }), {}, core(true));
      expect(dispatchPalettePayload).toHaveBeenCalledWith({ kind: "route", route: "settings/appearance" });
    });

    it.each([["clipboard", { id: "c1", text: "hello", copiedAt: 1, preview: "hello", byteLen: 5 }, "hello"], ["calc", { kind: "math", display: "42", copy: "42" }, "42"]] as const)(
      "copies a %s row and shows the toast only in the window", async (kind, data, text) => {
        runCore(row(kind, data), {}, core());
        await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(text));
        await vi.waitFor(() => expect(toast).toHaveBeenCalledWith(`Copied ${text}`, { private: true, icon: "copy" }));
        vi.clearAllMocks();
        runCore(row(kind, data), {}, core(true));
        await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(text));
        expect(toast).not.toHaveBeenCalled();
      });

    it("tiles the active window, launches a system app and opens a web row, the same in both modes", () => {
      for (const standalone of [false, true]) {
        runCore(row("tiling", { op: "left" }), {}, core(standalone));
        runCore(row("sysapp", { name: "Calendar", path: "/System/Applications/Calendar.app" }), {}, core(standalone));
        runCore(row("web", { url: "https://example.com/?q=cats" }), {}, core(standalone));
      }
      expect(tileActiveWindow).toHaveBeenCalledTimes(2); expect(tileActiveWindow).toHaveBeenCalledWith("left");
      expect(launchSystemApp).toHaveBeenCalledWith("/System/Applications/Calendar.app");
      expect(openUrl).toHaveBeenCalledWith("https://example.com/?q=cats");
      expect(dispatchPalettePayload).not.toHaveBeenCalled();
    });

    it("keeps a search quicklink with nothing to search for open and puts its name in the field", () => {
      const m = { link: { title: "Wiki" }, query: "", url: "https://wiki.test/?q=", needsQuery: true, score: 1 };
      expect(runCore(row("quicklink", m), {}, core())).toEqual({ stay: [{ type: "text", value: "Wiki " }] });
      expect(close).not.toHaveBeenCalled(); expect(openUrl).not.toHaveBeenCalled();
    });

    it("opens a quicklink with its search: openUrl in the window, an openUrl payload in the floating palette", () => {
      const m = { link: { title: "Wiki" }, query: "cats", url: "https://wiki.test/?q=cats", needsQuery: true, score: 1 };
      expect(runCore(row("quicklink", m), {}, core())).toEqual({ closed: true });
      expect(openUrl).toHaveBeenCalledWith("https://wiki.test/?q=cats");
      runCore(row("quicklink", m), {}, core(true));
      expect(dispatchPalettePayload).toHaveBeenCalledWith({ kind: "openUrl", url: "https://wiki.test/?q=cats" });
    });

    it("opens a bookmark or history row by its url with its app, and only closes when it has no url", () => {
      for (const kind of ["bookmark", "history"] as const) {
        runCore(row(kind, hit(kind, { url: "https://a.test/" })), {}, core());
        expect(openUrl).toHaveBeenLastCalledWith("https://a.test/", BROWSER);
        runCore(row(kind, hit(kind, { url: "https://a.test/" })), {}, core(true));
        expect(dispatchPalettePayload).toHaveBeenLastCalledWith({ kind: "openUrl", url: "https://a.test/", appId: BROWSER });
        vi.clearAllMocks();
        expect(runCore(row(kind, hit(kind)), {}, core())).toEqual({ closed: true });
        expect(close).toHaveBeenCalledTimes(1); expect(openUrl).not.toHaveBeenCalled();
        vi.clearAllMocks();
      }
    });

    it.each(["note", "file", "task", "recipe", "bot"] as const)("opens a %s row at its target, with no afterOpen, and only closes when there is none", (kind) => {
      vi.mocked(hitTarget).mockReturnValueOnce({ appId: NOTES, params: { id: "n1" } });
      runCore(row(kind, hit(kind)), {}, core());
      expect(openView).toHaveBeenCalledWith({ appId: NOTES, params: { id: "n1" } });
      before(vi.mocked(hitTarget), close); before(close, vi.mocked(openView));
      expect(focusFrontView).toHaveBeenCalled(); expect(afterOpen).not.toHaveBeenCalled();
      vi.mocked(hitTarget).mockReturnValueOnce({ appId: NOTES, params: { id: "n1" } });
      runCore(row(kind, hit(kind)), {}, core(true));
      expect(dispatchPalettePayload).toHaveBeenCalledWith({ kind: "view", appId: NOTES, params: { id: "n1" } });
      vi.clearAllMocks();
      vi.mocked(hitTarget).mockReturnValueOnce(null);
      expect(runCore(row(kind, hit(kind)), {}, core())).toEqual({ closed: true });
      expect(close).toHaveBeenCalledTimes(1); expect(openView).not.toHaveBeenCalled(); expect(focusFrontView).not.toHaveBeenCalled();
    });

    it.each(["tab", "recent", "chat"] as const)("checks a %s hit first, then opens it and focuses the front view", async (kind) => {
      vi.mocked(checkHit).mockResolvedValueOnce({ ok: true, target: { appId: BROWSER, params: { tab: "t1" } } });
      const actions = [action("none")];
      runCore(row(kind, hit(kind)), {}, { ...core(), actions });
      expect(checkHit).toHaveBeenCalledWith(hit(kind), expect.objectContaining({ actions }));
      await vi.waitFor(() => expect(openView).toHaveBeenCalledWith({ appId: BROWSER, params: { tab: "t1" } }));
      expect(focusFrontView).toHaveBeenCalled(); before(close, vi.mocked(checkHit));
    });

    it("says why a checked hit did not open, in a warning toast, and opens nothing", async () => {
      const message = "That result is from another workspace. Search again here.";
      vi.mocked(checkHit).mockResolvedValueOnce({ ok: false, message });
      runCore(row("tab", hit("tab")), {}, core());
      await vi.waitFor(() => expect(toast).toHaveBeenCalledWith(message, { icon: "warn" }));
      expect(openView).not.toHaveBeenCalled(); expect(focusFrontView).not.toHaveBeenCalled();
    });

    it("activates a tab the sidebar shows there instead of opening a view, and focuses the front view", async () => {
      const entry = { appId: BROWSER, id: "t1", kind: "tab" };
      sidebar.value = [entry];
      vi.mocked(checkHit).mockResolvedValueOnce({ ok: true, target: { appId: BROWSER, params: {} } });
      runCore(row("tab", hit("tab")), {}, core());
      await vi.waitFor(() => expect(sidebarCommand).toHaveBeenCalledWith(entry, "activate"));
      expect(openView).not.toHaveBeenCalled(); expect(focusFrontView).toHaveBeenCalled();
    });

    it("sends a checked hit from the floating palette as a view payload with its params", async () => {
      vi.mocked(checkHit).mockResolvedValueOnce({ ok: true, target: { appId: BROWSER, params: { tab: "t1" } } });
      runCore(row("chat", hit("chat")), {}, core(true));
      await vi.waitFor(() => expect(dispatchPalettePayload).toHaveBeenCalledWith({ kind: "view", appId: BROWSER, params: { tab: "t1" } }));
      expect(openView).not.toHaveBeenCalled();
    });
  });

  describe("runRow", () => {
    it("returns what the row's owner answers and runs nothing else", () => {
      vi.mocked(ownerOf).mockReturnValueOnce({ id: "copycall", run: () => ({ stay: [{ type: "moveId", id: "x" }] }) } as never);
      expect(runRow(row("setting", { route: "settings" }), {}, full())).toEqual({ stay: [{ type: "moveId", id: "x" }] });
      expect(close).not.toHaveBeenCalled(); expect(navigate).not.toHaveBeenCalled();
    });

    it("goes on to the kind switch when the owner answers null, or there is no owner", () => {
      vi.mocked(ownerOf).mockReturnValueOnce({ id: "bar", run: () => null } as never);
      expect(runRow(row("setting", { route: "settings" }), {}, full())).toEqual({ closed: true });
      expect(runRow(row("setting", { route: "library" }), {}, full())).toEqual({ closed: true });
      expect(navigate).toHaveBeenCalledTimes(2);
    });

    it("lets each loaded plug-in's afterOpen act after an app opens, with the item and the env, in the window only", () => {
      const seen = vi.fn();
      vi.mocked(loadedPlugins).mockReturnValue([{ id: "bar", afterOpen: seen }] as never);
      const item = row("app", { appId: NOTES }), env = full();
      runRow(item, {}, env);
      expect(seen).toHaveBeenCalledWith(item, env);
      before(vi.mocked(openView), seen); before(seen, vi.mocked(focusFrontView));
      seen.mockClear();
      runRow(item, {}, full(true));
      expect(seen).not.toHaveBeenCalled();
    });

    it("asks for the plug-ins only when an app has opened, and does not catch a throw from afterOpen", () => {
      vi.mocked(loadedPlugins).mockReturnValue([{ id: "bar", afterOpen: () => { throw new Error("stage failed"); } }] as never);
      runRow(row("setting", { route: "settings" }), {}, full());
      expect(loadedPlugins).not.toHaveBeenCalled();
      expect(() => runRow(row("app", { appId: NOTES }), {}, full())).toThrow("stage failed");
      expect(openView).toHaveBeenCalled(); expect(focusFrontView).not.toHaveBeenCalled();
    });
  });

  describe("runEffect", () => {
    it("sends a standalone payload and reports the picker closed", () => {
      expect(runEffect({ do: "standalone", payload: { kind: "agent", text: "hi" } }, null, full(true))).toEqual({ closed: true });
      expect(dispatchPalettePayload).toHaveBeenCalledWith({ kind: "agent", text: "hi" });
    });
    it("runs a row for a run effect, and does nothing with no row", () => {
      expect(runEffect({ do: "run" }, row("setting", { route: "settings" }), full())).toEqual({ closed: true });
      expect(navigate).toHaveBeenCalledWith("settings");
      vi.clearAllMocks();
      expect(runEffect({ do: "run" }, null, full())).toEqual({ stay: [] });
      expect(close).not.toHaveBeenCalled();
    });
    it("refuses, by name, every effect that nothing in Plan 1 runs yet", () => {
      const unowned = [{ do: "step" }, { do: "arrange" }, { do: "pin" }, { do: "route" }, { do: "copy" }, { do: "core" }, { do: "deliver" }, { do: "hit-run" }] as unknown as Effect[];
      for (const e of unowned) expect(() => runEffect(e, null, full())).toThrow(`runEffect: "${e.do}" is not run here yet`);
      expect(close).not.toHaveBeenCalled();
    });
  });

  describe("copyText", () => {
    it("copies, then says what it copied (private)", async () => {
      await copyText("hello");
      expect(writeText).toHaveBeenCalledWith("hello");
      expect(toast).toHaveBeenCalledWith("Copied hello", { private: true, icon: "copy" });
    });
    it("stays quiet when asked not to show the toast", async () => {
      await copyText("hello", false);
      expect(writeText).toHaveBeenCalledWith("hello"); expect(toast).not.toHaveBeenCalled();
    });
    it("says so in a warning when the clipboard refuses", async () => {
      writeText.mockRejectedValueOnce(new Error("denied"));
      await copyText("hello");
      expect(toast).toHaveBeenCalledWith("Mini could not copy that. Select the result and copy it.", { icon: "warn" });
    });
  });

  describe("TOO_LONG", () => {
    it("is the sentence the floating palette says when a pick is too big to send", () => {
      expect(TOO_LONG).toBe("That is too long to send from here. Open Mini and paste it there.");
    });
  });

  describe("planFor", () => {
    const create = row("action", null, "action:notes.create.v1");
    it("plans a run for a plain action with nothing to fill", () => {
      const a = action("none");
      expect(planFor(create, a, [], {}, {})).toEqual({ type: "plan", plan: { kind: "run", input: {} }, rowId: "action:notes.create.v1", action: a });
    });
    it("plans a confirm for an action that sends data out, and for any pasted line", () => {
      expect((planFor(create, action("external"), [], {}, {}) as { plan: unknown }).plan).toEqual({ kind: "confirm", input: {} });
      expect((planFor(create, action("none"), [], {}, { pasted: true }) as { plan: unknown }).plan).toEqual({ kind: "confirm", input: {} });
    });
    it("marks an empty required field, and runs once it is filled", () => {
      const fields = [{ key: "title", label: "Title", type: "string", required: true }] as const;
      expect((planFor(create, action("none"), fields, { title: "" }, {}) as { plan: unknown }).plan).toEqual({ kind: "errors", errors: { title: "Required" } });
      expect((planFor(create, action("none"), fields, { title: "Standup" }, {}) as { plan: unknown }).plan).toEqual({ kind: "run", input: { title: "Standup" } });
    });
  });

  describe("cold import", () => {
    it("loads picker/run.ts as the first module of a fresh graph, with none of the file's mocks in force", async () => {
      for (const p of ["../../state/store", "../../state/desktopBridge", "../../state/openUrl", "../../state/crossSearch", "../../state/sidebar", "../focusReturn", "../sidebar/commands", "./registry"]) vi.doUnmock(p);
      vi.resetModules();
      await expect(import("./run")).resolves.toBeDefined();
    }, 30_000);
  });
  ```
  `FormEvent` is a union, so the `planFor` tests read `.plan` through `as { plan: unknown }`. Do not loosen `planFor`'s return type to avoid the cast.

  The cold-import test is the last test in the file and stays last: it unmocks every module the file mocks (so the list above is the list of the file's `vi.mock` paths) and resets the module graph, which would break any test written after it. It loads `run.ts` first in a fresh graph with its real imports, including `registry.ts`, as `importOrder.ui.test.ts` does, but it names a failure, which `importOrder` cannot (head, "Cold import"). A failure that names a file and says "Cannot access … before initialization" is an import cycle through `run.ts` or `registry.ts`: fix the import, not the test. There is no extra `happy-dom` line: the file already has it, and the graph of `run.ts` needs a DOM.

  **(b)** Edit `ui/shell/src/frame/picker/run.golden.test.ts`, task 11's file. Open it first. Task 11's file has: the case list `RUN_CASES` and `recordRun(c: RunCase, log: RunSpyLog)`, both from `./runRecording.fixtures`; the hoisted log, which task 11 calls `spy`; and five tests (1 determinism, 2 the golden, 3 coverage, 4 `RUN_PENDING` shape, 5 the cold import of the fixtures file). It does not import `pickerView`: it reads the view through `mountPicker` itself. This edit adds that import, from `./testkit` (task 9: `pickerView(opts?)` returns `opts?.view ?? (process.env.PICKER_VIEW === "sheet" ? "sheet" : "palette")`). The only `process.env` variable task 11's file reads is `UPDATE_RUN_GOLDEN`, and this edit adds no read of its own: it uses `pickerView()`. Use the names the file has. Add, after the imports, a second hoisted log called `routed` and a wrapper mock.
  ```ts
  const routed = vi.hoisted(() => [] as string[]);
  vi.mock("./run", async (orig) => {
    const m = await orig<typeof import("./run")>();
    return { ...m, runCore: (...a: Parameters<typeof m.runCore>) => { routed.push(a[0].kind); return m.runCore(...a); } };
  });
  ```
  Then add one test directly after task 11's test 4 (the `RUN_PENDING` test) and before its test 5 (the cold import), in the same scope as them (inside their `describe` if the file has one). The cold-import test stays last: it calls `vi.resetModules()`, which would disturb any test written after it. The new test is then the fifth and the cold import the sixth:
  ```ts
  it.runIf(pickerView() === "palette")("sends the core kinds through run.ts and the others through the old switch", async () => {
    for (const c of RUN_CASES) {
      if (c.kind === "pre") continue;
      routed.length = 0;
      await recordRun(c, spy);
      if (CORE_KINDS.has(c.kind as PaletteKind)) expect(routed, c.id).toContain(c.kind);
      else expect(routed, c.id).toEqual([]);
    }
  }, 300_000);
  ```
  The `300_000` is the test's timeout in milliseconds, the last argument of `it.runIf(...)`. Keep it: it matches the timeout of task 11's `beforeAll`, which replays the same case table twice, and this test replays it once under the mock on a machine that may be slow. It mounts the real palette once per case, and the shell's vitest config sets no `testTimeout`, so the default of 5 s would fail it. Add `import { CORE_KINDS } from "./run";`, `import type { PaletteKind } from "./types";`, and `import { pickerView } from "./testkit";` (if the file already has an import line from `./testkit`, add `pickerView` to it). This new test proves routing. Task 11's existing byte-for-byte comparison with `__golden__/run.json` (its test 2) proves the behaviour is unchanged. Do not edit that test and do not regenerate `run.json` (no `-u`).

- [ ] **Step 2: Run them and see them fail.**
  From the repo root:
  - `pnpm --filter @mini/shell test src/frame/picker/run.test.ts`. Expected: the file fails to load with `Failed to resolve import "./run" from "src/frame/picker/run.test.ts". Does the file exist?`. No test runs.
  - `pnpm --filter @mini/shell test src/frame/picker/run.golden.test.ts`. Expected: the same resolve error (the mock and the `CORE_KINDS` import name a missing `./run`). Task 11's own tests also cannot load. That is expected until step 3.

- [ ] **Step 3: Implement.**

  **3a. Create `ui/shell/src/frame/picker/run.ts`** with the exports under "Produces". Import paths from `picker/` (every one of these modules is imported by `Palette.tsx` today, at the lines given):
  - `openView`, `navigate`, `toast`, `contexts`, `appById` from `../../state/store` (in `Palette.tsx` the import from `../state/store`, today's line 20)
  - `dispatchPalettePayload`, `tileActiveWindow`, `launchSystemApp`, and types `ClipboardEntry`, `SystemApp`, `TileOp` from `../../state/desktopBridge` (in `Palette.tsx` the multi-line import from `../state/desktopBridge`, today's lines 96-100)
  - `openUrl` from `../../state/openUrl` (in `Palette.tsx` the import from `../state/openUrl`, today's line 76)
  - `checkHit`, `hitTarget`, type `CrossHit` from `../../state/crossSearch` (in `Palette.tsx` the import from `../state/crossSearch`, today's line 75)
  - `entries as sidebarEntries` from `../../state/sidebar` (`:83`)
  - `sidebarCommand` from `../sidebar/commands` (`:84`)
  - `focusFrontView` from `../focusReturn` (`:71`)
  - `api` from `../../api/client` (`:15`)
  - `planRun` from `../paneRun` (`:30`). `paneRun.ts` imports lab code statically (`palette/bar*`, `state/labSignals`). This is known and decided (head.md, "Base chunk"): the old palette chunk already carries it, and Plan 1 does not change it. The grep in the phase checks does not see this path; do not stop on it.
  - types `CalcResult` from `../../state/calc` (`:72`) and `QuicklinkMatch` from `../../state/quicklinks` (`:73`)
  - types `Field` and `FormValues` from `../../state/schema`; `ActionInfo` from `@mini/types`
  - `ownerOf`, `loadedPlugins` from `./registry`; types `PaletteItem`, `PaletteKind`, `Effect`, `FormEvent`, `RunEnv`, `RunOpts`, `RunResult` from `./types`

  Do **not** import `../commands`, `../commandsLoader` or any file under `../palette/` (contract 1.4 and 9). Commands arrive in task 15.

  Implement exactly:
  - `TOO_LONG`: move the line that starts `const TOO_LONG =` in `Palette.tsx` unchanged and add `export`.
  - `copyText`: move the function that starts `async function copyText(` in `Palette.tsx` unchanged and add `export`.
  - `CORE_KINDS`: the 18 kinds.
  - `runCore`: for a kind not in `CORE_KINDS`, `throw new Error(`runCore: the "${item.kind}" row is not run here yet`)` before any other call. Otherwise follow the behaviour table. The second parameter is named `_opts`: no core kind reads the options, and Biome's `noUnusedFunctionParameters` ignores a leading underscore.
  - `runRow` (contract 9.1, steps 2 and 4 only; see departure 5). The order: first `ownerOf(item)?.run?.(item, opts, env)`, and a non-null answer is returned as it is; then `runCore(item, opts, coreEnv)`, where `coreEnv` is `{ standalone, close, actions }` taken from `env` plus an `afterOpen` function. That function calls `loadedPlugins()` when it runs (not when `runRow` starts) and calls `afterOpen?.(item, env)` on each plug-in in turn, with no `try`/`catch` (departure 2). Tests: the four in `describe("runRow")`.
  - `runEffect`. The order: `standalone` sends `effect.payload` with the private `sendStandalone` and returns `{ closed: true }`; `run` returns `runRow(item, effect.opts ?? {}, env)`, or `{ stay: [] }` when `item` is null; every other `do` throws `runEffect: "<do>" is not run here yet`, before anything else runs. Nothing in Plan 1 calls `runEffect` (Task 19 keeps running rows in `Palette.tsx`), so the throw is deliberate. Task 15 adds `again` and `command`, and Task 16 adds `plugin`. `step`, `arrange`, `pin`, `route`, `copy`, `core`, `deliver` and `hit-run` have no owner in Plan 1: they are built where the engine first needs them (roadmap phase 24a and after), and the test pins the message for each of those eight. Tests: `describe("runEffect")`.
  - `planFor`: wraps `planRun(action, [...fields], values, { pasted: opts.pasted, confirmRisky: true })` as `{ type: "plan", plan, rowId: row.id, action }`. The spread is needed because `planRun` takes a mutable `Field[]` (`paneRun.ts:69`) and the contract gives `readonly Field[]`. `tsconfig.base.json` does not set `exactOptionalPropertyTypes` (`strict: true` does not turn it on), so `pasted: opts.pasted` is accepted as it is. Tests: `describe("planFor")`.

  The field names of contract 2.9 are authoritative: `CoreEnv` picks `standalone`, `close` and `actions` from `RunEnv` (`actions` comes through `ReadEnv` as `readonly ActionInfo[]`), and the `core()` and `full()` helpers in `run.test.ts` use the same names. If task 2's `types.ts` declares `RunEnv` differently, `Pick` fails to compile: stop and report it; do not change `types.ts`.

  **3b. Edit `ui/shell/src/frame/Palette.tsx`.** Every line number in this step is a line of the file before task 1, for orientation only; every edit has an anchor, and the anchor decides. Locate each import line by the imported name (for example the line that contains `checkHit`, `openUrl`, `planRun` or `launchSystemApp`), never by the number in brackets: earlier tasks edit `Palette.tsx` and its neighbours (task 8 changes the `../state/crossSearch` import), so those numbers can be off.
  1. **Imports.**
     - Add `import { CORE_KINDS, TOO_LONG, runCore } from "./picker/run";` next to the other `./` imports.
     - Remove `checkHit` from the `../state/crossSearch` import (today's line 75; keep `hitTarget`, still used in `hitTarget(h, installed)?.appId === h.appId` in the preview text).
     - Remove `openUrl` from the `../state/openUrl` import (today's line 76; keep `openLink`: its only call is `else openLink(url);` in the link-row block of `run`, today's line 1328; the `openLink.ts` mention at today's line 556 is a comment).
     - Delete the `import { entries as sidebarEntries } from "../state/sidebar";` line (today's line 83) and the `import { sidebarCommand } from "./sidebar/commands";` line (today's line 84).
     - Remove `launchSystemApp` and `tileActiveWindow` (today's lines 98 and 99) from the `../state/desktopBridge` import. Keep `ClipboardEntry`, `SystemApp` and `TileOp`, still used outside the moved code (`cur.data as ClipboardEntry`, `cur.data as SystemApp`, `function TilePreview({ op }: { op: TileOp })` and `cur.data as { op: TileOp }`; today's lines 1679, 1701, 301 and 1691).
     - Search each of `launchSystemApp`, `tileActiveWindow`, `checkHit`, `sidebarEntries`, `sidebarCommand` as a word, and `openUrl` as `openUrl(`, in `Palette.tsx` once more after step 3b.5. Remove only those with no call left. Expected: all six imports go and `openLink` stays. The others in this file's import list stay in use (checked: `api`, `contexts`, `appById`, `toast`, `navigate`, `openView`, `focusFrontView`, `CalcResult`, `QuicklinkMatch`, `CrossHit` each have a use outside the moved code). Today's call sites (line numbers before task 1, a rough guide; each is inside a case that moves, except the literals): `openUrl(` 1415, 1423, 1436 (1422 and 1435 are `dispatchPalettePayload({ kind: "openUrl", ... })` literals in the `quicklink` and `bookmark`/`history` cases, 1325 and 1327 are the string literals `tooLong({ kind: "openUrl", url })` and `dispatchPalettePayload({ kind: "openUrl", url })` in the link-row block; none of those is a call, and none moves); `launchSystemApp(` 1399; `tileActiveWindow(` 1393; `checkHit(` 1117; `sidebarEntries.value` 1121; `sidebarCommand(` 1122. All of them move.
  2. **`copyText`.** Delete `async function copyText(` through its closing brace (today's lines 179-186). It has no other caller after step 5. Leave `copyAnswer` (today's lines 172-177): it belongs to the bar plug-in.
  3. **`TOO_LONG`.** Delete the line that starts `const TOO_LONG =` (today's line 360); the whole line reads `const TOO_LONG = "That is too long to send from here. Open Mini and paste it there.";`. Do not shorten the sentence anywhere: `run.ts` takes it over word for word, and a string with three full stops after a letter in a non-test file fails `ui/shell/src/ellipsis.scan.test.ts`. The other uses stay: `setSaid(TOO_LONG)` (in `tooLong`, today's line 592) and `<span class="pal-foot-text">{TOO_LONG}</span>` (in the footer, today's line 2035). They now read the import.
  4. **`openChecked`.** Delete the doc comment and `const openChecked = async (h: CrossHit) => { ... };` (today's lines 1112-1125, anchor `const openChecked = async`). Keep `const installed = ...` (today's line 1111): after the move its one user is `hitTarget(h, installed)?.appId === h.appId` in the preview text (today's line 1741). The other two, the `checkHit(` call in `openChecked` (today's 1117) and `const t = hitTarget(h, installed);` in the `note`/`file`/`task`/`recipe`/`bot` case (today's 1442), go to `run.ts`, which has its own private `installed`.
  5. **The switch.** In `const run = (item: PaletteItem | undefined, ...` (today's line 1279), immediately before `switch (item.kind) {` (today's line 1331; the only such line in the file), insert:
     ```ts
     if (CORE_KINDS.has(item.kind)) {
       const r = runCore(item, opts, { standalone, close, actions, afterOpen: onStage });
       if ("stay" in r) for (const i of r.stay) if (i.type === "text") { setQ(i.value); input.current?.focus(); }
       return;
     }
     ```
     Then delete these cases from the switch (anchors are the case labels; the line numbers are today's and only a rough guide): `case "app"` (1348-1354), `case "setting"` (1377-1383), `case "clipboard"` (1384-1389), `case "tiling"` (1390-1395), `case "sysapp"` (1396-1401), `case "web"` (1415), `case "calc"` (1416), `case "quicklink"` (1417-1425), `case "tab": case "recent": case "chat"` (1426-1430), `case "bookmark": case "history"` (1431-1439), `case "note": case "file": case "task": case "recipe": case "bot"` (1440-1449). Remaining in the switch: `action`, `view`, `system`, `agent`, `verb`. The checks above the switch (theme, answer, undo, `SEL_FIND_ID`, skill, pasted-miss, link) stay where they are: they run before the new block, as before.
  6. **Why the glue has only `text`.** The only `stay` that `runCore` can return is the quicklink's text intent. The old code did `setQ(...)` then `input.current?.focus()`, nothing else (the line in the `quicklink` case that calls `setQ(` and then `input.current?.focus()`, today's 1420). Do not add a `setSel`.

  **Renames and moves.** Run each search separately over `ui/` (not just `ui/shell/src/frame`) and compare with the expected result.
  - `copyText` (now exported by `run.ts`): direct references (`copyText(`): expect `picker/run.ts` and `picker/run.test.ts`, and nothing in `Palette.tsx`. `pages/settings/logActionsModel.ts`, `LogActions.tsx` and `logActionsModel.test.ts` also match: they use their own, unrelated `copyText` (`logActionsModel.ts:15`; they do not import `Palette`, checked) and stay untouched. `ui/mock/agent.js` (line 28) also matches: it is a plain script with its own local `copyText` and does not import `Palette`. It stays untouched. Type references (`typeof copyText`): none expected. String literals (`"copyText"`): none expected. Dynamic imports (`import("./Palette")` or `import("./frame/Palette")`): found in `ui/shell/src/App.tsx:21`, `ui/shell/src/main.tsx:168` and `ui/shell/src/palettePrefetch.ui.test.ts`; none names `copyText`. Re-exports (`export .* from "./Palette"`): none expected. Tests: no test imports it from `Palette`.
  - `TOO_LONG` (now exported by `run.ts`): direct references: `Palette.tsx` (the `setSaid(TOO_LONG)` in `tooLong` and the `{TOO_LONG}` footer span, now via import), `run.ts`, `run.test.ts`. Type references: none. String literal `too long to send from here`: `palette.longPaste.ui.test.ts` asserts the text; the value is unchanged. Dynamic imports and re-exports: none expected.
  - `openChecked` (private, deleted): search `openChecked` in `ui/`. Expect only `run.ts` (as the private function) after the change.
  - Anything you un-import (`openUrl`, `launchSystemApp`, `tileActiveWindow`, `checkHit`, `sidebarEntries`, `sidebarCommand`): search each in `Palette.tsx` as a word, except `openUrl`: search `openUrl(` (the word also sits in the string literals `kind: "openUrl"` in the link-row block and the `quicklink` and `bookmark` cases, today's lines 1325, 1327, 1422 and 1435, which stay). Zero hits means the import goes.

- [ ] **Step 4: Run the tests and see them pass.** Each command below also prints a `Tests` count; read it, because a filter that matches nothing reports success.
  - `pnpm --filter @mini/shell test src/frame/picker/run.test.ts`. Expected: `Test Files  1 passed (1)` and `Tests  37 passed (37)`, nothing failed or skipped. The last of the 37 is the cold-import test of `run.ts`: it is the proof that `run.ts` and its imports load first in a fresh graph without a cycle.
  - `pnpm --filter @mini/shell test src/frame/picker/run.golden.test.ts`. Expected: `Test Files  1 passed (1)`, and a `Tests` count one higher than task 11 left it (this task adds one test). That includes task 11's byte-for-byte comparison with `run.json`. If a routing assertion names a case id, that case did not reach `run.ts` (or an unmoved kind did): fix the glue, not the golden. Then `shasum -a 256 ui/shell/src/frame/picker/__golden__/run.json` must print the hash recorded at Start; if it differs, something wrote the recording: restore the cause, do not accept it.
  - `pnpm --filter @mini/shell test src/frame/<file>` for each palette file listed at Start. Expected: the same `Test Files` and `Tests` lines as recorded at Start for each, with no edit to any palette test file.
  - `pnpm --filter @mini/shell test src/importOrder.ui.test.ts`. This test timed out (120000 ms) in the full-suite baseline run on the untouched tree, because it imports every shell module cold. Run alone, whether it finishes inside its 120 s has not been measured: a timeout is the baseline, a pass is a bonus, and neither replaces this task's own cold-import test in `run.test.ts`, which is the proof for `run.ts`. `importOrder` is a cycle check: it says nothing about chunks. Read the failure before acting:
    - `Cannot access '...' before initialization` naming `run.ts` or `registry.ts` is a cycle this task made (the cold-import test in `run.test.ts` fails the same way). Do not edit either test. `run.ts` calls `ownerOf` and `loadedPlugins` only inside function bodies, so look for a module-level read of one of them (or of a `run.ts` export) in `registry.ts` or `types.ts` and move it into a function; `ownerOf` is synchronous, so a lazy `import()` does not fit there. If it still fails, stop and report.
    - `Test timed out in 120000ms` is the known baseline, not a cycle. Report it and go on.

- [ ] **Step 5: Verify the phase.** From the repo root. Three of the repo's checks already fail on the untouched tree (`pnpm lint`, `node tools/test-js.mjs --filter @mini/shell`, `tools/gate.sh --fast`), so "no worse than the start" is the rule where it says so.
  - `pnpm typecheck`. Passing: no errors. Typecheck covers tests (`ui/shell/tsconfig.json` includes `src`), so a bad cast in `run.test.ts` fails here.
  - `pnpm lint`. It exits 1 before this task, so a clean run is not the check. Compare its output with the output recorded at Start: every rule it lists must show a `now` count no higher than before, and no rule may appear under the heading "counts rose or new rules appeared" that was not listed under it at Start. A rule that now shows a lower count than at Start, including one that first appears under "counts fell below the baseline", is an improvement: mention it in the hand-over and do nothing else. Removing the moved code can only lower a count. Do not run `pnpm lint --update`: it refuses to write while any count has risen, and no count is yours to re-record. Report any rule whose count rose.
  - `pnpm lint:style`. Passing: ends with `lint-style: ok`. A new file with no entry in `tools/lint-style-baseline.json` has a budget of zero style literals (colours, font sizes, radii, spacing, shadows, z-indexes, durations), and `run.ts` has none.
  - `node tools/check-case.mjs`. Passing: no errors (it fails when two source paths differ only in letter case; none of the new file names does).
  - `pnpm --filter @mini/shell test`. The full suite fails on the untouched tree: 1 failed file, `src/importOrder.ui.test.ts` (timeout), and 3 unhandled `ReferenceError: document is not defined` errors from `src/frame/paneSettle.ts:110`, reported against `sidebarPair.ui.test.ts` (twice) and `sidebarDndPanes.ui.test.ts`. Passing: no failed file other than `importOrder.ui.test.ts` (it may also pass), no error other than those 3, and a `Tests` passed count of at least the figure recorded at Start plus this task's 38 new tests (37 in `run.test.ts`, 1 in `run.golden.test.ts`), with the same failed file and the same 3 errors as at Start. Any other failing file is this task's fault.
  - Phase-specific checks:
    - `grep -n "from \"../commands\"\|from \"../commandsLoader\"\|from \"../palette/" ui/shell/src/frame/picker/run.ts` returns nothing.
    - `awk '/switch \(item.kind\)/{f=1} f&&/^      case /{print NR": "$0} f&&/^    }$/{exit}' ui/shell/src/frame/Palette.tsx` lists only `action`, `view`, `system`, `agent` and `verb`.
    - `grep -c "copyText\|openChecked" ui/shell/src/frame/Palette.tsx` prints 0.
    - `wc -l ui/shell/src/frame/Palette.tsx` prints the Start figure minus 86: 92 lines removed (`copyText` 8, `TOO_LONG` 1, `openChecked` with its comment 14, the case blocks 7 + 25 + 35, the two sidebar imports 2) and 6 added (one import line, five glue lines).

- [ ] **Step 6: Hand over to the integrator.** Files changed:
  - `ui/shell/src/frame/picker/run.ts` (new)
  - `ui/shell/src/frame/picker/run.test.ts` (new)
  - `ui/shell/src/frame/picker/run.golden.test.ts` (edited: mock wrapper and routing test)
  - `ui/shell/src/frame/Palette.tsx` (edited)

  Also say: the `run.json` hash before and after (equal); the palette test figures before and after (equal); that `pnpm lint` still exits 1 as it did before this task, and the rules whose `now` count differs from the Start output; the full-suite result against the figures recorded at Start (passed count, failed file, errors). Suggested commit message: `Picker: run the 18 core row kinds from run.ts; the old palette calls it`. Agents run no git commands in this repo.

#### Open points the implementer reports, not guesses
- If `types.ts` does not export `PaletteKind` (contract 2.1 says it does), task 2 departs from the contract: report it, do not route around it.
- If `run.golden.test.ts` or `testkit.ts` cannot be extended as step 1(b) says, stop and report. Do not rewrite task 11's code.
- If a golden case for a core kind never reaches `runCore` (the routing test names its id), report the id and the reason.

### Task 15: Move running a row, part 2: ask paths and the rest

**Depends on:** tasks 4 (`picker/risk.ts`), 6 (`picker/registry.ts`) and 14 (`run.ts`, `runRow`, `runEffect`).

**Phase size: 4 files (1 new, 3 edited). Within the limit of five.**

**What this task does.** Task 14 moved 18 of the 23 row kinds into `picker/run.ts`. This task moves what is left that can run without the sheet: asking the agent (the `agent` row, `askAgent`, and the contract's `askFromField`), the three core id rows (a skill row, the link row and the missed-link row), the two ask checks that open `runRow` (a command's own question and a risky command), and the two `runEffect` cases `again` and `command`. After it, `runCore` runs 19 kinds, and the old `switch (item.kind)` in `Palette.tsx` holds four: `action`, `view`, `system` and `verb`.

**Six points where this task does less, or does it differently, than the contract's wording. Read them before step 4.**
1. **Nothing new calls `runRow`'s two ask checks yet.** The old palette cannot build a `RunEnv` (task 14, departure 1), and tasks 19 and 20 keep running rows in `Palette.tsx` (task 19 says so; task 20 uses `run.ts` only for `askFromField`). So `commandQuestion` and `commandAsks` stay in the old `run` (the two checks at the top of `run`, already turned into `dispatchForm({ type: "ask", ... })` by task 12) and are also written into `runRow`, where only tests and the later engine call them. The two copies must agree; the test below fixes the shape of the new one. Roadmap phase 99a deletes the old palette's copy together with `Palette.tsx` and keeps the one in `run.ts`.
2. **`runIdRow` is new and temporary.** The skill row, `LINK_MISS_ID` and `LINK_ROW_ID` (contract 9.1 step 3) are checked by row id, not by kind, and the old palette must run them too. So they live in `runIdRow(item, env: CoreEnv): RunResult | null`, which `runRow` calls and the old `run` calls with its own `coreEnv`. It returns `null` for any other row. Like `CoreEnv`, it is temporary; contract 9.5 lists it and roadmap phase 99a deletes it (its three rows move into `runRow`'s step 3, as contract 9.1 says).
3. **`tooLong` becomes a result.** Today `tooLong` (`const tooLong =` in `Palette.tsx`) is `if (!standalone || paletteFits(payload)) return false; setSaid(TOO_LONG); setRefusedLong(true); return true;`. In `run.ts` it is a private `refuseLong(payload, standalone): RunResult | null` that returns `{ stay: [{ type: "said", text: TOO_LONG }] }` and sets nothing. The old palette applies the result with the small applier in step 4b item 4. `paletteFits` is `state/desktopBridge.ts:277`.
4. **`askFromField` does not use the form.** Contract 9 says it "acts only with trimmed text and an agent". It does not check `view.query` and does not look at the form, since the engine (task 20) passes the field text in.
5. **Not moved, and nobody owns them yet.** `action`, `view`, `system` and `verb` stay in the old `switch`. They use `dispatchForm`, `runWith`, `setScope`, `setQ`, `setClue` and `pickSnippet`, which only the engine can offer, and `system` imports `./palette/quit` dynamically, which `run.ts` must not do statically. No task from 16 to 20 claims them; roadmap phase 24b does (and 24a first builds the `RunEnv` they need). See the open points. Lab rows are `view` rows with their own ids; they stay in the old `run`, ahead of the switch, as today.
6. **What proves this task.** The roadmap's "Done when" for this phase is met as it is written: the `run.json` cases of the moved kinds match, compared through the old palette as in task 14; the old switch still holds `action`, `view`, `system` and `verb` (point 5); and the queued-`command` case is proved by its own test file, `run.command.test.ts`, with the real `commandsLoader`. What `run.json` holds for `command` is read in step 1, which says what to do when it holds no such case. `run.json` is frozen: this task does not edit it.

**Files:**
- Modify: `ui/shell/src/frame/picker/run.ts` (task 14's file)
- Modify: `ui/shell/src/frame/picker/run.test.ts` (task 14's file)
- Create: `ui/shell/src/frame/picker/run.command.test.ts`
- Modify: `ui/shell/src/frame/Palette.tsx`: `askAgent`, the skill and link rows in `run`, the `agent` case, a small applier, imports. Anchors are in step 4b.
- Test: `ui/shell/src/frame/picker/run.test.ts`, `ui/shell/src/frame/picker/run.command.test.ts`. Task 11's `run.golden.test.ts` is run but not edited: its routing test (task 14) reads `CORE_KINDS`, so it follows the change by itself.

**Interfaces:**
- Consumes (earlier tasks):
  - From task 14 (`./run`): `CoreEnv`, `CORE_KINDS`, `TOO_LONG`, `runCore`, `runRow`, `runEffect`.
  - From task 4 (`./risk`): `commandAsks(it)` and `commandAskSentence(it)`.
  - From task 6 (`./registry`): `ownerOf`, `loadedPlugins`.
  - From task 2 (`./types`): `PaletteItem`, `RunAgain`, `RunEnv`, `RunOpts`, `RunResult`, `Effect`, `FormEvent`, `Intent`.
  - `FormState` ask member: `{ kind: "ask"; title: string; rowId: string; sentence: string; label: string; danger: boolean; question: boolean; name?: string; then: RunAgain }` (contract 2.5).
  - `RunAgain` member used: `{ op: "row"; item: PaletteItem; opts: RunOpts }`.
  - `Effect` members used: `{ do: "again"; again: RunAgain }` and `{ do: "command"; id: string }`.
  - Existing code, imported by `Palette.tsx` today (except the last). The paths are written as `picker/run.ts` imports them: `commandQuestion` from `../paneCommands`; `isSkillRow`, `startPaneSkill` from `../palette/agentSkills`; `LINK_MISS_ID`, `LINK_ROW_ID` from `../palette/linkRow`; `openLink` from `../../state/openUrl`; `dispatchPalettePayload`, `paletteFits` from `../../state/desktopBridge`; `agentApp`, `focusView`, `openView`, `toast` from `../../state/store`; `framesOf`, `post` from `../bridge`; `focusFrontView` from `../focusReturn`. Not imported by `Palette.tsx`: `runCommandSoon` from `../commandsLoader` (the palette imports `runCommand` from `./commands`; `run.ts` must use the loader and never import `../commands`).
- Produces (all from `picker/run.ts`):
  ```ts
  export function askAgent(text: string): boolean;                       // moved unchanged from Palette.tsx (contract 9)
  export type AskEnv = Pick<RunEnv, "agent" | "standalone" | "close">;   // contract 9: what askFromField reads; Task 20 builds one
  export function askFromField(query: string, env: AskEnv): RunResult;   // contract 9
  export function runIdRow(item: PaletteItem, env: CoreEnv): RunResult | null;   // new, temporary (point 2)
  ```
  `CORE_KINDS` now has 19 members: task 14's 18 and `agent`. `runCore` handles `agent`. `runRow` now follows contract 9.1 in full: ask checks, owner, id rows, kind switch. `runEffect` now runs `standalone`, `run`, `again` and `command`; every other `do` still throws `runEffect: "<do>" is not run here yet`.

**Behaviour, as it is today.** The line numbers below are `Palette.tsx` as of today only; the anchors in step 4b find the code after tasks 1-14 have moved it.
- `askAgent(text)`: no agent app → `toast("Install an agent app to ask it things.", { icon: "agent" })` and `false`. Else `openView({ appId: ag.id, params: { prompt: text, source: "palette" }, placement: "beside" })`; each frame of the agent that is `ready` gets `post(f, { type: "command", name: "palette.ask", args: { text } })`; `true`.
- The `agent` row, `data: { text }` (`:1407-1414`): if standalone and `!paletteFits({ kind: "agent", text })` → refuse (said `TOO_LONG`, nothing closes). Else `env.close()`; standalone → send `{ kind: "agent", text }`; else `askAgent(text)`. The text is **not** trimmed.
- `askFromField(query, env)` (Cmd/Ctrl+Return, `:1574-1583`): `text = query.trim()`; with no text or no `env.agent` → `{ stay: [] }` and nothing happens. Else the same refuse, close, send or ask as the row, with the trimmed text. Result `{ closed: true }`.
- The skill row `isSkillRow(item)`, `data: { skill, itemId }` (`:1311-1318`): `env.close()`; `focusView(itemId)`; `focusFrontView()`; `void startPaneSkill(itemId, skill.name).then(r => { if (!r.ok) toast(r.message, { icon: "warn" }) })`. `{ closed: true }`. No standalone branch.
- `LINK_MISS_ID` (`:1322`): `{ stay: [{ type: "said", text: "Nothing opens from that link." }] }`, nothing closes.
- `LINK_ROW_ID`, `data: { url }` (`:1323-1329`): refuse when too long, with payload `{ kind: "openUrl", url }`. Else `env.close()`; standalone → send `{ kind: "openUrl", url }`, else `openLink(url)`.
- `PASTED_MISS_ID` (`:1320`) is **not** here. Contract 9.1 gives it to the copycall plug-in (a lab).
- `runRow` step 1: for `item.kind === "view"` and `!opts.asked`, `commandQuestion((item.data as { command?: string } | undefined)?.command, { always: env.standalone })` that is not null (a `view` row with no `data` is asked nothing, and does not throw), and for any row with `!opts.asked` and `commandAsks(item)`, the result is `{ stay: [{ type: "form", event: { type: "ask", ask } }] }`, with `ask` as in the two tests below. `then` is `{ op: "row", item, opts }`. The question ask has `danger: false, question: true, sentence: q.line, label: q.button, name: item.title`; the risky ask has `danger: true, question: false, sentence: commandAskSentence(item), label: item.title`. Both have `title: item.title` and `rowId: item.id`.
- `runEffect` `again`, `op: "row"`: `runRow(again.item, { ...again.opts, asked: true }, env)`. The other two ops (`action`, `plugin`) throw `runEffect: "again/<op>" is not run here yet`.
- `runEffect` `command`: standalone → send `{ kind: "command", command: id }` (the payload shape is `Palette.tsx` today's; step 1 checks it), else `runCommandSoon(id)`; `{ closed: true }`. It does not close (the result that carried the effect already closed).

#### Steps

- [ ] **Step 1: Read, with these searches.** Re-read each file before you edit it, and again after.
  - **Record the starting figures before the first edit** (write them down; steps 5 and 6 compare with them; "the start" in step 6 means these figures, taken now on the tree Task 14 left, not the figures of the plan's starting point in the head). From the repo root: `pnpm lint` (keep the output: it exits 1 on the untouched tree; write down each rule it lists with its `now` count); `pnpm --filter @mini/shell test` (about 140 s; write down the `Test Files` and `Tests` lines, the failed file and the unhandled errors).
  - `Palette.tsx`, around each of these anchors, in ranges of at most 150 lines (line numbers are as of today only; tasks 1-14 have moved them): `function askAgent(text: string)` (task 1 un-exports it, so no `export` precedes it; the anchor matches either way), `const tooLong =`, `// One of the focused Agent's skills (SRC-21)`, `case "agent": {`, `e.key === "Enter" && (e.metaKey || e.ctrlKey)` and the button text `Ask the agent instead` (that line is very long: use `cut -c1-400` in a shell if a read comes back as a picture).
  - Search `Palette.tsx` for `askAgent(` and `kind: "command"` and `kind: "agent"`. Write down each call site. Expected `askAgent(`: the declaration, the agent case, the Cmd+Return handler and the button (four hits). The `command` payload's real key (`command`) is what `runEffect` must send; if it is not `command`, use the real key and say so in your report.
  - Search `ui/shell/src` for `askAgent` as a word outside `Palette.tsx` and `picker/`. Only an import of it from `Palette` counts: a static `import ... from ".../Palette"`, a dynamic `import(".../Palette")` followed by `.askAgent`, or a `vi.mock` of `Palette` that names it. The command name `"browser.askAgent"` and comments do not count. Today none counts. If one does, keep `export { askAgent } from "./picker/run"` in `Palette.tsx`.
  - Read `picker/run.ts` and `picker/run.test.ts` from task 14 in full (ranges of at most 150 lines). Write down: the helpers `row(kind, data, id?)`, `core(standalone?)` and `full(standalone?)`, the mock block, the `beforeEach` and `afterEach`, and the two tests in `describe("the core kinds")` that step 2a edits.
  - Read `picker/risk.ts` (task 4) for the exact signatures of `commandAsks` and `commandAskSentence`.
  - Search `palette/agentSkills.ts` for `isSkillRow`. Write down whether it is a type guard and what shape `item.data` has.
  - Search `picker/runRecording.fixtures.ts` and `picker/__golden__/run.json` (task 11) for `command`, `agent`, `link`. Write down which of the cases of this task are recorded. If the queued-before-load `command` case is not, do not add it to `run.json`; `run.command.test.ts` proves it.

- [ ] **Step 2: Write the failing tests.**

  **2a. Extend `picker/run.test.ts`.** Put the changes next to the mocks task 14 wrote and follow their style: `vi.mock(path, async (orig) => ({ ...(await orig<typeof import(path)>()), ... }))`, with `vi.hoisted` for shared spies. A factory mock without the `orig` spread drops every other export. The real `../../state/store` calls `tapFrameMessages` (from `../bridge`) when it loads, so a `../bridge` mock without the spread makes the whole file fail at import.
  - Add `const agentSlot = vi.hoisted(() => ({ value: null as { id: string } | null }));`. `agentApp` is a read-only `computed` in the store: the tests assign to this slot, never to the real signal.
  - In task 14's `../../state/store` mock, add `focusView: vi.fn()` and `agentApp: agentSlot`. In its `../../state/desktopBridge` mock, add `paletteFits: vi.fn(() => true)`. In its `../../state/openUrl` mock, add `openLink: vi.fn(() => true)` next to `openUrl`.
  - New mocks: `../commandsLoader` (`() => ({ runCommandSoon: vi.fn(() => true) })`), `../paneCommands` (`() => ({ commandQuestion: vi.fn(() => null) })`), `../palette/agentSkills` (`() => ({ isSkillRow: vi.fn(() => false), startPaneSkill: vi.fn() })`) and `../bridge` (`async (orig) => ({ ...(await orig<typeof import("../bridge")>()), framesOf: vi.fn(() => []), post: vi.fn() })`). `../palette/linkRow` is not mocked: the tests use its real ids.
  - Task 14's `afterEach` runs `vi.clearAllMocks()`, which clears calls but keeps values set with `mockReturnValue`. So add these to task 14's existing `beforeEach` (not a second one): `agentSlot.value = { id: "agent-app" }; vi.mocked(paletteFits).mockReturnValue(true); vi.mocked(ownerOf).mockReturnValue(null); vi.mocked(isSkillRow).mockReturnValue(false); vi.mocked(commandQuestion).mockReturnValue(null); vi.mocked(framesOf).mockReturnValue([]); vi.mocked(startPaneSkill).mockResolvedValue({ ok: true } as never);`. Without them a value one test sets leaks into the next: a skill row that stays a skill row, a question that stays asked.

  Edit two tests in task 14's `describe("the core kinds")`. (1) The list test becomes `names the 19 kinds this file runs and none of the four still in the old switch`: put `"agent"` first in the sorted list (it sorts before `"app"`) and make the negative loop `["action", "view", "system", "verb"]`. (2) `refuses a kind that is not moved yet` now uses `row("verb", {})` and expects `'runCore: the "verb" row is not run here yet'`; `close` is still not called. `agent` is no longer refused.

  Add these imports to task 14's. `ownerOf`, `loadedPlugins`, `TOO_LONG`, `navigate`, `openView`, `toast`, `dispatchPalettePayload`, `focusFrontView`, `runCore`, `runEffect`, `runRow` and the types `PaletteItem` and `RunEnv` are already imported there. New: `askAgent`, `askFromField`, `runIdRow` from `./run`; `commandQuestion` from `../paneCommands`; `isSkillRow`, `startPaneSkill` from `../palette/agentSkills`; `runCommandSoon` from `../commandsLoader`; `framesOf`, `post` from `../bridge`; `paletteFits` (into the existing `../../state/desktopBridge` import), `focusView` (into the existing `../../state/store` import) and `openLink` (into the existing `../../state/openUrl` import); `LINK_MISS_ID`, `LINK_ROW_ID` from `../palette/linkRow`. Then add these tests. `full(standalone)` and `core(standalone)` are task 14's helpers. Add the block below after task 14's last `describe`, in the same scope as `full`; its first line declares `withAgent`, so it must stay above the `describe` blocks that use it.
  ```ts
  const withAgent = (standalone = false) => ({ ...full(standalone), agent: { id: "agent-app" } }) as unknown as RunEnv;

  describe("askAgent", () => {
    it("with no agent app: says so in a toast and returns false", () => {
      agentSlot.value = null;
      expect(askAgent("hi")).toBe(false);
      expect(toast).toHaveBeenCalledWith("Install an agent app to ask it things.", { icon: "agent" });
      expect(openView).not.toHaveBeenCalled();
    });
    it("opens the agent beside and posts palette.ask to each ready frame only", () => {
      const ready = { ready: true }, loading = { ready: false };
      vi.mocked(framesOf).mockReturnValue([ready, loading] as never);
      expect(askAgent("hi")).toBe(true);
      expect(openView).toHaveBeenCalledWith({ appId: "agent-app", params: { prompt: "hi", source: "palette" }, placement: "beside" });
      expect(post).toHaveBeenCalledTimes(1);
      expect(post).toHaveBeenCalledWith(ready, { type: "command", name: "palette.ask", args: { text: "hi" } });
    });
  });

  describe("the agent row and askFromField", () => {
    const agentRow = (text: string) => row("agent", { text });
    it("the row sends the text untrimmed: close first, then the agent", () => {
      expect(runCore(agentRow("  hi  "), {}, core())).toEqual({ closed: true });
      expect(openView).toHaveBeenCalledWith(expect.objectContaining({ params: { prompt: "  hi  ", source: "palette" } }));
    });
    it("askFromField trims and sends in the window", () => {
      const env = withAgent();
      expect(askFromField("  hi  ", env)).toEqual({ closed: true });
      expect(env.close).toHaveBeenCalledTimes(1);
      expect(openView).toHaveBeenCalledWith(expect.objectContaining({ params: { prompt: "hi", source: "palette" } }));
    });
    it("standalone: close, then dispatch, and no view opens", () => {
      const env = withAgent(true);
      expect(askFromField("hi", env)).toEqual({ closed: true });
      expect(dispatchPalettePayload).toHaveBeenCalledWith({ kind: "agent", text: "hi" });
      before(close, vi.mocked(dispatchPalettePayload));
      expect(openView).not.toHaveBeenCalled();
    });
    it("too long, standalone: says TOO_LONG, closes nothing, sends nothing (the row and the field agree)", () => {
      vi.mocked(paletteFits).mockReturnValue(false);
      const said = { stay: [{ type: "said", text: TOO_LONG }] };
      const env = withAgent(true);
      expect(askFromField("x".repeat(9), env)).toEqual(said);
      expect(runCore(agentRow("x".repeat(9)), {}, core(true))).toEqual(said);
      expect(paletteFits).toHaveBeenCalledWith({ kind: "agent", text: "x".repeat(9) });
      expect(env.close).not.toHaveBeenCalled();
      expect(dispatchPalettePayload).not.toHaveBeenCalled();
    });
    it("measures the trimmed text, not the padding around it (Review Focus 4)", () => {
      vi.mocked(paletteFits).mockImplementation((p: Record<string, unknown>) => String(p.text ?? "").length <= 5);
      const env = withAgent(true);
      expect(askFromField("   hello   ", env)).toEqual({ closed: true });   // 11 characters typed, 5 sent
      expect(dispatchPalettePayload).toHaveBeenCalledWith({ kind: "agent", text: "hello" });
    });
    it("too long in the window is fine: paletteFits is not asked", () => {
      vi.mocked(paletteFits).mockReturnValue(false);
      expect(askFromField("x".repeat(9), withAgent())).toEqual({ closed: true });
      expect(paletteFits).not.toHaveBeenCalled();
    });
    it("does nothing with blank text, or with no agent", () => {
      const env = withAgent();
      expect(askFromField("   ", env)).toEqual({ stay: [] });
      expect(askFromField("hi", { ...env, agent: null } as RunEnv)).toEqual({ stay: [] });
      expect(env.close).not.toHaveBeenCalled();
      expect(openView).not.toHaveBeenCalled();
    });
  });

  describe("runIdRow", () => {
    it("is null for any other row", () => { expect(runIdRow(row("note", {}), core())).toBeNull(); });
    it("the missed link says so and stays", () => {
      expect(runIdRow(row("view", {}, LINK_MISS_ID), core())).toEqual({ stay: [{ type: "said", text: "Nothing opens from that link." }] });
    });
    it("the link row: window opens the link, standalone sends it, too long refuses first", () => {
      const link = row("view", { url: "mini://open?x=1" }, LINK_ROW_ID);
      expect(runIdRow(link, core())).toEqual({ closed: true });
      expect(openLink).toHaveBeenCalledWith("mini://open?x=1");
      vi.clearAllMocks();
      expect(runIdRow(link, core(true))).toEqual({ closed: true });
      expect(dispatchPalettePayload).toHaveBeenCalledWith({ kind: "openUrl", url: "mini://open?x=1" });
      expect(openLink).not.toHaveBeenCalled();
      vi.mocked(paletteFits).mockReturnValue(false);
      expect(runIdRow(link, core(true))).toEqual({ stay: [{ type: "said", text: TOO_LONG }] });
    });
    it("a skill row closes, focuses the view and its front, then starts the skill; a failed start toasts", async () => {
      vi.mocked(isSkillRow).mockReturnValue(true);
      vi.mocked(startPaneSkill).mockResolvedValue({ ok: false, message: "No such skill" } as never);
      const skill = row("agent", { skill: { name: "review" }, itemId: "pane-1" }, "skill:review");
      expect(runIdRow(skill, core())).toEqual({ closed: true });
      expect(focusView).toHaveBeenCalledWith("pane-1");
      expect(focusFrontView).toHaveBeenCalledTimes(1);
      expect(startPaneSkill).toHaveBeenCalledWith("pane-1", "review");
      await Promise.resolve(); await Promise.resolve();
      expect(toast).toHaveBeenCalledWith("No such skill", { icon: "warn" });
    });
  });

  describe("runRow, the ask checks and the id rows", () => {
    const cmd = (command: string, extra: Partial<PaletteItem> = {}) => ({ ...row("view", { command }, "cmd:1"), ...extra });
    it("a command's own question becomes an ask that holds the row", () => {
      vi.mocked(commandQuestion).mockReturnValue({ line: "Tile first?", button: "Tile" });
      const item = cmd("layout.tile");
      expect(runRow(item, {}, full())).toEqual({ stay: [{ type: "form", event: { type: "ask", ask: {
        kind: "ask", title: "T", rowId: "cmd:1", sentence: "Tile first?", label: "Tile", name: "T", danger: false, question: true,
        then: { op: "row", item, opts: {} } } } }] });
      expect(commandQuestion).toHaveBeenCalledWith("layout.tile", { always: false });
    });
    it("the question is asked in the floating picker whatever needed() says", () => {
      vi.mocked(commandQuestion).mockReturnValue(null);
      vi.mocked(ownerOf).mockReturnValue({ run: () => ({ closed: true as const }) } as never);   // a view row is not run by runCore yet
      runRow(cmd("layout.tile"), {}, full(true));
      expect(commandQuestion).toHaveBeenCalledWith("layout.tile", { always: true });
    });
    it("only view rows are asked the question", () => {
      vi.mocked(commandQuestion).mockReturnValue({ line: "?", button: "Go" });
      expect(runRow(row("setting", { route: "x" }), {}, full())).toEqual({ closed: true });
      expect(commandQuestion).not.toHaveBeenCalled();
    });
    it("a view row with no data is asked nothing and does not throw", () => {
      vi.mocked(ownerOf).mockReturnValue({ run: () => ({ closed: true as const }) } as never);
      expect(runRow(row("view", undefined), {}, full())).toEqual({ closed: true });
      expect(commandQuestion).toHaveBeenCalledWith(undefined, { always: false });
    });
    it("a risky command asks once, with danger and the row's title as the button", () => {
      vi.mocked(commandQuestion).mockReturnValue(null);
      const item = cmd("tape.forgetHour", { title: "Forget the last hour", sub: "Wipe history", icon: "trash" });
      const r = runRow(item, {}, full());
      expect(r).toMatchObject({ stay: [{ type: "form", event: { type: "ask", ask: { danger: true, question: false, label: "Forget the last hour", rowId: "cmd:1", then: { op: "row", item, opts: {} } } } }] });
    });
    it("the second press (asked) skips both asks and goes on to the owner", () => {
      vi.mocked(commandQuestion).mockReturnValue({ line: "?", button: "Go" });
      const owner = { run: vi.fn(() => ({ closed: true as const })) };
      vi.mocked(ownerOf).mockReturnValue(owner as never);
      const item = cmd("tape.forgetHour", { icon: "trash" });
      expect(runRow(item, { asked: true }, full())).toEqual({ closed: true });
      expect(commandQuestion).not.toHaveBeenCalled();
      expect(owner.run).toHaveBeenCalledWith(item, { asked: true }, expect.anything());
    });
    it("the owner runs before the id rows and the kind switch", () => {
      const owner = { run: vi.fn(() => ({ closed: true as const })) };
      vi.mocked(ownerOf).mockReturnValue(owner as never);
      expect(runRow(row("view", {}, LINK_MISS_ID), {}, full())).toEqual({ closed: true });
      expect(owner.run).toHaveBeenCalledTimes(1);
    });
    it("the missed link reaches runIdRow, and the agent row reaches runCore", () => {
      expect(runRow(row("view", {}, LINK_MISS_ID), {}, full())).toEqual({ stay: [{ type: "said", text: "Nothing opens from that link." }] });
      expect(runRow(row("agent", { text: "hi" }), {}, withAgent())).toEqual({ closed: true });
    });
    it("a skill row is a kind `agent` row, and runRow runs it as a skill before the kind switch", () => {
      vi.mocked(isSkillRow).mockReturnValue(true);
      const skill = row("agent", { skill: { name: "review" }, itemId: "pane-1" }, "skill:review");
      expect(runRow(skill, {}, withAgent())).toEqual({ closed: true });
      expect(startPaneSkill).toHaveBeenCalledWith("pane-1", "review");
      expect(openView).not.toHaveBeenCalled();                    // not sent to the agent as text
    });
  });

  describe("runEffect, again and command", () => {
    it("again runs the row it holds, as asked, even if another row is current", () => {
      const item = row("setting", { route: "x" }, "setting:held");
      expect(runEffect({ do: "again", again: { op: "row", item, opts: { fromList: true } } }, row("note", {}), full())).toEqual({ closed: true });
      expect(navigate).toHaveBeenCalledWith("x");
    });
    it("again of an action or a plug-in is not run here yet", () => {
      expect(() => runEffect({ do: "again", again: { op: "action", actionId: "a", input: {}, viaBar: false } }, null, full())).toThrow('runEffect: "again/action" is not run here yet');
    });
    it("command: window runs it by name; standalone sends it; neither closes", () => {
      const env = full();
      expect(runEffect({ do: "command", id: "layout.tile" }, null, env)).toEqual({ closed: true });
      expect(runCommandSoon).toHaveBeenCalledWith("layout.tile");
      expect(env.close).not.toHaveBeenCalled();
      const sa = full(true);
      expect(runEffect({ do: "command", id: "layout.tile" }, null, sa)).toEqual({ closed: true });
      expect(dispatchPalettePayload).toHaveBeenCalledWith({ kind: "command", command: "layout.tile" });
      expect(runCommandSoon).toHaveBeenCalledTimes(1);
    });
  });
  ```
  The two skill-row and link tests use `core(standalone?)` from task 14's tests (it returns a `CoreEnv`). If it is not named that, use the name you wrote down in step 1.

  **2b. Create `picker/run.command.test.ts`.** The queued case, with the real `commandsLoader` and a mocked `../commands`:
  ```ts
  // @vitest-environment happy-dom
  import { describe, expect, it, vi } from "vitest";

  const runCommand = vi.hoisted(() => vi.fn((_name: string) => true));
  vi.mock("../bridge", async (orig) => ({ ...(await orig<typeof import("../bridge")>()), handleCentrally: vi.fn() }));
  vi.mock("../commands", () => ({ runCommand, reviewFromApp: vi.fn(), answerFromApp: vi.fn() }));
  vi.mock("../paneCommands", () => ({ commandQuestion: vi.fn(() => null) }));
  vi.mock("../palette/agentSkills", () => ({ isSkillRow: vi.fn(() => false), startPaneSkill: vi.fn() }));
  vi.mock("./registry", () => ({ ownerOf: vi.fn(() => null), loadedPlugins: vi.fn(() => []) }));
  vi.mock("../../state/desktopBridge", async (orig) => ({ ...(await orig<typeof import("../../state/desktopBridge")>()), dispatchPalettePayload: vi.fn(), paletteFits: vi.fn(() => true) }));

  import { runEffect } from "./run";
  import type { RunEnv } from "./types";

  describe("the command effect before the command list has loaded", () => {
    it("is taken at once and runs, once, as soon as the list loads (frame/commandsLoader.ts runCommandSoon)", async () => {
      const env = { standalone: false, actions: [], close: vi.fn() } as unknown as RunEnv;
      expect(runEffect({ do: "command", id: "layout.tile" }, null, env)).toEqual({ closed: true });
      expect(runCommand).not.toHaveBeenCalled();                     // the list has not loaded
      await vi.waitFor(() => expect(runCommand).toHaveBeenCalledWith("layout.tile"));
      expect(runCommand).toHaveBeenCalledTimes(1);
    });
    it("two commands before the load run in the order they came", async () => {
      runCommand.mockClear();
      const env = { standalone: false, actions: [], close: vi.fn() } as unknown as RunEnv;
      runEffect({ do: "command", id: "a" }, null, env);
      runEffect({ do: "command", id: "b" }, null, env);
      await vi.waitFor(() => expect(runCommand).toHaveBeenCalledTimes(2));
      expect(runCommand.mock.calls.map((c) => c[0])).toEqual(["a", "b"]);
    });
  });
  ```
  Note: the second test runs after the list has loaded, so `runCommandSoon` runs at once. It still proves the order. The queued case is the first test only. If `commandsLoader`'s module state makes the first test pass for the wrong reason (for example the list was loaded by an import in an earlier test), the file must stay at these two tests in this order.
  Only `../commands` stands in for the module this test is about. `../paneCommands`, `../palette/agentSkills` and `./registry` are mocked so that importing `./run` loads little; the store and `commandsLoader` are real. If importing `./run` fails because a mock has no export that some module reads, spread `orig` for that module, as `../bridge` does; do not change what the tests expect.

  `picker/run.golden.test.ts` needs no edit. Task 14's routing test derives its expected kinds from `CORE_KINDS` and `RUN_CASES`, so adding `agent` to `CORE_KINDS` (step 4a item 5) is the whole change. Do not touch `run.json`.

- [ ] **Step 3: Run them and see them fail.** From the repo root:
  - `pnpm --filter @mini/shell test src/frame/picker/run.test.ts`. Expected: failures, and these only: `askAgent`, `askFromField` and `runIdRow` are not exported (`is not a function`); the two edited tests of `describe("the core kinds")` (`agent` is not in `CORE_KINDS`: this is the list test only; the edited `refuses a kind that is not moved yet` test uses `verb`, which is already refused after Task 14, so it passes before and after this task and is a guard, not a failing test: do not look for a failure there); the `agent` row tests; the `runRow` ask-check and id-row tests, except three that pass before and after this task and are guards, not failing tests: `only view rows are asked the question`, `the second press (asked) skips both asks and goes on to the owner` and `the owner runs before the id rows and the kind switch` (do not look for a failure in them); and the `again` and `command` tests (`"again" is not run here yet`). A failure at import, such as `No "tapFrameMessages" export is defined on the mock`, is a fault in a mock: fix the mock (spread `orig`) and run again.
  - `pnpm --filter @mini/shell test src/frame/picker/run.command.test.ts`. Expected: both tests fail with `runEffect: "command" is not run here yet`. Check that this is the message. A failure at import means a mock dropped an export: spread `orig` for that module and run again.
  - `pnpm --filter @mini/shell test src/frame/picker/run.golden.test.ts`. Expected: passes. The routing test reads `CORE_KINDS`, so it cannot fail before the change.

- [ ] **Step 4: Implement.**

  **4a. Edit `picker/run.ts`.** Re-read it first. Add imports: `agentApp`, `focusView` (with the existing `../../state/store` import), `paletteFits` (with `dispatchPalettePayload`), `framesOf`/`post` from `../bridge`, `commandQuestion` from `../paneCommands`, `isSkillRow`/`startPaneSkill` from `../palette/agentSkills`, `LINK_MISS_ID`/`LINK_ROW_ID` from `../palette/linkRow`, `openLink` (with `openUrl`), `runCommandSoon` from `../commandsLoader`, `commandAsks`/`commandAskSentence` from `./risk`. Do **not** import `../commands`. Then:
  1. `askAgent`: move `function askAgent(text: string)` from its first line to its closing brace (9 lines today) into `run.ts`, body unchanged, and write it there as `export function askAgent(text: string)`: task 1 un-exports it in `Palette.tsx`, so add `export` (if the line already starts with `export`, leave it).
  2. A private `refuseLong(payload: Record<string, unknown>, standalone: boolean): RunResult | null`: `!standalone || paletteFits(payload) ? null : { stay: [{ type: "said", text: TOO_LONG }] }`.
  3. A private `sendAsk(text: string, env: Pick<RunEnv, "standalone" | "close">): RunResult`: `refuseLong({ kind: "agent", text }, env.standalone)` if it returns a result, return it; else `env.close()`; standalone → `sendStandalone({ kind: "agent", text })`, else `askAgent(text)`; `{ closed: true }`. The row (`runCore`) and `askFromField` both call it, so they cannot drift.
  4. `askFromField(query, env)`: `const text = query.trim(); if (!text || !env.agent) return { stay: [] }; return sendAsk(text, env);`.
  5. `CORE_KINDS`: add `"agent"`. In `runCore` add `case "agent": return sendAsk((item.data as { text: string }).text, env);`. Update the comment on `CORE_KINDS` ("the 19 kinds") and the not-moved list in the thrown message's comment.
  6. `runIdRow(item, env)`: in this order: `isSkillRow(item)` → close, `focusView(itemId)`, `focusFrontView()`, `void startPaneSkill(...).then(...)`, `{ closed: true }`; `item.id === LINK_MISS_ID` → the said result; `item.id === LINK_ROW_ID` → `refuseLong({ kind: "openUrl", url }, standalone)` or close and send or `openLink(url)`; else `null`.
  7. `runRow`: before the owner step, add step 1. The question is `const q = !opts.asked && item.kind === "view" ? commandQuestion((item.data as { command?: string } | undefined)?.command, { always: env.standalone }) : null;` (keep the `?.`: a `view` row can have no `data`), and the risky check is `!opts.asked && commandAsks(item)`. Build the ask like this (the question one shown; the risky one differs as in the behaviour list). Test the question with plain truthiness (`if (q) ...`), not `!== null`:
     ```ts
     const ask = (a: { sentence: string; label: string; danger: boolean; question: boolean; name?: string }): RunResult =>
       ({ stay: [{ type: "form", event: { type: "ask", ask: { kind: "ask", title: item.title, rowId: item.id, ...a, then: { op: "row", item, opts } } } }] });
     ```
     Then after the owner step and before `runCore`: `const id = runIdRow(item, coreEnv); if (id) return id;`. Here `coreEnv` is the `CoreEnv` that `runRow` already builds for its `runCore` call (task 14); if it is built inline, give it a name and use that name in both calls.
  8. `runEffect`: add `again` (row only; the other ops throw `runEffect: "again/<op>" is not run here yet`) and `command`.

  **4b. Edit `ui/shell/src/frame/Palette.tsx`.** Line numbers are as of today; tasks 1-14 have moved them. Each edit has an anchor. Re-read before each edit.
  1. **Imports.** Task 14 left exactly `import { CORE_KINDS, TOO_LONG, runCore } from "./picker/run";` in `Palette.tsx`. Replace the braces of that import so that it reads `import { CORE_KINDS, TOO_LONG, askAgent, runCore, runIdRow } from "./picker/run";` (add the two new names, keep the rest; do not add a second import from the same module). Add `RunResult` to the type import from `./picker/types` (add one if there is none). Then search each of these names in `Palette.tsx` as a word and remove it from its import only when no use remains: `framesOf` and `post` (`./bridge`), `startPaneSkill` (`./palette/agentSkills`), `openLink` (`../state/openUrl`), `LINK_ROW_ID` (`./palette/linkRow`). A hit inside a comment is not a use: today `openLink` also appears in a comment (`Palette.tsx:556`, "a Mini link"), which does not count, so judge by code only (a call, a reference, a type use). Expected today: all five go. These stay, because other code uses them: `isSkillRow` (the row-drawing code), `LINK_MISS_ID` (`cur?.id === LINK_MISS_ID`), `agentApp`, `focusView`, `openView` (the `view` case), `toast`, `paletteFits` (`tooLong`), `focusFrontView` and `dispatchPalettePayload`. A name left unused is a lint rise; a name removed while it is still used is a type error.
  2. **`askAgent`.** Delete `function askAgent(text: string) {...}` from its first line to its closing brace, with its `export` if it still has one (anchor inside it: `const params = { prompt: text, source: "palette" };`). If an `export { askAgent }` statement exists in `Palette.tsx` and step 1 found no user outside `Palette.tsx`, remove it too. The callers (the `agent` case until step 5 removes it, the Cmd+Return handler and the button) now read the import.
  3. **The skill row and the link rows in `run`.** Replace the skill-row block (from the comment `// One of the focused Agent's skills (SRC-21)` to its closing brace) with the three lines below. Delete the comment `// A Mini link: open what it names ...`, the `LINK_MISS_ID` line and the `if (item.id === LINK_ROW_ID)` block. Keep the `PASTED_MISS_ID` line and its comment, now directly after the new lines:
     ```ts
     const coreEnv = { standalone, close, actions, afterOpen: onStage };
     const idRun = runIdRow(item, coreEnv);
     if (idRun) { applyStay(idRun); return; }
     ```
     `coreEnv` is declared here, once, at the top level of `run`. Task 14's `if (CORE_KINDS.has(item.kind))` block, further down in `run`, passes `coreEnv` instead of its inline object.
  4. **The applier.** Declare `applyStay` as a `const` arrow function in the component body, immediately above `const run = (item: PaletteItem | undefined`, after `setSaid`, `setRefusedLong`, `setQ` and `input` exist, so that every call in `run` can see it. `applyStay(r: RunResult)`: when `r` has `stay`, for each `text` intent `setQ(value)` and focus the input (as task 14 does today); for each `said` intent `setSaid(text)` and, when `text === TOO_LONG`, `setRefusedLong(true)`. Replace task 14's inline `stay` loop in its `CORE_KINDS` block with `applyStay(r)`, so both call sites use it.
  5. **The `agent` case.** Delete `case "agent": {...}` (anchor: `const text = (item.data as { text: string }).text;`). `CORE_KINDS` now has `agent`, so the existing `if (CORE_KINDS.has(item.kind))` block runs it. Keep the tail of the switch (`action`, `view`, `system`, `verb`) as it is.
  6. **Leave alone:** the Cmd/Ctrl+Return handler and the "Ask the agent instead" button. They keep their own `tooLong`, `close` and send, as today. Task 20 replaces the first with `askFromField`.
  7. **`tooLong`.** It is still used by the form's Run, the confirmed run, the verb run and `runHit`. Keep it; only the two moved callers (`agent`, link row) stop using it.

  Search `Palette.tsx` after, `askAgent` as a word: expected three hits, the import and the two calls (the Cmd+Return handler and the button); no declaration. Then `case "agent"` (none), `isSkillRow(` (none in `run`), `LINK_ROW_ID` (none in `run`).

- [ ] **Step 5: Run the tests and see them pass.** From the repo root:
  - Three commands, one per file, each `Tests` count above zero (a mistyped path matches nothing and still reports success): `pnpm --filter @mini/shell test src/frame/picker/run.test.ts`, then `pnpm --filter @mini/shell test src/frame/picker/run.command.test.ts`, then `pnpm --filter @mini/shell test src/frame/picker/run.golden.test.ts`. Expected: all pass. The golden comparison with `run.json` for the `agent` and link rows must be byte for byte. If it differs, fix the glue, not `run.json`. The skill and link cases are recorded with `kind: "pre"`, which the routing test skips: this comparison proves them, not the routing test.
  - `pnpm --filter @mini/shell test src/importOrder.ui.test.ts`. Expected: passes, or times out (`Test timed out in 120000ms`) as it does on the untouched tree: report the timeout and go on. Any other failure is this task's. `run.ts` now imports `../paneCommands`, which imports `./Panes`; if this makes a cycle (`Cannot access 'x' before initialization`), report it, do not move the import silently.
  - `pnpm --filter @mini/shell test src/frame/palette.longPaste.ui.test.ts`. Expected: passes. It names the over-long text line the old palette shows.

- [ ] **Step 6: Verify the phase from the repo root.** `pnpm typecheck` (exit 0), `pnpm lint` (it exits 1 on the untouched tree: pass means no rule's `now` count is higher than in the output recorded in step 1 and no rule appears that was not there; a rule whose count fell goes in the hand-over with both numbers; do not run `pnpm lint --update`, the integrator records a fall in a baseline-only commit), `pnpm lint:style` (exit 0), `pnpm --filter @mini/shell test` (pass means the same one failing file as recorded in step 1, `src/importOrder.ui.test.ts`, no other failing file, the same unhandled errors as recorded in step 1 and no new one, a `Test Files` total equal to the one recorded in step 1 plus one for `run.command.test.ts`, and a `Tests` passed figure equal to the one recorded in step 1 plus this task's new tests: the 25 `it` blocks added to `run.test.ts` in step 2a (the two edited tests are not new) and the 2 in `run.command.test.ts`; failed and skipped figures unchanged). Compare `pnpm lint` with the output recorded in step 1, rule by rule. Do not run `tools/gate.sh --fast` (it calls git; the integrator runs it). Then, as a last check, search `picker/run.ts` for `from "../commands"` (expected: no hit; `"../commandsLoader"` is allowed). Then search `picker/run.ts` for `from "../palette/`: expected exactly two hits, `"../palette/agentSkills"` and `"../palette/linkRow"`; any other hit is a stop (head, "Base chunk"): Task 14 left `run.ts` with no `../palette/` import, this task adds those two and no lab import may come with them.

- [ ] **Step 7: Hand over to the integrator.** Files changed: `ui/shell/src/frame/picker/run.ts`, `run.test.ts`, `run.command.test.ts` (new), `ui/shell/src/frame/Palette.tsx`. Suggested commit message: `Picker: run the agent, link and skill rows from run.ts; add askFromField`. Name any lint rule whose count fell, with the numbers; do not run `--update`. Agents run no git commands in this repo.

#### Open points the implementer reports, not guesses
- **Four kinds have no owner in Plan 1.** `action`, `view`, `system` and `verb` stay in the old `switch`. Tasks 16-20 do not move them. Roadmap phase 24b gives them an owner; phase 24a first builds the engine's `RunEnv`, which has what they need (`dispatch` for `form` and `step`).
- **Effects and rows this task does not run.** `runEffect` still throws for `hit-run` (the Actions-menu entries that run a recipe or a bot) and `deliver` (the symbol and snippet rows of the `view` kind). `deliver` comes with the `view` kind in phase 24b. Tasks 12 to 20 do not run `hit-run`; say so in the hand-over. Snippet rows are `view` rows (phase 24b), and the missed pasted row belongs to the copycall plug-in, so neither is moved here.
- If `agentSkills.ts`'s `isSkillRow` is not a type guard, `runIdRow` needs a cast on `item.data`; say which.
- If the `ask` step's `title` should not be the row's title (task 12 left it open), `runRow` and the old palette's `dispatchForm` calls must change together.
- If the `command` payload's key is not `command`, say what it is.
- `run.ts` now imports `../commandsLoader` only for `runCommandSoon`. That module's `handleCentrally` calls (`request.review`, `question.answer`) register at import (`commandsLoader.ts` and `commands.ts:494-495`), and the map the loader fills can be overwritten by the stub in a test graph. No test in this task sends `request.review` or `question.answer` after importing `Palette`; say so in the hand-over, and say if you saw any test that does. If one needs to, import `runCommandSoon` through a narrower module, and do not do it silently.
- `run.json` may hold no case for the queued `command` payload (roadmap phase 15). `run.command.test.ts` covers it; tell the integrator whether the recording does.

### Task 16: The exerciser

**Goal:** An exerciser plug-in and a key-sequence driver prove the plug-in interface before a real lab does, through the real `buildList`, `runRow` and `runEffect`. The hooks it proves are the ones in the roadmap's "Done when" for task 16: pool `hide` and `replace`; list `hide` and `add`; a `Placed` group with a slot and `takes`; `rewrite`; `noMatch`; a lateral-step key claim (the reel shape); `open` with an origin and its cleanup (the kin shape); a placement intent from a view (the bar shape); view slots; `actions`; `act`; `run`; and `read`. The hooks it does **not** prove are `rest`, `workspace`, `place`, `form`, `hints`, `primary`, `rowDecor`, `field`, `beforeClose`, `afterRun`, `afterOpen`, `off`, `poolKey`, `numbersList`, `restNeedsPool`, `PoolEdit.extra`, `ListEdit.kindOrder`, `Slot` `"after-pinned"`, `Placed.pinned` and `Placed.leadsReturn`. The task that first uses each of them proves it. Who that is, from contract 2.10, 10.3 and table 14 (one row per lab) and the roadmap's phase list:

| Hook | Lab that uses it | Roadmap phases that build it |
|---|---|---|
| `beforeClose`, `off` | bar (`endPanePreview`, `forgetBarUndo`); reel (`keepTheme` from `beforeClose`, the tried theme restored in `off`) | 27 to 30, 32 |
| `afterOpen`, `numbersList` | bar (`onStage`, digits pick rows) | 27 to 30 |
| `kindOrder` | bar's no-match rows (agent, web, verb) | 27 |
| `rowDecor`, `place` (stops) | reel (cards, stops) | 32 |
| `place` (the clue), `PoolEdit.extra` | recall; `extra` also intenttile | 51, 53 |
| `rest`, `restNeedsPool` | bar (pinned rows, own commands, the selection group); kin (the resting row) | 27 to 30, 33 |
| `workspace` | recall (`withScopedRecall`) | 51 |
| `poolKey` | reel (`userPacks`, `installedPacks`, `themePackPref`); kin (peers, kept and there ids); recall (record revision) | 32, 33, 51 |
| `form` | bar (the words seed); barAnswers (the undo confirm seed); copycall (values from the pasted line) | 27 to 31, 49 |
| `hints` | bar; reel ("where to look"); copycall | 27 to 30, 32, 49 |
| `field` | bar (the field's label and placeholder) | 27 to 30 |
| `primary` | bar (the footer verb); copycall ("check, then confirm" on pasted rows) | 27 to 30, 49 |
| `afterRun` | kin (the found row's open action); copycall (shows the hand) | 33, 49, 50 |
| `Slot` `"after-pinned"`, `Placed.pinned`, `Placed.leadsReturn` | barAnswers (an asked undo is `pinned`, undoAsked 80); kin (`kin:focus` in slot `after-pinned`, `leadsReturn` at rest) | 31, 33, and 46 for the engine's rest list |

Two rules go with the table. A lab phase that uses one of these hooks adds a case for it to its own plug-in test, and says so in its hand-over. A hook that no lab phase ends up using is reported to the integrator, who decides whether to delete it from the contract (an unused hook is dead code).

**File count:** 3 files change: `exerciser.ts` (new), `exerciser.test.ts` (new) and `run.ts` (one new `runEffect` case, see "What the code needs"). `registry.ts` and `picker/types.ts` stay unchanged. The total is 3, so the 5-file cap holds.

**Depends on:** task 6 (`registry.ts` and its `ENTRIES` seam), task 7 (`buildList`, including contract 4.1 step 2: a pool `replace` takes the whole list and the engine then skips other plug-ins' `list()`), task 14 (`runRow`, `runEffect`, in `run.ts`) and task 15 (adds the `again` and `command` cases to `runEffect`). Task 2 (`picker/types.ts`) and task 5 (`rankPool.fixtures.ts`) come before those. The "replace" test below pins the skip, and the slot and tie tests pin contract 4.1 step 7 and `Slot` in 2.10. If one of them fails because `buildList` does not do what the contract says, stop and report it as a gap in task 7. Do not weaken the test.

**Facts this task relies on (checked in the code):**
- Old reel code in `Palette.tsx`, found by these lines, not by number (tasks 1, 3, 7, 8, 12, 14 and 15 move the file; today's line numbers are only a rough guide): the key test is the line `if (reelOn && e.altKey && !e.metaKey && !e.ctrlKey && (e.key === "ArrowUp"...` under the comment `// Reel: ⌥↑ / ⌥↓ roll where to look.` (today's 1551); `const roll = (dir: 1 | -1)` (today's 1063); the state line `const [rollDir, setRollDir]` (today's 373). Old kin code: the lines `holdFoundFocus(focusOrigin())` (today's 368) and `releaseFoundFocus()` (today's 369). Each of these matches once in `Palette.tsx` as the earlier tasks leave it. `frame/sidebar/kinFoundFocus.ts` declares `holdFoundFocus(el: Element | null, ...)` (today's line 43) and `frame/focusReturn.ts` declares `focusOrigin(): HTMLElement | null` (today's line 6); no earlier task edits either file. So `OpenEnv.origin` can be passed straight through.
- `commandAsks` (declared in `frame/picker/risk.ts` since task 4; `frame/palette/barRows.ts` only re-exports it, and today's declaration there, at lines 190-194, is what task 4 moves) is true only when the row runs a command (`kind==="view"` with a string `data.command`, or `kind==="system"` with a string `data.systemId`) **and** `commandRisky(...)` holds. The exerciser's rows are kind `"note"` with no `data`, so it is false for them and `runRow` goes on to `ownerOf`.
- `.ts` files may build vnodes with `h` from `preact`; precedent is `ui/shell/src/pages/index.ts` (the `h(Spinner, ...)` and `h(Comp, props)` returns in its lazy-page wrapper, today's lines 31-32). `ui/shell/vite.config.ts` (today's line 143; the `include: ["src/**/*.test.ts"]` line) includes only `src/**/*.test.ts` (so `.ui.test.ts` files match), with `environment: "node"` as the default.
- `ui/shell/tsconfig.json` includes all of `src`, so test files are type-checked. `ComponentType<P>` is `ComponentClass<P> | FunctionComponent<P>` (`node_modules/preact/src/index.d.ts:80`), so a `View` typed `ComponentType` cannot be called without a cast (TS2349).
- `rankItems` in `state/rank.ts` (the function starts at `export function rankItems(`, today's line 233): with empty text it caps each kind (6 under scope `"all"`) and orders by `KIND_ORDER` (declared near the top of `state/rank.ts`); with typed text it keeps only rows whose score is above 0. That is why the tests below put their own rows in the pool, use a typed query that every row title contains, and check the rows are in the list before they ask a plug-in to remove them.
- `apps` is the `export const apps = signal<ShellApp[]>([])` line of `state/store.ts` (today's line 100). `inputFor` (task 5) calls the impure `buildItems`, which reads `apps` and `getPages()`, so a test that imports `inputFor` runs under `// @vitest-environment happy-dom`, as every existing test that loads `state/pages` does.
- The tests name no id from the pool in `rankPool.fixtures.ts`. The exerciser's button has `type: "button"`, so Biome's `useButtonType` has nothing to flag.

**What the code needs that no earlier task provides.** After tasks 14 and 15, `runEffect` runs `standalone`, `run`, `again` and `command`; any other `do` throws `runEffect: "<do>" is not run here yet`. Task 14 leaves `plugin` to this task, and the roadmap's task 16 "Done when" needs `act` reached from an Actions-menu effect and from a key intent. So **this task owns the `plugin` case of `runEffect`** (one case in `run.ts`; the test of task 14 that expects `"core"` to throw stays true). The case is:

```ts
case "plugin": {
  const owner = loadedPlugins().find((p) => p.id === effect.plugin);
  return owner?.act?.(effect.name, effect.arg, env) ?? { stay: [] };
}
```

Write it in the style of the existing `runEffect` (`switch` or `if`, as tasks 14 and 15 wrote it). `run.ts` already imports `loadedPlugins` from `./registry` (task 14's import list; task 15 uses it too). A plug-in that is not loaded or has no `act`, or whose `act` returns `null`, gives `{ stay: [] }`.

**Files:**
- Create: `ui/shell/src/frame/picker/exerciser.ts`
- Modify: `ui/shell/src/frame/picker/run.ts` — add the `plugin` case to `runEffect` only. Tasks 14 and 15 create and extend the file, so no line range can be given; it is the `runEffect` function they leave.
- Unchanged: `ui/shell/src/frame/picker/registry.ts`. If the `ENTRIES` seam from task 6 cannot be seeded in place, stop and tell the integrator; task 6 guarantees the seam and this task does not edit `registry.ts`. Do not work around it.
- Test: `ui/shell/src/frame/picker/exerciser.test.ts`

**Interfaces:**

Consumes (exact, from contract v2):
- From `./types`: `PickerPlugin<S>`, `PluginEntry`, `PluginId`, `PlugCtx`, `KeyCtx`, `ReadEnv`, `OpenEnv`, `RunEnv`, `KeyData`, `KeyClaim`, `Plat`, `Place`, `Intent`, `Effect`, `RunResult`, `ListEdit`, `PoolEdit`, `Placed`, `Slot`, `PluginViewProps`, `EngineView`, `BuildListInput`, `BuiltList`, `PaletteGroup`, `RowAction`.
- `PaletteItem`, `PaletteKind` from `state/rank.ts:7-22`.
- `buildList(input: BuildListInput): BuiltList` from `./rankPool` (`BuiltList` is `{ groups: PaletteGroup[]; flat: PaletteItem[]; found: number; noMatch: boolean }`, contract 2.4). `BuildListInput` carries `plugins: readonly PickerPlugin[]` and `snaps: Readonly<Partial<Record<PluginId, unknown>>>`.
- `runRow(item: PaletteItem, opts: RunOpts, env: RunEnv): RunResult` and `runEffect(effect: Effect, item: PaletteItem | null, env: RunEnv): RunResult` from `./run`.
- `ENTRIES`, `definePlugin`, `ensurePlugins(): Promise<void>`, `loadedPlugins()`, `ownerOf(item)` from `./registry`.
- `inputFor(c: Case): BuildListInput` from `./rankPool.fixtures` (task 5). `Case` is `{ id: string; query: string; place: Place; locked: boolean }`.
- `signal` from `@preact/signals`; `h` from `preact`; the type `FunctionComponent` from `preact` (the test only).

Produces (new in this task; everything from `exerciser.ts` is test support only, and production code must never import `exerciser.ts`):
- `runEffect` in `./run` gains the `plugin` case (the one production change; its signature is unchanged): `{ do: "plugin", plugin, name, arg }` is handed to the loaded plug-in whose `id` is `plugin` through its `act`, and gives `{ stay: [] }` when that plug-in is not loaded, has no `act`, or its `act` returns `null`.
- `EXERCISER_SLOTS: readonly PluginViewProps["slot"][]` — the view slots the exerciser draws: `"head-lead"`, `"head-start"`, `"effects"`, `"form"`. Exported because the exerciser's `View` and `exerciser.test.ts` (another module) read the same list.
- `exerciser(over?: Partial<PickerPlugin<ExSnap>>): PickerPlugin<ExSnap>` — id `"sayit"`, `owns: ["ex:"]`. It reuses an existing id because the `PluginId` union is closed and the roadmap says "no new name". `over` is spread last, so a test may give another existing id (the tests give `"reel"` and `"bar"`; `buildList` is handed plug-ins directly, so no registry slot is involved).
- `type ExSnap = { reads: number }` and `exerciserLog: { read: number; opened: number; cleaned: number; touched: number; acted: string[]; origin: HTMLElement | null }` with `resetExerciserLog(): void`. `exerciserLog` is a `const`; `resetExerciserLog` changes it **in place** (zero the numbers, `acted.length = 0`, `origin = null`), so importers keep the same object.
- `testEnv(over?: Partial<RunEnv>): RunEnv` — a plain env in which only `touch` records. Every member of `RunEnv` (contract 2.10: `ReadEnv`, then `OpenEnv`, then `RunEnv`) has a value: `request: { text: "", place: { kind: "top" } }`, `captured: { focusedId: null, lasso: null, domText: null, spot: null }`, `query: ""`, `actions: []`, `now: 0`, `place: { kind: "top" }`, `locked: false`, `standalone: false`, `pane: null`, `agent: null`, `origin: null`, `dispatch: () => {}`, `touch` (bumps `exerciserLog.touched`; **only** this bumps it), `focusMoved: () => {}`, `view: {} as EngineView`, `close: () => {}`, `alive: () => true`. `over` last. Exported because `exerciser.test.ts` is another module, and a caller of `drive` needs an env.
- `loadExerciser(...plugins: PickerPlugin<ExSnap>[]): Promise<() => void>` — with no argument it loads `exerciser()`. It builds one `PluginEntry` per plug-in, seeds `ENTRIES` in place with them in argument order (so `loadedPlugins()` and the driver see that order), each with its switch on, awaits `ensurePlugins()`, and returns an unload that restores `ENTRIES`. Two plug-ins with the same id throw `loadExerciser: duplicate id "<id>"`, so give each its own id through `exerciser({ id: "reel" })`. A test that needs two key claims (task 20's) passes two plug-ins.
- `parseKeys(seq: string, plat?: Plat): KeyData[]` — turns `"alt+down alt+up x"` into key data (`plat` defaults to `"mac"`). Modifiers: `alt`, `shift`, `ctrl`, `meta`, `ime`. Key names: `up`, `down`, `left`, `right`, `enter`, `esc`, `tab`, or one character. Anything else, as a modifier or as the key, throws `parseKeys: unknown key "<x>"`.
- `export type KeyTrace = { key: KeyData; claimedBy: PluginId | null; claim: KeyClaim | null; result: RunResult | null; reachesEngine: boolean }` and `drive(seq: string, env: RunEnv, plat?: Plat): KeyTrace[]`. The driver skips composing keys and the platform-mod digit (core's, contract 9.4(a): the platform mod alone held, `plat === "mac" ? metaKey && !ctrlKey : ctrlKey && !metaKey`, with no `altKey`, no `shiftKey`, not `repeat`, and `code` matching `/^(Digit|Numpad)[1-9]$/`; `0`, and a digit with Alt or Shift, are not core's), asks the loaded plug-ins' `key` in `loadedPlugins()` order (the `ENTRIES` order; first non-null wins), and sends a claim whose intent is `{type:"plugin"}` to `runEffect` as `{do:"plugin"}`. `result` is that `RunResult`; for a claim with any other intent it is `null` (the driver does not run it). `reachesEngine` is `true` only when no plug-in claimed the key and the key was not skipped.

- [ ] **Step 0: Check what this task stands on**

Before any search and before any edit, record the starting figures for Step 5 (earlier tasks have changed them, so do not use the untouched-tree figures): from the repo root run `pnpm --filter @mini/shell test` once (about 140 s) and write down its `Test Files` and `Tests` lines; run `pnpm lint` and write down each rule's `baseline N, now M` figures. Expect the same known failures the plan header's "Starting point" names (the one failing `importOrder.ui.test.ts` file and 3 `document is not defined` errors).

Then run these searches and read the hits. Stop and report if a signature differs from the one above.

```bash
cd ui/shell
ls src/frame/picker/types.ts src/frame/picker/registry.ts src/frame/picker/rankPool.ts src/frame/picker/run.ts src/frame/picker/rankPool.fixtures.ts
grep -nE "export function (buildList|runRow|runEffect|inputFor)" src/frame/picker/*.ts
grep -nE "ENTRIES|export (async )?function (ensurePlugins|loadedPlugins|ownerOf)|export function definePlugin" src/frame/picker/registry.ts
grep -nE "\"sayit\"|PluginId|interface (PlugCtx|KeyCtx|ReadEnv|OpenEnv|RunEnv|BuiltList|BuildListInput)" src/frame/picker/types.ts
grep -nE "\"(again|command|plugin)\"|is not run here yet" src/frame/picker/run.ts
```

Expected: each file exists. The `buildList`, `runRow`, `runEffect` and `inputFor` search lists one `export` line for each. In the `registry.ts` search, the line `export const ENTRIES` appears once (the other lines that name `ENTRIES` are reads of it) and each of `ensurePlugins`, `loadedPlugins`, `ownerOf` and `definePlugin` has one `export` line. `types.ts` shows every interface named above. Compare the members of `PlugCtx` and `RunEnv` with the lists in "Produces"; if `types.ts` has a member the lists do not name, add a value for it in `testCtx` or `testEnv` (read the type to choose a plain value) and say so in the hand-over. The last search shows task 15's `again` and `command` cases and the "not run here yet" line, and no `plugin` case; Step 3 adds it beside them. Confirm the `ENTRIES` seeding form in `registry.test.ts` (task 6): `(ENTRIES as PluginEntry[]).splice(0, ENTRIES.length, ...entries)`. Copy that form into `loadExerciser`.

- [ ] **Step 1: Write the failing test**

Create `ui/shell/src/frame/picker/exerciser.test.ts`. First line is the happy-dom docblock (see "Facts this task relies on"). Style follows `frame/palette/scope.test.ts`: one comment line, long descriptive names.

```ts
// @vitest-environment happy-dom
// The exerciser proves the plug-in interface (hide, replace, groups, key claims, open, view slots, actions, act) before a real lab does.
import type { FunctionComponent } from "preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PaletteItem } from "../../state/rank";
import { apps } from "../../state/store";
import { EXERCISER_SLOTS, drive, exerciser, exerciserLog, loadExerciser, parseKeys, resetExerciserLog, testEnv } from "./exerciser";
import { buildList } from "./rankPool";
import { inputFor } from "./rankPool.fixtures";
import { runEffect, runRow } from "./run";
import type { BuildListInput, KeyClaim, Place, Placed, PlugCtx, PluginViewProps } from "./types";

const TOP: Place = { kind: "top" };
const QUERY = "exerciser";
// Test-only cast from the plug-in's `ComponentType` to a callable `FunctionComponent`.
const viewOf = (plugin: ReturnType<typeof exerciser>): FunctionComponent<PluginViewProps> => {
  const view = plugin.View as FunctionComponent<PluginViewProps> | undefined;
  if (!view) throw new Error("exerciser: this plug-in has no View");
  return view;
};
// Row titles carry the query, so a row stays in a typed list whether or not the engine ranks it.
const row = (id: string, kind: PaletteItem["kind"] = "note"): PaletteItem => ({ id, kind, title: `${QUERY} ${id}` });
// Two rows the test puts in the pool itself, one per kind, so no check leans on what the fixture pool holds. Their titles carry the query.
const SEED_NOTE: PaletteItem = { id: "seed:note", kind: "note", title: `${QUERY} note` };
const SEED_TASK: PaletteItem = { id: "seed:task", kind: "task", title: `${QUERY} task` };
const ids = (groups: readonly { items: readonly PaletteItem[] }[]) => groups.flatMap((g) => g.items.map((i) => i.id));

/** A typed-list input whose pool holds both seed rows. The control: with no plug-in both rows are in the list, so a plug-in that removes one is seen removing it. */
function seeded(): BuildListInput {
  const input = inputFor({ id: "ex", query: QUERY, place: TOP, locked: false });
  const full: BuildListInput = { ...input, pools: { ...input.pools, all: [...input.pools.all, SEED_NOTE, SEED_TASK] } };
  const control = ids(buildList({ ...full, plugins: [], snaps: {} }).groups);
  expect(control).toContain(SEED_NOTE.id);
  expect(control).toContain(SEED_TASK.id);
  return full;
}

let unload: (() => void) | null = null;
beforeEach(() => {
  apps.value = [];
});
afterEach(() => {
  unload?.();
  unload = null;
  resetExerciserLog();
});

describe("exerciser: pools", () => {
  it("pool().hide removes a row from the pool", () => {
    const input = seeded();
    const plugin = exerciser({ pool: () => ({ hide: [SEED_NOTE.id] }) });
    const got = ids(buildList({ ...input, plugins: [plugin], snaps: {} }).groups);
    expect(got).not.toContain(SEED_NOTE.id);
    expect(got).toContain(SEED_TASK.id);
  });

  it("pool().replace takes the whole pool and the engine skips other plug-ins' list()", () => {
    const input = seeded();
    const other = exerciser({ id: "reel", list: () => ({ add: [row("ex:never")] }) });
    const plugin = exerciser({ pool: () => ({ replace: { items: [row("ex:only")], shape: "kind" } }) });
    // Control: loaded alone, the other plug-in does add its row, so its absence below is the skip and nothing else.
    expect(ids(buildList({ ...input, plugins: [other], snaps: {} }).groups)).toContain("ex:never");
    const got = ids(buildList({ ...input, plugins: [plugin, other], snaps: {} }).groups);
    expect(got).toContain("ex:only");
    expect(got).not.toContain(SEED_NOTE.id);
    expect(got).not.toContain(SEED_TASK.id);
    expect(got).not.toContain("ex:never");
  });
});

describe("exerciser: list edits", () => {
  it("list().hide drops an id after assembly and list().add appends a row", () => {
    const input = seeded();
    const plugin = exerciser({ list: () => ({ hide: [SEED_NOTE.id], add: [row("ex:late")] }) });
    const got = ids(buildList({ ...input, plugins: [plugin], snaps: {} }).groups);
    expect(got).not.toContain(SEED_NOTE.id);
    expect(got).toContain("ex:late");
  });

  it("a Placed group lands by its slot, takes removes the ids from other groups, and an empty group is dropped", () => {
    const input = seeded();
    const mk = (slot: Placed["slot"]): Placed => ({ group: { kind: "note", title: `at ${JSON.stringify(slot)}`, items: [row(`ex:${JSON.stringify(slot)}`)] }, order: 60, slot });
    const front: Placed = { ...mk("front"), takes: [SEED_NOTE.id] };
    const end = mk("end");
    const empty: Placed = { group: { kind: "note", title: "empty", items: [] }, order: 61, slot: "end" };
    const { groups } = buildList({ ...input, plugins: [exerciser({ list: () => ({ groups: [front, end, empty] }) })], snaps: {} });
    expect(groups[0].title).toBe(front.group.title);
    expect(groups[groups.length - 1].title).toBe(end.group.title);
    expect(groups.some((g) => g.title === "empty")).toBe(false);
    expect(ids(groups.slice(1))).not.toContain(SEED_NOTE.id);
  });

  it("slot {after, else} and {before, else} fall back to their else slot when the anchor is missing", () => {
    const input = seeded();
    const afterMissing: Placed = { group: { kind: "note", title: "after-missing", items: [row("ex:am")] }, order: 62, slot: { after: ["no-such-group"], else: "end" } };
    const beforeMissing: Placed = { group: { kind: "note", title: "before-missing", items: [row("ex:bm")] }, order: 63, slot: { before: ["calc"], else: "front" } };
    const { groups } = buildList({ ...input, plugins: [exerciser({ list: () => ({ groups: [afterMissing, beforeMissing] }) })], snaps: {} });
    const titles = groups.map((g) => g.title);
    expect(titles[titles.length - 1]).toBe("after-missing");
    expect(titles[0]).toBe("before-missing");
  });

  it("slot {after, else}, {before, else} and lead land next to their anchor when it is present", () => {
    const input = seeded();
    const placed = (title: string, slot: Placed["slot"], order: number, key?: string): Placed => ({
      group: { kind: "agent", ...(key ? { key } : {}), title, items: [row(`ex:${title}`)] },
      order,
      slot,
    });
    const titlesWith = (...groups: Placed[]) => buildList({ ...input, plugins: [exerciser({ list: () => ({ groups }) })], snaps: {} }).groups.map((g) => g.title);
    const plain = buildList({ ...input, plugins: [], snaps: {} }).groups;
    // after: the first key of `after` that is present is the anchor, so a missing key ahead of it is skipped.
    const afterTitles = titlesWith(placed("anchor", "front", 60, "ex:anchor"), placed("after-anchor", { after: ["ex:missing", "ex:anchor"], else: "end" }, 61));
    expect(afterTitles.slice(0, 2)).toEqual(["anchor", "after-anchor"]);
    // before: directly before the first group of a named kind that has no key.
    const note = plain.find((g) => g.kind === "note" && !g.key);
    expect(note).toBeDefined();
    const beforeTitles = titlesWith(placed("before-note", { before: ["note"], else: "end" }, 62));
    expect(beforeTitles[beforeTitles.indexOf("before-note") + 1]).toBe(note?.title);
    // lead: directly before the first group that is not calc or quicklink.
    const first = plain.find((g) => g.kind !== "calc" && g.kind !== "quicklink");
    expect(first).toBeDefined();
    const leadTitles = titlesWith(placed("lead-group", "lead", 63));
    expect(leadTitles[leadTitles.indexOf("lead-group") + 1]).toBe(first?.title);
  });

  it("groups with the same order and slot land in plug-in order, and one plug-in's groups stay a block in array order", () => {
    const input = seeded();
    const tied = (title: string): Placed => ({ group: { kind: "note", title, items: [row(`ex:${title}`)] }, order: 64, slot: "end" });
    const one = exerciser({ list: () => ({ groups: [tied("tie-a"), tied("tie-b")] }) });
    const two = exerciser({ id: "reel", list: () => ({ groups: [tied("tie-c")] }) });
    const lastTitles = (plugins: (typeof one)[], n: number) => buildList({ ...input, plugins, snaps: {} }).groups.slice(-n).map((g) => g.title);
    expect(lastTitles([one], 2)).toEqual(["tie-a", "tie-b"]);
    expect(lastTitles([one, two], 3)).toEqual(["tie-a", "tie-b", "tie-c"]);
    expect(lastTitles([two, one], 3)).toEqual(["tie-c", "tie-a", "tie-b"]);
  });

  it("rewrite sees the kind groups after ORDER.rewrite and may reorder them", () => {
    const input = seeded();
    const plugin = exerciser({ list: () => ({ rewrite: (groups) => [...groups].reverse() }) });
    const plain = buildList({ ...input, plugins: [], snaps: {} });
    expect(plain.groups.length).toBeGreaterThanOrEqual(2);
    const rewritten = buildList({ ...input, plugins: [plugin], snaps: {} });
    expect(ids(rewritten.groups)).toEqual(ids([...plain.groups].reverse()));
  });

  it("noMatch from the plug-in is copied onto the result, and is false when no plug-in gives one", () => {
    // A query nothing matches, built without the seed rows: with no plug-in this input gives false, so only the hook can make it true.
    const input = inputFor({ id: "ex", query: "zzzz-no-such", place: TOP, locked: false });
    const plugin = exerciser({ list: () => ({ noMatch: true }) });
    expect(buildList({ ...input, plugins: [], snaps: {} }).noMatch).toBe(false);
    expect(buildList({ ...input, plugins: [plugin], snaps: {} }).noMatch).toBe(true);
  });
});

describe("exerciser: key claim (the reel shape)", () => {
  it("alt+down claims a plugin intent without stopping, and act stores state, touches and stays", async () => {
    unload = await loadExerciser();
    const [trace] = drive("alt+down", testEnv());
    expect(trace.claimedBy).toBe("sayit");
    expect(trace.claim).toEqual({ intent: { type: "plugin", plugin: "sayit", name: "roll", arg: 1 }, stop: false });
    expect(trace.result).toEqual({ stay: [{ type: "moveTo", to: 0 }, { type: "form", event: { type: "back" } }] });
    expect(exerciserLog.read).toBe(1);
    expect(exerciserLog.touched).toBe(1);
    expect(exerciserLog.acted).toEqual(["roll:1"]);
  });

  it("a key nobody claims reaches the engine, and alt with Cmd or Ctrl is not the reel's key", async () => {
    unload = await loadExerciser();
    const [plain] = drive("x", testEnv());
    expect(plain).toMatchObject({ claimedBy: null, claim: null, result: null, reachesEngine: true });
    expect(drive("meta+alt+down", testEnv())[0]).toMatchObject({ claimedBy: null, reachesEngine: true });
    expect(drive("ctrl+alt+up", testEnv())[0]).toMatchObject({ claimedBy: null, reachesEngine: true });
    expect(parseKeys("alt+up")[0]).toMatchObject({ key: "ArrowUp", code: "ArrowUp", altKey: true, shiftKey: false, mod: false, isComposing: false });
  });

  it("the platform mod plus a digit 1-9 is core's and never reaches a plug-in", async () => {
    unload = await loadExerciser();
    const [mac] = drive("meta+1", testEnv());
    expect(mac).toMatchObject({ claimedBy: null, claim: null, reachesEngine: false });
    const [other] = drive("ctrl+1", testEnv(), "other");
    expect(other).toMatchObject({ claimedBy: null, claim: null, reachesEngine: false });
    // Ctrl is not the mod on a Mac, so the digit is an ordinary key there.
    const [notMod] = drive("ctrl+1", testEnv());
    expect(notMod).toMatchObject({ claimedBy: null, reachesEngine: true });
    // Contract 9.4(a) is narrower than "mod and a digit": Alt, Shift and 0 leave the key to the plug-ins.
    expect(drive("meta+alt+1", testEnv())[0]).toMatchObject({ claimedBy: null, reachesEngine: true });
    expect(drive("meta+shift+1", testEnv())[0]).toMatchObject({ claimedBy: null, reachesEngine: true });
    expect(drive("meta+0", testEnv())[0]).toMatchObject({ claimedBy: null, reachesEngine: true });
    expect(exerciserLog.read).toBe(4);
  });

  it("a composing key never reaches a plug-in and never reaches the engine", async () => {
    unload = await loadExerciser();
    const [composing] = drive("ime+alt+down", testEnv());
    expect(composing).toMatchObject({ claimedBy: null, claim: null, result: null, reachesEngine: false });
    expect(exerciserLog.read).toBe(0);
    expect(exerciserLog.touched).toBe(0);
  });

  it("a claim with stop true and a non-plugin intent is recorded and not run, and the key does not reach the engine", async () => {
    unload = await loadExerciser(exerciser({ key: () => ({ intent: { type: "handled" }, stop: true }) }));
    const [trace] = drive("x", testEnv());
    expect(trace).toMatchObject({ claimedBy: "sayit", claim: { intent: { type: "handled" }, stop: true }, result: null, reachesEngine: false });
    expect(exerciserLog.acted).toEqual([]);
  });

  it("the first non-null claim in ENTRIES order wins, and a null claim passes the key on", async () => {
    const claim = (stop: boolean) => (): KeyClaim => ({ intent: { type: "handled" }, stop });
    const none = exerciser({ id: "reel", key: () => null });
    const loud = exerciser({ id: "bar", key: claim(true) });
    const quiet = exerciser({ id: "sayit", key: claim(false) });
    unload = await loadExerciser(none, loud, quiet);
    expect(drive("x", testEnv())[0]).toMatchObject({ claimedBy: "bar", claim: { stop: true }, reachesEngine: false });
    unload?.();
    unload = await loadExerciser(quiet, loud);
    expect(drive("x", testEnv())[0]).toMatchObject({ claimedBy: "sayit", claim: { stop: false }, reachesEngine: false });
  });

  it("parseKeys reads the names it documents and throws on any other", () => {
    expect(parseKeys("esc enter tab left")).toMatchObject([{ key: "Escape" }, { key: "Enter" }, { key: "Tab" }, { key: "ArrowLeft" }]);
    expect(parseKeys("ctrl+shift+a")[0]).toMatchObject({ key: "a", code: "KeyA", ctrlKey: true, shiftKey: true, mod: false });
    expect(() => parseKeys("bogus")).toThrow('parseKeys: unknown key "bogus"');
    expect(() => parseKeys("hyper+x")).toThrow('parseKeys: unknown key "hyper"');
  });
});

describe("exerciser: open with origin and cleanup (the kin shape)", () => {
  it("open(env) sees the origin and returns a cleanup that runs once", () => {
    const origin = { id: "origin" } as unknown as HTMLElement;
    const cleanup = exerciser().open?.(testEnv({ origin }));
    expect(exerciserLog.opened).toBe(1);
    expect(exerciserLog.origin).toBe(origin);
    expect(typeof cleanup).toBe("function");
    (cleanup as () => void)();
    expect(exerciserLog.cleaned).toBe(1);
  });
});

describe("exerciser: view slots and placement (the bar shape)", () => {
  it("View draws in each slot it declares and in no slot it does not", () => {
    const view = viewOf(exerciser());
    const all: PluginViewProps["slot"][] = ["head-lead", "head-start", "head-end", "band", "body", "row", "row-mark", "row-line", "effects", "scrim", "form"];
    for (const slot of all) {
      const props = { slot, snap: { reads: 0 }, engine: {}, dispatch: () => {} } as unknown as PluginViewProps;
      expect(view(props) != null).toBe(EXERCISER_SLOTS.includes(slot));
    }
  });

  it("the head-lead chip dispatches a placement intent for the plug-in", () => {
    const sent: unknown[] = [];
    const props = { slot: "head-lead", snap: { reads: 0 }, engine: {}, dispatch: (i: unknown) => sent.push(i) } as unknown as PluginViewProps;
    const vnode = viewOf(exerciser())(props) as unknown as { props: { onClick: () => void } };
    vnode.props.onClick();
    expect(sent).toEqual([{ type: "placement", plugin: "sayit", value: { paneId: null, anchor: "Exerciser", at: null } }]);
  });
});

describe("exerciser: actions and act", () => {
  it("actions() lists a row action, and its plugin effect reaches act through runEffect", async () => {
    const plugin = exerciser();
    unload = await loadExerciser(plugin);
    const item = row("ex:one");
    const [action] = plugin.actions?.(item, {} as PlugCtx, { reads: 0 }) ?? [];
    expect(action.id).toBe("ex-ping");
    const result = runEffect(action.effect, item, testEnv());
    expect(exerciserLog.acted).toEqual(["ping:ex:one"]);
    expect(result).toEqual({ stay: [{ type: "handled" }] });
  });

  it("a plugin effect for a plug-in that is not loaded stays and runs nothing", () => {
    const result = runEffect({ do: "plugin", plugin: "sayit", name: "ping", arg: "x" }, null, testEnv());
    expect(result).toEqual({ stay: [] });
    expect(exerciserLog.acted).toEqual([]);
  });

  it("a plugin effect that names a plug-in that is not loaded, or a name act does not know, stays and runs nothing", async () => {
    unload = await loadExerciser();
    expect(runEffect({ do: "plugin", plugin: "reel", name: "ping", arg: "x" }, null, testEnv())).toEqual({ stay: [] });
    expect(runEffect({ do: "plugin", plugin: "sayit", name: "no-such", arg: "x" }, null, testEnv())).toEqual({ stay: [] });
    expect(exerciserLog.acted).toEqual([]);
  });

  it("runRow gives an ex: row to its owner, and a closed result carries a command effect in then", async () => {
    unload = await loadExerciser();
    const result = runRow(row("ex:go"), {}, testEnv());
    expect(result).toEqual({ closed: true, then: [{ do: "command", id: "ex-go" }] });
  });

  it("a row the exerciser does not own is left for the core", () => {
    expect(exerciser().run?.(row("other:1"), {}, testEnv())).toBeNull();
  });
});

describe("exerciser: cold import", () => {
  it("loads picker/exerciser.ts as the first module of a fresh graph", async () => {
    vi.resetModules();
    await expect(import("./exerciser")).resolves.toBeDefined();
  }, 30_000);
});
```

Notes on this test:
- Every list test except `noMatch` builds its input with `seeded()`, which puts two rows of its own in the pool, uses a typed query that matches them, and asserts that both are in the list when no plug-in is given. A hide, `takes` or rewrite test therefore cannot pass for the wrong reason. If that control fails, the cause is the fixture pool or `buildList`, not the plug-in: report it, and do not remove the control. The `noMatch` test builds its own input from a query that nothing matches, because `seeded()` needs the seed rows to match; its control is that the same input gives `noMatch === false` with no plug-in. The "replace" test's control is that `ex:never` is in the list when the other plug-in is loaded alone.
- `inputFor` is called with a `Place` object (contract 2.2), and a new input is built per query, because `pools.calc` is built from the query (Task 5, "What the fixtures hold").
- The "replace" test pins contract 4.1 step 2. It gives `shape: "kind"`, the shape task 7 supports. It does not assert the exact list, because task 7 keeps verbs, cross rows and the ask row (steps 3-4) and the contract does not say `replace` removes them. Every row title contains the query, so the `ex:` rows are in a typed list; `replace` rows and `list().add` rows are not ranked.
- `afterEach` unloads the seeded entries, so a later test never sees a leftover plug-in. `beforeEach` resets `apps`, which `inputFor` reads.
- Do not use the `"flat"` replace shape: Task 7's `buildList` throws on it until a later phase defines it (see Task 7).
- The cold-import test is the last test in the file and stays last: `vi.resetModules()` drops the module graph the earlier tests share. The file mocks nothing, so there is nothing to unmock, and the happy-dom line at the top already covers the DOM that the graph of `exerciser.ts` (through `run.ts` and `registry.ts`) needs. The test loads `exerciser.ts` first in a fresh graph, as `importOrder.ui.test.ts` does, but it names a failure, which `importOrder` cannot. A failure that names a file and says "Cannot access … before initialization" is an import cycle through `exerciser.ts`, `run.ts` or `registry.ts`: fix the import in `exerciser.ts`, not the test.
- The tests that call a hook directly (`open`, `View`, the not-owned `run`) do not load the plug-in. The tests that go through `ownerOf`, `loadedPlugins` or `runEffect` do.

- [ ] **Step 2: Run it and see it fail**

```bash
pnpm --filter @mini/shell test src/frame/picker/exerciser.test.ts
```

Expected: the run fails at import time with `Failed to resolve import "./exerciser"` (or `Cannot find module './exerciser'`). That is the right failure: the file does not exist yet. Any other failure (for example a missing `./run`) means Step 0 was skipped. Stop and report.

- [ ] **Step 3: Implement the exerciser, and the `plugin` case of `runEffect`**

First add the `plugin` case to `runEffect` in `ui/shell/src/frame/picker/run.ts` (see "What the code needs"), next to the existing cases. Leave every other case, including task 15's `again` and `command` cases, and the `"is not run here yet"` throw for the other effects, exactly as tasks 14 and 15 wrote them. The `plugin` case must be reached before that throw. If the throw is a `default:` branch or follows an if-chain, put the case above it. If it is a guard that lists the handled `do` values, add `"plugin"` to that list. Either way `runEffect({ do: "plugin", ... })` must not throw, and the other unowned effects must still throw the same message.

Then create `ui/shell/src/frame/picker/exerciser.ts`. Add a one-line comment at the top saying it is test support and that production code must not import it. Import only `./types` (types), `./registry` (`ENTRIES`, `definePlugin`, `ensurePlugins`, `loadedPlugins`), `runEffect` from `./run`, `signal` from `@preact/signals`, `h` from `preact`, and the type `PaletteItem` from `../../state/rank`. Add no import of `plugins/` or any lab module.

Signatures to write:

```ts
export const EXERCISER_SLOTS: readonly PluginViewProps["slot"][] = ["head-lead", "head-start", "effects", "form"];
export type ExSnap = { reads: number };
export const exerciserLog: { read: number; opened: number; cleaned: number; touched: number; acted: string[]; origin: HTMLElement | null };
export function resetExerciserLog(): void;
export function exerciser(over?: Partial<PickerPlugin<ExSnap>>): PickerPlugin<ExSnap>;
function testCtx(over?: Partial<PlugCtx>): PlugCtx; // private: not exported
export function testEnv(over?: Partial<RunEnv>): RunEnv;
export function loadExerciser(...plugins: PickerPlugin<ExSnap>[]): Promise<() => void>;
export function parseKeys(seq: string, plat?: Plat): KeyData[];
export type KeyTrace = { key: KeyData; claimedBy: PluginId | null; claim: KeyClaim | null; result: RunResult | null; reachesEngine: boolean };
export function drive(seq: string, env: RunEnv, plat?: Plat): KeyTrace[];
```

Fixed wording and behaviour (what the test above relies on):
- `exerciser()` returns `id: "sayit"`, `owns: ["ex:"]`, and `read(env)` that does `exerciserLog.read += 1` and returns `{ reads: exerciserLog.read }`. Every other hook is absent by default, so `over` adds the hook a test wants. The exceptions are the hooks the tests call without `over`:
  - `key(k, _ctx, _snap)`: when `k.altKey && !k.metaKey && !k.ctrlKey` (the condition on the `if (reelOn && e.altKey && !e.metaKey && !e.ctrlKey` line of `Palette.tsx`, today's 1551) and `k.key` is `"ArrowUp"` or `"ArrowDown"`, return `{ intent: { type: "plugin", plugin: "sayit", name: "roll", arg: k.key === "ArrowDown" ? 1 : -1 }, stop: false }`, else `null`. There is no Shift test, as in the reel shape.
  - `act(name, arg, env)`: `"roll"` records `roll:${arg}` in `exerciserLog.acted`, calls `env.touch()` (it does not touch `exerciserLog.touched` itself; the env's `touch` does), and returns `{ stay: [{ type: "moveTo", to: 0 }, { type: "form", event: { type: "back" } }] }`. `"ping"` records `ping:${arg}` and returns `{ stay: [{ type: "handled" }] }`. Any other name returns `null`.
  - `open(env)`: bumps `exerciserLog.opened`, sets `exerciserLog.origin = env.origin`, and returns a cleanup that bumps `exerciserLog.cleaned`. This is the kin shape (origin in, cleanup out).
  - `run(item, opts, env)`: `null` unless `item.id.startsWith("ex:")`. For `ex:go`, return `{ closed: true, then: [{ do: "command", id: "ex-go" }] }`. For other `ex:` rows, return `null`.
  - `actions(item, _ctx, _snap)`: one `RowAction` `{ id: "ex-ping", label: "Ping", effect: { do: "plugin", plugin: "sayit", name: "ping", arg: item.id } }` for `ex:` rows, `[]` otherwise.
  - `View(props)`: hook-free, built with `h(...)`. It returns `null` for any slot not in `EXERCISER_SLOTS`. For `"head-lead"` it returns `h("button", { type: "button", onClick }, "Exerciser")` whose `onClick` calls `props.dispatch({ type: "placement", plugin: "sayit", value: { paneId: null, anchor: "Exerciser", at: null } })`. The other declared slots return a plain `span` (`"effects"` returns an empty `span`, as the bar's effects slot renders nothing).
- `testCtx(over)` is private to `exerciser.ts` (`drive` builds its `KeyCtx` from it; nothing else imports it). It returns a plain context: `query: ""`, `trimmed: ""`, `place: { kind: "top" }`, `scope: "all"`, `locked: false`, `standalone: false`, `now: 0`, `workspace: { id: "ws" }`, `pane: null`, `agent: null`, `usage: new Map()`, `actions: []`, `pool: []`, `recent: []`, `cross: { q: "", workspace: "", hits: [], failed: [] }`, `shownCross: []`. Spread `over` last. `testEnv(over)`: the exact values are in "Produces". Spread `over` last. Do not invent members; if `types.ts` has more, Step 0 says what to do.
- `loadExerciser(...plugins)`: with no argument use `[exerciser()]`. Throw `loadExerciser: duplicate id "<id>"` if two plug-ins share an id. Build one `PluginEntry` per plug-in, `{ id: plugin.id, on: signal(true), load: async () => ({ default: definePlugin(plugin) }) }`, `splice` them into `ENTRIES` in place in argument order (saving the old contents), `await ensurePlugins()`, and return a function that splices the saved entries back. (`definePlugin` is the one erasing cast from `PickerPlugin<ExSnap>` to `PickerPlugin`, contract 11.)
- `parseKeys(seq, plat = "mac")`: split on spaces; `+`-separated modifiers `alt`, `shift`, `ctrl`, `meta`, and `ime` (marks the key as composing: `isComposing: true`); names `up`/`down`/`left`/`right` map to `ArrowUp` and so on, `enter` to `Enter`, `esc` to `Escape`, `tab` to `Tab`, and a single character maps to itself; any other modifier or key name throws `parseKeys: unknown key "<x>"`. Fill `KeyData`: `key`; `code` = `Digit<n>` for a digit, `Key<UPPER>` for a letter, else the same as `key`; `metaKey`, `ctrlKey`, `shiftKey`, `altKey` from the modifiers; `mod` = `metaKey` when `plat` is `"mac"`, else `ctrlKey` (contract 2.7: Cmd on a Mac, Ctrl elsewhere); `repeat: false`; `isComposing` as above; `plat`; `field: null`.
- `drive(seq, env, plat = "mac")`: for each `KeyData` from `parseKeys(seq, plat)`, skip (`reachesEngine: false`, `claimedBy: null`, `claim: null`, `result: null`) when `isComposing`, or when the platform mod alone is held (`plat === "mac" ? metaKey && !ctrlKey : ctrlKey && !metaKey`), `!altKey && !shiftKey && !repeat`, and `code` matches `/^(Digit|Numpad)[1-9]$/` (contract 9.4(a)). Otherwise walk `loadedPlugins()` in order. For each plug-in with a `key` hook: `snap = plugin.read?.(env)`, build the `KeyCtx` as `{ ...testCtx({ query: env.query, trimmed: env.query.trim(), place: env.place, locked: env.locked, standalone: env.standalone, now: env.now, pane: env.pane, agent: env.agent, actions: env.actions }), cur: undefined, flat: [], form: { kind: "idle" }, menuOpen: false }`, call `plugin.key(key, ctx, snap)`, and take the first non-null claim. With a claim whose intent is `{type:"plugin"}`, call `runEffect({do:"plugin", plugin, name, arg}, null, env)` and store the result; with a claim of any other intent, leave `result` `null`. With a claim, `reachesEngine` is `false` (`stop: false` still counts as claimed); with no claim, it is `true`.

If a hook is unusable (for example `act` cannot return `RunResult` because the contract types differ, or `View` cannot return a vnode from a `.ts` file): stop and report to the integrator. The fix goes into the contract and `picker/types.ts` together. Do not edit `picker/types.ts`. If the problem is in `registry.ts`'s seam, stop and report instead of editing.

- [ ] **Step 4: Run the test and see it pass**

```bash
pnpm --filter @mini/shell test src/frame/picker/exerciser.test.ts
```

Expected: `Test Files  1 passed (1)` and all 25 tests in `exerciser.test.ts` pass (seven `describe` blocks: pools 2, list edits 7, key claim 7, open 1, view slots 2, actions and act 5, cold import 1). The last test is the cold-import test of `exerciser.ts`: it is the proof that `exerciser.ts` and its imports load first in a fresh graph without a cycle. Also run `pnpm --filter @mini/shell test src/frame/picker/run.test.ts` (task 14's file): it must still pass, including its test that `"core"` throws.

- [ ] **Step 5: Verify the phase**

```bash
# from the repo root
node tools/typecheck.mjs --filter @mini/shell
pnpm typecheck
pnpm lint
pnpm lint:style
pnpm --filter @mini/shell test
```

Expected, as the head file's "Verify" rules define them: the first type-check (cached by content hash, so it is a real run after your edits) and `pnpm typecheck` exit 0. `pnpm lint` exits 1 on today's tree, so its pass is that no rule's count rises against the `baseline N, now M` figures you saved before the first edit and no new rule appears; this task adds two files and one `runEffect` case in `run.ts`, so a fall is not expected, and if one appears, list both numbers in the hand-over. Do not run `pnpm lint --update` and do not edit `tools/lint-baseline.json`. `pnpm lint:style` exits 0 and its baseline file does not change. The full shell run fails today with exactly one failing file (`importOrder.ui.test.ts`, a timeout) and 3 `document is not defined` errors; it must show the same failure and errors, a `Test Files` figure (passed and total) of the Step 0 figure plus one (this task's new file), a `Tests` figure of the Step 0 figure plus 25 (the new file's tests; failed and skipped unchanged), and no other failure. An `importOrder` failure that names a file and says "Cannot access … before initialization" is an import cycle in `exerciser.ts` and is this task's to fix. The timeout of that file is the baseline and does not replace this task's own cold-import test.

Phase-specific check: nothing outside tests may import the exerciser, and nothing under `picker/` except `plugins/` may import `plugins/`.

```bash
cd ui/shell
grep -rnE "/exerciser[\"']" src --include='*.ts' --include='*.tsx' | grep -v "\.test\.ts"
grep -rnE "(from|import\()\s*[\"']\.{1,2}/plugins/" src/frame/picker --include='*.ts' --include='*.tsx' --exclude-dir=plugins
```

Expected: the first search prints nothing (it matches both `from "./exerciser"` and `import("./exerciser")`; `.test.ts` and `.ui.test.ts` files are filtered out, and only tests such as task 25's may import it). The second prints nothing until a plug-in exists; once `registry.ts` has its lazy entries it prints only `registry.ts` lines that contain `import(`, and never a `from "./plugins/` line.

- [ ] **Step 6: Hand over to the integrator**

Files changed:
- Created: `ui/shell/src/frame/picker/exerciser.ts`
- Created: `ui/shell/src/frame/picker/exerciser.test.ts`
- Changed: `ui/shell/src/frame/picker/run.ts` — the `plugin` case of `runEffect` only
- Unchanged: `ui/shell/src/frame/picker/registry.ts` and `ui/shell/src/frame/picker/types.ts`

Suggested commit message: `picker: exerciser plug-in and key driver prove the plug-in interface; runEffect routes plugin effects to act`

Agents run no git. The integrator commits, and task 20 uses `exerciser`, `loadExerciser`, `exerciserLog` and `resetExerciserLog` from `exerciser.ts`.

### Task 17: Open state

Roadmap phase 17. Contract: `docs/superpowers/specs/2026-12-16-one-picker-contract.md`, section 12 (12 and 12.1; 12.2 is the later cut-over and is NOT done here). Paths below are from the repo root; `src/` means `ui/shell/src/`.

**Files: 3 (limit 5). All new. No existing file is edited.**
1. `ui/shell/src/frame/picker/open.ts`
2. `ui/shell/src/frame/picker/open.test.ts`
3. `ui/shell/src/frame/picker/openers.test.ts`

**Depends on:** Task 2 (`picker/types.ts` must exist and export `Place` and `OpenRequest`). If `types.ts` is missing, stop and say so.

**Goal.** One module owns "what the picker was asked to open with" and "the Cmd+K press". Nothing imports it yet, so Cmd+K, `openWorkspaceSearch`, `togglePalette` and every other opener behave exactly as today. Later phases move the callers over (78, 79, 80), and a test now pins which callers exist.

#### What the code does today (anchors are text to search for; line numbers shift)

- `src/state/store.ts:158-159` `export const paletteOpen = signal(false);` and `export const paletteSeed = signal("");`. `store.ts:165-169` `export function openWorkspaceSearch(query = "", scoped = false)` writes, in this order, `paletteSeed.value = query`, `paletteScoped.value = scoped`, `paletteOpen.value = true`. `store.ts:175` `export const paletteScoped = signal(false);`.
- `src/frame/Frame.tsx:139` anchor `if (k === "Mod+K") paletteOpen.value = !paletteOpen.value;`. It writes only `paletteOpen`, never the seed.
- `src/frame/commands.ts:141-142` anchors `openPalette: () => { paletteOpen.value = true; }` and `togglePalette: () => { paletteOpen.value = !paletteOpen.value; }`. `commands.ts:204` anchor `workspaceSearch: () => { openWorkspaceSearch("", true); }`.
- `src/frame/callOpen.ts:63` anchor `openWorkspaceSearch(text);`.
- `src/frame/palette/barPanes.ts:56-58` anchor `export const barWholeWindow = signal(false);` plus the `effect` that resets it when `paletteOpen` goes false. `barPanes.ts:64-68` anchor `export function windowBarKey()`: toggles `paletteOpen` (lab off) or writes `barWholeWindow` then `paletteOpen = true`. It stays as it is.
- The old palette closes by writing `paletteOpen = false`, `paletteSeed = ""`, `paletteScoped = false` (`src/frame/Palette.tsx:425-427`, anchor `paletteSeed.value = "";` inside `close`), and clears `paletteScoped` on unmount (`Palette.tsx:490`, anchor `useEffect(() => (standalone ? undefined : () => { paletteScoped.value = false; }`). It never reads `pickerPlace`; the signal does not exist yet.
- `src/importOrder.ui.test.ts` (59 lines) cold-imports every non-test `.ts`/`.tsx` under `src/` as the first module of a fresh graph. `open.ts` will be one of them.
- Test config: `ui/shell/vite.config.ts:143` includes only `src/**/*.test.ts` (a `.test.tsx` is skipped silently). `store.ts` reads `window` at load (`store.ts:227`, anchor `export const winW = signal(window.innerWidth);`), so a test that imports it needs `// @vitest-environment happy-dom` as line 1. Precedent for a plain `.test.ts` with that docblock: `src/frame/paneRun.test.ts`.
- Names in this task are new. In `ui/shell/src` the only whole-word hits for them are four unrelated local helpers called `openPicker` (each clicks the layouts menu): `src/frame/sharedLayouts.ui.test.ts:35`, `src/frame/savedLayouts.ui.test.ts:34`, `src/frame/layoutNames.ui.test.ts:40` and `src/frame/topbarReach.ui.test.ts:112`. No file imports a name from `open.ts`, so there is no collision; leave them.

The ledger below covers `ui/shell/src` only. `.mjs` files (for example the browser fixture `frame/leadTile.surfaces.browser.mjs`, which sets `paletteOpen.value = true`) and test files are skipped on purpose. The ledger lists only the writers of the three palette signals and the callers of `openWorkspaceSearch(`. The sheet's openers (callers of `openLauncher` and `toggleLauncher`, writers of `launcherOpen`, the shortcut-id strings `togglePalette`, `openPalette` and `openLauncher`, and dynamic imports of `Palette` or `Launcher`) are not ledgered here: the sheet's open path does not change in Plan 1 (contract 12.1), and the cut-over (roadmap phase 84) counts them fresh with separate searches.

- [ ] **Step 1: Read first (re-read each file again right before you write or edit it)**

Read `src/frame/picker/types.ts` (the `Place` and `OpenRequest` declarations; `OpenRequest` is `{ text: string; place: Place }`), `src/state/store.ts` lines 150-180 (anchors above), and `src/frame/paneRun.test.ts` lines 1-30 for the test header. Confirm `Place` has kinds `top`, `scope`, `workspace`, `plugin`.

Before you write anything, run `pnpm lint > "${TMPDIR:-/tmp}/lint.before.txt" 2>&1` from the repo root (the file is outside the repo; the command exits 1 on the untouched tree, which is expected) and keep the file: its `biome:lint/...: baseline N, now M` lines are what Step 5 compares against.

- [ ] **Step 2: Write the failing tests first**

##### `open.test.ts`
Line 1 `// @vitest-environment happy-dom`. Imports: `afterEach`, `beforeEach`, `describe`, `expect`, `it`, `vi` from `vitest`; `paletteOpen`, `paletteSeed`, `paletteScoped`, `openWorkspaceSearch` from `"../../state/store"`; everything from `"./open"`; `type OpenRequest`, `type Place` from `"./types"` (both are used: see tests 3 and 4). `beforeEach`: `paletteOpen.value = false; paletteSeed.value = ""; paletteScoped.value = false; pickerPlace.value = null; typedMode.value = false;`. `actionsRequest` is read-only, so tests compare it to a value read before the press, never to an absolute number.

Tests (one `it` each):
1. **`openPicker()` with no argument**: seed `""`, scoped `false`, `pickerPlace.value` `null`, open `true`.
2. **`openPicker` writes what `openWorkspaceSearch` writes today.** Declare `const rows: [string, boolean, [string, boolean, boolean]][] = [["", true, ["", true, true]], ["release", false, ["release", false, true]], ["", false, ["", false, true]]]` (the annotation is needed: in an untyped array literal each element widens to `string | boolean | (string | boolean)[]` and `tsc` rejects it as an argument of `openWorkspaceSearch(query: string, scoped: boolean)`; `expected` is `[seed, scoped, open]`, written as literals, not computed) and loop with `for (const [query, scoped, expected] of rows)` (not `rows.forEach` with an arrow that returns a value: Biome's `useIterableCallbackReturn`). In each pass: reset the four signals (`paletteOpen`, `paletteSeed`, `paletteScoped`, `pickerPlace`), call `openWorkspaceSearch(query, scoped)`, and expect `[paletteSeed.value, paletteScoped.value, paletteOpen.value]` `toEqual` `expected`; reset again; call `openPicker({ text: query, place: scoped ? { kind: "workspace" } : { kind: "top" } })`; expect the same literal. The literals matter: after phase 78 `openWorkspaceSearch` calls `openPicker`, so a test that only compared the two functions with each other could no longer fail; one pinned to literals still can.
3. **A place other than top or workspace goes to `pickerPlace`, not to `paletteScoped`.** `const place: Place = { kind: "scope", scope: "apps" }`; `openPicker({ place })` leaves `paletteScoped.value` `false` and sets `pickerPlace.value` to that object (`toEqual` `place`).
4. **`readOpenRequest` round trip.** Declare `const reqs: OpenRequest[] = [...]` (the annotation is needed: in an untyped array literal `kind` widens to `string` and `tsc` rejects it as a `Place`). For each `req` of `reqs`, call `openPicker(req)` then expect `readOpenRequest()` `toEqual` `req`. The four rows: `{ text: "a", place: { kind: "top" } }`, `{ text: "", place: { kind: "workspace" } }`, `{ text: "x", place: { kind: "scope", scope: "apps" } }`, `{ text: "", place: { kind: "plugin", plugin: "reel", id: "s1", arg: "k", from: { kind: "workspace" } } }`. The last row must come back with `from` intact.
5. **`readOpenRequest` does not clear.** Call it twice after `openPicker`; both calls return equal values.
6. **`clearOpenRequest`** after `openPicker({ text: "a", place: { kind: "workspace" } })` sets seed `""`, scoped `false`, `pickerPlace.value` `null`, and leaves `paletteOpen.value` `true`.
7. **`onPickerClose` and `runPickerCloseHooks`.** Register `a` then `b` (`vi.fn`); `runPickerCloseHooks()` calls each once, `a` before `b`. Call the unregister function returned for `a`; the next `runPickerCloseHooks()` calls only `b`. Unregister `b` at the end of the test.
8. **`pressOpenKey`, closed to open.** Set seed to `"keep"`; `pressOpenKey()`; open is `true`, seed still `"keep"`, scoped still `false`, `pickerPlace.value` still `null` (today's Mod+K writes only `paletteOpen`).
9. **Closing policy, open to closed.** Open is `true`; `pressOpenKeyWith(false)`; open is `false`; `actionsRequest.value` is unchanged. (This uses the seam, not the real `pressOpenKey` or the real constant: roadmap phase 84 sets the constant to true by editing only `open.ts`, so no test here may depend on its value. Test 8 may stay on `pressOpenKey()`: a first press opens under either value.)
10. **Policy flip.** `pressOpenKeyWith(true)`: when closed, it opens and `actionsRequest.value` is unchanged; when open, it stays open and `actionsRequest.value` rises by exactly 1 per press (press twice, expect +2).
11. **Constants and starting values.** `typeof SECOND_PRESS_OPENS_ACTIONS` is `"boolean"` (the value is not pinned here: roadmap phase 84 sets it to true and edits only `open.ts`). Then `vi.resetModules()`, `const m = await import("./open")` (a fresh copy, with the real store), and expect `m.pickerPlace.value` `null` and `m.actionsRequest.value` `0`. The fresh import loads the real store graph with `open.ts` first, so give this test a timeout of `30_000` (the third argument of `it`); it is this task's cold-import test for `open.ts` (the "Cold import" rule in the header), in every case, and no other cold-import test is added. The `afterEach` `vi.resetModules()` (see test 12) cleans up after it.
12. **Loads without reading the store at module level.** `vi.resetModules()`; `vi.doMock("../../state/store", () => ({ get paletteOpen() { throw new Error("store read at load"); }, get paletteSeed() { throw new Error("store read at load"); }, get paletteScoped() { throw new Error("store read at load"); } }))`; `await expect(import("./open")).resolves.toBeDefined()`. A read of a store export while `open.ts` is being evaluated throws, so this is the real test of the Step 3 "top level" rule that `store.ts` will rely on once it imports `open.ts` (phase 78). Put it after test 11, and in `afterEach` call `vi.doUnmock("../../state/store")` and `vi.resetModules()`. Prove it can fail once `open.ts` exists (Step 3): temporarily add `void paletteOpen.value;` at the top level of `open.ts`, see this test fail, then remove the line. If vitest does not fire the getters on a load-time read (the test still passes with that line in), drop this test; the file then has 12 tests, the top-level rule is guarded only by reading Step 3 (test (d) checks imports, not reads), and the hand-over says so.
13. **A throwing close hook (Review Focus 3).** A hook that throws must not stop the hooks after it, and must not make `runPickerCloseHooks()` throw (that the sheet itself still closes is held by task 18's `close` test). `const err = vi.spyOn(console, "error").mockImplementation(() => {});` register `bad = vi.fn(() => { throw new Error("hook bug"); })` then `after = vi.fn()` with `onPickerClose`. `expect(() => runPickerCloseHooks()).not.toThrow()`; `after` was called once; `err` was called once. Unregister both and `err.mockRestore()`.

##### `openers.test.ts`
No docblock (node environment). Imports: `readdirSync`, `readFileSync` from `node:fs`; `join`, `relative`, `sep` from `node:path`; `fileURLToPath` from `node:url`; `describe`, `expect`, `it` from `vitest`. It reads the source; it imports nothing from the shell. Where the test file sits decides the root: `const SRC = fileURLToPath(new URL("../../", import.meta.url))` (that is `ui/shell/src/`).

Scan rule. Walk `SRC` the way `src/disabledOpacity.test.ts` does in `readTsx` (a recursive function over `readdirSync(d, { withFileTypes: true })`, `join` from `node:path`, skipping a directory named `node_modules`); take names ending `.ts` or `.tsx`, and skip names ending in `.test.ts`, `.test.tsx`, `.ui.test.ts`, `.d.ts` or `.fixtures.ts` (test support: the fixture files that earlier tasks put under `frame/picker/` write `paletteSeed.value = ""` in their setup), and the two files `frame/picker/open.ts` (the new home of the writes) and `frame/picker/testkit.ts` (test support whose `mountPicker` sets `paletteOpen.value = true`); a path is `relative(SRC, p)` with `sep` turned into `/`. Do not use `readdirSync(..., { recursive: true })`: no shell test uses it, and `tsconfig.base.json` has `"types": []`, so only the existing walk is known to type-check (`pnpm typecheck` in Step 5 must pass either way). **Before matching, drop every line whose first non-space characters are `//`, `*` or `/*`**, so that a comment is never counted as a writer: `Palette.tsx` has a comment that starts `// openWorkspaceSearch(query) while the palette is already open`, which the raw indirect scan counts. In each file match `/\b(paletteOpen|paletteSeed|paletteScoped)\.value\s*=(?!=)\s*([^;}\n]*)/g`. Trim the captured right-hand side, then name it: exactly `false` is a **close** (ignored); exactly `true` is `true`; starting with `!` is `toggle`; anything else is `text`. Build a map keyed `` `${relativePath}|${signal}|${kind}` `` to a count, close writes left out.

Ledger the map must equal (`toEqual`, computed fresh; counts are per file, not per line, so line shifts do not matter, and no line number in this ledger is something to search for: use the anchors). Class names are comments for the reader:

| key (file / signal / kind) | count | class and what happens to it |
|---|---|---|
| `state/store.ts` paletteSeed text | 1 | carries: phase 78 |
| `state/store.ts` paletteScoped text | 1 | carries: phase 78 |
| `state/store.ts` paletteOpen true | 1 | carries: phase 78 |
| `frame/sayItRun.ts` paletteSeed text | 1 | carries: phase 79 |
| `frame/sayItRun.ts` paletteOpen true | 1 | carries: phase 79 |
| `state/nativeAppMenu.ts` paletteSeed text | 1 | carries: phase 79 |
| `state/nativeAppMenu.ts` paletteOpen true | 1 | carries: phase 79 |
| `frame/Frame.tsx` paletteOpen toggle | 1 | press: `pressOpenKey` in phase 80 |
| `frame/commands.ts` paletteOpen toggle | 1 | press: `pressOpenKey` in phase 80 |
| `frame/commands.ts` paletteOpen true | 1 | plain open: stays |
| `frame/palette/barPanes.ts` paletteOpen toggle | 1 | plain toggle: stays |
| `frame/palette/barPanes.ts` paletteOpen true | 1 | plain open: stays |
| `frame/PhoneShell.tsx` paletteOpen true | 1 | plain open today; becomes `openPicker()` in phase 80 |
| `frame/TopBand.tsx` paletteOpen true | 1 | plain open: stays |
| `frame/Sidebar.tsx` paletteOpen true | 3 | plain open: stays |
| `frame/Rehearse.tsx` paletteOpen true | 1 | plain open: stays |
| `frame/frames/actions.tsx` paletteOpen true | 1 | plain open: stays |
| `frame/paneRun.ts` paletteOpen true | 1 | plain open: stays |
| `frame/Palette.tsx` paletteSeed text | 1 | the old palette's own close; goes with it in phase 84 |
| `frame/Palette.tsx` paletteScoped true | 1 | the `workspaceSearch` command handler inside the old palette (anchor `d.command === "workspaceSearch"`, the comment above it says "Search this workspace…"); goes with it in phase 84. (The `Segmented items={SCOPES}` handler and the `Search everything` button write `false`, which the scan ignores.) |

That is 20 keys (total count 22). A second table in the same test, for **indirect** openers (callers of `openWorkspaceSearch(`, definition excluded), two rows: `frame/commands.ts` 1, `frame/callOpen.ts` 1. Count matches of `/\bopenWorkspaceSearch\(/g` per file on the same comment-stripped text, skip `state/store.ts` (the definition) and the same test-file skip list; `toEqual` that map. A task that adds, moves or removes one of these writers updates the ledger in the same change and counts `openers.test.ts` among its files; Tasks 18 to 20 are expected to change none, so a failing `openers.test.ts` there is a stop, not something to edit away.

Assertions: (a) the `toEqual` for the direct-writer map; (b) the same for the indirect map; (c) a `it("the scan finds writers at all")` expecting the direct map to have more than 10 keys, so an empty scan cannot pass; (d) `it("open.ts imports only the signals package, the store and the types")`: read `frame/picker/open.ts` (from `SRC`), drop comment lines the same way as the scan, collect every specifier with `/\bfrom\s+"([^"]+)"/g`, take the unique set sorted (`[...new Set(specs)].sort()`), and expect `["../../state/store", "./types", "@preact/signals"]` (this pins the Step 3 rule that it imports no `Frame`, `commands`, `launcher` or `Palette` module). `openers.test.ts` has 4 tests.

Run both new test files now. `open.test.ts` must fail only because `./open` does not exist. In `openers.test.ts`, tests (a) to (c) pass at once (they need no new code) and (d) fails until Step 3 writes `open.ts` (`readFileSync` finds no file). If (a) or (b) reports a difference, an earlier task moved a writer or a non-test, non-fixture file wrote one of the signals. Name the file in the hand-over before anything else. Never add a row for a `.fixtures.ts` file (the scan skips them). Change a ledger row only for a file that really changed, and say in the hand-over which row changed and why.

- [ ] **Step 3: Write `picker/open.ts`**

Imports, as exactly these three statements and no other: `import { type ReadonlySignal, type Signal, signal } from "@preact/signals";`, `import { paletteOpen, paletteScoped, paletteSeed } from "../../state/store";` and `import type { OpenRequest, Place } from "./types";`. Test (d) reads these lines, so a code line other than an import must not contain the text `from "`.

**One hard rule: `open.ts` never reads a `store.ts` export at the top level of the module.** `store.ts` will import `open.ts` in phase 78 (`openWorkspaceSearch` becomes a call to `openPicker`), which makes a cycle that is safe only if every use is inside a function body. The module's own signals are created at the top level; the store's are touched only inside functions.

Exports, with signatures exactly as the contract (12) states them:
```ts
export const pickerPlace: Signal<Place | null>;                 // starts null; null means the top list
export const typedMode: Signal<boolean>;                        // starts false; INTERNAL, read by nothing after roadmap phases 102 to 105; the export is deleted in phase 105a
export const SECOND_PRESS_OPENS_ACTIONS: boolean;               // false
export const actionsRequest: ReadonlySignal<number>;            // a counter; starts 0
export function openPicker(req?: Partial<OpenRequest>): void;
export function readOpenRequest(): OpenRequest;
export function clearOpenRequest(): void;
export function onPickerClose(fn: () => void): () => void;
export function pressOpenKey(): void;
/** Test seam for `pressOpenKey`, not part of the interface: `pressOpenKey()` is `pressOpenKeyWith(SECOND_PRESS_OPENS_ACTIONS)`. Only `open.test.ts` imports it; no shipped file may. Deleted in roadmap phase 102, the first batch that removes the switches. */
export function pressOpenKeyWith(secondOpensActions: boolean): void;
```
`runPickerCloseHooks` is declared in the contract (12) right after `onPickerClose`:
```ts
export function runPickerCloseHooks(): void;                    // runs every registered onPickerClose fn, in the order registered
```
`pressOpenKeyWith` exists because the `true` branch of the policy cannot be reached while the constant is `false`, and because phase 84 changes the constant without editing `open.test.ts`, so no test may read its value (tests 9 and 10 use it). Later tasks use `runPickerCloseHooks` (the engine's close) and never import `pressOpenKeyWith`.

**Close in Plan 1.** `runPickerCloseHooks()` is the whole close-hook step here. The plug-in `beforeClose(env)` loop is not part of it: it needs a `RunEnv`, which Plan 1 builds nowhere, and roadmap phase 24a adds that loop in front of the `runPickerCloseHooks()` call (contract 9.5). Only task 18's engine `close` calls `runPickerCloseHooks()` (task 20 reaches it through that `close`), the old palette never dispatches `close`, and the engine's unmount does not run the hooks in Plan 1 (the contract's "every unmount" is cut-over work). So in Plan 1 the hooks run only in tests, and nothing depends on `beforeClose` or on any `onPickerClose` callback running outside a test.

Rules for the bodies (a signature and these rules determine them):
- `openPicker`: `text = req?.text ?? ""`, `place = req?.place ?? { kind: "top" }`. Write in this order: `paletteSeed.value = text`; `paletteScoped.value = place.kind === "workspace"`; `pickerPlace.value = place.kind === "top" || place.kind === "workspace" ? null : place`; `paletteOpen.value = true`. (Seed, scoped, open are in the order of `store.ts:166-168`; the open flag goes last so a subscriber that wakes on open already sees the request.) A workspace place is carried by `paletteScoped`, not by `pickerPlace`.
- `readOpenRequest`: `text` is `paletteSeed.value`; `place` is `pickerPlace.value` if not null, else `{ kind: "workspace" }` if `paletteScoped.value`, else `{ kind: "top" }`. It reads `.value` (not `.peek()`) so that a component that calls it while rendering follows the signals. It writes nothing.
- `clearOpenRequest`: `paletteSeed.value = ""`, `paletteScoped.value = false`, `pickerPlace.value = null`. It does not touch `paletteOpen`.
- `onPickerClose`: keep callbacks in a module-level `Set`; return a function that deletes that one callback. `runPickerCloseHooks` iterates the set in insertion order. Each call is in its own `try`/`catch` that reports with exactly one `console.error(...)` call per throwing hook and goes on (Review Focus 3): a plug-in's bug must not keep the sheet open or stop the hooks after it.
- `pressOpenKeyWith(flag)`: if `paletteOpen.peek()` is false, set `paletteOpen.value = true` and return (nothing else written). If it is true and `flag` is true, add 1 to the internal counter behind `actionsRequest` and return. Otherwise set `paletteOpen.value = false`. `actionsRequest` is the internal `signal(0)` typed as `ReadonlySignal<number>`.
- `SECOND_PRESS_OPENS_ACTIONS` carries a doc comment: false while the old palette is on Cmd+K, because a second press closes it, as `Frame.tsx:139` and `commands.ts:142` do today; the sheet opens Actions on a second press (design 11.1, owner decision O6; spec `docs/superpowers/specs/2026-12-16-one-picker-design.md`), so the cut-over (roadmap phase 84) sets it to true. Actions is also reachable through the footer's `actions` hint (contract 12). `typedMode` carries the comment from contract 12: false until the cut-over; while false the sheet is today's sheet byte for byte; read by nothing once its readers are removed (roadmap phases 102 to 105); the export itself is deleted in roadmap phase 105a.
- Do not import `Frame.tsx`, `commands.ts`, `launcher.ts` or `Palette.tsx`. Do not bind `pressOpenKey` to any key: contract 12.1 says Cmd+K stays on the old palette in this phase.

Run `open.test.ts` again. Passing: 13 tests (12 if test 12 was dropped under its fallback; the hand-over says so). Run `openers.test.ts` again. Passing: 4 tests.

- [ ] **Step 4: Check names (this task renames and moves nothing, so the search list is for "does anything already use these names")**

Run each separately from the repo root and expect the results given:
- Direct references: `grep -rnwE "openPicker|pickerPlace|pressOpenKey|pressOpenKeyWith|typedMode|actionsRequest|readOpenRequest|clearOpenRequest|onPickerClose|runPickerCloseHooks|SECOND_PRESS_OPENS_ACTIONS" ui/shell/src` prints `frame/picker/open.ts`, `frame/picker/open.test.ts` (and `openers.test.ts` only if its text uses one of the names), plus the four unrelated local `openPicker` helpers in `frame/sharedLayouts.ui.test.ts`, `frame/savedLayouts.ui.test.ts`, `frame/layoutNames.ui.test.ts` and `frame/topbarReach.ui.test.ts`. Pass means: no hit outside those that imports or exports one of these names, and `pressOpenKeyWith` appears only in `open.ts` and `open.test.ts`.
- Type references: nothing to search (this task declares no type).
- String literals: `grep -rn "\"openPicker\"\|'openPicker'" ui/shell/src` prints nothing.
- Imports of `open.ts`, any form (static, dynamic, alias): `grep -rnE "picker/open[\"']" ui/shell/src` prints nothing (`open.test.ts` imports `"./open"`, which has no `picker/` in it, and `openers.test.ts` names the file as `frame/picker/open.ts` in its skip rule, which does not end in a quote after `open`). `importOrder.ui.test.ts` finds `open.ts` by walking the directory, not by name.
- Re-exports and barrels: `grep -rn "export \* from.*picker" ui/shell/src` prints nothing.
- Tests and mocks: `grep -rln "vi.mock(.*store" ui/shell/src/frame/picker` prints only test files of earlier tasks that mock `../../state/store` (task 14's `run.test.ts` and possibly `run.golden.test.ts`). Pass means none of them imports `./open`: `grep -rln "from \"./open\"" ui/shell/src/frame/picker` prints only `open.test.ts`.

- [ ] **Step 5: Verify the phase**

From the repo root (the repo has no ESLint: lint is Biome through `tools/lint-ratchet.mjs`; the global rule for `npx eslint` does not apply, and this is the project's equivalent):
- `pnpm typecheck` (same as `node tools/typecheck.mjs`; the shell alone: `node tools/typecheck.mjs --filter @mini/shell --force`, a real run of about 1 minute: without `--force` a result for unchanged files is cached). Passing: exit 0, no diagnostics.
- `pnpm lint:style`. Passing: exit 0.
- `pnpm lint` already exits 1 on the untouched tree (its output lists rules whose count rose or fell against `tools/lint-baseline.json`), so exit 0 is not the test. Run `pnpm lint > "${TMPDIR:-/tmp}/lint.after.txt" 2>&1` now and compare it rule by rule with `${TMPDIR:-/tmp}/lint.before.txt` from Step 1 (the `biome:lint/...: baseline N, now M` lines). Passing: no rule's `now` figure is higher than in the Step 1 run and no rule appears that was not listed there. A fall is fine; name it in the hand-over. A new rule or a higher figure is a code fix. Do not run `pnpm lint --update` (it refuses to write while any count is above the baseline) and do not edit `tools/lint-baseline.json`.
- `pnpm --filter @mini/shell test src/frame/picker/open.test.ts src/frame/picker/openers.test.ts`. Passing: 13 tests in `open.test.ts` (12 if test 12 was dropped), 4 in `openers.test.ts`, no failures. Look for the test count in the output: the script runs with `--passWithNoTests`, so a mistyped path would also exit 0.
- `pnpm --filter @mini/shell test` (about 2 to 3 minutes). It exits 1 on the untouched tree: 1 failed (that same `importOrder.ui.test.ts` test 3 timeout), the rest passed, and 3 unhandled `ReferenceError: document is not defined` errors from `src/frame/paneSettle.ts:110` (reported against `sidebarPair.ui.test.ts` twice and `sidebarDndPanes.ui.test.ts`). Passing: the same single failure, the same 3 errors, and no other failure or error; the two new test files appear among the passed files.
- Phase-specific: `grep -rnE "picker/open[\"']" ui/shell/src --include=*.ts --include=*.tsx` prints nothing, so no shipped file imports `open.ts` and Cmd+K behaves as before. (A plain `grep -rn "picker/open"` prints only `openers.test.ts`, from its skip string.)

- [ ] **Step 6: Hand over to the integrator**

Files changed: `ui/shell/src/frame/picker/open.ts` (new), `ui/shell/src/frame/picker/open.test.ts` (new), `ui/shell/src/frame/picker/openers.test.ts` (new). Say in the hand-over whether any ledger row changed (Step 2), whether test 12 was kept or dropped, and that `pnpm lint` and the full shell test run fail on the untouched tree in the ways Step 5 lists (and that they failed in no other way after this task). Also say: `open.ts` exports `pressOpenKeyWith`, the test seam contract 12 declares (only `open.test.ts` imports it; no shipped file may; it is deleted in roadmap phase 102, the first batch that removes the switches), and no later task consumes it. Also say: the integrator may run `pnpm --filter @mini/shell test src/importOrder.ui.test.ts` once; on the untouched tree its third test times out at 120000 ms, so a timeout there is the baseline, and the agent did not run it (`open.test.ts` test 11 is this task's cold-import test). The engine's `close` (task 18; task 20 reaches it through that `close`, and the cut-over keeps it) must call `runPickerCloseHooks()` to run the `onPickerClose` callbacks; it is the only caller. In Plan 1 the plug-in `beforeClose` loop is not called and nothing but tests registers an `onPickerClose` callback (Step 3, "Close in Plan 1"). Suggested commit message: `picker: open state (openPicker, pressOpenKey, pickerPlace) and a test that lists every writer of the open signals`. Agents run no git commands in this repo.

### Task 18: useEngine, part 1: text, place and list

**Phase size: 4 files (3 new, 1 edited).** Within the limit of five.

**Depends on tasks 2, 3, 5, 6, 7, 8, 12, 13 and 17** (`picker/types.ts`; `buildItems`; `picker/rankPool.fixtures.ts` with `legacyBuildList`, `inputFor`, `CASES`, `shape` and `ACTIONS`, which the tests use; `picker/registry.ts` with `ensurePlugins` and `loadedPlugins`; `buildList`, `built` and `legacyGroups` in Palette; `createCrossSearch` and Palette's `search`/`cross`; `escStep`/`chipOf`; `forms.ts` for `idleForm`; `open.ts`). `useEngine` imports `idleForm` from `picker/forms.ts` and the `FormState` type from `picker/types.ts`.

#### What you build and why

Contract section 13 moves the command palette's state into one hook, `useEngine(props): Engine`. This task builds the first part: text, place, selection, the list, the cross-search view and the seed. Part 2 (task 19) adds forms, menus and banners. Task 20 adds the keys.

**Produces:** `useEngine(props: EngineProps): Engine`, called by Palette as `useEngine({ standalone, formMode: "pane", host })`. `EngineProps.host` is the `EngineHost` of contract 2.9. Export only `useEngine` from `useEngine.ts`. Import `Engine` and `EngineProps` from `./types` (the contract's `Engine` is `{ view, dispatch, key }`, see Step 3, "The `key` member"). Re-export nothing. The `Engine` fields Part 1 fills are in Step 3, "View fields".

**Consumes:** in `useEngine.ts`: `buildItems`, `buildList`, `createCrossSearch`, `escStep`, `chipOf`, `scopeOf`, `TOP`, `readOpenRequest`, `clearOpenRequest`, `runPickerCloseHooks`, `ensurePlugins`, `loadedPlugins`, `pluginsVersion` (from `./registry`), `idleForm`; from existing modules, imported as `Palette.tsx` imports them with the paths written for `picker/`: `currentHits` and `failureNotice` (`../../state/crossSearch`), `orderedWorkspaces` (`../../state/workspaceStepModel`), `itemTitle` and `phoneMode` (`../../state/store`), `loadClipKeep` (`../../state/clipKeepStore`), `loadUsage` (`../../state/usage`), `loadPaneSkills` (`../palette/agentSkills`), `recentItems` (`../../state/rank`), `getPages` (`../../state/pages`), `launcherApps` (`../../state/launcher`), `labCairn` (`../../state/labs`), `shellAppActions` (`../../state/nativeAppMenu`), `loadBotPictures` and `clearBotPictures` (`../../state/botPictures`), `refreshAddOnHosts`, `addOnReadFailed` and `READ_RETRY_MS` (`../../state/addOnLoad`), `api` (`../../api/client`). The other signals and helpers the Pools table names by anchor (`apps`, `catalogVersion`, `shownClipboard`, `matchQuicklinks` and so on) come from the modules `Palette.tsx` imports them from. In the tests only: `legacyBuildList`, `inputFor`, `CASES`, `shape` and `ACTIONS` (all from `picker/rankPool.fixtures.ts`), `CROSS_DEBOUNCE_MS` and `CROSS_MIN_CHARS` (task 8, from `picker/crossSearch.ts`), `onPickerClose`, `openPicker` and `pickerPlace` (task 17, from `picker/open.ts`).

After Tasks 18-20 the engine holds the query, the place, the selection, the list, cross search, forms and confirms, the Esc ladder, close and the core keys. It does NOT run rows: `Palette.tsx` still runs every row itself, and `run.ts` is not wired into the engine until roadmap phase 24a. See Global Constraints, "Plan 1 is a partial engine".

`Palette.tsx` keeps running. In this task it reads three things from the engine (query, place, selection) and nothing else. Palette's list stays what task 7 made it: `built` when `useBuilt`, else `legacyGroups`, in every place, `workspace` included. The engine builds its list with `buildList` from the same values. Test 2 proves that list equals today's for every open top and scope case of the DOM test, where the cross view holds no hits; test 12 proves the cross search's life cycle (`pending`, `notice`, stale hits). A list that holds cross rows is not compared with Palette's in this task. Palette does not show the engine's list until the cut-over. **Nothing is deleted from Palette except the three `useState` calls for `q`, `scope` and `sel`.** Palette's own loaders, `follow`/`searchSelection`, the cross effect and the full-list block still feed `built`, `legacyRanked`, `reelPhase`, the empty-state text (the `Nothing in Mini matches` line) and bot pictures. They go when the legacy memos and `run` go (cut-over).

##### The host-input bridge

`EngineView` has no field for `actions`, `fetched`, `incomplete`, retry, `links`, `usage`, `paneSkills` or cross hits, so Palette cannot read them back from the engine. And `ui/shell/src/frame/palette.incomplete.ui.test.ts` asserts `api.actions` is called once after mount and twice after Retry, so the engine must not call it while Palette's `loadFull` does.

So `EngineProps.host` is optional, with the `EngineHost` interface of contract 2.9 (marked temporary; task 2 already declared it in `types.ts`, so this task declares no type; do not declare it again). The block is a copy for reference:

```ts
export interface EngineHost {
  actions: ActionInfo[];
  cross: CrossResult & { q: string; source?: string };
  links: Quicklink[];
  usage: Map<string, number>;
  paneSkills: PaneSkill[];
  snippets: Snippet[];
}
```

- **With `host`** (Palette): the engine runs no loader. It uses the host's values and depends on the individual fields, not the host object, so a new object each render costs nothing. `view.cross.pending` is `false`; `view.cross.notice` follows the rule below; `answered` follows the rule below.
- **Without `host`** (the sheet, tests): the engine runs every loader itself, in this order: `loadClipKeep(standalone)`, quicklinks (the `links` state and its effect), `loadUsage` (the `usage` memo's loader), cross search through `createCrossSearch`, bot pictures, pane skills (`loadPaneSkills`, only when the focused pane is the Agent and not locked), `api.actions()` (`loadFull`), add-on hosts. Step 3, "Loaders without `host`", gives each one's source, dependencies and guard. Palette's copies are deleted when `ranked` and `run` leave.

**How Palette fills `host`.** After task 8, Palette's `cross` is `search.view.value`, a readonly `CrossView` (it has `tag`, not `source`), and `paneSkills` is the state `{ itemId, skills } | null`. Neither matches `EngineHost`, so Palette adapts them with two memoised values, so the identities are stable between renders:

```ts
const NO_SKILLS: PaneSkill[] = [];   // module level
const hostCross = useMemo(() => ({ workspace: cross.workspace, hits: [...cross.hits], failed: [...cross.failed], q: cross.q, source: cross.tag }), [cross]);
const hostSkills = paneSkills && paneSkills.itemId === skillPane ? paneSkills.skills : NO_SKILLS;
```

The engine turns `host.cross` back into a `CrossView` (`tag: source`) for `buildList`, in a `useMemo` on `host.cross.workspace`, `.hits`, `.failed`, `.q` and `.source` (Palette's `hostCross` keeps the arrays stable), so the `list` memo does not rebuild on every render. Without `host`, that `CrossView` is `search.view.value`. The `itemId === skillPane` check is the one Palette makes today before it builds skill rows.

##### Part 1 rules that narrow contract 13

- Unmount only disposes the cross search. It does not clear the seed, the place or the open request. Today's Palette clears only `paletteScoped` on unmount, and that stays in Palette.
- Palette does not read `engine.view.list`. Task 7 already routes Palette's list through `built` (labs off, and the query is not empty or the place is not TOP, with the `workspace` place taken from `scopedOn`) and through `legacyGroups` otherwise; that stays as it is. Palette's `scope` is `scopeOf(engine.view.place)`, which is `"all"` for both TOP and `workspace`, and task 7's `builtPlace` reads `scopedOn`, so the engine's place never changes what Palette draws.
- `changeQuery(next: string)` is one local function in `useEngine.ts`. Every path that sets the query (the `text` intent, `step` to a core place without `keepText`, `back`'s text rung, the seed rule) calls it and nothing else writes the query. In this task it stores `next` and resets `sel` to 0 when `next` differs from the stored query. Task 19 adds the form call inside it.
- `back` feeds `escStep` the TOP place, as task 20 expects.
- `moveId` is lazy (contract 13, Selection rule). A ref holds the pending id. The next time the typed list rebuilds, `sel` becomes the index of the row with that id, and the ref clears. At rest the intent records `restCurId` instead. Cross hits arriving with the selection on row 0 leave it on row 0; with the selection on a later row, it follows that row's id. Host-less `createCrossSearch` calls `onAccept` and the engine sends `moveId` for the current row only when `sel > 0`. In host mode Palette keeps its own `follow`/`searchSelection`.
- Nothing is built for `touch()`, `OpenEnv`, plug-in `open` hooks or a per-mount `refresh`. The registry is empty in Plan 1, so nothing runs them.

#### Files

| File | State | Role |
|---|---|---|
| `ui/shell/src/frame/picker/useEngine.ts` | new | the hook |
| `ui/shell/src/frame/picker/useEngine.test.ts` | new | DOM test through a tiny host component |
| `ui/shell/src/frame/picker/useEngine.loading.test.ts` | new | the plug-in loading and `back` cases; it mocks `./registry`, so it needs its own file |
| `ui/shell/src/frame/Palette.tsx` | edit | reads query, place and selection from the engine |

#### Contract this task implements

Contract section 13 (`useEngine`), with 2.7 (`Intent`), 2.9 (`EngineView`), 2.4 (`Pools`/`BuildListInput`), 2.3 (`CrossRequest`/`CrossView`), 5 (`createCrossSearch`), 7 (`chipOf`, `escStep`, `parentOf`, `scopeOf`, `PLACE_LABELS`, `TOP`) and 12 (`open.ts`). Where this text is narrower, this text wins for Part 1.

- [ ] **Step 1: read first**

Read at most 150 lines at a time.

- Contract sections 2.3, 2.4, 2.7, 2.9, 5, 7, 12, 13.
- `picker/rankPool.ts`, `picker/crossSearch.ts`, `picker/places.ts`, `picker/registry.ts`, `picker/items.ts`, `picker/types.ts`, `picker/open.ts`, `picker/forms.ts`. If `open.ts` lacks `readOpenRequest`, `clearOpenRequest`, `onPickerClose`, `runPickerCloseHooks` or `pickerPlace`, stop and report it to the integrator. Do not add them here.
- `Palette.tsx`: from `const [q, setQ]` to `const [sel, setSel]`; the seed effect (`if (seed) {`); the standalone reset effect; `const [links, setLinks]`; `const usage = useMemo`; the cross effect; the loaders the host-less engine copies (`const slimActions` down to `const actionKey`; `useEffect(() => { void loadClipKeep(`; `useEffect(() => { void loadUsage(`; `void loadBotPictures(` and the `clearBotPictures` effect under it; `const fullList` down to `useEffect(loadFull`; and the add-on host effect, the one whose dependency list is `[apps.value, addOnReadFailed.value]`); `const notice`; `const skillPane` and `const [paneSkills, setPaneSkills]`; `const groups = useMemo`; `const flat = groups.flatMap`, `const cur = flat[` and `searchSelection.current`; the Segmented `onChange` and the "Search everything" button near the end of the file.
- `state/launcherModel.ts`, `groupApps(launchable, { pinned, recent, query?, installs? })`.
- `ui/shell/src/frame/palette.incomplete.ui.test.ts`, `ui/shell/src/frame/palette.scoped.ui.test.ts`, `ui/shell/src/palettePrefetch.ui.test.ts`.

- [ ] **Step 2: the tests (write them first)**

`picker/useEngine.test.ts`. Mount a host component that calls `useEngine` and exposes `engine` through a variable (`mountHost(props?)`). Setup (copy from `picker/rankPool.dom.ui.test.ts`):

- Environment: happy-dom, as the file header comment `// @vitest-environment happy-dom` (the config `include` in `ui/shell/vite.config.ts` picks it up).
- Stub the API: `vi.mock("../../api/client", ...)` with `api.actions`, `api.coreSettings` and `api.usage` as `vi.fn`. `coreSettings` resolves `{}` and `usage` resolves `{ enabled: true, proactive: false, windowDays: 30, apps: [] }` unless a test says otherwise. Stub `invoke` the way `src/frame/palette.ui.test.ts` does: it resolves `{ status: "ok", invocation: "i", output: ... }`, with tabs output `{ tabs: [{ id, title, url }] }` and conversations output `{ conversations: [...] }`.
- Fake timers (`vi.useFakeTimers()`) because cross search debounces for `CROSS_DEBOUNCE_MS` (180). Where a test needs the clock, `vi.setSystemTime(1_700_000_000_000)`.
- Before each test reset the signals: `apps.value = []`, `activeWorkspaceId.value = "w1"`, `focused.value = null`, `agentApp.value = null`, `paletteSeed.value = ""`, `paletteScoped.value = false`, `pickerPlace.value = null`, `paletteSession.value = { shown: true, locked: false, seq: 1 }`.
- Render with `render()` from `preact` inside `act` from `preact/test-utils`. Where a test types, first `await` the `api.actions` promise (`await act(async () => { await Promise.resolve(); await Promise.resolve(); })`), so the actions are in the pool before the first keystroke.

Tests:

1. **Initial state.** Not standalone: `view.query === paletteSeed.value`, `view.place` from `readOpenRequest().place`. Standalone: `query === ""` and place TOP, even when `paletteSeed` is set. Two cases.
2. **List parity.** Run it over every entry of `CASES` (from `picker/rankPool.fixtures.ts`) that `rankPool.dom.ui.test.ts` runs through the DOM (the open top and scope cases), skipping the `workspace` case and the locked cases; locked behaviour is test 11. For each:
   - Fake timers on, `vi.setSystemTime(1_700_000_000_000)`; `api.actions` resolves `ACTIONS`; `invoke` is the stub above but resolves empty outputs (`{ tabs: [] }` and `{ conversations: [] }`), so the engine's settled cross view holds no hits and no failures, which is what `inputFor` carries for these cases. Test 12 keeps the stub that returns rows.
   - Set the signals the way `rankPool.dom.ui.test.ts` does for that case.
   - Mount with `standalone: false`.
   - Drive it: for a scope place, `dispatch({ type: "step", place: { kind: "scope", scope }, keepText: true })`, then `dispatch({ type: "text", value: c.query })`. Advance timers by 180 ms and flush promises, so the cross search has settled and `view.cross.pending` is false.
   - Assert `view.list` equals `legacyBuildList(inputFor(c))` through `shape()`, using fixtures `workspace: { id: "w1" }`, `agent: null`, `pane: null`, `usage: new Map()`, `now: 1_700_000_000_000`, `snaps: {}`.
   - A case whose query is `""` at place TOP is at rest, so skip the equality for it and assert instead that `view.list.flat` is empty and `view.phase === "rest"`.
3. **Text.** `dispatch({ type: "text", value: "wiki" })` sets `view.query` and `view.phase` to `"typed"`; clearing it returns `phase` to `"rest"`.
4. **Text change resets.** `dispatch({ type: "said", text: "hello" })` makes `view.said === "hello"`; then `dispatch({ type: "text", value: "a" })` makes `view.said === ""`.
5. **Place.** `dispatch({ type: "step", place: { kind: "scope", scope: "apps" } })` sets `view.place` and `view.chip`. A second dispatch of the same place does not change `view.sel` and does not re-render: count renders with a counter in the host component, and assert the count is unchanged after the second dispatch (same-value bail).
6. **Selection recipe.** Use the query of the `top|open|settings` case of `CASES`, and assert first that `view.list.flat.length >= 4`. `dispatch({ type: "moveTo", to: 3 })`, and assert `view.sel === 3` and `view.cur` is row 3 of `view.list.flat`. Then change the text and assert `sel === 0`.
7. **`moveTo` is stored as given.** `moveTo` with `to: 99` stores 99, and `view.cur` is the last row (read-time clamp, as `const cur` in `Palette.tsx` does). `to: -4` stores 0. At rest, `moveTo` with `to: 3` gives `view.sel === 3` unclamped. The existing Palette DOM tests (`src/frame/palette`) must pass unchanged: the wrapper's updater callers (ArrowDown and ArrowUp) clamp.
8. **Seed.** After mount, set `paletteSeed.value = "notes"`: `view.query === "notes"` and the place goes to TOP. Setting `pickerPlace` changes the place. Setting `paletteScoped.value = true` makes `view.place.kind === "workspace"`. Standalone: none of these apply.
9. **Scoped off, and `step` to TOP.** With `paletteScoped` true and place `workspace`, setting `paletteScoped.value = false` puts the place back to TOP. Also, from the `workspace` place with text `"abc"`, `dispatch({ type: "step", place: TOP, keepText: true })` gives place TOP and keeps the text.
10. **Unmount.** Set `paletteSeed`, `paletteScoped` and `pickerPlace`, then mount. Record `vi.getTimerCount()`. Type `"ab"` so a cross timer is pending, then unmount. Assert all three signals are still set, and that `vi.getTimerCount()` is back to the recorded value (the cross search was disposed).
11. **Locked.** Set `coreSettings` to resolve `{ "palette.quicklinks": [{ title: "Wiki", url: "https://wiki.example" }] }`. Mount with `standalone: true` and `paletteSession.value = { shown: true, locked: true, seq: 1 }` (`paletteSession` is exported from `state/desktopBridge`). Await `api.actions`, type `"wiki"` and advance 180 ms. Assert `view.locked`, that `invoke` was not called, that the list holds no quicklink row, and `view.cross.notice` is null. The unlocked control (same setup, not locked) shows a quicklink row for `"wiki"`. Do not count `coreSettings` calls: this engine runs host-less, so `loadClipKeep` calls it in both cases, and the quicklinks effect calls it as well when not locked.
12. **Cross.** Without `host`, `api.actions` resolves `ACTIONS` (awaited before typing), `invoke` is the stub above. Typing two or more characters (`CROSS_MIN_CHARS`) and advancing 180 ms calls the stubbed `invoke` twice, once with `action: "browser.tabs.list.v1"` and once with `action: "agent.conversations.list.v1"` (the two read-only actions of `ACTIONS`, each asked as its own source), and not at all before the 180 ms are up; `view.cross.pending` is true before and false after. The notice rule: `view.cross.notice` is non-null only when `!locked && scopeOf(place) === "all"` and the stored cross result is for the current trimmed query and workspace. Add a stale-hit case: change the text after the hits arrive, and assert `notice` is null until the new result lands.
13. **Host mode.** With `host`, typing and advancing timers calls none of `api.actions`, `api.usage`, or cross-search `invoke`. (Do not assert on `api.coreSettings`: with `host` the engine runs no loader, `loadClipKeep` included, because Palette's own effect already calls it.) Without `host`, `api.actions` is called once.
14. **`back`, text then close.** With text typed, `dispatch({ type: "back" })` clears the text (`view.query === ""`, rung `text`) and `close` has not run; a second `back` runs `close`. With empty text, `back` runs `close` at once. The text rung does not depend on a plug-in. The test stays at the top place and tests no `place` rung (it is not reached in Part 1). (`useEngine.loading.test.ts` runs the same ladder with the registry mocked, with no plug-in loaded and with one loaded.)
15. **`close`.** `openPicker({ text: "a", place: { kind: "workspace" } })` before the mount. Register two `onPickerClose` callbacks (spies); `dispatch({ type: "close" })` runs both, in order, and afterwards `readOpenRequest()` equals `{ text: "", place: { kind: "top" } }`. Add a second case: the first callback throws. `dispatch` does not throw, the second callback still runs, `console.error` is called (spy it, restore it), and `readOpenRequest()` is again the empty request. Do not mock `./open`.
16. **`focus`.** `dispatch({ type: "focus", target })` sets `view.focus` to `{ target, rev: 1 }`; a second dispatch gives `rev: 2`.
17. **`placement`.** `dispatch({ type: "placement", plugin: "bar", value })` makes `view.placement` equal `value`. Part 1 keeps one value per plug-in: `view.placement` is the most recently set non-null entry, and a dispatch with `value: null` removes that plug-in's entry. Test both: set, then clear (`view.placement` is null again).
18. **`step` text rule.** A core place with no `keepText` clears the text; with `keepText: true` it keeps it; a plugin place keeps it (contract 7.1).
19. **Padding in the field.** Same setup as test 12 (no `host`, not locked, place TOP), plus a `notes.search.v1` action with `sideEffect: "none"` in the actions the test resolves. Type `"a "` (one character and a space) and advance 180 ms: `invoke` is not called and `view.cross.pending` stays false. Then type `"  ab "`: after 179 ms there is still no call; after one more millisecond there is exactly one call to the notes action, with input `{ query: "ab", limit: 8 }` (the engine trims, `crossOpen` does not trim again).
20. **Selection follows cross hits.** (a) With `sel` 0, let cross hits arrive: `sel` stays 0. (b) Cross rows come after every other row, in source order (tabs before chats), so only a cross row can move, and only when an earlier source answers after it. Type `"list"` (it matches the two action rows `List tabs` and `List chats`, so the cross rows start at index 2 or later). Make the `invoke` stub answer `agent.conversations.list.v1` at once with `{ conversations: [{ id: "c1", title: "Packing list" }] }`, and hold the `browser.tabs.list.v1` reply on a promise the test resolves later, with `{ tabs: [{ id: "t1", title: "Reading list", url: "https://wiki.example/list" }] }`. Advance 180 ms so the chat hit lands. Find the chat row in `view.list.flat` (its `id` starts with `chat:`), `dispatch({ type: "moveTo", to: <its index> })`, then resolve the tabs reply and flush. Assert `view.cur?.id` is still that chat row's id and `view.sel` is the old index plus 1 (the tab row now sits before it). This test fails if the follow code is removed. (c) `moveId` is lazy: dispatch `{ type: "moveId", id }` for an id not yet in the list; `sel` is unchanged until the list contains it, then becomes its index and the pending id clears.
21. **Cold import.** `useEngine.ts` is a new non-test module, so this file proves its first import in a fresh module graph. Begin the test with `vi.useRealTimers()`, then `vi.resetModules(); await expect(import("./useEngine")).resolves.toBeDefined();` with a timeout of `30_000` as the third argument of `it`. The `// @vitest-environment happy-dom` line this file already has covers the hook's Preact import. A failure that names a file and says "Cannot access … before initialization" is an import cycle in `useEngine.ts` and is this task's to fix.
**Plug-in tests** (`pluginsLoading`, the chip, `back`). Create `picker/useEngine.loading.test.ts` (`// @vitest-environment happy-dom` on line 1; copy the host component and the api mock from `useEngine.test.ts`). Mock the registry so the test controls when loading ends:

```ts
vi.mock("./registry", async (orig) => ({ ...(await orig<typeof import("./registry")>()), ensurePlugins: vi.fn(), loadedPlugins: vi.fn(() => []) }));
import { ensurePlugins, loadedPlugins } from "./registry";   // plus `import type { PickerPlugin, PluginId } from "./types"`

it("pluginsLoading is true until ensurePlugins settles, and the list works meanwhile", async () => {
  let settle!: () => void;
  vi.mocked(ensurePlugins).mockReturnValue(new Promise<void>((r) => { settle = r; }));
  vi.mocked(api.actions).mockResolvedValue(ACTIONS);   // `api` from "../../api/client" (mocked above), `ACTIONS` from "./rankPool.fixtures"
  mountHost();
  expect(engine.view.pluginsLoading).toBe(true);
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });   // the host-less engine loads its own actions
  act(() => engine.dispatch({ type: "text", value: "List tabs" }));
  expect(engine.view.phase).toBe("typed");
  const shown = engine.view.list.flat.length;
  expect(shown).toBeGreaterThan(0);                   // the list has rows while the plug-ins load
  await act(async () => { settle(); });
  expect(engine.view.pluginsLoading).toBe(false);
  expect(engine.view.list.flat.length).toBe(shown);   // and loading ending did not drop them
});

it("the chip asks a loaded plug-in's place() with the PlugCtx and that plug-in's snapshot", () => {
  const place = vi.fn(() => ({ label: "Fake place" }));
  vi.mocked(loadedPlugins).mockReturnValue([{ id: "fake" as PluginId, place } as PickerPlugin]);
  vi.mocked(ensurePlugins).mockReturnValue(Promise.resolve());
  mountHost();
  act(() => engine.dispatch({ type: "step", place: { kind: "plugin", plugin: "fake" as PluginId, id: "x" } }));
  expect(place).toHaveBeenCalledWith("x", expect.objectContaining({ place: expect.objectContaining({ kind: "plugin" }), query: "" }), undefined);
  expect(engine.view.chip).toBe("Fake place");
});

it("a load that rejects still ends the loading state, with no unhandled rejection", async () => {
  vi.mocked(ensurePlugins).mockReturnValue(Promise.reject(new Error("chunk 404")));
  mountHost();
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  expect(engine.view.pluginsLoading).toBe(false);
});

it.each([
  ["no plug-in loaded", [] as PickerPlugin[]],
  ["a plug-in loaded", [{ id: "fake" as PluginId } as PickerPlugin]],   // it says nothing about Esc: the text rung does not depend on a plug-in
])("back clears the text, then closes, with %s", (_name, loaded) => {
  vi.mocked(loadedPlugins).mockReturnValue(loaded);
  vi.mocked(ensurePlugins).mockReturnValue(Promise.resolve());
  mountHost();
  act(() => engine.dispatch({ type: "text", value: "abc" }));
  act(() => engine.dispatch({ type: "back" }));
  expect(engine.view.query).toBe("");                 // rung "text"
  // the open request is still there: `close` did not run
  act(() => engine.dispatch({ type: "back" }));
  // rung "close": the spy registered with `onPickerClose` before the mount has run
});
```

`mountHost` and `engine` are the names of the host helper and the exposed variable in `useEngine.test.ts`; use whatever it calls them. In the last test, register an `onPickerClose` spy before mounting and assert it is not called after the first `back` and is called once after the second. In `beforeEach`, set `loadedPlugins` to `mockReturnValue([])` and `ensurePlugins` to `mockReturnValue(Promise.resolve())`, so a test that sets neither still mounts.

- [ ] **Step 3: the hook**

`picker/useEngine.ts`. Export `useEngine`.

##### View fields (Part 1)

Fill the fields below. Fields owned by task 19 (`form`, `menu`, `banners`, `notes`, `draft`, `info`) get their idle values (`form: idleForm`, the others null or empty).

| Field | Part 1 value |
|---|---|
| `phase` | `"rest"` when `query.trim() === ""` and the place is TOP; else `"typed"` when the place is TOP; else `"place"` |
| `query`, `place`, `sel`, `locked`, `standalone`, `focus`, `placement`, `said` | the stored state (`said` is the stored `said` text, emptied by a `text` change) |
| `chip` | `chipOf(place, loadedPlugins(), plugCtx, snaps)` (see below) |
| `list` | at `phase === "rest"` the empty list `{ groups: [], flat: [], found: 0, noMatch: false }` (a module constant) and `buildList` is not called (contract 13); otherwise `buildList(input)` |
| `rest` | `{ groups: [], leadsReturn: null }` |
| `restFlat` | `[]` |
| `restCur` | `restFlat.find((it) => it.id === restCurId)` (always undefined in Part 1) |
| `cur` | the row of `list.flat` at `min(sel, flat.length - 1)`, read-time clamp; `undefined` when empty |
| `target` | `cur` |
| `noMatchLine` | `list.noMatch ? \`Nothing in Mini matches "${query.trim()}".\` : null` |
| `empty` | `null` |
| `count` | `null` |
| `cross` | `{ pending, notice, answered }` (see below) |
| `apps` | the literal `{ pinned: [], recent: [], all: [], results: null }` |
| `pluginsLoading` | see below |
| `footer` | `{ primary: null, hasActions: false, hints: [], esc: "close" }` |
| `field` | `{ label: "Search apps", placeholder: "Search apps", fit: [], describedBy: ["pal-hints"] }` |
| `placeholder` | `"Search apps"` |
| `numbered` | `[]` |
| `digits` | `{}` |
| `modHeld` | `false` |
| `typingTo` | `"copy"` |

Later tasks replace the idle values (`rest`, `apps`, `footer`, `field`, `numbered`, `digits`) when their sources exist; nothing in Palette reads them in Part 1.

- `chip = chipOf(place, loadedPlugins(), plugCtx, snaps)` (contract 7, four parameters). `plugCtx` is the `PlugCtx` of contract 2.10, built in the same `useMemo` pass as `input` from the same values (`query`, `trimmed`, `place`, `scope = scopeOf(place)`, `locked`, `standalone`, `now`, `workspace`, `pane`, `agent`, `usage`, `actions`, `pool = pools.all`, `recent`, `cross = cross.view`, `shownCross`); `snaps` is the same object passed to `buildList`. In Part 1 the registry is empty, so `place` is never called; the loading test passes a fake plug-in to prove the call shape.
- **Where the engine's own inputs come from** (they are not host fields):
  - `locked`: `standalone && paletteSession.value.locked` (`paletteSession` from `../../state/desktopBridge`).
  - `workspace`: `{ id, name }` from `activeWorkspaceId.value` and the `label` of `orderedWorkspaces(contexts.value).find((w) => w.context.workspace === id)` (the expression Palette's `wsName` uses).
  - `pane`: `{ id: pane.id, appId: pane.appId, appName: itemTitle(pane).app }` where `pane` is `focused.value`; null when `standalone`.
  - `agent`: from `agentApp.value`; null when `locked`.
  - `now`: `Math.floor(Date.now() / 60000) * 60000`, computed each render, so the memo deps hold the bucket and not the clock.
  - `snaps`: for each loaded plug-in that has a `read`, `snaps[id] = read(env)`, where `env` is a `ReadEnv` (contract 2.10): `request` from `readOpenRequest()` taken once on mount, `captured` `{ focusedId: null, lasso: null, domText: null, spot: null }`, and `query`, `actions`, `now`, `place`, `locked`, `standalone`, `pane` and `agent` from the values above. A plug-in with no `read` has no entry. Keep it stable between renders (contract 13, Snapshot stability): hold the previous `snaps` in a ref; for each plug-in keep its previous snapshot when the new one is shallow-equal (same own keys, `Object.is`-equal values; a non-object compares with `Object.is`), and return the previous `snaps` object itself when every entry was kept and the keys are unchanged. When no loaded plug-in has a `read`, return one module-level `NO_SNAPS` constant (`{}`).
  - `recent`: `recentItems(pools.all, usage, pools.all.length)`, with `recentItems` imported from `../../state/rank`. This is the call Palette makes today (`const recent = recentItems(all, usage, all.length)`); write no sort of your own.
  - `shownCross`: the hits of `currentHits(...)` (`state/crossSearch.ts`) for the current query and workspace.
- `focus` is `{ target, rev: prev.rev + 1 }`, set only through one named helper, `bumpFocus(target)`. Task 20 relies on it.
- `placement` keeps one entry per plug-in. The `placement` intent is `{ type: "placement"; plugin: PluginId; value: SheetPlacement | null }`; a non-null value sets that plug-in's entry, a null value removes it. `view.placement` is the most recently set non-null entry, else null.
- `pluginsLoading`: the engine calls `ensurePlugins()` once on mount without awaiting (contract 13, first open), and `pluginsLoading` is `true` from the first render until that promise settles. A rejection counts as settled (`.then(done, done)`), and nothing is written after unmount (`alive`).
- `cross`:
  - `pending` is `false` in host mode, else the `createCrossSearch` pending signal.
  - `notice` is `!locked && scopeOf(place) === "all" && cross.q === query.trim() && cross.workspace === workspace.id ? failureNotice(cross.failed) : null` (`failureNotice` from `state/crossSearch.ts`).
  - `answered` is `cross.q ? (cross.tag === undefined ? { q: cross.q } : { q: cross.q, tag: cross.tag }) : null` (host mode: `source` plays the part of `tag`).

##### Loaders without `host`

Each is a copy of the `Palette.tsx` code found by its anchor, with the engine's own `standalone`, `locked`, `workspace.id` and `actions`; nothing else in it changes. Every effect below starts with `if (props.host) return;`, so none runs in host mode.

- **Actions:** `const [fetched, setFetched] = useState<ActionInfo[] | null>(null)`; `slimActions = shellAppActions.value`; the engine's `actions` is `props.host?.actions ?? fetched ?? slimActions`; `actionKey` is Palette's `const actionKey = useMemo(` over `slimActions`.
- **Full list:** the `fullList` and `mounted` refs and `loadFull`, as Palette has them (anchor `const loadFull`; `mounted` is cleared on unmount), run by `useEffect(loadFull, [catalogVersion.value, actionKey])`. A rejection sets nothing in Part 1 (the view has no `incomplete` field).
- **Clip-keep:** `void loadClipKeep(standalone)`, deps `[standalone, paletteSession.value.seq]`.
- **Quicklinks:** the `links` state and its effect (anchor `const [links, setLinks]`), deps `[locked]`.
- **Usage:** `void loadUsage()`, deps `[]`; the engine's `usage` is the `usageCounts(usageInfo.value)` memo of Palette's `const usage = useMemo`, or `props.host.usage` in host mode.
- **Bot pictures:** when `cross.view.workspace === workspace.id`, `void loadBotPictures(cross.view.hits, actions, api.invoke, contexts.value?.active)`, deps `[cross.view, actions, workspace.id]`; and `useEffect(() => { clearBotPictures(); return clearBotPictures; }, [workspace.id])`.
- **Pane skills:** the `skillPane` expression and its effect (anchor `const skillPane`), deps `[skillPane]`; the pool's `skills` is built only while the stored `itemId` equals `skillPane`.
- **Add-on hosts:** Palette's effect (anchor: the one with deps `[apps.value, addOnReadFailed.value]`): `void refreshAddOnHosts(apps.value, (id) => api.app(id))`, then, when `addOnReadFailed.value.size` is non-zero, a timer that runs it again after `READ_RETRY_MS + 50` and is cleared on cleanup.

##### The `key` member

The contract's `Engine` is `{ view; dispatch; key(ev, rows?): KeyOutcome }`, so the hook returns `{ view, dispatch, key }`. In this task `key` is a placeholder that handles no key: a module-level `const NO_KEY: Engine["key"] = () => ({ prevent: false, stop: false });`, with a one-line comment that the key handler replaces it (written without a task number). Nothing calls it in Part 1, and no test asserts on it; the type check is what proves it. Task 20 replaces it with the real `key(ev, rows?)`.

##### Intents handled

`text`, `step`, `moveTo`, `moveId`, `said`, `focus`, `placement`, `back`, `close`. All others (including `key`) return the state unchanged (tasks 19 and 20).

- **`text`**: calls `changeQuery(value)`; clears `said` with `setSaid("")`.
- **`said`**: stores the text with `setSaid(intent.text)`. `said` is one state, `const [said, setSaid] = useState("")`, written only by the `said` and `text` cases.
- **`step`**: sets the place. A core place calls `changeQuery("")` unless `keepText: true`; a plugin place keeps the text (contract 7.1). Selection resets to 0 only when the text or place actually changes (compare places with a small local `samePlace`: same `kind` and the same `scope`, `plugin` and `id` where the kind has them).
- **`moveTo`**: a number is stored as given, floored at 0, clamped at read time. `"next"`/`"prev"` clamp (no wrap) against the engine's own displayed length: `restFlat` at rest, else `list.flat`. Palette never uses them. A same-value dispatch bails.
- **`moveId`**: lazy, see "Part 1 rules".
- **`back`**: `escStep({ menu: null, form: idleForm, place: TOP, query, escClearsText: true })`. Rung `"text"` calls `changeQuery("")`; `"close"` runs `close`; `"menu"` and `"form"` do nothing in Part 1. The ladder runs in this order: `menu`, `form`, `place`, `text`, `close` (O8, contract 7.1). `place` is always TOP here, so the `place` rung is not reached; it sits before the `text` rung, so once a place is fed in, a place that is not the top steps back before typed text clears. The text rung is on for every view except the old palette, and no plug-in decides it: task 20 passes `escClearsText = props.legacyEscClearsText ?? true`, so the old palette keeps its own bar-only rule and, because the engine feeds it the top place, its own closing from a place. Roadmap phase 43 feeds the live place to every other view.
- **`close`**: `try { runPickerCloseHooks(); } finally { clearOpenRequest(); }`. `runPickerCloseHooks` (contract 12) never throws: it logs a throwing hook with `console.error` and goes on to the next one. The `finally` keeps `clearOpenRequest` running even if something else in the `try` throws. Plug-in `beforeClose(env)` hooks are NOT called in Plan 1: they take a `RunEnv` (contract 2.10) and this task builds none (task 19 gives the same reason for not running rows). Roadmap phase 24a builds the `RunEnv` and adds the `beforeClose` loop in front of `runPickerCloseHooks` (contract 9.5); the registry is empty until then, so no behaviour is lost. Palette does not dispatch `close` in Part 1.

##### Pools

Anchors are names in `Palette.tsx`; search for the text.

| Field | Source |
|---|---|
| `all` | the `buildItems(actions)` call; deps `actions`, `apps.value`, `catalogVersion.value`, `pluginCommands.value`, `addOnReadFailed.value`, `phone`, `poolKey`, `launcherApps.value`, `labCairn.value`, `pagesCache` (defined under the table) |
| `actions` | `host.actions`, else the engine's own list (see "Loaders without `host`") |
| `calc` | the `const calc` expression |
| `links` | `matchQuicklinks` (the `const linkHits` expression); `[]` when locked |
| `clipboard` | `shownClipboard.value` |
| `clipHeld` | `clipboardHeld.value` |
| `snippets` | host's, else `readSnippets()` once on mount (the engine writes none) |
| `sysApps` | `systemApps.value` |
| `tiling` | the `const tilingItems` expression |
| `system` | the `const systemItems` expression |
| `link` | `linkRow(q, appById.value)`; null when locked |
| `skills` | `{ paneId: pane.id, itemId: pane.id, skills }` when the host (or loader) skills are non-empty and the pane exists, the pane is the Agent and not locked; else `null` |
| `installed` | `appById.value` |
| `now` | a 60-second bucket |

The `all` memo's dependencies, in words: `phone = phoneMode.value`; `poolKey = loadedPlugins().map((p) => p.poolKey?.() ?? "").join("|")` (contract 13); `pagesCache` is the array `getPages()` returns (a module-level cached array, so a stable dependency). `launcherApps`, `labCairn` and the pages are read inside `buildItems` and are missing from today's dependency list; they are added (contract 13). Do not carry over today's `keptAtOpen`, `thereAtOpen` or `peersNow` (the three kin values above `const all = useMemo` in `Palette.tsx`): they are the kin lab's, and kin enters through `poolKey` later.

##### Cross request

`CrossRequest = { query: q.trim(), actions, locked, scope: scopeOf(place), kinds: null, tag: null, context: () => contexts.value?.active }`.

##### Memos and seed

- `list = useMemo(() => (phase === "rest" ? EMPTY_LIST : buildList(input)), [query, place, now-bucket, locked, standalone, workspace.id, agent.id, pane?.id, usage, cross.view, pools, snaps, pluginsVersion.value])`. `input` is the `BuildListInput` of contract 2.4: `{ query, place, now, locked, standalone, workspace, agent, pane, usage, cross: cross.view, pools, snaps, plugins: loadedPlugins() }`, built in the same pass as `plugCtx`.
- **Seed rule.** Applies a changed non-empty `paletteSeed` (query set through `changeQuery`, place back to TOP, only when not standalone), a changed `pickerPlace`, and `paletteScoped` turning on (place `workspace`). `paletteScoped` turning off while the place is `workspace` puts the place back to TOP. It never clears a signal.
- **Initial state.** `query = standalone ? "" : paletteSeed.value`; place from `readOpenRequest().place` when not standalone, else TOP. The seed effects fire only on later changes.

- [ ] **Step 4: wire `Palette.tsx`**

About 40 lines move or change. Re-read each range before editing. Use the text anchors below; line numbers drift after tasks 7 and 8.

**4.0 Hoist, then call.** `useEngine` must run before the first reader of `q`, `scope` or `sel` (`useScrollCue(scopesRef, …, scope)` is the first). Insert the engine call straight after the `const actionKey = useMemo(` statement and before `const [form, setForm] = useState<FormState>(idleForm)` (task 12's replacement for the three draft `useState` lines, so it sits straight after `actionKey`). Move these declarations, unchanged, to just above that call. Move only state, ref, signal-read and `useMemo` declarations; every effect stays where it is:

- `session` and `locked`;
- `pane` (`standalone ? null : focused.value`);
- the `links` `useState` (its effect stays below);
- `follow`, `searchSelection`, `search` (task 8's `useMemo(() => createCrossSearch(...), [])`) and `cross` (`search.view.value`);
- the `usage` `useMemo`;
- `skillPane` and the `paneSkills` `useState`.

`snippets` and `actions` are already above that point. The cross `search.start` effect, the `search.dispose` effect, `loadUsage` and `loadPaneSkills` stay below. Run `node tools/typecheck.mjs --filter @mini/shell` from the repo root after the move and before the wiring. If a moved declaration reads a name that is still below, move that name too when it is a plain state or signal read; otherwise stop and report it.

**4.1** Import `useEngine` from `./picker/useEngine`, and `TOP` and `scopeOf` from `./picker/places`. Add the module-level `NO_SKILLS` and, after the moved declarations, `hostCross` and `hostSkills` (see "How Palette fills `host`"). Then:

```ts
const engine = useEngine({ standalone, formMode: "pane", host: { actions, cross: hostCross, links, usage, paneSkills: hostSkills, snippets } });
```

**Where 4.2 to 4.4 go.** Delete the three `useState` lines (`const [q, setQ]`, `const [scope, setScope]`, `const [sel, setSel]`) where they stand, near the top of the component. Nothing between them and `const actionKey` reads `q`, `scope` or `sel`. Write the code of 4.2, 4.3 and 4.4, in that order, immediately after the `const engine = useEngine(...)` line of 4.1 and before `const [form, setForm] = useState<FormState>(idleForm)`. Do not write any of it in the place of a deleted line: those lines come before `const engine`, and reading `engine` there fails at render with a ReferenceError.

**4.2** `const q = engine.view.query`; `const setQ = (v: string) => engine.dispatch({ type: "text", value: v })`.

**4.3** `const scope = scopeOf(engine.view.place)`; `const setScope = (v: PaletteScope) => engine.dispatch({ type: "step", place: v === "all" ? TOP : { kind: "scope", scope: v }, keepText: true })`. `"all"` is not a `CorePlace`; it is the TOP place, so `scopeOf(TOP) === "all"`.

The seed effect (`if (seed) { setQ(seed); setScope("all"); }`) stays and now calls the wrappers. The engine's seed rule does the same thing; both are idempotent through the same-value bail. The `workspaceSearch` command handler (`setScope("all"); setQ(""); paletteScoped.value = true`) keeps its code and turns Palette's `scopedOn` on. Task 7's `builtPlace` reads `scopedOn`, not the engine's place, so Palette draws the same list whichever place the engine holds at that moment (the engine's seed rule moves it to `workspace` when `paletteScoped` turns on).

**4.4** Selection. After the 4.3 code (see "Where 4.2 to 4.4 go"), write:

```ts
const selNow = useRef(0);
selNow.current = engine.view.sel;
const setSel = (n: number | ((s: number) => number)) => {
  const to = Math.max(0, typeof n === "function" ? n(selNow.current) : n);
  selNow.current = to;
  engine.dispatch({ type: "moveTo", to });
};
const sel = engine.view.sel;
```

The ref is synced on each render, so two ArrowDowns before a render compose. The updater callers (ArrowDown and ArrowUp) clamp, not wrap.

**4.5** Nothing else is deleted. The loaders, `follow`, `searchSelection`, the `cross` state, the `fullList` block and `skillPane` stay.

**4.6** Leave the list code alone. `labsOff`, `builtPlace`, `useBuilt`, `built`, `legacyRanked`, `legacyGroups`, `groups`, `found` and `noMatch` stay exactly as task 7 left them, and Palette reads nothing from `engine.view.list`. The only effect of 4.2 to 4.4 on them is that `q`, `scope` and `sel` now come from the engine, and `builtPlace` still reads `scopedOn`. The reset effect (`[q, scope, source]`) stays.

**4.7** Three handlers keep their code: the Segmented `onChange` (`paletteScoped.value = false; setScope(v)`), the `workspaceSearch` command handler of 4.3, and the "Search everything" button (`paletteScoped.value = false; setSel(0)`). When `paletteScoped` turns off, the engine's seed rule sends a `workspace` place back to TOP (engine test 9); when it turns on, the rule moves the place to `workspace`. Palette's list does not read that place.

- [ ] **Step 5: verify**

Run every command from the repo root.

- Before the first edit, run `pnpm lint` once and keep its per-rule counts. It already exits 1 on the untouched tree; that is not your fault.
- Also before the first edit, run `pnpm --filter @mini/shell build` once on the untouched tree and keep its chunk-size output: whether it prints the `(!) Some chunks are larger than 400 kB` warning, and if it does, the name and size of each chunk listed under it. This run is the baseline for the build check at the end. If the build exits non-zero on the untouched tree, say so in the hand-over and use its output as far as it goes.
- Also before the first edit, run `pnpm --filter @mini/shell test` once (about 140 s) and write down its `Test Files` and `Tests` lines. Expect exit 1 with the one failing file `src/importOrder.ui.test.ts` and the 3 `ReferenceError` errors the plan header names under "Starting point".
- While working: `node tools/typecheck.mjs --filter @mini/shell`.
- `pnpm --filter @mini/shell test src/frame/picker/useEngine.test.ts`
- `pnpm --filter @mini/shell test src/frame/picker/useEngine.loading.test.ts`
- `pnpm --filter @mini/shell test src/frame/picker/rankPool.dom.ui.test.ts` (this is the DOM test that mounts the old palette, not `rankPool.golden.test.ts`)
- `pnpm --filter @mini/shell test src/frame/palette` (includes `src/frame/palette.incomplete.ui.test.ts`, which must still see one `api.actions` call after mount and two after Retry, and `src/frame/palette.scoped.ui.test.ts`)
- `pnpm --filter @mini/shell test src/palettePrefetch.ui.test.ts`
- `pnpm --filter @mini/shell test` (the whole package, about 140 s): expect the figures you wrote down, with `Test Files` higher by 2 (`useEngine.test.ts` and `useEngine.loading.test.ts`) and the passed `Tests` higher by the number of tests in those two files, and the same one failing file and the same 3 errors; no other file or error.
- Type check and lint: `pnpm typecheck`, `pnpm lint`, `pnpm lint:style`. After the last edit, no `pnpm lint` rule's count may be higher than before your first edit, and no new rule may appear: fix the cause. Do not run `pnpm lint --update` or `pnpm lint:style --update` in this task; the baseline files are not part of it. A rule whose count fell goes in the hand-over for the integrator. `pnpm lint:style` must print `lint-style: ok`; new `picker/` files must add no entry to its baseline, and a fall for `Palette.tsx` goes in the hand-over.
- After the last edit, run `pnpm --filter @mini/shell build` a second time and compare it with the build you ran before the first edit. A build is the only check of the chunk-size limit (`chunkSizeWarningLimit: 400` in `ui/shell/vite.config.ts`; no test reads it); this task asks for one before its first edit and one after its last, task 19 does the same, and task 20 asks for none. Passing: the build exits as the first one did, and no chunk is listed under the chunk-size warning that was not listed under it in the first build (match chunks by name without the hash suffix). Put both chunk-size outputs in the hand-over. `Palette.tsx` now imports `picker/useEngine`, so this second build is the first to carry it; say that in the hand-over. Every later phase that adds a picker import to a shipped file must repeat the build check. No test guards the cost of `buildList`: `src/perf.bench.test.ts` covers `state/rank.ts` only, so a slow `buildList` would go unseen until a person types. Name that in the hand-over.

Then check by hand that Palette's list is still task 7's: search `Palette.tsx` for `engine.view.list` and for `engine.view.phase`; both find nothing, and `const groups = built ? built.groups : legacyGroups` is as task 7 wrote it. The `workspace` place reaches `buildList` through task 7's `built` and `builtPlace`, as it did before this task.

- [ ] **Step 6: hand-over**

Report: the four files, with the three new ones (`useEngine.ts`, `useEngine.test.ts`, `useEngine.loading.test.ts`) and the one edited (`Palette.tsx`) marked; the `Test Files` and `Tests` lines of the whole-package run before the first edit and after the last; the `pnpm lint` rules whose counts fell, with both numbers; and the sentences the build bullet asks for. Suggested commit message: `Picker: useEngine holds the text, place and list; the old palette reads query, place and selection from it`. Task 20 reads `sel` as `engine.view.sel` and `setSel` as the wrapper above, and uses the `back`, `focus` (via `bumpFocus`) and `close` intents added here.

#### Names moved or replaced

Run from the repo root:

```
grep -n "const \[q, setQ\]\|const \[scope, setScope\]\|const \[sel, setSel\]" ui/shell/src/frame/Palette.tsx
grep -n "const setQ\|const setScope\|const setSel" ui/shell/src/frame/Palette.tsx
```

Expected: the first prints nothing; the second prints three lines. (`recallRev`'s `useState(0)` is a different state and stays.) `fullList`, `loadFull`, `fetched`, `skillPane`, `follow`, `searchSelection` and `paneSkills` all remain.

#### Out of scope

Forms, menus, banners, notes, keys (tasks 19 and 20); deleting Palette's loaders; clearing the seed or the open request on unmount; `open.ts` edits; contract edits; `touch()`, `OpenEnv` and plug-in `open` hooks; the lint baselines.

#### Done when

All tests in Step 2 pass; the existing palette tests pass unchanged; `pnpm typecheck` and `pnpm lint:style` pass; the whole-package shell run shows the figures from before the first edit plus this task's two test files and their tests, with the same known failures; no `pnpm lint` rule's count is higher than before; the build after your last edit lists no chunk under the chunk-size warning that the build before your first edit did not list; the hand-over is written.

### Task 19: useEngine, part 2: forms and running

**Files: three, under the five-file limit.** Paths are from the repo root. `P` means `ui/shell/src/frame/Palette.tsx`.
1. `ui/shell/src/frame/picker/useEngine.ts` (edit; created by task 18)
2. `ui/shell/src/frame/picker/useEngine.forms.test.ts` (new)
3. `ui/shell/src/frame/Palette.tsx` (edit: the old palette reads its form state from the engine)

`picker/forms.ts` (task 12) and `picker/types.ts` (task 2, which carries the `confirm.form` field from contract 2.5; task 12 only relies on it) are **read only** here. `picker/run.ts` is not used by this task (see "Running stays in the old palette").

**Depends on:** tasks 12 (`forms.ts`; it relies on `confirm.form`, which task 2 adds from contract 2.5) and 18 (`useEngine` part 1). If `picker/forms.ts` or `picker/useEngine.ts` is missing, or `useEngine` does not return `{ view, dispatch, key }`, stop and tell the integrator. Task 18's `key` is a placeholder that handles no key; this task keeps that member in the returned object exactly as it is. Every `picker/` name below comes from the contract and from tasks 12 and 18.

**This task is written against `Palette.tsx` as task 12 leaves it.** Task 12 (Edit 3) already turned `draftValues`, `touchedFields`, `errors`, `confirm` and `ask` into locals derived from one `const [form, setForm] = useState<FormState>(idleForm)` plus a `useRef` copy, and every old setter into a `dispatchForm(event, { focus })` call. So what is left for this task is small: **the `form` state moves from `Palette.tsx` into the engine, and `dispatchForm` keeps everything it does today except where it stores the state.** Nothing the person sees changes.

**Goal:** `FormState` lives in `useEngine`, changed only by `formReduce`. `view.form` is real (not task 18's inert `idleForm`). A form step's focus goes through task 18's `bumpFocus(target)`, so `view.focus` carries it. Every change of the query, from whichever path, applies the `query` rule (contract 13, "Text change"). `Palette.tsx` reads `engine.view.form` and sends events with `engine.dispatch({ type: "form", event })`. Roadmap phase 19.

#### Running stays in the old palette (decision, with the reason)

Running a row through `runRow` is not part of this task (the engine builds no `RunEnv` until phase 24a, contract 9.5). The reasons:
- `FormStep.run` is `{ action, input, asked, rowId, opts } | null` (contract 2.5): it has no `PaletteItem`, and `runRow(item: PaletteItem, opts, env: RunEnv)` (contract 9) needs one. Contract 9 has no function that takes an action and an input. `RunAgain { op: "action" }` has no `undoId`, no `asked` and no `afterRun`, so `runEffect({ do: "again" })` cannot stand in for it either.
- A `RunEnv` has `view`, `close`, `alive`, `request`, `captured`, `origin`, `touch`, `focusMoved` (contract 2.10). Task 14 says the old palette cannot build one and uses a narrower `CoreEnv` for that reason; task 18 builds none.
- So in `"pane"` mode the engine applies a `confirmed` event (state goes to `idle`) and **does not run** `step.run`. `Palette.tsx` keeps `runConfirmed` (P:1196-1208), `performConfirmed` (P:1212-1221), `runUndo` (P:1222-1232), `runWith` (P:1170-1180), `tooLong` (P:590-595) and `runAction`. `refusedLong`, `said` and `rowMenu` stay `useState`s in `Palette.tsx` (P:587, 589, and the menu state), so the too-long refusal stays in `Palette.tsx` too. Engine `view.notes` stays inert; phase 24a (roadmap) gives `notes` and `runConfirmed` their owner, and the old palette's copies go then.
- The engine returns nothing from `dispatch`, so `Palette.tsx` gets the `FormStep` (for `step.run` on `confirmed`, which only `runConfirmed` reads; `dispatchForm` itself reads `step.focus` for the `"field"` refocus) by calling the **pure** `formReduce` on the render-time `form` beside the dispatch (Step 4a).
- Contract 9.3 gives the confirmed run its signature, `runConfirmed(run: NonNullable<FormStep["run"]>, env: RunEnv): RunResult` in `run.ts` (it needs a `RunEnv`, so it cannot be written against the old palette), and contract 9.5 names roadmap phase 24a as its owner. Until then `formMode: "step"` has no way to run a confirmed step, and this task adds no `runConfirmed` to `run.ts`.

#### Contract sections this task implements

2.5 (`FormState`, `FormEvent`, `FormStep`, `FormSeed`, `RunAgain`, `RunOpts`), 2.7 (`Intent` cases `form`, `focus`, `text`), 2.9 (`EngineView.form`, `EngineView.focus`, `EngineProps`), 6 (`formReduce`, `idleForm`, `confirmFocus`, `formRow`, `formTitle`) and 13 ("Text change"). These are contract sections, not sections of `types.ts`.

`EngineProps` already has `formMode: "pane" | "step"` (contract 2.9). Task 18 calls `useEngine({ standalone, formMode: "pane", host: { ... } })` once, early in `Palette`: after the `const actionKey = useMemo(` statement and before task 12's `const [form, setForm]` (the inline `host` object is an `EngineHost`, contract 2.9, and uses task 18's `hostCross` and `hostSkills`). That call sits above task 12's `form` and `dispatchForm`, so `engine` is in scope for Step 4a. This task adds nothing to `EngineProps`; `"pane"` is the only mode wired, `"step"` is roadmap phase 40 (Stepping in).

#### What the old palette does today (`Palette.tsx`)

Every line number in this task (`P:NNN`, `:NNN`, and the "Lines" column) is a line of `Palette.tsx` before task 1, for orientation only: earlier tasks have moved the file. Find each place by its name or its anchor text, never by the number. After task 12 the "Anchor today" column is gone and the "After task 12" column is what you will see.

| What | Lines (before task 1) | Anchor today | After task 12 | This task |
|---|---|---|---|---|
| Form state | 379 (snippet), 391-393, 576, 582 | `const [draftValues, setValues]`, `[touchedFields, ...]`, `[errors, ...]`, `[confirm, setConfirm]`, `[ask, setAsk]` | locals derived from `form` | `form` = `engine.view.form` |
| Snippet blanks | 379, 418, 462, 1060, 1262, 1269, 1275, 1944 | `const [filling, setFilling]` | unchanged `useState` (task 12 "Not in this task") | **unchanged**; not part of this task |
| Form reset when the row changes | 954-958 | `setValues(pastedForm ? ...` | `if (formRef.current.kind === "fields") dispatchForm({ type: "row", rowId: null });` then `dispatchForm({ type: "show", ... })` | stays in `Palette.tsx`, including the `formRef.current` guard (it reads the mirror, Step 4a) |
| Words fill their field | 959-966 | `if (wordsNow) setValues(` and `also` | `show` with `seed.values` and `seed.filled` | stays in `Palette.tsx` |
| Pane fill, kept out of the draft | 967-985 | `const values = useMemo(() => paneFill ? applyPaneFill(...` | unchanged | **unchanged**; `suggest` is not sent in `"pane"` mode |
| Confirm/ask belong to their row | 986 | `setConfirm((c) => (c && c.itemId === cur?.id ...` | `dispatchForm({ type: "row", rowId: cur?.id ?? null }, { focus: false })` | stays, driven by `Palette`'s own `cur?.id` |
| Text change clears steps | 987 | `setConfirm(null); setAsk(null); setSaid(""); setRefusedLong(false); setRowMenu(null)` | `dispatchForm({ type: "query" }, { focus: false })` + the other three | drop only the `query` dispatch (the engine applies it, Step 3); **keep** `setSaid`, `setRefusedLong`, `setRowMenu` |
| Focus on the step's button | 990-994 | `box.hasAttribute("data-destructive") ? ".pal-back" : "button"` | stays | stays (see Step 4d) |
| Asked undo puts a confirm up | 998-1005 | `const askedRow = undoAsk && flat[0]?.id` | `dispatchForm({ type: "confirm", ... })` | stays |
| Esc order | 1014-1022 | `escape.current = () => {` | one `back` branch + snippet `filling` | stays |
| Validate and plan | 1170-1180 | `const runWith = (a: ActionInfo, fs: Field[]` | `dispatchForm({ type: "plan", ... })` | stays (`planRun` stays here) |
| Confirm step's Run | 1196-1208 | `const runConfirmed = () => {` | `const c = confirm; if (!c) return;`, the `tooLong` check, then `dispatchForm({ type: "confirmed" }).run` and the old body with `{ ...r.opts, viaBar: true }` | stays (Step 4c) |
| "Run it on the button" | 1212-1221 | `const performConfirmed = (e: MouseEvent)` | unchanged | unchanged |
| Undo confirms when risky | 1222-1232 | `const runUndo = (row: PaletteItem)` | `dispatchForm({ type: "confirm", ... })` | stays |
| Asks | 1146, 1285, 1290, 1454 | `setAsk({ itemId:` (four places, each with a `go:` closure) | `dispatchForm({ type: "ask", ... then: RunAgain })` | stay |
| Two more clears | 1305, 1474 | `setSeedSel(null); setConfirm(null); setQ(text)`; `setSel(0); setConfirm(null);` | `setConfirm(null)` becomes `if (formRef.current.kind === "confirm") dispatchForm({ type: "back" }, { focus: false });` (the guard leaves an open `ask` alone, as today) | unchanged, guard included (it reads the mirror, Step 4a) |
| View: field edits | 1638-1641 | `setConfirm(null);` then `setTouchedFields`, `setValues`, `setErrors` | `dispatchForm({ type: "edit", ... }, { focus: false })` | stays |
| View: Back buttons | 1655, 1721, 1799 | `class="pal-back"` | `dispatchForm({ type: "back" })` | stay |

Facts the engineer must keep in mind:
- A destructive confirm starts on **Back**; any other step on its first button (the focus effect on `[confirm, ask]`, whose body holds `box.hasAttribute("data-destructive") ? ".pal-back" : "button"`). The engine's `view.focus` carries it as `{ target, rev }`; the old palette does **not** read `view.focus` in `"pane"` mode. It keeps that effect, and its `dispatchForm` keeps task 12's `"field"` handling: when `focus` is true and `step.focus === "field"` it calls `input.current?.focus()` (the Back buttons, the Esc branch and the ask's Run button rely on it).
- `confirm` is cleared by an edit (the `onChange` of `FieldInput`, P:1638 today), `ask` is not.
- A row id that starts with `UNDO_PREFIX` carries an undo id (the `runAction` call in `runConfirmed`, P:1202 today). `forms.ts` already puts `undoId` and `viaBar` into `step.run.opts` (task 12 test 18); `Palette.tsx` still runs it itself.
- `useEffect(..., [pastedAsk])` (P:~947) and the focus effect (`[confirm, ask]`, P:~993) depend on the identity of the derived `confirm` and `ask`. Task 12 already memoises both: `confirm` on the three members of the confirm step (`rowId`, `action`, `input`), `ask` on the ask step. Leave those memos exactly as they are. Do not re-key them on `form`: a `show` that only refreshes `confirm.form` must not re-run the focus effect.

#### Steps

- [ ] **Step 1: Read first.** Read `picker/types.ts` for `FormState`, `FormEvent`, `FormStep`, `FormSeed`, `Intent`, `EngineView`, `EngineProps` (contract 2.5, 2.7, 2.9); `picker/forms.ts` in full; and `picker/useEngine.ts` in full (at most 500 lines per read; re-read before every edit, and after). Read `Palette.tsx` in ranges of at most 150 lines at the anchors in the table. Confirm these names exist: `FormState`, `FormEvent`, `FormStep`, `FormSeed`, `RunAgain`, `formReduce`, `idleForm`, `confirmFocus`, `formRow`, `formTitle`. Confirm that `FormState`'s `confirm` variant has `form: Extract<FormState, { kind: "fields" }> | null` (task 12, Edit 1). If one is missing, stop and tell the integrator. Then write down:
  - from `useEngine.ts`: the stored `said` text behind `view.said`, meaning the one state setter (or ref-and-setter pair) that the `said` intent case of `dispatch` writes and the `text` intent case clears (write down its name and the two cases; task 18 adds no other writer of `view.said`); `bumpFocus(target)` (task 18; it is the only way the engine sets `view.focus`); and task 18's local `changeQuery(next: string)`. Confirm that each place that sets the query calls it and nothing else writes the query: the `text` intent, the `step` intent to a core place without `keepText`, the `back` intent's text rung, and the seed rule's changed non-empty `paletteSeed` (a changed `pickerPlace` and `paletteScoped` turning on set only the place, so they are not query paths and need no `changeQuery` call). Write down the stored query state and where `changeQuery` compares `next` with it.
  - from `Palette.tsx`: the whole body of task 12's `dispatchForm` (Step 4a keeps every line of it except the state storage), and every other line that reads `formRef.current` (`grep -nw formRef frame/Palette.tsx`; task 12 puts three there: the `show` effect (the line `if (formRef.current.kind === "fields") dispatchForm({ type: "row", rowId: null });`), and the two guarded `back` lines `if (formRef.current.kind === "confirm") dispatchForm({ type: "back" }, { focus: false });`: one in the `SEL_FIND_ID` branch before `setQ(text)`, one in `moveBar` between `setSel(0);` and `setSaid(`).
  - from the repo root, before any edit: `grep -c useState ui/shell/src/frame/Palette.tsx`, `grep '^export' ui/shell/src/frame/Palette.tsx`, and the output of `pnpm lint` (it can exit 1 on the untouched tree; Step 5 compares against it).
  - from the repo root, before any edit: run `pnpm --filter @mini/shell test` once (about 140 s) and write down the `Test Files` and `Tests` lines it ends with; Step 5 compares against them. Expect it to exit 1 with the known failures the plan header names under "Starting point": exactly one failing file, `src/importOrder.ui.test.ts`, and 3 unhandled `ReferenceError: document is not defined` errors. Then run `pnpm --filter @mini/shell build` once and keep its chunk-size output: whether it prints the `(!) Some chunks are larger than 400 kB` warning and, if it does, the name and size of each chunk listed under it. Step 5 compares against it.

- [ ] **Step 2: Write the failing tests** in `picker/useEngine.forms.test.ts`. First line `// @vitest-environment happy-dom` (the vitest config is `environment: "node"`, `test.environment` in `ui/shell/vite.config.ts`; `test.include` there is `src/**/*.test.ts`; the first line of `palette.confirms.ui.test.ts` carries the same line). There is no `@testing-library/preact` in this repo (not in `ui/shell/package.json` or the root one), so do not use `renderHook`. Use the host-component pattern of `picker/useEngine.test.ts` (task 18, Step 2): a component that calls `useEngine({ standalone: false, formMode: "pane" })` (with the same `host` that file passes, if it passes one) and keeps the result in a variable, mounted with `render` from `preact` inside `act` from `preact/test-utils`, unmounted with `render(null, root)`. Copy the host and the `vi.mock` of the api client from that file (same string); do not invent another. Call `paletteSeed.value = ""` (import `paletteSeed` from `../../state/store`) in `beforeEach`: `useEngine` reads it for the initial query, so a leftover value would make tests depend on order. Other imports: `import type { ActionInfo } from "@mini/types"`, `import type { PaletteItem } from "../../state/rank"`, `import { UNDO_PREFIX } from "../palette/barUndo"`, and `import { initialValues, schemaToFields } from "../../state/schema"`. Add a type import from `./types` only for a name your test uses. Fixtures, at module level (the engine reads only the members shown; if `types.ts` types a member differently, follow `types.ts`):
  - `const action = { appId: "app", appName: "App", id: "send", title: "Send", sideEffect: "none", input: { type: "object", properties: { to: { type: "string" } }, required: ["to"] } } as unknown as ActionInfo;` and `const danger = { ...action, id: "drop", title: "Drop", sideEffect: "destructive" } as unknown as ActionInfo;`
  - `const rowOf = (a: ActionInfo): PaletteItem => ({ id: "action:" + a.id, kind: "action", title: a.title, data: a });`
  - plans: `{ kind: "errors", errors: { to: "Required" } }` and `{ kind: "confirm", input: { to: "a" } }`.
  - events: `show`: `{ type: "show", row: rowOf(action), action }`; `plan`: `{ type: "plan", plan, rowId: "action:send", action }`; `confirm`: `{ type: "confirm", rowId: "action:send", action, input: {}, destructive: false, why: "" }`; `ask`: `{ type: "ask", ask: { kind: "ask", title: "Send?", rowId: "action:send", sentence: "Send it?", label: "Send", danger: false, question: false, name: "send", then: { op: "action", actionId: "send", input: {}, viaBar: true } } }`.

  Every `FormEvent` below, including the bare ones (`edit`, `back`, `row`, `query`, `confirmed`, `suggest`), is sent as `act(() => engine.dispatch({ type: "form", event }))`. A bare `{ type: "back" }` handed to `dispatch` is the Intent `back` (Esc), which the engine runs through `escStep` (task 20 makes its `form` rung step a form back); it is not the form event. `text` and `step` are real Intents and are sent bare, as `{ type: "text", value }` and `{ type: "step", place }`.

  Each test is one `it`; the expected values are the rule:
  1. `show` of an action row with fields: `view.form.kind === "fields"`, `view.form.rowId` is the row's id, values equal `initialValues(schemaToFields(action.input))`.
  2. Two events in one `act` compose: `show` then `edit` sent in the same `act` leave `view.form` as `fields` with the edited value and the key in `touched` (the engine holds the latest state in a ref).
  3. `edit` on a `confirm` that came from a form returns to `fields` with the edit applied; `edit` on an `ask` leaves it up (`toBe` the same object).
  4. `row` with another id clears a `confirm` and an `ask` (`kind: "idle"`); `row` with the same id keeps them (as the `[cur?.id]` effect in `Palette.tsx` does today). On a `fields` state, `row` with the same id leaves it as the same object (`toBe`); `row` with another id, or with `rowId: null`, gives `kind: "idle"` (contract 6).
  5. Text changes and the steps. Set the text first with a `text` intent (non-empty), then put the step up on that idle state: the `confirm` with the `confirm` event alone (no `show` before it, so its `form` is null) and the `ask` with the `ask` event. Before every text change below, assert `view.form.kind` is `"confirm"`, `"ask"` or `"fields"` as put up (on today's engine `view.form` is always idle, so this is what makes the test fail before the change). A `text` intent with a new value then gives `view.form.kind === "idle"` for each. A `text` intent with the value the engine already holds changes nothing: `view.form.kind` is still the step put up and `view.form` is `toBe` the same object (contract 13, "Text change"; the `[q]` effect in `Palette.tsx` today). The other paths that change the query do the same: with a null-`form` `confirm` up, a changed `paletteSeed` (set `paletteSeed.value = "notes"` inside `act`, as task 18's seed test does; the value differs from the text already set) gives `idle`, and so does `{ type: "step", place: { kind: "scope", scope: "apps" } }` (no `keepText`), sent after the text and the `confirm` are set. A `step` with `keepText: true` and no change of text leaves the `confirm` up. Two cases keep their state: `fields` (from `show`) is `toBe` the same object after a text change; and a `confirm` that carries a form (`show`, then `plan` with `kind: "confirm"`; note its `form` object first) becomes that same `form` object (`toBe`, `kind: "fields"`), because the reducer's `query` rule returns a confirm's draft (contract 6).
  6. Focus: send `{ ...confirm, rowId: "action:drop", action: danger, destructive: true }` and assert `view.focus` `toMatchObject({ target: "back" })`; keep its `rev`. Then send `{ type: "form", event: { type: "back" } }` (the destructive confirm has a null `form`, so it goes to `idle`), then the plain `confirm` for `action:send`, and assert `view.focus` `toMatchObject({ target: "primary" })` and that its `rev` is greater than the kept one. (The `back` goes first so that the second `confirm` meets an idle state; the reducer ignores a `confirm` for a row whose step is already up. The `back` also bumps `rev`, which is why the comparison is with the kept value.)
  7. `plan` with `kind: "errors"` for the open form puts `errors` in the form and `view.focus` is `{ target: "first-field" }`; `plan` with `kind: "confirm"` puts a `confirm` up whose `form` is that `fields` state.
  8. `confirmed` on a `confirm`: first send the `confirm` event and assert `view.form.kind === "confirm"`, then send `confirmed` and assert `view.form.kind === "idle"`. The engine runs nothing in `"pane"` mode, so `view.form` is the only thing to assert. Do it once for a row id `UNDO_PREFIX + "u1"` too.
  9. `back` from a `confirm` opened from a form returns `kind: "fields"` with the same values the person typed (task 12 test 16; the old Back buttons of the two confirm views, the `class="pal-back"` buttons that call `setConfirm(null)` today, keep the draft); `back` from a `confirm` with `form: null` (put up by a `confirm` event, the asked undo) returns `idle`. In both, `view.focus` is `{ target: "field" }`.
  10. `suggest`: first `show` the send row (`view.form.kind === "fields"`; note its `values` and `touched` objects), then send `{ type: "suggest", rowId: "action:send", values: { to: "z" }, filled: ["to"], said: "x" }` (a non-empty `filled`: an empty one clears the overlay, contract 2.5). Then `view.form.overlay` equals `{ to: "z" }`, `view.form.values` and `touched` are the same objects as the ones noted (`toBe`), and `view.said === "x"`.

  Run them: all fail.
  Not tested here, and why: `runRow`, `refusedLong` and the too-long refusal (they stay in `Palette.tsx`, see above; `palette.longPaste.ui.test.ts` and `palette.confirms.ui.test.ts` cover them and must pass unedited); the `rowId` expression `opts.pastedId ?? opts.itemId ?? "action:" + id` (`runWith` builds it, P:1178 today; the reducer takes `rowId` as given); engine `said` cleared by a text change (task 18 test 4).

- [ ] **Step 3: Engine edit.** In `useEngine.ts`, using the names you wrote down in Step 1:
  - State: `const formRef = useRef<FormState>(idleForm)` for the latest state and `const [form, setForm] = useState<FormState>(idleForm)` for rendering, so two events in one tick compose (the pattern of task 12's `dispatchForm`).
  - `applyForm(event: FormEvent)`: `const step = formReduce(formRef.current, event)`; if `step.state !== formRef.current`, store it in the ref and `setForm`; if `step.said !== null`, store it with the same setter the `said` intent case uses (the one you wrote down in Step 1; only `suggest` returns a `said`). Do not call `dispatch` from `applyForm` and add no second `said` state; if `step.focus`, call task 18's `bumpFocus(step.focus)` (do not write `view.focus` any other way); **ignore `step.run`** with the comment `// "pane" mode: Palette.tsx runs it (task 19); run.ts gets an entry for it at the cut-over`. This function does no other work and calls nothing else.
  - One setter for the query. Task 18 already routes every place that sets the query (`text`, `step` to a core place without `keepText`, `back`'s text rung, the seed rule) through its local `changeQuery(next: string)`. Extend that function in place: add no second function and re-route nothing. Add `queryRef = useRef(<the stored query's initial value>)` beside the engine's query state, written in the same call as the state, so two `text` intents in one tick compare against each other. Make `if (next === queryRef.current) return;` its first line, replacing the compare against the stored state. Keep its existing `sel` reset. After storing `next` (ref and state), call `applyForm({ type: "query" })`. Nothing else about those intents changes (selection reset, `said` clear, place).
  - `dispatch`: add the case `form` → `applyForm(intent.event)`. Do **not** dispatch `row` from the engine: in `"pane"` mode `Palette.tsx` sends it from its own `cur?.id` (the old palette's `cur` is `flat[sel]` even at empty text, so the asked undo, which is `askedRow`, `flat[0]` with `sel` 0 (P:998-1005 today), keeps its confirm; the engine's `cur` is undefined at rest and its `target`/`restCur` differ).
  - View: `form` is the state. Remove the `// task 19` comment from `form`. `focus` needs no change: task 18 fills it through `bumpFocus`. Leave `menu`, `banners`, `notes`, `draft` and `info` inert as task 18 made them; if their comments say `// task 19`, that is now wrong (nothing here fills them): leave them and report it in Step 6.
  - Do not add any other behaviour.

- [ ] **Step 4: Switch `Palette.tsx` over**, one change at a time, re-reading before and after each, never more than three edits between verification reads:
  (a) In task 12's `form` state and `dispatchForm`, remove only the storage: the `useState<FormState>` for `form`, `setForm`, and the writes to the `formRef` copy inside `dispatchForm`. Declare in their place `const form = engine.view.form;` and, on the next line, `const formRef = useRef(form); formRef.current = form;`: a read-only mirror of the render-time `form`. Task 12's other three readers of `formRef.current.kind` stay exactly as task 12 wrote them and now read this mirror: the `show` effect's `if (formRef.current.kind === "fields") dispatchForm({ type: "row", rowId: null });` (P:954-958 today), and the two guarded `if (formRef.current.kind === "confirm") dispatchForm({ type: "back" }, { focus: false });` lines, one in the `SEL_FIND_ID` branch before `setQ(text)` and one in `moveBar` between `setSel(0);` and `setSaid(` (P:1305 and P:1474 today). Do not delete or loosen those guards: without the `confirm` guard, `back` would also clear an open `ask`, which today's `setConfirm(null)` leaves alone. Keep every other line of `dispatchForm` exactly as task 12 wrote it: the signature `dispatchForm(event, { focus = true }: { focus?: boolean } = {})`, `setSaid(step.said)` when `step.said` is not null (`said` is still `Palette`'s own state), the refocus `if (focus && step.focus === "field") input.current?.focus()`, and `return step`. The two changes inside it: compute `const step = formReduce(form, event)` on the render-time `form`, and call `engine.dispatch({ type: "form", event })` before returning. The returned `step` is the pure reducer's answer on the render-time `form`; it equals the engine's answer unless an earlier event in the same tick changed the state. The only caller that reads the returned `step` is `runConfirmed` (`step.run`), and `dispatchForm` itself reads `step.focus` for the `"field"` refocus; `runWith` sends `plan` and does not read it (task 12). `runConfirmed` runs from a click or key handler with nothing pending. Leave the derived `open`, `draftValues`, `touchedFields`, `errors`, `confirm` and `ask` and their `useMemo` keys as task 12 wrote them, so the JSX that reads them (the form, ask and confirm views) does not move. Drop the imports that nothing uses any more (`idleForm`, `FormState`); keep `useRef` (the mirror uses it), `formReduce`, `FormEvent` and `FormStep`. `pnpm lint` shows which.
  (b) Do **not** change the `show` events for the words text (the effect that reads `wordsNow`, P:959-966 today): they send `show` with `seed.values` and `seed.filled`, as task 12 does. They must not become `edit` events: `edit` adds the key to `touched` (task 12 test 6), and `paneFilled` skips touched keys (P:982) and `applyPaneFill` takes `touchedFields` (P:979). Only the person's field edit (the `onChange` of `FieldInput`) sends `edit`.
  (c) `runConfirmed`: keep task 12's order. `const c = confirm; if (!c) return;`, then the `tooLong` check (the step stays up when the text is too long, so `confirmed` is dispatched after it), then `const r = dispatchForm({ type: "confirmed" }).run; if (!r) return;`, then the old body with `r.action`, `r.input` and `{ ...r.opts, viaBar: true }` (P:1202 passed `viaBar: true` for a normal row; the undo case already has it), `isPastedRow(r.rowId)` and `showPastedHand` on `r.action` and `r.input`. The `tooLong` check (today's P:1199, the line `if (tooLong({ kind: "action", actionId: c.action.id, ... asked: true })) return;`) calls the `tooLong` closure (today's P:590-595), which returns true and sets the refusal when the payload does not fit; keep that call line unchanged. It is not a comparison with `TOO_LONG`, which is only the message (P:360). Leave `performConfirmed`, `runUndo` and `runWith` as task 12 left them (they read the derived `confirm` or send `plan` and `confirm` events).
  (d) The `[cur?.id]` effect (the one that sends `row`) and the focus effect on `[confirm, ask]` stay. In the `[q]` effect (the one that also calls `setSaid("")`) delete the `dispatchForm({ type: "query" }, { focus: false })` call only (the engine's `changeQuery` applies it now, for `Palette`'s own `setQ` through the `text` intent and for the engine's seed and `step` paths) and keep `setSaid("")`, `setRefusedLong(false)` and `setRowMenu(null)`. Before deleting it, search `Palette.tsx` for `setQ(` and for a `useState` that holds the query: every `setQ` must be task 18's wrapper (`engine.dispatch({ type: "text", ... })`, task 18 Step 4.2) and no query `useState` may remain. If one bypasses the engine, keep the `query` dispatch and say so in Step 6.
  (e) `escape.current = () => {` (P:1014-1022 today), the snippet `filling`, the asked-undo effect (the one built on `askedRow`), the two clears (the `SEL_FIND_ID` branch before `setQ(text)`, and `moveBar` between `setSel(0);` and `setSaid(`; already the guarded `back` after task 12, reading the Step 4a mirror), the `show` effect's guarded `row` line and the four `ask` sites: leave unchanged.
  If any of this cannot be done without a type or function that neither this task nor the contract defines, stop and report it to the integrator instead of inventing one. If a flow test fails around the form reset in the `show` effect (P:954-958 today; the same row's `show` when `fetched !== null` flips or `pastedForm` changes), that is a question about task 12's reducer: stop and report it.

- [ ] **Step 5: Verify the phase.** From the repo root:
  - While working: `node tools/typecheck.mjs --filter @mini/shell`. At the end: `pnpm typecheck`. Both must finish with a `✓ typecheck` line and no error.
  - `pnpm lint:style` must print `lint-style: ok`. Do not run `pnpm lint:style --update` in this task; the baseline file (`tools/lint-style-baseline.json`) is not part of it. A fall for `Palette.tsx` goes in the hand-over.
  - `pnpm lint`: it can exit 1 on the untouched tree (baseline drift). Compare with the output you kept in Step 1: no rule's count is higher than there, and no new rule appears. A rise is an edit mistake: fix the cause. Do not run `pnpm lint --update`; the integrator re-records `tools/lint-baseline.json` as its own commit. If a count fell, list the rule in the hand-over.
  - `pnpm --filter @mini/shell build` (once, after the last edit) and compare it with the build you ran in Step 1. The engine's chunk now also holds `formReduce`, so it can be a little larger. Passing: the build exits as the first one did, and no chunk is listed under the chunk-size warning (`chunkSizeWarningLimit: 400`, `ui/shell/vite.config.ts`; only a build checks it) that was not listed under it in the first build (match chunks by name without the hash suffix). Put both chunk-size outputs in the hand-over.
  - `pnpm --filter @mini/shell test src/frame/picker/useEngine.forms.test.ts`
  - `pnpm --filter @mini/shell test`, with no file under `ui/shell/src/frame/` other than the three above modified. The only failing file may be `src/importOrder.ui.test.ts`, which fails on the tree before this plan starts (with 3 unhandled errors); every other file passes. Compare with the figures you wrote down in Step 1: the `Test Files` total is that total plus 1 (`useEngine.forms.test.ts`) and the `Tests` total is that total plus the 10 tests of Step 2, with the same one failing file and the same 3 unhandled errors. In particular the confirm, flow, long-paste and snippet tests (`palette.confirms.ui.test.ts`, `palette.flows.ui.test.ts`, `palette.longPaste.ui.test.ts`, `palette.snippets.ui.test.ts`) pass unedited, and so do `picker/forms.rules.ui.test.ts`, `picker/forms.refused.ui.test.ts` and `picker/run.golden.test.ts`.
  Names that leave `Palette.tsx` in this task: the `form` `useState`, `setForm`, and the `formRef` writes inside `dispatchForm`. Search each separately, from `ui/shell/src`:
  - Direct references: `grep -rnw 'setForm' frame/Palette.tsx` prints nothing; `grep -nw formRef frame/Palette.tsx` prints only the mirror line (Step 4a) and the three guarded lines (the `show` effect, the `SEL_FIND_ID` branch and `moveBar`), each reading `formRef.current.kind` and none writing it; `grep -nw 'setConfirm\|setAsk\|setValues\|setTouchedFields\|setErrors' frame/Palette.tsx` prints nothing (task 12 removed them). The same search over `.` with `--include=*.ts --include=*.tsx` hits only files with their own unrelated state of that name (for example `pages/settings/engine.tsx`, `PrivacyRecall.tsx`, `PrivacyTape.tsx`, `Privacy.tsx`, `frame/EnvironmentMenu.tsx`, `frame/palette/SnippetFill.tsx`, and others under `pages/`). Do not touch them. `draftValues`, `touchedFields` and `setTouchedFields` have no hit outside `Palette.tsx`; `setFilling` stays in `Palette.tsx` (the snippet `filling`).
  - Type references: `grep -n 'FormState\|FormStep\|FormEvent' frame/Palette.tsx` (each import still used).
  - String literals: `grep -rn '"pal-confirm\|pal-ask\|pal-back' . --include=*.ts --include=*.tsx` (tests select by class and `aria-label`; no change expected).
  - Dynamic imports and re-exports: `Palette` is imported dynamically in `App.tsx` (`loadPalette`), `main.tsx` (`void import("./frame/Palette")`) and `frame/FrameOverlays.tsx` (`lazyComponent(() => import("./Palette")`), and in many ui tests (`pages/settings/PalettePins.tsx` imports `frame/picker/items` instead, so it is not a hit). This task changes no export; `grep '^export' frame/Palette.tsx` prints the same lines as the one you recorded in Step 1.
  - Tests and mocks: `grep -rln 'Palette' . --include=*.test.ts | xargs grep -ln 'confirm\|ask'` and run those that name the old palette; none is edited.
  - Phase-specific: `grep -c useState frame/Palette.tsx` is one lower than the number you recorded in Step 1 (the `form` state goes; the engine's `useState` is in `useEngine.ts`). Record both numbers.

- [ ] **Step 6: Hand over to the integrator.** List the three files and suggest: `picker: the engine holds the form state; the old palette reads it from there`. Report: (a) anything stopped in step 4; (b) that `formMode: "step"` is not wired and the engine does not run `step.run` (phase 24a owns `runConfirmed`, contract 9.3 and 9.5); (c) that contract 2.5's `confirm` carries `form: Extract<FormState, { kind: "fields" }> | null` (task 12 and this task's test 9 rely on it; if `types.ts` does not have it, stop: task 2 is wrong); (d) any `// task 19` comments on `menu`, `banners`, `notes`, `draft` and `info` in `useEngine.ts` that nothing fills; (e) the build result, any `pnpm lint` rule whose count fell, and any `Palette.tsx` fall in `pnpm lint:style`; (f) a kept `query` dispatch in the `[q]` effect, if Step 4d said to. Agents run no git commands.

### Task 20: useEngine, part 3: keys

**Phase size: 3 files (1 new, 2 edited). Within the limit of five.** `exerciser.ts` and `open.ts` are not edited.
**Depends on tasks 16, 17, 18, 19** (and through them 2, 7, 13, 15). Read contract sections 2.7, 2.9, 2.10, 7.1, 9 (`askFromField`), 10.3, 12.2, 13 first, then the `onKey` function and the `escape.current` assignment in `Palette.tsx` (the code wins).
**Source change: yes, and no visible change for the old palette.** Cmd+K still opens the old palette, and the window keeps owning Cmd+K. Every contract 12.2 change in key handling stays off for the old palette until the cut-over (roadmap caveat C2); the engine's Esc ladder is menu, form, place, text, close, and its text rung is on for every view that does not pass `legacyEscClearsText` (O8).

#### What you build and why
Today the palette's keyboard lives in `Palette.tsx` in two places. After this task the core part lives in `useEngine.ts`. The lab-gated part stays in `Palette.tsx` until each lab becomes a plug-in (Plan 3). Line numbers in this task are those of `Palette.tsx` before the plan starts, for orientation only (every earlier task from 1 to 19 that edits `Palette.tsx` moves them); find every place by the quoted code.

1. `onKey` (anchor: `const onKey = (e: KeyboardEvent) => {`, line 1536 today). Its first 10 branches are lab-gated: copy-call, pin, row menu, reel, bar digits, bar undo, bar Backspace-seed, bar Tab, recall forget, recall not-it. Its last chain (anchor: `if (e.key === "ArrowDown") { e.preventDefault(); setSel(`, line 1572 today, to the `else if (e.key === "Tab" && !e.shiftKey && canNarrow(cur))` Tab line, 1594 today) is core: ArrowDown, ArrowUp, Cmd/Ctrl+Return, Return, Tab to the first form field. The Shift+Return recall branch (anchor: `else if (e.key === "Enter" && e.shiftKey && cur && isRecallThingRow(cur)) {`; line 1585 today) sits inside that chain and is a lab branch. The old palette hands ArrowDown, ArrowUp, Return and Tab to the engine; its Cmd/Ctrl+Return branch stays (see "How Return and Cmd+Return run").
2. `escape.current = () => {` (line 1014 today). It is called by `useFocusScope(root, { onEscape: () => escape.current() ...})` (line 434 today). Rungs at the start of the plan: filling, confirm, ask, then clear text only when `barOn && q`, then `close()` (the `const close = () => {` body, lines 411-427 today: the real closing). Task 12 has already merged the confirm and ask rungs into one branch after `filling`: `if (form.kind === "confirm" || form.kind === "ask") { dispatchForm({ type: "back" }); return; }`. The old palette keeps the `filling` rung itself: the snippet blanks are still a local `useState` (`const [filling, setFilling]`, line 379 today), and the engine's form is never `fill` while the old palette runs (tasks 12 and 19). The rest (confirm, ask, text, close) goes through the engine's `back`. The engine's own `fill` rung is proven only by the engine test, because the old view never enters it.

**Move the core chain (1) except Cmd/Ctrl+Return, and the Esc ladder (2) except `filling`. Leave the lab branches in `Palette.tsx` exactly as they are.** The old palette loads no plug-ins, so the engine's plug-in `key` loop (contract 10.3) is built and tested here with the exerciser, but is empty at run time in the old palette.

**How the old palette still closes.** `Engine.dispatch` returns nothing and the contract's close ends with "the component unmounts", which the old palette never does (it closes by `close()`, the `const close = () => {` body in `Palette.tsx` (lines 411-427 today): reset state and `closeFloatingPalette()` when standalone, else `endPanePreview()` and `paletteOpen.value = false`). So this task adds a temporary `EngineProps.legacyClose`. The engine's `close` calls it last, and `Palette.tsx` passes an arrow that records the call and then runs `close()`. The old `close()` body must never dispatch `{ type: "close" }` (it would loop). Esc (and later any `{ closed: true }` result) reaches the old view through this one callback.

**How Return and Cmd+Return run.** In the engine, Cmd+Return calls the contract's `askFromField(query, env)` (contract 9, `run.ts`, task 15) and hands the `RunResult` to `applyRunResult`, a small private function this task adds (task 19 has none: it runs no rows). The old palette keeps its own Cmd/Ctrl+Return branch: its too-long refusal calls `tooLong`, which sets `said` and `refusedLong`, two local `useState`s that task 19 leaves in `Palette.tsx` and that the footer line (anchor: `{refusedLong && (`; line 2032 today) and the status line (anchor: `<span class="sr-only" role="status" aria-live="polite" aria-atomic="true">{said`; line 2059 today) read. `EngineView` has no field for them, so a refusal made inside the engine would show nothing in the old view. The engine's rule is proven by the engine test, and the view moves onto it at phase 24a. Plain Return does **not** go through `runRow`: the old palette loads no plug-ins, so `runRow` would not run lab rows (undo, recall, pins), and the old `run` (anchor: `const run = (item: PaletteItem | undefined,`; lines 1279-1464 today) stays in `Palette.tsx` (task 19 does not move it). The view therefore hands the engine a `run` callback in `KeyRows`.

#### Files
| File | State | Role |
|---|---|---|
| `ui/shell/src/frame/picker/useEngine.ts` | edit | key handling; `ask-agent` and `key` are new cases; `back` and `close` extended in place; the engine gets its own selection ref, assigned on every render and also written by `moveTo` and the selection resets |
| `ui/shell/src/frame/picker/useEngine.keys.test.ts` | new | engine-level key tests, through a host and the exerciser |
| `ui/shell/src/frame/Palette.tsx` | edit | call `engine.key` for the core chain; Esc through the engine, except `filling` |

#### Steps

- [ ] **Step 1: Read, with these searches.** Re-read each file before you edit it, and again after. Before the first edit, run `pnpm lint` once and keep its per-rule counts (Step 6 compares with them; it already exits 1 on the untouched tree).
  - `Palette.tsx` in ranges of at most 150 lines, found by anchor, not by line number: about 60 lines from `const close = () => {`, about 30 lines from `escape.current = () => {`, from `const onKey = (e: KeyboardEvent) => {` to the end of that function (the next declaration is `const footVerb =`), and every line the searches below find. If a read comes back as a picture, use ranges of about 60 lines.
  - Search `Palette.tsx` for `useEngine(` and read what tasks 18 and 19 pass in and take out. Write down: (a) after task 18, `sel` is `engine.view.sel` and `setSel` is the wrapper built from `engine.view.sel` that dispatches `moveTo` (task 18 Step 4.4 and 4.0: the engine call is early in `Palette`, after the `actionKey` memo). Read how `useEngine.ts` stores the selection and every write that changes it (`moveTo`, the resets to 0 on a text or place change, the lazy `moveId`). The `selNow` ref of task 18 lives in `Palette.tsx`, out of the engine's reach, so the engine keeps no selection ref yet (task 18 stores a number given to `moveTo` as given, floored at 0, and clamps at read time). (b) Tasks 18 and 19 build no `RunEnv` and have no function that applies a `RunResult` (task 19, "Running stays in the old palette"); confirm that by reading `useEngine.ts`. So this task adds two small private functions there: `askEnv(): AskEnv` returns `{ agent: plugCtx.agent, standalone: props.standalone, close }` (`plugCtx` is the `PlugCtx` task 18 builds, whose `agent` is `locked ? null : agentApp.value`, as the line `const agent = locked ? null : agentApp.value;` in `Palette.tsx` (line 671 today); `close` is the engine's own `close`, built in task 18 and extended in Step 3), and `applyRunResult(result: RunResult)`: `{ closed: true }` does nothing more (the close already ran inside `askFromField` through `env.close`; `then` is ignored, because `askFromField` never returns one), `{ stay }` dispatches each intent in order. Say so in the hand-over. `RunEnv` and `runRow` stay out of Plan 1 (roadmap phase 24a). (c) The names task 18 gave the helper that writes `view.focus` (`bumpFocus(target)`; `Intent focus` uses it), `plugCtx`, `snaps` and the displayed list (`restFlat` at rest, else `list.flat`), and task 19's `formRef` and `applyForm(event)`.
  - Search `Palette.tsx` for `view.focus` (expect no hit: task 19 leaves the old palette not reading it) and for `confirmBox` (the confirm focus effect the `useEffect` that ends `}, [confirm, ask]);`, lines 990-994 today). Both stay as they are.
  - Search `picker/exerciser.ts` for `exerciser`, `loadExerciser`, `exerciserLog` (task 16 declares them) and `picker/open.ts` for `typedMode`, `runPickerCloseHooks`, `onPickerClose`, `clearOpenRequest` (task 17 declares them). Use the names you find. If `open.ts` does not export `typedMode`, `runPickerCloseHooks` or `clearOpenRequest`, stop and report it to the integrator. Do not add the export here.
  - Search `picker/run.test.ts` (task 15) for how it imports `TOO_LONG` and what it asserts for an over-long text. Search `palette.longPaste.ui.test.ts` (lines 16, 18, 41-42) for how a test makes the agent exist: `apps.value = [agentApp]` (`apps` comes from `../state/store`; `agentApp` in the store is a `computed` over `launchable`, so a test cannot assign it) and `paletteSession.value = { shown: true, locked: false, seq: 1 }` (`paletteSession` is exported from `../state/desktopBridge`, not from the store).
  - Searches for the names this task uses (`KeyData`, `KeyOutcome`, `KeyRows`, `EngineHost`, `legacyEscClearsText`, `legacyClose`): confirm each is declared in `picker/types.ts` (task 2 copied them from contract 2.9) and that `useEngine.ts` does not use `KeyOutcome`, `KeyRows`, `legacyEscClearsText` or `legacyClose` yet.

- [ ] **Step 2: Check the types in `picker/types.ts` (read only).** Task 2 copied them from contract 2.9; this task edits no types. Compare the declarations only: names, optionality, `readonly` and types. Ignore comments, line breaks and member order. If a declaration differs, stop and tell the integrator (a type change belongs in the contract and in task 2's `types.ts`, not here). The block is the reference for the declarations:
  ```ts
  export interface KeyOutcome { prevent: boolean; stop: boolean }
  export interface KeyRows {
    readonly flat: readonly PaletteItem[];
    readonly hasFields: boolean;
    readonly run: (row: PaletteItem) => void;
  }
  export interface Engine { view: EngineView; dispatch(intent: Intent): void; key(ev: KeyData, rows?: KeyRows): KeyOutcome }
  export interface EngineProps { standalone: boolean; formMode: "pane" | "step"; host?: EngineHost; legacyEscClearsText?: boolean; legacyClose?: () => void }
  ```
  `KeyRows` is temporary (contract 9.5 lists it; no roadmap phase deletes it yet): `flat` is the rows the old palette shows, in order (the engine's own list is empty at rest, caveat C1), and `run` is the old `run(row, { fromList: true })`. Why `key`: the contract's `dispatch` returns nothing, but the view must call `preventDefault` and `stopPropagation` on the real event (contract 10.3: every claim gets `preventDefault`, `stop` adds `stopPropagation`). `key` is that return path. `Intent { type: "key" }` calls the same function with no rows and drops the outcome (Step 3 says what the core keys do without rows). `legacyEscClearsText` is the old palette's own text rung (`barOn`); when it is unset, as for every other view, the text rung is on: `back` clears typed text after the place rung and before it closes (O8). `hasFields` is the only source of "the selected row has fields" in this task: the old palette computes `fields` itself (anchor: `const fields = useMemo(() => (cur?.kind === "action"`, line 936 today) and does not feed it to the engine, so the engine does not read `view.form.kind`.

- [ ] **Step 3: Implement keys in `picker/useEngine.ts`.** Add `key(ev, rows?)` to the returned engine. Task 18 left `const NO_KEY: Engine["key"]` in `useEngine.ts` as a placeholder; delete it and return the real `key` instead. Add two `dispatch` cases: `key` runs `key(intent.ev)` and drops the outcome, and `ask-agent` runs `applyRunResult(askFromField(view.query, askEnv()))` (the Cmd/Ctrl+Return rule inside `key` runs the same call). Write each rule below as a small private function in `useEngine.ts`; export nothing but `useEngine` (task 18), because the test reaches every rule through `engine.key` and `dispatch`. Import `typedMode`, `runPickerCloseHooks` and `clearOpenRequest` from `./open`, `askFromField` and the type `AskEnv` from `./run` (never from `../Palette`: that would be a cycle), and the type `RunResult` from `./types` (extend the imports of those modules that task 18 already has). Order of checks (contract 10.3 and 13):
  1. **Composing and Alt+Return.** While `typedMode.value` is true: (i) if `ev.isComposing`, return `{ prevent: false, stop: false }` (contract 2.7); (ii) if `ev.key === "Enter" && ev.altKey && !ev.metaKey && !ev.ctrlKey`, return `{ prevent: false, stop: false }` (contract 13: the sheet's view owns Alt+Return and the engine ignores it). Both sit before the plug-in claims. Both are off while `typedMode` is false (C2): the old palette does not skip composing keys (`onKey` has no `isComposing` test) and runs Alt+Return like Return. Ctrl+Alt+Return and Cmd+Alt+Return are not caught by (ii): they ask the agent.
  2. **Plug-in claims**: for each loaded plug-in in `ENTRIES` order, `plugin.key?.(ev, keyCtx, snap)`; the first non-null claim wins. Dispatch its intent, return `{ prevent: true, stop: claim.stop }`. `keyCtx` is `{ ...plugCtx, cur, flat, form: formRef.current, menuOpen: false }` (`KeyCtx`, contract 2.10; `plugCtx` as task 18 built it; `cur` and `flat` as defined in item 3; the engine builds no Actions menu in Plan 1) and `snap` is `snaps[plugin.id]`.
  3. **Core keys**, from the chain in `Palette.tsx` that starts at `if (e.key === "ArrowDown") { e.preventDefault(); setSel(` and ends at the `canNarrow(cur)` Tab line (read it again; this is the behaviour to keep). First define the list and the row: `flat = rows?.flat ?? ownFlat`, where `ownFlat` is the engine's own displayed list (task 18's rule: `restFlat` at rest, else `list.flat`); `sel` is read from the selection ref (below); `cur = flat[max(0, min(sel, flat.length - 1))]`, as in `Palette.tsx` (anchor: `const cur = flat[Math.max(0, Math.min(sel,`).
     - `ArrowDown`: `prevent`; move to `max(0, min(flat.length - 1, sel + 1))` by `dispatch({ type: "moveTo", to })` with that number.
     - `ArrowUp`: `prevent`; move to `max(0, sel - 1)`.
     - `Enter` with Meta or Ctrl (checked before plain Return): `prevent`; then the same as `Intent "ask-agent"`: `applyRunResult(askFromField(view.query, askEnv()))` (Step 1 (b)). `askFromField` does the old checks itself: nothing without trimmed text and an agent (`env.agent`, null when locked), a refusal with `TOO_LONG` as a `said` stay result when the text is too long (nothing closes), else close, then send (`dispatchPalettePayload` when `standalone`, else `askAgent`). The engine does not copy that body.
     - `Enter` (no Meta, no Ctrl; Shift, and Alt while `typedMode` is false, do not matter, as today): `prevent`; `rows?.run(cur)`. With no `cur` (an empty list) or no `rows` nothing runs and `prevent` stays (Review Focus 5). There is no `Intent run` here.
     - `Tab`, no Shift, `props.formMode === "pane"` and `rows?.hasFields === true` (no other modifier test, as in the `else if (e.key === "Tab" && !e.shiftKey && fields.length)` line (1593 today)): `prevent`; `bumpFocus("first-field")`, so `rev` goes up by one. Tab does nothing in `"step"` mode (contract 10.3 row 10b).
     - Anything else: `{ prevent: false, stop: false }`. With `prevent` the outcome is `{ prevent: true, stop: false }`.
  4. Shift+Return on a recall row and Tab-narrow stay in `Palette.tsx` (recall lab). Do not add them.

  **Selection.** `sel` is already in the engine since task 18 (it replaced `const [sel, setSel] = useState(0);`), and `moveTo` already stores a number as given and clamps at read time. This task adds one thing: `useEngine.ts` gets its own `selRef` (task 18's `selNow` is in `Palette.tsx` and is not reachable from the engine), and `key` reads the selection from it. `selRef.current` is assigned from the stored selection on every render, and is also written at every place in `useEngine.ts` that writes the stored selection: `moveTo`, `changeQuery` (the reset to 0 when the query changes; task 19 extends it), the `step` intent's reset to 0 on a place change, the seed rule, and the `moveId` resolution when the typed list rebuilds. Search `useEngine.ts` for every call of the selection setter (whatever task 18 named it) and give each the same `selRef.current = ...` line; a missed one leaves the ref stale, and a later ArrowDown would start from the old index. So two ArrowDowns that arrive before a re-render add up as the old `setSel((s) => ...)` does, and the lazy `moveId` write, which lands when the typed list rebuilds, is read correctly by the next key after the render. The logic of `"next"`, `"prev"` and `moveId` stays as task 18 left it; only the `selRef` write is added.

  **Esc.** Extend the `back` intent from task 18 in place: compute `escStep({ menu: view.menu, form: formRef.current, place: TOP, query, escClearsText })` (this replaces the `menu: null` and `form: idleForm` arguments of task 18's call), where `place` is the top place on purpose (caveat C2: the `place` rung stays off for the old palette; roadmap phase 43 feeds the live place to every view that does not pass `legacyClose`) and `escClearsText = props.legacyEscClearsText ?? true` (the text rung is final here and depends on no plug-in: the old palette passes `barOn`, every other view has the text rung on, O8). The ladder is `menu`, `form`, `place`, `text`, `close`, in that order (O8): a place steps back before typed text clears. Then, per rung, in that order (7.1): `menu`: nothing, with a one-line comment (the engine builds no Actions menu in Plan 1, `view.menu` is `null`, so the rung is never reached); `form`: `applyForm({ type: "back" })` (`fill` returns to the idle list, `confirm` returns to its draft or to idle, `ask` clears; the step's `"field"` focus already goes through `bumpFocus`, so do not bump again); `place`: not reached in Plan 1, because the place passed is always TOP; leave no branch except a one-line comment, between the `form` and `text` rungs, that roadmap phase 43 adds it (a step to `parentOf(place)`); `text`: replace task 18's lone `changeQuery("")` call in this rung by what the `text` intent does for `value: ""` (`changeQuery("")` and emptying `said`; use that local code, do not call `dispatch` from inside `back`), then `bumpFocus("field")`; `close`: the engine's `close`. The old rungs to match are in `escape.current = () => {` (after task 12: `filling`, the one `confirm`/`ask` branch, `barOn && q`, then `close()`). `filling` is not an engine rung in Plan 1.

  **Close.** `close` already exists from task 18 (`try { runPickerCloseHooks(); } finally { clearOpenRequest(); }`); extend it: wrap that in an outer `try { ... } finally { props.legacyClose?.(); }`, so the order is `runPickerCloseHooks()`, `clearOpenRequest()`, then `legacyClose`, and `legacyClose` runs even if `clearOpenRequest()` throws. `runPickerCloseHooks()` never throws itself: a hook that throws is logged with `console.error` and the hooks after it still run (contract 12). Do not add the plug-in `beforeClose` loop: it needs a `RunEnv`, which Plan 1 builds nowhere; phase 24a adds it (contract 9.5). `RunEnv.close` is this function, so every `{ closed: true }` result ends in `legacyClose` too.

  **Focus.** `Intent focus` and the two new callers (Tab and the `text` rung) use task 18's `bumpFocus`; do not add a second way to write `view.focus`.

  **Built here, acting only while `typedMode.value` is true:** the composing-key skip and the Alt+Return skip (item 1). **Not built in this task:** the `place` rung of `escStep` (the engine always passes place TOP), the core digit, and Cmd+K. Contract 10.3 row 10 lists Cmd/Ctrl+K among the core keys, but contract 12.2 item 2 keeps it in the window until the cut-over: `Frame.tsx` line 139 (`if (k === "Mod+K") paletteOpen.value = !paletteOpen.value;`) runs from the window listener (lines 308-309: `stop(); runShellKey(shellKey)`, registered at line 317), and 12.2 item 2 moves that line to `pressOpenKey`, not into the engine. So the engine gets no Cmd+K rule here.

- [ ] **Step 4: Edit `Palette.tsx`.** Anchors, not line numbers; every earlier task from 1 to 19 that edits `Palette.tsx` has moved its lines.
  - Add `import type { KeyData } from "./picker/types";` (extend the existing import from that module if there is one).
  - Add `const closedByEngine = useRef(false);` before the `useEngine(` call, and pass `legacyEscClearsText: barOn` and `legacyClose: () => { closedByEngine.current = true; close(); }` to `useEngine`. `barOn` is declared at `const barOn = !standalone && labBar.value` (line 542 today). If `useEngine(` is called before that line, move the `barOn` declaration above the call; it reads only `standalone` and `labBar`. `close` is declared later (line 411 today); the arrow reads it only when called, so that is fine.
  - Add one small local function next to `onKey`, `keyDataOf(e: KeyboardEvent): KeyData`, that sets every field of contract 2.7: `key: e.key`, `code: e.code`, `mod: modPressed(e)`, `metaKey`, `ctrlKey`, `shiftKey`, `altKey`, `repeat`, `isComposing: e.isComposing`, `plat: osOf(plat) === "mac" ? "mac" : "other"` (the local `plat` is `platformKind()`, declared at `const plat = platformKind();`; `KeyData.plat` is the narrower `Plat`, contract 2.7, and `osOf` counts iOS as mac as the rest of the shell does; extend the existing `import { formatChord } from "../state/shortcutsModel";` with `osOf`), and `field: field ? { value: field.value, selectionStart: field.selectionStart ?? 0, selectionEnd: field.selectionEnd ?? 0 } : null`, where `field` is read inside `keyDataOf` itself as `const field = e.currentTarget as HTMLInputElement | null;` (the same expression `onKey` uses near its start; leave `onKey`'s own `field` line alone, the lab branches read it).
  - In `onKey`: keep the 10 lab branches from `if (callOn && isCopyCallKey(` down to the `isRecallNotItKey` branch exactly as they are, including each `preventDefault` and `stopPropagation`. Replace the chain that starts at `if (e.key === "ArrowDown")` with, in this order:
    1. The Cmd/Ctrl+Return branch (`e.key === "Enter" && (e.metaKey || e.ctrlKey)`), with its old body unchanged (`tooLong`, `close()`, `dispatchPalettePayload` or `askAgent`), as its own `if` statement, with a `return;` at the end of the branch so plain Return does not also run.
    2. The Shift+Return recall branch, as its own `if` statement, with its old body and a `return;` at the end.
    3. `const out = engine.key(keyDataOf(e), { flat, hasFields: fields.length > 0, run: (row) => run(row, { fromList: true }) });` then `if (out.prevent) e.preventDefault(); if (out.stop) e.stopPropagation(); if (out.prevent && e.key === "Tab") firstField.current?.focus();` (the Tab focus stays synchronous inside the keydown, as in the `else if (e.key === "Tab" && !e.shiftKey && fields.length)` line (1593 today)).
    4. The `canNarrow(cur)` Tab branch, after the engine call, guarded by `!out.prevent && e.key === "Tab" && !e.shiftKey` (the engine took Tab first when the row has fields, as today).
  - Replace the body of `escape.current` with: the `filling` rung exactly as it is (`if (filling) { setFilling(null); input.current?.focus(); return; }`), then `closedByEngine.current = false; engine.dispatch({ type: "back" }); if (!closedByEngine.current) input.current?.focus();`. Everything after the `filling` rung goes (after task 12: the `form.kind === "confirm" || form.kind === "ask"` branch, the `barOn && q` clear and the final `close();`); the engine's `back` does each of them now. The old confirm, ask and text rungs each refocused the field and the close rung did not; the ref keeps that. `dispatch` runs `close` synchronously, so `legacyClose` has run by the time `dispatch` returns. The engine's own `view.focus` request is not applied by the old palette (task 19: the old palette does not read `view.focus` in `"pane"` mode), because the form's `show` event requests `"first-field"` on every move onto an action row and a `back` with `{ focus: false }` must not focus the field.
  - No `setSel` or `sel` edits: task 18 already replaced them (it turned `setSel` into a wrapper that dispatches `moveTo`). The two `setSel` calls in the `ArrowDown` and `ArrowUp` branches go with the chain above. `ranked.sel` is a different name and stays. Leave every other `firstField.current?.focus()` call alone.

- [ ] **Step 5: Write `picker/useEngine.keys.test.ts`.** Plain `*.test.ts` with `// @vitest-environment happy-dom` on line 1 (always: `useEngine` is a hook). Copy the mount helper pattern from `picker/useEngine.test.ts` (task 18; `render` from `preact` inside `act`; task 19 copies it the same way) and the same `vi.mock` of the api module. Copy only the mount helper, not task 18's whole signal reset: that list assigns `agentApp.value = null`, and `agentApp` is a `computed` in `state/store.ts`, so assigning it throws; reset `apps.value = []` instead. Give the helper a props argument `Partial<EngineProps>` merged over the defaults `{ standalone: false, formMode: "pane" }`, so tests 2, 3, 4, 5, 9 and 10 can pass `standalone`, `formMode`, `legacyClose` and `legacyEscClearsText`. Imports: `apps`, `paletteSeed`, `paletteScoped` from `../../state/store`; `closeFloatingPalette`, `dispatchPalettePayload`, `paletteSession` from `../../state/desktopBridge` (the module mocked below); the types `KeyData`, `PaletteItem` and `EngineProps` from `./types`. Define once at the top of the file `const action = { id: "t.act", title: "Act" } as never;` and `const item = { id: "r", kind: "command", title: "R" } as PaletteItem;`. Call `resetExerciserLog()` (from `./exerciser`) in `beforeEach`. Also mock `../../state/desktopBridge` as `palette.longPaste.ui.test.ts:16` does (the real module plus `dispatchPalettePayload: vi.fn()` and `closeFloatingPalette: vi.fn()`). Task 16's `drive()` does not call `useEngine`, so do not use it, and do not use `parseKeys`: the tests need Enter, Escape, Tab and `field` data in `KeyData`, so use `press()`. Build keys with a local `press(key: string, over: Partial<KeyData> = {}): KeyData` that returns `{ key, code: key, mod: false, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, repeat: false, isComposing: false, plat: "mac", field: null, ...over }`, with the literal names `"Enter"`, `"Tab"`, `"Escape"`, `"ArrowDown"`, `"ArrowUp"`, `"x"`; call `engine.key(...)` inside `act`. Wrap every `dispatch` and every `key` call in its own `act(() => ...)` and read `view` and the engine object from the host after it. Never put a `text` or `step` dispatch and the `back`, `key` or `ask-agent` call that depends on it in the same `act`: they read the query and place of the last render. (Two ArrowDowns inside one `act`, test 1, stay as written: they use `selRef`.) Load plug-ins with `const unload = await loadExerciser(exerciser({ key }))` (it returns a promise of the unload function) and call `unload()` in `afterEach`. `loadExerciser` accepts several plug-ins, `loadExerciser(...plugins)`: it loads one entry per plug-in, in argument order, which is the order claims are tried in, and it throws `loadExerciser: duplicate id "<id>"` when two plug-ins share an id. The default id of `exerciser()` is `"sayit"`, so a second plug-in in the same call needs its own `id` (see test 7). Call `loadExerciser` once per test: a second call replaces `ENTRIES`. In a test that loads a plug-in, `await loadExerciser(...)` before mounting the host and pressing, so the first render already sees the plug-in and its snapshot (test 7 depends on it). Set `typedMode.value` directly and reset it in `afterEach`. Pass `rows` as `{ flat, hasFields, run: vi.fn() }` with three rows `{ id, kind: "command", title: id } as PaletteItem`. For the agent, copy the `const agentApp = { ... } as never;` literal from `palette.longPaste.ui.test.ts` (it is not exported) to the top of the new file, then set `apps.value = [agentApp]` and `paletteSession.value = { shown: true, locked: false, seq: 1 }`, and reset both in `afterEach`, together with `paletteSeed.value = ""` and `paletteScoped.value = false`. For form steps, use `dispatch({ type: "form", event })` with the `action` and `item` constants above. `view.focus` is `null` until the first bump, so read the request's `rev` through a small local helper `rev = () => view.focus?.rev ?? 0` before and after each press, and assert after is greater than before (or exactly one higher where a test says so). One `it` each, named as below:
  1. ArrowDown clamps at the last row of `rows.flat` (3 rows: after 5 presses `view.sel === 2`); ArrowUp clamps at 0; both return `{ prevent: true, stop: false }`. Two ArrowDowns inside one `act` end at 2, not 1.
  2. Return calls `rows.run` once with the selected row and returns `{ prevent: true, stop: false }`; so does Shift+Return. Alt+Return: with `typedMode` false it runs; with `typedMode` true it returns `{ prevent: false, stop: false }` and does not run. Ctrl+Alt+Return with `typedMode` true is not ignored: mounted with `standalone: true`, with text and an agent it calls `legacyClose` once (as test 3).
  2b. **Return with no row (Review Focus 5).** `rows.flat` is `[]` (nothing matched): `key(press("Enter"), rows)` returns `{ prevent: true, stop: false }`, `rows.run` is not called, nothing throws, and `view.query` is unchanged. Do the same with `rows.flat` non-empty but `view.sel` past the end (stored as 99 by `moveTo`): the key's read-time clamp makes `rows.run` get the last row, not `undefined`.
  3. Cmd+Return (`press("Enter", { metaKey: true })`), mounted with `standalone: true` and `legacyClose` a `vi.fn()`: empty text returns `{ prevent: true, stop: false }` and does nothing; text and no agent (`apps.value = []`) does nothing; text and an agent calls `legacyClose` once and then `dispatchPalettePayload` with `{ kind: "agent", text }` (compare `invocationCallOrder`: close first); text of `"x".repeat(9 * 1024)` (the real `paletteFits`, as `palette.longPaste.ui.test.ts` does) does not call `legacyClose` or `dispatchPalettePayload`, leaves `view.query` unchanged and sets `view.said` to `TOO_LONG` (imported as task 15's test imports it). `dispatch({ type: "ask-agent" })` does the same as the key for the text-and-agent case.
  4. Tab with `hasFields: true` returns `{ prevent: true, stop: false }` and sets `view.focus` to `first-field`, raising `rev` by one each press; Tab with `hasFields: false` returns `{ prevent: false, stop: false }`; Shift+Tab is not handled; with `formMode: "step"` and `hasFields: true` Tab returns `{ prevent: false, stop: false }` and `view.focus` does not change.
  5. Esc ladder, one case per rung, each starting from the stated calls. Every case reads `view.focus` before and after. (a) `fill` rung: `dispatch({ type: "form", event: { type: "fill", snippetId: "s", title: "S", fields: ["a"] } })`, then `dispatch({ type: "back" })`: `view.form.kind === "idle"`, `view.focus.target === "field"` with a higher `rev`, `legacyClose` not called. This rung is proven only here, because the old view never enters `fill`. (b) `confirm` rung: the `confirm` form event (`{ type: "confirm", rowId: "r", action, input: {}, destructive: false, why: "" }`), then `back`: `view.form.kind === "idle"`, focus `"field"` with a higher `rev`, not closed. (c) `ask` rung: the `ask` form event (`{ type: "ask", ask: { kind: "ask", title: "T", rowId: "r", sentence: "S", label: "Go", danger: false, question: false, then: { op: "row", item, opts: {} } } }`), then `back`: idle, focus `"field"` with a higher `rev`, not closed. (d) `text` rung, with `legacyEscClearsText: true`: `dispatch({ type: "text", value: "hi" })`, then `back`: `view.query === ""`, focus `"field"` with a higher `rev`, `legacyClose` not called; a second `back` closes. (e) With `legacyEscClearsText: false`: text typed, `back` closes at once. (f) At close: mount with `legacyEscClearsText: false` (the old palette without the bar closes at once even with the seed in the field), then inside `act` set `paletteSeed.value = "seed"` and `paletteScoped.value = true` (the engine's seed rule never clears a signal, so both stay set); then `back`: `legacyClose` called once, a callback registered with `onPickerClose` called once, and `paletteSeed.value === ""` and `paletteScoped.value === false` (this proves `clearOpenRequest` ran); and with a throwing hook (`const err = vi.spyOn(console, "error").mockImplementation(() => {});`, then a hook that throws, then a second hook registered after it with `onPickerClose`): `back` does not throw, `err` is called once, the second hook is called once, `legacyClose` is called once and both signals are cleared as above (set them again before this `back`); unregister both hooks and `err.mockRestore()` afterwards. (g) `text` rung by default: `legacyEscClearsText` unset, no plug-in loaded, `dispatch({ type: "text", value: "hi" })`, then `back`: `view.query === ""`, focus `"field"` with a higher `rev`, `legacyClose` not called; a second `back` closes. This is the only test of the unset case (O8).
  6. Esc while the place is a core place other than top still closes (C2). `it.each([false, true])` over `typedMode.value`: set it, `dispatch({ type: "step", place: { kind: "scope", scope: "apps" } })`, then `dispatch({ type: "back" })`: `legacyClose` is called once. Esc still closes, because this task always passes place TOP to `escStep` (the `place` rung is off for the old palette). The place rung itself is proven by `picker/places.test.ts` (task 13, `escStep`) and starts to act in the sheet at roadmap phase 43, which feeds the live place to every view that does not pass `legacyClose` (this test passes it, so it keeps holding); state that in the hand-over. No `it.todo`.
  7. A plug-in claim from the exerciser: its intent (use `{ type: "said", text: "x" }`, so `view.said === "x"` shows it ran) is dispatched; `stop: true` gives `{ prevent: true, stop: true }`; `stop: false` gives `{ prevent: true, stop: false }`; two claims, first non-null wins: load both in one call, `const unload = await loadExerciser(exerciser({ id: "sayit", key: claimA }), exerciser({ id: "reel", key: claimB }))` (the ids must differ, or it throws; the argument order is the order claims are tried), where `claimA` and `claimB` return different `said` texts. Assert that the first plug-in's text shows when both claim, that when the first returns `null` the second's text shows, and that swapping the two arguments swaps the winner (load the swapped pair in a second test body or after `unload()`). With the `key` override a `vi.fn`, its second argument has `flat` equal to `rows.flat`, `cur` the selected row, `form.kind === "idle"` and `menuOpen === false`, and its third argument is the plug-in's `read` snapshot: an object whose `reads` is a number of at least 1 (assert no exact count; the engine's `snaps` memo may run more than once before the press).
  8. Composing: with `typedMode` false, a composing ArrowDown (`isComposing: true`) still moves; with `typedMode` true it returns `{ prevent: false, stop: false }` and `view.sel` does not change.
  9. No rows (`Intent key`): with the setup task 18's test 6 uses to get four rows into `view.list.flat`, `dispatch({ type: "key", ev: press("ArrowDown") })` moves `view.sel` to 1; `press("Enter")` runs nothing and nothing throws; Cmd+Return asks as in test 3 (mounted with `standalone: true`, an agent and `legacyClose` a `vi.fn()`).
  10. Keys nobody handles, table-driven (`it.each`), mounted with `standalone: true` and `legacyClose` a `vi.fn()`: `press("x")` and `press("Escape")` return `{ prevent: false, stop: false }` and call neither `rows.run` nor `legacyClose`; Ctrl+Return (`press("Enter", { ctrlKey: true })`) with text and an agent returns `{ prevent: true, stop: false }` and calls `legacyClose` once.

- [ ] **Step 6: Verify the phase.** From the repo root:
  - `pnpm typecheck`: exits 0.
  - `pnpm lint:style`: must print `lint-style: ok`. Do not run it with `--update`; the new `picker/` files add no entry to `tools/lint-style-baseline.json`, and a fall for `Palette.tsx` goes in the hand-over.
  - `pnpm lint`: it can exit 1 on the untouched tree (baseline drift, see `facts/baseline.md`). Compare with the output you kept in Step 1: no rule's count is higher than there and no new rule appears. A rise is an edit mistake: fix the cause. Do not run `pnpm lint --update`; the integrator re-records `tools/lint-baseline.json` as its own commit. If a count fell, list the rule in the hand-over.
  - One command per file: `pnpm --filter @mini/shell test src/frame/picker/useEngine.keys.test.ts`, then the same for `src/frame/picker/useEngine.test.ts`, `src/frame/picker/useEngine.forms.test.ts` and `src/frame/picker/useEngine.loading.test.ts`.
  - The old tests, **unedited**, one command per file: `src/frame/palette.keyboard.ui.test.ts`, `src/frame/palette.omni.ui.test.ts`, `src/frame/palette.scoped.ui.test.ts`, `src/frame/palette.workspace.ui.test.ts`, `src/frame/palette.longPaste.ui.test.ts` (it sends Ctrl+Return and asserts the too-long line and `dispatchPalettePayload`; the old branch still serves it), `src/frame/palette.snippets.ui.test.ts` (its Esc in the blanks step goes back to the list), `src/frame/restoreAsk.ui.test.ts` (Escape first backs out of the line), `src/frame/pastedHand.ui.test.ts`, `src/frame/pastedDash.ui.test.ts` and `src/frame/pastedPerform.ui.test.ts` (they press Return and Escape in the old palette), then `pnpm --filter @mini/shell test src/frame/palette` (a path substring: it runs the `src/frame/palette/` folder and every `src/frame/palette.*.ui.test.ts` file; the lab tests exercise the branches you left in place: bar, reel, recall, copycall, pins), then `pnpm --filter @mini/shell test src/frame/launcherNumbers.ui.test.ts`.
  - `pnpm --filter @mini/shell test`, after editing only the three files above and no existing test file. The only failing file may be `src/importOrder.ui.test.ts`, which fails on the tree before this plan starts (with 3 unhandled errors); every other file passes.
  Passing looks like: the same pass count as before the task, plus the new tests; the integrator checks that no existing test file has a diff.
  Phase-specific searches in `Palette.tsx`:
  - `e.key === "ArrowDown") { e.preventDefault(); setSel` — no hit. (`e.key === "ArrowDown"` alone still has one hit, the reel branch, which stays; it sat at line 1551 before the plan started.)
  - `escape.current =` — one assignment, whose body is the `filling` rung and one `back` dispatch.
  - `view.focus` — no hit.
  - `legacyEscClearsText` and `legacyClose` — one hit each in `Palette.tsx` and in `types.ts`; in `useEngine.ts` only where each is read.

- [ ] **Step 7: Hand over to the integrator.** List: `picker/useEngine.ts`, `picker/useEngine.keys.test.ts`, and `Palette.tsx`. Suggested commit message: `Picker: the old palette's core keys and Esc ladder go through useEngine`. Run no git commands. Report the answers from Step 1 (a)-(c) and every point under "Open points".

#### Renames and moves
Nothing is renamed. Code moves from `Palette.tsx` into `useEngine.ts`: the `ArrowDown`/`ArrowUp`/`Enter`/`Tab` chain (from the `if (e.key === "ArrowDown") { e.preventDefault(); setSel(` line, 1572 today, on, except the Cmd/Ctrl+Return branch) and the Esc ladder body (from the `escape.current = () => {` line, 1014 today, on, except `filling`). After the move, run these searches separately and read every hit:
- **Direct references:** `onKey`, `escape.current`, `setSel`, `firstField`, `canNarrow`, `legacyClose`, `closedByEngine` in `Palette.tsx` and under `src/frame/` (`grep -rn`).
- **Type references:** `KeyData`, `KeyCtx`, `KeyClaim`, `KeyRows`, `EngineProps`, `Engine` across `ui/shell/src`.
- **String literals:** `"ArrowDown"`, `"Escape"`, `"first-field"`, `"ask-agent"` under `src/frame/` and in `src/frame/palette.*.ui.test.ts`.
- **Dynamic imports and `require`:** `import(` hits for `picker/useEngine`; there should be none yet.
- **Re-exports and barrels:** `export * from` and `export {` of `types` in `picker/`; none should name the new types by accident.
- **Tests and mocks:** `vi.mock(` of `./open`, `../state/store`, `../state/desktopBridge`, `./palette/` in `src/frame/*.test.ts`, and the named old tests, including any test that reads `Palette.tsx` as text.

#### Open points the implementer must report, not guess
- Say in the hand-over that `askEnv()` and `applyRunResult` are the only `RunResult` plumbing in the engine until phase 24a (Step 1 (b)).
- Say in the hand-over that the old palette keeps its own Cmd/Ctrl+Return branch (it sets the local `said` and `refusedLong` that the footer and status line read), and that the engine's `ask-agent` intent and Cmd+Return rule are proven by the engine test only; phase 24a moves the view onto them.
- If task 18's `plugCtx` has no `agent`, report it; do not add a second read of `agentApp` in the engine.
- Say in the hand-over that on Esc in the floating palette (`standalone`) the engine's `close` now runs `clearOpenRequest()`, which clears `paletteSeed`, `paletteScoped` and `pickerPlace`; the old `close()` left them alone in that case.
- If the old `close()` turns out to need something the engine's `close` already did (for example `endPanePreview()`, which stays in `close()` today), say so and leave it in `close()`.
