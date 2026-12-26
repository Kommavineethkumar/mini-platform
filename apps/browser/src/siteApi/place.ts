// The page a call is made from: one of the site's own, out of sight, with the sign-in of the API's person or of the Agent's tabs. Most calls
// need only the site's cookies and storage, so the smallest address of the site will do; only one that needs a token off its page loads that
// page. It is held open for a little while, so that the next call costs only itself (docs/design/website-apis.md, "How fast").
import { get, type StoreCtx } from "../watch/stored";
import type { Blocked } from "../watch/load";
import { newKey, runner, type RunAsk, type RunSaid } from "./core/pageScript";
import { API_LIMITS, type ApiCall, type SiteApi, type Val } from "./core/types";
import { API_KV } from "./store";

export const API_VIEW = "mini-site-api";
/** Held open after the last call. The host asks for the sweep (crates/mini-host/src/webapi.rs). */
export const WARM_MS = 90_000;
/** A page's token grows old: it is loaded again after this. */
const PAGE_MS = 10 * 60_000, WARM_MAX = 3, POLL_MS = 12, LIGHT = "/robots.txt";
interface Warm { id: string; of: string; url: string; at: number; made: number; light: boolean }

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const wv = (ctx: StoreCtx, op: string, args: Record<string, unknown>) => ctx.cap("host.webview", op, { ...args, viewInstance: API_VIEW });
const evalIn = async (ctx: StoreCtx, id: string, script: string): Promise<unknown> => (await wv(ctx, "eval", { id, script }))?.result;
const readWarm = async (ctx: StoreCtx): Promise<Warm[]> => { const w = await get<Warm[]>(ctx, API_KV.warm).catch(() => undefined); return Array.isArray(w) ? w : []; };
const writeWarm = (ctx: StoreCtx, w: Warm[]) => ctx.cap("storage.kv", "set", { key: API_KV.warm, value: w });
const drop = async (ctx: StoreCtx, id: string): Promise<void> => { await wv(ctx, "close", { id }).catch(() => {}); };

/** Whose sign-in, as the engine takes it. */
const storeArgs = (api: SiteApi): Record<string, unknown> => ({ ...(api.as.who === "agent" ? { agent: true } : api.as.profile ? { project: api.as.profile } : {}), ...(api.engine ? { engine: api.engine } : {}) });
const keyOf = (api: SiteApi): string => JSON.stringify([api.origin, api.as, api.engine ?? ""]);

/** Loaded, and where it stands now. Null: it did not load in time. */
async function loaded(ctx: StoreCtx, id: string, light: boolean): Promise<string | null> {
  const until = Date.now() + (light ? 8000 : API_LIMITS.loadMs);
  while (Date.now() < until) {
    const r = await evalIn(ctx, id, "[location.href,document.readyState]").catch(() => null);
    if (Array.isArray(r) && typeof r[0] === "string" && /^https?:/.test(r[0]) && (r[1] === "complete" || (!light && r[1] === "interactive"))) return r[0];
    await wait(POLL_MS * 2);
  }
  return null;
}

/** Close what nobody called from lately. Answers how many are still held. */
export async function sweep(ctx: StoreCtx, now = Date.now(), all = false): Promise<number> {
  const had = await readWarm(ctx), stay = all ? [] : had.filter((w) => now - w.at < WARM_MS - 1000);
  for (const w of had) if (!stay.includes(w)) await drop(ctx, w.id);
  if (stay.length !== had.length) await writeWarm(ctx, stay);
  return stay.length;
}

export type Ran = { said: RunSaid; /** The page was there before, so its token may be old. */ again: boolean; at: string } | { none: "no_window" | "slow" };

