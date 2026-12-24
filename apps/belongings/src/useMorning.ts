// The time of the morning reminder: one entry in Mini's schedule that calls belongings.remind.v1, there only while the person has the
// reminder on. It is put right whenever the app opens or comes back into sight, since a clock change moves it.
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import { type Morning, morningOf, REMIND_ACTION } from "./reminder";

const ENTRY = "morning";
/** "09:00" as the person's own clock shows it. */
export const clockText = (at: string): string => new Date(2000, 0, 1, Number(at.slice(0, 2)), Number(at.slice(3))).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

interface Entry { id: string; enabled?: boolean; tzOffsetMinutes?: number; spec?: { at?: string } }

/** Sets, changes or removes the entry so that it fits; leaves it alone when it does already. */
export async function plan({ on, at }: Morning): Promise<void> {
  const { schedules } = await mini.cap<{ schedules: Entry[] }>("schedule", "list", {});
  const now = schedules.find((s) => s.id === ENTRY), tzOffsetMinutes = -new Date().getTimezoneOffset();
  if (!on) { if (now) await mini.cap("schedule", "remove", { id: ENTRY }); return; }
  if (now?.enabled !== false && now?.spec?.at === at && now.tzOffsetMinutes === tzOffsetMinutes) return;
  await mini.cap("schedule", "set", { id: ENTRY, action: REMIND_ACTION, daily: at, enabled: true, label: "Morning reminder", tzOffsetMinutes });
}

export function useMorning(): { morning: Morning; setMorning: (m: Morning) => Promise<void> } {
  const [morning, show] = useState(() => morningOf(mini.settings));
  useEffect(() => {
    // Quiet: the reminder is the smallest part of the app, and the next time it is opened puts it right.
    const putRight = () => { const m = morningOf(mini.settings); show(m); plan(m).catch(() => {}); };
    putRight();
    const offs = [mini.on("settings", putRight), mini.on("context", putRight), mini.on("visibility", (visible) => { if (visible) putRight(); })];
    return () => { for (const off of offs) off(); };
  }, []);
  const setMorning = async (m: Morning) => {
    await plan(m);
    await mini.updateSettings({ remind: m.on, remindAt: m.at });
    show(m);
  };
  return { morning, setMorning };
}
