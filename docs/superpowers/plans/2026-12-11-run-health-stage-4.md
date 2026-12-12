# Run health, stage 4: `report_issue` self-report, and the stage 3 carry-in fixes (a)-(i)

> **For agentic workers:** execute task by task, in order. Each task is one commit unless it says two. Each task leaves the tree green. After each task, run the checks named in it, then stop for the orchestrator's review before the next one. Re-read a file immediately before editing it and again after. Files over 500 lines: read in chunks with `offset`/`limit`.

**Goal.** Close what stage 3 left open (the nine carry-in fixes a-i), then let the agent say, in a closed way, that something is wrong with its own run: a virtual tool `report_issue` ("The agent said...") whose notes stay on the run and are shown only in that run's details.

**What the person sees after this stage.**

- A failure alert (still off unless they turn it on) is now really silent under do-not-disturb, because it is a declared top-bar activity that the host's own do-not-disturb gate decides, not an island message nobody gated.
- Deleting a bot, or pressing "Clear run health data", also deletes the alert memory of that bot and of the device.
- The version and cost strip in a bot's history cannot crash the tab, and it is not shown while Run health is off.
- A run that keeps failing to be stamped is retried less and less often by the worker; a look after a run keeps the 5 s margin before the worker's deadline.
- A bot that stopped after repeated failures says "Stopped after repeated failures" in Recipes' bot picker and under its row in the sidebar, the same words as everywhere else.
- A bot (and a chat, if they turn that on) can call `report_issue`: at most 3 per run, a kind from a closed list and a note of at most 280 characters. After the run, its details say "The agent said..." with the notes in quotes. Nothing else changes: stamps, the ring, Issues, the printout and alerts never hold the words.

**Out of scope (do not build).** Alerts on by default; a bot name in alert text (needs a host change, CR RH4); a sidebar health flag (shell lane, CR RH5); Dashboard "Needs you" (RH2); the research extras that are not in spec section 7 (an automatic report when the run fails, a ledger filter or badge for reports, Test Bench `expect.noReports`, reports as a signal or an Issue source); judged signals and diagnoses (stages 5-6b); the portal (7a-7c); stage 8.

---

## Global Constraints

These bind every task. Spec: `docs/superpowers/specs/2026-12-11-run-health-design.md` (line numbers in it are stale; verify symbols against the code).

### Where to work (hard)

