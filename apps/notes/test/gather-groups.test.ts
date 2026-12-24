// "Your sources" with much in it (gather/groups.ts, edit.ts): one name for each page or PDF, what a search shows of a row, and
// several rows written in one edit.
import { describe, expect, it } from "vitest";
import type { KeptItem, KeptProvider } from "@mini/sdk/kept";
import { gathersEdit } from "../src/gather/edit";
import { firstGroups, groupRows, shownFor, whereInGroup, withSiblings } from "../src/gather/groups";
import { fromKept, ownView, searchRows, type Gathered } from "../src/gather/model";
import { citesOf } from "../src/sources/parse";
import { applyTo } from "./sources-edit";

const provider = (appName: string): KeptProvider => ({ appId: `dev.mini.${appName.toLowerCase()}`, appName, list: "x.kept.list.v1", item: "x.kept.item.v1" }) as KeptProvider;
const got = (g: Gathered | null): Gathered => { if (!g) throw new Error("no row"); return g; };
const row = (app: string, id: string, title: string, params: Record<string, unknown>, x: Partial<KeptItem> = {}): Gathered => got(fromKept({ id, source: "s", title, open: { view: "main", params }, ...x }, provider(app), { label: "S" }));
const QUAY = "https://en.wikipedia.org/wiki/Quay";
const mark = (id: string, words: string, x: Partial<KeptItem> = {}) => row("Browser", id, words, { url: QUAY, quote: words }, { snippet: "Quay", ...x });
const excerpt = (id: string, page: number, words: string) => row("Reader", id, words, { path: "papers/tides.pdf", page, quote: words }, { scope: "Tides" });
const bookmark = row("Browser", "b", "Quay on Wikipedia", { url: QUAY }), saved = row("Articles", "p", "Quay", { saved: "p1", url: QUAY });

describe("rows by their page or PDF", () => {
  const a = mark("a", "A quay wall"), b = mark("b", "Boats lie"), p3 = excerpt("c", 3, "The tide"), p1 = excerpt("d", 1, "The moon");
  it("name each once, where its first row stood; a PDF goes by its pages, a page's highlights keep their app's order", () => {
    const groups = groupRows([b, p3, a, p1], new Map([[a.key, 0], [b.key, 1]]));
    expect(groups.map((g) => [g.title, g.site, g.rows.map((r) => r.words)])).toEqual([["Quay", "en.wikipedia.org", ["A quay wall", "Boats lie"]], ["Tides", "", ["The moon", "The tide"]]]);
    expect(whereInGroup(p3)).toBe("Page 3");
    expect(whereInGroup(a)).toBe("");
    expect(whereInGroup({ ...a, note: "Harbour" })).toBe("in Harbour");
  });
  it("a bookmark or a saved copy of the same page is not drawn beside its words, and one of them is enough without", () => {
    expect(groupRows([bookmark, a, saved])[0]?.rows).toEqual([a]);
    expect(groupRows([bookmark, saved])[0]?.rows).toEqual([bookmark]);
    // Unless the search found something in it.
    const found = { ...saved, match: "limestone wall" };
    expect(groupRows([bookmark, a, found])[0]?.rows).toEqual([a, found]);
    expect(groupRows([a, { ...saved, match: "…quay wall" }])[0]?.rows).toEqual([a]);
  });
  it("a page that goes with the note comes whole", () => {
    expect(withSiblings({ related: [a], rest: [p3, b, p1] })).toEqual({ related: [a, b], rest: [p3, p1] });
  });
  it("things of no page stand alone, and Show more never cuts a page in two", () => {
    const own = (id: string): Gathered => ({ ...a, key: id, place: null, kind: "app" });
    expect(groupRows([own("1"), own("2")])).toHaveLength(2);
    expect(firstGroups(groupRows([a, b, p3, p1]), 1).map((g) => g.rows.length)).toEqual([2]);
    expect(firstGroups(groupRows([a, b, p3, p1]), 0)).toEqual([]);
  });
});

