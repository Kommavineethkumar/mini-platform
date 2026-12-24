// @vitest-environment happy-dom
// A note's sources written another way as it leaves Notes (src/leave): the turning, and each way out of it.
import { describe, expect, it } from "vitest";
import type { CiteDetails } from "@mini/sdk/cite";
import { markdownHtml, noteHtml, noteMarkdown, readMarkdownFile } from "../src/portable";
import { htmlOf, markdownOf, pageMarkdown, wordsHtml } from "../src/leave/render";
import { hasSources, turnSources, withoutPaths, type SourcesAs, type TurnHow } from "../src/leave/turn";
import { listEdit, listSources } from "../src/sources/list";
import { citesOf } from "../src/sources/parse";
import { referencesEdit, worksOf } from "../src/sources/references";
import { clipboardHtml, clipboardText } from "../src/ui/copyFormatted";

const KNOWN = new Map<string, CiteDetails>([["papers/attention.pdf", { title: "Attention is all you need", authors: ["Ashish Vaswani", "Noam Shazeer"], year: "2017" }]]);
const RING = "[Ring buffers](https://docs.example/ring)", RING_ENTRY = "*Ring buffers*. (n.d.). docs.example. https://docs.example/ring";
const web = (q: string) => `> ${q}\n\n> — Source: ${RING} · via Browser`;
const pdf = (q: string, page: number) => `> ${q}\n\n> — Source: Attention · papers/attention.pdf, page ${page} · via Reader`;
const turn = (text: string, as: SourcesAs = "footnotes", how: Partial<TurnHow> = {}) => turnSources(text, { as, style: "apa", known: KNOWN, ...how });
const md = (text: string, as?: SourcesAs, how?: Partial<TurnHow>) => markdownOf(turn(text, as, how));

