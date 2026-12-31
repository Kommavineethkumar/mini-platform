// Files of references: BibTeX and RIS as Zotero, Mendeley, EndNote and Google Scholar write them (made-up entries), what in them is
// a PDF that is here, and what is kept, with the way back.
import { describe, expect, it } from "vitest";
import { formatCitation } from "@mini/sdk/cite";
import { citedAs, citeKeyOf, detailsAt, loadCite, moveCite, updateCite } from "../src/cite/kept";
import { filesOf, namesOf, readBibtex } from "../src/refsfile/bibtex";
import { giveDetails, loadRefsKept, noteListed, refMark, standings, takeBackRefs } from "../src/refsfile/keep";
import { plainLatex } from "../src/refsfile/latex";
import { matchRefs } from "../src/refsfile/match";
import { addWords, isRefsFile, planRefs, readRefsFiles, type Here } from "../src/refsfile/plan";
import { readRis } from "../src/refsfile/ris";
import type { OwnPdf } from "../src/refs/next";

const kvOf = () => { const m = new Map<string, unknown>(); return { m, get: async (k: string) => structuredClone(m.get(k)), set: async (k: string, v: unknown) => { m.set(k, structuredClone(v)); } }; };

describe("LaTeX in words", () => {
  it("reads accents, letters, dashes, braces and commands", () => {
    const cases: [string, string][] = [
      ['Erd{\\H o}s and G{\\"o}del', "Erdős and Gödel"], ["Garc{\\'\\i}a M\\'arquez", "García Márquez"], ["\\'{E}mile \\c{C}elik", "Émile Çelik"], ["\\v{S}koda, \\L ukasz, Stra\\ss e", "Škoda, Łukasz, Straße"], ["Hor\\'{\\i}k", "Horík"],
      ["The {DNA} of {\\textit{E. coli}} --- a review", "The DNA of E. coli — a review"], ["pages 1--9, 50\\% \\& more~here", "pages 1–9, 50% & more here"], ["``Quoted'' {\\AA}ngstr{\\\"o}m", "“Quoted” Ångström"], ["$O(n^2)$ time", "O(n^2) time"], ["\\url{https://a.example/x_y}", "https://a.example/x_y"], ["Ma\u00f1ana", "Mañana"], ["Nu{\\~n}ez \\u{g}", "Nuñez ğ"], ["broken \\", "broken"],
    ];
    for (const [raw, want] of cases) expect(plainLatex(raw), raw).toBe(want);
  });
});

const BIB = `\ufeff% Encoding: UTF-8
@string{jmlr = "Journal of " # {Machine Learning}}

@article{vaswani_attention_2017,
  title = {Attention {Is} All You Need},
  author = {Vaswani, Ashish and Shazeer, Noam and others},
  journal = {arXiv preprint arXiv:1706.03762},
  year = 2017,
  file = {Full Text:files/12/Vaswani et al. - 2017 - Attention.pdf:application/pdf;Snapshot:files/13/x.html:text/html},
}
@Article{lee, title = "Tides {\\"u}ber alles", author = "Ann Lee and {Barnes and Noble}", journal = jmlr, date = {2020-03}, doi = {https://doi.org/10.1000/Tide.1}, month = mar }
@misc{broken1,
  title = {Never closed,
  year = 2001
@book{ray(1999),
  editor = {Ray, Bob}, title = {Quays}, subtitle = {A history}, publisher = {Dock \\& Sons}, year = {1999}
}
@comment{jabref-meta: databaseType:bibtex;}
@misc{nothing, note = {x}}
@online(site, title = {A page}, url = {https://a.example/x\\_y}, urldate = {2020-01-01})
`;

describe("BibTeX", () => {
  const { refs, left } = readBibtex(BIB);
  it("reads entries as each program writes them", () => {
    expect(refs.map((r) => [r.line, r.details])).toEqual([
      [4, { title: "Attention Is All You Need", authors: ["Vaswani, Ashish", "Shazeer, Noam"], year: "2017", arxiv: "1706.03762" }],
      [11, { title: "Tides über alles", authors: ["Ann Lee", "Barnes and Noble"], year: "2020", publisher: "Journal of Machine Learning", doi: "10.1000/Tide.1" }],
      [15, { title: "Quays: A history", authors: ["Ray, Bob"], year: "1999", publisher: "Dock & Sons" }],
      [20, { title: "A page", url: "https://a.example/x_y" }],
    ].map(([line, d]) => [line, expect.objectContaining(d as object)]));
    expect(refs[0]?.files).toEqual(["Vaswani et al. - 2017 - Attention.pdf"]);
    expect(formatCitation(refs[1]?.details ?? {}, "apa")).toBe("Lee, A., & Barnes and Noble. (2020). Tides über alles. Journal of Machine Learning. https://doi.org/10.1000/Tide.1");
  });
  it("names a broken entry by its line and goes on with the next", () => {
    expect(left).toEqual([{ line: 12, text: "@misc{broken1,   title = {Never closed,", reason: "broken" }, { line: 19, text: "nothing", reason: "untitled" }]);
  });
  it("splits names, and finds the file names of Mendeley", () => {
    expect(namesOf("Anderson, Sandy and\n  Orlando Brand AND {The Hand and Co}")).toEqual(["Anderson, Sandy", "Orlando Brand", "The Hand and Co"]);
    expect(filesOf(":C$\\backslash$:/papers/Lee - 2020.pdf:pdf")).toEqual(["Lee - 2020.pdf"]);
  });
  it("reads twenty megabytes in a few seconds, and one that never closes at all", () => {
    const text = Array.from({ length: 40_000 }, (_, i) => `@article{k${i},\n  title = {Paper ${i} on {\\"o}ther things},\n  author = {Lee, Ann and Ray, Bob},\n  year = {2020},\n  doi = {10.1000/x${i}},\n  abstract = {${"Words of it. ".repeat(30)}}\n}\n`).join("");
    expect(text.length).toBeGreaterThan(20_000_000);
    const from = performance.now();
    expect(readBibtex(text).refs).toHaveLength(40_000);
    expect(readBibtex(`@misc{a, title = {${"{".repeat(1_000_000)}`)).toMatchObject({ refs: [], left: [{ line: 1 }] });
    expect(performance.now() - from).toBeLessThan(15_000);
  }, 40_000);
});

