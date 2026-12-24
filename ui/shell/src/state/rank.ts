// Command palette ranking. Pure.
/**
 * `calc` and `quicklink` lead the list; `tab` … `bot` come from other apps (P3, P5, P6) and are never ranked here;
 * `launch` is a command an app adds or the person made (frame/picker/rows.ts);
 * `verb` rows do something with the typed text (save it as a note, add a task), `agent` asks the agent and `web` searches
 * the web for it (the bar's no-results rows, labs.bar).
 */
export type PaletteKind =
  | "calc" | "quicklink" | "launch" | "action" | "app" | "view" | "setting"
  | "clipboard" | "tiling" | "sysapp" | "system"
  | "tab" | "bookmark" | "history" | "recent" | "chat" | "note" | "file" | "task" | "recipe" | "bot" | "verb" | "agent" | "web"
  | "event" | "document" | "notebook" | "capital" | "session" | "routine";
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
  actions: ["launch", "action"],
  apps: ["app"],
  views: ["view"],
  settings: ["setting"],
};
export const KIND_ORDER: PaletteKind[] = [
  "calc", "quicklink", "launch", "action", "app", "view", "setting",
  "clipboard", "tiling", "sysapp", "system",
  "tab", "bookmark", "history", "recent", "chat", "event", "note", "notebook", "file", "document", "task", "capital", "recipe", "routine", "bot", "session", "verb", "agent", "web",
];
export const KIND_TITLE: Record<PaletteKind, string> = {
  calc: "Calculator", quicklink: "Quicklinks", launch: "Commands", action: "Actions", app: "Apps", view: "Views", setting: "Settings",
  clipboard: "Clipboard history", tiling: "Window management", sysapp: "Applications", system: "System commands",
  tab: "Open tabs", bookmark: "Bookmarks", history: "History", recent: "Open in the Editor",
  chat: "Agent chats", note: "Notes", file: "Files", task: "Board tasks", recipe: "Recipes", bot: "Bots", verb: "Quick actions", agent: "Agent", web: "Web",
  event: "Events", document: "Recent PDFs", notebook: "Moldable pages", capital: "Capital", session: "Terminal sessions", routine: "Routines",
};
const KIND_BONUS: Record<PaletteKind, number> = {
  calc: 0, quicklink: 0, launch: 4, action: 3, app: 2, view: 1, setting: 0,
  clipboard: 0, tiling: 0, sysapp: 0, system: 0,
  tab: 0, bookmark: 0, history: 0, recent: 0, chat: 0, note: 0, file: 0, task: 0, recipe: 0, bot: 0, verb: -1, agent: -1, web: -1,
  event: 0, document: 0, notebook: 0, capital: 0, session: 0, routine: 0,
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

const KIND_RANK: Record<PaletteKind, number> = Object.fromEntries(KIND_ORDER.map((k, i) => [k, i])) as Record<PaletteKind, number>;

// Fast ASCII path avoids expensive NFKD Unicode decomposition + combining mark strip on 99% of strings.
const NON_ASCII = /[\x80-\uffff]/;
const norm = (s: string) => (NON_ASCII.test(s) ? s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "") : s.toLowerCase());

const WORD_SEP = /[\s./_\-:]/;
function isSep(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "." || ch === "/" || ch === "_" || ch === "-" || ch === ":" || WORD_SEP.test(ch);
}

/** 32-bit bitmask of ASCII letters (a-z -> bits 0-25) and digits (0-9 -> bits 26-31 mod 6) for O(1) rejection. */
function asciiMask(s: string): number {
  let mask = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 97 && c <= 122) mask |= 1 << (c - 97);
    else if (c >= 48 && c <= 57) mask |= 1 << (26 + ((c - 48) % 6));
  }
  return mask;
}

/**
 * In-order subsequence match: "tms" matches "Terminal session", "trminal" matches "Terminal". It starts where a word starts, and
 * a longer query may skip letters only a few times: almost any sentence holds the letters of "terminal" in order somewhere.
 * Returns a small score or 0.
 */
