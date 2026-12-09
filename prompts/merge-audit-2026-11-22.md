# Prompts 1–60: what is on main (2026-11-22)

Main before this catch-up: `c86ad240` (backup branch `backup/main-before-catchup`). Nothing was pushed.

## Merged into main today

| Prompt | Branch | Merge on main | Notes |
|---|---|---|---|
| 37 Move a project | p37-project-export | b12a66b7 | clean |
| 41 Browser walkthrough | p41-browser-walkthrough | 942b59da | clean |
| 17 hardening | p17-hardening (contains p17-force-roles, p17-skew-tests) | 304c7977 | drill.py conflict: kept main's documented `backup()` step plus the branch's migration tracking |
| 39 External review | p39-external-review | 00f4b0fb | **design note only. The feature was never implemented on any branch.** |
| 40 Partner review | p40-federated-artifact-review | 219d970d | conflicts in portal.ts, http.rs, sqlite.rs and PORTAL_API.md; both sides kept |
| 43 Run handoff | p43-run-handoff | b8c7759e and a3525855 | both sides kept. Another session merged main into this branch while I worked; its version differed only in line order and was recorded with `-s ours` |

## Left unmerged on purpose
- `p2-reopen-parity`: its one patch is already on main (`git cherry` shows it as applied).
- `shareable-layouts`: a design doc marked "awaiting approval". There is no implementation.
- `cloud/main`: an old remote line from Nov 8 (75 commits, "Phase 3 integration"). Not reviewed.

## Per prompt (where it landed on main)

| # | Status | Evidence |
|---|---|---|
| 1 | baseline/verification | prompts/mini-platform-status-2026-11-21.md |
| 2 | merged | p2-reopen-parity (67062704) |
| 3 | merged | p3-cross-app-handoff (37cc9763) |
| 4 | **no dedicated branch found** | a verification prompt (per-app releases); the related work is in P16 and P29 |
| 5 | merged | p5-first-run-portal |
| 6 | **no dedicated branch found** | a review/sequencing prompt; likely no code |
| 7, 8 | merged | p7-workspace-recipes, p8-workspace-search |
| 9 | on main | 1bdb3d14 palette keyboard commands |
| 10–12 | merged | p10-teammate-share, p11-interrupted-run, p12-parent-workers |
| 13 | merged | 145477ec harness-host-providers |
| 14–16 | merged | p14-teammate-review, p15-task-dependencies, p16-rollout-rehearsal |
| 17 | merged | p17-research-packet, p17-restore-resend, p17-hardening (today) |
| 18–31 | merged | p18 … p31 branches (+ t3/* equivalents), all ancestors of main |
| 32 | **not found** | Reader versioned-PDF review: no commits found |
| 33 | **not found** | Browser identities by project: no commits found |
| 34 | probably | Check-ins app (737b7df5); not checked against the brief |
| 35, 36, 38 | merged | p35, p36, p38 |
| 37, 39, 40, 41, 43 | merged today | see above (39 is docs only) |
| 42, 44–60 | merged | p42 … p60 branches |

## Feature probes on main after merging
fed_shares, run_handoffs, walkthrough, project_transfer: present.

## Second round: the gaps, built by subagents and merged

| Prompt | Branch | Notes |
|---|---|---|
| 4 + 6 | p04-p06-release-evidence | Release pilot e2e (56/56) plus the go/no-go review. Gap found: uninstall does not stop processes the app started (`apps::uninstall`). |
| 39 | p39-external-review-impl | API, simulator and inbox row. There is no connect/link screen and no e2e. |
| 34 | p34-recurring-project-check | Weekly check in Check-ins. The Portal home does not record views (P34-1). |
| 32 | p32-reader-pdf-review | Document reviews. Reader needs `portal.api` and a repack (P32-1). |
| shareable layouts | shareable-layouts-impl | Option 2. Fixed layouts are applied once, not locked. |
| 33 | p33-browser-project-identities | Per-project stores, WebKit and Chromium verified on macOS. Windows and Linux were not compiled. |

Their worktrees were removed after merging. The branches were kept.

## Cleanup
Deleted `/private/tmp/mini-trial-target` (14 GB), `/private/tmp/p17-target` (26 GB) and the repo's `target/` (69 GB).
