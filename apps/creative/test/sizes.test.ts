import { describe, expect, it } from "vitest";
import { cardOf, sayStep } from "../src/history";
import { removalOf, validEntry, type Card, type CardView, type Entry, type Item, type Person } from "../src/model";
import { copiesOf } from "../src/copyCards";
import { copiedSize, newSizing, pickId, sizeId, sizeLine, sizesOf, sizeText, SIZING_ID, spreadOf, spreadText, splitSize, stepFrom, tableOf, totalOf, totalText, turned, usualScale, type CardSize, type Scale, type Sizing } from "../src/sizes";

const ANA: Person = { id: "u_ana", name: "Ana" }, BEN: Person = { id: "u_ben", name: "Ben" }, KIM: Person = { id: "u_kim", name: "Kim" };
const card = (id: string): Entry<Item> => ({ id, value: { t: "card", text: `Card ${id}`, lane: "ideas", by: ANA, at: 1 } });
const size = (id: string, scale: Scale, s: string, at = 5): Entry<Item> & { value: CardSize } => ({ id: sizeId(id), value: { t: "size", card: id, scale, size: s, people: 2, by: ANA, at } });
const pick = (by: Person, p: string, turn = 100, at = 1): Entry<Item> => ({ id: pickId(by.id), value: { t: "sizepick", turn, pick: p, by, at } });
const round = (o: Partial<Sizing> = {}): Sizing => ({ ...newSizing("points", ["a", "b", "c"], ANA, 100), ...o });

describe("what a room may hold", () => {
  it("takes a round, a choice and a size, each at its own place", () => {
    expect(validEntry(SIZING_ID, round())).toBeNull();
    expect(validEntry(SIZING_ID, round({ on: "" }))).toBeNull();
    expect(validEntry(pickId("u_ana"), pick(ANA, "5").value)).toBeNull();
    expect(validEntry(pickId("u_ana"), pick(ANA, "?").value)).toBeNull();
    expect(validEntry(sizeId("a"), size("a", "days", "0.5").value)).toBeNull();
  });
  it("refuses what does not belong", () => {
    expect(validEntry(pickId("u_ben"), pick(ANA, "5").value)).not.toBeNull();
    expect(validEntry(sizeId("b"), size("a", "points", "5").value)).not.toBeNull();
    expect(validEntry(sizeId("a"), size("a", "points", "4").value)).not.toBeNull();
    expect(validEntry(sizeId("a"), size("a", "shirts", "5").value)).not.toBeNull();
    expect(validEntry(sizeId("a"), card("a").value)).not.toBeNull();
    expect(validEntry("x", round())).not.toBeNull();
    expect(validEntry(SIZING_ID, round({ on: "z" }))).not.toBeNull();
    expect(validEntry(SIZING_ID, round({ cards: ["a", "a"] }))).not.toBeNull();
    expect(validEntry(SIZING_ID, { ...round(), note: "x" })).not.toBeNull();
  });
});

describe("a card's size", () => {
  it("is read, and stays the same map while nothing in it changed", () => {
    const one = sizesOf([card("a"), size("a", "points", "5"), size("gone", "points", "3")]);
    expect([...one.keys()]).toEqual(["a"]);
    expect(sizesOf([card("a"), card("b"), size("a", "points", "5")], one)).toBe(one);
    expect(sizesOf([card("a"), size("a", "points", "8")], one)).not.toBe(one);
  });
  it("is said in words, and adds up", () => {
    expect([sizeText("points", "1"), sizeText("points", "0"), sizeText("days", "0.5"), sizeText("days", "2"), sizeText("shirts", "M")]).toEqual(["1 point", "0 points", "½ day", "2 days", "Size M"]);
    const of = (...x: [Scale, string][]) => totalText(x.map(([scale, s]) => ({ scale, size: s })));
    expect(of(["points", "5"], ["points", "8"])).toBe("13 points");
    expect(of(["points", "1"])).toBe("1 point");
    expect(of(["days", "0.5"])).toBe("½ day");
    expect(of(["days", "0.5"], ["days", "3"], ["points", "2"])).toBe("2 points · 3½ days");
    expect(of(["shirts", "L"], ["shirts", "S"], ["shirts", "S"])).toBe("2 S, 1 L");
    expect(totalOf([{ id: "a" }, { id: "b" }], sizesOf([card("a"), card("b"), size("a", "points", "5")]))).toEqual({ text: "5 points", without: 1 });
    expect(totalOf([{ id: "b" }], new Map())).toBeNull();
  });
  it("is a line of its own under its card, and comes out of it again", () => {
    expect(sizeLine(size("a", "shirts", "M").value)).toBe("Size: M");
    expect(splitSize(["Size: 5 points", "A note"])).toEqual({ size: "5 points", rest: ["A note"] });
    expect(splitSize(["Size: big enough for ten"])).toEqual({ size: null, rest: ["Size: big enough for ten"] });
  });
  it("goes with its card: deleted with it, copied with it, and named in the list of changes", () => {
    expect(removalOf([card("a"), size("a", "points", "5"), size("b", "points", "5")], "a").map((o) => o.id)).toEqual(["a", "size:a"]);
    const view = { id: "a", card: card("a").value as Card, votes: 0, voters: [], mine: false } as unknown as CardView;
    const made = copiesOf([view], "brainstorm", BEN, 50, () => "new", undefined, sizesOf([card("a"), size("a", "points", "5")]));
    expect(made[0]?.more).toEqual([{ op: "set", id: "size:new", value: expect.objectContaining({ card: "new", size: "5" }) }]);
    expect(validEntry("size:new", made[0]?.more?.[0]?.value)).toBeNull();
    expect(copiedSize(undefined, "x", 1)).toEqual([]);
    const touch = { id: "size:a", after: size("a", "points", "5").value };
    expect(cardOf(touch)).toBe("a");
    expect(sayStep({ touches: [touch], at: 1 }, (l) => l, () => "Card a").what).toBe("agreed 5 points for");
  });
  it("offers the scale used last", () => {
    expect(usualScale(new Map())).toBe("points");
    expect(usualScale(sizesOf([card("a"), card("b"), size("a", "points", "5", 5), size("b", "days", "2", 9)]))).toBe("days");
  });
});

