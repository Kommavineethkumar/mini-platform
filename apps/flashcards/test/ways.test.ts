import { describe, expect, it } from "vitest";
import { WAY_MAX, wayEntry, wayProblem, waysOf } from "../src/ways";

const CARD = "card00", at = (id: string, by: string, text: string, seq: number, who = "Asha") => ({ id, by, seq, value: { text, who } });

describe("a way to remember a card", () => {
  it("is a short line with the name of who wrote it, on a card of the deck", () => {
    const good = { text: "It sounds like pan.", who: "Asha" };
    expect(wayProblem(wayEntry(CARD, "u-1"), good)).toBeNull();
    for (const [id, v] of [["w:card00", good], ["w::u1", good], ["w:No!:u1", good], ["c:card00", good], ["w:card00:u1", null], ["w:card00:u1", { ...good, text: "" }], ["w:card00:u1", { ...good, text: "two\nlines" }],
      ["w:card00:u1", { ...good, text: "x".repeat(WAY_MAX + 1) }], ["w:card00:u1", { ...good, who: "" }]] as const) expect(wayProblem(id, v), JSON.stringify([id, v])).not.toBeNull();
  });
  it("counts in the name of who wrote it only, the oldest first", () => {
    const all = [at("w:card00:ben", "ben", "second", 9, "Ben"), at("w:card00:asha", "asha", "first", 3), at("w:card00:cy", "asha", "not Cy's", 1, "Cy"), at("w:card01:asha", "asha", "another card", 2)];
    expect(waysOf(all, CARD)).toEqual([{ text: "first", who: "Asha", by: "asha" }, { text: "second", who: "Ben", by: "ben" }]);
  });
});
