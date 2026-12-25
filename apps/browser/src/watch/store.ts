// Where watches are kept, on this device (`storage.kv`): the list with every watch's state, what each remembers of its page, its last
// checks, and the events of all. A check is saved in one write, only if the watch is still as it was when the check began: a watch the
// person paused, changed or removed meanwhile keeps their word, and two checks at once are told of once.
import { NEVER_KV_KEY, onNeverList, readNeverList } from "../core/lookAgain";
import { readPartRef } from "../core/pagePart";
import { readTableRef } from "./table/ref";
import { mended } from "./core/cadence";
import { fitEvents } from "./core/eventRoom";
import { keepFitting, joined, unpack, withCheck, type Costs, type History, type Version } from "./core/history";
import { ruleOf, readRule } from "./core/rule";
import { addPoint, readPoints } from "./core/shop";
import type { EventDraft, Settled } from "./core/step";
import { CHECKS_KEPT, MINUTE, type Check, type Memory, type PricePoint, type Watch, type WatchEvent } from "./core/types";

export interface StoreCtx { cap(capability: string, op: string, args?: Record<string, unknown>): Promise<any> }

export const WATCH_KV = {
  list: "browser.watch.list",
  events: "browser.watch.events",
  /** What background loads have used today (core/backgroundLimits.ts `Ledger`). */
  ledger: "browser.watch.ledger",
  /** When the person was last told that pages cannot be checked, and why due checks wait now. */
  trouble: "browser.watch.trouble",
  page: (id: string) => `browser.watch.page.${id}`,
  checks: (id: string) => `browser.watch.checks.${id}`,
  /** How the price has moved (core/shop.ts). */
  prices: (id: string) => `browser.watch.prices.${id}`,
  /** How the page has changed: versions of its text (core/history.ts). */
  history: (id: string) => `browser.watch.history.${id}`,
  /** When the person last looked at each page's news (updates.ts). */
  seen: "browser.watch.seen",
} as const;

interface List { v: 1; watches: Watch[] }
interface Events { v: 1; next: number; events: WatchEvent[] }

export const get = async <T>(ctx: StoreCtx, key: string): Promise<T | undefined> => (await ctx.cap("storage.kv", "get", { key }))?.value ?? undefined;
const wrap = (v: unknown) => (v === undefined ? { present: false } : { present: true, value: v });

/** Everything a stored watch must have; one that lacks it is left out rather than breaking the rest. */
export function sound(w: Watch | null | undefined): Watch | null {
  if (!w || typeof w.id !== "string" || typeof w.url !== "string" || typeof w.every !== "number" || typeof w.until !== "number" || !w.owner) return null;
  const { part: kept, table: held, ...rest } = w, part = kept === undefined ? undefined : readPartRef(kept), table = held === undefined ? undefined : readTableRef(held);
  // A watch on one part or one table must not become a watch on the whole page because that cannot be read back.
  if (part === null || table === null) return null;
  return { ...rest, ...(part ? { part } : {}), ...(table ? { table } : {}), ask: typeof w.ask === "string" ? w.ask : "", rule: readRule(w.rule) ?? ruleOf(String(w.ask ?? "")) };
}
const listOf = (raw: List | undefined): Watch[] => (Array.isArray(raw?.watches) ? raw.watches.map(sound).filter((w): w is Watch => !!w) : []);
const eventsOf = (raw: Events | undefined): Events => (Array.isArray(raw?.events) && typeof raw.next === "number" ? raw : { v: 1, next: 1, events: [] });

export const readWatches = async (ctx: StoreCtx): Promise<Watch[]> => listOf(await get<List>(ctx, WATCH_KV.list));
export const readMemory = async (ctx: StoreCtx, id: string): Promise<Memory | undefined> => {
  const m = await get<Memory>(ctx, WATCH_KV.page(id));
  return m && Array.isArray(m.lines) && (m.via === "fetch" || m.via === "page") ? m : undefined;
};
export const readChecks = async (ctx: StoreCtx, id: string): Promise<Check[]> => { const c = await get<Check[]>(ctx, WATCH_KV.checks(id)); return Array.isArray(c) ? c : []; };
export const readPrices = async (ctx: StoreCtx, id: string): Promise<PricePoint[]> => readPoints(await get(ctx, WATCH_KV.prices(id)));
export const readHistory = async (ctx: StoreCtx, id: string): Promise<Version[]> => unpack(await get(ctx, WATCH_KV.history(id)));
export const readEvents = async (ctx: StoreCtx): Promise<WatchEvent[]> => eventsOf(await get<Events>(ctx, WATCH_KV.events)).events;

