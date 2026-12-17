// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { DiffView, parseUnified } from "../src/ui/DiffView";
import { WORD_TOKENS_MAX, wordMarks, wordPair, wordTokens } from "../src/ui/wordDiff";

/** The value, failing the test when it is missing. */
function must<T>(v: T | null | undefined): T {
  if (v === null || v === undefined) throw new Error("missing");
  return v;
}
const changedText = (parts: { text: string; changed: boolean }[]) => parts.filter((p) => p.changed).map((p) => p.text);

describe("wordTokens", () => {
  it("cuts a line into words, spaces and marks that join back to the line", () => {
    const line = "  const total = price * 1.2; // café";
    const t = wordTokens(line);
    expect(t.join("")).toBe(line);
    expect(t).toContain("café");
    expect(t).toContain(";");
  });
});

describe("wordPair", () => {
  it("marks only the word that changed", () => {
    const pair = must(wordPair("const total = price * 1.2;", "const total = price * 1.25;"));
    expect(changedText(pair[0])).toEqual(["2"]);
    expect(changedText(pair[1])).toEqual(["25"]);
    expect(pair[0].map((p) => p.text).join("")).toBe("const total = price * 1.2;");
  });

  it("marks a changed phrase as one piece, the space between its words included", () => {
    expect(wordPair("The run stopped at its step limit.", "The run waited for your answer.")).toBeNull();
    const near = must(wordPair("Send the report to the whole team today.", "Send the short report to the design team today."));
    expect(changedText(near[1])).toEqual(["short ", "design"]);
  });

  it("leaves a rewrite alone: lines that share too little", () => {
    expect(wordPair("return a + b;", "throw new Error(message);")).toBeNull();
  });

  it("leaves equal, empty and very long lines alone", () => {
    expect(wordPair("same", "same")).toBeNull();
    expect(wordPair("", "x")).toBeNull();
    const long = Array.from({ length: WORD_TOKENS_MAX }, (_, i) => `w${i}`).join(" ");
    expect(wordPair(long, `${long} more`)).toBeNull();
  });
});

describe("wordMarks", () => {
  it("pairs a run of removed lines with the run of added lines after it, in order", () => {
    const rows = parseUnified("@@ -1,3 +1,3 @@\n-let a = 1;\n-let b = 2;\n+let a = 10;\n+let b = 20;\n ctx");
    const marks = wordMarks(rows);
    expect([...marks.keys()].sort()).toEqual([1, 2, 3, 4]);
    expect(changedText(must(marks.get(3)))).toEqual(["10"]);
    expect(changedText(must(marks.get(4)))).toEqual(["20"]);
  });

  it("leaves lines past the shorter run whole, and plain additions unmarked", () => {
    const rows = parseUnified("@@ -1,1 +1,2 @@\n-let a = 1;\n+let a = 2;\n+let c = 3;");
    const marks = wordMarks(rows);
    expect(marks.has(1)).toBe(true);
    expect(marks.has(2)).toBe(true);
    expect(marks.has(3)).toBe(false);
    expect(wordMarks(parseUnified("@@ -0,0 +1,1 @@\n+new line"))).toEqual(new Map());
  });
});

describe("DiffView", () => {
  it("draws the changed words as marks and keeps each line's text as it was", () => {
    const host = document.createElement("div");
    act(() => render(<DiffView diff={{ path: "a.ts", unified: "@@ -1,1 +1,1 @@\n-const n = 1;\n+const n = 2;" }} />, host));
    const marks = [...host.querySelectorAll("mark.diff-word")].map((m) => m.textContent);
    expect(marks).toEqual(["1", "2"]);
    const cells = [...host.querySelectorAll("tr.diff-row.del td, tr.diff-row.add td")].map((td) => td.textContent ?? "");
    expect(cells.some((t) => t.includes("const n = 1;"))).toBe(true);
    expect(cells.some((t) => t.includes("const n = 2;"))).toBe(true);
    act(() => render(null, host));
  });
});
