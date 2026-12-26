// Collections (Labs): what one is, what its rules find, how it follows its files, and what the agent can do with it, against the real worker.
import { describe, expect, it } from "vitest";
import { fileName, listOf } from "../src/collections/list";
import { rowsOf } from "../src/collections/look";
import { add, edit, follow, freeName, inOrder, keyOf, make, newId, over, place, readCollection, setNote, sortOf, takeOut, type Collection, type Row } from "../src/collections/model";
import { matching, NO_RULES, nothingChosen, rulesWords } from "../src/collections/rules";
import { TRASH_DIR } from "../src/core";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const look = { name: "Trip", words: "", colour: "blue" as const, icon: "star" as const }, id = newId("11111111-1111-1111-1111-111111111111");
const of = (...paths: string[]): Collection => add(make(look, id, 1), paths.map((path) => ({ path, kind: "file" })), 2).next;
const paths = (c: Collection | undefined) => c?.items.map((i) => i.path);
const clock = { now: new Date(2026, 11, 26, 12).getTime(), firstDay: 1 }, day = 86_400_000;
const file = (path: string, size = 10, ago = 0) => ({ path, name: path.slice(path.lastIndexOf("/") + 1), size, mtime: clock.now - ago * day });

describe("what one holds", () => {
  it("adds once, takes back only what it added, and leaves what the person did since", () => {
    const c = of("a/x.md", "b/y.md"), out = add(c, [{ path: "b/y.md", kind: "file" }, { path: "z.md", kind: "file", size: 3 }, { path: "w.md", kind: "file" }], 5);
    expect(out.paths).toEqual(["z.md", "w.md"]);
    const later = setNote(add(out.next, [{ path: "own.md", kind: "file" }], 6).next, "w.md", "file", "Keep this one", undefined, 7);
    expect(paths(out.back(later))).toEqual(["a/x.md", "b/y.md", "w.md", "own.md"]);
  });
  it("takes out and puts back where it stood", () => {
    const c = of("a", "b", "c", "d"), out = takeOut(c, ["b", "c"], new Set(), 9);
    expect(paths(out.next)).toEqual(["a", "d"]); expect(paths(out.back(out.next))).toEqual(["a", "b", "c", "d"]);
  });
  it("keeps an order by hand, and goes back to the one before", () => {
    const c = of("a", "b", "c", "d"), moved = place(c, ["d", "b"], "a", 3);
    expect(paths(moved)).toEqual(["b", "d", "a", "c"]); expect(paths(place(c, ["a"], undefined, 3))).toEqual(["b", "c", "d", "a"]);
    expect(paths(inOrder(add(moved, [{ path: "new", kind: "file" }], 4).next, ["a", "b", "c", "d"], undefined))).toEqual(["a", "b", "c", "d", "new"]);
  });
  it("reads only what it can use, and never drops what a newer Files kept", () => {
    const c = of("a"), raw = { ...c, shiny: 1, items: [...c.items, { path: "../out", kind: "file" }, { path: "a", kind: "file" }] };
    const read = readCollection(keyOf(id), raw);
    expect(paths(read)).toEqual(["a"]); expect(readCollection(keyOf(id), { ...raw, name: " " })).toBeUndefined(); expect(readCollection("files:collection:other", raw)).toBeUndefined();
    const kept = over(raw, read as Collection) as { shiny?: number; items: { path: string }[] };
    expect(kept.shiny).toBe(1); expect(kept.items.map((i) => i.path)).toEqual(["a", "../out"]);
  });
  it("follows a move, a folder's move, and into Trash and back with the name it had", () => {
    const c = of("a/x.md", "a/in/y.md", "b.md"), folder = follow(c, (p) => p.startsWith("a/") ? `Z/${p.slice(2)}` : p);
    expect(paths(folder)).toEqual(["Z/x.md", "Z/in/y.md", "b.md"]); expect(follow(c, (p) => p)).toBeUndefined();
    const slot = `${TRASH_DIR}/1-x/b.md`, gone = follow(c, (p) => p === "b.md" ? slot : p);
    expect(gone?.items[2]).toMatchObject({ path: slot, from: "b.md" });
    const back = follow(gone as Collection, (p) => p === slot ? "b 2.md" : p);
    expect(back?.items[2]?.path).toBe("b 2.md"); expect(back?.items[2]?.from).toBeUndefined();
  });
  it("names stay apart, and file names work on every computer", () => {
    expect(freeName("trip", ["Trip", "Trip 2"])).toBe("trip 3");
    expect(fileName("Tax: 2025/26?", ".zip")).toBe("Tax 2025 26.zip"); expect(fileName("...")).toBe("Collection"); expect(fileName("con")).toBe("con files");
  });
});

