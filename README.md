# Mini

Mini is a small desktop app with a browser, an AI agent, a terminal and notes, all in one window. Its core is small. Everything else is a mini app that you install, turn off or remove in the same way. Agents use the actions of your apps and ask before anything external or destructive.

Mini is in beta for macOS, Windows and Linux. [Install Mini](#install), then [try the demo](#try-the-demo).

**New to Mini?** Read [a simple guide to Mini](docs/GETTING_STARTED.md). It takes a few minutes and needs no technical knowledge.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/shell-dark.png">
  <img src="docs/assets/readme/shell-home.png" alt="The Mini window: a sidebar of apps on the left and the Notes app open on the right">
</picture>

## Install

Get Mini from the [download page](https://mini-platform-downloads.web.app/) or the [public releases](https://github.com/Kommavineethkumar/mini-releases/releases). The first public beta may not be published yet, so check there first. The beta installers are not notarized or code-signed, so your system may warn you the first time you open Mini.

| System | You need | What to expect |
| --- | --- | --- |
| macOS | macOS 13 or later, Apple silicon or Intel (one universal build) | Drag **Mini Platform.app** to Applications. macOS may report an unidentified developer on first open. |
| Windows | Windows 10 or 11, x64 | Run the setup EXE or use the portable ZIP. Setup installs WebView2 if it is missing. SmartScreen may show an unknown-publisher prompt. |
| Linux | x64, Ubuntu 24.04 or similar, with GTK 3 and WebKitGTK 4.1 | Install the Debian package with `apt`. |

<details>
<summary>Check your download before you install it</summary>

1. Put the package, `SHA256SUMS` and `SHA256SUMS.minisig` from one release in the same folder.
2. Download [`mini.pub`](https://mini-platform-downloads.web.app/mini.pub). Check that its SHA-256 matches the digest published in [docs/DISTRIBUTION.md](docs/DISTRIBUTION.md), which you should confirm through a separate channel you trust.
3. In that folder, run `minisign -Vm SHA256SUMS -p mini.pub`.
4. Hash the package and compare the result with its line in `SHA256SUMS`:
   - macOS: `shasum -a 256 FILE`
   - Windows: `Get-FileHash -Algorithm SHA256 -LiteralPath FILE`
   - Linux: `sha256sum FILE`

Continue only if the hash matches and the signature verifies. If your system blocks the install, contact the maintainer with the version and the warning text.

**From the command line.** Download `install.sh` (macOS, Linux) or `install.ps1` (Windows) from the release page (in a checkout they are in `scripts/`), read it, then run `sh install.sh` or `.\install.ps1`. No admin rights are needed. Running it again updates Mini.

**Uninstall.** Run `sh install.sh --uninstall` or `.\install.ps1 -Uninstall`. If you installed the app yourself, remove it the usual way (delete the app, or use Settings › Apps on Windows). Your data stays in place.

</details>

## Try the demo

Mini comes with a made-up company, Acme, so you can see an organisation workspace without any setup. First [install Mini](#install) or [build it](#build-from-source). The commands below use `target/release/mini`; if you installed Mini, use its `mini` binary instead.

1. In a terminal, start a demo portal and leave it running. It prints a one-time password for each demo account, so copy the one for `admin@acme.test`.
   ```sh
   target/release/mini portal --data ~/mini-demo-portal --listen 127.0.0.1:7421 --seed-demo
   ```
2. In a second terminal, start Mini.
   ```sh
   target/release/mini
   ```
3. In Mini, open **Settings › Accounts › Join an organisation**. Enter `http://127.0.0.1:7421`, `admin@acme.test` and the password from step 1.
4. Use the workspace switcher in the sidebar to move between **Personal** and **Acme › Engineering › Mini 1.4**. ("Mini 1.4" is a demo project name, not the app version.)

When you are done, press Ctrl-C in the portal terminal to stop it.

## What you get

**A calm shell.** The sidebar holds your workspaces, chats and tabs. Choose a sidebar layout in Settings › Appearance. Rarely used controls sit under "More", so each screen shows one clear next step.

![A short recording of Mini: Notes, a terminal and the sidebar](docs/assets/readme/demo.gif)

**Widgets: see and do things without opening an app.** A widget is a small live card from an app.

* **Add one.** Point at the lower part of the sidebar and press **Add widget**. Once you have one, press **+** beside Widgets. The Widget gallery opens with ready-made sets, such as Plan my day, and every single widget.
* **Use it.** Press a card to open it. Tick something off, press its button or type a line in its box. Most of these have Undo.
* **Change it.** Its **⋯** menu moves it, shows one card at a time, changes how it looks or removes it.
* **Other places.** Widgets also go to the top bar, the Dashboard and the menu bar (Settings › Appearance › Menu bar, or System tray on Linux).
* **With the keyboard.** Press ⌘K (Ctrl+K on Windows and Linux) and type "widget", or a widget's name.
* **All at once.** Turn on Widgets at a glance in Settings › Advanced › Labs, then press ⇧⌘' (Ctrl+Shift+').

**The command bar: find and do anything.** Press ⌘K (Ctrl+K on Windows and Linux) and type a name, a sentence or a question. Type `?` to see examples. The [command bar guide](docs/apps/launcher.md) shows everything it does.

**Library and apps.** Every app ships inside the `mini` binary. You find them in the Library and install or turn them on there.

**What's new.** [docs/WHATS_NEW.md](docs/WHATS_NEW.md) lists what you can now do in each app, and which features are in Labs.

![The Library, where you find and install apps](docs/assets/readme/library.png)

![The Notes app with a saved note, next to the sidebar](docs/assets/readme/app-notes.png)

**Organisations.** An organisation can run its own portal with a catalog of apps, members, policies and templates. Anyone can build an app and keep it local or submit it for approval.

<img src="docs/assets/readme/portal.png" width="49%" alt="The Portal app: the members of an organisation and its admin pages">
<img src="docs/assets/readme/workspace.png" width="49%" alt="An Acme workspace (Engineering) with the Board app showing a project's tasks in columns">

**Settings.** Appearance, accounts, background running, diagnostics and more, with search.

![Settings, with a search box and grouped pages](docs/assets/readme/settings.png)

**Undo for agent changes.** Every agent turn that changes files shows a receipt (files, lines added and removed) with Undo. Undo asks once and leaves any file you edited since untouched. When the turn also changed things in your apps, Undo lists what goes back and you choose.

### Apps

| App | What it does |
| --- | --- |
| Agent | Chat with Mini. It uses your apps' actions and asks before sensitive ones. |
| Browser | Tabs in the sidebar, snooze, groups, private browsing, reader mode and find. |
| Terminal | Real shells with tabs, split panes and profiles. |
| Editor | A small code editor for your workspace folder. |
| Notes | Markdown notes with checklists, #tags and [[links]]. |
| Files, Reader, Tables, Vault | Browse and preview files, read PDFs, open and change CSV and Excel files, manage vault items and 2FA codes. |
| Recipes, Voice, Builder | Reusable tasks, talking to the agent with a shortcut, making your own app from a blueprint. |
| Portal, Board, Schedule, Check-ins, Canvas, Creative | Team tools: organisations, a shared task board, the team week, project check-ins, a sketch board and brainstorm sessions. |
| Dashboard, Island, Remote, System Monitor | Your start page, a live activity strip at the top of the window, a remote control, and how much memory, CPU and disk Mini uses. |
| Capital, Focus, Habits, Countdowns | Private hours planning, a focus timer, things to do regularly, and the days until or since something. |
| Chores, Cookbook, Trips, Belongings, Car and bike | Jobs that come round again, dinners and a shopping list, travel plans, what you own, and care for your car or bike. |
| People, Keep in touch, Workouts, Watch and read, Flashcards | Contacts, birthdays, exercise, films and books for later, and cards to learn from. |
| Spending, Bills, Shared costs, Invoices | Where the money goes, what is due next, who owes whom, and invoices to send. |
| Articles, Text tools, QR codes | Follow sites and save pages to read, tidy and compare text, and make QR codes. |
| Moldable, Tests, Platform tools, Dusk | Small scripts with views of what comes out, checks for web APIs, what lets the agent use Mini itself, and a plum colour theme. |
| Chromium · developer preview | An optional Chromium browser. Mini downloads Chrome for Testing from Google the first time you use it. |

### Recent changes

- **Background running.** Settings › General › Background can keep Mini running with no window and start it at login. The menu bar shows live requests and activity, and on a Mac the same activity can show at the notch.
- **Voice.** A simpler Voice screen with one main button. Rarely changed rows sit under "More options".
- **The agent browses quietly.** It opens pages in a tab behind yours and shows a preview card in the chat.
- **Browser.** Middle-click a history row, start-page tile or address suggestion to open it in a background tab. You can rename tab groups.
- **Schedule.** Join a meeting from the sidebar or the Dashboard reminder.
- **Calmer screens.** Rarely used controls in Agent, Browser, Terminal, Board, Schedule, Voice and the island moved under "More".

## Run Mini

Mini ships as one native binary, `mini`:

| Command | What it does |
| --- | --- |
| `mini` | Open the desktop app: a native window with the host inside |
| `mini serve [--port N] [--profile DIR] [--dev]` | The same host without a window, on 127.0.0.1 |
| `mini portal [--data DIR] [--listen 127.0.0.1:7420] [--public-url URL] [--seed-demo] [--closed]` | Run a portal server (SQLite) |
| `mini mcp [--name NAME] [--compact]` | Let other AI assistants use Mini (over stdio) |
| `mini logs [--tail N] [--portal] [--path]` | Print the last lines of Mini's log (secrets removed), or the log folder. See [docs/dev/LOGS.md](docs/dev/LOGS.md). |
| `mini call <action> [json] [--as-agent NAME] [--no-wait] [--key KEY]` | Run an action on the running host |
| `mini app new\|check\|schema\|pack\|dev\|install` | Build, check and install apps |

Run `mini --help` for every command and flag, and `mini --version` for the version.

## Build from source

You need:

- Rust. The repo pins 1.99.1 in `rust-toolchain.toml`, and [rustup](https://rustup.rs) installs it for you.
- Node.js 20 or newer (CI uses 22).
- pnpm, through corepack (`corepack enable pnpm`).

```sh
scripts/build.sh              # release build with the window -> target/release/mini
scripts/build.sh --headless   # without the window (servers)
scripts/build.sh --debug      # debug build -> target/debug/mini (used by the tests below)
```

On macOS no extra packages are needed, and you can double-click `Build Mini.command`. On Linux the window also needs `libwebkit2gtk-4.1-dev`, `libgtk-3-dev`, `libsoup-3.0-dev` and `libjavascriptcoregtk-4.1-dev`.

On Windows, run `scripts\build.ps1` in PowerShell (`-Debug` and `-Headless` match the flags above), or double-click `Run Mini.cmd` to build, start the demo portal and open Mini.

To make installers, run `scripts/package-macos.sh`, `scripts/package-linux.sh` or `scripts\package-windows.ps1` (`scripts/package-windows.sh` cross-builds from Linux or macOS). They write to `dist/`. How a release is made is in [docs/RELEASING.md](docs/RELEASING.md), and what is published and how to check it is in [docs/DISTRIBUTION.md](docs/DISTRIBUTION.md).

## External agents

Claude Code, Codex, Cursor or any other AI assistant that supports MCP can use the actions of the apps you have installed. Mini must be running.

```sh
claude mcp add mini -- /path/to/mini mcp --name "Claude Code"
```

The first time, the agent appears in **Requests** as a guest. Approve it with **Connect** and it keeps that connection. Your rules, agent mode and organisation policy still apply, and anything risky waits in **Requests**. See [docs/EXTERNAL_AGENTS.md](docs/EXTERNAL_AGENTS.md).

<details>
<summary>More about external agents</summary>

- With many apps installed, add `--compact`. The agent then gets six tools (`mini_list_apps`, `mini_list_actions`, `mini_recent_activity`, `mini_capabilities`, `mini_wait_request` and `mini_call`) instead of one tool per action.
- Clients that speak HTTP can use `http://127.0.0.1:7410/mcp` with a bearer token. See the doc above for setup.
- From a script: `mini call <action> '{"json":"input"}' --as-agent NAME`. Exit status 0 means done, 1 an error and 2 waiting for your approval in Mini.
- `mini requests` lists what waits for you. `mini approve <id>` and `mini deny <id>` answer from the command line.
- To run Mini's own agent through Claude Code, Codex or Pi, see [docs/AGENT_HARNESSES.md](docs/AGENT_HARNESSES.md).

</details>

## Build your own app

An app is a folder with a `manifest.json`, a UI and, if you want, a `src/worker.ts` for headless actions. You build inside a checkout of this repo, because the SDK packages (`@mini/kit`, `@mini/sdk`, `@mini/types`) are not published yet. You need Node.js 20 or newer and pnpm.

```sh
mini app new hello --dir apps
pnpm install && pnpm --filter @mini-app/hello build
mini app check apps/hello
mini app pack apps/hello --out hello.minipkg
mini app install hello.minipkg
```

`mini app dev apps/hello` reloads the app while you edit it. Start with [developer/welcome.md](developer/welcome.md). Packaging and publishing are in [docs/APPS.md](docs/APPS.md).

## Where your data lives

Mini keeps your data on your computer, in one folder, and its logs in another:

| System | Data | Logs |
| --- | --- | --- |
| macOS | `~/Library/Application Support/Mini` | `~/Library/Logs/Mini/` |
| Windows | `%APPDATA%\Mini` | `%LOCALAPPDATA%\Mini\logs\` |
| Linux | `$XDG_DATA_HOME/mini` or `~/.local/share/mini` | `$XDG_STATE_HOME/mini/logs/` or `~/.local/state/mini/logs/` |

Set `MINI_HOME` to use another data folder. The host listens only on `127.0.0.1`. Secrets stay in the vault and never reach apps or models. In the app, Settings › Advanced › Diagnostics has the log actions.

## Layout

<details>
<summary>What is in this repo</summary>

```text
crates/     Rust workspace (12): mini (the one binary) · mini-host · mini-desktop · mini-portal · mini-mcp
            · mini-runtime (QuickJS) · mini-caps · mini-store · mini-contract
            · mini-assets (embedded shell and bundled apps) · mini-seal (data at rest) · mini-trust (release verification)
ui/         kit (tokens, components) · shell (the core UI) · genui · smaller parts that apps share
sdk/        js (@mini/sdk) · types (@mini/types)
apps/       Mini's own apps: agent, browser, terminal, editor, notes, portal, … (each with a manifest.json)
packages/   built .minipkg files and their catalog.json go in packages/.local (not in git) and are embedded into the binary
developer/  docs for people building apps for Mini
docs/       ARCHITECTURE · CONTRACT · HOST_API · PORTAL_API · APPS · EXTERNAL_AGENTS · research/ · dev/ (contributor guides)
tools/      build, test, lint and release helpers: pack-apps.mjs · e2e-demo.py · shell-shots.mjs · gate.sh · dev-host/
scripts/    build, install and package scripts
packaging/  installers and service files
assets/     brand icons and browser automation scripts
```

A fuller map is in [docs/dev/REPO_LAYOUT.md](docs/dev/REPO_LAYOUT.md). Its tables are partly out of date.

</details>

## Tests

```sh
cargo test --workspace --exclude mini-desktop
pnpm -r test
tools/gate.sh --fast    # quick loop: case check, typecheck, lint, JS tests, cargo test
```

<details>
<summary>End-to-end checks (need a debug build)</summary>

Run `scripts/build.sh --debug` first.

```sh
python3 tools/e2e-demo.py target/debug/mini    # portal + host + apps + agents + MCP, through the real binary
node tools/shell-shots.mjs target/debug/mini   # the real shell in headless Chrome, with screenshots
tools/desktop-check.sh target/debug/mini       # the real desktop window under Xvfb (Linux only)
```

</details>

See [CONTRIBUTING.md](CONTRIBUTING.md) for the full checks.

## Licence

Mini is licensed under the [Apache License 2.0](LICENSE) (see [NOTICE](NOTICE)). Third-party software it includes is listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
