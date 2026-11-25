# Release Hardening, Phases 3 and 4 (second wave): No Open Blockers, Pending Prompts Proven — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking. Each task is extracted and handed over alone, so each one repeats the setup and finish steps it needs.

**Goal:** Close Phase 3 and Phase 4 of the release-hardening spec.

- **Phase 3 exit:** no open blocker rows. This means:
  - every blocked row is fixed and proven, or hidden;
  - every `unproven` row in `docs/release/EVIDENCE.md` is decided: proven, hidden, or recorded as a known issue;
  - every intermittent gate failure with no established cause is either explained and fixed, or recorded as a bounded known issue backed by evidence;
  - the Portal live-refresh cost is measured, and fixed if real;
  - live refresh is proven beyond the Home screen.
- **Phase 4 exit:**
  - Prompts 2, 3, 4, 5, 32, 34 and 39 are each `verified` against their brief, with evidence.
  - Prompts 29, 43, 51, 52, 54, 55 and 60 are out of reach in the beta, recorded as not shipped, and proven unreachable by a test.

**Architecture:** There is one outcome per task. Tasks are ordered so that a later task never redoes an earlier one:

1. Data-loss and safety fixes come first (Tasks 1–4).
2. Then the intermittent failures (5–6).
3. Then Portal live refresh (7–8).
4. Then the Phase 4 prompts (9–18).
5. Then the remaining unproven rows, grouped by area (19–26).
6. The final gate and report come last (27).

Every task starts by establishing any fact this plan marks as not established. A task changes the product only after it has reproduced the problem or written a failing test.

**Tech Stack:**
- Rust workspace, with the toolchain pinned in `rust-toolchain.toml`.
- pnpm workspace (TypeScript, Vitest).
- Playwright e2e scripts in `tools/e2e/`, which drive the real `mini` binary through `tools/e2e/lib.mjs` (`startRealHost` at line 24, `setup` at line 75).
- `tools/gate.sh` (`--fast`, default, `--e2e --binary <path>`).

**Spec:** `docs/superpowers/specs/2026-11-23-release-hardening-design.md`. The relevant lines are:
- line 75: statuses;
- line 83: what counts as proof;
- line 85: blocker definition;
- line 93: the hiding rule;
- lines 104–105: Phase 3 and Phase 4.

**Inputs:**
- `docs/release/EVIDENCE.md`: 363 rows. Blocked 0, fixed 7, hidden 1, unproven 236, verified 119.
- `docs/release/open-items.md`
- `docs/release/phase-3-wave-1.md`
- `docs/release/prompts/audit-a.md`, `audit-b.md`, `audit-c.md`, `merge-audit-2026-11-22.md`
- the prompt briefs in `/Users/vineeth-14679/Documents/Vinny/projects/mini-platform/prompts/mini-platform-handoff.md`. These are read only and outside the worktree. Their lines:

  | Prompt | Lines |
  |---|---|
  | P2 | 20–25 |
  | P3 | 26–31 |
  | P4 | 32–37 |
  | P5 | 38–43 |
  | P32 | 239 |
  | P34 | 251 |
  | P39 | 281 |

## Global Constraints

**Where you work**
- Work only in the worktree `/Users/vineeth-14679/Documents/Vinny/projects/mini-platform-worktrees/release-hardening`, on branch `release-hardening`.
- Do not write to the main checkout at `/Users/vineeth-14679/Documents/Vinny/projects/mini-platform`. The only exceptions are the read-only reads named in a task: the prompt briefs, and `git -C <main> status --short`.
- Never push, merge, tag, publish or deploy. Commit locally, one or more commits per task, with messages that say what changed and why.

**Files you must not touch**
- Never stage `packages/catalog.json`. Every `pnpm build` rewrites it (`tools/pack-apps.mjs`). Stage paths by name (`git add <path>`); never use `git add -A` or `git add .`.
- Never stash, reset, check out over, or delete work you did not make in this task.
- Leave the untracked `prompts/` directory alone.

**Disk**
- `df` showed about **10 GB free** on 2026-11-24, not 16 GB.
- Use exactly one cargo target directory: `/private/tmp/claude-502/-Users-vineeth-14679-Documents-Vinny-projects-mini-platform/a1533843-cfd0-4799-88e2-e881e7ed1a7b/scratchpad/target`. This is the wave-1 target, about 34 GB. That it is the wave-1 target is inferred from its `debug/mini` binary, dated 2026-11-24 09:46.
- If that directory is gone, create it again at the same path. Do not make a second one.
- Make no extra clones or worktrees.
- Do not touch any other target directory. A 23 GB one belongs to a t3 worktree.
- If free space drops below 4 GB, run `cargo clean -p <crate>` for the crates you built, then stop and report.

**Processes**
- Clean up every test process you start: `mini serve`, Chrome or Chromium, `vite`, and Portal servers.
- Before you report, `pgrep -fl "mini serve|chrom|vite|mini-portal"` must show nothing you started.
- e2e scripts use a disposable profile (`lib.mjs` makes one with `mkdtemp`). Never use the real `~/Library/Application Support/Mini`.

**Scope and proof**
- Change at most five product or test files per task. The record files do not count:
  - `docs/release/EVIDENCE.md`
  - `docs/release/open-items.md`
  - `docs/release/wave-2-log.md`
  - `tools/e2e/gate-list.txt`
  - the lint baseline written by `node tools/lint-ratchet.mjs --update`

  If the work needs more files, stop after the first five, commit, and report what is left. The controller then adds a lettered follow-up task, such as 12a.
- Proof means a `tools/e2e` script that drives the real binary, or a Rust or vitest test that drives the real code path.
  - Reading source code is never proof.
  - A manual walk counts only where automation is shown to be impossible, such as an OS permission prompt. It must be recorded with a screenshot under `docs/release/evidence/` and the exact steps.
- Cause before fix. The report states the cause and the evidence for it. A guess is reported as a guess.
- Never weaken, skip or delete a failing test or assertion to get a pass. A timing fix removes the race; it does not lengthen a wait. Re-run it 20 times and record the count.
- A new or changed e2e script joins `tools/e2e/gate-list.txt` only after it passes twice in a row against the real binary.
- Lint baselines may only go down.

**Hiding**
- Hiding uses the existing policy and catalog mechanisms (spec line 93).
- The row says `hidden`, names the mechanism, and names the test that proves the feature is unreachable from every path: navigation, deep link, command palette and direct route.

**Status words in EVIDENCE.md**
- Use only `verified`, `fixed`, `hidden`, `blocked` and `unproven`.
- A row recorded as a known issue keeps `verified` or `fixed` for the part that is proven. Its note says `known issue:` and links the entry in `open-items.md`.

### Standard setup (every task starts with this)

```bash
cd /Users/vineeth-14679/Documents/Vinny/projects/mini-platform-worktrees/release-hardening
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_TARGET_DIR=/private/tmp/claude-502/-Users-vineeth-14679-Documents-Vinny-projects-mini-platform/a1533843-cfd0-4799-88e2-e881e7ed1a7b/scratchpad/target
export BIN="$CARGO_TARGET_DIR/debug/mini"
git status --short            # expect only " M packages/catalog.json" and "?? prompts/"
df -h . | tail -1             # stop if under 4 GB free
cargo build --locked -p mini && pnpm build
```

### Standard finish (every task ends with this)

1. Run the checks for what you changed:
   - TypeScript changes: `pnpm typecheck && pnpm lint`.
   - Rust changes: `pnpm lint` (this includes the clippy ratchet), then `cargo test -p <each crate changed> --locked`.
