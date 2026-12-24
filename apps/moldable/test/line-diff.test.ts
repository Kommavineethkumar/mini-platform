import { describe, expect, it } from "vitest";
import { diffRows, ROWS_MOST } from "../src/core/lineDiff";

const drawn = (a: string, b: string) => diffRows(a, b).map((r) => (r.how === "fold" ? `~${r.count}` : r.how === "more" ? `…${r.count}` : `${{ same: " ", added: "+", removed: "-" }[r.how]}${r.text}`));

describe("what changed, line by line", () => {
  it("keeps the lines that are the same, and says removed before added", () => {
    expect(drawn("one\ntwo\nthree", "one\n2\nthree\nfour")).toEqual([" one", "-two", "+2", " three", "+four"]);
    expect(drawn("a\nb\nc\nd", "b\nx\nd")).toEqual(["-a", " b", "-c", "+x", " d"]);
    expect(drawn("same", "same")).toEqual([" same"]);
    expect(drawn("", "new")).toEqual(["-", "+new"]);
  });

  it("folds what is far from a change, and never a single line", () => {
    const lines = Array.from({ length: 12 }, (_, i) => `l${i}`), next = lines.map((l, i) => (i === 5 ? "new" : l));
    expect(drawn(lines.join("\n"), next.join("\n"))).toEqual(["~3", " l3", " l4", "-l5", "+new", " l6", " l7", "~4"]);
    expect(drawn("a\nb\nc\nX", "a\nb\nc\nY")).toEqual([" a", " b", " c", "-X", "+Y"]);
  });

  it("is quick and short for huge texts that share nothing in order", () => {
    const a = Array.from({ length: 30_000 }, (_, i) => `${i}`).join("\n"), b = Array.from({ length: 30_000 }, (_, i) => `${30_000 - i}`).join("\n");
    const start = performance.now(), rows = diffRows(a, b);
    expect(performance.now() - start).toBeLessThan(1000);
    expect(rows).toHaveLength(ROWS_MOST + 1);
    expect(rows.at(-1)).toEqual({ how: "more", count: 60_000 - ROWS_MOST });
  });
});
