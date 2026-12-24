// "Repeat a week": which events are offered again, what a copy keeps, and what is said about each.
import { describe, expect, it } from "vitest";
import { labsOf } from "../src/labs";
import { addDays, dayKey, eventProblem, minuteOfDay, startOfWeek, type Person, type ScheduleEvent, type Stored } from "../src/model";
import { copyNotes, copyToWrite, firstWeek, leftOutSaid, partSaid, planWeek, sameClock, tickedFirst, weekOption, weeksFrom, weeksInto, type PlanArgs } from "../src/repeatWeek";

const me: Person = { id: "u1", name: "Rico" }, asha: Person = { id: "u2", name: "Asha" };
// Monday is 5 February 2024.
const on = (d: number, h = 0, m = 0) => new Date(2024, 1, d, h, m).getTime();
const stored = (id: string, o: Partial<ScheduleEvent>, isPrivate = false): Stored =>
  ({ id, private: isPrivate, readOnly: false, value: { title: id, kind: "meeting", start: on(6, 9), end: on(6, 10), host: me, attendees: [], ...o } });
const plan = (events: Stored[], o: Partial<PlanArgs> = {}) => planWeek({ stored: events, from: on(5), into: on(12), me, allMine: false, shared: "everyone", own: "me", now: on(7, 9), ...o });
const inZone = <T,>(zone: string, run: () => T): T => {
  const prior = process.env.TZ;
  process.env.TZ = zone;
  try { return run(); } finally { if (prior === undefined) delete process.env.TZ; else process.env.TZ = prior; }
};
const wall = (ts: number) => `${dayKey(ts)} ${minuteOfDay(ts)}`;

describe("what is offered", () => {
  it("lists this person's single events, and counts what it leaves out", () => {
    const { copies, left } = plan([
      stored("late", { start: on(8, 16), end: on(8, 17) }), stored("early", {}), stored("dentist", { start: on(9, 8), end: on(9, 9) }, true),
      stored("weekly", { repeat: "weekly", start: on(5, 9), end: on(5, 10) }), stored("daily", { repeat: "daily", start: on(5, 11), end: on(5, 12) }),
      stored("fortnight", { repeat: "weekly", every: 2, start: on(5, 13), end: on(5, 14) }),
      stored("theirs", { host: asha }), stored("theirs daily", { host: asha, repeat: "daily", start: on(1, 9), end: on(1, 10) }),
      stored("from before", { start: on(4, 22), end: on(5, 7) }), stored("another week", { start: on(12, 9), end: on(12, 10) }),
    ]);
    expect(copies.map((c) => c.value.title)).toEqual(["early", "late", "dentist"]);
    expect(left).toEqual({ repeats: 2, repeatsElse: 1, notMine: 2, before: 1 });
    expect(leftOutSaid(left)).toEqual([
      "2 repeating events are in that week already.", "1 repeating event keeps its own days and is not copied.",
      "2 events you are not on are not listed.", "1 event that began the week before is not listed.",
    ]);
    expect(plan([stored("theirs", { host: asha })], { allMine: true }).copies).toHaveLength(1);
  });
  it("counts a series by whether it really is on the week copied into", () => {
    const over = stored("over", { repeat: "weekly", start: on(5, 9), end: on(5, 10), until: "2024-02-05" });
    const skipped = stored("skipped", { repeat: "weekly", start: on(6, 9), end: on(6, 10), skipped: ["2024-02-13"] });
    expect(plan([over, skipped]).left).toMatchObject({ repeats: 0, repeatsElse: 2 });
  });
});

