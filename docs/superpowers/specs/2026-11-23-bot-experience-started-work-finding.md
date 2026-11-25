# Finding: what a bot's run starts elsewhere, and what the engine records about it

Read-only investigation, 2026-11-23. Paths are under `apps/agent/src/` unless stated. "Inferred" marks anything not read directly in code. Line numbers are from the worktree at the time of reading.

## Summary table

| Kind | Started by | Record and where | States | Own conversation? | Outlives the turn? | Link back | Shown today |
|---|---|---|---|---|---|---|---|
| Sync subagent (`delegate`) | `execDelegate` (loop.ts:1864), `runSubAgent` (1749) | Parent `Step` (`virtual:"delegate"`, `subRunId`, `subRole`, `subBotId/Title`) plus child `Run` at `run:<id>` | Step: running/ok/waiting/denied/error/stopped. Run: running/waiting/interrupted/done/stopped/error | No. Run only. Its conversation id is a transient `sub_…` that is never saved | No. The parent awaits it | Child `Run.parentRunId`, `parentStepId`, `rootConversationId` | `SubagentCard` in the transcript. Not in Tasks or the chat list |
| Fanout (`delegate_parallel`) | `execDelegateParallel` (loop.ts:~1969) | Parent `Step.children[]` (`FanoutChild`) plus child Runs | `FanoutChild.status` = RunStatus | No | No | Same as above | `FanoutChildCard` (parts.tsx:300) |
| Handoff to a bot, in-loop (`handoff_to_bot`) | `execHandoff` (loop.ts:1932) | Same as delegate, `virtual:"handoff"`, `triggerSource:"handoff:<convId or runId>"`, `handoffDepth` | Same | No. The target bot's own conversation is not touched | No. Synchronous | Child `parentRunId`. `triggerSource` carries only the starter's chat id | `SubagentCard` with bot face and name |
| Async child (`delegate` with `mode:"async"`) | `ChildJobs.start` (child-jobs.ts:26), loop.ts:1924 | `Run.childJobs[]` (`ChildJob`) on the parent. Also the `delegate` step, plus the child Run | `running`, `done`, `stopped`, `error` | No | Not past the parent run. `settle` holds the parent open (child-jobs.ts:149, loop.ts:2794) | `ChildJob.parentRunId` and the child Run's `parentRunId` | `SubagentCard` plus `ChildJobCards` (parts.tsx:649, in the Inspector Run tab only) |
| Task-graph node | Person clicks Run in the UI (`controller.runTaskGraph`, controller.ts:2635). Proposed by the loop's `submit_task_graph` (loop.ts:1685) | `task-graph:<id>` (`K_GRAPH`). Each node also runs as a `ChildJob` on the finished owner run | `pending`, `running`, `done`, `error`, `stopped`, `interrupted`, `awaiting_decision`, `approved`, `rejected`, `skipped` | No. Run only (`GraphNode.runId`) | Yes, but only after the owner run ended, and only while a window runs it | `TaskGraph.fromRunId`, plus `Conversation.activeGraphId` going the other way. No conversation id on the graph | `TaskGraphCard` (Plan tab). No link to a node's run |
| Background process (`bash_background`) | Tool call, `bgStart` | `Run.bgTasks[]` (`BgTask`) | `running`, `exited`, `killed`, `timed_out`, `lost` | No. It is a process | Yes. Nothing waits for it at turn end | `BgTask.runId` | Inspector "Background tasks" only |
| Child worktree | `delegate` with `isolation:"worktree"` (child-worktree.ts) | No structured record. A text line "Worktree retained: <branch> at <path>" is prepended to the report | None | No | The worktree can stay on disk | None | Appears only inside report text |
| Subtask for another bot (`task_assign`) | `execAssign` (loop.ts:1500-1538) | Portal board task, created by `p.work.subtask`. The parent step holds `output` = the made task | `WorkTask.work.state`: queued, claimed, running, waiting_owner, done, failed | Yes, later. The assignee gets a task chat `work_<botId>_<taskId>` (`workChat`, work.ts:480-496) | Yes. It is another bot's work on a remote board | Task `parentId` (task to task). The assigning step has `output` with the new task id. Nothing from the task to the starting run | Work page (WorkView), by assignee. The assign step renders as a generic step |
| Work-board task given to a bot | Portal queue, `runTask` (work-run.ts), worker.ts:1479 | Portal `WorkTask`. Runs have `Run.work.taskId`, `triggerSource:"task:<id>"` | Same WorkState | Yes. The task chat, listed as an ordinary chat (store.ts:622: not as a bot) | Yes | `Run.work.taskId`, task `assignedBy` (an address, not a run) | Work page; the task chat in the chat list |
| Rule-based handoff, headless | `runHandoffs` (worker.ts:~705-770), after a worker bot turn | Target bot's top-level Run in the target's own conversation. Source `BotRunEntry.handoffs[]` in `bot-runs:<convId>` | RunStatus | Yes. It is the target bot's own conversation | Yes. A separate run, but awaited inside the same worker call | Target Run: `triggerSource:"handoff:<sourceBotId>"`, `handoffDepth`, `handoffChain`. Source ledger entry gives target `runId`. No source run id on the target Run | Tasks page (top-level run). Bot Studio ledger |
| `agent.delegate.v1` worker action | An external caller, or a bot's tool call (inferred) | Child Run with `parentRunId = ctx.task`, `parentStepId:""`, no `rootConversationId` (worker.ts:823-854) | RunStatus | No | No | `parentRunId` only | Not found in the UI |

