// Who has room, day by day (Labs), the pure part: what Schedule shares about the people of a board, and never what an event is about.
import { describe, expect, it } from "vitest";
import type { Task } from "../src/core";
import { asOfDay, awayLine, awayWhenDue, awayWords, busyTimes, cellOf, cellWords, coverThen, daysAsked, daysShown, joined, neverOpened, readAhead, shortLength } from "../src/roomAhead";

const today = "2026-12-24"; // a Thursday
const people = [{ id: "zoe", name: "Zoe" }, { id: "ana", name: "Ana" }, { id: "s1", name: "Sam" }, { id: "s2", name: "sam " }];
const read = (o: object) => readAhead({ events: [], truncated: false, ...o }, people, "ana", today);
const due = (day: string | null): Task => ({ id: "t", due: day }) as Task;
const ev = (o: object) => ({ title: "Secret launch", start: "2026-12-24T10:00", end: "2026-12-24T11:30", day: "2026-12-24", host: "Zoe", people: ["Ana", "Sam"], ...o });

describe("readAhead", () => {
  it("asks for two weeks, today first", () => expect(daysAsked(today)).toEqual({ from: "2026-12-24", to: "2027-01-06", limit: 100, ids: true }));
  it("counts a meeting for its host and everyone asked, joined with the busy time they share, and keeps no title", () => {
    const a = read({ events: [ev({}), ev({ start: "2026-12-24T11:00", end: "2026-12-24T12:00", people: ["Ana"], answers: { coming: [], maybe: [], cannot: ["Ana"], noAnswer: [] } })], othersBusy: [{ person: "Zoe", start: "2026-12-24T14:00", end: "2026-12-24T15:00" }] });
    expect(a?.by.get("zoe")?.busy.get(today)).toEqual([{ from: 600, to: 720 }, { from: 840, to: 900 }]);
    expect(a?.by.get("ana")?.busy.get(today)).toEqual([{ from: 600, to: 690 }]); // the one she cannot make is not hers
    expect(JSON.stringify([...(a?.by ?? [])].map(([k, v]) => [k, v.away, [...v.busy]]))).not.toContain("Secret");
  });
  it("leaves out what only the reader sees, a whole day, and a name two people share", () => {
    const a = read({ events: [ev({ busy: true, host: undefined, people: undefined }), ev({ private: true, host: "Ana", people: [] }), ev({ start: "2026-12-25T00:00", end: "2026-12-26T00:00" })], away: [{ person: "Sam", from: today, to: today }], othersBusy: [{ person: "Sam", start: "2026-12-24T14:00", end: "2026-12-24T15:00" }, { person: "Somebody else", start: "2026-12-24T14:00", end: "2026-12-24T15:00" }] });
    expect(a?.by.size).toBe(0);
  });
  it("splits a night over its two days, and leaves out days before today", () => {
    const a = read({ events: [ev({ start: "2026-12-23T22:00", end: "2026-12-24T01:00", people: [] }), ev({ start: "2026-12-28T23:00", end: "2026-12-29T00:30", people: [] })] });
    expect([...(a?.by.get("zoe")?.busy ?? [])]).toEqual([["2026-12-24", [{ from: 0, to: 60 }]], ["2026-12-28", [{ from: 1380, to: 1440 }]], ["2026-12-29", [{ from: 0, to: 30 }]]]);
  });
  it("knows the reader's own days away without a name, and says nothing when one name is away twice at once", () => {
    const a = read({ away: [{ person: "Annie", from: "2026-12-28", to: "2026-12-29", yours: true, cover: "Zoe" }, { person: "Zoe", from: "2026-12-24", to: "2026-12-26" }, { person: "Zoe", from: "2026-12-26", to: "2026-12-30" }] });
    expect(a?.by.get("ana")?.away).toEqual([{ from: "2026-12-28", to: "2026-12-29", cover: "Zoe", coverId: "zoe" }]);
    expect(a?.by.get("zoe")?.away).toEqual([]);
  });
  it("goes by id where Schedule gives one: two people of one name, somebody it has no name for, and who covers", () => {
    const a = read({
      away: [{ person: "Sam", id: "s1", from: today, to: "2026-12-25", cover: "", coverId: "acct_1/s2" }, { person: "", id: "acct_1/zoe", from: "2026-12-24", to: "2026-12-28", coverId: "ana" }, { person: "Zoe", id: "zoe", from: "2026-12-28", to: "2026-12-30" }],
      othersBusy: [{ person: "Sam", id: "s2", start: "2026-12-24T09:00", end: "2026-12-24T10:00" }, { person: "", id: "zoe", start: "2026-12-24T09:00", end: "2026-12-24T09:30" }],
    });
    expect(a?.by.get("s1")).toEqual({ away: [{ from: today, to: "2026-12-25", cover: "sam", coverId: "s2" }], busy: new Map() });
    expect([...(a?.by.get("s2")?.busy ?? [])]).toEqual([[today, [{ from: 540, to: 600 }]]]);
    // The same person twice at once is still one person.
    expect(a?.by.get("zoe")?.away).toEqual([{ from: "2026-12-24", to: "2026-12-28", cover: "Ana", coverId: "ana" }, { from: "2026-12-28", to: "2026-12-30", cover: "" }]);
    expect(a?.by.get("zoe")?.busy.size).toBe(1);
  });
  it("names who covers on the day a task is due, unless they are not on this board, are away as well, or are said to cover for themselves", () => {
    const span = (person: string, id: string, coverId: string, to = "2026-12-28") => ({ person, id, from: today, to, coverId, cover: "" });
    const a = read({ away: [span("Zoe", "zoe", "ana")] });
    expect([coverThen("zoe", null, a, today), coverThen("zoe", "2026-12-28", a, today), coverThen("zoe", "2026-12-29", a, today), coverThen("ana", null, a, today), coverThen("zoe", null, null, today)]).toEqual(["ana", "ana", null, null, null]);
    expect(coverThen("zoe", null, read({ away: [span("Zoe", "zoe", "ana"), span("Ana", "ana", "s1", "2026-12-25")] }), today)).toBeNull();
    for (const id of ["gone", "zoe", "acct_1/nobody"]) expect(coverThen("zoe", null, read({ away: [span("Zoe", "zoe", id)] }), today)).toBeNull();
  });
  it("gives nobody the days of somebody who is not on the board, whatever they are called", () => {
    expect(read({ away: [{ person: "Zoe", id: "gone", from: today, to: today }], othersBusy: [{ person: "Ana", id: "gone", start: "2026-12-24T09:00", end: "2026-12-24T10:00" }] })?.by.size).toBe(0);
  });
  it("says which day an old answer is from, and nothing of one from today or that is no day", () => {
    const of = (asOf: unknown) => read({ asOf })?.asOf;
    expect([of("2026-12-18T17:05"), of("2026-12-24T01:00"), of("soon"), of(5), of(undefined)]).toEqual(["2026-12-18", undefined, undefined, undefined, undefined]);
    expect(asOfDay("2026-12-18")).toBe("Fri, Dec 18");
  });
  it("says nothing of anybody where this team's schedule was never opened, and tells that apart from no answer", () => {
    expect(read({ unopened: true })).toBeNull();
    expect([neverOpened({ events: [], unopened: true }), neverOpened({ events: [] }), neverOpened(null)]).toEqual([true, false, false]);
  });
  it("says how far it knows when there was more than one answer holds, and nothing at all from a refusal", () => {
    expect(read({ events: [ev({}), ev({ start: "2026-12-29T09:00", end: "2026-12-29T10:00" })], truncated: true })?.until).toBe("2026-12-29");
    expect(read({ othersBusy: Array.from({ length: 100 }, () => ({ person: "Zoe", start: "2026-12-30T09:00", end: "2026-12-30T10:00" })) })?.until).toBe("2026-12-30");
    expect(read({})?.until).toBeNull();
    for (const bad of [null, "no", {}, { events: [], problem: "Not now" }, { events: [], incomplete: true }]) expect(readAhead(bad, people, "ana", today)).toBeNull();
  });
});

