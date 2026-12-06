# Mini platform architecture

Mini is a small native core plus installable **mini apps**. The core (the *shell* and the *host*) owns identity, context switching, layout, permissions, data stores and the package manager. Everything else — Browser, Agent, Terminal, Editor, Voice, Portal, Notes and any app a person vibe-codes — is a package that is installed, configured, run, disabled or uninstalled through the same path, from a catalog served by a portal or from a local file.

The design that this implements is the canvas "Mini — final design" (66 boards). Board ids (S1, A3, PA6 …) are referenced throughout.

## One binary, several roles

Everything ships as one Rust binary, `mini`, with the shell UI and first-party packages embedded.

| Command | Role | What runs |
| --- | --- | --- |
| `mini [--profile DIR] [--dev]` | desktop | Host (in-process) + native window (WRY/Tao) showing the shell; native child webviews for browser tabs |
| `mini serve [--port N] [--profile DIR] [--dev]` | headless host | Host only, on `127.0.0.1` (default port 7410); open the shell in any browser. `--dev` enables `GET /api/v1/dev/shell-token` and `POST /api/v1/dev/link` |
| `mini portal [--data DIR] [--listen ADDR] [--public-url URL] [--seed-demo]` | portal server | Multi-org Portal server (on-prem or hosted), SQLite, blob store on disk; default `127.0.0.1:7420`, data in `<profile>/portal`. `--seed-demo` creates the Acme org, publishes the bundled packages and prints the demo accounts `admin`, `priya`, `sara`, `rahul`, `lena`, `vinny` `@acme.test` once |
| `mini mcp [--name NAME]` | MCP bridge | stdio Model Context Protocol server that connects external agents to a running host |
| `mini call <action> [json] [--as-agent NAME] [--no-wait]` | CLI client | Invokes a typed action on the running host |
| `mini app install <file.minipkg> [--scope user\|workspace\|project] [--yes]` | CLI client | Installs a package through the host; shows the permission review and asks y/N (`--yes` accepts) |
| `mini --version` | | |

`mini app new`, `dev`, `pack` and `publish` are **not implemented**. Use `node tools/create-app.mjs` (scaffold), `node tools/pack-apps.mjs` (pack), `POST /api/v1/packages/publish` or Library › Publish (publish) and `POST /api/v1/dev/link` on a `--dev` host (hot reload). Regression scripts: `python3 tools/e2e-demo.py [mini]` (real binary: portal + host + apps + agents + MCP over HTTP) and `node tools/shell-shots.mjs [mini]` (screenshots of the real shell with a seeded portal; fails on console errors).

Resource budget (targets): binary ≤ 25 MB, host idle RSS ≤ 40 MB (excluding webviews), idle CPU ≈ 0. Prefer small crates; no Node runtime in production; no Electron.

## Components

```
crates/
  mini-contract   Shared types: manifest, actions, capabilities, scopes, actors, grants, requests, events, errors. No I/O.
  mini-store      Local SQLite store (host): schema, migrations, repositories.
  mini-caps       Capability providers: storage.kv, host.fs, host.pty, host.process, net.fetch, vault, model, notify.
  mini-host       Local host service: HTTP API + WebSocket events, package manager, catalog, dispatch, grants,
                  requests (approvals), activity, layout, auth tokens, static serving of shell and app assets,
                  plus browser engines, the relay service, remote environments, the widget runtime and the
                  built-in agent runtimes (see the sections below).
  mini-runtime    Headless JS worker runtime (QuickJS via rquickjs) for app actions (worker.js).
  mini-mcp        MCP server (stdio + streamable HTTP) for external agents.
  mini-portal     Portal server: users, orgs, workspaces, projects, roles, invites, packages, listings,
                  approvals, templates, policies, devices, audit.
  mini-desktop    WRY/Tao window, native webviews for the host.webview capability, menus (macOS, Linux).
  mini            The binary: argument parsing and role selection (desktop, serve, portal, mcp, call, app install).
ui/
  kit             Design tokens + Preact components shared by shell and first-party apps (from the canvas).
  shell           The core interface (Preact + Vite), embedded into the binary.
sdk/
  js              @mini/sdk — app-side bridge, typed host client, view helpers, worker typings.
  types           TypeScript mirror of mini-contract.
apps/
  <name>/         One folder per first-party app: manifest.json, ui/ (Vite), optional worker.js, icon.svg.
tools/            pack-apps.mjs, create-app.mjs, e2e-demo.py, shell-shots.mjs, e2e/ (per-app browser tests), dev-host/.
```

## Process and data model

* **Host** runs in the desktop process (or `mini serve`). It listens on `127.0.0.1:<port>` (default 7410, next free port if taken) and writes `<profile>/runtime.json` with `{port, pid, shellToken, cliToken}` (file mode 0600) so the CLI and `mini mcp` can find it.
* **Profile dir**: `$MINI_HOME` or `~/Library/Application Support/Mini` (macOS) / `~/.local/share/mini` (Linux). Contains `mini.db` (SQLite, WAL), `packages/<app_id>/<version>/` (unpacked), `blobs/`, `vault.key` handling (see vault), `logs/`.
* **Portal** keeps its own `portal.db` and `blobs/` under its data dir. A host connects to zero or more portals (accounts).

## Context: portal → organization → workspace → project

* The sidebar's context switcher (S1, PM4) lists **Local** workspaces (personal, never leave the Mac) and, per connected portal account, its organizations → workspaces → projects.
* The **active context** is `{account?, org?, workspace, project?}`. Apps visible in a context = personal installs (scope `user`) ∪ apps installed for the active workspace ∪ org-required apps (templates) ∪ apps for the active project.
* Catalog visibility inherits downward: a project sees public + org + workspace + project listings; a workspace sees public + org + workspace; etc.

