# Agent harnesses in Mini

Mini can run a turn through its built-in loop or through an external agent it starts. This page says what each is, what Mini does for it, and how to add your own.

This is the other direction from [EXTERNAL_AGENTS.md](EXTERNAL_AGENTS.md): there an agent calls into Mini over MCP; here Mini starts an agent and drives it.

## The harnesses

| Harness | Where it lives | Session kept between turns | Tool calls and plan shown | Asks before acting |
| --- | --- | --- | --- | --- |
| Built-in loop | `apps/agent/src/core/loop.ts` | yes (its own history) | yes | yes |
| ACP agent | `crates/mini-host/src/acp_turn.rs` | yes | yes | yes |
| Claude Code | `crates/mini-host/src/claude_runtime.rs` | yes | yes | yes, before each of its tool calls |
| Codex | `crates/mini-host/src/codex_runtime.rs` | yes | yes | yes, when it wants to go beyond its sandbox (read-only, or in a project folder that folder) |
| Pi | `crates/mini-host/src/pi_runtime.rs` | yes | nothing to show: it runs without tools | nothing to ask: it runs without tools |

The four external ones share one kept session (`Session` in `acp_turn.rs`, kept by `acp_session.rs`), one turn clock, and one way of putting a request in front of the person. Each protocol module only says how to open the process, send a prompt, and read one frame.

Pi's RPC mode has no way to ask before it uses a tool, so Mini starts it with `--no-tools`. It is also started without the person's extensions and without a session file, both for a turn and for the model check, so the models the check lists are the ones a turn can reach.

The host decides which protocol a registered runtime speaks in one place, `Registration::protocol()` in `crates/mini-host/src/acp_registration.rs`:

- `claude` with no arguments: Claude Code's stream-json.
- arguments containing `--mode rpc`: Pi's RPC mode.
- first argument `app-server`: Codex's app server.
- anything else: ACP.

## Adding your own harness

Make it speak ACP over standard input and output, then register its command. Nothing in Mini has to change, and it gets everything in the ACP row above.

Register it in Settings → Models, or with `POST /api/v1/models/acp` and a body of `name`, `command`, `args` and `allowTurns`. Turns are refused until `allowTurns` is true. `POST /api/v1/models/acp/{id}/check` starts it once and reports its models and whether it offers sign-in. When the runtime reports quota, the answer carries it in `status.usage`, and `status.usageAt` (ms) says when that reading was taken. `?quiet=1` is for a refresh nobody asked for (Settings → Models uses it to keep the quota current): a failed check is answered but not recorded on the registration.

### What Mini sends

| Method | When | Notes |
| --- | --- | --- |
| `initialize` | once per process | `protocolVersion` 1, empty `clientCapabilities`. Any other version in the reply ends the turn. |
| `session/new` | once per process | `cwd` is an empty temporary directory, or the chat's project folder. `mcpServers` is empty. |
| `session/set_config_option` or `session/set_model` | when a model other than `default` is chosen | The config option whose `category` is `model` is used if the session offers one, otherwise `set_model`. |
| `session/prompt` | every turn | One text block. |
| `session/cancel` | when the person stops the turn | The agent then has 10 seconds to end its turn before its process is ended. A stop while the agent still starts ends it at once. |

### What Mini reads

