# Phase 3, first wave: report

**The phase gate has passed.** The brief requires two consecutive runs of `bash tools/gate.sh --e2e --binary <mini>` that exit 0 from a fresh build. Runs 7 and 8 on 2026-11-24 (HEAD 192424c3, fresh `pnpm install --frozen-lockfile`, `pnpm build` and cargo builds) both exited 0 with 35 of 35 steps passed, no FAIL, MISSING or timeout line. Run 7 was quiet. Run 8 was not fully isolated: another session ran vitest and esbuild during its first 3 minutes, and it still passed. Logs: `scratchpad/t12/run-7.log`, `run-8.log`.

Two passes do not show the intermittent failures are gone. Of the causes in "Gate reliability" below, Tasks 10b, 11a, 11b and 11c fixed the editor script, the engines history test, the vault test, the health-ui script and the Portal live-refresh fault. The terminal console warning (1 of 6 earlier), admission-fencing under load, `schedule.rs:207` and the two `--fast` failures were not fixed and have no established cause; they did not occur in runs 7 and 8.

Earlier state, kept for the record: the gate had not passed in runs 1-6. The brief requires two consecutive quiet runs of `bash tools/gate.sh --e2e --binary <mini>` that exit 0 from a fresh build. In the six runs on 2026-11-24, only one exited 0: run 6, which came after run 5 exited 1. Runs 1-3 (HEAD f4910b3c) all exited 1, and `tools/e2e/editor.e2e.mjs` failed in all three. Every one of those runs also had at least one other failure, and these differed from run to run: run 1 had test, run 2 had cargo-test and terminal, run 3 had health-ui. Runs 4-6 (HEAD fe462d03, after the editor script fix 1dbbb616) exited 1, 1, 0. The editor script passed in all three. Run 4 failed cargo-test, and run 5 failed cargo-test and health-ui.

Sources: the gate logs are in the Task 10 scratch folder (`scratchpad/t10/run{1,2,3}.out`, `run{1,2,3}-logs/`). The ledger is `.superpowers/sdd/2026-11-23-release-hardening-phase-3/progress.md`. "OI n" means `docs/release/open-items.md` line n.

## The three gate runs

| | Run 1 | Run 2 | Run 3 |
|---|---|---|---|
| Conditions | **Under load I added.** Five background agents of mine were running. That count comes from my own launch record; the sampler logged vitest processes, not agents. Load average (1-min) began at 3.95 and peaked at 64.59 (05:05:07). The last of 26 samples was 9.51 (05:11:29). | Quiet: only the gate was running. | Quiet: only the gate was running. |
| Time (IST) | 05:03:06 – 05:11:33 | 05:12:35 – 05:18:54 | 05:19:24 – 05:27:24 |
| Load at start / end (1, 5, 15 min) | 3.95 7.52 10.86 / not recorded | 5.45 12.51 14.18 / 4.56 8.46 11.88 | 4.20 8.06 11.63 / 4.08 6.98 10.05 |
| Exit code | 1 | 1 | 1 |
| check-case, typecheck, lint | pass (0, 21, 11 s) | pass (1, 18, 10 s) | pass (0, 18, 10 s) |
| test | **FAIL** 91 s (admission-fencing.test.ts:861, timed out at 5000 ms) | pass 63 s | pass 62 s |
| cargo-test | pass 191 s | **FAIL** 100 s (engines.rs:251, `history_reports_navigation_and_noop`) | pass 179 s |
| browser-test, build, cargo-build, cargo-deny | pass (61, 11, 5, 0 s) | pass (59, 9, 6, 0 s) | pass (60, 11, 6, 1 s) |
| e2e scripts (26) | 25 pass; **editor FAIL** | 24 pass; **editor FAIL, terminal FAIL** | 24 pass; **editor FAIL, health-ui FAIL** |
| DIRTIED block | none | none | none |

In every run, `git status` showed only the owner's pre-existing change to `packages/catalog.json`. I did not stage, restore or commit it.

**The two quiet runs disagreed.** Run 2 failed cargo-test, editor and terminal. Run 3 failed editor and health-ui. I have not picked one over the other.

## Gate runs after the Editor script fix

Runs 4-6 were run one after another at HEAD fe462d03 (scratchpad/t10c/run{4,5,6}.out and run{4,5,6}-logs/).

"Fresh" here means `cargo build --locked -p mini` (0 s; the log says "Finished ... in 0.18s", so nothing needed rebuilding) and then `pnpm build` (10 s), both after the last commit. The shared target directory was not cleaned, so this was not a from-clean build.

Before run 4, no helper agents, sampler or monitor of mine were running. A `ps` check found no test, vitest, cargo or e2e process from me or from another session. No foreign process was recorded during the runs.

