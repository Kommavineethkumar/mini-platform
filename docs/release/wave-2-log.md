# Release hardening, wave 2: log

## Task 1: Collaboration restore never loses an edit silently

**Commits:** 425cb188 (code, tests, design doc); the docs commit that follows it (this entry, open-items).

**Files changed:** `sdk/js/src/collab.ts`, `sdk/js/src/index.ts`, `sdk/js/test/collab-restore.test.ts`, `crates/mini-host/src/portal.rs`, `crates/mini-host/tests/portal_sse_sync.rs`, `crates/mini-host/tests/portal_events_sync.rs`, `docs/design/collaborative-sdk-and-accessibility.md`, `docs/release/open-items.md`.

**Causes found, with evidence:**
- Refused re-send (open-items, the "kept write the portal refuses for good" row). Read from code: in `recover()` (`sdk/js/src/collab.ts`) a re-send the portal answered with 409/403/413/422 was settled as `rejected` and the only trace was `console.error`. The kept write was then dropped from the kept list. Reproduced by a new vitest that the old code fails: the app received no event and the write was gone after a reopen.
- False restore signal at first sign-in or on a re-added account. Read from code: `epoch_changed` (`crates/mini-host/src/portal.rs`) counted the first epoch it saw for `(account, org)` as a change when no epoch had been saved, and `forget_event_sync` deletes the saved epoch. Reproduced by `a_first_sign_in_is_not_a_restore` and `an_account_added_back_to_an_unchanged_portal_is_not_a_restore`, which failed before the fix with `restored: true`.

**Fix:**
- SDK: a refused re-send is kept on the device in an unsent list (kv `collab/v1/u/<scope>/<room>`, team rooms). The room emits a typed `unsent` event `{ writes, message }` with a sentence the app can show as it is. `room.unsent()` and `room.discardUnsent(ids?)` read and release the list. Nothing in the list is re-sent on its own. The console line stays.
- Host: at sign-in, `record_signin_epochs` reads each org's feed once (`limit=1`, `since` omitted; an existing request, no wire change) and saves the epoch. The cursor's existing `since` is kept. If that read fails nothing is saved, and the first poll behaves as before (the safe side). `SigningIn` stops the event sync from polling while the epochs are being recorded.

**Commands and results:**
- `npx vitest run test/collab-restore.test.ts` (sdk/js): all pass, including the new 409 case and the conflict case, which now checks the write is kept.
- `cargo test -p mini-host --locked --test portal_sse_sync --test portal_events_sync`: 9 passed and 5 passed. Each run alone 10 times: no failures.
- `pnpm typecheck`: exit 0. `pnpm lint`: exit 0. `npx vitest run` (sdk/js): 55 files, 1092 tests passed.
- `bash tools/gate.sh --fast` run 1: FAIL test. ui/shell had 2 failures and apps/agent also failed, while another session was building on this machine. Neither package was touched. Re-run alone: ui/shell 2308 passed / 8 skipped, apps/agent 1777 passed / 5 skipped.
- `bash tools/gate.sh --fast` run 2: exit 0 (check-case, typecheck, lint, test 76s, cargo-test 175s all PASS).

**Rows changed:** EVIDENCE.md has no row for this task, so none changed. open-items.md:
- "kept write the portal refuses for good" (Task 9 residual): open → FIXED (Task 1, 425cb188).
- "false restore signal": open → PARTLY FIXED (Task 1, 425cb188), now limited to upgraded hosts and a failed sign-in read.

**What is left:**
- A cursor that an older host saved without an epoch still signals a restore on its first poll after an upgrade. The same happens when the sign-in feed read fails.
- No shipped app listens for `unsent` yet (canvas, teamboard and portal rooms). The edit is kept and the SDK tells the app, but a person sees it only once the app shows it.
- The other two Task 9 residual rows (the room deleted before the backup, and quitting mid re-send) are not covered by this task's tests and stay open.

## Task 2: Upgrade, rollback and disable stop the app's owned work; uninstall leaves the async runtime

**Commits:** d202e6b8 (code and tests); the docs commit that follows it (this entry, open-items).

**Files changed:** `crates/mini-host/src/apps.rs`, `crates/mini-host/src/updates.rs`, `crates/mini-host/src/api.rs`, `crates/mini-host/src/portal.rs` (the `disconnect` call site only), `crates/mini-host/tests/uninstall_owned_work.rs`, `docs/release/open-items.md`.

**Causes found, with evidence:**
- `updates::rollback` (updates.rs:717) and `apps::finish_install_with` (apps.rs:915) replaced the installed copy with `app_upsert` and never called `stop_owned_work`, so the old code's terminals, worker calls and UI calls kept running. The new tests failed before the fix with "the worker call of dev.test.up/dev.test.rb is still waiting".
- `apps::set_enabled` (apps.rs:1107) deleted tokens and sessions but stopped nothing ("the worker call of dev.test.off is still waiting").
- `portal::disconnect`, `delete_workspace` (api.rs) and `enable`/`disable` called blocking code on the async runtime; on a one-thread runtime the shell's hang-up never arrived ("disable: the hang-up never appeared"). `disconnect` also discarded uninstall errors (`let _ =`).
- Two uninstalls of one app at the same time both answered 200 and both removed it.

**Fix:**
- `stop_owned_work(.., Sweep::Fail)` before the upsert in `finish_install_with` and `rollback`; a terminal that will not close keeps the old version (grants restored, new files dropped; probation kept), though its worker calls were already stopped and its terminals asked to close (that work is not restarted). The Fail message reads "A terminal of {name} did not close, so the change was not made. Its worker calls were stopped and its terminals were asked to close; try again." (fix round 1)
- `set_enabled(false)` ends the app's work before the switch when no other install of the id stays on; otherwise it keeps the old token and session clean-up.
- `apps::app_lock(id)`: one lock per app id over uninstall, install/update, rollback and enable/disable.
- `disconnect` runs the uninstalls on `spawn_blocking` and returns 409 `apps_not_removed` (account kept) if any fails; since fix round 1 it signs out at the Portal and deletes the vault token only after every app is gone, so a refused disconnect leaves the account signed in; `delete_workspace`, `enable`, `disable` and `app_started` go through `blocking()`.

**Commands and results:**
- `cargo test -p mini-host --locked --test uninstall_owned_work`: 5 new tests failed before the fix; after it, 11 of 11 pass, and 20 of 20 runs in a row pass.
- `cargo test -p mini-host --locked`: exit 0. `pnpm lint`: exit 0 (lint-ratchet ok).
- `bash tools/gate.sh --fast`: all steps passed (check-case, typecheck, lint, test 82s, cargo-test 221s).
- Fix round 1: four refusal tests (`a_refused_upgrade_keeps_the_old_version_grants_and_files`, `a_refused_disable_leaves_the_app_on`, `a_refused_rollback_keeps_the_probation`, `a_refused_disconnect_keeps_the_account_and_its_token`) drive a terminal that will not close through a test terminal backend that ignores the hang-up. Before the fix 4 failed (old message; token gone after the 409); after it 15 of 15 pass, 20 of 20 runs. `cargo test -p mini-host --locked`: 675 passed. `bash tools/gate.sh --fast`: all steps passed on the second run (the first failed once in `schedule_durable`, untouched; it passed 5 of 5 alone).

**Rows changed:** EVIDENCE.md has no row for upgrade, rollback or disable stopping an app's work, so none changed. open-items.md: lines 52 (rollback), 53 (upgrade), 54 (disable), 58 (disconnect) and 60 (workspace delete, concurrent uninstalls): open → FIXED (Task 2, d202e6b8).

**What is left:**
- Lines 55-57 (a request in flight when stop runs, tokens left by a failed `app_delete`, per-scope work) are outside this task and stay open.
- Disabling one scope while another install of the same id stays on does not stop the work, since work belongs to the id, not the scope (the same rule as uninstall).
- No e2e script drives upgrade, rollback or disable against owned work; the proof is the Rust tests above.

## Task 3: Designed refusals reach the person as plain text; a request in flight during removal (held)

**Commits:** 4c1b90be (code and tests); the docs commit that follows it (this entry, open-items).

**Files changed:** `apps/focus/src/worker.ts`, `apps/focus/src/App.tsx`, `apps/focus/test/worker.test.ts`, `apps/focus/test/ui.test.tsx`, `crates/mini-runtime/tests/worker.rs`, `tools/e2e/focus.e2e.mjs`. No edit to `dispatch.rs`, `mini-caps` or `mini-contract`.

**Hold (Step 3):** the main checkout still lists ` M crates/mini-caps/src/kv.rs`, ` M crates/mini-caps/src/model/wire.rs`, ` M crates/mini-caps/src/pty_stream.rs`, ` M crates/mini-host/src/dispatch.rs`, so the creation check for an app being removed was not written. open-items line 55 is marked still held.

**Causes found, with evidence:**
- `apps/focus/src/worker.ts:127` threw a plain `Error("A focus block is already active")`. The runtime maps a thrown error without a known Mini `code` to `worker_error`, which `crates/mini-contract/src/lib.rs` maps to 500. On the real host, before the fix, the new e2e check saw `500 {"code":"worker_error",...}`.
- `apps/focus/src/App.tsx` showed `String(e)`, so the person read `MiniApiError: ...` (the class name before the message).

**Fix:**
- The worker throws the refusal with `code: "conflict"`. The runtime already keeps a known code (`caught_to_error` in `crates/mini-runtime/src/lib.rs`), so no runtime or host change was needed: the host answers 409 `conflict` with the same message.
- `App.tsx` shows the error's message through one helper (`errorText`) at every error site.

**Commands and results:**
- `npx vitest run` in `apps/focus`: worker tests 13 of 13, UI tests 37 of 37 (both new tests failed first).
- `cargo test -p mini-runtime --locked --test worker typed_refusals_keep_their_code_and_crashes_stay_worker_errors`: pass (an unknown code and a crash stay `worker_error`).
- `node tools/e2e/focus.e2e.mjs --binary "$BIN"`: fail before the fix (500), then 3 of 3 runs pass, 4 of 4 checks each. The script now allows exactly the one expected 409 console line.
- `bash tools/gate.sh --fast`: all steps passed (check-case, typecheck 27s, lint 5s, test 86s, cargo-test 252s).

**Rows changed:** open-items.md line 61 (Focus refusal) is struck as fixed, and line 55 is marked still held, with the check's output. EVIDENCE.md rows AP-46 to AP-48 and XA-01 cite the same script and stay `verified`; no row covers the refusal, so none changed.

**What is left:**
- Line 55 (a request in flight during removal can still start work) waits for the main checkout's `dispatch.rs`/`mini-caps` edits to land.
- Other apps that throw plain `Error`s for designed refusals still surface as 500; only Focus was in scope.

## Task 4: the browser engine loses no profile data when it is force-killed after an idle stop

**Commits:** `f92254e9` (test), then the docs commit that adds this entry.

**Files changed:** `crates/mini-host/tests/engines.rs` (new test and a log capture), `docs/release/open-items.md` (line 67), `docs/release/wave-2-log.md`. No product code changed.

**Where the code really is:** `launchcheck::reap_orphan` is at `crates/mini-host/src/engines/launchcheck.rs:358` (macOS; the Linux version is at 389) and is called at `chromium.rs:534`. `STOP_GRACE` (3 s) is at `chromium.rs:45`. The replacement browser's `STOP_GRACE × 3` wait is at `chromium.rs:93` (`exited`, awaited at 410). The idle stop's close → SIGTERM → SIGKILL steps are at `chromium.rs:671-680`.

**The test:** `an_idle_stop_followed_at_once_by_a_new_start_keeps_the_profile`. It reuses the file's `start`/`install`/`wv`/`wait_loaded` setup and `MINI_ENGINE_IDLE_MS=1500`. A page writes a cookie, `localStorage` `t4` and a generated 2,000,000-character value, then closes. When the browser leaves the running list (the idle stop begins), a new page on the same profile is opened at once. A thread polls the old pid every 10 ms for its exit time. The reap is detected from the host's own log line (`stopped a browser from an earlier run...` with that pid), captured through a tracing writer. The test asserts that the reap did not fire and that the data matches exactly. The existing checks (`a_browser_left_running_by_an_earlier_run_is_stopped_before_the_next_start`, the project-profile test) cover other paths, so nothing is duplicated.

**The cause found:** none, because there is no loss. The old Chrome exits on `Browser.close` within 73 ms, so the 9 s wait and the reap are never reached.

**The 10 runs** (`cargo test --locked -p mini-host --test engines an_idle_stop_followed -- --nocapture`; load average 1/5/15 min read just before each run):

| Run | Load | Exit ms | Ended by | < 9 s | Reap | Cookie | Small | 2 MB |
|---|---|---|---|---|---|---|---|---|
| 1 | 6.50 9.57 15.73 | 73 | close | yes | no | ok | ok | ok |
| 2 | 6.50 9.57 15.73 | 72 | close | yes | no | ok | ok | ok |
| 3 | 6.22 9.47 15.66 | 25 | close | yes | no | ok | ok | ok |
| 4 | 5.96 9.36 15.58 | 0 | close | yes | no | ok | ok | ok |
| 5 | 5.96 9.36 15.58 | 24 | close | yes | no | ok | ok | ok |
| 6 | 5.96 9.30 15.53 | 25 | close | yes | no | ok | ok | ok |
| 7 | 5.96 9.30 15.53 | 48 | close | yes | no | ok | ok | ok |
| 8 | 6.13 9.28 15.48 | 60 | close | yes | no | ok | ok | ok |
| 9 | 6.20 9.24 15.43 | 12 | close | yes | no | ok | ok | ok |
| 10 | 6.20 9.24 15.43 | 12 | close | yes | no | ok | ok | ok |

An earlier single run at load 7.00 gave 12 ms, close, no reap, all ok. In runs 1-10 the new page opened 328-504 ms after the stop began. "Exit 0 ms" means the pid was already gone at the first poll. **Load caveat:** the load was about 6, not the 23 seen earlier. These times say nothing about a machine at load 23. A slow exit under heavy load was not observed, and it was not ruled out.

**Commands and results:**
- `pnpm lint`: exit 0 (lint-ratchet ok: biome 12466, clippy 98).
- `cargo test -p mini-host --locked`: exit 0, 48 test binaries, 676 passed, 0 failed, 7 ignored (engines 13 of 13).
- `bash tools/gate.sh --fast`, run 1 (load 10.12): exit 1. Only `test` failed (79 s), in `apps/browser` vitest, which this task did not touch; the gate's output does not name the failing test. `npx vitest run` in `apps/browser` straight after: 69 files, 1065 of 1065 passed. Unexplained; recorded here, and no test changed.
- `bash tools/gate.sh --fast`, run 2 (load 8.13 at start, 17.34 at end): exit 0, all steps passed (check-case, typecheck 22 s, lint 3 s, test 77 s, cargo-test 183 s).
- No e2e script was added or changed.
- `pgrep -fl "mini serve|chrom|vite|mini-portal"`: none of mine.

