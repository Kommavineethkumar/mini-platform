import { describe, expect, it } from "vitest";
import { eventProblem } from "../src/model";
import type { OverlayItem } from "../src/overlays";
import {
  BUOY_MINUTES, DEFAULT_WINDOW, LAYOUT_KEY, NARROW_PX, PLANNED_NOTE, aheadOf, buoyLabel, buoysOf, durationWords, flagLabel, flagReach, flagsOf, freeLabel, isBuoy, islandsWords,
  layoutFor, listWords, narrowLabel, nextIslands, nowOnDay, parseLayout, planSpan, planTarget,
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
    expect(list[0].open.params).toEqual({ task: "3" });
  });

});

describe("motion", () => {
  it("stops the decorative flow and the drift of now when motion is reduced", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{ :root:not\(\[data-motion="full"\]\) \.schedule-app \.river-water \{ animation: none; \} \}/);
    expect(css).toMatch(/:root\[data-motion="reduced"\] \.schedule-app \.river-water/);
    // The water is moved, not painted again for every frame while the view is open.
    const flows = [...css.matchAll(/@keyframes river-flow[\w-]* \{([^}]*\})/g)].map((m) => m[1] ?? "");
    expect(flows).toHaveLength(2);
    for (const f of flows) expect(f).toMatch(/^ to \{ transform: translate[XY]\(48px\); \}$/);
    // The drift of now is only a transition where motion is welcome.
    expect(css).toMatch(/@media \(prefers-reduced-motion: no-preference\) \{ :root:not\(\[data-motion="reduced"\]\) \.schedule-app \.river-now \{ transition:/);
  });
});

describe("check-ins as buoys", () => {
  const e = (id: string, title: string, start: number, end: number) => ({ id, value: { title, start, end } });

  it("takes Schedule's shortest events, five to ten minutes, as check-ins", () => {
    expect(BUOY_MINUTES).toBe(10);
    expect(isBuoy({ start: at(5, 12), end: at(5, 12, 5) })).toBe(true);
    expect(isBuoy({ start: at(5, 12), end: at(5, 12, 10) })).toBe(true);
    expect(isBuoy({ start: at(5, 12), end: at(5, 12, 15) })).toBe(false);
  });

  it("lists the check-ins that start on the day, soonest first, where they sit and how long they are", () => {
    const events = [
      e("late", "Wrap-up ping", at(5, 17), at(5, 17, 5)),
      e("post", "Post check-in", at(5, 12, 30), at(5, 12, 40)),
      e("meet", "Design review", at(5, 11), at(5, 12)),
      e("prev", "Yesterday's ping", at(4, 12), at(4, 12, 5)),
      e("edge", "Before midnight", at(4, 23, 55), at(5, 0, 5)),
    ];
    expect(buoysOf(events, midnight(5))).toEqual([
      { id: "post", title: "Post check-in", at: h(12, 30), minutes: 10 },
      { id: "late", title: "Wrap-up ping", at: h(17), minutes: 5 },
    ]);
    // A check-in belongs to the day it starts on, not the one it runs into.
    expect(buoysOf(events, midnight(4)).map((b) => b.id)).toEqual(["prev", "edge"]);
  });

  it("gives each buoy its own name", () => {
    expect(buoyLabel({ id: "p", title: "Post check-in", at: h(12, 30), minutes: 10 }, "12:30 PM")).toBe("Check-in: Post check-in at 12:30 PM, 10 minutes");
  });

  it("does not break open water: a buoy is not a stone", () => {
    const events = [e("post", "Post check-in", at(5, 12, 30), at(5, 12, 40)), e("meet", "Design review", at(5, 11), at(5, 12))];
    const islands = events.filter((x) => !isBuoy(x.value));
    const { open, narrows } = reachesOf(stonesOf(islands, midnight(5)), DEFAULT_WINDOW);
    expect(open).toEqual([{ from: h(8), to: h(11), after: "Design review" }, { from: h(12), to: h(18), before: "Design review" }]);
    expect(narrows).toEqual([]);
  });
});

