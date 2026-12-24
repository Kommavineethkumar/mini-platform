// `kept.items` v1, the Browser's side (core/kept.ts, worker.ts `browser.kept.list.v1` / `browser.kept.about.v1`).
// The shapes are asserted here by hand: the shared parsers live in the SDK on the Notes side.
import { afterEach, describe, expect, it, vi } from "vitest";
import { type KeptAbout, type KeptItem, type KeptList, parseKeptAbout, parseKeptList } from "@mini/sdk/kept";
import { checkManifest } from "@mini/sdk/vite";
import manifest from "../manifest.json";
import worker from "./worker";
import { parseAddress } from "./core/kept";
import { KV, type Bookmark, type BookmarksState } from "./core/types";
import type { HighlightStore } from "./core/highlights";

// ---------------------------------------------------------------- fixtures

function must<T>(value: T | null | undefined, what = "value"): T {
  if (value == null) throw new Error(`expected ${what}`);
  return value;
}

const LONG = "Long ".repeat(80);
const bookmarks: BookmarksState = {
  folders: [{ id: "f1", name: "Reading" }, { id: "f2", name: "A folder name that is far too long for a badge" }],
  items: [
    { id: "b1", url: "https://github.com/mini/pull/18", title: "Pull request 18", folder: "f1", addedAt: 100 },
    { id: "b2", url: "https://github.com/mini/issues", title: "Issues", folder: null, addedAt: 300 },
    { id: "b3", url: "https://www.example.com/a?b=1#frag", title: "", folder: "f2", addedAt: 200 },
    { id: "b4", url: "https://docs.example.org/guide", title: LONG, folder: "gone", addedAt: 400 },
    { id: "b5", url: "http://plain.example:8080/x", title: "http://plain.example:8080/x", folder: null, addedAt: 50 },
    // Never listed: not a plain http(s) address, or saved from a private tab.
    { id: "x1", url: "javascript:alert(1)", title: "JS-MARKER", folder: null, addedAt: 900 },
    { id: "x2", url: "data:text/html,<b>x</b>", title: "DATA-MARKER", folder: null, addedAt: 901 },
    { id: "x3", url: "file:///etc/passwd", title: "FILE-MARKER", folder: null, addedAt: 902 },
    { id: "x4", url: "mini://bookmarks", title: "INTERNAL-MARKER", folder: null, addedAt: 903 },
    { id: "x5", url: "https://github.com@evil.example/", title: "USERINFO-MARKER", folder: null, addedAt: 904 },
    { id: "x6", url: "https://secret.example/diary", title: "PRIVATE-MARKER", folder: null, addedAt: 905, private: true },
    { id: "x7", url: `https://huge.example/${"x".repeat(1100)}`, title: "HUGE-MARKER", folder: null, addedAt: 906 },
  ] as Bookmark[],
};
const HIDDEN = ["JS-MARKER", "DATA-MARKER", "FILE-MARKER", "INTERNAL-MARKER", "USERINFO-MARKER", "PRIVATE-MARKER", "HUGE-MARKER", "javascript:", "data:text", "file:", "mini://", "evil.example", "secret.example"];

const part = (block: number, text: string, start = 0) => ({ block, start, end: start + text.length, text });
const highlights: HighlightStore = {
  "https://news.example/story": {
    url: "https://news.example/story", title: "A story", updatedAt: 350,
    items: [
      { id: "h2", color: "blue", parts: [part(3, "Later passage")], at: 2, note: "NOTE-MARKER" },
      { id: "h1", color: "yellow", parts: [part(1, "First passage in\nreading order"), part(2, "and on")], at: 3 },
      { id: "h3", color: "pink", parts: [part(5, "Last one")], at: 1 },
    ],
    from: { url: "https://opener.example/", title: "FROM-MARKER" },
  },
  "https://github.com/mini/pull/18": { url: "https://github.com/mini/pull/18", title: "", updatedAt: 120, items: [{ id: "g1", color: "green", parts: [part(0, "x".repeat(400))], at: 9 }] },
  "javascript:alert(1)": { url: "javascript:alert(1)", title: "JS-HL-MARKER", updatedAt: 999, items: [{ id: "j", color: "green", parts: [part(0, "nope")], at: 1 }] },
};

type Actor = { kind: string; appId?: string };
const NOTES: Actor = { kind: "app", appId: "dev.mini.notes" };

