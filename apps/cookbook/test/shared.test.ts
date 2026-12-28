// The rules of the shared shopping list, without a page or a room.
import { describe, expect, it } from "vitest";
import { backTo, entryProblem, getsKey, gotKey, lineKey, opsBetween, readShared, type SharedEntry, type SharedValue, sharedOut, signed, youGet } from "../src/shared";
import { changeLine, type Line, put, type Shopping, typedNeeds } from "../src/shopping";

const TODAY = "2026-12-24";
const asha = { id: "asha", name: "Asha" }, ben = { id: "ben", name: "Ben" };
let at = 0;
const entry = (id: string, value: unknown, by = "asha"): SharedEntry => ({ id, value: value as SharedValue, by, at: ++at });
const line = (name: string, more = {}) => ({ name, group: "veg", at: 1, parts: [{ text: `2 ${name.toLowerCase()}`, n: 2, who: asha }], ...more });
const list = (...lines: Line[]): Shopping => ({ lines: Object.fromEntries(lines.map((l) => [l.id, l])), meals: {}, groups: {}, known: {} });
const L = (id: string, name: string, more = {}): Line => ({ id, ...line(name), ...more }) as Line;

describe("what is let into the room", () => {
  it("takes a thing and a tick, and refuses what is neither", () => {
    expect(entryProblem(lineKey("a1"), line("Onions"))).toBeNull();
    expect(entryProblem(gotKey("a1"), { name: "Asha" })).toBeNull();
    expect(entryProblem("x:a1", line("Onions"))).toBe("id");
    expect(entryProblem(lineKey("a1"), { ...line("Onions"), name: "" })).toBe("name");
    expect(entryProblem(lineKey("a1"), { ...line("Onions"), name: "x".repeat(81) })).toBe("name");
    expect(entryProblem(lineKey("a1"), line("Onions", { parts: [] }))).toBe("parts");
    expect(entryProblem(lineKey("a1"), line("Onions", { parts: Array.from({ length: 41 }, () => ({ text: "x" })) }))).toBe("parts");
    expect(entryProblem(lineKey("a1"), line("Onions", { parts: [{ text: 5 }] }))).toBe("parts");
    expect(entryProblem(lineKey("a1"), null)).toBe("name");
    expect(entryProblem(gotKey("a1"), { name: 5 })).toBe("name");
    expect(entryProblem(gotKey("a1"), null)).toBe("name");
  });
});

describe("reading it", () => {
  it("says who got a thing by who wrote the tick, and who asked for it", () => {
    const read = readShared([entry(lineKey("a1"), line("Onions")), entry(lineKey("a2"), line("Leeks", { at: 2 })), entry(gotKey("a1"), { name: "Ben" }, "ben")]);
    const mine = sharedOut(read, "ben", TODAY), hers = sharedOut(read, "asha", TODAY);
    expect(hers).toMatchObject({ left: 1, ticked: 1 });
    expect(hers.groups[0]?.items.map((i) => [i.name, i.ticked, i.got, i.for[0]])).toEqual([["Leeks", false, undefined, "2 leeks, added by you"], ["Onions", true, "Ben got it", "2 onions, added by you"]]);
    expect(mine.groups[0]?.items.map((i) => [i.got, i.for[0]])).toEqual([[undefined, "2 leeks, added by Asha"], ["You got it", "2 onions, added by Asha"]]);
    expect(hers.text).toBe("Vegetables and fruit\n- Leeks, 2");
  });
  it("says who gets a thing by who wrote so, until someone got it", () => {
    const will = [entry(lineKey("a1"), line("Onions")), entry(lineKey("a2"), line("Leeks", { at: 2 })), entry(getsKey("a1"), { name: "Ben" }, "ben"), entry(getsKey("a2"), { name: "Ben" }, "ben"), entry(gotKey("a2"), { name: "Asha" })];
    const said = (me: string): unknown => sharedOut(readShared(will), me, TODAY).groups[0]?.items.map((i) => [i.name, i.gets, i.mine, i.got]);
    expect(said("ben")).toEqual([["Onions", "You get it", true, undefined], ["Leeks", undefined, undefined, "Asha got it"]]);
    expect(said("asha")).toEqual([["Onions", "Ben gets it", false, undefined], ["Leeks", undefined, undefined, "You got it"]]);
    expect(entryProblem(getsKey("a1"), { name: "Ben" })).toBeNull(); expect(entryProblem(getsKey("a1"), { name: 5 })).toBe("name");
    expect([youGet(0, 3), youGet(2, 3), youGet(3, 3), youGet(1, 1)]).toEqual(["", "You get 2 of them", "You get all of them", "You get it"]);
  });
  it("leaves out a tick whose thing is gone, and a name that would turn the line about", () => {
    const read = readShared([entry(gotKey("a9"), { name: "Ben" }), entry(lineKey("a1"), line("Onions")), entry(gotKey("a1"), { name: "Ben\u202E\nX" }, "ben")]);
    expect(Object.keys(read.shopping.lines)).toEqual(["a1"]);
    expect(read.got.a1?.name).toBe("Ben X");
  });
});

