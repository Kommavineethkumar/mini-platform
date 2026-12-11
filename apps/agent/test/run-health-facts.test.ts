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
