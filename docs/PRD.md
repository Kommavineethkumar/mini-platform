Decision needed: Bhaskar — sign the Windows build (BL2) or accept an unsigned exception. Cut D Windows ACs (AC-4, AC-5) are blocked until you pick.

# Mini (mini-platform) product requirements

**Owner** Bhaskar · **Date** 2026-12-03 (Asia/Calcutta) · **Cut record** `docs/PRD.md`

## Priority index

Unlock order **A→B→D→C→E** approved 2026-12-03 by Bhaskar. Priority follows “Recommended order and next batch.” Cut IDs are labels, not rank; the table below is the rank order, and cuts A and B/D/C/E interleave because the source orders items, not cuts. A cut can unlock in stages. In particular, the Notes pilot is the last step of A. Source: `docs/research/prompt-06-release-review-2026-11-22.md`.

| Priority | Cut | Work unlocked |
|---|---|---|
| 1 | A | Make uninstall stop package-owned work. |
| 2–3 | B | Refresh the stale P0 rows, then exercise the Agent question card → Editor review on a real host. This is the first feature slice to show. |
| 4 | A | Set the compatibility and migration contracts and prove rollback. |
| 5 | D | Set the reopen default and run macOS GUI and Windows installer acceptance. |
| 6 | C | Verify the security P0s against the refreshed ledger and close the remaining enforcement gaps. |
| 7 | E | Walk org enrollment in a browser on the selected deployment and run the operations drills in CI. |
| 8 | A | Pilot Notes through the private catalog after release safety and org enrollment pass. |

## Attention list

| Needs attention | Owner action or block |
|---|---|
| Open cuts | All five cuts APPROVED 2026-12-03 by Bhaskar. Unlock order A→B→D→C→E is approved. The release review supports continuing the macOS beta with known testers. Independent app releases, full parity and broader Portal rollout still have open gates. (`docs/research/prompt-06-release-review-2026-11-22.md`) |
| Waiting on product decisions | **Open:** sign Windows build (BL2) vs accept unsigned exception. Cut D Windows ACs (AC-4, AC-5) are blocked until the owner picks. D1–D4 are approved as drafted: D1 “Reopen windows and tabs” on by default; D2 Notes is the pilot app; D3 host floor is `0.1.1-beta.1` and later; D4 first Portal deployment is one org on its own server, Docker behind TLS. (`docs/research/prompt-06-release-review-2026-11-22.md`) |
| Engineering blocks | Choose the B3 manifest representation and B2 data contract before changing install or rollback. The Notes pilot also depends on E. S7 needs a per-key disposition because some policies still have no consumer. Cut D Windows ACs are blocked on the signing choice. (`docs/research/prompt-06-release-review-2026-11-22.md`, `docs/PUNCHLIST.md` PL-3) |
| QA blocks | Secure a Mac for a live desktop run and a clean Windows machine. **Open:** sign Windows build (BL2) vs accept unsigned exception. Cut D Windows ACs (AC-4, AC-5) are blocked until the owner picks. E needs access to the approved D4 deployment and CI drill results. Headless runs, compilation and documented drill counts leave those gates open. (`docs/PARITY_PLAN.md` BL2/BL6, `docs/RELEASING.md`, `docs/research/prompt-06-release-review-2026-11-22.md`) |

### Ambiguities

