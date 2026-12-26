// "Read to here" (Labs, `labsReadTo`): one sitting with a long PDF. The person hangs a ribbon at the page where they will stop.
// Pure: the ruler and where the ribbon catches on it, the words it says, what comes next, and what is kept of it.
import type { OutlineItem } from "../reading/queries";
import type { ModelPage } from "../reading/model";
import { WORDS_PER_MINUTE } from "../readingProgress";

/** A PDF this short has its end in sight already. */
export const MIN_PAGES = 5;

// ------------------------------------------------------------------ words and time

/** The words on each page, from what is left from each page on (`wordsLeftByPage`); null when there are none to time. */
export function wordsByPage(left: readonly number[] | null): number[] | null {
  if (!left?.length || !((left[0] ?? 0) > 0)) return null;
  return left.map((n, i) => Math.max(0, n - (left[i + 1] ?? 0)));
}

/** The words of pages `from` to `to`, both included. */
export function wordsIn(words: readonly number[], from: number, to: number): number {
  let sum = 0;
  for (let p = Math.max(1, from); p <= Math.min(to, words.length); p++) sum += words[p - 1] ?? 0;
  return sum;
}

export const minutesFor = (words: number, pace = WORDS_PER_MINUTE): number => words / pace;

/** "22 min", "1 hr 20 min", "under 1 min". */
export function minutesWord(minutes: number): string {
  const m = Math.round(minutes);
  if (m < 1) return "under 1 min";
  if (m < 60) return `${m} min`;
  return m % 60 ? `${Math.floor(m / 60)} hr ${m % 60} min` : `${m / 60} hr`;
}
export const pagesWord = (n: number): string => `${n} ${n === 1 ? "page" : "pages"}`;

// ------------------------------------------------------------------ chapters

export interface Chapter { title: string; level: number;
  /** Its first page. */
  from: number;
  /** The last page to read before it begins: the page before, or its own first page when it begins part of the way down. */
  before: number;
  /** Its last page. */
  end: number }

const letters = (s: string): string => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
/** How many blocks may stand above a chapter's title at the top of its page: a number, a running head. */
const ABOVE = 2;

/** Whether `title` begins part of the way down its page. Not known (a title the text does not have) counts as at the top. */
export function startsLow(page: Pick<ModelPage, "blocks"> | undefined, title: string): boolean {
  const want = letters(title);
  if (!page || want.length < 3) return false;
  const at = page.blocks.findIndex((b) => b.type === "heading" && (letters(b.text).includes(want) || (letters(b.text).length > 3 && want.includes(letters(b.text)))));
  return at >= ABOVE;
}

/** The parts to stop at the end of: the outline's top level, and the levels under it only while there are few. */
export function chaptersOf(outline: readonly OutlineItem[], pages: number, page: (n: number) => Pick<ModelPage, "blocks"> | undefined = () => undefined): Chapter[] {
  const all = outline.filter((o) => Number.isInteger(o.page) && o.page >= 1 && o.page <= pages && o.title.trim()).sort((a, b) => a.page - b.page);
  let shown: OutlineItem[] = [];
  for (const level of [...new Set(all.map((o) => o.level))].sort((a, b) => a - b).slice(0, 3)) {
    shown = all.filter((o) => o.level <= level);
    if (new Set(shown.map((o) => o.page)).size >= 3) break;
  }
  const begun = shown.map((o) => ({ title: o.title.replace(/\s+/g, " ").trim(), level: o.level, from: o.page, before: startsLow(page(o.page), o.title) ? o.page : o.page - 1 }));
  return begun.map((c, i) => {
    const next = begun.slice(i + 1).find((n) => n.level <= c.level);
    return { ...c, end: next ? Math.max(c.from, next.before) : pages };
  });
}

/** The chapter that ends on this page: the outermost, when several do. */
export const endingAt = (chapters: readonly Chapter[], page: number): Chapter | null =>
  chapters.reduce<Chapter | null>((best, c) => (c.end === page && (!best || c.level < best.level) ? c : best), null);
