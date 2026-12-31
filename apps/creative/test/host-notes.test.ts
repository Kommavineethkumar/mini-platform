// @vitest-environment happy-dom
// How it went, for the host (Labs): the pure reading of a session once it has ended.
import { beforeEach, describe, expect, it } from "vitest";
import { addSeen, balanceOf, hostNotesLab, hostNotesOf, loadSeen, NO_NAMES_BALANCE, notesText, openingLine, readSeen, saveSeen, SEEN_MAX, type NotesInput } from "../src/hostNotes";
import { voteId, reactId, stackId, type Entry, type Item, type Person } from "../src/model";

const T0 = 1_700_000_000_000;
const MIN = 60_000;
const ana: Person = { id: "a", name: "Ana" };
const ben: Person = { id: "b", name: "Ben" };
const cy: Person = { id: "c", name: "Cy" };
const dee: Person = { id: "d", name: "Dee" };
const card = (id: string, by: Person, at: number, lane = "ideas", text = `Card ${id}`): Entry<Item> => ({ id, value: { t: "card", text, lane, by, at } });
const vote = (c: string, by: Person, at: number): Entry<Item> => ({ id: voteId(c, by.id), value: { t: "vote", card: c, by, at } });
const react = (c: string, by: Person, at: number): Entry<Item> => ({ id: reactId(c, by.id, "love"), value: { t: "react", card: c, kind: "love", by, at } });
const stack = (c: string, onto: string, by: Person, at: number): Entry<Item> => ({ id: stackId(c), value: { t: "stack", card: c, onto, by, at } });
const input = (entries: Entry<Item>[], more: Partial<NotesInput> = {}): NotesInput => ({ entries, kind: "brainstorm", startedAt: T0, endedAt: T0 + 30 * MIN, host: ana, seen: [], veiled: false, ...more });

describe("the switch", () => {
  it("is on only when the setting is exactly true", () => {
    expect(hostNotesLab({ labsHostNotes: true })).toBe(true);
    expect(hostNotesLab({ labsHostNotes: "yes" })).toBe(false);
    expect(hostNotesLab(null)).toBe(false);
  });
});

describe("who took part", () => {
  it("counts who came, wrote, voted and only watched, in the order they joined in, the host first", () => {
    const notes = hostNotesOf(input([
      card("x", ben, T0 + 2 * MIN), card("y", ana, T0 + 5 * MIN), vote("x", cy, T0 + 10 * MIN),
    ], { seen: [ana, ben, cy, dee] }));
    expect(notes.takers.map((t) => t.name)).toEqual(["Ana", "Ben", "Cy", "Dee"]);
    expect([notes.came, notes.wrote, notes.voted, notes.watched]).toEqual([4, 2, 1, 1]);
    expect(notes.takers.find((t) => t.id === "d")?.weight).toBe(0);
    expect(notes.takers.find((t) => t.id === "b")?.weight ?? 0).toBeGreaterThan(notes.takers.find((t) => t.id === "c")?.weight ?? 1);
    expect(openingLine(notes)).toBe("It ran for 30 minutes. 4 people came, 2 added cards, 1 voted and 1 watched.");
  });

  it("reads only what happened while it ran, and says how many cards were there before", () => {
    const notes = hostNotesOf(input([card("old", ben, T0 - 5 * MIN), card("late", cy, T0 + 40 * MIN), card("in", ana, T0 + MIN)]));
    expect(notes.before).toBe(1);
    expect(notes.wrote).toBe(1);
    expect(notes.takers.map((t) => t.name)).toEqual(["Ana"]);
  });
});

describe("cards with no name to them", () => {
  it("does not say that nobody wrote, nor who only watched, and shows every face alike", () => {
    const unsigned = (id: string, at: number): Entry<Item> => ({ id, value: { t: "card", text: `Card ${id}`, lane: "ideas", anon: true, at } });
    const notes = hostNotesOf(input([unsigned("x", T0 + MIN), unsigned("y", T0 + 2 * MIN), card("z", dee, T0 + 3 * MIN), vote("x", cy, T0 + 10 * MIN)], { seen: [ana, ben, cy, dee] }));
    expect(openingLine(notes)).toBe("It ran for 30 minutes. 4 people came and 1 voted.");
    expect(notes.balance.text).toBe(NO_NAMES_BALANCE);
    expect(notes.takers.map((t) => t.name)).toEqual(["Ana", "Ben", "Cy", "Dee"]);
    expect(new Set(notes.takers.map((t) => t.weight)).size).toBe(1);
    expect(notes.next.join(" ")).not.toMatch(/watched|quiet minutes/);
  });
});

describe("balance", () => {
  it("is level when everyone added something and no one carried the room", () => {
    expect(balanceOf([2, 3, 2]).level).toBe("even");
    expect(balanceOf([2, 3, 2]).tilt).toBeLessThanOrEqual(2);
  });
  it("leans when a few people wrote most of the cards, and names nobody", () => {
    const b = balanceOf([9, 6, 0, 0, 1, 0]);
    expect(b.level).toBe("few");
    expect(b.tilt).toBeGreaterThanOrEqual(9);
    expect(b.text).toBe("Most cards came from a few people: 15 cards of 16 from two of the 6 here.");
  });
  it("has nothing to read for one person", () => {
    expect(balanceOf([4]).level).toBe("alone");
  });
});

