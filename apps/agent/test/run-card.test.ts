// The run on the phone (labs.runcard): what one run tells the shell for the paired phone's run card (src/core/run-card.ts), and
// `agent.run.get.v1 {card: true}`. Only titles, step states and counts; nothing for a run that may not share.
import { describe, expect, it } from "vitest";
import { CARD_STEPS, cardLine, runCard, runMayShare } from "../src/core/run-card";
import type { PlanStep, Run, Step, TodoItem } from "../src/core/types";

const tool = (action: string, status: Step["status"], extra: Partial<Step> = {}): Step =>
  ({ id: `s-${action}-${status}`, kind: "tool", action, title: action, status, startedAt: 1, ...extra }) as Step;
const planStep = (text: string, status: PlanStep["status"]): PlanStep => ({ id: text, text, status });
const run = (o: Partial<Run> = {}) => ({ title: "Fix the rail contrast", status: "running", steps: [], context: undefined, ...o }) as Pick<Run, "title" | "status" | "steps" | "context" | "plan" | "todo">;
const plan = (steps: PlanStep[], status: NonNullable<Run["plan"]>["status"] = "executing") =>
  ({ id: "p1", title: "Plan", summary: "", steps, status, createdAt: 1 }) as NonNullable<Run["plan"]>;

describe("runCard", () => {
  it("takes the steps from the approved plan, with the one in progress current", () => {
    const c = runCard(run({
      plan: plan([planStep("Read sidebar.css", "done"), planStep("Edit the Dusk rail contrast", "done"), planStep("Check contrast at 100 %", "in_progress"), planStep("Write the summary", "pending")]),
      steps: [tool("files.read.v1", "ok"), tool("files.write.v1", "ok"), tool("browser.screenshot.v1", "running")],
    }));
    expect(c).toEqual({
      title: "Fix the rail contrast", from: "plan",
      steps: [
        { title: "Read sidebar.css", state: "done" }, { title: "Edit the Dusk rail contrast", state: "done" },
        { title: "Check contrast at 100 %", state: "now" }, { title: "Write the summary", state: "next" },
      ],
      current: 2, done: 2, total: 4, waiting: false, lastAction: "browser.screenshot.v1",
    });
  });

  it("uses the model's checklist when there is no approved plan, and the first open step is current", () => {
    const todo: TodoItem[] = [{ text: "Find the fares", status: "done" }, { text: "Compare them", status: "pending" }, { text: "Write it up", status: "pending" }];
    const c = runCard(run({ plan: plan([planStep("A draft", "pending")], "draft"), todo, status: "waiting" }));
    expect(c.from).toBe("todo");
    expect(c.steps.map((s) => s.title)).toEqual(["Find the fares", "Compare them", "Write it up"]);
    expect(c.current).toBe(1);
    expect(c.waiting).toBe(true);
    expect(c.lastAction).toBeUndefined();
  });

  it("with no plan and no checklist, counts tool steps and names no step", () => {
    const c = runCard(run({ steps: [tool("notes.update.v1", "ok"), tool("notes.read.v1", "waiting"), { id: "m", kind: "model", title: "m", status: "ok", startedAt: 1 } as Step] }));
    expect(c).toMatchObject({ from: "none", steps: [], current: -1, done: 1, total: 2, lastAction: "notes.read.v1" });
  });

  it("gives no words for a run that may not share, only counts", () => {
    const c = runCard(run({
      plan: plan([planStep("Read the private page", "in_progress")]),
      steps: [tool("browser.read.v1", "running", { input: { private: true } })],
    }));
    expect(c.private).toBe(true);
    expect(c.title).toBe("");
    expect(c.steps).toEqual([{ title: "", state: "now" }]);
    expect(runMayShare({ context: { incognito: true }, steps: [] } as never)).toBe(false);
    expect(runMayShare({ context: undefined, steps: [] } as never)).toBe(true);
  });

  it("keeps a long plan to a window around the current step", () => {
    const steps = Array.from({ length: 20 }, (_, i) => planStep(`Step ${i + 1}`, i < 15 ? "done" : i === 15 ? "in_progress" : "pending"));
    const c = runCard(run({ plan: plan(steps) }));
    expect(c.steps).toHaveLength(CARD_STEPS);
    expect(c.steps[c.current]).toEqual({ title: "Step 16", state: "now" });
    expect(c.done).toBe(15);
    expect(c.total).toBe(20);
  });

  it("keeps titles to one plain line", () => {
    expect(cardLine("a‮b\nc   d")).toBe("a b c d");
    expect(cardLine("x".repeat(200))).toHaveLength(80);
    expect(cardLine(7)).toBe("");
    expect(runCard(run({ steps: [tool("../etc", "ok")] })).lastAction).toBeUndefined();
  });

  it("never cuts a long line through the middle of an emoji", () => {
    const line = cardLine(`${"a".repeat(78)}😀😀😀`);
    expect(line).toBe(`${"a".repeat(78)}😀…`);
  });
});
