// Storage: two values a trip (see core.ts), `gone:<id>` for a deleted trip that can still come back, and `list:<id>` for a packing
// list the person saved as their own. Every change reads what it touches and is written in one step only if nothing else changed it
// meanwhile; otherwise it starts again. A trip a team shares is kept in the same way, but as a copy of what the team's room holds: only
// the open app changes the shared part of it, there first (`TeamWriter`), and everything that reads trips finds the copy here.
import type { WorkerCtx } from "@mini/sdk/worker";
import { collabScopeKey } from "@mini/types";
import { emptyContents, problem, readContents, readTrip, type Contents, type Trip } from "./core";
import { isOwn, LIST_ROOM, ownAfter, readListed, same, type Whole } from "./team";
import { daysBetween, isDay, localDay } from "./days";
import type { Packable } from "./packs";
import { forgetJournal } from "./journalStore";
import { contentsOver, tripOver, unread } from "./stored";

const TRIP = "trip:", IN = "in:", GONE = "gone:", LIST = "list:";
const GONE_DAYS = 30;
/** As many as there can be trips: the person is told that each is kept for its days. */
const GONE_MAX = 300;
/** Someone who ticks quickly down a list has several changes on their way at once. */
const TRIES = 12;

export type Values = Record<string, unknown>;
export interface Gone { on: string; trip: Trip; contents: Contents; /** Its days stood on the person's Schedule, and went with it. */ scheduled?: true }
/** What the open app adds to its own calls for a trip a team shares (teamRooms.ts). The host's worker has none. */
export interface TeamWriter {
  /** Brings the copy kept here up to what the trip's room holds now. */
  fresh(id: string): Promise<void>;
  /** Sends what a change came to. False when the trip is not as `before` says any more. */
  commit(before: Whole, after: Whole): Promise<boolean>;
}
type Ctx = WorkerCtx & { team?: TeamWriter };
export interface SavedList { v: 1; id: string; name: string; items: Packable[] }

let made = 0;
/** Sorts by the moment it was made, also for many made in one moment. */
export const newId = (n = made++): string => `${Date.now().toString(36)}${(n % 46_656).toString(36).padStart(3, "0")}${Math.random().toString(36).slice(2, 6)}`;

const prefix = async (ctx: WorkerCtx, at: string): Promise<unknown[]> =>
  (await ctx.cap<{ entries: { value: unknown }[] }>("storage.kv", "getPrefix", { prefix: at, limit: 2000 })).entries.map((e) => e.value);
export const getMany = async (ctx: WorkerCtx, keys: string[]): Promise<Values> => (keys.length ? ((await ctx.cap<{ values?: Values }>("storage.kv", "getMany", { keys })).values ?? {}) : {});

/** Every trip on this computer, the ones shared in another project or workspace too. */
export const allTrips = async (ctx: WorkerCtx): Promise<Trip[]> => (await prefix(ctx, TRIP)).flatMap((v) => readTrip(v) ?? []);
/** What a project shares is listed in that project alone. */
export const readTrips = async (ctx: WorkerCtx): Promise<Trip[]> => (await allTrips(ctx)).filter((t) => !t.team || t.team.project === (ctx.context?.project ?? ""));
/** The ones that the person may still see here. A shared one is there only while this device's copy of the team's own list has it: a
 *  worker can not ask the team, and the copy of a trip stays until Trips is opened again. */
export async function readSeen(ctx: WorkerCtx): Promise<Trip[]> {
  const all = await readTrips(ctx), { account, org, workspace, project } = ctx.context ?? {}, own = all.filter((t) => !t.team);
  if (own.length === all.length || !account) return own;
  const scope = collabScopeKey(project ? "project" : "workspace", { account, ...(org ? { orgId: org } : {}), workspaceId: workspace, ...(project ? { projectId: project } : {}) }), at = `collab/v1/t/${scope}/${LIST_ROOM}`;
  const [flags, { entries }] = await Promise.all([getMany(ctx, [`${at}/access-removed`]), ctx.cap<{ entries: { key: string; value: unknown }[] }>("storage.kv", "getPrefix", { prefix: `${at}/e/`, limit: 2000 })]);
  if (flags[`${at}/access-removed`] === true) return own;
  const listed = new Set(entries.flatMap(({ key, value }) => { const id = key.slice(at.length + 3), e = value as { tomb?: unknown; value?: unknown } | null; return e && e.tomb !== true && readListed(id, e.value) ? [id] : []; }));
  return all.filter((t) => !t.team || (t.team.scope === scope && listed.has(t.id)));
}
export async function readIn(ctx: WorkerCtx, ids: readonly string[]): Promise<Map<string, Contents>> {
  const values = await getMany(ctx, ids.map((id) => IN + id));
  return new Map(ids.map((id) => [id, readContents(values[IN + id])]));
}

