// Your events from other workspaces, the pure part: what is read of the shell's word, the days asked for, and what clashes.
import { describe, expect, it } from "vitest";
import { timesThatSuit } from "../src/findTime";
import { DAYS_MAX, askDays, awayMatches, awayOnDay, clashCount, clashWords, clashesOf, readHidden, readOthers, takenOf, thenSaid, type Taken } from "../src/otherPlaces";
import { openTimes } from "../src/shareFree";
import { USUAL } from "../src/workHours";

const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const P = "p00000000000000aa", A = "p00000000000000bb";
const ev = (o: object = {}) => ({ id: "e1", title: "Dentist", start: on(7, 15), end: on(7, 16), day: "2024-02-07", ...o });
const place = (events: object[], o: object = {}) => ({ key: P, name: "Personal", color: "#34A853", kind: "personal", state: "ok", events, ...o });
const read = (...places: object[]) => readOthers({ places });

describe("what the shell said", () => {
  it("is read as places and the events in them, soonest first", () => {
    const o = read(place([ev({ id: "b", start: on(7, 17), end: on(7, 18) }), ev()]), place([ev({ onlyMe: true, start: on(7, 9), end: on(7, 10) })], { key: A, name: "Atlas", kind: "team" }));
    expect(o.places.map((p) => [p.name, p.color, p.state])).toEqual([["Personal", "#34a853", "ok"], ["Atlas", "#34a853", "ok"]]);
    expect(o.items.map((i) => [i.key, i.place.name, i.onlyMe])).toEqual([[`${A}/e1@2024-02-07`, "Atlas", true], [`${P}/e1@2024-02-07`, "Personal", false], [`${P}/b@2024-02-07`, "Personal", false]]);
  });
  it("is nothing when it is `{}` or does not read, and a part that does not read is left out", () => {
    for (const none of [{}, null, undefined, "x", [], { places: {} }]) expect(readOthers(none)).toEqual({ places: [], items: [] });
    expect(read(place([], { color: "red" }), place([], { color: "#fff;background:url(x)" }), place([], { key: "local:me" }), place([], { name: " " }), place([], { state: "fine" })).places).toEqual([]);
    expect(read(place([ev({ start: "3 PM" }), ev({ end: on(7, 15) }), ev({ day: "2024-02-31" }), ev({ id: "" }), null as never, ev({ id: "ok" }), ev({ id: "ok" })])).items.map((i) => i.id)).toEqual(["ok"]);
    expect(read(place([ev({ title: `a\n${"x".repeat(400)}` })])).items[0]?.title.length).toBeLessThanOrEqual(120);
    expect(read(...Array.from({ length: 40 }, (_, i) => place([], { key: `p${String(i).padStart(16, "0")}` }))).places).toHaveLength(24);
  });
  it("falls on the days it takes, and is found by its title or its place", () => {
    const { items } = read(place([ev({ start: on(7, 23), end: on(8, 1) })]));
    expect([on(6, 0), on(7, 0), on(8, 0), on(9, 0)].map((d) => awayOnDay(items, d).length)).toEqual([0, 1, 1, 0]);
    expect(items.map((i) => [awayMatches(i, "dent"), awayMatches(i, "pers"), awayMatches(i, "zz")])).toEqual([[true, true, false]]);
  });
});

it("asks for the days on screen, with what a dialog looks at, and never for more than 42", () => {
  const week = [on(5, 0), on(11, 0)] as const;
  expect(askDays(...week, null)).toEqual({ from: "2024-02-05", to: "2024-02-11" });
  expect(askDays(...week, { start: on(7, 9), end: on(7, 10) })).toEqual({ from: "2024-02-05", to: "2024-02-11" });
  expect(askDays(...week, { start: on(14, 9), end: on(14, 10) })).toEqual({ from: "2024-02-05", to: "2024-02-14" });
  expect(askDays(...week, { start: on(1, 0), end: on(8, 0) })).toEqual({ from: "2024-02-01", to: "2024-02-11" });
  // Too far apart: what the dialog looks at.
  expect(askDays(...week, { start: new Date(2024, 5, 3).getTime(), end: new Date(2024, 5, 4).getTime() })).toEqual({ from: "2024-06-03", to: "2024-06-03" });
  expect(askDays(on(5, 0), on(60, 0), null).to).toBe("2024-03-17");
  expect(DAYS_MAX).toBe(42);
});

