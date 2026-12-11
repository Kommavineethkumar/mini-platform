// A self-report is never the agent's work: the counts a person or a ledger reads skip it (run-health stage 4 Ruling 22, stage 5 Task 2).
// The ui/ step lists keep drawing the report row (Ruling 27) and are not scanned.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ledgerEntryFromRun } from "../src/core/bot-ledger";
import { runCard } from "../src/core/run-card";
import { runSummary } from "../src/core/store";
import type { Run, Step } from "../src/core/types";
import { isWorkStep, workSteps } from "../src/core/work-step";

const step = (id: string, extra: Partial<Step> = {}): Step => ({ id, kind: "tool", action: `t.${id}.v1`, title: id, status: "ok", startedAt: 1, ...extra }) as Step;
const report = step("report", { virtualKind: "report", action: "report_issue" });
const mixed = [step("a"), step("b"), report, { id: "m", kind: "model", title: "m", status: "ok", startedAt: 1 } as Step];
const run = (steps: Step[]): Run =>
  ({ id: "r1", conversationId: "c1", title: "T", status: "done", startedAt: 1, endedAt: 2, steps, messages: [], origin: "chat" }) as unknown as Run;

describe("isWorkStep / workSteps", () => {
  it("is a tool step that is not a report", () => {
    expect(isWorkStep({ kind: "tool" })).toBe(true);
    expect(isWorkStep({ kind: "tool", virtualKind: "report" })).toBe(false);
    expect(isWorkStep({ kind: "model" })).toBe(false);
    expect(isWorkStep({ kind: "tool", virtualKind: "fanout" })).toBe(true);
  });
  it("counts the work steps of a run", () => {
    expect(workSteps({ steps: mixed })).toBe(2);
    expect(workSteps({})).toBe(0);
  });
});

describe("a report step is not counted", () => {
  it("in a ledger row or a run summary", () => {
    expect(ledgerEntryFromRun(run(mixed), { source: "trigger:t1" }).steps).toBe(2);
    expect(runSummary(run(mixed)).steps).toBe(2);
  });
  it("on the run card with no plan or todo, and never as its last action", () => {
    const c = runCard({ title: "T", status: "running", steps: [step("a"), step("b"), report], context: undefined });
    expect(c.total).toBe(2);
    expect(c.lastAction).toBe("t.b.v1");
  });
});

describe("the counts go through the one helper", () => {
  const files = ["src/core/bot-ledger.ts", "src/core/store.ts", "src/worker.ts", "src/core/run-card.ts", "src/core/bot-test.ts", "src/core/loop.ts"];
  it.each(files)("%s has no inline tool-step count", (f) => {
    expect(readFileSync(join(__dirname, "..", f), "utf8")).not.toMatch(/\.filter\(\((\w+)\) => \1\.kind === "tool"\)/);
  });
});