describe("the days and the words", () => {
  it("shows weekdays, and a weekend day only when something is on it", () => {
    const plain = daysShown(today, [], null).map((d) => d.day.slice(5));
    expect(plain).toEqual(["12-24", "12-25", "12-28", "12-29", "12-30", "12-31", "01-01", "01-04", "01-05", "01-06"]);
    expect(daysShown(today, [due("2026-12-26")], null).map((d) => d.day)).toContain("2026-12-26");
    expect(daysShown(today, [due("2027-03-01"), due(null)], null)).toHaveLength(10);
    expect(daysShown("2026-12-26", [], null)[0]).toEqual({ day: "2026-12-26", today: true, week: false });
    expect(daysShown(today, [], null).filter((d) => d.week).map((d) => d.day)).toEqual(["2026-12-28", "2027-01-04"]);
  });
  it("puts a day in words", () => {
    const a = read({ events: [ev({})], away: [{ person: "Zoe", from: "2026-12-28", to: "2026-12-30", cover: "Ana" }] });
    expect(cellWords(cellOf(today, [due(today), due(today)], "zoe", a), true)).toBe("busy 1 hr 30 min, 2 tasks due");
    expect(cellWords(cellOf("2026-12-29", [], "zoe", a), true)).toBe("away, Ana covers");
    expect(cellWords(cellOf("2026-12-31", [], "zoe", a), true)).toBe("nothing shared");
    expect(cellWords(cellOf("2026-12-31", [], null, null), false)).toBe("nothing due");
    expect(cellWords(cellOf("2026-12-31", [], "zoe", a && { ...a, until: "2026-12-31" }), true)).toBe("meetings not known this far ahead");
    expect(awayLine("zoe", a, today)).toBe("Away Dec 28 to Dec 30, Ana covers");
    expect(awayLine("ana", a, today)).toBe("");
    expect([awayWords({ from: today, to: today, cover: "" }, today), awayWords({ from: "2026-12-20", to: "2026-12-29", cover: "" }, today), awayWords({ from: "2026-12-28", to: "2026-12-28", cover: "" }, today)]).toEqual(["Away today", "Away through Tue, Dec 29", "Away Mon, Dec 28"]);
    expect([awayWhenDue("zoe", "2026-12-29", a, today), awayWhenDue("zoe", null, a, today), awayWhenDue("zoe", "2020-01-01", a, "2026-12-28")]).toEqual(["Away when it is due", "Away Dec 28 to Dec 30, Ana covers", "Away through Wed, Dec 30"]);
  });
  it("says lengths and times shortly", () => {
    expect([45, 60, 90, 100, 480].map(shortLength)).toEqual(["45m", "1h", "1.5h", "1.5h", "8h"]);
    expect(busyTimes([{ from: 600, to: 690 }, { from: 1380, to: 1440 }], "en-US")).toBe("10 AM to 11:30 AM, 11 PM to midnight");
    expect(joined([{ from: 5, to: 9 }, { from: 1, to: 5 }, { from: 20, to: 30 }, { from: 21, to: 22 }])).toEqual([{ from: 1, to: 9 }, { from: 20, to: 30 }]);
  });
});
