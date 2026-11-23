# Audit A: Prompts 2, 3, 4, 5 (read-only)

Scope: worktree `release-hardening` (same product code as `main`). Briefs from `prompts/mini-platform-handoff.md` (sections "Prompt 2"–"Prompt 5"),
plus `prompts/merge-audit-2026-11-22.md` and `prompts/mini-platform-status-2026-11-21.md`. Nothing was built or run; verdicts come from
reading code, tests, `docs/release/EVIDENCE.md`, `docs/release/open-items.md`, `docs/release/baseline-2026-11-23.md` and git history.

Verdict key: **DP** delivered and proven · **DU** delivered, unproven · **PD** partly delivered · **ND** not delivered · **CT** cannot tell.
"Proven" means a unit/integration test or e2e script exercises the behaviour; it says nothing about whether the gate currently runs it
(see `tools/e2e/gate-list.txt`).

Git (merges into this branch): P2 `67062704` (`p2-reopen-parity`), P3 `37cc9763` (`p3-cross-app-handoff`), P4 `a9727c0d`
(`p04-p06-release-evidence`, with P6), P5 `adb86ec5` (`p5-first-run-portal`). Only `p2-reopen-parity` still exists as a local branch, and it
holds **one unmerged commit**: `ac3a8eb2` "Editor: the manifest test lists the storage.kv capability the session store needs" (a test-only
fix; see P2 work item 8). The P3 and P5 branches have been deleted, and everything on them is merged.

---

## Prompt 2 — Verify original workflows and reopen behaviour

**Overall: partly delivered.** Per-app restore code and unit tests exist for Agent, Editor, Terminal layout and desktop window state;
nothing restarts the real host and reopens the app, so every "persistence across restart" row in EVIDENCE is *unproven*, Browser tabs are not
persisted, and terminal sessions are documented as not surviving a host restart.

Reading of the brief: "compare against original Mini" is satisfied by a parity table (`docs/PARITY.md`); "reopen" means quit the real app
and start it again on the same profile.

| # | Acceptance check | Code | Proof | Verdict |
|---|---|---|---|---|
| 2.1 | Compare host vs original Mini on this machine (Browser, Editor, Terminal, Agent, top bar, focus, panes) | `docs/PARITY.md` (rows B1, B5, T4, X2…) | Document only; built from reading, not side-by-side runs | PD — no record of running the original app alongside |
| 2.2 | Quit and reopen two distinct workspaces; layout, tabs, editor position, agent state return | `crates/mini-desktop/src/window_state.rs` (`plan_restore`, clamp to monitors, `sanitized`), `native.rs` `save_open_pops` | `window_state.rs` unit tests (`open_pops_round_trip…`, `restore_clamps_an_unplugged_monitor…`, `unseen_keys_kept…`) | DU at app level — EVIDENCE SH-03 (reopen) and SH-06 (window state) are *unproven*; no script restarts the host |
| 2.3 | Agent: last chat per workspace, running runs not falsely shown running | `apps/agent/src/ui/restore.ts` (`readSelection`/`writeSelection`/`clearSelection`, `LEGACY_LAST_CONV` migration); `apps/agent/src/ui/controller.ts` `findInterruptedRuns`, `resumeInterrupted`, `discardInterruptedRun` | `apps/agent/test/restore-reopen.test.ts`, `restore-selection.test.ts` (mocked kv) | DU — unit only; AP-xx "persistence across restart" rows unproven |
| 2.4 | Editor: open files, front tab, cursor; unsaved drafts | `apps/editor/src/session.ts` (`SessionStore`, `MAX_SESSION_TABS`, `SESSION_WRITE_DELAY_MS`, legacy localStorage migration), `apps/editor/src/App.tsx` restore | `apps/editor/test/reopen.test.ts`, `session.test.ts` (workspace switch, malformed entries, kv failure) | DU — unit only; `editor.e2e.mjs` is out of the gate (8/14 fail, Ctrl+S lost edit) |
| 2.5 | Terminal: restore layout, don't pretend dead sessions run | `apps/terminal/src/layout.ts` `goneSession`, `apps/terminal/src/App.tsx` one-line notice | `apps/terminal/test/layout.test.ts` | PD — sessions are *not* restored after a host restart (PARITY T4 "partial"); `terminal.e2e.mjs` 10/10 fail, out of gate |
| 2.6 | Browser: tabs and position return | No tab save/load found in `apps/browser/src/core/tabs.ts` / `ui/Main.tsx` (grep for kv/localStorage tab persistence returned nothing) | none | ND (or CT if persisted elsewhere — a grep of `apps/browser/src` for any `kv.set` of tabs would settle it; I found none) |
| 2.7 | Pop-out windows return | `native.rs` `open_pops`, `window_state.rs` pops | Rust unit test only | DU |
| 2.8 | Home Desk Resume / Focus Stack reopen | not found; `git show bcc10ef3` and grep `home desk|focus stack|resume entry` match only docs | none | ND — brief's concepts exist only in docs (merge audit says same) |
| 2.9 | Parity/restore table and smallest fixes for blockers | `docs/PARITY.md` | — | PD — table exists, blockers (T4, Browser tabs, focus.e2e) not fixed |
| 2.10 | Done: each workflow has reproducible evidence and next check | EVIDENCE SH-03, SH-06, AP-*-persistence rows | all *unproven* | ND for evidence |

