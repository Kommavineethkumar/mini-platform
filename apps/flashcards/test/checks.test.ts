import { describe, expect, it } from "vitest";
import { checkEntry, checkOf, checkProblem, isAsked, leftProblem } from "../src/checks";
import { indexProblem, saying } from "../src/team";
import { WAY_MAX } from "../src/ways";

const CARD = "card00", pair = { front: "Price of a seat", back: "$8" }, as = saying(pair);
const ask = { ask: "It went up in May.", from: "ben", who: "Ben", as }, right = { right: 20_811, from: "asha", who: "Asha", as };

describe("asking if a card is still right", () => {
  it("is a question in a line or without words, or the day somebody said yes, never both", () => {
    for (const v of [ask, { ...ask, ask: "" }, right]) expect(checkProblem(checkEntry(CARD), v), JSON.stringify(v)).toBeNull();
    for (const [id, v] of [["q:No!", ask], ["w:card00:u1", ask], ["q:card00", null], ["q:card00", { ...ask, ...right }], ["q:card00", { from: "ben", who: "Ben", as }], ["q:card00", { ...ask, ask: "x".repeat(WAY_MAX + 1) }],
      ["q:card00", { ...ask, ask: "two\nlines" }], ["q:card00", { ...ask, who: "" }], ["q:card00", { ...ask, from: "" }], ["q:card00", { ...ask, as: "" }], ["q:card00", { ...right, right: 1.5 }]] as const) expect(checkProblem(id, v), JSON.stringify([id, v])).not.toBeNull();
    expect(leftProblem("w:card00:u1", { text: "A rhyme.", who: "Asha" })).toBeNull();
  });
  it("is about what the card said then: once it says something else, neither stands", () => {
    const at = (value: unknown) => [{ id: checkEntry(CARD), value }];
    expect(checkOf(at(ask), CARD, pair)).toEqual(ask); expect(isAsked(checkOf(at(ask), CARD, pair))).toBe(true); expect(isAsked(checkOf(at(right), CARD, pair))).toBe(false);
    expect(checkOf(at(ask), CARD, { ...pair, back: "$10" })).toBeUndefined(); expect(checkOf(at(right), CARD, { ...pair, back: "$10" })).toBeUndefined(); expect(checkOf(at(ask), "card01", pair)).toBeUndefined();
  });
  it("is counted on the list of decks only while there is one", () => {
    const head = { name: "Prices", from: "u1", who: "Asha" };
    expect(indexProblem("q:asha00000001", { ...head, asked: 2 })).toBeNull();
    for (const asked of [0, -1, 1.5, "2", undefined]) expect(indexProblem("q:asha00000001", { ...head, asked })).not.toBeNull();
  });
});
