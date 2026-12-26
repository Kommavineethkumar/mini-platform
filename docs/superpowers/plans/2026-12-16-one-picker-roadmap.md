> The work is four plans; only Plan 1 (`docs/superpowers/plans/2026-12-16-one-picker-1-engine.md`) is written in detail so far, and each later plan is written when the one before it has landed. Below, `contract-v2.md` means the contract at `docs/superpowers/specs/2026-12-16-one-picker-contract.md`.

# One picker: roadmap v2 (99 numbered phases plus lettered inserts, 4 plans)

Builds `contract-v2.md` (same folder). Replaces `phases.md`. Design: `docs/superpowers/specs/2026-12-16-one-picker-design.md`.

Paths are from the repo root. Files marked (new) do not exist yet. A phase is done only when `pnpm typecheck`, `pnpm lint`, `pnpm lint:style` and `pnpm --filter @mini/shell test` pass as Plan 1's Global Constraints define passing (`pnpm lint` and the shell tests exit 1 on today's tree, so passing for them means no rule's count rises, no new rule appears, and no test file fails beyond the one named there) and Cmd+K still opens the old palette exactly as today (until phase 84). `pnpm lint` fails on a fall below a rule's recorded baseline as well as on a rise, but `pnpm lint --update` refuses to write while any count is above the baseline, so no agent runs it and `tools/lint-baseline.json` is never one of a phase's files: a phase that removes code names the counts that fell, with both numbers, in its hand-over, and the integrator makes a baseline-only commit when a count has fallen below its recorded baseline (a fall that stays at or above it needs none). The agent commands (`node tools/typecheck.mjs --filter @mini/shell`, `node tools/test-js.mjs --filter @mini/shell`) are in Plan 1's Global Constraints; agents do not run `tools/gate.sh`. No agent runs git; each phase ends by handing over to the integrator to commit. Each phase touches at most five files, counting tests, new files and deleted files, except that a phase that changes only test files may touch up to fifteen (O11). A phase that mixes test files with other files keeps the limit of five, because a test must change in the same phase as the code it tests. Phase 1 is cleanup only and stands alone. Every other file over 300 lines that a phase edits gets either its own cleanup-only phase first (`styles.css`, phase 95) or a one-for-one swap of a few lines that the owner accepts in owner decision 4 below (a roadmap decision; the contract does not list it).

What was checked in code for this roadmap (read-only, file and line given where it matters): `Palette.tsx` is 2,062 lines and `Launcher.tsx` 293 (`wc -l`); `ui/shell/src/frame/picker/` does not exist; every lab switch in `ui/shell/src/state/labSignals.ts` is `signal(false)`; `Palette.tsx:795-796` caps the standard rows at 6 per kind and the extra pool at 3 per kind when the text is empty (`rankItems` caps each kind separately, `state/rank.ts:233-256`); `Palette.tsx:115-125` holds nine scopes; the sheet's number keys are `Launcher.tsx:214-219` and the bar's are `palette/barRows.ts:205-209` (they differ); a second Cmd+K closes today (`Frame.tsx:139`, `commands.ts:142`); the `paletteOpen` writers in the contract's 12.2 'Seed' paragraph were found by search; `frame/paletteFit.ts` holds placeholder-fit and scroll-cue code, not window sizing; the floating window's size is the `.palette.standalone` rule (`palette.css:1-12`); `.palette` appears in `palette/bar.css` (lines 4, 5, 7, 11), `native.css` (12, 72, 82), `recallClue.css` (33), `sayIt.css` (1) and `palette.css`, and not in `call.css`, `preview.css` or `reel.css`; `native.css` has no `.lc-panel`; `state/packStyle.ts:21-22` maps `palette` and `palette-item`; ten of the `frame/palette` modules have a non-test importer outside the folder; only five living docs name a palette code path.

