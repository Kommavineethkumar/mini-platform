# Prompt 6 — release evidence review and sequencing (2026-11-22)

Branch `p04-p06-release-evidence`, based on `main` at 60350e26. This is a review only: nothing was merged, deployed or published.

**Sources.** Prompt 4's results ([prompt-04-app-release-pilot-2026-11-22.md](prompt-04-app-release-pilot-2026-11-22.md) and its JSON) plus what is already on `main`:
- docs/PARITY.md, PARITY_PLAN.md, PUNCHLIST.md, RELEASING.md, DISTRIBUTION.md, dev/PORTAL_RUNBOOK.md;
- the Prompt 2, 3 and 5 merges (67062704, 37cc9763, adb86ec5);
- Prompts 16, 29 and 48, and the scenarios in `tools/e2e`.

**Labels** used in the tables:
- **[RUN]** run in this review;
- **[TEST]** an automated test exists on main but was not re-run here;
- **[DOC]** stated in a doc only;
- **[ASSUMED]** inferred, with no run behind it.

## Go / no-go

| Claim | Decision | Why |
|---|---|---|
| Keep shipping the macOS beta to known testers | **GO** | It is self-signed and not notarized, and testers know that (RELEASING.md:3). Nothing reviewed here makes it worse |
| "Parity with the incumbent tools" | **NO-GO** | Eight P0 rows are open in PARITY.md: B15, B24, H4, H7, H25, S7, R1, R2. There were no Mac or Windows acceptance runs (PARITY_PLAN BL6) |
| Cross-app workflow as the first feature slice | **GO to demo, NO-GO to claim it as tested end to end** | Prompt 3 has unit and component tests only (agent 11 cases, editor 6). There is no e2e |
| Independent app releases | **NO-GO** | The lifecycle passed 56/56 [RUN], but uninstall leaves package-owned work running [RUN, GAP]. There is no upper version bound and no migration contract, and packages are not signed |
| Broader Portal rollout (orgs beyond a pilot) | **NO-GO** | The drills pass [TEST/DOC], but org enrollment has no end-to-end browser walk-through (`solo.py` is "not walked in a browser"). The drills are not in CI. No first supported deployment has been named |

## Gates and their evidence

| Gate | Evidence | macOS | Windows / Linux | State |
|---|---|---|---|---|
| G1 Parity blockers closed | PARITY.md P0 rows (:244–373); PUNCHLIST PL-30/31/35 "done in code, not run" | partial: PL-30 not run on a Mac | Windows "built but untested" (PARITY.md:401); Linux has headless performance numbers only | **open** |
| G2 Reopen behaves predictably | Prompt 2: editor tabs and cursor, pop-out windows (up to 12, clamped onto a screen), terminal sessions not restarted, Agent chat read-only. Unit and Rust tests [TEST] | not run in a live GUI | [ASSUMED] the same code path; `window_state.rs` handles different screens per OS | **open**: no GUI run, and the defaults are undecided (D1) |
| G3 Cross-app workflow | Prompt 3 Agent → Editor review: `apps/agent/test/editor-review.test.ts`, `apps/editor/test/review.test.tsx` [TEST] | component level only | [ASSUMED] (TS only) | **open**: needs one e2e |
| G4 Install / upgrade / rollback | `tools/e2e/app-release.e2e.mjs` 56/56 on four runs, and `tools/app-release-pilot.mjs` 28/28 [RUN] | **run**: headless debug host 0.1.1-beta.1, arm64 | not run. [ASSUMED] the same; Windows ConPTY ownership is the risk | **open**: B1–B3 below |
| G5 Staged rollout and private catalog | Prompt 29 portal tests (`crates/mini-portal/tests/api.rs:1197,1306,1401`) [TEST]; Prompt 48 `private_catalog.rs` ×2 and `private-catalog.e2e.mjs` [TEST] | not re-run here | not run | ready for a pilot, **but** the host never rolls back by itself on a stopped rollout (staged-rollout.md:77–85) |
| G6 Org enrollment and Portal operations | Prompt 5: invite replay made idempotent [TEST]; `drill.py` backup/restore 19/19, upgrade 24/24, migrate 25/25 [DOC]; Prompt 16 rollout rehearsal (`collab.e2e.mjs --only rollout-rehearsal`) [TEST] | the OS the drills ran on is not recorded | the systemd and Docker forms are documented (DISTRIBUTION.md:57–97) but not run here | **open**: no browser walk-through, not in CI, and a downgrade to 0.1.0 is not warned about |
| G7 Signing and updates | RELEASING.md:3, :150, :182–185 | self-signed, not notarized | Windows unsigned; Windows clean install, upgrade and uninstall pending; Linux rehearsed under a temporary prefix | **open**: blocked on the owner (Apple Developer account, Authenticode certificate) |

## Release blockers vs later

