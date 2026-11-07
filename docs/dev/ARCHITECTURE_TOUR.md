# Architecture tour

A guided walk through how Mini fits together, one picture at a time. It assumes you have read the overview in `docs/ARCHITECTURE.md`; the exact message formats live in `docs/CONTRACT.md` and `docs/HOST_API.md`. Diagrams are Mermaid, which GitHub renders.

1. [Processes and roles](#1-processes-and-roles)
2. [A request's path: auth, dispatcher, capability](#2-a-requests-path)
3. [An app's life: install, iframe, bridge, host](#3-an-apps-life)
4. [Native pages and occlusion](#4-native-pages-and-occlusion)
5. [How engines plug in](#5-how-engines-plug-in)
6. [Portal data flow](#6-portal-data-flow)

## 1. Processes and roles

One binary, six roles. The **host** is the center: it owns the database, the dispatcher and the HTTP and WebSocket API. Everything else is a client of that API, including the shell.

```mermaid
flowchart LR
  subgraph desktop["mini (desktop role)"]
    direction TB
    win["Tao window + WRY webview<br/>(mini-desktop)"]
    hostD["Host, in process<br/>(mini-host)"]
    nat["Native pages<br/>WKWebView / WebKitGTK / WebView2"]
    win --- hostD
    nat --- win
  end
  subgraph serve["mini serve (headless role)"]
    hostS["Host on 127.0.0.1:7410"]
  end
  subgraph shellbox["Shell and apps (browser or window)"]
    shell["Shell: Preact<br/>(ui/shell)"]
    frames["App iframes<br/>(sandboxed, opaque origin)"]
    shell --> frames
  end
  workers["Worker runtime<br/>QuickJS (mini-runtime)"]
  db[("mini.db<br/>SQLite, WAL")]
  cli["mini call / mini app install"]
  mcp["mini mcp (stdio)<br/>+ POST /mcp"]
  agents["Claude Code, Codex, Cursor"]
  portal["mini portal<br/>(mini-portal, portal.db)"]
  engine["Engine helper<br/>headless Chromium (CDP)"]

  shell -->|"HTTP + WS, shell token"| hostD
  shell -->|"HTTP + WS (serve)"| hostS
  frames -->|"HTTP, app token"| hostD
  hostD --> db
  hostS --> db
  hostD --> workers
  hostS --> workers
  cli -->|"runtime.json: port + cliToken"| hostS
  mcp -->|"runtime.json"| hostS
  agents --> mcp
  hostD -->|"accounts, catalog, publish"| portal
  hostD -->|"host.webview via CDP"| engine
```

**Roles.** `mini` (no arguments) is the desktop app: the host runs in the same process as the window. `mini serve` is the host alone, which you open in any browser. `mini portal` is the portal server, a separate process with its own database. `mini mcp` is a stdio bridge for external agents; it reads `<profile>/runtime.json` to find a running host. `mini call` and `mini app install` are small CLI clients of the same API. In code, `crates/mini/src/main.rs` picks the role, `mini-host` builds the host, and `mini-desktop` adds the window.

**Tokens.** Every client authenticates with a token, and the token decides the actor: the shell has a **shell token** (injected into the window by an init script, or fetched from `/api/v1/dev/shell-token` on a `--dev` host), the CLI a **CLI token**, each app a 24-hour **app token**, each agent an agent token. `runtime.json` (mode 0600) holds the port and the shell and CLI tokens.

## 2. A request's path

What happens when anything calls an action, whether a person clicking, the Agent, an external agent, another app, a schedule or `mini call`. All of them reach the same function.

```mermaid
sequenceDiagram
  autonumber
  participant C as Caller
  participant A as auth (mini-host)
  participant D as dispatcher
  participant R as rules and org policy
  participant Q as requests (approvals)
  participant W as worker (QuickJS)
  participant K as capability (mini-caps)
  participant L as activity log

  C->>A: POST /api/v1/actions/invoke {action, input} + Bearer token
  A->>A: token to actor (user, app, agent, external, system)
  A->>D: invoke(actor, action, input, context)
  D->>D: find the app that provides the action, validate input against its schema
  D->>R: verdict for (actor, action, side effect, where)
  alt allow
    R-->>D: Allow
  else deny
    R-->>D: Deny (denied_by_rule)
    D->>L: log denied
    D-->>C: 403 {status: denied}
  else ask
    R-->>D: Ask
    D->>Q: create request (hash of the input)
    D-->>C: 202 {status: pending, request} (or wait, long-poll)
    Q-->>D: decision: allow once, for task, always, or deny
  end
  D->>W: run worker action (30 s default)
  W->>K: ctx.cap("storage.kv", "set", ...)
  K->>K: declared? granted? rule? path and host confined?
  K-->>W: result
  W-->>D: output
  D->>L: log allowed, result, actor
  D-->>C: 200 {status: ok, output}
```

Where to read the code: the token-to-actor step is in `crates/mini-host/src/auth.rs`. The verdict logic is `decide` in `dispatch.rs`: `user` and `system` are never asked, apps follow rules, and agents follow the agent mode (Read, Ask or Full). Requests are created with `create_request_bound`, which stores a hash of the input so an approval covers exactly what the person saw. Workers run through the `WorkerExecutor` trait that `mini-runtime` implements. Capabilities go through `caps.rs` and `mini-caps`, which **check declaration and grants again** on every call.

Things to remember: the actor always comes from the token, never the body; an action can be UI-handled (the shell asks an open view instead of running a worker); and every outcome is written to the activity log.

## 3. An app's life

From a `.minipkg` on disk to pixels and back.

```mermaid
sequenceDiagram
  autonumber
  participant P as .minipkg or catalog
  participant H as host
  participant U as person
  participant S as shell
  participant F as app iframe (sandboxed)

  P->>H: POST /api/v1/apps/install (file, catalog or bytes)
  H->>H: verify sha-256, manifest, paths, action id conflicts
  H-->>U: install review (capabilities, reasons) if needed
  U->>H: confirm
  H->>H: unpack to profile/packages/id/version, store grants
  H-->>S: event apps.changed
  U->>S: open the app
  S->>H: GET /apps/id/version/ui/index.html?view=main&instance=i1
  H-->>S: files with CSP and sandbox
  S->>F: load in iframe (no allow-same-origin)
  F->>S: postMessage {mini:1, type: hello}
  S->>H: mint app token (24 h)
  S-->>F: init {hostUrl, token, app, view, context, theme, settings}
  F->>H: HTTP with app token: cap calls, invoke, settings
  F->>S: setTitle, toast, openView, island, sidebar, status, intent.send
  S-->>F: theme, context, visibility, lifecycle, settings, command
  Note over S,F: about 1 h before expiry the shell sends a new token
  S->>F: lifecycle hidden, then discarding (300 ms to save)
  U->>H: disable or uninstall
  H-->>S: event apps.changed (frame removed, workers stop)
```

The shell code for the iframe side is in `ui/shell/src/frame/` (`AppFrame.tsx`, `bridge.ts`, `Frame.tsx`) and the message validation in `ui/shell/src/state/bridgeMsg.ts`; the SDK side is `sdk/js/src/bridge.ts` and `mini.ts`. Frames are **never re-parented**: moving an iframe in the DOM reloads it, so they live in one layer and are positioned over placeholders, with up to `core.frames.keepAlive` hidden ones kept alive (`frameLru.ts`).

## 4. Native pages and occlusion

`host.webview` pages are real native views drawn **above** the shell's HTML. Anything HTML that pops up over them would be hidden, so the shell *occludes* them: the desktop swaps visible pages for pictures while an overlay is open.

```mermaid
sequenceDiagram
  autonumber
  participant O as overlay (menu, dialog, palette)
  participant S as shell (occlusion.ts)
  participant D as desktop (mini-desktop)
  participant N as native pages

  O->>S: occlude("reason") (kit Popover, Dialog, Sheet do this)
  S->>D: IPC occlude on:true (repeated every 1 s: a lease)
  D->>N: snapshot every visible page
  D->>S: occlusion(seq, pages with png and rect)
  S->>S: paint pictures above panes, below overlays, wait 2 frames
  S->>D: occlusionPainted(seq)
  D->>N: hide native views (state kept)
  Note over O,N: the overlay is now visible above the pictures
  O->>S: release (about 90 ms after the last overlay closes)
  S->>D: IPC occlude on:false
  D->>N: show views again
  D->>S: occlusion(seq, pages: [], done: true)
  S->>S: drop the pictures
```

Nothing can leave pages hidden for good: no acknowledgement within 600 ms hides them anyway; snapshots slower than 1.5 s are skipped; a shell reload ends occlusion; and the whole thing is a **lease**, so the desktop shows pages again if it has not heard `on:true` for 3.5 s. App code that puts its own HTML over its own pages calls `mini.ui.occlude(true)`. The shell side is `ui/shell/src/state/occlusion.ts`, the desktop side `crates/mini-desktop/src/occlusion.rs`. In `mini serve` (a browser) all of this is a no-op, and `host.webview` falls back to an iframe.

## 5. How engines plug in

The Browser app asks for pages through one capability. The host decides which **engine** shows them.

```mermaid
flowchart TB
  app["Browser app<br/>POST /api/v1/cap/host.webview/op"]
  router["WebviewRouter<br/>(mini-host/src/engines)"]
  sys["system engine<br/>desktop provider"]
  cr["Chromium provider<br/>CDP over WebSocket"]
  native["Native views<br/>WKWebView / WebKitGTK / WebView2"]
  proc["Headless Chromium<br/>one per pack and store"]
  reg["Engine registry<br/>GET /api/v1/engines"]
  pack["Engine pack<br/>.minipkg with an engine block"]
  dl["Download, sha-256 and size check,<br/>unpack to profile/engines"]
  frames["webview.frame events (JPEG)<br/>+ frameAck + input ops"]

  app --> router
  router -->|"engine: system"| sys --> native
  router -->|"engine: pack id"| cr --> proc
  proc --> frames --> app
  pack --> reg
  reg --> dl --> proc
  router -. "cookies export and import on switch" .-> reg
```

An **engine pack** is an ordinary `.minipkg` whose manifest has an `engine` block describing per-platform artifacts. The package stays tiny; the host downloads the artifact on demand, verifies it, unpacks it under `<profile>/engines/<packId>/<version>/` and owns the helper process (one per pack and store, stopped when idle, uninstalled or when Mini quits). The built-in engine places a **native view**; the Chromium pack renders **off-screen** and streams frames to the app, which sends input back through a small, closed set of ops, so no app ever gets raw access to an engine. A person can switch engines in Settings, and cookies move with them. For development, `MINI_ENGINE_LOCAL_<ID>` points at a Chrome on your machine and `MINI_ENGINE_ARTIFACT_<ID>` at a local artifact (see [DEBUGGING](DEBUGGING.md)). Read `docs/CONTRACT.md` § 3.6 and `docs/research/BROWSER_ENGINES.md`.

## 6. Portal data flow

A portal is optional. A host connects to zero or more, each as an **account**.

```mermaid
flowchart LR
  subgraph device["Your device (host)"]
    acct["Accounts<br/>(portal token in the vault)"]
    tree["Cached /me tree<br/>org, workspaces, projects"]
    cat["Catalog = bundled + portal listings"]
    pa["portal.api proxy<br/>(first-party apps)"]
    rules["Rules: local + org (locked)"]
    portalapp["Portal app, Team board"]
  end
  subgraph portal["mini portal"]
    api["API: auth, orgs, roles"]
    pkg["Packages, versions, scan"]
    list["Listings and approvals"]
    tpl["Templates and policies"]
    aud["Audit"]
    pdb[("portal.db + blobs")]
  end
  dev["Developer: Library, Publish"]
  appr["Approver"]

  acct -->|"login, register, invite"| api
  api --> tree
  tree --> rules
  portalapp --> pa -->|"as the person"| api
  dev -->|"POST /api/v1/packages/publish"| pkg
  pkg --> list
  appr -->|"approve, reject, block"| list
  list -->|"approved listings"| cat
  tpl -->|"required and suggested apps"| cat
  cat -->|"install, verify sha-256"| device
  device -->|"org context events"| aud
  api --- pdb
  pkg --- pdb
```

Walking it: a person **connects** an account (token stored in the vault, never shown to apps); the portal returns the **tree** of organisations, workspaces and projects, which becomes the context switcher; a developer **publishes** a package, the portal **scans** it and creates a **listing** whose status depends on who can approve that scope; approved listings join the host's **catalog** for that scope and below, and org **templates** list apps to install by default; installs verify the sha-256; org-context events are sent to the portal **audit**. The Portal and Team board apps reach the portal through the host's `portal.api` proxy, acting as the person. If the portal is unreachable the account goes `offline` and the cached tree keeps working. The client code is `crates/mini-host/src/portal.rs`; the server is `crates/mini-portal` (`scan.rs` for the package scan, `perm.rs` for roles).
