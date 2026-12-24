// "Save page to read later": the Browser's reading of a page as the blocks Articles keeps.
import { describe, expect, expectTypeOf, it } from "vitest";
import type { Actions, Block as ArticlesBlock } from "../../../articles/src/core/types";
import { LIMITS } from "../../../articles/src/core/types";
import { SAVED_LIMITS, articleBlocks, spansOf, type SavedBlock } from "./articleBlocks";
import { extractFromHtml, figuresWanted, withFigures } from "./reader";

const PAGE = "https://harbourline.example/2026/12/ferries";
const P = "The ferry taught the town to wait, and the town, over a hundred winters, taught the ferry to be worth the waiting";
const read = (body: string) => extractFromHtml(`<!doctype html><html lang="en"><head><title>Ferries</title></head><body><article>${body}</article></body></html>`, { typeset: true, tables: true, links: PAGE });
const DATA = "data:image/jpeg;base64,AAAA";

describe("the contract with Articles", () => {
  it("hands over blocks Articles can keep, inside its limits", () => {
    expectTypeOf<SavedBlock>().toExtend<ArticlesBlock>();
    expectTypeOf<SavedBlock[]>().toExtend<Actions["articles.saved.put.v1"]["input"]["blocks"]>();
    expect(SAVED_LIMITS.blocks).toBeLessThanOrEqual(LIMITS.blocks);
    expect(SAVED_LIMITS.picture).toBeLessThanOrEqual(LIMITS.picture);
  });
});

describe("spansOf", () => {
  it("cuts a text at its links and keeps every word", () => {
    expect(spansOf("Read the log and the map.", [{ start: 5, end: 12, url: "https://a.example/log" }, { start: 17, end: 24, url: "https://a.example/map" }])).toEqual([
      { text: "Read " }, { text: "the log", a: "https://a.example/log" }, { text: " and " }, { text: "the map", a: "https://a.example/map" }, { text: "." },
    ]);
  });
  it("puts a note's number back where it was referenced, after a link it sits in", () => {
    expect(spansOf("One two three", [{ start: 4, end: 7, url: "https://a.example/" }], [{ at: 3, label: "1" }, { at: 5, label: "2" }, { at: 13, label: "3" }])).toEqual([
      { text: "One[1] " }, { text: "two", a: "https://a.example/" }, { text: "[2] three[3]" },
    ]);
  });
  it("keeps only links to the web, and drops one that does not fit the text", () => {
    expect(spansOf("Press here now", [{ start: 6, end: 10, url: "javascript:alert(1)" }, { start: 11, end: 99, url: "https://a.example/" }])).toEqual([{ text: "Press here now" }]);
  });
});

