import { describe, expect, it } from "vitest";
import { THRESHOLDS, factsOf, subjectOf } from "../src/core/run-health";
import type { RunFacts } from "../src/core/run-health";
import type { RunStamp } from "../src/core/run-health";
import { evaluateRules, ringRowOf } from "../src/core/run-health-rules";
import type { RingRow } from "../src/core/run-health-rules";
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
  it("never takes a tool name from display text", () => {
    const f = factsOf(run({ steps: [step({ status: "error", action: undefined, title: "Sub-agent · SECRET TASK TEXT" })] }), conv());
    expect(f.errorsByTool).toEqual({ unknown: 1 });
    expect(JSON.stringify(f)).not.toMatch(/SECRET/);
  });
  it("groups errored tool steps with no action and no title under unknown, never an empty key", () => {
    const f = factsOf(run({ steps: [step({ status: "error", action: undefined, title: undefined }), step({ status: "error", action: undefined, title: undefined })] }), conv());
    expect(f.errorsByTool).toEqual({ unknown: 2 });
    expect(Object.keys(f.errorsByTool)).not.toContain("");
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
  it("keeps a short reason code", () => {
    expect(factsOf(run({ reason: "max_steps" }), conv()).reason).toBe("max_steps");
  });
  it("replaces a reason that is not a short code, so no free text reaches the stamp", () => {
    const f = factsOf(run({ reason: "The model said: SECRET sentence here" }), conv());
    expect(f.reason).toBe("other");
    expect(JSON.stringify(f)).not.toMatch(/SECRET/);
  });
  it("leaves a missing reason missing", () => {
    expect("reason" in factsOf(run(), conv())).toBe(false);
  });
  it("exposes the spec floors", () => {
    expect(THRESHOLDS).toMatchObject({ repeatedToolError: 3, retryStorm: 3, brokenToolRuns: 3, brokenToolWindow: 5, baselineRuns: 5, costMultiple: 3, costFloorUsd: 0.02, slowMultiple: 3, slowFloorMs: 60_000, issueOpenOf: 2, issueWindow: 5, autoResolveClean: 5, ageDays: 30, ringMax: 1000, issueMax: 200 });
  });
});

const f = (o: Partial<RunFacts> = {}): RunFacts => ({ v: 1, runId: "r", conversationId: "c1", subject: "chats", status: "done", startedAt: 1000, steps: 0, toolSteps: 0, toolErrors: 0, errorsByTool: {}, attempts: 0, hasFinalText: true, hasChangeSet: false, circuitOpened: false, handoffFailed: false, origin: "ui", ...o });
const row = (i: number, o: Partial<RingRow> = {}): RingRow => ({ runId: `e${i}`, subject: "chats", startedAt: i, status: "done", hits: [], ...o });
const rows = (n: number, o: Partial<RingRow> = {}) => Array.from({ length: n }, (_, i) => row(i, o));

