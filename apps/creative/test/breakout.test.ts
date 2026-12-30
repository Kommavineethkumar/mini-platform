// Breakout groups (Labs): the tables as pure functions. What a breakout may hold in a session's room, how people are
// dealt, who sits where once people move, which cards each table wrote, what a seated person's board leaves out, the
// order the tables' cards come back in, and the words the session hears.
import { describe, expect, it } from "vitest";
import { itemProblem, validEntry, type Entry, type Item } from "../src/model";
import {
  addTime, backOrder, backText, BREAKOUT_ID, breakoutLab, breakoutOf, breakoutOn, bringBack, cardTables, deal, fillOf, fillText, joinId,
  joinsOf, MAX_BREAKOUT_MS, movesBefore, namesText, newBreakout, peopleAt, seatsOf, seatText, startText, wasId, withNote, withoutOtherTables, withTopics,
  type Breakout, type BreakoutJoin,
} from "../src/breakout";

const me = { id: "me", name: "Rico" };
const ben = { id: "ben", name: "Ben" };
const asha = { id: "asha", name: "Asha" };
const kai = { id: "kai", name: "Kai" };
const lee = { id: "lee", name: "Lee" };
const people = [me, ben, asha, kai, lee];
// A fixed "random": always the first choice, so the shuffle is the same every time.
const zero = () => 0;
const b: Breakout = {
  t: "breakout",
  groups: [
    { id: "g0", name: "Ember", hue: 0, people: [ben, asha] },
    { id: "g1", name: "Fern", hue: 2, people: [kai, lee] },
  ],
  starts: 1000, ends: 601_000, by: me, at: 1000,
};
const card = (id: string, by: typeof me, at: number): Entry<Item> => ({ id, value: { t: "card", text: `Card ${id}`, lane: "ideas", by, at } });
const join = (by: typeof me, group: string, at: number): BreakoutJoin => ({ t: "bjoin", group, by, at });

