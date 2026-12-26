# Manifest reference

`manifest.json` sits at the root of the package and declares everything the host needs to know before running a line of your code. The schema id is `mini.app/v1`. The Rust definition in `crates/mini-contract` is the source of truth; `@mini/types` mirrors it, and the tables below are generated from `@mini/types` so they cannot drift.

The Vite preset (`defineMiniApp`) validates the manifest at build time (id, version, publisher, views, actions) and the host validates it again at install. Third-party packages must use only top-level fields the target host knows. Install refuses unknown fields by name. Bundled packages ignore them, and `mini app check` reports a warning.

## A complete example

```json file=examples/water/manifest.json
{
  "schema": "mini.app/v1",
  "id": "dev.acme.water",
  "name": "Water",
  "version": "0.1.0",
  "publisher": { "id": "acme", "name": "Acme" },
  "description": "Log the water you drink and see today's total on your dashboard.",
  "icon": "icon.svg",
  "category": "productivity",
  "entry": { "ui": "ui/index.html", "worker": "worker.js" },
  "views": [
    { "id": "main", "title": "Water", "slots": ["pane", "sidebar-panel", "full-page"], "default": "pane" }
  ],
  "actions": [
    {
      "id": "water.log.v1",
      "title": "Log water",
      "description": "Adds an amount of water, in millilitres, to today's total.",
      "input": { "type": "object", "properties": { "ml": { "type": "integer", "minimum": 1, "maximum": 5000, "description": "Millilitres drunk" } }, "required": ["ml"] },
      "output": { "type": "object", "properties": { "todayMl": { "type": "integer" }, "goalMl": { "type": "integer" } }, "required": ["todayMl", "goalMl"] },
      "sideEffect": "local",
      "handler": "worker"
    },
    {
      "id": "water.today.v1",
      "title": "Today's water",
      "description": "Returns how much water was logged today and the daily goal.",
      "input": { "type": "object", "properties": {} },
      "output": { "type": "object", "properties": { "todayMl": { "type": "integer" }, "goalMl": { "type": "integer" } }, "required": ["todayMl", "goalMl"] },
      "sideEffect": "none",
      "handler": "worker"
    },
    {
      "id": "water.widget.today.v1",
      "title": "Water today (widget data)",
      "description": "Widget data: today's total against the goal.",
      "input": { "type": "object", "properties": {} },
      "output": { "type": "object" },
      "sideEffect": "none",
      "handler": "worker"
    },
    {
      "id": "water.widget.week.v1",
      "title": "Water this week (widget data)",
      "description": "Widget data: a bar chart of the last few days.",
      "input": { "type": "object", "properties": { "days": { "type": "integer", "minimum": 3, "maximum": 14 } } },
      "output": { "type": "object" },
      "sideEffect": "none",
      "handler": "worker"
    }
  ],
  "widgets": [
    {
      "id": "today",
      "title": "Water today",
      "description": "What you have drunk today, against your goal",
      "action": "water.widget.today.v1",
      "sizes": ["s", "m"],
      "defaultSize": "s",
      "refreshSec": 300
    },
    {
      "id": "week",
      "title": "Water this week",
      "description": "A bar for each of the last days",
      "action": "water.widget.week.v1",
      "sizes": ["m", "l"],
      "defaultSize": "m",
      "refreshSec": 600,
      "input": { "type": "object", "properties": { "days": { "type": "integer", "minimum": 3, "maximum": 14, "default": 7 } } }
    }
  ],
  "capabilities": [
    { "id": "storage.kv", "reason": "Keep your daily totals on this device" }
  ],
  "settings": [
    { "key": "goalMl", "type": "number", "title": "Daily goal (ml)", "default": 2000 }
  ],
  "roles": ["desktop", "server"],
  "minHost": "0.1.0"
}
```

## Top-level fields

