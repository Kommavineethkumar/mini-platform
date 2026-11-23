# Audit C: Prompts 51, 52, 54, 55, 60 (cross-team Agent harness)

Date: 2026-11-23. Worktree `release-hardening` at `f04cd687` (same product code as main). Read-only audit: nothing was built or run. "Proven" means a test exists that exercises the behaviour. Its pass status comes from the baseline (`docs/release/baseline-2026-11-23.md`: `cargo test --workspace --locked`, 1973 passed, 0 failed), not from a run of mine.

Briefs: `prompts/mini-platform-handoff.md` (§ Prompts 51–60 preamble plus each prompt). Prior findings: `prompts/merge-audit-2026-11-22.md`, `docs/release/EVIDENCE.md` rows AH-25, AH-26, AH-28, AH-29, AH-34, AH-54.

## Summary and corrections to earlier findings

- **All five prompts are merged and no branch for them is left unmerged.** The branches `worktree-p51-cross-team-work-order`, `worktree-p52-boundary-approval`, `worktree-p54-evidence-grant` and `worktree-p55-deliverable-acceptance` are ancestors of HEAD. They merged as `16926153` (P51), `0c447f27` (P52), `0f1b3332` (P54) and `a81d8830` (P55). P60 merged as `51c7d917` (p60-release-decision), then through `870e8ceb` (integrate-53-60).
- **Refuted: "only weak traces of code for 52 and 55".** P52 is `crates/mini-portal/src/service/boundary_release.rs` (757 lines) with `tests/boundary_release.rs` (9 tests). P55 is `service/deliverable.rs` (1005 lines) with `tests/deliverable.rs` (11 tests). The earlier keyword search missed them because the code uses the names "boundary release" and "deliverable".
- **Confirmed: P51, P52, P54 and P55 are Portal server only.** Their routes are in `crates/mini-portal/src/http.rs:600-612`. A grep for `work-orders`, `boundary-releases`, `evidence-grants` and `/deliverable` outside `crates/mini-portal/src` finds only the Rust tests, `docs/PORTAL_API.md` and `EVIDENCE.md`. There is no client in apps/, ui/, sdk/ or packages/. The fields named `workOrderId` in `apps/portal/src/jointRun.ts` and `escalation.ts` are free-text fields belonging to P58 and P59; they do not call these routes.
- **Confirmed and sharpened: P60 has a Portal UI section with no test.** `apps/portal/src/sections/Releases.tsx` is reachable by every org role, guests included (`perms.ts:39`, `perms.test.ts:8`). However, the client has **no call to create a record or add items** (`portal.ts:681-690` exports only list, read, sync, signoff and decide). The section can therefore only ever show its empty state unless someone calls the API directly.
- **Cross-cutting gap: none of this touches the Agent harness.** No run in `apps/agent` or `crates/mini-host` creates, reads or reports against a work order, grant or deliverable. The "registered Agent" (P51), the "named run" (P54) and the "run report" (P55) are labels or JSON that the caller supplies. The code says this openly in P55 (`deliverable.rs:20-21`).

---

## Prompt 51: Request Agent work from another team without joining its workspace

**Overall: partly delivered.** The server side is complete and well tested. No user can reach it, and nothing links it to an actual Agent run.

Code: `crates/mini-portal/src/service/work_orders.rs`, with routes at `http.rs:600-602`. Tests: `crates/mini-portal/tests/work_orders.rs` (10).

