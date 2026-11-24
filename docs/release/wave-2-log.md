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
