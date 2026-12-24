// The person's own Schedule, when that app is here and on. Everything works without it: what needs it is simply not shown.
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";

const APP = "dev.mini.schedule";
const ADD = "schedule.event.create.v1";

export function useSchedule(): boolean {
  const [here, setHere] = useState(false);
  useEffect(() => {
    const look = () => { mini.request<{ id?: string; enabled?: boolean }[]>("GET", "/api/v1/apps?context=current").then((apps) => setHere(Array.isArray(apps) && apps.some((a) => a?.id === APP && a.enabled !== false)), () => setHere(false)); };
    look();
    const offs = [mini.on("visibility", (visible) => { if (visible) look(); }), mini.on("context", look)];
    return () => { for (const off of offs) off(); };
  }, []);
  return here;
}

export interface Planned { title: string; date: string; time: string; minutes: number }
/** Adds an Only me event. Schedule does it out of sight; a refusal is thrown in its own words. */
export async function addToSchedule(event: Planned): Promise<void> {
  const r = await mini.call<{ created?: boolean; message?: string } | null>(ADD, event);
  if (r?.created !== true) throw new Error(r?.message || "Schedule did not add it. Try again.");
}
