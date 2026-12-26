// Looking for the team's things: who is asked, what counts as seen, and how it is said.
import { describe, expect, it } from "vitest";
import { type Check, CHECK_KEY, checkOf, checkText, lookText, lostText, type Seen, seenKey, seenText, tally, tallyText } from "../src/check";
import { addDays } from "../src/days";
import { backBy, entryProblem, type Entry, handTo, type Item, leftOver, morningOf, needsMe, rowsOf, rowText, search, setDown } from "../src/equipment";

const DAY = "2026-12-24", BEFORE = "2026-12-20";
const asha = { id: "u1", name: "Asha", manages: false }, ben = { id: "u2", name: "Ben", manages: false };
const drill: Item = { kind: "item", name: "Drill", place: "Shelf", owner: { id: "u1", name: "Asha" } };
const at = (id: string, value: Entry["value"], by = "u1"): Entry => ({ id, value, seq: 1, by, at: 1 });
const check: Check = { kind: "check", id: "u1", name: "Asha", on: DAY }, asked = at(CHECK_KEY, check);
const seen = (on: string, not?: true): Seen => ({ kind: "seen", id: "u2", name: "Ben", on, ...(not ? { not } : {}) });
const rowOf = (item: Item, more: Entry[] = [], me = asha, today = DAY) => { const r = rowsOf([at("i:1", item), ...more], me.id, today)[0]; if (!r) throw new Error("no row"); return r; };

it("takes only what the app writes", () => {
  expect([entryProblem(CHECK_KEY, check), entryProblem("s:1", seen(DAY)), entryProblem("s:1", seen(DAY, true))]).toEqual([null, null, null]);
  const bad: [string, unknown][] = [[CHECK_KEY, { ...check, on: "soon" }], [CHECK_KEY, { ...check, more: 1 }], ["c:other", check], ["s:", seen(DAY)], ["s:1~2", seen(DAY)], ["s:1", { ...seen(DAY), not: false }], ["s:1", { ...seen(DAY), name: "" }], ["s:1", drill], ["i:1", seen(DAY)]];
  for (const [id, v] of bad) expect(entryProblem(id, v), JSON.stringify([id, v])).not.toBeNull();
  expect(seenKey("i:1")).toBe("s:1");
});

describe("what counts as seen since everyone was asked", () => {
  it("somebody who looked, whoever took it and whoever brought it back; not what was known before", () => {
    const look = (item: Item, more: Entry[] = []) => !!rowOf(item, [asked, ...more]).look;
    expect([look(drill), look(drill, [at("s:1", seen(BEFORE))]), look(handTo(drill, ben, BEFORE))]).toEqual([true, true, true]);
    expect([look(drill, [at("s:1", seen(DAY))]), look(drill, [at("s:1", seen(DAY, true))]), look(handTo(drill, ben, DAY)), look(setDown(handTo(drill, ben, BEFORE), DAY))]).toEqual([false, false, false, false]);
    expect(rowOf(drill).look).toBeUndefined();
  });
  it("an ask nobody ended is over after a while", () => {
    expect(checkOf([asked], addDays(DAY, 30))).toEqual(check);
    expect(checkOf([asked], addDays(DAY, 31))).toBeUndefined();
  });
  it("asks whoever has it, or else whoever looks after it", () => {
    const held = handTo(drill, ben, BEFORE), of = (item: Item, me: typeof asha, more: Entry[] = []) => needsMe(rowOf(item, [asked, ...more], me), me, DAY);
    expect([of(drill, asha), of(drill, ben), of(held, asha), of(held, ben)]).toEqual(["look", null, null, "look"]);
    // What is overdue is asked for first: bringing it back answers both.
    expect(of(backBy(held, BEFORE), ben)).toBe("due");
    // Not found is for the owner to know, unless they said so themselves.
    expect([of(drill, asha, [at("s:1", seen(DAY, true))]), of(drill, ben, [at("s:1", seen(DAY, true))]), of(drill, asha, [at("s:1", { ...seen(DAY, true), id: "u1", name: "Asha" })])]).toEqual(["lost", null, null]);
  });
  it("the morning after is told once, only of what is still to be looked for", () => {
    const all = [at("i:1", drill), at("i:2", drill), at("i:3", handTo(drill, ben, BEFORE)), at("s:2", seen(DAY)), asked], on = (day: string, me = "u1") => morningOf(all, me, day).look;
    expect([on(DAY), on(addDays(DAY, 1)), on(addDays(DAY, 2)), on(addDays(DAY, 1), "u2")]).toEqual([0, 1, 0, 1]);
  });
});

it("forgets when I last saw something once it is no longer shared", () => {
  const mine = at("s:1", seen(DAY), "u2");
  expect([leftOver([mine], "u2", DAY), leftOver([mine], "u1", DAY), leftOver([at("i:1", drill), mine], "u2", DAY)]).toEqual([[mine], [], []]);
});

it("says it in words", () => {
  const lost = rowOf(drill, [at("s:1", seen(BEFORE, true))]), found = rowOf(drill, [at("s:1", seen(DAY))]);
  expect([rowText(lost, asha, DAY), lostText(lost, ben, DAY), seenText(lost, asha, DAY)]).toEqual(["Not found by Ben, 20 Dec · Shelf", "Not found by you, 20 Dec", ""]);
  expect([rowText(found, asha, DAY), lostText(found, asha, DAY), seenText(found, asha, DAY), seenText(found, ben, DAY)]).toEqual(["Free · Shelf", "", "today, by Ben", "today, by you"]);
  expect(seenText(rowOf(handTo(drill, ben, BEFORE)), asha, DAY)).toBe("20 Dec, by Ben");
  expect([search([lost, found], "not found").length, search([found], "lost").length]).toEqual([1, 0]);
  expect([lookText(drill), lookText(handTo(drill, ben, DAY))]).toEqual(["Is it still there?", "Do you still have it?"]);
  expect([checkText(check, ben, DAY), checkText(check, asha, addDays(DAY, 2))]).toEqual(["Asha asks everyone to look for what they have, since today.", "You asked everyone to look for what they have, since 24 Dec."]);
  const rows = rowsOf([asked, at("i:1", drill), at("i:2", drill), at("i:3", drill), at("s:1", seen(DAY, true)), at("s:2", seen(DAY))], "u1", DAY);
  expect([tally(rows), tallyText(tally(rows)), tallyText({ all: 3, left: 0, lost: 0 })]).toEqual([{ all: 3, left: 1, lost: 1 }, "2 of 3 looked for, 1 not found.", "All 3 looked for."]);
  expect([tallyText({ all: 1, left: 0, lost: 0 }), tallyText({ all: 1, left: 0, lost: 1 })]).toEqual(["It was found.", "It was not found."]);
});
