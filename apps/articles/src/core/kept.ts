// Saved articles and highlights in Notes (`kept.items`, provider side; developer/kept-items.md). Notes lists them beside a note under
// "Your sources" and quotes one into it, with the article's address as where it came from; it stores nothing of what it is told but the
// row a person adds. A row opens here, in the saved copy, at the highlight.
//
// Only the person and the Notes app acting for them are answered (worker.ts `allowedKept`), never an agent run: what a person reads is
// theirs. Listed: the pages they saved, not the copies Articles made by itself, and their highlights. A saved text is never handed over:
// a search answers the one line where the words stand. The posts of followed sites are not listed: the person did not keep them.
import {
  KEPT_LIMITS, keptHasAll, keptInvalid, keptLimit, keptMatchIn, keptPlain, keptQueryWords, keptUtf8Length,
  type KeptAbout, type KeptDetail, type KeptItem, type KeptItemInput, type KeptList, type KeptSection, type KeptSource, type KeptSubject,
} from "@mini/sdk/kept";
import { articleId, type Highlight, type MarkedArticle } from "./highlights";
import type { SavedPage } from "./types";
import { siteOf } from "./url";

export const ARTICLES: KeptSource = { id: "articles", label: "Saved articles", icon: "bookmark", private: true };
export const MARKS: KeptSource = { id: "highlights", label: "Article highlights", icon: "reader", private: true };
/** Words enough to find the passage again, in the 1 KB a row may open with. */
const QUOTE = 300;

/** What the row opens with: Articles' own params, and the address and words that say where it came from. Null when it does not fit. */
function openWith(own: Record<string, string>, url: string, quote = ""): KeptItem["open"] | null {
  const fits = (params: Record<string, string>) => keptUtf8Length(JSON.stringify(params)) <= KEPT_LIMITS.openParamsBytes;
  const one = quote.replace(/\s+/g, " ").trim();
  for (let n = Math.min(one.length, QUOTE); n >= Math.min(one.length, 24) && n > 0; n = Math.floor(n / 2)) {
    const cut = one.slice(0, n), gap = cut.lastIndexOf(" "), words = (n < one.length && gap > 0 ? cut.slice(0, gap) : cut).trim();
    if (fits({ ...own, url, quote: words })) return { view: "main", params: { ...own, url, quote: words } };
  }
  return !quote && fits({ ...own, url }) ? { view: "main", params: { ...own, url } } : null;
}

export function pageRow(p: SavedPage): KeptItem | null {
  const open = openWith({ saved: p.id }, p.url), title = keptPlain(p.title, KEPT_LIMITS.title) || keptPlain(p.site, KEPT_LIMITS.title);
  return open && title ? { id: p.id, source: ARTICLES.id, title, snippet: keptPlain(p.site, KEPT_LIMITS.snippet) || siteOf(p.url), ...(p.savedAt > 0 ? { updatedAt: p.savedAt } : {}), open } : null;
}

const markId = (a: MarkedArticle, h: Highlight): string => `${a.id}-${h.id}`;
export function markRow(a: MarkedArticle, h: Highlight): KeptItem | null {
  const open = openWith({ article: a.id, highlight: h.id }, a.url, h.text), title = keptPlain(h.text, KEPT_LIMITS.title), from = keptPlain(a.title, KEPT_LIMITS.snippet);
  return open && title ? { id: markId(a, h), source: MARKS.id, title, ...(from ? { snippet: from } : {}), ...(h.at > 0 ? { updatedAt: h.at } : {}), open } : null;
}
const marksOf = (a: MarkedArticle, words: readonly string[] = []): KeptItem[] => a.items.flatMap((h) => {
  const row = markRow(a, h);
  if (!row || !keptHasAll(`${h.text} ${h.note ?? ""} ${a.title} ${a.site} ${a.url}`, words)) return [];
  const match = keptMatchIn(`${row.title} ${row.snippet ?? ""}`, words, [{ text: h.text }, { text: h.note ?? "", label: "Your note" }]);
  return [match ? { ...row, match } : row];
});

