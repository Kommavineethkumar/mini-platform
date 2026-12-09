import { describe, expect, it } from "vitest";
import { firstMarkKey, highlightOfMark, liveMarks, LIVE_MARK_CHARS } from "./highlightsLive";
import type { PageHighlights } from "./highlights";

const page = (items: PageHighlights["items"]): PageHighlights => ({ url: "https://a.test/p", title: "P", items, updatedAt: 1 });

describe("live marks", () => {
  it("sends one mark per part, keyed by highlight and part, whitespace folded, short or empty parts left out", () => {
    const p = page([
      { id: "h1", color: "pink", at: 1, parts: [{ block: 0, start: 0, end: 5, text: "Ring  buffers\nkeep" }, { block: 1, start: 0, end: 4, text: "the newest" }] },
      { id: "h2", color: "blue", at: 2, parts: [{ block: 2, start: 0, end: 1, text: " a " }] },
      { id: "h3", color: "green", at: 3, parts: [{ block: 3, start: 0, end: 9, text: "x".repeat(LIVE_MARK_CHARS + 5) }] },
    ]);
    const m = liveMarks(p);
    expect(m.map((x) => [x.key, x.color])).toEqual([["h1:0", "pink"], ["h1:1", "pink"], ["h3:0", "green"]]);
    expect(m[0].text).toBe("Ring buffers keep");
    expect(m[2].text.length).toBe(LIVE_MARK_CHARS);
    expect(firstMarkKey("h1")).toBe("h1:0");
    expect([highlightOfMark("h1:0"), highlightOfMark("a:b:12"), highlightOfMark("h1"), highlightOfMark(":0"), highlightOfMark("h1:x"), highlightOfMark(null)]).toEqual(["h1", "a:b", null, null, null, null]);
  });
  it("caps the count and sends nothing for a page with no highlights", () => {
    const items = Array.from({ length: 80 }, (_, i) => ({ id: `h${i}`, color: "yellow" as const, at: i, parts: [{ block: i, start: 0, end: 3, text: `passage ${i}` }] }));
    expect(liveMarks(page(items)).length).toBe(60);
    expect(liveMarks(page(items), 5).length).toBe(5);
    expect(liveMarks(undefined)).toEqual([]);
  });
});
