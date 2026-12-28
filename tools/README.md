# tools

Build, pack and test helpers for Mini apps. Everything here is plain Node (ESM, no build step).

| Path | What it does |
| --- | --- |
| `chromium-pack.mjs` | The Chromium pack's pinned version: `check` (in the gate) fails when it is 22 days old, `pnpm chromium:update` moves it to the current stable one and tries it. See [chromium-update.md](../docs/dev/chromium-update.md) |
| `pack-apps.mjs` | Zips built apps into `packages/.local/<appId>.minipkg` and writes `packages/.local/catalog.json` |
| `app-version.mjs` | Every app's version, and the one way to raise it: `raise <app> <major\|minor\|patch> "What changed"` ([MERGING](../docs/dev/MERGING.md)) |
| `sorted-lines.mjs` | Keeps the lists that many branches add to in order, so that two new lines do not clash (`--write` puts them right) |
| `create-app.mjs` | Scaffolds a new app from `templates/app` |
| `pack-sdk.mjs` | Packs `@mini/types`, `@mini/sdk` and `@mini/kit` as installable files, for an app outside this repository (`developer/outside.md`) |
| `dev-host/` | A stand-in host plus a fake shell page, for developing and testing apps without the Rust host |
| `terminal-bench.mjs` | Terminal throughput and frame-time benchmark against the real `mini` binary (see below) |
| `e2e/` | Headless-Chrome checks of Notes, Terminal, Editor and Reader against the dev host (also take screenshots); `e2e/gate-list.txt` names the scripts the merge gate runs and records those it does not yet |
| `team-live.mjs` | A team of five that stays up while you send it scripts: a Portal, a Mini and Mini's shell in Chromium for each, with apps of Mini and of Builder; `docs/dev/TESTING.md` section 5 |
| `team-window.mjs` | Mini's own window with a small team in it (Linux, or under `xvfb-run`), for looking at team features; `docs/dev/TESTING.md` section 5 |
| `shots/` | Deterministic screenshot check, no committed PNGs: `node tools/shots/run.mjs vs <base-rev> [--matrix quick|full]` captures the base commit (temporary worktree) and the current tree on this machine, then compares them pixel by pixel (identical/different counts, diff images). `run.mjs determinism` captures the tree twice and must show 0 differences. Pages: the kit gallery (`ui/shell/lab/kit`), `lab/band`, `lab/widgets`; matrix scheme x density x look. Needs an installed Chrome (see `chrome-path.mjs`) and `playwright-core`. Scripts: `pnpm shots:vs`, `pnpm shots:determinism`, `pnpm shots:capture`; tests `pnpm test:shots` |
| `lint-style.mjs` | `pnpm lint:style`: hard-coded colour, font-size, radius, spacing, shadow and z-index literals that bypass the design tokens, counted per file and rule in `ui/shell/src`, `ui/kit/src` and `apps/*` against `tools/lint-style-baseline.json`. A rise or a new file with literals fails; a fall passes and asks for `pnpm lint:style --update`. `--update` refuses to raise a number unless `--allow-raise --reason "<why>"`. Allowlist: `tools/lint-style-allow.json` (`ui/kit/src/tokens.css` first); per-line opt-out `/* style-ok: <reason> */`. Rules and counting decisions: header comment of the script. Tests: `pnpm test:lint-style` (not run by the gate) |
| `ui-a11y-runtime.mjs` | Opens every app and the shell's pages in WebKitGTK (Linux) and checks them as someone with a keyboard, a screen reader, large text or a narrow pane would: names and states, Tab order, what each button opens and where focus goes, 320 and 400 px, 130 % and 200 % text, contrast, Reduce motion. Findings are grouped by cause; the options are at the top of the file |
| `gate.sh` | The merge gate: runs every check (case, typecheck, lint ratchet for Biome and clippy, tests, builds, `cargo deny check bans licenses sources`) and exits non-zero if any step failed, timed out or could not run |
| `lint-ratchet.mjs` | `pnpm lint`: Biome and clippy counts per rule may fall but never rise (`tools/lint-baseline.json`). Any difference fails: a rise or new rule is a regression to fix; a fall fails until you run `pnpm lint --update` and commit the baseline, so the freed room cannot be refilled. A malformed baseline fails with one line saying how to regenerate it. Clippy is compared per lint on macOS only, since the baseline is recorded there; other platforms still run clippy and fail on errors but skip the comparison. `pnpm lint:biome` compares Biome alone in a few seconds, with no cargo build, for a quick check before a merge |

