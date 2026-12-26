// Command palette ranking. Pure.
import type { ActionInfo } from "@mini/types";
import { backstageOf, type Backstage } from "./backstage";
import { OTHER_WORDS } from "./otherWords";
import { fold as norm, meantWord, variantsOf, wordsIn } from "./words";
/**
 * `calc` and `quicklink` lead the list; `tab` … `bot` come from other apps (P3, P5, P6) and are never ranked here;
 * `launch` is a command an app adds or the person made (frame/picker/rows.ts);
 * `shared` is an item of the team's, whichever app has it (state/teamFind.ts);
 * `thing` is one of an app's own things, found by the app (frame/picker/appThings.ts), and `typed` a command or an app's search
 * that takes whatever is typed (frame/picker/typedRows.ts);
 * `verb` rows do something with the typed text (save it as a note, add a task), `agent` asks the agent and `web` searches
 * the web for it (the bar's no-results rows, labs.bar).
 */
export type PaletteKind =
  | "calc" | "quicklink" | "launch" | "action" | "app" | "view" | "setting"
  | "clipboard" | "tiling" | "sysapp" | "system"
  | "tab" | "bookmark" | "history" | "recent" | "chat" | "note" | "file" | "task" | "recipe" | "bot" | "verb" | "agent" | "web"
  | "event" | "document" | "notebook" | "capital" | "session" | "routine" | "folder" | "shared" | "live" | "teampage" | "thing" | "typed";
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
  "tab", "bookmark", "teampage", "history", "recent", "chat", "event", "live", "note", "notebook", "folder", "file", "document", "task", "shared", "capital", "recipe", "routine", "bot", "session", "thing", "typed", "verb", "agent", "web",
];
export const KIND_TITLE: Record<PaletteKind, string> = {
  calc: "Calculator", quicklink: "Quicklinks", launch: "Commands", action: "Actions", app: "Apps", view: "Views", setting: "Settings",
  clipboard: "Clipboard history", tiling: "Window management", sysapp: "Applications", system: "System commands",
  tab: "Open tabs", bookmark: "Bookmarks", teampage: "Team pages", history: "History", recent: "Open in the Editor",
  chat: "Agent chats", note: "Notes", file: "Files", task: "Board tasks", recipe: "Recipes", bot: "Bots", verb: "Quick actions", agent: "Agent", web: "Web",
  event: "Events", document: "Recent PDFs", notebook: "Moldable pages", capital: "Capital", session: "Terminal sessions", routine: "Routines", folder: "Folders",
  shared: "With your team", live: "Creative sessions", thing: "In your apps", typed: "With what you typed",
};
const KIND_BONUS: Record<PaletteKind, number> = {
  calc: 0, quicklink: 0, launch: 4, action: 3, app: 2, view: 1, setting: 0,
  clipboard: 0, tiling: 0, sysapp: 0, system: 0,
  tab: 0, bookmark: 0, teampage: 0, history: 0, recent: 0, chat: 0, note: 0, file: 0, task: 0, recipe: 0, bot: 0, verb: -1, agent: -1, web: -1,
  event: 0, document: 0, notebook: 0, capital: 0, session: 0, routine: 0, folder: 0, shared: 0, thing: 0, live: 0, typed: -1,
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

const WORD_SEP = /[\s./_\-:]/;
function isSep(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "." || ch === "/" || ch === "_" || ch === "-" || ch === ":" || WORD_SEP.test(ch);
}

/** 32-bit bitmask of ASCII letters (a-z -> bits 0-25) and digits (0-9 -> bits 26-31 mod 6) for O(1) rejection. */
export function asciiMask(s: string): number {
  let mask = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 97 && c <= 122) mask |= 1 << (c - 97);
    else if (c >= 48 && c <= 57) mask |= 1 << (26 + ((c - 48) % 6));
  }
  return mask;
}

