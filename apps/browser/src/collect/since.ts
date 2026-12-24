// Save what's on this page (Labs, `labsCollect`): coming back to a page. What Mini remembers of a save is short marks of the files that
// were on the page (never their addresses or names), so that it can say next time which are new and which changed. Pure.
import type { Found, Item } from "./found";
import { everything, keyOf } from "./found";

/** What a site says about a file without sending it. `at`: when it was last changed. */
export interface Facts { size?: number; at?: number }
export interface Remembered {
  v: 1;
  at: number;
  /** The folder it went into. */
  folder: string;
  /** How far the numbers in front of the names went; 0 for none. */
  n: number;
  /** A mark for each file that was on the page: what it was like then, and "s:" in front when it was saved. */
  files: Record<string, string>;
}
export type News = "new" | "changed" | "saved" | "seen";

/** A short mark of some words: enough to know them again, not to read them. */
export function mark(s: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
export const PAGES_PREFIX = "browser.savedFrom:";
/** Pages remembered at once, the newest ones. */
export const PAGES_KEPT = 60;
export const pageKey = (url: string): string => PAGES_PREFIX + mark(keyOf(url));
const likeNow = (f: Facts | undefined): string => (f && (f.size || f.at) ? `${f.size ?? ""}/${f.at ?? ""}` : "");

export function readRemembered(v: unknown): Remembered | null {
  if (typeof v !== "object" || v === null) return null;
  const r = v as Partial<Remembered>;
  if (r.v !== 1 || typeof r.at !== "number" || !Number.isFinite(r.at) || typeof r.folder !== "string" || typeof r.files !== "object" || r.files === null || Array.isArray(r.files)) return null;
  return { v: 1, at: r.at, folder: r.folder, n: typeof r.n === "number" && r.n > 0 ? Math.floor(r.n) : 0, files: Object.fromEntries(Object.entries(r.files).filter((e): e is [string, string] => typeof e[1] === "string").slice(0, 2000)) };
}

/** What each file is, held against last time. A file that was there and was not picked then is no news either. */
export function newsOf(f: Found, was: Remembered, facts: Readonly<Record<string, Facts>>): Record<string, News> {
  const out: Record<string, News> = {};
  for (const x of everything(f)) {
    const had = Object.hasOwn(was.files, mark(x.key)) ? was.files[mark(x.key)] : undefined, now = likeNow(facts[x.key]);
    if (had === undefined) { out[x.key] = "new"; continue; }
    const saved = had.startsWith("s:"), then = had.replace(/^s:/, "");
    // Only a file that was saved can be out of date, and only when the site says how it was both times.
    out[x.key] = saved && then && now && then !== now ? "changed" : saved ? "saved" : "seen";
  }
  return out;
}
/** Ticked when the person comes back: what is new among the kinds they took before, and what changed. Never something that runs. */
export function ticksBack(f: Found, news: Readonly<Record<string, News>>): Set<string> {
  const kinds = new Set(everything(f).filter((x) => news[x.key] === "saved" || news[x.key] === "changed").map((x) => x.kind));
  return new Set(everything(f).filter((x) => !x.program && (news[x.key] === "changed" || (news[x.key] === "new" && (kinds.has(x.kind) || !kinds.size || x.kind === "documents")))).map((x) => x.key));
}

/** What to remember after a save. What was ticked and did not arrive stays out, so it is new again next time. */
export function remember(was: Remembered | null, f: Found, o: { at: number; folder: string; n: number; saved: ReadonlySet<string>; missed: ReadonlySet<string>; facts: Readonly<Record<string, Facts>> }): Remembered {
  const files: Record<string, string> = { ...(was?.files ?? {}) };
  for (const x of everything(f)) {
    const k = mark(x.key), had = Object.hasOwn(files, k) ? files[k] : undefined;
    if (o.saved.has(x.key)) files[k] = `s:${likeNow(o.facts[x.key])}`;
    else if (o.missed.has(x.key)) { if (had === undefined) delete files[k]; }
    else if (had === undefined) files[k] = "";
  }
  return { v: 1, at: o.at, folder: o.folder, n: o.n, files };
}

export const countOf = (news: Readonly<Record<string, News>>, items: readonly Item[], what: News): number => items.filter((x) => news[x.key] === what).length;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** "3 new since 12 December", "2 new and 1 changed since 12 December", "Nothing new since 12 December". */
export function newsLine(news: Readonly<Record<string, News>>, items: readonly Item[], day: string): string {
  const fresh = countOf(news, items, "new"), changed = countOf(news, items, "changed");
  const said = [fresh ? `${fresh} new` : "", changed ? `${changed} changed` : ""].filter(Boolean).join(" and ");
  return `${said || "Nothing new"} since ${day}`;
}
/** "12 December", with the year once it is another one. */
export function dayWords(at: number, now: number, locale?: string): string {
  const d = new Date(at), same = d.getFullYear() === new Date(now).getFullYear();
  if (d.toDateString() === new Date(now).toDateString()) return "earlier today";
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", ...(same ? {} : { year: "numeric" }) }).format(d);
}
export { plural };
