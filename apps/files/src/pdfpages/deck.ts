// Arrange PDF pages (Labs): the pages on the table, what can be done to them, what the new file is called, and the words
// that say it. Pure: no PDF and no screen in here.
import { nextFreeName } from "../core";
import { dayInName, monthOf } from "../inside/dates";
import { weakStem } from "../inside/weak";
import { folderTitle, pagesWord, photoType, sharedName, type Item } from "../papers/plan";
import { pathSafety } from "../policy";
import { splitEnding } from "../pick/names";
import type { Turn } from "./pdf/arrange";
import type { Seen } from "./see";

/** Pages on the table at once. More can't be looked over by a person, and each is drawn. */
export const MOST_PAGES = 600;
/** One file, and all of them together: they are held while the sheet is open. */
export const MOST_FILE = 200 * 1024 * 1024, MOST_ALL = 300 * 1024 * 1024;

export interface Source { id: string; path: string; name: string; /** How many pages it has. */ pages: number; /** Which colour its mark has, 0 to 7. */ hue: number }
export interface Page { id: string; source: string; /** Counted from 0. */ at: number; turn: Turn; /** Its place before anything was moved. */ home: number }
/** `pages` go in, in this order. `out` were left out. */
export interface Deck { pages: Page[]; out: Page[] }

export const stemOf = (name: string): string => splitEnding(name, "file")[0];
export const isPdf = (item: Pick<Item, "path" | "name" | "kind"> & { blocked?: boolean }): boolean => item.kind === "file" && /\.pdf$/i.test(item.name) && !item.blocked && !pathSafety(item.path).blocked;
export const canGoIn = (item: Pick<Item, "path" | "name" | "kind"> & { blocked?: boolean }): boolean => isPdf(item) || (item.kind === "file" && !!photoType(item.name) && !item.blocked && !pathSafety(item.path).blocked);

export const pagesOf = (source: Source, home: number): Page[] => [...Array(source.pages).keys()].map((at) => ({ id: `${source.id}:${at}`, source: source.id, at, turn: 0, home: home + at }));

// ---- changes ----

/** `ids`, in the order they are in, go to where `over` is: after it when they come from before it, as a hand would put them. */
export function moveTo(pages: readonly Page[], ids: ReadonlySet<string>, held: string, over: string): Page[] {
  if (ids.has(over)) return [...pages];
  const from = pages.findIndex((p) => p.id === held), to = pages.findIndex((p) => p.id === over);
  if (from < 0 || to < 0) return [...pages];
  const block = pages.filter((p) => ids.has(p.id)), rest = pages.filter((p) => !ids.has(p.id)), at = rest.findIndex((p) => p.id === over) + (to > from ? 1 : 0);
  return [...rest.slice(0, at), ...block, ...rest.slice(at)];
}
/** One place on or back; several go together, next to each other. */
export function step(pages: readonly Page[], ids: ReadonlySet<string>, by: 1 | -1): Page[] {
  const rest = pages.filter((p) => !ids.has(p.id)), block = pages.filter((p) => ids.has(p.id)), places = pages.flatMap((p, i) => (ids.has(p.id) ? [i] : []));
  if (!block.length || !rest.length) return [...pages];
  // How many of the others stand before them, one more or less.
  const together = places[places.length - 1] - places[0] === places.length - 1, before = (by > 0 && !together ? places[places.length - 1] - places.length + 1 : places[0]) + (together || by < 0 ? by : 0);
  const at = Math.min(rest.length, Math.max(0, before));
  return [...rest.slice(0, at), ...block, ...rest.slice(at)];
}
export const turn = (deck: Deck, ids: ReadonlySet<string>, by: Turn = 90): Deck => ({ ...deck, pages: deck.pages.map((p) => (ids.has(p.id) ? { ...p, turn: ((p.turn + by) % 360) as Turn } : p)) });
const byHome = (a: Page, b: Page) => a.home - b.home;
export const leaveOut = (deck: Deck, ids: ReadonlySet<string>): Deck => ({ pages: deck.pages.filter((p) => !ids.has(p.id)), out: [...deck.out, ...deck.pages.filter((p) => ids.has(p.id))].sort(byHome) });
export const keepOnly = (deck: Deck, ids: ReadonlySet<string>): Deck => leaveOut(deck, new Set(deck.pages.filter((p) => !ids.has(p.id)).map((p) => p.id)));
/** Back in, next to the page it came after, as long as that one is there. */
export function putBack(deck: Deck, id: string): Deck {
  const page = deck.out.find((p) => p.id === id);
  if (!page) return deck;
  const before = deck.pages.filter((p) => p.home < page.home).sort(byHome).at(-1), at = before ? deck.pages.indexOf(before) + 1 : 0;
  return { pages: [...deck.pages.slice(0, at), page, ...deck.pages.slice(at)], out: deck.out.filter((p) => p !== page) };
}
/** Everything between two pages, both in. */
export const between = (pages: readonly Page[], a: string, b: string): string[] => { const i = pages.findIndex((p) => p.id === a), k = pages.findIndex((p) => p.id === b); return i < 0 || k < 0 ? [b] : pages.slice(Math.min(i, k), Math.max(i, k) + 1).map((p) => p.id); };
/** Whether the new file would be the same as the one it is made from. */
export const unchanged = (deck: Deck, sources: readonly Source[]): boolean => sources.length === 1 && isPdf({ ...sources[0], kind: "file" }) && !deck.out.length && deck.pages.every((p, i) => p.at === i && !p.turn) && deck.pages.length === sources[0]?.pages;

