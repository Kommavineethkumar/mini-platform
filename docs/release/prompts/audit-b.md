# Audit: Prompts 29, 32, 34, 39, 43 (2026-11-23)

Read-only audit of branch `release-hardening` (HEAD `73377363`, the same product code as main). Nothing was built or run.
The only sources are greps, reads and git log/show. "Proven" means a test or e2e check exists that exercises the
behaviour. Whether that test passed comes from `docs/release/EVIDENCE.md` and the baseline, not from a new run.

## Summary

| Prompt | Merged? | Overall | Biggest gaps |
|---|---|---|---|
| 29 Staged rollout | yes (`6d3fdf9b`, merge `6058e2cf`) | **partly delivered** | No kit rollouts (they are refused even though kits now exist). No operator UI. The host does not roll back by itself. Uninstall leaves PTYs and worker calls running. No multi-workspace e2e. |
| 32 PDF review in Reader | yes (`fe91c2fe`, merge `cf5e716b`) | **delivered; packaging gap** | The committed `packages/catalog.json` still lists Reader without `portal.api`. Nothing runs end to end on two hosts. |
| 34 Recurring project check | yes (merge `53c398fb`) | **delivered, one acceptance gap** | Views in the Portal app are not counted as "seen" (P34-1). The Check-ins UI is tested only in happy-dom. |
| 39 External review | yes (merge `c9ff7251`) | **partly delivered** | There is no client or UI to connect a source, link an item or disconnect, so a teammate cannot set it up. Everything runs against the in-process simulator only. |
| 43 Run handoff | yes (`p43-run-handoff` is fully merged, ahead=0; merge `b8c7759e`) | **Portal API only** | There is no Agent-app side and no Portal UI. Nothing parks or resumes a real run. |

The merge-audit leads, checked against the code:
- **29, uninstall:** partly confirmed. Uninstall stops `host.service` helpers through the event (service.rs:226-236), but it does not stop PTYs, worker calls or pending UI calls.
- **32, "no commits":** refuted, because the commits listed above exist. The "repack" lead is confirmed for the committed catalog.
- **34:** confirmed.
- **39:** confirmed.
- **43:** the "sits on a branch" part is refuted, because the branch is merged. The work itself is still incomplete.

---

## Prompt 29: Pilot app and kit upgrades with a small team first

Code: `crates/mini-portal/src/service/rollouts.rs` (create :101, report_check :213, change_stage :242, gate :324, held_from_user :350). Gating is applied in `packages::catalog_items`. Design note: `docs/design/staged-rollout.md`. Tests: `crates/mini-portal/tests/api.rs` :1197, :1306 and :1401 (three staged_rollout tests). EVIDENCE AH-22 lists this as unproven ("team pilot has no script").

| Check | Verdict | Evidence |
|---|---|---|
| Two workspace groups, one updated **app** | Delivered and proven (Portal) | api.rs:1197 pilots a workspace, and others keep 1.0.0 |
| One updated **kit** | **Not delivered** | rollouts.rs:107-108 refuses `Kit` with "no kits to stage". The design note says P26 does not exist, but `p26-kit-ui` is merged and `service/kits.rs` exists, so the stated blocker is out of date. |
| Promotion only after checks pass; a blocked pilot prevents promotion | Delivered and proven | rollouts.rs:242-260 (`waitingOn`/`failed`, 409); api.rs:1244-1258 and :1401 (a deleted pilot blocks promotion) |
| Show installed and offered versions and compatibility results | **Partly delivered** | The API returns from/to versions, per-pilot checks and `readyToPromote` (rollouts.rs:54-87). There is no screen (staged-rollout.md:84), and no installed version per workspace or compatibility result beyond the reported check. |
| Rollback preserves app and workspace state | Delivered; host part proven by e2e only | The Portal side has the rollback stage (api.rs:1262-1290). On the host, `updates::rollback` restores files and grants (`tools/e2e/app-release.e2e.mjs`:185-191, "data survived", "settings survived"). The host does **not** react to `rollout.rollBack` by itself (staged-rollout.md:82). |
| Other group sees no unintended update | Delivered and proven | api.rs:1306 (hidden from outsiders and non-pilots) |
| Test packages and signing fixtures only | Delivered | The tests use `dev.vinny.*` fixtures |
| Operator can inspect, stop, and recover the pilot | **Partly delivered**: API only, unproven at the operator level | `POST /rollouts/{id}/{stop,rollback}` exists, but there is no UI and no script that drives two real workspaces (AH-22) |
| Uninstall stops what the app started (merge-audit lead) | **Partly delivered** | `apps::uninstall` (apps.rs:1039-1070) never calls `stop_app` (apps.rs:1094). It only emits `apps.changed/uninstalled`, which stops `host.service` helpers (service.rs:231) and proactive runs. PTYs, worker calls and pending UI calls keep running. The e2e records this as a `gap("owned-work", …"still running")` (app-release.e2e.mjs:257), and open-items.md:41 lists it as possibly leaked process. |

