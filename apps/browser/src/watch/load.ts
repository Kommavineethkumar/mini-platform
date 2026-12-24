// Reading a page with no Browser view open. First a plain request through the host (`net.fetch`: no cookies, public addresses only),
// which is enough for most pages and costs one download. When that brings a shell its script would fill, or a site lets only a
// browser in, the page is opened out of sight in a page of its own: the private store, so it is signed in nowhere and keeps nothing,
// muted, its downloads held, and closed as soon as it is read. What either may cost is core/backgroundLimits.ts.
import { decodeText, fromBase64 } from "../../../articles/src/core/bytes";
import { overLimit, restBefore, BACKGROUND_LIMITS } from "../core/backgroundLimits";
import { retryAfterMs } from "./core/cadence";
import { readingProblem, statusProblem, worthOpening } from "./core/health";
import { READ_SCRIPT, readAnswer, readHtml } from "./core/page";
import type { ProblemCode, Reading, Via } from "./core/types";

export interface LoadCtx { cap(capability: string, op: string, args?: Record<string, unknown>): Promise<any> }
export type Loaded = { ok: true; reading: Reading; bytes: number } | { ok: false; problem: ProblemCode; retryAfter?: number; bytes: number };

const HTML_MAX = 1_500_000, FETCH_MS = 20_000, POLL_MS = 500;
/** The view instance of pages opened out of sight: no Browser view has this name, so none ever shows or closes them. */
export const HIDDEN_VIEW = "mini-page-watch";
const ACCEPT = "text/html, application/xhtml+xml;q=0.9, text/plain;q=0.6, application/json;q=0.4";
/** When the last page opened in a Chromium was closed: it gives a page's memory back only after a while. The built-in engine does so at once. */
let closedAt: number | undefined;
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

interface Answer { status: number; headers?: Record<string, string>; url?: string; body?: string; bodyBase64?: string; size?: number }

