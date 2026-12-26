import { describe, expect, it } from "vitest";
import { ORDER, underPause, underTimer, type Speaker } from "../src/underTimer";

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
  it("asks about a pause before anything else under it, and never hides a line half written", () => {
    expect(underPause({ asks: false, reason: undefined, writing: false })).toEqual({ park: true, sites: true });
    expect(underPause({ asks: true, reason: undefined, writing: false })).toEqual({ park: false, sites: false });
    expect(underPause({ asks: true, reason: "thought", writing: false })).toEqual({ park: true, sites: true });
    expect(underPause({ asks: true, reason: "message", writing: true })).toEqual({ park: true, sites: true });
  });
  it("says nothing when nothing has anything to say", () => {
    expect(underTimer({})).toEqual({ speaks: undefined, event: false, step: false, tasks: "list", goal: "below" });
  });
});
