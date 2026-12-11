# Main theme P1 (controls respond): notes

Branch `feat/main-theme-refinement`, worktree `mini-platform-main-theme`, baseline taken at `cf240aab0` (before any P1 code change). Date 2026-12-11.

## Setup (run once per shell, from the worktree root)

Every command below uses these variables, so one paste of this block makes every later block work. Run each `export` on its own line.

```sh
cd /Users/vineeth-14679-t/Documents/Vinny/projects/mini-platform-main-theme
export P1=$HOME/.cache/mini-main-theme-p1
mkdir -p $P1
export TOOLS=docs/superpowers/plans/2026-12-11-main-theme-p1-tools
# Chromium headless shell that Playwright installed (neither WebKit nor Chrome is installed here)
export CHROME_PATH=/Users/vineeth-14679-t/Library/Caches/ms-playwright/chromium_headless_shell-1254/chrome-headless-shell-mac-arm64/chrome-headless-shell
```

`$P1` is under `$HOME/.cache`, not a temp folder, because a reboot wiped the temp scratch folder on 2026-12-11 (baselines, host profile, logs and scripts all went). The gate baselines (`$P1/gate-out-t6`, `$P1/gate-out-phone-t6` are the current ones, see Host and Task 6 fix round 1), the two host profiles (`$P1/profile-gate`, `$P1/profile-shots`) and the logs live in `$P1`. If they are gone: start the gate host (Host section), install the apps with `$TOOLS/install.mjs`, and re-run the baseline slices (Visual gate section) on the current head before comparing anything.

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

**From Task 6 fix round 1 onward (this replaces the profile, start command and baselines below; everything else in these sections still holds). Two hosts, two profiles, so a screenshot can never again change what the gate measures:**

- A rebuilt binary has a new code identity, so macOS asks for Keychain approval for an old keychain profile and the host never listens. Use the file keystore (`MINI_KEYSTORE=keyfile`). Apps are installed in each profile with `install.mjs`.
- **Gate host**, port 7431, profile `$P1/profile-gate`. Only `tools/visual-gate/run.mjs` and `$TOOLS/install.mjs` ever talk to it:
  `MINI_KEYSTORE=keyfile nohup target/debug/mini serve --dev --port 7431 --profile "$P1/profile-gate" > $P1/host-gate.log 2>&1 & echo $! > $P1/host-gate.pid`
  then `node $TOOLS/install.mjs "$P1/profile-gate/runtime.json" dev.mini.notes dev.mini.files dev.mini.dashboard`. Every gate `--rt` argument is `$P1/profile-gate/runtime.json`.
- **Shots host**, port 7432, profile `$P1/profile-shots`. `shots.mjs` and any hand probing use this one (clicks, `--press`, route changes all change profile state, which is why they stay off the gate host). Start it only when needed and stop it after:
  `MINI_KEYSTORE=keyfile nohup target/debug/mini serve --dev --port 7432 --profile "$P1/profile-shots" > $P1/host-shots.log 2>&1 & echo $! > $P1/host-shots.pid`
  then the same `install.mjs` with `$P1/profile-shots/runtime.json`. Every `shots.mjs --rt` argument is `$P1/profile-shots/runtime.json`.
- A host serves the UI embedded in the binary, so after a UI change rebuild (`scripts/build.sh --debug`, log under `$P1`), stop both and start them again.
- Desktop baseline and phone baseline: see "Task 6, fix round 1" (`$P1/gate-out-t6`, `$P1/gate-out-phone-t6`). Compare with `node $TOOLS/compare.mjs $P1/gate-out-t6 $P1/gate-out-<task>`. Folders named `gate-out-t3` to `gate-out-t5` were lost in the reboot.

History (Task 3, old scratch folder, gone): the profile was `p1-profile-t3`, start command as above on port 7431, desktop baseline after Task 3 light S2 9, S3 173, 129 records; dark S2 8, S3 168, 128 records.

Recorded in Task 1 (paths are now the `$P1` ones; the start and stop commands are the two-host ones in the Host rules above, the lines below are the Task 1 record):

- URL: http://127.0.0.1:7431 (HTTP 200). Port was free.
- Profile: `$P1/profile-gate`  (`runtime.json` there has the port and tokens; shell token at `/api/v1/dev/shell-token`).
- Binary: `target/debug/mini`, built with `scripts/build.sh --debug` (3m52s for the Rust part; whole script about 4 min).
- Start (from the worktree root):
  `MINI_KEYSTORE=keyfile nohup target/debug/mini serve --dev --port 7431 --profile "$P1/profile-gate" > $P1/host-gate.log 2>&1 & echo $! > $P1/host-gate.pid`
- Stop the gate host: `kill $(cat $P1/host-gate.pid)`. Stop the shots host: `kill $(cat $P1/host-shots.pid)`. (The Task 1 line `kill $(cat $P1/host.pid)` is gone: there is no `host.pid` any more.)
- Rebuild the UI into the host after a UI change: `scripts/build.sh --debug` (it runs `pnpm build` then cargo; the UI is embedded in the binary), then stop and start the host.
- A fresh profile has no apps installed. To get panes with running apps, three were installed through the API: `node $TOOLS/install.mjs "$P1/profile-gate/runtime.json" dev.mini.notes dev.mini.files dev.mini.dashboard` (prints the catalog ids, then `<id> confirm installed` per app; safe to repeat).
- Screenshots (light and dark, two panes, Files/Dashboard on the left and Notes on the right, no "could not start" text on the page): `docs/superpowers/specs/shots/main-theme-p1/task-01/frame-light.png`, `frame-dark.png`. Script: `$TOOLS/shots.mjs` (committed; see "Host look: capture a named state" below).
- Observed in the host: the sidebar shows "This Mac connecting..." (host reachable, the local environment row never settles in a headless browser).
- The banner "Dashboard ran into a problem. It is still open, and what it already saved is kept. Reload it if something looks wrong." (with Reload and Dismiss) over the Dashboard pane is a known, harmless artefact. It is the shell's quiet fault notice (`faultNote` in `ui/shell/src/frame/appStopped.ts`, shown by `AppFrame.tsx` as `.mini-toast.frame-fault`, `role="status"`) and its hover title carries the cause: `ResizeObserver loop completed with undelivered notifications.`, a browser notice raised inside the Dashboard app frame while it lays out. Checked with four fresh page loads (light, light, dark, dark; probe script not committed): it appeared on every first load, in light and in dark, with that same message; after pressing Reload it did not return in any of the four. The host logs (`$P1/host-gate.log`, `$P1/host-shots.log`) have nothing for it (the host is not involved); the page console shows only `404 /api/v1/actions/invoke` and aborted `setGuarded` / `widgets/watch` requests, which the gate also records as `console-http`. It is not fixed and not part of P1. Every later host look that opens Dashboard will see it, in both schemes. Do not read it as a regression; to get a clean Dashboard shot, press Reload in the banner (or open Files or Notes instead).

## Host look: capture a named state

For the end-of-task host look (Phase Gate step 6). **Shots run against the shots host (port 7432) only, never the gate host**, and `--press` never releases the mouse (releasing over the control clicks it). Both scripts are committed in `docs/superpowers/plans/2026-12-11-main-theme-p1-tools/` and take everything as arguments, so nothing depends on the scratchpad layout.

```sh
# install apps into a fresh shots profile (the shots host must be running)
node $TOOLS/install.mjs "$P1/profile-shots/runtime.json" dev.mini.notes dev.mini.files dev.mini.dashboard

# the frame, light and dark: writes <out>/<name>-light.png and <out>/<name>-dark.png
node $TOOLS/shots.mjs --rt "$P1/profile-shots/runtime.json" --out docs/superpowers/specs/shots/main-theme-p1/task-03 --name frame

# one control in a named state (replace the selector with the control's)
node $TOOLS/shots.mjs --rt "$P1/profile-shots/runtime.json" --out docs/superpowers/specs/shots/main-theme-p1/task-03 --name toolbar-button-hover --hover ".ib"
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
- Use `--rt` and `--out` so the gate does not fall back to its built-in defaults (a temp folder under `/tmp`, which a reboot wipes).

Commands (from the worktree root, after the Setup block):

```sh
# size of the full pass: 80 cells, 4301 base states
node tools/visual-gate/run.mjs --pass default-grid --engine chromium --rt $P1/profile-gate/runtime.json --out $P1/gate-out --plan
# the baseline slice used here (classic, light and dark, 1440x900): 2 cells, 125 base states, about 13 minutes
node tools/visual-gate/run.mjs --pass default-grid --engine chromium --rt $P1/profile-gate/runtime.json --out $P1/gate-out --pack classic --scheme light,dark --size 1440x900
# phone-size slice (hover rules in Tasks 3 to 6): 2 cells, 51 base states each, about 4.5 minutes in total on an idle host
node tools/visual-gate/run.mjs --pass default-grid --engine chromium --rt $P1/profile-gate/runtime.json --out $P1/gate-out-phone --pack classic --scheme light,dark --size 390x800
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
# 1. new run, same slice as the baseline (desktop slice shown; for the phone slice use --size 390x800 and compare with $P1/gate-out-phone-t6)
node tools/visual-gate/run.mjs --pass default-grid --engine chromium --rt $P1/profile-gate/runtime.json --out $P1/gate-out-<task> --pack classic --scheme light,dark --size 1440x900
# 2. comparison against the baseline: per-cell S2/S3 counts, then every regression
node $TOOLS/compare.mjs $P1/gate-out-t6 $P1/gate-out-<task>
# 3. look at one differing state: the violations, then the two PNGs side by side (same file name in both cells' folders)
node tools/visual-gate/peek.mjs $P1/gate-out-<task>/default-grid/chromium/classic-light-1440x900-default/<state>.json --max 30
# 4. optional, the de-duplicated report for the new run
mkdir -p $P1/report-<task> && node tools/visual-gate/report.mjs --out $P1/gate-out-<task> --report $P1/report-<task>/REPORT.md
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

## Task 3: switch states are class rules that ease

What changed (commit `82561a12a`): `Toggle` (ui/kit/src/components.tsx) renders `<button role="switch" class="mini-switch" aria-checked>` with a child `<span class="thumb">` and no `style` attribute on either. The look moved to `ui/kit/src/tokens.css`: `.mini-switch` (30 x 18, content-box, inset 1 px `--hair` ring, pill radius, `--fill2` off, `--ok` on, `transition: background-color var(--dur-base) var(--ease)`, placed after the shared `[role="switch"]` transition so it wins), hover/press for off (`color-mix(--fill2, --ink 8% / 14%)`) and on (`color-mix(--ok, #000 10% / 20%)`), `:disabled` opacity `var(--op-disabled)`, and `.mini-switch .thumb` (14 px at 2 px, `translateX(12px)` when on, `transform var(--dur-base) var(--ease)`). The four `!important` background-image/filter rules and their biome-ignore comments are gone. New test `ui/kit/src/switch.test.tsx` (8 tests). The reduced-motion entries and the forced-colours rules now name `.thumb` instead of `> span`.

Decisions to know:
- `states.test.ts` pinned the old rules (`background-image ... !important`, `filter: brightness(.9)`); only that one `it` changed, to pin the new `background-color: color-mix(...)` rules. No expectation in `tokens.test.ts`, `contrastMatrix.test.ts` or `scales.test.ts` changed.
- Disabled opacity is now `var(--op-disabled)` = 0.4 (was inline 0.45), as the brief says to use the token.
- The brief's test "no state is a background-image, a filter or !important" reads the state rules only: top-level rules outside at-rules, excluding the `:root[data-motion=...]` reduced forms. The forced-colours rules keep their `!important` (they must beat the hover rules, which have higher specificity); the reduced forms keep `transition: none !important`.
- Forced colours: `.mini-switch` was in the shared `border: 1px solid ButtonText` list but was never affected because the inline `border: 0` beat it. With the inline style gone that border would have appeared (2 px bigger, thumb off-centre), so `.mini-switch` left that list and its forced-colours rule gets `box-shadow: inset 0 0 0 1px ButtonText` instead (same size, ring visible; the off track was invisible on Canvas before). On and off still differ (Highlight vs Canvas, HighlightText vs ButtonText thumb).
- `biome-ignore noDescendingSpecificity` added above `.mini-seg .thumb`: the switch thumb rules share the `.thumb` class name and raised that rule's diagnostic count by one; the two parts never nest.
- `ui/shell/src/frame/frames/sheet/sheet.css` still paints an on switch with `background: var(--x-lit) !important` in the Matte sheet frame; that wins over the new hover/press colours, so on switches there have no hover/press change. Not part of this task (shell CSS, a theme override); left for the frame tasks.

Red then green: `pnpm --filter @mini/kit exec vitest run src/switch.test.tsx` before the change: 5 failed, 3 passed (inline `style` still on the button: "expected 'position: relative; width: 30px; heig...' to be null"; the old `!important` background-image rules; no `.mini-switch` transition, pill radius or disabled rule). After: all 8 pass.

Gate (against the baselines above):
- `pnpm typecheck`: exit 0.
- `pnpm --filter @mini/kit test`: 60 files, 1037 tests pass (baseline 58 files / 1003; the rest is Task 2's and this task's new files).
- `pnpm --filter @mini/shell test`: 8883 pass, 12 skipped, 2 failed: the baseline `handshake.ui.test.ts` "refuses a handoff it cannot save" and `importOrder.ui.test.ts` (known load timeout; re-run alone: 3 passed).
- `pnpm lint`: fails only on the four baseline counts (noNonNullAssertion 10628 -> 10664, useTemplate 602 -> 604, useIterableCallbackReturn 242 -> 243, clippy chars_next_cmp 0 -> 1). My first run showed noDescendingSpecificity 245 -> 246; fixed with the ignore comment above, now back to baseline.
- `pnpm lint:style`: fails only on `apps/agent/src/ui/look.css`; nothing from ui/kit or ui/shell.
- `test:browser`: not run, cannot run on this machine.

Host (finding): the host was stopped with the PID file and rebuilt with `scripts/build.sh --debug` (log `$P1/build-t3.log`, finished). Starting it again with the recorded command (`target/debug/mini serve --dev --port 7431 --profile "$P1/profile-gate"`, PID 12562) hung forever and never listened: `sample` shows the main thread in `SecKeychainItemCopyContent` from `mini_seal::osstore::macos::MacKeychainStore::read` (called from `DataProtection::open`). The rebuilt, unsigned debug binary has a new code identity, so macOS wants a person to approve Keychain access and this session cannot answer the dialog. The original profile therefore could not be reopened (the process was killed with `kill -9`). Workaround, documented in `crates/mini-host/src/protect.rs` (`MINI_KEYSTORE=keyfile`): a NEW profile `$P1/profile-gate` with `MINI_KEYSTORE=keyfile nohup target/debug/mini serve --dev --port 7431 --profile "$P1/profile-gate" > $P1/host-t3.log 2>&1 &` (PID 27618 at the time of writing, HTTP 200), with the same three apps installed through `$TOOLS/install.mjs`. The old profile `$P1/profile-gate` is untouched. Later tasks: start the host with that command and `--rt $P1/profile-gate/runtime.json`, or approve the Keychain prompt once by hand and use the old profile.

Visual gate (new host and profile, so the comparison is confounded, see below). Runs: `$P1/gate-out-t3` (desktop 1440x900, 645 s) and `$P1/gate-out-phone-t3` (390x800, 260 s); comparisons in `$P1/cmp-t3.txt`, `$P1/cmp-phone-t3.txt`.
- Phone: `no regressions`; light S2 14 -> 14, S3 8 -> 8, states 51 -> 51; dark S2 16 -> 16, S3 8 -> 8, states 51 -> 51.
- Desktop: `31 regression(s)`: dark S2 41 -> 8, S3 200 -> 168, states 141 -> 128; light S2 42 -> 9, S3 151 -> 173 (COUNT UP), states 126 -> 129. NEW SIGNATURE lines: `console-http | # POST http://host/api/v#/actions/invoke`, `console-error | Failed to load resource: the server responded with a status of # (Forbidden)`, `console-error | Permissions policy violation: focus-without-user-activation is not allowed in this document.`, `target-under-24 | ...button.lib-open "Agent"` (and `"Check-ins"` in light), `scroll-cut-no-affordance | ...div.pal-detail "Add a widget to the Dashboarddas"`; UNREACHED: the `home~popup-*`, `panes-3~popup-*`, `library~popup-creative`, `palette-scopes~tab-snippets` and `settings-appearance~popup-accent-color-system` states. None names a switch (0 lines mention "switch"), and the S2 drop of about 33 per scheme plus the changed state counts show that the profile is different, not the CSS: the baseline profile had apps not available ("That app is not available in this workspace"); this fresh profile has the three apps installed. These are not shown to come from this change, but the desktop comparison is not a clean pass either; a control run of the pre-change UI on this profile was not done (it needs a second UI rebuild and a 11 minute run).

