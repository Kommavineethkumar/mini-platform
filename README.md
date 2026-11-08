# Mini

Mini is a small desktop core plus mini apps. The core is the shell: workspaces, layout, the sidebar (Browser, Day or Stacks layout), approvals, activity, settings. Everything else is an app installed from a catalog: Browser, Agent, Terminal, Editor, Notes, Portal, Team board, Recipes, Voice, Voice Island and a preview Chromium engine. Organisations run a **Portal** that hosts their catalog, members, policies and templates. Anyone can build an app, keep it local or submit it. A project manager or an org admin approves the submission, depending on its scope.

Mini ships as **one native binary**, `mini`:

| Command | What it runs |
| --- | --- |
| `mini` | The desktop app: a native window (WKWebView on macOS) with the host inside |
| `mini serve [--port 7410] [--profile DIR] [--dev]` | The same host without a window, on 127.0.0.1 |
| `mini portal [--data DIR] [--listen 127.0.0.1:7420] [--public-url URL] [--seed-demo]` | A Portal server (SQLite) |
| `mini mcp [--name "Claude Code"]` | MCP over stdio, so external agents can use Mini |
| `mini logs [--tail N] [--path]` | Print the last lines of Mini's log file (secrets removed) or the log folder; see [docs/dev/LOGS.md](docs/dev/LOGS.md) |
| `mini call <action> [json] [--as-agent NAME]`, `mini app install <file.minipkg>` | Developer CLI |

## Install

Mini's releases are not notarized by Apple and not signed with a Windows certificate, so a plain browser download triggers the operating system's warnings. These one-liners avoid them, check the SHA-256 of what they download, install for the current user only (no administrator rights) and can be run again to update. Replace `OWNER/REPO` with this repository (the copy attached to each release has it filled in; the release notes show the exact line).

```sh
# macOS and Linux
curl -fsSL https://github.com/OWNER/REPO/releases/latest/download/install.sh | sh
```

```powershell
# Windows 10/11, in a normal PowerShell window
irm https://github.com/OWNER/REPO/releases/latest/download/install.ps1 | iex
```

Remove with `sh install.sh --uninstall` or `-Uninstall` (your data stays). They need the release to be public; Homebrew, Scoop and winget templates are in `packaging/`. If you download the macOS or Windows build in a browser instead, you will see a warning once: on macOS choose Open Anyway in System Settings > Privacy & Security, on Windows choose More info > Run anyway. Details, trade-offs and how to remove the warnings for good are in [docs/DISTRIBUTION.md](docs/DISTRIBUTION.md).

## Build

You need Rust (stable, via [rustup](https://rustup.rs)) and Node.js 20 or newer. pnpm is enabled through corepack.

```sh
scripts/build.sh              # release build with the window  -> target/release/mini
scripts/build.sh --headless   # without the window (servers)
```

On Linux the window also needs `libwebkit2gtk-4.1-dev` and `libgtk-3-dev`. On macOS no extra packages are needed.

## Try the demo

```sh
# 1. A portal with the Acme demo org. It prints one-time passwords for admin@, priya@, sara@, rahul@, lena@ and vinny@acme.test
target/release/mini portal --data ~/mini-demo-portal --seed-demo

# 2. Mini itself
target/release/mini
```

In Mini, open **Settings › Accounts › Connect a portal**. Enter `http://127.0.0.1:7420`, then `admin@acme.test` and the password the portal printed. Use the workspace switcher in the sidebar to move between **Personal** (local, only yours) and **Acme › Engineering › Mini 1.4**. Joining Acme installs the org's required app (Agent) from the org template and suggests the others. The **Portal** app is where an org is run: members, approvals, catalog review, policies, audit.

Pick a sidebar layout from the sidebar's ⋯ menu (Browser, Day, Stacks). Install **Voice Island** from the Library and press ⌥Space for voice in the top bar. Team board fields and templates are set by org admins in the Portal app (App settings) or in the board's settings.

Data lives in `~/Library/Application Support/Mini` on macOS and `~/.local/share/mini` on Linux. Set `MINI_HOME` to use another folder.

## External agents

Mini is an MCP server. For example, with Claude Code:

```sh
claude mcp add mini -- /path/to/mini mcp --name "Claude Code"
```

Mini asks you to approve the agent once. After that, the agent can use the actions of your installed apps. Your rules, agent mode and org policy apply, and anything risky waits in **Requests**. See [docs/EXTERNAL_AGENTS.md](docs/EXTERNAL_AGENTS.md).

## Build your own app

An app is a folder with `manifest.json`, a UI and optionally a `worker.js` for headless actions. See [docs/APPS.md](docs/APPS.md). Package it to `.minipkg`, then install it locally or publish it to a portal scope (project, workspace, org).

## Layout

```
crates/   mini (binary) · mini-host · mini-desktop · mini-portal · mini-mcp · mini-runtime (QuickJS) · mini-caps · mini-store · mini-contract
ui/       kit (tokens, components) · shell (the core UI)
sdk/      js (@mini/sdk) · types
apps/     agent · browser · editor · notes · portal · terminal
packages/ built .minipkg files embedded into the binary as the bundled catalog
docs/     ARCHITECTURE · CONTRACT · HOST_API · PORTAL_API · APPS · EXTERNAL_AGENTS · research/BROWSER_ENGINES
tools/    pack-apps.mjs · e2e-demo.py · shell-shots.mjs · dev-host
```

## Tests

```sh
cargo test --workspace --exclude mini-desktop
pnpm -r test
python3 tools/e2e-demo.py target/debug/mini    # portal + host + apps + agents + MCP, through the real binary
node tools/shell-shots.mjs target/debug/mini   # the real shell in headless Chrome, with screenshots
tools/desktop-check.sh target/debug/mini       # the real desktop window (WebKit) under Xvfb (Linux)
```
