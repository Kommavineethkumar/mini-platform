# Agent: maturity research

Scope: `apps/agent` (Mini's built-in agent).
Researched 2026-11-07. Read-only: no code, config or test was changed, and the test suites were not run.
Priority: **P0** blocks daily use or is a safety gap. **P1** expected by users of the category. **P2** delight.

## 1. Current state

### 1.1 Surface
- `apps/agent/manifest.json`: id `dev.mini.agent` 1.0.0. Views: `main` (full-page default, keepAlive), `panel` (pane or sidebar-panel, keepAlive), `run` (run inspector). Roles: desktop and server.
- Actions: `agent.ask.v1` (worker, 600 s timeout, side effect `local`; the manifest says headless runs cannot be interrupted), `agent.run.cancel.v1`, `agent.runs.list.v1`, `agent.conversations.list.v1`, `agent.widget.runs.v1`, `agent.widget.needs.v1`.
- Widgets: "Agent runs" and "Needs you". Intents: `ask.agent`, `share.url`, `share.text` (all to the panel).
- Capabilities: `model`, `actions.invoke` with `as: "agent"` (acts under the person's mode and rules), `storage.kv`, `shell.sidebar`, `notify`, `shell.views`, `activity.read`.
- Settings: `defaultMode` (ask), `defaultModel`, `maxSteps` (25), `research` (false).

### 1.2 Loop, safety and prompt (`src/core`)
- `loop.ts` `runTurn` (about lines 86 to 341): streams the model, runs tool calls one after another, sends each through the dispatcher (`p.invoke`), waits on pending requests (`p.waitRequest`, up to 1,000 rounds), returns a "do not retry" message on denial, and stops at `maxSteps`. Research mode raises the limit to at least 50 steps.
- Errors: a model error rethrows and ends the run with status `error` (about lines 290 to 296, 336 to 340). No retry, no backoff.
- `AgentSession` (`loop.ts` from about line 362): a sent message during a run is queued and sent after the turn; Stop holds the queue.
- `prompt.ts`: system prompt lists installed apps and mode text (Ask, Full, Read). `resultForModel` returns tool output as plain text, capped at 24,000 characters. `extractSources` reads URLs from browser, search and research actions.
- `tools.ts`: tool names sanitised (`notes.create.v1` becomes `notes__create__v1`). Read mode keeps only `sideEffect: none`. The agent app never offers itself as a tool.
- `access.ts`: labels each action Allowed, Will ask or Blocked from mode and grants.
- `store.ts`: conversations, runs and recipes in `storage.kv`, with index keys.
- `launch.ts`: attachments from launch params (page, terminal, file, text) and intents. Strings are bounded; unknown kinds become text.
- `types.ts`: `Mode` (ask, full, read); `RunStatus` (running, waiting, done, stopped, error); `ModelInfo.contextWindow` is optional.

### 1.3 UI (`src/ui`)
- `controller.ts` (398 lines): `send`, queue and `removeQueued`, `stop` and `requestStop`, `setMode`, `setModel`, `setResearch`, `saveRecipe`, `applyLaunch`, `watchHandoffs`. `attachSources` offers "This page" (via `browser.read.v1`), "Terminal output", and "File" (path prompt).
- `Chat.tsx` (152), `Panel.tsx` (61), `RunView.tsx` (208: steps, access labels, sources, "Save as recipe"), `parts.tsx` (461: composer, model and mode menus, attach menu, step rows), `markdown.tsx` (81), `sidebar.ts` (66: chats and running tasks).
- Verified absent in `src/ui`: copy, regenerate, edit-and-resend and delete for messages; slash commands (`/compact`, `/clear`, `/research`).
- The panel composer placeholder says "Steer the agent" while the run is going (`Panel.tsx` line 58), but the send path queues the message until the run ends (`AgentSession.send`). The label promises steering that does not happen.
- Chat.tsx line 143 says another chat is working and new sends queue there, so only one conversation runs at a time.

### 1.4 Verified absences (grep over `apps/agent/src`)
- Compaction or trimming: none. `conv.history` is persisted in full; only step output is capped (`storable`, 8,000 characters).
- Retry or backoff: none in the loop.
- Memory, skills, hooks, plan or todo, sub-agents, checkpoints, rewind or fork: none.
- MCP client: none. Thinking or prompt-cache fields are not sent (`loop.ts` line 284 builds `req` with provider, model, system, messages, tools, maxTokens, stream only).
- Tool calls: sequential (`for (const u of uses)` with `await execTool`, about lines 316 to 327).

### 1.5 Tests (not run for this research)
- 53 cases in 6 files under `test/`: `loop.test.ts` (337 lines), `controller.test.ts` (160), `worker.test.ts` (115), `launch.test.ts`, `widgets.test.ts`, `sidebar.test.ts`.
- `test/e2e/agent.e2e.mjs` drives a mock model (`mock-model.mjs`) and keeps five screenshots in `test/e2e/out/`.

## 2. Mature references

| Product | What makes it feel mature (2025-26) | Source |
| --- | --- | --- |
| Claude desktop (Cowork) | Work is confined to folders the person connects; scheduled tasks; computer use (beta on paid plans); browser use via the built-in browser or Chrome; connectors plus local MCP servers; phone notification when a task finishes or needs input | [Cowork help](https://support.claude.com/en/articles/15520349-use-claude-cowork-on-web-desktop-and-mobile) |
| Cursor agent | Checkpoints before significant changes, restoring files but not chat; Enter queues a message while a task runs and a send during a run steers at the next tool call; `/side` for tangents; `/goal` and `/loop`; parallel agents coordinated from a Project; search of past conversations | [Cursor agent overview](https://cursor.com/docs/agent/overview) |
| Codex app (OpenAI) | Parallel agents across projects; built-in worktrees; a panel of changed files to review; scheduled automations; team skills applied across tasks. Offered inside the ChatGPT app | [openai.com/codex](https://openai.com/codex/) |
| Aside (owner's target) | Permission modes: Read only, Guard (approved folders only), Full access; a Default or Incognito browser profile per task; a working folder and model chosen per task; approvals during a task; a setting for queue or steer on follow-ups; a task can pause for input and resume on notification; a file list with previews; incognito tasks; deleting a chat keeps its files | [tasks](https://docs.aside.com/help/tasks), [developers](https://docs.aside.com/help/developers), [Ultrabrowse](https://docs.aside.com/help/ultrabrowse) |

Notes: the ChatGPT desktop help page could not be fetched, so ChatGPT is not used as a reference; the Codex page stands in. Aside's Ultrabrowse page does not say how citations are built.

What makes these feel mature:
- Scope is visible: which folders, which tabs, which mode, before the run starts.
- Follow-ups can steer a run or queue, and the person chooses.
- Changes are reversible (checkpoints, revert, rewind).
- The run can pause for a person and resume without losing state.
- Progress is visible off-screen (notifications, a changed-files panel).

## 3. Original Mini and Aside equivalents

| Feature | Original Mini (README and PARITY) | Aside | Mini today |
| --- | --- | --- | --- |
| Chat surface | mini://agent full page and side panel on one store; Markdown; @-attach tabs; search, pin, rename, delete | chat and side panel; page attached | done for chat; verified absent: @-attach, chat search, pin, rename (only suggested prompts in `Chat.tsx`) |
| Modes | Ask, Full, Read per chat; per-site first-action card; tool rules Allow, Ask, Deny | Read only, Guard, Full access; Default or Incognito profile | Ask, Full, Read; no per-site card; no per-tool rules |
| Steer and queue | steer or queue; Opt+Return flips it | steer or queue setting | queue only; label says steer |
| Compaction | auto at 75% of context; `/compact`; retry once on "context too long"; context meter | not documented | none |
| Retries | 429, 5xx, overloaded retried after 2, 6, 15 s | not documented | none |
| Extended thinking | Think, Think hard, adaptive or budget | Reasoning models in the model menu | none |
| Prompt injection | page text wrapped as untrusted; scan; escalate to Ask even in Full | not documented | none (PARITY H7) |
| Memory | `memory.md`; remember, forget, recall; remembered tasks for 30 or 90 days | memory with review and retention | none |
| Skills | SKILL.md files; `/name` runs a skill | not documented | none |
| Plan and sub-agents | `todo` checklist; `delegate` in a clean context | not documented | none |
| Files | list, find, search, read (PDF, Word, XLSX), write, edit, move; checkpoints and Revert | task folders; file list with preview | editor and terminal read or write only |
| Shell | `run_command` under sandbox-exec; interactive sessions | CLI | none (terminal app shows output) |
| Rewind and fork | rewind to a turn (undoes file changes); fork | not documented | none |
| Research | up to 120 steps; cited Markdown report | Ultrabrowse for citations | prompt-only; step limit 50 |
| Routines and watchers | routines, watchers, playbooks | routines | none in this app (recipes app) |
| Concurrency | up to 3 tasks, mini://tasks | parallel tasks not documented | one running chat |
| MCP | client and server | MCP server | server only (`mini-mcp`); no client |
| Pause and wait | `wait_for_user` with Done and Cancel | a task pauses for input | pauses in Requests only |
| Activity | mini://activity, JSON export | not documented | Run inspector; Activity page in shell |
| Budgets | `/budget` per task | spending limits not documented | none |

## 4. Gap list

| # | Gap | Why it matters | Pri | Size | Acceptance criterion | Host or contract dependency |
| --- | --- | --- | --- | --- | --- | --- |
| G1 | No prompt-injection guard | Page and tool text reach the model as plain text; in Full mode an injected page can drive external actions | P0 | M | Tool results arrive wrapped as untrusted data with the source; a fixture page with an injection string flags the run and drops it to Ask for the rest of the run (new case in `loop.test.ts`) | Browser flag (browser G3); mode downgrade (CR A4; confirm status). PARITY_PLAN Wave 7C owns this as the agent half of PAR2 (untrusted wrapping, mode downgrade, sensitive buttons) |
| G2 | No context compaction | Long chats grow without limit and fail with a model error; no recovery | P0 | M | With a fixture at 75% of `contextWindow`, the loop summarises and continues; `/compact` triggers it; a "context too long" error compacts and retries once | `ModelInfo.contextWindow` exists (optional); summary via `mini.model.complete`. In progress in the working tree: untracked `crates/mini-caps/src/model/context.rs` (window table, compaction at 75%). PARITY_PLAN Wave 6A (PAR8, H17) owns `crates/mini-caps/src/model/**`, so coordinate with that lane before adding app-side compaction |
| G3 | No retries on model errors | A 429 or "overloaded" response ends the run | P1 | S | A fake model returning 429 twice then success completes the run; waits 2 s, 6 s, 15 s (fake clock) | Host retry is in progress: untracked `crates/mini-caps/src/model/retry.rs` (PAR8: 2, 6, 15 s). Do not duplicate it in the app loop; the app test should cover only the surfaced error state. Wave 6A |
| G4 | Steer label without steering | The composer says "Steer" but a send waits for the run to end | P1 | S | A message sent during a run is appended as user content before the next model request (loop test); until built, the label reads "Queue" | none |
| G5 | One running chat at a time | Blocks work in a second chat (PARITY H3) | P1 | M | Two conversations run at once with separate Stop buttons; the limit is a setting, default 3 | none; per-conversation state in the controller |
| G6 | No message copy, regenerate or edit | Basic expectation of any chat UI | P1 | S | Each assistant message has Copy; the last user message has Edit and resend; Regenerate reruns the last turn | none |
| G7 | No memory | Remembers preferences across chats (original H9; Claude and ChatGPT memory) | P1 | M | `agent.memory.remember`, `forget` and `recall` actions; memory is listed and editable in settings; it is added to the system prompt; Forget removes it from the next prompt | kv only; the Agent's own actions |
| G8 | No plan checklist | Shows multi-step progress (original `todo`; Claude todo) | P1 | S | `agent.plan.set` stores a list shown above the composer and updated each step | none |
| G9 | No file or workspace tools for the Agent | Coding and document work needs list, search, read and edit | P1 | M | The Agent lists, searches and edits files in the workspace folder; each write is checkpointed and revertible from the run | `host.fs` cap for the Agent (install review); decision on a Files app (PARITY decision 3) |
| G10 | No MCP client | External tools (mail, chat, docs) are out of reach (original H25) | P1 (PARITY P0) | L | An `mcp.json` server's tools appear as actions with side effect `external` and ask on use | core: mini-mcp client (PAR7) |
| G11 | No @-attach of tabs or files | Context choice is core to chat (original H1; Aside page attach) | P1 | S-M | The @ menu lists open tabs from `browser.tabs.list.v1` and attaches one with `browser.read.v1`; "All open tabs" is available | none |
| G12 | Pause for the person not available to the Agent | Sign-in and captcha stop tasks (original `wait_for_user`; Aside pause) | P1 | M | The Agent calls `agent.wait_for_user`; the run shows Done and Cancel; Done resumes the same run with the result | Requests mechanism exists in the host |
| G13 | No rewind or fork | Undo a bad run (original H15; Cursor restore) | P2 | M | "Fork from here" copies history up to a message into a new chat | Pairs with G9 checkpoints |
| G14 | Tool calls run one at a time | Slow research and reads | P2 | S | Consecutive uses with `sideEffect: none` run concurrently (timing test) | none |
| G15 | No thinking control, no prompt caching | Quality and cost (original H18) | P2 | M | The composer offers Off, On and Hard; the request carries the field; cached tokens show in run usage | core: mini-caps `model/complete` (PAR15) |
| G16 | Research mode is prompt-only | No cited report or source list (original H21; Aside Ultrabrowse) | P2 | M | Research mode produces a report whose citations match captured page text | Needs source capture (browser) |
| G17 | No skills or hooks | Repeatable workflows (original H10, H20) | P2 | M | `/name` runs a SKILL.md from the profile folder | Manifest `skills` path (contract change) |
| G18 | No per-run token budget | Cost control (original H17; Aside budgets) | P2 | S | `/budget 200k` pauses the run and asks; `run.tokens` already tracks usage | none |
| G19 | No per-tool rules | Allow, Ask or Deny per tool (original README) | P2 | S | Settings list tools with a rule; Deny wins; Allow never asks | Host rules exist (`dispatch.rs`); UI only |
| G20 | No model speed or effort choice | Aside has a speed choice per task | P2 | S | The model menu shows speed or reasoning tier when the provider reports it | Model metadata |

## 5. Quick wins (each under a day)
1. Copy and Regenerate buttons on assistant messages (`parts.tsx`, `controller.send`). Closes G6 in part.
2. Fix the composer label (G4) now: "Queue the next message" until steering exists.
3. Retry wrapper around `p.complete` with 2, 6 and 15 s waits (G3); test with a fake clock.
4. Drain queued user messages at the top of the `for (;;)` loop in `loop.ts`. This makes sends steer the next step (G4).
5. Wrap `resultForModel` output as `<untrusted source="...">` with one system line saying it is data (G1, first half).
6. Run consecutive read-only tool uses with `Promise.all` (G14).
7. Slash commands `/clear` (new chat in the same project) and `/research` (toggles the existing setting) in the composer.
8. Context meter from `run.tokens` against `contextWindow`, without compaction yet (G2, first half).

## 6. Open questions for the owner
1. Memory (G7): global or per workspace? What may be stored, for how long, and may the Agent write it without asking?
2. Modes: keep Ask, Full, Read, or adopt Aside's Read only, Guard and Full access? Does Guard (approved folders) fit file tools?
3. Files and shell (G9): a first-party Files app with checkpoints and sandboxed commands, or none in v1 (PARITY decision 3)?
4. MCP client (G10): in v1? PARITY ranks it P0; it is P1 here, since the Agent works without it.
5. Concurrency (G5): how many chats run at once, and may two runs share tabs?
6. Research (G16): stay prompt-only, or build a cited-report flow?
7. Chat storage: keep chats as plaintext in `storage.kv` (PARITY decision 9)?
8. Queue or steer by default (G4)? Aside exposes this as a setting.
9. Ask as the default: should `local` writes from the editor and notes ask in Ask mode, as they do now?
