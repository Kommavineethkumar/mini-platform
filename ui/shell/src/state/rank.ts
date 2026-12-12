// Command palette ranking. Pure.
/**
 * `calc` and `quicklink` lead the list; `tab` … `bot` come from other apps (P3, P5, P6) and are never ranked here;
 * `verb` rows do something with the typed text (save it as a note, add a task), `agent` asks the agent and `web` searches
 * the web for it (the bar's no-results rows, labs.bar).
 */
export type PaletteKind =
  | "calc" | "quicklink" | "action" | "app" | "view" | "setting"
  | "clipboard" | "tiling" | "sysapp" | "system"
  | "tab" | "bookmark" | "history" | "recent" | "chat" | "note" | "file" | "task" | "recipe" | "bot" | "verb" | "agent" | "web";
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
export const KIND_ORDER: PaletteKind[] = [
  "calc", "quicklink", "action", "app", "view", "setting",
  "clipboard", "tiling", "sysapp", "system",
  "tab", "bookmark", "history", "recent", "chat", "note", "file", "task", "recipe", "bot", "verb", "agent", "web",
];
export const KIND_TITLE: Record<PaletteKind, string> = {
  calc: "Calculator", quicklink: "Quicklinks", action: "Actions", app: "Apps", view: "Views", setting: "Settings",
  clipboard: "Clipboard history", tiling: "Window management", sysapp: "Applications", system: "System commands",
  tab: "Open tabs", bookmark: "Bookmarks", history: "History", recent: "Open in the Editor",
  chat: "Agent chats", note: "Notes", file: "Files", task: "Board tasks", recipe: "Recipes", bot: "Bots", verb: "Quick actions", agent: "Agent", web: "Web",
};
const KIND_BONUS: Record<PaletteKind, number> = {
  calc: 0, quicklink: 0, action: 3, app: 2, view: 1, setting: 0,
  clipboard: 0, tiling: 0, sysapp: 0, system: 0,
  tab: 0, bookmark: 0, history: 0, recent: 0, chat: 0, note: 0, file: 0, task: 0, recipe: 0, bot: 0, verb: -1, agent: -1, web: -1,
};

// ---------------------------------------------------------------- frecency (AK10 counts, this device only)

/** How often each item was used lately, by palette item id (`app:<id>`, `action:<id>`). */
export type UsageCounts = ReadonlyMap<string, number>;
/** The most a habit can add. Below the gap between match tiers (62 → 80 → 100), so it breaks ties and near-ties but never beats a better match. */
export const FRECENCY_MAX = 12;
/** Grows with the logarithm of the count: 1 → 3, 3 → 6, 7 → 9, 15 and up → 12. */
export function frecencyBoost(count: number | undefined): number {
  return count && count > 0 ? Math.min(FRECENCY_MAX, Math.round(3 * Math.log2(1 + count))) : 0;
}

/** The host's usage counters (`api.usage()`) as palette item ids. */
export function usageCounts(info: { apps?: readonly { app: string; opens?: number; actions?: readonly { action: string; count: number }[] }[] } | null | undefined): Map<string, number> {
  const out = new Map<string, number>();
  for (const a of info?.apps ?? []) {
    if (a.opens && a.opens > 0) out.set(`app:${a.app}`, a.opens);
    for (const x of a.actions ?? []) if (x.count > 0) out.set(`action:${x.action}`, x.count);
  }
  return out;
}

/** What the palette shows under "Recent" before anything is typed: the most used items, most used first. */
export function recentItems(items: readonly PaletteItem[], usage: UsageCounts | undefined, limit = 5): PaletteItem[] {
  if (!usage?.size) return [];
  return items
    .map((item, idx) => ({ item, n: usage.get(item.id) ?? 0, idx }))
    .filter((r) => r.n > 0)
    .sort((a, b) => b.n - a.n || a.idx - b.idx)
    .slice(0, limit)
    .map((r) => r.item);
}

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
  if (!t.includes(token)) return subsequence(token, t);
  return t.split(/[\s./_\-:]+/).some((w) => w.startsWith(token)) ? 62 : 45;
}

const queryTokens = (query: string) => norm(query).split(/\s+/).filter(Boolean);

/** Total score of an item for a query (every token must match somewhere). 0 = no match. */
export function scoreItem(item: PaletteItem, query: string, usage?: UsageCounts): number {
  return scoreTokens(item, queryTokens(query), usage);
}