What was not checked: `Palette.tsx` was not read end to end for this roadmap (its line numbers come from targeted reads and the notes in `facts/`, which are a map and not the truth); which `pal-*` classes each of `SnippetFill.tsx`, `recallPaletteForget.tsx`, `recallPaletteNotIt.tsx`, `SayItBar.tsx` and `TeamFramePreview.tsx` draw (they were found by `grep -l "pal-"`, so each of phases 54, 55, 57 and 58 starts by listing them); the import cycle between `ui/shell/src/state/store.ts` and `picker/open.ts` (none exists until phase 78, when `store.ts` imports `open.ts`; phase 17's `open.test.ts` loads `open.ts` with a store mock that throws on read, so it reads no store export at load); which files in the tools batches have no Mini palette selector; whether `themePack.ts` hard-codes a palette selector beyond `packStyle.ts`. Nothing was built, tested or linted.

## Decisions that stand (owner)

The rule behind them: where the design and today's code disagree and the owner has not decided, today's behaviour stays.

- O1. Cmd/Ctrl+1-9 pick the numbered things on screen, exactly as the sheet does today: pinned apps at rest, the first nine results while typing. `ui/shell/src/frame/launcherNumbers.ui.test.ts` passes without edits. Replaces call 4 of design section 11.
- O2. With no match, core offers "Ask the agent" and the Library. Searching the web stays with the bar lab.
- O3. The resting search field keeps today's wording ("Search N apps", aria-label "Search apps"). Call 6's wording is dropped.
- O4. "link" is not behind a lab switch, so it is core, not a plug-in.
- O5. Old palette tests keep running against the old palette until the cut-over. They are ported in batches of at most fifteen files.
- O6. A second Cmd/Ctrl+K with the sheet open opens Actions for the highlighted row (call 1 of design section 11); it no longer closes the picker. The old palette is unchanged until the cut-over (phase 84): a second press still closes it. Phase 38 gives the sheet the Actions menu, and phase 84 sets `SECOND_PRESS_OPENS_ACTIONS` to true, so everyone gets it from the cut-over on.
- O7. The sheet has no always-visible detail pane. What the old pane showed is `RowInfo` in the Actions menu and the selected row's second line, and the pane's extra actions (Pin to the sidebar or Unpin from it, Clear history, Run recipe, Run now, and the actions the labs add) are entries in Actions. The old palette keeps its pane until the cut-over (phase 84). Phase 37 builds the menu's rules and the core entries and phase 38 draws the menu; the labs' entries come from their plug-ins (phases 30, 31, 49 and 51). Everyone gets it from the cut-over on.
- O8. In the sheet Esc steps back one level, then clears the text, then closes. In order: an open Actions menu closes (menu); a form step goes back (form); a place that is not the top (a pane, a workspace, a scope) returns to its parent (place); typed text clears (text); otherwise the picker closes (close). The text rung is on for everyone in the sheet, not only with the bar lab. The old palette keeps today's Esc until the cut-over (phase 84). Phase 43 gives the sheet the place rung and phase 44 checks the whole ladder with the other keys, so everyone gets it from the cut-over on.
- O9. The footer shows at most six hints, in `Hint.priority` order. The old palette's footer keeps showing what it shows today (up to 10 hints) until the cut-over (phase 84). Phase 39 gives the sheet the cap, and everyone gets it from the cut-over on.
- O10. At empty text the old palette keeps its standard rows (up to 6 per kind) and extra rows (up to 3 per kind) until the cut-over (phase 84), when they go away. Phase 10 records them, and phases 46 and 47 build the sheet's resting list without them.
- O11. A phase that changes only test files (for this limit a test file is a `*.test.ts` file or `ui/shell/src/frame/picker/testkit.ts`) may touch up to 15 files. Every other phase touches at most five.

## Plans

| Plan | Phases | Ends with |
|---|---|---|
| 1. The engine | 1-20 | The old palette renders from the engine for typed text and places (every lab switch off); forms, confirms and keys go through it, with no visible change. Running rows through the engine is NOT in Plan 1: it is phases 24a and 24b. Empty-text rows and lab-on states still use the old memo code (caveat C1). |
| 2. The sheet | 21-48, plus 24a and 24b | The sheet works alone in tests (typed list, Actions with the old detail pane's extra actions, opened by a second Cmd+K, stepping in, places with the Esc ladder, a footer of at most six hints, banners, rest groups, the floating window) behind `typedMode`, with the plug-in host and the four hardest labs (bar, barAnswers, reel, kin) proven in it. Cmd+K is still the old palette. |
| 3. Labs and test ports | 49-74 (18 phases; 63-65 and 68-72 are not used) | All eight labs are plug-ins imported only when their switch is on, the `pal-*` styles each view draws belong to the view, and every old palette test is ported to run against both views. |
| 4. Cut-over, deletion, removal of the switches | 78-112, plus 99a, 99b, 104a and 105a (37 phases: 33 numbered and four inserts; 106 and 107 are not used) | Cmd+K opens the sheet, a second Cmd+K opens Actions, and everyone gets the sheet's Esc ladder, its footer of at most six hints and no always-visible detail pane (O6 to O9); `Palette.tsx` is deleted; `formMode` and `typedMode` are gone (phases 102 to 105 remove every reader and phase 105a deletes the two declarations); the tools and living docs name the sheet. |

Plan split moves: the old list put bar, kin and reel ahead of the engine's last phases. They moved to Plan 2 because the brief puts the hardest labs there and no dependency forces them earlier (a plug-in needs the registry, phase 6, and `buildList`, phase 7). The host (phases 25 and 26) is built and proven with the exerciser before the bar is moved in, and the interface is frozen at the end of kin (phase 33); a later lab that needs a change to `types.ts` records the reason in `contract-v2.md` first.

Caveats:
- C1. At empty text, contract 4.1 and 4.3 leave today's standard rows (up to 6 per kind) and extra rows (up to 3 per kind) to `restGroups`, and the lab-on states are woven through the memos at `Palette.tsx:496, 542-548, 666, 676, 778, 781, 793, 859, 912-946`. So until the cut-over the old palette uses `buildList` only for typed text, or a non-top place, with every lab switch off, and at empty text it keeps its standard and extra rows (O10); they go away at the cut-over. `PENDING` in the ranked-list test names the skipped cases; each lab phase shrinks it. Phase 10 records the old resting list (labs off and each lab on) so exactly which rows go away at the cut-over is on record.
- C2. Contract 4.2 and 12.2 fix hidden dependencies, skip composing keys, order Esc as step back out of a place, then clear the text, then close (O8), let plug-ins arrive late and clear the seed on unmount. Under the standing rule each stays as today for the old palette until the cut-over: the engine feeds `escStep` the top place (so the old palette still closes from a place) and the old palette's own text rung (`legacyEscClearsText`, bar only), the composing skip is gated on `typedMode`, and the rest changes only with the sheet. Every other view gets the new Esc ladder from the engine: the text rung is on for it from the start, and phase 43 feeds it the live place.
- C3. `exerciser.ts` in contract 1.3 drives key sequences. This plan also puts the exerciser plug-in there (no new name). `registry.ts` declares `ENTRIES` as a plain mutable array typed `readonly PluginEntry[]`, and tests seed it in place (`(ENTRIES as PluginEntry[]).splice(...)`), because a `vi.mock` of that export would not reach the functions inside `registry.ts`.

## Plan 1: the engine

The first phase is cleanup only. Phase 2 lands every type at once so that no later phase edits `types.ts`. The ranked list, the run switch and the resting list are recorded from today's code before they move, and must match after.

### 1. Clear dead code from Palette.tsx
- Goal: cleanup only. Drop the unused `launchable` import (`Palette.tsx:20`, no call of `launchable(` in the file, checked by search); un-export `topItems` (144), `crossItems` (156), `verbItems` (159), `symbolItem` (192), `askAgent` (256) and `readBarSelection` (270): each is referenced only inside `Palette.tsx` (searched in `ui` and `tools`; for `askAgent` also across the whole repo, by word, import, dynamic import, re-export, mock and string: every other `askAgent` in the repo is the `browser.askAgent` command name, a comment, or another file's own function, never this one). `Palette.tsx` then exports 8 names (`Palette`, `buildItems`, `phoneLeftOut`, `settingsSectionItems`, `optionId`, `rowKeyHint`, `ItemMark`, `LEAD_KINDS`); phase 15 moves `askAgent` to `run.ts`, where it is exported. `buildItems` stays exported: `computerOnlyBar`, `teamFrameReserve`, `palette.unlisted` and `palette.actionSource` tests and `PalettePins.tsx` import it. There are no `console.` or `debugger` lines in the file (checked). Read the file in ranges of at most 500 lines.
- Files: ui/shell/src/frame/Palette.tsx
- Depends on: none
- Consumes: none
- Produces: none
- Done when: type-check (`pnpm typecheck`), lint (`pnpm lint`, `pnpm lint:style`) and the shell tests are green; the diff removes lines and `export` keywords only. `pnpm lint` fails on a fall below a recorded baseline as well as on a rise, so if a count falls, the hand-over names the rule with both numbers, and if it fell below its recorded baseline the integrator makes a baseline-only commit; no agent runs `pnpm lint --update`, and `tools/lint-baseline.json` is not a file of this phase (no `Palette` entry exists in it today, checked).
- Read first: facts/palette-pure.md; facts/palette-state.md; contract 1.2

### 2. All the types, as types only
- Goal: land every type of contract section 2 (2.1-2.10) in one file, so that no later Plan 1 phase edits `types.ts` (phases 8, 12, 18, 19 and 20 only check it; a later plan records a change in the contract first). The temporary names `EngineHost`, `KeyOutcome` and `KeyRows` are in it too (62 declarations). The file imports only from modules that exist today (see the contract's list of imports). `PaletteGroup` moves here and `palette/bar.ts` re-exports it. The compile-time test names every exported type, so a rename or a deletion fails the type-check.
- Files: ui/shell/src/frame/picker/types.ts (new); ui/shell/src/frame/picker/types.test.ts (new); ui/shell/src/frame/palette/bar.ts
- Depends on: 1
- Consumes: none (existing modules only)
- Produces: everything declared in contract section 2, as types: `Plat`, `PaletteScope`, `PaletteGroup`, `GroupHead`, `PaneRef`, `PluginId`, `CorePlace`, `Place`, `OpenRequest`, `CrossView`, `CrossRequest`, `Pools`, `BuildListInput`, `BuiltList`, `RestList`, `FocusTarget`, `RunOpts`, `RunAgain`, `FormState`, `FormSeed`, `FormEvent`, `FormStep`, `CoreAct`, `Effect`, `RowAction`, `ActionsCtx`, `RowInfo`, `ActionsMenu`, `KeyData`, `Intent`, `SheetPlacement`, `Phase`, `Hint`, `Note`, `Footer`, `Banner`, `Empty`, `EngineView`, `FieldAttrs`, `EngineProps`, `Engine`, `PlugCtx`, `KeyCtx`, `ListBase`, `PoolEdit`, `Slot`, `Placed`, `ListEdit`, `PluginPlace`, `RunResult`, `KeyClaim`, `Captured`, `ReadEnv`, `OpenEnv`, `RunEnv`, `PluginViewProps`, `PickerPlugin`, `PluginEntry`, `PerformArg`, `EngineHost`, `KeyOutcome`, `KeyRows`; and the re-export of `PaletteItem`, `PaletteKind` and `UsageCounts` from `state/rank.ts`
- Done when: type-check passes; lint and the shell tests are no worse than the start (Plan 1's "Starting point"); the file has no runtime code except re-exports; `barRows`, `palette.bar` and every other importer of `PaletteGroup` still compile through `palette/bar.ts`; no name is declared twice (the contract's identifier check).
- Read first: contract section 2 and closing list (a)

### 3. Move the item builders and the item type
- Goal: a test pins what the builders return today (written first, against the old location), then they move. `PalettePins.tsx` (`await import("../../frame/Palette")`, line 14, calls `buildItems(shellAppActions.peek())`) imports `picker/items` instead; `palettePins.ui.test.ts` does not mock `Palette` (checked), so it needs no edit. `wordsItems` (`frame/palette/barWords.ts:271`), `selectionItems`, `becomeItems` and `webItem` do not move in Plan 1 and no Plan 1 phase touches them: design section 9 step 2 lists `wordsItems` among the builders to move, but the contract (section 3) keeps all four in `frame/palette/*`, to be imported only by `plugins/bar.ts`.
- Files: ui/shell/src/frame/picker/items.ts (new); ui/shell/src/frame/picker/items.test.ts (new); ui/shell/src/frame/Palette.tsx; ui/shell/src/pages/settings/PalettePins.tsx
- Depends on: 2
- Consumes: `PaletteItem`, `PaletteKind`
- Produces: `CROSS_ICON`, `settingsSectionItems`, `optionId`, `topItems`, `crossItems`, `verbItems`, `symbolItem`, `rowKeyHint`, `phoneLeftOut`, `buildItems`
- Done when: the test passes before and after the move; `Palette.tsx` re-exports what other files import; `labCairn` is still read inside `buildItems`; `palettePins.ui.test.ts` passes unedited.
- Read first: contract section 3; facts/palette-pure.md

### 4. Split risk and digit rules out of barRows.ts
- Goal: pure rules move; `barRows.ts` re-exports them for its importers (`Palette.tsx`, `paneRun.ts`, `PhoneShell.tsx`, `barRows.test.ts`), and no Plan 1 phase removes the re-export.
- Files: ui/shell/src/frame/palette/barRows.ts; ui/shell/src/frame/picker/risk.ts (new); ui/shell/src/frame/picker/digits.ts (new); ui/shell/src/frame/picker/risk.test.ts (new); ui/shell/src/frame/picker/digits.test.ts (new)
- Depends on: 2
- Consumes: `PaletteItem`
- Produces: `risk.ts` (`isRisky`, `riskSentence`, `commandAsks`, `commandAskSentence`), `digits.ts` (`digitPick`)
- Done when: `barRows.test.ts` passes unedited; the new tests pin today's behaviour (`digitPick` takes `Digit1-9` or `1-9` on `key`, no Numpad, no composing or repeat guard, `barRows.ts:205-209`) and skip anything `barRows.test.ts` already pins. `digitPick` keeps this rule at the cut-over for the bar's numbered list (contract 9.4).
- Read first: contract sections 9.1 and 9.4; `palette/barRows.ts:177-209`

### 5. Record the ranked list from today's code
- Goal: before the list moves, record its output for all nine scopes and the locked state, labs off. Lab-on cases are named in `PENDING` and recorded by the lab phase that owns them.
- Files: ui/shell/src/frame/picker/rankPool.fixtures.ts (new); ui/shell/src/frame/picker/__golden__/rank.json (new); ui/shell/src/frame/picker/rankPool.golden.test.ts (new); ui/shell/src/frame/picker/rankPool.dom.ui.test.ts (new)
- Depends on: 2, 3
- Consumes: `PaletteItem`, `PaletteScope`, `BuildListInput`
- Produces: `legacyBuildList` (frozen copy of `Palette.tsx:680-867`), `PENDING`
- Done when: `rank.json` has `{queries:{[q]:{groups,flat,found,noMatch}}}` for every scope and for locked; the golden test re-reads it against `legacyBuildList`; the DOM test shows the old palette renders the same rows; `PENDING` lists every case left out (C1).
- Read first: contract section 4; facts/palette-ranked.md

### 6. The plug-in registry and its types
- Goal: declare the plug-in interface and load plug-ins lazily; no plug-in exists yet.
- Files: ui/shell/src/frame/picker/registry.ts (new); ui/shell/src/frame/picker/registry.test.ts (new)
- Depends on: 2
- Consumes: `PaletteItem`, the plug-in types of `types.ts`
- Produces: `ENTRIES`, `definePlugin`, `pluginsVersion`, `loadedPlugins`, `ownerOf`, `ensurePlugins`, `prefetchPlugins`
- Done when: with fake entries, no chunk is requested while every switch is off; a plug-in loads once its switch turns on; a failed import is retried; switch off then on works; a late arrival bumps `pluginsVersion`.
- Read first: contract sections 10 and 11; facts/labs-rest.md

### 7. Move the ranked list into buildList
- Goal: `buildList` replaces the ranked and groups memos for typed text or a non-top place with every lab switch off. It applies edits from `loadedPlugins` (none loaded).
- Files: ui/shell/src/frame/picker/rankPool.ts (new); ui/shell/src/frame/picker/rankPool.test.ts (new: the `buildList` unit tests and the cold-import proof); ui/shell/src/frame/picker/rankPool.golden.test.ts; ui/shell/src/frame/Palette.tsx
- Depends on: 5, 6
- Consumes: `BuildListInput`, `PaletteItem`, `loadedPlugins`, `ListEdit`, `PoolEdit`
- Produces: `ORDER`, `buildList`, `scopeOf`, `rankScopeOf`
- Done when: `buildList` output equals `rank.json` for every non-`PENDING` case; the DOM test and old palette tests pass; memo triggers are as today (C2).
- Read first: contract section 4; facts/palette-ranked.md

### 8. Move search of other apps into createCrossSearch
- Goal: debounce, minimum characters, per-source timeout and the locked rule move out of the component.
- Files: ui/shell/src/frame/picker/crossSearch.ts (new); ui/shell/src/frame/picker/crossSearch.test.ts (new); ui/shell/src/frame/Palette.tsx
- Depends on: 2, 3, 7
- Consumes: `CrossView`, `CrossRequest` (from `picker/types.ts`)
- Produces: `CROSS_DEBOUNCE_MS`, `crossOpen`, `CrossSearch`, `createCrossSearch`; re-exports `CROSS_MIN_CHARS`, `SEARCH_SOURCE_TIMEOUT_MS` from `ui/shell/src/state/crossSearch.ts`
- Done when: fake-timer tests cover debounce, minimum characters, timeout, locked turns it off (`Palette.tsx:404`) and stale answers dropped; old palette cross-app tests pass unedited.
- Read first: contract section 5; facts/palette-state.md

### 9. Pin the confirm and form rules
- Goal: tests for wording, default focus and refused cases, written before the flow moves, so the confirm and form rules are pinned first. Existing pins: `palette.confirms.ui.test.ts` (332 lines), `palette.flows.ui.test.ts`, `palette.longPaste.ui.test.ts:53`, `palette.snippets.ui.test.ts`, `palette.clipboard.ui.test.ts` (three tests: clear history, the off banner, held entries); new tests cover what they do not. `testkit.ts` exports `mountPicker(opts)`; `opts.view` is `"palette"` (the default until phase 84) or `"sheet"`; ported tests call `mountPicker()` and run once per view (see Plan 3).
- Files: ui/shell/src/frame/picker/testkit.ts (new); ui/shell/src/frame/picker/forms.rules.ui.test.ts (new); ui/shell/src/frame/picker/forms.refused.ui.test.ts (new)
- Depends on: 3
- Consumes: none
- Produces: `mountPicker` (mounts the old palette until phase 84)
- Done when: all new tests pass against the old palette with no source change.
- Read first: contract section 6; facts/tests-rules.md; facts/test-harness.md

### 10. Record the resting list from today's code
- Goal: before `restGroups` replaces the memos, record what the old palette shows at empty text: the standard rows capped at 6 per kind and the extra pool capped at 3 per kind (`Palette.tsx:795-796`; the caps are per kind, so one group can hold more than 6 or 3 rows in all), with every lab switch off and with each lab switch on in turn (bar, barAnswers, recall, reel, kin, copycall, sayit, intenttile), through `mountPicker` and the old palette's DOM. This is the diff the owner sees before the cut-over drops those rows (O10; contract closing list b, item 9).
- Files: ui/shell/src/frame/picker/__golden__/rest.json (new); ui/shell/src/frame/picker/rest.fixtures.ts (new); ui/shell/src/frame/picker/rankPool.rest.golden.test.ts (new)
- Depends on: 9
- Consumes: `mountPicker`
- Produces: `rest.json`, `rest.fixtures.ts`
- Done when: the recording is deterministic (two recordings match); it names, per case, the group heads and row ids in order; the test re-reads it against the old palette's DOM.
- Read first: contract 4.1 and 4.3; facts/test-harness.md; facts/palette-render.md

### 11. Record the run switch from today's code
- Goal: before `run.ts` exists, record what each row kind does when run (`Palette.tsx:1279-1464`), with a spy harness around opens, asks, copies and store writes.
- Files: ui/shell/src/frame/picker/__golden__/run.json (new); ui/shell/src/frame/picker/runRecording.fixtures.ts (new); ui/shell/src/frame/picker/run.golden.test.ts (new)
- Depends on: 9
- Consumes: `mountPicker` (as it stands; `testkit.ts` is not edited, and the spies are `vi.mock` calls in the test file and plain functions in `runRecording.fixtures.ts`)
- Produces: `run.json`, `runRecording.fixtures.ts`
- Done when: the recording is deterministic (two recordings match), covers every core row kind plus pasted rows, and lab kinds are listed as pending (`RUN_PENDING`; it also lists `view.command-queued` if that case cannot be built in about 40 lines). `run.json` is frozen once recorded: no later phase edits or re-records it. It records the run switch's row kinds and the `row` op of `RunAgain`; the `action` and `plugin` ops are listed as pending (`RUN_PENDING`), and phase 24a tests the `action` one in its own test file. A deliberate change is carried by the owning phase's own test file; `run.json` itself is never edited, re-recorded or annotated (phases 24a and 24b own the two known ones).
- Read first: facts/run-switch.md; contract section 9

### 12. Move the form rules into formReduce
- Goal: forms become a pure reducer; the old palette's panes call it. `formMode` stays `"pane"`.
- Files: ui/shell/src/frame/picker/forms.ts (new); ui/shell/src/frame/picker/forms.test.ts (new); ui/shell/src/frame/paneRun.ts (`confirmWhy` moves to `forms.ts` and is re-exported); ui/shell/src/frame/Palette.tsx (4 files)
- Depends on: 2, 4, 9
- Consumes: `PaletteItem`
- Produces: `idleForm`, `formReduce`, `confirmFocus`, `formRow`, `formTitle`, `confirmWhy` (the contract's 2.5 `confirm.form` field and sections 6 and 9.3 say why)
- Done when: reducer tests cover each rule from phase 9; phase 9 tests and the old confirm and flow tests pass unedited.
- Read first: contract section 6; facts/pure-redo.md

### 13. Move the place tree
- Goal: scope chips, parents, Esc steps and labels become data. The old palette keeps today's Esc until the cut-over; the sheet gets the ladder of O8 (menu, form, step back out of a place, clear the text, close).
- Files: ui/shell/src/frame/picker/placeLabels.ts (new, a leaf that holds `PLACE_LABELS` so that `items.ts` need not import `places.ts`); ui/shell/src/frame/picker/places.ts (new); ui/shell/src/frame/picker/places.test.ts (new); ui/shell/src/frame/picker/items.ts. `Palette.tsx` is read only here (4 files)
- Depends on: 7
- Consumes: `PaletteScope`, `PaletteItem`
- Produces: in `places.ts`: `TOP`, `chipOf(place, plugins, ctx, snaps)`, `parentOf`, `EscStep`, `EscView`, `escStep`, `escLabel`, `WORKSPACE_LABEL`, and a re-export of `PLACE_LABELS`; in `placeLabels.ts`: `PLACE_LABELS`; in `items.ts`: `placeItems`
- Done when: tests cover every place's chip, parent and label, the order of the Esc steps (`escStep`: menu, form, place, text, close, so a place that is not the top steps back before any typed text clears) and the Esc label (`escLabel`); scoped, workspace and omni tests pass unedited.
- Read first: contract section 7; facts/palette-pure.md

### 14. Move running a row, part 1: core kinds
- Goal: `run.ts` takes the core row kinds; the old switch calls it for those.
- Files: ui/shell/src/frame/picker/run.ts (new); ui/shell/src/frame/picker/run.test.ts (new); ui/shell/src/frame/picker/run.golden.test.ts; ui/shell/src/frame/Palette.tsx
- Depends on: 11-13
- Consumes: `FormState`, `PaletteItem`, `RunEnv`, `KeyData`, `ownerOf`, `Effect`, `RunResult`
- Produces: `runRow`, `runEffect`, `copyText`, `TOO_LONG`, `planFor`
- Done when: `run.test.ts` runs `runCore` directly for every moved kind, and `runRow` for the owner and `afterOpen` paths; the old palette now runs those kinds through `runCore` and phase 11's byte-for-byte comparison with `run.json` still passes; a routing test in `run.golden.test.ts` names the kinds that reach `run.ts`. Replaying `run.json` through `runRow` itself cannot happen before the sheet view exists (`mountPicker` throws for `"sheet"` until phase 24), so phase 24a does it. The move is partial on purpose: `run.ts` uses a temporary `CoreEnv`, `CORE_KINDS` and `runCore`; `action`, `view`, `system` and `verb` stay in the old switch until phase 24b; `digitOf` and `runNumbered` wait for phase 45 (they need a `RunEnv`); phase 99a deletes the temporary names (contract 9.5).
- Read first: contract section 9; facts/run-switch.md

### 15. Move running a row, part 2: ask paths and the rest
- Goal: ask-from-field, ask-the-agent, and the skill, link and missed-link rows (the missed pasted row goes to the copycall plug-in, snippet rows to phase 24b). Lab kinds stay in the old switch until their plug-in phase.
- Files: ui/shell/src/frame/picker/run.ts; ui/shell/src/frame/picker/run.test.ts; ui/shell/src/frame/picker/run.command.test.ts (new); ui/shell/src/frame/Palette.tsx (4 files; `run.golden.test.ts` is run but not edited, its routing test reads `CORE_KINDS`)
- Depends on: 4, 6, 14
- Consumes: `RunResult`, `Effect`, `RunOpts`
- Produces: `askFromField(query, env: AskEnv)`, `AskEnv`, `askAgent`, `runIdRow` (temporary, removed at 99a) (the `agent:ask` row is still built by the old code, `Palette.tsx:800`, until phase 35)
- Done when: the `run.json` cases for the moved kinds match; the old switch still holds `action`, `view`, `system`, `verb` and the lab kinds (phase 24b moves the first four; each lab phase moves its own); a `command` payload sent before the command list has loaded is still queued by `runCommandSoon` (`frame/commandsLoader.ts:20`, wired at `main.tsx:89`), and the queued-command case is pinned by Plan 1's `run.command.test.ts` (a sixth file is not available, so the recording stays frozen). The old palette's copy of `commandQuestion`/`commandAsks` stays until phase 99a.
- Read first: contract section 9; facts/run-switch.md

### 16. The exerciser
- Goal: an exerciser plug-in and key-sequence driver prove the interface before a real lab does.
- Files: ui/shell/src/frame/picker/exerciser.ts (new); ui/shell/src/frame/picker/exerciser.test.ts (new); ui/shell/src/frame/picker/run.ts (the `plugin` branch of `runEffect` only)
- Depends on: 6, 7, 14, 15
- Consumes: `PickerPlugin`, `PluginEntry`, `ListEdit`, `PoolEdit`, `Placed`, `Slot`, `KeyClaim`, `OpenEnv`, `RunEnv`, `buildList`, `runRow`
- Produces: `exerciser.ts`
- Done when: tests show hide and replace on pools; a group with slot and takes; rewrite; a lateral-step key claim (the reel shape); open with origin and cleanup (the kin shape); placement; view slots (the bar shape); actions; act. If a hook is unusable, stop and tell the integrator; the fix goes into the contract and `picker/types.ts` together in another hand-over. If the `ENTRIES` seam cannot be seeded, stop and tell the integrator; phase 6 guarantees the seam and this phase does not edit `registry.ts`. The exerciser proves part of the interface; Plan 1's Task 16 has a table of the hooks it leaves to each lab phase (`beforeClose`, `afterOpen`, `off`, `numbersList`, `kindOrder`, `rowDecor` and others), and each lab phase adds a case for every hook it uses before the interface freezes (phase 34).
- Read first: contract sections 1.3 and 10; facts/labs-bar.md

### 17. Open state
- Goal: one place that writes and reads open requests, and the one Cmd+K press. `pressOpenKey` toggles `paletteOpen` exactly as `Frame.tsx:139` and `commands.ts:142` do today (a second press closes); `SECOND_PRESS_OPENS_ACTIONS` is false (contract 12, closing list a 42). The old palette still opens as today.
- Files: ui/shell/src/frame/picker/open.ts (new); ui/shell/src/frame/picker/open.test.ts (new); ui/shell/src/frame/picker/openers.test.ts (new)
- Depends on: 2
- Consumes: `Place`, `OpenRequest`
- Produces: `readOpenRequest`, `clearOpenRequest`, `onPickerClose`, `runPickerCloseHooks`, `pickerPlace`, `openPicker`, `pressOpenKey`, `actionsRequest`, `SECOND_PRESS_OPENS_ACTIONS`, `typedMode` (false), `pressOpenKeyWith` (a test seam, not part of the interface)
- Done when: `openPicker` writes exactly what the openers write today (`paletteSeed`, `paletteScoped`, `paletteOpen`, as `store.ts:165-169`); `openers.test.ts` scans the source for every writer of `paletteOpen`, `paletteSeed` and `paletteScoped`, re-counted fresh, and classifies each: carries text, scope or place (to move to `openPicker`), or plain open or toggle (stays; the ledger names `TopBand.tsx:216`, `Sidebar.tsx:466,495,532`, `Rehearse.tsx:174`, `frames/actions.tsx:32`, `paneRun.ts:170`, `commands.ts:141-142`, `barPanes.ts:65,68`, `PhoneShell.tsx:176`, `Frame.tsx:139`, as found by search at the time); `pressOpenKeyWith(false)` closes on a second press and `pressOpenKeyWith(true)` raises `actionsRequest` (no Plan 1 test reads the real constant or the `typedMode` start value, so flipping the constant and the `typedMode` default in phase 84 edits only `open.ts` and no open-state test; phase 84 edits `openers.test.ts` for its ledger of writers, not for the flip); `open.test.ts` loads `open.ts` cold with the real store, and again with a store mock that throws on any read at load, so `open.ts` reads no store export at top level (the rule that makes the phase 78 import of `open.ts` from `store.ts` safe). `ui/shell/src/importOrder.ui.test.ts` may be run by the integrator; its timeout on today's tree is the baseline, not a failure of this phase.
- Read first: contract section 12; facts/openers.md; facts/launcher.md

### 18. useEngine, part 1: text, place and list
- Goal: the old palette reads text, place, list and cross results from the engine.
- Files: ui/shell/src/frame/picker/useEngine.ts (new); ui/shell/src/frame/picker/useEngine.test.ts (new); ui/shell/src/frame/picker/useEngine.loading.test.ts (new); ui/shell/src/frame/Palette.tsx. `open.ts` is not edited (4 files)
- Depends on: 7, 8, 12, 13, 17
- Consumes: `buildList`, `createCrossSearch`, `readOpenRequest`, `clearOpenRequest`, `onPickerClose`, `idleForm`, `chipOf`, `Place`, `BuiltList`
- Produces: `useEngine(props)` returning `{ view, dispatch, key }` (the contract's `Engine`; `key` handles no key until phase 20); the types `Engine`, `EngineProps` (with `host`), `EngineHost`, `EngineView` and `Phase` are declared in phase 2. This is a partial engine: it does not run rows until phase 24a
- Done when: the DOM test (phase 5) and the old palette tests pass; engine view equals old memo output for the covered cases.
- Read first: contract section 13; facts/palette-state.md

### 19. useEngine, part 2: forms and running
- Goal: forms and confirms go through `formReduce` in the engine. `formMode` (`"pane"`, declared in contract 2.9 and passed by phase 18) is the only mode wired. Running a row through `runRow` is NOT here: the engine builds no `RunEnv` until phase 24a (contract 9.5), so `view.notes` and `runConfirmed` stay unbuilt until then.
- Files: ui/shell/src/frame/picker/useEngine.ts; ui/shell/src/frame/picker/useEngine.forms.test.ts (new); ui/shell/src/frame/Palette.tsx
- Depends on: 12, 18
- Consumes: `FormState`, `formReduce`, `FormEvent`
- Produces: `FormEvent` use through `Engine`
- Done when: the phase 9 tests pass and the confirm and flow tests are unedited; the phase 11 recording still passes (the old switch still runs rows).
- Read first: contract section 13; facts/run-switch.md
- Forced by the file cap: yes.

### 20. useEngine, part 3: keys
- Goal: key handling moves into the engine; the old palette's keyboard tests pass unedited.
- Files: ui/shell/src/frame/picker/useEngine.ts; ui/shell/src/frame/picker/useEngine.keys.test.ts (new); ui/shell/src/frame/Palette.tsx (3 files; a fourth, `useEngine.test.ts`, only if a clamp test must follow). `open.ts` is not edited
- Depends on: 16, 17, 18, 19
- Consumes: `KeyData`, `KeyCtx`, `KeyClaim`, `escStep`, `onPickerClose`, `clearOpenRequest`, `askFromField`, `AskEnv`
- Produces: key handling in `useEngine`, a private `askEnv(): AskEnv` and `applyRunResult`; `close` runs `runPickerCloseHooks()`, `clearOpenRequest()`, then `legacyClose`
- Done when: `palette.keyboard`, `palette.omni`, `palette.scoped` and `palette.workspace` tests pass unedited; Cmd+K opens the old palette as today (C2: every contract 12.2 change in key handling, including the composing-key skip and the `place` rung of `escStep`, stays off for the old palette until the cut-over; its text rung stays its own, `legacyEscClearsText`, O8).
- Read first: contract sections 9 and 13; facts/palette-keys-run.md
- Forced by the file cap: yes.

## Plan 2: the sheet

Phases 21-23 clear and move the sheet; phases 25-26 build the plug-in host, proven with the exerciser; then the four hardest labs; then the sheet's own features, all behind `typedMode` (off). Every phase that edits `launcher.css` ends with `launcherTraffic.ui.test.ts` passing unedited.

### 21. Clear dead code from Launcher.tsx
- Goal: cleanup only, no behaviour change: remove dead props, unused exports and imports and debug logs from `Launcher.tsx` (293 lines, `wc -l`), so that the move in the next phase is a pure move.
- Files: ui/shell/src/frame/Launcher.tsx
- Depends on: 20
- Consumes: none
- Produces: none
- Done when: type-check, lint, shell tests green.

### 22. Move the sheet into Picker.tsx
- Goal: pure move. `Launcher.tsx` becomes `export { Picker as Launcher } from "./picker/Picker"` plus `export { launcherOptionId }`. Later sheet phases edit `Picker.tsx`.
- Files: ui/shell/src/frame/Launcher.tsx; ui/shell/src/frame/picker/Picker.tsx (new); ui/shell/src/frame/popups.audit.test.ts
- Depends on: 21
- Consumes: none
- Produces: `Picker.tsx`
- Done when: `launcherNumbers.ui.test.ts`, `launcherArrange.ui.test.ts`, `appMenusFold.ui.test.ts`, `sidebarReach.ui.test.ts` and `palette.ui.test.ts` pass unedited; `popups.audit.test.ts` (line 33 names `frame/Launcher.tsx` as the holder of `useOverlayHold("launcher")`) now names `frame/picker/Picker.tsx`; `popups.audit.test.ts:32-33` is read first and edited only if a name in it moves; the sheet keeps `useOverlayHold("launcher")` and takes no `occlude("palette")` (design section 7, contract 12.2 item 6); `launcherTraffic.ui.test.ts` passes unedited.

### 23. Item marks into ResultRows
- Goal: `ItemMark` and `LEAD_KINDS` move to `ResultRows.tsx`; the old palette uses them.
- Files: ui/shell/src/frame/picker/ResultRows.tsx (new); ui/shell/src/frame/Palette.tsx; ui/shell/src/frame/leadTile.marks.ui.test.ts; ui/shell/src/frame/leadTile.test.ts
- Depends on: 20
- Consumes: `PaletteItem`
- Produces: `ResultRows.tsx` (`ItemMark`, `LEAD_KINDS`)
- Done when: lead-tile tests pass with only import edits.

### 24. Typed list in the sheet
- Goal: behind `typedMode`, the sheet types a query and shows the list from `useEngine`. `searchSaid` moves into `items.ts`.
- Files: ui/shell/src/frame/picker/Picker.tsx; ui/shell/src/frame/launcher.css; ui/shell/src/frame/picker/ResultRows.tsx; ui/shell/src/frame/picker/testkit.ts; ui/shell/src/frame/picker/sheet.typed.ui.test.ts (new)
- Depends on: 20, 22, 23
- Consumes: `Engine`, `EngineView`, `buildList`
- Produces: none (`searchSaid` stays in `Picker.tsx` until phase 35)
- Done when: `mountPicker` with `typedMode` on shows ranked rows; `typedMode` off leaves the sheet exactly as today (`launcherNumbers.ui.test.ts` unedited); `launcherTraffic.ui.test.ts` passes unedited.

### 24a. Run rows through the engine (inserted; Plan 1 stops short of this)
- Goal: the engine runs rows. `useEngine` builds the `RunEnv` (an `OpenEnv` plus `view`, `close`, `alive`), applies each `RunResult` through `runEffect`, and `close` gains the plug-in `beforeClose(env)` loop ahead of `clearOpenRequest()` (contract 9.5). `runConfirmed(run, env)` is built to the signature in contract 9.3. `view.notes` (the notes a run leaves for the view) is filled. The old palette is untouched: it still runs rows through its own switch.
- Files: ui/shell/src/frame/picker/useEngine.ts; ui/shell/src/frame/picker/run.ts; ui/shell/src/frame/picker/run.test.ts; ui/shell/src/frame/picker/useEngine.run.test.ts (new) (4 files; `__golden__/run.json` is read, not edited)
- Depends on: 20, 24
- Consumes: `RunEnv`, `RunResult`, `Effect`, `runRow`, `runEffect`, `FormStep`
- Produces: `runConfirmed`, the `beforeClose` loop in `close`, `view.notes`, the `RunAgain` action case of `runRow`
- Done when: running a row through the engine gives the `RunResult` that `run.json` records for the same row (the moved kinds); a throwing `beforeClose` hook does not stop `clearOpenRequest()`; the `RunAgain` action case is tested in `useEngine.run.test.ts`; `run.json` is frozen and is not edited. `runEffect` also runs the `pin`, `core` (`clear-clipboard`, without closing the picker) and `hit-run` effects as contract sections 8 and 9.2 describe, each with a case in `run.test.ts`.
- Read first: contract sections 9.3 and 9.5; Plan 1's Tasks 18 to 20 (what they left out)

### 24b. Move the last four kinds into runRow (inserted)
- Goal: the `action`, `view`, `system` and `verb` row kinds, which Plan 1's `run.ts` does not own, move into `runRow`. `quit` loads through a dynamic `./palette/quit` import (not a static one). The question of which plug-in owns the `RunAgain` row (`plugin`) is settled here or in phase 26 or 27 (owner decision 7 below; contract 9.5).
- Files: ui/shell/src/frame/picker/run.ts; ui/shell/src/frame/picker/run.test.ts; ui/shell/src/frame/picker/run.golden.test.ts (3 files; `__golden__/run.json` is read, not edited)
- Depends on: 24a
- Consumes: `runRow`, `RunEnv`, `RunResult`
- Produces: `runRow` for all core kinds
- Done when: every non-lab case in `run.json` passes through `runRow`; if a recorded effect of these four kinds differs on purpose, `run.test.ts` says so and `run.json` is not edited; `CORE_KINDS` is still present until 99a.
- Read first: contract section 9.5

### 25. Plug-in host: the view slots
- Goal: the sheet draws plug-in views in the slots the contract names (contract 1.1 and 10), taking them from the registry's loaded plug-ins. The exerciser (`exerciser.ts`) is the plug-in used to prove it, and the test mounts the sheet with the exerciser only. Hooks and key claims come in the next phase.
- Files: ui/shell/src/frame/picker/PluginSlots.tsx (new); ui/shell/src/frame/picker/Picker.tsx; ui/shell/src/frame/picker/exerciser.ts; ui/shell/src/frame/picker/sheet.host.ui.test.ts (new); ui/shell/src/frame/picker/testkit.ts
- Depends on: 16, 24
- Consumes: `Slot`, `PluginViewProps`, `PluginEntry`, `loadedPlugins`, `pluginsVersion`, `ensurePlugins`
- Produces: `PluginSlots`
- Done when: the test shows the exerciser's view in each slot it declares and in no slot it does not; with no plug-in loaded the sheet draws what it drew before; `launcherTraffic.ui.test.ts` passes unedited.
- Read first: contract sections 1.1 and 10

### 26. Plug-in host: hooks, key claims and placement
- Goal: the sheet calls each plug-in's hooks (`onOpen`, `onClose`, `onQuery`, as the contract names them), gives a plug-in the keys it claims before the engine reads them, and honours `SheetPlacement` (anchored or centred).
- Files: ui/shell/src/frame/picker/Picker.tsx; ui/shell/src/frame/picker/exerciser.ts; ui/shell/src/frame/picker/sheet.host.keys.ui.test.ts (new); ui/shell/src/frame/launcher.css
- Depends on: 25
- Consumes: `KeyClaim`, `KeyCtx`, `Captured`, `SheetPlacement`
- Produces: none
- Done when: the test shows a claimed key reaches the plug-in and is not seen by the engine, an unclaimed key reaches the engine, and a plug-in that unmounts releases its claims; `launcherTraffic.ui.test.ts` passes unedited.
- Read first: contract sections 10 and 13

### 27. Bar plug-in, part 1: pools, groups, rewrite
- Goal: `plugins/bar.ts` takes the bar's list edits; the old palette uses it with `labBar` on. Shrink `PENDING`. Take the bar's `noMatch` web-search row edit in here too, so the web row stays with the bar when the core list is empty (decision O2). The old palette still adds its own web row with the switch off.
- Files: ui/shell/src/frame/picker/plugins/bar.ts (new); ui/shell/src/frame/picker/registry.ts; ui/shell/src/frame/picker/rankPool.golden.test.ts; ui/shell/src/frame/Palette.tsx; ui/shell/src/frame/picker/plugins/bar.test.ts (new)
- Depends on: 16, 20, 26
- Consumes: `PickerPlugin`, `ListEdit`, `PoolEdit`, `ENTRIES`, `definePlugin`
- Produces: `plugins/bar.ts` (id `bar`)
- Done when: golden cases with `labBar` on match; no bar chunk is requested with the switch off; the bar's `noMatch` edit adds the web row only with `labBar` on.

### 28. Bar plug-in, part 2: view slots
- Goal: the bar's views (the anchor chip, the lens scrim, the field's "Command bar for X" label, the previews) render from `plugins/barView.tsx` in the plug-in's slots, with `labBar` on. Placement follows contract 8 and 10: the words line (`wordsSaid`) and the pane-fill line (`paneFillSaid`) go in the bar's `form` slot; the app preview (`appPreview`) and "Why it's here" go in its `row-line` slot for the selected row (the `selected` prop; `row-line` is asked for every row, while `row` is asked only for rows the plug-in owns, and the bar owns none of the pinnable prefixes). Phase 29 puts the used-line in the same `row-line` slot.
- Files: ui/shell/src/frame/picker/plugins/barView.tsx (new); ui/shell/src/frame/picker/plugins/bar.ts; ui/shell/src/frame/picker/registry.ts; ui/shell/src/frame/Palette.tsx; ui/shell/src/frame/picker/plugins/bar.test.ts
- Depends on: 25, 27
- Consumes: `PluginViewProps`, `Slot`
- Produces: `plugins/barView.tsx`
- Done when: bar panes render from the plug-in in the old palette; `palette.bar` and `palette.preview` tests pass unedited; the bar's views import `bar.css` and `preview.css` themselves.
- Forced by the file cap: yes.

### 29. Bar plug-in, part 3: pins
- Goal: the bar's pins are read inside the plug-in. `palette/pins.ts` stays (it has importers outside the folder); `PalettePins.tsx` already imports `picker/items` (phase 3) and is not edited here. The pin line's used-line (`usedLine`, `Palette.tsx:1818-1820`) moves with the pins: it is the bar's, not a core row line. In the sheet, with `labBar` on, the bar plug-in's `row-line` view slot (in `plugins/barView.tsx`, made in phase 28) draws `usedLine(usage.get(id))` as a quiet line for the selected row (the `selected` prop) when that row is pinnable and the bar's pins are on, as today's pin line does for the current row only. The bar owns none of the pinnable rows' id prefixes, so its `row` slot is never asked for them; `row-line` is asked for every row (contract sections 2.10 and 8); the old palette's `.pal-pin-line` stays as it is.
- Files: ui/shell/src/frame/picker/plugins/bar.ts; ui/shell/src/frame/Palette.tsx; ui/shell/src/frame/picker/plugins/barView.tsx; ui/shell/src/frame/picker/plugins/bar.test.ts
- Depends on: 28
- Consumes: `PlugCtx`, `PluginViewProps`
- Produces: pins inside the bar plug-in; the used-line in the bar's `row-line` view slot
- Done when: the bar's pin tests pass; `palette/pins.ts` still has its outside importers; `PalettePins.tsx` is unchanged; `bar.test.ts` shows that the bar's `row-line` view, given a selected pinnable row that the bar does not own (an `app:` row, say) with `labBar` on and the bar's pins on, draws the used-line; and that the line is absent when the row is not the selected one, when the row is not pinnable, with `labBar` off, or with the pins off.
- Forced by the file cap: yes.

### 30. Bar plug-in, part 4: numbers and actions
- Goal: the bar's numbered list (the bar's `digitPick` rule) and its row actions (`RowAction`) move into the plug-in.
- Files: ui/shell/src/frame/picker/plugins/bar.ts; ui/shell/src/frame/picker/registry.ts; ui/shell/src/frame/Palette.tsx; ui/shell/src/frame/picker/plugins/bar.test.ts
- Depends on: 29
- Consumes: `RowAction`
- Produces: `barAppOf`
- Done when: bar numbering tests (`barNumbers.test.ts`) pass unedited in the old palette. `bar.test.ts` shows `Pin to the top` or `Unpin from the top` (`{do:"plugin", plugin:"bar", name:"pin"}`) in the plug-in's `actions` for a pinnable row (the Actions menu of phases 37 and 38 draws it).
- Forced by the file cap: yes.

### 31. barAnswers plug-in
- Goal: needs `bar`; owns its own answer-copy helper.
- Files: ui/shell/src/frame/picker/plugins/barAnswers.ts (new); ui/shell/src/frame/picker/registry.ts; ui/shell/src/frame/Palette.tsx; ui/shell/src/frame/paneRun.ts; ui/shell/src/frame/picker/plugins/barAnswers.test.ts (new)
- Depends on: 30
- Consumes: `PickerPlugin`, `RunEnv`, `Captured`
- Produces: `plugins/barAnswers.ts` (id `barAnswers`)
- Done when: `barAnswers.test.ts` and `palette.answers` tests pass; no chunk with `labBarAnswers` off. `barAnswers.test.ts` shows `actions` of an answer row with Copy the answer, Ask again (only while the app still lists the action and it is read-only) and Forget (the picker stays open after it), and of an undo row with "Keep what it changed and forget this undo". The Actions menu draws these from phase 38 on.

### 32. reel plug-in
- Goal: the lateral-step key claim. The interface is still open.
- Files: ui/shell/src/frame/picker/plugins/reel.ts (new); ui/shell/src/frame/picker/plugins/reelView.tsx (new); ui/shell/src/frame/picker/registry.ts; ui/shell/src/frame/Palette.tsx; ui/shell/src/frame/palette.reel.ui.test.ts
- Depends on: 30
- Consumes: `KeyClaim`, `KeyCtx`, `PluginViewProps`
- Produces: `plugins/reel.ts` (id `reel`)
- Done when: `palette.reel` test passes with only an import edit; `PENDING` has no reel cases; the reel's view imports `reel.css` itself.

### 33. kin plug-in
- Goal: open with origin and cleanup. Freeze the plug-in interface at the end of this phase: after it, a change to `types.ts` needs a reason written in `contract-v2.md` first.
- Files: ui/shell/src/frame/picker/plugins/kin.ts (new); ui/shell/src/frame/picker/registry.ts; ui/shell/src/frame/Palette.tsx; ui/shell/src/frame/picker/plugins/kin.test.ts (new)
- Depends on: 30
- Consumes: `OpenEnv`, `PickerPlugin`
- Produces: `plugins/kin.ts` (id `kin`)
- Done when: the kin sidebar tests pass unedited; no chunk with `labKin` off.

### 34. The hard labs inside the sheet
- Goal: bar, barAnswers, reel and kin are exercised through the sheet (not only through the old palette): their rows, views, key claims and placement. The `.palette.anchored` rules at the top of `bar.css` (lines 4, 5, 7 and 11) get a `.lc-panel.anchored` twin, so the anchored bar looks the same in the sheet.
- Files: ui/shell/src/frame/picker/sheet.labs.ui.test.ts (new); ui/shell/src/frame/picker/Picker.tsx; ui/shell/src/frame/palette/bar.css; ui/shell/src/frame/picker/testkit.ts
- Depends on: 24, 26, 31-33
- Consumes: the four plug-ins, `PENDING`, `mountPicker({view:"sheet"})`
- Produces: none
- Done when: the `PENDING` cases of these four labs are green in the sheet; with every lab off the sheet is unchanged; `launcherTraffic.ui.test.ts` passes unedited.
- Read first: contract section 10

### 35. Nothing-found state
- Goal: core `Empty` through `emptyOf`: "Ask the agent" and the Library (O2). No web row. The new Empty and ask row is read only through the engine with `typedMode` on, so the old palette's own `agent:ask` row (`Palette.tsx:800`) is not doubled.
- Files: ui/shell/src/frame/picker/rankPool.ts; ui/shell/src/frame/picker/items.ts; ui/shell/src/frame/picker/Picker.tsx; ui/shell/src/frame/picker/sheet.empty.ui.test.ts (new); ui/shell/src/frame/picker/rankPool.golden.test.ts
- Depends on: 24, 27
- Consumes: `Empty`, `RunResult`
- Produces: `emptyOf`, `agentAskItem`, `searchSaid` (moved from `Launcher.tsx:40`), `Empty`
- Done when: no-match shows both rows and no web row; the bar lab alone adds web search.

### 36. Typed row chrome
- Goal: kind word at the right; "From your apps" heading.
- Files: ui/shell/src/frame/picker/ResultRows.tsx; ui/shell/src/frame/launcher.css; ui/shell/src/frame/picker/sheet.typed.ui.test.ts; ui/shell/src/frame/picker/Picker.tsx
- Depends on: 24
- Consumes: `PaletteKind`
- Produces: none
- Done when: typed rows show one kind word; wording checked against `docs/dev/SIMPLE_FIRST.md` (no ids or codenames as labels); `launcherTraffic.ui.test.ts` passes unedited.

### 37. Actions: pure rules
- Goal: the Actions menu as pure functions: which actions a row offers, capped at `MENU_MAX`, filtered by the typed text, plus the actions plug-ins add (contract 8); and `rowInfo`, what the selected row shows above them. The sheet has no always-visible detail pane (O7), so core's extra actions of the old pane are entries here (Pin to the sidebar or Unpin from it, Clear history, Run recipe, Run now) and `useEngine` puts `rowInfo` of `target` in `EngineView.info`. Nothing draws it yet. `actions.ts` declares its own `SIDE_LABEL` and `SIDE_KIND` with the same words and tones as `Palette.tsx` (they are not exported there, and the engine must not import `Palette.tsx`; contract 8); the old palette keeps its own copy until it is deleted. `useEngine` also owns the menu's state: the `menu` intent opens the menu for the highlighted row (or for `rowId`) by setting `EngineView.menu` and closes it again, `menu-text` filters its entries and `menu-pick` runs the chosen one, and the `menu` rung of `back` (O8; Plan 1 leaves it as a comment because `view.menu` is `null` there) closes an open menu first, leaving the typed text and the place as they are. Phase 38 sends the intent and draws `view.menu`. The old palette keeps its own row menu in `Palette.tsx` and never sends the intent, so it is unchanged.
- Files: ui/shell/src/frame/picker/actions.ts (new); ui/shell/src/frame/picker/actions.test.ts (new); ui/shell/src/frame/picker/items.ts; ui/shell/src/frame/picker/useEngine.ts; ui/shell/src/frame/picker/useEngine.info.test.ts (new)
- Depends on: 2, 20
- Consumes: `PaletteItem`, `EngineView`
- Produces: `ActionsMenu`, `ActionsCtx`, `RowAction`, `RowInfo`, `MENU_MAX`, `rowActions`, `rowInfo`, `menuFor`, `filterActions`, `openMenu`, `rowLine`
- Done when: tests cover menu size cap, filtering and plug-in actions; each extra action core owns from the old pane has its entry and its gate: Pin to the sidebar or Unpin from it (not in the floating picker), Clear history (the engine stays open after it), Run recipe, and Run now for a bot that is not blocked (both only while `hasAction` says the app lists the action); `rowInfo` gives an action row its side-effect pill and app name before any confirm, an Add-on action its badge, a clipboard row its full text as `body`, and a system app its bundle id pill and path; `useEngine` puts `rowInfo` of `target` in `EngineView.info`; `useEngine.info.test.ts` also shows that the `menu` intent with `open: true` sets `view.menu` to the highlighted row's entries (core and plug-in, filtered and capped by `MENU_MAX`), that `open: false` sets it back to `null`, that `back` with the menu open closes it and leaves the typed text, the place and the form as they were, and that the next `back` goes on down the ladder.

### 38. Actions menu in the sheet
- Goal: the sheet opens the Actions menu for the highlighted row when `actionsRequest` rises, which is what a second Mod+K does from the cut-over on (O6; behind `typedMode`). Phase 39 draws the footer and builds its core `actions` hint, which carries `intent {type:"menu", open:true}`, is reached by Tab and opens this same menu. `pressOpenKey` is not changed here: it raises `actionsRequest` on a second press only when `SECOND_PRESS_OPENS_ACTIONS` is true, and that stays false until the cut-over (phase 84), so the old palette still closes on a second press. The test replaces `actionsRequest` with a plain signal through a module mock and raises it. The sheet has no always-visible detail pane (O7): the menu draws `RowInfo` of the selected row above its entries, and the selected row carries its `RowInfo` second line in the list (`ResultRows.tsx`). `ResultRows.tsx` also draws, from the item itself (`RowInfo` has no field for them and `rowLine` is not changed), the tile preview (the small grid-and-box picture the old pane draws with `Palette.tsx`'s private `TilePreview`; the sheet gets its own copy inside `ResultRows.tsx`, with its css in `launcher.css`) and the calc's big number as the row's quiet second line. The used-line is not core: today it shows only in the bar's pin line for pinnable rows (`Palette.tsx:1818-1820`, `.pal-pin-line`), so it belongs to the bar plug-in's pins (phase 29), not to `ResultRows.tsx`.
- Files: ui/shell/src/frame/picker/ActionsMenu.tsx (new); ui/shell/src/frame/picker/Picker.tsx; ui/shell/src/frame/launcher.css; ui/shell/src/frame/picker/sheet.actions.ui.test.ts (new); ui/shell/src/frame/picker/ResultRows.tsx
- Depends on: 24, 37
- Consumes: `openMenu`, `menuFor`, `rowActions`, `actionsRequest`, `EngineView`
- Produces: none
- Done when: with the sheet open and `typedMode` on, a rise of `actionsRequest` opens the Actions menu for the highlighted row; with `typedMode` on, the Actions menu draws `RowInfo` of the selected row above its entries (its header, pills, description and body), the selected row shows its `RowInfo` second line (and, for the kinds that have them, the tile preview or calc number), and nothing is drawn beside the list for the selected row; for each core kind that had an extra button in the old pane (app, clipboard, recipe, bot), the menu lists that entry, and the labs' entries are checked in phases 30, 31, 49 and 51; with `typedMode` off nothing changes; `open.ts` is untouched; `launcherTraffic.ui.test.ts` passes unedited.

### 39. Footer
- Goal: the footer shows the hints for the selected row and the core `actions` hint, at most six (O9). When more than six apply, `Footer.tsx` orders them by `Hint.priority` (declared in contract 2.8) and keeps the first six; a hint with no `priority` sorts after those that have one and keeps the engine's order. The core hints are built in `useEngine.ts` with the priorities contract 2.8 gives them (`open` 10, `actions` 20, `esc` 30, `tab` 40), so with more than six it is the plug-in hints that are cut (`open`, `actions` and `esc` stay unless a plug-in sets a lower number on purpose, as contract 2.8 allows); a plug-in hint with `replaces` and no `priority` takes the priority of the core hint it replaces (bar's Tab hint takes 40). The old palette's footer is not touched.
- Files: ui/shell/src/frame/picker/Footer.tsx (new); ui/shell/src/frame/picker/Picker.tsx; ui/shell/src/frame/launcher.css; ui/shell/src/frame/picker/sheet.footer.ui.test.ts (new); ui/shell/src/frame/picker/useEngine.ts
- Depends on: 38
- Consumes: `Footer`, `Hint`
- Produces: `Footer.tsx`
- Done when: at most six hints show: given more than six, the footer draws the first six in `Hint.priority` order (contract 2.8), and `sheet.footer.ui.test.ts` checks that with seven or more hints, including that `Footer.hints` itself still holds them all (the cap is in `Footer.tsx`, not in the engine), that with seven or more hints the core `open`, `actions` and `esc` hints are still drawn, and that the core `actions` hint carries `intent {type:"menu", open:true}`, is reached by Tab, and opens the Actions menu of phase 38 for the highlighted row, and that a `replaces` hint with no `priority` sorts at the replaced core hint's number; `launcherTraffic.ui.test.ts` passes unedited.

### 40. Stepping in
- Goal: forms as steps inside the sheet (`formMode: "step"`).
- Files: ui/shell/src/frame/picker/StepView.tsx (new); ui/shell/src/frame/picker/Picker.tsx; ui/shell/src/frame/launcher.css; ui/shell/src/frame/picker/testkit.ts; ui/shell/src/frame/picker/forms.rules.ui.test.ts
- Depends on: 19, 24
- Consumes: `FormState`, `FormStep`, `confirmFocus`, `formRow`, `formTitle`
- Produces: `StepView.tsx`
- Done when: the phase 9 rule tests pass in step mode with the same wording and default focus; `launcherTraffic.ui.test.ts` passes unedited.

### 41. Opening states
- Goal: seed, place and scope arrive through `readOpenRequest`; `SheetPlacement` honoured.
- Files: ui/shell/src/frame/picker/Picker.tsx; ui/shell/src/frame/launcher.css; ui/shell/src/frame/picker/forms.refused.ui.test.ts; ui/shell/src/frame/picker/sheet.open.ui.test.ts (new)
- Depends on: 40
- Consumes: `OpenRequest`, `SheetPlacement`, `readOpenRequest`, `clearOpenRequest`
- Produces: none
- Done when: refused-case tests pass in the sheet; seed is cleared on close; `paletteFit.ts` is not touched (it holds the placeholder-fit and scroll-cue code, not window sizing, checked at `ui/shell/src/frame/paletteFit.ts`); `launcherTraffic.ui.test.ts` passes unedited.

### 42. Banners, notes and the clipboard and snippet controls
- Goal: the sheet draws what the old palette draws around the list: the Mini-is-locked banner, the notes and the extra actions of the clipboard and snippets views (`Palette.tsx:1909-1931`, `.pal-extra-actions`). They arrive through the engine's `banners` and `notes` (contract 2 and 13). The held-copies line (`heldLine(n)`, with `n` read from `clipboardHeld`, `Palette.tsx:414,1928`) shows only while clipboard history is on, in the same row as "Clear clipboard history", when there are copies or held copies (`Palette.tsx:1925-1929`); the off-banner (`Palette.tsx:1920-1923`) has no second line. This phase draws it that way.
- Files: ui/shell/src/frame/picker/Banners.tsx (new); ui/shell/src/frame/picker/Picker.tsx; ui/shell/src/frame/launcher.css; ui/shell/src/frame/picker/sheet.banners.ui.test.ts (new)
- Depends on: 40
- Consumes: `Banner`, `Note`, the engine's banners and notes
- Produces: `Banners`
- Done when: the test is pinned against the unedited `palette.clipboard.ui.test.ts` (three tests) and `palette.snippets.ui.test.ts`: the same text, the same buttons, the same clear-history and off-banner behaviour, now in the sheet, and the held-copies line shows beside "Clear clipboard history" only while history is on (never inside the off-banner); `launcherTraffic.ui.test.ts` passes unedited.

### 43. Places in the sheet
- Goal: a place (a pane, a workspace, a scope) shows as a chip in the sheet, and Esc follows O8: it steps back out of the place as `escStep` says, then clears the typed text, then closes. The engine already has the text rung on for every view except the old palette; this phase changes `useEngine.ts` in three places: `escStep` is fed the live place instead of the top place for every view except the old palette (the view that passes `legacyClose`), and the `place` rung, which Plan 1 leaves as a comment, becomes a step to `parentOf(place)` that keeps the typed text (the `step` intent with `keepText: true`), so the text rung is reached only once the place is the top. The third change is the footer's `esc` word (`footer.esc`, which Plan 1 task 18 leaves at "close"): it is fed from `escLabel` with the same live place.
- Files: ui/shell/src/frame/picker/PlaceChip.tsx (new); ui/shell/src/frame/picker/Picker.tsx; ui/shell/src/frame/launcher.css; ui/shell/src/frame/picker/sheet.places.ui.test.ts (new); ui/shell/src/frame/picker/useEngine.ts
- Depends on: 13, 24, 39, 41
- Consumes: `Place`, `chipOf`, `parentOf`, `escStep`, `escLabel`
- Produces: `PlaceChip`
- Done when: scoped, workspace and pane opens show the chip with the wording of `PLACE_LABELS`; with text typed inside a place each Esc first steps back out of the place (to its parent, or to the top), then once at the top the next Esc clears the text, and the one after closes; with the field empty and a place showing the first Esc also steps back (`sheet.places.ui.test.ts` proves it; the phase has five files already, so `useEngine.test.ts` is not edited); the sheet's footer Esc word follows `escLabel` fed the live place ("back" while an Actions menu is open, inside a place, or while a confirm step is up; "clear" with text typed at the top; otherwise "close"; contract 7.1), and `sheet.places.ui.test.ts` checks it; the chip is reachable by keyboard; `launcherTraffic.ui.test.ts` passes unedited.

### 44. Keys and accessibility in the sheet
- Goal: ↑ ↓, Return, Cmd+Return, Tab and Esc work in the sheet as the engine's `onKey` says (Esc follows the ladder of O8: close an open Actions menu, go back a form step, step back out of a place, clear the text, close), and the sheet exposes the roles a screen reader needs: combobox on the field, listbox on the list, the announced row, focus returning to where it was, and no motion with reduced motion on.
- Files: ui/shell/src/frame/picker/sheet.keys.ui.test.ts (new); ui/shell/src/frame/picker/sheet.a11y.ui.test.ts (new); ui/shell/src/frame/picker/Picker.tsx; ui/shell/src/frame/picker/ResultRows.tsx; ui/shell/src/frame/launcher.css
- Depends on: 24, 36, 38, 43
- Consumes: `KeyData`, `Intent`
- Produces: none
- Done when: both tests pass; `sheet.keys.ui.test.ts` covers Esc as O8 orders it, all five rungs (menu, form, place, text, close); the a11y test names each role and each announcement; `launcherTraffic.ui.test.ts` passes unedited.

### 45. Number keys in the sheet
- Goal: O1. Pinned apps at rest; first nine results while typing. Two numberings, as today (contract 9.4): tiles use the sheet's rule through `digitOf(ev, "tiles")` (Digit or Numpad on `code`, composing and repeat guards, no `key` fallback, `Launcher.tsx:214-219`), lists use the bar's rule through `digitOf(ev, "list")` (Digit or `key`, no Numpad, no guards, `barRows.ts:205-209`).
- Files: ui/shell/src/frame/picker/run.ts; ui/shell/src/frame/picker/useEngine.ts; ui/shell/src/frame/picker/Picker.tsx; ui/shell/src/frame/picker/sheet.digits.ui.test.ts (new)
- Depends on: 24, 44
- Consumes: `digitPick`, `EngineView`
- Produces: `digitOf`, `runNumbered` (Plan 1's Task 14 defers both to this phase because `runNumbered` needs a `RunEnv`, built in phase 24a)
- Done when: `launcherNumbers.ui.test.ts` passes unedited; the test covers both numberings; `launcherNumbers.ui.test.ts` passes without edits (decision O1); with the bar on, rest-time digits pick app tiles, which is owner decision 2 below (contract 0.1, O1, and 12.2); `launcherTraffic.ui.test.ts` passes unedited.

### 46. Rest groups: pure
- Goal: `restGroups` builds the resting list from the same input as `buildList` (contract 4.3), so the sheet at rest is data too, without the old palette's standard and extra rows (O10); it is checked against `rest.json`.
- Files: ui/shell/src/frame/picker/rankPool.ts; ui/shell/src/frame/picker/rankPool.rest.test.ts (new); ui/shell/src/frame/picker/rankPool.rest.golden.test.ts
- Depends on: 10, 35
- Consumes: `RestList`, `Pools`
- Produces: `restGroups`, `RestList`
- Done when: tests cover the resting list, the lab-off case, and the locked state; the diffs against `rest.json` are exactly the ones O10 lists (the standard rows capped at 6 per kind and the extra rows capped at 3 per kind go), and no other.
- Forced by the file cap: yes.

### 47. Rest groups in the sheet
- Goal: with `typedMode` on, the sheet draws `restGroups` through `RestGroups.tsx` at rest; with it off the sheet shows Pinned, Recent and All apps as today.
- Files: ui/shell/src/frame/picker/RestGroups.tsx (new); ui/shell/src/frame/picker/Picker.tsx; ui/shell/src/frame/launcher.css; ui/shell/src/frame/picker/sheet.rest.ui.test.ts (new); ui/shell/src/frame/picker/testkit.ts
- Depends on: 46
- Consumes: `restGroups`, `RestList`
- Produces: `RestGroups.tsx`
- Done when: at rest the sheet shows Pinned, Recent and All apps as today with `typedMode` off; with it on, it shows `restGroups`; `launcherTraffic.ui.test.ts` passes unedited.
- Forced by the file cap: yes.

### 48. The sheet as the floating window
- Goal: the floating window (`standalone`) mounts the sheet: `Picker` takes one prop `standalone?: boolean`, passed on as `useEngine({standalone, formMode})`. Standalone means no `useOverlayHold`, input locked while `session.locked`, payload dispatch as `Palette.tsx:362,404` does today, and a static sheet of 100vw by 100dvh (a `.lc-panel.standalone` rule in `launcher.css` equal to `.palette.standalone`, `palette.css:1-12`).
- Files: ui/shell/src/frame/picker/Picker.tsx; ui/shell/src/frame/launcher.css; ui/shell/src/frame/picker/testkit.ts; ui/shell/src/frame/picker/sheet.standalone.ui.test.ts (new)
- Depends on: 41, 47
- Consumes: `EngineProps`
- Produces: `Picker` `standalone` prop
- Done when: the test covers the prop, locked input, payload dispatch, no hold, and a fresh mount per show; `launcherTraffic.ui.test.ts` passes unedited.

## Plan 3: labs and test ports

Each lab phase also shrinks `PENDING` and adds its sheet case. A view owns the stylesheet of every class it draws (contract closing list a 45); phases 54-58 give the views that drew `pal-*` classes from `styles.css` their own sheets, with a guard test. Ported tests call `mountPicker()` only, so one suite runs against both views.

### 49. copycall plug-in: logic
- Goal: the pasted-call rows (`pasteCall`, `pastedControl`) become the `copycall` plug-in's list edits, loaded only with `labCopyCall` on.
- Files: ui/shell/src/frame/picker/plugins/copycall.ts (new); ui/shell/src/frame/picker/registry.ts; ui/shell/src/frame/Palette.tsx; ui/shell/src/frame/picker/plugins/copycall.test.ts (new)
- Depends on: 33
- Consumes: `PickerPlugin`, `RunEnv`, `PerformArg`
- Produces: `plugins/copycall.ts` (id `copycall`)
- Done when: `pasteCall` and `pastedControl` tests pass; no chunk with `labCopyCall` off. `copycall.test.ts` shows `actions` with Copy as call, Run it from a terminal, and Run it on the button (`{do:"plugin", plugin:"copycall", name:"perform", arg}`).

### 50. copycall plug-in: view
- Goal: the pasted rows' view moves into `copycallView.tsx`. The pasted note (`PastedNote`) is drawn in `copycall`'s `form` slot (contract 8), not in `row`.
- Files: ui/shell/src/frame/picker/plugins/copycallView.tsx (new); ui/shell/src/frame/picker/plugins/copycall.ts; ui/shell/src/frame/picker/registry.ts; ui/shell/src/frame/Palette.tsx; ui/shell/src/frame/picker/plugins/copycall.test.ts
- Depends on: 49
- Consumes: `PluginViewProps`
- Produces: `plugins/copycallView.tsx`
- Done when: the pasted-row tests (dash, hand, perform) still pass in the old palette; the copycall view imports `call.css` itself.

### 51. recall plug-in: logic
- Goal: recall's list edits and clue offers become the `recall` plug-in, loaded only with `labRecall` on.
- Files: ui/shell/src/frame/picker/plugins/recall.ts (new); ui/shell/src/frame/picker/registry.ts; ui/shell/src/frame/Palette.tsx; ui/shell/src/frame/picker/plugins/recall.test.ts (new)
- Depends on: 33
- Consumes: `PickerPlugin`, `ListEdit`
- Produces: `plugins/recall.ts` (id `recall`)
- Done when: recall tests pass in the old palette with `labRecall` on. `recall.test.ts` shows `actions` with Not it or Take back (by the marks in `snap`), Forget, and Narrow, for the rows that offer them.

### 52. recall plug-in: view and styles
- Goal:  The view does not add a stylesheet: `frame/recallClue.css` already exists (imported by `RecallClue.tsx:64`) and line 33 (`.palette:has(.rcl) .pal-foot`) gets the sheet's footer twin.
- Files: ui/shell/src/frame/picker/plugins/recallView.tsx (new); ui/shell/src/frame/picker/plugins/recall.ts; ui/shell/src/frame/Palette.tsx; ui/shell/src/frame/picker/plugins/recall.test.ts; ui/shell/src/frame/recallClue.css
- Depends on: 51
- Consumes: `PluginViewProps`
- Produces: `plugins/recallView.tsx`
- Done when: recall clue renders from the plug-in; line 33 of `recallClue.css` hides the sheet's footer under `.rcl` as it hides the palette's.
- Forced by the file cap: yes.

### 53. intenttile plug-in
- Goal: the intent tile becomes the `intenttile` plug-in, loaded only with `labIntentTile` on.
- Files: ui/shell/src/frame/picker/plugins/intenttile.ts (new); ui/shell/src/frame/picker/registry.ts; ui/shell/src/frame/Palette.tsx; ui/shell/src/frame/picker/plugins/intenttile.test.ts (new)
- Depends on: 33
- Consumes: `PickerPlugin`, `Intent`
- Produces: `plugins/intenttile.ts` (id `intenttile`)
- Done when: intent tile tests pass; no chunk with `labIntentTile` off.

### 54. Style ownership: the snippet editor
- Goal: `SnippetFill.tsx` draws `pal-*` classes whose rules live in the `.pal-*` block of `styles.css`, which phase 101 drops. A view owns the stylesheet of every class it draws, so the rules it needs are copied (not cut: the old palette still draws that block until phase 101) to `snippetFill.css` and `SnippetFill.tsx` imports it. A guard test lists every `pal-*` class used outside `Palette.tsx` and requires a stylesheet next to it, with an allowlist of the ones not yet ported (the next phases shrink it).
- Files: ui/shell/src/frame/palette/SnippetFill.tsx; ui/shell/src/frame/palette/snippetFill.css (new); ui/shell/src/frame/picker/stylesOwned.test.ts (new)
- Depends on: 40, 53
- Consumes: `SnippetFill.tsx`
- Produces: `stylesOwned.test.ts`, `snippetFill.css`
- Done when: the snippet editor looks as before in the old palette and in the sheet (`palette.snippets.ui.test.ts` passes unedited); the guard fails when a `pal-*` class is drawn outside `Palette.tsx` with no stylesheet and no allowlist entry; the allowlist names `recallPaletteForget`, `recallPaletteNotIt`, `SayItBar` and `TeamFramePreview`.
- Read first: contract closing list a 45

### 55. Style ownership: the recall palette views
- Goal: `recallPaletteForget.tsx` and `recallPaletteNotIt.tsx` (both in `frame/`) draw `pal-*` classes. Their rules are copied to a new `recallPalette.css` that both import (the rule at `recallClue.css:85`, `.pal-recall-forget`, stays where it is).
- Files: ui/shell/src/frame/recallPaletteForget.tsx; ui/shell/src/frame/recallPaletteNotIt.tsx; ui/shell/src/frame/recallPalette.css (new); ui/shell/src/frame/picker/stylesOwned.test.ts
- Depends on: 52, 54
- Consumes: `stylesOwned.test.ts`
- Produces: `recallPalette.css`
- Done when: the recall forget and not-it tests pass unedited; the guard's allowlist loses the two names.

### 56. sayit plug-in
- Goal: the say-it entry points become the `sayit` plug-in, loaded only with `labSayIt` on.
- Files: ui/shell/src/frame/picker/plugins/sayit.ts (new); ui/shell/src/frame/picker/plugins/sayitView.tsx (new); ui/shell/src/frame/picker/registry.ts; ui/shell/src/frame/Palette.tsx; ui/shell/src/frame/picker/plugins/sayit.test.ts (new)
- Depends on: 33
- Consumes: `PickerPlugin`, `PluginViewProps`
- Produces: `plugins/sayit.ts` (id `sayit`)
- Done when: say-it tests pass; no chunk with `labSayIt` off.

### 57. SayItBar selector
- Goal: `SayItBar.tsx:28` matches `.palette.si` and its markup draws `pal-*` classes (`SayItBar.tsx:129`); make it match the plug-in's view too, and copy the `pal-*` rules it needs (`sayIt.css:1` says it wears the bar's shape) into a new `sayItBar.css` that `SayItBar.tsx` imports.
- Files: ui/shell/src/frame/SayItBar.tsx; ui/shell/src/frame/picker/plugins/sayitView.tsx; ui/shell/src/frame/sayIt.ui.test.ts; ui/shell/src/frame/sayItBar.css (new); ui/shell/src/frame/picker/stylesOwned.test.ts
- Depends on: 55, 56
- Consumes: none
- Produces: none
- Done when: the say-it bar works on the old palette and on the sheet; `sayIt.ui.test.ts` passes; the guard's allowlist loses `SayItBar`.

### 58. Style ownership: the team frame preview
- Goal: `TeamFramePreview.tsx` draws `pal-*` classes; its rules are copied to `teamFramePreview.css`, which it imports.
- Files: ui/shell/src/frame/TeamFramePreview.tsx; ui/shell/src/frame/teamFramePreview.css (new); ui/shell/src/frame/picker/stylesOwned.test.ts
- Depends on: 55
- Consumes: `stylesOwned.test.ts`
- Produces: `teamFramePreview.css`
- Done when: `teamFrameReserve.ui.test.ts` passes unedited; the guard's allowlist is empty.

### 59. The theme pack's palette keys
- Goal: `state/packStyle.ts:21-22` maps the pack components `palette` and `palette-item` to `.palette` and `.palette .pal-item`. After the cut-over the sheet is the only view, so both keys take the sheet's selectors as well (`.lc-panel` and the sheet's row class). The old selectors stay until phase 99. `themePack.ts` is read for any other hard-coded palette selector; it names none that this phase must change, or the phase lists it.
- Files: ui/shell/src/state/packStyle.ts; ui/shell/src/state/packStyle.test.ts
- Depends on: 24
- Consumes: none
- Produces: none
- Done when: a pack that styles `palette` or `palette-item` restyles the sheet's panel and rows, and still restyles the old palette; `packStyle.test.ts` covers both.

### 60. Guard: no lab in the base
- Goal: a test that fails when a lab module enters the sheet's static import graph.
- Files: ui/shell/src/frame/picker/noLabsInBase.test.ts (new); ui/shell/src/frame/picker/registry.test.ts
- Depends on: 31-33, 50, 52, 53, 57, 58
- Consumes: `ENTRIES`, `ensurePlugins`
- Produces: none
- Done when: with every switch off, no lab module is imported by the sheet's static graph; `cairn` stays a flag in `buildItems`, `link` and skills stay core.

### 61. Port the first 13 recall tests
- Goal: `testkit.ts` gains `pressRowAction(label)` on the `mountPicker` result: in the palette view it presses the pane button with that text, in the sheet it opens Actions on the selected row and chooses the entry with that label, so ported tests that press a pane button keep their assertions. Each test below calls `mountPicker()` with no view argument, so the helper's env `PICKER_VIEW` (`palette` or `sheet`; `palette` until phase 84) decides which view it runs against, with the labs it needs switched on. A test that is sheet-only calls `mountPicker({view:"sheet"})`. Behaviour the sheet changes on purpose is named in the test, not hidden.
- Files: ui/shell/src/frame/palette.recall.ui.test.ts; ui/shell/src/frame/palette.recallBeside.ui.test.ts; ui/shell/src/frame/palette.recallBesideSure.ui.test.ts; ui/shell/src/frame/palette.recallClueNotIt.ui.test.ts; ui/shell/src/frame/palette.recallForget.ui.test.ts; ui/shell/src/frame/palette.recallForgetThing.ui.test.ts; ui/shell/src/frame/palette.recallHere.ui.test.ts; ui/shell/src/frame/palette.recallName.ui.test.ts; ui/shell/src/frame/palette.recallNameWord.ui.test.ts; ui/shell/src/frame/palette.recallNotIt.ui.test.ts; ui/shell/src/frame/palette.recallPaletteForget.ui.test.ts; ui/shell/src/frame/palette.recallSketch.ui.test.ts; ui/shell/src/frame/palette.recallSketchPlaces.ui.test.ts; ui/shell/src/frame/picker/testkit.ts
- Depends on: 24a, 37, 38, 47, 52, 55, 60
- Consumes: `mountPicker`
- Produces: `pressRowAction`
- Done when: the tests pass with `PICKER_VIEW=palette` and with `PICKER_VIEW=sheet`; `pressRowAction(label)` works in both views; no assertion was loosened to pass; `launcherNumbers.ui.test.ts` is not edited.

### 62. Port the other 12 recall tests
- Goal: each test below calls `mountPicker()` with no view argument, so the helper's env `PICKER_VIEW` (`palette` or `sheet`; `palette` until phase 84) decides which view it runs against, with the labs it needs switched on. A test that is sheet-only calls `mountPicker({view:"sheet"})`. Behaviour the sheet changes on purpose is named in the test, not hidden.
- Files: ui/shell/src/frame/palette.recallTakeBack.ui.test.ts; ui/shell/src/frame/palette.recallThingNotItKept.ui.test.ts; ui/shell/src/frame/palette.recallTypedLoosen.ui.test.ts; ui/shell/src/frame/palette.recallTypedNotIt.ui.test.ts; ui/shell/src/frame/palette.recallTypedThingNotIt.ui.test.ts; ui/shell/src/frame/palette.recallTypedUndo.ui.test.ts; ui/shell/src/frame/palette.recallTypedWord.ui.test.ts; ui/shell/src/frame/palette.recallCheck.ui.test.ts; ui/shell/src/frame/palette.recallWho.ui.test.ts; ui/shell/src/frame/palette.recallWhy.ui.test.ts; ui/shell/src/frame/palette.recallWorkspace.ui.test.ts; ui/shell/src/frame/palette.recallWorkspaceClue.ui.test.ts
- Depends on: 24a, 37, 38, 47, 52, 55, 60, 61
- Consumes: `mountPicker`, `pressRowAction`
- Produces: none
- Done when: the tests pass with `PICKER_VIEW=palette` and with `PICKER_VIEW=sheet`; no assertion was loosened to pass; `launcherNumbers.ui.test.ts` is not edited.
- Forced by the file cap: yes.

### 66. Port the first 15 bar tests
- Goal: each test below calls `mountPicker()` with no view argument, so the helper's env `PICKER_VIEW` (`palette` or `sheet`; `palette` until phase 84) decides which view it runs against, with the labs it needs switched on. A test that is sheet-only calls `mountPicker({view:"sheet"})`. Behaviour the sheet changes on purpose is named in the test, not hidden.
- Files: ui/shell/src/frame/palette.appPreview.ui.test.ts; ui/shell/src/frame/palette.bar.ui.test.ts; ui/shell/src/frame/palette.confirms.ui.test.ts; ui/shell/src/frame/palette.flows.ui.test.ts; ui/shell/src/frame/palette.keyHint.ui.test.ts; ui/shell/src/frame/palette.lens.ui.test.ts; ui/shell/src/frame/palette.paneFill.ui.test.ts; ui/shell/src/frame/palette.paneFillAnchor.ui.test.ts; ui/shell/src/frame/palette.panePreview.ui.test.ts; ui/shell/src/frame/palette.preview.ui.test.ts; ui/shell/src/frame/palette.why.ui.test.ts; ui/shell/src/frame/palette.words.ui.test.ts; ui/shell/src/frame/palette.wordsBoth.ui.test.ts; ui/shell/src/frame/palette.wordsNumbers.ui.test.ts; ui/shell/src/frame/restoreAsk.ui.test.ts
- Depends on: 24a, 34, 37, 38, 47, 60
- Consumes: `mountPicker`, `pressRowAction`
- Produces: none
- Done when: the tests pass with `PICKER_VIEW=palette` and with `PICKER_VIEW=sheet`; no assertion was loosened to pass; `launcherNumbers.ui.test.ts` is not edited.
- Forced by the file cap: yes.

### 67. Port the last 2 bar tests, the kin tests and the copycall tests
- Goal: each test below calls `mountPicker()` with no view argument, so the helper's env `PICKER_VIEW` (`palette` or `sheet`; `palette` until phase 84) decides which view it runs against, with the labs it needs switched on. A test that is sheet-only calls `mountPicker({view:"sheet"})`. Behaviour the sheet changes on purpose is named in the test, not hidden.
- Files: ui/shell/src/frame/palette.answers.ui.test.ts; ui/shell/src/frame/palette.undo.ui.test.ts; ui/shell/src/frame/sidebar/rooms.kinA11yPass.ui.test.ts; ui/shell/src/frame/sidebar/rooms.kinFoundFocusPalette.ui.test.ts; ui/shell/src/frame/sidebar/rooms.kinPaletteAudit.ui.test.ts; ui/shell/src/frame/sidebar/rooms.kinPaletteMore.ui.test.ts; ui/shell/src/frame/sidebar/rooms.kinPaletteThere.ui.test.ts; ui/shell/src/frame/sidebar/rooms.kinPaletteWindow.ui.test.ts; ui/shell/src/frame/callOpen.ui.test.ts; ui/shell/src/frame/palette.copycall.ui.test.ts; ui/shell/src/frame/palette.pasteCall.ui.test.ts; ui/shell/src/frame/pastedDash.ui.test.ts; ui/shell/src/frame/pastedHand.ui.test.ts; ui/shell/src/frame/pastedPerform.ui.test.ts
- Depends on: 24a, 33, 34, 37, 38, 47, 50, 60, 66
- Consumes: `mountPicker`, `pressRowAction`
- Produces: none
- Done when: the tests pass with `PICKER_VIEW=palette` and with `PICKER_VIEW=sheet`; no assertion was loosened to pass; `launcherNumbers.ui.test.ts` is not edited.
- Forced by the file cap: yes.

### 73. Port the first 15 core tests
- Goal: each test below calls `mountPicker()` with no view argument, so the helper's env `PICKER_VIEW` (`palette` or `sheet`; `palette` until phase 84) decides which view it runs against, with the labs it needs switched on. A test that is sheet-only calls `mountPicker({view:"sheet"})`. Behaviour the sheet changes on purpose is named in the test, not hidden.
- Files: ui/shell/src/frame/appMenusFold.ui.test.ts; ui/shell/src/frame/computerOnlyBar.ui.test.ts; ui/shell/src/frame/palette.actionSource.ui.test.ts; ui/shell/src/frame/palette.actions.ui.test.ts; ui/shell/src/frame/palette.anchor.ui.test.ts; ui/shell/src/frame/palette.clipboard.ui.test.ts; ui/shell/src/frame/palette.keyboard.ui.test.ts; ui/shell/src/frame/palette.link.ui.test.ts; ui/shell/src/frame/palette.longPaste.ui.test.ts; ui/shell/src/frame/palette.omni.ui.test.ts; ui/shell/src/frame/palette.scoped.ui.test.ts; ui/shell/src/frame/palette.settingsSections.ui.test.ts; ui/shell/src/frame/palette.snippets.ui.test.ts; ui/shell/src/frame/palette.ui.test.ts; ui/shell/src/frame/palette.unlisted.ui.test.ts
- Depends on: 24a, 37, 38, 42-44, 47, 60
- Consumes: `mountPicker`, `pressRowAction`
- Produces: none
- Done when: the tests pass with `PICKER_VIEW=palette` and with `PICKER_VIEW=sheet`; no assertion was loosened to pass; `launcherNumbers.ui.test.ts` is not edited.
- Forced by the file cap: yes.

### 74. Port the last 3 core tests and the other tests
- Goal: each test below calls `mountPicker()` with no view argument, so the helper's env `PICKER_VIEW` (`palette` or `sheet`; `palette` until phase 84) decides which view it runs against, with the labs it needs switched on. A test that is sheet-only calls `mountPicker({view:"sheet"})`. Behaviour the sheet changes on purpose is named in the test, not hidden.
- Files: ui/shell/src/frame/palette.workspace.ui.test.ts; ui/shell/src/frame/paletteModK.ui.test.ts; ui/shell/src/frame/shortcutsSheet.ui.test.ts; ui/shell/src/frame/sidebarReach.ui.test.ts; ui/shell/src/frame/teamFrameReserve.ui.test.ts; ui/shell/src/pages/tests/shellLive.ui.test.ts
- Depends on: 42-44, 47, 60, 73
- Consumes: `mountPicker`
- Produces: none
- Done when: the tests pass with `PICKER_VIEW=palette` and with `PICKER_VIEW=sheet`; no assertion was loosened to pass; `launcherNumbers.ui.test.ts` is not edited.
- Forced by the file cap: yes.

## Plan 4: cut-over, deletion, removal of the switches

Phases 78-83 make the cut-over a small change and each leaves the old palette on Cmd+K. Phase 84 is the one cut-over. Deleting `Palette.tsx` and the old tests follows in batches within the cap.

### 78. Openers use openPicker, part 1
- Goal:  Writers that carry a seed, scope or place move to `openPicker`: `openWorkspaceSearch` (`store.ts:165-169`) and `commands.ts:204` (contract 12.2 'Seed'). Plain open and toggle writers are not touched here. `store.ts` is 2,498 lines and `commands.ts` 560: each gets a one-for-one swap of a few lines, not a restructure (owner decision 4 below; the contract does not list it).
- Files: ui/shell/src/state/store.ts; ui/shell/src/frame/commands.ts; ui/shell/src/frame/picker/openers.test.ts
- Depends on: 17, 74
- Consumes: `openPicker`
- Produces: none
- Done when: `openWorkspaceSearch` (`store.ts:165`) and the commands openers call `openPicker`; the ledger count drops by the same number; no import cycle.

### 79. Openers use openPicker, part 2
- Goal:  Writers that carry text or a place: `callOpen.ts:63`, `sayItRun.ts:100-101`, `nativeAppMenu.ts:113-116`.
- Files: ui/shell/src/frame/callOpen.ts; ui/shell/src/frame/sayItRun.ts; ui/shell/src/state/nativeAppMenu.ts; ui/shell/src/frame/picker/openers.test.ts
- Depends on: 78
- Consumes: `openPicker`
- Produces: none
- Done when: the ledger lists no direct writer of `paletteOpen` outside `open.ts`, except those named for phase 84.
- Forced by the file cap: yes.

### 80. Cmd+K sites call pressOpenKey
- Goal: the Cmd+K sites call `pressOpenKey`: `Frame.tsx:139` and `commands.ts:142` (`togglePalette`), and `PhoneShell.tsx:176` becomes `openPicker()`. The press still closes on a second press, as the old palette does today (`SECOND_PRESS_OPENS_ACTIONS` stays false until the cut-over, phase 84; O6). `barPanes.ts:60-68` (`windowBarKey`) writes `paletteOpen` directly and needs no edit; the new test pins that a second Cmd+Shift+K still closes. `Frame.tsx` is 603 lines and `commands.ts` 560: one-for-one swaps (owner decision 4 below; the contract does not list it).
- Files: ui/shell/src/frame/commands.ts; ui/shell/src/frame/Frame.tsx; ui/shell/src/frame/picker/pressOpenKey.test.ts (new); ui/shell/src/frame/PhoneShell.tsx
- Depends on: 79
- Consumes: `pressOpenKey`, `SECOND_PRESS_OPENS_ACTIONS`, `actionsRequest`
- Produces: none
- Done when: `pressOpenKey.test.ts` covers open, close, the second press (it reads `SECOND_PRESS_OPENS_ACTIONS` from `open.ts` and expects closing while it is false and a rise of `actionsRequest` when it is true, so phase 84's flip leaves the test as it is; it does not use `pressOpenKeyWith`), and Cmd+Shift+K closing on a second press; every old palette test that presses Cmd+K passes unedited.

### 81. Mount points ready
- Goal:  The floating window's mount (`main.tsx`) gets the sheet with `standalone` as a dynamic import behind `typedMode`; nothing changes while the switch is off.
- Files: ui/shell/src/App.tsx; ui/shell/src/main.tsx; ui/shell/src/frame/FrameOverlays.tsx; ui/shell/src/palettePrefetch.ui.test.ts; ui/shell/src/standalone.mount.ui.test.ts (new)
- Depends on: 48, 80
- Consumes: `prefetchPlugins`
- Produces: none
- Done when: prefetch and mounts read `typedMode`; with it off nothing changes.

### 82. One open signal: model and menus
- Goal: `launcherModel.ts` and `menusCore.ts` take the one open signal: `createLauncherState(storage, open?)` accepts `paletteOpen`, so `launcherOpen` folds into it.
- Files: ui/shell/src/state/launcherModel.ts; ui/shell/src/state/launcherModel.test.ts; ui/shell/src/state/menusCore.ts; ui/shell/src/state/menusCore.test.ts
- Depends on: 80
- Consumes: `createLauncherState`
- Produces: `createLauncherState(storage, open?)` (`launcherModel.ts:212`)
- Done when: with `open` omitted, behaviour is as today; `paletteClosedOnly` accepts index 3.

### 83. Dual selectors and occlusion
- Goal:  `native.css` (lines 12, 72, 82) names `.palette` and has no `.lc-panel` today (checked by search), so the sheet's look does not change and the old rules are removed in phase 98. `occlusion.ts` (530 lines) is edited only if a test shows `.lc-panel` and `.lc-scrim` must join `OVERLAY_BOX_SELECTOR` (`occlusion.ts:246`) and `OVERLAY_MODAL_SELECTOR` (`:248`).
- Files: ui/shell/src/frame/palette/insert.ts; ui/shell/src/frame/palette/insert.test.ts; ui/shell/src/frame/FirstHint.tsx; ui/shell/src/state/occlusion.ts
- Depends on: 80
- Consumes: none
- Produces: none
- Done when: `insert.ts:23` and `FirstHint.tsx:20` match both the old palette and the sheet; `occlusion.ts` selectors gain `.lc-panel` and `.lc-scrim`.

### 84. The cut-over
- Goal: Cmd+K opens the sheet, and a second Cmd+K opens Actions (O6: `SECOND_PRESS_OPENS_ACTIONS` becomes true, one line in `open.ts`); `paletteOpen` is the one open signal; `typedMode` defaults to on; `testkit.ts` mounts the sheet.
- Files: ui/shell/src/frame/picker/open.ts; ui/shell/src/state/launcher.ts; ui/shell/src/frame/picker/testkit.ts; ui/shell/src/frame/FrameOverlays.tsx; ui/shell/src/frame/picker/openers.test.ts
- Depends on: 34, 37, 38, 39, 47, 48, 59, 60, 74, 78-83
- Consumes: `typedMode`, `pressOpenKey`, `openPicker`, `SECOND_PRESS_OPENS_ACTIONS`
- Produces: none
- Done when: every `paletteOpen.value = true` writer and every `openLauncher` caller opens the one sheet; `ui/shell/src/frame/browserKeys.test.ts` passes; `window.__MINI_SHELL__.paletteDispatch` works; the shell rank bench (`shell_rank`) and the vite chunk warning (`vite.config.ts:128`) are checked; a second Cmd+K with the sheet open opens Actions for the highlighted row (O6; `pressOpenKey.test.ts` from phase 80 now takes its `true` branch and `open.test.ts` is not edited); from here everyone gets the sheet's Esc ladder (O8), its footer of at most six hints (O9), and no always-visible detail pane (O7); at empty text the old palette's standard and extra rows are gone (O10); the behaviour changes in contract 12.2 that no owner decision settles are on the owner's list below.

### 85. Menus: one open token
- Goal: `menus.ts` and `menusCore.ts` drop the separate `launcherOpen` token now that the sheet answers to `paletteOpen`.
- Files: ui/shell/src/state/menus.ts; ui/shell/src/state/menusCore.ts; ui/shell/src/state/menusCore.test.ts
- Depends on: 84
- Consumes: none
- Produces: none
- Done when: `navigationKey` (`menus.ts:20`) loses the `launcherOpen` token; `menusCore.test.ts:113-116` drop one field.

### 86. Tools repoint, batch 1
- Goal: replace the Mini palette's selectors (`.palette`, `.pal-*`) in these files with the sheet's, skipping a file that has no Mini palette selector (say which in the hand-over). The tools come from the list in `SP/review2/tools_hits.txt`; `tools/site-web/scripts/palette.test.mjs` is the likely false positive.
- Files: tools/content-shots.mjs; tools/e2e/builder.e2e.mjs; tools/e2e/canvas-features.e2e.mjs; tools/e2e/labs-core-1.e2e.mjs; tools/e2e/labs-core-2/cairn.mjs
- Depends on: 84
- Consumes: none
- Produces: none
- Done when: the file's own check or the visual gate passes if it can run; otherwise the hand-over says it was not run.

### 87. Tools repoint, batch 2
- Goal: replace the Mini palette's selectors (`.palette`, `.pal-*`) in these files with the sheet's, skipping a file that has no Mini palette selector (say which in the hand-over). The tools come from the list in `SP/review2/tools_hits.txt`; `tools/site-web/scripts/palette.test.mjs` is the likely false positive.
- Files: tools/e2e/labs-core-2/copycall.mjs; tools/e2e/labs-core-2/hyper.mjs; tools/e2e/labs-core-2/mise.mjs; tools/e2e/labs-core-2/pair.mjs; tools/e2e/labs-core-2/receipt.mjs
- Depends on: 84, 86
- Consumes: none
- Produces: none
- Done when: the file's own check or the visual gate passes if it can run; otherwise the hand-over says it was not run.
- Forced by the file cap: yes.

### 88. Tools repoint, batch 3
- Goal: replace the Mini palette's selectors (`.palette`, `.pal-*`) in these files with the sheet's, skipping a file that has no Mini palette selector (say which in the hand-over). The tools come from the list in `SP/review2/tools_hits.txt`; `tools/site-web/scripts/palette.test.mjs` is the likely false positive.
- Files: tools/e2e/labs-core-3.e2e.mjs; tools/e2e/labs-core-4.e2e.mjs; tools/e2e/labs-core-5.e2e.mjs; tools/e2e/labs-glide-frame.e2e.mjs; tools/e2e/labs-pr106.e2e.mjs
- Depends on: 84, 87
- Consumes: none
- Produces: none
- Done when: the file's own check or the visual gate passes if it can run; otherwise the hand-over says it was not run.
- Forced by the file cap: yes.

### 89. Tools repoint, batch 4
- Goal: replace the Mini palette's selectors (`.palette`, `.pal-*`) in these files with the sheet's, skipping a file that has no Mini palette selector (say which in the hand-over). The tools come from the list in `SP/review2/tools_hits.txt`; `tools/site-web/scripts/palette.test.mjs` is the likely false positive.
- Files: tools/e2e/labs-pr122.e2e.mjs; tools/e2e/labs-pr132.e2e.mjs; tools/e2e/labs-pr166/shell.mjs; tools/e2e/labs-round12-b.e2e.mjs; tools/e2e/labs-round15-a.e2e.mjs
- Depends on: 84, 88
- Consumes: none
- Produces: none
- Done when: the file's own check or the visual gate passes if it can run; otherwise the hand-over says it was not run.
- Forced by the file cap: yes.

### 90. Tools repoint, batch 5
- Goal: replace the Mini palette's selectors (`.palette`, `.pal-*`) in these files with the sheet's, skipping a file that has no Mini palette selector (say which in the hand-over). The tools come from the list in `SP/review2/tools_hits.txt`; `tools/site-web/scripts/palette.test.mjs` is the likely false positive.
- Files: tools/e2e/labs-round15-b.e2e.mjs; tools/e2e/labs-round24.e2e.mjs; tools/e2e/labs-round25-b.e2e.mjs; tools/e2e/labs-round26-a.e2e.mjs; tools/e2e/labs-round26-b.e2e.mjs
- Depends on: 84, 89
- Consumes: none
- Produces: none
- Done when: the file's own check or the visual gate passes if it can run; otherwise the hand-over says it was not run.
- Forced by the file cap: yes.

### 91. Tools repoint, batch 6
- Goal: replace the Mini palette's selectors (`.palette`, `.pal-*`) in these files with the sheet's, skipping a file that has no Mini palette selector (say which in the hand-over). The tools come from the list in `SP/review2/tools_hits.txt`; `tools/site-web/scripts/palette.test.mjs` is the likely false positive.
- Files: tools/e2e/labs-round27-a.e2e.mjs; tools/shell-shots.mjs; tools/site-web/scripts/palette.test.mjs; tools/ui-audit.mjs; tools/visual-gate/lib/driver.mjs
- Depends on: 84, 90
- Consumes: none
- Produces: none
- Done when: the file's own check or the visual gate passes if it can run; otherwise the hand-over says it was not run.
- Forced by the file cap: yes.

### 92. Tools repoint, batch 7
- Goal: replace the Mini palette's selectors (`.palette`, `.pal-*`) in these files with the sheet's, skipping a file that has no Mini palette selector (say which in the hand-over). `tools/visual-gate/judgements.json` line 8 (`^no-scheme-response .*pal-item`) and `ui/shell/src/frame/density.browser.mjs` lines 11 and 33 are in this batch. The tools come from the list in `SP/review2/tools_hits.txt`; `tools/site-web/scripts/palette.test.mjs` is the likely false positive.
- Files: tools/visual-gate/manifest.json; tools/visual-gate/report.mjs; tools/visual-gate/run.mjs; tools/visual-gate/judgements.json; ui/shell/src/frame/density.browser.mjs
- Depends on: 84, 91
- Consumes: none
- Produces: none
- Done when: the file's own check or the visual gate passes if it can run; otherwise the hand-over says it was not run.
- Forced by the file cap: yes.

### 93. Stop importing Palette, part 1
- Goal: `App.tsx`, `main.tsx`, `testkit.ts` and the golden test stop importing `Palette.tsx`.
- Files: ui/shell/src/App.tsx; ui/shell/src/main.tsx; ui/shell/src/frame/picker/testkit.ts; ui/shell/src/frame/picker/rankPool.golden.test.ts
- Depends on: 84
- Consumes: none
- Produces: none
- Done when: these no longer import `Palette.tsx`; the golden test keeps `legacyBuildList` (it lives in the fixtures file).

### 94. Stop importing Palette, part 2
- Goal: `leadTile.surfaces.browser.mjs` and `frames.browser.mjs` stop importing `Palette.tsx` (`PalettePins.tsx` was repointed in phase 3).
- Files: ui/shell/src/frame/leadTile.surfaces.browser.mjs; ui/shell/src/frame/frames/frames.browser.mjs
- Depends on: 93
- Consumes: none
- Produces: none
- Done when: `grep -rn "frame/Palette\"" ui tools` finds nothing outside `Palette.tsx`.
- Forced by the file cap: yes.

### 95. Clear dead rules from styles.css
- Goal: cleanup only before `styles.css` (943 lines) is edited for real: remove rules and tokens nothing refers to, with no change to what is drawn. `tools/lint-style-baseline.json` is a second file only if a style count falls (`pnpm lint:style --update` locks it in).
- Files: ui/shell/src/styles.css
- Depends on: 94
- Consumes: none
- Produces: none
- Done when: type-check, lint, style lint and the shell tests are green; the diff removes lines only.

### 96. CSS fallout, part 1
- Goal: the tests and styles that name the palette's classes read the sheet's instead: `paletteFit.test.ts`, `density.ui.test.ts`, `palette.incomplete.ui.test.ts` and `styles.css`.
- Files: ui/shell/src/frame/paletteFit.test.ts; ui/shell/src/frame/density.ui.test.ts; ui/shell/src/frame/palette.incomplete.ui.test.ts; ui/shell/src/styles.css
- Depends on: 95
- Consumes: none
- Produces: none
- Done when: these read the sheet's classes.

### 97. CSS fallout, part 2
- Goal: the audit and token tests (`popups.audit.test.ts`, `scrimTokens.test.ts`, `radiusGrammar.test.ts`) and `occlusion.ts` stop naming the palette.
- Files: ui/shell/src/frame/popups.audit.test.ts; ui/shell/src/state/occlusion.ts; ui/shell/src/frame/scrimTokens.test.ts; ui/shell/src/radiusGrammar.test.ts
- Depends on: 96
- Consumes: none
- Produces: none
- Done when: the audit and token tests have no `.pal-` or `palette.css` entry.
- Forced by the file cap: yes.

### 98. CSS fallout, part 3
- Goal: remove the old palette's selectors from `motion.css` and `native.css` (`native.css:12, 72, 82` name `.palette`; the sheet has its own look and takes none of them).
- Files: ui/shell/src/motion.css; ui/shell/src/frame/native.css
- Depends on: 97
- Consumes: none
- Produces: none
- Done when: no stale selector in either file; `pnpm lint:style` shows no rise.
- Forced by the file cap: yes.

### 99. Delete Palette.tsx and palette.css
- Goal: delete `Palette.tsx` and `palette.css`, the last files of the old palette, and their stale style-baseline entries.
- Files: ui/shell/src/frame/Palette.tsx; ui/shell/src/frame/palette.css; tools/lint-style-baseline.json
- Depends on: 98
- Consumes: none
- Produces: none
- Done when: type-check, lint, tests green; no import of either; the stale entries for `Palette.tsx` (line 481) and `palette.css` (lines 597 and 637) are removed from `tools/lint-style-baseline.json`; `tools/lint-baseline.json` is a further file only if `pnpm lint` reports a fall.

### 99a. Remove the temporary run names (inserted)
- Goal: delete `CoreEnv`, `CORE_KINDS`, `runCore` and `runIdRow` from `run.ts`, and the second copy of `commandQuestion`/`commandAsks` (the old palette's copy goes with `Palette.tsx` in phase 99). Nothing else may import them.
- Files: ui/shell/src/frame/picker/run.ts; ui/shell/src/frame/picker/run.test.ts; ui/shell/src/frame/picker/run.command.test.ts; ui/shell/src/frame/picker/run.golden.test.ts (the files that name them when the phase starts, found by search; at most five)
- Depends on: 99
- Consumes: none
- Produces: none
- Done when: a search finds none of the four names and a single `commandQuestion`/`commandAsks`; type-check, lint and the shell tests are green; `tools/lint-baseline.json` is a further file only if `pnpm lint` reports a fall.
- Read first: contract section 9.5

### 99b. Remove the temporary Esc names (inserted)
- Goal: delete `legacyEscClearsText`, `legacyClose` and the `escClearsText` field of `EscView` and `escLabel` (the engine then always clears typed text before it closes, and always feeds the live place). Nothing else may name them.
- Files: ui/shell/src/frame/picker/types.ts; ui/shell/src/frame/picker/useEngine.ts; ui/shell/src/frame/picker/places.ts; ui/shell/src/frame/picker/places.test.ts; ui/shell/src/frame/picker/useEngine.keys.test.ts (the files that name them when the phase starts, found by search; at most five)
- Depends on: 99
- Consumes: none
- Produces: none
- Done when: a search finds none of the three names; type-check, lint and the shell tests are green.
- Read first: contract section 7.1

### 100. Retire the old selectors in bar.css
- Goal: `bar.css` lines 4, 5, 7 and 11 carry `.palette.anchored` rules next to their `.lc-panel.anchored` twins (added in phase 34); remove the old ones. `bar.css`, `call.css`, `preview.css` and `reel.css` stay: the bar, copycall and reel views import them (`call.css`, `preview.css` and `reel.css` name no `.palette` selector, checked by search).
- Files: ui/shell/src/frame/palette/bar.css
- Depends on: 99
- Consumes: none
- Produces: none
- Done when: `bar.css` names no `.palette`; every one of the four files still has an importer.

### 101. Drop the .pal-* block in styles.css
- Goal: drop the `.pal-*` block from `styles.css`; the views own their rules since phases 54-58.
- Files: ui/shell/src/styles.css
- Depends on: 100
- Consumes: none
- Produces: none
- Done when: `grep -n "\.pal-" ui/shell/src/styles.css` finds nothing.

### 102. Remove the switches, batch 1
- Goal: remove the internal switches `typedMode` and `formMode` from this batch. At the start of the phase run `grep -rln "typedMode\|formMode" ui/shell/src` and keep only the files that still name a switch (add a further batch to the plan if more than the five batches' files are found; none is expected). `typedMode` stays true and `formMode` stays `"step"`: the `"pane"` branch and the `false` branch are deleted. In `open.ts` the `typedMode` export stays, fixed at true, until phase 105a deletes it: no phase between this one and 105a lists `open.ts`, and phase 105 removes its last reader. Nothing in `open.ts` reads `typedMode`, so in that file this batch only deletes the test seam `pressOpenKeyWith`: `pressOpenKey` passes `SECOND_PRESS_OPENS_ACTIONS` (true since phase 84) itself, the constant stays because `pressOpenKey.test.ts` (phase 80) reads it, and the `open.test.ts` tests that used the seam with `true` now press `pressOpenKey` and expect that a first press opens and a second press leaves it open and raises `actionsRequest` by exactly 1; the test that used the seam with `false` to expect a close is deleted, because a second Cmd/Ctrl+K no longer closes the picker. The `beforeEach` of `open.test.ts` stops writing `typedMode.value = false`, so after phase 105 the only file that names `typedMode` is `open.ts`.
- Files: ui/shell/src/frame/picker/open.ts; ui/shell/src/frame/picker/open.test.ts; ui/shell/src/frame/picker/testkit.ts; ui/shell/src/frame/FrameOverlays.tsx; ui/shell/src/frame/picker/openers.test.ts
- Depends on: 101
- Consumes: `typedMode`, `formMode`
- Produces: none
- Done when: the files here no longer name either switch (except the `typedMode` export in `open.ts`, which stays until phase 105a); `pressOpenKeyWith` is not exported by `open.ts`; type-check, lint, style lint and the shell tests are green.

### 103. Remove the switches, batch 2
- Goal: remove the internal switches `typedMode` and `formMode` from this batch. At the start of the phase run `grep -rln "typedMode\|formMode" ui/shell/src` and keep only the files that still name a switch (add a further batch to the plan if more than the five batches' files are found; none is expected). `typedMode` stays true and `formMode` stays `"step"`: the `"pane"` branch and the `false` branch are deleted.
- Files: ui/shell/src/frame/picker/useEngine.ts; ui/shell/src/frame/picker/Picker.tsx; ui/shell/src/frame/picker/forms.rules.ui.test.ts; ui/shell/src/frame/picker/forms.refused.ui.test.ts; ui/shell/src/frame/picker/useEngine.forms.test.ts
- Depends on: 102
- Consumes: `typedMode`, `formMode`
- Produces: none
- Done when: the files here no longer name either switch; type-check, lint, style lint and the shell tests are green.
- Forced by the file cap: yes.

### 104. Remove the switches, batch 3
- Goal: remove the internal switches `typedMode` and `formMode` from this batch. At the start of the phase run `grep -rln "typedMode\|formMode" ui/shell/src` and keep only the files that still name a switch (add a further batch to the plan if more than the five batches' files are found; none is expected). `typedMode` stays true and `formMode` stays `"step"`: the `"pane"` branch and the `false` branch are deleted.
- Files: ui/shell/src/App.tsx; ui/shell/src/main.tsx; ui/shell/src/palettePrefetch.ui.test.ts; ui/shell/src/standalone.mount.ui.test.ts; ui/shell/src/frame/picker/sheet.typed.ui.test.ts
- Depends on: 103
- Consumes: `typedMode`, `formMode`
- Produces: none
- Done when: the files here no longer name either switch; type-check, lint, style lint and the shell tests are green.
- Forced by the file cap: yes.

### 104a. Remove the switches: the engine tests (inserted)
- Goal: remove the internal switch `formMode` from the engine tests that the other batches do not list: each test's host stops passing `formMode`, and a test that only exercised the `"pane"` branch goes with it.
- Files: ui/shell/src/frame/picker/useEngine.test.ts; ui/shell/src/frame/picker/useEngine.loading.test.ts; ui/shell/src/frame/picker/useEngine.run.test.ts; ui/shell/src/frame/picker/useEngine.info.test.ts
- Depends on: 103
- Consumes: `formMode`
- Produces: none
- Done when: the files here no longer name the switch; type-check, lint, style lint and the shell tests are green.
- Forced by the file cap: yes.

### 105. Remove the switches, batch 4: the sheet and engine tests
- Goal: remove the internal switches `typedMode` and `formMode` from this batch. At the start of the phase run `grep -rln "typedMode\|formMode" ui/shell/src` and keep only the files that still name a switch (add a further batch to the plan if more than the five batches' files are found; none is expected). `typedMode` stays true and `formMode` stays `"step"`: the `"pane"` branch and the `false` branch are deleted.
- Files: ui/shell/src/frame/picker/sheet.host.ui.test.ts; ui/shell/src/frame/picker/sheet.host.keys.ui.test.ts; ui/shell/src/frame/picker/sheet.labs.ui.test.ts; ui/shell/src/frame/picker/sheet.empty.ui.test.ts; ui/shell/src/frame/picker/sheet.banners.ui.test.ts; ui/shell/src/frame/picker/sheet.places.ui.test.ts; ui/shell/src/frame/picker/sheet.keys.ui.test.ts; ui/shell/src/frame/picker/sheet.a11y.ui.test.ts; ui/shell/src/frame/picker/sheet.actions.ui.test.ts; ui/shell/src/frame/picker/sheet.footer.ui.test.ts; ui/shell/src/frame/picker/sheet.open.ui.test.ts; ui/shell/src/frame/picker/sheet.digits.ui.test.ts; ui/shell/src/frame/picker/sheet.rest.ui.test.ts; ui/shell/src/frame/picker/sheet.standalone.ui.test.ts; ui/shell/src/frame/picker/useEngine.keys.test.ts
- Depends on: 104, 104a
- Consumes: `typedMode`, `formMode`
- Produces: none
- Done when: the files here no longer name either switch; type-check, lint, style lint and the shell tests are green; the last batch leaves no reader of either switch anywhere in `ui/shell/src` (the grep above lists only the `typedMode` export in `open.ts` and the `formMode` field in `types.ts`, which no file reads; phase 105a deletes those two).
- Forced by the file cap: yes.

### 105a. Delete the switch declarations (inserted)
- Goal: delete the `typedMode` export from `open.ts` and the `formMode` field from `EngineProps` in `types.ts`, now that phases 102 to 105 have removed every reader. Nothing else changes.
- Files: ui/shell/src/frame/picker/open.ts; ui/shell/src/frame/picker/types.ts
- Depends on: 105
- Consumes: `typedMode`, `formMode`
- Produces: none
- Done when: `grep -rn "typedMode\|formMode" ui/shell/src` finds nothing; type-check, lint, style lint and the shell tests are green.
- Read first: contract sections 9.5 (`formMode`) and 12 (`typedMode`)

### 108. Delete unused frame/palette modules, batch 1
- Goal: compute the survivors from the import graph at the start of the phase (do not trust this list): ten modules have a non-test importer outside `frame/palette/` today and survive: `bar` (imported by `paneRun`), `barAnswers` (`paneRun`), `barPanes` (`Frame`, `commands`), `barRows` (`PhoneShell`, `paneRun`), `barUndo` (`paneRun`, `state/deskTabUndo`), `call` (`WidgetView`, `callView`, `pages/activity/calls`), `callToggle` (`Overlays`, `callView`, `pages/activity`), `pasteCall` (`callOpen`, `callTerminal`), `pastedControl` (`PastedHand`, `pastedDash`), `pins` (`Overlays`, `PhoneShell`, `General`, `PalettePins`, `sidebar/appButton`). The other modules (`SnippetFill`, `actionSource`, `agentSkills`, `appPreview`, `barNumbers`, `barWhy`, `barWords`, `content`, `insert`, `linkRow`, `paneFill`, `panePreview`, `preview`, `quit`, `reel`, `reelThemes`, `scope`, `symbols`, `system`) are imported by the engine or by plug-in code, and are deleted only if the graph after phase 105 shows no importer. `frame/paletteFit.ts` is checked the same way. Each deleted module takes its test with it, or the test moves to the module that now owns the behaviour. `state/desktopBridge.test.ts` imports `palette/system`. If nothing is deletable, say so and skip the batch. At most five files per batch, tests counted.
- Files: files computed at the start of the phase from the import graph, at most five
- Depends on: 105
- Consumes: none
- Produces: none
- Done when: every file left in `frame/palette/` has a non-test importer, or the list was empty; type-check, lint and the shell tests are green.

### 109. Delete unused frame/palette modules, batch 2
- Goal: continue the deletion listed in the previous batch: the next five files from the same computed list. If the list is empty, say so and skip.
- Files: files computed at the start of the phase from the import graph, at most five
- Depends on: 108
- Consumes: none
- Produces: none
- Done when: every file left in `frame/palette/` has a non-test importer, or the list was empty; type-check, lint and the shell tests are green.
- Forced by the file cap: yes.

### 110. Delete unused frame/palette modules, batch 3
- Goal: continue the deletion listed in the previous batch: the next five files from the same computed list. If the list is empty, say so and skip.
- Files: files computed at the start of the phase from the import graph, at most five
- Depends on: 109
- Consumes: none
- Produces: none
- Done when: every file left in `frame/palette/` has a non-test importer, or the list was empty; type-check, lint and the shell tests are green.
- Forced by the file cap: yes.

### 111. Docs
- Goal: the five living docs that name a code path of the palette say "the sheet" or name the new modules: `docs/CHANGE_REQUESTS.md`, `docs/CONTRACT.md`, `docs/PARITY.md`, `docs/PARITY_PLAN.md`, `docs/apps/canvas.md` (checked: the only docs that name a palette code path). Dated design and research documents are history and are left alone.
- Files: docs/CHANGE_REQUESTS.md; docs/CONTRACT.md; docs/PARITY.md; docs/PARITY_PLAN.md; docs/apps/canvas.md
- Depends on: 110
- Consumes: none
- Produces: none
- Done when: no living doc names `Palette.tsx` or `palette.css` as current; `grep -rn "Palette.tsx" docs` hits dated documents only.

### 112. Final gate
- Goal: no edits. Run every check the repo has: `pnpm typecheck`, `pnpm lint`, `pnpm lint:style`, `pnpm --filter @mini/shell test`, `pnpm --filter @mini/shell test:browser`. The integrator, not an agent, runs `tools/gate.sh --fast` and `tools/gate.sh --e2e --binary target/debug/mini` (the gate calls git). Look at the vite chunk warning (`vite.config.ts:128`): no lab chunk loads with its switch off. Run the `shell_rank` bench and compare it with the number before phase 3.
- Files: none
- Depends on: 111
- Consumes: none
- Produces: none
- Done when: all green, or each failure named with its cause; nothing was edited.

## Counts

- Total: 99 numbered phases (20 + 28 + 18 + 33) plus six lettered inserts, 24a, 24b, 99a, 99b, 104a and 105a, which make 105. The inserts keep the numbers of the later phases. Phase numbers are names, not counts: the retired numbers (63, 64, 65, 68, 69, 70, 71, 72, 75, 76, 77, 106, 107) are not used by any phase and are not reused.
- Phases that exist only because of the file cap (five files, or fifteen for a phase that changes only test files): 29. Rule: each phase marked "Forced by the file cap" is a continuation of work that would fit one phase without the cap. Plan 1: 2 (phases 19, 20). Plan 2: 5 (phases 28, 29, 30, 46, 47). Plan 3: 6 (phases 52, 62, 66, 67, 73, 74). Plan 4: 16 (phases 79, 87, 88, 89, 90, 91, 92, 94, 97, 98, 103, 104, 104a, 105, 109, 110).


## Open items for Plans 2 to 4

These change nothing a person sees and are not designed here. Whoever writes the plan they belong to settles each one, in the contract first. Plan 1 does not depend on any of them.

Plan 2:
- Phase 24a: contract 10.2 gets one sentence that `beforeClose` is declared but not called before this phase (9.5), so a plug-in written earlier (the exerciser) must not rely on it.
- Phase 24a: the `RunAgain` `action` op carries only `actionId`; today's re-run closes over the full `ActionInfo` found by app and id after a fetch (`runHit`), so the re-run must find the action by id alone.
- Phase 24b: the `view` case of `runRow` also handles a place row (`d.place`) by returning `{ stay: [{ type: "step", place: d.place }] }`; no earlier phase owns it, so 24b's Goal and Done-when say so when Plan 2 is written.
- Phase 24b: contract 9.2's `action` steps (b) and (c) (the words-row fetch gate) differ from today's code for a words row that is current but not yet fetched; check the case against `run.json` and fix the contract text.
- Phases 25 and 26: the contract text for `View` slots, `PluginViewProps` and the `load`/`refresh` lifecycle was not audited (Plan 1 has no view); review it first.
- Phase 26: where the `locked`, `standalone` and scope-all guards are applied is open (today each lab checks its own), so that a plug-in that forgets a guard cannot leak.
- Phase 32 (reel): `PoolEdit.replace` names the shapes `kind` and `flat` (contract 2.10) but never defines `flat`, nor says whether a replace drops `topItems`, `crossItems`, `verbItems` and the ask row as today's reel does (`Palette.tsx:686-702`).
- Phase 32 (reel): the reel key shape in contract 10.3 row 3 (copied into the exerciser) omits the meta and ctrl exclusion of today's code (`Palette.tsx:1551`).
- Phases 33 and 34: phase 16 says the interface freezes at phase 34 and phase 33 says at its own end; the hooks `rest`, `form`, `field`, `hints`, `primary`, `workspace`, `afterRun`, `poolKey` and `extra` are first used by labs after either date (recall 51-52, copycall 49-50, intenttile 53).
- Phases 37 and 38: contract section 8 (`actions.ts`: `rowInfo`, `menuFor`, `openMenu`, `filterActions`, `rowActions`, `MENU_MAX`, `barAppOf`) was checked only by search; read it against the code, including the entries that replace the old detail pane's extra buttons (O7).
- Phase 45: `digitOf` (contract 9.4): the bar's rule is written as "Digit or `key`, no Numpad", but today's code accepts a numpad that sends `key` "1" to "9"; and `digitOf` returns null on a repeat, where today's Launcher swallows the repeated digit (`preventDefault`, `stopPropagation`) and only skips opening.
- Phase 45: whether result rows can keep the markup `launcherNumbers.ui.test.ts` asserts, with apps beside other kinds (contract closing list b, item 18; options in section 16, item 16).
- Phase 46: contract 4.3 lists the selection rows, the undo rows and the agent pane's skills (`Palette.tsx:803`, capped at 5) as resting rows, but `rest.json` records none of them; say how `restGroups` is checked for them.

Plan 3:
- Phase 51 (recall): the registry runs `entry.refresh()` in the first load chain in every window, while contract 2.10, 11.7 and the `PluginEntry.refresh` comment say `refresh` belongs to the standalone window.
- Phase 60: the allow-list of the no-lab-code guard (contract 1.4) names only `palette/linkRow.ts` and `palette/barPanes.ts`. `picker/run.ts` imports `palette/agentSkills.ts`, which value-imports group keys from the `bar`, `barAnswers` and `barUndo` labs (`agentSkills.ts:12-14`); `picker/rest.fixtures.ts`, `frame/paneCommands.ts`, `frame/commands.ts`, `state/launcher.ts` (the Pair lab, through `picker/items.ts`) and `frame/sidebar/commands.ts` (the Gravity lab, through `picker/run.ts`) also reach lab modules. Either they join the allow-list or the keys move into a core module, before the guard lands. Plan 1 itself breaks nothing, since `run.ts` is reached only from the lazy Palette chunk.

Plan 4:
- Phase 111 (docs): the contract still carries history wording ("old contract", "first draft", "replaces the design's call 4"); keep the rule and drop the history.
- Phases 102 to 105a: `formMode` is a required field of `EngineProps` until phase 105a deletes it, and no batch before 105a lists `types.ts`, so the detailed plan must say where the field becomes optional (or reorder the batches) so that each batch type-checks on its own. Each batch must also keep the shell tests green: phase 103 deletes the `false` branch of `typedMode` and the `"pane"` branch of `formMode` in `useEngine.ts` and `Picker.tsx`, while tests that need those branches are listed only in later batches: `useEngine.keys.test.ts` (phase 105) runs Alt+Return and a composing key with `typedMode` false, and Tab with `formMode: "pane"` and `hasFields`, and expects the old behaviour; the engine tests of phase 104a pass `formMode` as well and must be checked the same way. The detailed plan must either move the cases that need a removed branch into the batch that removes the branch, or say how they stay green until phase 105.

## Owner decisions still open

Each says what the plan does meanwhile: today's behaviour stays.

1. The composing-key skip (IME) of contract 12.2 (closing list a, item 39): meanwhile it is not enabled for the old palette; the sheet gets it at the cut-over unless the owner says no.
2. Bar rest digits: with the bar on, rest-time digits pick app tiles (the sheet's rule) and no longer the first nine bar rows (contract 0.1 O1, 9.4 and 12.2). Meanwhile the two numberings stay as today.
3. Occlusion: the sheet keeps `useOverlayHold("launcher")` and takes no `occlude("palette")` (design section 7). `.lc-panel` and `.lc-scrim` join `occlusion.ts:246-248` only if a test shows it is needed. Meanwhile the old palette keeps `occlude("palette")`.
4. Over-300-line files that get a few-line swap and no cleanup phase: `store.ts` (2,498 lines; phase 78), `commands.ts` (560; phases 78, 80), `Frame.tsx` (603; phase 80), `occlusion.ts` (530; phases 83, 97). `styles.css` (943) has its own cleanup phase (95). The alternative is up to four more cleanup-only phases. Meanwhile the plan makes the swaps as written.
5. `exerciser.ts` has two roles (key driver and test plug-in) and `registry.ts` needs an `ENTRIES` seam (C3). Meanwhile Plan 1 builds both as C3 says; nothing a person sees depends on them.
6. Chip wording for places has not been confirmed (contract D12). Meanwhile the old palette keeps its tab labels (for example "Clipboard"); only the sheet's chip says "Clipboard history", as the design does.
7. Which plug-in owns the `RunAgain` row (its `plugin` field): phase 26, 27 or 24b. Contract 9.5 leaves it open; it must be settled before phase 24b ends. Meanwhile `run.json` lists it as pending and the old palette runs it as today.
8. Computer-only apps at phone width and the floating picker's width (contract closing list b, item 8; section 16, items 8 and 9): the design hides computer-only apps at phone width, while today's resting grid shows them. Meanwhile today's behaviour stands.
9. Digits for non-app rows while typing without the bar (contract closing list b, item 8; section 16, item 10): today only typed app rows are numbered. Meanwhile that stands.
10. Typed digits with the bar on (contract closing list b, item 13): today ⌘/Ctrl+1-9 pick the first nine rows of any kind (`numbersList`, `barRows.ts:195-215`), where O1 says the first nine results as the sheet does. Meanwhile the bar's numbering stands.
11. Tab at rest with the bar on (contract closing list b, item 11): the bar's pane switch and the sheet's native Tab cannot both own the key; row 7 of 10.3 keeps the bar's claim, which is today's behaviour. Meanwhile it stays.
12. A reel stop is forgotten when a scope is picked (contract closing list b, item 12): today `reel` and `scope` are separate state, so a scope chip and then "All" returns to the same stop. Meanwhile the old palette keeps both.
13. Core skills group at rest (contract closing list b, item 17; section 16, item 15): core adds one skills group at rest, capped at 5, which today's sheet does not show, and the spec gives each lab its own group. Meanwhile nothing changes at rest (C1).
14. Cut-over behaviour changes that are not all traced: `Mod+Shift+A` with the palette open, `closePaletteOnPopup` closing the sheet at rest, `navigationKey` losing the launcher token (contract closing list b, item 14). Meanwhile none happens before phase 84.
15. Two ways to open an app (contract closing list b, item 10): a sheet tile calls `openApp`, a typed `app` row calls `openView` then `afterOpen` and `focusFrontView`. Meanwhile each keeps its path.
16. Action rows: a click on an action row that is not the current row runs today with the current row's fields and values (`Palette.tsx:1987`); the contract's `runRow` takes them from the clicked item (contract 9.2, D23). Meanwhile the old palette keeps today's behaviour.
17. The bar's pinned-commands group is titled "Pinned commands" in the sheet where today's palette titles it "Pinned" (`Palette.tsx:857`; contract section 12). Meanwhile the old palette keeps "Pinned".

## Findings checked and not taken

- Renumber the phases so the lettered inserts get plain numbers: not taken. Lettered inserts (24a, 24b, 99a, 99b, 104a, 105a) keep every number in Plan 1's tasks, the contract and the facts notes valid, so no phase is renumbered.
- Plan 1 runs rows through the engine (`runRow` ownership, `runConfirmed` and the temporary `CoreEnv`, `CORE_KINDS`, `runCore` and `runIdRow`): not in Plan 1. Tasks 19 and 20 build no `RunEnv`; phases 24a and 24b own running and 99a removes the temporary names (contract 9.5).
- Phase 18, 19 and 20 listed `open.ts` and phase 19 listed `runRow`: the plan's tasks do not edit `open.ts`, and Task 19 stops at forms.

- `types.ts` must import `ItemMark`: no. The contract puts `ItemMark` and `LEAD_KINDS` beside `ResultRows.tsx` (contract 1.1) and `types.ts` does not name them.
- "No hit for 'Mini is locked' in `Palette.tsx`": wrong. It is at `Palette.tsx:1911`; phase 42 moves it.
- A docs phase over 63 files: only five living docs name a palette code path; dated design and research documents are history (phase 111).
- "18 modules in `frame/palette` can be deleted": ten have non-test importers outside the folder, and the rest are used by the engine or plug-ins. Deletion is computed from the import graph after phase 105 (phases 108-110).
- An Actions row in the shortcuts sheet: not added. Shortcut ids and titles stay (contract closing list a 47) and the owner has not asked for it.
