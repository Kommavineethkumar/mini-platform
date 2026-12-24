import { describe, expect, it } from "vitest";
import { foundElsewhere, nearestTime, searchSaid, whenFound } from "../src/elsewhere";
import { dayKey, expandEvents, type ScheduleEvent, type Stored } from "../src/model";

const at = (y: number, m: number, d: number, h = 10) => new Date(y, m - 1, d, h).getTime();
const now = at(2024, 2, 5, 9);
const host = { id: "u1", name: "Rico" };
const stored = (id: string, start: number, o: Partial<ScheduleEvent> = {}, own = false): Stored =>
  ({ id, private: own, readOnly: false, value: { title: id, kind: "meeting", start, end: start + 3_600_000, host, attendees: [], ...o } });
const day = (s: Stored) => { const o = nearestTime(s, now); return o && dayKey(o.value.start); };

describe("the time of an event a search leads to", () => {
  it("is the only time of a single event, past or to come", () => {
    expect(day(stored("a", at(2023, 11, 3)))).toBe("2023-11-03");
    expect(day(stored("a", at(2026, 1, 12)))).toBe("2026-01-12");
  });

  it("is the next time of a series, today included, however far off", () => {
    expect(day(stored("a", at(2024, 1, 1), { repeat: "weekly" }))).toBe("2024-02-05");
    expect(day(stored("a", at(2020, 1, 31), { repeat: "yearly" }))).toBe("2025-01-31");
    expect(day(stored("a", at(2024, 5, 1), { repeat: "daily" }))).toBe("2024-05-01");
    expect(day(stored("a", at(2024, 1, 1), { repeat: "weekly", skipped: ["2024-02-05", "2024-02-12"] }))).toBe("2024-02-19");
  });

  it("is the last time of a series that is over, and none when every date of it was deleted", () => {
    expect(day(stored("a", at(2024, 1, 1), { repeat: "weekly", until: "2024-01-20" }))).toBe("2024-01-15");
    expect(day(stored("a", at(2024, 1, 1), { repeat: "daily", count: 3 }))).toBe("2024-01-03");
    expect(nearestTime(stored("a", at(2024, 1, 1), { repeat: "daily", count: 1, skipped: ["2024-01-01"] }), now)).toBeNull();
  });
});

describe("what a search finds away from the days on screen", () => {
  const week = { start: at(2024, 2, 5, 0), end: at(2024, 2, 12, 0) };
  const all = [
    stored("dentist old", at(2023, 6, 1)), stored("dentist last", at(2024, 1, 9)), stored("dentist next", at(2024, 3, 4)), stored("dentist soon", at(2024, 2, 13)),
    stored("dentist here", at(2024, 2, 7)), stored("lunch", at(2024, 3, 1)), stored("dentist weekly", at(2024, 1, 2), { repeat: "weekly" }),
  ];
  const find = (list = all) => foundElsewhere(list, expandEvents(list, week), (e) => e.title.includes("dentist"), now).map((o) => o.eventId);

  it("lists what is to come soonest first, then what was latest first, and nothing that is on screen", () => {
    expect(find()).toEqual(["dentist soon", "dentist next", "dentist last", "dentist old"]);
  });

  it("tells an Only me event from a shared one with the same id", () => {
    expect(find([stored("dentist here", at(2024, 2, 7)), stored("dentist here", at(2024, 4, 1), {}, true)])).toEqual(["dentist here"]);
  });
});

it("names the year only when it is another one", () => {
  expect(whenFound(at(2024, 3, 4), now)).not.toContain("2024");
  expect(whenFound(at(2025, 3, 4), now)).toContain("2025");
});

it("says what a search came to", () => {
  expect(searchSaid("", 3, 0)).toBe("");
  expect(searchSaid("plan", 1, 0)).toBe("1 event matches “plan”.");
  expect(searchSaid("plan", 2, 3)).toBe("2 events here and 3 at other times match “plan”.");
  expect(searchSaid("plan", 0, 1)).toBe("Nothing here matches “plan”. 1 event at other times.");
  expect(searchSaid("plan", 0, 0)).toBe("No events match “plan”.");
});
