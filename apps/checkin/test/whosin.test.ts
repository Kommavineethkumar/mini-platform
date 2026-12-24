// @vitest-environment happy-dom
import { expect, it } from "vitest";
import { readPeople, readSpan, whoLine, whosIn, type Member } from "../src/whosin";
import { body, local, post } from "./labsHarness";

const P = (id: string, name: string): Member => ({ id, name });
const people = [P("u1", "Asha"), P("u2", "Sam"), P("u3", "Sam"), P("u4", "Lee")];
const text = body("- x", "", ""), NOW = local(2026, 12, 10, 9);
const by = (id: string, at: number, who: string, name = "Name") => post(id, at, text, { id: who, name });

it("counts by id, so two people with one name stay two", () => {
  const w = whosIn([by("a", local(2026, 12, 7, 0), "u2"), by("b", NOW - 1, "acct/u1"), by("c", NOW - 2, "u1")], people, "week", NOW);
  expect(whoLine(w, "week")).toBe("2 of 4 this week. Not yet: Lee, Sam");
  expect(w.posted.map(p => p.id)).toEqual(["u1", "u2"]);
  expect(w.notYet?.map(p => p.id)).toEqual(["u4", "u3"]);
});

it("starts the day and the week at the person's own midnight, across clock changes and a new year", () => {
  for (const [y, m, d] of [[2026, 3, 8], [2026, 3, 29], [2026, 10, 25], [2026, 11, 1], [2027, 1, 1]] as const) {
    const now = local(y, m, d, 23), feed = [by("in", local(y, m, d, 0), "u1"), by("out", local(y, m, d, 0) - 1, "u2")];
    expect(whosIn(feed, people, "today", now).posted.map(p => p.id)).toEqual(["u1"]);
    expect(whosIn(feed, people, "week", now).count).toBe(2);
  }
  expect(whosIn([by("sun", local(2026, 12, 6, 23, 59), "u1")], people, "week", NOW).count).toBe(0);
});

it("does not count what Mini posts by itself, or bots", () => {
  const w = whosIn([{ ...by("w", NOW, "u1"), title: "Weekly check 2026-W50: 2 overdue" }, { ...by("r", NOW, "u2"), body: "Release snapshot captured. 1 of 2" }, by("b", NOW, "bot:u1/helper")], people, "week", NOW);
  expect([w.count, w.posted]).toEqual([0, []]);
  expect(whoLine(w, "today")).toBe("0 of 4 today so far");
});

it("calls nobody late when it cannot be sure", () => {
  const some = [by("a", NOW, "u1", "Asha")];
  expect(whoLine(whosIn(some, null, "today", NOW), "today")).toBe("1 today: Asha");
  expect(whoLine(whosIn([], null, "week", NOW), "week")).toBe("No check-ins seen this week yet");
  const unsigned = whosIn([...some, post("x", NOW, text, { name: "Sam" })], people, "week", NOW);
  expect([unsigned.notYet, unsigned.unsigned]).toEqual([null, 1]);
  expect(whoLine(unsigned, "week")).toBe("At least 1 of 4 this week: Asha");
  const full = whosIn(Array.from({ length: 50 }, (_, i) => by(`p${i}`, NOW - i, "u1")), people, "week", NOW);
  expect([full.partial, full.notYet]).toEqual([true, null]);
});

it("lists someone who checked in and is not among the people, without counting them", () => {
  const w = whosIn([by("a", NOW, "gone", "Noor"), by("b", NOW, "u1")], [P("u1", "Asha")], "week", NOW);
  expect([w.count, w.of, w.posted.map(p => p.name)]).toEqual([1, 1, ["Asha", "Noor"]]);
  expect(whoLine(w, "week")).toBe("1 of 1 this week. Everyone has checked in");
});

it("does not wait for who is away all of that time, nor count them", () => {
  const off = new Set(["u2", "u4"]), feed = [by("a", NOW, "u1", "Asha")], w = whosIn(feed, people, "today", NOW, off);
  expect([w.of, w.away.map(p => p.id), w.notYet?.map(p => p.id)]).toEqual([2, ["u4", "u2"], ["u3"]]);
  expect(whoLine(w, "today")).toBe("1 of 2 today. Not yet: Sam");
  expect(whoLine(whosIn([...feed, by("b", NOW, "u3", "Sam")], people, "today", NOW, off), "today")).toBe("2 of 2 today");
  // Whoever checked in all the same has checked in.
  expect(whosIn([by("b", NOW, "u2")], people, "today", NOW, off)).toMatchObject({ count: 1, of: 3 });
  expect(whoLine(whosIn([], [people[1] as Member], "today", NOW, off), "today")).toBe("No check-ins seen today yet");
});

it("keeps the line short", () => {
  const many = Array.from({ length: 9 }, (_, i) => P(`m${i}`, `N${i}`));
  expect(whoLine(whosIn([by("a", NOW, "m0")], many, "week", NOW), "week")).toBe("1 of 9 this week. Not yet: N1, N2, N3 and 5 more");
  expect(whoLine(whosIn([by("a", NOW, "m0")], many.slice(0, 5), "week", NOW), "week")).toBe("1 of 5 this week. Not yet: N1, N2, N3, N4");
});

it("reads only a real list of people, and leaves bots out", () => {
  expect(readPeople({ people: [{ id: "u1", name: " Asha " }, { id: "u1", name: "Asha" }, { id: "bot:u1/x", name: "Bot" }, { id: "b2", name: "B", kind: "bot" }, null, { id: 3, name: "x" }, { id: "u2" }] })).toEqual([P("u1", "Asha")]);
  for (const bad of [null, {}, { people: "x" }, { people: [] }, { people: [null] }]) expect(readPeople(bad)).toBeNull();
  expect([readSpan("today"), readSpan("week"), readSpan({}), readSpan(undefined)]).toEqual(["today", "week", "week", "week"]);
});
