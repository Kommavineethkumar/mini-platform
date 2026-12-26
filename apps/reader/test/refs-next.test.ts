// What can be done with an entry of a reference list, which of the person's own PDFs it is, and the reading list saved to Notes.
import { describe, expect, it } from "vitest";
import { citeKeyOf } from "../src/cite/kept";
import { homeKey } from "../src/home/home";
import { loadOwn, ownCopy, readingList, searchRefs, stepsFor, type OwnPdf } from "../src/refs/next";
import { parseEntry } from "../src/refs/parse";
import type { Ref } from "../src/refs/read";
import { captureModes, createInput, parseCapture } from "../../notes/src/capture/capture";

let n = 0;
const ref = (text: string, label?: string): Ref => ({ id: `0:${n++}`, text, parts: parseEntry(text, [], 2026), page: 9, on: text, ...(label ? { label } : {}) });
const ATTENTION = ref("Ashish Vaswani, Noam Shazeer, and Niki Parmar. Attention is all you need. arXiv preprint arXiv:1706.03762, 2017.", "1");
const PROSPECT = ref("Kahneman, D., & Tversky, A. (1979). Prospect theory: An analysis of decision under risk. Econometrica, 47(2), 263–291. https://doi.org/10.2307/1914185", "2");
const SITE = ref("Harbour board. Tide tables [online], see https://www.harbour.example/tides", "3");
const PLAIN = ref("J. Smith, A. Doe, Tides of the northern harbour, J. Coast. Eng. 12 (2017) 1–5.", "4");

describe("what comes next", () => {
  it("is only what applies", () => {
    expect(stepsFor(ATTENTION, null)).toEqual([{ kind: "get", url: "https://arxiv.org/pdf/1706.03762" }]);
    expect(stepsFor(PROSPECT, null)).toEqual([{ kind: "page", url: "https://doi.org/10.2307/1914185" }]);
    expect(stepsFor(SITE, null)).toEqual([{ kind: "page", url: "https://www.harbour.example/tides" }]);
    expect(stepsFor(PLAIN, null)).toEqual([{ kind: "search", url: `https://duckduckgo.com/?q=${encodeURIComponent(PLAIN.text)}` }]);
    expect(stepsFor(ref("Ann Lee. Tides we knew. Coast, 2019."), null)).toEqual([{ kind: "search", url: "https://duckduckgo.com/?q=Tides%20we%20knew%20Ann%20Lee" }]);
  });
  it("is to open the PDF the person has, and not to get it again", () => {
    expect(stepsFor(ATTENTION, { path: "a.pdf", by: "id", title: "A" })).toEqual([{ kind: "open", path: "a.pdf" }]);
    expect(stepsFor(PROSPECT, { path: "a.pdf", by: "title", title: "A" }).map((s) => s.kind)).toEqual(["open", "page"]);
  });
  it("writes a DOI into an address that holds", () => {
    expect(stepsFor({ text: "", parts: { doi: "10.1000/a#b?c(1)" } }, null)).toEqual([{ kind: "page", url: "https://doi.org/10.1000/a%23b%3Fc(1)" }]);
  });
});

describe("the person's own copy", () => {
  const own: OwnPdf[] = [{ path: "x/v.pdf", title: "Some preprint", arxiv: "1706.03762" }, { path: "x/k.pdf", title: "Prospect Theory: an analysis of decision under risk" }, { path: "x/i.pdf", title: "Introduction" }, { path: "x/s.pdf", title: "Tides of the northern harbour" }];
  it("is known by its id, else by its whole title, and says which", () => {
    expect(ownCopy(ATTENTION, own, "")).toMatchObject({ path: "x/v.pdf", by: "id" });
    expect(ownCopy(PROSPECT, own, "")).toMatchObject({ path: "x/k.pdf", by: "title" });
    // No title could be told apart, but one PDF's whole title stands in the entry.
    expect(ownCopy(PLAIN, own, "")).toMatchObject({ path: "x/s.pdf", by: "title" });
  });
  it("is never the open PDF, a short title, a part of one, or a work with another id", () => {
    expect(ownCopy(ATTENTION, own, "x/v.pdf")).toBeNull();
    expect(ownCopy(ref("Ann Lee. Introduction. Coast, 2019."), own, "")).toBeNull();
    expect(ownCopy(ref("Ann Lee. Tides of the northern harbour and its walls. Coast, 2019."), own, "")).toBeNull();
    expect(ownCopy(PROSPECT, [{ path: "o.pdf", title: "Prospect theory: An analysis of decision under risk", doi: "10.1/other" }], "")).toBeNull();
  });
  it("is found in what the Reader keeps of this workspace's PDFs, at the path each has now", async () => {
    const rows = new Map<string, unknown>([
      [citeKeyOf("ws", "a b.pdf"), { v: 1, found: { title: "Found", doi: "10.1000/1" }, own: { title: "Mine", arxiv: "1706.03762" } }],
      [citeKeyOf("ws", "old.pdf"), { v: 1, to: "new.pdf" }], [citeKeyOf("other", "c.pdf"), { v: 1, found: { title: "Not here", doi: "10.1000/2" } }], [citeKeyOf("ws", "bad.pdf"), "nonsense"],
      [homeKey("ws"), { v: 1, pdfs: [{ path: "web.pdf", at: 1, web: { url: "https://arxiv.org/abs/1810.04805" } }], moved: [{ from: "old.pdf", to: "new.pdf" }] }],
    ]);
    const kv = { get: async <T,>(k: string) => rows.get(k) as T, set: async () => {}, getPrefix: async <T,>(p = "") => [...rows].filter(([k]) => k.startsWith(p)).map(([key, value]) => ({ key, value: value as T })) };
    expect(await loadOwn(kv, "ws")).toEqual([{ path: "a b.pdf", title: "Mine", arxiv: "1706.03762" }, { path: "web.pdf", title: "web", arxiv: "1810.04805" }]);
  });
});

