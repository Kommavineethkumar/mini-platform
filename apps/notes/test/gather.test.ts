// "Your sources" beside the note (src/gather): what an app's row says it is a quote of, what is offered at all, the order for a
// note, and the edit a press makes, which Notes' own reader of sources must read back.
import { describe, expect, it } from "vitest";
import type { KeptItem, KeptProvider } from "@mini/sdk/kept";
import type { NoteView } from "../src/core";
import { blockOf, captureParams, gatherEdit, noteOf } from "../src/gather/edit";
import { forNote, fromKept, fromNotes, gatherAll, kindsOf, placeOf, searchRows, usedIn, whereOf, type Gathered } from "../src/gather/model";
import { parseCapture } from "../src/capture/capture";
import { atQuote, citesOf } from "../src/sources/parse";
import { applyTo } from "./sources-edit";

const provider = (appName: string, item = false): KeptProvider => ({ appId: `dev.mini.${appName.toLowerCase()}`, appName, list: "x.kept.list.v1", about: "x.kept.about.v1", ...(item ? { item: "x.kept.item.v1" } : {}) }) as KeptProvider;
const BROWSER = provider("Browser"), READER = provider("Reader"), AGENT = provider("Agent", true);
const row = (x: Partial<KeptItem>): KeptItem => ({ id: "i", source: "s", title: "t", open: { view: "main" }, ...x });
const got = (g: Gathered | null): Gathered => { if (!g) throw new Error("no row"); return g; };
const QUAY = "https://en.wikipedia.org/wiki/Quay", LONG = `${"A quay wall holds back the ground and gives ships somewhere to lie. ".repeat(6)}`.trim();
const highlight = (words: string, at = 1): Gathered => got(fromKept(row({ id: words.slice(0, 9), title: words, snippet: "Quay", updatedAt: at, open: { view: "main", params: { url: QUAY, quote: words } } }), BROWSER, { label: "Highlights" }));
const excerpt = got(fromKept(row({ title: "The spring tide", scope: "Tides", badge: "Page 2", open: { view: "main", params: { path: "papers/tides.pdf", page: 2, quote: "The spring tide" } } }), READER, { label: "Excerpts", private: true }));
const bookmark = got(fromKept(row({ title: "Tide calendar", snippet: "tides.example", open: { view: "main", params: { url: "https://tides.example/cal" } } }), BROWSER, { label: "Bookmarks" }));

describe("the place a row opens at", () => {
  it("is a page or a PDF, read as any source is: a session in the address does not come along", () => {
    expect(placeOf({ url: `${QUAY}?token=abc&q=1#top`, quote: "one\ntwo" })).toEqual({ kind: "page", url: `${QUAY}?q=1`, quote: "one two" });
    expect(placeOf({ path: "papers/a.pdf", page: 3 })).toEqual({ kind: "document", path: "papers/a.pdf", page: 3 });
  });
  it("is none for anything else", () => {
    for (const bad of [undefined, null, "x", {}, { memory: "m" }, { url: 4 }, { url: "javascript:alert(1)" }, { url: "file:///etc/passwd" }, { path: "../secrets.pdf" }, { path: "" }]) expect(placeOf(bad), JSON.stringify(bad)).toBeNull();
  });
});

