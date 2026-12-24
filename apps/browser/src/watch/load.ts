// Reading a page with no Browser view open. First a plain request through the host (`net.fetch`: no cookies, public addresses only),
// which is enough for most pages and costs one download. When that brings a shell its script would fill, or a site lets only a
// browser in, the page is opened out of sight in a page of its own: the private store, so it is signed in nowhere and keeps nothing,
// muted, its downloads held, and closed as soon as it is read. What either may cost is core/backgroundLimits.ts.
import { decodeText, fromBase64 } from "../../../articles/src/core/bytes";
import { overLimit, restBefore, BACKGROUND_LIMITS } from "../core/backgroundLimits";
import type { PartRef } from "../core/pagePart";
import { outlineScript, treeOfAnswer, treeOfHtml } from "../core/pagePartTree";
import { retryAfterMs } from "./core/cadence";
import { errorProblem, readingProblem, statusProblem, worthOpening } from "./core/health";
import { checkIn, READ_SCRIPT, readAnswer, readHtml, watchUrl } from "./core/page";
import { onlyPart, saysAsPicked } from "./core/part";
import type { ProblemCode, Reading, Via } from "./core/types";
import { shopPage, shopScript } from "../shop/core/shopScript";

export interface LoadCtx { cap(capability: string, op: string, args?: Record<string, unknown>): Promise<any> }
export type Loaded = { ok: true; reading: Reading; bytes: number; /** The page as text, for finding a part of it. */ html?: string } | { ok: false; problem: ProblemCode; retryAfter?: number; bytes: number };

const HTML_MAX = 1_500_000, FETCH_MS = 20_000, POLL_MS = 500;
/** The view instance of pages opened out of sight: no Browser view has this name, so none ever shows or closes them. */
export const HIDDEN_VIEW = "mini-page-watch";
const ACCEPT = "text/html, application/xhtml+xml;q=0.9, text/plain;q=0.6, application/json;q=0.4";
/** When the last page opened in a Chromium was closed: it gives a page's memory back only after a while. The built-in engine does so at once. */
let closedAt: number | undefined;
/** How far down a page is looked for a part that comes only then. */
const SCREENS_MAX = 12;
const OUTLINE_SCRIPT = outlineScript();
/** One screen further. False at the end of the page. A page nobody sees may not be told that it was scrolled, so it is told here. */
export const DOWN_SCRIPT = `(() => { try { var r = document.scrollingElement || document.documentElement, was = r.scrollTop; r.scrollTop = was + innerHeight * 0.9; document.dispatchEvent(new Event("scroll", { bubbles: true })); return r.scrollTop > was + 1; } catch (e) { return false; } })()`;
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

interface Answer { status: number; headers?: Record<string, string>; url?: string; body?: string; bodyBase64?: string; size?: number }

