// "Type / to add" (labs): what opens the menu, what each choice writes, and what a paste becomes.
import { describe, expect, it } from "vitest";
import { ADD_CHOICES, asked, editFor, inFence, linkNote, matchChoices, matchTitles, pasteFor, tableFromCells, type AddId, type Edit } from "../src/insert/rules";
import { TASK_LINE } from "../src/core";

const apply = (text: string, e: Edit) => text.slice(0, e.from) + e.insert + text.slice(e.to);
/** `‸` marks the caret; after an edit that selects words, one stands on each side of them. */
const at = (marked: string) => { const caret = marked.indexOf("‸"); return { text: marked.replace("‸", ""), caret }; };
const ask = (marked: string) => { const { text, caret } = at(marked); return asked(text, caret); };
const choose = (id: AddId, marked: string) => {
  const { text, caret } = at(marked);
  const now = asked(text, caret);
  if (!now) throw new Error("nothing asked");
  const e = editFor(id, text, now.at, caret, "24 December 2026");
  const next = apply(text, e);
  return `${next.slice(0, e.selFrom)}‸${next.slice(e.selFrom, e.selTo)}${e.selTo > e.selFrom ? "‸" : ""}${next.slice(e.selTo)}`;
};

describe("what opens the menu", () => {
  it("a slash at the start of a line or after a space, with the word after it", () => {
    expect(ask("/‸")).toEqual({ kind: "add", at: 0, query: "" });
    expect(ask("Title\n/he‸")).toEqual({ kind: "add", at: 6, query: "he" });
    expect(ask("Call Maya /to‸ later")).toEqual({ kind: "add", at: 10, query: "to" });
    expect(ask("/small h‸")).toEqual({ kind: "add", at: 0, query: "small h" });
  });
  it("not in a word, an address, a path or before a space", () => {
    for (const t of ["and/‸", "and/or‸", "https://‸", "https:/‸", "24/12‸", "/usr/bin‸", "/usr/‸", "yes / ‸", "yes / no‸", "none‸"]) expect(ask(t), t).toBeNull();
  });
  it("two square brackets, until they are closed or named", () => {
    expect(ask("See [[‸")).toEqual({ kind: "note", at: 4, query: "" });
    expect(ask("See [[Launch pl‸")).toEqual({ kind: "note", at: 4, query: "Launch pl" });
    expect(ask("See [[Launch]]‸")).toBeNull();
    expect(ask("See [[Launch|pla‸")).toBeNull();
    expect(ask("See [one‸")).toBeNull();
  });
  it("never in code", () => {
    expect(ask("```\n/‸\n```")).toBeNull();
    expect(ask("~~~js\n[[‸")).toBeNull();
    expect(ask("Run `ls /‸`")).toBeNull();
    expect(ask("```\ncode\n```\n/‸")).not.toBeNull();
    expect(ask("Run `ls` then /‸")).not.toBeNull();
  });
  it("knows a longer fence that holds a shorter one", () => {
    const t = "````\n```\ninside\n```\n````\nafter";
    expect(inFence(t, t.indexOf("inside"))).toBe(true);
    expect(inFence(t, t.indexOf("after"))).toBe(false);
  });
});

describe("which choices a word leaves", () => {
  const ids = (q: string) => matchChoices(q).map((c) => c.id);
  it("all of them before a word is typed", () => expect(ids("")).toEqual(ADD_CHOICES.map((c) => c.id)));
  it("the label's start first, then its other words and names", () => {
    expect(ids("he")).toEqual(["heading", "subheading"]);
    expect(ids("TO")[0]).toBe("todo");
    expect(ids("task")).toEqual(["todo"]);
    expect(ids("small h")).toEqual(["subheading"]);
    expect(ids("zebra")).toEqual([]);
    expect(ids("no ")).toEqual([]);
  });
  it("note titles: starts, then words, then anywhere, once each and only ones a link can hold", () => {
    const titles = ["Weekly plan", "Launch plan", "Plan for March", "Airplane tickets", "launch PLAN", "Odd [title]", ""];
    expect(matchTitles("plan", titles)).toEqual(["Plan for March", "Weekly plan", "Launch plan", "Airplane tickets"]);
    expect(matchTitles("", titles, 2)).toEqual(["Weekly plan", "Launch plan"]);
    expect(matchTitles("odd", titles)).toEqual([]);
  });
});