2. Always run `bash tools/gate.sh --fast`. It must exit 0. If it fails in a test you did not touch, re-run it once. Record both runs in the log and do not change that test.
3. For each e2e script you added or changed, run `node tools/e2e/<script> --binary "$BIN"` twice and record both results.
4. Kill your processes. `pgrep -fl "mini serve|chrom|vite|mini-portal"` must show none of yours.
5. Update the rows the task names in `docs/release/EVIDENCE.md`. Each row gets:
   - its status;
   - the script or test name;
   - the commit.

   In `docs/release/open-items.md`, strike any item you closed and add a reference to the commit.
6. Append `## Task N: <title>` to `docs/release/wave-2-log.md`. Create the file if it does not exist. The entry records:
   - the commits;
   - the files changed;
   - the cause found, with its evidence;
   - each command run and its result;
   - the rows changed (old status → new status);
   - what is left, if anything.
7. Stage by path, then commit. Never stage `packages/catalog.json`.

### Review Focus

- **A pass bought by the script, not the product.** For example, a changed selector, a longer timeout, or a looser assertion. The reviewer checks that the product diff explains the pass.
- **Hidden must mean unreachable** from navigation, deep link, command palette, direct HTTP route and SDK call, not just missing from a menu.
- **Owned-work changes** (Tasks 2–3). An upgraded, rolled-back, disabled or uninstalled app has no process, terminal or worker left. A neighbouring app's processes survive.
- **Silent data loss** (Task 1). A refused re-send must reach the user. A log line alone does not count.
- **Known issues must be bounded.** Each one states:
  - the observed rate, with its denominator;
  - the trigger;
  - the user-visible effect;
  - why it is not a blocker under spec line 85.

## Tasks

### Task 1: Collaboration restore never loses an edit silently

**Files:**
- `crates/mini-host/src/portal.rs`, function `epoch_changed` at line 1254 (comments at 1245–1248)
- `sdk/js/src/collab.ts`, function `recover`
- `sdk/js/test/collab-restore.test.ts`
- one Rust test file in `crates/mini-host/tests/`: add to `portal.rs`, or create `collab_restore.rs`

**Facts** (`docs/release/open-items.md` lines 32–37):
- The host reports `restored: true` in three cases:
  - on a first sign-in;
  - when an account is added back;
  - when the cursor carries no epoch.
- When `restored` is true, the SDK re-sends local edits.
- If the Portal refuses a re-send (400, 403, 409, 413 or 422), the edit is lost. The only traces are a console log and a `conflict` event.
- Under spec line 85, this is silent data loss, which makes it a blocker. open-items line 37 calls it "accepted for beta", which contradicts the spec. This task resolves that.

- [ ] **Step 1:** Run the setup.
- [ ] **Step 2:** Write the failing tests first.
  - A vitest test in `sdk/js/test/collab-restore.test.ts`: a re-send refused with 409 must be kept and surfaced to the app as a typed, user-visible state, not only logged.
  - A Rust test: `restored` must be `false` on a first sign-in to an empty document, and when an account is added back to a document whose epoch has not changed.

  Run both and record the failures.
- [ ] **Step 3:** Host. Persist the epoch first seen for each document and account, and report `restored: true` only when the epoch really changed (option (b) in open-items line 37).
  - First find where the cursor is stored. The fact is not established, so search `crates/mini-host/src/portal.rs` for the cursor write.
  - If storing the epoch needs a schema migration, add it in the same store's migration list and test that opening an old store upgrades it.
  - If this needs a wire change, stop and report. Do not change the Portal protocol in this task.
- [ ] **Step 4:** SDK. When a re-send is refused, keep the edit in a recoverable "not sent" list.
  - Emit an event that the app can show as text.
  - Never drop the edit.
- [ ] **Step 5:** Run both tests until they pass. Run `cargo test -p mini-host --locked` and `pnpm --filter ./sdk/js test`.
- [ ] **Step 6:** Finish.
  - Strike open-items lines 32–37, or rewrite them as a bounded known issue if Step 3 stopped on a wire change.
  - In the log, state whether any shipped app ignores the new event. To find out, grep `apps/` for `conflict` listeners.

### Task 2: Upgrade, rollback and disable stop the app's owned work; uninstall leaves the async runtime

**Files:**
- `crates/mini-host/src/apps.rs`
- `crates/mini-host/src/updates.rs`
- `crates/mini-host/src/portal.rs` (only the `disconnect` call site)
- `crates/mini-host/src/api.rs` (only `delete_workspace`)
- `crates/mini-host/tests/uninstall_owned_work.rs`

**Facts** (open-items lines 52–54, 58, 60):

| Path | What happens |
|---|---|
| Rollback | `updates::rollback` (`updates.rs:716`) upserts at 726 and removes the directory at 734, without stopping owned work. |
| Upgrade | `apps::finish_install_with` (`apps.rs:915`) upserts at 1003 and calls `remove_dir_if_unused` at 1007, without stopping owned work. Callers: `confirm_install` (`apps.rs:863`) and `begin_update` (`updates.rs:454`). |
| Disable | `apps::set_enabled` (`apps.rs:1076`, writes at 1086 and 1091) stops nothing. Only the helpers in `service.rs` stop work. |
| Disconnect | `portal::disconnect` (`portal.rs:415`) calls `let _ = apps::uninstall` on the async runtime and ignores the result. |
| Delete workspace | `delete_workspace` (`api.rs:350`) also runs on the async runtime. Two uninstalls of one app can overlap. |

The uninstall path already stops owned work. Wave 1, Task 4 fixed it; the test is `uninstall_of_one_scope_keeps_terminals_until_the_last_install_goes`.

- [ ] **Step 1:** Run the setup.
- [ ] **Step 2:** Read how uninstall stops owned work in `apps.rs` (search for the helper that wave 1 added). Reuse that helper; do not write a second one.
- [ ] **Step 3:** Write four failing tests in `uninstall_owned_work.rs`, one each for upgrade, rollback, disable and disconnect.
  - Each starts a terminal session and a worker for app A and a terminal for app B.
  - Each then runs the operation on A.
  - Each asserts that A has no session and no worker left, and that B's terminal is alive.

  Run them and record the failures.
- [ ] **Step 4:** Call the stop helper:
  - before the upsert in `finish_install_with` and in `rollback`;
  - in `set_enabled` when enabling is false.

  Move `disconnect`'s and `delete_workspace`'s uninstall calls onto a blocking thread (`spawn_blocking`, or the pattern the codebase already uses; find it first). Report errors instead of discarding them with `let _`. Hold one lock per app so two uninstalls of the same app run one after the other.
- [ ] **Step 5:** Add a fifth test: two concurrent uninstalls of one app both return, and the app is removed once.
- [ ] **Step 6:** Run `cargo test -p mini-host --locked --test uninstall_owned_work` 20 times and record the pass count. Then run the finish steps, and strike open-items lines 52, 53, 54, 58 and 60.

### Task 3: A request in flight during removal cannot start work; designed refusals reach the user as plain text

**Files:**
- `crates/mini-host/src/dispatch.rs`
- the creation check in `crates/mini-caps` (find the file in Step 2)
- `crates/mini-contract/src/lib.rs` (the error-code mapping at line 92)
- `apps/focus/src/worker.ts` (the throw at line 127)
- one test file

**Facts:**
- open-items line 55: a request already in flight when an uninstall starts can still start work.
- open-items line 55 also says this item is "held until the uncommitted edits to dispatch.rs in the main checkout land".
- open-items line 61: Focus's "already active" refusal reaches the user as HTTP 500 and is shown raw. This happens because `ErrorCode::WorkerError | Internal => 500` (`mini-contract/src/lib.rs:92`).