function ctx(opts: { kv?: Record<string, unknown>; labs?: boolean; actor?: Actor; task?: string } = {}) {
  const kv = new Map<string, unknown>(Object.entries(opts.kv ?? { [KV.bookmarks]: bookmarks, [KV.highlights]: highlights }));
  const calls: string[] = [];
  return {
    calls,
    actor: opts.actor ?? NOTES,
    ...(opts.task ? { task: opts.task } : {}),
    settings: { labsGathered: opts.labs === true },
    cap: async (capability: string, op: string, args?: Record<string, unknown>) => {
      const key = typeof args?.key === "string" ? args.key : "";
      calls.push(`${capability}.${op}:${key}`);
      if (capability === "storage.kv" && op === "get") return { value: kv.get(key) ?? null };
      throw new Error(`unexpected ${capability}.${op}`);
    },
  };
}
/** The mix (docs/INTEGRATION.md rule 9): every reply in this file must pass Notes' own boundary, the shared parser,
 *  unchanged: nothing dropped, cut or rewritten. */
function meetsContract<T>(kind: "list" | "about", raw: T): T {
  const json = JSON.parse(JSON.stringify(raw));
  expect(kind === "list" ? parseKeptList(json) : parseKeptAbout(json), `${kind} reply against @mini/sdk/kept`).toEqual(json);
  return raw;
}

const list = async (input: unknown, c = ctx()) => meetsContract("list", await worker["browser.kept.list.v1"](input as never, c));
const about = async (input: unknown, c = ctx()) => meetsContract("about", await worker["browser.kept.about.v1"](input as never, c));
const page = (url: string, c = ctx(), limit?: number) => about({ subject: { kind: "page", url }, ...(limit ? { limit } : {}) }, c);

