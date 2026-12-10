# The command line

`mini app` is the developer side of the `mini` binary. `new`, `check`, `schema` and `pack` work without a running host; `app install` and the [agent commands](#agent-commands) talk to a running Mini.

| Command | What it does |
| --- | --- |
| `mini app new <name> [--kind K] [--for HOST] [--point ID] [--surfaces S] [--pack-type T] [--id ID] [--title T] [--publisher ID:NAME] [--dir DIR]` | Scaffold a package from the template of its kind |
| `mini app check [<folder>\|<file.minipkg>] [--json]` | Check a package the way an install would; exit status 1 on error |
| `mini app schema [--out FILE\|-]` | Write the manifest JSON Schema (default `manifest.schema.json`) |
| `mini app pack <built-folder> [--out FILE]` | Zip a built folder into a deterministic `.minipkg` |
| `mini app install <file.minipkg> [--scope S] [--yes]` | Install into a running Mini |
| `mini app test`, `dev`, `sign`, `publish` | Coming in a later phase; today they print that and exit with an error |

## new

`--kind` is `app` (default), `plugin`, `service`, `pack` or `extension` (see [Kinds of packages](kinds.md)). `node tools/create-app.mjs` takes the same options and writes the same files.

| Option | Applies to | Meaning |
| --- | --- | --- |
| `--for <host app id>` | plugin, pack (required) | The app it extends, for example `--for dev.mini.editor`. Refused for other kinds |
| `--point <id>` | plugin, pack | The host's extension point; default `<host name>.extension` |
| `--surfaces widget,status` | app, plugin, service | Adds a widget (an action that returns widget data, and a `widgets` entry) and/or a status item (an action that sets the top-bar status). `view` is implied for an app |
| `--pack-type language\|theme\|skills` | pack | Default `language` |

Each template builds without edits and passes `mini app check`. Inside a Mini checkout, `pnpm install` and `pnpm --filter @mini-app/<name> build` produce `dist/`; services, plugins, packs and extensions build with `headless: true` (no UI), and files under `static/` are copied into the package as they are.

## check

`check` runs the host's own package parser, so its errors are the install errors, word for word. What it looks at:

* a `.minipkg`: the whole package;
* a built folder (a package root, or a project's `dist/`): all its files;
* a project that is not built yet: the manifest, and that the sources behind `entry.ui`, `entry.worker` and the icon exist. It says so, and you check again after the build.

Warnings (unknown top-level fields, no icon, no description) never change the exit status. Not checked offline: action ids another installed app uses, and the permission review. `--json` prints `{ok, path, mode, id, version, kind, errors: [{code, message}], warnings, notes}`.

## Editor support

```sh
mini app schema            # writes ./manifest.schema.json
```

The same file is committed as `sdk/types/manifest.schema.json`. In VS Code: `"json.schemas": [{ "fileMatch": ["manifest.json"], "url": "./manifest.schema.json" }]`. The schema accepts unknown fields, as hosts do, and cannot express every rule (the derived kind, references between actions, widgets and views); `check` does.

## Agent commands

These drive Mini's own agent from a terminal or a script. They need a running Mini (the app, or `mini serve`) and take `--profile DIR`; `mini doctor` says whether the host is reachable.

| Command | What it does |
| --- | --- |
| `mini ask <prompt...\|-> [--chat ID] [--mode ask\|read\|full] [--plan\|--review] [--model M] [--max-steps N] [--dry-run] [--json] [--no-wait]` | Ask the agent. `-` alone reads the prompt from standard input |
| `mini runs [--limit N] [--json]` | The most recent runs, as a table |
| `mini runs get <id> [--json]` | One run: its answer, status and steps |
| `mini runs stop\|pause\|resume <id> [--json]` | Stop, pause or carry on a run. The id is required |
| `mini runs steer <id> <text...> [--json]` | Send a note to a running run |
| `mini usage [--limit N] [--days N] [--json]` | Token totals over the most recent runs, and per model |
| `mini chats [--limit N] [--json]` | The agent's chats |
| `mini requests [--json]` | The requests waiting for your decision |
| `mini requests wait <id> [--timeout SECS] [--json]` | Wait for the decision on one request (30 seconds by default, 600 at most) |

`mini call <action> [json]` remains the way to invoke any other action.

`mini call --key KEY` gives the call a retry key (1 to 200 bytes, no control characters). The host remembers it for 7 days and never runs an action that changes something twice for the same key, so a script can repeat the command after a lost answer. When the earlier call finished, the repeat prints `already ran (invocation …); not run again` to standard error and exits 0. It exits 1 when the earlier call failed, is still running, or was started with an outcome the host does not know, and when the key was first used for another action or input. Nothing runs in any of these cases; use a new key for a real second attempt. Reads ignore the key.

### Output and exit status

Standard output carries only the result: the answer, a table, or with `--json` one JSON value. Ids and hints go to standard error. After `mini ask`, standard error has one line, `run: <id>  chat: <id>  status: <status>  steps: <n>`; pass the chat id to `--chat` to continue that chat (an unknown id is an error, not a new chat).

| Exit status | Meaning |
| --- | --- |
| 0 | Done |
| 1 | Error; the message is on standard error as `mini: ...` |
| 2 | Waiting for the person's approval in Mini; the request id is on standard error as `waiting for approval: request <id>`. With `--json`, standard output also carries `{"status":"pending","request":"<id>"}`, so a script reads the id from where it reads everything else |

`mini ask` and the browser shortcuts (`mini open`, `tabs`, `snapshot`, `click`, `text`) used to print the pending answer and exit 0. They now exit 2, as `mini call` always has. A script that treated a held call as success sees a failure now. In `mini repl` a held call does not end an interactive session; a scripted one (input that is not a terminal) stops there and exits 2.

In plain output, run titles, model names, status, error and note text from the host have control characters replaced by spaces. `--json` output is as the host sent it.

### Acting as an agent: `--as-agent NAME`

The command line holds the person's token (`runtime.json` in the profile). A plain `mini ask`, `mini runs stop` or `mini call` therefore runs as the person, and Mini does not ask people about their own actions: no agent mode, no approval card. Explicit deny rules still apply.

A program that is not the person, such as an external agent, passes `--as-agent NAME` (1 to 60 printable ASCII characters, not starting or ending with a space) on every command, with the same name each time. The host then treats the call as that external agent, so the person's agent mode, rules and approvals apply to it. `ask`, `runs` and its subcommands, `usage`, `chats`, `requests wait` and the browser shortcuts accept it. `requests` (the list), `activity`, `skills` and `repl` refuse it: those are the person's.

This is advice, not a boundary. Any process that can read `runtime.json` holds the person's token and can leave the flag out. An agent that should be held to its own identity and grants connects through `mini mcp` instead ([Actions and agents](actions-and-agents.md)).

### When a call is held

With `--as-agent`, a call that needs the person's decision waits for it for up to ten minutes. `--no-wait` skips only that wait: the command returns at once with exit status 2 if a decision is needed. It does not put a run in the background; an allowed `mini ask --no-wait` still blocks until the run ends.

After exit status 2:

```sh
mini requests wait <id> --as-agent NAME    # exit 2 while still pending, 0 once decided; prints the status
```

When that prints `status: allowed`, run the same command with the same input again; the allow covers that one call. Only the person decides, in the Mini window. There is no `mini requests approve`: the host accepts a decision from the Mini window only, so an agent holding this token cannot approve its own request.

### usage

`usage` adds up the token counts of the runs that `mini runs` lists: at most the 200 most recent, fewer with `--limit`. `--days N` counts only runs started in the last N days. `--json` prints `{runs, inputTokens, outputTokens, cachedInputTokens, cacheWriteInputTokens, reasoningTokens, from, to, truncated, byModel: [{model, runs, inputTokens, outputTokens}]}`; `from` and `to` are the earliest and latest start times counted, and runs without a model are grouped as `(default)`. `truncated` is true when the list came back full, so older runs exist that were not counted. It is a window, not a ledger, and it has no cost figure.
