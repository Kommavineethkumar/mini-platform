// A PDF's home: what the Reader knows of a workspace PDF apart from its pages. Where on the web it came from (the Browser says so
// when it hands a download over), a fingerprint of the file, and the paths it had before. Everything else the Reader keeps for a
// PDF (excerpts, recall, pins, the page reached) is kept by path, so a file renamed or moved in Files would leave it all behind:
// the fingerprint finds the same file at its new path (useHome.ts carries the rest over, carry.ts), and the list of old paths
// lets a quote in Notes or a map in Canvas that names the old one still open it.
//
// Kept in the Reader's own storage on this device, one key per workspace, at most MAX_PDFS files and MAX_WEIGHT in all. One action reads it, for the
// Browser acting for the person: which PDFs came from which page (../pageLinks.ts). An address is read with `parseSource`, so it
// holds no session, user name or password (docs/design/sources.md). Pure: no DOM, no host.
import { parseSource } from "@mini/sdk";
import type { PlacesKv } from "../place";
import { mustRead } from "../stored";
import { asideOf, isDoc } from "./another";

export const HOME_PREFIX = "mini.reader.home.v1:";
export const homeKey = (workspace: string): string => `${HOME_PREFIX}${encodeURIComponent(workspace)}`;

export const MAX_PDFS = 2000, MAX_MOVED = 1000;
/** Storage holds 1 MB under one key, and long paths fill it sooner than the numbers above. */
export const MAX_WEIGHT = 700_000, MAX_PAIRS_WEIGHT = 120_000;
const weights = new WeakMap<object, number>();
/** What an entry takes of it: any letter that is not a plain Latin one counts as three bytes. */
function weigh(v: PdfHome | Moved): number {
  let n = weights.get(v);
  if (n === undefined) { n = JSON.stringify(v).replace(/[^\0-\x7f]/g, "...").length + 1; weights.set(v, n); }
  return n;
}
const within = <T extends PdfHome | Moved>(all: readonly T[], most: number): T[] => { let left = most; return all.filter((x) => { left -= weigh(x); return left >= 0; }); };
const MAX_PATH = 900;

/** The page of the web a PDF came from. */
export interface WebHome { url: string; title?: string }
export interface PdfHome { path: string; /** The file's fingerprint (`printOf`), once it was opened. */ print?: string; /** Which document it is (another.ts), once it was opened. */ doc?: string; web?: WebHome; /** When it was last opened (ms). */ at: number }
export interface Moved { from: string; to: string }
export interface Home {
  pdfs: PdfHome[];
  /** Paths PDFs had before, and where each is now. */
  moved: Moved[];
  /** Files the person said are not the same one (Undo): never put together again without being asked. */
  apart: Moved[];
}
export const EMPTY_HOME: Home = { pdfs: [], moved: [], apart: [] };

