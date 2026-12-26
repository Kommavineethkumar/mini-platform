import { describe, expect, it } from "vitest";
import type { Entry } from "../src/book";
import { alike, type BillPayment, BILLS_APP, join, SHARED_APP, type SharedLine } from "../src/together";

/** The same numbers every time, so a failure can be looked at again. */
function dice(seed: number): (n: number) => number {
  let s = seed;
  return (n) => { s = (Math.imul(s, 1_103_515_245) + 12_345) >>> 0; return Math.floor((s / 2 ** 32) * n); };
}
const day = (n: number): string => `2026-12-${String(n).padStart(2, "0")}`;
const NAMES = "Rent Power Water Music Films Gym Phone Dinner Taxi Boat Museum Pizza Coffee Shoes Books Garden Doctor Train Hotel Market".split(" ");

describe("one month in three places", () => {
  it("comes to what was really spent, however often each payment was written down", () => {
    for (let seed = 1; seed <= 400; seed++) {
      const roll = dice(seed), entries: Entry[] = [], bills: BillPayment[] = [], shared: SharedLine[] = [];
      let truth = 0, coming = 0;
      const write = (what: string, date: string, amount: number, by?: Entry["by"], back?: true): void => { entries.push({ id: `e${entries.length}`, date, amount, what, cat: "other", at: 0, ...(by ? { by } : {}), ...(back ? { back } : {}) }); };
      NAMES.forEach((name, i) => {
        const amount = 1000 * (i + 2) + roll(900), date = day(8 + roll(8)), near = day(Number(date.slice(8)) + roll(4)), kind = roll(5);
        const bill = (state: BillPayment["state"]): void => { bills.push({ id: `b${i}`, name, date, day: date, amount, estimated: false, state }); };
        const toBills = { app: BILLS_APP, key: `b${i}:${date}`, mark: "" }, toShared = { app: SHARED_APP, key: `g.${i}`, mark: "" };
        if (kind === 0) { write(name, date, amount); truth += amount; return; }
        if (kind === 1) { bill("paid"); truth += amount; if (roll(2)) write(`${name.toLowerCase()} bill`, near, amount, roll(2) ? toBills : undefined); return; }
        if (kind === 2) { bill("coming"); coming += amount; return; }
        const people = 2 + roll(3), part = Math.floor(amount / people), mine = roll(2) === 1;
        shared.push({ id: `g.${i}`, group: "Flat", kind: "cost", date, what: name, paid: mine ? amount : 0, part });
        truth += part;
        const mark = roll(3);
        if (mark === 0) write(name, date, part, toShared);
        if (mark === 1 && !mine) write(`my ${name}`, near, part);
        if (mine && roll(2)) bill("paid");
        if (mine && roll(2)) write(`${name} card`, near, amount, bills.some((b) => b.id === `b${i}`) && roll(2) ? toBills : undefined);
        if (!mine && roll(2)) { shared.push({ id: `p.${i}`, group: "Flat", kind: "payment", date: near, what: "You paid Zoe", paid: part, part: 0, person: "Zoe" }); if (roll(2)) write("Zoe", near, part); }
      });
      const j = join({ month: "2026-12", today: day(20), entries, bills, shared });
      expect([seed, j.spent, j.coming]).toEqual([seed, truth, coming]);
    }
  });
});

it("knows two names for one thing, and not two things", () => {
  for (const [a, b] of [["electric bill", "Electricity"], ["Café Lune", "cafe"], ["家賃", "家賃"], ["ZOE", "Zoe"]] as const) expect(alike(a, b), a).toBe(true);
  for (const [a, b] of [["my share of the bill", "Bills"], ["", ""], ["gas", "gastro"], ["Water", "Music"]] as const) expect(alike(a, b), a).toBe(false);
});
