// "Find a time": when nobody on an event is busy, and who is in the way. Fixed clocks, any time zone.
import { describe, expect, it } from "vitest";
import { clashSaid, clashesAt, goesBy, slotLabel, timesThatSuit, unknownHere } from "../src/findTime";
import { openStretches, quarterFrom, samePerson } from "../src/freeTime";
import { labsOf } from "../src/labs";
import { addDays, expandEvents, startOfDay, type Person, type ScheduleEvent, type Stored } from "../src/model";

const me: Person = { id: "u1", name: "Rico" };
const asha: Person = { id: "u2", name: "Asha" };
const ben: Person = { id: "u3", name: "Ben" };
const HOUR = 3_600_000;
// Monday 5 February 2024.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const stored = (id: string, o: Partial<ScheduleEvent>, mine = false): Stored =>
  ({ id, private: mine, readOnly: false, value: { title: id, kind: "meeting", start: on(5, 9), end: on(5, 10), host: me, attendees: [], ...o } });
const suit = (events: Stored[], o: Partial<{ people: Person[]; length: number; fromDay: number; now: number }> = {}) => {
  const now = o.now ?? on(5, 7);
  const fromDay = o.fromDay ?? startOfDay(now);
  return timesThatSuit({ occurrences: expandEvents(events, { start: fromDay, end: addDays(fromDay, 28) }), people: [me, asha], me, length: HOUR, ...o, fromDay, now });
};
const inZone = <T,>(zone: string, run: () => T): T => {
  const prior = process.env.TZ;
  process.env.TZ = zone;
  try { return run(); } finally { if (prior === undefined) delete process.env.TZ; else process.env.TZ = prior; }
};

describe("times that suit everyone", () => {
  it("offers a morning and an afternoon time a day, four in all, in working hours", () => {
    expect(suit([]).map((s) => s.start)).toEqual([on(5, 8), on(5, 12), on(6, 8), on(6, 12)]);
    expect(suit([]).every((s) => s.end - s.start === HOUR)).toBe(true);
  });

  it("goes round everyone's events, hosted or attended, and ignores those of people who are not on it", () => {
    const events = [
      stored("mine", { start: on(5, 8), end: on(5, 9) }),
      stored("hers", { host: ben, attendees: [asha], start: on(5, 9), end: on(5, 12, 30) }),
      stored("other", { host: ben, start: on(5, 12, 30), end: on(5, 18) }),
    ];
    expect(suit(events).map((s) => s.start)).toEqual([on(5, 12, 30), on(6, 8), on(6, 12), on(7, 8)]);
  });

  it("an Only me event makes only this person busy, whoever it names", () => {
    const dentist = stored("dentist", { attendees: [asha], start: on(5, 8), end: on(5, 18) }, true);
    expect(suit([dentist])[0]?.start).toBe(on(6, 8));
    expect(suit([dentist], { people: [ben, asha] })[0]?.start).toBe(on(5, 8));
  });

  it("never offers the past: today starts at the next quarter hour, and a day gone by means from today", () => {
    expect(suit([], { now: on(5, 9, 31) })[0]?.start).toBe(on(5, 9, 45));
    expect(suit([], { now: on(5, 9, 31), fromDay: on(1, 0) })[0]?.start).toBe(on(5, 9, 45));
    expect(suit([], { now: on(5, 17, 20) })[0]?.start).toBe(on(6, 8));
  });

  it("starts from the chosen day and skips the weekend", () => {
    expect(suit([], { fromDay: on(9, 0) }).map((s) => s.start)).toEqual([on(9, 8), on(9, 12), on(12, 8), on(12, 12)]);
    expect(suit([], { fromDay: on(10, 0) })[0]?.start).toBe(on(12, 8));
  });

  it("counts a repeating event on every day it falls, and not on a day that was deleted", () => {
    const daily = stored("standup", { start: new Date(2024, 0, 1, 8).getTime(), end: new Date(2024, 0, 1, 12).getTime(), repeat: "weekdays", skipped: ["2024-02-07"], attendees: [asha] });
    expect(suit([daily]).map((s) => s.start)).toEqual([on(5, 12), on(6, 12), on(7, 8), on(7, 12)]);
  });

  it("fits the whole length and offers nothing when nobody's days ever line up", () => {
    const gap = stored("late", { start: on(5, 10), end: on(5, 18) });
    expect(suit([gap], { length: 3 * HOUR })[0]?.start).toBe(on(6, 8));
    const full = stored("full", { start: on(5, 8), end: on(5, 18), repeat: "weekdays" });
    expect(suit([full])).toEqual([]);
  });

  it.each(["America/New_York", "Europe/London", "Asia/Kolkata", "Australia/Lord_Howe"])("keeps the working day's clock times across a change of clocks in %s", (zone) => inZone(zone, () => {
    // The weeks either side of the March and April changes.
    for (const [m, d] of [[2, 8], [2, 28], [3, 4]] as const) {
      const from = new Date(2024, m, d).getTime();
      const slots = timesThatSuit({ occurrences: [], people: [me], me, length: HOUR, fromDay: from, now: from });
      expect(slots.map((s) => new Date(s.start).getHours())).toEqual([8, 12, 8, 12]);
      expect(slots.map((s) => new Date(s.end).getHours())).toEqual([9, 13, 9, 13]);
    }
  }));

  it("counts a weekly event at its own clock time after the clocks change", () => inZone("America/New_York", () => {
    const weekly = stored("w", { start: new Date(2024, 2, 4, 8).getTime(), end: new Date(2024, 2, 4, 12).getTime(), repeat: "weekly" });
    const monday = new Date(2024, 2, 11).getTime(); // the day after clocks went forward
    const [first] = timesThatSuit({ occurrences: expandEvents([weekly], { start: monday, end: addDays(monday, 28) }), people: [me], me, length: HOUR, fromDay: monday, now: monday });
    expect(new Date(first?.start ?? 0).getHours()).toBe(12);
  }));
});

