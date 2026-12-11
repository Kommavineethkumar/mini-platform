# Main theme P1 (controls respond): notes

Branch `feat/main-theme-refinement`, worktree `mini-platform-main-theme`, baseline taken at `cf240aab0` (before any P1 code change). Date 2026-12-11.

## Baseline failures

Run on the untouched branch after `pnpm install` and `scripts/build.sh --debug`. Logs: `/private/tmp/claude-502/-Users-vineeth-14679-t-Documents-Vinny-projects-mini-platform/f432747a-c18d-40bd-beee-6e782545a689/scratchpad/p1/*.log`.

| Command | Result | First failing line |
| --- | --- | --- |
| `pnpm typecheck` | pass (exit 0) | none |
| `pnpm lint` | FAIL (exit 1) | `lint-ratchet: FAIL, counts rose or new rules appeared:` then `biome:lint/style/noNonNullAssertion: baseline 10628, now 10664`, `biome:lint/style/useTemplate: baseline 602, now 604`, `biome:lint/suspicious/useIterableCallbackReturn: baseline 242, now 243`, `clippy:clippy::chars_next_cmp: baseline 0, now 1` |
| `pnpm lint:style` | FAIL (exit 1) | `lint-style: FAIL, hard-coded style values rose above the baseline`; only file named is `apps/agent/src/ui/look.css` (color 0 to 16, radius 0 to 1, spacing 0 to 1, shadow 0 to 1, zIndex 0 to 2). The research claim is CONFIRMED. |
| `pnpm --filter @mini/kit test` | pass: 58 files, 1003 tests | none |
| `pnpm --filter @mini/shell test` | FAIL (exit 1): 1 failed, 8881 passed, 12 skipped (743 files, 1 failed) | `FAIL  src/frame/handshake.ui.test.ts > a pop-out window's app frame > warm handoffs (state/popHandoff.ts) > refuses a handoff it cannot save, and posts nothing for it` then `AssertionError: expected true to be false` at `handshake.ui.test.ts:440`. Re-run alone: same failure, so it is deterministic. |

Also seen, not failures: the shell test log prints many `AggregateError ... ECONNREFUSED 127.0.0.1:3000` lines (tests that try a host that is not there); the run still counts them as passing.

Every later task: a failure is new only if it is not in this table. The lint ratchet counts are compared by number: `lint` may not exceed the "now" values above (Rust is not edited, so the clippy count must stay 1).

## Research files

`docs/design/design-system/research/main-theme/` holds synthesis.md, mini-controls.md, mini-tokens.md, mini-motion.md, mini-chrome.md, mini-guardrails.md, mini-live.md (all seven present, non-empty). The source folder named in the task (session scratchpad `out/`) no longer exists, so a byte comparison (`cmp`) against the source could not be done; the copies were made by an earlier worker and are taken as is.

## Host

- URL: http://127.0.0.1:7431 (HTTP 200). Port was free.
- Profile: `/private/tmp/claude-502/-Users-vineeth-14679-t-Documents-Vinny-projects-mini-platform/f432747a-c18d-40bd-beee-6e782545a689/scratchpad/p1-profile`  (`runtime.json` there has the port and tokens; shell token at `/api/v1/dev/shell-token`).
- Binary: `target/debug/mini`, built with `scripts/build.sh --debug` (3m52s for the Rust part; whole script about 4 min).
- Start (from the worktree root):
  `nohup target/debug/mini serve --dev --port 7431 --profile "/private/tmp/claude-502/-Users-vineeth-14679-t-Documents-Vinny-projects-mini-platform/f432747a-c18d-40bd-beee-6e782545a689/scratchpad/p1-profile" > /private/tmp/claude-502/-Users-vineeth-14679-t-Documents-Vinny-projects-mini-platform/f432747a-c18d-40bd-beee-6e782545a689/scratchpad/p1/host.log 2>&1 &`
