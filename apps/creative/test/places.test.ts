// The order people give a lane's cards by hand (places.ts).
import { describe, expect, it } from "vitest";
import { boardOf, keepViews, veil, type CardView, type Item } from "../src/model";
import { partText, recapParts } from "../src/recapOrder";
import { arranged, byPlace, NO_PLACES, placeAt, placeIn, placesAt, placesOf, PLACE_STEP } from "../src/places";

const by = { id: "me", name: "Rico" };
const row = (id: string, at: number, lane = "ideas") => ({ id, value: { t: "card", text: id, lane, by, at } as Item });
const rows = [row("a", 1), row("b", 2), row("c", 3), row("d", 4, "decided")];
const board = (places: Record<string, unknown> = {}, byVotes = false, all = rows) => arranged(boardOf(all, "brainstorm", "me", byVotes), placesOf(places), byVotes);
const ideas = (b: ReturnType<typeof board>) => b.lanes[0]?.cards.map((c) => c.id);

describe("places", () => {
  it("are read strictly, beside whatever else the room arranges, and stay the same object while they do not change", () => {
    const read = placesOf({ "place:a": 5, "place:b": "x", "place:c": Number.NaN, "mini.live": { v: 1 } });
    expect([...read]).toEqual([["a", 5]]);
    expect(placesOf({ "place:a": 5, "mini.live": { v: 2 } }, read)).toBe(read);
    expect(placesOf(undefined)).toBe(NO_PLACES);
  });

  it("put a card among the ones written before and after it, and a card written later at the foot", () => {
    expect(ideas(board({ "place:c": 1.5 }))).toEqual(["a", "c", "b"]);
    expect(ideas(board({ "place:c": 1.5 }, false, [...rows, row("e", 9)]))).toEqual(["a", "c", "b", "e"]);
    // Without places the board is the very one that was read.
    const plain = boardOf(rows, "brainstorm", "me");
    expect(arranged(plain, NO_PLACES)).toBe(plain);
    expect(ideas(board({ "place:gone": 1 }))).toEqual(["a", "b", "c"]);
  });

  it("follow the card through hidden votes, redraws, votes first and what is copied", () => {
    const vote = { id: "v:b:me", value: { t: "vote", card: "b", by, at: 5 } as Item };
    expect(ideas(board({ "place:c": 0 }, true, [...rows, vote]))).toEqual(["b", "c", "a"]);
    const now = board({ "place:c": 0 });
    expect(veil(now).lanes[0]?.cards.map(placeIn)).toEqual([0, 1, 2]);
    const next = keepViews(board(), now);
    expect(ideas(next)).toEqual(["c", "a", "b"]);
    expect(recapParts("brainstorm", now).filter((p) => p.id === "ideas").map((p) => partText(p))).toEqual(["## Ideas\n\n- c\n- a\n- b\n"]);
  });

  const place = (cards: CardView[], id: string, index: number) => {
    const others = cards.filter((c) => c.id !== id), put = placeAt(others, id, index);
    return cards.map((c) => (put[c.id] === undefined ? c : { ...c, place: put[c.id] })).sort(byPlace).map((c) => c.id);
  };
  it("are worked out for every spot in a lane", () => {
    const cards = boardOf(rows, "brainstorm", "me").lanes[0]?.cards ?? [];
    expect(place(cards, "c", 0)).toEqual(["c", "a", "b"]);
    expect(place(cards, "c", 1)).toEqual(["a", "c", "b"]);
    expect(place(cards, "a", 2)).toEqual(["b", "c", "a"]);
    expect(placeAt([], "a", 0)).toEqual({});
  });

  it("put several cards side by side, in the order they come", () => {
    const at = (id: string, n: number): CardView => ({ id, card: { t: "card", text: id, lane: "ideas", by: { id: "me", name: "Rico" }, at: n }, votes: 0, mine: false, voters: [] });
    const others = [at("a", 100), at("b", 400)];
    expect(placesAt(others, ["x", "y"], 1)).toEqual({ x: 200, y: 300 });
    expect(placesAt(others, ["x", "y"], 0)).toEqual({ x: 100 - 2 * PLACE_STEP, y: 100 - PLACE_STEP });
    expect(placesAt(others, ["x", "y"], 2)).toEqual({ x: 401, y: 402 });
    expect(placesAt([], ["x"], 0)).toEqual({});
    const tight = placesAt([at("a", 1), at("b", 1)], ["x", "y"], 1);
    expect(Object.keys(tight)).toEqual(["a", "x", "y", "b"]);
  });

  it("lay the lane out afresh when no number is left between two cards, none after its last card", () => {
    const t = 1_760_000_000_000;
    const cards = boardOf([row("a", t), row("b", t), row("c", t + 5)], "brainstorm", "me").lanes[0]?.cards ?? [];
    const put = placeAt(cards.filter((c) => c.id !== "c"), "c", 1);
    expect(put).toEqual({ a: t - 2 * PLACE_STEP, c: t - PLACE_STEP, b: t });
    expect(place(cards, "c", 1)).toEqual(["a", "c", "b"]);
    // Many moves between the same two cards never lose their order.
    let lane = boardOf([row("x", t), row("y", t + 1), row("p", t + 2), row("q", t + 3)], "brainstorm", "me").lanes[0]?.cards ?? [];
    for (let i = 0; i < 60; i++) {
      const id = i % 2 ? "p" : "q", others = lane.filter((c) => c.id !== id), put = placeAt(others, id, 1);
      lane = lane.map((c) => (put[c.id] === undefined ? c : { ...c, place: put[c.id] })).sort(byPlace);
      expect([lane[0]?.id, lane[1]?.id, lane[i === 0 ? 2 : 3]?.id]).toEqual(["x", id, "y"]);
    }
  });
});
