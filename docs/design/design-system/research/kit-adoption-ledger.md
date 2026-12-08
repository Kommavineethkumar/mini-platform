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

## Banner

Kit: no prop or variant added; no ui/kit change, so no new kit test. Every site mapped onto the existing props.
Roles: the part puts the live region on an inner text element (`aria-live` polite for info/ok/warn, assertive for danger) instead of `role` on the root. Tests that queried `[role="alert"]`/`[role="status"]` on the old strip were rewritten to `[aria-live="assertive"|"polite"]` or `[data-tone]`. Where the old strip had `role="status"` with a danger/warn colour, `role="status"` was passed to keep it polite. Warn/danger banners add an sr-only "Warning: "/"Error: " before the text (kit behaviour, new for screen readers). Escape-to-dismiss is a kit addition on every banner that has a dismiss (Browser note, Files error, Notes view-only, Schedule). Concurrent runs shared this worktree: Schedule (c40f937d), Creative (94264863), Vault (87040fa5) and Agent were converted by another run and are not counted here.

### ui/shell (268a1a28)
Replaced 8: frame/Palette.tsx:761 (lock strip, bleed, info, status kept, Unlock button in action), frame/ShareLayoutDialog.tsx:114 and :115, frame/Overlays.tsx:202 (agent wait-for notice), frame/KitDialogs.tsx:184 and :309 (title + problem list, danger), pages/settings/Running.tsx:49 and :50 (warn, data-testid kept via attrs).
Left: frame/Palette.tsx:803 `pal-notice` (a transient line inside the result list, toast-like); frame/MagnetOverlay.tsx:111 (drag overlay pill, not a strip); frame/Lasso.tsx:132, AutoLook.tsx:152, KitDialogs.tsx:75/103/104, Palette.tsx:185 (one-line danger text = ErrorNote's job); App.tsx:29/61 boot screens (whole-region state).
Checks: ui/shell typecheck ok; test 287 files passed, 2 skipped, 3174 tests passed, 10 skipped; lint-style ok.
Look change: Palette lock strip and Running strips take the kit wash/glyph; share-layout and wait-for strips become kit cards (info wash instead of progress wash).

### apps/sysmon (6e2123f3)
Replaced 4: Diagnostics.tsx:115, :147 (warn, role alert kept), :148 (ok, status; this also shows failure results such as "The folder could not be opened.", as before), Compact.tsx:28. Tests rewritten to find the banner by `[data-tone]`. typecheck ok; test 62/62.

### apps/remote (d05d2e70)
Replaced 1: ui/bits.tsx ConnBanner (bleed; offline=danger, connecting/reconnecting=warn; role="status" kept; title "X." and message; Retry is now a kit Button with refresh icon, same position). The ConnectionPill inside the strip is gone (the top bar still has it). Test rewritten to `[data-layout="bleed"]` and the polite live region. typecheck ok; test 77/77.
Left: ui/App.tsx:148 `notice` (fixed floating pill = toast).
Look change: Retry lost its 44px touch height rule (`.conn-banner .tb-btn`); worth checking on a phone.

### apps/moldable (bd9750bd)
Replaced 2: ui/Pane.tsx:96 (warn, alert), ui/Notebook.tsx:88 (bleed, warn, alert, Create page then Not now, order kept). Two tests moved from `[role="alert"]` to `[aria-live="assertive"]`. typecheck ok; test 216/216.

### apps/builder (e3253ee6)
Replaced 3: ui/Ship.tsx:103, ui/Workshop.tsx:107, ui/WidgetTile.tsx:60 (ok, status polite as before). Tests: `.ship .ok` and `.ok[role=status]` became `[data-tone="ok"]`. typecheck ok; test 297/297.
Left: PreviewPane.tsx:99 (result output next to a danger line), :57 `pv-toast` (toast), :117 (mock widget chip).
Look change: these were plain green text lines; they are now tinted cards with a check glyph.

### apps/browser (307e85f5)
Replaced 5: ui/Main.tsx:648 (preview mode, role="note" since the old one had none; Switch/Download button in action), :662 (dev preview, role="note"), :664 (status, dismiss kept as onDismiss, label "Dismiss"), ui/Walkthrough.tsx:901 (status), :966 (warn, alert, Try again). A tiny `.br-note { flex: none; }` stays for placement. Walkthrough tests moved to `[data-layout="bleed"] [aria-live=...]` and `[data-tone="warn"]`. typecheck ok; test 1342 passed, 2 skipped.
Left: ui/EngineControl.tsx:48 `engine-progress banner` (progress bar and cancel/retry, a progress widget).

### apps/files, apps/notes (678cab32)
Files: App.tsx:313 error (danger, dismissLabel "Dismiss message"; a placement-only `.error-note` margin kept). Notes: App.tsx:933 view-only (bleed, role="note", dismiss was a text "Dismiss" button named "Dismiss the view-only note"; now the kit x button with that same name). Files 64/64, notes 193 passed, 2 skipped; typecheck ok.
Look change: Notes' Dismiss is an icon now, not a word.

### Left, different pattern (all areas)
- Floating toasts: reader/src/App.tsx:744-749 (`notices`: bottom pill, alert + dismiss), remote notice, builder pv-toast, voice.
- Inline status/error text lines, not strips: reader ReviewPanel `note-status`/`err-line` (:291-:457), teamboard AssignedAgentPlanReview `gate-p`, checkin CheckPanel:40/App:96, voice Main.tsx:295 `pack-notice`, terminal App.tsx:828 (already ErrorNote), canvas ChatPanel:256 (chat row).
- Notes ConflictBanner.tsx: a labelled decision card (landmark, preview quote, three buttons); left to avoid changing its region semantics.
- Reader `role="alert"`/status paragraphs, PrintDialog `print-status`: dialog-internal progress text.
- INFERRED: that the sibling run converted apps/agent (uncommitted at the time of writing) and covers the agent `notice`, RecoveryBanner and `ag-mail-notice`; I did not touch apps/agent.
