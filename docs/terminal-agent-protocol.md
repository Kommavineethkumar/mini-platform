# Terminal agent protocol (v1)

Mini's Terminal can show which coding agent runs in each terminal and what it is doing: working, waiting for
you, done, failed or cancelled. It learns this in two ways.

1. **Detection.** With shell integration on, the shell tells the terminal which command it is about to run. If
   that command is a known agent (`claude`, `codex`, `gemini`, `opencode`, `amp`, `copilot`, `cursor-agent`,
   `aider`, `goose`, `droid`, `pi`, `auggie`, `kiro-cli`, `grok`), the terminal knows an agent started and when it
   ended. It does not know more than that.
2. **The protocol.** An agent, or a hook the agent runs, prints a short escape sequence whenever its state
   changes. This is what gives "waiting for permission", titles and errors.

Nothing here is installed into any agent's configuration by Mini. The examples below are for you to paste.

The host side lives in `crates/mini-caps/src/agent_cli.rs` (detection), `agent_status.rs` (the state machine) and
`shell_integration.rs` (the shell bootstraps and the emitter).

## Environment

Every terminal Mini starts has:

| Variable | Value | Meaning |
|---|---|---|
| `TERM_PROGRAM` | `Mini` | the terminal's name |
| `TERM_PROGRAM_VERSION` | e.g. `0.1.1` | its version |
| `MINI_TERMINAL` | `1` | this is Mini's Terminal |
| `MINI_AGENT_PROTOCOL` | `1` | the highest protocol version the terminal reads |

A profile's or caller's own value for any of these wins. With shell integration on (zsh, bash, fish) there are
also `MINI_SHELL_INTEGRATION_DIR` (a private folder that exists while the terminal does, appended to `PATH`) and
`MINI_AGENT_EVENT` (the full path of `mini-agent-event` in it).

## Wire form

```
ESC ] 7771 ; agent ; <base64 of a JSON object> ST
```

`ST` is `BEL` (`\a`) or `ESC \`. The base64 is the standard alphabet, on one line. Inside tmux, wrap it for
passthrough (`ESC P tmux; ESC` + the sequence with each `ESC` doubled + `ESC \`); `mini-agent-event` does this
when `$TMUX` is set, and tmux must have `allow-passthrough on`.

The JSON object:

| Key | Type | |
|---|---|---|
| `v` | number | must be `1` |
| `event` | string | one of the events below |
| `agent` | string, optional | the agent's id (`claude`) or any name to show |
| `session` | string, optional | the agent's own session id; accepted, not used in v1 |
| `title` | string, optional | what the agent is working on; cut to 200 characters |
| `tool` | string, optional | the tool in use or asked about |
| `detail` | string, optional | one line of detail; cut to 300 characters |
| `error` | string, optional | what went wrong (`fail`) |
| `pending` | number, optional | with `stop`: background work still running |
| `plugin` | string, optional | the version of whatever sent the event |

A payload over 8 KiB decoded, invalid base64 or JSON, another `v`, or an unknown `event` is ignored. Control
characters are removed from every string.

## Events

| Event | The terminal shows | Notes |
|---|---|---|
| `start` | working | records `agent` and `plugin`. If detection did not see the agent start, this starts it |
| `prompt` | working | `title` is kept |
| `tool` | working, if it was waiting | otherwise nothing changes; `tool` is kept |
| `permission` | waiting, reason `permission` | `tool` and `detail` are kept |
| `question` | waiting, reason `question` | |
| `input` | waiting, reason `input` | |
| `stop` | done | stays working when `pending` is above 0 |
| `fail` | failed | `error` is kept |
| `idle` | no change | |
| `end` | the agent is gone | |

Only `start` begins a session the terminal did not already detect; the other events are ignored until one exists.
The session also ends when the command ends (OSC 133 `D`) or the terminal exits.

**Cancelled.** When you press Ctrl-C while the agent is working or waiting, and for two seconds it sends nothing
but `idle` and keeps running, the terminal shows `cancelled`.

**Without the protocol.** Until an agent has sent a protocol event, a desktop notification from it
(`OSC 9 ; text` or `OSC 777 ; notify ; title ; body`) is read as "done", with the text as `detail`, and your next
Enter as "working" again. Numbered OSC 9 forms (`9;4;...` progress) and a bare bell mean nothing. Once the agent
has sent a protocol event, notifications are ignored for status.

## `mini-agent-event`

A POSIX `sh` script, on `PATH` in terminals with shell integration:

```
mini-agent-event <event> [--title T] [--tool T] [--detail T] [--error T] [--agent ID] [--session ID]
                         [--pending N] [--plugin V]