// How well a name (a title, a keyword) holds a typed word. An exact word beats a beginning, and so on down.
const EXACT = 100, START = 80, WORD = 62, JOINED = 58, INSIDE = 45;
/** Two letters are inside half the titles there are. */
const INSIDE_SHORT = 12;
/** Initials ("gtw" for "Go to workspace"): of the title from its start, of words in a row further on, and with words left out or letters between. */
const INITIALS = 28, INITIALS_LATER = 22, INITIALS_LOOSE = 14;
/** A word of a description, near its start and deep in it. */
const PROSE = 14, PROSE_DEEP = 8, PROSE_NEAR = 100;
/** A word that is only a part of an id. */
const ID_PART = 10;

const PARTS = /[^a-z0-9]+/;
const partsOf = (t: string): string[] => t.split(PARTS).filter(Boolean);

const ARTICLES: ReadonlySet<string> = new Set(["a", "an", "the", "my"]);
/** `token` runs over two words or more of a name as if nothing stood between them: "todo" for "To-do", "fullscreen" for "Full
 *  screen", "createnote" for "Create a note". */
function joinedStart(token: string, words: readonly string[]): boolean {
  return runsOver(token, words) || (words.some((w) => ARTICLES.has(w)) && runsOver(token, words.filter((w) => !ARTICLES.has(w))));
}
function runsOver(token: string, words: readonly string[]): boolean {
  for (let from = 0; from + 1 < words.length; from++) {
    let at = 0, w = from;
    while (w < words.length && token.startsWith(words[w], at)) { at += words[w].length; w++; if (at === token.length) return true; }
    if (w > from && w < words.length && words[w].startsWith(token.slice(at))) return true;
  }
  return false;
}

/**
 * A short abbreviation of a title: the first letters of words in a row ("nn", "gtw"), or a few consonants of it in order ("tms"
 * for "Terminal session"). Letters with a vowel among them make a word, so they count only when every one starts a word in a row,
 * and "a" is no such word: "sam" is a name, not "See a month's spending".
 */
function initials(q: string, words: readonly string[]): number {
  if (q.length < 2 || q.length > 8 || !words.some((w) => w[0] === q[0])) return 0;
  for (let from = 0; from + q.length <= words.length; from++) {
    let i = 0;
    while (i < q.length && words[from + i][0] === q[i] && words[from + i] !== "a") i++;
    if (i === q.length) return from ? INITIALS_LATER : INITIALS;
  }
  if (q.length < 3 || !/^[a-z][^aeiou\W\d_]+$/.test(q)) return 0;
  // `i` letters are placed, the last of them at `c` in word `w`.
  const rest = (i: number, w: number, c: number): boolean => {
    if (i === q.length) return true;
    for (let k = words[w].indexOf(q[i], c + 1); k > 0; k = words[w].indexOf(q[i], k + 1)) if (rest(i + 1, w, k)) return true;
    for (let v = w + 1; v < words.length; v++) if (words[v][0] === q[i] && rest(i + 1, v, 0)) return true;
    return false;
  };
  return words.some((w, k) => w[0] === q[0] && rest(1, k, 0)) ? INITIALS_LOOSE : 0;
}

/** Score one normalized query token against an already-normalized name, without regex split allocations. */
function nameScore(token: string, t: string, tokenHasSep: boolean, words?: readonly string[]): number {
  if (!t) return 0;
  if (t === token) return EXACT;
  if (t.startsWith(token)) return START;
  let pos = t.indexOf(token);
  if (pos < 0) return words && token.length >= 4 && !tokenHasSep && joinedStart(token, words) ? JOINED : 0;
  if (!tokenHasSep) {
    while (pos >= 0) {
      if (pos === 0 || isSep(t[pos - 1])) return WORD;
      pos = t.indexOf(token, pos + 1);
    }
  }
  return token.length < 3 ? INSIDE_SHORT : INSIDE;
}
const titleScore = (token: string, t: string, hasSep: boolean, words = partsOf(t)): number => nameScore(token, t, hasSep, words) || initials(token, words);

/** A word of a sentence counts where a word starts, never inside one, and little. */
function proseScore(token: string, t: string): number {
  for (let at = t.indexOf(token); at >= 0; at = t.indexOf(token, at + 1)) if (at === 0 || isSep(t[at - 1]) || /\W/.test(t[at - 1])) return at < PROSE_NEAR ? PROSE : PROSE_DEEP;
  return 0;
}