describe("articleBlocks", () => {
  it("turns headings, paragraphs with links, lists, quotes, code and tables into Articles' blocks", () => {
    const a = read(`
      <h2>Winter timetable</h2><h5>Small print</h5>
      <p>${P}; see <a href="/log">the harbour log</a> for the rest.</p>
      <ul><li>Bring a warm coat</li><li>Bring exact change</li></ul>
      <ol><li>Walk to the quay</li><li>Ring the brass bell</li></ol>
      <blockquote><p>${P}.</p></blockquote>
      <pre>depart  08:10
return  17:40</pre>
      <table><thead><tr><th>Day</th><th>Boats</th></tr></thead><tbody><tr><td>Monday</td><td>Four</td></tr><tr><td>Sunday</td><td>Two</td></tr></tbody></table>
      <p>${P}, which is the end.</p>`);
    const { blocks, pictures, picturesFound, cut } = articleBlocks(a, PAGE);
    expect(blocks).toEqual([
      { t: "h", level: 2, spans: [{ text: "Winter timetable" }] },
      { t: "h", level: 4, spans: [{ text: "Small print" }] },
      { t: "p", spans: [{ text: `${P}; see ` }, { text: "the harbour log", a: "https://harbourline.example/log" }, { text: " for the rest." }] },
      { t: "li", spans: [{ text: "Bring a warm coat" }], ordered: false, depth: 0 },
      { t: "li", spans: [{ text: "Bring exact change" }], ordered: false, depth: 0 },
      { t: "li", spans: [{ text: "Walk to the quay" }], ordered: true, n: 1, depth: 0 },
      { t: "li", spans: [{ text: "Ring the brass bell" }], ordered: true, n: 2, depth: 0 },
      { t: "quote", spans: [{ text: `${P}.` }] },
      { t: "code", text: "depart  08:10\nreturn  17:40" },
      { t: "table", head: true, rows: [["Day", "Boats"], ["Monday", "Four"], ["Sunday", "Two"]] },
      { t: "p", spans: [{ text: `${P}, which is the end.` }] },
    ]);
    expect({ pictures, picturesFound, cut }).toEqual({ pictures: [], picturesFound: 0, cut: false });
  });

  it("numbers the pictures, and hands over the ones the page gave up", () => {
    const img = (i: number, src: string) => `<figure><img data-mini-img="${i}" data-mini-w="800" data-mini-h="500" src="${src}" alt="Boat ${i}"><figcaption>Caption ${i}</figcaption></figure>`;
    const a = read(`<p>${P}.</p>${img(0, "/a.jpg")}<p>${P} still.</p>${img(1, "https://cdn.example/b.jpg")}<p>${P} yet.</p>${img(2, "data:image/gif;base64,AA")}${img(3, "data:image/gif;base64,BB")}`);
    expect(figuresWanted(a).map((w) => w.i)).toEqual([0, 1, 2, 3]);
    const s = articleBlocks(withFigures(a, new Map([[0, DATA], [2, `${DATA}BBBB`]])), PAGE);
    expect(s.blocks.filter((b) => b.t === "img")).toEqual([
      { t: "img", src: "https://harbourline.example/a.jpg", alt: "Boat 0", caption: "Caption 0", w: 800, h: 500, pic: 1 },
      { t: "img", src: "https://cdn.example/b.jpg", alt: "Boat 1", caption: "Caption 1", w: 800, h: 500, pic: 2 },
      { t: "img", src: PAGE, alt: "Boat 2", caption: "Caption 2", w: 800, h: 500, pic: 3 },
    ]);
    expect(s.blocks.at(-1), "no picture and no address: its caption is still words to read").toEqual({ t: "p", spans: [{ text: "Caption 3" }] });
    expect(s.pictures).toEqual([{ n: 1, src: DATA }, { n: 3, src: `${DATA}BBBB` }]);
    expect(s.picturesFound).toBe(4);
  });

  it("leaves out a picture too big for Articles, and says when the page is", () => {
    const big = `data:image/jpeg;base64,${"A".repeat(SAVED_LIMITS.picture)}`;
    const figure = { t: "figure" as const, text: "", alt: "", img: 0, from: "/a.jpg", src: big };
    expect(articleBlocks({ blocks: [figure] }, PAGE)).toEqual({ blocks: [{ t: "img", src: "https://harbourline.example/a.jpg", alt: "", pic: 1 }], pictures: [], picturesFound: 1, cut: false });
    // Counted in bytes, as storage does: these letters are three bytes each.
    const long = articleBlocks({ blocks: Array.from({ length: 50 }, () => ({ t: "p" as const, text: "海".repeat(10_000) })) }, PAGE);
    expect(long.cut).toBe(true);
    expect(long.blocks.length).toBeGreaterThan(20);
    expect(new TextEncoder().encode(JSON.stringify(long.blocks)).length).toBeLessThanOrEqual(SAVED_LIMITS.bytes + 2);
  });

  it("keeps footnotes: their numbers in the text, their words at the end", () => {
    const a = read(`<p>${P}<sup><a href="#fn1" role="doc-noteref">1</a></sup>.</p><p>${P} again.</p><section class="footnotes"><ol><li id="fn1"><p>The harbour log, volume two.</p></li></ol></section>`);
    const { blocks } = articleBlocks(a, PAGE);
    expect(blocks[0]).toEqual({ t: "p", spans: [{ text: `${P}[1].` }] });
    expect(blocks.slice(-2)).toEqual([{ t: "h", level: 2, spans: [{ text: "Notes" }] }, { t: "p", spans: [{ text: "[1] The harbour log, volume two." }] }]);
  });
});
