// Reading a page with no Browser view open. First a plain request through the host (`net.fetch`: no cookies, public addresses only),
// which is enough for most pages and costs one download. When that brings a shell its script would fill, or a site lets only a
// browser in, the page is opened out of sight in a page of its own: the private store, so it is signed in nowhere and keeps nothing,
// muted, its downloads held, and closed as soon as it is read. What either may cost is core/backgroundLimits.ts.
import { decodeText, fromBase64 } from "../../../articles/src/core/bytes";
import { overLimit, restBefore, BACKGROUND_LIMITS } from "../core/backgroundLimits";
import { NEVER_KV_KEY, onNeverList, readNeverList } from "../core/neverList";
import { looksSignedIn } from "../core/signedIn";
import type { PartRef } from "../core/pagePart";
import { outlineScript, type PageTree, treeOfAnswer, treeOfHtml } from "../core/pagePartTree";
import { type PageTable, readTables } from "../core/pageTables";
import { tablesOfHtml } from "../core/pageTablesHtml";
import { pageTablesScript } from "../core/pageTablesScript";
import { retryAfterMs } from "./core/cadence";
import { errorProblem, mayFill, readingProblem, statusProblem, worthOpening } from "./core/health";
import { checkIn, READ_SCRIPT, readAnswer, readHtml, watchUrl } from "./core/page";
import { onlyPart, saysAsPicked } from "./core/part";
import { asSeen, findTable, tableLines, type TableRef } from "./table/ref";
import type { ProblemCode, Reading, Via } from "./core/types";
import { get } from "./stored";
import { shopPage, shopScript } from "../shop/core/shopScript";

export interface LoadCtx { cap(capability: string, op: string, args?: Record<string, unknown>): Promise<any> }
/**
 * All that one look brought: the plain answer, and the page as it was opened, with its elements when they were asked for. Another watch of the
 * same page is read from it (`fromLook`), so that the site is asked once.
 */
export interface OneLook { url: string; plain?: Extract<Loaded, { ok: true }>; page?: { reading: Reading; tree?: PageTree; shop?: NonNullable<Reading["shop"]> } }
export type Loaded = { ok: true; reading: Reading; bytes: number; /** The page as text, for finding a part of it. */ html?: string; /** The table that was asked for. */ table?: PageTable; /** What the page's own script asked its site for, as addresses. */ asked?: string[]; look?: OneLook } | { ok: false; problem: ProblemCode; retryAfter?: number; bytes: number };

const HTML_MAX = 1_500_000, FETCH_MS = 20_000, POLL_MS = 500, HOPS_MAX = 5;
/** The view instance of pages opened out of sight: no Browser view has this name, so none ever shows or closes them. */
export const HIDDEN_VIEW = "mini-page-watch";
const ACCEPT = "text/html, application/xhtml+xml;q=0.9, text/plain;q=0.6, application/json;q=0.4";
/** When the last page opened in a Chromium was closed: it gives a page's memory back only after a while. The built-in engine does so at once. */
let closedAt: number | undefined;
/** How far down a page is looked for a part that comes only then. */
const SCREENS_MAX = 12;
/** A page as its script has drawn it. */
export const HTML_SCRIPT = `(() => { try { return document.documentElement.outerHTML.slice(0, ${HTML_MAX}); } catch (e) { return null; } })()`;
/** The addresses a page's script asked for data at: what stands on the page often comes from there, ready to be read as data (../siteData). */
export const ASKED_SCRIPT = `(() => { try { return performance.getEntriesByType("resource").filter((e) => e.initiatorType === "fetch" || e.initiatorType === "xmlhttprequest").map((e) => String(e.name).slice(0, 2048)).slice(0, 60); } catch (e) { return []; } })()`;
const OUTLINE_SCRIPT = outlineScript(), TABLES_SCRIPT = pageTablesScript();
/** The page as only its table, for the watcher to compare, and the table itself. */
function onlyTable(page: Reading, answer: unknown, ref: TableRef): { reading: Reading | null; table?: PageTable } {
  const found = findTable(readTables(answer)?.tables ?? [], ref), { shop: _s, ...rest } = page;
  return found ? { reading: { ...rest, lines: tableLines(found.table), extra: [], data: [], part: true }, table: found.table } : { reading: null };
}
/** One screen further. False at the end of the page. A page nobody sees may not be told that it was scrolled, so it is told here. */
export const DOWN_SCRIPT = `(() => { try { var r = document.scrollingElement || document.documentElement, was = r.scrollTop; r.scrollTop = was + innerHeight * 0.9; document.dispatchEvent(new Event("scroll", { bubbles: true })); return r.scrollTop > was + 1; } catch (e) { return false; } })()`;
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

