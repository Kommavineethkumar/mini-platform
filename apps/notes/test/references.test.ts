// A note's reference list (sources/references.ts) and the question to the Reader (sources/askReader.ts), without a view.
import { describe, expect, it, vi } from "vitest";
import type { CiteDetails, CiteStyle } from "@mini/sdk/cite";
import { askReader, CITE_ACTION } from "../src/sources/askReader";
import { endBeforeList, listEdit, listSources } from "../src/sources/list";
import { citesOf } from "../src/sources/parse";
import { hasReferences, referenceLines, referencesEdit, worksOf } from "../src/sources/references";
import { markOf, readStored } from "../src/sources/useReferences";

const WEB = "> one\n\n> — Source: [Ring buffers](https://docs.example/ring) · via Browser";
const PDF = "> two\n\n> — Source: Attention · papers/attention.pdf, page 3 · via Reader";
const NOTE = `Reading\n\n${WEB}\n\n${PDF}\n\n> three\n\n> — Source: Attention · papers/attention.pdf, page 9 · via Reader`;
const KNOWN = new Map<string, CiteDetails>([["papers/attention.pdf", { title: "Attention is all you need", authors: ["Ashish Vaswani"], year: "2017" }]]);
const never = () => false;
const works = (text: string, known = KNOWN) => worksOf(listSources(citesOf(text)), known);
const write = (text: string, style: CiteStyle = "apa", wrote: (l: string) => boolean = never, known = KNOWN): string => {
  const e = referencesEdit(text, works(text, known), style, wrote);
  return e ? text.slice(0, e.from) + e.insert + text.slice(e.to) : text;
};
const RING = "- *Ring buffers*. (n.d.). docs.example. https://docs.example/ring", ATT = "- Vaswani, A. (2017). *Attention is all you need*.";

describe("the works of a note", () => {
  it("are one for each source, with what the Reader knows, and never a PDF's path", () => {
    expect(works(NOTE)).toEqual([{ title: "Ring buffers", publisher: "docs.example", url: "https://docs.example/ring" }, { title: "Attention is all you need", authors: ["Ashish Vaswani"], year: "2017" }]);
    expect(works(NOTE, new Map())[1]).toEqual({ title: "Attention" });
    const bare = "> a\n\n> — Source: https://docs.example/x · via Browser\n\n> b\n\n> — Source: secret/plan.pdf, page 2 · via Reader";
    expect(referenceLines(works(bare), "apa")).toEqual(["- *docs.example*. (n.d.). https://docs.example/x", "- *plan*. (n.d.)."]);
  });
  it("are one work when its page and its PDF say the same id", () => {
    const text = `${PDF}\n\n> x\n\n> — Source: [Attention Is All You Need](https://arxiv.org/abs/1706.03762) · via Browser`;
    expect(works(text, new Map([["papers/attention.pdf", { title: "Attention is all you need", authors: ["Ashish Vaswani"], arxiv: "1706.03762" }]]))).toEqual([expect.objectContaining({ authors: ["Ashish Vaswani"], arxiv: "1706.03762" })]);
  });
});

