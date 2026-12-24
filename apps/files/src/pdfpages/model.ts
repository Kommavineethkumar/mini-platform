// Join and split PDFs (Labs, `labsPdfPages`): the pages as they lie in the sheet, and every step that can be done to them.
// Pure: no imports of the host, no PDF.
import { nextFreeName } from "../core";

export type Turn = 0 | 90 | 180 | 270;
/** A page in the arrangement. The same page of a file may be in it twice, so each has a name of its own. */
export interface Page {
  id: string;
  /** Which file it comes from (`SourceInfo.id`), and which of its pages, from 0. */
  source: string; at: number;
  /** Clockwise, on top of how the file holds it. */
  turn: Turn;
  /** Taken out: still on screen, crossed, and not in the new PDF. */
  out?: true;
}
export const isPdfFile = (path: string): boolean => /\.pdf$/i.test(path);
export const isPicturePage = (path: string): boolean => /\.(png|jpe?g|webp|gif|avif|bmp|heic|heif)$/i.test(path);
export const canJoin = (path: string): boolean => isPdfFile(path) || isPicturePage(path);
export interface SourceInfo { id: string; name: string; kind: "pdf" | "picture"; pages: number }

/** More pages than this in one sheet would be slow to lay out and slower to look through. */
export const MOST_PAGES = 3000;

export const asPages = (source: SourceInfo, tag: string): Page[] => Array.from({ length: source.pages }, (_, at) => ({ id: `${source.id}.${at}.${tag}`, source: source.id, at, turn: 0 }));
export const kept = (pages: readonly Page[]): Page[] => pages.filter((page) => !page.out);

export type Ids = ReadonlySet<string>;
const turned = (turn: Turn, by: number): Turn => ((((turn + by) % 360) + 360) % 360) as Turn;
export const turnPages = (pages: readonly Page[], ids: Ids, by: 90 | -90): Page[] => pages.map((page) => ids.has(page.id) ? { ...page, turn: turned(page.turn, by) } : page);
export const setOut = (pages: readonly Page[], ids: Ids, out: boolean): Page[] => pages.map((page) => {
  if (!ids.has(page.id) || !!page.out === out) return page;
  const { out: _, ...rest } = page;
  return out ? { ...rest, out: true } : rest;
});
/** The pages in `ids`, together and in their own order, into the gap before what is at `gap` now (`pages.length`: the end). */
export function moveToGap(pages: readonly Page[], ids: Ids, gap: number): Page[] {
  const moving = pages.filter((page) => ids.has(page.id)), stay = (part: readonly Page[]) => part.filter((page) => !ids.has(page.id));
  return [...stay(pages.slice(0, gap)), ...moving, ...stay(pages.slice(gap))];
}
/** One place (or, up and down, one row) on: the chosen pages first come together, then the block goes `by` places. */
export function nudge(pages: readonly Page[], ids: Ids, by: number): Page[] {
  const rest = pages.filter((page) => !ids.has(page.id)), first = pages.findIndex((page) => ids.has(page.id));
  if (first < 0 || !rest.length) return [...pages];
  const together = pages.slice(first, first + ids.size).every((page) => ids.has(page.id));
  const before = pages.slice(0, first).length, to = Math.min(rest.length, Math.max(0, together || by < 0 ? before + by : before + 1));
  return [...rest.slice(0, to), ...pages.filter((page) => ids.has(page.id)), ...rest.slice(to)];
}
export const insertAt = (pages: readonly Page[], gap: number, more: readonly Page[]): Page[] => [...pages.slice(0, gap), ...more, ...pages.slice(gap)];
export const sameOrder = (a: readonly Page[], b: readonly Page[]): boolean => a.length === b.length && a.every((page, i) => { const other = b[i]; return page.id === other?.id && page.turn === other.turn && !!page.out === !!other.out; });

