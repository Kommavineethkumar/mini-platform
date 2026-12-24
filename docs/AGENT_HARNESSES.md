# Agent harnesses in Mini

Mini can run a turn through its built-in loop or through an external agent it starts. This page says what each is, what Mini does for it, and how to add your own.

This is the other direction from [EXTERNAL_AGENTS.md](EXTERNAL_AGENTS.md): there an agent calls into Mini over MCP; here Mini starts an agent and drives it.

## The harnesses

| Harness | Where it lives | Session kept between turns | Tool calls and plan shown | Asks before acting |
| --- | --- | --- | --- | --- |
| Built-in loop | `apps/agent/src/core/loop.ts` | yes (its own history) | yes | yes |
| ACP agent | `crates/mini-host/src/acp_turn.rs` | yes | yes | yes |
| Claude Code | `crates/mini-host/src/claude_runtime.rs` | yes | yes | yes, before each of its tool calls |
| Codex | `crates/mini-host/src/codex_runtime.rs` | yes | yes | yes, when it wants to go beyond its read-only sandbox |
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
| `session/new` | once per process | `cwd` is an empty temporary directory, `mcpServers` is empty. |
| `session/set_config_option` or `session/set_model` | when a model other than `default` is chosen | The config option whose `category` is `model` is used if the session offers one, otherwise `set_model`. |
| `session/prompt` | every turn | One text block. |
| `session/cancel` | when the person stops the turn | The agent then has 2 seconds before its process is ended. |

### What Mini reads

- `session/update` with `agent_message_chunk` (the reply), `agent_thought_chunk` (thinking), `tool_call` and `tool_call_update` (shown as steps of the run), and `plan` (shown as the run's plan, first 50 entries).
- `session/request_permission`: shown to the person as a request, with up to 8 of the offered choices and a card built from the agent's title (see [When an agent asks](#when-an-agent-asks)). The answer picks `allow_once`, `allow_always` or `reject_once` from what was offered. If nobody answers, the outcome is `cancelled`. Time spent waiting for the person does not count against the turn.
- Any other request from the agent (file system, terminal) gets error `-32601`. Mini advertises no client capabilities, so a well-behaved agent does not send them.

### Limits

- A turn may take 180 seconds, not counting time waiting for the person.
- A runtime may write 16 MB in one turn.
- These limits and the two below apply to all four kinds of external agent, not only ACP.
- An agent is kept for 10 minutes after its last turn. At most 4 are kept; past that the one that has waited longest is ended.

### What "kept" means for your harness

On the next turn of the same conversation, a kept agent is sent only what the person added since its last reply. It is expected to remember the rest.

If the conversation no longer matches what the agent was sent (an earlier message was edited or removed, or the model or the registration changed), Mini ends that process, starts a new one, and sends the whole conversation as text.

## When an agent asks

Claude Code (`can_use_tool`), Codex (past its sandbox) and ACP agents (`session/request_permission`) ask before they act, and the person answers on an approval card the host builds (`card::harness` in `crates/mini-host/src/card.rs`).

- **The cells.** Claude Code and Codex send the call itself (tool, input, working folder), so What and Where come from it in Mini's voice ("Run: npm test", "Terminal · ~/Projects/site", "Edit app.ts", "Files · ~/Projects/site"). Where Mini only has the agent's words, as with an ACP title, the cell is marked as from the agent. Cost is "Not stated". Undo is "Can't be undone" and "Runs outside Mini's checkpoints", except for a read. The agent's own words go in the because line, quoted: Codex's reason ("Asked because it wants to go beyond its sandbox: …") or the call's description (`{agent} says: "…"`).
- **The buttons.** Don't allow, Allow once and, where a task yes would be offered at that risk and the agent offers a lasting choice, **Allow for this conversation**. Never Always: the harness has no Mini rule to write. At high risk (a command Mini can't see, a delete, a sensitive file) only Allow once and Don't allow. The card's note says who keeps the choice: "{agent} keeps this until it exits or Mini ends it (idle 10 minutes)." for Claude Code and Codex, and "This agent keeps this choice itself. Mini can end it by ending the agent." for an ACP agent.
- **What the agent is told.** Allow for this conversation is Claude Code's session-only rule (`destination: "session"`), Codex's `acceptForSession`, and an ACP agent's `allow_always` when it offered one.
- **The harness line.** That answer also records a line in Settings › Agent and access › Trust: `harness:<agentId>:<n>`, source `harness`, "This conversation", "Ends with the conversation". It is kept in memory and lives as long as the agent's process; when the process ends (idle, replaced, or the conversation changed) the line ends with it and a `trust.ended` activity row is written. Pi asks nothing, and the ledger has a static row saying so.
- **Ending it.** Striking a harness line (`POST /api/v1/trust/harness:<agentId>:<n>/revoke`, body `{when: "after_turn" | "now"}`, default `after_turn`) ends the kept agent process: after the current turn, or at once, when the turn fails with "Mini ended this agent because you struck its permission." It cannot be restored (`harness_cannot_restore`); the next turn starts a new agent, which asks again.

## Drawing on the live board

With **Live board** on (Settings › Labs), an external agent draws on the task's board as the built-in loop does, without any tool. It is told to write a fenced block that opens with ```` ```board ```` in its reply, holding what `board_draw` takes, or `{"answers": [...]}` for people's changes. Mini takes the block out of what the person reads and draws it (`apps/agent/src/core/liveboard/words.ts`); a mistake goes back in words, at most twice a run. The plan an agent reports becomes the board's steps.

## What does not change with the harness

The built-in loop treats a turn from any external harness as a step of kind `agent` in its run: the step is not counted against the loop's step limit, is never retried after the agent reported doing work, and is never sent to Mini's own approval flow, because Mini did not run those actions and cannot undo them.
