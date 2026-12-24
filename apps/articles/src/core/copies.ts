// Copies of the web pages a note quotes ("Keep copies" in Notes' Sources in this note), so that a quote can still be checked when its
// page has changed or gone. A copy is a saved page like any other: it is listed, read and removed under Saved, by the same limits.
//
// Notes asks and is answered in numbers: which pages have a copy, since when, and how many of the quotes are in it. The text of a page
// or a copy never leaves Articles. Nothing here runs by itself: a copy is made, and a page is read again, only on the person's press.
import { blocksFromElement, countWords } from "./blocks";
import { blocksText, cleanBlocks, jsonBytes } from "./cleanBlocks";
import { articleFromDocument, type PageArticle } from "./extract";
import { PAGE_MAX } from "./fetchPage";
import { hash } from "./hash";
import { ask, fail, SiteProblem, textOfAnswer, type Answer, type Ctx } from "./net";
import { pageDocument } from "./pageDom";
import { getPage, putPage } from "./saved";
import { change, get, type StoredPage } from "./store";
import { plainText } from "./text";
import { KEYS, LIMITS, type Block, type CopyOf, type PageStop, type QuotedPage } from "./types";
import { absolute, addressKey, withoutTracking } from "./url";

export const COPIES = { pages: 200, quotes: 200, quote: 2000 } as const;
/** Fewer words than this is a sign-in form or an empty shell its script would have filled, not a page to keep. */
const WORDS_MIN = 25;
/** With a box for a password, a page this short is there to sign in at. */
const SIGN_IN_WORDS = 150;

// ------------------------------------------------------------------ the words of a quote

/**
 * Words to compare: letters and figures alone, so that quotation marks, dashes, spaces and line breaks a page writes otherwise do
 * not count. The point in "5.5" stays, since 55 is another number. A note's mark ("[12]") is not part of the words.
 */
export const bare = (s: string): string =>
  s.normalize("NFKC").replace(/\[\s*(?:\d{1,3}|[a-z])\s*\]/gi, "").replace(/\ue000/g, "").replace(/(\d)[.,](?=\d)/g, "$1\ue000").toLowerCase().replace(/[^\p{L}\p{N}\p{M}\ue000]+/gu, "");

/** What a quote leaves out ("\u2026") may be anything: the parts it has, made bare. */
const partsOf = (quote: string): string[] => quote.split(/\u2026|\.{3}|\[\s*\]/).map(bare).filter(Boolean);
/** Whether the quote stands in a text already made `bare`. Its parts stand in their order. */
export function hasQuote(text: string, quote: string): boolean {
  const parts = partsOf(quote);
  if (!parts.length) return false;
  let at = 0;
  for (const p of parts) {
    const i = text.indexOf(p, at);
    if (i < 0) return false;
    at = i + p.length;
  }
  return true;
}
const found = (text: string, quotes: readonly string[]): boolean[] => { const all = bare(text); return quotes.map((q) => hasQuote(all, q)); };
const lost = (has: readonly boolean[]): number => has.filter((h) => !h).length;

// ------------------------------------------------------------------ what is asked

/** One page as Notes named it, checked. Throws for anything that is not a page on the web. */
export function quotedPage(raw: unknown): QuotedPage {
  const p = (raw && typeof raw === "object" ? raw : {}) as { url?: unknown; quotes?: unknown };
  const url = typeof p.url === "string" && p.url.length <= 4096 ? absolute(p.url) : undefined;
  if (!url) throw fail("invalid_input", "Only pages on the web can have a copy.");
  const quotes = Array.isArray(p.quotes) ? p.quotes.filter((q): q is string => typeof q === "string" && !!q.trim()).slice(0, COPIES.quotes).map((q) => q.slice(0, COPIES.quote)) : [];
  return { url: withoutTracking(url), quotes };
}
/** Several at once, each with the address as it was asked, which is the one its answer is known by. */
export function quotedPages(raw: unknown): (QuotedPage & { asked: string })[] {
  if (!Array.isArray(raw)) throw fail("invalid_input", "pages is a list of pages, each with its address and quotes.");
  return raw.slice(0, COPIES.pages).flatMap((p: { url?: unknown } | null) => { try { return [{ ...quotedPage(p), asked: String(p?.url) }]; } catch { return []; } });
}