- [ ] **Step 1:** Run the setup. Then run `git -C /Users/vineeth-14679/Documents/Vinny/projects/mini-platform status --short -- crates/mini-host/src/dispatch.rs crates/mini-caps crates/mini-contract` (read only).
  - If it lists changes, do Steps 4–6 only. Record line 55 as still held, with the output you saw.
  - If it lists nothing, record that the hold is over and do every step.
- [ ] **Step 2:** Find where `dispatch.rs` and `mini-caps` check that an app is installed before they create a session, worker or terminal. Record the file and line.
- [ ] **Step 3:** Write a failing Rust test.
  - Begin an uninstall of app A.
  - While it holds A's removal marker, send a request that would create a terminal for A.
  - Assert that it is refused with a conflict and that no process exists afterwards.

  Then fix it: the creation check consults the removal marker under the same lock that uninstall takes.
- [ ] **Step 4:** Write a failing test for the error mapping: a worker that throws a designed refusal must come back as 409 with its message, not 500.
  - Add a distinct, typed refusal path. Do not remap every `WorkerError`, because real crashes must stay 500.
  - First find how a worker can signal a typed error. That is not established, so read `sdk/js` for the worker error shape.
- [ ] **Step 5:** Make Focus use that path at `worker.ts:127`. In Focus's UI, show the message as plain text. Prove it in `tools/e2e/focus.e2e.mjs`: start a session twice and assert the second shows readable text and no "500". That file is in the gate.
- [ ] **Step 6:** Finish. Strike open-items line 61, and line 55 if Step 3 ran.

### Task 4: The browser engine loses no profile data when it is force-killed after an idle stop

**Files:**
- `crates/mini-host/src/engines/launchcheck.rs` (`reap_orphan` at line 358)
- `crates/mini-host/src/engines.rs`
- `crates/mini-host/tests/engines.rs`

**Facts** (open-items line 67):
- After an idle stop, the host waits `STOP_GRACE × 3 = 9 s`.
- Then `reap_orphan` sends SIGTERM, waits 2 s, and sends SIGKILL.
- If the engine is still writing its profile when SIGKILL arrives, the profile could be lost. Whether that happens is **not established**.

- [ ] **Step 1:** Run the setup.
- [ ] **Step 2:** Establish the facts.
  - Write a test in `crates/mini-host/tests/engines.rs` that starts the engine and writes a cookie or localStorage value through a page.
  - It then triggers an idle stop and checks:
    - whether the process exits within the 9 s grace;
    - whether `reap_orphan` fires;
    - whether the value is present after the next start.
  - Run it 10 times and record each result.
- [ ] **Step 3:** If the data survives in all 10 runs and the reap never fires, record line 67 as a known issue. The entry gives the measured exit times and the 9 s margin, and adds no product change.
- [ ] **Step 4:** If the reap fires or data is lost, find out why the engine has not exited, for example a profile flush or a child process. Fix the stop so the engine exits cleanly: ask the engine to close (CDP `Browser.close`, or whatever the code already uses) and wait for the profile lock to be released before any signal. A longer grace alone is not a fix. Then re-run the test 10 times.
- [ ] **Step 5:** Finish. Update open-items line 67.

### Task 5: Intermittent JavaScript failures: the terminal console warning and the admission-fencing timeout

**Files:**
- `tools/e2e/terminal.e2e.mjs`
- `apps/terminal/src/…`: the file named by the stack in Step 2
- `apps/agent/test/admission-fencing.test.ts` (line 861)
- at most two product files, named by the cause found

**Facts:**
- open-items line 64: `terminal.e2e.mjs` failed in 1 of 6 runs on the console warning "task queue exceeded allotted deadline by 50ms". The cause is not established.
- open-items line 68: `admission-fencing.test.ts:861` timed out once under load. Alone it takes 677–729 ms against a 5000 ms limit. The cause is not established.

- [ ] **Step 1:** Run the setup.
- [ ] **Step 2:** Terminal: establish the cause.
  - Run `node tools/e2e/terminal.e2e.mjs --binary "$BIN"` 20 times in a loop. Then run it 20 more times while `pnpm test` runs in parallel, to add load.
  - Record the failure count for each batch, and the full warning text with any stack.
  - Find which code emits the warning. Search the xterm or worker code under `apps/terminal` and `node_modules` for "allotted deadline".
- [ ] **Step 3:** If the warning is emitted by a library that is scheduling work, not by Mini code, and the terminal still works:
  - Record a bounded known issue with the rate and the source location.
  - Narrow the script's console filter to that exact message, with a comment that cites the known issue.

  Never filter more than that one message. If Mini's code causes it, for example long synchronous work on the main thread, fix the code.
- [ ] **Step 4:** Admission fencing: run `pnpm --filter ./apps/agent exec vitest run test/admission-fencing.test.ts` 20 times alone, then 20 times while `bash tools/gate.sh --fast` runs. Record the pass counts and the slowest durations.
  - Read the test at line 861 and find what it waits on: a real timer, polling, or a fake clock.
  - If it depends on wall-clock timing, change it to a deterministic signal, such as a fake clock or awaiting the event.
  - If it is a real fencing slowdown under load, measure and fix that.
- [ ] **Step 5:** Re-run each loop 20 times after the change, and record the counts. Then finish, and update open-items lines 64 and 68.

### Task 6: Intermittent Rust and browser-test failures: schedule, engines, worktrees, view hand-off

**Files:**
- `crates/mini-host/tests/schedule.rs` (line 207)
- `crates/mini-host/tests/engines.rs` (lines 949 and 1200)
- the mini-caps test that contains `worktrees_are_created_listed_and_removed` (find it)
- `apps/browser/test/viewHandoff.startup.test.ts`
- at most one product file, named by a cause found

**Facts:**

| Test | Source | Observed failure | Cause |
|---|---|---|---|
| `schedule.rs:207` `set_list_fire_and_record_activity` | open-items line 75 | Expected 2, got 1. It ran at 08:28 on a Tuesday; r2 is "weekdays at 08:30". | A hypothesis from reading code: wall-clock dependence. |
| `engines.rs:949` (frames at display scale 2) | open-items line 76 | Failed 1 in 30 under load. | Not established. |
| `engines.rs:1200` (`create_binds_header…`) | open-items line 76 | Failed 1 in 30 under load. | Not established. |
| `viewHandoff.startup` "applies hand-offs queued before the listener existed" | open-items line 69 | Failed in `--fast`. | Not established. |
| mini-caps `worktrees_are_created_listed_and_removed` | open-items line 69 | Failed in `--fast`, with no failure message logged. | Not established. |

- [ ] **Step 1:** Run the setup.
- [ ] **Step 2:** For each test, run it 30 times alone and 30 times under load (`bash tools/gate.sh --fast` in parallel). Record each failure message in full.
  - For schedule, also run it with the clock pinned inside a "weekday 08:28–08:30" window, if the code lets you inject the clock. Find out whether it does.
- [ ] **Step 3:** For each test that fails, find the cause from the message and the code. Fix the race:
  - inject the clock;
  - wait on the event instead of sleeping;
  - give each test its own temporary directory or port.

  If the cause is in product code, fix that instead. That counts as the one product file.
- [ ] **Step 4:** For any test that never fails in 60 runs, record it as a known issue: "0/60 after wave 2, 1/N before". Leave the test unchanged. Never mark it ignored.
- [ ] **Step 5:** Re-run each changed test 30 times. Finish. Update open-items lines 69, 75 and 76.

### Task 7: Portal live refresh: measure the cost and fix it

**Files:**
- `apps/portal/src/session.tsx` (the event at line 136)
- `apps/portal/src/kitx.tsx` (the reload at line 84)
- `apps/portal/test/…`: one new vitest file
- `tools/e2e/partner-review.e2e.mjs`, or one new e2e script

