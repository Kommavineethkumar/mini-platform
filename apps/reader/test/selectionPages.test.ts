// @vitest-environment happy-dom
// The words selected in the open PDF and the pages they run over (selectionPages.ts), and how the Reader cites them.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { extendLine, pagesWords, rangeText, selectedPages, selectionOn, selectParagraph, selectWholeWords, wholeWords, wordsToFind } from "../src/selectionPages";
import { citation } from "../src/reading/queries";
import { passageSource } from "../src/notesHandoff";
import { modelOf, must } from "./labs-kit";

let stage: HTMLElement;
const page = (n: number) => must(stage.querySelector<HTMLElement>(`[data-page="${n}"]`));
const textIn = (el: HTMLElement) => must(el.querySelector("span")?.firstChild);
function select(a: Node, from: number, b: Node, to: number) {
  const r = document.createRange();
  r.setStart(a, from); r.setEnd(b, to);
  const s = must(window.getSelection());
  s.removeAllRanges(); s.addRange(r);
}
beforeEach(() => {
  document.body.innerHTML = `<main><div class="pages">${[1, 2, 3, 4].map((n) => `<div class="page" data-page="${n}"><div class="textLayer"><span>Start of ${n}</span><br><span>end of ${n}</span></div></div>`).join("")}</div></main><aside><span>Outside</span></aside>`;
  stage = must(document.querySelector("main"));
});
afterEach(() => { window.getSelection()?.removeAllRanges(); document.body.innerHTML = ""; });

describe("selectedPages", () => {
  it("one page, and two pages with the words of both", () => {
    select(textIn(page(2)), 0, textIn(page(2)), 5);
    expect(selectedPages(stage)).toEqual({ text: "Start", from: 2, to: 2 });
    select(textIn(page(2)), 0, textIn(page(3)), 5);
    expect(selectedPages(stage)).toMatchObject({ from: 2, to: 3 });
    expect(selectedPages(stage)?.text).toContain("end of 2");
  });
  it("a drag that ends in the gap, or at the very start of the next page, is still one page", () => {
    select(textIn(page(2)), 0, textIn(page(3)), 0);
    expect(selectedPages(stage)).toMatchObject({ from: 2, to: 2 });
    select(textIn(page(2)), 0, must(stage.querySelector(".pages")), 2);
    expect(selectedPages(stage)).toMatchObject({ from: 2, to: 2 });
  });
  it("nothing for a selection outside the document, or running out of it", () => {
    const outside = must(document.querySelector("aside span")?.firstChild);
    select(outside, 0, outside, 4);
    expect(selectedPages(stage)).toBeNull();
    select(textIn(page(4)), 0, outside, 4);
    expect(selectedPages(stage)).toBeNull();
    window.getSelection()?.removeAllRanges();
    expect(selectedPages(stage)).toBeNull();
    expect(selectedPages(null)).toBeNull();
  });
  it("is used only while the page being read is part of it", () => {
    select(textIn(page(2)), 0, textIn(page(3)), 5);
    expect([1, 2, 3, 4].map((n) => !!selectionOn(stage, n))).toEqual([false, true, true, false]);
  });
  it("keeps the line breaks the page drew, so words do not run together", () => {
    const r = document.createRange();
    r.selectNodeContents(page(2));
    expect(rangeText(r).trim()).toBe("Start of 2\nend of 2");
  });
});

describe("what it is cited as", () => {
  it("both pages in the citation, one page as before", () => {
    const model = modelOf(["One."], ["Two."], ["Three."], ["Four."]);
    expect(citation("Cells", model, 3, "a b", 4).text).toBe("[Cells, pages 3 to 4] “a b”");
    expect(citation("Cells", model, 3, "a b", 3).text).toBe("[Cells, p. 3] “a b”");
    expect(citation("Cells", model, 3).text).toBe("[Cells, p. 3]");
    expect(pagesWords(3, 4)).toBe("pages 3 to 4");
    expect(pagesWords(3, 3)).toBe("page 3");
  });
  it("names the PDF, the page and the words as a source, and nothing for a PDF with no path", () => {
    expect(passageSource({ title: "Cells", path: "a/cells.pdf" }, 3, "two\nwords")).toEqual({ kind: "document", path: "a/cells.pdf", page: 3, title: "Cells", quote: "two words" });
    expect(passageSource({ title: "Cells", path: "a/cells.pdf" }, 3)).toEqual({ kind: "document", path: "a/cells.pdf", page: 3, title: "Cells" });
    expect(passageSource({ title: "Scan", path: "" }, 3, "words")).toBeNull();
  });
});

describe("whole words", () => {
  const cutOf = (text: string, from: number, to: number) => {
    const el = page(1).querySelector("span") as HTMLElement;
    el.textContent = text;
    const r = document.createRange();
    r.setStart(must(el.firstChild), from); r.setEnd(must(el.firstChild), to);
    return String(wholeWords(r));
  };
  it("take in the letters a drag missed at either end, and nothing past them", () => {
    expect(cutOf("For soil leaves (naïve) water.", 1, 13)).toBe("For soil leaves");
    expect(cutOf("For soil leaves (naïve) water.", 4, 20)).toBe("soil leaves (naïve");
    expect(cutOf("For soil leaves (naïve) water.", 3, 30)).toBe(" soil leaves (naïve) water.");
  });
  it("leave a part of one word, and scripts written without spaces, as they were chosen", () => {
    expect(cutOf("understanding", 5, 13)).toBe("standing");
    expect(cutOf("土壌は水と空気 を保つ", 2, 9)).toBe("は水と空気 を");
  });
  it("show in the person's own selection, across pages too", () => {
    select(textIn(page(2)), 2, textIn(page(3)), 3);
    selectWholeWords(stage);
    expect(selectedPages(stage)).toMatchObject({ from: 2, to: 3 });
    const r = must(window.getSelection()).getRangeAt(0);
    expect([r.startOffset, r.endOffset]).toEqual([0, 5]);
  });
  it("keep the way the selection was drawn, so Shift and an arrow go on from the end the person moved", () => {
    const text = textIn(page(2)), selection = must(window.getSelection());
    selection.setBaseAndExtent(text, 8, text, 2);
    selectWholeWords(stage);
    expect([selection.anchorOffset, selection.focusOffset]).toEqual([8, 0]);
  });
});