## Q1. What a bot's run can start that runs outside its own turn

1. **Subagents.** `delegate`, `delegate_parallel` and `handoff_to_bot` are loop-local virtual tools. They are offered from `virtualBase` (loop.ts:1169): `delegate` while child depth is under 2, `fanout` for a top-level run with two or more read actions, `handoff` when `handoffAllowed` (loop.ts:1161: under `MAX_HANDOFF_DEPTH`=3, virtual.ts:55, and the chat is a bot or another bot exists).
2. **Async children.** `delegate` with `mode:"async"` goes through `childJobs.start` (loop.ts:1923-1925). Limits: depth under 2 and at most 4 per root run (child-jobs.ts:27-30). The `agent_status`, `agent_wait`, `agent_cancel` and `agent_send` tools control them (child-jobs.ts:130).
3. **Task graph.** The loop only records a graph (`submit_task_graph`, loop.ts:1686, and `conv.activeGraphId`). It does not run it. The UI runs it (controller.ts:2635).
4. **Background processes** (`bash_background`, bg-tasks.ts:8).
5. **Child worktrees** (child-worktree.ts) as an option on `delegate`.
6. **`task_assign`.** Offered only when `opts.work && conv.botMayAssign && p.work` (loop.ts:1169, 1706). So only a run inside a task chat can assign. An ordinary bot chat cannot.
7. **Work-board tasks assigned to a bot** (work-run.ts, worker.ts:1479, 1620).
8. **Rule-based handoffs** (worker.ts:641, `evaluateBotHandoffs`). They run only after a headless worker turn. A UI chat turn does not run them (inferred: `runHandoffs` is called only in worker.ts).
9. **Triggers, schedules and heartbeats** start runs in the bot's own conversation, not elsewhere. They are out of scope.

**Gating.** A bot's `botAllowedActions` does not gate starting any of these. `scopeAllowed` (loop.ts:284) and `intersectActions` (loop.ts:289) filter only real `ActionInfo` actions. `gate.ts` has no allowlist check. `prepareToolCall` (loop.ts:2202) applies the run mode (`ask` prompts "Start a sub-agent?", loop.ts:332-339) and the permission rules. Allowlist and role limits apply to what the child may do: `allowed: intersectActions(…botAllowed(target)…)` (loop.ts:1916, 1957). Other gates are the bot target check in `loadBot` (loop.ts:1828, no self-handoff, target must be a bot), the depth limits, and `botMayAssign` plus `MAX_SUBTASK_DEPTH`=3 (work.ts:440) for assign. A task chat or mail chat is held to `ask` mode (loop.ts:447).

## Q2. The record each kind leaves