Lab look (`/lab/kit/index.html?theme=light|dark`, the "Toggle" cell `kit-toggle--states`, real mouse hover/press, script `$P1/lab-switch-shots.mjs`, 3x scale) saved in `docs/superpowers/specs/shots/main-theme-p1/task-3/`: `switch-rest`, `switch-hover-off`, `switch-pressed-off`, `switch-hover-on`, `switch-pressed-on`, `switch-hover-disabled`, each `-light.png` and `-dark.png`. Every shot holds four switches (On, Off, Disabled on, Disabled off), so rest, on, disabled and disabled+on are in `switch-rest`; on+hover is `switch-hover-on`. Computed track colours: light off rest `rgba(0,0,0,.055)`, hover `rgba(10,11,13,.13)`, press `rgba(13,13,16,.187)`; light on rest `rgb(23,133,66)`, hover `rgb(21,120,59)`, press `rgb(18,106,53)`; dark off rest `rgba(255,255,255,.075)`, hover about `.149`, press about `.204`; dark on rest `rgb(74,222,128)`, hover `rgb(67,200,115)`, press `rgb(59,178,102)`. Rest colours equal the old inline values (`--fill2`, `--ok`). A disabled switch does not change on hover (computed colour unchanged, opacity 0.4).

Host look (new host, real Settings switches, `$TOOLS/shots.mjs ... --apps none --route settings/general`, `--route` is a new option of shots.mjs): `host-switch-rest`, `host-switch-hover-off`, `host-switch-hover-on`, each `-light.png` and `-dark.png`. A probe of Settings > Notifications confirmed the real buttons have no `style` attribute, an on thumb at `translateX(12px)` and disabled ones at opacity 0.4.

Left: the control run for the desktop visual gate; the sheet-frame `!important` on-switch fill; checkbox, radio, chips, segments and rows follow in later tasks with this pattern.

Desktop comparison, checked afterwards (controller): the 31 regression lines come from the profile, not from the switch. The Task 1 baseline ran on `p1-profile` before its apps were installed; the Task 3 run used `p1-profile-t3` with the apps installed. On the 114 light surfaces both runs reached, the signatures that rose are the sidebar "All apps" button (0 -> 113), the Dashboard fault toast's Reload and Dismiss buttons, and the empty-slot app buttons; all 19 UNREACHED lines are pop-up states (the new "All apps" pop-up takes a place in each surface's pop-up list, which is why `settings-appearance~popup-accent-color-system` and the per-app pop-ups are listed). No line in `cmp-t3.txt` names a switch, and every `button.mini-switch[role=switch]` signature has the same count in both runs. No control run on the old UI with the new profile was made; `$P1/gate-out-t3` is the desktop baseline from here on (see "Host").

### Task 3, fix round 1

What changed: (F1) `apps/dashboard/test/dashWrite.test.ts` now expects `.mini-switch .thumb,` in the two reduced-motion strings (was `.mini-switch > span,`); nothing else under `apps/`. (F2) `ui/shell/src/frame/frames/sheet/sheet.css`: the Matte on-switch `background: var(--x-lit) !important` (and its biome-ignore) is replaced by three plain rules, rest `background-color: var(--x-lit)`, hover `color-mix(in srgb, var(--x-lit), #000 10%)`, press `... #000 20%`; new test `ui/shell/src/frame/frames/sheet/sheetSwitch.test.ts` (no `!important`, `filter` or `background-image` in any rule naming `.mini-switch`; the three on rules and press-after-hover). Red before the CSS change: 4 failed, 3 passed (the `!important` check and the rest, hover and press rules); green after: 7 of 7. (M1) one-line comment in `ui/kit/src/tokens.css` above the on-hover/on-press pair: press must stay after hover. (M2) the forced-colours test in `ui/kit/src/switch.test.tsx` reads the rule bodies inside the forced-colours block and asserts `Highlight` (on track), `ButtonText` (thumb), `HighlightText` (on thumb); checked by temporarily changing the on rule to `Canvas`: 1 failed, then restored, 8 of 8.

Which rule wins in the sheet frame (specificity, not file order): rest, sheet on (0,4,0) over kit on (0,2,0). Hover, sheet on-hover (0,6,0) over kit on-hover (0,4,0) and the kit's off-hover (0,3,0); sheet on-rest (0,4,0) loses to it. Press, sheet on-press (0,6,0) ties with sheet on-hover (0,6,0) and wins by coming after it in the same file (the test pins that order); it beats kit on-press (0,4,0). The only ties with kit rules are sheet rest vs kit on-hover/on-press at (0,4,0), and those never apply together without the sheet's own (0,6,0) hover/press rule also applying. Forced colours: the sheet frame has no switch rule in its own forced-colours block; the kit's `.mini-switch[aria-checked="true"] { background: Highlight !important }` now wins (important beats any normal rule), so an on switch is `Highlight` in the sheet frame. Before this round the sheet `!important` rule (more specific) won and painted the lit fill there. The test's computed colours in the lab: on rest `rgb(10,116,204)` light / `rgb(8,122,203)` dark, hover `rgb(9,104,184)` / `rgb(7,110,183)`, press `rgb(8,93,163)` / `rgb(6,98,162)`; disabled stays at opacity 0.4 and does not change under the mouse. No other test pins the old line (`x-lit` appears only in `litStates.test.ts` and `matte/contrast.test.ts`, which read theme tokens and the lit key, not the switch).

Gate: `pnpm typecheck` exit 0; kit 60 files, 1037 tests pass; shell 8891 pass, 12 skipped, 1 failed (baseline `handshake.ui.test.ts`; `importOrder` passed this time); `pnpm lint` only the four baseline ratchet counts; `pnpm lint:style` only `apps/agent/src/ui/look.css`; reduced-motion scans green (`shellMotion.test.ts`, `kitMotion.test.ts`). Visual gate: not re-run; the host serves the UI embedded in its binary, which does not contain this CSS, and a rebuild was out of scope for this round (no baseline for Matte exists either).

Look: kit lab with `?pack=matte` and `data-frame="sheet"` set and the real `sheet.css` imported (script `$P1/lab-sheet-shots.mjs`), saved as `sheet-switch-{rest,hover-off,pressed-off,hover-on,pressed-on,hover-disabled}-{light,dark}.png` in `docs/superpowers/specs/shots/main-theme-p1/task-3/`. Seen: the on switch is the Matte blue (lit key), hover is a little darker, press clearly darker, in light and dark; off switches keep the kit's grey hover and press; disabled switches stay faded.

## Task 4: checkbox and radio get hover and press

What changed (commit `9cffd7be8`): `Checkbox` and `Radio` (ui/kit/src/components.tsx) no longer paint the box inline. The `.box` keeps inline size and layout only (width, height, flex, margin, and for the checkbox its flex centring) and carries `data-checked` when checked; the checkbox label carries class `disabled` when disabled and has no inline opacity. The look is class rules in `ui/kit/src/tokens.css` next to the switch rules: ring `inset 0 0 0 1.5px var(--hair3)` at rest, hover ring `var(--muted)`, press adds `background-color: var(--press)`; checked checkbox `--accent-fill` fill with `--on-accent` tick, hover `color-mix(... #000 8%)`, press `16%`; checked radio ring `inset 0 0 0 5px var(--accent)` with the same 8% and 16% mixes. Box transitions are `--dur-fast` (checkbox) and `--dur-base` (radio) on `background-color` and `box-shadow`. `.mini-check.disabled, .mini-radio.disabled { opacity: var(--op-disabled) }` (0.4; was inline 0.5). Forced-colours rules now select `.mini-check .box[data-checked]` and `.mini-radio .box[data-checked]` (they selected `input:checked + .box`). New test `ui/kit/src/checkRadio.test.tsx` (9 tests).

