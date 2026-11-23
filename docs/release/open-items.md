# Open items for Phase 3

What Phase 3 must fix or decide. Each row says what was observed, where, and the class it was provisionally given; none of these has been investigated, and no cause is claimed. Classes come from [baseline-2026-11-23.md](baseline-2026-11-23.md) ("Failures found so far") unless the row says otherwise. Gate logs named `gate6` are from a `tools/gate.sh --fast` run on this branch on 2026-11-23, kept in that session's scratchpad (not in the repository).

## Failing or unstable tests

| Item | What was observed | Where seen | Provisional class | Phase 3 must |
|---|---|---|---|---|
| ~~`apps/sysmon` `test/manifest.test.ts` "widgets run none-side-effect worker actions"~~ **FIXED (Task 1)** | The test was stale, not the manifest. Commit d33bb7c4 (2026-11-21, "Apps can place widgets and pin actions in the menu bar") deliberately added `menubar` to the summary widget's placements and did not update the test. Test updated to expect `["sidebar", "topbar", "menubar", "dashboard"]`; sysmon vitest 62/62. | see task-1-report.md | resolved | none |
| ~~`apps/vault` `test/widgets.test.ts` "the manifest is valid; the widget is secret, glance-only and needs just the vault"~~ **FIXED (Task 1). Privacy leak: no.** | The test was stale, not the manifest. The same commit d33bb7c4 added `menubar` to the Vault status widget on purpose ("Vault's status opt in"). Evidence: a menu bar widget is drawn through `audienceFilter(..., "topbar")` (ui/shell/src/state/glanceBoot.ts), the island audience, which is glance level for every privacy (sdk/types/redaction.ts `baseLevel`), and only the glance text is shown; the widget's own output is the item count or "Locked", never an item name (the test "never carries an item name, site, kind or id" passes). A placement also only makes the widget offerable; the person must add it (menubar prefs start empty). Test updated; vault vitest 19/19. | see task-1-report.md | resolved: not a leak | none |
| `crates/mini-host/tests/engines.rs` `history_reports_navigation_and_noop` | failed once: panicked at engines.rs:400:5, `{"error":{"code":"upstream_error","message":"The engine refused Page.navigateToHistoryEntry: Not attached to an active page"}}`, left `Null`. Passed 3 of 3 isolated re-runs | gate `--fast` run, `cargo-test` step (gate6/logs/cargo-test.log), 2026-11-23; passed in the baseline cargo test and in logs/gate-fast/cargo-test.log | unclassified (failed once, passed on re-run) | decide whether it is flaky and why; do not quarantine without a recorded reason |
| `apps/recipes` `test/zones-focus-bots.test.ts` "holds a run during a Focus session and registers one retry" | failed once: `AssertionError: expected undefined to be defined` at zones-focus-bots.test.ts:122 (`expect(sched.get(\`${id}:retry\`)).toBeDefined()`). Passed 2 of 2 isolated re-runs | gate `--fast` run, `test` step (gate6/logs/test.log), 2026-11-23 | unclassified (failed once, passed on re-run) | as above |
| `apps/agent` `test/bot-work.test.ts` "renews its claim…" | failed once: `expected 2 to be greater than 2`. Passed 3 of 3 isolated re-runs | gate `--fast` run during the final fix wave, `test` step, 2026-11-23 | unclassified (failed once, passed on re-run) | as above |
| ~~`crates/mini-portal` `tests/federation.rs` `a_portal_that_does_not_answer_holds_up_no_one_else`~~ **FIXED (Task 3). Product race.** | Cause: `OnTheWay::start` (src/federation/mod.rs) built its guard with `bool::then_some`, which evaluates eagerly, so a pass turned away from a portal built and dropped a guard and that drop released the running pass's claim; two passes then sent to one portal at once and the older one wrote stale retry times back (rows due again at `later`: 2+2+1 retried, 1 deferred). Forced (background pass every 0-100 ms, fake portal answering in 0-300 ms, 16 copies in parallel): before 4 of 80 failed, one with exactly `(5, 1)`; after 80 of 80 passed. Unforced, under `cargo test -p mini-portal` as load, 8 loops in parallel: 40 of 40. Regression test `federation::tests::a_portal_already_being_sent_to_cannot_be_claimed_again` (no timing; fails on the old line). | see task-3-report.md | resolved | none |

