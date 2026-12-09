// Typeset Reader (Labs): extraction with `typeset: true` moves footnotes and sidenotes out of the text into notes, keeps
// figures, and reads the page's language. Without it, extraction is exactly as before.
import { describe, expect, it } from "vitest";
import { FIGURE_LIMITS, extractFromHtml, figuresScript, figuresWanted, readFigures, stripMarks, withFigures, type Block } from "./reader";

const P = "Long-form reading deserves a page that is set with care, with a measure that rests the eye and a rhythm that holds";
const page = (body: string, lang = "en") => `<!doctype html><html lang="${lang}"><head><title>Notes on setting type</title></head><body><article>${body}</article></body></html>`;
const refsOf = (b: Block | undefined) => (b && b.t !== "code" ? b.refs ?? [] : []);

const FOOTNOTES = page(`
  <h1>Notes on setting type</h1>
  <p>${P}, as Bringhurst says<sup id="fnref1"><a href="#fn1" role="doc-noteref">1</a></sup> and as every printer knows.</p>
  <p>${P}. A second paragraph cites the same source again<sup><a href="#fn1">1</a></sup> and another one<sup><a href="#fn2">2</a></sup>.</p>
  <p>${P}. A third paragraph with no note at all, which is most paragraphs in most articles.</p>
  <section class="footnotes" role="doc-endnotes"><hr><ol>
    <li id="fn1"><p>Robert Bringhurst, The Elements of Typographic Style. <a href="#fnref1" class="footnote-backref" role="doc-backlink">↩︎</a></p></li>
    <li id="fn2"><p>A second note, with <a href="https://example.invalid/x">a link</a> in it. <a href="#fnref2">↩</a></p></li>
  </ol></section>`);

describe("typeset extraction: footnotes", () => {
  const a = extractFromHtml(FOOTNOTES, { typeset: true });

  it("moves each footnote out of the text and keeps it once, in the order first referenced", () => {
    expect(a.typeset).toBe(true);
    expect(a.notes).toEqual([
      { id: "n1", label: "1", text: "Robert Bringhurst, The Elements of Typographic Style.", kind: "footnote" },
      { id: "n2", label: "2", text: "A second note, with a link in it.", kind: "footnote" },
    ]);
    expect(a.blocks.some((b) => b.text.includes("Bringhurst, The Elements"))).toBe(false);
    expect(a.blocks.some((b) => b.text.includes(""))).toBe(false);
  });

  it("leaves the reference's place in the text, without its number", () => {
    const first = a.blocks.find((b) => b.text.includes("as Bringhurst says"))!;
    expect(first.text).toContain("as Bringhurst says and as every printer knows.");
    const [ref] = refsOf(first);
    expect(ref?.note).toBe("n1");
    expect(first.text.slice(0, ref!.at).endsWith("as Bringhurst says")).toBe(true);
    const second = a.blocks.find((b) => b.text.includes("cites the same source"))!;
    expect(refsOf(second).map((r) => r.note)).toEqual(["n1", "n2"]);
    expect(second.text.endsWith("another one.")).toBe(true);
  });

  it("keeps the notes in the article's text, after the body, so sharing and the Agent get them", () => {
    expect(a.text).toMatch(/Notes\n\n1\. Robert Bringhurst/);
  });

  it("reads the page's language", () => {
    expect(a.lang).toBe("en");
    expect(extractFromHtml(page(`<p>${P}.</p><p>${P}.</p>`, "not a language!"), { typeset: true }).lang).toBeUndefined();
    expect(extractFromHtml(page(`<p>${P}.</p>`, "pt_BR"), { typeset: true }).lang).toBe("pt-BR");
  });

  it("changes nothing without typeset", () => {
    const plain = extractFromHtml(FOOTNOTES);
    expect(plain.typeset).toBeUndefined();
    expect(plain.notes).toBeUndefined();
    expect(plain.lang).toBeUndefined();
    expect(plain.blocks.some((b) => b.text.includes("Bringhurst, The Elements"))).toBe(true);
    expect(plain.blocks.every((b) => b.t !== "code" ? !b.refs : true)).toBe(true);
  });
});

describe("typeset extraction: other note styles", () => {
  it("reads Wikipedia-style references and drops their backlinks", () => {
    const a = extractFromHtml(page(`
      <p>${P}, a claim with a source.<sup class="reference"><a href="#cite_note-3">[3]</a></sup> And more after it.</p>
      <p>${P}. Another paragraph so the page reads as an article.</p>
      <div class="reflist"><ol class="references"><li id="cite_note-3"><span class="mw-cite-backlink"><a href="#cite_ref-3">^</a></span> <span class="reference-text">Smith, J. (2020). A Book.</span></li></ol></div>`), { typeset: true });
    expect(a.notes).toEqual([{ id: "n1", label: "3", text: "Smith, J. (2020). A Book.", kind: "footnote" }]);
    expect(a.blocks[0]!.text).toContain("a claim with a source. And more after it.");
  });

  it("reads Tufte-style sidenotes and margin notes written into the text, numbering sidenotes itself", () => {
    const a = extractFromHtml(page(`
      <p>${P}<label for="sn-1" class="margin-toggle sidenote-number"></label><input type="checkbox" id="sn-1" class="margin-toggle"><span class="sidenote">This is a sidenote.</span> and the sentence goes on.</p>
      <p>${P}.<label class="margin-toggle">⊕</label><input type="checkbox" class="margin-toggle"><span class="marginnote">An unnumbered margin note.</span> More.</p>
      <p>${P}<span class="sidenote">A second sidenote.</span>.</p>`), { typeset: true });
    expect(a.notes).toEqual([
      { id: "n1", label: "1", text: "This is a sidenote.", kind: "sidenote" },
      { id: "n2", label: "", text: "An unnumbered margin note.", kind: "margin" },
      { id: "n3", label: "2", text: "A second sidenote.", kind: "sidenote" },
    ]);
    expect(a.blocks[0]!.text).toBe(`${P} and the sentence goes on.`);
    expect(a.blocks.some((b) => b.text.includes("⊕"))).toBe(false);
  });

  it("ignores a short link in superscript that points at something that is not a note", () => {
    const a = extractFromHtml(page(`<h2 id="part-2">Part two</h2><p>${P}, see part<sup><a href="#part-2">2</a></sup> below.</p><p>${P}.</p>`), { typeset: true });
    expect(a.notes).toEqual([]);
    expect(a.blocks.some((b) => b.text.includes("see part2 below"))).toBe(true);
  });

  it("drops a note whose reference was in something pruned away", () => {
    const a = extractFromHtml(`<!doctype html><html lang="en"><head><title>T</title></head><body>
      <nav><p>Menu item with a note<sup><a href="#fn9">9</a></sup> for some reason.</p></nav>
      <article><p>${P}.</p><p>${P}, again.</p></article><ol class="footnotes"><li id="fn9">Menu note.</li></ol></body></html>`, { typeset: true });
    expect(a.notes).toEqual([]);
  });
});

