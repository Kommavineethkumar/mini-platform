// The open event as one of the team's shared items (CONTRACT § 5, "Shared items"): Mini draws who else has it open, its discussion
// and "Hand to a teammate" over Schedule.
//
// The key is the event's id in the shared schedule, the same on every computer. A repeating event has one key for all its dates:
// what a team says about a weekly meeting goes on from week to week, and a date has no name that lasts (it moves with its series,
// and is another day for someone in another time zone). Opened by its key, a series opens at the time that is on now, else the next
// one, else its last. One date that was changed alone is an event of its own, with its own id and so its own key.
//
// Named only while a confirmed event of a team's schedule is open in its dialog. An Only me event, a busy time, a question about
// which time suits and a form that was never saved are nobody else's to open.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini, type MiniShared, type SharedItem } from "@mini/sdk";
import { LIMITS, addDays, dayKey, firstIndexFrom, lastDay, nthDay, startOfDay, startOnDay, type ScheduleEvent } from "./model";
import { DAY } from "./talk";

export const SHARED_EVENT_WORDS = {
  gone: "That event is no longer on this schedule.",
  offline: "You are offline and that event is not on this device yet. Try again when you are back online.",
  noTeam: "That event is on a team’s schedule. Switch to that workspace, then open it again.",
  waits: (title: string) => `“${title}” opens when you close this one.`,
} as const;

/** `mini.shared`, when this Mini has it. */
const sharedApi = (): MiniShared | undefined => (mini as { shared?: MiniShared }).shared;

/** The local day an event is opened on when only its id is known, or null when every date of it was deleted. */
export function dayToOpen(e: ScheduleEvent, now: number): string | null {
  if ((e.repeat ?? "none") === "none") return dayKey(e.start);
  const length = e.end - e.start, last = lastDay(e) ?? Infinity, today = startOfDay(now);
  const startOf = (k: number) => (nthDay(e, k) > last ? null : startOnDay(e, dayKey(nthDay(e, k))));
  // An event may run past midnight, so one that is on now can have started some days ago.
  const from = firstIndexFrom(e, addDays(today, -Math.ceil(length / DAY))), most = from + (e.skipped?.length ?? 0) + LIMITS.maxDays + 2;
  for (let k = from; k <= most && nthDay(e, k) <= last; k++) { const start = startOf(k); if (start !== null && start + length > now) return dayKey(start); }
  for (let k = firstIndexFrom(e, Math.min(last, today)); k >= 0; k--) { const start = startOf(k); if (start !== null && start <= now) return dayKey(start); }
  return null;
}

/**
 * Names `item` while it is open, and opens a teammate's key once `ready` (the schedule was read) and nothing else is `busy` in
 * front of it: what is being written in an open dialog stays, and `onWait` says that the event comes after it.
 */
export function useSharedEvent(item: SharedItem | null, o: { ready: boolean; busy: boolean; onOpen: (key: string) => void; onWait: (key: string) => void }): void {
  const key = item?.key, title = item?.title;
  useEffect(() => { sharedApi()?.show(key && title ? { key, title } : null); }, [key, title]);
  const [asked, setAsked] = useState<{ key: string } | null>(null);
  useEffect(() => sharedApi()?.onOpen((k) => setAsked({ key: k })), []);
  const told = useRef<{ key: string } | null>(null);
  useEffect(() => {
    if (!asked || !o.ready) return;
    // It is what is open already.
    if (asked.key === key) { setAsked(null); return; }
    if (o.busy) { if (told.current !== asked) { told.current = asked; o.onWait(asked.key); } return; }
    setAsked(null);
    o.onOpen(asked.key);
  });
}