- The only place to read or write is the worktree `/Users/vineeth-14679/.t3/worktrees/mini-platform/run-health` (branch `feat/run-health`). **Never read from, edit, or run git in** `/Users/vineeth-14679/Documents/Vinny/projects/mini-platform` (the owner's checkout, an older commit with uncommitted work). Always `cd` to the worktree or use `git -C <worktree>`; use absolute worktree paths for Read/Edit/Write.
- Tooling: `ctx_execute_file` refuses paths outside the project root, so use `ctx_execute` (language shell, `cd <worktree> && ...`) for long output; Bash for short; Read/Edit/Write take absolute worktree paths. Read and big command outputs may come back as images: use small chunks (`sed -n a,bp file | cut -c1-200`).
- Rust: prefix every cargo-backed command, including `pnpm lint` and `pnpm build:apps`, with `CARGO_TARGET_DIR=/private/tmp/run-health-target`.

### Git (hard)

- Each commit touches at most 5 files. Add files by name (never `git add -A` or `git add .`). Never commit anything under `.superpowers/`.
- Message style of this branch: `feat(agent): ...`, `fix(agent): ...`, `test(agent): ...`, `chore(catalog): rebuild for ...`, `docs(agent): record run-health stage 3 (...)`.
- Never `git push`. Never amend, rebase, reset or revert an existing commit. Never switch branches. Commits are allowed by the owner for this work.
- Report `baseSha`/`headSha` only from `git -C /Users/vineeth-14679/.t3/worktrees/mini-platform/run-health rev-parse HEAD`.
- Before a structural refactor of a file over 300 lines, do the dead-code cleanup as its own commit (Task 1). Per spec Call 19 the cleanup is waived when a phase only adds lines; no task here restructures a large file.

### Checks (every task names the ones that apply; the last task runs all)

```
cd /Users/vineeth-14679/.t3/worktrees/mini-platform/run-health
pnpm --filter @mini-app/agent typecheck
pnpm --filter @mini-app/agent test                # the whole suite; a single file: pnpm --filter @mini-app/agent exec vitest run test/<file>
pnpm lint:style
CARGO_TARGET_DIR=/private/tmp/run-health-target pnpm lint   # Biome + Clippy ratchet; there is no ESLint
```

Baseline at HEAD `a834af93879fe9d314684a6cad94b72e23b92e78` (`.superpowers/sdd/2026-12-11-run-health-stage-4/baseline.md`), no pre-existing failure:

| check | baseline |
|---|---|
| agent typecheck | exit 0 |
| agent tests | 361 files passed, 7 skipped (368); 5354 tests passed, 63 skipped (5417); 0 failed |
| `lint:style` | 216 files with literals; color 757, fontSize 655, radius 190, spacing 791, shadow 228, zIndex 191, duration 190 |
| `pnpm lint` | biome 15616 diagnostics in 82 rules; clippy 77 in 33 lints; ratchet ok |

"Not worse" means: no new failing test, `lint:style` counts equal or lower in every category, the lint ratchet says ok. A task that adds tests raises the passed counts; record the new totals. Report only what was run and seen; say "not run" for the rest.

### Invariants every stage keeps (spec sections 2, 3, 10, 12; stage 1)

- **No free text in the stamp, the ring or an Issue.** They hold ids, counts, enums, costs, and tool ids of a declared shape only. "Free text is never in the stamp, so a stamp survives only as counts." Text records (judge reasons <=120 chars, diagnoses, **self-report notes <=280 chars**) are separate, "deleted with the run or conversation, not only by a daily sweep".
- Run-health code never throws into a run and never delays it (guarded, time-limited). Sub-agent, ephemeral, sandbox and dry runs are skipped. When the store is locked, compute nothing and send nothing.
- Thresholds stay at their starting values in the one `THRESHOLDS` object (`core/run-health.ts`). A stage may add a key; it may not tune a rule threshold.
- Run health is on by default (kill setting `runHealth`, plus "Clear run health data"); **failure alerts are off by default** (`failureAlerts`, only the literal `true` turns them on).
- Spec section 7, verbatim: "`report_issue`, a virtual tool modelled on `escalate_model` (`loop.ts` ~1791-1803). Closed `kind` enum: missing_context, tool_broken, instruction_unclear, blocked, other. At most 3 per run. Note <=280 chars. Local only, never sent to the portal. Registered in the virtual tools list and in `MAIL_RUN_FREE_TOOLS`. Shown in quotes as "The agent said...". The instruction that teaches the agent when to call it lives in the system prompt and costs a few tokens per run (builder measures)."
- Spec call 22: "**`report_issue` is on for bots by default and off for chats**."
- Spec section 5 (alerts): default off plain Agent setting; island channel; **do-not-disturb wins** (`dnd.enabled/until`, only `urgent` passes); triggers deterministic only (circuit opened, dead letter exhausted, unattended run failed); throttle one per issue per 6 h, one per bot per hour, 3-5 per hour per device, coalesced "N things need a look"; closed templates; the manifest `notify` reason names it. The manifest text: "while do-not-disturb is on nothing is shown and nothing is sent later". Calls 5, 18, 19, 23 also bind; call 10 leaves the sidebar dot, the dashboard source and others as change requests.
- Spec testing line for this stage: "**4:** tool schema tests: cap of 3, note length, local only."
- All stages gate: typecheck, tests and lint for the touched package, lint ratchet not worse, `lint:style` zero new debt, owner approval before the next phase.
- **The agent's own model must not be able to call anything it should not.** `report_issue` is a virtual tool handled inside the loop; it adds no Agent action. Every other new thing here (`health.alert` ping, `rh.alert.*` schedule entries) is reachable only through the existing `agent.bot.trigger.v1`, which `filterActions` already keeps from the model (`core/tools.ts`; stage 3 Ruling 13). Task 16 pins this.

### Catalog rule (carry-in b, c)

- `packages/catalog.json` is generated by `tools/pack-apps.mjs` (run by `pnpm build:apps`) as `JSON.stringify(entries, null, 2) + "\n"`; never hand-edit. Entry keys: `packageId, version, sha256, size, manifest`; its `manifest` is the app's manifest verbatim.
- **Any task that edits `apps/agent/manifest.json` regenerates the catalog in the same task**, and the catalog is committed alone. Only Task 3 edits the manifest. The catalog is regenerated again in Task 17, after the last source change.
- Only the `dev.mini.agent` entry may change. Every other entry is restored to its value at the branch point `522af5a80` (Ruling 2) unless a clean rebuild reproduces it exactly.

---

## Verified anchors (opened at HEAD `a834af938`; re-verify before editing)

- Virtual tool names: `core/virtual-names.ts`. `VIRTUAL_TOOLS`, `MAIL_RUN_FREE_TOOLS`, `virtualSpecs(o: VirtualSpecOptions)` in `core/virtual.ts` (`escalate?: boolean` option at line 51; the `ESCALATE_MODEL` spec at ~397). `SEQUENTIAL_TOOLS` at `core/loop.ts` ~252. `virtualBase` object at `loop.ts:1401` (has `bot: !!conv.bot`, and `isSub`, `dryRun`, `ephemeral` are in scope); it is passed to `virtualSpecs` (~1415) and to the prompt as `tools: virtualBase` (~1520). The `ESCALATE_MODEL` handler at `loop.ts:1913-1938` (`res(msg, isError)`; only a successful call pushes a `Step` and a `run.segments` entry, then `await saveRun()`). The loop's virtual-call test is `VIRTUAL_TOOLS.has(tu.name)` at ~2598, and a work run asks approval unless `MAIL_RUN_FREE_TOOLS.has(name)` (~2627).
- `Step.virtualKind?: "fanout" | "escalate"` at `core/types.ts:150`.
- `core/prompt.ts`: `PromptExtras.tools?: { ask; delegate; handoff?; surface? }` (line 20), lines pushed ~100-105.
- `AgentPlatform` at `core/types.ts` ~1303 (has `runHealthSetting?: () => Promise<unknown>`); `platform/ui.ts:63` and `platform/worker.ts:45` supply `runHealthSetting: () => runHealthSettingOf(settings?.runHealth, platform.store, Date.now)`. `core/settings.ts` lines ~33-35, 101-102: `runHealth: s.runHealth !== false`, `failureAlerts: s.failureAlerts === true`.
- `core/run-health.ts` (176 lines): `THRESHOLDS` lines 52-82; `LOOP_TOOLS`; `factsOf` computes `const tools = steps.filter((s) => s.kind === "tool")`.
- `core/run-health-alerts.ts` (212 lines): `AlertKind`, `ALERT_KINDS`, `AlertCandidate {kind, botId, botTitle}`, `alertBotKey`, `ALERT_DEVICE_KEY`, `planBotAlert`, `planDevice`, `alertText`, `AlertDeps {kv, health/alerts reads, notify, pendingDeadLetters, now}`, `observeBots`, `observeBot`, `forgetBots`; the stale do-not-disturb comment is on `notify` (~125).
- `core/run-health-records.ts` (60 lines): a type-only leaf that `store.ts` imports (so `store.ts` cannot import from `run-health-alerts.ts`, which imports the store).
- `core/run-health-store.ts` (353): `clearRunHealth(store, kv, now)` ~335, `backfillStamps(store, kv, {limit?, batch?, now?, failed?})`. `core/run-health-strip.ts` (46): `usable(v)` checks only that `signals` is an array; `versionStrip(stamps, versions, max = 3)` calls `s.signals.some((h) => h.level === "bad")`.
- `core/store.ts`: `removeRunHealth(runs, subject?)` ~2050, called from `removeRuns(id, runs)` with `bot:${id}`. `KvStore` has no `list`.
- Worker `apps/agent/src/worker.ts`: `alertDeps(ctx, kv)` ~1430 (`notify` sends `notify/activity` start/end at priority `high` with `alertSeq`); `boundedLook(ctx, ms, look)` ~1456 uses `Math.min(ms, ctx.deadlineAt - Date.now())`; `healthSweep(ctx)` ~1463 calls `backfillStamps(store, p.store, { batch: THRESHOLDS.sweepBatch })` with no `failed` map; the `agent.bot.trigger.v1` handler (~2107) routes `STREAM_SWEEP_EVENT` and `HEALTH_SWEEP_EVENT` before `fireBotTrigger`. The view's `failed` map is a field of the class in `ui/controllerHealth.ts`.
- `core/run-health-sweep.ts` (37 lines): `HEALTH_SWEEP_EVENT = "health.sweep"`, `healthSweepSchedule()` returns `{id, action: "agent.bot.trigger.v1", input: {event}, label, enabled: true, every}`; `syncHealthSweep(cap, wanted)`.
- UI: `ui/Noticed.tsx` (87 lines: `useRunNotice`, `Noticed({run, c})`, `FINISHED = ["done","error","stopped"]`), mounted at `ui/RunView.tsx:346` and again at `ui/parts.tsx:795` inside `RunBody` behind `!compact && !live` (`RunBody` is what the chat thread, via `LiveRunBody`, and the Bot Studio test run render; there is no `ui/run/RunView.tsx`, `ui/run/` holds only `OutputViewer.tsx`, `RunClock.tsx`, `branches.ts`, `compare.ts`, `model.ts`, `summary.ts`); `ui/runHealth.ts` (closed words); `ui/bots/actions.ts:333` `loadBotLedger(c, conv, limit)` calls `readStamps`; `ui/bots/Ledger.tsx:48` builds the strip; `Controller.healthOn()` at `ui/controller.ts:5438`; `ui/sidebar.ts` `chatEntries` (lines ~28-45); `core/bot-standing-words.ts` (`STANDING_WORDS.circuit = "Stopped after repeated failures"`, `botStateLine`).
- Recipes: `apps/recipes/src/core.ts:1106-1112` `botUnavailable` returns "Circuit open" (the only live old wording in the agent and recipes apps; `apps/teamboard/src/bots.ts:41` says "unavailable (circuit open)", see Deferred).
- Catalog: only the agent's manifest drifts from its catalog copy at HEAD, in `.widgets[2].preview.items[0].badge` (manifest "Stopped after repeated failures", catalog "Circuit open"). The agent manifest is `1.15.0`; origin/main already has `1.16.0` (it is 346 commits ahead; the branch point is `522af5a80`).
- Host (read in Rust and docs): `notify/activity` and `notify/island` only emit events (`crates/mini-caps/src/notify.rs`), with **no do-not-disturb check**; `delivery.rs` gates do-not-disturb only for native banners; `proactive.rs` gates it for **declared** `topbar.activities` triggers (policy, mute, trigger_off, consent, do-not-disturb, interval, coalescing, limits). A worker cannot read core settings and cannot send app events. The `schedule` capability has `run {id, wait?}` ("fires the entry now", a disabled entry is fine, a manual run does not move `nextAt`), and every firing emits the app-scoped `schedule.fired {id, status, at}` that a declared `schedule` trigger matches. `set` takes `{id, action, input?, label?, enabled?}` plus exactly one of `every` etc.; ids are 1-64 chars of `A-Za-z0-9._-:`; `every` is 1..10080 minutes; at most 50 entries per app and workspace. The Recipes manifest's `routine-failed` activity is the worker-fed precedent.
- TS twin of the host engine, already available to the agent app: `import { topbarActivities as ta } from "@mini/types"` gives `ta.validateActivities(manifest)`, `ta.activitiesOf`, `ta.matches(trigger, ev)`, `ta.decide(ledger, now, app, a, t, data, gate)` returning `{verdict: "start" | "coalesce" | "drop", reason?}` (`DropReason` includes `"dnd"`), `ta.Ledger`, `Gate {policyOff, dnd, muted, triggerOff, consent, urgentOk}`. `apps/recipes/test/alerts.test.ts` is the model test. Read its first 60 lines before Task 3 and copy its imports and ledger setup.
- Host schedule limits (re-read in `crates/mini-host/src/schedule.rs` while revising this plan): `MAX_PER_APP = 50` schedules per app and workspace (:63); `set` of a new id past it is rejected ("An app can keep at most 50 schedules per workspace.", ~:861); `remove {id}` answers `{removed}` (~:764); `run` answers `{started:true}` and spawns the firing on its own copy of the entry, or answers `{started:false, skipped:true, reason:"already_running"}` when that entry's previous run is still going (~:774-791), in which case no `schedule.fired` follows; the firing's result update (`update`, ~:667) does nothing when the entry was removed meanwhile, so removing an entry right after `run` is safe; every manual `run` writes a "Run now of ..." row to the host audit log. In the activity engine (`crates/mini-contract/src/topbar_activities.rs` ~:846-853) do-not-disturb drops a non-urgent activity before the interval check, and a second firing of the same trigger inside `minIntervalSec` is dropped (reason `interval`).
- Loop mechanics for notes and reads: `SELF_NOTE_TOOLS` (`core/virtual-names.ts:30`) is skipped by the stuck-run tracker at `loop.ts:3671` (a successful call to a note-like tool is not "progress"); `toolSteps()` at `loop.ts:1184` counts tool steps unless `countsTowardLimit === false` and feeds `maxSteps`; the stamp read is wrapped in `boundedHook(..., STAMP_BUDGET_MS = 2_000)` (`loop.ts:276`, ~495-515; `boundedHook` in `core/hooks.ts:2` throws on timeout or abort); `factsOf` sets `steps: steps.length` from the unfiltered list (`core/run-health.ts` ~154) and no rule or view in `core/run-health*.ts` reads `facts.steps` (grep); `RunStamp.costUsd` (not `cost`) is the stamp's cost field; `BotVersion` has `at`, `settings` and an optional `n`, and version 1 is the baseline saved before the first edit (`core/run-health-versions.ts`, `versionStampOf`: runs stamped before any history exists carry `instrHash` and no `botVersionAt`); `isTrackedToolId` (`core/run-health.ts:100`) is a shape check (declared id, MCP id or `LOOP_TOOLS`), and an unresolved model name enters `Step.action` as `virtualActionId(name)` (`loop.ts` ~3438). Tests: `FakePlatform` (`test/fake.ts:26`) declares no health hooks, so tests add them with `Object.assign(p, { ... })` as `run-health-settle.test.ts:205-253` does.

## File structure (new files marked +)

| file | role |
|---|---|
| `core/run-health-alerts.ts` | alert table, `alertKeyOf`, `alertScheduleEntry`; `AlertDeps.fire` replaces `notify` |
| `core/run-health-sweep.ts` | + `HEALTH_ALERT_EVENT` |
| `core/run-health-records.ts` | + `alertBotKey`, `ALERT_DEVICE_KEY` (moved here), + report types |
| `core/run-health-reports.ts` + | `REPORT_KINDS`, `cleanNote`, `reportsOf`, `reportScopeOf` |
| `core/virtual-names.ts`, `core/virtual.ts`, `core/prompt.ts`, `core/loop.ts`, `core/types.ts` | the tool (and its entry in `SELF_NOTE_TOOLS`), its schema, its prompt line, its handler, the platform hook |
| `ui/Noticed.tsx`, `ui/runHealth.ts`, `ui/RunView.tsx`, `ui/parts.tsx` | "The agent said..." (mounted beside both `<Noticed>` sites) |
| `apps/agent/manifest.json`, `packages/catalog.json`, `ui/mock/agent.js` (repo root, not under `apps/agent`) | declared activities, new setting, `1.17.0`, catalog |
| `docs/superpowers/specs/2026-12-11-run-health-design.md` | amended in Task 18: section 5 channel, throttle and text, decision 23, the section 12 switch table |
| tests (+) | `run-health-alert-table.test.ts`, `run-health-alert-activities.test.ts`, `run-health-worker-sweep.test.ts`, `run-health-reports.test.ts`, `report-issue-tool.test.ts`, `report-issue-loop.test.ts`, `run-health-agent-said-ui.test.tsx`, `run-health-stage4-gates.test.ts`, `apps/recipes/test/bot-unavailable.test.ts` |

## Review Focus (what the final review checks, by name)

(a) do-not-disturb silence, proven by the twin and by the worker's calls, and the spec's section 5 amended to describe the route (Task 18); (b) catalog equals manifest (the deep-equal test); (c) only the agent entry changed against the branch point; (d) alert state removed by delete and by Clear; (e) `versionStrip` total; (f) the worker sweep backs off; (g) `boundedLook` keeps the margin; (h) strip hidden while off, version bumped; (i) wording; `report_issue`: cap 3, note <=280, kinds closed, local only, no free text in stamp/ring/Issue/alert/printout, off for chats by default, not offered to sub-agents, dry runs, or when run health is off, reports consume neither the step budget nor the stuck-run detector, and the model's callable surface did not grow.

---

### Task 1: Step 0, dead-code check of the large files this stage edits (commit only if something is found)

**Files** (read-only unless a finding exists; at most 5 in one cleanup commit): `apps/agent/src/core/loop.ts`, `apps/agent/src/worker.ts`, `apps/agent/src/core/types.ts`, `apps/agent/src/core/store.ts`, `apps/agent/src/ui/RunView.tsx`, `apps/agent/src/ui/parts.tsx` (the files over 300 lines that this stage edits; `ui/RunView.tsx` is 422 lines and `ui/parts.tsx` 827. `ui/sidebar.ts` is 273 lines and `core/run-health.ts` and `core/run-health-alerts.ts` are under 300, so none of those three needs Step 0). One cleanup commit holds at most 5 files; if findings span more, make two cleanup commits.

**Relies on:** nothing.

**Why.** Global rule: a file over 300 lines gets its dead code removed in its own commit before structural work. This stage only adds lines to these files (Call 19 waives the cleanup for that), but the check is cheap and a finding must be committed apart from the real work.

**Steps.**
1. `cd` to the worktree, `git status --short` must print nothing. Record `git rev-parse HEAD` (expect `a834af938...`).
2. Run Biome's unused rules on the touched large files: `pnpm exec biome lint --only=correctness/noUnusedVariables --only=correctness/noUnusedImports --only=correctness/noUnusedFunctionParameters apps/agent/src/core/loop.ts apps/agent/src/worker.ts apps/agent/src/core/types.ts apps/agent/src/core/store.ts apps/agent/src/ui/RunView.tsx apps/agent/src/ui/parts.tsx apps/agent/src/ui/bots/actions.ts` (`ls` the list first: a path that does not exist makes Biome exit with "Some errors were emitted"; `ui/bots/actions.ts` is 383 lines and Task 8 edits it) (if the flag syntax differs in this Biome version, run `pnpm exec biome lint <files>` and filter its output for `noUnused`). Also `grep -n 'console\.\(log\|debug\)' <the same files>`.
3. When the planning pass ran this, no `noUnused*` diagnostic and no debug log was printed for these files. If it still prints nothing: do not commit; write "Step 0: nothing to remove" in the task report and go on.
4. If something is printed: remove only dead props, unused exports/imports and debug logs in those files (an export is dead only if `grep -rn '<name>' apps packages ui --include='*.ts' --include='*.tsx'` finds no other user, tests included). Run typecheck and the full agent test suite; the counts must equal the baseline.

**Acceptance.** Either no commit and the report says so, or one cleanup commit with no behaviour change and the baseline counts unchanged.

**Commit (only if needed).** `chore(agent): remove dead code before run-health stage 4`

---

### Task 2: The alert table, the schedule entry builder, and the switch for self-report

Carry-in (a), the pure half. Nothing is wired yet.

**Files (5):**
- Modify `apps/agent/src/core/run-health-alerts.ts` (add the table; no removal yet)
- Modify `apps/agent/src/core/run-health-sweep.ts` (add `HEALTH_ALERT_EVENT`)
- Modify `apps/agent/src/core/settings.ts` (add `reportIssueChats`)
- Create `apps/agent/test/run-health-alert-table.test.ts`
- Modify `apps/agent/test/run-health-setting.test.ts` (the settings case)

**Relies on:** `AlertKind`, `AlertCandidate`, `ALERT_KINDS`, `HEALTH_SWEEP_EVENT`.

**Interfaces added.**

```ts
// core/run-health-sweep.ts
/** A no-op ping: the worker's declared failure alerts fire a disabled schedule entry whose action is this event, so the host runs its own do-not-disturb gate. */
export const HEALTH_ALERT_EVENT = "health.alert";

// core/run-health-alerts.ts
export type AlertKey = AlertKind | "several";
export interface AlertActivity { id: string; entry: string; title: string; subtitle: string; compact: string; body: string }
/** One declared top-bar activity per key. The manifest declares the same texts (Task 3 pins it); no bot name, no count: a schedule event carries only { id, status, at }. */
export const ALERT_ACTIVITIES: Readonly<Record<AlertKey, AlertActivity>> = {
  circuit_opened: { id: "bot-circuit-opened", entry: "rh.alert.circuit_opened", title: "A bot stopped after repeated failures", subtitle: "Open Agent to see which one", compact: "A bot stopped", body: "A bot stopped itself after failing several times in a row. Its page says why." },
  dead_letter: { id: "bot-dead-letter", entry: "rh.alert.dead_letter", title: "A bot has a failed run waiting", subtitle: "Open Agent to see which one", compact: "A run is waiting", body: "A failed run is waiting for a person to retry it or drop it." },
  run_failed: { id: "bot-run-failed", entry: "rh.alert.run_failed", title: "A bot run failed", subtitle: "Open Agent to see which one", compact: "A run failed", body: "A bot ran on its own and did not finish. Its history says why." },
  several: { id: "bots-several", entry: "rh.alert.several", title: "Several things need a look", subtitle: "Open Agent to see them", compact: "Needs a look", body: "More than one bot needs a look. Open Agent to see them." },
};
/** The one key for what is being said: the candidate's own kind when it is the only thing, else "several". */
export function alertKeyOf(candidates: readonly AlertCandidate[], extra = 0): AlertKey;
/** The host `schedule` `set` arguments of a key's inert entry: disabled, so it never fires on its own; `run` fires it once and the worker then removes it (Task 4, Ruling 16). */
export function alertScheduleEntry(key: AlertKey): { id: string; action: "agent.bot.trigger.v1"; input: { event: typeof HEALTH_ALERT_EVENT }; label: string; enabled: false; every: 10080 };
```

```ts
// core/settings.ts: in the settings type and the reader (next to failureAlerts)
reportIssueChats: s.reportIssueChats === true,   // default false; the literal true turns it on
```

**Steps (TDD).**
1. Write `run-health-alert-table.test.ts` first. Cases and expected values:
   - `Object.keys(ALERT_ACTIVITIES).sort()` equals `["circuit_opened","dead_letter","run_failed","several"]`.
   - for every entry: `id` matches `/^[a-z0-9._-]+$/`, `title.length <= 80`, `entry` matches `/^[A-Za-z0-9._:-]{1,64}$/` and starts with `rh.alert.`, all ids and entries are distinct, no text contains `{` or a digit (no template fields, no count).
   - `alertKeyOf([{kind:"dead_letter", botId:"b1", botTitle:"A"}])` is `"dead_letter"`; two candidates of any kinds is `"several"`; one candidate with `extra = 1` is `"several"`; no candidates and `extra = 0` is `"several"` (never throws).
   - `alertScheduleEntry("run_failed")` deep-equals `{ id: "rh.alert.run_failed", action: "agent.bot.trigger.v1", input: { event: "health.alert" }, label: <a string of 1-80 chars>, enabled: false, every: 10080 }`.
   - `HEALTH_ALERT_EVENT` is `"health.alert"` and differs from `HEALTH_SWEEP_EVENT` and from `STREAM_SWEEP_EVENT` (import it where the worker does).
   - In `run-health-setting.test.ts` add: the settings reader gives `reportIssueChats: false` for `{}`, for `"yes"` and for `1`; `true` only for the literal `true`. Mirror the existing `failureAlerts` case there.
   - Run the two files: they fail (missing exports).
2. Implement the table, `alertKeyOf`, `alertScheduleEntry`, the event constant and the setting reader. Do not remove or change `alertText`, `AlertDeps` or any caller.
3. Checks: the two test files green; agent typecheck; the full agent test suite equals baseline plus the new cases; `lint:style`; `pnpm lint`.

**Acceptance.** The table and builders exist with the values above; the setting reads only the literal `true`; nothing else behaves differently.

**Commit.** `feat(agent): the table of declared failure alerts and the self-report switch`

---

### Task 3: Declare the alerts as top-bar activities, add the setting, bump to 1.17.0, regenerate the catalog

Carry-ins (a) (the host-side half), (b), (c), (h). **The only task that edits `manifest.json`.** Two commits.

**Files (5 across the two commits):**
- Commit A (4): `apps/agent/manifest.json`, `ui/mock/agent.js` (repo root; there is no `apps/agent/src/ui/mock/`), create `apps/agent/test/run-health-alert-activities.test.ts`, modify `apps/agent/test/catalog-manifest.test.ts`
- Commit B (1): `packages/catalog.json`

**Relies on:** Task 2's `ALERT_ACTIVITIES`, `alertScheduleEntry`, `HEALTH_ALERT_EVENT`; `@mini/types` `topbarActivities`.

**Manifest edits (re-read the file first; it is large, read in chunks).**
1. `version`: `"1.15.0"` to `"1.17.0"` (Ruling 4).
2. `topbar`: keep `actions`, add `activities` with four entries copied in shape from `apps/recipes/manifest.json` (`routine-failed`): for each `AlertKey`:
   ```json
   { "id": "<ALERT_ACTIVITIES[key].id>", "kind": "generic", "title": "<title>", "subtitle": "<subtitle>",
     "priority": "high", "tint": "warn", "icon": "warn", "privacy": "private", "expiresSec": 900,
     "compact": { "icon": "warn", "text": "<compact>", "tint": "warn" },
     "expanded": { "body": "<body>" },
     "triggers": [{ "id": "fired", "on": "schedule", "schedule": "<ALERT_ACTIVITIES[key].entry>", "minIntervalSec": 60 }] }
   ```
   `priority` is never `urgent`: that is what lets do-not-disturb win. The texts equal the table's (the new test pins it).
3. `settings`: add `reportIssueChats` as a `boolean`, default `false`, in the shape of the `failureAlerts` entry. Label "Let chats flag problems", description "Bots can already note a problem with a run: a missing tool, unclear instructions, being blocked. This lets chats do it too. The notes stay on this device and are deleted with the run." Also add one sentence to the `runHealth` description: "Turning it off also hides the version and cost strip and stops the agent's own problem notes." Keep the `failureAlerts` description and add: "Nothing is shown while do-not-disturb is on."
4. `capabilities`: leave the `notify` reason as is (it already says "if you turn on failure alerts, tell you when a bot fails while you are away", which stays true). Do not touch other entries.
5. `ui/mock/agent.js` (repo root): mirror the new setting (the `DEF` object near line 53 and a switch row next to the run-health rows near lines 735-736, written with the same `sSw` helper).

**Steps (TDD).**
1. Write `run-health-alert-activities.test.ts` (`// @vitest-environment node`) first. Read `manifest.json` with `readFileSync`; import `ta` from `@mini/types`. Cases:
   - `ta.validateActivities(manifest)` returns `undefined` (valid). Four activities with the table's ids; every activity has `priority !== "urgent"`; `manifest.topbar.actions` is still non-empty.
   - For each key: the declared activity's `title`, `subtitle`, `compact.text`, `expanded.body` and trigger `schedule` equal `ALERT_ACTIVITIES[key]` (`title`, `subtitle`, `compact`, `body`, `entry`).
   - `ta.matches(trigger, { source: "schedule", name: <entry>, data: { id: <entry>, status: "ok", at: 1 } })` is true for the key's own trigger and false for every other key's trigger and for `{ id: "health.sweep" }` (adapt the event shape to what `apps/recipes/test/alerts.test.ts` builds).
   - **The do-not-disturb proof:** with a fresh `ta.Ledger`, `ta.decide(ledger, 1_000_000, "dev.mini.agent", activity, trigger, data, { policyOff: false, dnd: true, muted: false, triggerOff: false, consent: true, urgentOk: true })` returns `{ verdict: "drop", reason: "dnd" }`; the same call with `dnd: false` returns `{ verdict: "start" }`; and `priority` `"high"` is what makes the first one drop (assert the declared priority is `"high"`). Use the exact `decide` signature found in `@mini/types` (open its source before writing the call).
   - `alertScheduleEntry(key).id === ALERT_ACTIVITIES[key].entry` and the entry id equals the trigger's `schedule`.
   - the manifest has the `reportIssueChats` setting, type `boolean`, default `false`; `version` is `"1.17.0"`.
2. Extend `catalog-manifest.test.ts` (keep its three existing cases): add "the catalog's copy of the agent manifest is the manifest": `expect(entry?.manifest).toEqual(manifest)` (type the loose manifest as `unknown` for this one), and `expect(entry?.version).toBe(manifest.version)`. The existing partial checks stay. Generated fields (`sha256`, `size`) live on the entry, not in `entry.manifest`, so nothing needs to be excluded.
3. Run the new test and `catalog-manifest.test.ts`: the new activities test fails (no manifest change yet); the extended catalog test fails (the badge drift).
4. Make the manifest and mock edits. Run `run-health-alert-activities.test.ts`: green. `catalog-manifest.test.ts` stays red by design until commit B; **do not stop or push between A and B**. Run agent typecheck, `lint:style`.
5. Commit A. Then regenerate (commit B):
   ```
   cd /Users/vineeth-14679/.t3/worktrees/mini-platform/run-health
   CARGO_TARGET_DIR=/private/tmp/run-health-target pnpm build:apps
   git status --short            # expect only packages/catalog.json (the .minipkg files are gitignored)
   ```
   Then keep only the agent's real change (Ruling 2). Save the script to the scratchpad directory, not the repo, and run it from the worktree:
   ```js
   // restore.mjs: node restore.mjs   (cwd = the worktree)
   import { execFileSync } from "node:child_process";
   import { readFileSync, writeFileSync } from "node:fs";
   const BASE = "522af5a80";
   const base = JSON.parse(execFileSync("git", ["show", `${BASE}:packages/catalog.json`], { encoding: "utf8", maxBuffer: 1 << 26 }));
   const now = JSON.parse(readFileSync("packages/catalog.json", "utf8"));
   const byId = new Map(base.map((e) => [e.packageId, e]));
   let restored = 0, same = 0;
   const out = now.map((e) => {
     if (e.packageId === "dev.mini.agent") return e;
     const b = byId.get(e.packageId);
     if (!b) return e;                                   // an entry the branch point did not have: keep it, report it
     if (JSON.stringify(b) === JSON.stringify(e)) { same++; return e; }
     restored++; return b;
   });
   writeFileSync("packages/catalog.json", JSON.stringify(out, null, 2) + "\n");
   console.log({ entries: out.length, restored, same, notInBase: now.filter((e) => !byId.has(e.packageId)).map((e) => e.packageId) });
   ```
   Report the `restored` count (stage 3 saw about 25 entries rewritten in `sha256` and `size`). Then: `git diff 522af5a80 -- packages/catalog.json | grep '^[-+] *"packageId"'` is empty and `git diff 522af5a80 --stat -- packages/catalog.json` shows only the agent entry's hunk (verify by `node -e` that every non-agent entry deep-equals its `522af5a80` value; print the number that differ, expect 0). Run `catalog-manifest.test.ts`: green. `git status --short` shows only `packages/catalog.json`.
6. Checks after B: agent typecheck, full agent suite (baseline plus the new cases), `lint:style`, `pnpm lint`.

**Acceptance.** Manifest valid by the twin; the do-not-disturb proof passes; the catalog entry for the agent deep-equals `manifest.json`; the catalog diff against `522af5a80` touches only `dev.mini.agent`; the catalog is its own commit.

**Commits.** A: `feat(agent): declare the failure alerts as top-bar activities (1.17.0)` ; B: `chore(catalog): rebuild for the agent 1.17.0, the other apps keep their branch-point values`

---

### Task 4: The worker fires the declared alert, so the host's gate decides

Carry-in (a): the failure alert becomes truly silent under do-not-disturb.

**Files (5):**
- Modify `apps/agent/src/core/run-health-alerts.ts` (`AlertDeps.fire`, delivery prefers it, the comment)
- Modify `apps/agent/src/worker.ts` (`alertDeps` gets `fire`; the `health.alert` ping; the stale comment ~1438)
- Modify `apps/agent/src/core/run-health-rules.ts` (fix the comment at ~62-63: circuit_opened is delivered by stage 3's observer, not "reserved for later")
- Modify `apps/agent/test/run-health-alerts-worker.test.ts`
- Modify `apps/agent/test/run-health-alerts.test.ts`

**Relies on:** Task 2 (`ALERT_ACTIVITIES`, `alertKeyOf`, `alertScheduleEntry`, `HEALTH_ALERT_EVENT`), Task 3 (the manifest declares the activities).

**Design.** `notify/activity` never meets a do-not-disturb gate in this host (read in Rust: it "only emits events; the shell renders them"). A headless worker cannot read `dnd.*` and cannot send app events. The one route the host really gates is a declared `topbar.activities` entry fired by a `schedule.fired` event (`proactive.rs`). So the worker, where it used to call `notify/activity`, now does:

```ts
// worker.ts: alertDeps(ctx, kv)
fire: async (key: AlertKey): Promise<boolean> => {
  const entry = alertScheduleEntry(key);
  await ctx.cap("schedule", "set", entry);   // disabled: never fires on its own. Rejects at the host's 50-schedule cap: it throws, and nothing below runs
  try {
    const r = await ctx.cap("schedule", "run", { id: entry.id, wait: false });   // the host emits schedule.fired; its engine decides (do-not-disturb, mute, limits)
    // { started: false, skipped: true, reason: "already_running" }: the same alert is still on its way (Ruling 20)
    return !(typeof r === "object" && r !== null && (r as { started?: unknown }).started === false);
  } finally {
    await ctx.cap("schedule", "remove", { id: entry.id }).catch(() => undefined);   // the entry never stays: no standing schedule (Ruling 16)
  }
},
```

`AlertDeps` gets `fire?: (key: AlertKey) => Promise<boolean>` (`true`: the host started the run; `false`: the host skipped it because the same alert was still running); `notify` becomes optional (Task 5 removes it). Delivery (`deliver` inside `run-health-alerts.ts`, the function the observers call after `planDevice` allows) calls `deps.fire(alertKeyOf(candidates, extra))` when `fire` is present, else the old `notify(alertText(...))`. A throw or a rejection from either is swallowed exactly as the old call was ("Rejects when the store cannot be read" rule stays; delivery never throws). A `false` from `fire` makes `deliver` return `"suppressed"` instead of `"sent"` and changes no state (Ruling 20: the text is the same for the same key and the host drops a second firing inside the trigger's 60 s `minIntervalSec`, so there is nothing to retry). A rejection, the host's 50-schedule cap included, is swallowed as a failed `notify` was in stage 3: the per-bot and per-device state stays as it was written before the call, and the handler resolves. The worker's `agent.bot.trigger.v1` handler answers `event === HEALTH_ALERT_EVENT` (with no `conversationId` and no `botId`) as a no-op ping: `{ fired: false, conversationId: "", reason: "alert ping" }` (mirror the `HEALTH_SWEEP_EVENT` branch's return shape), before `fireBotTrigger`.

**Steps (TDD).**
1. Update the tests first (they fail first):
   - `run-health-alerts-worker.test.ts`: where it asserts a `notify`/`activity` call, assert instead the `schedule` calls: `set` with `alertScheduleEntry("run_failed")` then `run` with `{ id: "rh.alert.run_failed", wait: false }`, then `remove` with `{ id: "rh.alert.run_failed" }`, in that order, and **no** `notify` call at all (the entry never stays). Add: with `failureAlerts` off, no `schedule` call and no `notify` call. With `schedule.run` rejecting, the handler still resolves and the alert state is not left half-written (mirror the old "notify rejects" case). More cases on the fake `schedule` cap: with `run` rejecting, `remove` is still called; with `set` rejecting with the host's cap message ("An app can keep at most 50 schedules per workspace."), `run` and `remove` are not called, the handler resolves, and the bot and device alert state equals the state after a sent alert (stage 3 keeps a failed delivery stamped; pin that); with `run` resolving `{ started: false, skipped: true, reason: "already_running" }`, the handler resolves, `remove` is still called, `observeBots` returns `"suppressed"`, and the state equals the state after a sent alert (a skipped run is not retried, Ruling 20); a `remove` that rejects changes nothing (swallowed). A circuit opening and a dead letter in one sweep fire once, with key `"several"` (rule: one coalesced alert).
   - **Do-not-disturb, end to end** (new case in this file): drive the worker with a fake `schedule` cap that records `set`/`run`, then feed the recorded `run` into the twin: build the `schedule.fired` event the host would emit (`{ id: "rh.alert.circuit_opened", status: "ok", at }`), `ta.matches` it against the manifest activity's trigger, and `ta.decide(...)` with `dnd: true` returns `{ verdict: "drop", reason: "dnd" }` while `dnd: false` returns `"start"`. This is the proof that the route the worker takes is the route the host gates.
   - The ping: `await worker["agent.bot.trigger.v1"]({ event: "health.alert" }, ctx)` resolves `{ fired: false, ... }` and touches no store key and no cap.
   - `run-health-alerts.test.ts`: the delivery tests that call `deps.notify` get the same count of cases using `deps.fire` (assert `fire` is called once with `"dead_letter"`, with `"several"` for two candidates); a case where both `fire` and `notify` are given calls only `fire`; the per-bot hour, the per-device hour and the 6 h issue throttle cases are untouched.
2. Implement. Fix the comment on `notify` in `run-health-alerts.ts` (~125) and in `worker.ts` (~1438) to say what is true: the in-app island is not gated by do-not-disturb; the declared activity is. Fix the `run-health-rules.ts` comment.
3. Checks: the three test files green; agent typecheck; full suite equals baseline plus new cases; `lint:style`; `pnpm lint`.

**Acceptance.** No `notify/activity` is sent by a failure alert any more; the alert reaches the person only through the host's gated activity; with do-not-disturb on, the twin drops it; with the switch off nothing is called; a failing or skipped host call never reaches the run; no `rh.alert.*` entry is left in the host after an alert (the fake cap's entry list is empty after every case).

**Commit.** `fix(agent): a failure alert goes through the host's do-not-disturb gate`

---

### Task 5: Retire the alert text path

**Files (5):**
- Modify `apps/agent/src/core/run-health-alerts.ts` (remove `alertText`, `clip`, `notify`, `botTitle` use in text)
- Modify `apps/agent/src/core/run-health.ts` (remove `alertTitleChars`, `alertShowMs` from `THRESHOLDS`)
- Modify `apps/agent/test/run-health-alerts.test.ts`
- Modify `apps/agent/test/run-health-alert-observer.test.ts`
- Modify `apps/agent/test/run-health-stage3-gates.test.ts`

**Relies on:** Task 4 (nothing calls `notify`, `alertText` or the title constants any more; confirm with greps before removing).

**Steps (TDD).**
1. Search separately for each name before touching code: direct calls (`alertText`, `clip(`, `botTitle`), type references (`AlertDeps`, `AlertCandidate`), string literals (`"notify"`), re-exports and barrel entries, tests and mocks (`grep -rn 'alertText\|alertTitleChars\|alertShowMs\|botTitle' apps packages ui --include='*.ts' --include='*.tsx'`). Record the hits.
2. Update the tests to the end state first: delete the `alertText` cases (the texts now live in `ALERT_ACTIVITIES`, pinned by Tasks 2-3); in `run-health-alert-observer.test.ts` assert on `fire` calls instead of `notify` text; in `run-health-stage3-gates.test.ts` the `toMatchObject` pin of the alert constants (~line 290) loses `alertTitleChars` and `alertShowMs` and keeps the others (`alertBudgetMs: 2000`, `alertSweepBudgetMs: 10000`, ...); in `run-health-alerts.test.ts` the pin at ~line 21 likewise. Add one negative case: no alert text, activity or schedule label anywhere contains a bot title (feed a candidate whose `botTitle` is `"Quarterly <b>taxes</b>"` and assert it appears in no `fire`, `schedule` or `notify` argument).
3. Remove the dead code: `alertText`, `clip`, the optional `notify`, `botTitle` where only the text used it (keep `AlertCandidate.botTitle` only if some caller still needs it; otherwise drop it and its producers; follow the typecheck). Remove the two constants.
4. Checks: the four files green, typecheck, full suite (baseline plus new cases, minus removed cases), `lint:style`, `pnpm lint` (the Biome count must not rise).

**Acceptance.** No code or test names `alertText`, `alertTitleChars` or `alertShowMs`; every alert test asserts on the declared-activity route.

**Commit.** `refactor(agent): drop the alert text path the declared activities replace`

---

### Task 6: "Clear run health data" also clears alert state

Carry-in (d), Clear. It reverses stage 3 Ruling 9 (which kept alert state on purpose); the task text overrides it (Ruling 14).

**Files (4):**
- Modify `apps/agent/src/core/run-health-records.ts` (move `alertBotKey` and `ALERT_DEVICE_KEY` here)
- Modify `apps/agent/src/core/run-health-alerts.ts` (import them from records and re-export, so existing importers keep working)
- Modify `apps/agent/src/core/run-health-store.ts` (`clearRunHealth`)
- Modify `apps/agent/test/run-health-store.test.ts`

**Relies on:** `clearRunHealth(store, kv, now)` and `store.listConversations()`; `KvStore` has `get/set/delete?` and no `list`.

**Steps (TDD).**
1. In `run-health-store.test.ts`, next to the existing Clear tests (~489-546), add (fail first):
   - Seed `rh:alert:b1`, `rh:alert:b2` (a bot row each in the fake store's conversations, `bot: true`), `rh:alert-device`, plus the usual ring, issues and one `runstamp:`. After `clearRunHealth(store, kv, now)`: all three alert keys are gone (`await kv.get(key)` is `undefined`), the other health keys are gone as before, and **an unrelated key such as `bot-runs:b1` and `run:r1` is untouched**.
   - A bot whose conversation no longer exists (an alert key for `b9` with no conversation) is not reachable by `listConversations`; assert it is left in place and expires by retention (Ruling 15), not touched.
   - A locked or failing `kv.delete` for one alert key does not stop the others and does not throw (Clear never throws; copy the existing "delete fails" case).
   - After a Clear the floor still moves forward and a later circuit opening alerts again (the alert state started fresh), using `planBotAlert` with an empty state.
2. Implement. Move the two key definitions to `run-health-records.ts`; in `run-health-alerts.ts` write `export { alertBotKey, ALERT_DEVICE_KEY } from "./run-health-records";`. In `clearRunHealth`, after the existing deletions, delete `ALERT_DEVICE_KEY` and `alertBotKey(c.id)` for every conversation with `c.bot` from `store.listConversations()`, each guarded, none throwing.
3. Search separately for importers of the moved names (direct, re-exports, tests) and confirm they still resolve.
4. Checks: `run-health-store.test.ts` and `run-health-alerts*.test.ts` green; typecheck; full suite; `lint:style`; `pnpm lint`.

**Acceptance.** After Clear no `rh:alert:*` key of a known bot and no `rh:alert-device` remains; nothing else is deleted.

**Commit.** `fix(agent): Clear run health data also clears alert state`

---

### Task 7: Deleting a bot deletes its alert state

Carry-in (d), bot delete. Spec Call 18 says to stop and wait for the owner's commit if a phase must edit `store.ts` or `resume.ts`; Ruling 10 records why this edit is allowed: it is one additive line inside `removeRunHealth`, which earlier run-health commits (`1b49c3c30`, `7a902df49`) already edited, and the worktree copy is clean.

**Files (2):**
- Modify `apps/agent/src/core/store.ts` (inside `removeRunHealth`)
- Modify `apps/agent/test/run-health-store.test.ts`

**Relies on:** Task 6's `alertBotKey` in `core/run-health-records.ts`.

**Steps.**
0. Gate: `git -C /Users/vineeth-14679/.t3/worktrees/mini-platform/run-health status --short -- apps/agent/src/core/store.ts apps/agent/src/core/resume.ts` must print nothing. If it prints anything, stop and report; do not edit. Also record `git log -1 --format=%h -- apps/agent/src/core/store.ts apps/agent/src/core/resume.ts` in the report for the integrator (Ruling 10: the owner's checkout has uncommitted changes to both files and this gate cannot see them).
1. Test first (fail first), in the deletion tests near ~489-546: seed `rh:alert:b1` and `rh:alert:b2`, delete bot `b1` through the same entry point the existing "deleting a bot removes its health" test uses (`removeRuns(id, runs)` or the store's bot delete; copy that test's setup). Expect `rh:alert:b1` gone, `rh:alert:b2` and `rh:alert-device` still there, the ring rows and Issues of `bot:b1` gone as before. A kv delete that throws does not fail the deletion.
2. Implement: in `removeRunHealth(runs, subject?)`, when `subject` is `bot:<id>` also `kv.delete(alertBotKey(id))`, guarded like its neighbours. Import `alertBotKey` from `./run-health-records` (never from `run-health-alerts`, which imports the store: a cycle).
3. Re-read the function after the edit. Checks: `run-health-store.test.ts`, the store tests (`store-interleavings.test.ts`, `resume.test.ts`) green; typecheck; full suite; `lint:style`; `pnpm lint`.

**Acceptance.** Deleting a bot removes its `rh:alert:<botId>`; the device key stays; no import cycle (typecheck and the existing import-cycle test, if any, pass).

**Commit.** `fix(agent): deleting a bot deletes its alert state`

---

### Task 8: The version strip is total and is not shown while Run health is off

Carry-ins (e) and (h, strip half), and the stage 3 leftover "runs before the first save show no v1 row" (Ruling 25).

**Files (4):**
- Modify `apps/agent/src/core/run-health-strip.ts`
- Modify `apps/agent/src/ui/bots/actions.ts` (`loadBotLedger`)
- Modify `apps/agent/test/run-health-strip.test.ts`
- Modify `apps/agent/test/run-health-ledger-ui.test.tsx`

**Relies on:** `readStamps`, `Controller.healthOn?.()`.

**Steps (TDD).**
1. `run-health-strip.test.ts`, fail first. `versionStrip(stamps, versions)` with each of these stamps must return normally (no throw) and count a malformed stamp as a stamp with no bad signal:
   - `signals: [null]`; `signals: [undefined, { level: "bad" }]` (counts as bad); `signals: "bad"` (not an array: dropped as unusable, as `usable` already does); `signals: [{ level: 7 }]`; `costUsd: NaN`, `costUsd: Infinity`, `costUsd: "3"` (the stamp's cost field is `costUsd`; each is treated as no cost, so no NaN reaches `avgUsd`); a stamp that is `null` or a string inside the array; `versions` entries that are `null` or lack `at` or `settings` (these go through `numberedVersions`, so the guard must enclose that call too). Expected: the function returns an array whose length is at most `max`, every `avgUsd` is a finite number or absent. A case with all inputs mixed in one call must equal the result for the same call with only the clean stamps (garbage never changes the clean rows). Add the v1 case: versions v1 (`n: 1`, `settings.botInstructions: "A"`) and v2 (`n: 2`, `"B"`); stamps whose `botVersionAt` is v2's `at` count under v2; two stamps with no `botVersionAt` and `instrHash === instrHashOf("A")` count under v1 (a row `{ n: 1, runs: 2, ... }` exists); a stamp with no `botVersionAt` and a different or no `instrHash`, and a stamp with `botVersionAt: "edited-during-run"`, count nowhere; when no version has `n === 1`, nothing is attributed this way.
2. `run-health-ledger-ui.test.tsx`, fail first: with the fake controller `healthOn: () => false` and stamps in the store, the ledger renders the table with **no** strip and `store.get` is never called with a `runstamp:` key (spy on it); with `healthOn: () => true` the strip renders as before; with `healthOn` absent (older fake controllers) it renders as before. A stamp with `signals: [null]` in the store does not crash the tab.
3. Implement. In `run-health-strip.ts` make the guards explicit: `const isHit = (h: unknown): h is { level: string } => typeof h === "object" && h !== null && typeof (h as { level?: unknown }).level === "string"`; `usable(v)` also requires `v` to be an object; the bad-signal test is `s.signals.some((h) => isHit(h) && h.level === "bad")`; a cost counts only when `typeof s.costUsd === "number" && Number.isFinite(s.costUsd)` (the priced filter and its type guard use `costUsd`). Wrap the whole body, the `numberedVersions(versions)` call included, in one `try/catch` that returns `[]` as the backstop (this runs inside a render). In `loadBotLedger` skip `readStamps` and return no stamps when `c.healthOn?.() === false` (Ruling 5). For the v1 row: `const v1 = numbered.find((v) => v.n === 1)` and `const v1Hash = v1 ? instrHashOf(v1.settings?.botInstructions ?? "") : undefined` (import `instrHashOf` from `./run-health-versions`, which imports only types from `./bot-history`: no cycle); a stamp with no `botVersionAt` and a string `instrHash` equal to `v1Hash` goes to group 1. Stamps made after history existed already carry `botVersionAt` (`versionStampOf`), so only runs from before the first save, which carry a hash alone, are attributed this way.
4. Checks: the two files green; typecheck; full suite; `lint:style`; `pnpm lint`.

**Acceptance.** `versionStrip` is total on any JSON the store may hold; the strip is not read or drawn while the switch is off; runs from before the first save appear under v1.

**Commit.** `fix(agent): the version strip cannot throw and is hidden while run health is off`

---

### Task 9: The worker's host sweep backs off, and the look keeps its deadline margin

Carry-ins (f) and (g).

**Files (3):**
- Modify `apps/agent/src/worker.ts`
- Modify `apps/agent/src/core/run-health.ts` (add `THRESHOLDS.lookMarginMs`)
- Create `apps/agent/test/run-health-worker-sweep.test.ts`

**Relies on:** `backfillStamps(..., { failed })` (the same map type the view's sweep passes in `ui/controllerHealth.ts`; read how that field is declared and mirror it), `boundedLook`, `healthSweep`.

**Steps (TDD).**
1. Write `run-health-worker-sweep.test.ts` first (copy the fake ctx and store of `run-health-alerts-worker.test.ts`; read the backoff test near `run-health-store.test.ts:898` for how a run that cannot be stamped is made):
   - (f) Seed a finished run whose stamp write always fails. Fire the `health.sweep` event through `worker["agent.bot.trigger.v1"]` twice in a row with `Date.now` frozen: the second sweep does **not** try that run again (count the failing writes: 1 after the first sweep, still 1 after the second). Advance the clock past the first backoff step: it tries again (2). After the attempt cap (the cap `backfillStamps` already has; 60 in the store test) it stops trying. A different run that can be stamped is stamped in the first sweep regardless.
   - (g) With `ctx.deadlineAt = Date.now() + 4_000` and `ms = 10_000`, `boundedLook` does not start the look (the callback is never invoked). With `deadlineAt = now + 5_500` the look starts with a time limit of at most 500 ms (assert the limit the callback was given, or that a look taking 600 ms is cut). With a far deadline the limit is `ms`. Export `boundedLook` for the test only if it is not exported yet; otherwise drive it through the alert path (a run end observed 4 s before the deadline sends nothing and writes no alert state).
   - `THRESHOLDS.lookMarginMs` is `5000`.
   Run: red.
2. Implement. `run-health.ts`: add `lookMarginMs: 5_000, // the worker leaves this much of its deadline to the host (the loop uses deadlineAt - 5_000, loop.ts:488)` to `THRESHOLDS`. `worker.ts`: a module-level `const stampFailed = new Map<...>()` typed exactly as `backfillStamps`' `failed` option and as the view's field in `ui/controllerHealth.ts` (read both; do not invent a type) and pass `{ batch: THRESHOLDS.sweepBatch, failed: stampFailed }` in `healthSweep`; `boundedLook`: `const room = Math.min(ms, ctx.deadlineAt - Date.now() - THRESHOLDS.lookMarginMs); if (room <= 0) return <what the function returns today when it has no time>;` and use `room` where `Math.min(...)` was.
3. Checks: new file green; `run-health-alerts-worker.test.ts` and `run-health-sweep.test.ts` green; typecheck; full suite; `lint:style`; `pnpm lint`.

**Acceptance.** A run that keeps failing is attempted with the same backoff as the view's sweep (in memory per worker process, Ruling 12); no look starts inside the last 5 s.

**Commit.** `fix(agent): back off runs the host sweep cannot stamp, and keep the look's deadline margin`

---

### Task 10: The bot-circuit words are the shared ones

Carry-in (i).

**Files (4):**
- Modify `apps/recipes/src/core.ts` (`botUnavailable`)
- Create `apps/recipes/test/bot-unavailable.test.ts`
- Modify `apps/agent/src/ui/sidebar.ts` (`chatEntries`)
- Modify `apps/agent/test/sidebar.test.ts`

**Relies on:** `STANDING_WORDS.circuit` and `botStateLine` in `apps/agent/src/core/bot-standing-words.ts`. Recipes cannot import from the agent app, so it copies the string (Ruling 13); Task 16 pins that the two never drift.

**Steps (TDD).**
1. `apps/recipes/test/bot-unavailable.test.ts` (match the environment line of its neighbours, e.g. `core.test.ts`): `botUnavailable({ enabled: true, paused: false, circuitState: "open" })` is `"Stopped after repeated failures"`; `"tripped"` and `"half_open"`-style states that the existing regex `/open|trip/i` matches keep matching (add `"half_open"` and assert what the current regex gives, so behaviour is pinned, not changed); `enabled: false` is `"Disabled"`; `paused: true` is `"Paused"`; `circuitState: "closed"` is `null`.
2. `sidebar.test.ts`, fail first: a bot conversation summary with `botHealth: { circuitOpen: true, consecutiveFailures: 5 }` gives a chat row with `subtitle: "Stopped after repeated failures"` (import `botStateLine` and compare with `botStateLine({ why: "circuit" })`, not a literal, so it follows the shared words); a bot without trouble, a non-bot chat and a bot whose circuit is closed get **no** `subtitle` key; `state.unread` is unchanged by health (a failing bot that is read has `unread: false`, Ruling 11); rows' other fields are unchanged.
3. Implement. Recipes: `return "Stopped after repeated failures"; // the shared words: apps/agent/src/core/bot-standing-words.ts`. `chatEntries`: add `...(c.bot && c.botHealth?.circuitOpen ? { subtitle: botStateLine({ why: "circuit" }) } : {})` to the chat row (import `botStateLine`). No dot, no `unread` change: the dot stays a change request (Call 10; CR RH5, Task 18).
4. Checks: recipes tests (`pnpm --filter ./apps/recipes test`) and typecheck (`pnpm --filter ./apps/recipes typecheck` if the script exists; otherwise say it does not); agent sidebar tests; agent typecheck; full agent suite; `lint:style`; `pnpm lint`.

**Acceptance.** The only old circuit wording in the agent and recipes apps is gone; the sidebar says the shared words under a stopped bot's row and shows no new dot.

**Commit.** `fix(agent,recipes): the bot-circuit words are the shared ones`

---

### Task 11: The pure core of `report_issue`

**Files (5):**
- Modify `apps/agent/src/core/virtual-names.ts`
- Modify `apps/agent/src/core/types.ts` (`Step.virtualKind`)
- Modify `apps/agent/src/core/run-health.ts` (`THRESHOLDS`, `factsOf`)
- Create `apps/agent/src/core/run-health-reports.ts`
- Create `apps/agent/test/run-health-reports.test.ts`

**Relies on:** `ESCALATE_MODEL` naming style in `virtual-names.ts`; `Run`, `Step` types; `factsOf`.

**Interfaces.**

```ts
// virtual-names.ts
export const REPORT_ISSUE = "report_issue";
// and add REPORT_ISSUE to the existing SELF_NOTE_TOOLS set (line 30): a successful note is not progress for the stuck-run tracker (loop.ts:3671 skips that set), Ruling 21

// types.ts:150
virtualKind?: "fanout" | "escalate" | "report";

// run-health.ts THRESHOLDS additions (spec section 7)
reportsPerRun: 3,       // report_issue: at most this many per run
reportNoteChars: 280,   // the longest note kept

// run-health-reports.ts
export const REPORT_KINDS = ["missing_context", "tool_broken", "instruction_unclear", "blocked", "other"] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];
export const isReportKind = (v: unknown): v is ReportKind => typeof v === "string" && (REPORT_KINDS as readonly string[]).includes(v);
/** The model's words made safe to keep and show: a string only; control characters out; runs of white space one space; trimmed; cut to `THRESHOLDS.reportNoteChars` by code point. Empty in, "" out. Never throws. */
export function cleanNote(v: unknown): string;
export interface Report { kind: ReportKind; note: string; stepId: string }
/** The reports a run holds, from its own steps (`virtualKind === "report"`), oldest first, each re-validated (a record that fails validation is skipped). */
export function reportsOf(run: { steps?: readonly Pick<Step, "id" | "virtualKind" | "input">[] }): Report[];
export type ReportScope = "off" | "bots" | "all";
/** Who may call it: nobody while run health is off; bots by default; chats too only when `reportIssueChats` is on (spec call 22). */
export function reportScopeOf(s: { runHealth?: boolean; reportIssueChats?: boolean } | undefined): ReportScope;
```

**Steps (TDD).**
1. `run-health-reports.test.ts` first (fails: module missing):
   - `cleanNote("  The  \n tool\tfailed \u0007 twice ")` is `"The tool failed twice"`; a non-string (`undefined`, `5`, `{}`) gives `""`; a 300-char ASCII string gives exactly 280 chars; 281 emoji (`"\u{1F600}".repeat(281)`) gives 280 code points with no half pair (`[...out].length === 280` and `out === [...out].join("")`); a note of exactly 280 is unchanged; `"<b>x</b>"` is unchanged (text, not HTML: escaping is the renderer's job).
   - `reportsOf` on a run with a report step, a fanout step and a tool step with `input: { kind: "bogus", note: "x" }` and a `virtualKind: "report"` step whose `input` is `null`: returns only the one valid report, in order, with its `stepId`. `reportsOf({})` is `[]`.
   - `REPORT_KINDS` equals `["missing_context","tool_broken","instruction_unclear","blocked","other"]` (the spec's closed list, in the spec's order).
   - `reportScopeOf(undefined)` is `"bots"`; `{ runHealth: false }` is `"off"` even with `reportIssueChats: true`; `{ runHealth: true, reportIssueChats: true }` is `"all"`; `{ reportIssueChats: false }` is `"bots"`.
   - `THRESHOLDS.reportsPerRun === 3`, `THRESHOLDS.reportNoteChars === 280`.
   - `SELF_NOTE_TOOLS.has("report_issue")` is true; `isTrackedToolId("report_issue")` is `false` (a report is not work and is never a tracked tool id: Ruling 24).
   - **Negative control for the signals:** build a finished run that also has three identical `report` steps (`action: "report_issue"`, `virtualKind: "report"`, the same input). `factsOf(run)` must deep-equal `factsOf` of the same run without them, the whole object: same `steps`, `toolSteps`, `toolErrors`, no `loopTool` (three identical reports must not read as a loop), and the signals computed from those facts are equal too (the stamp does not count self-reports at all, Ruling 22). Run it first against unchanged `factsOf` to see it red.
2. Implement. In `factsOf`, change the first two lines to `const steps = (run.steps ?? []).filter((s) => s.virtualKind !== "report");` and keep `const tools = steps.filter((s) => s.kind === "tool");`, so a self-report is counted nowhere in the facts: not as work, not as a loop, and not in `steps` (no rule or view in `core/run-health*.ts` reads `facts.steps`; confirm with a grep over `apps/agent/src` before the edit). Add `REPORT_ISSUE` to `SELF_NOTE_TOOLS` in `virtual-names.ts`. Then grep for every `virtualKind` use (`grep -rn 'virtualKind' apps/agent/src`) and give each exhaustive switch or table a `report` arm that does what `escalate` does for display (title/summary come from the step itself); list the hits you changed in the task report.
3. Checks: new file green, `run-health-facts.test.ts` unchanged and green; typecheck; full suite; `lint:style`; `pnpm lint`.

**Acceptance.** The core exists and is pure; reports never change a stamp's facts (not even `steps`) or signals (no new signal, no threshold change), and a report is never a tracked tool id.

**Commit.** `feat(agent): the pure core of report_issue (kinds, cap, note, scope)`

---

### Task 12: The `report_issue` tool schema, its registration, and its prompt line

**Files (3):**
- Modify `apps/agent/src/core/virtual.ts`
- Modify `apps/agent/src/core/prompt.ts`
- Create `apps/agent/test/report-issue-tool.test.ts`

**Relies on:** Task 11 (`REPORT_ISSUE`, `REPORT_KINDS`, `THRESHOLDS`), `estimateTokens` from `core/compact.ts`.

**Edits.**
- `virtual.ts`: add `REPORT_ISSUE` to `VIRTUAL_TOOLS` and to `MAIL_RUN_FREE_TOOLS` (spec: "Registered in the virtual tools list and in `MAIL_RUN_FREE_TOOLS`"); add `report?: boolean` to `VirtualSpecOptions`; after the `escalate` block:
  ```ts
  if (o.report) {
    specs.push({
      name: REPORT_ISSUE,
      description: "Tell the person, once, that something about this run is wrong with the setup, not with the task: a tool is broken, you lack context you need, the instructions are unclear, or you are blocked. Not for errors you can work around. At most 3 per run; it never stops the run.",
      inputSchema: {
        type: "object",
        properties: {
          kind: { type: "string", enum: [...REPORT_KINDS] },
          note: { type: "string", minLength: 1, maxLength: THRESHOLDS.reportNoteChars, description: "One or two plain sentences. No secrets." },
        },
        required: ["kind", "note"],
      },
    });
  }
  ```
  (import `THRESHOLDS` from `./run-health`; if that import creates a cycle, import the two numbers from `run-health-reports.ts` instead and typecheck.)
- `prompt.ts`: `PromptExtras.tools` gets `report?: boolean`; push, next to the other per-tool lines: `if (extras.tools.report) lines.push("- report_issue: when a tool is broken, something you need is missing, the instructions are unclear, or you are blocked, say so once with a short note (at most 3 per run). The person sees it. Not for errors you can work around.");`.

**Steps (TDD).**
1. `report-issue-tool.test.ts` first:
   - `virtualSpecs({ ...baseOpts, report: true })` contains exactly one spec named `report_issue`; without `report` (and with `report: false`) none. Take `baseOpts` from how `virtual*.test.ts` files call `virtualSpecs` (open one and copy).
   - The schema: `kind.enum` deep-equals `["missing_context","tool_broken","instruction_unclear","blocked","other"]`; `note.maxLength` is `280` and `note.minLength` is `1`; `required` is `["kind","note"]`; no other property exists (so the model cannot pass a target, a tool id or a URL).
   - `VIRTUAL_TOOLS.has("report_issue")` and `MAIL_RUN_FREE_TOOLS.has("report_issue")` are true; `report_issue` is not in any other exported tool set that grants more (assert it is absent from the sets that gate network or write tools; list the exported sets by reading the file).
   - `systemPrompt(opts, actions, now, { tools: { ask: false, delegate: false, report: true } })` contains the line starting `- report_issue:`; with `report` absent it does not contain `report_issue`.
   - **Cost (the builder measures):** `estimateTokens([], "", specsWith) - estimateTokens([], "", specsWithout)` and the token estimate of the prompt line. Assert generous upper bounds (`<= 200` for the spec, `<= 80` for the line) and write the measured numbers into the task report (they go into the baseline doc in Task 18).
2. Implement the edits. Typecheck: every other caller of `virtualSpecs` and `systemPrompt` compiles unchanged (the options are optional).
3. Checks: the new file, `virtual*.test.ts`, `prompt*.test.ts` green; typecheck; full suite; `lint:style`; `pnpm lint`.

**Acceptance.** The tool exists in the registry, schema-bound to the spec; nothing offers it yet (no caller passes `report`).

**Commit.** `feat(agent): the report_issue tool schema, its registration and its prompt line`

---

### Task 13: The loop handles `report_issue` (gated, capped, local)

**Files (3):**
- Modify `apps/agent/src/core/loop.ts`
- Modify `apps/agent/src/core/types.ts` (`AgentPlatform.selfReportScope`)
- Create `apps/agent/test/report-issue-loop.test.ts`

**Relies on:** Tasks 11-12; `FakePlatform` and its `text`, `done`, `tool(id, name, input)`, `opts` helpers in `test/fake.ts`; the escalate loop test at `harness-upgrades.test.ts:192` as the model.

**Interfaces.**

```ts
// types.ts, in AgentPlatform next to runHealthSetting
/** Who may call report_issue: "off" | "bots" | "all" (see core/run-health-reports reportScopeOf). Absent means not offered. */
selfReportScope?: () => Promise<unknown>;
```

**Loop edits (re-read the regions first; `loop.ts` is large, read in chunks).**
1. Near `virtualBase` (1401): read the scope once, time-limited like the stamp read (`boundedHook`, `loop.ts` ~495-515) and never throwing:
   ```ts
   const SELF_REPORT_BUDGET_MS = 500;   // module level, next to STAMP_BUDGET_MS (~276): a read budget, not a rule threshold
   const readScope = async (): Promise<"off" | "bots" | "all"> => {
     const room = p.deadlineAt === undefined ? SELF_REPORT_BUDGET_MS : Math.min(SELF_REPORT_BUDGET_MS, p.deadlineAt - Date.now());
     if (!p.selfReportScope || room <= 0) return "off";
     try {
       const v = await boundedHook(() => p.selfReportScope?.(), input.signal, room);
       return v === "bots" || v === "all" ? v : "off";
     } catch { return "off"; }   // a throw, a timeout, an abort or an unknown value is "off" (Ruling 23)
   };
   const reportScope = isSub || opts.dryRun || opts.ephemeral ? "off" : await readScope();
   const reportOffered = reportScope === "all" || (reportScope === "bots" && !!conv.bot);
   ```
   (Use the real names of the abort signal, the dry-run and ephemeral flags and `p` in scope; verify them in the file: the stamp code at ~495-515 uses `input.signal`, `input.options.dryRun`, `input.options.ephemeral` and `p`.) Add `report: reportOffered` to `virtualBase` so the specs and the prompt both get it.
2. Add `REPORT_ISSUE` to `SEQUENTIAL_TOOLS` (~252).
3. Handler, next to the `ESCALATE_MODEL` one (~1913), same shape:
   ```ts
   if (tu.name === REPORT_ISSUE) {
     if (!reportOffered) return res("report_issue is not available in this run.", true);   // a hallucinated call is refused
     const input = isPlain(tu.input) ? tu.input : {};
     if (!isReportKind(input.kind)) return res(`kind must be one of: ${REPORT_KINDS.join(", ")}.`, true);
     const note = cleanNote(input.note);
     if (!note) return res("note is required: one or two plain sentences.", true);
     const made = reportsOf(run);
     if (made.length >= THRESHOLDS.reportsPerRun) return res(`Already reported ${THRESHOLDS.reportsPerRun} things in this run, which is the limit. Carry on with the task.`);
     if (made.some((r) => r.kind === input.kind && r.note === note)) return res("Already noted. Carry on with the task.");
     const step: Step = { /* mirror the escalate step literal at ~1926 field for field */
       id: newId("step"), kind: "tool", action: REPORT_ISSUE, virtualKind: "report", toolUseId: tu.id,
       title: "Reported an issue", summary: REPORT_KIND_WORDS[input.kind],   // a closed word, never the note
       input: { kind: input.kind, note }, status: "ok", countsTowardLimit: false,   // a note is not work: it never uses the step budget (toolSteps, loop.ts:1184; Ruling 21)
     };
     run.steps.push(step); run.segments.push({ type: "step", stepId: step.id });
     textSeg = undefined; thinkSeg = undefined;
     await saveRun();
     return res("Noted. Carry on with the task.");   // the note is not echoed back
   }
   ```
   `REPORT_KIND_WORDS` is a small closed table in `run-health-reports.ts` (add it there, with a one-line case in `run-health-reports.test.ts`): `missing_context: "missing context"`, `tool_broken: "a tool is broken"`, `instruction_unclear: "unclear instructions"`, `blocked: "blocked"`, `other: "something else"`. Failures and refusals push no step. Over-cap and duplicate calls are a non-error acknowledgement and record nothing (Ruling 8).

**Steps (TDD).** `report-issue-loop.test.ts` first (fails), with a bot conversation and the hook added as `Object.assign(p, { selfReportScope: async () => "bots" })` (`FakePlatform` declares no such member, so a plain assignment would fail typecheck; `run-health-settle.test.ts:205-253` does the same for `runHealthSetting`):
- Offered: the request's `tools` contains `report_issue` for a bot run with scope `"bots"`; **not** for a chat run with scope `"bots"`; yes for a chat with `"all"`; not with `"off"`; not when `selfReportScope` is absent; not when it throws or returns `"yes"`; not for a sub-agent run, a dry run or an ephemeral run (build each as the other loop tests do).
- The call: a bot run where the model calls `report_issue` with `{ kind: "tool_broken", note: "The calendar tool times out." }` then finishes. The saved run has exactly one step with `action: "report_issue"`, `virtualKind: "report"`, `input` equal to `{ kind: "tool_broken", note: "The calendar tool times out." }`, `summary: "a tool is broken"`; the tool result the model gets next does not contain the note; the run ends `done`.
- Cap: four calls with four different notes in one run: three steps; the fourth result is a non-error text and no fourth step exists (`reportsOf(run).length === 3`). A repeat of the same kind and note: still one step.
- Validation: `kind: "invented"` gives an error result and no step; an empty or whitespace note gives an error result and no step; a 500-char note is stored cut to 280.
- Refused when not offered: a chat run with scope `"bots"` where the model calls it anyway gets an error result, no step.
- Work run: in a work run `report_issue` needs no approval (`MAIL_RUN_FREE_TOOLS`); assert no `approval` is requested (mirror how the escalate/todo tests check it, or skip with the reason written if no such test pattern exists).
- Local only: during a report-only run the FakePlatform records no outbound call other than the model request (no fetch, no notify, no portal): assert the recorded notification and network lists are empty, and that the only store keys written are `run:`/`conv:` ones plus the existing run-health keys. The note string appears in no key other than `run:<id>` and `conv:<id>`.
- Stamp: the run's stamp (`runstamp:<id>`, read after the run) does not contain the note and its facts equal those of the same run without the report call.
- Budget: with the step limit set low as `loop.test.ts` does (read how it passes `maxSteps`), three `report_issue` calls leave `toolSteps` unchanged (the report step has `countsTowardLimit: false`) and the run is not stopped by the limit; the island's "done of total" progress does not move for a report.
- Stall: a run where the model makes the same tool call twice with a `report_issue` between them is stopped by the stuck-run detector exactly when the same run without the report is (copy the scenario of `stall.test.ts`; assert the same stop reason and the same number of tool turns), because `SELF_NOTE_TOOLS` skips the successful report.
- The scope read is bounded: `Object.assign(p, { selfReportScope: () => new Promise(() => undefined) })` with fake timers (as `run-health-settle.test.ts:234-250` does for `runHealthSetting`): the run still starts and finishes, `report_issue` is not offered, and the wait is at most the 500 ms budget; with `deadlineAt` already past, the read is not started.

Run: red. Implement. Typecheck: every other `AgentPlatform` implementer compiles (the hook is optional).

**Checks:** new file, `harness-upgrades.test.ts`, `run-health-settle*.test.ts` green; typecheck; full suite; `lint:style`; `pnpm lint`.

**Acceptance.** A bot's own run can call it, up to 3 times, with a closed kind and a note of at most 280 chars; refusals and the cap behave as above; reports use neither the step budget nor the stuck-run detector; the scope read is time-limited; nothing is sent anywhere; no production platform supplies the hook yet.

**Commit.** `feat(agent): the loop handles report_issue (gated, capped, local)`

---

### Task 14: The platforms supply the self-report scope

**Files (3):**
- Modify `apps/agent/src/platform/ui.ts`
- Modify `apps/agent/src/platform/worker.ts`
- Modify `apps/agent/test/run-health-setting-platforms.test.ts`

**Relies on:** Task 11 `reportScopeOf`, Task 2 `reportIssueChats` in `core/settings.ts`; the existing `runHealthSetting` lines at `platform/ui.ts:63` and `platform/worker.ts:45`.

**Steps (TDD).**
1. In `run-health-setting-platforms.test.ts` (fail first), for both platforms: with settings `{}` the platform's `selfReportScope()` resolves `"bots"`; with `{ reportIssueChats: true }` it resolves `"all"`; with `{ runHealth: false }` it resolves `"off"` (even with `reportIssueChats: true`); with `{ reportIssueChats: "yes" }` it resolves `"bots"`. Copy how that file already builds each platform and reads `runHealthSetting`.
2. Implement: next to `runHealthSetting`, add `selfReportScope: async () => reportScopeOf({ runHealth: settings?.runHealth !== false, reportIssueChats: settings?.reportIssueChats === true }),` (use the platform's own settings accessor, the same object `runHealthSetting` reads; if settings are read lazily there, read them lazily here too).
3. Checks: the platforms test and `report-issue-loop.test.ts` green; typecheck; full suite; `lint:style`; `pnpm lint`.

**Acceptance.** Bots can report by default, chats only when `reportIssueChats` is on, nobody while Run health is off. Spec call 22 holds.

**Commit.** `feat(agent): platforms supply the self-report scope`

---

### Task 15: "The agent said..." in the run's details

**Files (5):**
- Modify `apps/agent/src/ui/Noticed.tsx`
- Modify `apps/agent/src/ui/runHealth.ts`
- Modify `apps/agent/src/ui/RunView.tsx` (mount right after `<Noticed run={run} c={c} />` at ~346; 422 lines, read in chunks; additive)
- Modify `apps/agent/src/ui/parts.tsx` (mount right after `{!compact && !live && <Noticed run={run} c={c} />}` at ~795 inside `RunBody`, with the same guard; 827 lines, read in chunks; additive)
- Create `apps/agent/test/run-health-agent-said-ui.test.tsx`

**Relies on:** `reportsOf`, `REPORT_KIND_WORDS` (Tasks 11, 13), `Controller.healthOn()`, `FINISHED`; the harness of `run-health-noticed-ui.test.tsx` (happy-dom, `RunBody`/`RunView`, a fake controller with `healthOn`).

**Design.** A separate quiet line, independent of the Noticed marker (Ruling 9): "The agent flagged 1 thing about this run." / "The agent flagged 3 things about this run." with a Details toggle; opened, it shows the heading "The agent said..." and each note in quotes, followed by its kind in the closed words: `"The calendar tool times out." (a tool is broken)`. It shows for a finished (`done`, `error`, `stopped`), top-level run when `c.healthOn?.() !== false`, only when `reportsOf(run).length > 0`. It is mounted at both sites where `<Noticed>` is (see Files), so the Runs page, a chat thread and a Bot Studio test run all show it. The note is a text node (Preact escapes it); nothing in the component builds HTML. No new colours or sizes: reuse the classes and tokens `Noticed` uses (`lint:style` zero new debt).

```tsx
export function AgentSaid({ run, c }: { run: Run; c: Pick<Controller, "healthOn"> }): JSX.Element | null;
```

**Steps (TDD).**
1. `run-health-agent-said-ui.test.tsx` first (red):
   - A finished run with two report steps shows "The agent flagged 2 things about this run." and, after clicking Details, the heading "The agent said..." and both notes inside quote marks with their kind words; one report reads "1 thing".
   - A note `"<img src=x onerror=alert(1)>"` renders as visible text and the DOM contains no `img` element.
   - No line for: a running run; a run with no reports; a sub-agent run (`parentRunId` set); `healthOn: () => false`.
   - It shows in both mounts: render `RunBody` (not compact, not live) and `RunView` with the same finished run that holds a report; each shows the line once; `RunBody` with `compact` or with `live` shows none.
   - It does not depend on the Noticed marker: a run with reports and no stamp still shows the line; a run with a Noticed marker and no reports shows only the marker.
   - The existing `run-health-noticed-ui.test.tsx` and `run-health-stage2-ui.test.tsx` stay green and unchanged.
2. Implement `AgentSaid` in `Noticed.tsx` (it already holds the run-notice hook and the `FINISHED` list), the closed words in `runHealth.ts` (re-export `REPORT_KIND_WORDS` there if the UI imports from that module only), and the two mounts: `RunView.tsx` right after `<Noticed run={run} c={c} />`, and `parts.tsx` right after the `<Noticed>` line in `RunBody`, behind the same `!compact && !live` guard.
3. Checks: new file, the two neighbours, `ui-threads.test.tsx` green; typecheck; full suite; `lint:style` (counts equal or lower); `pnpm lint`.

**Acceptance.** The words appear only in the run's details, only when there are reports, only when the switch is on.

**Commit.** `feat(agent): "The agent said..." in the run's details`

---

### Task 16: The stage 4 gates

**Files (1):** Create `apps/agent/test/run-health-stage4-gates.test.ts` (`// @vitest-environment node` unless it needs the DOM; copy the header of `run-health-stage3-gates.test.ts`).

**Relies on:** everything above.

**Cases (each named after what it gates; all must pass; each is a gate from the spec or a carry-in, checked by name in the final review).**
1. *Tool schema: cap of 3, note length, closed kinds* (spec testing line): from `virtualSpecs`, `kind.enum` equals the spec's five; `note.maxLength === 280`; from `THRESHOLDS`, `reportsPerRun === 3`.
2. *Local only*: run a bot through `FakePlatform` (as in Task 13) with a distinctive note `"zzq-secret-note-4141"`. After the run, scan every key of the fake store: the string occurs only in keys starting `run:` or `conv:`; it does not occur in `runstamp:*`, `rh:ring`, `rh:issues`, `rh:floor`, `rh:alert:*`, `rh:alert-device`, `bot-runs:*`; `printoutOf(...)` (the stage 3 printout builder; use its real name from `run-health-printout.test.ts`) does not contain it; the platform recorded no notification and no network call.
3. *No new field*: the stamp's key list, a ring row's key list and an Issue's key list equal the lists pinned in the stage 3 gates (read them there and copy; add no key).
4. *Alerts never carry notes*: with the same note present, an alert fired by the worker (fake `schedule` cap) has `set`, `run` and `remove` arguments that are exactly the closed `alertScheduleEntry` values and its entry id; the note appears in no `schedule` or `notify` argument.
5. *The model cannot reach what it should not*: `filterActions` (`core/tools.ts`) excludes `agent.bot.trigger.v1` and every other Agent action not in `OWN_TOOLS` from the model's offered tools (feed it the manifest's own action list); `report_issue`, `health.alert` and every `rh.alert.*` id are not action ids in the manifest; the manifest's action ids are exactly the ones that were there at `a834af938` (pin the list as read from `manifest.json` when this file is written; this stage adds no action).
6. *Do-not-disturb* (carry-in a): re-run Task 3's twin proof against the manifest on disk (drop with `reason: "dnd"` when on, start when off), plus: no code path of `worker.ts` or `run-health-alerts.ts` calls `notify` with `"activity"` or `"island"` (read both source files with `readFileSync` and assert the text `"activity"` after `"notify"` does not occur in the alert code: a source scan, with the reason in the message).
7. *Catalog* (carry-ins b, c): `entry.manifest` deep-equals `manifest.json` and the agent catalog version equals the manifest's. That every other entry still equals its value at `522af5a80` needs git, which a unit test should not call: the test only asserts that the set of package ids in the catalog is unchanged from a pinned list, and a comment says the git comparison runs in Task 3 and Task 17 and is reported there.
8. *Alert state removed* (carry-in d): delete a bot and Clear health data with alert keys seeded; both leave none (one case each, through the public entry points).
9. *`versionStrip` is total* (carry-in e): a table of nasty stamps returns without throwing.
10. *Backoff and margin* (carry-ins f, g): `THRESHOLDS.lookMarginMs === 5000`; the worker source passes a `failed` map to `backfillStamps` (source scan) and Task 9's behaviour test is in its own file (reference it in a comment).
11. *Strip hidden while off* (carry-in h): the controller reports `healthOn() === false` and the ledger loader reads no `runstamp:` key (reuse Task 8's setup, one case).
12. *Words* (carry-in i): `apps/recipes/src/core.ts` contains the exact string of `STANDING_WORDS.circuit` and no longer contains `"Circuit open"` (source scan with `readFileSync(new URL("../../recipes/src/core.ts", import.meta.url))`).
13. *Stage 3 pins still hold*: the rule thresholds object equals its stage 3 pin except for the added keys `lookMarginMs`, `reportsPerRun`, `reportNoteChars` and the removed `alertTitleChars`, `alertShowMs` (assert the rule thresholds only, by key, and the three new values).
14. *Off for chats by default* (spec call 22): `reportScopeOf` and the two platforms' defaults give `"bots"`; a chat run is not offered the tool (reuse Task 13's setup, one case).
15. *Reports are not work*: `SELF_NOTE_TOOLS.has("report_issue")`; `isTrackedToolId("report_issue")` is false; a run with three report steps and the same run without them give deep-equal `factsOf` (the whole object, `steps` included). Task 13's budget and stall cases live in their own file (reference it in a comment).
16. *No standing schedule entries* (Ruling 16): after an alert fired through the fake `schedule` cap, it holds no `rh.alert.*` entry; `alertScheduleEntry(key).enabled === false` for every key.

**Steps.** Write the file; it should pass on its first run because the behaviour exists (a gates file pins, it does not drive). If a case is red, the earlier task is incomplete: fix there with its own commit, not here. Checks: the file green; typecheck; full suite; `lint:style`; `pnpm lint`.

**Acceptance.** Every carry-in and every spec gate of stage 4 has a named case.

**Commit.** `test(agent): run health stage 4 gates`

---

### Task 17: Rebuild the catalog after the last source change

Carry-in (b), final regeneration. Run only after Task 16 and any fix commits it needed. No other file changes.

**Files (1):** `packages/catalog.json`.

**Relies on:** Task 3's restore script (re-create it in the scratchpad from the Task 3 text).

**Steps.**
1. `git status --short` is empty. Record `git rev-parse HEAD`.
2. `CARGO_TARGET_DIR=/private/tmp/run-health-target pnpm build:apps`; run the restore script; then check: only `packages/catalog.json` is modified; `git diff 522af5a80 -- packages/catalog.json` touches only `dev.mini.agent`; `catalog-manifest.test.ts` is green.
3. Ordering check: the last commit that changed `apps/agent/manifest.json` is an ancestor of this one (`git merge-base --is-ancestor $(git log -1 --format=%H -- apps/agent/manifest.json) HEAD` exits 0), and no commit after Task 3 touched the manifest (`git log --format=%h a834af938..HEAD -- apps/agent/manifest.json` lists exactly the Task 3 commit A).
4. If the catalog is byte-identical to HEAD's after the restore (the build is reproducible and the agent `sha256`/`size` did not move), there is nothing to commit: say so. Otherwise commit it alone.
5. Run the agent catalog test and the full agent suite once.

**Acceptance.** The catalog's agent entry matches the final manifest and the final sources; no other entry differs from the branch point.

**Commit (if changed).** `chore(catalog): rebuild for run-health stage 4`

---

### Task 18: Record the stage, and run the full gate

**Files (3):**
- Modify `docs/superpowers/plans/2026-12-11-run-health-baseline.md` (append a `## Stage 4` section in the shape of the stage 3 one: results, constants, what was not run)
- Modify `docs/CHANGE_REQUESTS.md` (append two rows in the shape of `run-health-RH3`: `## run-health-RH4 — ...` and `## run-health-RH5 — ...`, each with **From:**, **Needs:**, **Status:** open)
- Modify `docs/superpowers/specs/2026-12-11-run-health-design.md` (dated amendments, step 3: the spec is the binding authority and must not disagree with the code)

**Relies on:** all earlier tasks; their reports.

**Steps.**
1. Run the full gate and keep the numbers: agent typecheck; the full agent suite (files and tests passed, skipped, failed); recipes tests and typecheck for Task 10; `pnpm lint:style` (the seven category counts); `CARGO_TARGET_DIR=/private/tmp/run-health-target pnpm lint` (biome diagnostics and rules, clippy diagnostics and lints, ratchet). Compare with the baseline table in Global Constraints; anything worse is fixed first, in its own commit.
2. Write the `## Stage 4` section: what shipped per task and commit short-sha (from `git log --format='%h %s' a834af938..HEAD`); the new constants (`reportsPerRun 3`, `reportNoteChars 280`, `lookMarginMs 5 000`; removed `alertTitleChars`, `alertShowMs`); the measured token cost of the tool spec and the prompt line (Task 12's numbers); the new KV keys (none), the schedule entries (none standing: an alert sets, runs and removes one `rh.alert.*` entry), the manifest changes (`topbar.activities`, `reportIssueChats`, version `1.17.0`, descriptions) and the catalog result (how many non-agent entries had changed and were restored, and that the diff against `522af5a80` touches only the agent); the rulings below; and **Not run**: a real-host check that the declared alert is dropped under do-not-disturb (only the TS twin of the host engine ran) and that a native banner shows the neutral line; a real-binary end-to-end of an alert; the dev mock (`ui/mock/agent.js`) opened in a browser; `tools/gate.sh` and its cargo test; the stage 1 printout on real data; other packages' suites.
3. Amend the spec in place, dated (Ruling 1; find each place by its heading and bold label, the line numbers are stale). Each amendment starts "Amended 2026-12-12 (stage 4):" and says why:
   - Section 5 **Channel**: the channel is a declared top-bar activity fired through a disabled `rh.alert.*` schedule entry (`schedule/run`, then removed), because the host's do-not-disturb gate covers declared activities and native banners and does not cover `notify/*`, so the island "needs" path the original text names would not have been silent. Priority stays `high`, never `urgent`.
   - Section 5 **Throttle**: the per-issue, per-bot and per-device limits are unchanged; "coalesced into 'N things need a look'" becomes: several things at once are one alert reading "Several things need a look", because a schedule event carries only `{ id, status, at }` and a declared text cannot hold a count.
   - Section 5 **Text**: closed templates, no run text, and no bot name and no count until the host lets a worker pass event data (CR RH4).
   - "A bot owner" example under "Alerts, if on": add "(texts as amended in section 5)".
   - Decision 23: add that the channel is the declared activity, whose `high` priority is what lets do-not-disturb win, and that a do-not-disturb drop is still not retried or queued.
   - Section 12 switch table: add the row `| Let chats report problems (reportIssueChats) | **off** | chats only; bots have report_issue whenever Run health is on |`, and one sentence under the table: "Run health off also turns off report_issue for everyone, the "The agent said..." display and the version and cost strip."
4. CR rows. **RH4** (From: agent-app, run health): Host: let a worker fire a declared top-bar activity with its own event data (so an alert can name the bot and carry a count), and/or let a worker read `dnd.enabled`/`dnd.until`; today an alert is a fired disabled schedule entry whose event carries only `{ id, status, at }`, and `notify/activity` is not gated by do-not-disturb. **RH5** (From: agent-app, run health): Shell: a bot-health flag for sidebar rows (spec call 10), separate from `unread`; today the agent only sets the shared words as the row's subtitle.
5. Commit the docs. Then print `git -C <worktree> log --format='%h %s' a834af938..HEAD` and `git rev-parse HEAD` for the report (baseSha `a834af93879fe9d314684a6cad94b72e23b92e78`, headSha from the command).

**Acceptance.** The doc says what was run and what was not; the gate numbers are not worse than the baseline; both CRs exist; the spec's section 5, decision 23 and section 12 agree with the code.

**Commit.** `docs(agent): record run-health stage 4 (results, constants, what was not run)`

---

## Rulings

Each is `Ruling: <what> - <why> - <cost if wrong>`.

1. **Ruling: the failure alert is a declared top-bar activity fired through the schedule capability (a disabled `rh.alert.*` entry, `schedule/run`), not `notify/activity`; implemented, and the spec is amended in Task 18 (dated, in place) so that spec and code agree: its section 5 channel, throttle and text lines and decision 23 describe the declared activity, and its section 12 table gets the `reportIssueChats` row - the host gates do-not-disturb only for native banners and for declared activities (`delivery.rs`, `proactive.rs`), `notify/*` is never gated, a worker can neither read `dnd.*` nor send app events, and the orchestrator ruled the spec stands - cost if wrong: an alert is dropped that the person would have wanted (and the alert text no longer names the bot, and "N things need a look" reads "Several things need a look", because a schedule event carries only `{ id, status, at }`; CR RH4).**
2. **Ruling: the catalog's non-agent entries are restored to their values at the branch point `522af5a80`, not to current origin/main - origin/main is 346 commits ahead and its values include packages and manifests this tree cannot build, so the branch point is what a merge reconciles against; stage 3's regeneration rewrote `sha256` and `size` of about 25 other apps and nothing else - cost if wrong: the integrator rebuilds the catalog at merge anyway (a one-command redo). Three other apps (`editor`, `focus`, `notes`) have catalog manifests already stale against their sources at the branch point; they are left as origin/main held them.**
3. **Ruling: the agent's catalog entry keeps the manifest's own `followUp` default and version (the "unrelated followUp change" of stage 3 is the manifest's own value, `"ask"`) - the deep-equal test requires the catalog copy to equal the manifest - cost if wrong: none the test would not catch.**
4. **Ruling: the manifest version is bumped to `1.17.0` - `notify` is auto-granted, so a bump does not re-prompt consent; the real reason is that an install only receives new manifest content (settings, `topbar.activities`) through a version bump, the repo's convention is a minor bump in the commit that changes settings, and origin/main is already at `1.16.0`, so a plain `1.16.0` would merge silently with it - cost if wrong: an installed copy keeps the old manifest until the integrator bumps it.**
5. **Ruling: the version and cost strip is hidden while Run health is off - the switch is the kill setting for the feature (spec section 12), and the strip is the feature's own display - cost if wrong: a person who turned it off still wanted the cost column (one line to restore in `loadBotLedger`).**
6. **Ruling: a self-report note lives in the run's own step `input` (sealed in the run record and in the conversation's messages), with no new KV record, no stamp field, no signal and no Issue source - spec section 3 computes signals from Run and Step only and says no self-report signal exists, and the run record is already deleted with the run or the conversation - cost if wrong: a later stage that wants reports in the ledger or the portal needs a new record (stage 7).**
7. **Ruling: `report_issue` is on for bots and off for chats by default (spec call 22), a new setting `reportIssueChats` (default false) lets chats use it, nobody has it while Run health is off, and a platform that gives no `selfReportScope` hook does not offer it - fail closed - cost if wrong: a bot that could have flagged a problem did not (the hook is on both production platforms, Task 14); the spec's section 12 lists four switches, so Task 18 adds this fifth row and says Run health off turns off the tool and the display.**
8. **Ruling: a fourth report, or a repeat of the same kind and note, returns a plain acknowledgement and records nothing; a bad `kind` or an empty note returns an error and records nothing; an over-long note is cut to 280 characters, not refused - the cap must never stop or fail a run, and a model that over-writes should not lose its report - cost if wrong: a model retries a refused note (a few tokens).**
9. **Ruling: "The agent said..." is its own quiet line in the run's details, not part of the Noticed marker - the marker is computed from a stamp and holds no words; the notes are in the run, so the line reads the run - cost if wrong: two lines instead of one when both apply.**
10. **Ruling: Task 7 edits `store.ts` (spec call 18 says to wait for the owner's commit) - the edit is one additive guarded line inside `removeRunHealth`, which earlier run-health commits (`1b49c3c30`, `7a902df49`) already edited, the worktree copy has no uncommitted change (the task checks), and the task text requires bot deletion to remove alert state; Step 0 cleanup is waived for the additive edits to the large files (spec call 19) - cost if wrong: a merge conflict in `store.ts` that the integrator resolves; the Step 0 gate sees only this worktree, which is clean by construction, while the owner's own checkout has uncommitted changes to `store.ts` and `resume.ts` (git status at session start), so the gate cannot detect a conflict there: at merge the integrator re-runs `git diff` of `store.ts` and `resume.ts` against the owner's checkout; the added line stays one small additive line so that diff stays trivial.**
11. **Ruling: the sidebar gets the shared words as the row's `subtitle` for a bot whose circuit is open, and no dot - spec call 10 leaves the sidebar dot as a change request, `unread` means unread and must not be reused for health - cost if wrong: a stopped bot shows no dot in the sidebar until the shell lane takes CR RH5; the subtitle is one line to drop if it crowds the row.**
12. **Ruling: the worker sweep's backoff map is per worker process (in memory) - the attempt cap in `backfillStamps` still bounds it across restarts, and the view's sweep does the same - cost if wrong: after a worker restart a bad run is tried again once.**
13. **Ruling: Recipes copies the words (it cannot import from the agent app); Task 16 pins the copy to `STANDING_WORDS.circuit` by a source scan - cost if wrong: a later wording change in one place is caught by that test, not by the type system.**
14. **Ruling: "Clear run health data" now also removes alert state, which reverses stage 3 Ruling 9 (it kept alert state on purpose) - carry-in (d) requires it; it reaches the keys of the bots `listConversations` still knows - cost if wrong: after a Clear a bot can alert again on a condition it had already alerted for (one extra alert, throttled).**
15. **Ruling: alert state of a bot deleted before this stage is not hunted (`KvStore` has no `list`); it ages out with the 30-day retention of the declared `rh:` prefix - cost if wrong: a few small orphan keys for up to 30 days.**
16. **Ruling: an alert sets a disabled `rh.alert.<key>` schedule entry, runs it once, and removes it again (in a `finally`), so no entry stands - the host allows 50 schedules per app and workspace (`schedule.rs:63`; a new id past it is rejected) and bot schedules, `stream.sweep` and `health.sweep` already use that budget, so four permanent entries could crowd out a bot's schedule or, for a person near 50, make `set` reject and the alert never appear; the host's firing works on its own copy of the entry and its result update does nothing for a removed entry (`schedule.rs` ~774-791, ~667), so removing right after `run` is safe - cost if wrong: one `set`, `run` and `remove` per delivered alert (at most 3-5 an hour per device), a "Run now of ..." row per alert in the host audit log, and a person who already has 50 schedules gets no alert (the rejection is swallowed, stage 3's rule for a failed delivery).**
17. **Ruling: the `health.alert` event name is a plain string like `health.sweep` and `stream.sweep` and could collide with a bot trigger of the same name - the handler answers it before `fireBotTrigger` only when no `conversationId` or `botId` is given - cost if wrong: a bot trigger event named `health.alert` with no ids is swallowed as a ping.**
18. **Ruling: the unused alert text constants (`alertTitleChars`, `alertShowMs`) are removed from `THRESHOLDS` and their pins updated - they are not rule thresholds, nothing reads them after Task 5, and the manifest's `expiresSec: 900` now sets how long an alert shows - cost if wrong: re-adding two keys.**
19. **Ruling: the `notify` capability reason is left as it is - it already says failure alerts tell the person when a bot fails while away, which stays true for the activity route; the manifest's own `topbar.activities` text and the `failureAlerts` description carry the do-not-disturb sentence - cost if wrong: one reason sentence to reword (it needs a version bump to reach installs).**
20. **Ruling: `schedule/run` answering `{ started: false, skipped: true, reason: "already_running" }` counts as delivered by the run that is still going - the same key means the same closed text (no bot name, no count), the host drops a second firing of the same trigger inside `minIntervalSec: 60` anyway (`topbar_activities.rs` ~851-853), and un-stamping would need a second compare-and-swap across the bot and device keys and could double-alert; `fire` returns `false`, `deliver` reports `"suppressed"`, the state stays as written, and a Task 4 test pins it - cost if wrong: a second failure of the same kind landing while the first alert's firing is still going (about a second) is folded into it; the next failure alerts again.**
21. **Ruling: a `report_issue` step has `countsTowardLimit: false` and `REPORT_ISSUE` joins `SELF_NOTE_TOOLS` - a note is not work: three notes must not use up the default 25-step budget, and a note between two identical polls must not read as progress to the stuck-run detector (`loop.ts:3671` skips that set for exactly such tools); Task 13 has a budget test and a stall test - cost if wrong: a run that reports and then really changes course may be flagged stuck one turn sooner; the cap of 3 bounds it.**
22. **Ruling: `factsOf` ignores report steps completely, `steps` included - the stamp must not change because the agent spoke (spec section 3: there is no self-report signal), and no rule or view in `core/run-health*.ts` reads `facts.steps` - cost if wrong: a stamp's step count is up to 3 lower than the run's step list.**
23. **Ruling: the scope read at run start is time-limited (500 ms, deadline-aware, like the stamp read) and falls back to "off" on a timeout, an abort, a throw or an unknown value - run-health code never delays a run, and the read happens on every run - cost if wrong: on a slow store a run does not offer `report_issue`; the next run asks again.**
24. **Ruling: `isTrackedToolId` stays a shape check; stage 3 left open that a model-invented name of a declared shape can become an `errorsByTool` key - spec section 3's rule is "tool ids of a declared shape only"; a true allow-list needs the declared action set, which `factsOf` (pure, from Run and Step only) cannot see, and an unresolved model name enters `Step.action` as `virtualActionId(name)` (`loop.ts` ~3438); the exposure is bounded (shape-limited, 8 keys, 106 characters, never a note) and stage 4 adds nothing to it: `report_issue` is deliberately not a tracked id (report steps are excluded from `factsOf`, and `isTrackedToolId("report_issue")` is false, pinned in Task 11, so it would read as "unknown" if it ever reached `toolName`) - cost if wrong: up to four short words of model text can be the key of one `errorsByTool` entry in a sealed stamp; the fix (a flag on the step where `loop.ts` ~3438 builds it for a call nothing resolved, and "unknown" for flagged steps) is for a stage that touches stamps again.**
25. **Ruling: runs from before a bot's first save are attributed to v1 in the version strip by matching their `instrHash` to the hash of v1's instructions (Task 8) - stage 3's final review marked "no v1 row" for the owner and called the first-change comparison the feature's target case; stamps made once history exists already carry `botVersionAt`, so only hash-only stamps are matched this way, and nothing else changes - cost if wrong: a pre-history run whose instructions equal v1's counts under v1, which is correct by construction; a 32-bit hash collision would misplace one run in a descriptive count.**
26. **Ruling: review coverage - the last review finding says Tasks 5-10 and 15-18 were not independently checked. In this revision I re-checked against the code: the anchors of Tasks 6, 7, 9 and 10 (`clearRunHealth` at `run-health-store.ts:335`; `removeRunHealth` at `store.ts` ~2050, called at ~2040 with `bot:<id>`; `boundedLook` at `worker.ts` ~1456 and the view's `failed` map at `controllerHealth.ts:43`; "Circuit open" at `recipes/src/core.ts:1111`), and in full the claims of Tasks 3, 4, 8, 11, 13, 15 and 18 the findings named. I did not re-verify the test internals of Tasks 5, 6, 7, 9, 10, 16 and 17 line by line, the catalog restore script's run, or the `proactive.rs` gate beyond what Task 3's twin test proves - those get the second review pass before building - cost if wrong: a defect found at build time.**

## Deferred

Each is named, with why, so nothing assigned to stage 4 is dropped silently.

- **Alerts on by default** - needs a release of real data first (spec section 12); stays off.
- **A real-host check of do-not-disturb and of the declared activity**, and of the native banner's neutral line - needs a running host; recorded as **Not run** (only the TS twin of the host engine ran).
- **A bot name or a count in the alert text** - needs a host change (CR RH4).
- **A bot-health flag in the sidebar** - shell lane (CR RH5; spec call 10).
- **Dashboard "Needs you" reading Issues** - RH2, unchanged.
- **Homepage cards** (`tools/site-web`: its check already fails at HEAD, the agent card shows a stale version) - the integrator's rebuild at merge.
- **`apps/teamboard/src/bots.ts:41` "unavailable (circuit open)"** - another app's lane and not named in the carry-ins; one string to align later.
- **Research section 5.3 extras not in spec section 7:** an automatic report backstop when a run fails, a ledger filter or badge for reports, Test Bench `expect.noReports`, reports as a signal or an Issue source.
- **Stage 3 leftovers not in (a)-(i):** the "no v1 row" item is fixed in Task 8 (Ruling 25); `isTrackedToolId` accepting a model-invented name of a declared shape is kept, with its reason and cost (Ruling 24); `rowStampText` rebuilds `numberedVersions` per row (nit: a short sort per row, the strip shows at most a few rows, not a defect).
- **Stages 5, 6, 6b, 7a-7c, 8** - not planned here.
