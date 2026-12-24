import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import { redactWidgetOutput } from "@mini/types/redaction";
import { addReadLater, doneReadLater, readLaterItems, READ_LATER_FOLDER } from "./core/readLater";
import { emptyBookmarks } from "./core/bookmarks";
import { KV, type BookmarksState } from "./core/types";
import { readLaterWidget } from "./widgets";
import worker from "./worker";

let n = 0;
const id = (p: string) => `${p}${++n}`;
const saved = (items: BookmarksState["items"]): BookmarksState => ({ folders: [{ id: "r", name: READ_LATER_FOLDER }, { id: "w", name: "Work" }], items });
const page = (key: string, over: Partial<BookmarksState["items"][number]> = {}) => ({ id: key, url: `https://${key}.example/`, title: `Page ${key}`, folder: "r", addedAt: 1, ...over });

function host(initial: Record<string, unknown> = {}) {
  const kv = new Map(Object.entries(initial));
  return { kv, async cap(_c: string, op: string, a: Record<string, unknown> = {}) {
    const key = String(a.key), { expected, replacement } = a as { expected?: { present?: boolean; value?: unknown }; replacement?: { value?: unknown } };
    if (op === "get") return { value: structuredClone(kv.get(key)) ?? null };
    if (op === "compareExchange") { const swapped = JSON.stringify(kv.get(key)) === JSON.stringify(expected?.present ? expected.value : undefined); if (swapped) kv.set(key, replacement?.value); return { swapped }; }
    throw new Error(`unexpected ${op}`);
  } };
}

describe("the Read later folder", () => {
  it("is made with the first page, keeps each page once, and never moves a page bookmarked elsewhere", () => {
    const first = addReadLater(emptyBookmarks(), { url: "https://a.example/", title: " A ", at: 5 }, id);
    expect(first.how).toBe("added");
    expect(first.state.folders.map((f) => f.name)).toEqual(["Read later"]);
    expect(readLaterItems(first.state)).toMatchObject([{ url: "https://a.example/", title: "A", addedAt: 5 }]);
    const again = addReadLater(first.state, { url: "https://www.a.example", title: "", at: 6 }, id);
    expect([again.how, again.state]).toEqual(["there", first.state]);
    const work = saved([page("a", { folder: "w" })]);
    expect(addReadLater(work, { url: "https://a.example/", title: "", at: 6 }, id)).toMatchObject({ how: "bookmarked", state: work });
  });
  it("ticks off only what is still in the folder", () => {
    const s = saved([page("a"), page("b", { folder: "w" })]);
    expect(doneReadLater(s, "a").items.map((b) => b.id)).toEqual(["b"]);
    expect(doneReadLater(s, "b")).toBe(s);
    expect(doneReadLater(s, "zz")).toBe(s);
  });
});

describe("the Read later widget", () => {
  it("lists the newest first with a tick and its undo, and never a page from a private tab", () => {
    const d = readLaterWidget(saved([page("a"), page("b", { addedAt: 2 }), page("p", { private: true, title: "Hidden" }), page("c", { folder: "w" })]), 9);
    expect(checkWidgetData(d)).toBeNull();
    expect(d).toMatchObject({ kind: "list", value: 2, subtitle: "to read", glance: { text: "2 to read" }, add: { id: "browser.readLater.add.v1", field: "url" } });
    expect(d.kind === "list" && d.items.map((i) => i.title)).toEqual(["Page b", "Page a"]);
    expect(d.kind === "list" && d.items[1]?.action).toMatchObject({ id: "browser.readLater.done.v1", icon: "check", input: { id: "a" }, done: "Marked as read", undo: { id: "browser.readLater.add.v1", input: { url: "https://a.example/", title: "Page a" } } });
    expect(JSON.stringify(d)).not.toMatch(/Hidden|p\.example/);
    const shared = JSON.stringify(redactWidgetOutput(d, "private", { surface: "sidebar", presenting: true }));
    expect(shared).not.toMatch(/Page a|a\.example|readLater/);
  });
  it("still takes a link when nothing waits, and copes with nothing or nonsense stored", () => {
    for (const s of [undefined, null, emptyBookmarks(), { folders: "x", items: 3 } as never]) {
      const d = readLaterWidget(s, 9);
      expect(checkWidgetData(d)).toBeNull();
      expect(d).toMatchObject({ kind: "empty", add: { field: "url" } });
    }
  });
  it("stays small with a long list and long titles", () => {
    const d = readLaterWidget(saved(Array.from({ length: 500 }, (_, i) => page(`x${i}`, { title: "t".repeat(300) }))), 9);
    expect(checkWidgetData(d)).toBeNull();
    expect(d.kind === "list" && [d.items.length, d.value]).toEqual([6, 500]);
  });
});

describe("the worker's actions, with the Browser closed", () => {
  it("saves a pasted link with the title it had in history, ticks it off, and Undo puts it back", async () => {
    const h = host({ [KV.history]: [{ url: "https://news.example/", title: "Old", visitedAt: 1, by: "you" }, { url: "https://news.example/", title: "News", visitedAt: 2, by: "you" }] });
    const r = await worker["browser.readLater.add.v1"]({ url: "news.example" }, h);
    expect(r.added).toBe(true);
    const list = async () => { const d = await worker["browser.widget.readLater.v1"]({}, h); return d.kind === "list" ? d.items : []; };
    const [row] = await list();
    expect(row).toMatchObject({ id: r.id, title: "News" });
    expect(await worker["browser.readLater.done.v1"](row?.action?.input, h)).toEqual({ done: true });
    expect(await list()).toEqual([]);
    expect(await worker["browser.readLater.done.v1"](row?.action?.input, h)).toEqual({ done: false });
    await worker["browser.readLater.add.v1"](row?.action?.undo?.input, h);
    expect(await list()).toMatchObject([{ title: "News" }]);
    expect(await worker["browser.readLater.add.v1"]({ url: "https://news.example/" }, h)).toMatchObject({ added: false });
  });
  it("refuses in plain words what is not a web address and a page bookmarked elsewhere", async () => {
    const h = host({ [KV.bookmarks]: saved([page("a", { folder: "w" })]) });
    await expect(worker["browser.readLater.add.v1"]({ url: "buy some milk" }, h)).rejects.toMatchObject({ code: "invalid_input", message: "That is not a web address. Try one such as example.com." });
    await expect(worker["browser.readLater.add.v1"]({ url: "javascript:alert(1)" }, h)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(worker["browser.readLater.add.v1"]({ url: "https://a.example/" }, h)).rejects.toMatchObject({ code: "conflict", message: "That page is already in your bookmarks." });
    await expect(worker["browser.readLater.done.v1"]({}, h)).rejects.toMatchObject({ code: "invalid_input" });
    expect(h.kv.get(KV.bookmarks)).toEqual(saved([page("a", { folder: "w" })]));
  });
});