describe("what a choice writes", () => {
  it("line marks go to the start of the line and keep its words", () => {
    expect(choose("heading", "T\n/he‸")).toBe("T\n## ‸");
    expect(choose("heading", "/‸")).toBe("# ‸");
    expect(choose("subheading", "T\n/‸")).toBe("T\n### ‸");
    expect(choose("todo", "T\nCall Maya /to‸")).toBe("T\n- [ ] Call Maya‸");
    expect(choose("todo", "T\n  - Call Maya /‸")).toBe("T\n  - [ ] Call Maya‸");
    expect(choose("bullets", "T\n- [x] Done /‸")).toBe("T\n- Done‸");
    expect(choose("quote", "T\n/‸ said Maya")).toBe("T\n> ‸ said Maya");
    expect(choose("numbers", "T\n/‸")).toBe("T\n1. ‸");
    expect(choose("numbers", "T\n2. Two\n/‸")).toBe("T\n2. Two\n3. ‸");
    expect(TASK_LINE.test("- [ ] Call Maya")).toBe(true);
  });
  it("blocks stand on lines of their own", () => {
    expect(choose("table", "T\n/ta‸")).toBe("T\n\n| ‸Column 1‸ | Column 2 |\n| --- | --- |\n|  |  |");
    expect(choose("table", "Numbers /ta‸\nnext")).toBe("Numbers\n\n| ‸Column 1‸ | Column 2 |\n| --- | --- |\n|  |  |\n\nnext");
    expect(choose("code", "T\n\n/‸\n\nnext")).toBe("T\n\n```\n‸\n```\n\nnext");
    expect(choose("divider", "Words\n/‸")).toBe("Words\n\n---\n‸");
    expect(choose("divider", "Words\n\n/‸\n\nmore")).toBe("Words\n\n---\n‸\nmore");
    expect(choose("divider", "Words\n/‸\nmore")).toBe("Words\n\n---\n‸\nmore");
  });
  it("the date and a link go where the slash was", () => {
    expect(choose("date", "Met on /da‸ with Maya")).toBe("Met on 24 December 2026‸ with Maya");
    expect(choose("note", "See /li‸")).toBe("See [[‸");
  });
  it("a note's title closes the link, taking in brackets already there", () => {
    expect(apply("See [[La", linkNote("See [[La", 4, 8, "Launch plan"))).toBe("See [[Launch plan]]");
    expect(apply("See [[La]] now", linkNote("See [[La]] now", 4, 8, "Launch plan"))).toBe("See [[Launch plan]] now");
  });
});

describe("pasted cells", () => {
  it("become a table, first row as its heading", () => {
    expect(tableFromCells("Item\tCost\r\nDesk\t120\r\nLamp\t35\r\n")).toEqual({ text: "| Item | Cost |\n| --- | --- |\n| Desk | 120 |\n| Lamp | 35 |", rows: 3, columns: 2 });
    expect(tableFromCells("Mon\tTue\tWed")?.text).toBe("| Mon | Tue | Wed |\n| --- | --- | --- |");
  });
  it("keep empty cells, and bars and line breaks inside a cell", () => {
    expect(tableFromCells('\tQ1\nA|B\t"two\nlines ""x"""')?.text).toBe('|  | Q1 |\n| --- | --- |\n| A\\|B | two lines "x" |');
  });
  it("leave text that is not a grid alone", () => {
    for (const t of ["one\ntwo", "\tif (x) {\n\t\treturn;\n\t}", "\tindented", "a\tb\njust a line", "a\tb\nc\td\te"]) expect(tableFromCells(t), t).toBeNull();
  });
  it("replace what was chosen, with room around, and first as plain text", () => {
    const p = pasteFor("Costs\nold\nend", 6, 9, "a\tb\nc\td\n");
    expect(p && apply("Costs\nold\nend", p.plain)).toBe("Costs\na\tb\nc\td\n\nend");
    expect(p && apply(apply("Costs\nold\nend", p.plain), p.rich)).toBe("Costs\n\n| a | b |\n| --- | --- |\n| c | d |\n\nend");
    expect(p?.said).toContain("2 columns and 2 rows");
  });
  it("not in code or in a table already there", () => {
    expect(pasteFor("```\n\n```", 4, 4, "a\tb\nc\td")).toBeNull();
    expect(pasteFor("| a |", 4, 4, "a\tb")).toBeNull();
  });
});

describe("an address pasted over words", () => {
  const link = (text: string, words: string, raw: string) => { const from = text.indexOf(words); const p = pasteFor(text, from, from + words.length, raw); return p && apply(apply(text, p.plain), p.rich); };
  it("links them", () => {
    expect(link("Read the guide today", "the guide", "https://example.com/a?b=1\n")).toBe("Read [the guide](https://example.com/a?b=1) today");
    expect(link("Read the guide today", " the guide ", "https://example.com/a_(b)")).toBe("Read [the guide](https://example.com/a_%28b%29) today");
  });
  it("stays an ordinary paste with nothing chosen, over an address, in a link or in code", () => {
    expect(pasteFor("Read ", 5, 5, "https://example.com")).toBeNull();
    expect(link("Read https://old.example", "https://old.example", "https://example.com")).toBeNull();
    expect(link("[guide](here)", "here", "https://example.com")).toBeNull();
    expect(link("[guide](here)", "[guide]", "https://example.com")).toBeNull();
    expect(link("two\nlines", "two\nlines", "https://example.com")).toBeNull();
    expect(link("`code`", "code", "https://example.com")).toBeNull();
    expect(link("words", "words", "javascript:alert(1)")).toBeNull();
    expect(link("words", "words", "see https://example.com")).toBeNull();
  });
});