describe("as footnotes", () => {
  it("each quote has a number, and one note for a source has all its pages", () => {
    const text = `Reading\n\n${pdf("one", 3)}\n\nMine.\n\n${web("two")}\n\n${pdf("three", 9)}\n\nThe end.`;
    expect(md(text)).toBe(`Reading\n\n> one[^1]\n\nMine.\n\n> two[^2]\n\n> three[^1]\n\nThe end.\n\n[^1]: Vaswani, A., & Shazeer, N. (2017). *Attention is all you need*. Pages 3 and 9.\n[^2]: ${RING_ENTRY}`);
    expect(turn(text).marks).toEqual([{ notes: [1], first: [1] }, { notes: [2], first: [2] }, { notes: [1], first: [] }]);
  });
  it("one page, or pages in a row, stand where the style puts them", () => {
    expect(turn(pdf("a", 3)).notes).toEqual(["Vaswani, A., & Shazeer, N. (2017). *Attention is all you need* (p. 3)."]);
    expect(turn(`${pdf("a", 4)}\n\n${pdf("b", 3)}`, "footnotes", { style: "mla" }).notes[0]).toContain("pp. 3–4");
    // BibTeX is for another program: the notes are in APA.
    expect(turn(pdf("a", 3), "footnotes", { style: "bibtex" }).notes[0]).toContain("Vaswani, A.");
  });
  it("a quote of several paragraphs has its number at its end, inside the quote", () => {
    expect(md(`> one\n>\n> two\n>\n> — Source: ${RING} · via Browser\n\nMine.`)).toBe(`> one\n>\n> two[^1]\n\nMine.\n\n[^1]: ${RING_ENTRY}`);
  });
  it("quotes that share one line each have it, and two in one block stay two", () => {
    expect(md(`> one\n\n> two\n\n> — Source: ${RING} · via Browser`)).toBe(`> one[^1]\n\n> two[^1]\n\n[^1]: ${RING_ENTRY}`);
    expect(md(`> one\n> — Source: ${RING}\n> two\n> — Source: Attention · papers/attention.pdf, page 3`).split("\n\n[^1]")[0]).toBe("> one[^1]\n>\n> two[^2]");
  });
  it("two sources of one quote stand together", () => {
    const text = `> one\n> — Source: ${RING}\n> — Source: Attention · papers/attention.pdf, page 3`;
    expect(md(text).split("\n\n")[0]).toBe("> one[^1][^2]");
    expect(htmlOf(turn(text), markdownHtml)).toContain('one<sup class="cited">1, 2</sup>');
  });
  it("words kept without a quote have the number at their end", () => {
    expect(md(`Title\n\nSome words I took.\n\n> — Source: ${RING} · via Browser`)).toBe(`Title\n\nSome words I took.[^1]\n\n[^1]: ${RING_ENTRY}`);
    expect(md(`> — Source: ${RING}`)).toBe(`Ring buffers[^1]\n\n[^1]: ${RING_ENTRY}`);
  });
  it("a quote with its link under it, and highlights under their page's address, count too", () => {
    expect(md("> one\n>\n> [Ring buffers · docs.example](https://docs.example/ring)")).toBe(`> one[^1]\n\n[^1]: ${RING_ENTRY}`);
    expect(md("## Ring buffers\nhttps://docs.example/ring\n\n> \u{1F7E1} one\n\nA thought.\n\n> \u{1F535} two")).toBe(`## Ring buffers\n\n> one[^1]\n\nA thought.\n\n> two[^1]\n\n[^1]: ${RING_ENTRY}`);
  });
  it("a hand-written source line is a note in its own words", () => {
    expect(md("> soup\n>\n> -- Source: My grandmother's diary, page 4")).toBe("> soup[^1]\n\n[^1]: My grandmother's diary, page 4");
    expect(md("> hi\n\n> — Source: Planning the week · via Agent")).toBe("> hi[^1]\n\n[^1]: Planning the week");
    // The app alone tells a reader nothing: the line stays.
    expect(md(`> a\n\n> — Source: Voice\n\n${web("b")}`)).toContain("> a\n\n> — Source: Voice\n\n> b[^1]");
  });
  it("a file of the workspace is named by its title, or its own name", () => {
    const text = "> rent\n\n> — Source: The lease · Home/Papers/Lease 2026.docx · via Files\n\n> sum\n\n> — Source: Home/costs.xlsx · via Files";
    expect(md(text)).toBe("> rent[^1]\n\n> sum[^2]\n\n[^1]: The lease\n[^2]: costs.xlsx");
    expect(md(text, "inText")).toContain("> rent (The lease)");
    expect(md(text, "asIs")).toBe("> rent\n\n> — Source: The lease · via Files\n\n> sum\n\n> — Source: costs.xlsx · via Files");
  });
  it("a number after a table, a picture or code stands on a line of its own", () => {
    expect(md(`> | a | b |\n> | --- | --- |\n> | 1 | 2 |\n>\n> — Source: ${RING}`).split("\n\n[^1]:")[0]).toBe("> | a | b |\n> | --- | --- |\n> | 1 | 2 |\n>\n> [^1]");
    expect(md(`> \`\`\`\n> x\n> \`\`\`\n>\n> — Source: ${RING}`)).toContain("> ```\n>\n> [^1]");
    const pic = md(`![Boats](Pictures/boats.png)\n\n> — Source: ${RING}`);
    expect(pic).toContain("![Boats](Pictures/boats.png)\n\n[^1]");
  });
  it("an address at the end of a quote does not take the number into itself", () => {
    const t = turn(web("see https://e.co/x"));
    expect(markdownOf(t)).toContain("https://e.co/x [^1]");
    expect(htmlOf(t, markdownHtml)).toContain('href="https://e.co/x"');
    expect(clipboardText(wordsHtml(t, clipboardHtml))).toContain("see https://e.co/x [1]");
  });
  it("source lines in code are the person's own text", () => {
    const text = `${web("a")}\n\n\`\`\`\n> x\n> — Source: ${RING}\n[^1]\n\`\`\``;
    expect(md(text)).toContain(`\`\`\`\n> x\n> — Source: ${RING}\n[^1]\n\`\`\``);
  });
});

