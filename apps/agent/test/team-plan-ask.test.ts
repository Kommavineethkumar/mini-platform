import { describe, expect, it } from "vitest";
import { ASK_CHARS } from "../src/core/team/asks";
import { askTitle } from "../src/ui/team/askDesk";
import { planDecided, planMark, planQuestion, planStep } from "../src/core/team/planAsk";
import { cutTo } from "../src/core/team/shared";
import type { PlanArtifact } from "../src/core/types";

const plan = (o: Partial<PlanArtifact> = {}): PlanArtifact => ({ id: "p1", title: "Tidy the notes", summary: "S", status: "draft", createdAt: 1, steps: [
  { id: "a", text: "Read every note", status: "pending", files: ["private/list.md"], verification: "count them" }, { id: "b", text: "Merge the doubles", status: "pending" }], ...o }) as PlanArtifact;
const many = (n: number, text = "word ".repeat(80)) => plan({ steps: Array.from({ length: n }, (_, i) => ({ id: `s${i}`, text: `${i} ${text}`, status: "pending" })) as PlanArtifact["steps"] });

describe("a plan as a question to the team", () => {
  it("holds its name, steps and risks, and none of the files or checks", () => {
    expect(planQuestion(plan({ risks: ["Deleted notes are gone."] }))).toBe("Would you start this plan? Tidy the notes\n\n1. Read every note\n2. Merge the doubles\n\nKnow before it starts:\n- Deleted notes are gone.");
    expect(planQuestion(plan())).not.toMatch(/private|count them|Know before/);
    expect(askTitle({ text: planQuestion(plan()) })).toBe("Would you start this plan? Tidy the notes");
  });
  it("always fits, cuts long steps before it leaves any out, and says how many it left out", () => {
    const eight = planQuestion(many(8));
    expect(eight.length).toBeLessThanOrEqual(ASK_CHARS);
    expect(eight).toMatch(/^8\. 7 word.*…$/m);
    const lots = planQuestion(many(60)), kept = lots.match(/^\d+\. /gm)?.length ?? 0;
    expect(lots.length).toBeLessThanOrEqual(ASK_CHARS);
    expect(kept).toBeGreaterThan(5);
    expect(lots).toContain(`And ${60 - kept} more.`);
    expect(planQuestion(plan({ title: "t".repeat(900), steps: many(60).steps, risks: Array.from({ length: 30 }, () => "r".repeat(400)) })).length).toBeLessThanOrEqual(ASK_CHARS);
  });
  it("never cuts a character in half", () => {
    const half = /[\ud800-\udbff](?![\udc00-\udfff])/;
    for (let n = 0; n < 4; n++) {
      const faces = "x".repeat(n) + "🙂".repeat(400);
      expect(planQuestion(plan({ title: faces, steps: many(30, faces).steps, risks: [faces] }))).not.toMatch(half);
      expect(cutTo(faces, 101)).not.toMatch(half);
    }
    expect(cutTo("🙂🙂", 4)).toBe("🙂🙂");
  });
  it("is another question once its words change, and not when a step gets on", () => {
    expect(planMark(plan({ status: "approved" }))).toBe(planMark(plan()));
    expect(planMark(plan({ steps: plan().steps.slice(1) }))).not.toBe(planMark(plan()));
    expect(planMark(plan({ risks: ["New"] }))).not.toBe(planMark(plan()));
  });
  it("is decided once the plan is started, not used, replaced or left behind", () => {
    const step = planStep(plan()), runs = [{ id: "r1", plan: plan() }], chat = (activePlan?: PlanArtifact, lastRunId = "r1") => ({ ...(activePlan ? { activePlan } : {}), lastRunId });
    expect(planDecided(step, chat(plan()), runs)).toBe(false);
    for (const status of ["approved", "executing", "completed", "revised", "dropped"] as const) expect(planDecided(step, chat(plan({ status })), runs), status).toBe(true);
    expect(planDecided(step, chat(plan({ id: "p2" })), runs)).toBe(true);
    expect(planDecided(step, chat(), runs)).toBe(true);
    expect(planDecided(step, chat(plan(), "r2"), runs)).toBe(true);
    expect(planDecided("st1", chat(), runs)).toBeUndefined();
  });
});