/** Every step, so each can be taken back. What was chosen comes back with it. */
export interface Steps { past: Page[][]; now: Page[]; next: Page[][] }
const KEPT_STEPS = 200;
export const begin = (pages: Page[]): Steps => ({ past: [], now: pages, next: [] });
export const step = (steps: Steps, next: Page[]): Steps => sameOrder(steps.now, next) ? steps : { past: [...steps.past, steps.now].slice(-KEPT_STEPS), now: next, next: [] };
export function back(steps: Steps): Steps {
  const last = steps.past.at(-1);
  return last ? { past: steps.past.slice(0, -1), now: last, next: [steps.now, ...steps.next] } : steps;
}
export function forth(steps: Steps): Steps {
  const [first, ...rest] = steps.next;
  return first ? { past: [...steps.past, steps.now], now: first, next: rest } : steps;
}

// Words.
export const pagesWord = (n: number): string => `${n.toLocaleString("en-US")} ${n === 1 ? "page" : "pages"}`;
export const stemOf = (name: string): string => name.replace(/\.[^.\s]{1,5}$/, "") || name;

/** Numbers from 1, as a person writes them: "4", "3-5", "1-2, 7". Nothing when they are too scattered to be worth a name. */
export function rangeWords(ats: readonly number[]): string | undefined {
  const runs: [number, number][] = [];
  for (const at of ats) { const run = runs.at(-1); if (run && at === run[1] + 1) run[1] = at; else runs.push([at, at]); }
  if (!runs.length || runs.length > 3) return undefined;
  return runs.map(([from, to]) => from === to ? `${from + 1}` : `${from + 1}-${to + 1}`).join(", ");
}

/** The longest a name may get, with room for a number and the ending. */
const LONGEST = 180;
const cut = (stem: string, room: number) => { const chars = [...stem]; return chars.length > room ? chars.slice(0, room).join("").trimEnd() : stem; };
/** The name filled in, without its ending: "Lease pages", "Lease pages 3-5", "Lease joined". Free among `taken`. */
export function offeredName(pages: readonly Page[], sources: ReadonlyMap<string, SourceInfo>, only: boolean, taken: Iterable<string>): string {
  const used = [...new Set(pages.map((page) => page.source))], first = sources.get(used[0] ?? "") ?? [...sources.values()][0];
  const stem = cut(stemOf(first?.name ?? "Pages"), LONGEST), range = only && used.length === 1 ? rangeWords(pages.map((page) => page.at)) : undefined;
  const words = used.length > 1 ? "joined" : range ? `${pages.length === 1 ? "page" : "pages"} ${range}` : "pages";
  return stemOf(nextFreeName(`${stem} ${words}.pdf`, taken));
}
export const fileNameOf = (name: string): string => `${name.trim().replace(/\.pdf$/i, "").trim()}.pdf`;

/** What the new PDF loses or changes, one sentence each. The first ones matter most. */
export interface Facts { signed?: boolean; form?: boolean; outline?: boolean; attached?: boolean; missing?: number; xfa?: boolean }
export function lostWords(used: readonly { name: string; facts: Facts }[]): { warn: string[]; quiet: string[] } {
  const named = (which: (facts: Facts) => unknown) => used.filter(({ facts }) => which(facts)).map(({ name }) => name);
  const list = (names: readonly string[]) => names.length > 2 ? `${names[0]} and ${names.length - 1} more` : names.join(" and ");
  const warn: string[] = [], quiet: string[] = [];
  const broken = named((f) => f.missing), signed = named((f) => f.signed), xfa = named((f) => f.xfa), outline = named((f) => f.outline), attached = named((f) => f.attached);
  if (broken.length) warn.push(`Parts of ${list(broken)} are missing or damaged. Some pages may be empty.`);
  if (signed.length) warn.push(`${list(signed)} ${signed.length === 1 ? "is" : "are"} signed. The signature will not hold in the new PDF. The original keeps it.`);
  if (xfa.length) quiet.push(`${list(xfa)} is a form that only some programs can fill in. The new PDF may not be fillable.`);
  if (outline.length) quiet.push("The list of contents is left out.");
  if (attached.length) quiet.push("Files attached to the PDF are left out.");
  return { warn, quiet };
}

export const linksWords = (links: number): string => links ? ` ${links === 1 ? "1 link" : `${links} links`} to pages that are not in it ${links === 1 ? "was" : "were"} left out.` : "";

/** Which page takes the place of the crossed ones: the number each page has in the new PDF, by id. */
export function numbers(pages: readonly Page[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const page of pages) if (!page.out) out.set(page.id, out.size + 1);
  return out;
}
