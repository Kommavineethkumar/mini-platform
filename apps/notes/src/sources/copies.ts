// Copies of the web pages a note quotes, without a view: what is asked of Articles, which keeps them as saved pages, and what is said
// about each. Articles is where a page is kept to be read again without its site, with a list, a size and a way to remove it; the
// Browser's Read later puts its own copies there too, so a page is never kept twice. Only the page's address and the quotes go there,
// and only counts and dates come back (articles.copies.*, apps/articles/src/core/copies.ts).
import { mini } from "@mini/sdk";
import type { ListedSource } from "./list";

export const ARTICLES = "dev.mini.articles";
const LIST = "articles.copies.list.v1", KEEP = "articles.copies.keep.v1", CHECK = "articles.copies.check.v1";
/** Pages asked about in one call: Articles' own limit. */
const AT_ONCE = 200;

const STOPS = ["sign_in", "gone", "no_answer", "busy", "pdf", "file", "empty", "not_public", "full", "not_allowed", "offline", "failed"] as const;
export type Stop = (typeof STOPS)[number];
export interface Copy { id: string; at: number; /** Quotes that are not in it. */ missing: number }
export interface Checked { /** By quote: the words are on the page now. Null when it could not be read. */ page: boolean[] | null; stop?: Stop; copy?: { id: string; at: number; has: boolean[] } }

/** Why a page has no copy or could not be read, in words. `open`: the person can still keep it from the Browser, as they see it there. */
export const STOP_WORDS: Record<Stop, { text: string; open?: true }> = {
  sign_in: { text: "The site did not let Mini read it. It may need you to sign in.", open: true },
  gone: { text: "There is no page at this address now." },
  no_answer: { text: "The site did not answer. Try again later." },
  busy: { text: "The site is not working right now. Try again later." },
  pdf: { text: "This is a PDF, not a page." },
  file: { text: "This is a file, not a page." },
  empty: { text: "Its words show only in the Browser.", open: true },
  not_public: { text: "This address is not on the public web." },
  full: { text: "Articles has no room for more pages. Remove one there first." },
  not_allowed: { text: "Articles is not allowed to read this page." },
  offline: { text: "You are offline. Try again when you have a connection." },
  failed: { text: "This did not work. Try again." },
};