```

It writes the sequence to `/dev/tty`, needs no `jq`, does nothing when `MINI_AGENT_PROTOCOL` is not set, and
always exits 0.

### Claude Code hooks

Add to `~/.claude/settings.json` (or a project's `.claude/settings.json`), merging with any `hooks` you have.
Each command checks that the emitter exists, so the hooks do nothing outside Mini.

```json
{
  "hooks": {
    "SessionStart": [
      { "hooks": [{ "type": "command", "command": "command -v mini-agent-event >/dev/null 2>&1 && mini-agent-event start --agent claude || true" }] }
    ],
    "UserPromptSubmit": [
      { "hooks": [{ "type": "command", "command": "command -v mini-agent-event >/dev/null 2>&1 && mini-agent-event prompt || true" }] }
    ],
    "PreToolUse": [
      { "hooks": [{ "type": "command", "command": "command -v mini-agent-event >/dev/null 2>&1 && mini-agent-event tool || true" }] }
    ],
    "Notification": [
      { "matcher": "permission_prompt", "hooks": [{ "type": "command", "command": "command -v mini-agent-event >/dev/null 2>&1 && mini-agent-event permission || true" }] },
      { "matcher": "idle_prompt", "hooks": [{ "type": "command", "command": "command -v mini-agent-event >/dev/null 2>&1 && mini-agent-event input || true" }] }
    ],
    "Stop": [
      { "hooks": [{ "type": "command", "command": "command -v mini-agent-event >/dev/null 2>&1 && mini-agent-event stop || true" }] }
    ],
    "SessionEnd": [
      { "hooks": [{ "type": "command", "command": "command -v mini-agent-event >/dev/null 2>&1 && mini-agent-event end || true" }] }
    ]
  }
}
```

Claude Code gives each hook a JSON object on standard input. If you have `jq`, you can pass parts of it on, for
example the prompt as the title: `mini-agent-event prompt --title "$(jq -r '.prompt // empty' | head -c 200)"`,
or the tool: `mini-agent-event tool --tool "$(jq -r '.tool_name // empty')"`.

### Any other agent

Print the sequence yourself when your state changes, if `MINI_AGENT_PROTOCOL` is set:
`printf '\033]7771;agent;%s\007' "$(printf '%s' '{"v":1,"event":"stop"}' | base64 | tr -d '\n')" > /dev/tty`.

## What the shell sends (shell integration)

`host.pty` `spawn` with `shellIntegration: true` loads a small bootstrap into zsh, bash or fish next to your own
startup files, which are not edited. It prints:

| Sequence | When |
|---|---|
| `OSC 133 ; A` | a prompt is shown |
| `OSC 7771 ; cmd ; <base64 of the command line>` | just before a command runs |
| `OSC 7771 ; nokeep ;` | right after `cmd`, when the line is not to be kept in a command history (see below) |
| `OSC 7771 ; alias ; <base64 of what the first word stands for>` | right after `cmd`, when the first word is an alias |
| `OSC 133 ; C` | the command starts |
| `OSC 133 ; D ; <exit code>` | the command ended |
| `OSC 7 ; file://host/path` | the current folder |

A prompt that already prints OSC 133 itself is not marked twice. fish 4 and later prints 133 and OSC 7 itself, and
its `C` comes before `cmd`; the terminal accepts either order. In bash the bootstrap is loaded with `--rcfile`
and reads your login files itself; if you set your own `DEBUG` trap (and do not use bash-preexec), command starts
are not reported. Other programs, and bash started with arguments other than `-l`, `--login` or `-i`, start
exactly as without shell integration.

`nokeep` is sent for a line typed with a leading space (all three shells) and, in bash, for any line its own history
did not take (`HISTCONTROL`, history turned off).

## What apps read

`host.pty` `info` and `list` always carry:

- `command`: the text of the command running now, or null. It is terminal text: it is kept in memory only, given
  only to the app that owns the terminal, and must not be stored unsealed (DECISIONS D7).
- `agent`: null, or `{id, label, status, reason, title, tool, detail, error, rich, since, startedAt}`. `status` is
  `working`, `waiting`, `done`, `failed` or `cancelled`; `reason` is `permission`, `question`, `input` or null;
  `rich` is true once the agent has sent a protocol event; `since` and `startedAt` are milliseconds since epoch.
  `id` is a known agent's id, else the name a pattern or the agent gave in lower case without spaces, else
  `unknown`.
- `repo`: null, or `{root, branch, commit}`: the nearest folder above `cwd` that is a git repository (or a linked
  worktree of one), the branch checked out there, and the short commit when no branch is. Read from `.git/HEAD` when
  a list or an info is asked for, at most once a second per terminal; no program is started. A disk that does not
  answer leaves it null. A host from before this field leaves it out.

The host event `pty.agent` `{id, agent}` goes to the app that owns the terminal when an agent starts, changes
status or ends (`agent: null`). Changes closer together than a quarter of a second arrive as one.

The host event `pty.command` `{id, command, exitCode, cwd}` (added 2026-12-16) goes to the app that owns the terminal
when a command the shell named (`cmd`) ends (`133;D`): its line, its exit code (null when the shell gave none) and the
folder it started in. `command` is null when the shell sent `nokeep`. A command that never reports an end sends
nothing, and a terminal no app owns tells no one. It is terminal text like `command` above: the host keeps none of it.
Terminal uses it for its command history, which it keeps only where the person turned that on.

`spawn` and `update` take `agentPatterns: [{pattern, agent}]` for commands of your own. `pattern` is matched
against the whole command line: a glob when it has `*`, `?` or `[`, otherwise the start of the line. `agent` is a
known id, another name to show, or null to say "not an agent". Up to 32 patterns of up to 200 characters; a
malformed one is ignored. They are not regular expressions.
