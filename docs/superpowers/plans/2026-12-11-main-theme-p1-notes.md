# Main theme P1 (controls respond): notes

Branch `feat/main-theme-refinement`, worktree `mini-platform-main-theme`, baseline taken at `cf240aab0` (before any P1 code change). Date 2026-12-11.

## Setup (run once per shell, from the worktree root)

Every command below uses these variables, so one paste of this block makes every later block work. Run each `export` on its own line (a one-line `export SCRATCH=... P1=$SCRATCH/p1` expands `$SCRATCH` too early).

```sh
cd /Users/vineeth-14679-t/Documents/Vinny/projects/mini-platform-main-theme
export SCRATCH=/private/tmp/claude-502/-Users-vineeth-14679-t-Documents-Vinny-projects-mini-platform/f432747a-c18d-40bd-beee-6e782545a689/scratchpad
export P1=$SCRATCH/p1
mkdir -p $P1   # the scratchpad can be wiped by a restart
export TOOLS=docs/superpowers/plans/2026-12-11-main-theme-p1-tools
# Chromium headless shell that Playwright installed (neither WebKit nor Chrome is installed here)
export CHROME_PATH=/Users/vineeth-14679-t/Library/Caches/ms-playwright/chromium_headless_shell-1254/chrome-headless-shell-mac-arm64/chrome-headless-shell
```

`$SCRATCH` is session scratch space and can be wiped by a restart (one was). The gate baselines in `$P1/gate-out` and `$P1/gate-out-phone`, the host profile in `$SCRATCH/p1-profile` and the logs live there. If they are gone: recreate the profile by starting the host (Host section), install the apps with `$TOOLS/install.mjs`, and re-run the baseline slices (Visual gate section) on the Task 1 commit before comparing anything.

## Baseline failures

Run on the untouched branch after `pnpm install` and `scripts/build.sh --debug`. Logs: `$P1/*.log`.

| Command | Result | First failing line |
| --- | --- | --- |
| `pnpm typecheck` | pass (exit 0) | none |
| `pnpm lint` | FAIL (exit 1) | `lint-ratchet: FAIL, counts rose or new rules appeared:` then `biome:lint/style/noNonNullAssertion: baseline 10628, now 10664`, `biome:lint/style/useTemplate: baseline 602, now 604`, `biome:lint/suspicious/useIterableCallbackReturn: baseline 242, now 243`, `clippy:clippy::chars_next_cmp: baseline 0, now 1` |
| `pnpm lint:style` | FAIL (exit 1) | `lint-style: FAIL, hard-coded style values rose above the baseline`; only file named is `apps/agent/src/ui/look.css` (color 0 to 16, radius 0 to 1, spacing 0 to 1, shadow 0 to 1, zIndex 0 to 2). The research claim is CONFIRMED. |
| `pnpm --filter @mini/kit test` | pass: 58 files, 1003 tests | none |
| `pnpm --filter @mini/shell test` | FAIL (exit 1): 1 failed, 8881 passed, 12 skipped (743 files, 1 failed) | `FAIL  src/frame/handshake.ui.test.ts > a pop-out window's app frame > warm handoffs (state/popHandoff.ts) > refuses a handoff it cannot save, and posts nothing for it` then `AssertionError: expected true to be false` at `handshake.ui.test.ts:440`. Re-run alone: same failure, so it is deterministic. |

Also seen, not failures: the shell test log prints many `AggregateError ... ECONNREFUSED 127.0.0.1:3000` lines (tests that try a host that is not there); the run still counts them as passing.

Known load flake (not a baseline failure): `ui/shell/src/importOrder.ui.test.ts` timed out (120 s) once inside a full shell run under load (seen in Task 2) and passes alone. Re-run it alone with `pnpm --filter @mini/shell exec vitest run src/importOrder.ui.test.ts` (3 tests; about 31 s on an idle machine, 65 s while a gate run was using the CPU; checked, 3 passed). A timeout of only this file in a full run is not a regression; re-run it alone and treat a failure there as real.

