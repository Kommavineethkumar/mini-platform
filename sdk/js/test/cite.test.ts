import { describe, expect, it } from "vitest";
import * as sdk from "../src/index";
import { arxivOf, citeKey, detailsFromSource, doiOf, formatCitation, formatInText, formatReferences, missingDetails, parseCiteDetails, type CiteDetails } from "../src/cite";

const PAPER: CiteDetails = { title: "Attention is all you need", authors: ["Vaswani, Ashish", "Noam Shazeer", "Niki Parmar"], year: "2017", publisher: "NeurIPS", doi: "10.5555/3295222.3295349" };
const DOI = "https://doi.org/10.5555/3295222.3295349";

describe("the four styles", () => {
  it("write a paper with everything known", () => {
    expect(formatCitation(PAPER, "apa")).toBe(`Vaswani, A., Shazeer, N., & Parmar, N. (2017). Attention is all you need. NeurIPS. ${DOI}`);
    expect(formatCitation(PAPER, "mla")).toBe(`Vaswani, Ashish, et al. “Attention is all you need.” NeurIPS, 2017, ${DOI}.`);
    expect(formatCitation(PAPER, "chicago")).toBe(`Vaswani, Ashish, Noam Shazeer, and Niki Parmar. 2017. “Attention is all you need.” NeurIPS. ${DOI}.`);
    expect(formatCitation(PAPER, "bibtex")).toBe(`@misc{vaswani2017attention,\n  title = {{Attention is all you need}},\n  author = {Vaswani, Ashish and Shazeer, Noam and Parmar, Niki},\n  year = {2017},\n  howpublished = {NeurIPS},\n  doi = {10.5555/3295222.3295349},\n  url = {${DOI}}\n}`);
  });
  it("set titles in italics in Markdown, except one with a star or underscore of its own, and never make a link of a title", () => {
    expect(formatCitation(PAPER, "apa", { as: "markdown" })).toContain("(2017). *Attention is all you need*. NeurIPS.");
    expect(formatCitation(PAPER, "mla", { as: "markdown" })).toContain("” *NeurIPS*, 2017");
    expect(formatCitation({ title: "A* search" }, "apa", { as: "markdown" })).toBe("A* search. (n.d.).");
    expect(formatCitation({ title: "[x](https://a.b)" }, "apa", { as: "markdown" })).toBe("*(x)(https://a.b)*. (n.d.).");
  });
  it("say what is missing and make nothing up", () => {
    const bare = { title: "Tides and harbours" };
    expect(formatCitation(bare, "apa")).toBe("Tides and harbours. (n.d.).");
    expect(formatCitation(bare, "mla")).toBe("Tides and harbours.");
    expect(formatCitation(bare, "chicago")).toBe("“Tides and harbours.” n.d.");
    expect(formatCitation(bare, "bibtex")).toBe("@misc{tides,\n  title = {{Tides and harbours}}\n}");
    for (const style of ["apa", "mla", "chicago"] as const) expect(formatCitation({}, style)).toContain("[Untitled].");
    expect(formatCitation({}, "bibtex")).toBe("@misc{source,\n\n}");
    expect(missingDetails(bare)).toEqual(["author", "year"]);
    expect(missingDetails({ authors: ["Ann Lee"], arxiv: "1706.03762" })).toEqual([]);
  });
  it("carry a page, a day it was looked at, and no second full stop", () => {
    const d = { title: "Why quays fail?", authors: ["Ann Lee"], publisher: "harbour.example", url: "https://harbour.example/why", seen: new Date(2026, 11, 24).getTime() };
    expect(formatCitation(d, "apa")).toBe("Lee, A. (n.d.). Why quays fail? harbour.example. Retrieved December 24, 2026, from https://harbour.example/why");
    expect(formatCitation(d, "mla")).toBe("Lee, Ann. “Why quays fail?” harbour.example, https://harbour.example/why. Accessed 24 Dec. 2026.");
    expect(formatCitation(d, "chicago")).toBe("Lee, Ann. n.d. “Why quays fail?” harbour.example. Accessed December 24, 2026. https://harbour.example/why.");
    expect(formatCitation({ title: "Tides", year: "2019", page: 3 }, "apa")).toBe("Tides (p. 3). (2019).");
    expect(formatCitation({ title: "Tides", year: "2019", page: 3, pageTo: 4 }, "apa")).toBe("Tides (pp. 3–4). (2019).");
    expect(parseCiteDetails({ page: 3, pageTo: 2 })).toEqual({ page: 3 });
    expect(formatCitation({ title: "Tides", year: "2019", page: 3 }, "mla")).toBe("Tides. 2019, p. 3.");
    expect(formatCitation({ title: "Tides", year: "2019", page: 3 }, "chicago")).toBe("“Tides.” 2019. p. 3.");
  });
  it("name arXiv, its address and the year in its id", () => {
    expect(formatCitation({ title: "Attention", arxiv: "1706.03762" }, "apa")).toBe("Attention. (2017). arXiv. https://arxiv.org/abs/1706.03762");
    expect(formatCitation({ title: "Strings", arxiv: "hep-th/9901001" }, "bibtex")).toContain("year = {1999},\n  howpublished = {arXiv},\n  eprint = {hep-th/9901001},\n  archiveprefix = {arXiv}");
  });
  it("write what BibTeX reads as commands as plain characters", () => {
    expect(formatCitation({ title: "R&D at 100% {now} \\input{x}", authors: ["Smith & Sons"] }, "bibtex")).toContain("title = {{R\\&D at 100\\% \\{now\\} \\textbackslash{}input\\{x\\}}},\n  author = {{Smith \\& Sons}}");
  });
});

