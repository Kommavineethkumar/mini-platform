import { describe, expect, it } from "vitest";
import { ageWords, answerTable, answerText, compareLines, compareTables, markWords, matchLines, nameLikeness, readText, sameHead, shortNames, stretches } from "../src/compare/compare";

const texts = (a: string, b: string) => { const x = readText(a), y = readText(b), rows = compareLines(x.lines, y.lines); return { rows, answer: answerText(x, y, rows, "old.md", "new.md") }; };
const marked = (pieces: { text: string; on: boolean }[]) => pieces.map((p) => p.on ? `[${p.text}]` : p.text).join("");

describe("texts", () => {
  it("pairs a changed line and marks only the words that changed", () => {
    const { rows, answer } = texts("Doors open at 9:30\nBring a pen\nThanks\n", "Doors open at 10:15\nBring a pen\nParking is behind the hall\nThanks\n");
    expect(rows.map((r) => r.kind)).toEqual(["changed", "same", "right", "same"]);
    const [first] = rows;
    expect(first?.kind === "changed" && [marked(first.left), marked(first.right)]).toEqual(["Doors open at [9]:[30]", "Doors open at [10]:[15]"]);
    expect(answer).toEqual({ line: "2 places differ", more: "1 line changed and 1 line only in new.md.", places: 2 });
  });
  it("one mark covers changed words next to each other", () => {
    const { left, right } = markWords("The small hall is free", "The big room is free");
    expect([marked(left), marked(right)]).toEqual(["The [small hall] is free", "The [big room] is free"]);
  });
  it("two lines with nothing in common are not called one changed line", () => {
    expect(texts("Order paper\n", "Ring Priya\n").rows.map((r) => r.kind)).toEqual(["left", "right"]);
    expect(texts("Order paper\n", "Ring Priya\n").answer.line).toBe("Nothing is the same in these two");
  });
  it("keeps the numbers of the lines on both sides", () => {
    const { rows } = texts("a\nb\nc\nd", "a\nx x\nb\nd");
    expect(rows.map((r) => [r.kind, "a" in r ? r.a : 0, "b" in r ? r.b : 0])).toEqual([["same", 1, 1], ["right", 0, 2], ["same", 2, 3], ["left", 3, 0], ["same", 4, 4]]);
  });
  it("says it when only what cannot be seen differs", () => {
    expect(texts("one\r\ntwo\r\n", "one\ntwo\n").answer).toMatchObject({ line: "Only the line endings differ", places: 0 });
    expect(texts("one\ntwo", "one\ntwo\n").answer).toMatchObject({ line: "Only the line break at the very end differs", more: "Only new.md ends with a line break." });
    expect(texts("\uFEFFone\n", "one\n").answer.line).toBe("Only an invisible mark at the start differs");
    expect(texts("\uFEFFone\r\ntwo\r\n", "one\ntwo\n").answer.line).toBe("Only the line endings and an invisible mark at the start differ");
    expect(texts("a  b\nc\n", "a b\n\nc\n").answer.line).toMatch(/^Only spaces and blank lines differ, in \d place/);
    expect(texts("one\n", "one\n").answer.line).toBe("The same");
    expect(texts("", "one\n").answer.line).toBe("old.md is empty");
  });
  it("words that moved apart from spaces are not called spaces", () => { expect(texts("a b c\n", "a c b\n").answer.line).toBe("1 place differs"); });
  it("a long text with changes all over is still matched line by line, and quickly", () => {
    const a = Array.from({ length: 30_000 }, (_, i) => `line ${i} holds ${i * 7}`), b = a.map((l, i) => i % 10 === 3 ? `${l} more` : l);
    b.splice(15_000, 0, "a new one");
    const began = performance.now(), rows = compareLines(a, b);
    expect(rows.filter((r) => r.kind === "changed")).toHaveLength(3000);
    expect(rows.filter((r) => r.kind === "right")).toHaveLength(1);
    expect(rows.some((r) => r.kind === "left")).toBe(false);
    expect(performance.now() - began).toBeLessThan(5000);
  });
  it("two long texts with nothing in common end quickly", () => {
    const side = (n: number) => Array.from({ length: 20_000 }, (_, i) => `${n}${i}`);
    expect(matchLines(side(1), side(2))).toEqual([]);
    expect(matchLines(Array(3000).fill("a").concat(Array(3000).fill("b")), Array(3000).fill("b").concat(Array(3000).fill("a"))).length).toBeLessThanOrEqual(3000);
  });
  it("matching always keeps the order on both sides", () => {
    let seed = 7;
    const pick = () => { seed = (seed * 48271) % 2147483647; return seed % 6; };
    for (let n = 0; n < 60; n++) {
      const a = Array.from({ length: 40 }, () => String(pick())), b = Array.from({ length: 35 }, () => String(pick()));
      const pairs = matchLines(a, b);
      pairs.forEach(([i, j], k) => { expect(a[i]).toBe(b[j]); if (k) { expect(i).toBeGreaterThan(pairs[k - 1]?.[0] ?? -1); expect(j).toBeGreaterThan(pairs[k - 1]?.[1] ?? -1); } });
      const rows = compareLines(a, b);
      expect(rows.flatMap((r) => r.kind === "same" || r.kind === "left" ? [r.text] : r.kind === "changed" ? [r.left.map((p) => p.text).join("")] : [])).toEqual(a);
      expect(rows.flatMap((r) => r.kind === "same" || r.kind === "right" ? [r.text] : r.kind === "changed" ? [r.right.map((p) => p.text).join("")] : [])).toEqual(b);
    }
  });
});