**Facts** (open-items line 80; the cost is read from code and has not been measured):
- Each flush fires a window event (`session.tsx:136`).
- Every loaded resource reloads (`kitx.tsx:84`).
- Scoped resources load twice.
- The estimate is about 8 GETs per 400 ms flush on Home.

- [ ] **Step 1:** Run the setup.
- [ ] **Step 2:** Measure. Write an e2e script `tools/e2e/portal-refresh-cost.e2e.mjs`, or extend `partner-review.e2e.mjs`, so that it:
  - opens the Portal Home screen on the real binary;
  - records every request with Playwright `page.on('request')`;
  - makes one change from a second session;
  - counts the GETs caused by one flush, and by 10 changes in 2 seconds.

  Record the numbers in the log.
- [ ] **Step 3:** The cost is real if one change causes more GETs than there are resources on screen, or if any resource is fetched twice. In that case:
  - reload only the resources whose scope the change touched;
  - fetch each scoped resource once;
  - write a vitest test that counts the reloads for one event.

  If the cost is not real, record the measurement and stop there.
- [ ] **Step 4:** Re-run the measurement. Record the before and after counts. The script asserts an upper bound equal to the measured count. Add it to the gate after two passes.
- [ ] **Step 5:** Finish. Update open-items line 80.

### Task 8: Portal live refresh is proven on every screen and in the desktop app

**Files:**
- `tools/e2e/portal-live.e2e.mjs` (new)
- at most two product files under `apps/portal/src/`, if a screen does not refresh
- one desktop proof file

**Facts:**
- open-items line 81: live refresh is proven only for Home, in Chrome.
- These are not proven:
  - the screens Projects, ProjectSheet, Roadmap, Shared, ProjectHome, CollaborationInbox, BlockedEscalation and People;
  - session reloads;
  - Island;
  - other scopes;
  - a screen hidden and then shown;
  - resync after a dropped connection;
  - the desktop WKWebView.
- open-items line 79: no test drives the live-refresh timers in a real browser, apart from `partner-review.e2e.mjs`.
- `tools/desktop-check.sh` and `automation-check.sh` are Linux only. `crates/mini-desktop/src/auto_mac.rs` exists. Whether it can drive the shell's web view on macOS is **not established**.

- [ ] **Step 1:** Run the setup.
- [ ] **Step 2:** Write `tools/e2e/portal-live.e2e.mjs`. For each screen listed above:
  - open it in session 1;
  - change data from session 2;
  - assert that session 1 shows the change within 3 s, with no reload.

  Then also cover these cases:
  - hide the tab (`page.evaluate` sets `document.visibilityState` through emulation, or open another page), make a change, show the tab again, and assert it caught up;
  - drop the connection (`context.setOffline(true)`, change, `setOffline(false)`) and assert it resyncs;
  - a change in another scope does not refresh this one.
- [ ] **Step 3:** Fix any screen that fails. If the fix needs more than two product files, stop and report.
- [ ] **Step 4:** Desktop. Read `crates/mini-desktop/src/auto_mac.rs` and `automation.rs` to establish whether they can run JavaScript in, or read text from, the shell's WKWebView.
  - If they can, add a check that runs the Home live-refresh case inside the desktop app.
  - If they cannot, record a manual walk instead. Capture screenshots before and after a change from a second session in `docs/release/evidence/portal-live-desktop-*.png`, write down the exact steps, and state why it cannot be automated.
- [ ] **Step 5:** Finish. Add the script to the gate after two passes. Update open-items lines 79 and 81.

### Task 9: Prompt 2: reopen restores the workspace, and Terminal says "session ended"

**Files:**
- `tools/e2e/lib.mjs`
- `tools/e2e/reopen.e2e.mjs` (new)
- `apps/terminal/src/…`: the layout file found in Step 4
- `apps/terminal/test/layout.test.ts`
- `docs/PARITY.md`

**Facts:**
- The P2 brief is at `prompts/mini-platform-handoff.md` lines 20–25 (read only, main checkout).
- `audit-a.md` lists the work needed: items 1, 3, 6, 7 and 8. Items 4 and 5 were done in wave 1.
- `startRealHost` (`lib.mjs:24`) runs `mini serve --dev --port N --profile <tmp>`. `close()` deletes the profile, so a restart is not possible today.
- Rows: SH-03, AP-03, AP-42, AP-87.

- [ ] **Step 1:** Run the setup. Read the P2 brief and `audit-a.md`'s P2 section. List each acceptance check in the log.
- [ ] **Step 2:** In `lib.mjs`:
  - add `stop()`, which ends the host but keeps the profile;
  - add `restart()`, which starts the host again on the same profile.

  Keep `close()` as is. Every existing script must still pass; run three of them to check.
- [ ] **Step 3:** Write `reopen.e2e.mjs`. It should:
  1. Open two workspaces, each with a different layout and open apps (Editor with a file, Terminal, Notes).
  2. Restart the host.
  3. Assert that each workspace's layout, apps and Editor file come back.
- [ ] **Step 4:** Terminal. After a restart, a terminal pane whose session is gone must say "session ended" and offer a new session. Add a unit test in `layout.test.ts` first, then the UI change, then an assertion in `reopen.e2e.mjs`.
- [ ] **Step 5:** Record the Home Desk / Focus Stack decision in `docs/PARITY.md`, citing the brief's wording. Check `ac3a8eb2` (`git show ac3a8eb2 --stat`). The Editor manifest test expects `storage.kv`; confirm that it passes now and record the result.
- [ ] **Step 6:** Window state: `audit-a.md` item 6 asks for a `plan_restore` test in `crates/mini-desktop/tests/`. If that would make a sixth file, record it for Task 20 instead.
- [ ] **Step 7:** Finish. Add `reopen.e2e.mjs` to the gate after two passes. Mark rows SH-03, AP-03, AP-42 and AP-87. Mark P2 in the log as verified, item by item.

### Task 10: Prompt 2: every other app keeps its data across a restart, including Browser tabs

**Files:**
- `tools/e2e/persistence.e2e.mjs` (new; data-driven, one case per app)
- `apps/browser/src/core/tabs.ts`
- `apps/browser/src/ui/Main.tsx`
- `apps/browser/test/tabs-restore.test.ts` (new)

**Facts:**
- These rows are unproven persistence-across-restart rows: AP-06, 09, 12, 15, 21, 24, 29, 32, 45, 49, 52, 55, 60, 70, 73, 77, 80, 83, 90, 93 and 96.
- `audit-a.md` P2 item 2 says Browser tabs are not persisted.
- This task needs `restart()` in `lib.mjs`, which Task 9 adds. If `restart()` is missing, stop.

- [ ] **Step 1:** Run the setup. For each row, read the app and the row note in EVIDENCE.md, and write in the log what "persisted" means for that app. An example: Canvas keeps its shapes.
- [ ] **Step 2:** Browser. Write `tabs-restore.test.ts` first, so that it fails. Then save and restore tabs in `tabs.ts` and `Main.tsx` through the storage the app already uses.
- [ ] **Step 3:** Write `persistence.e2e.mjs` with one case per app. Each case:
  - opens the app;
  - creates the data;
  - calls `restart()`;
  - asserts the data is back.

  The script takes `--app <id>` so that one app's case can run alone.
- [ ] **Step 4:** For an app that loses data:
  - if the fix fits within this task's files, fix it;
  - otherwise mark the row `blocked` and stop. Data loss is a blocker; the controller adds a follow-up task.

  Voice Island is retired and not in the catalog (25 entries for 26 app directories). Mark its row `hidden`, with "not in packages/catalog.json" as the mechanism.
