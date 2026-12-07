# Agent flows 1-40: vision vs shipped (behaviour check)

Source of flows: `docs/design/mini-vision/agent-flows.js` (`F['AGT-nn']`, lines 156-406 for 01-40); order from `flows-data.js` `MINI_FLOWS` filtered to `agent.html`. Evidence "read" = I read the vision frames and the shipped function. Paths are under `apps/agent/src/` unless stated.

| Flow | Status | Evidence | Shipped file:line | Missing / different |
|---|---|---|---|---|
| AGT-01 Start a new chat | Shipped | read | ui/Chat.tsx:618, :517; ui/Composer.tsx:910, :1012 | Hero card over backdrop, tools above (attach, Research, Ensemble), "Run a skill or ask anything" chips below. Vision's "Not saved yet" list row not found (sidebar.ts:24 titles it "New chat"). |
| AGT-02 Ask and watch a run | Partial | read | ui/sidebar.ts:36; core/loop.ts:1085 | Streaming and step list exist; island carries text. Sidebar live row is always "Working…", not the current step ("Comparing 212 rows…"). Footer "4 steps · 3.3s · nothing changed on your Mac" not found. |
| AGT-03 Composer pickers | Partial | read | ui/Composer.tsx:59, :330, :911, :191 | Mode/model/effort, Research, Ensemble, meter all exist. Differences: attach menu headed "Add context" (vision "Add to this message" with Attach files / Add context / Add an image rows); no "3 attached · about 9.8k tokens" total; Research and Ensemble are icon-only in the hero with tooltip, vision shows a switch row with the sentence ("Many steps in a separate store, cited report", "Two models answer, one reconciles"); queue count not shown as a chip next to the meter. |
| AGT-04 Steer or queue during a run | Partial | read | ui/Composer.tsx:422-520, :607, :1006 | Steer and queue both work and a queued message can be flipped between them. Vision asks at that moment with two buttons "Steer now" / "Queue for next"; shipped uses a default (`followUp`) with Alt+Enter to flip and chip labels "Steers next:" / "Queued:". No explicit choice prompt. |
| AGT-05 Plan mode | Shipped | read | ui/PlanReviewCards.tsx:71, :122-133 | Plan card, approve, send back with feedback all exist. Labels differ: "Approve & Execute", "Approve (Full auto)", "Revise…" > "Send feedback" (vision "Approve plan" / "Send back", feedback field shown by default). Extra Full-auto button not in the design. |
| AGT-06 Review mode report | Partial | read | ui/PlanReviewCards.tsx:144-150, :209 | Severity scale is Critical / Warning / Suggestion / Praise, vision is High / Medium / Low. Fix button reads "Fix this" / "Asked for the fix", vision "Ask for the fix"; shown only when a finding has `fixPrompt`. Vision's "1 high · 1 medium · 1 low" chip row exists as counts, with different words. Verdict pill (not in the design) added. |
| AGT-07 Task graph | Partial | read | ui/TaskGraphCard.tsx:41, :80-104 | Per-node status, Approve/Reject, Retry, Run, Stop exist. Rendered as a vertical list with "at a glance" counts, vision draws node boxes with dependencies ("Waits on review"). Extra Park-for-handoff controls. |
| AGT-08 Run inspector | Partial | read | ui/RunView.tsx:290, :25, :318, :349-370 | Step list, trace on a shared axis, "What it can touch" panel exist. Big number is "N of M" with a progress bar, vision "14 steps" plus "3 reads · 1 write in Mini · 0 outside Mini". Receipt is a prose line plus an event list; vision is a Reversible chip and key/value rows (Started/finished, Cost in £, Changed, Left Mini). No "Back to Tasks" action. |
| AGT-09 Pause, cancel, take over | Partial | read | ui/Tasks.tsx:64-69; ui/RunView.tsx:279-283, :302 | Pause, Take over, Stop, Resume, Hand back all exist as inline buttons (vision: a row menu with a help sentence). The "Halted safely" card is missing: it should say what finished and what was left ("5 files moved, 6 untouched"); shipped shows a generic "Paused. The run holds at its next step" notice. "Look at where it stopped" step not found. |
| AGT-10 Side panel | Shipped | read | ui/Panel.tsx:21, :126, :143-150, :164 | Switcher of bots and recent chats, current steps, "Allowed for this task" pills, compact composer. The vision's "This task: read this tab, no sending" chip is a list of action pills instead. |

