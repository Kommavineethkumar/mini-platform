// Where the pages of bookings are kept: `page:<booking>`, one value each, beside the trips and never in one. Only this computer has
// them, also for a trip that is shared, and only the person reaches them: agents and other apps are refused.
import type { WorkerCtx } from "@mini/sdk/worker";
import type { Found, Look, Watcher } from "./browserWatch";
import { problem, type Booking } from "./core";
import { daysBetween, localDay } from "./days";
import { type BookingPage, cardId, holdsCode, inLastHours, isWatched, leavesAt, newTimes, type News, pageName, paceOf, type PageState, pageUrl, readPage, siteOf, withChanges, withoutNews } from "./pages";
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
  /** A notice may come at any hour in the last 4 hours before it leaves. */
  anyHour?: true;
  /** `fromTime`, `toTime`: a new time that the booking's form can be filled in with. */
  news?: News & { fromTime?: string; toTime?: string };
}

/** The person, or Trips' own screen, which the host names as the app. An agent and another app are refused. */
export function onlyPerson(ctx: WorkerCtx): void {
  const { actor } = ctx, theirs = actor.kind === "user" || (actor.kind === "app" && actor.appId === APP);
  if (!theirs || ctx.task) throw problem("Only you can link a booking to its page, in Trips itself.", "forbidden");
}
/** The Browser runs it, with what it found. */
export const fromBrowser = (ctx: WorkerCtx): boolean => ctx.actor.kind === "app" && ctx.actor.appId === BROWSER;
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
 * was deleted too, and it is watched again when that comes back. `fresh`: the booking whose page the person links just now. `event`: what
 * the Browser hands over just now.
 */
