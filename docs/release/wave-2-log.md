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
