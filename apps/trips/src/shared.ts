// What the parts of the view share: the calls to the worker, the data as it is now, and what a part may ask App for.
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { addBring, giveBring, tickBring, updateBring, type BringFields } from "./bring";
import { problem } from "./core";
import { suggestDates } from "./dates";
import { localDay } from "./days";
import { giveUpSeats, handOver, takeBack, takeSeats, type Seat } from "./leaving";
import { andFollow } from "./schedule";
import { shownOf } from "./team";
import type { Gone, Past } from "@mini/past";
import type { Kept, Made, TeamTrips } from "./teamRooms";
import worker, { type Actions, type TripList, type TripOut, type Undo } from "./worker";

let team: TeamTrips | null = null;
/** From now on a change to a shared trip goes through `rooms`. */
export const through = (rooms: TeamTrips | null): void => { team = rooms; };
/** A trip that was changed a moment before it came on screen, like one just shared, is told once Mini knows that it is there. */
const SOON_MS = 5000;
let shown: string | null = null, soon: { id: string; words: string; at: number } | null = null;
/** Says which shared trip is on screen, for Mini to offer to others. Null for one that is not shared: that is never named. */
export function showing(item: { key: string; title: string } | null): void {
  shown = item?.key ?? null;
  mini.shared?.show(item);
  if (shown === null || !soon) return;
  if (soon.id === shown && Date.now() - soon.at < SOON_MS) mini.shared?.did(soon.words);
  soon = null;
}
/** Puts a change in the team's "What changed" list. */
export function did(id: string, words: string): void {
  if (id === shown) mini.shared?.did(words);
  else soon = { id, words, at: Date.now() };
}
/** It is no longer shared: Mini lets go of its name in what it keeps for the team. */
export function gone(id: string): void {
  if (soon?.id === id) soon = null;
  mini.shared?.gone?.(id);
}