const TRIES = 12;

/**
 * What a plan for the list may bring along. `drop`: everything kept of these goes. `anew`: all but its
 * history. `forget`: its history alone, with the checks and prices that are part of it. */
interface Along { drop?: string[]; anew?: string[]; forget?: string[]; events?: EventDraft[] }
const PARTS = { drop: [WATCH_KV.page, WATCH_KV.checks, WATCH_KV.prices, WATCH_KV.history], anew: [WATCH_KV.page, WATCH_KV.checks, WATCH_KV.prices], forget: [WATCH_KV.checks, WATCH_KV.prices, WATCH_KV.history] } as const;

/** Change the list, again from the start when another call changed it first. `plan` answers null to change nothing. */
export async function changeWatches<T>(ctx: StoreCtx, plan: (watches: Watch[]) => ({ watches: Watch[]; result: T } & Along) | null): Promise<T | null> {
  for (let i = 0; i < TRIES; i++) {
    const raw = await get<List>(ctx, WATCH_KV.list), next = plan(listOf(raw));
    if (!next) return null;
    const checks: Record<string, unknown> = { [WATCH_KV.list]: wrap(raw) }, entries: Record<string, unknown> = { [WATCH_KV.list]: { v: 1, watches: next.watches } satisfies List };
    if (next.events?.length) await addEvents(ctx, next.watches, next.events, checks, entries);
    const deleteKeys = (["drop", "anew", "forget"] as const).flatMap((how) => (next[how] ?? []).flatMap((id) => PARTS[how].map((key) => key(id))));
    if ((await ctx.cap("storage.kv", "compareExchangeMany", { checks, entries, ...(deleteKeys.length ? { deleteKeys } : {}) }))?.swapped) return next.result;
  }
  throw Object.assign(new Error("The list of watched pages kept changing. Try again."), { code: "conflict" });
}

async function addEvents(ctx: StoreCtx, watches: readonly Watch[], drafts: readonly EventDraft[], checks: Record<string, unknown>, entries: Record<string, unknown>): Promise<WatchEvent[]> {
  const raw = await get<Events>(ctx, WATCH_KV.events), had = eventsOf(raw);
  const added = drafts.map((d, i) => ({ ...d, seq: had.next + i }));
  checks[WATCH_KV.events] = wrap(raw);
  entries[WATCH_KV.events] = { v: 1, next: had.next + added.length, events: fitEvents([...had.events, ...added], new Set(watches.map((w) => w.id))) } satisfies Events;
  return added;
}

/** Puts right what a clock that was wrong left behind (`mended`): in the watches, in what they had to say, and in what the person looked at. */
export async function mendTimes(ctx: StoreCtx, now: number): Promise<void> {
  const late = now + 2 * MINUTE, was = await readWatches(ctx);
  if (was.some((w) => mended(w, now) !== w)) await changeWatches(ctx, (watches) => ({ watches: watches.map((w) => mended(w, now)), result: true }));
  const seen = await get<{ v: 1; pages: Record<string, number> }>(ctx, WATCH_KV.seen), looked = Object.values(seen?.pages ?? {});
  if (!looked.some((t) => t > late) && !was.some((w) => (w.lastMatch?.at ?? 0) > late)) return;
  for (let i = 0; i < TRIES; i++) {
    const [pages, raw] = await Promise.all([get<typeof seen>(ctx, WATCH_KV.seen), get<Events>(ctx, WATCH_KV.events)]), { events, ...rest } = eventsOf(raw);
    // What was found before the person looked stays looked at, and what came after it stays new.
    const entries = {
      ...(raw ? { [WATCH_KV.events]: { ...rest, events: events.map((e) => (e.at > late ? { ...e, at: e.at > (pages?.pages?.[e.watch.id] ?? 0) ? now : now - 1 } : e)) } } : {}),
      ...(pages ? { [WATCH_KV.seen]: { ...pages, pages: Object.fromEntries(Object.entries(pages.pages ?? {}).map(([id, t]) => [id, t > late ? now - 1 : t])) } } : {}),
    };
    const checks = { [WATCH_KV.events]: wrap(raw), [WATCH_KV.seen]: wrap(pages) };
    if ((await ctx.cap("storage.kv", "compareExchangeMany", { checks, entries }))?.swapped) return;
  }
}

