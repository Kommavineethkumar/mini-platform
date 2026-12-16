// Moving day's bookmarks box: the worker imports a Netscape bookmarks file, says what would move first, and can take it back.
import { describe, expect, it } from "vitest";
import worker from "./worker";
import { undoBookmarkImport } from "./core/bookmarkImport";
import { addBookmark, emptyBookmarks, findBookmark } from "./core/bookmarks";
import { KV, type BookmarksState } from "./core/types";

function ctx(initial: Record<string, unknown> = {}) {
  const kv = new Map<string, unknown>(Object.entries(initial));
  return {
    kv,
    cap: async (_capability: string, op: string, args: any) => {
      if (op === "get") return { value: kv.get(args.key) ?? null };
      if (op === "set") { kv.set(args.key, JSON.parse(JSON.stringify(args.value))); return {}; }
      if (op === "compareExchange") {
        const expected = args.expected.present ? args.expected.value : undefined;
        if (JSON.stringify(kv.get(args.key)) !== JSON.stringify(expected)) return { swapped: false };
        kv.set(args.key, structuredClone(args.replacement.value));
        return { swapped: true };
      }
      throw new Error("unexpected op " + op);
    },
  };
}

const FILE = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
  <DT><H3 PERSONAL_TOOLBAR_FOLDER="true">Bookmarks bar</H3>
  <DL><p>
    <DT><A HREF="https://kept.example/" ADD_DATE="1700000000">Kept</A>
    <DT><H3>Recipes</H3>
    <DL><p>
      <DT><A HREF="https://soup.example/">Soup</A>
      <DT><A HREF="javascript:alert(1)">Bad</A>
    </DL><p>
  </DL><p>
  <DT><A HREF="https://mine.example/">Already mine</A>
