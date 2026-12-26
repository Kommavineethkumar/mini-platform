// The one thing worth saying before anything is typed in the launcher: an event about to start, one that is on now and has a call,
// or a reminder that came and was not answered. Most of the time there is none. Pure, but for the switch in Settings › General ›
// Your launcher, which this device keeps. The events: state/dayGlance.ts `readEvents`, by the rules every other row of them has.
import { signal } from "@preact/signals";
import type { CrossHit } from "./crossSearch";
import type { Thing } from "./dayGlance";
import { stillWaits, type Went } from "./reminderWent";

const MINUTE = 60_000;
export const SOON_MS = 15 * MINUTE;
/** An event that has just begun still comes before a reminder. */
const BEGAN_MS = 5 * MINUTE;

export interface NextEvent { is: "event"; hit: CrossHit; title: string; at: number; end: number; who: string }
export type NextUp = NextEvent | { is: "went"; went: Went };

export function pickNextUp(things: readonly Thing[], went: readonly Went[], now: number): NextUp | null {
  const events = things.flatMap((t): NextEvent[] => {
    // One that takes the whole day does not start at any moment.
    if (t.kind !== "event" || !t.hit || t.at === null || t.end === null || t.end <= now || t.at - now > SOON_MS) return [];
    if (t.at <= now && !t.hit.facts?.call) return [];
    return [{ is: "event", hit: t.hit, title: t.title, at: t.at, end: t.end, who: t.who }];
  }).sort((a, b) => Math.abs(a.at - now) - Math.abs(b.at - now) || a.title.localeCompare(b.title));
  const last = went.filter((w) => stillWaits(w, now)).at(-1), event = events[0];
  if (event && (!last || event.at > now - BEGAN_MS)) return event;
  return last ? { is: "went", went: last } : event ?? null;
}

/** It has run its course while the launcher stood open: the event is over, or the reminder was answered. */
export const isPast = (n: NextUp, now: number): boolean => (n.is === "event" ? n.end <= now : !stillWaits(n.went, now));

export const NEXT_UP_OFF_KEY = "mini.palette.nextup.off";
const read = (): boolean => { try { return localStorage.getItem(NEXT_UP_OFF_KEY) === null; } catch { return true; } };
export const nextUpOn = signal(read());
/** Another window (Settings, for the floating launcher) may have changed it. */
export const reloadNextUp = (): void => { nextUpOn.value = read(); };
export function showNextUp(on: boolean): void {
  try { if (on) localStorage.removeItem(NEXT_UP_OFF_KEY); else localStorage.setItem(NEXT_UP_OFF_KEY, "1"); } catch { /* kept for this session */ }
  nextUpOn.value = on;
}