Every later task: a failure is new only if it is not in this table. The lint ratchet counts are compared by number: `lint` may not exceed the "now" values above (Rust is not edited, so the clippy count must stay 1).

## Research files

`docs/design/design-system/research/main-theme/` holds synthesis.md, mini-controls.md, mini-tokens.md, mini-motion.md, mini-chrome.md, mini-guardrails.md, mini-live.md (all seven present, non-empty). The source folder named in the task (session scratchpad `out/`) no longer exists, so a byte comparison (`cmp`) against the source could not be done; the copies were made by an earlier worker and are taken as is.

## Host

- URL: http://127.0.0.1:7431 (HTTP 200). Port was free.
- Profile: `$SCRATCH/p1-profile`  (`runtime.json` there has the port and tokens; shell token at `/api/v1/dev/shell-token`).
- Binary: `target/debug/mini`, built with `scripts/build.sh --debug` (3m52s for the Rust part; whole script about 4 min).
- Start (from the worktree root):
  `nohup target/debug/mini serve --dev --port 7431 --profile "$SCRATCH/p1-profile" > $P1/host.log 2>&1 & echo $! > $P1/host.pid`
- Stop: `kill $(cat $P1/host.pid)`  (PID at the time of writing: 41716)
- Rebuild the UI into the host after a UI change: `scripts/build.sh --debug` (it runs `pnpm build` then cargo; the UI is embedded in the binary), then stop and start the host.
- The fresh profile has no apps installed. To get panes with running apps, three were installed through the API: `node $TOOLS/install.mjs "$SCRATCH/p1-profile/runtime.json" dev.mini.notes dev.mini.files dev.mini.dashboard` (prints the catalog ids, then `<id> confirm installed` per app; safe to repeat).
- Screenshots (light and dark, two panes, Files/Dashboard on the left and Notes on the right, no "could not start" text on the page): `docs/superpowers/specs/shots/main-theme-p1/task-01/frame-light.png`, `frame-dark.png`. Script: `$TOOLS/shots.mjs` (committed; see "Host look: capture a named state" below).
- Observed in the host: the sidebar shows "This Mac connecting..." (host reachable, the local environment row never settles in a headless browser).
- The banner "Dashboard ran into a problem. It is still open, and what it already saved is kept. Reload it if something looks wrong." (with Reload and Dismiss) over the Dashboard pane is a known, harmless artefact. It is the shell's quiet fault notice (`faultNote` in `ui/shell/src/frame/appStopped.ts`, shown by `AppFrame.tsx` as `.mini-toast.frame-fault`, `role="status"`) and its hover title carries the cause: `ResizeObserver loop completed with undelivered notifications.`, a browser notice raised inside the Dashboard app frame while it lays out. Checked with four fresh page loads (light, light, dark, dark; probe script not committed): it appeared on every first load, in light and in dark, with that same message; after pressing Reload it did not return in any of the four. The host log (`$P1/host.log`) has nothing for it (the host is not involved); the page console shows only `404 /api/v1/actions/invoke` and aborted `setGuarded` / `widgets/watch` requests, which the gate also records as `console-http`. It is not fixed and not part of P1. Every later host look that opens Dashboard will see it, in both schemes. Do not read it as a regression; to get a clean Dashboard shot, press Reload in the banner (or open Files or Notes instead).

## Host look: capture a named state

For the end-of-task host look (Phase Gate step 6). Both scripts are committed in `docs/superpowers/plans/2026-12-11-main-theme-p1-tools/` and take everything as arguments, so nothing depends on the scratchpad layout.

```sh
# install apps into a fresh profile (host must be running)
node $TOOLS/install.mjs "$SCRATCH/p1-profile/runtime.json" dev.mini.notes dev.mini.files dev.mini.dashboard

# the frame, light and dark: writes <out>/<name>-light.png and <out>/<name>-dark.png
node $TOOLS/shots.mjs --rt "$SCRATCH/p1-profile/runtime.json" --out docs/superpowers/specs/shots/main-theme-p1/task-03 --name frame

# one control in a named state (replace the selector with the control's)
node $TOOLS/shots.mjs --rt "$SCRATCH/p1-profile/runtime.json" --out docs/superpowers/specs/shots/main-theme-p1/task-03 --name toolbar-button-hover --hover ".ib"
```