## Dependencies

None open. The two advisories `cargo deny check` reported (RUSTSEC-2026-0592 in `url`, RUSTSEC-2026-0594 in `cookie`) were fixed in Task 2 by moving to `url` 2.5.9 and `cookie` 0.18.3; see task-2-report.md.

## End-to-end scripts outside the gate

Listed under "Not in the gate yet" in `tools/e2e/gate-list.txt`. Failure text is from the baseline logs (logs/e2e/, logs/e2e-rerun/).

| Script | Recorded failure | Where seen | Provisional class | Phase 3 must |
|---|---|---|---|---|
| terminal.e2e.mjs | 10 of 10 checks fail; first: "auto-starts a first session": `.pane-term:not(.hidden) .xterm-rows` timed out (`locator.innerText: Timeout 8000ms exceeded`). Same on re-run | baseline run and re-run | core flow a user cannot complete | fix, then add to the gate |
| editor.e2e.mjs | 8 of 14 checks fail; first: "editing marks tab dirty; Ctrl+S saves": saved text lacked `// edited by test`. The log ends "9 failed" with 8 FAIL lines. Same on re-run | baseline run and re-run | data loss | fix, then add to the gate |
| capital.e2e.mjs | 1 of 5 fails: "renders weekly patterns": `getByText('1 closed hours')` timed out | baseline run | core flow a user cannot complete | fix the app or the selector, then add |
| focus.e2e.mjs | 2 of 3 fail; first: "saves and selects a custom preset": `getByText('Add a custom preset')` timed out | baseline run | core flow a user cannot complete | fix, then add |
| shell-focus.e2e.mjs | no check ran: TypeError at line 80, `dev.mini.terminal` frame not found (an earlier attempt failed on a missing Playwright headless shell) | baseline run | not a blocker (gives no evidence either way) | make the script run, then judge |
| collab.e2e.mjs | bot-schedule-catchup fails in all 3 runs: "the host has a portal account". canvas-big-move failed 1 of 3 runs: "B got 14 of 13 commits inline and refetched 0 times" | baseline notes run, canvas run and re-run | bot-schedule-catchup: core flow a user cannot complete; canvas-big-move: **unclassified, investigate first: possible duplicated data** | fix both; an intermittent pass does not clear canvas-big-move |

Not failures, also outside the gate: canvas-perf.mjs (a benchmark: exit 0, writes a summary), relay-efficiency.e2e.mjs (not run: opens a real Cloudflare quick tunnel and hardcodes `/tmp/mini-relay-efficiency`), lib.mjs and relay-meter.mjs (helpers).

## Build and release

| Item | What was observed | Where seen | Provisional class | Phase 3 must |
|---|---|---|---|---|
| `pnpm build` rewrites `packages/catalog.json` | the tracked file is modified after every build | baseline "Dirtied by the build"; every gate run with the `build` step | not classified | decide whether the file is generated (untrack it) or must be stable (make the build deterministic) |
| app-release.e2e.mjs passes with 3 known gaps | exits 0, 56/56 checks pass, and prints 3 GAP lines: `[compat]` manifest has no maxHost/API range (a maxHost key is ignored); `[owned-work]` a PTY the pilot spawned is still running after uninstall; `[migration]` no host-run data migration on upgrade or rollback | baseline run (logs/e2e/app-release.log); it is in the gate as an exception to "every check passing" | not classified | decide for each gap: fix before release, or accept and document |
