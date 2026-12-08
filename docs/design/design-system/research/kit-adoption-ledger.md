# Ledger

## Baseline (origin/design-system/integration 0bab05b0, before any edit)
See scratchpad/baseline.txt (typecheck + vitest per package). lint-style: ok.

## EmptyState
### kit
- e34634e4 EmptyPanel `fill` prop (data-fill; flex: auto, min-height 0, justify-content centre) + 2 tests. kit vitest emptyState 45/45.
### apps/dashboard (66b32539)
- Replaced 9: builtins.tsx x5 (unavailable built-in, Smart Inbox error+all-clear, Activity, Links), Gallery.tsx x2, Builder.tsx x1, App.tsx empty board (.blank -> EmptyPanel full level=2, primary+secondary actions).
- Left: App.tsx:80 `.blank role=alert` load error (error state, not empty); Grid.tsx:153 `.failed role=alert` (error/failure, not empty).
- CSS removed: `.empty` (from shared `.failed, .empty`), `.e-ic.ok`, `.blank .e-ic`, `.blank h2`. Added placement-only `.blank-start` (shares max-width/margin with .blank).
- Look change: widget empties gain kit compact look (title ink2 medium, body split from title for Activity/Links); empty board now kit full panel with icon tile.
- Checks: dashboard tc ok, vitest 31 files / 315 tests pass; lint-style ok, radius budget lowered 22->21.

## EmptyPanel adoption: hand-rolled empty states (this run)
Kit props added: none (no kit change; `actions`, `children`, `haspopup`, `attrs`, `announce`, `fill`, `level` were enough).
Checks after each app (typecheck then test, serial, all passed): agent 174 files/2843 tests; reader 40/1031; files 6/64; notes 19/193; terminal 18/174; teamboard 24/347; schedule 6/110; sysmon 10/62; vault 5/30; remote 8/77; editor 18/152; creative 1/20; browser 90/1342; ui/shell 287/3174. node tools/lint-style.mjs ok each time; --update after each (budgets only lowered).
Commits: b8e1b1ea agent, 34692366 reader, 0fdfc121 files, edba08c4 notes, 594e7c2a terminal, b2f5b5d7 teamboard, 7779c68a schedule, 1c80870c sysmon, 9f255a7c vault, 2c8577f3 remote, 906c21a1 editor, 07c17c8e creative, 9c0ba2c7 browser, 61491060 ui/shell.
Look changes worth eyeballing: Notes empty editor (buttons now kit Buttons, search is a ghost button), Terminal ended/no-session cards, Files preview pane (now full-size panel; loading uses kind=loading so it adds a spinner status), Browser PageNote cards (primary action now first, secondary after; a lone action is primary), Agent "Bots/Running/Unread" filter note (compact panel with real buttons, announce).
Left sites are listed in the final report. Not verified in the running app (INFERRED visuals).

### EmptyPanel run: details
Counts re-tallied from the diffs; they replace the rough totals in the section above. Replaced 68, left 20 (the left count includes 3 sites that already use the older `Empty`, and 1 dead CSS rule).

| Area | Replaced | Left |
|---|---|---|
| agent | 18 | 6 |
| reader | 9 | 1 |
| files | 5 | 0 |
| notes | 2 | 0 |
| terminal | 2 | 0 |
| teamboard | 12 | 6 |
| schedule | 1 | 0 |
| sysmon | 3 | 0 |
| vault | 1 | 0 |
| remote | 5 | 0 |
| editor | 2 | 0 |
| creative | 1 | 0 |
| browser | 2 | 0 |
| ui/shell | 5 | 7 |

Sites left, by reason:
- A page, not a bare empty state: apps/reader/src/App.tsx:772 (welcome screen with form, recents, shortcuts).
- Already the older kit `Empty` (not hand-rolled): apps/teamboard/src/Board.tsx:959; ui/shell pages/settings/AgentAccess.tsx:57, pages/activity/index.tsx:89, pages/requests/index.tsx:68.
- A sentence or hint inside other content: apps/teamboard/src/Blocked.tsx:97, fields.tsx:46, fields.tsx:54, TimelineView.tsx:82, Templates.tsx:109; apps/agent/src/ui/Composer.tsx:174, RunView.tsx:342, Panel.tsx:152, Chat.tsx:302, ChangesPane.tsx:50, ChangesPane.tsx:160; ui/shell pages/settings/Lasso.tsx:149, pages/activity/index.tsx:64, pages/relay/index.tsx:186.
- Off limits (frame/): ui/shell/src/frame/widgetView.css:67, a dead `.wg-side-none` rule.
- Not checked (not in the list): apps/dashboard SchemaForm and Catalog one-liners.

CSS classes deleted, per app:
- agent: ag-list-empty, bd-empty, ag-switch-empty, bs-side-empty.
- reader: `.side .empty`.
- files: empty-icon, empty-list (and from the `.loading, .empty-list` selector), preview-empty.
- notes: studio-empty, se-* (icon, title, sub, actions, btn, link), history-empty, the forced-colors se-btn rule.
- terminal: studio-empty, se-*.
- teamboard: col-empty, bs-none, tv-none.
- schedule: `.empty`, `.agenda .empty`.
- sysmon: `.empty`.
- vault: `.empty`, empty-icon.
- remote: w-empty, empty-line.
- editor: qo-empty.
- creative: lane-empty.
- browser: dl-empty, page-note-in, page-note-ic, page-note-t, page-note-s, page-note-btns (and its media-query rule).
- ui/shell: set-none.

Tests rewritten: one. apps/agent/test/bot-entry.test.tsx: the `listNote` helper selects `.ag-list .mini-empty-panel` instead of `.ag-list-empty`. No assertions were dropped. Every other test passed unchanged.

### EmptyState family check (main session, after all EmptyState commits, HEAD 61491060)
check.sh over kit, shell, agent, reader, files, notes, terminal, teamboard, schedule, sysmon, vault, remote, editor, creative, browser, dashboard: all tc=0 vt=0 (see fam1.txt); lint-style ok. Pushed 61491060, remote matches.
Main-session fix: browser PageNote buttons restored to old order and kinds via the `actions` slot (commit below). Files preview "Reading X" now kind=loading, which adds a polite status announcement.
- e4819f8a Browser PageNote: buttons back to the old order and kinds through the actions slot. browser 90 files/1342 tests pass, typecheck ok, lint-style ok.

- Coordinator decision: keep the Files preview "Reading X" polite status announcement (accessibility gain).
