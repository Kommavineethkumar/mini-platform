# Release Hardening, Phase 3 (first wave): Green Gate and Blockers — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `bash tools/gate.sh` exits 0 on macOS, and every item classed as a blocker in `docs/release/open-items.md` or the prompt audits is fixed or removed from the user's reach, each with a script that proves it.

**Architecture:** One task per failure. Every task starts by reproducing the failure with the recorded command, finds the cause before changing anything, fixes the product (or the test, when the test is what is wrong, with the reason recorded), and ends by moving its script into the gate or its row in `EVIDENCE.md` to `verified`/`fixed`. No task weakens an assertion to get a pass.

**Tech Stack:** Rust workspace (cargo, toolchain pinned in `rust-toolchain.toml`), pnpm workspace (TypeScript, Vitest), Playwright-driven e2e scripts in `tools/e2e/` run against the real binary, `tools/gate.sh`.

**Spec:** `docs/superpowers/specs/2026-11-23-release-hardening-design.md`. Inputs: `docs/release/open-items.md`, `docs/release/EVIDENCE.md`, `docs/release/baseline-2026-11-23.md`, `docs/release/prompts/audit-a.md`, `audit-b.md`, `audit-c.md`.

## Global Constraints

- Work only in the worktree `/Users/vineeth-14679/Documents/Vinny/projects/mini-platform-worktrees/release-hardening`. Never read or write the main checkout at `.../projects/mini-platform`: another person has live uncommitted edits there in `apps/agent/src/core`, `apps/agent/src/ui/run`, `crates/mini-host/src/{acp_turn,dispatch,env}.rs`, `crates/mini-host/tests/host.rs`, `crates/mini-caps`, `crates/mini-contract`. Avoid editing those same files; if a fix needs one of them, stop and report it.
- At most five files changed per task. If the fix needs more, stop and report before going further.
- Cause before fix: the report states the cause with the evidence for it (log line, code path, a failing test written first). "Probably" is reported as a guess, not a cause.
- A failing test or check is never weakened, skipped or deleted to get a pass. If the test itself is wrong, the report shows why the product behaviour is correct and what the test now asserts.
- Proof is a scripted run. A fixed e2e script moves from "Not in the gate yet" into the list in `tools/e2e/gate-list.txt` only after it passes twice in a row against the real binary.
- Builds use `CARGO_TARGET_DIR` under the session scratchpad and `~/.cargo/bin` on PATH; e2e runs use a disposable profile and `--binary <target>/debug/mini`. Nothing writes to `/tmp` directly or to the real `~/Library/Application Support/Mini`.
- Before finishing a task: `pnpm typecheck`, `pnpm lint`, the affected package's tests, and for Rust changes `cargo test -p <crate> --locked` and `cargo clippy` through `pnpm lint`. Lint baselines may only go down; if a fix lowers a count, run `node tools/lint-ratchet.mjs --update` and commit the baseline.
- No push, tag, publish or deploy. No new dependencies without saying so in the report.
- After each fix, update the matching rows in `docs/release/open-items.md` (strike the item with the commit) and `docs/release/EVIDENCE.md` (status and script). These two files do not count toward the five-file limit.

## Review Focus

- A fix that makes the script pass by changing the script's selector or timeout while the user-visible behaviour is still broken: the reviewer checks the product diff explains the pass.
- Editor save: saving while a second edit is in flight, and saving a file changed on disk since it was opened, must not lose either text silently.
- Uninstall: an app with two terminal sessions and an in-flight worker call must have none of them alive afterwards, and a neighbouring app's sessions must survive.
- A hidden feature must be unreachable by every path (nav, deep link, command palette, direct route), not only missing from the menu.
- Timing fixes for the unstable tests must remove the race, not lengthen a wait; each is re-run 20 times.

## Tasks

### Task 1: Widget manifest tests in System Monitor and Vault

**Files:** `apps/sysmon/test/manifest.test.ts`, `apps/sysmon/manifest.json`, `apps/vault/test/widgets.test.ts`, `apps/vault/manifest.json` (modify whichever side is wrong).

- [ ] Step 1: Reproduce: `pnpm --filter ./apps/sysmon test` and `pnpm --filter ./apps/vault test`. Expected: the two failures named in `open-items.md`.
- [ ] Step 2: For each, use `git log -p` on the manifest and the test to find which changed last and what the commit intended. Decide which side is right. For Vault, the property that matters is that the secret widget is glance-only, needs only the vault capability and appears in no placement where its content could show outside the vault's lock; state plainly whether the extra placement exposes anything.
- [ ] Step 3: Fix the wrong side. If the manifest is right, the test is updated to assert the full intended placement list exactly (not a looser match).
- [ ] Step 4: Run both test suites. Expected: pass. Run `bash tools/gate.sh --fast`. Expected: the `test` step passes or fails only on an item owned by Task 3.
- [ ] Step 5: Commit. Classify the Vault item in `open-items.md` as "privacy leak: yes/no" with the evidence.