describe("evaluateRules", () => {
  it("flags a failed run with its error class, or unknown", () => {
    expect(evaluateRules(f({ status: "error", errorClass: "auth" }), [])).toContainEqual({ id: "run_failed", level: "bad", key: "auth" });
    expect(evaluateRules(f({ status: "error" }), [])).toContainEqual({ id: "run_failed", level: "bad", key: "unknown" });
  });
  it("flags only limit stops", () => {
    expect(evaluateRules(f({ status: "stopped", reason: "max_steps" }), [])).toContainEqual({ id: "stopped_by_limit", level: "bad" });
    expect(evaluateRules(f({ status: "stopped", reason: "stopped" }), [])).toEqual([]);
    expect(evaluateRules(f({ status: "stopped", reason: "stalled" }), [])).toEqual([]);
  });
  it("never signals waiting or interrupted runs", () => {
    expect(evaluateRules(f({ status: "waiting" }), [])).toEqual([]);
    expect(evaluateRules(f({ status: "interrupted" }), [])).toEqual([]);
  });
  it("flags an empty answer", () => {
    expect(evaluateRules(f({ hasFinalText: false }), [])).toContainEqual({ id: "empty_answer", level: "bad" });
    expect(evaluateRules(f({ hasFinalText: false, toolSteps: 1 }), [])).not.toContainEqual({ id: "empty_answer", level: "bad" });
  });
  it("flags a repeated tool error at the floor", () => {
    expect(evaluateRules(f({ errorsByTool: { "web.fetch": 3 } }), [])).toContainEqual({ id: "repeated_tool_error", level: "bad", key: "web.fetch" });
    expect(evaluateRules(f({ errorsByTool: { "web.fetch": 2 } }), []).map((h) => h.id)).not.toContain("repeated_tool_error");
  });
  it("flags a retry storm", () => {
    expect(evaluateRules(f({ attempts: 3 }), [])).toContainEqual({ id: "retry_storm", level: "bad" });
    expect(evaluateRules(f({ attempts: 2 }), []).map((h) => h.id)).not.toContain("retry_storm");
  });
  it("flags a high tool error rate only with enough tools", () => {
    expect(evaluateRules(f({ toolSteps: 5, toolErrors: 3 }), [])).toContainEqual({ id: "high_tool_error_rate", level: "info" });
    expect(evaluateRules(f({ toolSteps: 4, toolErrors: 4 }), []).map((h) => h.id)).not.toContain("high_tool_error_rate");
  });
  it("flags a no-progress loop, an opened circuit and an undelivered handoff", () => {
    expect(evaluateRules(f({ loopTool: "files.read" }), [])).toContainEqual({ id: "no_progress_loop", level: "bad", key: "files.read" });
    expect(evaluateRules(f({ circuitOpened: true }), [])).toContainEqual({ id: "circuit_opened", level: "bad" });
    expect(evaluateRules(f({ handoffFailed: true }), [])).toContainEqual({ id: "undelivered_handoff", level: "bad" });
  });
  it("reports a still-running run as an unknown outcome", () => {
    expect(evaluateRules(f({ status: "running" }), [])).toEqual([{ id: "unknown_outcome", level: "info" }]);
  });
  describe("broken_tool_across_runs", () => {
    const tool = "files.read";
    const cur = f({ errorsByTool: { [tool]: 1 } });
    const errd = (i: number) => row(i, { errTools: [tool] });
    const fires = (current: RunFacts, earlier: RingRow[]) => evaluateRules(current, earlier).some((h) => h.id === "broken_tool_across_runs");
    it("fires when the tool errored in 3 of the last 5 runs, even once per run", () => {
      expect(evaluateRules(cur, [errd(1), errd(2)])).toContainEqual({ id: "broken_tool_across_runs", level: "bad", key: tool });
    });
    it("does not fire with only one earlier run that errored on the tool", () => {
      expect(fires(cur, [errd(1), row(2)])).toBe(false);
    });
    it("does not count earlier runs older than the window (earlier is oldest first)", () => {
      expect(fires(cur, [errd(0), errd(1), row(2), row(3), row(4), row(5)])).toBe(false);
      expect(fires(cur, [errd(0), row(1), errd(2), row(3), errd(4)])).toBe(true);
    });
    it("does not count earlier hits, only errTools", () => {
      const hits = [{ id: "repeated_tool_error" as const, key: tool }, { id: "broken_tool_across_runs" as const, key: tool }];
      expect(fires(cur, [row(1, { hits }), row(2, { hits })])).toBe(false);
    });
    it("does not fire when the current run did not error on the tool", () => {
      expect(fires(f(), [errd(1), errd(2), errd(3)])).toBe(false);
      expect(fires(f({ errorsByTool: { "web.fetch": 1 } }), [errd(1), errd(2), errd(3)])).toBe(false);
    });
  });
  it("stamps finished_clean when the only hit is the info-level high_tool_error_rate", () => {
    const out = evaluateRules(f({ toolSteps: 5, toolErrors: 3, errorsByTool: { "files.read": 1, "web.fetch": 1, "bash.run": 1 } }), []);
    expect(out).toEqual([{ id: "high_tool_error_rate", level: "info" }, { id: "finished_clean", level: null }]);
  });
  it("flags a cost spike against the median of five earlier runs", () => {
    const base = rows(5, { costUsd: 0.01 });
    expect(evaluateRules(f({ costUsd: 0.05 }), base)).toContainEqual({ id: "cost_spike", level: "info" });
    expect(evaluateRules(f({ costUsd: 0.05 }), base.slice(1)).map((h) => h.id)).not.toContain("cost_spike");
    expect(evaluateRules(f({ costUsd: 0.015 }), base).map((h) => h.id)).not.toContain("cost_spike");
    expect(evaluateRules(f({ costUsd: 0.03 }), base)).toContainEqual({ id: "cost_spike", level: "info" });
    expect(evaluateRules(f(), base).map((h) => h.id)).not.toContain("cost_spike");
  });
  it("flags a slow run against the median and the 60 s floor", () => {
    const base = rows(5, { durationMs: 20_000 });
    expect(evaluateRules(f({ durationMs: 60_000 }), base)).toContainEqual({ id: "slow_run", level: "info" });
    expect(evaluateRules(f({ durationMs: 59_000 }), base).map((h) => h.id)).not.toContain("slow_run");
    expect(evaluateRules(f({ durationMs: 20_000 }), rows(5, { durationMs: 5_000 })).map((h) => h.id)).not.toContain("slow_run");
  });
  it("skips earlier rows lacking a value when taking the median", () => {
    const base = [...rows(5, { costUsd: 0.01 }), row(9), row(10)];
    expect(evaluateRules(f({ costUsd: 0.05 }), base)).toContainEqual({ id: "cost_spike", level: "info" });
  });
  it("stamps finished_clean on a done run without a bad hit", () => {
    expect(evaluateRules(f(), [])).toEqual([{ id: "finished_clean", level: null }]);
    const spike = evaluateRules(f({ costUsd: 0.05 }), rows(5, { costUsd: 0.01 }));
    expect(spike).toContainEqual({ id: "cost_spike", level: "info" });
    expect(spike).toContainEqual({ id: "finished_clean", level: null });
    expect(evaluateRules(f({ attempts: 3 }), []).map((h) => h.id)).not.toContain("finished_clean");
    expect(evaluateRules(f({ status: "error" }), []).map((h) => h.id)).not.toContain("finished_clean");
  });
});

describe("ringRowOf", () => {
  const stamp = (o: Partial<RunStamp> = {}): RunStamp => ({ ...f({ runId: "r9", startedAt: 77, durationMs: 5, costUsd: 0.1 }), signals: [], ...o });
  it("keeps the ring fields, the tools that errored and id/key-only hits", () => {
    const row = ringRowOf(stamp({
      errorsByTool: { "files.read": 2, "web.fetch": 1 },
      signals: [{ id: "repeated_tool_error", level: "bad", key: "files.read" }, { id: "retry_storm", level: "bad" }],
    }));
    expect(row).toEqual({
      runId: "r9", subject: "chats", startedAt: 77, status: "done", durationMs: 5, costUsd: 0.1,
      errTools: ["files.read", "web.fetch"],
      hits: [{ id: "repeated_tool_error", key: "files.read" }, { id: "retry_storm" }],
    });
    expect(JSON.stringify(row)).not.toContain("level");
  });
  it("leaves out errTools and undefined optionals when there are none", () => {
    const row = ringRowOf(stamp({ durationMs: undefined, costUsd: undefined }));
    expect("errTools" in row).toBe(false);
    expect("durationMs" in row).toBe(false);
    expect("costUsd" in row).toBe(false);
  });
});
