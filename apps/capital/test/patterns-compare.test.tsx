// @vitest-environment happy-dom
// 7-day patterns: "vs last week" on the closed-hours tile and the best time of day.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@mini/sdk", () => ({ mini: { context: { workspace: "local:one" }, view: { params: {} }, on: () => () => {} } }));
import type { Weekly } from "../src/core";
import { PatternsView } from "../src/PatternsView";
import { bestTimeOfDay, lastWeekCount, vsLastWeekLabel } from "../src/patternsMath";

const host = document.body.appendChild(document.createElement("div"));
const days = (hours: number[]) => hours.map((h, i) => ({ date: `2026-12-${String(11 + i).padStart(2, "0")}`, hours: h, leverage: 0 }));
const week = (over: Partial<Weekly> = {}): Weekly => ({
  count: 4, categoryCounts: { Admin: 1, Learning: 3 }, averageValue: 4, outputCount: 1, interruptions: 0,
  modes: { human: 0, agent: 0, oversight: 0 }, timeBands: { morning: 0, afternoon: 0, evening: 0 }, days: days([0, 0, 0, 0, 1, 1, 2]), recommendation: "", ...over,
});
const hour = (id: string, date: string, status = "completed") => ({ id, date, status });

afterEach(() => { render(null, host); });

describe("lastWeekCount and vsLastWeekLabel", () => {
  it("counts closed hours in the 7 days before the week", () => {
    const hours = [hour("a", "2026-12-04"), hour("b", "2026-12-10"), hour("c", "2026-12-03"), hour("d", "2026-12-11"), hour("e", "2026-12-05", "open")];
    expect(lastWeekCount(hours, "2026-12-11")).toBe(2);
    expect(lastWeekCount(hours, "nope")).toBe(0);
  });
  it("says the difference in plain words", () => {
    expect(vsLastWeekLabel(5, 2)).toBe("Up: +3 vs last week");
    expect(vsLastWeekLabel(1, 3)).toBe("\u22122 vs last week");
    expect(vsLastWeekLabel(2, 2)).toBe("Same as last week");
  });
});

describe("bestTimeOfDay", () => {
  it("picks the part of day with most closed hours, earlier on a tie, none when empty", () => {
    expect(bestTimeOfDay({ morning: 1, afternoon: 3, evening: 2 })).toBe("Afternoon");
    expect(bestTimeOfDay({ morning: 2, afternoon: 2, evening: 0 })).toBe("Morning");
    expect(bestTimeOfDay({ morning: 0, afternoon: 0, evening: 0 })).toBeNull();
  });
});

describe("Capital 7-day patterns, comparison tiles", () => {
  it("shows vs last week on the closed-hours tile when the hours are given", async () => {
    await act(() => render(<PatternsView weekly={week()} hours={[hour("a", "2026-12-05")]} />, host));
    expect(host.querySelector('[data-ref="closed"] .mini-stat-n')?.textContent).toBe("Up: +3 vs last week");
  });
  it("leaves the comparison out without hours, and the best time out without data", async () => {
    await act(() => render(<PatternsView weekly={week()} />, host));
    expect(host.querySelector(".mini-stat-n")).toBeNull();
    expect(host.querySelector(".pt-best")).toBeNull();
  });
  it("names the best time of day", async () => {
    await act(() => render(<PatternsView weekly={week({ timeBands: { morning: 0, afternoon: 1, evening: 3 } })} />, host));
    expect(host.querySelector(".pt-best .mini-stat-v")?.textContent).toBe("Evening");
  });
});