describe("one that fills itself", () => {
  const files = [file("Bills/Invoice May.pdf", 10, 200), file("Bills/Invoice December.pdf", 10, 2), file("Trip/sea.jpg", 5_000_000, 1), file("Notes.md")];
  it("finds by kind, words, time, size, folder and mark together", () => {
    const m = (part: object, marks = new Map()) => matching(files, { ...NO_RULES, ...part }, clock, marks).map((f) => f.name);
    expect(m({ kinds: ["document"], text: "invoice" })).toEqual(["Invoice May.pdf", "Invoice December.pdf"]);
    expect(m({ text: "invoice", when: { t: "month" } })).toEqual(["Invoice December.pdf"]);
    expect(m({ size: "o1m" })).toEqual(["sea.jpg"]); expect(m({ root: "Bills" })).toHaveLength(2);
    expect(m({ mark: "any" }, new Map([["Notes.md", { mark: "rose" }]]))).toEqual(["Notes.md"]); expect(m({ mark: "blue" }, new Map([["Notes.md", { mark: "rose" }]]))).toEqual([]);
    expect(m({})).toEqual([]); expect(nothingChosen(NO_RULES)).toBe(true); expect(rulesWords({ ...NO_RULES, kinds: ["picture"], root: "Trip" }, clock)).toBe("Pictures, in Trip");
  });
  it("keeps what was added by hand, leaves out what was taken out, and lets it back in", () => {
    const rules = { ...NO_RULES, kinds: ["document" as const] }, c = add(make({ ...look, rules }, id, 1), [{ path: "Trip/sea.jpg", kind: "file" }], 2).next, fits = matching(files, rules, clock, new Map());
    const names = (x: Collection) => rowsOf(x, new Map(), fits).map((r) => r.name);
    expect(names(c)).toEqual(["sea.jpg", "Invoice May.pdf", "Invoice December.pdf", "Notes.md"]); expect(sortOf(c)).toBe("date");
    const out = takeOut(c, ["Notes.md"], new Set(["Notes.md"]), 3);
    expect(names(out.next)).not.toContain("Notes.md"); expect(names(out.back(out.next))).toContain("Notes.md"); expect(names(add(out.next, [{ path: "Notes.md", kind: "file" }], 4).next)).toContain("Notes.md");
    const noted = setNote(c, "Notes.md", "file", "Read first", 10, 5);
    expect(rowsOf(noted, new Map(), fits).find((r) => r.name === "Notes.md")).toMatchObject({ note: "Read first", hand: false });
    const plain = edit(noted, look, fits.map((f) => ({ path: f.path, kind: "file" })), 6);
    expect(plain.rules).toBeUndefined(); expect(paths(plain)).toHaveLength(4); expect(plain.items.find((i) => i.path === "Notes.md")?.note).toBe("Read first");
  });
});

it("a list to read and a table that no app can run", () => {
  const rows: Row[] = [{ path: "Trip/sea (1).jpg", name: "sea (1).jpg", kind: "file", size: 2048, mtime: clock.now, note: "=cmd|calc", hand: true, state: "here", at: 1 }, { path: "old.md", name: "old.md", kind: "file", size: 0, mtime: 0, hand: true, state: "gone", at: 1 }];
  const table = listOf(of(), rows, "table").split("\r\n");
  expect(table[1]).toBe("sea (1).jpg,Trip,File,2048,2026-12-26,'=cmd|calc,"); expect(table[2]).toBe("old.md,Workspace,File,,,,No longer there");
  const page = listOf({ ...of(), words: "By *the* sea" }, rows, "page", "../");
  expect(page).toContain("# Trip\n\nBy \\*the\\* sea\n\n- [sea (1).jpg](../Trip/sea%20%281%29.jpg) (Trip, 2.0 KB): =cmd\\|calc"); expect(page).toContain("- old.md (no longer there)");
});