describe("the note's own footnotes and lists", () => {
  it("its own notes are numbered with the sources, in the order they are met", () => {
    const text = `Mine[^a] and code \`[^a]\`.\n\n${web("two")}\n\nAgain[^1], none[^9].\n\n[^1]: My second,\n    on two lines.\n[^a]: My first.\n[^z]: Nobody points here.`;
    expect(md(text)).toBe(`Mine[^1] and code \`[^a]\`.\n\n> two[^2]\n\nAgain[^3], none[^9].\n\n[^z]: Nobody points here.\n\n[^1]: My first.\n[^2]: ${RING_ENTRY}\n[^3]: My second, on two lines.`);
  });
  it("a label left over in the text is never taken for one of the numbers", () => {
    expect(md(`${web("a")}\n\nOdd[^1].`)).toBe(`> a[^s1]\n\nOdd[^1].\n\n[^s1]: ${RING_ENTRY}`);
  });
  it("a reference list and a source list Notes wrote are not there twice", () => {
    const note = `T\n\n${web("a")}\n\n${pdf("b", 3)}`, sources = listSources(citesOf(note));
    const add = (text: string, e: { from: number; to: number; insert: string } | null) => (e ? text.slice(0, e.from) + e.insert + text.slice(e.to) : text);
    const both = add(add(note, listEdit(note, sources)), referencesEdit(add(note, listEdit(note, sources)), worksOf(sources, KNOWN), "chicago", () => false));
    expect(both).toContain("## Sources"); expect(both).toContain("## References");
    expect(md(both)).toBe(md(note));
    expect(md(both, "inText")).toBe(md(note, "inText"));
    // Also when the list was written before the Reader knew more.
    const early = add(note, referencesEdit(note, worksOf(sources), "apa", () => false));
    expect(md(early)).toBe(md(note));
  });
  it("a reference the person corrected is the note, and one for another work stays", () => {
    const text = `T\n\n${web("a")}\n\n## References\n\n- Lee, A. (2020). Ring buffers. https://docs.example/ring\n- Kim, B. (2019). Another book.\n\n## Appendix\n\nMore.`;
    expect(md(text)).toBe("T\n\n> a[^1]\n\n## References\n\n- Kim, B. (2019). Another book.\n\n## Appendix\n\nMore.\n\n[^1]: Lee, A. (2020). Ring buffers. https://docs.example/ring");
    expect(md(text, "inText")).toBe("T\n\n> a (“Ring buffers”)\n\n## Appendix\n\nMore.\n\n## References\n\n- Kim, B. (2019). Another book.\n- Lee, A. (2020). Ring buffers. https://docs.example/ring");
  });
});

describe("in the text", () => {
  it("names author, year and page after the quote, or the title, with one list at the end", () => {
    expect(md(`${pdf("one", 3)}\n\n${web("two")}\n\n${pdf("three", 9)}`, "inText")).toBe(`> one (Vaswani & Shazeer, 2017, p. 3)\n\n> two (“Ring buffers”)\n\n> three (Vaswani & Shazeer, 2017, p. 9)\n\n## References\n\n- ${RING_ENTRY}\n- Vaswani, A., & Shazeer, N. (2017). *Attention is all you need*.`);
  });
  it("two works of one author and year are told apart", () => {
    const known = new Map<string, CiteDetails>([["a.pdf", { title: "Tides", authors: ["Ann Lee"], year: "2020" }], ["b/b.pdf", { title: "Walls", authors: ["Ann Lee"], year: "2020" }]]);
    const text = "> x\n\n> — Source: A · a.pdf, page 1 · via Reader\n\n> y\n\n> — Source: B · b/b.pdf, page 2 · via Reader";
    const out = md(text, "inText", { known });
    expect(out).toContain("(Lee, 2020, “Tides”, p. 1)"); expect(out).toContain("(Lee, 2020, “Walls”, p. 2)");
  });
});

describe("no place on this computer leaves", () => {
  const secret = "> a\n\n> — Source: Thesis · private/My clients/thesis.pdf, page 3 · via Reader\n\n> b\n\n> — Source: private/plan.pdf, page 2 · via Reader\n\n> c\n\n> — Source: Tides · https://u.example/t.pdf · private/t.pdf · via Reader\n\n> d\n\n> — Source: Old copy · /home/me/private/x.docx";
  it("whichever way it is written", () => {
    for (const as of ["footnotes", "inText", "asIs"] as const) for (const known of [new Map<string, CiteDetails>(), new Map([["private/plan.pdf", { title: "private/plan.pdf" }]])]) {
      const t = turn(secret, as, { known });
      for (const out of [markdownOf(t), pageMarkdown(t), htmlOf(t, markdownHtml, true), clipboardText(wordsHtml(t, clipboardHtml))]) expect(out).not.toMatch(/private|clients|\/home/);
      expect(markdownOf(t)).toContain("https://u.example/t.pdf");
    }
  });
  it("as they are keeps every other word", () => {
    expect(withoutPaths(secret)).toBe("> a\n\n> — Source: Thesis · page 3 · via Reader\n\n> b\n\n> — Source: plan.pdf, page 2 · via Reader\n\n> c\n\n> — Source: Tides · https://u.example/t.pdf · via Reader\n\n> d\n\n> — Source: Old copy · x.docx");
    const own = `See papers/a.pdf.\r\n\r\n${web("a")}\r\n\r\n[^1]: kept`;
    expect(md(own, "asIs")).toBe(own);
  });
});

