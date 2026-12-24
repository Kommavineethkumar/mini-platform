// Find in all tabs: which open tabs may be searched, and what a word finds in one page's text. Pure, so the rules (a private or
// agent tab is never read, a tab that is not loaded is never woken) and the matching are tested without a page. Reading the pages is
// findInTabs.ts, the list is ui/FindInTabs.tsx. Page text is data: it is only ever cut into plain strings here.
import type { Tab } from "./types";

/** Bounds, so a huge page or a long list of tabs cannot hold the app. */
export const TAB_TEXT_MAX = 200_000;
/** How long one tab may take to answer before the search goes on without it. */
export const TAB_READ_MS = 4000;
export const READS_AT_ONCE = 4;
/** The most tabs one search reads, the most recently used first. */
export const TABS_MAX = 60;
export const PASSAGES_PER_TAB = 3;
export const COUNT_MAX = 999;
export const QUERY_MAX = 200;
/** Passages are picked among the first few matches: going to one steps the page's own find that many times. */
const NTH_MAX = 30;
const BEFORE = 60, AFTER = 110;

// ---------------------------------------------------------------- the tabs

/** Where a tab's page is: loaded in this view, not loaded, open in another view, or in an engine that cannot give its text. */
export type PageAt = "here" | "none" | "elsewhere" | "mute";

export interface SearchPlan {
  /** The tabs to read, in the order of the tab list. */
  read: Tab[];
  /** Asleep or not loaded yet: reading them would load them, so only the title and address already known are searched. */
  asleep: Tab[];
  /** Snoozed tabs are out of sight until their time comes: counted, never listed. */
  snoozed: number;
  /** Open in another Browser view, whose page this view cannot read. */
  elsewhere: number;
  /** The page's engine cannot give its text. */
  mute: number;
  /** Loaded tabs past `TABS_MAX`. */
  over: number;
  hasPrivate: boolean;
  hasAgent: boolean;
}

type Searchable = Pick<Tab, "private" | "agent" | "url">;
/** The one rule for whose pages may be read: the person's own ordinary web pages. Asked again just before each read. */
export const maySearch = (t: Searchable | undefined): boolean => !!t && !t.private && !t.agent && /^https?:\/\//i.test(t.url);

export function planSearch(tabs: readonly Tab[], pageAt: (id: string) => PageAt): SearchPlan {
  const plan: SearchPlan = { read: [], asleep: [], snoozed: 0, elsewhere: 0, mute: 0, over: 0, hasPrivate: false, hasAgent: false };
  const loaded: Tab[] = [];
  for (const t of tabs) {
    if (t.private) { plan.hasPrivate = true; continue; }
    if (t.agent) { plan.hasAgent = true; continue; }
    if (!maySearch(t)) continue; // a start page or one of the Browser's own pages: nothing to find
    if (t.snoozedUntil) { plan.snoozed++; continue; }
    if (t.sleeping) { plan.asleep.push(t); continue; }
    const at = pageAt(t.id);
    if (at === "here") loaded.push(t);
    else if (at === "elsewhere") plan.elsewhere++;
    else if (at === "mute") plan.mute++;
    else plan.asleep.push(t);
  }
  if (loaded.length > TABS_MAX) {
    const keep = new Set([...loaded].sort((a, b) => b.lastActive - a.lastActive).slice(0, TABS_MAX).map((t) => t.id));
    plan.read = loaded.filter((t) => keep.has(t.id));
    plan.over = loaded.length - TABS_MAX;
  } else plan.read = loaded;
  return plan;
}

// ---------------------------------------------------------------- the text

/** A page's text ready to search: what is shown, and the same letters folded for comparing (always the same length). */
export interface PageText { text: string; low: string }

/** One case for every letter without moving any: a letter whose small form is longer stays as it is. */
function fold(s: string): string {
  const low = s.toLowerCase();
  const same = low.length === s.length ? low : Array.from(s, (c) => { const l = c.toLowerCase(); return l.length === c.length ? l : c; }).join("");
  return same.replace(/ς/g, "σ");
}