`shots.mjs` options: `--name` (required), `--apps a,b|none` (default `dev.mini.files,dev.mini.notes`), `--size WxH` (default 1440x900), and one or more of `--hover <css>`, `--press <css>` (holds the mouse down while shooting), `--focus <css>`, `--click <css>`, `--wait <ms>`, `--engine chromium|webkit`. `--rt` and `--out` can come from `MINI_RT` and `MINI_SHOTS_OUT` instead. It prints `light|dark could-not-start: false frames: N`; `true` means a pane failed to start. Use `--apps none` for chrome-only controls, which avoids the Dashboard banner above. Verified this round: the plain `frame` command (printed `could-not-start: false frames: 3` for light and dark, two PNGs written) and `--apps none --hover "button"` (two PNGs written). `--press button`, `--focus button` and `--click .ib` were each run once with `--apps none` and wrote their two PNGs without error.


## Lab (kit gallery)

- URL: http://127.0.0.1:5183/lab/kit/index.html?theme=light (also `?theme=dark`); motion lab `/lab/motion/index.html?motion=reduced` and `?motion=off`. HTTP 200 on the kit URL.
- Start (from `ui/shell`): `nohup node node_modules/vite/bin/vite.js --port 5183 --strictPort --host 127.0.0.1 > $P1/lab.log 2>&1 &`
- Stop: `kill $(cat $P1/lab.pid)`  (PID at the time of writing: 42108)

## Visual gate

`tools/visual-gate/README.md` named in the plan does not exist. The commands below come from the header of `tools/visual-gate/run.mjs` and `report.mjs`.

What the gate is: it walks a matrix of (pack, scheme, size) cells against the running host and runs invariant checks at every state (contrast, text covered, hit target under 24 px, console errors, scroll cuts, leakage). It writes one JSON record and one PNG per state. It does NOT compare against stored baseline images, so there is no "list changed states" or "regenerate baselines" command. "Before" is a run of the same command on the previous commit into a different `--out`; comparing is done by diffing the violation counts and signatures (`peek.mjs`, `report.mjs`) and by looking at the PNGs.

Environment this machine needs:
- The default engine is WebKit and Playwright's WebKit is not installed; Chrome is not installed either. Use the Chromium headless shell that is installed (`CHROME_PATH` from Setup) and pass `--engine chromium`. (`tools/chrome-path.mjs` points at `/Applications/Google Chrome.app`, which is absent, so the variable is needed.)
- Use `--rt` and `--out` so the gate does not fall back to its `/tmp/claude-502/gate/...` defaults.

Commands (from the worktree root, after the Setup block):

```sh
# size of the full pass: 80 cells, 4301 base states
node tools/visual-gate/run.mjs --pass default-grid --engine chromium --rt $SCRATCH/p1-profile/runtime.json --out $P1/gate-out --plan
# the baseline slice used here (classic, light and dark, 1440x900): 2 cells, 125 base states, about 13 minutes
node tools/visual-gate/run.mjs --pass default-grid --engine chromium --rt $SCRATCH/p1-profile/runtime.json --out $P1/gate-out --pack classic --scheme light,dark --size 1440x900
# phone-size slice (hover rules in Tasks 3 to 6): 2 cells, 51 base states each, about 4.5 minutes in total on an idle host
node tools/visual-gate/run.mjs --pass default-grid --engine chromium --rt $SCRATCH/p1-profile/runtime.json --out $P1/gate-out-phone --pack classic --scheme light,dark --size 390x800
# summarise one run: --out is the gate's --out folder (the one that holds default-grid/), NOT the chromium subfolder;
# the report and a groups.json are written next to --report, so give each run its own report folder
mkdir -p $P1/report-baseline && node tools/visual-gate/report.mjs --out $P1/gate-out --report $P1/report-baseline/REPORT.md
# list the violations of one state record (peek takes state .json files, not a folder)
node tools/visual-gate/peek.mjs $P1/gate-out/default-grid/chromium/classic-light-1440x900-default/activity.json --max 30
# other filters: --pack --scheme --size --config --surface <regex>; --shard k/n; --fresh redoes finished states (a state whose JSON exists is skipped)
```

