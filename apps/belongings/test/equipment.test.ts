// The rules of the team's shared things: what may be in the room, who may do what, and how it is said.
import { describe, expect, it } from "vitest";
import { askKey, askOf, backBy, clean, entryProblem, type Entry, handTo, type Item, leftOver, mayHand, mayTake, needsMe, rowsOf, rowText, sameItem, sameWords, search, setDown, stateText, sumText, tell } from "../src/equipment";

const DAY = "2026-12-24";
const asha = { id: "u1", name: "Asha", manages: false }, ben = { id: "u2", name: "Ben", manages: false }, boss = { id: "u9", name: "Root", manages: true };
const who = ({ id, name }: { id: string; name: string }) => ({ id, name });
const drill: Item = { kind: "item", name: "Drill", place: "Shelf", owner: who(asha) };
const at = (id: string, value: Entry["value"], by = "u1", when = 1): Entry => ({ id, value, seq: 1, by, at: when });
const row = (item: Item, me = asha, asks: Entry[] = []) => { const r = rowsOf([at("i:1", item), ...asks], me.id)[0]; if (!r) throw new Error("no row"); return r; };

describe("what may be in the room", () => {
  it("takes what the app writes, and nothing else", () => {
    const full: Item = { ...drill, about: "The key is in the box", ask: true, holder: { ...who(ben), since: "2026-12-01", back: "2027-01-05" }, had: [{ ...who(asha), since: "2026-11-01", until: "2026-11-03" }] };
    expect(entryProblem("i:1", drill)).toBeNull();
    expect(entryProblem("i:1", full)).toBeNull();
    expect(entryProblem("a:1~u2", { kind: "ask", name: "Ben", note: "Friday" })).toBeNull();
    const bad: [string, unknown][] = [
      ["i:1", null], ["i:1", { ...drill, name: "" }], ["i:1", { ...drill, name: "x".repeat(81) }], ["i:1", { ...drill, name: "a\u202Eb" }], ["i:1", { ...drill, price: 3 }], ["i:1", { ...drill, ask: false }],
      ["i:1", { ...drill, owner: "Asha" }], ["i:1", { ...drill, holder: { ...who(ben), since: "soon" } }], ["i:1", { ...drill, had: Array(11).fill({ ...who(ben), since: DAY, until: DAY }) }], ["i:1~2", drill],
      ["a:1", { kind: "ask", name: "Ben" }], ["a:1~u2", { kind: "ask", name: "Ben", more: 1 }], ["a:1~u2", drill], ["x", drill],
    ];
    for (const [id, v] of bad) expect(entryProblem(id, v), JSON.stringify([id, v])).not.toBeNull();
  });
  it("keeps typed words on one line and drops what is hidden in them", () => {
    expect(clean("  The\n\u202Ebig   one ", 80)).toBe("The big one");
    expect(tell(drill, { name: " Big  drill ", place: "", about: "", ask: true })).toEqual({ kind: "item", name: "Big drill", owner: who(asha), ask: true });
    expect(entryProblem("i:1", tell(drill, { name: `${"x".repeat(79)}😀`, place: "", about: "a\nb", ask: false }))).toBeNull();
  });
});

