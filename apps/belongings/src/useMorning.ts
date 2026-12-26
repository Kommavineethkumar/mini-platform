// The time of the morning reminder: one entry in Mini's schedule that calls belongings.remind.v1, there only while the person has the
// reminder on. It is put right whenever the app opens or comes back into sight, and by the reminder itself, since a clock change moves it.
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import { keepMorning, type Morning, morningOf } from "./reminder";

/** "09:00" as the person's own clock shows it. */
export const clockText = (at: string): string => new Date(2000, 0, 1, Number(at.slice(0, 2)), Number(at.slice(3))).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** Sets, changes or removes the entry so that it fits; leaves it alone when it does already. */
export const plan = (m: Morning): Promise<void> => keepMorning(mini.cap, m);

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