type Page = Extract<ListedSource["open"], { kind: "page" }>;
export const pageOf = (s: ListedSource): Page | null => (s.open.kind === "page" ? s.open : null);
/** A PDF quoted by its address on the web: Reader can get it, and then it is a file here, which is better than a copy of its words. */
export const isWebPdf = (s: ListedSource, stop?: Stop): boolean => { const p = pageOf(s); return !!p && (stop === "pdf" || /\.pdf(?:$|[?#])/i.test(p.url)); };
/** The words taken from a source, as they are looked for. */
export const quotesOf = (s: ListedSource): string[] => s.quotes.map((q) => q.open.quote ?? q.quote.text);

// ------------------------------------------------------------------ asking Articles

export type Call = (action: string, input: unknown, signal?: AbortSignal) => Promise<unknown>;
const viaMini: Call = (action, input, signal) => mini.call(action, input, signal ? { signal } : undefined);
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const stopOf = (v: unknown): Stop | undefined => STOPS.find((s) => s === v);
const flags = (v: unknown, n: number): boolean[] | null => (Array.isArray(v) && v.length === n && v.every((x) => typeof x === "boolean") ? v : null);
const offline = (): boolean => typeof navigator !== "undefined" && navigator.onLine === false;

function copyOf(v: unknown): Copy | null {
  const c = rec(v);
  return typeof c.id === "string" && c.id && typeof c.at === "number" && c.at > 0 ? { id: c.id, at: c.at, missing: typeof c.missing === "number" ? c.missing : 0 } : null;
}

/** The copies there are, by source key. Null when Articles is not here, or is off: nothing about copies is then shown. */
export async function copiesOf(sources: readonly ListedSource[], call: Call = viaMini): Promise<ReadonlyMap<string, Copy> | null> {
  const asked = sources.flatMap((s) => { const p = pageOf(s); return p ? [{ key: s.key, url: p.url, quotes: quotesOf(s) }] : []; }), out = new Map<string, Copy>();
  try {
    for (let i = 0; i < asked.length; i += AT_ONCE) {
      const part = asked.slice(i, i + AT_ONCE), copies = rec(await call(LIST, { pages: part.map(({ url, quotes }) => ({ url, quotes })) })).copies;
      if (!Array.isArray(copies)) return null;
      for (const raw of copies) { const copy = copyOf(raw), at = part.find((p) => p.url === rec(raw).url); if (copy && at) out.set(at.key, copy); }
    }
    return out;
  } catch { return null; }
}

/** Keep a copy of one page. Never rejects: what stood in the way is the answer. */
export async function keepOne(s: ListedSource, newer: boolean, signal?: AbortSignal, call: Call = viaMini): Promise<{ copy: Copy } | { stop: Stop }> {
  const p = pageOf(s);
  if (!p) return { stop: "file" };
  if (offline()) return { stop: "offline" };
  try {
    const r = rec(await call(KEEP, { url: p.url, quotes: quotesOf(s), ...(newer ? { newer: true } : {}) }, signal)), copy = copyOf(r.copy);
    return copy ? { copy } : { stop: stopOf(r.stop) ?? "failed" };
  } catch { return { stop: offline() ? "offline" : "failed" }; }
}

/** Look for a source's quotes on its page and, where they are not there, in the kept copy. Never rejects. */
export async function checkOne(s: ListedSource, signal?: AbortSignal, call: Call = viaMini): Promise<Checked> {
  const p = pageOf(s), quotes = quotesOf(s);
  if (!p) return { page: null, stop: "file" };
  // Without a connection the page cannot be read, and Articles still looks in the copy.
  try {
    const r = rec(await call(CHECK, { url: p.url, quotes }, signal)), page = rec(r.page), c = rec(r.copy), has = flags(c.has, quotes.length), on = flags(page.has, quotes.length);
    return { page: on, ...(on ? {} : { stop: offline() ? "offline" as const : stopOf(page.stop) ?? "failed" }), ...(has && typeof c.id === "string" && typeof c.at === "number" ? { copy: { id: c.id, at: c.at, has } } : {}) };
  } catch { return { page: null, stop: "failed" }; }
}

/** The longest stretch of a quote with no quotation mark in it, in quotation marks: Articles then finds it as it stands, not word by word. */
export function phraseOf(quote: string): string {
  const part = quote.split(/["\u201c-\u201f\u00ab\u00bb\u2026]|\.{3}/).map((p) => p.replace(/\s+/g, " ").trim()).sort((a, b) => b.length - a.length)[0] ?? "";
  const cut = part.length > 120 ? part.slice(0, 120).replace(/\s+\S*$/, "") : part;
  return `"${cut}"`;
}

// ------------------------------------------------------------------ in words

export function dayOf(at: number, now = Date.now(), locale?: string): string {
  const d = new Date(at);
  return d.toLocaleDateString(locale, { day: "numeric", month: "long", ...(d.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) });
}
const quotes = (n: number): string => `${n} ${n === 1 ? "quote" : "quotes"}`;

/** Where one quote was found: on its page, only in the copy, or in neither. */
export type Found = "page" | "copy" | "none";
export const foundAt = (c: Checked, i: number): Found => (c.page?.[i] ? "page" : c.copy?.has[i] ? "copy" : "none");

/** What a check of one source says under it. */
export function checkWords(c: Checked, day: (at: number) => string = dayOf): string {
  const n = c.page?.length ?? c.copy?.has.length ?? 0, places = Array.from({ length: n }, (_, i) => foundAt(c, i));
  const inCopy = places.filter((p) => p === "copy").length, none = places.filter((p) => p === "none").length;
  if (c.page && !inCopy && !none) return n === 1 ? "The quote is still on the page." : `All ${quotes(n)} are still on the page.`;
  const where = (at: number) => `your copy from ${day(at)}`;
  if (!c.page && c.copy) return `${STOP_WORDS[c.stop ?? "failed"].text} ${inCopy && none ? `${inCopy} of ${quotes(n)} ${inCopy === 1 ? "is" : "are"}` : n === 1 ? "The quote is" : "The quotes are"}${inCopy ? "" : " not"} in ${where(c.copy.at)}${inCopy ? "" : " either"}.`;
  const lead = c.page ? `${inCopy + none === n ? (n === 1 ? "The quote is" : "The quotes are") : `${quotes(inCopy + none)} ${inCopy + none === 1 ? "is" : "are"}`} not on the page now.` : STOP_WORDS[c.stop ?? "failed"].text;
  if (!c.copy) return `${lead} There is no copy to look in.`;
  const of = inCopy + none, copy = where(c.copy.at);
  const then = !none ? `${of === 1 ? "It is" : "They are"} in ${copy}.` : !inCopy ? `${of === 1 ? "It is" : "They are"} not in ${copy} either.` : `${inCopy} of ${of} ${inCopy === 1 ? "is" : "are"} in ${copy}.`;
  return `${lead} ${then}`;
}

/** The check as a whole, for the foot of the panel. */
export function checkedAll(results: Iterable<Checked>): string {
  let page = 0, copy = 0, none = 0, unread = 0;
  for (const c of results) if (!c.page && !c.copy) unread++; else for (let i = 0; i < (c.page?.length ?? c.copy?.has.length ?? 0); i++) { const at = foundAt(c, i); if (at === "page") page++; else if (at === "copy") copy++; else none++; }
  // A page that could not be read and has no copy says nothing about its quotes, so they are not counted as not found.
  const parts = [page && `${quotes(page)} still on ${page === 1 ? "its page" : "their pages"}`, copy && `${copy} only in your copy`, none && `${none} not found`].filter(Boolean);
  const rest = unread && `${unread} ${unread === 1 ? "page" : "pages"} could not be read.`;
  return parts.length ? [`${parts.join(", ")}.`, rest].filter(Boolean).join(" ") : "No page could be read. Each one says why.";
}

/** What keeping came to, for the foot of the panel. */
export function keptWords(kept: number, not: number): string {
  const copies = (n: number) => `${n} ${n === 1 ? "copy" : "copies"}`;
  return !not ? `${copies(kept)} kept on this device, in Articles.` : kept ? `${copies(kept)} kept. ${not} could not be kept, and each one says why.` : not === 1 ? "The page could not be kept. It says why." : "None could be kept. Each one says why.";
}