A "regenerate baselines" step is therefore: run the same command with a new `--out` and keep that folder as the new reference.

Correction to the first version of these notes: `report.mjs --out` must be the gate's `--out` folder (`$P1/gate-out`). Pointing it at `$P1/gate-out/default-grid/chromium` reads nothing (checked: "0 states reached").

### Compare a new run with the baseline

Run the same slice into a new `--out`, then compare. `compare.mjs` (committed in the tools folder) reads the state records of two `--out` folders cell by cell and exits 1 when there is a regression:

```sh
# 1. new run, same slice as the baseline (desktop slice shown; for the phone slice use --size 390x800 and compare with $P1/gate-out-phone)
node tools/visual-gate/run.mjs --pass default-grid --engine chromium --rt $SCRATCH/p1-profile/runtime.json --out $P1/gate-out-t3 --pack classic --scheme light,dark --size 1440x900
# 2. comparison against the baseline: per-cell S2/S3 counts, then every regression
node $TOOLS/compare.mjs $P1/gate-out $P1/gate-out-t3
# 3. look at one differing state: the violations, then the two PNGs side by side (same file name in both cells' folders)
node tools/visual-gate/peek.mjs $P1/gate-out-t3/default-grid/chromium/classic-light-1440x900-default/<state>.json --max 30
# 4. optional, the de-duplicated report for the new run
mkdir -p $P1/report-t3 && node tools/visual-gate/report.mjs --out $P1/gate-out-t3 --report $P1/report-t3/REPORT.md
```

Rule: **A regression is any violation signature not present in the baseline, any S2 or S3 count higher than the baseline for the same cell, or any state reached in the baseline and unreached now. Each one is either fixed or explained in the task's notes section.**

`compare.mjs` prints `NEW SIGNATURE`, `COUNT UP` and `UNREACHED` lines per cell and ends with `N regression(s)` or `no regressions`. It counts raw records with severity S2 and S3 (info excluded), per cell, which are the numbers in the baseline below. Its signature match is per cell, on rule plus signature text. `report.mjs` additionally adds the leakage and scheme-stuck checks and demotes findings under opened panels, so its distinct-defect totals (baseline slice: S2 4, S3 10) are a different count; use it for reading, `compare.mjs` for the pass/fail. Checked this round: the baseline against itself prints the 83 S2 and 351 S3 below and `no regressions` (exit 0); against a copy with one extra S2 signature and one state removed it prints `COUNT UP`, `NEW SIGNATURE`, `UNREACHED` and exits 1. The baseline folders must stay in `$P1`; before a comparison confirm the cell names match (a different `--size` or `--pack` gives a cell that is listed as "only in" one run and not compared).

Baseline result (classic light and dark at 1440x900, host from Step 4, unchanged code; records in `$P1/gate-out/default-grid/chromium`; the run exits 0 either way): 267 state records, 22 not reached (all "n/a" for this frame or a locator timeout in the palette scopes), and these violations (info excluded): S2 83, S3 351. By rule: target-under-24 300, text-covered 81, scroll-cut-no-affordance 17, console-http 16, console-error 16, contrast-text 2, overlay-mid-transform 2. Later tasks compare their run of the same slice to these counts (per cell: classic-light-1440x900 S2 42, S3 151, 126 records; classic-dark-1440x900 S2 41, S3 200, 141 records). Note the apps used by the app-* states are not installed in this profile ("That app is not available in this workspace"), so those states are weaker than on a real profile.