**Work needed (P2)**
1. Restart e2e: script that starts real host on a temp profile, opens Editor + Agent + Terminal in two workspaces, quits, restarts, asserts layout/tabs/cursor/last chat. New `tools/e2e/reopen.e2e.mjs`, reuse `tools/e2e/lib.mjs` `startRealHost`. **Large.**
2. Browser tab persistence per workspace (save/restore tab list + active tab via host kv). `apps/browser/src/core/tabs.ts`, `apps/browser/src/ui/Main.tsx`, new `apps/browser/test/tabs-restore.test.ts`. **Medium.**
3. Terminal: after restart, show restored panes with "session ended" notice and one-click new shell in the same cwd; test in `apps/terminal/test/layout.test.ts`. **Medium.** (Real PTY revival is out of scope.)
4. Fix `editor.e2e.mjs` Ctrl+S failure and return it to the gate (`tools/e2e/editor.e2e.mjs`, `apps/editor/src/App.tsx`, `tools/e2e/gate-list.txt`). **Medium.**
5. Fix `terminal.e2e.mjs` (no prompt visible) and return it to the gate. **Medium.**
6. Window-state restore e2e or host integration test (save → relaunch → `plan_restore` result) in `crates/mini-desktop/tests/`. **Small.**
7. Decide Home Desk/Focus Stack: record as out of scope in `docs/PARITY.md` or commission. **Small** (decision).
8. Merge or cherry-pick `ac3a8eb2` from `p2-reopen-parity` (editor manifest test expects `storage.kv`); check `apps/editor/test/manifest.test.ts` passes on main. **Small.**

---

## Prompt 3 — Prove one cross-app workflow (Browser → Agent → Editor)

**Overall: delivered, mostly proven at unit level; the end-to-end path from a Browser selection is unproven.**

Reading: "one selected browser page or excerpt into Agent… then open the agent's proposed change for review in Editor".

| # | Acceptance check | Code | Proof | Verdict |
|---|---|---|---|---|
| 3.1 | Take a selected page/excerpt into Agent in the intended project | `apps/browser/src/ui/Main.tsx` ask-agent (`dev.mini.agent`, `share.url`, selection), `apps/agent/src/ui/launch.ts` `fromIntent`/`pageAttachment` | `apps/agent/test/launch.test.ts` | DU end-to-end — EVIDENCE AP-05 unproven; `browser-walkthrough` skipped in both baseline runs |
| 3.2 | Open the agent's proposed change for review in Editor | `apps/agent/src/ui/common.ts` `sendReviewToEditor`, `AskCard.tsx`, `apps/editor/src/review.ts` `parseReview`, `editor.open.v1` | `apps/agent/test/editor-review.test.ts`, `apps/editor/test/review.test.ts`; `change-set.e2e.mjs` (XA-02 verified) | DP for Agent→Editor |
| 3.3 | Provenance visible: source URL/local ref, excerpt, project, originating run | `apps/agent/src/core/vision.ts` `provenance()`, `MAX_PROVENANCE_EXCERPT`; `review.ts` fields `sourceUrl`,`excerpt`,`project`,`runId` | `vision-and-ensemble.test.ts` ("keeps provenance…", "drops a non-http(s) source"), `editor-review.test.ts` | DP (unit) |
| 3.4 | Only intentionally selected content; page text as data; no credentials | `vision.ts` untrusted-data wrapping; `launch.ts` caps | `vision-and-ensemble.test.ts` "marks a page handed over… as untrusted data" | DP (unit); no test that cookies/private state are never sent — CT, settled by a test asserting the attachment contains only selection + URL |
| 3.5 | Review explicit before applying | Editor review read-only until approve (`review.ts`, editor App) | `review.test.ts`; change-set e2e | DP |
| 3.6 | Success, cancel/deny, wrong project, missing app, duplicate | `common.ts` result kinds (`not_found`, refused, `duplicate`), `review.ts` `wrongProject` | `editor-review.test.ts` ("reports a missing Editor", "refusal", "duplicate"), `review.test.ts` ("wrong workspace", "idempotent duplicate") | DP (unit, mocked bridge) |
| 3.7 | Failure paths leave workspace unchanged | review not applied on refusal | `review.test.ts` "closing the panel leaves the workspace unchanged" | DP (unit) |
| 3.8 | Short flow diagram/description plus evidence | none found under `docs/` for P3 | — | ND |
| 3.9 | Done: happy path end to end without manual copying | Browser→Agent leg untested in real app | — | PD |