/** Score one query token against one string. */
export function tokenScore(token: string, text: string): number {
  return titleScore(token, norm(text), WORD_SEP.test(token));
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
  const words = partsOf(t);
  const held = (w: PreparedToken): number => Math.max(nameScore(w.text, t, w.hasSep, words), t.includes(w.text) ? INSIDE : 0, ...(w.variants ?? []).map(held));
  const worst = Math.min(...prepareTokens(q).map(held));
  return worst >= JOINED ? 2 : worst >= INSIDE ? 1 : 0;
}

/** What a keyword is: a word or a few that name the row, a sentence about it, or an id. */
type KeywordSort = 0 | 1 | 2;
const NAMES = 0, SENTENCE = 1, ID = 2;
const sortOf = (k: string): KeywordSort => (!/\s/.test(k) ? (/[./:_]/.test(k) ? ID : NAMES) : /[.!?]$/.test(k) || k.split(/\s+/, 9).length > 8 ? SENTENCE : NAMES);

interface NormItem {
  title: string;
  titleClean: string;
  titleMask: number;
  sub: string;
  subMask: number;
  /** The second line is a sentence about the row (an app's description), and not a place or a short name. */
  subTells: boolean;
  /** Its own keywords, then the ordinary words people use for it (state/otherWords.ts). */
  keywords: readonly string[] | undefined;
  kwMasks: readonly number[] | undefined;
  kwSorts: readonly KeywordSort[] | undefined;
  allMask: number;
  backstage: Backstage;
  /** The words of the title and of each keyword, once something asks for them. */
  parts: string[];
  kwParts: (string[] | undefined)[];
  titleWords?: string[];
  keywordSet?: Set<string>;
}

const normCache = new WeakMap<PaletteItem, NormItem>();
/** Is `query` an ordinary word for the row (state/otherWords.ts), and not one of its own? */
export const isOtherWord = (item: PaletteItem, query: string): boolean => {
  const said = norm(query).trim().replace(/\s+/g, " ");
  return !!said && !norm(item.title).includes(said) && [said, ...variantsOf(said)].some((w) => otherWordsOf(item).includes(w));
};
const otherWordsOf = (item: PaletteItem): readonly string[] => (Object.hasOwn(OTHER_WORDS, item.id) ? OTHER_WORDS[item.id] : []);

function normalizedOf(item: PaletteItem): NormItem {
  let cached = normCache.get(item);
  if (!cached) {
    const title = norm(item.title);
    const titleClean = title.trim().replace(/\s+/g, " ");
    const titleMask = asciiMask(title);
    const sub = item.sub ? norm(item.sub) : "";
    const subMask = sub ? asciiMask(sub) : 0;
    const keywords = [...(item.keywords ?? []), ...otherWordsOf(item)].map(norm);
    const kwMasks = keywords.map(asciiMask);
    cached = {
      title, titleClean, titleMask, sub, subMask, subTells: sortOf(sub) === SENTENCE,
      ...(keywords.length ? { keywords, kwMasks, kwSorts: keywords.map(sortOf) } : { keywords: undefined, kwMasks: undefined, kwSorts: undefined }),
      allMask: kwMasks.reduce((a, m) => a | m, titleMask | subMask),
      parts: partsOf(title), kwParts: [],
      backstage: item.kind === "action" ? backstageOf(item.data as ActionInfo | undefined) : 0,
    };
    normCache.set(item, cached);
  }
  return cached;
}

export interface PreparedToken {
  text: string;
  mask: number;
  hasSep: boolean;
  /** The other ways it may be written, tried where it is not found as typed. */
  variants?: PreparedToken[];
  /** A word that only holds a question together ("is" in "who is online"): it may be missing from a row. */
  small?: boolean;
}