- Stop: `kill $(cat /private/tmp/claude-502/-Users-vineeth-14679-t-Documents-Vinny-projects-mini-platform/f432747a-c18d-40bd-beee-6e782545a689/scratchpad/p1/host.pid)`  (PID at the time of writing: 41716)
- Rebuild the UI into the host after a UI change: `scripts/build.sh --debug` (it runs `pnpm build` then cargo; the UI is embedded in the binary), then stop and start the host.
- The fresh profile has no apps installed. To get panes with running apps, three were installed through the API: `node /private/tmp/claude-502/-Users-vineeth-14679-t-Documents-Vinny-projects-mini-platform/f432747a-c18d-40bd-beee-6e782545a689/scratchpad/p1/install.mjs /private/tmp/claude-502/-Users-vineeth-14679-t-Documents-Vinny-projects-mini-platform/f432747a-c18d-40bd-beee-6e782545a689/scratchpad/p1-profile/runtime.json dev.mini.notes dev.mini.files dev.mini.dashboard`.
- Screenshots (light and dark, two panes, Files/Dashboard on the left and Notes on the right, no "could not start" text on the page): `docs/superpowers/specs/shots/main-theme-p1/task-01/frame-light.png`, `frame-dark.png`. Script: `/private/tmp/claude-502/-Users-vineeth-14679-t-Documents-Vinny-projects-mini-platform/f432747a-c18d-40bd-beee-6e782545a689/scratchpad/p1/shots.mjs`.
- Observed in the host: the sidebar shows "This Mac connecting..." (host reachable, the local environment row never settles in a headless browser). In the light shot the left pane (Dashboard) shows a banner "Dashboard ran into a problem ... Reload"; the dark shot's Files pane is healthy. Not investigated; look at it only if a later task touches it.

## Lab (kit gallery)

- URL: http://127.0.0.1:5183/lab/kit/index.html?theme=light (also `?theme=dark`); motion lab `/lab/motion/index.html?motion=reduced` and `?motion=off`. HTTP 200 on the kit URL.
- Start (from `ui/shell`): `nohup node node_modules/vite/bin/vite.js --port 5183 --strictPort --host 127.0.0.1 > /private/tmp/claude-502/-Users-vineeth-14679-t-Documents-Vinny-projects-mini-platform/f432747a-c18d-40bd-beee-6e782545a689/scratchpad/p1/lab.log 2>&1 &`
- Stop: `kill $(cat /private/tmp/claude-502/-Users-vineeth-14679-t-Documents-Vinny-projects-mini-platform/f432747a-c18d-40bd-beee-6e782545a689/scratchpad/p1/lab.pid)`  (PID at the time of writing: 42108)

## Visual gate

`tools/visual-gate/README.md` named in the plan does not exist. The commands below come from the header of `tools/visual-gate/run.mjs` and `report.mjs`.

What the gate is: it walks a matrix of (pack, scheme, size) cells against the running host and runs invariant checks at every state (contrast, text covered, hit target under 24 px, console errors, scroll cuts, leakage). It writes one JSON record and one PNG per state. It does NOT compare against stored baseline images, so there is no "list changed states" or "regenerate baselines" command. "Before" is a run of the same command on the previous commit into a different `--out`; comparing is done by diffing the violation counts and signatures (`peek.mjs`, `report.mjs`) and by looking at the PNGs.

Environment this machine needs:
- The default engine is WebKit and Playwright's WebKit is not installed; Chrome is not installed either. Use the Chromium headless shell that is installed:
  `export CHROME_PATH=/Users/vineeth-14679-t/Library/Caches/ms-playwright/chromium_headless_shell-1254/chrome-headless-shell-mac-arm64/chrome-headless-shell`
  and pass `--engine chromium`. (`tools/chrome-path.mjs` points at `/Applications/Google Chrome.app`, which is absent, so the variable is needed.)
- Use `--rt` and `--out` so the gate does not fall back to its `/tmp/claude-502/gate/...` defaults.

Commands (from the worktree root; `P1=/private/tmp/claude-502/-Users-vineeth-14679-t-Documents-Vinny-projects-mini-platform/f432747a-c18d-40bd-beee-6e782545a689/scratchpad/p1`):