describe("a copy", () => {
  it("keeps the time, length, notes and link, and drops people, the task and any repeat fields", () => {
    const e = stored("Review", { start: on(6, 9, 15), end: on(6, 10, 45), attendees: [asha], notes: "Bring the plan", link: "https://meet.example/x", live: true, repeat: "none", about: { app: "dev.mini.teamboard", task: "t1", title: "Plan" } });
    const [c] = plan([e]).copies;
    expect(c?.value).toEqual({ title: "Review", kind: "meeting", start: on(13, 9, 15), end: on(13, 10, 45), host: me, attendees: [], notes: "Bring the plan", link: "https://meet.example/x", live: true });
    expect(c && copyToWrite(c, false).attendees).toEqual([]);
    expect(c && copyToWrite(c, true).attendees).toEqual([asha]);
    expect(c && tickedFirst(c)).toBe(false);
    expect(c && copyNotes(c)).toEqual([{ text: "This time was set aside for one task. The copy is not linked to it.", warn: false }]);
    const [n] = plan([stored("Sketch", { start: on(6, 9), end: on(6, 10), about: { app: "dev.mini.canvas", task: "go=ab:1", title: "Sketch" } })]).copies;
    expect(n?.value).not.toHaveProperty("about");
    expect(n && copyNotes(n)[0]?.text).toBe("This time was set aside for one note. The copy is not linked to it.");
  });
  it("is hosted by this person, with the old host as a guest when people stay on", () => {
    const [c] = plan([stored("Sync", { host: asha, attendees: [me, { id: "u3", name: "Ben" }] })]).copies;
    expect(c?.value.host).toEqual(me);
    expect(c && copyToWrite(c, true).attendees.map((p) => p.name)).toEqual(["Asha", "Ben"]);
    expect(c && [tickedFirst(c), copyNotes(c)[0]?.text]).toEqual([false, "Asha hosts this one. You would host the copy."]);
  });
  it("of an Only me event stays Only me, with the names on it, which nobody sees, and is never live", () => {
    const [c] = plan([stored("Lunch", { attendees: [asha], live: true }, true)]).copies;
    expect([c?.goes, c?.people, c?.value.attendees, c?.value.live]).toEqual(["me", [], [asha], undefined]);
    const [d] = plan([stored("Shared", { attendees: [asha] })], { shared: "me" }).copies;
    expect([d?.goes, d?.value.attendees]).toEqual(["me", [asha]]);
    expect(plan([stored("Lunch", {}, true)], { own: null }).copies[0]?.cannot).toBe("It cannot be added here right now.");
  });
  it("runs over midnight and over days as the old one did", () => {
    const { copies } = plan([stored("night", { start: on(9, 22), end: on(10, 2) }), stored("offsite", { start: on(6, 9), end: on(8, 17) })]);
    expect(copies.map((c) => [c.value.start, c.value.end])).toEqual([[on(13, 9), on(15, 17)], [on(16, 22), on(17, 2)]]);
  });
});

describe("what is in the way", () => {
  it("is already there when the title and the time are the same, whatever the case and spaces", () => {
    const { copies } = plan([stored("a", { title: "Design  Review" }), stored("b", { title: "design review ", start: on(13, 9), end: on(13, 9, 30) })]);
    expect(copies.map((c) => [c.there, c.over, tickedFirst(c)])).toEqual([[true, null, false]]);
  });
  it("names an event of this person's that overlaps, a series too, and stays ticked", () => {
    const { copies } = plan([stored("a", {}), stored("Standup", { repeat: "weekly", start: on(6, 9, 30), end: on(6, 9, 45) }), stored("theirs", { host: asha, start: on(13, 9), end: on(13, 10) })]);
    expect(copies.map((c) => [copyNotes(c), tickedFirst(c)])).toEqual([[[{ text: "Overlaps with “Standup”.", warn: true }], true]]);
    // Touching is not overlapping.
    expect(plan([stored("a", {}), stored("next", { start: on(13, 10), end: on(13, 11) })]).copies[0]?.over).toBeNull();
  });
  it("sees one that runs in from the week before, or lies after its end", () => {
    const { copies } = plan([stored("a", { start: on(5, 0), end: on(5, 1) }), stored("trip", { start: on(9, 9), end: on(12, 9) }), stored("z", { start: on(11, 23), end: on(12, 2) }), stored("far", { start: on(19, 1), end: on(19, 3) })]);
    expect(copies.find((c) => c.value.title === "a")?.over).toBe("trip");
    expect(copies.find((c) => c.value.title === "z")?.over).toBe("far");
  });
  it("leaves one changed date of a series unticked when the series is there that week", () => {
    const series = (skipped: string[], o: Partial<ScheduleEvent> = {}) => stored("series", { title: "Standup", repeat: "weekly", start: on(6, 9), end: on(6, 10), skipped, ...o });
    const moved = stored("moved", { title: "Standup", start: on(7, 11), end: on(7, 12) });
    const note = "One changed time of a repeating event, which is in that week already.";
    const [c] = plan([series(["2024-02-06"]), moved]).copies;
    expect(c && [tickedFirst(c), copyNotes(c)]).toEqual([false, [{ text: note, warn: false }]]);
    // An event of that name beside the series, and one whose series is over, are single events like any other.
    for (const s of [series([]), series(["2024-02-06"], { until: "2024-02-07" })]) expect(plan([s, moved]).copies.map((x) => [tickedFirst(x), copyNotes(x)])).toEqual([[true, []]]);
  });
  it("says when the time has passed", () => {
    const { copies } = plan([stored("a", {}), stored("b", { start: on(9, 9), end: on(9, 10) })], { now: on(14, 9) });
    expect(copies.map((c) => [c.past, tickedFirst(c)])).toEqual([[true, false], [false, true]]);
  });
});