**Rows changed:** open-items.md line 67 went from "open: possible data loss in a rare path, not observed" to a bounded known issue (rate 0 of 11, trigger, effect, why it is not a blocker). EVIDENCE.md: no row covers this path. AP-08 (the Chromium core task) needs a download e2e that this test does not give, so no row changed.

**What is left:** a slow exit at high load was not reproduced. The test prints a `T4RUN` line on every run, so a run at load 20+ would add that evidence. The `apps/browser` vitest failure in gate run 1 is unexplained.

## Task 5: Intermittent JavaScript failures (2026-11-24)

**Terminal console warning.** The emitter is xterm 6.0.0 `src/common/TaskQueue.ts:93` (`PriorityTaskQueue` / `IdleTaskQueue`): a `console.warn` when one idle-time task runs more than 20 ms past the browser's deadline. No Mini code is on that path. Loops of `node tools/e2e/terminal.e2e.mjs --binary "$BIN"`:

| Batch | Runs | Passed | Failed | Slowest | Load at start | Load at end | "allotted" seen |
|---|---|---|---|---|---|---|---|
| quiet (the machine was busy) | 20 | 20 | 0 | 10.2 s | 17.22 17.53 16.67 | 11.62 15.20 15.87 | 0 |
| beside `pnpm test` looping | 20 | 20 | 0 | 15.3 s | 11.21 14.99 15.79 | 43.78 28.38 21.29 | 0 |
| after the filter, beside `pnpm test` | 20 | 20 | 0 | 11.4 s | 4.11 11.80 15.70 | 24.27 18.73 18.02 | 0 |

It did not reproduce in 60 runs, so the rate actually seen is 1 in 66, counting Task 10's six runs. Change: `terminal.e2e.mjs` lets through exactly `[dev.mini.terminal] warning: task queue exceeded allotted deadline by <n>ms` (`XTERM_DEADLINE`, which cites open-items.md), and any other warning or error still fails.

**admission-fencing timeout.** The test waits on no timer, poll or clock. Its setup makes about 800 full-list rewrites (201 `ensureDeadLetter`, then 600 fences), so the setup is quadratic. Product code is bounded: `MAX_DEAD_LETTERS = 200` (bot-engine.ts:676) and `MAX_DEAD_LETTER_FENCES = 500` (:684) cap the value at 701 entries. Production calls `ensureDeadLetter` once per dead letter (worker.ts:742, 1107, 1194; resume.ts:227, 275; store.ts:1154), and one call at the cap measured median 0.63-0.96 ms, max 7.4 ms, at load 19-22. Loops of `vitest run test/admission-fencing.test.ts`:

| Batch | Runs | Passed | Failed | Slowest whole run | This test | Load at start | Load at end |
|---|---|---|---|---|---|---|---|
| alone | 20 | 20 | 0 | 3960 ms | 696-1023 ms | 11.71 | 11.05 |
| beside `bash tools/gate.sh --fast` | 20 | 20 | 0 | 4878 ms | 703-1456 ms | 8.41 | 9.40 |
| after the fix, beside the gate | 20 | 20 | 0 | 7473 ms | 703-1340 ms | 15.41 18.45 18.76 | 15.29 17.97 18.56 |

Fix (test only): an explicit 20 s timeout, with the measurements beside it in a comment. No product code changed.

**Rows changed:** open-items.md line 64 went from cause not established to a bounded known issue (library notice), and line 68 went from intermittent under load to fixed (test timeout; product bounded). EVIDENCE.md: AP-84 and AP-86 (and the third mention) now name the cause, and their statuses are unchanged. Logs: `/private/tmp/claude-502/t5/`.

## Task 5 gate result (run during Task 6 on f395d5ce)

Task 5's report had no gate result. Task 6 ran `bash tools/gate.sh --fast` once on f395d5ce before changing any file (`git status --short` showed only ` M packages/catalog.json`), from a fresh cargo target directory (built with `cargo build --locked -p mini` and `pnpm build` first).

| Run | Started | Ended | Load at start | Load at end | Exit | Failing step |
|---|---|---|---|---|---|---|
| 1 | 19:23:15 | 19:28:38 | 15.18 14.54 15.81 | 7.40 11.75 14.35 | 1 | `test` (65 s): `apps/browser` `src/viewHandoff.startup.test.ts` "applies hand-offs queued before the listener existed after the init params, in order, answering each only once applied" |

Steps: check-case, typecheck, lint, cargo-test (211 s) passed; `test` failed. The failure: `AssertionError: expected [ [ 'h0', { received: true, …(1) } ] ] to deeply equal [ …(2) ]` at `viewHandoff.startup.test.ts:58:96`: all three params had been applied (line 56 passed), but only `h0` had been answered when the test looked, 40 ms after wiring the listener; `h1` was missing. The other 1064 `apps/browser` tests passed. This is one of the tests Task 6 covers (open-items line 69). One run only; it was not re-run before Task 6's changes. Logs: the scratchpad's `t6logs/gate0.log` and `t6logs/gate0-steps/`.

## Task 6: Intermittent Rust and browser-test failures (2026-11-24)

