# Mini

Mini is a small desktop core plus mini apps. The core is the shell: workspaces, layout, the sidebar (Browser, Day or Stacks layout), approvals, activity, settings. Everything else is an app installed from a catalog: Browser, Agent, Terminal, Editor, Notes, Portal, Team board, Recipes, Voice, Island and a preview Chromium engine. Organisations run a **Portal** that hosts their catalog, members, policies and templates. Anyone can build an app, keep it local or submit it. A project manager or an org admin approves the submission, depending on its scope.

Every agent turn that changes files can be undone: the turn shows a receipt (files, lines added and removed) with Undo, which asks once and leaves any file you edited since untouched.

## Install

Visit the [Mini download page](https://mini-platform-downloads.web.app/) for beta availability, the release verification key, and version-specific downloads. You can also [build Mini from source](#build).

The no-fee Mac beta uses a universal build for Apple silicon and Intel. macOS may report an unidentified developer on first open. The direct Windows beta can trigger SmartScreen's unknown-publisher prompt. The Linux x64 Debian package targets Ubuntu 24.04-era systems and depends on WebKitGTK 4.1.

1. On the release page, choose the macOS disk image, Windows x64 installer, or Linux package listed for your system. Download it along with `SHA256SUMS`.
2. If the release includes `SHA256SUMS.minisig`, download it too. Obtain Mini’s trusted minisign public key file from the maintainer through a separate channel and save it as `mini.pub`. From the download folder, run `minisign -Vm SHA256SUMS -p mini.pub` to authenticate the checksum file.
3. Use the hash command in the release notes to check your download against its filename in `SHA256SUMS`. Continue only if the hash matches and any supplied signature verifies. If your operating system blocks installation, contact the maintainer with the version and warning text.

For a command-line install, use the installer script attached to that version, verify its checksum, and run the version-specific command in the release notes. To uninstall, use `sh install.sh --uninstall` on macOS or Linux, or `.\install.ps1 -Uninstall` in PowerShell. Your data stays in place.

## Run Mini

Mini ships as **one native binary**, `mini`:

| Command | What it runs |
| --- | --- |
| `mini` | The desktop app: a native window (WKWebView on macOS) with the host inside |
| `mini serve [--port 7410] [--profile DIR] [--dev]` | The same host without a window, on 127.0.0.1 |
| `mini portal [--data DIR] [--listen 127.0.0.1:7420] [--public-url URL] [--seed-demo]` | A Portal server (SQLite) |
| `mini mcp [--name "Claude Code"]` | MCP over stdio, so external agents can use Mini |
| `mini logs [--tail N] [--path]` | Print the last lines of Mini's log file (secrets removed) or the log folder; see [docs/dev/LOGS.md](docs/dev/LOGS.md) |
| `mini call <action> [json] [--as-agent NAME]`, `mini app install <file.minipkg>` | Developer CLI |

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

Pick a sidebar layout from the sidebar's ⋯ menu (Browser, Day, Stacks). Install **Voice** and **Island** from the Library and use Voice's shortcut (⌘⇧Space by default) for voice in the top bar. With **Keep Mini running in the background** on (Settings > General > Background), the menu-bar icon opens a live popover: requests you can allow or deny in place, running activities with their buttons, and the widgets and quick actions you chose under Customize…; the icon carries a dot while something is waiting. On a Mac, **Show the island at the notch** puts the same live activity at the MacBook notch. Team board fields and templates are set by org admins in the Portal app (App settings) or in the board's settings.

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
