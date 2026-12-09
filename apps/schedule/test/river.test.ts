import { describe, expect, it } from "vitest";
import { eventProblem, type ScheduleEvent } from "../src/model";
import type { OverlayItem } from "../src/overlays";
import {
  DEFAULT_WINDOW, PLANNED_NOTE, aheadOf, durationWords, freeLabel, listWords, narrowLabel, nowOnDay, planSpan, planTarget, plannedFor,
  reachesOf, riverLab, riverTasks, riverWindow, stonesOf, taskBlock, type Stone,
} from "../src/river";

// February 2024: the 5th is a Monday. Local time throughout, as the model reads it.
const at = (day: number, hour: number, minute = 0) => new Date(2024, 1, day, hour, minute).getTime();
const midnight = (day: number) => at(day, 0);
const h = (hour: number, minute = 0) => hour * 60 + minute;
const stone = (id: string, from: number, to: number, title = id): Stone => ({ id, title, from, to });
const me = { id: "u1", name: "Rico" };

describe("the River switch", () => {
  it("is on only for a plain true in Schedule's settings", () => {
    expect(riverLab({ labsRiver: true })).toBe(true);
    expect(riverLab({ labsRiver: "true" })).toBe(false);
    expect(riverLab({})).toBe(false);
    expect(riverLab(undefined)).toBe(false);
    expect(riverLab(null)).toBe(false);
  });
});

describe("stones, now and the window", () => {
  it("clips each event to the day", () => {
    const events = [
      { id: "a", value: { title: "Standup", start: at(5, 9), end: at(5, 9, 15) } },
      { id: "b", value: { title: "Offsite", start: at(4, 20), end: at(5, 2) } },
      { id: "c", value: { title: "Tomorrow", start: at(6, 9), end: at(6, 10) } },
    ];
    expect(stonesOf(events, midnight(5))).toEqual([stone("a", h(9), h(9, 15), "Standup"), stone("b", 0, h(2), "Offsite")]);
  });

  it("says where now is: the clock today, all of a past day, nothing yet on a day to come", () => {
    expect(nowOnDay(midnight(5), at(5, 14, 20))).toBe(h(14, 20));
    expect(nowOnDay(midnight(4), at(5, 14, 20))).toBe(1440);
    expect(nowOnDay(midnight(6), at(5, 14, 20))).toBeNull();
  });

  it("shows 8 to 6, widened to whole hours for early and late stones and for now", () => {
    expect(riverWindow([], null)).toEqual(DEFAULT_WINDOW);
    expect(riverWindow([stone("a", h(7, 30), h(8, 15)), stone("b", h(18), h(19, 10))], null)).toEqual({ from: h(7), to: h(20) });
    expect(riverWindow([], h(22, 30))).toEqual({ from: h(8), to: h(23) });
    expect(riverWindow([], h(6, 5))).toEqual({ from: h(6), to: h(18) });
    // A past day's "now" is the whole day, and says nothing about the window.
    expect(riverWindow([], 1440)).toEqual(DEFAULT_WINDOW);
  });
});

describe("open water and narrows", () => {
  const win = { from: h(8), to: h(18) };

  it("finds the free stretches and names the stones on either side", () => {
    const { open, narrows } = reachesOf([stone("s", h(9), h(9, 15), "Standup"), stone("d", h(10), h(11), "Design review")], win);
    expect(open).toEqual([
      { from: h(8), to: h(9), after: "Standup" },
      { from: h(9, 15), to: h(10), before: "Standup", after: "Design review" },
      { from: h(11), to: h(18), before: "Design review" },
    ]);
    expect(narrows).toEqual([]);
  });

  it("narrows where events overlap, a chain of overlaps reading as one narrow", () => {
    const { open, narrows } = reachesOf([
      stone("a", h(10), h(11), "Design review"),
      stone("b", h(10, 30), h(11, 30), "1:1"),
      stone("c", h(11, 15), h(12), "Lunch talk"),
    ], win);
    expect(narrows).toEqual([
      { from: h(10, 30), to: h(11), titles: ["1:1", "Design review"] },
      { from: h(11, 15), to: h(11, 30), titles: ["1:1", "Lunch talk"] },
    ]);
    expect(open.map((o) => [o.from, o.to])).toEqual([[h(8), h(10)], [h(12), h(18)]]);
  });

  it("joins touching overlaps into one narrow", () => {
    const { narrows } = reachesOf([stone("a", h(9), h(11), "A"), stone("b", h(9), h(10), "B"), stone("c", h(10), h(11), "C")], win);
    expect(narrows).toEqual([{ from: h(9), to: h(11), titles: ["A", "B", "C"] }]);
  });

  it("names an event that began before the window as the bank above", () => {
    const { open } = reachesOf([stone("early", h(6), h(8, 30), "Gym")], win);
    expect(open[0]).toEqual({ from: h(8, 30), to: h(18), before: "Gym" });
  });

  it("is all open water on an empty day", () => {
    expect(reachesOf([], win)).toEqual({ open: [{ from: h(8), to: h(18) }], narrows: [] });
  });
});