```sh
# size of the full pass: 80 cells, 4301 base states
node tools/visual-gate/run.mjs --pass default-grid --engine chromium --rt /private/tmp/claude-502/-Users-vineeth-14679-t-Documents-Vinny-projects-mini-platform/f432747a-c18d-40bd-beee-6e782545a689/scratchpad/p1-profile/runtime.json --out $P1/gate-out --plan
# the baseline slice used here (classic, light and dark, 1440x900): 2 cells, 125 base states, about 13 minutes
node tools/visual-gate/run.mjs --pass default-grid --engine chromium --rt /private/tmp/claude-502/-Users-vineeth-14679-t-Documents-Vinny-projects-mini-platform/f432747a-c18d-40bd-beee-6e782545a689/scratchpad/p1-profile/runtime.json --out $P1/gate-out --pack classic --scheme light,dark --size 1440x900
# phone-size slice (hover rules in Tasks 3 to 6)
node tools/visual-gate/run.mjs --pass default-grid --engine chromium --rt /private/tmp/claude-502/-Users-vineeth-14679-t-Documents-Vinny-projects-mini-platform/f432747a-c18d-40bd-beee-6e782545a689/scratchpad/p1-profile/runtime.json --out $P1/gate-out-after --pack classic --scheme light,dark --size 390x800
# summarise one run / one state file
node tools/visual-gate/report.mjs --out $P1/gate-out/default-grid/chromium --report $P1/REPORT.md
node tools/visual-gate/peek.mjs <dir>/<state>.json --max 30
# other filters: --pack --scheme --size --config --surface <regex>; --shard k/n; --fresh redoes finished states (a state whose JSON exists is skipped)
```

A "regenerate baselines" step is therefore: run the same command with a new `--out` and keep that folder as the new reference.

Baseline result (classic light and dark at 1440x900, host from Step 4, unchanged code; records in `/private/tmp/claude-502/-Users-vineeth-14679-t-Documents-Vinny-projects-mini-platform/f432747a-c18d-40bd-beee-6e782545a689/scratchpad/p1/gate-out/default-grid/chromium`; the run exits 0 either way): 267 state records, 22 not reached (all "n/a" for this frame or a locator timeout in the palette scopes), and these violations (info excluded): S2 83, S3 351. By rule: target-under-24 300, text-covered 81, scroll-cut-no-affordance 17, console-http 16, console-error 16, contrast-text 2, overlay-mid-transform 2. Later tasks compare their run of the same slice to these counts. Note the apps used by the app-* states are not installed in this profile ("That app is not available in this workspace"), so those states are weaker than on a real profile.

## Browser suites (`test:browser`)

Not run in this task. Command: `pnpm --filter @mini/shell test:browser` (runs `node ../../apps/editor/test/run-browser.mjs` with 24 `*.browser.mjs` files listed in `ui/shell/package.json`). The root `pnpm test:browser` runs it for every workspace package. They drive Chrome, so set `CHROME_PATH` as above first. Add `CHROME_PATH` only for your shell; do not edit the script.

## Generated side effect

`packages/catalog.json` was already modified before this task (versions and hashes). It is written by `tools/pack-apps.mjs` (called from `pnpm build` / `tools/build-js.mjs`). It did not change during my `scripts/build.sh --debug` run. Do not commit it; do not revert it.

## Task 2: reduced-motion guard covers kit parts and shell CSS

What changed (test files only, nothing ships to the host): `ui/kit/src/kitMotion.scan.ts` (new; `readCssTree`, `movingSelectors`, `missingReduced`, the logic moved unchanged from `kitMotion.test.ts`), `ui/kit/src/kitMotion.test.ts` (reads the whole kit tree; the four existing `it` blocks keep their assertions and still scan the top-level sheets; two new tree-wide `it` blocks with an empty `KNOWN_GAPS`, plus "the scan reaches parts/"), `ui/shell/src/shellMotion.test.ts` (new; scans `ui/shell/src`, `KNOWN_GAPS` per form, 52 `own` and 54 `system`, every entry marked `follow-up`).

Findings: `parts/` has 11 stylesheets and no moving transition today, so the kit allowlist is empty. The shell has 78 moving selectors; 52 lack the `own` form and 54 lack the `system` form (the 2 extra: `frame/commons.css: .cm-card`, `frame/remoteHand.css: .rhand`, `styles.css: .island.rest .rest-label`). No Task 3 to 10 file touches these rules, so none is tied to a later task.

Gate: kit 58 files, 1006 tests pass. Shell 8883 pass, 1 baseline failure (`handshake.ui.test.ts`), plus `importOrder.ui.test.ts` timed out at 120 s inside the full run and passed alone in 31 s (load flake, not in the baseline, not related). `pnpm typecheck` exit 0. `pnpm lint` and `pnpm lint:style` fail with exactly the baseline counts. Step 3, 4 (gallery), 5 and 6: no UI change in this task; not run.
