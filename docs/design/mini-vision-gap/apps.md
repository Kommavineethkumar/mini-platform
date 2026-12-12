# Apps slice: vision vs shipped

Vision: `docs/design/mini-vision/apps.html` (91 flows; metadata in `flows-data.js`, renderers in `apps-flows.js`). Shipped: `apps/*/src`, `ui/kit/src`, `ui/shell/src`.
Paths below are relative to `apps/<app>/src/` unless they start with `ui/`.

## How this was measured (read first)

- **Verified**: a flow's key steps were located in code by targeted grep, with file:line. Several apps have very long lines, so a line number points at the statement, not the whole feature.
- **Inference**: where a step could not be matched I say "not found". That is absence of evidence, not proof of absence.
- **Rigor limit**: "Shipped" means the flow's headline steps were found. I did not run the app or check every sub-step, copy string or edge state. Shipped is therefore an upper bound.
- No row is marked Missing. Every one of the 91 flows has a real implementation behind it, and 10 have a named gap. This does **not** support "the shipped product is under half of the vision" at flow level for this slice. That claim may hold for other area pages or for screen-level fidelity (see section 7).
- Vision-as-is: 0 rows assigned. The vision screens are a verbatim copy of the shipped CSS (see section 5), so screen *styling* is as-is, but every flow here also has working code.
- Not done: no running-app check; `apps/agent` was not touched (someone has uncommitted edits there).

## 1. Flow table

