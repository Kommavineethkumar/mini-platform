// Find pages by what they said (Labs, `labsPageWords`; docs/design/find-by-words.md): where the words are kept. The Browser's own
// storage.kv, so sealed on this device, per workspace, and out of reach of agents and other apps. Three kinds of rows:
//
//   browser.pageWords.i.<0-f>   which pages are kept (their key, site, size, when read), in sixteen parts so that keeping one page
//                               writes one small part
//   browser.pageWords.p.<key>   a page: address, title and its text as it was read
//   browser.pageWords.w.<key>   the same page's different words, which is all a search has to load
//
// The first is what counts: a page it does not name is not found, and is cleaned up. The host may delete old p and w rows itself
// (its history retention, crates/mini-host/src/retention.rs) and everything under the prefix (Delete browsing data).
import { normalisePageUrl, siteOf, snapshotKey, type SnapshotKv } from "./lookAgain";
import { wordList, type Listed } from "./pageWords";

export const WORDS_PREFIX = "browser.pageWords.";
const PARTS = "0123456789abcdef";
/** Which part a page is in: taken from all of its key, whose first letters are alike for pages with like addresses. */
const partOf = (k: string): string => { let n = 0; for (const c of k) n ^= Number.parseInt(c, 16); return PARTS[n & 15] ?? "0"; };
const partKey = (k: string) => `${WORDS_PREFIX}i.${partOf(k)}`;
const pageKey = (k: string) => `${WORDS_PREFIX}p.${partOf(k)}${k}`;
const wordsKey = (k: string) => `${WORDS_PREFIX}w.${partOf(k)}${k}`;
/** The page a row of words is of, by the row's name. */
const ofWords = (key: string) => key.slice(`${WORDS_PREFIX}w.`.length + 1);
const isKey = (k: unknown): k is string => typeof k === "string" && /^[0-9a-f]{16}$/.test(k);

/** Most text kept of one page, most pages, and most space for all of them (bytes, words included). The ones read longest ago go first. */
export const WORDS_LIMITS = { chars: 60_000, pages: 5000, bytes: 64_000_000 };
export type WordsLimits = typeof WORDS_LIMITS;

/** One kept page in the list. `v`: the visit in History it was read in, so deleting that visit takes it along (core/lookAgainHistoryTie.ts). */
export interface KeptRow { k: string; h: string; seen: number; size: number; v?: number }
/** A page as it was read. */
export interface KeptPageText { url: string; title: string; seen: number; text: string; profile?: string }
export interface Capture { url: string; title: string; text: string; profile?: string; visit?: number }

export interface WordsKv extends SnapshotKv {
  /** Rows whose key starts with `prefix`, at most `limit`. Not through the SDK's short memory: these are many and large. */
  rows(prefix: string, limit: number): Promise<{ key: string; value: unknown }[]>;
}

function readRows(raw: unknown): KeptRow[] {
  const list = raw && typeof raw === "object" && Array.isArray((raw as { rows?: unknown }).rows) ? (raw as { rows: unknown[] }).rows : [];
  const out: KeptRow[] = [];
  for (const r of list as Partial<KeptRow>[]) {
    if (r && isKey(r.k) && typeof r.h === "string" && Number.isFinite(r.seen) && Number.isFinite(r.size)) {
      out.push({ k: r.k, h: r.h, seen: r.seen as number, size: r.size as number, ...(Number.isFinite(r.v) ? { v: r.v as number } : {}) });
    }
  }
  return out;
}
function readListed(k: string, raw: unknown): Listed | null {
  const r = raw as Partial<Listed> | null;
  if (!r || typeof r !== "object" || typeof r.url !== "string" || typeof r.title !== "string" || typeof r.words !== "string" || !Number.isFinite(r.seen)) return null;
  return { k, url: r.url, title: r.title, words: r.words, seen: r.seen as number, ...(typeof r.profile === "string" ? { profile: r.profile } : {}) };
}
function readPage(raw: unknown): KeptPageText | undefined {
  const r = raw as Partial<KeptPageText> | null;
  if (!r || typeof r !== "object" || typeof r.url !== "string" || typeof r.title !== "string" || typeof r.text !== "string" || !Number.isFinite(r.seen)) return undefined;
  return { url: r.url, title: r.title, text: r.text, seen: r.seen as number, ...(typeof r.profile === "string" ? { profile: r.profile } : {}) };
}

