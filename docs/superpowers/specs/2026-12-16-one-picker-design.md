# One picker: the command palette joins the "All apps" sheet

Date: 2026-12-16
Status: draft, waiting for approval. A fresh reviewer has read it; its questions are answered in the text.
Owner of the paths touched: shell-frame (`ui/shell/` except `pages/`, and `ui/kit/`)

## 1. Intent and the why

Mini has two things that do nearly the same job and look nothing alike.

- **The "All apps" sheet** (`ui/shell/src/frame/Launcher.tsx`, 293 lines). Pinned tiles, Recent, All apps, a three-button
  footer. It is calm and clean. This is the one the product owner likes.
- **The command palette** (`ui/shell/src/frame/Palette.tsx`, 2,062 lines, plus about 33 modules in `frame/palette/`). It
  has nine scope tabs, a side detail pane and many lab experiments. It is powerful and fast, and it looks complex.

The product owner's words: the palette "looks way complex, but it should be simple, but powerful", the way Raycast is.
The sheet's look should win, the two should become one surface, and both the UX and the content should get simpler.

So: **one picker**. It looks like today's "All apps" sheet until you type. When you type it becomes one ranked list that
can open anything and run anything. Everything the palette can do today stays reachable, and nothing gets slower.

## 2. Goals

1. One surface. Cmd/Ctrl+K, Cmd/Ctrl+Shift+A, the sidebar "All apps" button and every other place that opens either
   picker today all open the same sheet.
2. Before you type, the sheet is today's "All apps" sheet, unchanged.
3. When you type, one flat ranked list replaces the grid. No tabs, no side pane.
4. Depth sits behind two moves, not behind chrome: an **Actions** menu for the highlighted row, and **stepping into** a
   command that needs its own screen.
5. Nothing is lost. Every command, extra and lab experiment the palette has today is still reachable.
6. Nothing gets slower: first open, typing, and results from other apps.
7. The code gets simpler: no 2,000-line component at the end.

## 3. Non-goals

- The Library page (`ui/shell/src/pages/library/`), the window switcher (`RuntimeSwitcher.tsx`) and `IntentChooser`.
- Pickers that belong to apps: the agent's command palette, the browser's omnibox, the canvas menu.
- New features. No new extras, no new commands.
- Changes to how rows are ranked (`state/rank.ts` keeps its behaviour).
- Any change to how the sheet looks before you type.
- Changes in `crates/` (the desktop app keeps registering the OS-wide key). If one turns out to be needed, it goes to
  `docs/CHANGE_REQUESTS.md`.

## 4. Anti-goals (it fails if any of these is true, even if it "works")

- The end state is a large component under a new skin.
- There is a period when people use two half-working pickers, or when someone with a lab switched on loses it.
- The first press of Cmd+K, or typing, is slower than today.
- A command, extra or lab can no longer be reached by search, route or shortcut.
- The scope tabs or the side pane come back in another form.
- The sheet at rest is busier than today's.
- Rows show codenames or ids as labels.

## 5. What the person sees

### 5.1 Before you type

Today's sheet, as it is: the search field, **Pinned** tiles with Cmd+1–9, **Recent**, **All apps**, drag to reorder,
the arrange bar, and the footer with **Library**, **Manage apps** and **More…**.

A lab that is switched on may add one group of its own here (for example pinned commands). With every lab off, the
resting sheet is exactly today's.

```
┌──────────────────────────────────────────────┐
│ 🔍 Search apps, commands and more            │
├──────────────────────────────────────────────┤
│ Pinned                                       │
│ [Mail ⌘1] [Notes ⌘2] [Files ⌘3] [Chat ⌘4]    │
│ Recent                                       │
│ Terminal            Calendar                 │
│ All apps                                     │
│ Browser   Canvas   Contacts   …              │
├──────────────────────────────────────────────┤
│ Library   Manage apps   More…                │
└──────────────────────────────────────────────┘
```

### 5.2 When you type

The grid gives way to **one column, ranked best first**. Each row has an icon, a name, a quiet secondary line where it
helps, and on the right one plain word saying what the row is: App, Command, Setting, Page, File, Chat and so on.
Results from other apps sit under one quiet heading, "From your apps". **Ask the agent** is always the last row.