describe("the agent", () => {
  const start = (files: Record<string, string> = { "Bills/May.pdf": "1", "Bills/June.pdf": "12", "Trip/plan.md": "# P", "Notes.md": "n" }, on = true) => {
    const fake = fakeCtx(files);
    (fake.ctx as { settings: unknown }).settings = on ? { labsCollections: true } : {};
    // biome-ignore lint/suspicious/noExplicitAny: each action is called by its name with what an agent would send.
    const call = (action: string, input?: unknown): Promise<any> => (worker as any)[action](input, fake.ctx);
    return { fake, call, undo: async (out: { undo?: { action: string; input: unknown } }) => call(out.undo?.action ?? "", out.undo?.input) };
  };
  it("is refused while the switch is off, and says which one", async () => {
    const { call } = start(undefined, false);
    for (const [a, input] of [["list"], ["read", { name: "x" }], ["create", { name: "x" }], ["add", { name: "x", paths: ["Notes.md"] }], ["remove", { name: "x", paths: ["Notes.md"] }]] as const) await expect(call(`files.collection.${a}.v1`, input)).rejects.toMatchObject({ code: "forbidden", message: expect.stringContaining("Collections of files") });
  });
  it("makes, lists, reads, adds and takes out, each with a way back", async () => {
    const { fake, call, undo } = start(), made = await call("files.collection.create.v1", { name: "June trip", words: "Lisbon", paths: ["Trip/plan.md", "nowhere.md"] });
    expect(made).toMatchObject({ added: ["Trip/plan.md"], missing: ["nowhere.md"], collection: { name: "June trip", words: "Lisbon", count: 1, fillsItself: false } });
    expect((await call("files.collection.list.v1")).collections).toHaveLength(1);
    const added = await call("files.collection.add.v1", { name: "june TRIP", paths: ["Bills", "Trip/plan.md"], note: "To pay" });
    expect(added).toMatchObject({ added: ["Bills"], already: ["Trip/plan.md"], collection: { count: 2 } });
    const read = await call("files.collection.read.v1", { id: made.collection.id });
    expect(read).toMatchObject({ total: 2, more: false, gone: 0 }); expect(read.items[1]).toMatchObject({ path: "Bills", kind: "dir", note: "To pay", state: "here", addedByHand: true });
    await expect(undo(made)).rejects.toMatchObject({ code: "conflict" });
    expect((await undo(added)).removed).toEqual(["Bills"]);
    await expect(undo(added)).rejects.toMatchObject({ code: "conflict" });
    const out = await call("files.collection.remove.v1", { id: made.collection.id, paths: ["Trip/plan.md"] });
    expect(out.collection.count).toBe(0); expect((await undo(out)).added).toEqual(["Trip/plan.md"]); expect(fake.files.has("Trip/plan.md")).toBe(true);
    const other = await call("files.collection.create.v1", { name: "June trip" });
    expect(other.collection.name).toBe("June trip 2"); expect(await undo(other)).toMatchObject({ removed: true });
  });
  it("fills one by rules, now, and keeps out what is taken out", async () => {
    const { fake, call } = start(), made = await call("files.collection.create.v1", { name: "Bills", fillWith: { kinds: [".pdf"], folder: "Bills" } });
    expect(made.collection).toMatchObject({ fillsItself: true, count: 2 });
    fake.files.set("Bills/July.pdf", { content: "x", kind: "file", mtime: Date.now() });
    expect((await call("files.collection.read.v1", { name: "Bills" })).items.map((i: { name: string }) => i.name).sort()).toEqual(["July.pdf", "June.pdf", "May.pdf"]);
    await call("files.collection.remove.v1", { name: "Bills", paths: ["Bills/May.pdf"] });
    expect((await call("files.collection.list.v1")).collections[0].count).toBe(2);
    for (const fillWith of [{}, { kinds: ["poems"] }, { size: "Huge" }, { changed: "someday" }, { before: "May" }, { folder: "Nowhere" }, { mark: "any" }]) await expect(call("files.collection.create.v1", { name: "B", fillWith })).rejects.toMatchObject({ code: expect.stringMatching(/invalid_input|not_found/) });
  });
  it("goes along with a rename, a folder's move, Trash and back", async () => {
    const { call } = start(), made = await call("files.collection.create.v1", { name: "All", paths: ["Trip/plan.md", "Notes.md"] }), at = async () => (await call("files.collection.read.v1", { id: made.collection.id })).items.map((i: { path: string; state: string }) => `${i.path} ${i.state}`);
    await call("files.rename.v1", { path: "Trip", name: "Porto" }); expect(await at()).toEqual(["Porto/plan.md here", "Notes.md here"]);
    const gone = await call("files.trash.v1", { path: "Notes.md" }); expect(await at()).toEqual(["Porto/plan.md here", "Notes.md trash"]);
    await call("files.trash.restore.v1", { id: gone.item.id }); expect(await at()).toEqual(["Porto/plan.md here", "Notes.md here"]);
  });
  it("says plainly what is wrong with an ask", async () => {
    const { call } = start();
    await call("files.collection.create.v1", { name: "One" });
    for (const [a, input, code] of [["read", {}, "invalid_input"], ["read", { id: "c_x" }, "not_found"], ["read", { name: "No" }, "not_found"], ["create", { name: " " }, "invalid_input"], ["create", { name: "x", paths: ["gone.md"] }, "not_found"], ["create", { name: "x", colour: "red" }, "invalid_input"], ["add", { name: "One" }, "invalid_input"], ["add", { name: "One", paths: ["../x"] }, "invalid_input"], ["add", { name: "One", paths: ["gone.md"] }, "not_found"], ["remove", { name: "One", paths: ["Notes.md"] }, "not_found"]] as const) await expect(call(`files.collection.${a}.v1`, input), `${a} ${JSON.stringify(input)}`).rejects.toMatchObject({ code });
  });
});
