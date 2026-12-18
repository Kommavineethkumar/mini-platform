> This is the interface contract for the design at `docs/superpowers/specs/2026-12-16-one-picker-design.md`.
> Every plan in `docs/superpowers/plans/2026-12-16-one-picker-*.md` uses the names, signatures and paths below.

# One picker: the TypeScript contract (v2)

This is the one contract for the "One picker" refactor. It replaces `contract.md` and its three patches. Every type, member
and function is declared once, in its final form. Paths are under `ui/shell/src/` unless they start with `crates/`, `tools/`
or `docs/`. `P` below means `ui/shell/src/frame/Palette.tsx`; `L` means `frame/Launcher.tsx`. Line numbers were read in the
code (not only in the notes) unless a line says "not checked".

Design: `docs/superpowers/specs/2026-12-16-one-picker-design.md`. Rule for every gap: where the design and today's code
disagree and the owner has not decided, today's behaviour stays.

## 0. Where this comes from

### 0.1 Owner decisions that bind this contract

| # | Decision | Effect here |
|---|---|---|
| O1 | Cmd/Ctrl+1-9 pick the numbered things on screen: pinned apps at rest, the first nine results while typing, as the sheet does today. `launcherNumbers.ui.test.ts` passes without edits. | Replaces design call 4 (section 11). Core digit rule in 9.4 (core owns the keys; bar only says its rows are the numbered ones, `numbersList`); other plug-in key claims in 10.3. At rest the digits pick the numbered app tiles, as the sheet does; with the bar on they used to pick the first nine bar rows at rest too (`P:1553`, `barOn` only): that rest-time change is recorded in 12.2. |
| O2 | With no match, core offers "Ask the agent" and the Library. Searching the web stays in the `bar` lab. | `ListEdit.noMatch` stays bar-only; core `Empty` (declared in 2.8, built by `emptyOf` in 4) offers them; `noMatchItems` is dropped. |
| O3 | The resting sheet's search field keeps today's wording ("Search N apps" / "Search apps", `aria-label="Search apps"`). | Design call 6's new wording is dropped. |
| O4 | `link` is not lab-gated in the code, so it is core. | Not a plug-in (14). |
| O5 | Old palette tests keep running against the old palette until the cut-over; they are ported in batches of at most fifteen files. | Section 1.2 and 12.3. |
| O6 | A second Cmd/Ctrl+K with the sheet open opens Actions for the highlighted row (design section 11, call 1); it no longer closes the picker. The old palette is unchanged until the cut-over: a second press still closes it. | The one switch is `SECOND_PRESS_OPENS_ACTIONS` in `open.ts` (12): false until the cut-over (roadmap phase 84) sets it to true. The sheet opens its Actions menu when `actionsRequest` rises (roadmap phase 38). Closing list (a) item 42. |
| O7 | The sheet has no always-visible detail pane. What the old pane showed is `RowInfo` in the Actions menu and the selected row's second line; its extra actions (Pin to the sidebar or Unpin from it, Clear history, Run recipe, Run now, and the actions the labs add) are entries in Actions. The old palette keeps its pane until the cut-over. | `RowInfo`, `rowInfo` and `rowLine` (2.6, 3, 8) carry the pane's text and `EngineView.info` feeds the menu's header; the table in 8 says where each part of the pane goes; plug-ins add their entries through `actions` (10). Phase 37 builds the menu's rules and the core entries and phase 38 draws the menu; the labs' entries come from their plug-ins (roadmap phases 30, 31, 49 and 51). |
| O8 | Esc takes one step at a time, in this order: an open Actions menu closes, a form step goes back, a place (a pane, a workspace, a scope) returns to its parent, typed text clears, otherwise the picker closes. The text rung is on for everyone in the sheet, not only with the bar lab. The old palette keeps today's Esc until the cut-over. | Section 7.1. Plan 1 builds the ladder in the engine. Phase 43 gives the sheet the place rung and phase 44 checks the whole ladder with the other keys (roadmap). The old palette's own text rung is `legacyEscClearsText` (bar only), and the engine feeds it place TOP, so its place rung never fires. |
| O9 | The footer shows at most six hints, in `Hint.priority` order. The old palette's footer keeps showing what it shows today (up to 10 hints) until the cut-over. | Section 2.8. Phase 39 gives the sheet the cap (roadmap). |
| O10 | At empty text the old palette keeps its standard rows (up to 6 per kind) and extra rows (up to 3 per kind) until the cut-over, when they go away. | Section 4.3. Phase 10 records them; phases 46 and 47 build the sheet's resting list without them (roadmap). |
| O11 | A phase that changes only test files (for this limit a test file is a `*.test.ts` file or `ui/shell/src/frame/picker/testkit.ts`) may touch up to fifteen files. Every other phase touches at most five. | Section 1.2 and 12.3. |

### 0.2 Facts checked in the code (these correct the old contract)

1. `buildItems` is impure. It reads `phoneMode`, `apps`, `launcherApps`, `addOnReadFailed.peek()`, `labCairn`, the
   `getPages()` module cache, `paletteCommands()` and `commandFor` (`pluginCommands`). The comment at `P:215` ("pure given
   its inputs") is false; the memo deps at `P:664-667` omit `launcherApps`, `labCairn` and the pages cache. (Reads: `P:216+`;
   deps list not re-read in this pass.)
2. Importers of `buildItems`: `pages/settings/PalettePins.tsx:14-15` (a dynamic `import("../../frame/Palette")` that calls
   `m.buildItems(shellAppActions.peek())`), `palette.actionSource.ui.test.ts:56-57` (dynamic `await import("./Palette")` and
   `await import("../state/rank")`), and static importers `computerOnlyBar.ui.test.ts:15`, `teamFrameReserve.ui.test.ts:10`,
   `palette.unlisted.ui.test.ts:6`. 79 files import Palette.
3. The module-level `effect(() => { if (!labBar.value) forgetBarUndo(); })` is at `P:138-139`.
4. `askAgent` is defined once, at `P:256`. `TOO_LONG` is at `P:360`. `optionId` is `P:141`.
5. The risky ask for a hit's action is `runHit` (`P:1139-1148`): its `go` closure is `() => go(true)` and needs the computed
   `input`; the ask is `{itemId: cur.id, ...}`, and without `cur` the action runs unasked.
6. Entry points call `run` with different `fromList`: Return (`P:1592`) passes `fromList: true`; click (`P:1987`) passes none;
   Enter in a form field (`P:1642`, `onEnter={() => run(cur)}`) passes none. A click on an action row that has fields only
   focuses the first field (`setTimeout(() => firstField.current?.focus(), 0); return;`); it does not run the row.
7. `run()` starts with `commandQuestion` (`P:1283`, only for `item.kind === "view"`) and `commandAsks` (`P:1289`, any item).
   Neither is lab-gated; both run before any plug-in owner is asked.
8. After `openView`, `app` and `view` rows call `onStage()` (`P:1236`, uses at `:1352`, `:1373`). `onStage` is
   `barOn && shellStageMode.peek() === "launcher-strip"` then `attachStage()`. Non-standalone only. This needs the hook
   `PickerPlugin.afterOpen`.
9. The tiling run is `case "tiling"` at `P:1390-1395` (`tileActiveWindow(op)`). "Windows" means the tiling commands only.
10. The Esc ladder today (`P:1014-1022`): filling, back to the list; confirm, clear it; ask, clear it; `barOn && q`, clear the
    text; otherwise `close()`. Without the bar, Esc closes even with text typed. The footer's Esc label (`P:2056`) is
    `barOn && (confirm || q) ? (confirm ? "back" : "clear") : "close"`.
11. The notice line (`P:2011`) is a `div.pal-notice.muted`, not a banner. The left-out line is a `div role="note"`
    (`P:2025-2030`), outside `.pal-foot`; it is a Note. Banner ids are `locked` and `clipboard-off` only (there is no
    `cross-failed` banner).
12. Up to 10 footer hints can show today (`P:2045-2056`). The old palette keeps showing them until the cut-over; the sheet shows at most six (O9, 2.8).
13. `paletteSeed` is cleared only in `close()` (`P:426`). The unmount cleanup (`P:490`) clears only `paletteScoped`.
    A seed left by a bare `paletteOpen.value = false` stays until the next open. v2 clears the request on unmount (12.2).
14. The seed effect is `P:442-444`: it acts only when the seed value changes and is non-empty, sets the text and scope
    "all", and never clears the seed. A standalone palette ignores seeds. `scopedOn` needs scope "all" (`P:483`).
15. `numberedTiles` (`launcherModel.ts:159-172`) numbers Pinned, then Recent, then All, or the results while searching.
    One number per app. `tileDigit` picks by `e.code`. `Launcher.tsx:214-222` is the digit handler.
16. `Launcher.tsx` never applies `offeredHere`: computer-only apps show in the sheet grid at phone width. v2 keeps that for
    the resting grid (open problem 6). The typed list filters them through `buildItems`.
17. `PhoneShell.tsx:158` closes the commands fan (`fanOpen`). `launcher.css:100` already has a `max-width: 720px` rule.
18. The pasted control sentence is `pastedWhere` (`P:941-943`, `findControl`), shown only in the main window's palette with
    `labCopyCall` on and a pasted row's confirm step. `performConfirmed` (`P:1209-1219`, "Run it on the button") closes,
    then calls `performPasted(run, () => runAction(c.action, c.input, {asked:true, viaBar:true}), from)` and toasts
    "The button is no longer on screen, so the pasted line did not run." when it fails. `runConfirmed` is `P:1196-1208`.
    The undo id travels as `UNDO_PREFIX + id` inside `confirm.itemId` (`P:1202`).
19. The repo has no ESLint; lint is Biome through `tools/lint-ratchet.mjs`. The shell's `test:browser` has none of the
    palette or launcher DOM tests; they are vitest with happy-dom. `tools/test-js.mjs` is cached and does not forward a path.
20. `PaletteScope = Scope | "clipboard" | "windows" | "snippets" | "emoji"`; `Scope` is at `state/rank.ts:11`;
    `PaletteKind` has 23 kinds (`state/rank.ts:7-10`). `wordsItems` is `frame/palette/barWords.ts:271`.
    `Palette.tsx:66` statically imports `./commands`.

Not checked in this pass, and said so plainly: the older notes (`palette-*.md`, `launcher.md`, `labs-*.md`, `openers.md`,
`tests-rules.md`); the spec body beyond a skim; `Sidebar.tsx:495/532`, `store.ts:158/159/175`, `menus.ts`, `menusCore.ts`
(relied on `phone-seed-sheet.md`); the reel try-on code `P:1063-1112`; recall and kin test bodies.

## 1. Files and seams

### 1.1 Files (all under `frame/picker/` unless noted)

| File | Holds | Markup? |
|---|---|---|
| `types.ts` | every type in section 2 | no |
| `items.ts` | the item makers (3) | no |
| `rankPool.ts` | `buildList`, `restGroups`, `ORDER` (4) | no |
| `crossSearch.ts` | cross-search state machine (5) | no |
| `forms.ts` | `formReduce` and helpers (6) | no |
| `placeLabels.ts` | `PLACE_LABELS` only, a leaf so that `items.ts` need not import `places.ts` (7); `places.ts` re-exports it, so importers see the same name | no |
| `places.ts` | places, chips, `escStep`, `EscView` (7) | no |
| `actions.ts` | the Actions menu model (8). Built in Plan 2 (roadmap phase 37), not in Plan 1 | no |
| `run.ts` | `runRow`, `runEffect`, ask/copy helpers (9) | no |
| `risk.ts` | `isRisky`, `riskSentence`, `commandAsks`, `commandAskSentence`, moved out of `palette/barRows.ts:177-199` (9.1) | no |
| `digits.ts` | `digitPick`, moved out of `palette/barRows.ts:203-209` (9.4) | no |
| `registry.ts` | plug-in entries and loading (11) | no |
| `open.ts` | open request, `typedMode` (12) | no |
| `useEngine.ts` | the hook (13) | hook only |
| `Picker.tsx`, `ResultRows.tsx`, `StepView.tsx`, `ActionsMenu.tsx`, `RestGroups.tsx`, `Footer.tsx`, `PluginSlots.tsx`, `Banners.tsx`, `PlaceChip.tsx` | views. `PluginSlots` draws each loaded plug-in's `View` in its `Slot` (10); `Banners` draws the engine's `banners` and `notes`; `PlaceChip` draws the place chip (7) | yes |
| `plugins/<id>.ts`, `plugins/<id>View.tsx` | one per lab (10): the `.ts` is the plug-in object, the `.tsx` its `View`; `load()` imports the `.ts`, which imports the `.tsx`, so they are one chunk | `.ts` no, `.tsx` yes |
| `testkit.ts`, `exerciser.ts`, `rankPool.fixtures.ts`, `runRecording.fixtures.ts`, `rest.fixtures.ts`, `__golden__/rank.json`, `__golden__/run.json`, `__golden__/rest.json`, `stylesOwned.test.ts` | test support (1.3). `run.json` is frozen once recorded: no later phase edits it. `rest.json` records the old palette's resting list (labs off, then each lab on); `stylesOwned.test.ts` is the guard that every `pal-*` class drawn outside `Palette.tsx` has its own stylesheet (closing list a 45) | no |
| `snippetFill.css`, `recallPalette.css`, `sayItBar.css`, `teamFramePreview.css` (all under `frame/` except `snippetFill.css`, which sits in `frame/palette/`) | the stylesheets of the views that drew `pal-*` classes from `styles.css` (closing list a 45) | css |

The signatures of the five functions that move into `risk.ts` and `digits.ts` unchanged from `palette/barRows.ts:177-209` (tasks 12, 14 and 15 and the cut-over consume them):

```ts
// picker/risk.ts
export const isRisky: (a: Pick<ActionInfo, "sideEffect">) => boolean;
export function riskSentence(a: Pick<ActionInfo, "sideEffect" | "title" | "appName">): string;
export function commandAsks(it: Pick<PaletteItem, "kind" | "icon" | "keywords" | "data">): boolean;
export function commandAskSentence(it: Pick<PaletteItem, "title" | "sub">): string;
// picker/digits.ts
export function digitPick(e: Pick<KeyboardEvent, "code" | "key" | "altKey" | "shiftKey">, mod: boolean): number | null;
```

`ItemMark` and `LEAD_KINDS` (today in `Palette.tsx`) move beside `ResultRows.tsx`; `LEAD_KINDS` stays an exported `Set`.
`frame/palette/*` keeps the lab word and row modules; `frame/palette/bar.ts` gives up `PaletteGroup` to `types.ts`.

### 1.2 Seams (phases)

| Phase | Files touched (at most 5 per step; a step that changes only test files, up to 15) | Verify |
|---|---|---|
| 1 cleanup | `Palette.tsx` only: drop the unused `launchable` import (`P:20`) and un-export the six names only `Palette.tsx` uses (`topItems`, `crossItems`, `verbItems`, `symbolItem`, `askAgent`, `readBarSelection`; the plan checked each by search); no export is added, and `Palette.tsx` exports 8 names afterwards. Committed alone. | tsc, Biome ratchet, `vitest run` on the palette tests |
| 2a types and items | `types.ts`, `items.ts`, `Palette.tsx` (re-exports), `PalettePins.tsx` (dynamic import repointed to `picker/items`, in the roadmap phase that moves the item builders, phase 3) | tsc, `importOrder.ui.test.ts` |
| 2b risk and digits | `risk.ts`, `digits.ts`, `barRows.ts` (the two moves out of it, 9.1 and 9.4; it re-exports them for its importers `Palette.tsx`, `paneRun.ts`, `PhoneShell.tsx` and `barRows.test.ts`, and no Plan 1 phase removes the re-export) | tsc, `importOrder.ui.test.ts`, the bar's row tests |
| 3a rank recording and `rankPool` | `rankPool.ts`, `rankPool.fixtures.ts`, `__golden__/rank.json`, `legacyBuildList` | golden equals today |
| 3b run recording | `__golden__/run.json`, `runRecording.fixtures.ts` (the spy harness mounted on the old palette: it fires each row kind and the `row` op of `RunAgain`, and records the calls the old `Palette.tsx` run switch (`run`, `runSystem`) makes; the `action` and `plugin` ops are listed as pending; `run.json` is frozen once recorded, so the `action` op gets its own test file in phase 24a and the `plugin` op in the phase that builds it, 26 or 27) | the recording is read by phase 4's `run.ts` tests; the old palette is untouched |
| 4 engine core | `crossSearch.ts`, `forms.ts`, `places.ts`, `run.ts`, `useEngine.ts` | unit tests per module |
| 5 actions and typed list | `actions.ts`, `open.ts` (`typedMode`, `formMode`) | typed mode off by default |
| 6 labs, one per phase | `plugins/<id>.ts` + view + its tests | lab tests ported in test-only batches of at most fifteen files (O5, O11; 12.3) |
| 7a signals and open key | `store.ts` (`paletteOpen` is the one open signal), `launcherModel.ts` (`createLauncherState(storage, open?)`), `launcher.ts`, `commands.ts`, `Frame.tsx` (`:139` calls `pressOpenKey`) | `launcherModel` tests, `menusCore.test.ts`, `vitest run` on `launcher*` |
| 7b seed writers | `callOpen.ts`, `sayItRun.ts`, `nativeAppMenu.ts`, `barPanes.ts`, `picker/open.ts` (every seed write goes through `openPicker`) | tests of those files |
| 7c mounts | `Launcher.tsx` (the facade), `FrameOverlays.tsx`, `App.tsx`, `main.tsx`, `palettePrefetch.ui.test.ts` with `Main.idlePrefetch` (one batch, 12.3) | `launcherNumbers.ui.test.ts` unedited, popups audit |
| 7d menus and occlusion | `state/menus.ts`, `menusCore.ts`, `menusCore.test.ts`, `occlusion.ts`, `popups.audit.test.ts` | `menusCore`, popups audit |
| 7e delete and flip | delete `Palette.tsx` and `palette.css`, remove every reader of `formMode` and `typedMode` (the declarations are deleted in roadmap phase 105a), repoint the source-text tests (`leadTile.test.ts`, `paletteFit.test.ts`, `palette.actionSource.ui.test.ts`, `trustLedgerKeyboard.ui.test.ts`, `computerOnlyBar.ui.test.ts`, in batches of at most fifteen, 12.3) and `tools/lint-style-baseline.json` | importOrder, popups audit, full gate |

`Palette.tsx` re-exports `buildItems`, `optionId`, `rowKeyHint`, `phoneLeftOut`, `settingsSectionItems`, `ItemMark`,
`LEAD_KINDS` until phase 7, so none of the 79 importers breaks before the cut-over. `PalettePins.tsx:14-15` repoints its
dynamic import to `picker/items` in phase 3 (the move of the item builders) and the test imports at `palette.actionSource.ui.test.ts:56-57` in phase 7.

**Numbering.** "Phase 6", "7a" to "7e" and the other phase names in this contract are the first contract's seams (table above). The roadmap's phases are the numbers to work by: 7e is roadmap phases 84 (the cut-over) and 99 (delete `Palette.tsx`); "6, labs, one per phase" is roadmap phases 27 to 34 and 49 to 56; 3b (run recording) is roadmap phase 11 and 4 (engine core) is phases 12 to 20; Plan 1 is phases 1 to 20, and the engine is partial at the end of it (9.5). **Verify.** The Verify column is shorthand. The commands an agent runs are in Plan 1's Global Constraints: `node tools/typecheck.mjs --filter @mini/shell`, `node tools/test-js.mjs --filter @mini/shell`, `pnpm lint`; agents do not run `tools/gate.sh` (it calls git).

Temporary switches: `typedMode` and `formMode: "pane" | "step"` (12.1). Their readers are removed in roadmap phases 102 to 105; the declarations (the `typedMode` export in `open.ts`, the `formMode` field of `EngineProps` in `types.ts`) are deleted in roadmap phase 105a (12).

### 1.3 The recording and test seams

