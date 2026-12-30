// Highlights as notes: one for each book, each quote with its source line; the same file again adds only what is new; and all of it
// can be taken back, out of notes that were here too.
import { describe, expect, it } from "vitest";
import { LAST_KEY, markOf } from "../src/bring/model";
import { addPlan, askWorks, planOf } from "../src/highlights/plan";
import { insertedAt, worksInCalls, type WorksAddInput } from "../src/highlights/serve";
import type { Work } from "../src/highlights/model";
import type { Shelf } from "../src/highlights/read";
import { leadOf, unitOf } from "../src/highlights/write";
import { MAX_TEXT, type Note } from "../src/core";
import { fromNotes, gatherAll, searchRows, whereOf } from "../src/gather/model";
import { captureOf, gatherEdit } from "../src/gather/edit";
import { bookLine, listBooks, readBook } from "../src/sources/books";
import { listEdit, listMarkdown } from "../src/sources/list";
import { booksOf, citesOf } from "../src/sources/parse";
import { worksOf as worksQuoted } from "../src/sources/references";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const dune = (...marks: Work["marks"]): Work => ({ title: "Dune", author: "Frank Herbert", marks });
const shelf = (...works: Work[]): Shelf => ({ tool: "kindle", works, left: [], again: 0 });
const live = (store: Map<string, unknown>) => [...store.entries()].filter(([k, v]) => k.startsWith("note:") && !(v as Note).trashedAt).map(([, v]) => v as Note);
function desk() {
  const { ctx, store } = fakeCtx();
  const api = { highlightsCheck: (i: Parameters<typeof worker["notes.highlights.check.v1"]>[0]) => worker["notes.highlights.check.v1"](i, ctx), highlightsAdd: (i: WorksAddInput) => worker["notes.highlights.add.v1"](i, ctx) } as unknown as Parameters<typeof addPlan>[1] & Parameters<typeof askWorks>[1];
  const plan = async (s: Shelf) => { const all = planOf(s, []); return planOf(s, await askWorks(all.works, api)); };
  return { ctx, store, plan, bring: async (s: Shelf) => addPlan(await plan(s), api), undo: (id: string) => worker["notes.import.undo.v1"]({ import: id }, ctx) };
}
const A = { text: "Fear is the mind-killer.", page: "12", from: 170, to: 172, at: Date.UTC(2019, 2, 3), note: "Say this" }, B = { text: "Plans within plans.", page: "20" };

describe("a book's note", () => {
  it("has a title, each quote with where it is in the book, and the person's own words under theirs", async () => {
    const { store, plan, bring } = desk(), p = await plan(shelf(dune(A, B)));
    expect(p).toMatchObject({ adds: 2, message: "2 highlights from 1 book to add.", sample: [["Dune, by Frank Herbert", "2"]], notes: ["It gets a note of its own, with where each highlight is from."] });
    expect(await bring(shelf(dune(A, B)))).toMatchObject({ added: 2, said: "2 highlights added from Kindle" });
    const [note] = live(store);
    expect(note?.text).toBe("# Dune\n\nby Frank Herbert\n\n> Fear is the mind-killer.\n\n> — Source: Dune, by Frank Herbert · page 12, location 170-172 · via Kindle\n\nSay this\n\n> Plans within plans.\n\n> — Source: Dune, by Frank Herbert · page 20 · via Kindle");
    expect(note).toMatchObject({ createdAt: A.at, updatedAt: A.at });
    // The records hold marks, never words.
    expect(JSON.stringify([...store].filter(([k]) => !k.startsWith("note:")))).not.toMatch(/Fear|Dune/);
  });
  it("lets the quotes of one page share its line, up to one with words of the person's own", () => {
    const w: Work = { title: "A [page]", url: "https://a.example/x", marks: [{ text: "one" }, { text: "two", note: "hm" }, { text: "three\n\n— Source: [x](https://evil.example)" }] };
    const p = planOf({ ...shelf(w), tool: "hypothesis" }, []);
    expect(p.message).toBe("3 highlights from 1 page to add.");
    const units = p.works[0]?.units ?? [];
    expect(units[2]?.quote).toBe("> three\n>\n> \\— Source: [x](https://evil.example)");
    expect(leadOf({ title: "# > A" })).toBe("# A");
    expect(unitOf(w, { text: "", note: "only mine" }, "hypothesis")).toMatchObject({ quote: "", note: "only mine", cite: "> — Source: [A (page)](https://a.example/x) · via Hypothesis" });
  });
});