/** Characters nobody sees (soft hyphens, zero-width marks, direction overrides, controls) would hide a match or turn a passage around. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: page text may hold any character; these are the ones taken out.
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\ufffc]/g;

/** What a page answered, cut to size and cleaned; null when it is not text or there is none. */
export function pageText(raw: unknown, max = TAB_TEXT_MAX): PageText | null {
  if (typeof raw !== "string") return null;
  // `readScript` heads the text of a frame with its site; that line is Mini's, not the page's.
  const text = raw.slice(0, max).replace(/(^|\n\n)Frame: (?:[a-z0-9.-]+|this page)\n/gi, "$1")
    .replace(/\r\n?/g, "\n").replace(HIDDEN, "").replace(/[^\S\n]+/g, " ").trim();
  return text ? { text, low: fold(text) } : null;
}

/** The words as searched: one line, no doubled spaces. */
export const cleanQuery = (raw: string): string => raw.replace(/\s+/g, " ").replace(HIDDEN, "").trim().slice(0, QUERY_MAX);

/** One letter finds everything, except where one character is a word (Chinese, Japanese, Korean and the like). */
export const worthSearching = (q: string): boolean => q.length >= 2 || /[^\u0000-\u024f]/.test(q);

/** A short piece of the page around a match. `marks` are the matches in it; `nth` is which match of the page the first one is, from 1. */
export interface Passage { text: string; marks: [number, number][]; nth: number; cutStart: boolean; cutEnd: boolean }
export interface Found { count: number; /** There are more than `COUNT_MAX`. */ capped: boolean; passages: Passage[] }

const isLow = (s: string, i: number) => { const c = s.charCodeAt(i); return c >= 0xdc00 && c <= 0xdfff; };

/** The line around `at`, no longer than a glance, cut between words where there are any. */
function windowAt(text: string, at: number, len: number): [number, number] {
  const lineStart = text.lastIndexOf("\n", at - 1) + 1;
  const nl = text.indexOf("\n", at + len);
  const lineEnd = nl < 0 ? text.length : nl;
  let from = Math.max(lineStart, at - BEFORE), to = Math.min(lineEnd, at + len + AFTER);
  if (from > lineStart) {
    const gap = text.indexOf(" ", from);
    if (gap >= 0 && gap < at) from = gap + 1; else if (isLow(text, from)) from++;
  }
  if (to < lineEnd) {
    const gap = text.lastIndexOf(" ", to);
    if (gap >= at + len) to = gap; else if (isLow(text, to)) to--;
  }
  return [from, to];
}

/** Every match of `query` counted, and up to `PASSAGES_PER_TAB` passages in page order. */
export function findInText(page: PageText, query: string): Found {
  const q = fold(query);
  const none: Found = { count: 0, capped: false, passages: [] };
  if (!q) return none;
  const spots: number[] = [];
  let count = 0, capped = false;
  for (let i = page.low.indexOf(q); i >= 0; i = page.low.indexOf(q, i + q.length)) {
    if (count === COUNT_MAX) { capped = true; break; }
    count++;
    if (spots.length < NTH_MAX) spots.push(i);
  }
  if (!count) return none;
  const all: (Passage & { rich: boolean })[] = [];
  const seen = new Set<string>();
  let covered = -1;
  spots.forEach((at, i) => {
    if (at < covered) return; // already marked in the passage before it
    const [from, to] = windowAt(page.text, at, q.length);
    covered = to;
    const text = page.text.slice(from, to);
    if (seen.has(text)) return; // the same menu or footer line again
    seen.add(text);
    const marks: [number, number][] = [];
    const low = page.low.slice(from, to);
    // From this match on: letters before it that belong to a match cut by the window are not marked.
    for (let m = at - from; m >= 0; m = low.indexOf(q, m + q.length)) marks.push([m, m + q.length]);
    all.push({
      text, marks, nth: i + 1,
      cutStart: from > 0 && page.text[from - 1] !== "\n", cutEnd: to < page.text.length && page.text[to] !== "\n",
      rich: text.length >= q.length + 24,
    });
  });
  // A sentence says more than a menu label, so those come first in the choice; what is shown stays in page order.
  const picked = [...all.filter((p) => p.rich), ...all.filter((p) => !p.rich)].slice(0, PASSAGES_PER_TAB).sort((a, b) => a.nth - b.nth);
  return { count, capped, passages: picked.map(({ rich: _rich, ...p }) => p) };
}

