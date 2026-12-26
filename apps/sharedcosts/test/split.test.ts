import { lastSplit } from "../src/costs";
import { describe, expect, it } from "vitest";
import { EXACT_UP_TO, type Move, settle, shareOut } from "../src/split";

/** The same numbers on every run. */
function dice(seed: number): (below: number) => number {
  let s = seed;
  return (below) => { s = (s * 1_103_515_245 + 12_345) % 2_147_483_648; return Math.floor((s / 2_147_483_648) * below); };
}
const add = (ns: readonly number[]): number => ns.reduce((a, b) => a + b, 0);
/** Balances after the payments were made. */
const settled = (balances: readonly number[], moves: readonly Move[]): number[] => {
  const out = [...balances];
  for (const m of moves) { out[m.from] = (out[m.from] ?? 0) + m.amount; out[m.to] = (out[m.to] ?? 0) - m.amount; }
  return out;
};

describe("sharing out", () => {
  it("gives everyone the same when it divides, and the left cents one by one when it does not", () => {
    expect(shareOut(125_000, [1, 1, 1, 1])).toEqual([31_250, 31_250, 31_250, 31_250]);
    expect(shareOut(10_000, [1, 1, 1])).toEqual([3334, 3333, 3333]);
    expect(shareOut(10_001, [1, 1, 1])).toEqual([3334, 3334, 3333]);
    expect(shareOut(10_000, [1, 1, 1], 1)).toEqual([3333, 3334, 3333]);
    expect(shareOut(10_000, [1, 1, 1], 5)).toEqual([3333, 3333, 3334]);
    expect(shareOut(2, [1, 1, 1])).toEqual([1, 1, 0]);
  });
  it("follows the weights, and gives nothing to a weight of nothing", () => {
    expect(shareOut(900, [2, 0, 1])).toEqual([600, 0, 300]);
    expect(shareOut(100, [3333, 3333, 3333])).toEqual([34, 33, 33]);
    expect(shareOut(5, [0, 0])).toEqual([0, 0]);
    expect(shareOut(5, [])).toEqual([]);
  });
  it("always adds up to the total, is never a unit off, and is the same every time", () => {
    const roll = dice(7), wrong: string[] = []; // one expect at the end: a hundred thousand of them are too slow on a busy computer
    for (let i = 0; i < 4000; i++) {
      const total = roll(i % 3 === 0 ? 50 : i % 3 === 1 ? 10_000_000 : 1_000_000_000_000);
      const weights = Array.from({ length: 1 + roll(30) }, () => (roll(5) === 0 ? 0 : 1 + roll(i % 2 ? 4 : 1_000_000_000_000)));
      const turn = roll(1000), parts = shareOut(total, weights, turn), all = add(weights);
      if (all === 0) continue;
      // Each is its true part rounded down or up: |part·all − total·weight| < all
      const near = (p: number, w: number): boolean => { const off = BigInt(p) * BigInt(all) - BigInt(total) * BigInt(w); return w === 0 ? p === 0 : off < BigInt(all) && -off < BigInt(all); };
      if (add(parts) !== total || String(shareOut(total, weights, turn)) !== String(parts) || !parts.every((p, k) => near(p, weights[k] ?? 0))) wrong.push(`${total} by ${weights}`);
    }
    expect(wrong).toEqual([]);
  });
  it("shares the extra cents fairly over many turns", () => {
    const got = [0, 0, 0];
    for (let turn = 0; turn < 300; turn++) shareOut(100, [1, 1, 1], turn).forEach((n, i) => { got[i] = (got[i] ?? 0) + n; });
    expect(got).toEqual([10_000, 10_000, 10_000]);
  });
});

/** The fewest payments by trying every split into circles: the slow way that is plainly right. */
function fewest(balances: readonly number[]): number {
  const open = balances.filter((n) => n !== 0);
  const circles = (left: number[]): number => {
    if (!left.length) return 0;
    const [first = 0, ...rest] = left;
    let best = 0;
    for (let set = 0; set < 1 << rest.length; set++) {
      const inside = rest.filter((_, i) => set & (1 << i)), outside = rest.filter((_, i) => !(set & (1 << i)));
      if (first + add(inside) === 0) best = Math.max(best, 1 + circles(outside));
    }
    return best;
  };
  return open.length - circles(open);
}

describe("settling", () => {
  it("has nothing to do when all is even", () => { expect(settle([0, 0, 0])).toEqual([]); expect(settle([])).toEqual([]); });
  it("lets one person pay each who is owed, the largest first", () => {
    expect(settle([-300, 100, 200])).toEqual([{ from: 0, to: 2, amount: 200 }, { from: 0, to: 1, amount: 100 }]);
  });
  it("finds the circles that largest-with-largest misses", () => {
    // 6 and 4+2 settle apart, 5 and 3+2 too: four payments, where taking the largest each time needs more.
    expect(settle([6, 5, -4, -2, -3, -2])).toHaveLength(4);
    expect(settle([-7, 7, 3, -3])).toHaveLength(2);
  });
  it("brings everyone to zero with the fewest payments there can be", () => {
    const roll = dice(11);
    for (let i = 0; i < 400; i++) {
      const some = Array.from({ length: 1 + roll(7) }, () => roll(13) - 6), balances = [...some, -add(some)], moves = settle(balances);
      expect(settled(balances, moves).every((n) => n === 0), String(balances)).toBe(true);
      expect(moves.every((m) => m.amount > 0 && m.from !== m.to)).toBe(true);
      expect(moves.length, String(balances)).toBe(fewest(balances));
    }
  });
  it("brings a large group to zero with fewer payments than people", () => {
    const roll = dice(5);
    for (let i = 0; i < 300; i++) {
      const some = Array.from({ length: EXACT_UP_TO + roll(17) }, () => roll(2_000_000) - 1_000_000), balances = [...some, -add(some)], moves = settle(balances);
      expect(settled(balances, moves).every((n) => n === 0)).toBe(true);
      expect(moves.length).toBeLessThan(balances.length);
      expect(settle(balances)).toEqual(moves);
    }
    const pairs = Array.from({ length: 20 }, (_, i) => (i % 2 ? -1 : 1) * (1 + Math.floor(i / 2)));
    expect(settle(pairs)).toHaveLength(10);
  });
});

describe("the split of the last cost with a name", () => {
  const people = [{ id: "me", name: "Me", me: true as const }, { id: "a", name: "Ana" }], shares = [{ person: "Me", value: 40 }, { person: "Ana", value: 60 }];
  const rent = { kind: "cost", what: "Rent", date: "2026-11-01", split: "percent" as const, shares };
  it("is the newest one's, whatever the case", () => {
    expect(lastSplit([rent, { ...rent, date: "2026-10-01", split: "parts" }], " rent ", people)).toEqual({ what: "Rent", date: "2026-11-01", split: "percent", values: { me: "40", a: "60" } });
  });
  it("is nothing to go by for exact amounts, for a payment, or once somebody in it has left", () => {
    expect(lastSplit([{ ...rent, split: "amounts" }, rent], "Rent", people)).toBeNull();
    expect(lastSplit([{ ...rent, kind: "payment" }], "Rent", people)).toBeNull();
    expect(lastSplit([rent], "Rent", people.slice(0, 1))).toBeNull();
    expect(lastSplit([rent], "", people)).toBeNull();
  });
});
