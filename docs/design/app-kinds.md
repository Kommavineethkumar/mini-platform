# App kinds, surfaces, widgets and the Mini App Builder (design)

Written 2026-11-08; updated 2026-11-08 with the owner's answers to Q1-Q8 (decisions D24-D31 in `docs/DECISIONS.md`) and to the five defaults (D32). Design only: no code, manifest, test or other file was changed and nothing was committed. I read CONTRACT §§ 1-3.12, 4-7, INTEGRATION, DECISIONS, PARITY_PLAN § 1.9, `docs/research/ide-language-packs.md`, `apps/dashboard`, `developer/**`, `tools/create-app.mjs` and `mini app new|pack` (`crates/mini/src/main.rs`). External facts were read from the linked primary pages on 2026-11-08; where a page did not say something I say "not verified". `dev.mini.sysmon` is being built by another agent and is not in the repository yet, so the sysmon parts are a target for it, not a description of it.

## 1. The owner's ideas and how I read them

| # | Said | Read as | Where answered |
| --- | --- | --- | --- |
| 1a | "Everything as app", but plugins, extensions, background apps | One package format, one manifest, one Library. "Kind" is a classification of what a package contributes and where it runs, not a second system | § 2, § 3 |
| 1b | "Sub mini apps ... plugins on top of another mini app"; "like mods for Claude Code / the Claude desktop app" (D25) | A **plugin** (UI word: **Add-on**, D24) belongs to one **host app** and tweaks it: UI in host-declared slots and/or background code, never free access to the host | § 3, § 4 |
| 1c | "Extensions are used in the browser" | **Extension** = a standard WebExtension that runs in a browser engine (PARITY EX1-EX7) | § 3 |
| 1d | "Background mini apps" | **Service** = headless worker: schedules, triggers, helpers | § 3, § 9 |
| 1e | "Must be in the Library"; "how we associate a plugin with its app" | One catalogue with kind filters and "works with" links; association is `extends` | § 5 |
| 2a | "Widgets in the centre with details" | Dashboard canvas; a click opens a detail panel or the app's view | § 7 |
| 2b | "Proactively show the same things with limited security" | Apps may *suggest* a widget at a lower presentation level, rate-limited, host-enforced | § 7.3, § 7.4 |
| 2c | "Pinned" actions | A Dashboard tile that runs one action | § 7.2 |
| 2d | "Gallery of widgets for each app" | Widget Gallery: per-app tab and a global picker | § 7.1 |
| 5a | "Each mini App can have its set of widgets" shown "in certain areas" (clarified 2026-11-08, D23) | Widgets are declared per app in the manifest and placed on the top bar, the sidebar or the Dashboard (plus the lock-screen and island levels) | § 7.0 |
| 5b | Top bar: some actions "fixed", most "proactive", like "live activities and dynamic island" | Two kinds of top-bar app actions: a **fixed** contextual strip shown whenever the app is focused, and **proactive** activities shown when an event happens (built on CONTRACT § 3.11) | § 7.5 |
| 5c | "Gallery of widgets ... in the sidebar or in the dashboard" | Widget Gallery of every installed app's widgets (and Library apps not yet installed) with previews; add to sidebar or Dashboard | § 7.1 |
| 5d | "A lightweight runtime of that mini app" to show information | Widgets render from data drawn by the shell; the app's worker or a declared data source feeds them; no app frame is loaded | § 7.6 |
| 3 | Sysmon: sidebar bar OR settings page OR widget "based on usage" | One app, several **surfaces**, chosen by the person. "Based on usage" has two readings and both are covered: the person picks what fits how they use it, and the app may suggest the widget when usage crosses a threshold | § 6, § 7.3 |
| 4a | "Document the programming structure" | New developer pages, § 10 | § 10 |
| 4b | "Mini App Builder" (D31) | A builder app with manual, functional tools and an optional agent; builds apps, add-ons, themes and widgets; team and org sharing | § 5.4, § 9.2 |
| 4c | "Small indication in the app if there is an update, let people install it" (D28) | A distinct update icon on the app (sidebar, launcher, Library); hover tip; click updates; no silent auto-update | § 5.3 |
| 4d | "Screens we can find inside" | Screenshots and an "Inside this app" list (views, widgets, actions) in the listing | § 5.2 |

## 2. Principles

1. **One package, one manifest, one Library.** A kind never needs a second installer, store or permission model. Fields are additive to `mini.app/v1`; an older host ignores them and shows the package as an app.
2. **Surfaces are orthogonal to kinds.** What a package *is* (kind) and where it *shows up* (surface) are separate questions. Any kind may contribute to any surface it is allowed (§ 6).
3. **Data before frames.** Widgets, sidebar entries, status items, activities and plugin contributions are validated data drawn by Mini's components. A frame is the exception, not the default.
4. **Association is declared, never discovered at runtime.** The host declares what it accepts, the plugin declares what it adds, the shell checks both before any code runs (the same stance as INTEGRATION rule 2).
5. **A guest never inherits its host's grants.** Not for plugins, not for packs, not for extensions.
6. **A missing, old or failing guest is a normal state of the host.** Same rule as INTEGRATION rule 5.

## 3. Taxonomy

| Kind | One-line definition | Has top-level views | Runs where | Attached to | Contributes via | Example |
| --- | --- | --- | --- | --- | --- | --- |
| **App** | Something the person opens | yes (at least one) | iframe(s) plus optional QuickJS worker | nothing (may `provides`/`consumes` links) | views, actions, all surfaces | Notes, Browser, Terminal, Dashboard |
| **Plugin** (UI word: **Add-on**) | Tweaks one host app through the host's declared extension points: UI in host slots and/or background code | no top-level views; UI only inside host-declared slots (§ 4.5) or a `settings-page` | QuickJS worker; UI as declarative data or a sandboxed frame in a host slot | exactly one host app (`extends`) | `contributes` to the host's `extensionPoints` (data, slots, renderers, themes), plus data surfaces | Vim keys for Editor, a Git panel in Editor, a GitHub import source for Team board |
| **Extension** | A WebExtension that runs inside a browser engine | no | the engine (page, service worker), not Mini's runtime | the Browser app, through the engine | the WebExtension manifest | an ad blocker, a password-manager add-on |
| **Service** | Headless worker that runs on schedules, triggers and helpers | no | QuickJS worker and `host.service` helpers | nothing | `background` block, plus data surfaces (status, widget, activity) | water reminder, sync job, `dev.mini.sysmon`'s collector if split |
| **Pack** | Declarative data and host-managed artifacts for a host; no Mini JavaScript of its own | no (a manage page inside Settings only) | the host reads it; a helper process may run under `host.service` | a host app or the shell (`extends`) | `pack` block: engine, language, theme, skills | `dev.mini.engine.chromium`, `dev.mini.lang.java`, a theme |
| **Surface** (not a kind) | A place a person sees something | n/a | drawn by the shell or a host app | n/a | any kind | sidebar entry, widget, status item (§ 6) |

Kind is **derived** by `mini-contract` (first match wins) and may be declared as `kind` only if it matches; a mismatch is an install error.

| Order | Manifest contains | Kind |
| --- | --- | --- |
| 1 | `webExtension` block | extension |
| 2 | `pack` block (`engine`, `languagePack`, `themes`, ...) | pack |
| 3 | `extends` and no view in a top-level slot (host-slot UI and `background` do not count as top-level) | plugin |
| 4 | `extends` and a view in a top-level slot | **install error**: "A plugin has no screen of its own. Split it into an app and a plugin." |
| 5 | at least one view in a top-level slot (`full-page`, `pane`, `dock`, `window`, `sidebar-panel`, `topbar-island`) | app |
| 6 | worker, actions, schedules or `background` only | service |
| 7 | nothing contributed | install error |

### 3.1 Where the border is

Three tests, asked in this order:

| Test | Question | Answers |
| --- | --- | --- |
| Independence | Would a person install it alone and get value? | yes: app or service. No: plugin, pack or extension |
| Ownership | Who defines the *shape* of what it adds? | one app: plugin. An external standard (WebExtensions): extension. The shell: a surface contribution by any kind. Data the host reads: pack |
| Runtime | Where does its code run? | Mini worker or frame: app, plugin, service. A browser engine: extension. Nowhere in Mini (helper binaries only): pack |

| Situation | Use | Why not the others |
| --- | --- | --- |
| Voice shows its state in the island | **Link** (`provides`/`consumes`, INTEGRATION) | Both apps are useful alone and talk at run time; neither defines the other's shape |
| Recipes saves a page to Notes | **Intent** (§ 3.8) | The sender must not know the receiver |
| Editor gets Java language support | **Pack** extending Editor | Data plus a language server artifact; no Mini JS |
| Editor gets Vim keybindings | **Plugin** | Runs code, meaningless without Editor, Editor defines the point |
| Editor gets a Git panel | **Plugin** with a panel slot (§ 4.5) | UI inside a host-declared slot; no screen of its own |
| A theme for Mini | **Pack** (sub-type Theme), or a theme slot contribution to a host (§ 4.5) | Data only; shared like an app (§ 5.4) |
| Team board imports from GitHub | **Plugin** if the board defines an `import-source` point; otherwise an app with a `consumes` link | Decided by who owns the contribution shape |
| A nightly cleanup of old downloads | **Service** | No screen, no host |
| An ad blocker | **Extension** | Chrome-format package that must run in pages |
| A CPU meter in the sidebar | **App** (with a status surface) or **Service** if it never opens a page | Surfaces do not change the kind |
| An outside MCP server | none (`mcp.json`, § 3.10) | Configured by the person, not packaged; its tools become actions |
| Agent instructions | `skills/` folder in any kind (§ 3.9) | Text, not code |

### 3.2 Naming for people

Library chips and labels: **App**, **Add-on**, **Browser extension**, **Background**, **Pack** (shown by its sub-type: "Engine", "Language", "Theme"). In the manifest, docs and code: `app`, `plugin`, `extension`, `service`, `pack`. Decided (D24): the UI says "Add-on" and the docs say `plugin`, because "Add-on" is the plain-words partner of "Mini apps" and the Library and does not clash with "Browser extension". Docs show both words once in `kinds.md` ("a plugin, called an Add-on in the UI").

### 3.3 What other products do (read 2026-11-08)

