// Storage: two values a trip (see core.ts), `gone:<id>` for a deleted trip that can still come back, and `list:<id>` for a packing
// list the person saved as their own. Every change reads what it touches and is written in one step only if nothing else changed it
// meanwhile; otherwise it starts again.
import type { WorkerCtx } from "@mini/sdk/worker";
import { emptyContents, problem, readContents, readTrip, type Contents, type Trip } from "./core";
import { daysBetween, isDay, localDay } from "./days";
import type { Packable } from "./packs";

const TRIP = "trip:", IN = "in:", GONE = "gone:", LIST = "list:";
const GONE_DAYS = 30;
const GONE_MAX = 30;
/** Someone who ticks quickly down a list has several changes on their way at once. */
const TRIES = 12;

export type Values = Record<string, unknown>;
export interface Gone { on: string; trip: Trip; contents: Contents }
export interface SavedList { v: 1; id: string; name: string; items: Packable[] }

let made = 0;
/** Sorts by the moment it was made, also for many made in one moment. */
export const newId = (n = made++): string => `${Date.now().toString(36)}${(n % 46_656).toString(36).padStart(3, "0")}${Math.random().toString(36).slice(2, 6)}`;

const prefix = async (ctx: WorkerCtx, at: string): Promise<unknown[]> =>
  (await ctx.cap<{ entries: { value: unknown }[] }>("storage.kv", "getPrefix", { prefix: at, limit: 2000 })).entries.map((e) => e.value);
export const getMany = async (ctx: WorkerCtx, keys: string[]): Promise<Values> => (keys.length ? ((await ctx.cap<{ values?: Values }>("storage.kv", "getMany", { keys })).values ?? {}) : {});

export const readTrips = async (ctx: WorkerCtx): Promise<Trip[]> => (await prefix(ctx, TRIP)).flatMap((v) => readTrip(v) ?? []);
export async function readIn(ctx: WorkerCtx, ids: readonly string[]): Promise<Map<string, Contents>> {
  const values = await getMany(ctx, ids.map((id) => IN + id));
  return new Map(ids.map((id) => [id, readContents(values[IN + id])]));
}

export const readOne = async (ctx: WorkerCtx, id: string): Promise<Contents> => (await readIn(ctx, [id])).get(id) ?? emptyContents();

/** Reads one trip, changes it, and writes what changed. `work` may run again, so it must keep nothing outside itself. */
export async function change<T>(ctx: WorkerCtx, id: string, work: (trip: Trip, contents: Contents, also: Values) => { trip?: Trip; contents?: Contents; also?: Values; out: T }, also: readonly string[] = []): Promise<T> {
  const keys = [TRIP + id, IN + id, ...also];
  for (let i = 0; i < TRIES; i++) {
    const before = await getMany(ctx, keys);
    const trip = readTrip(before[TRIP + id]);
    if (!trip) throw problem("That trip is not there any more.", "not_found");
    const next = work(trip, readContents(before[IN + id]), before);
    const checks = Object.fromEntries(keys.map((k) => [k, Object.hasOwn(before, k) ? { present: true, value: before[k] } : { present: false }]));
    const entries = { ...(next.trip ? { [TRIP + id]: next.trip } : {}), ...(next.contents ? { [IN + id]: next.contents } : {}), ...next.also };
    if (!Object.keys(entries).length) return next.out;
    if ((await ctx.cap<{ swapped: boolean }>("storage.kv", "compareExchangeMany", { checks, entries })).swapped) return next.out;
  }
  throw problem("This trip is being changed somewhere else. Try again in a moment.", "conflict");
}

const write = (ctx: WorkerCtx, entries: Values, deleteKeys: string[] = []) => ctx.cap("storage.kv", "compareExchangeMany", { checks: {}, entries, deleteKeys });

/** Writes values built from what `keys` hold now, if nothing changed them meanwhile. `make` may run again. */
export async function rewrite(ctx: WorkerCtx, keys: readonly string[], make: (before: Values) => Values): Promise<void> {
  for (let i = 0; i < TRIES; i++) {
    const before = await getMany(ctx, [...keys]);
    const checks = Object.fromEntries(keys.map((k) => [k, Object.hasOwn(before, k) ? { present: true, value: before[k] } : { present: false }]));
    if ((await ctx.cap<{ swapped: boolean }>("storage.kv", "compareExchangeMany", { checks, entries: make(before) })).swapped) return;
  }
  throw problem("Your trips are being changed somewhere else. Try again in a moment.", "conflict");
}
export const tripEntries = (trip: Trip, contents: Contents): Values => ({ [TRIP + trip.id]: trip, [IN + trip.id]: contents });

export const addTrip = (ctx: WorkerCtx, trip: Trip, contents: Contents = emptyContents()) => write(ctx, tripEntries(trip, contents));

export const readTripById = async (ctx: WorkerCtx, id: string): Promise<Trip | null> => readTrip((await getMany(ctx, [TRIP + id]))[TRIP + id]);

/** Deleted trips that can still come back, the latest first. */
export async function readGone(ctx: WorkerCtx): Promise<Gone[]> {
  const today = localDay(Date.now());
  return (await prefix(ctx, GONE)).flatMap((v) => {
    const g = v as Partial<Gone> | null, trip = readTrip(g?.trip);
    return trip && isDay(g?.on) && daysBetween(g.on, today) <= GONE_DAYS ? [{ on: g.on, trip, contents: readContents(g.contents) }] : [];
  }).sort((a, b) => (a.on < b.on ? 1 : a.on > b.on ? -1 : 0));
}
export async function deleteTrip(ctx: WorkerCtx, id: string): Promise<Trip> {
  const [values, gone, all] = await Promise.all([getMany(ctx, [TRIP + id, IN + id]), readGone(ctx), ctx.cap<{ keys: string[] }>("storage.kv", "list", { prefix: GONE })]);
  const trip = readTrip(values[TRIP + id]);
  if (!trip) throw problem("That trip is not there any more.", "not_found");
  const kept = new Set(gone.slice(0, GONE_MAX - 1).map((g) => GONE + g.trip.id));
  const entry: Gone = { on: localDay(Date.now()), trip, contents: readContents(values[IN + id]) };
  await write(ctx, { [GONE + id]: entry }, [TRIP + id, IN + id, ...all.keys.filter((k) => !kept.has(k) && k !== GONE + id)]);
  return trip;
}
export async function restoreTrip(ctx: WorkerCtx, id: string): Promise<Trip> {
  const g = (await readGone(ctx)).find((x) => x.trip.id === id);
  if (!g) throw problem("That trip can no longer be brought back.", "not_found");
  await write(ctx, { [TRIP + id]: g.trip, [IN + id]: g.contents }, [GONE + id]);
  return g.trip;
}

export async function readLists(ctx: WorkerCtx): Promise<SavedList[]> {
  return (await prefix(ctx, LIST)).flatMap((v) => {
    const l = v as Partial<SavedList> | null;
    return l && typeof l.id === "string" && typeof l.name === "string" && Array.isArray(l.items) ? [l as SavedList] : [];
  });
}
export const writeList = (ctx: WorkerCtx, list: SavedList) => ctx.cap("storage.kv", "set", { key: LIST + list.id, value: list });
export const removeList = (ctx: WorkerCtx, id: string) => ctx.cap("storage.kv", "delete", { key: LIST + id });