export const readOne = async (ctx: WorkerCtx, id: string): Promise<Contents> => (await readIn(ctx, [id])).get(id) ?? emptyContents();

/** That these values are still as they were read. */
const checksOf = (read: Values, keys: readonly string[]): Values => Object.fromEntries(keys.map((k) => [k, Object.hasOwn(read, k) ? { present: true, value: read[k] } : { present: false }]));
/** `raw`: the trip and what is in it as they are stored. */
type Stored = Whole & { raw: { trip: unknown; contents: unknown }; checks: Values; /** The other values asked for, as they are. */ also: Values };
async function readWhole(ctx: WorkerCtx, id: string, also: readonly string[] = []): Promise<Stored | null> {
  const keys = [TRIP + id, IN + id, ...also], before = await getMany(ctx, keys), trip = readTrip(before[TRIP + id]), checks = checksOf(before, keys);
  return trip && { trip, contents: readContents(before[IN + id]), raw: { trip: before[TRIP + id], contents: before[IN + id] }, also: before, checks };
}
const swapIn = async (ctx: WorkerCtx, checks: Values, next: { trip?: Trip; contents?: Contents; also?: Values }, was?: Stored | null, copied = false): Promise<boolean> => {
  const id = Object.keys(checks)[0]?.slice(TRIP.length) ?? "", entries = {
    ...(next.trip ? { [TRIP + id]: was ? tripOver(was.raw.trip, was.trip, next.trip) : next.trip } : {}),
    ...(next.contents ? { [IN + id]: was ? contentsOver(was.raw.contents, was.contents, next.contents, was.trip.name, copied) : next.contents } : {}), ...next.also,
  };
  return (await ctx.cap<{ swapped: boolean }>("storage.kv", "compareExchangeMany", { checks, entries })).swapped;
};
const elsewhere = () => problem("This trip is being changed somewhere else. Try again in a moment.", "conflict");

/** Reads one trip, changes it, and writes what changed. `work` may run again, so it must keep nothing outside itself. */
export async function change<T>(ctx: Ctx, id: string, work: (trip: Trip, contents: Contents, also: Values) => { trip?: Trip; contents?: Contents; also?: Values; out: T }, also: readonly string[] = []): Promise<T> {
  for (let i = 0; i < TRIES; i++) {
    const was = await readWhole(ctx, id, also);
    if (!was) throw problem("That trip is not there any more.", "not_found");
    const next = work(was.trip, was.contents, was.also);
    if (!next.trip && !next.contents && !next.also) return next.out;
    const after: Whole = { trip: next.trip ?? was.trip, contents: next.contents ?? was.contents };
    if (was.trip.team && !isOwn(was, after)) {
      // Said before the others hear of it: the copy here could not take it in.
      if (next.contents) contentsOver(was.raw.contents, was.contents, next.contents, was.trip.name);
      // What is written beside a trip is written with it or not at all, and a team's room is another place.
      if (next.also) throw problem(`“${was.trip.name}” is shared with ${was.trip.team.place}, so a file cannot change it.`, "conflict");
      if (!ctx.team) throw problem(`“${was.trip.name}” is shared with ${was.trip.team.place}. Open Trips to change it.`, "conflict");
      if (!(await ctx.team.commit(was, after))) { await ctx.team.fresh(id); continue; }
      await keepAfter(ctx, id, was, after);
      return next.out;
    }
    if (await swapIn(ctx, was.checks, next, was)) return next.out;
  }
  throw elsewhere();
}