| # | Acceptance check | Code | Proof | Verdict |
|---|---|---|---|---|
| 1 | Requester sends a work order to another team's queue with an objective, an acceptance condition and links explicitly approved for sharing | `create` `work_orders.rs:257-330`; `clean_links` :131-153 (http(s) only, ≤ MAX_LINKS, secret scan) | `a_request_is_clarified_accepted_and_delivered_back_to_the_original_order`, `an_order_is_checked_before_it_crosses_teams` | **Partly.** The API is proven but there is no surface. I read "explicitly approved" as "the requester typed them onto the order". The links are bare URLs: nothing checks that a linked Portal item is actually shareable with the receiving team. |
| 2 | Receiving lead can accept, decline or request clarification | `step` :372-422; requester `answer` :361-370 | same test; `a_decline_carries_its_reason_and_closes_the_order` | **Partly.** API proven; no surface. |
| 3 | Lead appoints an accountable human who can use a registered Agent | :396-420 (the owner must have WriteTasks in the receiving team; the bot must be in the org and the team) | `the_accepting_lead_can_name_a_registered_agent_for_the_work` | **Partly.** Nothing checks that the bot acts for the named owner (the preamble says "bots act for a named person under existing grants"). Recording the bot starts nothing. No surface. |
| 4 | Result linked back to the original order without exposing the receiving board, private Agent chats or unrelated artifacts | `deliver` :423-450; `view` :193-225 shows the order only | `neither_team_gains_a_way_into_the_other_workspace`, test 1 | **Delivered and proven** (server). |
| 5 | Duplicate submission | idempotency key and same-content dedupe :270-293 | `sending_the_same_request_twice_creates_one_order` | **Delivered and proven.** |
| 6 | Acceptance by two leads at once | compare-and-set `update_work_order(&w, was)` :458 | `two_leads_deciding_at_once_leaves_one_decision` (real threads) | **Delivered and proven.** |
| 7 | Withdrawal before acceptance | :347-359 | `a_request_can_be_withdrawn_until_it_is_accepted` | **Delivered and proven.** |
| 8 | Loss of requester access | `sides`/`load` :77-101 recompute access from membership on every call | `a_requester_who_leaves_the_team_loses_the_order_and_the_team_keeps_it` | **Delivered and proven.** |
| 9 | Done when: two teams can start and track delegated work from one order | — | — | **Partly.** True at the API level only. No team member can do this in the product. |

Counts: 5 delivered and proven, 4 partly delivered, 0 not delivered.

**Work needed**
- W51-1: Bot-owner check. On accept, require that the named bot acts for the named owner, or for someone the owner's grants cover (`work_orders.rs:408-415`, plus a test in `tests/work_orders.rs`). **Small.** Not beta-blocking.
- W51-2: Portal "Work orders" surface: create, the team queue, accept/decline/clarify with owner and Agent pickers, deliver, and the order view (`apps/portal/src/portal.ts`, new `sections/WorkOrders.tsx`, `perms.ts`, `app.tsx`, `perms.test.ts`). **Large.** Not beta-blocking. *Honest beta option: leave it out of reach; see X-1.*
- W51-3: Make links pick from the requester's shared Portal items, with a share check, instead of free URLs (`work_orders.rs:131-153` plus the UI). **Medium.** Only worth doing if W51-2 is built.

---

## Prompt 52: Require independent team approval at a shared boundary

**Overall: partly delivered.** The two-party approval rules are complete and well tested. The approvals use their own mechanism rather than the existing Portal Approvals/confirmation path, and there is no surface.

Code: `crates/mini-portal/src/service/boundary_release.rs`, routes `http.rs:603-605`, publishing through `snapshots::publish_report` (`snapshots.rs:114+`). Tests: `tests/boundary_release.rs` (9).

| # | Acceptance check | Code | Proof | Verdict |
|---|---|---|---|---|
| 1 | One fixture action publishes a sanitized report from the producing team into the consuming team's project | `publish` :720-756, `report_text` :322-339 (secret scan; the report is refused rather than redacted) | `a_report_is_published_only_after_each_team_approves_its_half` | **Delivered and proven** (server). |
| 2 | Both decisions bound to the same report revision, named destination, action and expiry | `binding` :139-144, `held` :377-391 | `an_approval_stops_counting_when_the_report_or_destination_changes` | **Delivered and proven.** |
| 3 | Producing team approves what leaves and consuming team approves what enters; the action stays parked unless both are current | `approve` :662-692, `status` :403-418 | test 1; `what_the_approvals_rested_on_is_checked_again_at_publish` | **Delivered and proven.** |
| 4 | Veto | `veto` :694-718 | `either_team_can_stop_the_release_for_good` | **Delivered and proven.** |
| 5 | Expired approval | `expired` :159, checks at :666, :731 | `approvals_expire_with_the_release` | **Delivered and proven.** |
| 6 | Changed destination or report | `revise` :627-660 (bumps revision, so the binding changes) | `an_approval_stops_counting_when_the_report_or_destination_changes` | **Delivered and proven.** |
| 7 | Late retry and repeated click do not publish twice | single `published` slot, binding quoted at publish | `a_repeated_click_or_a_late_retry_publishes_once` (real threads) | **Delivered and proven.** |
| 8 | One user tries to fill both roles where separation is mandatory | `separation` :123-124, :533-536 (only an org admin can waive it) | `one_person_cannot_approve_for_both_teams` | **Delivered and proven.** |
| 9 | "Use the existing confirmation path" and build on Portal Approvals and Agent permission gates | its own `Approval` struct :81; no reference to the agent-request/approvals queue | — | **Not delivered**, as I read the brief. Approvals never appear in the Portal Approvals list, and no Agent run can propose a release through a permission gate. If the brief meant only "quote what you confirmed", the binding covers that and this check would pass. |
| 10 | Done when: either team can stop the action and no stale approval or repeated click publishes | — | tests 4 and 7 | **Partly.** The rules hold, but no person can press veto or approve anywhere in the product. |