**Work needed (P3)**
1. e2e from a local fixture page: select text in Browser → Ask the Agent → proposal → Editor review shows URL/excerpt/project/run; then cancel and assert files unchanged. Extend `tools/e2e/change-set.e2e.mjs` or new `cross-app.e2e.mjs`. **Large.**
2. Unit test that the Browser hand-off carries only selection + URL (no cookies/storage/other tabs): `apps/browser/test/` + `apps/agent/test/launch.test.ts`. **Small.**
3. Write the flow description (one page, with the intents and failure outcomes): `docs/design/cross-app-flow.md`. **Small.**

---

## Prompt 4 — Pilot independent Mini app releases

**Overall: partly delivered.** Pipeline v1→v2, permissions review, rollback, headless, neighbour survival and checksum refusal are proven by
`app-release.e2e.mjs` (56/56, in the gate). Three gaps are printed by the script itself and recorded in open-items: `minHost` is ignored,
no migration contract, uninstall leaves owned work (PTY) running.

| # | Acceptance check | Code | Proof | Verdict |
|---|---|---|---|---|
| 4.1 | Package, sign/verify, install v1, upgrade v2 with existing pipeline | `tools/pack-apps.mjs`, `packages/catalog.json`, `crates/mini-host/src/apps.rs` | `app-release.e2e.mjs` [install],[upgrade] | DP |
| 4.2 | Package trust (checksum refusal) | host install verify | e2e [trust] wrong checksum refused | DP |
| 4.3 | Compatible host / API version ranges | `crates/mini-contract/src/schema.rs` `KNOWN_FIELDS` has no `minHost` | e2e prints GAP [compat] | ND |
| 4.4 | Permission changes reviewed | permission review listing | e2e [permissions] 1.3.0 opens a review | DP |
| 4.5 | Data/state migrations, safe recovery | no migration contract; data kept across versions only | e2e prints GAP [migration] | ND (only "data survives" proven) |
| 4.6 | Rollback | `apps.rs` rollback | e2e [rollback] | DP |
| 4.7 | Neighbouring app/terminal not restarted | — | e2e [neighbour] | DP |
| 4.8 | Headless pilot proves runs without UI | — | e2e [headless] `notes.create.v1` | DP |
| 4.9 | Uninstall stops package-owned work | `apps.rs:1039` `uninstall` purges kv/grants/sessions but does not kill PTYs or workers it owns | e2e prints GAP [owned-work] | ND |
| 4.10 | Compatibility matrix, rollback result and gaps | `docs/research/prompt-04-app-release-pilot-2026-11-22.md` + `.json` | — | DP (document) |
| 4.11 | Done: repeatable lifecycle on supported host versions without rebuilding host | single host version only | — | PD |

**Work needed (P4)**
1. Honour `minHost`/`maxHost`: add to `KNOWN_FIELDS` (`crates/mini-contract/src/schema.rs`), refuse install/upgrade in `crates/mini-host/src/apps.rs`, flip e2e GAP to a check (`tools/e2e/app-release.e2e.mjs`). **Medium.**
2. Uninstall stops owned work: kill PTYs/workers whose owner is the app in `apps.rs` `uninstall` (and `pty.rs`), host test in `crates/mini-host/tests/`, flip e2e GAP. **Medium.**
3. Migration contract: manifest `migrations` / data version, run on upgrade, refuse downgrade that can't read data; host test + e2e. **Large.**
4. Run the pilot against two host versions (old binary + new) to produce a real matrix. **Medium.**

---

## Prompt 5 — Simplify first run and Portal setup

**Overall: partly delivered.** Portal side is strong (setup code, invites incl. replay fix, rate limits, offline errors, drills for upgrade/
backup/restore/migrate, runbook). Solo first run and teammate join are proven headlessly/at API level only; the onboarding UI (EVIDENCE SH-04)
has no script; expired invites and "correct policies on join" have no test.