async function fetched(ctx: LoadCtx, url: string): Promise<Loaded> {
  let a: Answer;
  try {
    a = await ctx.cap("net.fetch", "request", { method: "GET", url, headers: { accept: ACCEPT, "cache-control": "no-cache" }, timeoutMs: FETCH_MS });
  } catch (e) {
    const { code, message } = e as { code?: string; message?: string };
    if (code === "capability_not_granted" || code === "capability_not_declared") return { ok: false, problem: "empty", bytes: 0 };
    if (code === "forbidden") return { ok: false, problem: "not_public", bytes: 0 };
    if (/larger than/.test(message ?? "")) return { ok: false, problem: "too_large", bytes: 0 };
    if (code === "timeout" || code === "upstream_error" || code === "invalid_input") return { ok: false, problem: "offline", bytes: 0 };
    throw e; // a rule of the person's, or a bug: not something about the site
  }
  const headers = a.headers ?? {}, bytes = typeof a.size === "number" ? a.size : (a.body ?? a.bodyBase64 ?? "").length;
  const bad = statusProblem(a.status);
  if (bad) return { ok: false, problem: bad, bytes, ...(bad === "slow_down" || bad === "site_error" ? { retryAfter: retryAfterMs(headers["retry-after"], Date.now()) } : {}) };
  const kind = (headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (kind && !/^text\/(html|plain|xml|markdown|csv)$|^application\/(xhtml\+xml|xml|json|ld\+json)$|\+(xml|json)$/.test(kind)) return { ok: false, problem: "not_a_page", bytes };
  const text = typeof a.body === "string" ? a.body : decodeText(fromBase64(a.bodyBase64 ?? "", 6_000_000), headers["content-type"]);
  if (text === undefined) return { ok: false, problem: "not_a_page", bytes };
  const html = /^text\/(plain|markdown|csv)$|json$/.test(kind) ? `<pre>${text.slice(0, HTML_MAX).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\r?\n/g, "<br>")}</pre>` : text.slice(0, HTML_MAX);
  return { ok: true, reading: readHtml(html, a.url || url), bytes };
}

/** Null when no page can be opened here: Mini runs without a window, or too many pages are open. */
async function opened(ctx: LoadCtx, url: string, allowed: { loadMs: number; loadBytes: number }, waiting: boolean): Promise<Loaded | null> {
  const wv = (op: string, args: Record<string, unknown>) => ctx.cap("host.webview", op, { ...args, viewInstance: HIDDEN_VIEW });
  const rest = waiting ? 0 : restBefore(closedAt, Date.now());
  if (rest) await wait(rest);
  const startedAt = Date.now();
  // One left over from a check that Mini's own end cut short.
  await wv("closeAll", {}).catch(() => {});
  let id: string;
  try {
    id = String((await wv("create", { url, bounds: { x: 0, y: 0, w: 1280, h: 1600 }, visible: false, private: true, holdDownloads: true }))?.id ?? "");
  } catch { return null; }
  if (!id) return null;
  let last: ReturnType<typeof readAnswer> = null, bytes = 0;
  try {
    await wv("setMuted", { id, muted: true }).catch(() => {}); // not every engine can, and a hidden page rarely plays
    let quiet = 0, readyAt = 0;
    for (;;) {
      await wait(POLL_MS);
      const now = Date.now(), over = overLimit({ startedAt, bytes }, now, allowed);
      const r = readAnswer(await Promise.race([wv("eval", { id, script: READ_SCRIPT }).then((x) => x?.result, () => null), wait(5000).then(() => null)]));
      if (r) {
        bytes = Math.max(bytes, r.bytes);
        quiet = last && r.size === last.size && r.size > 0 ? quiet + 1 : 0;
        last = r;
        if (r.ready && !readyAt) readyAt = now;
      }
      // Loaded, and its text has held still for a second; or it had its time to draw itself.
      if (readyAt && (quiet >= 2 || now - readyAt >= BACKGROUND_LIMITS.settleMs)) break;
      if (over) break;
    }
  } finally {
    await wv("close", { id }).catch(() => {});
    if (id.startsWith("cr_")) closedAt = Date.now(); // CONTRACT § 3.6: the ids of an off-screen Chromium's pages
  }
  if (!last) return { ok: false, problem: "offline", bytes };
  const { ready: _r, size: _s, bytes: _b, ...reading } = last;
  return { ok: true, reading, bytes };
}

/**
 * The page at `url`, or why it cannot be read. `via` is what worked last time. A page that has to be opened is still asked for plainly
 * first: only that answer says that the page is gone or the site is down. `waiting`: the person is looking on, so nothing is put off.
 */
export async function loadPage(ctx: LoadCtx, url: string, o: { via?: Via; allowed?: { loadMs: number; loadBytes: number }; waiting?: boolean } = {}): Promise<Loaded> {
  const plain = await fetched(ctx, url);
  const problem = plain.ok ? readingProblem(plain.reading, url) : plain.problem;
  if (plain.ok && !problem && o.via !== "page") return plain;
  if (problem && !worthOpening(problem)) return { ok: false, problem, bytes: plain.bytes, ...(!plain.ok && plain.retryAfter ? { retryAfter: plain.retryAfter } : {}) };
  const page = await opened(ctx, url, o.allowed ?? BACKGROUND_LIMITS, o.waiting === true);
  const bytes = plain.bytes + (page?.bytes ?? 0);
  if (page?.ok) {
    const still = readingProblem(page.reading, url);
    return still ? { ok: false, problem: still, bytes } : { ...page, bytes };
  }
  if (page && !page.ok && plain.ok && !problem) return { ok: false, problem: page.problem, bytes };
  // No window to open it in: what the plain request brought is what there is.
  return plain.ok && !problem ? { ...plain, bytes } : { ok: false, problem: problem ?? "offline", bytes };
}