/** After a change went to the team, and the copy has it: what only this person has of the trip. */
async function keepAfter(ctx: WorkerCtx, id: string, before: Whole, after: Whole): Promise<void> {
  for (let i = 0; i < TRIES; i++) {
    const now = await readWhole(ctx, id);
    if (!now?.trip.team || await swapIn(ctx, now.checks, { contents: ownAfter(before.contents, after.contents, now.contents) }, now)) return;
  }
}

/** Keeps the copy of a shared trip as `read` makes it from what is here: its own part stays. Says whether anything changed. */
export async function keepCopy(ctx: WorkerCtx, id: string, read: (own: Contents, there: Trip | null) => Whole | null): Promise<boolean> {
  for (let i = 0; i < TRIES; i++) {
    const was = await readWhole(ctx, id), next = read(was?.contents ?? emptyContents(), was?.trip ?? null);
    // A trip of the person's own is never written over by a teammate's list.
    if (!next || (was && !was.trip.team)) return false;
    // The person's own packing list is in there too: what cannot be read is left alone.
    if (was && unread(was.raw.contents)) return false;
    if (was && same(clean(was.trip), clean(next.trip)) && same(clean(was.contents), clean(next.contents))) return false;
    if (await swapIn(ctx, was?.checks ?? { [TRIP + id]: { present: false }, [IN + id]: { present: false } }, next, was, true)) return true;
  }
  return false;
}
const clean = (v: unknown): unknown => JSON.parse(JSON.stringify(v));
/** Lets the copy of a trip go that is not shared any more. What `left` makes of it stays, as a trip of the person's own. */
export async function dropCopy(ctx: WorkerCtx, id: string, left: (was: Whole) => Whole | null): Promise<Trip | null> {
  for (let i = 0; i < TRIES; i++) {
    const was = await readWhole(ctx, id);
    if (!was?.trip.team) return null;
    const own = left(was), entries = own ? { [TRIP + own.trip.id]: own.trip, [IN + own.trip.id]: contentsOver(was.raw.contents, was.contents, own.contents, own.trip.name, true) } : {};
    if ((await ctx.cap<{ swapped: boolean }>("storage.kv", "compareExchangeMany", { checks: was.checks, entries, deleteKeys: [TRIP + id, IN + id] })).swapped) return own?.trip ?? null;
  }
  return null;
}
/** Puts `make` of a trip in its place, when it goes to a team or comes back from one. */
export async function putInPlace(ctx: WorkerCtx, id: string, make: (was: Whole) => Whole): Promise<void> {
  for (let i = 0; i < TRIES; i++) {
    const was = await readWhole(ctx, id);
    if (!was) throw problem("That trip is not there any more.", "not_found");
    if (await swapIn(ctx, was.checks, make(was), was)) return;
  }
  throw elsewhere();
}
export async function openTrip(ctx: WorkerCtx, id: string): Promise<Whole> {
  const was = await readWhole(ctx, id);
  if (!was) throw problem("That trip is not there any more.", "not_found");
  return { trip: was.trip, contents: was.contents };
}

const write = (ctx: WorkerCtx, entries: Values, deleteKeys: string[] = []) => ctx.cap("storage.kv", "compareExchangeMany", { checks: {}, entries, deleteKeys });

/** Writes values built from what `keys` hold now, if nothing changed them meanwhile. `make` may run again. */
export async function rewrite(ctx: WorkerCtx, keys: readonly string[], make: (before: Values) => Values): Promise<void> {
  for (let i = 0; i < TRIES; i++) {
    const before = await getMany(ctx, [...keys]);
    if ((await ctx.cap<{ swapped: boolean }>("storage.kv", "compareExchangeMany", { checks: checksOf(before, keys), entries: make(before) })).swapped) return;
  }
  throw problem("Your trips are being changed somewhere else. Try again in a moment.", "conflict");
}
export const tripEntries = (trip: Trip, contents: Contents): Values => ({ [TRIP + trip.id]: trip, [IN + trip.id]: contents });

export const addTrip = (ctx: WorkerCtx, trip: Trip, contents: Contents = emptyContents()) => write(ctx, tripEntries(trip, contents));

export const readTripById = async (ctx: WorkerCtx, id: string): Promise<Trip | null> => readTrip((await getMany(ctx, [TRIP + id]))[TRIP + id]);

