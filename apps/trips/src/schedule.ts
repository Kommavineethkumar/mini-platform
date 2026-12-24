// The person's own Schedule, when that app is here and on. Everything works without it: what needs it is simply not shown.
import { mini } from "@mini/sdk";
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
