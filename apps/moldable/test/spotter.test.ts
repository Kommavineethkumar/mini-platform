import { describe, expect, it } from "vitest";
import { fuzzyScore, rank, type Candidate } from "../src/core/spotter";

const score = (q: string, t: string) => fuzzyScore(q, t)?.score ?? -Infinity;
const c = (group: Candidate["group"], title: string, detail?: string): Candidate => ({ id: `${group}:${title}`, group, title, detail, payload: title });

describe("fuzzyScore", () => {
  it("matches subsequences case-insensitively and reports the marks", () => {
    expect(fuzzyScore("ORD", "orders")?.marks).toEqual([0, 1, 2]);
    expect(fuzzyScore("ods", "orders")?.marks).toEqual([0, 2, 5]);
    expect(fuzzyScore("xyz", "orders")).toBeNull();
    expect(fuzzyScore("sdr", "orders")).toBeNull(); // order matters
    expect(fuzzyScore("toolong", "too")).toBeNull();
  });
  it("matches characters outside the basic plane and marks by character", () => {
    expect(fuzzyScore("😀", "😀 party")?.marks).toEqual([0]);
    expect(fuzzyScore("p", "😀 party")?.marks).toEqual([2]);
    expect(fuzzyScore("😀😀", "😀")).toBeNull();
  });
  it("matches everything for an empty query", () => {
    expect(fuzzyScore("", "anything")).toEqual({ score: 0, marks: [] });
  });
  it("prefers word boundaries over mid-word letters", () => {
    expect(fuzzyScore("fb", "foo_bar")?.marks).toEqual([0, 4]);
    expect(fuzzyScore("sc", "src/core.ts")?.marks).toEqual([0, 4]);
    expect(fuzzyScore("gv", "getViews")?.marks).toEqual([0, 3]); // camelCase hump
    expect(score("v", "src/views.ts")).toBeGreaterThan(score("v", "src/serve.ts"));
  });
  it("rewards consecutive runs, starts, and short texts; penalises gaps", () => {
    expect(score("ord", "orders")).toBeGreaterThan(score("ord", "o_r_d"));
    expect(score("ord", "orders")).toBeGreaterThan(score("ord", "the orders"));
    expect(score("ord", "orders")).toBeGreaterThan(score("ord", "orders and more"));
    expect(score("ab", "a..b")).toBeGreaterThan(score("ab", "a......b"));
  });
  it("finds the best alignment, not the leftmost", () => {
    expect(fuzzyScore("bar", "b_a_foobar")?.marks).toEqual([7, 8, 9]);
  });
});

describe("rank", () => {
  const all = [
    c("Files", "src/core/views.ts"), c("Pages", "Orders"), c("Actions", "New page"), c("Pages", "Welcome"), c("Pages", "Writing a view"),
    c("Symbols", "viewsFor", "views.ts"), c("Examples", "orders have totals"),
  ];
  it("returns groups in the fixed order, best first, dropping empty ones", () => {
    const r = rank("vi", all);
    expect(r.map((g) => g.group)).toEqual(["Pages", "Files", "Symbols"]);
    expect(r[0].items.map((i) => i.title)).toEqual(["Writing a view"]);
    expect(r[1].items[0]).toMatchObject({ title: "src/core/views.ts", marks: [9, 10] });
  });
  it("with an empty query keeps input order and caps each group", () => {
    const many = Array.from({ length: 10 }, (_, i) => c("Pages", `p${i}`));
    const r = rank("  ", [...many, c("Files", "a.ts")], 3);
    expect(r.map((g) => [g.group, g.items.map((i) => i.title)])).toEqual([["Pages", ["p0", "p1", "p2"]], ["Files", ["a.ts"]]]);
    expect(r[0].items[0]).toMatchObject({ score: 0, marks: [] });
  });
  it("falls back to the detail, without marks and below title matches", () => {
    const r = rank("views", [c("Symbols", "alpha", "src/views.ts"), c("Symbols", "views")]);
    expect(r[0].items.map((i) => i.title)).toEqual(["views", "alpha"]);
    expect(r[0].items[1].marks).toEqual([]);
    expect(rank("zzz", all)).toEqual([]);
  });
  it("keeps ties in input order and honours perGroup", () => {
    const r = rank("a", [c("Pages", "a1"), c("Pages", "a2"), c("Pages", "a3")], 2);
    expect(r[0].items.map((i) => i.title)).toEqual(["a1", "a2"]);
  });
});