## Apps

* A package (`.minipkg`, zip) has `manifest.json`, `ui/` (static web bundle), optional `worker.js`, `icon.svg`, `README.md`.
* **UI** runs in a sandboxed iframe in the shell (`sandbox="allow-scripts allow-forms allow-popups allow-modals allow-downloads"`, no same-origin). It talks to the shell through `postMessage` and to the host through HTTP with its own **app token** (CORS allowed for the opaque origin). See CONTRACT.md § Bridge.
* **Worker** (`worker.js`) runs headless in the host (QuickJS) to implement actions, so agents, the CLI and external agents can call app actions without any window.
* **Actions** are typed, versioned (`notes.create.v1`) and carry a side-effect class. People, the built-in agent, external agents and the CLI all call the same actions through one dispatcher, which checks grants and raises **requests** when needed (A3).
* **Capabilities** are host services an app may use only after it declares them in its manifest and they are granted (install review L2, runtime requests A3).

## Security model

* Every call carries an **actor**: `user`, `app:<id>`, `agent:<run>` (built-in agent acting for a user), `external:<agent_id>` (MCP/CLI agent), `system`.
* Dispatch order: authenticate token → resolve actor → check the action/capability is declared → check grants and rules (local rules, then org policy when in an org context) → allow, deny, or create a request and wait (with expiry).
* Secrets never reach apps or models: the vault fills credentials into native webviews or injects provider keys inside `model.*` calls.
* App iframes have no same-origin access; app tokens only reach the host API with that app's identity.
* Every allow/deny/request decision and every action invocation by an agent is written to the activity log (A5); org-context events are also sent to the portal audit (PA9).

## Portal

* `mini portal` runs the portal server (SQLite now, schema kept portable to Postgres). First registered user becomes the portal operator.
* Publishing: a developer uploads a `.minipkg` (catalog and install-review `publisher` is the publisher's display-name string) and requests a scope (`user` (private), `project`, `workspace`, `org`, `public`). Approval routing: project → project manager, or workspace/org admin; workspace → workspace admin or org admin; org → org admin/owner; public → portal operator. Approved listings become visible in the catalog of that scope and below.
* **Templates**: an org (or workspace) template lists apps to install by default (required or suggested) when someone joins the org/workspace or a workspace is created. The demo org template requires Agent (and Team board) and suggests Notes, Terminal, Editor and Browser.
* Admin features (PA1–PA11) are served by the Portal **app**, which calls the portal API through the host proxy (capability `portal.api`).

## Desktop

* `mini-desktop` opens a Tao window with a WRY webview on the shell URL (shell token injected by an initialization script, never in the URL).
* `host.webview`: the Browser app asks for native webviews; the shell reports the app iframe's rectangle; the desktop places child WKWebViews (macOS) / WebKitGTK views (Linux) over it and forwards navigation events. In `mini serve` (any browser), the SDK falls back to an iframe.

## Browser engines

* The built-in ("system") engine is the desktop's native webview provider. Downloadable **engine packs** (Chromium) sit behind the same `host.webview` op set, so an app cannot tell which engine renders a page (CONTRACT § 3.6).
* `Engines` is the registry: `GET /api/v1/engines`, artifact downloads (`POST|DELETE /api/v1/engines/{id}/download`), `POST /api/v1/engines/switch`, and lifecycle (idle stop, pack uninstall, quit). `WebviewRouter` routes pages of engine packs to the Chromium provider and everything else to the system engine.

## Relay

* A host-owned relay service (`mini-host/src/relay`) keeps a Mini client and a Mini server connected. The link is one multiplexed WebSocket with per-message deflate contexts; the gateway serves the exact host router behind a session boundary, so streaming and upgrades stay native Axum.
* Devices, DNS resolution and credentials are owned by the relay; UI removal cannot stop or remove it.

## Remote environments

* `mini-host/src/environments` models "the Mini desktops this one is the client of". A record per environment lives in the profile (`environments.json`); the device credential that lets this computer reconnect without a pairing code lives only in the OS keystore.

## Widgets

* Widgets are **data, not frames** (CONTRACT § 3.7). An app declares widgets, each backed by one of its own actions with side effect `none` that returns `WidgetData`; the shell (sidebar, top bar, tray) and the Dashboard draw them with Mini's own components. `widgetrt` enforces the manifest contract at query time, so an app with twenty widgets costs zero frames.

## Built-in agent runtimes

* The host embeds three agent runtimes behind one actor model: **Claude Code** (stream-JSON transport; its tool calls are asked of the person before use), **Codex** (app server; runs in a read-only sandbox and asks when it needs more), and **Pi** (RPC mode; started without tools because Pi cannot ask first). Each runtime's tool calls and plans are passed on for the run to show, under the same dispatch and approval rules as any other actor.
* **ACP agents** (`acp_registry`, `acp_session`, `acp_turn`) are discovered from the official catalog and kept between turns of one conversation, so a kept agent sends only what is new instead of the whole conversation as text. Kept agents are bounded by an idle timeout and a maximum count.

## External agents

* `mini mcp` (stdio) and the host's `/mcp` endpoint (streamable HTTP, mounted by the `mini` binary) expose every invocable action as an MCP tool plus four core tools (`mini_list_apps`, `mini_list_actions`, `mini_recent_activity`, `mini_wait_request`). A new external agent must be approved once in the shell (a request of kind `agent_connect`); it then gets an agent token and acts as `external:<id>` under the same rules. Views are opened with `POST /api/v1/views/open`, which also accepts `appId: "core"` for Mini's own pages (`settings`, `library`, `requests`, `activity`, `onboarding`, `map`, `vault`).