<!-- sdk:begin type:Manifest -->
| Field | Type | Notes |
| --- | --- | --- |
| `schema` | `"mini.app/v1"` | Always `mini.app/v1`. |
| `id` | `string` | Reverse-DNS app id. |
| `name` | `string` | Display name. |
| `version` | `string` | Semver. |
| `publisher` | `{ id: string; name: string; }` | `{id, name}`; the name is shown to people. |
| `description?` | `string` | One or two sentences for the Library. |
| `icon?` | `string` | Path of an SVG in the package. |
| `iconLayers?` | `string[]` | Layered icon: 1 to 12 `.svg` files inside the package, back to front, for example `["icon/1-back.svg", "icon/2-body.svg"]`. |
| `category?` | `string` | `browser`, `agent`, `developer`, `productivity`, `communication`, `data`, `admin`, `other`. |
| `audience?` | `"any" \| "person"` |  |
| `entry` | `{ ui?: string; worker?: string; widgetWorker?: string; }` | Package paths of the UI entry and the worker. `widgetWorker` is a second, small worker with only the actions the app's own widgets read (developer/widgets.md, "Budgets"). |
| `views` | `ViewDef[]` | The screens of the app; the first is the main view. |
| `actions` | `ActionDef[]` | The typed functions the app offers. |
| `capabilities` | `CapabilityRequest[]` | What the app needs, each with a reason. |
| `settings?` | `SettingDef[]` | Per-person options. |
| `roles?` | `string[]` | `desktop`, `server`. Recorded; not enforced yet. |
| `needsComputer?` | `boolean` | The app needs a computer: a large screen and a keyboard. Leave it out (or `false`) unless the app plainly cannot work on a small screen. With the shell at phone widths (`labs.phoneshell`) on, its panes are left out of stepping there, with a line saying why and that a wider window shows them; at other widths, or with the lab off, it changes nothing. CONTRACT § 2. |
| `requires?` | `string[]` | The app's own capabilities it cannot do its job without, for example `["host.pty"]` for a terminal. Each one is also listed in `capabilities`. It grants nothing: the Library says before an install that this computer lacks one. List only what the app has no fallback for; use `missingHere(ids, await mini.capabilities())` for the rest. An older Mini refuses a package with a field it does not know, so set `minHost` too. CONTRACT § 2 "Requires". |
| `minHost?` | `string` | The oldest Mini this app works with (semver, inclusive). An older Mini refuses the install. |
| `maxHost?` | `string` | The newest Mini this app works with (semver, inclusive). A newer Mini refuses the install. |
| `dataVersion?` | `number` | The shape of the app's `storage.kv` data this version reads, a whole number (default 0). Raising it makes the host call the worker's `migrateData` export with `{ from, to }` once per workspace before the new version opens; needs `entry.worker`. The data is shared by every place the app is installed, so it is migrated once per app. A version with a lower number than the data is in is refused, and an older install elsewhere does not open until updated. See developer/manifest.md § Moving your data to a new shape. |
| `hostApi?` | `string` | Supported Mini versions (Rust semver requirement). |
| `orgSettings?` | `OrgSettingDef[]` | Settings org admins configure for the app (org → workspace → project); see PORTAL_API § App configuration. |
| `widgets?` | `WidgetDef[]` | Widgets for the Dashboard (CONTRACT § 3.7). |
| `intents?` | `IntentDef[]` | Intents this app handles (CONTRACT § 3.8). |
| `skills?` | `string` | Folder inside the package with the app's skills, `<name>/SKILL.md` each (CONTRACT § 3.9), for example "skills/". |
| `provides?` | `LinkProvide[]` | Interfaces this app offers to other apps (docs/INTEGRATION.md). |
| `consumes?` | `LinkConsume[]` | Interfaces this app can use when another app offers them; optional unless it says `optional: false`. |
| `sharedData?` | `SharedSetDef[]` | Sets of its own data the app offers to other apps (developer/shared-data.md). |
| `retention?` | `RetentionDecl[]` | How long the app's own `storage.kv` data may be kept, per data class (CONTRACT § 2 "Retention"). |
| `kind?` | `AppKind` | Optional declared kind. The kind is derived from the rest of the manifest (`deriveKind`); a kind that disagrees is an install error. Old hosts ignore it. |
| `extends?` | `Extends[]` | Plugins and packs: the host app extension points this package attaches to. |
| `extensionPoints?` | `ExtensionPoint[]` | Apps: where add-ons may add something (`./extensionPoints`). An add-on names one of these points in its own `extends`. |
| `contributes?` | `Record<string, unknown>` | Plugins: what the package adds to each extension point, keyed by point id. The shell checks it against the point. |
| `webExtension?` | `Record<string, unknown>` | Extensions: the WebExtension that runs inside a browser engine (shape settled by AK12). |
| `pack?` | `PackBlock` | Packs: `{type, engine \| languagePack \| theme}`. A pack never has `entry.worker`. |
| `background?` | `BackgroundBlock` | Services and background work: triggers, budgets, consent (AK11; `./background`). |
| `surfaces?` | `SurfaceDef[]` | Where the app shows up (status line, settings page, ...) and what each place may use (AK7; `./surfaces`). |
| `topbar?` | `TopbarBlock` | Fixed top-bar actions shown while the app is focused (AK17; `./topbar`). |
| `launcher?` | `LauncherBlock` | Commands this package adds to the launcher (CONTRACT § 2 "Launcher commands"; `./launcher`). |
| `intro?` | `IntroBlock` | A short note shown once to each person the first time they open this version (Labs: First look; plain text only). |
| `devKeys?` | `string[]` | Public Ed25519 keys allowed to patch this install, or ["*"] for everyone. |
| `engine?` | `EngineBlock` | Engine packs, the older way: the engine block at the top level (CONTRACT § 3.6). New packs use `pack.engine`; read it with `engineBlock(manifest)`. |
<!-- sdk:end -->

| Field | Required | Rules |
| --- | --- | --- |
| `schema` | yes | Exactly `"mini.app/v1"` |
| `id` | yes | Reverse-DNS, `[a-z0-9.-]`, 3 to 100 characters, must contain a dot. Unique per portal. Another publisher cannot take an id that is already installed (`conflict`, `app_id_taken`) |
| `name` | yes | Shown in the sidebar, the Library and the install review |
| `version` | yes | Semver (`1.2.0`, prerelease allowed). A package with a higher version is an update |
| `publisher` | yes | `{id, name}`. `name` is the display string people see |
| `description` | no | One or two sentences for the Library |
| `icon` | no | Path of an SVG inside the package, normally `icon.svg`: a 16-pixel grid, `stroke="currentColor"`, no fills |
| `iconLayers` | no | 1 to 12 paths of SVG layers inside the package, back to front; the host serves layer n at `/api/v1/apps/{id}/icon/{n}`. See [App icons](app-icons.md) |
| `category` | no | `browser`, `agent`, `developer`, `productivity`, `communication`, `data`, `admin` or `other` (default `other`) |
| `entry` | apps, services, plugins | `{ui?, worker?, widgetWorker?}`: package paths such as `ui/index.html` and `worker.js`. `widgetWorker` (**New**, optional) is a second, small worker for what the app's own widgets read: see [widgets](widgets.md). Views need `entry.ui`; worker actions need `entry.worker`. Packs and extensions leave it out (a pack must not have a worker) |
| `roles` | no | Where the app can run: `desktop`, `server`. Default `["desktop"]`. Recorded today; the host does not refuse on it yet |
| `minHost` | no | The oldest Mini this app works with (semver, inclusive). An older Mini refuses the install and the update: "Name (id) needs Mini X or newer…". |
| `maxHost` | no | The newest Mini this app works with (semver, inclusive). A newer Mini refuses the install and the update: "Name (id) works with Mini X or older…". Plain versions, not ranges; a value that is not a version, or a `minHost` above the `maxHost`, is a manifest error. Pre-release versions sort below their release and build metadata is ignored. |

