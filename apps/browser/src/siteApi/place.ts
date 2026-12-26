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
/** No call lasts longer than this, from the page it is made in to its answer. A page used since then may be at work, and is left alone. */
const BUSY_MS = API_LIMITS.callMs + 12_000;
/** A script the page did not take by then is not begun any more (`RunAsk.by`). */
const TAKE_MS = 8000;
/** `id` is "" while the page is being opened, and `ready` false until it has loaded. `n` tells two of them apart before they have an id. */
interface Warm { n: string; id: string; of: string; url: string; at: number; made: number; light: boolean; ready: boolean }

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
/** `list` tells of every page of the Browser, the person's tabs too: only an id from Mini's own list of held pages is ever closed. */
const wv = (ctx: StoreCtx, op: string, args: Record<string, unknown>) => ctx.cap("host.webview", op, { ...args, viewInstance: API_VIEW });
const evalIn = async (ctx: StoreCtx, id: string, script: string): Promise<unknown> => (await wv(ctx, "eval", { id, script }))?.result;
const readWarm = async (ctx: StoreCtx): Promise<Warm[]> => { const w = await get<Warm[]>(ctx, API_KV.warm).catch(() => undefined); return Array.isArray(w) ? w : []; };
const wrap = (v: unknown) => (v === undefined ? { present: false } : { present: true, value: v });
/** Change the list of held pages, from the start again when another call changed it first: each call runs apart from the others. Null: as it is. */
async function changeWarm<T>(ctx: StoreCtx, plan: (all: Warm[]) => { all: Warm[]; result: T }): Promise<T> {
  for (let i = 0; ; i++) {
    const raw = await get<Warm[]>(ctx, API_KV.warm), had = Array.isArray(raw) ? raw : [], next = plan(had);
    if (next.all === had) return next.result;
    if ((await ctx.cap("storage.kv", "compareExchangeMany", { checks: { [API_KV.warm]: wrap(raw) }, entries: { [API_KV.warm]: next.all } }))?.swapped) return next.result;
    if (i > 30) throw Object.assign(new Error("Too much is being asked at once. Try again."), { code: "conflict" });
  }
}
const mark = (ctx: StoreCtx, n: string, now: Partial<Warm>) => changeWarm(ctx, (all) => ({ all: all.map((w) => (w.n === n ? { ...w, ...now } : w)), result: null }));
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

/** Close what nobody called from lately. Answers how many are still held. `all`: every one, for a Mini in which nobody comes to close them later. */
export async function sweep(ctx: StoreCtx, now = Date.now(), all = false): Promise<number> {
  const old = (w: Warm): boolean => now - w.at >= (all ? 0 : WARM_MS - 1000);
  const { gone, stay } = await changeWarm(ctx, (had) => { const gone = had.filter(old), stay = had.filter((w) => !old(w)); return { all: gone.length ? stay : had, result: { gone, stay } }; });
  for (const w of gone) if (w.id) await drop(ctx, w.id);
  return stay.length;
}

export type Ran = { said: RunSaid; /** The page was there before, so its token may be old. */ again: boolean; at: string } | { none: "no_window" | "slow" };