| AGT-11 Tasks page | Partial | read | ui/Tasks.tsx:12, :76-122 | In-progress, "Waiting for a free slot (N of M slots in use)", recent runs and the 7-day bars exist. Missing: "7-day use 61%" in the header; a Remove button on queued rows (they only show a "Queued" pill); the "Opened … in a pane · Undo" toast. Section titles are sentence case ("Waiting for a free slot"), vision uses caps labels (IN PROGRESS / QUEUED FOR A SLOT / LAST 7 DAYS). "Archive old chats" as a queued task not applicable. |
| AGT-12 Choose autonomy mode | Partial | read | ui/Composer.tsx:51-82; ui/shell/src/pages/settings/AgentAccess.tsx:39-47 | Ask/Full/Read exist as a composer menu (one line sub-text) and as Choice cards in Settings (default mode). Missing: the "Autonomy: How long is the leash?" card picker in the composer flow; the "Apply to: This chat only / All new chats" scope select (no code for it); the leash glyph on mode cards; the badge text "Ask for this chat". Card copy differs (vision "Asks before anything that changes data or leaves Mini."; shipped "Asks before changing anything"). Mode order differs (vision Ask, Full, Read; shipped menu Ask, Full, Read, Settings from AGENT_MODES). |
| AGT-13 Approval card | Partial | read | ui/AskCard.tsx:69-165; ui/shell/src/frame/Overlays.tsx:221-260 | In-thread card says "Allow {what}?" with risk pill and "Review"; the decision is a shell dialog titled with the summary. Missing: the four cells What / Where / Cost / Undo (dialog shows Asked by / Action / Permission / Expires plus raw detail). Buttons are Deny / Allow once / Allow for this task / Always allow (vision: Don't allow, Allow once primary only). Quoted body preview and a "Waiting for you" step line exist. Outcome chip "Allowed once"/"Denied" is a toast ("Allowed once: …", Overlays.tsx:71). |
| AGT-14 Agent asks a question | Shipped | read | ui/AskCard.tsx:265-345; ui/shell/src/frame/Overlays.tsx:200-210 | Choices as chips, free-text "Or write an answer", "Send answer", multi-question support, handoff variant. Vision's "Something else…" is a text box rather than a button; the "Run paused until you answer" line not found. |
| AGT-15 Always allow or deny: rules | Partial | read | ui/shell/src/pages/settings/AgentAccess.tsx:50-104; rules.ts:53 | Rules table, add/edit dialog, org rules locked, first match wins. Missing: Scope select (Everywhere / This workspace) in the dialog (dialog fields: Action, Applies to, Where, Then); no "Try it" action; row menu says "Delete" (vision "Remove"); toast is "Rule added" (vision: "Rule saved. It applies to the next action, even in runs already going."); labels "Then" vs "What happens"; decision "Deny" vs "Don't allow". |
| AGT-16 Org policy caps the agent | Partial | read | ui/shell/src/pages/settings/AgentAccess.tsx:63-64, :39-47 | Org rules show a lock and "Set by <org>" (rules.ts:47). Missing: a mode row "Cannot go above Ask" with "Set by <org>"; the mode control shown as locked with the reason ("Your organisation… set this. Ask your admin…"); the "<Org> updated its agent policy" notice and "See what changed". The default-mode cards are never disabled by org. |
| AGT-17 Inspector beside the thread | Partial | read | ui/Inspector.tsx:489-510, :322, :437 | Opens beside the thread with tabs. Tabs are Run, Plan, Changes, Timeline, Context, Bot (bots only); vision is Run, Plan, Changed files, Context, Rules, Health. No Rules tab ("rules that applied in this run"). No Health tab for ordinary chats (Model reachable · latency, Harness, Sessions kept, Last error, Healthy chip): BotTab shows run counts and last error for bots only. Timeline tab is extra. Context tab has a window bar but not "Pinned / Attached" rows in vision form. |
| AGT-18 What the run received | Partial | read | ui/ContextReviewPanel.tsx:94-162; core/context-review.ts | Review before launch with Remove / Put back (struck-through, dimmed), "Review again", and a record of what was sent. Missing: any token sizes (the vision shows "File · 9.1k tokens", total "7 items · 12.4k tokens"); the in-thread summary card "This run will receive N items" with a "Review below" chip; the "Removed items are not sent. Saved memory is unchanged." line. Header reads "{kept} of {n} items · from {scope} · to {destination}". |
| AGT-19 Review a diff | Partial | read | ui/DiffView.tsx:108-182; apps/editor/src/ReviewPanel.tsx:14-25 | Diff with line numbers, +/− counts, spoken "added/removed", per-hunk Open in Editor. The Editor review is read-only ("approve or deny it in Agent"); vision shows "Accept file" and "Ask for changes" in the Editor review. |
| AGT-20 Change set | Partial | read | ui/ChangeSetCard.tsx:50-100 | Change-set card with "Not atomic" pill, per-file outcome pills, Approve and write / Reject / Revert what was written, cut-off warning. Differences: list rows ("edit/new +n −n") not a File/Change/Outcome table (no "Move 12 files"); buttons differ (vision "Allow for this task", "Don't allow", "Revert all", "Retry the last", "Keep"); no Retry-the-last or Keep; no "Dry run · proposes N writes" intro card here (dry-run pill lives in RunView.tsx:298). |

| AGT-21 Changes pane | Shipped | read | ui/ChangesPane.tsx:146-147, :40-42, :123, :222 | Unstaged/Staged tabs, stage/unstage/discard, commit message, Create PR. Stage/Discard are icon-only; vision uses text buttons. |
| AGT-22 Checkpoint and rewind | Partial | read | ui/Chat.tsx:70-118; ui/Inspector.tsx:89-95; ui/rewind.ts | Per-run file rewind with preview, conflict handling, overwrite checkbox. Missing: turn picker with "Rewind to here"/"Later", tab restore, manual "Add a checkpoint", "Undo rewind". ui/rewind.ts is retry/edit-and-resend, not checkpoints. |
| AGT-23 Fork / branch a chat | Partial | read | ui/Chat.tsx:176, :352, :549; ui/run/branches.ts | Fork is an icon on a message with a "Forked from" badge and an inline 1/2 stepper. Missing: message ⋯ menu (Copy / Fork / Delete), confirm card, side-by-side "Compare branches". |
| AGT-24 Timeline | Shipped | read | ui/TimelinePane.tsx:1-57 | Grouped by day, typed rows, click scrolls the thread. |
| AGT-25 Worktree thread | Partial | read | ui/WorktreeDialog.tsx:1-37; ui/ChangesPane.tsx:222 | Fields "What is it for?", Branch, Base branch, "Start from"; button "Make thread". No Repository field. Remove worktree and Create PR exist; the "Done in the worktree" merge/discard card was not found in the UI. |
| AGT-26 Memory sheet | Partial | read | ui/MemorySheet.tsx:1-277 | Tabs Items / Remembered / Suggested / Tasks / Faded / Files / History with Pin/Edit/Forget (icon-only). Tab set differs from vision; "Move scope" not verified. |
| AGT-27 Suggested memories | Partial | read | ui/MemorySheet.tsx (Suggested tab) | Save / "No thanks" exist. Vision's held-in-red "a page tried to instruct" state is only mentioned in a code comment; UI not verified. |
| AGT-28 Memory files, history, tidy | Partial | read | ui/MemorySheet.tsx (Files, History) | Files, History, "Tidy now", "Undo this tidy" exist. The Off/Propose/Apply tidy select was not found. |
| AGT-29 Share to team memory | Missing | read | none | No share-to-team UI found in MemorySheet or ui/core by grep. |
| AGT-30 Skills | Partial | read | ui/Composer.tsx:354, :762-773, :884-892; core/skills.ts:58; ui/RunView.tsx:88 | "/" opens a skill list, chips list skills and built-ins, team skills carry a source label ("your team (org)"), SaveRecipe in RunView. Not verified: the "Save last run as skill…" row inside the "/" list (the control sits in the run view), a "Team" chip, and a Skills settings list with "read-only for you". |
| AGT-31 Delete a chat | not checked | not checked | ui/DeleteConfirm.tsx:17-22 | Exists ("Delete this chat?", lists data removed). Not compared with vision frames. |
| AGT-32 Export / trace JSON | not checked | not checked | ui/export.ts | export.ts exists; no "Trace JSON" / "Secrets redacted" string seen in RunView by grep. Not verified. |
| AGT-33 Long output pager | not checked | not checked | none found | No "Page N of 25" / in-output search seen by grep. Not verified. |
| AGT-34 Decide (goal / stall) | not checked | not checked | core/goal.ts, core/stall.ts | Core modules exist; UI not read. |
| AGT-35 Hooks and files settings | not checked | not checked | core/hook-config.ts | Core exists; settings UI not read. |
| AGT-36 Parallel helpers | not checked | not checked | ui/parts.tsx:409 (SubagentCard) | Subagent card exists; list/Helper detail not compared. |
| AGT-37 Playbooks | not checked | not checked | ui/Chat.tsx:684, :695; core/playbooks.ts | Playbooks page exists; revision chip and review-point approval not compared. |
| AGT-38 Capture a playbook | not checked | not checked | none found | No "Save as playbook" in RunView/Chat by grep. Not verified. |
| AGT-39 Ask the Agent about a selection | not checked | not checked | none found | Terminal context menu lives outside apps/agent; not checked. |
| AGT-40 Bots home | not checked | not checked | ui/bots/Home.tsx (133 lines) | Exists; template list and empty state not compared. |

## Counts by status (40 flows)

- Shipped: 6 (01, 05, 10, 14, 21, 24)
- Partial: 27 (02-04, 06-09, 11-13, 15-20, 22, 23, 25-28, 30)
- Missing: 1 (29)
- not checked: 10 (31-40). Those rows list files found by grep only.

## Visual mismatches

- Section titles sentence case vs vision caps labels: ui/Tasks.tsx:76-122.
- Research / Ensemble icon-only with tooltip, vision has labelled switch rows: ui/Composer.tsx:911.
- Stage / Discard icon-only: ui/ChangesPane.tsx:40-42. Memory Pin/Edit/Forget icon-only: ui/MemorySheet.tsx.
- Task graph is a vertical list, vision draws node boxes: ui/TaskGraphCard.tsx:80-104.
- Review severity words Critical/Warning/Suggestion/Praise vs High/Medium/Low: ui/PlanReviewCards.tsx:144-150.
- Approval has no four-cell What/Where/Cost/Undo layout: ui/shell/src/frame/Overlays.tsx:221-260.
- Context review has no token sizes: ui/ContextReviewPanel.tsx:94-162.
- Run receipt is prose, vision is key/value rows with Reversible chip: ui/RunView.tsx:366.
- Sidebar live row always "Working…": ui/sidebar.ts:36.
- Autonomy mode copy and one-line cards: ui/Composer.tsx:51-82.
- Colour, px size, spacing and radius were not measured; no CSS was compared.

## Components these flows need that ui/kit does not export (not verified by name; kit index re-exports modules only)

Likely local, not in kit: four-cell approval card, autonomy/leash card picker, task node graph, trace axis (RunView.tsx:25), context meter (Composer.tsx:191), diff view (DiffView.tsx), branch compare view, checkpoint picker, pager for long output. Kit does have Pill, Tabs, Sheet, Dialog, Menu, Locked.

