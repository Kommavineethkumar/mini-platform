// Say it, see it (labs.sayit): Mini's own commands that throw something away are never run from voice. The lab's promise is that
// anything that would delete only opens its review; an app's action was already held to that (sayIt.test.ts), a shell command was not.
import { describe, expect, it } from "vitest";
import { commandRisky, confirmLabel, gateLine, planFor, stepOf, withSlot, type SayCatalog } from "./sayIt";

const cat: SayCatalog = {
  apps: [],
  panes: [],
  commands: [
    { name: "tape.forgetToday", title: "Forget today's desk history", keywords: ["forget", "tape", "today", "delete"], risky: true },
    { name: "tape.open", title: "Tape", keywords: ["tape", "desk history"] },
  ],
  actions: [],
  focus: false,
  agent: false,
};

describe("a command that throws something away", () => {
  it("is known by its bin icon or by deleting among its search words", () => {
    expect(commandRisky({ icon: "trash", keywords: ["forget"] })).toBe(true);
    expect(commandRisky({ icon: "x", keywords: ["cancel", "discard"] })).toBe(true);
    expect(commandRisky({ icon: "mic", keywords: ["voice", "talk"] })).toBe(false);
    expect(commandRisky({ keywords: [] })).toBe(false);
  });

  it("is planned as a review, says so, and confirming opens it in the bar instead of running it", () => {
    const plan = planFor("forget today's tape", cat);
    expect(plan?.kind).toBe("command");
    expect(plan?.gate).toBe("review");
    if (!plan) return;
    expect(confirmLabel(plan)).toBe("Review in the bar");
    expect(gateLine(plan)).toContain("Voice alone never runs this");
    expect(stepOf(plan, cat)).toEqual({ kind: "review", action: "tape.forgetToday", title: "Forget today's desk history" });
  });

  it("an ordinary command still runs on confirm", () => {
    const plan = planFor("tape", cat);
    expect(plan?.gate).toBe("run");
    if (!plan) return;
    expect(stepOf(plan, cat)).toEqual({ kind: "command", name: "tape.open" });
  });

  it("stays a review when the person changes an ordinary plan to it", () => {
    const plan = planFor("tape", cat);
    if (!plan) throw new Error("expected a plan");
    const changed = withSlot({ ...plan, args: { ...plan.args, alts: "tape.forgetToday" } }, "command", "tape.forgetToday", cat);
    expect(changed.gate).toBe("review");
    expect(stepOf(changed, cat)?.kind).toBe("review");
  });

  it("is reviewed even when a plan drawn as runnable names it", () => {
    const plan = planFor("forget today's tape", cat);
    if (!plan) throw new Error("expected a plan");
    expect(stepOf({ ...plan, gate: "run" }, cat)?.kind).toBe("review");
  });
});