/** Words people put between the ones that count when they ask as they would ask a person. */
const SMALL_WORDS: ReadonlySet<string> = new Set(["a", "an", "the", "is", "are", "am", "was", "do", "does", "did", "can", "how", "i", "i'm", "im", "me", "my", "we", "our", "us", "to", "of", "for"]);
/** "who's" asks what "who" does. */
const ASKED_SHORT = /^(who|what|where|when)['’]s$/;

const prepared = (text: string): PreparedToken => ({ text, mask: asciiMask(text), hasSep: WORD_SEP.test(text) });
export function prepareTokens(query: string): PreparedToken[] {
  const words = norm(query).split(/\s+/).filter(Boolean).map((w) => w.replace("\u2019", "'"));
  const asked = words.length > 1 && words.some((w) => !SMALL_WORDS.has(w));
  return words.map((word) => {
    const text = asked ? word.replace(ASKED_SHORT, "$1") : word;
    const variants = variantsOf(text).map(prepared);
    return { ...prepared(text), ...(variants.length ? { variants } : {}), ...(asked && SMALL_WORDS.has(text) ? { small: true } : {}) };
  });
}

/** Total score of an item for a query (every token must match somewhere). 0 = no match. */
export function scoreItem(item: PaletteItem, query: string, usage?: UsageCounts): number {
  const tokens = prepareTokens(query);
  return tokens.length ? scorePrepared(item, tokens, usage)?.total ?? 0 : 1;
}

/** The least a word must score to be what the row is called or known by, and not a chance likeness. */
const KNOWN_BY = 36;
/** A short word in the middle of another is chance ("lock" in "block"): what it scores in a title, a keyword and a second line. */
const CHANCE_LENGTH = 4, INSIDES: ReadonlySet<number> = new Set([INSIDE, Math.round(INSIDE * 0.6), Math.round(INSIDE * 0.5)]);

interface Scored {
  total: number;
  /** Per word typed, without the bonuses of habit and kind. */
  each: number;
  /** Every word typed names the row. */
  solid: boolean;
  /** A word typed is only in its description, a part of its id or a few letters inside another word; or it is an agent's and shares a word. */
  loose: boolean;
}

const partsOfKeyword = (n: NormItem, ki: number, k: string): string[] => {
  const parts = n.kwParts[ki] ?? partsOf(k);
  n.kwParts[ki] = parts;
  return parts;
};

function fieldScore(n: NormItem, tk: PreparedToken): number {
  const mask = tk.mask;
  if ((n.allMask & mask) !== mask) return 0;
  // An exact keyword can contribute at most 60, and a subtitle at most 50.
  let best = (n.titleMask & mask) === mask ? titleScore(tk.text, n.title, tk.hasSep, n.parts) : 0;
  if (best >= 60) return best;
  // One or two letters inside a word say nothing outside a title.
  const outside = (s: number) => (s === INSIDE_SHORT ? 0 : s);
  if (n.sub && (n.subMask & mask) === mask) best = Math.max(best, n.subTells ? proseScore(tk.text, n.sub) : Math.round(outside(nameScore(tk.text, n.sub, tk.hasSep)) * 0.5));
  if (n.keywords && n.kwMasks && n.kwSorts) {
    for (let ki = 0; ki < n.keywords.length; ki++) {
      if ((n.kwMasks[ki] & mask) !== mask) continue;
      const k = n.keywords[ki], sort = n.kwSorts[ki];
      const s = sort === SENTENCE ? proseScore(tk.text, k) : Math.round(outside(nameScore(tk.text, k, tk.hasSep, sort === ID ? undefined : partsOfKeyword(n, ki, k))) * 0.6);
      best = Math.max(best, sort === ID && !tk.hasSep && !k.startsWith(tk.text) ? Math.min(s, ID_PART) : s);
      if (best >= 60) return best;
    }
  }
  return best;
}

function scorePrepared(item: PaletteItem, tokens: PreparedToken[], usage?: UsageCounts): Scored | null {
  const n = normalizedOf(item);
  let total = 0, solid = true, loose = false, named = tokens.length > 1;
  for (const tk of tokens) {
    let s = fieldScore(n, tk);
    if (s < KNOWN_BY && tk.variants) for (const v of tk.variants) s = Math.max(s, Math.round(fieldScore(n, v) * 0.9));
    if (tk.small) { total += s; continue; }
    if (!s) return null;
    const abbreviated = s < KNOWN_BY && s === initials(tk.text, n.parts);
    const chance = tk.text.length <= CHANCE_LENGTH && INSIDES.has(s);
    if (chance || (s < KNOWN_BY && !(abbreviated && s > INITIALS_LOOSE))) solid = false;
    if (chance || (s <= PROSE && !abbreviated)) loose = true;
    if (n.backstage && s < INSIDE) named = false;
    total += s;
  }
  // What is made for an agent or a widget is found by its name, not by a word it shares with things a person does.
  if (n.backstage && !named && !(tokens.length === 1 && (n.titleClean === tokens[0].text || tokens[0].hasSep))) {
    total = Math.max(1, Math.round(total * (n.backstage === 2 ? 0.3 : 0.6)));
    if (n.backstage === 2) { solid = false; loose = true; }
  }
  return { total: total + KIND_BONUS[item.kind] + frecencyBoost(usage?.get(item.id)), each: total / tokens.length, solid, loose };
}

// ---------------------------------------------------------------- one slip from a word

/** What each word of a row's name stands for when a slip could mean two: a place before a thing that is done there. */
const MEANT: Partial<Record<PaletteKind, number>> = { app: 4, setting: 3, view: 3, launch: 3, sysapp: 3, system: 3 };
const vocabularies = new WeakMap<readonly PaletteItem[], Map<string, number>>();

/** Every word the rows are called or known by. Built once for a list, and only when something typed finds nothing. */
export function knownWords(items: readonly PaletteItem[]): Map<string, number> {
  let known = vocabularies.get(items);
  if (known) return known;
  known = new Map<string, number>();
  for (const item of items) {
    const n = normalizedOf(item);
    const weight = n.backstage === 2 ? 0 : MEANT[item.kind] ?? 1;
    const add = (text: string, w: number) => { for (const word of wordsIn(text)) if (word.length > 3 && (known.get(word) ?? -1) < w) known.set(word, w); };
    add(n.title, weight);
    n.keywords?.forEach((k, i) => { if (n.kwSorts?.[i] === NAMES) add(k, Math.min(weight, 0.5)); });
    for (const w of otherWordsOf(item)) add(w, 2);
  }
  vocabularies.set(items, known);
  return known;
}

/** `query` with each word that nothing here is called turned into the one it is a slip from, or null when none is. */
function meantQuery(items: readonly PaletteItem[], tokens: readonly PreparedToken[]): string | null {
  const known = knownWords(items);
  let changed = false;
  const words = tokens.map(({ text }) => {
    if (text.length < 4) return text;
    for (const w of known.keys()) if (w.startsWith(text)) return text;
    const meant = meantWord(text, known);
    if (meant) changed = true;
    return meant ?? text;
  });
  return changed ? words.join(" ") : null;
}

const meantFor = new WeakMap<readonly PaletteItem[], string>();
/** The words `rankItems` looked for instead, when nothing here has the ones typed and one slip explains them ("calendar" for "calender"). */
export const rankedAs = (ranked: readonly PaletteItem[]): string | null => meantFor.get(ranked) ?? null;

/** Rows that say less than this share of what the best row says (at most a title that begins with it) are chance likenesses. */
const FLOOR = 0.4;
/** When nothing is called what was typed, at most this many rows that only mention it. */
const LOOSE_MAX = 6;
/** Past this many rows for one word nobody reads on, so the weakest actions are left out: a second word brings each of them up.
 *  Apps, pages and commands always stay. */
const LIST_MAX = 40;

/** How a listed row came by its place: it is called or known by the words, it only mentions them, or they are not in it at all (it stands for a slip). */
export function heldBy(item: PaletteItem, tokens: PreparedToken[]): "named" | "mentioned" | "not" {
  const s = scorePrepared(item, tokens);
  return !s ? "not" : s.loose ? "mentioned" : "named";
}

/**
 * Rank items for a query inside a scope. With an empty query the items keep their given order, grouped by kind
 * (and capped per kind so the list stays short); otherwise the best scores come first, grouped by kind order only
 * through ties. `usage` adds the bounded frecency boost, so what a person uses often rises among similar matches.
 * Rows far below the best are left out, and rows that only mention the words are when any row is called by them. One word
 * that names more than `LIST_MAX` rows leaves out the weakest actions. When
 * nothing matches, one slip a word is forgiven (`rankedAs` says what was looked for instead).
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
  const inScope = (item: PaletteItem) => (singleKind !== null ? item.kind === singleKind : !kinds || kinds.includes(item.kind));
  const found = rankTokens(items, tokens, inScope, usage);
  if (found.length) return found;
  const pool = kinds ? items.filter(inScope) : items;
  const meant = meantQuery(pool, tokens);
  const near = meant ? rankTokens(pool, prepareTokens(meant), inScope, usage) : found;
  if (meant && near.length) meantFor.set(near, meant);
  return near;
}

/** 1 for an app's action that its own view answers with nothing to fill in. */
function opens(i: PaletteItem): number {
  if (i.kind !== "action") return 0;
  const d = i.data as { handler?: unknown; input?: { required?: unknown[] } } | undefined;
  return d?.handler === "ui" && !d.input?.required?.length ? 1 : 0;
}

function rankTokens(items: readonly PaletteItem[], tokens: PreparedToken[], inScope: (item: PaletteItem) => boolean, usage?: UsageCounts): PaletteItem[] {
  let matches: { item: PaletteItem; s: Scored; k: number }[] = [];
  let best = 0, solid = false;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!inScope(item)) continue;
    const s = scorePrepared(item, tokens, usage);
    if (!s) continue;
    if (s.each > best) best = s.each;
    if (s.solid) solid = true;
    matches.push({ item, s, k: KIND_RANK[item.kind] });
  }
  matches = matches.filter(({ s }) => s.each >= Math.min(best, START) * FLOOR && !(solid && s.loose));
  // Of two actions that fit equally, the one that opens something goes before one that only answers or asks what to act on ("trash":
  // Open Trash, not Move a file to Trash). The stable sort preserves source order for equal scores within a kind.
  matches.sort((a, b) => b.s.total - a.s.total || a.k - b.k || opens(b.item) - opens(a.item));
  let mentions = 0;
  const listed = matches.filter(({ s }) => !s.loose || ++mentions <= LOOSE_MAX).map((m) => m.item);
  let actions = LIST_MAX - listed.filter((i) => i.kind !== "action").length;
  return tokens.length > 1 || listed.length <= LIST_MAX ? listed : listed.filter((i) => i.kind !== "action" || --actions >= 0);
}