/** Make the call. `anew`: not from a page that was held open. */
export async function callFrom(ctx: StoreCtx, api: SiteApi, call: ApiCall, input: Record<string, Val>, blocked: Blocked, anew = false): Promise<Ran> {
  const of = keyOf(api), had = await readWarm(ctx), now = Date.now();
  const listed = (await wv(ctx, "list", {}).catch(() => null))?.webviews as { id?: string; url?: string }[] | undefined, up = new Map((listed ?? []).map((w) => [w.id, w.url ?? ""]));
  const alive = had.filter((w) => up.has(w.id)), fits = (w: Warm): boolean => w.of === of && (up.get(w.id) ?? "").startsWith(`${api.origin}/`) && (call.light || (w.url === call.page && now - w.made < PAGE_MS));
  let warm = anew ? undefined : alive.find(fits), at = warm ? (up.get(warm.id) ?? "") : "", again = !!warm;
  if (!warm) {
    const old = alive.filter((w) => w.of === of && w.url === (call.light ? `${api.origin}${LIGHT}` : call.page)), rest = alive.filter((w) => !old.includes(w)).sort((a, b) => a.at - b.at);
    for (const w of [...old, ...rest.splice(0, Math.max(0, rest.length - WARM_MAX + 1))]) await drop(ctx, w.id);
    const url = call.light ? `${api.origin}${LIGHT}` : call.page;
    let id = "";
    try { id = String((await wv(ctx, "create", { url, bounds: { x: 0, y: 0, w: 1280, h: 900 }, visible: false, holdDownloads: true, ...storeArgs(api), stayOut: { ...blocked.held } }))?.id ?? ""); } catch { /* no window here */ }
    if (!id) return { none: "no_window" };
    await wv(ctx, "setMuted", { id, muted: true }).catch(() => {});
    warm = { id, of, url, at: now, made: now, light: call.light };
    await writeWarm(ctx, [...rest, warm]);
    const here = await loaded(ctx, id, call.light);
    // A site that has no such address, or hands it out as a file: its page then.
    if (!here && call.light) { await drop(ctx, id); await writeWarm(ctx, rest); return callFrom(ctx, api, { ...call, light: false }, input, blocked, true); }
    if (!here) { await drop(ctx, id); await writeWarm(ctx, rest); return { none: "slow" }; }
    at = here; again = false;
  }
  const ask: RunAsk = { origin: api.origin, page: call.page, send: call.send, at: call.at, before: call.before, input, ms: API_LIMITS.callMs, max: API_LIMITS.answerBytes };
  const id = warm.id, made = warm.made;
  for (;;) {
    const said = await runIn(ctx, id, ask);
    // A page draws itself for a moment: what it keeps may come a little later. Nothing was sent, so asking again is safe.
    if (said.lost !== undefined && !said.sent && !call.light && !elsewhere(at, call.page) && Date.now() - made < 6000) { await wait(150); continue; }
    // The smallest page of some sites may ask for nothing. Nothing was sent.
    if (said.barred && call.light) { await drop(ctx, id); await writeWarm(ctx, (await readWarm(ctx)).filter((w) => w.id !== id)); return callFrom(ctx, api, { ...call, light: false }, input, blocked, true); }
    await writeWarm(ctx, (await readWarm(ctx)).map((w) => (w.id === id ? { ...w, at: Date.now() } : w)));
    return { said, again, at: said.moved ? at : ((await evalIn(ctx, id, "location.href").catch(() => null)) as string | null) ?? at };
  }
}
/** The site led the page somewhere else than where it was learned: most often to where one signs in. */
export const elsewhere = (at: string, page: string): boolean => { try { return new URL(at).pathname !== new URL(page).pathname; } catch { return true; } };
async function runIn(ctx: StoreCtx, id: string, ask: RunAsk): Promise<RunSaid> {
  const key = newKey(), first = (await evalIn(ctx, id, runner.run(key, ask)).catch(() => null)) as RunSaid | null;
  if (first?.moved) return { ok: false, moved: first.moved };
  // The page did not take the script, so nothing was sent.
  if (!first?.started) return { ok: false, lost: "page" };
  const until = Date.now() + ask.ms + 3000;
  let sent = false;
  for (let n = 0; Date.now() < until; n++) {
    const r = (await evalIn(ctx, id, runner.result(key)).catch(() => null)) as RunSaid | null;
    if (r?.done) return r;
    // The page went away under the call. Whether it was sent by then is known only up to the last look.
    if (r?.gone) return { ok: false, sent: true };
    if (r?.sent) sent = true;
    await wait(n < 60 ? POLL_MS : 60);
  }
  return { ok: false, sent, late: true };
}