/** The chapter this page is in: the innermost. */
export const chapterOn = (chapters: readonly Chapter[], page: number): Chapter | null =>
  chapters.reduce<Chapter | null>((best, c) => (c.from <= page && page <= c.end && (!best || c.from > best.from || c.level > best.level) ? c : best), null);

// ------------------------------------------------------------------ the ruler

/** The most one ribbon holds. Past this it is another sitting's. */
const LONGEST_MIN = 120, SHORTEST_MIN = 45;
/** Room for a minute on the ruler, in px, so that a page is still something to aim at. */
const MINUTE_PX = 4.5;
/** Pages on the ruler when there are no words to go by. */
const PAGES_SHOWN = 60;
/** What a page takes on the ruler besides its words, so that pages of pictures do not all stand on one line. */
const PAGE_WORDS = 12;

export interface Ruler { /** The page being read, where the ruler begins. */ from: number; /** The last page on it. */ last: number;
  /** `at[i]`: how far down the ruler page `from + i` ends, 0 to 1. Equal distance is equal reading time. */
  at: number[] }

/** The ruler from page `from` on, `height` px long. It always reaches `keep`, where the ribbon hangs now. */
export function rulerOf(words: readonly number[] | null, pages: number, from: number, height: number, pace = WORDS_PER_MINUTE, keep = 0): Ruler {
  const first = Math.min(Math.max(1, from), pages);
  const most = words ? Math.min(LONGEST_MIN, Math.max(SHORTEST_MIN, height / MINUTE_PX)) * pace : PAGES_SHOWN;
  const sums: number[] = [];
  let sum = 0;
  for (let p = first; p <= pages; p++) {
    const weight = words ? (words[p - 1] ?? 0) + PAGE_WORDS : 1;
    if (sums.length && p > keep && sum + weight > most) break;
    sum += weight;
    sums.push(sum);
  }
  return { from: first, last: first + sums.length - 1, at: sums.map((s) => s / sum) };
}
/** How far down the ruler the end of `page` is; 0 for a page before it. */
export const placeOn = (r: Ruler, page: number | null): number => (page === null || page < r.from ? 0 : r.at[Math.min(page, r.last) - r.from] ?? 1);

/** How near a chapter's end the ribbon catches on it, and how near the top it comes off, in px. */
export const CATCH = 8, OFF = 10;

/** The page the ribbon marks when its end is `y` px down a ruler `height` px long, or null at the very top: no ribbon. */
export function stopAt(r: Ruler, y: number, height: number, chapters: readonly Chapter[]): number | null {
  const px = (page: number) => placeOn(r, page) * height;
  if (y < Math.min(OFF, px(r.from) / 2)) return null;
  const near = (pages: Iterable<number>, within: number): number | null => {
    let best: number | null = null, d = within;
    for (const p of pages) { const far = Math.abs(px(p) - y); if (far <= d) { best = p; d = far; } }
    return best;
  };
  return near(chapters.map((c) => c.end).filter((p) => p >= r.from && p <= r.last), CATCH) ?? near(r.at.map((_, i) => r.from + i), Number.POSITIVE_INFINITY);
}

/** Where a key takes the ribbon; undefined for a key that is not the ruler's. `null` is no ribbon, above the first page. */
export function stepStop(r: Ruler, stop: number | null, key: string, chapters: readonly Chapter[]): number | null | undefined {
  const now = stop ?? r.from - 1, on = (p: number): number | null => (p < r.from ? null : Math.min(p, r.last));
  const ends = [...new Set(chapters.map((c) => c.end))].filter((p) => p >= r.from && p <= r.last).sort((a, b) => a - b);
  switch (key) {
    case "ArrowDown": case "ArrowRight": return on(now + 1);
    case "ArrowUp": case "ArrowLeft": return on(now - 1);
    case "PageDown": return ends.find((p) => p > now) ?? r.last;
    case "PageUp": return ends.filter((p) => p < now).at(-1) ?? null;
    case "Home": return null;
    case "End": return r.last;
    default: return undefined;
  }
}

