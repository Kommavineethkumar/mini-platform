// `browser.bookmarks.list.v1`: which bookmarks are asked for, and the same ones as Markdown links by folder. Pure.
// With no input the answer lists every bookmark, as it always has.
import { tabsMarkdown, EXPORT_CHARS_AGENT, EXPORT_CHARS_PERSON } from "./core/tabsMarkdown";
import { withoutTop } from "./core/noteText";
import type { Bookmark, BookmarksState } from "./core/types";

export type BookmarksAsk = { sinceMs?: unknown; folder?: unknown; urls?: unknown; limit?: unknown } | undefined;
const LIMIT_MAX = 5000, URLS_MAX = 200;
const invalid = (message: string) => Object.assign(new Error(message), { code: "invalid_input" });
const given = (v: unknown) => v !== undefined && v !== null && v !== "";

/** `seen`: the bookmarks this caller may see (one made in a private tab is only for the person). */
export function readBookmarks(b: BookmarksState, seen: readonly Bookmark[], input: BookmarksAsk, person: boolean) {
  let items = [...seen];
  if (given(input?.sinceMs)) {
    const since = input?.sinceMs;
    if (typeof since !== "number" || !Number.isFinite(since) || since < 0) throw invalid("sinceMs must be a time in milliseconds, such as 1700000000000.");
    items = items.filter((x) => x.addedAt >= since);
  }
  if (given(input?.folder)) {
    const want = input?.folder;
    if (typeof want !== "string") throw invalid("folder must be the name of a bookmark folder.");
    const ids = new Set(b.folders.filter((f) => f.name.trim().toLowerCase() === want.trim().toLowerCase()).map((f) => f.id));
    if (!ids.size) throw invalid("There is no bookmark folder with that name.");
    items = items.filter((x) => x.folder !== null && ids.has(x.folder));
  }
  if (given(input?.urls)) {
    const urls = input?.urls;
    if (!Array.isArray(urls) || urls.length > URLS_MAX || !urls.every((u) => typeof u === "string" && u.length <= 4000)) throw invalid(`urls must be a list of at most ${URLS_MAX} addresses.`);
    // As they were asked for; one that is not bookmarked is not there.
    const by = new Map(items.map((x) => [x.url, x]));
    items = [...new Set(urls as string[])].flatMap((u) => by.get(u) ?? []);
  }
  if (given(input?.limit)) {
    const n = input?.limit;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > LIMIT_MAX) throw invalid(`limit must be a whole number from 1 to ${LIMIT_MAX}.`);
    // The newest ones, still in the order the person keeps them in.
    const kept = new Set([...items].sort((x, y) => y.addedAt - x.addedAt).slice(0, n));
    items = items.filter((x) => kept.has(x));
  }
  const names = new Map(b.folders.map((f) => [f.id, f.name]));
  const { markdown, cut } = tabsMarkdown(null, { folders: b.folders, items }, { privateBookmarks: true, max: person ? EXPORT_CHARS_PERSON : EXPORT_CHARS_AGENT });
  const list = withoutTop(markdown);
  return {
    folders: b.folders.map((f) => f.name),
    bookmarks: items.map((x) => ({ id: x.id, url: x.url, title: x.title, folder: x.folder ? names.get(x.folder) ?? null : null, addedAt: x.addedAt, ...(x.private ? { private: true } : {}) })),
    count: items.length,
    text: cut ? `${list}\n\n${cut} more ${cut === 1 ? "bookmark is" : "bookmarks are"} not listed here.`.trim() : list,
  };
}