describe("a row's words", () => {
  it("are the title or the snippet, whichever the place's quote starts with, and the other names the page", () => {
    expect(highlight("A quay wall")).toMatchObject({ kind: "web", words: "A quay wall", cut: false, title: "Quay", via: "Browser" });
    const page = got(fromKept(row({ title: "Quay", snippet: "A quay wall", open: { view: "main", params: { url: QUAY, quote: "A quay wall" } } }), BROWSER, undefined));
    expect(page).toMatchObject({ words: "A quay wall", title: "Quay" });
    expect(excerpt).toMatchObject({ kind: "pdf", words: "The spring tide", title: "Tides", private: true });
    expect(whereOf(excerpt)).toBe("Tides · page 2");
  });
  it("the longest start is used when both were cut, and says so", () => {
    const g = got(fromKept(row({ title: `${LONG.slice(0, 199)}…`, snippet: "Quay", open: { view: "main", params: { url: QUAY, quote: LONG.slice(0, 296).trim() } } }), BROWSER, undefined));
    expect(g.words).toBe(LONG.slice(0, 296).trim());
    expect(g.cut).toBe(true);
    expect(blockOf(g, false)).toContain(`${g.words}…\n\n> — Source: [Quay](${QUAY}) · via Browser`);
    // Opened again from the note, the page is searched for the words alone.
    const [cite] = citesOf(blockOf(g, false));
    expect(cite && atQuote(cite, cite.quotes[0] as never).quote).toBe(g.words);
  });
  it("a bookmark is a place alone; a skill or a document with nothing to quote is not offered; private words an app can give in full are", () => {
    expect(bookmark).toMatchObject({ words: "", title: "Tide calendar" });
    expect(fromKept(row({ title: "review", open: { view: "main", params: { prefill: "/review " } } }), AGENT, { label: "Skills" })).toBeNull();
    expect(fromKept(row({ title: "Runbook", open: { view: "main", params: { entry: "a.md" } } }), provider("Portal"), { label: "Org documents" })).toBeNull();
    expect(got(fromKept(row({ title: "The server is Orion", open: { view: "main", params: { memory: "m" } } }), AGENT, { label: "Memory", private: true }))).toMatchObject({ kind: "app", words: "The server is Orion", title: "Memory", place: null });
  });
});

const note = (id: string, text: string, x: Partial<NoteView> = {}): NoteView => ({ id, text, title: text.split("\n")[0] ?? "", pinned: false, createdAt: 1, updatedAt: 1, ...x }) as NoteView;

describe("the list", () => {
  it("has the quotes of other notes, not of the open one or one in Trash, and each only once", () => {
    const text = `Harbour\n\n> A quay wall\n\n> — Source: [Quay](${QUAY}) · via Browser`;
    const quotes = fromNotes([note("a", text), note("b", text.replace("A quay wall", "Mine")), note("c", text, { trashedAt: 4 } as never)], "b");
    expect(quotes.map((q) => [q.words, q.note])).toEqual([["A quay wall", "Harbour"]]);
    expect(gatherAll([highlight("A quay wall")], quotes)).toHaveLength(1);
    expect(gatherAll([highlight("Another")], quotes)).toHaveLength(2);
  });
  it("offers kinds only when there is more than one", () => {
    expect(kindsOf([bookmark, highlight("x")])).toEqual([]);
    expect(kindsOf([excerpt, bookmark]).map((k) => k.label)).toEqual(["Web", "PDFs"]);
  });
  it("a search looks in the words first, then in where they are, and takes what the app itself found", () => {
    const wall = highlight("Raising a wall"), other = { ...highlight("Nothing here"), key: "z", title: "Walls" };
    expect(searchRows([other, wall, bookmark], "wall").map((g) => g.key)).toEqual([wall.key, "z"]);
    expect(searchRows([bookmark], "neaps")).toEqual([]);
    expect(searchRows([bookmark], "neaps", new Set([bookmark.key]))).toEqual([bookmark]);
  });
  it("leads with what the note cites, then with unusual words they share, then the newest", () => {
    const cited = highlight("Old piles", 1), about = { ...excerpt, key: "e", at: 2, words: "Breakwater repairs start at the breakwater head" }, rest = [bookmark, ...["one", "two", "three", "four"].map((w, i) => ({ ...bookmark, key: w, title: `Recipe ${w}`, at: 10 + i }))];
    const { related, rest: left } = forNote([...rest, about, cited], `Breakwater\n\nThe breakwater leaks.\n\n> Else\n\n> — Source: [Quay](${QUAY}) · via Browser`);
    expect(related).toEqual([cited, about]);
    expect(left[0]?.key).toBe("four");
    expect(forNote(rest, "Shopping\n\nMilk").related).toEqual([]);
  });
});