describe("wordsToFind", () => {
  it("gives the selected words on one line, and nothing for a long passage or no selection", () => {
    expect(wordsToFind(stage)).toBeNull();
    select(textIn(page(2)), 0, textIn(page(2)), 8);
    expect(wordsToFind(stage)).toBe("Start of");
    const node = textIn(page(2)); node.nodeValue = "word ".repeat(40);
    select(node, 0, node, 150);
    expect(wordsToFind(stage)).toBeNull();
  });
});

describe("selectParagraph", () => {
  beforeEach(() => { stage.innerHTML = '<h2 data-block-id="a">Title</h2><p data-block-id="b">One <em>two</em></p><p data-block-id="c"> </p><p data-block-id="d">Three</p>'; });
  it("takes the first one in sight, then the next, from its first letter to its last", () => {
    expect(selectParagraph(stage)).toBe(true);
    expect(String(window.getSelection())).toBe("Title");
    expect(selectParagraph(stage)).toBe(true);
    expect(String(window.getSelection())).toBe("One two");
    // An empty one is passed over, and the last one stays selected.
    expect(selectParagraph(stage)).toBe(true);
    expect(selectParagraph(stage)).toBe(false);
    expect(String(window.getSelection())).toBe("Three");
  });
  it("does nothing where there is no text", () => {
    stage.innerHTML = "";
    expect(selectParagraph(stage)).toBe(false);
  });
  it("on a drawn page, takes the lines that stand together, column by column", () => {
    // left, top, width, height of each piece of text, as pdf.js lays them out.
    const at: Record<string, [number, number, number, number]> = {
      Title: [0, 80, 200, 24], "First line,": [0, 120, 90, 12], "still it": [95, 120, 60, 12], "and the next.": [0, 134, 150, 12],
      "A second one": [0, 170, 150, 12], "over two.": [0, 184, 80, 12], "Other column.": [200, 120, 100, 12],
    };
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) { return new DOMRect(...(at[this.textContent ?? ""] ?? [0, 0, 400, 600])); });
    stage.innerHTML = `<div class="page" data-page="1"><div class="textLayer">${Object.keys(at).map((t) => `<span>${t}</span>`).join("<br>")}</div></div>`;
    const taken: string[] = [];
    while (selectParagraph(stage, 60) && taken.length < 9) taken.push(String(window.getSelection()).replace(/\n/g, " "));
    rect.mockRestore();
    expect(taken.map((t) => t.replace(/\s+/g, ""))).toEqual(["Title", "Firstline,stillitandthenext.", "Asecondoneovertwo.", "Othercolumn."]);
  });
  it("on a drawn page, passes over the page's own number, drawn first or last", () => {
    const at: Record<string, number> = { "- 12 -": 580, "The first paragraph.": 120, "In 1999.": 200, "iv": 90 };
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) { const y = at[this.textContent ?? ""]; return y ? new DOMRect(0, y, 90, 12) : new DOMRect(0, 0, 400, 600); });
    stage.innerHTML = `<div class="page" data-page="1"><div class="textLayer">${Object.keys(at).map((t) => `<span>${t}</span>`).join("<br>")}</div></div>`;
    const taken: string[] = [];
    while (selectParagraph(stage, 60) && taken.length < 9) taken.push(String(window.getSelection()));
    expect(taken).toEqual(["The first paragraph.", "In 1999."]);
    // A page that holds nothing else still gives what it has.
    window.getSelection()?.removeAllRanges();
    stage.innerHTML = '<div class="page" data-page="1"><div class="textLayer"><span>iv</span><br><span>- 12 -</span></div></div>';
    expect(selectParagraph(stage, 60)).toBe(true);
    rect.mockRestore();
  });
  it("on a drawn page, Shift with up or down goes line by line, and the reading view is left to the browser", () => {
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) { return this.dataset.at ? new DOMRect(0, Number(this.dataset.at), 90, 12) : new DOMRect(0, 0, 400, 600); });
    stage.innerHTML = '<div class="page" data-page="1"><div class="textLayer"><span data-at="100">one</span><br><span data-at="120">two</span><span data-at="121">more</span><br><span data-at="140">three</span></div></div>';
    const said = () => String(window.getSelection()).replace(/\s+/g, " ").trim();
    selectParagraph(stage);
    const one = must(stage.querySelector("span")?.firstChild);
    window.getSelection()?.setBaseAndExtent(one, 0, one, 2);
    expect(extendLine(stage, true)).toBe(true);
    expect(said().replace(/ /g, "")).toBe("onetwomore");
    extendLine(stage, true); extendLine(stage, true);
    expect(said().replace(/ /g, "")).toBe("onetwomorethree");
    extendLine(stage, false); extendLine(stage, false);
    expect(said()).toBe("one");
    rect.mockRestore();
    stage.innerHTML = '<p data-block-id="b">One</p>';
    selectParagraph(stage);
    expect(extendLine(stage, true)).toBe(false);
  });
});
