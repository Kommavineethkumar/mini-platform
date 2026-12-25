// "Find support for this" (support/), without a view: what becomes a row, how rows are ranked and joined, where one goes in the note,
// and what the Reader is asked and believed.
import { describe, expect, it, vi } from "vitest";
import { termsOf, wordsToFind } from "@mini/sdk/passages";
import type { NoteView } from "../src/core";
import type { Gathered } from "../src/gather/model";
import { citesOf } from "../src/sources/parse";
import { askPassages, PASSAGES_ACTION, type PdfPassage } from "../src/support/askReader";
import { follow, underSentence, type Anchor } from "../src/support/edit";
import { fromPdf, paragraphsOf, ranked, supportInNotes, supportOf } from "../src/support/model";
import { spotOf } from "../src/support/useSupportPanel";

const SAID = "The spring tide in March reached 6.4 metres.", TERMS = termsOf(wordsToFind(SAID));
const note = (id: string, text: string, x: Partial<NoteView> = {}): NoteView => ({ id, text, title: text.split("\n")[0] ?? "", pinned: false, createdAt: 1, updatedAt: 1, ...x }) as NoteView;
const kept = (x: Partial<Gathered> = {}): Gathered => ({ key: "k", kind: "web", words: "", cut: false, title: "Keepers", place: { kind: "page", url: "https://tides.example/keepers" }, via: "Browser", at: 1, private: false, ...x });
const pdf: PdfPassage = { path: "papers/tides.pdf", title: "Tides", page: 2, text: "The spring tide in March was the highest, at 6.4 metres.", at: 5 };

describe("what becomes a row", () => {
  it("keeps a highlight whole, and leaves one that says something else", () => {
    const words = "Quays are old. Spring tides are highest in March.";
    expect(supportOf(kept({ words }), TERMS)).toMatchObject({ text: words, g: { words } });
    expect(supportOf(kept({ words: "Quay walls are made of blocks in spring." }), TERMS)).toBeNull();
  });
  it("cuts the passage from the line an app gives of a saved page, and opens the page at it", () => {
    const row = supportOf(kept({ match: "…was tied. The spring tide of that March stands at 6.1 metres. The gauge had been read tw…" }), TERMS);
    expect(row).toMatchObject({ text: "The spring tide of that March stands at 6.1 metres.", before: false, after: false, g: { words: "The spring tide of that March stands at 6.1 metres.", place: { quote: "The spring tide of that March stands at 6.1 metres." } } });
  });
  it("does not take the person's own remark for the page's words, nor what an app keeps for them alone", () => {
    expect(supportOf(kept({ words: "Quay walls", match: "Your note: spring tide March 6.4 metres" }), TERMS)).toBeNull();
    expect(supportOf(kept({ kind: "app", place: null, words: pdf.text }), TERMS)).toBeNull();
  });
  it("takes a page of a PDF only when it is in the workspace", () => {
    expect(fromPdf(pdf)).toMatchObject({ kind: "pdf", title: "Tides", place: { kind: "document", path: "papers/tides.pdf", page: 2, quote: pdf.text } });
    expect(fromPdf({ ...pdf, title: "" })?.title).toBe("tides.pdf");
    expect(fromPdf({ ...pdf, path: "../../etc/x.pdf" })).toBeNull();
  });
});

describe("the other notes", () => {
  const log = note("n_2", "Harbour log\n\nThe spring tide of March\nwas the worst: 6.4 metres.\n\n```\nspring tide March 6.4 metres\n```\n\n> Spring tides are highest in March\n\n> — Source: [Quay](https://q.example/a) · via Browser");
  it("gives a paragraph in the note's own words, and a quote in it as the page it is from", () => {
    const rows = supportInNotes([log], "n_1", TERMS, SAID);
    expect(rows.map((r) => [r.text, r.note?.id ?? null, r.g.place?.kind ?? null])).toEqual(expect.arrayContaining([
      ["The spring tide of March was the worst: 6.4 metres.", "n_2", null], ["Spring tides are highest in March", null, "page"]]));
    expect(rows).toHaveLength(2);
  });
  it("leaves out the open note, notes in Trash, a title, and the sentence itself copied somewhere", () => {
    expect(supportInNotes([log], "n_2", TERMS, SAID)).toEqual([]);
    expect(supportInNotes([{ ...log, trashedAt: 3 }], null, TERMS, SAID)).toEqual([]);
    expect(supportInNotes([note("n_3", `${SAID}\n\nNothing.`), note("n_4", `Copy\n\n${SAID}`)], null, TERMS, SAID)).toEqual([]);
  });
  it("reads each list item alone, and lines of one paragraph together", () => {
    expect(paragraphsOf("T\n\na\nb **c**\n- d\n- [ ] e\n\n## H\nf")).toEqual(["a b c", "d", "e", "f"]);
  });
  it("finds the words again in the note, over a line break", () => {
    const at = spotOf(log.text, "The spring tide of March was the worst: 6.4 metres.");
    expect(log.text.slice(at?.from, at?.to)).toBe("The spring tide of March\nwas the worst: 6.4 metres.");
    expect(spotOf("x", "nothing here")).toBeNull();
  });
});