describe("RIS", () => {
  it("reads entries, values that go on, and one that was never ended", () => {
    const { refs, left } = readRis("\ufeffstray\r\nAU  - Nobody\r\nTY  - JOUR\r\nTI  - Tides and\r\n  harbours\r\nAU  - Lee, Ann\r\nAU  - Ray, Bob\r\nPY  - 2020/03/01\r\nT2  - Sea Letters\r\nDO  - doi:10.1000/tide.1\r\nL1  - file:///C:/papers/tides.pdf\r\nER  - \r\nTY  - BOOK\r\nBT  - Quays\r\nA2  - Low, Cy\r\nPB  - Dock\r\nTY  - GEN\r\nN1  - x\r\nER  - \r\n");
    expect(refs).toEqual([{ line: 3, details: { title: "Tides and harbours", authors: ["Lee, Ann", "Ray, Bob"], year: "2020", publisher: "Sea Letters", doi: "10.1000/tide.1" }, files: ["tides.pdf"] }, { line: 13, details: { title: "Quays", authors: ["Low, Cy"], publisher: "Dock" }, files: [] }]);
    // M3 is a DOI from some journals and the type of work from others: that is no DOI, and the one in the link counts.
    expect(readRis("TY  - RPRT\nTI  - Quay walls\nM3  - Technical report\nUR  - https://doi.org/10.1000/quay.2\nER  - \nTY  - JOUR\nTI  - Tides\nM3  - doi: 10.1000/tide.1\nER  - ").refs.map((r) => r.details.doi)).toEqual(["10.1000/quay.2", "10.1000/tide.1"]);
    expect(left).toEqual([{ line: 2, text: "AU  - Nobody", reason: "broken" }, { line: 17, text: "GEN x", reason: "untitled" }]);
  });
});

const ref = (details: object, files: string[] = []) => ({ line: 1, details, files });
describe("what is here", () => {
  const own: OwnPdf[] = [{ path: "a/att.pdf", title: "x", arxiv: "1706.03762" }, { path: "b/Lee 2020 - Tides and harbours of old.pdf", title: "Lee 2020 - Tides and harbours of old" }, { path: "c/scan.pdf", title: "scan", doi: "10.1000/other" }, { path: "d/Introduction.pdf", title: "Introduction" }, { path: "e/one.pdf", title: "one" }, { path: "f/one.pdf", title: "one" }];
  it("is known by id, by the file it had, or by a whole title that says something, and never by less", () => {
    const m = matchRefs([
      ref({ title: "Attention", doi: "10.48550/arXiv.1706.03762" }), ref({ title: "Tides and Harbours of Old!" }), ref({ title: "Another work", doi: "10.1000/mine" }, ["scan.pdf"]), ref({ title: "Introduction" }), ref({ title: "Unsure" }, ["one.pdf"]), ref({ title: "Another work", doi: "10.1000/MINE" }),
    ], own);
    expect(m.matches.map((x) => x.path)).toEqual(["a/att.pdf", "b/Lee 2020 - Tides and harbours of old.pdf"]);
    expect(m.rest.map((r) => r.details.title)).toEqual(["Another work", "Introduction", "Unsure"]);
    expect(m.again).toBe(1);
  });
});