/** A tab whose page was not read, found by the title and address the tab list already shows. */
export interface NameHit { title: string; titleMarks: [number, number][]; address: string; addressMarks: [number, number][] }

export function findInName(title: string, address: string, query: string): NameHit | null {
  const q = fold(query);
  const marksIn = (s: string): [number, number][] => {
    const low = fold(s), out: [number, number][] = [];
    for (let i = q ? low.indexOf(q) : -1; i >= 0; i = low.indexOf(q, i + q.length)) out.push([i, i + q.length]);
    return out;
  };
  const titleMarks = marksIn(title), addressMarks = marksIn(address);
  return titleMarks.length || addressMarks.length ? { title, titleMarks, address, addressMarks } : null;
}

// ---------------------------------------------------------------- the words

const tabsWord = (n: number) => (n === 1 ? "1 tab" : `${n} tabs`);
const was = (n: number) => (n === 1 ? "was" : "were");

export const countWords = (f: Pick<Found, "count" | "capped">): string => (f.capped ? `More than ${COUNT_MAX} matches` : f.count === 1 ? "1 match" : `${f.count} matches`);

/** What was not searched, one plain sentence each. `unread` counts tabs that were asked and gave nothing; `preview` those the web preview cannot read. */
export function skippedLines(p: Omit<SearchPlan, "read">, unread: number, preview: number): string[] {
  const out: string[] = [];
  if (preview) out.push(`This web preview can't read other sites' pages, so ${tabsWord(preview)} ${was(preview)} not searched. Use the Mini desktop app to search them.`);
  const n = p.asleep.length;
  if (n) out.push(`${tabsWord(n)} ${was(n)} not searched, only ${n === 1 ? "its title" : "their titles"}, because ${n === 1 ? "it is" : "they are"} asleep or not loaded yet. Open a tab to search its page.`);
  if (p.snoozed) out.push(`${p.snoozed === 1 ? "1 snoozed tab" : `${p.snoozed} snoozed tabs`} ${was(p.snoozed)} not searched.`);
  if (p.elsewhere) out.push(`${tabsWord(p.elsewhere)} open in another Browser view ${was(p.elsewhere)} not searched.`);
  if (unread + p.mute) out.push(`${tabsWord(unread + p.mute)} did not give any text to search.`);
  if (p.over) out.push(`Only the ${TABS_MAX} tabs you used last were searched.`);
  if (p.hasPrivate && p.hasAgent) out.push("Private tabs and the agent's tabs are never searched.");
  else if (p.hasPrivate) out.push("Private tabs are never searched.");
  else if (p.hasAgent) out.push("The agent's tabs are never searched.");
  return out;
}

/** The line over the results. `asked` tabs were to be read, `answered` have; `hits` hold the words; `names` are unread tabs with them in the title or address. */
export function resultLine(s: { query: string; asked: number; answered: number; hits: number; names: number }): string {
  if (!s.query) return "";
  if (!worthSearching(s.query)) return "Type at least 2 letters.";
  const names = s.names ? ` ${tabsWord(s.names)} not loaded now ${s.names === 1 ? "has" : "have"} it in the title or address.` : "";
  if (!s.asked) return `No loaded tabs to search.${names}`;
  if (s.answered < s.asked) return s.hits ? `Found in ${tabsWord(s.hits)} so far. Still searching…` : `Searching ${tabsWord(s.asked)}…`;
  return (s.hits ? (s.asked === 1 ? "Found in the tab searched." : `Found in ${s.hits} of ${tabsWord(s.asked)}.`) : `Not found in the ${s.asked === 1 ? "tab" : tabsWord(s.asked)} searched.`) + names;
}