Counts: 8 delivered and proven, 1 partly delivered, 1 not delivered.

**Work needed**
- W52-1: Show pending boundary approvals in the existing Portal Approvals/requests queue (or record why this was a deliberate deviation) (`boundary_release.rs`, `apps/portal/src/sections/` requests section, `portal.ts`). **Medium.** Not beta-blocking.
- W52-2: Surface to propose, approve, veto and publish, showing the binding being approved (`portal.ts`, new section, `perms.ts`). **Large.** Not beta-blocking. *Honest beta option: leave it out of reach (X-1).*

---

## Prompt 54: Lend a specific piece of evidence to another team's Agent run

**Overall: partly delivered.** Read-time enforcement is real and tested. The "named run" is an unauthenticated label, no Agent run ever reads a grant, and there is no owner preview screen.

Code: `crates/mini-portal/src/service/evidence_grant.rs`, routes `http.rs:606-610`. Tests: `tests/evidence_grant.rs` (9, none concurrent).

| # | Acceptance check | Code | Proof | Verdict |
|---|---|---|---|---|
| 1 | Owner grants one receiving team a frozen, redacted excerpt for one named work order and run | `create_at` :535-557 (copies and redacts lines at grant time) | `a_lender_previews_an_excerpt_and_lends_it_to_one_run`, `an_excerpt_is_redacted_again_when_it_is_lent` | **Partly.** Frozen and redacted, both proven. The run is a free string (`run_id` :272-281) that is not tied to any harness run. |
| 2 | Show the owner what the recipient and its mock model will receive, for how long, and whether derived output can be shared back | `preview_at` :525-530, `model_context` :434-446, `shareBack` | test 1 | **Partly.** The API returns everything needed, but there is no screen and no mock-model run consumes `modelContext`. |
| 3 | Enforce the grant when reading, not only in the UI | `read_at` :563-602 re-checks reader, run, expiry, revocation, order, snapshot and lender | `only_the_named_run_in_the_borrowing_team_can_read` | **Delivered and proven.** |
| 4 | Expiry and revocation before retrieval | :563-602, `revoke_at` :608+ | `a_grant_stops_at_its_expiry_and_never_outlives_its_snapshot`, `revoking_stops_future_reads_and_says_what_it_cannot_take_back` | **Delivered and proven.** |
| 5 | A wrong run trying to use the same link | string compare `input.run_id != g.run_id` :568 | test 3 | **Partly.** A different label is refused. However, the borrowing team can see `runId` in the grant view (:477), so any member can quote it. The binding to "one run" is by name only. |
| 6 | A queued run that no longer has access when it starts | read-time re-check :563-602 | `a_queued_run_gets_nothing_once_the_grant_no_longer_holds` (simulated: no real queue exists) | **Delivered and proven** (as a read-time re-check). |
| 7 | Show honestly what the grant cannot recall after an authorized read or export | `enforced{recallAfterRead:false, derivedOutput:false}` :491, text at :450 | `revoking_stops_future_reads_and_says_what_it_cannot_take_back` | **Delivered and proven.** |
| 8 | Done when: a team answers a bounded question with another team's evidence without the Agent getting general workspace access | — | — | **Partly.** No Agent run (P35 preflight, `apps/agent`) fetches a grant, so in practice nothing answers a question with it. |

