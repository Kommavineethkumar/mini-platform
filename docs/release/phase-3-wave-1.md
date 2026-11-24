# Phase 3, first wave: report

**The phase gate has NOT passed.** `bash tools/gate.sh --e2e --binary <mini>` was run three times on 2026-11-24, at HEAD f4910b3c. All three runs exited 1. `tools/e2e/editor.e2e.mjs` failed in all three. Each run also had a second failure, and it was a different one each time.

Sources: the gate logs are in the Task 10 scratch folder (`scratchpad/t10/run{1,2,3}.out`, `run{1,2,3}-logs/`). The ledger is `.superpowers/sdd/2026-11-23-release-hardening-phase-3/progress.md`. "OI n" means `docs/release/open-items.md` line n.

## The three gate runs

| | Run 1 | Run 2 | Run 3 |
|---|---|---|---|
| Conditions | **Under load I added.** Five of my own background agents were running. Load average (1-min) went from 3.95 to 64.59 over 26 samples. | Quiet: only the gate was running. | Quiet: only the gate was running. |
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

## Gate reliability

Only the editor script fails every time. Every other failure is intermittent.

| Failure | Gate runs failed / passed | Cause |
|---|---|---|
| `editor.e2e.mjs`: a second logo.bin 400 falls outside the one allowed console line | 3 / 0. It also failed alone 5 of 5 (unmodified script) and 7 of 7 (diagnostic copy). | Confirmed as a second, unexpected 400: it comes from the narrow-pane check's view, after the flag clears. Why that view reads logo.bin is not established. Proposed fix (not made): OI 63. |
| `terminal.e2e.mjs`: console warning "task queue exceeded allotted deadline by 50ms" | 1 / 2 (failed in run 2) | Not established (OI 64) |
| `health-ui.e2e.mjs`: "Service health" not found in 20 s | 1 / 2 (failed in run 3) | Not established (OI 65) |
| `engines.rs` `history_reports_navigation_and_noop`: first load times out | 1 / 2 (failed in run 2). It also failed under `--fast` in Tasks 7 and 9. | Not established. This is not the back/forward race (OI 66). |
| `admission-fencing.test.ts:861` | 1 / 2 (failed in run 1, under my load) | Inferred to be load, not confirmed. Alone, 10 of 10 passed in 677–729 ms, about 14% of the 5000 ms limit. Beside the full apps/agent suite it passed in 1038 ms, and the suite had 1777 passed, 0 failed (OI 67). |
| `viewHandoff.startup.test.ts`, mini-caps `worktrees_are_created_listed_and_removed` | 0 / 3 here. Failed earlier under `--fast` (Tasks 7–9). | Not established. No log keeps the worktrees test's message (OI 68). |

## Records changed by Task 10 (commit 8f8f827e)

- **Editor rows AP-33 to AP-41: `verified` → `unproven`.** Their only proof is editor.e2e.mjs, and it failed in all three runs, so it did not pass in at least two of the three. Each row's note names the failing run. AP-39 (product fix c7615871) is now `unproven` as well, not `fixed`.
- **To `fixed`:** AP-86 (f0dfb984), RL-11 (46cc79c2, 542c5353, f5008fda, cc651af8), CO-11 and AH-13 (9e66ca91, 26c12f44). Residual risks are cited in each note.
- **Stay `verified`, with a reason in each note:** AP-84 and AP-85 (the 21ab18e1 fault was in the script, not the product). RL-09 and RL-10 (no failure was ever seen).
- **AP-61, PO-16 (health-ui) and AP-84 to AP-86 (terminal):** the status rule allows passing in two of three runs. Each note records the run it failed.
- **Sizing recounted:** 362 rows: blocked 0, fixed 5, hidden 1, unproven 244, verified 112.

## Tasks 1–9

A helper summarised these from the per-task reports, the ledger and `git show --stat` (`scratchpad/t10/tasks-2-9-summary.md`). I checked against the ledger only the commits and items cited above and in OI 62–68. **The rest of this section is unchecked.**

- **Task 1:** two stale widget tests (sysmon, vault). Tests only: b25aef74.
- **Task 2:** dependency advisories RUSTSEC-2026-0592 and -0594 (`url`, `cookie`), fixed in 322e8772 and 698deeeb.
- **Task 3:** three tests that failed once. One product race: federation delivery passes, 9e66ca91 and 26c12f44. Two tests were test-only races. The `history_reports` back/forward product race remains open (OI 11).
- **Task 4:** Uninstall left processes running: 46cc79c2, 542c5353, f5008fda, cc651af8. Rollback, upgrade and disable still leave them running (read, not run; OI 52–58, 60).
- **Task 5:** the editor script plus c7615871: a non-UTF-8 file now opens as a binary note.
- **Task 6:** Terminal: 21ab18e1, 8b47879c, f0dfb984. The script now reads the WebGL renderer.
- **Task 7:** Release readiness hidden (AH-54, 938f3850).
- **Task 8:** the Capital and Focus scripts were stale. Script-only fixes; no product fault.
- **Task 9:** collab restore and re-send: PO-20 `fixed`, with residuals in OI 32–37. Browser walkthrough failures recorded on AP-04, AP-05 and CO-23.

## Not covered

- Windows and Linux: nothing in this report was run on either.
- How long the browser-test step takes on CI.
- `collab.e2e.mjs`: it is outside the gate.
- The browser walkthrough: it still fails and is not in the gate.
- Any re-run of the full gate after the record edits. These were docs-only edits; `pnpm lint` and `pnpm typecheck` were run, and their results are in the Task 10 report.