describe("search", () => {
  it("wants every word, and puts the entry of a number first", () => {
    const list = [ref("Ann Lee. Tides, page 12. Coast, 2019.", "3"), ref("Zoë Fox. Walls we knew. Coast, 2020.", "12")];
    expect(searchRefs(list, "zoe walls")).toEqual([list[1]]);
    expect(searchRefs(list, "[12]").map((r) => r.label)).toEqual(["12", "3"]);
    expect(searchRefs(list, " ")).toEqual(list);
    expect(searchRefs(list, "boats")).toEqual([]);
  });
});

describe("a reading list for Notes", () => {
  const from = { title: "Tides", path: "papers/tides.pdf", page: 9, web: "https://coast.example/tides.pdf" };
  const noteOf = (refs: Ref[], style: "apa" | "mla" | "bibtex") => { const c = parseCapture(readingList(refs, style, from)?.target.params); if (!c) throw new Error("Notes takes nothing"); expect(captureModes(c)).toContain("page"); return createInput(c, "page", "").text; };
  it("is a note with a box for each, in the style chosen, with its links and the PDF it is from", () => {
    expect(noteOf([ATTENTION, PROSPECT, SITE], "apa").split("\n")).toEqual([
      "Reading list from Tides", "",
      "- [ ] Vaswani, A., Shazeer, N., & Parmar, N. (2017). *Attention is all you need*. arXiv. https://arxiv.org/abs/1706.03762",
      "- [ ] Kahneman, D., & Tversky, A. (1979). *Prospect theory: An analysis of decision under risk*. Econometrica. https://doi.org/10.2307/1914185",
      "- [ ] Harbour board. Tide tables (online), see. https://www.harbour.example/tides", "",
      "> — Source: Reading list from Tides · https://coast.example/tides.pdf · papers/tides.pdf, page 9 · via Reader",
    ]);
    expect(noteOf([ATTENTION], "mla")).toContain("- [ ] Vaswani, Ashish, et al. “Attention is all you need.” *arXiv*, 2017, https://arxiv.org/abs/1706.03762.");
  });
  it("keeps an entry nobody could read as it is printed, and its marks from being Markdown", () => {
    expect(noteOf([ref("*Bold* [x](javascript:alert(1)) by J. Smith, A. Doe, 2017.")], "apa")).toContain("- [ ] \\*Bold\\* (x)(javascript:alert(1)) by J. Smith, A. Doe, 2017.");
  });
  it("gives BibTeX in a block under the boxes", () => {
    const text = noteOf([ATTENTION, PLAIN], "bibtex");
    expect(text).toContain("- [ ] Vaswani, A., Shazeer, N., & Parmar, N. (2017).");
    expect(text).toContain("```bibtex\n@misc{vaswani2017attention,");
    expect(text.match(/@misc/g)).toHaveLength(1);
  });
  it("is nothing for nothing, and says how many did not fit", () => {
    expect(readingList([], "apa", from)).toBeNull();
    const long = Array.from({ length: 200 }, () => ref(`J. Smith, A. Doe, ${"tides ".repeat(150)}, 2017.`)), got = readingList(long, "apa", from);
    expect(got?.left).toBeGreaterThan(0);
    expect(String(got?.target.params.capture.text).length).toBeLessThan(96_000);
    expect(readingList([PLAIN], "apa", { ...from, path: "" })?.target.params.capture).not.toHaveProperty("path");
  });
});