async function fetched(ctx: LoadCtx, url: string, blocked: (url: string) => boolean): Promise<Loaded> {
  let a: Answer;
  try {
    a = await ctx.cap("net.fetch", "request", { method: "GET", url, headers: { accept: ACCEPT, "cache-control": "no-cache" }, timeoutMs: FETCH_MS });
  } catch (e) {
    return { ok: false, problem: errorProblem(e as { code?: string; message?: string; detail?: { reason?: string } }), bytes: 0 };
  }
  const headers = a.headers ?? {}, bytes = typeof a.size === "number" ? a.size : (a.body ?? a.bodyBase64 ?? "").length;
  // Sent on to a site the organisation blocks: whatever it answered, nothing of it is read, and the page is not opened for more.
  if (blocked(a.url || url)) return { ok: false, problem: "blocked", bytes };
  const bad = statusProblem(a.status);
  if (bad && (bad === "refused" || bad === "sign_in" || bad === "slow_down" || bad === "site_error") && checkIn((a.body ?? "").slice(0, HTML_MAX))) return { ok: false, problem: "human_check", bytes };
  if (bad) return { ok: false, problem: bad, bytes, ...(bad === "slow_down" || bad === "site_error" ? { retryAfter: retryAfterMs(headers["retry-after"], Date.now()) } : {}) };
  const kind = (headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (kind && !/^text\/(html|plain|xml|markdown|csv)$|^application\/(xhtml\+xml|xml|json|ld\+json)$|\+(xml|json)$/.test(kind)) return { ok: false, problem: "not_a_page", bytes };
  const text = typeof a.body === "string" ? a.body : decodeText(fromBase64(a.bodyBase64 ?? "", 6_000_000), headers["content-type"]);
  if (text === undefined) return { ok: false, problem: "not_a_page", bytes };
  const html = /^text\/(plain|markdown|csv)$|json$/.test(kind) ? `<pre>${text.slice(0, HTML_MAX).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\r?\n/g, "<br>")}</pre>` : text.slice(0, HTML_MAX);
  return { ok: true, reading: readHtml(html, a.url || url), bytes, html };
}

/** Null when no page can be opened here: Mini runs without a window, or too many pages are open. */
async function opened(ctx: LoadCtx, url: string, allowed: { loadMs: number; loadBytes: number }, want: { shop?: boolean; part?: PartRef; waiting?: boolean; drawn?: (r: Reading) => boolean; blocked: (url: string) => boolean }): Promise<Loaded | null> {
  const wv = (op: string, args: Record<string, unknown>) => ctx.cap("host.webview", op, { ...args, viewInstance: HIDDEN_VIEW });
  const rest = want.waiting ? 0 : restBefore(closedAt, Date.now());
  if (rest) await wait(rest);
  const startedAt = Date.now();
  // One left over from a check that Mini's own end cut short.
  await wv("closeAll", {}).catch(() => {});
  let id: string;
  try {
    id = String((await wv("create", { url, bounds: { x: 0, y: 0, w: 1280, h: 1600 }, visible: false, private: true, holdDownloads: true }))?.id ?? "");
  } catch { return null; }
  if (!id) return null;
  let last: ReturnType<typeof readAnswer> = null, bytes = 0, cut: ReturnType<typeof overLimit>, sold: ReturnType<typeof shopPage> = null, only: Reading | null = null, no: ProblemCode | undefined;
  const { part } = want;
  /** A page's own script can lead anywhere, also to the person's own network. Such a page is closed at once and nothing of it is read. */
  const astray = (at: string): ProblemCode | undefined => (want.blocked(at) ? "blocked" : watchUrl(at) ? undefined : "not_public");
  const ask = async (script: string): Promise<unknown> => Promise.race([wv("eval", { id, script }).then((x) => x?.result, () => null), wait(5000).then(() => null)]);
  try {
    await wv("setMuted", { id, muted: true }).catch(() => {}); // not every engine can, and a hidden page rarely plays
    let quiet = 0, readyAt = 0;
    const still = (looks: number) => quiet >= looks;
    for (;;) {
      await wait(POLL_MS);
      const now = Date.now(), over = overLimit({ startedAt, bytes }, now, allowed);
      const r = readAnswer(await ask(READ_SCRIPT));
      no = r ? astray(r.url) : undefined;
      if (no) break;
      if (r) {
        bytes = Math.max(bytes, r.bytes);
        quiet = last && r.size === last.size && r.size > 0 ? quiet + 1 : 0;
        last = r;
        if (r.ready && !readyAt) readyAt = now;
      }
      // Loaded, and its text has held still for a second; or it had its time to draw itself.
      if (readyAt && ((still(2) && last && (want.drawn?.(last) ?? true)) || now - readyAt >= BACKGROUND_LIMITS.settleMs)) break;
      // Closed before it was done. Text that has long held still is the page's, however long the rest of it takes; else it is half a page.
      if (over) { if (!still(over === "data" ? 2 : 20)) cut = over; break; }
    }
    // The part may come only when a person gets to it: down the page, a screen at a time, until it is there or the page ends.
    if (part && last && !cut && !no) for (let step = 0; step <= SCREENS_MAX; step++) {
      const tree = treeOfAnswer(await ask(OUTLINE_SCRIPT));
      only = tree && onlyPart(last, tree, part);
      if (only) break;
      // Out of time before the page's end: nobody knows whether the part is there.
      cut = overLimit({ startedAt, bytes }, Date.now(), allowed);
      if (cut || (await ask(DOWN_SCRIPT)) !== true) break;
      await wait(POLL_MS);
    }
    // A price is read as in an open tab, where the page itself says what is struck through and which sizes can be chosen.
    if (want.shop && last && !no) sold = shopPage(await ask(shopScript()), last.url);
  } finally {
    await wv("close", { id }).catch(() => {});
    if (id.startsWith("cr_")) closedAt = Date.now(); // CONTRACT § 3.6: the ids of an off-screen Chromium's pages
  }
  if (no) return { ok: false, problem: no, bytes };
  if (cut) return { ok: false, problem: cut === "data" ? "too_large" : "slow", bytes };
  if (!last) return { ok: false, problem: "mini_error", bytes };
  const { ready: _r, size: _s, bytes: _b, ...reading } = last;
  if (part && !readingProblem(reading, url)) return only ? { ok: true, reading: { ...only, via: "page" }, bytes } : { ok: false, problem: "part_gone", bytes };
  const { places: _p, url: _u, title: _t, ...seen } = sold ?? { places: null, url: "", title: "" };
  return { ok: true, reading: { ...reading, ...(sold ? { shop: seen } : {}) }, bytes };
}

/**
 * The page at `url`, or why it cannot be read. `via` is what worked last time. A page that has to be opened is still asked for plainly
 * first: only that answer says that the page is gone or the site is down. `enough` looks at what the plain request brought: a shop whose
 * price its script draws is opened too. With it, an opened page is read as a shop's. `waiting`: the person is looking on, so nothing is put off.
 * `blocked`: whether the organisation keeps Mini from an address. It is asked of every address the page leads to.
 * `drawn`: whether a page whose text holds still has what the caller came for. One that says "Loading…" is opened, and gets the rest of
 * its time to draw itself.
 *
 * With `part`, the reading is that part alone. Of a page's text it is taken only when it can be trusted: a page whose script fills in
 * the value holds a dash there, so at the first look (no `via` yet) the part has to say what the person saw, or the page is opened too.
 */
export async function loadPage(ctx: LoadCtx, url: string, o: { via?: Via; allowed?: { loadMs: number; loadBytes: number }; enough?: (r: Reading) => boolean; part?: PartRef; drawn?: (r: Reading) => boolean; waiting?: boolean; blocked?: (url: string) => boolean } = {}): Promise<Loaded> {
  const blocked = o.blocked ?? (() => false), plain = await fetched(ctx, url, blocked);
  const problem = plain.ok ? readingProblem(plain.reading, url) : plain.problem;
  const thin = plain.ok && !problem && !o.part && ((!!o.enough && !o.enough(plain.reading)) || (!!o.drawn && !o.drawn(plain.reading)));
  const held = o.part && plain.ok && !problem ? onlyPart(plain.reading, treeOfHtml(plain.html ?? ""), o.part) : null;
  if (o.part) {
    if (held?.lines.length && o.via !== "page" && (o.via || saysAsPicked(held, o.part))) return { ok: true, reading: held, bytes: plain.bytes };
  } else if (plain.ok && !problem && !thin && o.via !== "page") return plain;
  if (problem && !worthOpening(problem)) return { ok: false, problem, bytes: plain.bytes, ...(!plain.ok && plain.retryAfter ? { retryAfter: plain.retryAfter } : {}) };
  const page = await opened(ctx, url, o.allowed ?? BACKGROUND_LIMITS, { waiting: o.waiting === true, blocked, ...(o.part ? { part: o.part } : { shop: !!o.enough, ...(o.drawn ? { drawn: o.drawn } : {}) }) });
  const bytes = plain.bytes + (page?.bytes ?? 0);
  if (page?.ok) {
    const still = page.reading.part ? null : readingProblem(page.reading, url);
    if (still && thin && plain.ok) return { ...plain, bytes };
    return still ? { ok: false, problem: still, bytes } : { ...page, bytes };
  }
  // Where it led is the reason, whatever the plain request said.
  if (page && !page.ok && (page.problem === "blocked" || page.problem === "not_public")) return { ok: false, problem: page.problem, bytes };
  if (page && !page.ok && plain.ok && !problem && !thin) return { ok: false, problem: page.problem, bytes };
  // No window to open it in: what the plain request brought is what there is.
  if (o.part && plain.ok && !problem) return held?.lines.length ? { ok: true, reading: held, bytes } : { ok: false, problem: "part_gone", bytes };
  return plain.ok && !problem ? { ...plain, bytes } : { ok: false, problem: problem ?? "offline", bytes };
}
