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

export { dayToOpen } from "./dayToOpen";

export const SHARED_EVENT_WORDS = {
  gone: "That event is no longer on this schedule.",
  offline: "You are offline and that event is not on this device yet. Try again when you are back online.",
  ownGone: "That event is no longer in your schedule.",
  noTeam: "That event is on a team’s schedule. Switch to that workspace, then open it again.",
  waits: (title: string) => `“${title}” opens when you close this one.`,
} as const;

/** `mini.shared`, when this Mini has it. */
const sharedApi = (): MiniShared | undefined => (mini as { shared?: MiniShared }).shared;

/** What "Linked items" is offered for (developer/linked-items.md): the open event, also one that is only this person's. */
export function useLinkableEvent(item: SharedItem | null): void {
  const key = item?.key, title = item?.title;
  useEffect(() => { sharedApi()?.linkable?.(key && title ? { key, title } : null); }, [key, title]);
}

/** The event became one that only this person sees: Mini lets go of its name in what it keeps for the team. */
export const eventGone = (id: string): void => { sharedApi()?.gone?.(id); };

/**
 * Names `item` while it is open, and opens a teammate's key once `ready` (the schedule was read) and nothing else is `busy` in
 * front of it: what is being written in an open dialog stays, and `onWait` says that the event comes after it.
 */
export function useSharedEvent(item: SharedItem | null, o: { ready: boolean; /** What this key needs is still being read. */ waits?: (key: string) => boolean; busy: boolean; onOpen: (key: string) => void; onWait: (key: string) => void }): void {
  const key = item?.key, title = item?.title;
  useEffect(() => { sharedApi()?.show(key && title ? { key, title } : null); }, [key, title]);
  const [asked, setAsked] = useState<{ key: string } | null>(null);
  useEffect(() => sharedApi()?.onOpen((k) => setAsked({ key: k })), []);
  const told = useRef<{ key: string } | null>(null);
  useEffect(() => {
    if (!asked || !o.ready || o.waits?.(asked.key)) return;
    // It is what is open already.
    if (asked.key === key) { setAsked(null); return; }
    if (o.busy) { if (told.current !== asked) { told.current = asked; o.onWait(asked.key); } return; }
    setAsked(null);
    o.onOpen(asked.key);
  });
}