describe("names", () => {
  const apa = (...authors: string[]) => formatCitation({ title: "T", authors, year: "2020" }, "apa").replace(" (2020). T.", "");
  it("become a family name and initials", () => {
    expect(apa("Ludwig van Beethoven")).toBe("van Beethoven, L.");
    expect(apa("Martin Luther King Jr.")).toBe("King, M. L., Jr.");
    expect(apa("Jean-Luc A. Picard")).toBe("Picard, J.-L. A.");
    expect(apa("J.R.R. Tolkien")).toBe("Tolkien, J. R. R.");
    expect(apa("Ann Lee, PhD")).toBe("Lee, A.");
    expect(apa("Émile Zola", "Ann Lee")).toBe("Zola, É., & Lee, A.");
  });
  it("of an organisation, of one word, or in a script without spaces stay whole", () => {
    for (const n of ["World Health Organization", "Acme, Inc", "Google DeepMind Team", "Plato", "王小明", "Smith & Sons"]) expect(apa(n)).toBe(n.endsWith(".") ? n : `${n}.`);
    expect(formatCitation({ title: "Report", authors: ["World Health Organization"], publisher: "World Health Organization", year: "2020" }, "apa")).toBe("World Health Organization. (2020). Report.");
  });
  it("of many are cut as each style says", () => {
    const many = Array.from({ length: 24 }, (_, i) => `Ann Name${String.fromCharCode(97 + i)}`);
    expect(apa(...many)).toMatch(/Names, A\., \. \. \. Namex, A\.$/);
    expect(formatCitation({ title: "T", authors: many }, "chicago")).toContain("Ann Nameg, et al. n.d.");
    expect(formatCitation({ title: "T", authors: ["Ann Lee", "Bob Ray"] }, "mla")).toBe("Lee, Ann, and Bob Ray. T.");
  });
});

describe("ids", () => {
  it("are read out of what surrounds them", () => {
    expect(doiOf("https://doi.org/10.1000/182.")).toBe("10.1000/182");
    expect(doiOf("doi: 10.1016/S0140-6736(20)30183-5).")).toBe("10.1016/S0140-6736(20)30183-5");
    expect(doiOf("DOI:10.1002%2Fabc")).toBe("10.1002/abc");
    for (const bad of ["11.1000/1", "10.1/x", "10.1000/", "javascript:10.1000/1", 5, null]) expect(doiOf(bad)).toBeNull();
    expect(arxivOf("arXiv:1706.03762v5")).toBe("1706.03762");
    expect(arxivOf("https://arxiv.org/pdf/1706.03762v2.pdf")).toBe("1706.03762");
    for (const bad of ["1706.1", "v5", "https://example.org/1706.03762"]) expect(arxivOf(bad)).toBeNull();
  });
});