/** Save one check. Null when the watch changed or was checked by another call meanwhile: this one then never was. */
export async function saveCheck(ctx: StoreCtx, before: Watch, s: Settled): Promise<{ watch: Watch; events: WatchEvent[] } | null> {
  for (let i = 0; i < TRIES; i++) {
    const [raw, log, points] = await Promise.all([get<List>(ctx, WATCH_KV.list), readChecks(ctx, before.id), s.point ? readPrices(ctx, before.id) : []]);
    const prices = s.point ? addPoint(points, s.point) : null;
    const watches = listOf(raw), at = watches.findIndex((w) => w.id === before.id), now = watches[at];
    if (!now || now.updatedAt !== before.updatedAt || now.lastAt !== before.lastAt) return null;
    const checks: Record<string, unknown> = { [WATCH_KV.list]: wrap(raw) };
    const entries: Record<string, unknown> = {
      [WATCH_KV.list]: { v: 1, watches: watches.map((w, k) => (k === at ? s.watch : w)) } satisfies List,
      [WATCH_KV.checks(before.id)]: [...log, s.check].slice(-CHECKS_KEPT),
      ...(s.memory ? { [WATCH_KV.page(before.id)]: s.memory } : {}),
      ...(prices ? { [WATCH_KV.prices(before.id)]: prices } : {}),
    };
    const versions = await nextHistory(ctx, before, s, { was: points[points.length - 1], now: prices?.[prices.length - 1], moved: !!prices });
    if (versions) entries[WATCH_KV.history(before.id)] = versions;
    // Its own site is one Mini keeps nothing of now: what was kept of the page goes too. A page that led to such a site once keeps it.
    const never = s.check.problem === "never_kept" && onNeverList(before.url, readNeverList(await get(ctx, NEVER_KV_KEY).catch(() => undefined)));
    const deleteKeys = never ? [WATCH_KV.page(before.id), WATCH_KV.history(before.id)] : [];
    const events = s.events.length ? await addEvents(ctx, watches, s.events, checks, entries) : [];
    if ((await ctx.cap("storage.kv", "compareExchangeMany", { checks, entries, ...(deleteKeys.length ? { deleteKeys } : {}) }))?.swapped) return { watch: s.watch, events };
  }
  return null;
}

/** Its history with this check in it, or null when nothing worth keeping changed: most checks read and write nothing here. */
async function nextHistory(ctx: StoreCtx, before: Watch, s: Settled, costs: Costs): Promise<History | null> {
  // For the Browser's own use of a check nobody looks at a history.
  if (before.tell === "off" || (s.watch.lastChangeAt !== s.check.at && !costs.moved)) return null;
  const [have, memory] = await Promise.all([readHistory(ctx, before.id), readMemory(ctx, before.id)]), next = withCheck(have, before, s, memory, costs);
  return next && keepFitting(next, s.check.at);
}

/** How a page has changed, as an Undo needs it. */
export interface KeptHistory { versions: Version[]; checks: Check[]; prices: PricePoint[] }

/**
 * Delete what was kept of how a page changed: its versions, its last checks and its prices. The watch goes on, and starts again from how
 * the page is now. Null when it is no longer watched. A check that runs meanwhile counts for nothing, so it brings none of it back.
 */
export async function deleteHistory(ctx: StoreCtx, id: string): Promise<KeptHistory | null> {
  const [versions, checks, prices] = await Promise.all([readHistory(ctx, id), readChecks(ctx, id), readPrices(ctx, id)]);
  const done = await changeWatches(ctx, (watches) => (watches.some((w) => w.id === id) ? { watches: watches.map((w) => (w.id === id ? { ...w, updatedAt: Math.max(Date.now(), w.updatedAt + 1) } : w)), result: true, forget: [id] } : null));
  return done ? { versions, checks, prices } : null;
}
/** The Undo of it, with what was kept meanwhile. */
export async function putHistoryBack(ctx: StoreCtx, id: string, was: KeptHistory): Promise<void> {
  const now = Date.now(), [versions, checks, prices] = await Promise.all([readHistory(ctx, id), readChecks(ctx, id), readPrices(ctx, id)]);
  const all = keepFitting(joined(was.versions, versions), now), set = (key: string, value: unknown) => ctx.cap("storage.kv", "set", { key, value });
  if (all?.versions.length) await set(WATCH_KV.history(id), all);
  if (was.checks.length) await set(WATCH_KV.checks(id), [...was.checks, ...checks].slice(-CHECKS_KEPT));
  if (was.prices.length) await set(WATCH_KV.prices(id), readPoints([...was.prices, ...prices]));
}
