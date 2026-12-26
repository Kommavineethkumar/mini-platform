// Text side by side (columns/): how a note writes it, and what every way out of the note makes of it.
// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { columnLines, sideBySide, widthsOf, withOneMore, withWidths } from "../src/columns/model";
import { previewOf } from "../src/core";
import { blockOf, turnInto } from "../src/format/blocks";
import { markdownFromHtml } from "../src/insert/fromHtml";
import { ADD_CHOICES, MORE_CHOICES, editFor, matchChoices, type Edit } from "../src/insert/rules";
import { markdownHtml, noteHtml } from "../src/portable";
import { boxHead } from "../src/rich/box";
import { plainRich } from "../src/rich/plain";
import { clipboardHtml } from "../src/ui/copyFormatted";

const TWO = "> [!columns|2:1]\n> ## Good\n>\n> - tea\n>\n> ---\n>\n> ## Bad\n>\n> No **milk**.";
const did = (text: string, e: Edit | null) => (e ? text.slice(0, e.from) + e.insert + text.slice(e.to) : null);

describe("how a note writes them", () => {
  it("reads the name and the widths", () => {
    expect(boxHead("[!columns|2:1]")).toMatchObject({ look: "columns", more: "2:1", title: "" });
    expect(boxHead("[!note|wide]- Title")).toMatchObject({ look: "note", fold: "-", title: "Title" });
    expect(widthsOf({ more: "2:1" }, 2)).toEqual([2, 1]);
    expect(widthsOf({ more: "2:1" }, 3)).toEqual([1, 1, 1]);
    expect(widthsOf({ more: "0:x" }, 2)).toEqual([1, 1]);
  });
  it("cuts at a rule, not at one in code, and never into more than four", () => {
    expect(columnLines(["a", "---", "```", "---", "```", "b"])).toEqual([["a"], ["```", "---", "```", "b"]]);
    expect(columnLines([])).toEqual([[]]);
    expect(columnLines("1 --- 2 --- 3 --- 4 --- 5".split(" "))).toHaveLength(4);
  });
  it("changes only its first line for the widths, and adds a column under its last", () => {
    expect(withWidths("> [!columns]", [1, 2])).toBe("> [!columns|1:2]");
    expect(withWidths("> > [!columns|1:2] Trip", [1, 1])).toBe("> > [!columns] Trip");
    expect(withWidths("> words", [1, 2])).toBeNull();
    expect(withOneMore("> [!columns]", "> last")).toBe("> last\n>\n> ---\n>\n> New column");
    expect(withOneMore("> [!columns]", ">")).toBe(">\n> ---\n>\n> New column");
    expect(withOneMore("> [!columns]", "> > in a box")).toBe("> > in a box\n>\n> ---\n>\n> New column");
  });
  it("puts chosen lines side by side: by their headings, or in two halves", () => {
    expect(sideBySide(["## A", "", "a", "", "## B", "b", "", "## C"])).toEqual([["## A", "", "a"], ["## B", "b"], ["## C"]]);
    expect(sideBySide(["one", "", "two", "", "three", "", "four"])).toEqual([["one", "", "two"], ["three", "", "four"]]);
    expect(sideBySide(["- a", "- b"])).toEqual([["- a", "- b"], []]);
  });
});

describe("writing them", () => {
  it("/columns takes the words of the line into the first, and the caret to the empty one", () => {
    const text = "# T\n\nTea/col", e = editFor("columns", text, text.length - 4, text.length, "");
    expect(did(text, e)).toBe("# T\n\n> [!columns]\n> Tea\n>\n> ---\n>\n> ");
    expect(e.selFrom).toBe(did(text, e)?.length);
    const none = editFor("columns3", "/col", 0, 4, "");
    expect(did("/col", none)).toBe("> [!columns]\n> \n>\n> ---\n>\n> \n>\n> ---\n>\n> ");
    expect(none.selFrom).toBe("> [!columns]\n> ".length);
    const found = matchChoices("col", [...ADD_CHOICES, ...MORE_CHOICES]).map((c) => c.id);
    expect(found[0]).toBe("columns");
    expect(found).toContain("columns3");
  });
  it("Turn into makes them of chosen lines and takes them apart again", () => {
    const text = "# T\n\nOne\n\nTwo", made = did(text, turnInto(text, 5, text.length, "columns"));
    expect(made).toBe("# T\n\n> [!columns]\n> One\n>\n> ---\n>\n> Two");
    expect(blockOf(made ?? "", 5, 20)).toBe("columns");
    expect(did(made ?? "", turnInto(made ?? "", 5, 20, "plain"))).toBe(text);
  });
});

describe("on the way out", () => {
  it("a page sets them side by side, and only a page with columns has their look", () => {
    const html = markdownHtml(TWO);
    expect(html).toContain('<div class="cols n2" data-box="columns" data-more="2:1"><div class="col w2">');
    expect(noteHtml({ text: TWO } as never)).toContain(".col.w2{flex-grow:2}");
    expect(noteHtml({ text: "words" } as never)).not.toContain(".cols");
  });
  it("what is copied is a table, and comes back as columns", () => {
    const mail = clipboardHtml(TWO);
    expect(mail).toMatch(/<table role="presentation"[^>]*>.*<td width="67%"/s);
    for (const html of [mail, markdownHtml(TWO)]) expect(markdownFromHtml(html)).toBe(TWO);
  });
  it("a reader without columns gets one under the other, and a list its words", () => {
    expect(plainRich(TWO).trimEnd()).toBe("## Good\n\n- tea\n\n## Bad\n\nNo **milk**.");
    expect(previewOf(`# T\n\n${TWO}`)).toBe("Good tea Bad No milk.");
  });
});
