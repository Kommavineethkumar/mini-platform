# Setup

How to get a working build of Mini on macOS, Linux and Windows, and what to do when it does not work.

Mini ships as one native binary, `mini`. The UI kit, SDK, shell and first-party apps are **embedded** in it, so the JavaScript is always built before the Rust: `scripts/build.sh` (macOS, Linux) and `scripts/build.ps1` (Windows) do both in the right order.

## What you need

| Tool | Version | Notes |
| --- | --- | --- |
| Rust | stable, via [rustup](https://rustup.rs) | `cargo` must be on `PATH` (the scripts also look in the usual places) |
| Node.js | 20 or newer (CI uses 22) | ships `corepack`, which provides pnpm |
| pnpm | the version in `package.json` (`packageManager`) | enabled automatically through `corepack enable pnpm` |
| Chrome or Chromium | any recent | only for browser checks (`tools/e2e`, `shell-shots`, `frames-check`, `ui-audit`); `tools/chrome-path.mjs` picks it, and `CHROME` overrides the pick |
| Python 3 | any recent 3.x | only for `tools/e2e-demo.py` and the desktop check |

### macOS (13 or newer)

```sh
xcode-select --install                                   # compiler and linker
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
brew install node                                        # or nvm; Node 20+
```

Nothing else is needed: the window uses the system's WKWebView. The stock `bash` is 3.2, and the scripts are written for it (see Troubleshooting).

### Linux (Debian and Ubuntu names; use your distribution's equivalents)

```sh
sudo apt-get install -y build-essential pkg-config curl git \
  libwebkit2gtk-4.1-dev libgtk-3-dev libsoup-3.0-dev libjavascriptcoregtk-4.1-dev
# for tools/desktop-check.sh (the real window under a virtual display):
sudo apt-get install -y xvfb xdotool imagemagick
```

The window needs **WebKitGTK 4.1** and GTK 3. If you only need the host (servers, CI, working on the shell or the Rust crates), skip the first line of packages and build headless: `scripts/build.sh --headless`.

### Windows 10 or 11

* **Rust** with the MSVC toolchain, and **Visual Studio Build Tools** with the "Desktop development with C++" workload.
* **Node.js** 20 or newer.
* The window uses the **Microsoft Edge WebView2 Runtime**, which Windows 11 and current Windows 10 already have. If it is missing, install the Evergreen runtime from Microsoft.
* Use PowerShell. Git Bash is useful for the shell scripts in `tools/` and `scripts/package-*.sh`, but `scripts\build.ps1` is the way to build.

## The first build

```sh
git clone <your fork or the repository> mini && cd mini
scripts/build.sh              # release, with the window  -> target/release/mini
scripts/build.sh --debug      # faster, bigger            -> target/debug/mini
scripts/build.sh --headless   # without the window (no WebKitGTK needed)
```

On Windows:

```powershell
scripts\build.ps1             # release   -> target\release\mini.exe
scripts\build.ps1 -Debug      # debug
scripts\build.ps1 -Headless
# if scripts are blocked on this PC:
powershell -ExecutionPolicy Bypass -File scripts\build.ps1
```

What the script does, in order:

1. Finds `cargo`, `node` and `pnpm` (enabling pnpm through corepack when needed).
2. `pnpm install --frozen-lockfile`.
3. `pnpm build`: checks for file names that would collide on a case-insensitive disk, builds `sdk/`, `ui/`, every app, then packs the apps and their catalog into `packages/.local/` (the **bundled catalog**).
4. `cargo build -p mini` with or without the window.

The first Rust build takes several minutes; later ones are incremental. Expect a release binary of about 25 MB at most (the budget; see [CONVENTIONS](CONVENTIONS.md)).

### Run it

```sh
target/debug/mini                    # the desktop app: native window
target/debug/mini serve --dev        # headless host on http://127.0.0.1:7410, with the dev endpoints
scripts/run-demo.sh                  # builds if needed, starts a demo portal (Acme), opens Mini
```

Data lives in `$MINI_HOME`, or `~/Library/Application Support/Mini` (macOS) and `~/.local/share/mini` (Linux). **Use a throwaway profile while developing**: `mini serve --dev --profile /tmp/mini-dev`.

### The inner loop

| Working on | Loop |
| --- | --- |
| Rust crate | `cargo test -p <crate>` and `cargo clippy -p <crate>` |
| The shell | `target/debug/mini serve --dev` in one terminal, `pnpm --filter @mini/shell dev` in another (Vite proxies the API to the host; `MINI_HOST` overrides the address) |
| An app | `pnpm --filter @mini-app/<name> test` and `build`, then `node tools/pack-apps.mjs --apps <name>` and install it ([TESTING](TESTING.md)) |
| The shell, with no rebuild of Rust | `MINI_DEV_UI=1 target/debug/mini serve --dev` serves `ui/shell/dist` from disk instead of the embedded copy |

Do not run `cargo build --workspace` or `cargo test --workspace` while other people are mid-change in other crates; scope to your crate (see [WORKFLOW](WORKFLOW.md)).

## Troubleshooting

### "error: missing cargo" or "node: not found"

Rust and Node are often installed but not on `PATH` in the current shell (rustup without its shell hook, Homebrew rustup, nvm). The scripts search `~/.cargo/bin`, Homebrew's rustup, `~/.rustup/toolchains/stable-*/bin`, Homebrew's `bin` and `~/.nvm/versions/node/*/bin`. If yours is elsewhere, add it to `PATH` and run again.

### `pnpm install --frozen-lockfile` fails

The lockfile and a `package.json` disagree. Do not delete the lockfile; run `pnpm install` once, check that `pnpm-lock.yaml` changed only as you intended, and include it in your change. Make sure `corepack enable pnpm` has run, so you use the pinned pnpm version.

### Case-insensitive file systems (macOS, Windows)

`Accounts.tsx` and `accounts.ts` are two files on Linux and one on a default Mac or Windows disk, and `import "./Accounts"` then resolves to either. `node tools/check-case.mjs` (run by `pnpm build`) fails when two source files collide that way. Fix it by renaming one of them. A checkout made on Linux can contain such pairs that a Mac cannot even check out.

### Where are Mini's logs?

Mini writes rotating log files: macOS `~/Library/Logs/Mini/`, Windows `%LOCALAPPDATA%\Mini\logs\`, Linux `~/.local/state/mini/logs/`. `mini logs --tail 200` prints the end of the newest one (secrets removed) and `mini logs --path` the folder. Start Mini with `MINI_LOG=debug` for more detail. See [LOGS.md](LOGS.md).

### macOS: bash 3.2

macOS ships bash 3.2, where expanding an **empty array** under `set -u` is an error. The scripts use plain word lists (`profile=--release`, `features=`) instead of arrays, and unquoted empty variables on purpose (`# shellcheck disable=SC2086`). Keep to bash 3.2 syntax in any script you touch: no `mapfile`, no associative arrays, no `${var,,}`, and test on a Mac or with `bash --version` 3.2.

### Linux: WebKitGTK not found or too old

`pkg-config` errors mentioning `webkit2gtk-4.1`, `javascriptcoregtk-4.1` or `libsoup-3.0` mean the development packages are missing. Package names differ: Fedora is `webkit2gtk4.1-devel`, Arch `webkit2gtk-4.1`. The window needs **WebKitGTK 4.1**; the cookie export and import feature needs **2.42 or newer**, which is also the floor `wry` needs. On a distribution that has only the older 4.0 series, build `--headless` and use `mini serve` with a browser. Run `crates/mini-desktop/scripts/smoke-linux.sh` to check the real WebKitGTK path.

On a machine with no display, or under Xvfb, set `WEBKIT_DISABLE_COMPOSITING_MODE=1` (CI does).

### Windows: the window does not open

The shell is a WebView2 control. If `mini.exe` exits immediately or shows a blank window, install the **WebView2 Runtime**, then try again. A debug console is hidden in release builds; set `MINI_KEEP_CONSOLE` to keep it. A GNU (mingw) build needs `WebView2Loader.dll` next to `mini.exe`; the MSVC build links it statically, so prefer MSVC. `MINI_WINDOWS_BACKDROP=mica` or `acrylic` is an opt-in material effect; leave it unset when debugging rendering.

The Windows profile directory is a known rough edge: `docs/CHANGE_REQUESTS.md` RL1 tracks `default_profile_dir()` falling back to `.` when `$HOME` is unset. Pass `--profile` explicitly on Windows.

### Port 7410 is in use

`mini serve` takes the default port 7410, or the next free one if it is taken, comes back on the port a profile first had (`<profile>/port`), and writes the port to `<profile>/runtime.json`. Pass `--port N` to choose. Tools (`mini call`, `mini mcp`) read `runtime.json` of the profile they are given, so always pass the same `--profile`.

### The binary is stale after a pull

The UI and apps are embedded at compile time. After pulling changes under `ui/`, `sdk/` or `apps/`, run `pnpm build` and then `cargo build -p mini` (or just `scripts/build.sh`). A host that serves yesterday's shell is almost always this.

### Out of disk or very slow Rust builds

`target/` grows quickly (debug builds of WebKit bindings are large). `cargo clean -p <crate>` for one crate, or delete `target/` and rebuild. CI sets `CARGO_INCREMENTAL=0` for the same reason.

### Browser checks cannot find Chrome

Set `CHROME=/path/to/chrome`. Under a container, the tools already launch Chrome with `--no-sandbox`. `node tools/chrome-path.mjs` prints the browser the tools will use.

### Headless Chrome closes itself after about 30 seconds (managed Macs)

On a Mac whose Chrome is managed by the company, the installed Google Chrome reads the managed `com.google.Chrome` policy, which can force-install security extensions. In a headless launch with a fresh profile, such an extension's native connector cannot reach its agent and is restarted about once a second, and about thirty seconds after launch the browser receives SIGTERM from outside Chrome and closes. Every page then fails with "Target page, context or browser has been closed". It happens with no page open, and inside or outside a command sandbox.

Chrome for Testing has its own bundle id, reads no managed policy, loads no forced extension and stays up. `tools/chrome-path.mjs` therefore prefers a Chrome for Testing already on the disk (the Mini's own Chromium engine download, then the Puppeteer and Playwright caches, newest first) over the installed Chrome on macOS. Nothing is downloaded: with no Chrome for Testing on the disk the tools use the installed Chrome as before. To get one, `npx @puppeteer/browsers install chrome@stable` puts it in `~/.cache/puppeteer`.

## Checking your setup

```sh
target/debug/mini --version
cargo test -p mini-contract
pnpm --filter @mini/sdk test
```

If those pass, continue with [ARCHITECTURE_TOUR](ARCHITECTURE_TOUR.md).
