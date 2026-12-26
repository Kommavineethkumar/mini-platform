# Repository layout

Every crate, package, app and tool in the repository, with a one-line description and an **owner area**. Owner areas come from `docs/AGENTS.md`: touch only your own paths, and file a row in `docs/CHANGE_REQUESTS.md` for anything else. Where `AGENTS.md` does not name an owner, the table says "unassigned" or names the area that has been working there (see `CHANGE_REQUESTS.md`), and the integrator decides.

```text
mini/
  Cargo.toml, Cargo.lock          Rust workspace (one version for every crate: [workspace.package])
  package.json, pnpm-*.yaml       JS workspace: sdk/*, ui/*, apps/*
  tsconfig.base.json              shared TypeScript settings
  crates/  ui/  sdk/  apps/       the code (below)
  packages/                       tracked catalog reference; .local/ holds ignored packages and their generated catalog
  tools/  scripts/  packaging/    build, test and release helpers
  docs/  developer/               contributor and product docs; docs for app developers
  assets/brand/                   icon sources
  README.md  CONTRIBUTING.md      start here
```

## Rust crates (`crates/`)

| Crate | What it is | Owner area |
| --- | --- | --- |
| `mini-contract` | Shared types and traits: manifest, actions, capabilities, actors, requests, events, errors, `HostEnv`. No I/O | integrator |
| `mini-store` | The host's SQLite store: schema, migrations, repositories | host-core |
| `mini-caps` | Capability providers: `storage.kv`, `host.fs`, `host.pty`, `host.process`, `net.fetch`, `vault`, `model`, `notify` | capabilities |
| `mini-host` | The host service: HTTP API and WebSocket events, package manager, catalog, dispatcher, grants, requests, activity, schedules, services, sidebar, widgets, intents, browser-engine router, portal client, static serving | host-core |
| `mini-runtime` | Headless worker runtime (QuickJS via `rquickjs`) that runs `worker.js` | runtime-mcp |
| `mini-mcp` | Model Context Protocol server for external agents (stdio and streamable HTTP) | runtime-mcp |
| `mini-portal` | The Portal server: users, orgs, workspaces, projects, roles, invites, packages, listings, scans, approvals, templates, policies, devices, audit | portal-server |
| `mini-desktop` | The native window (Tao + WRY) and native webviews for `host.webview`: macOS WKWebView, WebKitGTK, WebView2 | desktop |
| `mini` | The binary: argument parsing and role selection (`desktop`, `serve`, `portal`, `mcp`, `call`, `app install`) | host-core until the integrator takes it |

## UI and SDK (`ui/`, `sdk/`)

