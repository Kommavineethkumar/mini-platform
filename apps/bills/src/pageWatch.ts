// Bills and the Browser's page watcher (docs/design/page-watch.md). The Browser looks at a linked page once a day and says when
// anything on it changed; Bills then asks it for the prices there. Bills opens no page and reads none itself. Which watch stands for
// which page, and which pages are to be read, is kept under `pages`.
//
// The Browser calls while it is in the middle of its own checks, so nothing is read then: the page is marked, and Mini's schedule
// starts the reading a moment later. The same entry brings the second look a new price needs, and one look in the week before a bill
// has to be decided on, should the watcher have missed a change. Else it runs once a day and finds nothing to read.
import type { WorkerCtx } from "@mini/sdk/worker";
import { daysBetween, isDay, localDay } from "./days";
import { swap, TRIES, values } from "./kv";
import type { Look, PlanPrice } from "./pricePage";

const PAGES = "pages", ENTRY = "prices", LABEL = "Look at price pages", BROWSER = "dev.mini.browser";
export const LOOK = "bills.price.look.v1", CHANGED = "bills.price.changed.v1";
const MINUTE = 60_000, AGAIN_MS = 6 * 60 * MINUTE;
/** Read in one go, and tried again after a page could not be read. */
const AT_ONCE = 5, TRIES_MAX = 4;
/** The Browser was busy with other pages: asked again after this, or when it says. A run that took this long leaves the rest for the next. */
const BUSY_MS = 20 * MINUTE, RUN_MS = 2 * MINUTE;
/** A watch ends by itself after this many days unless it is wanted still, which is said this often. */
const DAYS = 366, RENEW_DAYS = 7;
/** The time of the daily run, when nothing is due before. */
const DAILY = "08:20";

/** `watch`: its id in the Browser. `due`: when to read its prices. `tries`: readings in a row that failed. */
interface Kept { watch?: string; due?: number; tries?: number }
interface Pages { /** The day of the last run, and the day the watches were last kept going. */ day: string; renewed: string; pages: Record<string, Kept>; /** Bills with a new price the person has not been told of, and when to try again if it was not the time. */ news?: string[]; hold?: number }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const whole = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
function readPages(v: unknown): Pages {
  const o = isObj(v) ? v : {};
  const news = Array.isArray(o.news) ? o.news.filter((x) => typeof x === "string") : [];
  return {
    ...(news.length ? { news, ...(whole(o.hold) ? { hold: o.hold } : {}) } : {}),
    day: isDay(o.day) ? o.day : "", renewed: isDay(o.renewed) ? o.renewed : "",
    pages: Object.fromEntries(Object.entries(isObj(o.pages) ? o.pages : {}).flatMap(([url, k]) => (isObj(k) ? [[url, { ...(typeof k.watch === "string" ? { watch: k.watch } : {}), ...(whole(k.due) ? { due: k.due } : {}), ...(whole(k.tries) ? { tries: k.tries } : {}) }]] : []))),
  };
}
async function changePages(ctx: WorkerCtx, make: (p: Pages) => Pages): Promise<Pages> {
  for (let i = 0; i < TRIES; i++) {
    const seen = await values(ctx, [PAGES]), next = make(readPages(seen[PAGES])), none = !Object.keys(next.pages).length;
    if (await swap(ctx, seen, [PAGES], none ? {} : { [PAGES]: { v: 1, ...next } }, none ? [PAGES] : [])) return next;
  }
  return readPages((await values(ctx, [PAGES]))[PAGES]);
}

const codeOf = (e: unknown): string | undefined => (e as { code?: string } | null)?.code;

/** Whether the Browser is here and can watch pages, with the end of the person's quiet hours when they are on. Null for an older one, which has no such action. */
async function browserHere(ctx: WorkerCtx): Promise<{ quietUntil?: number | null } | null> {
  try { return (await ctx.invoke<{ quietUntil?: number | null } | undefined>("browser.watch.plan.v1", { ask: "" })) ?? {}; } catch { return null; }
}