| Product | Kinds and borders | Taken | Not taken |
| --- | --- | --- | --- |
| VS Code | One extension format; `extensionKind` `ui` or `workspace` says where it runs ([extension host](https://code.visualstudio.com/api/advanced-topics/extension-host)). `contributes` is declarative JSON ([contribution points](https://code.visualstudio.com/api/references/contribution-points)). `extensionPack` bundles, `extensionDependencies` requires, `engines.vscode` cannot be `*` ([manifest](https://code.visualstudio.com/api/references/extension-manifest)). Languages, commands and views activate without an event since 1.74 ([activation events](https://code.visualstudio.com/api/references/activation-events)) | One format; declarative first; typed points; version range on the host | VS Code extensions share the editor's permissions ([marketplace page](https://code.visualstudio.com/docs/configure/extensions/extension-marketplace)); Mini plugins do not |
| Raycast | Each command has a `mode`: `view`, `no-view` or `menu-bar`; `interval` runs `no-view` and `menu-bar` commands in the background ([manifest](https://developers.raycast.com/information/manifest)). Background refresh: no overlapping runs, timeouts that scale with the interval, a diagnostics view, and for Store installs it starts disabled until the person opens the command or enables it ([background refresh](https://developers.raycast.com/information/background-refresh)). Menu bar commands are macOS only ([menu bar](https://developers.raycast.com/api-reference/menu-bar-commands)). The two pages disagree on the minimum interval (10 s vs 1 min). I found no dashboard-widget surface in the pages read (not verified) | Background consent off by default; overlap guard; "Run now" and diagnostics; modes as a property of a command, so one package can mix | Interval below 1 minute (Mini's `schedule` stays at 1 minute) |
| Obsidian | A plugin is `manifest.json` + `main.js` + a `Plugin` class ([build a plugin](https://docs.obsidian.md/Plugins/Getting+started/Build+a+plugin)). Submission links a GitHub release whose tag equals the manifest version and which carries `main.js`, `manifest.json`, optional `styles.css`; review is automated first ([submit](https://docs.obsidian.md/Plugins/Releasing/Submit+your+plugin)). The pages read describe no permission sandbox (not verified) | Develop in a separate vault (Mini: a Dev scope); reload loop | Full-trust plugins |
| Chrome MV3 | Event-driven service worker that unloads when idle ([service workers](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers)); no remotely hosted code ([MV3](https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3)); a side panel API from Chrome 114 ([sidePanel](https://developer.chrome.com/docs/extensions/reference/api/sidePanel)); an update that adds a warned permission is disabled until accepted ([permission warnings](https://developer.chrome.com/docs/extensions/develop/concepts/permission-warnings)) | The update rule (§ 5.3); extensions keep their own permission language | Nothing to port: Mini does not define a browser extension format |
| Safari / WebKit | `WKWebExtension`, `WKWebExtensionContext`, `WKWebExtensionController` for WebKit-based browsers on macOS 15.4 and iOS 18.4 ([WebKit 18.4](https://webkit.org/blog/16574/webkit-features-in-safari-18-4/)). The article does not say whether any app may use them in its own `WKWebView` (not verified; PARITY EX3 needs a spike) | macOS built-in engine path | Safari `.appex` (needs Apple signing, EX8) |
| WebView2 | `AddBrowserExtension` takes an *unpacked* folder with `manifest.json`; off unless `AreBrowserExtensionsEnabled`; extension popups and icons do not appear because WebView2 has no browser UI ([profile API](https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/win32/icorewebview2profile7), [option](https://learn.microsoft.com/en-us/dotnet/api/microsoft.web.webview2.core.corewebview2environmentoptions.arebrowserextensionsenabled)) | Windows built-in path; Mini must draw the toolbar and popups (EX6) | |
| WebKitGTK | The "WebKitWebExtension" API is a web-process plug-in API, not browser WebExtensions ([bug 179915](https://bugs.webkit.org/show_bug.cgi?id=179915)); I found no browser-extension API (not verified) | Linux: offer the Chromium pack (PARITY EX5) | |
| Figma | Plugin logic runs in a minimal sandbox with no `fetch`, DOM or timers; UI runs in an iframe with browser APIs but no scene access; they only exchange messages; a manifest can limit network domains ([how plugins run](https://developers.figma.com/docs/plugins/how-plugins-run/)) | The split: guest code with host access has no network; guest code with network has no host access | |
| Notion | Four connection types (token, internal, OAuth, public); capabilities say what an integration may do, content access says which pages it sees ([getting started](https://developers.notion.com/docs/getting-started)) | Two separate axes: what actions, and on which data | |
| Android / iOS widgets | Android: information, collection, control and hybrid widgets; sizes planned in buckets; configuration right after placement ([overview](https://developer.android.com/develop/ui/views/appwidgets/overview)); Glance is Compose-based ([Glance](https://developer.android.com/develop/ui/compose/glance)). WidgetKit: widget code is not continually active, reloads are budgeted (about 40 to 70 a day for a widget the person views often), entries at least about 5 minutes apart ([keeping up to date](https://developer.apple.com/documentation/widgetkit/keeping-a-widget-up-to-date.md)); buttons and toggles run App Intents and are inactive on a locked device ([interactivity](https://developer.apple.com/documentation/widgetkit/adding-interactivity-to-widgets-and-live-activities.md)); views marked `privacySensitive` are redacted when the person hides sensitive data on the Lock Screen or Always-On; a whole widget can be hidden until unlock through Data Protection; the gallery shows a preview snapshot with sample data ([creating a widget extension](https://developer.apple.com/documentation/widgetkit/creating-a-widget-extension.md), [privacySensitive](https://developer.apple.com/documentation/swiftui/view/privacysensitive(_:).md)) | Per-widget budgets; sample-data previews; mark-and-redact; inactive actions when locked | Home-screen layout rules |
| macOS menu bar | `MenuBarExtra` (macOS 13) in `menu` or `window` style; an app that only has the extra ends if the person removes it ([MenuBarExtra](https://developer.apple.com/documentation/swiftui/menubarextra.md)) | One surface, two styles (compact menu, richer popover) | |
| Builders | Raycast "Create Extension" with templates, `npm run dev` with hot reload ([first extension](https://developers.raycast.com/basics/create-your-first-extension)); `yo code` and F5 Extension Development Host ([VS Code](https://code.visualstudio.com/api/get-started/your-first-extension)); `shopify app init` and `app dev` with a preview URL ([Shopify CLI](https://shopify.dev/docs/apps/build/scaffold-app)). Retool and Glide advertise AI-assisted app generation; I did not read their documentation, so nothing is taken from them | Scaffold by kind; dev loop with live reload; preview | |
| Update indication | VS Code: an Update button per extension, an `@updates` filter, auto-update on by default with a 12-hour delay (`extensions.autoUpdateDelay`), off for VSIX installs, enterprise policy ([marketplace page](https://code.visualstudio.com/docs/configure/extensions/extension-marketplace)). The page mentions no badge (not verified) | Delay, per-app switch, org policy | |

## 4. Association: host apps, plugins, packs

### 4.1 Model

| Piece | Declared by | Shape |
| --- | --- | --- |
| **Extension point** | host app: `extensionPoints[]` | `{id, version, title, multiplicity, key?, contribution (JSON Schema), calls[], offers[], max?, ui?}`; `ui` (new, D25) declares a UI slot: `{slot, mode, props (JSON Schema), maxSize?}` (§ 4.5) |
| **Extends** | plugin or pack: `extends[]` | `{app, point, range}`: host app id, point id, semver range with full versions (same grammar as `consumes.range`; `*` is rejected by review for hard dependencies) |
| **Contribution** | plugin or pack: `contributes` | `{ "<point id>": [ { id, ... } ] }`, validated against the point's schema at install |
| **Calls** (host to plugin) | point `calls[]` | names the host may call; the contribution maps each to one of the plugin's own actions |
| **Offers** (plugin to host) | point `offers[]` | actions of the host a plugin may call, with a maximum `sideEffect` and an input narrowed by the host (for example "the open file only") |

```jsonc
// Host: apps/editor/manifest.json
"extensionPoints": [{
  "id": "editor.keymap", "version": "1.0.0", "title": "Keybindings",
  "multiplicity": "many",                                  // many | one | one-per-key | chain
  "contribution": { "type": "object", "required": ["id", "title", "handlers"],
                    "properties": { "id": {"type": "string"}, "title": {"type": "string"},
                                    "handlers": {"type": "object"} } },
  "calls":  [ { "id": "key", "timeoutMs": 50 } ],
  "offers": [ { "id": "selection.get", "action": "editor.selection.get.v1", "sideEffect": "none" },
              { "id": "selection.replace", "action": "editor.selection.replace.v1", "sideEffect": "local" } ]
}]
// Plugin: dev.acme.editor-vim
"extends": [ { "app": "dev.mini.editor", "point": "editor.keymap", "range": "^1.0.0" } ],
"contributes": { "editor.keymap": [ { "id": "vim", "title": "Vim", "handlers": { "key": "vim.key.v1" } } ] },
"capabilities": [ { "id": "storage.kv", "reason": "Remember your Vim settings" } ]
```

### 4.2 Rules

| Topic | Rule |
| --- | --- |
| Who loads what | The shell validates `contributes` against the point at install and again when the host or plugin updates. The host app asks the shell (`mini.extensions.list(point)`, `watch`); it never reads another package's files |
| Calls | `mini.extensions.call(point, contributionId, call, args)` goes through the dispatcher as `Actor::App{host}` into the plugin's action; the plugin's rules and approvals apply. Default timeout 2.5 s (like `link.call`); the point may set less |
| Offers | `ctx.host.call(offerId, args)` goes through the dispatcher as `Actor::App{plugin}` into the host's action. Only declared offers exist. The host's action runs with the host's grants but sees only the narrowed input and returns only schema-checked output. A host update that adds an offer shows in the host's review |
| Grants | A plugin's `capabilities` are its own, reviewed at its own install. The host's grants never flow to it. The only bridge is the offers list |
| Install without host | The Library shows "Needs Editor"; Install offers both reviews in one dialog (host first). Not installable if the host is not available in any scope the person can reach |
| Scope | The active host install (INTEGRATION "One app, several installs") is the one plugins attach to. A plugin installed in a wider scope than the host is listed but dormant for people without the host |
| Effective state | `active = plugin.enabled && host.enabled && host has the point && point.version satisfies range && plugin granted` |
| Disable host | Plugins become **dormant** (kept, grayed, "Editor is off"). Re-enabling the host reactivates them |
| Uninstall host | Dialog lists the plugins and packs; default removes those with no other host, "Keep them" leaves them dormant |
| Host update, point major bump | Range no longer satisfied: plugin goes dormant with "Needs update". The host's update review lists "These plugins will stop working: ...". The Library offers the compatible plugin update if one exists. A major bump ships as a new point id next to the old one for one release, as INTEGRATION rule 8 asks |
| Plugin update | Same install path and review as any update (Chrome's rule: new permissions need acceptance) |
| Per workspace | Enable and disable per scope, using the existing scope model |
| Order and conflicts | `many`: all active, ordered by the person's list in the host's Plugins page, default publisher order then id. `one`: exactly one active, the person chooses, default highest version then lower id (INTEGRATION). `one-per-key`: one per `key` value (a language id). `chain`: a pipeline; plugins may hint `after`/`before`, the person has the last word. Contribution ids are namespaced `pluginId/id`. A second plugin for a `one` point installs but stays unselected, with "Replaces X?" |
| Failure isolation | Each call is time-boxed and its output validated. Three consecutive failures within 60 s pause the plugin (`pausedReason`, event `extension.paused`, activity row), reusing the routines `pauseAfterFailures` idea (CONTRACT § 3.3). The host treats "plugin failed" like "no plugin". A crash never reaches the host's frame |
| Sandbox | Plugin code is a QuickJS worker (64 MB, 30 s limits, no network or filesystem except through its own grants). Plugin UI exists only in slots the host declared in `ui` (§ 4.5): declarative data drawn by the shell, or a separate sandboxed iframe with its own token and CSP, mounted by the shell inside the host's slot, never inside the host's frame. No plugin code ever runs in the host's frame or reads the host's DOM |
| Org control | Policy `plugins.allow` / `plugins.block` (lists of ids or publishers), `plugins.ui` (`frames`, `declarative-only`, `off`; default `frames`) and `apps.allowKinds`; org-required plugins show as managed |
| Agent | Plugin actions are actions: rules, Ask/Full/Read and requests apply. A plugin cannot raise its own side-effect class above what its manifest declares |

### 4.3 How this fits provides / consumes

| Relation | Direction | Coupling | Negotiated | Use when |
| --- | --- | --- | --- | --- |
| `provides`/`consumes` (link) | peer to peer | none: each side works alone | at run time (`link.hello`), brokered | two independent apps cooperate |
| `extends` + `extensionPoints` | guest to host | guest is useless without host | at install and on every update, then per call | the host defines the shape of what is added |
| Intents | sender to any handler | none | at send time, chooser | "send to ..." |
| Core surfaces | any kind to the shell | none | at install | sidebar, widget, status, activity (§ 6) |

A plugin may also `consume` links, and a host may `provide` links. Extension points reuse `range_matches`; the shared fixture file gets `extends.cases.json` next to `link-ranges.cases.json`, so Rust and TypeScript cannot drift.

### 4.4 What a plugin may do (decided 2026-11-08, D25)

A plugin works like a mod for a desktop app (Claude Code mods, mods for the Claude desktop app): it tweaks the functionality of its host, and what it adds is **UI, background code, or both**. The host decides where; the shell enforces.

| Capability | Allowed | How |
| --- | --- | --- |
| UI in host slots | yes | into slots the host declared in `extensionPoints[].ui` (§ 4.5) |
| Background code | yes | the plugin's QuickJS worker answers the point's `calls`, may run a `background` block (§ 9.1) and exists only while the host is enabled; stops when the host stops |
| Call host actions | only declared `offers` | narrowed input, schema-checked output (§ 4.2) |
| Own settings page | yes | `settings-page` slot |
| Data surfaces (status, widget, activity) | yes | like any kind (§ 6.1); a plugin never adds to another app's fixed top-bar strip |
| Arbitrary DOM access to the host | **never** | no selector, no script injection, no stylesheet outside a declared theme slot, no reading host frame content |
| A top-level screen of its own | **never** | install error of § 3 (split into an app and a plugin) |

### 4.5 UI extension points and isolation

| Slot type | What the host gets | Plugin supplies | Default mode |
| --- | --- | --- | --- |
| `panel` | a region (side, bottom) with a title and size limits | declarative UI tree, or a frame | declarative |
| `toolbar-item` | a button, toggle or menu in the host's toolbar | `{icon, title, action}` data | declarative only |
| `statusbar-item` | a compact text/icon item | `{text <= 24, icon, tint, menu}` data | declarative only |
| `renderer` | a place the host asks "draw this content" (a file type, a block, a chart) | a declarative tree or frame for the given input | frame allowed |
| `context-menu` | items for the host's menus | `{title, action}` data | declarative only |
| `settings-section` | a block inside the host's settings | declarative form | declarative |
| `theme` | host-declared design tokens (colours, spacing, fonts) | a token map; no CSS, no JS | data only |

```jsonc
// Host point with a UI slot (Editor)
{ "id": "editor.panel", "version": "1.0.0", "title": "Panels", "multiplicity": "many",
  "contribution": { "type": "object", "required": ["id", "title"] },
  "ui": { "slot": "panel", "mode": "either", "maxSize": {"w": 480, "h": 800},
          "props": { "type": "object", "properties": { "file": {"type": "string"} } } } }
// Plugin
"contributes": { "editor.panel": [ { "id": "git", "title": "Git", "ui": { "mode": "frame", "view": "git-panel" } } ] }
```

| Rule | Detail |
| --- | --- |
| Declared both ways | The host lists slots; the plugin lists what it fills. The shell checks both at install and on every update. A plugin cannot fill a slot the host did not declare |
| Declarative first | Data drawn by Mini's own components (lists, forms, buttons, text, charts). Cheapest, redactable, themeable, no extra frame. A frame is allowed only when the point's `ui.mode` is `frame` or `either` |
| Frame isolation | A separate iframe: opaque origin (sandbox without `allow-same-origin` to the host), own token and CSP, no network except the plugin's own grants, mounted by the shell inside the slot's box. It cannot navigate or resize beyond `maxSize`. It talks only to its own worker and to the host's declared `props` and `offers`, by validated messages. The host frame never receives plugin markup or script |
| Host to plugin data | Only the point's `props` schema (for example "the open file's path"). The host adds nothing else; a field not in the schema is dropped |
| Redaction | Plugin UI follows the presentation levels of § 7.4: locked or shared means plugin frames are replaced by a placeholder and declarative items marked `private` are redacted |
| Budget | Frames mount only while the slot is visible; no fixed limit on add-on frames per host per window; one frame at most 64 MB; hidden frames are unloaded. Overruns pause the plugin as in § 4.2. **Performance warning (D32):** when three or more add-on frames are mounted at once in a window, the host app's add-on settings and the Library show a warning with the count and a link to System Monitor; nothing is refused |
| Review | Install lines name each slot: "Adds a panel to Editor", "Adds a toolbar button to Editor", "Can show its own page inside Editor" (frame) |
| Org | `plugins.ui: declarative-only` refuses frames; `off` refuses all plugin UI |
| Failure | A slot whose plugin fails shows a small "Add-on paused" row; the host's own UI never changes |

## 5. Library

### 5.1 One catalogue

| Feature | Behaviour |
| --- | --- |
| Kind filter | Chips: All, Apps, Add-ons, Browser extensions, Background, Packs; combined with the existing tabs (Apps, Installed, Updates) and scope filter |
| Works with | App detail: "Add-ons and packs for this app (n)" and "Needs: ..." for `consumes`. Add-on detail: "Works with Editor 1.2+" with Install both. Extension: "Works in Chromium engine; macOS and Windows built-in engines: yes/no" from `/api/v1/engines` features |
| Grouping | A plugin appears under its own card and inside the host's "Add-ons" tab; it never appears twice in search |
| Installed view | Per host: the active plugins, order, pause reasons, one switch each; the performance warning of § 4.5 when three or more add-on frames are mounted |
| Org-managed | A "Managed" shelf for `required` items: no uninstall, version pin shown, "Your organization updates this". Org policy decides auto-update (§ 5.3) |

### 5.2 Listing content ("screens we can find inside")

Listing material lives **in the package** under `listing/`, so it is covered by the package `sha256`, works offline and is reviewed with the version. It counts toward the 50 MB limit.

| Item | Rule |
| --- | --- |
| `listing/screenshots/*.png\|webp` | **in the package (decided, D30)**; up to 6, 2 MB each, with alt text in `listing/listing.json`; the Builder captures them from the dev preview |
| `listing/listing.json` | `{summary (140), keywords (8), homepage?, support?, license?, screenshots: [{file, alt, surface?}], whatsNew?}` |
| `CHANGELOG.md` | its top section is the "What's new" shown in the update dialog |
| "Inside this app" | generated from the manifest, not written by hand: views, widgets (with sample previews), actions (titles), schedules, extension points, plugins it extends |
| Permission summary | the existing review lines, in plain words, before install |
| Provenance | publisher, scope, source, signed or not (CONTRACT § 1 signing is still later), and "Created with the Builder agent" when `generator` is set (§ 9) |

### 5.3 Updates (decided 2026-11-08, D28)

The update indicator is **one simple, visually distinct icon** (a small filled badge with an upward arrow, a different shape and colour from unread dots and status tints), drawn by the shell, so it works for apps that do nothing.

| Surface | What the person sees |
| --- | --- |
| The app on the sidebar, in the launcher and in the Library card | The update icon on the app's icon. **Hover** shows the tip "Update available - click to update". **Click** updates |
| App title menu | "Update to 1.3.0 - What's new" (top of `CHANGELOG.md`) |
| Library | The Updates tab count, the card icon and button |
| Plugin of an updated host | "Needs update" when the host's point version moved (§ 4.2) |
| Click behaviour | **No new permissions and not a point major bump:** the click updates at once, no dialog; the new version loads when the view is next opened, or "Update now" reloads it. **New permissions:** the click opens the review dialog with the added lines marked (exists, `logic.ts` `previous`); nothing installs until accepted (Chrome's rule). **Failure:** the icon turns into a small error chip with the text; the old version keeps working |
| Default | **Click to update. No silent auto-update by default** |
| Policy | Setting per app: `click` (default, shows the icon), `auto-safe` (opt-in only: updates without new permissions after a 12-hour delay like VS Code), `off` (no icon, check in Library only). Org policy `apps.autoUpdate` and a version pin for managed apps (the org may require auto for org-required apps). Packs with big artifacts stay click-only |
| Accessibility | The icon has the label "Update available", is reachable by keyboard, and the tip also shows on focus |

### 5.4 Publishing, sharing and approval (decided 2026-11-08, D26 and D31)

| Role | May do | May not |
| --- | --- | --- |
| **Owner** (Mini's owner) | Publish to the **global first-party catalogue** (the only publisher there) | |
| **Organisation** | Publish to the organisation: the item is shared **via the portal to every workspace the person belongs to**, appears in the Library shelf "From your organisation", and may be set `required` (managed) | Publish to the global catalogue |
| **Team member** | **Build and share within their team by themselves**, with no approval: the item appears in the team's shelf for team members | Share beyond the team without approval |
| **Workspace admin** | Approve or reject items that a person published beyond their team or to other workspaces; pin a version; set org policy; withdraw an item | Nothing beyond the rule above: an admin may approve an item they published themselves (default; an org can turn this off with `sharing.selfApprove`) |
| **Any person** | Install what they can see; personal and dev scopes need no one | |

Applies to apps, add-ons (plugins), packs, **themes** and widgets (a widget ships inside an app; a widget-only app is a normal app). Themes are shared exactly the same way.

| Step | State | What happens |
| --- | --- | --- |
| 1 | Draft | Built in the Builder (dev scope). Visible to the author only |
| 2 | Team | "Share with my team": immediate; each member still sees the permission review when they install |
| 3 | Submitted | "Publish to other workspaces / organisation": the person publishes; state `pending approval`; the author sees the status in the Builder and the Library |
| 4 | Approved | A workspace admin sees the manifest review lines, the diff from the previous version, the declared permissions and the `generator` marker, then approves. The package is then listed by the portal for every workspace the author belongs to |
| 4b | Rejected | A reason (140) returns to the author; nothing is published |
| 5 | Update | A new version restarts at step 3 if it adds permissions, slots or surfaces; otherwise it follows the approval already given (admin can force re-approval) |

Rules: the global catalogue never receives items from these flows; approval is per item and version, not per person; publishing always needs a human click and the agent can never publish or approve (§ 9.2); an org can turn the flow off, require two admins (`sharing.requireAdminApproval`), or stop admins approving their own items (`sharing.selfApprove`); signing (CONTRACT § 1) is still later and is shown as "not signed" in the listing until then.

## 6. Surfaces and multi-surface apps

### 6.1 Surface catalogue

| Surface | Owner of the pixels | Form | Who may contribute | Person controls | Status today |
| --- | --- | --- | --- | --- | --- |
| View in `full-page`, `pane`, `dock`, `window` | app frame | frame | app | open / move | CONTRACT § 2 |
| Sidebar entry | shell | data (`shell.sidebar`) | any kind | pin, close, group | § 3.4 |
| Sidebar panel | app frame | frame | app | show / hide | slot exists |
| **Status** (compact bar) | shell | data `{icon, text, progress, tint, menu}`, placement `topbar` or `sidebar-footer` | any kind | show, hide, placement | topbar only via `notify/status`; `sidebar-footer` is new (AK7) |
| Widget | shell (top bar, sidebar, Dashboard) | data (`WidgetData`) | any kind | add from the gallery, place, size, remove | § 3.7; placements `sidebar` and `topbar` are new (AK8, AK19) |
| **Top bar action strip** (fixed) | shell | data: declared `topbar.actions[]`, shown while the app is focused | app (a service or plugin may contribute through its host's strip only if the host declares a point, later) | show / hide, reorder | new (AK17) |
| **Top bar activity** (proactive) | island presenter | data, started by an event trigger | any kind | dismiss, mute per app | § 3.11; event triggers new (AK18) |
| **Host slot** (plugin UI) | shell inside the host's slot box | declarative data or sandboxed frame (§ 4.5) | plugin, only into slots the host declared | enable / disable the add-on | new (AK21) |
| **Menu-bar extra / tray icon** | OS (macOS menu bar; Windows notification area; Linux StatusNotifier/AppIndicator) with Mini's menu | data at glance level (§ 9.1a) | Mini itself; apps contribute status and glance items | on / off in Settings; hidden items | new (AK20) |
| Settings page | host app or Settings | view in a `settings-page` slot | any kind | none (always there) | new slot (AK7) |
| Palette command | shell | an action with `palette: true` | any kind | shortcut | partial (PARITY P6) |
| Intent handler | chooser | action or view | any kind | "always use" | § 3.8 |
| Context-menu item | host app (Browser, Editor) | declared item | later, through extension points | | not planned here |

Allowed per kind: apps all rows; plugins the data rows, `settings-page` and host slots they fill (no top-level view); services and packs only the data rows plus `settings-page`; extensions their own toolbar/popup, drawn by the Browser (EX6).

### 6.2 `surfaces` block

One list tells the Library, Settings and the shell which surfaces exist, which are on by default, what each needs and how often it may refresh. It replaces nothing: `views`, `widgets` and the dynamic calls stay as they are, `surfaces` points at them.

```jsonc
// target manifest for dev.mini.sysmon (coordinate with the agent building it)
"surfaces": [
  { "id": "status",   "type": "status",   "title": "Status bar", "placement": ["sidebar-footer", "topbar"], "defaultOn": true,
    "refreshSec": 5,  "privacy": "public",  "needs": ["system.read:cpu,mem"] },
  { "id": "page",     "type": "view",     "view": "diagnostics", "title": "Diagnostics", "defaultOn": true,
    "needs": ["system.read:cpu,mem,disk,net,procs"] },
  { "id": "widget",   "type": "widget",   "widget": "load", "sizes": ["s", "m", "l"], "defaultOn": false,
    "refreshSec": 10, "privacy": "public",  "needs": ["system.read:cpu,mem"] },
  { "id": "alert",    "type": "activity", "defaultOn": false, "privacy": "public",
    "relevance": { "when": "cpu>90% for 2m", "max": 3 } }
]
```

| Rule | Detail |
| --- | --- |
| Choice | Library detail and Settings > Apps > sysmon show "Where it appears" with a switch and a placement picker per surface, previewed (like an Android widget picker, [overview](https://developer.android.com/develop/ui/views/appwidgets/overview)). `defaultOn` is a suggestion, applied at install, changeable at once |
| Per-surface permissions | `needs` narrows the app's own capability for that surface. The token minted for the status surface's data call carries a `surface` claim; a call outside `needs` is `forbidden`. A surface can only have less than the app, never more |
| Sizes | Widgets: `s m l xl`. Status: one line of at most 24 characters (same cap as `compact.text`). View: slots as today |
| Budgets | Per surface `refreshSec`; refresh pauses when the surface is hidden or Mini is locked (§ 7.4). A surface that is off costs nothing: no timer, no token |
| Privacy | Each surface declares its maximum presentation level (§ 7.4) |
| Sysmon facts it can use today | `host.service` `status` gives `stats {processes, memoryBytes, cpuMs}` for helpers on Linux only (CONTRACT § 3.5). There is no host capability for system CPU, memory or disk, so a capability such as `system.read` with `fields` is a contract change (AK7b). Sysmon can ship first with a bounded `host.process` allowlist and no contract change |

## 7. Widgets

### 7.0 The widget model (decided 2026-11-08, D23)

Each app has its own **set of widgets**, declared in the manifest (`widgets[]`, CONTRACT § 3.7). A widget is placed on a **surface**, and the person decides where:

| Placement | Where | Shape | Typical sizes |
| --- | --- | --- | --- |
| `topbar` | the top bar, as a compact chip or a small popover (data drawn by the shell) | `glance` text plus optional `s` body | glance, `s` |
| `sidebar` | a widget block in the sidebar (below the app list, in a "Widgets" section that folds under its heading) | `s` and `m` cards | `s`, `m` |
| `dashboard` | the Dashboard canvas, personal or team layout (D4) | any size | `s m l xl` |
| lock screen / island | existing levels (§ 7.4): `glance` only | one string of at most 24 characters | glance |

A widget lists the placements it supports (`widgets[].placements`, default `["dashboard"]`; new field, AK8). The same widget can sit in several places at once; each placement is an instance with its own size and settings. A widget never shows where it does not list a placement. Placement is the person's choice; the app may only suggest (§ 7.3).

### 7.1 Gallery

One **Widget Gallery** lists every widget of every installed app, and of apps in the Library that are not installed yet. It is where a person adds a widget to the sidebar or the Dashboard (and, for team layouts, a team dashboard per D4).

| Part | Behaviour |
| --- | --- |
| Entry points | Dashboard edit mode > Add widget; the "Add widget" button on the sidebar's Widgets heading (a row of its own while the sidebar has no widget); Library > app detail > "Widgets"; Settings > Apps > the app > "Where it appears" (§ 6.2) |
| Content | Every `widgets[]` entry of every installed app, grouped by app, searchable, filterable by placement (top bar, sidebar, Dashboard), size and kind; custom widgets (built from any `none` action) at the end. Each card shows a **preview** at each supported size, the title and the description |
| Preview data | `widgets[].preview`: a sample `WidgetData` (static, in the manifest) drawn by the shell. Never fetched, never real, so the gallery costs no worker and no data call (WidgetKit shows sample data in its gallery the same way) |
| Adding | "Add to sidebar" or "Add to Dashboard" (and "Add to team dashboard" when the person may edit one); a size picker limited to the sizes the widget declares for that placement; the existing `input` schema form after placing. An uninstalled widget's button reads "Install Finance to use" and opens the Library install dialog, then places the widget |
| Not installed | Widgets of catalogue apps appear with their `preview` from the catalogue entry (`CatalogEntry.widgets`, AK8), so a person sees what an app offers before installing |
| Team dashboards | A team layout stores the placement only; each viewer's widget data is fetched with the viewer's identity (§ 7.4) |
| Detail | Click on a widget opens the `open` target of an item, or the widget's `detail` (new optional `{view, params}`), or a detail sheet drawn by the shell from a second action `widgets[].detailAction` returning `WidgetData` of kind `table`/`chart`/`markdown`. This answers "shown in the centre with details" without a frame |

### 7.2 Pinned actions

A Dashboard tile of type `action`: `{type:"action", app, action, input, label, icon, confirm?}`. It is created from an action's card ("Pin to Dashboard") or from a widget item's `action`. Pressing it calls the dispatcher as the person, so rules, side-effect classes and requests apply exactly as they do for any press. A `destructive` or `external` action always shows its confirmation text once per press. A pinned action on a team layout runs as the *viewer*, never as the author. Interactions are inactive while locked (§ 7.4), as WidgetKit buttons are.

### 7.3 Proactive widgets and widget suggestions (decided 2026-11-08, D29)

Two things, both yes.

**A. Proactive widgets: live data without the app open.** A widget shows data that updates by itself (a refresh or a push) while the app's own window is not open, through the lightweight widget runtime of § 7.6: no frame, bounded worker, budgets. They show on the Dashboard, the sidebar and the top bar of the main window, and in the menu-bar or tray popover of background Mini (§ 9.1a). Nothing shows when Mini is not running at all. Presentation levels of § 7.4 apply (a locked or shared audience gets redacted or glance data).

**B. Widget suggestions.** Mini suggests widgets that could be **added** or **built** for what the person does. Only the host **shows**, only the person **adds**. (Separate from proactive top-bar *activities* in § 7.5, which show a live event and place nothing.)

| Source | How |
| --- | --- |
| App | `mini.widgets.suggest({widget, reason (80), until, level: "glance"})`, or a `relevance` rule in `surfaces` that the host evaluates |
| Mini (usage) | The host notices local signals only: apps opened often, an action pressed repeatedly, a view opened at the same time each day. Result: "Add the Notes widget?" for an installed widget, or "Build a widget for this?" which opens the Builder (§ 9.2) with the app and action prefilled. Signals are counters kept on the device, never page or document content, never sent to an agent or the network; the person can switch usage suggestions off (`dashboard.suggestions.usage`) and clear the counters. Since 2026-12-10 also "Build a small app for this?": three actions of at least two apps pressed often, with no widget that shows them, open the Builder on a sentence made of their titles by fixed rules on the device (same limits, same Not now and Never) |

| Rule | Value |
| --- | --- |
| Where | the Dashboard's "Suggested" shelf, and at most one `low` priority island activity "Sysmon: CPU high - Add widget". Never a modal, never over another app |
| Limits (shared by both sources) | per app 3 a day and 1 an hour; across apps 6 a day; one visible per app; Mini's own usage suggestions count against the same 6; expires at `until`; same suggestion dismissed twice is dropped |
| Person | Add (placed at the person's default size), Build one, Not now (7 days), Never for this app / Never for usage suggestions |
| Level | A suggestion is shown at glance level until added (e.g. "CPU 92% for 5 min", no item text); usage suggestions name an app and a widget, never content |
| Blocked when | locked, shared screen, Do-not-disturb / focus, or org policy `dashboard.proactive: off` |
| Budget | Reads data only while the Dashboard is visible. Compare WidgetKit: a daily budget per widget, decided by the system ([keeping up to date](https://developer.apple.com/documentation/widgetkit/keeping-a-widget-up-to-date.md)). Mini: at most 4 widget actions in flight, 5 s timeout, one refresh per `refreshSec` (minimum 30), no refresh while hidden |

### 7.4 Presentation levels ("limited security")

The app marks; the host redacts. Widgets are drawn by the shell, so redaction happens before pixels exist.

| Level | Shows | Typical audience |
| --- | --- | --- |
| **full** | everything the action returned | owner, unlocked |
| **redacted** | structure, counts and items not marked private; private titles and values replaced by bars or "3 tasks"; actions inactive | locked Mini, shared screen, team dashboard |
| **glance** | icon, tint and one string of at most 24 characters, authored by the app in `WidgetData.glance` | island, status bar, suggestions, lock |

| Audience | Maximum level | How the host knows |
| --- | --- | --- |
| Owner, unlocked window | full | default |
| Locked (Mini idle lock, vault locked, OS session locked where detectable) | redacted; glance if the widget's `privacy` says `secret` | lock state; platform detection is not verified on all three desktops |
| Shared screen / presenting | redacted | a manual "Hide private details" switch (reliable); automatic detection only where the OS exposes it (not verified) |
| Island and status | glance | always |
| Team dashboard / wall display | redacted for personal apps; full only for `public` widgets | Dashboard `layoutMode` and context |
| Agent reading widgets | same as the person's current audience | |

| Field | Meaning |
| --- | --- |
| `widgets[].privacy` | `public` (safe anywhere), `private` (default: redact when locked or shared), `secret` (glance only, and not at all on team displays) |
| `WidgetData.items[].private` / `value` marked with `private: true` | mark-and-redact, like SwiftUI `privacySensitive` ([doc](https://developer.apple.com/documentation/swiftui/view/privacysensitive(_:).md)) |
| `WidgetData.glance` | `{text ≤ 24, tint?, icon?}`, required for `secret`; if absent the host shows the icon only, never a guess |

Unmarked data in a `private` widget is redacted whole when the audience is below full, so forgetting to mark fails safe. The person's settings: `privacy.widgetsWhenLocked` (`redact` default, `hide`, `show`) and the Presenting switch. Org policy `dashboard.audience.*` can force a lower level. Island activities already carry no private text (§ 3.11); `final` and `compact` text count as glance.

Team dashboards share layout, not data (the Dashboard's `orgSettings.layout`); every viewer's widgets are fetched with the viewer's own identity.

### 7.5 Top-bar actions: fixed and proactive (decided 2026-11-08, D23)

An app can put two kinds of actions in the top bar. Both are data drawn by the shell; every press goes through the dispatcher as the person, so rules, side-effect classes and requests apply as for any other press.

| | **Fixed actions** | **Proactive actions / activities** |
| --- | --- | --- |
| Idea | A contextual action strip: the app's own commands, there by default | Live Activities / Dynamic Island style: appears when something happens, goes away when it is over |
| Declared by | `topbar.actions[]` in the manifest (title, icon, `action`, optional input, `confirm?`, `shortcut?`, `default` flag) | `topbar.activities[]` in the manifest (a template per activity: kind, text, actions) plus `triggers[]`; the running instance uses CONTRACT § 3.11 (`notify/activity`) |
| When shown | Whenever that app is the **focused / open** app (its view is the active tab or pane); gone when another app has focus | When a trigger fires; until it ends, expires or the person dismisses it |
| Person controls | Hide each action, reorder, reset to default (per app, per scope) | Mute per app, per trigger; dismiss one; Do-not-disturb |
| Limit | At most 5 fixed actions per app shown; the rest in a "More" menu; the strip never moves other apps' items | Registry limits of § 3.11 (3 visible, 8 per app, 32 in all) plus the limits below |
| Privacy | Titles are static manifest text; nothing private | `full` / `redacted` / `glance` levels (§ 7.4); the band itself shows glance |

```jsonc
"topbar": {
  "actions": [
    { "id": "new-note", "title": "New note", "icon": "plus", "action": "notes.create.v1", "default": true, "shortcut": "Mod+N" },
    { "id": "find",     "title": "Search",   "icon": "search", "action": "notes.search.open.v1" }
  ],
  "activities": [
    { "id": "due", "kind": "generic", "title": "Task due", "priority": "normal", "expiresSec": 900,
      "actions": [ { "id": "snooze", "label": "Snooze", "action": "tasks.snooze.v1" } ],
      "triggers": [ { "on": "event:task.due", "minIntervalSec": 60 },
                    { "on": "schedule", "schedule": "morning-brief" },
                    { "on": "host:link.status", "when": "voice=lost" } ] }
  ]
}
```

**Fixed actions.** They are a **contextual action strip**, like a toolbar that belongs to the focused document. Rules: each `action` must be an action of the declaring app; an action that needs input the strip cannot give opens the app's view with the form; the strip is hidden while Mini is locked; a plugin never adds to another app's strip (it may add its own commands to the palette). Hiding and order are stored in settings (`topbar.actions.<appId>`), so a reinstall keeps them. An app with no `topbar.actions` shows nothing extra.

**Proactive actions and activities.** They are the event-driven half, and they are built on the § 3.11 island activities, not a new system: a trigger starts an activity with `notify/activity` semantics, and `activity.action`, `activity.open` and `activity.dismissed` come back to the app as today.

| Part | Rule |
| --- | --- |
| Triggers | `app` event: the app's own worker calls `mini.activities.start` (as today) or an app event it emitted matches a declared trigger; `schedule`: a declared `schedule` fires it; `host`: a host event from a short allowlist (`link.status`, `fs.changed`, `settings.changed`, `sidebar.changed`, plus the `event:<type>` allowlist of § 9.1). The host evaluates triggers; an app cannot register a trigger for an event type outside the allowlist |
| Priority | `low`, `normal`, `high`, `urgent` as in § 3.11. A trigger declares a ceiling; `urgent` is only for first-party or org-approved apps. Ordering and the 3-at-once rule of § 3.11 apply |
| Expiry | Every proactive activity has `expiresSec` (default 900, maximum 8 hours); `staleAt` dims it; `final` and `dismissAfterMs` end it |
| Rate limits | Per trigger `minIntervalSec` (at least 30); per app 6 proactive starts an hour and 30 a day; across apps 20 an hour. The 4th identical activity inside 10 minutes is coalesced into the existing one. Beyond a limit the start is dropped and counted in the app's diagnostics, never queued |
| Levels | The band shows `glance` (`compact.text` at most 24 characters). The expanded card follows § 7.4: `full` for the unlocked owner, `redacted` when locked or shared, so a private body shows only after unlock. Actions on a redacted card are inactive |
| Blocked when | Do-not-disturb / focus (only `urgent` passes), the app is muted, the trigger is off, org policy `topbar.proactive: off` |
| Consent | A third-party app's proactive triggers start **off** until the install review line "Can show alerts in the top bar when something happens" is accepted; the person can mute per trigger afterwards |
| Presenter | The Island app (`island.activities` link) or the built-in island, exactly as § 3.11; a missing presenter is a normal state |

### 7.6 Lightweight widget runtime (decided 2026-11-08, D23)

Widgets are shown by "a lightweight runtime of that mini app": a few kilobytes of declared data and a bounded worker, never the app itself. This is what lets widgets show live data with the app closed (§ 7.3 A); in a background Mini with no window it also feeds the menu-bar or tray popover.

| Part | Rule |
| --- | --- |
| What renders | `WidgetData` (CONTRACT § 3.7) drawn by the shell's own components. No app frame (iframe) is loaded or kept alive for a widget; an app with twenty widgets still costs zero frames |
| What feeds it | One of: the app's **worker** (QuickJS, the `mini-runtime` worker; 64 MB cap shared by the app, 30 s limit) answering the declared widget action; or a **declared data source** (`widgets[].source`: a `none` action of this or another granted app, a `net.fetch` GET to a declared host, or a `kv` key) so a widget can run with no worker at all. The worker is started on demand and parked (not killed) between refreshes |
| Refresh | `refreshSec` (minimum 30), on focus and on demand; paused when the placement is hidden, Mini is locked or the window is in the background; the widget's last data is kept for the stale state |
| Push | The worker or a service may call `mini.widgets.update(widgetId, data)` (bridge `widgets.update`) to push a new `WidgetData` when something changes; accepted at most once per 5 s per widget, validated like a pulled result, and dropped if the placement is hidden |
| Budget | Per widget: at most 50 ms of worker CPU per refresh, 20 ms of shell render, 1 MB of `WidgetData` held (50 KB per payload, rejected above), 4 widget actions in flight across the host, 5 s timeout. Per app: 2 % of one core averaged over a minute and 16 MB of worker memory above the app's idle size for widget work. An overrun is measured, shown in Settings > Running, and the widget is throttled to a 5-minute refresh; three overruns pause it with "Paused: used too much" and a Resume button |
| Stale and failure | Each widget shows its last good data dimmed with "Updated 14 min ago" once `updatedAt` is older than 2 x `refreshSec`; an action error shows the last data plus a small error chip (the text, not a stack); a missing, disabled or uninstalled app shows a "App is off" placeholder with a Resume / Install button; the placement keeps its position |
| Interaction | Taps on `items[].open` open the app's view. Buttons (`items[].action`, `empty.action`, pinned tiles) call **only actions the app declared**, through the dispatcher as the person, with all normal rules and approvals; they are inactive when locked or at `redacted`/`glance` level. A widget cannot run arbitrary code in the page, cannot open a frame in place, and cannot call another app's actions |
| Capabilities | The widget token carries the `surface` claim of § 6.2 and the widget's `needs`: less than the app, never more |
| Versus a frame | Opening the app loads its view in an iframe (a webview process, a full UI bundle, its own timers). A widget loads none of that: validated JSON, shell-drawn, one shared worker budget |

How others do it, and why Mini's is lighter (read 2026-11-08; links in § 3.3):

| System | How widgets run | Mini's difference |
| --- | --- | --- |
| WidgetKit | The widget extension is not continually active; the system asks for a **timeline** of entries ahead of time and shows each at its date; reloads are budgeted (about 40 to 70 a day for a widget the person views often) | Mini also draws from data and budgets reloads, but the feed is a worker that can answer any time within budget and may **push**, so no timeline has to be guessed ahead. No separate process for the extension |
| Android Glance | Compose-based widgets: a `GlanceAppWidget` composes into `RemoteViews` that the launcher renders; updates through `WorkManager` or on events | Same split between composing and drawing; Mini's data model is a small fixed set of kinds (`metric`, `list`, `chart`, ...) validated as JSON, so there is no UI code to run for the widget and nothing to leak |

Why this is lighter than loading the app: the widget needs only *data*, so the iframe, the UI bundle, the bridge handshake and the app's own state are skipped; the worker is shared with the app's other jobs and bounded; and a hidden widget costs nothing. Cost is bounded per widget and per app, so the number of widgets a person adds cannot grow the load without limit.

## 8. Plugins, packs and extensions in more detail

| Kind | Install | Update | Permissions | Failure |
| --- | --- | --- | --- | --- |
| Plugin (Add-on) | after host (one dialog) | normal (click, § 5.3) | own capabilities; offers only; UI only in declared host slots | pause after 3 failures |
| Pack | after host; artifacts downloaded by the host with `sha256` and `size`, resumable (CONTRACT § 3.6, ide-language-packs § 9) | person clicks Update; new artifact beside old, switch after verify | `host.service` commands and runtimes listed in the review; no `net.fetch` for the pack itself | stays on the previous version |
| Extension | into the engine of the Browser; per engine (Chromium pack today, macOS 15.4+ and Windows built-in later, Linux: Chromium only) | Chrome rule: added warned permission waits for acceptance | WebExtension permissions translated to review lines; "For agents" off by default (EX6); org `browser.allowExtensions` (not enforced yet) | engine restarts the extension; Mini shows the error on the toolbar |

Pack sub-types share one manifest key, `pack: {type, ...}`, with `engine` (exists) and `languagePack` (ide-language-packs § 8) as the first two. Skill-only packs are an app or pack with `skills/` and nothing else.

## 9. Services and the Mini App Builder

### 9.1 Background services

| Piece | Rule |
| --- | --- |
| Block | `background: { triggers: [{id, on, action, minIntervalSec?}], autoStart?: boolean }`. `on` is `startup`, `workspace.open`, `schedule` (uses `schedule`), `event:<type>` (a short allowlist: `fs.changed`, `sidebar.changed`, `settings.changed`, `link.status`), `intent` |
| Consent | Background work starts **off** for non-first-party services until the person turns it on or opens the app once (the Raycast rule). The install review has a line "Runs in the background while Mini is running" (and, once background Mini is on, "even with no window open") |
| Limits | Existing: one run at a time per schedule, 30 s per call (up to 10 min per action), `pauseAfterFailures`, 1-minute schedule floor, 4 helpers per app and 16 in all |
| Visibility | A "Running in background" page in Settings: each service, last run, next run, CPU and memory (helpers have `stats` on Linux), Run now, Pause, and the failure text (Raycast's diagnostics view is the model) |
| Lifetime (D27) | While Mini is alive: with windows open, or with **no window open** when the person has turned on background Mini (§ 9.1a). Not at all when Mini is quit |

### 9.1a Background Mini: menu bar, tray, login item (decided 2026-11-08, D27)

Mini can keep running after its last window closes. The shell stays alive with an icon in the OS and runs services, schedules, widget feeds and proactive activities. The person controls all of it in **Settings > General > Background**.

| Setting | Default | Meaning |
| --- | --- | --- |
| Keep Mini running in the background | off; asked once when the person closes the last window ("Keep running in the menu bar?") | closing the last window leaves the process and the icon; "Quit Mini" in the icon menu ends everything |
| Show the island at the notch (macOS, `island.notch`) | off | a small window at the MacBook notch (a pill under the menu bar on a display without one) shows the first live activity or what is waiting, and expands on hover to its buttons and an in-place Allow or Deny; hidden in full screen, while Presenting and when there is nothing to show. Built 2026-11-21 with the live menu bar popover and the `menubar` placement: `docs/superpowers/specs/2026-11-21-menubar-island-design.md` |
| Show the icon | on while the setting above is on (cannot be hidden then, so the process is never invisible) | the OS icon below |
| Start at login | off | registers the login item below |
| Services allowed in background | only those the person enabled (§ 9.1 consent) | per service switch, also in the Running page |
| Notifications from background Mini | off until allowed (Settings > Notifications, P3d) | OS notifications when no window has the person's attention, including with no window open: glance text by default, details only when the person allows them and the org does not forbid them (`notifications.details`); CONTRACT § 3.11 "Native notifications" |

| OS | Icon | Start at login | Notes |
| --- | --- | --- | --- |
| macOS | **Menu-bar extra** (`MenuBarExtra`, macOS 13, menu or window style: [Apple](https://developer.apple.com/documentation/swiftui/menubarextra.md)). Optionally hide the Dock icon while no window is open | **`SMAppService`** login item (macOS 13+, the "Allow in the Background" / Login Items list in System Settings, which the person can also switch off there); where it is not available (older macOS) the setting is shown as unavailable | Mini reads the registered status and shows "Turned off in System Settings" with a link when the OS blocks it. Not re-verified against Apple's page in this pass |
| Windows | **Notification-area (tray) icon**; Mini hides to the tray on last-window close | startup entry (per-user Run key or a startup task); Windows Settings > Apps > Startup can disable it | Win11 may put the icon in the overflow; Mini says so once |
| Linux | **StatusNotifierItem / AppIndicator** icon | XDG autostart `.desktop` file in the user's autostart folder | GNOME shows no tray without an AppIndicator extension; where no tray host is found Mini disables "Keep running" and says why, rather than hiding with no icon (not verified on every desktop) |

| Icon menu | Content |
| --- | --- |
| Top | Open Mini, New window, status line ("3 background items running") |
| Middle | Glance-level items of apps: status items, active activities and widgets chosen for the menu (§ 7.3 A), always at glance level and redacted when the OS session is locked |
| Bottom | Running page, Pause all background work for 1 h, Settings, Quit Mini |

Rules: the process has the same locks and policies as the window; the idle lock still applies and the vault stays locked; no secret text ever appears in the tray tooltip or notifications (glance only); battery: no timer runs below its floor, parked workers stay parked, and "Pause all" stops everything but the icon; org policy `background.allow` (`on`, `off`, `forced-off-login`) overrides the person's setting; a crash of background Mini restarts nothing by itself (login item or next launch does).

### 9.2 Mini App Builder (decided 2026-11-08, D31)

| Part | What it is |
| --- | --- |
| CLI | `mini app new <name> --kind app\|plugin\|service\|pack\|extension [--for <host app>] [--surfaces status,widget]`, `mini app dev`, `check`, `test`, `pack`, `sign`, `publish --scope`. All of them exist (`developer/cli.md`). Where this table and the portal differ, the portal is what the CLI follows: `publish --scope` takes the portal's scopes (`user`, `project:ID`, `workspace:ID`, `org:ID`, `public`), there is no separate "team" scope, and the portal alone decides whether a listing is approved at once or pending. `sign` writes the `signature.json` that `mini-trust` verifies; installs do not check it yet |
| Templates | `tools/templates/<kind>`: app (exists), app-with-widget (water example), multi-surface (sysmon shape), plugin (takes the host's published point schema and generates the contribution and the handler stubs), service (schedule + status), pack (language, theme), extension (MV3 starter) |
| Purpose | **A builder app with manual, functional tools and an optional agent**, not an agent product. It helps anyone build mini apps, add-ons (plugins), themes and widgets. Everything works without the agent. Builds are shared with team members directly and organisations build their own apps with it; sharing to other workspaces needs the person to publish and a workspace admin to approve (§ 5.4) |
| Builder app `dev.mini.builder` | A mini app. Starters per target: app, add-on (asks for the host and its slots), theme (token editor with live preview), widget (form for data kind, source, sizes, placements, preview). **Share** button: "My team" (immediate) or "Publish" (pending admin approval, status shown). Project list in `${workspace}`; manifest **form + JSON** editor validated by the exported JSON Schema from `mini-contract` with the same messages as install; **permission explainer** that renders the exact review text live and warns on broad requests (`net.fetch` with `*`, `host.fs` outside `${workspace}`, a capability with no use); **surface preview** matrix (sidebar, status, widget at `s m l xl`, island compact and expanded, full / redacted / glance, light and dark) driven by the dev link (`POST /api/v1/dev/link`, exists); **test runner** for the shared fixtures (manifest, `WidgetData`, activities, link and extends ranges) and the app's own tests; screenshot capture into `listing/`; **pack, sign, publish** with the scope picker and the pending-approval status from the portal |
| Dev scope | Builder installs into a `dev` scope with every capability denied until the author accepts the review, so a bug in a draft cannot touch real data |
| Agent-assisted generation | **Optional** and on by default when a model provider is enabled (off when none is configured; the person can turn it off at any time; the manual tools are never removed) (D32). A skill `app-builder` (in `skills/`) lets the Agent draft files under `${workspace}/<app>`, run `mini app check`/`test`, and preview. Writes are `local` actions (asked in Ask mode); installing to the dev scope raises a request; **publishing is `destructive`-class and always asks, and the agent can never publish, share beyond the dev scope without a click, or approve (D31)**, and the manifest gets `generator: "builder-agent"` so the listing and the review say it was machine-drafted. The Agent reads only the bundled developer docs and the host's point schemas, not arbitrary web pages. Page text it does read is untrusted data, as for any agent |
| Not in v1 | A visual drag-and-drop UI builder; a hosted build service; publishing without a human click |

## 10. Developer documentation structure

"Programming structure of automation": the reader learns one chain and then which block to use.

| Block | What it is | Declared in | Page |
| --- | --- | --- | --- |
| Trigger | what starts work: person, palette, schedule, event, intent, link, agent | `background`, `schedule`, `intents`, `consumes` | `automation.md` |
| Action | the unit of work: typed, with a side-effect class | `actions` | exists |
| Policy | rules, modes, requests, org policy | none (host) | exists |
| Surface | where results show | `surfaces`, `widgets`, `views` | `surfaces.md` |
| Plugin | adding to another app | `extensionPoints`, `extends` | `plugins.md` |

| New or changed page in `developer/` | Content |
| --- | --- |
| `kinds.md` (after `concepts.md`) | the taxonomy, the three tests, the decision table, examples from Mini's apps |
| `automation.md` | the chain above, with one worked example: a schedule triggers an action that updates a widget and a status item, and a button runs a second action under approval |
| `surfaces.md` | the surface catalogue, `surfaces` block, per-surface permissions, presentation levels, gallery, pinned actions, proactive rules |
| `plugins.md` | declaring extension points and UI slots (with a worked host), writing a plugin ("Add-on" in the UI), what a plugin may and may not do, frame isolation, offers, lifecycle states, failure isolation, testing the host with no plugin and a failing plugin |
| `background.md` | services, triggers, consent, limits, the Running page, background Mini (menu bar, tray, login item per OS) |
| `extensions.md` and `packs.md` | web extensions per engine (what works where), packs and artifacts |
| `builder.md` | CLI, Builder app, dev scope, the agent skill and its approvals |
| `manifest.md`, `publishing.md`, `examples.md` | new fields; listing folder and screenshots; updates and the update icon; publishing, team sharing, workspace-admin approval and roles; examples `sysmon-surfaces`, `editor-plugin`, `nightly-service` |
| `order.txt` | Learn: concepts, kinds, manifest, sdk-reference, capabilities, actions-and-agents, automation, integrating, surfaces, plugins, background, storage-and-settings. Build well: ... Ship: builder, publishing |
| SDK notes | the manifest tables are generated from `sdk/types` (the `sdk:begin` markers), so new fields go there first |

## 11. Contract changes (change requests AK1 to AK23; AK7b is the half-step after AK7; AK20 to AK23 added after the owner's answers, D24-D31)

Sizes as in PARITY_PLAN: S under 1 day, M 1 to 3 days, L over 3 days.

| ID | Change | Size | Acceptance test |
| --- | --- | --- | --- |
| AK1 | `kind` derivation and optional declared `kind` in `mini-contract` and `sdk/types`; ordering rule of § 3; `extends` + top-level view is an error | S | Fixture `kinds.cases.json` run by Rust and TS: 12 manifests (every Mini app, engine pack, sample plugin, service, extension) derive the expected kind; a mismatch fails install; an old host's parse of a new manifest ignores the field |
| AK2 | `extensionPoints` (incl. `ui` slot declarations, § 4.5), `extends`, `contributes` schemas, validation against the point, range check | M | `extends.cases.json` shared by both languages; invalid contribution rejected with the exact path; a plugin filling a slot the host did not declare is rejected; `*` range flagged in review |
| AK3 | Extension broker: `GET /api/v1/extensions?point=`, `mini.extensions.list/watch/call`, `ctx.host.call` for offers, events `extension.changed` / `extension.paused`, circuit breaker | L | A plugin without `net.fetch` cannot fetch though its host can; host runs with plugin absent, slow, crashing, malformed (matrix like `islandMixed.test.ts`); timeouts; offers outside the list are `forbidden` |
| AK4 | Lifecycle: install with host, dormant states, uninstall prompt, update compatibility lines in the host's review, per-scope enable | M | `tools/e2e-demo.py` extended: install plugin first (prompts for host), disable host (dormant), update host with a major point bump (dormant plus message), uninstall host (prompt) |
| AK5 | Listing (screenshots in the package, D30): `listing/` folder rules, `generator`, catalogue fields `kind`, `extends`, `screenshots`, `whatsNew`, `permissionsAdded` in `CatalogEntry` and `/catalog`; Library kind chips, works-with, Inside-this-app, screenshots | M | Library test (`library.test.ts`) filters by kind; a package with 7 screenshots or a 3 MB image is rejected; offline Library shows screenshots from the local catalogue |
| AK6 | Updates: click-to-update flow, per-app policy (`click` default / `auto-safe` opt-in / `off`), 12 h delay for `auto-safe`, review on new permissions, org `apps.autoUpdate` and pin (the icon itself is AK23) | M | Publish 1.0.1: nothing installs by itself; 1.0.1 without new permissions installs on one click; 1.0.2 adding `net.fetch` forces the review with the line marked and stays off until accepted |
| AK7 | `surfaces` block, `settings-page` slot, `status` surface with `sidebar-footer` placement, person's surface picker, per-surface token claim and capability narrowing | L | Sysmon-shaped fixture: turning the status surface off removes it and stops its timer; the status token calling `host.process` is `forbidden`; a surface cannot `need` more than the app has |
| AK7b | Host capability `system.read` with `fields` (cpu, mem, disk, net, procs), read-only, install review text | M | Linux, macOS, Windows each return finite numbers for `cpu,mem`; undeclared field is `forbidden`; no process command lines unless `procs` granted |
| AK8 | Widget placements and Widget Gallery (§ 7.0, 7.1): `widgets[].placements` (`topbar`, `sidebar`, `dashboard`), `widgets[].preview`, `detailAction`/`detail`, `CatalogEntry.widgets` for uninstalled apps, gallery of all installed apps' widgets with add to sidebar / Dashboard / team layout, per-app gallery tab, sidebar widget block, tile type `action` (pinned) | L | Gallery lists widgets of 3 installed apps and 1 catalogue-only app with previews and calls no action; adding one to the sidebar and one to the Dashboard creates two instances; a widget cannot be placed where it lists no placement; pinned `destructive` action asks each press; pin on a team layout runs as the viewer; "Install X to use" installs then places |
| AK9 | Presentation levels: `widgets[].privacy`, `private` marks, `WidgetData.glance`, audience computation, `privacy.widgetsWhenLocked`, Presenting switch, org `dashboard.audience.*` | M | `widget-redaction.cases.json` shared by Rust and TS: for each level and audience the exact output; unmarked data in a `private` widget is redacted whole; actions inactive when locked |
| AK10 | Widget suggestions (§ 7.3 B, D29): `mini.widgets.suggest`, `relevance` rules, Mini's own local usage suggestions ("Add" / "Build one" opening the Builder prefilled), Suggested shelf, shared limits, org `dashboard.proactive`, setting `dashboard.suggestions.usage` (proactive top-bar activities are AK18) | M | The 4th app suggestion in a day is dropped; usage suggestions share the same 6-a-day cap; none while locked or Presenting; dismissing twice stops it; nothing is added without a click; usage counters hold no content and switching them off stops usage suggestions; "Build one" opens the Builder with app and action prefilled |
| AK11 | `background` block, triggers, consent state, Running page, event trigger allowlist (services also run inside background Mini, AK20) | L | A third-party service does nothing until enabled; `startup` trigger fires once; overlapping runs skipped; Running page shows last and next run |
| AK12 | `webExtension` block, kind and Library integration, permission translation, engine support matrix in the listing; implementation stays in EX1-EX7 | M | A fixture MV3 extension installs in the Chromium pack and shows on the toolbar; on Linux built-in the Library says "needs the Chromium engine" and offers it |
| AK13 | `pack` block generalised: `type` plus existing `engine` and `languagePack` shapes; pack never has `entry.worker` | S | `engine.chromium` re-derives as pack; a pack with a worker is an install error |
| AK14 | CLI: `mini app new --kind/--for/--surfaces`, `check`, `test`, `dev`, `sign`, `publish`; JSON Schema export; per-kind templates | M | Each template scaffolds, builds and passes `mini app check` with no edits; `check` output equals install errors |
| AK15 | `dev.mini.builder` app (D31): manual tools for app, add-on, theme and widget (editor, explainer, preview matrix, test runner, screenshots), Share to team and Publish with status; works with the agent switched off | L | Create an app, an add-on, a theme and a widget with no agent; edit permissions, see the review text change, run preview at all sizes and levels, pack and install to the dev scope in one session (UI test); Share to team shows the item in the team shelf |
| AK17 | Top-bar fixed action strip (§ 7.5): `topbar.actions[]` in `mini-contract` and `sdk/types`, shell strip shown for the focused app, hide / reorder / reset stored in `topbar.actions.<appId>`, "More" overflow, hidden while locked, Builder preview | M | Focusing Notes shows its 2 default actions and focusing Terminal swaps them; hiding one and reordering survives restart and reinstall; a 6th action goes to "More"; an action not declared by the app is rejected at install with its path; pressing a `destructive` action asks; strip hidden when locked |
| AK18 | Event triggers for proactive activities (§ 7.5): `topbar.activities[]` and `triggers[]` (`app`, `schedule`, `host` allowlist), priority ceiling, `expiresSec`, rate limits and coalescing, DND / mute, install-review consent line, org `topbar.proactive`; reuses § 3.11 registry and presenters | L | Fixture `activity-triggers.cases.json` in Rust and TS: a `task.due` event starts the activity, a repeat inside `minIntervalSec` is dropped, the 7th start in an hour is dropped and counted, an event type outside the allowlist fails install, `urgent` from an unapproved app is lowered to `high`, expiry ends it, DND passes only `urgent`, redacted card has inactive actions, mixed-version test (old host: falls back to `notify/island`) |
| AK19 | Widget runtime budget (§ 7.6): `widgets[].source`, `mini.widgets.update` push, per-widget and per-app CPU / memory / payload budgets, throttle then pause, stale / error / app-off states, Settings > Running rows, `surface` claim on the widget token | L | A widget that spins 200 ms per refresh is throttled to 5 min and then paused after three overruns, with the reason visible and Resume working; a 60 KB payload is rejected; a push faster than 5 s is dropped; hiding the placement stops refresh and push; 20 widgets of one app load zero iframes (frame count test); a stale widget shows "Updated N min ago"; an uninstalled app shows the placeholder and the placement keeps its position; a widget button calling an undeclared action is `forbidden` |
| AK16 | Optional Builder agent skill and `generator` marker (agent cannot publish or approve); developer docs pages of § 10 | M | Agent drafts a widget app in Ask mode: every write asks, `publish` always asks, the result passes `check`; docs build (`tools/build-dev-docs.mjs`) includes all new pages and their code excerpts compile |
| AK20 | Background Mini (D27, § 9.1a): Settings > General > Background, menu-bar extra (macOS), tray icon (Windows), StatusNotifier/AppIndicator (Linux), icon menu at glance level, `SMAppService` login item (macOS 13+), Windows startup entry, XDG autostart, process stays alive after last window, services/schedules/widget feeds/activities keep running, org `background.allow` | L | Per OS (manual matrix plus automated state tests): closing the last window with the setting on leaves the icon and a scheduled service still fires; with it off Mini quits; Start at login registers and unregisters (macOS shows it in Login Items, Windows in Startup, Linux autostart file present/absent); the icon cannot be hidden while background is on; on a Linux desktop with no tray host the option is disabled with a reason; locked state redacts the menu and no tooltip contains item text; "Quit Mini" ends all workers; a widget on the menu updates with no window open; org `off` disables the setting |
| AK21 | Plugin UI slots (D25, § 4.4-4.5): `ui` on extension points, slot types (`panel`, `toolbar-item`, `statusbar-item`, `renderer`, `context-menu`, `settings-section`, `theme`), declarative renderer, sandboxed frame mount with `props` only, review lines, redaction, frame performance warning (D32), org `plugins.ui` | L | A fixture plugin fills a panel declaratively and a renderer by frame; the frame cannot read the host DOM, cookies or storage (probe script gets nothing), cannot exceed `maxSize`, and is unloaded when hidden; filling an undeclared slot fails install; a CSS/JS string in a `theme` contribution is rejected; locked Mini replaces the frame by a placeholder; `plugins.ui: declarative-only` refuses the frame plugin; a failing plugin shows "Add-on paused" and the host works unchanged; install review lists each slot; three add-on frames mounted in one window show the performance warning with a link to System Monitor, and none is refused |
| AK22 | Publishing roles, team and workspace sharing, approval (D26, D31, § 5.4): scopes `team`/`org`, Share to team, Publish (pending), admin approval/rejection queue with diff and permission lines, portal listing to every workspace of the author, themes shared the same way, re-approval on added permissions, org `sharing.requireAdminApproval` / `sharing.selfApprove`; global catalogue accepts only the owner | L | A team member shares an app to the team with no approval and a teammate installs it; the same member's Publish sits `pending` and is invisible in other workspaces until an admin approves, then appears in each workspace the author belongs to; reject returns a reason; a non-admin cannot approve; an admin can approve their own item, and with `sharing.selfApprove` off cannot; an update adding a permission returns to pending; a theme follows the same path; an org or team item cannot be pushed to the global catalogue; agent-generated items carry `generator` in the admin review |
| AK23 | Update indicator (D28, § 5.3): distinct update icon on sidebar entry, launcher and Library card; hover/focus tip "Update available - click to update"; click updates (review dialog if new permissions); error chip on failure; hidden for policy `off` | S | Publish 1.0.1: the icon appears on the app in sidebar, launcher and Library within one catalogue refresh; hover shows the exact tip; click installs with no dialog; an update adding `net.fetch` opens the review and installs nothing until accepted; the icon is keyboard reachable; no update ever installs without a click while the policy is `click` |

Org policy keys added across these: `apps.allowKinds`, `plugins.allow`, `plugins.block`, `plugins.ui`, `apps.autoUpdate`, `dashboard.proactive`, `dashboard.audience.*`, `topbar.proactive`, `background.allow`, `sharing.requireAdminApproval`, `sharing.selfApprove`. Person settings added: `dashboard.suggestions.usage`, Settings > General > Background.

## 12. Phased plan

| Phase | Content | Depends on | About |
| --- | --- | --- | --- |
| 0 | Done: this document; developer pages `kinds.md`, `automation.md`, `surfaces.md` written against today's contract; the sysmon agent ships with existing primitives and adopts `surfaces` later | none | 1 wk |
| **1 (next build)** | In this order: **AK1** (kind derivation, S), **AK13** (pack block, S), **AK5** (listing, screenshots in package, Library kind chips with "Add-ons" wording, M), **AK23** (update icon, S), **AK6** (click-to-update policy and review, M), plus the `check` command and JSON Schema export from **AK14** (S). Exit: Library shows kinds and screenshots, an app with a newer catalogue version shows the update icon with the tip and updates on click, no silent update | none | 2.5 wk |
| 2 | AK7, AK7b, AK8, AK9, AK19, AK17: multi-surface apps, widget placements and Widget Gallery (sidebar, Dashboard), lightweight widget runtime and budget, fixed top-bar action strip, presentation levels; sysmon moves to `surfaces` | AK1 | 5 wk |
| 3 | **Done** (AK20 earlier, then AK11, AK10 and AK18 together): AK20 (background Mini: menu bar, tray, login item), AK11 (services, consent, Running page, event allowlist), AK10 (widget suggestions incl. usage), AK18 (event-triggered top-bar activities; its host triggers need AK11's allowlist). Also shipped with it: native notifications (D27) and the source-bound first-party namespace (D34) | AK19 (widgets feed the menu), AK1 | 6 wk |
| 4 | AK2, AK3, AK4, **AK21**: plugins (Add-ons) with background code and UI slots, packs (language packs use it) | AK1, AK13, AK19 | 6 wk |
| 5 | **AK22** (team and workspace sharing, admin approval; needs the portal) and AK12 (web extensions, joins PARITY Wave 11B, EX1-EX7) | AK5, AK1, EX1 | 5 wk |
| 6 | Rest of AK14 (CLI), AK15 (Builder app with manual tools; Share and Publish use AK22), AK16 (optional agent skill, docs pages) | AK1, AK5, AK22 | 4 wk |

The CLI `check` and the JSON Schema export are cheap and protect every later phase, so they sit in phase 1. The Builder's manual tools can start earlier on a dev-scope-only build if staffing allows; its Share and Publish buttons wait for AK22.

## 13. Decisions

The owner answered Q1 to Q8 on 2026-11-08; they are recorded as D24-D31 in `docs/DECISIONS.md`. The owner also answered the five defaults the design had chosen; they are recorded as D32.

| # | Question | Decision | Where in this document |
| --- | --- | --- | --- |
| Q1 | Plugin or Add-on? | UI "Add-ons", docs and manifest `plugin` (D24) | § 3.2 |
| Q2 | Can a plugin draw UI? | Yes, in host-declared slots (declarative or sandboxed frame) and/or background code; never DOM access to the host (D25) | § 4.4, 4.5 |
| Q3 | Who publishes? | Global catalogue: the owner only; organisation publish reaches all the person's workspaces via the portal; team members share within their team; themes alike (D26) | § 5.4 |
| Q4 | Run with the window closed? | Yes, optional background Mini: menu bar, tray, login item (D27) | § 9.1a |
| Q5 | Update default? | Update icon, hover tip, click to update; no silent auto-update (D28) | § 5.3 |
| Q6 | Proactive widgets? | Both live widgets without the app open and widget suggestions (D29) | § 7.3 |
| Q7 | Screenshots? | In the package (D30) | § 5.2 |
| Q8 | Builder? | Builder app with manual tools and an optional agent; team sharing direct; other workspaces need publish plus workspace-admin approval (D31) | § 5.4, 9.2 |

Defaults answered by the owner (D32): a workspace admin may approve their own app or add-on, with no "only admin" rule (`sharing.selfApprove` lets an org turn it off); the tray or menu-bar icon cannot be hidden while background Mini is on; add-on frames have no per-window limit, but a performance warning shows when three or more are mounted, with a link to System Monitor; widget suggestions use only local usage counters; the Builder agent is on by default when a model provider is enabled and off when none is configured.