describe("the order", () => {
  it("is the closest first, then the newer, and the same words from one place once", () => {
    const row = (x: Partial<Gathered>) => { const r = supportOf(kept(x), TERMS); if (!r) throw new Error("no row"); return r; };
    const weak = row({ key: "weak", words: "Spring in March." }), strong = row({ key: "strong", words: pdf.text, at: 1 }), newer = row({ key: "newer", words: pdf.text, at: 9, place: { kind: "page", url: "https://other.example/" } });
    const twice = row({ key: "twice", words: pdf.text.slice(0, 40) });
    expect(ranked([weak, twice, strong, newer]).map((r) => r.g.key)).toEqual(["newer", "strong"].concat("weak"));
  });
});

describe("under the sentence", () => {
  const TEXT = `Wall\n\nIt floods. ${SAID} So raise it.\n\nCosts are another question.`, from = TEXT.indexOf(SAID), at: Anchor = { from, to: from + SAID.length };
  const put = (text: string, a: Anchor, g: Gathered, shared = false) => { const d = underSentence(text, a, g, shared); if (!d) throw new Error("no edit"); return { text: text.slice(0, d.edit.from) + d.edit.insert + text.slice(d.edit.to), anchor: d.anchor }; };
  const g = fromPdf(pdf) as Gathered;
  it("goes right after the paragraph with its source line, the next one under it", () => {
    const one = put(TEXT, at, g);
    expect(one.text).toBe(`Wall\n\nIt floods. ${SAID} So raise it.\n\n> ${pdf.text}\n\n> — Source: Tides · papers/tides.pdf, page 2 · via Reader\n\nCosts are another question.`);
    const two = put(one.text, one.anchor, kept({ words: "Not so high." }));
    expect(citesOf(two.text).map((c) => c.quotes[0]?.text)).toEqual([pdf.text, "Not so high."]);
    expect(two.text.endsWith("\n\nCosts are another question.")).toBe(true);
  });
  it("names a PDF without its path in a note others can open, and another note by a link to it", () => {
    expect(put(TEXT, at, g, true).text).toContain("> — Source: Tides, page 2 · via Reader");
    expect(put(TEXT, at, g, true).text).not.toContain("papers/");
    const own: Gathered = { ...kept({ kind: "notes", words: "The worst.", title: "Harbour log", via: "" }), place: null };
    expect(put(TEXT, at, own).text).toContain("> The worst.\n\n> — Source: [[Harbour log]]\n\nCosts");
    expect(put(TEXT, at, { ...own, title: "A [b]" }).text).toContain("> — Source: A (b)");
  });
  it("follows the sentence while the note is written on, and knows when it is gone", () => {
    const more = `New first line\n${TEXT}`, moved = follow(at, TEXT, more);
    expect(more.slice(moved?.from, moved?.to)).toBe(SAID);
    const inside = TEXT.replace("6.4", "6.45"), changed = follow(at, TEXT, inside);
    expect(inside.slice(changed?.from, changed?.to)).toBe(SAID.replace("6.4", "6.45"));
    expect(follow(at, TEXT, `${TEXT} More.`)).toEqual(at);
    expect(follow(at, TEXT, TEXT.replace(SAID, ""))).toBeNull();
    expect(follow(at, TEXT, "")).toBeNull();
  });
});

describe("asking the Reader", () => {
  const ok = (output: unknown) => ({ status: "ok", output });
  it("goes on until there is no more, and hands over each part as it comes", async () => {
    const invoke = vi.fn(async (_: string, input: unknown) => ((input as { cursor?: string }).cursor ? ok({ passages: [{ ...pdf, page: 3 }], pdfs: 7 }) : ok({ passages: [pdf], pdfs: 7, next: "4" }))), parts: number[][] = [];
    expect(await askPassages("spring tide", (p, n) => parts.push([n, ...p.map((x) => x.page)]), () => true, invoke)).toEqual({ ok: true, pdfs: 7 });
    expect(parts).toEqual([[7, 2], [7, 3]]);
    expect(invoke.mock.calls).toEqual([[PASSAGES_ACTION, { words: "spring tide" }], [PASSAGES_ACTION, { words: "spring tide", cursor: "4" }]]);
  });
  it("believes only what is a passage of a page", async () => {
    const got: PdfPassage[] = [];
    await askPassages("x", (p) => got.push(...p), () => true, async () => ok({ passages: [null, 5, { ...pdf, page: 0 }, { ...pdf, page: "2" }, { ...pdf, text: " " }, { ...pdf, extra: "no" }], pdfs: -1 }));
    expect(got).toEqual([pdf]);
  });
  it("says why there is no answer, and stops when nobody waits for it", async () => {
    const why = async (answer: unknown) => askPassages("x", () => {}, () => true, async () => { if (answer instanceof Error) throw answer; return answer; });
    expect(await why({ status: "denied", error: { code: "not_found" } })).toEqual({ ok: false, reason: "absent" });
    expect(await why(Object.assign(new Error("no"), { code: "not_found" }))).toEqual({ ok: false, reason: "absent" });
    expect(await why({ status: "denied", error: { code: "denied_by_rule" } })).toEqual({ ok: false, reason: "refused" });
    expect(await why({ status: "pending" })).toEqual({ ok: false, reason: "held" });
    expect(await why({ status: "ok", output: {} })).toEqual({ ok: false, reason: "malformed" });
    expect(await askPassages("x", () => {}, () => true, () => new Promise(() => {}), 10)).toEqual({ ok: false, reason: "timeout" });
    const tell = vi.fn(), invoke = vi.fn(async () => ok({ passages: [pdf], pdfs: 1, next: "1" }));
    await askPassages("x", tell, () => false, invoke);
    expect(tell).not.toHaveBeenCalled();
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});
