// The person's own Schedule, when that app is here and on. A time to do a habit together works without it: what needs it is then not shown.
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import type { Meet } from "./meet";

const ADD = "schedule.event.create.v1";
const TITLE_MAX = 120, MINUTES = 30;
const two = (n: number) => String(n).padStart(2, "0");

export function useCalendar(): boolean {
  const [here, setHere] = useState(false);
  useEffect(() => {
    let gone = false;
    void mini.cap<{ actions?: { id?: unknown }[] }>("actions.invoke", "list", {}).then((l) => { if (!gone) setHere(Array.isArray(l?.actions) && l.actions.some((a) => a?.id === ADD)); }, () => { /* cannot tell: it is not offered */ });
    return () => { gone = true; };
  }, []);
  return here;
}

/** What Schedule is told: the habit, when and where. Not who suggested it or who is in. */
export function eventOf(habit: string, meet: Pick<Meet, "at" | "place">): { title: string; date: string; time: string; minutes: number; notes?: string } {
  const d = new Date(meet.at);
  return { title: [...`${habit} together`].slice(0, TITLE_MAX).join(""), date: `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`, time: `${two(d.getHours())}:${two(d.getMinutes())}`, minutes: MINUTES, ...(meet.place ? { notes: meet.place } : {}) };
}

/** Adds an Only me event. Asking twice adds it once. Schedule does it out of sight, and says why when it does not. */
export async function putInSchedule(habit: string, meet: Pick<Meet, "at" | "place">): Promise<void> {
  const r = await mini.call<{ created?: boolean; id?: string; message?: string } | null>(ADD, eventOf(habit, meet));
  // With an id and nothing made, it was there before.
  if (r?.created !== true && !r?.id) throw new Error(r?.message || "Schedule did not add it. Try again.");
}