describe("having a thing", () => {
  it("hands it on, remembers who had it, and gives it back", () => {
    const one = backBy(handTo(drill, ben, "2026-12-03"), "2027-01-05");
    expect(stateText(one, asha, DAY)).toBe("Ben has it since 3 Dec, back by 5 Jan");
    expect(stateText(one, ben, "2027-01-06")).toBe("You have it since 3 Dec, due back 5 Jan");
    const two = handTo(one, asha, DAY);
    expect(two.holder).toEqual({ ...who(asha), since: DAY });
    expect(two.had).toEqual([{ ...who(ben), since: "2026-12-03", until: DAY }]);
    const back = setDown(two, DAY);
    expect(back).not.toHaveProperty("holder");
    expect(back.had?.map((h) => h.name)).toEqual(["Asha", "Ben"]);
    expect(setDown(back, DAY)).toBe(back);
    for (const v of [one, two, back]) expect(entryProblem("i:1", v)).toBeNull();
    let many: Item = drill;
    for (let i = 0; i < 20; i++) many = handTo(many, i % 2 ? asha : ben, DAY);
    expect(entryProblem("i:1", many)).toBeNull();
    expect(backBy(one, "").holder).not.toHaveProperty("back");
    expect(sameWords(one, drill)).toBe(true);
    // The Portal gives the fields back in an order of its own.
    expect(sameItem({ ...drill, owner: { name: "Asha", id: "u1" } }, drill)).toBe(true);
    expect(sameItem(one, drill)).toBe(false);
  });
  it("lets anyone take a free thing, unless whoever looks after it is asked first", () => {
    expect(mayTake(drill, ben)).toBe(true);
    expect(mayTake({ ...drill, ask: true }, ben)).toBe(false);
    expect(mayTake({ ...drill, ask: true }, asha)).toBe(true);
    const out = handTo(drill, ben, DAY);
    expect(mayTake(out, asha)).toBe(false);
    expect([mayHand(out, ben), mayHand({ ...out, ask: true }, ben), mayHand({ ...out, ask: true }, asha), mayHand({ ...out, ask: true }, boss)]).toEqual([true, false, true, true]);
  });
});

describe("asking for one", () => {
  const ask = (p: typeof ben, note = "", when = 1) => { const { id, value } = askOf({ key: "i:1" }, p, note); return at(id, value, p.id, when); };
  it("waits for whoever hands it out, oldest first", () => {
    const item = { ...drill, ask: true as const }, r = row(item, asha, [ask(boss, "", 5), ask(ben, "Friday", 2)]);
    expect(r.asks.map((a) => [a.name, a.note])).toEqual([["Ben", "Friday"], ["Root", undefined]]);
    expect(needsMe(r, asha, DAY)).toBe("asks");
    expect(rowText(r, asha, DAY)).toBe("Free · Shelf · Ben and Root ask for it");
    expect(needsMe(row(item, ben, [ask(ben)]), ben, DAY)).toBeNull();
    // A thing anyone takes: the one who has it is asked, not the one who looks after it.
    const out = handTo(drill, ben, DAY);
    expect([needsMe(row(out, ben, [ask(boss)]), ben, DAY), needsMe(row(out, asha, [ask(boss)]), asha, DAY)]).toEqual(["asks", null]);
  });
  it("says when it is free, when it was due back, and when the answer was not now", () => {
    expect(needsMe(row(drill, ben, [ask(ben)]), ben, DAY)).toBe("free");
    expect(needsMe(row(backBy(handTo(drill, ben, "2026-12-01"), "2026-12-20"), ben), ben, DAY)).toBe("due");
    const no = at(askKey("i:1", "u2"), { kind: "ask", name: "Ben", no: "Asha" }, "u1"), r = row(drill, ben, [no]);
    expect(r.asks).toEqual([]);
    expect(r.mine?.no).toBe("Asha");
    expect(needsMe(r, ben, DAY)).toBeNull();
  });
  it("counts only an ask its own person wrote", () => {
    expect(row(drill, asha, [at(askKey("i:1", "u2"), { kind: "ask", name: "Ben" }, "u9")]).asks).toEqual([]);
  });
  it("is over once they have it or it is no longer shared", () => {
    const mine = ask(ben), other = ask(boss);
    expect(leftOver([at("i:1", drill), mine, other], "u2")).toEqual([]);
    expect(leftOver([at("i:1", handTo(drill, ben, DAY)), mine, other], "u2")).toEqual([mine]);
    expect(leftOver([mine, other], "u2")).toEqual([mine]);
    expect(row(handTo(drill, ben, DAY), asha, [mine]).asks).toEqual([]);
  });
});

it("finds a thing by its name, its place or who has it", () => {
  const rows = rowsOf([at("i:1", handTo(drill, ben, DAY)), at("i:2", { ...drill, name: "Écran", place: "Room 2" })], "u1");
  expect(search(rows, "ben dri").map((r) => r.item.name)).toEqual(["Drill"]);
  expect(search(rows, "ecran").map((r) => r.item.name)).toEqual(["Écran"]);
  expect(sumText(rows)).toBe("2 things, 1 in use");
});