**Blockers.** Each one gates a claim in the go/no-go table.
- **B1 Uninstall must stop package-owned work.** Run the `stop_app` teardown inside `apps::uninstall` (`crates/mini-host/src/apps.rs:1039`), then turn the GAP probe into a check. This is small.
- **B2 A migration contract.** Either snapshot the app's data on update and restore it on rollback, or write a rule into CONTRACT.md that apps must stay forward-compatible for one version, with a check for it.
- **B3 A host and API version range.** Add a `hostApi` or `maxHost` field, and refuse unknown top-level fields from third-party packages at install. Today they are silently ignored.
- **B4 The parity P0 rows**, before any parity claim: B15, B24, H4, H7, H25, S7, R1, R2. Fix PARITY.md where it is stale first: R1 and S7 have moved since 2026-11-07.
- **B5 Acceptance runs.** One macOS GUI run covering reopen, pop-outs and the Update button, and one Windows clean install / upgrade / uninstall run (PARITY_PLAN BL6, PUNCHLIST PL-30/31).
- **B6 Org enrollment proven end to end** in a browser against the chosen first deployment, with the drills run in CI.

**Later.** These are not blockers:
- package signatures, i.e. the signed CDN catalogue DIST1–3 (needed for a public store, not for a private pilot);
- the host rolling back by itself when a rollout is stopped;
- `auto-safe` updates and the probation running out, exercised end to end;
- PL-36/37 licence notices shown in the app;
- Postgres and quotas for the Portal;
- Linux arm64, Flatpak and apt;
- self-update (R2).

R2 stays a parity blocker, but it does not block the pilot.

## Recommended order and next batch

| # | Item | Depends on | Size |
|---|---|---|---|
| 1 | B1: uninstall runs the stop teardown, and the probe becomes a check | — | S |
| 2 | Refresh the PARITY.md P0 rows against PUNCHLIST and RELEASING (only R1, S7 and the stale rows) | — | S |
| 3 | e2e for the cross-app workflow: an Agent question card → Editor review on the real host, as in `tools/e2e/*.e2e.mjs --binary`. This is the first feature slice to show | — | M |
| 4 | B3 version range and B2 migration contract (design note first, then code). Re-run `app-release.e2e.mjs`, which should then show both gaps as `CHANGED` | D2, D3 | M |
| 5 | B5: macOS GUI acceptance run (reopen defaults, pop-outs, Update button → `/started`), then the same run on Windows | 1; D1; Windows needs BL2 or an unsigned exception | M |
| 6 | Close the parity P0 rows, starting with the security ones: H7, B15, B24, S7 | 2 | L |
| 7 | B6: org enrollment walked in a browser on the first deployment, with the drills in CI | D4 | M |
| 8 | Pilot independent releases of Notes to the Prompt 29 pilot workspaces, through the Prompt 48 private catalog | 1, 4, 7 | M |

This order follows the brief:
- parity blockers are closed (rows 2 and 6) before any parity claim;
- the cross-app workflow is shown first (row 3);
- install, upgrade and rollback are proven (rows 1 and 4) before independent app releases are promised (row 8);
- org enrollment is validated (row 7) before a broader Portal rollout.

## Open decisions

| # | Decision | Options, and the evidence behind them | Recommendation |
|---|---|---|---|
| D1 | Reopen defaults | Today restore is always on with no setting, and the Resume strip is on (`ui/shell/src/state/store.ts:141`). Prompt 20 recommends Resume plus editor tabs, but this was not tested with users | Keep it on. Add one setting, "Reopen windows and tabs", before the GUI acceptance run |
| D2 | Pilot app | Notes: its state is easy to inspect, it has headless actions, and it passed the Prompt 4 lifecycle | **Notes** |
| D3 | Supported host versions | Only 0.1.1-beta.1 exists. The catalog floor is 0.1.0 (RELEASING.md:19). `minHost` 0.1.1 locks out beta builds (semver) | Support 0.1.1-beta.1 and later. Ask app authors to target `0.1.1-beta.1`, not `0.1.1`, until the final release |
| D4 | First supported Portal deployment | Two documented forms: systemd and Docker, both behind TLS (DISTRIBUTION.md:57–97). One org on its own server vs several orgs on shared hosting (PORTAL_API.md:739–745). No doc names one | One org, Docker behind TLS, on its own server. It matches the drills and Prompt 48's restricted network |

## What was not run

- Windows and Linux, for anything.
- The macOS desktop app in release mode, signed: the window, the Update button, reopen and pop-outs. Prompt 4 used a headless debug host and made the shell's `/started` call itself.
- Any older or newer host build (none exists).
- Re-running the Prompt 2, 3, 5, 16, 29 and 48 tests on this branch. Their results are quoted from main ([TEST]/[DOC]).
- The Portal drills (`drill.py`, `solo.py`) and a browser walk-through of org enrollment.
- The 24-hour probation running out, `auto-safe` updates, org version pins, and Windows ConPTY ownership.
- Any production catalog, deployment or publication. The only portal used was a throwaway on 127.0.0.1.