- **P0 row age.** `docs/PARITY.md` lists eight P0 gaps. Release-review B4 explicitly calls out movement on R1 and S7. PL-47 also identifies stale Wave 7 change requests, including PAR1–PAR4, PAR7 and Browser B6. A landed change, a working platform and a closed parity claim are different evidence levels. B records each separately. (`docs/PARITY.md`, `docs/PARITY_PLAN.md`, `docs/PUNCHLIST.md`, `docs/CHANGE_REQUESTS.md`, `docs/research/prompt-06-release-review-2026-11-22.md`)
- **Browser labels and coverage.** B24 means the *third-party cookie setting* in the P0 comparison and this PRD. The earlier inventory in `docs/PARITY.md` also uses B24 for themes. Browser **CR B6** covers permission/auth prompts. Release-review **blocker B6** covers org enrollment. Linux and Chromium checks exist for permissions, auth and cookies. macOS and Windows have compile-only evidence in the parity plan, and Windows may return `unsupported` for cookie policy. (`docs/PARITY.md`, `docs/PARITY_PLAN.md`, `docs/CHANGE_REQUESTS.md`, `docs/PUNCHLIST.md` PL-30/31/45)
- **Policy, signing and updates.** The parity plan marks S7 done while naming unenforced keys. PL-3 marks it partly done and includes both newer dispositions and an older list of ten unenforced keys. Use the newer per-key dispositions and verify the readers. R1 has progressed to a stable self-signed macOS beta and rehearsed artifacts. Notarization and Windows publisher signing remain open. R2 remains a parity gate even though it can wait for the private pilot. (`docs/PARITY_PLAN.md`, `docs/PUNCHLIST.md`, `docs/RELEASING.md`, `docs/research/prompt-06-release-review-2026-11-22.md`)
- **Release evidence.** Prompt 4 exercised a headless macOS debug host against a throwaway Portal. Its passing lifecycle allowed known gap probes, used Notes versions with the same storage shape and simulated the shell’s `/started` call. Only one host build was available. The compatibility check below therefore varies package declarations, and D separately requires the desktop button. (`docs/research/prompt-04-app-release-pilot-2026-11-22.md`, `docs/research/prompt-06-release-review-2026-11-22.md`)

## CUT-2026-12-03-A · App release safety and Notes pilot

Decision needed: none. D2 Notes and D3 host floor `0.1.1-beta.1` are approved. Eng still chooses the B3 range representation and B2 migration contract within this cut.

Status: APPROVED 2026-12-03 by Bhaskar

**Sources:** `docs/research/prompt-04-app-release-pilot-2026-11-22.md`, `docs/research/prompt-06-release-review-2026-11-22.md`, `docs/design/app-distribution.md`, `docs/design/staged-rollout.md`.

**Outcome and deploy surface.** A pilot user can install, update, roll back and remove Notes through the private Portal catalog on a compatible Mini host while neighboring apps keep running.

**In**

- B1 uninstall teardown for the package’s worker, PTYs, pending UI calls and questions.
- B3 design note and install-time enforcement of `hostApi` or `maxHost` alongside the minimum host requirement. Refuse unknown top-level fields in third-party manifests.
- B2 design note choosing snapshot/restore or a checked rule that the previous app version can read the next version’s data.
- D2 Notes in the Prompt 29 pilot workspaces through the Prompt 48 private catalog, after E passes.

**Out**

- Public store, individual package signatures and signed CDN catalog.
- Automatic host rollback on a stopped rollout, `auto-safe` and probation-expiry end-to-end coverage. Desktop Update-button acceptance belongs to D.

| AC | Observable acceptance | Evidence |
|---|---|---|
| AC-1 | Uninstall a package with active owned work. | Proof: fixture id. QA: pass if the worker and owned PTY stop, pending UI calls are cancelled, questions expire, and the neighboring Terminal stays live. The former PTY gap must fail the fixture if it recurs. |
| AC-2 | Install third-party packages with declarations that include or exclude the available host, and one with an unknown top-level field. | Proof: API JSON. QA: pass if the approved range admits the compatible beta, the host refuses both floor and upper-range mismatches, and it rejects the unknown field at install. |
| AC-3 | Upgrade Notes with a changed storage shape, then trigger rollback under the selected contract. | Proof: fixture id. QA: pass if the previous version reads the restored snapshot or reads the newer data under the checked compatibility rule, and the release lifecycle restores the previous files, install record and grants without restarting the host. |
| AC-4 | Release Notes to a Prompt 29 pilot workspace through the Prompt 48 private catalog. | Proof: API JSON. QA: pass if the enrolled pilot workspace can install and upgrade the catalog package and the note, settings and placement survive the update. |

**Unlock order.** AC-1 first. D2/D3 are approved; after the contract design choices, run AC-2 → AC-3. AC-4 requires AC-1–AC-3 and E AC-1–AC-2.

**Change control.** 2026-12-03. Replaces nothing. Scope additions require a new dated cut.

**Eng task (role Eng = Engineering Lead bot).** `docs/PRD.md`, 2026-12-03, cut A. APPROVED 2026-12-03 by Bhaskar. Start in unlock order A→B→D→C→E. AC-1 → AC-2 → AC-3 → AC-4, observing the E gate. Proof map: AC-1 fixture id, AC-2 API JSON, AC-3 fixture id, AC-4 API JSON.