interface Answer { status: number; headers?: Record<string, string>; url?: string; body?: string; bodyBase64?: string; size?: number }

/** What an engine holds a page to by itself (`host.webview create {stayOut}`): the lists the organisation's rules are judged by. */
export interface Held { sites?: readonly string[]; /** An agent's page goes nowhere else. With `https://` before a name, only over that. */ only?: readonly string[]; httpsOnly?: true }
/** Whether the organisation keeps Mini from an address, and the same as lists. */
export type Blocked = ((url: string) => boolean) & { held?: Held };
/** What Mini asks of every address a page leads to: may it be asked for at all, and may anything of it be read. */
export interface Rules { blocked: Blocked; /** On the list of sites whose pages Mini never keeps. */ never: (url: string) => ProblemCode | undefined }

/** Where an answer sends the request on to, or undefined when it is the page. */
function onward(a: Answer, from: string): string | undefined {
  const to = [301, 302, 303, 307, 308].includes(a.status) ? a.headers?.location : undefined;
  try { return to ? new URL(to, from).href : undefined; } catch { return undefined; }
}

export type Asked = { ok: true; at: string; kind: string; headers: Record<string, string>; text: string; bytes: number; /** The site says that nothing is different from what `headers` named. */ unchanged?: true } | Extract<Loaded, { ok: false }>;
/** One plain request, as text, within the rules every page is read by. `headers`: what is asked with beside the usual. */
export async function askedFor(ctx: LoadCtx, url: string, { blocked, never }: Rules, extra: Record<string, string> = {}): Promise<Asked> {
  let a: Answer, at = url, bytes = 0;
  const until = Date.now() + FETCH_MS;
  // Mini goes on to each address by itself, so that a site the organisation blocks is not even asked. The host refuses the person's own network.
  for (let hop = 0; ; hop++) {
    try {
      a = await ctx.cap("net.fetch", "request", { method: "GET", url: at, headers: { accept: ACCEPT, "cache-control": "no-cache", ...extra }, timeoutMs: Math.max(1000, until - Date.now()), followRedirects: false });
    } catch (e) {
      return { ok: false, problem: errorProblem(e as { code?: string; message?: string; detail?: { reason?: string } }), bytes };
    }
    bytes += typeof a.size === "number" ? a.size : (a.body ?? a.bodyBase64 ?? "").length;
    at = a.url || at;
    if (blocked(at)) return { ok: false, problem: "blocked", bytes };
    const next = onward(a, at);
    if (!next || hop >= HOPS_MAX) break;
    if (blocked(next)) return { ok: false, problem: "blocked", bytes };
    at = next;
  }
  const headers = a.headers ?? {}, kept = never(at);
  if (kept) return { ok: false, problem: kept, bytes };
  if (a.status === 304 && (extra["if-none-match"] || extra["if-modified-since"])) return { ok: true, at, kind: "", headers, text: "", bytes, unchanged: true };
  const bad = statusProblem(a.status);
  if (bad && (bad === "refused" || bad === "sign_in" || bad === "slow_down" || bad === "site_error") && checkIn((a.body ?? "").slice(0, HTML_MAX))) return { ok: false, problem: "human_check", bytes };
  if (bad) return { ok: false, problem: bad, bytes, ...(bad === "slow_down" || bad === "site_error" ? { retryAfter: retryAfterMs(headers["retry-after"], Date.now()) } : {}) };
  const kind = (headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (kind && !/^text\/(html|plain|xml|markdown|csv)$|^application\/(xhtml\+xml|xml|json|ld\+json)$|\+(xml|json)$/.test(kind)) return { ok: false, problem: "not_a_page", bytes };
  const text = typeof a.body === "string" ? a.body : decodeText(fromBase64(a.bodyBase64 ?? "", 6_000_000), headers["content-type"]);
  if (text === undefined) return { ok: false, problem: "not_a_page", bytes };
  return { ok: true, at, kind, headers, text, bytes };
}

async function fetched(ctx: LoadCtx, url: string, rules: Rules): Promise<Loaded> {
  const a = await askedFor(ctx, url, rules);
  if (!a.ok) return a;
  const { kind, text, at, bytes } = a;
  const html = /^text\/(plain|markdown|csv)$|json$/.test(kind) ? `<pre>${text.slice(0, HTML_MAX).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\r?\n/g, "<br>")}</pre>` : text.slice(0, HTML_MAX);
  return { ok: true, reading: readHtml(html, at), bytes, html };
}

/** Null when no page can be opened here: Mini runs without a window, or too many pages are open. */
export async function opened(ctx: LoadCtx, url: string, allowed: { loadMs: number; loadBytes: number }, want: { shop?: boolean; /** Its markup too, as it stands once it is drawn. */ html?: boolean; /** And what its script asked for. */ asked?: boolean; part?: PartRef; table?: TableRef; waiting?: boolean; drawn?: (r: Reading) => boolean; /** What other watches of this page would open it for. */ also?: Also; look?: OneLook; rules: Rules }): Promise<Loaded | null> {
  const wv = (op: string, args: Record<string, unknown>) => ctx.cap("host.webview", op, { ...args, viewInstance: HIDDEN_VIEW });
  const rest = want.waiting ? 0 : restBefore(closedAt, Date.now());
  if (rest) await wait(rest);
  const startedAt = Date.now();
  // One left over from a check that Mini's own end cut short.
  await wv("closeAll", {}).catch(() => {});
  let id: string;
  try {
    id = String((await wv("create", { url, bounds: { x: 0, y: 0, w: 1280, h: 1600 }, visible: false, private: true, holdDownloads: true, stayOut: { ownNetwork: true, ...want.rules.blocked.held } }))?.id ?? "");
  } catch { return null; }
  if (!id) return null;
  let last: ReturnType<typeof readAnswer> = null, bytes = 0, cut: ReturnType<typeof overLimit>, sold: ReturnType<typeof shopPage> = null, html: unknown, asked: unknown, only: Reading | null = null, tree: PageTree | null = null, grid: PageTable | undefined, no: ProblemCode | undefined;
  const { part, table } = want;
  /** Its own script may have led the page away, to where the engine did not let it go (`stayOut`): then it stands where it was, mostly empty. */
  const keptFrom = async (): Promise<ProblemCode | undefined> => {
    const why = (await wv("list", {}).catch(() => null))?.webviews?.find?.((p: { id?: unknown }) => p?.id === id)?.stayedOut;
    return why === "site" ? "blocked" : why === "ownNetwork" ? "not_public" : undefined;
  };
  /** The same for an engine that does not hold a page back: it is closed at once and nothing of it is read. */
  const astray = (at: string): ProblemCode | undefined => (want.rules.blocked(at) ? "blocked" : watchUrl(at) ? undefined : "not_public");
  const ask = async (script: string): Promise<unknown> => Promise.race([wv("eval", { id, script }).then((x) => x?.result, () => null), wait(5000).then(() => null)]);
  try {
    await wv("setMuted", { id, muted: true }).catch(() => {}); // not every engine can, and a hidden page rarely plays
    let quiet = 0, readyAt = 0, silent = 0;
    const still = (looks: number) => quiet >= looks;
    for (;;) {
      await wait(POLL_MS);
      const now = Date.now(), over = overLimit({ startedAt, bytes }, now, allowed);
      const r = readAnswer(await ask(READ_SCRIPT));
      no = r ? astray(r.url) : ++silent % 4 === 0 ? await keptFrom() : undefined; // a page whose connection was refused may never answer
      if (no) break;
      if (r) {
        bytes = Math.max(bytes, r.bytes);
        quiet = last && r.size === last.size && r.size > 0 ? quiet + 1 : 0;
        // A page may pass through a site Mini never keeps, as a silent sign-in does. Nothing of it stays, and it may not end there.
        last = want.rules.never(r.url) ? { ...r, title: "", lines: [], extra: [], data: [] } : r;
        if (r.ready && !readyAt) readyAt = now;
      }
      // Loaded, and its text has held still for a second; or it had its time to draw itself. "Loading…" holds still too, and is not the page.
      if (readyAt && last && now - readyAt < BACKGROUND_LIMITS.bareMs && !over && !want.rules.never(last.url) && mayFill(last, url, !part && !table)) {
        no = ++silent % 4 === 0 ? await keptFrom() : undefined; // bare for good, when the engine kept it from where it was going
        if (no) break;
        continue;
      }
      if (readyAt && ((still(2) && last && (want.drawn?.(last) ?? true)) || now - readyAt >= BACKGROUND_LIMITS.settleMs)) break;
      // Closed before it was done. Text that has long held still is the page's, however long the rest of it takes; else it is half a page.
      if (over) { if (!still(over === "data" ? 2 : 20)) cut = over; break; }
    }
    no ??= last ? want.rules.never(last.url) : undefined;
    if (!no && (!last || readingProblem(last, url) === "empty")) no = await keptFrom();
    // The part may come only when a person gets to it: down the page, a screen at a time, until it is there or the page ends.
    if ((part || table) && last && !cut && !no) for (let step = 0; step <= SCREENS_MAX; step++) {
      if (table) ({ reading: only, table: grid } = onlyTable(last, await ask(TABLES_SCRIPT), table));
      else if (part) { tree = treeOfAnswer(await ask(OUTLINE_SCRIPT)); only = tree && onlyPart(last, tree, part); }
      if (only) break;
      // Out of time before the page's end: nobody knows whether the part is there.
      cut = overLimit({ startedAt, bytes }, Date.now(), allowed);
      if (cut || (await ask(DOWN_SCRIPT)) !== true) break;
      await wait(POLL_MS);
    }
    // A price is read as in an open tab, where the page itself says what is struck through and which sizes can be chosen.
    if ((want.shop || want.also?.shop) && last && !no) sold = shopPage(await ask(shopScript()), last.url);
    if (want.also?.parts && !tree && last && !no && !cut) tree = treeOfAnswer(await ask(OUTLINE_SCRIPT));
    if (want.html && last && !no) html = await ask(HTML_SCRIPT);
    if (want.asked && last && !no) asked = await ask(ASKED_SCRIPT);
  } finally {
    await wv("close", { id }).catch(() => {});
    if (id.startsWith("cr_")) closedAt = Date.now(); // CONTRACT § 3.6: the ids of an off-screen Chromium's pages
  }
  if (no) return { ok: false, problem: no, bytes };
  if (cut) return { ok: false, problem: cut === "data" ? "too_large" : "slow", bytes };
  if (!last) return { ok: false, problem: "mini_error", bytes };
  const { ready: _r, size: _s, bytes: _b, ...reading } = last, { places: _p, url: _u, title: _t, ...seen } = sold ?? { places: null, url: "", title: "" };
  if (want.look) want.look.page = { reading, ...(tree ? { tree } : {}), ...(sold ? { shop: seen } : {}) };
  if ((part || table) && !readingProblem(reading, url)) return only ? { ok: true, reading: { ...only, via: "page" }, bytes, ...(grid ? { table: grid } : {}) } : { ok: false, problem: table ? "table_gone" : "part_gone", bytes };
  return { ok: true, reading: { ...reading, ...(sold && want.shop ? { shop: seen } : {}) }, bytes, ...(typeof html === "string" ? { html } : {}), ...(Array.isArray(asked) ? { asked: asked.filter((u): u is string => typeof u === "string") } : {}) };
}

/** What is asked of every address that the page at `url` leads to. */
export async function rulesFor(ctx: LoadCtx, url: string, blocked: Blocked = () => false): Promise<Rules> {
  const own = readNeverList(await get(ctx, NEVER_KV_KEY).catch(() => undefined));
  return { blocked, never: (at) => (!onNeverList(at, own) ? undefined : at !== url && looksSignedIn(at) && !looksSignedIn(url) ? "sign_in" : "never_kept") };
}

/** How one watch reads its page. */
export interface Ways { via?: Via; enough?: (r: Reading) => boolean; part?: PartRef; table?: TableRef; drawn?: (r: Reading) => boolean }
/** What an opened page is asked for beside its text: what a price is read by, and the elements a part is found among. */
export interface Also { shop?: boolean; parts?: boolean }

/** What the plain answer comes to for one way of reading. `got` is set when it is enough, and nothing has to be opened. */
function inText(plain: Loaded, url: string, o: Ways) {
  const problem = plain.ok ? readingProblem(plain.reading, url) : plain.problem;
  const one = !!(o.part || o.table), thin = plain.ok && !problem && !one && ((!!o.enough && !o.enough(plain.reading)) || (!!o.drawn && !o.drawn(plain.reading)));
  const held = o.part && plain.ok && !problem ? onlyPart(plain.reading, treeOfHtml(plain.html ?? ""), o.part) : null;
  const rows = o.table && plain.ok && !problem ? onlyTable(plain.reading, tablesOfHtml(plain.html ?? "", plain.reading.url), o.table) : null;
  let got: Extract<Loaded, { ok: true }> | null = null;
  if (o.via === "page") got = null;
  else if (o.table) { if (rows?.reading && rows.table && (o.via || asSeen(rows.table, o.table))) got = { ok: true, reading: rows.reading, table: rows.table, bytes: plain.bytes }; }
  else if (o.part) { if (held?.lines.length && (o.via || saysAsPicked(held, o.part))) got = { ok: true, reading: held, bytes: plain.bytes }; }
  else if (plain.ok && !problem && !thin) got = plain;
  return { problem, thin, held, rows, got };
}

/**
 * The page for another watch of it, from a look that was taken already: as `loadPage` would read it now, or null when that takes a look of
 * its own. A part that comes only further down the page and a table a script draws do.
 */
export function fromLook(look: OneLook, o: Ways): Extract<Loaded, { ok: true }> | null {
  const got = look.plain && inText(look.plain, look.url, o).got;
  if (got) return { ...got, bytes: 0 };
  const page = look.page;
  if (!page || o.table || readingProblem(page.reading, look.url) || (o.drawn && !o.drawn(page.reading)) || (o.enough && !page.shop)) return null;
  if (!o.part) return { ok: true, reading: { ...page.reading, ...(o.enough && page.shop ? { shop: page.shop } : {}) }, bytes: 0 };
  const only = page.tree && onlyPart(page.reading, page.tree, o.part);
  return only ? { ok: true, reading: { ...only, via: "page" }, bytes: 0 } : null;
}

/**
 * The page at `url`, or why it cannot be read. `via` is what worked last time. A page that has to be opened is still asked for plainly
 * first: only that answer says that the page is gone or the site is down. `enough` looks at what the plain request brought: a shop whose
 * price its script draws is opened too. With it, an opened page is read as a shop's. `waiting`: the person is looking on, so nothing is put off.
 * `blocked`: whether the organisation keeps Mini from an address. It is asked of every address the page leads to, before that is asked
 * for where Mini can. The list of sites whose pages Mini never keeps is asked of the page's own address and of the one it ends up at.
 * `drawn`: whether a page whose text holds still has what the caller came for. One that says "Loading…" is opened, and gets the rest of
 * its time to draw itself.
 *
 * With `table`, the reading is the rows of that table and `table` in the answer the table itself, by the same rules as a part.
 * With `part`, the reading is that part alone. Of a page's text it is taken only when it can be trusted: a page whose script fills in
 * the value holds a dash there, so at the first look (no `via` yet) the part has to say what the person saw, or the page is opened too.
 *
 * `look` in the answer is all that was read, for the other watches of the page; `also` says what they need of it should it be opened.
 */
export async function loadPage(ctx: LoadCtx, url: string, o: Ways & { allowed?: { loadMs: number; loadBytes: number }; waiting?: boolean; html?: boolean; blocked?: Blocked; also?: Also } = {}): Promise<Loaded> {
  const look: OneLook = { url }, got = await loadOnce(ctx, url, o, look);
  return got.ok ? { ...got, look } : got;
}
async function loadOnce(ctx: LoadCtx, url: string, o: Parameters<typeof loadPage>[2] & object, look: OneLook): Promise<Loaded> {
  const rules = await rulesFor(ctx, url, o.blocked);
  if (rules.never(url)) return { ok: false, problem: "never_kept", bytes: 0 };
  const plain = await fetched(ctx, url, rules);
  if (plain.ok) look.plain = plain;
  const { problem, thin, held, rows, got } = inText(plain, url, o);
  if (got) return got;
  if (problem && !worthOpening(problem)) return { ok: false, problem, bytes: plain.bytes, ...(!plain.ok && plain.retryAfter ? { retryAfter: plain.retryAfter } : {}) };
  const page = await opened(ctx, url, o.allowed ?? BACKGROUND_LIMITS, { waiting: o.waiting === true, rules, look, ...(o.also ? { also: o.also } : {}), ...(o.html ? { html: true } : {}), ...(o.table ? { table: o.table } : o.part ? { part: o.part } : { shop: !!o.enough, ...(o.drawn ? { drawn: o.drawn } : {}) }) });
  const bytes = plain.bytes + (page?.bytes ?? 0);
  if (page?.ok) {
    const still = page.reading.part ? null : readingProblem(page.reading, url);
    if (still && thin && plain.ok) return { ...plain, bytes };
    return still ? { ok: false, problem: still, bytes } : { ...page, bytes };
  }
  // Where it led is the reason, whatever the plain request said.
  if (page && !page.ok && (page.problem === "blocked" || page.problem === "not_public" || page.problem === "never_kept")) return { ok: false, problem: page.problem, bytes };
  if (page && !page.ok && ((plain.ok && !problem && !thin) || (problem && page.problem === "sign_in"))) return { ok: false, problem: page.problem, bytes };
  // No window to open it in: what the plain request brought is what there is.
  if (o.table && plain.ok && !problem) return rows?.reading && rows.table ? { ok: true, reading: rows.reading, table: rows.table, bytes } : { ok: false, problem: "table_gone", bytes };
  if (o.part && plain.ok && !problem) return held?.lines.length ? { ok: true, reading: held, bytes } : { ok: false, problem: "part_gone", bytes };
  return plain.ok && !problem ? { ...plain, bytes } : { ok: false, problem: problem ?? "offline", bytes };
}