/** Page updates' own quiet hours until the person sets others (docs/design/page-updates.md), for a Browser that does not say. */
const QUIET_FROM = 22, QUIET_TO = 8;
function usualQuiet(now: number): number | null {
  const at = new Date(now), hour = at.getHours();
  if (hour >= QUIET_TO && hour < QUIET_FROM) return null;
  return new Date(at.getFullYear(), at.getMonth(), at.getDate() + (hour >= QUIET_FROM ? 1 : 0), QUIET_TO).getTime();
}
/** Until when nothing is to be told: quiet hours, or Mini's Do Not Disturb. Null when it may be told now. */
async function heldUntil(ctx: WorkerCtx, quiet: number | null | undefined, now: number): Promise<number | null> {
  const dnd = await ctx.cap<{ on?: boolean; until?: number | null }>("notify", "dnd", {}).catch(() => null);
  const ends = [quiet === undefined ? usualQuiet(now) : quiet, dnd?.on ? dnd.until ?? now + 60 * MINUTE : null].filter((t): t is number => typeof t === "number" && t > now);
  return ends.length ? Math.max(...ends) : null;
}

/** The watch of a page, made or kept going. Undefined when the Browser refuses it: some sites are never kept. */
async function watchOf(ctx: WorkerCtx, url: string, id: string | undefined): Promise<string | undefined> {
  if (id) {
    // Another year from today. One the person paused in the Browser stays paused.
    try { return (await ctx.invoke<{ watch: { id: string } }>("browser.watch.edit.v1", { id, days: DAYS })).watch.id; } catch (e) { if (codeOf(e) !== "not_found") return id; }
  }
  try { return (await ctx.invoke<{ watch: { id: string } }>("browser.watch.create.v1", { url, every: "day", once: false, days: DAYS, tell: "quiet", call: CHANGED, check: false })).watch.id; } catch { return undefined; }
}

/** What the page's prices are now, as the Browser reads them. Mini can be busy with other pages, which says nothing of this one: `busy` is when to ask again. */
async function read(ctx: WorkerCtx, url: string): Promise<Look | { busy: number }> {
  try {
    const r = await ctx.invoke<{ prices?: unknown }>("browser.prices.read.v1", { url });
    return Array.isArray(r.prices) ? { prices: r.prices as PlanPrice[] } : { failed: true };
  } catch (e) {
    if (codeOf(e) !== "conflict") return { failed: true };
    const { detail } = e as { detail?: unknown }, now = Date.now(), at = isObj(detail) && whole(detail.retryAt) ? detail.retryAt : 0;
    return { busy: Math.min(Math.max(at, now + BUSY_MS), now + 24 * 60 * MINUTE) };
  }
}