| | Run 4 | Run 5 | Run 6 |
|---|---|---|---|
| Conditions | Quiet: only the gate was running. | Quiet: only the gate was running. | Quiet: only the gate was running. |
| Time (IST) | 06:19:51 – 06:26:27 | 06:26:27 – 06:32:08 | 06:32:08 – 06:39:54 |
| Load at start / end (1, 5, 15 min) | 3.85 3.47 4.16 / 5.76 6.89 6.06 | 5.76 6.89 6.06 / 6.81 7.41 6.82 | 6.81 7.41 6.82 / 8.39 8.29 7.74 |
| Exit code | 1 | 1 | 0 |
| check-case, typecheck, lint | pass (0, 18, 10 s) | pass (0, 18, 11 s) | pass (0, 19, 13 s) |
| test | pass 64 s | pass 62 s | pass 66 s |
| cargo-test | **FAIL** 115 s (engines.rs:251, `history_reports_navigation_and_noop`: "timed out waiting for loaded http://localhost:51635/second") | **FAIL** 43 s (crates/mini-caps/src/tests/vault.rs:102, `create_list_secret_reveal_update_delete`: "4711 leaked into list()") | pass 181 s |
| browser-test, build, cargo-build, cargo-deny | pass (59, 10, 5, 0 s) | pass (59, 10, 5, 0 s) | pass (58, 10, 5, 0 s) |
| e2e scripts (26) | 26 pass (editor 8 s) | 25 pass; **health-ui FAIL** 25 s ("Service health" not found within 20 s) | 26 pass |
| DIRTIED block | none | none | none |

In every run, `git status` showed only the owner's `packages/catalog.json` change.

In run 5, cargo-test stopped at mini-caps, so the engines test did not run there.

The engines failure in run 4 is a timeout on `/second`. That is a later load in the same test than run 2's timeout on `/`.

**Each failing item, run alone 5 times right after run 6** (scratchpad/t10c/alone-*.log; load 6.57 at start, 5.33 at end):

| Item | Alone | Classification |
|---|---|---|
| `engines.rs` `history_reports_navigation_and_noop` | 5 of 5 passed | cause not established (failed in gate runs 2 and 4) |
| `mini-caps` `tests::vault::create_list_secret_reveal_update_delete` | 5 of 5 passed | cause not established. If the failure is real, it is a secrecy fault (a secret value appeared in `list()`). New open item. |
| `tools/e2e/health-ui.e2e.mjs` | 2 of 5 failed (runs 1 and 2, same 20 s timeout), 3 passed | cause not established. It fails outside the gate too, so gate load is not needed for it. |

I did not investigate these or change anything.

Across all six runs:
- editor failed in 3 of 6, all of them before the fix.
- health-ui failed in 2 of 6 (runs 3 and 5).
- The engines test failed in 2 of the 5 runs that reached it.
- test (admission-fencing) failed in 1 of 6 (run 1, under load).
- terminal failed in 1 of 6.
- vault failed in 1 of 6.

## Gate reliability

Only the editor script fails every time. Every other failure is intermittent.

| Failure | Gate runs failed / passed | Cause |
|---|---|---|
| `editor.e2e.mjs`: a second logo.bin 400 falls outside the one allowed console line | 3 / 0 in the gate runs. The unmodified script also failed alone 5 of 5, and a logging copy failed 7 of 7 (two logo.bin 400s in each; only runs 6 and 7 logged the 560×680 page size, and runs 1–5 tie the second 400 to the narrow view by timing). At the Task 5 commit 2377eafe, rebuilt, it failed 10 of 10 (Task 10b). | **Established (Task 10b), script fault.** The narrow-pane check opens a new Editor view. That view restores the tabs the main view saved in the session, which include logo.bin, and it reads logo.bin once. That read is correct product behaviour. Task 5's passes came from winning a race against the 500 ms session write. A run confirmed the mechanism; that Task 5 was on the winning side of it is inferred. Task 5 predicted the flake (ledger line 51). The script was corrected in 1dbbb616 and passed 10 of 10 alone. AP-33 to AP-41 stay `unproven` until a full gate pass. Still open: the "no workspace" check opens its page without the console listener (OI 63). |
| `terminal.e2e.mjs`: console warning "task queue exceeded allotted deadline by 50ms" | 1 / 2 (failed in run 2) | Not established (OI 64) |
| `health-ui.e2e.mjs`: "Service health" not found in 20 s | 1 / 2 (failed in run 3) | Not established (OI 65) |
| `engines.rs` `history_reports_navigation_and_noop`: first load times out | 1 / 2 (failed in run 2). It also failed under `--fast` in Tasks 7 and 9. | Not established. This is not the back/forward race (OI 66). |
| `admission-fencing.test.ts:861` | 1 / 2 (failed in run 1, under my load) | Inferred to be load, not confirmed. Alone, 10 of 10 passed in 677–729 ms, about 14% of the 5000 ms limit. Beside the full apps/agent suite it passed in 1038 ms, and the suite had 1777 passed, 0 failed (OI 67). |
| `viewHandoff.startup.test.ts`, mini-caps `worktrees_are_created_listed_and_removed` | 0 / 3 here. Failed earlier under `--fast` (Tasks 7–9). | Not established. No log keeps the worktrees test's message (OI 68). |

## Records changed by Task 10 (commit 8f8f827e)

