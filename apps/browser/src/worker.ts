// Headless worker: the data-only agent actions. Reads and writes the same storage.kv keys as the UI.
// Private tabs live in a different key and are never read here.
import { addBookmark, addFolder, emptyBookmarks } from "./core/bookmarks";
import { searchHistory } from "./core/history";
import { KV, type BookmarksState, type HistoryEntry, type TabsState } from "./core/types";
import { normalizeWebUrl } from "./core/url";

interface Ctx { cap(capability: string, op: string, args?: Record<string, unknown>): Promise<any>; log?(...a: unknown[]): void }

const get = async <T>(ctx: Ctx, key: string): Promise<T | undefined> => (await ctx.cap("storage.kv", "get", { key }))?.value ?? undefined;
const set = (ctx: Ctx, key: string, value: unknown) => ctx.cap("storage.kv", "set", { key, value });

class InvalidInput extends Error { code = "invalid_input"; }

const id = (p: string) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

export default {
  async "browser.tabs.list.v1"(_input: unknown, ctx: Ctx) {
    const s = await get<TabsState>(ctx, KV.tabs);
    const groups = new Map((s?.groups ?? []).map((g) => [g.id, g.name]));
    const tabs = (s?.tabs ?? []).filter((t) => !t.private).map((t) => ({
      id: t.id, url: t.url, title: t.title, pinned: t.pinned, agent: t.agent,
      group: t.group ? groups.get(t.group) ?? null : null, sleeping: !!t.sleeping,
      active: t.id === s?.activeId, lastActive: t.lastActive,
    }));
    return { tabs };
  },

  async "browser.history.search.v1"(input: { q?: string; limit?: number } | undefined, ctx: Ctx) {
    const limit = Math.min(200, Math.max(1, Math.floor(Number(input?.limit) || 25)));
    const list = (await get<HistoryEntry[]>(ctx, KV.history)) ?? [];
    return { entries: searchHistory(list, String(input?.q ?? ""), limit) };
  },

  async "browser.bookmarks.list.v1"(_input: unknown, ctx: Ctx) {
    const b = (await get<BookmarksState>(ctx, KV.bookmarks)) ?? emptyBookmarks();
    const names = new Map(b.folders.map((f) => [f.id, f.name]));
    return {
      folders: b.folders.map((f) => f.name),
      bookmarks: b.items.map((x) => ({ id: x.id, url: x.url, title: x.title, folder: x.folder ? names.get(x.folder) ?? null : null, addedAt: x.addedAt })),
    };
  },

  async "browser.bookmark.add.v1"(input: { url?: string; title?: string; folder?: string }, ctx: Ctx) {
    const url = typeof input?.url === "string" ? normalizeWebUrl(input.url) : null;
    if (!url) throw new InvalidInput("url must be a web address such as https://example.com.");
    let b = (await get<BookmarksState>(ctx, KV.bookmarks)) ?? emptyBookmarks();
    let folder: string | null = null;
    const fname = typeof input.folder === "string" ? input.folder.trim() : "";
    if (fname) {
      let f = b.folders.find((x) => x.name.toLowerCase() === fname.toLowerCase());
      if (!f) { b = addFolder(b, id("f"), fname); f = b.folders.find((x) => x.name.toLowerCase() === fname.toLowerCase()); }
      folder = f?.id ?? null;
    }
    const before = b.items.length;
    const existing = b.items.find((x) => x.url === url);
    const bid = existing?.id ?? id("b");
    b = addBookmark(b, { id: bid, url, title: String(input.title ?? "").slice(0, 300), folder: fname ? folder : undefined, at: Date.now() });
    await set(ctx, KV.bookmarks, b);
    const final = b.items.find((x) => x.id === bid) ?? b.items.find((x) => x.url === url)!;
    return { id: final.id, created: b.items.length > before };
  },
};