`fflate` (the zip library) is a devDependency of `@mini/sdk` and is resolved from there, so no root dependency is needed. The same goes for `ws` (dev host). `playwright-core` (root) drives Chrome for `e2e/`.

## Build and pack

```sh
pnpm --filter "./apps/**" build        # every app: dist/manifest.json, dist/icon.svg, dist/ui/, dist/worker.js
node tools/pack-apps.mjs               # -> packages/.local/*.minipkg + packages/.local/catalog.json
```

The root `pnpm build` runs the same two steps (plus the shell). The generated directory is ignored by Git.

`pack-apps.mjs` options:

* `--apps notes,terminal` pack only these (folder names under `apps/`). Default: every app that has a `dist/`.
* `--out <dir>` output folder (default `packages/.local`).
* `--quiet` print nothing but errors.

Behaviour worth knowing:

* **Deterministic.** Entries are sorted, timestamps and attributes are fixed, deflate level is 9. The same `dist/` always produces the same bytes and sha256, on any machine and in any time zone.
* **Validated.** It refuses a `dist/` without `manifest.json`, with a manifest whose `entry` or `icon` files are missing, with symlinks, or bigger than 50 MB. The error names the app and the file.
* **The catalog is rebuilt from the `.minipkg` files in the output folder**, not from the apps packed in this run. Packing one app never drops the others, and other agents' packages are kept.

## Create an app

```sh
node tools/create-app.mjs my-app --id dev.acme.my-app --title "My App" --publisher acme:Acme
pnpm install
pnpm --filter @mini-app/my-app build
node tools/pack-apps.mjs --apps my-app
```

Options: `--id` (default `dev.local.<name>`), `--title`, `--publisher id:Name`, `--dir` (default `apps`). It refuses to overwrite an existing folder. The result is a working Preact view, one worker action `<name>.greet.v1`, and a vitest test. See `sdk/js/README.md` for what to do next.

## Dev host

```sh
node tools/dev-host/server.mjs --app apps/notes --build "pnpm watch"      # one app from its folder, shown again after every build
node tools/dev-host/server.mjs [--port 7411] [--packages packages/.local] [--workspace /tmp/mini-ws]
```