</DL><p>`;

const mine: BookmarksState = { folders: [{ id: "f0", name: "Work" }], items: [{ id: "b0", url: "https://mine.example/", title: "Mine", folder: "f0", addedAt: 1 }] };
const imp = worker["browser.bookmarks.import.v1"];
const undo = worker["browser.bookmarks.import.undo.v1"];

describe("browser.bookmarks.import.v1", () => {
  it("a dry run says what would move and stores nothing", async () => {
    const c = ctx({ [KV.bookmarks]: mine });
    const r = await imp({ html: FILE, dryRun: true, source: "Chrome" }, c);
    expect(r).toMatchObject({ recognized: true, found: 4, added: 2, duplicates: 1, unsafe: 1, overCap: 0, newFolders: 1, batch: null });
    expect(c.kv.get(KV.bookmarks)).toEqual(mine);
    expect(c.kv.has(KV.bookmarkImports)).toBe(false);
  });

  it("imports new bookmarks, leaves stored ones, and remembers the import by id", async () => {
    const c = ctx({ [KV.bookmarks]: mine });
    const r = await imp({ html: FILE, source: "Chrome<script>" }, c);
    expect(r).toMatchObject({ added: 2, foldersAdded: 1 });
    expect(typeof r.batch).toBe("string");
    const b = c.kv.get(KV.bookmarks) as BookmarksState;
    expect(b.items.map((x) => x.url)).toEqual(["https://mine.example/", "https://kept.example/", "https://soup.example/"]);
    expect(b.folders.map((f) => f.name)).toEqual(["Work", "Recipes"]);
    const batches = c.kv.get(KV.bookmarkImports) as { id: string; source: string; ids: string[]; folderIds: string[] }[];
    expect(batches).toHaveLength(1);
    expect(batches[0]!.source).toBe("Chromescript");
    expect(batches[0]!.ids).toHaveLength(2);
    expect(JSON.stringify(batches)).not.toContain("soup.example");
  });

  it("imports a Chrome Bookmarks file and a Firefox backup the same way", async () => {
    const chrome = JSON.stringify({ roots: { bookmark_bar: { type: "folder", name: "Bookmarks bar", children: [
      { type: "url", name: "Kept", url: "https://kept.example/", date_added: "13370000000000000" },
      { type: "folder", name: "Recipes", children: [{ type: "url", name: "Soup", url: "https://soup.example/" }, { type: "url", name: "Bad", url: "javascript:alert(1)" }] },
      { type: "url", name: "Already mine", url: "https://mine.example/" },
    ] } } });
    const dry = await imp({ html: chrome, dryRun: true, source: "Chrome" }, ctx({ [KV.bookmarks]: mine }));
    expect(dry).toMatchObject({ recognized: true, found: 4, added: 2, duplicates: 1, unsafe: 1, newFolders: 1, batch: null });
    const c = ctx({ [KV.bookmarks]: mine });
    const r = await imp({ html: chrome, source: "Chrome" }, c);
    expect(r).toMatchObject({ added: 2, foldersAdded: 1 });
    expect((c.kv.get(KV.bookmarks) as BookmarksState).items.map((x) => x.url)).toEqual(["https://mine.example/", "https://kept.example/", "https://soup.example/"]);
    const firefox = JSON.stringify({ root: "placesRoot", children: [{ root: "toolbarFolder", type: "text/x-moz-place-container", title: "Bookmarks Toolbar", children: [{ type: "text/x-moz-place", title: "Fox", uri: "https://fox.example/" }] }] });
    expect(await imp({ html: firefox, dryRun: true }, ctx())).toMatchObject({ recognized: true, added: 1 });
  });

  it("says a JSON file that is not a bookmarks file holds no bookmarks", async () => {
    const c = ctx();
    expect(await imp({ html: '{"hello":"world"}' }, c)).toMatchObject({ recognized: false, added: 0, batch: null });
    expect(c.kv.has(KV.bookmarks)).toBe(false);
  });

  it("refuses an empty file and says when a file holds no bookmarks", async () => {
    await expect(imp({ html: "  " }, ctx())).rejects.toMatchObject({ code: "invalid_input" });
    const c = ctx();
    expect(await imp({ html: "<p>hello</p>" }, c)).toMatchObject({ recognized: false, added: 0, batch: null });
    expect(c.kv.has(KV.bookmarks)).toBe(false);
  });

  it("a second import of the same file adds nothing and makes no batch", async () => {
    const c = ctx();
    await imp({ html: FILE }, c);
    const again = await imp({ html: FILE }, c);
    expect(again).toMatchObject({ added: 0, duplicates: 3, batch: null });
    expect((c.kv.get(KV.bookmarkImports) as unknown[]).length).toBe(1);
  });
});

describe("browser.bookmarks.import.undo.v1", () => {
  it("takes back only what the import added, and forgets the batch", async () => {
    const c = ctx({ [KV.bookmarks]: mine });
    const r = await imp({ html: FILE }, c);
    const u = await undo({ batch: r.batch! }, c);
    expect(u).toEqual({ found: true, removed: 2, foldersRemoved: 1 });
    expect(c.kv.get(KV.bookmarks)).toEqual(mine);
    expect(c.kv.get(KV.bookmarkImports)).toEqual([]);
    expect(await undo({ batch: r.batch! }, c)).toEqual({ found: false, removed: 0, foldersRemoved: 0 });
  });

  it("keeps an imported folder the person has since filed their own bookmark in", () => {
    const s: BookmarksState = { folders: [{ id: "f1", name: "Recipes" }], items: [{ id: "i1", url: "https://a.example/", title: "A", folder: "f1", addedAt: 1 }, { id: "own", url: "https://b.example/", title: "B", folder: "f1", addedAt: 2 }] };
    const r = undoBookmarkImport(s, { ids: ["i1"], folderIds: ["f1"] });
    expect(r).toMatchObject({ removed: 1, foldersRemoved: 0 });
    expect(r.state.folders).toEqual(s.folders);
    expect(undoBookmarkImport(r.state, { ids: ["i1"], folderIds: [] }).state).toBe(r.state);
  });

  it("needs a batch id", async () => {
    await expect(undo({}, ctx())).rejects.toMatchObject({ code: "invalid_input" });
  });
});

describe("an import that fails part way", () => {
  /** A context whose writes to one key fail on demand. */
  function flaky(failing: { set?: string; swap?: string }, initial: Record<string, unknown> = {}) {
    const c = ctx(initial);
    const inner = c.cap;
    const cap = async (capability: string, op: string, args: { key: string }) => {
      if (op === "set" && args.key === failing.set) throw new Error("storage full");
      if (op === "compareExchange" && args.key === failing.swap) throw new Error("storage full");
      return inner(capability, op, args);
    };
    return { ...c, cap };
  }

  it("never leaves bookmarks behind that have no undo record", async () => {
    const c = flaky({ set: KV.bookmarkImports }, { [KV.bookmarks]: mine });
    await expect(imp({ html: FILE }, c)).rejects.toThrow("storage full");
    expect(c.kv.get(KV.bookmarks)).toEqual(mine);
  });

  it("drops the undo record when the bookmarks could not be written", async () => {
    const c = flaky({ swap: KV.bookmarks }, { [KV.bookmarks]: mine });
    await expect(imp({ html: FILE }, c)).rejects.toThrow("storage full");
    expect(c.kv.get(KV.bookmarks)).toEqual(mine);
    expect(c.kv.get(KV.bookmarkImports) ?? []).toEqual([]);
  });
});

it("keeps bookmarks with distinct path or query case, but not distinct host case", async () => {
  const c = ctx();
  const html = `<DL>
    <DT><A HREF="https://DOCS.example/Spec?rev=Draft">Draft</A>
    <DT><A HREF="https://docs.example/Spec?rev=Draft">Same bookmark</A>
    <DT><A HREF="https://docs.example/spec?rev=Draft">Other path</A>
    <DT><A HREF="https://docs.example/Spec?rev=draft">Other revision</A>
  </DL>`;
  expect(await imp({ html }, c)).toMatchObject({ added: 3, duplicates: 1 });
  const bookmarks = c.kv.get(KV.bookmarks) as BookmarksState;
  expect(bookmarks.items.map(x => x.title)).toEqual(["Draft", "Other path", "Other revision"]);
  expect(await imp({ html }, c)).toMatchObject({ added: 0, duplicates: 4 });
});

it("adding a bookmark never rewrites a saved URL's name because its path case differs", () => {
  const first = addBookmark(emptyBookmarks(), { id: "one", url: "https://docs.example/Spec", title: "Current spec", at: 1 });
  const second = addBookmark(first, { id: "two", url: "https://docs.example/spec", title: "Older draft", at: 2 });
  expect(findBookmark(second, "https://DOCS.example/Spec")).toMatchObject({ id: "one", title: "Current spec" });
  expect(findBookmark(second, "https://docs.example/spec")).toMatchObject({ id: "two", title: "Older draft" });
});