/** The actions that change what a team sees of a trip. The packing list is the person's own, so those run where they always do. */
const CHANGES = /^trips\.(plan|booking|todo)\.|^trips\.(update|remove|putback)\./;
const own = mini.typed<Actions>();
/** Calls the worker. Only this view reaches the team's rooms, so a change to a shared trip runs the same action right here. */
export const trips = {
  async call<K extends keyof Actions & string>(action: K, input: Actions[K]["input"], made?: Made): Promise<Actions[K]["output"]> {
    const run = worker[action] as (input: Actions[K]["input"], ctx: ReturnType<TeamTrips["ctx"]>) => Promise<Actions[K]["output"]>, { trip } = (input ?? {}) as { trip?: unknown };
    const rooms = team;
    if (!rooms || typeof trip !== "string" || !CHANGES.test(action) || !await rooms.owns(trip)) return own.call(action, input);
    const change = () => rooms.run((ctx) => run(input, ctx), made, input as object);
    return action === "trips.update.v1" ? andFollow(change as () => Promise<Actions["trips.update.v1"]["output"]>, input as Actions["trips.update.v1"]["input"]) as ReturnType<typeof change> : change();
  },
  /** For a form that shows `thing`: on a shared trip its change gives way when a teammate made one meanwhile. `row`: the entry of the trip's room. */
  reading: (row: string, thing: object): Made => ({ read: { id: row, was: shownOf(row, thing) } }),
};
const roomOf = async (trip: string): Promise<TeamTrips> => { if (!team || !(await team.owns(trip))) throw problem("This trip is not shared with you any more.", "conflict"); return team; };
/** The things that one person brings for everyone on a shared trip. */
export const bring = {
  add: async (trip: string, typed: string) => (await roomOf(trip)).run((ctx) => addBring(ctx, trip, typed)),
  update: async (trip: string, id: string, f: BringFields, made?: Made) => (await roomOf(trip)).run((ctx) => updateBring(ctx, trip, id, f), made),
  tick: async (trip: string, id: string, packed: boolean) => tickBring((await roomOf(trip)).ctx(), trip, id, packed),
  give: async (trip: string, id: string) => (await roomOf(trip)).run((ctx) => giveBring(ctx, trip, id)),
};
/** Leaves what the person does for a shared trip to the others. */
export const leaveToOthers = async (trip: string, ids: readonly string[]) => (await roomOf(trip)).run((ctx) => handOver(ctx, trip, ids));
/** Says whether the person goes. Who does not go gives up the free seats they took: the answer says which. */
export const goes = async (trip: string, yes: boolean): Promise<Seat[]> => {
  const rooms = await roomOf(trip), seats = yes ? [] : await rooms.run((ctx) => giveUpSeats(ctx, trip));
  // Who still goes keeps the seat.
  try { await rooms.going(trip, yes); } catch (e) { if (seats.length) await rooms.run((ctx) => takeSeats(ctx, trip, seats)).catch(() => {}); throw e; }
  return seats;
};
/** Takes that back, with what was left to the others under `key`. They go again first: nobody counts on somebody who does not go. */
export const goAfterAll = async (trip: string, seats: readonly Seat[], key?: string): Promise<string | undefined> => {
  const rooms = await roomOf(trip);
  await rooms.going(trip, true);
  const said = [seats.length ? await rooms.run((ctx) => takeSeats(ctx, trip, seats)) : undefined, key ? await rooms.run((ctx) => takeBack(ctx, trip, key)) : undefined];
  return said.filter(Boolean).join(" ") || undefined;
};
/** Says whether the person wants to do an idea of a shared trip. */
export const want = async (trip: string, item: string, yes: boolean): Promise<void> => (await roomOf(trip)).want(trip, item, yes);
/** Says whether the person sits out something on the plan of a shared trip. */
export const sitOut = async (trip: string, item: string, yes: boolean): Promise<void> => (await roomOf(trip)).sitOut(trip, item, yes);
/** Says whether the person did their own part of what everyone on a shared trip does for themselves. */
export const finish = async (trip: string, item: string, yes: boolean): Promise<void> => (await roomOf(trip)).finish(trip, item, yes);
/** The dates that people suggest for a shared trip. */
export const dates = {
  /** Whoever suggests dates can make them. Where that cannot be said just now, the suggestion still stands and they press it themselves. */
  suggest: async (trip: string, from: string, to: string) => {
    const rooms = await roomOf(trip), r = await rooms.run((ctx) => suggestDates(ctx, trip, from, to));
    await rooms.can(trip, r.id, true, true).catch(() => {});
    return r;
  },
  can: async (trip: string, id: string, yes: boolean): Promise<void> => (await roomOf(trip)).can(trip, id, yes),
};
/** What the person may do with trips in the team this view is in. */
export interface Sharing {
  /** "Mini HQ", or "the project Launch". */
  place: string;
  canWrite: boolean; offline: boolean;
  /** The trip on screen is theirs to take out again. */
  canStop: boolean;
  share: (codes: boolean) => Promise<void>;
  stop: () => Promise<void>;
  going: (yes: boolean) => Promise<Seat[]>;
  /** What was deleted from the trip on screen, and the way back for everyone. */
  gone: { past: Past<Kept> | null; there: (of: string) => boolean; back: (item: Gone<Kept>) => Promise<void> };
}
export const explain = (e: unknown): string => (e as { message?: string } | null)?.message || "That did not work. Try again.";

/** "costs" only shows while Shared costs is here. */
export type Tab = "plan" | "bookings" | "packing" | "costs";
export interface Place { trip: string; tab: Tab }

/** What a part of the view asks App for. */
export interface Desk {
  /** Says what was done, with a way back: an action, or work of its own that may answer with something to say. */
  tell: (text: string, undo?: Undo | (() => Promise<string | undefined>), sub?: string) => void;
  fail: (e: unknown) => void;
  /** Takes something back that the trip on screen may go away with: that is then no news. Shows the list instead of a trip that went. */
  takingBack: <T extends { deletedTrip?: string } | null>(work: () => Promise<T>) => Promise<T>;
  /** Reads everything again. Null when a later read is on its way. */
  reload: () => Promise<TripOut | null>;
  /** The trip on screen is shared, and the person can look at it but not change it. Their packing list is still theirs. */
  fixed: boolean;
}
/** Runs a change made outside a dialog, where a problem has no form to show in. */
export const attempt = async (desk: Desk, work: () => Promise<void>): Promise<void> => { try { await work(); } catch (e) { desk.fail(e); } };

const DAY_CHECK_MS = 30_000;
/** One change can write several records: they are read once. */
const GATHER_MS = 60;

export interface Loaded { list: TripList | null; trip: TripOut | null; /** What was asked for: an id, or the name another app gave. */ asked: string | null; error: string }