describe("parseCiteDetails", () => {
  it("keeps only what reads, cut to size", () => {
    expect(parseCiteDetails({ title: " A\nB ", authors: ["Ann\u200b Lee", 4, "--", "Ann Lee"], year: 2019, doi: "nope", url: "https://u:p@a.example/x?token=1", page: -1, seen: Number.NaN, path: "papers/a.pdf" }))
      .toEqual({ title: "A B", authors: ["Ann Lee"], year: "2019", url: "https://a.example/x" });
    for (const bad of [null, "x", [], { year: "soon", url: "javascript:alert(1)", authors: "Ann" }]) expect(parseCiteDetails(bad)).toEqual({});
    expect(parseCiteDetails({ title: "x".repeat(9000), authors: Array.from({ length: 500 }, (_, i) => `N ${i}`) })).toMatchObject({ title: "x".repeat(300), authors: { length: 100 } });
  });
});

describe("a kept source", () => {
  it("says its title, site and address, and no author", () => {
    expect(detailsFromSource({ kind: "page", url: "https://www.harbour.example/a", title: "Harbours" })).toEqual({ title: "Harbours", publisher: "harbour.example", url: "https://www.harbour.example/a" });
    expect(detailsFromSource({ kind: "page", url: "https://harbour.example/a" })).toEqual({ title: "harbour.example", url: "https://harbour.example/a" });
    expect(detailsFromSource({ kind: "page", url: "https://arxiv.org/abs/1706.03762", title: "[1706.03762] Attention Is All You Need" })).toMatchObject({ title: "Attention Is All You Need", arxiv: "1706.03762" });
    expect(detailsFromSource({ kind: "page", url: "https://dl.acm.org/doi/10.1145/3292500", title: "KDD" })).toMatchObject({ doi: "10.1145/3292500" });
  });
  it("a PDF's file name is a title at most, and its folders are never named", () => {
    expect(detailsFromSource({ kind: "document", path: "private/Smith 2019 tides.pdf", page: 3 })).toEqual({ title: "Smith 2019 tides" });
  });
});

describe("a list", () => {
  it("is in order of author, then title, and BibTeX names are told apart", () => {
    const list = [{ title: "The zebra" }, { title: "B", authors: ["Zed Young"], year: "2001" }, { title: "A", authors: ["Ann Lee"], year: "2002" }, { title: "An apple" }, { title: "A", authors: ["Ann Lee"], year: "2001" }];
    expect(formatReferences(list, "chicago")).toEqual(["“An apple.” n.d.", "Lee, Ann. 2001. “A.”", "Lee, Ann. 2002. “A.”", "Young, Zed. 2001. “B.”", "“The zebra.” n.d."]);
    expect(formatReferences([{ title: "Tides" }, { title: "Tides" }], "bibtex").map((e) => e.split("\n")[0])).toEqual(["@misc{tides,", "@misc{tides2,"]);
  });
  it("knows one work by its id however it was reached", () => {
    expect(citeKey({ doi: "10.48550/arXiv.1706.03762" })).toBe(citeKey({ arxiv: "1706.03762", url: "https://arxiv.org/pdf/1706.03762" }));
    expect(citeKey({ title: "Tides" })).toBe("");
  });
});

describe("in the text", () => {
  const lee = { title: "On tides", authors: ["Ann Lee"], year: "2020", page: 3 };
  it("names author, year and page as each style does", () => {
    expect((["apa", "mla", "chicago", "bibtex"] as const).map((s) => formatInText(lee, s))).toEqual(["Lee, 2020, p. 3", "Lee 3", "Lee 2020, 3", "Lee, 2020, p. 3"]);
    const two = { ...lee, authors: ["Ann Lee", "van der Berg, Jan"], page: 3, pageTo: 5 };
    expect((["apa", "mla", "chicago"] as const).map((s) => formatInText(two, s))).toEqual(["Lee & van der Berg, 2020, pp. 3–5", "Lee and van der Berg 3–5", "Lee and van der Berg 2020, 3–5"]);
    const three = { title: "T", authors: ["Ann Lee", "Bo Kim", "Cy Poe"] };
    expect((["apa", "mla", "chicago"] as const).map((s) => formatInText(three, s))).toEqual(["Lee et al., n.d.", "Lee et al.", "Lee, Kim, and Poe n.d."]);
  });
  it("names a work with no author by the start of its title, and tells two apart by it", () => {
    expect(formatInText({ title: "How the harbour walls of the north were built" }, "apa")).toBe("“How the harbour walls of the…”");
    expect(formatInText({ title: "Quay", year: "2019" }, "chicago")).toBe("“Quay” 2019");
    expect(formatInText(lee, "apa", { title: true })).toBe("Lee, 2020, “On tides”, p. 3");
  });
});

it("is part of the SDK", () => { expect(sdk.formatCitation).toBe(formatCitation); });