**To settle:** a team-pilot e2e with two workspaces. **To fix:** kit subject support, an operator UI, and a stop on uninstall.

## Prompt 32: Review a versioned PDF together in Reader

Code:
- Portal: `crates/mini-portal/src/service/document_review.rs` (share :311, revise :348, comment :373, reply :443, view :524, revision :556), routes `http/p32_document_review.rs`:15-20.
- Reader: `apps/reader/src/review.ts`, `ReviewPanel.tsx`.
- Portal app: `apps/portal/src/docReview.ts`, `sections/DocumentReviews.tsx`.
- Design note: `docs/design/document-review.md`.

EVIDENCE CO-08 marks it unproven at product level; the per-file tests are listed below.

| Check | Verdict | Evidence |
|---|---|---|
| Share one deliberately selected fixture PDF | Delivered and proven | Upload carries name, bytes and page text only (`review.ts` uploadBody :85). Tests: `tests/document_review.rs:127` (only the chosen file, name without a path), `apps/reader/test/review.test.ts:19`, `review-panel.test.tsx:53` |
| Comment on a passage or page | Delivered and proven | document_review.rs:373 and `find_passage` :106; document_review.rs test :44; review-panel.test.tsx:27 and :40 |
| Review link opens Reader at the reference; accessible fallback | Delivered and proven (unit) | `open.review` intent (reader manifest :491); `locate` (review.ts:110); review.test.ts:57 and :70; docReview.test.ts:13 and :20 (missing Reader falls back to page text). The design note says page view lands on the page but does not paint the passage. |
| Comments tied to the reviewed revision | Delivered and proven | Hash check and stale revision (409); tests :44 and review.test.ts:82 and :92 |
| Revised copy with pages moved or removed shows old notes without moving them | Delivered and proven | `on_latest` (:124) gives `moved [1]` / `not_found`; test :44; review.test.ts:111; docReview.test.ts:33 |
| Missing Reader / no text layer / viewer without access | Delivered and proven (unit and integration) | docReview.test.ts:20; test :161 (404 everywhere, page notes for a scan); review.test.ts:34; review-panel.test.tsx:47 |
| Author's response cites exact revision and passage; no other file exposed | Delivered and proven | `citation_text` (:153); reply test :44; test :127 |
| Reader stays independently installable | Delivered | `portal.api` is optional in the manifest (:510-512); review-panel.test.tsx:65 |
| **Packaging (merge-audit lead)** | **Gap** | The source manifest declares `portal.api` and `open.review`. The committed `packages/catalog.json` at HEAD lists `dev.mini.reader` 1.0.0 with **no** `portal.api`. Only the uncommitted, build-dirtied working copy has it (open-items.md:40). `*.minipkg` is gitignored. Whatever catalog ships must be regenerated, otherwise Reader installs without the grant. |
| End to end | Unproven | Nothing runs on two hosts and there is no real-browser panel test (document-review.md:60) |

## Prompt 34: Run a recurring project check with a human owner

Code:
- Check-ins: `apps/checkin/src/projectcheck.ts`, `projectcheck-service.ts` (previewCheck :62, saveCheckFromPreview :94, runCheck :164, approveRun :258, seen lookup :298), `worker.ts`:21 and :43 (`schedule` capability).
- Portal: `service/check_digests.rs` (publish :43, audience :94, mark_seen :123, seen :132).
- Design note: `docs/design/recurring-project-check.md`.

| Check | Verdict | Evidence |
|---|---|---|
| Weekly digest of overdue test tasks and stale reviews | Delivered and proven | projectcheck.test.ts:451 |
| Preview inputs and audience; schedule or pause; inspect runs | Delivered and proven | projectcheck.test.ts:169 and :183; ui.check.test.tsx:24 and :44; check_digests.rs test :49 |
| Fixture records and a mock provider; never auto-send outside Mini | Delivered and proven | Mock only (design note :84); `a_digest_never_leaves_mini_through_a_webhook` :81 (ids only reach the org audit webhook, by decision); worker.test.ts:20 |
| Owner approves first publication | Delivered and proven | projectcheck.test.ts:191; worker.test.ts:25 |
| Missed window / duplicate wake / timezone and DST / provider outage / loss of access | Delivered and proven (unit) | projectcheck.test.ts:226-253, :269-297, :99-150, :309-326, :337-368; Portal :13 and :66 |
| Reconnect: no double publish, no silent widening | Delivered and proven | projectcheck.test.ts:381, :402, :426 and :439 |
| Owner can tell when it will run / what was gathered / what failed | Delivered and proven (happy-dom) | ui.check.test.tsx:24 |
| **Whether anyone saw the result** | **Partly delivered** | Only Check-ins posts `/project-updates/{id}/seen` (App.tsx:42). The Portal app has no call to `/seen` (grep finds none in `apps/portal/src`). A teammate who reads the digest in Portal is never counted, so "Not seen yet" can be wrong (CR P34-1). |
| Builds on Agent schedules / Recipes | Partly | It uses the host `schedule` capability from the Check-ins worker. I found no reuse of Agent schedules or Recipes, which is a design choice rather than a broken feature. |