```
┌──────────────────────────────────────────────┐
│ 🔍 term                                      │
├──────────────────────────────────────────────┤
│ ▸ Terminal                              App  │
│   New terminal window               Command  │
│   Terminal font size                Setting  │
│ From your apps                               │
│   terminal-notes.md                    File  │
│   Ask the agent about "term"            ⌘↵   │
├──────────────────────────────────────────────┤
│ Terminal                 Open ↵  │ Actions   │
└──────────────────────────────────────────────┘
```

The footer changes with the state. At rest it holds Library, Manage apps and More…. While typing it names the
highlighted row, its main action and **Actions**. It never holds more than six controls.

### 5.3 Actions

Everything else the highlighted row can do lives in one menu: Open, Open beside this, Open in a new window, Unpin from
sidebar, App settings and so on. The menu shows at most ten rows and has its own search field for the rest. This menu
replaces the side detail pane.

### 5.4 Stepping into a command

Some commands need their own screen: clipboard history, snippets, emoji, a command with a form to fill. Choosing one
takes over the sheet. A chip beside the search field says where you are ("Clipboard history"), the field searches
inside that place, and Esc steps back out. Esc at the top level closes the sheet.

This replaces the nine scope tabs (All, Actions, Apps, Views, Settings, Clipboard, Windows, Snippets, Emoji). "All" is
the typed list. Each of the other eight becomes a place you step into, found by typing its name. Searching one
workspace only, which the palette offers today with a "Search everything" button, becomes a place too. Inside a place,
rows are ordered exactly as that scope orders them today: the scope stays an input to the engine, only the tabs go.

Forms and confirmations, which live in the side pane today, move here. Their rules do not change: the same wording, the
same default focus, the same cases that are refused.

### 5.5 Answers and nothing found

- A sum or a unit conversion answers in the top row ("128 × 4.5" → 576), with Copy as its main action.
- When nothing matches, the sheet offers the next thing to try: Ask the agent, Search the web, Look in the Library.

### 5.6 What shows when

| Tier | What | When it shows |
|---|---|---|
| Core | Apps, commands, pages and settings, results from other apps, Ask the agent | Always |
| Everyday extras | Sums and unit conversions, quicklinks, clipboard history, snippets, emoji and symbols, system apps, tiling and system commands | Only when what you typed matches, or when you step in |
| Lab experiments | Bar anchoring and its answers, recall, reel and its themes try-on, kin, say it, intent tiling, copy call, pasted rows, pins, cairn, link | Only when that lab's existing switch is on |

Extras have no switch, so they are ordinary engine modules in the picker's chunk, as they are today. Only the lab
experiments become plug-ins. That makes about ten plug-in phases.

The reference mockups are in `.superpowers/brainstorm/96359-1797429139/content/picker-rest-state.html` (option B and
the four "same in every option" stills).

## 6. Keys

| Key | Does |
|---|---|
| Cmd/Ctrl+K | Opens the sheet. Pressed again while it is open: opens Actions for the highlighted row. This follows whatever key `togglePalette` is bound to, including the Hyper+Space preset. |
| Cmd/Ctrl+Shift+A | Opens the same sheet. |
| Cmd/Ctrl+Shift+K | Unchanged: the window bar key in a Mini window, and the floating picker from any other app. |
| ↑ ↓ | Move through rows. At rest, arrows move through tiles as today. |
| Return | The highlighted row's main action. |
| Cmd/Ctrl+Return | Ask the agent with what you typed. |
| Cmd/Ctrl+1–9 | With the field empty: open that pinned app, as today, always. With text typed: nothing in core; the bar lab may claim them to pick a row. |
| Esc | Step back one level, then clear the text, then close. |
| Tab | Moves focus as usual (footer buttons, form fields). Labs that use Tab today keep it inside their own plug-in. |

The floating picker (`<Palette standalone />` at `App.tsx:108`) becomes the same sheet in standalone mode.

## 7. Constraints

**House rules.** `docs/dev/SIMPLE_FIRST.md` and the `simple-ui` skill (about six controls in a bar, ten rows in a menu,
five tabs; nothing removed, only placed; plain words; change labels, not ids), `docs/dev/CONVENTIONS.md`,
`docs/AGENTS.md` and `CONTRIBUTING.md`. Shortcut ids `togglePalette` and `openLauncher` keep their ids.

**Performance. Each of these exists today and must survive.**

