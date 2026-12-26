// The person's own Schedule, when that app is here and on. A live round works without it: what needs it is then not shown.
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";

const APP = "dev.mini.schedule";
const ADD = "schedule.event.create.v1";
/** About as long as ten cards take, with people coming in. */
const MINUTES = 15;
const two = (n: number) => String(n).padStart(2, "0");

export function useCalendar(): boolean {
  const [here, setHere] = useState(false);
  useEffect(() => {
    const look = () => { mini.request<{ id?: string; enabled?: boolean }[]>("GET", "/api/v1/apps?context=current").then((apps) => setHere(Array.isArray(apps) && apps.some((a) => a?.id === APP && a.enabled !== false)), () => setHere(false)); };
    look();
    const offs = [mini.on("visibility", (visible: boolean) => { if (visible) look(); }), mini.on("context", look)];
    return () => { for (const off of offs) off(); };
  }, []);
  return here;
}

/** The day and the time of a moment on this computer's clock, as fields and Schedule write them. */
export function clockOf(ms: number): { date: string; time: string } {
  const d = new Date(ms);
  return { date: `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`, time: `${two(d.getHours())}:${two(d.getMinutes())}` };
}

/** Adds an Only me event. Asking twice adds it once. Schedule does it out of sight, and says why when it does not. */
export async function putInSchedule(round: { name: string; at: number }): Promise<void> {
  const r = await mini.call<{ created?: boolean; id?: string; message?: string } | null>(ADD, { title: `Live round: ${round.name}`.slice(0, 120), ...clockOf(round.at), minutes: MINUTES });
  // With an id and nothing made, it was there before.
  if (r?.created !== true && !r?.id) throw new Error(r?.message || "Schedule did not add it. Try again.");
}