Where the tests really are (the brief's lines had drifted): `crates/mini-host/tests/schedule.rs:181` `set_list_fire_and_record_activity` (the failing assertion is now line 212); `crates/mini-host/tests/engines.rs:938` `frames_report_the_real_size_of_the_picture_at_a_display_scale_of_two` and `:1175` `create_binds_header_reports_navigation_failure_and_updates_inspector_title`; `crates/mini-caps/src/git.rs:985` `worktrees_are_created_listed_and_removed` (a unit test, not in `tests/`); `apps/browser/src/viewHandoff.startup.test.ts` (in `src/`, not `test/`).

Every batch ran one test at a time from a frozen copy of the test binary (Rust) or `pnpm exec vitest run <file>` (browser). "Beside the gate" means one `bash tools/gate.sh --fast` started with the batch; all six such gates exited 0.

| Test | Batch | Runs | Passed | Failed | Slowest | Load at start | Load at end |
|---|---|---|---|---|---|---|---|
| schedule | alone | 30 | 30 | 0 | 0.122 s | 3.15 9.48 13.27 | 3.22 9.39 13.21 |
| schedule | beside the gate | 30 | 30 | 0 | 0.167 s | 22.79 12.93 14.22 | 22.79 12.93 14.22 |
| schedule (fixed) | alone | 30 | 30 | 0 | 0.113 s | 6.95 12.42 12.65 | 6.64 12.26 12.59 |
| engines frames | alone | 30 | 30 | 0 | 0.911 s | 5.76 9.56 12.57 | 6.89 9.60 12.53 |
| engines frames | beside the gate | 30 | 30 | 0 | 1.351 s | 18.14 11.76 13.10 | 29.42 15.01 14.23 |
| engines inspector title | alone | 30 | 30 | 0 | 0.961 s | 8.14 11.47 12.91 | 7.60 11.19 12.78 |
| engines inspector title | beside the gate | 30 | 30 | 0 | 1.601 s | 20.04 13.50 13.50 | 27.70 15.90 14.36 |
| whole engines suite (both tests inside) | alone | 30 | 30 | 0 | 10.453 s | 4.35 8.83 11.33 | 14.58 14.48 13.35 |
| mini-caps worktrees | alone | 30 | 30 | 0 | 0.248 s | 9.91 12.61 13.26 | 9.12 12.40 13.18 |
| mini-caps worktrees | beside the gate | 30 | 30 | 0 | 0.627 s | 24.92 15.36 14.17 | 28.04 16.54 14.62 |
| viewHandoff | alone | 30 | 30 | 0 | 1.226 s | 6.68 11.22 12.71 | 6.65 10.74 12.48 |
| viewHandoff | beside the gate | 30 | 30 | 0 | 2.607 s | 20.37 13.11 13.20 | 17.80 13.64 13.40 |
| viewHandoff (fixed) | alone | 30 | 30 | 0 | 1.022 s | 5.12 10.54 11.91 | 4.55 9.88 11.62 |
| viewHandoff (fixed) | beside the gate | 30 | 30 | 0 | 2.500 s | 23.59 13.30 12.71 | 21.23 14.37 13.15 |

No batch failed. The only failure seen during Task 6 is the viewHandoff one in the gate run above (Task 5 gate result).

**schedule: cause established, fixed (test only).** The clock cannot be injected: `mini_contract::now_ms()` reads `SystemTime::now()` and has no test seam. The zone can be chosen, which gives the same control. With `r2` at "weekdays 08:30" and a zone that puts the local time at 08:29 on a weekday, the unchanged test fails at once, with the recorded message: `panicked at crates/mini-host/tests/schedule.rs:212:5`, `left: 2`, `right: 1`. Both schedules are due at `next`, so `run_schedules(next)` runs two. Fix: `r2`'s zone is now computed from the clock so that it is about 20:30 there, which puts 08:30 about 12 hours away from `next` whatever the time. All the test's assertions are unchanged.

**viewHandoff: cause established, fixed (test only).** After wiring the listener, the test waited a flat `tick(40)`. The work it waited for is a chain: the init params (a 3 ms timer), then for `h0` and then `h1`: a KV read, a 3 ms timer, a KV read and write, and the answer posted back through the `MessageChannel`. With the machine idle, a `tick(12)` still passes; `tick(9)` fails with the gate's message word for word (`expected [ [ 'h0', { received: true, …(1) } ] ] to deeply equal [ …(2) ]`), and `tick(6)` and `tick(3)` fail earlier (`log` is `[a, b]` and `[a]`). At gate load the chain ran past 40 ms. The race: a fixed time against the last answer's arrival. Fix: `vi.waitFor` waits until two answers have arrived (5 s cap); the exact assertions after it are unchanged. No product code changed.

**engines frames, engines inspector title, mini-caps worktrees: not reproduced, bounded known issues; tests unchanged and not ignored.** Each had 0 failures in 60 runs (90 for the two engines tests, counting the whole-suite batch). Before: 1 in 30 each for the two engines tests (Task 11a, under load). The worktrees test failed once in Task 9's gate. The ledger does not say how many gate runs Task 9 made. It passed in Task 10's six gate runs and in these 60, plus the six gates run here.

**Checks:** `cargo test -p mini-host --test schedule --locked`: 3 passed. `pnpm typecheck` in `apps/browser`: exit 0. `pnpm lint` in `apps/browser` did not run: it needs JDK 17 and this machine has 11. The gate's own lint step is what counts here. `cargo clippy -p mini-host --tests -- -D warnings` fails in `mini-contract` (8 errors, such as `too_many_arguments`), a crate this task did not touch; that is not the project's check.

**Rows changed:** open-items.md line 69 (viewHandoff fixed; worktrees a bounded known issue), line 75 (fixed, cause confirmed by forcing the zone), line 76 (bounded known issue). Logs: the scratchpad's `t6logs/` (`*.summary`, `*.runs`, `*.cur.log`, `gatelogs.*`).

## Task 7: What a Portal live refresh costs in requests (2026-11-24)

**Where the code really is** (at adbb5cc8; the brief's lines had drifted):
- The window event: `apps/portal/src/session.tsx:136` sends `mini:portal.invalidate` once per coalesced flush. The coalescer is `createCoalescer` in `apps/portal/src/live.ts:48` (400 ms).
- The reload on every flush: `apps/portal/src/kitx.tsx:82-84`. Every mounted `useResource` adds a window listener that reloads it on any `mini:portal.invalidate`, whatever the scopes are.
- The second reload: `useLive` (`session.tsx:43`) lets a section reload a resource on a scope. Home does this at `sections/Home.tsx:55-58`, and `BlockedEscalation` does it at `sections/BlockedEscalation.tsx:21-22`. A resource with both is fetched twice in one flush.

**How it was measured:** `tools/e2e/portal-refresh-cost.e2e.mjs` runs against the real binary (debug `mini` built from this tree) and a disposable Portal on loopback. Alice has an org and a workspace. `mini serve --dev` runs with Portal installed, and system Chrome (playwright-core) shows Portal's Home screen in the host's shell. Every GET to the host is recorded with `page.on("request")`, along with the frame that sent it.

How a GET is tied to a flush: each run starts a new Chrome and opens Home. It then waits for 2000 ms with no GET at all. Next it makes the change through Alice's own Portal API token, not the host. It counts the Portal API GETs (`/api/v1/portal/...`) sent within 3000 ms of the change; for the burst, that is from the first change to 3000 ms after the last. The script then checks that the next 2000 ms have no Portal API GET; every run passed that check. The change is one task assigned to Alice; the burst is 10 such tasks, one every 200 ms (spread 1804-1807 ms). A new Chrome each run is needed because system Chrome on this Mac is sent SIGTERM about 30 s after it launches (EVIDENCE.md SH-28): an earlier version that used one Chrome for all six runs lost its page during burst run 3.

**Before (adbb5cc8), 3 runs each:**

| Scenario | Run 1 | Run 2 | Run 3 |
|---|---|---|---|
| one change: Portal API GETs | 14 | 14 | 14 |
| 10 changes in 2 s: Portal API GETs | 53 | 53 | 53 |

One flush, by path. Every GET was sent 407-410 ms after the change, so they all belong to one flush:

| Path (`/api/v1/portal/{account}` prefix) | GETs | Why |
|---|---|---|
| `/orgs/{org}/tasks?assignee=me` | 2 | Home `tasks`: window listener plus `useLive(["tasks"])` |
| `/orgs/{org}/blocked-decisions?routedToMe=true` | 2 | `BlockedEscalation`: window listener plus `useLive(["tasks"])` |
| `/orgs/{org}/notifications` | 2 | one from Portal's `CollaborationInbox` (`useLive(["tasks"])`), one from the host shell's top-bar inbox (frame `/`, `ui/shell/src/state/inbox.ts:46`) |
| `/orgs/{org}/audit?limit=60` | 1 | Home announcements: window listener, scope not touched |
| `/orgs/{org}/policy` | 1 | window listener, scope not touched |
| `/orgs/{org}/skills` | 1 | window listener, scope not touched |
| `/orgs/{org}/snapshots?limit=5` | 1 | window listener, scope not touched |
| `/orgs/{org}/templates/effective?workspace={ws}` | 1 | window listener, scope not touched |
| `/catalog?org={org}&workspace={ws}` | 1 | window listener, scope not touched |
| `/me/access-notices` | 1 | `AccessNotices`: window listener, scope not touched |
| `/me/federation` | 1 | `FederationSettings`: window listener, scope not touched |

Of the 14, 13 come from the Portal frame and 1 from the shell. The burst count is 53 in every run: four Portal flushes of 13 GETs each, plus one shell inbox GET. With the GETs grouped by time from the first change, run 1 had flushes at +400, +1000, +1400 and +2000 ms; run 2 at +400, +800, +1400 and +2000 ms; run 3 at +400, +1000, +1600 and +2200 ms. The coalescer (`live.ts:48`) starts its 400 ms timer on the first change after a flush, so with a change every 200 ms the flushes come 400-600 ms apart.

So the cost is real. A change to tasks reloads 8 resources that do not depend on tasks, and 2 resources are fetched twice. The shell's inbox GET belongs to the host shell, not to Portal, and Task 7 does not change it.

### After the fix

The fix is in `apps/portal/src/kitx.tsx`. `useResource` takes an optional fourth argument, `live`: the scopes the data depends on. Its window listener now reloads only when the flush's `detail.scopes` includes one of them (`flushReloads`). A resource that declares nothing reloads on every flush, as before, and so does a flush that names no scopes. On Home, the resources that also reloaded through `useLive` (tasks, snapshots, policy and skills, catalog and template in `Home.tsx`, and `BlockedEscalation`) now declare those scopes instead, and the `useLive` calls are gone, so each is fetched once and only for its own scope. The announcements declare `["tree"]`, `AccessNotices` `["members", "tree"]` and `FederationSettings` `["tree"]`, the scopes the host sends when their data changes (`crates/mini-host/src/portal.rs`, `effects_of`). `apps/portal/src/live-reload-count.test.ts` mounts Home's resources and counts the reloads for each scope.

The same script, unchanged except for its bounds, on the same scenario, with the Portal package rebuilt from the fix:

| Scenario | Run 1 | Run 2 | Run 3 |
|---|---|---|---|
| one change: portal API GETs | 4 | 4 | 4 |
| 10 changes in 2 s: portal API GETs | 13 | 16 | 13 |

The four GETs of one flush, all at +415 ms: `/orgs/{org}/notifications` from the shell, and from Portal `/orgs/{org}/notifications`, `/orgs/{org}/tasks?assignee=me` and `/orgs/{org}/blocked-decisions?routedToMe=true`, each once. No path is fetched twice. In a burst, each Portal flush is 3 GETs. The burst count varies with how many flushes the 400 ms coalescer makes of a 2 s burst (four or five, grouped by time: 3+3+3+3+1 or 3+3+3+3+4).

The script now fails above 4 GETs for one change and 16 for the burst, and it is in `tools/e2e/gate-list.txt`. Three runs with the bounds, invoked as the gate invokes it, passed 8 of 8 with exit 0: 4, 4, 4 with 16, 13, 13; 4, 4, 4 with 13, 16, 13; 4, 4, 4 with 13, 13, 13.

Not measured: a project screen (only Home is scripted), and a slow server. Resources on other screens declare no scopes and still reload on every flush.

## Task 8: Portal live refresh on every screen and in the desktop app (2026-11-24)

**Re-runs before any change (HEAD 8e5b605f).** A fresh cargo target (`CARGO_INCREMENTAL=0`, 323 crates compiled), `cargo build --locked -p mini && pnpm build`, then on that binary:

| Script | Result |
|---|---|
| `tools/e2e/partner-review.e2e.mjs` (the existing live-refresh proof; not re-run after Task 7's fix until now) | 10/10 checks ok, exit 0, including "a server-side change appears on Alice's open Portal Home without a reload" |
| `tools/e2e/portal-refresh-cost.e2e.mjs`, run 1 | 8/8 ok, exit 0; one change 4, 4, 4; 10 changes 13, 13, 13 |
| `tools/e2e/portal-refresh-cost.e2e.mjs`, run 2 | 8/8 ok, exit 0; one change 4, 4, 4; 10 changes 13, 13, 13 |
| `tools/e2e/portal-refresh-cost.e2e.mjs`, run 3 | 8/8 ok, exit 0; one change 4, 4, 4; 10 changes 13, 13, 13 |

**Cause found.** Every flush reloaded the open screen, but a change to a milestone or a project update never caused a flush: `effects_of` in `crates/mini-host/src/portal.rs` mapped no scope for `milestone.*` and `project_update.*`, so Roadmap and the project sheet's Milestones and Check-ins tabs had nothing to refresh on. People and Approvals' blocked decisions cannot refresh live for a different reason: the Portal's event feed (`crates/mini-portal/src/events.rs`) carries no member, invite, escalation or decision events, so the host is never told. Ruling 19: that is a privacy decision for the owner, so `events.rs` is not changed and both are recorded as known issues.

**Changes.**
- `crates/mini-host/src/portal.rs`: `milestone.created/updated/deleted` and `project_update.created/updated/deleted` map to `tasks` (the scope these screens already read); a unit test case in `actions_map_to_the_caches_they_stale` covers them.
- `apps/portal/src/sections/Projects.tsx`, `Roadmap.tsx`, `ProjectSheet.tsx`, `ProjectHome.tsx`, `Shared.tsx`: each resource declares `live` (its scopes) in place of a separate `useLive` reload, the shape Task 7 used on Home (ruling 19, item 3).
- `tools/e2e/portal-live.e2e.mjs` (new, in `tools/e2e/gate-list.txt`): opens each screen in Chrome, makes one change through a second session (Alice's Portal API token), and checks it is shown within 3000 ms with no frame navigation, or, for the two known issues, not shown within 3000 ms and shown after a navigation. On Shared it also checks a hidden tab, an offline page and a change in another scope.

**Results after the change** (same binary build, rebuilt after the change):

| Script | Result |
|---|---|
| `portal-live.e2e.mjs`, run 1 | 12/14; two script faults (the project sheet's Home case changed a report the screen does not list; the another-scope case counted GETs from before the change). Both fixed in the script. |
| `portal-live.e2e.mjs`, runs 2, 3, 4 | 14/14, exit 0 each. Live in 417 to 432 ms: Home, Projects cards, Projects roadmap, project sheet Milestones, Check-ins and Home, Shared. Hidden tab catches up 420 to 424 ms after showing; offline catches up 514 to 521 ms after the network returns; a task change sends one notifications GET and no snapshots GET. People and Approvals not shown within 3000 ms, shown 664 to 699 ms after a navigation (known issue). |
| `partner-review.e2e.mjs` | 10/10, exit 0 |
| `portal-refresh-cost.e2e.mjs`, runs 1 to 3 | 8/8, exit 0 each; one change 4, 4, 4 each; 10 changes 13, 16, 13 / 13, 13, 16 / 16, 13, 13 (before: 13 every run). The bound is 16, so this passes; 16 is three more GETs than before in one of three bursts per run. Cause not known: this script stays on Home, whose code Task 8 did not change, and its burst makes only task changes. A guess, not checked: the 10 changes split into one more flush. Not investigated further. |

**Desktop app.** Not verified. Read from code: `Ready::shell_eval` (`crates/mini-desktop/src/app.rs`) evaluates in the shell document only, and Portal runs in an app iframe sandboxed without `allow-same-origin` (`ui/shell/src/frame/AppFrame.tsx`), so a script cannot read Portal's DOM from the shell; `crates/mini-desktop/src/auto_mac.rs` attaches only to native Browser pages and has never run on a Mac; `tools/desktop-check.sh` is Linux only. No manual walk was done; steps for a person are in `docs/release/open-items.md`.

## Task 9: Prompt 2, reopen restores the workspace, and Terminal says "Session ended" (2026-11-24)

**Setup.** HEAD e93d7306, an empty cargo target (`CARGO_INCREMENTAL=0`), `cargo build --locked -p mini && pnpm build`. The P2 brief is `prompts/mini-platform-handoff.md` lines 20-25 in the main checkout. `audit-a.md` was where the dispatch expected it: `docs/release/prompts/audit-a.md`. `startRealHost` was at `tools/e2e/lib.mjs:24` as the brief said; it is now at line 26.

**P2 acceptance checks (the brief's words), with what Task 9 verified.**

| P2 check | Result |
|---|---|
| "Quit and reopen two distinct workspaces." | **Verified**: `reopen.e2e.mjs` arranges two workspaces, stops the host, closes Chrome, restarts the host on the same profile and opens a new window. |
| "Verify which layout, tabs, editor position and agent state return." | Layout and open apps: **verified** (same mode, apps and pane ids from the host; every pane on screen). Editor: **verified** for the open file and its text; the cursor position is not checked. Terminal tabs and splits: **verified**. Agent state: **not checked**; the script opens no Agent (EVIDENCE AP-03 stays unproven). |
| "Distinguish saved layout and metadata, reattached live sessions, and processes that actually stopped" / "never restore a stale 'running' state or silently restart a terminal command" | **Verified for Terminal**: sessions do not survive a host restart; each pane whose session is gone keeps its place, says "Session ended" and offers "New session"; nothing starts until the person clicks it, and then a working shell starts in that pane. |
| "Compare the Home Desk Resume entry and a Focus Stack reopen as concepts" | **Decision recorded** in `docs/PARITY.md` (section 7, item 10): out of scope for the beta; neither exists as code. |
| "Produce a parity/restore table and the smallest scoped fixes or decision needed" | This table, the PARITY rows and EVIDENCE SH-03, AP-03, AP-42, AP-87. |
| "Exercise Browser, Editor, Terminal, agent panel, top bar, keyboard focus, and different pane resizing" | Not part of Task 9's five items; Browser, the agent panel and resizing across a restart are not checked. |

**audit-a.md items.**
1. Restart e2e: `tools/e2e/lib.mjs` gains `stop()` (ends the host, keeps the profile) and `restart()` (starts it again on the same profile and port and refreshes `shellToken`); `close()` and what `startRealHost` returns are unchanged. Three existing scripts on the same binary: `editor.e2e.mjs` 14 ok, `terminal.e2e.mjs` 11 ok, `notes.e2e.mjs` 10 ok, all exit 0. `portal-refresh-cost.e2e.mjs` and `portal-live.e2e.mjs` do not import `lib.mjs` (grep finds no reference), so the change cannot affect them.
3. Terminal after restart: `restoreTabs` in `apps/terminal/src/layout.ts` (unit tests first, in `apps/terminal/test/layout.test.ts`) keeps a pane whose session is gone and names it; `apps/terminal/src/App.tsx` shows a "Session ended" card in that pane with "New session" (starts a shell into that pane) and "Close pane". Before, the restored layout dropped those panes and showed a toast. `apps/terminal/test/recovery.browser.cjs` was changed to match (it asserted the old dropping).
6. Window state `plan_restore` test in `crates/mini-desktop/tests/`: not written; it would be a sixth file. **Left for Task 20.**
7. Home Desk / Focus Stack: decision recorded, see above.
8. `ac3a8eb2` ("Editor: the manifest test lists the storage.kv capability the session store needs"): already in this branch; `apps/editor` tests pass, 17/17, including the `storage.kv` manifest test.

**Runs on the real binary.**

| Script | Result |
|---|---|
| `reopen.e2e.mjs`, runs 1-2 | 10/10 ok, exit 0 each |
| `reopen.e2e.mjs`, runs 3-4 (after the lint edits to the script) | 10/10 ok, exit 0 each |
| `apps/terminal`: typecheck, vitest | clean; 147/147 |
| `apps/terminal/test/recovery.browser.cjs` | passed, exit 0 |
| `pnpm lint` (lint ratchet) | ok |

`reopen.e2e.mjs` joins `tools/e2e/gate-list.txt`. Files over five (rule 2): the Terminal fix needed its browser test changed (`recovery.browser.cjs`), plus the gate list, EVIDENCE and this log, which every task updates.

**Commits.** `5008a531` (lib.mjs `stop()`/`restart()`), `4c549aef` (Terminal ended panes), `c519af9a` (reopen.e2e.mjs, gate list, PARITY, EVIDENCE, this log).

**Status changes.** SH-03 unproven → verified; AP-42 unproven → verified; AP-87 unproven → verified; AP-03 stays unproven (no script opens the Agent after a restart).

**Processes.** `pgrep -fl "mini serve|chrom|vite|mini-portal"` after the runs: none of mine (a `mini serve` on port 7410 from another session, a vite on 4174 from another worktree, and the Aside/Wispr Flow apps were already running before the task).

## Task 9 fix round 1: evidence the review asked for (2026-11-24, on cefde1ae)

Fresh cargo target (`CARGO_INCREMENTAL=0`), `cargo build --locked -p mini && pnpm build`.

**Commits.** `667ac995` (lib.mjs), `8fcc5f0c` (Terminal), `5c92828a` (reopen.e2e.mjs), then the docs commit for this section.

1. **Gate.** `bash tools/gate.sh --fast` after the last code change: exit 0, all steps passed (check-case, typecheck, lint, test, cargo-test).
2. **Break tests on the real binary** (each change made in the working tree, run once, then restored; `git diff` empty after):
   - `restoreTabs` changed to return `reconcile(saved, sessionIds)` (drops ended panes, the old behaviour): 3 failed, `e2e: each Terminal pane whose session is gone says "Session ended"…(2)`, `nothing restarted on its own…`, `e2e: "New session" in an ended pane…`. Restored: 11/11 ok.
   - Shell layout save disabled (`saveLayout` in `ui/shell/src/api/client.ts` made a no-op, shell rebuilt): `FAIL setup: workspace …: wanted {"mode":"2","apps":["dev.mini.editor"]}, the host has {"mode":"1","apps":[],"ids":[]}`, 1 failed.
   - `restart()` on a fresh profile instead of the same one: 6 failed (`the reopened window shows the last workspace (beta)` and every beta check, then setup timed out).
3. **Unit test failed first.** With `apps/terminal/src/layout.ts` reverted to its pre-task state in the working tree and the new tests kept: `pnpm --filter ./apps/terminal exec vitest run test/layout.test.ts` gave `Tests 1 failed | 10 passed (11)`, `TypeError: (0 , restoreTabs) is not a function`. That proves the test needs the new function, not the behaviour itself; the behaviour is proven by the first break test above. File restored, 11 passed.
4. **`stop()` is SIGTERM.** `lib.mjs` comments now say so and name the handler: `crates/mini/src/main.rs:215-216` (`tokio::signal::unix::signal(SignalKind::terminate())`, "listen for SIGTERM").
5. **No session starts on its own.** `reopen.e2e.mjs` asks the host (`POST /api/v1/cap/host.pty/List` with the Terminal app's token) before the "New session" click: 0 sessions (`sessionsBeforeClick: 0`); after: exactly 1.
6. **Scope of "quit".** The script header and SH-03 say quit is SIGTERM to `mini serve --dev` plus a fresh Chrome; the desktop app is not exercised.
7. **Record.** Commits, status changes and the `pgrep` check added to the Task 9 entry above; EVIDENCE rows cite the commits.
8. **`stop()`/`restart()`/`close()`.** `stop()` sends SIGTERM and waits up to `STOP_WAIT_MS` (15 s) for exit; if the host is still running it throws (no SIGKILL; a host that does not quit is a finding). `restart()` throws while the old process is alive. `close()` skips the kill and wait when the host already exited. Re-runs: `editor.e2e.mjs` 14/14 twice, `terminal.e2e.mjs` 11/11 twice, `notes.e2e.mjs` 10/10 twice.
9. **Toast removed.** `goneSince` and the "ended while Terminal was closed" toast are gone; each ended pane says "Session ended" in place. `apps/terminal`: typecheck clean, 146/146 (the `goneSince` test went with the function), `recovery.browser.cjs` passed, lint ratchet ok.

**reopen.e2e.mjs runs on the final code:** 6 runs, 4 all passed (11/11). Run 1: `FAIL setup: locator.click: Timeout 30000ms exceeded` on the "beta" workspace menu item ("element is not stable", "element was detached from the DOM"). Run 5: 8 ok, 3 failed, first `e2e: the Editor reopens alpha.ts` (timed out), then the ended-pane checks for `e2e`. Both workspaces show the same Editor view id in the host layout in every run, so the `e2e` Editor relies on one instance switching back from `beta.md`. Cause not established; recorded in open-items, not hidden by a longer wait.

| Script | Result |
|---|---|
| `reopen.e2e.mjs` | 6 runs: 4 × 11/11, 1 setup fail, 1 × 8/11 |
| `editor.e2e.mjs` / `terminal.e2e.mjs` / `notes.e2e.mjs` | 14/14, 11/11, 10/10, twice each |
| `bash tools/gate.sh --fast` | exit 0 |

## Task 9 fix round 2: the two reopen.e2e.mjs failures (2026-11-24, on b0c56422)

Fresh cargo target (`CARGO_INCREMENTAL=0`, `cargo build --locked -p mini`, `pnpm build`). Failures now capture both workspaces' host layouts before and after, the Editor's saved tabs from kv, the console with frame events, and the load average (`reopen-report.json` `failureSnapshot`/`console`).

1. **Reproduce.** 20 runs alone: 19 passed, 1 failed (`FAIL setup: locator.click: Timeout 30000ms exceeded` on the "beta" menu item, at load average 2-4). 10 runs beside a `pnpm test` loop: 6 passed, 4 failed with the same setup failure (load average 17-31). The Editor failure ("the Editor reopens alpha.ts") did not come back in any of the 30 runs.
2. **The shared view id.** In all 113 layouts captured (passing runs included), both workspaces hold the same Editor view id. That is by design: the shell reuses a parked frame of the same app view (`ui/shell/src/state/frameLru.ts` `reusable`). The Editor keeps its open tabs per workspace (`apps/editor/src/session.ts` open-tabs key includes the workspace; kv is a guarded call with `expectedWorkspace`) and restores on a context change, so the shared instance does not overwrite another workspace's file. It is not the cause. Fix round 1's Editor failure: **cause not established** (not reproduced in 50 runs).
3. **The menu failure.** A probe (`menuprobe.mjs`, scratchpad, not committed) showed the menu opens, then closes or re-renders on its own while the workspace's apps start. The browser refuses the Editor's focus call ("focus-without-user-activation"), so a focus steal is not proven. The shell closes menus on blur, Escape, outside press and navigation (`ui/kit/src/popup.ts`). Which of these fires was not established. It is product behaviour (a person's menu would close too), recorded in open-items.
4. **Change** (`18b63632`): `switchTo` waits for the menu item; if the menu is gone, it opens the menu again, at most twice, logs a note and counts `menuClosedByApp` in the report. No fixed sleep. No product code changed. The temporary diagnostics in the Editor, `popup.ts` and `Sidebar.tsx` were reverted, and the packages were rebuilt.
5. **Proof.** 30 of 30 passed: 20 alone (13-14 s each, load average 2.3-6.4), then 10 beside a `pnpm test` loop (13-27 s, load average 5-28; the slowest run took 27 s). The menu was opened again in 3 of the 10 loaded runs, 0 of the 20 alone.

| Script | Result |
|---|---|
| `reopen.e2e.mjs`, before | 30 runs: 25 passed, 5 setup failures (menu) |
| `reopen.e2e.mjs`, after | 30 runs: 30 passed (3 with the menu opened again) |
| `bash tools/gate.sh --fast` | exit 0 (check-case, typecheck, lint, test, cargo-test) |

## Task 8 fix round 1: the four unscripted screens, Projects' `extra`, the refresh-cost burst (2026-11-24, on c519af9a)

Fresh cargo target (`CARGO_INCREMENTAL=0`, full build), then `pnpm build`.

**What changed.**
- `tools/e2e/portal-live.e2e.mjs`: four checks added. Each waits 3000 ms with no change made (the thing must not already be shown), then makes the change and times it, with no frame navigation.
  - CollaborationInbox (Home's mentions inbox): Bob assigns Alice a task, and the "assigned you" row appears live (`tasks`).
  - BlockedEscalation (Approvals): a new blocked decision is not shown on its own (no feed event, see open-items). It comes in on the next `tasks` change. That is today's behaviour, asserted as it is.
  - Session reloads: a pending agent request does not move the sidebar Approvals badge for 3000 ms (`agent_request` maps to no scope in `effects_of`). On the next project change (`tree`) the badge reads 1.
  - Island: the shell's top-bar island reads "2 approvals" after the same trigger. Portal's own `island` view (`apps/portal/src/Island.tsx`) is never mounted by the shell (`takeoverApp`, `ui/shell/src/state/island.ts:184`), so it has no check. Recorded in open-items.
- `apps/portal/src/sections/Projects.tsx`: the comment on `extra` now says what is true. It declares `["tree"]`, so project create, delete, import and access changes (not in the host's feed) no longer reach it on an unrelated flush. Behaviour unchanged.
- `docs/release/EVIDENCE.md` PO-27: the script column cites `portal-live.e2e.mjs` and the "still says" text is corrected.

**Refresh-cost burst, five runs** (`node tools/e2e/portal-refresh-cost.e2e.mjs --binary $BIN --out …`, load average `sysctl -n vm.loadavg` before each run):

| Run | Load (1 min) | One change | 10 changes |
|---|---|---|---|
| 1 | 3.84 | 4, 4, 4 | 16, 13, 13 |
| 2 | 2.16 | 4, 4, 4 | 13, 13, 13 |
| 3 | 2.01 | 4, 4, 4 | 13, 13, 13 |
| 4 | 2.85 | 4, 4, 4 | 16, 13, 13 |
| 5 | 3.61 | 4, 4, 4 | 13, 13, 13 |

The 16s are always the first burst of a run. Both have the same paths: `notifications` x6, `blocked-decisions?routedToMe=true` x5 and `tasks?assignee=me` x5, against x5/x4/x4 for 13. So 16 is one more whole flush of the same three Home resources. The coalescer split the burst five ways instead of four. Nothing was duplicated or unrelated, so it is not a bug. Proposed margin (not applied): `MAX_BURST` 19, the measured worst plus one flush (3 GETs). No second build against 8e5b605f, since the path log settles it.

**Final runs after the last change:**

| Script | Result |
|---|---|
| `portal-live.e2e.mjs`, two runs | 18/18 ok, exit 0 each; live in 416-525 ms |
| `partner-review.e2e.mjs` | 10/10 ok, exit 0 |
| `bash tools/gate.sh --fast` | all steps passed (first try failed lint: an unused parameter in the new script, fixed) |

## Task 8b: Portal feed events for member, escalation, decision and share changes (2026-11-25, on fd13d29c)

Fresh cargo target (`CARGO_INCREMENTAL=0`, full build), then `pnpm build`. Ruling 20 is the specification. Code commit 93699762.

**What changed.**
- `crates/mini-portal/src/events.rs`: member, invite, workspace and project membership, escalation, decision, partner-share and federation-policy actions become events. Each uses an existing audience kind (who may read the list by reloading it) and carries only its kind and the scope's ids. No new audience kind and no wire-format change.
- The services that write those audit rows now record the scope ids the audience needs (`service/orgs.rs`, `service/blocked_escalation.rs`, `federation/share.rs`); `perm.rs` has a test for the invite list's readers.
- `crates/mini-host/src/portal.rs` `effects_of`: escalation and decision events refresh `tasks`, partner shares `snapshots`, federation policy `policy`, agent requests `members`.
- `apps/portal`: People declares `members` and `tree` on its two lists (the duplicate `useLive` reload is gone); Approvals declares `members`.
- Tests: every new kind has a test that someone outside its audience does not receive it. Older event tests that read from sequence 0 now start after the crew's joins (which are events now). A removed member gets 401, not 403: removal revokes the person's tokens.
- `tools/e2e/portal-live.e2e.mjs`: People and Approvals (blocked decisions) are `live`. The blocked-decision, badge and island checks now use the change itself as the trigger and assert `shownBeforeTrigger` is false.

**Runs.**

| Script | Result |
|---|---|
| `cargo test -p mini-portal -p mini-host --locked` | all pass |
| `portal-live.e2e.mjs`, two runs | 18/18 ok each; People 531/450 ms, blocked decisions 421/421 ms, decision on its own 417/415 ms, badge 536/526 ms, island 516/423 ms |
| `portal-refresh-cost.e2e.mjs` | 8/8 ok; one change 4, 4, 4; ten changes 13, 13, 16 (unchanged) |
| `bash tools/gate.sh --fast` | all steps passed |

### Task 8b fix round 1: the guest leak (2026-11-25, on 7c226931)

Fresh cargo target (`CARGO_INCREMENTAL=0`). Ruling 21 applies ruling 20. Code commit 5fdf06f9.

**What changed.**
- (a) `member.update` and `member.reports` are no longer feed events. A guest's people list leaves out titles and managers (`member_json`, `full` flag), and no existing audience kind means "org readers with the full view". The event's kind plus the person it names would have told a guest what a reload does not. This is recorded as a bounded open item: a title or manager change shows on People after a navigation.
- (b) `invite.accept` still goes to every org reader (the joiner is new in their people list), but with the target id blank. Only `ManageMembers` reads invites. Sending it only to admins would have left org readers without the join, because a join through an invite writes no separate member-added row.
- (c) Each org-wide kind was checked against what the least privileged reader of the people list sees. A guest sees role, status and leaving date, so `member.role`, `member.remove`, `member.offboard` and `member.auto_join` stay `Org`. New test `a_guest_hears_only_the_org_wide_changes_a_reload_shows_them` uses a guest reader for every org-wide kind. `an_accepted_invite_tells_the_org_who_joined_but_not_which_invite` covers (b).
- (d) `project.access_change` now records `workspaceId`, the same as `Staffing::audit`, so both `project.members` sources carry the same scope (`every_project_member_change_names_its_workspace`).
- The Task 8b test `member_and_invite_changes_reach_only_the_readers_of_the_list_they_change` no longer expects `member.update`. The host's `effects_of` test uses `member.offboard` in its place (host mapping unchanged).

**Runs.**

| Script | Result |
|---|---|
| `cargo test -p mini-portal -p mini-host --locked` | all pass |
| `pnpm lint` | ratchet ok |
| `bash tools/gate.sh --fast` | all steps passed |

## Task 9b: The workspace menu closes on its own while apps start (2026-11-25, on aad565ba)

Fresh cargo target (`CARGO_INCREMENTAL=0`, full build), then `pnpm build`. Code commit 776e2fc6.

**Cause, captured.** I added temporary logging of each close (the `PopupReason`, `document.activeElement`, `document.hasFocus()` and the event target in `ui/kit/src/popup.ts`; navigation keys in `ui/shell/src/state/menusCore.ts`) and ran `reopen.e2e.mjs` 10 times beside a `pnpm test` loop. The menu closed on its own in 3 runs, each time with reason `blur`. The focused element was `IFRAME[title=Editor]` or `IFRAME[title=Terminal]`, `hasFocus` was false, and there was no pointer or key: an app frame focused itself while it started. A person would see the same thing, so the shell was fixed. The logging is removed (`grep` finds no `popup-*-dbg` and no `popupDbg`).

**Fix.** `createPopupManager` (`ui/kit/src/popup.ts`) treated focus moving into an app frame as the person's only when the frame matched `:hover` or a Tab in the shell came within `TAB_MOVE_MS` (1000 ms). Fix round 1 below replaced the `:hover` test: Chrome never reports it on an app's frame. Otherwise the menu stays and focus goes back to its last item or its opener. This covers both the `focusin` path and the window `blur` path. Escape, an outside press, a click into a frame, the page hiding, resizing and navigation still close menus.

**Tests.** `popup.test.ts`: 3 new tests failed on the old code (closed with `blur`); 31 of 31 pass. `reopen.e2e.mjs`: (1) with the pointer away from every frame, focus is moved into the Editor frame (`.cm-content` focus): the menu stays, focus is in the menu or on its opener, and the Editor shows no focused cursor. (2) A click inside an app frame closes the menu. (3) Escape closes it, and focus goes back to the opener. On the binary built from the old `popup.ts`, check 1 fails (the menu closed) and checks 2-3 pass. On the new one all pass. `switchTo` no longer reopens the menu: a menu that closes on its own fails the run and names the focused element. Small script fixes: `api` and `editorKvActive` fetches have a 15 s timeout, and the failure capture also runs on page errors.

**Touch and focus questions.** I checked these with a throwaway probe on the real binary in Chrome, deleted afterwards. A touch tap (CDP `Input.dispatchTouchEvent` with touch emulation) into the Terminal frame closed the menu. This was through the menu's backdrop, not through `:hover`: the workspace menu is a `Popover` whose full-window backdrop catches the tap (corrected in fix round 1 below). Pen input was not tested separately. While the menu is kept, focus is on the menu's item (`BUTTON[menuitem]`), and the script asserts the Editor shows no focused cursor. When the menu closes normally on a click into a frame, focus is in that frame.

**Runs after the fix** (proof, 30 runs):

| Set | Result |
|---|---|
| 20 alone | 19 exit 0. Run 9 failed "e2e: the Editor reopens alpha.ts" (timed out, stored state correct). This is the separate Editor item, now its own open-items row. |
| 10 beside a `pnpm test` loop (load 22-42) | 10 exit 0 |
| Forced menu checks | 3/3 in all 30 runs |
| Menu closed on its own | 0 of 30 (the natural race did not occur in these runs) |
| `pnpm typecheck` / `pnpm lint` | exit 0 / exit 0 (first lint run: one unused test variable, fixed) |
| `bash tools/gate.sh --fast` | exit 0, all steps passed |

### Task 9b fix round 1: the keep-open rule only for pop-ups with a backdrop (2026-11-25, on e3ef6eab, ruling 22)

**What the review found.** The click check proved nothing about the new code: the workspace menu is a `Popover` (`ui/kit/src/components.tsx`, `PopoverBody`) with a full-window backdrop (`.mini-menu-backdrop`), so a click at the Editor's position lands on the backdrop and closes the menu as `outside`. On the real binary the shell page in Chrome never sees `:hover` on an app's iframe (pointer events logged on the Editor's position showed the iframe under the pointer and `:hover` false), so the old rule read every click into a frame as the app focusing itself. A backdrop-free pop-up, the Appearance panel (`ui/shell/src/frame/QuickStyle.tsx`), then stayed open and took the keyboard back from the Editor.

**Fix.** `PopupSpec` has a new `backdrop` option, passed as `true` only by `PopoverBody` (which registers only when it has an `onClose`, and that is also what draws its backdrop). The keep-open-and-return-focus rule (`appTookFocus` in `ui/kit/src/popup.ts`) applies only when every open pop-up has a backdrop and no Tab came within `TAB_MOVE_MS`. The `:hover` test is gone. Pop-ups without a backdrop close when the window loses focus to a frame, as before Task 9b, and never pull focus back. The 400 ms focus poll uses the same rule (finding 3), so it cannot close a backdropped menu while the app holds focus before the zero-delay focus return runs.

**Pen.** Moot now. With the hover rule gone nothing depends on what a pen hovering over a frame reports. A pen press on a backdropped menu lands on the backdrop, and a pen press into a frame closes a backdrop-free pop-up like any other press. Not tested with a real pen.

**Unit (`ui/kit/src/popup.test.ts`).** The frame tests now cover both kinds: backdropped (an app taking focus keeps the pop-up and returns focus, the frame's `focusin` likewise, a recent Tab closes it, an old Tab does not, the poll keeps it) and no backdrop (blur closes it with focus left in the frame, `focusin` closes it, the poll closes it and does not pull focus back). The hover tests are removed. On the old `popup.ts` (with `:hover`) the three no-backdrop tests failed (`expected [] to deeply equal [ 'blur' ]`, `[ 'focus' ]`, `[ 'blur' ]`); on the new code 34 of 34 pass. A poll test added first, before the poll fix, failed with `expected [ 'blur' ] to deeply equal []`.

**Real binary (`tools/e2e/reopen.e2e.mjs`).** The three workspace-menu checks are unchanged. For the Appearance panel: "panel: a click inside an app frame closes the Appearance panel, and the Editor keeps focus and shows its cursor". It failed on the binary built from the old `popup.ts`: `timed out: the panel closed on a click inside the Editor (focus on BUTTON[title=System][aria-label=System], {"hasFocus":true,"hovered":[]})`. It passes on the new one. A second check, "panel (no backdrop, known limit): an app taking focus on its own closes the Appearance panel and focus stays in the app", asserts today's behaviour and is named so nobody reads it as a pass for staying open (open-items). Both pass.

**Reopen runs.** 10 runs on the new binary: 9 passed all 16 checks. Run 3 failed only "e2e: the Editor reopens alpha.ts" (`timed out: Editor tab alpha.ts`), the separate Editor-reopen item in open-items. No run closed a menu on its own.

**Task 8b e2e on e3ef6eab (Task 8b fix round 1 note).** `node tools/e2e/portal-live.e2e.mjs`: 18/18 ok. The People live check is triggered by a new member joining through an invite (`tools/e2e/portal-live.e2e.mjs`, "People: a members change shows within 3000 ms without a reload"), not by a title or manager change, so it still passes. `node tools/e2e/partner-review.e2e.mjs`: 10/10 ok. `node tools/e2e/portal-refresh-cost.e2e.mjs`: 8/8 ok, one change 4, 4, 4 GETs, burst of 10 changes 13, 13, 13 (within 16).

**Checks.** `pnpm typecheck` exit 0. `pnpm lint` exit 0; a first run flagged an unused variable in `reopen.e2e.mjs`, which was removed. `bash tools/gate.sh --fast` exit 0, all steps passed.


## Task 10: every app keeps its data across a restart, Browser tabs included (2026-11-25, on 4fcf3ceb)

**What "persisted" means, per app (Step 1).** Read from each app and its row. A case creates exactly this through the app's UI, waits until the host's store holds it, restarts the host on the same profile and finds it in the UI again.

| Row | App | Persisted | Where it lives |
|---|---|---|---|
| AP-06 | Browser | the open tabs (order, address, active tab) and the pages visited | storage.kv `browser.tabs`, `browser.history` |
| AP-09 | Chromium engine | nothing of its own | shell.views only |
| AP-12 | Builder | a project and its name | storage.kv (Project list) |
| AP-15 | Canvas | a shape on the personal canvas (here a text shape) | collab room on storage.kv |
| AP-21 | Capital | a planned hour and a backlog item | storage.kv via the worker |
| AP-24 | Check-ins | a posted check-in | storage.kv via the worker |
| AP-29 | Creative | a session and its ideas | collab room on storage.kv |
| AP-32 | Dashboard | the dashboard document (here a Quick links entry) | storage.kv `dashboard.v1` |
| AP-45 | Files | a file edited in Files; a folder bookmark | host.fs (the workspace folder); storage.kv |
| AP-49 | Focus | a custom preset and the running session | storage.kv via the worker |
| AP-52 | Island | nothing of its own | no capabilities |
| AP-55 | Moldable | a Notebook page | storage.kv `page:<id>` |
| AP-60 | Notes | each note's text | storage.kv |
| AP-70 | Recipes | a recipe the person wrote | storage.kv via the worker |
| AP-73 | Remote | the app Remote is kept on; a pinned action | storage.kv `remote.prefs`, `remote.pins` |
| AP-77 | Schedule | an event | storage.kv |
| AP-80 | System Monitor | nothing of its own | host.metrics only |
| AP-83 | Team board | a task on the personal board | storage.kv via the worker |
| AP-90 | Vault | a saved item (here a Secure Note) | the host's sealed vault |
| AP-93 | Voice | the Agent bot it talks to | storage.kv `voice.target` |
| AP-96 | Voice Island | retired: hidden | not in packages/catalog.json |

**Browser (Step 2, `786cb678`).** `apps/browser/test/tabs-restore.test.ts` was written first and failed. Saved tabs are now checked on the way back in (`restoreTabs`, `apps/browser/src/core/tabs.ts`): a corrupt or oversized `browser.tabs` gives a fresh usable tab instead of stopping the Browser, and private tabs are never saved.

**Script (`e4c81c5a`).** `tools/e2e/persistence.e2e.mjs`, one case per app, `--app <id>` to run one alone. A case may `prepare` the host before the app opens: Files writes the file the person already has, Remote installs Notes (it controls other apps), Vault answers its per-use requests once each (POST /api/v1/requests/{id}/decide, as the Requests view does). Apps with no data of their own prove that on the installed manifest. AP-96 is a `hidden` case. It opens no app and asserts on the real binary, before and after a restart, that Voice Island is absent from packages/catalog.json, packages/, the host's catalog and installed apps. It also asserts that GET /api/v1/apps/<id> is 404 and a catalog install is refused. Sidebar, Library, palette, deep link and direct route all go through those. Pointed at dev.mini.notes, the case failed, as it should. AP-93 is a `blocked` case: see the finding below.

**Findings.**
- Check-ins (AP-24), ruling 23a, fixed in `58e263a0`. In a workspace without Team board, saved check-ins were hidden after a restart behind "No check-ins yet" plus an error, because `apps/checkin/src/App.tsx` loaded check-ins and board tasks in one failing load. Each source now loads on its own and the board problem is still shown. `apps/checkin/test/ui.board-missing.test.tsx` failed on the old App.tsx ("expected … to contain 'Shipped the saved check-in'") and passes now. The persistence case runs without Team board.
- Canvas (AP-15), ruling 23b, not fixed: open-items.md line 89, follow-up Task 10b. Text entered in one go right after a text box is placed is dropped with "Someone changed this shape at the same time. Their change was kept." (`apps/canvas/src/App.tsx:438`). Real clipboard paste right after placing: lost 3 of 3. After 1.5 s: kept 3 of 3. `fill` right after: lost 1 of 3. After 1.5 s: kept 3 of 3. A person can hit it with a paste. The case types key by key and says why.
- Voice (AP-93), blocked: open-items.md line 90. The target selector shows only with Voice's session provider, which the real shell's island mounts. lib.mjs opens apps in the single-frame dev shell, so Voice stays on "Voice is starting.". No data loss was seen; nothing is proven.
- Setups a person would not have: none kept. Check-ins first needed Team board installed to show its data after a restart. That was the finding above, and the case no longer installs it. Remote's Notes and Vault's request answers are what a person has or does anyway.

**Runs.** Two full runs on the real binary: 20 passed, 1 blocked, 0 failed, in 69 s and 70 s (load average 2.8 at start, 7.6 at the end of the first). The script is in the gate list.

**Checks.** `pnpm typecheck` exit 0. `pnpm lint` exit 0, after the ratchet flagged the new Check-ins test's `any` and comma operator and two `innerText` reads in the script (`7ee2862a`). `bash tools/gate.sh --fast` exit 0, all steps passed.

## Task 10b: Canvas loses text pasted right after placing a text box (2026-11-25, on fc836bb4)

**Commits.** `6fa7c8fd` (fix and tests); the release-docs commit that adds this entry.

**Files changed.** `sdk/js/src/collab.ts` (the fix), `sdk/js/test/collab-canvas.test.ts` (unit tests), `tools/e2e/persistence.e2e.mjs` (Canvas case pastes into a new box), `docs/release/open-items.md`, `docs/release/EVIDENCE.md`, `docs/release/wave-2-log.md`. Six files: the three release docs are named by the brief, and the fix needed one source and one unit-test file.

**Cause, with evidence.** Not in Canvas. Temporary `console.warn` tracing of each send and its result in `collab.ts` `commit` (removed before the commit), on the real binary, paste right after placing, 5 runs, 4 lost. In every lost run the create of the box (`set a:N`, `ifSeq: 0`) and the text update were sent as separate batches. The update was prepared while the create was still in flight, so it carried `ifSeq: 0` (the entry had no seq yet) and `base` = the create. When the create landed, `rebase` moved the update's `base` on to it but left `ifSeq` at 0. A portal room merges an `ifSeq` mismatch against `base`, so a team room keeps the text; the personal room's driver (`personalDriver`, `collab.ts` around line 371) has no merge and refused the update as `conflict`. The room then emitted `conflict` with "theirs" = the person's own create, and Canvas (`apps/canvas/src/App.tsx` conflict subscription, ~line 435) showed "Someone changed this shape at the same time. Their change was kept." Key-by-key typing survived because each keystroke's update was prepared after the create landed. In the one kept run, the update was prepared after the create's ack.

**Fix.** `acked` now also records the seq my own write was stored at, but only when the portal stored it as sent (no merged value). `rebase` then sets the waiting update's `ifSeq` to that seq along with `base`. Someone else's write after mine moves the entry past that seq, so a real conflict is still caught (and still merged by a portal). No change in Canvas.

**Tests.** `collab-canvas.test.ts`: "one author's update sent before their own create is acknowledged is kept, with no conflict (personal room)" failed on the old code with the same refusal ("a:1 was changed by …") and passes now. Two guard tests pass on both versions: a write from someone else that lands between my create and my update is still a conflict (personal room), and is still merged (team room). `persistence.e2e.mjs` dev.mini.canvas keeps its key-by-key text and adds a second box filled by a real clipboard paste (`navigator.clipboard.writeText`, then ControlOrMeta+V) at once. It asserts no "Someone changed" text after 1.5 s, that both texts reach a second view of the app, and that both are there after the restart.

**Commands and results.**
- Real binary, scratch script (paste / fill / key-by-key, no wait), before the fix: paste kept 1 of 5. After: paste 5 of 5, fill 5 of 5, typing 5 of 5, all stored.
- `npx vitest run` in sdk/js: 55 files, 1097 tests passed. `tsc --noEmit` clean.
- `persistence.e2e.mjs --app canvas` with the fix reverted: FAIL 2 of 2, "pasting into a new text box showed a conflict". Fix restored: ok 2 of 2. The assertion then moved from `innerText` to `textContent` for the lint ratchet. Re-run: reverted FAIL 2 of 2, restored full script twice: 20 passed, 1 blocked, 0 failed (77 s, 70 s). Earlier full runs with the `innerText` form: the same, twice (70 s, 70 s).
- `pnpm typecheck` exit 0. `pnpm lint`: first exit 1 (ratchet +1 non-null assertion, +1 explicit any in the new tests, +1 innerText in the script), fixed, exit 0.
- `bash tools/gate.sh --fast`: first run failed on lint only (above); second run exit 0 (check-case, typecheck, lint, test, cargo-test all PASS).
- No processes of mine left (`pgrep -fl "mini serve|chrom|vite|mini-portal"`: only the owner's own apps and another task's `task16` server).

**Rows changed.** AP-15: verified → verified (the case now covers the paste; the note that the paste was not credited is replaced). open-items line 89: open → struck, FIXED (`6fa7c8fd`).

**What is left.** Nothing for this fault. A paste into a box before its create lands in a team room was already kept (portal merge) and is unchanged.

## Task 10b fix round 1 (2026-11-25, on 8adbc638)

**Commits.** `c20c2678` (fix and tests); the release-docs commit that adds this entry.

**Cause.** `room.update()` set `ifSeq: o?.ifSeq ?? liveSeq(...)` (`sdk/js/src/collab.ts:1404` on 8adbc638), and `patch()` passed `current.seq` (a pending placeholder, head + 0.5). That `ifSeq` was read before my own write of the entry was stored. The round-0 move-on in `rebase` only ran for batch sets with `base` and no `ifSeq` (the merging branch, collab.ts:1290), so `update()` and `patch()` were refused as a conflict with myself.

**Fix.** `update()` and `patch()` go through one `write()`. When the caller gives no `ifSeq`, the room reads it and marks the op (`roomRead`). `prepare` links such an op, and every merging set, to my unstored write of the same entry (`readOver`). `settle` records that write's `fate`: the seq it was stored at as sent (0 for a remove), `{}` when merged, or the refusal code. A send that throws records `not_stored`. Just before sending, `rebase` acts on the fate. Stored as sent: compare against its seq. Merged: the old `ifSeq` stays, so the portal merges or refuses. Refused or not stored: the write is refused here, never sent, and in a team room it is kept as unsent (`sendPart`, `keepUnsent`). An `ifSeq` the caller gives is never changed. `acked` no longer carries `seq`.

**Tests** (`sdk/js/test/collab-canvas.test.ts`, "my own writes in a row", 18 tests). Before the fix: 10 failed, 8 passed. After: 18 passed. The full SDK suite has 1115 tests, all passing.

**Commands.** On the real binary, `persistence.e2e.mjs --app canvas`: 10 of 10 ok alone (10 to 15 s), and 10 of 10 ok beside a `pnpm test` loop (14 to 29 s, load 38 to 53). `pnpm typecheck` exit 0. `pnpm lint` exit 0 after removing 3 non-null assertions. `bash tools/gate.sh --fast` exit 0.

**Rows.** AP-15 and open-items line 89 are unchanged: the real-binary case drives `batch`, which round 0 already credited. The `update`/`patch` path is proven in unit tests only.

## Task 10 fix round 1 (2026-11-25, on 6e221bd0)

Review findings 1–6, all fixed:
- AP-93 (Voice) was never a harness gap. `tools/e2e/lib.mjs` `open` takes `shell` (the app's button name) and opens the view from Mini's own shell, where the island mounts Voice's session provider. The dev.mini.voice case makes a bot through `agent.bot.create.v1`, picks it in Voice, waits until `voice.widget.status.v1` reports "A bot you chose", restarts, and finds the same bot selected. To show the check works, a copy that never picked the bot was run and failed ("timed out waiting for Voice talks to bot_… again"). The row moved from blocked to verified, and open-items line 90 is struck.
- AP-06: per-project profiles are proven in vitest (`apps/browser/src/tabs-restore.test.ts` › "per-project profiles come back after a restart"). The real-binary case needs a Portal account with projects, so it is a bounded known issue in open-items. The row now says which parts are proven on the binary (tabs and history) and which only in vitest (profiles).
- The EVIDENCE path is now `apps/browser/src/tabs-restore.test.ts`. The commit message was not amended.
- `restoreTabs` ungroups a tab whose group was not restored, with a plain loop for `groupIds`. It also measures the 1 MB limit in UTF-8 bytes (kv.rs measures `serde_json::to_vec`). There are two new tests; both fail on the old code and pass on the new.

Gate results:
- `persistence.e2e.mjs` full runs on the real binary: 69 s and 71 s, each with 21 passed, 0 blocked, 0 failed, exit 0.
- `pnpm typecheck` 0, `pnpm lint` 0.
- `bash tools/gate.sh --fast`: exit 0, 336 s (check-case, typecheck, lint, test 71 s, cargo-test 222 s).

## Task 11 (2026-11-25): Browser page → intent chooser → Agent → Editor, and private state stays out of hand-offs

- `tools/e2e/cross-app.e2e.mjs` (new, in the gate list): on the real binary, in Mini's shell, opens a page in the Browser, picks "Ask the Agent about this page", checks the chooser lists exactly the apps that declare `ask.agent` (only the Agent), and checks the page arrives as a labelled attachment with the prompt filled in. The model is the local OpenAI-compatible mock from `change-set.e2e.mjs` (it stood in for the model); the Agent's write is approved in Requests and the Agent's own "Open in Editor" puts the text in the Editor. Loop counts are in the fix round 1 section below (this line's earlier counts were wrong).
- Private state: `apps/browser/src/integrations.private.test.ts` and `apps/agent/test/launch.test.ts` build the real payloads and fail when a private field is added (shown by adding one). `apps/browser/src/integrations.ts` refuses private pages.
- (Superseded: "Share page…" accepted a private tab at first; fixed in fix round 1, a01ba044, and the row is kept struck through in open-items.)
- `pnpm typecheck` 0, `pnpm lint` 0 (ratchet ok), `bash tools/gate.sh --fast` exit 0 (typecheck 20 s, lint 29 s, test 70 s, cargo-test 244 s).

Task 11 fix round 1 (finish): AP-05's Meta+T fallback is gone; the e2e now opens the second tab from the More menu ("New tab") and passed 2 of 2 full runs plus 3 earlier runs after the fix (before it, AP-05 timed out: its "Tabs" chip click was the old fallback's cause). The private-tab e2e check was removed: a private tab has no engine in the preview shell (pages.ts:115), so the guards stay unit-tested (browser 1093 passed, agent 1780 passed). Typecheck, lint-ratchet, `gate.sh --fast` all passed.

### Task 11 fix round 1: what P3's acceptance checks have (prompts/mini-platform-handoff.md lines 26-31)

Each check, the assertion that covers it, or "not proven" with the reason. The overall P3 row is not marked verified.

| Check | Covered by | State |
|---|---|---|
| Intended project | none in this script (the script runs without a project) | not proven: the hand-off carries no project field; the Agent's own project context is not asserted |
| Provenance (source URL, excerpt, project, originating run) | cross-app.e2e.mjs XA-07: the page URL arrives as a labelled attachment, marked untrusted; apps/agent/test/editor-review.test.ts for the review's provenance | partly: URL and excerpt asserted on the real binary; project and run id only in unit tests |
| Only what the person selects; page text is data | cross-app.e2e.mjs XA-07 (the model saw the page marked as untrusted data); apps/agent/test/launch.test.ts | proven |
| No credentials or private state | apps/browser/src/integrations.private.test.ts, apps/browser/src/core/share.test.ts, tabDrag.private.test.ts, apps/agent/test/launch.test.ts (fail when a private field is added) | proven by unit tests; not on the real binary (a private tab cannot be opened in the preview shell, open-items) |
| Existing permission checks | cross-app.e2e.mjs: the Agent's `editor.write.v1` waits in Requests and is approved by the person | proven |
| Review explicit before applying | change-set.e2e.mjs (review, approve, reject) | proven there, not repeated in this script |
| Success | cross-app.e2e.mjs: text arrives in the Editor | proven |
| Cancel / deny | change-set.e2e.mjs (Reject leaves the repo unchanged) | proven there, not in cross-app.e2e.mjs |
| Wrong project | apps/agent/test/editor-review.test.ts (unit) | not proven on the real binary |
| Missing app | apps/agent/test/editor-review.test.ts (no Editor, message NO_EDITOR) | unit only |
| Duplicate submission | apps/agent/test/editor-review.test.ts ("reports a duplicate") | unit only |
| Workspace unchanged on failure | change-set.e2e.mjs (reject, repo unchanged) | proven for deny only |

### Task 11 fix round 1: AP-05 loop and final gate (2026-11-25)
Fresh build (CARGO_INCREMENTAL=0, empty target). Loop of 40 runs of cross-app.e2e.mjs: 40 of 40 "all passed" (10 alone, 30 beside a `pnpm --filter ./apps/browser test` loop; load 7 to 21; 6-9 s each). An earlier, lost loop had failed 6 of 32 at load 20-37 in the address pill click; cause not established (open-items). Two final consecutive full runs: all passed, all passed. `pnpm typecheck` exit 0, `pnpm lint` exit 0, `bash tools/gate.sh --fast` exit 0 (all steps passed).

### Task 11 fix round 2 (2026-11-25)
- A private tab's drag payload no longer carries its address or title (`apps/browser/src/tabDrag.ts`); exits table added to docs/design/cross-app-flow.md; doc and open-items corrections.
- Rule 16 build from empty; cross-app.e2e.mjs two consecutive passes: all passed, all passed. `pnpm typecheck` exit 0, `pnpm lint` exit 0, `bash tools/gate.sh --fast` exit 0 on the second run (the first run's ui/shell tests failed 29 under load average ~33, and passed alone; recorded, not retried silently).

## Task 12 (2026-11-25): an app outside its declared Mini range is refused at install and update

**What changed.** `minHost` and `maxHost` are now both manifest fields: in `KNOWN_FIELDS` and the schema (`crates/mini-contract/src/schema.rs`), validated in `Manifest::validate` (`crates/mini-contract/src/lib.rs`), documented (`developer/manifest.md`, `docs/CONTRACT.md`, `sdk/types/index.ts`, `sdk/types/manifest.schema.json`). One function, `check_host_range` (`crates/mini-host/src/apps.rs:115`), refuses a package whose range does not contain this Mini. The app-release e2e's GAP became 28 checks. Commits: ca8e5fa3 (code and Rust tests), 3c40c61a (docs), 0c1f9c83 (e2e), 0d8cf571 (schema test counts `maxHost`), 76f36a4f (clippy ratchet fix in the new test), 9a64590d (gate-list header), plus the record commit that holds this section.

**Semantics.** Both fields are optional; a manifest with neither behaves as before. Plain semver versions, not range expressions. `minHost` is an inclusive lower bound and `maxHost` an inclusive upper bound. Comparison is by semver precedence: build metadata is ignored (`0.1.1+7` equals `0.1.1`), and a pre-release sorts below its release (host `0.1.1-beta.1` is below `minHost 0.1.1`, inside `maxHost 0.1.1`, above `maxHost 0.1.0`). A value that is not a semver version, or `minHost` greater than `maxHost`, is a manifest validation error naming the field (`maxHost must be a version like 1.2.3, not "banana"`; `minHost 2.0.0 is above maxHost 1.0.0`). A refusal names the app, the range it declares and this Mini, with detail reason `host_too_old` or `host_too_new`; nothing is written (no row, no files, no grants). A refused update leaves the installed version in place, enabled, with its data.

**Every install and update path (8 listed).**

| # | Path | file:line | Through the one check? |
|---|---|---|---|
| 1 | Install (API, CLI, catalog, team-pushed, first-party first install): `begin_install_with_options` → `parse_package` | apps.rs:828 → apps.rs:107 | yes |
| 2 | Review confirm: `confirm_install` finishes a package already parsed in row 1 | apps.rs:891 | yes (checked when the review was opened, before anything is stored) |
| 3 | Update, manual and automatic: `begin_update` | updates.rs:455 (callers 550, 598) → apps.rs:107 | yes |
| 4 | Portal-pushed install in the catalog sync: `begin_install` | portal.rs:750 → apps.rs:828 | yes; a refused app is not installed, the error is per app |
| 5 | Bundled apps at startup: `refresh_bundled_installs` | apps.rs:707 → apps.rs:107 | yes; a refused bundled copy logs "was not refreshed" and the installed copy stays (a bundled app is built with this Mini, so this does not fire in practice) |
| 6 | Developer-mode link: `dev_link` (reads the folder itself) | apps.rs:1334 | yes, calls `check_host_range` directly |
| 7 | `mini app check` | appdev.rs:561 → apps.rs:107 | yes, same message |
| 8 | Rollback of a failed start: `rollback` | updates.rs:717 | no, by design: it restores the version that was installed before, which was accepted when installed |

Corrected in fix round 1: `parse_package` checks the syntax of the fields only; publish (portal.rs:771), `mini app check` (appdev.rs:561) and the Portal suggestion list (portal.rs:744) do NOT enforce the range (see Fix round 1). Install, update, developer-mode link and the bundled-copy refresh go through `check_host_range`; rollback does not.

**P4 acceptance checks (handoff lines 32-37, audit-a.md P4 table).** Only the range check is new; P4 as a whole is not verified.

| # | Check | Assertion | Status |
|---|---|---|---|
| 4.1 | Package, install v1, upgrade v2 | app-release.e2e.mjs:158, :172-:176 | proven (e2e) |
| 4.2 | Package trust (wrong checksum refused) | :153 | proven |
| 4.3 | Host version ranges | e2e :232, :254-:260, :264-:272; crates/mini-host/src/apps/host_range_tests.rs (8 tests) | proven for minHost/maxHost at install, update, developer-mode link. Not proven: other host versions |
| 4.4 | Permission changes reviewed | :156, :206-:215 | proven |
| 4.5 | Data migration, safe recovery | :313 prints GAP | not proven: no migration contract; only "data survives" is proven |
| 4.6 | Rollback | :186-:194 | proven |
| 4.7 | Neighbouring app/terminal not restarted | :143, :282, :292, :306, :308 | proven |
| 4.8 | Headless pilot | :162 | proven |
| 4.9 | Uninstall stops owned work | :278-:291 | proven (fixed in Task 4) |
| 4.10 | Matrix, rollback result, gaps documented | docs/research/prompt-04-app-release-pilot-2026-11-22.md | document only; its compat row is out of date (still the GAP); not updated here |
| 4.11 | Repeatable on supported host versions without rebuilding the host | none | not proven: the matrix across two host versions is deferred to Phase 7 because it needs two built releases |

**e2e runs** (binary built from HEAD 76f36a4f; `node tools/e2e/app-release.e2e.mjs --binary <debug mini> --scratch <dir>`). Host-range checks print as `ok [compat]` (24) and `ok [compat-update]` (4); the one GAP left is `[migration]` (host-run data migration).
- Run 1: exit 0, 81 checks, 81 passed, 0 failed, 1 GAP line, about 2 s, load average 4.08 8.75 13.80.
- Run 2: exit 0, 81 checks, 81 passed, 0 failed, 1 GAP line, about 2 s, load average 4.08 8.75 13.80 (3.91 8.63 13.73 after).
(An earlier pair at the same commit, before the final record edits, gave the same 81/81, 1 gap.)

**Gate runs (`bash tools/gate.sh --fast`).**
- Run 1: exit 1, 335 s. The lint step failed: `clippy::field_reassign_with_default` rose 3 → 4 (the new test). Fixed in 76f36a4f.
- Run 2: exit 1, 379 s, load about 18. check-case, typecheck, lint, cargo-test passed; test failed in 6 `ui/shell` tests in 5 files (2302 passed). `ui/shell` run alone afterwards: 2308 passed, 8 skipped, 0 failed. One failing test named in the output: "opening a view that is already open › posts view.params to its running frame, every time"; I did not capture the other five names.
- Run 3 (nothing else of mine running): exit 0, 247 s, all five steps PASS (load 7.10 9.92 14.47 at the end).

**`crates/mini-host/src/dispatch.rs` (1 line).** `blank_manifest()` builds a `Manifest` field by field; adding `max_host` to `Manifest` made it a compile error, so it gets `max_host: None`. A merge risk under ruling 8, with `crates/mini-contract` and `crates/mini-host/src/apps.rs` (the main checkout has an uncommitted change in apps.rs).

**Concerns.** (1) [Superseded by Fix round 1: publish does not check the range.] (2) The P4 research document still shows the GAP. (3) The e2e wall time of about 2 s per run is what the shell measured; not independently explained. (4) Run 2's ui/shell failures are load timeouts, not reproduced alone.

### Fix round 1 (2026-11-25, after 57b2e832)

- **Before:** `minHost` was already in `KNOWN_FIELDS` and enforced at 3cfdfb8d (schema.rs:17 and :100, apps.rs:107, old wording "This app needs Mini X or newer."). **This task added:** `maxHost`, the validation errors (unparsable value, `minHost` above `maxHost`, each naming the field), the install, update and developer-link enforcement through `check_host_range`, and the message wording "Name (id) needs Mini X or newer (it declares ...), and this is Mini Y. Update Mini first, then install or update this app." / "... works with Mini X or older ... Install a version of the app made for this Mini, or use an older Mini."
- **Range check and publish:** `parse_package` validates syntax only. The range is checked at install (`begin_install_with_options`, apps.rs:828), update (`begin_update`, updates.rs:455), developer-mode link (apps.rs:1334), bundled-copy refresh (apps.rs:710) and the Portal suggestion list (portal.rs:746). Publish and `mini app check` pass for a package outside this Mini's range.
- **`mini app check`** (appdev.rs:597-606): passes and adds one note: "This Mini (X) is outside the range this app declares (...), so it could not be installed here." Exit code unchanged. Test: `appdev::tests::check_errors_are_the_install_errors`, three cases (far newer, far older, inside), failing first (note disabled: the "far-newer" case failed with only the "Not checked offline" note).
- **Failing-first for the three enforcement sites** (each line commented out in turn, `cargo test -p mini-host --lib host_range`): begin_install (apps.rs:832, the then-install line) 2 failed; begin_update (updates.rs:456) 1 failed (`an_update_outside_the_range_is_refused_and_the_installed_version_keeps_working`); dev_link (apps.rs:1338) 1 failed (`a_folder_linked_in_developer_mode_is_held_to_the_range_too`). Moving the check into `parse_package` makes `publish_range` fail (publish returns 400 host_too_new). All restored.
- **Wording:** exact install text is asserted in `host_range_tests.rs` (both texts) and in app-release.e2e.mjs (`compat` refusals and `compat-update`).
- **Pre-releases:** Mini `0.1.1-beta.1` is below `0.1.1`, so `minHost 0.1.1` refuses it. An app that should run on pre-releases declares `"minHost": "0.1.1-beta.1"`; documented in developer/manifest.md and tested (`precedence_ignores_build_metadata_...`).
- **Installed app after a host upgrade:** it keeps running; the range is only checked at install, update, link and bundled refresh. Rollback (updates.rs:717-734) is not range-checked. Recorded as a bounded known issue in open-items.md.
- **UI:** the install/update dialog (ui/shell/src/pages/library/InstallFlow.tsx:43, error shown by `ErrorNote` at :66 and :93) shows the host's message, because `humanError` returns `e.message` for the `invalid_input` code. Onboarding's install (pages/onboarding/index.tsx:384) shows its own error line the same way. Not changed.
- **e2e publish (corrected in fix round 2):** the host has an HTTP publish route (`crates/mini-host/src/api.rs:91`, `/packages/publish`), and `crates/mini-host/tests/publish_range.rs` goes through it (`publish_range::a_package_aimed_at_another_mini_is_published_and_a_malformed_range_is_not`). `tools/e2e/app-release.e2e.mjs:137` still publishes straight to the scratch portal, so publishing an out-of-range package through the host is not proven on the real binary. Recorded in open-items.md.
- **e2e:** two runs at the final code commit, 84/84 checks, 1 GAP ([migration]), exit 0 both (see report). Counts in gate-list.txt, open-items.md and EVIDENCE.md updated from 81/81 to 84/84.
- **Fix round 2 (records only, 2026-11-25, on 7f346f52):**
  - The subject of commit 57b2e832 ("Host range: publish and the suggestion list check the range") misstates publish: publish does not check the range; only the suggestion list does.
  - The suggestion-list skip at `crates/mini-host/src/portal.rs:746-753` has no test.
  - **e2e run logs:** the logs were not saved when the runs were made and the 84/84 with 1 GAP twice was first reported from terminal output that was not kept. The scratchpad still held the two runs' output (written 07:46, from the binary built from the code that is in d009de05; the only later edits are tests, scripts and records). They are now at `.superpowers/sdd/2026-11-24-release-hardening-wave-2/task-12-e2e-run1.log` and `task-12-e2e-run2.log`; each ends "84/84 checks passed, 1 known gaps" with the one `[migration]` GAP. This directory is excluded from git, so the logs are on disk only.
  - **`cargo fmt --check` (no build, no config file in the repo):** it names 390 files, a tree that was never run through rustfmt (the repo's style is long lines). Task 12 (`git diff 3cfdfb8d..HEAD`) touched 9 of them: `crates/mini-contract/src/lib.rs` (+27), `crates/mini-contract/src/schema.rs` (+5 -4), `crates/mini-host/src/apps.rs` (+43 -8), `crates/mini-host/src/apps/host_range_tests.rs` (+183, new), `crates/mini-host/src/dispatch.rs` (+1), `crates/mini-host/src/portal.rs` (+5), `crates/mini-host/src/updates.rs` (+1), `crates/mini-host/tests/publish_range.rs` (+85, new), `crates/mini/src/appdev.rs` (+33). Every other file named (381, among them `crates/mini/build.rs`, `crates/mini-caps/src/*`, `crates/mini-host/tests/portal.rs`, `crates/mini-host/tests/updates.rs`) was not touched by this task. In the 9 touched files, hunks near added lines exist (for example appdev.rs 608, 766-788; dispatch.rs none), but they are the same long-line style as the rest of each file, and 45 hunks in appdev.rs alone are in lines this task did not add. I did not reformat anything: formatting only my lines would make them differ from their files, and the reviewer's standalone rustfmt run, which found none in appdev.rs, evidently used a different configuration. No code changed this round.

## Task 13 (2026-11-25): app data migrates when an app updates

### Design (written before any code, Step 2)

**What the brief asks for.** P4 (handoff prompt 4): "verify package trust, compatible host/API/version ranges, permissions, state migrations and safe recovery if verification or migration fails". audit-a.md P4 item 4.5 is ND ("no migration contract; data kept across versions only") and work item 3 says: "Migration contract: manifest `migrations` / data version, run on upgrade, refuse downgrade that can't read data; host test + e2e." So the contract has four parts: the manifest says which shape of data a version reads; the host runs the app's own migration before the new version opens; a failed migration leaves the old version and its data exactly as they were; a version that cannot read the stored data is not installed.

**The smallest contract that meets it.**
1. Manifest field `dataVersion`: an optional whole number (0 when absent), the shape of the app's stored `storage.kv` data that this version reads and writes. `Manifest::validate` refuses a `dataVersion` above 0 without `entry.worker`, because the migration runs in the worker.
2. When a version with a higher `dataVersion` replaces an installed one (update, update confirmed after a permission review, or an install over the installed copy), the host, inside the one install door (`finish_install_with`, apps.rs), after the start check and after the old version's work is stopped and before the new record is written: copies all of the app's `storage.kv` data (every `app:<id>:<workspace>` namespace), then, once for each workspace that has data and that this Mini knows, calls the new version's worker export `migrateData` with input `{ "from": <old>, "to": <new> }`, context = that workspace, actor = the app itself (no extra trust). Each call has 60 s.
3. If any call fails or times out, the host puts the copied data back in one SQLite transaction, puts the grants back, drops the new files, records the failure in the update history and refuses: "<Name> <v> could not move its data to the new version (<why>), so <old> stays and its data is as it was." (reason `migration_failed`).
4. A version whose `dataVersion` is lower than the installed one's is refused at update and install (reason `data_too_new`): it cannot read the data.
5. Rollback (probation, updates.rs): when the update migrated data, the probation record keeps the copy taken before the migration and a digest of the data right after it. Rolling back puts the copy back when the data has not changed since the migration; when it has, the rollback is refused and the new version stays (reason `data_changed`), because the older version cannot read the new shape and putting the copy back would lose the writes.
6. The startup refresh of bundled apps (same version only) skips a copy whose `dataVersion` differs.

Not covered (recorded as open items): data of a workspace this Mini no longer has is not migrated (it is skipped, the history line says how many); data an open frame of the old version writes during the migration window is not included; files and blobs are not part of `storage.kv` and are not migrated.

**Files (more than five, so split per the brief).** Task 13 (host and test): `crates/mini-contract/src/lib.rs` (field, validation), `crates/mini-contract/src/schema.rs` and the generated `sdk/types/manifest.schema.json` (the schema tests require both), `crates/mini-store/src/lib.rs` (export and transactional put-back of a namespace prefix), `crates/mini-host/src/apps.rs` and a new `crates/mini-host/src/apps/migrate.rs`, `crates/mini-host/src/updates.rs` (probation copy, rollback), `crates/mini-host/src/dispatch.rs` (`blank_manifest()` literal), the test in `crates/mini-host/tests/updates.rs`, the e2e in `tools/e2e/app-release.e2e.mjs`. Task 13a (left for the controller): `sdk/types/index.ts`, `developer/manifest.md`, `docs/CONTRACT.md`.

### Result (2026-11-25)

**Commits.** `ab88c547` (host, contract, store, tests, e2e), `9b298c0c` (design item 6: the startup refresh of bundled apps skips a copy with another `dataVersion`; the history line records the migration), then this docs commit.

**Built as designed, with these differences.**
- The refusal text is "<Name> <v> could not move its data to the new version (<why>), so <old> stays." (design item 3 said "... stays and its data is as it was."). The reason `migration_failed` and the detail `{ version, kept }` are as designed. The failure goes into the update history only on an update; an install over the installed copy just returns the error.
- The install door is synchronous (it runs on a blocking thread under the app's lock), and the worker needs an owned `HostEnv`. So `HostState` now keeps a `Weak` reference to itself (`me`, set with `Arc::new_cyclic` in `crates/mini-host/src/lib.rs`, read with `HostState::arc()` in `crates/mini-host/src/state.rs`). These two files were not in the design's list. `migrateData` is called from a scoped thread on the host's runtime. It is added to a copy of the manifest only, so it never shows as one of the app's actions.
- `data_too_new` is checked before the package is unpacked, so a refused version leaves no files.
- If writing the new record fails after a migration, the data from before is put back. If writing the old record fails during a rollback, the migrated data is put back.
- The update history line of an update that moved data has `migrated: { from, to, workspaces, skipped }`.

**Test first.** `crates/mini-host/tests/updates.rs` has 4 tests: a migration and a rollback that restores the data; a failed migration (it writes one value, then fails) that leaves the old version and its data byte for byte; a rollback refused with `data_changed` after the new version wrote; and `data_too_new`. They use a fake worker that goes through the real `storage.kv` capability (`mini_caps::kv::KvCap`). With `migrate::run` and `check_not_older` switched off, all 4 failed; with them on, all 4 pass. `apps::express_install_tests::refresh_bundled_installs_skips_a_copy_with_another_data_version` fails without the skip and passes with it.

**e2e.** `tools/e2e/app-release.e2e.mjs`: the `[migration]` GAP line is gone, and 12 `[migration]` checks replace it. The checks run on the real notes worker (QuickJS) with a `migrateData` export added to staged 1.5.0 (fails after one note), 1.6.0 (works) and 1.7.0 (`dataVersion` 1, older). The `gap()` helper is now unused and was removed; the summary still prints the gap count (0). Two runs in a row at `9b298c0c`: exit 0, 96/96 checks, 0 known gaps (logs: `.superpowers/sdd/2026-11-24-release-hardening-wave-2/task-13-e2e-run1.log`, `-run2.log`). Before: 84/84, 1 gap.

**Gates.** `cargo test -p mini-host -p mini-store -p mini-contract`: 781 passed, 0 failed. `pnpm typecheck`: exit 0. `pnpm lint`: ok. Removing `gap()` dropped `biome:lint/style/useTemplate` from 508 to 507, and `pnpm lint --update` locked it into `tools/lint-baseline.json` (in `ab88c547`). `cargo clippy -- -D warnings` on these crates still fails, but only in files this task did not touch (`mini-seal/src/backup.rs:239`, `mini-contract/src/kinds.rs:163,198`, `mini-contract/src/widgets.rs:195`). The ratchet counts are unchanged. `cargo fmt --check`: not used, same as Task 12; the repo has never been formatted with rustfmt.

**Records.** EVIDENCE RL-12: `unproven` → `fixed`, the same status RL-08 got for a feature that was absent rather than failing. open-items.md line 46: the migration gap is struck, the row now says 96/96 with no gap, and 3 new bounded items from the design's "Not covered" follow at lines 49-51. gate-list.txt header: 96/96, 0 gaps, measured at `9b298c0c`.

**Processes.** After the runs, `pgrep -fl "mini serve|mini-portal|vite"` showed only a `rustc` building `mini_portal` into `/tmp/mini-neon-cold-build-bench`. That is not from this task and was left alone.

**Left for Task 13a (controller).** `sdk/types/index.ts` (`dataVersion?: number` on the manifest type), `developer/manifest.md` (the field, the `migrateData` export with its `{ from, to }` input and 60 s limit, the refusals, the `storage.kv`-only limit), `docs/CONTRACT.md` (the same contract).

### Task 13 fix round 1 (2026-11-25)

Review: spec FAIL, quality Needs changes. Commits d6d0cee9 (host), 23e195b4 (refresh path and tests), 23ec8cd2 (SDK, docs, e2e).

**Order of effects during an update that raises `dataVersion`** (`apps::finish_install_with`, `apps::migrate`):
1. Refuse before anything changes: a lower `dataVersion` (`data_too_new`); stored data over 16 MB (`data_too_large`).
2. Take the app's hold: other writes to `app:<id>:*` are refused ("Name is updating; try again in a moment."); reads go on.
3. Stop the old version's worker calls and terminals.
4. Write the journal (`core:migration-journal`, key = app id): the copy of every `app:<id>:*` row, the kept and new versions.
5. Call `migrateData({from, to})` once per workspace with data, 60 s each, through an env that offers only the app's own `storage.kv`. When the call ends or its time runs out, its lease ends and later writes from it are refused.
6. On failure: put the copy back in one transaction, clear the journal, record the failure; the old version stays.
7. On success: record the new version, then clear the journal; the probation record keeps the copy and a digest of the data after the migration for a day.
8. Release the hold (also on panic or early return: `Hold` releases on drop).
If Mini stops between 4 and 7, the next start finds the journal: if the new version was recorded it only clears it, otherwise it puts the copy back and records "Mini stopped while X was moving its data…".

**Where an app's data can live, and whether the migration covers it**

| Store | Covered | Why |
| --- | --- | --- |
| `storage.kv` (`app:<id>:<workspace>`) | yes: copied, migrated, put back, digested | the migration's only capability |
| `storage.person` (`app:<id>:~person`) | yes, the same way | it lives under `app:<id>:`, so the copy takes it; `migrateData` is called for it like a workspace |
| Settings (`core:app-settings`) and org settings (portal) | no | owned by the person or the org admin and shaped by the manifest's `settings`, not by app code |
| Vault items | no | sealed, never readable by a migration; the app reads them by id |
| Portal-synced org data (`core:org-cache`) | no | a cache of the portal; refetched |
| Files under `host.fs`, git working trees | no | the person's files, not the app's store |
| Widget state, layouts | no | host-owned (`core:layouts`, widget pushes are recomputed) |
| Browser-side storage in the app's frame (localStorage, IndexedDB) | no | lives in the webview profile; the host cannot read it |

Copy and probation retention: the journal exists only while the migration runs (cleared on success, failure or recovery); the probation copy is deleted when probation ends (a day), when the version is confirmed, on rollback, and on uninstall.

**Proof.** Rust: `cargo test -p mini-contract -p mini-store -p mini-runtime -p mini-host -p mini --locked`: 841 passed, 0 failed. `tests/updates.rs` 16/16 three runs in a row. Failing first (each fix switched off, the named test run, then the file restored byte for byte): scope (C1) `a_migration_can_use_only_the_apps_own_storage` failed; time limit (C2) `a_migration_past_its_limit_is_refused_and_cannot_write_after_it` failed; hold (I1) `writes_to_the_data_wait_out_the_migration` failed; refresh (Q1) `refresh_bundled_installs_migrates_the_data_of_a_copy_that_raises_the_data_version` failed. e2e: `app-release.e2e.mjs` two runs, 100/100, 0 gaps (logs `.superpowers/sdd/2026-11-24-release-hardening-wave-2/task-13-fix1-e2e-run{1,2}.log`); new checks: a migration calling `shell.views` (granted) is refused and 1.0.0 keeps its data; the 0→2 jump arrives as one call `{from: 0, to: 2}`. `pnpm typecheck` 0, `pnpm lint` ratchet ok (clippy 98, unchanged), `tools/gate.sh --fast` all steps passed.

**Changed during the round.** `data_too_large_to_copy_is_refused_before_anything_changes` expected "17 MB"; the size counted is the stored (sealed) size, which is what the copy costs, so the test now checks the message's shape and that the figure is over 16.

### Task 13 fix round 2 (2026-11-25)

Re-review: one Important problem plus smaller items. Commits 55db5160 (host), 3307bb54 (direct writers), dab6c211 (guide, CONTRACT.md, SDK), 246044f7 (e2e), 2d74e207 (uninstall purge refused before anything is removed; the bundled refresh starts under the app's lock).

- **Data shared by every scope (Important).** `app:<id>:*` belongs to the app id, not to one installed copy, so the data version is now recorded per app id (`core:data-version`, key = app id; backfilled at start from the highest `dataVersion` of the installed copies). The data moves once; a second scope updating to the same version finds it already moved. A copy whose `dataVersion` is lower than the recorded one does not open (`data_too_new`, in every open path) and cannot be installed; a rollback is refused while another scope's copy reads the moved data. Uninstall with purge resets the recorded version to the highest of the copies left (0 if none).
- **Refresh size limit.** `refresh_one` calls `migrate::check_before`, so a bundled copy over 16 MB of data is refused like an update and the history says why.
- **Rollback put-back journaled.** The put-back writes the journal first; a stop in that window is finished at the next start (`a_start_after_a_stop_mid_rollback_gives_the_moved_data_back`).
- **Grants after the migration (ruling 28).** The new version's grants are written only after `migrateData` succeeds; a failed migration leaves the old grants.
- **Direct writers.** Backup restore skips an app whose data is moving and names it in `appsLeftOut`, and refuses an app whose backup is at another data version than the installed copy (also in `appsLeftOut`, with both versions). The retention sweep skips a moving app until the next sweep. Uninstall with purge is refused ("Name is updating; try again in a moment.") before anything is stopped or removed; every migration starts under the app's lock, which uninstall holds, so none begins between the check and the removal.
- **storage.person.** developer/manifest.md says `migrateData` is called for `~person` like a workspace.

**Proof.** `cargo test -p mini-contract -p mini-store -p mini-runtime -p mini-host -p mini --locked`: 851 passed, 0 failed. `tests/updates.rs` 16/16 three runs in a row. Failing first: each new test was run before its fix and failed (the uninstall-purge test failed on the plain message: the app was removed first). e2e at 2d74e207: 101/101, 0 gaps, twice (`.superpowers/sdd/2026-11-24-release-hardening-wave-2/task-13-fix2-e2e-run{1,2}.log`), including "an older copy in a second scope is refused (data_too_new) and the shared data is not moved again". pnpm typecheck 0, pnpm lint 0, lint ratchet ok (clippy 98, no rule loosened), `bash tools/gate.sh --fast` all steps passed.

## Task 14 (2026-11-25): Prompt 5, joining a team from an invite to a first run

**Commits.** `da579b16` (Portal fix, the Rust tests, the runbook line); the e2e script, gate list, EVIDENCE rows and these records follow in the next commit.

**Cause found (Step 2).** An expired invite was refused with "This invite has expired", which does not say what to do. It now reads "This invite has expired. Ask the person who invited you to send a new one." (`crates/mini-portal/src/service/orgs.rs`); it names no team or person. Tests (`crates/mini-portal/tests/api.rs`): expired, used (replayed by the same account or another), revoked, and sent to a different email are each refused; `company.rs`: a joiner gets the team's published policies and nothing from another team, asserting the policy values returned for the joiner, not a panel.

**Question settled: should `agent: { allowFull: false }` show under Settings > Accounts > Agent rules?** No. That line counts `api.rules()` (`ui/shell/src/pages/settings/Accounts.tsx:20`, `:36`), which is the host's list of approval rules (`list_rules`, `crates/mini-host/src/api.rs:1372`, from `store.rule_list()`), not the organisation's policy keys. A policy key reaches the joiner's host through `GET /api/v1/policy` (`api.rs:1196`, `policy::response`, `crates/mini-host/src/policy.rs:380`) and is applied by the host (`agent.allowFull` is enforced by the host, `policy.rs:26`). So the panel is correct, and the script uses a policy with a visible effect: apps `autoUpdate: "off"`.

**e2e: `tools/e2e/first-run.e2e.mjs`** (new, 12 checks). A scratch Portal (`mini portal` on its own data folder) with Notes published, a template requiring it, the workspace Engineering, the apps policy published and two invites (one aged in the Portal's database). A fresh profile with no account; a browser does what the page asks: Get started, Join my organisation, the expired invite (refused in the page's words, nothing joined), the real invite, every step, the recovery key (Copy, Download, Print; the key equals the host's pending key; Done), Open Dashboard. Then: Acme and Engineering in the contexts, Notes installed and required, `GET /policy` carries autoUpdate off, Notes' update policy is locked Off (a change is refused), a spent invite cannot be accepted again, the Dashboard shows Engineering and Notes. It passed 12/12 twice in a row at `da579b16` (load average about 3 from other sessions; those two runs were not saved to a log file). The first two saved runs, at `1283347c`, are `task-14-e2e-run1.log` and `task-14-e2e-run2.log` (load average 14.2 and 13.8). It is in the gate list.

**Runbook.** `docs/dev/PORTAL_RUNBOOK.md` failure table: the expired-invite row now quotes the new message and the test.

**PO-26 (hosting with the shipped CLI): not proven; needs Phase 7.** `tools/portal-drill/solo.py` runs a Portal on 127.0.0.1 with a temporary profile. That is not a deployment (own address, TLS, closed server, shared hosting). Row stays `unproven`, note updated.

**Rows.** SH-04, SH-05, PO-02: `unproven` to `verified` (caveats in each row). P5 items: expired-invite test done; joiner receives the team's policies done; first-run.e2e.mjs done; runbook line corrected; hosting with the shipped CLI, `solo.py` and `drill.py` in CI, and a walk by an unfamiliar tester left to Phase 7.

**Gates.** `cargo test -p mini-portal`: all test binaries passed, 0 failed. `node tools/lint-ratchet.mjs`: ok (the script first raised two rules; fixed). `cargo fmt --check` reports a difference in `crates/mini/build.rs`, a file this task did not touch.

### Task 14 fix round 1 (2026-11-25, on ac23dcfb; commit `cbd3caf7`)

`first-run.e2e.mjs` takes the binary from `MINI_E2E_BINARY` the way the gate runs it (a missing `--binary` no longer exits 2); the Notes check opens Notes from All apps and waits for its editor; the Open Dashboard check no longer swallows its error; the invite id goes into SQL as a parameter; the refusal tests check status and message. Logs: `task-14-fix1-e2e-run1.log`, `task-14-fix1-e2e-run2.log`, `task-14-fix1-gate.log`. The e2e passed twice in a row (13 checks, 0 failed) (load average 4.7 at the start of run 1; the two logs differ). Gate `--fast`: all steps passed (`task-14-fix1-gate.log`).

### Task 14 fix round 2 (2026-11-25, on cbd3caf7; commits `6eca83f4`, `ed460e0f`)

**For a release reader: what changed in the product.** Before this round, a person's own "always allow" rule for the agent let a side-effecting action run without asking, even when the organisation had switched Full off. Now the organisation's ceiling wins: with Full off the action asks (or is refused when only Read is allowed). The organisation's own rules still decide, and a Mini with no organisation policy behaves as before. Code: `crates/mini-host/src/dispatch.rs:335-341` (the ceiling check in `evaluate_with_mode`). Test: `a_persons_always_allow_rule_does_not_lift_the_orgs_full_ceiling` (`crates/mini-host/tests/wave7_core.rs`), failing first. Also: a misaddressed invite acceptance leaves the invite pending and the right person can still accept it (`a_misaddressed_attempt_leaves_the_invite_for_the_right_person`, `crates/mini-portal/tests/api.rs`); the e2e replay and lock checks send a real replay and a valid value. Logs: `task-14-fix2-e2e-run1.log` and `task-14-fix2-e2e-run2.log` are byte-identical (`cmp` finds no difference): one run saved twice, so round 2 has one recorded run, not two. 13 checks passed once on record in round 2; the two separate runs are fix round 3's, at `4a103524` (`task-14-fix3-e2e-run1.log`, `task-14-fix3-e2e-run2.log`). The gate-style run is `task-14-fix2-gate-e2e.log` (a one-entry `GATE_E2E_LIST` test override: check-case, typecheck, lint, test, cargo-test and `e2e:first-run.e2e.mjs` all PASS). No separate log of the plain `gate.sh --fast` run was saved for round 2.

### Task 14 fix round 3 (2026-11-25, on ed460e0f; commits `4a103524`, `f6915640`)

- **Product (dispatch.rs).** When the ceiling set a person's specific Allow aside, a broader Deny the Allow had beaten was never consulted, so the action asked where the person's own rules said Deny. `matching_rule` now picks among the rules the ceiling leaves (`matching_rule_among`, `set_aside_by_ceiling`, `dispatch.rs`); failing first (`a_persons_broader_deny_still_decides_when_the_ceiling_sets_their_allow_aside`, `wave7_core.rs`, failed before the change). New tests: read-only organisation refuses whatever the Allow rule says; without an organisation the Allow rule still runs the action unasked; unit test `a_capped_allow_leaves_the_broader_deny_it_beat_to_decide` (covers an organisation's own Allow staying in force).
- **Removed member's replay (`api.rs`).** The test signs the removed person in again and requires exactly 400 "This invite is accepted." and that they are not in the organisation (was: 400 or 401).
- **e2e (`first-run.e2e.mjs`).** The replay check first requires the invite's preview to say `accepted`, so a still-pending invite fails it. The scratch Portal's database is aged by SQL (a parameter) only to make an invite expire; that is set-up and bypasses no check (the expiry comparison still runs in the real route).
- **Two runs (honest second run).** `task-14-fix3-e2e-run1.log`, `task-14-fix3-e2e-run2.log`: `node tools/e2e/first-run.e2e.mjs`, no arguments, `MINI_E2E_BINARY` set, binary built at `4a103524` with a clean tree except `packages/catalog.json`; each 13 ok, 0 failed, exit 0. `f6915640` changed only a test file after these runs.
- **Gate: three attempts of `bash tools/gate.sh --fast`.** No gate log file was saved for round 3 (the output went to `/tmp/f3-gate.log` and `/tmp/f3-gate2.log`, not kept with the record). Attempt 1: failed on lint (the new test's `map_or` added a clippy count; fixed in `f6915640`). Attempt 2: failed in cargo-test on `schedule_durable::a_window_due_while_background_work_is_paused_waits_and_runs_once_on_resume` under load (load average 13.6 at 12:29, other sessions building); the test then passed alone (7 passed). Attempt 3: all steps passed (check-case, typecheck, lint, test, cargo-test; load average 10.2 at the end).

### Task 15 (2026-11-25): Prompt 32, reviewing a versioned PDF in Reader across two hosts

- **Script.** `tools/e2e/doc-review.e2e.mjs` (10 checks): one local Portal, two separate hosts (A, B) and a third account in another workspace. A shares a PDF from Reader and leaves a note; B sees the Portal's text fallback while Reader is not installed, installs Reader, opens the note from the Portal, comments on page 2; A uploads version 2 as a revision; B sees version 2 and the note still on revision 1 (the P32 brief: "show which notes still point to the old version rather than silently moving them"; on screen: "Written on revision 1, page 2. Revision 2 no longer has this page." in Reader, "Points to rev 1, p. 2 · not in rev 2" and "2 on an older revision" in the Portal); A's answer cites revision 1, page 2; the Portal holds exactly the two files; the other-workspace viewer gets 403/404 and no text.
- **Product defect.** After sharing, the sharer's panel fell back to "Open a PDF to share it for review" with "This file could not be opened as a PDF" (pdf.js: the worker is being destroyed). Cause: `ReaderSession.begin` destroyed the open document and `load` opened the next one at once. Fix at `apps/reader/src/session.ts` (`closing`, awaited in `load`); failing-first test in `apps/reader/test/session.test.ts`.
- **Runs.** `task-15-run1.log`, `task-15-run2.log`: all passed, `cmp` equal. Added to `tools/e2e/gate-list.txt`. CO-08 is `fixed`.

### Task 15 fix round 1 (2026-11-25)

- **Brief sentence.** "Upload a revised copy with pages moved or removed and show which notes still point to the old version rather than silently moving them." Version 2 moves a page and changes a page; the script asserts the Portal's note stays on revision 1 and Reader says so.
- **Product changes.** (1) Reader: every document `destroy` goes through one function that adds it to `closing`, the wait is bounded (4 s, `CLOSE_WAIT_MS`); failing first (`task-15-fix1-reader-failfirst.log`: 3 failed). (2) Reader note wording: a gone page versus a page with different text (review.ts). (3) Ruling 30: the Portal review row has "Open in Reader" at the latest revision, page 1; failing first (2 failed). Unit tests: Reader 127 passed, Portal 430 passed.
- **UI / API split.** See the CO-08 row. No process leaks: every run logs hosts before and after (0 and 0), and a run made to fail on purpose (`task-15-fix1-failrun.log`) also left 0.
- **Runs.** `task-15-fix1-run1.log`, `run2.log` (exit 0, 20-21 s); gate e2e step `task-15-fix1-gate-e2e.log`; `task-15-fix1-gate-fast.log`. The first gate e2e step passed and its lint step failed on one new `any` and one new `!` in tests; fixed in the tests (`task-15-fix1-gate-e2e-lintfail.log`).

