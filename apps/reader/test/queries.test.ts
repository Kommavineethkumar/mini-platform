import { describe, expect, it } from "vitest";
import { buildModel, type PageInput, type TextRun } from "../src/reading/model";
import { buildOutline, chapterAt, citation, fold, guessTitle, isAccentMark, readingMinutes, searchModel, stripAccents, textSlice, usableTitle } from "../src/reading/queries";

const run = (str: string, x: number, y: number, h = 12): TextRun => ({ str, transform: [h, 0, 0, h, x, y], width: str.length * h * 0.5, fontName: "Times-Roman" });
/** n pages, each: a heading on page 1 and 3, then a few lines of prose. */
function book(pages = 4, extra = ""): ReturnType<typeof buildModel> {
  const input: PageInput[] = Array.from({ length: pages }, (_, i): PageInput => ({
    pageNumber: i + 1, width: 612, height: 792,
    items: [
      ...(i % 2 === 0 ? [run(`Chapter ${i + 1} Café`, 72, 680, 24)] : []),
      run(`Page ${i + 1} body text about naïve résumé handling and zebras${extra}.`, 72, 600),
      run(`Second paragraph for page ${i + 1} is further down the page.`, 72, 540),
    ],
  }));
  return buildModel(input);
}

describe("outline", () => {
  it("prefers the PDF's own bookmarks, nested with levels", () => {
    const out = buildOutline(book(), [{ title: "Intro", page: 1, items: [{ title: "Why", page: 2 }] }, { title: "Broken", page: null }]);
    expect(out).toEqual([{ title: "Intro", page: 1, level: 1, source: "pdf" }, { title: "Why", page: 2, level: 2, source: "pdf" }]);
  });
  it("finds the nearest chapter by destination even when the PDF orders bookmarks differently", () => {
    const outline = buildOutline(null, [
      { title: "Appendix", page: 9 },
      { title: "Methods", page: 3, items: [{ title: "Examples", page: 5 }] },
      { title: "Intro", page: 1 },
      { title: "Glossary", page: 9 },
    ]);
    expect(outline.map(x => x.page)).toEqual([9, 3, 5, 1, 9]); // keep the authored bookmark list order
    expect([2, 4, 7, 10].map(page => chapterAt(outline, page)?.title)).toEqual(["Intro", "Methods", "Examples", "Glossary"]);
  });
  it("falls back to the headings found in the text", () => {
    const out = buildOutline(book());
    expect(out.map((o) => [o.title, o.page, o.source])).toEqual([["Chapter 1 Café", 1, "inferred"], ["Chapter 3 Café", 3, "inferred"]]);
  });
  it("chapterAt is the last entry that starts on or before the page", () => {
    const out = buildOutline(book());
    expect(chapterAt(out, 1)?.title).toBe("Chapter 1 Café");
    expect(chapterAt(out, 2)?.title).toBe("Chapter 1 Café");
    expect(chapterAt(out, 4)?.title).toBe("Chapter 3 Café");
    expect(chapterAt([], 1)).toBeNull();
  });
});

describe("textSlice", () => {
  const m = book(6);
  it("returns the requested pages with labels", () => {
    const s = textSlice(m, 2, 3);
    expect(s.pages.map((p) => p.page)).toEqual([2, 3]);
    expect(s.truncated).toBe(false);
    expect(s.nextPage).toBeNull();
    expect(s.totalPages).toBe(6);
  });
  it("clamps nonsense ranges", () => {
    expect(textSlice(m, -5, 999).pages).toHaveLength(6);
    expect(textSlice(m, 99, 100).pages.map((p) => p.page)).toEqual([6]);
  });
  it("stops at the character budget and says where to continue", () => {
    const one = m.pages[0].text.length;
    const s = textSlice(m, 1, 6, 500);
    expect(one).toBeLessThan(500);
    expect(s.pages.length).toBeLessThan(6);
    expect(s.truncated).toBe(true);
    expect(s.nextPage).toBe(s.pages.length + 1);
    expect(textSlice(m, s.nextPage!, 6, 500).pages[0].page).toBe(s.nextPage);
  });
  it("cuts a single over-long page rather than returning nothing", () => {
    const big = buildModel([{ pageNumber: 1, width: 612, height: 792, items: Array.from({ length: 80 }, (_, i) => run(`Line ${i} ${"word ".repeat(10)}`, 72, 760 - i * 9)) }]);
    const s = textSlice(big, 1, 1, 500);
    expect(s.pages).toHaveLength(1);
    expect(s.pages[0].text.length).toBe(500);
    expect(s.truncated).toBe(true);
  });
});