/** The end of the first chapter that makes a sitting of 10 to 45 minutes, or else the page about 25 minutes on (10 pages, untimed). */
export function firstStop(r: Ruler, words: readonly number[] | null, pace: number, chapters: readonly Chapter[]): number {
  const minutes = (p: number) => (words ? minutesFor(wordsIn(words, r.from, p), pace) : (p - r.from + 1) * 2.5);
  const ends = chapters.map((c) => c.end).filter((p) => p >= r.from && p <= r.last).sort((a, b) => a - b);
  const good = ends.find((p) => minutes(p) >= 10 && minutes(p) <= 45);
  if (good) return good;
  let page = r.from;
  while (page < r.last && minutes(page) < 25) page++;
  return page;
}

/** What to read after a stop: on to the end of the chapter there, or as much again when that is long or there are no chapters. */
export function nextStop(stop: number, pages: number, words: readonly number[] | null, pace: number, chapters: readonly Chapter[], before: number): { from: number; stop: number; label: string } | null {
  const from = stop + 1;
  if (from > pages) return null;
  const minutes = (to: number) => (words ? minutesFor(wordsIn(words, from, to), pace) : 0);
  const here = chapterOn(chapters, from);
  let to = here?.end ?? pages, name = here ? (here.from >= stop ? cut(here.title, 40) : `the rest of ${cut(here.title, 40)}`) : "";
  if (!here || (words ? minutes(to) > 60 : to - from >= 30)) { to = Math.min(pages, from + Math.max(1, before) - 1); name = to - from ? `the next ${pagesWord(to - from + 1)}` : "the next page"; }
  return { from, stop: to, label: words ? `${name} · ${minutesWord(minutes(to))}` : name };
}

// ------------------------------------------------------------------ how it looks

/** Where the ruler begins, under the toolbar, and the room left below it. */
export const TOP = 64, FOOT = 56;
export const PEEK = 60, SHORTEST = 126, SLACK = 150;
/** The ribbon's length while the person reads: it draws in as the stop comes near. `left` is the share still to read. */
export const hungLength = (left: number, height: number): number => SHORTEST + Math.min(1, Math.max(0, left)) * Math.min(SLACK, Math.max(0, height * 0.3 - 30));

/** 1 at the ribbon's end, falling away over `reach` px: how much a tick grows, or a name steps aside. */
export const swell = (distance: number, reach: number): number => Math.exp(-((distance / reach) ** 2));

export interface Tick { y: number; page: number }
/** One tick a page, thinned where they would run together. */
export function ticksOf(r: Ruler, height: number, apart = 3): Tick[] {
  const out: Tick[] = [{ y: 0, page: r.from - 1 }];
  r.at.forEach((at, i) => { const y = at * height; if (y - (out.at(-1)?.y ?? 0) >= apart || i === r.at.length - 1) out.push({ y, page: r.from + i }); });
  return out;
}
export interface Name { y: number; title: string }
/** The chapters that begin on the ruler. Where names would touch, the one nearest the ribbon stays; none stands under its card. */
export function namesOf(r: Ruler, height: number, chapters: readonly Chapter[], end: number, apart = 18, clear = 30): Name[] {
  const out: Name[] = [];
  const all = chapters.filter((c) => c.before >= r.from && c.before < r.last).map((c) => ({ y: placeOn(r, c.before) * height, title: c.title }));
  for (const n of all.sort((a, b) => Math.abs(a.y - end) - Math.abs(b.y - end))) if (Math.abs(n.y - end) >= clear && out.every((o) => Math.abs(o.y - n.y) >= apart)) out.push(n);
  return out.sort((a, b) => a.y - b.y);
}

// ------------------------------------------------------------------ what it says

