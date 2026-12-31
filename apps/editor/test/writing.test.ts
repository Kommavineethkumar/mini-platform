// Markdown writing tools: what the lines become. Lists that carry on, blocks, tables, contents, and the names of links and pictures.
import { EditorState, type StateCommand, Text } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { parseMarkdown } from "../src/markdown";
import { resolveLink } from "../src/previewLinks";
import { type Kind, setKind } from "../src/writing/blocks";
import { codeLines } from "../src/writing/codeLines";
import { tickHere, toggleCode } from "../src/writing/commands";
import { contentsNow, contentsState } from "../src/writing/contents";
import { type Edit, enter, pass, shift, type Spot, takeOut } from "../src/writing/lists";
import { linkTo, pictureFolder, pictureName } from "../src/writing/names";
import type { Row } from "../src/writing/rows";
import { cellSpan, columnAt, readTable, stepTable, tableLines, type TableStep, writeTable } from "../src/writing/table";

/** `|` is the caret. */
const at = (text: string): { rows: Row[]; spot: Spot } => {
  const lines = text.split("\n"), line = lines.findIndex((l) => l.includes("|")), ch = lines[line]?.indexOf("|") ?? 0;
  return { rows: lines.map((l) => ({ text: l.replace("|", "") })), spot: { line, ch } };
};
const shown = (e: Edit | null): string | null => (e ? e.rows.map((r, i) => (i === e.from.line ? `${r.text.slice(0, e.from.ch)}|${r.text.slice(e.from.ch)}` : r.text)).join("\n") : null);
const press = (text: string) => { const { rows, spot } = at(text); return shown(enter(rows, spot)); };
const tab = (text: string, dir: 1 | -1 = 1, tabs = false) => { const { rows, spot } = at(text); return shown(shift(rows, spot, spot, dir, tabs)); };
const move = (text: string, dir: 1 | -1) => { const { rows, spot } = at(text); return shown(pass(rows, spot, spot, dir)); };

describe("Enter", () => {
  it.each([
    ["a list", "- milk|", "- milk\n- |"],
    ["the middle of an item", "* milk| and tea", "* milk\n* |and tea"],
    ["a done task starts one that is not", "- [x] pay|", "- [x] pay\n- [ ] |"],
    ["a numbered list, the rest counted on", "1. a|\n2. b\n3. c", "1. a\n2. |\n3. b\n4. c"],
    ["a list that says 1. every time", "1. a\n1. b|\n1. c", "1. a\n1. b\n1. |\n1. c"],
    ["ten makes room for what is under it", "8. a|\n9. b\n   - c", "8. a\n9. |\n10. b\n    - c"],
    ["a list with empty lines between", "- a\n\n- b|", "- a\n\n- b\n\n- |"],
    ["an item with others under it", "- a|\n  1. b\n  2. c", "- a\n  1. |\n  2. b\n  3. c"],
    ["a quote", "> wise|", "> wise\n> |"],
    ["a list in a quote", "> - a|", "> - a\n> - |"],
    ["an empty item ends the list", "- a\n- |", "- a\n\n|"],
    ["an empty item in the middle", "1. a\n2. |\n3. b", "1. a\n\n|\n2. b"],
    ["an empty item under another goes out a step", "1. a\n   - b\n   - |", "1. a\n   - b\n2. |"],
    ["an empty line of a quote ends it", "> a\n> |", "> a\n\n|"],
  ])("%s", (_name, from, to) => { expect(press(from)).toBe(to); });
  it("leaves the rest alone", () => {
    for (const text of ["plain|", "|- a", "# Title|", "- - -|"]) expect(press(text)).toBeNull();
    expect(enter([{ text: "- a", code: true }], { line: 0, ch: 3 })).toBeNull();
  });
});

describe("Tab and moving", () => {
  it.each([
    ["under the item before", "- a\n- b|", "- a\n  - b|"],
    ["numbers of both lists", "1. a\n2. b|\n3. c", "1. a\n   1. b|\n2. c"],
    ["into the list that is there", "1. a\n   - x\n2. b|", "1. a\n   - x\n   - b|"],
    ["with what is under it", "- a\n- b|\n  - c\n- d", "- a\n  - b|\n    - c\n- d"],
    ["the first item stays", "- a|\n- b", "- a|\n- b"],
  ])("in: %s", (_name, from, to) => { expect(tab(from)).toBe(to); });
  it("in, with tabs", () => { expect(tab("- a\n- b|", 1, true)).toBe("- a\n\t- b|"); });
  it("out: joins the list it comes to", () => {
    expect(tab("1. a\n   - b|\n2. c", -1)).toBe("1. a\n2. b|\n3. c");
    expect(tab("1. a\n   - b|\n   - c", -1)).toBe("1. a\n2. b|\n   - c"); // what came after it goes under it, where it was
    expect(tab("- a|", -1)).toBe("- a|");
    expect(tab("words|", -1)).toBeNull();
  });
  it("past its neighbour, numbers in order", () => {
    expect(move("1. a\n2. b|\n   - c\n3. d", -1)).toBe("1. b|\n   - c\n2. a\n3. d");
    expect(move("1. a|\n2. b\n   - c", 1)).toBe("1. b\n   - c\n2. a|");
    expect(move("- a|", 1)).toBeNull();
  });
  it("counts again when a line goes", () => { expect(takeOut(at("1. a\n2. |b\n3. c").rows, 1, 1)?.rows.map((r) => r.text)).toEqual(["1. a", "2. c"]); });
});