// ---- numbers in words ----

export const listed = (items: readonly string[]): string => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
/** "page 4", "pages 2 to 4", "pages 1, 3 and 7", or how many when that is long. */
export function whichPages(numbers: readonly number[]): string {
  const [first = 0] = numbers, last = numbers.at(-1) ?? 0;
  if (numbers.length === 1) return `page ${first}`;
  if (numbers.length > 2 && numbers.every((n, i) => n === first + i)) return `pages ${first} to ${last}`;
  return numbers.length <= 4 ? `pages ${listed(numbers.map(String))}` : pagesWord(numbers.length);
}

// ---- the order of files, by their names ----

/** What a name says of when or where in a row its file belongs: a day, a month, a number after the same words. */
function rank(stems: readonly string[]): number[] | undefined {
  const days = stems.map((stem) => dayInName(stem)?.day);
  if (days.every((d) => !!d)) return days.map((d) => (d ? d.y * 400 + d.m * 32 + d.d : 0));
  const months = stems.map((stem) => {
    const month = stem.split(/[^\p{L}]+/u).map((word) => (word.length > 2 ? monthOf(word) : undefined)).find((m) => !!m), year = /(?<!\d)(?:19|20)\d\d(?!\d)/.exec(stem)?.[0], numeric = /(?<!\d)((?:19|20)\d\d)[-_. ](0[1-9]|1[0-2])(?!\d)/.exec(stem);
    return numeric ? { m: Number(numeric[2]), y: Number(numeric[1]) } : month ? { m: month, y: year ? Number(year) : 0 } : undefined;
  });
  if (months.every((m) => !!m) && new Set(months.map((m) => !!m?.y)).size === 1) return months.map((m) => (m ? m.y * 12 + m.m : 0));
  const counted = stems.map((stem) => /^(.*?)[\s_.(#-]*(\d{1,4})\)?$/.exec(stem));
  const [first] = counted;
  // The number has to follow words that all of them share, or it may count anything.
  if (first?.[1] && counted.every((m) => m?.[1].toLowerCase() === first[1].toLowerCase())) return counted.map((m) => Number(m?.[2]));
  return undefined;
}
/** The files in the order their names give, or nothing when the names say none. */
export function byName(sources: readonly Source[]): Source[] | undefined {
  const ranks = sources.length > 1 ? rank(sources.map((s) => stemOf(s.name))) : undefined;
  if (!ranks || new Set(ranks).size !== ranks.length) return undefined;
  return sources.map((s, i) => ({ s, rank: ranks[i] })).sort((a, b) => a.rank - b.rank).map(({ s }) => s);
}
/** The files as they come in the pages, or nothing once one is in several places. */
export function runs(pages: readonly Page[]): string[] | undefined {
  const order = pages.filter((p, i) => p.source !== pages[i - 1]?.source).map((p) => p.source);
  return new Set(order).size === order.length ? order : undefined;
}

// ---- what is offered, never done ----

export interface Hint { key: string; words: string; act: string; /** The pages it is about. */ ids: string[]; apply: (deck: Deck) => Deck; /** Said once it is done. */ done: string }

/** What is worth a word about these pages, the most useful first. */
export function hintsFor(deck: Deck, sources: readonly Source[], seen: ReadonlyMap<string, Seen>): Hint[] {
  const { pages } = deck, out: Hint[] = [], number = new Map(pages.map((p, i) => [p.id, i + 1])), key = (kind: string, ids: readonly string[]) => `${kind} ${[...ids].sort().join(" ")}`;
  const order = runs(pages), here = order?.map((id) => sources.find((s) => s.id === id)).filter((s) => !!s), sorted = here && byName(here);
  if (sorted && here?.some((s, i) => s !== sorted[i])) {
    const place = new Map(sorted.map((s, i) => [s.id, i])), shared = sharedName(sorted.map((s) => s.name)), say = sorted.map((s) => stemOf(s.name).slice(shared.length).replace(/^[\s_.,-]+/, "") || stemOf(s.name));
    out.push({ key: key("order", sorted.map((s) => s.id)), words: `By their names, ${sorted.length <= 4 ? `the order is ${listed(say)}` : `“${say[0]}” comes first and “${say[say.length - 1]}” last`}.`, act: "Put them in order", ids: [], done: "In order by name", apply: (was) => ({ ...was, pages: [...was.pages].sort((a, b) => (place.get(a.source) ?? 0) - (place.get(b.source) ?? 0)) }) });
  }
  const side = pages.filter((p) => { const s = seen.get(p.id)?.side; return s !== undefined && (s + p.turn) % 360 !== 0; });
  if (side.length) {
    const ids = side.map((p) => p.id), one = side.length === 1, over = side.every((p) => ((seen.get(p.id)?.side ?? 0) + p.turn) % 360 === 180);
    out.push({ key: key("side", ids), words: `${cap(whichPages(ids.map((id) => number.get(id) ?? 0)))} ${over ? (one ? "is upside down" : "are upside down") : one ? "lies on its side" : "lie on their side"}.`, act: one ? "Turn it" : "Turn them", ids, done: one ? "Turned" : `${side.length} pages turned`,
      apply: (was) => ({ ...was, pages: was.pages.map((p) => (ids.includes(p.id) ? { ...p, turn: ((360 - (seen.get(p.id)?.side ?? 0)) % 360) as Turn } : p)) }) });
  }
  const empty = pages.filter((p) => seen.get(p.id)?.empty);
  if (empty.length && empty.length < pages.length) {
    const ids = empty.map((p) => p.id), one = ids.length === 1;
    out.push({ key: key("empty", ids), words: `${cap(whichPages(ids.map((id) => number.get(id) ?? 0)))} ${one ? "is" : "are"} empty.`, act: one ? "Leave it out" : "Leave them out", ids, done: one ? "The empty page is left out" : "The empty pages are left out", apply: (was) => leaveOut(was, new Set(ids)) });
  }
  const first = new Map<string, Page>(), twice: [Page, Page][] = [];
  for (const page of pages) {
    const s = seen.get(page.id);
    if (!s || s.empty) continue;
    const had = first.get(s.print);
    if (had) twice.push([had, page]); else first.set(s.print, page);
  }
  if (twice.length) {
    const ids = twice.map(([, b]) => b.id), [[a, b]] = twice, one = ids.length === 1;
    out.push({ key: key("twice", ids), words: one ? `Page ${number.get(b.id)} is the same as page ${number.get(a.id)}.` : `${ids.length} pages are in here twice.`, act: one ? `Leave page ${number.get(b.id)} out` : "Keep one of each", ids, done: one ? "The second one is left out" : "One of each is kept", apply: (was) => leaveOut(was, new Set(ids)) });
  }
  return out;
}
const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

// ---- names ----

/** A name for the new file, with no ending, that nothing in the folder has. */
export function newName(deck: Deck, sources: readonly Source[], folder: string, inFolder: readonly string[]): string {
  const free = (stem: string) => stemOf(nextFreeName(`${stem}.pdf`, inFolder)), used = [...new Set(deck.pages.map((p) => p.source))].map((id) => sources.find((s) => s.id === id)).filter((s) => !!s), [one] = used;
  if (!one) return free("Pages");
  if (used.length === 1) {
    const stem = stemOf(one.name), numbers = deck.pages.map((p) => p.at + 1).sort((a, b) => a - b);
    if (one.pages === 1) return free(isPdf({ ...one, kind: "file" }) ? `${stem}, turned` : stem);
    return free(numbers.length === one.pages ? `${stem}, arranged` : `${stem}, ${whichPages(numbers)}`);
  }
  const stems = used.map((s) => stemOf(s.name)), shared = sharedName(used.map((s) => s.name)), rest = stems.map((stem) => stem.slice(shared.length).trim()), sorted = byName(used);
  // Three months of the same thing: "Statement October to December".
  if (shared && sorted?.every((s, i) => s === used[i]) && rest.every((r) => r.length > 2 && r.length <= 20 && /\p{L}/u.test(r) && r.split(/[^\p{L}]+/u).some((w) => w.length > 2 && !!monthOf(w)))) return free(`${shared} ${rest[0]} to ${rest.at(-1)}`);
  return free(shared || folderTitle(folder) || (weakStem(stems[0]) ? "Pages together" : `${stems[0]} and ${used.length - 1} more`));
}

// ---- several files ----

export type Cut = "each" | "marks" | "empty";
/** The pages of each new file. `marks` are the pages one starts with; empty pages between two are in neither. */
export function cutUp(pages: readonly Page[], how: Cut, marks: ReadonlySet<string>, empty: ReadonlySet<string>): Page[][] {
  if (how === "each") return pages.map((p) => [p]);
  const out: Page[][] = [[]];
  for (const page of pages) {
    if (how === "empty" ? empty.has(page.id) : marks.has(page.id)) { if (out.at(-1)?.length) out.push([]); }
    if (!(how === "empty" && empty.has(page.id))) out.at(-1)?.push(page);
  }
  return out.filter((part) => part.length);
}
/** What each of them is called: by the pages it has, counted as they lie now. */
export function partNames(parts: readonly (readonly Page[])[], pages: readonly Page[], stem: string): string[] {
  return parts.map((part) => { const first = pages.indexOf(part[0]) + 1, last = pages.indexOf(part[part.length - 1]) + 1; return `${stem}, ${first === last ? `page ${first}` : last === first + 1 ? `pages ${first} and ${last}` : `pages ${first} to ${last}`}.pdf`; });
}
export const filesWord = (n: number) => `${n} ${n === 1 ? "PDF" : "PDFs"}`;
