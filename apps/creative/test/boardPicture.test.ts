// The small picture of a board (boardPicture.ts): it is the real board, and it never says what the session keeps to itself.
import { describe, expect, it } from "vitest";
import { LANE_CARDS, pictureOf, pictureWords, wrapped } from "../src/boardPicture";
import { hiddenCard, calmCardId } from "../src/calm";
import { RULES_ID, type Entry, type Item } from "../src/model";
import { laneEntryId } from "../src/laneItems";
import { parkId } from "../src/park";
import { newRound, ROUND_ID } from "../src/round";

const NOW = 1_800_000_000_000, amy = { id: "amy", name: "Amy" }, ben = { id: "ben", name: "Ben" };
const card = (id: string, text: string, o: object = {}): Entry<Item> => ({ id, value: { t: "card", text, lane: "ideas", by: amy, at: NOW - 1000, ...o } as Item });
const vote = (c: string, by = amy): Entry<Item> => ({ id: `v:${c}:${by.id}`, value: { t: "vote", card: c, by, at: NOW } as Item });
const texts = (p: ReturnType<typeof pictureOf>) => p.lanes.map((l) => l.cards.map((c) => c.text ?? "(back)"));

it("draws the lanes and cards as the board has them, in the order people gave them", () => {
  const p = pictureOf([card("a", "One"), card("b", "Two", { at: NOW - 900 }), card("c", "Go", { lane: "decided", label: "action" }), vote("c"), vote("c", ben)], "brainstorm", NOW, { "place:b": NOW - 2000 });
  expect(p.lanes.map((l) => l.title)).toEqual(["Ideas", "Shortlist", "Decided"]);
  expect(texts(p)).toEqual([["Two", "One"], [], ["Go"]]);
  expect(p.lanes[2]?.cards[0]).toMatchObject({ label: "action", votes: 2 });
  expect(pictureWords(p)).toBe("The board: Ideas 2, Shortlist 0, Decided 1");
  const many = pictureOf(Array.from({ length: 20 }, (_, i) => card(`c${i}`, `Card ${i}`)), "brainstorm", NOW);
  expect([many.lanes[0]?.cards.length, many.lanes[0]?.more]).toEqual([LANE_CARDS, 20 - LANE_CARDS]);
});

it("has the session's own lanes: their names, colours and order", () => {
  const lane = { id: laneEntryId("ideas"), value: { t: "lane", title: "Wild ideas", color: "teal", pos: 99_000_000, gone: "", by: amy, at: NOW } as Item };
  const p = pictureOf([card("a", "One"), lane], "brainstorm", NOW);
  expect(p.lanes.map((l) => l.title)).toEqual(["Shortlist", "Decided", "Wild ideas"]);
  expect(p.lanes[2]).toMatchObject({ color: "teal", cards: [{ text: "One" }] });
});

describe("what a picture never says", () => {
  it("a card in the Parking lot", () => {
    const p = pictureOf([card("a", "Here"), card("b", "Later"), { id: parkId("b"), value: { t: "park", card: "b", by: amy, at: NOW } as Item }], "brainstorm", NOW);
    expect(texts(p)[0]).toEqual(["Here"]);
  });
  it("the words of a card in a writing round, also to its writer, until the round is over", () => {
    const round = newRound(5, amy, NOW - 60_000), entries = [card("old", "Before", { at: NOW - 90_000 }), card("mine", "Secret plan"), card("anon", "Secret too", { by: undefined, anon: true }), { id: ROUND_ID, value: round as Item }];
    const p = pictureOf(entries, "brainstorm", NOW);
    expect(texts(p)).toEqual([["Before", "(back)", "(back)"], [], []]);
    expect(JSON.stringify(p)).not.toContain("Secret");
    expect([p.down, p.until]).toEqual([2, round.ends]);
    expect(pictureWords(p)).toContain("2 cards are face down");
    expect(texts(pictureOf(entries, "brainstorm", round.ends))[0]).toHaveLength(3);
    expect(pictureOf(entries, "brainstorm", round.ends).down).toBe(0);
  });
  it("a card written at a breakout table, until everyone is back", () => {
    const b = { t: "breakout", starts: NOW - 60_000, ends: NOW + 60_000, groups: [{ id: "t1", name: "One", people: [amy] }, { id: "t2", name: "Two", people: [ben] }], by: amy, at: NOW - 60_000 };
    const entries = [card("a", "At our table"), { id: "breakout", value: b as unknown as Item }];
    expect(texts(pictureOf(entries, "brainstorm", NOW))[0]).toEqual(["(back)"]);
    expect(texts(pictureOf(entries, "brainstorm", NOW + 60_000))[0]).toEqual(["At our table"]);
  });
  it("votes while they are hidden: no count, and no other order", () => {
    const p = pictureOf([card("a", "One"), card("b", "Two", { at: NOW - 900 }), vote("b"), { id: RULES_ID, value: { t: "rules", votes: 3, hidden: true, by: amy, at: NOW } as Item }], "brainstorm", NOW);
    expect(p.lanes[0]?.cards).toEqual([{ id: "a", text: "One" }, { id: "b", text: "Two" }]);
  });
  it("a card the host hid, or anyone's name", () => {
    const p = pictureOf([card("a", "Rude words"), card("b", "Fine", { by: ben }), { id: calmCardId("a"), value: hiddenCard("a", { by: amy }, ben, NOW) as unknown as Item }, vote("b")], "brainstorm", NOW);
    expect(texts(p)[0]).toEqual(["Fine"]);
    expect(JSON.stringify(p)).not.toMatch(/Rude|Amy|Ben|amy|ben/);
  });
});

it("cuts words into the lines of a small card", () => {
  expect(wrapped("Team offsite in Lisbon this spring", 12, 2)).toEqual(["Team offsite", "in Lisbon t…"]);
  expect(wrapped("Supercalifragilistic", 8, 3)).toEqual(["Supercal", "ifragili", "stic"]);
  expect([wrapped("", 8, 2), wrapped("One", 8, 1), wrapped("Works well", 6, 1)]).toEqual([[], ["One"], ["Works…"]]);
});