* `__golden__/rank.json` is recorded from `legacyBuildList` (a frozen copy of today's grouping code) for about 20 queries:
  `{ queries: { [q]: { groups: [key|kind, title, itemIds[]][], flat: string[], found: number, noMatch: boolean } } }`.
  A query listed in `PENDING` (a lab not yet ported) is skipped, never silently passed. Every query is recorded with `locked: false`; a few are also recorded with `locked: true` (4.1 step 2), and the locked entries must hold no `action` row.
* `__golden__/run.json` is recorded in phase 11 from the old palette's run switch (`run` and `runSystem` in `Palette.tsx`) with a spy harness: for each row kind in the 9.2 switch, and for the `row` op of `RunAgain`, it records which store call, command, `runAction`, `openApp`, effect or `dispatchPalettePayload` the old code makes, in order, and whether the sheet closed before or after it. The `action` and `plugin` ops of `RunAgain` are listed as pending (`RUN_PENDING`); the `action` op gets its own test file in phase 24a and the `plugin` op in the phase that builds it (26 or 27, undecided, 9.5). `run.ts` is tested against the recording in phases 14 and 15. The recording is frozen once recorded and never edited; where the contract changes an outcome on purpose it is listed in 12.2 and carried by the owning phase's own test.
* `testkit.ts` exports `mountPicker(opts)`; `exerciser.ts` drives key sequences. DOM tests are `*.ui.test.ts` with
  `// @vitest-environment happy-dom`. Tests must be named `*.test.ts` (`include: ["src/**/*.test.ts"]`; `.tsx` tests are
  skipped). One file: `cd ui/shell && node_modules/.bin/vitest run <file>`.
* `importOrder.ui.test.ts` imports every non-test module first in a fresh graph, so `picker/*` has no import cycle: `types`
  imports nothing from the other picker files; `placeLabels` imports only `types` (a type); `items` imports `types`, `placeLabels` and state;
  `rankPool`, `crossSearch`, `forms`, `actions`, `risk`, `digits` import only `types` (and state); `places` imports `types`, `placeLabels` and
  `rankPool` (it re-exports `scopeOf` and `PLACE_LABELS`); `run` imports those and `risk`/`digits` (it asks through `risk`, picks through `digits`); `registry` imports `types`; `useEngine` imports all of them.
* Tests that read source as text and break when code moves: `leadTile.test.ts:9,21-30` (`LEAD_KINDS`, two `ItemMark` lines),
  `popups.audit.test.ts:32-33` (line 32 holds `occlude("palette")` in `frame/Palette.tsx`; line 33 holds `useOverlayHold("launcher")` in `Launcher.tsx`), `paletteFit.test.ts` (reads a source file),
  `tools/lint-style-baseline.json:481-483` (`"ui/shell/src/frame/Palette.tsx": { "spacing": 1 }`). Each is repointed in phase 7.

### 1.4 Guards carried over from the first contract (restored; each is a checklist item of the phase named)

- **Interface freeze (phase 6 onward).** Once the bar, kin and reel plug-ins have landed (roadmap phases 27 to 33; the freeze takes hold after phase 34), a change to `picker/types.ts` needs a written reason in the commit message and a line in 17. A change that only one lab needs is refused (it goes in 16 with options).
- **No lab code outside `plugins/` (phase 6).** A source test greps every file under `frame/picker/` except `plugins/`, and `commandsLoader.ts`, for static imports of `plugins/` and of lab modules (11, "Tests this serves"). Its allow-list is `frame/palette/linkRow.ts` (link is core, O4) and `frame/palette/barPanes.ts` (the pane anchor shared by `bar` and `barAnswers`, 10.2); every other lab file is reached only through a literal `import()` in `registry.ts`. The list is not final: `palette/agentSkills.ts` (imported by `run.ts`), `frame/paneCommands.ts`, `frame/commands.ts` and `picker/rest.fixtures.ts` also reach lab modules, and must join it or be changed before phase 60 (roadmap, open items for Plan 3); Plan 1 does not decide it.
- **Selectors that name `.palette` (phase 7d).** The picker's panel is `.lc-panel` and its scrim is `.lc-scrim`. Every place that names `.palette` must also name `.lc-panel`, or be deleted with `Palette.tsx`. Found by search of `ui/shell/src` (not traced one by one): `frame/palette/insert.ts:23` (`el.closest(".palette")`), `frame/focusReturn.ts:19`, `frame/FirstHint.tsx:20`, `frame/SayItBar.tsx:28` (`.palette.si`: the say-it bar is its own component and keeps its class), `styles.css:294,363,364,582`, `frame/native.css:12,72,82`, `frame/recallClue.css:33`, `frame/palette/bar.css` (`.palette.anchored`), the four frames' overlay lists (`frames/wall/wall.css:284`, `poster/poster.css:29`, `lamp/lamp.css:228`, `island/island.css:334`), and `state/packStyle.ts:21-22` (the `palette` and `palette-item` hooks that themes may target). `motion.css:17,34,42` already names `.lc-panel` and `.lc-scrim`. `tools/lint-style-baseline.json:481-483` is repointed in 7e.
- **The seed chip's description (phase 6).** `aria-describedby="pal-seed"` is `FieldAttrs.describedBy` from bar (2.9), and the chip keeps `id="pal-seed"` (`P:1885`).
- **Phase 7d adds** the selector list above, the `occlusion.ts` constants of 12.2 item 6, and `popups.audit.test.ts:32`.

### 1.5 Names that leave `Palette.tsx` and where each lands (checked by search in `Palette.tsx`)

| Today (`Palette.tsx`) | Lands in |
|---|---|
| `copyAnswer` (`:172`), which calls `answerCopy` (`:173`, imported from `palette/barAnswers`) | private to `plugins/barAnswers.ts` (9). `answerCopy` itself stays in `palette/barAnswers.ts`. |
| `showPastedHand` (imported from `./PastedHand`, `:40`; called after a pasted action ran with status "ok", `:1206`) | the copycall plug-in's `afterRun` (`PickerPlugin.afterRun`, 2.10). |
| `editingSnippet` (`:375`; the "New snippet" toggle, `:1925-1926`) | engine state of the `snippets` place: `FormState` kind `snippets-editor` (6). It has no Esc rung, as today (7.1). |
| `reelStops` (`:50`, used at `:498` with the floating filter `!(standalone && st.id === "themes")`) | reel's `pool().replace` and `place()`; the filter is reel's own (10.2). |
| `peersNow` (`:666`, `labKin.value ? peerWindows.value : null`) | kin's `read` (its `snap.peers`) and kin's `poolKey()` (4.2). |
| `scopedClue` (`:488`, `{id, name}` when `scopedOn`) | `PlugCtx.workspace` (the engine's) read by recall's `place()` for the clue place and by recall's `workspace()`. |
| `currentHits` (`:683`, from `state/crossSearch.ts`) | the engine's `shownCross` filter (`PlugCtx.shownCross`, 2.10; `crossSearch.ts` of 5 is the wrapper). |
| `FirstHint.tsx`, `SayItBar.tsx`, `state/packStyle.ts` | not code moves: selector fallout, listed in 1.4. |

Two names, `stepInto` and `selectionFrom`, are not in `ui/shell/src` at all (searched `*.ts` and `*.tsx`), so they have no row.

## 2. Types (`picker/types.ts`)

Declarations only. Names that exist today keep their name and shape. Discriminants follow the old contract: `Place.kind`,
`FormState.kind`, `RunPlan.kind`, `RunAgain.op`, `Effect.do`, `Intent.type`, `FormEvent.type`.

### 2.1 Imports and re-exports

```ts
import type { ComponentType } from "preact";
import type { ReadonlySignal } from "@preact/signals";
import type { ActionInfo, Context } from "@mini/types";                          // Context: sdk/types/index.ts:336
import type { CaretSpot, Said } from "../palette/insert";                          // frame/palette/insert.ts:13, :67
import type { LassoSelection } from "../../state/lasso";                            // state/lasso.ts:52
import type { PaletteItem, PaletteKind, Scope, UsageCounts } from "../../state/rank"; // rank.ts:7, :13, :11, :52
import type { FormValues } from "../../state/schema";                               // schema.ts:19: Record<string, string | boolean>
import type { CalcResult } from "../../state/calc";                                 // calc.ts:7
import type { Quicklink, QuicklinkMatch } from "../../state/quicklinks";            // quicklinks.ts:5, :6 (`Quicklink` is for `EngineHost`, 2.9)
import type { CrossHit, CrossKind, CrossResult } from "../../state/crossSearch";    // CrossHit, CrossKind: imported from there by P:75; CrossResult: crossSearch.ts:182 (for `EngineHost`)
import type { PaneSkill } from "../palette/agentSkills";                            // agentSkills.ts:28 (for `Pools` and `EngineHost`)
import type { ClipboardEntry, SystemApp } from "../../state/desktopBridge";         // desktopBridge.ts:8, :16
import type { Snippet } from "../palette/content";                                  // content.ts:4
import type { RunPlan } from "../paneRun";                                          // paneRun.ts:56, unchanged
import type { LauncherGroups, NumberedTile } from "../../state/launcherModel"; // groupApps, numberedTiles; `LauncherGroups` and `NumberedTile` are exported (checked)
import type { BarPlacement } from "../palette/bar";                             // palette/bar.ts:25-37: { centre, top, width, tail }, all px

export type { PaletteItem, PaletteKind, UsageCounts } from "../../state/rank";
export type { RunPlan } from "../paneRun";
export type Plat = "mac" | "other";
```

`FormValues` was `Record<string, unknown>` in the old contract; the code says `Record<string, string | boolean>` (`state/schema.ts:19`),
so v2 imports the real one instead of redeclaring it. The `RunPlan` declared in the old contract is the one in `paneRun.ts:56-62`;
it is re-exported, not copied.

### 2.2 Rows, groups, places, requests

```ts
export type PaletteScope = Scope | "clipboard" | "windows" | "snippets" | "emoji";            // P:111
export interface PaletteGroup { kind: PaletteKind; title: string; items: PaletteItem[]; key?: string; head?: GroupHead } // moved from frame/palette/bar.ts:63 (re-exported there until phase 7)
/** A heading that is more than the title: today's `.pal-sec-app` (P:1963-1967). The view draws it from this and never tests a group key or a lab name. `groupByApp` groups (`palette/scope.ts:15`, a `ScopeGroup extends PaletteGroup`, so it already fits `PaletteGroup[]`) get `{ appId, label, count }` from the engine; a plug-in group (recall's "This workspace" group) sets `{ icon, label, count }` itself. `label` is the group's aria-label (`scopeGroupLabel` / `scopedRecallLabel`). */
export interface GroupHead { appId?: string; icon?: string; label: string; count: number }
export interface PaneRef { id: string; appId: string; appName: string }                       // focused.value + itemTitle(pane).app (P:529-530); null in the floating picker

export type PluginId = "bar" | "barAnswers" | "recall" | "reel" | "kin" | "sayit" | "intenttile" | "copycall";

export type CorePlace = Exclude<PaletteScope, "all">;                                         // the eight
export type Place =
  | { kind: "top" }                                                                           // the typed list ("all")
  | { kind: "scope"; scope: CorePlace }
  | { kind: "workspace" }                                                                     // "This workspace" (paletteScoped)
  | { kind: "plugin"; plugin: PluginId; id: string; arg?: string; from?: Place };           // reel stops, recall clue; `arg` is opaque to the engine. `from` is the place Esc goes back to (the place the entry was made from, whenever that is not top); absent means the top list (7). A clue entered from "This workspace" carries `from: { kind: "workspace" }`, so a reel stop and a clue never need to know about each other

export interface OpenRequest { text: string; place: Place }                                   // the whole-window flag is NOT a field: `barWholeWindow` (palette/barPanes.ts:56) stays one live signal that bar's `read` reads (see 10.1, bar)
```

`openLauncher()` after the merge passes `{ text: "", place: { kind: "top" } }`. "Open app…" is `openPicker({ place: { kind: "scope", scope: "apps" } })` (12.2). `OpenRequest` has no `window` field on purpose: `windowBarKey` (`barPanes.ts:65-68`) writes `barWholeWindow` and then `paletteOpen`, and the module's own effect (`barPanes.ts:58`, `if (!paletteOpen.value) barWholeWindow.value = false`) resets it on every close, however the picker closes, so nothing in `open.ts` or the engine resets it. Bar's `read` reads the signal live (10.1).

### 2.3 Results from other apps

```ts
export interface CrossView {
  q: string;                          // trimmed query these hits answer; "" = nothing asked
  workspace: string;
  hits: readonly CrossHit[];
  failed: readonly string[];
  tag?: string;                       // the plug-in place searched under (reel stop id)
}
export interface CrossRequest {
  query: string;                      // trimmed
  actions: readonly ActionInfo[];     // an empty list closes the gate (P:505)
  locked: boolean;
  scope: PaletteScope;                // searched only for "all"
  kinds: ReadonlySet<CrossKind> | "off" | null;   // null = every source; "off" = none (reel Themes)
  tag: string | null;
  context: () => Context | undefined; // read when the timer fires, not at start (P:516). A `Context` object, as `searchWorkspace` takes (state/crossSearch.ts:189); a bare string would drop account, org and project
}
```

### 2.4 Rank input and output

```ts
export interface Pools {
  all: readonly PaletteItem[];            // buildItems(actions); includes the cairn settings rows
  actions: readonly ActionInfo[];
  calc: CalcResult | null;                // calculate(raw query), top list only
  links: readonly QuicklinkMatch[];       // gated by !locked
  clipboard: readonly ClipboardEntry[];
  clipHeld: boolean;                      // only whether copies were held back; the "Turn on" banner follows `clipboardKeep`, not `clipHeld`
  snippets: readonly Snippet[];           // BUILTIN_SNIPPETS are added inside buildList
  sysApps: readonly SystemApp[];
  tiling: readonly PaletteItem[];         // buildTilingItems() when desktop or standalone
  system: readonly PaletteItem[];         // buildSystemItems(!locked)
  link: PaletteItem | null;               // linkRow(q, installed); null when locked. Core, not a lab
  skills: { paneId: string; itemId: string; skills: readonly PaneSkill[] } | null;   // Agent pane only. Core
  installed: ReadonlyMap<string, { name: string }>;    // appById
  now: number;                            // for formatRelativeTime
}

export interface BuildListInput {
  query: string;                          // RAW, untrimmed
  place: Place;                           // scope = scopeOf(place); workspace counts as top when locked or standalone
  now: number;
  locked: boolean;                        // standalone && session.locked (P:404)
  standalone: boolean;
  workspace: { id: string; name?: string };
  agent: { id: string } | null;           // null when locked
  pane: PaneRef | null;
  usage: UsageCounts;
  cross: CrossView;
  pools: Pools;
  snaps: Readonly<Partial<Record<PluginId, unknown>>>;   // read(env) result per loaded plug-in
  plugins: readonly PickerPlugin[];                      // loaded and on, in ENTRIES order
}

export interface BuiltList {
  groups: PaletteGroup[];
  flat: PaletteItem[];
  found: number;                          // other-app rows shown; feeds the reel pill
  noMatch: boolean;                       // the verdict a plug-in gave in ListEdit.noMatch; false when none did
}
/** The groups plug-ins show at rest. `leadsReturn` is the id of the group whose first row Return opens ahead of the first tile (kin's found row, an asked undo), or null. */
export interface RestList { groups: PaletteGroup[]; leadsReturn: string | null }
```

### 2.5 Forms and confirmations (shape here, reducer in `forms.ts`)

```ts
export type FocusTarget = "field" | "first-field" | "primary" | "back";
export interface RunOpts { fromList?: boolean; asked?: boolean; pastedId?: string; undoId?: string; viaBar?: boolean; digit?: boolean }   // `digit`: the pick came from Mod+digit (9.4); a row whose owner wants a look first answers `stay: [move]` instead of running

/** What "go" does after an ask, as data. */
export type RunAgain =
  | { op: "row"; item: PaletteItem; opts: RunOpts }                                     // run(item, {...opts, asked: true}). Carries the row itself, as it was when the ask went up: the list can change while the ask is up (cross hits land, a pin flips), so a lookup by id could miss. `run.ts` never looks a row up for an ask
  | { op: "action"; actionId: string; input: Record<string, unknown>; viaBar: boolean }  // the closure `() => go(true)` at P:1146, which needs the computed input
  | { op: "plugin"; plugin: PluginId; name: string; arg?: unknown };

export type FormState =
  | { kind: "idle"; suggest?: { rowId: string; values: FormValues; filled: readonly string[]; said: string | null } }   // `suggest`: a plug-in's fill for the row that is selected but not yet stepped into (bar's pane fill runs while the row is only selected, P:961-985). `show` for that `rowId` opens with it as the overlay; a `row` event for another row clears it
  | { kind: "fields"; title: string; rowId: string; action: ActionInfo; values: FormValues; touched: ReadonlySet<string>; errors: Readonly<Record<string, string>>;
      overlay: FormValues; filled: readonly string[] }                       // `overlay`: values a plug-in suggested (the bar's pane fill, P:966-985), shown over `values` and never written into the draft or `touched`. `filled`: keys that are already answered from the overlay or from a words row; `first-field` skips them (P:975)
  | { kind: "confirm"; title: string; rowId: string; action: ActionInfo; input: Record<string, unknown>; destructive: boolean; why: string;
      form: Extract<FormState, { kind: "fields" }> | null }   // `form`: the draft the confirm came from, so Back returns to it (P:1636-1655: the fields stay on screen under the confirm box); null when there was none (the bar's asked undo)
  | { kind: "ask"; title: string; rowId: string; sentence: string; label: string; danger: boolean; question: boolean; name?: string; then: RunAgain }
  | { kind: "fill"; title: string; snippetId: string; fields: readonly string[]; values: Readonly<Record<string, string>> }
  | { kind: "snippets-editor" };

export interface FormSeed { values?: FormValues; touched?: readonly string[]; filled?: readonly string[]; alwaysConfirm?: boolean }   // `filled`: keys a words row already answered (`wordsNow`, P:970-974)

export type FormEvent =
  | { type: "show"; row: PaletteItem; action: ActionInfo; seed?: FormSeed }
  | { type: "edit"; key: string; value: string | boolean }                // clears that field's error and a confirm, not an ask
  | { type: "plan"; plan: RunPlan; rowId: string; action: ActionInfo }
  | { type: "ask"; ask: Extract<FormState, { kind: "ask" }> }
  | { type: "suggest"; rowId: string; values: FormValues; filled: readonly string[]; said: string | null }   // sets `overlay`, `filled` and the "filled from the pane" line when the form for `rowId` is open; while the state is `idle` it is kept in `idle.suggest` (above) for that row. An empty `filled` clears all three. Dispatched by a plug-in from its `effects` slot (2.10), so the draft and `touched` stay as the person typed them. An event for a row that is no longer the form's row or the selected row is dropped
  | { type: "confirm"; rowId: string; action: ActionInfo; input: Record<string, unknown>; destructive: boolean; why: string }   // puts a confirm step up without a press: the bar's asked undo (P:998-1005). `why` comes from `confirmWhy` (section 6), which is declared today at `paneRun.ts:78`; Task 12 moves it into `picker/forms.ts` and leaves `export { confirmWhy } from "./picker/forms"` at `paneRun.ts`. It was never in `state/launcherModel.ts`. A `plan` event builds its own `why` the same way
  | { type: "editor"; open: boolean }
  | { type: "fill"; snippetId: string; title: string; fields: readonly string[] }
  | { type: "back" }
  | { type: "row"; rowId: string | null }
  | { type: "query" }
  | { type: "confirmed" };

export interface FormStep {
  state: FormState;
  focus: FocusTarget | null;
  said: string | null;
  run: { action: ActionInfo; input: Record<string, unknown>; asked: boolean; rowId: string; opts: RunOpts } | null;
}
```

### 2.6 Effects and the Actions menu

```ts
/** The engine's own one-press acts, so a view never calls app code. */
export type CoreAct = "unlock" | "keep-clipboard" | "clear-clipboard" | "widen" | "retry" | "snippet-editor" | "library" | "manage-apps";
//  unlock: close(); sendMenubarAction("open") (P:1910)            keep-clipboard: setKeepClipboard(true) (P:1915)
//  clear-clipboard: core entry and footer button                  widen: paletteScoped = false (P:1906)
//  retry: loadFull (P:2042)                                       snippet-editor: toggle (P:1925)
//  library: close(); openCore("library")                          manage-apps: close(); openCore("library", "installed")  (Launcher.tsx, the sheet's footer and no-match button)

export type Effect =
  | { do: "run"; opts?: RunOpts }                                          // the row's main action (Return)
  | { do: "step"; place: Place }
  | { do: "arrange"; appId: string; target: "attach-right" | "split" | "dock-bottom" | "window" }  // state/launcher.ts arrangeApp
  | { do: "pin"; appId: string; on: boolean }                              // togglePin (state/launcher.ts); the bar's pinned COMMANDS are {do:"plugin", plugin:"bar", name:"pin"}
  | { do: "route"; route: string }
  | { do: "copy"; text: string; said?: string; toast: boolean }            // toast = copyText's showToast (P:179); false when standalone
  | { do: "core"; act: CoreAct }
  | { do: "deliver"; text: string; said: Said }                            // snippet or symbol: deliverText(spot, ...) AFTER close, on a 0 ms timer (P:1260-1265)
  | { do: "standalone"; payload: Record<string, unknown> }                 // dispatchPalettePayload (state/desktopBridge.ts:274): kinds action, agent, command, openUrl, route, view
  | { do: "again"; again: RunAgain }                                       // the second press of an ask: runs `then`
  | { do: "hit-run"; kind: "recipe" | "bot"; ref: string }              // a cross hit's own run button (`runHit`, P:1127-1148). `run.ts` finds the action (`RECIPE_RUN` or `BOT_TRIGGER`), waits for the host's full row when only the slim one is loaded (`fullList.current ?? api.actions()`; a miss says "No app provides that action."), builds the input (`{ id: ref }`, or `botTriggerInput(a, ref)`, `state/crossSearch.ts:161`), refuses an over-long one (`tooLong`), asks first when the action is risky (`RunAgain {op:"action"}`, `isRisky`), then closes and runs it with `viaBar` (the floating picker: `Effect standalone`)
  | { do: "command"; id: string }                                          // after close: `runCommand(id)`; in the floating picker `dispatchPalettePayload({ kind: "command", command: id })` (P:1588-1590). Only valid in `RunResult.then` (below)
  | { do: "plugin"; plugin: PluginId; name: string; arg?: unknown };       // routed to plugin.act(name, arg, env)

export interface RowAction { id: string; label: string; icon?: string; hint?: string; danger?: boolean; effect: Effect }
export interface ActionsCtx {
  locked: boolean; standalone: boolean;
  installed: ReadonlyMap<string, unknown>;
  pinnedIds: readonly string[];
  arrange: (appId: string) => readonly unknown[];          // arrangeOptionsFor; impure, sampled by useEngine
  hasAction: (actionId: string) => boolean;                // an installed action by id (today's `has(RECIPE_RUN)`, `has(BOT_TRIGGER)`, P:1751, P:1760); sampled by useEngine
  sourceOf: (appId: string) => string | null;              // `actionSource(appId, apps.value)` (palette/actionSource.ts:11): "Add-on" or the other kind's name, null for an app's own action; sampled by useEngine
}
/** What the Actions menu shows above its entries for the selected row, and the line the selected row carries in the list. It replaces the detail pane's header (P:1618-1640) and its per-kind sentences (P:1692-1760). Built by `rowInfo` (8) from the row; pure. */
export interface RowInfo {
  rowId: string;
  sub: string;                                             // `item.sub`, the mono line under the title (P:1625)
  pills: readonly { label: string; tone: string }[];       // an action: the side-effect pill (the words and tones of `Palette.tsx`'s `SIDE_LABEL` and `SIDE_KIND`, declared again in `actions.ts`), then the app name; a system app: its bundleId. The source badge (`sourceOf`) is a pill too, so an Add-on action shows it before any confirm
  runsAs: string | null;                                   // `runsAsLine(a, { pasted, confirmRisky: true })` (P:1661); actions only
  description: string | null;                              // `a.description`
  body: string | null;                                     // the full text a row stands for: a clipboard entry's text (the `.mono-box`, P:1672), a hit's url or ref (`h.ref` with `:line` for a file), a system app's path
  line: string | null;                                     // `rowLine(item, { installed })` (3): the per-kind sentence ("Opens this note in Notes.")
}
export interface ActionsMenu { rowId: string; query: string; entries: readonly RowAction[]; sel: number }   // entries already filtered, at most MENU_MAX
```

`again` is new in v2. The old contract had `RunAgain.hit` for `runHit` (`P:1139-1148`); that closure is `() => go(true)` and needs the
computed `input`, so it is `RunAgain {op:"action"}`. Something has to run a `RunAgain` after the second press, and that is `Effect again`.

### 2.7 Keys and intents

```ts
export interface KeyData {
  key: string; code: string;
  mod: boolean;                                            // modPressed(e): Cmd on a Mac, Ctrl elsewhere
  metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; repeat: boolean;
  isComposing: boolean;                                    // an IME is composing: the engine ignores the key before any plug-in sees it, as the sheet does today (Launcher.tsx digit handler); also decides `repeat` for digits (9.4)
  plat: Plat;                                              // "mac" or "other". The old palette's view maps its `PlatformKind` with `osOf(kind) === "mac" ? "mac" : "other"`; a plug-in that needs a `PlatformKind` maps back itself
  field: { value: string; selectionStart: number; selectionEnd: number } | null;   // the search field; null when it does not have focus
}

export type Intent =
  | { type: "text"; value: string }
  | { type: "moveTo"; to: number | "next" | "prev" }   // the selection goes to a place in the list
  | { type: "moveId"; id: string }                        // the selection follows a row by id; lazy: it takes effect on the next list (13). The view sends it when a rest row takes focus
  | { type: "run"; rowId?: string; opts?: RunOpts }
  | { type: "ask-agent" }                                  // Cmd/Ctrl+Return (P:1574-1583)
  | { type: "step"; place: Place; keepText?: boolean }
  | { type: "back" }                                       // Esc: one rung, by escStep
  | { type: "menu"; open: boolean; rowId?: string }
  | { type: "menu-text"; value: string }
  | { type: "menu-pick"; entry: number }
  | { type: "form"; event: FormEvent }
  | { type: "said"; text: string }
  | { type: "plugin"; plugin: PluginId; name: string; arg?: unknown }
  | { type: "placement"; plugin: PluginId; value: SheetPlacement | null }
  | { type: "key"; ev: KeyData }                           // anything the view does not handle itself; plug-ins see it first
  | { type: "handled" }                                    // a key a plug-in used with no other effect: always preventDefault; stopPropagation only when the plug-in's `KeyClaim.stop` says so (2.10)
  | { type: "focus"; target: FocusTarget }                 // sets `EngineView.focus` (bar's Tab to another pane puts the cursor back in the field, P:1566-1567)
  | { type: "core"; act: CoreAct }
  | { type: "close" };

export interface SheetPlacement {
  paneId: string | null;                                   // null: the whole window (`barWholeWindow`)
  anchor: string;                                          // the pane's app name: aria-label `Command bar for ${anchor}` (P:1876) and the `.pal-anchor` chip
  at: BarPlacement | null;                                 // today's value from `barPlacement(...)` (palette/bar.ts:25-40). null: whole window, or a pane narrower than BAR_MIN_PANE (420, bar.ts:8): drawn centred
}
export type Phase = "rest" | "typed" | "place" | "form";
```

The `menu`, `menu-text` and `menu-pick` intents are declared here with the rest, but Plan 1's `useEngine` does not handle them: its `EngineView.menu` stays `null`. Roadmap phase 37 adds the handling (`menu` opens the Actions menu for the highlighted row, or for `rowId`, and closes it again; `menu-text` filters its entries; `menu-pick` runs the chosen one; see 8), and phase 38 sends them from the sheet (the footer's `actions` hint of phase 39 also sends `menu`). The old palette keeps its own row menu and never sends them.

`SheetPlacement` is what `Palette.tsx:1876-1879` draws today (checked): the root gets class `anchored`, inline `left: centre px`, `width`, `--pal-top: top px`, and a `.pal-bar-tail` span at `left: tail px`. The sheet's `.lc-panel` is `position: fixed; left: 50%; top: var(--lc-top)` (`launcher.css:4`), so the view sets `left`, `width` and `--lc-top` inline in the same way, adds the `anchored` class and the tail span, and the css grows the `.anchored` and `.pal-bar-tail` rules for `.lc-panel` (those are in `palette.css`; not read). Three states: anchored (`at` set), whole window (`paneId: null, at: null`), a pane too narrow (`paneId` set, `at: null`, drawn centred). It applies at every phase once the cut-over has happened and is ignored while `typedMode` is off (the migration phases); it is dispatched in a layout effect before paint. The pane-fill width gate (`wW > BAR_DETAIL_MIN_W`, P:971) goes away with the detail pane (8); that is a recorded behaviour change.

### 2.8 Footer, notes, banners, empty state

```ts
export interface Hint {
  id: string;                    // core ids: "open", "actions", "esc", "tab". A plug-in hint with `replaces` swaps the core one.
  keys: string; text: string; replaces?: string;
  priority?: number;             // orders the footer: the sheet shows the first six hints in ascending `priority` (O9), and a hint with no `priority` sorts after those that have one and keeps the engine's order, except that a hint with `replaces` takes the `priority` of the core hint it replaces. `Footer.hints` holds every hint; only `Footer.tsx` cuts to six. The old palette shows today's hints, up to 10 (P:2045-2056), until the cut-over.
  intent?: Intent;               // present = a clickable control (copy call's "show calls"): tabIndex -1, onMouseDown preventDefault, refocus the field after (P:2048-2052)
  pressed?: boolean; ariaKeys?: string;
}
export interface Note { id: "too-long" | "incomplete" | "left-out"; text: string; icon: string; role?: "note" | "status"; where: "list-end" | "footer"; action?: { label: string; intent: Intent } }
//  too-long: footer. incomplete: footer, role "status", action Retry (core "retry"). left-out: where "list-end", role "note" (P:2025-2030: outside .pal-foot).
export interface Footer { primary: string | null; hasActions: boolean; hints: readonly Hint[]; esc: "back" | "clear" | "close" }
export interface Banner { id: "locked" | "clipboard-off"; text: string; action?: { label: string; intent: Intent } }

/** What the typed list shows when nothing matches. Core (owner decision O2); the bar adds its web row to the list itself. */
export interface Empty {
  kind: "no-match" | "no-apps" | "searching" | "scoped-empty" | "nothing-yet";
  text: string;                       // no-match: `Nothing matches "${q}".` (P:1854); no-apps: "No apps are installed in this workspace."; searching: `Searching ${workspaceName || "this workspace"}…` (P:1853); scoped-empty: `scopedEmpty(q, CROSS_MIN_CHARS, workspaceName)` (palette/scope.ts:51); nothing-yet: "Nothing to show yet." (no query, a place with no rows)
  askAgent: boolean;                  // "Ask the agent instead": agent && q && not workspace-scoped (P:1955); false for searching, scoped-empty, nothing-yet
  library: { label: "Find it in the Library" | "Open the Library"; act: "library" } | null;   // null in the workspace place, as today (P:1955 offers no Library there)
}
//  The muted line the bar shows ABOVE rows when its verdict says nothing in Mini matches (P:1851, P:1954, class `pal-nomatch`) is not an `Empty`: it shows beside the web row, so rows exist. It is `EngineView.noMatchLine` (2.9), built by the engine from `BuiltList.noMatch`.
```

`Banner` has no `cross-failed` id; a failed cross search shows as `EngineView.cross.notice` (the muted line, `P:2011`).

The core `tab` hint ("⇥ edit fields") is shown today at all times, whether or not the selected row has fields, unless the bar's Tab hint replaces it (`P:2045`: `tabTo?.next && !q` gives "⇥ next pane", or "⇥ onto the pane" with the whole window on). In v2 core drops the `tab` hint when `formMode` is `"step"`, because Tab inside a form is then the browser's (10.3 row 10b) and the hint would promise a jump that does not happen; during the migration (`formMode: "pane"`) it stays as today. Bar's hint has `replaces: "tab"` and is returned only when `tabTo.next` is non-null and the text is empty, as today. Recorded in 12.2 as a change: with `formMode: "step"` and no bar, the footer no longer says "⇥ edit fields".

Core hints carry `priority` `open` 10, `actions` 20, `esc` 30 and `tab` 40; a plug-in hint that sets no `priority` sorts after them, so when more than six apply the plug-in hints are the ones cut. A hint with `replaces` that sets no `priority` takes the `priority` of the core hint it replaces (bar's Tab hint takes `tab`'s 40). Phase 39 builds the core hints in `useEngine.ts` with these numbers. A plug-in that must beat a core hint sets a lower number. `Note`s and `Banner`s are not hints and do not count toward the six.

### 2.9 Engine view

```ts
export interface EngineView {
  phase: Phase;
  query: string;
  place: Place;
  chip: string | null;                    // place chip, or the form's title
  list: BuiltList;                        // empty at rest
  rest: RestList;                         // the rest groups (core's skills group and plug-in groups: 4); empty groups when none
  restFlat: readonly PaletteItem[];       // the rest groups' rows in order: what Return, ⌘Z and the digit chips see at rest
  restCur: PaletteItem | undefined;       // the rest row that has focus (the view reports it with `moveId` on focus, 13); undefined when a tile or the field has it
  sel: number;
  target: PaletteItem | undefined;        // the row Return would run now: typed or in a place, `cur`; at rest, `restCur`, else the first row of the group `rest.leadsReturn` names (an asked undo, kin's found row), else undefined (Return then opens the first tile). Bar's `effects` slot reads it, not `cur`: at rest an asked undo is `flat[0]` of the rest list while `cur` is undefined (P:998-1005)
  draft: { rowId: string; values: FormValues; filled: readonly string[] } | null;   // what the form of `target` would open with before anyone steps in: the action's `initialValues`, then the owning plug-in's `form` seed (a words row's text, `seededValues`, P:955-979); null unless `target` is an action row with fields. Bar's pane fill reads it and answers with `suggest` (2.5); the dry run therefore sees defaults + words + overlay, as the detail pane's form does today
  info: RowInfo | null;                   // the info of `target` (2.6); drawn under the row's title and above the Actions menu's entries
  cur: PaletteItem | undefined;           // undefined at rest: no aria-activedescendant (launcherNumbers test 5). Plug-in `KeyCtx.cur`/`flat` at rest are `restCur`/`restFlat` instead
  noMatchLine: string | null;             // `Nothing in Mini matches "${q.trim()}".` (P:1851) when `list.noMatch`; drawn above the rows
  form: FormState;
  menu: ActionsMenu | null;
  banners: readonly Banner[];
  notes: readonly Note[];                 // too-long (refusedLong, P:589), incomplete (with Retry), the phone's left-out line
  modHeld: boolean;                       // the digit chips (P:1996)
  typingTo: "insert" | "copy";            // `insert` only with a captured `spot`, not standalone, not after focusMoved (P:1259, P:1944)
  said: string;                           // the sheet's ONE live region: searchSaid at rest or in the apps list, else the palette's composition (P:2059). An `Intent said` (from a key claim or a run result's `stay`) shows at rest too, and wins over `searchSaid` until the text, place or selection changes; the three rest-time lines today ("The bar is now on X." after Tab, `P:1474`; "Removed the selected text." after Backspace on the seed chip, `P:1561`; the pin and unpin line, `flipPin`, `P:610`) are such intents, so none is lost. When both exist, the latest intent wins
  cross: { pending: boolean; notice: string | null; answered: { q: string; tag?: string } | null };
  footer: Footer;
  focus: { target: FocusTarget; rev: number } | null;   // the view applies it and ignores a repeated rev
  placement: SheetPlacement | null;
  pluginsLoading: boolean;
  locked: boolean;
  standalone: boolean;
  empty: Empty | null;
  count: string | null;                   // the sheet's `.lc-count` chip text, `${shown} of ${installed}`; null at rest
  apps: LauncherGroups;                   // the memoised `groupApps(...)` result the grid, `results`, `first` and the numbered tiles read (Launcher.tsx:113-115 recomputes it per render today)
  numbered: readonly NumberedTile[];      // `numberedTiles(apps)`: what ⌘/Ctrl+1-9 pick when no plug-in `numbersList` applies (9.4)
  digits: Readonly<Record<string, number>>;   // row id (or app id for a tile) -> its digit 1-9: the chips follow whichever numbering wins (9.4); `modHeld` shows them
  field: FieldAttrs;                      // the search field's placeholder and `aria-describedby`; at rest always today's sheet wording (O3)
  placeholder: string;                    // the RESTING wording: `Search ${installed} ${installed === 1 ? "app" : "apps"}`, or "Search apps" when installed is 0 (owner decision O3). `field.placeholder` equals it at rest
}
/** `placeholder`: outside rest the typed field today shows `scopedOn ? Search <ws> : place ? "Do something in ${anchor}, or search everything" : useFittingPlaceholder(input, PLACEHOLDERS)` (`P:1890-1891`, `P:397`). In v2: core's typed value is `placeholder = PLACEHOLDERS[0]` and `fit = PLACEHOLDERS` (the three strings at `P:113`, longest first); the VIEW owns the input element, so it shows the longest of `fit` that fits with `useFittingPlaceholder` (`paletteFit.ts:53`) and falls back to `placeholder` when `fit` is empty. The workspace place (core) sets `placeholder = Search ${workspaceName || "this workspace"}` and `fit = []`. The anchored string (`Do something in ${anchor}, or search everything`) is bar's, because `place` is the `BarPlacement` (`P:872`): bar's `field` hook returns `{ placeholder, fit: [] }`. At rest the sheet's wording wins (O3) and `fit` is `[]`. `describedBy`: ids appended to `pal-hints` (P:1892 adds `pal-seed`). */
export interface FieldAttrs { label: string; placeholder: string; fit: readonly string[]; describedBy: readonly string[] }   // `label` is the field's aria-label: "Search apps" at rest (O3), "Search, open or ask" otherwise (P:1891); `fit`: see above
/** TEMPORARY (Plan 1 only, Task 18; deleted with `ranked` at the cut-over): what the old palette already loads, so the engine does not load it twice (`palette.incomplete.ui.test.ts:58,62` asserts `api.actions` is called once after mount and twice after Retry). With `host`, the engine runs no loader and depends on the individual fields; without it (the sheet, tests) the engine loads everything itself. */
export interface EngineHost {
  actions: ActionInfo[];
  cross: CrossResult & { q: string; source?: string };
  links: Quicklink[];
  usage: Map<string, number>;
  paneSkills: PaneSkill[];
  snippets: Snippet[];
}
export interface KeyOutcome { prevent: boolean; stop: boolean }   // `prevent` and `stop` are the `preventDefault` and `stopPropagation` the view calls on the real event (10.3). Permanent
/** TEMPORARY (Plan 1 only, Task 20; `rows` and this type are to go, `key` stays; no roadmap phase deletes them yet, 16 item 23): the old palette's rows, which the engine's own list does not hold at rest (caveat C1). */
export interface KeyRows {
  readonly flat: readonly PaletteItem[];            // the rows the old palette shows, in order
  readonly hasFields: boolean;                      // the old `fields.length > 0` for the selected row (P:936)
  readonly run: (row: PaletteItem) => void;         // the old `run(row, { fromList: true })`
}
export interface EngineProps {
  standalone: boolean;
  formMode: "pane" | "step";          // temporary; its readers are removed in roadmap phases 102 to 105, the field is deleted in phase 105a
  host?: EngineHost;                  // temporary (Task 18); no roadmap phase deletes it yet (16, item 23)
  legacyEscClearsText?: boolean;      // temporary (Task 20): the old palette's own text rung (`barOn`, a lab switch in Palette.tsx); when unset the engine uses true, so typed text clears before Esc closes (7.1, O8). Deleted in phase 99b
  legacyClose?: () => void;           // temporary (Task 20): the old palette closes by its own `close()` (`Palette.tsx:411`), not by unmounting. Deleted in phase 99b
}
export interface Engine {
  view: EngineView;
  dispatch(intent: Intent): void;
  /** The view calls this for a keydown it does not handle itself, and then `preventDefault` / `stopPropagation` per the outcome (10.3). `Intent { type: "key" }` is the same function with no rows and the outcome dropped. `rows` is temporary (Task 20). */
  key(ev: KeyData, rows?: KeyRows): KeyOutcome;
}
```

### 2.10 Plug-in interface

```ts
export interface PlugCtx {
  query: string; trimmed: string; place: Place; scope: PaletteScope; locked: boolean; standalone: boolean; now: number;
  workspace: { id: string; name?: string };
  pane: PaneRef | null;                   // engine-owned; independent of every lab (skills and the head's pane name use it with the bar off)
  agent: { id: string } | null;
  usage: UsageCounts;
  actions: readonly ActionInfo[];
  pool: readonly PaletteItem[];           // pools.all before ranking; [] at rest unless a loaded plug-in sets restNeedsPool
  recent: readonly PaletteItem[];         // the same pool, recency-ordered (ownCommands wants `[...recent, ...rest]`, paneRun.ts)
  cross: CrossView;                       // raw; `tag` says which place the hits answer
  shownCross: readonly CrossHit[];        // cross.hits after the engine's own filter (P:683); empty when cross search does not apply
}
export interface KeyCtx extends PlugCtx { cur: PaletteItem | undefined; flat: readonly PaletteItem[]; form: FormState; menuOpen: boolean }   // at rest `cur` is `EngineView.restCur` and `flat` is `restFlat`; typed, they are the list's

/** `items` = the ranked standard pool (kin counts here); `full` = every row that will show before a plug-in `add`; `skills` = rows of the engine's skills group. */
export interface ListBase { items: readonly PaletteItem[]; full: readonly PaletteItem[]; groups: readonly PaletteGroup[]; skills: number }
export interface PoolEdit {
  hide?: readonly string[];               // ids leaving `all` before ranking (bar: pins, the app's own commands)
  extra?: readonly PaletteItem[];         // joins the extra pool, before snippets and emoji (recall, intenttile)
  replace?: { items: readonly PaletteItem[]; found?: number; shape?: "kind" | "flat" };   // the whole list (reel, workspace recall)
}
export type Slot =
  | "front"
  | "end"                                                  // after the last group
  | "lead"                                                 // before the first group that is not calc or quicklink (P:853)
  | "after-pinned"                                         // index 1 when the engine moved a group to the very front because it has `Placed.pinned` (today only the asked undo: `Palette.tsx:859-866`, `first ? [rest[0] ?? first, kinGroup, ...] : [kinGroup, ...]`), else 0. It is tied to `Placed.pinned`, not to a group key, so it is not the bar's Pinned group (`PINNED_GROUP_KEY`) nor the sheet's pinned apps
  | { after: readonly string[]; else: Slot }               // after the first key of `after`, in the array order given, that is present in the list; none present: `else`. Not "the earliest of them in the list": today's answers go after `own`, else at `lead` (`P:828-841`)
  | { before: readonly PaletteKind[]; else: Slot };        // before the first group of these kinds with no `key`
export interface Placed {
  group: PaletteGroup;
  order: number;                          // read against ORDER (4)
  slot: Slot;
  pinned?: boolean;                       // moved to the very front by an undo opened from a toast (P:850-852); only when the engine really moved it
  takes?: readonly string[];              // item ids removed from every other group: "listed once" (kin)
  leadsReturn?: boolean;                  // at rest only: Return from the field opens this group's first row ahead of the first tile
}
export interface ListEdit {
  hide?: readonly string[];               // row ids removed from the assembled list, ranked or not (4.1 step 3); kin: rows beyond four, bar: "agent:ask"
  add?: readonly PaletteItem[];           // unranked rows appended, then grouped by kind (selection rows, web row)
  groups?: readonly Placed[];
  noMatch?: boolean;                      // this plug-in's verdict, copied to BuiltList.noMatch; the engine never computes it
  kindOrder?: readonly PaletteKind[];     // kinds moved to the front, in this order (no match: agent, web, verb)
  rewrite?: (groups: readonly PaletteGroup[]) => PaletteGroup[];   // runs at ORDER.rewrite, pure (bar: leadWithApp)
}
export interface PluginPlace { label: string; crossKinds?: ReadonlySet<CrossKind> | "off"; closeOnText?: boolean }   // same type as `CrossRequest.kinds`; absent = every source; "off" = none (reel Themes)

/** One result type for core and plug-ins. A form or a step travels as an intent in `stay`: `[{ type: "form", event }]`, `[{ type: "step", place }]`. */
export type RunResult = { closed: true; then?: readonly Effect[] } | { stay: readonly Intent[] };
/** `closed`: the engine closes first (`beforeClose` hooks, `open` cleanups, unmount), then runs `then` in the order given, so what a plug-in runs after close (recall's `Shift+Return`: `[{ do: "command", id }]`, P:1584-1590) has no lab code in the engine. `then` takes only `command`, `standalone`, `deliver` and `plugin` effects. */
/** What a plug-in's `key` returns: the intent, and whether the key also stops propagating. Every claim gets `preventDefault`; `stop` adds `stopPropagation` (the window's own keys behind the picker must stay put for those: P:1525-1595, 10.3). */
export interface KeyClaim { intent: Intent; stop: boolean }

/** Read once in the first render, before the field takes focus (P:368, P:573, P:619-622). Raw: no lab's rule in it. */
export interface Captured {
  focusedId: string | null;               // focused.peek()?.id
  lasso: LassoSelection | null;           // lassoSelection.peek()
  domText: string | null;                 // window.getSelection() text when its anchor is outside `.palette` and `.lc-panel`; else null
  spot: CaretSpot | null;                 // caretSpot(origin)
}
export interface ReadEnv {
  request: OpenRequest;                   // captured at mount; request.text !== "" means the open was seeded
  captured: Captured;
  query: string; actions: readonly ActionInfo[]; now: number; place: Place; locked: boolean; standalone: boolean; pane: PaneRef | null;
  agent: { id: string } | null;           // the installed Agent, null when locked: `askFromField` needs it (P:1574-1583); the same value as `PlugCtx.agent`
}
export interface OpenEnv extends ReadEnv {
  origin: HTMLElement | null;             // focused when the sheet opened, captured in the first render
  dispatch: (i: Intent) => void;
  touch: () => void;                      // the plug-in's own state changed: read() runs again, the list recomputes
  focusMoved: () => void;                 // the person moved focus to a front view: forget `captured.spot`; on close focus the front view instead of `origin`
}
export interface RunEnv extends OpenEnv {
  view: EngineView;
  close: () => void;
  alive: () => boolean;                   // false once the picker unmounted (the `mounted` guard, P:638)
}

export interface PluginViewProps {
  slot: "head-lead" | "head-start" | "head-end" | "band" | "body" | "row" | "row-mark" | "row-line" | "effects" | "scrim" | "form";   // `head-lead`: right after the search icon, before everything else in the head (bar's anchor chip, which today comes before reel's word, `P:1883-1884`); `head-start`: after `head-lead` and before the field, plug-ins in `ENTRIES` order (reel's word, then bar's seed chip: today's order, `P:1884-1893`); `band`: a full-width band between the head and the body (`.pal-body`), where recall's said lines and offers go today (`P:1937-1941, 1948-1998`); bands from several plug-ins stack in `ENTRIES` order; `head-end` is the search row only, shared by reel's pill and the mic in `ENTRIES` order, one flex row
  snap: unknown;                          // this plug-in's read() result for this render
  engine: EngineView;
  dispatch: (i: Intent) => void;
  item?: PaletteItem;                     // slots row, row-mark, row-line: the row being drawn (for "row" only rows whose id has an `owns` prefix of this plug-in; for the other two, every row)
  selected?: boolean;                     // slots row, row-mark, row-line
  index?: number;                         // slots row, row-mark, row-line: the row's place in `flat` (reel's --reel-delay). `row-mark` replaces the row's leading mark (`ItemMark`; reel's theme swatch, `P:1982-1984`), `row-line` draws inside the title span before the title (reel's owner line, `pal-reel-owner`, `P:1985`), `row` replaces only the inner content of the row after the mark and never the button itself: its id, `role="option"`, `aria-*` and handlers stay core's. `owns` is needed only for `row`, never for `rowDecor`, `row-mark` or `row-line`, which every plug-in is asked for every row (reel's cards are core cross-hit rows with no `theme:` prefix: `rowDecor` gives the class `pal-reel-card` and `--reel-delay`, `row-line` the owner line)
}

export interface PickerPlugin<S = unknown> {
  id: PluginId;
  owns?: readonly string[];                                              // row id prefixes: "answer:", "undo:", "theme:", "pasted:", "command:recall"
  read?(env: ReadEnv): S;                                                // the ONLY impure hook; result is snaps[id]
  poolKey?(): string;                                                    // added to the memo key of pools.all; read in render, so it subscribes
  pool?(ctx: PlugCtx, snap: S): PoolEdit | null;
  list?(ctx: PlugCtx, snap: S, base: ListBase): ListEdit | null;
  rest?(ctx: PlugCtx, snap: S): readonly Placed[];
  restNeedsPool?: boolean;
  workspace?(ctx: PlugCtx, snap: S): readonly Placed[];                  // the ONLY hook called in the workspace branch
  place?(id: string, ctx: PlugCtx, snap: S): PluginPlace | null;         // null: not valid now, the engine steps to top
  form?(item: PaletteItem, ctx: PlugCtx, snap: S): FormSeed | null;
  actions?(item: PaletteItem, ctx: PlugCtx, snap: S): readonly RowAction[];
  hints?(ctx: PlugCtx, snap: S): readonly Hint[];
  primary?(item: PaletteItem, ctx: PlugCtx, snap: S): string | null;     // the footer's Return verb for a row (footVerb, P:1597-1612); first non-null wins
  rowDecor?(item: PaletteItem, index: number, ctx: PlugCtx, snap: S): { class?: string; style?: Readonly<Record<string, string>> } | null;
  key?(ev: KeyData, ctx: KeyCtx, snap: S): KeyClaim | null;              // before the core keys, in ENTRIES order; first non-null wins. The engine skips it for a composing key and for ⌘/Ctrl+digit (core's, 9.4)
  numbersList?: boolean;                                                 // set only by bar: outside rest, ⌘/Ctrl+1-9 pick the first nine ROWS of the list (today's `digitPick`, P:1553) instead of the app tiles (9.4)
  field?(ctx: PlugCtx, snap: S): Partial<FieldAttrs> | null;             // the search field's placeholder and describedBy; asked only when `phase !== "rest"` (O3 keeps the resting wording)
  beforeClose?(env: RunEnv): void;                                       // synchronous, runs inside `close()` before it returns, so what a plug-in painted can be put back before the caller of `close()` goes on (bar's `endPanePreview()` is the first thing today's `close()` does, `P:424`: a dry run in the pane goes before anything runs; reel's `keepTheme` calls `close()` and then starts its wipe from the theme in use, `P:1096-1104`, while today the put-back is an effect cleanup, `P:1086-1090`)
  run?(item: PaletteItem, opts: RunOpts, env: RunEnv): RunResult | null; // null: not mine, the engine goes on
  act?(name: string, arg: unknown, env: RunEnv): RunResult | null;
  afterRun?(item: PaletteItem, env: RunEnv, done: { action: ActionInfo; input: Record<string, unknown> }): void;   // only when runAction resolved "ok"
  afterOpen?(item: PaletteItem, env: RunEnv): void;                      // after openView for app/view rows: bar's onStage (P:1236)
  open?(env: OpenEnv): undefined | (() => void);
  off?(): void;                                                          // on -> off while loaded: bar's forgetBarUndo (the P:138-139 effect)
  View?: ComponentType<PluginViewProps>;                                 // the component exported by `plugins/<id>View.tsx`, imported statically by `plugins/<id>.ts` (which holds no markup itself). The entry's `load` imports only the `.ts`, so the view and the plug-in are one chunk and a lab's markup ships with its plug-in alone; the engine and the view never import it, they reach it through the loaded entry
}

export interface PluginEntry {
  id: PluginId;
  on: ReadonlySignal<boolean>;                                           // the existing lab switch; barAnswers is `labBar && labBarAnswers`
  load: () => Promise<{ default: PickerPlugin }>;                        // a literal import(): one chunk per lab
  refresh?: () => Promise<unknown>;                                      // run once, inside this entry's first load chain, before `on` is read; resolving bumps pluginsVersion
}

/** The copy-call plug-in's "Run it on the button" act: everything captured before close (P:1212-1218). */
export interface PerformArg { action: ActionInfo; input: Record<string, unknown>; from: DOMRect | null }
```

`definePlugin` (11.2) is the one erasing cast from `PickerPlugin<S>` to `PickerPlugin`.

## 3. `items.ts`: the builders that move out of `Palette.tsx`

Every name and signature is kept; the line is today's `Palette.tsx`.

```ts
import type { ActionInfo } from "@mini/types";
import type { NavFlags } from "../../pages/settings/nav";          // nav.ts:88
import type { CalcResult } from "../../state/calc";
import type { QuicklinkMatch } from "../../state/quicklinks";
import type { CrossHit, CrossKind } from "../../state/crossSearch";
import type { SymbolEntry } from "../palette/symbols";              // symbols.ts:7
import type { LauncherApp } from "../../state/launcherModel";       // the sheet's result row type (searchSaid's argument)
import type { PaletteItem } from "./types";

/** :131 The icon name per cross-search kind. `crossItems` uses it, and so does the reel card's owner chip (`P:1991`, `fallback={CROSS_ICON[card.kind]}`), which the reel plug-in's view carries at phase 32 and imports from here. The one constant of `items.ts` that is exported; `CALC_ICON`, `NOTE_CREATE`, `TASK_CREATE` and `needsComputerApp` stay private. */
export const CROSS_ICON: Record<CrossKind, string>;
/** :128 */ export function settingsSectionItems(flags: NavFlags): PaletteItem[];
/** :141 */ export const optionId: (id: string) => string;
/** :144 */ export function topItems(calc: CalcResult | null, links: readonly QuicklinkMatch[]): PaletteItem[];
/** :156 */ export const crossItems: (hits: readonly CrossHit[]) => PaletteItem[];
/** :159 */ export function verbItems(text: string, actions: readonly ActionInfo[]): PaletteItem[];
/** NEW. The one row `{ id: "agent:ask", kind: "agent", title: `Ask the agent: "${q.length > 40 ? `${q.slice(0, 40)}…` : q}"`, sub: "agent.session.create.v1", icon: "agent", data: { text: q } }`, built twice today (`:800`, the typed list, and `:700`, inside the `reelFocus` branch `:696-701`, which covers every reel stop except Themes: the `source === "themes"` branch at `:686-693` returns theme rows only and has no ask). Both callers use it; Themes gets no ask row. The typed list's `:800` gate `!selRows.length` (a selection's own ask takes its place) is bar's: the bar's `list()` returns `hide: ["agent:ask"]` when it adds selection rows. Not built in Plan 1: it is built in phase 35, and until then `rankPool.ts` builds the typed list's row with a module-private `askRow(q)` that returns the same row as `:800` (9.5). */
export function agentAskItem(q: string): PaletteItem;
/** :192 */ export const symbolItem: (s: SymbolEntry) => PaletteItem;
/** :198 */ export function rowKeyHint(it: PaletteItem, hints: ReadonlyMap<string, string>): string | null;
/** :210  Reads phoneMode and app signals. Importers: computerOnlyBar.ui.test.ts. */ export function phoneLeftOut(): string[];
/** :216  The ONE impure member. Reads phoneMode, apps, launcherApps, addOnReadFailed.peek(), labCairn, getPages() (module cache), paletteCommands(), commandFor (pluginCommands). Its output is Pools.all. */
export function buildItems(actions: ActionInfo[]): PaletteItem[];

/** NEW. The per-kind sentence the detail pane shows under the row (`P:1692-1760`, text moved unchanged): the skill row ("Puts /name at the start of the Agent's message box…"), `agent` (the selection's own ask, id `sel:ask`, has its own wording), `web` (by `SEL_OPEN_ID` or not), `SEL_FIND_ID`, `calc`, `quicklink` (`needsQuery`), `chat`, `recent`, `note`, `file` ("Shows this file in Files." or "Opens this file in the Editor.", chosen by `hitTarget(h, installed)?.appId === h.appId`), `task`, `recipe`, `bot` (its `blocked` variant). `null` for `action` (its description is `RowInfo.description`), for `app`, `tiling` and `system` (these show `item.sub` unchanged, `RowInfo.sub`), and for `tab`, `bookmark`, `history`, `clipboard`, `sysapp` (their text is `RowInfo.body`). Pure; `installed` is `appById`. */
export function rowLine(item: PaletteItem, ctx: { installed: ReadonlyMap<string, unknown> }): string | null;

/** NEW. The eight places as rows, found by typing their name; `data` is `{ place }`. Labels come from placeLabels.ts. */
export function placeItems(query: string): PaletteItem[];
/** Launcher.tsx:40, moved unchanged: the sheet's one spoken line while searching. null results = "" (nothing spoken). */
export function searchSaid(q: string, results: readonly LauncherApp[] | null): string;
```

Stay out of `items.ts`: `askAgent` (`:256`, `export function` today; phase 1 un-exports it because nothing outside `Palette.tsx` uses it, and phase 15 moves it to `run.ts`, where it is exported) and `copyText` (`:179`) go to `run.ts`, and `copyAnswer` (`:172`) goes to `plugins/barAnswers.ts` (9); `readBarSelection` (`:270`, also exported today)
goes to `plugins/bar.ts`; `ItemMark` (`:289`) and `LEAD_KINDS` (`:299`) go beside `ResultRows.tsx`; `wordsItems`, `selectionItems`, `becomeItems`, `webItem` stay in `frame/palette/*` and are imported only by `plugins/bar.ts`.
(`pure-redo.md` calls `askAgent` and `readBarSelection` "un-exported"; the code says `export` at `:256` and `:270` until phase 1 makes the note true.)

`labCairn` stays a flag read inside `buildItems` (through `settingsSectionItems({ cairn })`). `buildItems` now has a second non-test importer, `pages/settings/PalettePins.tsx:14-15`;
it repoints its dynamic import to `frame/picker/items` in phase 3 (the move of the item builders). The comment at `:215` is replaced by the list of reads above.

---

## 4. `rankPool.ts`

```ts
import type { BuildListInput, BuiltList, Empty, PaletteGroup, PaletteScope, Place, RestList } from "./types";
import type { Scope } from "../../state/rank";

/** Group order as numbers. A plug-in group's `order` is read against these. */
export const ORDER: Readonly<{
  kinds: 0; rewrite: 10; titlePin: 20; answers: 30; undo: 40; skills: 50; lead: 60; pasted: 70; undoAsked: 80; kinFocus: 90;
}>;

/** Pure: no signal, no clock, no environment. `rankItems`, `groupByKind`, `groupByApp`, `pinCommandTitleMatch`, `scoreItem`, `recentItems`, `SCOPE_KINDS`, `KIND_ORDER` come from state/rank.ts and frame/palette/scope.ts, never edited. */
export function buildList(input: BuildListInput): BuiltList;

/** The groups the resting sheet shows besides the tile grid (query "", place top). Core adds ONE group: the agent pane's skills, capped at `SKILLS_IDLE_CAP` = 5 (`palette/agentSkills.ts:23,63`; the palette shows them at rest today, P:803), when `pools.skills` is set. Every other group is a loaded plug-in's `rest()`. Groups are ordered by `Placed.order` read against `ORDER`, core's skills group at `ORDER.skills`. `leadsReturn` is the id of the group a `Placed.leadsReturn` marked; when two groups ask for it the lower `order` wins (the asked undo, 80, beats kin, 90: `P:855-866`), and a pinned group in front of kin's group wins the lead the same way. Every row in these groups is a focusable element in the arrow order with the tiles (13). The design says one group per lab and that every lab off is today's sheet (spec 5.1); core's skills group is the one exception and is recorded as a decision (closing list a). */
export function restGroups(input: Pick<BuildListInput, "locked" | "standalone" | "now" | "workspace" | "pane" | "usage" | "pools" | "snaps" | "plugins" | "agent">): RestList;

export function scopeOf(place: Place): PaletteScope;   // top, workspace, plugin -> "all"; scope -> that scope
/** The scope `rankItems` takes, or `null` when the standard pool is skipped. `Scope` has five values (`all`, `actions`, `apps`, `views`, `settings`, `state/rank.ts:11`); the four other `PaletteScope` values (`clipboard`, `windows`, `snippets`, `emoji`) are the `standardScope` of `P:719`: they empty the standard pool (`P:795`) and skip the pinned commands (`P:723`). Declared here beside `scopeOf`; importers take it from `rankPool` (`places.ts` re-exports only `scopeOf`). */
export function rankScopeOf(place: Place): Scope | null;

/** What the typed list says when nothing is shown (owner decision O2). null when there are rows, or at rest. */
export function emptyOf(v: { query: string; scoped: boolean; workspaceName: string | undefined; crossPending: boolean; agent: boolean; installed: number; shown: number; atRest: boolean }): Empty | null;   // `crossPending`: `q.trim().length >= CROSS_MIN_CHARS && cross.q !== q.trim()` (P:1853), computed by the engine; only read when `scoped`
```

(`scopeOf` and `rankScopeOf` are declared here because `buildList` calls them; `places.ts` re-exports `scopeOf` only.)

### 4.1 The order `buildList` follows (checked against `Palette.tsx:680-867` by the old contract; the recording pins it)

1. Normalise: a workspace place with locked or standalone becomes top. `scope = scopeOf(place)`. A workspace place that survives takes the workspace branch (below) instead of steps 2 onward.
2. Pools. Core: `pools.all` minus every plug-in `pool().hide`; the extra pool (clipboard, tiling, sysapp, system, snippets plus `BUILTIN_SNIPPETS`, emoji, each in its scope) plus every `extra`, inserted before snippets and emoji; `topItems`, `crossItems`, `verbItems`, the link row, the skills rows, the `agent:ask` row. A plug-in `replace` takes the whole list and the engine then skips other plug-ins' `list()` and the core kin group (`P:861` gates kin on `!reelFocus`). The core link and pasted groups still lead, as today: `linkItem` and `pastedRow` have no reel gate (`P:559`, `P:548-551`, `pastedLead` at `P:850-854`), so a link or a pasted call line leads in a reel stop and on Themes.
   **Locked gates** (`input.locked`, checked at `P:745-807`; the recording has `locked: true` cases and none of them may hold an `action` row). Hidden or off when locked: clipboard rows (`P:745`), system-app rows (`P:762`), the `action` rows of the standard pool (`P:795`, `pool.filter(kind !== "action")`), verbs (`P:798`), recall (`P:780`), intent tiling (`P:782`, also off when standalone), the skills group (`P:803`), the no-match verdict (`P:807`), and the link row (`pools.link` is null). Not gated: tiling rows (`P:759`), `systemItems` (the builder takes `!locked` itself, `P:775`), snippets and emoji (`P:783-791`). The standard pool is ranked with `rankScopeOf(place)`; `null` skips it and the pinned commands.
3. Rank and assemble, in today's fixed order (`P:795-807`; this step runs for typed text and for a non-top scope only, because the resting sheet is `restGroups`, so the palette's empty-text caps (6 standard rows per kind, 3 extra rows per kind, `P:795-796`) no longer occur, see 4.3): `topItems(calc, linkHits)`, the standard pool ranked by `rankItems(..., 6, usage)` (kin's cap `kinOneRowsCapped` applies to this part only; the cap of 6 per kind applies only with empty text and scope `all`), the ranked extra pool, `crossItems`, `verbItems`, the `agent:ask` row, then the plug-ins' `add` rows (bar's selection rows). Only the standard pool and the extra pool are ranked; the rest are appended unranked. Then every plug-in `list().hide` applies by id to every row of that assembled list, ranked or not (bar's `hide: ["agent:ask"]` removes the unranked ask row; kin's `hide` removes ranked rows), and then `list().add` joins. `ListBase.items` is the ranked standard pool before extras and cross rows; `ListBase.full` is the assembled list.
4. Group: `groupByKind`, or `groupByApp` when the place is `workspace`. Then `kindOrder`.
5. `ORDER.rewrite` (10): plug-in `rewrite` callbacks in ENTRIES order (bar: `leadWithApp`, skipped when `noMatch`).
6. `ORDER.titlePin` (20): `pinCommandTitleMatch(groups, rawQuery)`, once, after every group of order below 20.
7. Plug-in groups, ascending `order`, each by its `slot`: answers 30 (`{after:["bar:own"], else:"lead"}`), undo 40 (`{after:["bar:answers","bar:own"], else:"lead"}`), skills 50 (`placeSkills`; `{before:["agent"], else:...}` for the weak match), lead 60 (words and pinned commands: `"lead"`; the selection is not a lead group in a typed list: its rows join as `ListEdit.add` rows and are grouped by kind, `P:801`, and bar's `rest()` shows them as the selection group at rest only, `P:815, P:846`), pasted 70 and the link group (`"front"`), undoAsked 80 (`pinned: true`, `"front"`), kinFocus 90 (`"after-pinned"`, `takes: [id]`). Link and skills are engine modules that use the same step numbers. **Rest-only groups.** Answers 30, undo 40, undoAsked 80 and kinFocus 90 exist only with empty text (`P:811-814`, `P:861`), so they come from the plug-in's `rest()` through `restGroups` and not from `list()`; the typed list is not given them (4.3). Their `order` and `slot` values are read the same way in `restGroups`. After every `takes` and `hide` the engine drops any group left with no items, before placement (today's `.filter((g) => g.items.length)` at `P:864`). **Ties.** Groups with the same `order` are inserted in the order the plug-ins are listed in `ENTRIES`, and several groups from one plug-in with the same `order` and `slot` are inserted as one block, in array order, at the slot. Bar's lead groups therefore stay in today's order, as `P:845-858` builds them (one `lead` array spliced in once): words then pinned when typed, selection then pinned at rest. The golden recording pins it.

**Workspace branch.** With `place.kind === "workspace"` and not locked or standalone, only `crossItems(shownCross)` grouped by app (`groupByApp`) plus the groups from every plug-in's `workspace()` (recall: `withScopedRecall`, slot `"end"`). No plug-in `pool()`, `list()` or `rest()` runs: `scopeOf(workspace)` is `"all"`, so intent tiling and copy call would otherwise add rows to a search that shows only what other apps found. The recording has a workspace case with `intenttile` and `copycall` on.

**The no-match verdict is the bar's (owner decision O2).** Today `noMatch` is `barOn && scope === "all" && !locked && !!query && !pinned.length && !skills.length && !words.length && nothingMatches(r)`. The engine passes `ListBase.full` and `ListBase.skills`; the bar plug-in checks its pins and words, runs `nothingMatches(base.full)` (its `FALLBACK = {verb, agent, web}` stays in `plugins/bar.ts`) and returns `{ add: [webItem(query)], kindOrder: ["agent", "web", "verb"], noMatch: true, rewrite }`. The web row therefore exists only with the bar on, as today. With the bar off, `emptyOf` offers "Ask the agent instead" and "Find it in the Library" under `Nothing matches "<q.trim()>".`, and nothing else.

### 4.2 Hidden inputs of the old memo, and where each goes

| Hidden read today | Goes to |
|---|---|
| `standalone` (`:782`), missing from the memo deps at `:816` | `input.standalone`; `useEngine` puts it in the deps (a latent bug the move fixes) |
| `Date.now()` (`:810`, defaults inside recall helpers) | `input.now`; recall's `read` samples it |
| `userPacks`, `installedPacks`, `themePackPref`, `BUILTIN_PACKS` (`:688-691`; the memo deps at `:816` omit the first three, so a pack installed or a theme chosen while the palette is open does not show until another dep changes: checked) | reel `snap` and reel `poolKey()` (the three signals' values), so the Themes list updates live; recorded in 12.2 |
| `recallThingsHiddenHere`, `recallHiddenHere`, `recallRecord(now)`, `recallRev` (`:708`, `:780`) | recall `snap`; a change calls `env.touch()` |
| `labs.recall`, `labs.intenttile`, `labKin.peek()` read inside helpers | the plug-in being loaded is the switch (`PluginEntry.on`) |
| `kinFocusName()` (`:861`), `kinKeptAtOpen`, `kinThereAtOpen`, `peerWindows` (`:664-667`) | kin `snap` (focus name, peers) and kin `poolKey()` |
| `calculate(q)` uses `new Date()` | `pools.calc`, computed by `useEngine`; a recording injects a fixed value |
| `launcherApps`, `labCairn`, `getPages()` cache (missing from the `all` memo deps at `:667`) | `useEngine`'s `all` memo deps (10 in all) |
| `BUILTIN_SNIPPETS`, `SYMBOLS`, `CROSS_MIN_CHARS` | module constants; stay imports |
| `APP_SEARCHED` | a local constant of `Palette.tsx` that it does not export, so it cannot be imported; `rankPool.ts` keeps a private copy |

### 4.3 What the palette shows at empty text and the sheet does not

Today the typed list also runs with empty text and scope `all` (`P:715-868`). In v2 empty text at the top place is `restGroups`, so these rows have an owner or are dropped. Checked in `Palette.tsx`:

| Today at empty text | Line | v2 |
|---|---|---|
| Standard pool rows, up to 6 per kind (`rankItems(..., 6, usage)`; the cap is per kind, `state/rank.ts:233-256`, so one kind can hold 6 rows and another 6 more) | `P:795` | Dropped at the cut-over (O10): the sheet's grid and recents are the resting view. |
| Extra pool rows, up to 3 per kind (`rankItems(extra, ..., 3)`: clipboard, snippets, recall, tiling; per kind, so a snippet group and a clipboard group can each hold 3) | `P:796` | Dropped at rest at the cut-over (O10); they appear when text is typed (the cap becomes `extra.length`). |
| Pinned commands | `P:722-728` (computed for rest and typed text alike: gate `pinIds.length && !standardScope`; group titled "Pinned", `P:847`, not scope-restricted) | bar `rest()` and bar `list()`: the same rows, the same gate through `rankScopeOf(place) !== null`. Bar's `pool().hide` holds the pinned ids always, and the own commands' ids at rest only (`ownLead && !query`, `P:738`). |
| Own commands of the pane's app | `P:737-742` | bar `rest()`. |
| Selection group and `becomeItems` | `P:732-735, 815` (the group is `sel: query ? [] : selRows`, `P:815, P:846`) | bar `rest()` only. Typed, the selection rows join the list as `list().add` rows (`P:801`). |
| Recent answers, the one undo, the asked undo | `P:811-814` (rows), `P:828-841, 855-866` (placement) | bar `rest()` (`barAnswers` owns answers). |
| Kin focus group | `P:861` | kin `rest()` (and `list()` is not used at rest). |
| Skills | `P:803` | core, capped at `SKILLS_IDLE_CAP` = 5 (`palette/agentSkills.ts:23`). |

At empty text the old palette keeps its standard rows (up to 6 per kind) and its extra rows (up to 3 per kind) until the cut-over at phase 84; after that the sheet shows the rest list and these rows are gone (O10). Phase 10 records what the old palette shows at empty text, and phases 46 and 47 build the rest list.

---

## 5. `crossSearch.ts`: results from other apps

Wraps the effect at `Palette.tsx:503-518`. `state/crossSearch.ts` does not change.

```ts
import type { ReadonlySignal } from "@preact/signals";
import type { CrossRequest, CrossView } from "./types";
export { CROSS_MIN_CHARS, SEARCH_SOURCE_TIMEOUT_MS } from "../../state/crossSearch";   // re-exported, not redefined (2 and 2500; state/crossSearch.ts:38, :40)

export const CROSS_DEBOUNCE_MS = 180;      // Palette.tsx:516

/** The gate, pure. false = clear and do not search: !locked, scope "all", length >= CROSS_MIN_CHARS, actions.length > 0, kinds !== "off" (:505). */
export function crossOpen(req: CrossRequest): boolean;

export interface CrossSearch {
  readonly view: ReadonlySignal<CrossView>;      // changes identity on each arrival and each clear, so the list recomputes
  readonly pending: ReadonlySignal<boolean>;     // true between a started search and its last arrival
  start(req: CrossRequest | null): void;         // cancels what runs; then clears (gate closed or null) or waits CROSS_DEBOUNCE_MS and asks every source
  cancel(): void;                                // stops the timer, marks any search in flight stale; does not clear the view
  dispose(): void;                               // cancel, clear, detach: when the sheet closes
}
export function createCrossSearch(deps: {
  invoke: (...args: never[]) => unknown;         // api.invoke
  activeWorkspaceId: () => string;               // stale check against the workspace in front now (:511)
  onAccept?: () => void;                         // each accepted arrival (today the `follow` ref hand-off, :512-513)
}): CrossSearch;
```

Gates: 2 characters, 180 ms, 2,500 ms per source (inside `searchWorkspace`), per-source arrival, stale results dropped (a `live` token per `start` plus `r.workspace !== activeWorkspaceId()`, `:510-511`). `useEngine` calls `start` again when the `actions` identity changes (`:517`). Filtering of old hits while a new answer is pending (`APP_SEARCHED`, `cross.q === query`, `:683`) stays inside `buildList`. The reel pill's "searching" and "found" come from `pending`, `BuiltList.found` and `EngineView.cross.answered`. A failed search is the muted `EngineView.cross.notice` line (`failureNotice`, `:2011`), not a banner.

---

## 6. `forms.ts`: the form and confirm machine

No markup, no focus calls, no `setState`. It replaces `confirm`, `ask`, `draftValues`, `touchedFields`, `errors`, `filling` and the effects at `:954`, `:986`, `:987`, `:990`, `:1000`, `:1060`.

```ts
import type { ActionInfo } from "@mini/types";
import type { FormEvent, FormState, FormStep } from "./types";

export const idleForm: FormState;
export function formReduce(state: FormState, event: FormEvent): FormStep;
/** :990-994, kept exactly: a destructive step starts on Back, any other on its first button. */
export function confirmFocus(state: Extract<FormState, { kind: "confirm" | "ask" }>): "primary" | "back";
/** The row a step belongs to (null for fill, editor and idle); the view hides the step when the selection moves (:986). */
export function formRow(state: FormState): string | null;
/** The chip text for a step: `state.title`, or null at idle and in the editor. */
export function formTitle(state: FormState): string | null;
/** Moved unchanged from `paneRun.ts:78` by Task 12: the words of a confirm step. `pasted` adds the sentence that the line came from outside Mini. */
export function confirmWhy(a: Pick<ActionInfo, "sideEffect" | "title" | "appName">, pasted?: boolean): string;
```

The reducer reproduces (tests for the first three are written before the move):
- A destructive step starts on **Back**; any other on the first button.
- `edit` clears a `confirm`, not an `ask`; `row` clears either unless it belongs to the new row. `edit` on `idle`, `fill` and `snippets-editor` returns the state unchanged, and so does `plan` with errors when no `fields` step is open for that row. `query` puts a `confirm` and an `ask` away, as typing does today (`P:987` clears them and touches no draft state): a `confirm` that carries a `form` returns that same `form` (the draft stays, as `back` returns it), and a `confirm` with `form: null` and every `ask` go to `idle`; a `fill` goes to `idle` (`P:1060` clears `filling` on every text change); `fields` stays as it is. `row` also closes a `fields` step to `idle` when its `rowId` differs from the new row's (or the new row is null): today's draft effect resets the draft on every `cur?.id` change (`P:954-958`, checked), and a row that is not an action row sends no `show`. A `row` for the same row leaves `fields` alone. Today's draft effect also runs when the host's full action list arrives (`fetched !== null` flips: the slim schema is replaced by the full one) and when the pasted line's values change (`P:954-958`, deps `[cur?.id, fetched !== null, pastedForm]`); each time it resets `values`, `touched` and `errors` together. The view does the same by sending `row` with `rowId: null` (which closes an open `fields` step) and then `show` (with `seed` for a pasted line or a words row). `show` for a row whose `fields` step is already open is not a reseed: the `values` the person typed stay, except the keys `seed.values` names, which take the seed's value; `touched` and `errors` stay; `seed.filled` replaces `filled`.
- Esc order today: `fill`, then `confirm` or `ask`; it never closes while a step is up (`:1014-1019`). The ladder in 7.1 keeps this.
- `suggest` sets `overlay`, `filled` and the "filled from the pane" line, apart from `values` and `touched` (`applyPaneFill`, `:966-985`, checked: the overlay is `applyPaneFill(draftValues, paneFill, touchedFields)` and is never written to the draft): a `show` after it does not lose what the person typed. `show` with `seed.filled` (a words row answered a key, `wordsNow`, `:970-974`) sets `filled` too. `first-field` focus skips every key in `filled` (`firstKey`, `:983`). A `suggest` with an empty `filled` clears the overlay. The pane-fill gate on the window width (`:971`) is gone with the detail pane.
- `confirm` puts a `confirm` step up for `rowId` with the given `action`, `input`, `destructive` and `why`, once per row: the bar's asked undo (`:998-1005`, checked: `askedRow = undoAsk && flat[0]?.id === UNDO_PREFIX + undoAsk`, one `setConfirm` per row). The reducer ignores it when the step already belongs to that row. A later `row` change clears it like any confirm.
- Error wording is `coerceInput` (`state/schema.ts:70-103`); `forms.ts` owns none. A pasted line and an external or destructive action always confirm (`planRun`, `paneRun.ts:69`, with `confirmRisky: true` in the palette); a long payload is refused by `run.ts` (`TOO_LONG`, `:360`) before it runs.
- `forms.ts` calls nothing. `planRun` runs in `run.ts` (`planFor`); its result comes in as the `plan` event.
- The `confirmed` event returns `FormStep.run` with `opts` (`asked: true`, and `undoId`/`viaBar` when the row is an undo: the id travels as `UNDO_PREFIX + id` inside the row id, `:1202`). For an ordinary row the reducer returns `{ asked: true }` only; the old palette also passes `viaBar: true` there (`P:1202`, checked), so the view that runs the step adds `viaBar: true` to the opts of every confirmed run (the bar's rule, kept as today; it leaves with the bar plug-in).
- `formMode: "pane"` (migration only): the old view sends `show` as `cur` changes. `"step"`: `run.ts` returns `{ stay: [{ type: "form", event: show }] }` for an action row with fields, and the sheet steps in.

---

## 7. `places.ts`

```ts
import type { CorePlace, FormState, PaletteScope, PickerPlugin, Place, PlugCtx, PluginId } from "./types";

export const TOP: Place;
export { scopeOf } from "./rankPool";
/** The chip text. Core: the wording below. A plug-in place asks its plug-in: `place(place.id, ctx, snaps[place.plugin])` (contract 2.10, which needs the `PlugCtx` and the plug-in's snapshot), and returns its `label`. null for top. */
export function chipOf(place: Place, plugins: readonly PickerPlugin[], ctx: PlugCtx, snaps: Readonly<Partial<Record<PluginId, unknown>>>): string | null;
/** Where Esc leaves to: TOP, except a plug-in place that carries `from` (a recall clue opened from "This workspace" goes back to it). */
export function parentOf(place: Place): Place;

/** Esc, one rung. */
export type EscStep = "menu" | "form" | "place" | "text" | "close";
export type EscView = { menu: unknown | null; form: FormState; place: Place; query: string; escClearsText: boolean };   // declared in places.ts, not types.ts; escClearsText: true for every view except the old palette, which passes its bar-only rule (`legacyEscClearsText`); the field and `legacyEscClearsText` are deleted in phase 99b
export function escStep(v: EscView): EscStep;
/** The footer's Esc word (Footer.esc). */
export function escLabel(v: { menu: unknown | null; form: FormState; place: Place; query: string; escClearsText: boolean }): "back" | "clear" | "close";   // escClearsText as in EscView (the old palette's own rule until 99b)

export const PLACE_LABELS: Readonly<Record<CorePlace, string>>;   // actions "Actions", apps "Apps", views "Views", settings "Settings", clipboard "Clipboard history", windows "Windows", snippets "Snippets", emoji "Emoji"
export const WORKSPACE_LABEL: string;                              // "This workspace"
```

### 7.1 The Esc ladder

Rungs, in order: an open Actions menu closes (`menu`); a form step goes back (`form`: `fill` returns to the list; `confirm` or `ask` clears); a place that is not top returns to `parentOf(place)` (`place`); typed text clears (`text`: the query is not empty and `escClearsText` is true; the engine passes true for every view except the old palette, which passes its own bar-only rule through `legacyEscClearsText`, roadmap C2); otherwise `close`. With text typed inside a place the first Esc steps back out of the place and keeps the typed text (the engine runs the `step` intent with `keepText: true`, 2.7); once the place is the top the next Esc clears the text, and the one after closes (O8). Two rungs are new at the cut-over and are recorded as behaviour changes in 12.2: the `place` rung (`Palette.tsx:1014-1022` has rungs for filling, confirm, ask and bar-clear only, so today Esc on a reel stop, a scope or the workspace place closes the palette; the test recorded against the old palette, "Esc on a reel stop closes", is replaced by one that says it steps back) and the text rung for everyone (today only the bar clears). The engine feeds `escStep` place TOP and `escClearsText = legacyEscClearsText ?? true` to the old palette, so it keeps today's Esc until `Palette.tsx` is deleted. Every other view is fed the live place from phase 43 on (place TOP before that) and `escClearsText` true. `escLabel` returns "back" for `menu` and for a place that is not top, even with text typed; for the others it is today's rule at `:2056`: `escClearsText && (confirm || query) ? (confirm ? "back" : "clear") : "close"` (so a confirm step with the flag off still says "close", as today).

For the old palette the order matches today's `escape.current` (`Palette.tsx:1014-1022`): filling (`fill` goes back to the list), then confirm, then ask (each cleared and the field refocused), then clear the text when `barOn && q` (here: `escClearsText && query`, with `escClearsText` fed from `legacyEscClearsText`), then close. The `place` rung is new and sits before the text rung; the old palette is fed place TOP, so it never fires there. `escStep` reads `form.kind` in that order, so a confirm is put away before an ask, and the text is never cleared while a `fill`, `confirm` or `ask` step is showing. **`fields` and `snippets-editor` have no rung**: today's ladder never mentions the action form (a pane, `P:1617-1700`) or the snippet editor (a toggle, `P:1925`), so Esc with either showing goes on to the `place` rung, then the text rung, then `close`; in the old palette (place TOP) that is exactly what it does now. A `fields` step ends when its row leaves the selection (the `row` event) or the text is cleared, never by Esc itself. `escStep` returns `place` (when the place is not top), `text` (when text is typed and `escClearsText` is true) or `close` for them, and a test says so; `escLabel` follows its own rule.

**How stepping in works.** A step is a row. `placeItems(query)` rows carry `data: { place }`; `run.ts` returns `{ stay: [{ type: "step", place }] }` instead of closing; for a core place the engine sets the place and clears the text (`setQ("")`, as `openApps` does at `:1360`); an `Intent step` with `keepText: true` keeps it (a plug-in place: the clue seeds from the text, `<RecallClue seed={q}>`, `:1949`, and a reel stop searches it). The rows inside a place come from `buildList` with `scopeOf(place)`. "Open app…" (`commands.ts:277`) becomes the Apps place. Workspace-only search (`workspaceSearch`, `commands.ts:204`; `paletteScoped`) is the `workspace` place: ranking unchanged, grouping by app. A plug-in place rolls sideways with `Intent "step"` (reel stops); recall's clue is `{ kind: "plugin", plugin: "recall", id: "clue", arg? }` and its `View` slot `"body"` replaces the list; a plug-in place whose `place()` returns null (not valid yet, or its snapshot is not read) shows the top list but keeps the place, so a plug-in that loads late does not lose it; it is reset to top for good only when its plug-in is off. A form or confirm is a `FormState`, shown as `phase: "form"`, never a `Place`.

---

## 8. `actions.ts`: the Actions menu

Replaces the side detail pane and the pin menu (`rowMenu`, `:605`). Every entry carries an `Effect` that `run.ts` executes. The menu's state is `useEngine`'s (13): roadmap phase 37 adds the handling of the `menu`, `menu-text` and `menu-pick` intents (2.7) beside these rules, and phase 38 sends them.

```ts
import type { ActionsCtx, ActionsMenu, PaletteItem, PickerPlugin, PlugCtx, RowAction, RowInfo } from "./types";

export const MENU_MAX = 10;     // SIMPLE_FIRST.md: ten rows in a menu

/** Core entries for a row, by kind. Pure. `Open` first. App: beside, new window, pin or unpin, app settings. Calc, clipboard, a link: Copy. */
export function rowActions(item: PaletteItem, ctx: ActionsCtx): RowAction[];
/** Core entries, then each loaded plug-in's `actions(item)` for a row it owns (or for any row, when it has no `owns`). */
export function menuFor(item: PaletteItem, ctx: ActionsCtx, plugins: readonly PickerPlugin[], plug: PlugCtx, snaps: Readonly<Record<string, unknown>>): RowAction[];
/** What the selected row shows as its header and quiet lines (`RowInfo`, 2.6): the detail pane's header and sentences, as data. Pure; `ctx.sourceOf`, `ctx.installed` and `ctx.hasAction` are the sampled reads. `useEngine` puts it in `EngineView.info` for `target`, and the Actions menu draws it above its entries. */
export function rowInfo(item: PaletteItem, ctx: ActionsCtx): RowInfo;
/** The menu's own search: at most MENU_MAX shown; the rest are reached by its field. */
export function filterActions(all: readonly RowAction[], query: string): RowAction[];
export function openMenu(rowId: string, entries: readonly RowAction[]): ActionsMenu;
```

Where each part of today's detail pane goes (`P:1617-1760` read line by line for this table; the buttons at `P:1768-1834` checked by search, not read in full):

| Today (detail pane) | Goes to |
|---|---|
| An action's fields, "This action takes no input." | the form step (`StepView.tsx`); the no-input sentence is its one line |
| Clipboard "Copy to clipboard"; tiling "Apply window layout"; sysapp "Launch application"; system "Run command" | the main action (Return) or a `rowActions` entry |
| App "Pin to the sidebar" (and "Unpin" for a pinned app) | a `rowActions` entry (O7), not offered when `ctx.standalone` is true (the floating picker) |
| Clipboard "Clear history" (`P:1672`, `clearClipboardHistory()`, no close) | a `rowActions` entry `{ do: "core", act: "clear-clipboard" }`; the engine does not close after it, as the button does not |
| Recipe "Run recipe", bot "Run now" (`runHit`, `P:1127-1148`) | a `rowActions` entry `{ do: "hit-run", kind, ref }`, shown only when `ctx.hasAction(RECIPE_RUN)` or, for a bot that is not `blocked`, `ctx.hasAction(BOT_TRIGGER)` (today's `has(...)`, `P:1751, P:1760`); `run.ts` does what `runHit` does (2.6, 9.2) |
| Explanatory sentences ("Opens this note in Notes.") | `RowInfo.line`, from `rowLine` (3), for the kinds it covers; every other kind shows `RowInfo.sub` (app, tiling, system) |
| The mono line and the full text: the clipboard entry's text (`.mono-box`), a tab, bookmark or history url, a recent or file ref (with `:line`), the sysapp path and its bundleId pill | `RowInfo.body` and `RowInfo.pills`, drawn by `ActionsMenu.tsx` under the header and by the selected row's second line |
| `TilePreview`, the calc's big number | the row's quiet second line, drawn by `ResultRows.tsx` from the item (the tile preview is a copy of the old pane's private `TilePreview` inside `ResultRows.tsx`, with its css in `launcher.css`; `picker/` never imports `Palette.tsx`); the calc row stays the lead row |
| `usedLine` | `bar`'s `row-line` View slot for the selected row when it is pinnable and the bar's pins are on (`usedLine(usage.get(id))`; roadmap phase 29). `row` would never be asked: the bar owns none of the pinnable prefixes (2.10) |
| `heldLine` (clipboard held) | the held-copies line under the clipboard list, beside Clear history, shown while history is on (`heldLine(n)`; `n` is read from `clipboardHeld`, since `Pools.clipHeld` is only true or false); `Banners.tsx` draws it (roadmap phase 42) |
| answers "Copy the answer" (the primary button); "Ask again" only while the app still lists the action and it is still read-only (`actions.find(...).sideEffect === "none"`, `P:1768-1771`), which closes first and then runs the action with the stored input (`P:1776`); "Forget" (`forgetBarAnswer`), which stays open, says "Forgot that answer." and refocuses the field (`P:1777`); undo "Keep what X changed and forget this undo" (`:1805`); pins "Pin to the top" | `bar` / `barAnswers` `actions` (pin is `{do:"plugin", plugin:"bar", name:"pin"}`) |
| recall "Not it", "Forget", the narrow hint (`:1831-1834`) | `recall` `actions` |
| "Run it from a terminal"; `PastedNote`; `pastedWhere`/`controlSentence`; "Run it on the button" (`performConfirmed`) | `copycall` `actions` and its `form` View slot; the button is `{do:"plugin", plugin:"copycall", name:"perform", arg: PerformArg}` |
| the action's safety signals: the side-effect pill (`SIDE_LABEL` "Read only" / "Local change" / "Sends data out" / "Destructive" with `SIDE_KIND`; declared again in `actions.ts` with the same words and tones, because `Palette.tsx` does not export them and the engine must not import it), the app-name pill, the source badge (`actionSource(appId, apps.value)`, `palette/actionSource.ts:11`: "Add-on" or the other kind's name, so a package of another kind cannot pass its title off as an app's, `P:1630`), the action's `description`, `runsAsLine` (`:1661`, from `paneRun.ts`) and `riskSentence` in the confirm box (`:1146, :1454`) | kept, as `RowInfo` (`pills` in that order, `runsAs`, `description`): the Actions menu's header for the selected action and the stepped-in form and confirm screens draw it, and `riskSentence` stays the confirm step's sentence through `risk.ts`. Tests to add: a risky action shows its pill before the confirm step; an Add-on action shows its badge before any confirm |
| `wordsSaid`, `paneFillSaid`; `appPreview`; "Why it's here" | `wordsSaid`, `paneFillSaid`: `bar`'s `form` View slot and `EngineView.said`; `appPreview`, "Why it's here": `bar`'s `row-line` View slot for the selected row (`selected` prop; asked for every row, so it covers rows the bar does not own) |
| the snippet editor's internals | `FormState snippets-editor`, drawn by core `StepView` |
| `footVerb` (`:1597-1612`) | `Footer.primary`, from `PickerPlugin.primary` and the core by-kind verbs |

---

## 9. `run.ts`: what choosing a row does

The run switch is about 190 lines (`P:1279-1464`) and must not live in the hook. Each branch returns data; effects run only inside this file.

```ts
import type { ActionInfo } from "@mini/types";
import type { Field, FormValues } from "../../state/schema";
import type { Effect, FormEvent, KeyData, PaletteItem, RunAgain, RunEnv, RunOpts, RunResult } from "./types";

/** Return, a click, Cmd/Ctrl+1-9. See 9.1 for the order of checks. */
export function runRow(item: PaletteItem, opts: RunOpts, env: RunEnv): RunResult;
/** An Actions-menu entry, or the second press of an ask (`Effect again`). */
export function runEffect(effect: Effect, item: PaletteItem | null, env: RunEnv): RunResult;
/** Cmd/Ctrl+Return in the field (:1574-1583). Acts only with trimmed text AND an agent (null when locked, so locked does nothing, as today); refuses over-long text with TOO_LONG; then closes; the floating picker sends Effect "standalone" {kind:"agent", text}, the window calls askAgent(text). */
export function askFromField(query: string, env: AskEnv): RunResult;
/** What `askFromField` reads, and no more. A `RunEnv` is one, so phase 24a passes its own; Plan 1's engine (Task 20) builds just these three, because it builds no `RunEnv` (9.5). Declared in `run.ts`, not in `types.ts`. */
export type AskEnv = Pick<RunEnv, "agent" | "standalone" | "close">;
/** :256-264, unchanged: false plus the toast "Install an agent app to ask it things." with no agent app. `Palette.tsx` imports it from `run.ts`; no re-export is needed unless another file imports it from `Palette.tsx` (none does today). */
export function askAgent(text: string): boolean;
export function copyText(text: string, showToast?: boolean): Promise<void>;    // :179 unchanged
// `copyAnswer(ans)` (:172) is NOT here: its body calls `answerCopy(ans)` from the lab file `palette/barAnswers.ts`, and `run.ts` may not import a lab file (1.4). It is a private function of `plugins/barAnswers.ts` with today's body and toasts ("Copied the answer.", and the warn toast when the clipboard write fails), called from that plug-in's `act` for "Copy the answer" and from its `run` for an `answer:` row (9.2).
export const TOO_LONG: string;                                                  // "That is too long to send from here. Open Mini and paste it there." (:360)
/** planRun (paneRun.ts:69) applied to a row: `{ type: "plan", plan, rowId: row.id, action }`. `pasted` makes it always confirm; the palette always passes confirmRisky: true. */
export function planFor(row: PaletteItem, action: ActionInfo, fields: readonly Field[], values: FormValues, opts: { pasted?: boolean }): FormEvent;
/** Cmd/Ctrl+1-9 (9.4): the digit 1-9 of a key press, or null. `tiles` is the sheet's rule (Digit or Numpad on `code`, no Alt, Shift, composing or repeat, no `key` fallback); `list` is the bar's `digitPick` rule (Digit or `key`, no Numpad, no composing or repeat guard). */
export function digitOf(ev: KeyData, numbering: "tiles" | "list"): number | null;
/** What digit n picks: a list row (`env.view.digits`, when a plug-in has `numbersList` outside rest) or a numbered app tile. null: nothing is numbered n (the key is still swallowed). */
export function runNumbered(digit: number, env: RunEnv): RunResult | null;
```

Commands go through `commandsLoader.ts` (`runCommandSoon`, `loadCommands`). `run.ts` has no static import of `../commands`.

### 9.1 Order of the checks in `runRow` (`P:1279-1332`, from `run-switch.md` and re-read at the lines given)

1. `commandQuestion` (`:1283`, only `item.kind === "view"`) and `commandAsks` (`:1289`, any item): the command's own question, or a risky command, becomes `FormEvent ask` with `RunAgain {op:"row", item, opts}`: the ask holds the row itself, so the second press runs the row that was asked about even if the list changed meanwhile (hits landing, a pin flipping). Test: put an ask up on a row, let the list change so the row is gone, press the button; it runs that row. Not lab-gated, before any owner is asked.
2. `ownerOf(item)?.run(item, opts, env)`: `theme:` rows (reel: `keepTheme`), `answer:` rows and the `ANSWER_PREFIX` swallow (barAnswers), `undo:` rows (bar), `SEL_FIND_ID` (bar), pasted rows and `PASTED_MISS_ID` (copycall), `command:recall…` (recall). A non-null result ends the run.
3. Core row ids: a skill row (`startPaneSkill`, Agent pane), `LINK_MISS_ID`, `LINK_ROW_ID` (with `tooLong`).
4. The kind switch (9.2).

`tooLong` is applied before `close()` only for: the verb run (its second press only: the verb's ask, `:1451-1455`, has no check, and the check at `:1457` comes after it), the `agent` row, the confirmed run (`runConfirmed`, `:1199`), the link row (`:1325`), the asked-again action (`runHit`'s `go`, `:1140`), the form's Run (`:1179`) and the empty state's "Ask the agent instead" (`:1955`) and Cmd/Ctrl+Return (`:1578`). It is not applied to `quicklink`, `bookmark`, `history`, `web`, `calc`, `clipboard`, nor to the pasted line's "Run it on the button" (`performConfirmed`, `:1212-1221`: copycall's `perform` act has no check either; it is today's behaviour).

### 9.2 The kind switch (23 kinds, `state/rank.ts:7-10`; every kind has a case)

| Kind | What it does | Standalone |
|---|---|---|
| `action` | (a) pasted row: with actions not yet fetched say "Mini is still reading the actions. Try again in a moment."; else plan with `pasted`. (b) words row not the current row: the same said line. (c) actions not fetched: `runOnceFull`. (d) `opts.fromList` with pane-filled fields and the current row: focus the first field (bar). (e) else plan and run, `itemId` set for words rows. **Fields come from the item, never from `cur`** (the row click can otherwise run with the previous row's fields). | through `runWith` (`Effect standalone` kind `action`) |
| `app` | close; `openView({appId})`; `afterOpen` (bar: `onStage`); `focusFrontView()` | `{kind:"view", appId}` |
| `view` | `d.place` (a row made by `placeItems`) → `{ stay: [{ type: "step", place: d.place }] }`; `d.symbol` → `Effect deliver`; `d.snippet` → `pickSnippet` (a `fill` step when it has blanks, else deliver); `d.command === "openApps"` → `{step: apps place}`; `"workspaceSearch"` and not standalone → `{step: workspace place}` (also writes `paletteScoped`); `RECALL_CLUE` → `{step: recall clue place}`; else close and: command → `runCommand`, route → `navigate`, view → `openView({appId, viewId})`, then `afterOpen` and `focusFrontView()` (not for command or route) | all but `d.place`, `openApps`, `RECALL_CLUE` (stay local) and `workspaceSearch` (sent to the window as a command) |
| `setting` | close; `navigate(route)` | `{kind:"route"}` |
| `clipboard` | close; `copyText(entry.text, !standalone)` | toast flag only |
| `tiling` | close; `tileActiveWindow(op)` (`:1390-1395`); the only "windows" case | none (rows exist only on desktop or standalone) |
| `sysapp` | close; `launchSystemApp(sys.path)` | none |
| `system` | `runSystem(systemId)` (closes itself; `quitMini` is a dynamic `import("./palette/quit")`) | inside `runSystem` |
| `agent` | `tooLong`, close; `askAgent(text)` | `{kind:"agent", text}` |
| `web` | close; `openUrl(url)` | none (produced only with the bar on) |
| `calc` | close; `copyText(calc.copy, !standalone)` | toast flag only |
| `quicklink` | `needsQuery && !query` → set the text to `${link.title} ` and keep open (a `text` intent); else close and `openUrl(url)`. No `tooLong` | `{kind:"openUrl"}` |
| `tab`, `recent`, `chat` | close; `openChecked(hit)` | inside `openChecked` |
| `bookmark`, `history` | close; `openUrl(url, appId)` when a url, else only closes | `{kind:"openUrl"}` |
| `note`, `file`, `task`, `recipe`, `bot` | `hitTarget(hit, installed)`; close; `openView({appId, params})`; `focusFrontView()` (no `afterOpen`); a null target closes silently. Return and a click only open it. A recipe's "Run recipe" and a bot's "Run now" are Actions-menu entries (8) that carry `Effect hit-run`: `run.ts` finds `RECIPE_RUN="recipes.run.v1"` or `BOT_TRIGGER="agent.bot.trigger.v1"` (`:136`), waits for the full action row if only the slim one is loaded, builds the input (`{ id: ref }`; `botTriggerInput(a, ref)`), checks `tooLong` (`:1140`), asks first when `isRisky(a)` with `RunAgain {op:"action"}` (`:1146`), closes, and runs it with `viaBar: true` (`asked: true` after the ask). A miss says "No app provides that action."; a failure to read the list is a failure toast. In the floating picker it sends `Effect standalone` kind `action`. | `{kind:"view"}` |
| `verb` | risky and not asked → `FormEvent ask` with `RunAgain {op:"row"}`; `tooLong`; close; `runAction(action, input, {viaBar:true, asked?})` | `{kind:"action"}` |

### 9.3 Entry points differ, so `RunOpts` carries what differs

- Return passes `fromList: true` (`:1592`). A click passes none (`:1987`) and, on an action row with fields, only focuses the first field (it does not run the row). Enter inside a form field passes none (`:1642`).
- `runAt` (Cmd/Ctrl+digit in the bar, `:1237-1255`): pasted and words rows are only selected; action rows with required fields are only selected; the rest run with defaults.
- The confirm step's Run is `runConfirmed` (`:1196`): `tooLong`, close, standalone payload with `asked: true`, else `runAction(action, input, {asked:true, viaBar:true} + undoId)`; then the pasted row's `afterRun` (hand) when the status is `"ok"`. "Run it on the button" is `performConfirmed` (`:1212`), owned by copycall (`act "perform"`). Its signature, added to `run.ts` (it takes the step's `run` as `forms.ts` returns it, so it needs no `PaletteItem`): `export function runConfirmed(run: NonNullable<FormStep["run"]>, env: RunEnv): RunResult;`. It does what the bullet says, in that order, and returns `{ closed: true }`, or `{ stay: [{ type: "said", text: TOO_LONG }] }` when `tooLong` refuses (the step stays up). It needs a `RunEnv`, so it is built in roadmap phase 24a, not in Plan 1 (9.5).
- Undo (`runUndo`, `:1222`): a risky undo goes to a `confirm` step; the rest run now with `{undoId, viaBar:true}`.

### 9.4 Numbered picks (owner decision O1; replaces the design's call 4)

Cmd/Ctrl+1-9 pick the numbered things on screen. **Which numbering.** Outside rest, when a loaded plug-in has `numbersList` (only `bar`), digit n picks row n of the list (`flat[n-1]`, as `runAt` does, `Palette.tsx:1238-1255`; its chips are drawn on the first nine rows, `:1996`). Otherwise (at rest with any labs; typed with the bar off) it picks the numbered app tile: `numberedTiles(groups)` (`state/launcherModel.ts`, `NUMBERED_TILES` = 9): at rest Pinned, then Recent, then All; while typing, the results; one number per app. `EngineView.digits` maps each numbered row or app id to its digit, so the chips follow whichever numbering wins; `modHeld` shows them.

**The key.** The engine, not a plug-in, reads it, before any plug-in `key`. Two numberings keep today's two rules (O1 and the standing rule). (a) The numbered app tiles use the sheet's rule unchanged: platform mod only (`isMac ? metaKey && !ctrlKey : ctrlKey && !metaKey`, `Launcher.tsx:214`), no Alt, no Shift, `!ev.isComposing`, `!ev.repeat`, and `tileDigit(code)` (`^(?:Digit|Numpad)([1-9])$` on `code`, `launcherModel.ts`), with no `key` fallback (`Launcher.tsx:214-219`, checked). On a match the engine does `preventDefault` and `stopPropagation` (so the window's own Cmd+1-3 pane keys stay put); with no tile numbered n the key is swallowed too. (b) When a loaded plug-in has `numbersList` (bar), the list rows use the bar's own `digitPick` as today (`palette/barRows.ts:205-209`): `Digit` or the `key` 1-9, no Numpad, no composing guard and no `repeat` guard. `digitOf(ev)` is therefore one function with two modes, named for the numbering that wins (`EngineView.numbered` against `numbersList`). A plug-in never sees these keys; the plug-in's own `digitPick` import stays in `digits.ts`, which keeps the bar's rule.

**What the pick does.** An app tile opens the app as Return does. A list row: `moveTo` it first, then (a) a row whose owner's `run` answers `{ stay: [{ type: "moveId", id }] }` for `opts.digit` is only selected: a pasted line and the pasted-miss row `PASTED_MISS_ID` (copycall: its form and confirm do the rest) and a words row (bar), as `P:1243-1246` (`isPastedRow(it.id) || it.id === PASTED_MISS_ID`, then `isWordsRow`); (b) an `action` row that is not the selected row: with the full action list not yet fetched, fetch it first (`runOnceFull`), then if any field is `required` it is only selected, else it runs with `initialValues(fields)` and `{ fromList: true }` (`P:1247-1253`); (c) anything else goes through `runRow(item, { fromList: true, digit: true })`.

**Behaviour changes, recorded (12.2).** None for the digit rules: the sheet keeps its rule and the bar keeps its rule (see above). What does change: with the bar on, rest-time Cmd/Ctrl+1-9 pick numbered app tiles, not the first nine bar rows (`P:1553` is not rest-gated today), because the sheet's `launcherNumbers.ui.test.ts` binds (O1). This is the one digit change; it is an open owner decision (roadmap, open decisions).

---

### 9.5 Temporary names and what Plan 1 leaves out

Plan 1 (roadmap phases 1 to 20) ends with a partial engine. The old palette cannot build a `RunEnv` (it needs `EngineView`, `OpenRequest` and `Captured`, which only `useEngine` makes), and Plan 1 builds none. So:

| Name | Where | Why it exists | Removed |
|---|---|---|---|
| `CoreEnv`, `CORE_KINDS`, `runCore` | `run.ts` (Task 14) | run the 18 core kinds from the old palette with a narrower env | phase 99a |
| `askRow` | `rankPool.ts` (Task 7), module-private | builds the typed list's `agent:ask` row until `agentAskItem` (3) exists | phase 35 (replaced by `agentAskItem`) |
| `runIdRow` | `run.ts` (Task 15) | the skill row, `LINK_MISS_ID` and `LINK_ROW_ID` before `runRow` runs on a real env | phase 99a |
| a second `commandQuestion` / `commandAsks` call site | `Palette.tsx` | the old `run` keeps its own copy until the engine runs rows | phase 99a (with `Palette.tsx`) |
| `AskEnv` | `run.ts` (9) | `askFromField` reads three fields; Task 20 builds just those | stays (a `RunEnv` is one) |
| `legacyEscClearsText`, `legacyClose`, and the `escClearsText` field of `EscView` and `escLabel` | `types.ts` (2.9), `places.ts` (7) | the old palette mounts the engine and passes them | phase 99b, after `Palette.tsx` is deleted (phase 99) |
| `formMode` | `types.ts` (2.9) | the old palette mounts the engine | readers removed in phases 102 to 105 (remove the switches); the field is deleted in phase 105a |
| `typedMode` | `open.ts` (12.1), an export | the sheet is today's sheet until the cut-over | readers removed in phases 102 to 105; the export is deleted in phase 105a |
| `EngineProps.host`, `KeyRows` (and the types `EngineHost`, `KeyOutcome`) | `types.ts` (2.9) | the old palette mounts the engine | no roadmap phase deletes them yet (open: see 16, item 23) |

Owners of what Plan 1 leaves out:

- **Phase 24a, run rows through the engine.** `useEngine` builds the `RunEnv` (and calls each loaded plug-in's `beforeClose` in `close`, before `runPickerCloseHooks`), applies a `RunResult` through `runEffect`, and implements `runConfirmed` (9.3). It records the `RunAgain` `action` case in its own test file (`run.json` is not edited), runs `view.notes`, and makes `runEffect` run the `pin`, `core` (`clear-clipboard`) and `hit-run` effects.
- **Phase 24b, the four kinds without an owner.** `action`, `view`, `system` and `verb` move from the old switch into `runRow`; `system`'s quit goes through `./palette/quit` as a dynamic import (`run.ts` may not import it statically). `RunAgain` `plugin` is built with the first plug-in that uses it (phase 26 or 27; undecided).
- **Phase 45, number keys.** `digitOf` and `runNumbered` (9.4) are built there; Plan 1 does not build them.
- **Phases 99a and 99b, delete the temporary names above** (99a the run names, 99b the Esc names; the readers of `formMode` and `typedMode` go in phases 102 to 105; phase 105a deletes the `formMode` field and the `typedMode` export).
- `run.json` is frozen once phase 11 records it from today's code: no later phase edits, re-records or annotates it. A phase that changes an outcome on purpose writes that outcome in its own test file and names the recorded case it departs from in its hand-over.
- In Plan 1 only the engine's `close` calls `runPickerCloseHooks`; unmount does not, until the cut-over (12.2).

## 10. Plug-ins (`plugins/<id>.ts`)

A plug-in's module has one default export, built with `definePlugin` (declared in `registry.ts`, the one place that erases `S`):

```ts
// plugins/kin.ts (shape only)
export default definePlugin<KinSnap>({ id: "kin", /* members of PickerPlugin<KinSnap>, declared in 2.10 */ });
```

### 10.1 Eight plug-ins, each tied to one existing switch

| `PluginId` | Switch (signal, line) | `PluginEntry.on` |
|---|---|---|
| `sayit` | `labSayIt` (`labSignals.ts:92`) | `labSayIt` |
| `reel` | `labReel` (`labSignals.ts:44`) | `labReel` |
| `bar` | `labBar` (`labSignals.ts:15`) | `labBar` |
| `barAnswers` | `labBarAnswers` (`labSignals.ts:116`; needs the bar) | computed `labBar && labBarAnswers` |
| `recall` | `labRecall` (`labSignals.ts:17`) | `labRecall` |
| `kin` | `labKin` (`labSignals.ts:10`) | `labKin` |
| `intenttile` | `labIntentTile` (`labSignals.ts:62`; read in `frame/intentTileCommands.ts:21,39`) | `labIntentTile` |
| `copycall` | `labCopyCall` (`labSignals.ts:22`) | `labCopyCall` |

All eight switches are `export const lab… = signal(false)` in `state/labSignals.ts` at the lines shown (checked with grep). The `intentTileCommands.ts` read of `labIntentTile` (`:21,39`) is as the old contract gave it and was not re-opened.

Not plug-ins: **cairn** (a flag read inside `buildItems`), **link** (not lab-gated in the code, owner decision O4: core), **skills** (core; shown only with an Agent pane in front), **pins** (inside `bar`), **pasted rows** (inside `copycall`), **hyper** (no consumer in the palette), **phone shell** (an input: `phoneMode`).

### 10.2 Rules for plug-in code

- `read` is the only impure hook. `pool`, `list`, `rest`, `workspace`, `place`, `form`, `actions`, `hints`, `primary`, `rowDecor` are pure functions of `(ctx, snap)`. `key`, `run`, `act`, `afterRun`, `afterOpen`, `open`, `off` may act, but only through the `env` they are given.
- A plug-in whose switch is off is never imported. When the switch is on but the plug-in has not landed, the sheet shows core rows and the plug-in's rows arrive when it lands (11).
- A plug-in checks `ctx.standalone` and `ctx.locked` itself. Bar is never in the floating picker (`barOn = !standalone && labBar.value`); copy call is off when locked; reel is on only when `labReel.value && scope === "all" && !locked && !scopedOn` (`P:496`); standalone is not excluded, only the Themes stop is filtered out of the floating picker (`P:499`); the workspace place is off because `scopeOf(workspace)` is `"all"` and the workspace branch calls only `workspace()` (4.1).
- Pane anchoring is split once. `ctx.pane` is the engine's (it feeds skills and the head's pane name, so skills show with the bar off). Everything that turns it into the bar's anchor is one pure function in `frame/palette/barPanes.ts`:

```ts
import type { PaneRef } from "../picker/types";
/** barOn && !wholeWindow && !locked && pane && pane.appId !== CORE ? pane.appId : null  (P:562-565). */
export function barAppOf(pane: PaneRef | null | undefined, v: { locked: boolean; standalone: boolean; wholeWindow: boolean }): string | null;
```

  `bar` and `barAnswers` both call it with the `wholeWindow` each samples in `read` (the live signal `barWholeWindow`, `barPanes.ts:56`; it is not a field of `OpenRequest`); nobody else re-derives it. `ownLead` (`barApp` and scope all or actions) is the bar's alone. (`PaneRef` is declared in 2.2.)
- The selection chip is a pure function of `env.captured` and `env.request`. Bar's `read` returns it as null when `request.text !== ""`, when locked or standalone, or when the lasso item differs from `captured.focusedId` (`P:270-286`), and when the person removed it (a module flag, reset in `open`). It is therefore available in the first render, as `:573` is today.
- `run` is asked after the core pre-checks of 9.1 (`commandQuestion`, `commandAsks`). Recall `owns` the prefix `command:recall`, which covers `command:recall:`, `command:recallThing:`, `command:recallClue` (the clue opens `Place {kind:"plugin", plugin:"recall", id:"clue"}`) and `command:recallLoosen…`.
- A `key` function returns null when its act would do nothing (bar's Tab without a `tabTo`), so the DOM's Tab goes on as today. A plug-in never calls `preventDefault`; the engine does, for any non-null `KeyClaim`. `stopPropagation` is the claim's own `stop` flag, because today some keys stop and some do not (the table in 10.3, checked at `Palette.tsx:1525-1595`): a key that must keep the window's own shortcut behind the picker quiet says `stop: true`.
- State that several of one plug-in's slots share (reel's `skipped` try-on flag, which the try-on effect writes and the pill text reads, `P:1076-1078`, `:1117`; reel's roll direction `rollDir`, `:1063`; recall's not-it line) is one module-level signal in the plug-in's file, reset in its `open`. The engine has no store for it and the floating window, which is a separate window with its own module instances, does not share it.
- A plug-in key that needs the browser's focus moved back to the search field after it acted (bar's Tab to another pane, `:1566`) answers with an `act` whose result is `{ stay: [{ type: "focus", target: "field" }] }`.
- A plug-in that holds state (bar's selection seed and pins list, recall's record) keeps it in its own module and calls `env.touch()` when it changes. It never writes engine state.
- Selection- and form-driven side effects (bar's pane fill and pane preview asks; reel's try-on after 90 ms; bar's `dims` and `barAnchorPane` writes) live in the plug-in's `View` at slot `"effects"`, which renders nothing and uses hooks with `engine` as props. Placement (`SheetPlacement`) goes out through `dispatch({type:"placement", ...})` from that same component. (I read the reel try-on code `P:1063-1112` only through the notes; see 16.)
- Undo state: `barUndo`, `barUndoAsk` and the answers store live in a thin base module, not in the plug-in chunk, because `paneRun.ts:24,27` imports them statically and `undoFromToast` writes `barUndoAsk` and `paletteOpen`. The undo row, its key and its ask are `bar` (gated by `labBar` only); only answers need `barAnswers`. Two clean-ups belong to that base module and not to `bar`, so they hold even when the bar's chunk has not loaded or its switch went off: `barUndoAsk.value = null` on close and on unmount (`Palette.tsx:1006`, unconditional today), and `forgetBarUndo` when the switch turns off (the `:138-139` effect). The base module registers the first with `onPickerClose(fn)` (12), and the second is its own effect on `labBar`; `bar.off()` is then only for state the chunk holds itself.
- The asked undo's confirm (`Palette.tsx:998-1005`) is `bar`'s `effects` slot dispatching `{ type: "form", event: { type: "confirm", ... } }` once per row id (it keeps the last row id it asked for in a ref).
- The two groups once both titled "Pinned" are told apart: the sheet's is "Pinned", the bar's is "Pinned commands". This changes today's title (`Palette.tsx:857` says `"Pinned"`) for people with the bar on; it is listed in 12.2 behaviour changes.
- Reel: an unknown stop id falls back to `"everywhere"` (`Palette.tsx:499`: `reelOn && stops.some((st) => st.id === reel) ? reel : "everywhere"`). In v2 the reel plug-in's `place`/`pool` treat an id that is not in its stops as the top place's `everywhere` source, so a stale `Place` never leaves the list empty.
- Recall: today `recallLine` is component state (`Palette.tsx:599`, drawn at `:1937-1939`). In v2 it is the recall plug-in's module state; every write calls `env.touch()`, `read` returns it in `snap`, and the plug-in's `View` (slot `"band"`, with the clue's said lines and offers: `P:1937-1941`) draws it. `open` and `beforeClose` clear it.
- `ReadEnv.locked` can change while the picker is open (the core `unlock` act). When it flips, `useEngine` re-runs every loaded plug-in's `read` and re-checks each plug-in's `open` gates (`PluginEntry.on` and the gates in 10.1); a plug-in that is no longer allowed is treated as not loaded until `locked` flips back, and its `off()` is not called (the switch did not change).
- Bar's `barWholeWindow` (`palette/barPanes.ts:56-68`: the signal, the module effect that resets it when `paletteOpen` goes false, and `windowBarKey`, which `Frame.tsx:140` imports) stays in the base chunk and is not moved into `plugins/bar.ts`, so the reset and the key work with the lab off or the chunk not loaded. The unmount reset at `Palette.tsx:635` (not gated by the lab, skipped when `standalone`) is covered by that module effect, since the picker unmounts only after `paletteOpen` is false, and bar is never in the floating picker; no second reset is added.
- Bar's dry run and pane fill (`Palette.tsx:960-1060`) are effects keyed on the selected row and the form's values, not only on close. They live in bar's `View` at slot `"effects"` and read `engine.target` (the row Return would run, 2.9: at rest an asked undo is the first rest row while `cur` is undefined), `engine.draft` (the values the row's form would open with before anyone steps in: defaults, then a words row's text), `engine.form` (the step, once there is one, with its values and fields) and bar's own `snap`. While the row is only selected, the pane fill answers with `suggest` for that `rowId`, which the form keeps in `idle.suggest` until the person steps in (2.5); the dry run therefore sees defaults + words + overlay, as the detail pane's form does today (`P:954-985`, `P:1038-1053`). Test: open with a pending undo (`barUndoAsk` set) and expect the pane asked at once; select an action row with a words row's text and expect the ask to carry it. Their results come back through the plug-in's module state and `env.touch()`, and the form's detail lines (`paneShownLine`, `undoShownLine`, `paneFillSaid`) are drawn by bar's `View` at slot `"form"` from that state, so the engine needs no preview member. `endPanePreview` and `endPaneFill` run in `beforeClose` and when the effects component unmounts. `beforeClose` does not run when something outside the picker sets `paletteOpen.value = false` (a command, `windowBarKey` closing it, a menu opening): the engine then unmounts the picker, and that unmount runs every plug-in's `open` cleanup, so bar's `open` cleanup calls `endPanePreview()` and `endPaneFill()` too (as today's unmount cleanups do: `endPaneFill` at `P:975`, `endPanePreview` at `P:1054`, `barUndoAsk` at `P:1006`) and reel's cleanup puts the theme in use back. Test: set `paletteOpen.value = false` from outside during a dry run and during a Themes try-on, and expect the pane and the theme restored.
- At empty text with the bar on, today `cur` is `flat[0]`, so Return runs the first bar row (pinned, own command, selection, answer, undo; `Palette.tsx:380, 897`). In v2 `cur` is undefined at rest and Return opens the `leadsReturn` group or else the first tile (2.9). Standing rule: today stays, so bar's `rest()` sets `leadsReturn` on the group that lands first in its resting rows, and the engine's existing rule (the lowest `order` among marked groups wins; the asked undo beats kin) applies. This is recorded in 12.2 as a change when no bar rest group exists, and the exact first group is pinned by the golden recording (closing list b, item 1).
- The asked undo (`Palette.tsx:1040-1047`) runs after the engine's reset effects (the ones that clear the confirm step on open and on a query or `cur` change): bar's `effects` View dispatches the confirm once, only when the first resting row is the asked row (`flat[0]`, so `restFlat[0]`), and builds the confirm state with `undoOfItem(askedRow)`. `afterOpen` is not involved. The base module clears `barUndoAsk` through `onPickerClose` on every close path, and the engine also calls the `onPickerClose` callbacks on unmount (12), so a path that unmounts without `close()` clears it too, as `P:1006` does.
- `PlugCtx.pane` is engine-owned and independent of every lab (it feeds the agent skills group and the pane's name with the bar off). The anchor chip, the field's `aria-label` "Command bar for X", the lens scrim class and "Acts on the whole window" are drawn only with the bar on (`Palette.tsx:1855-1912`), so `SheetPlacement` is produced only by bar's `effects` View and goes out through `dispatch({ type: "placement", plugin: "bar", value })`; the chip text and the "Do something in ${anchor}, or search everything" placeholder come from bar's `head-lead` slot (the anchor chip, before reel's word, `P:1883-1884`) and `field` hook (2.9). Not checked: the exact wording at `P:1876-1880`; check it in phase 5 against the hook.
- Recall's clue and a reel stop or scope are independent today: the recall offer's `onOpen` calls `setClue(true)` from any reel stop or scope, and Esc (`onBack`) returns to the same stop and scope (`Palette.tsx:382, 1060, 1937-1941`; `RecallClue.tsx:208-219`). `Place` has one value, so `Place.from` (2.2) is documented as "the place the clue was opened from whenever that is not top" (not only the workspace place), and `parentOf` returns it; a clue entered from a reel stop carries `from: { kind: "plugin", plugin: "reel", id: <stop> }`. `Place.from` is set by recall's `act` for `narrow` and the offer's open (`PluginPlace.crossKinds` of the clue place is the `from` place's, so cross-search keeps running per source as today; a clue opened from the top place has no `crossKinds`). Test to add in phase 5: open the clue from a reel stop, press Esc, expect the same stop.
- Esc inside recall's clue has one owner: the engine. Today `RecallClue.tsx:208-219` installs its own capture-phase keydown for Escape (`stopPropagation`, `preventDefault`, then `onBack`) because the palette's ladder has no clue rung. In v2 the View drops that listener; Esc reaches the field or the focus scope and `escStep` returns `place`, which the engine turns into one step to `parentOf(place)` (7.1). Test to add: Esc in the clue goes back one step and does not close, with text in the field or with the field empty (the `place` rung comes before the text rung, O8); after that, an Esc clears the text if any is still typed, and the next closes.
- Recall's said lines and offers (`RecallNotItSaidLine`, `RecallForgotLine`, `RecallNotItOffer`, `RecallThingNotItOffer`) are drawn in the `band` slot. The Forgot line with Undo stays visible today even after the lab is switched off mid-session (the `P:1937` fallback); in v2 the plug-in's View is gone once it is off, and so is that Undo. Accepted as a behaviour change (12.2).
- Reel's try-on (`Palette.tsx:1063-1112`) is keyed on the selected row. Its `effects` View receives `engine` (so `cur`, `place`) and reel's `snap`; the `[source]` cleanup that restores the theme in use must not repaint while a wipe is running. The plug-in's `run` for a theme row (`keepTheme`, called from `beforeClose`) does the put-back itself (`P:1096-1104`'s order: `close()`, then `applyThemePack(active)`, then `wipeToTarget`) and sets a module flag `wiping` **only when `wipeToTarget` returns a wipe** (`w` non-null, `P:1101`), clearing it when `w.done` resolves; the effects cleanup checks the flag and does nothing while it is set. The flag is not set on the early returns (the card of the theme in use, `row.inUse`, or a theme that cannot be used, `P:1097-1098`) or when no wipe runs (`w` null, `P:1103`): there the cleanup must still put the theme in use back over the colours that were tried on, as today's `[source]` cleanup does (`P:1086-1090`). Test to add: Return on a theme card gives a wipe to the kept theme, not to the theme in use.
- The Themes stop is filtered out of the floating picker by the reel plug-in itself: `stops` is built from `ctx.standalone` (`PlugCtx` carries it, 2.10; `Palette.tsx:499`), and cross-search is off on Themes through `PluginPlace.crossKinds: "off"` (`P:505`). The engine has no source-specific code.
- Recall's helpers (`recallPaletteItems`, `recallThingItems`, `recallClueItems`, `recallHiddenHere`) read `labRecall.value` and `recallRecord(now)` internally and load from localStorage lazily (`layoutRecallStore.ts:50-100`), so a snapshot cannot be passed in today. In v2 they are changed to take their inputs: `(record, marks, hidden, query)`, with recall's `read` the only place that touches the stores. `read` calls the functions, not the bare signals: `recallRecord(now)` (`layoutRecallStore.ts:69`), `notItMarks(now)` (`:151`) and `thingNotItMarks(now)` (`:185`), because each of them runs `ensureLoaded` first and returns an empty value while the lab is off, whereas `layoutRecall.value` (`:50`) is empty until something has loaded it, and `recallNotIt` (`:143`) and `recallThingNotIt` (`:169`) are the signals behind the two mark functions (checked). It returns `{ rec, notIt, thingNotIt, hidden }`. The store has no revision counter and `poolKey()` returns a string, so recall keeps one in its module: `read` bumps `rev` when any of the three objects or `hidden` is a different object from the last `read` (a write, `rereadRecall` at `:643` and `refreshRecallForFloating` at `:662` all replace the objects), and `poolKey()` returns `String(rev)`. The engine calls every loaded plug-in's `read` before it computes `poolKey` in the same render (13). `pool`, `list`, `rest` and `workspace` stay pure.
- `PlugCtx.query` is the RAW query (as `BuildListInput` says); `PlugCtx.trimmed` is `query.trim()` and is what `CrossView.q` is compared against. Recall's "hidden here" lists compare `here.query !== query` on the raw query (`recallPaletteNotIt.tsx:76,107,110,167`), so a trailing space changes the result, as today. Every writer of `recallHiddenHere` and `recallThingsHiddenHere` (`notItFromPalette`, `thingNotItFromPalette`, the undo paths, the clue form, the offer's buttons) is an `act` or `run` of recall and must call `env.touch()`. Test to add: a query with a trailing space.
- Recall's detail-pane buttons (`RecallNarrowHint`, `RecallNotItButton` with "Take back", `RecallThingNotItButton`, `RecallRowForgetButton`, `Palette.tsx:1831-1834`) become `RowAction`s from recall's `actions(row, ctx)`: the label "Not it" or "Take back" is computed there from the marks in `snap`, and the muted sentence ("You said Not it before, so it ranks lower...") goes in the row's `row-line`.
- Shift+Return on a recall thing (10.3 row 8b) runs, in today's order (`Palette.tsx:1584-1590`): `close()` first, then `dispatchPalettePayload({ kind: "command", ... })` when standalone, else `runCommand(command)`. It is not run-before-close.
- Kin at rest needs the full item pool (`all.find((i) => i.id === "command:" + kinName)`, `P:862`), so kin sets `restNeedsPool: true`. Its `takes` removes the found row from every resting group, including core's skills group (the engine applies `takes` to every group of the list being built, typed or resting). Whether the same row also shows among the sheet's tiles was not checked.
- Kin's `holdFoundFocus`, `checkKinFileTargets` and `checkKinClosedTargets` run today in a render-phase `useState` initializer only when `!standalone` (`Palette.tsx:368-369`; `roomsCommands.ts:379,508`; `kinFoundFocus.ts:43-60`), and `releaseFoundFocus` runs on unmount whether or not the lab is on. In v2 they are kin's `open(env)`, which runs once per open and returns its cleanup (`releaseFoundFocus`), returns early when `env.standalone`, and uses `env.origin` (`holdFoundFocus(env.origin)`). They start after first paint, so kin rows may appear a moment later than today (accepted, 12.2); the registry prefetches the kin chunk when `labKin` is on.
- Kin's `list()` is called only for the standard place (4.1 steps 2-3), never for a reel stop (the `replace` path) or the workspace place (the workspace branch), which return early today (`Palette.tsx:696-712`), so the cap does not apply there, as today.
- Recall's workspace group (`P:704-710`): the plug-in's `workspace()` computes both `title` and `GroupHead.label` (`scopedRecallLabel(wsName, count)`, the aria-label); the view draws the `history` icon and the count from the head.
- `sel`, the clue and any form fill reset when the text, the scope or the reel's source changes (`Palette.tsx:1060`: `useEffect(() => { setSel(0); setClue(false); setFilling(null); }, [q, scope, source])`). v2 resets them on a change of text or place, and the reel's roll (10.3 row 3) is a place change: its `act` returns `{ stay: [{ type: "moveTo", to: 0 }, { type: "form", event: { type: "back" } }] }` besides storing `rollDir` and calling `env.touch()`, so rolling still resets the selection and the fill. The clue is closed by `Place` changing away from it.
- `paletteScoped` (read only in `Palette.tsx`) is derived from the place: the engine writes `paletteScoped.value = (place.kind === "workspace")` on every place change, and clears it on close and unmount (`P:427, 490`). Today the scope tab and "Search everything" clear it (`P:1901, 1906`); in v2 picking another place, widening or Esc to top does the same because the place changed. `scopedOn` stays `!standalone && !locked && place is workspace`.
- Pasted-call rows in the workspace search: not shown today either. `groups` returns at the `scopedOn` branch (`Palette.tsx:818`) before `pastedLead` (`:848-852`), and the `ranked` workspace branch returns before them, so the contract's "no plug-in runs in the workspace branch" (4.1) is today's behaviour, not a loss.
- Bar's `rest()` needs the item pool: pinned rows and the app's own commands are both derived from the recency-ordered pool, and own commands are computed after pinned rows are taken out (`Palette.tsx:722-742`: `pinnedLead(...)` removes the pinned ids from `pool`, then `ownCommands(pool, ownLead)`). Bar therefore sets `restNeedsPool: true`, and its `rest()` takes pinned first (`pool.hide` of the pinned ids), then own from what is left.
- Kin: the cap is today's `kinOneRowsCapped` (`roomsCommands.ts:737`, applied to the ranked standard pool at `Palette.tsx:795`). The kin plug-in's `list().hide` is `base.items` minus `kinOneRowsCapped(base.items)`, by id, so the cap is the existing function and not a copy.

### 10.3 Key claims

With the field focused, `useEngine` asks each loaded plug-in's `key(ev, keyCtx, snap)` in `ENTRIES` order; the first non-null wins. The claims are disjoint, so the order is only a tiebreak. In today's order (`P:1536-1600`, from the old contract):

`stop` is the claim's `KeyClaim.stop`, read from the code at `Palette.tsx:1525-1595` (checked): pin, row-menu, ⌘/Ctrl+digit, ⌘Z, Shift+Delete and Delete-at-end call `stopPropagation`; ⌥C, ⌥↑/↓, Backspace-seed, Tab, Shift+Return and Tab-narrow do not.

| # | Plug-in | Key | Only when | `stop` |
|---|---|---|---|---|
| 1 | `copycall` | ⌥C (`isCopyCallKey(e, plat, showCalls && cur is an action, fieldSel)`), the show-calls toggle | copycall on. The key is claimed whether or not the picker is locked, and `preventDefault` runs either way; when locked the claim is `{ intent: { type: "handled" }, stop: false }` and nothing is copied, because today `copyCall` runs only `if (!locked)` (`P:1535-1541`, checked) | no |
| 2 | `bar` | pin key (⌘⇧P); the row-menu key | bar on, `pinsOn && isPinnable(cur)` | yes |
| 3 | `reel` | ⌥↑ / ⌥↓ (no Shift exclusion; no place test: `P:1551`) | reel on, place top **or a reel stop**. Returns `{ type: "plugin", plugin: "reel", name: "roll", arg: -1 \| 1 }`; `act` stores the direction in the plug-in's module state (`rollDir`), calls `env.touch()` (the engine carries no `meta`) and returns the stay list `[{ type: "moveTo", to: 0 }, { type: "form", event: { type: "back" } }]` so the selection and any fill reset (10.2) | no |
| 4 | core | ⌘/Ctrl+1-9 | always, before any plug-in (9.4): bar's old row-numbering claim is gone; bar sets `numbersList` instead | yes |
| 5 | `bar` | ⌘Z (Ctrl+Z elsewhere) | `!q`, bar on, and `flat.find(id.startsWith("undo:"))` exists (`UNDO_PREFIX`) | yes |
| 6 | `bar` | Backspace | `!q` and a seed chip (turns it off) | no |
| 7 | `bar` | Tab, Shift+Tab | `!q`, no Meta/Ctrl/Alt, and `tabTo` (returned by `read` as two primitive ids, `{ next: string | null; prev: string | null }` rebuilt only when an id changes, so the snapshot compare sees no change; bar's `read` takes the window size, the layout and the pane boxes as its inputs, the deps of `P:894`: `barOn`, `locked`, `clue`, `wholeWindow`, `pane?.id`, `place`, `wW`, `wH`, `lay`) is non-null and its target exists: returns `{ type: "plugin", plugin: "bar", name: "tab", arg: next \| prev }`. Otherwise null, so the DOM's Tab goes on. Its `act` is today's `moveBar` (`P:1468-1477`), spelled out: look the target up in the layout (none: do nothing and return no intents); with the whole window on, set `barWholeWindow.value = false`; if the target is not the current pane, call `focusView(id)` and `env.focusMoved()` (which sets today's `tabbed` flag and makes the engine forget the typing spot); then return `{ stay: [{ type: "moveTo", to: 0 }, { type: "form", event: { type: "back" } }, { type: "said", text: "The bar is now on <app>." }, { type: "focus", target: "field" }] }` (the form event that clears the confirm step is the one `formReduce` uses to drop `confirm`, 13) | no |
| 8 | `recall` | Shift+Delete | a recall row selected | yes |
| 9 | `recall` | Delete at the end of the field (`isRecallNotItKey(e, field)`) | caret at the end; uses `KeyData.field` | yes |
| 8b | `recall` | Shift+Return | `key === "Enter" && shiftKey && !metaKey && !ctrlKey && isRecallThingRow(cur)` (`P:1584-1590`): returns `{ type: "plugin", plugin: "recall", name: "open-here" }`; `act` answers `{ closed: true, then: [{ do: "command", id: recallHereCommand(command) }] }`: the engine closes first, then `Effect command` runs `runCommand(id)` (the floating picker sends `dispatchPalettePayload({ kind: "command", command: id })`), in today's order `close()` then run (`P:1584-1590`, checked). The command is the thing row's `data.command` | no |
| 8c | `recall` | Tab (no Shift); exclusive with core row 10b, which needs the row to have fields | `ctx.form.kind === "idle"` and `canNarrow(cur)`, which is `isRecallRow(cur) && (!scopedOn || !isRecallThingRow(cur))` (`P:487`, checked; `scopedOn` is `!standalone && !locked && paletteScoped && scope === "all"`, `P:483`, so recall's `key` computes it from `KeyCtx.standalone`, `.locked` and `.scope` and its own read of `paletteScoped`): a thing row narrows only when the workspace scope is not showing. The claim is (`P:1594`): returns `{ type: "plugin", plugin: "recall", name: "narrow" }`; `act` answers `{ stay: [{ type: "step", place: { kind: "plugin", plugin: "recall", id: "clue", from }, keepText: true }] }` (`from` is the current place when it is the workspace place, else absent) | no |
| 10 | core | arrows, Return, ⌘/Ctrl+Return, ⌘/Ctrl+K (not a `key` outcome: the window calls `pressOpenKey`, 12.2; a second press opens Actions from the cut-over on, O6), Esc (`escStep`: menu, form, place, text, close, O8; not a `key` outcome: `key` returns `{ prevent: false, stop: false }` for Escape and the view sends `Intent back`) | always | per key |
| 10b | core | Tab, no Shift | the selected action row has `fields` (`P:1593`): emits `{ type: "focus", target: "first-field" }`. It runs after Return and before row 8c, as at `P:1592-1594`; with `formMode: "step"` it does not fire (Tab inside a form is the browser's) | no |

Today's order of branches (`P:1573-1595`): arrows, ⌘/Ctrl+Return (asks the agent), **then** Shift+Return on a recall thing, then Return, then Tab to a form field, then Tab-narrow. So ⌘⇧Return asks the agent, and rows 8b and 8c are claims that run before the core keys only because their conditions are exclusive with the core ones above (8b excludes Meta and Ctrl; 8c needs no form fields on the selected row: with `formMode: "pane"` during the migration the view passes `KeyRows.hasFields` and the engine does not read `form.kind` for Tab, so 8c does not fire; in step mode Tab inside a form is the browser's).

With a tile focused (the sheet's own tiles), the tile's handler wins: Alt+Shift+Arrow acts only on a focused pinned tile (`Launcher.tsx:231-236`, via `document.activeElement`). Bar's Tab (`!q`) and recall's Tab-narrow (needs rows, which need a query) are disjoint (`tabTo` is null for a clue, `:891`). The old contract's rule that a typed ⌘/Ctrl+digit is a core no-op is dropped: under O1 core numbers the apps shown while typing.

---

## 11. `registry.ts`: the list, the loader, the prefetch

```ts
import type { ReadonlySignal } from "@preact/signals";
import type { PaletteItem, PickerPlugin, PluginEntry } from "./types";

/** The ONE place a lab's name is written in the picker chunk. One line per lab, each with a literal `import()`.
 *  Order: sayit, reel, bar, barAnswers, recall, kin, intenttile, copycall. */
export const ENTRIES: readonly PluginEntry[];
/** The one cast that erases a plug-in's snapshot type. */
export function definePlugin<S>(p: PickerPlugin<S>): PickerPlugin;
/** Bumps each time a plug-in lands, a refresh resolves, or (after prefetchPlugins() has been called) a switch changes. The list memo reads it. A plug-in's touch() is not counted here; the engine keeps its own signal for that. */
export const pluginsVersion: ReadonlySignal<number>;
/** Loaded and switched on, in ENTRIES order. Never awaits. */
export function loadedPlugins(): readonly PickerPlugin[];
/** The plug-in that owns a row, by id prefix (`owns`); null for core rows. */
export function ownerOf(item: PaletteItem): PickerPlugin | null;
/** Starts loading every plug-in whose switch is on, once each. An entry's `refresh` runs once, before that entry's own `on` is read: the chains run in parallel, so a slow or failing `refresh` never delays another entry's load. Resolves when they settle. A failed import is swallowed and retried on the next call. */
export function ensurePlugins(): Promise<void>;
/** Idle prefetch: `ensurePlugins()`, plus a subscription to every `on` signal that (a) loads a plug-in when its switch turns on later and (b) calls `off()` once on a loaded plug-in when its switch turns off, whether or not a sheet is open. Returns the unsubscribe. */
export function prefetchPlugins(): () => void;
```

**Loading without delaying paint.**
1. **Base chunk.** No lab name or lab import is in it. `main.tsx`'s idle block (`:164-168`, today `void import("./frame/Palette")`) becomes `void import("./frame/Launcher")` plus `void import("./frame/picker/registry").then((m) => { m.prefetchPlugins(); })`. `App.tsx:21,31` (the floating picker's `loadPalette`) repoints the same way and also calls `prefetchPlugins()`.
2. **First open.** `useEngine` calls `loadedPlugins()`, renders with whatever is there, then calls `ensurePlugins()` without awaiting. `EngineView.pluginsLoading` is true until they settle.
3. **Arrival.** Each load resolves, `pluginsVersion` bumps, the list memo (it lists `pluginsVersion.value`) recomputes, the lab's rows appear. Nothing waited.
4. **Switch off.** `loadedPlugins()` filters on `entry.on.value`; the module stays in memory and contributes nothing; its `open` cleanup runs and `off()` is called once.
5. **Rest sheet.** `restGroups` reads the same list, so a lab's resting group also arrives late and never blocks the tiles.
6. **Late arrival during an open sheet.** `open(env)` is called with the `origin` captured at the sheet's open (so kin still reads the sidebar's focus origin). A plug-in that lands after the sheet opened therefore reads state a moment later than today's palette did (today the lab code is in the same chunk and reads at mount); that is an accepted change, recorded in 12.2. A plug-in `place()` that returns null until then keeps the place (7.1).
7. **Floating window.** `hideCalls()` (the copy-call show-calls toggle, module state in `callView.tsx`, shared with the top bar's actions and the widgets' buttons) is called today when the floating palette closes and again when it is shown (`Palette.tsx:420, 466`), so the toggle does not persist across re-shows. It is not a lab's rule (the toggle is shared), so the floating host calls `hideCalls()` where it hides and shows the floating picker, beside `closeFloatingPalette()`; the picker's `paletteSession.seq` and `session.locked` (`state/desktopBridge.ts:60,142-143`) are read only by that host. It never calls `wireLabs()`, so `labRecall` is set only by `refreshRecallForFloating` (`layoutRecallStore.ts:662`); `PluginEntry.refresh` for recall awaits it before `on` is read. The floating host mounts `session.shown ? <Picker key={seq} standalone/> : null`; unmount is close. `requestPaletteReady` stays once in the host. (Not shown to be enough: 16.) Today the floating Palette is mounted once and an effect re-resets it on every show (`Palette.tsx:455-471`: `setQ("")`, `setScope`, `setReel`, `setSel(0)`, `setFilling(null)`, `setClue(false)`, `setRecallLine(null)`, `resetRecallNotIt()`, `hideCalls()`, `refreshRecallForFloating()`); a remount per show gives the same reset by construction and is a change of mechanism, with these rules. `PluginEntry.refresh` runs once per entry, inside the first load chain that `ensurePlugins` starts; a second `ensurePlugins()` does not re-run it, and the registry exports nothing that does. The remount per show needs it on every show (today `refreshRecallForFloating()` runs on every show, `Palette.tsx:455-471`), so re-running each entry's `refresh` on a standalone mount (the entry is reachable through `ENTRIES`) is built with the sheet as the floating window (Plan 2); Plan 1 builds no such re-run. `refreshRecallForFloating` sets `labRecall.value`, so recall's `on` is false until `refresh` resolves; the registry bumps `pluginsVersion` when the first run resolves, and the engine reads `on` and re-samples `read` after it. Recall's chunk is not in the base chunk and is never imported before its switch is on: `ensurePlugins` awaits `refresh`, reads `on`, then imports. `prefetchPlugins` in the floating window (`App.tsx`) does the same at idle, so `refresh` has usually resolved and the chunk is in before the first show; when it has not, recall's rows arrive a moment after the first show (already in the accepted changes of 12.2). The window never calls `wireLabs` (`labs.ts:1268-1270`, which `Frame.tsx:350,582` call only in the main window; checked), so no other switch is ever set there and the other entries load only if their `on` is already true.
8. `commandsLoader.ts` and `runCommandSoon` are untouched.

**Tests this serves.** `palettePrefetch.ui.test.ts` and the `Main.idlePrefetch` test repoint from `./frame/Palette` to `./frame/Launcher` plus the registry. New: with every switch off no lab chunk is requested; a source test greps `commandsLoader.ts`, `registry.ts` (except the `ENTRIES` literal `import()`s) and every file under `frame/picker/` except `plugins/` for static imports of `plugins/` and of lab modules; kin rows are at most four once the kin plug-in has landed; switching a lab off then on shows no undo row. The commands chunk (`commands.ts`) still imports `recallCommands` (`:74`), `sayItCommands` (`:33`), `voice/start` (`:37`), `intentTileCommands` (`:79`) and `roomsCommands` (`:8`) statically, as today (run handlers and command rows stay there), so the source test covers picker code only. "Imported only when its switch is on" therefore means: the picker never imports a lab statically; the lazily loaded commands chunk may, and `importOrder.ui.test.ts` expectations for that shared chunk are updated in the batch that touches `commands.ts`.

---

## 12. `open.ts`: the open state, the key press, the internal switch

`open.ts` reads no `store.ts` export at module top level (every use is inside a function), because `store.ts` imports `open.ts` from phase 78 on.

```ts
import type { ReadonlySignal, Signal } from "@preact/signals";
import type { OpenRequest, Place } from "./types";

/** Reads `paletteSeed` (store.ts:159), `paletteScoped` (store.ts:175) and `pickerPlace`. Does not clear them. (The whole-window flag is not part of it: `barWholeWindow` stays its own signal, `barPanes.ts:56`.) */
export function readOpenRequest(): OpenRequest;
/** Clears `paletteSeed`, `paletteScoped` and `pickerPlace`. NOT called when a request is applied: today's seed effect (`P:442-444`) applies a changed non-empty seed while the palette is open and leaves the signal alone. Called on close (`P:426-427`) and on unmount (today only `paletteScoped` is cleared on unmount, `P:490`; clearing the seed and place too is an accepted change, recorded in 12.2). */
export function clearOpenRequest(): void;
/** Registers `fn` to run on every close and every unmount of the picker, whether or not any plug-in chunk loaded (in Plan 1 only the engine's `close` calls them; unmount does not until the cut-over, 12.2). Returns the unregister. The base module for undo state registers the `barUndoAsk = null` clear here (10.2). The engine calls these through `runPickerCloseHooks` after `beforeClose` and before it unmounts. */
export function onPickerClose(fn: () => void): () => void;
/** Runs every function registered with `onPickerClose`, in the order registered. The engine's `close` is the only caller. A function that throws is logged with `console.error` and does not stop the ones after it, and does not make this throw. */
export function runPickerCloseHooks(): void;
/** NEW signal beside paletteSeed: a place to open in. null = top. Cleared by clearOpenRequest. */
export const pickerPlace: Signal<Place | null>;
/** The one helper every opener that carries text or a place uses. `openWorkspaceSearch(text, scoped)` (store.ts:165-169) becomes a call to it. `openLauncher()` is `openPicker({ text: "", place: { kind: "top" } })`; "Open app…" is `openPicker({ place: { kind: "scope", scope: "apps" } })`. */
export function openPicker(req?: Partial<OpenRequest>): void;
/** Cmd/Ctrl+K: opens when closed. A second press with the sheet open closes it while `SECOND_PRESS_OPENS_ACTIONS` is false, as `Frame.tsx:139` and `commands.ts:142` do today for the old palette. From the cut-over the constant is true and the second press raises `actionsRequest` instead; the picker stays open (O6). */
export function pressOpenKey(): void;
/** Test seam for `pressOpenKey`, not part of the interface: `pressOpenKey()` is `pressOpenKeyWith(SECOND_PRESS_OPENS_ACTIONS)`. Only `open.test.ts` imports it; no shipped file may. Deleted in roadmap phase 102, the first batch that removes the switches. */
export function pressOpenKeyWith(secondOpensActions: boolean): void;
/** Policy, one line in `open.ts` (O6). False while the old palette is on Cmd+K, because a second press closes it, as `Frame.tsx:139` and `commands.ts:142` do today; the sheet opens Actions on a second press (design 11.1), so the cut-over (roadmap phase 84) sets it to true. Actions is also reachable through the footer's core `actions` hint, which carries `intent: { type: "menu", open: true }` and is reached by Tab. */
export const SECOND_PRESS_OPENS_ACTIONS: boolean;
/** A counter the sheet watches while it is open (roadmap phase 38: the sheet opens the Actions menu for the highlighted row when it rises); `pressOpenKey` bumps it only when `SECOND_PRESS_OPENS_ACTIONS` is true and the sheet is open. */
export const actionsRequest: ReadonlySignal<number>;
/** INTERNAL, temporary. False until the cut-over. While false the sheet is today's sheet byte for byte (its search stays app-only). Tests flip it. The cut-over (roadmap phase 84) makes it default to true; read by nothing after roadmap phases 102 to 105; the export itself is deleted in phase 105a. */
export const typedMode: Signal<boolean>;
```

### 12.1 During the migration (phases 1-6)

Nothing about `paletteOpen` (`state/store.ts:158`) or `launcherOpen` (`state/launcher.ts:38`) changes; `openLauncher()` still closes the palette (`launcher.ts:123`). `pressOpenKey` is bound to no key. Cmd+K, `togglePalette` (`commands.ts:142`) and `Frame.tsx:139` stay on the old palette. The sheet's typed branch is `typedMode.value && (query !== "" || place.kind !== "top" || form.kind !== "idle")`. `openPicker` writes the same signals the old palette reads plus `pickerPlace`, which the old palette ignores.

### 12.2 At the cut-over (one change)

1. `paletteOpen` (`store.ts`, one writable signal) is the single open state, passed into `createLauncherState(storage, open?: Signal<boolean>)` (`launcherModel.ts:212`, which today takes only `storage` and makes its own `open` signal) so `launcherOpen` reads it; `open` defaults to a new signal, so the model's own tests that call it with one argument do not change. `launcher.open`, `.show()` and `.hide()` keep their names (`launcherNumbers.ui.test.ts` calls them). `launcher.ts` imports `store.ts` (it writes `paletteOpen` at `:123`), so the signal stays in `store.ts`; `paletteOpen` stays exported so the test lines that use it and `paletteSeed` do not churn.
2. `togglePalette` and `Frame.tsx:139` call `pressOpenKey` (roadmap phase 80, with the constant false so a second press still closes the old palette). At the cut-over (roadmap phase 84) `SECOND_PRESS_OPENS_ACTIONS` becomes true, so a second Cmd/Ctrl+K opens Actions for the highlighted row instead of closing the picker (O6). `windowBarKey` (`barPanes.ts:65-68`) keeps closing: the window-bar key is not Cmd+K. The Hyper+Space preset is bound to `togglePalette`, so it follows Cmd+K (design section 6): a second press opens Actions from the cut-over on.
3. `openLauncher` and `toggleLauncher` stop closing a second thing.
4. `Palette.tsx`, `palette.css` and `formMode` go, and nothing reads `typedMode` once its readers are removed (roadmap phases 99 and 102 to 105); its export in `open.ts` is deleted in phase 105a (12).
5. **Mounts.** `frame/Launcher.tsx` stays as a one-line facade, `export { Picker as Launcher } from "./picker/Picker"` plus `launcherOptionId`, because five tests import `Launcher` from it (`launcherNumbers`, `launcherArrange`, `appMenusFold`, `palette`, `sidebarReach` `.ui.test.ts`) and `launcherNumbers.ui.test.ts` must pass without edits (O1). `FrameOverlays.tsx:51-52,68,74` drops `<Palette />` and mounts `<Launcher />` once, on `paletteOpen.value`. `App.tsx:21,31,108` (`loadPalette`, `<Palette standalone />`) repoints to `import("./frame/picker/Picker")` and `<Picker standalone />`. `main.tsx:168` (the idle `import("./frame/Palette")`, checked) becomes `import("./frame/Launcher")` plus the registry prefetch of 11. `palettePrefetch.ui.test.ts` and `Main.idlePrefetch` read these lines and move in a batch (12.3).
6. **Menus and occlusion.** `navigationKey()` (`state/menus.ts:20`) loses its `launcherOpen` token (one open signal now says `"palette"`): the key has one field fewer, `paletteClosedOnly` (`menusCore.ts:43`) still reads index 2, and the four strings at `menusCore.test.ts:113-116` each drop one field. Every other reader of `launcherOpen` (the definition is `launcher.ts:38`, `launcherOpen = launcher.open`; found by search) is unchanged. `Frame.tsx:254, 289, 291, 293, 295, 297`, `frame/labKeys.ts:57` and `state/nativeAppMenu.ts:105` each already test `paletteOpen.value || launcherOpen.value` (or `&&` of the two negations), so folding the two signals into one changes nothing for them. `FrameOverlays.tsx:74` (`{launcherOpen.value && <Launcher />}`) is the mount that item 5 replaces. `Sidebar.tsx:223` shows the open state in `aria-expanded` on the "All apps" button; after the cut-over it also reads true while ⌘K is open (recorded below). The sheet keeps `useOverlayHold("launcher")` (`Launcher.tsx:93`) and takes no `occlude("palette")`, as design section 7 says; `popups.audit.test.ts:33` keeps naming it, in `frame/picker/Picker.tsx`. `OVERLAY_BOX_SELECTOR` (`occlusion.ts:246`) and `OVERLAY_MODAL_SELECTOR` (`:248`) gain `.lc-panel` and `.lc-scrim` only if a test shows the typed sheet is not hidden over native pages with the hold alone (open decision). Not checked: whether `.lc-panel` is measurable there (it is `position: fixed`, `launcher.css:4`) and what the phone shell needs.

**Seed.** The seed effect is `P:442-444` (it fires on change only; no counter is needed). Every writer of `paletteOpen` is classified (roadmap, ledger in `openers.test.ts`). Writers that carry text, a scope or a place go through `openPicker`: `openWorkspaceSearch` (`store.ts:165-169`), `commands.ts:204`, `callOpen.ts:63`, `sayItRun.ts:100-101` and `nativeAppMenu.ts:113-116`. Writers of a plain open or toggle stay as they are, because they write the one signal: `TopBand.tsx:216`, `Sidebar.tsx:466,495,532`, `Rehearse.tsx:174`, `frames/actions.tsx:32`, `paneRun.ts:170`, `commands.ts:141-142` and `barPanes.ts:65,68`. `PhoneShell.tsx:176` becomes `openPicker()` and `Frame.tsx:139` becomes `pressOpenKey()`. `openLauncher()` (`launcher.ts:123-124`; callers `Sidebar.tsx:509`, `PopWindow.tsx:136`, `TintFrame.tsx:322`, and the `commands.ts` and `Frame.tsx` uses found by search) writes the same signal after the fold. `clearOpenRequest` also runs on unmount, so a seed written while the sheet is closed (the "seed gap") is not left behind to open the next sheet with old text.

**Behaviour changes the cut-over makes.** Settled by the owner (O6 to O10): a second Cmd/Ctrl+K (item 2 above), Esc, the detail pane, the footer cap and the empty-text rows, each marked below. The rest are not decided by the owner and are listed in 16:
- Esc steps back out of a place (a scope, "This workspace", a reel stop) first, then clears the typed text, then closes, for every view (7.1, O8). Today's ladder has neither the place rung nor a text rung without the bar (`P:1014-1022`). Both start at the cut-over; the old palette keeps today's Esc until then (roadmap C2). The test recorded against the old palette, "Esc on a reel stop closes", is replaced by one that says it steps back.
- The always-visible detail pane is gone from the sheet and its extra actions are entries in Actions (O7, 8); the old palette keeps its pane until the cut-over.
- At empty text the old palette's standard rows (up to 6 per kind) and extra rows (up to 3 per kind) go away; the sheet shows its rest list (O10, 4.3).
- With the bar on, rest-time Cmd/Ctrl+1-9 pick the numbered app tiles, not the first nine bar rows (9.4). No other digit rule changes.
- The bar's pane fill no longer waits for a wide window (`wW > BAR_DETAIL_MIN_W`, `P:971`), because the detail pane it was gated on is gone from the sheet (O7, 8).
- A seed or place left in `paletteSeed`/`pickerPlace` is cleared when the picker unmounts, not only when it closes (the "seed gap", above).
- A plug-in that lands after the sheet opened reads its state a moment later than today (11, step 6).
- The "Forgot" line's Undo (recall) disappears if the recall switch is turned off while the picker is open (it stays today).
- The floating picker is remounted on every show instead of being reset by an effect (11, step 7); recall's rows in it may arrive a moment after the first show if its code is not already loaded.
- With the bar on, Return at empty text runs the first bar row today; v2 keeps it through bar's `leadsReturn` (10.2), and falls back to the first tile only when the bar has no resting rows.
- The bar's pinned-commands group is titled "Pinned commands" where today's palette titles it "Pinned" (`Palette.tsx:857`). Not decided by the owner: if the owner wants the old title, tell the two groups apart by key (`PINNED_GROUP_KEY`) and not by title.
- Core's skills group shows at rest, as the palette's does today and the sheet's does not (4, `restGroups`); spec 5.1 says every lab off is today's sheet.
- `Mod+Shift+A` while the palette is open (traced: `Frame.tsx:141`, `launcher.ts:123-124`). Today the palette is open and the sheet closed, so `toggleLauncher` calls `openLauncher()`, which closes the palette and shows the sheet: a person goes from the palette to the sheet. After the cut-over `launcher.open` is `paletteOpen`, so an unchanged `toggleLauncher` (`if (open) hide`) would close the picker. Decision (keeps today's result): `toggleLauncher` closes only when the picker is at rest; with text, a place or a form it calls `openPicker({ text: "", place: top })`, which is today's palette-to-sheet hop. Recorded here as a change of mechanism with the same result.
- `closePaletteOnPopup` (`menus.ts:41-47`) would close the whole sheet, at rest too, when a kit pop-up opens. Not traced.
- `menusCore.test.ts:111-116` needs new cases; `navigationKey()` indexes 2 and 3 move.
- The phone shell: `PhoneShell.tsx:158` closes the commands fan (`fanOpen`: the effect at `:158` runs `close(false)` when `paletteOpen.value` is set; checked) and stays; its bar stop (`:176`) becomes `openPicker()`. How the fan and the one-picker sheet share the phone screen (16.17) is not checked.
- With `formMode: "step"`, the footer no longer shows "⇥ edit fields" (today it shows it for every row, `P:2045`); see 2.8.
- The footer shows at most six hints, in `Hint.priority` order (O9); today up to 10 show (`P:2045-2056`). Phase 39 gives the sheet the cap; it reaches everyone here. See 2.8.
- With the bar on, Tab at empty text moves the bar to the next pane instead of moving the focus into the tiles, as the sheet does today (16.20; not decided by the owner).
- Picking a scope chip and then "All" no longer returns to the reel stop that was showing, because a place is one value (16.21; not decided by the owner).
- The sidebar's "All apps" button (`Sidebar.tsx:223`) has `aria-expanded` true while ⌘K is open too, because there is one open signal (item 6).
- On a cold first open the bar's placement (anchor chip, lens scrim, the field's "Command bar for X" label) arrives a moment after the first paint: bar's `SheetPlacement` is produced by its `effects` View, which mounts only once the bar chunk has loaded (10.2). Today the palette's own code produces it in the first render.
- Recall's clue no longer has its own capture-phase Escape listener (`RecallClue.tsx:208-219`): Esc is the engine's `escStep` (7.1, 10.2). The visible result is the same: one step back first, then, as everywhere, any text still typed clears and the picker closes (O8).
- The engine ignores a keydown while an IME is composing (`KeyData.isComposing`, 2.7), before any plug-in sees it. Today `Palette.tsx` has no composing check at all (no `isComposing` or `composing` in the file, checked by search), so a Return that confirms an IME candidate runs the selected row, and Shift+Return and ⌘/Ctrl+Return do too. The sheet's digit handler already has the check (`Launcher.tsx:214`). Not decided by the owner.
- The Themes stop's list now updates while the picker is open when a pack is installed or the preference changes: today the `buildList` memo omits `userPacks`, `installedPacks` and `themePackPref` from its dependencies (`P:816` against `P:683-694`, checked), so the list is stale until the text changes; v2 puts them in reel's `poolKey` (4.2).
- `releaseFoundFocus` runs only when kin's chunk is loaded; today it runs on every unmount (`P:369`). No visible change: `releaseFoundFocus` only sets `held = null` (`kinFoundFocus.ts:53-55`), and with kin off `holdFoundFocus` has already left `held` null (`:44-45`).

### 12.3 Porting the tests (owner decision O5)

Old palette tests keep running against the old palette until the cut-over. They are ported in batches of at most fifteen files, one batch per step (a phase that changes only test files may touch up to fifteen files, O11); each batch is its own commit. `launcherNumbers.ui.test.ts` passes unedited at every step (read from the file, 85 lines: the field is `input[role="combobox"]` (`:29`) with no `aria-activedescendant` (`:81`); the tiles are `.lc-row[data-app]` inside `.lc-grid[data-group]`, each with a `.lc-num` and an `.lc-open` carrying `aria-keyshortcuts` (`Meta+1` or `Control+1`); the footer is `.lc-foot` with a "More…" button; an empty result is `.lc-empty` with the text `Nothing matches "zzqx".`; the default tile is `.lc-row[data-default]` with `.lc-ret`; and there is exactly one `[role=status],[aria-live]`; it also imports `launcher`, `launcherDrag` and `arrangeFor` from `state/launcher`). So the view keeps these class names and attributes, and where the Actions menu or the footer needs markup that cannot fit them, the view may be edited, not the test. Tests that read source text or the module graph and move with the code: `leadTile.test.ts`, `popups.audit.test.ts:32`, `paletteFit.test.ts`, `palette.actionSource.ui.test.ts:56-57`, `trustLedgerKeyboard.ui.test.ts:12`, `computerOnlyBar.ui.test.ts` (`phoneLeftOut`), `palettePrefetch.ui.test.ts`, `Main.idlePrefetch`, `menusCore.test.ts`.

---

## 13. `useEngine.ts`

```ts
import type { Engine, EngineProps } from "./types";
/** Called by a component that exists only while the sheet is open (unmount = close: it runs every `open` cleanup, disposes the cross search, calls clearOpenRequest). */
export function useEngine(props: EngineProps): Engine;
```

**In:** `standalone` and `formMode` (`EngineProps`, 2.9; the `formMode` field is deleted in phase 105a), plus the temporary `host`, `legacyEscClearsText` and `legacyClose` (Plan 1 only; `legacyEscClearsText` and `legacyClose` are deleted in phase 99b, after `Palette.tsx` is deleted in phase 99). The view calls `dispatch`, renders `view`, applies `view.focus`, mounts each loaded plug-in's `View` for the slots it needs, and keeps only DOM refs.

**Out:** `EngineView` (2.9). `phase` is `"form"` when a form step is up (`form.kind !== "idle"`); else `"rest"` when `query.trim() === ""` and the place is top; else `"place"` when the place is not top; else `"typed"`. At rest `list` is empty and `buildList` is not called; the grid comes from `EngineView.apps`, the same `groupApps(...)` result the sheet draws today (it is memoised here; `Launcher.tsx:113-115` recomputes it every render).

**Owns:** the text, place, selection, the full action list (`fullList` `:637`, `fetched`, `incomplete`), `FormState`, the Actions menu, the cross search, the `read()` snapshots, the open request, the captured `origin` (read in the first render, before the field takes focus), the signal behind `OpenEnv.touch()` (built with the plug-in host in Plan 2; `pluginsVersion` is written only inside `registry.ts`), the `mounted` guard (`:638`: results that arrive after unmount are dropped), `refusedLong` (`:589`: the too-long line, shown until the text changes), and the loaders the palette runs today, each named with when it loads and clears: the quicklinks (`api.coreSettings` then `parseQuicklinks`, loaded on mount and when `locked` flips, cleared to `[]` while locked, `P:474-479`; they feed `BuildListInput.links`, which is gated by `!locked`); `loadClipKeep(standalone)` on mount and on each `session.seq` (`P:452`); the clipboard state (`shownClipboard`, `clipboardKeep`, `clipboardHeld`) read into `pools`; `loadPaneSkills(skillPane)` whenever the focused agent pane changes, dropped if the pane changed before it resolved (`P:536-541`); `loadBotPictures(cross.hits, actions, ...)` after the hits change and `clearBotPictures()` on a workspace change and on unmount (`P:523-525`; `ItemMark` reads them). All are core (none is a lab's), run in `useEngine`, and reset on remount because the engine unmounts on close. And two memos:

```
list = useMemo(() => buildList(input),
  [query, place, now-bucket, locked, standalone, workspace.id, agent.id, pane?.id, usage, cross.view, pools, snaps, pluginsVersion.value])
all  = useMemo(() => buildItems(actions),
  [actions, apps.value, catalogVersion.value, pluginCommands.value, addOnReadFailed.value, phone, poolKey, launcherApps, labCairn, pagesCache])
```

`poolKey = loadedPlugins().map((p) => p.poolKey?.() ?? "").join("|")`; `phone = phoneMode.value`. `launcherApps`, `labCairn` and the settings-pages cache (`getPages()`) are read inside `buildItems` and are missing from today's dependency list (`:667`); they are added. Every field of `BuildListInput` is a stable reference or a primitive. `now` changes only on an input change or a `touch()`, not per render or per second.

**Rules.**
- *Snapshot stability.* `read()` runs each render; the engine keeps a plug-in's previous `snap` when the new one is shallow-equal, so memos do not rebuild.
- *Key order.* With the field focused: plug-in keys (10.3), then core keys. With a tile focused: the tile's own handler wins.
- *Keys the view keeps* (today's `onKey` on the panel, `Launcher.tsx:213-251`, read; the view's `onKeyDown` sits on the panel, so it sees keys from the field and from a tile, and it runs before the field's engine keys). These are not engine intents and not plug-in keys: **Alt+Return** (`Enter` with `altKey`, no Meta or Ctrl) opens the arrange bar of the focused tile, or from the field of the first result (`first`, in its group `results`, `pinned`, `recent` or `all`); **Alt+Shift+Arrow** on a pinned tile calls `movePin` and refocuses the tile (`:231-237`); **arrows** between tiles by `neighbour`, ArrowUp from the first tile back to the field; **ArrowDown from the field** focuses the first tile (`:240-243`); **Tab** is native; drag-to-reorder (`startDrag`, `launcherDrag`, `reorderPin`, `:151-190`); the arrange bar (`arrangeFor`, `arrangeOptionsFor`); and a click on the scrim closes. The engine ignores a Return with Alt held, so the view's handler and the engine never both act on it (the view stops it with `preventDefault` before the engine reads it). Core's digit key is the engine's (9.4), not the view's, so the view's handler does not copy `Launcher.tsx:214-222`. Typed (not at rest), arrows and Return are the engine's, since the focus then stays in the field. Test to add in phase 4: Alt+Return in the field with text typed arranges the first result's tile and does not open it.
- *Return at rest.* Opens `rest.leadsReturn` (a `Placed` with `leadsReturn`, kin's rest row) when there is one, else the first tile (`first`, `Launcher.tsx:123`, `:229-231`).
- *Digits.* Core ⌘/Ctrl+1-9 follow 9.4. The key is swallowed even when nothing matches (`Launcher.tsx:214-222`).
- `restNeedsPool` plug-ins get `ctx.pool` at rest; otherwise it is `[]` and the pool is not built.
- *Esc.* `escStep` (7.1), fed `escClearsText = props.legacyEscClearsText ?? true`, and fed the live place once phase 43 lands (until then the top place, for the old palette always).
- *Seed.* The engine watches `paletteSeed`, `paletteScoped` and `pickerPlace` while open and applies a changed non-empty seed (`setQ(seed)` and the place back to top, as `:442-444` does with `setScope("all")`), a changed `pickerPlace` and a `paletteScoped` turned on. It never clears them when it applies (12).
- *Selection.* `sel` goes back to 0 when the text or the place changes (`P:1060`, which also drops the clue and the snippet fill; a place change resets the `fill` form step too). Today the selection follows a row by id in exactly two cases: a pin flip (`flipPin` sets `follow.current = item.id`, `P:609`; the effect at `P:1008-1013` then moves `sel` to where the row went) and a cross-search arrival while the selection is not on row 0 (`searchSelection.current = sel > 0 ? cur?.id ?? null : null`, `P:898`, handed to `follow` by `onAccept`, `P:512-513`). In every other case `sel` is an index and stays the same index when the list changes under it, so `touch()` (a plug-in's state changed) keeps the **index**, not the row. `Intent moveId` is lazy: it takes effect on the next list, and is what the pin flip and `onAccept` send. At rest `moveId` records `restCur` (the view sends it when a rest row takes focus). Test to add in phase 4: cross hits arrive with the selection on row 0 and it stays on row 0 (a new row may now be there), and with the selection on row 3 it follows that row's id.
- *Rest rows.* The rest groups are DOM-focusable rows in the arrow order with the tiles. Return on a focused rest row, a click and `Intent run { rowId }` resolve the row in `flat` or in `restFlat`. ⌘Z at rest and the asked undo read `restFlat`.
- *Text change.* A change of text clears the confirm and ask steps (`formReduce` `query`), and the engine also clears `said`, `refusedLong` and the Actions menu (`P:987`).
- *Close.* `close()` runs every loaded plug-in's `beforeClose` in ENTRIES order (bar's `endPanePreview()` first, `P:424`), then the `onPickerClose` callbacks through `runPickerCloseHooks()` (12), then clears the open request, then the component unmounts and the `open` cleanups run.
- *Field.* `EngineView.field` is core's (`label`, `placeholder`, and `describedBy: ["pal-hints"]`), changed by plug-in `field` hooks only when `phase !== "rest"`; the workspace place says `Search ${workspaceName || "this workspace"}` (`P:1891`). `pal-seed` is added by bar's hook (`P:1892`) and drawn by bar's `head-start` slot.
- *modHeld.* True while the platform's mod key is held with no Alt or Shift (the predicate of 9.4), in every phase; today it is bar-gated (`P:1024-1033`).
- *Focus.* `OpenEnv.focusMoved()` makes the engine forget the typing spot (snippets and emoji then go to the clipboard) and on close focus the front view instead of `origin`.
- *Count and placeholder.* `EngineView.count` is `"{results} of {installed}"` while the apps list is being searched (null otherwise; `.lc-count`) and `placeholder` is `Search N apps` or `Search apps` (O3). `said` is `searchSaid(...)` for the apps list and the palette's composition line for the typed list; one `role="status"` region carries it.

---

## 14. Table: one row per lab and per everyday extra

Members, as declared in 2.10: **P** `pool` (`hide`/`extra`/`replace`), **L** `list` (`hide`/`add`/`groups`/`kindOrder`/`rewrite`/`noMatch`), **R** `rest`, **W** `workspace`, **Pl** `place`, **F** `form`, **A** `actions`, **H** `hints`, **Pr** `primary`, **K** `key`, **Run** `run`/`act`/`afterRun`/`afterOpen`, **O** `open`, **Off** `off`, **V** `View` (slot), **S** `read`, **Pk** `poolKey`, **Nl** `numbersList`, **Fd** `field`, **Bc** `beforeClose`, **Cl** `onPickerClose` (a function in `open.ts`, not a member). "Line" is today's `Palette.tsx` unless a path is given; lines marked † are carried from the old contract and were not re-read for this one.

| Item | Kind | Members used | Where its code lives today |
|---|---|---|---|
| Bar: own commands, selection rows, plain words, pins, pane preview and fill, whole-window, anchor | lab `bar` | P (`hide`: the pinned ids whenever there are any and the scope is not clipboard, windows, snippets or emoji (`standardScope`, `P:719`; `P:722-728`); the app's own command ids only with no text, `P:737-742`, so a typed query still ranks them in the pool); L (typed only: `groups` words and pinned, in that block order (4.1 ties); `add` the typed selection rows, which are `selectionItems` only; `kindOrder`; `rewrite` = `leadWithApp`, skipped on `noMatch`; `hide:["agent:ask"]` when there are selection rows, so core builds `agentAskItem(q)` and bar removes it (4.1 step 3)); R (rest only, as `Placed` groups: pinned, own commands (`!query`, `P:737`), the selection group with its `becomeItems` rows (`sel: query ? [] : selRows`, `P:815`), recent answers 30 (`barAnswers`, `!query`), the one undo 40 and the asked undo 80 (both `!query`)); F (words seed); A (pin and unpin: `{do:"plugin", plugin:"bar", name:"pin"}`; app preview line); H (⌘1-9, undo, pin); Pr (footer verb); K (rows 2, 5-7 of 10.3, each a `KeyClaim` with its `stop`); Nl (`true` outside rest: the digits pick list rows, 9.4; core keeps the digits at rest and for app tiles); Fd (the field label and placeholder while the bar is on, `FieldAttrs`); Bc (`endPanePreview`, `P:424`); Run (`afterOpen` = `onStage`, `:1236`); O (read selection, reload pins, end pane fill and preview, clear `barAnchorPane` on cleanup; the base module's `onPickerClose` clears `barUndoAsk`, 12); Off (`forgetBarUndo`, the `:138-139` effect); V (`effects`: dims, pane fill, pane preview; `scrim`; `head-lead`: anchor chip; `head-start`: seed chip; `row-line` (selected row, asked for every row): appPreview, "Why it's here", usedLine; `form`: wordsSaid, paneFillSaid); S | `:67-69,139,171,267†`; `frame/palette/{bar,barAnswers,barUndo,barWhy,barWords,barPanes,pins,paneFill,panePreview,appPreview,preview}.ts`; `Panes.tsx:101†` (`barAnchorPane`) |
| Bar, no-match web row | lab `bar` | L (`noMatch: true`, `add:[webItem(query)]`, `kindOrder:["agent","web","verb"]`); verdict `:798-807` | `:798-807`; core shows only `Empty` (Ask the agent, Library) when the bar is off (O2) |
| Bar answers and undo | lab `barAnswers` (answers); undo belongs to `bar` | L (`groups` `bar:answers` order 30, `bar:undo` order 40, `pinned` when asked from the toast, undoAsked 80); F (undo confirm seed); A (Copy the answer; Ask again, shown only while the app still lists the action and it is read-only, closing first; Forget, which stays open; Keep what it changed and forget this undo); K (⌘Z); Run (`answer:` copy through `copyAnswer`; `undo:` run through `runUndo`); O (`barUndoAsk` reset); V (`row`: answer lines, undo line) | `:675-679,1196-1236`; `frame/palette/{barAnswers,barUndo}.ts` |
| Recall: layouts, things, clue form, forget, not it | lab `recall` | P (`extra` layouts and things); W (`withScopedRecall`, slot `"end"`; each app's group carries `head: GroupHead {appId, icon, label, count}`); Pl (id `clue`, `closeOnText`, `from`); A (Forget, Not it, Narrow; `:1831-1834`); K (rows 8, 8b, 8c and 9 of 10.3: Shift+Return is `open-here`; Tab steps to the clue with `Place.from` so Esc returns); Run (`owns:["command:recall"]`); O (`refreshRecallForFloating`, `resetRecallNotIt`; clears the clue line; `read` re-samples after `refresh`); V (`body`: the clue form; `head-end`: lines and offers); S (record, hidden-here sets, `now`); Pk (record revision plus mark counts) | `:90-95,381,467-469,543-544,708,778-780,817,1568,1584†`; `recallCommands.ts`, `recallPaletteNotIt.tsx`, `frame/palette/scope.ts` |
| Reel: stops, roll, theme try-on | lab `reel` | P (`replace` stops and themes); Pl (stop ids; `crossKinds`; Themes = `"off"`); K (⌥↑/⌥↓ is row 3 of 10.3: `key` returns a plug-in intent, `act` does the roll and keeps `rollDir` and `skipped` in module state, reset in `open`); Run (`theme:` rows: `keepTheme`, called from `beforeClose` so the tried theme survives a close, `P:1096-1104`); H ("where to look"); V (`head-start`: the word; `head-end`: the pill; `row`: theme cards with `--reel-delay`, digit-free; the slot replaces only the inner content, so role, `aria-*` and handlers stay with the base row, and the owner line comes before the title; `effects`: the 90 ms try-on); S (`userPacks`, `installedPacks`, `themePackPref`); Off (restore the tried theme) | `:45-50,371-379,496,688-691,1063-1112,1550†`; `frame/palette/{reel,reelThemes}.ts`, `reel.css` |
| Kin | lab `kin` | L (`hide` beyond four; `groups` `kin:focus`, slot `after-pinned`, `takes`, `leadsReturn` at rest, which yields to a pinned group; ties go to the lowest `order`, 4); R (the rest row); O (`holdFoundFocus(env.origin)`, `checkKinFileTargets`, `checkKinClosedTargets`; cleanup `releaseFoundFocus`); Run (`afterRun` for the found row's open action, `:859`); S (`kinFocusName`, peers); Pk (sorted kept, there and peer ids) | `:67-69,364-368,664-667,793-795,859-866†`; `frame/roomsCommands.ts` (rows, `labKin` at `:407,451,518`†); `frame/sidebar/kinFocus*` |
| Say it | lab `sayit` | V (`head-end`: the mic button; shown when `!standalone && !locked && voiceAvailable()`); Run (`openSayIt`) | `:26-27,1893-1894†`; `frame/sayItRun.ts:100-101` (writes `paletteSeed`) |
| Intent tiling | lab `intenttile` | P (`extra` = `intentTilePaletteItems(query)`; scope all, not locked, not standalone); `read` gets `query` | `frame/intentTileCommands.ts:21,39`; `:782` |
| Copy call and pasted rows | lab `copycall` | L (`groups` `pasted`, slot `"front"`, order 70); F (values from the line; always confirms); A (Copy as call, Run it from a terminal, "Run it on the button" = `act("perform", PerformArg)`); K (⌥C; the show-calls toggle); Run (`pasted:` rows, `PASTED_MISS_ID`; `afterRun` shows the hand); H (⌥C); V (`form`: pasted note and `controlSentence`; `row`: `PastedHand`); effects (`probeDash`) | `:36-45,545-548,912-917,941-949†,1209-1219`; `frame/palette/{call,callToggle,pasteCall,pastedControl}.ts`, `PastedHand`, `PastedPerform`, `pastedDash`, `callOpen` |
| Cairn | switch, no plug-in | `labCairn.value` read inside `buildItems` through `settingsSectionItems({ cairn })` | `:249†` |
| Link (a Mini link in the field) | core engine module (O4) | `Pools.link`; group `LINK_GROUP_KEY`, at `ORDER.pasted`; Run (`LINK_ROW_ID` with `tooLong`; `LINK_MISS_ID`) | `:557-559†`; `frame/palette/linkRow.ts` |
| Skills | core engine module | `Pools.skills`; group `bar:skills` through `placeSkills`, `ORDER.skills`; Run (`startPaneSkill`); shown with an Agent pane in front, with the bar off too; at rest core adds one group capped at `SKILLS_IDLE_CAP` = 5 (`palette/agentSkills.ts:23,63`), which spec 5.1 does not state (16, item 15) | `:532-541,802-803†`; `frame/palette/agentSkills.ts` |
| Pins | inside `bar` | see Bar | `:568-573†`; `frame/palette/pins.ts` |
| Hyper | none | `labs.hyper` has no reader in the palette | `state/labs.ts:239†` |
| Phone shell | an input | `phoneMode.value` inside `buildItems`; `phoneLeftOut()` feeds a `Note` (`where:"list-end"`); computer-only apps stay in the grid (16, item 9) | `:209-230,658,668†`; `state/phoneShell.ts:75,81` |
| Sums, unit answers | core | `Pools.calc`, `topItems`; kind `calc`: `copyText` | `:144`; `state/calc.ts` |
| Quicklinks | core | `Pools.links`, `topItems`; kind `quicklink` | `:144`; `state/quicklinks.ts` |
| Clipboard history | core | `Pools.clipboard`, `Pools.clipHeld`; place `clipboard`; `Banner clipboard-off`; actions Copy and Clear history | `:406,1678-1689†`; `state/clipKeepStore.ts` |
| Snippets and blanks | core | `Pools.snippets`; place `snippets`; `FormState fill` and `snippets-editor`; `pickSnippet` | `:783-787†`; `frame/palette/SnippetFill.tsx` |
| Emoji and symbols | core | place `emoji`; `symbolItem`; `view` rows with `d.symbol` deliver | `:192`; `frame/palette/symbols.ts` |
| System apps | core | `Pools.sysApps`; kind `sysapp` | `:409†`; `launchSystemApp` |
| Tiling, system commands | core | `Pools.tiling`, `Pools.system`; kinds `tiling`, `system` | `:669-670†`; `frame/palette/system.ts` |
| Windows | core | place `windows`; its rows are kind `tiling` only (`tileActiveWindow(op)`, `:1390-1395`) | `:1390-1395` |
| Settings sections | core | `settingsSectionItems`; place `settings`; kind `setting` | `:128` |
| Verbs, "Ask the agent" | core | `verbItems`; `agent:ask` last row; `askAgent`; kind `verb`, `agent` | `:159,256` |
| Nothing matches | core (O2) | `Empty` from `emptyOf` (Ask the agent, Library); the web row is the bar's | 4.1 |
| Results from other apps | core | `CrossSearch`, `crossItems` | `:503-518`; `state/crossSearch.ts` |

---

## 15. Every "cannot express" item and where it lands

| Item | Lands in |
|---|---|
| Module-level effect at `P:138-139` | `PickerPlugin.off`, fired by `prefetchPlugins`' subscription to every `on` signal (11); bar's `off` calls `forgetBarUndo` |
| Kin capture at open, `focusOrigin()` timing | `OpenEnv.origin`, captured by `useEngine` in its first render (13) |
| Kin deps in the `all` memo (`:661-667`) | `PickerPlugin.poolKey`, folded into the memo key of `all` (13) |
| Per-row markup: digit chip, theme cards | the chip is `Hint`/`rowKeyHint` data from bar, drawn by the base row; theme cards are View slot `"row"` for rows whose id starts with `theme:`; `rowDecor` and slots `row-mark`, `row-line` |
| Plug-in markup slots (pill, head lines, clue form, detail buttons) | View slots `head-lead`, `head-start`, `head-end`, `band`, `body`, `row`, `row-mark`, `row-line`, `effects`, `scrim`, `form`; detail buttons are `actions` |
| Footer: several keyed hints, Tab swap, Esc label | `Hint {id, replaces}`; `Footer.esc` from `escLabel` (7) |
| Replace a core footer hint | `Hint.replaces` |
| Selection- and form-driven effects (pane fill, pane preview, 90 ms try-on) | View slot `"effects"` (10.2) |
| Weak-skill group before keyless groups | `Slot {before}` |
| Sheet placement and Tab to another pane | `SheetPlacement`, `Intent "placement"`, `EngineView.placement`; Tab is bar's `key` returning a `KeyClaim` whose intent is `{ type: "plugin", plugin: "bar", name: "tab", arg }`, with `act` moving the focus (10.3 row 7); `SheetPlacement` is `{paneId, anchor, at: BarPlacement|null}` (2.7) |
| Recall "Not it": caret test; `cur`, `flat` for Shift+Delete | `KeyData.field`, `KeyCtx.cur`, `KeyCtx.flat` |
| Clue form replaces the list body | `Place {kind:"plugin", plugin:"recall", id:"clue"}` plus slot `body` |
| Workspace-scoped recall shape (`:817`) | place `workspace`, grouped by app; recall's `workspace()` |
| `snap: unknown` | `PickerPlugin<S>`; `definePlugin` is the one erasing cast |
| Two plug-ins that both place groups | `ORDER` numbers, then registry order (4.1), tested by the recording |
| Row ids a plug-in owns | `owns` prefixes plus `ownerOf`; each plug-in exports its prefix as a constant next to its row builder |
| Two plug-ins claiming a key | first non-null in `ENTRIES` order (10.3) |
| Re-run after an ask | `RunAgain` is data: `{op:"row"}`, `{op:"action"}`, `{op:"plugin"}`; the second press is `Effect {do:"again"}` |
| Kin's cap | `ListEdit.hide`, applied after ranking |
| Hyper, phone shell as plug-ins | dropped (10.1) |
| The sheet recomputes per render (`Launcher.tsx:113`) | the typed list and `EngineView.apps` are `useEngine` memos (13) |
| Pasted confirm extras (`pastedWhere`, hand, `probeDash`) | copycall `form` slot, `afterRun`, `act("perform")` (8) |
| Standalone payloads | `Effect {do:"standalone"}` carrying the `dispatchPalettePayload` record (`state/desktopBridge.ts:274`) |
| Seed written while closed | `clearOpenRequest` on close and on unmount (12) |
| Digits at rest, while typing, and the app tiles | core owns the keys; `PickerPlugin.numbersList` switches typed rows to list numbering; `digitOf`, `runNumbered` (9.4) |
| A plug-in must undo something when the sheet closes | `PickerPlugin.beforeClose` (bar: `endPanePreview`; reel: `keepTheme`); module state in the base file clears through `onPickerClose` (12) |
| Whether a handled key stops propagating | `KeyClaim {intent, stop}` (2.10) |
| Field label and placeholder differ per mode | `EngineView.field: FieldAttrs`; `PickerPlugin.field` |
| A group that heads with an app (workspace recall) | `PaletteGroup.head: GroupHead` (2.2) |
| The agent row hidden when the bar has a selection | `agentAskItem(q)` in core (3); bar's `list()` returns `hide:["agent:ask"]` |
| Esc from a place back to where it came from | `Place.from`, read by `parentOf` (7) |

---

## 16. Open problems (what I could not settle, and what I would do)

1. **Group order is judged only by the recording.** `Slot`, `order`, `pinned`, `takes`, `leadsReturn` reproduce `P:818-867` as read; not proved for every combination (asked undo with kin, pasted, answers, no own group, a pinned group against `leadsReturn`). *Do:* record first (phase 3), one case per combination; a difference decides the slot.
2. **Late-loaded kin and the origin.** `OpenEnv.origin` is captured in the first render; if the sidebar's focus moves before kin lands, kin reads the older origin. *Do:* accept it (it is where the person was when they pressed the key) and test it.
3. **Detail-pane content.** `P:1617-1760` was read line by line for this version and the buttons at `P:1768-1834` were checked by search; `RowInfo` and the table in 8 carry what they show. Settled (O7): the sheet has no always-visible detail pane. What it showed is `RowInfo` in the Actions menu and the selected row's second line, each of its extra buttons is an entry in Actions (8), and the old palette keeps its pane until the cut-over. "Why it's here" and the preview line show in the bar's `row-line` slot for the selected row, and the pasted note shows in `copycall`'s `form` View slot, with its actions (table in 8). Where the sheet's markup cannot hold something the view may be edited (12.3).
4. **Kin's command rows stay in `frame/roomsCommands.ts`** (the commands chunk). The plug-in owns the cap, the focus group, `open` and the open action. Moving the rows is more than the design asks.
5. **Esc.** Decided by the owner (O8): step back out of a place, then clear the typed text, then close, for everyone. Today only the bar clears and there is no place rung (`P:1014-1022`); both rungs start at the cut-over and the old palette keeps today's Esc until then. *Do:* nothing at the cut-over; the temporary `legacyEscClearsText` and `legacyClose` are deleted in phase 99b (the temporary-names table).
6. **Hint count.** Settled (O9): the sheet shows at most six hints, by `Hint.priority` (2.8); the old palette shows up to 10 until the cut-over.
7. **Sheet placement css.** The shape `{paneId, anchor, at: BarPlacement|null}` is read from `Palette.tsx:1876-1879` (class `anchored`, inline `left`, `width`, `--pal-top`, `.pal-bar-tail` at `left: tail`). Not read: the `.anchored` and `.pal-bar-tail` rules in `palette.css`, and whether `.lc-panel` (`position: fixed; left: 50%; top: var(--lc-top)`, `launcher.css:4`) takes the same inline values, since the sheet uses `--lc-top` and the palette `--pal-top`. *Do:* read both files in phase 7 before flipping; the view applies placement only when `typedMode` is on.
8. **Floating picker size.** `paletteFit.ts` is the start; the sheet's width in a native window is unchecked.
9. **Phone width.** Computer-only apps show in the resting grid today; the design has them hidden there. v2 keeps today's. `launcher.css:100` has a 720px media rule, not traced.
10. **Digits for non-app rows while typing.** Without bar, typed app rows are numbered and other rows get no digit; with bar (`numbersList`) list rows are numbered (9.4). Decide whether other rows should be numbered without bar.
11. **Behaviour changes at the cut-over:** `Mod+Shift+A` with the palette open; `closePaletteOnPopup` closing the sheet at rest; `navigationKey` loses the launcher token; the sheet keeps `useOverlayHold("launcher")` (12.2). Not all traced.
12. **Frecency.** `usage` is an input; where `run.ts` records use is unverified.
13. **Stale-seed gap.** Fixed by `clearOpenRequest` on close and on unmount; the writers listed in 12.2 are only the ones found by search.
14. **Unchecked areas.** The older notes (`palette-*.md`, `launcher.md`, `labs-*.md`, `openers.md`, `tests-rules.md`); the design body beyond a skim; `Sidebar.tsx:495,532`; `store.ts:158,159,175`; `reel.ts`/`reelThemes.ts` in full; recall and kin test bodies; `run-switch.md` after line 270; the `SymbolEntry` path; where `closeFloatingPalette` and `paletteFits` live; the floating-palette host and `layoutRecallStore`; the definition of `modPressed`.
15. **Core skills group at rest.** Core adds one skills group at rest, capped at `SKILLS_IDLE_CAP` = 5 (`palette/agentSkills.ts:23,63`). Spec 5.1 says every lab off gives today's sheet, and the spec gives one group per lab; a core group at rest fits neither. *Do:* ask the owner; if no, move the rest group into bar and drop it from core `restGroups`.
16. **Markup the digit test needs.** The list of what `frame/launcherNumbers.ui.test.ts` asserts is in 12.3 (read from the file). Not verified that the result rows can keep this markup for apps next to other kinds. *Options:* (a) the app group reuses the sheet's tile component and the other kinds draw beside it; (b) that test stays bound to the `Launcher` facade, which renders the same `Picker`. Without a decision O1's "no edits" cannot be promised.
17. **Occlusion and the phone shell.** `.lc-panel` and `.lc-scrim` are added to the occlusion selectors (12.2) but `state/occlusion.ts:46,246,248` was read, not tested with the sheet's markup; the phone shell's needs (`PhoneShell.tsx`) are not checked.
18. **Guards from the first contract.** Restored as checklist items in 1.4 (freeze rule, no-lab-code guard and its allow-list, the `.palette` selector list, `pal-seed`); the selector list was found by search and is not traced one by one. Not checked: `RecallNarrowHint`; the `intentTileCommands` import into `commands.ts`; `barPanes.ts` importing `./bar`; (the reel `replace` question is settled in 4.1 step 2: link and pasted rows stay, as today).
19. **No lab-specific member in the engine or the view.** The reel, recall and kin pitfalls were checked against `Palette.tsx` for this version where 10.2 and 10.3 say so, and not elsewhere. If a check shows one that only a lab-specific engine member can fix, it goes here with options instead of into the engine; 21 to 23 are such cases.
20. **Tab at rest with the bar on.** Today the palette's bar claims Tab at empty text to move to the next pane (`P:1593`, `tabTo` `P:876-925`), and the sheet leaves Tab native, so Tab goes from the field into the tiles. One field cannot do both. 10.3 row 7 keeps the bar's claim (it applies only when the bar is on, the text is empty and a next pane exists). ArrowDown from the field still reaches the tiles (`Launcher.tsx:240-243`), so the tiles stay reachable, but a keyboard user with the bar on loses Tab into the tiles. *Options:* (a) keep row 7 as written; (b) the bar's pane switch moves to ⌥Tab at rest and Tab stays native; (c) the bar claims Tab only while no tile is reachable (no resting rows). Not decided by the owner; (a) is in the text as the default and is also in 12.2.
21. **A reel stop is forgotten when a scope is picked.** Today `reel` and `scope` are separate state (`P:372`, `P:1901`), so picking a scope chip and then "All" returns to the same stop. `Place` has one value, so a scope replaces the stop and "All" is the top place. Keeping the stop needs a reel-only member in the engine (a "return to the place before" memory). *Options:* (a) accept and record it as a change (12.2, the default in the text); (b) reel keeps `lastStop` in its module state and offers it from its `place()` hook only when the engine asks for the top place again, which needs an engine hook that only reel would use, so it is refused here unless the owner wants it.
22. **Typed digits with the bar on.** O1 says the first nine results while typing, as the sheet does today (app rows). With the bar on, today's palette numbers the first nine rows of any kind (`barRows.ts:195-215`), and `numbersList` keeps that. The two are the same when the results are all apps and differ otherwise. Decide whether the bar's numbering stands or O1 is applied to the bar too (then `numbersList` is deleted).
23. **No phase deletes the cut-over leftovers in `types.ts`.** `EngineProps.host`, `KeyRows` (the `rows` argument of `Engine.key`), and the type `EngineHost` are temporary (2.9), but no roadmap phase removes them; phases 99b and 105a delete other fields of the same file. `KeyOutcome` is listed with them in 9.5, but 2.9 marks it permanent because `key` returns it. Decide which phase deletes `host`, `KeyRows` and `EngineHost`, and whether `KeyOutcome` stays.

---

## 17. Decisions made that the design does not state

| # | Decision | Code that justifies it |
|---|---|---|
| D1 | One `types.ts` holds every shared type; function files hold only functions and constants. | `importOrder.ui.test.ts` forbids cycles. |
| D2 | Eight plug-ins. | the eight switches in 10.1. |
| D3 | Cairn is a flag, not a plug-in. | one boolean read in `buildItems`. |
| D4 | Link and skills are core; pins belong to bar, pasted rows to copycall; link is not lab-gated (O4). | `frame/palette/linkRow.ts`; `agentSkills.ts`. |
| D5 | A form or confirm is a `FormState` with a chip title, not a `Place`. | `P:954-1000`. |
| D6 | `formMode: "pane"|"step"` and `typedMode` exist only until phase 105a deletes them; their readers go in phases 102 to 105. | the old palette never runs on the engine: it keeps its own code to the cut-over (O5). `run.ts` is held to today's run switch by the recording `__golden__/run.json` made in phase 11 (1.2, 1.3) and replayed in phases 14 and 15. |
| D7 | `off()` plus a registry subscription replace the module-level effect. | `P:138-139`. |
| D8 | Plug-in order is `ENTRIES` order; it breaks key and `rewrite` ties. | 10.3 claims are disjoint today. |
| D9 | `origin` is captured by the engine; `poolKey` extends the memo key; `touch()` recomputes after plug-in state changes. | `:661-667`, `focusOrigin()`. |
| D10 | `windowBarKey` keeps closing; only `togglePalette` and the Cmd+K path call `pressOpenKey`. | `barPanes.ts:65-68`. |
| D11 | `openPicker({text, place})` and `pickerPlace` are the only way to open inside a place. | `openWorkspaceSearch`, `store.ts:165-169`. |
| D12 | Chip wording is today's `SCOPES` labels, plus "Clipboard history" and "This workspace". | `PLACE_LABELS` (7). |
| D13 | `PaletteGroup` moves from `frame/palette/bar.ts:63` to `types.ts`. | it is a picker type. |
| D14 | `run.ts` does not import `../commands` statically. | `commandsLoader.ts`, `runCommandSoon`. |
| D15 | `Slot` has `"after-pinned"` and `"end"`; `Placed` has `pinned`, `takes`, `leadsReturn`; `ListEdit` has `rewrite` and `noMatch`. | `P:818-867`, `:820`, `:798-807`. |
| D16 | Sheet placement is data set by `Intent "placement"` from a plug-in's `effects`. | bar's `barAnchorPane`. |
| D17 | `main.tsx` prefetches `./frame/Launcher` and the registry, not `./frame/Palette`. | `main.tsx:164-168`. |
| D18 | The recording is made from `legacyBuildList` before phase 3; it is deleted at the cut-over. | 1.3. |
| D19 | The no-match verdict is the bar's; core `Empty` offers Ask the agent and the Library (O2). | `P:798-807`. |
| D20 | Re-run after an ask is `RunAgain` data; the second press is `Effect again`; there is no "hit" variant. | `P:1146` closure. |
| D21 | `askAgent` and `readBarSelection` are exported today; the note said they were not. Phase 1 un-exports both, because only `Palette.tsx` uses them. | `P:256`, `P:270`. |
| D22 | `FormValues` is imported from `state/schema.ts:19` (`Record<string,string|boolean>`). | `schema.ts:19`. |
| D23 | `runRow` derives an action row's fields from the item, never from `cur`. | click path `P:1987`. |
| D24 | Core owns the digit keys: app tiles through `numberedTiles` over `EngineView.apps`, or list rows when a plug-in sets `numbersList` (bar) outside rest. The tile numbering keeps the sheet's rule (`tileDigit`: Digit and Numpad on `code`, no `key` fallback, composing and repeat guards); the list numbering keeps the bar's `digitPick` rule as today. | `Launcher.tsx:93,200-232`, `launcherModel.ts` (`tileDigit`, `numberedTiles`), `barRows.ts:195-215`. |
| D25 | Esc steps back out of a place, then clears the typed text, then closes, for every view (owner, O8). The old palette keeps today's Esc until the cut-over through `legacyEscClearsText` and place TOP. | `P:1014-1022`. |
| D26 | No `cross-failed` banner: a failed search is the muted `cross.notice` line. | `P:2011`. |
| D27 | The left-out line is a `Note`, outside the footer. | `phoneLeftOut`, `P:210`. |
| D28 | `searchSaid` moves to `items.ts`. | `Launcher.tsx:40-46`, used at `:290`. |
| D29 | `PlugCtx.recent` exists. | `ownCommands` uses `[...recent, ...rest]`. |
| D30 | `runNumbered` is the one entry for picking by number; `digitOf(ev, numbering)` reads the key under the rule of the winning numbering. | 9.4. |
| D31 | `PickerPlugin.key` returns `KeyClaim {intent, stop}`; the view stops propagation only when `stop` is set. | `P:1550-1596`. |
| D32 | One `RunResult` (`{closed:true}` or `{stay: Intent[]}`); there is no `RunOutcome`. | `P:1127-1140`, `:1238-1255`. |
| D33 | `Place.from` records where a place was entered, and `parentOf` honours it. | `P:886-895` (`tabTo`). |
| D34 | `PaletteGroup.head: GroupHead`; `ScopeGroup extends PaletteGroup`, so no union. | `palette/scope.ts:15`, `P:1963-1967`. |
| D35 | Hooks `numbersList`, `field`, `beforeClose`; module state in a base file clears through `onPickerClose`. | `P:420-444,1096-1104`, `:1891`. |
| D36 | `Launcher.tsx` stays as a facade (`export { Picker as Launcher }` and `launcherOptionId`). | five tests import it; `FrameOverlays.tsx:51-52`, `App.tsx:21-34`, `main.tsx:160-170`. |
| D37 | `clearOpenRequest` runs on close and on unmount, not on apply. | `P:420-444`. |
| D38 | Core adds the skills group at rest, capped at `SKILLS_IDLE_CAP`; flagged in 16, item 15. | `palette/agentSkills.ts:23,63`. |
| D39 | `agentAskItem(q)` is core; bar hides it when it has selection rows. | `P:700,800`. |
| D40 | `Empty.kind` has five kinds: `no-match`, `no-apps`, `searching`, `scoped-empty`, `nothing-yet`; `library` can be null. | `P:1935-1975`. |

---

## Closing lists

### (a) Decisions the design does not state (one line each, with the code that justifies it)

1. For the old palette, today's Esc stays until the cut-over: its text rung is the bar's own (`legacyEscClearsText`) and the `place` rung is off (place TOP). Every other view gets the O8 ladder from the engine. `Palette.tsx:1014-1022`.
2. Core owns ⌘/Ctrl+1-9: app tiles through `numberedTiles` over `EngineView.apps` under the sheet's rule (Digit or Numpad on `code`, composing and repeat guards, no `key` fallback), or list rows under the bar's `digitPick` rule when a plug-in sets `numbersList` (bar) outside rest. The key is swallowed even with no target and ignores Alt and Shift (O1). `Launcher.tsx:93,200-232`, `launcherModel.ts`, `barRows.ts:195-215`.
3. No-match: core `Empty` offers Ask the agent and the Library; the web row stays in bar through `ListEdit.noMatch` (O2). `Palette.tsx:798-807`.
4. The resting sheet keeps today's placeholder, `aria-label`, `.lc-count`, `searchSaid`, no-apps state, Library buttons and its single live region (O3); with bar on, the field reads "Search, open or ask" (`FieldAttrs`). `Launcher.tsx:40-46,290`, `Palette.tsx:1891`.
5. Link is core, skills are core, cairn is a flag; pins live in bar and pasted rows in copycall (O4). `frame/palette/linkRow.ts`, `agentSkills.ts`, `buildItems`.
6. `buildList` is pure; every hidden read (`now`, `standalone`, reel, recall, kin, calc) enters as input or snapshot; `buildItems` stays the one impure function. `Palette.tsx:216,782,810`.
7. `RunAgain` is data (`row` carrying the item and its opts, `action`, `plugin`); the second press is `Effect again`; no "hit" variant (a cross hit's own button is `Effect hit-run`, 8). `Palette.tsx:1146`, `:1127-1148`.
8. `runRow` takes an action row's fields from the item, never from `cur`, because a click otherwise runs with the previous row's fields. `Palette.tsx:1987`, `:1237-1255`.
9. `commandQuestion` and `commandAsks` run before any plug-in `run`. `Palette.tsx:1283,1289`.
10. `afterOpen` (bar's `onStage`) is a hook called after `openView`. `Palette.tsx:1236`.
11. `useEngine` carries the `mounted` guard, `fullList` and `refusedLong`. `Palette.tsx:638,637,589`.
12. `FormValues` is imported from `schema.ts:19`; `askAgent` and `readBarSelection` are exported today (`Palette.tsx:256,270`) and phase 1 un-exports both (nothing outside `Palette.tsx` uses them), so the notes' "un-exported" holds from phase 1 on.
13. The sheet's footer shows at most six hints (O9; the old palette shows up to 10 until the cut-over); the left-out line is a `Note`, not a footer item. `Palette.tsx:2045-2052`, `phoneLeftOut` `:210`.
14. A failed cross search is a muted `cross.notice` line, not a banner. `Palette.tsx:2011`.
15. `clearOpenRequest` runs on close and on unmount, not on apply, so a seed written while closed cannot open the next sheet. `Palette.tsx:420-444`; writers in 12.2.
16. Computer-only apps stay in the resting grid at phone width. `PhoneShell.tsx:158`, `launcher.css:100`.
17. The workspace branch calls only `workspace()` hooks, so intent tiling and copy call add nothing to a cross-app search. `Palette.tsx:483,706-711,819`.
18. Old palette tests keep running on the old palette until the cut-over and are ported at most fifteen files at a time (O5, O11).
19. `PickerPlugin.key` returns `KeyClaim {intent, stop}`; a claim stops propagation only when `stop` is set. `Palette.tsx:1550-1596`.
20. One `RunResult`; `RunOutcome` is removed. `Palette.tsx:1127-1140,1238-1255`.
21. `Place.from` lets Esc and Back return to where a place was entered. `Palette.tsx:886-895`.
22. `PaletteGroup.head` carries an app head for workspace recall; `ScopeGroup extends PaletteGroup`. `palette/scope.ts:15`, `Palette.tsx:1963-1967`.
23. Hooks `numbersList`, `field` and `beforeClose`, and `onPickerClose` for base module state (bar's undo ask), carry what bar and reel do on close today. `Palette.tsx:420-444,1096-1104`.
24. `Launcher.tsx` stays as a facade because five tests import it; `navigationKey` drops the launcher token; the sheet keeps `useOverlayHold("launcher")` and takes no `occlude("palette")` (design section 7), unless a test shows it is needed (open decision). `FrameOverlays.tsx:51-52,68,74`, `App.tsx:21-34`, `main.tsx:160-170`, `state/menus.ts:20-47`, `popups.audit.test.ts:33`.
25. Core adds a skills group at rest, capped at `SKILLS_IDLE_CAP` = 5, and builds `agentAskItem(q)`; bar hides the ask row when it has selection rows. `palette/agentSkills.ts:23,63`, `Palette.tsx:700,800`.
26. Rest rows are focusable, selection resets with the text, and a late-loading plug-in lands without moving the person's selection index; the selection follows a row by id only on a pin flip and on a cross arrival with `sel > 0` (13). `Palette.tsx:609, 898, 512-513, 1008-1013`.
27. The typed field keeps today's three-string placeholder fit (`FieldAttrs.fit`, the view fits it); the anchored string is bar's; the old design decision 20.5 is dropped. `Palette.tsx:113, 397, 1890-1891`.
28. Groups of one plug-in with the same `order` and `slot` insert as one block in array order; `Slot.after` takes the first listed key that is present; groups left empty after `takes`/`hide` are dropped before placement. `Palette.tsx:845-866`.
29. `list().hide` applies by id to the whole assembled list, ranked or not; answers, undo, asked undo and kin focus are rest-only groups from `rest()`; the empty-text standard rows (up to 6 per kind) and extra rows (up to 3 per kind) are dropped (4.3). `Palette.tsx:795-815, 861`.
30. With the bar on, Return at empty text still runs the first bar row (bar's `rest()` sets `leadsReturn`); `Tab` to a form field and Tab-narrow are core row 10b and recall row 8c. `Palette.tsx:1592-1594, 897`.
31. A reel or pasted/link row is not dropped by a plug-in `replace`: link and pasted rows still lead in a reel stop; Themes gets no ask row. `Palette.tsx:686-701, 848-854`.
32. `barPanes.ts` stays in the base chunk; the action safety signals (pill, app name, runs-as line, risk sentence) are kept; `risk.ts` and `digits.ts` are split out of `barRows.ts`. `barPanes.ts:56-68`, `Palette.tsx:188-189, 1631, 1661`, `barRows.ts:177-209`.
33. `PluginViewProps.slot` gains `band` (full-width lines and offers between head and body); Esc in the recall clue has one owner, the engine; `paletteScoped` is derived from the place; reel's roll resets the selection through a `moveTo`/`form back` stay list. `Palette.tsx:1060, 1901, 1937-1998`, `RecallClue.tsx:208-219`.
34. The floating picker is remounted per show; `hideCalls()` stays in the floating host; recall's `refresh` runs once in the registry's first load chain, and re-running it on each standalone mount is built with the sheet as the floating window (Plan 2). `Palette.tsx:420, 455-471, 466`.
35. `Intent move` is split into `moveTo {to}` and `moveId {id}`, and `RunResult` closed carries `then` (`command`, `standalone`, `deliver`, `plugin` effects) that run after the engine has closed, so recall's Shift+Return and the Ask again button need no lab code in the engine. `Palette.tsx:1584-1590, 1768-1778`.
36. `RowInfo` (from `rowInfo`) and `rowLine` carry what the detail pane shows in text; a cross hit's Run recipe or Run now is `Effect hit-run`; "Clear history" is a core row action that does not close. `Palette.tsx:1617-1760, 1127-1148, 1672`.
37. `copyAnswer` is private to `plugins/barAnswers.ts` so `run.ts` imports no lab file; `rankScopeOf(place)` is the one place that turns a place into the scope `rankItems` takes. `Palette.tsx:172-173`.
38. An outside `paletteOpen = false` skips `beforeClose`, so the `open` cleanups end the pane preview and fill and reel puts the theme back; the base module's `onPickerClose` clears `barUndoAsk`. `Palette.tsx:975, 1006, 1054, 1086-1090`.
39. The engine, not a plug-in, skips a composing key, so a Return that confirms an IME candidate no longer runs a row (the palette has no such check today). `Launcher.tsx:214`.
40. `PluginViewProps.slot` has `head-lead` (the anchor chip) before `head-start` (reel's word, then the seed chip). `Palette.tsx:1874-1900`.
41. The guards of the first contract are checklist items of phases 6 and 7d (1.4); the names that leave `Palette.tsx` are in 1.5.
42. A second `Mod+K` with the sheet open opens Actions for the highlighted row (owner decision O6). `pressOpenKey` raises `actionsRequest` on a second press only when `SECOND_PRESS_OPENS_ACTIONS` (`open.ts`) is true; it is false until the cut-over (roadmap phase 84), so the old palette still closes on a second press (`Frame.tsx:139`, `commands.ts:142`). Actions is reachable without that key: the core `actions` hint carries `intent: { type: "menu", open: true }`.
43. Every writer of `paletteOpen` is classified in the ledger. Writers that carry text, a scope or a place go through `openPicker`; plain open or toggle writers stay; `PhoneShell.tsx:176` becomes `openPicker()` and `Frame.tsx:139` becomes `pressOpenKey()` (12.2). `Sidebar.tsx:509` calls `openLauncher`.
44. `Picker` takes one prop, `standalone?: boolean`, and passes it to `useEngine({ standalone, formMode })`. Standalone is the floating window (`App.tsx:108`, `main.tsx:72-73,116-117`): no `useOverlayHold`, input locked while `session.locked`, row effects `do: "standalone"` dispatched as payloads, size from `paletteFit.ts`. `Palette.tsx` has 60 `standalone` uses; `Launcher.tsx` and `paletteFit.ts` have none today.
45. A view owns the stylesheet of every class it draws. Any `pal-*` class used outside `Palette.tsx` (`SayItBar.tsx`, `TeamFramePreview.tsx`, `SnippetFill.tsx`, `recallPaletteForget.tsx`, `recallPaletteNotIt.tsx`, `state/occlusion.ts`, `state/packStyle.ts:22`) has a rule outside `palette.css` and `styles.css` before the cut-over; `picker/stylesOwned.test.ts` holds this.
46. Banners ("Mini is locked" with Unlock Mini, "Clipboard history is off" with Turn on), notes and the clipboard and snippet controls (`Palette.tsx:1909-1925`) are drawn by the sheet from `EngineView.banners`, `notes` and the `clear-clipboard` row action; the "New snippet" toggle is the `snippets-editor` form (6).
47. Shortcut ids (`togglePalette`, `openLauncher`), their titles ("Open the bar", "All apps", `shortcutsModel.ts:428-429`) and the "Palette" group name (`Overlays.tsx:302-313`) stay. No Actions row is added to the shortcuts sheet.
48. Three views join the seam table (1.1): `PluginSlots.tsx` (draws plug-in views in their slots), `Banners.tsx` and `PlaceChip.tsx`. Test support gains `rest.fixtures.ts`, `__golden__/rest.json` and `stylesOwned.test.ts`. Four stylesheets (`snippetFill.css`, `recallPalette.css`, `sayItBar.css`, `teamFramePreview.css`) are new because a view owns the sheet of the classes it draws (45). None adds an exported name to section 2.

### (b) Problems, each with what I would do (items marked settled are decided by the owner)

1. Group order is proved only by the recording: record one case per combination first (including a pinned group against `leadsReturn`); a difference decides the slot (16.1).
2. Esc: settled (owner decision O8, 7.1).
3. Hint count: settled (O9). The sheet shows at most six hints by `Hint.priority`; the old palette keeps its 10 until the cut-over.
4. Sheet placement css: read `palette.css` (`.anchored`, `.pal-bar-tail`) and `launcher.css:4` (`--lc-top` against `--pal-top`) in phase 7; the view applies placement only when `typedMode` is on.
5. The always-visible detail pane (16.3): `P:1617-1760` was read and the buttons at `P:1768-1834` were checked by search, so the table in 8 is based on code. Settled (O7): the sheet has no such pane; what it showed is in Actions and the selected row's second line, and each extra button has an Actions entry. The old palette keeps its pane until the cut-over.
6. Late-loaded kin reads the older origin: accept and test.
7. Kin's rows stay in `roomsCommands.ts`: leave; the plug-in owns cap, group, `open` and the open action.
8. Computer-only apps at phone width, floating-picker width, digits for non-app rows without bar: ask the owner; defaults kept.
9. The palette's empty-text standard rows (up to 6 per kind) and extra rows (up to 3 per kind) (4.3) have no place in the resting sheet: settled (O10). At empty text the old palette keeps them until the cut-over (phase 84); after that the sheet shows its rest list and they are gone.
10. Two ways to open an app: a sheet tile calls `openApp(app)` (`state/launcher.ts:48-55`: `openOnStage`, the Pair lab's `tapPair`, the enabled check, focus the existing view), and the palette's typed `app` row calls `openView({ appId })`, then the bar's `onStage()`, then `focusFrontView()` (`Palette.tsx:1348-1353`). The owner has not decided, so today stands: tiles keep `openApp`, typed rows keep the old path (`afterOpen` for the stage). Ask whether typed results should call `openApp` too, which would apply the Pair lab and the enabled check to them and make stage attach independent of the bar.
11. Tab at rest with the bar on (16.20): the bar's pane switch and the sheet's native Tab cannot both own the key. Not decided by the owner; row 7 of 10.3 is the default. Options: (a) keep row 7; (b) the pane switch moves to ⌥Tab at rest; (c) the bar claims Tab only while no resting rows exist.
12. A reel stop is forgotten when a scope is picked (16.21): `Place` has one value. Not decided by the owner; (a) accept and record the change (default); (b) a reel-only engine member, refused here unless the owner asks for it.
13. Typed digits with the bar on (16.22): O1 against `numbersList` (`barRows.ts:195-215`). Ask whether the bar's numbering of any row kind stands or O1 applies to the bar too (then delete `numbersList`).
14. Cut-over behaviour changes (`Mod+Shift+A`, `closePaletteOnPopup`, `navigationKey`, the occlusion selectors) are not all traced: trace them in phase 7 before flipping, and edit `menusCore.test.ts:113-116`.
15. Frecency recording and `requestPaletteReady` in the floating window are unverified: read them in phase 4.
16. Unchecked areas (16.14): read them in the phase that touches each, and edit this document when a fact differs.
17. Core skills group at rest against spec 5.1 and "one group per lab" (16.15): ask the owner; if no, move it into bar.
18. Markup for apps next to other kinds in the digit test (16.16): the full list of what `launcherNumbers.ui.test.ts` asserts is now in 12.3, read from the file. What remains is the choice: the app group reuses the sheet's tile component, or the test stays bound to the facade. Decide before phase 5.
19. `.lc-panel` in the occlusion selectors and the phone shell's needs (16.17): read `state/occlusion.ts` against the sheet's markup and `PhoneShell.tsx` in phase 7.
20. The guards from the first contract are restored in 1.4. Still unread: `RecallNarrowHint`, `intentTileCommands` and the `barPanes.ts` import; read them in phase 2 and edit 1.4 and 10 where a fact differs.
21. If a reel, recall or kin check shows a need that only a lab-specific engine member can meet (16.19): list it here with options; do not add it to the engine or the view. Item 12 is the one found so far.

---

## Identifier check

The picker's `OpenRequest`, `Place` and `Phase` (2.2, 2.9) share their names with `state/store.ts:829` (the `openView` request), `state/places.ts:52` (a sidebar entry) and `state/layoutEdit.ts:27` (the layout-edit phase). This is on purpose and is not a compile clash: `picker/types.ts` is its own module, and a file that needs both imports the other under an alias (for example `import type { OpenRequest as ViewRequest } from "../../state/store"`). Renaming was rejected because the names appear in many places in this document.

Every name used in a signature above is either declared once in this document (section given) or imported from the named existing file. A script over the TypeScript blocks found no name declared twice and no capitalised name used but undeclared, except three that are not defects: `KinSnap` (the shape-only example in 10, an illustration), `S` (the generic parameter of `PickerPlugin<S>` and `definePlugin<S>`), and `Exclude` (a TypeScript built-in). `View` is a member name, not a type. `PaletteItem`, `PaletteKind` and `UsageCounts` are `state/rank.ts` types that `types.ts` re-exports (2.1); `RunPlan` is `paneRun.ts:56`, re-exported. `LauncherApp`, `LauncherGroups` and `NumberedTile` are imported from `state/launcherModel.ts`; all three are exported there (`launcherModel.ts:93,110,152`). `CROSS_MIN_CHARS` and `SEARCH_SOURCE_TIMEOUT_MS` are re-exported from `state/crossSearch.ts` (5), not declared here. `ScopeGroup` (`palette/scope.ts:15`) appears only in a comment. This pass changed the list: `RunOutcome` is gone, and `GroupHead`, `FieldAttrs`, `KeyClaim`, `agentAskItem`, `digitOf`, `onPickerClose` and the `BarPlacement` import are added. The review pass added `RowInfo` (2.6), `rowInfo` (8), `rowLine` (3) and `rankScopeOf` (4), the `Scope` import (4), the `Intent` members `moveTo` and `moveId` (they replace `move`), the `Effect` members `hit-run` and `command`, the `PluginViewProps.slot` value `head-lead`, and the members `EngineView.target`, `.draft` and `.info`, `ActionsCtx.hasAction` and `.sourceOf`, `ReadEnv.agent`, `RunResult.then` and `FormState` idle `suggest`; they are members, so they are not separate names in the lists below. `copyAnswer` is no longer declared in `run.ts` (it is private to `plugins/barAnswers.ts`, 9), and `run.ts` no longer imports `BarAnswer`. A script over the TypeScript blocks (`chk2.py`, in the plan folder) found no name declared twice, no listed name that is not declared, none declared and not listed, and the declaring section of every listed name matches; the one capitalised name it cannot place is `View` (a member name).

### Declared in this document (name: section)

- **1.1**: `isRisky`, `riskSentence`, `commandAsks`, `commandAskSentence`, `digitPick`
- **2.1**: `Plat`
- **2.2**: `CorePlace`, `GroupHead`, `OpenRequest`, `PaletteGroup`, `PaletteScope`, `PaneRef`, `Place`, `PluginId`
- **2.3**: `CrossRequest`, `CrossView`
- **2.4**: `BuildListInput`, `BuiltList`, `Pools`, `RestList`
- **2.5**: `FocusTarget`, `FormEvent`, `FormSeed`, `FormState`, `FormStep`, `RunAgain`, `RunOpts`
- **2.6**: `ActionsCtx`, `ActionsMenu`, `CoreAct`, `Effect`, `RowAction`, `RowInfo`
- **2.7**: `Intent`, `KeyData`, `Phase`, `SheetPlacement`
- **2.8**: `Banner`, `Empty`, `Footer`, `Hint`, `Note`
- **2.9**: `Engine`, `EngineHost` (temporary), `EngineProps`, `EngineView`, `FieldAttrs`, `KeyOutcome`, `KeyRows` (temporary)
- **2.10**: `Captured`, `KeyClaim`, `KeyCtx`, `ListBase`, `ListEdit`, `OpenEnv`, `PerformArg`, `PickerPlugin`, `Placed`, `PlugCtx`, `PluginEntry`, `PluginPlace`, `PluginViewProps`, `PoolEdit`, `ReadEnv`, `RunEnv`, `RunResult`, `Slot`
- **3**: `CROSS_ICON`, `agentAskItem`, `buildItems`, `crossItems`, `optionId`, `phoneLeftOut`, `placeItems`, `rowKeyHint`, `rowLine`, `searchSaid`, `settingsSectionItems`, `symbolItem`, `topItems`, `verbItems`
- **4**: `ORDER`, `buildList`, `emptyOf`, `rankScopeOf`, `restGroups`, `scopeOf`
- **5**: `CROSS_DEBOUNCE_MS`, `CrossSearch`, `createCrossSearch`, `crossOpen`
- **6**: `confirmFocus`, `confirmWhy`, `formReduce`, `formRow`, `formTitle`, `idleForm`
- **7**: `EscStep`, `EscView`, `PLACE_LABELS`, `TOP`, `WORKSPACE_LABEL`, `chipOf`, `escLabel`, `escStep`, `parentOf`
- **8**: `MENU_MAX`, `filterActions`, `menuFor`, `openMenu`, `rowActions`, `rowInfo`
- **9**: `AskEnv`, `TOO_LONG`, `askAgent`, `askFromField`, `copyText`, `digitOf`, `planFor`, `runEffect`, `runNumbered`, `runRow`
- **10.2**: `barAppOf`
- **11**: `ENTRIES`, `definePlugin`, `ensurePlugins`, `loadedPlugins`, `ownerOf`, `pluginsVersion`, `prefetchPlugins`
- **12**: `SECOND_PRESS_OPENS_ACTIONS`, `actionsRequest`, `clearOpenRequest`, `onPickerClose`, `openPicker`, `pickerPlace`, `pressOpenKey`, `readOpenRequest`, `runPickerCloseHooks`, `typedMode`
- **13**: `useEngine`

### Imported from an existing file (name: path)

- `../../pages/settings/nav`: `NavFlags`
- `../../state/calc`: `CalcResult`
- `../../state/crossSearch`: `CrossHit`, `CrossKind`, `CROSS_MIN_CHARS`, `SEARCH_SOURCE_TIMEOUT_MS`
- `../../state/desktopBridge`: `ClipboardEntry`, `SystemApp`
- `../../state/lasso`: `LassoSelection`
- `../../state/launcherModel`: `LauncherApp`, `LauncherGroups`, `NumberedTile`
- `../../state/quicklinks`: `QuicklinkMatch`
- `../../state/rank`: `PaletteKind`, `Scope`, `UsageCounts`
- `../../state/schema`: `Field`, `FormValues`
- `../palette/bar`: `BarPlacement`
- `../palette/content`: `Snippet`
- `../palette/insert`: `CaretSpot`, `Said`
- `../palette/symbols`: `SymbolEntry`
- `../paneRun`: `RunPlan`
- `./types` (re-export of `state/rank.ts`): `PaletteItem`
- `@mini/types`: `ActionInfo`, `Context`
- `@preact/signals`: `ReadonlySignal`, `Signal`
- `preact`: `ComponentType`