| # | Acceptance check | Code | Proof | Verdict |
|---|---|---|---|---|
| 5.1 | Solo first launch without an org, ready-to-use workspace | `ui/shell/src/pages/onboarding`, `FirstRunChoice.tsx` | `tools/portal-drill/solo.py` (11 checks, headless; not in CI); SH-04 unproven | DU — "Not walked in a browser" (runbook) |
| 5.2 | Teammate accepts invite, gets correct apps | `crates/mini-portal/src/service/orgs.rs` `accept_invite` (~646), template `installs` | `tests/api.rs:364` `invite_preview_accept_memberships`, `company.rs:229`; `idp-onboarding.e2e.mjs` (PO-04..07 verified, in gate) | DP for membership/apps |
| 5.3 | …and correct defaults and policies | — | no test asserts policies applied to a joiner | CT — a portal test reading the joiner's effective policy after accept would settle it |
| 5.4 | Admin deploys and configures Portal once | setup code (`setup_code.rs` tests), `docs/dev/PORTAL_RUNBOOK.md` §1 | `crates/mini-portal/tests/setup_code.rs`; hint text in `ui/shell/src/pages/settings/Accounts.tsx:119` + `onboarding.express.ui.test.ts:253` | DP |
| 5.5 | Identity/policy/hosting revealed only when needed | onboarding express path | `onboarding.express.ui.test.ts` | DU (UI unit only) |
| 5.6 | Retry / duplicate enrollment | replay rule `orgs.rs:650-660`; 409 on double register | `api.rs:393` replay, `api.rs:1177` removed member can't replay | DP |
| 5.7 | Invalid invite | `orgs.rs` not_found | `api.rs` `/invites/nope/preview` 404, wrong account 403, revoked 400 | DP |
| 5.8 | Expired invite | `model.rs:305` `Invite::state` → "expired" | **no test found** (grep for invite expiry in `crates/mini-portal/tests`, `solo.py`, `idp-onboarding.e2e.mjs` empty); runbook table claims "verified" | DU — runbook overclaims |
| 5.9 | Offline/error states | `crates/mini-host/src/portal.rs:124` `upstream_error` | `mini-host/tests/portal.rs:266`, `service.rs:288`, `ratelimit.rs` | DP (API); UI shows offline — DU |
| 5.10 | Cross-org isolation | scope checks in services | `company.rs:254` invite refuses another org's projects, `collab.rs:207`, `api.rs:1291`, `federation.rs` | DP |
| 5.11 | Repeatable deployment and upgrade | runbook §1, §5 | `drill.py --mode upgrade|migrate|skew|downgrade` (manual; runbook: not in CI) | DU in CI terms — proven by recorded drill runs only |
| 5.12 | Backup/restore | `tools/portal-drill/backup.py`, runbook §4 | `drill.py` cold (19/19), `--mode live-backup` (10/10), recorded | DU in CI terms |
| 5.13 | Successful enrolment of first client (not just healthy server) | runbook §1.5 | `idp-onboarding.e2e.mjs`, drill host side | DP |
| 5.14 | Shortest paths, blockers, reusable admin runbook | `docs/dev/PORTAL_RUNBOOK.md` incl. "Known gaps" | — | DP (document) |
| 5.15 | Done: unfamiliar tester completes each journey or reaches a precise stop | no tester walk-through recorded | — | ND |

**Work needed (P5)**
1. Expired-invite test: set `expires_at` in the past (as `snapshots.rs:191` does) and assert 400 "This invite is expired." in `crates/mini-portal/tests/api.rs`. **Small.**
2. Joiner policies test: publish an org policy, invite, accept, assert the joiner's effective policy/defaults. `crates/mini-portal/tests/company.rs` or `api.rs`. **Small–medium.**
3. Onboarding UI e2e (SH-04): blank profile → solo path → Personal workspace usable; and invite path via UI. New `tools/e2e/first-run.e2e.mjs`, add to gate list. **Large.**
4. Put `solo.py` and `drill.py` (all five modes) in a scheduled/CI job once a release binary pair exists (`tools/gate.sh` or CI config). **Medium.**
5. Unfamiliar-tester walk of the three journeys with recorded stop points; append to runbook. **Medium** (human time).
6. Correct runbook table line "Expired invite … verified" until item 1 lands. **Small.**

---

## Caveats
- I did not open every unit test body; names were matched to checks by their `it(...)`/`fn` titles.
- 2.6 (Browser tabs) rests on a negative grep; if tab persistence lives outside `apps/browser/src`, revisit.
- Gate inclusion matters: `editor.e2e.mjs`, `terminal.e2e.mjs`, `focus.e2e.mjs` and `browser-walkthrough` are not in the gate.