- [ ] **Step 5:** Finish. Add the script to the gate after two passes. Update each row.

### Task 11: Prompt 3: Browser to Agent to Editor works end to end, and private state stays private

**Files:**
- `tools/e2e/cross-app.e2e.mjs` (new)
- one new test in `apps/browser/test/` for private state
- `apps/agent/test/launch.test.ts`
- `docs/design/cross-app-flow.md` (new)
- at most one product file

**Facts:**
- The P3 brief is at `prompts/mini-platform-handoff.md` lines 26–31.
- `audit-a.md` P3 asks for three things: the e2e script, a private-state unit test, and the flow document.
- Rows XA-07 (the intent chooser) and AP-04 / AP-05 (Browser open and core task) are unproven.

- [ ] **Step 1:** Run the setup. Read the brief. List each acceptance check.
- [ ] **Step 2:** Write `cross-app.e2e.mjs`. It should:
  1. Open a page in Browser.
  2. Send it to Agent through the intent chooser, and assert that the chooser lists the right apps (XA-07).
  3. Have Agent hand a result to Editor.
  4. Assert that the text arrives in Editor.

  Along the way it also opens the Browser and does a core task (AP-04, AP-05).
- [ ] **Step 3:** Private state. Write unit tests showing that Browser's private-window data and Agent's private launch state are never included in a hand-off payload. If they are, fix it; that is a privacy leak and a blocker.
- [ ] **Step 4:** Write `docs/design/cross-app-flow.md`: the steps, which app owns each one, and the payload fields.
- [ ] **Step 5:** Finish. Add the script to the gate after two passes. Mark XA-07, AP-04 and AP-05, and record P3 as verified, item by item.

### Task 12: Prompt 4: apps that declare a host-version range are refused outside it

**Files:**
- `crates/mini-contract/src/schema.rs` (`KNOWN_FIELDS`)
- `crates/mini-host/src/apps.rs` (the install check)
- `tools/e2e/app-release.e2e.mjs` (flip the GAP check)
- one Rust test file

**Facts:**
- The P4 brief is at `prompts/mini-platform-handoff.md` lines 32–37.
- `audit-a.md` P4: `minHost` and `maxHost` are not in `KNOWN_FIELDS` and are not enforced. `app-release.e2e.mjs` currently records this as a GAP.
- Row RL-08.

- [ ] **Step 1:** Run the setup. Check the main-checkout hold on `crates/mini-contract`, as in Task 3 Step 1. If it is held, stop and report.
- [ ] **Step 2:** Write a failing Rust test: a manifest with `maxHost` below the running version is refused at install with a clear message, and one inside the range installs.
- [ ] **Step 3:** Add both fields to `KNOWN_FIELDS` with semver validation, and enforce them in `apps.rs` at install and at update.
- [ ] **Step 4:** Flip the GAP check in `app-release.e2e.mjs` into an assertion. Run it twice.
- [ ] **Step 5:** Finish. Mark RL-08. In the log, record that the matrix across two host versions is deferred to Phase 7, because it needs two built releases.

### Task 13: Prompt 4: app data migrates when an app updates

**Files:** these are not established, and Step 2 decides them. Expect:
- `crates/mini-host/src/apps.rs` or `updates.rs`
- one SDK file
- `docs/` for the developer contract
- one Rust test
- one e2e script

**Facts:**
- The P4 brief asks for a data-migration contract.
- `audit-a.md` calls it large.
- Row RL-12.

- [ ] **Step 1:** Run the setup. Read the brief and `audit-a.md`'s P4 section. Write down the contract the brief asks for.
- [ ] **Step 2:** Design the smallest contract that meets the brief. For example: the manifest declares a data version, and the host runs the app's migration step before the new version opens. Write the design in the log before writing any code.
  - If it needs more than five files, split the work into 13 (host and test) and 13a (SDK and docs), and do 13 only.
- [ ] **Step 3:** Write the failing test first, then the code. The test installs v1, writes data, updates to v2 with a migration, and asserts the data was migrated.
  - It must also cover a migration that fails: the update rolls back and v1's data is unchanged.
- [ ] **Step 4:** Finish. Mark RL-12.

### Task 14: Prompt 5: joining a team, from invite to first run

**Files:**
- `crates/mini-portal/tests/api.rs`
- `crates/mini-portal/tests/company.rs`
- `tools/e2e/first-run.e2e.mjs` (new)
- `docs/dev/PORTAL_RUNBOOK.md`

**Facts:**
- The P5 brief is at `prompts/mini-platform-handoff.md` lines 38–43.
- `audit-a.md` P5 asks for:
  - an expired-invite test, following the pattern at `crates/mini-portal/tests/snapshots.rs:191`;
  - a test that a joiner receives the team's policies;
  - `first-run.e2e.mjs`;
  - a correction to the runbook line.
- Rows: SH-04, SH-05, PO-02, PO-26.
- PO-26 needs a real deployment. Whether one can run locally is **not established**.

- [ ] **Step 1:** Run the setup. Read the brief and list its checks.
- [ ] **Step 2:** Write the two Rust tests:
  - an expired invite is refused with a clear message;
  - a joiner gets the team's policies on joining.

  Fix any failure.
- [ ] **Step 3:** Write `first-run.e2e.mjs`. It should:
  1. Start a fresh profile.
  2. Start a local Portal. Find how `tools/portal-drill/solo.py` starts one.
  3. Accept the invite and finish onboarding.
  4. Assert that the team's apps and policies are present.
- [ ] **Step 4:** Correct the runbook line that `audit-a.md` names.
- [ ] **Step 5:** PO-26 (hosting with the shipped CLI). Prove it only if `solo.py` runs a real deployment locally. Otherwise record it in the log as needing Phase 7.
- [ ] **Step 6:** Finish. Add the script to the gate after two passes. Mark SH-04, SH-05 and PO-02. Record P5 as verified, item by item. Running `solo.py` and `drill.py` in CI, and the walk by an unfamiliar tester, belong to Phase 7.

### Task 15: Prompt 32: reviewing a versioned PDF in Reader works across two hosts

**Files:**
- `tools/e2e/doc-review.e2e.mjs` (new)
- at most two product files among `apps/reader/src/review.ts`, `apps/portal/src/docReview.ts` and `crates/mini-portal/src/service/document_review.rs`

**Facts:**
- The P32 brief is at `prompts/mini-platform-handoff.md` line 239.
- Merge-audit gap P32-1 (Reader needs `portal.api` and a repack) is closed by commit `e2c6d9cd`.
- `audit-b.md`: nothing runs end to end on two hosts.
- Row CO-08.
- Prompt 32 is in spec Phase 4 (line 105) but was not in the request for this plan. It is included here because the spec lists it.

- [ ] **Step 1:** Run the setup. Read the brief and list its checks. Confirm that `portal.api` is in Reader's entry in `packages/catalog.json` (read only).
- [ ] **Step 2:** Write `doc-review.e2e.mjs`. It should:
  1. Start two hosts on one local Portal.
  2. Have host A share a PDF for review.
  3. Have host B comment on page 2.
  4. Have A upload version 2.
  5. Assert that B sees version 2, and that the comment stays attached to version 1 or is carried over, whichever the brief says.
- [ ] **Step 3:** Fix any failure within the files listed.
- [ ] **Step 4:** Finish. Add the script to the gate after two passes. Mark CO-08 and record P32 as verified.

### Task 16: Prompt 34: the Portal counts project updates as seen, and Check-ins is proven