function scoreTokens(item: PaletteItem, tokens: string[], usage?: UsageCounts): number {
  if (!tokens.length) return 1;
  let total = 0;
  for (const tk of tokens) {
    const title = tokenScore(tk, item.title);
    // An exact keyword can contribute at most 60, and a subtitle at most 50.
    if (title >= 60) { total += title; continue; }
    const sub = item.sub ? Math.round(tokenScore(tk, item.sub) * 0.5) : 0;
    let kw = 0;
    if (item.keywords) for (const k of item.keywords) kw = Math.max(kw, tokenScore(tk, k));
    const best = Math.max(title, sub, Math.round(kw * 0.6));
    if (!best) return 0;
    total += best;
  }
  return total + KIND_BONUS[item.kind] + frecencyBoost(usage?.get(item.id));
}

/**
 * Rank items for a query inside a scope. With an empty query the items keep their given order, grouped by kind
 * (and capped per kind so the list stays short); otherwise the best scores come first, grouped by kind order only
 * through ties. `usage` adds the bounded frecency boost, so what a person uses often rises among similar matches.
 */
export function rankItems(items: PaletteItem[], query: string, scope: Scope = "all", perKindCap = 6, usage?: UsageCounts): PaletteItem[] {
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
  const tokens = queryTokens(query);
  const matches = [];
  for (const item of pool) {
    const s = scoreTokens(item, tokens, usage);
    if (s > 0) matches.push({ item, s });
  }
  // The stable sort preserves source order for equal scores within a kind.
  return matches
    .sort((a, b) => b.s - a.s || KIND_ORDER.indexOf(a.item.kind) - KIND_ORDER.indexOf(b.item.kind))
    .map((r) => r.item);
}

/**
 * A shell command or a Mini page (Settings, Library, Requests …) whose title the query spells out is what the person asked
 * for: its section moves first and it leads it, so Enter opens it rather than a fuzzy action match ("Settings" must open
 * Settings, not an agent action that mentions settings; "Revert layout to original", which the layout editor tells people to
 * type, must never run an agent action). An exact title wins at any length; a beginning needs 4+ characters. Exact beats a
 * beginning, a command beats a page, and among pages the shortest title wins ("Settings" before "Settings · Appearance").
 * A command whose title ends with the query as a whole word counts as a beginning ("inbox" leads with "Open inbox"), and
 * so does a command (shell or system) whose title words the query names in any order ("toggle theme"). An app ranks like
 * a page: typing its name opens it ("Vault" opens Vault, not the "Vault status widget" action).
 * Otherwise the groups are returned unchanged.
 */
export function pinCommandTitleMatch<G extends { items: PaletteItem[] }>(groups: G[], query: string): G[] {
  const q = norm(query).trim().replace(/\s+/g, " ");
  if (!q) return groups;
  const command = (i: PaletteItem) => i.id.startsWith("command:") || i.id.startsWith("system:");
  const tokens = q.split(" ");
  const rank = (i: PaletteItem): number => {
    const page = i.id.startsWith("page:");
    // an app named in full ("Vault", "Notes") opens the app, not an action that mentions it
    const app = i.kind === "app" && i.id.startsWith("app:");
    if (!page && !app && !command(i)) return 0;
    const t = norm(i.title).trim().replace(/\s+/g, " ");
    if (t === q) return page || app ? 3 : 4;
    if (q.length >= 4 && t.startsWith(q)) return page || app ? 1 : 2;
    if (app) return 0;
    // a command named by its object ("inbox" for "Open inbox"): frames without a top bar reach it only from here
    if (!page && q.length >= 4 && t.endsWith(` ${q}`)) return 2;
    // a command named in its own words, in any order ("toggle theme" for "Toggle Light / Dark Appearance", whose
    // keywords say "theme"): every word starts a title word or is one of its keywords, and at least one is in the title
    if (!page && tokens.length >= 2 && tokens.every((w) => w.length >= 3)) {
      const words = t.split(/[\s./_\-:]+/).filter(Boolean);
      const keys = new Set((i.keywords ?? []).map((k) => norm(k)));
      const inTitle = (w: string) => words.some((x) => x.startsWith(w));
      if (tokens.some(inTitle) && tokens.every((w) => inTitle(w) || keys.has(w))) return 2;
    }
    return 0;
  };
  let best: { gi: number; hit: PaletteItem; r: number } | null = null;
  groups.forEach((g, gi) => {
    for (const i of g.items) {
      const r = rank(i);
      if (r && (!best || r > best.r || (r === best.r && r === 1 && i.title.length < best.hit.title.length))) best = { gi, hit: i, r };
    }
  });
  if (!best) return groups;
  const { gi, hit } = best as { gi: number; hit: PaletteItem };
  const g = groups[gi]!;
  const lead = { ...g, items: [hit, ...g.items.filter((i) => i !== hit)] };
  return [lead, ...groups.filter((_, j) => j !== gi)];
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