- The picker's code is loaded lazily and prefetched when the shell is idle (`main.tsx:164-168`). The first press must
  never wait on the network. `palettePrefetch.ui.test.ts` and the `Main.idlePrefetch` test keep passing, repointed.
- `commandsLoader.ts` and `runCommandSoon` keep queueing commands that are not loaded yet.
- `state/rank.ts` is unchanged: the normalisation cache, the bitmask prefilter, the frecency caps, `rankItems`.
- Results from other apps keep their gates: at least 2 characters (`CROSS_MIN_CHARS`), a 180 ms debounce, a 2,500 ms
  limit per source (`SEARCH_SOURCE_TIMEOUT_MS`), results arriving a source at a time, stale results thrown away.
- Row caps per kind stay. The sheet has no list virtualisation and does not need it while the caps hold.
- Item lists stay memoised. Today the sheet rebuilds its rows on every keystroke; after this it goes through the same
  memoised ranking as the palette.
- Lab code is never in the base chunk. A lab's code is imported only when its switch is on, and prefetched at idle in
  that case so the first open does not wait for it.
- `perf.bench.test.ts` (`shell_rank`) shows no regression, and the chunk-size check in `vite.config.ts` passes.

**Carried over from the palette, unchanged.**

- **Locked.** The floating picker has a locked state (`Palette.tsx:404`) that turns off results from other apps, reel,
  copy call and more. The same things stay off. "Locked" is an input to the engine and to every plug-in.
- **Native app views.** The sheet already swaps native pages for pictures while open (`useOverlayHold("launcher")`,
  `Launcher.tsx:93`). The typed mode relies on that and does not add the palette's own `occlude("palette")`.
- **Opening with something already chosen.** Seed text opens the sheet typed, with that text. A preset scope opens it
  stepped into that place. Workspace-only search opens it stepped into that workspace.
- **Banners.** "Mini is locked", "clipboard history is off" and the clipboard actions keep their wording.

**Accessibility.** At rest the sheet keeps today's dialog and tile behaviour. While typing it is a combobox with a
listbox, with the highlighted row announced, focus restored on close and reduced motion honoured.

**Tests.** About 61 palette test files in `frame/`, 16 under `frame/palette/`, three launcher tests
(`launcherArrange`, `launcherNumbers`, `launcherTraffic`), `popups.audit.test.ts` and the perf bench. Many are tied to
`.pal-*` selectors and to the labels "Command palette" and "Search, open or ask".

**Process.** Phases of at most five files, verified and approved one at a time. A cleanup-only change comes before any
restructuring of a file over 300 lines. Every phase ends with `pnpm typecheck`, `pnpm lint`,
`pnpm --filter @mini/shell test` and `tools/gate.sh --fast` green; the last phase adds
`pnpm --filter @mini/shell test:browser` and `tools/gate.sh --e2e --binary target/debug/mini`. Agents run no git
commands; the integrator commits.

## 8. Approaches considered

Three ways to build it were worked out and reviewed for risk and for simplicity.

| | A. Shared engine, one view | B. Reskin the palette in place | C. Grow the sheet |
|---|---|---|---|
| Idea | Pull the palette's logic into modules with no markup. The sheet is the only view. Each lab is a plug-in. | Keep `Palette.tsx`, restyle it to look like the sheet, fold the tile grid into it. | Keep `Launcher.tsx` and port palette features into it one by one. |
| Risk review | 6/10. The early phases move code with no visible change. Weak spot: the plug-in interface and the cut-over. | 5/10. Labs and tests move least, but the big edits have no safety net. | Shares A's first step. |
| Simplicity review | 8/10. The only end state with no big component. | 2/10. Still about 2,000 lines, now also holding the grid. | 6.5/10. Clean end, less reuse of the palette's speed work. |

**Chosen: A**, by the product owner. It is the only one that keeps the palette's speed work intact and ends simple. It
is also the most work: the palette's component body gets rewritten, not just moved.

## 9. How it is built (decided)

**The shape.**

```
ui/shell/src/frame/picker/
  items.ts        builds rows from actions, settings, apps (pure)
  rankPool.ts     buildList(input) -> { groups, flat } (pure)
  crossSearch.ts  results from other apps, with today's gates
  forms.ts        the form and confirm state machine, no markup
  useEngine.ts    the hook the view calls
  plugins/        one module per lab, imported only when its switch is on
  ResultRows.tsx  the typed list
frame/Launcher.tsx   the only view
```

