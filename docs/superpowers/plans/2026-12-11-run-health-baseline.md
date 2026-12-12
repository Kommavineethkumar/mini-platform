# Run health: baseline before stage 0-1

## Date and tree state

- Date: 2026-12-11
- Commit: `b5ac4d92d` (clean worktree on `feat/run-health`, current origin/main)
- Dirty files at capture: 4 (this work's own: `docs/CHANGE_REQUESTS.md` modified, plus the spec, plan and research note, untracked). No source file was changed.
- The command summaries below are the record; the full command output was not kept.

## Commands and results

| Command | Exit | Summary |
|---|---|---|
| `pnpm --filter @mini-app/agent typecheck` | 0 | `tsc -p tsconfig.json --noEmit`, no errors |
| `pnpm --filter @mini-app/agent test` | 0 | Test Files 317 passed, 7 skipped (324); Tests 4560 passed, 63 skipped (4623) |
| `pnpm lint:biome` | 0 | biome 15628 diagnostics in 82 rules; clippy not run; `lint-ratchet: ok` |
| `pnpm lint` | 0 | biome 15628 diagnostics in 82 rules; clippy 77 in 33 lints; `lint-ratchet: ok` |
| `pnpm lint:style` | 0 | 202 files with literals; color 758, fontSize 656, radius 242, spacing 792, shadow 229, zIndex 196; `lint-style: ok` |
| `git status --short \| wc -l` | 0 | 4 (this work's files only) |

## Pre-existing failures

None. Every command passed on the clean base.

## Lint counts

The ratchet prints totals, not per-rule counts, and passed, so each rule is at or below its recorded value in `tools/lint-baseline.json`.

| Rule | Recorded in `tools/lint-baseline.json` | Observed |
|---|---|---|
| `noUnusedVariables` | 36 | not above 36 (ratchet ok) |
| `noUnusedImports` | 47 | not above 47 (ratchet ok) |
| `noUnusedFunctionParameters` | 21 | not above 21 (ratchet ok) |
| `noUnusedPrivateClassMembers` | 2 | not above 2 (ratchet ok) |

## Printout review

Status: Pending (2026-12-11). The run data lives in the sealed host storage of the owner's running app, which this checkout cannot read, and `agent.health.printout.v1` only exists once this branch ships. No rule was retuned.

### What ships untuned

Values copied from `THRESHOLDS` in `apps/agent/src/core/run-health.ts` and `PRINTOUT_GATE` in `apps/agent/src/core/run-health-printout.ts`.

| Name | Value | Feeds |
|---|---|---|
| `repeatedToolError` | 3 | `repeated_tool_error` |
| `retryStorm` | 3 | `retry_storm` |
| `brokenToolRuns` | 3 | `broken_tool_across_runs` |
| `brokenToolWindow` | 5 | `broken_tool_across_runs` |
| `baselineRuns` | 5 | `cost_spike`, `slow_run` (earlier runs needed for a median) |
| `costMultiple` | 3 | `cost_spike` |
| `costFloorUsd` | 0.02 | `cost_spike` |
| `slowMultiple` | 3 | `slow_run` |
| `slowFloorMs` | 60_000 | `slow_run` |
| `loopRepeats` | 3 | `no_progress_loop` |
| `errorRateMinTools` | 5 | `high_tool_error_rate` |
| `errorRate` | 0.5 | `high_tool_error_rate` |
| `issueOpenOf` | 2 | Issues, not a rule |
| `issueWindow` | 5 | Issues, not a rule |
| `autoResolveClean` | 5 | Issues, not a rule |
| `ageDays` | 30 | Issues and ring rows, not a rule |
| `ringMax` | 1000 | Ring size, not a rule |
| `issueMax` | 200 | Issues cap, not a rule |
| `PRINTOUT_GATE` | 5 | The `flagged` list below |

### Why this is safe to ship untuned

- Stage 1 has no screen and no alert. Only `core/loop.ts` and `worker.ts` import the run-health code, so a mistuned rule shows nothing to the person.
- A stamp holds ids, counts and enums only. `RunFacts` has no free text: a stop reason is kept only when it is a short code, a model id only when it has a model id's shape, and a tool name only when it is a declared action id, an MCP tool id or one of the loop's own tools (anything else counts as `unknown`).
- Per-run stamps (`runstamp:`) are removed by the host's 30-day retention sweep (`retention` in `apps/agent/manifest.json`, class `transcripts`) and when their chat is deleted. The ring and the Issue book (`rh:`) are single keys rewritten on every stamp, so that sweep, which goes by last write, does not remove them while the agent is in use: ring rows go when they are older than `ageDays` or over the `ringMax` count cap, and Issues go by `ageBook`. Deleting a chat also removes its runs' ring rows, a bot's own Issues, and its run ids from other Issues.

### How to run the printout

- Action: `agent.health.printout.v1`, input `{ "limit": 200 }`. `limit` is an integer from 1 to 200 (manifest) and defaults to 200 (handler in `apps/agent/src/worker.ts`).
- There is no documented command or dev console call for running a worker action by hand. The only scripted way is the test-only `apps/agent/test/e2e/agent.e2e.mjs`, which sends `POST <host url>/api/v1/actions/invoke` with headers `Authorization: Bearer <shell token>` and `Content-Type: application/json` and body `{ "action": "agent.runs.list.v1", "input": {} }`. The same request with `{ "action": "agent.health.printout.v1", "input": { "limit": 200 } }` is the equivalent. That script starts its own throwaway host, so it was not run against the owner's profile, and whether the owner's app exposes a URL and token is not confirmed here.
- The first call writes: for finished runs that have no stamp it writes the stamp, the ring row and any Issue update before counting (`buildPrintout` calls `backfillStamps` first). Apart from those derived records the action is read-only.

### How to read it

| Field | Meaning |
|---|---|
| `generatedAt` | When the printout was built. |
| `considered` | Runs with a readable stamp, newest first, up to `limit`. |
| `cleanLooking` | Runs with status done and no `bad` hit. |
| `rules` | One entry per rule that fired: `id`, `level`, `runs` (runs it fired on, each run once), `sample` (up to 5 of `runId`, `subject`, optional `key`). `used_fallback_model`, `escalated` and `guard_tripped` are `info`. Stage 1 never emits `circuit_opened`; it comes back in stage 3. |
| `openIssues` | Open Issues: `fp`, `state`, `count`, optional `cameBack`. |
| `flagged` | `id` and `cleanLookingRunsHit` for each rule over the gate. |

A rule lands in `flagged` when `cleanLookingRunsHit` is more than `PRINTOUT_GATE` (5). For one rule, a run counts when its status is done and it has no `bad` hit other than that rule's own. `finished_clean` is never flagged.

### What to do with a flagged rule

Pick one:

1. Raise its floor in `THRESHOLDS`.
2. Narrow the rule in `apps/agent/src/core/run-health-rules.ts`.
3. Drop it.

Each change needs a failing test first (a clean-looking fixture that must not fire), then the edit, then typecheck, tests and lint.

### Outcome

| Date | Runs considered | Rule flagged | Clean-looking runs hit | Decision |
|---|---|---|---|---|
| pending | pending | pending | pending | pending |

## Stage 2

Noticed marker, Issues view, one shared health vocabulary for chats and bots, the `runHealth` switch, and the automatic backfill sweep.

### Base and head

- Base: `522af5a8016905e224d98d79275ecb7b2bce17df` (stage 2 preflight).
- Head when the gate was run: `3c597c5ac8bd636d3dd68c680ce2fa7cf5f3f3c4`. 22 commits in `522af5a80..HEAD` (one is the stage plan, one removes an unused import from `RunView`, one locks that in the lint baseline). `git status --short` was empty before the run.

### Results (all run from the clean tree at the head above)

| Command | Exit | Result |
|---|---|---|
| `pnpm --filter @mini-app/agent typecheck` | 0 | no errors |
| `pnpm --filter @mini-app/agent test` | 0 | Test Files 352 passed, 7 skipped (359); Tests 5084 passed, 63 skipped (5147); 0 failed |
| `pnpm lint:style` | 0 | 216 files with literals; color 757, fontSize 655, radius 190, spacing 791, shadow 228, zIndex 191, duration 190; ok (identical to the stage 2 preflight: no new style debt) |
| `CARGO_TARGET_DIR=/private/tmp/run-health-target pnpm lint` | 0 | biome 15616 diagnostics in 82 rules; clippy 77 in 33 lints; lint-ratchet ok |
| `node tools/check-case.mjs` | 0 | no case collisions |
| `node tools/check-look-adoption.mjs --structure` | 0 | 39 stylesheets ok |

- Agent tests before: 343 files, 4917 passed, 63 skipped. After: 352 files, 5084 passed, 63 skipped. This stage added 9 test files; the +167 passing tests is a net figure. The skipped count is unchanged (63). One old test, `botHealthTone: danger when the circuit is open ...` in `ui-v2-bot-studio.test.tsx`, was replaced by the shared-vocabulary tests in `bot-health-vocabulary-ui.test.tsx` (commit 200d0ae43).
- Biome before: 15617 diagnostics. After: 15616. The baseline in `tools/lint-baseline.json` moved `lint/correctness/noUnusedImports` 47 to 46 (the `RunView` import removal); nothing else in the baseline changed.
- File-count rule: the loop over `git rev-list 522af5a80..HEAD` printed no commit above 5 files (largest: 5). `git log --name-only 522af5a80..HEAD | grep -c '^\.superpowers/'` printed `0`.

### Constants added to `THRESHOLDS` (`apps/agent/src/core/run-health.ts`)

None of these is a rule threshold. They are the stage's own timings and sizes, kept in one place so they stay tunable.

| Constant | Value | Used by |
|---|---|---|
| `snoozeDays` | 7 | `run-health-issues.ts` (Snooze deadline), `ui/runHealth.ts` (the Snooze help text) |
| `sweepRuns` | 200 | `run-health-store.ts` (how many newest runs one backfill looks at) |
| `sweepBatch` | 20 | `worker.ts` host sweep and `ui/controllerHealth.ts` view sweep (most runs stamped per pass) |
| `sweepEveryMinutes` | 30 | `run-health-sweep.ts` (the `health.sweep` host schedule) |
| `sweepDelayMs` | 3 000 | `ui/controllerHealth.ts` (first view sweep after the view loads) |
| `sweepMoreMs` | 30 000 | `ui/controllerHealth.ts` (next pass when a backlog remains) |
| `sweepEveryMs` | 600 000 | `ui/controllerHealth.ts` (steady view sweep) |
| `noticeRetryMs` | [1 000, 4 000] | `ui/Noticed.tsx` (retry reads of a just-finished run) |
| `noticeFreshMs` | 30 000 | `ui/Noticed.tsx` (how recent a run must be to retry) |
| `bookCacheMs` | 5 000 | `ui/controllerHealth.ts` (Issue book read cache) |
| `noticeCache` | 200 | `ui/controllerHealth.ts` (stamp cache size) |

**No rule threshold changed (the tuning gate).** `git diff 522af5a80..HEAD -- apps/agent/src/core/run-health.ts` shows only added lines for these constants plus `SIGNAL_IDS` and `isTrackedToolId` (the tool-id check, a refactor of the existing guard); no existing rule value was edited. The owner said to proceed without running the stage 1 printout, so the rules keep their starting values.

### Setting and sweep seams

- Setting: `runHealth`, default on (`settings.ts`: `runHealth: s.runHealth !== false`). Off stops stamping, hides the Noticed marker, shows no Issues content (the Issues tab stays, with an off message and its Clear action), and stops both sweeps; stored data stays until the person clears it.
- Two sweep seams: the view's own timer (`ui/controllerHealth.ts`, while the Agent view is open) and the `health.sweep` host schedule (`run-health-sweep.ts`, registered from `worker.ts`, every `sweepEveryMinutes`), which repairs unattended runs when no view is open.
- Reading of gate 1: it concerns a run the person stopped, not a run stopped at a limit (spec section 3: "Never signals: stopped by the person"). A run stopped at a limit (`stopped_by_limit`) can still be `bad`.

### Not run

- The stage 1 printout on real data (the owner said to proceed without it).
- Any real-browser or real-host check: the marker, Issues tab and host schedule were checked only by the happy-dom UI tests and the agent suite, not in a running app or against a real host.
- `tools/gate.sh` (including its cargo test) was not run. The Rust side was not touched; only `pnpm lint` (Biome plus the Clippy ratchet) ran.
- Other packages' test suites: no other package was touched by this task, so none were run.

## Stage 3

Version and cost stamps in ledger rows and the strip; failure alerts (off by default); the stage 2 carry-in fixes.

### Base and head

- Base: `324e332ef7677b7e9caec095ebca35bf05179c54` (end of stage 2).
- Head when the gate was run: `e7a1a2afb9acdfd029edbbd9e5e44521cdb48673`. 28 commits in `324e332ef..HEAD` (the first is the stage plan's own docs commit). `git status --short` was empty before the run. This record is one more commit on top.

### Results (all run from the clean tree at the head above)

| Command | Exit | Result |
|---|---|---|
| `pnpm --filter @mini-app/agent typecheck` | 0 | no errors |
| `pnpm --filter @mini-app/agent test` | 0 | Test Files 361 passed, 7 skipped (368); Tests 5348 passed, 63 skipped (5411); 0 failed |
| `CARGO_TARGET_DIR=/private/tmp/run-health-target pnpm lint` | 0 | biome 15616 diagnostics in 82 rules; clippy 77 in 33 lints; lint-ratchet ok |
| `pnpm lint:style` | 0 | 216 files with literals; color 757, fontSize 655, radius 190, spacing 791, shadow 228, zIndex 191, duration 190; ok (identical to the stage 3 preflight: no new style debt) |
| `node tools/check-case.mjs` | 0 | no case collisions |
| `node tools/check-look-adoption.mjs --structure` | 0 | 39 stylesheets ok |

- Agent tests before: 352 files, 5087 passed, 63 skipped. After: 361 files, 5348 passed, 63 skipped. This stage added 9 test files (`catalog-manifest`, `run-health-alert-observer`, `run-health-alerts-worker`, `run-health-alerts`, `run-health-ledger-ui`, `run-health-setting-platforms`, `run-health-stage3-gates`, `run-health-strip`, `run-health-versions`); the +261 passing tests is a net figure that also counts tests added to existing files. The skipped count is unchanged (63). No other package's suite was run: the only files outside `apps/agent` that changed are `packages/catalog.json`, `ui/mock/agent.js` and the plan.
- Biome before: 15616 diagnostics. After: 15616. Clippy before 77, after 77. `tools/lint-baseline.json` is unchanged by this stage (`git diff 324e332ef..HEAD -- tools/lint-baseline.json` is empty).
- File-count rule: the loop over `git rev-list 324e332ef..HEAD` printed no commit above 5 files (largest: 5). The `git diff --name-only 324e332ef..HEAD` check for the owner's uncommitted files, `loop.ts` and the other named files printed nothing. `git log --name-only 324e332ef..HEAD | grep -c '^\.superpowers/'` printed `4`, not `0`: two commits (`ea6cf193b`, `bafb649c9`) added task reports under the git-ignored `.superpowers/` and `e7a1a2afb` stopped tracking them again (the four lines are those two additions plus the two removals). History was not rewritten (no amend or rebase is allowed); the net effect is zero: `git diff --name-only 324e332ef..HEAD | grep -c '^\.superpowers/'` is `0` and `git ls-files .superpowers` is empty.

### Constants added to `THRESHOLDS` (`apps/agent/src/core/run-health.ts`)

None of these is a rule threshold.

| Constant | Value | Used by |
|---|---|---|
| `stampRetryMs` | 3 600 000 | the callers that remember a run whose stamp could not be written (how long it is left alone) |
| `sweepTriesPerBatch` | 3 | the backfill sweep (a pass makes at most batch x 3 stamp attempts) |
| `ringPerSubject` | 100 | the ring (rows kept per subject) |
| `versionCleanRuns` | 2 | `run-health-issues.ts` (`autoResolveClean`: a bot version change plus this many clean runs resolves an Issue) |
| `alertIssueMs` | 21 600 000 | the alert throttle: one per kind per bot per 6 h |
| `alertBotMs` | 3 600 000 | the alert throttle: one per bot per hour |
| `alertDeviceMax` | 4 | the alert throttle: at most this many per device per `alertDeviceMs` |
| `alertDeviceMs` | 3 600 000 | the alert throttle's device window |
| `alertDeadLettersKept` | 200 | how many dead letters the alert look keeps (the bot engine's own `MAX_DEAD_LETTERS`) |
| `alertRunsKept` | 10 | how much alert state is kept |
| `alertTitleChars` | 40 | the island title is clipped to this |
| `alertBudgetMs` | 2 000 | the time limit of the look after a run (the stamp's `STAMP_BUDGET_MS`) |
| `alertSweepBudgetMs` | 10 000 | the time limit of the look at every bot in the health sweep |
| `alertShowMs` | 30 000 | how long a sent alert stays in the band (`notify/activity` `dismissAfterMs`, at most 30 000) |

**No rule threshold changed (the tuning gate).** The thresholds keep their starting values; the owner chose to proceed without the stage 1 printout.

### Failure alerts

- Setting: `failureAlerts`, default off, true only for the literal `true`; needs `runHealth` on.
- Two observation points, each time-limited: a bot run's end after its record is saved, and the `health.sweep` firing.
- Channel: `notify/activity` at priority `high`, never `notify/island` `needs` (Ruling 23). Read from the code: `crates/mini-host/src/delivery.rs:641` maps an island `needs` state to `Priority::Urgent`, and `delivery.rs:455` skips a notice under do-not-disturb unless its priority is `Urgent` (`if dnd(p, env) && c.priority < Priority::Urgent`); `docs/CONTRACT.md` lines 804-835 describe the same rules. So a `high` activity is skipped under do-not-disturb and an island `needs` would not be.
- Where the floor is raised when the switch is seen off: the platforms' `runHealthSetting`, the worker's sweep and `syncSchedules`, and the view's sweep. The gap they leave is Ruling 12.
- New KV keys, under the declared `rh:` prefix: `rh:alert:<botId>` and `rh:alert-device`. Clear run health data leaves alert state in place on purpose (Ruling 9).
- Manifest: the new setting and the widened `notify` reason; no version bump (Ruling 24).
- `packages/catalog.json` was regenerated with `pnpm build:apps` (not hand-edited): +116/-57. The `dev.mini.agent` entry changed in its settings, its `notify` reason and its version; the editor, focus and notes entries changed in their manifests, traced to earlier manifest commits; every other entry changed only in its sha256. `ui/mock/agent.js` lists both settings (`runHealth`, `failureAlerts`); `node --check ui/mock/agent.js` and `apps/agent/test/catalog-manifest.test.ts` were run to check it.

### Stage 2 Minor findings (Ruling 30)

- Done: `isOpenAt` consistency, the `kv.delete?.` fallback and the `null` tombstone count, pre-Clear cache refills, the blank bot name.
- Deferred, with reasons: focus after a choice or a Clear in the Issues tab (needs a design decision); a never-run bot reading "Ready" in Fleet and "No runs yet" in the chat (needs an engine field, not wording).

### Not run

- The stage 1 printout on real data (the owner said to proceed without it).
- A real-host check that an island `high` activity is skipped under do-not-disturb and that a native banner shows the neutral `glance` line. The do-not-disturb rule was read from `delivery.rs` and is pinned only as far as the call's priority and channel (Task 16 case 7).
- A real-binary E2E of an alert.
- The dev mock (`ui/mock/agent.js`) was not opened in a browser.
- `tools/gate.sh` and its cargo test were not run (only `pnpm lint`, Biome plus the Clippy ratchet).
- Other packages' test suites.

## Stage 4

`report_issue` self-report ("The agent said..." in the run's details); the stage 3 carry-in fixes.

### Base and head

- Base: `a834af93879fe9d314684a6cad94b72e23b92e78` (end of stage 3 and the plan's own docs commit `f741a4b96`).
- 19 commits in `a834af938..HEAD` before this docs commit; the largest touches 5 files.

### Shipped (commit short-sha, from `git log --format='%h %s' a834af938..HEAD`)

- Plan: `f741a4b96`.
- Carry-in (stage 3): declared alerts as top-bar activities and the self-report switch `384bc6ce9`, `63f493f50` (manifest 1.17.0); catalog rebuild `236c5b948`; alerts through the host's do-not-disturb gate `10e88a497`; the dropped alert text path `f500ee7d0`; Clear run health data clears alert state `f1162048f`; deleting a bot deletes its alert state `fe79c63d7`; version strip cannot throw and is hidden while Run health is off `857dd0407`; backfill backoff and look margin `11f5995d7`; shared bot-circuit words `e02df6080`.
- `report_issue`: pure core `4c981436f`; tool schema, registration and prompt line `503367215`; closed summary words `544dc5d55`; loop handling (gated, capped, local) `4ed8df926`; platform self-report scope `aefb73224`; "The agent said..." in the details `399ba2f00`; gates `8aa8cd253`; catalog rebuild `cac519b0d`.

### Results (run from the tree above, before this docs commit)

| Command | Exit | Result |
|---|---|---|
| `pnpm --filter @mini-app/agent typecheck` | 0 | no errors |
| `pnpm --filter @mini-app/agent test` | 0 | Test Files 369 passed, 7 skipped (376); Tests 5467 passed, 63 skipped (5530); 0 failed |
| `pnpm --filter @mini-app/recipes test` | 0 | Test Files 24 passed; Tests 201 passed |
| `pnpm --filter @mini-app/recipes typecheck` | 0 | no errors |
| `pnpm lint:style` | 0 | 216 files with literals; color 757, fontSize 655, radius 190, spacing 791, shadow 228, zIndex 191, duration 190; ok (identical to stage 3) |
| `CARGO_TARGET_DIR=/private/tmp/run-health-target pnpm lint` | 0 | biome 15616 diagnostics in 82 rules; clippy 77 in 33 lints; lint-ratchet ok (identical to stage 3) |

- Agent tests before (stage 3 end): 361 files, 5348 passed. After: 369 files, 5467 passed, 63 skipped. Not worse than baseline.
- `tools/lint-baseline.json` is unchanged by this stage.

### Constants

- Added: `reportsPerRun 3`, `reportNoteChars 280`, `lookMarginMs 5 000`.
- Removed: `alertTitleChars`, `alertShowMs` (the declared activities replace the text path).
- None is a rule threshold.
- Measured token cost: the `report_issue` tool spec is 159 tokens (bound 200); its prompt line is 65 tokens (bound 80).

### Storage and manifest

- New KV keys: none. Standing schedule entries: none (an alert sets, runs and removes one `rh.alert.*` entry).
- Manifest: `topbar.activities`, the `reportIssueChats` setting, version `1.17.0`, descriptions.
- Catalog: `packages/catalog.json` was rebuilt; 24 non-agent entries had drifted from the branch point and were restored to their `522af5a80` values (1 already equal); the diff against `522af5a80` touches only the agent entry.

### Rulings

The rulings are those in the stage plan (Rulings 1-25), applied as written; the spec is amended in place for Rulings 1 (channel, throttle, text, decision 23, section 12). Change requests RH4 (host: declared activity with event data, or read do-not-disturb) and RH5 (shell: bot-health flag for sidebar rows) are added to `docs/CHANGE_REQUESTS.md`, both open.

### Not run

- A real-host check that the declared alert is dropped under do-not-disturb (only the TS twin of the host engine ran) and that a native banner shows the neutral line.
- A real-binary end-to-end of an alert.
- The dev mock (`ui/mock/agent.js`) opened in a browser.
- `tools/gate.sh` and its cargo test.
- The stage 1 printout on real data.
- Other packages' suites.

## Stage 5

Background model resolver, per-day spend cap, visible spend line, the switch and the digest preview (no model calls yet); the stage 4 carry-in fixes.

### Base and head

- Base: `3431b6b99` (stage 4 head).
- Head: `b521581ca4fe622ec083f3567732d875757ca2ec` (the last commit before this docs fix; `git rev-parse HEAD` at the time of the gate run below). 26 commits in `3431b6b99..HEAD` after the plan commit `54d6fc9ad`; the largest touches 5 files.

### Shipped (from `git log --format='%h %s' 3431b6b99..HEAD`)

- Plan: `54d6fc9ad`.
- Carry-in (stage 4): an over-cap or repeated `report_issue` is an error result `eeb76ed1e`; `cleanNote` strips format characters `4d69ab3c6`, `878469a63`; the health sweep reads list summaries and the dead letters once `eab4d001f`; one `dropKey` for alert state, and Clear says so when it could not clear `53c8ebafc`; turning alerts off forgets the device record, a deleted bot leaves no alert record `9b9add9c3`, `6a2a8cf59`; the failure-alert setting says top bar once, catalog rebuilt `f30abd21a`; a report step is not counted in step counts `4d200daf9`, `b64609abc`; distinct Details names, the agent's note wraps, Clear wording `c3f58c9d1`; gate case 6 bans any notify in the alert code `eb9e55e20`.
- Background model: constants and the three settings readers `dc5537661`; the three settings in the manifest (1.18.0), catalog rebuilt `362719997`; the resolver `bbab23c91`; the per-day spend ledger `68ea89e55`; the background-call gate `64070446b`; the digest builder `4aac59fe6` and its fix `31fa32c39`; the words `1a10d1982`; the controller slice `3251360ac`; the Issues tab view (spend line, switch with consent, model suggestion, digest preview) `bfaee458d`; the read-only Settings entry, catalog rebuilt `eca3b11bb`; stage gates `399f7d695`.
- Docs: `b521581ca` (this section's first version, RH6, spec amendments), then this fix round.

### Results (run from the tree above, before this docs fix commit)

| Command | Exit | Result |
|---|---|---|
| `git status --short` | 0 | empty before the docs edits |
| `pnpm --filter @mini-app/agent typecheck` | 0 | no errors |
| `pnpm --filter @mini-app/agent test` | 0 | Test Files 382 passed, 7 skipped (389); Tests 5654 passed, 63 skipped (5717); 0 failed |
| `pnpm --filter @mini-app/recipes typecheck` | 0 | no errors |
| `pnpm --filter @mini-app/recipes test` | 0 | Test Files 24 passed; Tests 201 passed |
| `pnpm lint:style` | 0 | 216 files with literals; color 757, fontSize 655, radius 190, spacing 791, shadow 228, zIndex 191, duration 190; ok (identical to stage 4) |
| `CARGO_TARGET_DIR=/private/tmp/run-health-target pnpm lint` | 0 | biome 15615 diagnostics in 82 rules (limit 15615); clippy 77 in 33 lints (limit 77); lint-ratchet ok |
| `node --check ui/mock/agent.js` | 0 | no output (syntax ok) |
| parse of `apps/agent/manifest.json` and `packages/catalog.json` | 0 | both parse; manifest version `1.18.0`; catalog has 26 entries |

- Agent tests before (stage 4 end / stage 5 preflight): 369 files, 5469 passed, 63 skipped. After: 382 files, 5654 passed, 63 skipped. Not worse than baseline.
- `tools/lint-baseline.json` is unchanged by this stage.

### Constants (`THRESHOLDS` in `core/run-health.ts`; the thirteen `bg*` values)

`bgDailyBudgetUsd 0.25`, `bgOverCapMultiple 2`, `bgCeilingPerM 6`, `bgMinContext 16 000`, `bgJudgeInTokens 3 000`, `bgJudgeOutTokens 400`, `bgDiagnoseInTokens 6 000`, `bgDiagnoseOutTokens 1 200`, `bgDigestRequestChars 1 200`, `bgDigestAnswerChars 2 400`, `bgDigestSteps 40`, `bgPreviewRuns 10`, `bgBytesPerToken 3`. None is a rule threshold.

### Storage and manifest

- New KV keys: `rh:spend:<YYYY-MM-DD>` (the device's local day; `{ v: 1, day, spent, reserved }`, under the existing `rh:` retention entry) and `bg:consent` (outside it; written by the Issues tab's consent step).
- Manifest: three settings (`backgroundAi`, `backgroundModel`, `backgroundDailyBudgetUsd`), a `settings-page` surface and the view `background-ai`, version `1.18.0`, the failure-alert copy fix.
- Catalog: `packages/catalog.json` was rebuilt; 24 non-agent entries had drifted from the branch point and were restored to their `522af5a80` values (1 already equal; 26 entries). Re-checked for this fix: the only entry differing from `522af5a80` is `dev.mini.agent`.

### Rulings

The rulings are those in the stage plan (Rulings 1-32), applied as written; the spec is amended in place (sections 8, 9, 12, Call 21, Left to the builder, and the section 5 notify line). Change request RH6 (owner question: Dream and compaction on the background-model resolver) is added to `docs/CHANGE_REQUESTS.md`, open.

### Not run

- Any real-host or end-to-end check (the switch does nothing yet; no model is called).
- `tools/gate.sh` and its cargo test.
- Any Rust build beyond the Clippy ratchet.
- The stage 1 printout on real data.
- The dev mock (`ui/mock/agent.js`) opened in a browser (only `node --check` ran).
- Other packages' suites.
