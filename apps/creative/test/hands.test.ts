// Sort together (Labs): reading other people's holds, and deciding what the board draws of them.
import { describe, expect, it } from "vitest";
import { handsOf, HANDS_MAX, holdingText, holdLive, landedIn, parseHold, released, sameHold, sortTogetherLab, unitOf, type HandPeer } from "../src/hands";

const peer = (id: string, hold: unknown, session = `${id}-s`, hue = 1): HandPeer => ({ id, name: id.toUpperCase(), hue, session, live: hold === undefined ? null : { hold } });
const all = () => true;

describe("sort together switch", () => {
  it("is on only when the setting is exactly true", () => {
    expect(sortTogetherLab({ labsSortTogether: true })).toBe(true);
    expect(sortTogetherLab({ labsSortTogether: "true" })).toBe(false);
    expect(sortTogetherLab({})).toBe(false);
    expect(sortTogetherLab(null)).toBe(false);
  });
});

describe("parseHold", () => {
  it("keeps a whole hold", () => {
    expect(parseHold({ card: "c1", lane: "ideas", x: 0.5, y: 0.25, onto: "c2" })).toEqual({ card: "c1", lane: "ideas", x: 0.5, y: 0.25, onto: "c2" });
  });
  it("drops what is odd instead of guessing", () => {
    expect(parseHold(null)).toBeNull();
    expect(parseHold([])).toBeNull();
    expect(parseHold({ card: "" })).toBeNull();
    expect(parseHold({ card: "a b" })).toBeNull();
    expect(parseHold({ card: "x".repeat(257) })).toBeNull();
    // A point off the lane, or a lane that is not a lane id, loses the point but keeps the card.
    expect(parseHold({ card: "c1", lane: "ideas", x: 2, y: 0.5 })).toEqual({ card: "c1", lane: "ideas" });
    expect(parseHold({ card: "c1", lane: "<b>", x: 0.5, y: 0.5 })).toEqual({ card: "c1" });
    // A card cannot be stacked onto itself.
    expect(parseHold({ card: "c1", onto: "c1" })).toEqual({ card: "c1" });
  });
  it("round-trips what this device sends", () => {
    const h = { card: "c1", lane: "ideas", x: 0.123, y: 0.9, onto: "c3" };
    expect(parseHold(holdLive(h).hold)).toEqual(h);
  });
});

describe("sameHold and unitOf", () => {
  it("treats a pointer that barely moved as the same hold", () => {
    expect(sameHold({ card: "a", lane: "l", x: 0.5, y: 0.5 }, { card: "a", lane: "l", x: 0.501, y: 0.502 })).toBe(true);
    expect(sameHold({ card: "a", lane: "l", x: 0.5, y: 0.5 }, { card: "a", lane: "l", x: 0.52, y: 0.5 })).toBe(false);
    expect(sameHold({ card: "a" }, { card: "a", onto: "b" })).toBe(false);
    expect(sameHold(null, null)).toBe(true);
    expect(sameHold(null, { card: "a" })).toBe(false);
  });
  it("brings a point into 0 to 1, three digits", () => {
    expect(unitOf(150, 100, 200)).toBe(0.25);
    expect(unitOf(50, 100, 200)).toBe(0);
    expect(unitOf(500, 100, 200)).toBe(1);
    expect(unitOf(133.33333, 100, 100)).toBe(0.333);
    expect(unitOf(10, 0, 0)).toBe(0);
  });
});