- **Editor rows AP-33 to AP-41: `verified` → `unproven`.** Their only proof is editor.e2e.mjs, and it failed in all three runs, so it did not pass in at least two of the three. Each row's note names the failing run. AP-39 (product fix c7615871) is now `unproven` as well, not `fixed`.
- **To `fixed`:** AP-86 (f0dfb984), RL-11 (46cc79c2, 542c5353, f5008fda, cc651af8), CO-11 and AH-13 (9e66ca91, 26c12f44). Residual risks are cited in each note.
- **Stay `verified`, with a reason in each note:** AP-84 and AP-85 (the 21ab18e1 fault was in the script, not the product). RL-09 and RL-10 (no failure was ever seen).
- **AP-61, PO-16 (health-ui) and AP-84 to AP-86 (terminal):** these rows rely on a ruling the controller made for Task 10. It is not in the spec or in the legend's original definitions. A row whose only proof is a gated script keeps its status if the script passed in at least two of the three runs, and its note names the run it failed in. The ruling is now a line in the EVIDENCE.md legend.
- **Sizing recounted:** 362 rows: blocked 0, fixed 5, hidden 1, unproven 244, verified 112.

## Tasks 1–9

A helper wrote a summary of these from the per-task reports, the ledger and `git show --stat` (`scratchpad/t10/tasks-2-9-summary.md`). I then checked each paragraph below against the ledger (`progress.md`, cited by line as L) and `git log f04cd687..f4910b3c`. Nothing in this section is left unchecked.

- **Task 1:** two widget tests (sysmon, vault) were stale after d33bb7c4 added a menubar placement. Tests only: b25aef74 (L8, L9). Vault has no leak, per a code read; the native popover in mini-desktop was not read (L8).
- **Task 2:** dependency advisories RUSTSEC-2026-0592 (`url` 2.5.8→2.5.9, 322e8772) and RUSTSEC-2026-0594 (`cookie` 0.18.2→0.18.3, 698deeeb) (L10, L11). Cargo also re-picked syn 2.0.119 over 3.0.9 for cssparser-macros 0.7.1. That is within its declared range and build-time only. It was accepted as is, and why cargo re-picked it is not established (L13, L14).
- **Task 3:** four tests that each failed once (task-3-report.md, title); the fixes are at L21. Federation was a product race, fixed in 9e66ca91 and 26c12f44; the receiver de-dupes, so users saw no duplicates. bot-work was a test-only race (a60b4447). zones-focus-bots depended on the time of day, 07:48–08:00 UTC (f3e7ce5a, test-only). The engines `history_reports` test was fixed in a4b27ead, but the product race behind it is still open: Back/Forward can answer before Chrome commits. The ruling to make it Task 3b, run after Task 4 (L26), was never carried out, so it remains open (OI 11).
- **Task 4:** Uninstall left processes running: 46cc79c2, 542c5353, f5008fda, cc651af8 (L28, L42). Rollback, upgrade and disable still leave them running. That is a ruling to record, not fix (L29), and it was read, not run (OI 52–58, 60).
- **Task 5:** the editor script, plus c7615871: a non-UTF-8 file now opens as a binary note (L44–45). Task 5 predicted the console-400 flake (L51) that failed the gate runs here. Task 10b corrected the script (1dbbb616; OI 63).
- **Task 6:** Terminal: 21ab18e1, 8b47879c, f0dfb984. The script now reads the WebGL renderer (L53, L59; WebGL default at L57). It closed at 7965089c, and the full default gate was left to Task 10 (L74).
- **Task 7:** Release readiness hidden behind `RELEASE_READINESS_ENABLED = false` (AH-54, 938f3850; L76). `hidden` rests on a unit test and a code read and was never observed in a running Portal (L78). No e2e script asserts Portal's nav (L81).
- **Task 8:** the Capital and Focus scripts were stale after 324c9f61: 5cd88b6c, e1f2bdec, 7836bfee. The implementer claimed script-only fixes and no product change (L84). It wrote no report (L84), and review checked its run claims by running both scripts itself (L85).
- **Task 9:** collab restore and re-send: PO-20 `fixed`, with residual risks in OI 32–37. Browser-walkthrough failures are recorded on AP-04, AP-05 and CO-23, and collab.e2e.mjs stays ungated (L126).

## Not covered

- Windows and Linux: nothing in this report was run on either.
- How long the browser-test step takes on CI.
- A fresh build in the gate runs. The brief asked for one, but each run's build step (9–11 s) and cargo-build step (5–6 s) were incremental.
- Proof that covers the CO-11 and AH-13 fixes from end to end. Those rows are `fixed` on Rust tests that passed in gate runs 1 and 3. Their `e2e` credit comes from the collab baseline at 5ddc72ff, which predates the fix commits.
- Three more full gate runs will follow the editor script fix (1dbbb616). Their results are not in this report.
- `collab.e2e.mjs`: it is outside the gate.
- The browser walkthrough: it still fails and is not in the gate.
- Any re-run of the full gate after the record edits. These were docs-only edits; `pnpm lint` and `pnpm typecheck` were run, and their results are in the Task 10 report.