| Flow | Description | Status | Shipped files | Missing |
|---|---|---|---|---|
| NOTES-01 Create a note | New note via top bar, ⌘N, or Save-to-Notes intent; autosave | Shipped | notes: App.tsx:22,315,319 (700 ms autosave); manifest.json:33 | |
| NOTES-02 Checklists, #tags, [[links]] | Markdown editing with chips and link picker | Shipped | App.tsx:59,396,598; markdown.tsx:13; core.ts:360 | |
| NOTES-03 Search notes | Search with excerpts | Shipped | App.tsx:411,867; core.ts:15; api.ts:9 | |
| NOTES-04 Pin a note | Pinned section and widget | Shipped | App.tsx:383,495; collab.ts:32; worker.ts:380 | |
| NOTES-05 Delete, trash, restore | Trash with restore and empty | Shipped | App.tsx:32,572 | |
| NOTES-06 Revisions | History, diff preview, restore | Shipped | App.tsx:94,825; BriefPanel.tsx:6; styles.css:187 | |
| NOTES-07 Conflict | Keep mine / theirs / merge banner | Shipped | ConflictBanner.tsx:7; App.tsx:145,328 | |
| NOTES-08 Project brief | Brief panel, kept drafts | Shipped | BriefPanel.tsx:2,130,227; App.tsx:14 | |
| NOTES-09 Team notes live | Room entries, live edits, offline merge | Partial | collab.ts:9,32; App.tsx:4 | Offline-edits-wait-and-merge not found |
| NOTES-10 Agent reads/writes notes | Agent marker; revert via revision | Shipped | worker.ts:1; App.tsx:901,32 | |
| NOTES-11 Export a note | Export as MD, HTML, PDF, DOCX, print | Partial | App.tsx:56,65 | Only Markdown export found; HTML/PDF/DOCX/print not found |
| NOTES-12 Sort notes | Recent or title | Shipped | manifest.json:635; App.tsx:7; collab.ts:9 | |
| TEAM-01 Open the board | Columns board | Shipped | teamboard: Board.tsx:7 | |
| TEAM-02 Create a task | Create, assignee incl. agent | Shipped | worker.ts:28; TaskSheet.tsx:12 | |
| TEAM-03 Move a card | Drag, keyboard move, undo | Shipped | Board.tsx:29,711,968 | |
| TEAM-04 Task sheet | Fields, comments, history, decision panel | Shipped | TaskSheet.tsx:19,120,338; Collaboration.tsx:51 | |
| TEAM-05 Comment and mention | @mention, inbox | Shipped | Collaboration.tsx:2,181 | |
| TEAM-06 Table view | Sort, inline edit, filters | Shipped | TableView.tsx:6,16,18; fields.tsx:120 | |
| TEAM-07 Timeline view | Dates, milestones, drag to reschedule | Partial | TimelineView.tsx:3-4 | Drag-to-reschedule not found (no pointer/drag handlers in file) |
| TEAM-08 Search and triage | Quick filters, search | Shipped | Board.tsx:22,25 | |
| TEAM-09 My tasks | Cross-project, mark done | Shipped | MyTasks.tsx:16,49; App.tsx:25 | |
| TEAM-10 Portfolio | Projects, progress, risks, deps | Shipped | Portfolio.tsx:15,109,144; App.tsx:26 | |
| TEAM-11 Run card with Agent | Prompt opens in Agent panel, agent comments | Shipped | TaskSheet.tsx:26,345; Board.tsx:20; worker.ts:38 | |
| TEAM-12 Blocked task | Confirm before starting blocked card | Shipped | Blocked.tsx:15-27 | Wording is "Move anyway", vision says "Start anyway" |
| TEAM-13 Board settings | Admin settings, levels, live preview | Shipped | Board.tsx:57; BoardSettings.tsx:1,14 | |
| TEAM-14 Board template | Template cards, preview, apply | Shipped | Templates.tsx:55,128; core.ts:151 | |
| TEAM-15 Share snapshot | 256 KB snapshot | Shipped | Board.tsx:66; snapshot.ts:7 | |
| TEAM-16 Personal board | Local workspace board | Shipped | Board.tsx:17 (low confidence: one hit) | |
| TEAM-17 Keyboard shortcuts | ? dialog; j/k, e | Partial | Overlays.tsx:11; keys.ts:8-33 (/ c v j k z ?) | `e` edit key not in keyIntent |
| SCHED-01 See the week | Grid, now line, prev/next | Shipped | schedule: WeekGrid.tsx:58,60; App.tsx:10,358 | |
| SCHED-02 Add an event | Slot click, types, repeat, field errors | Shipped | WeekGrid.tsx:212; EventDialog.tsx:52,107; model.ts:13 | |
| SCHED-03 Edit repeating | This / all, delete | Shipped | EventDialog.tsx:30,89; App.tsx:43 | |
| SCHED-04 Join live event | Join in Mini opens Creative session | Shipped | live.ts:1-6; App.tsx:88; creative: Home.tsx:89, Session.tsx:64 | |
| SCHED-05 Overlays | Other apps' dates | Shipped | overlays.ts:6; App.tsx:19,338 | |
| SCHED-06 Next widget | Widget | Shipped | worker.ts:9; manifest.json:45; widgets.ts:81 | |
| SCHED-07 Only me | Private events | Shipped | EventDialog.tsx:38; form.ts:2 | |
| CHECK-01 Draft a check-in | Draft | Shipped | checkin: App.tsx:111; projectcheck-service.ts:82; core.ts:5 | |
| CHECK-02 Post a check-in | Post with readiness gate | Shipped | worker.ts:3; service.ts:47; App.tsx:4 | |
| CHECK-03 Recurring project check | Setup, cadence | Shipped | projectcheck.ts:1; CheckPanel.tsx:65 | |
| CHECK-04 Inspect a run | Run history | Shipped | CheckPanel.tsx:2; projectcheck-service.ts:27 | Low confidence |
| CHECK-05 Pause / run now / remove | Controls | Shipped | CheckPanel.tsx:1; projectcheck-service.ts:13 | Low confidence |
| CHECK-06 Release readiness | Review | Shipped | App.tsx:125; worker.ts:62 | Low confidence |
| FOCUS-01 Start a block | Start, island countdown, presets | Shipped | focus: worker.ts:5,68; manifest.json:56; App.tsx:85 | |
| FOCUS-02 Pause/resume/cancel | Controls | Shipped | App.tsx:16; styles.css:101 | No cancel confirm found |
| FOCUS-03 Block ends | Alarm, notify, digest | Shipped | worker.ts:5,68; App.tsx:99 | |
| FOCUS-04 Presets | Save and use | Shipped | worker.ts:5; App.tsx:10,85 | |
| FOCUS-05 Link to planned hour | linkedHourId | Shipped | App.tsx:11; worker.ts:6 | |
| FOCUS-06 Digest history | List | Shipped | App.tsx:99; worker.ts:5 | |
| DASH-01 Open Dashboard | Greeting, pulse, needs-you | Shipped | dashboard: ui/Grid.tsx:61; core/briefing.ts:84; ui/App.tsx:10 | |
| DASH-02 Ask the agent | Prompt to Agent | Shipped | core/prompt.ts:1; ui/Setup.tsx:36; ui/SendChecks.tsx:7 | |
| DASH-03 Edit mode: add widget | Catalog, drag, sizes s–xl | Shipped | core/grid.ts:7; ui/gridctl.ts:3,20; ui/Catalog.tsx:2,4 | Drop slot showing cells: unconfirmed |
| DASH-04 Gallery from Dashboard | Search; add widget from an uninstalled app with install prompt | Partial | ui/Gallery.tsx:120; ui/Catalog.tsx:49,141 | Shows "Install X first" text only; no install prompt |
| DASH-05 Build your own widget | Builder, styles, mapping | Shipped | ui/Builder.tsx:5,38; core/types.ts:91 | |
| DASH-06 Pin an action tile | Tile, destructive confirm | Shipped | ui/ActionTile.tsx:2,28; ui/Gallery.tsx:22; ui/Builder.tsx:95 | "Runs as the viewer" not found |
| DASH-07 Today briefing | Six lines, quiet lines | Shipped | core/briefing.ts:2,3 | |
| DASH-08 Suggested widgets | Not now / Don't suggest / Build one | Shipped | ui/Suggested.tsx:1,2; core/suggested.ts:31 | 80-char reason cap not found |
| DASH-09 Layout preset | Presets, preview, apply, undo | Partial | core/presets.ts:1; ui/Dialogs.tsx:104 | No undo after apply found |
| DASH-10 Team dashboard | Fixed / suggested | Shipped | core/orgPolicy.ts:1,42 | |
| DASH-11 Needs you (live) | Approve/deny | Shipped | ui/builtins.tsx:5,166 | |
| DASH-12 Redacted widgets | Redacted bars, presenting | Shipped | ui/Redacted.tsx:2,30; ui/Dialogs.tsx:69 | |
| DASH-13 Refresh and failure | Interval, retry, hidden stops; diagnostics page | Partial | core/scheduler.ts:1,3; ui/Grid.tsx:119,122 | Link to diagnostics page not found |
| CAP-01 Plan next hour | Plan form, widget | Shipped | capital: TodayView.tsx:13; App.tsx:26; manifest.json:406 | |
| CAP-02 Close an hour | Close with reflection + outcome | Shipped | App.tsx:6,75; core.ts:77,94 | Reflection = `notes` field; medium confidence |
| CAP-03 Backlog | Add/complete/delete | Shipped | worker.ts:6; BacklogView.tsx:5 | |
| CAP-04 Agent queue | Queue, hand off | Shipped | AgentQueueView.tsx:10; worker.ts:6 | |
| CAP-05 Weekly patterns | Leverage chart, notes, adjust next week | Partial | PatternsView.tsx:5-20; core.ts:35,47 | KPIs + `<progress>` bars only; no leverage chart; no "adjust next week's plan" |
| CAP-06 Promote to Team board | Dialog | Shipped | PromoteDialog.tsx:7; worker.ts:6 | |
| CAP-07 Back up / restore | Export, import | Shipped | BackupView.tsx:1; core.ts:21,85 | |
| CANVAS-01 Draw on the board | Tools, frame, cursors | Shipped | canvas: App.tsx:41,118,132; panelHooks.ts:190 | |
| CANVAS-02 Chat | Mentions, read marks, offline wait | Shipped | ChatPanel.tsx:1,2; panelHooks.ts:2,70 | |
| CANVAS-03 Comment on frame | Feedback, resolve | Shipped | FeedbackPanel.tsx:3,107 | |
| CANVAS-04 Workshop | Private drafts, vote, freeze | Shipped | WorkshopPanel.tsx:2,3 | |
| CANVAS-05 Local canvas | Local note | Shipped | App.tsx:631; WorkshopPanel.tsx:336 | |
| CANVAS-06 Read-only member | Disabled tools, reason, request access | Partial | App.tsx:136; panelHooks.ts:20 | Request-access / leave action not confirmed |
| CREATE-01 Start a session | Types, new session | Shipped | creative: Home.tsx:27,92 | |
| CREATE-02 Sort and vote | Drag into groups, vote | Partial | Session.tsx:12; App.tsx:28 | No drag-into-groups found |
| CREATE-03 Host live | Hand, react, countdown, spotlight | Shipped | Session.tsx:1,4; App.tsx:3,5; styles.css:52 | |
| CREATE-04 Join from Schedule | Lands on session | Shipped | Home.tsx:89; Session.tsx:64 | |
| MOLD-01 First-run coach | Coach | Shipped | moldable: ui/Coach.tsx:16 | |
| MOLD-02 Play with a script | Playground | Shipped | ui/ToolPreview.tsx:8; core/lang/parse.ts:491 | |
| MOLD-03 Custom view of live object | Inspector / ViewHost | Shipped | ui/App.tsx:1; ui/HistoryTab.tsx:6 | |
| MOLD-04 Notebook pages | Notebook | Shipped | ui/App.tsx:18; ui/TextSnippet.tsx:2 | |
| MOLD-05 Spotter | Search | Shipped | ui/Spotter.tsx:57; ui/App.tsx:117 | |
| MOLD-06 Examples as checks | Examples | Shipped | ui/Examples.tsx:36; ui/surfaces.ts:6 | |
| MOLD-07 Debugger | Breakpoints | Shipped | ui/Debugger.tsx:25; core/lang/interp.ts:2 | |
| MOLD-08 Browse files | Files tab | Shipped | ui/FilesTab.tsx:16; ui/Coder.tsx:8 | |
| SYSMON-01 Live usage | Charts, interval, disk | Shipped | sysmon: ui/Spark.tsx:3; ui/LineChart.tsx:3; ui/Diagnostics.tsx:1 | |
| SYSMON-02 Copy diagnostics | Report | Shipped | ui/Diagnostics.tsx:15; main.tsx:13 | |
| SYSMON-03 Clear cache | Action | Shipped | ui/Diagnostics.tsx:71; main.tsx:32 | |
| SYSMON-04 Compact status | Sidebar | Shipped | ui/Compact.tsx:8; ui/App.tsx:2 | |
| SYSMON-05 Per-app / widget cost | Groups, costs | Shipped | ui/Diagnostics.tsx:100; core/report.ts:43; ui/shell/src/pages/settings/WidgetCosts.tsx:12 | |