describe("other notes", () => {
  it("has something to choose only with sources", () => {
    expect(hasSources(web("a"))).toBe(true);
    expect(hasSources("> soup\n\n> — Source: My grandmother's diary")).toBe(true);
    for (const none of ["", "Plain.", "> a quote", "> a\n\n> — Source: Voice", `\`\`\`\n${web("a")}\n\`\`\``]) expect(hasSources(none)).toBe(false);
  });
  it("Arabic and Hebrew read from their own side, with the number after the last word", () => {
    const html = htmlOf(turn(`عنوان\n\n${web("البحر هادئ اليوم.")}`), markdownHtml);
    expect(html).toContain('<blockquote dir="auto"><p dir="auto">البحر هادئ اليوم.<sup class="cited">1</sup></p></blockquote>');
    expect(htmlOf(turn(web("calm")), markdownHtml)).not.toContain("dir=");
  });
  it("a long note is turned at once, and nothing in it can forge a mark", () => {
    const long = Array.from({ length: 1500 }, (_, i) => `Words ${i} \uFDD0${i}\uFDD1\n\n${pdf(`quote ${i}`, i + 1)}`).join("\n\n"), t0 = performance.now(), t = turn(long);
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(t.notes).toHaveLength(1); expect(t.marks).toHaveLength(1500);
    expect(markdownOf(t)).toContain("Words 7 7\n");
  });
  it("text of a source is never markup", () => {
    const t = turn("> a\n\n> — Source: <img src=x onerror=alert(1)>, page 2\n\n> b\n\n> — Source: [<b>T</b>](https://e.co)", "inText");
    expect(htmlOf(t, markdownHtml)).not.toMatch(/<(img|b)[ >]/);
    expect(wordsHtml(t, clipboardHtml)).not.toMatch(/<(img|b)[ >]/);
  });
});

describe("each way out", () => {
  const t = turn(`T\n\n${web("two")}`);
  it("a web page has numbers that lead to their notes and back", () => {
    const html = htmlOf(t, markdownHtml, true);
    expect(html).toContain('<sup class="cited"><a href="#note-1" id="mark-1" aria-label="Note 1">1</a></sup>');
    expect(html).toMatch(/<h2>Notes<\/h2>\n<ol class="endnotes">\n<li id="note-1"><em>Ring buffers<\/em>.*href="https:\/\/docs\.example\/ring".*href="#mark-1"/);
    const page = noteHtml({ text: "T\n\nas written", createdAt: 1, updatedAt: 1 }, undefined, { html, css: ".x{}" });
    expect(page).toContain("<title>T</title>"); expect(page).toContain(html); expect(page).not.toContain("as written");
  });
  it("the clipboard has raised numbers and links with formatting, and [1] without", () => {
    const html = htmlOf(t, clipboardHtml);
    expect(html).toContain('two<sup class="cited">1</sup>'); expect(html).not.toContain('href="#');
    expect(clipboardText(wordsHtml(t, clipboardHtml))).toBe("T\n\ntwo[1]\n\nNotes\n\n[1] Ring buffers. (n.d.). docs.example. https://docs.example/ring");
  });
  it("a Markdown file has the note's own header, and comes back as a note", () => {
    const file = noteMarkdown({ text: "T\n\n#tag", createdAt: 1, updatedAt: 1 }, markdownOf(t));
    expect(file).toContain('title: "T"\ntags: [tag]'); expect(readMarkdownFile({ name: "a.md", text: file })).toMatchObject({ ok: true });
  });
  it("a page that knows no footnotes has raised figures and a list", () => { expect(pageMarkdown(t)).toBe(`T\n\n> two¹\n\n## Notes\n\n1. ${RING_ENTRY}`); });
});
