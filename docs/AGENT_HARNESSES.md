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

Register it in Settings → Models, or with `POST /api/v1/models/acp` and a body of `name`, `command`, `args` and `allowTurns`. Turns are refused until `allowTurns` is true. `POST /api/v1/models/acp/{id}/check` starts it once and reports its models and whether it offers sign-in.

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
- `session/request_permission`: shown to the person as a request, with up to 8 of the offered choices. The answer picks `allow_once`, `allow_always` or `reject_once` from what was offered. If nobody answers, the outcome is `cancelled`. Time spent waiting for the person does not count against the turn.
- Any other request from the agent (file system, terminal) gets error `-32601`. Mini advertises no client capabilities, so a well-behaved agent does not send them.

### Limits

- A turn may take 180 seconds, not counting time waiting for the person.
- A runtime may write 16 MB in one turn.
- These limits and the two below apply to all four kinds of external agent, not only ACP.
- An agent is kept for 10 minutes after its last turn. At most 4 are kept; past that the one that has waited longest is ended.

### What "kept" means for your harness

On the next turn of the same conversation, a kept agent is sent only what the person added since its last reply. It is expected to remember the rest.

If the conversation no longer matches what the agent was sent (an earlier message was edited or removed, or the model or the registration changed), Mini ends that process, starts a new one, and sends the whole conversation as text.

## What does not change with the harness

The built-in loop treats a turn from any external harness as a step of kind `agent` in its run: the step is not counted against the loop's step limit, is never retried after the agent reported doing work, and is never sent to Mini's own approval flow, because Mini did not run those actions and cannot undo them.