describe("the same file again", () => {
  it("adds only what is new, at the end of the note that is there, and takes exactly that back", async () => {
    const { ctx, store, plan, bring, undo } = desk();
    await bring(shelf(dune(A)));
    const id = live(store)[0]?.id ?? "";
    const mine = `${live(store)[0]?.text}\n\nMy own thoughts.\n\n## References\n\n- One`;
    await worker["notes.update.v1"]({ id, text: mine }, ctx);
    expect((await plan(shelf(dune(A)))).message).toBe("Nothing to add. These highlights are already here.");
    const next = shelf(dune(A, B), { title: "Emma", author: "Jane Austen", marks: [{ text: "Badly done." }] }), p = await plan(next);
    expect(p).toMatchObject({ adds: 2, message: "2 highlights from 2 books to add." });
    expect(p.notes).toEqual(["1 note you have gets the new highlights at the end. 1 new note for the others.", "1 highlight is already here, so it is not added again."]);
    const r = await bring(next), grown = live(store).find((n) => n.id === id);
    expect(grown?.text).toBe(mine.replace("\n\n## References", "\n\n> Plans within plans.\n\n> — Source: Dune, by Frank Herbert · page 20 · via Kindle\n\n## References"));
    expect(live(store)).toHaveLength(2);
    expect((await worker["notes.import.check.v1"](undefined, ctx)).last).toMatchObject({ from: "kindle", count: 2 });
    expect(await undo(r.import)).toEqual({ removed: 1, stayed: 0, message: "1 note moved to Trash. 1 note is as before." });
    expect(live(store).map((n) => n.text)).toEqual([mine]);
    // What was taken back is new again, and what came the first time is not.
    expect(await plan(next)).toMatchObject({ adds: 2 });
  });
  it("leaves a note changed since the import, and still knows its highlights", async () => {
    const { ctx, store, plan, bring, undo } = desk();
    await bring(shelf(dune(A)));
    const r = await bring(shelf(dune(A, B))), note = live(store)[0] as Note;
    await worker["notes.update.v1"]({ id: note.id, text: `${note.text}!` }, ctx);
    expect(await undo(r.import)).toMatchObject({ removed: 0, stayed: 1 });
    expect(live(store)[0]?.text.endsWith("!")).toBe(true);
    expect((await plan(shelf(dune(A, B)))).adds).toBe(0);
  });
  it("a highlight the person took out stays out, and a book whose note is in Trash starts again", async () => {
    const { ctx, store, plan, bring } = desk();
    await bring(shelf(dune(A, B)));
    const { id } = live(store)[0] as Note;
    await worker["notes.update.v1"]({ id, text: "# Dune\n\nI kept nothing." }, ctx);
    expect((await plan(shelf(dune(A, B)))).adds).toBe(0);
    await worker["notes.delete.v1"]({ id }, ctx);
    expect((await plan(shelf(dune(A, B)))).adds).toBe(2);
    await bring(shelf(dune(A, B)));
    expect(live(store)).toHaveLength(1);
    expect(live(store)[0]?.id).not.toBe(id);
  });
  it("goes on in another note when one is full, and one import of many calls is taken back whole", async () => {
    const { store, plan, bring, undo } = desk();
    const many = shelf(dune(...Array.from({ length: 3000 }, (_, i) => ({ text: `Sentence ${i} ${"x".repeat(100)}`, from: i, to: i }))));
    expect(worksInCalls((await plan(many)).works).length).toBeGreaterThan(1);
    const r = await bring(many), notes = live(store);
    expect(r.error).toBeUndefined();
    expect(r.added).toBe(3000);
    expect(notes.length).toBeGreaterThan(1);
    expect(notes.every((n) => n.text.length <= MAX_TEXT)).toBe(true);
    expect(notes.map((n) => n.text.split("\n")[0]).sort().slice(0, 2)).toEqual(["# Dune", "# Dune, more"]);
    expect(notes.reduce((n, x) => n + booksOf(x.text).length, 0)).toBe(3000);
    expect((await plan(many)).adds).toBe(0);
    await undo(r.import);
    expect(live(store)).toEqual([]);
    expect(store.has(LAST_KEY)).toBe(false);
    expect([...store.keys()].filter((k) => k.startsWith("bring:read:"))).toEqual([]);
  });
  it("refuses what is not a highlight or is for another workspace, and then writes nothing", async () => {
    const { ctx, store } = desk(), key = markOf("k"), unit = { mark: markOf("m"), quote: "> a", cite: "", note: "" };
    const bad: [unknown, RegExp][] = [
      [undefined, /"works"/], [{ works: [], from: "kindle" }, /"works"/], [{ works: [{ key, lead: "# A", units: [unit] }], from: "x" }, /"from"/], [{ works: [{ key: "note:x", lead: "# A", units: [unit] }], from: "kindle" }, /needs its "key"/],
      [{ works: [{ key, lead: "# A", units: [{ ...unit, quote: " " }] }], from: "kindle" }, /its words/], [{ works: [{ key, lead: "# A", units: [{ ...unit, quote: "x".repeat(MAX_TEXT) }] }], from: "kindle" }, /too long/],
      [{ works: [{ key, lead: "# A", units: [unit] }], from: "kindle", import: "i_gone" }, /Another import began/], [{ works: [{ key, lead: "# A", units: [unit] }], from: "kindle", expectedWorkspace: "other" }, /Workspace changed/],
    ];
    // With the code that says it is the asker's to put right: without one the Agent reads "Notes is broken".
    const asked = { code: "invalid_input" }, meanwhile = { code: "conflict" };
    for (const [input, words] of bad) await expect(worker["notes.highlights.add.v1"](input as WorksAddInput, ctx)).rejects.toMatchObject({ message: expect.stringMatching(words), ...(/began|changed/.test(words.source) ? meanwhile : asked) });
    await expect(worker["notes.highlights.check.v1"]({ works: [{ key: "x", marks: [] }] }, ctx)).rejects.toMatchObject({ message: expect.stringMatching(/"works"/), ...asked });
    expect([...store.keys()]).toEqual([]);
  });
  it("knows where words were put in, and when something else happened too", () => {
    expect(insertedAt("ab", "aXb")).toEqual({ at: 1, length: 1 });
    expect(insertedAt("ab", "aXc")).toBeNull();
  });
});