function subsequence(q: string, t: string): number {
  const ql = q.length, tl = t.length, first = q.charCodeAt(0);
  const most = ql < 5 ? ql : (ql + 1) >> 1;
  for (let s = 0; s <= tl - ql; s++) {
    if (t.charCodeAt(s) !== first || (s > 0 && !isSep(t[s - 1]))) continue;
    let i = 1, gaps = 0, last = s;
    for (let j = s + 1; j < tl && i < ql; j++) {
      if (t.charCodeAt(j) === q.charCodeAt(i)) { if (j - last > 1) gaps++; last = j; i++; }
    }
    if (i < ql) return 0; // a later start holds no more letters
    if (gaps <= most) return Math.max(1, 12 - gaps * 2);
  }
  return 0;
}

/** Score one normalized query token against an already-normalized string without regex split allocations. */
function tokenScoreNorm(token: string, t: string, tokenHasSep: boolean): number {
  if (!t) return 0;
  if (t === token) return 100;
  if (t.startsWith(token)) return 80;
  let pos = t.indexOf(token);
  if (pos < 0) return subsequence(token, t);
  if (!tokenHasSep) {
    while (pos >= 0) {
      if (pos === 0 || isSep(t[pos - 1])) return 62;
      pos = t.indexOf(token, pos + 1);
    }
  }
  return 45;
}

/** A row's second line is a sentence, so a word counts there only as it is typed, never by its letters scattered over the sentence. */
const subScore = (tk: PreparedToken, sub: string): number => (sub.includes(tk.text) ? Math.round(tokenScoreNorm(tk.text, sub, tk.hasSep) * 0.5) : 0);

/** Score one query token against one string. */
export function tokenScore(token: string, text: string): number {
  return tokenScoreNorm(token, norm(text), WORD_SEP.test(token));
}

/**
 * How well what is typed names a title: 3 is the title itself, 2 its beginning or the beginning of one of its words for every
 * word typed, 1 every word somewhere inside it, 0 not named by it.
 */
export function titleMatch(query: string, title: string): 0 | 1 | 2 | 3 {
  const one = (s: string) => norm(s).trim().replace(/\s+/g, " ");
  const q = one(query), t = one(title);
  if (!q || !t) return 0;
  if (t === q) return 3;
  if (t.startsWith(q)) return 2;
  const worst = Math.min(...prepareTokens(q).map((w) => tokenScoreNorm(w.text, t, w.hasSep)));
  return worst >= 62 ? 2 : worst >= 45 ? 1 : 0;
}

interface NormItem {
  title: string;
  titleClean: string;
  titleMask: number;
  sub: string;
  subMask: number;
  keywords: readonly string[] | undefined;
  kwMasks: readonly number[] | undefined;
  allMask: number;
  titleWords?: string[];
  keywordSet?: Set<string>;
}

const normCache = new WeakMap<PaletteItem, NormItem>();

function normalizedOf(item: PaletteItem): NormItem {
  let cached = normCache.get(item);
  if (!cached) {
    const title = norm(item.title);
    const titleClean = title.trim().replace(/\s+/g, " ");
    const titleMask = asciiMask(title);
    const sub = item.sub ? norm(item.sub) : "";
    const subMask = sub ? asciiMask(sub) : 0;
    let keywords: string[] | undefined;
    let kwMasks: number[] | undefined;
    let kwAll = 0;
    if (item.keywords?.length) {
      keywords = new Array<string>(item.keywords.length);
      kwMasks = new Array<number>(item.keywords.length);
      for (let i = 0; i < item.keywords.length; i++) {
        const kn = norm(item.keywords[i]);
        keywords[i] = kn;
        const m = asciiMask(kn);
        kwMasks[i] = m;
        kwAll |= m;
      }
    }
    cached = { title, titleClean, titleMask, sub, subMask, keywords, kwMasks, allMask: titleMask | subMask | kwAll };
    normCache.set(item, cached);
  }
  return cached;
}

