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

### Banner, second run: Schedule, Creative, Vault, Agent, Voice, Editor, Builder warnings, more of ui/shell
Two runs shared this worktree; this is the other one. No kit prop or variant was added (no ui/kit change, no new kit test). Every site mapped onto the existing props, with `role` always passed explicitly (old `role="alert"` -> `role="alert"`, `role="status"` -> `role="status"`, none -> `role="note"`), so no announcement was added except the kit's own "Warning: "/"Error: " sr-only word on warn/danger tones. The root no longer carries `role="alert"`/`"status"`: the live region is the inner `.mini-banner-text` (`aria-live` assertive/polite). Tests and e2e that looked for `[role=alert]`/`[role=status]` on the old strip were moved to `[aria-live=...]` or `[data-tone]`.
Escape-to-dismiss is a behaviour addition on every banner here that has a dismiss: Schedule (2), Creative Home and Session.
- apps/schedule c40f937d: replaced 2 (App.tsx:394 error, danger/alert; :399 info, status; both bleed with dismiss). The error was `ErrorNote` inside a strip, now the banner itself. Kept `.schedule-app .notice { flex: none; }` for placement. typecheck ok; test 6 files, 110/110.
- apps/creative 94264863: replaced 3 (App.tsx:53 refused link, Home.tsx:86 error with dismiss, Session.tsx:264 ok/error with dismiss; inline; role alert for danger, status for ok). Placement class `.creative-notice` (margin). tools/e2e/creative.e2e.mjs:132 now looks for `.mini-banner-text[aria-live="assertive"]` (INFERRED: e2e not run). typecheck ok; test 20/20.
- apps/vault 87040fa5: replaced 3 (main.tsx:370 locked/declined/connecting strip with title, body and Try again as a kit Button; :379 waiting; :380 message; all info, role status; icon lock/shield kept). Deleted the `.notice` rules. Look change: the plain bordered boxes are now tinted info cards. typecheck ok; test 5 files, 30/30. Baseline fontSize 16 -> 15.
- apps/agent b385acaf + 42b705f4: replaced 15 (MemorySheet.tsx:233 and :240 ok with Undo; ChangeSetCard.tsx:83 warn/alert and :86 clock/status; parts.tsx:494 ThreadNote guard=warn/alert shield, info=note; RunView.tsx:301, :302 status, :303 note, :305 guard warn/alert; Playbooks.tsx:629 (title + problem list, warn/alert, data-pb kept), :780 ok, :1171, :1172 warn/alert; run/OutputViewer.tsx:158 note; BotStudio.tsx:1185 released-hold ok/status). Tests rewritten: change-set-ui.test.tsx (x2, `[role='alert']` -> assertive live region), ui-v3-workspace.test.tsx:221 (`.mini-banner[role='note']`), ui-polish.test.tsx:213, :225 (`.bot-recovery-note`; the "no card" nulls on `.bot-recovery` are unchanged). tools/e2e/memory-live.e2e.mjs:232, :248 use the polite live region (INFERRED: e2e not run). `.notice` rules deleted; `.bot-recovery-note` keeps the old margin. First full run: 3 failed (the three tests above), all fixed; then test 174 files passed, 5 skipped; 2843 passed, 13 skipped; typecheck ok. Look change: the guard notice loses its purple agent wash for the kit warn wash; thread notes are cards with a hairline now.
- apps/voice d13ff71a: replaced 6 (Main.tsx:52, :361 error warn/alert; :204 Agent app missing with Open Library as action, warn/status; :207 and :365 shortcut unsupported warn/status; :377 pack error warn/alert). Deleted `.voice .note.warn`. typecheck ok; test 18 files, 134/134. Left Main.tsx:53 (spinner + "Loading debrief…", a loading state) and :295 `pack-notice` (muted text).
- apps/editor a9a93e03: replaced 3 (App.tsx:839 source URL, bleed note; :841 changed on disk, warn/alert, Load disk version then Keep mine; :845 restored draft, status, See changes, Discard draft, Keep). Three actions is above the part's "one or two", kept in order; they wrap at the part's 50% width. `.ed .ext`/`.ext.draft` deleted, `.ed-ext { flex: none }` kept. refresh.test.tsx and tools/e2e/editor.e2e.mjs:161 moved to the banner's selectors (INFERRED for the e2e). typecheck ok; test 18 files, 152/152. Look change: the restored-draft strip loses its agent purple for the info wash.
- apps/builder ca62defc (warn notes the earlier Builder commit left): replaced 8 (Compose.tsx:54 reserved id, title "Reserved" replaces the Pill, Use X is a kit Button keeping its aria-label; Ship.tsx:91 warn/alert; Workshop.tsx:102 info note, :124, :318 warn notes; WidgetTile.tsx:103 status; DraftBar.tsx:97 note, :102 status). `.note { margin-top }` kept for placement. Tests moved from `.note.warn` to `[data-tone="warn"]`. typecheck ok; test 23 files, 297/297.
- ui/shell b8542ed4 (more sites than 268a1a28): replaced 6 (pages/settings/engine.tsx:203 warn/alert with Try again and Use Built-in only when they exist, data-testid kept; :257 warn note; pages/requests/index.tsx:191 and :232 info/status; pages/settings/index.tsx:179 info/status; frame/Inbox.tsx:126 refresh warning, warn/alert bleed, the link button is a kit Button now). typecheck ok; test 287 files passed, 2 skipped; 3174 passed, 10 skipped; no failures.
- lint-style: ok after every commit; baselines lowered in 87040fa5, a9a93e03, b8542ed4 and 3b858e4c (agent.css, browser, files; the last one catches budgets the first run left unlocked).
- Checks never failed alone except the three Agent tests above; no timeout needed a re-run.
Left, different pattern (this run's additions): apps/reader App.tsx:744-749 (floating bottom pill, toast); apps/remote App.tsx:148 `notice` (toast); apps/terminal App.tsx:828 (already an ErrorNote); BotStudio.tsx:1223 `bot-recovery` card (checkboxes, Release hold: a form card) and :1383 `bd-note`; MailView.tsx:123 `ag-mail-notice` (a list row); agent `bs-error`/`ag-changes-warn`/`ask-warn`/`ask-error` (one-line text under a control or a run); teamboard `.approval` gate cards and `bs-problems`; notes BriefPanel `brief-note` (helper paragraphs) and ConflictBanner (decision card); dashboard `.stale` (one-line widget row) and `bad-t` lines; capital App.tsx:69 `.error` (one-line ErrorNote pattern); frame/Palette.tsx:803 `pal-notice` (transient line in the result list); frame/LayoutPicker.tsx:50 `lp-note` (one line in a menu); frame/MagnetOverlay.tsx:111 (drag overlay pill); inbox-note (empty-region state).
Places where the look changes noticeably: Vault state strip, Agent guard/thread notes, Voice warnings, Editor draft strip, Builder warning notes (now tinted cards with a glyph), Remote Retry height (see above), Schedule strips (rounded flat strips -> kit bleed strips).

## Chip
Replaced 78 hand-rolled chip/tag/pill/badge elements with the kit `Chip` (static, toggle `pressed`, action `onClick`, removable `onRemove`). No kit change was needed.

### Replaced, per area
- apps/agent (6e850e3d, eda1c06d test quoting fix): 24. BotStudio.tsx:468 trigger kind, :722 Dry run, :785 undelivered count, :789 Older version, :978 held keys count, :1023 Dry run (`bs-run-chip` margin only); Fleet.tsx:149 New bot/Updates, :195 health tone (`"" -> neutral`); History.tsx:85 Current; Ledger.tsx:65-67 Dry run/Escalated/Undelivered; TestBench.tsx:30, :43, :62, :91, :281; Memory.tsx:69; Chat.tsx:187 attachment; Composer.tsx:376 image attachment (thumbnail in `lead`, removable), :378 text attachment (removable, same "Remove <name>" name); RunView.tsx:359 apps; parts.tsx:502 Sources; TimelinePane.tsx:46 cause (title kept). Test: `.bs-badge.danger` -> `.mini-chip[data-tone="danger"]`; `.msg-user .att .chip` -> `.mini-chip`.
- apps/teamboard (7788daf2): 4. Board.tsx:923-925 quick filters (ChipGroup "Quick filters", toggles with title and count), Templates.tsx:53 tag, fields.tsx:111 removable tag, :138 tag. Tests: `.tb-chip` -> `[aria-label="Quick filters"] button`.
- apps/dashboard (7445d1ae): 3. Catalog.tsx:75-77 widget filters (ChipGroup, toggles, count), builtins.tsx:110 suggestions. Test: `.cat-chip` -> group button.
- apps/browser + browser-chromium (9cf97c6d, plus a cast fix): 7. Main.tsx:558 engine, :559 Agent, :560 zoom, :561 Reader settings (label/title kept; `eng-chip`/`zoom-chip` kept as placement hooks), Omnibox.tsx:112 Private; Runtime.tsx:111 status (idle -> neutral, dot dropped) and Active default engine. tools/e2e/browser-chromium.e2e.mjs selectors `.runtime-pill` -> `.runtime-pills .mini-chip`.
- apps/builder (859e1fcc): 3. Workshop.tsx:38 status, :319 change, :322 removed (approved/unchanged ok, rejected/removed danger, pending/new/changed warn).
- apps/vault (1876f5c4): 5. main.tsx:213 strength, :386 filters (ChipGroup), :437 and :469 2FA, :464 Protected (private). tools/e2e/vault.e2e.mjs `.strength-badge` -> `.strength .mini-chip`.
- apps/creative (c00763c6): 1. Session.tsx:273 On screen.
- apps/notes (e48e3df9): 3. App.tsx:961 tag filters (toggles with count), :963 Clear filter, :1081 backlinks (`backlink` max-width only). Tests: `.tag-pill` -> group `button[aria-pressed]`.
- apps/remote (b6372407): 7. Requests.tsx:74 answer choices; Deck.tsx:43 Follow App Opens (toggle), :291 top-bar actions; TouchBar.tsx:95 Follow App Opens, :171 Auto/Pinned tags; LiveOutput.tsx:102 Follow on desktop (toggle). The old `.chip` CSS is now scoped to the remaining `[role="option"]` chips.
- apps/files (71ecbc29): 1. App.tsx:312 quick filters (toggles).
- apps/terminal (02f7d6f0): 1. SnippetPicker.tsx:79 "runs".
- ui/shell (d4a2284d): 19. frame/BrowserBand.tsx:140-142 Private/Agent/engine tags; LayoutPicker.tsx:58 and :176 badges (ok tone for apps/fixed), :65-67 and :220-221 action chips; QuickStyle.tsx:180 Swap panes; launcher/Tile.tsx:49-51 badges (org -> progress, required -> warn, inactive dimmed by `lc-badge-off`); sidebar/rows.tsx:97 engine badge; pages/common/ui.tsx:108 Chips; pages/map/index.tsx:80; pages/menubar/GlanceSections.tsx:108 and :132. tools/shell-shots.mjs `.lc-badge` -> `.lc-badges .mini-chip`; quickStyle test `.qs-chip` -> `.qs-chips button`.

### Left, with reasons
- Needs `role`/`data-*` the part cannot pass: agent Chat.tsx:352-354 fork/worktree badges (`role="img"` + aria-label); browser IdentityChip.tsx:13 (`data-identity`); shell TopBand.tsx:103 and :108 (`data-testid="dnd-switch"`, icon-only collapse); onboarding index.tsx:964 RecoveryPill (`data-recovery`); remote TouchBar.tsx:81, :89, :92, :106 and Deck.tsx:37, :40, :54, :59 (`role="option"`/`aria-selected` listbox); remote TouchBar.tsx:171/:180/:199 `tb-pill` (`data-panel-toggle`); shell LayoutPicker.tsx:155 and :158 (`role="menuitem"`).
- User-chosen colour: teamboard fields.tsx OptionChip (`--hue`).
- Different pattern: tab (browser TabStrip.tsx:47 `role="tab"`); calendar/timeline items (schedule WeekGrid.tsx:295 `ov-chip`, teamboard TimelineView.tsx:86 `tl-chip`, :124 `tl-today-tag`); nav counts (agent Sidebar/Arc `sb-badge`, shell Inbox.tsx:50, Sidebar.tsx:157, builder App.tsx:238, remote Mobile.tsx:75); editor overlays (shell layoutEdit ShellEditor/ScopeOverlay `ed-tag`, `ed-badge`, `sc-chip`); drag ghost (Panes.tsx:686 `tear-chip`); summary line (Lasso.tsx:107 `ls-chip`); island dock pills; reader `doc-badge` icon; notes markdown `md-tag` (inline in prose) and BriefPanel `d-tag` (text prefix); search-pill (Sidebar.tsx:328); site-badge icon (browser common.tsx:30); unread dots (`ubadge`).
- Notes/strips, not chips: agent `bs-badge warn` BotStudio.tsx:77, :713 and Fleet.tsx:155 (sentences, `role="status"`), `quiet-pill`, `ensemble-badge` (`role="status"`).
- Large glass suggestion buttons: agent `hero-chip` (Composer.tsx:1012, bots/Home.tsx:122, :129); queue items `ag-queue-chip` (Composer.tsx:464, :481: drag, edit form, controls); `ag-wt-pill` and `ag-fork-badge` buttons (Chat.tsx:547, :667); source link `<a class="chip">` (parts.tsx:511).
- Already kit Pill: agent MemorySheet, teamboard BlockedPill/RiskPills/table labels.
- Unconverted containers: `.chips`, `.tags`, `.qs-chips`, `.quick-filters`, `.lc-badges` stay as plain flex rows where they carry `data-mini-region` attributes, scroll or placement rules; ChipGroup is used where the row had only a role and a name (Teamboard, Dashboard, Vault).

### Kit props added
None.

### Checks (check.sh, serial; typecheck then vitest per package)
- apps/agent: tc 0; 174 files passed, 5 skipped; 2843 tests passed, 13 skipped.
- apps/teamboard: tc 0; 24 files, 1 skipped; 347 passed, 5 skipped.
- apps/dashboard: tc 0; 31 files; 315 passed.
- apps/browser: first run tc failed (Reader chip's `e.currentTarget` is nullable); fixed by a cast and tc now 0; vitest 90 files, 1 skipped; 1342 passed, 2 skipped (run before the one-line cast, not repeated).
- apps/browser-chromium: tc 0; 3 files; 25 passed. apps/builder: tc 0; 23 files; 297 passed. apps/vault: tc 0; 5 files; 30 passed. apps/creative: tc 0; 1 file; 20 passed. apps/notes: tc 0; 19 files; 193 passed, 2 skipped. apps/remote: tc 0; 8 files; 77 passed. apps/files: tc 0; 6 files; 64 passed. apps/terminal: tc 0; 18 files; 174 passed.
- ui/shell: tc 0; 287 files, 2 skipped; 3174 passed, 10 skipped.
- First agent run failed only through my own quoting slip in ui-v3-bot-studio.test.tsx (fixed in eda1c06d; that file passes alone 14/14); full agent re-run is clean above.
- `node tools/lint-style.mjs`: ok; baseline lowered with `--update` (browserBand, launcher, quickStyle, menubar, sidebar and others), never raised.

### Look changes worth eyeballing
- Browser toolbar: engine, zoom and Reader chips and the Agent tag take the kit's interactive height (`--hit-sm`) and padding instead of 24px; Omnibox "Private" now has a private wash; Runtime status pill lost its coloured dot (the tone wash and the word carry it).
- Toggle chips (Teamboard quick filters, Dashboard filters, Notes tag filters, Files and Vault filters, Remote follow toggles) now show the kit's check mark when pressed, and a count slot instead of a mono number.
- Agent attachments: image chip thumbnail sits in the `lead` slot (34px image inside a kit chip); the remove control is the kit ×.
- Teamboard tags are removable kit chips (the × is no longer an IconButton).
- Launcher badges, layout picker badges, Vault strength and Builder review words use status washes (ok/warn/danger/progress) rather than the old custom tints; Creative's "On screen" label is now a chip.
- Remote's answer choices and top-bar action chips are kit chips; its option chips keep the old look.

### Behaviour notes
- Removable chips gain Delete/Backspace-to-remove on the chip, with focus moving to the next control (Agent attachments, Teamboard tags).
- No live announcements added or removed.

### INFERRED
- None of the look changes were eyeballed in the running app, and the edited e2e/browser scripts (browser-chromium.e2e.mjs, vault.e2e.mjs, shell-shots.mjs) were not run.
- That the Chip's `label` on an action button gives the same accessible name as the old `aria-label` (Browser engine, zoom and Reader chips) comes from reading chip.tsx, not from a test.
- Menubar status chips with no text stay unnamed, as before.

## LinkButton

Kit: no prop or variant added; no ui/kit change, so no new kit test. Mapping: `aria-label`→`label`, `aria-expanded`→`expanded`, `aria-haspopup`→`haspopup`, `aria-busy`→`busy`, trailing `<Icon>`→`trailingIcon`. Link text inside a sentence or a meta line uses `size="inline"`; row actions use the default `sm`.
Scope: ui/shell had no hand-rolled link buttons outside the excluded areas (one candidate left, see below). 40 buttons replaced in 6 apps (counts below).

### apps/reader (2ef7cbdb)
Replaced 9, all in ReviewPanel.tsx (pre-edit lines :292, :295, :296, :299, :304, :342, :348, :355, :383), all `size="inline"`. The old `.review .link` gave a left padding for the one that follows a sentence (:342); it is now a `{" "}` text space. Removed `.review .link`.
Look change: they were inherit-coloured underlined text; they are now the kit accent link (hover underline per the part).

### apps/terminal (9ec6ff35)
Replaced 4: ProfileDialog.tsx:61, :62, SnippetPicker.tsx:82, :83 (Edit = accent, Delete = `tone="danger"`). Removed `.linkbtn`, `.linkbtn:hover`.
Look change: Delete is now danger red (was accent); the Edit/Delete lost their hover wash box.

### apps/dashboard (b8c88454, 26762be6, 9b5397c3)
Replaced 3: ui/Builder.tsx:124 (the "Ask the agent to build this widget" disclosure: `tone="inherit" size="md"`, icon agent, trailing chevron, `expanded`), ui/builtins.tsx:172 and :196 (widget footers: `tone="muted"`, trailing chevron). The footers sit in a `<div class="wv-foot">` because the kit's widget `.wv-foot` rule (divider and spacing) was what positioned them; the first commit dropped that class by mistake and 9b5397c3 restores it.
Removed `.link`, `.link:hover`, `.bd-ask-t`, and the dead `.stale .link` (no `.stale` markup exists).
Look change: the Builder toggle is medium weight, not semibold; footers pick up the kit muted link colour.

### apps/agent (ef901c2b, then test fix)
Replaced 20: BotStudio.tsx:1354, :1368 (`class="bd-more"` kept for `align-self`), :1376; bots/Working.tsx:71 (`class="bot-working-more"` kept for `align-self` and its tests); Tasks.tsx:49 (label kept); Panel.tsx:154; parts.tsx:143 (`size="inline"`, `haspopup="dialog"`, `busy`), :307, :308, :340, :471, :573, :574 (both `size="inline"`), :682, :683, :117 (`Clip` "Show more/less", `tone="muted"`, replaces `.clip-more` and the `clipBtn` style); RunView.tsx:353, :378; AskCard.tsx:346, :373. Removed `.out-full`, `.clip-more` (css and focus rule), the font-size of `.bd-more`.
Tests: ui-v3-workspace.test.tsx used `.out-full`; it now selects `button[aria-haspopup="dialog"]`. Three `aria-busy` asserts of `"false"` became `.not.toBe("true")` (see behaviour).
Look change: output/trace links are the kit accent at the kit size; `Clip` toggle is muted with hover underline instead of always-underlined inherit colour.

### apps/voice (4538a207)
Replaced 3: ui/Main.tsx "Open Agent" meta link, and the two "Settings › Models" sentences (`size="inline"`). Removed `.voice .lnk`.

### apps/moldable (23e889bc)
Replaced 1: ui/RichText.tsx `[[wiki]]` link (`size="inline"`). Tests ui-notebook.test.tsx moved from `button.sf-wiki` to `button` + text. Removed `.sf-wiki` (was `min-height: 22px`, padding).

### Left, different pattern
- agent/DiffView.tsx:198 `lnk diff-more`: a full-width bordered "Show all N lines" row (list footer), still uses `.lnk` for its underline, so `.lnk` stays in agent.css.
- agent/RunView.tsx:274 `lnk run-started`: back link whose content is a bot avatar plus words in an inline-flex; the part's inline size is not a flex box. Tests query `button.run-started`.
- agent `.steps-toggle` (parts.tsx:465), `.plan-risks-toggle` (PlanReviewCards.tsx:108): disclosure headers holding icons and bold summary, not text links.
- teamboard `tv-open` (TableView.tsx:60, Portfolio.tsx:191), `dep-open` (Blocked.tsx:74), `tl-name-btn` (TimelineView.tsx:143): table/list/timeline titles (ink colour, semibold), carry `data-task`/`data-key` hooks the part cannot pass.
- agent DiffView.tsx:170 `diff-hunk-open`, notes markdown.tsx:57 `md-wiki` (has a `missing` state style).
- shell pages/island/NotchIsland.tsx:89 `isl-more`: sits on the always-dark notch, hard-coded white-alpha text; kit tones follow the theme.
- vault main.tsx:186, :187 `inline-btn`: boxed fill buttons (secondary Buttons).
- schedule App.tsx:95, teamboard fields.tsx:88: anchors drawn as `btn ghost` (ButtonLink/Button family, not text links).
- Notes `Chip class="backlink"`, browser Pages.tsx spans, reader `linkLayer` anchors (PDF link hotspots): not link buttons.

### Behaviour
- `aria-busy`: the old "View full output" rendered `aria-busy="false"` when idle; the part omits the attribute when idle. Same accessibility meaning, tests adjusted.
- No keyboard behaviour added: the part is a plain `<button type="button">`; disabled uses the native attribute.
- Tab order unchanged.

### Checks (serial, shared machine)
- `(cd apps/reader && pnpm -s typecheck && pnpm -s test)`: tc ok; 40 files passed, 1031 tests passed, 2 skipped.
- terminal: tc ok; 18 files, 174 tests passed.
- dashboard: tc ok; 31 files, 315 tests passed.
- agent: first run 1 file failed (ui-v3-workspace, 2 tests, reproduced alone: `aria-busy`); after the test fix typecheck ok, 174 files passed, 5 skipped, 2843 tests passed, 13 skipped.
- voice: tc ok; 18 files, 134 tests passed.
- moldable: tc ok; 19 files, 216 tests passed.
- `node tools/lint-style.mjs`: ok; dashboard styles.css spacing 22→21, baseline lowered with `--update`.

## Toolbar

Kit change (commit 4b978d74): `Toolbar` takes `roving={false}`. The bar keeps the look and spacing, every item stays in the native Tab order, no arrow-key handling is added, and `role="toolbar"` is off unless the caller passes `role`. Tests are in `ui/kit/src/parts/toolbar.test.tsx`.

### Replaced
- apps/dashboard `ui/App.tsx:33` "Edit dashboard" (kept `role="toolbar"` and its label) and `:42` the Refresh/Edit pair, now `Toolbar roving={false}` with `ToolbarButton` (2 rows, 8 buttons). `.bar-btns .btn*` rules deleted from styles.css. The second row had no role and gets none; its `aria-label` is now "Dashboard actions" on a plain group (INFERRED: a label on a roleless div had no effect before).
- apps/editor `App.tsx:901` selection actions chip: `Toolbar roving={false} surface role="toolbar"` (1 row, 3 buttons). The `.sel-actions` rule is now placement only.
- apps/builder `ui/VisualStudio.tsx:268` canvas toolbar: Pan, zoom out, zoom %, zoom in, Live interactive preview (1 row, 5 buttons). Pan keeps `aria-pressed`, zoom buttons keep their `aria-label`.
- apps/moldable `ui/Playground.tsx:63` "Script actions" (kept `role="group"`, class `mo-toolbar` kept for tests): 1 row, 5 buttons.

### Left, by reason
- Own roving, keys differ from the kit (kit also has Home/End): shell `TopbarWidgets.tsx:54`, `TopbarActions.tsx:49`, layoutEdit `Toolbar.tsx:58,98` (radio group inside), `launcher/ArrangeBar.tsx:26`.
- ArrangeBar also: focusable `aria-disabled` targets still announce a reason on press; the kit's disabled ignores presses. No kit prop added, by decision.
- `role="toolbar"` with plain Tab order and no arrow keys: reader `Chrome.tsx:142` (own Liquid Glass bar with menus and overflow), dashboard `Grid.tsx:98`, remote `TouchBar.tsx:142,150,166`, shell `Sidebar.tsx:318,334,364`, `PinnedLayouts.tsx:40`, `BrowserBand.tsx:308` (own overflow fitting). Converting them to the roving kit bar would change the Tab order, and `roving={false}` would drop a role they currently claim. Not changed.
- Mixed content rows (fields, segmented controls, selects, menus): moldable `sf-toolbar` x5 (Coder, ToolEditor, Examples, NotebookPage, ImportsTab), creative `card-tools`, agent `hero-tools`, builder `selection-tools` (arrow glyph buttons).
- Excluded paths: `sidebar/Thread.tsx` `th-map` (role="toolbar"), thread.css.
- Not audited one by one: the roughly 100 remaining raw `.tb-btn`/`.ib` rows in remote, notes, files and similar apps (INFERRED to be mostly list-row actions or mixed rows).

### Behaviour
- No keyboard change: all converted rows keep every button as its own Tab stop. No arrow keys added, no role added.
- The editor chip and builder bar now use the kit's button sizes and states.

### Checks (serial, shared machine)
- ui/kit: tc ok; 34 files, 783 tests passed.
- dashboard: tc ok; 31 files, 315 tests passed. editor: 18 files, 152 passed. builder: 23 files, 297 passed. moldable: 19 files, 216 passed.
- `node tools/lint-style.mjs`: ok; dashboard styles.css fontSize 38→37 and radius 21→20, baseline lowered with `--update`.

### Eyeball
- Dashboard edit row, editor selection chip, builder canvas bar (padding and wrapping), moldable Run row.


## ListRow

No kit change: ListRow already passes `id`, `role`, `tabIndex`, `data-*`, `onMouseMove`/`onMouseEnter`, `aria-label` and `disabled` through. The family is mostly not list rows: of the ~107 `*-row` class names, nearly all are button groups, form-field rows, key-value rows, toolbar rows or rows with several inline buttons inside an `<li>`. Only the clearest clickable single-target rows were converted.

### Replaced
- ui/shell menubar: `MenuBarPopover.tsx:105,106,142-145` (6 Shortcut/Quick-action rows, Kbd as `meta`), `GlanceSections.tsx:62` ("N more…") and `:111` (widget rows, text as `meta`): 8 rows. Dead `.mb-row`, `.mb-val` removed.
- ui/shell `frame/BrowserBand.tsx:220` address suggestions (`role="option"`, `onMouseMove`, alt-click commit kept): 1 row. Dead `.bb-row*` removed.
- ui/shell `frame/Lasso.tsx:115` shortcut options (`role="option"`, roving `tabIndex`, `data-i`, `onMouseEnter`): 1 row. Dead `.ls-row/.ls-ic/.ls-t` removed; `tools/e2e/lasso.e2e.mjs` now clicks `[role="option"]`.
- apps/browser `Omnibox.tsx:118` suggestions (1 row; test now reads `[role="option"] .mini-lr-title > span:first-child`) and `Identity.tsx:40` profile picker options (1 row, number key hint as `meta`, current-profile check as `trail`). Dead `.sug-row*`, `.id-opt*` removed.
- apps/builder `ui/PreviewPane.tsx:94` simulated palette row (1 row, `aria-label` and `disabled` kept). Dead `.pal-row*` removed.
Total 12 rows.

### Left, by reason
- Option with inline buttons (a listbox option may not hold `actions`): shell `RuntimeSwitcher.tsx:89,96` (2).
- Own key handler or ref wiring or density test tied to the old element: shell `IntentChooser.tsx:156` (native button options, `rows` refs, `density.ui.test.ts` asserts `.ic-row`), `Palette.tsx:790` (`aria-setsize/posinset`, rich content), `pages/settings/index.tsx:73` (`set-hit`); moldable `BasicViews.tsx:37` (`press()` + roving helper would double-fire Enter/Space).
- Native button option the kit would turn into a div: apps/files `App.tsx:319` (`file-row`, columns).
- `<li>` rows with inline buttons or badges (list semantics would change): remote `Deck.tsx` run/sess/rout/act/opt rows (5), creative `Home.tsx:62`, shell `Inbox.tsx:132`, `MoreActions.tsx:76`, dashboard `builtins.tsx:61`, agent `MemorySheet.tsx:44`.
- Button groups, form-field, key-value, timeline or table-like rows (agent `bs-row`/`bsx-*` ~25, teamboard `*-row` ~15, schedule `EventDialog`/`show-row`, reader `pop-row`, shell `set-row`/`tb-cust-row`/`lp-row` pickers, sysmon `c-row`, recipes `rc-*`, voice): about 150 sites, not audited one by one.
- Excluded: `sidebar/Thread.tsx`, thread.css, `components.tsx:409`, frames/, pages/library/, apps/portal.

### Behaviour
- No keyboard change. Lasso options and the listbox options keep their roving/`aria-activedescendant` handling; they are now `div role="option"` (Lasso was a `button role="option"`): Enter/Space still activate via ListRow, but Space on the old button fired on key-up, now on key-down. INFERRED, e2e not run.
- Hover now draws the ListRow wash on all converted rows (Omnibox/Browser band had none).

### Checks (serial, shared machine)
- apps/browser: tc ok; 90 files passed, 1 skipped; 1342 tests passed, 2 skipped.
- apps/builder: tc ok; 23 files, 297 tests passed.
- ui/shell: tc ok; 287 files passed, 2 skipped; 3174 tests passed, 10 skipped.
- `node tools/lint-style.mjs`: ok after `--update` (browser styles.css fontSize 18→17 and spacing 29→28, menubar.css spacing 6→5).

### Eyeball
- Menu bar popover rows (height and Kbd placement), Browser address and band suggestion rows (height now `--menu-row`/`--row`, label and sub spacing), profile picker (kbd lost its mono styling), Lasso list, Builder preview command row.
