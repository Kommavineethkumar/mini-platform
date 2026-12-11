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