describe("the table", () => {
  const here = [ANA, BEN, KIM];
  it("says who has chosen and never what, until the sizes are shown", () => {
    const entries = [pick(ANA, "5"), pick(BEN, "13"), pick(KIM, "8", 90)];
    const t = tableOf(entries, round(), here, ANA.id);
    expect([t.chosen, t.waiting, t.open, t.mine]).toEqual([2, 1, false, "5"]);
    expect(t.seats.map((s) => [s.person.name, s.chose, s.pick])).toEqual([["Ana", true, "5"], ["Ben", true, null], ["Kim", false, null]]);
    expect(t.spread).toBeNull();
    expect(JSON.stringify(t)).not.toContain('"13"');
  });
  it("lines them up from small to large once they are shown", () => {
    const t = tableOf([pick(ANA, "13"), pick(BEN, "?"), pick(KIM, "2")], round({ shown: true }), here, ANA.id);
    expect(t.seats.map((s) => s.pick)).toEqual(["2", "13", "?"]);
    expect(t.spread?.how).toBe("far");
  });
  it("counts someone who chose and left, and opens at once for one person alone", () => {
    expect(tableOf([pick(BEN, "3")], round(), [ANA], ANA.id).seats.length).toBe(2);
    expect(tableOf([pick(BEN, "3")], round(), [ANA], ANA.id).open).toBe(false);
    expect(tableOf([], round(), [ANA], ANA.id)).toMatchObject({ alone: true, open: false });
    expect(tableOf([pick(ANA, "3")], round(), [ANA], ANA.id)).toMatchObject({ alone: true, open: true, mine: "3" });
  });
  it("names who might explain, and says when it is close or agreed", () => {
    const says = (names: boolean, ...c: [Person, string][]) => spreadText("points", spreadOf("points", c.map(([by, p]) => ({ by, pick: p }))), ANA.id, names);
    expect(says(true, [ANA, "2"], [BEN, "13"], [KIM, "3"])).toBe("You chose 2, Ben chose 13. Hear from both before you agree.");
    expect(says(true, [ANA, "2"], [BEN, "3"])).toBe("You chose 2, Ben chose 3. That is close.");
    expect(says(true, [ANA, "5"], [BEN, "5"], [KIM, "5"])).toBe("All 3 agree: 5 points.");
    expect(says(true, [ANA, "5"], [BEN, "5"])).toBe("Both agree: 5 points.");
    expect(says(true, [ANA, "5"], [BEN, "5"], [KIM, "?"])).toBe("The others agree: 5 points. Kim is not sure.");
    expect(says(true, [ANA, "?"], [BEN, "?"])).toContain("Nobody is sure");
    const quiet = says(false, [ANA, "2"], [BEN, "13"], [KIM, "?"]);
    expect(quiet).toBe("Far apart: from 2 to 13. Ask what makes it small, and what makes it large. 1 not sure.");
    expect(says(true, [ANA, "5"])).toBe("");
  });
  it("offers what most chose, the larger of two that are level", () => {
    const likely = (...p: string[]) => spreadOf("points", p.map((x, i) => ({ by: { id: String(i), name: "N" }, pick: x }))).likely;
    expect(likely("3", "3", "8")).toBe("3");
    expect(likely("3", "8")).toBe("8");
    expect(likely("?")).toBeNull();
  });
  it("goes on past cards that are gone, and starts every turn anew", () => {
    const s = round();
    expect(stepFrom(s, 1, (id) => id !== "b")).toBe("c");
    expect(stepFrom({ ...s, on: "c" }, 1, () => true)).toBe("");
    expect(stepFrom({ ...s, on: "c" }, -1, () => true)).toBe("b");
    expect(turned({ ...s, shown: true }, "b", 50)).toMatchObject({ on: "b", turn: 101, shown: false });
  });
});