### Task 2: RUSTSEC-2026-0592 in `url`

**Files:** `Cargo.lock` (and `Cargo.toml` only if a version floor is needed).

- [ ] Step 1: Reproduce: `cargo deny check advisories`. Expected: FAILED on `url 2.5.8`.
- [ ] Step 2: `cargo update -p url` to the lowest version the advisory lists as patched. If a dependency pins `url` below it, report which and stop.
- [ ] Step 3: `cargo deny check` passes all four checks; `cargo build --workspace --locked`; `cargo test --workspace --locked`. Expected: same pass counts as the baseline JSON (1973 passed) or more.
- [ ] Step 4: Say whether Mini ever calls `Url::origin()` on a URL a page or a teammate controls (grep for `.origin()` in `crates/`), so the release notes can say whether users were exposed.
- [ ] Step 5: Commit. Remove the advisory from `open-items.md`.

### Task 3: Three tests that failed once

**Files:** `crates/mini-host/tests/engines.rs`, `apps/recipes/test/zones-focus-bots.test.ts`, `apps/agent/test/bot-work.test.ts`, plus the product file behind each only if the race is in the product.

- [ ] Step 1: Run each test 20 times in a loop, alone and then with the rest of its suite, recording pass/fail counts. `history_reports_navigation_and_noop`: `cargo test -p mini-host --test engines history_reports_navigation_and_noop --locked`. Recipes: `pnpm --filter ./apps/recipes exec vitest run test/zones-focus-bots.test.ts`. Agent: `pnpm --filter ./apps/agent exec vitest run test/bot-work.test.ts`.
- [ ] Step 2: For each, name the race from the code: what two things are unordered, and whether a user could hit the same ordering in the product (then it is a product bug and is fixed there) or only the test can (then the test waits on the real event instead of time).
- [ ] Step 3: Fix. No retries, no longer sleeps.
- [ ] Step 4: Re-run the 20-times loops. Expected: 20 of 20 each, alone and in-suite.
- [ ] Step 5: Commit. If a test could not be made to fail in 40 runs, leave it unchanged, say so, and keep it in `open-items.md` as "not reproduced".

### Task 4: Uninstall stops everything the app started

**Files:** `crates/mini-host/src/apps.rs` (`uninstall`, line 1039; `stop_app`, line 1094), `crates/mini-host/src/service.rs` (`stop_app`, line 179) if needed, a Rust test under `crates/mini-host/tests/`, `tools/e2e/app-release.e2e.mjs`.

- [ ] Step 1: Write a failing Rust test `uninstall_stops_terminal_sessions_and_worker_calls`: install a fixture app, start two terminal sessions and one long worker call for it and one session for a second app, uninstall the first; assert its sessions and call are gone and the second app's session is alive. Run it. Expected: FAIL.
- [ ] Step 2: Make `uninstall` stop the app's owned work (terminal PTYs, running worker calls, pending UI calls, background helpers) before removing files, using the existing `stop_app` path. If stopping fails, uninstall reports the error and does not leave a half-removed app.
- [ ] Step 3: Run the test. Expected: PASS. Run `cargo test -p mini-host --locked`.
- [ ] Step 4: In `app-release.e2e.mjs`, turn the `[owned-work]` GAP line into a check that the PTY is gone after uninstall. Run the script twice. Expected: all checks pass, 2 GAP lines left.
- [ ] Step 5: Commit. Update the `gate-list.txt` note on app-release to "2 known gaps".

### Task 5: Editor save

**Files:** found by the investigation; expected under `apps/editor/src/` and `tools/e2e/editor.e2e.mjs`.

- [ ] Step 1: Reproduce: `node tools/e2e/editor.e2e.mjs --binary <mini>`. Expected: 8 FAIL lines, first "editing marks tab dirty; Ctrl+S saves".
- [ ] Step 2: Find out whether the save itself fails (the file on disk lacks the edit when a person presses Cmd/Ctrl+S in the running app) or the script fails to type into the editor. Settle it with evidence from the app (the save call and what reaches the host), not from the script alone. Also account for the log saying "9 failed" with 8 FAIL lines and the 400 "Failed to load resource" console error before it.
- [ ] Step 3: Decide whether the other seven failures follow from the first or are separate; list each with its cause.
- [ ] Step 4: Fix. If the product was losing the edit, add a unit test in `apps/editor/test/` for the save path that fails before the fix, and cover the two Review Focus cases (second edit in flight; file changed on disk).
- [ ] Step 5: Run the script twice. Expected: 14 of 14 both times. Move `editor.e2e.mjs` into the gate list. Commit.

### Task 6: Terminal

**Files:** found by the investigation; expected under `apps/terminal/src/`, `crates/mini-host/src/` (PTY service) and `tools/e2e/terminal.e2e.mjs`.

