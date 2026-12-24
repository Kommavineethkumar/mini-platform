# Kinds of packages

Mini has one package format, one manifest and one Library. A package is still one of five **kinds**, and the kind is not a second system: it names what the package contributes and where its code runs. Mini works the kind out from the manifest, so most packages never write it down.

| Kind | In one line | Screens | Where its code runs | Attached to | Example |
| --- | --- | --- | --- | --- | --- |
| **App** | Something the person opens | at least one view in a top-level slot | an iframe, plus an optional worker | nothing | Notes, Browser, Terminal, Dashboard |
| **Plugin** (the UI says **Add-on**) | Tweaks one other app through the points that app declares | none of its own | the worker; its UI only inside slots the host app offers | exactly one host app (`extends`) | Vim keys for the Editor, a Git panel in the Editor |
| **Service** | Does work with no screen: on a schedule, on a trigger, when called | none | the worker | nothing | a nightly cleanup of old downloads, a water reminder |
| **Pack** | Data and artifacts the host reads; no Mini code of its own | none | nowhere in Mini (the host may run helper programs) | a host app, or the shell | the Chromium engine, a Java language pack, a theme |
| **Extension** | A browser extension (WebExtension) that runs inside a browser engine | none | the engine, in the pages | the Browser | an ad blocker |

A plugin is called an **Add-on** in the Library and the settings, and `plugin` in the manifest, the docs and the code. The UI word is "Add-on" because it sits next to "Mini apps" in plain language and does not clash with "Browser extension".

**Surfaces are not kinds.** What a package *is* and where it *shows up* are separate questions. A service can have a status item or a widget; an app can have several of each. Adding a widget never changes the kind.

## How the kind is worked out

Mini derives the kind from the manifest. The first rule that matches wins.

| Order | The manifest has | Kind |
| --- | --- | --- |
| 1 | a `webExtension` block | extension |
| 2 | a `pack` block (or the older top-level `engine` block) | pack |
| 3 | `extends`, and no view in a top-level slot | plugin |
| 4 | `extends`, and a view in a top-level slot | **install error** |
| 5 | a view in a top-level slot | app |
| 6 | a worker (`entry.worker`), actions, or a `background` block | service |
| 7 | nothing of the above | **install error** |

The top-level slots are `full-page`, `pane`, `dock`, `window`, `sidebar-panel` and `topbar-island`. A view with no `slots` counts as top-level too, because the host gives it a default one.

The derived kind is what `GET /api/v1/apps` and the catalogue report, in a field called `kind`, and what the Library's kind chips use. Nothing else needs to read the manifest to find out.

### Declaring the kind

You may write the kind down to say what you mean:

```json
{ "kind": "plugin" }
```

`kind` is one of `app`, `plugin`, `service`, `pack`, `extension`. It is optional, and it must agree with the derived kind. A package whose declared kind disagrees does not install:

```text
kind is "plugin", but this manifest is an app: it has a view in a top-level slot. Remove "kind" or change the manifest.
```

The templates from `mini app new` declare their kind. An older Mini does not know the field and ignores it, like every field it does not know.

### The install errors

| Problem | Message |
| --- | --- |
| A plugin with a screen of its own | `A plugin has no screen of its own. Split it into an app and a plugin.` |
| Nothing is contributed | `This package contributes nothing. Add a view (an app), a worker or actions (a service), extends (a plugin), a pack block or a webExtension block.` |
| Only `skills`, no pack | `A package with only skills must be a pack: add "pack": { "type": "skills" }.` |
| `kind` is not a kind | `kind "widget" must be one of app, plugin, service, pack, extension.` |
| A declared kind disagrees | `kind is "service", but this manifest is a pack: it has a pack block. Remove "kind" or change the manifest.` |
| A pack with `entry.worker` | `A pack has no code of its own: remove entry.worker (the host reads a pack's data and runs its helper programs).` |
| A `pack.type` that does not exist | `pack.type must be one of engine, language, theme, skills` |
| The block a pack type needs is missing, or another is set | `pack.type is language, so the pack needs a pack.languagePack block` |
| A bad `extends` entry | `extends[0].app must be an app id like dev.mini.editor` |