| Package | What it is | Owner area |
| --- | --- | --- |
| `ui/kit` (`@mini/kit`) | Design tokens (`tokens.css`), icons and Preact components shared by the shell and apps | shell-frame |
| `ui/deck` (`@mini/deck`) | Writes slides as a PowerPoint file: shapes, text, tables, pictures and notes, with a team's colour and logo. No dependencies and no UI | shell-frame |
| `ui/filetext` (`@mini/filetext`) | The words of a file a person added to a message: PDF (the Reader's pdf.js, loaded when needed), Word, Excel, PowerPoint and plain text. No UI. Used by the menu bar's box and the Agent's composer. Its `headless`, `facts`, `days` and `titles` need no browser: Files' and Recipes' workers read documents and find dates, amounts and senders with them | shell-frame |
| `ui/tables` (`@mini/tables`) | Tables as data and on screen: reading and saving CSV and .xlsx (`file/`), questions and their answers (`ask/`), the grid and the sentence (`view/`). Used by the Tables app | unassigned |
| `ui/shell` (`@mini/shell`) | The core interface (Preact + Vite): frame, panes, sidebar, island, palette, bridge to app iframes. Embedded in the binary | shell-frame; `src/pages/` is shell-pages |
| `sdk/js` (`@mini/sdk`) | The app-side library: bridge handshake, typed host client, view helpers, worker typings, `./vite` preset | sdk-apps |
| `sdk/types` (`@mini/types`) | TypeScript mirror of `mini-contract` | integrator |

## Apps (`apps/`)

Each app is a Vite project with `manifest.json`, `icon.svg`, `src/`, optional `src/worker.ts`, and builds to `dist/`.

| App | Id | What it is | Owner area |
| --- | --- | --- | --- |
| `agent` | `dev.mini.agent` | Mini's built-in agent | agent-app |
| `articles` | `dev.mini.articles` | New posts from the sites a person follows, and pages saved to read later, with their pictures ([design](../design/articles.md)) | unassigned |
| `browser` | `dev.mini.browser` | Tabs in the sidebar, groups, private browsing, reader, find | browser-app |
| `browser-chromium` | `dev.mini.engine.chromium` | The Chromium engine pack (downloads Chrome for Testing on demand) | browser-app |
| `dashboard` | `dev.mini.dashboard` | The start page with widgets from apps | unassigned |
| `editor` | `dev.mini.editor` | A small code editor for the workspace folder | sdk-apps |
| `notes` | `dev.mini.notes` | Plain-text notes; the reference app for the developer docs | sdk-apps |
| `platform` | `dev.mini.platform` | Platform tools: worker-only app that offers the platform capabilities to agents as `platform.*` actions (fetch, run a program, git, notify, kept values, models, activity log, reminders, the launcher) and `platform.guide.v1`, the guide from `sdk/types/capabilityGuide.ts` | unassigned |
| `reader` | `dev.mini.reader` | PDF Reader: page view and a reflow reading view for narrow panes and phones, Light, Dark, Sepia and HDR modes, a Liquid Glass toolbar; the Agent reads, searches and cites the open PDF (pdf.js vendored, see `apps/reader/README.md`) | sdk-apps |
| `tables` | `dev.mini.tables` | Tables: opens the CSV and Excel files of the workspace as tables to find, sort, change and save, and keeps tables a team edits together; the parts that read, ask and draw are `ui/tables` | unassigned |
| `portal` | `dev.mini.portal` | Organisations, people, requests and admin on a portal | portal-app |
| `recipes` | `dev.mini.recipes` | Reusable tasks across apps | unassigned |
| `teamboard` | `dev.mini.teamboard` | Shared task board per workspace or project | unassigned |
| `sysmon` | `dev.mini.sysmon` | System Monitor: Mini's own memory, processor and disk use as a sidebar status, a Dashboard widget and a Diagnostics page (`host.metrics`) | unassigned |
| `terminal` | `dev.mini.terminal` | Real shells | sdk-apps |
| `island` | `dev.mini.island` | The top bar: every island activity, and the voice surface | island |
| `voice` | `dev.mini.voice` | Talk to Mini (the microphone and the session; provider of `voice.session`) | island |

## Tools and scripts

| Path | What it does | Owner area |
| --- | --- | --- |
| `tools/pack-apps.mjs` | Zips built apps into `packages/.local/*.minipkg` and writes their catalog (deterministic, validated) | sdk-apps |
| `tools/create-app.mjs`, `tools/templates/` | Scaffolds a new app | sdk-apps |
| `tools/check-case.mjs` | Fails on file names that collide on case-insensitive disks | sdk-apps |
| `tools/dev-host/` | A stand-in host and fake shell page for developing and testing apps without Rust | sdk-apps |
| `tools/e2e/` | Headless-Chrome checks of Notes, Terminal and Editor against the dev host | sdk-apps |
| `tools/e2e-demo.py` | The real binary end to end: portal, host, apps, agents, MCP (standard library only) | sdk-apps (`tools/`) |
| `tools/shell-shots.mjs` | The real shell in headless Chrome with a seeded portal; screenshots; fails on console errors | sdk-apps (`tools/`) |
| `tools/desktop-check.sh` | The real window (WebKitGTK) under Xvfb: apps load, a native page, a pop-up above it | sdk-apps (`tools/`) |
| `tools/frames-check.mjs` | Frame lifecycle: switching apps never reloads iframes; memory and switch time | sdk-apps (`tools/`); written for shell-frame |
| `tools/ui-audit.mjs` | Measures alignment and usability problems in the rendered shell (target sizes, clipping, baselines) | sdk-apps (`tools/`); written for shell-frame |
| `tools/build-dev-docs.mjs` | Builds `developer/` into a static site and keeps its generated tables and code in sync | docs (this file's author) |
| `scripts/build.sh`, `build.ps1` | Clean-checkout build: JS first, then the binary | release (see `CHANGE_REQUESTS.md` RL rows); otherwise integrator |
| `scripts/run-demo.sh` | Build if needed, start the demo portal, open Mini | release; otherwise integrator |
| `scripts/package-*.sh/.ps1` | Installers and bundles per OS; see `docs/RELEASING.md` | release |
| `packaging/` | Per-OS packaging material: macOS plist and entitlements, Windows installer, Linux desktop file, man page, systemd, Docker | release |
| `.github/workflows/` | `build.yml` (every push and PR), `release.yml` (tags) | release |

`tools/README.md` has the full options of the pack, create and dev-host tools.

## Docs

| Path | What it is |
| --- | --- |
| `docs/ARCHITECTURE.md` | The overview: roles, components, data and security model |
| `docs/CONTRACT.md` | The app contract: manifest, capabilities, actors, bridge, worker, events, errors. Source of truth with `mini-contract` |
| `docs/HOST_API.md`, `docs/PORTAL_API.md` | The HTTP APIs of the host and the portal |
| `docs/APPS.md` | Building a first-party app |
| `docs/apps/` | Per-app guides: what an app does, its keys and its rules (`browser.md`, `canvas.md`, `creative.md`, `agent.md`), `launcher.md`, the guide to the launcher for people who use Mini, and `coding.md`, coding across the Editor, Terminal, Files and the Agent |
| `docs/EXTERNAL_AGENTS.md` | Connecting Claude Code, Codex, Cursor over MCP |
| `docs/AGENTS.md` | Who owns what; build and quality rules |
| `docs/CHANGE_REQUESTS.md` | The queue of changes asked of other owners |
| `docs/RELEASING.md` | Versioning, packaging, signing, release day |
| `docs/PARITY.md`, `docs/research/` | Product parity plan and research notes |
| `docs/dev/` | This guide |
| `developer/` | The documentation for app developers (a static site; `node tools/build-dev-docs.mjs serve`) |

## Where things go

* A new **capability**: contract types in `mini-contract` and `sdk/types` (integrator), the provider in `mini-caps` (capabilities), the SDK wrapper in `sdk/js`, the doc in `docs/CONTRACT.md` and `developer/capabilities.md`.
* A new **host API route**: `crates/mini-host/src/api.rs`, a row in `docs/HOST_API.md`, a test in `crates/mini-host/tests/`.
* A new **bridge message**: `ui/shell/src/state/bridgeMsg.ts` (validation), `ui/shell/src/frame/bridge.ts`, `sdk/js/src/`, and `docs/CONTRACT.md` § 5.
* A new **shell page**: `ui/shell/src/pages/<name>/` (shell-pages).
* A new **app**: `node tools/create-app.mjs <name>`, then follow `docs/APPS.md`.