Counts: 4 delivered and proven, 4 partly delivered, 0 not delivered.

**Work needed**
- W54-1: Bind `runId` to a real run identity, such as a harness-issued run token or a Portal run-ledger entry checked at read time, and stop the run id serving as the only key (`evidence_grant.rs:272-281, 563-602`, the harness run registration, tests). **Large.** Not beta-blocking while unreachable; it **becomes a privacy issue** the day a surface or harness integration ships. Do this before W54-2 and W54-3.
- W54-2: Harness integration, so the context preflight (P35) lists and reads grants for the current run (`apps/agent` preflight, `crates/mini-host`). **Large.** Not beta-blocking.
- W54-3: Owner preview and lend/revoke screen (`portal.ts`, new section). **Medium.** Not beta-blocking. *Honest beta option: leave it out of reach (X-1).*
- W54-4: Concurrency test: revoke racing a read must never return text after the revoke commits (`tests/evidence_grant.rs`). **Small.**

---

## Prompt 55: Let the receiving team accept or reject an Agent deliverable against a contract

**Overall: partly delivered.** The contract, checks, revisions and verdict rules are complete and well tested. Nothing connects them to Agent reports or task discussions, and there is no surface.

Code: `crates/mini-portal/src/service/deliverable.rs`, routes `http.rs:611-612`; the work-order hook is `work_orders.rs:437-441` (`governs`). Tests: `tests/deliverable.rs` (11).

| # | Acceptance check | Code | Proof | Verdict |
|---|---|---|---|---|
| 1 | Requester and provider agree an output type, named acceptance checks and a reviewer before work starts | `propose` :712-786, `agree` :791-830; submit refused until agreed :858 | `terms_are_agreed_before_work_starts_and_the_reviewer_accepts_the_delivery` | **Partly.** API proven; no surface. Terms can still be proposed after the order is accepted. I read "before work starts" as "before the first submission", which the code enforces. |
| 2 | Fixture delivery made of a structured report, cited evidence and a short checklist | `clean_artifact` :381-445 | test 1, `a_delivery_is_refused_whole_when_it_is_malformed_or_carries_a_secret` | **Delivered and proven.** |
| 3 | On submission, deterministic checks run in the receiving scope | `run_checks` :473-499 (server-side, stored per revision) | test 1 | **Delivered and proven.** |
| 4 | Reviewer accepts, rejects with reasons, or asks for another revision | `decide` :895+ (the quoted binding must match :906-912) | test 1, `only_the_right_people_settle_terms_deliver_and_decide`, `nobody_reviews_a_delivery_they_sent` | **Partly.** API proven; no surface. |
| 5 | Sent artifact and feedback preserved when the provider resubmits | revisions append-only :832-894 | `a_resubmission_keeps_what_was_sent_and_the_feedback_it_got` | **Delivered and proven.** |
| 6 | A run reporting success with a missing required source does not close the order | `run_checks` :485; `governs` blocks a plain deliver `work_orders.rs:437-441` | `a_run_that_reports_success_with_a_required_source_missing_does_not_close_the_order` | **Delivered and proven.** |
| 7 | Duplicate submission creates no second delivery | hash plus contract-version dedupe :839-852 | `sending_the_same_delivery_twice_is_one_delivery` (real threads) | **Delivered and proven.** |
| 8 | Superseded checks do not silently apply to new revisions | `contract_version` per revision :871, binding :906-912 | `checks_from_an_earlier_revision_or_earlier_terms_do_not_carry_over` | **Delivered and proven.** |
| 9 | Build on Agent reports and task discussions | `clean_run` :446-457 accepts a self-declared run JSON | — | **Not delivered.** The run report is not tied to an Agent report (for example `held_report_text` in the store), and no verdict or feedback reaches a task discussion. |
| 10 | Done when: both teams can tell whether work ran, what it delivered, and whether the consumer accepted it | view :606-666 | test 1 | **Partly.** "Whether work ran" is the provider's own claim; the module says so (:20-21). Nobody can see any of it in the product. |