`mini app check` prints exactly these messages (see [The command line](cli.md)), and the Vite preset reports them at build time.

## Which kind do I need?

Ask in this order.

| Question | Answers |
| --- | --- |
| Would a person install it on its own and get value? | Yes: an app or a service. No: a plugin, a pack or an extension |
| Who decides the *shape* of what it adds? | One app: a plugin. A web standard: an extension. Data the host reads: a pack |
| Where does its code run? | In Mini's worker or a frame: app, plugin, service. In a browser engine: extension. Nowhere in Mini: pack |

| Situation | Use | Why not the others |
| --- | --- | --- |
| Voice shows its state in the island | A [link](integrating.md) (`provides` / `consumes`) | Both apps are useful alone and talk at run time; neither defines the other's shape |
| Recipes saves a page to Notes | An intent | The sender must not know the receiver |
| The Editor gets Java support | A pack that extends the Editor | Data plus a language server artifact; no Mini code |
| The Editor gets Vim keybindings | A plugin | It runs code, is meaningless without the Editor, and the Editor defines the point |
| The Editor gets a Git panel | A plugin that fills a panel slot | UI inside a slot the host declared; no screen of its own |
| A theme for Mini | A pack of type `theme` | Data only |
| A nightly cleanup of old downloads | A service | No screen, no host |
| An ad blocker | An extension | A Chrome-format package that has to run in pages |
| A CPU meter in the sidebar | An app with a status item, or a service if it never opens a page | Surfaces do not change the kind |
| Instructions for the Agent | A `skills/` folder in any kind | Text, not code |

## The kinds, with an example each

Every example is a complete, valid manifest apart from the files it names. `mini app new --kind …` writes each of them for you.

### App

An app has views and, usually, a worker. This is what the rest of this documentation is about; see the [manifest reference](manifest.md).

### Service

No view: a worker and its actions.

```json
{
  "schema": "mini.app/v1",
  "id": "dev.acme.water-reminder",
  "name": "Water reminder",
  "version": "0.1.0",
  "publisher": { "id": "acme", "name": "Acme" },
  "kind": "service",
  "entry": { "worker": "worker.js" },
  "actions": [
    { "id": "water.remind.v1", "title": "Remind me to drink", "sideEffect": "local", "handler": "worker" }
  ],
  "capabilities": [
    { "id": "notify", "reason": "Show the reminder" }
  ],
  "background": {
    "triggers": [
      { "id": "hourly", "on": "schedule", "action": "water.remind.v1", "schedule": { "every": "1h" } }
    ]
  }
}
```

A small service can be one plain script: `mini app new <name> --kind service --script` writes `manifest.json`, `icon.svg` and a `worker.js` with no build step, and `mini app pack` zips the folder as it is. The worker is the same `export default { "<id>": (input, ctx) => ... }` table a built one has, in a single file with no `import` lines.

A service runs when something calls one of its actions (an agent, the command line, another app) and, with a `background` block, by itself: when Mini starts, on a schedule, at an interval, or when one of a short list of events happens. It runs while Mini is running, including with no window open when the person keeps Mini in the background, and it stops when Mini quits. A service from outside Mini does nothing until the person turns it on in Settings › Advanced › Background tasks. See [Services and background work](background.md).

### Plugin (Add-on)

A plugin names the app it extends and the point it attaches to, and says what it adds. It has no `views`.

```json
{
  "schema": "mini.app/v1",
  "id": "dev.acme.sort-lines",
  "name": "Sort lines",
  "version": "0.1.0",
  "publisher": { "id": "acme", "name": "Acme" },
  "kind": "plugin",
  "entry": { "worker": "worker.js" },
  "extends": [
    { "app": "dev.mini.editor", "point": "editor.command", "range": "^1.0.0" }
  ],
  "contributes": {
    "editor.command": [ { "id": "sort", "title": "Sort lines", "needs": "selection", "handlers": { "run": "lines.sort.v1" } } ]
  },
  "actions": [
    { "id": "lines.sort.v1", "title": "Sort lines", "sideEffect": "none", "handler": "worker" }
  ]
}
```

