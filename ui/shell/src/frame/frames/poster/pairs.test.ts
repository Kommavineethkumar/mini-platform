import { describe, expect, it } from "vitest";
import theme from "../../../themes/poster/theme.json";
import { PAIRS, pairOf, positionOf, twoDigit } from "./pairs";

describe("poster numbering and colours", () => {
  it("gives the first six apps the six pairs in order, then cycles", () => {
    expect([1, 2, 3, 4, 5, 6].map(pairOf)).toEqual([1, 2, 3, 4, 5, 6]);
    expect([7, 8, 12, 13].map(pairOf)).toEqual([1, 2, 6, 1]);
    expect(PAIRS).toBe(6);
  });
  it("never answers outside the pairs, even for a position below one", () => {
    expect(pairOf(0)).toBe(1);
    expect(pairOf(-3)).toBe(1);
    expect(pairOf(2.7)).toBe(2);
  });
  it("prints a position with two digits", () => {
    expect([1, 9, 10, 99, 100].map(twoDigit)).toEqual(["01", "09", "10", "99", "100"]);
  });
  it("finds an app's 1-based place, and none for an app that is not in the dock", () => {
    const ids = ["a", "b", "c"];
    expect(positionOf(ids, "a")).toBe(1);
    expect(positionOf(ids, "c")).toBe(3);
    expect(positionOf(ids, "z")).toBeNull();
    expect(positionOf(ids, null)).toBeNull();
    expect(positionOf(ids, undefined)).toBeNull();
  });
});

// Poster is colour-heavy: every app block carries its name in the pair's ink, so each pair has to read at the text ratio, in both schemes.
const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** A token the pack must carry: a missing one fails the test by name. */
const tok = (r: Record<string, string>, k: string): string => { const v = r[k]; if (v === undefined) throw new Error(`missing token ${k}`); return v; };
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

describe("poster colour pairs and text tokens", () => {
  const tokens = (theme as unknown as { theme: { tokens: Record<"light" | "dark", Record<string, string>> } }).theme.tokens;
  for (const scheme of ["light", "dark"] as const) {
    it(`reads at 4.5:1 on every pair in ${scheme}`, () => {
      const t = tokens[scheme];
      for (let i = 1; i <= PAIRS; i++) expect(ratio(tok(t, `x-c${i}`), tok(t, `x-k${i}`)), `pair ${i}`).toBeGreaterThanOrEqual(4.5);
    });
    it(`reads at 4.5:1 for ink, muted and faint on the ground and the field in ${scheme}`, () => {
      const t = tokens[scheme];
      for (const fg of ["ink", "muted", "faint"]) for (const bg of ["ground", "field"]) expect(ratio(tok(t, fg), tok(t, bg)), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    });
  }
});