describe("handsOf", () => {
  it("never shows my own hand, in any window", () => {
    expect(handsOf([peer("me", { card: "c1" }, "w1"), peer("me", { card: "c2" }, "w2")], "me", all)).toEqual([]);
  });
  it("shows only cards this board shows, and forgets a target that is not on it", () => {
    const onBoard = (id: string) => id !== "secret";
    expect(handsOf([peer("amy", { card: "secret" })], "me", onBoard)).toEqual([]);
    const [h] = handsOf([peer("amy", { card: "c1", onto: "secret" })], "me", onBoard);
    expect(h?.hold).toEqual({ card: "c1" });
  });
  it("draws one hand per card, in a steady order, at most a few", () => {
    const hands = handsOf([peer("ben", { card: "c1" }, "b"), peer("amy", { card: "c1" }, "a")], "me", all);
    expect(hands.map((h) => h.name)).toEqual(["AMY"]);
    const many = Array.from({ length: 10 }, (_, i) => peer(`p${i}`, { card: `c${i}` }, `s${i}`));
    expect(handsOf(many, "me", all)).toHaveLength(HANDS_MAX);
  });
  it("names someone with no name", () => {
    const [h] = handsOf([{ id: "x", name: "  ", hue: 0, live: { hold: { card: "c1" } } }], "me", all);
    expect(h?.name).toBe("Someone");
  });
});

describe("landing", () => {
  const hand = (card: string, onto?: string) => ({ key: "a", id: "amy", name: "Amy", hue: 2, hold: onto ? { card, onto } : { card } });
  it("finds the hands that let go over a card", () => {
    expect(released([hand("c1", "c2")], [])).toHaveLength(1);
    expect(released([hand("c1")], [])).toEqual([]);
    expect(released([hand("c1", "c2")], [hand("c1", "c3")])).toEqual([]);
  });
  it("lands in the stack only once the board shows the card under that stack", () => {
    const tops = new Map([["c1", "c9"], ["c2", "c9"]]);
    expect(landedIn(hand("c1", "c2"), (id) => tops.get(id) ?? id)).toBe("c9");
    expect(landedIn(hand("c1", "c2"), (id) => id)).toBeNull();
    expect(landedIn(hand("c1"), (id) => id)).toBeNull();
  });
  it("says who is moving what", () => {
    expect(holdingText("Amy", "Hack week")).toBe("Amy is moving Hack week");
    expect(holdingText("Amy", null)).toBe("Amy is moving a card");
  });
});

describe("gathers", () => {
  it("reads a gather, dropping anything odd, and caps its cards", async () => {
    const { parseGather, GATHER_CARDS_MAX } = await import("../src/hands");
    expect(parseGather({ top: "c1", cards: ["c2", "c2", "c1", "bad id", 4], name: "  Hack \n days " })).toEqual({ top: "c1", cards: ["c2"], name: "Hack days" });
    expect(parseGather({ top: "c1", cards: [] })).toBeNull();
    expect(parseGather({ top: "c1" })).toBeNull();
    expect(parseGather(["c1"])).toBeNull();
    const many = Array.from({ length: 30 }, (_, i) => `k${i}`);
    expect(parseGather({ top: "c1", cards: many })?.cards).toHaveLength(GATHER_CARDS_MAX);
  });

  it("lists other people's groups on this board only, and finds the cards that landed", async () => {
    const { gathersOf, gatheredIn, gatherLive } = await import("../src/hands");
    const on = (id: string) => id !== "gone";
    const peers = [
      { id: "me", name: "Rico", hue: 1, live: { gather: { top: "c1", cards: ["c2"] } } },
      { id: "amy", name: "Amy", hue: 2, session: "a", live: { gather: { top: "c1", cards: ["gone", "c2"] } } },
      { id: "bo", name: " ", hue: 3, session: "b", live: { gather: { top: "gone", cards: ["c3"] } } },
    ];
    const list = gathersOf(peers, "me", on);
    expect(list).toHaveLength(1);
    expect(list[0]?.gather.cards).toEqual(["c2"]);
    expect(gatherLive("c1", ["c1", "c2", "c3"], " Hack ")).toEqual({ top: "c1", cards: ["c2", "c3"], name: "Hack" });
    const under = new Map([["c2", "c1"]]);
    expect(gatheredIn({ top: "c1", cards: ["c2", "c3"] }, (id) => under.get(id) ?? id)).toEqual(["c2"]);
  });
});