`extends[].range` uses the same version-range grammar as `consumes[].range` (full versions: `^1.0.0`, `>=1.2.0 <2.0.0`). For the shell's `palette.commands` point (version `1.0.0`) the range has to include that version: install refuses a package whose range leaves it out (`^2.0.0`), and the shell, for a package already installed, ignores such a range's commands. A plugin's permissions are its own: the host's never pass to it.

There are two sorts of point today: a menu in an app that opened one (below), and the shell's own `palette.commands`. There are no plugin UI slots yet, so an add-on has no screen inside its host. A point id that a host does not declare is accepted at install and does nothing until the host declares it.

#### Rows in an app's menu

The Editor opens its More menu to add-ons with the point `editor.command`. Scaffold one with `mini app new "Sort lines" --kind plugin --for dev.mini.editor`. When the person picks your row, the action in `handlers.run` gets what they are working on, and what it sends back goes in its place:

| | Fields |
| --- | --- |
| Handed to your action | `text` (the selection, or the whole file with nothing selected), `scope` (`selection` or `file`), `name` (the file's name, without its folder), `language` (for example `ts`; empty for plain text) |
| Sent back | `text` to put in its place, `message` (one short line to show), or both. Leave `text` out to change nothing |

```ts
import { defineWorker } from "@mini/sdk/worker";

export default defineWorker({
  async "lines.sort.v1"(input: { text: string }) {
    return { text: input.text.split("\n").sort((a, b) => a.localeCompare(b)).join("\n") };
  },
});
```

The change is one undo step and nothing is written to disk: the person saves. If they typed or changed file while your action ran, the answer is left out and they are told.

- **The action:** one of your own, with `handler: "worker"` and `sideEffect: "none"`. A row whose action could change something is not shown.
- **The row:** `id` (lowercase letters, digits, `.`, `_` or `-`, at most 64), a one-line `title` of at most 60 characters, an optional `description` of at most 160, and `needs: "selection"` to appear only with something selected. At most 12 rows per add-on. The host shows your add-on's name beside each.
- **Size:** at most 3 MiB of JSON each way.

**Opening a menu of your own app.** Declare the point in your manifest and ask for its rows when the menu opens. This is only for a top-level app, and the check at install refuses a malformed list:

```json
"extensionPoints": [
  { "id": "pad.command", "version": "1.0.0", "title": "Commands in the More menu", "ui": { "slot": "context-menu" } }
]
```

```ts
const rows = await mini.addOns.menu("pad.command");            // [{ id, title, description?, needs?, from }]
const r = await mini.addOns.run("pad.command", rows[0].id, { text });
if (r.ok) use(r.output); else mini.ui.toastError(r.error.message); // the message already names the add-on
```

`version` is the version of what you hand over and take back: raise the major when an add-on written for the old shape would break, and Mini stops offering those add-ons. Write the shape down for add-on authors, as the table above does, check every answer before you use it, and keep the menu short: past three rows, put them behind one row of their own. The Library shows the point's `title` to people. `slot` can only be `context-menu` for now. An app that needs this at all sets `minHost` to the Mini version that has it, because an older Mini refuses a package with a field it does not know.

#### Commands in the palette

A plugin's own `actions` appear in the command palette, badged "Add-on" (the kind comes from Mini's listing, never from the plugin's words) so its titles cannot pass for an app's. To give one of them a better name there, attach to the shell's point and list it:

```json
"extends": [{ "app": "mini.shell", "point": "palette.commands", "range": "^1.0.0" }],
"contributes": {
  "palette.commands": [{ "id": "jot", "title": "Jot in Vim", "description": "Quick jot", "action": "vim.open" }]
},
```

A command is only a name for an action the plugin declares itself, so its permissions, its side effect and the confirmation before it runs are the action's own and do not change. The shell keeps an entry only when `extends` attaches to `mini.shell` / `palette.commands`, the `id` is lowercase letters, digits, `.`, `_` or `-` (at most 64), the `title` is one line of at most 60 characters, `action` names an action in the same manifest, and neither the `id` nor the `action` repeats an earlier entry; it keeps at most 12 and drops the rest without repairing them. `description` (at most 160 characters) is searchable. Install is stricter than the shell: it refuses a package whose `contributes["palette.commands"]` is not a list of at most 12 commands, or has an entry that is malformed, names an action the package does not declare, repeats an `id` or an `action`, or has a description over 160 characters, and says which entry is wrong. The shell's drop-and-keep rule is only for packages that got in before this check. The limits live in `sdk/types/kinds.ts` (the shell imports them) and `crates/mini-contract/src/kinds.rs`; the cases in `sdk/js/contract/kinds.cases.json` are run against the install check on both sides and against the shell's reader. The confirmation dialog still names the action by its own title.

A plugin that has a view in a top-level slot is refused. Split it into an app and a plugin.

### Pack

A pack is data. Its `pack` block says what sort of data with `type`, and carries the block that type needs:

| `pack.type` | Needs | Example |
| --- | --- | --- |
| `engine` | `pack.engine`: the browser-engine block of the contract (protocol, per-platform artifacts with `sha256` and `size`) | the Chromium engine |
| `language` | `pack.languagePack`: languages, activation rules, language server, formatter, tasks, runtimes, artifacts | a Java or Rust pack for the Editor |
| `theme` | `pack.theme`: a map of design tokens, data only | a colour theme |
| `skills` | a top-level `skills` folder | instructions for the Agent |

```json
{
  "schema": "mini.app/v1",
  "id": "dev.acme.lang.zig",
  "name": "Zig support",
  "version": "0.1.0",
  "publisher": { "id": "acme", "name": "Acme" },
  "kind": "pack",
  "pack": {
    "type": "language",
    "languagePack": {
      "languages": [{ "id": "zig", "suffixes": [".zig"] }],
      "activation": { "fileTypes": ["zig"] }
    }
  },
  "extends": [
    { "app": "dev.mini.editor", "point": "editor.language", "range": "^1.0.0" }
  ]
}
```

A pack never has `entry.worker`: it has no Mini code of its own. The host reads the data, downloads and checks artifacts, and may run helper programs that the pack lists under `host.service`.

**The Chromium engine pack and installed packs.** Engine packs written before the `pack` block put the engine block at the top level (`"engine": { … }`). That still works and still derives as a pack; the host finds the block in either place. New packs write `"pack": { "type": "engine", "engine": { … } }`. A pack that sets both is refused.

### Extension

A browser extension keeps its own `manifest.json` (a WebExtension, Manifest V3) in a folder of the package, and the Mini manifest points at it:

```json
{
  "schema": "mini.app/v1",
  "id": "dev.acme.adblock",
  "name": "Ad blocker",
  "version": "0.1.0",
  "publisher": { "id": "acme", "name": "Acme" },
  "kind": "extension",
  "webExtension": { "root": "extension/" }
}
```

The `webExtension` block is accepted and makes the package an extension. Running extensions in a browser engine is separate work on the Browser; the shape of the block (here `root`) is settled with it, so treat it as provisional.

## What is checked where

| Check | Where |
| --- | --- |
| Kind derivation, declared kind, `extends` entries, `pack` rules | `mini-contract` (Rust), `@mini/types` (`deriveKind`, `kindProblems`); the same cases run in both (`sdk/js/contract/kinds.cases.json`) |
| At build time | the Vite preset (`checkManifest`) |
| Before you install | `mini app check` |
| At install | the host (same code as `check`) |
| Editors | [`manifest.schema.json`](cli.md#editor-support) |