describe("search", () => {
  const m = book(4);
  it("ignores case and accents and reports page, block and a snippet", () => {
    const r = searchModel(m, "NAIVE resume");
    expect(r.total).toBe(4);
    expect(r.hits[0]).toMatchObject({ page: 1, blockType: "paragraph" });
    expect(r.hits[0].snippet).toContain("naïve résumé");
    expect(r.hits.map((h) => h.page)).toEqual([1, 2, 3, 4]);
  });
  it("limits hits but keeps the true total", () => {
    const r = searchModel(m, "page", 2);
    expect(r.hits).toHaveLength(2);
    expect(r.total).toBeGreaterThan(2);
    expect(r.truncated).toBe(true);
  });
  it("empty and missing queries are empty results", () => {
    expect(searchModel(m, "   ")).toEqual({ hits: [], total: 0, truncated: false });
    expect(searchModel(m, "zzzz").total).toBe(0);
  });
  it("fold keeps one char per char so offsets stay valid", () => {
    expect(fold("Crème Brûlée").length).toBe("Crème Brûlée".length);
    expect(fold("Crème")).toBe("creme");
  });
  it("stripAccents keeps letter case", () => expect(stripAccents("Crème BRÛLÉE")).toBe("Creme BRULEE"));
  it("isAccentMark covers exactly U+0300 to U+036F", () => {
    expect(isAccentMark(0x2ff)).toBe(false);
    expect(isAccentMark(0x300)).toBe(true);
    expect(isAccentMark(0x36f)).toBe(true);
    expect(isAccentMark(0x370)).toBe(false);
  });
  it("stripAccents keeps the character after the accent range", () =>
    expect(stripAccents("e\u0370")).toBe("e\u0370"));
  it("stripAccents strips precomposed accents and leaves a lone combining mark", () =>
    expect(stripAccents("café café")).toBe("cafe café"));
  it("stripAccents keeps every character's length", () => {
    const sample = "İßﬁ\u{1d400}́é";
    expect(stripAccents(sample)).toBe("Ißﬁ\u{1d400}́e");
    for (const ch of sample) expect(stripAccents(ch).length).toBe(ch.length);
  });
});

describe("citation", () => {
  const m = book(3);
  it("cites the page and finds the block that holds the quote", () => {
    const c = citation("My Book", m, 2, "naive   resume handling");
    expect(c.text).toBe("[My Book, p. 2] “naive resume handling”");
    expect(c.page).toBe(2);
    expect(c.blockId).toMatch(/^p2-b/);
  });
  it("shows the printed label next to the pdf page when they differ, and clamps the page", () => {
    const labelled = buildModel([{ pageNumber: 1, label: "iv", width: 612, height: 792, items: [run("Preface text.", 72, 600)] }]);
    expect(citation("B", labelled, 1).label).toBe("B, p. iv (pdf 1)");
    expect(citation("B", m, 99).page).toBe(3);
  });
});

describe("small helpers", () => {
  it("reading time is at least a minute", () => { expect(readingMinutes(10)).toBe(1); expect(readingMinutes(300_000)).toBeGreaterThan(200); });
  it("guesses a title from a first-page level-1 heading, but not from one that names a part", () => {
    const titled = (heading: string) => guessTitle(buildModel([{ pageNumber: 1, width: 612, height: 792, items: [run(heading, 72, 680, 24), run("Body text about soil and rain that goes on for a line.", 72, 600)] }]), "file");
    for (const whole of ["Structured Reflow", "12 Rules for Rain", "Abstract Algebra", "Part-time work", "1984: a study"]) expect(titled(whole)).toBe(whole);
    for (const part of ["Chapter 1. How soil begins", "Chapter IV", "Part Two", "1. Introduction", "1 Introduction", "2.1 Method", "Contents", "Table of Contents", "ABSTRACT", "Appendix A"]) expect(titled(part)).toBe("file");
    expect(guessTitle(null, "file")).toBe("file");
  });
});

describe("usableTitle", () => {
  it("keeps real titles and drops authoring-tool placeholders", () => {
    expect(usableTitle("  Attention Is  All You Need ")).toBe("Attention Is All You Need");
    for (const junk of ["untitled", "Untitled", "Microsoft Word - report final.docx", "report.docx", "Slide 1", "ab", "", "paper.pdf", "Document1"]) expect(usableTitle(junk)).toBe("");
  });
});