**Files:**
- the Portal app's project-update view (under `apps/portal/src/`; find it)
- `apps/portal/src/portal.ts`
- `tools/e2e/checkins.e2e.mjs` (new)
- one vitest file

**Facts:**
- The P34 brief is at `prompts/mini-platform-handoff.md` line 251.
- Merge-audit gap P34-1: the Portal home does not record views.
- `audit-b.md`: only Check-ins posts `/project-updates/{id}/seen` (`apps/checkin/src/App.tsx:42`). The server side is `crates/mini-portal/src/service/check_digests.rs`, with `mark_seen` at line 123.
- Rows: CO-24, AP-22, AP-23, AP-114, AP-115, AP-116.

- [ ] **Step 1:** Run the setup. Read the brief and list its checks.
- [ ] **Step 2:** Write a failing vitest test showing that opening a project update in the Portal app calls `seen` once. Then add the call through the client in `portal.ts`.
- [ ] **Step 3:** Write `checkins.e2e.mjs`. It should:
  - open Check-ins and post a check-in (AP-22, AP-23);
  - open the update in the Portal and assert that it counts as seen and is not shown as new again (CO-24);
  - cover the Check-ins feature rows AP-114 to AP-116, as their notes describe.
- [ ] **Step 4:** Finish. Add the script to the gate after two passes. Update the rows. Record P34 as verified.

### Task 17: Prompt 39: connect, link and disconnect an external review source

**Files:**
- `apps/portal/src/externalReview.ts`
- `apps/portal/src/sections/CollaborationInbox.tsx`, or a new section file
- `apps/portal/src/portal.ts`
- `tools/e2e/external-review.e2e.mjs` (new)
- one vitest file

**Facts:**
- The P39 brief is at `prompts/mini-platform-handoff.md` line 281.
- `audit-b.md`:
  - the server is in `crates/mini-portal/src/service/external_review.rs`, with routes at `http/p39_external_review.rs:18-22`;
  - `portal.ts:644` wraps only refresh;
  - there is no client and no screen for `/projects/{p}/review-sources`, `/review-links` or `DELETE /review-sources/{id}`.
- Merge audit: no connect or link screen, and no e2e.
- Row CO-09.
- The spec leaves open (line 131) whether cross-Portal features are in the beta. P39 is treated here as a single-Portal feature. Step 1 confirms that against the brief.

- [ ] **Step 1:** Run the setup. Read the brief, list its checks, and state whether P39 needs a second Portal.
  - If it does, ask the controller whether to hide it instead. If it is hidden, it follows Task 18's method and adds one test.
- [ ] **Step 2:** Add client functions for the three routes, with a vitest test for each.
- [ ] **Step 3:** Add the screen: connect a source, link it to a project, list the links, and disconnect. Errors are shown as text.
- [ ] **Step 4:** Write `external-review.e2e.mjs`. It connects, links, refreshes, and asserts that items appear, then disconnects and asserts that they are gone.
- [ ] **Step 5:** Finish. Add the script to the gate after two passes. Mark CO-09 and record P39 as verified.

### Task 18: Prompts 29, 43, 51, 52, 54, 55 and 60 are out of the beta, hidden and proven hidden

**Files:**
- `crates/mini-portal/src/http.rs` (the routes: P29 at lines 475–478, P43 at 588–592, P51–55 at 600–612, P60 merged at 686)
- `crates/mini-portal/src/config.rs`, or wherever the Portal reads its configuration (find it)
- `crates/mini-portal/tests/beta_hidden.rs` (new)
- `docs/release/NOT-SHIPPED.md` (new)
- `apps/portal/src/perms.ts` only if the UI needs it

**Facts:**
- `audit-c.md`: P51, 52, 54 and 55 are server-only, and no client calls them. Its finding X-1 suggests a configuration flag that is off in beta builds.
- My grep found no client in `apps/`, `sdk/`, `shell` or `mini-host` that calls `/rollouts` or `/handoffs`.
- P60's UI is already hidden by `RELEASE_READINESS_ENABLED = false` (`apps/portal/src/perms.ts:40`). The test is `apps/portal/src/release-readiness-hidden.test.ts`, and the row is AH-54.
- Rows:

  | Prompt | Row | Current status |
  |---|---|---|
  | P43 | AH-20 | verified |
  | P51 | AH-25 | verified |
  | P52 | AH-26 | verified |
  | P54 | AH-28 | verified |
  | P55 | AH-29 | verified |
  | P60 | AH-34 | verified |
  | P29 | AH-22 | unproven |

- AH-35 to AH-44 (P61–70) are not built. EVIDENCE notes "Phase 5 builds it".

- [ ] **Step 1:** Run the setup. Grep again for any caller of these route paths in `apps/`, `sdk/`, `ui/` and `crates/mini-host`, and record the result. Any caller found is part of what must be hidden.
- [ ] **Step 2:** Add one Portal configuration flag that is off by default, for example `experimental_routes`. Mount the seven route groups only when it is on.
  - Existing Portal tests for these routes must turn the flag on. Do not delete them.
- [ ] **Step 3:** Write `beta_hidden.rs`. With the default configuration, every route of each group returns 404. With the flag on, one route of each group answers.
- [ ] **Step 4:** Write `docs/release/NOT-SHIPPED.md`, with one entry per prompt:
  - what it is;
  - how it is hidden;
  - the test that proves it;
  - what would bring it back.

  This is the list Vinny reviews before the cut (spec line 93).
- [ ] **Step 5:** In EVIDENCE.md:
  - Set AH-20, 22, 25, 26, 28, 29 and 34 to `hidden`, naming the flag and `beta_hidden.rs`.
  - Move AH-35 to AH-44 into a new section, "Not built (Phase 5)". These rows have no status in the five-word set, and they are excluded from the release count with a note.
- [ ] **Step 6:** Finish.

### Task 19: Shell rows: palette, search, settings, layouts, sidebar, notifications, focus and first click

**Files:**
- `tools/e2e/shell.e2e.mjs` (new, data-driven)
- `tools/e2e/shell-focus.e2e.mjs`
- at most three product files under `ui/shell/src/`

**Facts:**
- 32 Shell rows are unproven (SH-01 to SH-32). SH-03, 04 and 05 move in Tasks 9 and 14. This task takes the UI rows; Task 20 takes the host and desktop rows. Step 1 sorts them.
- open-items line 77: a first click can be lost, in 3 of 25 scripted runs. The cause is not established.
- `gate-list.txt`: `shell-focus.e2e.mjs` is not gated, because system Chrome exits about 30 s after SIGTERM. The cause is unknown.
- XA-08 (crossSearch) is unproven.

- [ ] **Step 1:** Run the setup. List each SH row's feature from EVIDENCE.md and decide whether it belongs here (UI) or to Task 20 (host or desktop). Record the split in the log.
- [ ] **Step 2:** First click. Run `shell-focus.e2e.mjs` 25 times and capture each lost click with a trace (Playwright tracing). Establish the cause, such as focus still on the frame, or an overlay that has not mounted yet. Fix the product and re-run it 25 times.
- [ ] **Step 3:** Establish why Chrome takes about 30 s to exit. Compare `lib.mjs`'s close path with the other scripts. Fix the script's own clean-up so it exits in under 5 s. Then gate it after two passes.
- [ ] **Step 4:** Write `shell.e2e.mjs`, with one case per UI row and XA-08 (search across apps returns results from two apps).
- [ ] **Step 5:** For a row that fails:
  - fix it, if it is within the files listed;
  - otherwise hide it through settings or policy, if it is not core, and say how;
  - otherwise mark it `blocked` if it is a blocker, or record it as a known issue.
- [ ] **Step 6:** Finish. Update open-items line 77.

