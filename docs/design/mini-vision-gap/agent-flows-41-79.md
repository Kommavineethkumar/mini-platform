# Agent flows AGT-41 to AGT-79: behaviour check

Flow data: `docs/design/mini-vision/flows-data.js` (`MINI_FLOWS`: name, steps, `where`) and demo renderers in `agent-flows.js` (`F['AGT-NN']`, lines 407-897). Flows run in numeric order on agent.html.

Evidence labels: **read** = I read the shipped logic for the key behaviours. **read (shallow)** = I confirmed the component and its main controls by grep and a short read, but did not compare each state, label or step against the vision. **not checked** = not read.
No row is "not checked", but the shallow ones carry less weight. Where agent-flows.js demo detail was garbled in my output, I compared against the step list in flows-data.js instead, so wording-level differences may be missed.

| Flow | Status | Evidence | Shipped file:line | Missing / different |
|---|---|---|---|---|
| 41 Create a bot | Shipped | read | apps/agent/src/ui/bots/Create.tsx:23,177,196,269-271 | Start / Identity / Behaviour / First words, template radiogroup, describe box, live preview, Back / Next / Create. Vision toast "X is ready. Say hello or add a schedule." not found. |
| 42 Bot Studio | Shipped | read | apps/agent/src/ui/BotStudio.tsx:192-196; ui/bots/SaveBar.tsx:26-27; ui/bots/Advanced.tsx:14 | Five tabs, "Unsaved changes", Discard (button reads "Discard changes"), Advanced "(in use)". Header "Saved" chip not looked for. |
| 43 Bot version history | Partial | read | ui/bots/History.tsx:14-16,86,94 | Rows show a one-line list of changed field names, not the Removed / Added plain-words cards. No "open a version" view. No Undo button on the restored row (undo = restore an older row). Success text is "Restored." not "Restored as a new version, so it can be undone." Only the last ten versions are kept (History.tsx:72). |
| 44 Bot triggers and schedules | Shipped | read | ui/bots/Workflow.tsx:19,44,63; ui/BotStudio.tsx:201,517 | Time zone, next-run preview, webhook / event triggers, copy trigger call, handoff conditions. Copied text is the `agent.bot.trigger.v1` call, not the vision's curl line. |
| 45 Test bench | Shipped | read | ui/bots/TestBench.tsx:43,90,239,254,266,281 | Fire against a copy, would-fire hand-offs, save as case, run all, pass/fail. Badge says "Passed"/"Failed" (vision "Passes"). |
| 46 Run ledger and replay | Shipped | read | ui/bots/Ledger.tsx:57,74-77 | Dry replay, live replay (disabled while running), Load into Test Bench, plus an extra Open trace. |
| 47 Bot working memory | Partial | read | ui/bots/Memory.tsx:51,71,92-107; ui/BotStudio.tsx:366 | Edit / add / delete keys work. Vision shows a sixth "Memory" tab; shipped puts memory in a card on the Behaviour tab, so the tab strip differs. |
| 48 Fleet, export, import | Partial | read | ui/bots/Fleet.tsx:20-27,46,83,144 | Vision chips are Needs you / Idle / Scheduled with a "Next run" column. Shipped uses Circuit open / Needs attention / Recovering / Paused / On demand / Healthy plus counts, no Next run column. Import has a plan-then-apply step, which the vision lacks. "Paused until you review" after import not found in core/bot-pack.ts. |
| 49 Bot mail | Partial | read | ui/MailView.tsx:33-71,88-90 | Vision has Inbox / Answers / Held tabs with a count, and a held card with "Start it / Delete". Shipped is one list per bot; held mail gets Start / Ignore. No tabs, no Delete. Address copy and accepted senders are present. |
| 50 Bot takes work from boards | Shipped | read | ui/WorkView.tsx (`WorkRulesEditor` "Tasks from boards", Work page hint); core/work.ts `normTag`, `taskHasTag`, `boardHold`, `checkRules`; core/work-run.ts `runTask` | Round 40 (AGT-50): Bot Studio's work rules now have "Only tasks tagged #invoice" and "At most N at once" for board tasks. A task without the tag waits for the owner's Start (the Work page says "Not tagged #invoice, so it waits for your Start."); over the limit, one more goes back to the queue for a minute. The owner's own Start is never held. Differences: the rule is a tag in the title or notes (boards have no tag field), and the limit counts the bot's running tasks the portal lists for its owner. |
| 51 Delete a bot | Shipped | read (shallow) | ui/DeleteConfirm.tsx:17-24,34; ui/bots/Confirm.tsx:1-2,48 | Names the bot, Cancel has focus, preview of what goes/stays. Did not compare the listed items (picture, memory, triggers, run record) one by one. |
| 52 Bot picture and past chats | Shipped | read (shallow) | ui/bots/ProfileTab.tsx:24-65; ui/bots/PastChats.tsx:1-2,68 | Picture upload/remove held until Save, filed chats read-only. "Start fresh" action itself not located. |
| 53 Connect external agent (MCP) | Partial | read | ui/shell/src/pages/settings/Agents.tsx:36-48 | Copy blocks for Claude Code, generic stdio JSON and HTTP only. Vision has Claude Code / Codex / Cursor / Any client tabs. The "wants to connect" request lives on the Requests page, and the tool list after approval is not shown on this page. |
| 54 Approve external agent's action | Shipped | read | ui/shell/src/pages/requests/index.tsx:99,123-138,187; crates/mini-mcp/src/lib.rs (mini_wait_request) | Allow once / for this task / always / Deny, countdown, limits. 2-minute wait value not confirmed. |
| 55 Review and revoke connected agents | Partial | read | ui/shell/src/pages/settings/Agents.tsx:26-56 | Table has Agent / Kind / Status / Last seen and Revoke with confirm. Vision detail panel (tools allowed, calls this week, token in use over HTTP) is absent. |
| 56 Filter Activity by agent | Partial | read | ui/shell/src/pages/activity/index.tsx:20,79,83; pages/activity/logic.ts:48; pages/common/actors.ts:36 | "Who" filter is All / Agent / You / Apps / Mini; Agent lumps built-in and external agents together. No filter for one named external agent. Export JSON present. |
| 57 Choose the agent harness | Partial | read (shallow) | ui/shell/src/pages/settings/Models.tsx:25,189,265-268,135-139; crates/mini-host/src/acp_turn.rs | Agents are enabled per registration ("Enable in Agent"), models then appear in the picker. No explicit choice list "built-in loop / ACP / Claude Code / Codex / Pi". Presets are Claude, Codex, Antigravity, OpenCode, Hermes (no Pi). Shared plan and approvals not verified. |
| 58 Register an ACP agent | Shipped | read | ui/shell/src/pages/settings/Models.tsx:206-320; settings/AcpRegistry.tsx:40-58 | Name, executable, numbered arguments, presets, Check, sign-in, enable. Also a registry browser. |
| 59 External harness asks permission | Shipped | read | crates/mini-host/src/acp_turn.rs:23-26,61-94,322-332; requests/index.tsx:223 | 8-choice cap, allow once/always/reject mapping, turn clock stops while waiting. |
| 60 Connect a model provider | Partial | read | ui/shell/src/pages/settings/Models.tsx:41,93-112,67-73,154 | Add provider, detected agents, routing per task exist. No "Test connection" step in the add-provider dialog (only validation); ACP rows have Check. |
| 61 Add an MCP server | Shipped | read (shallow) | ui/shell/src/pages/settings/McpServers.tsx:36-62,90-107 | stdio or HTTP, vault refs, tool count, "each server needs your OK once". Test button not looked for. |
| 62 Run a recipe | Shipped | read (shallow) | apps/recipes/src/ui/Detail.tsx:14,38-67,104 | Inputs, StepsPreview, Run, result. |
| 63 Make a routine | Shipped | read | apps/recipes/src/ui/RoutineSheet.tsx:34,52,102,151 | Schedule, 3-run preview, bot, notify (island / toast / history only), saved toast. |
| 64 Pause, resume, run now, delete routine | Shipped | read | apps/recipes/src/ui/App.tsx:244-262; RoutineSheet.tsx:114-116 | Pause/Resume toggle and Run now in the row, history expands. Delete is inside the edit sheet, not the row. |
| 65 Routine failed | Shipped | read | apps/recipes/manifest.json:635-650; src/worker.ts:499,721 | Island activity "A routine did not finish", history with reason, Run now. Button is "Run now", not "Run again". Failed-step detail not checked. |
| 66 Author a recipe | Shipped | read (shallow) | apps/recipes/src/ui/Editor.tsx:1,34,56-74 | Steps, typed inputs, save. "Appears in palette" not checked. |
| 67 Event-triggered recipe | Shipped | read (shallow) | apps/recipes/src/ui/Heartbeat.tsx:29,92,142 | Event trigger is a text input with a datalist, not a picker of app events as in the vision. |
| 68 See and steer agent on a page | Shipped | read | apps/browser/src/ui/ControlBar.tsx:52-62,69-76; overlay.ts:33-47 | Pause, Take over, Stop, Hand back / Resume, cursor, highlight and frame. |
| 69 Page prompts during agent run | Shipped | read | apps/browser/src/agentGuard.ts:28-30; core/prompts.ts:17-68; ui/Prompts.tsx:13-21 | Blocking dialogs refuse agent ops; prompt kept alive and handed to person with run name. Agent auto-answering alerts / denying permissions not confirmed. |
| 70 Agent visits in history | Shipped | read | apps/browser/src/core/hostHistory.ts:2-27; ui/Pages.tsx:232; ui/ControlBar.tsx:84 | Agent marker with run name; per-run access to personal tabs has a take-back control. (Vision path core/ownership.ts is about view ownership, not this.) |
| 71 Prompt-injection guard | Shipped | read (shallow) | apps/browser/src/core/injection.ts:1-36; apps/agent/src/core/guard.ts:4-140 | Untrusted wrapping, scan, drop to Ask even in Full. "Memory proposal held" not checked. |
| 72 Activity log | Shipped | read (shallow) | ui/shell/src/pages/activity/index.tsx:1-83 | Summary cards, filters, event sheet, redaction import, JSON export. Heat grid present in logic (heatDays). |
| 73 Agent builds a widget | Shipped | read (shallow) | apps/dashboard/src/core/inbox.ts:1-108 | Spec queued from `dashboard.widget.add.v1`, applied to the dashboard. Edit/remove UI not checked. |
| 74 Research mode | Partial | read | apps/agent/src/ui/Composer.tsx (toggle); ui/ResearchReport.tsx; ui/researchReport.ts; ui/parts.tsx | Round 40 (AGT-74): a finished Research run's answer now shows as a cited report: "Report · Cited · N sources", the pages the run read numbered in order (title and site, each opening the page), Copy report and Save to Notes (`notes.create.v1`). Still missing: the separate research store (raw pages are still in the run's context) and live "41 sources, 12 read in full" progress; the answer's own [n] markers are the model's and are not linked to the list. |
| 75 Watchers | Partial | read | apps/browser/src/agentActions.ts:79-100 | Only a compare-page primitive (`page-watch:` baseline and changed flag). No watch schedule, selector diff, or notify / run-task UI. agent-trust.md said Missing. Round 40: not built: a watch on a schedule fetches pages on its own (new traffic off the device) and a selector diff needs the Browser's compare action changed; left for a Labs round. |
| 76 Agent over Slack, Telegram, Discord | Missing | read (grep) | none | No Telegram or Discord code under apps/, ui/, crates/ (grep). Slack not separately grepped. No pairing code, no four-cell card mirror. Round 40: not built: needs a relay or pairing service (new server routes) and sends chat off the device. |
| 77 Computer use | Missing | read (grep) | none | No computer-use code or desktop-access grant found (grep). Round 40: not built: desktop control needs the Rust host. |
| 78 Team bots and shared compute | Partial | read | apps/portal/src/sections/TeamBots.tsx:45,106-111; Compute.tsx:55-57,245 | Team bots can be added to my agent; shared compute is a separate page of structured data jobs with a "Your team's share" line. Bot work is not routed through the pool, and no budget shows on the bot. Round 40: left as is: routing bot work through the pool and a per-bot budget need portal routes that do not exist. |
| 79 Joint run across teams | Shipped | read (shallow) | apps/portal/src/sections/JointRuns.tsx:33,112,171-175 | Propose who pays, approve, reconcile, cancel. Button reads "Propose who pays" (vision "Start joint run"). Live progress display not checked. |

