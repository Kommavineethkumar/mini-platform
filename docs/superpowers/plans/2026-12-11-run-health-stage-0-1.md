# Run Health (Stages 0-1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every settled Agent run (bot or chat) gets a small, text-free stamp, deterministic rule signals and grouped Issues, readable through a read-only printout, with no UI.

**Architecture:** One pure function `factsOf(run, conversation)` turns a run into a stamp. Settle (a guarded call in `runTurn`), backfill (a sweep for thrown or directly saved runs) and the printout all use it, keyed by run id, so writing twice gives the same record. Rules read a ~1000-row recent ring per subject. An Issue book (cap 200) groups repeats by a closed-value fingerprint. Storage is the sealed host KV under two new prefixes that the manifest declares for 30-day retention.

**Tech Stack:** TypeScript, Vitest (`FakePlatform`, `MemoryKv`), pnpm workspace package `@mini-app/agent`, Biome lint ratchet, `lint:style`.

**Spec:** `docs/superpowers/specs/2026-12-11-run-health-design.md` (binding for names and decisions; line numbers in it are hints).

## Global Constraints

- Stamp holds counts, enums and ids only. Never free text (no prompt, answer, error message, tool input or output). Size ≤ ~1-2 KiB.
- Recent ring: ~1000 rows total (`RING_MAX = 1000`). Issue cap: 200 (`ISSUE_MAX = 200`).
- Issue fingerprint is built from closed values only: `subject|signal|key`, where key is a tool name or an `ErrorClass`.
- Issue states: `open`, `resolved`, `snoozed`, `muted`, `ignored`.
- An Issue opens when a soft `bad` signal hits in 2 of the scope's last 5 runs. It opens at once for `broken_tool_across_runs` or a circuit opening.
- Auto-resolve after 5 clean runs in scope. A recurrence reopens it marked `cameBack`.
- Call 20: open Issues with no new run for 30 days auto-resolve as `aged_out`. Resolved, muted, snoozed and ignored Issues are dropped 30 days after last seen.
- Retention: 30 days, class `transcripts`, prefixes `runstamp:` and `rh:`. Subject key is `bot:<botId>` or `chats`.
- Signal levels are `bad` or `info`. Never signals: stopped by the person, waiting for approval or a question, interrupted. Dropped as too noisy: `user_rephrased`, `compaction_churn`, `approval_denied`.
- Rule floors: `broken_tool_across_runs` = same tool errored in 3 of the last 5 runs in scope. `repeated_tool_error` = ≥3 error steps for one tool in a run. `retry_storm` = `attempts` ≥3. `cost_spike` = ≥5 earlier runs in scope, cost ≥3× median and ≥$0.02 (info). `slow_run` = ≥5 earlier runs, duration ≥3× median and ≥60 s (info). `unknown_outcome` = info, shown as "outcome unknown", never "failed". `empty_answer` = done with no final text, no tools, no change set (bad). `finished_clean` is the denominator (no level).
- Printout gate: a rule that fires on more than a handful of the last ~200 clean-looking runs is retuned or dropped before stage 2.
- Run text goes only to the person's own configured model, never to the portal. Stage 1 sends nothing anywhere.
- When the store is locked, compute and send nothing. A run never changes because of health: every health call is in its own try/catch.
- Gates: `pnpm --filter @mini-app/agent typecheck`, `pnpm --filter @mini-app/agent test`, `pnpm lint` (`--update` only if a count fell), `pnpm lint:style` (zero budget for new files). Never `--workspace` before the full gate.
- Copy: stage 1 has no UI. Any future copy goes in a new pure module, not in `ui/copy.ts`. App and portal copy say "D-new", never the D-number.
- Owner decision 8: the executing agent may run git and make commits itself, including separate Step 0 commits. This overrides `docs/AGENTS.md:29` and the spec's "builders do not commit".
- Commits stage explicit paths only. Never `git add -A` or `git add .`.

### Standing rules for every phase (stated once)