describe("which way the river runs", () => {
  it("remembers only a plain choice, and reads anything else as down the pane", () => {
    expect(LAYOUT_KEY).toBe("schedule:riverLayout");
    expect(parseLayout("horizontal")).toBe("horizontal");
    expect(parseLayout("vertical")).toBe("vertical");
    expect(parseLayout(undefined)).toBe("vertical");
    expect(parseLayout("sideways")).toBe("vertical");
    expect(parseLayout({ layout: "horizontal" })).toBe("vertical");
  });

  it("always runs down a narrow pane, whatever was chosen", () => {
    expect(layoutFor("horizontal", 1024)).toBe("horizontal");
    expect(layoutFor("vertical", 1024)).toBe("vertical");
    expect(layoutFor("horizontal", NARROW_PX)).toBe("vertical");
    expect(layoutFor("horizontal", 320)).toBe("vertical");
    expect(layoutFor("horizontal", NARROW_PX + 1)).toBe("horizontal");
  });
});

describe("the next two islands", () => {
  const o = (title: string, start: number, end: number) => ({ id: title, value: { title, start, end } });
  const day = [
    o("Standup", at(5, 9), at(5, 9, 15)),
    o("Post check-in", at(5, 9, 50), at(5, 10)),
    o("Design review", at(5, 10, 15), at(5, 11)),
    o("1:1 with Ama", at(5, 11, 30), at(5, 12)),
    o("Release sync", at(5, 16), at(5, 17)),
  ];

  it("says the water before the next island and between the next two, and skips check-ins", () => {
    const a = nextIslands(day, at(5, 9, 30));
    expect(a.islands.map((x) => x.value.title)).toEqual(["Design review", "1:1 with Ama"]);
    expect(a).toMatchObject({ inFirst: false, untilFirst: 45, gap: 30 });
    expect(islandsWords(a, true)).toEqual({ now: "45 minutes free before Design review", gap: "30 minutes free between Design review and 1:1 with Ama" });
    expect(islandsWords(a, false)).toEqual({ now: "45 minutes free before the next event", gap: "30 minutes free between them" });
  });

  it("counts the island running now as the first", () => {
    const a = nextIslands(day, at(5, 10, 40));
    expect(a.islands.map((x) => x.value.title)).toEqual(["Design review", "1:1 with Ama"]);
    expect(a).toMatchObject({ inFirst: true, untilFirst: 20 });
    expect(islandsWords(a, true).now).toBe("In Design review for 20 minutes more");
    expect(islandsWords(a, false).now).toBe("In an event for 20 minutes more");
  });

  it("says when two islands touch or overlap", () => {
    const touching = nextIslands([o("A", at(5, 10), at(5, 11)), o("B", at(5, 11), at(5, 12))], at(5, 9));
    expect(islandsWords(touching, true).gap).toBe("B starts right after A");
    expect(islandsWords(touching, false).gap).toBe("Back to back");
    const overlapping = nextIslands([o("A", at(5, 10), at(5, 11)), o("B", at(5, 10, 45), at(5, 12))], at(5, 9));
    expect(overlapping.gap).toBe(-15);
    expect(islandsWords(overlapping, true).gap).toBe("A and B overlap for 15 minutes");
    expect(islandsWords(overlapping, false).gap).toBe("They overlap for 15 minutes");
    // B lies wholly inside A: they share B's half hour, not the two hours until A ends.
    const inside = nextIslands([o("A", at(5, 9), at(5, 12)), o("B", at(5, 10), at(5, 10, 30))], at(5, 8));
    expect(inside.gap).toBe(-30);
    expect(islandsWords(inside, true).gap).toBe("A and B overlap for 30 minutes");
  });

  it("counts only the time both run when the second island ends inside the first", () => {
    const inside = nextIslands([o("A", at(5, 10), at(5, 12)), o("B", at(5, 10, 30), at(5, 11))], at(5, 9));
    expect(inside.gap).toBe(-30);
    expect(islandsWords(inside, true).gap).toBe("A and B overlap for 30 minutes");
  });

  it("looks only at the rest of today", () => {
    const tomorrow = [...day, o("Tomorrow's standup", at(6, 9), at(6, 9, 15))];
    const last = nextIslands(tomorrow, at(5, 16, 30));
    expect(last.islands.map((x) => x.value.title)).toEqual(["Release sync"]);
    expect(last.gap).toBeNull();
    expect(islandsWords(last, true).gap).toBe("Nothing after Release sync today");
    const none = nextIslands(tomorrow, at(5, 17, 30));
    expect(none).toEqual({ islands: [], inFirst: false, untilFirst: null, gap: null });
    expect(islandsWords(none, true)).toEqual({ now: "Nothing more today. The rest of the day is free.", gap: null });
  });
});