/** What a page of Settings is called on its own: "labs" of "Settings · Advanced › Labs". */
const settingName = (title: string): string => norm(title.slice(Math.max(title.lastIndexOf("›"), title.lastIndexOf("·")) + 1)).trim();

/**
 * A shell command or a Mini page (Settings, Library, Requests …) whose title the query spells out is what the person asked
 * for: its section moves first and it leads it, so Enter opens it rather than a fuzzy action match ("Settings" must open
 * Settings, not an agent action that mentions settings; "Revert layout to original", which the layout editor tells people to
 * type, must never run an agent action). An exact title wins at any length; a beginning needs 4+ characters. Exact beats a
 * beginning, a command beats a page, and among pages the shortest title wins ("Settings" before "Settings · Appearance"); two
 * apps keep the order they were ranked in, which is where what a person uses often counts.
 * The beginning of an app's name leads from its second letter ("te" opens Terminal): people start an app this way many times a day.
 * A command whose title ends with the query as a whole word counts as a beginning ("inbox" leads with "Open inbox"), and
 * so does a command (shell or system) whose title words the query names in any order ("toggle theme"). An app ranks like
 * a page: typing its name opens it ("Vault" opens Vault, not the "Vault status widget" action).
 * A page of Settings leads by its own name ("labs"), after the commands.
 * Last comes the row an ordinary word stands for ("web" opens the Browser, state/otherWords.ts).
 * An app's action leads only when its whole title is typed ("open trash" runs Open Trash, not "Open a file in the editor: trash").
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
  const said = new Set([q, ...variantsOf(q)]);
  const rank = (i: PaletteItem): number => Math.max(titleRank(i), otherWordsOf(i).some((w) => said.has(w)) ? 0.5 : 0);
  const titleRank = (i: PaletteItem): number => {
    const page = i.id.startsWith("page:");
    // an app named in full ("Vault", "Notes") opens the app, not an action that mentions it
    const app = i.kind === "app" && i.id.startsWith("app:");
    // an app's list ("Search notes") before an action of the same name, which would ask for its words in a form
    if (i.kind === "launch" || (i.kind === "action" && i.id.startsWith("action:"))) return normalizedOf(i).titleClean === q ? (i.kind === "launch" ? 2.6 : 2.5) : 0;
    if (!page && !app && !command(i)) return 0;
    const n = normalizedOf(i);
    const t = n.titleClean;
    if (t === q) return page || app ? 3 : 4;
    if (q.length >= (app ? 2 : 4) && t.startsWith(q)) return page || app ? 1 : 2;
    if (app) return 0;
    // a page of Settings named by its own name ("labs" for "Settings · Advanced › Labs"), whatever else lists the word
    if (i.kind === "setting" && page && q.length >= 4 && settingName(i.title) === q) return 1.5;
    // a command named by its object ("inbox" for "Open inbox"): frames without a top bar reach it only from here
    if (!page && tailNeedle && t.endsWith(tailNeedle)) return 2;
    // a command named in its own words, in any order ("toggle theme" for "Toggle Light / Dark Appearance", whose
    // keywords say "theme"): every word starts a title word or is one of its keywords, and at least one is in the title
    // (no title word begins with it then, so only the words of state/otherWords.ts go before it)
    if (oneWord && kwHits === 1 && command(i) && n.keywords?.includes(q)) return 0.4;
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
      // Between two apps the one ranked first stays first (what is used often rises), not the one with the shorter name.
      const beats = (b: { hit: PaletteItem; r: number }) => r > b.r
        || (r === b.r && r === 1 && i.title.length < b.hit.title.length && !(i.kind === "app" && b.hit.kind === "app"));
      if (r && (!best || beats(best))) best = { gi, hit: i, r };
    }
  }
  if (!best) return groups;
  const { gi, hit } = best;
  const g = groups[gi];
  const lead = { ...g, items: [hit, ...g.items.filter((i) => i !== hit)] };
  return [lead, ...groups.filter((_, j) => j !== gi)];
}

/** A title or a query without its little words and the dots of a title that asks for more ("New space in the sidebar…"). */
const LITTLE: ReadonlySet<string> = new Set(["a", "an", "the", "my", "your", "in", "on", "of", "to", "for", "and"]);
const mainWords = (text: string): string[] => text.replace(/[…:,.!?]+/g, " ").split(/\s+/).filter((w) => w && !LITTLE.has(w));
/** One letter is missing, too many or another one. */
function oneApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let from = 0, end = 0;
  while (from < a.length && a[from] === b[from]) from++;
  while (end < Math.min(a.length, b.length) - from && a.at(-1 - end) === b.at(-1 - end)) end++;
  return Math.max(a.length, b.length) - from - end <= 1;
}
/** Most of the title has to be typed before its beginning counts as its name. */
const NEARLY_ALL = 0.6;
/**
 * Whether `query` is the title of `item`, or as good as: without its dots or little words, with one letter wrong in a long one, or
 * the most of it from its first word on, three words at least ("new space in the side").
 */
export function namedInFull(item: PaletteItem | undefined, query: string): boolean {
  const q = norm(query).trim().replace(/\s+/g, " ");
  if (!item || !q) return false;
  const title = normalizedOf(item).titleClean.replace(/\s*…$/, "");
  if (title === q) return true;
  const words = mainWords(q), all = mainWords(title);
  if (words.length < 2) return false;
  if (words.join(" ") === all.join(" ")) return true;
  if (words.length === all.length && q.length >= 10 && oneApart(words.join(" "), all.join(" "))) return true;
  return q.split(" ").length >= 3 && title.startsWith(q) && q.length >= title.length * NEARLY_ALL;
}
/** The groups led by the shell's command that `query` names in full, or null when it names none. */
export function namedCommandFirst<G extends { items: PaletteItem[] }>(groups: G[], query: string): G[] | null {
  for (const [at, g] of groups.entries()) {
    const it = g.items.find((i) => (i.id.startsWith("command:") || i.id.startsWith("system:")) && namedInFull(i, query));
    if (it) return [{ ...g, items: [it, ...g.items.filter((i) => i !== it)] }, ...groups.filter((_, j) => j !== at)];
  }
  return null;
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
