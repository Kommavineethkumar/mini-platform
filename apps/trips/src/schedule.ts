// The person's own Schedule, when that app is here and on. Everything works without it: what needs it is simply not shown.
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { eventsFor, follow, NOT_BACK, onSchedule, putOn, standing, takeOff, type Invoke } from "./alongside";
import type { TripRow } from "./core";
import type { Actions } from "./worker";
import { localDay } from "./days";
import { useHere } from "./neighbours";

const APP = "dev.mini.schedule";
const ADD = "schedule.event.create.v1";

export const useSchedule = (): boolean => useHere(APP) === true;

export interface Planned { title: string; date: string; time: string; minutes: number }
/** The way to an event there, for the notice that says it was put there. Nothing when Schedule did not say which it is. */
export const seeOnSchedule = (eventId: string | undefined, day: string): { label: string; run: () => void } | undefined => (eventId ? { label: "Show", run: () => { mini.ui.openView({ app: APP, view: "main", params: { eventId, day } }); } } : undefined);
/** Adds an Only me event and answers with its id. Schedule does it out of sight; a refusal is thrown in its own words. */
export async function addToSchedule(event: Planned): Promise<string | undefined> {
  const r = await mini.call<{ created?: boolean; id?: string; message?: string } | null>(ADD, event);
  if (r?.created !== true) throw new Error(r?.message || "Schedule did not add it. Try again.");
  return r.id;
}

const call: Invoke = (action, input) => mini.call(action, input);
const LABELS = { none: "Add to Schedule", same: "Take off Schedule", other: "Update on Schedule" } as const;

/** Changes of a shared trip under way here. Until its days on Schedule had their turn, nothing says that they are the old ones. */
let changing = 0;
const looks = new Set<() => void>();
type Changed = Actions["trips.update.v1"]["output"];
/** Changes a shared trip, which happens in this view (shared.ts), and then moves its days on the person's own Schedule, as the worker does for
 *  a trip of theirs alone. Only once the team has the change: a refused one moves nothing. */
export async function andFollow(change: () => Promise<Changed>, input: Actions["trips.update.v1"]["input"]): Promise<Changed> {
  changing++;
  try {
    const r = await change(), { id, name, from, to } = r.trip, was = r.undo.input as { name?: string; from?: string; to?: string };
    const had = "from" in was ? was : { from, to };
    const today = localDay(Date.now()), after = { id, name, ...(from && to ? { from, to } : {}) };
    const followed = await follow(call, { id, name: was.name ?? name, ...(had.from && had.to ? { from: had.from, to: had.to } : {}) }, after, today);
    if (followed) return { ...r, schedule: followed.schedule, ...(followed.missed ? { missed: true } : {}), ...(followed.off ? { undo: { ...r.undo, input: { ...r.undo.input, onSchedule: true } } } : {}) };
    if (!input.onSchedule || !eventsFor(after, today).length) return r;
    return await putOn(call, after, today) ? { ...r, schedule: "Back on your Schedule too" } : { ...r, schedule: NOT_BACK, missed: true };
  } finally { if (!--changing) for (const look of looks) look(); }
}

/** A trip whose days there are not as they should be. */
export type Missed = { id: string; name: string; from?: string; to?: string };
/** What Schedule did not take a moment ago, once more, and what to say then: the days that the trip has by now, or none for one that is `gone`. */
export async function onceMore({ id, name, from, to }: Missed, gone: boolean): Promise<string> {
  const today = localDay(Date.now()), trip = { id, name, ...(from && to ? { from, to } : {}) }, there = !gone && eventsFor(trip, today).length > 0;
  if (there ? !await putOn(call, trip, today) : (await onSchedule(call, id))?.length !== 0 && !(await takeOff(call, id)).off) throw new Error("Schedule did not take it.");
  for (const look of looks) look();
  return there ? `On your Schedule: ${name}` : `Taken off your Schedule: ${name}`;
}

/** What a press did, and where its first day stands now. */
export interface Pressed { text: string; see?: ReturnType<typeof seeOnSchedule> }
/** The trip's days on the person's Schedule, as its menu offers them: `label` is what a press does now, and nothing without Schedule, or
 *  dates. It is read again each time, so days that were moved or deleted there are never shown as they were. */
export function useOnSchedule(trip: TripRow, today: string): { label: string | undefined; press: () => Promise<Pressed | undefined>; look: () => void; /** What stands there has other days, or another name, than the trip. */ behind: boolean } {
  const here = useSchedule(), { id, name, from, to } = trip, [at, setAt] = useState<Awaited<ReturnType<typeof standing>>>(), turn = useRef(0);
  const look = useCallback(() => {
    const mine = ++turn.current;
    if (changing) return;
    if (!here) { setAt(undefined); return; }
    void standing(call, { id, name, ...(from && to ? { from, to } : {}) }, today).then((now) => { if (mine === turn.current) setAt(now); });
  }, [here, id, name, from, to, today]);
  useEffect(() => { look(); looks.add(look); const off = mini.on("visibility", (visible) => { if (visible) look(); }); return () => { turn.current++; looks.delete(look); off(); }; }, [look]);
  const press = async (): Promise<Pressed | undefined> => {
    try {
      if (at === "same") { if (!(await takeOff(call, id)).off) throw new Error("Its days could not be taken off your Schedule."); return { text: "Taken off your Schedule" }; }
      let why = "";
      if (!await putOn(call, { id, name, ...(from && to ? { from, to } : {}) }, today, (words) => { why = ` It says: ${words}`; })) throw new Error(`Its days could not be put on your Schedule.${why}`);
      const [first] = (await onSchedule(call, id)) ?? [];
      return { text: at === "other" ? "Updated on your Schedule" : "On your Schedule", see: seeOnSchedule(first?.id, first?.date ?? "") };
    } finally { look(); }
  };
  return { label: at && LABELS[at], press, look, behind: at === "other" };
}