**QA task (role QA = Startup QA Bot).** Rewrite checks to cut A only. Soft-pass forbidden. Proof map: AC-1 fixture id, AC-2 API JSON, AC-3 fixture id, AC-4 API JSON.

## CUT-2026-12-03-B · Real-host cross-app review and P0 refresh

Decision needed: none. The P0 ledger correction and the Agent → Editor review as the first feature slice are approved.

Status: APPROVED 2026-12-03 by Bhaskar

**Sources:** `docs/research/prompt-06-release-review-2026-11-22.md`, `docs/PARITY.md`, `docs/PARITY_PLAN.md`, `docs/PUNCHLIST.md`, `docs/CHANGE_REQUESTS.md`, `docs/RELEASING.md`.

**Outcome and deploy surface.** A user can open the matching Editor review from an Agent question card in the Mini shell on a real host, and readers of the parity ledger can see which P0 claims have runtime evidence.

**In**

- Refresh stale P0 comparison rows against the punchlist, parity plan and release evidence, including R1 and S7.
- Exercise the existing Agent question card → Editor review path end to end against the host binary.

**Out**

- A whole-ledger rewrite, additional cross-app workflows and implementation of security or release parity under the documentation change.

| AC | Observable acceptance | Evidence |
|---|---|---|
| AC-1 | Reconcile the P0 comparison rows with PL-47, PL-3, platform coverage and the release rehearsal. | Proof: SHA. QA: pass if the revision identifies landed behavior, platforms actually run and outstanding checks for each corrected row, including the remaining signing and policy gaps. |
| AC-2 | Drive an Agent question card through the shell into Editor review on the real host. | Proof: fixture id. QA: pass if the end-to-end run identifies the host binary and shows that acting on the card opens the corresponding review in Editor. A component-only run leaves this AC open. |

**Unlock order.** AC-1 → AC-2 in recommended priority. AC-1 unlocks C. The review lists no technical dependency between the ledger edit and the workflow run.

**Change control.** 2026-12-03. Replaces nothing. Scope additions require a new dated cut.

**Eng task (role Eng = Engineering Lead bot).** `docs/PRD.md`, 2026-12-03, cut B. APPROVED 2026-12-03 by Bhaskar. Start in unlock order A→B→D→C→E. AC-1 → AC-2. Proof map: AC-1 SHA, AC-2 fixture id.

**QA task (role QA = Startup QA Bot).** Rewrite checks to cut B only. Soft-pass forbidden. Proof map: AC-1 SHA, AC-2 fixture id.

## CUT-2026-12-03-B2 · Agent → Editor review reliability fixes

Decision needed: none. Approved.

