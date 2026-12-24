// Where the pages of bookings are kept: `page:<booking>`, one value each, beside the trips and never in one. Only this computer has
// them, also for a trip that is shared, and only the person reaches them: agents and other apps are refused.
import type { WorkerCtx } from "@mini/sdk/worker";
import type { Look, Watcher } from "./browserWatch";
import { problem, type Booking } from "./core";
import { daysBetween, localDay } from "./days";
import { type BookingPage, holdsCode, newTimes, type News, pageName, paceOf, type PageState, pageUrl, readPage, siteOf, withChanges, withoutNews } from "./pages";
import { isOver } from "./plan";
import { allTrips, getMany, readIn, rewrite } from "./store";

const PAGE = "page:";
const APP = "dev.mini.trips", BROWSER = "dev.mini.browser", ACTION = "trips.pages.keep.v1", ENTRY = "pages";
/** How long the page of a deleted booking waits for it to come back: as long as a deleted trip does. */
const GONE_DAYS = 30;
const PAGES_MAX = 50;

export interface PageOut {
  item: string; url: string; site: string; state: PageState;
  checked?: number;
  /** Minutes between two looks. Left out when it is not looked at any more. */
  every?: number;
  /** The address has the booking's code in it. */
  hasCode?: true;
  /** `fromTime`, `toTime`: a new time that the booking's form can be filled in with. */
  news?: News & { fromTime?: string; toTime?: string };
}

export function onlyPerson(ctx: WorkerCtx): void {
  if (ctx.actor.kind !== "user" || ctx.task) throw problem("Only you can link a booking to its page, in Trips itself.", "forbidden");
}
/** The schedule runs it as Trips, and the Browser runs it when it found something on a page that Trips asked about. */
export function onlyItself(ctx: WorkerCtx): void {
  if (ctx.task || ctx.actor.kind !== "app" || (ctx.actor.appId !== APP && ctx.actor.appId !== BROWSER)) throw problem("Only Trips itself does this.", "forbidden");
}

async function readPages(ctx: WorkerCtx): Promise<BookingPage[]> {
  return (await ctx.cap<{ entries: { value: unknown }[] }>("storage.kv", "getPrefix", { prefix: PAGE, limit: 2000 })).entries.flatMap((e) => readPage(e.value) ?? []);
}
/** Changes one page that is still there. Null when it is not. `work` may run again. */
async function edit(ctx: WorkerCtx, booking: string, work: (p: BookingPage) => BookingPage): Promise<BookingPage | null> {
  const key = PAGE + booking;
  let out: BookingPage | null = null;
  await rewrite(ctx, [key], (before) => {
    const was = readPage(before[key]);
    out = was && work(was);
    return out && JSON.stringify(out) !== JSON.stringify(was) ? { [key]: out } : {};
  });
  return out;
}
const erase = (ctx: WorkerCtx, booking: string) => ctx.cap("storage.kv", "delete", { key: PAGE + booking });

/** Every booking on this computer, by its id, in whichever project or workspace trip it is. */
async function bookingsOf(ctx: WorkerCtx): Promise<Map<string, Booking>> {
  const inside = await readIn(ctx, (await allTrips(ctx)).map((t) => t.id));
  return new Map([...inside.values()].flatMap((c) => c.bookings.map((b) => [b.id, b] as const)));
}

/** While there is a page to look at, Trips goes over them once an hour: a page is looked at more often as its day comes near, and not after it. */
async function keepEntry(ctx: WorkerCtx, on: boolean): Promise<void> {
  const have = (await ctx.cap<{ schedules: { id: string; enabled?: boolean }[] }>("schedule", "list", {})).schedules.find((s) => s.id === ENTRY);
  if (on && (!have || have.enabled === false)) await ctx.cap("schedule", "set", { id: ENTRY, action: ACTION, every: "1h", label: "Pages of your bookings" });
  if (!on && have) await ctx.cap("schedule", "remove", { id: ENTRY });
}

function seen(p: BookingPage, look: Look | undefined): BookingPage {
  if (!look) { const { told: _told, ...rest } = p; return { ...rest, state: "ended" }; }
  return { ...withChanges(p, look.changes), state: look.state, ...(look.checked ? { checked: look.checked } : {}) };
}

/**
 * Puts right what the Browser watches, and takes in what it found. A page whose booking is over is let go; one whose booking or trip
 * was deleted too, and it is watched again when that comes back. `fresh`: the booking whose page the person links just now.
 */