describe("breakout groups", () => {
  it("is on only when the setting is exactly true", () => {
    expect(breakoutLab({ labsBreakout: true })).toBe(true);
    expect(breakoutLab({ labsBreakout: "true" })).toBe(false);
    expect(breakoutLab(undefined)).toBe(false);
  });

  it("is stored only under its own id, with sound tables and times", () => {
    expect(itemProblem(b)).toBeNull();
    expect(validEntry(BREAKOUT_ID, b)).toBeNull();
    expect(validEntry("c1", b)).not.toBeNull();
    expect(validEntry(BREAKOUT_ID, card("c1", me, 5).value)).not.toBeNull();
    expect(itemProblem({ ...b, ends: b.starts })).not.toBeNull();
    expect(itemProblem({ ...b, ends: b.starts + MAX_BREAKOUT_MS + 1 })).not.toBeNull();
    expect(itemProblem({ ...b, groups: b.groups.slice(0, 1) })).not.toBeNull();
    // One person at two tables, or two tables with one id, is not a breakout.
    expect(itemProblem({ ...b, groups: [b.groups[0], { ...b.groups[1], people: [ben] }] })).not.toBeNull();
    expect(itemProblem({ ...b, groups: [b.groups[0], { ...b.groups[1], id: "g0" }] })).not.toBeNull();
    expect(itemProblem({ ...b, extra: 1 })).not.toBeNull();
  });

  it("keeps each move under its own person", () => {
    const j = join(ben, "g1", 2000);
    expect(itemProblem(j)).toBeNull();
    expect(validEntry(joinId("ben"), j)).toBeNull();
    expect(validEntry(joinId("asha"), j)).not.toBeNull();
    expect(validEntry("ben", j)).not.toBeNull();
  });

  it("deals everyone once, in tables that differ by one at most, leaving a floating host out", () => {
    const groups = deal([...people, ben], 2, zero);
    expect(groups.map((g) => g.people.length).sort()).toEqual([2, 3]);
    expect(new Set(groups.flatMap((g) => g.people.map((p) => p.id))).size).toBe(5);
    const floating = deal(people, 3, Math.random, "me");
    expect(floating.flatMap((g) => g.people).some((p) => p.id === "me")).toBe(false);
    expect(floating.map((g) => g.people.length).sort()).toEqual([1, 1, 2]);
    expect(deal(people, 1, zero)).toHaveLength(2);
    expect(new Set(deal(people, 6, zero).map((g) => g.hue)).size).toBe(6);
  });

  it("gives tables a card to start from, one each in turn", () => {
    const groups = withTopics(deal(people, 3, zero), ["First", "Second"]);
    expect(groups.map((g) => g.topic)).toEqual(["First", "Second", undefined]);
  });

  it("starts, gets more time, takes a note and comes back", () => {
    const n = newBreakout(b.groups, 10, me, 5000, "  What would make it twice as good? ");
    expect(n.ends - n.starts).toBe(600_000);
    expect(n.question).toBe("What would make it twice as good?");
    expect(itemProblem(n)).toBeNull();
    expect(addTime(n, me, 6000).ends).toBe(n.ends + 120_000);
    expect(withNote(n, "  pick your best one  ", me, 7000).note).toEqual({ text: "pick your best one", at: 7000 });
    expect(withNote(n, "   ", me, 7000)).toBe(n);
    const back = bringBack(n, me, 8000);
    expect(breakoutOn(back, 8000)).toBe(false);
    expect(breakoutOn(n, 8000)).toBe(true);
    expect(breakoutOn(n, 4000)).toBe(false);
  });

  it("seats people by the deal, then by the moves made since it", () => {
    const joins = new Map([["me", join(me, "g1", 2000)], ["ben", join(ben, "g1", 3000)], ["kai", join(kai, "g0", 500)]]);
    const seats = seatsOf(b, joins);
    expect(seats.get("me")?.id).toBe("g1");
    expect(seats.get("ben")?.id).toBe("g1");
    // A move made before this breakout began does not count.
    expect(seats.get("kai")?.id).toBe("g1");
    expect(peopleAt(b, joins).get("g1")!.map((p) => p.id)).toEqual(["kai", "lee", "me", "ben"]);
    expect(peopleAt(b, joins).get("g0")!.map((p) => p.id)).toEqual(["asha"]);
  });

  it("knows which table wrote each card, and leaves other tables out of a seated board", () => {
    const entries: Entry<Item>[] = [
      card("old", ben, 500), card("e1", ben, 2000), card("f1", kai, 2500), card("e2", asha, 3000), card("late", ben, 700_000),
      { id: BREAKOUT_ID, value: b },
    ];
    const tables = cardTables(entries, breakoutOf(entries), joinsOf(entries));
    expect([...tables].map(([id, g]) => `${id}:${g.id}`)).toEqual(["e1:g0", "f1:g1", "e2:g0"]);
    expect(withoutOtherTables(entries, tables, "g0").map((e) => e.id)).toEqual(["old", "e1", "e2", "late", BREAKOUT_ID]);
    expect(withoutOtherTables(entries, tables, "all")).toBe(entries);
    expect(withoutOtherTables(entries, new Map(), "g0")).toBe(entries);
    const fills = fillOf(tables, entries);
    expect(fills.get("g0")).toEqual({ cards: 2, writers: 2 });
    expect(fillText(fills.get("g1"))).toBe("1 card from 1 person");
    expect(fillText(undefined)).toBe("No cards yet");
    const order = backOrder(entries, tables, b);
    expect([...order].map(([id, o]) => `${id}:${o.table}.${o.i}`)).toEqual(["e1:0.0", "e2:0.1", "f1:1.0"]);
    expect(backText(b, fills)).toBe("Everyone is back. 2 tables brought 3 cards.");
    expect(backText(b, new Map())).toBe("Everyone is back. No table wrote a card.");
  });

  it("leaves the cards somebody wrote at the table they wrote them at when they move to another", () => {
    const entries: Entry<Item>[] = [
      card("before", ben, 2000), card("after", ben, 4000), card("shared", me, 2000), card("mine", me, 5000),
      { id: joinId("ben"), value: join(ben, "g1", 3000) }, { id: joinId("me"), value: join(me, "g1", 3000) }, { id: BREAKOUT_ID, value: b },
    ];
    const tables = cardTables(entries, b, joinsOf(entries));
    // Someone who came late and sat at no table yet wrote for everyone.
    expect([...tables].map(([id, g]) => `${id}:${g.id}`)).toEqual(["before:g0", "after:g1", "mine:g1"]);
    expect(withoutOtherTables(entries, tables, "g0").flatMap((e) => (e.value.t === "card" ? [e.id] : []))).toEqual(["before", "shared"]);
  });

  it("keeps each card at its table through several moves, the way one press after another writes them", () => {
    let entries: Entry<Item>[] = [{ id: BREAKOUT_ID, value: b }, card("first", ben, 1500)];
    const put = (id: string, value: Item) => { expect(validEntry(id, value)).toBeNull(); entries = [...entries.filter((e) => e.id !== id), { id, value }]; };
    const move = (group: string, at: number) => { const was = movesBefore(b, joinsOf(entries).get("ben"), ben, at); if (was) put(wasId("ben"), was); put(joinId("ben"), join(ben, group, at)); };
    // A move from an earlier breakout counts for nothing in this one.
    move("g1", 500);
    move("g1", 2000); entries.push(card("second", ben, 2500));
    move("g0", 3000); entries.push(card("third", ben, 3500));
    move("g1", 4000); entries.push(card("fourth", ben, 4500));
    expect([...cardTables(entries, b, joinsOf(entries))].map(([id, g]) => `${id}:${g.id}`)).toEqual(["first:g0", "second:g1", "third:g0", "fourth:g1"]);
    expect(joinsOf(entries).get("ben")?.before).toEqual([{ group: "g1", at: 2000 }, { group: "g0", at: 3000 }]);
    // Only a person's own moves, under their own name.
    const was = movesBefore(b, joinsOf(entries).get("ben"), ben, 5000) as Item;
    expect(validEntry(wasId("asha"), was)).not.toBeNull();
    expect(validEntry(wasId("ben"), { ...was, moves: [{ group: "x", at: 1 }] } as never)).not.toBeNull();
  });

  it("says where each person sits in plain words", () => {
    expect(namesText(["Asha", "Ben", "Kai", "Lee"])).toBe("Asha, Ben and 2 others");
    expect(seatText(b.groups[0], [ben, asha], "ben")).toBe("You're at Ember with Asha.");
    expect(seatText(b.groups[0], [ben], "ben")).toBe("You're at Ember on your own for now.");
    expect(startText(b, b.groups[1], [kai, lee], "kai")).toBe("Breakout groups have started: 2 tables for 10 minutes. You're at Fern with Lee.");
    expect(startText(b, null, [], "me", true)).toMatch(/floating between the tables/);
    expect(startText(b, null, [], "zed")).toMatch(/Pick a table to join/);
  });
});