Status: APPROVED 2026-12-03 23:27 IST by Bhaskar (raised 23:25 IST from Eng's B AC-2 run)

**Sources:** Eng report on `tools/e2e/agent-editor-review.e2e.mjs` (3/6 checks failing, baseline b9890e9); CUT-2026-12-03-B AC-2.

**Outcome and deploy surface.** In the Mini shell on a real host, the first "Review in Editor" click on an Agent question card opens the review in a visible Editor, even when Editor was closed.

**In**

- Ready-before-handler race: a hidden/cold-started Editor must not report ready until `editor.open.v1` is registered (first click must not return `not_found`).
- Visible target: the review must open in a visible Editor instance; the card may only say "Shown in the Editor" when the review is actually on screen.

**Out**

- Showing the step id in the review panel (backlog).
- Any other cross-app workflow, Editor UI redesign, or changes to Agent card copy beyond matching the real result.

| AC | Observable acceptance | Evidence |
|---|---|---|
| AC-1 | With Editor closed, first "Review in Editor" click opens the review. | Proof: fixture id. QA: pass if the real-host e2e shows no `not_found` on first click and the review opens. |
| AC-2 | Review lands in a visible Editor and the card confirmation matches. | Proof: screenshot. QA: pass if the screenshot shows the review visible in Editor alongside the card's "Shown in the Editor", and the e2e asserts the target instance is visible. |
| AC-3 | `tools/e2e/agent-editor-review.e2e.mjs` passes 6/6 on the real host. | Proof: fixture id. QA: pass if the run identifies the host binary and all 6 checks pass; this also closes CUT-B AC-2. |

**Unlock order.** AC-1 → AC-2 → AC-3. AC-3 passing closes B AC-2.

**Change control.** 2026-12-03. Adds to CUT-2026-12-03-B; replaces nothing.

**Eng task (role Eng = Engineering Lead bot).** Do not start until APPROVED. AC-1 → AC-2 → AC-3. Proof map: AC-1 fixture id, AC-2 screenshot, AC-3 fixture id.

**QA task (role QA = not set; Startup QA Bot declined acceptance QA).** Rewrite checks to cut B2 only. Soft-pass forbidden. Same proof map.

## CUT-2026-12-03-C · Security P0 verification and closure

Decision needed: none. H7, B15, B24 and S7 are in scope as drafted, with platform-specific evidence and an explicit disposition for every unenforced S7 key.

Status: APPROVED 2026-12-03 by Bhaskar

**Sources:** `docs/PARITY.md`, `docs/PARITY_PLAN.md`, `docs/CHANGE_REQUESTS.md`, `docs/PUNCHLIST.md` PL-3/30/31/45/47, `docs/research/prompt-06-release-review-2026-11-22.md`.

**Outcome and deploy surface.** Agent users receive a review prompt for flagged web content, Browser users can control site access and cookies, and Portal admins can see which policies the host and apps enforce.

**In**

| Row | Starting disposition |
|---|---|
| H7 / PAR2 | Landed per PL-47 and marked done in `docs/PARITY_PLAN.md`. Verify the guard before closing the stale P0. |
| B15 / PAR3 / Browser CR B6 | Permission and HTTP-auth UI landed per PL-45/47. Linux and Chromium have runtime coverage. Native macOS and Windows verification remains. |
| B24 / PAR3 | Setting and engine wiring landed. Linux and Chromium were tested. Verify actual native behavior, including the possible Windows `unsupported` result. |
| S7 / PAR4 / PL-3 | Partly done. PL-3 identifies `agent.domains`, `data.auditRetentionDays`, `data.blockSecretsInPrompts` and `models.defaultModel` as host-enforced and `devices.approval` as Portal-enforced. Five keys still lack consumers. |

**Out**

- H4 page tools, H25 MCP client, R1 signing and R2 self-update. New underlying features for policy keys with no consumer require a separate cut.

| AC | Observable acceptance | Evidence |
|---|---|---|
| AC-1 | Exercise H7 with untrusted page text, a flagged result and a sensitive action on another site. | Proof: fixture id. QA: pass if web results are wrapped as untrusted, the scanner flags the fixture, the run drops from Full to Ask for the rest of the task, and the sensitive action requires review. |
| AC-2 | Request site permissions and HTTP authentication in Browser on the claimed engines. | Proof: fixture id. QA: pass if a real page triggers each prompt, its answer reaches the requester, and remembered permission decisions respect site and profile boundaries. Record macOS and Windows runtime results alongside Linux and Chromium. |
| AC-3 | Load a page with a third-party cookie under Allow and Block. | Proof: fixture id. QA: pass if the cookie is available under Allow and blocked under Block on each platform claimed. An `unsupported` result keeps that platform’s row open. |
| AC-4 | Compare Portal enforcement labels with effective policy and consumer behavior. | Proof: fixture id. QA: pass if each enforced key has a reader and a passing behavior check, including pending-device approval, and `browser.allowExtensions`, `data.allowExport`, `data.syncEnabled`, `devices.blockAfterDays` and `devices.requireEncryption` remain visibly “Not enforced yet” wherever they lack a consumer. |

**Unlock order.** B AC-1 → C AC-1 → AC-2 → AC-3 → AC-4. This closes only the security claims supported by the recorded checks.

**Change control.** 2026-12-03. Replaces nothing. Scope additions require a new dated cut.

**Eng task (role Eng = Engineering Lead bot).** `docs/PRD.md`, 2026-12-03, cut C. APPROVED 2026-12-03 by Bhaskar. Start in unlock order A→B→D→C→E. After B AC-1, work AC-1 → AC-2 → AC-3 → AC-4. Proof map: fixture id for each AC.

**QA task (role QA = Startup QA Bot).** Rewrite checks to cut C only. Soft-pass forbidden. Proof map: fixture id for each AC, identifying the platform for Browser checks.

## CUT-2026-12-03-D · Reopen setting and desktop acceptance

Decision needed: sign the Windows build (BL2) or accept an unsigned exception. Cut D Windows ACs (AC-4, AC-5) are blocked until the owner picks. D1 “Reopen windows and tabs” on by default is approved.

Status: APPROVED 2026-12-03 by Bhaskar

**Sources:** `docs/research/prompt-06-release-review-2026-11-22.md`, `docs/research/prompt-04-app-release-pilot-2026-11-22.md`, `docs/PUNCHLIST.md` PL-30/31/35, `docs/PARITY_PLAN.md` BL2/BL6, `docs/RELEASING.md`.

**Outcome and deploy surface.** A macOS desktop user can control what reopens and update an app from its window, and a Windows user can install, launch, upgrade and remove the desktop beta.

**In**

- D1 setting, live macOS GUI reopen and pop-outs, and the shell’s Update button.
- Clean Windows desktop install, Start/WebView2 launch, upgrade with existing data and uninstall.

**Out**

- Notarization, acquiring signing credentials, Store certification, Linux packaging and host self-update.

| AC | Observable acceptance | Evidence |
|---|---|---|
| AC-1 | On macOS, relaunch with the approved default, then change “Reopen windows and tabs” and relaunch again. | Proof: screenshot. QA: pass if the setting persists, enabled restore brings back editor tabs and cursor, and disabled restore leaves prior windows and tabs closed. |
| AC-2 | Reopen a macOS workspace containing pop-outs, Terminal and Agent chat. | Proof: screenshot. QA: pass if restored pop-outs are on screen, Terminal sessions have not restarted and restored Agent chat is read-only. |
| AC-3 | Click Update in the macOS app window. | Proof: API JSON. QA: pass if the button updates the app and the shell itself sends the successful `/started` report for that app. |
| AC-4 | Install on a clean Windows desktop and launch Mini from Start. | Proof: screenshot. QA: pass if setup completes and the installed app opens its WebView2 interface under the approved signing disposition. |
| AC-5 | Create a note in the previous Windows build, upgrade in place, reopen the note, then uninstall. | Proof: fixture id. QA: pass if the upgraded app opens the original note and uninstall removes the app with the data-retention behavior documented in the release instructions. |

**Unlock order.** D1 is approved → D AC-1 → AC-2 → AC-3. After BL2 or the approved unsigned exception, run AC-4 → AC-5. **Open:** sign Windows build (BL2) vs accept unsigned exception. Cut D Windows ACs (AC-4, AC-5) are blocked until the owner picks.

**Change control.** 2026-12-03. Replaces nothing. Scope additions require a new dated cut.

**Eng task (role Eng = Engineering Lead bot).** `docs/PRD.md`, 2026-12-03, cut D. APPROVED 2026-12-03 by Bhaskar. Start in unlock order A→B→D→C→E. D1 is approved. Observe the A gate. AC-1 → AC-2 → AC-3 may start. AC-4 and AC-5 are blocked until the owner picks BL2 signing or an unsigned exception. Proof map: AC-1 screenshot, AC-2 screenshot, AC-3 API JSON, AC-4 screenshot, AC-5 fixture id.

**QA task (role QA = Startup QA Bot).** Rewrite checks to cut D only. Soft-pass forbidden. Proof map: AC-1 screenshot, AC-2 screenshot, AC-3 API JSON, AC-4 screenshot, AC-5 fixture id.

## CUT-2026-12-03-E · Browser enrollment and Portal operations

Decision needed: none. D4 is approved: one org on its own server, Docker behind TLS.

Status: APPROVED 2026-12-03 by Bhaskar

**Sources:** `docs/research/prompt-06-release-review-2026-11-22.md` B6/D4/G6, `docs/design/company-and-federation.md`, `docs/design/staged-rollout.md`.

**Outcome and deploy surface.** An invited user can enroll in the intended org through a browser on the selected Portal deployment, and its operator has reproducible CI evidence for recovery, upgrade and migration.

**In**

- End-to-end browser enrollment against the owner-selected deployment.
- Existing Portal backup/restore, upgrade and migration drills in CI.

**Out**

- Broader Portal rollout, additional hosting forms, Postgres and quotas.

| AC | Observable acceptance | Evidence |
|---|---|---|
| AC-1 | Walk an invitation through org enrollment in a browser on the selected deployment. | Proof: screenshot. QA: pass if the walk identifies the deployment and shows the invited user enrolled in the intended org. An API-only rehearsal leaves the browser gate open. |
| AC-2 | Run the existing backup/restore, upgrade and migration drills in CI. | Proof: fixture id. QA: pass if the referenced CI execution identifies the deployment form and records a passing result for each drill. Historical drill counts alone leave this AC open. |

**Unlock order.** D4 is approved → AC-1 → AC-2. Both ACs unlock A AC-4 once the release-safety ACs have passed.

**Change control.** 2026-12-03. Replaces nothing. Scope additions require a new dated cut.

**Eng task (role Eng = Engineering Lead bot).** `docs/PRD.md`, 2026-12-03, cut E. APPROVED 2026-12-03 by Bhaskar. Start in unlock order A→B→D→C→E. D4 is approved. Work AC-1 → AC-2. Proof map: AC-1 screenshot, AC-2 fixture id.

**QA task (role QA = Startup QA Bot).** Rewrite checks to cut E only. Soft-pass forbidden. Proof map: AC-1 screenshot, AC-2 fixture id.

## Future / not yet cut

- **H4 page tools.** Scope remaining trusted-input, frame/file and native-platform verification gaps. The plan already records snapshots, observation tools and screenshots as done. (`docs/PARITY_PLAN.md` H4a–H4e, `docs/PUNCHLIST.md` PL-30/31/47)
- **H25 MCP client.** Reconcile the older P0 claim with the plan’s completed stdio/HTTP client, consent, vault references and Settings UI. OAuth for HTTP MCP servers remains a distinct gap. (`docs/PARITY.md`, `docs/PARITY_PLAN.md` H25/S8, `docs/PUNCHLIST.md` PL-47)
- **R1 signing and R2 self-update.** Track macOS Developer ID/notarization, Windows publisher signing and host self-update separately from the app Update button. (`docs/RELEASING.md`, `docs/PARITY_PLAN.md`, `docs/research/prompt-06-release-review-2026-11-22.md`)
- **Public app distribution.** Individual package signatures and the signed CDN catalog, DIST1–DIST3. (`docs/design/app-distribution.md`, `docs/research/prompt-06-release-review-2026-11-22.md`)
- **Rollout automation.** Host-initiated rollback after a stopped rollout, plus end-to-end coverage for `auto-safe`, probation expiry and org version pins. (`docs/design/staged-rollout.md`, `docs/research/prompt-04-app-release-pilot-2026-11-22.md`, `docs/research/prompt-06-release-review-2026-11-22.md`)
- **Portal scale, notices and packaging.** Postgres and quotas, in-app license notices, Linux arm64, Flatpak and apt. (`docs/research/prompt-06-release-review-2026-11-22.md`, `docs/PUNCHLIST.md` PL-36/37)

## CUT-2026-12-04-F · Host trust for a private Portal CA

Decision needed: none. PM approved 2026-12-04 00:30 IST under the owner's standing authority.

Status: APPROVED 2026-12-04 by PM (owner delegated cut approval 2026-12-03 23:29 IST)

**Sources:** Eng report 2026-12-04 00:27 IST: the host's Portal clients (ureq) trust built-in web roots only, so E AC-2 can't run in the D4 form against a private CA. CUT-2026-12-03-E, D4.

**Outcome and deploy surface.** A Mini host can connect to a Portal served over TLS with a private or self-signed CA, which unblocks E AC-1 and AC-2 in the D4 form.

**In**

- An opt-in host setting `MINI_PORTAL_CA_FILE` (PEM). When set, its CA(s) are trusted in addition to the web roots for Portal connections only.
- E AC-2 drills: the new host reaches the Portal over TLS. Only the OLD binary in the upgrade drill may use a plain-HTTP side port on the Docker network, labelled as the one exception, because it predates this option.

**Out**

- Trusting the CA for Browser or any non-Portal traffic, disabling certificate verification, OS keychain integration, and cert pinning.

| AC | Observable acceptance | Evidence |
|---|---|---|
| AC-1 | With `MINI_PORTAL_CA_FILE` set, the host connects to a Portal behind a private-CA TLS cert. Without it, the connection is refused. | Proof: fixture id. QA: pass if both cases are asserted in one fixture. |
| AC-2 | The CA file affects Portal connections only. | Proof: fixture id. QA: pass if a non-Portal request to a private-CA host still fails verification. |
| AC-3 | The E AC-2 CI drills run in Docker behind TLS using the option, with only the OLD-binary side port as the exception. | Proof: fixture id (CI run). QA: pass if the CI log shows TLS for every new-host call and labels the exception. |

**Unlock order.** AC-1 → AC-2 → AC-3. AC-3 enables E AC-2, then E AC-1 in the D4 form.

**Change control.** 2026-12-04. Adds to CUT-2026-12-03-E; replaces nothing. Rejected alternative: hosts over plain HTTP on the Docker network (weakens D4).

**Docker host.** The CI runner (GitHub Actions ubuntu runner, which has Docker) is the Docker host. A real run needs a push to the remote, which is the owner's call.

**Eng task (role Eng = Engineering Lead bot).** AC-1 → AC-2 → AC-3. Proof map: fixture ids.

**QA task (role QA = not set).** Rewrite checks to cut F only. Soft-pass forbidden.

## PM review

_Bhaskar’s notes take precedence over everything above._

- 2026-12-03: owner approved all cuts, unlock order, and D1–D4.
- 2026-12-03 23:00 IST: owner decision B2 (migration contract) = BOTH: (a) host snapshots app data on update and restores it on rollback, AND (b) CONTRACT.md rule that apps stay forward-compatible for one version, with an automated check. CUT-A AC-3 proves both under this contract; AC-3 unblocked once A AC-2 (B3 version range) has proof attached.
- 2026-12-03 23:27 IST: owner approved CUT-2026-12-03-B2 (Agent → Editor review reliability fixes).
- 2026-12-03 23:50 IST (PM decision, under owner's standing authority): CUT-B2 AC-3 reads "every check in `tools/e2e/agent-editor-review.e2e.mjs` passes on the real host" (the suite has 7 checks, not 6). Dropping the panel-side step-id assertion is accepted because step id in the review panel is out of B2; it stays in the backlog, and the outgoing-card step-id assertion must stay.
- 2026-12-03 23:50 IST (PM decision): D AC-1 "Reopen windows and tabs" off = fresh start: no saved shell layout, no first-app fallback, no native pop-outs, no Editor tabs or cursor restored. Terminal sessions that are still running keep running. Spec: `docs/design/reopen-setting.md`.
- 2026-12-03 23:50 IST (PM decision): D AC-3 proof from Linux headless Chrome does not satisfy a macOS live-window AC. D AC-1, AC-2 and AC-3 stay open until captured on a real Mac build.
- 2026-12-04 00:20 IST (PM decision): CUT-C built with proof (pending QA). C AC-2 and AC-3 have Linux Chromium evidence only; the WebKitGTK, macOS and Windows rows stay open. The cross-profile permission leak fix (keyed by profile+origin) is accepted under C AC-2.
- 2026-12-04 00:20 IST (PM decision): E "selected deployment" = the D4 form, a Portal container run in Docker behind TLS. Until the owner approves a hosted server (spend), a dedicated local Docker+TLS instance (mkcert/self-signed, named host) counts for E AC-1 and AC-2 evidence. The first operator is a test operator created via the Portal runbook. Plain local HTTP does not count.
- 2026-12-04 00:20 IST (PM decision): the browser invite link `/invite/{token}` returning 404 is the gap E AC-1 exists to close. A browser invite page that completes enrollment is IN scope for E AC-1, not new scope.
- 2026-12-04 00:20 IST (PM decision): E AC-2 drills must run in the D4 form (Docker behind TLS) in CI, and proof needs a real CI run. Pushing to the remote is the owner's call.
- 2026-12-04 00:20 IST (PM decision): A AC-4 is held until E AC-1 and AC-2 have proof. A local rehearsal is allowed but gets no AC credit.
- 2026-12-04 00:30 IST (PM decision): approved CUT-2026-12-04-F (host private-CA trust for Portal) over the weaker plain-HTTP option. The CI runner is the Docker host. The E invite page (commit 2dfc679) is built as a plain-HTTP rehearsal with no AC credit.
- 2026-12-04 07:40 IST, owner: "1. Yes, push. 2. Done". (1) Eng may apply F/E work onto `eng/cut-a-b-d-box` and push so CI runs F AC-3, E AC-2, E AC-1 in D4 form. (2) Mac Screen Recording + Accessibility granted; D macOS proof unblocked. F AC-1/AC-2 built with proof (25f3307, 0f92b44), not passed.
- 2026-12-03: "fixture id" = a repo-relative named test path (e.g. `crates/…/tests/x.rs::test_name`) that fails without the fix and passes with it. Built-with-proof is not passed; QA passes.

_Draft produced with Codex (`codex exec`), then checked by PM against the cited docs on 2026-12-03. All cited paths are relative to the repo root._
