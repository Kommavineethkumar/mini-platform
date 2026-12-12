# Mini Platform: handoff and prompt map

**Say this to the next agent:** “Open the Mini Platform repo, read `prompts/mini-platform-handoff.md`, and take over from the first unfinished prompt after verifying the current checkout.”

## Where to start

This is a proposed work sequence, not a list of confirmed bugs. Start with Prompt 1. Mark each item **verified**, **open**, or **blocked**, and give the evidence. Skip work the current build already proves. For implementation, use the smallest reversible change that closes the verified gap; report what you actually ran.

- **Desktop:** Mini already has a cross-platform foundation. The November 21, 2026 Mac source check showed direct Rust Wry/Tao with WKWebView, not the Tauri framework. Windows and Linux runtime results were not verified in that check. Desktop migration here means original-workflow parity, not making the project cross-platform from scratch.
- **Local work:** The earlier check saw widget and Dashboard edits at `5083a73`; the checkout had moved to `fa4799f` when this handoff was prepared. Recheck the branch, working tree, and cached upstream before relying on either snapshot. No runtime or parity result was established by the read-only checkout check.
- **Design:** Home Desk is an overview with a possible Resume entry; Focus Stack starts in the active work. The two mockups are concepts, not selected or merged behavior. Reopening into the right context is a design proposal that needs verification.
- **Boundaries:** Read repository instructions first. Preserve staged, unstaged, and untracked work. Do not stash, reset, switch branches, pull, overwrite existing work, or publish/deploy without authorization. If a build could disturb the active checkout or app profile, use an isolated copy and a disposable test profile. The handoff itself authorizes no implementation or release.

## Prompt 1: Establish the current baseline

**Depends on:** Nothing. Run first.

> Inspect the Mini Platform checkout read-only before planning edits. Verify branch, commit, staged/unstaged/untracked changes, and cached upstream divergence without fetching. Read the README, contributor guidance, architecture and contract docs, and the relevant desktop, Dashboard, and widget code. Identify what is already wired, what is only documented, and what is still unverified. Check the stack against the manifests. Use the repository's build and test commands where the environment permits safely; keep app data isolated and leave active changes untouched. Produce a dated status and a macOS/Windows/Linux matrix that separates builds, tests and actual desktop smoke results, marking unavailable platforms as not run. Done when every later prompt has a current starting point, a known blocker, or evidence it can be skipped.

## Prompt 2: Verify original workflows and reopen behavior

**Depends on:** Prompt 1 and a runnable build. Can proceed alongside Prompt 3.

> Compare the current host against the original Mini workflows on the same machine where possible. Exercise Browser, Editor, Terminal, agent panel, top bar, keyboard focus, and independent pane resizing. Use representative pages, including video if supported. Then quit and reopen two distinct workspaces. Verify which layout, tabs, editor position and agent state return. Distinguish saved layout and metadata, reattached live sessions, and processes that actually stopped; never restore a stale “running” status or silently restart a terminal command. Compare the Home Desk Resume entry and a Focus Stack reopen as concepts, including a fresh workspace, missing items and disconnected sessions. Produce a parity/restore table and the smallest scoped fixes or decision needed. Done when each workflow has reproducible evidence, or an explicit blocker and next check.

## Prompt 3: Prove one cross-app workflow

**Depends on:** Prompt 1 and working Browser, Agent and Editor entry points. This is the first proposed feature slice.

> Trace and reuse the existing interfaces to take one selected browser page or excerpt into Agent in the intended project, then open the agent's proposed change for review in Editor. Keep provenance visible (source URL or local reference, chosen excerpt, project and originating run). Only pass content the user intentionally selects; treat page text as data, do not silently send credentials or private state, and follow existing permission checks. Keep review explicit before applying edits. Use a harmless local fixture and check success, cancel/deny, wrong project, missing app, and duplicate submission. Produce a short flow diagram or description plus test evidence. Done when the happy path works end to end without manual context copying and failure paths leave the workspace unchanged.

## Prompt 4: Pilot independent Mini app releases

**Depends on:** Prompt 1, a compatible host contract, and an app suitable for an isolated pilot. Reuse Prompt 3's fixture where sensible.

> Choose one real mini app with manageable state and enough test coverage. In a disposable profile use the existing package pipeline to stage v1 and v2, then test install, upgrade in place and rollback without rebuilding the host. Verify package trust, compatible host/API/version ranges, permissions, state migrations and safe recovery if verification or migration fails. Keep a neighboring editor or terminal session open; verify settings, data and placement survive, and the neighbor does not restart. If the pilot supports headless actions, prove that one runs without opening UI and that uninstall/unload stops package-owned work rather than just hiding it. Produce the compatibility matrix, rollback result and gaps. Done when the lifecycle has repeatable evidence on supported host versions, with no production publication.

## Prompt 5: Simplify first run and Portal setup

**Depends on:** Prompt 1. Design can run alongside the earlier tracks; validate catalog defaults using the package path established in Prompt 4.

> Map three journeys against the actual build: solo first launch without an organization; a teammate accepting an invite and getting the correct apps, defaults and policies; and an admin deploying and configuring a Portal once. Use a disposable local organization and test data. Prioritize a ready-to-use solo workspace and a short team join path; reveal identity, policy and hosting configuration only when needed. Test retry, invalid or expired invites, duplicate enrollment, offline/error states, and cross-org isolation. For Portal, document a repeatable deployment and upgrade, backup/restore, and successful enrollment of the first client, not just a healthy server process. Produce the shortest evidenced paths, clear blockers, and a reusable admin runbook or plan. Done when an unfamiliar tester can complete each supported path or name exactly where it stops.

**Team invitation handoff:** Members now recommends the Portal-generated invite link when available and tells the teammate where to paste it. The link already contains the Portal address. Code-only instructions use the connected Portal's actual scheme and origin instead of copying the app page's protocol. Local Shell rehearsals enrolled a teammate with only a real generated link (address filled by Mini) and separately with a code and address, then selected the intended workspace without first moving the prior account. The administrator wording was tested in rendered Portal. No new participant or native window was observed.

**Device approval during setup:** An existing teammate signing in on a new device is told which Portal page the administrator needs and when to check again. In a local rehearsal with required approval, rechecking early kept the previous workspace open. The test operator approved the exact pending device; the teammate checked again and explicitly opened the intended workspace. This proof covers existing-member sign-in, not the separate first registration path or native desktop.

**Device approval on first invite:** With approval already required, a new teammate can use the Portal-generated invite and reach the same waiting screen as an existing member. Reopening setup and checking again retain the same connected account and leave the previous workspace open. After an administrator approves the exact device, the teammate checks again and explicitly chooses a workspace; no second invitation or registration is needed. Verified with two disposable Portals and rendered Shell, including a newer Mini connecting to the older fixture Portal. Native desktop remains untested.

## Prompt 6: Review evidence and sequence release work

**Depends on:** Prompt 1 plus the evidence available from Prompts 2–5.

> Reconcile the pending list with tested behavior. Separate release blockers from later ideas and distinguish macOS results from Windows/Linux assumptions. Recommend an order: close parity blockers before making parity claims; show the cross-app workflow as the first feature slice; prove install/upgrade/rollback before promising independent app releases; validate org enrollment before broader Portal rollout. Record open decisions on reopen defaults, pilot app, supported host versions and first supported Portal deployment. Produce a concise go/no-go, a ranked next batch with dependencies, and evidence for each gate. Say what wasn't run. Do not merge, deploy or publish as part of this review.


## Follow-up queue: Start after Prompts 1–6

Review the cloud run's results first. These prompts do not change that run. Check what Mini already supports, especially the Recipes app, workspace search, and keyboard commands. Extend the existing feature where possible; do not build a parallel system. Work through the prompts in order and record what you verified or skipped.

## Prompt 7: Save and reuse a workspace recipe

**Depends on:** The baseline and release review above. Use an isolated profile and two different test PRs.

> Start with one “Review a PR” recipe. Arrange Browser, Editor and Terminal, then save that layout and its safe starting settings as a reusable recipe. Launch it for a different PR in a fresh workspace. Keep the shape of the setup, not the first PR's tabs, terminal history or processes, unsaved buffers, agent conversations, credentials or secrets. Require an explicit action before executing any command. Reuse the current Recipes and workspace APIs where they fit. Report what the recipe stores, what it deliberately omits, and the smoke-test results. Done when a second PR review starts with the same usable layout, the new PR context, and no spillover into or from the first workspace.

## Prompt 8: Find work within the current workspace

**Depends on:** Prompt 7 and the existing workspace identity and routing model.

> Add or extend workspace-scoped search for open Browser tabs, recent Editor files and Agent conversation titles. Use existing registries where possible. Show the item type and enough context to identify the right result, then reopen or focus the original item in its owning app. Handle a closed tab, moved file, or unavailable conversation without routing to the wrong item. Do not search another workspace or expose private content outside it. Report the data sources, stale-target behavior, and test results. Done when each result type opens correctly, stale targets fail clearly, and two workspaces with identically named items never leak results into each other.

## Prompt 9: Put the flow behind keyboard commands

**Depends on:** The recipe and search actions verified in Prompts 7–8.

> Extend the existing command palette or keyboard command surface to switch workspaces, open a workspace-search result, and launch a saved recipe. Route through the same actions as the visible UI. Verify keyboard-only opening, selection with Enter, cancellation with Escape, focus restoration on cancel, and focus landing in the intended app after success. Check empty results and failed routes without losing the user's place. Report the shortcuts and end-to-end evidence. Done when a keyboard-only user can start another PR review without rebuilding their setup, switch workspaces, and return to the exact item they chose.


## Prompt 10: Prove the first teammate review from a clean profile

**Why now:** Browser's “Share page…” sends an in-app `share.url` intent, and `tools/e2e/collab.e2e.mjs` already exercises live Canvas with separate profiles. Neither check alone shows that a newly invited teammate can open one deliberately shared Browser reference or Agent result using their own account.

**Depends on:** The current Browser and Agent handoff, the Portal invite flow, and an isolated test deployment. Reuse the existing collaboration harness. Use Canvas only if it already fits the review; do not make a new Canvas feature a prerequisite.

> In a disposable Portal and clean Mini profiles, use two separate test accounts: a sender and a teammate joining by invite. Start with one harmless fixture: either a Browser reference or an Agent result. Follow the smallest supported sharing path. Before sharing, make clear what is being sent, to whom, and whether it is a saved item or a link to a live source. Have the teammate open exactly that item from their own profile, without using the sender's session or sharing credentials. Check the experience when the live source requires separate sign-in or is unavailable. Use a separate non-recipient test account to verify that it cannot open the shared item. If the current build has no supported path, point to where the chain stops and propose the smallest missing piece instead of inventing a second sharing system. Report what ran through the real test Portal, what was simulated, and what remains. Done when the invite-to-review path is reproducible or the exact missing step is demonstrated.


## Advanced Agent Harness: next build and verification prompts

Source check: local checkout `329bed0`, November 21, 2026. Agent already has run recovery, approvals, child jobs, worktree helpers, an offline eval suite and opt-in provider evals. The gaps below concern how those pieces behave together in a packaged build or across providers. Inspect current coverage and skip anything already proven. These checks were not run when this entry was written.

## Prompt 11: Make a long run safe across an interrupted tool action

**Why:** `test/harness-eval/resume.ts` covers checkpoint recovery with scripted storage and fake host capabilities. The existing packaged Agent smoke test and ordinary reopen behavior answer different questions: reopening a chat does not resume a run.

> Extend the packaged Agent smoke tests with one deterministic goal, a local mock model and a disposable profile. Interrupt the host at controlled boundaries: while a harmless fixture action is waiting for approval, and after dispatch when the action outcome may not yet be recorded. Reopen the chat and verify there is no implicit restart. Then explicitly resume and verify the same run identity, a clear approval or unknown-outcome state, no duplicate successful action, and a truthful final status. Denial or cancellation must not apply the action. Inspect durable state and count actual fixture invocations; do not use the final model text as proof. Reuse existing recovery code. If behavior is missing, demonstrate the smallest gap before fixing it. Done when the two restart cases and the normal path are repeatable against the packaged app without paid calls.

## Prompt 12: Prove parent and worker coordination on a real review

**Why:** Child job, worktree and diff-review components exist. Verify how they compose before broadening autonomous delegation.

> Use a disposable repository and the existing child-job/worktree paths to run one parent task with two workers. Give one worker a read-only evidence review and the other a scoped proposed patch in its own worktree. Require each result to carry its source files, checks and limitations. Have the parent surface both results and send the patch to review without applying it to the original workspace. Exercise a worker failure or timeout, cancellation while work is active, and an explicit retry of only the failed step. Verify the original repository stays unchanged, permissions are not widened by delegation, and the parent distinguishes success, failure and uncertainty instead of claiming completion. Reuse the current Agent-to-Editor review flow if it fits. Done when the normal and interrupted paths can run on fixtures with bounded resources and no orphaned work, or when the exact missing contract is shown.

## Prompt 13: Establish a provider-neutral harness release gate

**Why:** `test/harness-eval/README.md` documents four Codex live scenarios, with stall recovery and approved plan updates Codex-only. The historical results also say aggregate CLI token estimates cannot support cost comparisons.

> Extend the existing eval runner rather than creating a second harness. Define the same assertions for both supported backends for goal completion, denied write, stall recovery and plan approval. Start with offline fixtures that cover interrupted streams and malformed tool responses. Report outcome and stop reason, attempted and completed tool calls, and latency; label reported versus estimated usage and mark missing usage as unknown for comparison. Run offline by default. Leave live runs opt-in, using an explicitly approved backend and budget; record model, effort, commit and any skipped cases. Done when the offline checks are reproducible, the provider-specific gaps are visible in one report, and a passing scripted final answer cannot hide an incorrect action or plan state.


## Collaboration: next features and release checks

Source check: local checkout `246fbc1`, November 21, 2026. Workspace recipes, search and palette changes are present in recent commits; their runtime status was not checked. Reuse existing Portal records, events and roles rather than creating parallel collaboration systems. Prompts 14 and 16 can be investigated in parallel; Prompt 15 is a separate product slice.

## Prompt 14: Turn an Agent result into a teammate’s review task

**Why:** `docs/design/portal-collaboration-and-pm.md` describes Agent run snapshots and Team Board review. Prompt 10 proves that a recipient can open one shared item; this prompt closes the loop from assigned work to a human decision and back to the original task.

> In an isolated Portal, give an Agent one harmless, scoped Team Board task. Use the existing review and snapshot paths to make the result available to a second test user in the correct project. The teammate should see the task, the reviewable artifact, what the Agent actually checked, and whether it is current. They must be able to request changes or mark the review complete through the supported task flow. Those actions must leave an attributable record and update the work shown to the original assignee. An Agent must not mark its own work approved, and a rejected review must not silently restart work or apply a patch. Test duplicate publishing or reconnect and prevent duplicate review records. Reuse Portal roles and visibility. Done when the full cycle is repeatable across two profiles, or the exact missing action is identified and covered by a failing acceptance test. Use Canvas only if it improves the existing review flow.

## Prompt 15: Give teams one reliable way to block dependent work

**Why:** `docs/research/apps/teamboard.md` calls out task dependencies, and the Portal design proposes server-side enforcement. Confirm what is actually shipped before adding anything; a visual Blocked label alone is not enforcement.

> Ship the smallest useful dependency slice in the existing Team Board and Portal model: one task can explicitly depend on another task in the same project. Show the blocker and let someone with the right role open it. The server should reject starting a genuinely blocked task, including through the Agent task path where supported, and reflect the blocker becoming Done without automatically starting work. Prevent self-dependencies, cycles, and cross-project links in this first slice. Cover two clients seeing the same result, retry, no permission to change the relationship, and an old client that does not understand the new field. If the server behavior already exists, focus on missing UI or integration tests. Done when a teammate can answer “why can’t this start?” and the UI, Portal and Agent agree. Defer milestones, cross-project dependency graphs and bulk automation.

## Prompt 16: Rehearse a small team's Portal rollout and recovery

**Why:** `tools/portal-drill/drill.py` covers administrative drills and `tools/e2e/collab.e2e.mjs` has restart and reconnect scenarios. Prompt 5 covers onboarding and deployment. This prompt verifies continuity of actual shared work across an install or upgrade boundary.

> Reuse the existing drills and collaboration tests against a disposable deployment. Start from an external tester’s clean Mini profile and have a second test teammate join. Create one harmless shared task or review artifact and leave one local item private. Run one supported Portal upgrade or restart and one restore rehearsal using supported packages and backup steps. Confirm the team can reopen the shared item, its audience and audit history remain correct, queued work is not duplicated, and private local items are not copied to Portal. If an older client is part of the supported rollout, verify its documented compatibility behavior or clearly mark it untested. Improve the rollout runbook only where the rehearsal exposes confusion. Done when a second operator can repeat it with test data and tell whether to proceed or roll back. Do not use a real team, production systems, or paid model calls.


**Two-profile rollback rehearsal:** The release-pair drill now restores the original Portal backup on the same local address and reopens both saved headless Mini profiles without another sign-in. Both see the original shared task, not the edit made after upgrade. The original audit history is intact, and the writer's local Browser note remains visible only in that profile. Verified with disposable beta.1/beta.2 builds. This is not a live rollback or a test of queued offline writes across the upgrade.

**Queued edit across a Portal upgrade:** The collaboration drill can now start on a pinned older Portal and switch to a different release on the same local address. During the beta.1 to beta.2 outage, a test teammate's one edit was confirmed in the local queue. After upgrade, the sender and guest saw the same numbered edit exactly once under the original sender, and the queue drained. The shared task and its audit stayed unchanged, workspace access stayed scoped, and the private note did not reach Portal. This covers the SDK collaboration queue while Mini stays open, not offline Team Board edits or a live deployment.

**Queued edit with Mini closed during upgrade:** The writer's headless Mini can quit normally while Portal is down after storing the edit. After the beta.1 to beta.2 upgrade, Mini reopens the same signed-in profile and the exact queued edit is still on disk. Nothing arrives until the app room is reopened. Then both test teammates see the same next edit once, the queue clears, and the original task, audit and private note are unchanged. This is a separate headless upgrade rehearsal, not a live rollout or a rollback test.

## Collaboration: make team knowledge reusable

Source check: local checkout `246fbc1`, November 21, 2026. These are feature proposals, not release commitments. Verify existing paths and tests before adding code. Use disposable Portal identities and fixture data, and keep authorization server-side.

## Prompt 17: Create a Browser research packet for a project

**Why:** `apps/browser/src/core/share.ts` handles one page or clip. Prompt 10 checks single-item recipient access. The next feature is a curated set that a teammate can reuse without receiving the sender's whole browsing session.

> Build the smallest project research packet: the user selects two or more Browser references, can edit or omit excerpts, and previews the exact entries and audience before sharing. Reuse the existing Portal snapshot or project artifact mechanisms if they fit; the first version needs no live tabs, scraping, or session transfer. Each item retains its source reference and distinguishes a copied excerpt from a live link. In a fresh recipient profile, open the packet and one source, then check the display when one source needs separate sign-in. Add a useful “send selected entries to Agent” path only if it fits the existing intent and permission model; review the inputs first and do not start a run automatically. Done when a teammate can reproduce the research trail, an unrelated profile cannot see the packet, and the sender's other tabs, credentials and history remain private.

## Prompt 18: Make team skill versions visible on Agent runs

**Why:** Portal exposes versioned team skills, including scope and retraction, and there are already Portal, host, and Agent skill tests. The team still needs an intelligible record of which instructions governed a run when skills change.

> Trace how the installed Agent resolves org, workspace and project skills. If a run does not already record it, capture the identifiers, versions and scopes of the applied skills in its existing metadata and show them in the run details. Do not duplicate skill bodies in traces or shared artifacts. With local fixtures, start a run on v1, publish v2, and check which versions govern the active run, a fresh run, and an explicit resume. Check retraction and a teammate in a different project. Preserve historical provenance without treating it as authority to reuse a retracted instruction; make any blocked resume and required human decision clear. Done when the run's versions are attributable, changes never silently alter an active run's instructions, and a different project cannot inherit them.

**Active-run skill reads:** A top-level Agent run now checks that a team skill read matches the exact version listed for that run. A replacement returned by the host is withheld from the run and the model; a fresh run can select the new version. A local Portal/installed-Agent rehearsal verified v1 in the original run, v2 in a separate run, no skill in the neighboring project, and both version records after Mini restarted. The model and worker response were scripted; explicit resume after retraction and bot/delegate skill loading are separate open cases.

**Explicit resume:** Mini checks team skills the interrupted run actually read or invoked in its original project. Before resuming it requires the same available versions; an unavailable or changed skill leaves the run interrupted and asks the person to start fresh. A real local Portal retraction after a test Mini restart blocked the resume without any model or tool call. A skill that was merely offered does not block resume. Existing history remains intact.

**Offline Resume:** Mini contacts the original workspace's Portal before continuing a run that used team skills. Ordinary browsing still shows cached skills during an outage, but those copies cannot authorize Resume. A disposable Portal and packaged headless Mini verified that a dropped connection and a retraction that had not yet reached the cache both left the saved run unchanged, with no model or tool calls. Reconnecting restored the ability to verify the exact unchanged version.

**Delegated skill reads:** When an Agent run delegates with a named team skill, the child only starts if the returned skill matches the parent's scoped version. If the skill appears after an empty list or changes between listing and reading, no child starts and no replacement instructions are shared. Verified using a local Portal update and a scripted model. Unchanged team skills and ordinary profile skills still work. Bot startup and composer attachments are separate checks.

**Bot startup:** Mini checks a configured team skill against the same scoped version it listed. If the version changed or became unreadable during startup, an ordinary bot run stops before its first model call. The context preview never shows the replacement; an explicitly reviewed run can still omit the unverified item. A headless Mini test with a disposable Portal verified the blocked attempt and a separate successful start on the current version after normal bot recovery. No replacement guidance was sent or saved in the blocked attempt.

**Composer skill choice:** The slash list and read use the originating chat's project. Mini keeps the message as a draft if the selected team skill changes, disappears, or the chat moves projects while the skill loads. A late list from another project does not populate the composer. Rendered tests verified these cases and the unchanged skill path. This checks selection before sending, not a skill already attached to a queued message.

## Prompt 19: Let teammates leave precise feedback on a Canvas frame

**Why:** Canvas already has shared frames, presence and room chat. Prompt 14 handles task-level decisions; this proposal covers feedback attached to a specific place on a shared board, even after the reviewer disconnects.

> Start with one anchored comment on one existing Canvas frame. Reuse current Portal-backed messaging and Board scope where possible. Let a teammate jump from a comment to the frame and resolve the thread without editing the board. Anchor by stable frame identity, not screen coordinates. If the frame is moved or deleted, retain the comment and show a clear missing-target state. Verify permissions, keyboard navigation, reconnect without duplicate messages, and an eligible read-only teammate's actual behavior. Keep notifications, rich annotation and cross-board links out of the first slice. Done when two test profiles can leave, find and resolve one review comment against the intended frame, or when a specific missing contract is demonstrated before wider work.


**Fallback composer follow-through:** Signed `c260cc41` and `b33a4287`. Enter and submit in the same tick now post one frame comment. A late reply acknowledgement clears only the edit that was sent; fresh typing, even the same words, stays in the draft. Closing the acknowledged reply cannot close another thread's composer. Five targeted rendered tests and typecheck passed at the final tip, using the SDK with a simulated transport. Persisted drafts and native Mini have separate coverage.

**Delayed error follow-through:** Signed `5fdc5c62`. If a comment fails after the reviewer moves to another frame, its error no longer appears on that other frame. Both drafts remain, and a failure while reviewing the original frame is still shown. Five focused tests, 154 full Canvas tests (eight opt-ins skipped), and typecheck passed; no native or live Portal checked.

## Prompt 20: Decide what Mini's interface should make easier

**Objective:** Produce one product recommendation for Mini’s default interface and layout controls, backed by usability and accessibility evidence. Identify which features to promote, simplify, hide by default, or defer. This is a research and product decision task, not permission to redesign or ship the interface.

> Start with Mini’s current build, `docs/design/layout-editor/DESIGN.md`, `docs/design/collaborative-sdk-and-accessibility.md`, and any available design prototypes. Verify what already works; don’t treat design docs as shipped behavior. Compare the current shell with two meaningfully different arrangements: a lightweight overview with a clear Resume action (Home Desk) and a task-first layout that puts the active work up front (Focus Stack). Include a sidebar-free variant if it gives users a genuinely different way to navigate. Keep tasks and content comparable so visual polish doesn’t decide the outcome.
>
> Write a short research plan for solo users and small-team members, including people who use keyboard navigation, screen readers, or enlarged text. Separate first-time setup from daily use. Use neutral tasks: pick up yesterday’s work; arrange Browser, Editor, and Agent without losing context; find and review a teammate’s shared item; then restore the default layout after changing it. Observe first action, completion or failure, wrong turns, and what users expect to be saved. Ask what they prefer and why only after they try the task. Compare preferences with observed results rather than declaring a winner from votes. If participants aren’t available or recruiting isn’t approved, do an expert walkthrough, label it as such, and state what still needs user research.
>
> Check that the same workflows work without dragging or using a mouse. Verify keyboard focus and escape routes, screen-reader names and announcements, text scaling and narrow panes, contrast and non-colour cues. Use [WCAG 2.2](https://www.w3.org/TR/WCAG22/) for applicable web UI checks and record the platform and assistive technology used; a checklist alone is not evidence of accessibility. Treat a blocked essential workflow as a problem even if most participants prefer that layout.
>
> Deliver one decision brief: recommend a default landing and reopen behavior; say where navigation, active work and team context belong; separate what Mini should arrange automatically from what people can customize, reset or undo; and rank the smallest feature and layout changes to prototype next. For each recommendation cite observed evidence or label the assumption, name who benefits, and give one success criterion. Report what was not tested. Do not change the product or contact participants as part of this task without separate approval.


## Prompts 21–30: Bigger features for teams

Source check: local checkout `246fbc1`, November 21, 2026. These are proposed feature slices. The goal is to make Mini useful for a small team doing real work, not to add ten disconnected screens. Validate current code and in-flight work before building. Reuse Portal records, app intents and existing permission checks. Use disposable profiles, fixture data and local mock providers unless otherwise approved. Start with 21–23 to connect the team workflow; 24–27 can follow in parallel where contracts are stable; 28–30 are rollout and trust features. Keep Prompt 20 as the separate product-research task for default layouts.

## Prompt 21: Give every project a shared home

**Build on:** Portal Projects, Shared, Team Board and Canvas. Depends on the sharing and review paths in Prompts 10 and 14.

> Build or extend a project home around “what are we working on, what needs me, and where is the evidence?” Show the next tasks, pending reviews and a few pinned shared resources. Open each in its owning app and in the correct project. Keep personal tabs, chats and files out. Verify two members of the same project can start from the same shared context, an outsider sees none of it, and an older deployment can explain missing features. Done when a teammate can get from the project home to the right task, review and supporting artifact without being given manual directions. Do not create a second source of truth.

## Prompt 22: Make the collaboration inbox actionable across apps

**Build on:** `apps/portal/src/sections/CollaborationInbox.tsx`, Portal events, and existing mentions and assignment notifications. Depends on the review events from Prompt 14.

> Extend the inbox rather than adding another notification feed. Bring together a task assignment, a review request and a Canvas mention. Group repeated events by the work they refer to and open the exact item, not the app landing screen. Preserve unread state across reopen and reconnect; keep unrelated accounts and projects separate. Verify duplicate delivery, an item the user can no longer open, and keyboard-only triage. Done when a teammate can clear an actionable queue without hunting across apps or being sent duplicate copies of the same work.

## Prompt 23: Add a same-project task graph to the Agent Harness

**Depends on:** Prompts 11, 12 and 15. Reuse durable runs, child jobs and existing task dependencies.

> Let a user preview a small plan with parallel read-only work and an explicit human review step before any proposed change is applied. Keep one durable status for each node and mark dependencies in plain language. Allow a failed node to be retried without rerunning completed work; stopping a parent must leave each child in a truthful terminal or recoverable state. No arbitrary remote targets or unrestricted autonomous actions. Verify with mock models and a disposable repository: one success, one failure, one cancellation and a restart before approval. Done when a teammate can tell what is running, what is blocked, what was verified, and what still requires their decision.

## Prompt 24: Search team knowledge without mixing in private work

**Build on:** Prompt 8 for local search, Portal snapshots and scoped skills, and the Agent's existing team search code. Depends on stable project identity and item links.

> Add a clearly separate “Search this project” scope for shared task titles, published notes and shared Browser research packets. Reuse existing Portal search or filters; do not copy private histories into a team index. Show source and project, recheck visibility before opening, and handle changed or deleted results. If Agent can use results, present exactly which sources will enter its context and mark old decisions as historical. Test two projects with identical titles, a newly revoked test membership, and a current decision with superseded context. Done when users can find shared decisions and sources without seeing private or other-project results.

## Prompt 25: Capture the evidence behind a Browser claim

**Depends on:** Prompt 17. Extend the research packet rather than building a second bookmark or clipping system.

> Add an evidence review mode to a research packet. Let a teammate distinguish a human-selected quote, an Agent summary, and an unverified claim. Preserve the source, capture time and the exact text intentionally saved; show when the original is unavailable or looks different on reopen. Permit teammates to verify or dispute one entry without rewriting the original citation. Do not crawl restricted pages or transfer sender sessions. Done when two teammates can review a small comparison and identify which conclusions have usable sources, which have changed, and who verified them. Use fixture pages for reproducibility.

## Prompt 26: Publish a reusable team workspace kit

**Build on:** Personal recipes from Prompt 7, the Portal catalog and workspace templates. Depends on scope rules from Prompt 21.

> Turn a useful team workflow into a versioned kit: required Mini apps, a layout, entry links and optional team instructions. Have a teammate preview and apply it to a new workspace without transferring another person's sessions, local paths or secrets. Let an admin publish an update in test Portal. Existing workspaces must not silently rearrange; show what will change before applying. Verify a missing app, incompatible host and an optional field the recipient declines. Done when a second teammate can recreate a useful starting workspace and choose whether to adopt the next version. Keep billing, installer changes and running commands out of this slice.

## Prompt 27: Make Agent edits reviewable and reversible as one change set

**Build on:** `docs/design/files-and-checkpoints.md`, Agent-to-Editor review and Prompt 12. Check the actual file/checkpoint APIs before committing to multi-file semantics.

> In a disposable repo, have the Agent propose a small multi-file change. Show affected files and readable diffs, and let the person approve or reject the full proposal through the current review path. Record enough information to restore only the approved changes when safe. If any file was edited by someone else afterward, stop and show the conflict instead of overwriting it. Test a partial failure and demonstrate what was applied, reverted or left untouched; do not claim atomicity unless proved. Done when a reviewer can explain the exact write set and recover it without losing unrelated edits.

## Prompt 28: Give teams a usable model-budget and policy view

**Build on:** Portal Gateway UI and the gateway proxy and usage code. Reconcile source with dated design docs; the code already has gateway components. Distinct from Prompt 13's provider eval.

> In an isolated Portal with a mock provider, let an admin set a test budget for one workspace and let a teammate see whether a run was allowed, declined or waiting, and why. Compare the workspace's usage record with the Agent run outcome without exposing provider credentials, prompts or unrelated team usage. Check unknown usage, duplicate requests and a user with no admin role. A Portal-managed run must not silently fall back to a personal or paid provider when blocked. Done when an admin can answer who used the budget and a teammate has a clear next step when they hit it, using only the detail their role permits.

## Prompt 29: Pilot app and kit upgrades with a small team first

**Depends on:** Prompt 4 for one app lifecycle, Prompt 16 for Portal recovery, and Prompt 26 for a team kit. Build on `docs/design/app-distribution.md` and the current catalog, not a new distribution service.

> Build or verify the smallest staged rollout path: two test workspace groups, one updated app or kit, and a deliberate move from pilot to broader availability only after checks pass. Show the installed and offered versions and compatibility results. Verify that a blocked pilot prevents promotion, supported rollback preserves app and workspace state, and the other group sees no unintended update. Use test packages and signing fixtures only. Done when an operator can inspect a rollout, stop it, and recover the pilot without invalidating other workspaces.

## Prompt 30: Make project access changes understandable and verifiable

**Build on:** Portal roles, membership, audit, and the existing access-review proposal. This is a project handover and offboarding feature, not an identity-provider overhaul. Depends on the shared workflows in Prompts 21 and 24.

> Give a project manager a read-only view of who can use a project and why: direct membership, workspace access, or an inherited org role. Preview one test change that removes access to the intended scope, then require the existing confirmation and authorization path. In disposable accounts, verify the effect on tasks, Canvas, shared packets, inbox links and Agent access after refresh or reconnect. Keep historical authorship and audit records intact. Report what can and cannot be withdrawn from previously exported copies. Done when a manager can predict the impact before acting and the affected teammate sees a clear explanation rather than an empty or misleading view.

## Prompts 31–40: Bigger work that connects the apps

Source check: local checkout `021ccfb`, November 21, 2026. The checkout already includes merges named for the Browser research packet and Prompt 20 layout work; that is source evidence, not a runtime verdict. Reconcile these prompts with the current branch, existing tests and in-flight work before making changes. Follow `docs/AGENTS.md` for ownership and scoped tests. A team workflow should work with two disposable users, not just a seeded screenshot. Use fixtures and local services; do not enable live org integrations, peer connections or schedules. Start with 31 and 35 where the shared room and Agent contracts are stable; keep 40 a separate, gated pilot.

## Prompt 31: Write a project brief together in Notes

**Build on:** Notes, the existing `mini.collab` rooms and the two-user harness in `tools/e2e/collab.e2e.mjs`. Prompt 19 concerns Canvas feedback, not drafting persistent content together.

> Add an explicit shared mode for one project note, leaving personal Notes local by default. Two teammates should see who's editing and be able to change different sections without losing each other's work. Choose the smallest editing model that preserves that promise; do not pretend block-level merges are character-level coediting. Reconnect one client after conflicting offline edits to the same block. If the policy cannot safely merge them, preserve the unmerged draft and give the author a way to compare and recover it. Check keyboard editing, a read-only member and a revoked writer with pending changes. Done when two people can draft, reconnect, and reopen the same brief without silent text loss or accidental sharing.

**Concurrent section deletion:** When a teammate deletes the section being edited, Notes keeps the open editor and offers **Keep local draft**. That action does not recreate the section or share the text. On reopening, the author can compare the saved text and, if they can still edit, separately choose **Restore as shared section**. Two members on a disposable Portal verified that the section remained deleted and the Portal revision stayed unchanged until that explicit restore. The author used the rendered Notes component with the SDK's catch-up read, not a native window. Run the opt-in with `cargo test --locked -p mini-portal --test collab rendered_notes_keeps_deleted_section_private_until_explicit_restore -- --ignored` after installing the Notes test dependencies.

**Sharing confirmation follow-through:** Signed `38342bca`. While copying a personal note into a project brief, the confirmation shows Sharing and cannot report Keep it personal from another click or Escape while the request is already in flight. Double-clicking Share dispatches only one batch; the second test member sees one exact section. Twenty-eight focused tests and typecheck passed. Real Portal acknowledgement-loss recovery and native checks are separate.

**Confirmed versus pending:** Signed `e4672b63`. The brief now reports sharing success only after the exact new sections are confirmed, and an unconfirmed response no longer says the note was kept private. A two-member offline fixture showed zero writes before reconnect and one shared section after; a synthetic stored-write response failure showed one teammate-visible copy with an unconfirmed status for the author. Full Notes suite: 202 passed, three opt-in Portal cases skipped; typecheck passed. No real Portal reply-loss recovery or native test is claimed.

## Prompt 32: Review a versioned PDF together in Reader

**Build on:** `apps/reader/README.md`, Reader's text and citation model, and the review path in Prompt 14. Reuse the project artifact model; keep Reader independently installable.

> Let a teammate share a deliberately selected fixture PDF for review and let another teammate comment on a passage or page. A review link should open Reader at the intended reference; offer an accessible text or page fallback when exact selection isn't available. Keep comments tied to the reviewed revision. Upload a revised copy with pages moved or removed and show which notes still point to the old version rather than silently moving them. Verify missing Reader, a PDF without a text layer, and a viewer without access. Done when an author's response can cite the exact revision and passage the reviewer saw, without exposing any other file from the author's device.

## Prompt 33: Separate Browser identities by project

**Build on:** Browser policy, host history, the existing Browser adapters, and the user/agent actor distinction in `docs/design/data-protection.md`. This is about browser storage boundaries, not sharing research packets.

> Make the Browser show which identity and project a tab is using before the person navigates. Prove a personal profile and two project profiles against a local test site, with distinct cookies, storage, history and restore behavior. A deep link for a project should open in that project's context or ask when unavailable; it must not silently reuse an account from another profile. Record what each supported native or Chromium path can actually isolate and do not label an unverified path isolated. Check switching projects while tabs are open, reopening Mini, keyboard profile selection and clearing only one disposable profile. Done when a person can predict where a link will open and where site state is kept.

## Prompt 34: Run a recurring project check with a human owner

**Build on:** Agent schedules, the existing schedule queue, Recipes and Prompt 23's durable task state. A recurring team check is distinct from manually applying a workspace recipe.

> Build one narrowly scoped runbook that prepares a weekly digest of overdue test tasks and stale reviews for a project owner. Let the owner preview the inputs and intended audience, schedule or pause it, and inspect each run. Start with Portal fixture records and a mock provider; never auto-send outside Mini. Require the owner to approve the first publication to the project. Verify a missed window, duplicate wake, timezone or daylight-saving change, provider outage and loss of the owner's access. Reconnect must not publish twice or silently widen scope. Done when an owner can tell when it will run, what was gathered, what failed and whether anyone saw the result.

## Prompt 35: Let people inspect what Agent will read before a run

**Build on:** Agent's project context, tool grants, and Prompt 24's scope rules. This is a per-run context review, not another search or workspace kit.

> Give a user a preflight view of the specific Browser excerpt, notes, task or files a project run will use, with a reason, revision and destination for each. Let them remove an item before launch and see what the run actually consumed afterward. If a selected item is stale or access changed between preview and execution, block or explicitly omit it; never substitute a similar item from a different project. Use two projects and a mock provider that records exactly which fixture payload arrived. Verify redaction, denied access, a reopened draft and a user who removes a source before launch. Done when the person can explain what Agent received without reading raw logs or disclosing unrelated context.

## Prompt 36: Review Mini work from a phone

**Build on:** Portal, scoped review links from Prompts 14 and 22, and the touch shell notes in `docs/design/mobile-and-cross-platform.md`. Start with the supported Portal web path; don't build native hosts or pair a desktop to ship this slice.

> Let a teammate open a project review on a narrow touch screen, read the proposal and its evidence, and leave a comment or request changes. Clearly label actions that need the desktop. In a disposable Portal, test sign-in interruption, reconnect during submission, repeated taps and a request that changed while the phone was offline. Keep a typed draft recoverable without exposing it in notification previews. Check touch targets, zoom, focus and at least one mobile screen reader where available; name the device and any gap. Done when a teammate can give useful feedback from a phone without starting a remote terminal or repeating the desktop flow.

## Prompt 37: Move a project without moving the whole Portal

**Build on:** Portal project records, shared artifacts and the export/backup boundaries in `docs/design/data-protection.md`. Prompt 16 restores a deployment; this moves a selected project.

> Give a project owner a previewable export of one fixture project's tasks, decision records where supported, and selected shared artifacts. Show exclusions before creating it: credentials, personal history, private Agent transcripts and unrelated data never travel by default. Import into a second disposable workspace with an explicit identity mapping; never silently carry source grants into the destination. Keep links among imported artifacts usable, mark unavailable sources and handle a retried or interrupted import without duplicate tasks. Check manifest version, integrity and an unauthorized reader. Done when two owners can agree what moved, what stayed behind and who has access at the destination.

## Prompt 38: Keep decisions next to the work they affect

**Build on:** the project home, Task discussions and shared evidence. Unlike the inbox, this is a durable record of what the team decided and why.

> Add a project decision with an owner, outcome, rationale, links to authorized evidence, and a way to supersede it without editing the past. From a task or artifact, open the current decision and see the version that applied when that work was reviewed. Start with one fixture decision that changes after two tasks reference it. Verify suggestions versus approved decisions, concurrent edits, read-only access and evidence a reader can no longer open. Use ordinary project records or extend their contract rather than creating a second Wiki. Done when a new teammate can understand why the project took a particular direction and tell whether that decision still applies.

## Prompt 39: Bring one external review into Portal with a link back

**Build on:** Portal projects, the review workflow in Prompt 14 and the integrations design notes. Choose one already-approved connector contract or a local simulator; do not configure a live service.

> Sync one fixture pull request or issue into a Mini project as a linked review. Show the external source, last successful update and which fields are mirrors versus Mini-owned. Keep v1 read-only on the external side. Use a local provider simulator to test duplicate delivery, a delayed older update, permission loss, and disconnecting the integration. Do not ingest private comments or attachments beyond the selected scope. Reuse the inbox rather than creating a second feed. Done when a teammate can open the right external item, see whether Mini is current and keep working through a temporary outage without duplicate reviews.

## Prompt 40: Review a shared artifact with a partner on another Portal

**Build on:** the existing federation design and address handling in `docs/design/company-and-federation.md`, artifact sharing from Prompt 10, and the access model from Prompt 30. Start with two isolated fixture Portals and human recipients only.

> Pilot one deliberately shared, read-only project artifact with one named partner. Preview the approved recipient and exactly what will leave the origin. Use the existing federation path for delivery or a bounded reference; do not treat receiving a message as permission to browse a project or trigger an Agent run. Verify peer disabled, offline delivery or explicit failure according to the existing protocol, duplicate delivery, wrong recipient and revocation before the next open. Explain what cannot be recalled once a recipient deliberately exports a copy. Done when two people can complete a real review without exposing their broader workspaces, and the origin team can see the sharing record and stop future access.

## Prompts 41–50: New ways for teams to work in Mini

Source check: local checkout `021ccfb`, November 21, 2026. Each prompt is a substantial product feature with a small first workflow that proves it. Reuse the named paths and check what's already implemented before planning changes. Follow `docs/AGENTS.md` for ownership. Use disposable profiles and Portals, synthetic data and mock providers. No live identity, publishing, external communication or deployment is part of this batch. Start with 41 and 43 if the team collaboration and Agent task paths are ready. Keep 47–49 on separate Portal lanes.

## Prompt 41: Host a live Browser walkthrough without sharing a session

**Build on:** Browser tabs, project-scoped identities from Prompt 33, and the presence rooms in `sdk/js/src/collab.ts`. Unlike a research packet, this helps people explore something together in real time.

> Let one person invite a teammate into a project walkthrough, then explicitly share the current page and selected highlight. The teammate can follow those published navigation steps in their own Browser identity, pause to explore independently, and rejoin the presenter. Never mirror cookies, authenticated page contents, form values, private tabs or keystrokes. Show when the teammate cannot open a page rather than trying it with the presenter's credentials. Use two disposable profiles and a local test site to verify follow, pause, rejoin, presenter departure, revocation and an inaccessible page. Done when a teammate can follow a guided walkthrough without a screen share or surrendering control of their Browser.

**Share capture:** If the selected tab navigates, reloads, or its document does not match the page the presenter selected while the highlight is being read, Mini publishes nothing and asks the presenter to share again. Covered in Browser UI and room tests; native navigation remains to be checked.

**Workspace switches:** Changing Mini account, workspace, org, or project leaves the walkthrough on this device and cancels a late connection, even after switching back. It does not End the room for teammates. Browser UI tests verified that a follower does not open later pages from the old room.

**Follower recheck:** If the walkthrough tab navigates, reloads or closes while Mini checks the loaded page, Mini does not count that old visit as opened or apply the presenter's highlight to the new page. It leaves the tab alone until the teammate chooses to retry that step or a new step arrives. Verified in rendered Browser tests with controlled navigation timing.

**Presenter away:** After presence reports the presenter away, delayed shared steps do not open new pages or apply highlights. When the presenter returns, a teammate still following opens only the newest pending step. Room and rendered Browser fixtures verify that an in-flight old load is not counted as opened while the presenter is away. Native navigation was not exercised.

## Prompt 42: Turn a good Agent run into a reusable playbook

**Build on:** Agent snapshots, templates and tool contracts, with the explicit inputs in Prompt 35. Prompt 18 tracks skills; Prompt 34 runs a schedule. This captures the method from a successful run so someone else can run it on fresh inputs.

> Let the author select a finished run and publish a project playbook with editable parameters, a pinned revision and named review points. Start with a run that compares two supplied project briefs and drafts a decision note without publishing it. Copy the approved plan structure and declared input types, not the author's private transcript, tool outputs, credentials or grants. A teammate runs the playbook on a different pair of fixture briefs; the teammate's own access controls the new run. Show which playbook version was used and what changed on upgrade. Verify missing input, an old tool contract and a teammate with fewer permissions. Done when a second person can repeat the method and review a new result without reconstructing prompts or inheriting the first person's context.

**Local library on project switch:** Agent now closes the previous project's playbook form and loads the correct local list. Late reads do not replace the new list, and quickly switching away and back starts a fresh read. Rendered fixture tests covered a checked run with inputs, delayed results, and a rapid return. No live model or native window was used.

**Starting without stealing focus:** If the user opens another chat while Agent is still preparing a playbook launch, the late launch does not take over the selected chat or send its prompt. A delayed storage test covered switching during the preparation save, discarding the unused record, and explicitly starting again. This does not cancel work already sent. Agent also rechecks the account, project and role through preparation. A test switched projects while storage was delayed, including leaving and returning to the same project. Neither launch wrote a chat or sent a model request. A fresh explicit Start is required.

## Prompt 43: Hand a paused Agent run to another person

**Build on:** durable Agent runs and child jobs from Prompts 11 and 23, plus project reviews in Prompt 14. A person-to-person handoff transfers responsibility for a paused run, not access to someone's account or machine.

> Let the run owner ask one project teammate to take over a parked, test-only run. The teammate should see completed steps, evidence they can access and the exact unsatisfied decision, then accept or decline. They can change that decision or continue the next allowed step under their own account. Keep the original run parked until it has one owner; never transfer personal files, provider credentials, an open terminal or original tool approvals. Verify simultaneous accept attempts, owner withdrawal, a teammate without required access and a local-only step that cannot move. Done when a run can survive a change of shift without repeating work, widening access or losing its audit trail.

**Scope follow-up:** If the recipient leaves the selected account or project, a late start acknowledgment cannot launch the model even if they return before it arrives. An already-started model's late result is not saved by the old view. A fresh Portal check can still show the original start receipt. Verified with two controlled delayed-response cases and a separate normal handoff on a disposable Portal and Mini host; native desktop remains open.


## Prompt 44: Run a facilitated team workshop in Canvas

**Build on:** Canvas collaboration and presence, Teamboard tasks, and the decision record in Prompt 38. Comments from Prompt 19 are feedback on a frame; a workshop helps a team make a decision together.

> Give a facilitator one workshop flow: open a shared board, let teammates submit ideas, move to a review or vote, then explicitly publish one decision and its follow-up tasks to the project. Start with two teammates and a small fixed set of ideas; offer a list view so adding an idea and voting don't require dragging. Keep members' draft submissions private until the stage is opened. Verify role enforcement, reconnect across a stage change, late joins and retries on publication. Done when the team can leave the meeting with a traceable decision and assigned next steps without copying cards into Teamboard.

**Vote confirmation:** Closing voting rechecks the facilitator's current workshop and waits for pending ideas or votes visible on that device. It does not freeze an optimistic local result. A real Portal test delayed the facilitator's ballot before receipt: the first close kept voting open, and an explicit close after confirmation froze one recorded vote. The test does not claim knowledge of unsent votes on other devices.

**Rapid voting follow-through:** Signed `3a96913a`. Two different choices clicked before the ballot repaints now both survive, while repeating the same visible Add action does not remove the vote or add a third write. A two-member rendered test held confirmation and verified two ballot writes and both options selected. 151 Canvas tests passed, eight opt-ins skipped; typecheck passed. No native or deployed Portal run.

## Prompt 45: Turn explicit voice capture into an editable team debrief

**Build on:** `apps/voice`, Notes and Teamboard. Keep a recording the person initiates separate from meeting bots, automatic recording and background listening.

> After an explicit, visible capture in a disposable session, present a draft with a summary, open questions and proposed tasks. Let the person correct names, remove sensitive excerpts, decide whether to keep the transcript and preview exactly what will reach the named project before sharing. Keep draft data private and don't infer an assignee solely from ambiguous speech. Test with synthetic audio or a fixture transcript: denied microphone access, a transcription failure, a cancelled draft and retry of publication. No recording other people or sending audio to an external provider in this slice. Done when someone can turn a spoken debrief into a clear handoff with less work than retyping it and without sharing the raw recording.

## Prompt 46: Give teams a private workshop for building their own Mini apps

**Build on:** Builder's preview, readiness and packaging code; the SDK; and the install and rollout path in Prompts 4 and 29. This is the author-to-maintainer workflow, not another package manager.

> Let a project member turn a Builder template into a small internal triage app, run it on fixture data and submit a frozen draft for a maintainer to review. In review, show the version, package contents and requested capabilities, then allow only an approved build into a disposable private catalog. Show how a teammate tries the app without installing an unapproved draft. Verify a new permission on v2 requires fresh review, previews can't reach live project data, failed review leaves v1 intact and the author sees why it was rejected. Done when a team can safely make and maintain a small tool without needing a separate repository workflow for the initial pilot.

## Prompt 47: Let organizations onboard a team through their identity provider

**Build on:** existing Portal OIDC and membership code, `apps/portal/src/sections/Governance.tsx`, and the identity roadmap in `docs/design/portal-collaboration-and-pm.md`. Prompt 5 proves first setup; this replaces individual membership chores when a team joins or changes.

> With a local mock identity provider and disposable organization, let an admin preview how one provider group maps to one Mini workspace role and reconcile that group through a supported provisioning route. Keep the preview separate from apply. Verify first sign-in, stable identity when a display name changes, removal from the provider group, duplicate events, and an identity-provider outage. Show clearly what a removal does to active access and preserve record authorship. Keep emergency local admin recovery; do not change real identity settings or widen roles because a claim is missing. Done when one admin can bring a whole test team in, see why each person has access and remove that access without editing people one at a time.

**Group preview:** Portal shows which mapped groups were missing and keeps their current access unchanged. A snapshot with no mapped groups cannot be applied from the UI; an explicitly empty group previews the actual removals. Admins can expand the preview to see each affected teammate, workspace, role change and whether organisation membership would also end. On a local Portal, missing data preserved the member's access, and previewing an empty group named the member and workspace without changing access. No actual provider or native window tested.

**Exact reviewed apply API:** Portal can now match an administrator's reviewed group snapshot to its current impact in the same transaction as applying it. A changed plan requires a fresh preview, without changing access. An isolated test previewed one role, updated the legitimate mapping to another, and verified that only the newly reviewed role applied. Existing provisioning routes are unchanged. This route is now used by the Portal app.

**Reviewed apply screen:** The administrator can confirm only a reviewed snapshot. If Portal reports a change to the impact, Mini keeps the pasted snapshot, shows an updated preview and waits for a fresh explicit confirmation. An older Portal offers read-only preview; an unavailable route or uncertain response never falls back to an unreviewed write. Local API tests prove exact application, and rendered tests verify scope, re-review and no automatic repeat. The combined installed-profile apply rehearsal is not yet covered.

## Prompt 48: Let a restricted-network team run a private Mini catalog

**Build on:** the Portal catalog and package verification paths and the offline bundle proposal in `docs/design/app-distribution.md`. Verify whether the chosen mirror mode already exists before adding it. Don't make zero-CDN the default deployment.

> Move one signed test bundle into an isolated Portal with no route to the public catalog. A clean client should discover, install and upgrade an optional Mini app through that Portal alone. Make the operator's import result and the client's package origin visible. Verify a broken bundle, unsupported host, missing package and an expired or superseded release under the existing trust rules; never “fix” an expired bundle by bypassing verification. Record observed outbound traffic, not just the configuration. Done when an operator can keep one team's catalog useful without Internet egress and tell why an app is unavailable.

**Verified slice (Dec 6):** A real disposable Portal and headless Mini host now rehearse a failed private-catalog upgrade. Portal reports a stale signed export as superseded and leaves its original accepted origin visible. When the exact newer download is temporarily missing, Mini refuses the update and continues serving the installed version's UI from the same package and Portal origin. Restoring the verified bytes lets the same explicit update complete. The test counted connections through the loopback relay and sampled only loopback peers; sampling can miss brief connections and is not an egress audit. This does not verify a true air-gap, first-party CDN policy, or native desktop.

**Cold reopen (Dec 6):** After a normal headless Mini quit and full shutdown of the disposable Portal, a fresh Mini process reopened the app's installed version and restored its workspace-local draft. An explicit update check names the unavailable Portal rather than reporting that there is no update, and checks the app's recorded Portal source. Restarting that same Portal allowed the explicit update to install and the draft stayed intact. The native UI, automatic update behavior across several catalog accounts and true network isolation remain outside this rehearsal.

**Library update status (Dec 6):** Library no longer reports everything up to date when an installed app’s recorded Portal could not be checked. Updates lists the affected app and offers Check again, without hiding verified updates from other sources. An active search with no matches is separate from update coverage. Verified using the responses from a real disposable Mini profile while its Portal was stopped and after it restarted: the warning cleared and the same app’s update appeared. The existing catalog array response remains available to older callers. This was a rendered Shell test, not a native release or an egress audit.

## Prompt 49: Give Portal operators a live service health console

**Build on:** the Portal Server and Gateway screens, collaboration event handling and backup evidence from Prompt 16. A rollout drill answers whether one upgrade worked; this lets the operator investigate problems between releases.

> Build an admin-only view that answers whether teammates can sign in, receive collaboration updates and use an approved provider, and whether the last backup is recent enough for the configured policy. Distinguish stale health data from a healthy service. In an isolated rollout, simulate a stopped event subscriber, degraded provider and stale backup. Show the affected workflow, the observed time and a next check without exposing a transcript, secrets or another organization's data. Export a redacted diagnostic report for the operator to review locally; don't send it automatically. Done when a second operator can tell which of those failures is affecting teammates without asking them to screenshot the app.

## Prompt 50: Plan delivery across several projects without sharing every board

**Build on:** Teamboard milestones and timeline, Portal projects, Prompt 15's dependencies and Prompt 21's project home. The project home is about a single team; this is a coordination view for the people responsible for several teams.

> Let a program lead assemble a portfolio of two fixture projects and mark one cross-project delivery dependency. Show what's at risk, who owns the next decision and whether a milestone changed since the last review. Keep edits in the owning project. Give a limited viewer only an explicitly shared commitment or status, not hidden task titles, notes or a leak through counts and links. Verify a changed due date, a cycle, withdrawn sharing and a reopened dependency. Add a keyboard-usable table alongside any timeline. Done when a lead can see what one team's slip means for another without copying boards into a spreadsheet or granting everyone full board access.

**Verified slice (Dec 6):** Team Board marks only the exact portfolio view the lead saw. If another session changes a shared commitment or records a newer review, Portal refuses the old view without moving the review baseline. The lead can refresh, inspect the changes and explicitly mark the new view reviewed. Verified with separate sessions on a disposable Portal and rendered Team Board tests. Limited viewers get no review version. Older Team Board/Portal pairings cannot record an unversioned review; upgrade both for this action. Native desktop remains unverified.

**Mixed-version rollout rehearsal (Dec 6):** Both packaged old/new Team Board–Portal combinations kept Portfolio readable. Older Team Board still showed Mark reviewed with newer Portal, but Portal refused its unversioned request and the unseen milestone edit stayed pending. Portal tells the reviewer to update Team Board on an unversioned request. A versioned review of an older view instead asks for a refresh. Newer Team Board on older Portal disabled Mark reviewed and explained that Portal needs an update. With both updated, Portal refused a stale click and accepted only a fresh, explicit review. Upgrade both in the same window if reviews must stay available; if they need to be staggered, upgrade Portal first to put the stale-review guard on the server, and expect a temporary review pause. Repeatable with pinned packages and binaries via `tools/e2e/portfolio-version-matrix.e2e.mjs`. This used disposable data and headless Chrome, not a native or live upgrade.

## Prompts 51–60: Agent Harness for work across teams

Source check: local checkout `77f7dcd4`, November 21, 2026. The checkout includes merges for interrupted-run recovery, parent/worker coordination and the provider-neutral gate. Those merges are starting points, not fresh runtime verification. Build on Portal tasks, bot registration, approval requests, audit and the existing Agent work ledger. Here a team is a workspace in one Portal organization. Cross-Portal sharing stays in Prompt 40. Keep separate team permissions even when the teams report to one org. Bots act for a named person under existing grants; they are not new principals. Use disposable teams, synthetic artifacts and mock providers. Follow `docs/AGENTS.md` and leave in-flight work alone.

Start with 51, 52, 54 and 55: request the work, get the right approvals, pass only the necessary evidence, then decide whether the result is good enough. Do not require 53 or 58 for the first pilot. Add shared operations and escalation once the core workflow is reliable.

## Prompt 51: Request Agent work from another team without joining its workspace

**Build on:** Portal tasks, team leads, the bot registry and `crates/mini-portal/src/task_work.rs`. Prompt 12 coordinates workers within a run; Prompt 43 hands an existing run to another person. Here the receiving team chooses whether and how to take on new work.

> Let a requester send a work order to another team's queue with an objective, an acceptance condition and links explicitly approved for sharing. A receiving lead can accept, decline or request clarification, then appoint an accountable human who can use a registered Agent. Link the result back to the original order without exposing the receiving team's board, private Agent chats or unrelated artifacts. Verify duplicate submission, acceptance by two leads at once, withdrawal before acceptance and loss of requester access. Done when two teams can start and track a piece of delegated work from one order without giving either team broad membership in the other's workspace.

## Prompt 52: Require independent team approval at a shared boundary

**Build on:** Portal Approvals, Agent permission gates, and the work order in Prompt 51. Unlike a handoff or an ordinary review, each team must authorize a different part of the same proposed action.

> Use one fixture action that would publish a sanitized report from a producing team into a consuming team's project. Bind the two decisions to the same report revision, named destination, action and expiry. The producing team approves what leaves; the consuming team approves what enters. Keep the action parked unless both decisions are current. Verify a veto, an expired approval, a changed destination or report, a late retry, and a user who attempts to fill both required roles where separation is mandatory. Use the existing confirmation path and a local test target. Done when either team can stop the action, and neither a stale approval nor a repeated click can publish it.

## Prompt 53: Share compute capacity without sharing workspaces or credentials

**Build on:** the Agent queue and claim leases, Portal workspace-runner design in `docs/design/mobile-and-cross-platform.md`, and the organization gateway. Prompt 28 governs spend; this governs who can run, where, and when.

> Run two teams' fixture jobs through one isolated pool with a bounded queue and per-team concurrency limits. Make the eligible runner visible; the person must know when work would leave their desktop. Start with structured data-only tasks and a mock provider, not remote shells, arbitrary tools or private repositories. Check that each run receives only its approved inputs, cannot see another run's storage or credentials, and cannot silently fall back to a personal host. Demonstrate fair admission under burst traffic, runner drain, an interrupted lease and cleanup between jobs. Done when both teams can share a scarce resource without either blocking the other indefinitely or inheriting its access.

**Shared compute account switching:** Selecting a different Portal account or organization clears earlier pools, job results, and unsent forms. Pending confirmations from the earlier view do not change jobs in the new view. A freshly confirmed cancellation uses the account shown and the exact selected job. Rendered fixtures and eight existing Portal compute pool tests pass.

## Prompt 54: Lend a specific piece of evidence to another team's Agent run

**Build on:** Portal snapshots and policy expiry, Prompt 35's context preflight, and Prompt 51's work order. This is a narrow grant to a named run, not a new shared index or workspace membership.

> Let an artifact owner grant one receiving team access to a frozen, redacted excerpt for one named work order and run. Show the owner what the recipient and its mock model will receive, for how long, and whether derived output can be shared back. Enforce the grant when reading, not only in the UI. Verify expiry and revocation before retrieval, a wrong run trying to use the same link, and a queued run that no longer has access when it starts. Show honestly what the grant cannot recall after an authorized read or export. Done when a team can answer a bounded question with another team's evidence without giving the Agent general access to its workspace.

## Prompt 55: Let the receiving team accept or reject an Agent deliverable against a contract

**Build on:** Agent reports, task discussions and Prompt 51. Keep a run finishing separate from the requesting team accepting what it produced.

> Let requester and provider agree on an output type, named acceptance checks and a reviewer before work starts. Use a fixture delivery made of a structured report, cited evidence and a short checklist. On submission, run deterministic checks in the receiving scope, then let its reviewer accept, reject with reasons or ask for another revision. Preserve the sent artifact and feedback when the provider resubmits. Verify that a run reporting success with a missing required source does not close the order, that duplicate submission does not create a second delivery, and that superseded checks don't silently apply to new revisions. Done when both teams can tell whether work ran, what it delivered, and whether the consumer accepted it.

**Exact report view:** In the work-order timeline, either team can choose one submitted revision and open only that report. It shows the reported Agent outcome, frozen contract checks and recorded human decision separately. Old versions stay readable to authorized teammates and are labeled historical. Viewing does not accept, rerun, or fetch another revision. Submission and decision controls are separate.

**Exact reviewer controls:** An eligible reviewer can explicitly decide the opened report. Failed required checks prevent acceptance; rejection or revision requests need a reason. Portal binds the decision to that exact revision and refuses a newer replacement. A lost reply can be resolved by reading the original revision without sending another decision. Sender submission controls are still open.

**Live source status on the exact report:** The report keeps the accepted revision and its declared grant, but shows the source’s current availability separately. Withdrawing a source does not change the report or its decision, does not reopen the excerpt, and does not increase the read count. The earlier returned revision retains its own reasons.

**Provider preview and confirmed submission API:** Preview runs the agreed contract’s checks on the exact draft without storing or submitting it. A separate send rechecks the exact artifact, run, contract and latest feedback before creating a revision. Lost confirmation can be checked privately by the original author, without sending again. Provider composer UI remains open.

**Provider report composer:** In the receiving team’s work-order timeline, choose **Prepare delivery report**. Draft sections, citations and a checklist, optionally report the Agent run, then preview against the agreed checks before an explicit send. Changed terms or competing submissions invalidate the preview without discarding the open draft. If the reply is lost, reopen the composer and check the exact submission without sending again. Grant-reference authoring is a separate follow-up.

## Prompt 56: Give teams a control room for shared Agent runs

**Build on:** Agent work state, the existing Bot and Portal approvals views, and Prompt 23's task graph. Prompt 49 diagnoses service health; this is where authorized humans manage individual pieces of work during a live coordination problem.

> Show active cross-team runs that a supervisor is allowed to see, with the owning team, current step, pending decision and last confirmed progress. Add one controlled intervention: pause new dispatch for the selected work order, review what is still in flight, then explicitly resume under current permissions. Make clear which actions were already completed or whose outcome remains unknown; don't imply pause can undo them. Verify a worker disconnect, conflicting supervisor actions, reopening after pause and an unrelated team trying to intervene. Done when an on-call lead can stop a bad plan from expanding without stopping unrelated teams or reading their transcripts.

**Two-supervisor rehearsal (Dec 6):** One supervisor reviewed a pause in the rendered Control Room. A separately signed-in supervisor resumed and paused the same order again on a disposable Portal. The first supervisor’s stale confirmation was refused, the panel showed the second pause and cleared the old acknowledgement, and it did not retry. Only a fresh review resumed the latest pause. The in-flight synthetic run and neighboring order stayed unchanged, and the audit recorded only the two real pauses and resumes. This verifies the rendered Portal and real pause/resume API, not a live provider or native window.

**Permission changes after review:** When Portal refuses intervention after access changes, Control Room clears the old acknowledgement and refreshes. If it cannot refresh, it hides the intervention controls until a successful check rather than relying on cached permissions. A real disposable supervisor lost management permission while the reviewed pause was open: their one click received a refusal, the panel became read-only, and restoring access still required a fresh review. Nothing resumed and the separate order remained unchanged. A rendered failed-refresh case also covers an intervening read while the old request is in flight.

## Prompt 57: Preview the impact of an Agent policy change across teams

**Build on:** Portal policy drafts and published revisions, Agent permission checks, and Prompt 52's approval routing. Prompt 30 explains an individual's project access; this previews the implications of a policy rollout for work already in flight.

> Before publishing a draft, let an authorized admin compare the effective rules for two fixture teams and run the same synthetic work orders through the current and proposed policies. Show what would become blocked, newly allowed or sent to a different approver, and which rule made the difference. Separate queued and already-running cases and require a fresh authorization check before any affected protected action. Verify conflicting team and org rules, missing or stale policy data and a draft changed after preview. Do not dispatch tools or modify effective policy in simulation. Done when team leads can review a concrete impact report and an admin can tell what the change will do before putting it into force.

## Prompt 58: Approve who pays for a joint Agent run and reconcile the cost

**Build on:** Gateway usage, cost estimates and workspace limits from Prompt 28. This adds a planning and settlement workflow for a single job shared by two teams.

> Let a requesting team propose a cost ceiling and one named sponsoring workspace. Show the sponsor the estimate and its basis before approval, and do not silently switch to the producing team's or a personal budget if that sponsor declines or runs out of capacity. With fixed mock usage, show how reservations, cancellations, retries and actual settled records reconcile once per request. If usage or pricing is unavailable, show the gap instead of an invented charge. Give each team only the billing detail its role allows and keep confidential inputs out of receipts. Done when two owners can agree in advance who is paying and later reconcile the same work order without double charging or surprise fallback.

**Exact order before reservation:** New sponsorship proposals must match an actual accepted Portal order and the exact requesting and producing teams. Portal checks again before the sponsor can reserve capacity. An order delivered after the proposal leaves that proposal readable and cancellable, without a reservation or fallback payer. Existing exact proposal retries still recover their original record. Disposable Portal tests used real two-team orders and fixed synthetic usage; no provider was called or charged. The chooser and receipt coverage are described below.

**Accepted-order chooser:** Joint Runs lists accepted orders sent by the selected requesting workspace. It distinguishes same-title orders and uses the selected order’s producing team, rather than asking the requester to type IDs or pick an unrelated team. A slow reply for the previous workspace cannot repopulate the chooser. A real disposable Portal verified that the sponsor saw the exact chosen order and ceiling, with no reservation before approval. See the lost-confirmation checks below.

**Check a lost proposal confirmation:** Joint Runs saves a private, account-scoped reference before sending a proposal. **Check proposal receipt** reads the exact saved request, order, teams, sponsor, ceiling and estimate basis without submitting again. An unavailable or unconfirmed receipt does not clear the check. In a disposable Portal, the sender reopened Joint Runs and drafted a same-title second order at a different ceiling; checking recovered only the original proposal, kept the newer draft, and reserved nothing. The sponsor saw only the original proposal and not the sender’s private check. A native restart and settlement receipt recovery remain separate.

**Check a lost sponsor approval:** Joint Runs saves the reviewed order, teams and ceiling privately for the approving sponsor. Reopening the card leaves a read-only **Check approval receipt** action. Portal must show that exact run, reservation and sponsor’s approval before the saved check clears; the action never approves again. A rendered disposable Portal run dropped the saved reply, refused a mismatched actor receipt, then recovered the correct approval with one reservation and no second POST. A native desktop rehearsal remains separate.

**Review and recover settlement:** Portal rejects stale accounting before closing the run. Current Mini requires the reviewed settlement endpoint rather than falling back to the older write. If the confirmation goes missing, **Check settlement receipt** reads the exact frozen statement, its actor, charges and released amount without resending. An approved reservation can still be reconciled after cancellation when there are no cost gaps.

**Installed-profile restart:** Separate requester and sponsor profiles used a pinned headless Mini, an installed Portal app identity, real guarded storage, and real host-to-Portal requests. The requester restarted after a lost proposal reply; the sponsor restarted after lost approval and settlement replies. The current rendered controls restored only the owner’s saved check, made no automatic receipt call or repeat write, and recovered the exact reference and amounts after an explicit check. No native window, live provider, or deployment was tested.

## Prompt 59: Escalate a blocked cross-team job to a human who can resolve it

**Build on:** Portal approvals and their SLA design, project leads and the collaboration inbox from Prompt 22. This is an agreed human escalation path, not a new feed or an approval bypass.

> Let the teams name a primary owner and an eligible fallback for a work order. When a pending decision crosses a fixture deadline, show why the job is blocked, route a single escalation to the person allowed to act and make acknowledgment visible to both teams. A fallback can decide only if they independently qualify for that decision; elapsed time never counts as approval. Verify an absent primary owner, a fallback who loses access, repeated wakes, and a late response after another owner resolves the item. Done when blocked work has an accountable next owner without duplicate notices or a silent change in authority.

**Blocked jobs view retains only the current scope:** Portal reloads within the displayed account and clears the previous rows when account, organization, or work-order filter changes. Rendered fixture coverage proves a delayed prior response cannot repopulate the current view. Existing routing authority is unchanged; all 12 Portal escalation tests still pass. Desktop host delivery of the live escalation event was not part of this check.

**Live headless rehearsal:** A disposable Portal sends the real escalation event through a headless Mini host to its installed Portal app. The already-open rendered Blocked jobs view updates through the normal Portal session refresh. The named recipient acknowledges once; the requesting teammate sees the acknowledgment while the decision remains pending. Two wakes create one route. No native WebView or deployment was used.

## Prompt 60: Produce one cross-team decision record for a release readiness review

**Build on:** the Portal release gatekeeper proposal, snapshots and audit. Consume accepted deliverables from Prompt 55 and the readiness decisions from Prompt 52. Prompt 13 tests a harness release; this helps teams make and explain a release decision about their own work.

> In a disposable milestone, let two teams bring their accepted artifacts, check results and explicit unresolved risks into one read-only readiness record. Tie each sign-off to what the reviewer actually saw, then freeze the selected record when both leads choose Proceed or Hold. Keep changed evidence visible and require fresh sign-off for the new version without rewriting the old one. Verify a failing check, a revoked evidence link, a conflicting late update and a reviewer from an unrelated team. Only record a decision; do not ship or deploy anything. Done when a new owner can open the record later and tell which teams agreed, what was still open and why the decision was made.

**Exact evidence in the hidden screen:** Account, organization, or record changes discard the previous view; selecting history hides the previous evidence and sign-off while loading. Portal requests carry the displayed account, and a response for the wrong record or requested version is refused. Direct rendered regressions and the six release-decision API tests pass; the screen remains hidden for beta and the full lead workflow has not been tested through it.

**Two-team rendered rehearsal:** Real Portal action receipts now render the signer names and reasons. Two test leads sign the exact same version and hash, one chooses Proceed and the other Hold, and Portal freezes the reviewed version once as Hold. A teammate can reopen and read the reasons without controls. The rehearsal mounts the hidden screen directly; the beta gate stays off and nothing is shipped.

**When evidence changes during review:** A refused old sign-off or decision makes the stale controls unavailable and offers a read-only refresh. In the real rendered rehearsal the other lead changes the checks after the first sign-off; the stale decision does not save, old history remains, the reason is cleared, and both leads explicitly review and sign the new version. The existing Hold freeze and read-only reopen are still verified; the screen remains hidden in beta.

## Prompts 61–70: Make cross-team Agent work repeatable and accountable

Source check: local checkout `77f7dcd4`, November 21, 2026. These features extend the cross-team work order from Prompt 51 without making two teams share a board, account or Agent transcript. Start with 61, 63 and 70 once the work-order contract is stable. They answer who can help, what happened, and how several contributors can make one safe change. Use disposable teams, fixture records and mock providers. Reuse existing Portal records and Agent contracts. Follow `docs/AGENTS.md`, leave other work alone and do not activate live connections, credentials, agents or release actions.

## Prompt 61: Give teams a directory of Agent-assisted services they can request

**Build on:** Portal Team Bots, scoped skills and Prompt 51's work order. A bot directory answers who exists; this directory answers what work a team has agreed to take on.

> Let a team publish one service listing, such as reviewing a release brief against an agreed checklist. Show the named human owner, required inputs, intended output, lead time and what the service cannot take. A requester can compare two listings, preview the destination and create a work order from the chosen listing. Keep the listing revision attached to that order. Retiring or changing a listing should prevent stale new submissions without altering accepted work. Verify discovery by an eligible team, restricted listings, stale links and a retired service. Done when a new teammate can choose the right team and submit an actionable request without knowing the names of its bots.

## Prompt 62: Evaluate a new Agent model or run strategy before switching teams over

**Build on:** the existing provider-neutral eval runner, Gateway policy and versioned playbooks from Prompt 42. Prompt 13 defines baseline correctness; this helps owners decide whether to change the configuration for a particular service.

> Let an owner compare a current and candidate configuration against the same frozen, synthetic cases from two teams. The candidate runs in a shadow lane that cannot send, publish or change any records. Show acceptance results, policy denials, latency and reported versus estimated usage side by side. Keep cases and scores tied to the exact configuration, and make tradeoffs visible per team rather than hiding one team's regression in an average. Verify a candidate that is faster but misses a required check, a missing cost record and a cancelled comparison. Promotion remains a separate human decision. Done when service owners can compare configurations without experimenting on teammates' live work.

**Recorded replay settings:** Gateway shows the exact adapter, strategy, step limit, token budget and maximum output tokens for each lane. The evaluator and viewer share the same frozen format. Gateway refuses missing, swapped or inconsistent settings and shows the named failed checks beside the affected case instead of only a summary. The active offline evaluator produced one faster candidate that failed the release goal and one Codex wire replay that passed. Both opened in the rendered Gateway, and an older generated file still opened. The preview sent no report or settings changes. These remain synthetic replay results, not verified provider spend or a promotion decision.

**Team comparison in Gateway:** A summary above the evidence separates required-check regressions from cases that did not run. A locally faster replay that failed still shows as a regression. Verified using the frozen Agent output with a faster failing Release engineering case, the passing Codex wire replay, and an interrupted Operations case with unknown usage. The viewer did not send or promote anything; live provider spend is not inferred.

## Prompt 63: Reconstruct a shared run without exposing its private transcript

**Build on:** Agent observability and snapshots, Portal audit, and the work-order IDs from Prompt 51. This is a historical explanation, not the live control room in Prompt 56 or the release decision in Prompt 60.

> Build one durable timeline that joins the order, accepted inputs, plan revisions, human decisions, worker outcomes and the submitted result by stable IDs. Let members of both teams see the events they are allowed to see, with a clear gap when an event exists but its detail cannot be shared. Distinguish an attempted tool action, a confirmed result and an unknown outcome. Verify events arriving out of order, missing records after retention and an unauthorized viewer using a deep link. Don't copy prompts, raw tool outputs or hidden reasoning into the shared record. Done when a reviewer can answer what happened and who acted without asking the producer to export an Agent chat.

**Current slice:** Portal Workspaces has a read-only Work orders timeline, with retained order, evidence-grant and delivery milestones. It separates what Portal recorded from outcomes a team reported and outcomes it did not report. Release approvals show whether they applied to current terms or were used at publication. Agent plan and tool-action records are not yet included.

**Shared fixture result milestone:** Both teams now see **Fixture result shared** in the exact work order timeline after a lead explicitly publishes the fixed test result. Completing a test without sharing it adds no milestone. The entry uses the existing shared publication ID and time, without the result contents, private job details, or a claim that Portal observed an Agent run. A disposable Portal verified the same milestone for both teams, no duplicate after retry and restart, no milestone on a neighboring order, and no access for an outside workspace. The rendered Portal showed the same distinction.

**Delivery focus:** The shared work-order timeline labels delivery terms, delivery revisions and release versions separately. If more than one delivery revision is available, either team can focus on one revision's submission, review, reported run outcome and later verification while keeping order-wide milestones visible. The filter reads no report or transcript and sends no request. In a disposable Portal rehearsal, both teams saw the same focused timeline, including a release with the same version number, and a reopened timeline showed all revisions again. Native verification remains open.

## Prompt 64: Resolve conflicting Agent recommendations across teams

**Build on:** evidence grants, decision records and deliverable acceptance from Prompts 54, 38 and 55. This is for two credible results that disagree, not a validation error in one submission.

> Let two teams submit recommendations independently on a fixture change. Give a named reviewer a comparison that separates agreed facts, conflicting claims, evidence revisions and unanswered questions. The reviewer can select one conclusion, combine them with a rationale or defer while requesting more evidence. Neither Agent can silently overwrite the other's recommendation or represent a model vote as a human decision. Verify withdrawn evidence, a late revision and a reviewer who can see one source but not another. Done when the teams can resolve a real disagreement and later see why one recommendation prevailed.

**Current slice:** A named reviewer can compare exact report revisions from two providers for the same requesting workspace under Portal → Workspaces → Work orders → Compare recommendations. It groups sections by heading and distinguishes identical wording, different wording and one-sided sections. It marks earlier revisions as historical and does not reopen evidence, judge claims or record a decision. The interface pins both selected revisions and clears the comparison when the selection changes. The API records the named reviewer’s pick, combine or defer rationale against the exact pair. It rejects stale new decisions and keeps a retry from creating a second decision. Recording a verdict does not accept either delivery or recheck evidence. Reviewers can save a choice and rationale in Compare recommendations. If confirmation is lost, they can check the same pair without resending. Provider-facing summaries and evidence rechecks remain separate.

**Summary preview:** Portal can preview a decision for one provider's order without sending it. Only the named reviewer can request it for both current report revisions. The preview contains only the destination order's revision and outcome, not the other provider, its report or the private rationale. A withdrawn or superseded report cannot be used to prepare a new preview. The named reviewer can select a provider and choose Preview summary under the saved comparison decision. The preview is marked Not shared. The reviewer can separately confirm publishing that minimal outcome to the selected work order. If Portal loses the response, Check publication reads the exact receipt without resending or claiming another comparison’s publication. The receiving team can open its work order and inspect the published outcome for one selected revision. Local Portal tests confirm the other provider cannot see it. Custom approved text and evidence rechecks remain open.

**Provider refresh:** A receiving team can recheck the published outcome for the exact revision already open instead of leaving the timeline. A real disposable Portal verified a provider started with no summary, the reviewer published to that provider, and a read-only check then showed only that revision's outcome. The private rationale and the other provider's report stayed private.

**Evidence availability check (Dec 6):** The named reviewer can explicitly check the scoped grants cited by both exact report revisions without leaving the comparison. Each side shows whether no grants were cited, the grants are still run-scoped, or availability changed. The check does not open excerpts, verify claims, expose grant IDs or read counts, write a decision, or publish either report. In a disposable two-provider Portal, revoking the first report’s grant changed only that side. A later same-title revision did not replace the pinned check, and each provider was still limited to their own report. The rendered check and existing summary publication rehearsal passed; native desktop remains unverified.

**Evidence before publishing:** The named reviewer can explicitly recheck both exact report revisions from the provider-summary confirmation itself. The panel identifies availability for the selected provider’s report and the other report, without opening or copying excerpts. It does not change the verdict, send anything, or change what the provider receives. A disposable Portal test exercised an unavailable grant on the latest selected report and verified the provider still receives only the published outcome. Checking is optional and does not validate the claims.

## Prompt 65: Transfer stewardship of a team's Agent service when its owner changes

**Build on:** Portal People, Team Bots, policies, approval routing and the service listing from Prompt 61. Prompt 43 moves responsibility for one run; this keeps the service usable through a staff change.

> Let an authorized lead appoint a new owner for one fixture service and preview its active orders, schedules, pending approvals and grants. Transfer responsibility only after the recipient accepts. Under the successor's own access, reauthorize eligible operations and leave work that depends on the old owner's private data or credentials parked with a reason. Do not copy authentication, personal chats or old approvals. Verify departure during the transfer, an in-flight job, a candidate without access and repeated confirmation. Done when the receiving team knows who owns the service and existing requesters can see what will continue, wait or need reassignment.

**Ownership decision recovery:** A nominated lead's accept or decline is saved privately before it is sent. If the reply is lost, **Check ownership decision** in Manage services reads the exact offer after reopening without repeating the action. A response for a different offer is refused. An open offer remains unconfirmed; it is not retried automatically. A disposable Portal verified a committed acceptance with a lost reply, another account unable to read the pending check, and a single listing revision with the existing work order unchanged.

**Still-open offer:** A read-only check can now offer **Review original decision** if the same offer is still open and the lead is still eligible. Only separate confirmation can retry the original accept or decline, after Portal rechecks the exact offer and listing revision. A changed or resolved offer is never retried from the old review. A disposable Portal test dropped the first acceptance before delivery, blocked a stale confirmation without a write, then committed one reviewed retry and recovered its lost reply without another send. Existing orders stayed unchanged.

**Existing assignment visibility (Dec 6):** A work-order timeline states the original service listing revision. If the requester can still see the current listing, it shows the newer revision and whether its steward changed, without exposing the successor’s identity in the timeline. It explains that the existing order was not reassigned and directs the requester to the receiving team if reassignment is needed. In a disposable two-team Portal after restart, an existing accepted order stayed on revision 1 while the successor’s revision 2 was visible; retirement again hid the current listing without losing the order’s history. Neither checking nor transfer moved the existing assignment, approvals, or access. Reauthorization and native desktop verification remain open.

**Existing assignment review (Dec 6):** A receiving lead opening an accepted order can see that stewardship changed and whether the still-assigned person currently has task access in the receiving workspace. The requester and ordinary team members do not see this extra staffing check. It does not expose the new steward, grant rights, change the assignment, or carry over an approval. An active job still needs its own review. A disposable Portal rehearsal verified a departed assignee, a restored membership, a same-title neighboring order, and a retired listing without changing the accepted order. Native verification remains open.

## Prompt 66: Publish a team-owned library of safe Agent actions

**Build on:** Agent tools and permission contracts, the package review flow and Portal policy. Unlike a skill or playbook, an action has a versioned callable interface and an owner responsible for how it behaves.

> Publish one fixture action that looks up a synthetic service record. Define its input and output, side-effect category, permitted scope and owner. Let another team reference the version from a playbook after previewing the contract and requesting only the required permissions. The action library entry itself must never grant access. Verify a breaking schema change, missing permission, retirement while a job is queued and a misleading action description. Use a local fixture adapter only; no shell, production API keys or external connections. Done when teams can share reusable actions without copying code, broadening permissions or guessing what a call will do.

**Offline contract rehearsal:** A closed synthetic adapter now demonstrates exact revision pinning, versioned input and output, an adapter-owned description, and refusal at dispatch if the required permission is missing or the queued revision was retired. This is not exposed as an Agent tool. Portal now stores an immutable publication for the built-in fixture revision, and only its owner team and selected teammate workspace can preview its adapter-defined metadata. Retirement removes just that revision; visibility creates no grant and exposes no run route. From Portal Workspaces, **Shared Agent actions** shows the revisions shared with the selected workspace and opens one exact contract without granting access. Team leads can review the exact revision and receiving workspace, deliberately publish it, and later retire just that revision. Refreshing management checks an uncertain publication without publishing again. The playbook format now supports one exact, hashed action reference and Portal checks it against the project’s workspace at new publication. Older playbook methods are unchanged. Referenced methods are review-only until the fixture dispatch path is wired. From Agent’s **Save as playbook** form, the author can browse actions shared with the project, preview an exact contract and pin it before saving. Saving and sharing remain separate, and a retired pin cannot be saved from a stale preview. Portal can rehearse only the pinned synthetic action after a separate exact preview and the runner’s explicit read approval. It records the action revision, not the input, and refuses stale/retired pins. The model and full playbook are not run. An actor-private receipt reconciles an uncertain confirmation without doing the read twice, even after retirement. In the shared playbook’s Agent screen, **Rehearse the pinned action** reviews one synthetic record and requires a separate approval. If the reply is lost, reopening that exact playbook offers **Check rehearsal result**, without submitting the action again. The full playbook stays blocked for these fixture references. A general-purpose action runtime, real provider execution and native desktop validation are outside this slice.

## Prompt 67: Replan a multi-team Agent initiative when the goal changes

**Build on:** Agent plan revisions, Portal milestones, Prompt 23's task graph and Prompt 50's portfolio links. A single-run retry doesn't handle changes that arrive days later after several teams have started.

> Let an initiative owner propose a new goal after two teams have accepted work. Show which completed evidence can still be used, which work orders are now obsolete, and what each team needs to confirm again. Preserve the old plan and its results. Park affected queued work while the change is reviewed without stopping unrelated tasks. Verify concurrent goal edits, a late result against an old goal and attempted reuse of an approval tied to the old plan. Done when a long-running initiative can change direction without deleting the team's history or quietly asking anyone to do different work.

**First impact preview:** A portfolio lead on the requesting team can inspect selected orders across the portfolio’s visible projects before proposing the goal. Portal distinguishes work awaiting review, accepted work that needs fresh confirmation, and historical results. It does not carry approvals or evidence forward automatically, start work or park anything. The preview is bound to the exact goal and current order states. An explicit confirmation now stores that exact proposal as an immutable revision. Competing proposals require a new preview, and an uncertain submission can be checked without creating another proposal. This still does not apply a goal change or hold work. In Teamboard’s Portfolio view, the lead can choose orders in the current requesting workspace, preview the impact, and explicitly record a proposal. A lost reply is checked privately on reopening without resubmitting. The sender must separately preview and share one exact, current proposal with one affected workspace; the recipient lead sees only that team’s part. A private proposal does not disclose anything on its own. A receiving lead can acknowledge the exact share or request changes. The decision does not apply the goal or start work, and a newer proposal or a changed order blocks an old review. The receiving lead can open **Goal reviews** in Portal Workspaces, review their exact scope, and record a separate response. It checks the exact saved decision after a lost reply instead of resending. The Teamboard lead can reopen the latest private proposal, preview one team’s share, deliberately send it, and check that team’s response without resending. A receiving lead can separately hold acceptance of a selected, still-unaccepted work order. It stays held until an explicit release even if the proposal changes; unrelated orders and running work are unaffected. The work-order IDs are not Agent job IDs: direct Task/Compute Pool queue holds need a separate verified linkage. Portal Goal reviews shows a separate preview and confirm for placing or releasing the exact acceptance hold. A lost reply is checked by the original hold identity without resending, and both sides see the active hold in Work orders. General job linkage stays separate in Prompt 107.

## Prompt 68: Show where shared Agent evidence will remain after its source expires

**Build on:** snapshot expiry, Agent transcript retention, Portal audit and the cross-team grants in Prompt 54. This covers the lifecycle of linked and derived records after a collaboration ends.

> Give the source owner a view of one fixture excerpt, the work orders using it, and what will happen to saved excerpts, citations, derived reports and shared audit events when it expires. Distinguish deleted content, inaccessible links and approved retained records. Use a fake clock to exercise expiry, differing team retention policies and a report with several sources. Verify that an expired reference cannot be used to fetch or reconstruct the original in a new run. Don't promise to delete previously exported copies. Done when both teams can explain what is still available after a project closes and Mini enforces that answer rather than merely showing a label.

**First retention slice:** Portal separates the source snapshot state from the grant and keeps read metadata without returning an inactive excerpt or its prompt context, including to the original lender. Expiry and withdrawal refuse new reads; responses are not cacheable. This is not physical deletion or recall. Surface the lifecycle in Portal and trace explicitly retained reports next.

**Work-order lifecycle view:** From the selected work order’s timeline, choose **View evidence retention**. The two teams can see source status, exact grant status and recorded reads. The view does not fetch the excerpt, run context or source link, even while it is active, and checking does not count as a read. Earlier Portals report the view as unavailable. Explicit tracking of retained reports remains open.

**Retained-report API:** A delivered revision can explicitly declare grant references. Portal checks same order, providing team, named run, prior read, permission to share back, and active state at submission and again at acceptance. The declaration changes the reviewed binding; unresolved or withdrawn grants cannot be retained by an old review. The accepted revision remains identified after the source is withdrawn without reopening the excerpt. Matching run IDs alone do not count. UI authoring and display of retained references are still open.

**Provider evidence picker:** In the delivery composer, name the run then choose **Find eligible evidence**. Only its live, already-read, share-back grants are listed. Selecting one includes the reference, never the excerpt. Changing the run clears its selection and any preview. The server checks the exact reference again at preview, submission and human acceptance.

**Retained-report display:** The evidence retention panel identifies the exact accepted report and revision only for explicitly declared grant references. Both teams can still see that declaration after withdrawal, independently of whether the original excerpt is available. It is not an open-source action or a claim about what the Agent used. Sender controls for declaring references are still open.

**Two-source restart rehearsal (Dec 6):** Two teams accepted one report declaring two exact grants. The disposable Portal stopped, the fixture moved only one source and its matching grant across their expiry cutoff, then Portal reopened the same store. Both teams still saw both accepted references and the original report digest. The expired source was distinct from the still-shared source whose grant had closed with the work order. Neither excerpt reopened, a different run was refused, and both read counts stayed unchanged. Verified through Portal and its rendered retention view. This is not physical deletion or recall, a production change, or native desktop verification.

## Prompt 69: Negotiate a work order with a partner on a separate Portal

**Build on:** federation and artifact review from Prompt 40 and the work-order contract from Prompt 51. Start with two isolated fixture Portals and named human recipients. Remote mail is transport, not authority.

> Let two teams propose and counter a work order across Portals, agree to one revision, and exchange an explicitly approved result reference. Each side keeps its own status and identifying record. A human explicitly accepts new work on the receiving Portal; an inbound proposal or message must not trigger an Agent, extend access or synchronize the partner's board. Verify duplicate delivery, out-of-order revisions, one side going offline and a withdrawn proposal that arrives late. Done when separate organizations can agree on what they owe each other without making their internal project data or execution authority transferable.

**First slice (preview only):** `POST /orgs/{org}/partner-work-orders/preview` accepts `{recipient, objective, acceptanceCondition}` and returns `{state, reviewDigest, candidate, blockers}`. A local org admin can review a single named remote human, an objective, and an acceptance condition. The digest identifies exactly those canonical terms for that requester and organization; it is not an approval, a remote reachability claim, or a send token. Partner pilot and federation policy are surfaced as blockers. Preview stores and sends nothing. The author can explicitly save the exact reviewed terms as a private, immutable draft with `POST /orgs/{org}/partner-work-orders/drafts` (`{requestId, reviewDigest, proposal}`), and reopen it with `GET /orgs/{org}/partner-work-orders/drafts/{requestId}`. A repeat identifies the exact draft rather than creating another. Current policy blockers are shown on reopen. The authors' newest drafts are discoverable via `GET /orgs/{org}/partner-work-orders/drafts?limit=20&before=...`; only request ID, canonical recipient and saved time are listed. Follow `next` to older drafts and open an exact draft to see its terms. The author can discard an exact private draft with `DELETE /orgs/{org}/partner-work-orders/drafts/{requestId}`. The record disappears and its terms are removed; a scoped request marker stops old saves from recreating it. These routes never send anything or create partner work. In Portal, Shared and skills → Partner review gives admins Preview proposal, Save privately, Check saved draft, reopen and confirmed discard. If Portal confirms the exact draft was not saved, Retry private save uses the original request ID and reviewed terms and never retries automatically. This is not a send flow. The separate proposal API previews the exact message at `GET /orgs/{org}/partner-work-orders/drafts/{requestId}/send-preview`; an explicit `POST /orgs/{org}/partner-work-orders/proposals/{requestId}` with the returned `sendDigest` queues one human-to-human proposal. Check the exact proposal URL with GET for delivery status; neither a queue entry nor delivered mail means acceptance. Authors can find scoped proposal metadata via `GET /orgs/{org}/partner-work-orders/proposals?limit=20&before=...`; the list excludes message text and follows `next` to older rows. The Portal sender can preview and explicitly confirm the message, check the exact delivery after a lost confirmation, and find it in their proposal history. The origin's signed recipient review endpoint looks up one delivered proposal by the authenticated origin message ID, never by subject or message text. Only the named human's Portal can request those read-only terms on their behalf, and current origin policy is rechecked. The receiving Portal can now open that verified record through `POST /orgs/{org}/partner-work-orders/received/review` with its local conversation and message IDs. The caller must be the actual human participant; the Portal derives the remote target from the authenticated message record and rechecks local access before returning exact bounded terms. In Messages, Check for partner proposal explicitly opens a verified read-only review on a received remote human DM; no lookup happens automatically and the message body is not used as terms. The signed origin acceptance endpoint records one explicit agreement for the exact reviewed terms, and origin status shows accepted separately from delivery. Recording consent never grants access or starts work. The receiving Portal can explicitly confirm via `POST /orgs/{org}/partner-work-orders/received/accept` with the local conversation/message IDs and the reviewed digest. It fetches fresh read-only terms and checks exact local policy before sending consent. Recipients explicitly confirm acceptance from the verified message review in Portal, and can check the exact recorded decision after an unconfirmed reply without repeating it. A signed partner counteroffer can now record one exact revision 2 separately from the original terms; a pending counter blocks accepting revision 1. The author can read the counter at `GET /orgs/{org}/partner-work-orders/proposals/{requestId}/counter`. The receiving Portal forwards explicit counters from the authenticated DM via `POST /orgs/{org}/partner-work-orders/received/counter` and checks the saved revision via `POST /orgs/{org}/partner-work-orders/received/counter-status`, which never submits a counter. The recipient’s verified message review supports editing, previewing, explicitly confirming and checking a saved counteroffer. The author can review initial and revised terms and record a single exact accept or decline through GET/POST on the counter URL. The original cannot be accepted after a counter is recorded. In the sender’s proposal history, Review counteroffer opens the original and revised terms together. The sender explicitly confirms acceptance or decline of revision 2; an unconfirmed reply can be checked without sending the decision again. The author can preview the exact current revision and explicitly withdraw an unsettled proposal at the proposal withdrawal endpoint using its revision and digest. The origin retains the initial record and blocks new agreements after withdrawal; an already recorded decision cannot be withdrawn. This closes the proposal, not its queued or delivered message. A recipient opening the verified message can read the closed original and any withdrawn counteroffer without accepting or revising either. In proposal history the sender can review the exact revision, explicitly confirm withdrawal, and check its receipt without repeating an unconfirmed action. The origin result preview selects one existing P40 share owned by this author, addressed to the agreement’s named recipient, and backed by a live project snapshot. It binds the exact accepted revision and returns review metadata only; nothing is attached, transferred, or started. The author can explicitly attach that exact result and recover the stored receipt without posting twice. Revoking or expiring the share keeps the receipt but makes the result unavailable; attaching does not send mail or accept the result. The named partner can explicitly check result metadata for the verified proposal through their Portal; no contents or portable reference are returned, and unavailable results reveal no artifact details. From proposal history, the author can review one live share already addressed to the named partner, explicitly attach it, and recover its exact receipt. The recipient can check attached result details from the verified message. Rechecking clears old details; revocation leaves the agreement visible but hides the result. The origin can explicitly open only the exact attached result for its authenticated recipient and records a normal P40 open. The named recipient may explicitly open the exact attached snapshot from the verified message. Opening checks access again and displays the saved content as read-only text; it does not accept the result. The origin can separately record one explicit acceptance from the named partner for the exact attached result. The receipt holds no artifact data, survives share revocation, and is independent of the proposal agreement. A verified read can recover it without opening the artifact or repeating acceptance. From an explicitly opened artifact the named recipient can separately confirm approval, check a lost reply without repeating it, and reopen the recorded approval even when the artifact is later revoked.

**Private partner approval recovery:** The recipient saves a marker for the exact approval before it is sent. Closing and reopening the verified message in the same Mini workspace keeps an unconfirmed approval in **Check recorded approval** rather than offering another approval. Checking does not resubmit or reopen the artifact. If no decision is recorded, a separately confirmed local dismissal rechecks Portal first; it does not cancel or send an approval.

**Headless restart verification:** Two disposable Portals and a pinned headless Mini verified both loss cases. An approval that never reached Portal stayed unconfirmed after a clean Mini quit and reopen; checking and dismissing only the local check did not submit or reopen the artifact. A later explicit approval reached Portal once, lost its confirmation, and was recovered after a second clean restart without repeating it. The current Portal component is rendered against a real installed Portal app token and Mini workspace storage. This does not test native windows or a live deployment.

To include real host storage in the opt-in test, provide a provider-disabled fixture via `MINI_P69_HOST`, its SHA-256 via `MINI_P69_HOST_SHA256`, and the bundled Portal package SHA-256 via `MINI_P69_PORTAL_SHA256`; then run `cargo test --locked -p mini-portal --test partner_review -- rendered_sender_attaches_an_existing_share_and_recovers_exact_receipt --exact --ignored` with offline Portal test dependencies installed.

## Prompt 70: Keep two teams' Agent changes from colliding on one shared record

**Build on:** Agent proposals from Prompt 27, Portal record revisions and independent review from Prompt 52. This is the merge step for two proposals against one live record, not a repository diff or a new co-editing engine.

> Have two teams propose edits to one fixture release checklist from the same base revision. Show what can be combined safely and what conflicts at a field or rule level. Let a human review the merged preview, then apply it once only if the destination still matches the reviewed revision. A change during review should invalidate the preview and allow a fresh one; no last-write-wins overwrite. Verify disjoint edits, contradictory changes, a removed field and loss of access just before apply. Done when both teams can contribute asynchronously and trust that Mini will not silently replace one team's approved work with the other's.


## Prompt 71: Make the Agent responsive on a slow remote connection

**Why:** The merged Remote Environments walkthrough reports 15.5–17.5 seconds from Send to the first visible reply on a poor link, using Chrome and a mock model, and has not traced the 65–80 observed round trips before first text. These are measurements of one fixture, not native desktop timings or proof that the transport caused the delay. This is a remote responsiveness task, separate from Prompt 13's provider release gate.

**Build on:** `docs/superpowers/specs/2026-11-24-remote-environments-design.md`, `tools/spike/client-transport/session.mjs`, and the results beside it (local main `56ee8969`, November 25, 2026). Reuse the packaged Agent, the scripted model and the existing measurement path. Start on disposable hosts with simulated link conditions; do not use a paid provider or external tunnel without approval.

> Find what an Agent run is waiting for between pressing Send and seeing its first real reply in a remote Mini window. Compare local and remote runs with the same fixture and model, using a fast link and a repeatable poor link. Record cold and warm runs separately. Trace send, durable run creation, model request, first model chunk and first rendered text; distinguish sequential requests that block progress from parallel or unrelated traffic. Fix the largest verified avoidable wait without moving execution to the client, weakening approvals or showing placeholder text as a real reply. Add a repeatable offline check and report before/after latency and blocking request counts, with the test conditions and sample count. Verify that a delayed start and a disconnect do not display a misleading run state or submit twice, and that the local path still works. Done when the packaged remote case shows a repeatable improvement against the same baseline and the regression check catches the old behavior. Mark native-window verification separately; if the delay does not reproduce, record the limits and stop rather than changing the transport on a guess.


## Prompt 72: Recover a self-hosted Portal account without losing its history

**Why:** PL-64 in `docs/PUNCHLIST.md` and the Connect form at local main `a92f8248` (November 26, 2026) confirm that a forgotten Portal password cannot be reset. The UI suggests a new invite and a different email, which creates a different account. This matters for teammates who already own work or approvals. Prompt 16 covers restoring the deployment, and Prompt 47 covers identity-provider onboarding. Neither restores access to an existing local-password account.

**Build on:** Portal sign-in, membership and session records, and the desktop Connect form. Start with a disposable self-hosted Portal and choose a supported recovery channel that does not require SMTP. Treat who can authorize recovery and how they verify identity as explicit design decisions: a Portal-wide identity can belong to multiple organizations, and an organization role alone must not grant authority over that identity.

> Design and implement one operator-assisted password recovery path for an existing local-password account. Require independent identity verification before issuing a short-lived, single-use recovery credential; store only its verifier, rate-limit attempts, and keep secrets out of logs and support output. In a disposable deployment without mail, recover one test teammate who belongs to two organizations and already owns a task and authored a review. Verify the same account and permitted records survive, old credentials and existing Portal sessions lose access as specified, and a second organization does not gain or lose membership. Verify an expired or already used credential is rejected, the audit shows recovery without exposing secrets, and the desktop Connect flow guides both the operator and teammate. Keep OIDC accounts, Relay pairing and Mini's local data recovery key separate. Done when a second operator can follow the runbook on a clean deployment and the teammate can reopen their existing work without a replacement invite.


**Source status:** Operator-assisted recovery is in the Portal and Mini Connect source. Disposable tests verified no issuance from a pipe, one-use reset, revocation of prior sessions, and preservation of the original account, memberships, tasks and an authored review receipt. The Portal runbook includes reset and retry instructions. A second operator's walkthrough and native desktop verification remain open.

## Prompt 73: Give a Team board one enforceable review workflow

**Why:** The Team board already supports configurable columns and fields, alternate views, and collaboration. D3 in `docs/DECISIONS.md` also calls for workflows. PL-50's custom workflow is still unchecked in the November 26 assessment, even though the same assessment lists PL-50 as done. In local main `a92f8248`, `apps/teamboard/src/BoardSettings.tsx` configures columns and fields, while `crates/mini-portal/src/service/project_management.rs` still derives completion from the last column. Reordering columns should not be the only way to express how a team finishes work.

**Build on:** Team board settings, the Portal task move service and milestone counts. Prompt 15 covers prerequisites between tasks. This proposal covers the stages and transition rules of a single task. Keep current boards and personal boards unchanged unless their owners explicitly enable the new behavior.

> Verify current behavior and any active workflow work first. On one disposable project board, let an authorized owner configure a review step that a task must enter before a designated reviewer can mark it complete. Keep status identity stable when a column is renamed or reordered. Show teammates the allowed next moves and why a move is unavailable. Use one Portal rule for all supported move paths, including Agent-initiated moves, while leaving existing Agent approvals and task dependencies intact. Exercise two signed-in teammates, a rejected skip, a valid review, and a stale view after a workflow edit; neither rejection may change task state, and the valid move must update milestone progress once and show the responsible actor. Verify the existing completion behavior on a board without the feature. Done when two teammates can run the review on a packaged board with consistent UI, Portal and Agent outcomes. Defer arbitrary automation and a general workflow builder.


## Prompt 74: Keep independently installed apps safe when Mini changes versions

**Why:** The package release gate exercises `minHost` and `maxHost` at install and update on one host build. In local main `a92f8248`, `crates/mini-host/src/state.rs` loads installed apps into its cache without the range check used by `apps.rs` at install; the November 26 architecture assessment flags this too. A tester can switch Mini builds without reinstalling an app. This is a host-change gap to prove, not a known broken runtime flow. Prompt 4 changes an app on a running host; Prompt 29 stages an app or kit rollout. This task changes the host under an already installed app.

**Build on:** The existing host-range function, installed package and Library status, and `tools/e2e/app-release.e2e.mjs`. Start with two locally built test binaries from a compatible source revision and a disposable profile so an unrelated database migration cannot mask the result. No public update or publishing needed.

> Install an app with a declared host range on a compatible Mini build, put a synthetic record in it, then reopen the same profile on an out-of-range build without reinstalling the app. First verify what happens today and whether a fix is already in flight. If the gap is present, keep the incompatible copy and its data, explain the version mismatch and the next step in the Library and saved workspace slot, and prevent it from mounting or having a worker action or scheduled job run on the incompatible host. Keep a compatible neighboring app usable. Reopen the original build and verify the app can resume with the same record and placement without reinstalling or silently undoing a prior user disable. Cover both a host that is too new and one that is too old, an exact inclusive boundary, and a package with no range. Done when a repeatable offline test proves the behavior on an existing profile in both directions, not just refusals during install. Do not add self-update, downgrade a real data schema, or broaden this into API range negotiation.


**In source:** An installed app outside its host range keeps its saved pane and scoped data but cannot mount, obtain a view token, run a worker, or do scheduled work. Mini does not silently substitute another install of the same app. Library explains the selected copy's compatibility without labeling a different working copy incompatible. An explicit user disable still lets the normal compatible fallback win and survives moving back to the previous host.

**Verification:** The repository’s host-range reopen rehearsal ran 38 checks using three pinned headless builds from the same source. It verified both incompatible directions, the inclusive compatible version, an unbounded neighboring app, the exact saved pane, user disable and manual re-enable, and the original private fixture note. Rendered Shell tests verify the saved slot shows an explanation without mounting an app frame. No native window or public release was tested.

## Prompt 75: Give each Portal organization a predictable shared-snapshot storage limit

**Why:** `docs/PORTAL_API.md` lists per-organization quotas as unfinished. In local main `a92f8248`, `crates/mini-portal/src/service/snapshots.rs` has a per-item limit for normal sharing and PDF revisions, but creates snapshots through separate normal, PDF, and approved-report paths without a shared organization storage allowance. Revoking a share is not deletion of its stored record. This gives an operator one manageable safeguard for a Portal serving multiple organizations. Prompt 28 covers model spend, Prompt 49 covers service health, and Prompt 68 covers what evidence remains accessible; none sets an aggregate limit on new retained snapshot content.

**Build on:** The Portal snapshot store, existing organization policy and publication paths. Propose the simplest way to configure one optional allowance, off by default. Define the unit as retained snapshot payload bytes, not the entire database or filesystem. Keep current per-item and audience restrictions in place.

> On a disposable Portal with two test organizations, implement and verify an optional snapshot storage allowance for one organization. Show authorized operators which bytes count and what remains. Count the content actually stored, including revoked or expired records while their payloads remain, and explain why revocation does not immediately reclaim space. Enforce the allowance at the shared persistence boundary so ordinary shares, PDF revisions, and approved report publication receive the same decision. Use a tiny test allowance to exercise two simultaneous authorized saves where only one fits, a refused save with no partial artifact or success audit, and a second organization continuing normally. Ensure an approved report cannot appear published if the artifact was refused. Verify usage survives restart and an existing organization above a newly lowered limit keeps read access to its existing work without automatic deletion. Done when an operator can reproduce the limit and a teammate sees a clear next step without learning another organization's usage. Defer general disk accounting, bulk cleanup, member limits and model budgets.


## Prompt 76: Keep Mini's local app workers responsive when Agent work piles up

**Why:** In local main `a92f8248` (December 1, 2026), `crates/mini-runtime/src/lib.rs` submits worker jobs to unbounded channels and starts a local task for each received job. The fixed thread count and least-loaded dispatch do not cap accepted work. The runtime tests cover parallel calls and cancellation, but those are different from admitting work safely when a burst arrives. A teammate opening a quick review action on the same Mini host as busy Agent or recipe work should get a result or a prompt, actionable busy response. Prompt 53 covers a shared runner for multiple teams; this is the existing worker pool inside one Mini host.

**Build on:** `QuickJsExecutor`, `crates/mini-runtime/tests/worker.rs`, and the host's typed error contract. Start with a small offline fixture using existing worker actions and a controllable wait, not real model providers. Account for work already started as well as work waiting to start; bounding just the channel would leave tasks spawned by its receiver unbounded.

> Establish the current behavior with a held worker action and a burst from one app while another makes a quick call. Then add bounded admission for local worker calls so a single app cannot fill every available slot, and return a typed, plain-language busy result for work that was not admitted. Verify the second app's quick action still completes within a documented bound under the controlled fixture. Confirm a rejected call never starts or produces a side effect, admitted work releases capacity on completion or cancellation, and normal work is accepted again after the burst. Include a parent worker that invokes a child at the limit: it must complete or receive a defined busy result, never wait forever for capacity it already holds. Use an offline packaged-host check to show what the Agent and one short app action see; do not add automatic retries of actions that may already have started. Done when the fixture verifies the chosen cap, continued access for another app, and recovery after load, without new cloud queues or cross-team scheduling.


## Prompt 77: Keep Portal member administration usable as the roster grows

**Why:** In local main `a92f8248` (December 2, 2026), `crates/mini-portal/src/service/orgs.rs` loads the entire organization's member list into memory before filtering it. `apps/portal/src/session.tsx` requests that list when an organization opens; the Members page loads it again and also requests removed members for admins. Adding a page control only to the table would not remove the sign-in load. This is a source finding, not a measured slowdown. Prompt 5 covers first setup, Prompt 30 covers project access changes, and Prompt 47 covers identity-provider onboarding; this work makes a growing roster manageable after onboarding.

**Build on:** The existing Members search, role filter, Removed tab, server membership rules, and `tools/e2e/portal-members.e2e.mjs`. Inspect existing callers and mixed-version support before changing the response. Keep the first change to finding and managing members; do not change organization roles or add a new directory.

> With a disposable Portal and enough synthetic members for several pages, measure what the Portal requests when an admin signs in and opens Members. Add a bounded server-backed member search and page through filtered results in a deterministic order, including when two people have the same display name. Avoid downloading the entire roster in the background for this journey; identify what uses the session's roster and keep those lookups correct rather than quietly truncating them. From Members, find a person beyond the first page and change their role or restore an eligible removed membership as appropriate. Verify the exact intended member, the same-name neighbor left unchanged, correct role filtering across pages, and that a late response for an old filter or organization cannot replace the current results. Keep the existing restore window and member visibility rules, and do not present a page length as the organization total. Check what an older client or server does before dropping the unpaged path. Done when the packaged admin journey shows bounded roster responses on sign-in and Members, and the later-page action succeeds without losing access to existing member pickers.

## Prompt 78: Keep Browser excerpts tied to the visit that produced them

**Why now:** Browser Reader, “Share page…”, research packets and “Ask the agent about this article” reuse extracted text. At baseline `a92f8248`, a delayed extraction could reopen Reader after cancellation or replace a newer result; reloading the same address could leave an older article visible. A URL or tab ID alone cannot distinguish two visits. Do not duplicate Prompt 17’s packet feature or Prompt 35’s Agent preflight.

> Keep Reader state and copied excerpts bound to the actual page visit and the user's current extraction request. In one disposable Browser tab, serve two versions of A at the exact same address. Start extracting the first A, visit B, then return to A. Let the old result or error arrive after the current A is ready. Require the second A's exact fixture text and no text from the first A in Reader, Share page, a Portal research packet or an Agent input. If a source has changed without a fresh extraction, omit its excerpt and make it clear that only the link will be shared. Also check close/reopen of Reader during extraction, same-address reload, fragment navigation without a reload, background tabs, and view replacement. Keep existing private-tab and confirmation rules. Use only local fixture pages, synthetic accounts and a scripted Agent. Prove the full journey in the built-in desktop engine and one supported alternative; where engine callbacks have no visit identifier, capture their actual ordering and do not claim URL equality proves identity.

**Current slice:** Reader guards observable page changes and superseded requests. A document-load completion with no start callback now clears old excerpts even at the exact same address; fragment-only navigation is not a load completion. Component tests cover link-only sharing after that event and the exact fresh article passed to the Agent panel. Still verify real engine callback ordering, the packaged Portal recipient journey, and the exact Agent input end to end.

**Direct Page Actions follow-through:** Signed `6247d3c3` on origin/main. Browser now fences a pending page or selected-text read against the current address, view, observed load and active account/workspace/project before handing it to Agent, Notes, Editor or Voice. A same-address reload, a navigation, a replacement view or a workspace change drops the result rather than passing text from the wrong visit. A fresh choice still passes the exact new selection; private tabs remain excluded. Five regressions reproduced, and 28 focused tests plus typecheck passed. An already-open offscreen context menu with a captured hit-test selection needs its own visit check; real engine timing and the Agent/Editor end-to-end route remain open.

**Right-click page actions:** Signed `d37b4a90`. Browser checks the captured page and workspace before applying a right-click hit result and again before acting on the opened menu. If the page reloads at the same URL or the workspace changes, the stale selection does not reach Agent. A fresh right-click hands off only the selected text. Browser typecheck and 43 focused tests passed; native engine and recipient proof remain open.

## Prompt 79: Make Agent evidence distinguishable when links or titles match

**Why now:** In local main `a92f8248`, Agent's handoff merge uses attachment kind and display title. A regression test using two distinct Browser URLs titled “Release notes” showed that the second replaced the first before the model request. The initial candidate distinguishes different source URLs, but a URL still does not identify two separately selected passages or two document revisions. P78 keeps extraction current within Browser; P35 reviews what a run will read. This task makes retained evidence distinguishable in the Agent composer and on the other side of the handoff.

> Let a person attach two deliberately selected excerpts with the same title, including two selections from one URL. Show enough source, passage or revision information in the composer and preflight to tell them apart; make it possible to remove just one or explicitly replace a prior capture. A fresh capture must not silently change evidence already reviewed for a run. Reusing the exact same capture should not make a duplicate chip. Keep the existing limits, private-tab exclusions, and explicit send; do not send cookies, credentials, or unrelated view or profile state. Test two same-titled URLs, two passages from the same URL, an identical repeated handoff, and a page whose text changes after review. Use local fixtures and a scripted model and compare the exact ordered excerpts, including the one the person chose to remove, with what the model actually receives. Done when the person can reproduce which evidence was used without relying on a display title or live page content.

**Current slice:** Context review expands each bound captured page separately, with its source path and redacted saved excerpt. A mismatch shows no preview. Source query strings and excerpt text are not added to review or consumption metadata.

## Prompt 80: Catch unusable Portal public addresses before issuing invites

**Why now:** In a disposable HTTPS replay at `a92f8248`, a Portal configured at the origin worked. When the same proxy mounted Portal only at `/team`, `--public-url` accepted the prefixed address and issued an invite, but Mini's onboarding parser kept only the origin. The resulting API address returned 404. This is a deployed-address check for operators, not a redesign of P5 onboarding or the P16 upgrade flow.

> Choose and document the supported public-address contract. If Portal is only supported at a dedicated origin, catch a non-root path, query or fragment before generating an unusable invite, and tell the operator to use a dedicated HTTPS origin. Decide how to surface invalid existing configurations without unexpectedly taking a working deployment offline. Keep the default loopback development flow, trailing slash normalization, correct ports, and proxy-supplied public origin. Verify the actual executable with flags and the documented container/service env wrappers, and pass its generated link through Mini's onboarding parser in the same fixture. Test a correct origin and a path-prefixed proxy. Done when an operator can tell why a configured address won't work before a teammate is given that link, and the known-good invite route still enrolls a clean member in the intended workspace.

## Prompt 81: Recover unfinished Canvas review comments without posting them

**Why now:** While implementing P19 at `a92f8248`, the same open feedback panel could carry an unsent comment onto a different frame, and a delayed send could erase a newer draft. The isolated fix keeps drafts tied to a frame in an open panel; it does not persist them across closing or restart. P19 covers posted threads; this is private unfinished review work.

> Keep unsent frame comments and thread replies recoverable locally, keyed to the signed-in profile, board and stable frame or thread ID. Reopening the panel or Mini should restore the exact draft only in the matching place, never post it. Show whether a comment is saved locally, waiting to send, acknowledged or refused. Do not auto-post an unsent draft, and do not ask the person to send again if the SDK already queued the same submission. Offer clear recovery or discard when a frame was removed or access changed. Use two boards with the same displayed frame names, two disposable profiles, and a real shared room with a controlled delayed acknowledgment. Check restart, read-only access, queue replay and duplicate-send prevention. Done when the reviewer can safely stop and pick up their notes without a colleague seeing an unfinished or duplicate comment.


**Current slice:** Unsent frame comments and replies restore only for the matching reviewer and target. A view-only reviewer can copy or explicitly discard a local draft. A newer copy from another pane is preserved, and waiting or unconfirmed submissions cannot be discarded from the composer.

**Canvas restart rehearsal:** In two disposable Mini profiles with the installed Canvas package and a local Portal, restarting the author recovered an unsent reply on its original thread and a separate newer draft on the neighboring frame. The teammate saw neither draft, and reopening posted nothing. Sending the reply explicitly reached its thread once without clearing the neighboring draft. This checks real Mini storage and Portal through the rendered app, not a native window.

**Removed-frame draft follow-through:** Signed `0dca3863` on origin/main. In Canvas Comments, **View drafts for removed frames** lets only the original author copy local drafts from the current board after reopening. These copies cannot be posted from this list, and unresolved delivery is labeled rather than assumed unsent. If a teammate removes the frame while a send is being prepared locally, Canvas keeps the exact private draft and sends nothing once it sees the removal. A restored frame no longer appears in this list; its unchanged draft stays on-device. Two-profile rendered fixtures and 149 Canvas tests passed (eight opt-ins skipped), with typecheck. Disposable installed-profile and native checks remain open.

**Removed-frame restart proof:** Signed `0fc73d87` on origin/main. On a disposable Portal, a teammate deleted the frame while the author had Canvas closed. After the author's test Mini process restarted, the teammate had no saved draft; the author could copy the exact text through **View drafts for removed frames**. Portal contained only the original thread and a separately submitted reply, not the draft. Both profiles used the installed Canvas package and a provider-disabled Host for app identity and storage, with current UI rendered from source. `packaged_canvas_feedback_drafts_survive_host_restart` and Canvas typecheck passed. No native or production deployment.

## Prompt 82: Keep a live Agent task graph owned by one runner across panes

**Why now:** While testing P23 at `a92f8248`, a second Agent controller opened the same chat while the first pane's scripted worker was deliberately held. Reading the plan in the second pane changed its persisted step from Running to Interrupted even though the first runner was still live. P23 covers one pane's graph and lifecycle; the separate P23 chat-switch fix prevents starting a different plan, not two panes disagreeing about one plan.

> Reuse Mini's existing durable job ownership primitives to give each graph a single active runner, scoped to workspace and graph identity. Opening a second pane must observe the live graph without rewriting progress or offering a retry for an active step. Stop, review decisions and retries must apply only to the intended graph and current ownership state. After a demonstrably lost owner, reconcile the child job results before offering a retry. For an uncertain apply outcome, label it explicitly and require a human decision; never automatically rerun it. Test with two disposable panes and a held scripted worker: observe while running, attempt simultaneous starts, close the observer, verify the owner completes exactly once, then simulate real owner loss and confirm truthful recovery. Done when opening or switching panes never changes an active graph and restarting Mini never repeats an unconfirmed change. Defer cross-device ownership until local panes pass.


**Current slice:** After an apply worker is stopped, the plan records that its outcome is unknown, not that it is safe to retry. Legacy interrupted apply steps are treated the same. Read-only steps still support retry; independent work is not automatically replayed. An opt-in headless fixture kills a disposable Agent graph subprocess after its scripted worker writes, restarts the real Mini store, and verifies no second admission or write. It does not claim a native desktop or external worker process test.

**Apply errors:** If an apply worker reports an error, Agent keeps the worker record but treats the workspace outcome as unknown and does not offer Retry. A scripted provider failed after a real write to a disposable repo; reopening the plan and running ready steps did not write again. Read-only failures remain retryable.

**Read-only check:** Check what ran stays available after the pane has released an apply whose outcome is unknown. Agent shows the exact saved worker status without running tools or unlocking retry. A worker error is not proof that files stayed unchanged. A test worker wrote to a disposable repo and then failed; inspection showed its error without touching the file again.

**Exact plan review across panes:** Run, approve, reject and retry now name the graph the pane actually showed. If another pane changes it, Agent asks for a fresh review instead of applying an old decision to the new state. A two-pane scripted test had one pane retry an independent read while another still showed the failed result; the stale approval started nothing, and approval from the refreshed plan started one apply. A second test changed the plan after approval was saved but before ownership was claimed; that approval stayed recorded and no worker started automatically. The disposable Mini app-token storage test verified that a stale pane could neither approve nor claim the newer graph. Native desktop verification remains separate.

**Keep a newer park visible:** If an older background read arrives after the current pane parks a plan, it no longer replaces the newer snapshot or re-enables approval on screen. A rendered test held the old reply until after parking and confirmed the plan stayed parked and no worker started. The existing disposable host rehearsal also passed its storage fences and actual worker-loss checks. This does not add a resume path or change unknown-outcome behavior.

**Installed two-pane observation:** The same rendered Plan test can use an installed Agent package and Mini's guarded workspace storage instead of an in-memory fixture. One pane started two scripted read-only steps. An already open second pane showed the active owner, then the completed reads and the review gate. It never wrote the graph or called the model, and the apply step did not start. This does not test a native window or a live model provider.

## Prompt 83: Distribute and retire published Agent playbook revisions through Portal

**Why now:** The P42 playbook authoring and run screens work against an app-local project store at `a92f8248`. The existing teammate UI test shares that same store. An isolated check with the real PlaybookActions class, the same project ID, and two independent stores found that the second device's library stayed empty after the first published. P42 covers capturing and running the method; this follow-up covers trusted distribution, provenance and retirement across devices.

> Add one Portal-backed publication channel for playbooks in a project. Reuse Portal membership and versioned artifact handling instead of syncing an app database. Publish only the reviewed method, declared inputs, pinned action contracts, review points and attribution; never send the original run, prompts entered by its runner, local drafts, credentials or grants. Let an eligible member on a fresh second device discover a revision, inspect who published it and deliberately run it using their current access. Publishing a new revision must not change a run already pinned to an older one. Retiring a revision must explain why a new run cannot start from a stale copy while preserving attribution on previous runs. Verify duplicate publish, two independent profiles, an unrelated profile, offline discovery with an honest status, and retirement while the second client has the run form open. Use a disposable Portal and scripted model, not real teams or paid providers. Done when one teammate can receive or retire an exact method across devices without either device sharing private execution history.


**Retirement confirmation:** If Portal's reply is lost, Agent hides the possibly retired method and gives the publisher a read-only Check retirement action for the same revision. It does not send another retirement until the publisher sees that the method is still active and confirms again.

## Prompt 84: Show which Portal backup has actually been restored and checked

**Why now:** At local main `a92f8248`, `tools/portal-drill/backup.py` checks the copied SQLite database and package blobs, then writes only `takenAt` to `backup-report.json`. Portal Server uses that timestamp to classify backup age. A recent verified copy and a backup that has booted successfully are different facts; the current report does not tie a restore result to the backup it tested. Prompt 16 rehearses an upgrade and rollback; Prompt 49 shows service health. This task makes repeat restore verification readable between releases, without implying every new backup has been restored.

> Give Portal operators separate answers for "When was a usable copy taken?" and "Which backup has a successful restore rehearsal?" Reuse the existing backup and restore drill. Use a stable backup identifier and a versioned, minimal result with the tested Portal build, observation time, and outcome of named synthetic checks. Keep it operator-only and out of ordinary team views; don't include source paths, tokens, tenant names, member data or restored content in the report. Run restorations only into a deliberately disposable directory with isolated accounts and a loopback service; never overwrite or restart a real deployment. Distinguish verified, failed, never rehearsed, and stale evidence. Test a successful fixture restore, an incomplete or failed rehearsal, a new recent backup without a matching rehearsal, and replay of an older success after a newer failure. Keep existing timestamp-only backups readable as "restore not verified." Done when a second operator can pick the exact tested backup, see what the rehearsal proved and know when the newest backup has not yet been tested. Do not automatically deploy, restore production, or delete backups.


**Combined rehearsal:** The disposable rollout test can now record the restore receipt through the rendered Portal operator screen after real Mini hosts recover their shared work. The independent backup boot sees the old task, both teammates see the later shared row exactly once after reconnection, and reviewing the exact backup receipt does not verify a newer backup. Use `--verify-restore-ui` with the existing restore-proof flags and a same-source test binary with provider discovery disabled. This exercises real loopback hosts and Portal HTTP, not a native window or production restore.

## Prompt 85: Keep team onboarding tied to the Portal account just connected

**Why now:** At `a92f8248`, the onboarding Account step learns the account ID, but the following Managed step uses the globally active account or the last listed account. A two-account Shell fixture connected New Team with no workspace while Previous Team was active. The next screen showed Previous Team instead. Prompt 5 covers first-run usability broadly; Prompt 80 covers unusable Portal addresses. This task is about reliably carrying the chosen destination across steps, accounts and reopen.

> Bind team onboarding to the exact Portal account returned by sign-in or invite acceptance. Save only the account reference needed to resume, never the invite, setup code or password. If that account has no workspace, keep the current workspace unchanged and show the correct next step for an operator, owner, or invited member. Do not show another team's apps or rules. If the account has several plausible team destinations, offer an explicit organization/workspace choice instead of assuming the first listed one applies; apply requirements only after that choice succeeds. Verify same-name teams on two accounts, a workspace-less invite with a different team already active, refresh/reopen, an account that became unavailable, and existing single-team and solo flows. Use an isolated Shell and disposable Portal; do not make production account or policy changes.


**Current slice:** Onboarding resumes the exact Portal account and workspace choice. An offline Portal or a device awaiting approval shows its own recovery state, does not load team rules, and leaves the active workspace where it is. Retry checks the saved account; opening a workspace still requires its explicit selection.

**First connection:** The same protections now apply during the initial join. Mini will not auto-open a sole cached workspace if its Portal is offline or waiting for device approval. It rechecks the signed-in profile and exact sole workspace immediately before switching. If the check fails, the existing workspace stays open and the user explicitly selects a destination after recovery. Verified in controlled onboarding cases and the existing disposable two-Portal journey.

**Open a chosen workspace:** Mini now refreshes the exact signed-in Portal account before opening the workspace selected in onboarding. In the two-Portal rehearsal, a teammate selected Delivery, then lost the Delivery seat before opening it. Mini left the prior Portal workspace open, cleared the invalid selection, and waited for an explicit choice of the remaining Design workspace. Reopening kept that confirmed choice. It did not open the unavailable workspace or silently substitute Design.

**Distinguish same-name destinations:** Portals can have two eligible workspaces both named “General” under one organization, as long as their slugs differ. Onboarding now shows the organization/workspace slugs only beside otherwise identical choices. Older hosts without slugs show distinct short workspace references instead. A real two-Portal and headless Mini rehearsal kept the prior account active until the explicit selection, opened only the exact chosen workspace, and retained it when reopening onboarding. Ordinary labels and saved identity do not change.

**Confirm the workspace after opening:** The managed setup screen now names the exact workspace in use, with its distinguishing path when names match. It shows “Checking” or “Could not check” for unverified rules instead of implying there are none. A delayed rules response from a workspace the user left cannot populate the new scope. Both real two-Portal journeys verified the exact workspace label after reopening; a rendered fixture verified the late rules response and a deliberate retry.

## Prompt 86: Find an exact shared Agent playbook in a large project library

**Why now:** The integrated P83 library lists at most 100 active revisions. A disposable Portal fixture with 105 revisions reproduced an older active playbook missing from the list; the original endpoint ignored a title query. P83 covers sharing and retirement, not finding older or similarly named methods once a project has accumulated many revisions.

> Add bounded Portal-backed discovery for active playbooks. Start with literal title search across the whole current project rather than filtering only the first page. Return only the metadata needed to choose, and keep publisher, revision and method identity on open. Give broad searches a clear way to narrow results; follow with bounded paging that handles same-name revisions and retirements between pages without duplicating results. Treat old Portal versions, offline search and zero matches as distinct states. Verify two separate member profiles, a playbook beyond the first 100, an unrelated user, retired methods, same-name results, and a scope change while a query is pending. Never send the original run or personal drafts, or load a method body until a teammate opens that exact revision.


**Source status:** Agent returns to the preceding page of the same title search after a slow or failed next-page request. Late results from the page just left do not replace the restored page. A disposable Portal with 103 shared revisions verified opening an older exact revision without running it. The three-page failure and delay were verified with controlled responses; native desktop has not been tested.

## Prompt 87: Give shared Browser research packets a revision history that survives reopening

**Why now:** At `a92f8248` plus the December 3 P17 receipt fix, Browser numbers research packets with an in-memory counter keyed by project and title, and Portal stores each send as an independent snapshot. A disposable Portal rehearsal opened two different packets from the same author on separate Mini profiles. Both had the same title and both said “revision 1.” Repeating the second send also created a third snapshot with identical content. P17 covers preview and delivery, and P25 covers citations. This task lets teammates tell which packet they are reviewing and lets an author recover a send without making another copy.

> Add Portal-backed version history for one shared Browser research packet. Give “New packet” and “Revise this packet” distinct actions. Use a stable packet ID and an explicit base revision for edits; never infer that two packets belong together from title, author, or URL. Reuse the immutable shared-snapshot payload and project visibility rules. Confirm the exact saved version after a send or a reconnect. An acknowledged retry of the same reviewed submission should resolve to its existing receipt, while different content or a stale base should require the author to inspect and choose again. Do not overwrite a newer revision, resend automatically on uncertain delivery, or silently group old snapshots with matching titles. Keep old revision links readable subject to their existing permissions and revocation. In a disposable Portal, verify two devices for the same author, a second author with the same title, one separate teammate, a lost response after a successful save, two competing revisions, and a revoked revision that does not hide the remaining history. Done when the teammate can tell which revision they reviewed and the author can tell what Portal saved without sending it again. Defer changing Agent inputs automatically when a new packet revision appears.

## Prompt 88: Recover an unconfirmed service request after reopening Mini

**Build on:** Prompt 61's revision-bound work orders and stable request key. In the first directory screen, a lost response can be checked safely while the dialog is open. Closing the dialog or Mini drops that in-memory key. Portal may already have created the order, and opening a new request can create another with a new key.

> Preserve a private pending receipt for a service request across closing or restarting Mini. Scope it to the exact account, requesting workspace, service revision and request key. On reopen, offer a read-only reconciliation against Portal and show the existing work order if it was recorded. If it was not recorded, let the requester review the exact request and decide whether to retry; never send automatically. Avoid persisting raw objectives or acceptance text unless necessary for a review the person explicitly elects to save. Keep pending receipts out of shared storage, clear them after confirmation or explicit discard, and never migrate one across accounts or workspaces. Verify a real disposable Portal that accepts the order while the client loses the response, Mini reopen, a retired service, and a different account on the same device. Done when the requester can find the one recorded order without having to submit it again.


**Source status:** Portal saves a private receipt before sending and can recover a recorded order after reopening without another send. A retry rechecks that the exact saved receipt still exists; if another pane discarded or replaced it, the old draft cannot send. Discard does not recall an already-started send. Verified in rendered Portal tests and a disposable Portal rehearsal. Native desktop verification remains open.

## Prompt 89: Keep team workflows usable when Mini apps and Portal update separately

**Why now:** With a real disposable Portal 0.1.1-beta.1, an authenticated operator could open the Teamboard but the newer Canvas workshop publication route returned 404. The previous Canvas UI put the room in Publishing before it learned that the connected server lacked the atomic write. Browser research packets already check a Portal feature before choosing whether to send a revision or a standalone copy. Prompt 4 covers package lifecycle, Prompt 74 covers app compatibility with the Mini host, and Prompt 29 controls who gets a pilot. This task covers what a separately upgraded app can safely do on the Portal account it is actually connected to.

> Give collaboration features a small, versioned capability check against the connected Portal before changing shared state. Start with Canvas workshop publication, then validate a separate Browser or Agent workflow with different safe fallback rules. Let unaffected app features and local work continue. Explain which operation is unavailable, why, and what the operator can update. Distinguish an older supported server from an offline server or a different or unauthorized account; never use a result from one account to unlock another, and never retry a failed write through an older route just because a capability check is unavailable. Keep drafts, reviewed decisions and existing receipts intact. Add a pilot check that reports the affected workflow and server capability before promoting an app release, without introducing a separate app installer or changing host version checks. Use disposable old and new Portal builds and two profiles to verify upgrade order, a switch to the older Portal during a pending check, a lost response after commit, and one intentionally unsupported app capability. Done when the operator can upgrade in either order without losing a draft or accidentally sending a duplicate, and a second teammate can still do the unaffected work.

**First slice:** Canvas checks the connected account and publication support before changing the workshop. An older Portal leaves the reviewed draft editable and Teamboard unchanged; a supporting Portal can publish that same draft. Browser now rechecks how the reviewed packet can be shared before sending and asks for a new review if the mode changes. The Canvas and Browser version-pair rehearsals cover these paths. Staged rollouts can require each pilot to report a named Portal capability before promotion; Catalog displays the reported support. The gate uses tester observations, not automatic server attestation. A delayed pilot report cannot replace a newer report that withdrew support. Eligible workspace members can report observed support in Workspaces → Pilot checks. If a teammate reports first, refresh and start a fresh check; the stale draft is not resent. Catalog approvers can review the exact passing checks and explicitly promote the offer; a changed check requires a new review.

**Saved delivery on an older Portal:** When Portal lacks the shared work-order timeline route, Mini offers Open saved delivery. It reads the exact order's last saved report and shows the stored decision without offering new review, submission or verification. A hidden work order, lost access or timeout is not treated as a version problem. On fresh beta.1 test data, members of both teams read the same accepted report; the server refused an outsider and the report was unchanged. The current Portal verification flow still passed. Rerun with python3 tools/portal-drill/work-order-version.py LEGACY_MINI SHA256. Tested with rendered controls and a real loopback server, not a native window or live deployment.

**Browser account switch during review:** With two disposable Portal versions and distinct signed-in test users, the first account's delayed check could not send a packet or change the second account's standalone preview. After an explicit review, the older Portal received exactly one copy with only the second account's note. Switching back recovered the first account's explicitly saved private draft. This is a rendered Browser test with real local Portal HTTP, not native account switching.

**Read the connected Portal before reporting:** From a draft in **Workspaces → Pilot checks**, **Check connected Portal** reads the current account’s advertised Canvas or Browser workflow capability after confirming access to the selected workspace. No advertisement and an unverifiable connection are different results. This does not fill in or submit a pilot report, prove the installed app passed, or promote an offer. On a disposable Portal, the tester checked the advertised Canvas workflow and still had to report and confirm their own separate observation. Native app rollout remains unverified.

## Prompt 90: Close the exact Teamboard task the reviewer inspected

**Why now:** In a disposable P73 workflow, Rahul opened a card in Review, then Priya edited the release checklist. The workflow itself had not changed. The move endpoint ignored the task review revision and put the changed card in Done. Prompt 73 controls who can finish work and the allowed stages; Prompt 70 controls merging text proposals. This task binds completion to the task content a person actually reviewed.

> On one opted-in project, show the designated reviewer exactly which task they are closing: title, checklist or notes, relevant fields, dependencies, and linked references the reviewer may read. Require an explicit decision tied to both task and workflow revisions. If that task changed, keep it in Review, show what changed, and require a fresh decision. Define which unrelated changes should not invalidate review; do not use a global workspace stamp. Keep direct moves, the task detail, keyboard actions and reopening consistent; never let an Agent approve for the reviewer. Record the reviewer, reviewed revision and outcome without copying private inputs. On lost confirmation, report the existing outcome rather than closing twice. Verify with two disposable profiles: a task edit after preview, a board-only change, a revoked reviewer, a retry after an accepted close, and a board without the feature. Done when teammates can trust that Done and milestone progress refer to work the reviewer actually saw.

**First slice:** Portal's move endpoint honors an explicit task review revision using the same transaction check as task edits. Stale completion stays in Review with unchanged milestone progress. Existing callers are unchanged. The Teamboard review UI, opt-in requirement and durable completion receipt remain open.


**Current slice:** Board moves and task details now show a fresh saved task before asking the designated reviewer to close it. Save task edits separately while the card is in Review. Portal records exact reviewed completions in the audit log without copying the notes. After a lost response, the reviewer can reopen the board and use Pending completion checks → Check Portal without resending. Project managers can opt in to server enforcement in Board Settings → Review workflow → Require review of the exact task version. It is off by default and is hidden with older Portal versions. Local two-account tests cover stale reviews, reopening, and another reviewer closing instead. After a stale review, the same reviewer can see title, checklist, visible field and dependency changes. The exact reviewed version also covers the linked external review, when present; its current summary or unavailable status is shown without opening a provider page. Native desktop verification remains open.


## Prompt 91: Give teams a safe replacement when a shared Agent playbook retires

**Why now:** P83 preserves old run records and refuses new launches of retired revisions. P86 makes active methods discoverable. In a disposable Portal, the publisher retired an exact shared revision while a teammate had already checked its inputs. The teammate’s start was safely refused, but the retired view gave them no way to tell whether the publisher had reviewed a replacement. A matching title is not enough to choose another method.

> Let an authorized project publisher name an exact active successor for a retired shared playbook revision, or retire it without a replacement. Publish that choice separately from any Agent execution. On the retired revision, show the successor’s publisher and exact revision, and a comparison of changed steps, required inputs, action contracts and review points before anyone adopts it. Never substitute the successor into an existing run, checked form, saved pin or scheduled workflow. The teammate explicitly selects the successor and rechecks their own permissions and inputs; no grants, private drafts, transcripts or run context carry over. If the recommendation is removed, the successor retires, or Portal is offline, show that clearly and never follow a replacement chain or choose by title. Verify with two separate Portal profiles, same-title competing methods, a changed action contract, a replacement that retires during review, and an existing run that remains pinned. Done when teammates can switch deliberately without either running an unavailable method or silently changing what they approved.


**Source status:** Portal and Agent can review, recommend, adopt and withdraw an exact replacement without changing an existing run's pinned revision. The publisher can reopen My retired revisions and recover a lost confirmation without repeating the change. Verified with two local Portal accounts and focused Agent tests. Native desktop verification remains open.


**Private retirement check:** Reopening the publisher's exact active revision after an unconfirmed retirement shows **Check retirement**, not another retirement action. The local marker stores no method body and remembers whether a specific replacement was reviewed. A read checks the original revision without another write. If Portal still lists it as active, the publisher can explicitly clear only the local check after a fresh read, then separately review any new retirement and replacement. Two disposable Portal accounts verified an unsubmitted request, reopening the publisher view, and one later explicit retirement with a lost reply. Native desktop remains untested.

**Headless Agent restart rehearsal:** The publisher's installed Agent app kept the exact private retirement check after Mini quit normally and reopened. An independent teammate still saw the active method while the first request had not arrived. After a separate reviewed retirement reached Portal but the reply was lost, the publisher reopened **My retired revisions**, checked the exact row, and cleared the matching private check without another retirement or Agent run. The neighboring revision stayed active. This uses real local Portal and Mini workspace storage; native window behavior is separate.

## Prompt 92: Compare two exact versions of a shared Browser research packet

**Why now:** P87 lets a teammate open either immutable Portal snapshot. The current Shared history tests pass, but opening revision 1 replaces revision 2 in the sheet. A teammate who reviewed a particular quote or claim still has to switch back and forth to see what the author added, removed, reworded or reordered. P25 checks the source behind one entry; this task compares what the team actually published in two versions.

> In Portal Shared, let a teammate explicitly compare the open revision with one other readable revision of the same packet. Verify both snapshot IDs, project, packet lineage and exact revision in the current account before showing a comparison. Show added and removed entries separately from changed titles, notes, excerpts, evidence labels and order. Match only unambiguous entries; do not merge duplicates because a URL, title or source label matches. Show only content intentionally shared in each snapshot. Keep verification or dispute notes attached to the specific revision they reviewed; do not automatically copy them, change Agent inputs, fetch live pages, or open another revision just because one became unavailable. If either version expires, is revoked or cannot be rechecked, clear the comparison and explain which version is unavailable. Verify with two disposable Portal accounts, duplicate titles/URLs, older paged history, a changed quote, the same evidence reordered, and losing access during comparison. Done when a teammate can decide whether to revisit evidence without reopening and comparing two sheets by hand.


**Source status:** Portal Shared compares two exact published packet revisions, keeps evidence reviews on their original revision, and does not open live pages. The comparison clears at either version's expiration and on a failed access recheck. When the comparison regains focus or Mini brings its view back on screen, it checks both exact snapshots again before showing excerpts, even if an invalidation was missed. Local Portal tests with two accounts verified changed excerpts, deletion and expiration; native desktop verification remains open.


## Prompt 93: Hand off the review of one Teamboard task without changing the whole board

**Why now:** A disposable Portal confirmed that an eligible teammate cannot close one task while a different person is the board's designated reviewer. Changing that board-wide setting to cover the one task also invalidated the original reviewer's open confirmation for a different, unchanged task. P73 defines the default workflow, P90 protects each reviewed version, and P43 and P59 cover Agent runs and work orders, not who can complete one Teamboard review.

> On a Teamboard with exact review enabled, let the current reviewer or an authorized project manager offer one task in Review to an eligible project teammate for temporary coverage. Show the task and intended reviewer before issuing the offer. The recipient explicitly accepts or declines under their own account and gets no extra project access. Until acceptance, the existing reviewer remains responsible. After acceptance, only the named acting reviewer can close that task, after reviewing the exact current task, references and workflow under their own access. Bind completion to the exact accepted assignment so an old confirmation cannot be reused after a change. Keep the board default and unrelated task confirmations intact. Handle withdrawal, expiry, membership loss, board policy change, and races between acceptance and completion; never transfer old approvals or make a timeout count as approval. Record who offered, accepted, withdrew and closed without copying private notes. Verify three disposable profiles, two neighboring tasks, repeated responses, loss of access, and a review edit after an offer. Done when a team can cover one review without interrupting everyone else's work.


**Source status:** Teamboard can offer, accept, decline, withdraw and close one exact covered review without changing the board's default reviewer. Rendered Teamboard tests with two local Portal accounts verified the handoff, the acting reviewer's completion receipt, and an unaffected neighboring card. Native desktop verification and the older exact-review behavior when neighboring cards are renumbered remain open.


## Prompt 94: Keep a Teamboard review valid when only its card position changes

**Why now:** On a disposable Portal, a backup reviewer completed the first card in Review. The second card's display position changed from 1 to 0, but its other fields and reviewer were unchanged. Portal still refused the second card's open confirmation as `reviewed_task_changed`. This is independent of who can close the card (P93); it is about what has actually changed since P90's exact review.

> Give Teamboard a versioned completion proof that ignores display position alone, while still checking the exact saved task content, column, dependencies, field schema, linked review, workflow, and any temporary reviewer assignment. Keep it separate from ordinary edit and proposal revisions unless those contracts are explicitly migrated too. Older confirmations may only close a task if their original proof still matches exactly; otherwise require a new review and never treat an unrecognized proof as current. Keep existing completion receipts recoverable. Verify on a local Portal with two profiles and multiple cards: an earlier card closes or a card is compacted while the second confirmation is open, and the same confirmation can still close the second card once. Separately verify that changed notes, reference, dependencies, workflow, reviewer, or access still refuse the old confirmation, and that the app handles an older Portal without silently weakening its checks.


**Source status:** The exact Teamboard completion preview survives passive card renumbering when another card closes. A separate completion proof preserves task edits, dependencies, workflow and temporary-reviewer checks without changing ordinary edit proofs. Verified in Portal and rendered Teamboard with two local accounts; direct manual reorder and native desktop remain open.


## Prompt 95: Keep Canvas chat drafts and pending sends in their own room

**Why now:** A rendered Canvas test switched from a team workspace to another project while chat was open. An unsent message stayed in the new composer, and a separate send whose response was delayed appeared in the new chat even though it had been delivered to the original room. P19 and P81 cover anchored comments and their drafts, not the room chat.

> Bind room chat, its unread state and every pending send to the exact account, person, project/workspace and conversation. Clear the composer and old rows when the room changes; ignore old reads, errors and responses in the new view. Keep an already accepted or queued send bound to the original room and its existing SDK receipt. Follow up with device-local draft recovery in the original room only, including explicit copy/discard when write access is lost; never post on reopen or ask for a duplicate after an uncertain response. Verify two projects with similar names, different signed-in profiles, a role change and reconnect, including a delayed response from the room just left. Count stored messages and check the original recipient; a green composer alone is not enough.

**First slice in source:** Switching Canvas rooms clears the composer and keeps delayed send confirmation out of the new chat. The fresh chat can send to its intended project. These paths passed in rendered Canvas with the real SDK and simulated Portal transport. Private room-chat draft recovery, a disposable live Portal rehearsal and native desktop verification are still open.

**SDK follow-up:** A locally queued message, confirmation or refusal stays with its original Portal account and organization, even when a different Portal uses the same conversation ID. Verified with two simulated Portal endpoints. The original room still receives one message on reconnect.

**Canvas identity follow-up:** Chat uses the Portal account and organization selected by Canvas, not the host default. A new offline send names its original author. In the simulated account-switch test, a replacement sign-in neither saw that pending text nor sent it as their own. An old queued send refused under a replacement sign-in is not recovered as a draft; draft recovery and live Portal tests remain open.

**Private draft slice:** Save draft on this device restores the exact unsent text and selected mentions only in the original account, room and author profile. Reopening never posts. If the author can still read the chat but cannot send, they can copy or discard the saved draft. An older acknowledgment does not clear newer text. Saving is explicit; a saved copy is consumed before passing Send to the SDK, so an interrupted handoff is not presented as an unsent copy. Recovery of a refused/uncertain send and live Portal/native verification remain open.


**Separate recipient check:** On a disposable Portal, a saved Canvas chat draft with a selected mention stayed private when the other teammate opened the same chat and when the author opened a second Canvas. Reopening the original chat restored the author's draft without posting. Only the author's explicit send delivered one correctly addressed mention to the intended Canvas. This exercised rendered Canvas, the real messaging SDK and Portal with two independent test members. Native restart and durable recovery of refused sends remain open.


**Read-only refusal:** If Portal explicitly refuses a saved draft because its author may still read but can no longer write, Canvas restores it as a private, copyable draft. Restore will not overwrite a newer saved copy. Two test teammates on a disposable Portal verified that the refused send delivered nothing and there was no automatic repeat. After write access returned, a fresh explicit send delivered one correctly addressed mention. An uncertain or queued send that fails later is not restored as unsent. When a saved draft differs from the current composer, the author can read and copy both without closing the room. Using the saved copy fills only an empty composer; it does not send. The copy explains that restriction and the status distinguishes restoring from sending. In a rendered test, restoring moved focus to the composer and pressing Enter there sent once. Native keyboard traversal and screen-reader speech were not verified. This case also informs Prompt 20.


**Private send hold:** This supersedes consuming the saved draft before Send. Canvas now holds the exact text privately until it can confirm the original send. Reopening does not put an unconfirmed send back in the composer. Check send reads the exact Portal receipt without sending again and does not clear a newer saved draft. A missing receipt is not proof that nothing was sent. Two test members on a disposable Portal verified one committed message when the confirmation went missing, a successful check after reopening without the SDK outbox, and the newer text staying private. If the SDK queue survives, its existing retry still uses the original ID and produces only one delivered message. Native desktop recovery and a safe way to resolve an attempt that never reached Portal remain open.


## Prompt 96: Keep one admin’s Gateway save from replacing another’s budget

**Why now:** Two administrators reviewed the same disposable Portal configuration. One set an organization and workspace limit; the other could still save the older form and clear the new organization cap. P28 explains model spend and blocked runs. This task protects the settings administrators are editing, including budgets, models and provider choices.

> In Gateway settings, pin each edit to the exact saved configuration the administrator reviewed. Use Portal's advertised conditional-save capability and the reviewed `updatedAt` value. If another administrator changes the configuration, preserve the in-progress edits locally, show what changed using only fields the current administrator may see, and require a fresh review before saving. Keep unsaved provider keys in the current editor only; do not include them in comparisons, logs, events or receipts. Usage updates alone must not invalidate the edit. Do not automatically merge or retry an outdated write, and explain separately when an older Portal cannot enforce the check. Verify two disposable admin profiles, another workspace budget remaining intact, a usage-only refresh, a lost response after a successful save, and a member who cannot edit. Done when two editors cannot silently overwrite the same reviewed policy and each can tell what Portal actually saved without making model calls.

**First slice in source:** Portal advertises and enforces an optional reviewed-revision check atomically. Two coordinated admin saves using one revision produce one winner and one refusal, with no audit event for the refusal; the existing organization and workspace budgets remain intact. Legacy callers still work as before. The Portal form is not yet wired to use the check.

**Settings screen follow-through:** Gateway uses the exact version each administrator reviewed. It keeps stale or unconfirmed drafts in the open editor and blocks another save until the administrator explicitly loads the current settings. It does not send again on its own. An older Portal keeps usage and strategy rehearsal visible but does not allow unguarded settings edits from this screen. Two admins on a disposable Portal verified that the second admin's saved budget survived the first admin's stale form. Side-by-side field comparisons and native verification remain open.

**Budget comparison:** Compare with current settings reads the latest visible budgets without discarding or applying the draft. It shows the previously reviewed, saved and draft caps side by side and clears the comparison after a newer settings revision arrives. It does not expose provider settings or credentials. Verified in the rendered two-admin disposable Portal flow. Native and richer non-budget policy comparisons remain open.


## Prompt 97: Keep Browser packet notes with the pages the author reviewed

**Why now:** In the rendered Browser packet composer, a tab stayed selected after it navigated to a different page. The preview put the first page's note on the replacement URL. P78 keeps captured excerpts tied to the visit that produced them; P87 protects published revision history. This task keeps the author's unsent page selection and notes from changing underneath that review.

> Bind the selected link, note and excerpt review to the source the author deliberately picked. If a tab or bookmark moves, closes, becomes private or no longer matches the selected address, explain what changed and keep the original notes visible locally. A replacement page must start unselected with no inherited note. Let the author explicitly remove the old entry or return to the original. Consider a separate, explicit “Keep original link and note” action for an unavailable public source after validating the original link; never attach a fresh page excerpt to it or offer this for a private or disallowed address. Preserve order and revision destination. Recheck immediately before the authenticated send. In a disposable Portal with a separate recipient, verify navigation while the preview is open and while the send is checking its destination, an edited bookmark, a closed tab, a private source, and the original pinned revision. The recipient should see only the explicitly reviewed links and notes.

**First slice in source:** The composer pins each chosen address and its note. After a tab navigates, the old note remains visible but cannot be sent on the replacement page. Removing the old selection and choosing the new page sends only the new link and its own content. Verified in rendered Browser tests with a controlled Portal response; the independent real Portal/recipient and native desktop checks are still open.


**Separate recipient check:** A Browser author clicked Send and then navigated while the Portal destination check was pending. Mini did not post. The author removed the old selection, chose the new page and added a new note. A different teammate read revision 1 from a disposable Portal and received exactly the new URL, note and excerpt. The test is in the Browser source. Bookmark edits, closed/private tabs, the saved revision case and native desktop still need the same end-to-end check.

**Same-address evidence:** When Browser gets a different excerpt for a selected link, it now keeps the old note visible and asks the author to reselect before sending the new excerpt. Reselecting does not carry the old note over. In two disposable Portal runs, a separate teammate got only the newly reviewed content, whether the address or only the excerpt changed during the destination check. Native same-document Back/Forward still needs verification.


## Prompt 98: Resolve an unconfirmed Agent handoff without replaying it

**Why now:** Prompt 43 now abandons an old handoff view when the recipient leaves its account or project. Portal may already have recorded a start, while Mini has no result and cannot tell the recipient whether the model ran. The current preview can show this state but offers no resolution. Prompt 82 addresses graph workers; this task concerns the recipient's one-time text step on Portal.

> Give the authorized recipient a read-only check for the exact pending start. Show whether Portal has a saved result or only a start receipt, and never imply that an unconfirmed step did not run. If no result exists, let the recipient explicitly close that attempt with its status intact. Only after Portal confirms closure may the recipient prepare a separate, explicitly reviewed text-only step with a new identity. Fence late writes to the closed attempt, settle a finish racing closure exactly once, and never dispatch a new model call during a check or on reconnect. Preserve the original handoff, parked run and audit trail; transfer no tools, credentials or local files. Verify two independent recipient sessions, lost acknowledgment, stale or unauthorized scope, late completion before and after closure, and one deliberate new start on a disposable Portal with a scripted local model.

**Portal slice in source:** The recipient can close an exact started attempt with no saved result, then look up the same closure after restart. If completion wins, Portal preserves the result and refuses closure; if closure wins, Portal refuses the late result. Preparing a separate step requires the latest closed receipt and a fresh identity; it does not start a model. Verified through the real Portal HTTP routes with disposable data and two recipient sessions. Agent controls, lost-response UI, and native verification remain open.

**Agent follow-through:** The recipient can check for a saved result, review what closure means, and explicitly close an unconfirmed attempt. If Portal's reply is lost, Check Portal reads the exact closure instead of sending it again. Only a separately prepared and started step can run after closure. The rendered Agent and two recipient sessions on a disposable Portal verified one close, a read-only recovery, a fresh draft and a single deliberate scripted model call. Older Portals keep the read-only result check; native desktop verification remains open.


## Prompt 99: Recover a refused Canvas message after reconnect

**Why now:** The author queued a Canvas message offline, reopened the room and saved a newer draft. When the author's access became read-only, a disposable Portal refused the queued send. The original text showed Not sent until the room reopened, then disappeared. The newer draft survived, and the teammate received nothing. With access unchanged, the same rehearsal delivered the old message once and left the newer draft alone. Prompt 95 handles private drafts and immediate refusals; this covers the outcome of a send that has already entered the outbox.

> Keep the exact queued send's outcome after reopening Canvas. A confirmed delivery should point to the single stored message. A definitively refused send should be copyable or dismissible only by its author, without reentering the outbox, overwriting a newer draft, or exposing text to another account or room. If delivery is still uncertain, show that state and check the existing send identity rather than offering a new send. Make any private recovery record short-lived and bounded; keep message bodies out of diagnostics. Verify offline send then reopen, a newer saved draft, permission loss and return, a lost success response, and two recipient sessions on a disposable Portal. Done when the author can recover the refused text and the teammate sees either one intended delivery or none, with no automatic repeat after refusal.

**SDK slice in source:** A scoped conversation can opt in to retaining a definitive read-only refusal for an already queued send. Recovery is keyed to the exact account, organization, conversation and address, and never submits a new send. A deliberate stale-copy test confirmed a known refused identity did not go out again after access returned. The retained text is available for up to 24 hours and the local list is bounded. Canvas has not yet enabled the option or exposed the recovered text; other refusals and uncertain delivery are unchanged.

**Canvas follow-through:** Canvas now shows the original author a private, copyable receipt after a queued send is definitively refused for read-only access. Dismiss deletes the text while retaining the protection against replaying that send. A disposable Portal check with two members and a fresh SDK instance verified the old text survived reopening, the newer draft was untouched, and neither the teammate nor another room could see it. No delivery or repeat occurred after access returned. Normal delivery and immediate refusal also passed; a lost successful response and native testing remain open.

**Lost confirmation check:** A disposable Portal saved a Canvas message but the author's Mini did not receive the reply. After the author became read-only, Mini reconciled that same send identity. A separate teammate still saw exactly one message, the author saw one delivered row and no refusal copy, and the newer private draft survived. This outcome is covered by an opt-in source test. Native verification remains open.


**Check before background retry:** A prepared Canvas send that waited now checks its exact receipt before the queue retries. A matching receipt recovers the stored message without another POST, including after the author becomes read-only. If an early lookup finds no receipt, the queue may retry only the existing operation, with the original sender, room, and client ID; the UI's Check send is still read-only. A local Portal test delayed the original until after this lookup and retry, then confirmed both attempts resolved to one message, the second room received nothing, and the newer draft remained private. Older hosts that return a missing-route response keep the existing same-ID delivery behavior. No native or deployed Portal test.


## Prompt 100: Bind a cross-team delivery to the Agent run it reports

**Why now:** On a disposable Portal, the providing team submitted a report and later sent identical report text naming a different Agent run or outcome. Portal replied as if the new request had been a successful retry, while the timeline retained the earlier run. Prompt 55 handles delivery acceptance and Prompt 63 shows shared history; neither is a way to confirm which run a repeated submission actually recorded.

> Before sending a cross-team delivery with a run report, show the provider the exact artifact, contract version and claimed run outcome that Portal will record. An exact retry or lost acknowledgment must resolve to the original receipt, not confirm a different run. If the team intends to report a later verification run with unchanged output, require a separately reviewed checkpoint rather than replacing an accepted delivery or claiming the old reviewer approved the new run. Show the specific revision and distinguish team-reported checks from facts Portal observed, without sharing a private run ID, tool log, prompt, credential or workspace path in the shared timeline. Verify same report with a different run, the same run with a different outcome, a legacy artifact-only retry, competing submissions and a fresh client checking what both teams can see. Do not trigger an Agent run during a receipt check.

**Portal slice in source:** A submission cannot confirm a different run or status as a retry of an unchanged report. Portal returns a clear conflict and leaves the saved revision and timeline unchanged. Exact retry and artifact-only legacy checks still work. Both teams verified the result on disposable Portal data, including after restart. The reviewed sender experience and separately approved verification checkpoints remain open.

**Verification checkpoint API:** A provider can report a separate outcome for the exact accepted revision. The author and eligible reviewer see it while pending. A distinct reviewer can explicitly record their review, after which both teams can read it. The original delivery, acceptance and timeline are unchanged. Portal neither observes the run nor knows which individual checks ran. Sixteen disposable HTTP tests passed, including separate roles, restart and racing approvals. The Portal screen and shared timeline presentation are still pending.

**Receipts and shared history:** The author can look up a lost proposal confirmation by its request identity without sending again. An eligible reader can check a known review separately. Once reviewed, the work-order timeline shows the later provider report and reviewer action as two milestones on the exact delivery revision. The original outcome and acceptance stay intact; pending reports, private run IDs, and request keys do not appear. Both teams verified the same history on a disposable Portal. The reporting and review controls are still pending.

**Portal controls:** A provider can explicitly review and send a limited outcome for an exact accepted revision. The designated reviewer can review it separately; an ordinary requester cannot see it before that. In a disposable Portal test, both replies were lost after saving; the provider and reviewer checked the exact receipts while their views stayed open, without a second write. After review the two teams could see the later checkpoint without changing the original acceptance. Native verification remained open.

**After reopening:** Mini saves the exact report or review identity before sending. Reopen the same work order and use Check Portal for this verification to recover the receipt without resubmitting. A rendered test using a disposable Portal closed and reopened the provider and reviewer screens after each successful response was lost, with one write per action and no access to the other person's local receipt. The test used fixture host storage; native persistence and mixed-version rollout were not tested. If an exact receipt cannot be confirmed and Portal shows a newer accepted revision, Mini offers to dismiss only the older local check. Dismissing sends nothing, and the newer revision remains a separate explicit action. Before offering either retry or dismissal after an absent receipt, the open panel checks the current accepted revision again. If it cannot refresh, it keeps the saved check and offers neither action based on stale information.

**Packaged verification restart rehearsal:** After the report and review were saved but their replies went missing, the two teams each restarted a separate headless Mini profile. Using the installed Portal package and real guarded app storage, each person recovered only their own exact action without resending it. The later verification appeared separately in the shared timeline and left the original deliverable and approval unchanged. To repeat, set MINI_P100_HOST, MINI_P100_HOST_SHA256 and MINI_P100_APP_SHA256 for a pinned provider-disabled Mini fixture with the bundled Portal package, then run cargo test -p mini-portal --test deliverable rendered_verification_after_private_host_restarts -- --ignored. The test renders the Portal controls without opening a native window; mixed-version Portal and live rollout remain unverified.

## Prompt 101: Release first-party Browser without replacing the Mini host

**Why now:** A disposable Portal accepted a newer package built from the actual Browser app for its workspace. A teammate saw the exact package as a mirror, but Mini offered no Browser update and left the bundled version and bytes unchanged. That is the intended boundary: a Portal mirror is not a trusted first-party release. Prompt 4 proves the general app lifecycle; Prompts 74 and 89 cover compatibility. None gives a first-party Browser build a trusted path to update independently of its host.

> Implement a first-party release rehearsal for Browser using the repository’s signed distribution design and test-only keys. In a disposable host and Portal, offer an independent Browser update only after the host verifies the exact release, package and compatibility. Keep Portal mirrors unable to replace first-party apps. Start from the real bundled Browser, update without reinstalling or relaunching the host, then roll back to the last known-good version. Prove the same saved tabs, layout and shared research packets remain readable; another teammate can still open an existing packet, and a neighboring app stays running. Cover a refused package, an expired offer, a failed migration or startup, and explicit rollback without accepting an untrusted release. Use only loopback and synthetic accounts, tabs and organizations. Do not publish, use production keys, migrate real profiles, or choose the external pilot app. Report passkeys and native continuity separately unless verified. Done when a repeatable rehearsal distinguishes a trusted Browser update from a harmless Portal mirror and shows that recovery preserves the user’s work.

**Baseline in source:** `tools/e2e/browser-release-boundary.e2e.mjs` passed against a real loopback host and Portal with separate operator and teammate identities. It confirms the mirror is visible but cannot be offered as an update. The independent signed update and rollback are not built by this baseline.

**Verification foundation:** The offline `mini-trust` crate verifies detached signatures over the exact served bytes using separately trusted role keys. Synthetic tests cover an approved quorum, changed bytes, an unrelated role, invalid policy and duplicate signatures. It also checks a timestamp and the exact index it names against separate role keys, expiry and prior versions; a clock setback does not revive expired metadata. It is not wired into release discovery or installation. The offline root verifier requires a pre-established pin to start, both old and new quorums for each consecutive root, and a fresh root before using either catalog role. A retired signing key cannot authorize the new catalog. The offline verifier also checks the exact requested app version, compatibility and rollout, then binds the offered package bytes to the signed size and digest. An offline test used the actual Browser archive and Mini's existing archive parser to match the release entry's publisher, kind, host range and exact permissions. A changed permission constraint or review line did not match even when the archive digest was valid. A separate offline test attached an embedded test signature to the real Browser contents. Repacking unchanged files verified, but a changed worker file, a missing signature or a signature from the timestamp role did not. The host's opt-in review now exercises both signatures, the exact manifest, and current offer eligibility in one offline test. A newer signed catalog blocking the same package refused review. The host's opt-in private catalog journal now preserves a verified withdrawal before reviewing the package. A disposable profile rejected the old offer again after its store was reopened. The journal can carry those version floors through a root rotation when both quorums verify. After reopening, the retired root and older offer still failed; a newer offer verified under the rotated root. The caller still supplies the verified root chain. The journal also remembers previously verified package digests: a newer signed catalog could not replace the bytes for an existing Browser version after the store reopened. A private host-test rehearsal now exercises activation and rollback of the actual Browser package on a disposable profile. A newer signed block left Browser untouched; a subsequent eligible signed offer updated it under the same name. Rollback restored the previous package digest and retained the exact saved tab record, including a tab added after the update. The optional combined rehearsal holds a separate teammate's Mini connection to a disposable Portal while the update and rollback test runs. That teammate reopened the exact saved and newer research revisions through their own Mini host afterward; both content hashes and their installed Browser stayed unchanged. The updating profile is separate from Portal. A second rehearsal fed the real host startup-report handler a failure for the exact installed Browser digest and install time. A late report for the previous install or the wrong install time left the update in place. The matching failure restored the original package and kept the same tabs, and a repeated report did nothing. It simulated the report, not a native Browser crash. Native Browser rendering, passkeys, a permission-expanding update, a neighboring app on the updating host, and a live rollout remain outside this proof.

**Two-client reopen rehearsal:** The publisher and an invited teammate now use separate connected Mini profiles. The publisher posts both research revisions through its host, and the teammate reads both through its own host before and after the signed package tests, then again after a forced restart of that persisted teammate host. The teammate keeps the same account, workspace, installed Browser and content hashes without signing in again. The rehearsal prints exact build and package fingerprints. The explicit rollback and simulated startup failure act on a separate disposable test profile; the publisher used host APIs, not the Browser window. This run covered a forced restart; Prompt 103 separately checks ordinary host quit. Native desktop continuity was not established.

**Private Browser draft through rollback:** The isolated host rehearsal now uses drafts generated and read by Browser's P111 helper. A saved draft survived a test-signed Browser update, then notes reordered and changed after the update survived both an explicit rollback and the simulated startup-failure rollback. The exact baseline and test candidate hashes are recorded. This fixture has no Portal connection and no pending send. It does not establish private draft continuity in a connected author profile during rollout or in a native Browser window.

**Connected-author rollback:** In a separate opt-in rehearsal, a private Browser draft was saved from the author's real loopback Portal profile. The author host quit cleanly. Only that marked disposable profile received the test-signed 1.6.0 to 1.6.1 rollout and explicit rollback. After reopening with the original account and workspace, Browser could read the exact newer private notes. The independently connected teammate saw no draft and no new shared snapshot. The candidate is a test-signed package made from the same Browser code, not a published 1.6.1 or a native-window test.

**Neighboring app check:** A separately installed Canvas kept its original view's guarded storage access on the same disposable host throughout Browser's signed update, explicit rollback and simulated startup-failure rollback. The fixture can read Canvas's original local record after the update and write a newer one that survives either rollback. This tests the real host permission and storage path, not a visible Canvas window or an in-flight Canvas worker.

**Permission change rehearsal:** A test-signed Browser update declares exactly one extra permission with its reason. Closing the review or explicitly declining keeps the installed package, prior grant decisions, and a synthetic local draft. A catalog block after review invalidates acceptance. On a fresh eligible review an explicit acceptance activates only the exact verified package and records only the new permission; rolling back restores the previous grant decisions without removing the draft. This is a test-only host review, not a product review screen, native permission prompt, or live release.

## Prompt 102: Recover an unconfirmed Agent playbook publication

**Why now:** A finished Agent run is saved locally before its reviewed method is shared with Portal (Prompt 83). When Portal stores the exact revision but its reply is lost, the author used to see the Share action again. Closing the capture view also loses that context; opening Playbooks lists the local method but only offers to use it. Prompt 91 has retirement recovery, not publication recovery.

> Let the author see and reconcile an unresolved publication from the project Playbooks library after closing or reopening Agent. Save only a small receipt bound to the account, author, project, method ID, exact revision and reviewed fingerprint before writing to Portal. Reconstruct reviewed content from the exact saved local revision when needed. Check by exact identity without replaying a publish, starting an Agent run or opening a different revision. Treat published, retired, not found, inaccessible and offline as distinct outcomes; require a separate explicit review before any retry and never replace a retired or changed revision. Do not expose the original run, drafts, inputs, grants, or private notes. Verify two independent test members, a successful write with a lost reply, closing and reopening, two same-title methods, an intervening retirement, a project or account switch, and a never-stored request. Done when the author can tell what teammates can see without publishing twice or rebuilding their local work.

**First slice:** In the open review, an unconfirmed share offers a read-only Check publication rather than another Share. It checks the same publisher, revision and method fingerprint and distinguishes an exact retired revision. If Portal specifically reports that the revision is missing, the publisher must review and confirm the same method again before sending. The first report was verified on a disposable Portal with separate publisher and teammate: one write, a lost response, a read-only confirmation, and one shared revision. The publisher can now reopen the original project’s Playbooks library and check the saved publication. Agent stores one small pending identity for that publisher and scope, not the method or original run. A new view reconstructs the reviewed method only from the exact local revision. An independent teammate’s view does not see the private check; no read or write of the publication is triggered merely by reopening. Verified with a rendered remount, fixture local storage and two separate members on a disposable Portal. If the local method cannot be opened, the saved identity still allows a read-only check but never a new share. A separate disposable Portal test retired the exact revision after the lost reply and left a different same-title method active. The author recovered the retirement, and the teammate saw only the still-active method. If both the local method and the exact Portal revision are missing, the author can dismiss only that check on this device after a fresh confirmation. An offline response or newer local attempt does not clear it. A disposable Portal rehearsal verified that dismissal never publishes or changes anything the teammate can see. Native desktop restart remains open.

## Prompt 103: Let a Portal-connected Mini quit without waiting for the team event feed

**Why now:** In a disposable two-person run, an idle Mini host and a host that had only connected an account quit normally. After the teammate selected the Portal workspace, the same host sat past its shutdown budget with no pending user action. The quiet Portal stream could keep a blocking body read alive even after the event consumer went away. Prompt 101 proves persistence after a forced restart; it does not prove ordinary quit and reopen.

> Make quiet Portal event reads cancellable when their consumer leaves, without changing normal reconnect, replay or polling fallback. Prove two independent clients can stay connected while one cleanly quits and reopens the same account, workspace and exact Browser research revisions. The other client and Portal should stay running throughout. Test quiet feeds, fallback, sign-out, and a stopped teammate without forcing a production process or extending timeout budgets to conceal a hang. Use provider-disabled disposable profiles, no production deployment. Native desktop quit still needs separate verification.

**First slice:** When the event consumer goes away, the host drops the asynchronous HTTP response even if Portal sends nothing else. The old provider-disabled host failed the same test after workspace selection; the updated host quit normally while Portal and the publisher stayed up. On reopen the teammate kept their login, selected workspace, installed Browser and both exact packet revisions. The forced-restart case is still tested separately. This is a headless rehearsal, not native desktop or a live release.

## Prompt 104: Recover the exact Teamboard review offer when the send reply is lost

**Why now:** Prompt 93 lets a teammate cover one review. After a lost send reply, Teamboard checks the active offer on the task. The person may already have declined, or a different offer may be active on that same task. The active offer is not proof of which request arrived.

> Let a sender privately recover their exact request from Teamboard after a missing confirmation, including reopening the board. Save only the account, actor, project, task, intended partner and exact reviewed proof before sending. Query the original request without sending again. Distinguish not found, offline, active and terminal outcomes; never substitute another offer or treat a lookup as accepting or completing a review. Keep the board default, unrelated tasks, and teammate permissions unchanged. Verify an offer that was declined before the sender reopened, a subsequent offer to the same or a different teammate, an unsent request, two independent profiles, and loss of access. Defer any new write until separate explicit review.

**Portal slice:** A sender can read their exact original request and its disposition, even while a different offer is active. The lookup still requires task access, and the recipient and unrelated project manager do not receive the sender's private request proof. The read creates no offer or audit event. The open Teamboard sender now checks the original request, reviewer, workflow and reviewed proof instead of showing the task's current active offer. A disposable Portal rehearsal lost the successful reply, then the teammate declined and a second offer arrived. The sender recovered the first decline without a write or any control over the second offer from that check. Teamboard now saves a private check before sending, scoped to the original account, workspace, project, task and sender. The original sender can reopen and check it even after the card leaves Review. It saves no task text; a refused storage write sends nothing. A two-member disposable Portal rehearsal lost the reply, declined that offer, and left a later offer active while the sender reopened and checked the first. The other member could not see the private check. The same opt-in rehearsal now also uses Teamboard’s real guarded host storage. The sender’s disposable headless Mini quits normally and reopens the same connected workspace, then finds the original decline without resending. The recipient still sees the later active offer. Native desktop Quit remains open. When Portal specifically reports the exact request absent, the sender may now dismiss only that saved check. Dismiss checks the same identity again before clearing; an offline, generic not-found or denied read keeps the check, and a newly found confirmation is shown instead. Dismiss does not resend or cancel an offer, and cannot stop a request still in flight. The restarted disposable Mini and Teamboard's app token verified that an unsent receipt could be dismissed without touching a later offer visible to the teammate.

Run the real-storage rehearsal with a disposable provider-disabled Mini binary bundling Teamboard:
`MINI_P104_HOST=/absolute/path/to/fixture-mini cargo test -p mini-portal --test review_coverage rendered_offer_receipt_after_host_restart -- --ignored`.

## Prompt 105: Keep Reader review drafts on the passage the author picked

**Why now:** An unsent Reader comment retained its text when the reader moved pages, but the preview and submit switched to the new page and selection. Portal correctly binds submitted notes to the supplied revision and page (Prompt 32). It cannot tell that the author wrote the text for a different place.

> Pin the exact review, revision hash, page and selected passage when a person starts a comment. Page turns, selection changes and opening a newer revision must not change that destination. Let the author return to the original page and inspect the pinned quote before explicitly sending. Keep unsent text local. For recovery after closing Reader, use bounded storage scoped to the signed-in author and review. Never reconstruct an unavailable quote from a newer revision. Distinguish an unsent draft from a submitted comment whose reply was lost; do not auto-send on reopening. Verify another teammate sees nothing during navigation, and after one explicit send receives just the original revision, page and passage. Exercise repeated text on different pages, a scan, and loss of access. Keep native verification separate from the rendered test.

**First slice:** The open panel keeps each draft on its original revision, page and quote. The author can navigate without sending, then return to that exact page to send. Opening a newer revision does not bring the draft along, and changing Portal accounts clears open drafts. A two-member disposable Portal check reads both revisions: no teammate comment is visible until the author returns and explicitly sends, and the teammate sees one comment anchored on revision 1 page 2 even though the passage moved to revision 2 page 1. Drafts are not saved across closing Reader yet. Native PDF selection and lost-reply recovery remain open.

Run the disposable Portal rehearsal with the offline Reader test dependencies installed:
`cargo test --locked -p mini-portal --test document_review rendered_reader_keeps_comment_on_its_reviewed_passage -- --ignored`.

**Explicit private recovery:** **Keep draft on device** saves the exact original anchor in bounded, account/workspace-scoped Reader storage. Reopen the matching review and use **Restore saved draft**. Reader rechecks that the original revision, page and quote are still readable, and does not replace newer text or post anything. If a restored draft is explicitly sent, Reader marks that exact local copy before dispatch; an unconfirmed reply keeps the submitted text private and does not make it available to send again. In the two-member disposable Portal rehearsal, one draft survived a panel reopen and was sent once; a separate draft saved on Portal but lost its reply, and reopening did not create a duplicate. The rehearsal used fixture local storage, not a full Mini restart. Checking the exact Portal result of an unconfirmed send and native desktop testing remain open.

**Actual Mini restart rehearsal:** The first run through Mini's real local storage found a restore failure: the host returned the same quote and surrounding text with the JSON fields in a different order. Reader now compares the exact quote, prefix and suffix, not their serialization order. Two separate disposable Mini hosts installed the same checked Reader package and connected as different teammates. The sender's headless Mini quit normally and reopened twice with the same workspace and package: once before restoring an unsent draft, and once after a lost successful reply. The other teammate saw only the two explicit comments and no duplicate. Native PDF selection and checking the exact Portal receipt are still open.

To include the real hosts in the same opt-in test, set `MINI_P105_HOST` to a provider-disabled test binary that bundles Reader in its local catalog and `MINI_P105_READER_SHA256` to the digest of that bundled Reader package. Do not point this test at a production executable or profile.

**Exact send confirmation:** **Check Portal** uses the restored draft's saved request ID, not a match on the comment text. Portal confirms only the original author’s exact submission; checking is read-only and works after restart. In a two-host rehearsal, two explicit comments with the same author, text, passage, page and revision were stored separately. The check identified the second after its reply was lost. A third identical send that never reached Portal remained unconfirmed; the two older comments did not count as proof. Neither check sent a comment. Older Portals keep the previous behavior without exact confirmation. A missing receipt keeps the private copy and does not assert the send failed or retry it. Native PDF selection remains open.


## Prompt 106: Let two teams review the same Agent rehearsal before changing a service

**Why now:** Prompt 62 compares an exact baseline, candidate and frozen fixture in one Gateway panel. A locally opened file generates no Portal record, so a second team has to obtain the file separately and can unknowingly review a different export. Prompt 60 covers release readiness, not review of a synthetic Agent configuration comparison.

> Keep rehearsals local by default. Add a separate, explicit action for the service owner to share the exact reviewed synthetic comparison with the people responsible for that service across both teams. Preview the recipient scope, bounded cases, per-lane settings, failed checks and exact artifact digest before sharing. Portal should preserve one immutable, versioned copy with the author and distinguish a local replay claim from facts it verified. A designated reviewer from the other team can acknowledge that exact version or request changes, but nothing switches Gateway settings, launches a model, or promotes the service. A new comparison needs its own review. Do not include model prompts, transcripts, live credentials, private paths or usage records. On a disposable Portal, verify two independent teams see the same version, a later comparison cannot reuse the earlier review, a lost share reply does not publish twice, and a member outside the agreed scope cannot open it. The previous local workflow must still work without sharing anything.


**Preview API in source:** The current service owner can prepare an exact comparison for a designated lead from an eligible second team. Portal checks the live service revision, both teams and the bounded synthetic fields, and returns a digest for the comparison plus a binding to that exact service and reviewer. The same report sent to a different eligible reviewer has the same comparison digest but a different review binding. A fresh Agent export was projected into the allowed review format and checked on a disposable Portal. Raw prompts and usage records are not carried, and the preview writes no comparison or Gateway settings. Explicit share, persisted review decisions and the Gateway sharing controls are still open.


**Immutable publication API:** A separate explicit share must match the prepared comparison and reviewer and pass the current permission checks again. Portal records that immutable version once, with a private read-only receipt for the author. The author and designated reviewer read the same copy after restart; other teammates and a departed reviewer cannot open it. Competing identical sends created one publication. A new reviewed comparison created a distinct publication and did not change the first. A stale binding or a changed audience was refused. This passed on a disposable Portal with an actual offline Agent export. Reviewing, requesting changes, and the Gateway sharing controls are not implemented yet; no Gateway settings or models are changed.

**Exact reviewer decision API:** The designated lead can acknowledge one saved comparison or request changes. Portal binds the response to that exact reviewed version, returns the same receipt for an identical retry, and refuses any competing decision. Both teams can read the recorded decision after restart; a new publication stays unreviewed. Nothing runs or changes settings. Gateway share and reviewer controls are still open.

**Private discovery API:** Under the selected workspace, an author can find their own sent versions and a designated reviewer can find only their received versions. Lists are paged and show only summary metadata and decision status, not comparisons or request keys. The saved comparison and decision open by exact publication ID. Changing reviewer eligibility hides both the list and its historical pages. Gateway still needs share and review controls.

**Workspace review controls:** In Portal, open **Workspaces → Rehearsal reviews** to find exact saved comparisons. The named receiving lead can explicitly acknowledge one version or request changes. The pane shows the offline evidence, lane settings, required failures, human decision and comparison digest separately. A lost submission reply can be checked by an exact read without sending a second decision. Sharing a new comparison from Gateway is still pending.

**Reviewer choices API:** Only the owner of the current service revision can look up the eligible leads of one allowed receiving workspace. Results carry stable person IDs and display names only. Duplicate display names stay distinct, removed leads disappear, and Preview rechecks each selection. The lookup does not share a rehearsal; the Gateway sender controls still need wiring.

**Sender preview controls:** From an owned service in **Workspaces → Agent services → Manage services**, open **Prepare rehearsal**. Loading the file sends nothing. Choose an allowed team and named reviewer, then explicitly request the exact Portal preview. Changing the file, team or reviewer clears that preview. It shows the intended recipient, exact replay settings and failures without publishing anything. The separate share confirmation is still pending.

**Explicit share controls:** From the exact sender preview, choose **Share with reviewer**, then **Confirm share**. Portal sends the frozen comparison to that named lead only. Opening or previewing remains separate and does not publish. On an unconfirmed reply, the private saved receipt can be checked after reopening without sending again. The other team can open the same reviewed report in **Rehearsal reviews**. This never changes Gateway, runs a model, or deploys anything.

**Restart rehearsal:** The opt-in rendered two-person test can use a provider-disabled headless Mini fixture with the exact Portal app bundled. It checks the sender's guarded private receipt across two normal quits and reopens, and reads the shared comparison through the independent recipient's app token. It is not a native window test.

**Reviewer decision check after reopen:** Before sending a decision, the named reviewer saves a private marker for the exact account, workspace, publication and review binding. If Portal does not confirm it, reopening the comparison offers **Check exact rehearsal**, not a second decision. A fresh read can recover a recorded decision. If no decision is recorded, the reviewer can separately dismiss the local check after another read; that does not withdraw or send anything. A local Portal and two headless Mini profiles verified the pending decision survives reviewer restart without a second submission. No model or Gateway settings change.

**Gateway entry:** From **AI Gateway**, choose **Find shared rehearsal reviews** to go to Workspaces. Pick the intended team and open **Rehearsal reviews**, or use **Agent services** to prepare a new comparison from a service you own. The shortcut does not transfer the local file, share anything or change settings, and is unavailable while a Gateway edit is unfinished.

**Comparison identity before review:** Sent and Received show a short comparison code even when two reviews share the same service name and revision. The opened comparison and decision confirmation show the chosen code; a mismatch leaves the review closed. Real two-team fixtures checked that the earlier failing comparison kept its Changes requested decision while the later passing comparison remained undecided. No Gateway settings changed, and older Portals without a code retain their exact-publication check.

## Prompt 107: Give cross-team Agent work an exact dispatch identity

**Why now:** The goal-change pilot can hold an unaccepted cross-team request, but Portal WorkOrder, Teamboard task dispatch, and Compute Pool leases are separate records. Naming a registered Agent on the work order did not create a queued job or a trustworthy link to one. Prompt 67 covers changing the goal; Prompt 100 covers the run claimed in a submitted report. Neither proves which queued or claimed job actually belonged to an accepted order.

> Build a fixture-only dispatch contract that ties one accepted work-order revision to an exact receiving workspace, one reviewed task or queue entry, and the separately authorized synthetic runner. Keep the private job identifier on the receiving side; the requesting team can see only the dispatch identity, status, and evidence Portal actually observed. Review the binding before enqueue; check it again at claim. Distinguish not yet queued, queued, claimed, held before claim, finished, and outcome unknown after an interrupted worker. Recover the exact request after a lost response without enqueuing again. Verify two simultaneous same-title orders, concurrent claim versus hold, continued work on an unrelated order, a late result from the old revision, approval not carrying to a revised contract, and a successful result from an independently authorized synthetic runner. Never infer a link from text, silently retry an unknown outcome, stop a running job, or transfer existing tool grants. Use only disposable accounts and data-only local fixtures, with no real provider, shell, external connections, or deployment.

**First binding preview:** The receiving lead can review a fixed numeric fixture against an exact accepted order and an explicitly granted local Compute Pool. The binding includes the pool policy and an optional current receiving-team goal acknowledgement, but does not enqueue a job, apply a goal, or grant access. Next: store the reviewed intent and use the actual fixture queue with private input and read-only status for the requester.

**Queue admission and first runner check:** Confirming the reviewed contract creates one receiving-side job and a private, durable admission receipt. A synthetic runner checks the exact binding again before leasing: a stale entry is skipped, another valid order can proceed, and an expired fixture lease is not retried. The requester status UI, explicit hold and re-review at claim, and the reviewed result handoff remain open.

**Shared status:** Both teams can see the local test dispatch state in the order timeline without seeing its private job, pool, runner, or result. A runner-reported completion is not an approved result; an expired lease is shown as outcome unknown, not silently retried. Explicit re-review, hold/release, and reviewed result sharing are still separate work.

**Pre-claim hold:** A receiving lead can review, hold, and separately release an exact queued test job through Portal’s API. A hold frees a queue slot and does not interrupt running work. Release rechecks access, the original review and queue room. Both teams see the held state; only the confirming lead can recover their action receipt. Still open at this stage: re-reviewing stale jobs and separately sharing a reviewed result.

**Portal controls:** The receiving lead can open the exact order’s test dispatch, review and confirm hold or release, then check the original receipt if Portal’s reply is lost. Pending checks survive closing and reopening the work order. Checking does not send again, and the shared status is refreshed separately from the recorded action.

**Fresh review for stale work:** Portal can record a new immutable review of the same unclaimed fixture after its existing review goes stale. It remains held until a separate release, and the original admission and control receipts remain available to their actors. The first slice preserves the same pool, input, and optional goal reference; a superseded goal requires a separate review path.

**Portal re-review:** A receiving lead can review the current pool limits for a stale queued or held test job and confirm the same job’s new review. Both teams see whether a held job still needs review. Confirming a review keeps the job held; release remains a separate action. Lost review replies are checked without sending another approval.

**Reviewed result sharing:** Portal privately previews only the exact finished test job’s numeric result after checking it against the built-in computation. The receiving lead must separately confirm disclosure to the requesting team. The published summary contains the checked number, not raw runner output or private execution details; a missing, wrong, interrupted or superseded result cannot be newly shared. UI and requesting-team acceptance remain open.

**Result review in Portal:** On the exact work-order timeline, the receiving lead previews the checked count and the named requesting team, then confirms sharing. The requester sees the typed result only after that confirmation. If the reply is lost, reopening and checking the exact receipt does not share it a second time. A shared count is not an acceptance or a proof of live Agent execution.

**Queueing in Portal:** On an accepted work order, the receiving lead chooses an open, granted pool in that organization and reviews the fixed numerical test before confirming queueing. The requester cannot see those controls or private pool and job details. If Portal’s reply is lost, checking the saved queue request does not enqueue again.

**One-order end-to-end test:** The same synthetic order now goes from the receiving lead’s queue review, through an independently authorized test runner, to a privately reviewed result shown on the requesting team’s timeline. The test drops both confirmation replies and recovers each without resending, and checks that a same-title neighboring order remains unshared.

## Prompt 108: Attach a checked test result to an exact delivery revision

**Why now:** Prompt 107 shares a checked numeric test result on the exact work order. Prompt 55 lets the requesting team approve a specific delivery revision. Those were separate: a provider could write “test passed” in the report, but the reviewer had no typed link proving which shared test result belonged to that revision.

> Let the providing team deliberately attach the exact, already shared Prompt 107 test result to a reviewed delivery for the same order. Keep the reference inside the delivery revision’s digest; the requesting reviewer should see the checked summary while retaining separate accept/reject/revise authority. Reject unpublished, neighboring or wrong-workspace results without copying runner IDs, raw output, private policy, local credentials or access grants. Keep historic report hashes unchanged without an attachment, preserve exact receipts and prior revisions, and do not let the attachment auto-accept the report or stand in for the Agent’s self-reported run. Verify two same-title work orders, preview versus submit, dropped confirmation recovery, independent acceptance and restart. Use disposable local fixture accounts only.

**API first slice:** Delivery context offers the same order’s already shared result, and reviewed submission pins its opaque publication ID in the exact artifact digest. The reviewer sees only the shared numeric result on that revision. Picking and viewing this reference in the Portal UI remains open.

**Portal evidence selection:** The provider can optionally attach the checked result already shared on that work order and see it in the exact report preview. Changing the selection clears the preview. The requester sees the checked local test result only on the revision that cites it, alongside but separate from reported Agent outcomes and the reviewer’s decision.

**Packaged evidence and decision recovery:** The provider and requester now have a repeatable test using two independent Mini hosts with the installed Portal package. It drops the provider submission reply, restarts Mini, and recovers the exact revision from guarded storage. It then drops the requester acceptance reply, restarts the requester, and reopens the same revision with its recorded decision and checked test result. Exactly one submission and one acceptance occur; a neighboring order does not offer the evidence. This verifies a disposable local rehearsal, not a native window or live provider.

## Prompt 109: Recover the exact outcome of a cross-team task merge

**Why now:** Prompt 70 already previews disjoint and conflicting title/notes proposals and rejects stale writes. But if Portal applied that merge and its reply was lost, Teamboard only asked the reviewer to reopen the proposals. A successful merge invalidates their old base, so the reviewer could not tell whether this exact confirmation succeeded or someone else changed the task.

> Keep a private receipt for each reviewed merge confirmation, bound to the exact task, actor, ordered proposals, resolved choices and request. Store the outcome in the same transaction as the merge; recover it on reopening without applying again. Distinguish an applied merge, an explicit no-change outcome, and an unconfirmed request. Keep later task edits intact; a receipt is historical and not a new grant. Verify two teams, simultaneous confirmation, a lost reply, a newer task edit, swapped proposals, changed choices, revoked project access, and restart. Keep task text and conflict values out of receipt storage and display.

**API first slice:** An exact request now stores a private typed merge receipt atomically with the outcome. A read-only check can return it after the task changes, without rerunning the merge or replacing the latest task. The Teamboard recovery screen is next.

**Teamboard recovery:** Reviewed apply saves only the opaque request and comparison identifiers on the current account, person and task. After reopening, checking the exact receipt makes no second write. If the merge was recorded, the reviewer can separately open the current task, including any edits made after the merge.

**Packaged Mini restart rehearsal:** The opt-in two-team test can use a digest-pinned, provider-disabled headless Mini and its bundled Teamboard. It checks the exact pending merge across a clean quit and a new Mini process with the same profile, a separately signed-in teammate, and the newer task contents after recovering the original receipt. This is not a native window test.

To rerun that rehearsal, supply the private test host through `MINI_P109_HOST`, its digest through `MINI_P109_HOST_SHA256`, and its bundled app digest through `MINI_P109_TEAMBOARD_SHA256`, then run `cargo test -p mini-portal --test p70_rendered_fixture -- --ignored` with the offline Teamboard and Agent test dependencies installed.

## Prompt 110: Bind an assigned Team Board card to its current owner in Agent

**Why now:** Team Board opens an unsent Agent draft and includes the card ID and assignee in prose. Building on P14, P73, and P93, verify and close the gap when the card is reassigned after a draft is prepared; a stale card draft is not proof of ownership. This is a same-organization task flow, not paused-run transfer or cross-team dispatch.

> In a disposable org, have an allocator assign a Team Board card to Alice. Alice opens the unsent handoff in her own Mini profile. Reassign the same card to Bob before she starts, then prove the stale draft cannot start task-linked work, attach a result, or move the card to Review. Preserve Alice’s private draft and do not auto-start a run on assignment. Bob explicitly starts the current assignment from his own profile and submits one checked result tied to that card and assignment. A third teammate verifies it and closes review. Reopen and check the exact card ID, current human owner, and result. Keep existing risk approvals and unassigned or personal cards unchanged. Return evidence for both the blocked stale path and the successful owner-to-reviewer path.

**Fresh card handoff:** The Team Board now re-reads the shared card and signed-in user before opening an unsent Agent draft. A changed shared-card assignment, failed verification, or another human assignee stops that handoff. Personal boards keep their local path. Fencing a previously opened draft at Agent send time, task-linked result submission, and independent review still remain open.

**Portal preflight:** The server can now check the exact reviewed card against the active human assignment and current risk approval, without changing the task or starting work. The named assignee can now open a separate Plan with Agent view and explicitly request a text-only plan. It rechecks the exact revision at send and leaves the edited draft intact on refusal. No tools, result submission, or card move are enabled in that view. This is not a reservation; full task execution, result submission and Review still need ownership checks and a durable run binding.

**Durable admission:** Portal can record one exact reviewed Agent start per assignment revision while checking current ownership in the same transaction. A lost reply can recover the original receipt without permitting another dispatch. The receipt does not claim the model ran or the task changed. The text-only Agent plan now uses the receipt, checks ownership again before the model call, and can check a saved attempt without redispatching or persisting instructions. Tool execution, result submission and independent Review remain open.

**Private plan result:** Portal can save one reviewed text plan bound to the exact admission and latest authorized assignee. The author can retrieve the same result after a lost reply; a changed assignment cannot submit through the older draft. Saving does not share the result or move the card. Agent now offers an explicit **Save private plan** after showing the result. On reopen, **Check saved plan** reads only the exact stored plan, without sending another save or running the model. No result text is kept in the local receipt. Teammate review and sharing remain open.

**Named reviewer preview:** Portal can show the current assignee the exact private result, named independent reviewer and Review destination by identity and digest, without sharing any plan text or moving the card. A changed reviewer produces a different preview. Confirmation, delivery and sign-off are separate open steps.

**Plan review and sign-off:** The assignee can preview the exact saved text plan, named reviewer and Review destination, then explicitly send it. A lost send reply is checked without resending. In Team Board, only the named reviewer can open the exact plan and sign off on the text. Sign-off does not complete the task. A task edit makes the old open review stale; submit a fresh plan for the changed task and use the separate exact task review to close work. Local three-person verification covers these paths. Native desktop and tool-executing task handoff are outside this proof.

**Reopen a signed plan:** Opening the exact text plan checks the named reviewer's stored sign-off before offering another. If Portal already recorded it, Team Board shows Signed off without repeating the approval. A failed or mismatched check does not enable signing. In two disposable Mini profiles using the installed Team Board package, a dropped confirmation survived the named reviewer's Mini restart. The other signed-in teammate could not open the plan, a stale plan could not be signed, and the successful sign-off left the task in Review. This tested the headless app path, not a native window or tool execution. Rerun the rendered Rust fixture with MINI_P110_RENDER_TEAMBOARD=1 and the pinned MINI_P110_HOST, MINI_P110_HOST_SHA256 and MINI_P110_TEAMBOARD_SHA256.

**Author review-send restart rehearsal:** With the installed Agent package, real guarded app storage and a local Portal, the author recovered a private save and later the send confirmation after two clean host restarts and reopening the original plan. Private instructions and plan text never entered the receipt journal. The separate named reviewer could open the plan only after the explicit send. The rehearsal made one scripted text-only model call, one private save and one send; no tools or repeat calls. Native window restoration and live providers were not tested. To rerun, set MINI_P110_AGENT_HOST, MINI_P110_AGENT_HOST_SHA256 and MINI_P110_AGENT_SHA256 for the pinned fixture and run the ignored rendered_assigned_agent_plan_after_reassignment test in mini-portal's tasks suite.

**Reassignment during an admitted plan:** Agent now rechecks the original assignment when a text plan finishes. If the card moved to someone else or Portal cannot confirm it, the original author can read the local result but cannot save or share it from that pane. Recheck is read-only with respect to the card and never runs the model again. A rendered rehearsal on a disposable Portal held the first author’s scripted result, reassigned the card, and verified the new owner saw no result or change to their card. Reopening the old view did not dispatch again. This is separate from native and real-model testing.

**Close the exact task separately:** The installed Team Board rehearsal now goes from recovering the named reviewer's text-plan sign-off after Mini restarts to an explicit **Mark as done** on the same card. Before that click the card is still in Review, without a completion receipt. Portal records the completion separately at the exact task and workflow revisions. Its restart preserves both decisions, the same assignee and the untouched neighboring card. Another member can see Done but cannot read the reviewer's completion receipt. A card changed during plan review still refuses the old sign-off. The rehearsal renders Team Board against local headless Mini profiles and a disposable Portal; native windows and live providers are not covered.

## Prompt 111: Recover an unsent Browser research packet without publishing it

**Why now:** Browser’s packet dialog keeps the title, destination, ordered page selection, and authored notes in memory. The existing journal preserves only an unconfirmed send. P87 covers published revisions and P97 keeps notes attached to the right page while the dialog is open; neither restores unpublished work after closing Mini.

> Add an explicit Save draft for a Browser research packet. Save only the title, authored notes, and ordered eligible public page references on this device, bound to the exact account, project, and base revision. Do not store captured page text, private page addresses, credentials, or unrelated Portal data. Reopening restores the draft only in its original scope and never publishes. Before sending, recheck the approved destination, current source selection, and base revision; if access is lost or the base changes, let the author copy the allowed local notes or discard the draft without silently moving it. Keep unconfirmed sends on the existing receipt path. In two isolated Browser profiles with a disposable Portal, verify restart recovery for the author only, no note drift after a page changes, refusal of stale submission, and one reviewed send after a lost reply without duplicating the revision or resurrecting the draft.

**Private storage slice:** The draft storage now binds account, workspace, human owner, destination project and exact base revision. It stores only authored text and ordered salted fingerprints for eligible pages, not their URLs or captured text. Changed or ambiguous pages cannot inherit a note, and a stale save or discard cannot replace newer work. The Browser dialog can explicitly save, find, restore, copy notes from, or remove the private draft without publishing. Restored pages require a fresh review and excerpts are off. Sending while the saved copy still exists is held until the author explicitly removes that copy, retaining current edits. Packaged restart and atomic saved-copy-to-send handoff remain open.

**Packaged storage restart checked:** The Browser package was installed into two disposable Mini profiles connected to the same test Portal. After the author host quit and restarted, the exact private draft came back with notes in the original order. The other profile did not find it, and a changed page did not inherit its old note. Saving and reading the draft added no project snapshot; recovering a separate send receipt did not consume the draft. This verifies headless app storage, not a native window. Atomic saved-copy-to-send handoff remains open.

**Send the saved draft directly:** For versioned Portal projects, the author can send a reviewed draft without first deleting the saved copy. Mini reserves the send and holds the exact draft without copying its notes into the send journal. It requires a fresh private save if the review differs, rechecks the current Portal author, and leaves the draft held if confirmation is lost. Receipt checking never re-sends; matching confirmation clears only that draft, and a missing receipt cannot forget a held draft. Older Portal paths do not silently fall back to separate destructive writes. Verified in the rendered dialog and the packaged headless storage/Portal rehearsal. Native desktop and package rollback during a pending draft remain outside this proof.

**Unposted send rehearsal:** When the original publication never reached Portal, the author restarted Mini and checked the exact saved request. Portal had no receipt. Browser did not resend, kept the original check and a newer private draft, and shared nothing with the other profile. An absent receipt does not unlock a held draft; Prompt 121 covers a safe way out.

## Prompt 112: Recover a Portal invite batch after a lost create reply

**Why now:** In `apps/portal/src/sections/Members.tsx`, a failed batch create response is treated as a failed invitation, even if Portal already issued it. The one-time link is only in the create reply. Retrying can create a second live invitation for the same intended teammate. This is separate from P5 invitee onboarding, P77 roster navigation, and P80 public Portal addresses.

> With a disposable Portal, discard the response after one recipient’s invitation is created during a batch. Let the originating admin check that exact operation and see which recipients are finished and which still need recovery, without storing or redisclosing raw invite codes. If the original code cannot be recovered, require an explicit replacement that atomically retires only the intended pending invitation. Do not retry confirmed recipients. Verify replay leaves one live invitation, another issuer or organization cannot recover the original operation, existing admin management stays unchanged, and racing replacement with enrollment cannot change access that was already granted. Verify one clean teammate can enroll with the final link into exactly the selected role and workspace. Cover the Portal API and UI and document it in the operator runbook.

**Portal API slice:** Create can now use one operation ID per reviewed recipient. Only the issuing admin can look up that operation, including after Portal restarts. Identical retries return current invite metadata without a code or link; changed details conflict, and accepted or revoked operations do not issue new codes. The ordinary invite list and revoke behavior are unchanged. Existing clients that omit the operation ID keep their previous behavior. The issuing admin can explicitly replace only the exact pending invite in one transaction, keeping the same recipient, access and expiry. Replay or lookup recovers metadata without the code. If the teammate already enrolled, there is no replacement or change to their access. In Members, a lost response can be checked per recipient without resending the batch. Explicitly replacing its confirmed pending invitation keeps successful recipients untouched. The open dialog holds one-time codes and replacement-reply state in memory only. Verified using the rendered dialog and a disposable Portal with a committed response dropped. P113 tracks resuming checks for original creates.

## Prompt 113: Resume an interrupted invitation batch after reopening Mini

**Why now:** P112 can check or replace a single pending invite in the open Members dialog, but its operation IDs and progress disappear when the dialog or Mini closes. Portal keeps the exact receipt. A restart should not make the administrator guess which recipients were processed.

> In Members, add an explicit way to resume checking an unfinished invitation batch after reopening Mini. Keep the minimum device-local operation references, scoped to the exact Portal account, organization and issuing human. Never store one-time codes, links, or the optional invitation message. Recheck each exact receipt as the same admin and separate confirmed, uncertain and not-attempted entries. Do not send or replace anything on reopen, adopt another issuer's batch, or create a fresh invitation from a missing receipt. Give the admin an explicit way to remove the saved batch without revoking any invitation. Prove with two admins and an actual restart in a disposable profile: a completed recipient is not retried, a committed invite with a lost reply can be recognized without its code, an unattempted recipient stays unattempted, and neither another account nor an older unsupported Portal exposes or replays the batch.

**Private journal slice:** Mini can keep only scoped operation IDs and whether each was planned, uncertain or confirmed. It records uncertainty before any explicit create, so two views cannot reserve the same operation and a crash cannot make it safe to resend automatically. Members can now resume the batch after the dialog closes, check individual original create receipts without resending, and forget the saved references without changing Portal. Rendered reopen also passed using two disposable profiles and a clean headless Mini host restart with the exact bundled Portal package. Another admin could not see the saved batch, and checking it did not resend or expose any code. Native window verification and replacement-reply recovery across close remain open.

**Replacement reply across restart:** An issuer checking a saved recipient follows the exact replacement linked to the revoked original, without another send or showing a code. A plain revoke is still shown as revoked; an unverified or mismatched chain is not treated as confirmed. The packaged Portal test dropped a committed replacement response before restarting Mini, then confirmed one live replacement, no replay, and no access from the other administrator. The original saved batch keeps only operation references. Native window verification remains open.

## Prompt 114: Recover interrupted work from one private Mini view

**Why now:** P110 proves the Agent sender can recover an exact receipt after a host restart, but its journal is keyed to the original assignment revision. Opening Plan with Agent from Team Board reads the current revision, and sending moved the card to Review. The old plan can therefore be hard to find if its original pane was closed. Browser packets, Portal invites, Canvas chat and service requests already have separate recovery actions (P111, P113, P95 and P88). None makes outstanding confirmations discoverable across Mini. This is a proposed private Home/Resume experience, not a new shared inbox.

> Add a private **Needs a check** view in Mini that gets a signed-in person back to the exact pending action without asking them to remember its original pane. Start with the Agent-to-Team Board plan send and a saved Browser packet send. Let each app register a bounded link to its own existing receipt; the host must not read private app journals or grant another app access to them. Keep only account, person, workspace, app, action kind, age and a scoped opaque reference needed to reopen the source. Do not copy notes, prompts, report text, URLs, member addresses or tokens into the view, shared state, or notifications. Opening Home, reconnecting and switching workspaces must not run a model, post, resend, approve, or change a shared record. A person explicitly opens the original app's **Check** screen, which rechecks current access and the exact original identity before reading the receipt. Distinguish pending, confirmed, inaccessible, offline and unsupported app version; a missing receipt alone is not authorization to send again. Hide private entries on account changes and mark closed entries only from the originating app's exact confirmation or an explicit local dismissal. Older or uninstalled apps must fail closed without losing eligible local references. No production deployment in the rehearsal.

**Acceptance:** In two disposable profiles on a local Portal, drop successful Agent and Browser confirmations, close both source panes, let a teammate change the Agent card's revision, and restart the author. Starting at Home, the author can reopen the two original checks, recover one Agent send and one packet without another write or model call, and still find a newer unsent draft. A teammate and another account on the same device see neither entry. A denied or offline receipt never triggers a second send. Add Portal invitation batches only after those two flows prove the scope and version contract.

**Agent-only first slice:** Open Agent send checks from Agent's command palette to find newly tracked plan sends in the current signed-in workspace and project. The private index stays in Agent, keeps no plan text or instructions, and reveals no entries to another account or person. Finding a send after restarting does not require the original pane. Check Agent send is read-only; an unconfirmed check keeps its entry, and an exact confirmation removes only that local entry. A two-profile test with the installed Agent package and local Portal checked a dropped response, a malformed receipt followed by exact confirmation, and focus placement after the last row cleared. No repeat or model rerun. The original pane can still recover older sends not listed here. Browser, the shared Home view, finer error states and native verification remain open.

**Browser-only second slice:** Open Packet send checks from the Browser menu to find a held saved-draft send without opening the composer. Checks are scoped to the original author and workspace. An older send without a private author-bound hold is not listed. Opening the dialog only finds the local check; the explicit lookup cannot send. A missing receipt leaves the check available, and exact confirmation removes only its original hold and leaves newer private notes. In a disposable installed Browser and local Portal test, the author found the send after a real headless host restart, the teammate found none, and one version reached the destination. A rendered test covered missing confirmation, preserving newer notes, and focus placement. The shared Home view and mixed Agent/Browser scenario are still open.

**Home navigation:** In a Portal workspace, Dashboard now has a Needs a check section with two links into the original apps. Home does not read journals, show pending counts or check receipts on load. Browser has a separate check-only pane that does not start regular browsing; each app still checks its own receipt and permissions. This uses the existing Dashboard view-opening permission. An unavailable app or older version with no exact check pane is reported instead of opening its main view. Rendered Dashboard tests and a pinned installed-app host rehearsal verified the exact destinations, clean failure for a missing view, and unchanged Portal snapshots. The combined private pending list, mixed-state restart journey and native navigation remain open.

**Mixed-state restart test:** One author held both an Agent send and a saved Browser packet in the same disposable host profile. After a clean restart, checking Browser read one exact Portal receipt, preserved the newer unsent notes, and left the Agent check untouched until its own explicit check. The teammate saw neither private entry and still saw one shared packet revision. The installed app tokens and real local Portal were used with one scripted Agent call; no republish or second model call. This proves the two app-owned flows coexist, not that Home aggregates them. Native navigation, same-device account switching in this combined run, and the Home pending list remain open.

**Browser project scope:** The standalone packet-check pane follows its opened project. It hides pending sends from a different project in the same workspace, and switching projects while a reply is in flight does not apply that stale reply. The Browser menu remains a workspace-wide recovery path. A rendered test failed on the previous behavior; it now passes, and a packaged Browser/local Portal run verified the held send stayed intact in Orion and could be checked in Atlas after restart. This is not yet a combined Dashboard list or a native navigation test.

**Exact Dashboard navigation:** Dashboard opens an app check only in the project and installation it was requested for. A late open after switching projects or receiving a different app build is ignored, not redirected to the app home. Older Mini hosts reject the new shortcut without opening a fallback. The installed Dashboard token and two local event streams proved the exact requests reached only the shell; shell tests proved stale scope and package refusal, and existing packet recovery still passed. The combined private pending list and native window testing are still open.

**Browser status foundation:** The trusted Browser can record whether a saved packet send needs a check in the same local transaction as its hold. A permitted Dashboard can read only that status for the exact signed-in project, not the journal or receipt. A real packaged restart verified pending before the explicit check, cleared afterward, no status for a sibling project or another account in the same profile, and rejection for an unrelated app. Missing or older data is not reported as clear. Dashboard does not display this status yet, and Agent aggregation remains open.

**Browser status on Dashboard:** Needs a check can now tell you when a saved Browser packet needs checking in the open Portal project. It refreshes when Dashboard becomes visible, when its context changes, or on request. It only reads the private status; opening Browser and checking the exact receipt are separate actions. Unknown, unavailable and unsupported are not reported as empty. Tests verified parked behavior, stale responses, and the packaged host status and routing. Agent still has its shortcut, not an aggregated status.

**Agent send reservation:** On hosts with atomic storage, Agent saves its private send hold and its discovery entry together before sending a plan for review. A full list does not silently drop the new check, and a conflict leaves both records unchanged until Agent can reserve them together. A packaged local test exercised capacity, an actual storage conflict, and recovery of the one committed send after restart. If the host explicitly lacks the operation, the original-pane recovery path remains; an uncertain storage reply never switches to that path to send. Agent status on Dashboard is still open.

**Agent status foundation:** Current Agent packages record a private pending status in the same transaction as a discoverable plan send. The status is visible only to permitted Dashboard in that exact signed-in project. Clearing the last tracked check leaves older, untracked sends unknown rather than claiming all clear. A packaged restart test read both app statuses before either source pane opened, verified the teammate saw neither, and showed Browser settling without clearing Agent. Dashboard does not display Agent status yet.

**Combined Dashboard statuses:** Needs a check now shows scoped Browser and Agent status together. Each status loads independently while Dashboard is visible. One refresh updates both; a missing Agent capability on an older host does not suppress Browser, and untracked older Agent sends are not labeled clear. The current local restart rehearsal verified Browser confirmation preserves newer notes and leaves Agent pending. Dashboard still opens the exact owning pane only on an explicit click; this is a pair of app-level statuses, not a list of private items. Native window behavior remains unverified.

**Switch accounts on the same Mini:** A local Portal and the installed Agent, Browser and Dashboard packages held two pending checks for one author. Switching to the reviewer in the same headless Mini hid both checks and refused both navigation requests left over from the author. Switching back showed both original checks; the author then checked each separately without repeating the model call or sending again. This is a repeatable profile rehearsal, not a native window test.

**Invitation checks pane:** Portal now declares a separate check-only pane for the connected organization's issuing admin. Opening it verifies the exact account and organization without opening Members or loading the invitation composer. Opening a saved batch lists phases only; checking an exact recipient is explicit and uses the original receipt. The two-admin disposable Portal rehearsal used the installed Portal package after a Mini host restart: the issuing admin recovered the interrupted batch and exact replacement, the second admin found none, untouched recipients stayed untouched and no code or resend appeared. Dashboard navigation and native-window verification are still open.

**Dashboard invitation shortcut:** In a connected organisation workspace, **Dashboard → Needs a check → Open invitation checks** opens only Portal's dedicated pane. Dashboard does not query or display batch status, and a missing app or pane never opens Portal Home. Rendered Dashboard tests covered a late reply after switching organisations. A disposable host with pinned Dashboard and Portal packages verified the exact workspace and pane, no fallback when Portal was missing, and refusal of stale context. In the subsequent two-admin restart check, only the issuer recovered the batch; opening the pane did not change it. Native desktop verification remains open.

## Prompt 115: Re-review a blocked cross-team test job against a new goal

**Why now:** P67 lets a portfolio owner share a new proposal and a receiving team acknowledge it. P107 can re-review a blocked synthetic dispatch against new pool limits, but it still uses the original goal reference. In the disposable test, proposal revision 2 made a job queued under revision 1 ineligible. The receiving lead could still inspect the original receipt, but requesting a fresh review could not use the new acknowledgement. This is a missing recovery path, not permission to update a real Agent run.

> Let the receiving lead deliberately select the current acknowledged goal review for the same portfolio, work order and receiving workspace, then preview how it would replace the review on this exact never-claimed test job. The preview must make the old and selected goal revisions distinct, with the pool, numerical fixture and receiving side unchanged. Confirmation records a new immutable binding and keeps the same job held; it does not apply the goal, release the job, renew permissions or modify prior admission/review receipts. Only a separate release can return it to the queue. Recheck the exact replacement before confirming, releasing and claiming; if a newer goal supersedes it, block rather than removing the goal reference or retrying. Preserve a private original-operation receipt after a lost reply. Do not disclose goal text beyond the existing reviewed team scope, or job identifiers, policy terms or runner credentials to the requesting team. Start from P67's existing goal decisions and P107's exact dispatch and hold controls. Use disposable accounts, a fixed numeric fixture and a local runner only; no provider, shell action, public network or deployment.

**Acceptance:** Queue one acknowledged goal-bound fixture and an unrelated same-title fixture. Supersede the goal, keep the stale job unclaimable, and let the unrelated work continue. Reject a not-yet-acknowledged, superseded or wrong-order replacement. Share and acknowledge the correct revision, confirm a fresh binding for the original job without releasing it, simulate a lost reply and reopen the exact receipt. Release separately; a separately authorized fixture runner claims only the current binding. The old job ID, input and receipt history remain intact. An already claimed job cannot be rebound or interrupted.

**First slice in source:** Portal now names the obsolete acknowledgement in the receiving lead's review controls and points to Goal reviews while leaving the test job blocked. A real disposable Portal verified revision 2 blocks the original dispatch, the shared timeline remains scoped, and the old admission receipt is unchanged. The rendered panel offers no confirmation for that obsolete review. Selecting and confirming a replacement goal are still open.

**Replacement goal preview API:** The receiving lead can preview a newer acknowledged goal review for the same portfolio, requesting workspace, receiving workspace and exact blocked fixture. Portal preserves the same dispatch, pool and numerical input. It rejects an older, unacknowledged, unrelated or newly superseded review. Preview does not touch the job or the old receipt, and its result cannot be confirmed through the existing pool-only review endpoint. A local Portal test passed; Portal selection, replacement confirmation and separate release remain open.

**Replacement goal confirmation API:** The receiving lead can now confirm an exact replacement through its own endpoint. Portal records the new reviewed goal for the same job and leaves that job held. Identical retries return the private receipt; the older route cannot replay it. A newer goal invalidates an earlier release preview, and a later pool-only review keeps the latest goal. A disposable Portal restart verified both replacement receipts, the original admission, and that the still-current job is eligible for a separate release review. The Portal app selector and confirmation controls are not connected yet.

**Current goal choice API:** The receiving lead can request the one current acknowledged replacement preview for the same job without typing a goal ID or searching other teams. Portal returns no preview until that exact successor is shared and acknowledged; requesting teammates cannot access this route. This read does not release the job or record a new review. The Portal app controls still need wiring.

**Portal review controls:** When the prior goal becomes stale, the receiving lead can find the current acknowledged replacement without entering an ID. The preview names both goal revisions and confirms only a new review; the job stays held. After a lost confirmation, reopening checks the saved request and the exact selected goal without sending again. Older servers and unmatched receipts never enable a release. The rendered regression and full local Portal UI suite passed. The follow-up local two-profile rehearsal is recorded below.

**Claim-time runner proof:** A separate numeric test runner skipped a released job when a newer goal was acknowledged before claim, and finished the unrelated same-title job. Confirming the fresh review still left the original job held. Only after a new explicit release did the runner claim the original job and input, once. A newer goal did not interrupt that claim. Original review and release receipts survived a disposable Portal restart. Five real Portal fixture tests passed in the isolated copy and local source.

**Two-profile Portal rehearsal:** A real local Portal and two separate headless Mini profiles with the installed Portal package verified the rendered replacement review. The receiving lead saw both revisions, lost the committed confirmation, restarted Mini and checked one exact receipt without repeating the confirmation. The requester saw Held without the private goal or controls. A distinct numeric runner could not claim until release, then ran the original job once. The test uses rendered UI and real app tokens and storage, not a native window or a live deployment.

## Prompt 116: Let authors recover their private ideas after a workshop vote closes

**Why now:** In P44’s two-person headless rehearsal, the facilitator opened and closed voting while an author’s Mini was away. When the author restarted, Canvas counted one unshared private idea but showed only **Discard**. The exact draft was still on disk, yet the author could not read it. P44 covers workshop stages and shared results; P81 covers frame comments and replies. This is the private recovery path for workshop ideas that intentionally never reached the vote.

> In the original Canvas workshop, let only the signed-in author read and copy their own unshared ideas after voting closes or the decision is published. Scope the view to the existing author, workspace and workshop; leave drafts on the device. Explain that the frozen result excluded them. Keep explicit local discard, but do not reveal, submit, publish, import or rerun anything. Do not add a general journal reader or give a facilitator access to another person's draft. Preserve the existing behavior while voting is still open.

**Acceptance:** With two disposable Mini profiles on a local Portal, keep an idea private, close the author's UI, let the facilitator advance, then restart the author. If the vote is still open, the same idea reaches the workshop once as before. If voting has closed, the author finds the original selectable text and it sends zero writes; the facilitator never sees the draft and the frozen result is unchanged. The private view must not overwrite the author’s other drafts. Reopening a native window and recovering older workshops after a new one replaces the active session are separate follow-ups.

**Source status:** The original workshop shows the author's unshared text in labeled read-only fields after voting closes. A two-profile local Portal rehearsal found no extra writes or draft visibility for the facilitator; the open-vote path still shared the original idea exactly once after restart. The same test checks that the facilitator's frozen result was unchanged. Native window and prior-workshop discovery are not covered.

**Pending idea recovery:** A local idea can return from Mini's collaboration queue before Portal stores it. Canvas now keeps the author's copy when that happens and clears it only for the exact numbered idea, not a different entry or a generic conflict. Rechecking does not submit another idea while that delivery is uncertain. If voting closes without it, the author can still read the copy and Canvas distinguishes an unconfirmed delivery from inclusion in the frozen result. The local two-profile test held the original offline, and the standard open/closed restart cases still passed.

## Prompt 117: Find pending playbook checks without reopening the original run

**Why now:** Prompt 102 recovers a playbook publication from its project library, and Prompt 66 recovers a fixture-action result from the exact playbook revision. Dashboard's **Needs a check** only covers Agent-to-Team Board plan sends and Browser packets today. A teammate who has closed the action view may not remember which revision needs checking. This extends Prompt 114's discovery pattern to Playbooks; it does not replace either receipt flow.

> Give the current project one private **Playbook checks** view in Agent for a pending publication or approved fixture read. Show a coarse status on Dashboard without exposing the title, result, input, recipient, or local journal to the host or another teammate. Open the exact owning check only on a click, using the signed-in account, workspace, project and recorded revision. Merely reopening Mini or loading the list must not check Portal, publish, or run an action. Keep publication and fixture results independent: confirming one must not clear the other. Use the existing read-only exact receipt lookups; never turn an unknown outcome into another send or run. Older app or host versions should say the status is unavailable rather than claiming there are no pending checks.

**Acceptance:** On a disposable Portal, let one approved fixture read and one explicit playbook publication complete but lose their replies. After a clean restart, the author's Dashboard can lead them to the exact checks; an independent teammate and a different project see no private status. Confirm each separately and verify one publication, one recorded fixture read, no repeated writes, and no live provider or external tool execution.

**Agent Playbooks slice:** The project’s Playbooks page shows saved action checks alongside its existing publication check. Listing them does not query either receipt. An explicit action check loads the pinned revision and verifies the original attempt without offering to rerun it. In a local installed-app test, clearing a confirmed publication left an unconfirmed action visible; after Portal could confirm the action, its exact result cleared that check without another run or publication. The Dashboard status and link are not wired yet.

**Dashboard shortcut:** In a signed-in Portal project, **Dashboard → Needs a check → Open Playbook checks** now opens the dedicated read-only Agent pane. Opening it does not perform a publication or action lookup. The local installed-package rehearsal verified the exact pane and project; an older Agent without the pane returned unavailable rather than opening another view. Dashboard’s pending-status indicator is still open.

**Dashboard pending status:** **Needs a check** now shows one neutral Playbook status when a saved publication or action check is pending in the current Portal project. It reads only a private status, not titles, receipts or results. The current installed local rehearsal verified that the indicator stays pending after confirming the publication while the action remains unresolved. A separate exact action confirmation removes that pending indication without a new send or run. An older host can keep the shortcut even when status is unavailable. Unknown is never presented as “all clear.” Native desktop and live rollout are not part of this proof.

## Prompt 118: Recover private Canvas ideas from an earlier workshop

**Why now:** Prompt 116 recovers local drafts while the original workshop is still the one shown. In a two-person rendered rehearsal, the author closed Canvas with an unshared draft. The facilitator published and started another workshop. On reopening, the exact draft was still on the author's device, but the Workshop panel only looked up the new session.

> Give the signed-in author one read-only way to find and copy their earlier workshop drafts from the current Canvas room. Reuse the existing device-local, author-bound draft records. Scope discovery to the exact account, workspace or project, workshop session and author. Do not load another author's draft body or mix in current workshop drafts or old anonymous records. The list must not submit, retry, share, or publish anything. A local copy does not prove an idea was included in a frozen result. Keep the current workshop and its reveal flow unchanged.

**Acceptance:** On disposable profiles, save an idea privately, close the author's panel, publish the old workshop and start a new one. Reopen the author, confirm the original text can be copied, and confirm the other teammate, a different account on the same device, and an unrelated room cannot see it. The active workshop, shared ideas, votes and decision must not change. Verify that switching scope during lookup hides the earlier result and that many saved workshops remain navigable.

**Source status:** Canvas Workshop now offers **View earlier drafts** with read-only text and pages for more workshops. An installed headless Canvas and disposable Portal verified that the author could read the original draft after restarting, even after the facilitator published and started a new workshop. The facilitator could not see it and recovery posted nothing. Rendered tests covered another author on the same device, another workspace, a late lookup after identity changed, and navigation between pages. No native desktop test or deployment.

## Prompt 119: Recover a Shared compute submission without queuing it twice

**Why now:** The direct **Shared compute** form sends a single queue request, then refreshes the list if it gets an error. That list cannot tell which same-input job, if any, came from that click. The direct Portal endpoint accepts only the kind and input and gives each accepted request a fresh job ID. Prompt 107 already recovers an exact *work-order* dispatch; this is the ordinary Shared compute form from Prompt 53, with no work order attached.

> Let the submitting teammate check whether Portal admitted the exact job after a lost reply or after reopening Mini. Bind one submission ID to the original account, organization, pool, submitter, kind, and reviewed input fingerprint. Record admission and its minimal private receipt together. Check the receipt without enqueuing, starting, or cancelling anything. Distinguish confirmed admission from a job’s later outcome and from an unresolved or expired check. Never match by title, values, or recency. Do not quietly retry an uncertain submission or switch pools. If Portal cannot support exact recovery, explain that without treating the job as unsubmitted. Use existing bounded admission rules and keep receipt retention bounded.

**Acceptance:** With two fixture teams and numeric-only jobs, drop the reply after Portal commits, restart/reopen, then recover exactly one admitted job without another write or consuming another queue slot. Test a drop before admission, duplicate confirmation of one reviewed request, two deliberately separate jobs with identical inputs, changed input with the old submission ID, a second account and a revoked grant, and an older Portal that cannot verify receipt state. The receipt exposes no raw input, unrelated teammate’s jobs, runner ID, or result. Start with disposable loopback Portal and synthetic data. No live providers, personal hosts, or deployment.

**First server slice:** Portal can admit a numeric job and store its private receipt together. Checking the exact submission is read-only and confirms admission, not completion. A disposable Portal recovered one job after two competing confirmations and a restart; another pool or submitter cannot recover its receipt. Changed input cannot replace it, and two deliberate submissions with identical values remain separate. The ordinary jobs API is unchanged. The Shared compute screen does not use the new receipt yet.

**Shared compute recovery:** The numeric form saves only an exact submission ID in the original Mini workspace before sending. After a lost reply, reopen Shared compute under the same account and workspace and choose **Check saved submission**. It reads the exact receipt without queuing another job. An older Portal requires a separate explicit submit without a receipt. The rendered rehearsal against a disposable Portal lost a committed reply, switched accounts and reopened, then recovered one queued job. It substitutes the app storage in the rendered test; packaged Mini storage across a host restart and a safe path for a reply lost before admission remain open.

**Exact retry when admission is unconfirmed:** New pending receipts keep a fingerprint, not the original numbers. Check the saved submission, re-enter the same numbers and summary, and choose **Review original submission**. A separate **Retry exact submission** checks the latest receipt again and reuses the original ID within the original admission window. The real Portal rehearsal dropped the first request before delivery, refused changed input, then dropped the reply after the confirmed retry committed. Checking it found one job, not two. Earlier local markers remain check-only. Actual Mini host storage across restart has not yet been verified in this flow.

**Headless Mini restart rehearsal:** An installed Portal app used the real Mini workspace storage and Portal connection. After an admitted reply was dropped, Mini restarted with the same profile. A second account on that profile did not see the submitter's pending check. The original account recovered the exact job with no further submission, cleared its pending check, and Portal still had one queued job. The current source component was rendered headlessly, not in a native window.

**Close an unadmitted submission on Portal:** Once its retry window has ended, the original submitter can record a terminal closure while the receipt window is still open. Portal serializes closure and admission: an already-admitted job is left alone, and a closed ID cannot admit a job. The test verifies closure across restart and an earlier fixture clock; the close action records no job and does not cancel anything. The Shared compute screen does not offer this action yet.

**Close from Shared compute:** When Portal confirms that the retry window ended and the submission can be closed, Shared compute offers **Review closing submission** and a separate confirmation. If the close reply is lost, Check saved submission uses an exact read and only clears the matching terminal receipt. In the disposable Portal rehearsal, a mismatched close receipt did not clear the pending check, the correct receipt did, and no job was queued. An already-admitted job is never cancelled.

## Prompt 120: Resume the same Browser walkthrough safely after reopening Mini

**Why now:** Prompt 41 supports leaving, pausing and rejoining within an open Browser session. The active walkthrough in Browser is kept in memory, so after restarting Mini a teammate needs to find and paste the invite again. General workspace restoration is not proof that the walkthrough is still live or that the teammate can still follow it.

> Let someone return to one walkthrough from their original project after restarting Mini or reopening Browser. Save only the minimum local reference to the exact account, workspace/project, room, role and person. On reopen show a quiet **Check walkthrough** action, not a background join, navigation, presence announcement, or publication. Verify fresh room state and current eligibility before offering **Resume**. Distinguish an ended room, an invitation that no longer applies, a presenter who is away, and an unverified check. Start with followers; then let the original presenter deliberately reopen the same room without resetting its guests or step numbering, automatically publishing, or ending a newer room. A resumed teammate starts paused and only follows the latest published step when they choose to. Let them forget the local reference without ending the room for others. Do not persist page addresses, highlights, cookies, tab contents, or permissions in the local reference; bound its retention.

**Acceptance:** Use two disposable profiles and a local fixture site. Restart the follower while the presenter advances twice; show no navigation before they choose to follow, then open only the latest step. Verify the same device with another account, a different project, an ended or revoked room, presenter away/returns, no connectivity followed by a successful check, and a same-title second room. Then restart the presenter and resume the exact first room without changing its audience or replaying any step. Check that an ordinary leave or forgotten reference never ends the room for other people. Report independently what is verified in headless Mini and what still needs a native window.

**First follower slice:** An invited teammate can choose **Remember walkthrough**. The saved reference is available for 24 hours in the same Browser account, person and project. Reopening the dialog reads local storage only; **Check saved walkthrough** makes a fresh, read-only room request without joining, sending presence, or opening a page. **Forget saved walkthrough** only clears the local reference. Rendered tests verify account/project switches, a replaced room instance, and no automatic join. Explicit paused resume, a real Portal rehearsal and presenter recovery remain open.

**Paused follower resume:** After an explicit saved check confirms the invitation, choose **Resume paused**. Browser checks the exact invitation again and verifies the connected room before activating. It opens no page or highlight until **Rejoin presenter** is chosen; then only the latest published step is opened. Rendered tests cover revocation before resume and an end that arrives while joining. A real Portal restart rehearsal and presenter recovery remain separate.

**Headless follower restart rehearsal:** Two synthetic teammates used separate Mini profiles and a disposable Portal. The follower saved the walkthrough and restarted Mini; the active account, project and exact saved reference survived. The presenter shared two newer pages. Opening the dialog made no room request, Check made exactly one read, and Resume reported exploring without opening a page or publishing a shared step. Rejoin opened only the latest address and highlight. A repeatable opt-in test is in `tools/e2e/browser-walkthrough-reopen.py`. It renders current Browser source against real installed-app storage, host processes and Portal, with simulated tab navigation. A Portal server restart, native window behavior and presenter recovery are not covered by this test.

**Presenter check:** The presenter can choose **Remember as presenter** in an active, confirmed project walkthrough. The private 24-hour marker is separate from the follower marker and carries no title, page or selection. Reopening the dialog does not check Portal automatically. **Check saved presentation** reads the original room once and reports active, ended or unverified without joining or replaying anything. **Forget saved presentation** only clears the reference. Rendered tests cover wrong project/person, read-only access, room replacement and End. This does not resume presenting; a presenter restart rehearsal against Portal and safe writable resume remain open.

**Headless presenter restart rehearsal:** The presenter saved a live room through Browser, restarted the same Mini profile, and checked the saved presentation. Opening the dialog made no room request. The explicit check made one scoped read and neither joined nor changed the room; a separate teammate read back the same guests and shared step. After the presenter deliberately ended the room, the saved check reported End without another write or room open. The repeatable runner now covers both roles. It uses current rendered Browser source, an installed test package for storage, disposable Mini host processes and a real local Portal. Writable presenter resume and native-window testing remain open.

**Presenter-resume safety groundwork:** A read-only SDK check can distinguish locally queued writes, an unfinished restore, and an unverified workspace or snapshot epoch. It reads storage keys and restore markers without opening a room, acquiring a queue lease, or consuming drafts. Tests also show that an ordinary room open still drains its existing queue as designed. This is an advisory prerequisite, not a new Resume action or permission to publish. Writable presenter resume still needs a no-replay attachment path and protection against stale concurrent presenters.

**Staged room check:** The SDK can verify an existing room with one scoped read, check the caller's expected room instance, and inspect local recovery before constructing any room handle. It sends no presence or background writes. Tests cover pending work, wrong or ended room instances, offline lookup, and a role change or restore during the check. A positive result is a snapshot, not permission to resume or publish. Writable attachment remains open.

**Verified room preview:** An opt-in read-only room can now read the exact accepted Portal snapshot without using normal room recovery. It sends no presence or writes, refuses unresolved local work, and invalidates after a restore or scope change. The disposable Portal restart rehearsal opened and closed this preview with one read and left the shared step unchanged. This is not a writable presenter session; explicit presenter commands still need a fence against a concurrent End or a second presenter window.

**Guarded presenter End:** A dedicated Browser-only project route checks the original presenter, active room instance, Portal run and exact shared revision in one transaction before End. Two sessions for the same presenter can confirm the same snapshot only once. A newer step, wrong instance, prior Portal run or another person does not end the room. The guest list and last step are untouched. A host forwards the original request only for Browser; an older Portal cannot downgrade it to an unguarded write. No presenter control uses this route yet.

**End a saved presentation:** The original presenter can choose **Check saved presentation → Review ending presentation → Confirm end presentation** without opening a room. Browser rechecks the exact saved reference, Portal run, revision and write access before sending one guarded End. If the reviewed state changes, it asks for a new check rather than ending. After a lost reply, it checks the same room without retrying the action. A local headless Mini/Portal rehearsal committed one End, dropped the reply, and read back the ended room without changing the guests or last page. Older Portals without the fence remain check-only. Resuming to share pages or manage guests and native-window testing are still open.

**Guarded presenter Share:** The Portal now offers a dedicated Browser project command that checks the original presenter, active room, Portal run and reviewed revision before publishing a reviewed page. Portal assigns the next step number and rejects a second window holding the same revision, a late share after End, and addresses containing known credential fields. Synthetic teammates verified that exactly one competing page became the next step and the guest list stayed unchanged. The host forwards the command only for Browser. The saved presenter controls do not use this route yet.

**Share from a saved presentation:** The original presenter can check the saved presentation, choose **Review sharing current page**, and confirm the exact shown address, title and optional selection. Browser does not read a private tab, removes known credential fields, and rejects a changed tab visit even at the same address. It rechecks the room revision and Portal run before one Share request. A missing receipt is reported as unconfirmed without retrying. In a local two-profile headless restart rehearsal, one reviewed page became the next numbered step and the guest list was unchanged. The separate End flow still works. Managing guests and native-window testing remain open.

**Remove one guest from a saved presentation:** After a fresh presenter check, **Manage invited guests** lets the presenter review and confirm one exact teammate. Same-name guests are distinguished by ID. Portal verifies the original presenter, room instance and revision, then removes only the chosen guest, without changing project membership, the last shared page or the other guests. A lost reply triggers an exact read, not a second removal. Verified through a disposable Portal and headless Mini restart. Inviting a new guest from this panel and native testing remain open.

**Invite an existing teammate from a saved presentation:** The presenter can use **Manage invited guests → Find teammate**, review one exact person and confirm. The search reads only the current workspace/project's eligible members and returns IDs and display names, not email addresses. Portal checks current eligibility and the original presentation/revision on invite, preserves the guest list and last page, and sends no external message. A disposable two-profile Mini restart rehearsal searched without mutation, added one guest and read back the list after losing the confirmation without sending the invite twice. Live presenter presence and native-window verification remain open.

**Recovery guard for saved presenter actions:** Browser checks local recovery before offering Share, guest changes or End, and checks again before sending a confirmed action. Pending changes, a possible unfinished restore, or an unverified Portal epoch leave the saved presentation read-only. The check does not open the room, replay or clear a queue. In a real headless restart test, a synthetic pending entry stayed intact and the Portal room did not change; once the fixture cleared it, the normal saved actions passed.

**Guarded presenter presence on Portal:** An explicit Browser-only project request can announce or withdraw the original presenter's temporary presence after checking the exact room, Portal run, start and shared revision. It sends no page, selection or guest data and does not change or replay the room. A separate teammate saw only the live arrival and departure; stale and ended rooms were refused without a signal. The saved presenter panel does not send this signal yet.

**Show that the presenter is back:** After **Check saved presentation**, the original presenter can choose **Show I’m here**. While this panel is open and connected, Browser refreshes only the presence signal, using the exact room and current revision each time. **Show I’m away** clears that signal, not the room. Pending local changes, a mismatched scope or an unverified connection stop the signal and require a fresh check. Neither action opens a tab, replays edits, publishes a page or changes the guest list. A headless restart verified both controls against a real Portal and an independent teammate’s unchanged room. Native window behavior is still unverified.

**Follower verification:** A separate installed Browser profile received the original presenter’s actual live Portal arrival and departure after the presenter reopened Mini. The guest’s Browser tracked both presence changes but stayed paused with no navigation. The later explicit Rejoin still opened only the latest shared step. Starting or joining another room now stops the saved presenter heartbeat before the new room opens. These are headless checks; native windows are separate.

## Prompt 121: Close an unconfirmed Browser packet send without losing the private draft

**Why now:** Prompt 111 keeps an unconfirmed send and any newer private notes safe, including across restart. If the original send never reached Portal, its exact lookup stays unconfirmed and Mini cannot release the hold. A missing receipt could also mean delay or lost access. The saved check deliberately does not store the reviewed payload, so a client-side Retry could send different content.

> Give the original author a reviewed way to close an unrecorded packet submission after a bounded confirmation window. Portal must reconcile the exact account, project, packet, base revision and submission ID with the same transaction boundary as publication. If publication won, return its existing receipt and leave the packet untouched. If closure won, record a terminal outcome that refuses late publication for that submission. Never infer closure from a missing receipt, offline Portal, or lost access. Browser clears only the matching hold on confirmed closure, preserves newer private notes, and requires a fresh review to send again. Older Portals remain check-only.

**Acceptance:** In two disposable Mini profiles on a loopback Portal, test a never-delivered send, a committed send with a lost reply, a delayed send racing closure, and a wrong project or account. Restart Portal and Mini before checking closure; prove the recipient sees zero or exactly one original revision according to the winning outcome. Preserve newer private edits, recover a lost closure reply with a read, and require a fresh explicit review before any later packet is shared. No native or live deployment in this slice.

**Portal reservation slice:** The new reservation route records the author, exact project, packet, reviewed base and a short server-issued deadline, not the packet text. The issued identifier is deliberately invalid on old Portals, so rollback cannot silently process it as a legacy send. Publication requires the matching live reservation and commits the revision and its receipt together; the receipt can still be recovered after the reservation is consumed. Disposable Portal tests cover restart, expired and unissued reservations, wrong authors and destinations, and one exact saved revision. Browser is not wired to reservations yet. Terminal closure, closure-receipt recovery and the race against publication are still open; legacy saved sends remain check-only.

**Portal closure and recovery:** The author can now explicitly close an exact managed reservation once Portal's confirmation window has elapsed. Portal records a private terminal receipt; checking it after losing the reply is read-only. A submitted packet that already won publication returns its existing receipt unchanged. A late send cannot publish a closed reservation, even when the clock is earlier than its original deadline. Local HTTP tests exercised two author sessions, independent recipient access, late delivery, wrong scope, and Portal restart. Browser controls, local draft release, backup restoration and a mixed-binary rollout remain unverified.

**Browser contract:** Portal advertises closure support separately from ordinary packet revisions. Browser's reservation and outcome helpers validate the exact project, packet, base and managed submission ID, and reject missing receipts and mixed response states rather than treating them as closure. Real Portal HTTP tests verify the version advertisement and identifiers. Browser tests verify a read does not send and an unsupported or missing outcome cannot fall back. The send and recovery controls still use the existing flow; they do not create managed reservations yet.

**Browser recovery controls:** For a managed saved check on a compatible Portal, **Review closing send** explains what closing does before a separate confirmation. The app rechecks the original owner and exact hold before requesting it. After a lost confirmation, **Check packet send** recovers the terminal receipt without sending or retrying, and keeps the newer private draft. Rendered tests cover old Portal support, a wrong receipt and reopening the check. Regular sends do not yet create managed reservations; an installed Browser and Portal rehearsal remains open.

**Installed-app closure rehearsal:** A disposable Portal and two headless Mini profiles used the current Browser package's guarded storage. The author prepared a managed send, saved newer private notes, and Portal recorded closure after the fixture deadline. After the closure reply was withheld and Mini restarted, an exact read cleared the hold without republishing or exposing notes to the teammate. A separately reviewed packet that published first kept its one original revision and receipt. The opt-in rehearsal runs with `--managed-packet-closure`. It uses app-owned Browser logic and installed package storage, not native UI. The composer does not create these reservations yet.

**Recover a lost preparation reply:** Portal can now bind the caller's private preparation key to the original author, project, packet and base revision. The server still issues the submission ID and deadline. The author can look up the exact open reservation after restart without publishing or allocating again. Within the retained receipt window an exact repeat returns the original reservation; a changed binding or settled preparation cannot start another. A real two-session Portal test checked wrong scope and author, one stored reservation, no recipient share from checking, then one separately submitted revision. Browser still needs to save the prepare identity before sending the request and provide the read-only recovery path.

**Private Browser preparation journal:** Browser can persist just the exact preparation identity and salted draft fingerprint before a Portal request. The named preparation lookup is read-only and validates the same original key and scope. Moving from a preparation to a pending send is a single guarded storage update; changed notes, discarded markers and late replies cannot start a send. The test suite verifies that newer drafts survive and another author cannot take over the check. The composer still needs to wire the prepare/check controls and initiate this flow.

**Composer preparation and send:** On a Portal advertising recoverable preparation, a matching saved draft can be prepared without publishing. If the preparation reply is lost, reopening Browser offers **Check preparation**, a read of the original request only. **Send reviewed packet** is separate and requires the matching private draft and live destination. Newer notes cannot publish against the old preparation; discarding preparation leaves those notes private. An unconfirmed publication goes to the existing managed send-check controls. Rendered tests cover the lost-reply path and a newer draft. An installed rehearsal of the newly wired composer boundary still remains.

**Rendered composer across restart:** The current Browser composer used an installed package's actual guarded storage and a disposable Portal through its app token. Portal committed preparation but the renderer lost the reply. The author saved newer private notes, restarted Mini, and used one read to recover the original preparation. The old attempt sent nothing and could not publish the newer notes. Discarding only the old preparation kept the draft; a separate fresh prepare and send published exactly that new review once to an independent teammate. This opt-in rehearsal uses `--installed-packet-composer` with `--managed-packet-closure`; the DOM is rendered headlessly, not in a native window.

**Restore to before preparation:** The optional **--restore-before-preparation** rehearsal takes a genuine online backup of a disposable Portal, commits the original preparation, withholds the reply, and restores that earlier backup. After restarting the author's Mini, **Check preparation** gets one 404 for the original receipt. The rendered Browser does not retry or publish, keeps the check and newer private notes available, and leaves the second teammate's snapshot list unchanged. The ordinary restart rehearsal still recovers an existing receipt and publishes once after separate review. This does not verify backups taken between publication and confirmation, or a native window.

**Restore after preparation but before publication:** The optional **--restore-before-publication** rehearsal takes an online Portal backup after the original preparation is recorded. Browser sends that exact packet once and the fixture drops the committed reply; the independent recipient can read it before restore. After restoring the backup and restarting Mini, the preparation still exists but the publication receipt does not. **Check packet send** reads only the saved submission and shows that it cannot confirm the send. Browser does not resend, release the pending check or remove newer private notes. The recipient sees only the restored history. This is a disposable headless rehearsal, not a live rollback or native UI test.

## Prompt 122: Carry reviewer feedback into a fresh cross-team Agent rehearsal

**Why now:** Prompt 106 records which frozen comparison a lead accepted or sent back. That lead cannot tell the owner what to rerun in the review itself, and a later comparison is another independent row with no explicit link to the request for changes. Same-name comparisons must not be linked by guesswork.

> Let a named reviewer attach brief, optional feedback to **Request changes** for one exact synthetic comparison. Show exactly who can read it before confirmation; keep feedback out of lists, audit payloads and Agent inputs. Let the owner explicitly prepare a new comparison in response to that exact decision. Preview its predecessor and the changed checks before sharing with an eligible reviewer. Keep both comparisons and the original decision unchanged, and require a new independent decision. Do not change Gateway, route traffic, start a model, or promote a service.

**Acceptance:** Two fixture teams see the same original review and feedback, even after a lost reply and restart. A same-name or unrelated comparison cannot inherit feedback or acknowledgement. Show the proposed successor only after explicit review, refuse a changed predecessor or invalid team, and verify a new review remains undecided while the original request and note stay intact. Exercise former member and older Portal behavior in a disposable environment.

**Portal feedback slice:** The named reviewer can attach up to 500 characters of plain-text feedback to the exact request for changes. The author and named reviewer can reopen it after restart. An exact repeat returns the original receipt; changing or omitting an already-recorded note cannot overwrite it. The feedback is not in lists or audit details. Existing note-free decisions still work. The review UI and linked follow-up are open.

**Portal reviewer controls:** On a Portal that supports feedback, **Request changes** offers an optional note in the exact comparison’s confirmation. It names the audience and writes nothing until confirmation. A lost reply still uses the exact read-only decision check, with no note saved in the local journal. The author and named reviewer can reopen the recorded note. Same-service comparisons keep separate notes and drafts, and late results cannot enter a different active scope. A local rendered two-team rehearsal verified feedback readback and unchanged Gateway. Explicit follow-up linking is still open.

**Portal follow-up linking:** An owner can preview a distinct comparison explicitly linked to an earlier request for changes for the same service, author and assigned reviewer. The exact predecessor is bound into the publish request, and the saved link carries identifiers, not a copy of the feedback. A lost share reply recovers the same publication; an independent review cannot be substituted for it. Two disposable teams verified that the follow-up starts undecided and a fresh acknowledgement leaves the original note and decision unchanged. Gateway did not change. Portal controls to prepare and open the link are still pending.

**Read the earlier review:** A linked follow-up shows the earlier comparison code without loading its note in the background. **Read earlier review** opens the exact recorded request for changes as read-only, beside the still-undecided follow-up. A mismatched response stays hidden. The author and named reviewer verified readback against the same disposable Portal. Opening the earlier review records no decision and sends nothing. Preparing a follow-up from the author interface is still pending.

**Prepare from Sent reviews:** The original author can open a request for changes and choose **Prepare follow-up rehearsal**. Portal checks that they still own the current service and that the earlier receiving team remains eligible. The original named reviewer and comparison link stay fixed. Loading a new file does not share it; only a matching preview and explicit confirmation do. A lost confirmation reopens the exact linked share without posting again. In a rendered two-team rehearsal against a disposable Portal, the new comparison was shared once and remained undecided, with the original note and request unchanged.

**Compare before sharing:** The author’s linked preview now shows candidate check outcomes beside their previous values. For the same fixture, it distinguishes checks that now pass, new failures, unchanged results and cases that were not run. For a different fixture it explicitly says the results cannot be compared directly. This is a local read-only comparison; it does not send the previous report or a new decision. The two-team Portal rehearsal used the frozen failing and passing exports and still required a separate confirmation to share.

**Reviewer removal:** Opening earlier feedback from a received follow-up now rechecks access to that exact follow-up before revealing the note. A disposable two-team rehearsal held an authorized earlier-note reply, removed the reviewer from the receiving workspace, then released the reply. A fresh denial hid the note, the opened follow-up and its decision controls. Direct Portal reads and acknowledge were refused while the sender could still see the original feedback. Restoring the synthetic reviewer allowed a newly eligible explicit decision. No Gateway changes.

**Prepare stays private after a reviewer loses access:** If the named reviewer is removed between preview and confirmation, Portal refuses the share. Mini retires the stale preview and clears only its exact denied check, retaining the loaded comparison and original reviewer. A deliberate new preview is required once the reviewer is eligible again. A transport error or older Portal reply without the explicit refusal still uses the exact receipt check. The two-team fixture confirmed no new rehearsal or Gateway change while the reviewer was ineligible, and the original request remained intact.

**Older Portal and forward upgrade:** A locally preserved P106-era Portal still records an ordinary, explicit request for changes without a note. The current screen says that notes and linked follow-ups are unsupported instead of implying that a note was checked and found empty. If a comparison is already loaded for a linked review, Mini verifies the exact predecessor before previewing; an older Portal leaves the comparison loaded and sends no unlinked preview or share. After upgrading the same disposable Portal, the original decision was unchanged. A fresh explicit preview and confirmation produced one undecided follow-up for the same predecessor and reviewer, with no Gateway change. This is evidence for the preserved local predecessor, not a public release or native UI claim.

## Prompt 123: Discard an exact private Canvas draft from an earlier workshop

**Why now:** Prompt 118 lets authors copy ideas from an earlier workshop, but there was no way to remove the local draft once it was no longer useful. Prompt 116 only discards drafts in the current workshop.

> Let the author explicitly discard one displayed earlier idea from this device. Require confirmation and match the exact reviewed draft when writing so another pane's newer copy survives. Keep other ideas, authors and rooms untouched. Do not remove unconfirmed sends from this view, and never post, recall, retry, vote or update the shared workshop.

**Acceptance:** Cancel leaves the draft alone. Confirm removes only the reviewed copy and it stays gone across panel and host reopen. A replacement made during the write stays private and appears for fresh review. The facilitator still sees the same shared ideas and decision when verifying from a separate profile.

**Source status:** Canvas Workshop now offers **Discard saved idea** under **View earlier drafts**. Confirm removes only that exact local copy; cancellation, a newer edit from another pane, and unconfirmed ideas preserve the draft. An installed headless Canvas and two disposable Portal profiles verified that the removed copy stayed gone after restart and the facilitator's new workshop and shared ideas were unchanged. Native desktop verification remains open.

## Prompt 124: Keep an app update tied to the package the person chose

**Why now:** Library showed a version and source, but clicking an update asked the host to find the latest package again. A catalog refresh between display and click could choose a release different from the one shown. Prompt 48 covers private catalog recovery and Prompt 101 covers the first-party Browser test release; this is the ordinary click-to-update contract.

> Bind an explicit update to its offered version, recorded origin, and package checksum when supplied. Recheck that exact offer before activating any package or showing a permission review. If it no longer matches, keep the installed app and data and require a fresh choice instead of choosing a replacement automatically. Keep existing policy, source trust, and explicit permission rules. Separately test the case where an offer is withdrawn after permission review has opened; a stale review must not grant permissions or activate a withdrawn package. Use signed disposable packages on loopback only.

**Initial source slice:** Library and the update icon send the offered version, origin and checksum rather than a floating latest request. The host refuses changed origin or bytes before activation or review. Rendered Shell tests cover the exact click and pinned retry; a real private Portal fixture verified that a mismatched offer leaves the old app serving and the matching offer updates it. This does not yet revalidate publication eligibility after a permission review has opened or change automatic updates.

**Withdrawn during Portal permission review:** Confirming a manual Portal update now rechecks the original workspace, installed app and exact package on that Portal before changing the install or grants. A withdrawn version cannot be confirmed from its old review. In a real signed-bundle test, withdrawal left the old app, grants and private draft intact. A separately selected and accepted later release updated the app and kept the draft. The old review is single-use, and a failed recheck requires reopening it from a current offer. This is not a live first-party rollout.

**Return from a stale permission review:** Library and the sidebar update icon explain the refusal, disable both approval buttons, and focus **Check for updates**. This closes the old review and refreshes offers without starting an install. A later offer still needs a separate click and fresh permission choices. Rendered Shell tests cover focus, no retry from the stale dialog, and reopening a replacement with fresh choices. Native desktop verification remains open.

## Prompt 125: Let a partner request changes to an attached work result

**Why now:** Prompt 69 can record acceptance of a shared result, but doing nothing is the only current alternative. Prompt 122 covers feedback on service rehearsals; it cannot request changes to a result in a separate partner agreement.

> In the verified partner message, let only the named recipient review and explicitly confirm one short plain-text request for changes on the exact attached result. The origin records it once and the author can read it. Acceptance and a change request must not both win for that attachment. Leave the negotiated agreement, existing access and original result unchanged; do not start work, notify another recipient, or copy the artifact into the decision. If confirmation is lost, use a separate read-only check of that exact decision. Make an older Portal's lack of support distinct from “no decision.” Keep later replacement results and new submissions separate from this first workflow.

**Acceptance:** In two disposable Portals, use two agreements with same-title results, record feedback only for the intended result, drop the confirmation, restart, and recover the exact note without another submission. A late acceptance, another human and a changed note cannot replace it. Verify the author sees the note, a different org member does not, and revocation hides the artifact without erasing the recorded decision. No new work order, message, access or Agent run is created.

**Origin contract:** The receiving Portal's authenticated peer can record one bounded plain-text request for changes on the exact attachment. The proposal author can read it from the result-decision API after a restart. Accepting first blocks a later request for changes; recording changes first blocks a later acceptance. The two-Portal test verifies exact-result checking, a lost reply, idempotent repeat, and unchanged agreement, share and message history. The receiving Portal's local action, read-only receipt recovery, and both UI views are still open.

**Recipient Portal contract:** The exact message participant can submit a change request through their Portal and use a separate read-only status check for the same attachment. A verified empty status is distinct from a missing or unverifiable response. Two local Portals verified that the original request is recovered after both servers restart and remains readable after the share is revoked; checking does not reopen the artifact or resend feedback. A different local member cannot submit or read it. The sender and recipient screens are not wired yet.

**Sender readback:** In the proposal history, **Review result attachment → Check result decision** reads the exact recorded approval or change request. A request shows the partner’s note and date without reopening the artifact. Missing support and a verified undecided result appear differently. Rendered tests reject wrong-result and late account responses, and a disposable two-Portal rehearsal proved that the author can read the note after revocation while the accepted agreement stays visible. The recipient’s editing and confirmation screen is still open work.

**Recipient controls:** After opening the verified result, **Review change request** lets the recipient review one note and confirm it explicitly. The private pending check stores only a scoped result digest and salted note fingerprint, not the note or artifact. **Check recorded changes** reads an exact receipt without reopening the result or resubmitting. If approval won in another session, Mini reports that approval instead of confirming the note. Rendered tests covered cancellation, lost reply, reopening, a different saved note and competing approval. Verification with an installed recipient app and actual host restart remains open.

**Installed recipient restart:** The rendered controls used the installed Portal app’s real permissions and guarded workspace storage. A synthetic partner sent one change request to a disposable peer and the test withheld the committed reply. After a clean Mini restart, the original check was still present, no receipt was read on reopen, and **Check recorded changes** recovered the exact note without another send or artifact open. Only the local check was cleared. The sender read the same decision after both Portals restarted and the artifact was revoked. This covers headless Mini and rendered controls, not a native window or live deployment.

**Clear an empty local check:** If neither a change request nor an approval is recorded, the recipient can explicitly dismiss the local check. Mini checks both decisions again before clearing that exact local record. It does not withdraw or resend anything, and another send requires reopening and reviewing the result. Rendered tests cover cancellation, an unreachable status, a late confirmed note and another pane replacing the local check.


## Prompt 126: Submit a revised partner result against the same agreement

**Why now:** P125 lets the recipient request changes, but the work-order result is limited to one attachment per proposal. The sender needs to deliver a revision without reopening the commercial or work agreement or erasing the feedback on the first result.

> After an exact recorded request for changes, let the original sender preview a different existing share addressed to the same human and explicitly attach it as a new result revision. Bind it to the immutable agreement, prior attachment and feedback decision, and require both parties to see which revision is current. Keep the old decision readable; honor existing artifact availability and revocation independently for each revision. A stale approval or change request for the old result cannot approve or modify the new one. Use a read-only receipt check after a lost reply. Do not create a new agreement, grant access, send a notification, start an Agent, or automatically attach a share.

**Acceptance:** In two disposable Portals, request changes to one result, explicitly submit a revised snapshot with the same title, and prove a late old decision cannot affect the new revision. Recover an interrupted replacement confirmation after restart without another attachment. The named partner sees the original note and independently reviews the revised result; a different recipient or an older Portal cannot silently fall back to the wrong revision. Keep the prior receipt available when its artifact is revoked. Start with the origin's exact-revision preview and compatibility tests; the versioned write, history and UI are separate slices.

**Origin preview:** The sender can prepare a read-only replacement preview for an exact original attachment that has a recorded change request, not an approval. Portal checks that the new share is live, belongs to the same author and is addressed to the same partner. Re-sharing the same saved snapshot is refused. The preview contains only metadata and binds the original result, recorded feedback and precise new share. Local two-Portal tests checked two same-title candidates, a wrong recipient, a revoked candidate and stable preview of a valid replacement when the original share is revoked. Nothing is attached, granted, opened or sent. Persisting a replacement, recipient review, history and UI are still open.

**Save the reviewed replacement privately:** The sender can save one exact preview as a private replacement record, tied to the original result and feedback. Portal rechecks the preview and share before saving. After a lost reply, the sender can read the saved receipt without submitting it again. The same save does not create a second record; another candidate cannot silently replace it. A revoked candidate is unavailable, but its private receipt stays readable. The two-Portal fixture recovered the stored receipt after restart and verified the recipient still saw the original result. Recipient visibility and review of the revised result are still open.

**Sender screen:** In **Review result attachment → Check result decision**, a verified change request enables **Prepare or check a revised result**. The sender selects one existing share, previews the exact revision, then explicitly confirms the private save. After an interrupted confirmation, **Check saved revision** reads it without resubmitting; reopening the panel can also find the existing save. The screen says the revision is not shared on this agreement. Tests covered same-title options, revoked candidates, late replies after an account switch and receipt recovery against two disposable Portals. Sharing the revision on the agreement is still separate work.

**Version-aware recipient status:** An explicit read can identify result version 1 and its review state through both Portals. It is separate from the agreement revision. A private replacement save stays invisible to this read. If the original share is revoked, the version and recorded decision remain visible without artifact details or feedback text; existing exact feedback reads still apply. The two-Portal test verifies no change in the recipient’s version after the private save, and a different teammate cannot read it. Publishing version 2 and opening or deciding on it are not enabled yet.

**Explicit publication contract:** The sender Portal can explicitly publish the exact saved revision after a fresh check that the partner Portal supports version-aware result status. A separate receipt read confirms publication after a lost reply. Version-aware status then names version 2 and its fresh review state; old result endpoints stop presenting version 1 as current, while the original agreement and feedback remain intact. A revoked version 2 remains current but unavailable and does not fall back to version 1. Two disposable Portals verified an offline peer blocks publication and a late version-1 approval cannot approve version 2. No message, access grant or work is created. Publish controls and opening or deciding on the new version are still pending.

**Open the exact published version:** The named recipient can explicitly open the current result by version and digest. Portal checks the exact approved share before recording an open and returns read-only content for that version alone. The two-Portal test verified that the private revision cannot be opened early, that the same-title predecessor cannot be opened as the current revision, and that revocation stops a later open without substituting the original. Opening does not approve the new result. Version-aware controls and a fresh decision for version 2 are still pending.

**Independent approval for version 2:** The named recipient can explicitly approve the published revision by its exact version and digest. Portal records one separate receipt without changing the agreement or the original change request. A read-only check recovers the decision after a lost confirmation and still shows it after the share is revoked. A new approval of a revoked revision, an old version or another participant's revision is refused. Two disposable Portals verified receipt recovery after both restarted, with no extra share open, direct message or work started. Sender publish and recipient review controls remain open.

**Sender publication controls:** After a private save, **Share revision for review** names the saved share and asks for separate confirmation. It makes that exact revision current on the existing agreement. If Portal does not confirm the reply, **Check whether revision was shared** reads the saved receipt without resubmitting. Closing and reopening also reads the receipt without publishing. Rendered tests covered cancellation, a mismatched receipt, and a share revoked during confirmation; a two-Portal rehearsal verified one exact publication after a withheld reply, with the original decision and agreement unchanged. Recipient controls and native verification remain open.

**Recipient opens the current revision from the original message:** **Check attached result** now finds the published revision, labels it as version 2 on the same agreement, and opens only the exact read-only artifact when requested. Checking does not open or approve anything. A delayed open of a same-title predecessor cannot replace the revised content; revocation clears the bytes and does not reopen the original. Rendered tests and a two-Portal rehearsal covered the new open path. The recipient’s explicit approval control, recovery in Mini, and a separate way to read earlier feedback still need work.

**Recipient approval and restart recovery:** Once the exact version 2 artifact is open, **Review revised result approval** asks for explicit confirmation and approves only that revision. If the confirmation is lost, Mini keeps a private check tied to this account, workspace, message, and digest. After restarting, **Check revised result approval** reads the decision without resubmitting or reopening the artifact. A receipt for the original revision cannot clear this check. The rehearsal used a headless Mini with the installed Portal app’s capabilities and two disposable Portals. Reading the original feedback as a separate historical decision remains open.

**Read the original feedback:** When viewing the revised result, **Read original feedback** shows the version 1 change request separately from version 2 approval. The read verifies the current published revision and the original decision on the same agreement. It does not open either artifact or repeat a decision. The two-Portal rehearsal read the original feedback with both artifacts revoked, and denied another participant and an incorrect revision. Rendered tests also discarded a delayed reply after closing the result. Native UI and mixed-version deployment verification are still open.

**Dismiss an empty local approval check:** If Portal confirms that version 2 has no recorded approval, the recipient can explicitly dismiss the check on this device. Mini reads Portal again before clearing only that local record. A late approval wins, a newer local check is preserved, and an offline response clears nothing. Dismissal does not cancel or resend approval. The recipient must open the artifact again before making another decision.

**Mixed-version rollout rehearsal:** Tested current source with a locally preserved P125-capable Portal in each direction, starting the earlier Portal on its own disposable database and upgrading it in place. Version 1 and its feedback stayed readable. When the earlier Portal received the work, publishing version 2 was refused and the private revision stayed saved; when the earlier Portal originated the work, its revision endpoints were absent. After both Portals were upgraded, the exact revised result could be published, opened and approved. The old unversioned open/approve actions no longer treated version 1 as current. Use the current build on both Portals before publishing a revision; do not downgrade a migrated database. This is evidence for the local P125-era predecessor, not a public beta release or a native rollout.

To repeat with an earlier source snapshot, copy `tools/portal-drill/p126_earlier_portal_fixture.rs` into that snapshot as `crates/mini-portal/examples/partner_compat_fixture.rs`; build the example offline with `cargo build --locked -p mini-portal --example partner_compat_fixture`, using a build output directory separate from the current source. Set `MINI_P126_EARLIER_PORTAL` and `MINI_P126_EARLIER_SHA256` to the fixture path and its SHA-256, then run `cargo test --locked -p mini-portal --test partner_review p126_mixed_portal_rollout -- --ignored` on current source. It uses loopback and disposable data only.

## Prompt 127: Show the sender the decision on the exact revised partner result

**Why now:** P126 allows the recipient to approve the revised result. The two-Portal rehearsal confirmed that, after approval, the sender's original decision and publication receipt still look exactly as they did before. The sender cannot tell whether the partner reviewed the revision without asking.

> In the original sender's revised-result panel, add an explicit read-only check of the named partner's decision for that exact published version and digest. Clearly separate version 2 “Awaiting review” or “Approved” from the original version 1 feedback. Keep the decision readable even when the revised artifact is revoked; do not open or reveal revoked content. Refuse stale, private, mismatched or unauthorized revisions. Do not change the agreement, write a decision, send a message, grant access, or start work.

**Acceptance:** On two disposable Portals, the sender first sees awaiting review; the recipient approves version 2; the sender checks and sees that exact receipt, including after restart and revocation. Same-title options and a late response from a different message or author cannot display the wrong decision. An older Portal or unavailable receipt must not fabricate approval. Start with an origin-authenticated read and exact receipt tests, then wire the sender control.

**Sender check:** Under **Revised partner result**, **Check revised result decision** reads only the named partner's decision on that published version. It shows “Awaiting review” or the recorded approval separately from version 1 feedback. The original and revised shares can both be revoked, and the partner Portal can be offline, without losing the already-recorded approval. The read does not open an artifact or send, approve, or start anything. Two disposable Portals and the rendered sender screen verified the exact receipt after restart and revocation. The UI refused a wrong-digest reply and did not repaint after an account change. Native verification and deployment remain open.

## Prompt 128: Check a saved Canvas workshop decision without publishing again

**Why now:** After a lost reply to **Publish decision and tasks**, Canvas only offers **Retry publication**. That retry is deduplicated if Portal already committed, but still sends a write. If the first request never reached Portal, retrying to find out can create the work.

> Give the facilitator an explicit read-only **Check publication** for the exact frozen workshop decision, scope, and follow-ups. Confirm only the existing task set and distinguish no receipt, unavailable or older Portal, a different decision, and a removed task. Do not send notes again, create a board or any task from the check, attach a receipt to a newer workshop, or silently run a publish retry. Show the exact decision and follow-ups for a separate explicit retry when an authoritative check is empty. Keep the rest of the workshop usable without claiming that a missing reply is a failed write.

**Acceptance:** In disposable two-teammate Canvas/Teamboard workflows, drop the reply after Portal commits one publication and reopen Canvas. An explicit check returns the same task IDs without a second publish. The other teammate sees the same task set but cannot read the facilitator’s private receipt. Check a different scope, mismatched review, missing receipt and removed task without creating or recreating anything. Verify no silent fallback on an older Portal.

**Read-only Portal slice:** A Portal advertising `workshopPublicationReceipt: 1` can read the exact facilitator's receipt by workshop key and the digest of the reviewed publication. The board identity comes from the request scope. It never creates a board or tasks, and returns no draft notes. No receipt, different reviewed content, and removed tasks are distinct outcomes. Two fixture teammates saw the same Teamboard tasks after a restart, while only the facilitator could read the receipt. Canvas controls and installed-app recovery remain open.

**Canvas check:** Reopen a workshop whose publication is unconfirmed and choose **Check publication**. Mini reads the exact Portal receipt without sending the decision again. When Portal confirms it, Canvas updates only that workshop with the existing Teamboard task IDs. An older Portal, changed receipt or unavailable connection leaves the decision frozen. An authoritative empty check allows a separate **Review retry** and **Confirm retry** for the same decision; checking alone cannot publish. Two rendered teammates against a disposable Portal recovered a withheld committed reply with one publish, and the older-Portal transition kept the reviewed decision until an explicit retry. Native verification remains open.

**Installed-profile restart:** Two installed Canvas profiles used real headless Mini storage, app permissions and a disposable Portal with current Canvas controls rendered in the test. After Portal committed the decision and Mini lost the reply, the facilitator restarted Mini. Reopening sent no publish or check. An explicit check returned the original task IDs, which the teammate saw on the same board. A second, delayed receipt from that workshop could not change the next workshop. The original task set stayed unchanged and there was one publish. No native window or live deployment was tested.

## Prompt 129: Hand over one accepted Portal work order without transferring an Agent run

**Why now:** In the P65 rehearsal, the new service steward could take future orders, but the already-accepted order stayed assigned to the person who left the receiving workspace. The lead can see the gap but cannot resolve it on that order. P65 changes the service listing; P43 hands off a paused Agent run. Neither assigns an accepted Portal work order to a replacement.

> Let an authorized receiving lead review one accepted order and nominate a named teammate who currently has access. Tie the offer to the exact order, existing assignee and reviewed state. The teammate must accept explicitly. Keep the original order identity, accepted terms, shared deliverables and history. Do not transfer credentials, private Agent state, grants or previous approvals; do not launch or restart any job. If Portal knows about in-flight or unconfirmed work, explain what remains unresolved and block reassignment until that work is resolved separately. If the lead, teammate or order state changes, require a fresh review. After a lost reply, let the actors read the exact decision without accepting twice.

**Acceptance:** With disposable requester and receiving teams, remove the original assignee, hand over one accepted order and verify a same-title neighboring order stays unchanged. Check an ineligible nominee, an active or unknown run, competing acceptance, lost confirmation and reopen. The requester can see that responsibility changed, under existing order visibility rules, without seeing the nomination or private drafts. Start with the isolated, read-only eligibility and blocking rules; confirm the write and rendered experience separately.

**Read-only eligibility:** A receiving lead can check one named nominee against the exact Portal order. Portal checks explicit membership and current task access, and flags a closed order, its existing assignee, a registered Agent binding, or an unresolved fixture dispatch. The response does not identify jobs or Agents and does not claim that Portal observes private runs. In disposable Portal tests the check reflected lost membership and distinguished an unresolved or unknown fixture from a neighboring order without changing either. No offer or reassignment is written; the Portal controls and confirmation flow are still open.

**Review controls:** After stewardship changes, a receiving lead can search by teammate name from the order’s existing assignment review, pick an exact match, and explicitly check that person. Results are limited to eligible members of that receiving workspace; names that match each other show distinct IDs. The read explains Portal-recorded blockers without claiming private Agent runs are clear. Two same-name teammates were tested with a disposable Portal: a late response for the first person did not overwrite the second person's check. No offer was sent and no order, grant or approval changed. Older Portal timelines without the new control remain read-only.

**Private offer:** Portal can save an explicitly confirmed, expiring offer for one exact reviewed order and teammate. The receiving lead separately confirms that known active work was reviewed; the Portal check is not a claim about private Agent execution. Portal rechecks permissions and the reviewed order on save. The proposer can recover the exact receipt after restart, the named teammate can read the offer, and simultaneous offers cannot both register on the same order. This does not send a notification or change the assignment. Tested with disposable Portal data; nominee acceptance and the app's send/recovery controls are still open.

**Nominee acceptance:** Only the named teammate can explicitly accept an unexpired offer. Portal checks that both people still have the required authority and that the original order review still matches before changing the accountable person. It records one shared timeline milestone without exposing the offer, moving an Agent, or carrying over grants or approvals. In disposable Portal tests, a job queued after the offer, and later requiring review, blocked acceptance without changing the order or timeline. A clean offer was accepted once despite competing clicks; after restart, its exact receipt remained readable and the neighboring order stayed unchanged. App controls and native testing are still open.

**In-app offer and recovery:** After checking a teammate, the receiving lead separately confirms that known active work was reviewed, then chooses **Confirm handoff offer**. Mini saves only the scoped private receipt reference before transmitting. If the reply is lost, reopening the order shows **Check offer receipt** and sends nothing until the lead chooses it; the check reads the exact offer without resending. The disposable Portal rehearsal withheld a successful response and recovered one offer after reopening the view. The assignee did not change. Incoming-offer discovery and in-app acceptance are still open; no native restart or deployment was tested.

**In-app incoming handoff:** The named teammate sees the exact private offer in Work Orders, reviews it, and separately confirms acceptance. If the reply is lost, **Check handoff acceptance** reads the original offer without accepting again; reopening shows the recorded state without submitting anything. The requester sees only that the order was reassigned. The sender can still recover their offer receipt when acceptance removes the earlier stewardship review. A disposable Portal verified both withheld replies, one reassignment, and no offer on a same-title neighboring order. Native testing and deployment are still open.

**Decline or withdraw:** The named teammate can decline an open offer, and the original authorized lead can withdraw it directly from Work Orders. Each decision requires confirmation. A lost reply can be checked without repeating the action. Closing an offer changes no assignment, grant, job, or shared history; a later acceptance cannot override it. Disposable Portal tests covered both decisions, restart, and a race where acceptance and withdrawal could not both win. Rendered controls also recovered both decisions from withheld replies.

**Installed profiles after restart:** The sender and nominee used separate disposable headless Mini profiles with a pinned installed Portal package, real guarded app storage and real host-to-Portal requests. The sender’s saved reference survived restarting Mini and stayed invisible to the nominee’s profile. After the recipient’s committed acceptance reply was dropped, restarting that profile showed the recorded decision without another accept. The sender recovered the exact receipt without sending again, and the requester saw the reassignment but not the private offer. The controls were rendered from current source in the test, not opened in a native window. No live deployment was tested.

## Prompt 130: Enforce one model budget across Gateway usage and joint-run reservations

**Why now:** In a disposable Portal, one workspace with a $0.10 cap reserved $0.08 for a joint run, then Gateway metered another $0.03 against the same workspace. In another fixture, a $0.10 workspace limit hid a tighter $0.06 organization limit: after $0.045 was metered, Portal still accepted a $0.05 joint hold. No real provider or payment was involved. Prompt 28 covers budget settings and visibility; Prompt 58 covers a named sponsor and exact settlement. Neither makes both admission paths honor the same capacity.

> Use one consistent accounting calculation for ordinary Gateway work and sponsored Joint Runs. Check every applicable organization and workspace cap; an explicit workspace cap must not replace the organization cap. At admission, distinguish metered usage, pending provider estimates, unsettled reservations and already-settled amounts without counting the same work twice. Closing a run releases its unused portion once; cancellation alone does not free the hold. Report which limit blocks admission and the usable remainder, within the caller’s permission scope. Do not silently switch sponsors, providers, or budgets, call a live provider, or infer costs for gaps.

**Acceptance:** With test Portal accounts and fixed synthetic usage, start from both verified baseline cases. Verify direct Gateway admission after a joint hold and joint approval after booked or in-flight direct work; enforce both caps in both orders. Test a neighboring workspace, overlapping approvals, cancellation and reconciliation, exact-boundary amounts, and an unpriced attempt. A rejected request must not change either ledger or dispatch anything. Use only a local loopback provider if the proxy itself needs exercising. Keep dashboard and admission figures consistent without exposing another team's requests or private inputs.

**First enforcement slice:** Portal uses the same organization and workspace capacity for sponsorship approval and regular Gateway metering. Holds stay committed after cancellation and only the settled charge remains after reconciliation. Synthetic requests verified both former overbooking paths, in-flight estimate accounting, the exact cap boundary and an independent workspace. See the dashboard breakdown below.

**Provider admission:** Gateway checks that the estimate fits both shared monthly limits before dispatch. A loopback test refused a request while a joint reservation held the capacity, preserved the hold through cancellation, and admitted work after settlement. A separate loopback call blocked an overlapping joint approval while its estimate was outstanding; once actual usage was booked, capacity was counted once and the joint approval could proceed. Provider estimates are not guarantees of actual cost. No live model or billed provider was used.

**Gateway dashboard:** The monthly summary and visible workspaces show the same capacity used by admission: booked Gateway spend, pending estimates, Joint Run reservations, settled Joint Run charges, and the available amount. A workspace with reservations but no booked usage still appears. An organization cap can limit a workspace even without its own cap. Older responses show booked Gateway spend only, not an invented available balance. A disposable Portal and the rendered Gateway confirmed that settling a run replaced its hold with the exact charge; another workspace’s breakdown stayed private.

**Unknown pricing before dispatch:** If a monthly organization or workspace cap applies and Portal cannot price the selected model, Gateway now explains why it cannot send it. A loopback test proved that both caps refuse the same unpriced model without upstream dispatch, a waiting hold, or booked usage. A known-price model still uses the selected provider. Outside both monthly caps, existing compatibility behavior stays unchanged. Incomplete usage after provider acceptance is tracked separately in Prompt 131.

## Prompt 131: Keep interrupted Gateway usage unconfirmed until there is evidence

**Why now:** A disposable provider ended a known-priced stream after emitting text but before sending final usage. With no usage, Portal booked a byte-based estimate, released the rest of the hold, and originally called a reconciliation without comparison totals a match. With input-only usage, Portal booked output as zero and did not mark the result estimated. These are incomplete replies, not evidence of recorded zero or an exact charge. Prompt 130 governs budget admission and visibility; this prompt concerns what happens after a provider accepted the request.

> Distinguish confirmed usage from partial, estimated and missing usage. Use completion and usage evidence appropriate to the supported protocol, not simply the presence of any nonzero token count. On an accepted request without final usage, keep an explicit accounting decision pending or use an openly labeled policy; do not report an exact charge, release unexplained capacity, or auto-retry. Show the unresolved or estimated amount separately from confirmed usage in the dashboard. If authoritative usage later becomes available, show the exact original request and apply an authorized charge or release once. Where an upstream cannot provide a receipt, document and expose the operator’s safe resolution path rather than assuming completion. Do not change historical estimates silently.

**Acceptance:** With loopback providers only, truncate one stream with no usage and one with input-only usage after visible output. Verify they do not show confirmed zero or a match, and a joint approval sized against their held budget follows the documented policy. Test complete usage including authoritative zero, a duplicate or late settlement, account isolation, a lost check response and restart. Keep read-only reconciliation from dispatching or booking a second request. No live provider or real funds.

**First verified correction:** For a request already marked estimated, Gateway run reconciliation now says **Estimated** even if no comparison counts were provided or the counts happen to agree. A disposable interrupted stream verified repeated reads did not rebook or send the request. Partial-usage detection and the charge or hold lifecycle remain separate work.

**Partial usage detection:** A loopback Anthropic stream that ended after reporting input and emitting text no longer confirmed zero output. Gateway kept the reported input and labeled the estimated output; a complete stream that explicitly reported zero stayed zero. OpenAI-style complete usage remains authoritative even if the final stream marker is absent. Reconciliation does not count an estimate as a match. Deciding when an unresolved hold may be released is still open.

**Booked estimates in the dashboard:** Gateway labels the estimated portion of already-booked spend separately from estimates that are still pending. Booked estimates remain included once in the existing total and do not change available capacity. The disposable Portal verified one interrupted estimate, a separate confirmed charge and an explicit zero, while ignoring an estimate from the previous month. Workspace detail stayed within the caller’s existing visibility. Older responses without the breakdown do not treat it as zero.

**Accepted but empty stream:** A loopback provider accepted an SSE request and closed without sending bytes. Previously Portal cleared the whole hold and sent the same key again. It now keeps the original estimate as an unresolved hold, not booked spend; the request log explains the missing usage. In a disposable Portal, aging the hold past the in-flight timeout and restarting Portal did not release it, and the same key did not dispatch again. Available budget and joint approval both counted it once. Evidence-based release and the separate partial-usage booking policy remain open.

**Read-only evidence for a held request:** The exact Gateway hold can be reviewed by an organization administrator. A valid provider response reference is optional and persisted against the Mini request, not shown in the normal log. It identifies a provider request for investigation and does not confirm usage or a charge. Local tests verified reference recovery after restart; absent, conflicting and credential-like headers stayed absent, ordinary members could not see the review, and looking changed no hold or dispatch. Gateway’s **Review usage hold** control opens only the selected hold, with no write or automatic provider lookup. A later response from a previously opened hold does not replace it. The evidence-based release action remains separate.

**No-charge release API:** An organization administrator can release exactly one reviewed hold after attesting that separate provider evidence confirms no charge. Portal checks the reviewed timestamp, held amount and recorded provider reference. It saves one private receipt and audit event, frees the exact reservation, and never books usage or resends the request. A matching repeat recovers the same receipt, while changed evidence and ordinary members are refused. Two simultaneous local attempts and a Portal restart were verified. See the positive-cost resolution API below.

**In-app confirmation and recovery:** An administrator can enter a separate provider case and explicitly attest to no charge before releasing the reviewed hold. Mini saves a guarded private receipt check before sending, with a hash rather than the typed case in local storage. A lost response can only be checked via the exact read-only receipt, never by automatically resending. Against a disposable Portal, the current rendered controls refused a wrong case receipt, recovered the original after reopening, and showed no release controls to the ordinary requester. One operator release and one original provider dispatch were recorded.

**Installed-profile restart:** Separate administrator and requester profiles used an installed Portal identity, real Mini storage, and host-to-Portal requests with the current controls rendered in the test. After the committed reply was dropped, only the administrator’s disposable Mini restarted. Its private release check was still there; the requester could not see it, and reopening sent no release or receipt request. An explicit check rejected the wrong case, then recovered the original. No native window or live deployment was tested.

**Accepted buffered replies:** The same hold protection applies when a provider sends successful response headers but the buffered reply is empty or unreadable. In loopback tests, both empty and truncated responses kept the estimate and provider reference, blocked an overlapping joint approval and refused the same request key without a second dispatch or a charge. Failures before provider acceptance keep their existing behavior.

**Positive-cost resolution API:** A Portal administrator can record a known positive charge and both authoritative token counts against the exact held request, with separate provider evidence and a deliberate attestation. This updates the original requester’s internal budget ledger once in the UTC month of review; it does not contact or pay the provider. A provider reference cannot book two holds in the same organization and provider type. Loopback tests verified an explicit zero output count, private receipt recovery after restart, stale evidence refusal, and a race with no-charge release where only one decision could win. Nonempty partial-estimate correction remains open.

**In-app positive-cost confirmation:** On compatible Portals, an administrator can choose confirmed cost and usage instead of no charge. The form shows the exact amount held next to the entered USD amount, warns when the recorded cost exceeds the hold, and requires both token counters and a fresh attestation after editing. A blank counter is not zero. Mini stores only a private hash of the reviewed evidence and numbers before submitting. The exact read-only booking receipt can be checked without retrying or paying the provider. Older Portals do not offer this action.
The disposable installed-profile rehearsal entered $0.025001 against a smaller hold and confirmed 123 input tokens and zero output tokens. After dropping the committed reply, reopening the administrator profile sent nothing. An explicit check rejected a receipt with different token counts, then recovered the exact booking. The original requester had no receipt control; the Portal recorded one ledger entry, one audit event and one original loopback dispatch, with no external payment or native-window verification.

**Unapplied submission recovery, Portal API:** A missing receipt is not permission to retry. An administrator can explicitly close the exact unresolved review version. Portal advances the review, retains the original hold, and records a private closure receipt. Delayed release or booking submissions against the old version are refused; if a resolution was recorded first, closing does not override it. The app verifies the exact closure receipt before clearing its pending check and requires a fresh review instead of automatically trying again.

**Unapplied submission recovery, Mini controls:** If a read-only receipt check finds no booking/release and the exact saved review is still open, the administrator can choose **Close this review and keep the hold**. Mini records a hash-bound closure check before sending, never stores the case or provider reference in that journal, and never retries either write automatically. In a local installed-profile rehearsal the original booking was not delivered, the closure was committed but its reply was dropped, and reopening Mini sent nothing. **Check review closure** rejected a mismatched receipt and then confirmed the exact closure. The delayed old booking was refused; the hold remained and reopening it displayed a fresh form. Older hash-only records can only check the original receipt.

**Undelivered closure:** After an explicit closure check finds no receipt, Mini can send the same closure again only on the administrator’s explicit action and only after confirming the same hold, review version and provider reference on Portal. A changed review blocks the retry. No booking or release is resent. The local restart rehearsal verified that opening and checking made no writes, a mismatched review blocked the closure, and the exact retry recorded one closure while retaining the budget hold.

## Prompt 132: Correct already-booked Gateway estimates against exact evidence

**Why:** Interrupted replies with some content may be booked as estimates today (see the OpenAI and Anthropic loopback regression tests). The totals and reconciliation distinguish them from confirmed usage, but an administrator has no evidence-based way to replace the recorded estimate after the provider confirms the actual values. Prompt 131 resolves **unbooked holds**, not an already-booked estimate.

**Build:** For newly booked estimates only, persist a validated provider request reference where available and keep it out of ordinary logs. Do not invent evidence for historical or unlinked rows. Let an organization administrator review one exact request and attest to separate provider evidence and its explicit input/output counts and cost. Replace the estimate in the original requester’s organization/workspace/day/month totals by applying the exact signed delta, without adding a request or moving it into the current billing month. Preserve immutable before/after evidence and a private recovery receipt. Never call or pay the provider; a correction is a Mini ledger operation. Show the resulting budget and run reconciliation truthfully, including cases where a confirmed value is zero, the estimate was too low, or the request was already settled.

**Prove:** Use loopback fixtures for incomplete OpenAI and Anthropic replies and distinct administrator/requester profiles. Compare request logs, team/member capacity and reconciliation before and after an up/down/zero correction, including an earlier UTC period. Confirm refusal on stale evidence, missing provider reference and members, and make competing corrections, retries and dropped replies produce one audit and one ledger correction. No provider dispatch, native verification claim or deployment. Start with correlation and ledger invariants before enabling UI writes.

**Private estimate review:** Newly booked partial or missing usage retains a valid provider reference in the same transaction as the exact booked values. Portal exposes it only on the organization administrator’s read-only estimate review; prior estimates may have no locator, and complete usage and unresolved holds are not returned by this route. Disposable OpenAI and Anthropic streaming and buffered fixtures verified unchanged totals, exact billing date and estimate after restart, no locator in normal replies or logs, member refusal, and no locator for wrong dialect, conflicting duplicates, credential echoes or missing headers. Corrections are not yet enabled.

**Correction API:** The admin can apply separate provider evidence to an exact booked estimate via the Portal API. The actual charge and both explicit counts replace the estimate in the original billing day and month without adding a request or moving it to the current period. The exact private receipt survives restart; stale estimates, missing values, unlinked requests, out-of-sync ledger totals and provider references already settled via the other path are refused. Portal does not contact or pay the provider. Mini now offers an administrator review and confirmation screen.

**Mini correction screen and receipt recovery:** The administrator can compare exact estimated and actual amounts and submit a deliberate correction for the original UTC billing day. Blank is not zero, and edits require a fresh confirmation. Mini saves a hash-bound check before submission, without persisting the typed case or provider locator locally. An installed-profile loopback test dropped the committed reply, restarted the administrator session, rejected an altered receipt, and recovered the exact corrected entry without another write. Members did not see the private control; older Portal responses had no write action. The no-delivery case is covered by the exact retry below.

**Undelivered correction:** After an explicit read confirms no correction receipt, Mini lets the original operator re-enter the exact evidence and amounts and deliberately resend the same correction. A private hash checks the whole submission, and Mini re-reads the exact booked estimate before sending. The local two-profile restart rehearsal refused different evidence, needed a new confirmation, and applied the original correction once. It did not resubmit on restart or when looking for a receipt.

## Prompt 133: Request changes to a Team Board Agent plan without signing it off

**Why now:** P110 binds the exact saved text plan, card revision and independent reviewer. The reviewer can open it or sign it off, but the current Team Board panel has no way to return specific changes to the assignee on that exact plan. Card comments and cross-Portal result feedback (P125) do not bind a decision to this shared plan.

**Build:** Let the current named reviewer explicitly request changes with a bounded plain-text note tied to the exact card revision, submitted plan ID and digest. The current assignee can read the recorded feedback in the original Team Board/Agent handoff. Do not share it with another nominee or a neighboring card. A change request and sign-off must be mutually exclusive for that revision, with an exact private receipt to recover from a lost response. Keep the card in Review; changing or revising the plan should never count as approval, complete the task, rerun an Agent, or transfer any access. A replacement plan should need fresh independent review while the earlier feedback stays attached to the original.

**Prove:** Use a disposable Portal and three synthetic accounts (assignee, named reviewer, another teammate). Verify stale and same-title neighboring cards, reviewer/owner changes, accept-vs-changes competition, withheld replies, and exact readback after reopening. Verify a fresh plan can be reviewed without editing the old feedback, with no model calls or task-completion writes. Start with the exact decision and existing sign-off fence, then add rendered and installed-profile Mini checks.

**Portal decision and private receipt:** The exact named reviewer can submit a bounded change request without moving the card or running anything. The original author and reviewer with current access can read its immutable receipt after restart. Disposable Portal tests rejected altered, stale and same-title-neighbor requests, left both cards unchanged, and recorded only one decision when sign-off and requesting changes competed. Team Board and Agent controls and the replacement workflow are not yet wired up.

**Team Board reviewer controls:** From the exact named review, **Request changes to text plan** lets the reviewer write feedback and confirm who can read it. The card stays in Review and no Agent reruns. On a compatible Portal, Team Board checks both sign-off and change requests before offering either decision. A private hash is saved before sending; the note itself is not stored in the local check. The installed-profile rehearsal dropped the successful reply, restarted Mini, hid the check from another teammate, rejected different feedback in a receipt, and recovered the exact original without resending. Author-side controls and revised-plan publication are still pending.

**Author readback in Agent:** After checking the original send, the original assignee can choose **Check reviewer feedback** in the assigned-plan pane. Agent validates the signed-in author and the exact published plan, reviewer and review revision before showing the feedback. It makes no writes or model call and stores no feedback locally. Two installed Mini profiles and a disposable Portal verified readback after a restart, refusal of another teammate, rejection of a mismatched result and discarding a reply after switching workspaces. The original task stayed in Review. Deliberately publishing a revised plan is still pending.

**Read-only revision preview:** The original, still-assigned author can prepare the exact replacement digest against the feedback receipt, reviewed card revision and named reviewer. The preview returns only metadata, not feedback or plan text, and creates no new Agent admission. Local Portal tests rejected a different card, caller, old feedback and changed owner/reviewer, and verified that a different proposed digest produces a different preview while the original plan stays in Review. Saving and publishing the revised plan are still pending.

**Private revision save:** Portal saves one exact previewed replacement as a private draft. It validates the submitted text digest, rejects detected credentials, rechecks the underlying review, and does not move the card, show the draft to the reviewer, or create another Agent run. The author can recover the original receipt and draft after restart; a different candidate cannot silently replace it. Tested in a disposable Portal with competing identical saves, changed candidates and unchanged original reviewer visibility. Author editing and publication controls are still pending.

**Explicit publication and exact reader:** The author can publish the exact saved draft through Portal after a fresh recheck. The distinct publication receipt remains readable after restart. Only the named reviewer in the still-current review can deliberately open the published version, never the private draft. Both the original plan and its feedback remain unchanged; opening the revision does not move the task or approve it. Disposable Portal tests verified pre-publication privacy, a different draft binding, competing exact publication and restart, wrong card and reviewer denial, and no change after reading. Fresh decisions for the published revision and Mini controls are still pending.

**Fresh decision on version 2:** The exact named reviewer can now sign off on only the revised text, or request changes with a separate note. Portal records a single private decision on the published draft, independent of the original note. Tests verified competing decisions, wrong digest/reviewer/card refusal, historical receipt recovery after restart and no task-state change. The API does not produce version 3 or run Agent. Reviewer and author controls for the revised version are still pending.

**Draft and recover a revision in Agent:** After reading exact feedback, the original assignee can write a replacement, check who would review it, and explicitly save it privately. Portal sees only the replacement digest during preview. Saving keeps a hash-only local receipt check; an installed Mini rehearsal dropped the committed reply, restarted the author, rejected a mismatched receipt, and recovered the private text with no resend. The reviewer could still see only the original shared plan and no Agent reran. A separate in-app publication step is still pending.

**Author publication in Agent:** After recovering or saving the exact private revision, the author can review its named reviewer and separately confirm publication. Saving or opening the pane never shares it. If the publish reply is lost, a guarded metadata-only check survives restart and verifies the exact receipt without resending. A local installed-Mini rehearsal showed the revised text only after confirmation, rejected an incorrect receipt after restart, then recovered it; the earlier plan and card did not change and no Agent reran. Team Board still needs to surface the revised version and its fresh decisions.

**Open the published revision in Team Board:** After opening the original review and seeing its change request, the named reviewer can explicitly choose **Open revised plan**. Team Board verifies the task, original plan, review revision and the replacement text’s digest, then shows version 2 separately from the original feedback. The installed-profile rehearsal refused a wrong-result response and ignored a reply after the review closed. Opening sent no decision and left the card in Review. Version 2 decision controls are still pending in Team Board.

**Version 2 decisions in Team Board:** After explicitly opening the published revision, the named reviewer can separately confirm a text-only sign-off or a new change request. Neither changes the card, runs Agent or creates a third plan. A private hash protects the exact pending decision. The installed-profile rehearsal dropped a committed version 2 change request, restarted the reviewer, rejected a mismatched note and then recovered the exact decision without resending; the original feedback stayed visible separately. Author-side readback of version 2 is still pending.

**Version 2 author readback in Agent:** Once publication is confirmed, including by exact receipt recovery, the original author can select **Check revised decision**. Agent shows the decision only for that published version, separately from the original feedback. It neither writes nor runs anything. A no-decision response is distinct from a mismatched receipt; a reply arriving after leaving the workspace does not display. The installed-profile rehearsal uses two synthetic teammates and a disposable Portal, recovers the exact publication after reopening, rejects a mismatched version 2 decision, and reads the real decision without resending the revision or moving the card. Native desktop verification is still open.

## Prompt 134: Recover a revised Team Board plan when the original save or publish did not arrive

**Why now:** P133 can recover the exact committed result after a lost reply. But if a private draft save or publication never reaches Portal, the author can only check the empty receipt again. The pending check blocks starting over, and the draft's text is intentionally not saved in that check.

**Build:** Keep checking read-only. When Mini can confirm that no matching receipt exists and the exact original review is still current, give the author a separate way to review and explicitly retry that same action. For private save, require re-entry of text matching the original digest; for publication, reopen the exact saved draft and freshly check the named reviewer before confirmation. A changed draft, reviewer, card or response cannot unlock the action. If the original lands in the meantime, recover the same receipt without recording another draft or publication. No automatic sends, feedback writes, model calls, changes to the task, or plaintext in the recovery record.

**Prove:** With two installed test profiles and a disposable Portal, drop one private save and one publication before either reaches Portal. After restarting the author, prove that checking makes no write, different text or stale review refuses retry, and separate exact confirmation records once. Repeat with an original request landing late and a reply lost after commit. Keep the reviewer unable to see draft text before publication.

**Private save retry:** If a check finds no saved draft, the author can re-enter the exact original text, review the retry, and explicitly confirm it. Checking is read-only; the pending record holds only digests. The named review and saved check are revalidated before sending. In the installed-profile rehearsal, a dropped request stayed private through restart, changed text and changed preview evidence could not send, and the exact retry saved one draft. When the delayed original arrived first, the retry recovered the same draft. Publication retry remains open.

**Publication retry:** If the exact publication check returns no receipt, the author can explicitly reopen the saved private revision and review a retry for the original named reviewer. Mini rechecks the exact draft and preview at confirmation; neither opening nor checking can publish. The installed-profile rehearsal dropped publication before delivery, restarted Mini, rejected the wrong draft and altered preview, and confirmed that the reviewer received the exact revision only after an explicit retry. A late original and an originally committed reply both recovered the same outcome. No card move, model rerun or native window was involved.

## Prompt 135: Keep a Team Board card in Review while requested Agent plan changes are unresolved

**Why now:** P133 records changes and lets an independent reviewer sign off on version 2. Team Board's separate **Mark as done** dialog still uses the card review and completion authority without asking whether the current Agent plan has unresolved changes. A card can otherwise read Done while the reviewer is still waiting for the agreed revision.

**Build:** For a currently bound, exact assigned-plan review with a recorded change request, keep the card in Review until the named reviewer signs off on the exact published replacement. Preserve separate actions for text sign-off and **Mark as done**. Portal must recheck the current card, reviewer, workflow and replacement in the closing transaction; a stale approval, changes on version 2 or an unrelated sign-off cannot count. Team Board should explain why closing is unavailable without hiding the review controls. Keep ordinary and personal cards, and exact reviews without recorded Agent changes, on their existing path. Never auto-close, rerun Agent, pass on tools or invent version 3.

**Prove:** On a disposable Portal with an author, named reviewer and another teammate, try closing before publication, after publication but before sign-off, after a version 2 change request, and with a stale or unrelated sign-off. Then explicitly close a separate card after exact version 2 sign-off and verify the independent completion receipt survives reopening. Confirm that unaffected cards still close the old way and that native window behavior is not implied by the headless proof.

**Portal completion requirement:** The current exact review, and only that review, now carries a private waiting or signed-off status when an assigned Agent plan has a change request. The named reviewer must open the approved version and use its separate completion proof to move the card to Done. Portal checks that proof against the current task and exact version 2 sign-off in the same write. Tests on disposable Portal refused closing before publication, before a decision, after further requested changes, and with an old, wrong or another card’s proof. Sign-off alone left the card in Review; explicit closure produced a reviewer-only receipt that survived restart. The Team Board dialog still needs to show the new state and use the new proof.

**Team Board completion dialog:** The reviewer sees why closing is on hold and can still open and review the revised plan. Checking readiness doesn't move the task. Only verified sign-off enables the separate **Mark as done** action with the exact revised-plan proof. Installed Team Board and disposable Portal profiles verified waiting for publication, waiting for sign-off, and renewed changes, as well as rejecting a malformed proof and ignoring a refresh after the dialog closed. The approved path closed the exact card once and produced the separate reviewer-only receipt. This was not a native-window test.

## Prompt 136: Surface exact Agent plan review actions in the existing collaboration inbox

**Why now:** A revision can be published or a decision recorded without either teammate noticing. Today the author must reopen the original Agent pane and check; the reviewer must reopen the original Team Board review and look for the revision. P22 supplies the single collaboration inbox; the assigned-plan endpoints already supply exact, scoped receipts.

**Build:** Put the next action for one current assigned Agent plan in the existing inbox: changes requested for the author, revised plan ready for the named reviewer, and revised decision ready to read for the author. Reuse current access rules at list and open time. Keep one actionable row per person and exact review; a duplicate delivery or late event must not create a second row or reopen older work. Show only the minimum safe task and status information in inbox metadata. Never copy the plan, feedback text, private draft, or approval token into notifications. A click opens the exact scoped existing review without publishing, signing off, rerunning Agent, or moving the card.

**Prove:** With two teammates and a third unrelated member on a disposable Portal, verify unread state after restart, one visible row after repeated events, and correct actions in both directions. Verify that a task or reviewer change retires the stale entry rather than opening another assignment, and that clicking or dismissing an entry changes no review outcome.

**Author's first notice:** An original Agent plan change request now adds one notice to the author's existing Portal inbox. It shows the readable task and who requested changes, without the plan, feedback, draft, or proof. Reading only changes that account's unread marker. Portal rechecks that the author and reviewer still have the exact current review, and retires this notice after a revision is published. A disposable Portal verified privacy, duplicate delivery, reviewer change, unread isolation and restart. The exact open action, live refresh and revised-review notices are still pending.

**Open the exact author feedback:** The Portal inbox now has a read-only **Open feedback** action for the original change request, separate from **Mark as read**. Portal looks up the exact notice for its recipient and rechecks the current task, reviewer and plan before returning only the feedback. Opening cannot navigate to a neighboring card, change unread state, publish or start Agent. Disposable Portal tests refused another member, the reviewer using the author's notice, and stale notices after publication or a reviewer change. The rendered inbox rejected a mismatched reply and ignored a valid response after switching accounts. Reviewer publication notices, author version 2 decisions and live refresh are still pending.

**Reviewer's revised-plan notice:** An explicit publication now gives the exact named reviewer one inbox row. The row carries no plan text or draft details. **Preview revised plan** opens only the exact published version 2, read-only; the reviewer still records any decision in Team Board. Portal rechecks task, reviewer and version, retires the notice after a decision or a task edit, and preserves unread state across duplicate publication replies and restart. Tests refused other recipients and the wrong version, and verified that preview neither marks read nor changes the task. Author notices for the version 2 outcome and live refresh are still pending.

**Author's version 2 decision:** A reviewer decision produces one notice for the current author and retires the reviewer’s open action. The inbox keeps feedback out of the row; **Open revised decision** reads the exact version 2 sign-off or requested changes and note without marking it read or closing the card. Tests proved both decisions, kept read state on repeated delivery and restart, and rejected the wrong person, a changed review and a closed card. Closing retires the actionable notice; the separate historical receipt remains available to its authorized participants. Scoped live inbox refresh is still pending.

**Live inbox refresh:** The three exact review transitions now send a bodyless refresh only to the author and named reviewer after Portal commits. The event carries no task or plan identifier, text, status, or approval proof. The open inbox reloads only for its own account and organization, coalesces a burst, and retires stale actions without needing to be reopened. Disposable Portal event polling and rendered inbox tests verified both recipients, ignored an unrelated teammate and incorrect account or organization, and confirmed that repeated submissions don't emit another event. Native-window and installed-host event forwarding were not tested in this slice.

## Prompt 137: Continue an assigned Agent plan review beyond version 2

**Why now:** If the reviewer requests further changes on version 2, Portal records the decision and Team Board correctly keeps the card in Review. The current draft is unique to the original admission, so there is no way to prepare another version for that same review without abandoning the thread.

**Build:** Allow the original, still-assigned author to explicitly prepare a new private revision against the exact published parent that received changes. Preserve a single ordered history of immutable plan versions and separate decisions. Only a named reviewer on the current task may review the latest published version. Publication and sign-off of that exact version must remain separate from completion. A stale pane or delayed reply cannot approve, replace, or fork the wrong version. Do not rerun Agent, create another admission, grant tools, or move the card automatically. Keep older clients able to read their existing version 1 and 2 receipts without treating them as sign-off for a newer revision.

**Prove:** On one local Portal with a named author, reviewer and unrelated teammate, request changes on version 2, prepare version 3 privately, lose and recover an exact receipt after restart, then explicitly publish and sign off on version 3. Make two author panes race on the same parent, and verify stale reviewed versions cannot close the card while the latest sign-off enables a separate explicit close. Keep all earlier decisions visible, no private draft leakage, and zero extra Agent runs. Start with a parent-bound Portal model and tests; wire UI only once the review boundary is proven.

**Read-only version 3 preview:** The original author can check another private revision against the exact published version 2 and its recorded request for changes. Portal binds the current author, named reviewer, task, parent and candidate digest without receiving the replacement text. A signed-off version, missing decision, wrong parent, different reviewer or changed owner cannot qualify. The preview survives restart without creating a draft, moving the card, changing the inbox or rerunning Agent. Private save, publication, review and closing for version 3 are still pending.

**Private version 3 draft:** Portal now saves one immutable private draft against the exact parent and its recorded change request. An explicit save verifies the preview, the bounded text digest and the original current author, and refuses detected credentials. In a disposable Portal, two different candidates competed for the same parent and only one was saved. The original author recovered it exactly after restart, and could still read their own receipt after the review changed, but couldn't resubmit against that stale review. The reviewer could only see the version 2 publication. No card state, prior receipt, inbox action or Agent run changed. Version 3 publication and review are still pending.

**Explicit version 3 publication:** Portal now shares the exact saved child only after an explicit confirmation with the original author and named reviewer still current. The author can recover a metadata-only publication receipt; the named reviewer opens the published text read-only. Disposable tests verified private drafts stayed hidden, identical competing publications returned one receipt, wrong draft/preview and previous reviewer were refused, and a never-published draft could not be shared after a reviewer change. The version 2 decision and its receipt stayed intact. Publishing or opening version 3 did not enable Done or rerun Agent. Version 3 decisions, completion and Mini controls are still pending.

**Version 3 review and exact Done proof:** Portal now records one independent version 3 decision from the named reviewer. The original author and reviewer can recover the exact result with a read-only check. After publication, only the version 3 sign-off can issue a fresh completion proof; sign-off alone leaves the card in Review and further changes keep it there. Tests rejected version 2 input, any other reviewer, conflicting decisions and old closing proofs, then verified separate explicit closure and a private receipt after restart. Mini's version 3 author and reviewer controls are still pending.

**Private version 3 in Agent:** After checking the version 2 change request, the original author can write, preview, and explicitly save version 3. Its durable check holds only digests, separate from the version 2 draft and publication. The installed-profile rehearsal withheld the committed save reply, restarted the author, rejected a different parent receipt, and recovered the exact private text without resending. The reviewer could not open the draft, and the card and original Agent run were unchanged. Publication and reviewer controls are still pending in Mini.

**Author publication and decision in Agent:** The author can explicitly publish the exact private version 3, then check its own decision without resending, running Agent or moving the card. A committed publication with a lost reply survives restart as a metadata-only check. The installed-profile rehearsal rejected the wrong parent publication and decision receipts, recovered the real ones, and displayed version 3 feedback separately from version 2. The reviewer could not see the text before publication. Version 3 Team Board controls remain pending.

**Version 3 in Team Board:** The named reviewer can open version 3 after reading the version 2 change request. It is displayed separately from the earlier plans and notes. Team Board checks the exact version and parent before displaying it or recording a decision. The installed-profile rehearsal refused a wrong parent, dropped a committed sign-off reply, restarted, checked the exact decision without resending, and then closed the card with a separate version 3 completion proof. No changes to the original plan or earlier decisions. This was a headless local test, not a native-window test.

## Prompt 138: Keep the collaboration inbox pointed at the latest Agent plan revision

**Why now:** The version 2 change request stayed in the author's inbox after they published version 3, while the named reviewer got no new inbox action. That forced both people to reopen the original collaboration to see who was waiting on whom.

**Build:** Supersede only the earlier actionable row for the exact current plan. On a fresh version 3 publication, retire the author’s version 2 outcome notice and give the current named reviewer a version 3 preview. On the exact version 3 decision, retire that reviewer action and show the author the separate outcome. Reuse P136’s bodyless event and keep all prior decisions available through their historical receipts. A preview must not sign off, mark read, start Agent, or move the task.

**Prove:** Show the transition with author, named reviewer, and unrelated teammate on a disposable Portal. Check both outcomes, wrong-version replies, restart, duplicates, lost access and read state. Earlier notes and private drafts must not leak into the list or live refresh events.

**Local result:** The version 3 publication and decision now hand off one scoped inbox action at a time. Both inboxes refresh after the commit. A private read-only preview checks the exact recipient, parent and version; version 2 remains in review history but no longer appears as an action after version 3 is shared. Tests verified both decisions, duplicate publication, restart, unrelated-member denial, stale version refusal and no task move. No native-window test or deployment.

## Prompt 139: Preserve managed Browser sends through signed package rollback

**Why now:** P101's rollback rehearsal preserved a private draft and an older type of pending packet receipt. P121 verifies the newer Portal-managed send and closure across restarts. The existing rollback test didn't exercise a Portal-issued reservation and exact outcome together.

**Build and prove:** On the same connected author profile, hold a Portal-issued review reservation while installing and rolling back a test-signed Browser update. For a publication that committed but lost its reply, reopen the exact saved outcome using only a read and verify the independent recipient still sees one matching snapshot. For a request that never arrived, check the missing outcome without resending or freeing the hold. Preserve the author's newer private draft in both cases. Keep exact trusted package verification, legacy Portal behavior and other profiles unchanged; don't use production keys or launch a live rollout.

**Local rehearsal:** All three headless runs passed: managed receipt, managed missing outcome, and the original legacy receipt. The managed runs used a pinned Browser host and test-signed upgrade/rollback fixture with a separate managed-capable disposable Portal. The source Browser helper read the exact managed outcome once; it did not repost. The recipient still saw the one saved snapshot or no new snapshot, respectively, and the newer private draft remained private. The real Browser window, public rollout and deciding how to close an undelivered reservation after rollback were not part of this proof.

## Prompt 140: Keep Portal restore evidence tied to the exact backup contents

**Why now:** Prompt 84 verifies four named checks for a backup. The operator screen still labeled an earlier passing attempt “Latest rehearsal” when a fresh Portal report said that the same backup ID no longer matched. It also allowed confirming a pasted receipt against the same ID with different contents, leaving the operator to discover the mismatch in the server's rejection.

**Build and prove:** Keep the backup ID visible, but trust Portal's actual match status for the last attempt, and compare the reviewed receipt with the current backup digest on the operator's live health report. Block recording when either item changes while the review is open. Older Portals that do not report a digest still enforce the exact match when saving. Do not add the digest to downloadable diagnostics. Explain that the four named checks are not proof of recovery for every team's collaboration data. Verify that equal IDs with different digests do not inherit a passing rehearsal or permit its old receipt; a fresh matching receipt must still work. This does not run a restore or replay any writes.

**Local proof:** The rendered operator screen refused a stale receipt when the ID or contents changed during refresh and marked an older rehearsal as unmatched. A disposable Portal served two synthetic identities with the same ID and different digests; it refused the old receipt, kept the digest out of diagnostic export, and recorded a new matching receipt only after explicit confirmation in the rendered screen.

## Prompt 141: Prove what survives a Portal restore during Agent plan review

**Why now:** Prompts 135–138 verify that exact version 3 sign-off and marking the card Done are independent, including after a normal restart. Prompt 121 rehearses a true point-in-time restore for Browser, not for Agent reviews. A backup can contain the published plan and earlier feedback, but neither the later review decision nor the card closure.

**Build and prove:** In an isolated Portal, publish version 3 after the named reviewer's version 2 change request. Use the real Portal backup tool before version 3 sign-off and after sign-off but before the separate Done action. Complete the original card, then boot both backups independently. Check exact plan, decision, task and inbox with the original author, named reviewer and an unrelated teammate. The older copy must offer no recorded version 3 decision, still require sign-off and refuse completion using the later backup's proof. The newer copy must retain the same decision and still show Review, with no completion receipt. Earlier feedback must remain intact, the unrelated teammate must not see private receipts, and the proof must not require replaying a review decision against the restored copy.

**Run:** `MINI_P141_RESTORE=1 cargo test --offline -p mini-portal --test tasks assigned_plan_changes_are_exact_private_and_exclusive_with_signoff -- --nocapture`. The rehearsal uses loopback HTTP, synthetic sessions, real temporary archives and no model. It does not run the desktop app.

**Local proof:** Both independently booted archives showed the original version 3 plan and version 2 decision. The pre-sign-off archive showed the reviewer’s open action and rejected the later completion proof; the pre-Done archive showed the exact sign-off to the author and reviewer but no completion receipt. The unrelated teammate could not read the decision or outcome, and the separate original Portal stayed Done. No native-window or production recovery was exercised.

## Prompt 142: Tell the reviewer when Portal returns no matching decision

**Why now:** Prompt 141 shows that restoring Portal to an earlier backup can leave version 3 readable while its later sign-off is missing. Team Board currently shows the same “needs checking” message whether its read reached Portal and found no match or the connection failed.

**Build and prove:** After an explicit decision check on a saved version 2 or version 3 review, show when Portal did not return a matching decision. Do not claim it was never recorded: a no-match can also mean the version or access changed. Keep the local check on the original account, task and exact version, and let the reviewer check again. Do not enable a fresh submission, clear the saved check, or mark the card Done. In a disposable rehearsal, withhold a committed sign-off response and restart the reviewer’s Mini profile. Compare an interrupted read, a real no-match from the independently restored Portal, a wrong receipt and the matching receipt on the original Portal. Only the matching receipt may clear the check; checking must not repeat the sign-off or move the task.

**Local proof:** The reviewer reopened the same headless Mini profile after losing a committed sign-off reply. An interrupted read stayed unconfirmed; the independently restored Portal produced the new no-match message and left the card in Review. The same saved check ignored mismatched evidence, then cleared only after the original Portal returned the exact sign-off. Marking the original card Done required a separate readiness check and explicit action. No native-window or deployment check.

## Prompt 143: Let an administrator check the exact reviewed group import

**Why now:** Prompt 47's installed Portal rehearsal applied only the reviewed workspace changes. If its reply is lost after commit, Portal remembers the event ID for deduplication but has no read-only confirmation. The admin is told to check access manually and a new confirmation would use a new event ID. Current access is not proof of what that earlier import did.

**Build:** In the same transaction as the approved apply, record only the event ID, exact review binding, acting administrator and time. Give the same administrator, while still allowed to manage members in the same organization, one read-only lookup. It confirms a historical apply, not current membership; never expose the input groups or provider subject IDs, and never replay the apply. Reuse the existing recent-event retention window. A legacy provisioning event, refused review, expired receipt or another admin must not confirm the operation. Then add a private saved check in the Portal app, using the exact event ID and binding, with no persisted snapshots and no fallback resubmission.

**Prove:** On a disposable Portal, preview the group, deliberately lose a successful apply response, then restart. Recover the one receipt without belonging to another account, creating an audit event or changing membership. A later group change can revoke the granted access without altering the historical receipt. Exercise the rendered admin check separately with an installed headless profile; do not contact a live provider.

**Portal API slice:** The original administrator can retrieve a historical receipt after restart, and neither another administrator nor an ordinary teammate can read it. Repeated lookup leaves the audit log and access unchanged. Later revocation does not change the receipt or give access back, and reusing an expired ID for a legacy provisioning event does not recover an old receipt. The saved check in the Portal UI remains to be built.

**Portal screen:** The original administrator can select **Check saved application** after reopening Mini. The app keeps only the event ID and review binding in guarded storage. A mismatch, missing receipt or unavailable Portal leaves the check saved; the app does not send the group snapshot again or claim current access. A disposable Portal and checksum-pinned installed headless identity kept the check through restart after withholding a committed reply. The wrong binding did not clear it, the exact receipt did, and there was only one application. Explicit review and older-Portal previews still work. A missing attempt has no automatic retry or dismissal; a safe way to close that check needs a separate decision.

## Prompt 144: Let a new group review proceed after an undelivered import safely expires

**Why now:** Prompt 143 recovers a committed group import, but if the original apply never arrived, a missing receipt cannot tell Portal to stop accepting that delayed request. The saved check can remain open indefinitely. Clearing it on the client alone could allow the original and its replacement to affect access.

**Build:** Use a distinct Portal-issued preparation and deadline for new interactive imports. It binds the exact reviewed snapshot and current effects, actor and organization without retaining any group data. One current preparation per administrator and organization; rechecking the same preparation does not extend its deadline. Only an explicit commit through the prepared route may apply before the deadline; the original reviewed binding and current permission still apply. Keep legacy provisioning separate. After expiry, let the admin verify a terminal outcome before offering a fresh review. A committed decision wins and keeps its receipt. Do not infer “nothing happened” from a missing receipt, auto-retry, or retroactively dismiss older checks without a server preparation.

**Prove:** In a disposable organization, hold an authorized preparation, move it past the deadline and restart Portal, then let the delayed original arrive. It must not change access or audit. An independently prepared fresh review must apply exactly once, and a failed response from that commit must remain recoverable by its own receipt. Check another admin, different input, old routes and changed access. Add rendered admin/profile proof for exact end-to-end settlement before enabling it in the app.

**Portal API slice:** Portal now issues a two-minute preparation for a reviewed group application. It refuses the same ID on older apply routes and won't accept a late commit after its deadline. A disposable Portal restarted with the test preparation expired: the delayed request made no access or audit changes. A fresh preparation accepted one of two simultaneous exact commits; its receipt was readable afterwards. The app still uses the previous flow, and a read-only terminal check for prepared attempts is not yet available.

**Terminal proof:** Portal now checks the exact preparation without writing. A deadline passing is not itself a terminal receipt. The original administrator can explicitly close that exact attempt after the deadline; a committed attempt instead returns its existing receipt unchanged. A disposable Portal verified rejection of early closure and wrong binding, repeat read and closure, restart, a simulated clock rewind, and a late original commit leaving access and audit unchanged. Aged-out history returns unknown rather than “not applied.” The Portal screen still needs to use this managed flow.

**Point-in-time Portal rehearsal:** Booting the real backup from before preparation preserved the original synthetic accounts but had neither a matching status nor receipt, and the teammate did not have the proposed workspace grant. Read-only checks and a late commit against that timeline added nothing to access or audit. The independent post-commit backup returned the exact applied receipt and the teammate's granted access, without changing either. This covers the two restored server states; the same reopened Mini-profile and rendered outcome across a real restore remain separate acceptance checks.

**Portal screen:** A compatible Portal advertises the prepared flow in its preview. After explicit Apply, Mini validates the preparation, saves only the exact ID and binding, then commits once. An unanswered preparation never falls back to legacy apply. After reopen, **Check saved application** retains unknown or unmatched results. If Portal says the window ended, **Close expired application** requires separate confirmation; a recorded closure clears only that check and requires a fresh preview. A recorded apply takes precedence over closure. Rendered tests covered the missing and expired paths. A checksum-pinned headless profile recovered the exact committed managed receipt after restart and refused a wrong binding. The installed screen against a real restored Portal remains to be proven separately.

**Installed profile and restored Portal:** A single stable loopback address switched from the original test Portal to an independent, real backup made after the admin signed in but before preparation. After the original apply committed and its reply was withheld, the same headless Mini profile restarted against the restored Portal. Its exact check returned unknown, kept the saved marker, and sent no group write. Both effective workspace access and the restored identity audit were unchanged. Switching the test address back to the original Portal let the same saved check recover the exact authorized receipt without reposting. This was a test-only relay between two disposable Portal instances, not a native-window or live restore.

## Prompt 145: Show whether an Agent rehearsal is ready for a separate pilot review

**Why now:** P62 compares synthetic Agent configurations, and P106 lets a named lead acknowledge an exact published rehearsal. Acknowledgment means they saw it, not that the candidate passed its required checks, that every team ran its cases, or that the service and reviewer are still current. Nothing yet checks those conditions together for a service owner considering a pilot.

**Build:** Give the current service owner a read-only readiness check tied to an exact published comparison, current service revision, fixture digest and named reviewer. Distinguish failed required checks from missing cases, by team and lane. Require a different candidate, a complete passing comparison, an exact acknowledgment and the other team's continued eligibility. An older service version or an acknowledgment on another comparison cannot qualify. Label the result as synthetic and separate from an explicit future pilot decision. It must never change Gateway, launch work, promote a model, or claim that Portal independently verified the replay.

**Prove:** Use a disposable two-team Portal to check a fast failing candidate with a missing case despite an acknowledgment, a passing candidate awaiting its own acknowledgment, a current passing acknowledgment, a removed reviewer and a changed service revision. Verify repeat checks change nothing in the audit or work queue. Keep the view private to the current owner who authored that comparison, preserve historical review access, and use no paid provider or live rollout. Add a rendered review screen that keeps this distinction clear.

**API slice:** The private, read-only check separates failing or missing evidence from the named human's decision. An acknowledged but failing comparison stayed blocked; an independently acknowledged passing comparison qualified only to enter a separate pilot review. A changed listing, departed reviewer, request for changes, and unchanged candidate could not qualify. A disposable Portal verified two distinct team scopes and no new work orders or audit entries. The rendered screen is next; no live pilot is enabled.

**Sent rehearsals screen:** Open the exact saved comparison and choose **Check pilot-review readiness**. The response must match the opened publication, service revision, fixture digest, comparison digest and candidate configuration. It names the affected team and lane for missing or failed cases, and “Ready for pilot review” does not approve or start a pilot. A disposable Portal and two independently authenticated teams verified failed, waiting and ready states, rejection of a wrong comparison response, and no author-only result after switching to the reviewer. The screen made only reads and did not change Gateway or run a model.

## Prompt 146: Put a published recommendation on its exact work-order timeline

**Why now:** P64 already lets the named reviewer publish a limited recommendation outcome to one provider for one delivery revision. The provider must open the separate published-summary view to discover whether it happened. P63's chronological timeline includes later verification and shared fixture results but does not show this already-published action.

**Build and prove:** Add one **Recommendation summary published** milestone with the publication time, exact destination delivery revision and the already-shared outcome. Use the same permission check as the saved summary. The eligible receiving team and exact current reviewer can read the milestone, but another requester on the same order who cannot open the summary must not learn that it exists. Do not copy the other team's identity or report, the reviewer identity, preview binding, private reasons or any run details. Mark it as a Portal record of publication, not delivery acceptance. Before explicit publication, no milestone. Check reads and duplicate retries using the same destination, show the milestone only in its revision filter, and verify a later comparison and restart preserve the original single entry.

**Local result:** The authorized provider and named reviewer saw one published milestone for delivery revision 2. The other provider and an ordinary requester saw none. Reads, a repeat publish, a later paired comparison and restart did not add another milestone, move it to another revision or accept the report. On the rendered timeline against a real test Portal, the milestone disappeared under revision 1 and reappeared under revision 2. No private rationale or other-provider details were shown.

## Prompt 147: Review what remains open when an Agent service changes hands

**Why now:** The P65 ownership panel counts accepted orders but does not say which may need separate review. P129 can inspect and hand over one exact order; it does not tell a receiving lead how much linked work needs attention. A transfer can succeed while the original assignee has lost task access or a previously queued fixture still needs review.

**Build:** Show a read-only breakdown for current receiving-team leads opening the exact service's ownership panel. Distinguish accepted orders checked, older orders beyond the check limit, missing or ineligible assignees, and those with a registered Agent or unresolved Portal fixture dispatch. Counts may overlap. This is not a claim that a private Agent run is idle, a credential was transferred, or any order can proceed. Do not expose names, jobs, the underlying documents, transcripts, other team's data or grant details. Keep responsibility and each job unchanged, and keep the existing per-order assignment review separate.

**Prove:** In a disposable Portal, give one accepted linked order a queued fixture, leave a second accepted order with its current assignee, and make a same-title order without the service link. Remove the original assignee and change the listing owner. Show that only the exact checked work is counted, that the assignment and execution checks are distinct and that nothing reassigns, starts or authorizes work. Providers without lead access and requesting teammates must not see the breakdown. Verify the rendered panel separately.

**API slice:** The ownership GET now reports aggregate assignment and known execution review counts to current leads only. On a disposable Portal, one earlier assignee lost access and one queued fixture still needed review; a clean linked order and an unlinked same-title neighbor did not inflate those counts. Accepting ownership changed neither the existing assignment nor its dispatch. The rendered ownership panel is next.

**Ownership panel:** The owner and eligible recipient can see how many accepted orders were checked, how many older ones were not checked, and separate overlapping counts for assignment and known execution review. If Portal does not return a valid breakdown, Mini says it is unavailable rather than showing zeros. In the rendered two-lead rehearsal against a disposable Portal, one exact queued fixture kept its state while the listing changed owners. Viewing the panel did not grant access, change the order, or act on the fixture. No native-window check or live service change.

## Prompt 148: Tell teammates whether their Canvas ballot made the frozen workshop result

**Why now:** P44 prevents a facilitator from closing while their own device has a pending ballot. A participant's separate device can still have a save in transit when the facilitator closes. The room can later contain that ballot while the frozen totals are unchanged. P116's private drafts and P128's Team Board publication receipt do not establish ballot inclusion.

**Build:** Keep the frozen tally distinct from the participant's latest saved ballot. Show the latest saved choices only to that signed-in participant with current read access; never describe an offline, optimistic, or later save as counted. Then design an exact, participant-only inclusion receipt tied to the specific closed workshop and exact ballot revision. It must come from the same authoritative close operation that freezes the tally. Do not put identities, per-voter picks or a voter roster in the shared results or Team Board handoff. For older workshops or when exact evidence is unavailable, say that inclusion cannot be confirmed.

**Prove:** Use two independently signed-in fixtures. Hold the participant's ballot until after close, let it save, then restart that participant's Mini and compare the saved ballot with the unchanged totals. Also prove recorded-before-close versus changed-after-close revisions and a removed participant. Reading or reconnecting must not submit another vote, recompute totals, publish the workshop, or expose anyone else's ballot.

**Canvas screen slice:** When voting has closed, the participant can inspect their latest saved ballot separately from the frozen results. Mini explicitly says it cannot confirm that version was counted. The rendered two-account relay test covers a changed ballot saved after close, reopening the panel, offline behavior, and another account on the same device. The authoritative close-time receipt remains open.

**Two installed profiles:** A disposable Portal held the participant’s save before receipt while the facilitator closed with one confirmed vote. The late ballot then saved exactly once. After the participant’s headless Mini process restarted, the same signed-in Canvas profile showed its saved choice separately; the frozen tally still showed zero for that choice, and no second ballot was sent. This used a checksum-pinned app and host fixture with the current panel rendered by the test harness, not a native-window test.

**Portal slice:** A compatible Portal can close the exact live workshop and persist the totals and counted ballot revisions in the same transaction. The request is fenced to the facilitator, the reviewed room head, workshop revision and Portal instance. The read-only receipt returns only the signed-in participant’s counted revision, if any, and rechecks current room access. A save after close cannot rewrite the tally or the earlier receipt. On a disposable Portal, the exact receipt survived restart, a removed participant lost access, and old closes still had no receipt. Canvas still needs to use these new routes through Mini Host and show an explicit receipt check; the existing screen does not claim inclusion.

**Host and Canvas screen:** On a compatible Portal the facilitator closes the exact reviewed room through the scoped Mini Host route. If the reply is lost, **Check voting close** only reads. On older Portal snapshots without this capability the original close remains available, without claiming a receipt. A signed-in teammate can use **Check counted ballot** to see whether Portal counted their latest saved revision, a different revision, or no ballot from them. The test harness routed through two installed, checksum-pinned Mini profiles and a disposable Portal: the facilitator’s close committed once despite a lost reply, their ballot was counted, and the late ballot saved by the other teammate was not counted after restarting their profile. The wrong workshop reply was rejected without another vote. No native-window check or deployment.

## Prompt 149: Let two teams review a bounded Agent pilot plan without starting it

**Why now:** P145 can say that an acknowledged synthetic rehearsal is ready to enter a separate pilot review. It does not say which people would decide, what the pilot would exercise, how many attempts are in scope, or when to stop. P60 records a release decision after independent review; it is not a plan for testing a service configuration.

**Build:** Give the current author and owner an explicit read-only plan preview for the exact qualifying rehearsal. Bind the plan to the saved publication, service revision, comparison and fixture digests, exact lane settings, named independent reviewer, and that version’s acknowledgment. Propose one offline attempt per case per lane, no live provider calls, no production traffic and no workspace writes. List stop conditions and leave current settings unchanged on Hold or abort. Do not save a plan, send an invitation, reserve a budget, start a job or enable a pilot merely by previewing. A subsequent explicit share should preserve the exact plan fingerprint, require separate human decisions from the two current leads, and invalidate eligibility after a service, reviewer or scope change without rewriting history.

**Prove:** Use independently signed-in disposable teams and real offline projections. A comparison with a missing case, an unrelated acknowledgment or a departed reviewer produces no draft. A ready comparison previews the same exact plan twice with no writes. Another team cannot open the author’s preview, and a late response does not appear under a different comparison or account. Verify caps and stop conditions on the rendered screen, independently from any future persisted sharing or approval.

**Preview slice:** Portal constructs a draft for the author only from the current readiness check. It names the exact service and two proposed decision makers, scopes three fixtures across two lanes to six attempts, and specifies when to stop without changing the current configuration. The proposal fingerprint covers those terms and the exact rehearsal acknowledgment. Previewing neither records a human decision nor starts anything. Sharing and independent sign-off are separate work.

**Sent rehearsal screen:** After **Check pilot-review readiness** passes, **Preview pilot plan** shows the two separate decision roles, the exact fixture cases and attempt limit, and the stop conditions. In a rendered two-team rehearsal against a disposable Portal, a late response after switching accounts was discarded and a plan that claimed a live provider call was rejected. The screen made only reads and the Gateway settings stayed unchanged. No native window, persisted plan approval, or rollout was tested.

**Shared plan and independent decisions API:** The author must explicitly share the exact current fingerprint. Portal saves one immutable plan per rehearsal, and an identical retry returns that plan. Only the original author and still-eligible named reviewer can reopen it. Each can record one separate **Recommend** or **Hold** against the saved fingerprint; rehearsal acknowledgment is not a plan decision, Hold takes precedence, and even two recommendations do not authorize execution. A changed service or lost reviewer eligibility makes the plan historical and blocks fresh decisions without rewriting the earlier record. A two-team Portal test covered competing shares, wrong fingerprints, separate decisions, denied access, restart and stale plans, with Gateway and work orders unchanged. Sharing, readback and sign-off controls in the Portal screen remain open.

**Portal controls:** In **Workspaces → Rehearsal reviews**, the author can preview the offline plan and explicitly share that exact fingerprint with the named lead. Both leads can check the saved plan and separately confirm **Recommend** or **Hold**; neither changes Gateway or starts anything. In a rendered rehearsal with two independent local accounts, the author’s share reply and the reviewer’s Hold reply were both lost after Portal saved them. Each recovered via **Check saved pilot plan**, with no extra send. The author’s Recommend remained visible and Hold prevailed. The earlier rehearsal acknowledgment did not count as either decision. The fixture did not use a native window, real team, or live provider.

**Earlier ballot, later revision:** The same facilitator had an earlier ballot included in the frozen tally while a second pane's changed choice was still in transit. After the newer ballot saved and their installed Mini profile restarted, the personal receipt said the earlier version counted and the displayed version did not. The shared result still counted only the earlier choice. The other profile's read returned only its own ballot status, and neither read voted again or changed the tally.

## Prompt 150: Let teammates request a correction to a shared Browser packet

**Why now:** Portal Shared can display and compare exact packet revisions (P87/P92), and evidence verdicts attach to the revision reviewed (P25). Only the packet author can publish a new revision. Someone who spots a mistake currently has no private revision-bound way to ask that author for a specific correction without editing the evidence.

**Build:** Let an eligible teammate explicitly send a short, authored note about the exact live project, packet ID, revision and snapshot. Show the recipient and exact revision before confirmation. Only the requester and the packet’s author may read it while they can still open that snapshot. A later revision makes the old request historical, not an instruction against the new one. A revoked or expired snapshot hides the note. Do not attach captured excerpts, private Browser notes or credentials, publish another revision, or add anything to Agent input. The author can explicitly record a disposition separately from any future revision they publish.

**Prove:** In a disposable Portal, have an author and teammate open revision 1 and a separate member open a same-title packet. A lost send response and competing same-key submissions should yield one request. Verify the exact receipt, recipient scope and no packet mutation, then publish revision 2 and revoke revision 1. The old request never appears under revision 2, and an unrelated project or member cannot read its text. Cover sender restart, permission loss and read-only recovery before testing author controls.

**Portal request slice:** Project editors can send a bounded plain-text note about the current published revision; replaying the exact sender request returns the original. The requester can read its receipt, and both current participants can list requests beside the exact revision. The note does not enter packet history, audit text or Agent. The send, author disposition and readback controls are not yet wired in Portal Shared.

**Portal Shared controls:** Teammates can read private requests on the open version, preview the exact recipient and revision, and explicitly send a short note from the current version. Mini keeps a scope-bound request key and fingerprint, not the note, when confirmation is uncertain. **Check saved correction** reads the original result after reopening and rejects a response for a different snapshot. On a disposable Portal, the author saw the exact request, a different teammate saw neither the note nor the pending check, and a newer revision had no copied request. One POST was sent despite a lost reply. Author disposition is still separate and not implemented in this slice.

**Author response:** The author can explicitly acknowledge or decline one current correction request in Portal Shared. That decision is recorded separately and does not apply any correction, publish a new revision, or update Agent inputs. A second, conflicting decision and a new decision against a superseded or revoked revision are refused. The author and requester can read the same saved response. After the author’s successful reply was dropped in the rendered rehearsal, **Check saved response** recovered the acknowledgment without sending it again. The packet contents and revision history remained unchanged.

## Prompt 151: Show what changed between two published Agent text plans

**Why now:** Team Board opens the original plan, version 2, and the published version 3 separately (P133/P137). The named reviewer needs to find what changed before deciding whether the author's revision addressed the feedback. The packet comparison in P92 is a different asset and authority boundary.

**Build:** Offer a deliberate text comparison between a published plan and its exact adjacent revision, starting with versions 1→2 and 2→3. Re-read both through their existing named-reviewer checks, including the revision and parent identity. Show removed and added lines under their original version numbers without mixing in private drafts, feedback, Agent context or unrelated tasks. Make long or unavailable plans explicitly uncomparable rather than showing a partial or guessed diff. Clear the comparison on return or scope change and require fresh reads to reopen it. Opening or closing must not sign off, send feedback, start Agent, or mark the card Done.

**Prove:** On a disposable Portal with an author, named reviewer and unrelated teammate, open a published version 3 following changes to version 2. Show the exact removed and added text, reject a mismatched or inaccessible parent with neither side shown in the comparison, and clear the result on returning to the view. Verify repeated/blank lines and large inputs separately. The normal separate sign-off and completion flow remains available and unchanged.

**Team Board comparison:** The named reviewer can choose **Compare versions 1 and 2** or **Compare versions 2 and 3** from the published plan. Mini rereads the exact plans, lists the changed lines by version, and hides the comparison when returning to the view. The headless Team Board rehearsal used a disposable Portal and verified exact earlier/later text, refusal of a wrong parent, unchanged decision and completion state after comparison, and separate sign-off and completion afterward. This did not use a native window or run another Agent.

## Prompt 152: Explain why an admitted shared-compute job is waiting

**Why now:** In Shared compute, Portal could show a team’s earlier jobs or say no ready runner accepts the job. When a compatible runner existed, Mini often said “Waiting for a free runner” even if the team itself was at its running limit, or the runner held no job but had not cleaned the previous one. P53 sets fair scheduling; P119 recovers admission. Neither tells a teammate which condition Portal currently observes on this exact admitted job.

**Build:** For each visible queued job, distinguish the team’s own slot limit, no ready compatible runner, no recent compatible check-in, occupied runners, cleanup, and awaiting pickup. Derive coarse observations from the same pool/grant/lease facts used by the scheduler, without changing scheduling, exposing another team’s jobs or runner assignments, or promising a queue position or start time. No extra claim, cancellation, retry, budget reservation, or personal-host fallback. Preserve older response behavior when the new observation is absent; do not guess for nonqueued jobs.

**Prove:** In a disposable pool, start a structured fixture for one team while both teams have queued jobs. Show the own-team limit to the first team and only generic runner unavailability to the other. Walk through finish, cleanup, missed heartbeat, reconnect and pickup without changing fair order. The other account must not see private job IDs, inputs, or which runner held the lease. Verify rendered labels and older Portal fallback.

**Local result:** Shared compute now distinguishes a limit on the requester’s team from a compatible runner being busy, cleaning up, waiting to check in, or ready to pick up work. This is a point-in-time observation, not a promise about start time. In a disposable pool, two teams saw different accurate reasons while one fixture was leased. Neither team’s view included the other job or its assigned runner. The queue and fair pickup order stayed unchanged. The two-account rendered test used only reads.

**A new revision while comparing:** On a disposable Portal, the assignee published the exact version 3 while the named reviewer already had the 1→2 comparison open. It kept its original labels and text, and neither the stale review nor the open comparison could sign off the unseen version. The reviewer then explicitly opened version 3 and compared 2→3. Its sign-off and a later Done action were separate. No production data or live Agent was used.

## Prompt 153: Share a read-only Agent progress checkpoint with one teammate

**Proposal. Why now:** P82's live task-graph view reads the originating workspace's local Agent store; it is not a way for teammates on another device to check progress. P43 transfers a deliberately parked next step, and P56/P63 describe shared work orders rather than private local plans. A teammate who only wants to know if an exact local plan is running, waiting for review, or has an uncertain outcome should not need a handoff or its transcript.

**Build:** Start with a deliberate point-in-time share, not background sync. From the exact open local graph, the originator previews a fixed status label and timestamp for one named, currently eligible teammate in the connected workspace. Recheck both the current graph and recipient at send time; if either changed, require a fresh preview. Save an immutable scoped checkpoint with a server-issued receipt, and allow the sender to revoke it. The recipient's view must say when this was observed and must never imply live progress or a verified workspace change. No automatic updates, generic link forwarding, ownership transfer, model invocation, or action to approve, run, stop, or retry. Do not send graph or chat titles, steps, transcripts, tool arguments, files, paths, results, model settings, or grants. Keep the graph's local identity local; use a dedicated opaque share ID, not a title or a work-order lookup.

**Prove:** In a disposable Portal with two independent Mini profiles and an unrelated member, share a fixture's waiting-for-review checkpoint. The named teammate can read exactly the preview from the second device; another same-name teammate cannot. A late confirmation can be checked without another send; account/project changes must discard replies in flight. An updated local graph does not mutate or silently refresh the old checkpoint. Revoking or removing access makes a fresh read refuse. Verify the share payload contains only the allowed fields and that no worker, decision, or graph mutation occurs. Test explicit stale/unavailable states before considering live updates.

**Local prerequisite (P82):** Agent's existing **Check what ran** now discards a report when the open account or project changes mid-read, even if the same graph remains displayed during the transition. Deterministic offline tests briefly held the storage read with both switches and confirmed no worker was dispatched or graph rewritten. No cross-device sharing has been built in this slice.

## Local verification follow-ups

**P139/P121, close after rollback:** A new headless rehearsal rolls a closure-capable Browser from a test-signed update back to its original package while an exact managed send is still unresolved. The first check is read-only. After the disposable hold expires, explicit closure records one result; with that reply withheld, one exact outcome read recovers it, clears just the pending check, and preserves the newer private draft. The simulated delayed original delivery is rejected as closed, and the teammate sees no added snapshot. Separate rehearsals retain the check-only path with the older package and the current closure path without rollback. The test uses installed-package storage and Browser source helpers, not the native UI.

**P141, fresh reviewer on the signed backup:** The opt-in `MINI_P141_RENDER_SIGNED=1` rehearsal now opens the backup taken after version 3 sign-off but before Done in a fresh, headless Team Board profile. The named reviewer sees the exact version and its saved sign-off, with no repeat-sign-off control. The unrelated profile does not see plan text. The focused review opens the separately available completion step without using it: the card remains in Review, the completion receipt is empty, and Team Board sends no plan decision or task move. This complements P142's missing-decision backup rehearsal and does not test the native UI.

**P153, Portal contract rehearsal:** An experimental Portal build can store a timestamped, sender-reported status for one named, current project teammate. The observation time is separate from the time Portal saved it; a newer status produces a separate checkpoint, never an edit to the earlier one. The allowed states do not imply that Agent work finished or changed any files. Both accounts must still be eligible to open the receipt. The sender can check one saved request without sending again and revoke one exact checkpoint. No chat, graph identity, plan, outputs, credentials or actions are accepted. Only the opt-in `agent-progress-checkpoints` Cargo feature registers these routes and its storage. Before enabling ordinary builds, wire the reviewed sender and recipient controls, enforce explicit first-party intent and account at the Host boundary, and bound the storage lifecycle.

**P153, experimental retention:** Each checkpoint's receipt includes a seven-day expiry measured from Portal's save time. Expired checkpoints stop reopening even before the sweep removes their minimal record. The experimental Portal allows 32 recent shares per sender and project; revoking one does not reset the cap, and checking or repeating the exact saved request does not spend another slot. The disposable Portal proved that its two cleanup batches remove only expired rows and that an old captured request cannot publish again after cleanup. The feature remains off in normal builds.

**P153, private Agent preview:** An opt-in build (`VITE_MINI_AGENT_PROGRESS_PREVIEW=1`) can explicitly preview just the open connected plan's coarse status and when it was observed. The preview does not follow the graph in the background, send, save, or offer a recipient. Refreshing is separate. A lost running apply shows “Outcome unknown,” not “Running” or “Done.” A change of account/project invalidates the preview and any read in flight; reopen the Agent pane in the connected project to preview there. No graph title, step text, outputs or rights appear in the preview. The default Agent build does not include the control.

**P153, transport boundary:** The Host reserves this experimental progress namespace rather than forwarding it through the ordinary Portal proxy. Enabled test Portals also require a matching dedicated transport version before routing the request, in addition to normal session and named-project authorization. The version is not authentication or consent. Proof covers standard operations refusing ordinary Host forwarding, valid/authenticated Portal requests without the version staying unavailable, and correct-version requests still requiring an authorized user. No first-party sender command or sharing button is wired; normal Portal builds keep the feature off.

**P153, scoped Host reader:** The opt-in Host build adds a typed read for one exact checkpoint, available only to the bound local first-party Agent view in its current connected project. It derives the account and route from that view, checks the binding again before returning, refuses redirects and malformed or expired results, and never falls back to the ordinary proxy. A disposable Host and loopback Portal fixture exercised the authorized read and a project change while the reply was pending. This is only the read transport; no recipient screen or sender, approval, or execution control is enabled.

**P153, recipient screen:** In the opt-in Agent Plan tab, “Check saved status” takes one exact checkpoint ID and uses the scoped Host reader. It shows the sender-reported state and the original observation, share and expiry times separately. The screen clears on refocus or context change; reopening does not send or automatically check anything. The rendered test exercised the correct ID, a mismatched receipt, an unsupported reader, and a late result after a project change. It used a scripted transport for the UI; the actual Host and Portal were tested separately. The default Agent build still omits the controls. Sender selection, confirmation and delivery are not wired.

**P153, composed recipient rehearsal:** The opt-in Portal test seeds a named checkpoint, then renders the Agent recipient screen in two isolated Mini profiles with a pinned installed Agent package and a bound Host view. The named teammate reads the original observation, share and expiry times through the actual scoped Host-to-Portal request. An unrelated member of the same project sees only “unavailable,” and refocusing makes no network request. Neither profile sends or updates a checkpoint. This is a headless, source-rendered check, not a native window or a test of sender controls.

**P153, local sender review:** The experimental Agent preview can now select one member of the exact project, using name and email to disambiguate. Before showing the local review it checks the exact member again and rereads the original plan without changing it. A removed teammate or a changed plan requires a fresh review rather than changing the old observation. Nothing is sent, and no sharing button is present. The next sender milestone should recover a lost successful confirmation without resending and provide one copyable checkpoint ID with a short open instruction, so the named teammate can start from that recovered ID.

**P153, experimental send transport:** The opt-in Host has separate typed operations for submitting the exact checkpoint and reading the original sender’s request-key receipt. Both require the bound local first-party Agent view and current connected project; neither uses the generic Portal proxy. Submission only carries the reviewed recipient ID, request key, status and observation time. The Host does not retry, follow redirects, or claim a share from an unmatched reply. A local fixture withheld a successful confirmation and verified that one explicit receipt check recovered it without another submit. The Agent review screen still cannot send; it needs a separate confirmation and private pending check before this transport is used.

**P153, opt-in sender and saved check:** After reviewing the exact recipient, an explicit “Send progress checkpoint” rechecks the plan and recipient and records a private request key and digest before one send. An unanswered reply leaves that original check pending. On reopening, “Check sent progress” reads only its receipt, ignores mismatched status or time, and never sends again. After exact confirmation it offers one copyable checkpoint ID and open instruction. The rendered fixture proved the saved check after reopening and mismatch handling without a second POST; the complete sender-to-recipient rehearsal against a real Portal is next. Normal builds still omit the controls.

**P153, sender-to-teammate restart rehearsal:** The opt-in test builds and installs the Agent package in three disposable headless Mini profiles backed by one real local Portal. The sender chose the right teammate by email from two people with the same name. Portal saved exactly one checkpoint; the renderer lost confirmation. After Mini's Host restarted, the sender explicitly checked the saved submission and recovered one ID from the actual handoff text, without resending or changing the local graph. Only the selected teammate could open it. The original observation, share and expiry times matched; the other teammate saw no status or timestamps. The user interface is source-rendered for this test, not a native window. Revocation and expiry are covered at the Portal boundary; sender-facing revocation is not yet wired. Normal builds stay off.

**P153, revoke from the sender receipt:** The experimental sender receipt now offers a separate “Revoke checkpoint access” review. Only “Confirm revoke access” asks Portal to revoke that exact checkpoint. Mini verifies the returned project and checkpoint IDs. An uncertain reply is shown as unconfirmed and Mini does not retry or keep offering the handoff text. A fresh named-recipient read is refused after confirmed revocation; another checkpoint remains unchanged. This stops future reads, not copies the teammate already made. This control is on the current send or recovered-send receipt; reopening an older receipt to revoke it is not yet wired. Normal builds remain off.

**P153, reopen a sender-owned checkpoint by exact ID:** A sender who already has the checkpoint ID can reopen it under Agent → Plan → **Check saved status**, even after a Mini restart. Mini offers the same deliberate revoke confirmation only when the bound Host verifies the current account owns the saved record. Teammates and older compatible Host versions get the read-only view. Changing the ID drops a pending confirmation without a write. In the local Portal rehearsal, the sender reopened and revoked one saved share; the named recipient could not read it again, and a different checkpoint remained available. No history, polling, resend, or automatic revocation was added. The feature remains off in ordinary builds; the proof is installed-headless, not native.

**P153, read-only revocation confirmation (transport):** The experimental Portal and bound Agent Host now support checking whether an exact checkpoint has a recorded revocation. Only its original sender with current project access can check; the recipient cannot. “Not recorded” describes Portal's record, not permission to read: the recipient could also have lost project access. An expired or unavailable receipt is not a confirmation either way. The disposable Portal test distinguishes a request that never arrived from a recorded revocation with its reply discarded, including after restarting Portal. No additional revoke is sent to check. Agent has not yet exposed the recovery control.

**P153, recover lost revocation confirmation in Agent:** After an uncertain revoke, the sender can choose **Check revocation**, which reads one exact record without repeating the change. If the receipt is no longer open after a restart, enter its ID in Plan, try **Check saved status**, and choose **If you shared it, check revocation**. Mini distinguishes a recorded revoke from no recorded revoke and from an unavailable answer. A local installed-headless rehearsal deliberately dropped one request before Portal and one successful reply after Portal; the checks distinguished both. After another Mini restart, the author recovered the recorded revoke again without another write. The recipient could not reopen the revoked share, and a separate share was unaffected. The feature remains opt-in.

## Prompt 154: Point a Browser correction requester to the exact follow-up revision

**Why now:** P150 lets a Browser packet author acknowledge or decline a correction, but acknowledgment explicitly does not edit the packet. Portal Shared currently shows that response and the standard revision history separately. When several revisions arrive, the requester cannot tell which one the author wants them to review for that correction.

**Build:** After publishing a later revision normally, let the current packet author explicitly record one follow-up reference for an acknowledged correction, from its original request. Review the original revision and the exact later published snapshot before confirming. Both must be from the same packet and project. Make this a private “Review revision N” reference visible only to the original requester and author while each can still open both exact snapshots. This is the author's pointer, not proof the correction was applied or approved. Never copy the request note onto the newer revision, modify packet history, give either person access they did not already have, or change Agent inputs.

**Prove:** In disposable Portal, open a request on revision 1; acknowledgment alone shows no follow-up. Publish revisions 2 and 3, and use the original request to point expressly at revision 2. The requester opens revision 2 even after revision 3 is published. Unrelated teammates, a same-title packet, and another project reveal nothing. Rechecking a lost confirmation makes no write, and a competing selection cannot silently change the saved reference. Removing access to either snapshot hides the reference. The packet data, review verdict and revision history remain unchanged. Start with the exact Portal contract and independent-account proof, then render the confirmed path.

**P154, exact Portal contract:** The original packet author can record one later same-packet snapshot against an acknowledged correction. An acknowledgment alone does not make a reference. Reads are private, require both participants still to be able to open both exact versions, and return the reference without the correction note or packet contents. An identical repeat returns the same receipt, and a different target cannot overwrite it. The local Portal test chose revision 2 although revision 3 already existed, recovered the exact choice after restart without a write, and refused a same-title packet, unrelated viewers, lost access and revocation. Packet contents and published history were unchanged. Portal Shared does not offer the follow-up control yet.

**P154, read and open in Portal Shared:** Open the original acknowledged correction and choose **Read saved follow-up**. If the author recorded one, Portal Shared shows the exact revision and explains that the author pointed to it for review, not that the correction is verified. **Open follow-up revision N** checks the same private reference again before opening the exact saved snapshot. It will not use the latest revision when the reference is unavailable, changed or cannot be verified. The local source-rendered test against Portal opened revision 2 while revision 3 was published, refused mismatched replies and an account switch, made no writes, and did not copy the correction note to the newer revision. Author selection and lost-confirmation handling remain next.

**P154, author selection and lost-reply recovery:** On the original acknowledged correction, the author can choose a later readable revision from the exact packet history. The confirmation names both revisions. After a successful reply was withheld in the rendered local Portal test, the author reopened the correction and chose **Check saved follow-up**. Mini verified the original revision and exact chosen target, refused a reply for the other version, and did not write a second time. Only the author and requester could see the saved link; the requester opened revision 2 even while revision 3 was available. The private pending check stores only the exact source-bound identifiers and chosen target. Neither the note nor packet contents were copied or changed. A missing reply or unavailable check never causes an automatic resend. Native-window testing and deployment are out of scope for this proof.

## Prompt 155: Safely close a Browser correction follow-up that never arrived

**Why now:** P154 can recover a follow-up that Portal saved. If the confirmation request never reached Portal, checking finds no link but cannot tell whether the original request might still arrive. Mini correctly leaves the saved check in place, but the author cannot move on. P139 closes a packet publication and P144 closes a group import; neither covers this private follow-up link.

**Build:** Bind new follow-up submissions to one exact attempt ID, author, correction, source version and chosen later published snapshot. With a compatible Portal, offer a separate, explicit close of that attempt. Closing it and recording its link must be ordered by Portal: a previously recorded link wins and is never revoked; a closed exact attempt cannot later publish. The author's read-only check must distinguish no record from terminal closure and recover a lost closure reply. Do not silently close or retry, reveal the attempt to the requester, copy notes, or claim that an older check without an attempt ID is closed. Only an exact terminal result should let the author review a new choice.

**Prove:** In a disposable Portal, hold the original request, close the attempt, drop the closure reply and restart. An exact read must confirm closure without writing; the delayed original must be refused. A separately reviewed attempt can then record a new link. Also record first and confirm closing does not change it. Check wrong target, unrelated account, original/target visibility loss and the older no-ID path. The requester should only see the saved link, never an attempt or closure record. Follow with rendered Mini proof for the pending, confirmed and close-recovery states.

**Portal contract slice:** A disposable Portal distinguishes an unknown attempt from one explicitly closed by its original author. The exact closure survived restart; the late original save was refused, a fresh attempt published its own link, and a close of that recorded choice returned the existing link without changing it. Older no-ID follow-ups still use their previous contract. The author-facing close and recovery controls are not wired yet.

**P155, author controls in Portal Shared:** **Check saved follow-up** now checks a capable Portal for the exact attempt. If Portal has no result, Mini keeps the pending choice and offers a separate **Close pending follow-up** review; it never retries automatically. After a lost closure reply, reopening and checking recovers the terminal result. In the close-first rehearsal, Portal refused the delayed original and the requester saw no link until the author explicitly made a fresh choice. In the save-first rehearsal, closing returned the link Portal had already saved, and the requester opened exact revision 2 while revision 3 remained available. Older pending records with no attempt ID remain check-only. Both were run in rendered Portal Shared against disposable Portal, not native or live deployment.

## Prompt 156: Tell Shared compute users when job status is no longer current

**Why now:** P152 explains why a queued job is waiting. In a rendered check, Portal's jobs read then failed while its pools read succeeded. Mini still displayed “Waiting for compatible runners to finish cleanup” as current and left Cancel available. It also showed an empty queue before it had successfully read any jobs. These are freshness problems, not scheduler decisions.

**Build:** Keep the team's last confirmed read visibly historical during a refresh or when the latest jobs read fails. If nothing was confirmed, do not imply the queue is empty. Let the user refresh job status explicitly and recheck when returning to the view. Do not change scheduling, queue position, model/provider choice, capacity, or other teams' visibility. Avoid cancelling from an unverified view or using an account-switched response. No automatic mutation.

**Prove:** Start with an exact queued job and known waiting reason. Simulate a missed update and a failed jobs read while the pool stays reachable. The old reason is labeled last confirmed, not current; no writes are issued. Restore the jobs read and show the new state on return. A failed first-ever read must not imply zero jobs; a successful empty read can. Follow with a real disposable Portal/runner transition while two teams have different job scopes.

**P156, rendered freshness slice:** Mini now labels last-confirmed job states while refreshing or after a failed check, and does not show an empty queue until Portal confirms it. There is a separate **Refresh job status** action; returning to the view rechecks without mutating jobs. Cancel is unavailable on last-confirmed rows. Rendered tests reproduced the original stale-label failure, then verified failed refresh, recovery on focus and an initially unverified queue. Scheduler and other teams' data were not changed. The real disposable runner transition is next.

**P156, disposable runner rehearsal:** With one real local Portal, two teams and a structured fixture runner, Team A saw its own slot limit and Team B saw only a busy runner. After A's job finished, the test withheld just the jobs reply while pools remained readable. B's previous reason was marked last confirmed and Cancel was unavailable. A manual refresh showed runner cleanup; returning after cleanup and pickup showed B's exact job running before A's already-queued second job. The Portal screen made only reads and never received A's job IDs. This is source-rendered local evidence, not a native or deployed check.


## Prompt 157: Recover the exact confirmation for a reviewed app rollout promotion

**Why now:** Portal requires the approver to review the exact pilot checks before offering a version organisation-wide. If the promotion response is lost, the current screen reloads the general rollout. Seeing the broad stage proves an offer changed, not that this approver's reviewed request committed. A later rollback can also hide that a successful promotion ever happened.

**Build:** Record one minimal receipt atomically with a promoted, exact reviewed request. It binds the rollout, organization, requested version, reviewed binding, original approver and commit time. A scoped read may show it only to that original approver while they still have approval access. Keep private proof out of history and the generic catalog. Separate historical confirmation from the current offer. The client preserves only the exact check needed and checks it explicitly; it must not promote twice, infer success from a stage, or claim an unconfirmed request failed. Keep the existing no-review route compatible. No installed app changes and no live promotion for testing.

**Prove:** Use the local staged-workflow fixture with independent approvers, two versions and an outside-pilot workspace. Old checks are rejected. Drop the winning approver's successful response; after reopen and Portal restart, recover the exact receipt by a read. Another manager who can see the broad stage, the same manager with the wrong review binding, and a pilot teammate cannot claim that receipt. Roll back with test packages and confirm the historical review remains readable while the current offer returns to the earlier version. Show that reads record no mutations and no automatic retry occurs. Verify legacy screens and a rendered recovery separately.

**Verification (Dec 7):** Portal API slice passed against the settled merge in a disposable instance. A winning approver recovered the exact reviewed promotion after ignoring its original response. A different manager and an incorrect review could not retrieve that receipt. The receipt survived rollback and restart; the live catalog offered the older package, and the receipt remained a record of the historical action only. The UI still needs explicit recovery across reopen and account switching.

**Rendered follow-through (Dec 7):** Staged rollouts now offers “Check recorded promotion” after reopening Mini, without sending a second promotion. In a disposable Portal rehearsal, the UI lost the original success reply, reopened and recovered it with exactly one read; the new version was offered only once. Focused tests covered rollback, a mismatched receipt, account switching during the read and a definite conflict without automatic retry. The candidate Portal suite passed 747 tests (24 skipped), plus the opt-in rendered rehearsal. No native desktop or deployed verification. Unconfirmed attempts that never arrived are the follow-up below.

## Prompt 158: Close an unconfirmed rollout promotion without changing the offer

**Why now:** P157 intentionally does not infer failure from a receipt that isn't there. When the original request never arrives, an approver needs a way to close that exact pending review rather than being asked to check forever.

**Build:** Provide an explicit, reviewed close of the exact pending promotion. A Portal transaction decides between the existing recorded promotion and a closed attempt, never both. If promotion was already recorded, preserve its historical receipt and do not roll it back. If close wins, a delayed write for the same reviewed attempt must not change the offer; require a fresh explicit review to submit a new attempt. Keep this operation scoped to the same approver and current access. Read-only checks must not close or submit anything. Independently reviewed rollouts should not be blocked by another rollout's pending check. Retain compatibility with servers and clients that only support P157.

**Prove:** Rehearse close-first and promote-first with two disposable profiles, lost confirmation in either direction, a restart, and one unrelated rollout. Check that an alternate approver cannot claim another person's decision, the losing late action cannot silently change the current offer, and no automatic promotion occurs.

**Verification (Dec 7):** The disposable Portal API rehearsal deliberately ignored both the close and promotion replies. In the close-first case, an exact check after restart returned “closed,” a late promotion was refused, and the earlier version remained on offer. A fresh reviewed attempt promoted the new version once; closing that exact attempt returned “recorded” and left the new offer in place. Both outcomes survived restart. Another manager could not claim them, and the older P157 receipt lookup still worked. The Portal UI and independent-rollout workflow remain follow-ups.

**Rendered follow-through (Dec 7):** Staged rollouts offers a read-only check and a separate confirmation to close an exact pending attempt. A lost close reply is recovered after reopening without another close or promotion. In a disposable Portal run, the UI withheld a promotion, closed that exact attempt, recovered the missing close reply, and promoted only once after a fresh review. An independent rollout could proceed while the first was still unconfirmed in the focused UI test. The previous P157 receipt check is still available for legacy attempts. Candidate suite: 748 Portal tests, plus the composed Portal rehearsal. Native desktop and live rollout are outside this proof.

## Prompt 159: Verify the exact Agent retry before recording its outcome

**Why now:** Bot Studio can show that a retry may have acted and asks you to check what it did, but it offers outcome buttons without opening or binding the exact retry trace. In two panes, one operator can settle that older attempt and admit a newer one before the first operator clicks an outcome. The outcome action currently reads whichever attempt the row ID has at click time.

**Build:** In Bot Studio → Undelivered runs, provide read-only evidence for the exact retry attempt and its recorded run. Open only a trace tied to the same bot and attempt, not the most recent run or a similar title. Distinguish a missing trace and unproven action from a proven outcome; a missing trace must not authorize retry. Show the user which attempt they are deciding, and match that attempt again in the existing atomic reconciliation before applying an explicit outcome. If it changed, refresh and require a new review rather than applying the old decision. Keep older imported entries without a verifiable trace explicitly limited; don't invent their run identity. No new Agent run, external action, or prompt/trace sharing is triggered by inspection or reconciliation.

**Prove:** With synthetic tools, make a retry's action ambiguous, reopen its bot, and inspect only the matching run. Verify another bot's trace or a missing run never substitutes. Open the same row in two panes, resolve the first attempt and admit a second from the other pane, then confirm the old decision cannot change the new attempt. Also verify same-attempt resolution succeeds, active claims stay held, and there is no extra worker or tool call. Capture worker and rendered evidence separately.

**Verification (Dec 7):** Bot Studio reads only the exact trace matching the recorded retry and bot before letting an operator confirm its outcome. A missing or unrelated trace leaves the item unresolved. If another pane admits a new retry after the review, Mini refreshes and refuses the old decision. The isolated candidate passed 70 focused Agent tests and the full scripted suite (2,820 passed; 11 skipped). Inspection and explicit outcome reconciliation did not start a model or tool. A packaged/native Bot Studio session was not tested.

## Prompt 160: Bind headless Agent retry decisions to the exact reviewed run

**Why now:** Prompt 159 closed the stale-pane gap in Bot Studio. The same workspace's headless `agent.bot.deadletter.v1` action still accepts a decision by queue row ID and reads whichever attempt is current. If a person reviewed one attempt through a headless workflow, that decision can be applied to its replacement.

**Build:** Give headless callers a read-only inspection operation that returns a small, workspace-local binding for the exact uncertain retry (attempt ID, run ID and unknown-outcome stamp), plus only its status/time if its trace is verifiably from that bot and retry. No prompt, tool output, secrets, paths or raw trace in this new response. Require the caller to supply that exact binding with a human-reviewed explicit decision, and re-check it in the existing atomic reconciliation. If the trace is missing or belongs to a different bot or retry, or the binding changed, leave the attempt held and explain why. Keep listing and non-decision recovery compatible; old callers without a binding may inspect but may not silently settle an ambiguous retry. No tool/model run, automatic retry, or external action in either new path.

**Prove:** On a disposable worker with synthetic fixtures, capture the first attempt and verify inspecting it causes no writes or model/tool calls. Replace it, submit the old binding, and confirm the replacement remains unchanged. A missing/wrong trace or omitted binding must not authorize a decision. Exact current evidence can record one explicit decision, while an active claim still holds. Run existing Bot Studio and worker regression suites.

**Verification (Dec 7):** A disposable worker returned only the exact binding, timestamp and run status; inspection wrote nothing and started no model call. A replaced attempt, another bot's trace, a missing trace, an omitted binding, and a still-held claim could not settle the attempt. The exact current decision settled it without retrying. Candidate typecheck, 71 focused Engine, Worker and Bot Studio tests, and 2,821 scripted Agent tests passed (11 skipped). No native or deployed worker proof.

## Prompt 161: Keep Canvas thread resolution tied to the exact reviewed state

**Why now:** Prompt 19 lets teammates resolve and reopen Canvas feedback, but the buttons use a field merge against the room’s current value instead of the exact thread revision shown. If a teammate resolves and reopens a thread while a reviewer is disconnected or behind, the text and “Open” state can look identical even though there has already been a new decision. An old click must not silently replace it.

**Build:** Enable Resolve and Reopen only for a confirmed live thread. Bind the explicit action to the revision shown, using the existing Portal compare-and-set path. On a newer revision, reveal the current state and require a fresh click. If transmission goes uncertain, do not present a pending change as confirmed or send another automatically. Replies, private drafts, navigation and the underlying Canvas board are unchanged.

**Prove:** In separate disposable Canvas profiles, hold one reviewer’s incoming changes while a teammate resolves and reopens the same thread. Verify the stale action cannot change Portal even though the thread looks open, the reviewer can see the refreshed state and resolve it explicitly, and replies stay intact. Verify an offline click does not submit a new resolution. Cover ordinary resolve/reopen and distinguish a headless fixture from native proof.

**Verification (Dec 7):** The thread’s text and open state could look identical after the other Canvas profile resolved and reopened it. The old client still wrote a resolution in that case. In the two-profile relay fixture, the fixed client was refused, showed the current state and allowed a new explicit Resolve; the original reply stayed attached. Offline Resolve is disabled, and a delayed acknowledgement stays visibly unconfirmed and blocks another action until confirmation. The SDK opt-in preserves existing room event behavior. All 146 Canvas and 1,276 SDK tests passed in the isolated candidate. This is a rendered relay fixture, not native or deployed proof.

## Prompt 162: Require fresh review before deleting a shared Team Board task

**Why now:** Team Board asks for confirmation before deletion, but that dialog submits only a card ID. A teammate can add a comment, link another card or edit the task while the dialog is open. Portal currently checks who may delete a task and protects certain decision links; it does not check what the person actually reviewed.

**Build:** Preview the exact shared card and the consequences that will disappear or change, then require a fresh explicit confirmation against that preview. Portal must validate it inside the deletion transaction, with the existing permission, decision and audit controls intact. Bind it to the card, current account, relevant comments and task links without revealing hidden tasks or comment bodies in the preview. A change after review leaves the card, comments and links intact and asks the person to review again. Do not replay a delete, fall back to an unreviewed delete from the new UI, or describe an ambiguous response as successful. Personal boards and older API compatibility are separate; add the guarded Portal path without changing old request contracts.

**Prove:** In a disposable Portal, open one preview, then have a second teammate edit the task or add a reply/dependency. Refuse the stale deletion with no audit entry and no data loss. A fresh review deletes only the selected card once. Verify another account cannot reuse the preview, a decision-protected card remains protected, and merely previewing never writes. Add rendered Board confirmation, account/project switch and lost reply tests separately.

**Verification (Dec 7):** The Portal deletion preview is bound to the reviewing member, current card, comments and linked tasks. A disposable Portal refused a different admin’s use of the preview, and independently refused the original person’s deletion after a teammate added a comment, attached a dependency or edited the card. The card, comment and dependency stayed intact, with no deletion audit record. A fresh confirmation removed the exact card once and wrote one audit record. The existing protection for recorded decisions and older DELETE contract were retained. The Board confirmation UI is still a separate follow-through.

**Rendered follow-through (Dec 7):** Team Board now opens the current shared task and comment count before offering Delete. In a rendered run against a disposable Portal, one member opened review and another added a comment. Confirming the old review did not remove either the card or the comment. The new review showed the comment before deletion; the exact confirmation removed only that task and wrote one audit entry. Tests also showed late preview after an account/project change is ignored, an unsupported Portal never falls back to unchecked deletion, and a lost reply does not trigger a retry or a success notice. Personal removal remains local. The serial Team Board suite passed 346 tests (5 skipped), plus the opt-in Portal rehearsal. No native or live deployment proof.

## Prompt 163: Prevent lost typing during a shared Notes brief save

**Build on:** Prompt 31 and the section editor in `apps/notes/src/BriefPanel.tsx`.

> Reproduce a delayed save in a shared brief: the editor still accepts typing even though its eventual completion closes the editor and publishes only the older submitted text. Make the in-flight state visible and keep the submitted fields read-only but copyable until the save or private-draft write settles. Verify that keyboard submission and cancellation cannot bypass it, a teammate sees only the submitted text, and the author can edit again once the operation settles. Keep the existing conflict and private-draft behavior. Follow up on a real Portal and native keyboard/focus with delayed success, refusal, and reconnect before claiming full desktop coverage.

**Verified source slice:** Signed commit `01f471a1`. The two-user rendered test failed before the fix, then passed; 193 Notes tests passed (one opt-in skipped), and 25 focused tests passed in the source checkout. The initial two-user test uses the SDK with a fixture driver.

**Real Portal conflict proof:** Signed test commit `eba23c8f`. A teammate won a same-line edit while the author’s submission was held; one author request reached Portal, the shared revision stayed unchanged after the teammate’s save, and the author could compare the exact private draft again after reopening the panel. Both opt-in Notes Portal fixtures passed in the source checkout. Native desktop, reconnect, and delayed-success checks against a real Portal are still open.

## Prompt 164: Keep unsent Reader replies with their original review thread

**Build on:** Prompts 32 and 105. Top-level comments already have scoped draft and send-confirmation support; replies used to live only inside the current revision component.

> Keep an unsent reply on its original review and comment even when the reviewer opens a newer revision or another PDF review. Do not send on navigation or move the reply to another thread. When the reviewer explicitly submits, late confirmation must not clear another draft or reopen the original review. In a separate slice, make recovery after closing/restarting Mini explicit and private. For a lost send reply, check the exact recorded reply before offering retry; never repost automatically. Verify against a disposable Portal with two members and check that accounts and workspaces never share private drafts.

**Verified first slice:** Signed commit `c671b86f`. The rendered regression reproduced a lost reply on switching revision. It now keeps both drafts attached to their threads while the panel stays open, sends only after explicit submission, and ignores the old review’s refresh after switching. 1,030 Reader tests passed (one opt-in skipped); 24 focused tests passed in the source checkout. Storage across panel close or restart, real Portal and native testing are still open.

**Portal receipt slice:** Signed commit `55f3ee25`. A disposable Portal verified that an author can read the exact reply receipt after a restart, without posting again or confusing an identical earlier reply for the current one. Changing the body or thread with the same request ID was refused. Seven document-review integration tests passed both in the candidate and the source checkout. Reader still needs to save the exact outbound reply privately before sending, validate the receipt, and expose **Check Portal** across restart. Do not automatically retry an ambiguous send.

**Reader receipt recovery:** Signed commit `aa8fae50`. With a Portal that advertises reply receipts, Reader first saves the exact outbound reply privately to the current account/workspace. Reopen the same review and use **Check reply in Portal**; missing or mismatched replies stay pending, and a matching receipt clears only that reply. The rendered regression checks reopening, account/workspace isolation, wrong and missing receipts, and exactly one POST. 1,031 Reader tests passed; 25 focused tests passed in the source checkout. This is pending-send recovery, not persistence for replies that have never been submitted. A combined two-member Portal/Reader proof and native testing remain open.

**Two-member Portal/Reader proof:** Signed test commit `3a9a7d27`. After Portal saved the author's reply, the rendered Reader test dropped the HTTP response. The teammate saw one reply on the original revision and passage. The author reopened on the newer revision and used **Check reply in Portal**; it made one read and no second send. All nine document-review integration tests (including both opt-in rendered Reader tests) passed in the source checkout. Native desktop testing and durable drafts that have never been submitted remain open.

**Review refresh follow-through:** Signed `99e06e93`. A confirmed comment or reply is no longer presented as failed if the later review reload fails. Reader tells the author it was sent and to reopen the review; it makes no additional POST. Two rendered regressions failed before the fix, 26 focused tests and typecheck passed after it. No actual Portal or native coverage in this slice.

**Late review error:** Signed `cd6cb7d1`. A comment send that fails while a different review is open no longer shows its error on the other PDF. Returning to the original review still shows the error and keeps its unsent draft. The regression observed one POST and no retry, with 30 focused tests and typecheck passing.

## Prompt 165: Unblock Agent progress sharing after a recorded checkpoint ends

**Build on:** Prompt 153 and the exact pending-send journal. A lost confirmation can leave only the original request key and review digest on the sender's device. The ordinary receipt stops opening when the saved checkpoint is revoked or expires. Without an exact end-state check, Agent leaves that project blocked from starting a fresh review.

> Let the original sender explicitly check the exact pending attempt and distinguish a recorded revoke or expiry from an active, missing, or currently unavailable checkpoint. Only matching terminal evidence may clear that one local attempt; do not clear on a 404, temporary loss of access, mismatched result, or account/project switch. Show why the old attempt ended, then let the sender start a separate fresh review. Never resend, refresh the checkpoint, reveal the recipient, or run the Agent. Keep the normal build unchanged while the feature is opt-in. A never-recorded or already-swept request needs a separate safe closure design; it is not confirmed revoked or expired.

**Verified Portal slice:** Signed commit `ef8484e3`. The private terminal receipt returns only project/request identity, the original review digest, and a confirmed revoked/expired state. Disposable Portal tests verified original-sender scope after restart, expiry before sweep, no result after sweep or temporary recipient removal, and no access from the normal transport or default build. Two opt-in integration tests and the default-build check passed in the source checkout. The typed Host command, Agent journal/UI handling, and composed test are still open.

**Verified Host slice:** Signed commit `7b8af9fe`. The opt-in first-party Agent view has one typed, read-only terminal check. Host matched the exact project, request key, and local review digest, refused mismatched replies and context changes, and kept the route outside the ordinary Portal proxy. Both targeted Host tests passed in the source checkout. These tests used a local HTTP fixture; Agent journal/UI and a combined test against Portal remain open.

**Verified Agent slice:** Signed commit `964fcfa3`. The opt-in pending panel now offers **Check if progress share ended**. A matching revoked or expired receipt clears only the original pending attempt, and Agent requires a fresh preview before the next share. A missing reply, wrong digest, changed project or replaced local attempt clears nothing. The rendered tests made no share or model calls during checks. 2,823 offline Agent tests passed (11 skipped), and all 29 focused tests passed in the source checkout. Composed Portal/Host/Agent testing and native desktop remain open.

**Installed headless Mini and Portal proof:** Signed test commit `dfcc5938`. A real disposable Portal saved one checkpoint and the sender deliberately lost its confirmation. The named teammate could open it but an unrelated teammate could not. Restarting the sender preserved the private check. An active checkpoint did not clear it; after the sender separately revoked it, **Check if progress share ended** cleared just that check, without resending or invoking a model. The named teammate could no longer open the checkpoint. Both Portal tests passed on the source checkout with the checksum-pinned installed Agent package and rendered Agent view. This proves the revoked path, not native desktop, end-to-end expiry, or closure of a never-recorded request.

## Prompt 166: Keep Portal restore actions tied to current health evidence

**Build on:** Prompts 49 and 140. The Server console used to restart the freshness timer when a health response arrived, even when it carried an older observation. A delayed refresh or resumed Mini could therefore show an old backup as current and offer to record a receipt against it.

> Use the report's generated time and bounded freshness, not the arrival time. Keep dated reports visible as history; do not let a repeated or out-of-order response renew the deadline or replace newer evidence. Explain a substantial client/server clock mismatch. At the explicit record click, fail safely if the report is now too old even when the expiry timer was suspended. Retain the exact backup ID/digest check. Prove it using a disposable Portal, a replayed old response and a later fresh response; then test a parked native window reopening during an operator's reviewed action. Do not start a restore.

**Verified UI slice:** Signed commit `10bacaea`. Rendered regressions reproduced the stale response and delayed expiry; both now block recording, and a genuinely fresh matching report restores the control. They also cover out-of-order reports and clock lead. 752 Portal tests passed (24 opt-in skipped), and 18 focused checks passed in the source checkout. Disposable-Portal transport replay and native wake remain open.

**Disposable Portal replay proof:** Signed test commit `d9354d2e`. The rendered Server view captured a real Portal response, changed the disposable backup identity, and replayed the first response unchanged after simulating elapsed time on the operator's device. The older report was shown as history and generated no record request. A fresh response identified the newer backup, rejected the older draft, and one explicit confirmation recorded the newer synthetic receipt. All 14 health integration tests passed in the source checkout. The test did not restore a backup, touch a live Portal, or open the native app.

## Prompt 167: Separate pending Canvas selections from shared workshop totals

**Build on:** Prompts 44 and 148. During an open vote, a person's immediate selection appeared in the same tally as saved teammate votes even while Portal had not received it. The facilitator's view correctly still showed zero.

> Preserve immediate selection feedback without presenting an unconfirmed ballot as a shared total. When the local view cannot separate the pending write from the saved vote, hide numeric totals, say what is waiting, and restore totals automatically after confirmation or refusal. Show a reconnect state when disconnected. The final frozen ballot check is a separate action; do not change it, add sends, or change how Portal counts. Verify delayed acceptance and a refused change with two members on a disposable Portal, including page reopen or reconnect on the voter side.

**Verified first slice:** Signed commit `d911494e`. A two-teammate rendered fixture showed zero on the facilitator's view while the voter saw their selected choice and a pending notice. After exactly one accepted write both views agreed. A refused removal kept the saved count. All 147 Canvas tests passed (8 opt-in skipped), and 16 focused tests passed in the source checkout. Actual Portal delivery and native tests remain open; no full Mini build was needed.

**Disposable Portal and installed-profile proof:** Signed test commit `8ef85786`. In two real test profiles the rendered Canvas panel kept the selected ballot visible but hid totals while Portal was held. Once the held write reached Portal, both profiles showed exactly one saved voter; a later pending ballot stayed out of the display. The existing counted-ballot checks still passed across the workshop close and a restart. This used the current rendered source with a previously checksum-pinned installed Host and Canvas package, not a rebuilt application or native window.


## Prompt 168: Find an interrupted Browser packet preparation without reopening the composer

**Build on:** Prompts 114 and 121. Browser’s saved-check view can find an uncertain send, but a preparation whose confirmation was lost is still private to the composer. A reservation is not a published packet.

> In Browser checks and Dashboard’s Needs a check, distinguish an interrupted preparation from an uncertain send. Make it visible only to the original author and original project in the standalone pane. The Browser menu can find it across the current workspace. Check the exact original reservation only on explicit action, with a read-only request. Never prepare again, publish, expose the draft or change a newer private draft. The author returns to the original composer to review before any send. Keep send and preparation markers separate. Verify after reopen and after switching accounts or projects during a delayed reply; a different or missing receipt must confirm nothing. Follow up with two profiles and a disposable Portal to prove that the teammate sees no packet and the author makes no extra write.

**Verified Browser checks slice:** Signed commit `9664bd7b` on origin/main. The rendered regression failed before the fix because the reopened pane reported only that there was no send. The author can now check the exact preparation without changing a newer draft or sending again. Different author/project, late response, and mismatched receipt were covered. Typecheck passed and 1,336 Browser tests passed (2 skipped) in the existing main checkout. Dashboard's inline status, disposable two-profile Portal proof, and native desktop remain open.

**Verified Dashboard status slice:** Signed `8d41bac2` on origin/main. Dashboard distinguishes a private preparation from a held send without receiving titles or content. Browser writes the stage in the same guarded local transaction that creates, discards, or converts its preparation. A delayed response from the previous project does not carry forward. Host release check, both TypeScript checks, 311 Dashboard tests, and 43 focused Browser tests passed in the existing checkout. No full build or deployment. The disposable two-profile Portal/Host proof and native window remain open.


**Disposable Portal and separate-profile proof:** Signed `d907e8a2` on origin/main. A real disposable Portal committed the author’s preparation and the rendered Browser lost the reply. Dashboard’s scoped status persisted after the author's host restarted, while the teammate’s profile reported no check. Browser then read the exact reservation once, made no writes, and kept the newer draft private. Only a separate fresh review published one packet and cleared the status. All 9 packet checks passed using the checksum-verified Browser package and a provider-discovery-disabled headless Host, with no new checkout or live deployment. Native window testing remains open.

## Prompt 169: Keep Agent waiting for a project hooks decision instead of treating it as missing

**Build on:** Agent's hook loader in `apps/agent/src/core/hook-config.ts` and the folderless Portal fix in `1e8912c4`. A pending approval to read project hooks is neither a missing file nor permission to continue work that needs its rules.

> Add a clear waiting state when the existing Agent approval flow is still deciding whether it may read the project's hook configuration. Keep the chat usable and personal hooks enforced. Do not dispatch write actions under an unresolved project-hooks policy. Continue only after the exact approved read returns valid configuration or the Host confirms there is no file; do not auto-approve, duplicate the request, or treat timeout, refusal, or a late result from another workspace as success. Preserve the verified folderless Portal behavior. Cover delayed approval, refusal, cancellation, project switching, and one resolved turn on a disposable profile with a scripted model. Keep the first slice scoped to the current turn, not a new global hook manager.


## Prompt 170: Keep live Mac overlays without changing WebKit’s native class

**Build on:** Mac crash hardening in `78bc076d` and `102afabc`. On macOS 27.2.1, two crashes occurred as the WebKit autocorrection panel entered AppKit observation; a third asserted during a WebKit view removal. The patched build uses the existing snapshot overlay on macOS 27+ and mounts new Browser pages directly in their final container. These are mitigations; the original desktop gestures still need a qualified replay.

> In a disposable Mini desktop profile on macOS 27+, prove that typing in Agent and opening, hiding, closing, and moving Browser pages between windows do not produce those signatures. Cover the command palette over an active Browser page, transparent hit-through, keyboard focus restoration, and opening/closing the docked inspector. Then consider restoring live overlays on the affected OS with a stable AppKit wrapper that owns its own hit testing instead of changing an existing WKWebView’s Objective-C class. Keep the snapshot path until native proof passes; never restart the person’s running Mini or change their system correction settings during the test.

### Prompt 169 delivery update

**Verified Agent slices:** Signed commits `e8f6a9d0` and `bc430340` are on origin/main. Agent preserves personal hooks and stays read-only if the project approval cannot be confirmed. A confirmed approval and matching read can continue the same turn; refusal, expiry, unknown outcome, wrong returned invocation, cancellation, and changing active workspace do not resume it. Typecheck and 84 focused tests passed with scripted approvals. The full disposable Host/Agent approval rehearsal and a guard against the Host offering a new request if an allowance is revoked between approval and execution remain open.

**Disposable Host proof:** Signed `6c2c2e15` on origin/main. Two test profiles used the installed Editor and the real Host approval queue. Approval took the same Agent turn through one exact hooks read, then the loaded project hook blocked a proposed edit. Refusal caused no second read and no edit. Neither turn called a model before the approval settled; after it settled the model was scripted. Both opt-in Host tests passed along with 67 focused tests. Revocation in the narrow interval between approval and use is not covered; no native desktop replay is claimed.


### Prompt 170 native lifecycle update

**Verified Mini/Wry native mounting:** Signed `e4f47168` on origin/main. A focused test uses the same Rust clipping container as Mini to mount, resize, show, hide, and close Wry views across two hidden AppKit windows. Three disposable runs passed 24 cycles each on macOS 27.2.1. Neither Mini's normal application nor its profile was opened. This verifies the view lifecycle, not the full Agent typing, palette, docked inspector, or Browser tab move sequence.

## Prompt 171: Add a disposable native desktop rehearsal mode

**Build on:** P170 and the existing provider-disabled Host and native lifecycle fixtures. A normal Mini desktop process can use real system-wide shortcuts, clipboard history and provider discovery even if told to use a different profile. That makes it a poor unattended fixture for testing the crash gestures while another Mini is running.

> Add an explicit developer/test entry point for the real Mini shell that requires a disposable profile and loopback fixtures. Before any window opens, keep it isolated from real clipboard contents, global shortcuts, background or login registration, live model providers, OS credential storage, and external notification delivery. Give only the disposable process a unique identity and a bounded way to stop it. Reuse the existing checkout, built app packages and build outputs; never open or close the person's running Mini. Verify that controls are inactive in the fixture and production defaults do not change. Use it to replay the original Agent typing and Browser overlay/pop-out/inspector workflows from P170. Ship the fixture separately from the default app launch.

**Verified isolation foundation:** Signed `0e4cdac6` on origin/main. The opt-in macOS entry owns a separate temporary profile, starts a loopback Host with an in-memory keystore and no provider discovery, and disables the desktop integration paths used for clipboard history, global shortcuts, background registration, and OS notifications. The Host fixture test, all 444 desktop tests (4 ignored), and the normal Mini release check passed. The visible-shell rehearsal and original P170 gestures have not been run. Use trusted local fixture content only; this is not a general web sandbox.


**Verified hidden shell:** Signed `75f58ae9` on origin/main. Five real macOS WebKit launches booted the packaged shell in a single hidden, non-activating window on its disposable loopback Host. Script clipboard was absent; clean shutdown removed the temporary Host profile. Re-run with `cargo run --release -p mini-desktop --features desktop-rehearsal --example desktop_rehearsal`. Original Agent typing and Browser overlay/pop-out/inspector replay remain open.


**Prompt 170 palette rehearsal:** Signed `a4ef7b50` on origin/main. Three isolated runs exercised nine Command Palette opens and closes over real native WKWebViews. The native page hid when the dialog opened, returned to the same geometry, kept its document, and closed cleanly. The fixture does not test real keyboard focus, visual hit-testing, Browser pop-outs or the docked inspector, or Agent autocorrection.


**Prompt 170 Agent Edit & resend:** Signed `2d4eeb69` on origin/main. The prompt editor now disables native autocorrection just like the main composer. The new rendered assertion failed before the change; 154 focused Agent tests and TypeScript passed afterward. This covers an omitted prompt field, not native keyboard reproduction or all text inputs.


## Prompt 172: Stage exact mini-app builds without replacing the working build

**Build on:** P170 and P171 need a package from the exact source under test. The old SDK always cleared the app's normal `dist/`, even when Vite's `--outDir` pointed elsewhere. A local smoke test could therefore overwrite another ongoing build or stage an incomplete package.

> Use the SDK's isolated `packageDir` to stage a complete local mini-app package for rehearsal. Add a copyable tool command that builds and packs one explicitly named app, records the source revision and archive digest, and refuses a nonempty destination or a conflicting build. Never update the regular app output or catalogue. Run the exact archived Agent bits in the provider-disabled desktop rehearsal before calling an Agent gesture verified. Test one UI app and one headless app and keep ordinary release builds unchanged.

**Verified SDK slice:** `483e6dd6` on origin/main supports a new or empty package directory and refuses a bare Vite output override before writing. The regression reproduced on synthetic files; 13 focused tests and SDK typecheck passed. The actual Agent 1.10.0 package built in a separate output folder; the normal Agent build fingerprint did not change. A reusable command and runtime verification of that exact archive remain open.


**Exact Agent runtime check:** Signed `3343d261` on origin/main. The hidden macOS rehearsal installed the hash-matched Agent 1.10.0 archive from a one-app local catalogue, found no real model providers, and received the initialized Agent title from its sandboxed frame on three launches. A wrong hash was rejected before installation; the existing palette smoke still passed. No real typing or model run was exercised. A copyable stage-and-pack command remains open.


**Prompt 172 stage command:** Signed `989f7997` on origin/main. Run `node tools/stage-app.mjs --app agent --out scratchpad/agent-rehearsal` with a new directory. It refuses existing outputs, checks selected source/build inputs, and creates the archive, local catalogue and commit/checksum receipt. Tested with Agent and headless Dusk theme; normal dist and production catalogue fingerprints were unchanged. Agent bytes matched the exact archive already run in the native rehearsal.


## Prompt 173: Keep Dashboard checks usable when one app does not answer

**Why now:** Dashboard reads the Browser, Agent and Playbook flags independently, but one unanswered status disables Refresh for all of them. An old response can also be misleading after the person has already retried or changed projects.

> Bound the wait for each missing status. Mark only the unanswered rows as timed out, keep answers already received visible, and let the person explicitly refresh once the wait ends. Ignore late or old-project replies. Do not open any app, read private content, send a packet, or infer that a timeout means there is no pending check.

**Verified Dashboard slice:** Signed `9f6caf18` on origin/main. A stalled Browser status timed out while Agent stayed pending. A late Browser reply could not change the timeout, and an explicit refresh read the current status without opening anything. The regression failed before the change; 312 Dashboard tests and typecheck passed. No installed app or live rollout.


## Prompt 174: Keep project hooks read refusals distinct from a missing file

**Why now:** P169 handles pending approvals. A structured hooks read refusal could still be interpreted as file absence based on its message.

> Treat the structured read result as authoritative. Keep the turn read-only on a refusal, whether the Host returns it or throws it. Retain the confirmed missing-file and folderless Portal behavior. Verify with scripted reads and no real writes or providers.

**Verified Agent slice:** Signed `4f954b50` on origin/main. Both refusal regressions failed before the fix and stayed read-only afterward. The offline Agent suite passed 2,840 tests (13 skipped), plus typecheck. This does not settle the separate P169 allowance-revocation race or native typing replay.


## Prompt 175: Preserve personal Agent restrictions when project hooks fail

**Why now:** The read-only fallback for a refused or invalid project file can still lose the personal hooks that were already loaded. Not every read is permitted by the user's own policy.

> When project hooks cannot load, keep the turn read-only and honor the valid personal hooks already read. Continue otherwise permitted reads. Do not run project hooks, modify configuration or broaden tool grants. Keep existing behavior when personal settings themselves are invalid.

**Verified Agent slice:** Signed `6f4c156c` on origin/main. In scripted refusal and malformed-file cases a personal rule blocked the chosen read, a different read still worked, and writes remained blocked. Both regressions failed before the change; 2,842 offline Agent tests passed (13 skipped) and typecheck passed. Native and live deployment remain untested.


## Prompt 176: Keep hidden Mini rehearsals from opening developer tools

**Why now:** The hidden test mode starts with developer tools off, but later native commands could still turn them on or open a separate inspector. Automated rehearsals should not switch desktop focus or attach to another local service.

> Refuse developer-tools enablement and inspector windows when desktop services are disabled. Exercise both commands against the isolated rehearsal using only its loopback Host. Normal Mini must retain its inspector behavior. The real docked-inspector crash replay remains a separate opt-in test.

**Verified:** Signed `df98821a` on origin/main. Both hidden runs refused the developer tools commands, then the actual packaged Agent initialized and the palette smoke passed. Normal Mini was not launched or modified.


## Prompt 177: Recheck the backup before retrying an unconfirmed restore receipt

**Why now:** Portal asks an operator to refresh after an unconfirmed write, but allowed another click against the same old health report.

> On an unconfirmed receipt write, retain the preview, request a read-only health refresh, and require a newer valid report before the operator can deliberately retry. The same report or a changed backup must not re-enable the old receipt. Never resend or start a restore.

**Verified:** Signed `7416368d` on origin/main. The rendered test held health after a lost confirmation, returned the identical report, and then reported a different backup. It never allowed a second write of the old receipt. Full Portal suite: 753 tests passed (24 skipped), plus typecheck. No live backup operation or deployment.


## Prompt 178: Recover a recorded restore receipt without sending it again

**Why now:** P177 refreshes backup status when the save confirmation is lost. A fresh report can identify the already-recorded receipt, but the editor still treats it as unconfirmed.

> Use the newer, valid health report to confirm the exact reviewed receipt only when Portal matches the rehearsal to the current backup and reports the same backup ID, contents, tested binary, time, outcome and named checks. Do not substitute historical evidence or another receipt for the same backup. Never resend or run a restore merely to check.

**Verified:** Signed `426909df` on origin/main. The rendered test recovered the exact recorded receipt with one original POST and no second attempt. A different tested binary and historical-only report remained unconfirmed. 22 Server health tests passed (4 skipped) and typecheck passed. No production backup operation; restart and newer-record replacement remain unverified.


## Prompt 179: Restore a deliberately kept Reader reply without sending it

**Build on:** P164 recovered replies that were submitted without confirmation. An unsent reply survived only while the panel remained open.

> Let a reviewer explicitly keep a private reply draft and restore or remove the exact saved copy later. Scope it to the account, workspace, review and original comment, revision, page and document hash. Reopening must not populate the input or send anything on its own. Restoring must not overwrite a current reply. Keep the existing pending-send receipt workflow separate.

**Verified:** Signed `b8dc6afe` on origin/main. The rendered panel reopened on the same fixture device, offered the draft only on the original account/workspace/thread and document hash, rejected replacing newer text, and sent nothing. Removing the saved copy preserved text already restored to the editor. The saved copy is separate from send confirmation and remains until removal. 1,032 Reader tests passed (2 skipped), plus typecheck. Installed Mini restart and two-member Portal verification remain open.


## Prompt 180: Clear only the Reader draft that was actually sent

**Why now:** A privately kept reply stays available even after the exact text was confirmed, making it too easy to restore and send the old draft again.

> When sending a kept reply unchanged, remember that saved copy's ID in the local pending receipt. Remove only that exact copy after confirmation, even if the confirmation is recovered on reopening. A missing or mismatched receipt must not remove it. Preserve any replacement saved later, even if its text is identical. Never send again to clear a draft.

**Verified:** Signed `549c4848` on origin/main. The rendered reopening test used one send and separate receipt reads, cleared the original saved copy on confirmation, and preserved a replacement with the same words. 1,033 Reader tests passed (2 skipped), plus typecheck. Not yet repeated with installed Mini and a real disposable Portal.


**Two-member Portal proof:** Signed `f6d15a10` on origin/main. While the author kept and restored the draft across panel reopen and a PDF revision change, another signed-in member saw no reply. The explicit submission created only one reply on the original passage; after the reply response was dropped, the author recovered its exact receipt without a second POST and only that saved copy disappeared. Seven Portal document tests and the opt-in rendered test passed. This uses the real loopback Portal with fixture KV and rendered Reader, not installed Host restart or native UI.


## Prompt 181: Verify installed app storage across a disposable Mini process restart

**Why now:** P179 and P180 used a rendered panel and fixture storage. Their real Portal rehearsal did not restart a Mini process with the app installed.

> Provide a reusable, loopback-only Host fixture with a disposable profile and no provider discovery, shell environment import, OS keystore or worker execution. Use the checksum-pinned Reader package and its real guarded storage to recover one synthetic private reply after a normal Host process restart. A different account key must see nothing. The fixture must not open a production profile.

**Verified:** Signed `3c22e95a` on origin/main. The checksum-matched Reader remained installed across two different Host PIDs; the author recovered the exact draft, a different account key did not see it, and explicit removal cleared it. Non-fixture homes and shell import were refused. The previous two-member Portal test and this actual process-restart storage check are separate; the combined rendered flow and Mac typing are still open.


## Prompt 182: Verify Reader's private draft and lost-reply recovery across real Mini restarts

**Build on:** P180 verified the rendered panel against a disposable Portal using fixture storage, and P181 verified installed Reader storage across a separate Host process restart. Combine both paths.

> Use two independent installed Reader test profiles and a disposable Portal. Restart the author's Mini after keeping a reply and again after losing the successful reply response. The teammate sees nothing before the explicit send. After the send, recover the exact receipt by read, clear just its saved copy, and leave one reply on the original passage even when the newer PDF revision is displayed.

**Verified:** Signed `e8b1250d` on origin/main. Both clean restarts had new Host PIDs and retained the exact package, account, workspace and relevant private record. The teammate saw one reply only after send; the author recovered it without reposting. Seven Portal API checks plus both installed-host and fixture-storage variants passed, along with Reader typecheck. For the installed variant use the P181 example and checksum with `MINI_P164_HOST` and `MINI_P164_READER_SHA256`. UI was rendered by the test harness, not a native window.


## Prompt 183: Require fresh review before deleting a shared Notes section

**Build on:** Prompt 31's project brief and Prompt 163's conflict protection. Previously Delete removed a section immediately and the accompanying arrangement update could apply even if Portal refused the delete.

> Show the section's exact heading and body in a confirmation before deleting it for the whole project. Send only a revision-bound delete, not an accompanying order write. If a teammate updates the section before confirmation or before the request arrives, preserve the section and order and require a fresh review. Verify with two fixture teammates in both orderings, then use a disposable Portal to check the same race and exactly one successful deletion after fresh review.

**Source and rendered fixture:** Signed commit `1f67549c`. The two-member fixture checks stale local review, an in-flight stale delete, and one exact successful delete after fresh review. 27 focused tests and typecheck passed. A rendered test against a running disposable Portal and native desktop verification remain open.

**Disposable Portal follow-through:** Two synthetic members verified that confirming an already-stale review sends nothing. A delayed delete also left the newer shared section, neighboring section, and arrangement unchanged; fresh review deleted just the inspected section exactly once. All three rendered Notes/Portal tests passed. Signed test commit `9998aef6`; native desktop and deployment were not part of the rehearsal.


## Prompt 184: Recover the exact saved Browser walkthrough share

**Why now:** Prompt 120 already fences a saved presenter's Share against the exact room and revision. Browser only recognizes a step number from the write response, though. If Portal saves the step and that reply is lost, the follow-up room read cannot tell whether this request published it or a second presenter window did. Checking again can offer Share without resolving the original attempt. Packet-send recovery is a different workflow.

> Add a check-only receipt for one explicitly reviewed saved-presentation Share. Bind it to the original presenter, Portal identity, project, room instance and one operation ID. Record the minimal receipt atomically with publishing the next step, and persist only the scoped receipt reference in Browser before submitting; don't persist URLs, titles, highlights or other page content in that reference. After closing or restarting Mini, let the original presenter explicitly check the receipt without joining, opening a page, publishing or resending. Show the exact step if confirmed even after another step takes its place. Never infer success from matching page text or from a newer room revision. For a request with no verifiable receipt, show it as unconfirmed and keep the same operation from being sent again automatically; do not add a replacement action in this first slice. Older Portals without the receipt contract must not treat an unverified write as recoverable.

**Acceptance:** With a disposable Portal, two Mini profiles and a second presenter window, drop a committed Share response, publish a later step elsewhere, then reopen the original presenter profile. Check recovers only the exact first step, with zero repeated writes or navigation and with no private page text in the journal. A request that never reached Portal, another presenter/account or project, stale room, expired receipt, unsupported Portal and restored server snapshot must not produce a false match. Verify independently that the follower sees each explicit step once and receives no signals from a receipt check. No live Portal or native desktop claim from headless tests.

**Portal first slice:** Signed `cb901232` on origin/main. Portal can atomically record a private 24-hour operation receipt when publishing a tracked saved-presentation step. Lookup reads only the original presenter’s metadata and does not contain page text or mutate the room. The same operation cannot publish a second step; later sharing and a normal Portal restart leave its historical step intact. Another member, a replaced room, expired receipt, and a restored pre-share database do not confirm it. 18 collaboration and two migration tests passed. Host forwarding, Browser’s private reference and recovery control, mixed versions, and installed presenter/follower verification remain open. No deployment.

**Host routing slice:** Signed `516da232` on origin/main. Only the first-party Browser app can forward a share receipt GET for a project walkthrough; it must name the Portal account and organization. The Host forwards one validated operation ID, rejects request bodies, sets private no-store response caching, and passes an older Portal’s unsupported answer through without a write or fallback. Two targeted Host tests passed, including other app, Agent run, shell and scope refusals. Browser’s on-device recovery and mixed-version capability checks are still open.

**Mixed-version groundwork:** Signed `16489298` on origin/main. A read-only probe through the exact receipt route returns version, room start, head and Portal epoch only for the original active presenter. Browser can require that positive response before it sends anything using the new receipt contract. The probe and a receipt lookup cannot be combined; older Hosts or Portals do not positively acknowledge it. 18 Portal and two Host tests passed. Browser's private journal, user controls and composed mixed-version rehearsal remain open.

**Browser slice:** Signed `f86787e0` on origin/main. A saved presenter can use **Check recorded share** after reopening Browser. The app requires a matching versioned probe, reserves one operation privately before publishing, and checks only the exact receipt. A newer or missing receipt is not a match. Older unsupported versions send nothing from this tracked flow. Rendered tests cover a lost reply, reopening, another account, a competing local window, an unsupported Portal, different page visits and a later wrong revision. Typecheck and all 1,337 tracked Browser tests passed (two opt-ins skipped). Exact installed presenter/follower proof and native desktop remain open; no production deployment.

**Two-profile rehearsal:** Signed `72e3025f` on origin/main. On a disposable Portal, the rendered Browser saved and published step 5 once, then deliberately lost its reply. A separate presenter request published step 6 before the presenter process restarted. Reopening made no request; explicit **Check recorded share** read only the exact step-5 receipt and cleared its private reference. The follower’s Portal state still contained step 6; the check did not post or navigate. Both isolated profiles used the pinned first-party Browser package for app identity/storage and a provider-disabled Host; the UI was rendered from source, not a native window. The exact opt-in is `rendered_browser_recovers_walkthrough_share_after_restart` in the Portal collab suite. 57 focused Browser tests and typecheck also passed. No deployment.


## Prompt 185: Keep an abandoned Portal join from switching workspaces

**Why now:** P85 verifies the exact connected account and chosen workspace. In two Shell regressions, a person pressed Back during the original Portal login or the later workspace check, yet the late result still requested a workspace switch. Repeated Enter before the form rendered busy could also submit more than once.

> Treat Back or departure from the account step as the end of that setup attempt. Abort an outstanding login wait when possible and ignore late responses at the workspace read and switch boundaries. A Portal account the server already connected can remain connected; do not describe Back as signing out or undoing enrollment. Keep the previous workspace and setup step unchanged, and do not load the abandoned team's rules. Once activation has actually been dispatched, accurately show that it is opening instead of presenting Back as cancellation. Confirm that a fresh join still works and fast repeated Enter sends once. After rendered tests pass, hold an actual successful response from a disposable Portal/Host and verify existing work stays open until a new explicit setup action.

**Source slice:** Signed `b1c4dc55` on origin/main. Both held-response cases attempted a switch before the fix and stopped after it. Rapid Enter sends once. The Shell typecheck and 2,887 tests passed (10 opt-ins skipped). A real Portal late-reply rehearsal and native desktop remain open.

**Two-Portal rehearsal:** Signed `b1a5b27c` on origin/main. The rendered Shell waited on a real accepted enrollment while the old workspace was active on a different disposable Portal. Back canceled the UI wait; releasing the reply changed no workspace, requested no team rules, and left the accepted account intact. A new explicit sign-in reused that account and opened the sole eligible workspace exactly once. Run the isolated check with `tools/e2e/onboarding-workspace.e2e.mjs` and `--back-after-join` using a pinned provider-disabled rehearsal Host. Native desktop and deployment were not exercised.


## Prompt 186: Protect a newer Agent draft when a slash command finishes

**Why now:** A delayed `/goal show` result cleared a newer saved draft if someone typed while the command ran, including after they left and returned to the chat. The current text could still appear on screen even though the stored copy was gone. An ordinary message already fences its saved draft; slash-command completion had a separate path.

> Bind slash-command cleanup to the saved draft revision and the composer edits captured at submission. Successful completion may clear only that draft, and a failed command must leave its words intact. Preserve a newer edit when the user types the same words again or returns to the original conversation while the first command is pending. Do not retry the command or touch another chat.

**Acceptance:** Use a delayed, local-only command. Verify the unchanged successful draft clears, a failed one stays, same-word retyping survives, and reopening the chat after a different edit restores that edit. Assert one invocation, no normal message send, and no change to another chat. Then verify the same behavior in an isolated installed Agent profile without an external provider; native keyboard and process-restart evidence are separate from rendered tests.

**Source slice:** Signed `e347cebf` on origin/main. Both pre-fix draft losses reproduced; all four rendered cases, Agent typecheck and 2,719 selected tracked offline Agent tests passed (8 skipped). Exact installed and native verification remain open. No deployment.

**Restart rehearsal:** Signed `1d308644` on origin/main. A real local `/goal pause` saved successfully, then the test held its reply while the user moved between chats and wrote a newer draft. The draft survived in the on-disk profile after a full Host process restart, alongside the paused goal and a separate chat's draft. No model ran. The guarded Host used a pinned first-party Agent install for real storage; the UI was rendered from current source, not the installed bundle or a native window. The opt-in test is in `apps/agent/test/restore-reopen.test.tsx` with the `MINI_P186_HOST`, `MINI_P186_HOST_SHA256`, and `MINI_P186_APP_SHA256` variables. Exact rebuilt-bundle and native checks remain open.


## Prompt 187: Keep one Team Board reply through a live refresh

**Why now:** When another live refresh sees a committed reply before the original post confirmation arrives, the authors' task sheet appends it again and displays two rows. Rapid Enter can also start two separate posts before the submission control rerenders. Existing task-refresh checks count reads but not these reply timings.

> Let one explicit submission occupy the task's comment composer until it resolves. If live refresh and the post confirmation both return the same comment ID, render it once and keep the richer thread data already shown. Do not merge distinct IDs even if the text, parent and author match. A failed request must not silently publish again or remove the author's original text.

**Acceptance:** In rendered Team Board, send two Enter events within the same render tick and verify one request to the original parent. Have a disposable Portal commit the reply but hold the response; refresh the author's sheet, let another member react to the posted reply, then deliver the old response. Verify one posted reply at the original parent, one row with the fresh reaction, and the same server record for the second member. Reopen to verify the reply remains unique. Do not claim receipt recovery or backend idempotency for lost requests from these checks.

**Source slice:** Signed `509e45c7` on origin/main. Both failures reproduced before the fix. The rendered tests now show one POST and one row, with the fresher reaction retained. Team Board typecheck and 348 tests passed (5 opt-ins skipped). Two-member disposable Portal proof and native UI remain open.

**Two-member Portal rehearsal:** Signed `74d3ab22` on origin/main. The rendered Task Sheet issued one POST for two Enter events before repaint. The real disposable Portal committed the reply; while confirmation was held, a second member read and reacted to that exact reply. The author's live-refresh handler read from Portal and showed one reply with the reaction, and the older response could neither duplicate it nor remove the reaction. Reopening showed the same reply and the second member still saw the same IDs. The opt-in is `rendered_task_reply_live_refresh_on_disposable_portal` in the Portal tasks suite. Nineteen Portal tests and 348 Team Board tests also passed. Native desktop, deployment and lost-response receipts were not exercised.


**Comment composer and refresh follow-through:** Signed `9bbc7dd1`, `ef3b1511`, `12fdb25d` and `2655c1eb`. While a comment is sending, the author cannot change mentions or the reply target. An older read or error cannot hide a newer thread, a confirmed comment, or a teammate reply seen while a reaction refresh was pending. A failed refresh keeps the last loaded rows; Retry comments performs only a read. The full suite passed 351 tests after the first two commits; 14 focused tests and typecheck passed at the final tip. The existing two-member local Portal rehearsal also passed with current rendered Team Board and an unchanged test Portal executable. No native-window, deployment, or lost-receipt proof.

## Prompt 188: Keep dismissed Browser downloads out of stale history

**Why now:** Clicking Clear or removing a completed download could hide it, then immediately bring it back when an earlier history read returned. Reopening the popover before the dismissal save resolved could also reload the previous list.

> Ignore a history response that started before the current view dismissed completed downloads or removed an entry. A fresh popover opened while that dismissal is saving must wait before reading. Keep active downloads visible and private rows out of saved storage. Do not change file deletion, Browser engine events, or cancellation policy in this slice.

**Acceptance:** Render Downloads with a completed item and ongoing public and private items. Hold the history read, use Clear or the completed item's Remove control, then return the stale snapshot. The completed item must stay absent without hiding the active rows or saving private history. Separately close and reopen Downloads while the dismissal write is held; after the write succeeds, read the current list. Follow with an isolated real-Host storage rehearsal; failed storage, multiple windows and original native download callbacks require separate verification.

**Source slice:** Signed `babc2836` on origin/main. Both stale-read failures reproduced; three targeted regressions passed, along with Browser typecheck and 1,340 tracked tests (two skipped). Native, on-disk Host and deployment verification remain open.

**On-disk Host rehearsal:** Signed `98c3609f` on origin/main. In a private disposable profile, Remove stayed effective when a genuine earlier history snapshot arrived late and preserved an unrelated completed row. Clear then stayed effective while its storage write was held and the popover reopened. Both completed entries stayed absent after a Host restart; the public interrupted download remained as a failed entry, and the private entry never reached disk. The pinned Browser package supplied the app's storage identity and the UI rendered current source. The opt-in test in `apps/browser/src/ui/DownloadsAudio.test.tsx` uses the `MINI_P188_HOST`, `MINI_P188_HOST_SHA256` and `MINI_P188_APP_SHA256` variables. No downloaded files or real Browser engine were used. Failed writes, multiple windows, and native behavior are still open.


**Download indicator follow-through:** Signed `59e12e0b`. Opening Downloads clears the badge immediately. If a download arrives after the popover closes, the old open's delayed history reply no longer clears that new badge. The next explicit open still clears it. A red/green rendered test and 51 combined Browser checks passed; no real files or native engine were used.

## Prompt 189: Confirm the exact Portal pilot pause or resume

**Why now:** Staged rollouts reported success for a reply describing a different rollout, version or stage. A pause confirmation left open across a workspace switch could still submit, and an already dispatched action's late response refreshed the departed workspace. The promotion receipt prompts do not cover the pilot pause/resume controls.

> Show pilot pause or resume as complete only when Portal confirms the reviewed rollout, organization, app, version and requested stage. Bind both the dialog action and any follow-up refresh to the original active account and workspace. Do not retry an unmatched response, undo an accepted change, or change which copies are already installed.

**Acceptance:** In rendered Portal, hold an open pause while the workspace changes, and verify zero writes. Switch accounts after one dispatched request, then release its reply and verify no old-scope refresh or notice. Reject acknowledgments for a different rollout, version or stage; show the latest list without claiming success or retrying. Against a disposable Portal, confirm the exact pause and resume, showing the previous version to a pilot during pause and the new offer only to eligible pilots after resume.

**Source slice:** Signed `77b9fc50` on origin/main. Five regressions failed before the fix and passed afterward; typecheck and 760 Portal UI tests passed (24 skipped; independent Cargo-backed policy fixture excluded from this run). Real Portal offer-state and native verification remain open. No deployment.

**Disposable Portal rehearsal:** Signed `64734eaa` on origin/main. A stale pause dialog did not submit after the workspace switched. A fresh exact pause committed once; while acknowledgement was held, the pilot already saw the earlier offer, but the admin did not see a success notice until the matching response. A separate explicit resume made the new version available to the pilot alone. The non-pilot saw the earlier offer throughout, reopening did not resend, and history contained only create, pause and resume. Opt-in `rendered_catalog_pauses_and_resumes_one_disposable_pilot` passed alongside four staged-rollout APIs, 18 offline rollout UI tests and typecheck. No installed apps, native windows or deployed Portal were changed.


## Prompt 190: Preserve the keyboard focus the user chose during session restore

**Why now:** A restored workspace or layout announced success and then retried moving keyboard focus for up to 2.5 seconds. If someone had already focused a field while the pane was loading, the late iframe would steal their keyboard focus mid-entry. The screen-reader announcement also claimed focus had moved when it had not.

> Keep automatic focus for an untouched restored workspace. Stop the pending focus transfer once the person starts interacting or another control receives focus, including while waiting for a pane to appear. Keep the restoration announcement separate from focus; announce what was restored without claiming the active pane has focus. Do not change the explicit keyboard command behavior in this slice.

**Acceptance:** Focus a text field before the announcement, then repeat after the first frame retries begin. The field must retain focus and its text, and a later blur must not restart the automatic transfer. An untouched session still focuses its pane when the frame appears. Repeat with actual keyboard input in an isolated browser Shell and, separately, a native Mini test window only when authorized.

**Source slice:** Signed `49041c88` on origin/main. Two rendered focus-loss regressions reproduced and passed after the fix. Shell typecheck and 24 focused tests passed. The full Shell suite was not verified: it attempted a connection to an unverified host and was stopped. No native window, production change or deployment.

**Real keyboard rehearsal:** Signed `90f51f22` on origin/main. In an isolated headless Chrome profile, real trusted key events reached the draft exactly once when typing started before the restore announcement and when it started during the wait for a delayed iframe. The draft held focus and all its text; a fresh untouched case focused the restored pane when it arrived. The fixture rendered current Shell source at localhost only, with no Host or external page requests. From `ui/shell`, run `node ../../apps/editor/test/run-browser.mjs src/frame/resumeFocus.browser.mjs`. Native/window-manager and screen-reader speech were not exercised. The prior full Shell run was not retried.


## Prompt 191: Prevent stale reads from undoing what Notes just showed

**Why now:** Reopening History could display a current revision list, then lose versions or show an unrelated error when an earlier request finished. A late Trash refresh could also make a restored or permanently deleted note reappear only in the interface.

> Only let the current note's latest History request update its list or error. Closing History or changing notes abandons the earlier read. For Trash, discard reads that predate a confirmed local mutation, without discarding the updated local list. Do not fetch or replay a write merely to make an old view current.

**Acceptance:** Hold a History request, close and reopen the same note, and then return either a shorter list or a failure after the fresh result. The fresh view must stay correct. Hold a Trash list while restoring and permanently deleting in two cases. Neither confirmed change may be undone in the interface, and each action must make one request. Follow with a disposable Host check using two Notes windows; do not claim concurrent storage behavior from rendered tests.

**Source slices:** Signed `a749245f` (History) and `4fcf4864` (Trash) on origin/main. Four rendered regressions reproduced before the fixes. Typecheck and 199 offline Notes tests passed after History and Trash (three skipped). No native or deployed verification.


## Prompt 192: Keep cleared Browser history gone across windows and restart

**Why now:** A late History response repopulated rows after confirmed deletion, and a visit still waiting to sync was posted after the user cleared it. The source fixes cover those races in one Browser view; this is not the Downloads history in P188.

> Carry the history deletion assurance through two isolated Browser views on one disposable Mini Host, then reopen the same test profile after a normal Host restart. A clear should discard older queued visits without recording them later. A failed or lost reply should leave the action unconfirmed, not resend or report success. Review the separate project-profile bulk delete path for the same delayed-read problem without widening the deletion to unrelated profiles. Leave production history, tabs, cookies, bookmarks and profiles untouched.

**Acceptance:** Give each of two test Browser views distinct synthetic history. Hold one old list and an unsynced pre-delete visit; clear either one row or all in the other view, then release the old read and run normal flush. After a fresh read and restart, verify the deleted visits are absent from both Browser and Host stores, later visits remain, and no private visit was written. Separately remove one test project profile's history and verify the other project and personal history stay intact. In a lost-response case, inspect Host state without another delete request. Reuse the existing guarded Host fixture and installed Browser test profile where compatible; keep rendered, installed and native coverage distinct.

**Source slices:** Signed `f9296bab`, `9e664ba1` and `88f3858a`. Five red/green rendered cases cover old reads after single/all deletion, delayed sync after single/all deletion, and a duplicate clear attempt during a lost confirmation. 63 focused Browser tests, typecheck, and the full tracked Browser suite (1,356 passed, three opt-ins skipped) passed. No two-window, Host restart, live deletion or native run for this prompt yet.


**Guarded Host restart rehearsal:** Signed `926d4894`. The current rendered History page used one Browser view identity and read back the real Host list through a second authenticated Browser view. One clear deleted the old history from both stores; a pre-clear response was held until afterward and an unsynced visit was never mirrored. A new public visit survived a Host restart with a different PID, and the private fixture visit never appeared. The existing pinned Browser package supplied identity/storage, not the UI. Four clean opt-in runs and 45 focused offline tests plus typecheck passed. Run `src/history.host.test.ts` with `MINI_P192_HOST`, `MINI_P192_HOST_SHA256`, and `MINI_P192_APP_SHA256`. Two independently rendered windows, project-profile bulk deletion and genuine lost-response restart behavior remain open.


## Prompt 193: Verify Portal app settings stay in the intended organisation and level

**Why now:** While saving app settings, text and an already-open JSON editor stayed editable. An open Reset confirmation could also submit after the settings view had changed, and an old save response reloaded the current organisation.

> Verify that saving or resetting applies to the exact account, app, organisation, workspace or project the admin was reviewing. Keep read-only controls visibly read-only, and show only one pending save. Leaving the view must abandon an unsubmitted reset; an accepted old-scope save must not reload or overwrite another view. Do not change live settings or attempt to undo a request that was already accepted.

**Acceptance:** Use a disposable Portal with two settings scopes, a writable admin and a read-only teammate. Confirm that a pending save does not let another edit or second click into the same request. Change scope before confirming Reset and verify neither scope was written. Start a new save in the first scope, delay confirmation and switch; prove only its reviewed values were saved, while the second view shows its exact inherited/overridden state. Repeat with same-named projects in different workspaces and a failed confirmation. Keep real Portal and native UI coverage distinct.

**Source slices:** Signed `5a1db96f`, `d644397a` and `bfae280e`. Rendered tests demonstrated read-only text, disabled busy JSON controls, one rapid save, zero reset writes after an organisation switch, and no reload from a completed old-scope save. 21 focused Portal tests, typecheck, and 764 offline Portal tests passed (25 opt-ins skipped and the separate Cargo-backed policy fixture excluded); the disposable Portal rehearsal is still open.


**Disposable Portal rehearsal:** Signed `2e4d8fe4`. Rendered settings used a real localhost Portal with two projects named Mini 1.4 in separate workspaces. A stale Reset did not write. Two rapid clicks made one exact project save, and its response was held until after a switch to the other project. The other override and organisation default stayed unchanged, and a real read-only guest saw the saved setting without receiving an enabled editor. The audit confirmed one new write on the intended project. Ten Portal integration tests, 13 offline settings tests and typecheck passed. Failed/lost confirmation on the real connection and native UI remain open.


## Prompt 194: Verify Dashboard Agent handoffs and widget previews without running a model

**Why now:** Dashboard could submit twice before the composer repainted, clear an unrelated draft when a suggestion was chosen, or fall back to a second handoff after an uncertain result. The widget builder could display old action data or errors after the selected action or input changed.

> Rehearse Dashboard Ask and the widget builder in an isolated Mini Host and rendered Shell with a scripted, local intent recipient and two harmless read-only fixture actions. Keep the exact submitted question separate from the next draft. Distinguish no handler from denied or unknown confirmation. Never reroute an uncertain request, automatically resend, call a model, or let an old action preview enable saving under another input.

**Acceptance:** Double-submit a typed request, then type another and cancel the first; the next draft remains. Send a suggestion with a private draft still in the field; only the suggestion reaches the test recipient. Simulate an accepted delivery with a dropped reply and a distinct explicit denial; neither opens a second route or dispatches another action. Only explicit no-handler status uses the existing direct route. Verify a rapid widget-building click creates one pending request and shows the approval location. Hold a preview response while changing action/input; it must show neither old data nor old errors, and a fresh read must enable the correct preview. Use no production or provider sessions.

**Source slices:** Signed `2d28188a`, `e0e6b42f`, `6242fb7a`, and `eef5c370`. Rendered and stub-transport regressions plus typecheck and all 321 offline Dashboard tests passed. No actual Shell routing, installed-app or native UI verification in this batch.


## Prompt 195: Verify Agent chat creation and deletion confirmations in an isolated profile

**Why now:** The worktree form could issue two creation requests from rapid input. A rapid double click could submit deletion twice, and deletion could start before the related notes and files preview returned.

> Verify the UI sends one creation or deletion request per explicit confirmation. Keep a pending creation tied to the displayed branch and base, leave form input available after an unconfirmed result, and do not retry automatically. Show that unavailable related-data preview does not initiate optional cleanup. Reuse the existing checkout and a fake git adapter; use only synthetic chats. Do not create a worktree or delete data in a real profile.

**Acceptance:** Hold the synthetic git request while clicking Make thread and submitting the form; record one set of exact inputs. On refusal, no second creation and the title remains. Hold the deletion preview and try to confirm; count zero requests. If the preview fails, explicitly confirm a synthetic chat-only deletion and show one request with both optional cleanup flags off. Repeat in the isolated Host profile when possible, without a provider or native window.

**Source slices:** Signed `15b670a8`, `d0637f4c` and `1065f550`; 42 focused Agent UI tests and typecheck passed. Git, worktree creation and deletion in the new regressions were stubbed.


## Prompt 196: Verify one workspace creation and one project check-in per confirmation

**Why now:** Enter and the button could submit the same workspace or project name twice. Check-ins could also double-post, and navigating to another project could carry a description into that project's open form.

> Rehearse creating a workspace with a synthetic name and posting an update to one of two same-named projects on a disposable local Portal. Keep the reviewed values visible until the reply. A failed or uncertain response must not clear them or retry automatically. When changing projects, clear the open composer before accepting another explicit post.

**Acceptance:** Submit twice in one tick and count one workspace write. Repeat with a check-in while delaying the reply, checking that one post appears under the right project and does not affect its neighbour. Switch project while typing and prove the old text did not carry into the other composer. Exercise a missing reply after the server accepts the update and confirm storage by reading only. Do not use deployed settings or real collaborator data.

**Source slices:** Signed `532abb7a`, `77486471` and `a2884b39`. 26 focused Portal tests, 768 offline Portal tests, and typecheck passed (26 opt-ins skipped; the separate Cargo-backed policy suite was excluded). Real create and check-in receipt verification are open.


**Disposable Portal rehearsal:** Signed `d6f79379`. Rendered Portal dialogs sent exactly one workspace create and one project check-in. Two projects named Mini 1.4 kept their drafts and stored updates separate. After the test withheld confirmation for the committed check-in, the form kept its text and made no second request; a read returned exactly one update in the intended project and none in its neighbour. Seven Portal integration tests, two opt-in UI cases and typecheck passed. The missing reply was simulated at the client boundary; no native or deployed Portal was tested.

**Follow-up:** Signed `f4022c60`. Switching away dismisses pending destructive confirmations for both check-ins and milestones. Tests switched between same-named projects, asserting zero old deletion requests and one exact current-project deletion after fresh confirmation. 770 offline Portal tests and typecheck passed (28 opt-ins skipped; separate Cargo-backed policy suite excluded).


## Prompt 197: Recover the exact receipt for a project check-in

**Why now:** A connection can drop after Portal stores a check-in. The reviewed UI change keeps the draft and shows recent posts without resending, but matching text or an empty recent list cannot establish whether this exact request was recorded.

> Add an operation receipt scoped to the signed-in author, organisation, and exact project. Prepare one operation identity and persist it with the reviewed payload before submitting. Let the author check that exact operation without sending another post. Support older Portals with the read-only recent-post list and an explicit uncertainty warning rather than guessing from text, titles or timestamps.

**Acceptance:** Use two same-named projects, two authors and identical post bodies. Drop the reply after an accepted post and reopen Mini; confirm only the exact original receipt and one stored update. Repeat with a request that never arrived; require a fresh explicit action, reject conflicting contents using the same operation identity, and never repeat a write automatically. Prove that a lost author permission or switched account/project cannot reveal the original receipt. Verify older Portal fallback and normal successful posting with disposable data.


## Prompt 198: Keep workspace access decisions tied to the reviewed request

**Why now:** The merged Portal has **Approvals** and **My requests** for workspace access. At `a83d24919`, both views open a global confirmation without dismissing it when the originating account, organisation or request changes. After an unconfirmed decision or withdrawal, the views offer no exact read-only recovery. The existing Portal tests verify authorization and final decisions; they do not exercise a stale open confirmation across views or recovery after a lost reply.

> Bind **Approve**, **Deny**, and **Withdraw** confirmations to the exact visible request, actor, account, organisation, and workspace. Dismiss an unsubmitted confirmation when that context changes or the request is no longer pending. After a missing or conflicting reply, refresh the exact request with a read-only check before allowing another action. Distinguish an observed outcome from an unavailable one: a missing row is not proof of withdrawal. Use existing server authorization and audit rules; never expose the decision-maker to requesters or reveal another workspace's queue.

**Acceptance:** Rehearse with a requester and two authorized managers in disposable Portal sessions. Open a confirmation, switch to a different account or a same-named workspace, and verify no write from the abandoned dialog. Test withdraw-first and approve-first; verify the first definitive outcome persists, membership changes at most once, and the loser sees the outcome rather than a generic retry. After a lost committed reply, reopen and verify without reposting; when recovery is unavailable, say so without guessing. A newly submitted request needs a new explicit review, and old confirmations cannot act on it. Verify requesters cannot read manager identity or other teams' requests. No production Portal or real account.


## Prompt 199: Keep queued Mini app handoffs in their original workspace

**Why now:** At the merged design baseline `a83d24919`, Shell's intent chooser keeps an app ID, handler choices and payload in its queue, but the queued record does not visibly bind an account or workspace. The Host checks the sender and recipient against the delivery context. Confirm whether a queued choice is cancelled by the actual workspace switch path before changing either layer. Existing focused Shell tests cover two successive choices, not a workspace switch.

> Verify an open chooser and a second queued intent while moving between two disposable workspaces that both have the same mini-apps installed. If an old choice survives the move, tie it to its originating account, workspace and source pane. Cancel or pause the outgoing request without forwarding its payload, remembering a different workspace's choice, silently opening Agent, or sending on reconnect. Preserve the originating app's private draft where supported. Revalidate the context when delivering, not just when showing the picker.

**Acceptance:** Use harmless fixture text and a scripted recipient, no model provider. With one choice open and another waiting, switch to a different workspace before attempting to approve. The new workspace must receive no data or action. Repeat with a deliberately delayed handler list, a remembered handler, source-pane closure, and a same-named second workspace. A newly composed handoff in the new workspace still goes to the exact chosen fixture once. Separate chooser cancellation before sending from an uncertain reply after a send. Use an isolated profile, prove the installed flow when possible, and never touch the running Mini.


## Prompt 200: Keep Library's Installed tab usable when the catalogue is unavailable

**Why now:** At `a83d24919`, Library checks whether its catalogue is loading or failed before reaching the Installed tab, even though installed rows come from the host's workspace inventory. A first catalogue failure can therefore replace the whole installed list. Existing rollout and trust prompts cover policy and version review, not keeping installed-app controls usable during a catalogue outage.

> Load and render the Installed tab from the installed inventory even when catalogue status is delayed or unavailable. Keep names, installed versions, scope, settings and actions that the local Host can verify. Distinguish last-known rollout information from confirmed current policy and never infer that an app is up to date, unblocked, or eligible for reinstall from missing catalogue metadata. Keep update and install review semantics unchanged.

**Acceptance:** Use an isolated Mini profile with a built-in app, a Portal-installed fixture and distinct local inventory/catalogue responses. Open Installed on a slow and then failing first catalogue read; installed rows remain visible once inventory returns, and verified local settings are reachable. A real inventory failure has its own retry and isn't shown as an empty list. Restore catalogue access and confirm only the correct version, source and context gain block or rollback details; switching accounts while refresh is pending must not carry the old workspace's notices. Updates must never report “Everything is up to date” when the catalogue could not check. Reuse existing dependencies and deploy nothing.

**Verified local slice:** Rendered Library tests hold and fail the catalogue while an installed app stays visible and its Settings stays openable. A known update stops being actionable after a failed refresh, and retry does not bring back a withdrawn offer. 32 targeted tests and Shell typecheck passed, with one separate opt-in test skipped. No package installation, native check, deployment or push. Cross-account late notices and independent inventory failure remain open.


## Prompt 201: Keep a Focus block draft with its workspace

**Why now:** Focus reloads the timer, presets and recent sessions on a workspace switch and ignores old reads. Its setup title, preset editor inputs, selected preset index and celebration are separate state that the switch handler does not reset. The existing 27 Focus UI and worker tests pass, but their workspace cases cover reload and stale reads rather than those unsaved controls.

> Verify the actual switching behavior, then bind unsaved Focus-block and preset inputs to their originating workspace. Start with in-memory drafts only; keep an unfinished draft available when returning to its workspace, without saving it or showing it in another workspace. Reset or scope transient session announcements and never apply a preset by list position after a workspace change.

**Acceptance:** In two disposable workspaces, type a focus title and change the preset name and minutes without saving. Switch away while an old request is pending. The new workspace must show its own setup and preset, and sending a new focus block must use only that workspace's values. Return and see the original unsent draft if the panel is still open. A delayed completion in the old workspace cannot change the current timer or announce completion in the new one. Use synthetic sessions, no provider or production profile.

**Verified local slice:** A rendered Focus pane previously carried all three draft fields across a workspace switch. It now opens the second workspace with its own setup, sends only the second workspace title and scope, and restores the first workspace draft on return. A reordered list keeps the selected preset by its value, and an old completion reply does not appear in the new workspace. 41 focused tests and typecheck passed. No installed/native check, deployment or push.


## Prompt 202: Save a Schedule event only once and keep its reviewed audience

**Why now:** Schedule's event editor reads rendered busy state before submitting. Enter, form submit and the footer button share that handler, and the reviewed fields are still editable while the first write is unresolved. Existing Schedule tests cover dates, recurrence, overlays and widgets, not multiple live dialog submissions.

> Reproduce rapid creation of one event in the rendered editor, then make the explicit create, save and delete actions synchronous single-flight. Keep the reviewed title, time, repeat choice and audience visible and locked while that operation is pending. An uncertain response must preserve the draft and never resend automatically. A response from an abandoned dialog must not close a different editor or change its audience.

**Acceptance:** In a synthetic rendered editor, submit Enter and click before repaint and observe only one create for the exact reviewed event and audience. Double-confirm deletion of one recurring occurrence and observe one operation; the other occurrences remain. With two disposable workspace profiles, hold a confirmation, switch scope, and prove no second write or old-draft carryover. On an unconfirmed result keep the original draft and show a next step that does not claim success or failure. A collaborator sees exactly one shared event, while an Only me fixture never appears in the shared view. Do not create any real calendar event, invitation or notification.

**Verified local slices:** The rendered editor now sends one create for rapid Enter and click, and one operation for a rapid recurring-occurrence deletion. Inputs and audience stay fixed while pending; an unconfirmed reply keeps the draft. In a two-workspace mock-room test, switching removed the old editor before the replacement loaded, and a held old acknowledgement did not submit or close the second workspace draft. 114 Schedule tests and typecheck passed. Real Portal membership, installed Mini, and safe publication remain open.


## Prompt 203: Review a model change before resuming a paused Agent goal

**Why now:** The Agent controller can replace an unavailable picker value with the current default model after catalogue refresh. The goal Resume command then sends a continuation as long as a model exists. Verify whether that permits an already reviewed paused goal to resume on a different model without a separate decision. This is distinct from P62's model comparison, changing a cross-team goal, or replaying an interrupted tool action.

> Preserve the exact last model and provider identity for a paused goal. If that identity is gone, disabled or no longer allowed, leave the goal paused and explain the reason. Show an eligible replacement with its provider, applicable limits and what happens to existing approvals. Require the owner to explicitly choose that replacement for the next turn. Distinguish the default for a new chat from the model used for an existing goal, and do not change any workspace defaults or permissions.

**Acceptance:** In synthetic fixtures, pause after a known checkpoint on model A. Refresh a catalogue that lists B as default with the same display name and no A. Reopen and press Resume: zero model or tool calls and the checked goal remains paused. Cancelling keeps the draft and original run history. Review B explicitly and run one new turn with the current workspace limits and no inherited model-specific approval; refuse if policy or catalogue changes before confirmation. If A returns unchanged, ordinary Resume behaves as before. Do not invoke a real model, send outside the test profile, or alter interrupted-tool recovery.

**Route-identity fixture:** Give A and B identical friendly labels, but different provider IDs and scripted counters. Opening, changing or dismissing the picker must dispatch nothing. Use the verified provider labels in the review; show funding only if known, otherwise say it is unknown. Selecting B is not itself a resume. Only the later explicit, still-current confirmation may send one turn on the reviewed route. Do not alter another provider configuration or treat a preference for a particular billing route as a product-wide default.

**Verified local slices:** With scripted providers, a goal remains paused if its original route disappears before clicking Resume or while waiting for a slot. Inspector shows the exact old and new routes. Opening or cancelling sends nothing, and a changed selection invalidates an open review. Confirmed replacement starts in read-only mode on the reviewed provider without fallback. 87 focused tests and typecheck passed. No real provider, billing, native Host, deployment or push.


## Prompt 204: Review external Editor changes before saving over them

**Why now:** Editor warns about external changes when a tab has unsaved work, but the merged source's **Keep mine** only clears the warning and normal Save writes without a reviewed disk revision. An Agent, teammate, or second editor can change the same file between opening it and saving. This is about files on disk, not online Notes conflicts or an app install.

> Keep the local draft and exact last-seen on-disk revision separate. When another process changed the file, show a small comparison and allow continuing the private draft, loading the disk version, or intentionally replacing a specific reviewed revision. Prevent ordinary Save or Save & Close from silently overwriting an unreviewed change. If Host lacks an atomic conditional-save capability, offer Save a copy instead of claiming a timestamp check alone is safe.

**Acceptance:** With two synthetic editors using one disposable file, type a draft in one, save a different version in the other, and verify the first Save preserves both. Change the disk file again while the overwrite review is open; the stale confirmation cannot write. A fresh explicit review can replace only the exact compared version, or Save a copy keeps the original intact. Preserve newer typing that started after save was dispatched, and never reload or save into another tab or workspace. Test local draft recovery with disposable Host storage but no real user files.

**Verified local slices:** Editor blocks ordinary Save after a detected disk change and offers Save a copy using the create-only Host contract. A rejected name keeps both versions; a successful copy leaves newer edits in the original draft. Switching workspace closes the pending copy dialog and ignores its late result. 28 focused tests and typecheck passed with a mocked filesystem. Upstream Banner adaptation applies in a temporary index and is not yet tested on the upstream checkout. Undetected concurrent changes, conditional overwrite, comparison and real Host proof remain open.

**Additional local verification:** Before writing, Editor checks disk contents even if file size and timestamp are unchanged. Compare versions is read-only; a reply from a tab the user left is discarded even if they return to that tab. A second disk edit after comparison survives ordinary Save and the newer draft stays open. The added regression passed alongside 38 focused tests and typecheck. The filesystem was mocked. This does not provide atomic protection against a write between the final read and write; real Host verification and publishing are open.


## Prompt 205: Keep Check-ins typing when a suggested draft arrives late

**Why now:** In Check-ins, requesting a task draft could overwrite newer typing when the task list came back. This happens before posting and is distinct from Portal's check-in receipts in P196-P197.

> Protect the current check-in text and health setting while Draft from my tasks is loading. If the draft changed, leave it as written and explain that the suggestion was not applied. Discard late results and errors from a workspace the user left. Keep the normal draft action when no edits intervened, and use only synthetic tasks and workspaces.

**Acceptance:** Hold the task-list response and type in the draft or change health. Releasing the response must keep the newer inputs. Switch workspaces with a request pending and prove both late success and failure leave the second draft alone. With no intervening changes, the normal action should populate the form. Verify no post, storage write, or Agent call occurs in the regression.

**Verified locally:** The rendered test reproduced newer typing being overwritten before the fix. The corrected app preserved the draft, including after an old workspace's success or failure. Normal drafting still works. All 66 Check-ins tests and typecheck passed with mock tasks and workspace events. Manual health, real Host, and publishing still need separate verification.


**Health follow-up:** The rendered test also confirmed that a manually selected Off track stays selected when a task suggestion arrives later. All 67 offline Check-ins tests passed at that checkpoint.


## Prompt 206: Keep newer Check-ins typing after an earlier post is confirmed

**Why now:** The Check-ins mini-app cleared the composer when a post finished, even if the user had already typed their next check-in. This is about applying a confirmed response, not Portal lost-reply receipts (P197) or generating a draft (P205).

> Bind each confirmation to the exact submitted draft and the workspace that started it. On success, clear only the unchanged submitted draft. Keep any newer edits; do not move the submitted check-in or its notice into another workspace. Leave the existing post and optional snapshot destinations as reviewed. Do not add an automatic retry.

**Acceptance:** Delay the first confirmation, type a second draft, and confirm one stored record for the first text with the second draft still open. Repeat while switching workspaces and prove that the stored record, notice and draft do not appear in the wrong place. Verify ordinary success with unchanged input and, separately, use a disposable Portal with two test members to check the actual post and optional snapshot without a live notification.

**Verified locally:** The delayed confirmation originally cleared newer input in a rendered test. It now keeps it and confirms the first record only. In the workspace-switch fixture, the original record was written once to its original mock store, and neither its text nor its notice appeared in the new workspace. All 69 offline tests and typecheck passed. Real Portal, snapshot and publication remain open.


**Mock Portal follow-up:** A simulated snapshot refusal preserved the posted check-in and newer private draft. There was one post and one snapshot attempt for the original text, with no retry. All 70 offline Check-ins tests passed. The mock did not validate the Portal request schema; Prompt 207 covers that separately.


## Prompt 207: Make Check-ins snapshots use Portal's project-scoped contract

**Why now:** The Check-ins helper sends a structured body with scope nested under share and uses a board kind in Release gates. The Portal create endpoint expects a content string and top-level workspace/project identifiers, and does not accept board as a snapshot kind. The SDK and Host proxy do not translate those fields. Existing mock tests accept the old shape, so they do not prove a real share succeeds. This is distinct from P206's late-confirmation handling.

> Add a disposable Portal test of the existing, explicitly selected Check-ins snapshot action and Capture release snapshot. Once the current failure is reproduced, align Check-ins to the actual Portal contract. Use supported content and kind, and require the exact reviewed project or workspace audience. Keep snapshot and check-in outcomes separate; if the optional snapshot fails, report that the check-in already saved and never post it again automatically. Do not fall back to an organization-wide or public link, change permissions, or include content the user did not review.

**Acceptance:** In an isolated Portal, prove one scoped snapshot opens for an entitled synthetic teammate and is absent for a synthetic teammate outside the workspace or project. Use two identically named projects to detect scope mixups. Confirm the optional snapshot contains only the submitted update, not newer typing, and that a refusal does not make a second post. Verify the release snapshot has the reviewed readiness content with a supported kind. Confirm no snapshot when the option was unchecked or scope is absent/stale. Use only synthetic accounts, with no live notifications or deployment.

**Status:** Source contract mismatch confirmed; real Portal reproduction and implementation pending. No snapshot or project update was sent during this review.

**Verified locally:** Reproduced the original Portal rejection, then corrected the Check-ins request. In a disposable Portal the intended teammate opened the exact submitted note and release report read-only; an outside teammate was denied. The report included readiness counts but not the underlying task title, and the similarly named project received nothing. The refusal control recorded one check-in and zero snapshots without losing newer typing or reposting on reopen. Missing release evidence prevents capture. Three opt-in Portal cases, 73 offline tests at the last product-code checkpoint, and typecheck passed. Native, recipient UI and publication remain open.


## Prompt 208: Run a recipe once per click sequence

**Why now:** A rapid second click could launch the same recipe before the Run button disabled. The sidebar also tracked one busy recipe, so finishing one could re-enable another that was still running. This is about manual launches, not scheduled-run admission.

> Block repeat launch of the same recipe while its earlier manual run is pending. Keep independent recipes usable and show each pending run on its own control. Do not change permissions, start an Agent in tests, or retry an uncertain operation automatically.

**Acceptance:** Render the recipe detail and sidebar, hold the first run, and click Run twice before repaint: exactly one call carries the original inputs. Hold two different sidebar runs; resolving one must not re-enable the other. After completion a fresh intentional action is allowed. Follow up separately for simultaneous launches of the same recipe from more than one window.

**Verified locally:** Detail and sidebar regressions reproduced duplicate calls before the fix. They now permit one pending call per local control or sidebar row, with two independent rows staying correctly disabled. All 160 offline Recipes tests and typecheck passed. The runner was mocked; native, cross-window and publication remain open.


## Prompt 209: Keep Files comparisons tied to the checkpoint on screen

**Why now:** A slow comparison for one checkpoint could be shown under a different selected checkpoint in Files Rewind. This is separate from Editor save conflicts and Portal backup restore receipts.

> Show a comparison only for the active checkpoint, and clear it when selecting Current file or closing the panel. Drop stale reads and errors instead of changing what the user is reviewing. Do not change the restore target or write a file when inspecting.

**Acceptance:** Hold checkpoint A's comparison, select B, then finish A: only B's comparison may remain. Repeat while selecting Current file and while closing and reopening Rewind. Confirm obsolete errors never appear in the new view. Use synthetic files and checkpoints for real Host follow-up.

**Verified locally:** The mocked rendered tests reproduced old comparison text replacing the current selection and now pass. Selecting Current file or closing and reopening dismisses a late error. All 67 offline Files tests and typecheck passed. Real Host and publication remain open.


## Prompt 210: Restore only the checkpoint and file version you reviewed

**Why now:** Files Rewind could dispatch two restores on a fast double-click. It also replaced a newer edit written after the comparison, although a safety checkpoint kept those newer bytes. This concerns local restore writes, not the comparison display (P209), Editor saves, or Portal backup receipts.

> Show the exact comparison in the restore confirmation, bind the action to that checkpoint, path and reviewed version, and refuse a known intervening change. Ask for a fresh comparison rather than replaying. Keep one request pending at a time. Preserve the previous file in the safety checkpoint when a fresh review is restored. Do not claim that preflight makes writes atomic against other applications.

**Acceptance:** Review B against saved checkpoint A in a disposable file. Have a second writer save C before confirmation; the old confirmation must refuse, leaving C and the checkpoint list unchanged. A fresh comparison and explicit restore may replace C with A and must retain C as the safety checkpoint. Confirm that a rapid double-click only sends one request. Verify on an isolated installed Host before treating the flow as released.

**Verified locally:** A rendered Files test using the real Files worker and a test-only adapter to one temporary file passed the stale refusal and fresh restore. A separate rendered test reproduced and fixed the duplicate request. All 70 local Files tests and typecheck passed. Native Host, arbitrary concurrent-write atomicity, recovery after a lost confirmation, and publishing remain open.


## Prompt 211: Keep a Bot Work report edit tied to the exact held run

**Why now:** Agent's Work page displays an editable held report but passes only task ID and edited text through the controller. The worker re-reads the task and uses whichever held run is current when it sends the report. Portal already accepts a run and report hash for the final move, but the screen's reviewed identity is not carried to that move. Refreshing a changed held report can also replace typing in the Work page. This is distinct from retry verification (P159-P160) and cross-team delivery records (P100).

> Bind Post report to the exact held run and report revision shown in the Work page. If the report changes before the click or before acceptance, do not post or finish a different run. Keep typed changes private and clearly separate from the new held report; require a separate fresh review. Show refusal without rerunning work or discarding a newer held report. Leave the rules for which tasks require approval unchanged.

**Acceptance:** Use two synthetic held run revisions for one task, including identical text with different run IDs. Recheck the fresh report before any post. A stale review sends zero reports, keeps the newer run waiting and retains authored text for the user to copy. The first intentional post on the fresh view sends exactly the displayed edited text once. Simulated delay and a read-only reopen must not start a model, post, or change task state. Use only a scripted fixture and, if needed, an isolated Portal with synthetic accounts.

**Status:** Source gap verified; the rendered and Portal proofs are pending.

**Verified locally:** The Work page sends the exact reviewed run and hash. A replacement with identical text leaves the old edit in a private field, and reviewing the current report does not post. The core refuses a review from a different run while keeping the current report waiting. Rapid double-click sends one request in the rendered fixture. All 162 focused tests and typecheck passed. Direct headless caller, real Portal, native and publication remain open.

**Background action follow-up:** The read-only held action now returns the reviewed run and hash, and Post requires that identity as well as the edited text. A text-only request now stops without posting. No tracked production caller uses text-only Post; any external caller should refresh held and submit the returned reviewed value. The Work, controller, worker and scheduler fixtures passed 194 focused tests and typecheck. Real Portal and installed/native proof remain open.


## Prompt 212: Keep new typing after returning to Browser's address bar

**Why now:** Browser delays closing suggestions after blur. Quickly refocusing left that old timer active; it could hide text the user just typed and make Enter act while the field looked idle.

> Tie pending dismissal to the current focus session. Cancel it when focus returns or the field closes, and preserve freshly typed text and suggestions. Normal blur should still dismiss. Keep keyboard selection, text completion and the selected tab's navigation behavior unchanged.

**Acceptance:** Focus the address bar, briefly leave it, refocus immediately, and type a new address. After the first blur delay, the new address and suggestions are still visible. Enter requests only that address, once; the final blur dismisses normally. Use synthetic address and stubbed navigation in the focused test, then separately verify the native Browser view.

**Verified locally:** Rendered tests reproduced lost typing and verified the newer address after refocus, one navigation request to it, and normal dismissal. All 33 focused Browser tests and typecheck passed. Native and publication remain open.

**P211 joined proof (December 8):** A rendered Agent Work page called the real headless Agent worker against a disposable Portal. A stale review of A made no write and preserved the edit privately. Reviewing and posting B wrote one exact comment that a separate teammate could read. The test bypasses the desktop controller and reads the teammate's comments via Portal API, not native UI. The separate Portal server checks and 194 focused Agent tests remain distinct. Nothing was published.


## Prompt 213: Let Browser finish composing address-bar text before navigating

**Why now:** The address bar treated Enter as navigation even when an input method was using it to accept a candidate character. This is distinct from the address-field refocus timer (P212) and content typing in the Browser engine.

> Let the keyboard input method handle its own keys while it is composing. Keep the address field focused and do not navigate or ask Agent until the user presses a separate Enter after composition finishes. Preserve ordinary keyboard shortcuts and suggestions outside composition.

**Acceptance:** Simulate an Enter used to commit composition, then an ordinary Enter: the first should not navigate, blur the field, or cancel the input event; the second should request the completed address exactly once. Cover the platform fallback composition key event. Follow up with an actual input method and fixture page in an isolated Browser window.

**Verified locally:** The rendered regression reproduced an early navigation. The fixed handler lets composition events through and commits once on a separate Enter. All 34 focused Browser tests and typecheck passed. Actual keyboard input, native Mini and publication remain open.


## Prompt 214: Keep Find in Page tied to the current tab and query

**Why now:** Browser could run a delayed search after Find closed or show an older search error over the current query. A tab switch also left the old Find panel active. This is separate from address-bar suggestions (P212-P213).

> Cancel pending Find work when the panel closes or the active tab changes. Apply results and errors only to the current query on the original tab. Show that a search is pending rather than prematurely saying there are no matches. Enter should run the current query once even if typing scheduled a search.

**Acceptance:** Close Find during its search delay and observe one clear, no late search. Hold an older request, type a new query, then return the old error; the new match count must remain authoritative. Switch tabs while waiting: close Find, clear only the original tab and do not search or focus the new tab. Rehearse against a disposable native Browser window separately.

**Verified locally:** Rendered red/green checks cover close, new query, early Enter and active-tab change. All 37 focused Browser tests and typecheck passed. Engine requests were scripted; native highlights and publishing remain open.


## Prompt 215: Restore a trashed note once per click sequence

**Why now:** During a slow Restore from a note in Trash, a double-click could issue two restore requests and show two success messages. This is separate from stale Trash refreshes and shared-note conflict recovery.

> Hold one pending Restore per workspace and note. Use the same guard for the Trash button and Undo. An earlier workspace must not surface its failure in a different workspace. Do not run an automatic retry.

**Acceptance:** In Notes, open a trashed note, hold its restore response, and click Restore twice. Verify one request, one success message, and the exact restored note. Keep existing Undo and normal Restore behavior. Also verify explicit retry after failure and that separate notes remain independent; those two checks remain open.

**Source verification:** The rendered regression failed with two requests before the fix; afterward all 203 offline Notes tests passed and typecheck passed. Three opt-in Portal tests were skipped. No native test or push.

**Follow-up verification:** A refused restore waits for a new click and does not retry on its own. A second note can restore while the first waits; the first reply does not replace the second note in the editor. All 14 focused Notes tests and typecheck passed.

**Worker proof:** With the Notes UI wired to the real Notes worker and fixture storage, a double-click reached the worker once and produced one guarded write. The note was absent from Trash and present in the live list before the delayed reply; the UI showed success only after delivery. 30 focused tests and typecheck passed. This is not a packaged Host test.


## Prompt 216: Avoid duplicate saves when sending a Reader page to Notes

**Why now:** Reader kept Save to Notes active while its reply was pending. Two clicks could send the same excerpt twice, and a slow reply could close a menu the person had since reopened. This concerns the one-way Notes handoff, not shared PDF review or Browser Reader.

> Send the reviewed PDF excerpt and citation once per pending action. A late completion must not close newer menus or put this PDF's status onto another PDF. When the save cannot be confirmed, tell the reader to check Notes before retrying. Never resend automatically.

**Verified locally:** The rendered test counted two intents before the fix and one afterward, with exact fixture text and title in the payload. Two more tests dropped the reply in the same PDF and after opening a different PDF. The first showed the uncertainty warning and the second left the new PDF untouched; neither retried or claimed success. All 22 focused tests and typecheck passed. The intent transport was scripted. Installed Reader-to-Notes verification and publishing remain open.

**Shell result follow-up:** Cancelling the chooser no longer says Notes is missing. Pending approval points to Requests, no installed handler shows the missing-app notice, and a failed delivery shows uncertainty rather than success or an automatic retry. The rendered tests use scripted Shell results. All 26 focused tests and typecheck passed.


## Prompt 217: Send a Reader PDF excerpt to Agent once and keep its status with that PDF

**Why now:** The Reader PDF app can send two Agent intents on a double-click. An old reply can close a new menu or claim Agent is missing when a handoff is waiting for approval. This is separate from Browser article extraction and Save to Notes.

> Keep a single in-flight Ask Agent handoff using the exact PDF title, page and reviewed text. Leave Save to Notes independently available. Closing or reopening the menu, changing pages or opening another PDF must not resend. Report a pending approval in Requests, treat cancellation as cancellation, and tell the reader to check Agent when delivery cannot be confirmed.

**Verified locally:** The rendered test reproduced two requests and now checks one exact prompt and attachment on each double-click, no late menu close, and correct display of pending approval on the original PDF but not a replacement. All 28 focused tests and typecheck passed. The intent transport was scripted; receipt recovery, installed Agent and actual model invocation were not tested.


### Prompt 123 follow-up: Discard an earlier Canvas draft once

A double-click on Discard local copy could attempt the same compare-and-swap twice and wrongly say the idea changed after removing it. The rendered workshop regression now verifies one local write, no false change warning, and no shared room change. Newer copies and unconfirmed sibling drafts still stay intact. The Canvas suite passed 154 offline tests (8 skipped), and typecheck passed. Not pushed.


## Prompt 218: Close stale Portal member removal confirmations

**Why now:** A Remove now confirmation could remain open across an organization change or a roster update. Two people may have the same visible name. This is the member removal action, not the workspace-access decision flow in P198 or invitation batch recovery.

> Bind the dialog to its original account, administrator, organization, list and exact visible member. Close it if the page changes or if a roster refresh changes the reviewed member. Require a fresh review and send no deletion from an abandoned confirmation. Do not change the server's removal rules.

**Verified locally:** The rendered test previously issued a DELETE for the first organization after switching. It now issues none, and a fresh removal in the second organization sends just one request even if confirmation is clicked twice. Leaving Members and a live role refresh dismiss the earlier review with zero writes. 16 focused Portal UI tests and typecheck passed. Live Portal and publish verification are open; this guard does not make client review atomic with a later server change.


## Prompt 219: Keep invitation revocation bound to the reviewed pending invite

**Why now:** Two organizations can invite the same email. An old Revoke dialog could remain active after switching organizations, and a confirmed acceptance did not cancel a stale review. This differs from member removal and from recovery of invite creation.

> Only show invitation data loaded for the current account and organization. Dismiss an open Revoke confirmation when that context changes, the user leaves Invited, or a roster refresh no longer shows the reviewed invite as pending. Never act from the abandoned dialog. Keep ordinary invitation differences and server rules unchanged.

**Verified locally:** In rendered fixture Portal, switching between organizations that use the same recipient address sends zero deletes from the old confirmation. A fresh confirmation sends one DELETE to the intended second invite. A simulated membership refresh after acceptance also dismisses the open confirmation with zero deletes. 18 focused UI tests and typecheck passed. The refresh was scripted; an installed Portal event path, lost-reply recovery and publishing are open.


## Prompt 220: Require a current member review for Owner role changes

**Why now:** The Owner-change dialog could outlast its roster page. Two people with the same display name on different pages make it especially hard to tell which old dialog will act. P218 covers removal and P219 covers invitation revocation.

> Reuse the member review guard for changes to or from Owner. Close the dialog when the reviewed organization, page, administrator or exact member is no longer current. Reject a stale confirmation and leave ordinary role changes and all server rules unchanged.

**Verified locally:** The rendered fixture opened an Owner review on page one, moved to page two with a same-name member, and verified the old review sent no request. The new confirmation sent one exact role request even when clicked twice. Nineteen focused Portal UI tests and typecheck passed. No live role change, native Host test or push.


## Prompt 221: Distinguish same-name Portal members in controls and confirmation dialogs

**Why now:** The role dropdown and role filter had no accessible names. The Owner and Remove dialogs only repeated a display name, which is ambiguous when two roster entries display the same name.

> Name the role filter and each member's role control for assistive technology. Use the already-visible email with the display name to identify the reviewed member in the Owner and Remove dialogues. Do not add private data, fetch extra records, or change permissions.

**Verified locally:** The rendered test checks that two same-name rows have distinct accessible role names and the second dialog shows only the second member's address. All 10 Members tests and typecheck passed. Screen-reader speech, native Host and publishing remain open.

**Joined proof for P220/P221:** The rendered Members panel used accessible dropdown names and its normal confirmation dialog against a disposable loopback Portal with two same-name members. Paging away from the first review sent no write and left both roles unchanged. A fresh review identified the second member by email; double confirmation sent one role request, and Portal readback showed only that member became Owner. The test uses the existing Portal binary, one member per server page in the test adapter, and no production account. Run with `MINI_MEMBERS_REAL_PORTAL=1 pnpm --filter @mini-app/portal test src/member-paging-ui.test.ts -t "joins accessible"`. Typecheck passed. This is not a packaged UI or native screen-reader test.

**Joined proof for P218/P219:** In the same disposable Portal test, paging invalidated a removal dialog and both stored members stayed intact. A new test member then genuinely accepted an invite while the admin had Revoke open. A scripted membership refresh made the UI dismiss that old action with zero DELETEs; Portal still showed an accepted, unrevoked invite and the new membership. This verified the actual server state, not delivery of the refresh event through an installed Host.


## Prompt 222: Cancel pending Terminal paste when its pane is no longer current

**Why now:** A clipboard read or multi-line paste confirmation can finish after the user leaves that pane. Pasting into a shell the user no longer sees can be surprising.

> Pin a pending paste to its original pane and connection. Cancel on pane or visibility changes, and refuse if the connection is replaced. Do not redirect copied text or change paste settings from an abandoned approval. Reuse the existing sanitization and multi-line guard.

**Verified locally:** Tests using harmless fixture text show that a late approval, a delayed clipboard read, and a replaced connection do not call paste. A fresh approval in the same pane pastes the exact text once. All 178 Terminal tests and typecheck passed. Native menu focus and a live terminal process remain untested. Not pushed.

**Rendered follow-up:** Switching tabs or hiding Terminal closes the old paste dialog. Even after selecting Don't ask again, activating the abandoned Paste control does not approve the paste or update settings. Two rendered tests with stub panes and typecheck passed. This does not launch a real shell or exercise the native menu.


### Prompt 197 design follow-up: An exact receipt must survive deliberate deletion

The existing update can be deleted and its old POST can ignore unknown fields. Do not use the update ID itself as the only receipt or send an extra field to an old route. Use a dedicated, authorized operation endpoint with a typed not-recorded result, and atomically record the update and its author-scoped operation. Preserve only enough receipt state after deletion to say the update was removed, never the removed text. No retry after an ambiguous reply or a version change. Server implementation and verification are still open.

**P197 server slice:** The new dedicated manual-check-in route records the operation and its update together. It does not retain another copy or hash of the body; live replay compares the original update directly, and removal leaves only the operation marker. On a disposable Portal the author checked the exact stored update after restart without reposting. A second author and a view-only member did not get the receipt, changed inputs did not add a row, removal could not be undone by replaying, and losing access refused the check. All seven runnable project-management HTTP tests passed. Client-side pending recovery, drop-transport and mixed-version trials remain open.

**P197 joined retry proof:** Rendered Check-ins used real Portal storage and a private local journal fixture. The relay withheld the original before delivery, the reader checked a typed missing receipt, and only an explicit reviewed retry wrote the original text. Delivering the first request afterward returned the same receipt. A separate teammate read one stored post; newer typing stayed private and no snapshot was posted on retry. This is an isolated app/service proof, not an installed restart, native Host test or push.

**P197 and P207 compatibility:** The ordinary Check-ins send used the exact operation endpoint on disposable Portal. In two rendered tests it stored one check-in whether or not the separate snapshot was accepted. The accepted snapshot retained its project visibility and excluded newer typing; a refused snapshot did not erase the post. The independent Release gates snapshot still used its existing path. All three opt-in cases and typecheck passed.

**P197 older Portal proof:** An earlier Mini CLI running a disposable Portal did not support the receipt route. Check-ins used the legacy post once after the explicit click. When its reply was lost, Mini advised checking recent posts; reopening showed the original post to the author, and a teammate saw exactly one copy. No retry or optional snapshot was sent. The modern receipt/retry rehearsal and Check-ins typecheck also passed. This verifies a rendered app and local Portal, not the installed desktop or production.

## Prompt 223: Hide the old Check-ins feed immediately on a context switch

**Why now:** Old check-ins stayed visible in a different project or account while Mini waited for the new feed. If that read failed, it could keep showing the old posts.

**Task:** In Check-ins, clear the old feed when the account, organization, workspace, or project changes. Show loading until the current read resolves, then show the current feed, confirmed empty state, or load error. Ignore late old reads. Repeated notifications for the same scope must not clear what is already visible.

**Acceptance:** Keep the previous project or account feed visible on a same-scope notification. Switch scope while an old refresh is in flight; the old entries disappear before the new response. If the new read fails, an old reply cannot restore those entries. A new refresh shows only the current scope.

**Local evidence:** The two rendered regressions failed before the fix and passed after it. The Check-ins suite passed 97 offline tests, with three opt-in fixtures skipped, and typecheck passed. No native or production verification; publishing is pending.

## Prompt 224: Prevent accidental and duplicate tasks in My Tasks quick-add

**Why now:** In Team Board's My Tasks panel, Enter to confirm an input-method suggestion or two rapid Enter events could create tasks before the user meant to submit.

**Task:** Let the input method handle composition and ignore held-key repeats. Accept a fresh Enter only after composition. While the request is pending, keep focus and block a second submission. On refusal, preserve the entered title for the user's next deliberate action.

**Acceptance:** Use Japanese input in the rendered panel; composition Enter sends nothing. After composition, two quick Enter events send one task, assigned to the signed-in user, on the current project. A teammate can read exactly one row in that project and none on the workspace board. An explicit refused request preserves the title.

**Local evidence:** Both regressions reproduced before the fix. Team Board's offline suite and typecheck passed. Rendered My Tasks used the real Portal client with a disposable server; a second member confirmed one self-assigned task in the right project. Native input and lost-reply recovery were not tested; publishing is pending.

## Prompt 225: Keep My Tasks on the newest refresh

**Why now:** A lagging request could replace the newer task list after an explicit Refresh. An old account's request could still publish task entries to the shell sidebar after its panel was closed.

**Task:** Apply a My Tasks read only while its panel scope is active and it remains the newest read. Guard the panel's sidebar publication as well as the on-screen list. If a background read fails before the first list loads, show a retryable error instead of leaving the loading state indefinitely.

**Acceptance:** Resolve a second read before the first. The panel and sidebar must retain the second result. After switching accounts, resolve the old read and confirm no sidebar publication. If the latest initial read fails, let the user refresh and show only the recovered current list.

**Local evidence:** Both ordering faults reproduced before the fix. Five focused My Tasks tests and typecheck passed; the separate disposable Portal quick-add regression also passed. Broad Team Board reruns intermittently failed in the unrelated personal-board task-sheet tests, so the latest full suite is not marked green. Native shell sidebar rendering and publishing remain open.

**P225 verification follow-up:** Personal Board tests now wait for the lazy task sheet to show the exact control, and for the exact card's saved assignment before asserting completion. Three full Team Board runs each passed 358 tests (seven opt-ins skipped). Team Board typecheck also passed. This changes test timing and evidence, not the Personal Board behavior.

## Prompt 226: Send one Team Board task edit and keep its sheet open while saving

**Why now:** Two quick Save clicks could both submit the edit. Cancel or Escape could also prompt to discard an edit that was already on its way to storage.

**Task:** Guard task-sheet Save before dispatching, and do not dismiss the sheet through Cancel or Escape while a save is unresolved. On success, update the reviewed task and close once. On refusal, keep the edit visible and allow a fresh explicit action.

**Acceptance:** Delay an update. Two Save clicks make one request with the exact task and text. Cancel and Escape do not show a discard step. A successful reply closes once and persists the exact edit. A refused save keeps the title, shows the error, and leaves Save usable.

**Local evidence:** Two red/green rendered tests used the personal board adapter and fixture storage. Team Board typecheck and 360 offline tests passed (seven opt-ins skipped). No shared Portal task edit, native window or deploy was exercised for this fix; publishing remains open.

**P226 disposable Portal proof:** The rendered shared task sheet used the real Team Board Portal client. Two Save clicks sent one exact edit to the selected task, and a second member saw the saved title. In a separate rehearsal, the other member edited that title first; Portal refused the late change, the author kept the draft open, and the teammate's title remained. A separate task with the same original title was unchanged in both runs. No installed desktop or deployment was exercised.

## Prompt 227: Let Agent's input method finish before sending or replacing a message

**Why now:** The composer could take Tab away from the input method or send on WebKit's composition fallback. Edit & resend could cancel on composition Escape or replace the conversation on a composing shortcut.

**Task:** Let the input method handle active composition in both text boxes. Ignore held-key repeats for sending and require a fresh send shortcut. Preserve ordinary slash completion outside composition and Shift+Enter's newline in the main composer.

**Acceptance:** A composing Tab does not apply a slash suggestion. Composing Enter and held Enter do not send the draft. Composing Escape and composing Cmd+Enter leave Edit & resend open without changing chat history. A fresh send or Ctrl+Enter submits the exact composed text once.

**Local evidence:** Both rendered regressions failed before the change. 166 composer, handoff, restore and chat tests passed (one opt-in skipped), including an edit with a scripted provider and stored-history verification. Typecheck passed. Native keyboard and real provider checks were not run; publishing remains open.

## Prompt 228: Keep Edit & resend tied to the chat the author reviewed

**Why now:** If the original chat's storage read lagged, Edit & resend could cut its transcript, switch the user back, and start a run after they had already navigated away.

**Task:** While waiting to read the original chat, cancel before rewriting history if the selected chat changed, even after navigating away and back. Preserve both transcripts and send nothing on that cancellation. Separately close the in-flight write window: once replacement may have started, preserve a recoverable original or a durable prepared resend, and never override the chat selection or send into another chat. Do not add a post-write early return that strands a truncated transcript.

**Acceptance:** Hold the initial storage read and navigate away, then repeat with a return to the first chat. Neither case changes either transcript or sends anything. A deliberate Edit & resend with no navigation still sends normally. Then hold the actual storage write or its acknowledgment and verify navigation plus interruption cannot strand the original history or launch an edit in a different chat.

**Local evidence:** The pre-write race reproduced in both scripted storage cases and now cancels before changing the transcript. 186 Agent chat, composer and durability tests passed, including normal Edit & resend, and typecheck passed. The already-started write and recovery window is still open; no native or provider verification and no push.

**P227 key order follow-up:** Both rendered inputs now explicitly test compositionend before a confirming Enter that reports isComposing false and keyCode 229. The confirming key did not send or replace a message; the next deliberate send did so once. This is a scripted input sequence, not proof that Mini's native WebKit emits that sequence. Keep the native check for an approved existing isolated rehearsal; record the macOS, Mini Host and Agent versions, and test dictation separately.

**P228 write-boundary follow-up:** Edit & resend now compares the reviewed transcript again at the exact-record write, not just the last message ID. If navigation occurs before storage is ready or another view changes history with the same visible IDs, both transcripts are preserved and nothing is sent. Both storage regressions failed before the fix and passed after it; 188 Agent tests and typecheck passed. The diagnostic case where the original write already landed but its reply is delayed still requires an atomic replacement plus admitted message, not a late return or blanket restore. No native or release claim.

**P228 atomic engine proof:** A prepared edit for an ordinary chat can now save the shortened transcript and its replacement user message in one exact-record write before contacting the model. A competing transcript survived the attempted save; after storage applied a write but lost its reply, the engine found that write and refused a replay of the old review. 53 offline engine and durability tests and typecheck passed. The Edit & resend screen is not yet connected to this path; bot, work and mail threads and installed behavior remain open.

**P228 ordinary chat screen follow-up:** Plain-message Edit & resend now uses the original chat's session and the atomic replacement write. If the write has already landed when the user opens another chat, that second chat stays selected and its transcript stays unchanged. A refusal keeps the edited draft open. Stopping while waiting for a slot leaves the original intact and does not turn the edit into a replayable message. Controller, session, loop and durability tests passed with a scripted provider. Slash/linked team, bot, work and mail paths still use the legacy flow; no native, production, or publishing claim.

**P228 plain Bot Studio chat follow-up:** A manually edited plain bot-chat message now uses the same atomic replacement under the bot's existing claim, without adding a replayable plain outbox entry. The exact run is staged before writing. Navigation before that write leaves the original intact and releases the claim; a change to the bot's allowed actions rejects the older review. If the accepted write's reply is delayed, a newly opened chat stays selected. 202 related tests passed with a scripted provider, and typecheck passed. The mail, work, team-linked and command paths are still separate; no native or production verification.

**P228 plain task- and mail-thread follow-up:** A manual plain-message edit now uses the exact-write path in linked chats and preserves the original task or thread ID. Both linked chat modes still cap execution at Ask even when Full was selected; a changed work link refuses an older review before sending. With two chats and a delayed accepted reply, neither linked mode moved the active selection back. 222 local tests and typecheck passed with scripted providers; no tools or real mail were sent in the new proof. Team-linked and slash/template dispatch still need separate work.

**P228 slash-skill follow-up:** Edit & resend reads the exact selected skill and checks its project scope before touching the transcript. A changed skill version or a chat switch during the read preserves both original histories. With the reviewed version, the atomic turn records that version as invoked and saves the edited message once. The existing instruction to run stateful commands from the composer now also covers the schedule shortcut. 160 related tests and typecheck passed with a scripted provider; team dispatch and prompt-template expansion remain legacy.

**P228 template and team comparison follow-up:** The editor now uses the one-write replacement path for templates and team comparisons, removing the old trim-then-dispatch fallback. Template model and permission mode apply only to the edited turn, not to the currently selected chat; an unavailable model leaves the original untouched. Team input is checked before replacing history, and a valid comparison remains read-only. In the scripted late-confirmation case the second chat stayed selected and unchanged. 171 related tests and typecheck passed. Stateful commands remain composer-only. Installed desktop, real provider, and combined upstream verification remain separate; nothing here was pushed.

**P228 full Agent verification:** The broader offline run caught two normal team-entry regressions from validating every team prompt early. Preflight now applies only to Edit & resend; normal team submissions keep their existing error result without model calls, while edits still leave prior history intact on invalid input. The final Agent suite passed 2,921 tests (30 opt-ins skipped) and typecheck passed. This is the local checkout, not installed or combined upstream verification.

## Prompt 229: Keep Schedule changes tied to the event revision reviewed

**Why now:** An already-open Schedule editor could save over a teammate's change or delete one or all dates in a series after it changed. The dialog did not keep the event version the user originally reviewed.

**Task:** Capture the confirmed revision when opening the event. Refuse save, single-occurrence deletion or whole-series deletion when the current revision differs. Send that exact revision with each mutation so a server-side race cannot overwrite a teammate's newer record. Keep draft text visible on refusal and let the user reopen the latest event.

**Acceptance:** Open a repeating event, edit it as another member before submitting, and verify the old dialog makes no write. Repeat for just one occurrence and for the whole series. Reopen the current event and check that the requested action carries its exact revision, without losing the teammate's other fields. Separately exercise a real Portal change during dispatch. For a visibility move, the source removal must not delete a newer version; the two-room move is not atomic.

**Local evidence:** Three red/green rendered cases passed with scripted collaboration rooms. Schedule passed all 117 offline tests and typecheck. The exact request revision is verified locally; real two-member Portal, installed desktop, and publishing remain open.

**P229 disposable Portal proof:** The rendered editor and real collaboration SDK held two original requests before delivery: a save and a whole-series deletion. In each case a second member edited the event first. Portal retained only the newer series with its notes and refused the older revision. The dialog now stays open through an optimistic delete so its refusal is visible, and a refused save keeps the draft. Both Portal cases, 117 offline Schedule tests and typecheck passed. This is not an installed desktop, an offline delivery receipt or a production rollout.

## Prompt 230: Keep Schedule editing separate from delete review

**Why now:** Enter in the title or a form submit could unexpectedly save a changed event while the footer asked whether to delete it.

**Task:** Lock the event editor while the delete choice is shown. Ignore implicit saves. Keep the existing explicit delete choices and make Keep return to the same unsaved draft.

**Acceptance:** Change the title, open delete review and exercise both Enter and form submission. Confirm neither Save nor Delete runs. Choose Keep and verify the exact edited title can then be saved once. Explicit occurrence deletion must still work.

**Local evidence:** The rendered regression reproduced an unintended save before the fix. It passed afterward with all 118 offline Schedule tests and typecheck. Tested in the rendered fixture, not a native Mini window. Not published.

**P230 keyboard follow-up:** Delete review now puts focus on Keep. Escape exits the review without saving, deleting or discarding; focus returns to Title with the unsaved edit. A second Escape retains the normal editor dismissal. The rendered test reproduced loss of the draft on the first Escape before this fix. All 119 offline Schedule tests and typecheck passed. Native key handling and publishing remain unverified.

**P230 disposable Portal focus proof:** Keep had focus before the explicit delete. Escape while that request waited did not close the editor. When Portal refused the older revision, the editor automatically showed the reason and restored focus to the private, unchanged draft. The other member independently read one newer event with notes intact. The only attempted write was the original deletion. Both existing real Portal cases and typecheck passed using the existing test binary. No native window or publication.

## Prompt 231: Keep the current PDF open when an earlier share finishes

**Why now:** A PDF shared for review could reopen itself when its upload finished after the reader switched documents.

**Task:** Bind the share's success navigation to the original document, Portal account, and workspace. The original upload may still complete. Its late confirmation must not start another upload, fetch the old review, or replace the new PDF.

**Acceptance:** Hold the upload for PDF A, open PDF B, then release the successful reply. Observe exactly one upload, no automatic review read for A, and B still visible. Confirm current-document sharing still opens its result. Exercise account and workspace switches independently before calling those cases verified.

**Local evidence:** The rendered Reader regression triggered one unwanted fetch before the fix and none afterward. It rendered actual synthetic PDFs and scripted the Portal response. All 1,046 offline Reader tests passed (two opt-ins skipped), and typecheck passed. No native window or live Portal proof; not pushed.

**P231 scope and dismissal follow-up:** Closing the Review panel used to let a late share reopen it. The original share now finishes without reopening the panel. Rendered tests also changed account or workspace independently before acknowledgment, kept the current PDF on either switch, and confirmed that an unchanged view still opens revision 2. Each case made one upload. The focused two-file suite passed 26 tests (two opt-ins skipped) and typecheck. Scripted Portal responses; no native or publication proof.

**P231 explicit link follow-up:** Reader now honors a later review link even while that link is still downloading. Holding that link while a prior upload finished previously started a competing fetch. After the fix the selected revision opened, the upload still happened exactly once, and its receipt made no competing fetch. 27 focused tests and typecheck passed. Scripted Portal responses only; no native or publication proof.

## Prompt 232: Preserve a Canvas Workshop title when starting fails

**Why now:** Canvas briefly switches to the new workshop before confirmation. If the start is refused, the form reappears empty and the facilitator has to retype the title.

**Task:** Keep the typed title private while the start is pending, scoped to the board and facilitator. Ignore repeat submissions while waiting. On refusal, show the original draft and let the facilitator decide whether to try again; do not silently start anything. Clear only the confirmed draft.

**Acceptance:** Pause a workshop start, submit twice rapidly, and then refuse it. The title should return to the editor, with no shared workshop or title visible to a teammate. Then allow one explicit attempt and confirm both members see one saved workshop. Separately verify a live Portal and a scope switch before claiming those are covered.

**Local evidence:** The regression reproduced the empty form before the fix. Two simulated members using the real SDK and a scripted relay verified the title stayed private on refusal and the explicit retry recorded one workshop. The Canvas suite passed 155 tests (eight opt-ins skipped) and typecheck passed. No native window, deployment or push.

**P232 workspace follow-up:** A pending start used to disable the form after switching to another workspace. The form now has its own lifetime for the board and member. A delayed refusal from the old board neither blocks the new form nor shows its error there; the new draft stays intact and the later explicit start records exactly one workshop in the new workspace. The focused suite passed 19 tests (five opt-ins skipped) and typecheck. Scripted relay, not a live or native test.

**P232 pending start follow-up:** The author no longer sees workshop tools while the initial write is waiting. Canvas says it is waiting for Portal instead of allowing ideas for an unconfirmed workshop. The existing two-member relay test now proves that tools stay hidden, refusal restores the exact title, and one deliberate new attempt opens the confirmed workshop for both members. 19 focused tests and typecheck passed. No actual Portal or native proof.

## Prompt 233: Start and pause Focus only on intentional keyboard input

**Why now:** Confirming text in an input method or holding Enter could send an unintended Focus start. Holding Space on the timer could submit another pause or resume.

**Task:** Leave composition-confirming Enter to the input method and ignore repeat Enter or Space events. A fresh Enter should start one block with the exact intention, and a fresh Space on the timer should change its state once.

**Local evidence:** Two rendered regressions reproduced extra worker requests before the fix. The corrected path delivered one exact Japanese intention to the scripted worker and one pause. The full Focus suite passed 74 tests and typecheck. The latest unchanged Reader and Canvas suites also passed 1,051 and 156 offline tests, respectively. This is not native input handling or a deployed change.

**P233 rapid start follow-up:** Pressing Enter and clicking Start together now sends one request from that Focus view. While it waits, the original intention and duration stay visible and the start controls are locked. Refusal restores the editable intention, with no automatic retry. Workspace changes also repaint the correct draft even if both timers return identical status. Three full test runs each passed all 75 cases, plus typecheck. This is not a cross-device worker concurrency guarantee or native proof.

## Prompt 234: Only one Focus start wins when two views share a workspace

**Why now:** Blocking a second action in one view cannot prevent two views from reading the same idle timer and both claiming it. The second arrival could replace the first timer and issue another start notification.

**Task:** On a compatible Host, claim the exact idle session with an atomic compare-and-exchange scoped to the original workspace. A competing claimant should get the existing clear active-block conflict and must not arm or notify. Keep normal single-view operation usable on older Hosts; do not claim atomicity on an older storage fallback.

**Acceptance and local evidence:** The actual worker with a scripted storage capability accepted both concurrent calls before the fix; afterward one won, one conflicted, the winning title and duration remained in storage, and one notification fired. Guarded storage refusal did not fall back or write. All 76 Focus tests and typecheck passed. A packaged Host with separate callers is a distinct proof. Not pushed.

## Prompt 235: Keep a delayed Focus action from overwriting a newer timer

**Why now:** A pause, resume, or cancel could read one block, then overwrite a newer block that another view had saved by the time the write arrived.

**Task:** Change only the exact Focus block the worker read. On compatible Hosts, use the scoped atomic update from P234 and return a clear conflict when it loses. Do not change the newer timer, its alarm, or its notifications. Separately bind the rendered controls to their displayed block so that a stale screen cannot target a newer block before the worker reads.

**Local evidence:** The worker test inserted a replacement block after the old read for each of pause, resume and cancel. All three wrote before the fix and now refuse without altering the replacement or calling the scheduler or notification capability. All 79 Focus tests and typecheck passed. The older Host fallback is not atomic. Installed Host, full alarm ordering and publication have not been verified.

**P235 displayed block follow-up:** Pause, Resume, Cancel and Finish early carry the displayed timing/state snapshot. A same-title replacement is refused before mutating the new timer, and the UI refreshes without retrying. Four worker cases and one rendered case reproduced the old behavior; all 84 Focus tests and typecheck passed. Existing direct API callers that omit the optional snapshot retain compatibility, and no installed or native test was run.

## Prompt 236: Open only one Browser walkthrough per connection attempt

**Why now:** Start and Join could both open rooms when clicked before the dialog redrew, even though only one session could remain active.

**Task:** Use the same immediate operation lock for Start, Join and saved walkthrough actions. Acquire it before opening a room, and release it after completion or refusal. Keep the entered title and invitation available on refusal; do not automatically start or join anything else.

**Acceptance and local evidence:** Two rendered regressions tried both action orders. Each previously opened two rooms; each now opens one, preserves both fields on refusal, and opens one presenter or follower on the next explicit attempt. The full Browser suite passed 1,374 tests (four opt-ins skipped) and typecheck. Scripted room fixtures; not an installed Browser or live Portal test. No push.

**P236 disposable Portal follow-up:** In two installed test profiles using the existing pinned Browser package and Host, the rendered current Browser held Join while Start was clicked. Its sole room open matched the selected presenter and the verified Portal invitation. The follower issued one navigation to the exact synthetic page, and an independent read confirmed the Portal room, guest list and shared step were unchanged. The Start path did not run. This verifies the competing-flow success case, not lost-reply recovery, native navigation, or publication.

## Prompt 237: Keep Browser bookmark imports from competing in one picker

**Why now:** A second file-change event could start a second import while the first export was still being read. That could merge an unreviewed file and display the wrong summary.

**Task:** Accept only the first selected file while the import is running. Show an importing status; do not read or merge a competing selection. Let the person choose another file after the original result is known.

**Acceptance and local evidence:** Hold a four-bookmark file, select another file in the same turn, and verify the second file is not read. The first summary reports four bookmarks and two folders. Selecting the second file later imports its one bookmark. The rendered regression reproduced two reads before the fix; all 27 page tests and typecheck passed. The native file picker and simultaneous imports in separate views are independent. Not pushed.

## Prompt 238: Do not overwrite bookmarks when storage cannot be read

**Why now:** After a temporary read error, Browser wrote an outdated on-screen list to storage and could erase bookmarks another pane saved.

**Task:** Require a successful storage read before any bookmark write. Keep a genuinely empty list distinct from an unreadable list. If an import cannot obtain the saved list, stop and report the failure rather than overwriting.

**Acceptance and local evidence:** Keep a newer bookmark in storage, make the next read fail, and import a fixture file from the older screen. Before the fix the newer bookmark was overwritten; afterward storage kept it exactly, and the importer reported failure. All 28 page tests and typecheck passed. Conflicts after successful reads in separate views and the native picker remain untested. Not pushed.

## Prompt 239: Preserve bookmark additions when Browser and Agent save at the same time

**Why now:** Two bookmark writers could read the same list and then overwrite each other's additions, even when both reads succeeded.

**Task:** On a compatible Host, make bookmark changes against the exact saved list. If another writer changed it, read the latest list and recompute the intended change before trying again. Keep the bounded retry and existing compatibility behavior for Hosts that explicitly lack atomic storage. Do not treat a lost write response as a conflict to replay.

**Acceptance and local evidence:** A rendered import retained four imported bookmarks plus a fifth saved by a different view after its initial read. The worker test retained two simultaneous additions with their returned IDs. Both reproduced lost bookmarks before the fix. The full Browser suite passed 1,378 tests (four opt-ins skipped) and typecheck. Older Hosts do not get the atomic guarantee. Installed Host and conflicting edits to the same bookmark have not been rehearsed. Not pushed.

## Prompt 240: Refuse bookmark moves to a folder that no longer exists

**Why now:** A stale folder selector could save a bookmark into a folder another Browser view had removed. It would then appear in neither that folder nor Unfiled.

**Task:** Recheck the destination against the current stored list before moving. If that exact folder was removed, leave the bookmark untouched, refresh the available choices and explain why. An explicitly selected current folder should still work.

**Acceptance and local evidence:** The rendered regression moved an unfiled link into the missing folder before the fix. Afterward the stored link remained unfiled, the stale folder disappeared from the chooser, and an explicit choice moved the link to the remaining folder. All 30 focused tests and typecheck passed. Native and publication proof remain open.

## Prompt 241: Add only one shared Notes brief section per click sequence

**Why now:** Clicking Add section twice quickly could add two empty sections to the shared project before the button became disabled.

**Task:** Claim the Add section action before sending the first write, and keep it locked until that attempt concludes. Keep editing the section that was actually added, not a second unintended row.

**Acceptance and local evidence:** Two independently mounted Notes panels exercised a shared brief using the SDK and a scripted Portal relay. A rapid double click previously produced two visible sections. It now creates exactly one, with the same ID for both users, and the author opens its editor. The full Notes suite passed 207 offline tests (three opt-ins skipped) and typecheck. Live Portal, workspace switching during the write and publishing remain open.

**P241 disposable Portal follow-up:** The actual Notes panel and SDK held the first Add request while a second click arrived. The teammate saw no new section before release and exactly one new record afterward. The author opened that same ID, and the two original sections were unchanged. Reused the existing fixture binary with MINI_P241_VERIFY_ADD=1. One joined case and typecheck passed. No installed native UI, workspace-switch or publish proof.

## Prompt 242: Close the old Notes brief when the active project changes

**Why now:** Notes could keep an editor and the original brief visible after changing to another project. The personal-note share confirmation could also linger.

**Task:** Bind the open brief and any share review to their original account, workspace, project and room scope. Remove that view on a change without sending the old edit or personal note. Explicitly opening the new project's brief should not use the previous room. Preserve unsent editing text for return only within its original scope in a separate follow-up.

**Local evidence:** The rendered Notes and SDK test proved the original brief and unsent text no longer appeared after a project change and no write included the unsent text. The focused suites passed 25 tests (four opt-ins skipped) and typecheck. This closes the old view; it does not yet recover the unsent edit on return. Actual Portal and native scope-switch proof are open. Not pushed.

**P242 draft restoration follow-up:** The same running Notes view now keeps an unfinished brief edit in memory for its original scope. Opening another project shows no old editor. Explicitly reopening the original brief restores the exact draft only after a readable room opens, without sending it. Cancel discards it. All 208 offline Notes tests (four opt-ins skipped) and typecheck passed. Reopening after a full app restart, live Portal switching and publication remain unverified.

## Prompt 243: Keep the Notes brief editor open while a save is unconfirmed

**Why now:** Pressing the save shortcut and immediately clicking Save or pressing Escape could close the editor before the first write returned. The screen could suggest the edit was saved or cancelled while the other teammate still saw the original.

**Task:** Lock the exact edit as soon as the save starts. A second Save or Cancel must not close it or change the submitted text while the first request waits. Show the pending state, then retain the existing confirmed-save and conflict-draft behavior.

**Acceptance and local evidence:** In two rendered regressions with the SDK and a scripted relay, the author held one save and immediately used Save again or Escape. Both used to close the editor. Now the draft stays visible, the teammate sees the prior text until release, and one write publishes the confirmed edit. 17 focused tests and typecheck passed; disposable Portal and publishing remain open.

**P243 disposable Portal follow-up:** A real local Portal held the author’s save while another Save and Escape arrived in the same turn. The editor stayed open and sent one request. The teammate then won the same-line edit; Notes preserved the author’s private draft after reopening. The joined regression and typecheck passed. The signed test update was pushed as `0f02fb38f`; no app deployment or native test.

## Prompt 244: Announce whether the Notes keyboard shortcut actually moved a section

**Why now:** Alt+Up on the first section, or Alt+Down on the last, announced a successful move even though shared order did not change.

**Task:** Distinguish a real move, a boundary and a missing section. Announce the actual outcome and keep focus in the list. Do not write for a boundary or missing section.

**Acceptance and evidence:** The first and last section reported their boundaries with no added writes. A valid shortcut sent one arrangement change and the teammate saw the new order. Red/green rendered test, 211 Notes tests and typecheck passed. Signed and pushed as 32ad34c168b6d1d8853bcdcdac52c52d54c32d2c. No native, real Portal or deployment verification for this change.

## Prompt 245: Let text composition finish before Notes saves or cancels a brief edit

**Why now:** A keyboard input method's Escape could discard an edit. Its Enter with a save modifier could send unfinished text, even on the fallback key event where the composition flag is false.

**Task:** Let the input method handle Escape and Enter while composing and on composition fallback key events. Preserve the current editor, focus and text; a separate deliberate save shortcut should still work.

**Acceptance and evidence:** Three rendered tests with two users reproduced swallowed composition keys. After the fix, all three passed through without closing or publishing; a fresh Ctrl+Enter shared the exact final text once. 21 focused Notes tests and typecheck passed. Signed and pushed as 6edd279f63c61fc060e9ff17e0699f21c1103b0a. Native keyboard, real Portal and deployment not tested.

## Prompt 246: Keep Check-ins draft sources in the workspace that requested them

**Why now:** Pull from sources could repopulate the picker with the previous workspace's items after a context switch. Those items could be mistaken for current suggestions when building a draft.

**Task:** Ignore source results after the account, organization, workspace or project changes. Leave the new draft alone, and allow a separate pull for the current context.

**Acceptance and evidence:** A delayed previous-workspace task did not appear or change the new draft. A fresh pull showed the current fixture source, and no check-in was written. The rendered regression failed before the fix; 98 Check-ins tests and typecheck passed after. Signed and pushed as 1d169b4ed8b49cb988a092ed488d3d607b820f4e; native and actual Portal verification remain open.

## Prompt 247: Preserve saved sign-offs while their checklist is loading

**Why now:** Release gates could enable Add sign-off before its checklist read returned, or after a failed read. Adding to the temporary empty list could replace existing sign-offs.

**Task:** Wait for a successful read before enabling Add sign-off. Keep the new item's text while the checklist is unavailable. After a successful read, append without changing the saved entries.

**Acceptance and evidence:** Two rendered cases held or failed the checklist read. Neither allowed a write or changed the already reviewed item. Following a successful read, one explicit click added the new item and preserved the original. 100 Check-ins tests and typecheck passed. Signed and pushed as cd193cff661e16bc87aac293a75091f50d2e37a4; no native or deployment verification.

## Prompt 248: Keep delayed release sign-off confirmations on their original milestone

**Why now:** A sign-off write that completed after switching milestones could replace the newly selected checklist on screen and erase the next item's draft. A subsequent edit could then start from the wrong displayed list.

**Task:** Apply a save's result only to the matching release milestone and scope. Leave newer text alone; an already-sent save remains attached to its original milestone.

**Acceptance and evidence:** Delay milestone A's Add, switch to B, and type B's new item. A saves once; B's saved list, displayed rows and draft stay intact. Reopening A shows its saved item. The rendered test reproduced the issue; 101 Check-ins tests and typecheck passed. Signed and pushed as f78dc62a184a2b8f1c04e985808f78c2a7a4414e. No native or deployment verification.

## Prompt 249: Capture only one release snapshot on a rapid double-click

**Why now:** Two rapid clicks could send two release snapshots and two project updates before the button's disabled state took effect.

**Task:** Claim capture before the first write and hold the guard through the paired project update. Keep the normal destination and error reporting. Allow another deliberate capture after the current action settles.

**Acceptance and evidence:** A rendered slow-response fixture previously sent two snapshot requests. It now sends one project-bound snapshot and one follow-up update, with the button disabled while the first action is pending. 102 Check-ins tests and typecheck passed. Signed and pushed as 5cab9068c9b2a86be2171d239f94b2582909f6b0. No concurrent cross-window, real Portal or native verification.

## Prompt 250: Let Canvas feedback composition finish before sending or closing a reply

**Why now:** Canvas reply Escape could close the editor while the input method was composing, and the fallback Enter event could post unfinished text.

**Task:** Let the input method handle those key events before the Canvas reply composer handles sending or closing. Keep the editor and draft intact; a fresh Enter should send normally.

**Acceptance and evidence:** Both rendered cases reproduced swallowed composition keys. After the fix, focus and private typing stayed intact, no reply reached the teammate, and a fresh Enter shared one exact reply. 158 Canvas tests and typecheck passed. Signed and pushed as f97ea593b25841d82fce8d5de401faf0d7e8b3c3. No native keyboard, real Portal or deployment proof.

## Prompt 251: Verify a stale Canvas facilitator pane cannot reopen voting

**Why now:** An older window can still show Open review and vote after another window closes voting. The exact revision check must refuse that action without changing the frozen decision.

**Task:** Keep a two-facilitator-pane regression, with a third pane observing as a teammate. Freeze the older pane on collecting ideas, move the current pane through voting and closure, then use the stale control. Verify the stored session and history do not change. Follow up with the same exact check on a disposable Portal.

**Acceptance and evidence:** The existing SDK check refused the stale click in the rendered fixture. The stored decision and operation count were unchanged; the teammate was not offered another vote. 46 Workshop tests and typecheck passed. Test-only signed commit 2a58215dbd3d3fa1e54db5b4361b10890c9bbd89. No app change, actual Portal or native claim.

**P251 Portal API follow-up:** A separate disposable Portal refused the stale collecting revision with a conflict after closing voting. The teammate saw the same result, room revision and exact counted-ballot receipt. All 18 collaboration API tests passed. Signed test-only commit 7952156aa9268ca4f9d9682b322118005636b7f3. This verifies the service separately from the rendered SDK fixture, not a joined native flow.

## Prompt 252: Keep an offline Canvas workshop title private until a deliberate start

**Why now:** Canvas offered Start workshop while disconnected. A shared workshop should not start later just because a facilitator reconnects.

**Task:** Keep the title editable while the workshop room is offline. Explain that reconnecting is required to start; neither offline submit nor reconnect itself should publish.

**Acceptance and evidence:** A rendered facilitator could type while offline, but form submit produced no write and the teammate saw nothing. Reconnection preserved the title and did not publish; one separate click shared the exact title once. 47 focused Workshop tests and typecheck passed. Signed and pushed as e15f7b08ebc980de1d4675544955528e10af9496. An interruption during an already-started online write is separate; no native or deployment verification.

## Prompt 253: Keep held and composing keys from activating a Browser tab

**Why now:** Browser's tab strip could repeatedly activate the same tab while Enter or Space was held, and it accepted composing key events as deliberate choices.

**Task:** Leave input-method events alone. Consume held Enter/Space without reactivating the tab or scrolling; a fresh keypress should select it once without moving focus.

**Acceptance and evidence:** The rendered Enter and Space regressions now leave composition events untouched, keep focus in the tab strip and request only one activation. All 16 focused Browser keyboard tests and typecheck passed. Signed and pushed as ac02ddc8190e3e32971912028655cde4231b07b6. Native keyboard and deployment not tested.

## Prompt 254: Do not start and dismiss an Agent scheduled run at the same time

**Why now:** The Work page could accept Start, Dismiss, and another Start for the same waiting run before its controls repainted.

**Task:** Claim the queue action before calling the controller and keep competing actions unavailable until the request and queue refresh finish. Do not automatically start or dismiss another run.

**Acceptance and evidence:** Start, Dismiss and Start in one turn now call Start once and never Dismiss. When the fixture leaves the run waiting, a separate click deliberately dismisses it once. 23 focused Agent UI tests and typecheck passed. Signed and pushed as 77621386f04674186523d1209f40c4830e57168a; no change to cross-window worker claims and no live provider or native verification.

## Prompt 255: Explain an unconfirmed Agent scheduled-run decision after refresh

**Why now:** A Start or Dismiss that returned no confirmation could appear to do nothing. If the run disappeared on refresh, its error had no row to appear on.

**Task:** Show which run and action weren't confirmed, independently of whether its row still exists. Refresh without guessing what happened or repeating the action.

**Acceptance and evidence:** Both rendered cases returned false and removed the row from the fixture queue. The new notice stayed visible without any repeat request or leftover controls. 25 focused Agent UI tests and typecheck passed. Signed and pushed as ab99e1a68c3c055ca4e0b657e136804b0f5f6115; no live provider, worker, native or deployment proof.

## Prompt 256: Offer a read-only retry when Agent cannot load scheduled runs

**Why now:** A failed queue read quietly hid the list, just as when no runs were waiting. There was no way to retry from the Work page.

**Task:** Show the read failure and a Retry scheduled runs button. Do not show an unverified count or let a retry start or dismiss a run. Only a successful read may restore the rows.

**Acceptance and evidence:** A failed first read showed the message and no action controls. One explicit retry returned the original waiting run and cleared the error without any Start or Dismiss call. 26 focused Agent UI tests and typecheck passed. Signed and pushed as 1d94545f7377e09c24ecc272ce945561eeb01c9f; no live provider, native or deployment.

## Prompt 257: Retry an unavailable Team Board plan comparison without closing it

**Why now:** A failed comparison left the reviewer with only Close, even when they wanted to check the same exact pair again.

**Task:** Offer a read-only retry using the same exact version pair and its existing access checks. Do not show a partial result or reopen the comparison if the reviewer closes it while the retry is pending.

**Acceptance and evidence:** In rendered tests a failed check showed no plan text; retry displayed only the correct version 2 removals and version 3 additions. Closing during a separate delayed retry ignored the response. Five focused tests and typecheck passed. Signed and pushed as 1ed1ff3c97317e6ffaad9fdbd8efe17e0f9beeec; no real Portal, native or deployment verification.

## Prompt 258: Keep keyboard focus in Team Board plan comparisons

**Why now:** Opening or retrying a plan comparison unmounted its focused button, and closing it left keyboard focus away from the original comparison control.

**Task:** Focus the named comparison when a reviewer opens or retries it. Explicit Close returns focus to Compare. An automatic reset when returning to the window must not take focus from another control.

**Acceptance and evidence:** The rendered regression reproduced lost focus. Opening focused the comparison, Close restored the matching trigger, and background reset left an unrelated focused control alone. Seven focused tests and typecheck passed. Signed and pushed as 57d1e446e8f9f7d36eaca66ecf21e009d620d18f. No native keyboard or screen-reader test.

## Prompt 259: Keep Team Board task comments private while typing

**Why now:** Task Sheet treated composing Enter and held Enter as Post comment. This is distinct from Prompt 187's duplicate-click and refresh handling.

**Task:** Let the input method handle its confirmation key. Ignore held Enter and keep the current draft and focus. One fresh Enter or explicit Post must still publish to the intended task.

**Acceptance and evidence:** Active composition, the fallback key event and a repeat Enter all left the comment intact with no request. A separate fresh Enter posted the exact text once. 19 focused Task Sheet tests and typecheck passed. Signed and pushed as cf47419abd414e016eba24f99e94d9d407c43ae2; native keyboard, real Portal and deployment were not tested.

## Prompt 260: Keep Portal invite details fixed while a batch is being created

**Why now:** The invitation form allowed editing the recipients or role while the earlier choices were already being issued. The screen could disagree with the reviewed request.

**Task:** Disable recipient, role, scope, expiry and message edits while creating the batch. Preserve the selected details, existing account switch checks and invite receipts.

**Acceptance and evidence:** A rendered delayed fixture found the recipient, removal, role, expiry and message controls disabled, and received one request for the exact reviewed recipient and role. All 15 focused Portal tests and typecheck passed. Signed and pushed as fec3a1e52840aab2f453ab303f4a1f6328bbdde6; no live invitations, native UI or deployment.

## Prompt 261: Show partial Portal invitation batch progress without implying success

**Why now:** Portal switched to Invitation status after the first recipient returned. With a slow second recipient, nothing told the admin that more results were still pending.

**Task:** Show how many reviewed recipients have been processed. Continue labeling each invitation separately as confirmed or unconfirmed; do not reissue, expose additional codes or change the stored receipt.

**Acceptance and evidence:** The rendered test saw one of two processed while the second request waited. The first remained unconfirmed and displayed no code. On completion it saw two of two processed and only the second recipient's code, with exactly two requests. All 16 focused Portal tests and typecheck passed. Signed and pushed as d4ef5686e44e7e149d8a4e042eb7db8c64611e1b. No live invitations or deployment.

## Prompt 262: Keep Files create or rename open until the reviewed request settles

**Why now:** A quick Enter and button click could issue two requests while a person was naming a file, and Cancel could dismiss the unresolved result.

**Task:** Allow one name change at a time. Keep the reviewed name visible and read-only while waiting; Cancel and Escape must not close it early. After refusal, keep the same name editable and do not retry automatically.

**Acceptance and evidence:** In the rendered create regression, a shortcut and click sent one exact name. After refusal the dialog kept that name and displayed the error. Existing rename and unsaved-text tests still passed. All 72 Files tests and typecheck passed. Signed and pushed as 296a8c3d3b9b5f1852b830701fef54d124098f65. Real desktop file picker, installed client and deployment were not exercised.

## Prompt 263: Keep newer Files typing when an earlier save returns

**Why now:** Typing after clicking Save could be lost when Files closed the editor on an earlier confirmation.

**Task:** Submit one snapshot at a time. Acknowledgement updates only the same file view and closes the editor only if the submitted draft is unchanged. If typing continued, leave it open and explain that the newer text is still unsaved.

**Acceptance and evidence:** A delayed write received the original text once; the later draft stayed open and unsent until a second explicit save. All 73 Files tests and typecheck passed. Signed and pushed as d40c2f02b4deb466d1a166e6788ec626b96f7cac. Cross-window disk conflicts, installed client and deployment remain separate.

## Prompt 264: Refuse a normal Files save when the disk file changed during editing

**Why now:** Files protects checkpoints during Restore, and P263 protects typing in the window. Normal Save still checkpoints whatever is on disk at save time and then unconditionally replaces it, even if a different editor changed it after Files loaded it.

**Task:** Carry an opaque revision of the opened text into Save. Refuse on a changed revision or missing file; keep the author's draft and offer a fresh read or a separate Save a copy. Don't expose old file contents in a receipt or widen filesystem grants. Reuse the restricted Host write path and separately verify what guarantees it offers. A worker preflight can catch observed races before writing, but is not atomic against an external writer between the last read and write. Don't advertise an atomic guarantee without a Host contract and platform evidence.

**Acceptance:** Open version A, write B from a second local writer, and attempt to save a draft based on A. Leave B unchanged and the draft open; don't create a checkpoint on initial mismatch. Hold checkpoint work, write C from the second writer, and prove a recheck refuses the reviewed request. Verify an unchanged save and older caller compatibility separately. Use disposable files for real Host and filesystem tests. Start with the worker contract and tests, then wire Files.

**P263 navigation proof:** Both late success and refusal from the original file left the next file's editor and private draft intact. The only write was for the first file. All 75 Files tests and typecheck passed. Signed test-only commit 35441840c967d25362b97fa4946d76a3724e3a0c.

**P264 worker preflight:** Optional revision evidence refuses an already changed or missing file, then checks the same text again after checkpoint creation. Earlier callers without a revision still work. 77 Files tests and typecheck passed. Signed 8cf70ad88eb04945dc65f38f0b182fcfce775820. The Files Save button does not yet pass the revision; there is no atomic compare-and-write guarantee.

**P264 Save button:** Normal Save carries the revision returned by the opened file. A conflict leaves the edit available and shows the message beside the editor, even in a narrow view. Missing revision refuses the write rather than falling back. 79 Files tests and typecheck passed. Signed fc285dc868e903a0cfd1c728802a2f1447425a0e. Read-only disk comparison, Save a copy, and installed proof are still open; this is preflight, not atomic.

**P264 disposable disk proof and comparison:** Existing file bytes and the private draft both survived the rejected save, with no host write or new checkpoint (test commit `4a5a22e3a`). Compare with disk reads the current text without updating the draft or the version Save checks (`cc8ee0dc1`). All 80 Files tests and typecheck passed. Save a copy and installed verification are still open. No deployment.

**P264 Save a copy:** A refused save can be preserved as a new, deliberately named sibling file without replacing the original. The disposable disk rehearsal preserved both an existing destination and one created by another writer after the initial check; original and draft were unchanged. All 81 Files tests and typecheck passed. Signed `0d4270d68`. The test used the worker with a filesystem adapter, not the installed desktop Host. No deployment.

**P264 headless installed proof:** Built the exact verified Files source into one small package and installed it only into a disposable Mini profile with the reused Rust Host. Headless Chromium proved stale Save and occupied copy name left both original files intact; read-only comparison and uniquely named copy preserved the draft byte for byte. Test commit `ebb39fadc`. This is not a native desktop or deployment check.

## Prompt 265: Keep Canvas room-chat mention keys from sending unfinished text

**Why now:** When an @ mention suggestion was open, the chat intercepted Enter before the input method could finish composing. Holding Enter could then submit after the suggestion closed. Prompt 250 covers feedback replies, not the Canvas room chat. This extends Prompt 95's composer safety.

**Task:** In Canvas room chat, let the operating system's input method handle composition keys before mention selection, sending or closing. Ignore held Enter for these actions. Keep the current text, suggestion and focus; a fresh Enter can choose the mention and a later fresh Enter can send.

**Acceptance:** Type a Japanese draft with an open mention suggestion. Composition Enter and fallback Escape must not pick a person, close chat or write to Portal. A fresh Enter selects the intended person; held Enter creates no message; one later fresh Enter stores one message with the intended address. Verify native keyboard behavior before calling the platform check complete.

**Source status:** Fixed and pushed as `8bfb45403`. The rendered collaboration fixture with simulated Portal passed; 161 Canvas tests and typecheck passed (eight opt-in tests skipped). Native keyboard testing and deployment were not done.

## Prompt 266: Keep Joint Runs terms fixed until Portal confirms the proposal

**Why now:** After proposing who pays, the user could change sponsorship fields or close the editor while Portal was still recording the old terms. The existing receipt protects the exact proposal but the visible form could suggest different terms.

**Task:** Keep the requesting workspace, work order, sponsor, ceiling and estimate unchanged while the proposal is in flight or awaiting a receipt. Keep the receipt check explicit and read-only. Do not start or reserve a run.

**Acceptance:** Delay a synthetic proposal acknowledgement. The visible terms must match the one sent request; Cancel and repeat Submit cannot change it while busy. After a lost reply, keep terms fixed and allow the exact read-only receipt check without another proposal.

**Source status:** Fixed and pushed as `ad5bd5bfc`. Two focused tests and typecheck passed. The broader Portal JavaScript suite passed with the unrelated Cargo-backed policy fixture excluded; no real Portal or native verification for this slice.

**P266 exact confirmation recovery:** A receipt with a different ceiling leaves the original form locked. When the exact receipt is found, the form closes and Portal shows the recorded proposal; opening a new draft starts empty. The rendered delay and loss fixture made one write and two reads of the same receipt. Pushed `47cce4e59`; two focused tests and typecheck passed. No real proposal, reservation or deployment.

## Prompt 267: Let input methods finish before Browser Find starts searching

**Why now:** Find in Page could send partially composed text to the browser engine, move to a match, or close on Escape while the user was still choosing characters. Prompt 214 covers query and tab changes, not this input method path.

**Task:** Suspend debounced matching during composition and yield composition Enter or Escape to the input method. Do not let held Enter skip to another match. Resume once the input method commits the text, and preserve the existing tab and query guards.

**Acceptance:** Raise a pending Find query, start composing Japanese, and wait past debounce. No request, clear, or focus loss occurs. Commit the characters, hold Enter and then press it afresh. The exact committed text reaches the current tab once, and the right count appears. Verify real native input separately.

**Source status:** Fixed and pushed as `ce8557923`. 1,388 Browser tests and typecheck passed; four opt-ins skipped. The rendered test used a scripted engine. Native input and deployment remain untested.

## Prompt 268: Check a previously empty Agent scheduled queue without reopening Work

**Why now:** Work hid the scheduled-runs section after a successful empty read. If a run arrived later without changing the number of bots, there was no way to check it in the same view. Prompt 256 covers a failed read, not this successful-but-outdated empty state.

**Task:** Give the owner a read-only Check scheduled runs action even when the last read was empty and there are bots on the device. Show checking instead of an unconfirmed count, and never trigger Start or Dismiss from the refresh.

**Acceptance:** Start with no waiting runs. Show a truthful empty state, then delay a manual check while a run arrives. While checking, show no unconfirmed count and no enabled run actions. Return the new waiting run without starting or dismissing it.

**Source status:** Fixed and pushed as `733495205`. 20 focused Agent tests and typecheck passed. Queue transport was simulated; no actual schedule, worker or provider ran.

## Prompt 269: Protect the Team Board column Quick Add draft until task creation settles

**Why now:** The column composer, unlike the My Tasks panel covered by P224, intercepted input-method keys and accepted a second click before rendering pending controls. Done could close it while an unanswered request still needed the draft.

**Task:** In the column composer yield composition keys, suppress held Enter, and claim one task creation before calling Portal. Keep Done and keyboard dismissal guarded until the attempt settles. Retain refused text and return focus for another deliberate entry after success.

**Acceptance:** Type a composed title, press composing Enter and fallback Escape, then hold Enter. Nothing posts. A fresh Enter plus Add and Done in one turn makes exactly one request and keeps the composer. A definite refusal preserves the draft, and a later explicit submission creates exactly one card.

**Source status:** Fixed and pushed as `5deed2dff`. 46 selected Team Board tests and typecheck passed, one opt-in skipped. Portal responses were simulated; no native or deployment checks.

**P269 in-board navigation:** During one pending creation, opening Quick Add in another column or switching to Table cannot discard the active composer. Team Board explains the wait. If the attempt fails, its title remains; after completion a deliberate switch works again. Pushed `f6c6875fb`; 46 focused tests and typecheck passed, one opt-in skipped. No real Portal, native check or deployment.

## Prompt 270: Distinguish unavailable Notes Trash from an empty Trash

**Why now:** On a failed Trash read, Notes could show both an error and an empty-state claim. An older confirmed list could still offer Empty Trash after a refresh failed. Prompts 193 and 215 address late rows and duplicate restores, not this failure state.

**Task:** Report Trash read failures separately and offer a read-only Retry Trash that does not reload normal notes. While a failed refresh is unresolved, keep any last confirmed rows visible but block bulk emptying. Show the empty state only with a known list.

**Acceptance:** Fail the first read and confirm there is no empty claim. Retry once and verify the original deleted note appears without a restore or delete request. Fail a subsequent refresh of a previously nonempty list: leave its rows visible but disable Empty Trash. A successful empty reread removes the warning and shows the empty state.

**Source status:** Fixed and pushed as `1a2adddc8`. 216 Notes tests and typecheck passed, four opt-ins skipped. The read and failure paths were simulated; no live data were deleted.

## Prompt 271: Keep Empty Trash bound to the reviewed notes

**Why now:** With the confirmation open, another view could add a deleted note. The original confirmation then silently expanded to cover the newly loaded notes. P270 handles failed reads; this is a change during a successful read.

**Task:** Freeze the exact reviewed note IDs and trash timestamps. If the current visible Trash list changes before confirmation, send no permanent deletions and require a fresh review. A confirmed request must never expand beyond its reviewed IDs.

**Acceptance:** Review one note, then load a second note before confirming. The dialog keeps its original count; confirming the stale review sends no deletions. A new review of both notes sends exactly the two intended requests. Leave storage-level checks separate: this UI does not guarantee atomicity if another Mini restores an ID after the final read.

**Source status:** Fixed and pushed as `61e49631b`. 18 Notes UI tests and typecheck passed. The test used synthetic notes and no production deletions.

## Prompt 272: Report confirmed progress when Empty Trash stops early

**Why now:** The Notes worker can return false if a note is no longer present. The UI treated that as a confirmed deletion, kept deleting later rows, and reported that Trash was empty.

**Task:** Count only explicit delete confirmations. When one result is unconfirmed, stop the batch, keep its row and all unattempted rows, and provide a read-only Trash check. Never continue or repeat destructive work automatically.

**Acceptance:** In a reviewed three-note batch, confirm the first and return false for the second. The third is not attempted. The first row disappears, the other two remain until recheck, and UI says one of three deletions was confirmed. A recheck updates the list without another deletion.

**Source status:** Fixed and pushed as `47e492588`. 24 Notes UI tests and typecheck passed. Synthetic results only; no production notes were deleted.

## Prompt 273: Refuse permanent deletion if the note was restored after review

**Why now:** P271 keeps an old batch from expanding in the UI. Another Mini can still restore the reviewed note before the deletion reaches storage. The older permanent-delete path accepted a note ID even when it was no longer in Trash.

**Task:** Carry the reviewed Trash timestamp for both single and bulk confirmations. If it matches, use the Host conditional update to delete only the exact observed note and its history together. Never fall back to unconditional deletion for a reviewed request. Keep older action callers compatible.

**Acceptance:** Restore a synthetic note while the deletion is waiting. Its note and history must survive. Review a fresh trashed note and delete it normally; both the note and history must be removed. Older Host without the conditional operation must refuse and explain the update requirement.

**Source status:** Worker `6b41c02cf`; UI `760ae0ebd`. 56 focused Notes tests and typecheck passed. Rendered UI and real worker used the disposable test KV adapter; packaged Rust Host verification remains. No production notes touched.

**P273 packaged proof:** A fresh Notes package in a disposable headless Mini profile rejected a stale confirmation after the synthetic note was restored by a separate action. Host KV verified that both the restored note and its earlier history remained. A fresh review of the re-trashed note removed both together. Both checks passed using the reused Rust Host. Test-only commit `93b4abbd7`; no native desktop or deployment.

## Prompt 274: Verify the selected Reader review destination before sharing

**Why now:** Switching projects or failing to load the current project's reviews made the composer look ready to publish a new review, even when the author meant to add a revision. A missing list is not proof that no review exists.

**Task:** Wait for a successful reviews list for the selected project before enabling Share for review. Keep the current draft and offer a read-only Retry reviews if the list fails. Never retain the previous project's selected revision.

**Acceptance:** Switch from a project with a selected revision to a second project's delayed list; submission must send no request. Fail the exact list and retry it without sharing. Once the current list arrives, explicitly select a revision and verify one write to that review.

**Source status:** Fixed and pushed as `a20803e1e`. 28 focused Reader tests and typecheck passed, two opt-ins skipped. These checks used a simulated Portal and synthetic PDF; no external publication or deployment.

**P274 project directory retry:** Reader now distinguishes an unavailable project directory from a successful empty result. Retry projects keeps the typed title and makes no publish or review-list request until a real project is available. Pushed `4bbdb5629`; 29 focused tests and typecheck passed, two opt-ins skipped. No real publication.

## Prompt 275: Keep Project Import pointed at the most recently chosen file

**Why now:** In the P37 import dialog, one slow file read could replace a newer, already visible project preview. An unreadable file also lacked a specific error.

**Task:** Bind preview and identity mapping to the latest chosen file. Discard older read results and errors. Identify the selected file, explain unreadable files, and enable Import only after the current file can be reviewed.

**Acceptance:** Pick two synthetic bundles and finish the earlier one last. Only the later preview stays visible, even if the earlier read rejects. Fail a current read and verify Import is disabled until a fresh file is successfully read. No import happens automatically.

**Source status:** Fixed and pushed as `8d65497c7`. 14 Portal tests and typecheck passed using synthetic bundles. No actual project was moved or deployed.

**P275 import confirmation:** Selecting a different file invalidates even a same-turn submit for the old preview. Rapid Import clicks produce one request; the file, destination, name and identity choices stay fixed while Portal replies. A refusal preserves the reviewed values. Pushed `41e25b098`; 16 focused tests and typecheck passed. No actual import or deployment.

## Prompt 276: Let Dashboard discover newly available check statuses

**Why now:** Needs a check remembered unsupported status reads indefinitely. If all sources were unsupported, it hid Refresh altogether. After an app update the open Dashboard could not discover a now-available source.

**Task:** Keep automatic reads quiet for unsupported sources. On an explicit Refresh check status, discard the old unsupported result and read each source in the exact current context. Do not open an app, check an underlying receipt, or retry a send.

**Acceptance:** Make all three status reads unsupported, hide and show Dashboard, and confirm no duplicate reads. Make the same sources available and refresh deliberately. Get one new read per source, show the returned flags, and open no app.

**Source status:** Fixed and pushed as `2ef149b7a`. 325 Dashboard tests and typecheck passed. The Host update and status reads were simulated; no live receipt check or deployment.

## Prompt 277: Retry a failed earlier-workshop draft page without closing Canvas

**Why now:** Canvas told the author if an earlier-drafts read failed but offered no retry in the panel. That interruption should not force someone to leave the workshop or rethink the privacy of their private notes.

**Task:** Distinguish unavailable earlier drafts from an empty page. Add an explicit read-only retry for the same page and scope. Do not load another author's text, change any local drafts, or contact the shared workshop to recover them.

**Acceptance:** On a shared Canvas with local drafts for two people, fail the first earlier-drafts read for one author. Retry once and see only their draft. Verify the other person's key is never read, no local draft is written, and the shared workshop records no changes.

**Source status:** Fixed and pushed as `a9d98eed0`. 48 focused Canvas tests and typecheck passed, five opt-ins skipped. Simulated device storage and collaboration; no native verification or deployment.

## Prompt 278: Preserve saved Focus presets when the preset list cannot be read

**Why now:** Adding a custom preset saves the whole preset list. After a failed read, the editor could send only the new preset and discard earlier ones. P201 kept unsent text with its workspace but does not verify the saved list before a write.

**Task:** Refuse Save until the originating workspace's list has loaded. Keep the typed name and duration available through read-only retries. Accept only one same-view Save at a time. Follow up with a storage guard for edits from separate views.

**Acceptance:** Refuse the first read while a workspace has an existing preset. Type another preset and verify Save sends nothing. Retry only the preset list, keep the draft, then submit quickly twice. Exactly one write includes the existing preset plus the new one.

**Source status:** UI fixed and pushed as `06bb8262e`. 85 Focus tests and typecheck passed. Separate-view conditional persistence remains open; no native or deployment check.

**P278 separate-view storage guard:** Focus now compares the reviewed preset list in the worker before using the Host's conditional write. Only one view can replace the same starting list. A stale view keeps its draft; Retry presets reads the latest saved values, and a separate Save preserves both additions. Older Hosts refuse guarded saves instead of writing unconditionally. Pushed `4b942c3d7`; 88 tests and typecheck passed. Packaged Host verification remains.

**P278 packaged verification:** Two clients reviewed the same list on an isolated real Mini Host. Only one save succeeded. After a fresh review, a separate save preserved both additions and they survived a Host restart. Regression pushed as `534d4ed5f`. No native UI or deployment.

## Prompt 279: Finish composing a Schedule title before Enter can save

**Why now:** The Title field sent every Enter to Save, including input-method confirmation and a held key. P202 covers rapid duplicate requests, not premature first submission.

**Task:** Keep the input method in control of active composition and the WebKit fallback key. Suppress repeated Enter in inputs; a separate fresh Enter in Title should save the exact completed text once. Preserve button and form behavior outside composition.

**Acceptance:** A synthetic Japanese title, composing Enter, a submit while composing, fallback Enter and held Enter cause no write or focus loss. A separate Enter saves the completed title once to the reviewed audience.

**Source status:** Signed and pushed as `bc1e31416`. 120 rendered/logic Schedule tests and typecheck passed. One opt-in Portal case skipped; actual OS keyboard behavior and deployment were not tested.

## Prompt 280: Keep shared Kit dialogs open when Escape belongs to an input method

**Why now:** The shared focus scope intercepts Escape before a field can see it. A composing Escape can dismiss an editor and discard the draft; this is separate from Schedule's own Enter handling.

**Task:** In the shared focus scope, leave Escape untouched during composition and on the fallback key event. Keep normal Escape dismissal and restore focus to the opener. Do not change unrelated keyboard handlers.

**Acceptance:** In a rendered Sheet, active composition Escape and fallback Escape preserve the text, open sheet and focus and do not cancel the key event. A separate fresh Escape dismisses the sheet and returns focus.

**Source status:** Signed and pushed as `361c7eb26`. 787 Kit tests, six Schedule dialog tests and Kit typecheck passed. Native input and deployment were not tested.

## Prompt 281: Make shared text fields act only on a deliberate Enter

**Why now:** The shared Field directly runs each Enter shortcut. Reader's print range reproduced an unintended Print request while an input method was still using Enter. Other callers include onboarding and project creation.

**Task:** Yield composing Enter and the fallback composition event without consuming them. Suppress a held Enter in fields with an explicit shortcut. Preserve a separate ordinary Enter and leave fields without an Enter action unchanged.

**Acceptance:** A synthetic Reader range keeps its exact text and focus through composition, fallback and repeated Enter with no print request. A separate fresh Enter requests the exact pages once.

**Source status:** Signed and pushed as `76d479bf7`. All 30 focused Reader print-dialog tests, 787 Kit tests and both typechecks passed. No actual print, native keyboard or deployment.

## Prompt 282: Do not print a different selection from Reader's page range field

**Why now:** Enter in the blank, unselected Pages field printed All pages. After switching to Current page it could also print that page even though the person was in the range field. P281 addresses composition and held keys, not a deliberate key in the wrong control.

**Task:** Allow the range's Enter shortcut only for the selected valid range. Keep typed range text and leave ordinary Print-button behavior intact.

**Acceptance:** Enter in an inactive blank or retained range sends no print action and does not change the selection. The Print button sends exactly the selected Current page; selecting Pages then pressing Enter sends just the exact retained range.

**Source status:** Signed and pushed as `ab804a9a4`. 1,055 Reader tests and typecheck passed; two opt-ins skipped. Print engine was simulated, no production output or deployment.

## Prompt 283: Keep a Recipes schedule unchanged when its saved routine cannot be read

**Why now:** The Recipes UI treated a refused storage read as a missing routine. It could replace a real schedule without knowing how to restore it, then remove it if saving the new configuration failed.

**Task:** Require a successful lookup before a scheduling edit. Explain that nothing changed when the lookup fails. Keep the existing confirmed-missing and previously saved rollback paths; never retry or run automatically.

**Acceptance:** Simulate a saved weekday routine and a refused read during a new daily edit. Verify no schedule set/remove, no storage write, and the original routine intact. A separate explicit save succeeds when storage is readable.

**Source status:** Signed and pushed as `49d5b8f71`. 162 Recipes tests and typecheck passed. Synthetic scheduler, no running routine, provider or deployment.

## Prompt 284: Keep Recipe routine Save and Run now from racing

**Why now:** The routine editor disables both buttons after the next render. Save and Run now in the same turn started two writes with different IDs. This edits a schedule rather than launching a recipe directly (P208).

**Task:** Claim one save synchronously before scheduling. Do not let another Save or Run now change what the first action does. Keep the draft open and editable after refusal, and never run after a failed save.

**Acceptance:** In the rendered editor, Save immediately followed by Run now requests one exact routine save, no run, and retains the typed name and error when saving is refused.

**Source status:** Signed and pushed as `ffbe6f6d2`. Ten focused Recipes tests and typecheck passed. No real routine, Agent execution or deployment.

## Prompt 285: Preserve the Browser bookmark draft until save is confirmed

**Why now:** Add bookmark dismissed the dialog before storage replied. A refused write lost the typed title and folder, and a quick Enter plus click could start two writes. P238 guards unreadable storage, not the dialog draft.

**Task:** Claim one save and keep the reviewed fields visible and locked until it settles. Close on confirmation only. If the response cannot be confirmed, keep the draft and tell the person to check Bookmarks before trying again. Never resend automatically.

**Acceptance:** Enter, click Save and click Cancel before repaint with a held synthetic write. Verify one request for the exact title/folder, no dismissal, and both fields retained with an inline warning after refusal.

**Source status:** Signed and pushed as `9e51b7ecf`. 1,389 Browser tests and typecheck passed; four opt-ins skipped. No native, real profile or deployment.

## Prompt 286: Keep new Browser bookmarks out of removed folders

**Why now:** P240 protects moving an existing bookmark. Add bookmark could still save into a folder deleted by another view and hide the item from both the current folder list and Unfiled.

**Task:** Before the write and after any storage conflict, verify the exact selected folder ID. If absent, keep the draft, refresh choices, and require a deliberate new choice. Never substitute a same-named folder or pick Unfiled automatically.

**Acceptance:** Open Add bookmark, choose a folder and replace it in fixture storage with a same-name folder before saving. See zero bookmark writes and the original draft. Choosing the current folder then saves one item with that exact ID.

**Source status:** Signed and pushed as `594836927`. Seventeen focused Browser tests and typecheck passed; no native, real profile or deployment.

## Prompt 287: Distinguish last-confirmed My Tasks from current assignments

**Why now:** P225 handles failed initial loads. After a successful load, a background refresh failure was silent, so teammates could mistake yesterday's view or count for current assignments.

**Task:** Keep the last confirmed rows visible and label them after a failed background read. Offer a read-only retry, and update visible rows and sidebar only on a successful current read. If there is no confirmed result, show the error instead of an empty list, count or endless spinner.

**Acceptance:** Load a task list, reject a focus-triggered read, and observe the old list marked last confirmed and no new sidebar publication. Explicit retry loads a distinct fresh list and clears the warning.

**Source status:** Signed and pushed as `7ae55b892`. 370 Team Board tests and typecheck passed; eight opt-ins skipped. No real assignment, native or deployment.

## Prompt 288: Let people compose their next task once quick add is confirmed

**Why now:** My Tasks held the input locked after Portal accepted creation until the follow-up list read finished. A slow read blocked the next draft, even though it was safe to type.

**Task:** Release the input and acknowledge the confirmed task immediately. Refresh the list in the background under the existing scope and read-order checks. Do not loosen the guard while creation is pending or report success after a refusal.

**Acceptance:** Hold the list response after a confirmed first create. The field unlocks and says the task was added. A new draft can be typed and remains unchanged when the held read finishes. Exactly one create request is observed.

**Source status:** Signed and pushed as `d61a2143e`. Seven focused Team Board tests and typecheck passed; one Portal opt-in skipped. No live task or deployment.

## Prompt 289: Require a fresh Weekly Check preview after changing the schedule

**Why now:** Weekly Check could return the old preview after its time, time zone or weekday had changed, then send the new schedule from the old review. The underlying worker checks who can read the digest; that does not bind the preview to the schedule shown.

**Task:** Discard preview results and errors after any schedule edit and prevent an older review from submitting. Display and submit the exact schedule evaluated by the current preview.

**Acceptance:** Hold a fixture preview for 09:00, edit to 11:30, and release the old result. No old review appears and no save occurs. A fresh 11:30 preview can then be explicitly scheduled and sends just 11:30 and its reviewed hash.

**Source status:** Signed and pushed as `483054f6e`. 103 Check-ins tests and typecheck passed, three opt-ins skipped. No real schedule, provider or deployment.

## Prompt 290: Say Weekly Check was published only when the run confirms it

**Why now:** The UI said Published after any resolved approval call, even when the worker was waiting to reconnect or access was lost.

**Task:** Read the returned run and require the reviewed period, a published status and its project-update ID before reporting publication. Distinguish pending publication, lost access, failure and a mismatched result. Do not resend approval or publication.

**Acceptance:** A rendered fixture handles a pending result, access loss, a published neighboring period and a confirmed exact result. Only the last shows Published, and each interaction issues one approval.

**Source status:** Signed and pushed as `e3330d0ae`. 40 focused Check-ins tests and typecheck passed. No actual publication, provider or deployment.

## Prompt 291: Never show Weekly Check results in the wrong account or project

**Why now:** The recurring check view kept its loaded runs, preview and notices across an account change. The old approval could also trigger an extra list refresh from the new context.

**Task:** Start a fresh Weekly Check view for the exact account, organization, workspace and project. Discard late responses, notices and follow-up work from a departed scope; do not treat an already submitted action as cancelled.

**Acceptance:** Approve a fixture run, switch accounts with the same project reference, and let the earlier response arrive. Verify that the previous audience and approval controls disappear, the new account loads once, and the old result does not show up or refresh the new view.

**Source status:** Signed and pushed as `60c53127d`. 108 Check-ins tests and typecheck passed; three opt-ins skipped. No live approval, native or deployment.

## Prompt 292: Allow one Weekly Check decision at a time

**Why now:** Buttons only disabled on repaint. Two Approve clicks and a competing Remove could all reach the worker before the first response.

**Task:** Claim the first action synchronously. Ignore further approval, removal or other competing panel actions until it settles. Do not queue a discarded click or automatically repeat a request.

**Acceptance:** In one rendered event turn, click Approve twice and Remove once. Verify one approval sent for the reviewed period, no removal, the correct pending message on reply and re-enabled controls only after settling.

**Source status:** Signed and pushed as `0c5780190`. Forty-two focused Check-ins tests and typecheck passed. No live approval, removal, provider or deployment.

## Prompt 293: Recover a saved Canvas chat draft without closing chat

**Why now:** If Canvas couldn't read a private chat draft or pending-send record, the composer stayed locked and told the person to reopen chat. P277 only covers the earlier workshop draft list.

**Task:** Offer Retry reading draft in place. Read only the existing exact conversation and author records in the current workspace. Keep the composer locked until both reads are verified; do not discard, send or requeue anything.

**Acceptance:** Save a private fixture draft, fail its first read when chat reopens, and verify nothing is editable or sent. Retry reads the exact draft and pending-send keys and restores the text without mutating storage or issuing a message request.

**Source status:** Signed and pushed as `b1149a06c`. 163 Canvas tests passed, eight opt-ins skipped; focused rerun and typecheck passed. No live send, native or deployment.

## Prompt 294: Dismiss one refused Canvas chat message at a time

**Why now:** Two clicks before repaint could dismiss the same refused message twice, or remove another private copy while the first dismissal was unresolved.

**Task:** Claim a single dismissal before updating controls. Require the local draft and pending-send read to be ready, so the dismissal can settle its own hold. Ignore competing clicks rather than queueing them.

**Acceptance:** With two private refused messages, click the first twice and the second once in the same turn. Verify one dismissal for the first ID, unchanged neighboring text, and zero sends. The second dismissal becomes available again after the first settles.

**Source status:** Signed and pushed as `670e44488`. Three focused Canvas tests and typecheck passed. No real refusal or deployment.

## Prompt 295: Keep Portal Audit exports in the account that requested them

**Why now:** A delayed CSV response could trigger a download after an account switch. If the organization ID was the same, the new Audit page could also keep showing the old rows.

**Task:** Key Audit by exact account and organization. Drop late exports before downloading, copying, or showing a completion notice. Fetch the new account's own audit view.

**Acceptance:** Hold a synthetic export, switch accounts with the same organization ID, then release the response. No old data appears, downloads or copies. The new account starts its own read.

**Source status:** Signed and pushed as `42db59343`. Twelve focused Portal tests and typecheck passed. No actual export or deployment.

## Prompt 296: Export audit rows only after the current filters are verified

**Why now:** The Audit view kept the old list during a filter change. If the Portal CSV path was unavailable, Export could write old rows under the new filters.

**Task:** Bind loaded rows to the exact filter query. While a changed filter is pending or has failed, do not export or imply a confirmed event count. Ignore an export that returns after another filter change. Preserve the download of the exact loaded rows when the server CSV is unavailable.

**Acceptance:** Hold the new list after changing the action filter. Export is disabled and old rows are not current. Once the new list arrives, ordinary CSV fallback exports only the matching fixture row.

**Source status:** Signed and pushed as `08c25e2cc`. Thirteen focused Portal tests and typecheck passed. No real export or deployment.

## Prompt 297: Keep Agent Memory exports in the reviewed sheet

**Why now:** A delayed memory read could download private text after closing the sheet. Competing Markdown and JSON clicks had no in-flight guard.

**Task:** Tie one export to the open sheet and its current memory context. Drop late downloads after close, scope change or unmount. If the current read fails, explain it and allow a new explicit attempt.

**Acceptance:** Close a fixture sheet before its held export returns and observe no download. In a separate run, click both formats rapidly, verify one read, then refuse it and explicitly retry JSON. Exactly one requested JSON download occurs.

**Source status:** Signed and pushed as `4efa95bba`. Twelve focused Agent tests and typecheck passed. No real memory export, provider or deployment.

## Prompt 298: Do not lose the next Agent Memory note while the last one saves

**Why now:** Enter followed immediately by Add started two saves. The first response could also clear a new note typed while the old save was pending.

**Task:** Claim one save before repaint. Keep the draft editable and clear it only after success for the unchanged submitted draft, including its type and scope.

**Acceptance:** Enter followed by Add sends one exact synthetic note. Type a separate draft before its acknowledgement; the new text remains, and Add is available once the first operation settles.

**Source status:** Signed and pushed as `911bdb915`. Thirteen focused Agent tests and typecheck passed. No real memory write, provider or deployment.

## Prompt 299: Keep newer edits to an existing Agent Memory note

**Why now:** Editing a saved note has a separate Save handler from P298's Add form. It could send two edits, then close over newer typing once either reply arrived.

**Task:** Claim one exact edit per note, wait before allowing another Save or Cancel, and preserve newer typing after an older successful save. Leave refused drafts editable.

**Acceptance:** Enter plus Save sends one exact edit for the existing note. Type a new revision while the first is pending: it remains visible on confirmation and only saves after a separate deliberate click.

**Source status:** Signed and pushed as `cfa4507ea`. Fourteen Agent tests and typecheck passed. No real memory write or deployment.

## Prompt 300: Discard stale Agent Memory reads after leaving a chat

**Why now:** An old Memory read could overwrite a newer chat's notes or populate a closed sheet. The existing export and save guards operate on different requests.

**Task:** At the controller boundary, apply a result or error only for the latest read in the original account, organization, workspace, project and chat. Closing invalidates the old request. Do not add storage reads or mutate the notes.

**Acceptance:** Start two synthetic reads, one per chat, and return the new chat's result first. The later old response cannot replace it. Close the sheet with another read held and verify that its later result is ignored as well.

**Source status:** Signed and pushed as `22aab0983`. Fifteen focused Agent tests and typecheck passed. No real memory, provider or deployment.

## Prompt 301: Keep Files on the latest folder navigation

**Why now:** A slow listing for an earlier folder could replace the one just opened and move the breadcrumbs back. The existing file-preview guard does not cover folder listings.

**Task:** Apply folder rows, breadcrumbs, errors and loading state only from the latest folder read. Ignore stale results without retrying reads or changing any files.

**Acceptance:** Open two fixture folders in succession and make the second answer first. The first folder's later response cannot replace the second's rows or breadcrumbs.

**Source status:** Signed and pushed as `77d427709`. 82 Files tests and typecheck passed. No real files, native view or deployment.

## Prompt 302: Show only verified matches for the current Files search

**Why now:** After changing a query, Files could still show the previous matches or ordinary folder rows. A pending or failed scan is not proof of no matches.

**Task:** Bind displayed matches to the current query and folder. Show a distinct searching or failed state rather than actionable old rows. Preserve the existing single-scan limit and skip extra scans for unchanged input.

**Acceptance:** Resolve an initial file result, change the query, and hold then fail the new scan. The old match is not selectable, and No matches appears only after a separate current scan succeeds with no rows.

**Source status:** Signed and pushed as `64e085520`. 38 focused Files tests and typecheck passed. No actual workspace files or deployment.

## Prompt 303: Keep New file in its reviewed folder without hijacking navigation

**Why now:** A delayed create could refresh the old folder and open the created file over a different view the user had opened. The folder shown in the dialog was not pinned to when it opened.

**Task:** Bind creation to the workspace and folder reviewed when opening New file. If the workspace changed before submit, keep the typed name but refuse the write. Once dispatched, a reply must not change a newer navigation or refresh its old folder.

**Acceptance:** Hold a fixture create and open a different file through the shell. The held create writes only to the original folder without re-opening it. In a separate case, switch workspaces before confirming; observe no create and the name intact.

**Source status:** Signed and pushed as `3dc43ad1f`. 85 Files tests and typecheck passed. No actual workspace files or deployment.

## Prompt 304: Retry only the failed Notes search

**Why now:** A failed search put an empty result into the list and showed the general Try again button. That button refreshed the notes list and Trash instead of just retrying the query.

**Task:** Keep search failures distinct from normal list errors and verified empty results. Offer a search-only Retry for the original query in this workspace. Do not reload Notes or Trash, dismiss unrelated errors, or write anything.

**Acceptance:** Fail a fixture search, then choose Retry search. Observe the same query twice, no additional library or Trash reads, and the matching note after recovery.

**Source status:** Signed and pushed as `627f0c2fc`. 222 Notes tests and typecheck passed, four opt-ins skipped. No native or deployment.

## Prompt 305: Label the last confirmed Notes list after a failed refresh

**Why now:** A failed refresh kept the old notes on screen without labeling them. Its generic retry also read Trash. This is separate from P270 for Trash and P304 for search.

**Task:** Keep a failed Notes list read distinct from a verified empty library. Retain old rows only as last confirmed, and offer Retry notes without reloading Trash. Clear the warning after a successful current read.

**Acceptance:** Load a fixture library, reject a focus-triggered list refresh, then retry. Verify the retained rows are labeled and the next successful read replaces them without reading Trash.

**Source status:** Signed and pushed as `bd87e94e7`. Fourteen focused Notes tests and typecheck passed. No real data or deployment.

## Prompt 306: Keep Reader Find on its match while the input method confirms text

**Why now:** Reader recognized the composition flag for Find Enter but not the platform fallback event. Escape could close Find while composing, and held Enter could advance through multiple matches. Browser's Find fixes are separate.

**Task:** Yield active composition and its fallback event to the input method. Suppress held Enter in Find but preserve ordinary Enter, Shift+Enter and Escape.

**Acceptance:** With two synthetic PDF matches, composing Enter, fallback Enter, held Enter and fallback Escape leave the match and Find bar unchanged. A new Enter advances once; a separate Escape closes the bar.

**Source status:** Signed and pushed as `df67a5218`. 39 focused Reader tests and typecheck passed. No native keyboard, actual PDF content or deployment.

## Prompt 307: Do not step through previous PDF matches after editing Find

**Why now:** During the search debounce, Reader showed the old count and would still advance to an old result on Enter. P306 only guards input-method and held keys.

**Task:** Expose match counts, highlights and actions only for the current Find text. Show searching while the new text waits, and ignore even a same-turn Enter aimed at the previous results.

**Acceptance:** Load two fixture matches, type a different query and press Enter before repaint. No old result is selected and old controls are unavailable. After debounce, only the new query's one match is shown.

**Source status:** Signed and pushed as `b33367c2a`. 40 focused Reader tests and typecheck passed. No actual PDF data or deployment.

## Prompt 308: Let Terminal Find finish composing text before searching

**Why now:** Terminal Find ran each partial input-method edit through the terminal search. Its Enter and Escape shortcuts also intercepted composition keys.

**Task:** Keep partially composed text in the Find field only. Search the settled text exactly once, let composition keys and the fallback event through, and skip held Enter while keeping deliberate next, previous and close actions.

**Acceptance:** Type Japanese in the rendered fixture and observe zero partial queries. Commit the text and observe exactly one search. Composition and held keys neither step nor close; fresh Shift+Enter and Escape still work.

**Source status:** Signed and pushed as `30d406156`. 201 Terminal tests and typecheck passed. No real shell, native keyboard or deployment.

## Prompt 309: Keep Terminal Find scoped to its active pane

**Why now:** Search result callbacks did not carry the pane that produced them. Switching could keep the previous pane's Find open and a delayed result could overwrite the new pane's match count.

**Task:** Reset the prior pane's Find on a focus switch. Apply result callbacks and any deferred opening search only to the pane and Find interaction that still own them. Do not type anything into the shell.

**Acceptance:** Search in one fixture pane, switch to a second, and open a new Find. A late count from the first pane cannot change the second pane's confirmed result.

**Source status:** Signed and pushed as `c1d6c926a`. Nineteen focused Terminal tests and typecheck passed. No actual shell, native or deployment.

## Prompt 310: Do not export Terminal output after the person leaves its view

**Why now:** Downloading Terminal output can wait for a Host snapshot. A late snapshot could still trigger a download or clipboard fallback once its originating interaction was no longer current.

**Task:** Tie export completion to the original visible pane interaction and session. Drop late output before downloading or copying if the view was hidden, switched or replaced. Do not claim success or repeat the read.

**Acceptance:** Hold a synthetic snapshot and switch panes before releasing it; repeat while hiding the view. Neither response starts a download. Test with synthetic output and no executing shell.

**Source status:** Signed and pushed as `ffccfc13b`. 204 Terminal tests and typecheck passed. No real scrollback, native or deployment.


## Prompt 311: Do not save a blank Terminal export when scrollback cannot be read

**Why:** A failed Host read could save only the session header and report success.

**Task:** Separate a failed scrollback read from an empty successful read. While the original terminal pane is still visible, tell the user to export again; do not create a file, copy text, or retry automatically.

**Acceptance:** A rejected snapshot produces no download; a separate deliberate retry can save once. Switching panes or hiding the view still drops late results.

**Status:** Implemented in `7f0375ecf`. 205 Terminal tests and typecheck passed with fixtures. No native or deployment check.


## Prompt 312: Make Portal workspace access discovery recoverable

**Task:** Distinguish the workspace-access list outage from no workspaces. Keep confirmed memberships usable and retry only the failed read. Keep the legacy Portal behavior for an absent endpoint.

**Acceptance:** With or without a confirmed workspace, a 503 offers a read-only retry without a false empty state. Restoring the read lists the offer without a request or other write. A legacy 404 still shows the normal empty state.

**Status:** Implemented in `84e6caf2a`. 19 focused Portal tests and typecheck passed. No production account or deployment.


## Prompt 313: Send one workspace access request at a time per workspace

**Task:** Lock the selected workspace request while its confirmation is pending. Leave other rows independent. Re-enable the original button after a refusal without automatically retrying.

**Acceptance:** Double click in one event batch sends one POST. A refusal re-enables the button, and a fresh explicit click completes the normal request once.

**Status:** Implemented in `ea0946ab5`. 20 focused Portal tests and typecheck passed. No production account or deployment.


## Prompt 314: Let Portal approvers retry the workspace request list

**Task:** Show a read failure in Approvals rather than silently hiding the workspace requests section. Retry only the list read; preserve the old Portal behavior when the route is absent.

**Acceptance:** A 503 displays Retry; pressing it reveals the waiting request after recovery and posts no decision. No error on a legacy Portal without this route.

**Status:** Implemented in `caa9a33dd`. 850 Portal tests and typecheck passed, 29 skipped; one unrelated Cargo-host fixture excluded. No production account or deployment.


### Prompt 198 implementation: Approver-side review lifetime

A withdrawn or updated row closes its pending approval confirmation without a write. A changed row requires fresh review. Signed `4728b4b19`, 24 focused Portal tests and typecheck passed. Requester withdrawal and lost-reply recovery are separate slices; no real Portal or deployment.


### Prompt 198 implementation: Requester-side withdrawal lifetime

A teammate decision retires the unsubmitted withdrawal dialog, with no withdrawal sent and the decided request still visible. Signed `7d3ab8d2f`, 31 focused Portal tests and typecheck passed. Lost-reply recovery and real multiplayer verification remain open.


### Prompt 198 implementation: Requester-side lost reply check

An unconfirmed withdrawal in the open review offers a GET-only status check. Only the original request and workspace can establish an observed outcome; a different same-name request and an absent row do not prove withdrawal. Signed `dfa40a89e`, 33 focused Portal tests and typecheck passed. Persistent recovery after reopen, authoritative withdrawal receipts and multiplayer verification remain open.


### Prompt 198 implementation: Same-view withdrawal recovery

Switching request rows or reopening a detail in the same My requests view keeps that exact pending or unconfirmed withdrawal separate from other requests. A late confirmed reply does not reopen the old row or offer another withdrawal from its cached details. Signed `09293771f`, 35 focused Portal tests and typecheck passed. Restart recovery and authoritative server receipts remain open.


## Prompt 315: Restore one bot history version per interaction

**Task:** Lock a restore before the view rerenders so a rapid click cannot restore twice. Release the lock when the action settles.

**Acceptance:** Hold storage behind a restore while clicking twice. Send one restore and keep one newly restored history version. Preserve the normal refusal and undo paths.

**Status:** Signed `a6d6dc563`; 41 focused Agent tests and typecheck passed. No real provider or deployment.


## Prompt 316: Recover from an Agent full-output page read failure

**Task:** Distinguish a failed storage read from a deliberately missing output. Keep previously loaded text and offer a read-only page retry.

**Acceptance:** Refuse either the first read or the next page, then recover the exact page on a click without a storage mutation, tool action, or new Agent run.

**Status:** Signed `56e30cf81`; 24 focused Agent tests and typecheck passed. Search error states remain separate. No live provider or deployment.


## Prompt 317: Close the hosted Browser address bar when focus leaves it

**Task:** Dismiss the address panel when focus moves outside it, including into the Browser's embedded page. Do not take focus back or commit a typed draft. Keep suggestion clicks working.

**Acceptance:** A trusted click in a synthetic embedded page dismisses the panel, leaves focus with the clicked target, and sends no navigation. The same shell can then open the panel again and select a suggestion exactly once.

**Status:** Signed `761a5c396`; 31 focused Shell tests, typecheck, and isolated headless Chrome click passed. Native Mini was untouched.


## Prompt 318: Release the in-pane Browser address bar on outside clicks

**Task:** When Browser shows its own address bar, an outside pointer press should blur the field even if the clicked surface does not take keyboard focus. Preserve pointer handling inside the suggestions.

**Acceptance:** With unfinished text and visible suggestions, click a non-focusable surface. The address field loses actual focus, suggestions close, current URL display returns and nothing navigates. An inside suggestion pointer press does not dismiss the field before selection.

**Status:** Signed `7e316cbb0`; seven focused Browser tests and typecheck passed. Native Mini was untouched.


## Prompt 319: Keep Agent output pagination from duplicating text

**Task:** Share the in-flight page read when Load more and a search jump request the same offset. Append each loaded page exactly once.

**Acceptance:** Hold the next page while requesting it from both controls. The reader sees the exact 20,007-character fixture, correct count and highlighted requested line; the store is read once for that page.

**Status:** Signed `f468f4f77`; 25 Agent workspace tests and typecheck passed. The regression was rechecked after main advanced. No provider, native or deployment test.


## Prompt 320: Report Agent output search failures without reusing old matches

**Task:** Tell the person when output search could not read the saved data. Hide results from an older query or a failed fresh search for the same words. Do not run the Agent again.

**Acceptance:** Hold an old search, find a newer match, then refuse the old search. Only the newer result stays visible. A fresh failed search must show neither No matches nor earlier matching lines, even for text already searched.

**Status:** Signed `ef6851823`; 26 focused Agent workspace tests and typecheck passed. No live model, native or deployment.


## Prompt 321: Retry a failed Agent output search without retyping

**Task:** Offer Retry search after an unavailable output search. Reuse the current query and restore keyboard focus to the search field. This only reads saved output and never restarts the Agent.

**Acceptance:** Fail a search, recover the read and click Retry twice in one interaction. It makes one new read, finds the exact match, and leaves the text and field focus intact.

**Status:** Signed `83c739eed`; 27 focused Agent workspace tests and typecheck passed. No provider, native or deployment.


### Prompt 198 verification: Three clients compete on one workspace access request

A disposable loopback Portal received a requester withdrawal and two manager decisions from concurrent clients. One write succeeded; independent reads verified membership, cleared manager queues, requester-visible outcome where available, and one audit entry. Signed test `82e4dd657`; all 12 workspace-access API tests passed. A legacy withdrawal still deletes the request; this test does not establish a user-visible receipt or full Mini E2E.


### Prompt 198 implementation: Exact requester status API

The requester can read one retained access request by workspace and request ID instead of looking through the overview history. The response omits the manager's identity and makes no write. A same-workspace replacement cannot stand in for the original, and a missing legacy withdrawal still proves nothing. Signed `5fb39ad7b`; 13 disposable Portal API tests passed locally. Full Trust integration was not tested; app integration, durable withdrawal receipts, native and deployment remain open.


### Prompt 198 implementation: My Requests uses the exact status API

Check request status now reads the original workspace and request directly. If an older Portal lacks the route, the requester can still check the overview without reposting. A response for another workspace is refused, and an absent row remains unconfirmed. Signed `f2157e5ff`; 38 rendered/fixture Portal tests and typecheck passed. A durable withdrawal receipt and a composed real server/app restart proof remain open.


### Prompt 198 implementation: Durable withdrawals on Portal

A successful withdrawal removes the request from the existing queues and atomically retains an exact requester-only receipt. It survives a disposable Portal restart without another write, leaves a newer pending request untouched, and is not visible to the manager. Older withdrawals without a receipt are never inferred from absence. Signed `e29f0b9b7`; 14 Portal API tests passed. Persisting the client check across a Mini restart and native verification are still open.


### Prompt 198 implementation: Find confirmed withdrawals again after reopening

Portal includes at most 20 confirmed withdrawals for the signed-in requester separately from the legacy request list. Their My Requests page shows each as Withdrawn after reopening, without needing a local pending check. A newer same-name pending request remains separate. The server restart test and rendered fresh-open test passed separately (14 API tests, 40 app tests plus typecheck). Signed app commit `021989017`; no native Mini restart or deployment. The legacy Portal fallback still cannot confirm a missing withdrawal.


### Prompt 198 verification: Restarted Portal and two real test sessions

The actual My Requests component rendered against a restarted disposable Portal. The requester saw one earlier withdrawal and one newer pending request with the same workspace name. The manager saw no withdrawal; the UI used GET only and left the original audit and request state unchanged. Signed test commit `16de4e192`. Reproduce with `cargo test --offline --locked -p mini-portal --test workspace_access rendered_my_requests_shows_withdrawal_after_disposable_portal_restart -- --ignored` with offline Portal JavaScript dependencies installed. This combines server and rendered app through a fixture transport, not through native Mini. No deployment.


## Prompt 322: Recover Canvas workshop drafts when the current list cannot be read

**Task:** Treat an unavailable current draft list differently from an empty one. Disable editing until the author can load the list. Make recovery during collection read-only and explicitly name sharing if voting is open.

**Acceptance:** A failed read hides Add idea. In collection, retry reads the same private list without a write or disclosure. During voting, the explicitly labeled retry shares the author's exact saved idea once with the fixture teammate.

**Status:** Signed `42f9fc00d`; 166 Canvas tests passed, 8 opt-ins skipped, typecheck passed. No real Portal, native or deployment test.


## Prompt 323: Do not send Canvas frame feedback from a held Enter key

**Task:** Keep a typed frame comment or reply private on auto-repeated Enter. Preserve Shift+Enter, the composition guard and the normal fresh Enter send.

**Acceptance:** In two local rendered participants, a held Enter keeps the draft and focus without sending. A fresh Enter shares exactly one copy with the teammate.

**Status:** Signed `44136362c`; three focused Canvas regressions and typecheck passed. No native keyboard or deployment test.


## Prompt 324: Prevent stale Editor Find results from opening a file

**Task:** Invalidate the former search results immediately when the user changes the query or Match case. Ignore clicks or Enter on those results while the new search runs.

**Acceptance:** A stale row cannot open a file after either change, even before the UI updates. Fresh Enter on the new result opens the new file once.

**Status:** Signed `c76818ced`; 14 Editor tests and typecheck passed. No native app test or deployment.


## Prompt 325: Keep Editor Find keyboard shortcuts out of text composition

**Task:** Let the input method handle composition and its fallback event. Do not open a file from auto-repeated Enter.

**Acceptance:** Composing Escape, Enter and ArrowDown are not intercepted; fallback code 229 does not open a file. Held Enter does not open a result; fresh Enter opens the exact file once.

**Status:** Signed `2c1c7156f`; 15 focused Editor tests and typecheck passed. No native keyboard test or deployment.


## Prompt 326: Search only after Editor Find text composition settles

**Task:** Keep partial input-method text in the search field only. Do not search partial text, update the remembered query, or let a previous result open while composing.

**Acceptance:** Waiting longer than the search debounce does not trigger a search or save interim text. The committed text searches once even when the browser follows composition end with a matching input event.

**Status:** Signed `7621677cd`; 16 focused Editor tests and typecheck passed. Native input-method behavior was not tested; no deployment.


## Prompt 327: Do not scan the workspace for a cancelled Editor Find

**Task:** Stop an already-cancelled search before asking Files, and stop when a late Files reply arrives after cancellation rather than starting a fallback scan.

**Acceptance:** An already-cancelled search makes no Files request. A refused request after cancellation neither scans nor reads files; an active failed request still falls back normally.

**Status:** Signed `99b58f0fe`; 17 focused Editor tests and typecheck passed. No native test or deployment.


## Prompt 328: Keep Editor Quick Open from interrupting input methods

**Task:** Pass composition keys to the input method and keep auto-repeated Enter from opening a file in Quick Open.

**Acceptance:** Composing Escape, Down and Enter, including the fallback event, do not close, select or open. Fresh Enter opens the intended file once; fresh Escape still dismisses.

**Status:** Signed `88f515cb0`; 164 Editor tests and typecheck passed. No native test or deployment.


## Prompt 329: Keep the current Agent output search after a delayed jump

**Task:** When the user types a newer saved-output query while an older match is still loading, preserve the new query and stop chasing the old match.

**Acceptance:** Hold the old match's page read, type a new query and release the old reply. The new results stay visible; the old match is not focused. Clicking the new result still jumps to it. No output is rewritten and no Agent run restarts.

**Status:** Signed `0e3212b74`; 28 Agent workspace tests and typecheck passed. No native test or deployment.


## Prompt 330: Retry an unreadable Agent output match without losing search

**Task:** Keep the query and matches visible when the selected line's page cannot be read. Explain the failure and let the user retry loading the exact same line.

**Acceptance:** A rejected page read neither clears search nor falsely highlights a line. No automatic read repeats. The explicit retry reads once and highlights the exact saved line, with no write or Agent run.

**Status:** Signed `d6272ebe1`; 29 focused Agent workspace tests and typecheck passed. No native test or deployment.


## Prompt 331: Do not copy blank Agent output while it is loading or unavailable

**Task:** Keep Copy disabled until saved-output text is available. Preserve partial Copy for a confirmed page and only indicate success after the existing clipboard helper confirms it.

**Acceptance:** Opening the viewer and failing the first read leave the fixture clipboard unchanged. Retrying the read enables Copy and sends only the exact confirmed page once.

**Status:** Signed `03c4148cc`; 30 focused Agent workspace tests and typecheck passed. Clipboard fixture only; no native test or deployment.


## Prompt 332: Restore focus after Agent clipboard fallback

**Task:** Remove the temporary copy field on success, refusal or exception. Restore prior focus only if the temporary field still owns it.

**Acceptance:** A fixture copy that throws leaves no hidden textarea and does not report success. An ordinary successful or refused fallback returns focus to the original input. If focus moved elsewhere independently, preserve it.

**Status:** Signed `46ac40587`; 34 focused Agent tests and typecheck passed. Clipboard fixture only; no native test or deployment.


## Prompt 333: Save one follower walkthrough when Remember is clicked twice

**Task:** For a teammate following a presentation, acquire the private Remember lock before a repaint. Release it after the local save or refusal, with deliberate retry available.

**Acceptance:** Two same-tick clicks start one local write. A refusal does not save anything or automatically retry. A fresh click stores the exact room marker once and does not make a Portal request, rejoin, or navigate.

**Status:** Signed `ad4cd20a2`; 40 Walkthrough tests and typecheck passed, one opt-in skipped. Rendered fixture only; no native test or deployment.


## Prompt 334: Do not remember a Browser walkthrough that ends while saving

**Task:** Before writing the private bookmark, recheck that the original presenter and room start still match and that the walkthrough is still active.

**Acceptance:** Hold the private bookmark read and deliver a confirmed End to the room without refreshing the follower controls. The stale interaction makes no bookmark write or success announcement, and it neither rejoins nor navigates. An active walkthrough still saves normally.

**Status:** Signed `30819fd20`; 41 Walkthrough tests and typecheck passed, one opt-in skipped. Rendered fixture only; no native test or deployment.


## Prompt 335: Keep Browser invite-copy feedback in its own walkthrough

**Task:** Only show clipboard success or refusal if the presenter is still in the original walkthrough and project. Acknowledge a normal deliberate copy as before.

**Acceptance:** Hold the exact clipboard request, switch projects, then deliver both success and refusal in separate fixtures. Neither shows an outdated toast or repeats the request. Within the original walkthrough, the exact code and standard feedback still appear.

**Status:** Signed `957f9b6d3`; 43 Walkthrough tests and typecheck passed, one opt-in skipped. Clipboard fixture only; no native test or deployment.


## Prompt 336: Keep Canvas chat unread when Portal cannot save the read mark

**Task:** Clear unread messages only after a confirmed read mark in the current Canvas chat. Deduplicate matching in-flight marks. A refusal keeps the badge and leaves a retry available when the person reopens chat.

**Acceptance:** Portal declines the first mark for a teammate's message. The message stays visible and the badge remains unread. Reopening sends exactly one mark for the original reader and sequence, then clears the badge. It sends no chat messages.

**Status:** Signed `dbc1c7878`; 19 focused Canvas chat tests and typecheck passed. Rendered fixture only; no native test or deployment.


### Prompt 336 verification: Canvas read marks can confirm out of order

In the rendered two-person fixture with the real messaging SDK and a scripted Portal, the first read mark remained in flight while visibility changed twice. No duplicate mark was issued. A new teammate message was marked read, then the older reply arrived. Reopening made no extra read or message post; the saved marker and unread badge did not regress. Signed test `0a918866e`; 20 focused tests and typecheck passed. No native test or deployment.


## Prompt 337: Start one Portal Audit CSV export at a time

**Task:** Lock the audit export before a second click and keep it locked through the download or clipboard fallback. Preserve the existing scope and filter guards and allow another deliberate export after completion.

**Acceptance:** Two same-tick clicks make one request. If download is blocked, the exact CSV reaches the fixture clipboard once and the button remains disabled until that result. A later deliberate click can export again.

**Status:** Signed `530acdb2f`; 14 Audit and CSV tests and typecheck passed. No actual clipboard, download or deployment.


## Prompt 338: Restore Portal focus after a clipboard fallback

**Task:** Remove the temporary field after success, refusal or exception. Restore the original focus only if the fallback still owns it.

**Acceptance:** The fixture clipboard refusal never leaves a hidden field. Focus returns to the initiating control when appropriate; an independently focused field stays focused. Confirmed and declined copies keep their original return values.

**Status:** Signed `6515c79de`; 18 focused Portal tests and typecheck passed. Clipboard fixture only; no native test or deployment.


## Prompt 339: Review one exact package version action on Portal Server

**Task:** Claim one Block or Unblock action before showing confirmation. Keep the reviewed package, version and reason fixed, and cancel the old review when its Portal view or account changes.

**Acceptance:** Same-tick Block and Unblock clicks show one review; the confirmed action calls the exact fixture API once. Switching accounts before approving starts no mutation or success message.

**Status:** Signed `798d7baeb`; 7 focused Portal tests and typecheck passed. Scripted data only; no live package action or deployment.


### Prompt 339 verification: A late package response stays in its original Server view

Rendered tests close the pending review and deliver a late confirmation with no fixture write. Separate tests let the original account send one write before leaving, then deliver acceptance or refusal after typing in the replacement account. The new draft and controls stay unchanged, and a stale status toast never appears. Signed test `1eb08a1f9`; 10 focused tests and typecheck passed. No live package action or deployment.


## Prompt 340: Keep Portal Catalog decisions with the exact listing under review

**Task:** Use one immediate lock for Approve, Reject, Block and Unblock in the listing sheet. Keep review inputs fixed. Abort an unconfirmed action when its listing, account or role changes, and suppress outdated follow-up status.

**Acceptance:** Same-tick Approve and Reject send exactly one decision. Replacing a listing while its Unblock confirmation is pending produces no write and does not change the replacement controls. A normal reviewed version action still works.

**Status:** Signed `01be9993d`; 12 focused Portal tests and typecheck passed. No live Catalog changes or deployment.


## Prompt 341: Keep Catalog template changes with the selected onboarding target

**Task:** Use one scoped lock for Save and Delete in the Catalog template editor. Drop the pending review after changing organization or workspace target. Preserve the current draft if the review is cancelled.

**Acceptance:** Clicking Delete and Save together starts only the Delete review, with zero writes before confirmation. Cancelling leaves the draft ready to save. Switching targets before confirming Delete leaves both templates unchanged.

**Status:** Signed `4f6b4dcd1`; 12 focused Portal tests and typecheck passed. No live template changes or deployment.


## Prompt 342: Keep two Portal administrators from overwriting each other's onboarding templates

**Why now:** Prompt 341 serializes actions in one editor. At `4f6b4dcd1`, the Portal template update and delete handlers still accept the template ID without an expected revision. Two administrators who opened the same default-app list can overwrite or delete each other's newer changes.

**Build on:** Catalog Templates, the existing edit permission, and Portal's current transactional template update/delete and audit events. Distinct from Team Board templates and the one-editor lock.

**Task:** Add a versioned, server-enforced precondition to update and delete an existing organization or workspace onboarding template. In Catalog, send the exact reviewed template and revision. If it changed, keep the local choices visible, show what Portal has now, and require a fresh review before any request. Don't silently retry or overwrite and don't make older servers look like they provide this protection. Leave templates for neighboring workspaces unchanged.

**Acceptance:** In a disposable loopback Portal, two fixture admins open the same template. One changes Notes from Suggested to Required. The other's stale Save and stale Delete each fail without an audit write or changing the saved template. The second admin's draft survives and a fresh reviewed change succeeds once. Check same-millisecond changes, a same-name workspace, permission loss, and a legacy client/server pair. Verify the effective onboarding list as an independent new member; do not install packages or touch production.

**Status:** Proposed, not implemented. Source evidence: `apps/portal/src/portal.ts` template requests and `crates/mini-portal/src/service/admin.rs` template mutations.


### Prompt 342 implementation: Reviewed onboarding template mutations

New guarded update and delete routes require the exact reviewed revision. Both make the permission and revision checks inside the same transaction as the write and audit; a refusal cannot edit the template or record a success. The revision advances even if two edits share a clock timestamp. Legacy routes remain compatible and cannot stand in for the new guarded path.

Signed `571204c33`. Two real disposable Portal tests verified stale update/delete, permission refusal, a fresh delete, an untouched neighboring template, and an independent member's effective onboarding list. Catalog review UI and mixed-version client behavior are not wired yet. No deployment.


### Prompt 342 implementation: Catalog uses the guarded template routes

Catalog submits the exact reviewed revision for edits and deletes of an existing template. Missing revisions disable those actions but leave the editor readable. A conflict or unsupported route leaves the open draft untouched and never falls back to an unguarded write. The create path remains distinct.

Signed `e3e740b84`; 16 focused Catalog tests and typecheck passed. Preserving dirty drafts when the active list refreshes and reviewing the latest template in place remain separate. No deployment.


### Prompt 342 implementation: Keep the draft beside the current live Portal template

A live Catalog refresh no longer destroys a dirty template draft. The newer Portal app choices appear separately, writes stay disabled until the operator deliberately reviews the same template again, and an old confirmation cannot delete the newer revision. A replaced or missing template is not silently reused.

Signed `135dd38ce`; 18 focused Catalog tests and typecheck passed. Still pending: explicit refresh after a server conflict when live events are unavailable, and a joined Catalog-to-disposable-Portal proof. No deployment.


### Prompt 342 implementation: Refresh a conflicting template without resending the edit

Catalog now offers **Refresh current template** after a refusal, even if no live update arrives. It keeps the private draft and blocks another write. An identical revision does not unlock it. The same newer template can be reviewed separately, and only a deliberate Save sends the draft with that revision.

Signed `a018f6a7a`; 19 focused Catalog tests and typecheck passed. Joined rendered Catalog-to-disposable-Portal verification remains next. No deployment.


### Prompt 342 verification: A real disposable Portal rejects and recovers two-admin Catalog edits

An actual rendered Catalog editor kept the second administrator's private draft while Portal rejected its stale write with 409. The refresh was one GET, and explicit re-review enabled exactly one newer write. The second admin deliberately kept the first admin's required app; an independent member's effective onboarding list confirmed it. The audit contained only the two accepted updates, with no delete.

Signed test `1458c0eb6`. Reproduce with `cargo test --offline --locked -p mini-portal --test api rendered_catalog_reconciles_two_admin_template_conflict -- --exact --ignored` with offline Portal JavaScript dependencies. This exercises the rendered app and real loopback server, not an installed Mini window, a first app launch, a live mixed-version server or deployment.


## Prompt 343: Keep Agent work-rule confirmation with the reviewed bot

**Task:** Allow one rules save or consent decision at a time. If the editor changes to another bot or its rules are replaced, discard stale confirmation UI; never carry a previous bot's consent into the new editor.

**Acceptance:** Rapidly click Allow anyway twice and Keep it waiting while the request is held. The one explicit approval writes once. Changing bots during the initial read/approval check leaves the new editor on its saved rules with no stale action. No actual model run or message send.

**Status:** Signed `abf208fd8`; 15 rendered Agent Work View tests and typecheck passed. Cross-window persisted rule revisions, live providers and deployment are separate.


## Prompt 344: Refuse Agent work-rule edits based on an outdated bot

**Why now:** P343 keeps one editor's confirmation with the intended bot. In `apps/agent/src/ui/controller.ts`, Bot Studio still reads the current rules, then hands a full replacement to the conversation writer. Another window can change the same bot's rules between review and the write; local UI locking cannot make that consent current.

**Task:** Capture the exact effective rules or reviewed revision before proposing the change. Check that basis inside the guarded conversation update, including retries after another writer wins. Read the newest rules on mismatch, explain what changed, and require a fresh deliberate change/review. Do not mirror stale rules to Portal, start any run, send anything, or permit a vague confirmation to cover new access.

**Acceptance:** In two independent views over a disposable Agent store, view A reviews one change, view B tightens the same bot's rules, then A confirms. A makes no rule write or registration change and B's stricter rules remain. A deliberate change based on the newest rules saves once. An unrelated model-name edit does not erase or broaden rules. Verify legacy default resolution and use no actual providers or outgoing messages.

**Status:** Proposed. P343 protects one view; this is the persisted cross-view follow-up.


## Prompt 345: Keep Bot Studio work settings on the last saved access

**Why now:** A failed audience edit left the unsaved selection visible and could supply it to the next access change. A rapid delegation action could also overlap registration in the same view.

**Task:** Display the confirmed audience, take-work and delegation settings. Allow only one pending settings change in the originating editor, show refusals without keeping an unsaved audience, and do not carry feedback to another bot. These protections do not replace the persisted cross-window checks in P344.

**Acceptance:** Refuse a broadened audience and verify a later toggle uses the saved audience. Hold a registration reply and rapidly click delegation; only the registration is requested. Move to another bot and resolve the reply; the second editor shows no old success. Use synthetic controller responses, no live registration.

**Status:** Signed and pushed as `83f240422`; 132 Work View and controller tests and typecheck passed. No deployment or live registration.


## Prompt 346: Keep Agent posting feedback with the reviewed report

**Task:** If the report on a task is replaced while Post report is pending, keep the pending operation exclusive until it settles, but do not display its failure as a result for the newer report. Preserve edits to the earlier report separately; a fresh review and click are required to post the replacement. Leave refusal feedback visible when the reviewed report is still current.

**Acceptance:** With a rendered Agent fixture, hold a post with private edits, replace the exact run/hash, then refuse the original post. Show the newer report and private edits separately, with no old failure attached to it and no extra submission. A deliberate review and post uses only the new body and identity. For an unchanged report, show its refusal.

**Status:** Signed and pushed as `40352b4b6`; 134 Work View/controller tests and typecheck passed in the working checkout. No actual post or deployment.


## Prompt 347: Recover an onboarding template after an unconfirmed create

**Why now:** Catalog guards updates/deletes by exact revision (P342). A new template uses a regular create route that generates a fresh ID on each accepted request. If Portal saves it but the reply is lost, creating again can duplicate default app configuration; looking up by name cannot distinguish another admin's deliberate same-name template.

**Task:** Add an exact, actor-and-scope-bound create receipt. Use one operation identity for the reviewed template; do not automatically resubmit a missing reply or identify a template by its name. Read-only recovery must distinguish confirmed, unconfirmed, removed, and unsupported responses. Check access again, retain no extra copy of the template contents, and never recreate a deleted template from an old operation. Keep legitimate separate creates and older clients compatible. Start with an atomic Portal API slice, then wire the Catalog editor only after proving the API.

**Acceptance:** On one disposable Portal, have admins A and B use separate profiles. Drop A's committed response while B creates a separate same-name template; restart Portal, and A's exact read finds only its own ID with no extra template or audit entry. Reuse A's identity with changed app rows and verify refusal; B cannot read A's operation receipt. An old Portal or an unavailable receipt never triggers a fallback write. No live templates or deployments.

**Status:** Proposed. P342 covers existing-template conflicts, not create recovery.

**Verified Portal API slice:** Signed and pushed as `7a02262de`. A restarted disposable Portal recovered the first admin's exact saved template even though a second admin made a separate same-name template. Read checks and identical retries made no duplicate; changed details conflicted, a legacy edit was reported as changed, and a legacy delete could not be replayed. 33 Portal API tests passed (five opt-ins skipped); the existing rendered P342 two-admin conflict rehearsal also passed separately. Catalog's new-template route is not wired yet. No deployment.

**Verified close and Catalog slices:** Signed `eed252d7e` adds an explicit close for an unrecorded request. A restarted disposable Portal recovers a lost close response, rejects a delayed create for the same operation and leaves an already-created template intact. Signed `41cadf6b9` lets Catalog check an unconfirmed save after reopening, use the exact confirmed template instead of a same-name neighbor, and close a request that never arrived without discarding the current draft. Four focused Portal API tests, 23 focused Catalog/contract tests and typecheck passed. The new Catalog and API behavior were verified separately; a composed disposable Portal rehearsal, native Mini and deployment remain separate.

**Composed proof:** Signed `c763e6e5d` joins rendered Catalog with a real disposable Portal and two synthetic admins. A lost save recovered the exact record despite a same-name neighbor; a lost close recovered read-only, a delayed create remained closed, and a fresh deliberate save created one record. The audit showed no extra create, edit, or delete. Native Mini and deployment were not exercised.


## Prompt 348: Accept one direct action from each Browser page menu

**Task:** Lock the exact popup immediately when a direct page action is chosen. Duplicate or competing actions before repaint do not open extra tabs or copy twice; a fresh popup is independent. Keep the original page-identity check.

**Acceptance:** Double-click Open Link and immediately click Copy on one rendered menu; only the new tab is requested. Reopen the menu and copy once.

**Status:** Signed `654d72479`; eight focused tests and typecheck. Nested Agent/Notes actions and native Mini were not exercised.


## Prompt 349: Announce the active Editor Quick Open result to assistive technology

**Task:** Give Quick Open an instance-local list ID and point the focused input to its real selected option. Keep selection, keyboard action and scrolling scoped to the same list; clear the reference when results disappear.

**Acceptance:** Arrow down updates the active option; a shorter result list exposes a valid option, Enter opens that displayed file, and an empty result list leaves no reference.

**Status:** Signed `c7a0effa0`; three focused tests and typecheck. Actual screen reader audio was not tested.


## Prompt 350: Stop Editor Quick Open indexing when the workspace changes

**Task:** Clear the prior index on workspace change and stop an old walk after its pending folder read settles. Do not read additional folders or accept index contents for the previous workspace.

**Acceptance:** Hold the first workspace's listing, open Quick Open in the next workspace, then release the old listing with a unique file and subfolder. Only the new file stays listed, and the old subfolder is never read.

**Status:** Signed `133f234c5`; 17 refresh and Quick Open tests and typecheck.


## Prompt 351: Keep a selected Canvas mention when discarding a literal saved draft

**Task:** Compare both the visible draft and the addressed mention before saying it is saved, treating it as the saved draft, or clearing it. Discarding the older literal must not remove a newly selected mention that looks identical.

**Acceptance:** Save a literal @name, select the real teammate mention with the same text, and discard the saved copy. The addressed draft stays private in the composer and sends only on a fresh explicit action.

**Status:** Signed `75b08ef2b`; three focused rendered tests and typecheck. No live Portal or deployment.


## Prompt 352: Confirm Browser site engine rules before using them

**Task:** Show and act on a new site engine rule only after storage confirms it. Serialize edits within the current Browser view and base each on persisted rules. A late load must not replace a newly saved rule.

**Acceptance:** Refuse the first write, preserve the old rules, and allow an explicit retry. Queue edits for two different sites and confirm both survive a late stale read.

**Status:** Signed `cfaf20218`; four registry tests and typecheck. Native switching and concurrent writes from separate views were not tested.


## Prompt 353: Keep an Agent review in the Editor workspace that requested it

**Task:** Recheck the workspace and project after the review panel loads. A delayed review must not display its contents, open its file, or surface old feedback in a newly selected workspace.

**Acceptance:** Hold the lazy panel, request a review, switch workspace, and release the panel. The old request is refused and the new workspace remains untouched. A fresh valid review opens and makes no writes.

**Status:** Signed `4f4020a65`; 23 review and refresh tests plus typecheck. No native Mini or deployment.


## Prompt 354: Keep a walkthrough guest when removal is refused

**Task:** Reconcile the presenter's guest list after a refused change. Calculate the next guest action from the reconciled list instead of the rejected optimistic list, without repeating the refused request.

**Acceptance:** Remove Ben while inviting Cara. Refuse the removal and verify Ben remains invited while Cara joins. A later explicit retry removes only Ben.

**Status:** Signed `9c2d8413f`; 21 room tests plus typecheck. Live Portal membership and offline receipt recovery were not exercised.


## Prompt 355: Do not reopen a replacement page after saving an engine rule

**Task:** Keep the Browser toolbar's deliberate site rule, but reopen only the exact page and workspace from the menu. A late confirmation must not reopen a different page or workspace.

**Acceptance:** Hold a site-rule save and navigate away or change workspace before it resolves; the rule request remains scoped to the original site and the replacement is not reopened. An unchanged current page reopens once.

**Status:** Signed `9adcf9917`; seven focused tests and typecheck. The sidebar command, which uses a separate route, was not covered.


## Prompt 356: Share the Browser page-menu action lock with Agent and Notes

**Task:** Use the same immediate one-action lock for direct actions and nested choices. Keep source-page validation. Do not treat a duplicate click as another Agent/Notes handoff.

**Acceptance:** Click Ask Agent, Save Selection to Notes, then Open Link before repaint. Exactly one handoff is queued, no new tab opens, and the menu closes once. The existing stale-page and newly opened menu cases still pass.

**Status:** Signed `cd1bb1194`; nine focused tests and typecheck. No real Agent run or native Mini test.


## Prompt 357: Check a pilot's connected Portal once per request

**Task:** Make the read-only Check connected Portal action exclusive before repaint. Invalidate a held result on Portal/workspace change without blocking a fresh deliberate check or submitting a pilot report.

**Acceptance:** Rapidly click twice while the capability lookup is held; one GET. Change away and back, reject the old display, and check again once. No pilot form value is set automatically.

**Status:** Signed `c257226dc`; 18 focused tests (one opt-in skipped) and typecheck. No live pilot report.


## Prompt 358: Refresh Agent scheduled runs when the bot roster changes identity

**Why now:** Work View scopes the scheduled-run load to the number of bots. Replacing one bot with another leaves the same number and can keep the old bot's rows or a late queue response on screen.

**Task:** Scope the queue to the exact current bot identities, not count or labels. On replacement, discard the old view and load the new queue; don't let an old response or action feedback reappear, or let a removed row start a run.

**Acceptance:** Hold the queue for bot A, replace it with bot B while both rosters have one bot, and release A's old response. Only B's queued run appears and only an explicit B action is sent. Also verify an older pending action cannot add an error or trigger a redundant queue read after leaving that view.

**Status:** Proposed. Use rendered Agent fixtures, no provider or outgoing message.


**Verified:** Signed `29dadfae9`. An equal-count bot replacement loads the current queue, ignores the original read, and prevents the older action's refusal from reloading or changing the replacement list. 136 Work View/controller tests plus typecheck. No live provider or deployment.


## Prompt 359: Keep Resolve refusal feedback with the Canvas frame reviewed

**Task:** If a thread Resolve is refused while the person moves to another frame in the same room, leave the refusal off the replacement frame. A refusal on the still-current frame remains visible.

**Acceptance:** Hold and refuse Resolve on Frame 1, switch to Frame 2, and verify the old error does not appear and the thread does not resolve. Return to Frame 1 and deliberately repeat the fixture refusal; the correct frame shows it.

**Status:** Signed `076ed26ae`; three focused rendered tests and typecheck. Only the exact owned Canvas hunk was staged. No live Portal.


## Prompt 360: Retry the exact failed page of private removed-frame drafts

**Task:** Give the private removed-frame draft list a read-only retry for the exact offset that failed. Do not reset to the first page or change, post, or expose any draft.

**Acceptance:** With 25 private drafts, fail the read of page two and click Retry. Only draft 25 appears, no storage writes or Portal posts occur, and the existing author-only case still passes.

**Status:** Signed `e38324d58`; two focused rendered tests and typecheck. No native Mini test or deployment.


## Prompt 361: Refresh the Agent Team Board queue for the current bot roster

**Task:** Share in-progress queue reads only for the exact team and bot roster. If a same-size roster replaces a bot, start a fresh read and ignore the old reply. Remove tasks from bots no longer in the list.

**Acceptance:** Hold a read for Scout, replace Scout with another bot, and complete both requests. Only the replacement appears, and it can refresh without waiting for Scout.

**Status:** Signed `6c6cecb2d`; 137 controller and rendered Work View tests plus typecheck. No live provider.


## Prompt 362: Clear Agent Work rows when the active Portal changes

**Task:** Observe the Host's collaboration-scope event when Work has already loaded. Clear the old rows before fetching the current account; a late response from the old Portal must not resurface them.

**Acceptance:** Hold a queue refresh, switch team while keeping the same bot, and deliver the old reply first. No previous rows reappear; only the new account's completed read restores rows.

**Status:** Signed `4cdedd3a1`; five focused controller tests and typecheck. Synthetic fixture only.


## Prompt 363: Prove a fresh invitee can launch an onboarding-template app

**Why now:** P5/P185 establish ordinary enrollment and workspace selection. P342/P347 establish template configuration and recovery, and separate Host tests cover installation. Those do not yet show a fresh invitee reaching a working app without an administrator stepping in again.

**Task:** Extend `tools/e2e/onboarding-workspace.e2e.mjs` and the rendered onboarding fixture. Use a fresh profile, provider-disabled reusable Host, disposable Portal and a tiny approved workspace-only app required by the reviewed template. Follow the generated invite link, establish the exact member role and workspace, verify the Host installs the exact app/version from the template, and use the real supported opening path to observe distinctive app content. Do not enter admin settings as the invitee, open production Mini, use credentials outside the fixture, or turn on a provider. Reuse verified build artifacts and check available disk.

**Acceptance:** The invited profile reaches the intended workspace and visibly opens the approved app. A second profile outside that workspace does not receive it. Capture enrollment, install source and launch as separate assertions. Do not count an app list entry, a fetched asset or a mocked openApp call as launch.

**Status:** Proposed after read-only fixture inspection. No launch proof yet.


## Prompt 364: Keep Browser sidebar engine-rule changes with the reviewed visit

**Task:** The sidebar should save the chosen site rule but reopen only the visit and workspace that selected it. Suppress an old success message after the tab navigates away.

**Acceptance:** Hold the rule save in the rendered command fixture, replace the tab address and engine, then release. The replacement keeps its engine and receives no old-site success message.

**Status:** Signed `34c7c0e1f`; 22 focused Browser tests and typecheck. The exact owned sidebar hunks exclude unrelated shortcut and Look Again changes. No deployment.


## Prompt 365: Do not repeat a Browser walkthrough invitation for the same guest

**Task:** When Invite is repeated for an already-listed guest, keep one access update. A separately invited teammate still gets a deliberate write. Do not change Portal membership or auto-retry a refusal.

**Acceptance:** Request the same guest twice in one turn, observe one room write, then invite a different teammate and observe just the new write.

**Status:** Signed `26d7e63a7`; 22 room tests and typecheck. No live Portal or deployment.

**P363 verification so far:** A fresh test profile accepted the actual Portal-issued link in rendered Shell, landed in the intended workspace with the member role, and installed the exact approved package from the workspace template. A separate team's workspace was not offered the app. The test has not yet opened the actual app view. Used an isolated provider-disabled Host, local Portal and headless Chrome; no deployment or native Mini.

**P363 verification update:** Signed test `d2ad66a0f` on `main`. Two isolated headless runs followed a genuine Portal-issued link, checked the member role and assigned workspace, installed the exact required version, and opened the app in the rendered Shell with the correct workspace context. Another workspace was not offered the package. Native desktop and production are not covered.

## Prompt 366: Keep walkthrough guest feedback separate from page sharing

**Task:** A refused Invite or Remove should appear on that guest's row, not replace successful page sharing feedback. A deliberate retry clears the old guest error; an in-flight action for that guest is not repeated.

**Acceptance:** Hold Invite, share the current page successfully, and then refuse Invite. Both results remain readable. Explicitly retry Invite and confirm the stale error clears without erasing the share result.

**Status:** Signed `e5ca04916` on `main`; regression failed before the fix, 66 focused tests and Browser typecheck passed after it (one opt-in skipped). No deployment.

## Prompt 367: Prevent competing Save, Run now and Delete in Recipes routine editor

**Task:** Once one routine action starts, block other actions in that sheet until it settles. Refusal keeps the draft visible and offers only a deliberate retry.

**Acceptance:** Click Delete twice and then Save before repaint, and reverse the order in a separate run. Only the first action writes. Refuse that write; the draft is still visible and controls are available again.

**Status:** Signed `f8a4ab117` on `main`; both orderings failed before the fix, then 165 Recipes tests and typecheck passed. No native build or deployment.

## Prompt 368: Protect teammate edits during Schedule grid moves and resizes

**Task:** A drag, resize, or keyboard nudge must write only against the event revision shown when that action started. If the event has changed, preserve the teammate's update and let the user try again from the current grid.

**Acceptance:** Run a stale keyboard nudge, a drag during teammate refresh, and a resize during refresh. None writes; a fresh nudge uses the exact new revision and preserves other fields. Follow up with two disposable Portal members to exercise a conflict arriving after grid dispatch.

**Status:** Signed `424e47cdf` on `main`; 123 Schedule tests and typecheck passed, with one real-Portal opt-in skipped. Not deployed.

## Prompt 369: Rehearse a stale Schedule grid move with two Portal members

**Task:** Hold a rendered grid keyboard move at the real Portal write boundary, commit a teammate's edit first, then release the held move. Verify the original reviewer sees a conflict without any silent retry.

**Acceptance:** Observe one write with the exact reviewed revision. A fresh room read still has precisely the teammate's version, including title and notes. Existing event editor Save and Delete rehearsals continue to pass against separate disposable workspaces.

**Status:** Signed test `1a03b17ac` on `main`; grid move, Save and Delete passed on a disposable loopback Portal with separate synthetic members; Schedule typecheck passed. Native pointer gestures and production are not covered.

## Prompt 370: Make Portal turn down only the exact held Agent report

**Task:** Introduce a separate Portal operation to decline one held report by task, run and report hash. Use the same atomic revision check as posting; keep the existing non-specific client route unchanged for compatibility.

**Acceptance:** Decline A, rerun to create B with identical text, then replay the decline of A or name the wrong hash. B stays waiting and exactly readable. Only the owner can decline B on a fresh review; the accepted decline posts nothing, and replay does not change it again.

**Status:** Signed `676876824` on `main`; 23 disposable Portal bot-work tests passed, one existing opt-in ignored. Agent UI wiring is Prompt 371. No deployment.

## Prompt 371: Send Turn down for the exact report reviewed in Agent Work

**Task:** Wire Work's Turn down on a held result to Prompt 370's exact-report endpoint. Tie feedback to the original report and keep a newer report or private edit untouched. Without a confirmed endpoint response, never fall back to the older write or silently resend. Keep ordinary non-report task controls independent.

**Acceptance:** Replace a viewed report with an identical-text newer run between click and commit. The older decline changes neither report nor local cache. On an older Portal returning not found or an interrupted reply, observe one exact request and zero older writes, then show a useful read-only way to check. A fresh, deliberate decline of the displayed revision still works.

**Status:** Pending app wiring and mixed-version tests; API prerequisite P370 is on main.

**P371 implementation update:** Signed `02958343d` on `main`. The Work view and worker carry run/hash to the exact endpoint. One guarded request is made; a missing route or uncertain reply makes no older write. Late success cannot remove an identical-looking newer cached report. All 200 focused Agent tests and typecheck passed. The composed real-Portal decline flow is still to be verified; not deployed.

## Prompt 372: Verify a stale Agent decline and a lost confirmation against Portal

**Task:** Rehearse the actual Agent Work screen, headless worker and disposable Portal with separate owner and reader. Hold an old report in the UI while Portal receives an identical-text replacement, then try declining from the stale view.

**Acceptance:** Only the named stale request is sent, and the replacement remains. Review the replacement deliberately and decline it once; lose that successful reply and use Check now. The screen shows the saved result without a second write, private notes stay private, and the teammate sees no posted report. The established Post report rehearsal must still pass.

**Status:** Signed test `05e8fa2d3` on `main`; both composed Portal rehearsals and Agent typecheck passed. No provider, native desktop or production verification.

## Prompt 373: Keep Reader citation feedback with the original PDF page

**Task:** Close More at the Copy citation click, not when the clipboard responds. A late reply must neither close a reopened menu nor show an old page's failure on a different page or PDF.

**Acceptance:** Delay and refuse copying a fixture citation, then reopen More. On the same page the copyable citation stays available; changing the page or document suppresses the old feedback; all reopened menus remain open.

**Status:** Signed `2c140f2c7` on `main`; all three regressions failed before the fix and 33 Reader rendering tests plus typecheck passed after it. No native clipboard test or deployment.

## Prompt 374: Restore a Notes history revision only once and preserve a newer preview

**Task:** Block a second History Restore while one is pending. Refusal leaves the reviewed preview available for a deliberate retry. A successful late restore cannot take over a different preview.

**Acceptance:** Double-click Restore before repaint; only one write reaches the fixture. Refuse it and confirm the preview stays put until a new click. Hold a different restore while selecting another revision; the newer preview remains selected after the write succeeds.

**Status:** Signed `03bf1fb7a` on `main`; baseline reproduced two calls, then 21 focused Notes tests and typecheck passed. Nothing deployed.

## Prompt 375: Check the current Canvas decision draft before publishing it

**Task:** Keep the decision and follow-ups editable while checking Portal support. If the draft changes before it is recorded, stop and require another deliberate Publish; once recording begins, keep the reviewed controls read-only until the outcome is known.

**Acceptance:** Hold Portal's capability reply, edit the follow-up, then release. No shared decision state or Teamboard task is created. The typed change stays, and a fresh Publish creates only the revised follow-up and decision.

**Status:** Signed `fca8ca3bf` on `main`; baseline created the earlier task, then 51 Workshop tests and Canvas typecheck passed (five opt-ins skipped). Real Portal and native verification of this exact race remain open.

## Prompt 376: Rehearse Canvas draft changes during real Portal publication checks

**Task:** With separate disposable facilitator and reviewer accounts, hold the real Portal capability reply while the facilitator edits a follow-up. Check the reviewer's Teamboard before and after an explicit second publish.

**Acceptance:** The first click sends no publication and creates no task. The deliberate second click publishes only the revised draft; after the lost confirmation is checked, both sessions see the same decision and follow-up once. The ordinary no-edit receipt case still passes.

**Status:** Signed regression `571e59b25` on `main`; both loopback rehearsals and Canvas typecheck passed. Reproduction uses the opt-in `rendered_workshop_publication` with and without `MINI_P375_EDIT_DURING_CHECK=1`. No native verification or deployment.

## Prompt 377: Keep Library uninstall confirmation attached to the reviewed install

**Task:** Dismiss an old uninstall review when the app or installation changes. Confirm only once, keep the reviewed data choice fixed while it waits, and do not navigate away from a replacement app when the old reply arrives.

**Acceptance:** Open an uninstall review in A, then load B. No action is sent until B is explicitly reviewed. Double-confirm sends exactly one request. If A's confirmed removal finishes with B on screen, the view remains on B.

**Status:** Signed `901fadb71` on `main`; both baseline failures reproduced, 23 Library tests and typecheck passed. Rendered test only; no real applications or data removed.

## Prompt 378: Refuse a stale Library removal at the Host write boundary

**Why:** P377 protects the visible review. Host currently re-reads and removes whichever package is installed for the requested ID and scope after acquiring its app lock. Another Mini window can replace that install between confirmation and request handling.

**Task:** Add a guarded removal operation that binds a review to the exact installed package and scope plus the selected data choice. Compare the identity while the same app lock is held, before stopping app activity, deleting data, or modifying grants. A missing older-host operation must not fall back silently to the unguarded one. Preserve supported CLI and ordinary permission behavior; never use production apps to test this.

**Acceptance:** In a disposable profile review v1, replace it with v2 in the same scope, then deliver the old removal. The new install, settings, storage and running work remain intact. A fresh exact review removes only the intended install. Cover reinstall of the same bytes, a different scope, and an older Host.

**Status:** Host source establishes the unguarded write boundary; a disposable regression and implementation are pending. P377 remains the separate rendered safeguard.

**P378 implementation update:** Signed `352f660f6` on `main`. A Host-session review names the package/scope and keep-or-delete choice. Stale scopes, even a byte-identical reinstall, are refused before stopping work or deleting data. The disposable fixture kept the replacement terminal and local note; exact fresh removal then worked. 16 real Host tests passed. Inventory/context changes conservatively invalidate an open review; existing CLI route is unchanged. Shell adoption is Prompt 379. No production removal or deployment.

## Prompt 379: Use the guarded Host uninstall route in Mini Library

**Task:** Library must send the exact Host review for the selected data choice to the new route, and never fall back to the legacy DELETE if the Host is older or the reply is uncertain. A stale review requires reopening and another deliberate confirmation. Standard app settings remain usable.

**Acceptance:** The rendered dialog sends the matching keep/delete proof exactly once. A replacement or missing support makes no older removal request, while an old in-flight reply never navigates away from the current app. Verify an older Host path using a fixture only.

**Status:** Pending Shell wiring and tests; P378 Host prerequisite is pushed.

**P379 implementation update:** Signed `05c2397d9` on `main`; Library sends the matching keep/delete review once and never falls back to legacy removal. Missing support disables the destructive control without blocking other settings; 409/404 require a read before fresh review. All 26 focused Shell tests and typecheck passed. Separate Host tests are P378; the full rendered-Shell-to-real-Host flow remains a verification follow-up. No real applications or data removed.

## Prompt 380: Rehearse reviewed Library removal end to end on a disposable Host

**Task:** Connect the rendered Library settings and its actual API client to an isolated Host. Review Delete data for a synthetic package, then replace that package with the identical archive in the same scope before confirming from the old dialog.

**Acceptance:** The stale Delete request receives a conflict, sends no legacy DELETE, and leaves the replacement's data. Check installation reads rather than removing anything. A separate fresh review with Keep data uninstalls the exact package, and the stored note survives reinstall. No live profile or real app data is involved.

**Status:** Signed test `075ee85ed` on `main`; the composed disposable-Host regression and Shell typecheck passed. Native desktop remains separate, as does real older-Host coverage (the older-contract UI fixture already passes).

## Prompt 381: Verify mixed-version Library removal against an actual older Host

**Task:** Start a pinned provider-disabled Host built before P378 in a fresh isolated profile. Install one synthetic package and open its settings with current Library.

**Acceptance:** The older Host returns no guarded review. Library explains why removal is unavailable, sends neither guarded nor obsolete removal, and the same enabled package remains readable. No external services or production apps participate.

**Status:** Signed compatibility test `24803c247` on `main`; older-Host rehearsal and Shell typecheck passed. The opt-in requires a pinned earlier Host and pinned `dev.test.legacy-removal` package. Not deployed.

## Prompt 382: Keep delayed Terminal splits in the original tab

**Task:** Bind a pending Split to the pane selected when it was requested. Switching tabs must not change its destination or steal focus. If the original pane closes, the new session gets its own tab without interrupting the current one.

**Acceptance:** Hold a synthetic terminal spawn, switch tabs, then release. The original tab gains one pane and the selected tab keeps focus and layout. Repeat after closing the original pane; the session opens in its own tab and the selected tab is unchanged.

**Status:** Signed `e67c53516` on `main`; baseline attached the split to the wrong tab, then 207 Terminal tests and typecheck passed. No real shell was started for these new regressions, and nothing was deployed.

## Prompt 383: Send only one pending Terminal close per session

**Task:** Repeated pane or tab Close actions should share the outstanding close for that session. If Mini refuses close, leave the pane available for a deliberate retry. Independent terminal sessions must not be affected.

**Acceptance:** Press Close twice before repaint while the synthetic close is held. One request is sent. Refuse it and verify the pane stays open, then click explicitly and verify it closes while its neighbor stays.

**Status:** Signed `e4c5724bf` on `main`; baseline sent two requests, then 31 focused Terminal tests and typecheck passed. No live session was touched.

## Prompt 384: Protect the last Editor keystroke when closing a tab

**Task:** Compare the current buffer to the saved version when Close is clicked. Do not rely only on the dirty marker from the previous repaint.

**Acceptance:** Edit and click Close in the same event turn. The document stays open and a save/discard review appears; cancelling preserves the exact edit. Restore the saved text and click Close before repaint; no unnecessary confirmation or write.

**Status:** Signed `6893f7f6f` on `main`; baseline silently closed the dirty buffer, then 169 Editor tests and typecheck passed. Native use and deployment are separate.

## Prompt 385: Keep Editor New File on the original name and workspace

**Task:** Dispatch one create-only request for the named file in the selected folder. If it fails, retain the name and show the error in the dialog. An old workspace reply must not close, replace, or put errors in the new workspace's dialog.

**Acceptance:** Double-click Create before repaint and observe one request. Refuse it and retry explicitly without retyping; the exact new file opens once. Separately switch workspaces while a refusal is held and verify the current filename is unchanged.

**Status:** Signed `310f262bb` on `main`; baseline sent two creates, then 22 focused Editor tests and typecheck passed. No real user files touched; no deployment.

## Prompt 386: Preserve competing sign-offs from another Mini window

**Task:** Save the exact checklist reviewed in this window with an atomic comparison. If another window changed it, keep its data and this window's typed item; refresh the list and require another deliberate edit. Send one write for repeated same-window clicks.

**Acceptance:** Hold Add sign-off, update an existing sign-off in the other window, then release. The already reviewed row survives and the typed item stays private. A fresh click appends the item without erasing the other review.

**Status:** Signed `42365fda8` on `main`; baseline overwrote the other window, then 110 Check-ins tests and typecheck passed (three opt-ins skipped). This is one Host's device-local storage, not Portal cross-device synchronization. No production data changed.

## Prompt 387: Verify real local sign-off conflicts with two Check-ins views

**Task:** Run two rendered Check-ins views against the same synthetic app storage in a fresh provider-disabled Host. Hold one view's Add, save a sign-off in the other view, then deliver the held request.

**Acceptance:** Host records the other review, refuses the stale Add, and the first view reads the latest list while keeping its own typed item. Only an explicit second Add saves both entries. No Portal, provider, or user checklist participates.

**Status:** Signed test `471decfa2` on `main`; the joined disposable-Host rehearsal and Check-ins typecheck passed. This proves same-device windows, not Portal cross-device checklist sync. Not deployed.

## Prompt 388: Reload unavailable release sign-offs without leaving the milestone

**Task:** Give Release gates a read-only Reload sign-offs action when loading the checklist fails, including after a conflict with another Mini window. Do not retry the rejected write or clear the typed item.

**Acceptance:** Fail the initial checklist load, then separately fail the refresh after a competing sign-off. In both cases, Reload sign-offs stays on the current milestone, preserves the draft and issues no write. A fresh Add is available after the latest list loads.

**Status:** Signed fix `5ec7cc433` on `main`; 111 Check-ins tests and typecheck passed (four opt-ins skipped). No deployment.

## Prompt 389: Save the exact Browser bookmark fields even before repaint

**Task:** Use the current title and selected folder when Save follows input in the same turn. Retain the exact-folder checks and the existing one-save guard from P285/P286.

**Acceptance:** Change both fields and click Save before repaint. The save callback receives the latest entered name and folder ID exactly once, not the page title in Unfiled.

**Status:** Signed fix `909254906` on `main`; 25 focused Browser tests and typecheck passed. No native verification or deployment.

## Prompt 390: Keep late workspace access feedback off the next screen

**Task:** Keep a submitted workspace access request attached to the original Portal account, organization and member list. If the user moves on before the reply, avoid posting an old success or error on the new screen. Read the actual request status when they return.

**Acceptance:** Hold the access reply, open another workspace and release a success or refusal. The open workspace shows neither stale notification nor a second write. Returning to the member list shows the server-reported status.

**Status:** Signed fix `0ae3a06b9` on `main`; 26 focused Portal tests and typecheck passed after checking upstream. Synthetic requests only. Not deployed.

## Prompt 391: Stop the whole Bot Studio test batch

**Task:** Let only one Test Bench action claim a bot's visible bench at a time. Keep Run all busy through every case, and cancel the batch if Stop is pressed. Ignore a result delivered after the stopped case, without starting the next case.

**Acceptance:** Hold the first case and click Run all twice plus a different Run case before repaint. Observe one scripted sandbox invocation. Stop and deliver the late result: there is no next case and no all-passed notice. A fresh Run all can then run both cases in order.

**Status:** Signed fix `14a17dfae` on `main`; 22 focused Agent tests and typecheck passed. No live provider run or deployment.

## Prompt 392: Use the live Canvas chat composer at Send

**Task:** Send and Save draft must use the latest typed message and explicitly chosen mention even if they happen before a repaint. Use the same submitted text and mention for the saved-draft receipt check, without consuming another draft.

**Acceptance:** After typing revised words or selecting a synthetic teammate, click Send twice in the same turn. Observe one callback containing only the revised words or the exact mention address, not the earlier partial text. Saved drafts still restore without sending.

**Status:** Signed fix `4e887555f` on `main`; 175 Canvas tests and typecheck passed (eight opt-ins skipped). New send cases use synthetic chat; no native or production verification and no deployment.

## Prompt 393: Keep a replacement private review after Agent Launch

**Task:** Launch once for the exact reviewed message that was clicked. On confirmation, clear only the matching stored draft with a compare-and-exchange. A newer review in this or a second view survives; an older Host that cannot compare retains the draft.

**Acceptance:** Hold confirmation, immediately repeat Launch for the same review, and replace its draft before the first reply. Only the first launch is accepted; reopening restores the replacement. Repeat with the replacement saved by a second view sharing the same storage.

**Status:** Signed fix `37d3572c5` on `main`; 21 focused Agent tests and typecheck passed. Synthetic storage and launch confirmation, not a real provider or native test. Not deployed.

## Prompt 394: Ignore an old Agent context refresh when the review changes

**Task:** Bind Review again to the exact open chat and review. A response cannot undo a later item removal, restore a cancelled review, or replace a newer review with an old storage error.

**Acceptance:** Hold the refresh while removing a source or closing the review. The choice survives both the response and reopening. Refuse an older save after a newer review is visible; its error does not replace that review. No Agent run is started by the refresh.

**Status:** Signed fix `47b287851` on `main`; 24 focused Agent tests and typecheck passed. Synthetic input and storage only. Not deployed.

## Prompt 395: Do not submit a Reader review to the last selected project

**Task:** In Share for review, changing project or destination invalidates the previous selection synchronously. Reject a Submit from before repaint until the selected destination has been reviewed. A deliberate new review uses the current title.

**Acceptance:** Select an existing review in Alpha, switch to Beta and submit in the same turn. There is no upload or revision. After Beta loads, edit the title and submit immediately; exactly one request targets Beta with that title and no change to Alpha.

**Status:** Signed fix `0467979ce` on `main`; 29 focused Reader tests and typecheck passed after the upstream moved (two opt-ins skipped). Synthetic upload requests only. Not deployed.

## Prompt 396: Verify Reader project switching with a real Portal

**Task:** Use rendered Reader, a disposable loopback Portal and two separate synthetic members. Prepare an existing Alpha review, hold the Beta review list and submit in the same turn as switching to Beta. The matured Beta selection can then be explicitly shared once.

**Acceptance:** There is no write before Beta loads. After the second submit, the separate Portal member sees exactly one new review in Beta, and Alpha is still at its original revision.

**Status:** Signed test `c7b798466` on `main`; the actual disposable Portal test and typecheck passed. Ran Reader's rendered review form and client, not installed or native Reader. Not deployed.

## Prompt 397: Keep a newer Focus preset choice while another saves

**Task:** Save a custom preset without changing the active duration if the person chose a different preset after clicking Save. If nothing else was selected, keep the normal behavior of choosing the newly saved preset.

**Acceptance:** Hold the 35-minute preset save, select 50 minutes and finish saving. Both presets exist, the Start button still says 50 minutes, and clicking it requests 50. With no intervening choice, the same save selects 35.

**Status:** Signed fix `bfe572e69` on `main`; 90 Focus tests and typecheck passed. Synthetic worker calls only. Not deployed.

## Prompt 398: Submit one Library publication while the confirmation is pending

**Task:** Claim the reviewed path, account and scope at the first Publish click. Refuse a duplicate click and keep Back and Close from leaving the confirmation while it is pending. Only a confirmed response hands off to My listings.

**Acceptance:** Hold a synthetic Library publication. Click Publish twice and immediately click Back and Close. Observe one request, stay on the confirmation, and show the outcome once after the reply.

**Status:** Signed fix `ad2fcf9e1` on `main`; 13 focused Shell tests and typecheck passed. No actual listings were published, and no deployment ran.

## Prompt 399: Report an unconfirmed Library publication without guessing

**Task:** If Portal returns no understood listing status, show Publication not confirmed in the Publish dialog and My listings. An empty listings read is not proof that publication failed. Direct the person to check My listings before another attempt; never resubmit from that screen.

**Acceptance:** Return an empty response to one synthetic publish call, then return no listings to a read. Neither screen claims Published or Nothing published yet, and the read makes no further write.

**Status:** Signed fix `81823bbc7` on `main`; 33 focused Shell tests and typecheck passed. No actual listings were published or deployed.

## Prompt 400: Keep Library listings and outcome under the same account

**Task:** Clear the previous account's rows, filters and publication notice when changing Portal accounts in My listings. Do not label last-account rows as current while the next read is slow or unavailable. A retry reads only the selected account.

**Acceptance:** Use two synthetic accounts that list the same organisation. After viewing the first account's rows and notice, switch to a held, then failed read for the second. No old rows or notice appear. Retry makes one read for the second account and no publication write.

**Status:** Signed fix `d7a2c55ba` on `main`; 34 focused Library tests and typecheck passed after rechecking upstream. Synthetic accounts only. No deployment.

## Prompt 401: Honor Schedule's private audience before repaint

**Task:** Save the current Schedule event draft, not the previous rendered form. An immediate Only me choice must be honored, even if Create is clicked before repaint. Keep private events out of the shared schedule and omit the live-session flag.

**Acceptance:** Change the title, click Only me and immediately click Create. Observe one request using the new title and private audience, without a live flag or any shared write from the dialog.

**Status:** Signed fix `a2b0f37d6` on `main`; 124 Schedule tests and typecheck passed (one opt-in skipped). The new case checks the form's callback, not a native or real shared schedule. No deployment.

## Prompt 402: Verify Only me stays out of the teammate's Portal schedule

**Task:** Run the rendered Schedule app with the real SDK's personal storage driver and a disposable Portal's shared schedule. In the new-event form, select Only me and click Create in one turn.

**Acceptance:** Read back one exact event through the personal driver. In a fresh teammate room, read only the original shared event. Observe no shared write or Portal call from the personal room. Existing real Portal save, grid and delete conflict cases still pass.

**Status:** Signed regression `56542a204` on `main`; all four disposable Portal scenarios and typecheck passed. Personal storage used synthetic KV, not a native app profile. No deployment.

## Prompt 403: Make Schedule delete review claim the form before repaint

**Task:** Block a stale Save click or form submit immediately when opening event deletion review, not just once the confirmation is displayed. Keep must restore the current draft, and Escape must still leave the review rather than closing the whole editor.

**Acceptance:** Open Delete and trigger both the old form's Submit and old Save button in the same turn. No write occurs. Choose Keep, confirm the unsent text survives, then deliberately save it once.

**Status:** Signed fix `611bd3569` on `main`; 13 focused Schedule tests and typecheck passed. Synthetic controls only; no native or live deletion and no deployment.

## Prompt 404: Send the current Portal message once and retain later typing

**Task:** Claim one thread send before repaint. Capture the current message, explicitly picked mentions and optional mail subject as one draft. Confirmation may clear only that draft, not any text typed while it was pending.

**Acceptance:** Edit a Portal DM and immediately press Enter plus Send. One request carries the latest body. Type the next draft before the first reply; after confirmation the message appears once and the new draft remains.

**Status:** Signed fix `7bc53e8bd` on `main`; 29 focused Portal messaging tests and typecheck passed after upstream was rechecked. Synthetic message service only. No real messages or deployment.

## Prompt 405: Match a Portal pilot listing to the exact installed update

**Task:** Verify an ordinary Portal-distributed app independently of first-party Browser. Compare the approved record read by the publisher, the pilot's offer and the installed update using the same app ID, version and checksum. Keep the control workspace on the previous version.

**Acceptance:** Publish one tiny synthetic 1.1.0 package only into the pilot workspace after both test Hosts install 1.0.0. Read the exact approved record without using the write response as evidence. The pilot gets and installs the matching offer; the other account has no update. Simulate a startup failure for the exact pilot installation and verify 1.0.0 is restored with settings intact.

**Status:** Signed integration `62b24294e` on `main`, passed against a real disposable Portal and two provider-disabled headless Hosts with no new build. The test discards the successful write response; it does not simulate a network loss or add a publication idempotency contract. This is a synthetic third-party package, not a first-party Browser release or deployment.

## Prompt 406: Keep Portal message unread badges until the read mark is confirmed

**Task:** Leave the last confirmed unread count in place until Portal confirms the mark for the visible conversation. Coalesce the in-flight request and offer deliberate retry after a refusal, without resending any message.

**Acceptance:** Hold and refuse a mark for sequence 60. The thread stays unread through the delay, refusal and visibility event. Two quick Retry clicks make one mark at sequence 60; only acknowledgement clears the badge.

**Status:** Signed fix `d472cc860` on `main`; 30 focused Portal messaging tests and typecheck passed. Synthetic message service only; not deployed.

## Prompt 407: Create one Portal conversation while the request is pending

**Task:** Send one New conversation request before repaint. Lock the reviewed form and keep it open until the response. On refusal, keep the title, scope and recipients for an explicit retry. A confirmation must not open a conversation after the dialog has unmounted.

**Acceptance:** Hold a synthetic channel creation, double-click Create, then immediately click Cancel. One request goes to the original scope. Refuse it and verify the title remains. Only a fresh click creates and opens the channel.

**Status:** Signed fix `03fe6b9cb` on `main`; 31 focused Portal messaging tests and typecheck passed. No real conversations, messages or deployment.

## Prompt 408: Keep new Portal channels in the reviewed project

**Task:** Invalidate an older New conversation confirmation immediately when switching kind or channel destination. A removed destination is no longer selectable for submission. Require a fresh confirmation once the revised choice is shown.

**Acceptance:** Choose the narrower project and click Create channel before repaint. No request reaches the old workspace. Click again after the project appears and verify one request for that exact project.

**Status:** Signed fix `84fe4a1c6` on `main`; 32 focused Portal messaging tests and typecheck passed after upstream was rechecked. Synthetic channels only. No deployment.

## Prompt 409: Verify project-only channel creation with three real fixture accounts

**Task:** Run rendered Portal Messages through the production messaging SDK and a disposable loopback Portal. Choose the project and click Create before repaint, then explicitly click again when the project is visible.

**Acceptance:** Zero requests use the prior workspace. A quick double-click after repaint sends one exact project request. The invited teammate reads the same single channel; a member in the control workspace sees none.

**Status:** Signed test and runner `e7eb3e34f` on `main`; the three-member rehearsal passed twice, plus 32 focused offline tests and typecheck. No installed native UI or deployment.

## Prompt 410: Open a Browser project link only in the selected profile

**Task:** Claim one explicit profile choice before repaint. While creating the project profile, do not also open in Personal. If the prompt is replaced while setup is pending, the old reply cannot open the old link or dismiss the new prompt.

**Acceptance:** Hold the synthetic profile creation, double-click Make a profile and click Open in Personal. Only one profile request occurs. Replace the link and release the reply: nothing opens. Deliberately pick Personal for the replacement and see only that link open.

**Status:** Signed fix `72cf072b1` on `main`; 15 Browser identity tests and typecheck passed. No real profiles, sign-ins, native check or deployment.

## Prompt 411: Confirm Browser project-profile clearing once

**Task:** Bind the confirmation to the displayed project profile and current removal checkbox, and allow only one clear while confirmation is pending. A late reply from a replaced dialog must leave the new dialog alone.

**Acceptance:** Change the checkbox and immediately click Clear twice and Cancel. The synthetic API gets one request for the displayed project with the latest checkbox value. A refusal preserves the option and requires an explicit retry; a different profile starts unchecked.

**Status:** Signed fix `aaf6ed265` on `main`. 17 focused Browser tests and typecheck passed. No real profile, native UI, or deployment.

## Prompt 412: Keep adding a Browser project profile in the reviewed account

**Task:** Submit one Add choice while confirmation is pending. Reject a click on the previous account's project list, and keep a late creation reply from closing the new account's dialog.

**Acceptance:** Rapidly click the first and second project; only the first calls the synthetic profile service. Change accounts before the response and verify that it cannot close the new list. A click on an old row before repaint makes no request.

**Status:** Signed fix `5f1cce390` on `main`; 19 focused Browser tests and typecheck passed. No actual profile or deployment.

## Prompt 413: Rehearse one Browser-to-Agent result review across two Mini profiles

**Why:** P3's cross-app runner ends in the author's Editor. P10's share runner delivers a Browser reference. Neither is evidence that a result from a Browser-fed Agent run reaches the intended teammate without also publishing the author's private context.

**Task:** Reuse the guarded disposable Host and Portal harnesses, the existing Browser-to-Agent handoff and the existing Agent result-sharing route. Give a sender and an invited teammate independent profiles. From a loopback fixture with two distinguishable passages, explicitly pick one passage and send it to a scripted offline Agent. Have the sender review the result and send it through the existing project review path; have the teammate open it from their own Portal. Do not build a second sharing API or copy the result by hand.

**Acceptance:** Exactly one scripted Agent turn receives the chosen passage, never the unselected passage or private tab state. The recipient can identify the project and exact shared result; a control account outside the project cannot open it. Verify cancellation makes no share, and a late result from another visit cannot replace the one reviewed. Report whether each step used rendered source, an installed app, or an API fixture, and record the first unsupported step if the join fails. No real accounts, model or deployment.

**Status:** Planned from source and runner review at `5f1cce390`; the joined journey has not been run.

**Local proof, not published:** Production Browser selection code sent one intent to the rendered Agent composer through a stubbed bridge. The actual Agent launch parser and controller attached the exact selected text; Send opened one scripted turn. Stale and private selections sent nothing. Four focused Agent tests and typecheck passed. The upstream Agent differs from this checkout after PR #69, so the exact test patch is held for verification on a matching baseline. This does not cover the Portal recipient, installed apps, or full journey.

## Prompt 414: Accept one action when closing the Browser toolbar menu

**Task:** Once a page action claims the toolbar menu, ignore a second click on the same or another action until the person opens a fresh menu.

**Acceptance:** Click Ask Agent twice and Save to Notes before repaint. Only the exact original Agent intent is sent; reopening the menu enables an explicit new Notes choice. The right-click menu and private-page restrictions continue to work.

**Status:** Signed fix `ae9687a56` on `main`. 31 focused tests and typecheck passed. No model invocation or deployment.

## Prompt 415: Keep older Portal snapshots in the filter that requested them

**Task:** Claim one Show older snapshots request before repaint. Separate snapshot lists by account, organisation and filters. An old page reply cannot add rows or report an error in a new view.

**Acceptance:** Double-click Show older snapshots in a synthetic 50-result view. Only one read starts. Switch workspace filters before the response; the prior rows are hidden and the late older page does not appear with the new results.

**Status:** Signed fix `f55dbf802` on `main`; 12 focused Portal tests passed, 3 opt-ins skipped, and typecheck passed. No real data or deployment.

## Prompt 416: Dismiss a Portal snapshot delete review when its view changes

**Task:** Tie delete review to the displayed snapshot and the current account's list or sheet. On leaving that view, dismiss the old confirmation; late results must not close another snapshot.

**Acceptance:** Open Delete in one synthetic account, switch accounts, then click the old confirm button. No delete request goes out. Deliberately review the second account's snapshot and verify exactly its ID is sent once.

**Status:** Signed fix `913e67427` on `main`; 13 focused Portal tests and typecheck passed. Three opted-in cases skipped. No real deletion or deployment.

## Prompt 417: Send snapshot revocation to the reviewed Portal organisation

**Why:** P416 protects the review but the prior SDK called DELETE on the read-only snapshot URL. The disposable Portal did not revoke the requested snapshot.

**Task:** Send the reviewed account, organisation and snapshot ID to the existing org-scoped revocation route.

**Acceptance:** With two synthetic Portal accounts, open a delete review on the first account and switch to the second. Zero revocations occur. Confirm the second account's snapshot once: the former reader can no longer open it and can still open the first account's untouched snapshot.

**Status:** Signed fix `005992465` on `main`. Rendered revoke and channel scenarios passed on a disposable loopback Portal, plus 34 focused tests (5 opted-in skipped) and typecheck. Run the tracked Portal fixture with its `snapshot-delete` scenario. No real user data or deployment.

## Prompt 418: Share one reviewed Agent answer with its project

**Why:** P413 verified the Browser-to-Agent draft and scripted turn locally. The existing Bot Work held-report gate passed on a disposable Portal, but it only shares the report of a task-bound run. The inspected ordinary chat did not establish a direct answer-sharing route; do not stitch the two checks together or present a seeded snapshot as a real share.

**Build:** Add an explicit Share answer action for a completed reply in an eligible project. Review the exact reply, named Portal account and destination before sending; share only the reviewed answer text, never the prompt transcript, raw attachments, hidden tool outputs or private Browser state. Reuse the Portal's project-scoped snapshot and existing read-only recipient view. Check current membership and exact reply revision before sending. Scope recovery to this one attempt, distinguish an unconfirmed response from a confirmed share, and never automatically resend. Keep personal chats local. If equivalent work already exists, close the tests against that surface instead of implementing another route.

**Acceptance:** Start with P413's selected synthetic passage and scripted answer. Cancel and confirm no Portal write. Deliberately share and have the teammate find and open exactly one read-only answer in the normal project view. The outside-workspace control must see none; switching project or replacing the run invalidates the review. Exercise committed-but-unconfirmed sharing without sending again. Keep a held task report and an ordinary chat answer separately labelled in the evidence.

**Status:** Proposed implementation; P413 and the task-bound P211 post/decline checks are separate, partial evidence.

## Prompt 419: Keep Browser toolbar page actions on the reviewed visit

**Task:** When the page action menu opens, retain the original visit and scope. If the same URL reloads, the workspace changes, or the user switches tabs, close the old menu without sending from it. Preserve the separate right-click menu action claim.

**Acceptance:** Each of the three changes prevents a synthetic Ask from sending; explicitly reopening a fresh menu works. Existing private-tab and right-click cases stay green.

**Status:** Signed fix `b3dac700e` on `main`; 34 Browser regressions and typecheck passed. Native input and deployed checks were not run.

## Prompt 420: Prove the existing Portal recipient view for a project Agent answer

**Task:** Seed one reviewed-answer fixture with the existing project snapshot API. Verify the normal recipient list and the exact read-only content, with a distinct signed-in account outside the workspace as a control.

**Acceptance:** The invited teammate opens exactly one Agent run snapshot and reads the fixture answer. The other workspace sees none in its normal list and gets not found if it opens the exact snapshot ID. The recipient view never sends a write.

**Status:** Signed test `486a2410f` on `main`; the `agent-answer-read`, snapshot revocation and channel scenarios all passed on disposable loopback Portals, plus 34 offline Portal tests and typecheck. The snapshot was seeded, not shared by Agent; P418 send and full P413 join remain open.

## Prompt 421: Give an explicitly shared Agent answer one exact Portal receipt

**Task:** Use the existing project-readable snapshot format, write permission, retention, size limit and secret scanning. Restrict the new author command to a reviewed title and answer text. Use the same scoped read-only receipt after a lost reply; never look up by title or create again on a different destination. Stop admitting an old missing attempt well before retention can remove its row.

**Acceptance:** A synthetic author shares once, then recovers the same ID and content digest with a read-only check. Identical replay does not add a row; changing answer or project is refused. The intended teammate can read the saved answer but cannot read the author's receipt. The outside workspace gets not found. Revoking the answer or using an expired missing attempt cannot recreate it.

**Status:** Signed backend `9c51742d1` on `main`; three answer-scope tests and the ordinary snapshot quota test pass on disposable Portals. The Agent UX is not wired and nothing was deployed.

**Next:** Teach Portal to advertise support, bind the Agent review to the exact run, reply and project, persist a timestamped attempt before sending, and reconcile by GET without a fallback POST. Require an explicit click and show no speculative success. Then join with the proven P420 recipient path; do not use a seeded snapshot for P413's full acceptance.

## Prompt 422: Check Portal support and match the exact answer receipt

**Task:** Advertise the versioned answer-share capability from Portal. Distinguish an old server from an unconfirmed connection and from an unavailable exact project. Bind the transport to the selected account, author, project, attempt and exact answer digest. Recovery uses only GET.

**Acceptance:** A synthetic old Portal causes no write. The same request uses only its original account and project; a changed answer never posts. A lost response, mismatched ID, digest or project never reports success. A fresh matching GET returns the one receipt.

**Status:** Signed `e16eeae09` on `main`; two Agent transport tests and typecheck plus three real Portal contract tests passed. This is the transport, not a visible Agent Share action or a restart test. No deployment.

## Prompt 423: Keep one Agent answer share attempt across views

**Task:** Reserve one attempt in the Agent's existing atomic store before dispatch. Save the account, project, author, attempt and answer digest, not the answer text. Reject stale review state before the write. If the response is lost, the other view or reopened Agent may only check that exact attempt.

**Acceptance:** Two views request the same reviewed run concurrently; one POST is made. Reconstruct the journal and confirm by GET; no second POST and no answer text in stored metadata. Leaving the review while reservation settles sends nothing and releases only that unused reservation.

**Status:** Signed `3f9711a55` on `main`. Four Agent journal and transport tests plus typecheck passed. Reopening the journal was simulated against fixture storage, not by restarting Mini. The actual Share dialog still needs to be wired. Nothing deployed.

## Prompt 424: Review the exact answer before sending or checking it

**Task:** Render the project and the answer text only. Opening and cancelling the dialog never share. Require a fresh check of the durable run after reserving the share and before dispatch. Reopening a pending attempt offers Check Portal rather than a second Send.

**Acceptance:** In the rendered fixture, Cancel causes zero writes. Confirm twice before repaint and get one POST. Simulate a lost confirmation, reopen, and confirm by GET only. If the saved run changes, refuse the review before network dispatch and leave no unused reservation.

**Status:** Signed `ef252662a` on `main`; six Agent tests and typecheck passed. The dialog component runs in its fixture, but the Chat entry point is not wired. No native, joined, or deployment claim.

## Prompt 425: Share a finished answer from its original Agent chat project

**Task:** Offer the review on an ordinary completed project chat, not Bot Work, replay, a personal chat, or a different workspace. Select only the final displayed answer bubble. Show the organisation, project and signed-in account. Recheck the exact durable run in its original workspace before dispatch.

**Acceptance:** Render the chat run with an earlier narration and final answer. The review shows only the final answer and named destination. Another workspace offers no share. A stale saved run sends nothing; a freshly reviewed run sends only the visible answer.

**Status:** Signed `cd1cdc57d` on `main`. Nine focused Agent tests and typecheck passed with local rendered source and a synthetic Portal bridge; upstream Chat/parts changes were isolated without importing unrelated work. The full Browser-to-Portal teammate journey remains to be run. Nothing deployed.

## Prompt 426: Rehearse a rendered Agent chat answer with a real Portal teammate

**Task:** Drive the normal run's Share answer action against a disposable Portal, with sender, invited teammate and outside-workspace account. Use the actual Portal command and receipt. Drop the committed response at the test bridge and reopen the view to check it.

**Acceptance:** Cancel leaves the teammate's list empty. After one explicit Share, the reopened Agent offers Check Portal instead of another Send. The teammate can read the exact visible final answer in Portal; the outside-workspace account sees none and direct open is not found.

**Status:** Signed test `7f686f609` on `main`; four Rust test cases including the opt-in rendered Chat-to-Portal case passed, plus Agent typecheck. The Agent run was seeded for this test and the Portal teammate read through its API; P420 separately proved its rendered recipient view. Browser excerpt/model and both live views in one run remain open. No deployment.

## Prompt 427: Join the Browser selection, Agent answer and Portal teammate check

**Task:** Use an explicitly assigned project chat. Take a current selected Browser passage through the real handoff code, render the Agent composer, run the scripted model once and share its actual resulting answer from the rendered chat. Do not seed the answer or snapshot. Recover the exact share after a dropped confirmation without resending.

**Acceptance:** Stale/private selections produce no Agent intent. The only scripted turn receives the chosen passage, never the unselected content. Cancelling leaves Portal empty. One explicit Share yields one exact answer readable by the teammate; the other workspace sees none. Reopening Agent checks instead of posting again.

**Status:** Signed test `a86c32b7d` on `main`; joined case passed twice on a disposable Portal, both adjacent Portal cases also passed, plus seven offline Agent tests and typecheck. The Browser engine/intent bridge and model are fixtures; recipient reads use the real Portal API. Not the installed/native Browser, ordinary intent chooser or rendered recipient in this same run. This supersedes the held P413 test patch.

## Prompt 428: Open the Browser-fed answer in the teammate's real Portal view

**Task:** Extend the same joined disposable Portal run to a distinct teammate session rendering the ordinary Shared snapshots view. Use only the original snapshot ID created by the Agent sender. Do not create or replace a snapshot during the joined recipient test.

**Acceptance:** The teammate opens the exact read-only Agent answer from the rendered list. The separate account outside the project does not see it and cannot open it directly. The recipient only reads, and the server still has exactly one saved answer afterward.

**Status:** Signed test `0894abc1c` on `main`; five Portal tests including the joined source sender and recipient passed, plus 13 offline tests and typecheck. Both views used the same disposable Portal; Browser engine, intent bridge, model and Agent storage are fixtures rather than installed/native verification. Nothing deployed.

## Prompt 429: Explain why an unscoped Agent answer stays private

**Task:** In an ordinary finished chat with no verified project provenance, show help instead of a Share button. Explain how to choose a project before sending a new question. Do not attach the older answer to a project, start a new run, or check Portal.

**Acceptance:** Opening the help displays the private-answer rule and the existing chat menu instruction. It makes no Portal calls or storage reads. A finished eligible answer still has its normal Share action.

**Status:** Signed fix `4a756ac3a` on `main`; six focused Agent tests and typecheck passed, one opt-in skipped. Nothing deployed.

## Prompt 430: Wait until a Browser project profile is saved before opening a link in it

**Task:** Stop publishing a project profile to the local view before the workspace store accepts it. Serialise requests in the same Browser view; an earlier workspace's queued request must not write to a newly active workspace.

**Acceptance:** A refused save leaves no phantom profile and a deliberate retry works. Two same-view requests wait for one saved profile. Switching workspaces while a save is pending prevents the next queued request and old on-screen state.

**Status:** Signed fix `6e8124abe` on `main`; 22 focused Browser tests and typecheck passed. Cross-window concurrent storage and native verification were not tested. No real project profiles or deployment.

## Prompt 431: Choose a project for a new Agent draft before its first Send

**Why:** The verified Browser-fed share flow currently needs a project chat chosen before the Agent runs. The existing project item takes a saved chat ID. A new Browser-fed composer has a draft slot but no chat ID, so the person can accidentally make an unscoped answer before they see that choice.

**Build:** Offer a private-by-default project choice in the new-chat composer when there is an eligible connected project. Show the account and project before committing the choice, reuse the existing project picker and draft-attachment owner, and do not create a run until ordinary Send. Keep typing, attachments and the previous private draft intact if the choice is cancelled, the context changes, or storage refuses. Attach the chosen context to the first durable run, not to older answers. Do not infer consent from the Browser tab, silently adopt the current project, or auto-share the result.

**Acceptance:** Start from an ordinary Browser handoff into a fresh Agent composer. Cancel produces no project assignment/model/share. Explicitly choose the project, then send once; the model gets exactly the reviewed draft in that project. Switch account or change typing during a delayed save: the old choice cannot take over the new slot. Show clear feedback on refusal and prove the scoped reply is eligible for Share, without publishing it automatically.

**Status:** Proposed after inspecting the new-chat send admission, draft binding, and existing saved-chat project menu. No implementation or test of the chooser yet.

## Prompt 432: Bind an existing Agent draft to the reviewed project without sending it

**Task:** Reuse the new-chat binding and its existing unsent owner rather than copying draft text or attachments to another slot. Confirm the current account's exact project, save the project chat and keep the draft, then wait for ordinary Send.

**Acceptance:** The Browser draft and its attachment survive binding and no model runs during preparation. The first deliberate Send uses the saved project. Another preparation or Send while the first choice is pending is refused; changing typing or account during the check leaves the original draft unsent and no new chat selected.

**Status:** Signed controller slice `30529cfd0` on `main`; 11 focused tests and typecheck passed with synthetic storage/provider. The product's visible pre-send choice and its named-project review are not connected yet. No deployment.

## Prompt 433: Show the current project and account before moving an Agent draft

**Task:** Offer Use current project in an ordinary new-chat composer. Review its name, organisation and selected Portal account before creating the scoped chat. Revalidate the exact destination and original draft on explicit confirmation.

**Acceptance:** Opening or cancelling does not create a chat or send. Confirm preserves the draft and attachments before the first Send. Replacing typing, account, or signed-in Portal identity while validation is pending leaves the draft private and sends nothing.

**Status:** Signed `3b8e7c1bf` on `main`; 12 rendered/Agent tests and typecheck passed, two opt-ins separate. No deployment.

## Prompt 434: Exercise the pre-send project chooser in the joined teammate rehearsal

**Task:** Replace the test's seeded project chat with the normal rendered Use current project flow on the Browser-fed draft. Continue through explicit Send, Share, lost-reply check and the teammate's rendered Portal snapshot viewer on the same disposable Portal.

**Acceptance:** Cancelling project choice leaves no chat or model request; confirming scopes the existing draft without sending. One later explicit Share creates the exact answer, the intended teammate opens it, and the outside control sees none.

**Status:** Signed test `db2044605` on `main`; the joined disposable run and Agent typecheck passed. Browser selection and intent dispatch use fixtures, with no installed or native proof. Nothing deployed.

## Prompt 435: Open a specific Agent answer only in its original Portal context

**Task:** Allow the Portal pane to start on a confirmed Agent answer ID in Shared snapshots. Accept only the original account, organisation, workspace and project, without switching any of those on the person's behalf. Do not substitute another organisation when the requested one is unavailable.

**Acceptance:** An exact scoped request opens one read-only snapshot view; mismatched project, workspace, account or organisation and public-token-shaped input do not open a snapshot. Leaving the reviewed context clears the original launch.

**Status:** Signed `b0a495f03` on `main`; 22 focused Portal tests and typecheck passed (five opt-ins skipped). Installed view routing remains a separate test.

## Prompt 436: Let the Agent sender open the confirmed answer in Portal

**Task:** Add Open in Portal to the confirmed share dialog. Use the exact receipt ID and original chat scope, once per deliberate click. Do not construct a public link or reuse the share write.

**Acceptance:** No open button before confirmation. After one verified save, rapid double-click requests one scoped Portal pane for the exact receipt, with no second POST.

**Status:** Signed `9b5aa52ba` on `main`; six focused Agent tests and typecheck passed (one opt-in skipped). The Agent navigation request and Portal route were checked separately; not a packaged or installed Host navigation test. Nothing deployed.

## Prompt 437: Do not open an old Editor Quick Open result while typing

**Task:** Let the new query render before accepting a result. Ignore Enter or a click aimed at the old list in the same turn, and accept one result per opening.

**Acceptance:** Type another filename and immediately press Enter and click the old row. No file opens. Once the matching result is visible, one action opens it; reopening Quick Open allows a fresh choice.

**Status:** Signed fix `32dbf9bc8` on `main`; 18 focused tests and typecheck passed. No native engine or deployment.

## Prompt 438: Keep Editor Find focus and file opening in the right instance

**Task:** Give each Find in Files instance its own list and option IDs. Expose the actual active option to assistive technology, scroll within that list and claim only one result before closing.

**Acceptance:** In two rendered Find instances, each input points to its own result. Rapid Enter and click in one opens that one file once and sends nothing from the other view. Existing search, input-method and stale-result checks still pass.

**Status:** Signed fix `37529e5ef` on `main`; 22 focused Editor search tests and typecheck passed. No native screen-reader test or deployment.

## Prompt 439: Keep Editor Quick Open from opening a file during text composition

**Task:** Extend Prompt 328 beyond flagged key events. Track the search input's composition lifecycle so a result click or a key without the composition flag cannot act while the input method still owns the search.

**Acceptance:** Click the visible result and press unflagged Enter and Escape during composition. Do not open a file or dismiss the picker. After composition finishes, a deliberate Enter or click opens only the matching result once.

**Status:** Signed `b94d791b3` on `main`; reproduced the premature open before the fix, then 10 focused Editor tests and typecheck passed. No native input-method test or deployment.

## Prompt 440: Do not announce a rejected Notes conflict choice as saved

**Task:** In a shared note, announce that the chosen version was kept only after its save succeeds. On a refusal, preserve the unsaved text and the save error.

**Acceptance:** Two synthetic members edit one note. Refuse Keep mine at the relay. The teammate retains their saved text, the author's text stays in the editor, and the UI does not announce success.

**Status:** Signed `9b9b02b38` on `main`; regression reproduced before the patch and passed afterward with 23 focused Notes tests and typecheck. Synthetic SDK relay, not live Portal or deployment.

## Prompt 441: Drop a Portal search handoff after its view closes

**Task:** Keep the rechecked pick list tied to the original mounted Project Search. Closing the search or changing project must prevent an old recheck from opening a result or sending its sources to an Agent draft.

**Acceptance:** Hold a snapshot read, close and reopen search, then release it. The abandoned search opens no Agent view. One fresh action in the reopened view passes exactly the reviewed source.

**Status:** Signed `ba79f87cf` on `main`; reproduced the stale launch before the fix. 19 focused Portal tests and typecheck passed with synthetic source data. No installed routing test or deployment.

## Prompt 442: Let Browser bookmark names finish composing before saving

**Task:** Keep the open bookmark dialog and its draft intact during an input-method composition. Do not save an intermediate name via Enter or mouse. Respect the existing single-save guard once the name is final.

**Acceptance:** Start composing a bookmark title, then press Enter and Escape and click Save before composition finishes. No write or dismissal. Commit the final title and explicitly save; exactly one request contains the complete title.

**Status:** Signed `b0e17b600` on `main`; 13 focused Browser tests and typecheck passed. A synthetic composition event reproduced the premature write before the fix. No native IME test or deployment.

## Prompt 443: Open one Files PDF in Reader while a request is pending

**Task:** Claim an Open in Reader request for the exact PDF and workspace before sending, and keep its button disabled until the outcome. If the workspace changes while the first handler is pending, do not dispatch the legacy fallback or show an old missing-Reader notice.

**Acceptance:** Rapid clicks send one request; a new deliberate click after completion is allowed. Switch the synthetic workspace during a pending lookup and release an unavailable reply; no legacy intent is sent from the new workspace.

**Status:** Signed `f661f089a` on `main`; duplicated request reproduced before the patch, then 42 focused Files tests and typecheck passed. Synthetic intent bridge; no native Reader run or deployment.

## Prompt 444: Keep the most recent Agent context review when an older preview returns

**Task:** Keep a new review request tied to the original chat and current review. Suppress an earlier preview or error once the user opens a newer one or discards the pending review.

**Acceptance:** Hold the first context read, open a replacement for the same chat, then release the old read. The replacement is still visible and is also the only draft restored on reopen. Nothing is sent to a model.

**Status:** Signed `6860599ee` on `main`; stale review reproduced before the patch, then 15 focused tests and typecheck passed. Synthetic platform, no real model or deployment.

## Prompt 445: Mark a Portal inbox item read once while its reply is pending

**Task:** Claim the exact inbox row before marking it read. Limit repeated Open or Mark as read actions until the write and its refresh settle. Leave the unread badge tied to confirmed rows, not to a click.

**Acceptance:** Hold the read reply for one unread thread and double-click Open. There is one mark request in the displayed account and one navigation. The unread badge stays until refresh confirms the change.

**Status:** Signed `83f921942` on `main`; duplicated read request reproduced before the patch. 14 focused Portal tests and typecheck passed, one separate opt-in skipped. No deployment.

## Prompt 446: Submit one Files folder bookmark change at a time

**Task:** Reserve the bookmark toggle before storage is called, disable the control until the reply, and reflect only the confirmed result from the original workspace.

**Acceptance:** Double-click Bookmark this folder on a synthetic folder with its reply held. One exact add call, no remove, and the control changes to Remove only after confirmation.

**Status:** Signed `4789dc55a` on `main`; before the patch two calls were reproduced. All 39 focused Files tests and typecheck passed. This is a per-view safeguard, not cross-window storage serialization. Nothing deployed.

## Prompt 447: Verify the Shell forwards the exact shared Agent answer to Portal

**Task:** Extend the Shell frame test to pass the Agent answer launch through the real message parser and frame handler. Check the Portal validator against the original project and the unrelated active workspace.

**Acceptance:** The original frame token sends the exact answer ID once to the Portal host request, with no caller-supplied context switch. The Portal validator accepts the project context and ignores the personal context. The Shell stays on its active workspace.

**Status:** Signed test-only `ec317df10` on `main`; 10 Shell tests and typecheck passed. The Host endpoint is stubbed. Installed launch, native UI, live access and deployment are not verified by this test.

## Prompt 448: Do not reopen a dismissed Portal snapshot when filters change

**Task:** Treat a request to open a shared snapshot as a one-time action owned by the current Shared page. After dismissal, list filter changes must not reuse the original route. Honor a genuinely new snapshot navigation.

**Acceptance:** Open the exact initial snapshot, close it, and change the location filter. Its detail is not visible or fetched a second time. Navigate to another exact snapshot and verify that it opens.

**Status:** Signed `8ae116f26` on `main`; reproduced the second read before the patch, then 23 focused Portal tests and typecheck passed (five opt-ins separate). Synthetic Portal UI only, no deployment.

## Prompt 449: Share one Team Board snapshot with the notes choice just reviewed

**Task:** Submit the current title and Include task notes choice even before the dialog repaints. Allow one share at a time and keep the dialog open while Portal answers.

**Acceptance:** In the same interaction, change the title, uncheck notes, and double-click Share. One request goes to the original project, with the updated title and no private fixture notes. Cancel does not dismiss the in-flight write; success is shown once after confirmation.

**Status:** Signed `335aac849` on `main`; duplicate reproduced before the fix. 29 focused Team Board tests and typecheck passed (two opt-ins separate). Uses a synthetic Portal bridge; no deployed or lost-reply recovery claim.

## Prompt 450: Make Team Board snapshot sharing work on the real Portal

**Why now:** P449 exercised the rendered dialog with a stub. The same click reached a disposable Portal and received HTTP 400 because Team Board sent an obsolete request shape.

**Task:** Use the actual Portal snapshot contract with an organisation-visible report, exact workspace and optional project, and the reviewed board data as content. Do not retry using a wider audience.

**Acceptance:** Render the ordinary Team Board dialog and exclude notes immediately before a double click. One report reaches the intended project; a teammate opens it without the omitted notes, a member outside that workspace cannot open it, and the sender sees one acknowledgement.

**Status:** Signed `d43c21716` on `main`. Reproduced 400 before the fix; real disposable Portal rehearsal passed afterward using the existing pinned binary, plus 64 focused offline tests and typecheck. Portal stored a report; a structured Board rendering and installed/native Mini proof remain separate. No deployment.

## Prompt 451: Show saved Team Board snapshots as read-only columns in Portal

**Task:** Recognize the exact Team Board report shape already stored by Portal. Display the saved tasks by column and show notes only when present in the snapshot. Leave unrelated reports as they were; do not ask for live board data.

**Acceptance:** Open a saved board report in the rendered Portal with a task without notes and another with notes. Both appear in the correct columns, only the saved note is shown, and the viewer makes read requests only. Ordinary JSON reports remain text.

**Status:** Signed `fff40ea08` on `main`; 41 focused Portal tests and typecheck passed (five opt-ins separate). The renderer uses a synthetic Portal response; P450 verified the stored shape with a real disposable Portal. No joined installed proof or deployment.

## Prompt 452: Rehearse the shared Team Board snapshot from sender to teammate

**Task:** Extend the existing disposable Portal runner to open the exact saved Team Board report in the teammate's actual Shared screen. Use the sender's stored snapshot, without seeding another report or using author credentials in the reader.

**Acceptance:** One confirmed share opens as structured read-only columns for the intended teammate. Excluded notes stay absent. The outside-workspace account sees no row or task text and reads no detail from the UI; the underlying endpoint also refuses that account.

**Status:** Signed test-only `e2ef1ed8b` on `main`. Sender and recipient tests passed on one pinned real disposable Portal, plus Team Board and Portal typechecks. The surfaces are rendered source via a fixture, not a packaged or native Mini run. No deployment.

## Prompt 453: Keep Reader on the original review after a comment or reply

**Task:** Refresh a sent comment or reply only from the same Portal review and project. Preserve the original review when the refresh does not match. Do not repeat the original write.

**Acceptance:** Send one synthetic comment, then return either a different review or the same review ID with a different project. Reader does not replace the visible review and offers to reopen it for a fresh read; exactly one original comment request was sent.

**Status:** Signed `9f262869b` on `main`; both mismatches reproduced before the fix. 22 focused Reader tests and typecheck passed (two opt-ins separate). No live PDF or deployment.

## Prompt 454: Run a Recipe with the inputs and mode just chosen

**Task:** Read the live form values and Run in background choice before a deliberate Recipe run, rather than the last rendered state. Retain the existing one-run guard.

**Acceptance:** Edit the URL, select background and press Run twice before repaint. One request contains the latest URL and background choice. The existing Browser preset and ordinary foreground paths still pass.

**Status:** Signed `0078c2378` on `main`; the fixture reproduced the old URL before the patch. All 166 tests in the offline Recipes suite and typecheck passed. No real Agent model was started and nothing deployed.

## Prompt 455: Withdraw a Portal submission only from its reviewed account

**Task:** Send the listing ID using the account that owns the open confirmation, not the mutable ambient account. Dismiss the review when its row or tab closes. In-flight feedback must not appear in a different view.

**Acceptance:** Change the synthetic ambient account without changing the open review, then confirm. One withdrawal uses the reviewed account. Reopen, leave My submissions, and click the obsolete confirm control; no request is sent.

**Status:** Signed `a2ba55545` on `main`. Both regressions reproduced before the fix; 18 focused Portal tests and typecheck passed, one separate opt-in skipped. No live submission withdrawn and no deployment.

## Prompt 456: Navigate once from the current Browser address, not a stale suggestion

**Task:** In the Browser's in-pane address bar, read the live field on Enter, refuse a suggestion for older text, and claim one navigation per focus session. Preserve activation of a current result when the result itself has focus.

**Acceptance:** Type a new URL, click the stale suggestion and press Enter twice before repaint. Exactly one navigation uses the new URL. A current, focused suggestion still opens once.

**Status:** Signed `a80a5dd4b` on `main`; three stale/duplicate callbacks reproduced before the fix. 25 focused Browser tests and typecheck passed. No native focus check or deployment.

## Prompt 457: Honor the latest optional cleanup choices when deleting an Agent chat

**Task:** Capture the checkbox choices when the person confirms, including edits made before repaint. Keep the existing preview gate and one-confirmation limit.

**Acceptance:** In a synthetic chat with one removable file, opt into cleanup, then uncheck it and immediately confirm. Exactly one chat deletion is requested with file cleanup off. Unavailable previews still cannot opt into cleanup.

**Status:** Signed `a99278ba8` on `main`; reproduced a stale cleanup request before fixing it. 18 focused Agent tests and typecheck passed with stubbed deletion. No real chat or file was deleted; nothing deployed.

## Prompt 458: Confirm one Capital-to-Focus timer start for the original hour

**Task:** Claim one start while a handoff is pending. Send the original workspace through the Focus handler to the existing worker check. Report success only for an active timer linked to the same hour, and distinguish pending approval from no installed handler.

**Acceptance:** Rapid clicks send one request with the expected workspace and hour ID. Pending approval does not show a started timer or an install suggestion. A confirmed active timer for the exact hour shows success.

**Status:** Signed `5431d0d2d` on `main`; 3 Capital UI tests, 23 Focus worker tests and both typechecks passed. Uses synthetic intent responses; deployed and older installed Focus packages were not verified.

## Prompt 459: Exercise the Capital-to-Focus workspace guard in the actual worker

**Task:** Route Capital's rendered start control through the Focus manifest's input mapping to the production Focus worker, with synthetic workspace storage.

**Acceptance:** Deliver the first request in a different workspace. No timer is stored or scheduled and Capital does not claim success. A new explicit click in the original workspace stores one timer for the exact hour and reports success.

**Status:** Signed test-only `54f96b3bf` on `main`. Four Capital tests and typecheck passed, including the real Focus worker behind a simulated Shell bridge. No installed app, real timer, or deployment.

## Prompt 460: Open a Portal document review in Reader once and report the real outcome

**Task:** Claim one open per review while its Reader handoff is active. Treat a pending approval differently from a missing handler. Fetch fallback page text only for an absent handler and only if the original review is still open.

**Acceptance:** Rapid clicks request one exact review. Pending approval does not read or show fallback text. Close the review during an outstanding handoff and return no handler; the closed panel makes no fallback request. Ordinary no-handler text preview remains available.

**Status:** Signed `853425bf4` on `main`; duplicate and stale fallback observed in the seeded pre-fix test, then nine focused Portal tests and typecheck passed. Stubbed intent and Portal transport; no native Reader run or deployment.

## Prompt 461: Keep Voice shortcuts from interrupting text composition

**Task:** Let the input method handle composing keydowns in the Voice view, including Escape and legacy IME key events. Ignore held-key repeats without blocking the release of a deliberate push-to-talk action.

**Acceptance:** Composing Escape and a composing push-to-talk shortcut send nothing. Held Escape does not end a session. Fresh push-to-talk and its release each reach the session once, and deliberate Escape still ends it.

**Status:** Signed `3c3ac390b` on `main`; the composing Escape regression failed before the fix. All 135 Voice tests and typecheck passed. The UI session was scripted; no native keyboard, microphone, or deployment.

## Prompt 462: Keep a Voice debrief preview with the latest selected project

**Task:** Apply the chosen project immediately, block Preview while its roster is loading, and ignore older roster responses so they cannot switch the destination. Keep the draft editable.

**Acceptance:** From Apollo, choose Boreal with a slow roster. Preview cannot show Apollo meanwhile. Choose Cedar and let its roster load, then release the old Boreal response. Cedar remains selected, its exact preview opens, and only explicit Share creates items in Cedar.

**Status:** Signed `9109d2efd` on `main`; reproduced an Apollo preview after selecting Boreal before fixing it. All 136 Voice tests and typecheck passed with synthetic project and Team Board calls. No live project changes or deployment.

## Prompt 463: Keep a manually reviewed Voice debrief assignee in the original project

**Task:** Treat a manually selected assignee as a decision for the reviewed project, not for every project that happens to contain that person. Refresh the roster without losing valid same-project choices. In the new project, leave those tasks unassigned until explicitly changed.

**Acceptance:** Assign a task in Apollo, reselect Apollo and retain the valid choice. Switch to Cedar where that same user is a member: Cedar's preview and submitted task contain no assignee for that manually assigned task.

**Status:** Signed `61138dc08` on `main`. The synthetic preview reproduced the cross-project assignee before the fix. After the unrelated upstream merge, all 33 focused debrief tests and typecheck passed on the unchanged debrief source; 137 Voice tests passed before that upstream merge. No live tasks or deployment.

## Prompt 464: Cancel a Team Board goal share before an obsolete confirmation can send it

**Task:** Invalidate the active recipient review immediately on Cancel. A Share callback must still belong to the exact active review when it runs.

**Acceptance:** Cancel a Support team's review and activate the outgoing Share control before repaint. No Portal write. Reopen Support's review and confirm: one share is written, and an exact status read recovers the confirmation without resending.

**Status:** Signed `d7e686eb4` on `main`. The stale control sent one request before the fix and none after it. All 12 focused Portfolio tests and typecheck passed with synthetic Portal transport. No live share or deployment.

## Prompt 465: Require a fresh Team Board review after returning to edit a goal proposal

**Task:** Invalidate the reviewed proposal synchronously when the person goes back to edit. Before claiming a receipt or recording anything, verify that the submitted review is still active.

**Acceptance:** Open the impact preview. Click Edit and activate the obsolete Record control before repaint: no local receipt and no Portal write. Preview again and confirm: one proposal is recorded, and reopening recovers a lost reply without resubmitting.

**Status:** Signed `0c6b53b6f` on `main`. The stale control recorded a proposal before the fix; it cannot after it. All 12 focused Portfolio tests and typecheck passed against synthetic Portal transport. No live proposal or deployment.

## Prompt 466: Prepare the latest instruction in the Agent handoff

**Task:** When Prepare is pressed, read the exact current text even if the view has not repainted. Keep the existing one-write guard. A lost acknowledgment can be checked without running Agent or resending.

**Acceptance:** Type a replacement instruction and press Prepare twice in the same turn. Exactly one preparation uses the replacement. Lose its acknowledgment and Check Portal: the saved instruction is shown and no Agent run starts.

**Status:** Signed `7ee3f05fe` on `main`. The earlier instruction reached the fixture before the fix. 16 focused Agent handoff tests passed, one separate opt-in skipped, and typecheck passed. Tests used synthetic Portal and no real provider or deployment.

## Prompt 467: Rehearse a Team Board goal proposal from sender to receiving team on one real Portal

**Task:** Run the rendered Team Board and recipient Goal Reviews test flows against one disposable Portal with two workspaces and separate credentials. Reuse the pinned binary; do not build or deploy.

**Acceptance:** Editing or cancelling sends nothing. Explicit reviews record and share exactly once despite lost replies. Only the receiving team can open the exact share and request changes; the original team sees that response. An accepted order stays accepted, and releasing a temporary hold leaves the queued order unaccepted.

**Status:** Signed test-only `82af9c99d` on `main`. The sender and recipient rendered-source tests passed against the same real loopback Portal. An outside-workspace read returned 404. The original channel rehearsal passed too. No installed UI, live accounts, or deployment.

## Prompt 468: Start an Agent handoff on the model and provider just selected

**Task:** Take the chosen model from the latest picker event at Start, not the previous render. Preserve one dispatch, no tools, and wait for the exact Portal start receipt.

**Acceptance:** Select between two providers with the same model name and immediately press Start twice. Exactly one scripted run uses the newly selected provider, with no tools, and saves one result.

**Status:** Signed `f159a5c75` on `main`. The previous provider received the synthetic request before the fix. 16 focused Agent handoff tests and typecheck passed; one separate opt-in was skipped. No real provider or deployment.

## Prompt 469: Review the latest package version and reason in Portal Server

**Task:** Capture the current package, version and audit reason when opening Block or Unblock. The confirmation and request must use the same values, even if the form has not repainted.

**Acceptance:** Replace all three fields and immediately open Block. The modal names the newly entered package and version, and approval writes those exact values once with the new reason. Leaving the sheet or account still aborts the review.

**Status:** Signed `958ca1534` on `main`. The modal named the previous package and version before the fix. 28 focused Server tests and typecheck passed, four opt-in tests skipped. No package was blocked or unblocked on a live Portal.

## Prompt 470: Keep competing pilot reports from overriding the first click

**Task:** Allow one report or stage action per rollout card while a review, request or refresh is pending. Once it has settled, a fresh explicit action is allowed.

**Acceptance:** Press Report pass and Report failure before repaint. Only the pass is posted for that pilot. After the card settles, deliberately report failure and see exactly one new write.

**Status:** Signed `346fdb38d` on `main`. The fixture received both reports before the fix. 22 focused rollout tests and typecheck passed; one opt-in skipped. No live rollout changed.

## Prompt 471: Do not switch the Browser's new-tab profile while composing text or holding a key

**Task:** Ignore composing keydowns and do not activate a profile from held Enter, Space or number keys. Keep repeated arrow navigation and fresh deliberate key activation.

**Acceptance:** Composing 3 and legacy IME Enter select nothing and remain unhandled. Held 2 and Enter do not choose. Holding Down still moves the highlight, and fresh Enter chooses that profile once.

**Status:** Signed `2de76d89d` on `main`. A composing key was consumed before the fix. All 20 focused Browser profile/tab tests and typecheck passed. No native keyboard test or deployment.

## Prompt 472: Keep a private Canvas workshop draft when discard is cancelled

**Task:** Immediately invalidate the exact local draft confirmation when Cancel or a page change dismisses it. Ignore stale confirmation callbacks while ensuring a fresh review can discard the exact matching local copy.

**Acceptance:** Cancel and immediately activate the old Discard local copy control. No storage write occurs. Open a fresh review and confirm twice: exactly one compare-and-swap removes that draft, its neighbours and the shared workshop stay unchanged.

**Status:** Signed `f40873cdb` on `main`. The stale click deleted the private fixture draft before the fix. 51 Canvas workshop tests and typecheck passed, including the two-view fixture; five installed-profile opt-ins were skipped. No live data or deployment.

## Prompt 473: Keep a cancelled Files name dialog from creating a file

**Task:** Tie every submission to the exact active name dialog. Invalidate the action on Cancel before repaint. On fresh confirmation, validate the current value of the field.

**Acceptance:** Click Cancel and the old Create file control before repaint. Nothing is created. Reopen, change the name and immediately confirm. Exactly one request uses the new name. Existing pending and refusal behavior remains unchanged.

**Status:** Signed `a2f38103f` on `main`. The cancelled name reached the fixture worker before the fix. All 39 focused Files UI tests and typecheck passed. No personal files or deployment were touched.

## Prompt 474: Create one Files checkpoint without reopening Rewind on a different file

**Task:** Claim one manual checkpoint at a time. Read and display its list only for the file view and workspace that requested it. Keep a newer list or an explicit close intact.

**Acceptance:** Double-click Create checkpoint for the first file and switch files while the save is pending. Exactly one request is made for the first file, and its late reply does not reopen Rewind. A fresh click on the second file still works.

**Status:** Signed `e2990e87b` on `main`. Two checkpoint requests were emitted before the fix. All 42 focused Files tests and typecheck passed. The new test uses scripted storage; existing restore tests use disposable files. Nothing deployed.

## Prompt 475: Verify the Files checkpoint stores the exact bytes behind the UI action

**Task:** Route the rendered Files checkpoint control to the real worker over the shared synthetic filesystem and storage. Hold the acknowledgment after the checkpoint is committed, then switch files.

**Acceptance:** The first file has exactly one checkpoint with its original contents. Opening the second file before the reply does not open the first file's history. A deliberate checkpoint of the second file shows only that file, and neither original is written.

**Status:** Signed test-only `e67e7ced1` on `main`. All 90 Files tests and typecheck passed. The joined test uses the actual worker with synthetic filesystem and KV; separate restore tests use disposable disk files. No deployment.

## Prompt 476: Import a Portal project into the latest selected workspace with the reviewed people

**Task:** At Import, snapshot the current workspace, name and complete people mapping. Accumulate mapping edits even in the same event turn and keep the existing bundle-replacement and one-request guards.

**Acceptance:** Change the workspace, two people and name before repaint and click Import twice. Exactly one request contains the new workspace and name, both people and the original reviewed bundle.

**Status:** Signed `7a335f9ef` on `main`. The old workspace and identity choices reached the mock before the fix. 17 focused tests and typecheck passed, including five existing local-only UI checks not in the commit. No live import or deployment.

## Prompt 477: Do not submit a Portal project import after Cancel

**Task:** Invalidate the chosen file immediately when the import dialog closes. An obsolete Import click must not use a cancelled bundle. A request already accepted for submission still keeps the dialog open until it settles.

**Acceptance:** Load a fixture bundle and click Cancel followed by the old Import control before repaint. The close callback runs once and no request is sent. A currently reviewed import still submits exactly once.

**Status:** Signed `ac9162556` on `main`. The cancelled bundle reached the mock before the fix. 18 focused tests and typecheck passed, including five existing local-only UI checks. No live import or deployment.

## Prompt 478: Rehearse the Project Import dialog between two real disposable Portals

**Task:** Use the export generated by one disposable Portal as the file chosen in the rendered import dialog. Authorize requests only on the loopback destination and preserve the existing project-move drill.

**Acceptance:** Cancel and immediately click the obsolete Import button: no request. Reopen, map the people, switch the destination and change the name before repaint, and double-click Import. The selected workspace gains one project with the new name; the previous workspace remains unchanged, and its member cannot read the import.

**Status:** Signed test-only `d7ca6a85a` on `main`. All 13 two-Portal checks and Portal typecheck passed with the existing pinned binary. Source-rendered import dialog and real loopback Portals; no native app, real account, or deployment.

## Prompt 479: Keep the Reader share destination when the picker switches away and back quickly

**Task:** Track the last project selection independently of repaint. Reset the old revision target and refresh the exact chosen project's review list before allowing publication.

**Acceptance:** From Alpha with a revision selected, pick Beta then Alpha in the same turn. The obsolete submit sends nothing, Alpha stays selected and its list refreshes. A new explicit submit creates a new review in Alpha, not Beta and not an old revision.

**Status:** Signed `f048fdf41` on `main`. The pre-fix picker stayed on Beta. 32 focused Reader tests and typecheck passed; two separate opt-ins skipped. No real PDF was uploaded or deployed.

## Prompt 480: Rehearse the Reader destination switch-back on a real Portal

**Task:** Extend the disposable Reader sharing drill with a quick Alpha to Beta to Alpha switch. Hold the refreshed Alpha list and verify the saved records as another Portal member.

**Acceptance:** While the refreshed list is pending, there are no uploads. After it loads, a fresh submit creates one new Alpha review, no Beta review, and leaves the original Alpha review at version 1. The original switch-to-Beta case still passes.

**Status:** Signed test-only `246bc757c` on `main`. Both real loopback fixtures, 23 offline Reader review tests, and typecheck passed; two unrelated opt-ins skipped. No native installation or deployment.

## Prompt 481: Report what actually happened after running or retrying a Weekly Check

**Task:** Use the worker result rather than generic Ran or Retried messages. Distinguish pending approval, unconfirmed publication, lost access, duplicate, failure and confirmed publication.

**Acceptance:** Run with approval pending and retry with failure or a lost publication reply. None claims success. Only an outcome with a confirmed saved update reports publication, and a removed check says it no longer exists.

**Status:** Signed `bf66ea294` on `main`. The old generic messages reproduced before the fix. All 47 focused Check-ins tests and typecheck passed. Synthetic replies only; no live run, publication, or deployment.

## Prompt 482: Load existing Weekly Checks before offering to make another

**Task:** Distinguish loading, confirmed empty, and failed reads. When the list is unavailable, offer one read-only retry and do not offer to schedule a replacement.

**Acceptance:** Hold and refuse the first list request for a project with an existing check. New check and Preview are absent. Rapid retry clicks start one read; success shows the original schedule, without creating or changing it.

**Status:** Signed `5359a3ae0` on `main`. The form appeared before the list returned before this fix. All 117 Check-ins tests and typecheck passed, with four opt-ins skipped. No live schedule changed or deployed.

## Prompt 483: Keep a Schedule event after cancelling its delete review

**Task:** Require an active delete review at the moment an occurrence or series deletion is requested. After Keep, the old button must have no effect.

**Acceptance:** For both a single event and a recurring event, select Keep and activate the old delete button before repaint. The draft and event remain untouched. An explicit new review still deletes only the confirmed scope.

**Status:** Signed `6641b3d94` on `main`. Both obsolete delete callbacks reached the fixture before the fix. All 126 Schedule tests and typecheck passed; one live-fixture opt-in was skipped. No live event touched or deployment.

## Prompt 484: Rehearse cancelling a shared Schedule series deletion on a real Portal

**Task:** Through the source-rendered Schedule, cancel a series deletion and click the old button. Verify the committed sequence and event unchanged as another member. Then let that member edit while a fresh deletion is pending.

**Acceptance:** Cancel issues no write. The later stale attempt is refused, the teammate's title and notes survive, and the editor keeps its unsent title. Existing private, grid and save cases still pass.

**Status:** Signed test-only `d5c535878` on `main`. All four disposable Portal Schedule scenarios and typecheck passed on the pinned existing binary. No installed UI or deployment.

## Prompt 485: Keep all updated Terminal profile fields before repaint

**Task:** Accumulate edits to the current profile synchronously. Keep must read the latest name, program, arguments, directory, variables and colours. An earlier edit should not replace a newer field update.

**Acceptance:** Change the name, program, arguments and environment fields in one turn and press Keep twice. Save writes one profile with all the new values and the original id. No program is started.

**Status:** Signed `1cabc6ed9` on `main`. The old values were sent to the fixture before the fix. All 209 Terminal tests and typecheck passed. No actual profiles changed or deployment.

## Prompt 486: Save only the active Terminal profile list once

**Task:** Treat Cancel as final for the dialog. At Save, read the latest profile list even if an edit or removal has not repainted. Claim Save once.

**Acceptance:** Cancel and click the obsolete Save twice: no settings write. From a fresh dialog, delete a profile and click Save twice before repaint: exactly one write omits the removed profile.

**Status:** Signed `6eecac027` on `main`. Both synthetic paths submitted duplicates before the fix. All 13 focused Terminal tests and typecheck passed after rechecking the upstream test formatting. No actual profile changed or program started.