it("puts equal stretches away and numbers what differs", () => {
  const rows = [..."======x=====yy=========="];
  const parts = stretches(rows, (r) => r === "=");
  expect(parts.map((p) => p.kind === "place" ? `place ${p.place}: ${p.rows.length}` : `${p.kind}: ${p.rows.length}`)).toEqual(["rows: 6", "place 1: 1", "rows: 5", "place 2: 2", "rows: 3", "fold: 7"]);
  expect(parts.flatMap((p) => p.rows)).toEqual(rows);
});

describe("tables", () => {
  const head = ["Order", "Item", "Amount"];
  const old = [head, ["A1", "Paper", "40"], ["A2", "Printing", "120"], ["A3", "Tape", "6"], ["A4", "Ink", "31"]];
  it("matches rows by the column that names them", () => {
    const diff = compareTables(old, [head, ["A1", "Paper", "40"], ["A2", "Printing", "135"], ["A4", "Ink", "31"], ["A5", "Pens", "9"]]);
    expect(diff.by).toBe("Order");
    expect(diff.rows.map((r) => r.kind)).toEqual(["same", "changed", "left", "same", "right"]);
    expect(answerTable(diff, "old.csv", "new.csv")).toEqual({ line: "3 rows differ", more: "1 changed, 1 only in old.csv and 1 only in new.csv. Rows are matched by “Order”.", places: 2 });
  });
  it("tells another order from another content", () => {
    const diff = compareTables(old, [head, old[3] ?? [], old[1] ?? [], old[2] ?? [], old[4] ?? []]);
    expect(answerTable(diff, "a", "b").line).toBe("The same rows, in another order");
  });
  it("without a column of names, rows are matched by place", () => {
    const h = ["Item", "Amount"], diff = compareTables([h, ["Tea", "3"], ["Tea", "3"], ["Milk, whole", "2"]], [h, ["Tea", "3"], ["Tea", "3"], ["Milk, whole", "4"], ["Tea", "3"]]);
    expect(diff.by).toBeUndefined();
    expect(diff.rows.map((r) => r.kind)).toEqual(["same", "same", "changed", "right"]);
  });
  it("only tables with the same heading are compared by row", () => {
    expect(sameHead([["\uFEFFa", "b "]], [["a", "b"]])).toBe(true);
    expect(sameHead([["a", "b"]], [["b", "a"]])).toBe(false);
    expect(sameHead([["a"]], [["a"]])).toBe(false);
  });
});

describe("files", () => {
  it("says which is newer, in words", () => {
    const now = Date.UTC(2026, 4, 20), day = 86_400_000;
    expect(ageWords(now, now - 3 * day)).toBe("Newer, by 3 days");
    expect(ageWords(now - 3 * day, now)).toBe("Older");
    expect(ageWords(now, now - 3_600_000)).toBe("Newer, by 1 hour");
    expect(ageWords(now, now - 1000)).toBe("Changed at the same time");
    expect(ageWords(0, now)).toBe("");
  });
  it("puts the most alike name first", () => {
    const names = ["Budget.csv", "Agenda.md", "Harbour cafe notes (copy).md", "Harbour cafe photo.jpg", "Interview notes.md"];
    expect([...names].sort((a, b) => nameLikeness("Harbour cafe notes.md", b) - nameLikeness("Harbour cafe notes.md", a))[0]).toBe("Harbour cafe notes (copy).md");
    expect(nameLikeness("Plan v2 final.docx", "Plan.docx")).toBeGreaterThan(1);
  });
  it("calls two files of one name by their folders", () => {
    expect(shortNames("Archive/Plan.md", "Plan.md")).toEqual(["the file in Archive", "the file in Workspace"]);
    expect(shortNames("a/x/Plan.md", "b/x/Plan.md")).toEqual(["a/x/Plan.md", "b/x/Plan.md"]);
  });
});
