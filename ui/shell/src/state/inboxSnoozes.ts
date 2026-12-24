// What this person snoozed in the inbox: kept in the core settings (inboxKept.ts; inboxSnoozeLogic.ts has the rules), and the
// clock that brings a row back at its time.
import { effect, signal } from "@preact/signals";
import { keptSetting } from "./inboxKept";
import { SNOOZES_KEY, nextDue, parseSnoozes, snoozeKey, snoozeOf, untilWords, withSnooze, withoutSnooze } from "./inboxSnoozeLogic";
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

/** `rows` are the notifications about the work. */
export async function snooze(rows: readonly InboxItem[], title: string, until: number): Promise<void> {
  const now = Date.now(), s = snoozeOf(rows, until, now);
  snoozeNow.value = now;
  if (!await kept.save(withSnooze(snoozes.peek(), s))) return;
  toast(`Snoozed ${title} ${untilWords(until, now)}`, { icon: "clock", private: true, action: "Undo", undo: true, onAction: () => { void unsnooze(snoozeKey(s)); } });
}

/** Take a snooze away. The row is where it was before, read or not. */
export async function unsnooze(key: string): Promise<boolean> {
  const next = withoutSnooze(snoozes.peek(), key);
  return next.length === snoozes.peek().length || kept.save(next);
}
