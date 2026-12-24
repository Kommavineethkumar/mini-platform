// The order shapes are read in from where they stand (readingFlow.ts): rows, columns, clusters, and what overlaps.
import { describe, expect, it } from "vitest";
import type { Rect } from "../src/model";
import { inReadingOrder } from "../src/readingFlow";

type Row = [name: string, x: number, y: number, w?: number, h?: number];
const read = (...rows: Row[]) => {
  const at = new Map<string, Rect>(rows.map(([n, x, y, w = 100, h = 100]) => [n, { x, y, w, h }]));
  // Given in an order that says nothing.
  return inReadingOrder([...at.keys()].reverse(), (n) => at.get(n)).join("");
};

describe("inReadingOrder", () => {
  it("reads an even grid as text, and rows that were not lined up exactly as rows", () => {
    expect(read(["a", 0, 0], ["b", 120, 0], ["c", 0, 120], ["d", 120, 120])).toBe("abcd");
    expect(read(["a", 0, 18], ["b", 130, 0], ["c", 255, 30], ["d", 5, 160], ["e", 128, 150])).toBe("abcde");
  });
  it("reads columns to their end when they stand further apart than what is in them", () => {
    expect(read(["a", 0, 0], ["b", 0, 110], ["c", 0, 220], ["d", 200, 0], ["e", 200, 110], ["f", 200, 220])).toBe("abcdef");
  });
  it("reads columns whose notes are of different heights, where no row runs across", () => {
    expect(read(["a", 0, 0, 100, 150], ["b", 0, 170, 100, 60], ["c", 120, 0, 100, 60], ["d", 120, 80, 100, 150])).toBe("abcd");
  });
  it("reads each cluster whole, and a title above two columns first", () => {
    expect(read(["a", 0, 0], ["b", 110, 0], ["c", 0, 110], ["d", 110, 110], ["e", 400, 0], ["f", 510, 0], ["g", 400, 110], ["h", 510, 110])).toBe("abcdefgh");
    expect(read(["t", 0, 0, 500, 40], ["a", 0, 60], ["b", 0, 170], ["c", 200, 60], ["d", 200, 170])).toBe("tabcd");
  });
  it("reads frames of different heights side by side from the left, then the row under them", () => {
    expect(read(["a", 0, 0, 300, 500], ["b", 340, 20, 300, 200], ["c", 680, 0, 300, 350], ["d", 0, 540, 300, 200])).toBe("abcd");
  });
  it("puts a pile in rows, and keeps what has no place for the end", () => {
    expect(read(["a", 0, 0], ["b", 60, 20], ["c", 20, 60], ["d", 80, 70])).toBe("abcd");
    expect(inReadingOrder(["lost", "a"], (n) => (n === "a" ? { x: 0, y: 0, w: 1, h: 1 } : undefined))).toEqual(["a", "lost"]);
    expect(inReadingOrder([], () => undefined)).toEqual([]);
  });
  it("is quick with a large board", () => {
    const at = new Map(Array.from({ length: 4000 }, (_, i) => [i, { x: (i % 50) * 120, y: Math.floor(i / 50) * 120, w: 100, h: 100 }] as const));
    const t = Date.now();
    expect(inReadingOrder([...at.keys()].reverse(), (n) => at.get(n)).slice(0, 52)).toEqual(Array.from({ length: 52 }, (_, i) => i));
    expect(Date.now() - t).toBeLessThan(1500);
  });
});