describe("motion across", () => {
  it("stops the decorative flow across the pane too, and lets now drift sideways only where motion is welcome", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{ :root:not\(\[data-motion="full"\]\) \.schedule-app \.river-view\.across \.river-water \{ animation: none; \} \}/);
    expect(css).toMatch(/:root\[data-motion="reduced"\] \.schedule-app \.river-view\.across \.river-water/);
    expect(css).toMatch(/:root\[data-frame="hidden"\] \.schedule-app \.river-view\.across \.river-water/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: no-preference\) \{ :root:not\(\[data-motion="reduced"\]\) \.schedule-app \.river-now \{ transition: top [^}]*left /);
  });
});

describe("due dates as flags", () => {
  const board = (id: string, title: string, day: string, dueMinute?: number): OverlayItem => ({
    id: `board:${id}`, source: "board", title, day, ...(dueMinute !== undefined ? { dueMinute } : {}), open: { app: "dev.mini.teamboard", view: "main", params: { task: id } },
  });

  it("carries a task's due time into the task list, and leaves it out for a date alone", () => {
    const list = riverTasks([board("1", "Docs", "2024-02-05", h(15)), board("2", "Notes", "2024-02-05")], midnight(5));
    expect(list.find((t) => t.title === "Docs")?.at).toBe(h(15));
    expect(list.find((t) => t.title === "Notes")).not.toHaveProperty("at");
  });

  it("flags only the tasks due on the river's day, those with a time first by time, a date alone at the end", () => {
    const list = riverTasks([
      board("1", "Release notes", "2024-02-05"),
      board("2", "Docs", "2024-02-05", h(15)),
      board("3", "Budget", "2024-02-05", h(11, 30)),
      board("4", "Overdue", "2024-02-01", h(9)),
      board("5", "Next week", "2024-02-08", h(9)),
      board("6", "Agenda", "2024-02-05"),
    ], midnight(5));
    expect(flagsOf(list)).toEqual([
      { id: "board:3", title: "Budget", at: h(11, 30) },
      { id: "board:2", title: "Docs", at: h(15) },
      { id: "board:6", title: "Agenda", at: null },
      { id: "board:1", title: "Release notes", at: null },
    ]);
    // Measured from the river's day: on the 8th, only that day's task is a flag.
    expect(flagsOf(riverTasks([board("5", "Next week", "2024-02-08", h(9)), board("2", "Docs", "2024-02-05", h(15))], midnight(8))).map((f) => f.title)).toEqual(["Next week"]);
  });

  it("gives each flag its own name", () => {
    expect(flagLabel({ id: "a", title: "Docs", at: h(15) }, "3 PM")).toBe("Due: Docs at 3 PM");
    expect(flagLabel({ id: "a", title: "Docs", at: null }, null)).toBe("Due: Docs by the end of the day");
  });

  it("widens the window for a flag with a time, and never for one at the end of the day", () => {
    expect(flagReach({ id: "a", title: "Late", at: h(21, 15) })).toEqual({ from: h(21, 15), to: h(21, 16) });
    expect(flagReach({ id: "a", title: "Bare", at: null })).toBeNull();
    expect(riverWindow([{ from: h(21, 15), to: h(21, 16) }], null)).toEqual({ from: DEFAULT_WINDOW.from, to: h(22) });
  });

  it("never moves: no flag rule animates or transitions, so reduced motion has nothing to stop", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
    const rules = css.split("}").filter((r) => r.includes(".river-flag"));
    expect(rules.length).toBeGreaterThan(0);
    for (const r of rules) expect(r).not.toMatch(/animation|transition/);
  });
});
