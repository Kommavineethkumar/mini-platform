import { describe, expect, it } from "vitest";
import { chartOf, historyWords, stepWords } from "./priceChart";
import { DAY, type PricePoint } from "./types";

describe("the small chart", () => {
  const now = new Date(2026, 11, 24, 12).getTime(), p = (days: number, n?: number, over: object = {}): PricePoint => ({ at: now - days * DAY, ...(n ? { n, u: "INR" } : {}), ...over });
  const points = [p(20, 1300), p(10, 1000), p(5, undefined, { out: true }), p(4, 1200)];
  it("is made of steps, with a stretch that was sold out", () => {
    const c = chartOf(points, now, now, 900);
    expect(c?.steps.map((s) => [Math.round(s.x1), Math.round(s.x2), Math.round(s.y), s.n, !!s.out])).toEqual([[0, 50, 14, 1300, false], [50, 75, 68, 1000, false], [75, 80, 68, 1000, true], [80, 100, 32, 1200, false]]);
    expect(c?.target).toBe(86);
    expect(c && stepWords(c.steps[2] as never, points, now)).toBe("₹1,000 from December 19 to December 20, sold out");
  });
  it("is a sentence while nothing moved, and starts again in other money", () => {
    expect(chartOf([p(20, 1300)], now, now)).toBeNull();
    expect(historyWords([p(20, 1300)], now)).toMatchObject({ now: "₹1,300", about: "The same since December 4" });
    expect(historyWords(points, now).about).toBe("Lowest ₹1,000, December 14");
    expect(historyWords(points.slice(0, 2), now).about).toBe("The lowest since December 4");
    expect(chartOf([p(9, 15, { u: "USD" }), p(5, 1300)], now, now)).toBeNull();
    expect(chartOf([], now, now)).toBeNull();
    // A target far below would press the line flat.
    expect(chartOf(points, now, now, 10)?.target).toBeUndefined();
  });
});