Phone baseline (classic light and dark at 390x800, same host and code, records in `$P1/gate-out-phone/default-grid/chromium`; run with the phone command above; 264 s; the run exits 0): 102 state records, 12 not reached (all "n/a": 6 for "2 panes do not fit at this width (max 1)", 2 for "3 panes do not fit", 2 for no "Arrange and saved layouts" control, 2 for the Notes sidebar locator), and these violations (info excluded): S2 30, S3 16. Per cell: classic-light-390x800 S2 14, S3 8, 51 records; classic-dark-390x800 S2 16, S3 8, 51 records. By rule: text-covered 22, console-http 8, console-error 8, controls-overlap 4, text-cut-by-ancestor 4. No target-under-24 findings at this size (the 300 of those in the desktop baseline are not present on the phone layout). Tasks 3 to 6 compare their phone run to these counts with `compare.mjs`. The phone slice has fewer states than the desktop one because only one pane fits.

## Browser suites (`test:browser`)

No baseline; not runnable here. The suites drive Chrome and this machine has neither Chrome nor WebKit (`/Applications/Google Chrome.app` is absent), so `pnpm --filter @mini/shell test:browser` was not run and no result is recorded. Later tasks must not claim a browser-suite pass from this machine; their notes say "not run here" too.

On a machine that has Chrome (or any Chrome/Chromium binary):

```sh
export CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"   # or the path of any Chromium binary
pnpm --filter @mini/shell test:browser     # runs node ../../apps/editor/test/run-browser.mjs on the 24 *.browser.mjs files listed in ui/shell/package.json
pnpm test:browser                          # the same for every workspace package
```

Do not edit the script. The first run on such a machine is the baseline: record its failures here before any P1 change is judged against it.

## Generated side effect

`packages/catalog.json` was already modified before this task (versions and hashes). It is written by `tools/pack-apps.mjs` (called from `pnpm build` / `tools/build-js.mjs`). It did not change during my `scripts/build.sh --debug` run. Do not commit it; do not revert it.

## Task 2: reduced-motion guard covers kit parts and shell CSS

What changed (test files only, nothing ships to the host): `ui/kit/src/kitMotion.scan.ts` (new; `readCssTree`, `movingSelectors`, `missingReduced`, the logic moved unchanged from `kitMotion.test.ts`), `ui/kit/src/kitMotion.test.ts` (reads the whole kit tree; the four existing `it` blocks keep their assertions and still scan the top-level sheets; two new tree-wide `it` blocks with an empty `KNOWN_GAPS`, plus "the scan reaches parts/"), `ui/shell/src/shellMotion.test.ts` (new; scans `ui/shell/src`, `KNOWN_GAPS` per form; see Fix round 1 below for the current counts).

Findings: `parts/` has 11 stylesheets and no moving transition today, so the kit allowlist is empty. The shell has 78 moving selectors. The first scan read only the exact `:root[data-motion="reduced"] <sel>` / `:root:not([data-motion="full"]) <sel>` prefixes and listed 52 `own` and 54 `system` gaps; many were false (frame-scoped reduced forms it could not read). Fix round 1 (below): the scan reads those shapes, the lists are 32 `own` and 33 `system`. No Task 3 to 10 file touches these rules, so none is tied to a later task.

Fix round 1 (review findings F1, F2): `kitMotion.scan.ts` now matches a reduced form whose `:root` compound carries extra attribute selectors (`[data-frame="dial"]`, `[data-pack-working]`, `html:root`, motion marker before or after them), expands `:is()` and comma lists on the reduced side, and a moving selector is covered only when every `:is()` alternative is. A frame-scoped reduced form covers only moving rules under the same scopes. The scan has its own tests (`kitMotion.scan.test.ts`, 23). Shell allowlist now 32 `own` (25 `// no reduced form`, 7 `// scan cannot read: <shape>`) and 33 `system` (18 `no reduced form`, 15 `scan cannot read`); every entry was opened and read. `scan cannot read` is not a product bug; `no reduced form` is, and is left as a follow-up.

Gate: kit 58 files, 1006 tests pass. Shell 8883 pass, 1 baseline failure (`handshake.ui.test.ts`), plus `importOrder.ui.test.ts` timed out at 120 s inside the full run and passed alone in 31 s (load flake, not in the baseline, not related). `pnpm typecheck` exit 0. `pnpm lint` and `pnpm lint:style` fail with exactly the baseline counts. Step 3, 4 (gallery), 5 and 6: no UI change in this task; not run.