describe("adding a row", () => {
  const add = (text: string, g: Gathered, caret = text.length, shared = false) => { const e = gatherEdit(text, caret, g, shared); return { text: applyTo(text, e), caret: e?.selFrom ?? -1 }; };
  it("writes a quote Notes reads back, at the same page and words, with the caret on a line of its own after it", () => {
    const one = add("Trip", excerpt);
    expect(one).toEqual({ text: "Trip\n\n> The spring tide\n\n> — Source: Tides · papers/tides.pdf, page 2 · via Reader\n\n", caret: one.text.length });
    const [cite] = citesOf(one.text);
    expect(cite && atQuote(cite, cite.quotes[0] as never)).toEqual({ kind: "document", path: "papers/tides.pdf", page: 2, title: "Tides", quote: "The spring tide" });
  });
  it("stacks quotes of one page over one source line, wherever the caret was", () => {
    for (const [text, at] of [["Trip\n\n", 6], ["Trip\n\n\n\nAfter", 6], ["Trip\n\nAfter", 6]] as const) {
      const one = add(text, highlight("First"), at), two = add(one.text, highlight("Second"), one.caret);
      expect(two.text.trimEnd()).toBe(`Trip\n\n> First\n\n> Second\n\n> — Source: [Quay](${QUAY}) · via Browser${text.includes("After") ? "\n\nAfter" : ""}`);
      expect(add(two.text, excerpt, two.caret).text.match(/Source:/g)).toHaveLength(2);
    }
  });
  it("never goes through a sentence, a code block or a quote and its source", () => {
    expect(add("Trip\n\nA long day\nout", bookmark, 9).text).toBe("Trip\n\nA long day\nout\n\n> — Source: [Tide calendar](https://tides.example/cal) · via Browser\n\n");
    const code = "Trip\n\n```\na\n\nb\n```\n\nAfter";
    expect(add(code, highlight("Q"), code.indexOf("\nb")).text.startsWith("Trip\n\n```\na\n\nb\n```\n\n> Q\n")).toBe(true);
    const cited = `Trip\n\n> mine\n\n> — Source: [X](https://x.example/) · via Browser\n\nAfter`;
    expect(add(cited, highlight("Q"), cited.indexOf("mine") + 2).text).toBe(cited.replace("\n\nAfter", `\n\n> Q\n\n> — Source: [Quay](${QUAY}) · via Browser\n\nAfter`));
    expect(add("Title", highlight("Q"), 0).text.startsWith("Title\n\n> Q")).toBe(true);
  });
  it("goes before a source list that closes the note, and not past the longest a note can be", () => {
    const listed = `Trip\n\nWords\n\n## Sources\n\n1. [Quay](${QUAY}) · en.wikipedia.org`;
    expect(add(listed, highlight("Q")).text.indexOf("> Q")).toBeLessThan(add(listed, highlight("Q")).text.indexOf("## Sources"));
    expect(gatherEdit("x".repeat(200_000), 200_000, highlight("Q"), false)).toBeNull();
  });
  it("in a note other people read a PDF is its title and page, never its path", () => {
    const text = add("Trip", excerpt, 4, true).text;
    expect(text).toContain("> — Source: Tides, page 2 · via Reader");
    expect(text).not.toContain("papers/");
    expect(citesOf(text)).toEqual([]);
  });
  it("knows what is in the note already", () => {
    const has = usedIn(add("Trip", highlight("First\nline")).text);
    expect([has(highlight("First line")), has(highlight("Second")), has(bookmark)]).toEqual([true, false, false]);
    expect(usedIn(add("Trip", bookmark).text)(bookmark)).toBe(true);
    expect(usedIn("Trip\n\nFirst line, in my own words")(highlight("First line"))).toBe(false);
  });
});

describe("from the sources list", () => {
  it("a note of its own is named by the page, or by the words when there is none", () => {
    expect(noteOf(excerpt, false)).toBe("Tides\n\n> The spring tide\n\n> — Source: Tides · papers/tides.pdf, page 2 · via Reader\n\n");
    expect(noteOf({ ...excerpt, kind: "app", place: null, title: "Memory", via: "Agent", words: "The server is Orion" }, false)).toBe("The server is Orion\n\n> The server is Orion\n\n> — Source: Memory · via Agent\n\n");
  });
  it("Insert into a note hands Notes' own sheet the same quote and place, on the choice of a note", () => {
    expect(parseCapture(captureParams(excerpt))).toMatchObject({ selection: "The spring tide", title: "Tides", doc: { path: "papers/tides.pdf", page: 2 }, app: "Reader", into: "existing", prefer: "clip" });
    expect(parseCapture(captureParams(bookmark))).toMatchObject({ url: "https://tides.example/cal", title: "Tide calendar", prefer: "bookmark" });
  });
});
