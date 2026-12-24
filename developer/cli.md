# The command line

`mini app` is the developer side of the `mini` binary. `new`, `check`, `test`, `schema`, `pack` and `sign` work without a running host; `app install` and the [agent commands](#agent-commands) talk to a running Mini.

| Command | What it does |
| --- | --- |
| `mini app new <name> [--kind K] [--start list] [--for HOST] [--point ID] [--surfaces S] [--pack-type T] [--id ID] [--title T] [--publisher ID:NAME] [--dir DIR] [--sdk DIR]` | Scaffold a package from the template of its kind |
| `mini app check [<folder>\|<file.minipkg>] [--json]` | Check a package the way an install would; exit status 1 on error |
| `mini app schema [--out FILE\|-]` | Write the manifest JSON Schema (default `manifest.schema.json`) |
| `mini app pack <built-folder> [--out FILE]` | Zip a built folder into a deterministic `.minipkg` |
| `mini app install <file.minipkg> [--scope S] [--yes] [--sha256 HASH]` | Install into a running Mini |
| `mini app dev [<folder>] [--git URL] [--ref NAME] [--patch FILE-OR-HASH] [--dev-key PEM] [--json] [--build CMD] [--profile DIR]` | Link a folder into a host started with `--dev`, and link it again after every settled save of its built files (`dist/`). `--build` also runs your build command (for example `pnpm build --watch`) in the folder and reports its output lines as `build` events; it stops with the watch. Every relink reloads the app's open views in the desktop shell. It stops when its output is closed |
| `mini skill install [DIR] [--force]` | Write the agent skill for building apps to `DIR/.claude/skills/mini-app/SKILL.md` (default: this folder). Replaces a changed copy only with `--force` |
| `mini app test [<folder>] [--run COMMAND]` | Run the same check as `mini app check`, then the app's own tests; exit status 1 when either fails |
| `mini app sign <file.minipkg> --key FILE [--key-id ID] [--out FILE]` | Add your signature (`signature.json`) to a package |
| `mini app publish <file.minipkg> --scope SCOPE [--required] [--account ID]` | Publish through the running Mini with the portal account you are signed in to |
| `mini app publish <file.minipkg> --scope SCOPE --portal URL [--token-file FILE\|--token-stdin] [--list-only] [--json]` | Publish straight to a portal, for scripts |
| `mini completions bash\|zsh\|fish` | Print a completion script for your shell |

## Develop from Git

Start Mini with `--dev`. Use a profile for development so builds run away from personal data.
For a trusted repository with a watch script, run

```sh
mini app dev my-app --git https://example.org/team/app.git --ref main \
  --build 'pnpm install --frozen-lockfile && pnpm run watch'
```

Git clones a branch or tag into a new folder. Omit `--ref` for the default branch.
Mini runs only the build command you supply, with your computer account's permissions.
Review unfamiliar code before running it. A new development folder gets all the capabilities
it requests. For a project with `package.json`, have the watcher write `dist/manifest.json`
and the built files. For a ready-to-run folder, edit files directly and omit `--build`.
Resume with `mini app dev my-app --build 'pnpm run watch'`. This leaves Git and local edits alone.

## Patch an installed app

The publisher chooses who can patch a release by setting `devKeys` in its manifest before shipping.

* Omit the field or use `[]` to lock it. Existing releases default to locked.
* Use `["*"]` to allow everyone with local developer access.
* For selected developers, list each developer's Ed25519 public key as 64 lowercase hex digits.
  Each developer makes their own private key outside the project and shares only the public line.

```sh
openssl genpkey -algorithm ed25519 -out "$HOME/mini-dev.pem"
openssl pkey -in "$HOME/mini-dev.pem" -pubout -outform DER | tail -c 32 | od -An -v -tx1 | tr -d ' \n'
echo
```

Keep release signing keys separate. Install the publisher's release through a trusted catalog or
check its SHA-256 from a trusted channel with `mini app install original.minipkg --sha256 HASH`.
A local file without a trusted checksum does not establish publisher identity.

```sh
mini app dev my-app --patch original.minipkg --dev-key "$HOME/mini-dev.pem" \
  --build 'pnpm run watch'
```

You can also pass the installed archive's SHA-256 as `--patch HASH`, combine this with
`--git` on the first run, and omit `--dev-key` for an open release. The app must be enabled
and installed in one scope. Mini's bundled apps are excluded. Keep the manifest unchanged.
Each accepted build runs with the installed permissions and can change real app data.
A rejected build leaves the last good snapshot active. Stopping the watcher stops updates.
Restart the host to return to the installed files. A new release needs a fresh patch against
its own hash and can revoke keys by removing them.

Mini preserves the original archive during development. Pack into a new file each time.
An existing signature is protected from in-place replacement. These checks protect Mini's
workflows. Someone who controls the filesystem can still edit a local copy outside Mini.

## new

`--kind` is `app` (default), `plugin`, `service`, `pack` or `extension` (see [Kinds of packages](kinds.md)). `node tools/create-app.mjs` takes the same options and writes the same files.

| Option | Applies to | Meaning |
| --- | --- | --- |
| `--for <host app id>` | plugin, pack (required) | The app it extends, for example `--for dev.mini.editor`. Refused for other kinds |
| `--point <id>` | plugin, pack | The host's extension point; default `<host name>.extension` |
| `--start list` | app | A whole small app to change into yours: a list with typed storage, add, search, edit, delete with undo, an empty state, a widget, two launcher commands and tests. Without it: one field, one button and one action. `--surfaces widget` is already in it |
| `--surfaces widget,status` | app, plugin, service | Adds a widget (an action that returns widget data, and a `widgets` entry) and/or a status item (an action that sets the top-bar status). `view` is implied for an app |
| `--pack-type language\|theme\|skills` | pack | Default `language` |
| `--sdk <folder>` | all but `--script` | A project outside the Mini repository: `<folder>` is what `node tools/pack-sdk.mjs --out <folder>` wrote. See [Build outside the repository](outside.md) |
| `--script` | service | One plain `worker.js` plus `manifest.json`, `icon.svg` and a README: no `package.json`, no Vite, no `node_modules`. Check and pack the folder as it is. Not combined with `--surfaces` |

A `--script` service has nothing to build: `mini app check <folder>` and `mini app pack <folder>` work on the folder you scaffolded, and the worker must stay one file with no `import` lines. Choose it for a small job on a timer; start a normal service when you want TypeScript, a test or more than one file.

Each other template builds without edits and passes `mini app check`. Inside a Mini checkout, `pnpm install` and `pnpm --filter @mini-app/<name> build` produce `dist/`; services, plugins, packs and extensions build with `headless: true` (no UI), and files under `static/` are copied into the package as they are.

## check

`check` runs the host's own package parser, so its errors are the install errors, word for word. What it looks at:

* a `.minipkg`: the whole package;
* a built folder (a package root, or a project's `dist/`): all its files;
* a project that is not built yet: the manifest, and that the sources behind `entry.ui`, `entry.worker` and the icon exist. It says so, and you check again after the build.

Warnings never change the exit status. They name what installs and then fails or reads badly, and what to write instead:

* unknown top-level fields, no icon, no description;
* `worker.js` uses a capability, or another app's action, that the manifest does not allow (in a built folder or a package);
* actions with no description of their own, which Mini's agent cannot choose;
* an action whose name says that it changes something (`add`, `delete`, `send`…) with `sideEffect: "none"`;
* a capability with no reason, and more than five launcher commands.

 Not checked offline: action ids another installed app uses, and the permission review. `--json` prints `{ok, path, mode, id, version, kind, errors: [{code, message}], warnings, notes}`.

## test

`mini app test` runs in an app's folder. It prints what `mini app check` prints, then runs the `test` script of the folder's `package.json` through the shell, in that folder, with `node_modules/.bin` on the path (the way `pnpm test` runs it). `--run COMMAND` runs another command instead. Both steps always run, so you see every problem at once; the last line says which passed, and the exit status is 1 when either failed. A folder with no test script passes on the check alone and the output says that no tests ran.

## sign

`mini app sign` reads an Ed25519 private key in PEM form (the file `openssl genpkey -algorithm ed25519 -out key.pem` writes) and puts a `signature.json` into the package: a list of `{keyid, sig}` in the format of `tools/sign-catalog-metadata.mjs`, where `sig` signs the package's content digest (every file's name and bytes except `signature.json`). The package is checked the way an install checks it before it is signed, an unsigned writable file is signed in place by default. Use `--out` with a new filename to preserve the input or sign an already signed package. The command prints the key id, the public key and the content digest; it never prints the private key or the key file's text. `--key-id` names the key for a verifier (letters, digits, `-` and `_`); the default is the SHA-256 of the public key.

What the signature does today: `mini-trust` verifies it against a publisher's public key and key id. Mini does not check it when a package is installed yet, and a listing does not show it.

## publish

`--scope` is always required: `user` (only you), `org:ID`, `workspace:ID`, `project:ID` or `public`. The portal decides what follows: a scope you may approve yourself lists the package at once ("Published ..."), any other keeps it for an approver ("Sent ... for approval"). Both end with exit status 0; a refusal (a version that already exists, a scope you may not publish to, a package that fails the portal's scan) prints the portal's reason and ends with 1. `--required` makes the app required in an organisation or workspace, when you may do that.

* Through Mini (no `--portal`): the running Mini sends the file with the portal account of the current workspace, or the one `--account ID` names. The command holds no secret.
* Straight to a portal (`--portal URL`): for a script or a build server. The sign-in token is read from `--token-file FILE`, one line of standard input (`--token-stdin`) or the `MINI_PORTAL_TOKEN` variable. It is never an argument and never printed. `--list-only` uploads nothing: it asks for a version the portal already has to be listed in one more scope. `--json` prints the portal's answer.

A coding agent never publishes: like the install review, publishing is the person's own step.

## Shell completions

```sh
source <(mini completions bash)        # bash
source <(mini completions zsh)         # zsh, or save the output as _mini in a folder of $fpath
mini completions fish | source         # fish
```

They complete every command the help lists and its second word (`mini app <Tab>`); file names are left to the shell.

## Editor support

```sh
mini app schema            # writes ./manifest.schema.json
```

The same file is committed as `sdk/types/manifest.schema.json`. In VS Code: `"json.schemas": [{ "fileMatch": ["manifest.json"], "url": "./manifest.schema.json" }]`. The schema accepts unknown fields, as hosts do, and cannot express every rule (the derived kind, references between actions, widgets and views); `check` does.

## Building with an AI agent

`developer/skills/mini-app/SKILL.md` is a short, ready-to-use skill for coding agents (`mini skill install` writes it to `.claude/skills/mini-app/` in the folder you name; the skill is built into the `mini` binary). It walks an agent through `mini app new`, `check`, build and `pack`, and tells it to leave the install review to the person: an agent never passes `--yes` on its own. A test in the `mini` crate fails if the skill names a command or flag that `mini --help` does not list, or skips one of the kinds `mini app new` can scaffold, and another test runs its `new` and `check` examples through the binary. The skill covers a folder of its own with `--sdk` and a folder inside a Mini checkout. When the Mini Agent app is installed and on, the Library page has a "Build with the Agent" button, the palette has "Build an app with the Agent", and the Builder's stand-in dialog has the same button. Each opens the Agent on an unsent draft that tells it to run `mini skill install`, read the file, and follow it; nothing is sent until the person presses send.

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
| `mini activity [--limit N] [--changes] [--json]` | The activity log, newest first (50 entries by default). With `--changes`, only the actions that changed something: see [activity](#activity) |
| `mini requests [--json]` | The requests waiting for your decision |
| `mini requests wait <id> [--timeout SECS] [--json]` | Wait for the decision on one request (30 seconds by default, 600 at most) |
| `mini approve <id> [--note TEXT] [--json]` | Allow once the action another program asked to run. The person's alone: see [Deciding a request](#deciding-a-request-approve-and-deny) |
| `mini deny <id> [--note TEXT] [--json]` | Say no to a waiting request. The person's alone |
| `mini skills [list] [--builtin] [--json]` | The skills in Mini; with `--builtin`, the guides inside the `mini` program |
| `mini skills get <name\|id> [--json]` | Print a built-in guide (no running host needed) or a skill in Mini |
| `mini skills stub <name> \| --dir DIR [--force] [--json]` | Print a guide's pointer file, or write `DIR/<name>/SKILL.md` for every guide. See [Skills for external agents](#skills-for-external-agents) |

`mini doctor [--json] [--egress]` checks the profile without running anything in Mini: see [doctor](#doctor).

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

A program that is not the person, such as an external agent, passes `--as-agent NAME` (1 to 60 printable ASCII characters, not starting or ending with a space) on every command, with the same name each time. The host then treats the call as that external agent, so the person's agent mode, rules and approvals apply to it. `ask`, `runs` and its subcommands, `usage`, `chats`, `requests wait`, `call` and the browser shortcuts accept it. `requests` (the list), `activity`, `skills`, `repl`, `approve` and `deny` refuse it: those are the person's. What such a call does is recorded under that agent's name in the request, in activity and in receipts.

So one command line carries one of two identities, by how it is run. With no agent name it is the person. With `--as-agent NAME` it is that agent. The host refuses a name it cannot use (empty, or with characters outside visible ASCII) with `invalid_input` and `detail.reason: "agent_name"` instead of running the call as the person.

This is advice, not a boundary. Any process that can read `runtime.json` holds the person's token and can leave the flag out. An agent that should be held to its own identity and grants connects through `mini mcp` instead ([Actions and agents](actions-and-agents.md)).

### When a call is held

With `--as-agent`, a call that needs the person's decision waits for it for up to ten minutes. `--no-wait` skips only that wait: the command returns at once with exit status 2 if a decision is needed. It does not put a run in the background; an allowed `mini ask --no-wait` still blocks until the run ends.

After exit status 2:

```sh
mini requests wait <id> --as-agent NAME    # exit 2 while still pending, 0 once decided; prints the status
```

When that prints `status: allowed`, run the same command with the same input again; the allow covers that one call. Only the person decides: in Mini, or with `mini approve` and `mini deny`.

### Deciding a request: approve and deny

```sh
mini approve <id>                      # allow once; prints "status: allowed"
mini deny <id> --note "not today"      # say no; the note is kept with the decision
```

Both are the person's act and take no agent name. With `--as-agent` the command stops before anything is sent, with exit status 1 and `an agent cannot approve or deny a request`. The host refuses the same call made without the command (`POST /api/v1/requests/{id}/decide` with `x-mini-as-agent`) with `forbidden` and `detail.reason: "agent_cannot_decide"`, for any request, the agent's own included.

From the command line a yes is for one call only, and only for an action another program asked to run. The host answers `invalid_input` with `detail.reason: "once_only_here"` to a longer yes, and `forbidden` with `detail.reason: "needs_main_window"` to a request that asks for more than that: a backup or an export, sealed content leaving Mini, a credential, a capability, an install, an update, an agent's connection, or a question. Those are decided in Mini's window, and so is a send whose recipient Mini swapped while it waited (`conflict`, `detail.reason: "changed"`). Saying no works for every request. `--note` takes up to 500 characters. A request that was already decided answers with an error and exit status 1.

The limit matters because of what the token is. Any program that can read `runtime.json` can leave `--as-agent` out and call `mini approve` as the person. Mini cannot tell that apart from the person typing it. The command line is therefore held to what that program could already do without asking: run one action as the person. It cannot widen what an agent may do later, and it cannot release what Mini shows only in its own window.

### Skills for external agents

The `mini` program carries a guide for agents that drive it: what the commands do, the identity rule above, exit status 2 and how to carry on after it. The guide is compiled in, so it always describes the program that printed it.

```sh
mini skills list --builtin             # the guides in this program
mini skills get mini-cli               # print the guide; no running host needed
mini skills get mini-cli --json        # {name, description, source: "builtin", version, body}
mini skills stub --dir ~/.claude/skills    # write mini-cli/SKILL.md there
```

`mini skills stub --dir DIR` writes a short pointer file for each guide into a skills folder you name, for example `~/.claude/skills` or `~/.agents/skills`. The pointer tells the agent to run `mini skills get mini-cli` and carries no version, so it does not go stale when Mini is upgraded; a second run reports `unchanged`. `DIR` must exist. A `SKILL.md` that Mini did not write is skipped unless `--force` is given, and a `mini-cli` or `SKILL.md` that is a link is refused with exit status 1. Nothing is written anywhere without `--dir`: `mini skills stub mini-cli` only prints the file.

`mini skills get <id>` with a host skill id such as `profile:demo` prints that skill from the running Mini. A built-in guide wins over a host skill of the same bare name; the scoped id still reaches the host one. `mini skills` takes no agent name: reading a guide runs nothing in Mini, and the list of skills in Mini is the person's.

### usage

`usage` adds up the token counts of the runs that `mini runs` lists: at most the 200 most recent, fewer with `--limit`. `--days N` counts only runs started in the last N days. `--json` prints `{runs, inputTokens, outputTokens, cachedInputTokens, cacheWriteInputTokens, reasoningTokens, from, to, truncated, byModel: [{model, runs, inputTokens, outputTokens}]}`; `from` and `to` are the earliest and latest start times counted, and runs without a model are grouped as `(default)`. `truncated` is true when the list came back full, so older runs exist that were not counted. It is a window, not a ledger, and it has no cost figure.

### activity

`mini activity` prints the person's activity log as JSON, newest first: `--limit N` entries (50 by default). It takes no agent name; the log is the person's.

`--changes` keeps only the entries that changed something: an action that ran to the end (`result: "ok"`) and whose definition says it writes (`detail.sideEffect` is `local`, `external` or `destructive`). The host records that field on every action it runs, so this is read from the log, not guessed. Entries without it, such as a capability an app used, an install or a decision on a request, are left out, because the log does not say whether they changed anything. The command reads the log 200 entries at a time until it has `--limit` matches (50 by default, 1000 at most) or the log ends, and it reads at most the 1000 most recent entries. When it stops at that cap, standard error says `(looked at the most recent 1000 entries only)`.

### doctor

`mini doctor` works with or without a running Mini and changes nothing. It prints one JSON value (with `--json`, nothing else; without it, a heading line first):

| Field | What it says |
| --- | --- |
| `runtime` | `exists` and `readable` for `runtime.json` in the profile, `permissions0600` (Unix), and `hostRunning`: whether `GET /api/v1/status` answered with the token in that file |
| `databaseExists`, `apps`, `engines`, `vault`, `portalAccounts` | The profile's database and what the host, or else the database, holds |
| `providers` | The model providers set up in Mini: `{id, name, kind, default, models, hasKey}`, where `models` is how many models are named. Read from the profile's database (the host's provider list is for the Mini window only). No provider is contacted, and no address, key or key reference is printed |
| `mcp` | `{path, exists, servers, problem?}` for `mcp.json`: each server's `name` and `enabled`, and from a running host its `status`. No command, address, argument, header or environment value is printed |

`--egress` adds `egress`: the network origins this profile may reach (portals, model providers, MCP servers, the hosts apps may fetch), with any credentials, paths and queries removed.
