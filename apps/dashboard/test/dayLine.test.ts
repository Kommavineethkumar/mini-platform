import type { WorkingDays } from "@mini/kit";
import { describe, expect, it } from "vitest";
import { dayEvents, dayLine, focusOffers, freeMinutes, planIn, tasksFor, type Piece } from "../src/core/dayLine";
import type { Task } from "../src/core/settle";

const NONE: WorkingDays = new Map();
const at = (h: number, m = 0, d = 5) => new Date(2026, 0, d, h, m).getTime();
const ev = (title: string, start: string, end: string, o: Record<string, unknown> = {}) => ({ title, start, end, mine: true, ...o });
const day = (...events: unknown[]) => ({ events, now: "", truncated: false });
const said = (p: Piece) => `${p.kind === "free" ? `free ${freeMinutes(p)}` : p.title}${p.now ? " now" : ""}`;
const task = (id: string, due: string, o: Partial<Task> = {}): Task => ({ id, title: id, due, column: "next", done: false, changed: 0, blocked: false, bot: false, ...o });

describe("the day in one line", () => {
  const two = day(ev("Design review", "2026-01-05T10:00", "2026-01-05T10:30"), ev("Call", "2026-01-05T14:00", "2026-01-05T15:00"));

  it("runs from this hour to the end of work, with the free time between the events", () => {
    const line = dayLine(two, at(9, 20), NONE);
    expect(line?.pieces.map(said)).toEqual(["free 40 now", "Design review", "free 210", "Call", "free 180"]);
    expect([line?.from, line?.to, line?.now, line?.tomorrow]).toEqual([at(9), at(18), at(9, 20), false]);
    expect(line?.free).toBe(430);
  });

  it("drops what is over, marks what is on, and still shows the free rest of a day whose events are done", () => {
    expect(dayLine(two, at(14, 15), NONE)?.pieces.map(said)).toEqual(["Call now", "free 180"]);
    expect(dayLine(two, at(16), NONE)?.pieces.map(said)).toEqual(["free 120 now"]);
  });

  it("goes on to an event in the evening, past the end of work", () => {
    const line = dayLine(day(ev("Choir", "2026-01-05T20:15", "2026-01-05T21:15")), at(19), NONE);
    expect([line?.pieces.map(said), line?.to]).toEqual([["free 75 now", "Choir"], at(22)]);
  });

  it("shows tomorrow once today is over, and only then", () => {
    const next = day(ev("Dentist", "2026-01-06T09:30", "2026-01-06T10:00"));
    expect(dayLine(next, at(11), NONE)).toBeNull(); // nothing today: a free day, not yet the evening
    const line = dayLine(next, at(18, 30), NONE);
    expect([line?.tomorrow, line?.day, line?.now, line?.from]).toEqual([true, "2026-01-06", null, at(8, 0, 6)]);
    expect(line?.pieces.map(said)).toEqual(["free 90", "Dentist", "free 480"]);
    expect(dayLine(day(), at(20), NONE)).toBeNull();
  });

  it("goes by the person's own hours when Schedule knows them", () => {
    const working: WorkingDays = new Map([["2026-01-05", { off: false, parts: [{ from: 7 * 60, to: 12 * 60 }, { from: 13 * 60, to: 15 * 60 }] }]]);
    expect(dayLine(day(ev("Call", "2026-01-05T09:00", "2026-01-05T10:00")), at(10, 30), working)?.to).toBe(at(15));
    expect(dayLine(day(ev("Call", "2026-01-05T09:00", "2026-01-05T10:00")), at(15, 30), working)).toBeNull();
  });

  it("makes one block of events that overlap, and no press of a gap too short to use", () => {
    const line = dayLine(day(ev("A", "2026-01-05T10:00", "2026-01-05T11:00"), ev("B", "2026-01-05T10:30", "2026-01-05T11:30"), ev("C", "2026-01-05T11:40", "2026-01-05T18:00")), at(10), NONE);
    expect(line?.pieces.map(said)).toEqual(["A and 1 more now", "C"]);
  });

  it("leaves out whole days, other people's events and what cannot be read", () => {
    const out = day(ev("Holiday", "2026-01-05T00:00", "2026-01-06T00:00"), ev("Theirs", "2026-01-05T10:00", "2026-01-05T11:00", { mine: false }), ev("Back", "2026-01-05T11:00", "2026-01-05T10:00"), null, { title: 4 });
    expect(dayEvents(out)).toEqual([]);
    expect(dayLine(out, at(9), NONE)).toBeNull();
    for (const bad of [null, {}, { events: "x" }]) expect(dayLine(bad, at(9), NONE)).toBeNull();
  });

  it("writes few enough hours to read", () => {
    for (const h of [6, 9, 13, 17]) {
      const line = dayLine(day(ev("Late", "2026-01-05T23:00", "2026-01-06T00:00")), at(h), NONE);
      expect(line?.ticks.length).toBeLessThanOrEqual(7);
      expect(line?.ticks[0]).toBe(at(h));
    }
  });
});

describe("what free time can be used for", () => {
  const free = (start: number, end: number, now?: true): Piece => ({ kind: "free", start, end, ...(now ? { now } : {}) });

  it("a focus block ends with the free time it starts in, and is not offered for later", () => {
    expect(focusOffers(free(at(9, 20), at(10), true), at(9, 20))).toEqual([40]);
    expect(focusOffers(free(at(9), at(11, 30), true), at(9))).toEqual([60, 150]);
    expect(focusOffers(free(at(9), at(15), true), at(9))).toEqual([60]);
    expect(focusOffers(free(at(9), at(10), true), at(9, 52))).toEqual([]);
    expect(focusOffers(free(at(11), at(12)), at(9))).toEqual([]);
  });

  it("offers the open tasks due by that day, the most overdue first", () => {
    const list = [task("later", "2026-01-09"), task("today", "2026-01-05"), task("old", "2026-01-02"), task("done", "2026-01-02", { done: true }), task("stuck", "2026-01-02", { blocked: true }), task("none", ""), task("bot", "2026-01-01", { bot: true })];
    expect(tasksFor(list, "2026-01-05").map((t) => t.id)).toEqual(["old", "today"]);
  });

  it("fills in Schedule's form from the start of the free time, never longer than it is", () => {
    const params = (p: Piece, now: number) => planIn(p, { id: "t1", title: "Write the notes" }, now, "p1").params as { planFor: Record<string, unknown> };
    expect(params(free(at(11), at(15)), at(9)).planFor).toEqual({ app: "dev.mini.teamboard", task: "t1", title: "Write the notes", project: "p1", minutes: 60, start: "2026-01-05T11:00" });
    expect(params(free(at(9, 20), at(10), true), at(9, 22)).planFor).toMatchObject({ minutes: 35, start: "2026-01-05T09:25" });
  });
});