describe("clock changes", () => {
  it("keeps the time on the clock when clocks go forward or back between the weeks", () => inZone("America/New_York", () => {
    for (const [y, m, d] of [[2024, 2, 7], [2024, 9, 31]] as const) {
      const at = { start: new Date(y, m, d, 9).getTime(), end: new Date(y, m, d, 10, 30).getTime() };
      const to = sameClock(at, addDays(new Date(y, m, d).getTime(), 7));
      expect(to && [minuteOfDay(to.start), minuteOfDay(to.end), to.end - to.start]).toEqual([540, 630, 90 * 60_000]);
    }
  }));
  it("does not move an event whose time the clocks skip that day", () => inZone("America/New_York", () => {
    const e = stored("Backup", { start: new Date(2024, 2, 3, 2, 30).getTime(), end: new Date(2024, 2, 3, 3, 30).getTime() });
    const from = startOfWeek(e.value.start, 1);
    const [c] = plan([e], { from, into: addDays(from, 7), now: from }).copies;
    expect(c?.cannot).toContain("does not exist that day");
    expect(c && tickedFirst(c)).toBe(false);
  }));
  it("keeps the length when an end would read before its start in the hour that comes twice", () => inZone("America/New_York", () => {
    // 1:30, then 1:15 the second time that hour comes.
    const start = new Date(2024, 10, 3, 1, 30).getTime();
    const to = sameClock({ start, end: start + 45 * 60_000 }, new Date(2024, 10, 10).getTime());
    expect(to && [wall(to.start), to.end - to.start]).toEqual(["2024-11-10 90", 45 * 60_000]);
  }));
  it("gives an event that can be stored in other zones too", () => {
    for (const zone of ["Europe/Rome", "Australia/Lord_Howe", "Asia/Kolkata"]) inZone(zone, () => {
      const [c] = plan([stored("a", {})]).copies;
      expect(c && [wall(c.value.start), eventProblem(c.value)]).toEqual(["2024-02-13 540", null]);
    });
  });
});

describe("the weeks", () => {
  it("starts with the week shown, or the last one before it with a single event of this person's", () => {
    const events = [stored("old", { start: on(1, 9), end: on(1, 10) }), stored("weekly", { repeat: "weekly" }), stored("theirs", { host: asha, start: on(13, 9), end: on(13, 10) })];
    const at = (shown: number, list = events) => firstWeek({ stored: list, me, allMine: false, shown, weekStart: 1 });
    expect(dayKey(at(on(12)))).toBe("2024-01-29");
    expect(at(on(5), [stored("a", {})])).toBe(on(5));
    expect(at(on(5), [])).toBe(on(5));
    expect(at(on(5), [stored("later", { start: on(20, 9), end: on(20, 10) })])).toBe(on(5));
  });
  it("copies into the next week, or this one when that is over", () => {
    expect(weeksInto(on(5), on(7, 9), 1)[0]).toBe(on(12));
    expect(weeksInto(addDays(on(5), -28), on(7, 9), 1)[0]).toBe(on(5));
    expect(weeksInto(on(19), on(7, 9), 1)[0]).toBe(on(26));
    expect(weeksFrom(on(5), addDays(on(5), -140))[0]).toBe(addDays(on(5), -140));
    expect(weeksFrom(on(5), on(5))).toHaveLength(13);
  });
  it("says which is this week and the next", () => {
    expect(weekOption(on(5), on(7, 9))).toMatch(/^This week, /);
    expect(weekOption(on(12), on(7, 9))).toMatch(/^Next week, /);
    // The words come first and the year is left out, so the week is read whole in a narrow box even over New Year.
    expect(weekOption(new Date(2026, 11, 27).getTime(), new Date(2026, 11, 24, 9).getTime())).toMatch(/^Next week, (?!.*202)/);
    expect(weekOption(addDays(on(5), -364), on(7, 9))).toContain("2023");
  });
});

it("says what became of the rest when only some were added", () => {
  expect(partSaid({ added: 2, queued: 0, of: 3, why: "Not allowed." })).toBe("Added 2 of 3 events. 1 could not be added: Not allowed. It is still ticked, so you can try again.");
  expect(partSaid({ added: 0, queued: 2, of: 2, why: "" })).toBe("Added 0 of 2 events. 2 wait to sync and are not confirmed yet.");
});

it("starts off", () => {
  expect(labsOf({}).repeatWeek).toBe(false);
  expect(labsOf({ labsRepeatWeek: true }).repeatWeek).toBe(true);
});