/** One entry in Mini's schedule while a page is linked: for the one that is due first, else for tomorrow. */
async function plan(ctx: WorkerCtx, { pages, hold }: Pages, now: number): Promise<void> {
  if (!Object.keys(pages).length) { await ctx.cap("schedule", "remove", { id: ENTRY }); return; }
  const due = [...Object.values(pages).flatMap((k) => k.due ?? []), ...(hold === undefined ? [] : [hold])].sort((a, b) => a - b)[0];
  // The schedule goes by the minute, so the next whole one might be over already.
  const at = new Date(Math.max(due ?? now, now + 2 * MINUTE)), clock = due === undefined ? DAILY : `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
  await ctx.cap("schedule", "set", { id: ENTRY, action: LOOK, daily: clock, tzOffsetMinutes: 0 - at.getTimezoneOffset(), catchUp: true, label: LABEL });
}

export interface Wanted { url: string; /** Nothing is known of it yet. */ fresh: boolean; /** To be read today if it was not: it could not be last time, or its bill has to be decided on soon. */ late: boolean }
/**
 * Puts the watches right for the pages that are wanted, then reads those that are due. `note` takes in what a page showed and says
 * whether a new price there needs a second look, and which bills have one that is certain. `tell` says so to the person: at once, or in
 * one notice when quiet hours and Do Not Disturb are over.
 */
export async function lookAtPages(ctx: WorkerCtx, wanted: readonly Wanted[], note: (url: string, look: Look) => Promise<{ again: boolean; news: string[] }>, tell: (bills: readonly string[]) => Promise<void>): Promise<{ there: boolean; looked: number }> {
  const now = Date.now(), day = localDay(now), had = readPages((await values(ctx, [PAGES]))[PAGES]), urls = new Set(wanted.map((w) => w.url));
  const browser = await browserHere(ctx);
  if (!browser) return { there: false, looked: 0 };
  if (!urls.size && !Object.keys(had.pages).length) return { there: true, looked: 0 };

  const gone = Object.entries(had.pages).filter(([url]) => !urls.has(url)), ids: Record<string, string | undefined> = {}, renew = !had.renewed || daysBetween(had.renewed, day) >= RENEW_DAYS;
  for (const [, { watch }] of gone) if (watch) await ctx.invoke("browser.watch.remove.v1", { id: watch }).catch(() => { /* it is gone there already */ });
  for (const url of urls) { const watch = had.pages[url]?.watch; ids[url] = watch && !renew ? watch : await watchOf(ctx, url, watch); }
  const pages = await changePages(ctx, (p) => ({
    ...p, day, renewed: renew ? day : had.renewed,
    pages: Object.fromEntries([...urls].map((url) => { const k = p.pages[url] ?? {}, id = ids[url], fresh = wanted.some((w) => w.url === url && (w.fresh || (w.late && had.day !== day))); return [url, { ...k, ...(id ? { watch: id } : {}), ...(fresh && k.due === undefined ? { due: now } : {}) }]; })),
  }));

  const due = Object.entries(pages.pages).filter(([, k]) => k.due !== undefined && k.due <= now).slice(0, AT_ONCE), after: Record<string, Kept> = {}, news: string[] = [];
  let asked = 0;
  for (const [url, { watch, tries = 0 }] of due) {
    if (Date.now() - now > RUN_MS) break;
    const look = await read(ctx, url);
    // Those not asked for yet would be turned away too.
    if ("busy" in look) { for (const [u, k] of due.slice(asked)) after[u] = { ...k, due: look.busy }; break; }
    asked++;
    const failed = "failed" in look, { again, news: here } = await note(url, look), more = failed ? tries < TRIES_MAX : again;
    news.push(...here);
    after[url] = { ...(watch ? { watch } : {}), ...(more ? { due: now + AGAIN_MS } : {}), ...(failed ? { tries: Math.min(tries + 1, TRIES_MAX) } : {}) };
  }
  const left = due.length ? await changePages(ctx, (p) => ({ ...p, pages: Object.fromEntries(Object.entries(p.pages).map(([url, k]) => [url, after[url] && k.due !== undefined && k.due <= now ? after[url] : k])) })) : pages;
  await plan(ctx, await tellNews(ctx, left, news, browser.quietUntil, now, tell), Date.now());
  return { there: true, looked: asked };
}

/** What is told is let go of first, so two runs at once never tell twice. */
async function tellNews(ctx: WorkerCtx, had: Pages, fresh: readonly string[], quiet: number | null | undefined, now: number, tell: (bills: readonly string[]) => Promise<void>): Promise<Pages> {
  if (!fresh.length && !had.news?.length) return had;
  const hold = await heldUntil(ctx, quiet, now);
  let all: string[] = [];
  const next = await changePages(ctx, ({ news = [], hold: _was, ...p }) => { all = [...new Set([...news, ...fresh])]; return hold === null ? p : { ...p, news: all, hold }; });
  if (hold === null && all.length) await tell(all);
  return next;
}

/** The Browser says that something on a page changed. What it says of the page is not looked at: only which of ours it is. */
export async function pageChanged(ctx: WorkerCtx, event: unknown): Promise<boolean> {
  if (ctx.actor.kind !== "app" || ctx.actor.appId !== BROWSER) throw Object.assign(new Error("Only the Browser says that a page changed."), { code: "forbidden" });
  const id = isObj(event) && isObj(event.watch) ? event.watch.id : undefined, now = Date.now();
  let ours = false;
  const pages = await changePages(ctx, (p) => ({ ...p, pages: Object.fromEntries(Object.entries(p.pages).map(([url, k]) => { if (typeof id !== "string" || k.watch !== id) return [url, k]; ours = true; const { tries: _again, ...rest } = k; return [url, { ...rest, due: now }]; })) }));
  if (ours) await plan(ctx, pages, now);
  return ours;
}
