import { describe, expect, it } from "vitest";
import { changedParts, collapse, diffLines, lineChanges, diffStats, parseUnified } from "../src/diff";

const numbered = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`);

describe("changedParts", () => {
  const parts = (before: string, after: string) => {
    const rows = diffLines(before, after);
    return [...changedParts(rows)].map(([i, [s, e]]) => { const r = rows[i]; return `${r.kind} ${r.text.slice(s, e)}`; });
  };
  it("never marks half of an emoji", () => {
    const marks = (a: string, b: string) => { const rows = diffLines(a, b); return [...changedParts(rows)].map(([i, [s, e]]) => (rows[i] as { text: string }).text.slice(s, e)); };
    expect(marks("Status of the build: 🔴 today", "Status of the build: 🟢 today")).toEqual(["🔴", "🟢"]); // the same first half
    expect(marks("Status of the build: 😀 today", "Status of the build: 🨀 today")).toEqual(["😀", "🨀"]); // the same second half
    expect(marks("Status of the build: 😀 today", "Status of the build: 😀😀 today")).toEqual(["😀"]);
  });
  it("marks whole words that changed in a changed line, on both sides", () => {
    expect(parts("const total = 12;", "const total = 1200;")).toEqual(["del 12", "add 1200"]);
    expect(parts("return sum;", "return sum; // cents")).toEqual(["add  // cents"]);
  });
  it("marks nothing in a line that was replaced, added or removed whole", () => {
    expect(parts("alpha beta", "something else")).toEqual([]);
    expect(parts("one\ntwo", "one\ntwo\nthree")).toEqual([]);
  });
  it("pairs a run of changed lines in order", () => {
    expect(parts("let aa = 1;\nlet bb = 2;", "let aa = 3;\nlet bb = 4;")).toEqual(["del 1", "add 3", "del 2", "add 4"]);
  });
});

describe("diffLines", () => {
  it("marks a changed line as removed then added, with line numbers on each side", () => {
    expect(diffLines("a\nb\nc", "a\nx\nc")).toEqual([
      { kind: "ctx", a: 1, b: 1, text: "a" },
      { kind: "del", a: 2, text: "b" },
      { kind: "add", b: 2, text: "x" },
      { kind: "ctx", a: 3, b: 3, text: "c" },
    ]);
  });

  it("reports no changes for equal text", () => {
    const rows = diffLines("a\nb", "a\nb");
    expect(rows.every((r) => r.kind === "ctx")).toBe(true);
    expect(diffStats(rows)).toEqual({ added: 0, removed: 0 });
  });

  it("handles insertions, deletions and line-ending differences", () => {
    expect(diffStats(diffLines("a\nc", "a\nb\nc"))).toEqual({ added: 1, removed: 0 });
    expect(diffStats(diffLines("a\nb\nc", "a\nc"))).toEqual({ added: 0, removed: 1 });
    expect(diffStats(diffLines("a\r\nb", "a\nb"))).toEqual({ added: 0, removed: 0 });
    expect(diffLines("", "x")).toEqual([{ kind: "del", a: 1, text: "" }, { kind: "add", b: 1, text: "x" }]);
  });

  it("aligns the unchanged lines between two separate edits", () => {
    const rows = diffLines("a\nb\nc\nd\ne", "a\nB\nc\nD\ne");
    expect(rows.map((r) => `${r.kind}:${r.text}`)).toEqual(["ctx:a", "del:b", "add:B", "ctx:c", "del:d", "add:D", "ctx:e"]);
    expect(rows[3]).toEqual({ kind: "ctx", a: 3, b: 3, text: "c" });
  });

  it("applies cleanly: the new side is the context plus the added lines", () => {
    const before = "one\ntwo\nthree\nfour\nfive", after = "zero\none\nthree\n4\nfive\nsix";
    const rows = diffLines(before, after);
    expect(rows.filter((r) => r.kind !== "del").map((r) => r.text).join("\n")).toBe(after);
    expect(rows.filter((r) => r.kind !== "add").map((r) => r.text).join("\n")).toBe(before);
  });

  it("falls back to remove-all, add-all for a very large changed region", () => {
    const a = Array.from({ length: 2100 }, (_, i) => `a${i}`).join("\n"), b = Array.from({ length: 2100 }, (_, i) => `b${i}`).join("\n");
    expect(diffStats(diffLines(a, b))).toEqual({ added: 2100, removed: 2100 });
  });
});

describe("collapse", () => {
  it("keeps three lines of context and folds the rest", () => {
    const before = numbered(20), after = [...before];
    after[9] = "changed";
    const rows = collapse(diffLines(before.join("\n"), after.join("\n")));
    expect(rows.map((r) => (r.kind === "gap" ? `gap ${r.count}` : `${r.kind} ${r.text}`))).toEqual([
      "gap 6", "ctx line 7", "ctx line 8", "ctx line 9", "del line 10", "add changed", "ctx line 11", "ctx line 12", "ctx line 13", "gap 7",
    ]);
    expect(diffStats(rows)).toEqual({ added: 1, removed: 1 });
  });

  it("is empty when nothing changed", () => {
    expect(collapse(diffLines("a\nb", "a\nb"))).toEqual([]);
  });
});

describe("parseUnified", () => {
  it("reads a unified diff, skipping the headers and keeping the producer's note", () => {
    expect(parseUnified("--- checkpoint\n+++ current\n x\n-y\n+z\n… diff truncated\n")).toEqual({
      rows: [
        { kind: "ctx", a: 1, b: 1, text: "x" },
        { kind: "del", a: 2, text: "y" },
        { kind: "add", b: 2, text: "z" },
      ],
      note: "… diff truncated",
    });
  });

  it("keeps removed lines that look like headers when they are not the first two lines", () => {
    const { rows } = parseUnified("--- a\n+++ b\n--- not a header\n+++ nor this");
    expect(rows).toEqual([{ kind: "del", a: 1, text: "-- not a header" }, { kind: "add", b: 1, text: "++ nor this" }]);
  });

  it("keeps the first changed line of a hunk-only comparison even when it looks like a file header", () => {
    expect(parseUnified("@@ -10,0 +11,2 @@\n+++ Review path\n+Next line").rows).toEqual([
      { kind: "add", b: 11, text: "++ Review path" },
      { kind: "add", b: 12, text: "Next line" },
    ]);
    expect(parseUnified("@@ -9,1 +9,0 @@\n--- Previous title").rows).toEqual([
      { kind: "del", a: 9, text: "-- Previous title" },
    ]);
  });
});

describe("lineChanges", () => {
  const put = (text: string, changes: { from: number; to: number; insert: string }[]) => [...changes].reverse().reduce((t, c) => t.slice(0, c.from) + c.insert + t.slice(c.to), text);
  it("turns one text into the other, whatever is at the ends", () => {
    const lines = ["", "a", "b", "c", "aa"];
    let seed = 7;
    const pick = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    const some = () => Array.from({ length: pick(7) + 1 }, () => lines[pick(lines.length)]).join("\n");
    for (let i = 0; i < 3000; i++) { const a = some(), b = some(); expect(put(a, lineChanges(a, b)), JSON.stringify([a, b])).toBe(b); }
  });
  it("leaves the lines that are the same alone, and takes Windows line ends as line ends", () => {
    expect(lineChanges("a\nb\nc\n", "a\r\nb\r\nc\r\n")).toEqual([]);
    expect(lineChanges("a\nb\nc\n", "a\nx\nc\nd\n")).toEqual([{ from: 1, to: 3, insert: "\nx" }, { from: 5, to: 5, insert: "\nd" }]);
  });
});

it("keeps edits near both ends of a very long file small", () => {
  const a = numbered(20_000), b = [...a];
  b.splice(19_990, 1, "changed at the end"); b.splice(3, 0, "new at the top");
  const rows = diffLines(a.join("\n"), b.join("\n"));
  expect(diffStats(rows)).toEqual({ added: 2, removed: 1 });
  expect(rows.filter((r) => r.kind !== "add").map((r) => (r as { text: string }).text)).toEqual(a);
  expect(rows.filter((r) => r.kind !== "del").map((r) => (r as { text: string }).text)).toEqual(b);
  // Nothing to hold on to: all removed, all added, as ever.
  const x = Array.from({ length: 3000 }, (_, i) => `x${i}`), y = Array.from({ length: 3000 }, (_, i) => `y${i}`);
  expect(diffStats(diffLines(x.join("\n"), y.join("\n")))).toEqual({ added: 3000, removed: 3000 });
});
