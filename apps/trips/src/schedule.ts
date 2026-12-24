// The person's own Schedule, when that app is here and on. Everything works without it: what needs it is simply not shown.
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { putOn, standing, takeOff, type Invoke } from "./alongside";
import type { TripRow } from "./core";
import { useHere } from "./neighbours";

const APP = "dev.mini.schedule";
const ADD = "schedule.event.create.v1";

export const useSchedule = (): boolean => useHere(APP) === true;

export interface Planned { title: string; date: string; time: string; minutes: number }
/** Adds an Only me event. Schedule does it out of sight; a refusal is thrown in its own words. */
export async function addToSchedule(event: Planned): Promise<void> {
  const r = await mini.call<{ created?: boolean; message?: string } | null>(ADD, event);
  if (r?.created !== true) throw new Error(r?.message || "Schedule did not add it. Try again.");
}

const call: Invoke = (action, input) => mini.call(action, input);
const LABELS = { none: "Add to Schedule", same: "Take off Schedule", other: "Update on Schedule" } as const;

/** The trip's days on the person's Schedule, as its menu offers them: `label` is what a press does now, and nothing without Schedule, or
 *  dates. It is read again each time, so days that were moved or deleted there are never shown as they were. */
export function useOnSchedule(trip: TripRow, today: string): { label: string | undefined; press: () => Promise<string | undefined>; look: () => void } {
  const here = useSchedule(), { id, name, from, to } = trip, [at, setAt] = useState<Awaited<ReturnType<typeof standing>>>(), turn = useRef(0);
  const look = useCallback(() => {
    const mine = ++turn.current;
    if (!here) { setAt(undefined); return; }
    void standing(call, { id, name, ...(from && to ? { from, to } : {}) }, today).then((now) => { if (mine === turn.current) setAt(now); });
  }, [here, id, name, from, to, today]);
  useEffect(() => { look(); const off = mini.on("visibility", (visible) => { if (visible) look(); }); return () => { turn.current++; off(); }; }, [look]);
  const press = async (): Promise<string | undefined> => {
    try {
      if (at === "same") { if (!(await takeOff(call, id)).off) throw new Error("Its days could not be taken off your Schedule. Try again."); return "Taken off your Schedule"; }
      if (!await putOn(call, { id, name, ...(from && to ? { from, to } : {}) }, today)) throw new Error("Schedule did not take it. Try again.");
      return at === "other" ? "Updated on your Schedule" : "On your Schedule";
    } finally { look(); }
  };
  return { label: at && LABELS[at], press, look };
}