There is no e2e for this, and EVIDENCE CO-24 is unproven. **To fix:** record views in the Portal project home.

## Prompt 39: Bring one external review into Portal with a link back

Code: `crates/mini-portal/src/service/external_review.rs` (connect_source :335, disconnect_source :373, link_commit :464, refresh_commit :544, deliver :602, simulator :125-161). Routes are in `http/p39_external_review.rs`:18-22. UI: `apps/portal/src/externalReview.ts` and `sections/CollaborationInbox.tsx`.

| Check | Verdict | Evidence |
|---|---|---|
| Sync one fixture PR or issue as a linked review | Delivered and proven (Portal API) | external_review.rs test :93 |
| Show source, last successful update, mirrors vs Mini-owned | Delivered and proven (pure functions) | externalReview.ts:35-58; externalReview.test.ts:17, :26 and :36 |
| Read-only on the external side | Delivered | The provider trait only has `fetch` (:64) |
| Simulator: duplicate delivery, delayed older update, permission loss, disconnect | Delivered and proven | Tests :130, :219 and :251 |
| No private comments or attachments | Delivered and proven | Dropped on parse (:11 and :67); test :93 |
| Reuse the inbox | Delivered and proven | Inbox row, test :93; `CollaborationInbox.tsx` |
| Teammate can open the item, see if Mini is current, work through an outage | Delivered and proven (API and pure UI) | test :168; `safeHref` |
| **Connect, link and disconnect by a person** | **Not delivered** | `apps/portal/src/portal.ts` only wraps `/review-links/{id}/refresh` (:644). There is no client and no screen for `/projects/{p}/review-sources`, `/review-links` or `DELETE /review-sources/{id}`, so a review can only be created through raw HTTP. |
| Local provider simulator usable outside tests | Cannot tell from reading | It is an in-process simulator. Running a Portal with `MINI_PORTAL_REVIEW_SIMULATOR` set and linking an item would settle it. |

No e2e exists (EVIDENCE CO-09, unproven).

## Prompt 43: Hand a paused Agent run to another person

Code: `crates/mini-portal/src/service/handoffs.rs` (offer :321, accept :425, decline :433, withdraw :439, expire_due :312). Routes are at `http.rs`:588-592. Tests: `crates/mini-portal/tests/handoffs.rs` (9 tests, verified in EVIDENCE AH-20, "Portal API only"). The `p43-run-handoff` branch is fully merged, so nothing is left unmerged.

| Check | Verdict | Evidence |
|---|---|---|
| Owner asks one project teammate (test-only run) | Delivered and proven (API) | tests :90 and :231 |
| Teammate sees completed steps, accessible evidence, exact decision | Delivered and proven (API) | test :267 |
| Accept / decline | Delivered and proven (API) | tests :90 and :139 |
| Change the decision or continue the next step under their own account | **Not delivered** | The Portal only records the acceptance. No Agent code reads `/orgs/{org}/handoffs`. `runHandoffs` in `apps/agent/src/worker.ts`:706 is the unrelated bot-to-bot handoff. |
| Original run parked until one owner | **Not delivered** at the run level | Only the Portal record has a single winner (test :169). No Agent run is parked or reassigned. |
| Never transfer files, credentials, terminal, approvals | Delivered (API data shape) | Summary is limited to snapshots (test :267). There is no runtime to leak through yet. |
| Simultaneous accept / owner withdrawal / teammate without access / local-only step | Delivered and proven (API) | tests :169, :153, :190 and :216 |
| Survives change of shift without repeating work or losing audit | **Partly delivered** | The audit trail exists (`trail` :74). Nothing resumes a run, so nothing shows that work is not repeated. |
| UI | **Not delivered** | Nothing in the Portal or Agent apps calls the routes. The API is not documented either (CR P43-1 is open). |

## Recommended fix work, by risk

1. **P29:** stop owned PTYs and worker calls on uninstall. The simplest fix is to call `stop_app` inside `apps::uninstall`.
2. **P32:** commit a regenerated catalog, or decide whether `catalog.json` is generated (open-items.md:40).
3. **P43:** Agent-app side (park, accept, resume under the new owner) and a Portal UI.
4. **P39:** client and screen to connect a source, link an item and disconnect.
5. **P34:** record views in the Portal project home (P34-1).
6. **P29:** kit rollouts (kits now exist), an operator UI, host auto-rollback and a two-workspace e2e.