- [ ] Step 1: Reproduce: `node tools/e2e/terminal.e2e.mjs --binary <mini>`. Expected: 10 of 10 fail, first "auto-starts a first session".
- [ ] Step 2: Find out whether a person opening Terminal in the running app gets a working shell. Evidence: the session-start call, the host's PTY spawn, the first output frame. Name the first step that does not happen.
- [ ] Step 3: Fix it. If the app works and only the script's selector is stale, show a screenshot of the working session from the run and update the selector to the element a user sees.
- [ ] Step 4: Run the script twice. Expected: 10 of 10 both times. Then run `shell-focus.e2e.mjs` (it failed on a missing `dev.mini.terminal` frame) and record whether it now runs.
- [ ] Step 5: Move `terminal.e2e.mjs` into the gate list. Commit.

### Task 7: Hide Release readiness

**Files:** `apps/portal/src/perms.ts`, `apps/portal/src/sections/Releases.tsx` or the section registry that lists it, a test under `apps/portal/test/`.

- [ ] Step 1: Write a failing test: for each role (owner, admin, member, guest) the list of reachable Portal sections does not contain Release readiness, and navigating to its route directly renders the not-found state.
- [ ] Step 2: Remove it from reach behind one named constant (`RELEASE_READINESS_ENABLED = false`) used by both the nav list and the route, so turning it back on is one line. The server routes stay.
- [ ] Step 3: Tests pass; `pnpm --filter ./apps/portal test`.
- [ ] Step 4: In `EVIDENCE.md`, set the Release readiness rows to `hidden` naming this constant. Check `apps/checkin` (it mentions "Release readiness" in `manifest.json` and `App.tsx`): if it links to the hidden section, remove the link in the same way and say so.
- [ ] Step 5: Commit.

### Task 8: Capital and Focus scripts

**Files:** found by the investigation; `apps/capital/src/`, `apps/focus/src/`, `tools/e2e/capital.e2e.mjs`, `tools/e2e/focus.e2e.mjs`.

- [ ] Step 1: Reproduce both. Expected: Capital 1 of 5 fails ("renders weekly patterns", `1 closed hours`); Focus 2 of 3 fail (first: "Add a custom preset").
- [ ] Step 2: For each failing check, open the screen in the run and say what the user sees instead of the expected text: feature missing, text reworded, or data not loaded.
- [ ] Step 3: Fix the product when the feature is broken; update the script only when the wording changed deliberately (cite the commit).
- [ ] Step 4: Run each twice. Expected: all checks pass both times. Move both into the gate list.
- [ ] Step 5: Commit.

### Task 9: Collaboration: schedule catch-up and big move

**Files:** found by the investigation; `tools/e2e/collab.e2e.mjs`, the bot schedule code in `apps/agent` or `crates/mini-portal`, the Canvas sync code.

- [ ] Step 1: Reproduce `bot-schedule-catchup` with `node tools/e2e/collab.e2e.mjs --binary <mini> --only bot-schedule-catchup` (use the script's actual filter flag). Expected: fails with "the host has a portal account".
- [ ] Step 2: Say whether that message is a setup step the script skips or a product failure to register the host's account. Fix whichever it is.
- [ ] Step 3: Run `canvas-big-move` 20 times. For any failure, capture the commit list on B and say whether "14 of 13 commits" means one commit was applied twice to the document (data duplicated) or only counted twice. If applied twice, fix it in the sync code with a unit test that delivers the same commit twice and asserts the document is unchanged the second time.
- [ ] Step 4: Run the whole of `collab.e2e.mjs` twice with each app flag it needs. Expected: no FAIL lines. If inconclusive scenarios remain, list each with the reason.
- [ ] Step 5: Move `collab.e2e.mjs` into the gate list only if it has no FAIL and no inconclusive lines; otherwise leave it out and record what remains. Commit.

### Task 10: Full gate run and Phase 3 first-wave report

**Files:** `docs/release/phase-3-wave-1.md` (create), `docs/release/open-items.md`, `docs/release/EVIDENCE.md`.

- [ ] Step 1: Run `bash tools/gate.sh --e2e --binary <mini>` from a fresh build. Expected: exit 0, no DIRTIED block.
- [ ] Step 2: Write the report: gate result with step timings, each item from Tasks 1 to 9 with its cause, fix commit and proof, the new counts of `verified` / `fixed` / `hidden` / `unproven` / `blocked` rows, and what is still open.
- [ ] Step 3: Commit.

## Not in this wave

Later waves, each with its own plan: restart-and-reopen e2e script and Browser tab persistence (Prompt 2); Browser to Agent e2e and the private-state test (Prompt 3); host-version check and migration contract (Prompt 4); expired-invite, policies-on-join and onboarding-screen tests (Prompt 5); Portal view recording (Prompt 34); connect/link/disconnect for external review, or hiding it (Prompt 39); the 239 unproven rows, by area. Out of the beta and recorded as not shipped: kit rollouts and the rollout operator screen (29), run handoff (43), work orders (51), two-team approval (52), evidence grants (54), deliverables (55), and creating release decision records (60).