const t = (key: string, title: string, start: number, end: number, where: string | null = null): Taken => ({ key, title, start, end, where });
const dentist = t("d", "Dentist", on(7, 15), on(7, 16), "Personal");

describe("clashes", () => {
  const found = (here: Taken[], away: Taken[], now = on(7, 8)) => clashesOf(here, away, now).map((c) => `${c.a.title}/${c.b.title}`);
  it("are two things at once for a minute or more, one of them elsewhere", () => {
    expect(found([t("r", "Review", on(7, 15, 30), on(7, 17))], [dentist])).toEqual(["Dentist/Review"]);
    expect(found([t("r", "Review", on(7, 16), on(7, 17))], [dentist])).toEqual([]);
    expect(found([t("r", "Review", on(7, 15), on(7, 16)), t("s", "Sync", on(7, 15), on(7, 16))], [])).toEqual([]);
    expect(found([], [dentist, t("k", "Kickoff", on(7, 15, 30), on(7, 16), "Atlas")])).toEqual(["Dentist/Kickoff"]);
  });
  it("leave out what lasts more than 12 hours, what is over, and the same thing kept twice", () => {
    expect(found([t("r", "Offsite", on(7, 0), on(8, 0))], [dentist])).toEqual([]);
    expect(found([t("r", "Review", on(7, 15), on(7, 17))], [dentist], on(7, 16))).toEqual([]);
    expect(found([t("r", "dentist", on(7, 15), on(7, 16))], [dentist])).toEqual([]);
  });
  it("are said on both sides, in words", () => {
    const words = clashWords(clashesOf([t("r", "Review", on(7, 15), on(7, 17))], [dentist, t("k", "Kickoff", on(7, 16), on(7, 17), "Atlas")], on(7, 8)), true);
    expect(words.get("r")).toBe("Clashes with Dentist in Personal, 3 – 4 PM, and 1 more");
    expect(words.get("d")).toBe("Clashes with Review here, 3 – 5 PM");
    expect([clashCount(2, "week", true), clashCount(1, "week", false), clashCount(1, "day", true), clashCount(3, "month", true)]).toEqual(["2 clashes this week", "1 clash in the week shown", "1 clash today", "3 clashes this month"]);
  });
  it("are said of a time that is being chosen", () => {
    const { items } = read(place([ev()]));
    expect(thenSaid({ title: "Review", start: on(7, 15, 30), end: on(7, 16, 30) }, items, true)).toBe("You have Dentist in Personal then, 3 – 4 PM.");
    expect(thenSaid({ title: "Review", start: on(7, 16), end: on(7, 17) }, items, true)).toBeNull();
    expect(thenSaid({ title: "Dentist", start: on(7, 15), end: on(7, 16) }, items, true)).toBeNull();
  });
});

it("takes its time out of what is offered as open, for this person only", () => {
  const me = { id: "u1", name: "Rico" }, ben = { id: "u3", name: "Ben" }, also = read(place([ev({ start: on(7, 8), end: on(7, 17) })])).items;
  const suit = (people: { id: string; name: string }[], o: object = {}) => timesThatSuit({ occurrences: [], people, me, length: 60 * 60_000, fromDay: on(7, 0), now: on(7, 7), hours: USUAL, ...o })[0]?.start;
  expect(suit([me, ben])).toBe(on(7, 8));
  expect(suit([me, ben], { also })).toBe(on(7, 17));
  expect(suit([ben], { also })).toBe(on(7, 8));
  expect(openTimes({ occurrences: [], also, days: [on(7, 0)], me, shortest: 30, now: on(7, 7), hours: USUAL })).toEqual([{ start: on(7, 17), end: on(7, 18) }]);
  expect(also.map(takenOf)[0]?.where).toBe("Personal");
});

it("keeps only keys of hidden places", () => {
  expect([...readHidden([P, "Personal", 4, null])]).toEqual([P]);
  expect(readHidden({ a: 1 }).size).toBe(0);
});