/** Make the call. `anew`: not from a page that was held open. */
export async function callFrom(ctx: StoreCtx, api: SiteApi, call: ApiCall, input: Record<string, Val>, blocked: Blocked, anew = false): Promise<Ran> {
  const of = keyOf(api), url = call.light ? `${api.origin}${LIGHT}` : call.page, asked = Date.now(), until = asked + API_LIMITS.loadMs;
  const fits = (w: Warm): boolean => w.of === of && (call.light || (w.url === call.page && Date.now() - w.made < PAGE_MS)) && (!anew || w.made >= asked);
  const forget = async (w: Warm): Promise<void> => { await changeWarm(ctx, (all) => ({ all: all.filter((x) => x.n !== w.n), result: null })); if (w.id) await drop(ctx, w.id); };
  let warm: Warm, at = "", again = false;
  for (;;) {
    const listed = ((await wv(ctx, "list", {}).catch(() => null))?.webviews ?? []) as { id?: string; url?: string }[], up = new Map(listed.map((w) => [w.id, w.url ?? ""])), now = Date.now();
    // One page serves everybody who asks at the same moment: whoever comes first notes that it is on its way, and the others wait for it.
    const got = await changeWarm<{ wait: true } | { use: Warm } | { mine: Warm; close: Warm[] }>(ctx, (all) => {
      const alive = all.filter((w) => (w.id ? up.has(w.id) || now - w.made < 2000 : now - w.made < API_LIMITS.loadMs)), one = alive.filter(fits).sort((a, b) => b.made - a.made)[0];
      if (one && !one.ready && now < until) return { all, result: { wait: true } };
      // It went somewhere else on its own: no page of the site any more.
      if (one?.ready && (up.get(one.id) ?? "").startsWith(`${api.origin}/`)) return { all: alive.map((w) => (w === one ? { ...w, at: now } : w)), result: { use: one } };
      const idle = alive.filter((w) => now - w.at > BUSY_MS && w.ready).sort((a, b) => a.at - b.at), old = idle.filter((w) => w.of === of && w.url === url), more = idle.filter((w) => !old.includes(w)).slice(0, Math.max(0, alive.length - old.length - WARM_MAX + 1)), close = [...old, ...more];
      const mine: Warm = { n: newKey(), id: "", of, url, at: now, made: now, light: call.light, ready: false };
      return { all: [...alive.filter((w) => !close.includes(w)), mine], result: { mine, close } };
    });
    if ("wait" in got) { await wait(POLL_MS * 4); continue; }
    if ("use" in got) { warm = got.use; at = up.get(warm.id) ?? ""; again = warm.made < asked; break; }
    for (const w of got.close) if (w.id) await drop(ctx, w.id);
    warm = got.mine;
    try { warm.id = String((await wv(ctx, "create", { url, bounds: { x: 0, y: 0, w: 1280, h: 900 }, visible: false, holdDownloads: true, ...storeArgs(api), stayOut: { ...blocked.held } }))?.id ?? ""); } catch { /* no window here */ }
    if (!warm.id) { await forget(warm); return { none: "no_window" }; }
    await mark(ctx, warm.n, { id: warm.id });
    await wv(ctx, "setMuted", { id: warm.id, muted: true }).catch(() => {});
    const here = await loaded(ctx, warm.id, call.light);
    if (!here) {
      await forget(warm);
      // A site that has no such address, or hands it out as a file: its page then.
      return call.light ? callFrom(ctx, api, { ...call, light: false }, input, blocked, anew) : { none: "slow" };
    }
    await mark(ctx, warm.n, { ready: true, at: Date.now() });
    at = here;
    break;
  }
  const ask: RunAsk = { origin: api.origin, page: call.page, send: call.send, at: call.at, before: call.before, input, ms: API_LIMITS.callMs, max: API_LIMITS.answerBytes };
  const { id, made } = warm;
  for (;;) {
    const said = await runIn(ctx, id, ask);
    // A page draws itself for a moment: what it keeps may come a little later. Nothing was sent, so asking again is safe.
    if (said.lost !== undefined && !said.sent && !call.light && !elsewhere(at, call.page) && Date.now() - made < 6000) { await wait(150); continue; }
    // The smallest page of some sites may ask for nothing. Nothing was sent.
    if (said.barred && call.light) { await forget(warm); return callFrom(ctx, api, { ...call, light: false }, input, blocked, anew); }
    await mark(ctx, warm.n, { at: Date.now() });
    return { said, again, at: said.moved ? at : ((await evalIn(ctx, id, "location.href").catch(() => null)) as string | null) ?? at };
  }
}
/** The site led the page somewhere else than where it was learned: most often to where one signs in. */
export const elsewhere = (at: string, page: string): boolean => { try { return new URL(at).pathname !== new URL(page).pathname; } catch { return true; } };
async function runIn(ctx: StoreCtx, id: string, ask: RunAsk): Promise<RunSaid> {
  const key = newKey(), by = Date.now() + TAKE_MS, first = (await evalIn(ctx, id, runner.run(key, { ...ask, by })).catch(() => null)) as RunSaid | null;
  if (first?.moved) return { ok: false, moved: first.moved };
  if (first?.stale) return { ok: false, lost: "page" };
  // No word from the page. It may have taken the script all the same, or take it in a moment: only its own note of the call can tell.
  let begun = !!first?.started, sent = false;
  const until = Date.now() + ask.ms + 3000;
  for (let n = 0; Date.now() < until; n++) {
    const r = (await evalIn(ctx, id, runner.result(key)).catch(() => null)) as RunSaid | null;
    if (r?.done) return r;
    if (r && !r.gone) { begun = true; if (r.sent) sent = true; }
    // The page went away under the call. Whether it was sent by then is known only up to the last look.
    if (r?.gone && begun) return { ok: false, sent: true };
    if (!begun && Date.now() > by + 200) return { ok: false, sent: true, unsure: true };
    await wait(n < 60 ? POLL_MS : 60);
  }
  return { ok: false, sent, late: true };
}
