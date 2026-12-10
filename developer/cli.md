# The command line

`mini app` is the developer side of the `mini` binary. Everything here works without a running host.

| Command | What it does |
| --- | --- |
| `mini app new <name> [--kind K] [--for HOST] [--point ID] [--surfaces S] [--pack-type T] [--id ID] [--title T] [--publisher ID:NAME] [--dir DIR]` | Scaffold a package from the template of its kind |
| `mini app check [<folder>\|<file.minipkg>] [--json]` | Check a package the way an install would; exit status 1 on error |
| `mini app schema [--out FILE\|-]` | Write the manifest JSON Schema (default `manifest.schema.json`) |
| `mini app pack <built-folder> [--out FILE]` | Zip a built folder into a deterministic `.minipkg` |
| `mini app install <file.minipkg> [--scope S] [--yes]` | Install into a running Mini |
| `mini app dev [<folder>] [--json] [--profile DIR]` | Link a folder into a host started with `--dev`, and link it again after every settled save of its built files (`dist/`). It relinks only: reopen the app's view to see a change. It stops when its output is closed |
| `mini skill install [DIR] [--force]` | Write the agent skill for building apps to `DIR/.claude/skills/mini-app/SKILL.md` (default: this folder). Replaces a changed copy only with `--force` |
| `mini app test`, `sign`, `publish` | Coming in a later phase; today they print that and exit with an error |

## new

`--kind` is `app` (default), `plugin`, `service`, `pack` or `extension` (see [Kinds of packages](kinds.md)). `node tools/create-app.mjs` takes the same options and writes the same files.

| Option | Applies to | Meaning |
| --- | --- | --- |
| `--for <host app id>` | plugin, pack (required) | The app it extends, for example `--for dev.mini.editor`. Refused for other kinds |
| `--point <id>` | plugin, pack | The host's extension point; default `<host name>.extension` |
| `--surfaces widget,status` | app, plugin, service | Adds a widget (an action that returns widget data, and a `widgets` entry) and/or a status item (an action that sets the top-bar status). `view` is implied for an app |
| `--pack-type language\|theme\|skills` | pack | Default `language` |
| `--script` | service | One plain `worker.js` plus `manifest.json`, `icon.svg` and a README: no `package.json`, no Vite, no `node_modules`. Check and pack the folder as it is. Not combined with `--surfaces` |

A `--script` service has nothing to build: `mini app check <folder>` and `mini app pack <folder>` work on the folder you scaffolded, and the worker must stay one file with no `import` lines. Choose it for a small job on a timer; start a normal service when you want TypeScript, a test or more than one file.

Each other template builds without edits and passes `mini app check`. Inside a Mini checkout, `pnpm install` and `pnpm --filter @mini-app/<name> build` produce `dist/`; services, plugins, packs and extensions build with `headless: true` (no UI), and files under `static/` are copied into the package as they are.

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

## Building with an AI agent

`developer/skills/mini-app/SKILL.md` is a short, ready-to-use skill for coding agents (`mini skill install` writes it to `.claude/skills/mini-app/` in the folder you name; the skill is built into the `mini` binary). It walks an agent through `mini app new`, `check`, build and `pack`, and tells it to leave the install review to the person: an agent never passes `--yes` on its own. A test in the `mini` crate fails if the skill names a command or flag that `mini --help` does not list, or skips one of the kinds `mini app new` can scaffold, and another test runs its `new` and `check` examples through the binary. The skill says an app folder must be inside a Mini checkout (the SDK is not published); a `--script` service works anywhere. There is no Builder or Library button that opens an agent chat yet.