describe("the style of lines", () => {
  const make = (text: string, kind: Kind) => { const rows = text.split("\n").map((t) => ({ text: t })); return setKind(rows, { line: 0, ch: 0 }, { line: rows.length - 1, ch: rows[rows.length - 1]?.text.length ?? 0 }, kind).rows.map((r) => r.text).join("\n"); };
  it.each<[string, Kind, string]>([
    ["Plan", "h2", "## Plan"], ["## Plan", "h2", "Plan"], ["# Plan", "h3", "### Plan"], ["- Plan", "h1", "# Plan"], ["Plan\n====", "h2", "## Plan"],
    ["a\nb", "bullet", "- a\n- b"], ["- a\n- b", "bullet", "a\nb"], ["- a\n  - b\n- c", "number", "1. a\n  1. b\n2. c"], ["1. a\n2. b", "task", "1. [ ] a\n2. [ ] b"], ["- [x] a", "bullet", "- a"],
    ["a\n\nb", "quote", "> a\n> \n> b"], ["> a\n> b", "quote", "a\nb"], ["", "task", "- [ ] "], ["> ## a", "text", "a"],
  ])("%j as %s", (from, kind, to) => { expect(make(from, kind)).toBe(to); });
});

describe("tables", () => {
  const T = ["| Item | Price |", "|:--|--:|", "| Tea | 3 |", "| a \\| b | 12 |"];
  const lines = (list: string[]) => (n: number) => list[n];
  it("finds one as the preview does, in a quote too, and not without its line of dashes", () => {
    expect(tableLines(lines(["x", ...T, "", "y"]), 3)).toEqual({ from: 1, to: 4 });
    expect(tableLines(lines(["> a | b", "> --|--", "> 1 | 2"]), 2)).toEqual({ from: 0, to: 2 });
    expect(tableLines(lines(["a | b", "c | d"]), 1)).toBeNull();
  });
  it("puts the columns in line and keeps every word", () => {
    expect(writeTable(readTable(T))).toEqual(["| Item   | Price |", "| :----- | ----: |", "| Tea    |     3 |", "| a \\| b |    12 |"]);
    expect(writeTable(readTable(["| 名前 | b |", "|---|---|", "| x | y | lost? |"]))).toEqual(["| 名前 | b   |       |", "| ---- | --- | ----- |", "| x    | y   | lost? |"]);
    const [tidy] = parseMarkdown(writeTable(readTable(T)).join("\n")), [was] = parseMarkdown(T.join("\n"));
    expect(tidy).toEqual(was);
  });
  it("adds, moves, aligns and removes rows and columns", () => {
    const go = (step: TableStep, row: number, col: number) => { const made = stepTable(readTable(T), { row, col }, step); return made && [made.table.rows.map((r) => r.join()).join(";"), made.table.align.join(), made.at.row, made.at.col]; };
    expect(go("rowBelow", 1, 0)).toEqual(["Item,Price;Tea,3;,;a | b,12", "left,right", 2, 0]);
    expect(go("rowDown", 1, 1)).toEqual(["Item,Price;a | b,12;Tea,3", "left,right", 2, 1]);
    expect(go("rowRemove", 2, 0)).toEqual(["Item,Price;Tea,3", "left,right", 1, 0]);
    expect(go("rowRemove", 0, 0)?.[0]).toBe("Item,Price;Tea,3;a | b,12"); // the heading row stays
    expect(go("colRight", 0, 0)).toEqual(["Price,Item;3,Tea;12,a | b", "right,left", 0, 1]);
    expect(go("colBefore", 1, 1)).toEqual(["Item,,Price;Tea,,3;a | b,,12", "left,,right", 1, 1]);
    expect(go("colRemove", 1, 1)).toEqual(["Item;Tea;a | b", "left", 1, 0]);
    expect(go("alignCenter", 1, 1)?.[1]).toBe("left,center");
    expect(stepTable(readTable(["| a |", "| - |"]), { row: 0, col: 0 }, "colRemove")).toBeNull();
  });
  it("knows the cell of a place, with and without the outer pipes", () => {
    expect(columnAt("| a \\| b | 12 |", 12, 2)).toBe(1);
    expect(columnAt("a | b", 0, 2)).toBe(0);
    expect(cellSpan("| a \\| b | 12 |", 0)).toEqual({ from: 2, to: 8 });
    expect(cellSpan("|     |     |", 1)).toEqual({ from: 8, to: 8 });
  });
});