interface PreparedToken {
  text: string;
  mask: number;
  hasSep: boolean;
}

function prepareTokens(query: string): PreparedToken[] {
  const raw = norm(query).split(/\s+/);
  const out: PreparedToken[] = [];
  for (let i = 0; i < raw.length; i++) {
    const text = raw[i];
    if (text) out.push({ text, mask: asciiMask(text), hasSep: WORD_SEP.test(text) });
  }
  return out;
}

/** Total score of an item for a query (every token must match somewhere). 0 = no match. */
export function scoreItem(item: PaletteItem, query: string, usage?: UsageCounts): number {
  return scorePrepared(item, prepareTokens(query), usage);
}

function scorePrepared(item: PaletteItem, tokens: PreparedToken[], usage?: UsageCounts): number {
  if (!tokens.length) return 1;
  const n = normalizedOf(item);
  let total = 0;
  for (let ti = 0; ti < tokens.length; ti++) {
    const tk = tokens[ti];
    const mask = tk.mask;
    if ((n.allMask & mask) !== mask) return 0;
    const title = (n.titleMask & mask) === mask ? tokenScoreNorm(tk.text, n.title, tk.hasSep) : 0;
    // An exact keyword can contribute at most 60, and a subtitle at most 50.
    if (title >= 60) { total += title; continue; }
    const sub = n.sub && (n.subMask & mask) === mask ? subScore(tk, n.sub) : 0;
    let kw = 0;
    if (n.keywords && n.kwMasks) {
      for (let ki = 0; ki < n.keywords.length; ki++) {
        if ((n.kwMasks[ki] & mask) !== mask) continue;
        const s = tokenScoreNorm(tk.text, n.keywords[ki], tk.hasSep);
        if (s > kw) {
          kw = s;
          if (kw === 100) break;
        }
      }
    }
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
  const singleKind = kinds?.length === 1 ? kinds[0] : null;
  if (!query.trim()) {
    // Single O(N) pass into per-kind buckets instead of 23 full array scans.
    const buckets = new Map<PaletteKind, PaletteItem[]>();
    const cap = scope === "all" ? perKindCap : Infinity;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (singleKind !== null ? item.kind !== singleKind : kinds && !kinds.includes(item.kind)) continue;
      let b = buckets.get(item.kind);
      if (!b) {
        b = [];
        buckets.set(item.kind, b);
      }
      if (b.length < cap) b.push(item);
    }
    const out: PaletteItem[] = [];
    for (let i = 0; i < KIND_ORDER.length; i++) {
      const b = buckets.get(KIND_ORDER[i]);
      if (b) for (let j = 0; j < b.length; j++) out.push(b[j]);
    }
    return out;
  }
  const tokens = prepareTokens(query);
  const matches: { item: PaletteItem; s: number; k: number }[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (singleKind !== null ? item.kind !== singleKind : kinds && !kinds.includes(item.kind)) continue;
    const s = scorePrepared(item, tokens, usage);
    if (s > 0) matches.push({ item, s, k: KIND_RANK[item.kind] });
  }
  // The stable sort preserves source order for equal scores within a kind.
  matches.sort((a, b) => b.s - a.s || a.k - b.k);
  const out = new Array<PaletteItem>(matches.length);
  for (let i = 0; i < matches.length; i++) out[i] = matches[i].item;
  return out;
}

