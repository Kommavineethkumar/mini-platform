// Ask for a look, in words and order (src/askLook.ts), what the list of sessions says of it, and what a session's room takes.
import { describe, expect, it } from "vitest";
import { askable, askedText, linesOf, lookId, looksOf, nextLook, NO_LOOKS, WHOLE, type AskLook } from "../src/askLook";
import { removalOf, validItem, type Entry, type Item } from "../src/model";
import { waitingIn } from "../src/waitingFor";

const ASHA = { id: "u_asha", name: "Asha" }, BEN = { id: "u_ben", name: "Ben" }, CY = { id: "u_cy", name: "Cy" };
const card = (id: string, o: object = {}): Entry<Item> => ({ id, value: { t: "card", text: `Card ${id}`, lane: "ideas", by: ASHA, at: 10, ...o } });
const look = (on: string | null, at: number, o: Partial<AskLook> = {}): Entry<Item> => {
  const to = o.to ?? BEN;
  return { id: lookId(on, to.id), value: { t: "asklook", ...(on ? { card: on } : {}), to, by: ASHA, at, ...o } };
};
const must = <T,>(x: T | undefined): T => { if (x === undefined) throw new Error("Missing"); return x; };
const list = (entries: Entry<Item>[], me: string, looked: number | null) => waitingIn({ entries, kind: "brainstorm", me, looked, now: 1000 });

describe("what a session's room takes", () => {
  it("takes an ask only in its own place, with nothing else riding along", () => {
    const e = look("a", 20, { note: "The price" });
    expect(validItem(e.id, e.value)).toBeNull();
    expect(validItem(look(null, 20).id, look(null, 20).value)).toBeNull();
    expect(validItem("asklook:a:u_cy", e.value)).not.toBeNull();
    expect(validItem("x", e.value)).not.toBeNull();
    expect(validItem("asklook:a:u_asha", card("a").value)).not.toBeNull();
    for (const bad of [{ extra: 1 }, { note: " " }, { note: "x".repeat(201) }, { answer: {} }, { answer: { at: 1, change: "" } }, { to: { ...BEN, email: "b@x" } }]) {
      expect(validItem(e.id, { ...e.value, ...bad })).not.toBeNull();
    }
  });
  it("lets a deleted card take its asks along, and only its own", () => {
    const all = [card("a"), card("b"), look("a", 20), look("b", 21), look(null, 22)];
    expect(removalOf(all, "a").map((o) => o.id)).toEqual(["a", lookId("a", BEN.id)]);
    expect(removalOf(new Set(all), "a").map((o) => o.id)).toEqual(["a", lookId("a", BEN.id)]);
    // A Creative that does not know asks leaves one behind: it says nothing.
    expect(looksOf([look("a", 20)], BEN.id).mine).toEqual([]);
  });
});

describe("the order and the lines", () => {
  const all = [card("a"), card("b"), look(null, 5), look("b", 30), look("a", 20)];
  it("goes through the cards as they were asked, then the whole session, and round again", () => {
    const l = looksOf(all, BEN.id);
    expect(l.mine.map((m) => m.value.card)).toEqual(["a", "b", undefined]);
    const [a, b, whole] = l.mine;
    expect(nextLook(l, must(a))).toBe(b);
    expect(nextLook(l, must(whole))).toBe(a);
    expect(nextLook(looksOf([card("a"), look("a", 20)], BEN.id), must(a))).toBeNull();
  });
  it("keeps the same object while no ask changed, so a vote redraws none", () => {
    const l = looksOf(all, BEN.id);
    expect(looksOf([...all, { id: "v", value: { t: "vote", card: "a", by: CY, at: 40 } }], BEN.id, l)).toBe(l);
    expect(looksOf([card("a")], BEN.id, l)).toBe(NO_LOOKS);
  });
  it("shares a line where the same is said, and gives the asker one each to take back", () => {
    const on = [look("a", 1), look("a", 2, { to: CY }), look("a", 3, { to: { id: "d", name: "Di" }, answer: { at: 9, change: "Shorter" } }), look("a", 4, { to: { id: "e", name: "Eve" }, answer: { at: 9 } })];
    const said = (me: string) => linesOf(looksOf([card("a"), ...on], me).on.get("a") ?? [], me).map((l) => [l.is, l.who, l.words]);
    expect(said("guest")).toEqual([["waiting", "Waiting for Ben and Cy", undefined], ["change", "Di", "Shorter"], ["good", "Eve", undefined]]);
    expect(said(ASHA.id).slice(0, 2)).toEqual([["waiting", "Waiting for Ben", undefined], ["waiting", "Waiting for Cy", undefined]]);
    expect(said("e").at(-1)).toEqual(["good", "You", undefined]);
    expect(looksOf([card("a"), look(null, 1)], CY.id).on.get(WHOLE)).toHaveLength(1);
  });
  it("tells two people of one name apart, and never offers me", () => {
    expect(askable([{ ...BEN, email: "ben@a.test" }, { id: "2", name: "Ben", email: "ben@b.test" }, ASHA, CY], ASHA.id).map((p) => p.label)).toEqual(["Ben, ben@a.test", "Ben, ben@b.test", "Cy"]);
  });
});

describe("on the list of sessions", () => {
  it("says who asked and for how much, lands on the first card, and stays until it is answered", () => {
    const all = [card("a"), card("b"), look("b", 20), look("a", 30)];
    expect(list(all, BEN.id, 500)).toEqual({ text: "Asha asked you to look at 2 things", to: { card: "b" } });
    expect(list([card("a"), look("a", 30)], BEN.id, null)?.text).toBe("Asha asked you to look at a card");
    expect(list([card("a"), look(null, 30)], BEN.id, 500)).toEqual({ text: "Asha asked you to look at this session" });
    expect(list([card("a"), look("a", 30, { answer: { at: 40 } })], BEN.id, 500)?.quiet).toBe(true);
    expect(askedText(looksOf([card("a"), card("b"), card("c"), look("a", 1), look("b", 2, { by: CY }), look("c", 3, { by: { id: "d", name: "Di" } })], BEN.id).mine)).toBe("Asha and 2 others asked you to look at 3 things");
  });
  it("counts the answers that came in since the asker looked, on any card", () => {
    const all = [card("a"), card("b"), look("a", 20, { answer: { at: 600 } }), look("b", 20, { to: CY, answer: { at: 700, change: "Bigger" } })];
    expect(list(all, ASHA.id, 500)).toEqual({ text: "2 answers in since you looked", to: { card: "a" } });
    expect(list(all, ASHA.id, 650)?.text).toBe("1 answer in since you looked");
    expect(list(all, ASHA.id, 800)?.quiet).toBe(true);
    expect(list(all, "u_other", 500)?.text).not.toContain("answer");
  });
});