/** Deleted trips that can still come back, the latest first. */
export async function readGone(ctx: WorkerCtx): Promise<Gone[]> { return goneIn(await prefix(ctx, GONE)); }
function goneIn(all: readonly unknown[], days = GONE_DAYS): Gone[] {
  const today = localDay(Date.now());
  return all.flatMap((v) => {
    const g = v as Partial<Gone> | null, trip = readTrip(g?.trip);
    return trip && isDay(g?.on) && daysBetween(g.on, today) <= days ? [{ on: g.on, trip, contents: readContents(g.contents), ...(g.scheduled === true ? { scheduled: true as const } : {}) }] : [];
  }).sort((a, b) => (a.on < b.on ? 1 : a.on > b.on ? -1 : 0));
}
/** The trip as it is when it goes: what another window or the Agent puts in it at that moment goes along, to come back with it. */
export async function deleteTrip(ctx: WorkerCtx, id: string): Promise<Trip> {
  for (let i = 0; i < TRIES; i++) { const trip = await deleteAsRead(ctx, id); if (trip) return trip; }
  throw elsewhere();
}
/** Null when it was changed since it was read. */
async function deleteAsRead(ctx: WorkerCtx, id: string): Promise<Trip | null> {
  const [values, stored] = await Promise.all([getMany(ctx, [TRIP + id, IN + id]), prefix(ctx, GONE)]);
  const trip = readTrip(values[TRIP + id]);
  if (!trip) throw problem("That trip is not there any more.", "not_found");
  if (trip.team) throw problem(`“${trip.name}” is shared with ${trip.team.place}. Stop sharing it first.`, "conflict");
  const kept = new Set(goneIn(stored).slice(0, GONE_MAX - 1).map((g) => g.trip.id));
  // One that cannot be read says neither when it went nor what it was: it stays.
  const old = goneIn(stored, Number.POSITIVE_INFINITY).map((g) => g.trip.id).filter((x) => !kept.has(x) && x !== id);
  const entries = { [GONE + id]: { on: localDay(Date.now()), trip: values[TRIP + id], contents: values[IN + id] ?? emptyContents() } }, deleteKeys = [TRIP + id, IN + id, ...old.map((x) => GONE + x)];
  if (!(await ctx.cap<{ swapped: boolean }>("storage.kv", "compareExchangeMany", { checks: checksOf(values, [TRIP + id, IN + id]), entries, deleteKeys })).swapped) return null;
  // The journal of a deleted trip waits under its own keys, and goes when the trip can not come back any more.
  for (const x of old) await forgetJournal(ctx, x).catch(() => {});
  return trip;
}
/** Remembers of a deleted trip that its days were on the person's Schedule, for when it comes back. */
export async function markScheduled(ctx: WorkerCtx, id: string): Promise<void> {
  const kept = (await getMany(ctx, [GONE + id]))[GONE + id];
  if (goneIn([kept]).length) await write(ctx, { [GONE + id]: { ...(kept as Gone), scheduled: true } });
}
export async function restoreTrip(ctx: WorkerCtx, id: string): Promise<Trip & { scheduled?: true }> {
  const kept = (await getMany(ctx, [GONE + id]))[GONE + id] as { trip?: unknown; contents?: unknown } | undefined, [g] = goneIn([kept]);
  if (!g) throw problem("That trip can no longer be brought back.", "not_found");
  await write(ctx, { [TRIP + id]: kept?.trip, [IN + id]: kept?.contents ?? g.contents }, [GONE + id]);
  return { ...g.trip, ...(g.scheduled ? { scheduled: true } : {}) };
}

export async function readLists(ctx: WorkerCtx): Promise<SavedList[]> {
  return (await prefix(ctx, LIST)).flatMap((v) => {
    const l = v as Partial<SavedList> | null;
    return l && typeof l.id === "string" && typeof l.name === "string" && Array.isArray(l.items) ? [l as SavedList] : [];
  });
}
export const writeList = (ctx: WorkerCtx, list: SavedList) => ctx.cap("storage.kv", "set", { key: LIST + list.id, value: list });
export const removeList = (ctx: WorkerCtx, id: string) => ctx.cap("storage.kv", "delete", { key: LIST + id });