describe("what is kept", () => {
  const D = { title: "Tides", authors: ["Lee, Ann"], year: "2020" }, matches = [{ ref: ref(D), path: "a.pdf" }, { ref: ref(D), path: "typed.pdf" }];
  it("stands before what the PDF says, never before what the person typed, and is taken back exactly", async () => {
    const kv = kvOf();
    await updateCite(kv, "w", "a.pdf", () => ({ found: { title: "tides-final", publisher: "Sea" } }));
    await updateCite(kv, "w", "typed.pdf", () => ({ own: { title: "Mine" } }));
    expect(await standings(kv, "w", matches)).toEqual(["new", "own"]);
    expect(await giveDetails(kv, "w", "lib.bib", matches, 5)).toBe(1);
    expect(await detailsAt((k) => kv.get(k), "w", "a.pdf")).toEqual({ ...D, publisher: "Sea" });
    expect(await detailsAt((k) => kv.get(k), "w", "typed.pdf")).toEqual({ title: "Mine" });
    expect(await standings(kv, "w", matches)).toEqual(["same", "own"]);
    await noteListed(kv, "w", "lib.bib", [refMark({ title: "Quays" })], 5);
    expect((await loadRefsKept(kv, "w")).last).toMatchObject({ name: "lib.bib", at: 5, listed: [refMark({ title: "Quays" })] });
    expect(JSON.stringify(kv.m.get("mini.reader.refsfile.v1:w"))).not.toContain("Quays");
    expect(await takeBackRefs(kv, "w")).toBe(1);
    expect(await loadCite(kv, "w", "a.pdf")).toEqual({ found: { title: "tides-final", publisher: "Sea" } });
    expect(await loadRefsKept(kv, "w")).toEqual({ listed: [] });
    expect(await takeBackRefs(kv, "w")).toBe(0);
  });
  it("goes along when the PDF is renamed, and comes back when that is undone", async () => {
    const kv = kvOf();
    await giveDetails(kv, "w", "lib.bib", matches.slice(0, 1));
    const move = await moveCite(kv, "w", "a.pdf", "b.pdf");
    expect(citedAs(await loadCite(kv, "w", "b.pdf"))).toEqual(D);
    await move.undo();
    expect(await loadCite(kv, "w", "b.pdf")).toEqual({});
    expect(citedAs(await loadCite(kv, "w", "a.pdf"))).toEqual(D);
    expect(kv.m.has(citeKeyOf("w", "a.pdf"))).toBe(true);
  });
});

describe("the preview", () => {
  const D1 = { title: "Tides", year: "2020", authors: ["Lee, Ann"] }, D2 = { title: "Quays", year: "1999", authors: ["Ray, Bob"], doi: "10.1000/q" };
  const here = (over: Partial<Here> = {}): Here => ({ file: { name: "lib.bib", read: { refs: [], left: [{ line: 12, text: "@misc{x", reason: "broken" }] } }, own: [], matched: { matches: [{ ref: ref(D1), path: "p/tides.pdf" }], rest: [ref(D2)], again: 2 }, standing: ["new"], kept: { listed: [] }, ...over });
  it("says what is here, what gets details and what is left out, and offers the rest as a list", () => {
    const p = planRefs(here(), { style: "apa" });
    expect(p).toMatchObject({ adds: 1, message: "2 references. 1 is a PDF you have.", sample: [["Tides", "tides.pdf"]], listing: false, list: null, leftOut: 1, leftReasons: ["1 entry can’t be read."], leftRows: [{ line: 12, text: "@misc{x", reason: "can’t be read" }] });
    expect(p.notes).toEqual(["That PDF gets the author, year and the rest from here, for citing.", "2 are repeats and are left out."]);
    expect(addWords(p)).toBe("Add details to 1 PDF");
    const with_ = planRefs(here(), { style: "mla", list: true });
    expect(with_.list?.target).toMatchObject({ app: "dev.mini.notes", view: "capture", params: { capture: { title: "Reading list from lib.bib", text: "- [ ] Ray, Bob. *Quays*. 1999, https://doi.org/10.1000/q." } } });
  });
  it("has nothing to add the second time, and lists by itself where no PDF is here", () => {
    const again = planRefs(here({ standing: ["same"], kept: { listed: [refMark(D2)] } }), { style: "apa" });
    expect(again).toMatchObject({ adds: 0, rest: [] });
    expect(again.notes).toEqual(["1 PDF has these details already.", "1 went on a reading list before, so it is not listed again.", "2 are repeats and are left out."]);
    const none = planRefs(here({ matched: { matches: [], rest: [ref(D2)], again: 0 }, standing: [] }), { style: "apa" });
    expect(none).toMatchObject({ adds: 1, listing: true, message: "1 reference. None is a PDF you have yet." });
    expect(addWords(none)).toBe("List 1 in Notes");
  });
  it("reads a file by what is in it, in old encodings too, and refuses another", async () => {
    const latin = new Uint8Array([...new TextEncoder().encode("@article{a, title = {"), 0xdc, ...new TextEncoder().encode("ber}, year = 2020}")]);
    expect((await readRefsFiles([new File([latin], "a.bib")])).read.refs[0]?.details).toEqual({ title: "Über", year: "2020" });
    expect(await isRefsFile(new File(["TY  - JOUR\nTI  - A\nER  - \n"], "export.txt"))).toBe(true);
    expect(await isRefsFile(new File(["%PDF-1.7"], "a.pdf"))).toBe(false);
    expect(await isRefsFile(new File(["words"], "a.txt"))).toBe(false);
    await expect(readRefsFiles([new File(["words"], "a.txt")])).rejects.toThrow(/no references in this file/);
  });
});
