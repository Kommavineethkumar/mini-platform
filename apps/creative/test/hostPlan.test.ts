// Session plan (Labs): the plan's rules as pure functions. What a plan may hold in a session's room, the usual steps for
// each kind, moving through it, and the words everyone reads and hears.
import { describe, expect, it } from "vitest";
import { itemProblem, LANES, validEntry } from "../src/model";
import {
  goTo, laneHint, laneName, movedText, newPlan, pathLabel, PLAN_ID, planLab, planOf, planSummary, stepTimeText, usualSteps,
  whereOf, withSteps, type Plan,
} from "../src/hostPlan";

const me = { id: "me", name: "Rico" };
const ben = { id: "ben", name: "Ben" };
const plan: Plan = newPlan(usualSteps("brainstorm"), me, 1000);
const MIN = 60_000;

describe("session plan", () => {
  it("is on only when the setting is exactly true", () => {
    expect(planLab({ labsHostPlan: true })).toBe(true);
    expect(planLab({ labsHostPlan: "true" })).toBe(false);
    expect(planLab(undefined)).toBe(false);
  });

  it("starts from the usual steps of the kind, one for each lane in the board's order", () => {
    expect(usualSteps("brainstorm")).toEqual([
      { name: "Write ideas", minutes: 5, lane: "ideas" },
      { name: "Pick a shortlist", minutes: 5, lane: "shortlist" },
      { name: "Decide", minutes: 5, lane: "decided" },
    ]);
    for (const kind of ["meeting", "build", "review"] as const) {
      const steps = usualSteps(kind);
      expect(steps).toHaveLength(3);
      expect(steps.every((s) => s.lane !== null && laneName(LANES[kind], s.lane) !== null)).toBe(true);
    }
    expect(planSummary(plan.steps)).toBe("3 steps · 15 min");
  });

  it("is stored only under its own id, with its own keys and steps that make sense", () => {
    expect(itemProblem(plan)).toBeNull();
    expect(validEntry(PLAN_ID, plan)).toBeNull();
    expect(validEntry("c1", plan)).not.toBeNull();
    expect(validEntry(PLAN_ID, { t: "card", text: "Hi", lane: "ideas", by: me, at: 1 })).not.toBeNull();
    expect(itemProblem({ ...plan, extra: 1 })).not.toBeNull();
    expect(itemProblem({ ...plan, steps: [] })).not.toBeNull();
    expect(itemProblem({ ...plan, steps: Array.from({ length: 9 }, () => plan.steps[0]) })).not.toBeNull();
    expect(itemProblem({ ...plan, steps: [{ name: "", minutes: 5, lane: null }] })).not.toBeNull();
    expect(itemProblem({ ...plan, steps: [{ name: "Two\nlines", minutes: 5, lane: null }] })).not.toBeNull();
    expect(itemProblem({ ...plan, steps: [{ name: "Long", minutes: 61, lane: null }] })).not.toBeNull();
    expect(itemProblem({ ...plan, steps: [{ name: "Odd lane", minutes: 5, lane: "nowhere" }] })).not.toBeNull();
    expect(itemProblem({ ...plan, steps: [{ name: "Extra", minutes: 5, lane: null, x: 1 }] })).not.toBeNull();
    expect(itemProblem({ ...plan, now: 4 })).not.toBeNull();
    expect(itemProblem({ ...plan, now: -2 })).not.toBeNull();
    expect(itemProblem({ ...plan, by: undefined })).not.toBeNull();
    expect(itemProblem({ ...plan, steps: [{ name: "Free talk", minutes: 10, lane: null }] })).toBeNull();
  });

  it("is read from the room's entries", () => {
    expect(planOf([{ id: "c1", value: { t: "card", text: "x", lane: "ideas", by: me, at: 1 } }])).toBeNull();
    expect(planOf([{ id: PLAN_ID, value: plan }])).toBe(plan);
  });

  it("moves from step to step, each starting its own clock", () => {
    expect(whereOf(plan, 5000).index).toBe(-1);
    expect(whereOf(plan, 5000).step).toBeNull();
    const one = goTo(plan, 0, ben, 10_000);
    expect(one).toMatchObject({ now: 0, since: 10_000, by: ben, at: 10_000 });
    const w = whereOf(one, 10_000 + 2.5 * MIN);
    expect(w.step?.name).toBe("Write ideas");
    expect(w.next?.name).toBe("Pick a shortlist");
    expect(w.share).toBeCloseTo(0.5);
    expect(w.over).toBe(0);
    expect(goTo(one, 99, me, 1).now).toBe(3);
    expect(goTo(one, -5, me, 1).now).toBe(-1);
    const done = whereOf(goTo(one, 3, me, 1), 2);
    expect(done.step).toBeNull();
    expect(done.next).toBeNull();
  });

  it("keeps the step on and its clock when the steps change, unless it is gone", () => {
    const two = goTo(plan, 1, me, 10_000);
    const more = withSteps(two, [...two.steps, { name: "Celebrate", minutes: 2, lane: null }], ben, 20_000);
    expect(more).toMatchObject({ now: 1, since: 10_000, by: ben });
    const fewer = withSteps(two, two.steps.slice(0, 1), ben, 20_000);
    expect(fewer).toMatchObject({ now: 1, since: 20_000 });
    expect(withSteps(plan, plan.steps.slice(0, 1), me, 5).now).toBe(-1);
  });

  it("says the time left in plain words, and past it, warmly how far over", () => {
    const on = goTo(plan, 0, me, 0);
    expect(stepTimeText(whereOf(on, 0))).toBe("5 min left");
    expect(stepTimeText(whereOf(on, 3.5 * MIN))).toBe("2 min left");
    expect(stepTimeText(whereOf(on, 5 * MIN - 33_000))).toBe("40 sec left");
    expect(stepTimeText(whereOf(on, 5 * MIN - 2000))).toBe("10 sec left");
    expect(stepTimeText(whereOf(on, 5 * MIN + 20_000))).toBe("Time is up");
    expect(stepTimeText(whereOf(on, 7.5 * MIN))).toBe("2 min over");
    expect(whereOf(on, 7.5 * MIN).share).toBe(1);
  });

  it("tells the room where the plan has moved, and reads the path for a screen reader", () => {
    expect(movedText(plan)).toBe("");
    expect(movedText(goTo(plan, 1, me, 5))).toBe("Now step 2 of 3: Pick a shortlist, 5 minutes.");
    expect(movedText(goTo(plan, 3, me, 5))).toBe("That was the last step of the plan.");
    expect(pathLabel(plan, 0)).toBe("Session plan, 3 steps · 15 min. Not started.");
    expect(pathLabel(goTo(plan, 0, me, 0), MIN)).toBe("Session plan. Step 1 of 3: Write ideas. 4 min left.");
    expect(pathLabel(goTo(plan, 3, me, 0), MIN)).toBe("Session plan, 3 steps · 15 min. All steps done.");
  });

  it("names the lane a step calls with the board's own words", () => {
    expect(laneName(LANES.brainstorm, "shortlist")).toBe("Shortlist");
    expect(laneHint(LANES.brainstorm, "shortlist")).toBe("The ideas worth keeping.");
    expect(laneName(LANES.brainstorm, null)).toBeNull();
    expect(laneName(LANES.meeting, "shortlist")).toBeNull();
  });
});