describe("table of contents", () => {
  const page = (...lines: string[]) => Text.of(lines);
  it("lists the headings by the names the preview goes to, without the title or what is in code", () => {
    const doc = page("# Trip", "", "## What's new?", "```", "# not one", "```", "### A `b` [c](d.md)", "## Dates", "----", "Dates", "-----");
    expect(contentsNow(doc)).toEqual(["<!-- toc -->", "", "- [What's new?](#whats-new)", "  - [A b c](#a-b-c)", "- [Dates](#dates)", "- [Dates](#dates-1)", "", "<!-- tocstop -->"]);
    expect(contentsNow(page("words"))).toBeNull();
  });
  it("says when it is out of date, and the preview leaves its notes out", () => {
    const made = ["# Trip", "", "<!-- toc -->", "", "- [Dates](#dates)", "", "<!-- /toc -->", "", "## Dates"];
    expect(contentsState(page(...made))).toBe("right");
    expect(contentsState(page(...made, "## Costs"))).toBe("old");
    expect(contentsState(page("## Dates"))).toBe("none");
    expect(parseMarkdown(made.join("\n")).map((b) => b.t)).toEqual(["heading", "list", "heading"]);
  });
  it("code and settings at the top are neither", () => {
    expect([...codeLines(page("---", "a: 1", "---", "x", "- ~~~", "  y", "  ~~~", "z"))]).toEqual([0, 3, 3, 3, 0, 2, 1, 2, 0]);
  });
});

describe("names", () => {
  it.each([["notes/a.md", "notes/b.md", "b.md"], ["notes/a.md", "plan (1).md", "../plan%20%281%29.md"], ["a.md", "x/100% #1.md", "x/100%25%20%231.md"], ["a/b/c.md", "a/d/e.png", "../d/e.png"]])("%s to %s", (from, to, link) => {
    expect(linkTo(from, to)).toBe(link);
    expect(resolveLink(from, link)?.path).toBe(to);
  });
  it("a picture takes a free name, and goes where the page's pictures are", () => {
    expect(pictureName("image.png", "png", "notes/My trip.md", new Set(["my-trip-1.png"]))).toBe("My-trip-2.png");
    expect(pictureName("Map of Oslo.PNG", "png", "a.md", new Set())).toBe("Map-of-Oslo.png");
    expect(pictureFolder("notes/a.md", "", ["old"])).toBe("notes/images");
    expect(pictureFolder("a.md", "", ["Assets", "src"])).toBe("Assets");
    expect(pictureFolder("notes/a.md", "![x](../shots/x.png)", ["images"])).toBe("shots");
  });
});

describe("commands on a selection", () => {
  const run = (command: StateCommand, doc: string, anchor: number, head: number): string => {
    let state = EditorState.create({ doc, selection: { anchor, head } });
    command({ state, dispatch: (tr) => { state = tr.state; } });
    return state.doc.toString();
  };
  it("whole lines picked, up to the start of the next one, leave that next line alone", () => {
    expect(run(tickHere, "- [ ] a\n- [ ] b", 0, 8)).toBe("- [x] a\n- [ ] b");
    expect(run(tickHere, "- [ ] a\n- [ ] b\n- [ ] c", 16, 0)).toBe("- [x] a\n- [x] b\n- [ ] c");
    expect(run(toggleCode, "a\nb\nc", 0, 4)).toBe("```\na\nb\n```\nc");
    expect(run(toggleCode, "a\nb\nc", 0, 3)).toBe("```\na\nb\n```\nc");
    expect(run(toggleCode, "\nb", 0, 0)).toBe("```\n\n```\nb");
  });
  it("a code block taken off loses both its fences, also when the selection starts or ends outside its words", () => {
    expect(run(toggleCode, "```\na\n```\nwords\nmore", 4, 12)).toBe("a\nwords\nmore");
    expect(run(toggleCode, "```\na\nb\n```\nwords", 0, 11)).toBe("a\nb\nwords");
    expect(run(toggleCode, "```\na\nb\n```\nwords", 4, 5)).toBe("a\nb\nwords");
  });
});