Open `http://127.0.0.1:7411` for the page people work in: the screen, the widgets, the launcher commands, what the person allows, what other apps answer and the stored data ([Testing](../developer/testing.md#3-the-dev-host); `dev-host/workbench.mjs`, `dev-host/workbench/`).

For a script, open `http://127.0.0.1:7411/shell?app=dev.mini.notes&theme=dark&slot=pane` (query: `app`, `view`, `slot`, `theme`, `w`, `h`, `params` as JSON).

What it mocks, from `docs/HOST_API.md`:

* Unzips `packages/.local/*.minipkg` and serves `/apps/{id}/{version}/...` with the real CSP (`default-src 'self' 'unsafe-inline' data: blob:`) and CORS `*`, so apps run in the same sandboxed iframe (opaque origin) they get in the product.
* App tokens, `Authorization: Bearer` checks, and capability checks against the manifest (`capability_not_declared`).
* `storage.kv` (in memory), `host.fs` (real files, confined to the workspace folder; the `${workspace}` placeholder is expanded), `host.pty` (real shells through `python3` and `pty-helper.py`, with the PTY WebSocket, resize and scrollback replay), `actions/invoke` (worker actions run `worker.js` in Node with a `ctx`; UI actions are sent to the open view through the fake shell), the events WebSocket.
* The fake shell page does the bridge handshake (`hello` / `init`) and records what the app sends in `window.__shell` (`messages`, `toasts`, `opened`, `send`, `setTheme`).

What it does not do: approvals (a declared capability works until you turn it off on the page), a real vault, model, webview, accounts, the portal, or any persistence. It is for developing and testing; the product is the Rust host.

## End-to-end checks

```sh
node tools/e2e/notes.e2e.mjs
node tools/e2e/terminal.e2e.mjs
node tools/e2e/editor.e2e.mjs
node tools/e2e/reader.e2e.mjs
```

Each starts a dev host on a free port, opens the app in headless Chrome inside the fake shell, drives it like a person would, asserts on what happens, and fails the process if the browser logged an error. Screenshots (light and dark) land in `/tmp/mini-sdk-shots`.

Environment variables:

* `CHROME` path to Chrome/Chromium (default `/usr/bin/google-chrome`).
* `MINI_SHOTS` screenshot folder (default `/tmp/mini-sdk-shots`).
* `MINI_DSF` device scale factor (default `1`; higher values made headless Chrome drop input in our runs).
* `MINI_NOSNAP=1` skip screenshots.

Build and pack first: the dev host serves `packages/.local/`.

## Collab harness

```sh
pnpm install && pnpm build && cargo build -p mini      # shell dist, packages/.local/*.minipkg, target/debug/mini
node tools/e2e/collab.e2e.mjs --out /tmp/mini-collab-e2e/run1
node tools/e2e/collab.e2e.mjs --only latency,converge-props --app dev.mini.canvas   # once packages/.local/dev.mini.canvas.minipkg exists
```

Proves how team rooms (`mini.collab`) sync between two real hosts (docs/design/collaboration-framework.md § Verification). It starts one `mini portal` on a disposable data dir, registers the operator with the printed setup code, creates an org and workspace, and joins two `mini serve --dev` hosts as two invited members (`POST /api/v1/accounts` with the invite). Each host installs the app and mints its app token (`POST /api/v1/apps/{id}/token`), then the checks drive rooms through `/api/v1/collab/...` and watch `/api/v1/events` with that token. The offline queue lives in the SDK's team driver, so the offline scenarios run the real SDK room (`sdk/js/src/collab.ts`, bundled with esbuild) in Node against the hosts; `notes-ui-live` opens the real shell with Notes in Chrome. A third host registers on the open portal with no invite and creates its own org (`standalone-org`). Portal-killing checks use SIGKILL and restart on the same data dir and port.

Flags: `--binary PATH` (default `target/debug/mini`, built if missing), `--out DIR`, `--only a,b`, `--app ID` and `--room PREFIX` (swap in another app), `--latency-writes N` (200), `--converge-ms N` (90000). `CHROME=` for `notes-ui-live`. Writes `metrics.json`, `checks.json`, `summary.txt` and scrubbed logs to `--out`; credentials are never printed or written (the last check greps `--out` for every one). Exit 0 all ok, 1 a check failed, 2 only inconclusive. `messages-*` checks go in the `SCENARIOS` table (marked extension point) once the messaging routes exist.

## Isolated mini-app builds

Stage one app, including a catalogue, archive and receipt with its Git commit and checksum:

```sh
node tools/stage-app.mjs --app agent --out scratchpad/agent-rehearsal
```

The output folder must not already exist. The app and shared SDK inputs must be clean.
Use the output as `MINI_LOCAL_PACKAGES` when building a disposable rehearsal, not when
building Mini for installation. Read the archive checksum from `receipt.json`.

For a local package rehearsal from JavaScript, call the Vite build API with
`defineMiniApp({ root, packageDir })` and `configFile: false`. Pass a new or empty
directory for `packageDir`. It receives the whole app (manifest, UI if present,
and worker if declared) without clearing or writing the app's normal `dist/`.
A bare Vite `--outDir` is rejected because it would move only the UI.

### Headless storage rehearsal

The dedicated example accepts only the harness's temporary profile and binds an
ephemeral loopback port. It disables provider discovery, does not start app
workers, and uses a test-only key file so the profile can reopen.

```sh
node tools/stage-app.mjs --app reader --out scratchpad/reader-rehearsal
MINI_LOCAL_PACKAGES="$PWD/scratchpad/reader-rehearsal" cargo build -p mini-host --example rehearsal_host
node tools/e2e/rehearsal-host-storage.mjs "$(node -p "require('./scratchpad/reader-rehearsal/receipt.json').sha256")"
```

## Independent app release lifecycle (Prompt 4)

```sh
pnpm --dir apps/notes build && pnpm --dir apps/terminal build
node tools/pack-apps.mjs --apps notes,terminal --out /tmp/mini-pkgs        # scratch folder: packages/.local stays as it is
MINI_LOCAL_PACKAGES=/tmp/mini-pkgs MINI_SHELL_DIST=<dir with index.html> cargo build -p mini --no-default-features
node tools/app-release-pilot.mjs --scratch /tmp/mini-release-pilot --bin target/debug/mini
node tools/e2e/app-release.e2e.mjs --binary target/debug/mini --evidence /tmp/app-release.json
```

Both run against a disposable profile and a disposable local `mini portal` (never the real profile, never a real catalog). The pilot covers install, upgrade, rollback and refusals; the e2e adds a verification failure on upgrade, a permission-adding upgrade, the `minHost` edges, placement, a live Terminal PTY as the neighbour, and Stop/uninstall of package-owned work. Known gaps print as `GAP` lines (and `CHANGED` when the host's behaviour moves) without failing the run. Results: docs/research/prompt-04-app-release-pilot-2026-11-22.md.

## Decision records

```sh
cargo build -p mini                                    # target/debug/mini (MINI_SHELL_DIST=<dir with index.html> if the shell is not built)
node tools/e2e/decisions.e2e.mjs --binary target/debug/mini --out /tmp/decisions-e2e
```

Checks decision records (docs/PORTAL_API.md § Decision records) against a real, disposable `mini portal`: five people registered through real invites, one fixture decision that two tasks are reviewed under before it is superseded, suggestion versus approval, two concurrent suggestions, read-only and non-member access, a cited snapshot revoked after the fact, and the delete guard. Writes `checks.json` and a scrubbed `portal.log` to `--out`; credentials are never printed or written. Exit 0 all ok, 1 a check failed.

## Merge gate

```sh
tools/gate.sh --fast               # check-case, check-look-adoption, typecheck, lint (Biome + clippy ratchet), JS tests, cargo test
tools/gate.sh                      # --fast plus browser suites, pnpm build, cargo build, cargo deny check bans licenses sources
tools/gate.sh --e2e --binary PATH  # also run tools/e2e/gate-list.txt (binary exported as MINI_E2E_BINARY; required)
bash tools/gate.test.sh            # tests for the gate itself
```

Every step runs even after a failure. One line per step (`PASS|FAIL|MISSING <step> <seconds>s`), then a summary naming every failed and missing step. A step whose tool, script or list file is absent is `MISSING` and fails the gate. Step logs go to the directory printed first (`GATE_LOG_DIR` to choose it); the last 20 lines of a failed step are shown. Paths the run itself changed in the tree are listed under `DIRTIED`. `CARGO_TARGET_DIR` is respected, never set.

| Step | Command | In |
|------|---------|----|
| `check-case` | `node tools/check-case.mjs` | `--fast` and default |
| `keyboard-reach` | `node tools/keyboard-reach.mjs`: nothing in the shell, the kit or an app can be pressed with a mouse only. A plain element with a click handler needs a role, a `tabIndex` or a key handler, or a comment that says where the same is done with keys (`keys-ok: ...`) | `--fast` and default |
| `check-look-adoption` | `node tools/check-look-adoption.mjs --structure`: the app stylesheets' look hooks, without git history (the zero-change proof is `pnpm check:look-adoption`, on a branch). Besides the slots, fallbacks and twins it fails a control whose fill is hooked but whose radius (or shadow) is not, for every pair of `tools/look-adoption-fills.mjs` (row, card, tile, group, button, segmented, thumb, badge, chip: all strict); `--report` shows the "half" column, which counts only pairs set to `strict: false` (none). A rest `background: transparent` (or `none`, `inherit`) is not an un-hooked twin of a hooked hover or selected fill, a radius may fall back to a token the stylesheet declares from kit tokens (`--r-in`), and a rule split out of a shared rule is proved against each of its selectors in the merge-base. The accepted forms are in the comment at the top of `tools/check-look-adoption.mjs` | `--fast` and default |
| `typecheck` | `pnpm typecheck` | `--fast` and default |
| `lint` | `pnpm lint` | `--fast` and default |
| `lint-style` | `pnpm lint:style` | `--fast` and default |
| `test` | `pnpm -r --no-bail --workspace-concurrency=1 test`: one package at a time, as in ci.yml | `--fast` and default |
| `browser-test` | `pnpm test:browser`: every app's browser suites against a mock host, one app at a time, stopping at the first failing app; served from source by Vite, so no build first; about a minute or a little over (58 to 61 s on an M-series Mac), so not in `--fast` | default |
| `cargo-test` | `cargo test --workspace --locked` | `--fast` and default |
| `build` | `pnpm build` | default |
| `cargo-build` | `cargo build --workspace --locked` | default |
| `cargo-deny` | `cargo deny check bans licenses sources` | default |

`pnpm test:tools` runs the tests of these scripts themselves (`tools/*.test.mjs`, `tools/dev-host`, `tools/shots` and `tools/gate.test.sh`). ci.yml runs it; the gate does not.

`browser-test` launches the Chrome at `CHROME_PATH`, or at `CHROME` (the variable the e2e scripts read), or at `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`. If none of these is an executable file the step is `MISSING` (reason: `Chrome not found at <path>`) and fails the gate; it is never reported as a pass.

Each step has a time limit, 1200 seconds unless `GATE_STEP_TIMEOUT` (whole seconds) says otherwise. A step that runs past it is stopped with its child processes (TERM, then KILL after 3 seconds) and reported as `FAIL <step> <seconds>s (timed out after <limit>s)`; the summary lists it under `timed out:`.

`--e2e` needs `--binary`: without it, or with a path that is not an executable file, the gate prints a usage line and exits 2 before any step runs, so the e2e scripts never fall back to a dev host. The deny step checks bans, licences and sources only, so its answer depends on the commit alone; security advisories change from day to day and are reported by CI's separate, non-blocking advisories step in the licences job.

## Tests

`pnpm --filter @mini/sdk test` includes the tooling tests (`sdk/js/test/tools.test.ts`): deterministic packing (also across time zones), catalog rebuild, validation errors, and the scaffold.

## Terminal benchmark

```sh
cargo build -p mini && pnpm build                       # the binary embeds the apps
node tools/terminal-bench.mjs --label after --dsf 2     # defaults: target/debug/mini, 24 MB files, both phases
node tools/terminal-bench.mjs --bin /path/to/older/mini --label before --out /tmp/before.json
node tools/terminal-bench.mjs --quick --phase ws        # 4 MB, host only, no browser
node tools/terminal-bench.mjs --renderer dom            # force the page renderer (needs a Terminal build with the renderer setting)
```

It starts a real host in a temp profile, installs Terminal and runs the same workloads in two phases: **ws** (a raw WebSocket client on the PTY socket: bytes, WebSocket frames and wall time, which isolates the host) and **browser** (the real shell and Terminal app in headless Chrome: time until the end marker is in the xterm buffer, `requestAnimationFrame` frame times, long tasks). Workloads: `cat` of a large text file, `yes | head -n 200000`, an SGR/256/truecolour file, a captured `ls -R --color`, a 240-frame full-screen redraw and `top` for 3 s when installed. Compare runs from the same machine only: headless Chrome has no GPU, so WebGL runs on SwiftShader (software) and a Mac with a real GPU will do better. `--dsf 2` sets Retina scaling for the whole browser (`--force-device-scale-factor`), because Playwright's per-page emulation does not reach the app's out-of-process iframe. Set `CHROME=` for another Chrome, `KEEP=1` to keep the temp dir.