- `session/update` with `agent_message_chunk` (the reply), `agent_thought_chunk` (thinking), `tool_call` and `tool_call_update` (shown as steps of the run), and `plan` (shown as the run's plan, first 50 entries).
- `session/request_permission`: shown to the person as a request, with up to 8 of the offered choices and a card built from the agent's title (see [When an agent asks](#when-an-agent-asks)). The answer picks `allow_once`, `allow_always` or `reject_once` from what was offered. If nobody answers, the outcome is `cancelled`. Time spent waiting for the person does not count against the turn. The card goes away without an answer when the agent stops waiting for one: it takes the request back (`$/cancel_request`), answers the prompt, or exits.
- A line that is not a JSON object is skipped, so a notice printed on standard output does no harm. The words after a `tool_call` start a new paragraph of the reply.
- Any other request from the agent (file system, terminal) gets error `-32601`. Mini advertises no client capabilities, so a well-behaved agent does not send them.

### Limits

- A turn may take 180 seconds, or 30 minutes in a project folder, not counting time waiting for the person. An agent gets 180 seconds to start, in a project folder too. The person can stop it at any time.
- A runtime may write 16 MB in one turn, or 160 MB in a project folder.
- These limits and the two below apply to all four kinds of external agent, not only ACP.
- An agent is kept for 10 minutes after its last turn. At most 4 are kept; past that the one that has waited longest is ended.

### What "kept" means for your harness

On the next turn of the same conversation, a kept agent is sent only what the person added since its last reply. It is expected to remember the rest. What it wrote between the turns is read and left out, and a question it asked then is refused: it belongs to no turn.

If the conversation no longer matches what the agent was sent (an earlier message was edited or removed, or the model, the registration or the project folder changed), Mini ends that process, starts a new one, and sends the whole conversation as text.

## In a project folder

A chat can be given one project folder, so the agent builds a full app there ([design/advanced-apps.md](design/advanced-apps.md)). Without one, everything on this page is as it was.

**Choosing it.** In the Agent, pick Claude Code or Codex as the model, then Add › Project folder…. The choice belongs to the chat, shows as a chip in the message box, and is taken back there. Make the project first with `mini app new <name> --stack react-python` or `react-node`, or ask Mini's own agent to start one. The code is `apps/agent/src/core/project-folder.ts`.

**What the host checks.** `model/complete` takes `project: { folder, edit }` from the Agent app only, for an agent Mini starts only. `folder` is a name, never a path: a folder directly inside the workspace folder, by the name rule of `mini app new`. A link is refused, wherever it leads (`roots::project_folder`). The Agent sends it only for the person's own run in their own chat: not for a bot, a sub-agent, a dry run, or a run another app started. It leaves out `edit` when the chat is set to look only, plan or review.

**What each runtime may do with `edit`.** Everything else asks as in [When an agent asks](#when-an-agent-asks). No runtime is started in a mode that skips its questions.

| Runtime | What Mini adds | What it means | Source |
| --- | --- | --- | --- |
| Claude Code | `--allowedTools "Edit(/**)"` | Its file tools write and edit in the folder without asking. Commands, reading or writing outside it, a link that leads out of it, and its protected files (`.git`, `.claude`, `.mcp.json`) still ask. Its read-only commands (`ls`, `cat`) run there without asking, as they do in any folder it is started in | [Permissions](https://code.claude.com/docs/en/permissions.md): "Where a pattern anchors" and "Symlinks". [Permission modes](https://code.claude.com/docs/en/permission-modes.md): "Protected paths" |
| Codex | `sandboxPolicy: { type: "workspaceWrite", writableRoots: [], networkAccess: false }` on each `turn/start` | It edits files and runs commands that write only in the folder and in the computer's temporary folder, with no network. `.git` and `.codex` stay read-only. Anything more asks (`approvalPolicy: "on-request"`, as before) | [`SandboxPolicy`](https://github.com/openai/codex/blob/main/codex-rs/protocol/src/protocol.rs), [`TurnStartParams`](https://github.com/openai/codex/blob/main/codex-rs/app-server-protocol/src/protocol/v2/turn.rs), [core README](https://github.com/openai/codex/blob/main/codex-rs/core/README.md) |
| ACP agent | the folder as `cwd` | It asks, or not, by its own rules, as in any folder. Mini cannot hold it to the folder | |
| Pi | nothing: the turn is refused | It runs without tools, so it could not read the folder | |

Two choices worth knowing:

- Claude Code's `--permission-mode acceptEdits` is not used, because it also runs `rm`, `mv`, `cp` and `sed` in the folder without asking. One edit rule does not. A command that only prints into a file there (`echo hi > a.txt`) does count as an edit and runs without asking.
- Codex's thread still starts read-only and the turn widens it. A thread started with `workspace-write` makes Codex note the folder as trusted in the person's own `config.toml`, for good, and load settings and hooks from it (`thread_processor.rs` in its app server).

**What the agent is told.** `crates/mini-host/src/agent_project.rs` puts a short brief in front of the first prompt: work only here, read `AGENTS.md` and `README.md`, how to test, check, try and pack the app with the running Mini's own program, and that adding it to Mini is the person's decision. Mini writes nothing into the folder. `AGENTS.md`, and a `CLAUDE.md` that only points to it, come with the starter. Claude Code does not load them by itself here, because Mini starts it with `--safe-mode`; the brief tells it to read them.

**What was tried.** The Claude Code row was tried with the real program (2.1.358) against a stand-in for the model service on the same computer, with no account: 17 tool calls each with no rule, with this rule and with `acceptEdits`, in a folder whose path has spaces and brackets. The Codex row comes from its public source and was tried only with a stand-in for Codex. No real model has built an app this way yet.

## When an agent asks

Claude Code (`can_use_tool`), Codex (past its sandbox) and ACP agents (`session/request_permission`) ask before they act, and the person answers on an approval card the host builds (`card::harness` in `crates/mini-host/src/card.rs`).

- **The cells.** Claude Code and Codex send the call itself (tool, input, working folder), so What and Where come from it in Mini's voice ("Run: npm test", "Terminal · ~/Projects/site", "Edit app.ts", "Files · ~/Projects/site"). Where Mini only has the agent's words, as with an ACP title, the cell is marked as from the agent. Cost is "Not stated". Undo is "Can't be undone" and "Runs outside Mini's checkpoints", except for a read. The agent's own words go in the because line, quoted: Codex's reason ("Asked because it wants to go beyond its sandbox: …") or the call's description (`{agent} says: "…"`).
- **The buttons.** Don't allow, Allow once and, where a task yes would be offered at that risk and the agent offers a lasting choice, **Allow for this conversation**. Never Always: the harness has no Mini rule to write. At high risk (a command Mini can't see, a delete, a sensitive file) only Allow once and Don't allow. The card's note says who keeps the choice: "{agent} keeps this until it exits or Mini ends it (idle 10 minutes)." for Claude Code and Codex, and "This agent keeps this choice itself. Mini can end it by ending the agent." for an ACP agent.
- **A question is not a permission.** Claude Code's question form (`AskUserQuestion`) comes the same way, but a card with Allow and Don't allow cannot fill it in. Mini shows no card for it and tells Claude Code to write the question in its reply; the person answers with their next message.
- **What the agent is told.** Allow for this conversation is Claude Code's session-only rule (`destination: "session"`), Codex's `acceptForSession`, and an ACP agent's `allow_always` when it offered one.
- **The harness line.** That answer also records a line in Settings › Agent and access › Trust: `harness:<agentId>:<n>`, source `harness`, "This conversation", "Ends with the conversation". It is kept in memory and lives as long as the agent's process; when the process ends (idle, replaced, or the conversation changed) the line ends with it and a `trust.ended` activity row is written. Pi asks nothing, and the ledger has a static row saying so.
- **Ending it.** Striking a harness line (`POST /api/v1/trust/harness:<agentId>:<n>/revoke`, body `{when: "after_turn" | "now"}`, default `after_turn`) ends the kept agent process: after the current turn, or at once, when the turn fails with "Mini ended this agent because you struck its permission." It cannot be restored (`harness_cannot_restore`); the next turn starts a new agent, which asks again.

## Drawing on the live board

With **Live board** on (Settings › Labs), an external agent draws on the task's board as the built-in loop does, without any tool. It is told to write a fenced block that opens with ```` ```board ```` in its reply, holding what `board_draw` takes, or `{"answers": [...]}` for people's changes. Mini takes the block out of what the person reads and draws it (`apps/agent/src/core/liveboard/words.ts`); a mistake goes back in words, at most twice a run. The plan an agent reports becomes the board's steps.

## What does not change with the harness

The built-in loop treats a turn from any external harness as a step of kind `agent` in its run: the step is not counted against the loop's step limit, is never retried after the agent reported doing work, and is never sent to Mini's own approval flow, because Mini did not run those actions and cannot undo them.