const idFor = (url: string): string => `p${hash(addressKey(url))}`;
/** The copy the person has. One Articles made by itself goes again after some days, so it is none to count on. */
const copyAt = async (ctx: Ctx, url: string): Promise<StoredPage | null> => { const p = await get<StoredPage>(ctx, KEYS.saved(idFor(url))); return p && !p.auto ? p : null; };
const inCopy = async (ctx: Ctx, id: string, quotes: readonly string[]): Promise<boolean[]> => (quotes.length ? found(blocksText((await getPage(ctx, id)).body.blocks), quotes) : []);

// ------------------------------------------------------------------ the page as it is now

const stopFor = (status: number): PageStop | undefined =>
  status >= 200 && status < 300 ? undefined
    : status === 404 || status === 410 ? "gone"
    : status === 401 || status === 402 || status === 403 || status === 407 || status === 451 ? "sign_in"
    : status === 429 || status >= 500 ? "busy" : "gone";

interface Now { /** All words of the page, however long it is, its menus too. */ text: string; read: () => { article: PageArticle; /** Every block of the page. */ whole: () => Block[] } }
/** Characters looked through. The article itself is read from the first PAGE_MAX of them (core/fetchPage.ts). */
const LOOK_MAX = 8_000_000;

function readNow(a: Answer, url: string): Now | PageStop {
  const kind = (a.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (/^application\/(?:x-)?pdf$/.test(kind)) return "pdf";
  if (kind && !/^text\/(?:html|plain|xml)$|^application\/(?:xhtml\+)?xml$/.test(kind)) return "file";
  const raw = textOfAnswer(a);
  if (raw === undefined) return "file";
  const html = kind === "text/plain" ? `<pre>${raw.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</pre>` : raw, text = plainText(html.slice(0, LOOK_MAX));
  const words = countWords(text), signIn = words < SIGN_IN_WORDS && /<input\b[^>]*\btype\s*=\s*["']?password/i.test(html);
  if (signIn || words < WORDS_MIN) return signIn ? "sign_in" : "empty";
  return { text, read: () => {
    const doc = pageDocument(html.slice(0, PAGE_MAX)), at = a.url || url;
    return { article: articleFromDocument(doc, at), whole: () => (doc.body ? blocksFromElement(doc.body, at) : []) };
  } };
}

async function pageNow(ctx: Ctx, url: string): Promise<Now | PageStop> {
  try {
    const a = await ask(ctx, url, { accept: "text/html, application/xhtml+xml;q=0.9, text/plain;q=0.5" }, 25_000);
    return stopFor(a.status) ?? readNow(a, url);
  } catch (e) {
    if (e instanceof SiteProblem) return e.unreachable ? "no_answer" : "not_public";
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string" && /^capability_|^unauthorized$|^policy/.test(code)) return "not_allowed";
    throw e;
  }
}

// ------------------------------------------------------------------ the three answers

export async function listCopies(ctx: Ctx, pages: readonly (QuotedPage & { asked: string })[]): Promise<(CopyOf & { url: string })[]> {
  const out: (CopyOf & { url: string })[] = [];
  for (const { url, quotes, asked } of pages) {
    const copy = await copyAt(ctx, url);
    if (copy) out.push({ url: asked, id: copy.id, at: copy.savedAt, missing: lost(await inCopy(ctx, copy.id, quotes)) });
  }
  return out;
}

/** Pictures are left where they are: a copy is there for the words, and a page of pictures would take a hundred times the room. */
const withoutPictures = (blocks: readonly Block[]): Block[] => blocks.map((b): Block => { if (b.t !== "img") return b; const { pic: _pic, ...rest } = b; return rest; });

/** Words kept on each side of a quote that is put after the article. */
const AROUND = 25;
/** A quote with the words around it, from the plain text of a page; null when it is not there. */
export function passageOf(text: string, quote: string): string | null {
  const words = text.split(" "), ends: number[] = [];
  let all = "", from = 0;
  for (const w of words) { all += bare(w); ends.push(all.length); }
  /** The first word that ends after a place. */
  const wordAt = (place: number): number => { let low = 0, high = ends.length - 1; while (low < high) { const mid = (low + high) >> 1; if ((ends[mid] ?? 0) > place) high = mid; else low = mid + 1; } return low; };
  const out: string[] = [];
  for (const part of partsOf(quote)) {
    const i = all.indexOf(part, from);
    if (i < 0) return null;
    from = i + part.length;
    out.push(words.slice(Math.max(0, wordAt(i) - AROUND), wordAt(from - 1) + 1 + AROUND).join(" "));
  }
  return out.length ? out.join(" \u2026 ") : null;
}
/** Bytes a copy may take: under what one stored value holds. */
const COPY_BYTES = 850_000;
/** The article, cut where there is no more room, and after it the quotes it lacks: from beside it, or from far down a very long page. */
function withPassages(blocks: Block[], text: string, quotes: readonly string[]): Block[] {
  const has = found(blocksText(blocks), quotes), there = bare(text);
  const passages = quotes.flatMap((q, i): Block[] => { const p = !has[i] && hasQuote(there, q) ? passageOf(text, q) : null; return p ? [{ t: "p", spans: [{ text: p }] }] : []; });
  if (!passages.length) return blocks;
  const end: Block[] = [{ t: "h", level: 2, spans: [{ text: "Also on this page" }] }, ...passages], out = blocks.slice(0, LIMITS.blocks - end.length);
  for (let left = COPY_BYTES - jsonBytes(end), i = 0; i < out.length; i++) { left -= jsonBytes(out[i]) + 1; if (left < 0) out.length = i; }
  return [...out, ...end];
}

export async function keepCopy(ctx: Ctx, { url, quotes }: QuotedPage, newer = false): Promise<{ copy: CopyOf | null; stop?: PageStop }> {
  const id = idFor(url), there = await get<StoredPage>(ctx, KEYS.saved(id));
  // A copy says what the page said when it was kept, so a later press never puts another in its place unasked.
  if (there && !newer) {
    const missing = lost(await inCopy(ctx, id, quotes));
    if (!there.auto) return { copy: { id, at: there.savedAt, missing } };
    if (!missing) {
      const mine = await change<StoredPage>(ctx, KEYS.saved(id), (cur) => { if (!cur?.auto) return undefined; const { auto: _auto, ...rest } = cur; return { ...rest, cited: true }; });
      if (mine) return { copy: { id, at: mine.savedAt, missing } };
    }
  }
  const now = await pageNow(ctx, url);
  if (typeof now === "string") return { copy: null, stop: now };
  const { article, whole } = now.read();
  let blocks = cleanBlocks(withoutPictures(article.blocks));
  if (countWords(blocksText(blocks)) < WORDS_MIN) blocks = cleanBlocks(withoutPictures(whole()));
  blocks = cleanBlocks(withPassages(blocks, now.text, quotes));
  const missing = lost(found(blocksText(blocks), quotes));
  if (countWords(blocksText(blocks)) < WORDS_MIN) return { copy: null, stop: "empty" };
  try {
    const { page } = await putPage(ctx, { url, title: article.title, ...(article.site ? { site: article.site } : {}), ...(article.byline ? { byline: article.byline } : {}), blocks, picturesFound: 0, cited: true });
    return { copy: { id: page.id, at: page.savedAt, missing } };
  } catch (e) {
    const code = (e as { code?: unknown }).code;
    if (code === "conflict" || code === "quota_exceeded") return { copy: null, stop: "full" };
    throw e;
  }
}

export async function checkQuotes(ctx: Ctx, { url, quotes }: QuotedPage): Promise<{ page: { has: boolean[] } | { stop: PageStop }; copy?: { id: string; at: number; has: boolean[] } }> {
  const now = await pageNow(ctx, url), has = typeof now === "string" ? null : found(now.text, quotes);
  const page = has ? { has } : { stop: now as PageStop };
  if (has && !lost(has)) return { page };
  const copy = await copyAt(ctx, url);
  return { page, ...(copy ? { copy: { id: copy.id, at: copy.savedAt, has: await inCopy(ctx, copy.id, quotes) } } : {}) };
}