describe("typeset extraction: figures", () => {
  const html = page(`
    <p>${P}. A paragraph before the figure, long enough to count as one.</p>
    <figure><img src="/a.jpg" alt="A press at work" data-mini-img="3" data-mini-w="1600" data-mini-h="800"><figcaption>The press, 1890. <p>Photo: archive.</p></figcaption></figure>
    <p>${P}. <img src="/icon.png" data-mini-img="4" data-mini-w="24" data-mini-h="24"> A paragraph with an icon in it.</p>
    <p><img src="/b.jpg" alt="" data-mini-img="5" data-mini-w="800" data-mini-h="600"></p>
    <p>${P}. The last paragraph.</p>`);
  const a = extractFromHtml(html, { typeset: true });

  it("keeps figures with their caption, place on the page and natural size, in reading order", () => {
    const figs = a.blocks.filter((b): b is Extract<Block, { t: "figure" }> => b.t === "figure");
    expect(figs).toEqual([
      { t: "figure", text: "The press, 1890. Photo: archive.", alt: "A press at work", img: 3, from: "/a.jpg", w: 1600, h: 800 },
      { t: "figure", text: "", alt: "", img: 5, from: "/b.jpg", w: 800, h: 600 },
    ]);
    expect(a.blocks.map((b) => b.t)).toEqual(["p", "figure", "p", "figure", "p"]);
    // The caption's paragraph is part of the figure, not a paragraph of its own.
    expect(a.blocks.filter((b) => b.t === "p" && b.text.includes("Photo: archive"))).toEqual([]);
  });

  it("does not keep figures without typeset", () => {
    expect(extractFromHtml(html).blocks.some((b) => b.t === "figure")).toBe(false);
  });

  it("asks only for the figures it kept, and fills in what the page gave", () => {
    expect(figuresWanted(a)).toEqual([{ i: 3, src: "/a.jpg" }, { i: 5, src: "/b.jpg" }]);
    const drawn = readFigures([
      { i: 3, data: "data:image/jpeg;base64,AAAA" },
      { i: 5, data: "javascript:alert(1)" },
      { i: 9, data: "data:image/jpeg;base64,BBBB" },
      { i: 5, data: null },
      "junk",
    ], new Set([3, 5]));
    expect([...drawn]).toEqual([[3, "data:image/jpeg;base64,AAAA"]]);
    const filled = withFigures(a, drawn);
    const figs = filled.blocks.filter((b) => b.t === "figure");
    expect(figs.map((f) => (f.t === "figure" ? f.src : null))).toEqual(["data:image/jpeg;base64,AAAA", undefined]);
    expect(withFigures(a, new Map())).toBe(a);
    expect(readFigures("nope", new Set([3])).size).toBe(0);
    const big = `data:image/jpeg;base64,${"A".repeat(FIGURE_LIMITS.chars)}`;
    expect(readFigures([{ i: 3, data: big }], new Set([3])).size).toBe(0);
  });

  it("builds the drawing script from the list as data, within its limits", () => {
    const want = Array.from({ length: FIGURE_LIMITS.count + 5 }, (_, i) => ({ i, src: `"/x${i}.jpg');alert(1);//` }));
    const script = figuresScript(want);
    expect(script).toContain(JSON.stringify(want.slice(0, FIGURE_LIMITS.count)));
    expect(script).not.toContain(`/x${FIGURE_LIMITS.count}.jpg`);
    // It draws only pictures the page has already loaded: nothing is fetched.
    expect(script).not.toMatch(/fetch\(|XMLHttpRequest|new Image|\.src\s*=/);
  });
});

describe("stripMarks", () => {
  it("removes markers, keeps one space between words and reports where each was", () => {
    expect(stripMarks("word 1 next")).toEqual({ text: "word next", marks: [{ at: 5, i: 1 }] });
    expect(stripMarks("end.0")).toEqual({ text: "end.", marks: [{ at: 4, i: 0 }] });
    expect(stripMarks("2 start")).toEqual({ text: "start", marks: [{ at: 0, i: 2 }] });
    expect(stripMarks("plain")).toEqual({ text: "plain", marks: [] });
  });
});