// ---------------------------------------------------------------- the spec's shapes, checked by hand

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what a reply may not hold
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
function checkItem(item: KeptItem, sources: Set<string>) {
  expect(Object.keys(item).every((k) => ["id", "source", "title", "snippet", "badge", "scope", "updatedAt", "pinned", "open"].includes(k)), JSON.stringify(item)).toBe(true);
  expect(typeof item.id === "string" && item.id.length >= 1 && item.id.length <= 128).toBe(true);
  expect(sources.has(item.source), item.source).toBe(true);
  expect(typeof item.title === "string" && item.title.length >= 1 && item.title.length <= 200 && !CONTROL.test(item.title)).toBe(true);
  if (item.snippet !== undefined) expect(typeof item.snippet === "string" && item.snippet.length <= 300 && !CONTROL.test(item.snippet)).toBe(true);
  if (item.badge !== undefined) expect(typeof item.badge === "string" && item.badge.length <= 24 && !CONTROL.test(item.badge)).toBe(true);
  if (item.updatedAt !== undefined) expect(Number.isFinite(item.updatedAt)).toBe(true);
  expect(item.open.view).toBe("main");
  // A highlight row opens at its passage; a bookmark opens the page.
  expect(Object.keys(item.open.params ?? {})).toEqual(item.source === "highlights" ? ["url", "quote"] : ["url"]);
  expect(new TextEncoder().encode(JSON.stringify(item.open.params)).length).toBeLessThanOrEqual(1024);
  expect(item.open.params?.url).toMatch(/^https?:\/\//);
  expect(parseAddress(item.open.params?.url)).not.toBeNull();
}
function checkList(out: KeptList) {
  expect(Object.keys(out).every((k) => ["sources", "items", "total", "nextCursor"].includes(k))).toBe(true);
  for (const s of out.sources) {
    expect(s.id).toMatch(/^[a-z0-9-]{1,32}$/);
    expect(s.label.length).toBeLessThanOrEqual(40);
    expect(Number.isInteger(s.count)).toBe(true);
  }
  const ids = new Set<string>(out.sources.map((s) => s.id));
  for (const item of out.items) checkItem(item, ids);
  if (out.nextCursor !== undefined) expect(typeof out.nextCursor).toBe("string");
}
function checkAbout(out: KeptAbout) {
  expect(Object.keys(out)).toEqual(["sections"]);
  for (const s of out.sections) {
    expect(s.items.length).toBeGreaterThan(0);
    expect(s.total).toBeGreaterThanOrEqual(s.items.length);
    for (const item of s.items) checkItem(item, new Set(["bookmarks", "highlights"]));
  }
}

afterEach(() => { vi.unstubAllGlobals(); });

// ---------------------------------------------------------------- list

describe("browser.kept.list.v1", () => {
  it("lists pages waiting on Read later for the person and Notes only, never a read one and never the saved words", async () => {
    const later = { v: 1, items: [
      { id: "l1", url: "https://tides.example/story", title: "Tides", addedAt: 900, copyAt: 5, place: { block: 1, into: 0, done: 0.5 } },
      { id: "l2", url: "https://done.example/", title: "DONE-MARKER", addedAt: 901, readAt: 902 },
      { id: "l3", url: "javascript:alert(1)", title: "JS-MARKER", addedAt: 903 },
    ] };
    const kv = { [KV.bookmarks]: bookmarks, [KV.readLater]: later };
    const c = ctx({ kv });
    const out = await list({ source: "later" }, c);
    expect(out.sources).toContainEqual({ id: "later", label: "Read later", icon: "book", count: 1 });
    expect(out.items).toEqual([{ id: "l1", source: "later", title: "Tides", snippet: "tides.example", updatedAt: 900, open: { view: "main", params: { url: "https://tides.example/story" } } }]);
    expect(c.calls.join()).not.toContain("readLater.copy");
    expect((await list({ query: "tides" }, ctx({ kv, actor: { kind: "user" } }))).items).toHaveLength(1);
    for (const who of [{ actor: { kind: "agent" } }, { actor: { kind: "app", appId: "dev.other.app" } }, { task: "run_1" }]) {
      const hidden = ctx({ kv, ...who });
      expect((await list({}, hidden)).sources.map((x) => x.id)).toEqual(["bookmarks"]);
      expect(hidden.calls.join()).not.toContain(KV.readLater);
    }
  });

  it("lists bookmarks as rows, newest first, in the spec's shape and limits", async () => {
    const out = await list({});
    checkList(out);
    expect(out.sources).toEqual([{ id: "bookmarks", label: "Bookmarks", icon: "bookmark", count: 5 }]);
    expect(out.items.map((i) => i.id)).toEqual(["b4", "b2", "b3", "b1", "b5"]);
    expect(out.total).toBe(5);
    expect(out.nextCursor).toBeUndefined();
    expect(out.items.find((i) => i.id === "b1")).toEqual({
      id: "b1", source: "bookmarks", title: "Pull request 18", snippet: "github.com", badge: "Reading", updatedAt: 100,
      open: { view: "main", params: { url: "https://github.com/mini/pull/18" } },
    });
    // No title: the host, as the Bookmarks page shows it (no www.); a long folder name is cut; a missing folder is no badge.
    expect(out.items.find((i) => i.id === "b3")).toMatchObject({ title: "example.com", snippet: "example.com", badge: "A folder name that is f…", open: { params: { url: "https://www.example.com/a?b=1#frag" } } });
    expect(out.items.find((i) => i.id === "b4")?.title).toHaveLength(200);
    expect(must(out.items.find((i) => i.id === "b4"), "b4").badge).toBeUndefined();
    // Named by its own address (a bookmark saved without a name): the host and port instead.
    expect(out.items.find((i) => i.id === "b5")).toMatchObject({ title: "plain.example:8080", snippet: "plain.example:8080" });
  });

  it("never lists an address that is not plain http(s), a private tab's bookmark, or one too long to open", async () => {
    const out = JSON.stringify(await list({ limit: 100 }, ctx({ labs: true, actor: { kind: "user" } })));
    for (const marker of HIDDEN) expect(out, marker).not.toContain(marker);
    expect(out).not.toContain("JS-HL-MARKER");
  });

  it("matches plain words in any case over title and address", async () => {
    expect((await list({ query: "GITHUB" })).items.map((i) => i.id)).toEqual(["b2", "b1"]);
    expect((await list({ query: "pull   github" })).items.map((i) => i.id)).toEqual(["b1"]);
    expect((await list({ query: "mini/issues" })).items.map((i) => i.id)).toEqual(["b2"]);
    expect((await list({ query: "8080" })).items.map((i) => i.id)).toEqual(["b5"]);
    expect((await list({ query: "reading" })).items).toEqual([]); // a folder name is not searched
    const none = await list({ query: "javascript" });
    expect(none).toMatchObject({ items: [], total: 0 });
    expect(none.sources).toHaveLength(1);
    expect((await list({ query: ".*" })).items).toEqual([]); // words, not patterns
  });

  it("filters by source and still lists every source", async () => {
    const c = () => ctx({ labs: true });
    const hl = await list({ source: "highlights" }, c());
    checkList(hl);
    expect(hl.sources.map((s) => s.id)).toEqual(["bookmarks", "highlights"]);
    expect(hl.items.every((i) => i.source === "highlights")).toBe(true);
    const bm = await list({ source: "bookmarks" }, c());
    expect(bm.items.every((i) => i.source === "bookmarks")).toBe(true);
    expect(bm.total).toBe(5);
    expect(await list({ source: "history" }, c())).toMatchObject({ items: [], total: 0 });
  });

  it("pages with limit and an opaque cursor until the end", async () => {
    const c = ctx({ labs: true });
    const all = await list({}, c);
    const seen: string[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const out = await list({ limit: 2, ...(cursor ? { cursor } : {}) }, c);
      checkList(out);
      expect(out.total).toBe(all.total);
      expect(out.items.length).toBeLessThanOrEqual(2);
      seen.push(...out.items.map((i) => i.id));
      cursor = out.nextCursor;
      pages++;
    } while (cursor && pages < 10);
    expect(seen).toEqual(all.items.map((i) => i.id));
    expect(pages).toBe(Math.ceil(must(all.total, "a total") / 2));
  });

  it("defaults to 50 rows and refuses bad input in the Browser's words", async () => {
    const many: BookmarksState = { folders: [], items: Array.from({ length: 120 }, (_, i) => ({ id: `m${i}`, url: `https://m.example/${i}`, title: `M ${i}`, folder: null, addedAt: i })) };
    const c = ctx({ kv: { [KV.bookmarks]: many } });
    const first = await list({}, c);
    expect(first.items).toHaveLength(50);
    expect(first.items[0]?.id).toBe("m119");
    expect((await list({ limit: 100 }, c)).items).toHaveLength(100);
    for (const bad of [{ limit: 0 }, { limit: 101 }, { limit: 1.5 }, { limit: "5" }, { cursor: "50" }, { cursor: 3 }, { source: 4 }, { query: ["a"] }]) {
      await expect(list(bad, c), JSON.stringify(bad)).rejects.toMatchObject({ code: "invalid_input" });
    }
    expect(await list({ unknownField: true, source: null, query: null }, c)).toMatchObject({ total: 120 });
  });

  it("is empty, not an error, with nothing stored", async () => {
    expect(await list({}, ctx({ kv: {} }))).toEqual({ sources: [{ id: "bookmarks", label: "Bookmarks", icon: "bookmark", count: 0 }], items: [], total: 0 });
    expect(await list({}, ctx({ kv: { [KV.bookmarks]: "garbage" } }))).toMatchObject({ items: [] });
  });
});

describe("highlights (Labs: Gathered highlights)", () => {
  it("are listed only with the setting on, one row per page", async () => {
    const off = await list({}, ctx({ labs: false }));
    expect(off.sources.map((s) => s.id)).toEqual(["bookmarks"]);
    expect(JSON.stringify(off)).not.toContain("passage");
    const on = await list({}, ctx({ labs: true }));
    checkList(on);
    expect(on.sources[1]).toEqual({ id: "highlights", label: "Highlights", icon: "reader", count: 2 });
    const story = must(on.items.find((i) => i.source === "highlights" && i.title === "A story"), "the story row");
    expect(story).toMatchObject({ snippet: "First passage in reading order and on", badge: "3 highlights", updatedAt: 350, open: { view: "main", params: { url: "https://news.example/story", quote: "First passage in reading order and on" } } });
    const pr = must(on.items.find((i) => i.source === "highlights" && i.open.params?.url === "https://github.com/mini/pull/18"), "the pull request row");
    expect(pr).toMatchObject({ title: "github.com", badge: "1 highlight" });
    expect(pr.snippet).toHaveLength(300);
    expect(on.items.map((i) => i.id)).toEqual(["b4", story.id, "b2", "b3", pr.id, "b1", "b5"]);
    // The reader's own thought and where the page came from never leave.
    expect(JSON.stringify(on)).not.toMatch(/NOTE-MARKER|FROM-MARKER|opener\.example/);
  });

  it("with the setting on but none kept, there is no Highlights source", async () => {
    const out = await list({}, ctx({ labs: true, kv: { [KV.bookmarks]: bookmarks, [KV.highlights]: {} } }));
    expect(out.sources.map((s) => s.id)).toEqual(["bookmarks"]);
  });

  it("keep a stable id per page", async () => {
    const a = await list({ source: "highlights" }, ctx({ labs: true }));
    const b = await list({ source: "highlights" }, ctx({ labs: true }));
    expect(a.items.map((i) => i.id)).toEqual(b.items.map((i) => i.id));
    expect(new Set(a.items.map((i) => i.id)).size).toBe(a.items.length);
  });
});

// ---------------------------------------------------------------- about

describe("browser.kept.about.v1", () => {
  it("answers the page's bookmark, others from the site and its highlights", async () => {
    const out = await page("HTTPS://GitHub.com:443/mini/pull/18/#files", ctx({ labs: true }));
    checkAbout(out);
    expect(out.sections.map((s) => [s.id, s.label, s.total, s.items.map((i) => i.id)])).toEqual([
      ["bookmark", "Bookmark", 1, ["b1"]],
      ["site-bookmarks", "Bookmarks from this site", 1, ["b2"]],
      ["highlights", "Highlights on this page", 1, [expect.stringMatching(/^hl-/)]],
    ]);
    expect(out.sections[2]?.items[0]?.title).toHaveLength(200);
  });

  it("lists each highlight on the page in reading order, without the reader's notes", async () => {
    const out = await page("https://news.example/story?utm_source=feed", ctx({ labs: true }));
    checkAbout(out);
    const hl = must(out.sections.find((s) => s.id === "highlights"), "the highlights section");
    expect(hl.items.map((i) => i.title)).toEqual(["First passage in reading order and on", "Later passage", "Last one"]);
    expect(hl.items.every((i) => i.snippet === "A story" && i.open.params?.url === "https://news.example/story")).toBe(true);
    expect(JSON.stringify(out)).not.toContain("NOTE-MARKER");
    expect((await page("https://news.example/story", ctx({ labs: false }))).sections).toEqual([]);
  });

  it("caps the site's bookmarks at 5 with the true total", async () => {
    const site: BookmarksState = { folders: [], items: Array.from({ length: 9 }, (_, i) => ({ id: `s${i}`, url: `https://site.example/p${i}`, title: `P${i}`, folder: null, addedAt: i })) };
    const out = await page("https://site.example/elsewhere", ctx({ kv: { [KV.bookmarks]: site } }));
    expect(out.sections).toHaveLength(1);
    expect(out.sections[0]).toMatchObject({ id: "site-bookmarks", total: 9 });
    expect(out.sections[0]?.items.map((i) => i.id)).toEqual(["s8", "s7", "s6", "s5", "s4"]);
    expect((await page("https://site.example/elsewhere", ctx({ kv: { [KV.bookmarks]: site } }), 2)).sections[0]?.items).toHaveLength(2);
    // The page's own bookmark is not also counted among the site's.
    const own = await page("https://site.example/p3", ctx({ kv: { [KV.bookmarks]: site } }));
    expect(own.sections.map((s) => [s.id, s.total])).toEqual([["bookmark", 1], ["site-bookmarks", 8]]);
  });

  it("tells pages apart by query only when both have one", async () => {
    const yt: BookmarksState = { folders: [], items: [
      { id: "a", url: "https://y.example/watch?v=a", title: "A", folder: null, addedAt: 2 },
      { id: "n", url: "https://y.example/watch", title: "No query", folder: null, addedAt: 1 },
    ] };
    const c = () => ctx({ kv: { [KV.bookmarks]: yt } });
    const ids = async (url: string) => (await page(url, c())).sections.find((s) => s.id === "bookmark")?.items.map((i) => i.id) ?? [];
    expect(await ids("https://y.example/watch?v=a&utm_campaign=x")).toEqual(["a", "n"]);
    expect(await ids("https://y.example/watch?v=b")).toEqual(["n"]);
    expect(await ids("https://y.example/watch")).toEqual(["a", "n"]);
  });

  it("never matches a look-alike host, an address in a query, or user info", async () => {
    const hostile: BookmarksState = { folders: [], items: [
      { id: "h1", url: "https://github.com.evil.example/x", title: "LOOKALIKE-1", folder: null, addedAt: 1 },
      { id: "h2", url: "https://evil.example/?u=https://github.com/x", title: "LOOKALIKE-2", folder: null, addedAt: 2 },
      { id: "h3", url: "https://github.com@evil.example/", title: "LOOKALIKE-3", folder: null, addedAt: 3 },
      { id: "h4", url: "https://evilgithub.com/x", title: "LOOKALIKE-4", folder: null, addedAt: 4 },
      { id: "h5", url: "http://github.com/x", title: "OTHER-SCHEME", folder: null, addedAt: 5 },
    ] };
    const c = () => ctx({ kv: { [KV.bookmarks]: hostile } });
    expect(await page("https://github.com/x", c())).toEqual({ sections: [] });
    // Asked about the hostile page itself: only that page and its own site, never github.com's.
    const evil = await page("https://evil.example/?u=https://github.com/x", c());
    expect(evil.sections.map((s) => [s.id, s.items.map((i) => i.id)])).toEqual([["bookmark", ["h2"]]]);
    // A subject with user info is not a page this answers about.
    expect(await page("https://github.com@evil.example/", c())).toEqual({ sections: [] });
    expect(await page("https://github.com.evil.example/x", c())).toMatchObject({ sections: [{ id: "bookmark", items: [{ id: "h1" }] }] });
  });

  it("answers no sections for other subjects and for addresses that are not web pages", async () => {
    for (const subject of [{ kind: "chat", chatId: "c1" }, { kind: "document", path: "/a.md" }, { kind: "page" }, { kind: "page", url: "javascript:alert(1)" }, { kind: "page", url: "mini://bookmarks" }, { kind: "page", url: 7 }, { kind: "spaceship" }]) {
      expect(await about({ subject }), JSON.stringify(subject)).toEqual({ sections: [] });
    }
    for (const bad of [{}, { subject: "https://github.com" }, { subject: { kind: "page", url: "https://github.com" }, limit: 51 }, { subject: { kind: "page" }, limit: 0 }]) {
      await expect(about(bad), JSON.stringify(bad)).rejects.toMatchObject({ code: "invalid_input" });
    }
  });
});

// ---------------------------------------------------------------- safety

describe("kept.items is read-only and asks nothing", () => {
  it("only reads the bookmarks and the Read later list (and the highlights when they may be shown): no write, no request, no other capability", async () => {
    const off = ctx();
    await list({ query: "x" }, off);
    await page("https://github.com/mini/pull/18", off);
    expect(new Set(off.calls)).toEqual(new Set([`storage.kv.get:${KV.bookmarks}`, `storage.kv.get:${KV.readLater}`]));
    const on = ctx({ labs: true });
    await list({}, on);
    await page("https://github.com/mini/pull/18", on);
    expect(new Set(on.calls)).toEqual(new Set([`storage.kv.get:${KV.bookmarks}`, `storage.kv.get:${KV.readLater}`, `storage.kv.get:${KV.highlights}`]));
    // ctx.cap throws on anything else (set, compareExchange, actions.invoke/ask, notify…), so reaching here means none was made.
  });

  it("are declared like browser.bookmarks.list.v1: worker, sideEffect none, nothing that asks", () => {
    const m = manifest as { actions: { id: string }[]; provides?: unknown };
    const by = (id: string) => m.actions.find((a) => a.id === id);
    const base = by("browser.bookmarks.list.v1");
    for (const id of ["browser.kept.list.v1", "browser.kept.about.v1", "browser.kept.item.v1"]) {
      expect(by(id), id).toMatchObject({ sideEffect: "none", handler: "worker" });
      expect(Object.keys(must(by(id), id)).sort()).toEqual(Object.keys(must(base, "the bookmarks list")).sort());
      expect(Object.keys(worker)).toContain(id);
    }
    expect(m.provides).toContainEqual({ id: "kept.items", version: "1.2.0", features: ["list", "about", "item"] });
    expect(m.actions.slice(-3).map((a) => a.id)).toEqual(["browser.kept.list.v1", "browser.kept.about.v1", "browser.kept.item.v1"]);
    expect(checkManifest(m)).toEqual([]);
  });

  it("works without the URL global (the worker runs in QuickJS) and answers the same", async () => {
    const withUrl = [await list({ limit: 100 }, ctx({ labs: true })), await page("https://github.com/mini/pull/18", ctx({ labs: true }))];
    vi.stubGlobal("URL", undefined);
    expect((globalThis as { URL?: unknown }).URL).toBeUndefined();
    const without = [await list({ limit: 100 }, ctx({ labs: true })), await page("https://github.com/mini/pull/18", ctx({ labs: true }))];
    expect(without).toEqual(withUrl);
  });
});

describe("a caller gets nothing through kept.items that browser.bookmarks.list.v1 would not give it", () => {
  const callers: { name: string; actor: Actor; task?: string; highlights: boolean }[] = [
    { name: "the person", actor: { kind: "user" }, highlights: true },
    { name: "Notes", actor: NOTES, highlights: true },
    { name: "Notes inside an agent run", actor: NOTES, task: "run-1", highlights: false },
    { name: "another app", actor: { kind: "app", appId: "dev.example.other" }, highlights: false },
    { name: "an agent run", actor: { kind: "agent", appId: "dev.mini.agent" }, task: "run-2", highlights: false },
    { name: "a guest agent", actor: { kind: "external" }, highlights: false },
    { name: "the host", actor: { kind: "system" }, highlights: false },
  ];
  it.each(callers)("$name", async ({ actor, task, highlights: mayHighlights }) => {
    const c = () => ctx({ labs: true, actor, ...(task ? { task } : {}) });
    const given = await worker["browser.bookmarks.list.v1"]({}, c());
    const byId = new Map(given.bookmarks.map((b) => [b.id, b]));
    const out = await list({ limit: 100 }, c());
    const aboutOut = await page("https://github.com/mini/pull/18", c());
    const rows = [...out.items, ...aboutOut.sections.flatMap((s) => s.items)];
    for (const row of rows) {
      if (row.source === "bookmarks") {
        const b = byId.get(row.id);
        expect(b, row.id).toBeDefined();
        expect(row.open.params?.url).toBe(b?.url);
        if (row.badge) expect(b?.folder?.startsWith(row.badge.replace(/…$/, ""))).toBe(true);
        expect(row.updatedAt).toBe(b?.addedAt);
      } else {
        expect(row.source).toBe("highlights");
        expect(mayHighlights).toBe(true);
      }
    }
    expect(out.sources.some((s) => s.id === "highlights")).toBe(mayHighlights);
    expect(aboutOut.sections.some((s) => s.id === "highlights")).toBe(mayHighlights);
  });

  it("does not read the highlights at all for a caller that may not see them", async () => {
    const c = ctx({ labs: true, actor: { kind: "agent" }, task: "run-3" });
    await list({}, c);
    await page("https://news.example/story", c);
    expect(c.calls).not.toContain(`storage.kv.get:${KV.highlights}`);
  });
});

describe("browser.bookmarks.list.v1 and a bookmark made in a private tab", () => {
  const listed = async (actor: Actor, task?: string) => (await worker["browser.bookmarks.list.v1"]({}, ctx({ actor, ...(task ? { task } : {}) }))).bookmarks.map((b) => b.id);
  it("is listed to the person and to the Browser itself", async () => {
    expect(await listed({ kind: "user" })).toContain("x6");
    expect(await listed({ kind: "app", appId: "dev.mini.browser" })).toContain("x6");
  });
  it("is marked private there, so what lists it never hands it on; the others carry no mark", async () => {
    const { bookmarks } = await worker["browser.bookmarks.list.v1"]({}, ctx({ actor: { kind: "user" } }));
    expect(bookmarks.filter((b) => "private" in b)).toEqual([expect.objectContaining({ id: "x6", private: true })]);
  });
  it("is never listed to an agent run, a guest agent, another app (Notes too), Mini's background calls or the person inside a run", async () => {
    for (const [actor, task] of [[{ kind: "agent", appId: "dev.mini.agent" }, "run-1"], [{ kind: "external" }], [NOTES], [{ kind: "app", appId: "dev.example.other" }], [{ kind: "system" }], [{ kind: "user" }, "run-2"]] as [Actor, string?][]) {
      const ids = await listed(actor, task);
      expect(ids, JSON.stringify(actor)).not.toContain("x6");
      expect(ids).toContain("b1"); // the other bookmarks are listed as before
    }
  });
});