/** The list of trips and the one that is open, read again whenever they may have changed: another window or the Agent wrote, the
 *  pane came back into sight, a teammate changed something, or the day turned while it was open. While `alone`, what a team shares stays
 *  out of sight. */
export function useTrips(open: string | null, alone: () => boolean, onGone: (was: TripOut | null) => void): Loaded & { reload: () => Promise<TripOut | null> } {
  const [state, setState] = useState<Loaded>({ list: null, trip: null, asked: null, error: "" });
  const turn = useRef(0), day = useRef(""), wanted = useRef(open), gone = useRef(onGone), solo = useRef(alone), last = useRef<TripOut | null>(null);
  wanted.current = open; gone.current = onGone; solo.current = alone;
  const reload = useCallback(async (): Promise<TripOut | null> => {
    const mine = ++turn.current, id = wanted.current;
    try {
      const [every, one] = await Promise.all([
        trips.call("trips.list.v1", {}),
        id ? trips.call("trips.get.v1", { trip: id, bookings: true }).catch((e) => { if ((e as { code?: string }).code === "not_found") return null; throw e; }) : null,
      ]);
      if (mine !== turn.current) return null; // a later read is on its way
      const seen = (t: { shared?: unknown }) => !t.shared || !solo.current(), list = { ...every, trips: every.trips.filter(seen) }, trip = one && seen(one.trip) ? one : null;
      if (list.next && !list.trips.some((t) => t.id === list.next?.id)) delete list.next;
      day.current = list.today;
      setState({ list, trip, asked: id, error: "" });
      const was = last.current;
      last.current = trip;
      if (id && !trip) gone.current(was?.trip.id === id ? was : null);
      return trip;
    } catch (e) {
      if (mine === turn.current) setState((s) => ({ ...s, error: explain(e) }));
      return null;
    }
  }, []);
  useEffect(() => { void reload(); }, [open, reload]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => { clearTimeout(timer); timer = setTimeout(() => void reload(), GATHER_MS); };
    const offs = [
      mini.on("storage.changed", (e) => {
        const change = e as { appId?: string; workspace?: string };
        if (change.appId === mini.app.id && change.workspace === mini.context.workspace) soon();
      }),
      mini.on("events.lagged", soon),
      mini.on("context", () => { turn.current++; setState({ list: null, trip: null, asked: null, error: "" }); soon(); }),
      mini.on("visibility", (visible) => { if (visible) soon(); }),
      mini.activeInterval(() => { if (day.current && localDay(Date.now()) !== day.current) void reload(); }, DAY_CHECK_MS, { resume: "always" }),
    ];
    return () => { clearTimeout(timer); for (const off of offs) off(); };
  }, [reload]);
  // While another trip is being read, the one before it is not shown under its name.
  return { ...state, trip: state.asked === open ? state.trip : null, reload };
}

/** Copies text; false when this window cannot. */
export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* the frame may not use it: the older way below */ }
  const back = document.activeElement as HTMLElement | null, box = document.createElement("textarea");
  box.value = text;
  box.className = "sr-only";
  document.body.append(box);
  box.select();
  try { return document.execCommand("copy"); } catch { return false; } finally { box.remove(); back?.focus(); }
}

/** Up and Down go to the same control of the row above or below (the kit's rowStops.ts has the Tab stops). */
export function moveRows(e: KeyboardEvent): void {
  if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const from = (e.target as HTMLElement).closest<HTMLElement>("[data-col]"), row = from?.closest("li");
  if (!from || !row) return;
  const rows = [...(e.currentTarget as HTMLElement).querySelectorAll("li")].filter((li) => li.getClientRects().length > 0);
  const to = rows[rows.indexOf(row) + (e.key === "ArrowDown" ? 1 : -1)];
  const target = to?.querySelector<HTMLElement>(`[data-col="${from.dataset.col}"]`) ?? to?.querySelector<HTMLElement>("[data-col]");
  if (!target) return;
  e.preventDefault();
  (target.matches("button, input") ? target : target.querySelector<HTMLElement>("button, input"))?.focus();
}

/** Where a menu opens: under its button, their right edges in line. */
export function under(e: MouseEvent, width: number): { x: number; y: number } {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  return { x: r.right - width, y: r.bottom + 4 };
}