- **Phase cap:** each phase touches at most 5 files (new or changed, tests included). Every phase ends with verification and then STOPS for the owner's explicit approval before the next phase.
- **Step 0 rule:** a separate cleanup commit before any structural refactor of a file over 300 lines. Under spec call 19, Step 0 applies only when a phase restructures the file. This plan edits `loop.ts` (3546 lines) and `worker.ts` (2644 lines) additively (an import, a few lines, one handler), so Step 0 is waived for them. `manifest.json` gets additive entries only.
- **Dirty files:** before editing any file, run `git status --short -- <path>`. If it shows changes, STOP and ask the owner; never commit over their work. At plan time every file this plan edits is clean (`loop.ts`, `worker.ts`, `manifest.json`, `docs/CHANGE_REQUESTS.md`). The dirty files `core/store.ts`, `core/resume.ts`, `ui/controller.ts`, `ui/copy.ts` are NOT edited by this plan.
- **Reference check when a name is added or changed:** search separately (exclude `.claude/worktrees`) for (a) direct calls and references, (b) type-level references, (c) string literals containing the name, (d) dynamic `import(`/`require(`, (e) re-exports and barrel entries, (f) tests and mocks. Use `grep -rn --exclude-dir=node_modules --exclude-dir=.claude '<name>' apps/ crates/ docs/ tools/`, one search per category. Record the counts in the commit body.
- **Verification block (end of every code phase):** run, from the repo root,
  1. `pnpm --filter @mini-app/agent typecheck` → exit 0, no output errors.
  2. `pnpm --filter @mini-app/agent test` → all files pass, 0 failed.
  3. `pnpm lint` → exit 0 with no count above `tools/lint-baseline.json`. If a count fell, run `pnpm lint --update` and commit `tools/lint-baseline.json` as its own commit (this adds a file to that phase's count).
  4. `pnpm lint:style` → exit 0.
  Fix every error. Passing means zero errors, not "fewer".

## Review Focus

Five failure modes. Each has a test in the named task.

1. **Same run settled twice** → one identical stamp, one ring row, Issue counts not doubled. Test: Task 5 `stamping the same run twice leaves one stamp and one ring row`, Task 4 `re-applying the same stamp does not double count`.
2. **A run that throws before settle** → no stamp from settle (and the run's outcome is unchanged); backfill later stamps it with `backfilled: true`. Test: Task 5 `backfill stamps a run saved without settle`, Task 6 `a throwing dispatch gets no stamp at settle`.
3. **A conversation deleted mid-stamp** → no stamp written, no throw. Test: Task 5 `skips a conversation deleted before the write`.
4. **A store without atomic update, or a locked/throwing KV** → the run finishes exactly as before; no throw reaches the caller. Test: Task 5 `store without compareExchange fails closed`, Task 6 `a throwing KV does not change the run outcome`.
5. **A run record missing newer fields** (no `cost`, `attempts`, `steps`, `changeSet`) → a stamp with the affected rule dropped, not a crash. Test: Task 2 `a bare run record yields a stamp without crashing`.

## File Structure

| File | Action | Responsibility |
|---|---|---|
| `docs/CHANGE_REQUESTS.md` | Modify (append section) | Stage 0 rows RH1-RH3. |
| `docs/superpowers/plans/2026-12-11-run-health-baseline.md` | Create | Recorded typecheck/test/lint/lint:style baseline on the dirty tree. |
| `apps/agent/src/core/run-health.ts` | Create | Types, `THRESHOLDS`, constants, pure `factsOf`. |
| `apps/agent/src/core/run-health-rules.ts` | Create | Pure rule evaluation `evaluateRules`. |
| `apps/agent/test/run-health-facts.test.ts` | Create | Tests for `factsOf` and every rule. |
| `apps/agent/src/core/run-health-issues.ts` | Create | Pure Issue engine: `applyStamp`, `ageBook`. |
| `apps/agent/test/run-health-issues.test.ts` | Create | Issue engine tests. |
| `apps/agent/src/core/run-health-store.ts` | Create | KV keys, `stampRun`, `backfillStamps`, `readRing`, `readIssues`. |
| `apps/agent/test/run-health-store.test.ts` | Create | Store, idempotency, deletion, atomic, backfill tests. |
| `apps/agent/src/core/loop.ts` | Modify (~486, +10 lines, +1 import) | Guarded stamp call after `onSettled`. |
| `apps/agent/manifest.json` | Modify | `retention` entries (phase 4), `agent.health.printout.v1` action (phase 5). |
| `apps/agent/test/run-health-settle.test.ts` | Create | Settle wiring and skip-condition tests. |
| `apps/agent/src/core/run-health-printout.ts` | Create | `buildPrintout`, closed-vocabulary printout shape. |
| `apps/agent/src/worker.ts` | Modify (~2558 area, +12 lines) | Read-only action `agent.health.printout.v1`. |
| `apps/agent/test/run-health-printout.test.ts` | Create | Printout and manifest/handler agreement tests. |

---

# Phase 0: Decisions, docs and baseline (2 files)

### Task 1: File change requests and record the baseline

**Files:**
- Modify: `docs/CHANGE_REQUESTS.md` (append a new section at the end of the file)
- Create: `docs/superpowers/plans/2026-12-11-run-health-baseline.md`

**Interfaces:**
- Consumes: spec section 13 text (spec lines 232-240) and the spec's stage 0 list.
- Produces: rows `RH1`, `RH2`, `RH3` for the integrator; the baseline file that later phases compare against.

- [ ] **Step 1: Read the current files.** Run `git status --short -- docs/CHANGE_REQUESTS.md` (expect no output; if it prints, STOP and ask). Read the last 30 lines of `docs/CHANGE_REQUESTS.md`. The file ends with bullet continuation lines, so the new section goes after them under its own heading.

- [ ] **Step 2: Capture the baseline.** The tree is dirty (the owner's work), so counts can differ from `tools/lint-baseline.json`. Run each command and record exit code and the summary line:
  - `pnpm --filter @mini-app/agent typecheck`
  - `pnpm --filter @mini-app/agent test`
  - `pnpm lint:biome` (fast; Clippy is skipped) and then `pnpm lint`
  - `pnpm lint:style`
  - `git status --short | wc -l`
  Expected from `tools/lint-baseline.json` at plan time: noUnusedVariables 36, noUnusedImports 47, noUnusedFunctionParameters 21, noUnusedPrivateClassMembers 2. If a command already fails before any change, record it as "pre-existing" with the first failing line. Do not fix the owner's failures; list them.

- [ ] **Step 3: Write the baseline file** with these headings: `## Date and tree state` (date, `git rev-parse --short HEAD`, dirty-file count), `## Commands and results` (one row per command: command, exit code, summary), `## Pre-existing failures`, `## Lint counts` (the four counts above versus observed). No code.

- [ ] **Step 4: Append to `docs/CHANGE_REQUESTS.md`:**

```markdown

## Run health (2026-12-11)

Spec: `docs/superpowers/specs/2026-12-11-run-health-design.md`.

| # | From | Needs | Status |
|---|---|---|---|
| RH1 | agent-app | Integrator: record the spec's section 13 text (spec lines 232-240) in `docs/DECISIONS.md` as the next D-number (written "D-new" in app and portal copy). It sets the run-health data boundary: stamps are counts, enums and ids only, device-local and sealed; nothing reaches the portal before stage 8. | open |
| RH2 | agent-app | Dashboard: the "Needs you" source (`apps/dashboard/src/core/needs.ts`) reads run status only. Later stages want it to also read open Issues. No change needed for stage 1. | open |
| RH3 | agent-app | Host routing: a `task` field for background model calls (`ROUTING_TASKS` / `CompleteRequest`) so the cheap judged-signal model can be chosen. Needed from stage 5; not stage 1. | open |
```

- [ ] **Step 5: Ask the owner to approve D-new.** This is a message, not a file edit: put into the phase report "RH1 needs the integrator; the D-new wording is spec lines 232-240. Do you approve it as written?"

- [ ] **Step 6: Commit** (explicit paths):

```bash
git add docs/CHANGE_REQUESTS.md docs/superpowers/plans/2026-12-11-run-health-baseline.md
git commit -m "docs(run-health): file stage 0 change requests and record baseline"
```

**Phase 0 verification:** `git show --stat HEAD` lists exactly the two files. No code changed, so typecheck/test/lint are unchanged from the baseline file. **STOP. Wait for the owner's explicit approval before Phase 1.**

---

# Phase 1: Stamp facts and rules (3 files, no storage)

### Task 2: Types, thresholds and `factsOf`

**Files:**
- Create: `apps/agent/src/core/run-health.ts` (~170 lines)
- Test: `apps/agent/test/run-health-facts.test.ts` (new; ~220 lines across Tasks 2-3)

**Interfaces:**
- Consumes: `Run`, `Step`, `Conversation`, `RunStatus`, `ErrorClass` from `./types` (`Run` has `steps`, `attempts?`, `cost?`, `changeSet?`, `segments`, `status`, `reason?`, `startedAt`, `endedAt?`; `Conversation.bot?`, `Conversation.botHealth?`). `Cost = {usd:number; unpriced:boolean}` from `./pricing`.
- Produces (exact, in `run-health.ts`):

```ts
export type SignalId =
  | "run_failed" | "stopped_by_limit" | "empty_answer" | "repeated_tool_error" | "retry_storm"
  | "high_tool_error_rate" | "no_progress_loop" | "circuit_opened" | "undelivered_handoff"
  | "unknown_outcome" | "cost_spike" | "slow_run" | "broken_tool_across_runs" | "finished_clean";
export type SignalLevel = "bad" | "info";
export interface RuleHit { id: SignalId; level: SignalLevel | null; key?: string }
export interface RunFacts {
  v: 1; runId: string; conversationId: string; subject: string;
  status: RunStatus; reason?: string; startedAt: number; endedAt?: number; durationMs?: number;
  steps: number; toolSteps: number; toolErrors: number;
  errorsByTool: Record<string, number>;      // tool name -> error steps, top 8, name ≤ 64 chars
  loopTool?: string;                          // tool in a no-progress loop
  attempts: number; errorClass?: ErrorClass;  // class of the last failed attempt
  costUsd?: number; costEstimated?: boolean;
  hasFinalText: boolean; hasChangeSet: boolean;
  circuitOpened: boolean; handoffFailed: boolean;
  origin: "ui" | "worker";
}
export interface RunStamp extends RunFacts { signals: RuleHit[]; backfilled?: true }
export const STOPPED_BY_LIMIT_REASONS: readonly string[];
export const THRESHOLDS: {
  repeatedToolError: 3; retryStorm: 3; brokenToolRuns: 3; brokenToolWindow: 5;
  baselineRuns: 5; costMultiple: 3; costFloorUsd: 0.02; slowMultiple: 3; slowFloorMs: 60_000;
  loopRepeats: 3; errorRateMinTools: 5; errorRate: 0.5; issueOpenOf: 2; issueWindow: 5;
  autoResolveClean: 5; ageDays: 30; ringMax: 1000; issueMax: 200;
};
export function subjectOf(conversation: Conversation): string;
export function factsOf(run: Run, conversation: Conversation | undefined): RunFacts;
```

`THRESHOLDS.loopRepeats`, `errorRateMinTools` and `errorRate` are this plan's choices (the spec leaves `no_progress_loop` and `high_tool_error_rate` floors to the builder); they are tuned on the printout in Phase 5.

- [ ] **Step 1: Write the failing tests** in `apps/agent/test/run-health-facts.test.ts`. A local builder keeps tests short:

```ts
import { describe, expect, it } from "vitest";
import { THRESHOLDS, factsOf, subjectOf } from "../src/core/run-health";
import type { Conversation, Run, Step } from "../src/core/types";

const conv = (o: Partial<Conversation> = {}) => ({ id: "c1", bot: false, ...o }) as unknown as Conversation;
const step = (o: Partial<Step> = {}) => ({ kind: "tool", action: "files.read", title: "t", status: "ok", startedAt: 1, ...o }) as unknown as Step;
const run = (o: Partial<Run> = {}) => ({ id: "r1", conversationId: "c1", title: "t", prompt: "SECRET PROMPT", status: "done", startedAt: 1000, endedAt: 4000, steps: [], segments: [{ type: "text", text: "SECRET ANSWER" }], tokens: { input: 1, output: 1 }, origin: "ui", ...o }) as unknown as Run;

describe("factsOf", () => {
  it("is pure and idempotent", () => {
    const r = run({ steps: [step({ status: "error" })] });
    expect(factsOf(r, conv())).toEqual(factsOf(r, conv()));
  });
  it("keys a bot by id and chats together", () => {
    expect(subjectOf(conv({ id: "b9", bot: true }))).toBe("bot:b9");
    expect(subjectOf(conv({ bot: false }))).toBe("chats");
  });
  it("holds counts, enums and ids only: no prompt, answer or error text", () => {
    const f = factsOf(run({ error: "SECRET ERR", steps: [step({ status: "error", error: "SECRET STEP ERR", input: { q: "SECRET IN" } })] }), conv());
    expect(JSON.stringify(f)).not.toMatch(/SECRET/);
    expect(JSON.stringify(f).length).toBeLessThan(1024);
  });
  it("counts tool steps and errors per tool, ignoring model and agent steps", () => {
    const f = factsOf(run({ steps: [step({ status: "error" }), step({ status: "error" }), step({ action: "web.fetch", status: "error" }), step({ kind: "model", action: undefined, status: "error" }), step()] }), conv());
    expect(f).toMatchObject({ steps: 5, toolSteps: 4, toolErrors: 3, errorsByTool: { "files.read": 2, "web.fetch": 1 } });
  });
  it("derives duration, cost, attempts and final text", () => {
    const f = factsOf(run({ cost: { usd: 0.5, unpriced: true }, attempts: [{ attempt: 1, startedAt: 1, errorClass: "rate_limit" }, { attempt: 2, startedAt: 2 }] } as Partial<Run>), conv());
    expect(f).toMatchObject({ durationMs: 3000, costUsd: 0.5, costEstimated: true, attempts: 2, hasFinalText: true });
    expect(f.errorClass).toBeUndefined();
  });
  it("reports the error class of the last failed attempt", () => {
    const f = factsOf(run({ attempts: [{ attempt: 1, startedAt: 1, errorClass: "auth" }] } as Partial<Run>), conv());
    expect(f.errorClass).toBe("auth");
  });
  it("detects a no-progress loop: same action, input and output three times in a row", () => {
    const s = step({ input: { a: 1 }, output: "x" });
    expect(factsOf(run({ steps: [s, s, s] }), conv()).loopTool).toBe("files.read");
    expect(factsOf(run({ steps: [s, s] }), conv()).loopTool).toBeUndefined();
  });
  it("marks a failed handoff and a circuit that opened during the run", () => {
    const f = factsOf(run({ startedAt: 1000, steps: [step({ virtual: "handoff", status: "error" })] }), conv({ bot: true, botHealth: { circuitOpen: true, circuitOpenedAt: 2000 } } as Partial<Conversation>));
    expect(f).toMatchObject({ handoffFailed: true, circuitOpened: true });
    const old = factsOf(run({ startedAt: 1000 }), conv({ bot: true, botHealth: { circuitOpen: true, circuitOpenedAt: 500 } } as Partial<Conversation>));
    expect(old.circuitOpened).toBe(false);
  });
  it("a bare run record yields facts without crashing", () => {
    const bare = { id: "r2", conversationId: "c1", status: "done", startedAt: 5 } as unknown as Run;
    const f = factsOf(bare, undefined);
    expect(f).toMatchObject({ steps: 0, toolSteps: 0, attempts: 0, hasFinalText: false, hasChangeSet: false, subject: "chats" });
    expect(f.costUsd).toBeUndefined();
    expect(f.durationMs).toBeUndefined();
  });
  it("exposes the spec floors", () => {
    expect(THRESHOLDS).toMatchObject({ repeatedToolError: 3, retryStorm: 3, brokenToolRuns: 3, brokenToolWindow: 5, baselineRuns: 5, costMultiple: 3, costFloorUsd: 0.02, slowMultiple: 3, slowFloorMs: 60_000, issueOpenOf: 2, issueWindow: 5, autoResolveClean: 5, ageDays: 30, ringMax: 1000, issueMax: 200 });
  });
});
```

- [ ] **Step 2: Run to see it fail.** `pnpm --filter @mini-app/agent exec vitest run test/run-health-facts.test.ts` → expected: FAIL, "Failed to resolve import ../src/core/run-health".

- [ ] **Step 3: Implement `run-health.ts`.** Exports exactly the interfaces above. Rules the tests pin:
  - `subjectOf`: `conversation.bot ? \`bot:${conversation.id}\` : "chats"`. A missing conversation gives `"chats"`.
  - `STOPPED_BY_LIMIT_REASONS = ["max_steps","cost_budget","max_cost","output_limit","budget","max_tokens","max_minutes","max_continuations"]` (confirmed from `finish(...)` reasons in `loop.ts`). `stopped` by the person, `stalled`, `refusal`, `no_progress` are NOT in it.
  - `factsOf` reads every optional field defensively (`run.steps ?? []`, `run.attempts ?? []`, `run.cost?.usd`). `costEstimated = run.cost?.unpriced`. `durationMs = endedAt - startedAt` only when both are numbers and ≥0. `hasFinalText` = some `segments` entry `type === "text"` with a non-blank `text`. `hasChangeSet = run.changeSet !== undefined`. `toolSteps` counts `kind === "tool"`. `errorsByTool` counts `status === "error"` tool steps by `action` (fallback `title` sliced to 64), keeps the 8 highest. `errorClass` = the `errorClass` of the last element of `attempts` that has one. `circuitOpened = conversation?.botHealth?.circuitOpen === true && (circuitOpenedAt ?? 0) >= run.startedAt`. `handoffFailed` = any step with `virtual === "handoff"` and `status === "error"` (inferred shape; Phase 1 verification checks it against `virtual.ts`).
  - `loopTool`: the action of the first run of `THRESHOLDS.loopRepeats` consecutive tool steps with equal action, `JSON.stringify(input)` and `JSON.stringify(output)` (computed in memory; never stored).
  - Do not import from `store.ts`.

- [ ] **Step 4: Run to pass.** Same command → expected: PASS, 10 tests.

- [ ] **Step 5: Commit.**

```bash
git add apps/agent/src/core/run-health.ts apps/agent/test/run-health-facts.test.ts
git commit -m "feat(agent): run-health stamp facts (pure factsOf)"
```

### Task 3: Rule evaluation

**Files:**
- Create: `apps/agent/src/core/run-health-rules.ts` (~110 lines)
- Test: `apps/agent/test/run-health-facts.test.ts` (append a second `describe("evaluateRules")`)

**Interfaces:**
- Consumes: `RunFacts`, `RuleHit`, `THRESHOLDS`, `STOPPED_BY_LIMIT_REASONS` from `./run-health`.
- Produces:

```ts
export interface RingRow { runId: string; subject: string; startedAt: number; status: RunStatus; durationMs?: number; costUsd?: number; hits: Array<{ id: SignalId; key?: string }> }
export function evaluateRules(facts: RunFacts, earlier: RingRow[]): RuleHit[];
```

`earlier` is the same subject's rows with `startedAt < facts.startedAt`, newest last, never including the run itself, so re-evaluation of the same run gives the same answer.

- [ ] **Step 1: Write the failing tests** (append). Helper `f(o)` builds a `RunFacts` with defaults `{v:1, runId:"r", conversationId:"c1", subject:"chats", status:"done", startedAt:1000, steps:0, toolSteps:0, toolErrors:0, errorsByTool:{}, attempts:0, hasFinalText:true, hasChangeSet:false, circuitOpened:false, handoffFailed:false, origin:"ui"}`; `row(i,o)` builds a `RingRow` with `startedAt: i`, `status:"done"`, `hits:[]`. Cases, each asserting `evaluateRules(...)` with `toContainEqual` / `not.toContainEqual`:
  - `run_failed`: status `"error"` with `errorClass: "auth"` → `{id:"run_failed", level:"bad", key:"auth"}`; with no errorClass → key `"unknown"`.
  - `stopped_by_limit`: status `"stopped"`, reason `"max_steps"` → `bad`; reason `"stopped"` (by the person) → no signal at all (assert the result equals `[]`); reason `"stalled"` → `[]`.
  - Never signals: statuses `"waiting"` and `"interrupted"` → `[]` (assert equals `[]`; no `finished_clean`).
  - `empty_answer`: done, `hasFinalText:false, toolSteps:0, hasChangeSet:false` → `bad`; with `toolSteps:1` → absent.
  - `repeated_tool_error`: `errorsByTool:{"web.fetch":3}` → `{bad, key:"web.fetch"}`; `2` → absent.
  - `retry_storm`: `attempts:3` → bad; `2` → absent.
  - `high_tool_error_rate`: `toolSteps:5, toolErrors:3` → bad; `toolSteps:4, toolErrors:4` → absent (below min tools).
  - `no_progress_loop`: `loopTool:"files.read"` → `{bad, key:"files.read"}`.
  - `circuit_opened`: `circuitOpened:true` → bad. `undelivered_handoff`: `handoffFailed:true` → bad.
  - `unknown_outcome`: status `"running"` (a stale run found by backfill) → `{id:"unknown_outcome", level:"info"}`.
  - `broken_tool_across_runs`: current errors `files.read`, and 2 of the last 4 `earlier` rows have hit `{id:"repeated_tool_error", key:"files.read"}` or errored on it → `{bad, key:"files.read"}`; with only 1 earlier row → absent. Count earlier rows with any hit whose `key === tool` and id in `repeated_tool_error|broken_tool_across_runs`, plus the current run if `errorsByTool[tool] >= 1`. Window is the last 4 earlier rows plus the current one (= 5 runs).
  - `cost_spike`: 5 earlier rows with `costUsd: 0.01`, current `costUsd: 0.05` → `{id:"cost_spike", level:"info"}`; with only 4 earlier rows → absent; current `0.015` (below the $0.02 floor though 3× ... 1.5×) → absent; current `0.03` against median 0.01 → present (3×, ≥ $0.02).
  - `slow_run`: 5 earlier rows `durationMs: 20_000`, current `60_000` → present; current `59_000` → absent; earlier median `5_000`, current `20_000` → absent (below 60 s floor).
  - `finished_clean`: done with no hits → `[{id:"finished_clean", level:null}]`. A done run with an info hit only (`cost_spike`) still gets `finished_clean`; a done run with any `bad` hit does not.
  - Missing fields: `costUsd` undefined → no `cost_spike`, no throw; earlier rows lacking `costUsd`/`durationMs` are skipped when computing the median.

- [ ] **Step 2: Run to see it fail.** `pnpm --filter @mini-app/agent exec vitest run test/run-health-facts.test.ts` → FAIL, "Failed to resolve import ../src/core/run-health-rules".

- [ ] **Step 3: Implement `evaluateRules`.** Pinned behaviour (all values from `THRESHOLDS`):
  - Early return `[]` when status is `"waiting"` or `"interrupted"`. Status `"stopped"` yields only `stopped_by_limit` when `reason` is in `STOPPED_BY_LIMIT_REASONS`, otherwise `[]`.
  - Status `"running"` → `unknown_outcome` (info) only.
  - Status `"error"` → `run_failed` (bad, key `errorClass ?? "unknown"`) plus the per-run rules below. Status `"done"` runs all per-run rules.
  - Median helper: sort ascending, middle element (average of the two middle for even length). Only rows with a finite value count; require `≥ THRESHOLDS.baselineRuns` such rows.
  - Output order is the declaration order of `SignalId`, so results are deterministic. De-duplicate by `id + key`.
  - `finished_clean` only for status `"done"` with no `bad` hit.

- [ ] **Step 4: Run to pass.** Same command → expected: PASS (all Task 2 and Task 3 tests).

- [ ] **Step 5: Verify the inferred handoff shape.** `grep -n "handoff" apps/agent/src/core/virtual.ts apps/agent/src/core/types.ts | head`. Expected: a step with `virtual: "handoff"` exists and can carry `status: "error"`. If not, change `handoffFailed` in `factsOf` to what the code really marks and update the test; state the change in the commit body.

- [ ] **Step 6: Commit.**

```bash
git add apps/agent/src/core/run-health-rules.ts apps/agent/test/run-health-facts.test.ts
git commit -m "feat(agent): run-health rule signals with the spec floors"
```

**Phase 1 verification:** run the standing Verification block. Also run the reference check for `RunFacts`, `RunStamp`, `RuleHit`, `RingRow`, `SignalId`, `factsOf`, `evaluateRules`, `THRESHOLDS`; new names, so expect only the 3 new files plus tests. Files touched: `run-health.ts`, `run-health-rules.ts`, `run-health-facts.test.ts` (3). **STOP. Wait for the owner's explicit approval before Phase 2.**

---

# Phase 2: Issues engine (2 files, pure)

### Task 4: The Issue book

**Files:**
- Create: `apps/agent/src/core/run-health-issues.ts` (~150 lines)
- Test: `apps/agent/test/run-health-issues.test.ts` (new)

**Interfaces:**
- Consumes: `RingRow` from `./run-health-rules`; `RunStamp`, `THRESHOLDS` from `./run-health`.
- Produces:

```ts
export type IssueState = "open" | "resolved" | "snoozed" | "muted" | "ignored";
export interface Issue {
  fp: string;                       // `${subject}|${signal}|${key ?? ""}`
  subject: string; signal: SignalId; key?: string;
  state: IssueState; openedAt: number; lastSeenAt: number; count: number;
  cameBack?: true; resolvedReason?: "clean" | "aged_out";
  runIds: string[];                 // last ≤5 run ids that hit it, newest last
  cleanSince: number;               // consecutive clean runs in scope since last hit
  snoozedUntil?: number;
}
export interface IssueBook { v: 1; issues: Issue[] }
export const emptyBook: () => IssueBook;
export function fingerprint(subject: string, signal: SignalId, key?: string): string;
export function applyStamp(book: IssueBook, stamp: RunStamp, scope: RingRow[], now: number): IssueBook;
export function ageBook(book: IssueBook, now: number): IssueBook;
```

`scope` is the subject's ring rows including the stamped run's own row, oldest first. Functions are pure: they return a new book.

- [ ] **Step 1: Write the failing tests.** Helpers: `stampOf(o)` (a `RunStamp` with `signals`), `rows(...)` building `RingRow[]`. Cases:
  - `opens at the second bad hit in the last five runs`: two runs each with `repeated_tool_error`/`web.fetch` in scope of 2 → after the 1st `applyStamp` there is no Issue; after the 2nd there is one `open` Issue with `count: 2` and `fp: "bot:b1|repeated_tool_error|web.fetch"`.
  - `does not open when the two hits are more than five runs apart`: hits at scope positions 1 and 7 → no Issue.
  - `opens at once for broken_tool_across_runs` (one run).
  - `opens at once for circuit_opened`.
  - `info signals never open an Issue` (`cost_spike` ×3 → empty book).
  - `re-applying the same stamp does not double count`: apply the same stamp twice → `count` and `runIds` unchanged (Review Focus 1).
  - `auto-resolves after five clean runs`: open Issue, then five stamps with `finished_clean` only → `state: "resolved"`, `resolvedReason: "clean"`; four clean runs leave it `open`.
  - `a recurrence reopens it marked cameBack`: after resolving, one new bad hit (immediate-open kinds) or a second hit in window → `open`, `cameBack: true`.
  - `muted, ignored and snoozed Issues are never reopened or changed by hits` (state stays; `count` and `lastSeenAt` still update); `snoozed` returns to `open` only when `now > snoozedUntil` AND a new hit arrives.
  - `ageBook`: open Issue with `lastSeenAt` 31 days before `now` → `resolved`, `resolvedReason: "aged_out"`; 29 days → unchanged; resolved/muted/snoozed/ignored with `lastSeenAt` 31 days old → removed.
  - `caps the book at 200 Issues`: 201 distinct fingerprints → length 200, oldest `lastSeenAt` among non-open states dropped first, open Issues last.
  - `a run with no signals (waiting, stopped by person) changes nothing and counts neither as clean nor as a hit`.

- [ ] **Step 2: Run to see it fail.** `pnpm --filter @mini-app/agent exec vitest run test/run-health-issues.test.ts` → FAIL, import not found.

- [ ] **Step 3: Implement.** Pinned algorithm (the tests do not fully determine the window logic):
  - For each `bad` hit in `stamp.signals`, `fp = fingerprint(stamp.subject, hit.id, hit.key)`. `windowHits = ` number of rows among the last `THRESHOLDS.issueWindow` rows of `scope` whose `hits` contain the same `id` and `key`. Open when `windowHits >= THRESHOLDS.issueOpenOf`, or when `hit.id` is `broken_tool_across_runs` or `circuit_opened`.
  - If the Issue exists and `stamp.runId` is already in `runIds`, do nothing for that hit (idempotence). Otherwise push the run id (keep 5), `count += 1`, `lastSeenAt = stamp.startedAt`, `cleanSince = 0`.
  - A new hit on a `resolved` Issue sets `state: "open"`, `cameBack: true`, clears `resolvedReason`.
  - A stamp counts as clean when it has `finished_clean`. For each `open` Issue of the same subject without a hit in this stamp, and when `stamp.runId` is not already counted, `cleanSince += 1`; at `THRESHOLDS.autoResolveClean` set `state: "resolved"`, `resolvedReason: "clean"`. Track counted ids by comparing against `scope`: set `cleanSince` to the number of trailing scope rows (newest first) that are `finished_clean`-only and newer than `lastSeenAt`, capped at 5. This recomputation (not an increment) is what makes double-apply safe.
  - Stamps with no `bad`/`finished_clean` outcome (waiting, interrupted, stopped by person, running) skip both paths.
  - Cap: when over `THRESHOLDS.issueMax`, drop by ascending priority (non-open states by `lastSeenAt` first, then open by `lastSeenAt`).

- [ ] **Step 4: Run to pass.** Same command → PASS.

- [ ] **Step 5: Commit.**

```bash
git add apps/agent/src/core/run-health-issues.ts apps/agent/test/run-health-issues.test.ts
git commit -m "feat(agent): run-health Issue engine (open, resolve, age, cap)"
```

**Phase 2 verification:** standing Verification block, plus the reference check for `Issue`, `IssueBook`, `IssueState`, `applyStamp`, `ageBook`, `fingerprint`, `emptyBook`. One name risk: the `Issue` type name. Search `grep -rn "interface Issue\b\|type Issue\b" apps/agent/src` and confirm no clash; if one exists, rename ours to `HealthIssue` everywhere in this plan's files before committing. Files touched: 2. **STOP. Wait for the owner's explicit approval before Phase 3.**

---

# Phase 3: Stamp store, ring and backfill (2 files)

### Task 5: Keys, stamping and the ring

**Files:**
- Create: `apps/agent/src/core/run-health-store.ts` (~210 lines)
- Test: `apps/agent/test/run-health-store.test.ts` (new)

**Interfaces:**
- Consumes: `KvStore`, `updateKv`, `updateKvAtomic`, `AgentStore` (`getConversation(id)`, `isDeleted(id)`, `listRuns()`, `getRun(id)`) from `./store`; `factsOf`, `evaluateRules`, `applyStamp`, `ageBook`, `emptyBook`, `THRESHOLDS`. `core/store.ts` is dirty and is NOT edited; the key builders live in this new file (the same pattern as `bot-ledger.ts`).
- Produces:

```ts
export const runStampKey = (runId: string) => `runstamp:${runId}`;
export const RING_KEY = "rh:ring";
export const ISSUES_KEY = "rh:issues";
export interface Ring { v: 1; rows: RingRow[] }
export type StampOutcome = "stamped" | "skipped_deleted" | "failed";
export async function stampRun(store: AgentStore, kv: KvStore, run: Run, opts?: { backfilled?: boolean; now?: () => number }): Promise<StampOutcome>;
export async function readRing(kv: KvStore): Promise<Ring>;
export async function readIssues(kv: KvStore): Promise<IssueBook>;
export async function backfillStamps(store: AgentStore, kv: KvStore, opts?: { limit?: number; now?: () => number }): Promise<{ stamped: number; skipped: number }>;
```

Behaviour is pinned as follows:
- `stampRun` never throws. Order: (1) `store.getConversation(run.conversationId)`; if undefined or `await store.isDeleted(run.conversationId)` → return `"skipped_deleted"`. (2) `facts = factsOf(run, conv)`. (3) Update the ring with `updateKvAtomic(kv, RING_KEY, …)`: replace the row for `run.id` (by run id), sort by `startedAt`, trim to `THRESHOLDS.ringMax` by dropping the oldest. Rules read `earlier` = the same subject's rows with `startedAt < facts.startedAt`. (4) `signals = evaluateRules(facts, earlier)`; the stamp is `{...facts, signals, ...(backfilled ? {backfilled: true} : {})}`. (5) Write the stamp with `updateKv(kv, runStampKey(run.id), () => stamp)` (overwrite by run id). (6) Update the book with `updateKvAtomic(kv, ISSUES_KEY, b => ageBook(applyStamp(b, stamp, scope, now()), now()))`. (7) Re-check `isDeleted` after the writes; if the chat vanished in between, delete the stamp key with `kv.delete?.(…)` and return `"skipped_deleted"`. Any exception → `"failed"` (including `code: "atomic_unavailable"`, which fails closed: nothing for that step is written).
- The ring row is written in step 3 before the stamp, so the ring row of the run being stamped carries the hits computed in step 4: do step 3 twice-free by computing `signals` from `earlier` read first (read the ring, compute, then write ring row with the hits and the stamp). `readRing` returns `{v:1, rows: []}` for a missing or malformed value.
- `backfillStamps`: `ids = await store.listRuns()`, newest first, up to `limit` (default 200); for each id with no existing `runstamp:` value, `run = await store.getRun(id)`; skip runs with `status` `running` or `waiting` that are younger than 30 s of heartbeat (`getRun` already reports those as live), stamp every other run (including a stale `running` run, which `evaluateRules` marks `unknown_outcome`) with `backfilled: true`. Skip `run.ephemeral`, `run.dryRun`, `run.parentRunId`. Returns counts.

- [ ] **Step 1: Write the failing tests** in `run-health-store.test.ts`. Setup: `const kv = new MemoryKv(); const store = new AgentStore(kv);` with a bot conversation and runs saved via `store.saveConversation(conv)` / `store.saveRun(run)` (use `Parameters` of those methods as seen in `test/bot-fresh.test.ts`, whose `run(id, conversationId, o)` helper shape this file copies). Tests:
  - `stamps a run and writes the stamp, ring row and no free text`: stored value for `runstamp:r1` has `signals` and no prompt text; `readRing(kv).rows` has 1 row.
  - `stamping the same run twice leaves one stamp and one ring row` (Review Focus 1): `stampRun` twice; stamp values deep-equal; ring length 1; Issue book `count` unchanged.
  - `skips a conversation deleted before the write` (Review Focus 3): delete the conversation first (`store.deleteConversation(id)`; confirm the exact method name with `grep -n "deleteConversation\|async isDeleted" apps/agent/src/core/store.ts` before writing the test), expect `"skipped_deleted"` and `kv.data.has("runstamp:r1") === false`.
  - `a conversation deleted between the ring and the stamp write leaves no stamp`: wrap `kv` so the second `get` of the conversation key triggers the deletion (a `MemoryKv` subclass); expect no `runstamp:` key afterwards.
  - `store without compareExchange fails closed` (Review Focus 4): `const plain = { get: kv.get.bind(kv), set: kv.set.bind(kv) }`; `stampRun` resolves `"failed"` (does not throw), no ring and no book written.
  - `a throwing KV does not throw`: every method rejects; `stampRun` resolves `"failed"`.
  - `keeps the ring at 1000 rows, dropping the oldest`: pre-seed `RING_KEY` with 1000 rows, stamp one newer run → 1000 rows, the oldest gone.
  - `backfill stamps a run saved without settle` (Review Focus 2): save a finished run with `saveRun` only, call `backfillStamps` → stamp has `backfilled: true`; second call stamps 0 (already stamped).
  - `backfill skips ephemeral, dry-run and sub-agent runs`.
  - `backfill marks a stale running run as unknown_outcome`: a `running` run whose `resume.heartbeatAt` is 60 s old → stamp signals contain `unknown_outcome`.
  - `a later settle overwrites a backfilled stamp identically` (idempotent record keyed by run id): backfill, then `stampRun` without `backfilled` → one ring row, stamp has no `backfilled` flag.

- [ ] **Step 2: Run to see it fail.** `pnpm --filter @mini-app/agent exec vitest run test/run-health-store.test.ts` → FAIL, import not found.

- [ ] **Step 3: Implement** per the pinned behaviour above. Match on `(e as {code?: string}).code === "atomic_unavailable"` only to classify the failure (the error is thrown, and its factory is not exported from `store.ts`).

- [ ] **Step 4: Run to pass.** Same command → PASS.

- [ ] **Step 5: Verify the sealing claim in code.** Run `sed -n 24,42p crates/mini-store/src/protect.rs` and `sed -n 40,44p crates/mini-caps/src/kv.rs`. Expected: `PLAIN_NAMESPACES` holds only `core:*` names, and the agent namespace is `app:<appId>:<workspace>`, so `runstamp:` and `rh:` values are sealed. Put the two line ranges in the commit body.

- [ ] **Step 6: Commit.**

```bash
git add apps/agent/src/core/run-health-store.ts apps/agent/test/run-health-store.test.ts
git commit -m "feat(agent): run-health store (stamp, ring, Issue book, backfill)"
```

**Phase 3 verification:** standing Verification block; reference check for `stampRun`, `backfillStamps`, `readRing`, `readIssues`, `runStampKey`, `RING_KEY`, `ISSUES_KEY`, `StampOutcome`. Also `grep -rn '"runstamp:\|"rh:' apps/agent/src` shows only `run-health-store.ts` (no key collision with `K` in `store.ts`; run `grep -n "runstamp\|\"rh:" apps/agent/src/core/store.ts` → no output). Files touched: 2. **STOP. Wait for the owner's explicit approval before Phase 4.**

---

# Phase 4: Settle wiring and retention (3 files)

### Task 6: Guarded stamp call in `runTurn`

**Files:**
- Modify: `apps/agent/src/core/loop.ts` (import near the top; `runTurn` at ~471-486)
- Modify: `apps/agent/manifest.json` (add a top-level `retention` key)
- Test: `apps/agent/test/run-health-settle.test.ts` (new)

**Interfaces:**
- Consumes: `stampRun` from `./run-health-store`; `AgentStore` is already imported in `loop.ts` (confirm with `grep -n "AgentStore" apps/agent/src/core/loop.ts | head -3`; if the loop builds its store differently, pass that same store object).
- Produces: after the `onSettled` try/catch inside `if (!input.options.parent)`, in its own try/catch:

```ts
    if (!input.options.ephemeral && !input.options.dryRun && !result.run.ephemeral && !result.run.dryRun) {
      try {
        await stampRun(new AgentStore(p.store), p.store, result.run);
      } catch {
        // run health never changes how the run ended
      }
    }
```

Confirm in Step 1 that `p.store` is the platform's `KvStore` (`FakePlatform.store` is a `MemoryKv`; `worker.ts` uses `createWorkerPlatform(ctx).store`). Sandbox runs (`core/bot-test.ts:205`, `ephemeral: true`) are covered by the `ephemeral` check. Resumed runs reach `runTurn` (`core/resume.ts:226, 370`), so they settle through this call too. A thrown `dispatchTurn` never reaches this code; backfill handles it.

`manifest.json` addition, placed after `settings` and before `roles` (additive):

```json
"retention": [
  { "prefix": "runstamp:", "class": "transcripts", "days": 30 },
  { "prefix": "rh:", "class": "transcripts", "days": 30 }
]
```

- [ ] **Step 1: Confirm names and cleanliness.** `git status --short -- apps/agent/src/core/loop.ts apps/agent/manifest.json` → no output (else STOP and ask). `sed -n 471,486p apps/agent/src/core/loop.ts` matches the shape above. `grep -n "PLATFORM\|store:" apps/agent/src/core/loop.ts | head` to confirm `p.store`. `grep -n "retention" apps/agent/manifest.json` → no output.

- [ ] **Step 2: Write the failing tests** in `run-health-settle.test.ts`, copying the setup of `harness-v2-core.test.ts` ("emits settled and calls onSettled once per top-level turn"): imports `FakePlatform, opts, text, done` from `./fake`, `runTurn` from `../src/core/loop`, `AgentStore` from `../src/core/store`, `readRing`, `runStampKey` from `../src/core/run-health-store`.
  - `stamps a finished chat run at settle`: `p = new FakePlatform({ script: [[text("ok"), done()]] })`; `r = await runTurn(p, { text: "x", options: opts() })`; `expect(await p.store.get(runStampKey(r.run.id)))` is defined and its parsed value has `status: "done"`; `readRing(p.store).rows` has length 1.
  - `a chat is stamped under the chats subject`: stamp `subject === "chats"`.
  - `does not stamp a sub-agent run`: `opts({ parent: ... })` (copy the parent option shape from `test/subagents*.test.ts`; find it with `grep -ln "parent:" apps/agent/test/*.ts | head -3`).
  - `does not stamp an ephemeral run`, `does not stamp a dry run`: `opts({ ephemeral: true })`, `opts({ dryRun: true })` → ring empty and no `runstamp:` key.
  - `a throwing KV does not change the run outcome` (Review Focus 4): subclass `MemoryKv` so `set`/`compareExchange` for keys starting `runstamp:`/`rh:` throw; `runTurn` resolves with `run.status === "done"` and the `settled` event is still emitted once.
  - `a store without compareExchange does not change the run outcome`: same, using a `{get,set}` wrapper (note `AgentStore` itself needs the full `MemoryKv`, so wrap only the handle passed to health by overriding `compareExchange` to `undefined` on a subclass instance).
  - `a throwing dispatch gets no stamp at settle` (Review Focus 2): script entry `() => { throw new Error("boom"); }` with retries exhausted or a non-retriable error; if `runTurn` rejects, assert the rejection is unchanged and `readRing` is empty; if it resolves as an `error` run, assert the stamp has `signals` containing `run_failed`. Pick the branch the code takes (observe it when the failing test first runs) and keep only that assertion pair.
  - `settling twice does not duplicate`: call `stampRun` again for `r.run` → still one ring row.
  - `manifest declares retention for both prefixes`: read `manifest.json` with `readFileSync(new URL("../manifest.json", import.meta.url))`; expect `retention` toEqual the two entries above; every `prefix.length` in 1..100, `retention.length <= 32`.

- [ ] **Step 3: Run to see it fail.** `pnpm --filter @mini-app/agent exec vitest run test/run-health-settle.test.ts` → FAIL: stamp undefined (settle tests) and `retention` undefined (manifest test).

- [ ] **Step 4: Implement** the import, the guarded call, and the manifest key exactly as above.

- [ ] **Step 5: Run to pass.** Same command → PASS. Then the nearby suites that exercise `runTurn`: `pnpm --filter @mini-app/agent exec vitest run test/harness-v2-core.test.ts test/worker.test.ts` → PASS (some of these files are dirty on the owner's side only in other agent tests; running them edits nothing).

- [ ] **Step 6: Validate the manifest against the contract.** Run the repo's manifest validator: `grep -n "validate_retention" crates/mini-contract/src/lib.rs | head -2`, then `cargo test -p mini-contract 2>&1 | tail -5` (slow; if the executor judges cargo too slow, run `pnpm test:tools` and state that the Rust validator was not run). Expected: pass.

- [ ] **Step 7: Commit** (explicit paths):

```bash
git add apps/agent/src/core/loop.ts apps/agent/manifest.json apps/agent/test/run-health-settle.test.ts
git commit -m "feat(agent): stamp settled runs and declare run-health retention"
```

**Phase 4 verification:** standing Verification block. Plus the reference check for `stampRun` (now referenced from `loop.ts`) and the string literals `runstamp:` / `rh:` (manifest and store only). Files touched: 3. **STOP. Wait for the owner's explicit approval before Phase 5.**

---

# Phase 5: Read-only printout and the tuning gate (4 files)

### Task 7: Printout builder, worker action and manifest entry

**Why a worker action:** the spec does not say how the printout is produced. The run data lives in the sealed host KV, so a Node script or the e2e profile cannot read the owner's real data. A read-only worker action can (inferred decision, flagged to the owner in the report).

**Files:**
- Create: `apps/agent/src/core/run-health-printout.ts` (~110 lines)
- Modify: `apps/agent/src/worker.ts` (add a handler beside `"agent.runs.list.v1"`, ~2558; +1 import)
- Modify: `apps/agent/manifest.json` (add one action)
- Test: `apps/agent/test/run-health-printout.test.ts` (new)

**Interfaces:**
- Consumes: `backfillStamps`, `readRing`, `readIssues` from `./run-health-store`; `AgentStore`.
- Produces:

```ts
export interface PrintoutRule { id: SignalId; level: SignalLevel | null; runs: number; sample: Array<{ runId: string; subject: string; key?: string }> }
export interface Printout {
  generatedAt: number; considered: number;       // runs looked at (≤ limit)
  cleanLooking: number;                          // status done with no bad signal
  rules: PrintoutRule[];                         // one row per fired SignalId; sample ≤ 5
  openIssues: Array<{ fp: string; state: IssueState; count: number; cameBack?: true }>;
  flagged: Array<{ id: SignalId; cleanLookingRunsHit: number }>; // rules over the gate
}
export const PRINTOUT_GATE = 5;                  // "more than a handful" of ~200 clean-looking runs
export async function buildPrintout(store: AgentStore, kv: KvStore, opts?: { limit?: number; now?: () => number }): Promise<Printout>;
```

`buildPrintout` runs `backfillStamps(store, kv, { limit })` first, then reads stamps for the newest `limit` runs (1-200, default 200) and counts hits. A rule is `flagged` when it fires on more than `PRINTOUT_GATE` runs that otherwise look clean (no other `bad` hit). It returns only ids, run ids, tool names, error classes and counts. No text field exists in the type.

Manifest action (copy the shape of `agent.runs.list.v1`: confirm with `grep -n -B2 -A10 '"agent.runs.list.v1"' apps/agent/manifest.json`):

```json
{ "id": "agent.health.printout.v1", "title": "Run health printout", "description": "Read-only: which health rules fired on the last runs. Ids and counts only.", "input": { "type": "object", "properties": { "limit": { "type": "integer", "minimum": 1, "maximum": 200 } }, "additionalProperties": false }, "output": { "type": "object" }, "sideEffect": "none", "handler": "worker" }
```

Worker handler:

```ts
  async "agent.health.printout.v1"(input: { limit?: number }, ctx: WorkerCtx) {
    const p = createWorkerPlatform(ctx);
    return buildPrintout(new AgentStore(p.store), p.store, { limit: input?.limit });
  },
```

Match the real surrounding handler style in `worker.ts` (read the `"agent.runs.list.v1"` handler first; use its exact platform/store construction instead of the sketch above if they differ).

- [ ] **Step 1: Confirm cleanliness and shapes.** `git status --short -- apps/agent/src/worker.ts apps/agent/manifest.json` → no output (else STOP). Read `worker.ts` 2555-2580 and the manifest `agent.runs.list.v1` entry. Read `test/worker.test.ts:600-625` (the manifest-vs-handler agreement pattern) and reuse it.

- [ ] **Step 2: Write the failing tests** in `run-health-printout.test.ts`:
  - `counts rule hits across stamped runs`: seed 6 finished runs (4 with 3 error steps on `web.fetch`) through `store.saveRun`; `buildPrintout(store, kv, {limit:200})` → `considered: 6`, `rules` contains `{id:"repeated_tool_error", runs:4}` with `sample.length <= 5`.
  - `backfills before counting`: runs saved without settle appear in `considered`.
  - `flags a rule that fires on more than a handful of clean-looking runs`: 8 runs, each only `high_tool_error_rate`... use a rule that leaves `finished_clean` off: pick `cost_spike` (info) hitting 7 otherwise-clean runs → `flagged` contains `{id:"cost_spike", cleanLookingRunsHit: 7}`; with 5 hits (`<= PRINTOUT_GATE`) → not flagged.
  - `honours limit`: 10 runs, `limit: 3` → `considered: 3`.
  - `contains no free text`: seed a run whose prompt, answer and error contain `"SECRET"`; `JSON.stringify(printout)` does not match `/SECRET/`.
  - `agent.health.printout.v1 is declared read-only and has a handler`: copy the `worker.test.ts:609` pattern; `sideEffect === "none"`, `handler === "worker"`, the worker exports a handler with that id.
  - `printout of an empty store`: `considered: 0`, empty arrays, no throw.

- [ ] **Step 3: Run to see it fail.** `pnpm --filter @mini-app/agent exec vitest run test/run-health-printout.test.ts` → FAIL, import not found.

- [ ] **Step 4: Implement** the builder, handler and manifest entry as pinned above.

- [ ] **Step 5: Run to pass.** Same command → PASS. Then `pnpm --filter @mini-app/agent exec vitest run test/worker.test.ts` → PASS (this checks no manifest-consistency test breaks; if one asserts a fixed action count, update that count in the same commit and add the file to this phase's list only if the total stays ≤ 5).

- [ ] **Step 6: Commit.**

```bash
git add apps/agent/src/core/run-health-printout.ts apps/agent/src/worker.ts apps/agent/manifest.json apps/agent/test/run-health-printout.test.ts
git commit -m "feat(agent): read-only run-health printout action"
```

### Task 8: Run the printout and tune (owner gate)

**Files:** none changed unless a rule is retuned (then only `run-health.ts` `THRESHOLDS` or `run-health-rules.ts`, plus its test; that is a new phase-5 commit within the 5-file cap: 4 files above + at most 1 more).

- [ ] **Step 1: Verify the real binary is not needed for the printout.** The action is read-only (`sideEffect: "none"`). Run it on the owner's own profile only if the owner asks; otherwise the owner runs the action from the Agent app's dev console or worker invoker and pastes the JSON.
- [ ] **Step 2: Review with the owner.** Show `flagged` and `rules`. For each flagged rule choose one: raise its floor in `THRESHOLDS`, narrow the rule, or drop it. Each change needs a failing test first (a clean-looking fixture that must not fire), then the edit, then the Phase 5 verification.
- [ ] **Step 3: Record the outcome** in `docs/superpowers/plans/2026-12-11-run-health-baseline.md` under a new heading `## Printout review` (date, runs considered, rules flagged, decision per rule). This is a 5th file and the phase stays within cap.
- [ ] **Step 4: Commit** explicit paths only, message `chore(agent): record run-health printout review` (plus the tuned files if any).

**Phase 5 verification:** standing Verification block; reference check for `buildPrintout`, `Printout`, `PRINTOUT_GATE`, `agent.health.printout.v1` (string literal in manifest, worker and test only; also run `grep -rn "agent.runs.list.v1" apps/ docs/ --exclude-dir=node_modules --exclude-dir=.claude | head` to see every place that enumerates actions, such as docs or capability lists, and add `agent.health.printout.v1` there if any list enumerates all actions). Files touched: at most 5. **STOP. Wait for the owner's explicit approval. Stage 1 is then complete; do not begin stage 2.**

---

# Later plans (one line each; nothing here is in this plan)

- **Stage 2:** Noticed marker, Issues view, one bot-health vocabulary (this is where lazy backfill is wired into the controller).
- **Stage 3:** Version and cost stamps in ledger rows and the strip (`botVersionAt`/`instrHash`, `dead_lettered`); failure alerts, off by default. Brings back `circuit_opened`, with an observer at the point the circuit opens (stage 1 does not emit it).
- **Stage 4:** `report_issue` self-report.
- **Stage 5:** Background model resolver, daily cap, visible spend.
- **Stage 6:** Close the sandbox hook leak, then bot dry-run before/after.
- **Stage 6b:** Chat dry-run (model or effort change).
- **Stage 7a:** Judged signals. **7b:** Diagnose. **7c:** Custom signals.
- **Stage 8:** Portal (decision merged, then server, UI, device publisher, consent card).

---

# Self-review against the spec

- **Stage 0:** decisions recorded (owner decisions listed in Global Constraints; D-new filed as RH1 and sent for approval), docs (RH1-RH3, Task 1), baseline (Task 1). The spec's optional Labs row is not filed because decision 7 made alerts a plain setting.
- **Stage 1:** stamps (Task 2), rule signals (Task 3), Issues core (Task 4), store, ring, backfill and idempotence (Task 5), settle wiring with the `options.parent`, ephemeral, sandbox and dry-run skips (Task 6), retention declared (Task 6), read-only printout and the retune gate (Tasks 7-8). Spec stage 1 tests: `factsOf` and each rule with edge cases (no steps, missing fields, stopped-by-person, double settle, thrown dispatch via backfill) are in Tasks 2, 3, 5, 6; the "settle never runs for parent, ephemeral, sandbox or dry runs" test is in Task 6.
- **Names and signatures:** `RingRow` is defined in Task 3 and used in Tasks 4-5. `RunStamp`, `RunFacts`, `RuleHit` are defined in Task 2 and used later. `applyStamp(book, stamp, scope, now)` matches between Tasks 4 and 5. `stampRun(store, kv, run, opts)` matches between Tasks 5 and 6. `buildPrintout(store, kv, opts)` matches between Tasks 7 and the handler.
- **Phase caps:** Phase 0: 2; Phase 1: 3; Phase 2: 2; Phase 3: 2; Phase 4: 3; Phase 5: 4-5. Each ends with verification and a STOP.
- **Review Focus:** all five modes have a named test (Tasks 2, 4, 5, 6).
- **Deliberately deferred, with reasons:** `instrHash` (no such field exists in `src`; spec section 6 is stage 3); `dead_lettered` (needs a dead-letter observer); `circuit_opened` uses `conversation.botHealth` (available now).
- **No step decides nothing:** the three places where the executor must observe the code first (`deleteConversation` name, thrown-dispatch outcome in Task 6, handler store construction in Task 7) each give the command to run and what to do for each result.