## 2. Counts

Total 91: **Shipped 81, Partial 10, Missing 0, Vision-as-is 0**.

| App | Flows | Shipped | Partial | Missing |
|---|---|---|---|---|
| Notes | 12 | 10 | 2 (09, 11) | 0 |
| Team board | 17 | 15 | 2 (07, 17) | 0 |
| Schedule | 7 | 7 | 0 | 0 |
| Check-in | 6 | 6 | 0 | 0 |
| Focus | 6 | 6 | 0 | 0 |
| Dashboard | 13 | 10 | 3 (04, 09, 13) | 0 |
| Capital | 7 | 6 | 1 (05) | 0 |
| Canvas | 6 | 5 | 1 (06) | 0 |
| Creative | 4 | 3 | 1 (02) | 0 |
| Moldable | 8 | 8 | 0 | 0 |
| Sysmon | 5 | 5 | 0 | 0 |

## 3. New components and patterns the flows need that ui/kit lacks

Kit contents checked: `ui/kit/src/` has components.tsx, collab.tsx, presence.tsx, statePanel.tsx, stepper.tsx, flip.ts, grid.ts, popup.ts, toasts.tsx, tactile.tsx, live.tsx, codeInput.tsx, botAvatar.tsx (no pointer-drag or chart module). Inference below.