/** One line of a PDF's own words: no control or direction marks, never ending on half of a character. */
export function cut(text: string, max: number): string {
  const one = text.replace(/[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu, " ").replace(/\s+/g, " ").trim();
  return one.length <= max ? one : `${one.slice(0, max - 1).replace(/[\ud800-\udbff]$/, "").trimEnd()}…`;
}

export interface Doc { pages: number; words: readonly number[] | null; pace: number; chapters: readonly Chapter[]; label(page: number): string }

/** "To the end of Methods · 14 pages". */
export function stopWords(d: Doc, from: number, stop: number): string {
  const ended = endingAt(d.chapters, stop), here = chapterOn(d.chapters, stop);
  const where = stop >= d.pages ? "To the end" : ended ? `To the end of ${cut(ended.title, 48)}` : `To p. ${d.label(stop)}${here ? `, in ${cut(here.title, 40)}` : ""}`;
  return `${where} · ${pagesWord(Math.max(1, stop - from + 1))}`;
}
/** The minutes to the stop, or null when there are no words to time. */
export const stopMinutes = (d: Doc, from: number, stop: number): number | null => (d.words ? minutesFor(wordsIn(d.words, from, stop), d.pace) : null);
/** The whole of it in one line, as it is spoken: "To the end of Methods · 14 pages · about 22 min". */
export function stopLine(d: Doc, from: number, stop: number | null): string {
  if (stop === null) return "No ribbon";
  const m = stopMinutes(d, from, stop);
  return m === null ? stopWords(d, from, stop) : `${stopWords(d, from, stop)} · ${m < 0.5 ? "" : "about "}${minutesWord(m)}`;
}
/** What is sewn into the ribbon while reading: "8 min to go". */
export function toGo(d: Doc, page: number, stop: number): string {
  if (page > stop) return `p. ${d.label(stop)}`;
  const m = stopMinutes(d, page, stop);
  if (m === null) return `${pagesWord(stop - page + 1)} to go`;
  const w = minutesWord(m);
  return `${w.charAt(0).toUpperCase()}${w.slice(1)} to go`;
}

/** The longest title Schedule takes. */
const TITLE_MAX = 120;
/** What Focus and Schedule call it: Read “Title” to p. 24. */
export function sittingTitle(title: string, label: string): string {
  const to = `” to p. ${cut(label, 12)}`;
  return `Read “${cut(title, TITLE_MAX - to.length - 6) || "PDF"}${to}`;
}

// ------------------------------------------------------------------ reaching the stop

/** How far on a page may be from the last one read and still be the next: two, for pages side by side. */
const NEXT = 2;
/** The farthest page read, once `page` is in view: turning pages counts, jumping ahead to look at something does not. */
export const farOn = (far: number, page: number): number => (page > far && page - far <= NEXT ? page : far);

/** How long the end of the stop page is on screen before the stop is reached, in ms: a good part of that page's reading time, so
 *  that a page which fits the window whole is not over the moment it comes. `since` is how long the person has been on it. */
export function waitAtStop(words: number | null, pace: number, since: number): number {
  const reading = words === null ? 4000 : Math.min(40_000, 0.4 * minutesFor(words, pace) * 60_000);
  return Math.max(700, reading - Math.max(0, since));
}

// ------------------------------------------------------------------ what is kept

/** A time on the person's Schedule for it. `version` is there only while Mini can still take it back as it was added. */
export interface Planned { id: string; version?: number; start: number; end: number }
export interface Sitting {
  id: string; path: string; title: string;
  from: number; stop: number;
  /** When the ribbon was hung. */
  at: number;
  /** The farthest page read. */
  far: number;
  /** Read to the stop, or taken off. Kept so that an event made for it still finds its PDF. */
  done?: true;
  event?: Planned;
  /** The ids of this PDF's earlier sittings, for the same reason. */
  past?: string[];
}

/** PDFs a ribbon is remembered for, in one workspace. */
export const MAX_KEPT = 40;
const MAX_PAST = 8, MAX_PATH = 1024;
export const SIT_PREFIX = "mini.reader.sitting.v1:";
export const sitKey = (workspace: string): string => `${SIT_PREFIX}${encodeURIComponent(workspace)}`;

const ID = /^[a-z0-9]{12}$/;
export function sittingId(random: () => number = Math.random): string {
  let out = "";
  while (out.length < 12) out += Math.floor(random() * 36).toString(36);
  return out;
}
/** What Schedule calls the sitting an event is for. */
export const taskOf = (s: Pick<Sitting, "id">): string => `sit:${s.id}`;

const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const page = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 1;
const time = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;

function plannedOf(v: unknown): Planned | undefined {
  const { id, version, start, end } = rec(v);
  if (typeof id !== "string" || !id || id.length > 200 || !time(start) || !time(end) || end <= start) return undefined;
  return { id, start, end, ...(typeof version === "number" && Number.isFinite(version) ? { version } : {}) };
}
function sittingOf(v: unknown): Sitting | null {
  const { id, path, title, from, stop, at, far, done, event, past } = rec(v);
  if (typeof id !== "string" || !ID.test(id) || typeof path !== "string" || !path || path.length > MAX_PATH || !page(from) || !page(stop) || stop < from || !time(at)) return null;
  const planned = plannedOf(event), old = (Array.isArray(past) ? past : []).filter((x): x is string => typeof x === "string" && ID.test(x)).slice(0, MAX_PAST);
  return {
    id, path, title: typeof title === "string" ? cut(title, 200) : "", from, stop, at, far: Number.isSafeInteger(far) && (far as number) >= from - 1 ? (far as number) : from,
    ...(done === true ? { done } : {}), ...(planned ? { event: planned } : {}), ...(old.length ? { past: old } : {}),
  };
}

/** What was kept, the latest first; anything that does not read as a sitting is left out, and one PDF has one. */
export function readSittings(raw: unknown): Sitting[] {
  const { items } = rec(raw), seen = new Set<string>();
  return (Array.isArray(items) ? items.slice(0, MAX_KEPT * 2) : []).flatMap((x) => {
    const s = sittingOf(x);
    if (!s || seen.has(s.path)) return [];
    seen.add(s.path);
    return [s];
  }).slice(0, MAX_KEPT);
}
export const writeSittings = (items: readonly Sitting[]) => ({ v: 1, items: items.slice(0, MAX_KEPT) });

/** `next` in place of what was kept for its PDF, which leaves its id behind. */
export function keepSitting(items: readonly Sitting[], next: Sitting): Sitting[] {
  const had = items.find((s) => s.path === next.path);
  const past = [...new Set([...(had && had.id !== next.id ? [had.id] : []), ...(next.past ?? []), ...(had?.past ?? [])])].filter((id) => id !== next.id).slice(0, MAX_PAST);
  const { past: _, ...rest } = next;
  return [{ ...rest, ...(past.length ? { past } : {}) }, ...items.filter((s) => s.path !== next.path)].slice(0, MAX_KEPT);
}
/** The ribbon of the PDF at `from` taken to `to` (home/carryMarks.ts); null when there is none, or that one has its own. */
export const moveSitting = (items: Sitting[], from: string, to: string): Sitting[] | null =>
  items.some((s) => s.path === from) && !items.some((s) => s.path === to) ? items.map((s) => (s.path === from ? { ...s, path: to } : s)) : null;
/** The PDF an event's sitting was for. */
export const sittingPath = (items: readonly Sitting[], id: string): string | null => items.find((s) => s.id === id || s.past?.includes(id))?.path ?? null;

/** A kept sitting on the PDF as it is now: one that has become shorter ends the sitting at its last page. */
export const fitted = (s: Sitting | undefined, pages: number): Sitting | null => (!s || s.from > pages ? null : s.stop > pages ? { ...s, stop: pages } : s);