export async function keepPages(ctx: WorkerCtx, watcher: Watcher | null, now = Date.now(), fresh?: string): Promise<{ pages: BookingPage[]; /** The bookings still ahead whose page said something new. */ news: string[]; bookings: Map<string, Booking>; /** What the Browser did not take, by booking. It is asked again the next time. */ refused: Map<string, unknown> }> {
  const all = await readPages(ctx), bookings = all.length ? await bookingsOf(ctx) : new Map<string, Booking>(), today = localDay(now);
  const looks = watcher && all.some((p) => p.told) ? await watcher.read(new Map(all.filter((p) => p.told).map((p) => [p.booking, p.heard ?? p.since]))) : null;
  const pages: BookingPage[] = [], news: string[] = [], refused = new Map<string, unknown>();
  let on = false;
  for (const was of all) {
    const id = was.booking, b = bookings.get(id), pace = b ? paceOf(b, now) : null;
    if (!b && was.gone && daysBetween(was.gone, today) > GONE_DAYS) { await erase(ctx, id); continue; }
    let p: BookingPage | null = looks && was.told ? await edit(ctx, id, (x) => (x.told ? seen(x, looks.get(id)) : x)) : was;
    if (b && pace && p?.news && p.news.at !== was.news?.at) news.push(id);
    const wanted = b && pace && p?.state !== "ended" ? { key: id, name: pageName(b), every: pace.every, until: pace.stop } : null;
    if (p && watcher) {
      const told = wanted ? JSON.stringify([p.url, wanted.name, wanted.every, wanted.until]) : undefined;
      if (told !== p.told) {
        const { url } = p;
        try {
          if (wanted) await watcher.set({ ...wanted, url }, id === fresh); else await watcher.drop(id);
          p = await edit(ctx, id, ({ told: _told, ...x }) => (x.url === url && told ? { ...x, told } : x));
          // The person took the page off while the Browser was being told of it.
          if (!p && wanted) await watcher.drop(id);
        } catch (e) { refused.set(id, e); }
      }
    }
    if (p && !!p.gone === !!b) p = await edit(ctx, id, ({ gone: _gone, ...x }) => (b ? x : { ...x, gone: today }));
    on ||= !!wanted || !b;
    if (p) pages.push(p);
  }
  await keepEntry(ctx, on && !!watcher);
  return { pages, news, bookings, refused };
}

/**
 * In the background: the same, and one notice for what is new. It can be seen by others, so like the morning reminder it says neither
 * which trip or booking, nor a word of the page.
 */
export async function tellOfPages(ctx: WorkerCtx, watcher: Watcher | null): Promise<number> {
  const { pages, news } = await keepPages(ctx, watcher), [first] = news;
  if (first === undefined) return pages.length;
  const trips = await allTrips(ctx), inside = await readIn(ctx, trips.map((t) => t.id)), trip = trips.find((t) => inside.get(t.id)?.bookings.some((b) => b.id === first));
  await ctx.cap("notify", "toast", { text: news.length === 1 ? "The page of a booking changed" : `The pages of ${news.length} bookings changed`, action: "Open", view: { viewId: "main", ...(trip ? { params: { trip: trip.id, tab: "bookings" } } : {}) }, deliver: true });
  return pages.length;
}

function outOf(p: BookingPage, b: Booking, now: number): PageOut {
  const pace = paceOf(b, now);
  return {
    item: p.booking, url: p.url, site: siteOf(p.url), state: p.state, ...(p.checked ? { checked: p.checked } : {}), ...(pace && p.told ? { every: pace.every } : {}),
    ...(holdsCode(p.url, b) ? { hasCode: true as const } : {}), ...(p.news ? { news: { ...p.news, ...newTimes(p.news, b) } } : {}),
  };
}
/** The pages of these bookings, with what the Browser found by now. */
export async function pagesFor(ctx: WorkerCtx, watcher: Watcher | null, of: readonly Booking[]): Promise<PageOut[]> {
  const its = new Map(of.map((b) => [b.id, b])), now = Date.now();
  return (await keepPages(ctx, watcher, now)).pages.flatMap((p) => { const b = its.get(p.booking); return b ? [outOf(p, b, now)] : []; });
}

/** Links a booking to a page, in place of the one it had; without an address it takes that away. Says which one it had. */
export async function linkPage(ctx: WorkerCtx, watcher: Watcher | null, b: Booking, typed: unknown): Promise<{ page?: PageOut; was: string }> {
  const key = PAGE + b.id, old = readPage((await getMany(ctx, [key]))[key]), now = Date.now(), was = old?.url ?? "";
  if (typed === "") {
    await erase(ctx, b.id);
    if (old?.told) await watcher?.drop(b.id);
    await keepPages(ctx, watcher, now);
    return { was };
  }
  const url = pageUrl(typed);
  if (!watcher) throw problem("Mini’s Browser is needed to watch a page.", "conflict");
  if (!b.from) throw problem("Give the booking its day first, so that Mini knows how long to watch the page.");
  if (isOver(b, localDay(now)) || !paceOf(b, now)) throw problem("This booking is over, so there is nothing left to watch.");
  if (!old && (await readPages(ctx)).length >= PAGES_MAX) throw problem(`Trips watches at most ${PAGES_MAX} pages. Stop watching one first.`, "conflict");
  // What was found on another page, or before the watch ended, is not news of this one.
  if (!old || old.url !== url || old.state === "ended") {
    if (old?.told) await watcher.drop(b.id);
    await rewrite(ctx, [key], () => ({ [key]: { v: 1, booking: b.id, url, since: now, state: "waiting" } satisfies BookingPage }));
  }
  const { refused } = await keepPages(ctx, watcher, now, b.id);
  if (refused.has(b.id)) { if (!old) await erase(ctx, b.id); throw refused.get(b.id); }
  // The Browser looked at a new page right away: one that asks for a sign-in says so while the person is still there.
  const [page] = await pagesFor(ctx, watcher, [b]);
  return { ...(page ? { page } : {}), was };
}
/** The person has seen what changed. */
export const newsSeen = async (ctx: WorkerCtx, booking: string): Promise<void> => { await edit(ctx, booking, withoutNews); };
