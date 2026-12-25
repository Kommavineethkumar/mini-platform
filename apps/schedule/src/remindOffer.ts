// Reminders before events are off until the person turns them on, and the setting is in the app's settings, where nobody looks
// before the first meeting they miss. So the first time they make an event with a time ahead, Schedule asks, once: the ask never
// comes back, whatever is pressed. The setting itself and what it does are reminders.ts and the worker's.
import { useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { ScheduleEvent } from "./model";
import { LEAD_MIN } from "./reminders";
import { isWholeDays } from "./wholeDays";

export const ASKED_KEY = "schedule.reminders.asked.v1";
export const REMIND_ASK = `Do you want a reminder ${LEAD_MIN} minutes before your events?`;
export const REMIND_ON = `Mini shows a card ${LEAD_MIN} minutes before each of your events, while Mini is open. It leaves out the title of one that only you can see.`;
const REMIND_FAILED = "Reminders could not be turned on. Try again, or turn on “Remind me before my events” in Schedule’s settings.";

/** Whether an event just made is one a reminder would come for. */
export const remindable = (value: ScheduleEvent, now: number): boolean => !isWholeDays(value) && value.start - LEAD_MIN * 60_000 > now;

export function useRemindOffer(remind: boolean, say: { done: (text: string) => void; failed: (text: string) => void }) {
  const [asking, setAsking] = useState(false);
  const busy = useRef(false), checked = useRef(false);
  /** Told of each new event. Asks when it is the first that a reminder would come for. */
  const made = (value: ScheduleEvent) => {
    if (remind || checked.current || !remindable(value, Date.now()) || typeof mini.updateSettings !== "function") return;
    checked.current = true;
    void (async () => {
      const was = await mini.cap<{ value?: unknown }>("storage.kv", "get", { key: ASKED_KEY });
      if (was?.value) return;
      await mini.cap("storage.kv", "set", { key: ASKED_KEY, value: true });
      setAsking(true);
    })().catch(() => { /* not known whether it was asked before, so it is not asked now */ });
  };
  const turnOn = async () => {
    if (busy.current) return;
    busy.current = true;
    try { await mini.updateSettings({ meetingReminders: true }); setAsking(false); say.done(REMIND_ON); }
    catch { say.failed(REMIND_FAILED); }
    finally { busy.current = false; }
  };
  return { asking: asking && !remind, made, turnOn, no: () => setAsking(false) };
}
