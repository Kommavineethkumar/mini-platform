// Omnibox suggestions: open tabs, bookmarks, history, search. One ranked list.
import type { Bookmark, HistoryEntry, SearchEngine, Tab } from "./types";
import { displayUrl, hostOf, parseInput, searchUrl, urlKey } from "./url";

export type SuggestKind = "tab" | "bookmark" | "history" | "url" | "search";
export interface Suggestion {
  kind: SuggestKind;
  title: string;
  url: string;
  /** Right-aligned label: "Open tab", "History", "Bookmark", "Search the web", "Go" */
  label: string;
  /** Secondary text after the title (host, folder, time) */
  sub?: string;
  score: number;
  top?: boolean;
  tabId?: string;
}

export interface SuggestInput {
  tabs: Tab[];
  history: HistoryEntry[];
  bookmarks: Bookmark[];
  engine: SearchEngine;
  now?: number;
  /** current tab id: excluded from "switch to tab" rows */
  currentTab?: string | null;
  /** private browsing: only offer open private tabs from this mode; history is not offered */
  limit?: number;
}

const KIND_BASE: Record<string, number> = { tab: 70, bookmark: 60, history: 40 };

function tokens(q: string) { return q.toLowerCase().split(/\s+/).filter(Boolean); }

/** How well a title/url matches; -1 when not all tokens match. */
export function matchScore(q: string, title: string, url: string): number {
  const toks = tokens(q);
  if (!toks.length) return 0;
  const t = title.toLowerCase();
  const key = urlKey(url);
  const host = hostOf(url).toLowerCase();
  let score = 0;
  for (const tok of toks) {
    const inTitle = t.indexOf(tok);
    const inUrl = key.indexOf(tok);
    if (inTitle < 0 && inUrl < 0) return -1;
    if (host.startsWith(tok)) score += 30;
    else if (host.includes(tok)) score += 14;
    if (inTitle === 0) score += 24;
    else if (inTitle > 0 && /[\s\-_/.:]/.test(t[inTitle - 1]!)) score += 14;
    else if (inTitle > 0) score += 5;
    if (inUrl === 0) score += 12;
    else if (inUrl > 0) score += 4;
  }
  // The whole query as a prefix of the URL is the strongest sign of intent ("tauri v2" -> v2.tauri.app/..).
  const joined = q.trim().toLowerCase();
  if (key.startsWith(joined)) score += 30;
  if (t.startsWith(joined)) score += 15;
  return score;
}

function rel(h: HistoryEntry, now: number): number {
  const days = Math.max(0, (now - h.visitedAt) / 86_400_000);
  return 10 * Math.exp(-days / 7);
}

export function suggest(query: string, inp: SuggestInput): Suggestion[] {
  const q = query.trim();
  const now = inp.now ?? Date.now();
  const limit = inp.limit ?? 6;
  const parsed = parseInput(q, inp.engine);
  if (!q) return [];

  const byKey = new Map<string, Suggestion>();
  const put = (s: Suggestion) => {
    const k = urlKey(s.url);
    const prev = byKey.get(k);
    if (!prev || s.score > prev.score) {
      // keep the better row, but remember that it is also a bookmark/tab
      byKey.set(k, s);
    }
  };

  for (const t of inp.tabs) {
    if (t.sleeping === undefined && !t.url) continue;
    const sc = matchScore(q, t.title, t.url);
    if (sc < 0) continue;
    put({ kind: "tab", title: t.title || displayUrl(t.url), url: t.url, label: t.id === inp.currentTab ? "This tab" : "Open tab", sub: hostOf(t.url), score: KIND_BASE.tab! + sc - (t.id === inp.currentTab ? 20 : 0), tabId: t.id });
  }
  for (const b of inp.bookmarks) {
    const sc = matchScore(q, b.title, b.url);
    if (sc < 0) continue;
    put({ kind: "bookmark", title: b.title, url: b.url, label: "Bookmark", sub: hostOf(b.url), score: KIND_BASE.bookmark! + sc });
  }

  // history: count visits per URL for a frequency bonus, newest entry represents the page
  const visits = new Map<string, { h: HistoryEntry; n: number }>();
  for (let i = inp.history.length - 1; i >= 0; i--) {
    const h = inp.history[i]!;
    const k = urlKey(h.url);
    const v = visits.get(k);
    if (v) v.n++; else visits.set(k, { h, n: 1 });
  }
  for (const { h, n } of visits.values()) {
    const sc = matchScore(q, h.title, h.url);
    if (sc < 0) continue;
    put({ kind: "history", title: h.title || displayUrl(h.url), url: h.url, label: "History", sub: hostOf(h.url), score: KIND_BASE.history! + sc + rel(h, now) + Math.min(8, Math.log2(n + 1) * 3) });
  }

  const rows = [...byKey.values()].sort((a, b) => b.score - a.score || a.title.localeCompare(b.title)).slice(0, limit);
  if (rows[0]) rows[0] = { ...rows[0], top: true, label: rows[0].kind === "tab" ? "Open tab" : "Top hit" };

  // If what was typed is itself a URL, offer "Go to" first unless a known page already is the top hit for it.
  const extra: Suggestion[] = [];
  if (parsed.kind === "url" && !byKey.has(urlKey(parsed.url))) {
    extra.push({ kind: "url", title: displayUrl(parsed.url), url: parsed.url, label: "Go", score: 1000 });
  }
  if (parsed.kind === "search" || parsed.kind === "url") {
    const query = parsed.kind === "search" ? parsed.query : q;
    extra.push({ kind: "search", title: query, url: searchUrl(query, inp.engine), label: "Search the web", score: -1 });
  }
  const go = extra.filter((e) => e.kind === "url");
  const typedKey = parsed.kind === "url" ? urlKey(parsed.url) : "";
  // A known page whose address starts with what was typed beats "Go to <typed>"; otherwise Go comes first.
  const knownFirst = !!rows[0] && !!typedKey && urlKey(rows[0].url).startsWith(typedKey.replace(/\/$/, ""));
  const out = knownFirst ? [rows[0]!, ...go, ...rows.slice(1), ...extra.filter((e) => e.kind === "search")] : [...go, ...rows, ...extra.filter((e) => e.kind === "search")];
  if (out[0] && !out.some((r) => r.top) && out[0].kind === "url") out[0] = { ...out[0], top: true };
  return out;
}

/**
 * Inline completion for ⇥: if the top hit's address starts with what was typed, return the
 * completed address text (host/path); otherwise null.
 */
export function completion(query: string, top: Suggestion | undefined): string | null {
  if (!top || top.kind === "search") return null;
  const q = query.trim().toLowerCase();
  if (!q || /\s/.test(q)) return null;
  const shown = displayUrl(top.url);
  const noScheme = q.replace(/^https?:\/\//, "").replace(/^www\./, "");
  if (shown.toLowerCase().startsWith(noScheme) && shown.length > noScheme.length) return shown;
  return null;
}
