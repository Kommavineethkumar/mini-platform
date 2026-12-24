import { describe, expect, it } from "vitest";
import { type Former, formerOf, keep, KEEP_DAYS, spent, takenOutOf, type Was, wasEntry, wasProblem } from "../src/earlier";

const CARD = "card00", DAY = 20_811, asha = { from: "asha", who: "Asha" }, ben = { from: "ben", who: "Ben" };
const card = (back: string, who = "Asha", fresh = false) => ({ front: "uno", back, who, fresh });
const former = (back: string, who = "Asha", by = "Ben", day = DAY): Former => ({ front: "uno", back, who, by, from: by.toLowerCase(), day });
const entries = (all: Record<string, Was>) => Object.entries(all).map(([id, value], i) => ({ id: wasEntry(id), seq: i + 1, value }));

describe("what a card said before", () => {
  it("is kept when somebody changes it, the newest first and three at most, with who wrote it and who changed it", () => {
    let was = keep(undefined, card("one"), ben, DAY, false);
    expect(was).toEqual({ was: [former("one")] });
    was = keep(was, card("won", "Ben"), asha, DAY + 1, false);
    expect(was?.was).toEqual([former("won", "Ben", "Asha", DAY + 1), former("one")]);
    for (const [i, back] of ["a", "b", "c"].entries()) was = keep(was, card(back), ben, DAY + 2 + i, false);
    expect(was?.was.map((f) => f.back)).toEqual(["c", "b", "a"]);
    expect(wasProblem(wasEntry(CARD), was)).toBeNull();
  });
  it("is not kept while a person puts right what they wrote that day, so what others wrote stays the way back", () => {
    const was = keep(undefined, card("one"), ben, DAY, false);
    expect(keep(was, card("onne", "Ben", true), ben, DAY, false)).toBeUndefined();
    // Taken out is another matter, however new it is.
    expect(keep(was, card("onne", "Ben", true), ben, DAY, true)).toEqual({ was: [former("onne", "Ben"), former("one")], gone: true });
  });
  it("leaves out what the card says now, and has each thing once", () => {
    const was = keep(keep(keep(undefined, card("one"), ben, DAY, false), card("won"), ben, DAY + 1, false), card("one"), ben, DAY + 2, false) as Was;
    expect(was.was.map((f) => f.back)).toEqual(["one", "won"]);
    expect(formerOf(entries({ [CARD]: was }), CARD, { front: "uno", back: "one" }).map((f) => f.back)).toEqual(["won"]);
    expect(formerOf(entries({ [CARD]: was }), "card01", { front: "uno", back: "one" })).toEqual([]);
  });
  it("has the longest cards three times in one entry, and nothing else gets in", () => {
    const long = { ...former("語".repeat(1000)), front: "語".repeat(1000) }, all: Was = { was: [long, long, long], gone: true };
    expect(wasProblem(wasEntry(CARD), all)).toBeNull(); expect(new TextEncoder().encode(JSON.stringify(all)).length).toBeLessThan(32 * 1024);
    for (const [id, v] of [["c:card00", { was: [long] }], ["w:No!", { was: [long] }], ["w:card00", null], ["w:card00", { was: [] }], ["w:card00", { was: [long, long, long, long] }], ["w:card00", { was: [long], gone: 1 }], ["w:card00", { was: [{ ...long, day: 1.5 }] }], ["w:card00", { was: [{ ...long, by: "" }] }], ["w:card00", { was: [{ ...long, front: " x " }] }]] as const) expect(wasProblem(id, v), JSON.stringify([id, v]).slice(0, 80)).not.toBeNull();
  });
});

describe("cards that were taken out", () => {
  const out = (back: string, day = DAY): Was => ({ was: [former(back, "Asha", "Ben", day)], gone: true });
  it("are there for 30 days, the last one first, and not once they are in the deck again", () => {
    const all = entries({ card00: out("a"), card01: { was: [former("b")] }, card02: out("c"), card03: out("d", DAY - KEEP_DAYS) });
    expect(takenOutOf(all, new Set(), DAY).map((c) => [c.card, c.back])).toEqual([["card02", "c"], ["card00", "a"]]);
    expect(takenOutOf(all, new Set(["card02"]), DAY).map((c) => c.card)).toEqual(["card00"]);
    expect(spent(all, DAY)).toEqual(["w:card03"]);
  });
  it("make room for new ones when there are too many, the oldest first", () => {
    const all = entries(Object.fromEntries(Array.from({ length: 1502 }, (_, i) => [`c${String(i).padStart(6, "0")}`, out("x")])));
    expect(spent(all, DAY)).toEqual(["w:c000001", "w:c000000"]);
  });
});