/** The rows of one part that stay: the ones read last, within this part's share of the limits. */
export function withinShare(rows: readonly KeptRow[], limits: WordsLimits): { keep: KeptRow[]; drop: string[] } {
  const keep: KeptRow[] = [], drop: string[] = [];
  let bytes = 0;
  for (const r of [...rows].sort((a, b) => b.seen - a.seen)) {
    if (keep.length < Math.ceil(limits.pages / PARTS.length) && bytes + r.size <= limits.bytes / PARTS.length) { keep.push(r); bytes += r.size; } else drop.push(r.k);
  }
  return { keep, drop };
}

const bytesOf = (s: string) => new TextEncoder().encode(s).length;

export interface PageWordsStore {
  /** Keep what a page says now, in place of what it said before. False when it was not kept. */
  record(c: Capture): Promise<boolean>;
  read(url: string, profile?: string): Promise<KeptPageText | undefined>;
  /** Every kept page's words, to search in. */
  words(): Promise<Listed[]>;
  texts(keys: readonly string[]): Promise<Map<string, KeptPageText>>;
  size(): Promise<{ pages: number; bytes: number }>;
  /** Forget the pages `gone` picks. Answers their keys. */
  forget(gone: (r: KeptRow) => boolean): Promise<string[]>;
  forgetPages(pages: readonly { url: string; profile?: string }[]): Promise<void>;
  forgetSite(host: string): Promise<void>;
  forgetAll(): Promise<void>;
}