## Counts (39 flows)

- Shipped: 24 (41, 42, 44, 45, 46, 51, 52, 54, 58, 59, 61 to 73, 79)
- Partial: 13 (43, 47, 48, 49, 50, 53, 55, 56, 57, 60, 74, 75, 78)
- Missing: 2 (76, 77)
- Not checked: 0 rows. Shallow reads: 13 rows (51, 52, 57, 61, 62, 66, 67, 71, 72, 73, 79 and parts of others), so "Shipped" there still means "main controls found".
- Against agent-trust.md: I confirm 74, 76, 77 as Partial/Missing, move 75 from Missing to Partial, and found files for 64, 65 (agent-trust said Partial) that do behave; 54, 57, 59 differ as noted.

## Visual mismatches

I did not compare CSS (colour, size, spacing, radius) for any flow. No visual mismatch is verified. Visible differences found from the code:

- Bot Studio tab strip: no Memory tab (BotStudio.tsx:192-196 vs vision flow 47).
- Fleet: missing Next run column and different state chips (Fleet.tsx:20-27).
- Mail: no Inbox / Answers / Held tabs (MailView.tsx:33-71).
- History: no Removed / Added diff cards, no Undo button (History.tsx:70-95).
- Connected agents: no Codex / Cursor tabs, no per-agent detail (Agents.tsx:36-56).
- Labels: "Restored." vs "Restored as a new version…" (History.tsx:94); "Run now" vs "Run again" (App.tsx:255); "Ignore" vs "Delete" (MailView.tsx:89).

## Components these flows need that ui/kit does not export

Checked by grep of `export` in ui/kit/src. Kit has Tabs, Table, Pill, Sheet, Segmented, Toggle, Avatar, BotAvatar, Stepper, Toast. It does not export:
- Code block with copy (settings Agents.tsx uses `Code` from ui/shell common/ui)
- ConfirmDialog (also in shell common/ui; apps/agent has its own `Confirm`)
- Key/value list, diff cards (Removed / Added), step-trace list, timeline, heat grid, chip (separate from Pill)
- Details / accordion (apps/agent has its own `Advanced`)
- Four-cell approval card, risk pill and access bar named in the vision (not in kit; needed by flows 54, 59, 76, 77)
