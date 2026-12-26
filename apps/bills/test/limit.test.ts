// What the team may pay in a year: what may be in the room, how much is left, and what one more would come to.
import { describe, expect, it } from "vitest";
import { isOver, type Limit, LIMIT_KEY, limitOf, limitText, withWish } from "../src/limit";
import { sayPrice } from "../src/Price";
import { teamList } from "../src/teamGlance";
import { type Entry, entryProblem, leftOver, rowsOf, type Sub } from "../src/teamSubs";

const TODAY = "2026-12-24", asha = { id: "u1", name: "Asha" };
const limit = (x: Partial<Limit> = {}): Limit => ({ kind: "limit", amount: 1_000_000, currency: "INR", by: asha, on: TODAY, ...x });
const sub = (x: Partial<Sub> = {}): Sub => ({ kind: "sub", name: "Figma", amount: 50_000, currency: "INR", every: 1, unit: "month", start: "2027-01-10", owner: asha, ...x });
let seq = 0;
const entry = (id: string, value: Entry["value"], by = "u1"): Entry => ({ id, value, seq: ++seq, by, at: seq });
const rows = (...subs: Sub[]) => rowsOf(subs.map((s, i) => entry(`s:${i}`, s)), TODAY);
const words = (l: Limit, ...subs: Sub[]) => limitText(l, rows(...subs), sayPrice).replace(/\u00a0/g, " ");

describe("in the room", () => {
  it("is one entry, which nobody's leaving clears away", () => {
    expect(entryProblem(LIMIT_KEY, limit())).toBeNull();
    const all = [entry(LIMIT_KEY, limit())];
    expect(limitOf(all)?.limit).toEqual(limit());
    expect(leftOver(all, "u1")).toEqual([]);
    expect(rowsOf(all, TODAY)).toEqual([]);
  });
  it.each([
    ["another key", "l:month", limit()], ["no amount", LIMIT_KEY, limit({ amount: 0 })], ["half an amount", LIMIT_KEY, limit({ amount: 1.5 })], ["no such currency", LIMIT_KEY, limit({ currency: "???" })],
    ["nobody", LIMIT_KEY, limit({ by: { id: "", name: "x" } })], ["no day", LIMIT_KEY, limit({ on: "soon" })], ["more than it has", LIMIT_KEY, { ...limit(), note: "x" }], ["the key of a subscription", "s:1", limit()],
  ])("is refused with %s", (_, id, value) => { expect(entryProblem(id, value)).not.toBeNull(); });
});

describe("how much is left", () => {
  it("counts what runs for a year, and not what is over", () => {
    expect(words(limit(), sub(), sub({ name: "Old", over: "2026-12-01" }))).toBe("₹4,000 left of the ₹10,000 for a year");
    expect(isOver(limit(), rows(sub()))).toBe(false);
  });
  it("says so when it is used up, or passed", () => {
    expect(words(limit({ amount: 600_000 }), sub())).toBe("Nothing left of the ₹6,000 for a year");
    expect(words(limit({ amount: 500_000 }), sub())).toBe("₹1,000 over the ₹5,000 for a year");
    expect(isOver(limit({ amount: 500_000 }), rows(sub()))).toBe(true);
    expect(isOver(limit({ amount: 600_000 }), rows(sub()))).toBe(false);
  });
  it("is a guess where an amount is, and leaves out what is paid in another currency", () => {
    expect(words(limit(), sub({ varies: true }), sub({ currency: "USD", amount: 1_000 }))).toBe("About ₹4,000 left of the ₹10,000 for a year, without what is paid in USD");
  });
  it("is told to the agent with the list", () => {
    const list = teamList({ name: "Studio", me: "u1", role: "member", day: TODAY, entries: [entry("s:1", sub()), entry(LIMIT_KEY, limit())] } as never, TODAY);
    expect(list.summary.replace(/\u00a0/g, " ")).toMatch(/left of the .*10,000.* for a year\./);
  });
});

describe("one more", () => {
  const more = (l: Limit, x: Partial<Sub> = {}) => withWish(l, rows(sub()), sub(x), sayPrice).replace(/\u00a0/g, " ");
  it("says what is left with it, or by how much it is too much", () => {
    expect(more(limit(), { amount: 20_000 })).toBe("With it, ₹1,600 left of the ₹10,000 for a year.");
    expect(more(limit())).toBe("With it, ₹2,000 over the ₹10,000 for a year.");
    expect(more(limit(), { amount: 400_000, unit: "year" })).toBe("With it, nothing left of the ₹10,000 for a year.");
  });
  it("says nothing of another currency", () => { expect(more(limit(), { currency: "USD" })).toBe(""); });
});