describe("what drew people in", () => {
  it("counts different people around a card, not votes, and never the card's own writer", () => {
    const notes = hostNotesOf(input([
      card("x", ana, T0 + MIN, "ideas", "Pizza Fridays"), card("y", ben, T0 + 2 * MIN, "shortlist", "Quiet room"), card("z", cy, T0 + 3 * MIN),
      vote("x", ben, T0 + 4 * MIN), react("x", cy, T0 + 5 * MIN), stack("z", "x", dee, T0 + 6 * MIN), vote("x", ana, T0 + 7 * MIN),
      vote("y", ana, T0 + 8 * MIN),
    ]));
    expect(notes.drew).toEqual([
      { id: "x", text: "Pizza Fridays", lane: "Ideas", people: 3 },
      { id: "y", text: "Quiet room", lane: "Shortlist", people: 1 },
    ]);
  });
  it("stays hidden while the votes are, and leaves reactions out of the flow", () => {
    const notes = hostNotesOf(input([card("x", ana, T0 + MIN), vote("x", ben, T0 + 4 * MIN), react("x", cy, T0 + 5 * MIN)], { veiled: true }));
    expect(notes.drew).toEqual([]);
    expect(notes.drewNote).toMatch(/still hidden/);
    expect(notes.bars.reduce((s, b) => s + b.votes, 0)).toBe(1);
    expect(notes.moments.some((m) => m.startsWith("Votes began"))).toBe(false);
  });
});

describe("how it flowed and what to try next", () => {
  it("says when the first card and the first vote came, and a quiet stretch", () => {
    const notes = hostNotesOf(input([
      card("a", ana, T0 + 30_000), card("b", ben, T0 + 2 * MIN), card("c", ben, T0 + 3 * MIN),
      vote("a", ben, T0 + 21 * MIN), vote("b", ana, T0 + 22 * MIN),
    ], { seen: [ana, ben] }));
    expect(notes.bars).toHaveLength(12);
    expect(notes.moments).toContain("The first card went up within a minute.");
    expect(notes.moments).toContain("Votes began at minute 22.");
    expect(notes.moments.some((m) => m.includes("quiet stretch of about 18 minutes in the middle"))).toBe(true);
  });
  it("suggests a writing round when a few voices carried it, and asks quieter people in, two ideas at most", () => {
    const cards = Array.from({ length: 8 }, (_, i) => card(`k${i}`, i % 2 ? ana : ben, T0 + (i + 1) * MIN));
    const notes = hostNotesOf(input(cards, { seen: [ana, ben, cy, dee, { id: "e", name: "Eve" }] }));
    expect(notes.balance.level).toBe("few");
    expect(notes.next).toHaveLength(2);
    expect(notes.next[0]).toMatch(/writing round/);
    expect(notes.next[1]).toMatch(/only watched/);
  });
  it("says so kindly when it flowed well", () => {
    const notes = hostNotesOf(input([card("a", ana, T0 + MIN), card("b", ben, T0 + 2 * MIN), vote("a", ben, T0 + 3 * MIN), vote("b", ana, T0 + 4 * MIN)]));
    expect(notes.next).toEqual(["This one flowed well. Doing the same again is a fine plan."]);
  });
  it("copies as plain text", () => {
    const notes = hostNotesOf(input([card("a", ana, T0 + MIN, "ideas", "Tea"), vote("a", ben, T0 + 2 * MIN)], { seen: [ben] }));
    const text = notesText("Offsite", notes);
    expect(text.split("\n")[0]).toBe("How it went: Offsite");
    expect(text).toContain("- Tea (Ideas, 1 person)");
  });
});

describe("who was here, on this device", () => {
  beforeEach(() => localStorage.clear());
  it("adds new people, keeps names fresh, and returns the same list when nothing changed", () => {
    const one = addSeen([], [ana, ben]);
    expect(one).toEqual([ana, ben]);
    expect(addSeen(one, [ben])).toBe(one);
    expect(addSeen(one, [{ id: "b", name: "Benji" }])).toEqual([ana, { id: "b", name: "Benji" }]);
  });
  it("keeps at most SEEN_MAX people and reads back only valid ones", () => {
    const many = Array.from({ length: SEEN_MAX + 5 }, (_, i) => ({ id: `p${i}`, name: `P${i}` }));
    expect(addSeen([], many)).toHaveLength(SEEN_MAX);
    expect(readSeen('[{"id":"a","name":"Ana"},{"id":5},"x"]')).toEqual([ana]);
    expect(readSeen("not json")).toEqual([]);
    saveSeen("s1", [ana]);
    expect(loadSeen("s1")).toEqual([ana]);
  });
});
