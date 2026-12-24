// "Focus before it" in an event's More menu: the last open stretch of that day before the event, set aside to get ready for it. Pure:
// where the stretch is, the Only me block it becomes, and the one there is already. The block says which event it is for (`about`,
// with this app as the app it is in), so the event's menu, Focus (blocksList.ts) and the block's own dialog can tell.
import { SELF, eventRef } from "./about";
import { isOwnTime } from "./doing";
import { quarterFrom, takesTimeOf } from "./freeTime";
import { workDay } from "./lengths";
import { LIMITS, MINUTE, addDays, expandEvents, isAbout, startOfDay, type Person, type ScheduleEvent, type Span, type Stored } from "./model";
import { cutTo } from "./origin";
import { isWholeDays } from "./wholeDays";

/** The longest stretch one press sets aside, and the shortest that is worth it. */
export const BEFORE = { most: 60, least: 15 } as const;

/** Whether there is something to get ready for: an event with hours, still to come, that is not itself time set aside. */
export const canPrepare = (v: ScheduleEvent, at: Span, now: number): boolean => at.start > now && !isWholeDays(at) && v.about === undefined && !(isOwnTime(v) && v.kind === "build");

/** The last open stretch before `at` on its day, from the start of the working day and never before now; null when there is none. */
export function openBefore(stored: readonly Stored[], id: string, at: Span, me: Person | null, now: number): Span | null {
  const day = startOfDay(at.start), from = Math.max(workDay(day).from, now);
  const busy = expandEvents([...stored], { start: day, end: addDays(day, 1) })
    .filter((o) => o.eventId !== id && !isWholeDays(o.value) && (me === null || takesTimeOf(o, me, me))).map((o) => o.value).sort((a, b) => b.end - a.end);
  // Back from the event: each thing in the way ends the search before it, until a stretch is long enough.
  let end = at.start;
  for (const b of [...busy, { start: from, end: from }]) {
    if (b.start >= end) continue;
    const start = quarterFrom(Math.max(b.end, from, end - BEFORE.most * MINUTE));
    if (end - start >= BEFORE.least * MINUTE) return { start, end };
    end = Math.min(end, b.start);
    if (end <= from) return null;
  }
  return null;
}

/** The block set aside for it already and not over, if there is one. */
export const setAside = (stored: readonly Stored[], eventId: string, day: string, now: number): Stored | undefined =>
  stored.find((s) => s.value.about?.app === SELF && s.value.about.task === eventRef(eventId, day) && s.value.end > now);

/** The Only me event a stretch becomes; null when the event cannot be named in it. */
export function readyBlock(o: { title: string; eventId: string; day: string; span: Span; me: Person }): ScheduleEvent | null {
  const about = { app: SELF, task: eventRef(o.eventId, o.day), title: cutTo(o.title.trim(), LIMITS.title) };
  return isAbout(about) ? { title: cutTo(`Get ready for ${o.title.trim()}`, LIMITS.title), kind: "build", start: o.span.start, end: o.span.end, host: o.me, attendees: [], about } : null;
}