### Task 20: Host and desktop rows: launch, serve, backup, doctor, menu bar, shortcuts, window state, updates, sign-out

**Files:**
- `tools/e2e/host.e2e.mjs` (new)
- `crates/mini-desktop/tests/window_state.rs` (new; `plan_restore`)
- at most three product files

**Facts:**
- These are the SH rows that Task 19 gave to host or desktop.
- `docs/PUNCHLIST.md` (dated 2026-11-08) is stale. PL-1 (token renewal) is not marked done, but it is in code at `sdk/js/src/http.ts:19-21` and `ui/shell/src/frame/AppFrame.tsx:120-130`. Whether it works when run is **not established**.

- [ ] **Step 1:** Run the setup. Take the row list from Task 19's log entry.
- [ ] **Step 2:** Write `host.e2e.mjs` to cover the CLI rows: `mini serve`, `backup`, restore into a fresh profile, `doctor`, sign-out, switching accounts, and the update check against a local feed if `app-release.e2e.mjs` already has one.
- [ ] **Step 3:** Token renewal. Shorten the token lifetime, if there is a setting for it (find out). Then assert that an app keeps working after it expires. Add a row for it if EVIDENCE.md has none. Mark PL-1 done in `docs/PUNCHLIST.md` only if this passes. PUNCHLIST.md counts as a record file for this one line.
- [ ] **Step 4:** Window state: write the `plan_restore` test (`audit-a.md` P2 item 6).
- [ ] **Step 5:** Menu bar and global shortcuts need the macOS UI. If `crates/mini-desktop/src/auto_mac.rs` cannot drive them, record a manual walk with screenshots, steps, and the reason automation is impossible.
- [ ] **Step 6:** Finish. Gate the script after two passes.

### Task 21: Apps with no script: open each one and do its core task

**Files:**
- `tools/e2e/apps-core.e2e.mjs` (new, data-driven; `--app <id>` runs one)
- at most four product files

**Facts:**
- These rows are unproven "open" and "core" rows: AP-07, 08, 10, 11, 22, 23, 30, 31, 43, 44, 50, 51, 68, 69, 71, 72, 78, 79, 81, 82, 88, 89, 91, 92, 94 and 95.
- The apps: Chromium engine, Builder, Dashboard, Files, Island, Recipes, Remote, System Monitor, Team board, Vault and Voice. Check-ins is done in Task 16, and Voice Island is hidden in Task 10.
- XA-09 (Voice speaks; PL-44) and DV-13 (Builder) are unproven.
- Remote and Voice may need hardware or permissions. Whether they can be automated is **not established**.

- [ ] **Step 1:** Run the setup. For each app, write its core task in one line, taken from its manifest description and its row note.
- [ ] **Step 2:** Write one case per app: open the app, do the core task, and assert the visible result with no console errors.
  - Voice: use a fake media stream (`--use-fake-device-for-media-stream`) to cover XA-09. If the speech output cannot be observed, record why.
  - Builder: build one small app (DV-13).
- [ ] **Step 3:** Fix, hide, or mark each failure as in Task 19 Step 5. Use more than four product files only through a follow-up task.
- [ ] **Step 4:** Finish. Gate the script after two passes.

### Task 22: App feature rows: Browser, Editor, Notes, Canvas, Reader, Recipes, Files, Team board, System Monitor, Agent features

**Files:**
- `tools/e2e/app-features.e2e.mjs` (new, data-driven)
- `tools/e2e/editor.e2e.mjs`
- at most three product files

**Facts:** the unproven feature rows are:

| Rows | Feature |
|---|---|
| AP-97 to AP-128 | Browser identities and features (117–126); Recipes (98–101); Files bookmarks (107); Notes (108–110); Team board (111–113); System Monitor (127–128). Agent rows 102–106 are in Task 24, and Check-ins 114–116 are in Task 16. |
| AP-16 | Canvas with 300 shapes |
| AP-41 | Editor dark theme and narrow pane |
| AP-66 | Reader position |

Editor script weaknesses:
- open-items lines 59 and 70: the no-workspace check runs on the dev host only. It is at `editor.e2e.mjs:226-228` and uses `t.browser.newPage`, so the `lib.mjs` listeners at lines 97–98 are not attached.
- open-items lines 71–72: the narrow-view order is no longer exercised, and the save wait is not load-bearing.
- open-items line 73: reading a binary file as text returns HTTP 400 and logs a console error (`crates/mini-caps/src/fs.rs:210`).

- [ ] **Step 1:** Run the setup.
- [ ] **Step 2:** `editor.e2e.mjs`:
  - run the no-workspace check on the real host, through a page that has `lib.mjs`'s listeners;
  - exercise the narrow-view order;
  - make the save wait load-bearing: assert the file content on disk after saving.

  Cover AP-41 in the same script.
- [ ] **Step 3:** Binary files. Decide whether Editor should refuse to open them before reading, with a message in the UI.
  - If so, fix it in Editor (one product file). `mini-caps` returning 400 is correct.
  - Otherwise record a known issue.
- [ ] **Step 4:** Write `app-features.e2e.mjs`, with one case per row listed above.
- [ ] **Step 5:** Fix, hide, or mark each failure as in Task 19 Step 5.
- [ ] **Step 6:** Finish. Gate both scripts after two passes. Update open-items lines 59 and 70–73.

### Task 23: Declared surfaces: every widget, settings page, open-in entry and top-bar item

**Files:**
- `tools/e2e/surfaces.e2e.mjs` (new; reads the manifests of the installed apps)
- at most four product files

**Facts:**
- Rows AP-129 to AP-178 (50 rows) are unproven.
- They come from what the manifests declare. Whether the shell exposes each surface in one known place is **not established**.

- [ ] **Step 1:** Run the setup. Read how the shell renders widgets, settings, open-in entries and the top bar (`ui/shell/src`). Record where each kind of surface appears.
- [ ] **Step 2:** Write `surfaces.e2e.mjs`. It loads each app's manifest from the running host and asserts, for each declared surface, that it:
  - appears in the shell;
  - opens;
  - shows its content with no console error.

  It must be driven by the manifests, so that a new surface is covered without editing the script.
- [ ] **Step 3:** Fix, hide or mark each failure. To hide a surface, remove it from the manifest and repack. Remember that `pnpm build` repacks the catalog, and `packages/catalog.json` must not be staged.
- [ ] **Step 4:** Finish. Gate the script after two passes.

### Task 24: Agent harness and Portal screens

**Files:**
- `tools/e2e/agent-harness.e2e.mjs` (new)
- `tools/e2e/portal-screens.e2e.mjs` (new)
- at most three product files

**Facts** (unproven rows):

| Area | Rows |
|---|---|
| Agent harness, through the Agent app | AH-11, 14, 15, 24, 45, 46, 47, 48; AP-02; AP-102 to AP-106 (steer, fork, delegate, packs, hooks) |
| Portal screens | PO-22, 24, 25; AH-21, 23, 49–53 (the Portal UIs) |

AH-22, 35–44 and 54 are handled in Task 18. Whether the Agent can run with no real model provider is **not established**.

- [ ] **Step 1:** Run the setup. Find out how the existing Agent tests run a turn with no provider, for example a fake ACP agent (search `apps/agent/test` and `crates/mini-host/tests` for a stub). Use the same method.
- [ ] **Step 2:** Write `agent-harness.e2e.mjs`. It covers:
  - a run that is interrupted and resumed;
  - a parent with a worker;
  - steer, fork and delegate;
  - installing a pack;
  - a hook firing.

  Each case asserts the visible result.
