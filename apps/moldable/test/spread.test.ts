import { describe, expect, it } from "vitest";
import { Session } from "../src/core/session";
import { SPREAD_FROM, countsOf, spreadOf } from "../src/core/spread";
import { defaultView } from "../src/ui/Pane";

const NUMBERS = [20, 57, 95, 132, 170, 207, 244, 282, 319, 357, 394, 432, 469, 20, 50, 100];
const titles = (v: unknown) => new Session().views.viewsFor(v).map((d) => d.title);

describe("the Spread view", () => {
  it("counts the numbers in round ranges, every number once", () => {
    const ranges = spreadOf(NUMBERS);
    expect(ranges.reduce((a, r) => a + r.n, 0)).toBe(NUMBERS.length);
    expect(ranges[0]).toEqual({ label: "0 to 100", n: 5, value: [20, 57, 95, 20, 50] });
    expect(ranges[1]?.value).toContain(100);
    expect(ranges.at(-1)?.value).toContain(469);
  });

  it("gives each of a few different numbers its own bar, and keeps a gap between ranges but not at the ends", () => {
    expect(spreadOf([1, 2, 2, 5])).toEqual([{ label: "1", n: 1, value: [1] }, { label: "2", n: 2, value: [2, 2] }, { label: "5", n: 1, value: [5] }]);
    const gap = spreadOf([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 79, 80]);
    expect(gap.some((r) => r.n === 0)).toBe(true);
    expect([gap[0]?.n, gap.at(-1)?.n].every(Boolean)).toBe(true);
  });

  it("tells large numbers that lie close apart", () => {
    expect(spreadOf([10_000_001, 10_000_002, 10_000_002]).map((r) => r.label)).toEqual(["10,000,001", "10,000,002"]);
    const labels = spreadOf(Array.from({ length: 30 }, (_, i) => 10_000_001 + i)).map((r) => r.label);
    expect(labels[0]).toBe("10,000,000 to 10,000,005");
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("counts words that repeat, the most first, and leaves a list of names alone", () => {
    const cities = ["Oslo", "Rome", "Oslo", "Lima", "Oslo", "Rome", "", ""];
    expect(countsOf(cities)?.map((c) => [c.label, c.n])).toEqual([["Oslo", 3], ["(empty)", 2], ["Rome", 2], ["Lima", 1]]);
    expect(titles(cities)[0]).toBe("Counts");
    expect(defaultView(new Session().views.viewsFor(cities), undefined)?.title).toBe("Counts");
    for (const none of [["a", "b", "c", "d", "e", "f"], ["a", "a"], Array.from({ length: 200 }, (_, i) => `n${i % 60}`)]) expect(titles(none)).not.toContain("Counts");
  });

  it("counts a list of hundreds of thousands, and draws one over time", async () => {
    const views = new Session().views, long = Array.from({ length: 300_000 }, (_, i) => (i * 7) % 1001);
    const spread = await views.viewsFor(long).find((v) => v.title === "Spread")?.build(long);
    expect(spread?.kind === "bars" ? spread.items.reduce((a, i) => a + i.n, 0) : 0).toBe(300_000);
    expect(titles(Array.from({ length: 200_000 }, (_, i) => ({ at: new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString(), load: i % 90 })))).toContain("Line");
  });

  it("is offered for enough numbers that differ, which open on their line", () => {
    expect(titles(NUMBERS).slice(0, 2)).toEqual(["Line", "Spread"]);
    expect(titles(NUMBERS.slice(0, SPREAD_FROM - 1))).not.toContain("Spread");
    expect(titles(Array(20).fill(3))).not.toContain("Spread");
    expect(defaultView(new Session().views.viewsFor(NUMBERS), undefined)?.title).toBe("Line");
  });
});