Decisions to know:
- The brief says checked fill `var(--accent)`. The pinned test `ui/shell/src/state/accentFillUse.test.ts` forbids a rule that sets `--on-accent` text on the raw accent (the white tick must sit on `--accent-fill`, which equals `--accent` unless that is too light for white ink). The checked checkbox uses `--accent-fill`, and its hover and press mixes start from it. Radio rings carry no text, so they use `--accent` as the brief says. No expectation was changed.
- `Radio` has no `disabled` prop (signature unchanged, as the brief says), so a radio cannot be disabled in the product; the lab's "Disabled" radio cell passes `disabled` and is in fact enabled. The `.mini-radio.disabled` rule is there and pinned by the hover/press selectors; the lab shots show it by adding the class to the real labels.
- A `biome-ignore noDescendingSpecificity` sits above the `.mini-check > input:focus-visible + .box` rule: the new hover rules have higher specificity and set different properties (ring and fill vs outline), so order cannot change which rule applies. Without it the ratchet count rose 245 -> 247.
- The coarse-pointer `!important` size rules (`.mini-check > .box { width: 20px !important }`) stay: the size is still inline.
- Frame packs: no rule in `ui/shell/src` or `ui/kit/src` outside tokens.css/motion.css/controls.css styles the checkbox or radio box (`grep` for `mini-check`, `mini-radio`, `.box`, `checkbox`, `input[type` in css: only `native.css` cursor rule, `controls.css` hit area, `failureCard.css` flex). Apps' css (`agent.css`, `studio.css`, `canvas/styles.css`) style `.mini-check` layout only (flex, min-width, margin, colour of the label text). So no frame needed a fix.
- Outside pins: grep of `apps/*/test`, `sdk/js/test`, `tools/*.test.mjs` for `mini-check`, `mini-radio`, `.box`: `apps/reader/test/printDialog.test.tsx` selects `label.mini-radio` (class unchanged); `apps/agent/test/ui-v2-bot-studio.test.tsx:462` matches `.todo li.done .box` (an app's own rule, not the kit). Nothing under `apps/` changed.

Red then green: before the change `pnpm --filter @mini/kit exec vitest run src/checkRadio.test.tsx`: 7 failed, 2 passed (the two vacuous ones: an enabled checkbox is not marked disabled; no state rule is background-image/filter/!important). Failures: `expected 'var(--accent)' to be ''` (inline background), `expected 'inset 0 0 0 5px var(--accent)' to be ''`, `expected false to be true` (label class disabled), `expected '' to match /box-shadow|background-color/` (both hover/press cases), the transition rule, the forced-colours selector. After: 9 of 9. The first full shell run caught `accentFillUse.test.ts` (see above), fixed.

Gate: `pnpm typecheck` exit 0; kit 61 files, 1046 tests pass; shell 8891 pass, 12 skipped, 1 failed (baseline `handshake.ui.test.ts`); `pnpm lint` only the four baseline counts (noNonNullAssertion 10628 -> 10664, useTemplate 602 -> 604, useIterableCallbackReturn 242 -> 243, clippy chars_next_cmp 0 -> 1; my test file used `!` twice and was changed to a `present()` helper, the specificity count was fixed with the ignore comment); `pnpm lint:style` fails on `apps/agent/src/ui/look.css` AND on `ui/shell/src/frame/frames/sheet/sheet.css` colour 38 -> 40: the two `#000` literals in the Task 3 fix round's `color-mix(in srgb, var(--x-lit), #000 10% / 20%)` sheet rules (lines 151-152, commit `051d0fa8f`), not this task (no file under ui/shell changed here); the notes for Task 3 missed it. Not fixed here; follow-up: add a `/* style-ok: ... */` or use a token in sheet.css. Outside tests: dashWrite 28, terminal theme 12, agent bot-studio 37, sdk/js 41, `node --test tools/...` exit 0, reader printDialog 35. `test:browser`: not run, cannot run on this machine.

Host: stopped with the PID file, rebuilt with `scripts/build.sh --debug` (`$P1/build-t4.log`, exit 0), started with the "From Task 3 onward" command (PID 55819, HTTP 200 on http://127.0.0.1:7431).

Visual gate (new host binary, same profile `p1-profile-t3`; `$P1/cmp-t4.txt`, `$P1/cmp-phone-t4.txt`): desktop `no regressions`: dark S2 8 -> 8, S3 168 -> 168, states 128 -> 128; light S2 9 -> 9, S3 173 -> 173, states 129 -> 129. Phone `no regressions`: dark S2 16 -> 16, S3 8 -> 8, states 51 -> 51; light S2 14 -> 14, S3 8 -> 8, states 51 -> 51. Baselines for Task 5 on: `$P1/gate-out-t4`, `$P1/gate-out-phone-t4` (identical counts).

Screenshots in `docs/superpowers/specs/shots/main-theme-p1/task-4/`:
- Lab (kit lab cells `kit-checkbox--states`, `kit-radio--states`, real mouse, 3x, script `$P1/lab-check-shots.mjs`): `checkbox-` and `radio-` with `rest`, `hover`, `pressed`, `hover-checked`, `pressed-checked`, `hover-disabled`, each `-light.png` and `-dark.png`. Every shot holds four rows (checked, unchecked with a note, and two disabled, one on and one off), so rest, checked, disabled and disabled+checked are all in `*-rest-*`; hover and press are on the unchecked row, `*-checked` on the checked row, `*-hover-disabled` shows a hovered disabled row unchanged. The two disabled rows of the radio, and the unchecked disabled checkbox, are real labels with the `disabled` class added in the page (see decision above).
- Computed values (light): unchecked ring rest `rgba(0,0,0,.24)`, hover `rgb(84,86,99)`, press same plus background `rgba(0,0,0,.067)`; checked checkbox rest `--accent-fill`, hover `srgb(0, .397, .869)`, press `srgb(0, .363, .793)`; checked radio ring hover `srgb(0,.422,.92)`, press `srgb(0,.385,.84)`; dark ring `rgba(255,255,255,.21)` -> hover `rgb(176,176,188)`, press adds `rgba(255,255,255,.075)`. Disabled rows stay at opacity 0.4 and do not change under the mouse.
- Host: `host-checkbox-rest|hover-{light,dark}.png` (Settings > Privacy and data > Make a backup dialog, "Include my vault", checked) and `host-radio-rest|hover-{light,dark}.png` (Start a focus block sheet; reached by turning on the "Focus dims the world" lab, running the shell command `focusdim.start`, and turning the lab back off; script `$P1/host-check-shots.mjs`). Computed values match the lab (hovered unchecked radio ring `rgb(84,86,99)` light, `rgb(176,176,188)` dark). No other real checkbox or radio is reachable without a Portal (the share dialog) or editing state (Lasso).
- Owed from Task 3: Matte pack (`mini.themePack` = `"matte"` in localStorage, the way the gate sets it; `data-theme-pack=matte data-frame=sheet`) switch on in Settings > General ("Reopen windows and tabs"): `host-sheet-switch-rest-*` and `host-sheet-switch-hover-*`, light and dark. Computed: light rest `rgb(10,116,204)` -> hover `rgb(9,104,184)`; dark rest `rgb(8,122,203)` -> hover `rgb(7,110,183)`: the same values as the lab look. Note for anyone repeating it: parking the mouse at the left edge (5, 895) opens the sidebar peek and shifts the layout, so a hover aimed at the old position misses; park it at the bottom right.

Left: `Radio` has no `disabled` prop (product gap, not in this task); the sheet.css lint-style count above.

## Tests outside the kit and shell that read kit source

These are not in the kit or shell runs; the phase gate runs them from Task 3's fix round on. Counts after fix round 1:

```sh
(cd apps/dashboard && npx vitest run test/dashWrite.test.ts)                                              # 28 of 28
(cd apps/terminal && npx vitest run test/theme.test.ts)                                                   # 12
(cd apps/agent && npx vitest run test/ui-v3-bot-studio.test.tsx test/ui-v2-bot-studio.test.tsx)           # 37
(cd sdk/js && npx vitest run test/build-js.test.ts test/remoteHand.test.ts test/vite-build.test.ts)       # 41
node --test tools/tokenize-style.test.mjs tools/lint-style.test.mjs                                       # exit 0
```

## Task 5: chip and icon-button washes become colours

What changed (commits `08a73fb39` kit, `a3e1b6fb3` shell): hover and press on chips and icon buttons are `background-color` rules that ease, not `background-image` gradients. Kit `Chip` (`ui/kit/src/parts/chip.css`): `.chip` in tokens.css declares `--chip-fill` (`--fill2`) and `--chip-wash` (`--ink`); `.chip.mini-chip` paints `var(--chip-fill)` and each tone sets `--chip-fill` to its wash. Hover is `color-mix(--chip-fill, --chip-wash 8%)`, press 14%. An ink-filled (selected) chip mixes `--ink-fill` toward `--on-ink` (not the brief's `--ground`: `--ground` is transparent in the liquid material, which would cancel the step; `--on-ink` is the opaque opposite polarity and equals `--ground` in classic). The old opacity fade on a selected chip is gone. A removable chip's body (`.mini-chip-main`) and × (`::before`) lay `--chip-wash` at 8% / 14% over the chip (on-ink wash inside a selected one). Raw `button.chip` / `a.chip` (tokens.css): the wash is a `::before` (z-index -1 inside `isolation: isolate`) at ink 8% / 14%, because apps give a raw chip their own fill (`apps/remote` `.chip.on` accent, `apps/schedule` `.chip.on`) and mixing the kit's `--fill2` would flip those to grey on hover. `.chip` rest gets `transition: background-color`. `.ib`: press colour `color-mix(--fill2, --ink 14%)` (not on `:disabled` or a toolbar button that is only `aria-disabled`), active `.ib.mini-ib[data-active]` hover 8% / press 14% from `--sel` (rest rule split from its hover rule); `.ib:hover` shorthands became `background-color`. Shell: `.tb-layouts .ib[data-on="1"]` hover (gradient) became a mix, press added. New tests: `ui/kit/src/washes.test.ts` (4), `ui/shell/src/tbLayoutsWash.test.ts` (1).

Red then green: `washes.test.ts` before the change: 4 failed, named seven rules (not five: the brief's five plus the two selected-chip hover/press rules that set `background-image: none`): chip hover, chip press, selected hover, selected press, `.ib.mini-ib[data-active]:hover`, raw chip hover, raw chip press; plus ten rules painting without `background-color`. After: 4 of 4. `tbLayoutsWash.test.ts` red 1 failed (`expected 'background: var(--sel); background-im...'`), green 1 of 1.

Pinned assertions changed on purpose: `parts/chip.test.tsx` "gives a pressed (ink-filled) chip ..." (was `background-image: none; opacity: var(--op-strong);` and `... var(--op-soft);` -> `background-color: color-mix(in srgb, var(--ink-fill), var(--on-ink) 8%);` and `14%`, plus the `--chip-wash: var(--on-ink);` rule); `chip.test.tsx` "has no colour literal" now strips `color-mix(in srgb,` and `N%` before matching (colour literals still fail); `states.test.ts` chip and raw chip tests (gradient regexes -> color-mix regexes). `only uses tokens that tokens.css declares` passes because `--chip-fill`/`--chip-wash` are declared in tokens.css `.chip`.

Contrast floor: no test computes it (`states.test.ts` only carries the claim in a comment; `chip.test.tsx` has no 1.12). Measured in the lab with real mouse in all ten packs (classic + 9), light and dark, composited on the ancestor background (`$P1/t5-measure.mjs`, results `$P1/t5-measure-all.txt`): hover vs rest min 1.152 plain chip, 1.150 toned, 1.177 selected, 1.151 raw chip, 1.128 icon button (hover colour unchanged from before: `--fill2`), 1.153 active icon button; press vs hover min 1.119 to 1.289; press vs rest min 1.286 and up. So hover is at least 1.12 everywhere.

Frame and override table (rest / hover / press / selected / selected+hover / selected+press / disabled):
- No file in `ui/shell/src` or `ui/kit/src` other than chip.css/tokens.css styles `.chip` or `.mini-chip`; no frame pack overrides a chip. Chip: all states better or equal in every frame.
- `.sb-foot .ib:hover { background: var(--sb-fill2) }` (sidebar.css, same specificity as the new press, later in order): hover as before; press keeps the hover colour (the scale still shows); equal to before.
- `.tb-layouts .ib[data-on="1"]` (styles.css): hover was a gradient, now a mix (fixed, with test); press added; better.
- `dial.css` `.dl-head .ib:disabled { background: none }`: disabled stays unlit; equal. `tint.css` `.tint-strip .ib` radius only; equal.
- Lamp (`.lamp-ib`), Island (`.is-ib`), Matte/sheet (`.mt-key`) use their own classes, not `.ib`/`.chip`; untouched. The Matte sheet frame shows no kit `.ib` on its main surface.
- Apps (not edited): `apps/remote`, `apps/schedule` raw chips with own fills keep their colour (checked in the lab with an inline accent chip: wash darkens it). Frames needing a fix: 1 (the band's pane-count button, a shell rule, not a frame pack).

Outside pins: grep of `apps/*/test`, `sdk/js/test`, `tools/*.test.mjs` for `chip.css`, `mini-chip`, `background-image`, `.ib`: only selectors (`.mini-chip[data-tone]`, `.ib` in agent tests); no pinned text changed. Nothing under `apps/` changed.

Gate: `pnpm typecheck` exit 0; kit 62 files, 1050 pass; shell 8892 pass, 1 failed (baseline `handshake.ui.test.ts`; importOrder passed); `pnpm lint` only the four baseline counts; `pnpm lint:style` fails only on `apps/agent/src/ui/look.css` (the only file named); outside tests: dashWrite 28, terminal theme 12, agent bot-studio 37, sdk/js 41, node tools exit 0, reader printDialog 35. `test:browser`: not run, cannot run here.

Host: stopped, rebuilt (`$P1/build-t5.log`, exit 0), started with the "From Task 3 onward" command (PID 73596, HTTP 200). Visual gate vs Task 4 (`$P1/cmp-t5.txt`, `$P1/cmp-phone-t5.txt`): desktop `no regressions`: dark S2 8 -> 8, S3 168 -> 168, states 128 -> 128; light S2 9 -> 9, S3 173 -> 169, states 129 -> 129. Phone `no regressions`: dark S2 16 -> 16, S3 8 -> 8, 51 -> 51; light S2 14 -> 14, S3 8 -> 8, 51 -> 51. Baselines for Task 6 on: `$P1/gate-out-t5`, `$P1/gate-out-phone-t5`.

Screenshots (`docs/superpowers/specs/shots/main-theme-p1/task-5/`, each `-light.png` and `-dark.png`, 3x, real mouse; script `$P1/t5-lab-shots.mjs`): `chip-{plain,selected,toned,disabled}-{rest,hover,pressed}` (whole interactive cell, with a disabled chip and a hand-built selected removable chip added), `chip-removable-x-*`, `chip-removable-on-{body,x}-*`, `chip-raw-*` (button.chip), `chip-raw-link-*` (a.chip), `chip-raw-accent-*` (raw chip with an accent fill), `chip-raw-disabled-*`, `ib-plain-*`, `ib-active-*`, `ib-pressed-aria-*`, `ib-disabled-*`. Seen: plain chip grey at rest, a clearly deeper grey on hover, deeper again on press, light and dark; the selected (ink) chip lightens on hover and press in light (dark grey) and darkens in dark (light grey); toned chips deepen their tint; the raw chip and the accent raw chip darken on hover and press; disabled chips and raw chips do not change. Icon buttons: plain gets a grey square on hover and a darker one on press; the active one is a deeper tile on hover and press. Note: the gallery's removable chip has no body button, so the removable-on body is a hand-built copy of the markup Chip renders.
Computed `background-color` (lab, rest / hover / press): plain chip light `rgba(0,0,0,.055)` / `color(srgb .041 .043 .053 / .131)` / `color(srgb .050 .053 .065 / .187)`, dark `rgba(255,255,255,.075)` / `... / .149` / `... / .204`; selected chip light `rgb(17,18,22)` / `color(srgb .141 .145 .159)` / `color(srgb .197 .201 .214)`, dark `rgb(245,245,247)` / `color(srgb .889 .890 .898)` / `color(srgb .836 .836 .845)`; icon button light `transparent` / `rgba(0,0,0,.055)` / `color(srgb .050 .053 .065 / .187)`, dark `transparent` / `rgba(255,255,255,.075)` / `... / .204`. Full table in `$P1/t5-lab-table.json`.

Host look (`host-*`, script `$P1/t5-host-shots.mjs`, new host): the top band's "Hide sidebar" icon button (rest `transparent`, hover `rgba(0,0,0,.055)`, press mix; dark `rgba(255,255,255,.075)`) and the Quick style panel's "Swap panes" chip (opened with shell command `quickStyle.toggle`; light rest `rgba(0,0,0,.055)` -> hover `.131` -> press `.187`; dark `.075` -> `.149` -> `.204`): `host-ib-{rest,hover}-*`, `host-chip-{rest,hover}-*`. Matte pack (`mini.themePack` = `"matte"` in the page's localStorage, as Task 4 did; a fresh context each time, so the default pack was never changed): `host-matte-chip-{rest,hover}-*` confirmed (hover `.131` light, `.149` dark). `host-matte-ib-*`: not captured, the Matte (sheet) frame shows no kit icon button on its main surface or in Settings (it draws `mt-key` buttons). Confirmed.

Left: a disabled `.ib` still takes the kit's `.ib:hover` fill (pre-existing; Task 10 owns disabled/hover); `Chip` has no gallery cell for a removable toggle or a disabled chip (the shots add them in the page).

## Task 6: segments, tabs and rows respond

What changed (commits `4678a4d59` kit CSS, `9d77c3751` test, `9f172453e` lint fix): `ui/kit/src/rowStates.test.ts` (30 tests) pins the transitions and presses. `tokens.css`: `.row:active` and `.tbl tbody tr:active td` take `--press`; `.tbl tbody tr td` eases `background-color`; the segment (`.mini-seg > button`) and the tab (`.mini-tabs > button`) add `background-color` to their existing `color` transition (the shared `[role="tab"]` rule's colour transitions were being overridden by those two rules) and take `--press` on `:active:not([aria-selected="true"])`; a selected segment declares `transition: color` only so its pressed colour is dropped at once and no fade is left over the arriving thumb; tabs get `border-radius: var(--r-xs)` so the press fill is not a hard rectangle (invisible at rest; the focus ring already used it); the range thumb darkens on press (`color-mix(accent, #000 16%)`, in `@media (forced-colors: none)`, not on an invalid or disabled slider) and the two reduced forms for the range thumb now keep `background-color` next to `box-shadow`. `widgets.css`: `button.wv-row` eases and presses (`--press`), `.wv-act` eases and presses a step past its fill (`color-mix(--fill2, --ink 14%)`, because rest is `--fill2` and hover `--sel` is as strong as `--press`), `.wv-state button` eases. `controls.css`: the select chevron eases (see below), `.mini-num-steps button`, the five date/time picker icons and the range thumb ease. `flow.css`: `.conn-pill`, `.code-cell` (background and the ring) and `.stepper .step-mark` ease. `zoom.css`: `.zoom-link` underline eases in (`text-decoration: underline transparent` at rest, `currentColor` on hover; in forced colours it stays hover-only). Segment thumb and tabs bar transitions are untouched (pinned by the test). `.mi` has no transition (pinned).

Decisions where the brief did not match the code:
- The select chevron is two `linear-gradient` backgrounds swapped on hover, which cannot be interpolated and are not a `color`. They now read a registered colour property (`@property --select-chev`, `<color>`, in controls.css) that eases from `--muted` to `--ink`; `select.inp` keeps its `box-shadow` transition in the same list. Checked in Chromium: `getAnimations()` on hover lists `--select-chev 70ms`.
- `.code-cell` has no `border-color`: its ring is an inset `box-shadow` and its tint a `background`, so the test row asks for `background-color` and `box-shadow`.
- Press colours on a table row use the rule `.tbl tbody tr:active td` (the `td` carries the fill). `.row` keeps `background: var(--hover)` on hover and `background-color: var(--press)` on press.

Description to selector mapping (brief row -> selector, file:line today). Lines are after this task.

| Brief description | Selector | File:line |
| --- | --- | --- |
| tokens.css `.tbl tbody tr td` | `.tbl tbody tr td` | tokens.css:388 |
| select chevron rule at lines 22-24 | `select.inp` / `select.inp:hover:not(:disabled)` (a gradient swap, not `color`; it is in controls.css, not tokens.css) | controls.css:14, 25 |
| widgets.css `button.wv-row` | `button.wv-row` | widgets.css:93 |
| rules at lines 110 and 187 | `.wv-act:hover:not(:disabled)` (line 110 then) and `.wv-state button:hover` (187 then) | widgets.css:111-112 and 190-191 |
| NumberField step buttons (82-83) | `.mini-num-steps button` | controls.css:83 |
| picker icon (125) | `.inp[type="date" / "datetime-local" / "month" / "week" / "time"]::-webkit-calendar-picker-indicator` (it was `background`, not `color`) | controls.css:115 |
| ConnectionPill (13-21) | `.conn-pill` (state changes `background`) | flow.css:6 |
| CodeInput cell (32-33) | `.code-cell` (`box-shadow` ring and `background`, not `border-color`) | flow.css:27 |
| Stepper step (57-63) | `.stepper .step-mark` | flow.css:59 |
| zoom.css link (15) | `.zoom-link` (`text-decoration-color`) | zoom.css:14 |
| PRESSES `.mini-seg > button` | same, `:active:not([aria-selected="true"])` | tokens.css:648 |
| PRESSES `.mini-tabs [role="tab"]` | `.mini-tabs > button` (real selector; the tab is a `button[role=tab]`) | tokens.css:667 |

Added to the test table beyond the brief: `.mini-seg > button`, `.mini-tabs > button` and the range thumb (EASES), `.wv-state button`, and the five picker types as separate rows. Every described rule still existed and none already had the transition.

Red then green: before the CSS, `rowStates.test.ts`: 29 failed, 1 passed (the `.mi` assertion, already true; log `$P1/t6-red.log`). After: 30 of 30. Kit 63 files, 1080 tests pass (was 62 files, 1050); `flip.test.tsx` and `states.test.ts` unchanged and passing. No pinned test changed. Commit 1 (the five CSS files) and commit 2 (the test) are each green; the test was written first and run red, then committed after the CSS.

Outside pins: grep of `apps/*/test`, `sdk/js/test`, `tools/*.test.mjs` for `mini-seg`, `mini-tabs`, `wv-row`, `wv-act`, `wv-state`, `conn-pill`, `code-cell`, `step-mark`, `zoom-link`, `mini-num-steps`, `calendar-picker`, `.tbl`, `mini-range`, `slider-thumb`: only class selectors and one regex on an app's own rule (`apps/agent/test/r2-g1b-layout.test.tsx:134` matches `.ag-seg-fit .mini-seg > button {... padding`, an app rule). Nothing pinned kit text I changed; nothing under `apps/` changed.

Override table (shell and frame CSS that touches these controls; states rest / hover / press):

| Rule | Where | After this task | Verdict |
| --- | --- | --- | --- |
| `.set-layout > nav .row:hover:not([aria-current])` / `:active` `background: var(--hover/--press) !important` | styles.css:421, 425 | Wins over the kit `.row:hover` and the new `.row:active` in every state (important). Settings nav keeps its own hover and press. | equal |
| `.set-layout > nav .row[aria-current]` | styles.css:424 | unchanged, important | equal |
| `:root[data-frame="sheet"] nav > div > .row[aria-current="page"] { background: var(--raised) !important }` | sheet.css:191 | wins all states over the new press | equal |
| `.wv-act { min-height }` | widgetView.css:4 | layout only | equal |
| `.mt-mode .mini-seg`, `.qs-c .mini-seg`, `.pt-ctl .mini-seg`, `.wg-side-i .mini-seg`, `.set-row .mini-seg` (width, flex, padding, overflow) | materialTray.css, quickStyle.css, point.css, widgetView.css, settingsUi.css | layout only; the press shows | equal |
| `.lib-bar .mini-tabs .bar { background }`, `.lib-bar .mini-tabs > button[aria-selected="true"] { font-weight }` | library.css:31-32 | bar colour and weight; the new press excludes the selected tab, so unchanged | equal |
| `.pane-switch button[aria-selected]`, `.th-tab` | styles.css:140, themes.css:88 | own classes, not `.mini-seg` / `.mini-tabs` | not affected |

No frame, theme or shell rule hides or breaks a new press; 0 override fixes needed. (`apps/*` CSS was not edited; app rules such as `.ag-seg-fit` are layout.)

Gate: `pnpm typecheck` exit 0. Kit 63 files 1080 pass. Shell 8892 pass, 12 skipped, 1 failed (baseline `handshake.ui.test.ts`; `importOrder` passed). `pnpm lint`: the four baseline counts only (a first run showed `noDescendingSpecificity` 245 -> 246 from `.tbl tbody tr td` landing after `.tbl tr.sel td`; fixed in `9f172453e` by moving the rule up). `pnpm lint:style` fails only on `apps/agent/src/ui/look.css` (the only file named; no kit or shell file named, the range press rules are in tokens.css, which is exempt, because controls.css counted the `#000`). Outside tests: dashWrite 28, terminal theme 12, agent bot-studio 37, sdk/js 41, node tools exit 0, reader printDialog 35. `test:browser`: not run, cannot run on this machine.

Host: stopped, `scripts/build.sh --debug` (`$P1/build-t6.log`, exit 0), started with the "From Task 3 onward" command (PID 1652, HTTP 200).

Visual gate vs Task 5 (`$P1/cmp-t6.txt`, `$P1/cmp-phone-t6.txt`): phone `no regressions`: dark S2 16 -> 16, S3 8 -> 8, 51 -> 51; light S2 14 -> 14, S3 8 -> 8, 51 -> 51. Desktop, second run: light S2 9 -> 9, S3 169 -> 169, 129 -> 129 (clean); dark S2 8 -> 8, S3 168 -> 172, 128 -> 128, `COUNT UP: S3 168 -> 172`, `1 regression(s)`. Explanation (evidence, not a guess): the four extra S3 are all in `palette-none`: two `console-http` (`# POST http://host/api/v#/actions/invoke`) and two `console-error` (`Failed to load resource ... 404`), the known 404 on `/api/v1/actions/invoke`. That signature is in 10 other dark states in the Task 3, 4 and 5 runs (23 records each time) and in t6 (27); the t6 `palette-none` record lists six background requests in its window (`actions/invoke`, `listGuarded`, `getGuarded`, ...) against two in Task 5, and re-running only that state twice on the same host (`--surface '^palette-none$'`, `$P1/gate-pal-1`, `gate-pal-2`) gave 0 console entries and 1 S3 both times, equal to the baseline. Nothing in that state is a rendered control. First desktop run (kept as `$P1/gate-out-t6-first`, `$P1/cmp-t6-first.txt`) printed, verbatim: `COUNT UP: S3 168 -> 172` (dark), `COUNT UP: S3 169 -> 207` (light), `NEW SIGNATURE: scroll-cut-no-affordance | div.set-responsive>div.set-layout>div>div "AppearanceHow Mini looksLookLook"`, `NEW SIGNATURE: stack-label-edges | div.mini-portal>div.mini-menu[role=menu]>div.mini-menu-rows.mini-scroll-fade>div.lp "Split & pane arrangementsFull#/#"`, `4 regression(s)`. Cause: my host-look shots (`--route settings/appearance`) left the profile's layout at two panes (Dashboard and Settings), so every `home` state had the Settings pane (6 more states reached: `home~expand-about-*`, `home~expand-search-settings`, and a Settings scroll cut and 24 px target in every home popup). Fixed by pressing the shell's "1 pane" button on the profile (`$P1/t6-onepane.mjs`) and re-running the slice: light clean, dark as above. Baselines for Task 7 on: `$P1/gate-out-t6`, `$P1/gate-out-phone-t6`.

Another host side effect, caught and undone: `shots.mjs --press` releases the mouse over the control after the shot, which clicked "Dark" in Settings and saved the theme. I reset it to System (`$P1/t6-reset-theme.mjs`; fresh context shows the light scheme) and took the final host shots with a copy of the script that moves the pointer away before releasing (copy deleted, not committed).

Screenshots (`docs/superpowers/specs/shots/main-theme-p1/task-6/`, 22 PNG, light and dark): lab, 3x, real mouse (`$P1/t6-lab-shots.mjs`): `segmented-{hover,pressed}`, `tabs-{hover,pressed}`, `table-row-{hover,pressed}`, `wv-row-{hover,pressed}`; host: `host-segmented-pressed` (Settings > Appearance, Theme control, "Dark" held), `host-tabs-pressed` (Library, "Installed" held), `host-list-row-pressed` (Settings nav row held). Seen: an unselected segment pressed shows a grey tile (light) or a lighter tile (dark) under its label; the selected segment's thumb looks the same (confirmed by identical pixels of the selected button with and without another segment held: `selectedSameDuringPress: true`, light and dark, segment and tab). A held tab shows a soft rounded tile behind the label; the bar under the selected tab is unchanged. Hover on a segment or tab is the label colour only (as before); the press is the only fill. Table row: hover is a faint tile, press a step darker; the pressed row looks as strong as the selected row (`--press` 0.065 vs `--sel` 0.06), so a pressed row and the selected row read alike while the button is down. Widget row and kit `.row`: faint hover, darker press. The `.wv-row`, `.row`, `.wv-act` and `.wv-state` in the lab shots are markup added to the page: the gallery has no widget host, and its SubNav `.row` has an inline `background: transparent` that defeats any `.row` hover or press (pre-existing, not changed).

Computed `background-color` (lab, rest / hover / press; `$P1/t6-lab-table.txt`):

| Control | Light | Dark |
| --- | --- | --- |
| Unselected segment | `rgba(0,0,0,0)` / `rgba(0,0,0,0)` / `rgba(0,0,0,.067)` | `rgba(0,0,0,0)` / `rgba(0,0,0,0)` / `rgba(255,255,255,.075)` |
| Unselected tab | `rgba(0,0,0,0)` / `rgba(0,0,0,0)` / `rgba(0,0,0,.067)` | `rgba(0,0,0,0)` / `rgba(0,0,0,0)` / `rgba(255,255,255,.075)` |
| Table row `td` | `rgba(0,0,0,0)` / `rgba(0,0,0,.035)` / `rgba(0,0,0,.067)` | `rgba(0,0,0,0)` / `rgba(255,255,255,.043)` / `rgba(255,255,255,.075)` |
| `button.wv-row` | `0` / `.035` / `.067` | `0` / `.043` / `.075` |
| `.wv-act` | `rgba(0,0,0,.055)` / `.06` / `color(srgb .050 .053 .065 / .187)` | `.075` / `.086` / `color(srgb .973 .973 .978 / .204)` |

Slide check (motion lab, real mouse click, rAF samples; `$P1/t6-slide.txt`). Thumb left edge (px) at 0 / 60 / 120 / 240 ms after the click: motion=full, segmented (Day to Month): 305.3 / 378.7 / 402.9 / 403.3 (transform 2, 75.5, 99.7, 100 px); tabs bar (Overview to Settings): 473.4 / 608.4 / 617.3 / 617.4. The indicator still slides. motion=reduced: segmented 403.3 at every sample (first sample 47 ms after the click is already final), tabs 617.4: it jumps, no travel. Pressed colour on the target before release: `rgba(0,0,0,.067)` in both.

Host look (http://127.0.0.1:7431, PID 1652): confirmed. The kit segmented control in Settings > Appearance, the Library tabs and the Settings nav rows show the held state in light and dark in the real shell. No table in the host profile has rows (Models, Agents, MCP, Widgets, Engine, Workspaces, Apps, Privacy, Channels, Handoff, Mods all render `.tbl` with 0 rows here), so a table row is seen in the lab only; the sidebar's Day / Stacks / Tabs control is a shell `th-lens` radiogroup, not the kit `Segmented`, so it is not part of this task.

Brief Step 3 list: clickable `Card` has no hover or press rule today (`.card` has a transition for `box-shadow` and `transform` and nothing sets them; a selected one is an inline ring), so it got nothing and is left. The range thumb has a hover (grows 1.12, unchanged) and got a colour press. `.wv-foot` (`button.wv-foot:hover` colour only) and the `.mini-num-steps` press were not in the brief and were left.

Left: tab press fill hugs the label (the tab's own padding is `8px 1px`); the segment and tab hover has no fill by design; kit `SubNav` rows cannot show `.row` hover or press because of their inline background.

Follow-ups (Task 11 list): `apps/capital/src/styles.css:266` `.cw-view .mini-seg > button:hover:not(:disabled)` outranks the new kit press, so the Capital app's segments show no press (apps are out of this plan's reach).

## Task 6, fix round 1

**What changed.** F1: the table-row press is `.tbl tbody tr:not(.sel):active td` (was `.tbl tbody tr:active td`, specificity 0,2,3, which beat `.tbl tr.sel td` at 0,2,2 and repainted a pressed selected row from `--sel` to `--press`). F2: `shots.mjs --press` no longer releases the mouse (the release over the control was a click and saved the theme to Dark in Task 6); the header comment says so. M1 and M2 are test-only. `rowStates.test.ts` is 33 tests (was 30). Commits are listed at the end.

**Recovery after the reboot (2026-12-11).** The old scratch folder was wiped. `$P1` is now `$HOME/.cache/mini-main-theme-p1`; Setup and Host were rewritten (two hosts: gate 7431 on `$P1/profile-gate`, shots 7432 on `$P1/profile-shots`). Baseline taken from the existing Task 6 binary before any change, on the new gate profile (fresh, apps installed with `install.mjs`):

| Cell | Old profile (Task 6 runs) | New profile (`$P1/gate-out-t6`, `$P1/gate-out-phone-t6`) |
| --- | --- | --- |
| desktop dark 1440x900 | S2 8, S3 172 (168 at Task 5), 128 states | S2 8, S3 168, 128 states |
| desktop light 1440x900 | S2 9, S3 169, 129 states | S2 9, S3 169, 129 states |
| phone dark 390x800 | S2 16, S3 8, 51 states | S2 14, S3 8, 51 states |
| phone light 390x800 | S2 14, S3 8, 51 states | S2 14, S3 8, 51 states |

No cell differs by more than 5 (the largest is phone dark S2, 2 fewer). Baselines for Task 7 on: `$P1/gate-out-t6`, `$P1/gate-out-phone-t6`.

**`palette-none` (review point h).** `peek.mjs` on `palette-none.json` in both schemes shows one violation each (`target-under-24` on `sb-grip`) and no `actions/invoke` 404 entry, light or dark. The 404 pair (`console-http` `# POST http://host/api/v#/actions/invoke` and `console-error` `Failed to load resource: the server responded with a status of # (Not Found)`) is in other states in this baseline: 5 state records per scheme mention `actions/invoke` (dark cell: 12 `console-error`, 11 `console-http` in total). **Known unstable signature:** that pair, in whichever state is open when the page's background `actions/invoke` request fails; it moves between states from run to run (Task 6: 2 in `palette-none`, then 0 in two re-runs; round 1: baseline has it in `app-dashboard`, the round-1 run has it in `long-titles` (2 pairs) and `palette-scopes` (2 pairs) and 1 pair fewer in `app-dashboard`). A compare that shows only these lines (COUNT UP in S3, in steps of 2, and no new signature) is this, not a regression; re-run the named states alone (`--surface '^(name)$'`) to confirm.

**F1 details.** Hover: `.tbl tbody tr:hover td { background: var(--hover) }` (0,2,3) also beats `.tbl tr.sel td` and did so before Task 6 (the rule is in `213c6884b`, the Task 5 head), so a hovered selected row already turned `--hover`; left in round 1 (pre-existing), fixed in round 2 (`.tbl tbody tr:not(.sel):hover td`, see Task 6, fix round 2). Pressed selected row now: `rgba(0,0,0,.035)` light and `rgba(255,255,255,.043)` dark, which is the hover fill, not `--press` (`.067` / `.075`).

Selected variants of the controls Task 6 gave a press (grep of `ui/kit/src` and `ui/shell/src` CSS and TSX):

| Element and selected variant | Selected fill | Which rule wins when pressed | Action |
| --- | --- | --- | --- |
| `.tbl tr.sel td` | `background: var(--sel)` | was kit `tr:active td` (`--press`); now the `:not(.sel)` press does not match, so hover (if held over it) or `--sel` | fixed (test) |
| `.row[aria-current]` in kit `SubNav` (components.tsx:488), Vault list (Vault.tsx:71), Requests list (requests/index.tsx:105) | inline `background` (`--info-wash` / `--sel`) | the inline style beats kit `.row:active` (not important) | none needed |
| `.set-layout > nav .row[aria-current]` (Settings nav) | inline `--info-wash` | shell `.set-layout > nav .row:active { background: var(--press) !important }` (styles.css:425) wins, so a pressed selected nav row shows `--press`. Pre-existing (commit `a5953d93e`), a shell rule, not the Task 6 kit rule | left in round 1, fixed in round 2 (press excludes `[aria-current]`) |
| sheet frame `nav > div > .row[aria-current="page"]` | `background: var(--raised) !important` | important, wins every state | none |
| `button.wv-row` | no selected variant (`.wv-li[data-now]` only recolours `.wv-when`) | n/a | none |
| `.wv-act` | no selected variant | n/a | none |
| `.mini-seg > button`, `.mini-tabs > button` selected (`aria-selected="true"`) | thumb / bar | press is `:active:not([aria-selected="true"])` | pinned by the existing test and by M1 |

Tests: `rowStates.test.ts` red first, 1 failed (`table-row press selector: expected '.tbl tbody tr:active td' to contain ':not(.sel)'`), green after the CSS, 33 of 33. The helper that finds a press rule now compares without `:not(.sel)` so the PRESSES row for `.tbl tbody tr` still finds it. New "no press rule ... except through `:not()`" test reads every `:active` selector in `tokens.css` and `widgets.css` that names `.row`, `.tbl`, `button.wv-row`, `.wv-act`, `.mini-seg` or `.mini-tabs`.

**M1.** The code already satisfied the new assertion, so it was proved to bite by adding `.mini-seg > button[aria-selected="true"]:active { background-color: var(--press); }` to `tokens.css`: red (`expected [ Array(1) ] to deeply equal []`), then restored. **M2.** New test: `select.inp`'s `background-image` has two `var(--select-chev)` and `select.inp:hover:not(:disabled)` sets `--select-chev`. Already true; proved by (a) turning the hover rule into `color: var(--ink)`: red (`expected 'color: var(--ink);' to match /--select-chev\s*:/`), and (b) replacing one gradient's `var(--select-chev)` with `var(--muted)`: red. Both restored.

**F2 check.** Shots host (7432, fresh profile): `shots.mjs --apps none --route settings/appearance --press '.mini-seg > button:has-text("Dark")'`, light and dark, then the theme read back through `GET /api/v1/settings`: `{"theme":"system"}` before and after. The press is held through the shot and the context is closed with the button down, no click.

**Gate (this round).** `pnpm typecheck` exit 0. Kit 63 files, 1083 tests pass. Shell: 8891 pass, 12 skipped, 2 failed: the baseline `handshake.ui.test.ts` "refuses a handoff it cannot save" and `importOrder.ui.test.ts`, which timed out at 120 s under load in the full run and passed alone (3 of 3). `shellMotion.test.ts` 3 of 3, `kitMotion` in the kit run; allowlists unchanged. `pnpm lint`: only the four baseline counts (noNonNullAssertion 10628 -> 10664, useTemplate 602 -> 604, useIterableCallbackReturn 242 -> 243, clippy chars_next_cmp 0 -> 1). `pnpm lint:style` fails only on `apps/agent/src/ui/look.css` (the only file named: color 0 -> 16, radius 0 -> 1, spacing 0 -> 1, shadow 0 -> 1, zIndex 0 -> 2). Outside tests: dashWrite 28, terminal theme 12, agent bot-studio 37, sdk/js 41, node tools 64 pass 0 fail. `test:browser`: cannot run here.

**Visual gate vs the new baseline** (host rebuilt with `scripts/build.sh --debug`, `$P1/build-r1.log`; gate host restarted on `$P1/profile-gate`; `$P1/cmp-t6r1.txt`, `$P1/cmp-phone-t6r1.txt`). Phone: `no regressions`, dark S2 14 -> 14, S3 8 -> 8, 51 -> 51; light S2 14 -> 14, S3 8 -> 8, 51 -> 51. Desktop: dark S2 8 -> 8, S3 168 -> 168, 128 -> 128; light S2 9 -> 9, S3 169 -> 175, 129 -> 129, printed `COUNT UP: S3 169 -> 175` and `1 regression(s)`, no NEW SIGNATURE and no UNREACHED. Explanation (per-state diff): the six extra S3 are the unstable 404 pair above: `long-titles` +2 `console-http` +2 `console-error`, `palette-scopes` +2 +2, `app-dashboard` -1 -1 (4 + 4 - 2 = 6). Re-running `long-titles` and `palette-scopes` alone (`$P1/gate-recheck`) gave 1 and 2 violations, the baseline counts, with no console entries. Nothing in those states is a rendered control. Baselines for the next task: `$P1/gate-out-t6`, `$P1/gate-out-phone-t6` (the round-1 folders `gate-out-t6r1`, `gate-out-phone-t6r1` are equivalent).

**Lab look** (`docs/superpowers/specs/shots/main-theme-p1/task-6/r1-table-sel-{rest,pressed}-{light,dark}.png`, 3x, real mouse; the lab's Table cell `kit-layout--table` already has a selected row, "Ink", so no class was added; script `$P1/r1-lab.mjs`). Computed `background-color` of the selected row's `td`: light rest `rgba(0, 0, 0, 0.06)`, pressed `rgba(0, 0, 0, 0.035)`; dark rest `rgba(255, 255, 255, 0.086)`, pressed `rgba(255, 255, 255, 0.043)`. They are not equal: the pressed value is the hover fill, because the pointer is over the row and the pre-existing hover rule (above) paints a hovered selected row `--hover`. The press no longer paints `--press` (`.067` / `.075`, measured on an unselected row). Making rest equal pressed needs the same `:not(.sel)` on `.tbl tbody tr:hover td`; round 1 left it; round 2 added `:not(.sel)` to the hover rule and the three values are now equal (see Task 6, fix round 2). The four `r1-` PNGs were replaced in round 2.

**Left running.** Gate host PID in `$P1/host-gate.pid` on 7431 (profile-gate); lab (vite) PID in `$P1/lab.pid` on 5183. The shots host (7432) was started for the F2 check, stopped before the rebuild and is not running.


## Task 6, fix round 2

**What changed (commit `9eb9a2ef0`).** R1: `.tbl tbody tr:hover td` is now `.tbl tbody tr:not(.sel):hover td` (tokens.css:419). Its specificity (0,2,3) beat `.tbl tr.sel td` (0,2,2), so a hovered, and therefore a held, selected row dropped from `--sel` to the weaker `--hover`. Same on `main`. R2: `.set-layout > nav .row:active` is now `.set-layout > nav .row:not([aria-current]):active` (styles.css:425; `!important` kept). The hover rule above it already excluded the current row. Same on `main`.

**Tests.** Red first: `rowStates.test.ts` (the "no press rule ... except through :not()" test now also reads the `.tbl` hover rule): `table-row hover selector: expected '.tbl tbody tr:hover td' to contain ':not(.sel)'`; new `ui/shell/src/settingsNavPress.test.ts`: `:active selector: expected '.set-layout > nav .row:active' to contain ':not([aria-current])'`. Green after the CSS: 33 of 33 and 1 of 1. Kit 63 files, 1083 tests; shell 8893 pass, 12 skipped, 1 failed (baseline `handshake.ui.test.ts`; `importOrder` passed).

**What paints the Settings nav current row.** Not a rule: the kit `SubNav` (`components.tsx:488`) gives the current `.row` an inline `background: var(--info-wash)` (and `color: var(--accent)`). The shell's `:active !important` outranked that inline style, so a held current row turned `--press`. With the press excluded the inline fill shows. Sheet frame unchanged: `sheet.css:191` (`nav > div > .row[aria-current="page"] { background: var(--raised) !important }`) wins in every state, and the shell press no longer matches there.

**Computed `background-color`.** Lab, selected table row `td` (rest / hovered / held, `$P1/r2-lab.txt`): light `rgba(0,0,0,.06)` x3, dark `rgba(255,255,255,.086)` x3, all equal. An unselected row in the same table: rest `rgba(0,0,0,0)`, hover `.035` (light) / `.043` (dark), held `.067` / `.075`. Host (shots host 7432, Settings, the current section "Appearance", `$P1/r2-host.txt`): light rest / hovered / held `rgba(47,111,228,.1)` x3; dark `rgba(108,152,248,.13)` x3, equal. A non-current nav row held: `rgba(0,0,0,.067)` light, `rgba(255,255,255,.075)` dark.

**Shots.** `r1-table-sel-pressed-{light,dark}.png` replaced in place (the rest PNGs came out byte-identical, so git shows no change for them); no new file names.

**Gate.** `pnpm typecheck` exit 0. Kit pass. `pnpm lint`: the four baseline counts only. `pnpm lint:style`: only `apps/agent/src/ui/look.css`. Outside tests: dashWrite 28, terminal theme 12, agent bot-studio 37, sdk/js 41, node tools 64 pass 0 fail. `test:browser`: cannot run here. Host rebuilt (`$P1/build-r2.log`), gate host restarted, HTTP 200.

**Visual gate vs `gate-out-t6` / `gate-out-phone-t6`** (`$P1/cmp-t6r2.txt`, `$P1/cmp-phone-t6r2.txt`; both exit 1 with a count rise, no NEW SIGNATURE, no UNREACHED):
- Desktop dark: `COUNT UP: S3 168 -> 172`; light 9 / 169 / 129 clean. Per-state diff: only `palette-scopes` 2 -> 6, +2 `console-http` `# POST http://host/api/v#/actions/invoke`, +2 `console-error` `Failed to load resource ... (Not Found)`: the known unstable pair. Re-running `palette-scopes` alone gave the baseline's two violations (scroll-cut-no-affordance, target-under-24) and no console entries.
- Phone dark: `COUNT UP: S2 14 -> 16`; light 14 / 8 / 51 clean. Per-state diff: only `dialog-quick-style` 0 -> 2, S2 `text-covered` on `section.pane>div.phead>span.app "Dashboard"` and `span.ttl "Overview"`. Not the 404 pair, but the signature is in the baseline cell (no NEW SIGNATURE) and the Task 6 old-profile run had 16 S2 here. Re-running `dialog-quick-style` alone twice gave 0 violations both times, equal to the baseline. The header text sits under a dialog layer that opens while the Dashboard app header repaints; nothing in that state is a table row or Settings nav row.

**Sysmon follow-up (Task 11 list).** `apps/sysmon/src/styles.css:83` `.sm .tbl tbody tr:not(.grp):hover td` has the same shape as R1 and still repaints a hovered selected row; apps are out of reach.

**Left running.** Gate host 7431, lab 5183. Shots host (7432) stopped.

**Second unstable signature (controller, after fix round 2).** Phone, classic dark, state `dialog-quick-style`: two S2 `text-covered` findings on the Dashboard pane header (`section.pane > div.phead`). They are in `$P1/gate-out-phone-t6r2` and absent from the baseline `$P1/gate-out-phone-t6` and from the round 1 run, and two single-state re-runs gave none. Phone dark S2 was 16 in every run from Task 1 to Task 6 on the old profile (lines above: `dark S2 16 -> 16`) and 14 on the new baseline, so the count matches these two being present then; the old records were lost in the reboot, so the signature itself cannot be matched. Cause not found (most likely the Quick style sheet still sliding in when the page is measured). Rule for later tasks: a phone dark S2 of 14 or 16 where the difference is exactly these two lines is not a regression; say which of the two values the run gave. Finding the cause goes on the Task 11 follow-up list.

## Task 7: one press scale

What changed (commits `060232faa` kit, `2728211af` shell): `--press-scale: .97` on `:root` (`ui/kit/src/tokens.css`, beside `--t-press`). Every `:active` rule that scales a control now reads `transform: scale(var(--press-scale))`. Only the scale changed where a rule also sets a background (`.mk-swap-ib`). New test `ui/shell/src/pressScale.test.ts` (3 tests): the token is `.97` on `:root`; across kit and shell CSS (comments stripped) every `:active` rule whose `transform` or `scale` property scales something uses the token; the scan reaches the kit, the shell and the packs. Allowlist: `.sidebar .sb-site:active .sb-site-icon` (an icon inside a row). Frame packs (`ui/shell/src/frame/frames/`) are skipped by path: a pack owns its feel and this project does not change the other packs.

| Site | Old | New | Reason |
| --- | --- | --- | --- |
| `tokens.css` `.btn:active, .ib:active` | .97 | token | brief |
| `tactile.css` `.mk-swap-ib:active` | .96 | token (.97) | brief, spec D3 |
| `tactile.css` `.mk-effort-model:active` | .98 | token (.97) | brief |
| `tactile.css` `button.mk-metric-pill:active` | .98 | token (.97) | brief |
| `sidebar.css` `.sb-pin:active` | .97 | token | brief |
| `frame/voice/voice.css` `.vi-mic:active` | .96 | token (.97) | extra, found by the test: the microphone indicator is a button |
| `pages/themes/themes.css` `.th-use:active` | 0.97 | token | extra: the "Use" button |
| `pages/onboarding/onboarding.css` `.onb-press:active` | 0.985 | token (.97) | extra: onboarding buttons and tiles |
| `pages/onboarding/onboarding.css` `.onb-app.onb-press:active` | 0.985 | token (.97) | extra: starter-app tile (same class, same rule shape) |
| `sidebar.css` `.sidebar .sb-site:active .sb-site-icon` | .94 | unchanged, allowlisted | icon inside a row, not a control |

Four extras beyond the brief's five (the controller's limit is four): all converted, none allowlisted. The onboarding ones move .985 to .97, a visible change in onboarding (a deeper press), by design (one value).

**Pack sites left alone (follow-up, Task 11):** `tint/tint.css` `.tint-item:active` 178 and `.tint-hit:active` 179 (`scale(.985)`), `.tint-lead:active` 232 (`scale(.96)`); `wall/wall.css:85` `.wall-app:active` (`scale(.96)`); `dial/dial.css` `.dl-hub:active` 42 and `.dl-b:active` 91 (`scale: .94`), `.dl-add:active::after` 143 (`.88`), `.dl-x:active::after` 169 (`.82`), `.dl-side:active::after` 190 (`.9`), `.dl-ib:active:not(:disabled)::after` 217 (`.9`); `ruler/ruler.css:158` (icon svg / `.ruler-av`, `scale(.9)`) and 163 (`.ruler-lb`, `scale(.94)`); `island/island.css:87` `.is-orb:active i` (`scale: .94`; 290 and 295 are its reduced forms, `scale: none`); `sheet/sheet.css:81` `.mt-key:active` and 157 `.mt-me:active` (`scale(.93)`). 15 press scales in 6 packs (tint, wall, dial, ruler, island, sheet), values .82 to .985. A search for `scale3d`, a scale inside a longer `transform` list and the `scale:` property found no other site outside the packs.

Pins checked before changing a value: outside the kit and shell, `apps/dashboard/test/tactile.test.tsx` is the only file that names `mk-metric-pill` and it pins no scale (selectors only); nothing under `apps/*/test`, `sdk/js/test` or `tools` pins a press scale. Inside: `tactile.test.tsx`, `states.test.ts`, `tokens.test.ts`, `shellMotion.test.ts` name the classes but pin no press scale (`.96`/`.97` hits are unrelated: an alpha, a toolbar count). `scales.test.ts` does not list tokens exhaustively (it lists the scale tokens it added and checks earlier declarations are not lost), so `--press-scale` is not registered there; no assertion changed in this task.

Reduced motion: a press scale is a `transform`, so the guard counts these only through their transition. The token does not change any of that. The five brief sites: `.btn`/`.ib` have `transform: none` for `:active` in both reduced forms (tokens.css, near the reduced-motion block), `.mk-swap-ib`/`.mk-effort-model`/`.mk-metric-pill` likewise (tactile.css), `.sb-pin` has none (already a shell allowlist entry, `sidebar.css: .sb-pin // no reduced form`, so under reduced motion it still scales, instantly or on `--dur-fast`; pre-existing, not fixed here). Extras: `.onb-press` has `transform: none` in the `prefers-reduced-motion` block; `.th-use` only has `transition: none` (still scales, instantly); `.vi-mic` only `transition: none` under `prefers-reduced-motion` (still scales, instantly). Left as is; a follow-up if "presses do not scale" (the tokens.css comment) is to hold everywhere. Shell allowlist did not grow, kit allowlist is still empty.

Red then green: `pressScale.test.ts` before the change: 2 failed, 1 passed; the failures were the token (`--press-scale` missing) and nine sites: `tactile.css` `.mk-swap-ib`, `.mk-effort-model`, `button.mk-metric-pill`; `tokens.css` `.btn, .ib`; `voice.css` `.vi-mic`; `onboarding.css` `.onb-press`, `.onb-app.onb-press`; `themes.css` `.th-use`; `sidebar.css` `.sb-pin`. After: 3 of 3.

Gate:
- `pnpm typecheck` exit 0. `pnpm --filter @mini/kit test`: 63 files, 1083 tests pass. `pnpm --filter @mini/shell test`: 8896 pass, 12 skipped, 1 failed (baseline `handshake.ui.test.ts`); `importOrder.ui.test.ts` passed in this run.
- `pnpm lint`: fails only on the four baseline counts (noNonNullAssertion 10628 -> 10664, useTemplate 602 -> 604, useIterableCallbackReturn 242 -> 243, clippy chars_next_cmp 0 -> 1). The first run of the new test showed noNonNullAssertion 10666 (two `!` in my test); removed, back to 10664. `pnpm lint:style`: fails only on `apps/agent/src/ui/look.css` (the only file named).
- Outside tests: dashboard `dashWrite` 28, terminal `theme` 12, agent bot-studio 37, sdk/js 41, `node --test tools/...` exit 0.
- Visual gate (host rebuilt with `scripts/build.sh --debug`, `$P1/build-t7.log`; gate host restarted, PID in `$P1/host-gate.pid`), baselines `$P1/gate-out-t6r2`, `$P1/gate-out-phone-t6r2`: desktop `no regressions`: dark S2 8 -> 8, S3 172 -> 168, 128 -> 128; light S2 9 -> 9, S3 169 -> 169, 129 -> 129 (`$P1/cmp-t7.txt`). Phone `no regressions`: dark S2 16 -> 16, S3 8 -> 8, 51 -> 51 (16 this run, the same as the baseline: the two `dialog-quick-style` lines are present in both); light S2 14 -> 14, S3 8 -> 8, 51 -> 51 (`$P1/cmp-phone-t7.txt`). New baselines for the next task: `$P1/gate-out-t7`, `$P1/gate-out-phone-t7`.
- Lab, real mouse held 3 times each, width after 500 ms (`$P1/t7-measure.mjs`, kit lab, motion forced to `full` because the lab page sets `data-motion="reduced"`, where presses do not scale): `.btn` 57.38 -> 0.9700, `.ib` 26.00 -> 0.9700, `.mk-swap-ib` 26.00 -> 0.9700, `.mk-effort-model` 119.50 -> 0.9700, `button.mk-metric-pill` 163.67 -> 0.9700, in light and dark, every repeat. With `data-motion="reduced"` all five measured 1.0000 (the reduced forms hold).
- Host look (shots host, 7432, `$P1/profile-shots`, rebuilt binary; stopped afterwards): Settings > General, the real `Edit layout...` button (`.btn`, 13 px label), pressed with the mouse held, with a clone of it at rest beside it (`$P1/t7-hostlook.mjs`, not committed). Computed transform of the pressed button `matrix(0.97, 0, 0, 0.97, 0, 0)`, width 96.59 vs 99.58 at rest (0.97). Files in `docs/superpowers/specs/shots/main-theme-p1/task-7/`: `host-pressed-label-light.png`, `host-pressed-label-dark.png` (2x device scale; pressed on the left, rest on the right) and `host-pressed-label-1x-x4-light.png`, `-dark.png` (1x device scale, enlarged 4x with nearest-neighbour so the pixels show). What I see: at 2x the pressed label is as crisp as the rest one, edges clean. At 1x, enlarged, the pressed label is a little softer than the rest one (stems less crisp, a touch greyer), readable and not blurred. A headless Chromium capture cannot settle how it looks on a real 1x or Retina panel in WebKit (the shell's real engine), so label sharpness at 13 px is "acceptable in headless Chromium, not confirmed on the target engine".

Corrections to the notes made in this commit (Task 6 review): Host section has stop commands for both hosts and the old `host.pid` line is replaced; the "Host look" install example uses the shots host and `profile-shots`; `install.mjs` example comment uses `$P1`; the "old scratch paths" and `/tmp/claude-502/gate` lines say what is true now.

Left: pack press scales (list above); `.sb-pin`, `.th-use` and `.vi-mic` still scale under reduced motion; the Dashboard-header `text-covered` pair and the `actions/invoke` 404 pair stay as the two unstable signatures.

## Task 7, fix round 1

**Guard (F1).** `ui/shell/src/pressScale.test.ts`: the scanner is now `offenders(records)` and takes `{ f, text }` records. In an `:active` rule a standalone `scale:` must be exactly `var(--press-scale)`; in `transform:` any `scale` must be `scale(var(--press-scale))`. The old "body must contain `scale(`" precondition is gone. A new test runs it on in-memory CSS: it reports `.x:active { scale: .96; }`, `translateY(1px) scale(.98)`, a rule inside `@media`, and a selector list where only one part has `:active`; it passes `scale: var(--press-scale)`, `transform: scale(var(--press-scale))` and a `@keyframes` step. Red against the old logic (only the `scale: .96` case failed, line 51, `expected [] to deeply equal ['x.css: .x:active']`), green after (4 of 4). No rule in the kit or shell outside the packs uses `scale:` on press today.

**Press under reduced motion (F2).** `--press-scale: 1` is set in the two token rules that already shorten durations under reduced motion (`tokens.css`, the block under "Reduced motion"): `:root[data-motion="reduced"]` and, inside `@media (prefers-reduced-motion: reduce)`, `:root:not([data-motion="full"])`. So `.sb-pin`, `.th-use`, `.vi-mic` and `.onb-press` no longer scale under reduced motion, and the nine sites stay on one token. Off is `data-motion="reduced"` plus `data-motion-off` (`motion.ts`), so the first rule covers it: `.btn` does not scale at Off, and the token is 1 there too. No pack sets `--press-scale`. Full motion with the system setting on keeps .97 (`:not([data-motion="full"])` does not match). The existing explicit `transform: none` rules stay. Two new assertions (red first: 1 failed, 4 passed; green 5 of 5) pin both rules. Allowlist entries now unnecessary, for Task 11 (the allowlists did not change): in `shellMotion.test.ts`, `frame/voice/voice.css: .vi-mic` (lines 31 and 65), `pages/onboarding/onboarding.css: .onb-press` (34 and 68) and `sidebar.css: .sb-pin` (39 and 73); `.th-use` has no entry. They may be re-checked and removed in Task 11 (each also covers the rule's transition, so check before removing).

**M1.** The Dashboard-banner paragraph named `$P1/host.log`; it now names `$P1/host-gate.log` and `$P1/host-shots.log`.

**Measured ratios** (pressed width over rest width, real mouse held 3 times, 500 ms; `$P1/t7r1-lab.mjs`, `$P1/t7r1-host.mjs`). Lab `.btn`, light and dark: full 0.9700, reduced 1.0000; Off (reduced plus `data-motion-off`) 1.0000; `data-motion=full` with the system setting on 0.9700; no attribute with the system setting on 1.0000. Host (shots host 7432, rebuilt binary, `data-motion` set by hand): `.btn` ("Edit layout...") 0.9700 / 1.0000, `.sb-pin` 0.9700 / 1.0000, `.th-use` ("Use Night", Themes gallery reached through Settings > Appearance > Open the gallery) 0.9700 / 1.0000 (full / reduced). `.vi-mic` appears only while a microphone is live, so it could not be reached: a synthetic `<button class="vi-mic">` added to the page gave 0.9700 / 1.0000 (the CSS rule, not the real control).

**Gate.** `pnpm typecheck` 0; kit 63 files, 1083 pass; shell 8898 pass, 12 skipped, 1 failed (baseline `handshake.ui.test.ts`); `pnpm lint` only the four baseline counts; `pnpm lint:style` names only `apps/agent/src/ui/look.css`; outside tests 28, 12, 37, 41, `node --test` exit 0. Host rebuilt (`$P1/t7r1-build.log`), gate host restarted on the new binary. Compare against `$P1/gate-out-t7` and `$P1/gate-out-phone-t7` (`$P1/cmp-t7r1.txt`, `$P1/cmp-phone-t7r1.txt`): desktop dark S2 8 -> 8, S3 168 -> 172, light S2 9 -> 9, S3 169 -> 173: only `palette-none` (dark) and `palette-scopes` (light) gained the `actions/invoke` 404 pair (+2 `console-http`, +2 `console-error`), the first unstable signature. Phone: light 14 -> 14, 8 -> 8; dark S2 16 -> 16, 8 -> 8, but compare prints two NEW SIGNATUREs: the `text-covered` pair on the Dashboard pane header, in `dialog-activity`, `dialog-all-apps`, `dialog-quick-style`, `dialog-shortcuts`. They are the same two findings (same text, same four states, same count) as in the baseline, with the selector path now `div.panes[role=group]>section.pane>...` instead of `section.pane>...`; this is the second unstable signature. A single-state re-run (`$P1/gate-recheck-t7r1`) shows neither of them but a different `text-covered` pair on the restored-session strip, so the single-state page state differs and is not a clean confirmation. Baselines for the next task stay `gate-out-t7`, `gate-out-phone-t7`.

**Third unstable signature (Task 8).** The selector path of those same Dashboard-header `text-covered` lines flips between `section.pane>div.phead>...` and `div.panes[role=group]>section.pane>div.phead>...` from run to run (the element is identical, only the ancestor chain printed in the signature differs), so `compare.mjs` prints NEW SIGNATURE for a line that is otherwise the same, in `dialog-activity`, `dialog-all-apps`, `dialog-quick-style` and `dialog-shortcuts`. Treat a pair that differs only in that prefix as the second unstable signature, not a regression.

## Task 8: one disabled opacity

What changed (commits `69518efda`, `e9c4f0fbe`, `8c1bb5f6d`, `92df783c4`, `b32871dd8`, `a75412f1d`): every control that is disabled is dimmed by `var(--op-disabled)` (.4) and by nothing else. `--op-disabled` itself is unchanged. New test `ui/shell/src/disabledOpacity.test.ts` (5 tests). Order: the six conversion commits first, the test in the last two (the earlier commits leave every suite green; the test did not exist yet). The red evidence was captured before any conversion (`$P1/t8-red.txt`).

**Test rules.** CSS (kit and shell, comments stripped, packs skipped by path `shell/frame/frames/`): a rule is a disabled rule when its selector, with every `:not(...)` group removed (`:not(:disabled)` names the enabled state), matches `/:disabled|\[disabled|\[aria-disabled|\[data-disabled|\.disabled(?![\w-])|\.is-disabled(?![\w-])|\.is-unavailable(?![\w-])|\.ed-num\.off(?![\w-])/`; its `opacity` must be `var(--op-disabled)` or an undim value (`1`, `initial`, `unset`, `revert`: `.th-use:disabled { opacity: 1 }` is the "this is the current theme" look, and `.mini-lr:disabled { opacity: initial }` is the forced-colours reset; neither dims). Class names beyond the brief's: `.disabled` (`.mini-check.disabled`), `.is-disabled` (`.mk-effort`), `[data-disabled]` (chip, onboarding engine card), plus two classes that mean disabled under another name, found by reading the lab and `tsx` class expressions: `.is-unavailable` (`m.disabled && "is-unavailable"`, tactile.tsx) and `.ed-num.off` (`disabled ? " off"`, layoutEdit Inspector.tsx; `.off` alone is too generic so the pair is matched). Inline (kit and shell `.tsx`, tests and packs skipped): an `opacity:` expression that mentions disabled in any case (`props.disabled`, `o.disabled`, `isDisabled`, `fooDisabled`) must contain `var(--op-disabled)`, and a line that sets `disabled` may not give an `opacity:` a decimal. Regexes: `INLINE = /opacity\s*:\s*([^,}\n]*)/g` per line, then `/disabled/i` on the expression, else `/disabled/i` on the line plus `/(?<![\w.])0?\.\d+/` on the expression. `KEEPS` stays empty (nothing found that is not a control). The scanners are themselves tested on in-memory CSS and tsx (a wrong value in each selector form, in `@media`, in a list, the token, `:not(:disabled)`, undim values, a pack path).

**Red (Step 2), before any conversion:** 2 failed, 3 passed. CSS list (31 rules): `kit/controls.css` `.inp:disabled` .55, `.mini-color:disabled` .45, `.mini-num-steps button:disabled` .35, `.mini-range:disabled` .45; `kit/flow.css` `.code-cell:disabled` .55; `kit/tactile.css` `.mk-effort.is-disabled` .5, `.mk-swap-ib:disabled` .4; `kit/tokens.css` `.btn:disabled` .45, `.ib.mini-ib:disabled` .4, `.mi:disabled` .4, `.mini-listbox:disabled` .55; `shell/frame/AutoLook.css` `.al-btn:disabled` .45, `.al-ic:disabled` .35; `browserBand.css` `.bb-btn:disabled` .35; `layoutEdit/layoutEdit.css` `.ed-btn:disabled` .45, `.ed-ib:disabled` .35; `layoutPicker.css` `.lp-preset:disabled` .35, `.lp-savebtn:disabled` .45; `materialTray.css` `.mt-apply .qs-btn:disabled` .45; `quickStyle.css` `.qs-look-b:disabled` .45, `.qs-preset:disabled` .35; `shareLayout.css` `.sl-btn:disabled` .45; `sidebar/lanes.css` `.rm-lane-head .rm-ghost:disabled` .45; `sidebar/thread.css` `.th-app .sb-ib:disabled` .5; `topbarActions.css` `.tb-act:disabled` .5; `pages/island/island.css` `.isl-btn:disabled` 0.5; `pages/menubar/menubar.css` `.mb-req-acts .btn:disabled` 0.5; `pages/onboarding/onboarding.css` `.onb-check input:disabled ~ *` .6, `.onb-engine[aria-disabled="true"]` 0.55; `styles.css` `.onb-app[aria-disabled="true"]` .7, `.tb-layouts .ib:disabled` .35. Inline list (3): `kit/components.tsx:227` (Field input, 0.55), `shell/pages/library/InstallFlow.tsx:101` (disabled scope option, 0.55), `shell/pages/settings/LiquidGlass.tsx:88` (fieldset, 0.5). Added after the first green run (both found by reading the lab, then the test was widened and went red again, 1 failed): `kit/tactile.css` `.mk-effort-model.is-unavailable` .55 and `shell/frame/layoutEdit/layoutEdit.css` `.ed-num.off` .45. Total 36 sites converted. Green: 5 of 5.

**Not converted, kept as is:** `.th-use:disabled { opacity: 1 }` and `.mini-lr:disabled { opacity: initial }` (undim, above). `engine.tsx:190` `opacity: grey ? 0.62 : 1` is a tile icon on an unavailable engine, not a control, and the matrix test pins that the card is not dimmed as a whole; not flagged by the test (no "disabled" in it). `Island.tsx:65` stale title (0.6), `.ed-*`, `focusDim`, `.sb-pending`, `.zoom-pending`, `paneMark` dim, `.mini-approval ... [aria-busy]` are not disabled controls. Rules that already read the token: `.mini-switch:disabled`, `.mini-check.disabled`, chip, link button, list row, toolbar button, approval card verbs, cable port, cue sheet (3), island controls, `.pub-card`.

**Pack sites left alone (Task 11 follow-up):** `ui/shell/src/frame/frames/poster/poster.css:184` (`.po-ib, .po-x, .po-lbtn`), `:190` (`.po-band .bb-btn`), `:239` (`.bb-left, .bb-right button`), all `.5`; `ui/shell/src/frame/frames/sheet/sheet.css:82` (`.mt-key`, `.32`). Outside the reach (`apps/*`): 25 single-line CSS rules with a disabled selector and a decimal opacity in `apps/*/src/**/*.css` (rough grep count), none in `packages/`; counted, not edited.

**Nesting.** Looked at every disabled container that holds a control: `LiquidGlass.tsx` fieldset (opacity now `var(--op-disabled)`) holds the Segmented buttons, which have no disabled opacity rule, so one level (the fieldset). `InstallFlow` option wrapper dims a `Radio` that has no `disabled` prop: one level. Other `<fieldset disabled>` (AppSettings, onboarding x2) carry no opacity. `.mk-effort.is-disabled` (the whole model and effort group, .4) could hold a `.mk-effort-model.is-unavailable`, which was .5 x .55 before and would now be .16: `.mk-effort.is-disabled .mk-effort-model.is-unavailable { opacity: 1 }` added in tactile.css, so the group is the one level. `.mini-num-steps button:disabled` inside `.mini-num`: the wrapper is not dimmed, the input and the steps each dim once. Lab check below shows effective opacity 0.4 for every disabled element, with exactly one dimmed level (the file input and the checkbox native input are `opacity: 0` visually-hidden, not dimmed).

**Hover and press that do not exclude disabled (for Task 11, not fixed here).** Rules with `:hover` or `:active` and no `:not(:disabled)` or disabled exclusion in the same selector, for a control this task touched (a disabled override elsewhere may neutralise some; not checked one by one): `.ib:hover` (tokens.css), `.mini-tb-btn.ib:hover` and its `[data-kind]` forms (toolbar.css), `.mk-swap-ib:active` reduced forms (tactile.css, they only set `transform: none`, harmless), `.lp-savebtn:hover` (layoutPicker.css), `.qs-btn:hover` (quickStyle.css), `.rm-ghost:hover` (rooms.css), `.isl-btn:hover` (island.css), `.onb-check:hover`, `.onb-app:hover` (onboarding / styles.css), `.sb-ib:hover`, `.sb-foot .ib:hover` (sidebar.css), `.topband .ib:is(:hover, [data-active])` (styles.css). The date/time picker indicators are native.

**Pinned tests.** None pinned a value I changed: `switch.test.tsx` and `checkRadio.test.tsx` assert `var(--op-disabled)` already; `contrastMatrix.test.ts` and `packTextContrast.test.ts` do not compute contrast from a disabled opacity (the only opacity lines are the engine card not being dimmed and `.mi-k` having none). Outside the kit and shell: grep of `apps/*/test`, `sdk/js/test`, `tools/*.test.mjs` for `opacity` near `disabled` and for the changed selectors: no hits. No assertion changed anywhere. No contrast failure, so the Step 4 stop rule did not trigger and no open question.

**Gate.**
- `pnpm typecheck` exit 0. `pnpm --filter @mini/kit test`: 63 files, 1083 pass. `pnpm --filter @mini/shell test`: 8902 pass, 12 skipped, 2 failed: the baseline `handshake.ui.test.ts` and `importOrder.ui.test.ts` (timeout under load; re-run alone 3 of 3 pass). `pnpm lint`: only the four baseline counts (10664, 604, 243, clippy 1). `pnpm lint:style`: names only `apps/agent/src/ui/look.css`. Outside tests: dashboard 28, terminal 12, agent bot-studio 37, sdk/js 41, `node --test tools/...` exit 0. `test:browser` not run (no browser on this machine).
- Host rebuilt (`$P1/build-t8b.log`), gate host restarted (PID in `$P1/host-gate.pid`, HTTP 200 on 7431). The first gate attempt ran on a binary from before the last commit and was killed and discarded; the numbers below are from the final binary. Compare against `$P1/gate-out-t7r1` and `$P1/gate-out-phone-t7r1` (`$P1/cmp-t8.txt`, `$P1/cmp-phone-t8.txt`, per-state diffs with `$P1/t8-diff.mjs`). Desktop: dark S2 8 -> 8, S3 172 -> 174, 128 -> 128; light S2 9 -> 9, S3 173 -> 171, 129 -> 129. The +2 is the first unstable signature only (the `actions/invoke` 404 pair: `app-dashboard` gained one pair in both cells, dark `palette-none` lost its pair and `palette-scopes` gained one, light `palette-scopes` lost its pair); no contrast, text-covered or target count moved. Phone: light S2 14 -> 14, S3 8 -> 4 (`palette-empty` lost the 404 pair); dark S2 16 -> 16, S3 8 -> 8, with two NEW SIGNATURE lines that are the third unstable signature (Dashboard header `text-covered`, `section.pane>...` prefix instead of `div.panes[role=group]>section.pane>...`, in the same four dialog states, same count). So 3 compare "regressions" printed, all named, none real. New baselines for the next task: `$P1/gate-out-t8`, `$P1/gate-out-phone-t8`.

**Lab** (`http://127.0.0.1:5183/lab/kit/index.html`, light and dark identical, computed opacity of one disabled example per kind; `$P1/t8-lab.mjs`, output `$P1/t8-lab.txt`):

| Control | Old | New | Levels |
| --- | --- | --- | --- |
| button (`.btn`, all four kinds) | .45 | 0.4 | 1 |
| icon button (`.ib.mini-ib`) | .4 | 0.4 | 1 |
| input, textarea, raw select (`.inp`) | .55 | 0.4 | 1 |
| listbox (`.mini-listbox`) | .55 | 0.4 | 1 |
| switch (`.mini-switch`) | .4 | 0.4 | 1 |
| checkbox (`.mini-check.disabled`) | .4 | 0.4 | 1 |
| radio (`.mini-radio.disabled`, injected, the kit Radio has no disabled prop) | .4 | 0.4 | 1 |
| chip (`[data-disabled]`, injected, the lab shows no disabled chip) | .4 | 0.4 | 1 |
| segmented | no disabled state, no rule | n/a | n/a |
| select (`select.inp`) | .55 | 0.4 | 1 |
| range, colour, code cell, date, time | .45, .45, .55, .55, .55 | 0.4 | 1 |
| model/effort group (`.mk-effort.is-disabled`), models inside | .5 | 0.4 on the group, 1 on children (0.4 effective) | 1 |
| unavailable model (`.is-unavailable`) | .55 | 0.4 | 1 |
| link button | .4 | 0.4 | 1 |
| menu item (`.mi`) | .4 | 0.4 | 1 |

**Host look** (shots host, 7432, PID 69696, rebuilt binary, stopped afterwards; `$P1/t8-host.mjs` lists the disabled controls per Settings page, `$P1/t8-shot.mjs` takes the pictures). Real disabled controls found, effective opacity 0.4 on one level in light and dark: Settings > General (two switches, the "3 panes" top bar icon button), Settings > Appearance (the Look fieldset with Classic and Liquid Glass, old .5, because Liquid Glass is unsupported in headless Chromium; "Reset all" `.btn`, old .45), Settings > Engine (a switch), Settings > Privacy ("Forget" `.btn.ghost` and "Save" `.btn.primary`, old .45). Pictures in `docs/superpowers/specs/shots/main-theme-p1/task-8/` (4 PNG, 2x): `host-look-setting-light.png`, `host-look-setting-dark.png`, `host-privacy-forget-light.png`, `host-privacy-forget-dark.png`. What I see: the Classic/Liquid Glass segmented control reads as a pair of options in a track and clearly not live (labels are faint grey, no hover); the "Forget" button keeps its trash icon and label and reads as a button that is off. In dark both are readable. In light, "Liquid Glass" (old .5, now .4) is the faintest text I looked at: still legible at 2x, but light grey on near white; the owner may want to look at it at 1x on a real display. Nothing else got hard to read.

Left for Task 11: pack sites above; the hover or press candidates above; `.ed-num` is `.off` not `:disabled`, so its inner input is not natively disabled (cursor and focus still work, pre-existing); `Radio` has no `disabled` prop (the install flow dims a wrapper instead).

## Task 9: radius grammar

What changed (commits `42c50e6c2` kit, `50b557111` shell plus the test): eight rules with a literal radius now read their kind's token, and `ui/shell/src/radiusGrammar.test.ts` (new, 17 tests) pins the grammar. Nothing already on a token changed. No transition, colour or size was touched.

**Final table (the test's `GRAMMAR`, one row per rule):**

| File | Selector | Token | Before | Result |
| --- | --- | --- | --- | --- |
| kit/tokens.css:364 | `.btn` | `--r-md` | 7px | converted |
| kit/tokens.css:369 | `.btn.lg` | `--r-md` | token | already on it |
| kit/tokens.css:374 | `.inp` | `--r-md` | token | already on it (Field, TextArea, `select.inp` use it) |
| shell/sidebar.css:91 | `.search-pill` | `--r-md` | 9px | converted (in sidebar.css, not styles.css) |
| shell/sidebar.css:117 | `.sb-item` | `--r-md` | 7px | converted |
| shell/sidebar.css:127 | `.sb-r` (the button inside the item) | `--r-md` | 7px | converted |
| shell/sidebar.css:442 | `.sb-lay` (saved layout row) | `--r-md` | 7px | converted |
| shell/sidebar.css:445 | `.sb-lay-go` (its button) | `--r-md` | 7px | converted |
| shell/sidebar.css:304 | `.sb-allapps` | `--r-md` | token | already on it |
| shell/styles.css:420 | `.set-layout > nav .row` (settings nav row) | `--r-md` | 7px | converted |
| shell/styles.css:234 | `.pal-item` (palette row) | `--r-md` | token | already on it |
| kit/widgets.css:92 | `.wv-row` | `--r-md` | 9px | converted |
| shell/sidebar.css:98 | `.sb-pin` | `--r-lg` | token | already on it |
| shell/sidebar.css:109 | `.app-btn.sb-pin` (the app button as a tile) | `--r-lg` | token | already on it |
| kit/tokens.css:591 | `.mi` (menu row) | `--r-xs` | token | already on it |

8 converted, 7 already on the token. The test also asserts that `Toggle` in components.tsx has no numeric `borderRadius` (passes from the start, it is a guard; Task 3 moved the switch to classes) and that its scanner reads a literal, a token and a missing selector.

**Red then green.** Red (`$P1/t9-red.txt`, before any CSS change): 8 failed, 9 passed. Failed: `.btn` ("expected [ '7px' ] to deeply equal [ 'var(--r-md)' ]"), `.search-pill` 9px, `.sb-item` 7px, `.sb-r` 7px, `.sb-lay` 7px, `.sb-lay-go` 7px, `.set-layout > nav .row` 7px, `.wv-row` 9px. Passed: the seven token rows, the Toggle guard and the scanner test. Green after the change: 17 of 17. A selector that is not found fails with `no rule "<sel>" with a border-radius in <file>`. Commit order: the kit commit (`.btn`, `.wv-row`) is green without the test; the test arrived in the shell commit with the rest.

**Rules of a listed kind on a different token (left alone, for the owner):**
- `.app-btn` (sidebar.css:106) is `--r-md`; the brief's table names "app button" as a tile at `--r-lg`. Only `.app-btn.sb-pin` (the pinned tile form) is at `--r-lg`. The plain `.app-btn` is the rail / strip button. Per ruling 2 it was not moved. Owner: decide if the plain app button is a tile (`--r-lg`) or a button (`--r-md`).
- `.btn.sm` `--r-sm`, `.btn.mini-linkbtn` `--r-xs` (parts/linkButton.css:7), `.ib`, `.chip`, `.mk-swap-ib` `--r-sm` (icon buttons and chips stay on `--r-sm` by the rule).
- `.row` (kit base, tokens.css:359) `--r-sm`; `.set-hit` `--r-sm`; `.pal-item.pal-reel-card` `--r-lg` (palette/reel.css:100, a card variant); `.sb-loose` `--r-md` (a header, not a row).
- Inputs: `.inp` is on `--r-md` (a row above). `.mini-color` is `--r-md`; `.mini-listbox` and `select.inp` take `.inp`. No input has a literal. Nothing "on a token, unchanged per D6" besides these.

**Judgement calls (literal, not changed, for Task 11 or the owner):** `.acct-btn` (sidebar.css:225, 7px, the account button in the footer): a button inside the sidebar, not in the brief's research list for item 1; left. `.sidebar .sb-inbox-open` (sidebar.css:359, 9px) and `.sb-inbox-row` (frame/sidebar/inbox-sites.css:6, 9px): inbox rows, same family as `.sb-pilerow` (named in ruling 3); left.

**Related radii (ruling 5):** no `::before`/`::after`, focus ring, hover fill or child repeats the old literal on `.btn`, `.sb-item`, `.sb-r`, `.sb-lay`, `.sb-lay-go`, `.search-pill`, `.wv-row`, the settings nav row or the pin: the washes and fills are `background`/`box-shadow` on the same element. The only pseudo-elements on those selectors are the 1 px drop line (`.sb-item[data-drop]::before/::after`, radius 1px, a line not a corner) and the selection bar (sidebar.css:469, 2 px wide, 1px). Nothing moved with them. `.sb-r` sits flush inside `.sb-item` and both are now 8px (before both 7px), so they stay concentric.

**Variants (check 2):** a scan of every CSS file in ui/kit/src and ui/shell/src (frames included) for any rule whose selector mentions these classes and has a `border-radius` found no `[data-density]`, `[data-pointer]`, `[data-material]`, platform, forced-colours or later rule that sets another literal. The rail form `.sidebar.rail .app-btn` (sidebar.css:285, 9px) is the only variant; ruling 3 names rail buttons as not moved, and its base `.app-btn` is on a different token anyway. Not moved.

**Pack overrides:** none. No frame stylesheet under `ui/shell/src/frame/frames/` and no built-in `theme.json` style names `.btn`, `.search-pill`, `.sb-item`, `.sb-r`, `.sb-lay`, `.app-btn`, `.pal-item`, `.wv-row`, `.sb-pin` or the settings nav row with a radius.

**Per built-in pack** (`theme.radius`; `--r-md` = 8 x factor, `--r-lg` = 10 x factor, rounded to .01 px; "before" is the old fixed literal, so before for a button was 7px in every pack; the tile was already `--r-lg` and is unchanged; rows were 7px, the search field and widget row 9px):

| Pack | Factor | Button before | Button after (`--r-md`) | Tile before = after (`--r-lg`) | Search / widget row before -> after |
| --- | --- | --- | --- | --- | --- |
| classic (default) | 1 | 7px | 8px | 10px | 9px -> 8px |
| dial | .85 | 7px | 6.8px | 8.5px | 9px -> 6.8px |
| matte | 1.5 | 7px | 12px | 15px | 9px -> 12px |
| night | 1 | 7px | 8px | 10px | 9px -> 8px |
| pearl | 1.35 | 7px | 10.8px | 13.5px | 9px -> 10.8px |
| pencil | .35 | 7px | 2.8px | 3.5px | 9px -> 2.8px |
| poster | 0 | 7px | 0px | 0px | 9px -> 0px |
| shapes | 1.5 | 7px | 12px | 15px | 9px -> 12px |
| spine | .5 | 7px | 4px | 5px | 9px -> 4px |
| tint | 1 | 7px | 8px | 10px | 9px -> 8px |

Poster's buttons, rows and search field go square (they were 7 to 9px); that is the pack's own scale, as intended.

**Nested corners (ruling 4):** `.wv-row` (8px) in `.wg-glass` (`--wg-radius-pane` 15px): inset about 6px at the sides (pane padding `--sp-3` 12px less the row's -6px margin), concentric radius would be 9px, so the row is 1px tighter (it was exactly 9px). `.sb-item` and `.search-pill` (8px) in the sidebar: the docked sidebar has no radius; in the sheet form (14px) the row is inset 8px, concentric would be 6px, so 2px rounder than concentric. `.sb-r` (8px) in `.sb-item` (8px), gap 0. Settings nav row in a square nav: no outer radius. `.btn` sits in many containers (cards `--r-xl` and others); not enumerated here.

**Other literal radii (for Task 11):** replaced in fix round 1 by a per-file count, see "Task 9, fix round 1" below.

**Pinned tests changed:** none. `scales.test.ts`, `density.test.ts`, `tokens.test.ts`, `themePack.test.ts` and the frame and pack tests all pass unchanged. **Outside pins:** grep of `apps/*/test`, `sdk/js/test`, `tools/*.test.mjs` for these selectors near `radius`: only `tools/lint-style.test.mjs` and `tools/tokenize-style.test.mjs` mention `border-radius`, on made-up strings. Nothing under `apps/` changed.

**lint-style baseline lowered (`tools/lint-style-baseline.json`, radius only):** `ui/kit/src/widgets.css` 4 -> 3, `ui/shell/src/sidebar.css` 15 -> 10, `ui/shell/src/styles.css` 4 -> 3. `tokens.css` has no entry. The tool would also offer `ui/kit/src/components.tsx` color 15 -> 12, radius 3 -> 2, shadow 5 -> 2: those fell in earlier tasks (not this one), so they are left for whoever locks the gain in.

**Gate.** `pnpm typecheck` exit 0. Kit: 63 files, 1083 pass. Shell: 8920 pass, 12 skipped, 1 failed (baseline `handshake.ui.test.ts`; `importOrder.ui.test.ts` passed in the full run). `pnpm lint`: the four baseline counts only (10664, 604, 243, clippy 1). `pnpm lint:style`: names only `apps/agent/src/ui/look.css`. Outside tests: dashboard 28, terminal 12, agent bot-studio 37, sdk/js 41, `node --test` tools exit 0. `test:browser`: not run, cannot run on this machine. The reduced-motion guards, `pressScale.test.ts` and `disabledOpacity.test.ts` are in the shell run and pass with unchanged allowlists.

**Visual gate** (host rebuilt with `scripts/build.sh --debug`, `$P1/build-t9.log`, gate host restarted on 7431, HTTP 200; runs `$P1/gate-out-t9`, `$P1/gate-out-phone-t9`; compare `$P1/cmp-t9.txt`, `$P1/cmp-phone-t9.txt`, per-state diff `$P1/t9-diff.txt`). Against `gate-out-t8` / `gate-out-phone-t8`:
- Desktop dark: S2 8 -> 8, S3 174 -> 168, 128 -> 128 states. Desktop light: S2 9 -> 9, S3 171 -> 173, 129 -> 129; printed `COUNT UP: S3 171 -> 173`, 1 regression line.
- Phone dark: S2 16 -> 16, S3 8 -> 8, 51 -> 51 (clean). Phone light: S2 14 -> 14, S3 4 -> 8, 51 -> 51; printed `COUNT UP: S3 4 -> 8` and `NEW SIGNATURE: console-http | # POST http://host/api/v#/actions/invoke`.
- Per-state diff of the error and warning lines (S2, S3; script `$P1/t9r1-diff.mjs`): every differing line is the first unstable signature (the `actions/invoke` 404 `console-http` and `console-error` pair moving between states): desktop light `app-dashboard` -1 pair, `palette-scopes` +1 pair; desktop dark `app-dashboard` -1 pair, `palette-scopes` -1 pair; phone light `palette-empty` +1 pair. No contrast, text-covered or clipping line changed and none is unreached. The info lines (not counted by `compare.mjs`; `$P1/t9-info-diff.txt`, gate-out-t8 against gate-out-t9) did move, and that was not said before: desktop light and dark: `hairline-fractional` on `table.tbl>tbody>tr>td` (activity table cells swap order; settings-diagnostics timing text `# ms avg`), desktop light `target-under-32` on `select.inp` in `activity` (the select's option text reorders, same element); phone: `target-under-32` on the pane header `button.ib.mini-ib` (`Pop out`, `View options`) in `onboarding`, `relay`, `library-search-empty`, `settings-notifications`, where only the selector prefix flips between `section.pane>...` and `div.panes[role=group]>section.pane>...` (the third unstable signature), plus phone light `requests` (`hairline-fractional` on a `mini-spin` progressbar 1 -> 0 and `target-under-32` on the `mini-seg` tabs `Waiting` and `Decided` 0 -> 1, a loading-timing difference). None of these elements is one that Task 9 converted (`.ib`, `.mini-ib`, `.mini-seg` buttons, `.mini-spin` and table cells keep their radius; `select.inp` was already on `--r-md`). So 3 regression lines printed, none real.

**Lab** (`$P1/t9-lab.mjs`, light and dark identical, computed `border-radius`): `.btn` 8px (92 on the page; `.btn.lg` 8px, `.btn.sm` 6px, unchanged), `input.inp` and `select.inp` 8px, `.wv-row` 8px, `.mi` 4px.

**Host look** (shots host 7432, rebuilt binary, PID 58514, stopped afterwards; `$P1/t9-host.mjs`, output `$P1/t9-host-main.txt`). Computed `border-radius`, main theme, identical in light and dark:

| Element | Before (old CSS) | After (computed) |
| --- | --- | --- |
| search field `.search-pill` | 9px | 8px |
| sidebar item `.sb-item` (two rows injected, see below) | 7px | 8px |
| settings nav row | 7px | 8px |
| palette row `.pal-item` | 8px | 8px (already on the token) |
| sidebar pin `.sb-pin` / `.app-btn.sb-pin` | 10px | 10px (already on the token) |
| `.btn` (Settings page) | 7px | 8px |

This profile has no activity, so the Day list is empty and no real `.sb-item` exists; two rows with the real markup (`.sb-item > .sb-r`, rows.tsx) were added to the page in the test browser to read and photograph them. The plain `.app-btn` is not on screen in the docked sidebar (it is the rail form), so it was not read; its rule is `--r-md` (left alone, above).

Packs, switched per throw-away browser context with `localStorage["mini.themePack"] = JSON.stringify("pearl" | "dial")` (the gate's way); nothing was saved to the host profile, and a fresh context afterwards reads `data-theme-pack` null, `mini.themePack` null, `--r-md` 8px (reset confirmed). The Pearl (island) and Dial frames draw no `.sidebar` (`toggleSidebar` returns true but no `.sidebar` appears), so the sidebar, pin and search-field rules cannot be seen there; the settings nav row, `.btn` and palette row can:

| Pack | `--r-md` / `--r-lg` | settings nav row | `.btn` | palette row |
| --- | --- | --- | --- | --- |
| main (classic) | 8px / 10px | 8px | 8px | 8px |
| Pearl | 10.8px / 13.5px | 10.8px | 10.8px | 10.8px |
| Dial | 6.8px / 8.5px | 6.8px | 6.8px | 6.8px |

Screenshots in `docs/superpowers/specs/shots/main-theme-p1/task-9/` (6 PNG, 2x for the main ones): `host-sidebar-light.png`, `host-sidebar-dark.png` (search field, the Notes / Dashboard / Files pins, the All apps row, two rows; the second hovered), `host-palette-light.png`, `host-palette-dark.png` (a palette row highlighted), and `host-pearl-settings.png`, `host-dial-settings.png` (Settings, nav row hovered, in place of a sidebar shot the frames cannot draw). What I see: in the main theme the search field, the item rows and the pin tiles read as one family (8px fields and rows, 10px tiles, concentric to each other); the selected row's rim and the hover fill follow the row's corner with nothing poking out; the highlighted palette row's blue fill has the same 8px corner as its icon tile neighbours and sits inside the list with a visible gap. Pearl's nav rows and search box are visibly rounder and Dial's tighter, and both still look like themselves (Pearl pale with the island pill on top, Dial with its orange accent line and flat pill bar).

**Baselines (ruling 7):** the gate has no stored image baselines, so `$P1/gate-out-t9` and `$P1/gate-out-phone-t9` become the baseline for the next task.

Left for Task 11: the literal list above; `.app-btn` token decision; the 7px buttons in other frame stylesheets; the `components.tsx` lint-style numbers above.


### Task 9, fix round 1

**F1: the rail app button is a tile.** `.sidebar.rail .app-btn` (sidebar.css:285, the 44x36 pinned-app button of the collapsed rail) was `9px`, now `var(--r-lg)`. The rail's pressed / current rule on the next line sets only `background` and `box-shadow`; no `::before` / `::after` or focus ring on a rail button copies the 9px (the only pseudo-elements that touch `.app-btn` are the `.dot::after` presence ring, `--r-round`, and the working mark under `.app-wrap`, 1px, a line). Plain `.app-btn` (sidebar.css:106, 28px icon button) stays on `--r-md`: it was already on a token, and D6's rule "anything already on a token stays" governs over the table row. It stays in the "left on a different token" list above. GRAMMAR row added: `shell/sidebar.css .sidebar.rail .app-btn --r-lg`.

**F2: every candidate, read in its rule and where it is used.** All 12 named candidates were converted (3 inputs, 5 buttons, 4 sidebar items), plus `.sl-opt` found in the same file: 13 converted, none of the named ones left. The other literals in those files that were left are listed below the table.

| Candidate | File:line | What it is | Old | Result |
| --- | --- | --- | --- | --- |
| `.lp-input` | frame/layoutPicker.css:56 | text input (layout name, rename) | 7px | `--r-md` |
| `.lp-savebtn` | frame/layoutPicker.css:62 | button (Save layout, Rename) | 7px | `--r-md` |
| `.al-in` | frame/AutoLook.css:28 | input and select of the rule editor | 7px | `--r-md` |
| `.al-btn` | frame/AutoLook.css:19 | button (Add, Save, Cancel, Resume) | 7px | `--r-md` |
| `.sl-btn` | frame/shareLayout.css:15 | button (also on Cairn and DeskTape buttons and one select) | 7px | `--r-md` |
| `.sl-opt` | frame/shareLayout.css:9 | selectable radio row in a list (other literal in the file, classified: row) | 7px | `--r-md` |
| `.qs-input` | frame/quickStyle.css:45 | text input (Look name) | 7px | `--r-md` |
| `.qs-btn` | frame/quickStyle.css:100 | button (also reused by MaterialTray as `.qs-btn.mt-btn`; `.mt-set .mt-btn` sets `--r-sm` and still wins there, unchanged) | 7px | `--r-md` |
| `.ed-btn` | frame/layoutEdit/layoutEdit.css:106 | plain button of the editor chrome | 7px | `--r-md` |
| `.sb-pilerow` | sidebar.css:189 | selectable row button in the Stacks list | 9px | `--r-md` |
| `.acct-btn` | sidebar.css:225 | footer account button | 7px | `--r-md` |
| `.sidebar .sb-inbox-open` | sidebar.css:359 | the button that fills an inbox row | 9px | `--r-md` |
| `.sb-inbox-row` | frame/sidebar/inbox-sites.css:6 | selectable row in the inbox list | 9px | `--r-md` |

(13 rows: the 12 named candidates and `.sl-opt`; the rail button is F1.) The inbox row and its open button moved together (both 9px before, both 8px now, still concentric).

Literals in the opened files, classified and left (for Task 11): sidebar.css `.sb-now .ln` 1px (line), `.app-btn .cnt` 7px (count badge), `.upd-tip` 7px (tooltip), `.sb-grip::after` 1px (handle), the 1px drop and selection lines, the working mark 1px (mark); quickStyle.css `.qs-wire` 7px (preview thumbnail), `.qs-w-pane` 3px (preview detail); layoutPicker, AutoLook, shareLayout, inbox-sites: nothing else with a px literal. layoutEdit.css: only `.ed-btn` converted; `.ed-ib` (icon button, `--r-sm` family), `.ed-scopebar button` and `.ed-scope` (segment / scope buttons of the editor), `.ed-ghostrow`, `.ed-tag`, `.ed-hnd`, `.cb` and the rest are editor chrome. 21 `border-radius: Npx` literals are left in that file (was 22).

Variants: a scan of every CSS file in kit and shell for any rule that names one of these classes with a `border-radius` found none besides the base rules above (no density, pointer, material, platform, rail or phone variant, no pack stylesheet). No test or outside test pins any of these radii (grep of `apps/*/test`, `sdk/js/test`, `tools/*.test.mjs`, kit and shell tests). Pinned tests changed: none.

**Task 11 per-file count** of literal `border-radius: Npx` lines left in `ui/kit/src` and `ui/shell/src` CSS outside `frame/frames/` (85 lines in 20 files; the command, run from the worktree root):

```sh
grep -rcE "border-radius: *[0-9.]+px" ui/kit/src ui/shell/src --include='*.css' --exclude-dir=frames --exclude-dir=node_modules | grep -v ":0$" | sort -t: -k2 -nr
```

`ui/shell/src/frame/layoutEdit/layoutEdit.css` 21, `ui/kit/src/tokens.css` 13, `frame/widgetView.css` 7, `sidebar.css` 6, `pages/island/island.css` 6, `frame/magnet.css` 6, `styles.css` 3, `frame/sidebar/rooms.css` 3, `frame/launcher.css` 3, `ui/kit/src/widgets.css` 3, `ui/kit/src/controls.css` 3, `frame/quickStyle.css` 2, `ui/kit/src/tactile.css` 2, and one each in `pages/onboarding/onboarding.css`, `frame/sidebarStatus.css`, `frame/sidebar/thread.css`, `frame/palette.css`, `frame/lasso.css`, `frame/intents.css`, `frame/browserBand.css`. Named items the first list missed: `.bb-seg` (frame/browserBand.css:89, 7px, segment buttons), `.rsw-row` (frame/magnet.css:60, 9px, a row), `.lc-ico` (frame/launcher.css:41, 9px, and the pinned variant at :22, 13px; a 32/48px icon tile), and the inline `borderRadius: 9` in `pages/map/index.tsx:108` (a card). The `components.tsx` inline radii and the `frames/` stylesheets are not in this count.

**lint-style (radius, lowered by hand to what the tool reports, none raised):** `frame/AutoLook.css` 2 -> 0, `frame/layoutPicker.css` 2 -> 0, `frame/shareLayout.css` 2 -> 0, `frame/sidebar/inbox-sites.css` 1 -> 0 (the radius entry removed), `frame/quickStyle.css` 4 -> 2, `sidebar.css` 10 -> 6, `frame/layoutEdit/layoutEdit.css` 22 -> 21. `components.tsx` is still offered lower (color, radius, shadow, from earlier tasks) and left. `pnpm lint:style` names only `apps/agent/src/ui/look.css`.

**Gate.** `pnpm typecheck` 0; kit 63 files, 1083 pass; shell 8934 pass, 12 skipped, 1 failed (baseline `handshake.ui.test.ts`); `pnpm lint` only the four baseline counts; outside tests 28, 12, 37, 41 and `node --test` exit 0; `test:browser` not run (cannot here). The grammar test is now 31 tests (29 grammar rows, Toggle guard, scanner). Visual gate (host rebuilt, `$P1/build-t9r1.log`, gate host restarted, HTTP 200; `$P1/gate-out-t9r1`, `$P1/gate-out-phone-t9r1` against `gate-out-t9`, `gate-out-phone-t9`): phone `no regressions` (dark 16 / 8, light 14 / 8). Desktop light 9 / 173 -> 9 / 169 (clean); desktop dark 8 / 168 -> 8 / 172 `COUNT UP: S3 168 -> 172`, one regression line. Per-state diff (`$P1/t9r1-diff.txt`): only `palette-scopes` 0 -> 2 `console-http` `# POST http://host/api/v#/actions/invoke` and 0 -> 2 `console-error` `Failed to load resource ... (Not Found)`, the first unstable signature (light shows the same pair 2 -> 0 in the same state). Info lines (`$P1/t9r1-info-diff.txt`): only the `activity` table cell `hairline-fractional` text swap in desktop dark; none on a converted element. The baseline for the next task is `gate-out-t9r1` and `gate-out-phone-t9r1`.

**Host look** (shots host 7432, rebuilt binary, stopped afterwards; `$P1/t9r1-host.mjs`, `$P1/t9r1-host-probe.txt`). Computed `border-radius`, light and dark identical: collapsed rail `.sidebar.rail .app-btn` 10px (four buttons, 44x36; before 9px); expanded `.app-btn.sb-pin` and `.sb-pin` 10px; `.acct-btn` 8px (was 7px); `.lp-input` and `.lp-savebtn` in the layout picker 8px (was 7px); `.qs-btn` in the Look panel 8px (was 7px); search field 8px. Auto look: `.al-btn` and `.al-in` are not rendered until Auto is switched on and the switch was not found on the page, so they were not read (the rules are pinned by the test). The picker's inbox rows, stack rows and share dialog were not opened either. Screenshots (4 PNG) in `docs/superpowers/specs/shots/main-theme-p1/task-9/`: `r1-rail-light.png`, `r1-rail-dark.png` (the 68px rail: the Notes, Dashboard (selected) and Files tiles are the same 10px rounded squares as the pins of the expanded sidebar, with the same selected rim and fill), `r1-layoutpicker-light.png` (the name field and Save layout / Save as recipe buttons share one 8px corner family with the Open a layout file chip above), `r1-quickstyle-light.png` (Edit layout, Reset appearance, All settings buttons at 8px sit with the segmented controls above). Note: hovering a rail button expands the rail, so the rail shots are taken without a hover.

## Task 10: kit tooltip for icon-only controls

**Built.** `ui/kit/src/tooltip.tsx` and `tooltip.css`: `useTooltip({ label, shortcut?, disabled? })`, `setTooltipMode`, `setTooltipObstacles`, `TOOLTIP_REST_MS` 500, `TOOLTIP_SKIP_MS` 300, all exported from the kit index. `IconButton` gains `shortcut` and spreads the hook's anchor and renders its tip. The shell calls `installTooltips(isDesktop())` (`ui/shell/src/state/tooltipSetup.ts`, called from `main.tsx` beside `installViewport`). The lab has a `kit-tooltip` section. Reused from the pop-up code: `Portal` and `overlayHost()` (the tooltip is drawn in `#mini-overlay-root`, so nothing new hosts it), `Popover`'s clamp (`Math.max(8, Math.min(x, innerWidth - w - 8))`, 8 px from the edges), the `.kbd` keycap, `formatShortcut` and `shortcutTitle`, `--raised`, `--hair`, `--pop-shadow`, `--r-sm`, `--fs-sm`, `--dur-fast`.

**Rulings as applied.**
- R1, no occlusion hold: the tooltip never imports or calls anything from the occlusion state (a source-level test pins it). No platform split.
- R2, obstacles: when a tooltip is about to open it is placed (flip included, in a layout effect before paint); if the placed box meets an obstacle rect the kit tooltip is dropped for that hover or focus and the anchor gets `title` = label plus shortcut (`shortcutTitle`), no `aria-describedby`; the title goes on leave, blur, Escape, press. The getter runs once per opening, never on a timer or on pointer move (test counts calls). The shell passes the `iframe[data-native]` client rects only inside the desktop window (`isDesktop()`); elsewhere `null`. There were already four private copies of that query (`Overlays`, `TideLine`, `DeskTab`, `SeamMark`) in other shapes (window rects, boxes); none returned DOMRects in viewport space, so `nativePageRects` is a fifth, small one. Folding the others into it touches four more files: Task 11.
- R3, default mode `"native"` (title, no kit tooltip). The shell switches to `"kit"` in `installTooltips`, called once from `bootShell()` in `main.tsx`. The lab sets `"kit"` for itself. Apps keep `title`. Result: no existing test changed (0).
- R4, audit: no entry. `popups.audit.test.ts` walks `ui/shell/src` only, so it never sees `ui/kit/src/tooltip.css`; adding a key would only fake coverage. The "tooltip never holds occlusion, over a native page it hands over to the title" claim is pinned by `tooltip.test.tsx` ("the tooltip module never imports or calls the occlusion state", the four obstacle tests) and `tooltipSetup.ui.test.ts` ("desktop: a tooltip that would land on a native page becomes the OS title"). The audit file is unchanged.
- R5, stacking: `.mini-tooltip { z-index: 100 }` beside `.mini-menu` in `tokens.css`, no new token. Layers read there and in the shell: dialogs 40/41, palette 60/61, menus and collab pop-overs 70, toasts 80, Circle it's prompt 85, Glide 86, the remote hand 95, lock screen 1000. 100 puts it above every pop-up an icon button can sit in (menus, toasts, prompts), and below the lock screen, which has no icon buttons (the tooltip should never draw over it). The lightbox (3000) and `.upd-tip` (2000) hold no `IconButton`.
- R6, tests: see below.

**Controller points.** Escape: a window capture listener only watches, never stops (test: the document listener still gets it, `defaultPrevented` false). A control with `aria-expanded="true"`, or just pressed (pointer down, or Enter/Space), shows none until the pointer leaves and returns (or focus leaves). Focus that returns to a trigger after its menu closes by pointer does not match `:focus-visible`, so no reopen (test stubs `:focus-visible`). One tooltip module-wide; timers cleared on unmount (test: `vi.getTimerCount() === 0`). No tooltip for touch. Forced colours: `.mini-tooltip` joins the `.mini-menu` border list in `tokens.css`; increased contrast changes only `--hair`/`--muted`, which the tooltip reads; reduced transparency: the surface is `--raised`, no material, no blur, so it is already opaque (tests pin both). The shell's getter is cheap (one `querySelectorAll` and N `getBoundingClientRect`).

**Tests.** Red first: `tooltip.test.tsx` failed at collection with `ENOENT ... ui/kit/src/tooltip.tsx` (module not found; 0 tests ran), and `tooltip.default.test.tsx` failed (title lacked the shortcut: IconButton had no `shortcut` yet). Green: 29 kit tests (28 in `tooltip.test.tsx` covering the brief's list, R6, the controller points, placement 6 px / flip / 8 px clamp and the source and CSS checks, plus 1 in `tooltip.default.test.tsx` for the default mode, a separate file so no test sets a mode first) and 3 shell tests (`tooltipSetup.ui.test.ts`). Kit 63 files 1083 -> 65 files 1112 passed. Shell 8934 -> 8937 passed, 12 skipped, 1 failed (baseline `handshake.ui.test.ts`). Existing tests changed: 0. `a11y.test.tsx` unchanged and green. Tooltip CSS: opacity transition `--dur-fast` and `transition: none` in both reduced forms (opacity is not a "moving" property for the kit guard, so no allowlist was needed; kitMotion, shellMotion, pressScale, disabledOpacity, radiusGrammar, washes and rowStates guards all green, allowlists unchanged).

**Gate.** `pnpm typecheck` 0. `pnpm lint`: only the four baseline counts (10664, 604, 243, clippy 1). `pnpm lint:style`: only `apps/agent/src/ui/look.css`. Outside tests: 28, 12, 37, 41, `node --test` exit 0. `test:browser` not run (cannot here). Visual gate (host rebuilt `$P1/build-t10.log`, gate host restarted, HTTP 200; `$P1/cmp-t10.txt`, `$P1/cmp-phone-t10.txt`) against `gate-out-t9r1` and `gate-out-phone-t9r1`: desktop `no regressions` (dark S2 8 -> 8, S3 172 -> 168, 128 -> 128; light S2 9 -> 9, S3 169 -> 169, 129 -> 129; the only per-state difference is dark `palette-scopes` -4 S3, the 404 pair moving). Phone: light S2 14 -> 14, S3 8 -> 8, 51 -> 51; dark S2 16 -> 16, S3 8 -> 8, 51 -> 51, and two NEW SIGNATURE lines (`text-covered` on `div.panes[role=group]>section.pane>div.phead>span.app "Dashboard"` and `span.ttl "Overview"`): the third unstable signature. The same five dark states (`dialog-activity`, `-all-apps`, `-quick-style`, `-save-layout`, `-shortcuts`) carry the same text-covered counts (3, 4, 2, 1, 2) with the same elements in both runs; only the printed prefix differs. No gate record mentions a tooltip (the gate's hovers did not leave a kit tooltip in a captured state: none in either run), so there is no tooltip-caused text-covered, overlap or contrast line.

**Lab look** (`$P1/t10-lab2.mjs`, real mouse, Chromium, 1200x900, light and dark; `$P1/t10-lab2.json`). Delay pointerenter to tooltip in the DOM: 506.5 and 505.2 ms (light, dark), 518 and 510.6 on the first runs; the 500 ms rest plus one frame of input latency. Gap anchor to tooltip: 6.00 px (after switching the placement to `getBoundingClientRect`; `offsetHeight` rounded it to 5.8). Centre offset -0.01 px. Keycap: `kbd` holds the formatted shortcut (⌘K, ⌘,). `aria-describedby` equals the tooltip id; no `title`; `aria-label` unchanged. Closed by leave, pointer down (and `aria-describedby` cleared) and Escape. Skip: moving from Add to Settings inside 300 ms opened Settings within 1 ms of the enter event, one tooltip in the DOM; after waiting past 300 ms it took 515 to 517 ms again. Keyboard: focus-visible focus opened it 1.0 to 1.1 ms after focus, with label and keycap; Tab to the next button showed that one; Escape and blur closed it. Edges (button moved to the window edges): bottom edge flips above with a 6.00 px gap; left and right edges clamp to 8.0 px. Fade under `data-motion="full"`: opacity 0 on the first frame, 0.75 at 46 ms, 0.94 at 63 ms, 1.0 at 113 ms. Under `reduced`: opacity 1 on the first frame, `transition-duration` 0s. Under `off`: 1 on the first frame, 0.001 s. Note: the lab page sets `data-motion="reduced"` itself, so the script set the attribute by hand. In the lab Escape is taken at document capture by the gallery's live `Popover`'s manager (`defaultPrevented`), not by the tooltip, which saw it unprevented on the window; bubbling to a document listener is covered by the unit test. The lab's overlay root is the containing block of fixed children (gallery.css), so the live tooltip needs the page unscrolled; the section is placed near the top for that reason. Shots: `docs/superpowers/specs/shots/main-theme-p1/task-10/tooltip-light.png`, `tooltip-dark.png`.

**Host look** (shots host 7432, rebuilt binary, PID 5647, stopped afterwards; gate host 7431 and lab 5183 left running). In the real shell, in Light and Dark: 0 of 8 visible `button.mini-ib` carry a `title`. Hover (900 ms) on "Hide sidebar" (top band): the button has no `title`, `aria-describedby` = the tooltip's id, the tooltip is inside `#mini-overlay-root`, gap 6, right below the button over the pane content. "Settings" (sidebar footer, y 865): flips above, gap 6. "Open agent panel" (top band, right edge): box ends 8 px from the window edge. After the pointer leaves, `#mini-overlay-root` has 0 children and no `[role=tooltip]` remains. Shots: `host-tooltip-topband-light.png`, `host-tooltip-topband-dark.png`, `host-tooltip-sidebar-light.png`, `host-tooltip-edge-light.png`. What the images show: the tooltip is readable (ink on `--raised`, hair ring), centred under its button, flipped above for the footer button, not clipped at the window edge, and reads as the same family as the kit's menus (same radius family, ring and shadow).

**Not confirmed here (covered by tests only).** The headless host has no native web views, so the obstacle fallback cannot be seen. Tests cover it (kit obstacle tests; `tooltipSetup.ui.test.ts`). Owner's steps for the desktop build, on macOS, Windows and Linux: open a browser pane under the top band; rest the pointer 0.5 s on a top-band icon button whose tooltip would land on the page (for example "Hide sidebar" or "Open agent panel" with the page beneath). Expect the system tooltip (OS-drawn, label and shortcut as text) instead of the kit one, and no flicker or picture swap of the page. Then rest on a button whose tooltip does not touch a page (sidebar footer with the pane elsewhere): expect the kit tooltip. Then press Tab to a top-band button over the page: expect no kit tooltip and (on macOS) no OS tooltip either, since the OS does not show titles on keyboard focus; this is the known cost of R2 and is worth the owner's judgement.

**For Task 11.** About 239 `<button>` tags with `title=` in 82 files under `ui/shell/src` and `ui/kit/src` (single-line pattern, approximate), 42 of them with class `ib` in 24 files, are not `IconButton` and still use the OS title: for example `TopBand.tsx` (Controls, the pane-count buttons with `formatShortcut` in the title text, Edit layout), `ToolbarButton` and `IconSwapButton` in the kit (the lab shows `title="Add"` toolbar buttons), pane headers. They should move to `useTooltip` (or `IconButton`) and pass the shortcut as `shortcut` so it renders as keycaps. 52 `<IconButton` uses in `ui/shell/src` (kit mode on) pass no `shortcut` yet. Fold the four `iframe[data-native]` queries into `nativePageRects`. Apps (separate bundles) stay on `title` until each calls `setTooltipMode("kit")`. Behaviour added beyond the brief, for review: Enter and Space close the tooltip and keep it closed until blur (a pressed control shows none); Preact leaves an empty `title=""` after a title is removed, so the hook drops it.