describe("plain words", () => {
  it("says lengths of time as a person would", () => {
    expect(durationWords(1)).toBe("1 minute");
    expect(durationWords(45)).toBe("45 minutes");
    expect(durationWords(60)).toBe("1 hour");
    expect(durationWords(90)).toBe("1 hour 30 minutes");
    expect(durationWords(120)).toBe("2 hours");
    expect(durationWords(121)).toBe("2 hours 1 minute");
  });

  it("lists names with an and", () => {
    expect(listWords([])).toBe("");
    expect(listWords(["A"])).toBe("A");
    expect(listWords(["A", "B"])).toBe("A and B");
    expect(listWords(["A", "B", "C"])).toBe("A, B and C");
  });

  it("labels open water by what comes next, else what came before, counting only what is still ahead", () => {
    const s = { from: h(9, 15), to: h(10), before: "Standup", after: "Design review" };
    expect(freeLabel(s, null)).toBe("45 minutes free before Design review");
    expect(freeLabel(s, h(9, 30))).toBe("30 minutes free before Design review");
    expect(freeLabel(s, h(10))).toBeNull();
    expect(freeLabel({ from: h(11), to: h(18), before: "Design review" }, null)).toBe("7 hours free after Design review");
    expect(freeLabel({ from: h(8), to: h(18) }, null)).toBe("10 hours free, nothing planned");
    expect(aheadOf(s, h(8))).toEqual({ from: h(9, 15), to: h(10) });
  });

  it("says which events overlap and for how long", () => {
    expect(narrowLabel({ from: h(10, 30), to: h(11), titles: ["1:1", "Design review"] })).toBe("1:1 and Design review overlap for 30 minutes");
  });
});

describe("planning a task into open water", () => {
  const s = { from: h(13), to: h(15) };

  it("starts on the quarter hour of the drop and runs an hour", () => {
    expect(planSpan(s, h(13, 40), null)).toEqual({ from: h(13, 30), to: h(14, 30) });
  });

  it("stops at the next stone and never starts before the water opens", () => {
    expect(planSpan(s, h(14, 40), null)).toEqual({ from: h(14, 30), to: h(15) });
    expect(planSpan(s, h(14, 55), null)).toEqual({ from: h(14, 45), to: h(15) });
    expect(planSpan({ from: h(10, 50), to: h(12) }, h(10, 50), null)).toEqual({ from: h(10, 50), to: h(11, 50) });
  });

  it("never starts before now", () => {
    expect(planSpan(s, h(13), h(13, 20))).toEqual({ from: h(13, 30), to: h(14, 30) });
  });

  it("refuses when too little water is left ahead", () => {
    expect(planSpan({ from: h(9), to: h(9, 10) }, h(9), null)).toBeNull();
    expect(planSpan(s, h(14), h(14, 50))).toBeNull();
    expect(planSpan(s, h(14), 1440)).toBeNull();
  });

  it("makes an ordinary build block with nobody else on it", () => {
    const e = taskBlock({ title: "  Write the release notes " }, me, midnight(5), { from: h(13, 30), to: h(14, 30) });
    expect(e).toEqual({ title: "Write the release notes", kind: "build", start: at(5, 13, 30), end: at(5, 14, 30), host: me, attendees: [], notes: PLANNED_NOTE });
    expect(eventProblem(e)).toBeNull();
    expect(e.link).toBeUndefined();
    expect(e.live).toBeUndefined();
    expect(e.repeat).toBeUndefined();
  });

  it("writes only where the block stays on this device", () => {
    expect(planTarget({ hasPrivate: true, privateReadOnly: false, scopeKind: "workspace", roomReadOnly: false })).toBe("private");
    expect(planTarget({ hasPrivate: true, privateReadOnly: true, scopeKind: "workspace", roomReadOnly: false })).toBeNull();
    expect(planTarget({ hasPrivate: false, privateReadOnly: false, scopeKind: "workspace", roomReadOnly: false })).toBeNull();
    expect(planTarget({ hasPrivate: false, privateReadOnly: false, scopeKind: "personal", roomReadOnly: false })).toBe("room");
    expect(planTarget({ hasPrivate: false, privateReadOnly: false, scopeKind: "personal", roomReadOnly: true })).toBeNull();
  });
});

describe("the task list", () => {
  const board = (id: string, title: string, day: string): OverlayItem => ({ id: `board:${id}`, source: "board", title, day, open: { app: "dev.mini.teamboard", view: "main", params: { task: id } } });

  it("lists board tasks due on the day, then overdue, then within a week", () => {
    const items: OverlayItem[] = [
      board("1", "Later", "2024-02-09"),
      board("2", "Old", "2024-02-01"),
      board("3", "Today", "2024-02-05"),
      board("4", "Far", "2024-02-20"),
      board("5", "Older", "2024-01-20"),
      { id: "focus:1", source: "focus", title: "Session", day: "2024-02-05", start: at(5, 9), end: at(5, 10), open: { app: "dev.mini.focus", view: "main" } },
    ];
    const list = riverTasks(items, midnight(5));
    expect(list.map((t) => [t.title, t.when])).toEqual([["Today", "due"], ["Older", "overdue"], ["Old", "overdue"], ["Later", "soon"]]);
    expect(list[0]!.open.params).toEqual({ task: "3" });
  });

  it("finds the block the River already planned for a task", () => {
    const planned = { value: taskBlock({ title: "Today" }, me, midnight(5), { from: h(9), to: h(10) }) };
    const same: { value: ScheduleEvent } = { value: { ...planned.value, notes: "Something else" } };
    const withGuest: { value: ScheduleEvent } = { value: { ...planned.value, attendees: [{ id: "u2", name: "Ama" }] } };
    expect(plannedFor({ title: "Today" }, [same, withGuest, planned])).toBe(planned);
    expect(plannedFor({ title: "Other" }, [planned])).toBeUndefined();
  });
});

describe("motion", () => {
  it("stops the decorative flow and the drift of now when motion is reduced", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{ :root:not\(\[data-motion="full"\]\) \.schedule-app \.river-water \{ animation: none; \} \}/);
    expect(css).toMatch(/:root\[data-motion="reduced"\] \.schedule-app \.river-water/);
    // The drift of now is only a transition where motion is welcome.
    expect(css).toMatch(/@media \(prefers-reduced-motion: no-preference\) \{ :root:not\(\[data-motion="reduced"\]\) \.schedule-app \.river-now \{ transition:/);
  });
});