/**
 * A shell command or a Mini page (Settings, Library, Requests …) whose title the query spells out is what the person asked
 * for: its section moves first and it leads it, so Enter opens it rather than a fuzzy action match ("Settings" must open
 * Settings, not an agent action that mentions settings; "Revert layout to original", which the layout editor tells people to
 * type, must never run an agent action). An exact title wins at any length; a beginning needs 4+ characters. Exact beats a
 * beginning, a command beats a page, and among pages the shortest title wins ("Settings" before "Settings · Appearance").
 * The beginning of an app's name leads from its second letter ("te" opens Terminal): people start an app this way many times a day.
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
  const multiWordEligible = tokens.length >= 2 && tokens.every((w) => w.length >= 3);
  const tailNeedle = q.length >= 4 ? ` ${q}` : "";
  // a single word that is a keyword of exactly one command ("slow", "lag" for "Record a slow moment") names it
  const oneWord = tokens.length === 1 && q.length >= 3;
  let kwHits = 0;
  // (and no other row has a title word starting with it: "find" belongs to the rows titled "Find …", whatever else lists it)
  if (oneWord) for (const g of groups) for (const i of g.items) {
    const n = normalizedOf(i);
    if (command(i) && n.keywords?.includes(q)) kwHits++;
    else if (` ${n.titleClean}`.includes(` ${q}`)) kwHits += 2;
  }
  const rank = (i: PaletteItem): number => {
    const page = i.id.startsWith("page:");
    // an app named in full ("Vault", "Notes") opens the app, not an action that mentions it
    const app = i.kind === "app" && i.id.startsWith("app:");
    if (!page && !app && !command(i)) return 0;
    const n = normalizedOf(i);
    const t = n.titleClean;
    if (t === q) return page || app ? 3 : 4;
    if (q.length >= (app ? 2 : 4) && t.startsWith(q)) return page || app ? 1 : 2;
    if (app) return 0;
    // a command named by its object ("inbox" for "Open inbox"): frames without a top bar reach it only from here
    if (!page && tailNeedle && t.endsWith(tailNeedle)) return 2;
    // a command named in its own words, in any order ("toggle theme" for "Toggle Light / Dark Appearance", whose
    // keywords say "theme"): every word starts a title word or is one of its keywords, and at least one is in the title
    if (oneWord && kwHits === 1 && command(i) && n.keywords?.includes(q)) return 2;
    if (!page && multiWordEligible) {
      n.titleWords ??= t.split(/[\s./_\-:]+/).filter(Boolean);
      n.keywordSet ??= new Set(n.keywords ?? []);
      const { titleWords: words, keywordSet: keys } = n;
      const inTitle = (w: string) => words.some((x) => x.startsWith(w));
      if (tokens.some(inTitle) && tokens.every((w) => inTitle(w) || keys.has(w))) return 2;
    }
    return 0;
  };
  let best: { gi: number; hit: PaletteItem; r: number } | null = null;
  for (let gi = 0; gi < groups.length; gi++) {
    const g = groups[gi];
    for (let j = 0; j < g.items.length; j++) {
      const i = g.items[j];
      const r = rank(i);
      if (r && (!best || r > best.r || (r === best.r && r === 1 && i.title.length < best.hit.title.length))) best = { gi, hit: i, r };
    }
  }
  if (!best) return groups;
  const { gi, hit } = best;
  const g = groups[gi];
  const lead = { ...g, items: [hit, ...g.items.filter((i) => i !== hit)] };
  return [lead, ...groups.filter((_, j) => j !== gi)];
}

/** Group a ranked list into labelled sections while keeping the global order stable inside each group. */
export function groupByKind(items: PaletteItem[]): { kind: PaletteKind; title: string; items: PaletteItem[] }[] {
  const buckets = new Map<PaletteKind, PaletteItem[]>();
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    let b = buckets.get(item.kind);
    if (!b) {
      b = [];
      buckets.set(item.kind, b);
    }
    b.push(item);
  }
  const out: { kind: PaletteKind; title: string; items: PaletteItem[] }[] = [];
  for (let i = 0; i < KIND_ORDER.length; i++) {
    const k = KIND_ORDER[i];
    const g = buckets.get(k);
    if (g?.length) out.push({ kind: k, title: KIND_TITLE[k], items: g });
  }
  return out;
}