export function createPageWordsStore(o: { kv: WordsKv; enabled: () => boolean; now?: () => number; limits?: Partial<WordsLimits> }): PageWordsStore {
  const { kv, enabled } = o, now = o.now ?? Date.now, limits = { ...WORDS_LIMITS, ...o.limits };
  // One write at a time from this view, so that nothing forgotten is written again by a page still being kept.
  let queue: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(fn: () => Promise<T>): Promise<T> => { const p = queue.then(fn, fn); queue = p.catch(() => {}); return p; };

  const drop = async (all: readonly string[]) => {
    if (!kv.deleteMany) { for (const k of all) await kv.delete(k); return; }
    for (let i = 0; i < all.length; i += 400) await kv.deleteMany(all.slice(i, i + 400));
  };
  const remove = (keys: readonly string[]) => drop(keys.flatMap((k) => [pageKey(k), wordsKey(k)]));
  /** Change one part of the list, with compare-and-swap where the host has it: two Browser views may keep pages at once. */
  async function change(key: string, fn: (rows: KeptRow[]) => KeptRow[]): Promise<void> {
    for (let i = 0; i < 5; i++) {
      const raw = await kv.get<unknown>(key), rows = readRows(raw), next = { v: 1, rows: fn(rows) };
      if (JSON.stringify(rows) === JSON.stringify(next.rows)) return;
      const swapped = await kv.compareExchange?.(key, raw, next);
      if (swapped === undefined) await kv.set(key, next);
      if (swapped !== false) return;
    }
    throw new Error("The list of kept pages kept changing while saving.");
  }
  const parts = async (): Promise<KeptRow[]> => (await kv.rows(`${WORDS_PREFIX}i.`, PARTS.length)).flatMap((r) => readRows(r.value));
  async function forget(gone: (r: KeptRow) => boolean): Promise<string[]> {
    const rows = await parts(), out: string[] = [];
    for (const c of new Set(rows.filter(gone).map((r) => partKey(r.k)))) {
      // Judged again as it is written: another view may have read the page again meanwhile.
      let went: string[] = [];
      await change(c, (list) => { went = list.filter(gone).map((r) => r.k); return list.filter((r) => !went.includes(r.k)); });
      out.push(...went);
    }
    await remove(out);
    return out;
  }

  return {
    record: (c) => inTurn(async () => {
      const url = normalisePageUrl(c.url), h = url && siteOf(url);
      if (!url || !h || !enabled()) return false;
      const k = snapshotKey(url, c.profile), seen = now();
      const text = c.text.length > limits.chars ? c.text.slice(0, limits.chars) : c.text;
      const title = c.title.slice(0, 300), who = { url, title, seen, ...(c.profile ? { profile: c.profile } : {}) };
      const words = wordList(title, text);
      await kv.set(pageKey(k), { ...who, text });
      await kv.set(wordsKey(k), { ...who, words });
      let over: string[] = [];
      await change(partKey(k), (rows) => {
        const had = rows.find((r) => r.k === k)?.v, v = Math.max(had ?? -Infinity, c.visit ?? -Infinity);
        const r = withinShare([{ k, h, seen, size: bytesOf(text) + bytesOf(words), ...(Number.isFinite(v) ? { v } : {}) }, ...rows.filter((x) => x.k !== k)], limits);
        over = r.drop;
        return r.keep;
      });
      // The switch went off, or everything was forgotten elsewhere, while this was written.
      if (!enabled()) { over.push(k); await change(partKey(k), (rows) => rows.filter((r) => r.k !== k)); }
      if (over.length) await remove(over);
      return !over.includes(k);
    }),
    async read(url, profile) {
      const u = normalisePageUrl(url);
      if (!u) return undefined;
      const k = snapshotKey(u, profile);
      const [page, list] = await Promise.all([kv.get<unknown>(pageKey(k)), kv.get<unknown>(partKey(k))]);
      const p = readPage(page);
      return p && p.url === u && (p.profile ?? "") === (profile ?? "") && readRows(list).some((r) => r.k === k) ? p : undefined;
    },
    async words() {
      const [rows, ...lists] = await Promise.all([parts(), ...[...PARTS].map((c) => kv.rows(`${WORDS_PREFIX}w.${c}`, 2000))]);
      const kept = new Map(rows.map((r) => [r.k, r])), out: Listed[] = [], stray: string[] = [];
      for (const { key, value } of lists.flat()) {
        const k = ofWords(key), p = isKey(k) ? readListed(k, value) : null;
        if (p && kept.delete(k)) out.push(p);
        // Not named by the list: a page being kept right now, or what is left of one that was forgotten.
        else if (!p || now() - p.seen > 600_000) stray.push(key, key.replace(".w.", ".p."));
      }
      // What the list names and is not there was deleted by the host. Neither is waited for.
      if (stray.length) void inTurn(() => drop(stray)).catch(() => {});
      if (kept.size) void inTurn(() => forget((r) => kept.has(r.k) && now() - r.seen > 600_000)).catch(() => {});
      return out;
    },
    async texts(keys) {
      const out = new Map<string, KeptPageText>();
      await Promise.all(keys.map(async (k) => { const p = readPage(await kv.get<unknown>(pageKey(k))); if (p) out.set(k, p); }));
      return out;
    },
    async size() {
      const rows = await parts();
      return { pages: rows.length, bytes: rows.reduce((n, r) => n + r.size, 0) };
    },
    forget: (gone) => inTurn(() => forget(gone)),
    forgetPages: (pages) => inTurn(async () => {
      const ks = new Set(pages.flatMap((p) => { const u = normalisePageUrl(p.url); return u ? [snapshotKey(u, p.profile || undefined)] : []; }));
      if (ks.size) await forget((r) => ks.has(r.k));
    }),
    forgetSite: (host) => inTurn(async () => { await forget((r) => r.h === host || r.h.endsWith(`.${host}`)); }),
    forgetAll: () => inTurn(async () => {
      // The list first, so a view that searches now finds nothing, then every key under the prefix, listed or not.
      const keys = await kv.list(WORDS_PREFIX);
      await drop([...keys].sort((a, b) => Number(b.includes(".i.")) - Number(a.includes(".i."))));
    }),
  };
}