`Palette.tsx` shrinks phase by phase and is deleted last, along with `frame/palette.css` and any `frame/palette/`
module nothing imports any more.

**Order of work.**

1. Cleanup only, on `Palette.tsx`. No behaviour change.
2. Move the pure row builders out (`buildItems`, `verbItems`, `topItems`, `crossItems`, `wordsItems`). The Settings
   page stops importing the whole palette just to call `buildItems`.
3. Before touching the ranked list, record its output from the current code for a set of real queries, in all nine
   scopes and in the locked state. Then move it into `buildList`. The recording must match afterwards, and it keeps
   matching after the cut-over, because stepping into a place uses the same scope.
4. Move the stateful parts into `useEngine`, `crossSearch` and `forms`. The old palette still renders, now on the
   engine.
5. Teach the sheet the typed list, Actions and stepping in, behind an internal switch that is off.
6. Move the labs into plug-ins, one lab per phase, with that lab's tests.
7. Cut over once, then delete.

**Rules for the risky parts.**

- **The plug-in interface is designed against the hardest labs first**: bar, reel and kin. A plug-in can supply rows, a
  panel, keys, open and close hooks, a group at rest, and can read the shared selection and confirm state. If it is
  shaped by the easy labs, the hard ones will force special cases into the engine.
- **One cut-over.** Until every lab has its plug-in, the old palette stays on Cmd+K exactly as today and the sheet's new
  typed mode stays behind its internal switch. Then Cmd+K moves to the sheet in one change. Nobody uses a half-finished
  picker.
- **Confirmations are a safety path.** They move from the side pane to stepping in with tests written first that pin
  the wording, the default focus and the refused cases.
- **Tests pin behaviour, not markup,** wherever the choice exists. Launcher tests for the resting state must pass
  without edits. A lab's tests are rewritten for the new selectors in the same phase as its plug-in.
- **Every opener is accounted for.** Every place that opens the palette or the sheet ends up opening the one sheet,
  including those that open with text or a place already chosen. Count them fresh with separate searches for the
  signal, the helper functions, string literals and tests; earlier counts in this project disagree.
- **One open state at the end.** Today `paletteOpen` (`state/store.ts`) and `launcherOpen` (`state/launcher.ts`) are
  separate, and opening the sheet closes the palette. Before the cut-over nothing about them changes. At the cut-over
  `launcherOpen` becomes the only state, and `paletteOpen` stays as an exported name for the same state so call sites
  and tests do not all churn in one phase. Both shortcut ids open it.

## 10. Left to the builder

- The exact plug-in interface, within the rule above.
- File and function names inside `frame/picker/`, and how phases are cut, within five files each.
- The set of queries used for the recorded ranking output (about 20, covering every kind of row).
- Class names and CSS for the typed list, following `launcher.css`.
- Sizing of the floating picker in standalone mode (`paletteFit.ts` is the starting point).
- How the phone shell opens the sheet (`PhoneShell.tsx:176` opens the palette today).
- Which `frame/palette/` modules survive as plug-in internals.

## 11. Calls made by the writer, for the product owner to check

These were not said by the product owner. Each is a proposal.

1. **Actions key is Cmd/Ctrl+K pressed again, not Tab.** The mockup showed Tab. Tab is how keyboard users reach the
   footer buttons and form fields, and three palette features already use it. Cmd+K a second time is also what Raycast
   users expect. The cost: Cmd+K no longer closes the sheet; Esc does.
2. **Cmd/Ctrl+Shift+A stays** as a second key for the same sheet.
3. **Scope tabs become places you step into**, found by typing their name.
4. **Cmd/Ctrl+1–9** open pinned apps whenever the field is empty, and do nothing in core while typing.
5. **The floating picker is the same sheet** in standalone mode.
6. **Names.** The field reads "Search apps, commands and more". Everything else keeps today's words: the sidebar
   button and the sheet are "All apps", and the two shortcuts stay "Open the bar" and "All apps"
   (`shortcutsModel.ts:428-429`).
7. **One cut-over**, with the old palette untouched on Cmd+K until then.
8. **A lab may add one group to the resting sheet** when its switch is on.
9. **"Ask the agent" is always last** while typing, and Cmd/Ctrl+Return sends to it from any row.
10. **Locked, banners and opening with something chosen** behave as they do today (section 7).
11. **Extras are not plug-ins**; only switched lab experiments are.