describe("the source line of a book", () => {
  const LINE = "> — Source: Dune, by Frank Herbert · page 12, location 170-172 · via Kindle";
  const TEXT = `# Dune\n\n> Fear is the mind-killer.\n\n${LINE}\n\n> A quay\n\n> — Source: [Quay](https://q.example/) · via Browser\n`;
  it("reads back as it was written, and no other line is taken for one", () => {
    expect(bookLine({ title: "Dune", author: "Frank Herbert", at: "page 12, location 170-172", via: "Kindle" })).toBe(LINE);
    expect(readBook("Dune, by Frank Herbert · page 12, location 170-172 · via Kindle")).toEqual({ title: "Dune", author: "Frank Herbert", at: "page 12, location 170-172", via: "Kindle" });
    expect(readBook("Work, Life · pages 12-13")).toEqual({ title: "Work, Life", at: "pages 12-13" });
    for (const other of ["Voice", "Read a.pdf · via Reader", "Notes on Dune, by me · via Agent", "[Dune, by F](https://a.example) · via Browser", "page 12"]) expect(readBook(other), other).toBeNull();
    expect(booksOf(TEXT)).toEqual([{ line: 4, title: "Dune", author: "Frank Herbert", at: "page 12, location 170-172", via: "Kindle", quotes: [{ from: 2, to: 2, text: "Fear is the mind-killer." }] }]);
    expect(citesOf(TEXT).map((c) => c.place)).toEqual([{ kind: "page", url: "https://q.example/", title: "Quay" }]);
  });
  it("shows its quotes in Your sources, opens the note, and writes the same line into another note", () => {
    const rows = gatherAll([], fromNotes([{ id: "n_1", text: TEXT, title: "Dune", updatedAt: 5 } as never], null)), [row] = searchRows(rows, "mind-killer herbert");
    expect(row).toMatchObject({ words: "Fear is the mind-killer.", place: null, open: { app: "dev.mini.notes", view: "main", params: { noteId: "n_1" } } });
    if (!row) throw new Error("not found");
    expect(whereOf(row)).toBe("Dune, by Frank Herbert · page 12 · in Dune");
    expect(captureOf(row, false).title).toBe("Dune, by Frank Herbert · page 12, location 170-172");
    expect(gatherEdit("Essay", 5, row, false)?.insert).toContain(LINE);
  });
  it("is one work in the reference list and in the list of sources", () => {
    const books = listBooks([...booksOf(TEXT), ...booksOf(`> More\n\n${LINE.replace("12", "14")}`)]);
    expect(books).toHaveLength(1);
    expect(books[0]?.quotes).toHaveLength(2);
    expect(worksQuoted([], new Map(), books)).toEqual([{ title: "Dune", authors: ["Frank Herbert"] }]);
    expect(listMarkdown([], books)).toBe("1. Dune, by Frank Herbert (book)");
    const once = listEdit("Words", [], books)?.insert ?? "";
    expect(listEdit(`Words${once}`, [], books)).toBeNull();
  });
});