/** A page of the web as another app named it, or null: any other kind of source, or an address that cannot be kept. */
export function webHome(raw: unknown): WebHome | null {
  const s = raw && typeof raw === "object" ? parseSource(raw) : null;
  return s?.kind === "page" ? { url: s.url, ...(s.title ? { title: s.title } : {}) } : null;
}
/** What an `open.file` hand-off says of where its file is from (CONTRACT.md, `source`), or null. */
export function arrivedFrom(raw: unknown): WebHome | null {
  const o = (raw && typeof raw === "object" ? raw : {}) as { path?: unknown; source?: unknown; data?: unknown };
  const d = typeof o.path === "string" ? o : ((o.data && typeof o.data === "object" ? o.data : {}) as { source?: unknown });
  return webHome(d.source);
}
/** The site, for words: "example.org". */
export const siteOf = (url: string): string => url.replace(/^https?:\/\/(www\.)?/i, "").split(/[/?#]/)[0] ?? "";

const path = (v: unknown): string => (typeof v === "string" && v.length > 0 && v.length <= MAX_PATH ? v : "");
const pairs = (v: unknown): Moved[] => (Array.isArray(v) ? v : []).flatMap((m: { from?: unknown; to?: unknown } | null) => {
  const from = path(m?.from), to = path(m?.to);
  return from && to && from !== to ? [{ from, to }] : [];
}).slice(0, MAX_MOVED);

/** What was stored, each entry checked on its own: a bad one is left out, never the lot. */
export function readHome(raw: unknown): Home {
  const r = raw as { v?: unknown; pdfs?: unknown; moved?: unknown; apart?: unknown } | null | undefined;
  if (!r || typeof r !== "object" || r.v !== 1) return EMPTY_HOME;
  const seen = new Set<string>();
  const pdfs = (Array.isArray(r.pdfs) ? r.pdfs : []).flatMap((p: Partial<PdfHome> | null): PdfHome[] => {
    const at = path(p?.path);
    if (!at || seen.has(at)) return [];
    seen.add(at);
    const web = p?.web ? webHome({ kind: "page", url: p.web.url, title: p.web.title }) : null;
    return [{ path: at, at: typeof p?.at === "number" && Number.isFinite(p.at) ? p.at : 0, ...(typeof p?.print === "string" && PRINT.test(p.print) ? { print: p.print } : {}), ...(isDoc(p?.doc) ? { doc: p.doc } : {}), ...(web ? { web } : {}) }];
  });
  return { pdfs: pdfs.slice(0, MAX_PDFS), moved: pairs(r.moved), apart: pairs(r.apart) };
}

export const homeOf = (h: Home, at: string): PdfHome | undefined => h.pdfs.find((p) => p.path === at);

/** The PDF at `at` changed, first in the list. When there is no room the one opened longest ago goes, one with a web address last. */
function put(h: Home, next: PdfHome): Home {
  let pdfs = [next, ...h.pdfs.filter((p) => p.path !== next.path)], heavy = pdfs.reduce((n, p) => n + weigh(p), 0);
  while (pdfs.length > MAX_PDFS || heavy > MAX_WEIGHT) {
    const old = pdfs.slice(1).reduce((a, b) => (!a.web === !b.web ? (b.at < a.at ? b : a) : b.web ? a : b));
    heavy -= weigh(old);
    pdfs = pdfs.filter((p) => p !== old);
  }
  return { ...h, pdfs };
}

const DAY = 86_400_000;
/** The PDF was opened with this fingerprint, and is this document. The same `Home` when that says nothing new, so nothing is written. */
export function withPrint(h: Home, at: string, print: string, now: number, doc: string | null = null): Home {
  const was = homeOf(h, at), is = doc ?? (was?.print === print ? was.doc : undefined);
  if (was?.print === print && was.doc === is && now - was.at < DAY) return h;
  const { doc: _old, ...rest } = was ?? { path: at };
  return put(h, { ...rest, print, at: now, ...(is ? { doc: is } : {}) });
}
/** What was kept for the document at `from` is at `to` now, where that document is known by its fingerprint. At `from` there is another. */
export function putAside(h: Home, from: string, to: string, now: number): Home {
  const was = homeOf(h, from);
  if (!was) return h;
  const { print, doc, ...rest } = was;
  return put(put(h, { ...rest, at: now }), { path: to, at: now, ...(print ? { print } : {}), ...(doc ? { doc } : {}) });
}
/** Where marks of earlier PDFs at `at` are, the one put away longest ago first. */
export const asidesOf = (h: Home, at: string): string[] => h.pdfs.filter((p) => asideOf(p.path) === at).sort((a, b) => a.at - b.at).map((p) => p.path);
export const without = (h: Home, at: string): Home => (homeOf(h, at) ? { ...h, pdfs: h.pdfs.filter((p) => p.path !== at) } : h);
/** Where the PDF is from; null takes it off. */
export function withWeb(h: Home, at: string, web: WebHome | null, now: number): Home {
  const was = homeOf(h, at), had = was?.web;
  if (web ? had?.url === web.url && had.title === web.title : !had) return h;
  const { web: _old, ...rest } = was ?? { path: at, at: now };
  return put(h, { ...rest, ...(web ? { web } : {}) });
}

/** The file that was at `from` is at `to` now: its web address goes along, and `from` leads to `to` from here on. */
export function relinked(h: Home, from: string, to: string, now: number): Home {
  const was = homeOf(h, from), is = homeOf(h, to);
  const web = is?.web ?? was?.web, print = is?.print ?? was?.print, doc = is?.print ? is.doc : was?.doc;
  const kept = put({ ...h, pdfs: h.pdfs.filter((p) => p.path !== from) }, { path: to, at: now, ...(print ? { print } : {}), ...(doc ? { doc } : {}), ...(web ? { web } : {}) });
  // Older paths go straight to the new one; and the new one is a file, not a path something else had.
  const older = h.moved.filter((m) => m.from !== from && m.from !== to).map((m) => (m.to === from ? { from: m.from, to } : m));
  return { ...kept, moved: within([{ from, to }, ...older].slice(0, MAX_MOVED), MAX_PAIRS_WEIGHT), apart: h.apart.filter((m) => !(m.from === from && m.to === to)) };
}

/** Undo `relinked`: `before` is the list as it was, and the two are not put together again by themselves. */
export function unlinked(h: Home, before: Home, from: string, to: string): Home {
  const old = homeOf(before, from), was = homeOf(before, to), now = homeOf(h, to);
  const pdfs = h.pdfs.filter((p) => p.path !== from && p.path !== to);
  const back: PdfHome | undefined = was ?? (now ? { path: to, at: now.at, ...(now.print ? { print: now.print } : {}), ...(now.doc ? { doc: now.doc } : {}) } : undefined);
  const again = new Set(before.moved.filter((m) => m.to === from).map((m) => m.from));
  return {
    pdfs: [...(back ? [back] : []), ...(old ? [old] : []), ...pdfs].slice(0, MAX_PDFS),
    moved: h.moved.filter((m) => m.from !== from).map((m) => (m.to === to && again.has(m.from) ? { from: m.from, to: from } : m)),
    apart: within([{ from, to }, ...h.apart.filter((m) => !(m.from === from && m.to === to))].slice(0, MAX_MOVED), MAX_PAIRS_WEIGHT),
  };
}

/** Where the PDF that was at `at` is now, or undefined. */
export const movedTo = (h: Home, at: string): string | undefined => h.moved.find((m) => m.from === at)?.to;

/**
 * Paths whose PDF may be the one now at `at`: the same fingerprint, the one opened last first; then the paths already known to
 * lead here (excerpts kept there while Study was off). `copies` are only the first kind: one still there makes `at` a copy.
 */
export function sameFile(h: Home, at: string, print: string | null): { copies: string[]; known: string[] } {
  const apart = new Set(h.apart.filter((m) => m.to === at).map((m) => m.from));
  return {
    copies: print ? h.pdfs.filter((p) => p.path !== at && p.print === print && !apart.has(p.path)).sort((a, b) => b.at - a.at).map((p) => p.path) : [],
    known: h.moved.filter((m) => m.to === at).map((m) => m.from),
  };
}

export async function loadHome(kv: PlacesKv, workspace: string): Promise<Home> { return readHome(await kv.get(homeKey(workspace), workspace)); }

/** Change what is kept on top of what is stored now, so two Reader panes do not undo each other. Nothing is written when nothing changed, or over what cannot be read. */
export async function updateHome(kv: PlacesKv, workspace: string, change: (h: Home) => Home): Promise<Home> {
  const key = homeKey(workspace);
  for (let attempt = 0; attempt < 5; attempt++) {
    const raw = await kv.get(key, workspace);
    mustRead(raw);
    const was = readHome(raw), next = change(was);
    if (next === was) return was;
    const swapped = kv.compareExchange ? await kv.compareExchange(key, raw ?? undefined, { v: 1, ...next }, workspace) : undefined;
    if (swapped === true) return next;
    if (swapped === undefined) { await kv.set(key, { v: 1, ...next }, workspace); return next; }
  }
  throw new Error("Another Reader pane kept changing what is kept about your PDFs. Try again.");
}

// ---------------------------------------------------------------- the fingerprint

/** How much of each end of a file is read for its fingerprint. */
export const PRINT_CHUNK = 64 * 1024;
const PRINT = /^[a-z0-9]{1,9}\.[a-z0-9]{1,48}$/;

/** A 53-bit hash (cyrb53): it tells files apart, it is no protection against one made to look the same. */
function hash(bytes: Uint8Array, seed: number): string {
  let a = 0xdeadbeef ^ seed, b = 0x41c6ce57 ^ seed;
  for (const c of bytes) { a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** A file's fingerprint from its size and both of its ends (which hold a PDF's own id and its table of objects). */
export const printOf = (size: number, head: Uint8Array, tail: Uint8Array): string => `${size.toString(36)}.${hash(head, 1)}${hash(tail, 2)}`;

/** The fingerprint of the file `read` reads, without reading a big one whole. */
export async function readPrint(size: number, read: (begin: number, end: number) => Promise<Uint8Array>): Promise<string> {
  const n = Math.min(size, PRINT_CHUNK);
  const [head, tail] = await Promise.all([read(0, n), read(size - n, size)]);
  return printOf(size, head, tail);
}
/** The size a fingerprint names, for passing over files of another size unread. */
export const sizeOf = (print: string): number => Number.parseInt(print.split(".")[0] ?? "", 36);