describe("what a change writes", () => {
  it("writes only what differs: a new thing, one that grew with its base, and one taken off with its tick", () => {
    const was = list(L("a", "Onions"), L("b", "Leeks", { ticked: 5 }), L("c", "Milk")), now = structuredClone(was);
    let n = 0;
    put(now, typedNeeds("3 onions\neggs", {}).map((x) => ({ ...x, ...signed(x, ben) })), () => `n${++n}`, 9);
    delete now.lines.b;
    const ops = opsBetween(was, now, "Ben");
    expect(ops.map((o) => `${o.op} ${o.id}`).sort()).toEqual(["del g:b", "del l:b", "set l:a", "set l:n1"]);
    const grown = ops.find((o) => o.id === "l:a");
    expect(grown).toMatchObject({ base: { parts: [{ n: 2 }] }, value: { parts: [{ n: 2, who: asha }, { n: 3, who: ben }] } });
  });
  it("puts back what was cleared without saying that whoever undid it got it", () => {
    const was = list(L("a", "Onions", { ticked: 5 })), made = list();
    expect(opsBetween(made, backTo(was, made, made), "")).toEqual([{ op: "set", id: "l:a", value: expect.objectContaining({ name: "Onions" }) }, { op: "set", id: "g:a", value: { name: "" } }]);
  });
  it("leaves what someone changed since alone when a change is taken back", () => {
    const was = list(L("a", "Onions")), made = structuredClone(was);
    changeLine(made, made.lines.a as Line, { name: "Red onions" });
    const now = structuredClone(made);
    changeLine(now, now.lines.a as Line, { amount: "5" });
    expect(backTo(was, made, now).lines.a).toEqual(now.lines.a);
    expect(backTo(was, made, made).lines.a).toEqual(was.lines.a);
    // Ticked since by someone: the change goes back, the tick stays.
    const got = structuredClone(made);
    (got.lines.a as Line).ticked = 7;
    expect(backTo(was, made, got).lines.a).toEqual({ ...was.lines.a, ticked: 7 });
  });
  it("keeps whose dish a thing is for when its amount is set by hand, and drops the ids of one's own dishes", () => {
    const p = signed({ text: "200 g paneer", n: 200, unit: "g", src: "meal:m1", dish: "Palak paneer", day: TODAY }, asha);
    expect(p).toEqual({ text: "200 g paneer", n: 200, unit: "g", dish: "Palak paneer", day: TODAY, who: asha });
    const s = list(L("a", "Paneer", { parts: [p] }));
    changeLine(s, s.lines.a as Line, { amount: "400 g" });
    for (const x of s.lines.a?.parts ?? []) if (!x.who) Object.assign(x, signed(x, ben));
    expect(sharedOut({ shopping: s, got: {}, gets: {} }, "ben", TODAY).groups[0]?.items[0]).toMatchObject({ amount: "400 g", for: ["200 g paneer, for Palak paneer (today), added by Asha", "400 g paneer, added by you"] });
  });
});