describe("open stretches and people", () => {
  it("joins what overlaps, clips to the working day, and has none at the weekend", () => {
    const busy = [{ start: on(5, 6), end: on(5, 9) }, { start: on(5, 11), end: on(5, 13) }, { start: on(5, 12), end: on(5, 12, 30) }, { start: on(5, 17), end: on(5, 20) }];
    expect(openStretches(busy, on(5, 0), 0)).toEqual([{ start: on(5, 9), end: on(5, 11) }, { start: on(5, 13), end: on(5, 17) }]);
    expect(openStretches([], on(10, 0), 0)).toEqual([]);
    expect(openStretches([], on(5, 0), on(5, 18))).toEqual([]);
  });
  it("rounds up to a quarter hour and leaves one alone", () => {
    expect(quarterFrom(on(5, 9, 15))).toBe(on(5, 9, 15));
    expect(quarterFrom(on(5, 9, 15) + 1)).toBe(on(5, 9, 30));
    expect(quarterFrom(on(5, 9, 46))).toBe(on(5, 10));
  });
  it("a typed name is the teammate of that name; two teammates of one name are two people", () => {
    expect(samePerson({ id: "name:asha", name: "asha" }, asha)).toBe(true);
    expect(samePerson({ id: "u9", name: "Asha" }, asha)).toBe(false);
  });
});

describe("who is in the way", () => {
  const events = [
    stored("Design review", { host: ben, attendees: [asha], start: on(5, 10), end: on(5, 11) }),
    stored("Dentist", { start: on(5, 10, 30), end: on(5, 11, 30) }, true),
    stored("Planning", { attendees: [asha], start: on(5, 10, 45), end: on(5, 12) }),
    stored("Next", { attendees: [asha], start: on(5, 12), end: on(5, 13) }),
  ];
  it("names the people and the shared title, and never an Only me title", () => {
    const span = { start: on(5, 10), end: on(5, 12) };
    const found = clashesAt(expandEvents(events, span), [me, asha], me, span);
    expect(found.map((c) => clashSaid(c, me))).toEqual([
      "Asha is busy then: Design review", "You are busy then, with an Only me event", "You and Asha are busy then: Planning",
    ]);
    expect(JSON.stringify(found)).not.toContain("Dentist");
  });
  it("counts a long list of people", () => {
    const five = [asha, ben, { id: "a", name: "Chi" }, { id: "b", name: "Dee" }];
    expect(clashSaid({ people: five, title: "All hands" }, me)).toBe("Asha, Ben and 2 others are busy then: All hands");
  });
  it("says what it goes by, and whose time it knows nothing about", () => {
    const people = [me, asha, ben, { id: "name:zed", name: "Zed" }];
    expect(unknownHere([events[0] as Stored], people, me).map((p) => p.name)).toEqual(["Zed"]);
    expect(goesBy({ onlyMe: true, offline: false, unknown: [] })).toBe("Goes by the events on this schedule and your own Only me events. Other calendars are not visible here.");
    expect(goesBy({ onlyMe: false, offline: true, unknown: [ben, asha] })).toBe("Goes by the events on this schedule. Other calendars are not visible here. No event here names Ben or Asha, so nothing is known about their time. You are offline, so the latest changes may be missing.");
  });
  it("labels a slot by its day", () => {
    expect(slotLabel({ start: on(5, 10), end: on(5, 11) }, on(5, 7), false)).toBe("Today, 10:00 – 11:00");
    expect(slotLabel({ start: on(6, 10), end: on(6, 11) }, on(5, 7), true)).toBe("Tomorrow, 10 – 11 AM");
  });
});

it("only a plain true turns the lab on", () => {
  expect(labsOf({ labsFindTime: true }).findTime).toBe(true);
  for (const s of [undefined, null, {}, { labsFindTime: "true" }, { labsFindTime: 1 }]) expect(labsOf(s).findTime).toBe(false);
});