| `hostApi` | no | Rust semver requirement checked alongside `minHost` against the running Mini version. For example, `>=0.1.1-beta.1, <0.2.0` admits Mini 0.1.1-beta.1. Install refuses invalid or incompatible ranges. |

A pre-release is below its release: Mini `0.1.1-beta.1` is older than `0.1.1`, so `"minHost": "0.1.1"` refuses it. An app that should also run on pre-releases of that version declares the pre-release itself, for example `"minHost": "0.1.1-beta.1"` (this accepts `0.1.1-beta.1`, `0.1.1-beta.2` and `0.1.1`). The range is checked at install, update, developer-mode link and bundled-copy refresh only. An app that is already installed keeps running when Mini is upgraded past its `maxHost`; it is not checked again until its next update.

Package limits: 50 MB, relative paths only, no `..`, no symlinks.

## Moving your data to a new shape

`dataVersion` is a whole number (default 0) that names the shape of your app's `storage.kv` data. Leave it alone while new
versions can read the old data. When a version stores data in a new shape, raise it and export `migrateData` from `worker.js`
(the manifest is refused with a `dataVersion` above 0 and no `entry.worker`):

```js
// worker.js — version 3.0.0, "dataVersion": 3. Notes used to be plain strings; now they are { text, done }.
export async function migrateData({ from, to }, ctx) {
  for (const key of (await ctx.cap("storage.kv", "list", { prefix: "note:" })).keys) {
    const { value } = await ctx.cap("storage.kv", "get", { key });
    if (from < 2 && typeof value === "string") {
      await ctx.cap("storage.kv", "set", { key, value: { text: value, done: false } });   // shape 1 → 2
    }
    // shape 2 → 3: nothing to change for notes, so a jump from 1 straight to 3 needs only the step above
  }
}
```

What the host does:

- **Once per update, not step by step.** When the installed version has `dataVersion` 1 and the new one has 3, `migrateData` is
  called with `{ from: 1, to: 3 }`: write it so any older number can jump straight to yours. It runs once for every workspace
  that has data for your app, including workspaces of accounts this Mini has since been signed out of, and the person's own
  `storage.person` data (it runs with the workspace `~person`; the same `storage.kv` calls reach it).
- **Once per app, not per install.** Your stored data is shared by every place the app is installed (for the person, in a
  workspace, in a project), so Mini remembers which `dataVersion` the data is in, for the app. The first install or update
  that raises it moves the data; the others find it already moved and do not call `migrateData` again.
- **Before the new version opens.** It runs after the old version's worker and terminals have stopped and before the new
  version is recorded. Until it ends, other writes to your data (the old UI, widgets, the Agent) are refused with "Name is
  updating; try again in a moment."; reads go on.
- **Only `storage.kv`.** Inside `migrateData` the worker can use its own `storage.kv` and nothing else: `net.fetch`, the vault,
  files, other apps and asking the person are refused, whatever your app was granted. The new version's permissions are given
  only after the migration has succeeded. Make the migration work from the stored data alone.
- **Limits.** Each workspace gets 60 seconds. All the stored data together may be at most 16 MB (as stored), because the host
  keeps a copy of it while the migration runs and for a day after.
- **Safe to run again.** If anything fails (an error, the time limit, Mini quitting part-way), the host puts the copy back,
  so the data is exactly what the old version wrote, and runs the migration again from that copy on the next try. A
  migration that is interrupted never leaves half-moved data behind.

What the person sees:

- **On failure:** the update is refused, the old version stays installed with its data, and the update history and the Library
  say "Name 3.0.0 could not move its data to the new version (…), so 2.4.0 stays." The error your migration threw is in
  the brackets, so write messages a person can read.
- **After success:** the history line says how many workspaces were migrated.
- **Rollback:** for a day after the update the person (or a failed start) can go back to the old version. If the new version
  has not written anything yet, the data from before the migration is put back with it. Once it has, the rollback is refused
  ("…has changed its data since it moved it, so going back to 2.4.0 would lose that"), because the old version cannot read
  the new shape.