| Needed | Flows | Today |
|---|---|---|
| Drag-to-reschedule on a time axis (pointer drag with snap) | TEAM-07 | Absent in TimelineView |
| Drag-into-group (sortable lanes) | CREATE-02 | Absent; Team board and Dashboard each have their own drag code (Board.tsx:968, gridctl.ts:20) |
| Chart primitive (bar/line/leverage) | CAP-05, SYSMON-01 | Sysmon owns Spark.tsx/LineChart.tsx; Capital uses `<progress>` |
| Multi-format export menu | NOTES-11 | Markdown only |
| Undo-toast for whole-layout changes | DASH-09 | kit has toasts.tsx; Team board has undo (Board.tsx:29), Dashboard has none for presets |
| Install-from-context prompt | DASH-04 | Catalog shows static text |
| Request-access action in a read-only banner | CANVAS-06 | Not found |

## 4. New state/data needed per partial feature

| Feature | New state | Extends |
|---|---|---|
| TEAM-07 drag | Write start/due dates from drag | teamboard `core.ts`, `worker.ts` task update |
| CREATE-02 groups | Group id per card, ordering, synced in room | creative `model.ts` |
| NOTES-11 | Rendered HTML plus PDF/DOCX conversion (host or worker) | notes `App.tsx` export, `worker.ts` |
| NOTES-09 | Offline queue and merge of room entries | notes `collab.ts` |
| CAP-05 | Per-hour leverage series (data likely exists in `core.ts:35`) and plan-adjust action | capital `core.ts`, `PatternsView.tsx` |
| DASH-09 | Previous layout snapshot for undo | dashboard `core/presets.ts` |
| DASH-04 | Uninstalled-app install handoff | dashboard `Catalog.tsx`, shell InstallFlow |
| DASH-13 | Deep link to Settings diagnostics | dashboard `Grid.tsx`, shell settings Diagnostics |
| CANVAS-06 | Access-request message | canvas `App.tsx`, shell/org permissions |
| TEAM-17 | `e` intent | teamboard `keys.ts` |