- **Child Run** (all subagent kinds). `run:<id>` (`K.run`, store.ts:202). Fields: `id`, `title`, `status`, `startedAt`, `endedAt`, `error`, `tokens`, `steps`, `parentRunId`, `parentStepId` (loop.ts:835), `rootConversationId` (loop.ts:836, types.ts:271-277), `handoffDepth`, `triggerSource`. The result is the report text. The parent keeps `Run.deliveries[]` (types.ts:711: `stepId`, `subRunId`, `botId`, `status`, `state` delivered/acknowledged/disposed, `summary` ≤300 chars, `at`; the parent keeps the last 50, loop.ts:1742).
  - **Link back:** child to parent through `parentRunId`/`parentStepId`/`rootConversationId`. Parent to child through `Step.subRunId` and `Step.children[].subRunId`, plus `deliveries[]`.
  - **Missing:** the starting bot's id. `rootConversationId` is the bot's chat id when the parent is a bot chat, so it is recoverable (inferred from `parent.conversationId = host.rootConversationId`, subagents.ts:172). On a child of a child it is still the root chat. `Step.subBotId` names the *target* bot, not the starter.
- **Step** (types.ts:113ff): `status` (running/ok/waiting/denied/error/stopped), `summary` (live progress line from `childProgressLine`), `startedAt`, `endedAt`, `subRole`, `subBotId`, `subBotTitle`, `tokens`, `error`.
- **ChildJob** (types.ts:1520): `id`, `parentRunId`, `runId` (empty until the child's run starts), `state`, `startedAt`, `endedAt`, `resultRef`, `delivered`, `ownerDeadlineAt`. It has no title. The title is on the `delegate` step, which is not linked from the job by id (inferred: it is found through `runId` = `step.subRunId`).
- **TaskGraph** (task-graph.ts:47-86): per node `id`, `title`, `kind`, `status`, `childJobId`, `runId`, `result` (≤4000 chars), `error`, `startedAt`, `endedAt`, `attempts`. Graph: `fromRunId`. Stored under `task-graph:<id>` (task-graph.ts:26).
- **BgTask** (bg-tasks.ts:4): `taskId`, `runId`, `command`, `state`, `exitCode`, `tail`. No timestamps.
- **WorkTask** (work.ts:406-437): `id`, `title`, `notes`, `assignee`, `assignedBy`, `parentId`, `work.{state, wait, claimedAt, error, errorCode}`. Errors are one of `bot_missing`, `circuit_open`, `not_started`, `run_failed`, `run_stopped`, `declined`, `host_gave_up`, `not_accepted`, `report_expired`. It lives on the portal, not in the local store.
- **Handoff, headless:** `HandoffOutcome` (worker.ts:218) is returned and also written to the source's `BotRunEntry.handoffs[]` (worker.ts:648-653, types.ts:1475). It has `targetBotId`, `runId`, `status`. The target Run is an ordinary top-level run.

**One-directional links.**
- Task-graph node to run (`runId`) is stored, but the graph has only `fromRunId` and no conversation id. The conversation points at the graph through `activeGraphId`, and a conversation has one *active* graph only.
- `task_assign`: the starting run's step holds the new task (`step.output = storable(made)`, loop.ts:1533). The task holds `parentId` (a task) and `assignedBy` (a bot address). Nothing stores the starting run or conversation id on the task.
- Headless handoff: source ledger to target `runId`. The target Run has only the source bot id in `triggerSource` and no source run id.
- Child worktree: no record at all.
- `ChildJob` has no title.

## Q3. Is a started piece a conversation of its own?

- **Subagent, fanout, in-loop handoff, async child, task-graph node: no.** The child's `Conversation` object is created in memory only (`newId("sub")`, loop.ts:778) and `saveConv` returns early for it (loop.ts:962, "a sub-agent's conversation is only its own memory"). Only the Run is kept. These runs are **not in the run index** (`saveRun(run, !isSub && !ephemeral)`, loop.ts:940). They are registered only under the root chat's registry (`conv-runs:<digest>`, `runRegistryKey` store.ts:373, `runOwner` store.ts:379), which is private. So they appear in no chat list and not on the Tasks page. The Tasks page lists top-level runs only (`!r.parentRunId`, controller.ts:3893). They are reachable only by run id, through "Open trace" (the run pane).
- **Opened Run view:** `RunView` has an "Open chat" button to `run.conversationId` (RunView.tsx:254). For a subagent run this is the transient `sub_…` id, which has no stored chat. This is probably a dead link (inferred: `getConversation` of a never-saved id).
- **Task chat (`work_<botId>_<taskId>`):** a real stored conversation with `workOf` set. It is listed as an ordinary chat and never as a bot (store.ts:622, types.ts:522). The UI never reads `workOf` (grep of `ui/` finds none).
- **Headless handoff target:** the target bot's own conversation, a full chat.
- **Background process, worktree:** neither.

## Q4. Does it outlive the turn?

- **Sync delegate, fanout, handoff:** no. They are awaited inside the tool call (loop.ts:1925 `return start()`).
- **Async children:** the child can start while the parent carries on, but the parent run does not finish until they are done or stopped. Before finishing, the loop calls `settleChildren` (loop.ts:2794-2797). `settle` (child-jobs.ts:149-169) waits while the parent's own limits allow. When stopping it cancels the children, waits 30 s, and records the rest as `stopped`. So **"idle turn with a delegated child still running" cannot happen** for any in-loop kind. While work runs, the parent run is `running`. The Run status is itself the truth for these. A worker deadline also cuts children: they are persisted `stopped` (child-jobs.ts:156-160).
- **Does outlive the turn:** background processes (no wait; loop.ts:2632 only polls them during the run), task-graph runs (they refuse to start while the owner is running, task-graph.ts:268-270, and start from the UI), Work-board tasks, and headless handoffs (separate runs, though awaited inside the worker call).
- So "idle but work running elsewhere" is real only for those four. Async children and subagents mean "this chat's run is running".

## Q5. How a view computes everything conversation X has running or finished elsewhere

Nothing indexes by parent. The pieces that exist:

1. **Start from the conversation's top-level runs:** `conv.items` where `kind:"run"` (types.ts:377; also `branches[].items`), or `ConversationSummary.lastRunId`. Load each with `controller.loadRun(id)` (controller.ts:3880) or `store.getRun`.
2. **From each Run, read the children:**
   - `steps[].subRunId` and `steps[].children[].subRunId` (the same walk the store does, `childRunIds`, store.ts:670);
   - `childJobs[]`, `deliveries[]` and `bgTasks[]`;
   - `conv.activeGraphId` then `loadGraph` (note: `loadGraph` rewrites stale `running` nodes to `interrupted` on read, task-graph.ts:157-168).
3. **Live state, in this window:** `UiState.runs[runId]` is filled by every `run` event (controller.ts:4158), including child runs, because the child platform re-emits to the parent's emitter (subagents.ts:~138). That is a live subscription with no polling. `controller.loadRun` returns a cached run still marked `running` without refetching (controller.ts:3880-3882).
4. **Not live in this window:** runs by other processes (the worker, another window). `RunView` polls `store.getRun` every 1 s while the run is live (RunView.tsx:170-205). The Work page reloads on `portal.invalidate` and `portal.resync` events (controllerWork.ts:87-93). Headless handoffs need `store.listRuns()` filtered by `triggerSource === "handoff:<botId>"` or the ledger `bot-runs:<convId>`.
5. **Cost:** step 2 is a walk over the bot's runs (proportional to the runs shown, not to all runs). The global run index (`runs`, capped at `MAX_INDEX` 500, store.ts:440) holds `RunSummary.parentRunId`, but sub-runs are never in it, so it cannot answer "children of X". A scan of all runs would find no child runs.
6. **Existing keyed lists:** `conv-runs:<digest>` (per root chat, includes sub-runs, private: `registeredRuns`, store.ts:~1650; only `chatFiles` exposes run ids), `bot-runs:<convId>` (ledger, headless only), `task-graph:<id>`. There is no public "children by root chat" read.

## Q6. Truthfulness

- **Failed:** Run `status:"error"` with `error`; Step `error`; ChildJob `error`; graph node `error` plus text (`NODE_OF_JOB`, task-graph.ts:258); FanoutChild `error`.
- **Cancelled by a person:** Run `stopped`, ChildJob `stopped`, node `stopped`. Parent `stopped` cancels children through `ChildControl`, and Step goes `stopped` (loop.ts:1808; subagents.ts onControl).
- **Interrupted (process died):** the owner is resumed from `resume.ts`, which scans the *global index* only (resume.ts:297-325), so only top-level runs. On resume the loop marks the parent's running steps `stopped` ("Interrupted before its result was recorded", loop.ts:855-861) and `childJobs` `stopped` (loop.ts:867). `getRun` also marks a worker's `childJobs` `stopped` when the owner heartbeat is over 30 s old or `ownerDeadlineAt` has passed (store.ts:2161-2178).
- **Parent ended while child "runs":** cannot happen for in-loop children (Q4).
- **Missing record:** `getRun` returns `undefined`. `SubagentCard` falls back to `Step.status` (parts.tsx:267, `sub?.status ?? SUB_STATUS[step.status]`). A background task whose process is gone is `lost`. A graph node of a closed window becomes `interrupted`. Work tasks can be `failed` with `errorCode`.
- **Where stale "running" can be shown today:**
  1. A **child Run record** stays `status:"running"` forever if its process died. Sub-runs get no `resume` heartbeat (`ExecutionCheckpoint` is created only when `!isSub`, loop.ts:979), so `getRun` cannot age them. Nothing in `resume.ts` reconciles them (no `subRunId` or `parentRunId` use there; the grep returned none). `SubagentCard` prefers the child Run's status over the step's (parts.tsx:267), so a dead child could show as running. Inferred from reading: I did not reproduce it.
  2. A cached `running` run in `UiState.runs` is never refetched by `loadRun` (controller.ts:3882).
  3. `BgTask.state` stays `running` after the run ended until something calls `refreshBg` (the Inspector does, Inspector.tsx:408; the loop does only during the run).
  4. `ConversationSummary.lastStatus === "running"` for a chat whose worker died (the avatar shows "working", bot.ts:188-191), until `resume.ts` reconciles it.
  5. `ChildJob.state:"running"` in a UI-process run with no `ownerDeadlineAt`: only loop resume repairs it.
- **Safe rule for a view (derived):** show a piece as running only if its own Run is `running`/`waiting` **and** its parent Run (via `parentRunId`) is `running`/`waiting` with a fresh `resume.heartbeatAt`, **and** the parent's step is `running`. Otherwise show "stopped, lost" or the step's last known state.

## Q7. What the UI shows today

- **`SubagentCard`** (parts.tsx:264-296): bot face (`subBotId`), `subBotTitle`, `StatusPill`, live duration, step count, tokens, the last 3 steps (all in a trace), "Cancel child" (while running or waiting, calls `requestStop(subRunId)`), and "Open trace" (`openRun`, common.tsx:32, opens a `run` pane). It is used for `delegate` and `handoff` (and any step with a `subRunId`, `stepFamily` run/model.ts:17). `FanoutChildCard` (parts.tsx:300-316) shows the same per child, with `CHILD_LABEL` (Running, Queued, Interrupted, Done, Failed, Stopped).
- **`ChildJobCards`** (parts.tsx:649): only `id · state`, "Open trace" and "Cancel child"; only in the Inspector Run tab.
- **`TaskGraphCard`:** status per node, Approve, Reject, Retry, Run, Stop. No link to a node's run (inferred from the file; no `openRun` there).
- **`task_assign` step:** a generic "other" step (run/model.ts:26). No link to the task.
- **Opened run view (`RunView`):** title, "Asked by you" or "Asked through agent.ask" (RunView.tsx:243), steps, Stop and Pause, "Open chat". **No "started by" and no parent link.** `parentRunId` is not read anywhere in the UI except `parts.tsx:525` (retry guard) and `controller.ts:3893` (Tasks filter). There is no way back to the starter, and "Open chat" is probably dead for sub-runs (Q3).
- **Tasks page:** top-level runs only. **Work page:** tasks by assignee; each bot's row, loaded from the portal queue (team workspaces only; a personal workspace shows no tasks, controllerWork.ts:100-110).

## Q8. Gaps (what the records cannot support without editing the engine)

Items marked **engine** need an edit to `subagents.ts`, `loop.ts`, `tools.ts` or non-bot `types.ts`, which is not allowed. Items marked **UI-side** can be done without them.

1. **No stored link from a graph or task to the starting conversation (engine).** Add `conversationId` to `TaskGraph` (task-graph.ts, `parseGraph`, called at loop.ts:1685). It would let a bot's view list graphs beyond the single `activeGraphId`. *UI-side workaround that does not fake state:* use `activeGraphId` only, and say there is one plan.
2. **No sub-run liveness (engine).** In `loop.ts` `startRun`/the `ExecutionCheckpoint` creation (loop.ts:979), give a sub-run a heartbeat (`resume.heartbeatAt`), or have the parent's `finish`/resume path write a terminal status onto each child run it started (loop.ts:855-867, `resume.ts`). This would make "running" for a child checkable from its own record. *UI-side:* use the derived rule in Q6 (parent live and step running).
3. **No public "children of conversation X" read (engine/store, outside the forbidden files but `types.ts`/`loop.ts` do not need to change).** `AgentStore.registeredRuns` (store.ts:~1650) is private. Making it public (or adding `listChildRuns(rootConversationId)`) is a `store.ts` change and avoids walking every run. `store.ts` is not in the forbidden list, so this one is allowed.
4. **Child run is not openable as a chat.** The sub-run's `conversationId` is a transient `sub_…`. To open it as a chat, `loop.ts` (line 962, `saveConv`) would have to save it, or the UI needs a read-only transcript made from `Run.steps`/`segments` (UI-side: the run pane already is that). Do not point "Open chat" at it.
5. **No starting-bot id on the child Run (engine, minor).** `rootConversationId` is the bot's chat for a first-level child, so the starter is recoverable. `ChildJob` and `GraphNode` have no title or starter. Add `title` to `ChildJob` (child-jobs.ts:32, `ChildJob` in types.ts:1520) to name an async child without finding its step.
6. **`task_assign` leaves no structured link (engine).** The task id is only in `step.output` (loop.ts:1533, shape from `p.work.subtask`) and the text of the result. The assigning run id is not stored on the task. Fix: pass `{ runId, conversationId }` into `p.work.subtask` (loop.ts:1533) and keep them on the task. This is also why `task_assign` can only be offered inside task chats today (loop.ts:1169): an ordinary bot conversation cannot assign.
7. **Headless handoff target has no source run id (engine/worker).** `worker.ts:757` passes `triggerSource:"handoff:<sourceBotId>"` only. Add the source run id to the target Run (`Run.handoffFrom?: {runId}` in `types.ts`, set in loop.ts:835-848). `worker.ts` is not in the forbidden list; `types.ts` and `loop.ts` are. Until then the reverse link needs a scan of the source's ledger.
8. **Child worktree has no record (engine).** `finish()` (child-worktree.ts:80-83) returns text only. A `Step.worktree?: {branch, path}` field set in `runSubAgent` (loop.ts:~1779) would let a view say the worktree is retained. `child-worktree.ts` itself is not on the forbidden list.
9. **Background-process state is stale after the run ends.** A view must call `refreshBg` itself (UI-side, as the Inspector does). No engine change is needed, but the process has no start or end timestamp on `BgTask`.
10. **Rule-based handoffs run only in the worker (verified for `runHandoffs`; the claim that UI turns never trigger them is inferred).** A UI-only bot chat will therefore never show them.

## Checks left undone

Nothing was run: no tests, no linter, no app. The stale-"running" paths in Q6 are read from the code, not reproduced. Not verified: whether the eviction of old indexed runs (store.ts:440) also removes their sub-run records (the comment says only finished top-level records go); the exact `p.work.subtask` return shape (inferred as a `WorkTask`); the exact `virtualActionId` string for `task_assign`.