Counts: 6 delivered and proven, 3 partly delivered, 1 not delivered.

**Work needed**
- W55-1: Link a submission to the real Agent report it came from (run id plus held-report hash), and post verdicts and feedback to the work order's task discussion (`deliverable.rs:446-457, 895+`, `store/mod.rs`, tests). **Medium.** Not beta-blocking.
- W55-2: Reviewer surface for contract propose/agree, revision history with check results, and accept/reject/revise (`portal.ts`, new section). **Large.** Not beta-blocking. *Honest beta option: leave it out of reach (X-1).*
- W55-3: Decide whether terms may change after acceptance and before the first submission; if not, refuse in `propose` and add a test (`deliverable.rs:712-740`, `tests/deliverable.rs`). **Small.**

---

## Prompt 60: Produce one cross-team decision record for a release readiness review

**Overall: partly delivered.** The record, versioning, sign-off and freeze rules are proven at the API level. Accepted artifacts are only asserted by the caller and never checked against P55, the P52 decisions are not consumed, and the visible Portal section cannot create a record or add items.

Code: model `crates/mini-portal/src/release_decision.rs`, service `service/release_decision.rs`, routes `release_decision_http.rs:20-25`, UI `apps/portal/src/sections/Releases.tsx` with its client in `portal.ts:681-690`. Tests: `tests/release_decision.rs` (6) and model unit tests in `release_decision.rs:231+`. UI test: none (AH-54).

| # | Acceptance check | Code | Proof | Verdict |
|---|---|---|---|---|
| 1 | In a disposable milestone, two teams bring accepted artifacts, check results and explicit unresolved risks into one read-only record | `build_item` `release_decision.rs:73-117`; items `service/release_decision.rs:308-353` (`put_items`) | `both_leads_decide_and_a_new_owner_can_read_why_later` | **Partly.** (a) An artifact is admitted when the client sends `accepted: true` with any hash (`release_decision.rs:18-30, 96-108`); nothing looks up a P55 deliverable, and the code comment says P55 "is not in this checkout". (b) Records are not tied to a milestone. (c) The UI has no create or add-items call, so the flow cannot be started in the product. |
| 2 | Each sign-off tied to what the reviewer actually saw | version plus hash quoted, checked in `check_seen` `service/release_decision.rs:378-405`, used by `signoff` :431 and `decide` :448; UI sends `version` and the shown hash `Releases.tsx:75` | `changed_evidence_needs_a_fresh_signoff_and_old_versions_stay_readable` | **Delivered and proven** (server); the UI path is unproven. |
| 3 | Selected record frozen when both leads choose Proceed or Hold | `outcome` `release_decision.rs:169-177`; decide in service | `both_leads_decide_…`, `a_frozen_record_never_changes` | **Delivered and proven.** No concurrent-decide test. |
| 4 | Changed evidence visible; new version needs fresh sign-off; old version not rewritten | `sync` `service/release_decision.rs:355-376`, immutable versions | `changed_evidence_needs_a_fresh_signoff_and_old_versions_stay_readable` | **Delivered and proven.** |
| 5 | Failing check | `unresolved` `release_decision.rs:158-167` | test 1 asserts `failingChecks == ["smoke"]` (:84, :113) | **Delivered and proven.** |
| 6 | Revoked evidence link | `service/release_decision.rs:120-130` (snapshot revoked or expired, shown as revoked) | `a_revoked_evidence_link_stays_visible_and_forces_a_new_version` | **Delivered and proven.** |
| 7 | Conflicting late update | `baseVersion` check `service/release_decision.rs:316-321` | `a_conflicting_late_update_is_refused_not_overwritten` | **Delivered and proven.** |
| 8 | Reviewer from an unrelated team | team and lead checks in service `view`/`load` | `only_the_two_teams_see_a_record_and_only_their_leads_act` | **Delivered and proven.** |
| 9 | Consume readiness decisions from P52 (and accepted deliverables from P55) | — | — | **Not delivered.** No reference to `boundary_release` or `deliverable` in either release_decision file. |
| 10 | Only record a decision; ship or deploy nothing | no side effects beyond the store and audit | by reading | **Delivered and proven** (by reading; there is nothing to test). |
| 11 | Done when: a new owner can open the record later and tell who agreed, what was open, and why | read view `service/release_decision.rs:178-247`; `Releases.tsx` record view | test 1 (API) | **Partly.** API proven. The UI view exists and is reachable but has never been driven by any test, and it can only show records created through the raw API. |