- [ ] **Step 3:** Write `portal-screens.e2e.mjs`, with one case per Portal row. Each one opens the screen against a local Portal with seeded data and asserts what the row describes.
- [ ] **Step 4:** Fix, hide, or mark each failure.
- [ ] **Step 5:** Finish. Gate both scripts after two passes.

### Task 25: Collaboration rows, with `collab.e2e.mjs` in the gate

**Files:**
- `tools/gate.sh`
- `tools/gate.test.sh`
- `tools/e2e/collab.e2e.mjs`
- `tools/e2e/collab-more.e2e.mjs` (new)
- at most one product file

**Facts:**
- The unproven rows are CO-07, 12, 16, 17, 23, 25 and 26. CO-08 is in Task 15, CO-09 in Task 17, and CO-24 in Task 16.
- Row notes:

  | Row | Note |
  |---|---|
  | CO-07 | no Browser capture script |
  | CO-12 | partial credit from `phone_review.rs` |
  | CO-16 | code present |
  | CO-17 | no inbox UI script |
  | CO-23 | the collab browser walkthrough needs `--app dev.mini.browser` |
  | CO-25 | Canvas workshop, no script |
  | CO-26 | `apps/voice/src/ui/Debrief.tsx`, no script |

- `gate-list.txt`: `collab.e2e.mjs` is not gated, for three reasons:
  - it prints INCONCLUSIVE lines for each `--app`;
  - messages-own-bots failed once;
  - the browser walkthrough failed on the "presenter is away" banner.
- Gating it needs list entries that accept arguments.

- [ ] **Step 1:** Run the setup.
- [ ] **Step 2:** Make `gate.sh` accept arguments after the script name in a `gate-list.txt` line. Write the test in `gate.test.sh` first.
- [ ] **Step 3:** Run `collab.e2e.mjs --app <id>` 10 times for each app it supports. Then:
  - establish the causes of the messages-own-bots failure and the "presenter is away" failure, and fix them;
  - make INCONCLUSIVE a failure where a result is required.
- [ ] **Step 4:** Write `collab-more.e2e.mjs` for CO-07, 12, 16, 17, 25 and 26.
- [ ] **Step 5:** Finish. Add the collab lines with their arguments to the gate after two passes each.

### Task 26: Developer and release rows that can be proven now, and a deterministic pack

**Files:**
- `tools/pack-apps.mjs`
- `tools/e2e/developer.e2e.mjs` (new)
- `tools/release-check.sh` (new)
- one test file for the pack

**Facts:**
- Unproven rows:
  - Developer: DV-01, 02, 04 (pack and catalog), 05, 06, 10, 12 and 14. DV-13 is in Task 21.
  - Release: RL-17 (`install.sh`), 19 (signing identity), 20 (minisign), 21 (notices), 22 (SBOM) and 23 (release notes).
- RL-13 to RL-16 (host upgrade, DMG) need the Phase 7 rehearsal. RL-18 (Windows and Linux) is recorded, not gating, per spec line 22.
- Tools that already exist: `tools/test-install.sh`, `make-signing-identity.sh`, `third-party-notices.mjs --check` (in CI at `.github/workflows/build.yml:48`), `test-release-notes.sh`, `create-app.mjs` and `build-dev-docs.mjs`.
- open-items line 45: `pnpm build` rewrites `packages/catalog.json`. The choice is to untrack it or to make the pack deterministic.

- [ ] **Step 1:** Run the setup. Run `pnpm build` twice and compare `packages/catalog.json` with `git diff --stat`. Establish which fields change: timestamps, hashes, or ordering.
- [ ] **Step 2:** Make `pack-apps.mjs` deterministic: stable ordering, no build time, and content hashes only. Add a test that packs twice and compares.
  - Do not stage `packages/catalog.json`. Record in the log that the existing uncommitted diff is kept, and that Vinny decides whether to commit a regenerated catalog.
- [ ] **Step 3:** Write `developer.e2e.mjs`. Using `create-app.mjs`, it creates an app in a temporary directory, builds it, tests it, packs it, installs it on the real host from a local catalog, and opens it. This covers the DV rows.
- [ ] **Step 4:** Write `release-check.sh`, which runs `test-install.sh`, `third-party-notices.mjs --check`, the SBOM step (find it in `build.yml`), `test-release-notes.sh`, and a minisign sign-and-verify of a checksum file with a throwaway key.
  - `make-signing-identity.sh` creates a keychain identity. Run it only against a temporary keychain, if the script supports that (find out). Otherwise leave RL-19 for Phase 7.
- [ ] **Step 5:** Finish. Gate `developer.e2e.mjs` after two passes. Update the rows, and mark RL-13 to 16 "Phase 7" in their notes.

### Task 27: Final: a fresh build, two consecutive full gate passes, and the Phase 3–4 report

**Files:**
- `docs/release/phase-3-4-report.md` (new)
- `docs/release/EVIDENCE.md`

**Facts:** Wave 1 ended with two passes (runs 7 and 8 at `192424c3`, 35 of 35) (`docs/release/phase-3-wave-1.md`).

- [ ] **Step 1:** Run the setup. Confirm with the controller that every earlier task, and any lettered follow-up, is committed.
- [ ] **Step 2:** Fresh build. Run `cargo clean -p mini` (not a full clean; the disk is short), then `cargo build --locked -p mini`, then `pnpm build`. Restore nothing in `packages/catalog.json`, and do not stage it.
- [ ] **Step 3:** Run `GATE_LOG_DIR=docs/release/gate-logs/wave-2-run-1 bash tools/gate.sh --e2e --binary "$BIN"`, then run 2 straight afterwards with no change in between. Both must exit 0.
  - If either fails, stop. Report the failing step and its log; do not change anything.
  - Check each run's DIRTIED block. Only `packages/catalog.json` may appear, and with Task 26 it should not change at all.
- [ ] **Step 4:** Recount EVIDENCE.md with a script, counting rows per status and per area. Every remaining `unproven` row is a failure of this plan. List each one with the task that should have closed it.
- [ ] **Step 5:** Write `phase-3-4-report.md`. It records:
  - what ran, what passed, and what did not run;
  - the counts before (blocked 0, fixed 7, hidden 1, unproven 236, verified 119) and after;
  - every known issue, with its bound;
  - every hidden row, with its mechanism and test (for Vinny's review);
  - each Phase 4 prompt with its evidence;
  - what Phases 5–7 inherit.
- [ ] **Step 6:** Commit the report, EVIDENCE.md and the gate logs, if the logs are small. Otherwise record their paths and do not commit them. Kill every process.

## Not in this plan

- **Phase 5 (build prompts 61–70)** needs these things from this plan:
  - a green gate;
  - gate-list entries that accept arguments (Task 25);
  - the "Not built (Phase 5)" section, from which AH-35 to AH-44 return to the matrix as each prompt is built (Task 18);
  - the `experimental_routes` flag (Task 18). Any prompt from 61–70 that builds on work orders (P51) or hand-offs (P43) must either turn the flag on with proof, or stay out of the beta.
- **Phase 6 (developer path)** needs:
  - the DV rows proven;
  - a deterministic pack;
  - `developer.e2e.mjs` (Task 26) as the baseline for the fresh subagent's walk.
- **Phase 7 (release rehearsal)** needs:
  - RL-13 to RL-16, plus RL-19 if Task 26 could not use a temporary keychain;
  - the P4 matrix across two host versions;
  - `solo.py` and `drill.py` in CI;
  - the walk by an unfamiliar tester (P5);
  - PO-26, if Task 14 could not deploy locally;
  - `NOT-SHIPPED.md` and the hidden list for Vinny's review;
  - Vinny's decisions on the committed `packages/catalog.json`, the signing mode, where the release draft is published, and whether cross-Portal features are in the beta.
