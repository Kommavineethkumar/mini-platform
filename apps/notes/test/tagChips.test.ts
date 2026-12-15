import { describe, expect, it } from "vitest";
import { TAG_LIMIT, visibleTags } from "../src/ui/tagChips";

const tags = (n: number) => Array.from({ length: n }, (_, i) => ({ tag: `t${i}`, count: n - i }));
const names = (list: { tag: string }[]) => list.map((t) => t.tag);

describe("visibleTags", () => {
  it("shows every tag when hiding one would not be worth a chip", () => {
    expect(visibleTags(tags(TAG_LIMIT + 1), null, false)).toEqual({ shown: tags(TAG_LIMIT + 1), hidden: 0 });
    expect(visibleTags([], null, false)).toEqual({ shown: [], hidden: 0 });
  });

  it("shows the most-used tags first and counts the rest", () => {
    const { shown, hidden } = visibleTags(tags(12), null, false);
    expect(names(shown)).toEqual(["t0", "t1", "t2", "t3", "t4", "t5"]);
    expect(hidden).toBe(6);
  });

  it("keeps the active tag in view when it is further down", () => {
    const { shown, hidden } = visibleTags(tags(12), "t9", false);
    expect(names(shown)).toEqual(["t0", "t1", "t2", "t3", "t4", "t5", "t9"]);
    expect(hidden).toBe(5);
    expect(names(visibleTags(tags(12), "t2", false).shown)).toHaveLength(TAG_LIMIT);
  });

  it("shows everything once expanded", () => {
    expect(visibleTags(tags(12), "t9", true)).toEqual({ shown: tags(12), hidden: 0 });
  });
});