Counts: 8 delivered and proven, 2 partly delivered, 1 not delivered.

**Work needed**
- W60-1 (**BETA-BLOCKING as shipped**): "Release readiness" is in the nav for every role (`perms.ts:39`), but a user cannot create a record or add items, so the core flow cannot be completed. Simplest honest fix: hide the section for the beta (`apps/portal/src/perms.ts:39`, `perms.test.ts:8,17,38`). **Small.** The alternative is W60-2.
- W60-2: Add create-record and add/replace-items to the client and section (`portal.ts:681-690`, `sections/Releases.tsx`). **Medium.** This replaces W60-1 if the feature should stay visible.
- W60-3: Admit an artifact only from a real accepted P55 deliverable (look up by work order or deliverable id; take the team, revision hash and accepted state from the store, not the client) (`release_decision.rs:18-30, 96-108`, `service/release_decision.rs:308-353`, tests). **Medium.** Without it, a lead can claim acceptance that never happened. That is an integrity gap, not a leak, so it does not block the beta under the rule.
- W60-4: Add P52 boundary-release outcomes as an item kind (`release_decision.rs` KINDS and `build_item`, service, tests). **Medium.**
- W60-5: Milestone binding: an optional Teamboard milestone id on the record, or a recorded decision to drop it (`release_decision.rs`, service, sqlite). **Small.**
- W60-6: UI test for Releases.tsx covering list, record view, sign-off sending the shown version and hash, decide, and the sync banner. Run it as a component test or add it to the e2e gate list (`apps/portal/src/sections/Releases.test.tsx` or an e2e script; `EVIDENCE.md` AH-54). **Medium.**
- W60-7: Concurrency test with two leads deciding at once, giving exactly one freeze (`tests/release_decision.rs`). **Small.**

---

## Cross-cutting items

- X-1: **Beta scope decision for P51, P52, P54 and P55.** The simpler honest option is to leave them out of the user's reach, and nothing needs building for that: no client calls the routes today. Record the decision in `docs/release/open-items.md`. Optionally, put `http.rs:600-612` behind a config flag that is off in beta builds, so the routes are not exposed on a beta Portal (`crates/mini-portal/src/http.rs`, `PORTAL_API.md`). **Small.** It is not beta-blocking either way: the routes are authenticated and their access rules are tested.
- X-2: Correct `EVIDENCE.md` AH-25, AH-26, AH-28, AH-29 and AH-34 notes: 52 and 55 are not "weak traces". Also add that 51, 52, 54 and 55 have no surface and no harness link, and that AH-34's UI cannot create records (`docs/release/EVIDENCE.md`). **Small.**

## Totals

- Work items: 21. Small 8 (W51-1, W54-4, W55-3, W60-1, W60-5, W60-7, X-1, X-2), medium 8 (W51-3, W52-1, W54-3, W55-1, W60-2, W60-3, W60-4, W60-6), large 5 (W51-2, W52-2, W54-1, W54-2, W55-2).
- Beta-blocking: 1, W60-1 (visible P60 section whose core flow cannot be completed). It is cleared by hiding the section (small) or by W60-2 (medium).
- Would become blocking if the feature were exposed: W54-1 (run binding by a guessable label) before any P54 surface or harness integration ships.

## What I could not determine from reading

- Whether the tests pass at this exact HEAD. I did not run them; the baseline reports a full `cargo test` pass on 2026-11-23.
- What the P52 brief meant by "the existing confirmation path": the Portal Approvals queue (my reading, so not delivered) or only quoting the confirmed binding (then delivered). The brief's author would settle it.
- Whether `Releases.tsx` renders and behaves correctly. No test drives it; running it once, or adding W60-6, would settle this.
- Whether the brief intended a real Agent run (harness) to be involved in 51, 54 and 55 for the first pilot. The preamble allows "mock providers"; I treated the missing harness link as partial delivery, not as non-delivery.