const CURSOR = /^[1-9][0-9]{0,5}$/;
export interface Asked { source?: string; words: string[]; query: string; limit: number; offset: number }
/** The list call as it was asked, checked. */
export function askedOf(input: unknown): Asked {
  const p = (input && typeof input === "object" ? input : {}) as Record<string, unknown>, none = (v: unknown) => v === undefined || v === null;
  if (!none(p.source) && typeof p.source !== "string") throw keptInvalid("source is the id of one of the sources listed.");
  if (!none(p.query) && typeof p.query !== "string") throw keptInvalid("query is text.");
  if (!none(p.cursor) && (typeof p.cursor !== "string" || !CURSOR.test(p.cursor))) throw keptInvalid("cursor is the nextCursor of an earlier answer.");
  const query = typeof p.query === "string" ? p.query : "";
  return { ...(typeof p.source === "string" && p.source ? { source: p.source } : {}), query, words: keptQueryWords(query), limit: keptLimit(p.limit, KEPT_LIMITS.listItems, KEPT_LIMITS.listDefault), offset: typeof p.cursor === "string" ? Number(p.cursor) : 0 };
}

/** `lines`: with a search, the saved pages whose text has the words, and the line where they stand (core/search.ts). */
export function keptList(asked: Asked, pages: readonly SavedPage[], marked: readonly MarkedArticle[], lines: ReadonlyMap<string, string | undefined> = new Map()): KeptList {
  const saved = pages.filter((p) => !p.auto), wants = (s: KeptSource) => !asked.source || asked.source === s.id;
  const groups: { at: number; rows: KeptItem[] }[] = [];
  if (wants(ARTICLES)) for (const p of saved) {
    const row = pageRow(p), line = keptPlain(lines.get(p.id), KEPT_LIMITS.match);
    const named = keptHasAll(`${p.title} ${p.site} ${p.byline ?? ""} ${p.url}`, asked.words);
    if (row && (named || lines.has(p.id))) groups.push({ at: p.savedAt, rows: [line && !named ? { ...row, match: line } : row] });
  }
  // The highlights of one article stay together, in the order they are read.
  if (wants(MARKS)) for (const a of marked) { const rows = marksOf(a, asked.words); if (rows.length) groups.push({ at: a.changedAt, rows }); }
  const all = groups.sort((a, b) => b.at - a.at).flatMap((g) => g.rows), end = asked.offset + asked.limit, count = marked.reduce((n, a) => n + a.items.length, 0);
  return {
    sources: [...(saved.length ? [{ ...ARTICLES, count: saved.length }] : []), ...(count ? [{ ...MARKS, count }] : [])],
    items: all.slice(asked.offset, end), total: all.length, ...(end < all.length ? { nextCursor: String(end) } : {}),
  };
}

/** About a page: its saved copy, and what the person highlighted in it. */
export function keptAbout(subject: KeptSubject | null, limit: number, pages: readonly SavedPage[], marked: readonly MarkedArticle[]): KeptAbout {
  const id = subject?.kind === "page" ? articleId(subject.url) : null, page = pages.find((p) => p.id === id && !p.auto), a = marked.find((x) => x.id === id);
  const section = (key: string, label: string, items: KeptItem[]): KeptSection[] => (items.length ? [{ id: key, label, total: items.length, items: items.slice(0, limit) }] : []);
  return { sections: id ? [...section("saved", "Saved to read", page ? [pageRow(page)].filter((r) => r !== null) : []), ...section("highlights", "Your highlights", a ? marksOf(a) : [])] : [] };
}

/** One row again; for a highlight its whole words, and the article and the person's note as facts. */
export function keptItem(asked: KeptItemInput | null, pages: readonly SavedPage[], marked: readonly MarkedArticle[]): KeptDetail {
  if (asked?.source === ARTICLES.id) { const page = pages.find((p) => p.id === asked.id && !p.auto); return { item: page ? pageRow(page) : null }; }
  if (asked?.source === MARKS.id) for (const a of marked) for (const h of a.items) {
    if (markId(a, h) !== asked.id) continue;
    const note = keptPlain(h.note, KEPT_LIMITS.factValue), title = keptPlain(a.title, KEPT_LIMITS.factValue);
    return { item: markRow(a, h), text: h.text, facts: [...(title ? [{ label: "Article", value: title }] : []), ...(note ? [{ label: "Your note", value: note }] : [])] };
  }
  return { item: null };
}
