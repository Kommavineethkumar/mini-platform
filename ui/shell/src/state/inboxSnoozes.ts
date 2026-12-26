// What this person snoozed in the inbox: kept in the core settings (inboxKept.ts; inboxSnoozeLogic.ts has the rules), and the
// clock that brings a row back at its time.
import { effect, signal } from "@preact/signals";
import { keptSetting } from "./inboxKept";
import { SNOOZES_KEY, nextDue, parseSnoozes, snoozeKey, snoozeOf, untilWords, withSnooze, withoutSnooze, type Snooze } from "./inboxSnoozeLogic";
import type { InboxItem } from "./inboxLogic";
import { toast } from "./store";

const kept = keptSetting(SNOOZES_KEY, parseSnoozes, "Could not change what is snoozed. ");
export const snoozes = kept.now;
/** The time the list is judged by. It moves when a snooze is due, not with every tick of a clock. */
export const snoozeNow = signal(Date.now());

/** A timer waits this long at most: one set for next week does not count the hours a computer slept. */
const LOOK_AGAIN_MS = 30 * 60_000;
let wired = false;
export function wireSnoozes(): void {
  if (wired) return;
  wired = true;
  kept.wire();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const look = () => { snoozeNow.value = Date.now(); };
  effect(() => {
    const now = snoozeNow.value, due = nextDue(snoozes.value, now);
    clearTimeout(timer);
    if (due !== null) timer = setTimeout(look, Math.min(Math.max(due - Date.now(), 0) + 50, LOOK_AGAIN_MS));
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) look(); });
  window.addEventListener("focus", look);
}

/** Puts several pieces of work away at once, each with its notifications. Answers how to take it back (what was snoozed before is so again), or null when it could not be kept. */
export async function snoozeWork(works: readonly (readonly InboxItem[])[], until: number): Promise<(() => Promise<boolean>) | null> {
  const now = Date.now(), made = works.filter((rows) => rows.length).map((rows) => snoozeOf(rows, until, now)), keys = made.map(snoozeKey);
  const before = snoozes.peek().filter((s) => keys.includes(snoozeKey(s)));
  snoozeNow.value = now;
  if (!await kept.save(made.reduce<Snooze[]>(withSnooze, snoozes.peek()))) return null;
  return () => kept.save(before.reduce<Snooze[]>(withSnooze, keys.reduce<Snooze[]>(withoutSnooze, snoozes.peek())));
}
/** One that was taken away is as it was. */
export const resnooze = (s: Snooze): Promise<boolean> => kept.save(withSnooze(snoozes.peek(), s));

/** `rows` are the notifications about the work. */
export async function snooze(rows: readonly InboxItem[], title: string, until: number): Promise<void> {
  const undo = await snoozeWork([rows], until);
  if (undo) toast(`Snoozed ${title} ${untilWords(until, Date.now())}`, { icon: "clock", private: true, action: "Undo", undo: true, onAction: () => { void undo(); } });
}

/** Take a snooze away. The row is where it was before, read or not. */
export async function unsnooze(key: string): Promise<boolean> {
  const next = withoutSnooze(snoozes.peek(), key);
  return next.length === snoozes.peek().length || kept.save(next);
}
