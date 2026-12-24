import { describe, expect, it } from "vitest";
import { ORDER, underTimer, type Speaker } from "../src/underTimer";

const all = (from: Speaker) => Object.fromEntries(ORDER.map((s, i) => [s, i >= ORDER.indexOf(from)]));

describe("what stands under the timer", () => {
  it("speaks in one order, and one at a time", () => {
    expect(ORDER).toEqual(["planned", "eventClose", "step", "eventLater", "tasks", "goal"]);
    for (const s of ORDER) {
      const u = underTimer(all(s));
      expect(u.speaks).toBe(s);
      expect([u.speaks === "planned", u.event, u.step, u.tasks === "list", u.goal === "under"].filter(Boolean)).toHaveLength(1);
    }
  });
  it("keeps what waits in reach: the tasks in one row, the goal by the week's bars", () => {
    expect(underTimer({ planned: true, tasks: true, goal: true })).toMatchObject({ tasks: "folded", goal: "below" });
    expect(underTimer({ tasks: true, goal: true })).toMatchObject({ tasks: "list", goal: "below" });
  });
  it("says nothing when nothing has anything to say", () => {
    expect(underTimer({})).toEqual({ speaks: undefined, event: false, step: false, tasks: "list", goal: "below" });
  });
});