- **Older shape:** a version whose `dataVersion` is lower than the shape the data is in is refused at install and update ("…reads
  data version 1, but its data has already been moved to version 3, so 2.4.0 stays"). Publish a new version instead. An install
  elsewhere that is still on an older version does not open ("…cannot open its data: a newer copy … has moved the data") until
  it is updated there too. A rollback is refused while such a newer install elsewhere reads the moved data.
- **Too much data:** over 16 MiB, counted across all workspaces, the update is refused before anything changes ("…needs a
  rollback copy of 17825792 bytes across all workspaces. This exceeds the 16 MiB limit by 1048576 bytes. Version 2.4.0
  stays installed."). The person can remove some of the app's data and try again.
- **Backups:** restoring a backup leaves out an app's data when the backup's copy is in another shape than the data here; the
  restore report names the app and why. The retention sweep skips an app while its data is being moved.

A bundled app that Mini refreshes at startup with a higher `dataVersion` goes through the same steps; if its migration fails,
the installed copy stays and the history says why.

## views

<!-- sdk:begin type:ViewDef -->
| Field | Type | Notes |
| --- | --- | --- |
| `id` | `string` | View id, used in `openView` and `?view=`. |
| `title` | `string` | Default pane title. |
| `slots` | `Slot[]` | Where the view may live. |
| `default?` | `Slot` | Where it opens by default. |
| `keepAlive?` | `boolean` | New: never discard this view's frame while hidden. |
| `outsideLinks?` | `boolean` | New: a `mini://open` link clicked outside Mini may open this view. Off when absent. |
| `unlisted?` | `boolean` | New: not offered on its own in the command palette (a view only another app opens, with params). Off when absent. |
<!-- sdk:end -->

- `slots` must come from `full-page`, `pane`, `dock`, `sidebar-panel`, `topbar-island`, `window`. An unknown slot is an install error.
- The first view (`views[0]`) is the app's **main view**: the shell opens it when someone clicks the app, and it answers UI actions that name no view.
- `keepAlive: true` (**New**) opts a view out of being discarded while hidden. The shell keeps up to `core.frames.keepAlive` (default 6) hidden frames and discards the least recently used one, after sending it `lifecycle {state: "discarding"}` and waiting 300 ms. Use it for views that cannot rebuild their state: a terminal session, a running recording. Most views should not.
- `outsideLinks: true` (**New**) lets a `mini://open?app=<id>&view=<view>` link that someone clicked outside Mini (in a browser, a mail, a chat) open this view. Without it such a link opens nothing and the person is told why; the same link pasted into Mini's search still works. Opt in only a view that treats its link params as a place to show: a link from outside is text from a stranger, so the view must not write, send, delete, spend or reveal anything because of it, and must cope with ids that do not exist. Only the params listed for the app in the shell reach the view.
- `unlisted: true` (**New**) leaves the view out of the command palette's list of views. Use it for a view that only makes sense opened by another app with params: a sheet another app opens to save something, a panel about the thing beside it. It still opens through `openView`, intents and links; the app's main view is never left out of the palette this way (the app row opens it).
- A view in `topbar-island` is a small card in the top band. Only `dev.mini.island` (and, until it is migrated away, `dev.mini.voice-island`) may take over the whole band.
- `provides` and `consumes` (**New**, both optional) declare an interface between apps, each entry `{id, version, features?}` or `{id, range, optional?, features?}`; see `docs/INTEGRATION.md` (how Mini apps work together). A host that does not know them ignores them.

## actions

<!-- sdk:begin type:ActionDef -->
| Field | Type | Notes |
| --- | --- | --- |
| `id` | `string` | `name.verb.v1`; unique across installed apps. |
| `title` | `string` | Short, plain-words name shown in requests and to agents. |
| `description?` | `string` | What it does and when to use it. Agents read this. |
| `input?` | `unknown` | JSON Schema for the input. Declare every property. |
| `output?` | `unknown` | JSON Schema for the output. |
| `sideEffect` | `SideEffect` | `none`, `local`, `external` or `destructive`. |
| `handler` | `Handler` | `worker` runs headless; `ui` is answered by an open view. |
| `timeoutMs?` | `number` | Per-call timeout for worker handlers (default 30000, at most 600000). |
| `view?` | `string` | The view that answers a `handler: "ui"` action (a view id; CONTRACT § 5). The shell asks that view's frame first. |
| `reads?` | `"sealed"` | `"sealed"`: returns the person's sealed content; CLI, MCP and cross-app callers need an approval (D7). |
| `asks?` | `"every-time"` | `"every-time"`: the person is asked before every single run Mini's Agent starts, whatever a rule, a mode or an earlier yes says, and only from a chat they are in. Outside agents, other apps and runs with nobody there are refused. The worker's `describeCall` handler says what the run will do (CONTRACT § 4.2). |
| `card?` | `ActionCardHint` | Hints for the approval card (TRUST-SPEC.md 5.8, TRUST-HOST.md Part 2). All optional; the host states the cells. |
| `preview?` | `ActionPreviewText` | What the action would do, as one sentence with `{key}` placeholders from its input, drawn by the shell from what was typed (never by running the app). Optional; invalid ones are ignored. See `./actionPreview` and CONTRACT § 3 "Action previews". |
<!-- sdk:end -->

- `id` looks like `name.verb.v1`: at least three dot-separated parts, the last starting with `v`. Ids are unique across **all installed apps** (`conflict`, `action_id_taken`), so prefix them with something yours: `water.log.v1`, not `log.v1`. A breaking change gets a new version (`water.log.v2`); keep `v1` working for callers that still use it.
- `input` and `output` are JSON Schema objects. Declare **every** property you accept. Agents and external agents get `invalid_input` (`detail.reason: "undeclared_input"`) for keys the schema does not declare, unless the schema sets `additionalProperties: true`. The host also checks `required` and basic types before your code runs.
- `sideEffect` is the class agents are judged by. Choose honestly: see [Actions and agents](actions-and-agents.md).
- `handler: "worker"` runs `worker.js` headless. `handler: "ui"` is answered by an open view with `mini.handle(actionId, fn)`; add `"view": "main"` (only valid with `handler: "ui"`) to name the view that answers, otherwise the main view does.
- `timeoutMs` applies to worker handlers: default 30 000, at most 600 000.

## capabilities

<!-- sdk:begin type:CapabilityRequest -->
| Field | Type | Notes |
| --- | --- | --- |
| `id` | `"storage.kv" \| "storage.docs" \| "storage.person" \| "host.fs" \| "host.git" \| "host.pty" \| "host.process" \| "net.fetch" \| "host.webview" \| "vault" \| "model" \| "condense" \| "actions.invoke" \| "notify" \| "portal.api" \| "shell.views" \| "activity.read" \| "browser.data" \| "schedule" \| "speech" \| "device.microphone" \| "shell.sidebar" \| "host.service" \| "host.metrics" \| "system.read" \| "collab.messages" \| "channels.read" \| "channels.send" \| "host.desktop" \| "skills.write" \| "shell.launcher" \| "shell.settings" \| "web.pdf" \| "net.listen" \| "web.data" \| "web.api" \| "shared.data"` | One of the capability ids. |
| `reason?` | `string` | Plain words for the install review. |
<!-- sdk:end -->

`{ "id": "net.fetch", "hosts": ["api.example.com"], "reason": "Fetch the weather" }`. Everything except `id` and `reason` is a **constraint** specific to the capability. An unknown `id` is an install error. The `reason` is shown to the person on the install review; write it for them, not for you ("Keep your notes on this device", not "kv access").

| Capability | Constraints | Granted |
| --- | --- | --- |
| `storage.kv` | none (namespaced per app and workspace) | Automatically |
| `host.fs` | `roots`: folders (`${workspace}`, `${home}`, `~`, absolute paths); `mode`: `"r"` (default) or `"rw"` | Install review |
| `host.pty` | none | Install review |
| `host.process` | `commands`: exact command names allowed | Install review |
| `net.fetch` | `hosts`: `example.com`, `*.example.com`, `127.0.0.1`; `askLocal`: `true` asks the person about other addresses on their own network | Install review |
| `web.data` | none | Install review, then once for each source |
| `shared.data` | none | Install review, then once for each app and set |
| `host.webview` | none (desktop only) | Install review |
| `host.service` | `commands`: names on `PATH`, absolute paths or `${dataDir}/...` | Install review |
| `vault` | none | Install review, then a request on every use |
| `model` | none | Install review |
| `actions.invoke` | `as: "agent"` for the agent app only | Install review |
| `notify` | none | Automatically |
| `schedule` | none | Install review (the label reads "Run its own actions on a schedule while Mini is open") |
| `shell.sidebar` | none | Automatically once declared |
| `shell.views` | none | Install review: lets the app open other apps' views |
| `shell.launcher` | none | Install review: lets the app read and change the person's launcher |
| `shell.settings` | none | First-party apps |
| `activity.read` | none | Install review |
| `device.microphone` | none | Install review |
| `portal.api` | none | First-party Portal and Team board apps, or by admin rule |
| `browser.data` | none | First-party Browser app |
| `host.desktop` | `apps`: 1 to 20 bundle ids of the programs it may read and press in (`"com.apple.Notes"`); no wildcard, and terminals, password managers and system sign-in windows are refused | Install review, the Labs switch "Hands on the desk", then a request on every use (macOS only) |

Details and examples for each are in the [Capabilities guide](capabilities.md).

## settings

Settings are per-person options that Mini shows in the app's settings page and that your code reads from `mini.settings` and `ctx.settings`.

<!-- sdk:begin type:SettingDef -->
| Field | Type | Notes |
| --- | --- | --- |
| `key` | `string` | Setting key. |
| `type` | `"string" \| "number" \| "boolean" \| "enum" \| "secret" \| "json"` | `string`, `number`, `boolean`, `enum`, `secret` or `json`. |
| `title` | `string` | Label in the settings page. |
| `description?` | `string` | Help text. |
| `options?` | `string[]` | Enum choices. |
| `default?` | `unknown` | Used until the person changes it. |
| `min?` | `number` | Lowest value of a `number`, itself allowed. |
| `max?` | `number` | Highest value of a `number`, itself allowed. |
<!-- sdk:end -->

| `type` | Value | Notes |
| --- | --- | --- |
| `string` | text | |
| `number` | number | `min` and `max` are optional, and each is itself allowed. A `default` outside them is refused at install |
| `boolean` | true or false | |
| `enum` | one of `options` | `options` is a list of strings |
| `json` | any JSON value | For a small structure no other type fits, like a list of templates. 64 KB of JSON text at most. The person edits it as JSON text, so prefer a few plain settings where you can |
| `secret` | text | Read back to views as `{set: true}`; workers read the real value from `ctx.settings` |

A value of the wrong type, a number outside its range, a `json` value over 64 KB, or a key you did not declare, is refused. See [Storage and settings](storage-and-settings.md).

The box for a `json` setting and the range beside a number (`2 to 60`) show once the person turns on "JSON and number ranges in app settings" in Settings › Advanced › Labs. The host checks both either way. A Mini from before these existed installs the app too, but does not check a number's range or the size of a `json` value, so keep reading settings carefully.

## orgSettings

`orgSettings` lets an **organisation** configure your app: org admins set a value for the whole org, workspace admins override it for a workspace, project managers for a project. The effective value is `default`, overridden by org, then workspace, then project.

<!-- sdk:begin type:OrgSettingDef -->
| Field | Type | Notes |
| --- | --- | --- |
| `key` | `string` | Setting key. |
| `type` | `"string" \| "number" \| "boolean" \| "enum" \| "json" \| "text" \| "integer"` | `string`, `text`, `number`, `integer`, `boolean`, `enum` or `json`. |
| `title` | `string` | Label in the Portal. |
| `description?` | `string` | Help text. |
| `options?` | `(string \| { value: string; label?: string; })[]` | Enum choices: strings or `{value, label}`. |
| `default?` | `unknown` | Used when nobody set it. |
| `min?` | `number` | Lower bound for numbers. |
| `max?` | `number` | Upper bound for numbers. |
| `maxLength?` | `number` | Longest string. |
| `levels?` | `("org" \| "workspace" \| "project")[]` | Where it may be set: `org`, `workspace`, `project`. |
<!-- sdk:end -->

```json
"orgSettings": [
  { "key": "dailyGoalMl", "type": "integer", "title": "Daily goal (ml)", "min": 500, "max": 6000, "default": 2000 },
  { "key": "unit", "type": "enum", "title": "Unit", "options": [{ "value": "ml", "label": "Millilitres" }, { "value": "oz", "label": "Ounces" }], "default": "ml" },
  { "key": "teamName", "type": "string", "title": "Team name", "maxLength": 60, "levels": ["org"] }
]
```

- At most 64 entries; `json` values are at most 64 KB. A malformed list is blocked when you publish (`invalid_org_settings`).
- `levels` limits where a key can be set; the default is all three.
- Writes are strict (wrong type, out of range, or an unknown enum option is a `400` with the field named) and reads are forgiving (a stored value that no longer fits is simply not returned and stays stored).
- **Reading them.** The portal serves the effective values at `GET /orgs/{org}/apps/{appId}/config?workspace=&project=`. Today an app reaches that through the `portal.api` capability, which is reserved for first-party apps; a third-party app declaring `orgSettings` gets the admin UI in the Portal app but cannot yet read the values itself. See [Storage and settings](storage-and-settings.md#organisation-settings) and the FAQ.

## widgets

**New** (CONTRACT § 3.7). A widget is data, not a frame: it names one of your own `sideEffect: "none"` actions that returns [`WidgetData`](integrating.md#widgets-on-the-dashboard), and the Dashboard draws it with Mini's own components.

<!-- sdk:begin type:WidgetDef -->
| Field | Type | Notes |
| --- | --- | --- |
| `id` | `string` | Widget id, unique within the app. |
| `title` | `string` | Shown in the gallery and as the default widget title. |
| `description?` | `string` | One line shown in the widget gallery. |
| `action?` | `string` | One of the app's own actions, sideEffect "none", returning WidgetData. May be left out when `source` says where the data comes from (AK19). |
| `sizes?` | `WidgetSize[]` | Grid sizes it supports: `s` 1x1, `m` 2x1, `l` 2x2, `xl` 4x2. |
| `defaultSize?` | `WidgetSize` | The size a new instance gets. |
| `refreshSec?` | `number` | ≥ 30; also refreshed on focus and on demand. |
| `input?` | `unknown` | JSON schema of per-instance settings (the action's input). |
| `privacy?` | `WidgetPrivacy` | How much shows when Mini is locked, shared or on a team display: `public`, `private` (default) or `secret` (AK9; `./redaction`). |
| `placements?` | `WidgetPlacement[]` | Default: `["dashboard"]`. |
| `preview?` | `WidgetData` | Sample data for the Widget Gallery: static, never fetched. |
| `detailAction?` | `string` | A second `none` action returning WidgetData, drawn in a detail sheet. |
| `detail?` | `WidgetDetail` | Or a view of the app to open on a click. |
| `source?` | `WidgetSource` | Where the data comes from when it is not simply `action`: one of your actions, another app's action, a key of your storage, or a URL on a host you declared. Exactly one of `action` and `source` gives the data. |
| `needs?` | `string[]` | Capabilities the widget's runs may use: fewer than the app has, never more. |
| `options?` | `WidgetOption[]` | What a person may choose about it where they put it ("Choose what it shows…"): at most 4. The answers are the `input` of its runs. |
<!-- sdk:end -->

- `action` must be an action of this app with `sideEffect: "none"`.
- `sizes` are grid cells: `s` is 1x1, `m` 2x1, `l` 2x2, `xl` 4x2.
- `refreshSec` is at least 30; the Dashboard also refreshes on focus and on demand.
- `input` is a JSON Schema for per-instance settings; the Dashboard shows a small form for it and passes the values as the action's input.
- `options` is what a person may choose about the widget where they put it (which note, how many days): see [Let people choose what it shows](widgets.md#let-people-choose-what-it-shows).
- `placements` (`topbar`, `sidebar`, `dashboard`; default `dashboard`), `preview`, `detail` or `detailAction`, `source` and `needs` are explained in [Widgets: where they go and what they cost](widgets.md).

## topbar and widget privacy

**New** (CONTRACT § 2 "Top-bar actions", § 3.7 "Presentation levels"; the guide is [Top-bar actions and widget privacy](top-bar-and-privacy.md)). `topbar.actions` lists up to 12 of your own actions to show as buttons in the top band while your app is focused (five at a time, the rest behind More). `widgets[].privacy` is `public`, `private` (the default) or `secret` and decides how much of a widget Presenting mode, the lock screen and team views draw.

`topbar.activities` (AK18) declares up to 8 alerts that Mini starts from a trigger (your app's own event, one of its schedules, or an allowed host event) under the person's consent, Do Not Disturb, mute and rate limits. The guide is [Alerts in the top bar](activities.md).

## launcher

**New** (CONTRACT § 2 "Launcher commands", § 5 "Launcher screens"; the guide is [Commands and screens in the launcher](launcher.md)). `launcher.commands` adds up to 20 rows to Mini's launcher. Each runs one of your actions (`mode: "run"`), opens one of your views (`"open"`), or asks one of your actions for a list or a detail that Mini draws in the launcher (`"screen"`).

## intro (Labs: First look)

**Labs, off by default.** An app can introduce itself, or what changed, with a short note that each person sees once, the first time they open each new version: a small blue card over the app's pane with a badge, a bold title, one line of text and **Got it**. People see it only with **Labs › First look** turned on (Builder's `labsFirstLook` setting, also in Settings › Advanced › Labs); with it off nothing is drawn and the field is ignored.

```json
"intro": {
  "badge": "New",
  "notes": [
    { "title": "Notes has a pane", "body": "Open it beside your mail to keep notes while you read." },
    { "title": "Tags", "body": "Tag a note from the list to find it later.", "view": "list" }
  ]
}
```

| Field | Required | Rules |
| --- | --- | --- |
| `notes` | yes | 1 to 3 notes, shown as steps ("1 of 2", **Next**, then **Got it**) |
| `notes[].title` | yes | 1 to 60 characters, one line |
| `notes[].body` | yes | 1 to 200 characters, one paragraph |
| `notes[].view` | no | One of your `views`: the note shows only while that view is open. Absent: any view |
| `badge` | no | 1 to 12 characters, for example `New` |

- Every field is **plain text**: no Markdown, HTML or links, and no control characters (line breaks or tabs). Mini draws it as text and never follows or runs anything in it. Lengths count characters, not bytes.
- What was seen is kept on the person's device, per app and version. A new `version` shows the note again, so change the note when you change what it says; leave `intro` out of a version that has nothing new to say. A note for a view the person has not opened yet still shows when they first open it.
- **Got it** or Escape closes it. It never shows over a sidebar panel or a pop-out window, or while the command bar is open.
- In an organisation, the reviewer sees the note, marked new, changed or unchanged, before approving the version (see [Packaging and publishing](publishing.md#publish-to-an-organisation-or-the-public)).

## surfaces

**New** (CONTRACT § 3.14; the full guide is [Surfaces](surfaces.md)). A surface is a place your app shows up in Mini besides its own views: a one-line status in the sidebar footer, a page inside Settings. The person switches each one on or off, and each gets a token that can use only what its `needs` lists.

<!-- sdk:begin type:SurfaceDef -->
| Field | Type | Notes |
| --- | --- | --- |
| `id` | `string` | Unique within the app: lowercase letters, digits and `-`. |
| `type` | `SurfaceType` | `status`, `settings-page`, `widget`, `view` or `activity`; Mini draws `status` and `settings-page` today. |
| `title` | `string` | Shown in the person's picker. |
| `description?` | `string` | One line in the picker. |
| `view?` | `string` | settings-page: the view drawn as the page (it must list the `settings-page` slot). status: the view a click opens. view: the view. |
| `action?` | `string` | status: one of the app's own actions (side effect `none`, worker) that answers with `StatusData`. |
| `widget?` | `string` | widget: the id of one of the app's widgets. |
| `placement?` | `StatusPlacement[]` | status: where it may be drawn; the first is the default (absent: `sidebar-footer`). |
| `defaultOn?` | `boolean` | Suggested at install; the person can change it at once (absent: off). |
| `refreshSec?` | `number` | status: seconds between looks while visible (2 to 3600, default 5). |
| `privacy?` | `SurfacePrivacy` | `public` (default), `private` or `secret`: how a later presentation level treats it. Recorded now. |
| `needs?` | `string[]` | What the surface may use, each one also declared by the app: `id`, `system.read:cpu,mem` or `host.metrics:manage`. |
| `section?` | `string` | settings-page: take the place of a core Settings section. |
| `sizes?` | `string[]` | widget: the sizes it supports (lane P2b). |
| `relevance?` | `Record<string, unknown>` | widget: when it is relevant (lane P2b). |
<!-- sdk:end -->

- At most 8 surfaces; ids are unique. `type` is `status`, `settings-page`, `widget`, `view` or `activity`; Mini draws `status` and `settings-page` today.
- `status` needs `action`: one of your own `sideEffect: "none"`, `handler: "worker"` actions that returns a short line. `settings-page` needs `view`, and that view must list the `settings-page` slot.
- `needs` names capabilities your app also declares. `system.read:cpu,mem` and `host.metrics:manage` narrow those two further; a surface cannot need a field or `manage` the app did not declare.

## intents

**New** (CONTRACT § 3.8). An intent declares that your app can receive content from other apps ("send to...").

<!-- sdk:begin type:IntentDef -->
| Field | Type | Notes |
| --- | --- | --- |
| `intent` | `StandardIntent \| (string & {})` | A standard intent such as `share.url`, or your own `vendor.thing`. |
| `title` | `string` | The line the chooser shows, for example "Save to Notes". |
| `action?` | `string` | Run this own action headless; `data` is its input (renamed by `map`). |
| `view?` | `string` | Or open this own view with `params: {intent, data}`. |
| `map?` | `Record<string, unknown>` | Input key → "$.path" into data, a template "{$.title}\n{$.url}", or a literal. |
| `result?` | `{ view: string; params?: Record<string, unknown>; }` | Only with action: which own view shows what the action made. `params` values are "$.path" or templates into the action's OUTPUT. After a send the shell then offers "Open". |
| `schemes?` | `string[]` | Only for data with a url: the URL schemes taken (["file"]). Empty: any. |
| `types?` | `string[]` |  |
| `extensions?` | `string[]` |  |
<!-- sdk:end -->

```json
"intents": [
  { "intent": "share.url", "title": "Save to Notes", "action": "notes.create.v1", "map": { "text": "$.url" } },
  { "intent": "ask.agent", "title": "Ask the Agent", "view": "panel" }
]
```

Each intent points at exactly one of your own **actions** (run headless; the intent data is the action's input, reshaped with `map`) or your own **views** (opened with `params: {intent, data}`). Delivery goes through the dispatcher **as the sending app**, so your rules and approvals apply. With an action, `result` names the view that shows what it made (`{"view": "main", "params": {"noteId": "$.id"}}`, read from the action's output), so Mini can offer **Open** after the send. The standard intents and their data are in [Integrating with Mini](integrating.md#intents-send-to).

## skills

**New** (CONTRACT § 3.9). `skills` is a folder inside your package whose sub-folders each hold a `SKILL.md`: instructions the Mini Agent can follow, shown to the person as `/name` in the Agent's composer and listed (name and one-line description) in the Agent's prompt.

```json
"skills": "skills/"
```

```markdown
---
name: weekly-report
description: Write this week's report from the tracker.
---
1. Run tracker.list.v1 for the last 7 days ...
```

The path must stay inside the package (no `..`, no absolute or drive path, no backslashes); the host re-checks every file it reads and skips symlinks, files over 64 KB and anything that is not UTF-8. A skill is guidance only: the Agent still asks Mini before every action it takes, so a skill cannot grant anything. The person's own skills live in `<profile>/skills/<name>/SKILL.md` and win a clashing name.

## kind, extends, pack (see [Kinds of packages](kinds.md))

| Field | Rules |
| --- | --- |
| `kind` | Optional: `app`, `plugin`, `service`, `pack` or `extension`. The kind is derived from the rest of the manifest; a declared kind that disagrees is an install error. Older hosts ignore it |
| `extends` | Plugins and packs: `[{app, point, range}]`, at most 16. `app` is the host app id, `point` a dotted lowercase point id, `range` a version range with full versions. With a view in a top-level slot it is an install error: a plugin has no screen of its own |
| `contributes` | Plugins: what is added to each point, keyed by point id. Carried as raw JSON; the shell checks `palette.commands` (developer/kinds.md) and no other point yet |
| `pack` | Packs: `{type, engine \| languagePack \| theme}`; `type` is `engine`, `language`, `theme` or `skills`. Exactly the block the type needs; a skills pack needs `skills`. A pack never has `entry.worker` |
| `webExtension` | Extensions: an object, for example `{ "root": "extension/" }` (provisional) |
| `background` | Services: an object; makes the package a service. Not run yet |

## engine (engine packs)

Browser engine packs carry an engine block (protocol `mini.webview/1`, per-platform artifacts with `sha256` and `size`), raw JSON checked by the host and documented in `docs/CONTRACT.md` § 3.6. Write it as `pack.engine` with `pack.type: "engine"`. Packs written before the `pack` block keep it at the top level as `engine`; that still works and derives as a pack. Ordinary apps never use either.

`mini app schema` writes the JSON Schema of the whole manifest for your editor, and `mini app check` runs the install checks on a package ([The command line](cli.md)).

## What the host and the build reject

| Problem | Where it fails |
| --- | --- |
| `schema` is not `mini.app/v1`, bad `id`, bad `version`, empty `name` | Build and install |
| A slot that does not exist | Install |
| `views` without `entry.ui`; a `handler: "worker"` action without `entry.worker` | Install |
| A worker action declared in the manifest but not exported by `worker.js` | Build |
| An action id that is not `name.verb.vN`, or appears twice | Build and install |
| An action `view` that is not one of your views, or set on a worker action | Install |
| An unknown capability id | Install |
| An `intro` with no notes or more than 3, an empty or too long title, text or badge, a control character in one, or a note `view` that is not one of your views | Install |
| A kind problem: a plugin with a view, nothing contributed, a declared `kind` that disagrees, a pack with a worker, a bad `pack` or `extends` | Build, `mini app check` and install |
| A `skills` path that leaves the package (`..`, absolute, drive or backslash) | Install |
| `minHost` newer than this Mini, or `maxHost` older than it | Install, update and developer-mode link |
| `dataVersion` above 0 without `entry.worker`; a `dataVersion` lower than the installed version's | Install and update |
| `migrateData` failed, timed out, or the stored data is over 16 MB | Update (the old version stays) |
| An `entry.ui`, `entry.worker` or `icon` file missing from the package | Pack and install |
