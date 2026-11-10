// Command palette ranking. Pure.
/** `calc` and `quicklink` lead the list; `tab` … `chat` come from other apps (P3, P5, P6) and are never ranked here. */
export type PaletteKind = "calc" | "quicklink" | "action" | "app" | "view" | "setting" | "tab" | "bookmark" | "history" | "chat" | "agent";
export type Scope = "all" | "actions" | "apps" | "views" | "settings";

export interface PaletteItem {
  id: string;
  kind: PaletteKind;
  title: string;
  /** Second line (e.g. the action id or app name). */
  sub?: string;
  keywords?: string[];
  icon?: string;
  /** Opaque payload for the palette (action info, app id, route …). */
  data?: unknown;
}

export const SCOPE_KINDS: Record<Scope, PaletteKind[] | null> = {
  all: null,
  actions: ["action"],
  apps: ["app"],
  views: ["view"],
  settings: ["setting"],
};
export const KIND_ORDER: PaletteKind[] = ["calc", "quicklink", "action", "app", "view", "setting", "tab", "bookmark", "history", "chat", "agent"];
export const KIND_TITLE: Record<PaletteKind, string> = { calc: "Calculator", quicklink: "Quicklinks", action: "Actions", app: "Apps", view: "Views", setting: "Settings", tab: "Open tabs", bookmark: "Bookmarks", history: "History", chat: "Agent chats", agent: "Agent" };
const KIND_BONUS: Record<PaletteKind, number> = { calc: 0, quicklink: 0, action: 3, app: 2, view: 1, setting: 0, tab: 0, bookmark: 0, history: 0, chat: 0, agent: -1 };

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");

/** In-order subsequence match: "tms" matches "Terminal session". Returns a small score or 0. */
function subsequence(q: string, t: string): number {
  let i = 0, gaps = 0, last = -1;
  for (let j = 0; j < t.length && i < q.length; j++) {
    if (t[j] === q[i]) { if (last >= 0 && j - last > 1) gaps++; last = j; i++; }
  }
  return i === q.length ? Math.max(1, 12 - gaps * 2) : 0;
}

/** Score one query token against one string. */
export function tokenScore(token: string, text: string): number {
  const t = norm(text);
  if (!t) return 0;
  if (t === token) return 100;
  if (t.startsWith(token)) return 80;
  if (t.split(/[\s./_\-:]+/).some((w) => w.startsWith(token))) return 62;
  if (t.includes(token)) return 45;
  return subsequence(token, t);
}

/** Total score of an item for a query (every token must match somewhere). 0 = no match. */
export function scoreItem(item: PaletteItem, query: string): number {
  const tokens = norm(query).split(/\s+/).filter(Boolean);
  if (!tokens.length) return 1;
  let total = 0;
  for (const tk of tokens) {
    const title = tokenScore(tk, item.title);
    const sub = item.sub ? Math.round(tokenScore(tk, item.sub) * 0.5) : 0;
    const kw = item.keywords?.length ? Math.round(Math.max(...item.keywords.map((k) => tokenScore(tk, k))) * 0.6) : 0;
    const best = Math.max(title, sub, kw);
    if (!best) return 0;
    total += best;
  }
  return total + KIND_BONUS[item.kind];
}

/**
 * Rank items for a query inside a scope. With an empty query the items keep their given order, grouped by kind
 * (and capped per kind so the list stays short); otherwise the best scores come first, grouped by kind order only
 * through ties.
 */
export function rankItems(items: PaletteItem[], query: string, scope: Scope = "all", perKindCap = 6): PaletteItem[] {
  const kinds = SCOPE_KINDS[scope];
  const pool = kinds ? items.filter((i) => kinds.includes(i.kind)) : items;
  if (!query.trim()) {
    const out: PaletteItem[] = [];
    for (const k of KIND_ORDER) {
      const group = pool.filter((i) => i.kind === k);
      out.push(...(scope === "all" ? group.slice(0, perKindCap) : group));
    }
    return out;
  }
  return pool
    .map((item, idx) => ({ item, s: scoreItem(item, query), idx }))
    .filter((r) => r.s > 0)
    .sort((a, b) => b.s - a.s || KIND_ORDER.indexOf(a.item.kind) - KIND_ORDER.indexOf(b.item.kind) || a.idx - b.idx)
    .map((r) => r.item);
}

/** Group a ranked list into labelled sections while keeping the global order stable inside each group. */
export function groupByKind(items: PaletteItem[]): { kind: PaletteKind; title: string; items: PaletteItem[] }[] {
  const out: { kind: PaletteKind; title: string; items: PaletteItem[] }[] = [];
  for (const k of KIND_ORDER) {
    const g = items.filter((i) => i.kind === k);
    if (g.length) out.push({ kind: k, title: KIND_TITLE[k], items: g });
  }
  return out;
}