## 5. Tokens, surfaces, chrome; visual differences; consistency

- **Verified**: `docs/design/mini-vision/screens/mini-ui.css` is a verbatim copy of `ui/kit/src/tokens.css`, `widgets.css`, `keyboard.css` (its header says copied at ff23544). Custom-property names: kit tokens.css 203, vision file 251. The 68 vision-only names (e.g. `--wg-*`, `--wv-ink`) come from the copied widgets.css, so there is no token-level drift. 20 kit-only names are newer than the copy.
- **Inference**: visual differences between vision and shipped in this slice are therefore layout/content (the gaps in section 1), not tokens or chrome. I did not render and compare screens.
- Surfaces used by the flows: app windows, side panels (Agent, Check, Brief, Workshop), dialogs (Event, Promote, Blocked), island and notifications (Focus), widgets (Capital, Schedule, Notes, Dashboard), sidebar compact status (Sysmon).

Measured per-app consistency (`apps/<app>/src`, excluding tests):

| App | TS/TSX files | `@mini/kit` import lines | Distinct kit names | CSS lines | `var(--` | hex/rgb literals | px font-size |
|---|---|---|---|---|---|---|---|
| capital | 10 | 0 | 0 | 223 | 109 | 0 | 10 |
| focus | 3 | 1 | 2 | 386 | 62 | 0 | 9 |
| checkin | 8 | 2 | 9 | 66 | 35 | 0 | 3 |
| schedule | 10 | 3 | 15 | 147 | 122 | 0 | 0 |
| notes | 12 | 4 | 22 | 191 | 145 | 0 | 29 |
| teamboard | 50 | 24 | 26 | 440 | 257 | 1 | 44 |
| canvas | 21 | 4 | 14 | 97 | 91 | 0 | 0 |
| creative | 6 | 3 | 18 | 96 | 83 | 0 | 0 |
| moldable | 70 | 31 | 18 | 224 | 153 | 0 | 0 |
| sysmon | 16 | 0 | 0 | 104 | 99 | 12 | 4 |
| dashboard | 45 | 18 | 35 | 402 | 294 | 8 | 50 |

Reading: Capital and Sysmon import only the kit CSS (`import "@mini/kit"`) and build their own markup, so they use tokens but no kit components. Sysmon (12) and Dashboard (8) are the only ones with hard-coded colours. Notes, Teamboard, Dashboard and Focus carry many px font sizes, which bypass the kit's text-scale tokens (textScale.ts exists). Counts are regex-based; they include comments and dedupe nothing.

## 6. Dependencies and build order (visible slices)

1. **DASH-09 undo + TEAM-17 `e` key** (S): self-contained, uses kit toasts and existing key table.
2. **DASH-13 diagnostics link, DASH-04 install prompt** (S/M): the shell InstallFlow already exists; needs a handoff.
3. **CAP-05 leverage chart + plan-adjust** (M): decide on a kit chart primitive first (also benefits Sysmon).
4. **NOTES-11 export formats** (M): HTML is easy; PDF/DOCX need a converter decision.
5. **CANVAS-06 request access** (M): depends on org permission model.
6. **TEAM-07 timeline drag** (M): needs pointer-drag primitive; do it before CREATE-02.
7. **CREATE-02 drag groups** (M): reuse the primitive from 6; needs synced group state.
8. **NOTES-09 offline merge** (L): touches collab sync and conflict flow (NOTES-07).

## 7. Ambiguities and decisions for the owner

- **Scope of "under half"**: at flow level this slice is 81/91 with the headline steps present. If the owner's figure comes from screens (18–26, 34, 37, 38, 46, 47, 52, 80) or from other areas, it was not tested here. I did not compare those screens pixel by pixel, and I did not confirm screens 34/80 against the portal.
- CAP-02 vision says "no streaks or scores"; shipped has none. Keep that.
- TEAM-12 wording: "Start anyway" (vision) vs "Move anyway" (shipped). Decide which is canonical.
- DASH-06 "runs as the viewer": no code evidence; decide whether it is a security requirement.
- DASH-08 "reason ≤80 chars": no enforcement found.
- NOTES-11: which formats are really wanted (PDF/DOCX imply a converter dependency).
- CHECK-04/05/06 and TEAM-16 were matched by few greps; recommend a quick manual run before treating them as done.
