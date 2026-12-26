import { describe, expect, it } from "vitest";
import { boardSuggestions, hourPreset, planSuggestions, suggestions } from "../src/suggest";

const now = new Date(2026, 5, 3, 10, 20).getTime();
const hour = (startTime: string, intention: string, o: object = {}) => ({ status: "planned", date: "2026-06-03", startTime, intention, ...o });

describe("what to focus on", () => {
  it("takes today's planned hours that are not over, soonest first", () => {
    const hours = [hour("15:00", "Later"), hour("10:00", "Now"), hour("08:00", "Gone"), hour("16:00", "Tomorrow", { date: "2026-06-04" }), hour("11:00", " "), hour("late", "Broken")];
    expect(planSuggestions({ hours }, now, (ms) => `${new Date(ms).getHours()}h`)).toEqual([{ title: "Now", why: "Now" }, { title: "Later", why: "Today 15h" }]);
    expect(planSuggestions(null, now, String)).toEqual([]);
  });
  it("leaves out what a new board came with, and says why each task is here", () => {
    const board = { board: { columns: [{ id: "a", name: "To do" }, { id: "z", name: "Done" }] }, tasks: [{ id: "1", title: "Hand a task to the Agent", columnId: "a", starter: true }, { id: "2", title: "Mine", columnId: "a" }, { id: "3", title: "Over", columnId: "z" }] };
    expect(boardSuggestions(board, now, true).map((s) => [s.title, s.why])).toEqual([["Mine", "On your Board"]]);
    expect(boardSuggestions({}, now, true)).toEqual([]);
  });
  it("offers three at most and each title once", () => {
    const s = (title: string) => ({ title, why: "" });
    expect(suggestions([s("A"), s("B")], [s("a"), s("C"), s("D")]).map((x) => x.title)).toEqual(["A", "B", "C"]);
  });
  it("finds the preset for an hour, or none", () => {
    expect(hourPreset([{ minutes: 25 }, { minutes: 50 }, { minutes: 60 }])?.minutes).toBe(60);
    expect(hourPreset([{ minutes: 25 }, { minutes: 50 }, { minutes: 180 }])?.minutes).toBe(50);
    expect(hourPreset([{ minutes: 25 }])).toBeUndefined();
  });
});