describe("the list in the note", () => {
  it("goes at the end, once, one line for each source, and the quotes keep their source lines", () => {
    const once = write(NOTE);
    expect(once).toBe(`${NOTE}\n\n## References\n\n${RING}\n${ATT}`);
    expect(write(once)).toBe(once);
    expect(citesOf(once)).toEqual(citesOf(NOTE));
  });
  it("is written again in place, in another style and after a detail was corrected", () => {
    const once = write(NOTE), wrote = new Set(referenceLines(works(NOTE), "apa"));
    const mla = write(once, "mla");
    expect(mla.match(/## References/g)).toHaveLength(1);
    expect(mla).toContain("- Vaswani, Ashish. *Attention is all you need*. 2017.");
    expect(mla).not.toContain("(2017)");
    const fixed = write(once, "apa", (l) => wrote.has(l), new Map([["papers/attention.pdf", { title: "Attention is all you need", authors: ["Ashish Vaswani", "Noam Shazeer"], year: "2017" }]]));
    expect(fixed).toContain("- Vaswani, A., & Shazeer, N. (2017). *Attention is all you need*.");
    expect(fixed).not.toContain(ATT);
  });
  it("keeps a line the person corrected, in its place, and does not list its source twice", () => {
    const mine = "- Doe, J. (2020). Ring buffers. https://docs.example/ring";
    const text = write(NOTE).replace(RING, mine), again = `${text.replace("## References", "> new\n\n> — Source: [Queues](https://docs.example/queues) · via Browser\n\n## References")}`;
    expect(write(text)).toBe(text.replace(`${mine}\n${ATT}`, `${mine}\n${ATT}`));
    const next = write(again);
    expect(next).toContain(`## References\n\n${mine}\n- *Queues*. (n.d.). docs.example. https://docs.example/queues\n${ATT}`);
    expect(next).not.toContain(RING);
  });
  it("leaves everything else in the section, and what follows it", () => {
    const text = `${NOTE}\n\n## References\n\nSee also the shelf in room 4.\n\n1. A book of mine\n\n## After\n\nmore`;
    const next = write(text);
    expect(next).toContain(`## References\n\n${RING}\n${ATT}\n\nSee also the shelf in room 4.\n\n1. A book of mine\n\n## After\n\nmore`);
    expect(write(next)).toBe(next);
  });
  it("stands beside the source list; a quote added at the end goes before both", () => {
    const e = listEdit(NOTE, listSources(citesOf(NOTE)));
    const both = write(`${NOTE}${e?.insert}`);
    expect(both.match(/^## .+/gm)).toEqual(["## Sources", "## References"]);
    expect(both.slice(0, endBeforeList(both)).trimEnd()).toBe(NOTE);
    expect(endBeforeList("Plain\n\n## References\n\nwords")).toBe("Plain\n\n## References\n\nwords".length);
  });
  it("is not made in BibTeX or with no source, and knows its own lines", () => {
    expect(referencesEdit(NOTE, works(NOTE), "bibtex", never)).toBeNull();
    expect(referencesEdit("words", [], "apa", never)).toBeNull();
    expect(hasReferences(write(NOTE), works(NOTE), never)).toBe(true);
    expect(hasReferences(`${NOTE}\n\n## References\n\n- A book`, works(NOTE), never)).toBe(false);
  });
});

describe("asking the Reader", () => {
  it("names the paths once, and checks what comes back", async () => {
    const invoke = vi.fn(async () => ({ status: "ok", output: { documents: [{ path: "a.pdf", details: { title: "A", year: "2019", url: "javascript:x" } }, { path: "other.pdf", details: { title: "O" } }, null, { path: "b.pdf", details: 4 }] } }));
    expect([...(await askReader(["a.pdf", "a.pdf", "b.pdf"], invoke))]).toEqual([["a.pdf", { title: "A", year: "2019" }]]);
    expect(invoke).toHaveBeenCalledExactlyOnceWith(CITE_ACTION, { paths: ["a.pdf", "b.pdf"] });
  });
  it("makes do without an answer: no Reader, refused, waiting for a person, or silent", async () => {
    for (const r of [{ status: "denied", error: { code: "not_found" } }, { status: "pending" }, null, { status: "ok" }]) expect((await askReader(["a.pdf"], async () => r)).size).toBe(0);
    expect((await askReader(["a.pdf"], async () => { throw new Error("no"); })).size).toBe(0);
    expect((await askReader(["a.pdf"], () => new Promise(() => {}), 5)).size).toBe(0);
    const invoke = vi.fn(async () => null);
    await askReader([], invoke);
    expect(invoke).not.toHaveBeenCalled();
  });
});

it("what is kept is a style and marks, not words", () => {
  expect(markOf(ATT)).toMatch(/^[a-z0-9]{5,12}$/);
  expect(markOf(ATT)).not.toBe(markOf(RING));
  expect(readStored({ style: "nope", wrote: ["abc", 4, "x".repeat(50)] })).toEqual({ style: "apa", wrote: ["abc"] });
  expect(readStored(null)).toEqual({ style: "apa", wrote: [] });
});