describe("what a search shows of a row", () => {
  const LONG = `${"The harbour sleeps in winter and nobody walks there. ".repeat(4)}Only the limestone wall is awake.`;
  it("the part of its words where they stand", () => {
    const g = { ...mark("a", "x"), words: LONG, cut: false };
    expect(shownFor(g, []).words).toBe(LONG);
    const { words, line } = shownFor(g, ["limestone"]);
    expect(words).toMatch(/^….*limestone wall is awake\.$/); expect(words.length).toBeLessThanOrEqual(78); expect(line).toBe("");
  });
  it("the line its app answered: in place of the words of the same passage, under them for the person's note or a saved page", () => {
    expect(shownFor(mark("a", "The harbour sleeps…", { match: "…the limestone wall is awake" }), ["limestone"])).toEqual({ words: "…the limestone wall is awake", line: "" });
    expect(shownFor(mark("a", "Boats lie", { match: "Your note: Ask Mira" }), ["mira"])).toEqual({ words: "Boats lie", line: "Your note: Ask Mira" });
    expect(shownFor({ ...saved, match: "A basalt column" }, ["basalt"])).toEqual({ words: "", line: "A basalt column" });
    // An answer to an earlier search is not shown for this one.
    expect(shownFor({ ...saved, match: "A basalt column" }, ["quay"]).line).toBe("");
  });
  it("is found by what its app found in it before the app answers again", () => {
    expect(searchRows([mark("a", "Boats lie", { match: "Your note: Ask Mira" }), mark("b", "The tide")], "mira").map((g) => g.words)).toEqual(["Boats lie"]);
  });
});

describe("the whole words", () => {
  it("are asked for whenever the row shows less, also when what it shows closes a sentence", () => {
    const start = `${"A wall holds. ".repeat(14).trim()}`, g = row("Browser", "a", `${start} And…`, { url: QUAY, quote: start }, { snippet: "Quay" });
    expect(g.cut).toBe(true);
    expect(mark("b", "A quay wall").cut).toBe(false);
  });
});

describe("where a row opens", () => {
  it("in the app that keeps it when that is not the page's or PDF's own", () => {
    expect(ownView(saved)).toEqual({ app: "dev.mini.articles", view: "main", params: { saved: "p1", url: QUAY } });
    expect(ownView(bookmark)).toBeNull();
    expect(ownView(excerpt("c", 3, "The tide"))).toBeNull();
  });
});

describe("several rows in one edit", () => {
  const write = (text: string, rows: Gathered[], shared = false) => { const e = gathersEdit(text, text.length, rows, shared); return { e, text: e ? applyTo(text, e) : text }; };
  it("stand over the one source line of their page, paragraphs and all, with the caret after them", () => {
    const two = { ...mark("a", "x"), words: "First paragraph.\n\nSecond paragraph." };
    const { e, text } = write("Harbour\n\n", [two, mark("b", "Boats lie")]);
    expect(text.match(/Source:/g)).toHaveLength(1);
    expect(text).toContain("> First paragraph.\n>\n> Second paragraph.");
    const [cite, ...none] = citesOf(text);
    expect(none).toEqual([]);
    expect(cite?.quotes).toHaveLength(2);
    expect(e?.selFrom).toBe(text.length);
  });
  it("one source line for each place, and none when the note has no room for them all", () => {
    const { text } = write("Harbour", [mark("a", "A quay wall"), mark("b", "Boats lie"), excerpt("c", 3, "The tide")]);
    expect(citesOf(text).map((c) => c.quotes.length)).toEqual([2, 1]);
    expect(gathersEdit("x".repeat(199_950), 199_950, [mark("a", "A quay wall"), mark("b", "Boats lie")], false)).toBeNull();
    expect(gathersEdit("x", 1, [], false)).toBeNull();
  });
  it("changes only what is new in the middle of a note", () => {
    const text = "Before\n\n\n\nAfter", e = gathersEdit(text, 8, [mark("a", "A quay wall"), mark("b", "Boats lie")], false);
    if (!e) throw new Error("no edit");
    const next = applyTo(text, e);
    expect(next.startsWith("Before\n\n> A quay wall")).toBe(true); expect(next.endsWith("\n\nAfter")).toBe(true);
    expect(next.slice(e.selFrom).trim()).toBe("After");
  });
});