export async function keepPages(ctx: WorkerCtx, watcher: Watcher | null, now = Date.now(), fresh?: string, event?: Found): Promise<{ pages: BookingPage[]; bookings: Map<string, Booking>; /** What the Browser did not take, by booking. It is asked again the next time. */ refused: Map<string, unknown> }> {
  const all = await readPages(ctx), bookings = all.length ? await bookingsOf(ctx) : new Map<string, Booking>(), today = localDay(now);
  const looks = watcher && all.some((p) => p.told) ? await watcher.read(new Map(all.filter((p) => p.told).map((p) => [p.booking, p.heard ?? p.since])), all.some((p) => p.booking === event?.key && p.url === event.url) ? event : undefined) : null;
  const pages: BookingPage[] = [], refused = new Map<string, unknown>();
  let on = false;
  for (const was of all) {
    const id = was.booking, b = bookings.get(id), pace = b ? paceOf(b, now) : null;
    if (!b && was.gone && daysBetween(was.gone, today) > GONE_DAYS) { await erase(ctx, id); continue; }
    let p: BookingPage | null = looks && was.told ? await edit(ctx, id, (x) => (x.told ? seen(x, looks.get(id)) : x)) : was;
    const wanted = b && pace && p && isWatched(p) ? { key: id, name: pageName(b), every: pace.every, until: pace.stop } : null;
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
  return { pages, bookings, refused };
}

const CHANGED = "The page of a booking changed";
/** This run is the one that tells of it. What was told is kept before it is sent: twice is worse than a notice lost to a crash. */
async function claim(ctx: WorkerCtx, { booking, news }: BookingPage, card?: string): Promise<boolean> {
  let mine = false;
  await edit(ctx, booking, (p) => {
    mine = !!p.news && p.news.at === news?.at && p.rung !== p.news.at;
    return mine ? { ...p, rung: news?.at ?? 0, ...(card ? { cards: [...(p.cards ?? []), card] } : {}) } : p;
  });
  return mine;
}
/** The person's quiet hours, or Mini's Do Not Disturb. A host that cannot say holds native notices back itself. */
const hushed = async (ctx: WorkerCtx, watcher: Watcher): Promise<boolean> =>
  (await ctx.cap<{ on?: unknown }>("notify", "dnd", {}).then((d) => d?.on === true, () => false)) || (await watcher.quietUntil()) !== null;

/**
 * In the background: the same, and one notice for what is new. It can be seen by others, so like the morning reminder it says neither
 * which trip or booking, nor a word of the page. In quiet hours and Do Not Disturb what is new waits, and goes out as one notice after
 * them. Only for a flight, train or bus about to leave, where the person ticked it, does it come at any hour: `urgent` is the one kind
 * that Do Not Disturb lets through (crates/mini-host/src/delivery.rs).
 */
export async function tellOfPages(ctx: WorkerCtx, watcher: Watcher | null, event?: Found): Promise<number> {
  const { pages, bookings } = await keepPages(ctx, watcher, Date.now(), undefined, event), now = Date.now();
  const due = pages.flatMap((p) => { const b = bookings.get(p.booking); return b && p.news && p.rung !== p.news.at && paceOf(b, now) ? [{ p, b, soon: !!p.anyHour && inLastHours(b, now) }] : []; });
  if (!watcher || !due.length) return pages.length;
  const trips = await allTrips(ctx), inside = await readIn(ctx, trips.map((t) => t.id)), tripOf = (b: Booking): string => trips.find((t) => inside.get(t.id)?.bookings.some((x) => x.id === b.id))?.id ?? "";
  for (const { p, b } of due.filter((d) => d.soon)) {
    const id = cardId(tripOf(b), b.id, p.news?.at ?? 0);
    if (await claim(ctx, p, id)) await ctx.cap("notify", "activity", { op: "start", id, kind: "generic", icon: "bell", priority: "urgent", title: CHANGED, subtitle: "Open Trips to see it", staleAt: leavesAt(b) });
  }
  const rest = due.filter((d) => !d.soon), [first] = rest;
  if (!first || (await hushed(ctx, watcher))) return pages.length;
  let told = 0;
  for (const { p } of rest) if (await claim(ctx, p)) told++;
  const trip = tripOf(first.b);
  if (told) await ctx.cap("notify", "toast", { text: told === 1 ? CHANGED : `The pages of ${told} bookings changed`, action: "Open", view: { viewId: "main", ...(trip ? { params: { trip, tab: "bookings" } } : {}) }, deliver: true });
  return pages.length;
}
/** Takes the entries of a page's notices out of the island. */
async function putAway(ctx: WorkerCtx, cards: readonly string[] = []): Promise<void> {
  for (const id of cards) await ctx.cap("notify", "activity", { op: "end", id, dismissAfterMs: 0 }).catch(() => {});
}

function outOf(p: BookingPage, b: Booking, now: number): PageOut {
  const pace = paceOf(b, now);
  return {
    item: p.booking, url: p.url, site: siteOf(p.url), state: p.state, ...(p.checked ? { checked: p.checked } : {}), ...(pace && p.told ? { every: pace.every } : {}),
    ...(holdsCode(p.url, b) ? { hasCode: true as const } : {}), ...(p.anyHour && leavesAt(b) !== null ? { anyHour: true as const } : {}), ...(p.news ? { news: { ...p.news, ...newTimes(p.news, b) } } : {}),
  };
}
/** The pages of these bookings, with what the Browser found by now. */
export async function pagesFor(ctx: WorkerCtx, watcher: Watcher | null, of: readonly Booking[]): Promise<PageOut[]> {
  const its = new Map(of.map((b) => [b.id, b])), now = Date.now();
  return (await keepPages(ctx, watcher, now)).pages.flatMap((p) => { const b = its.get(p.booking); return b ? [outOf(p, b, now)] : []; });
}

/**
 * Links a booking to a page, in place of the one it had; without an address it takes that away. Says what it had. `anyHour`: the tick
 * for a flight, train or bus. Left out, the same page keeps what it had, and another one begins without it. Without `watch` only the
 * address is kept, as the way back to the page: nothing looks at it, and one that was watched is let go.
 */
export async function linkPage(ctx: WorkerCtx, watcher: Watcher | null, b: Booking, typed: unknown, anyHour?: boolean, watch = true): Promise<{ page?: PageOut; was: string; hadAnyHour: boolean; /** Whether the one it had was looked at. */ watched: boolean }> {
  const key = PAGE + b.id, old = readPage((await getMany(ctx, [key]))[key]), now = Date.now(), was = old?.url ?? "", hadAnyHour = !!old?.anyHour, watched = !!old && isWatched(old);
  if (typed === "") {
    await erase(ctx, b.id);
    await putAway(ctx, old?.cards);
    if (old?.told) await watcher?.drop(b.id);
    await keepPages(ctx, watcher, now);
    return { was, hadAnyHour, watched };
  }
  const url = pageUrl(typed);
  if (!watch) {
    await rewrite(ctx, [key], () => ({ [key]: { v: 1, booking: b.id, url, since: now, state: "link" } satisfies BookingPage }));
    await putAway(ctx, old?.cards);
    if (old?.told) await watcher?.drop(b.id);
    const [page] = await pagesFor(ctx, watcher, [b]);
    return { ...(page ? { page } : {}), was, hadAnyHour, watched };
  }
  if (!watcher) throw problem("Mini’s Browser is needed to watch a page.", "conflict");
  if (!b.from) throw problem("Give the booking its day first, so that Mini knows how long to watch the page.");
  if (isOver(b, localDay(now)) || !paceOf(b, now)) throw problem("This booking is over, so there is nothing left to watch.");
  if (!watched && (await readPages(ctx)).filter(isWatched).length >= PAGES_MAX) throw problem(`Trips watches at most ${PAGES_MAX} pages. Stop watching one first.`, "conflict");
  // What was found on another page, or before the watch ended, is not news of this one.
  if (!old || old.url !== url || !watched) {
    await putAway(ctx, old?.cards);
    if (old?.told) await watcher.drop(b.id);
    await rewrite(ctx, [key], () => ({ [key]: { v: 1, booking: b.id, url, since: now, state: "waiting" } satisfies BookingPage }));
  }
  const any = (anyHour ?? (old?.url === url && hadAnyHour)) && leavesAt(b) !== null;
  await edit(ctx, b.id, ({ anyHour: _was, ...p }) => (any ? { ...p, anyHour: true } : p));
  const { refused } = await keepPages(ctx, watcher, now, b.id);
  if (refused.has(b.id)) { if (!old) await erase(ctx, b.id); else if (!watched) await rewrite(ctx, [key], () => ({ [key]: old })); throw refused.get(b.id); }
  // The Browser looked at a new page right away: one that asks for a sign-in says so while the person is still there.
  const [page] = await pagesFor(ctx, watcher, [b]);
  return { ...(page ? { page } : {}), was, hadAnyHour, watched };
}
/** The person has seen what changed. */
export const newsSeen = async (ctx: WorkerCtx, booking: string): Promise<void> => {
  let up: readonly string[] | undefined;
  await edit(ctx, booking, ({ cards, ...p }) => { up = cards; return withoutNews(p); });
  await putAway(ctx, up);
};
