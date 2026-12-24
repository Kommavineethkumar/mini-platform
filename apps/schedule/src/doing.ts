// An event leads to doing: a focus block for it that ends before the next event, and what follows once it is over. Pure:
// EventDialog.tsx draws one quiet line of it by the times, and "Focus on this" in the event's More menu.
import { copyDraft } from "./copyEvent";
import type { Draft } from "./form";
import { takesTimeOf } from "./freeTime";
import { shortLength, timeLeft } from "./lengths";
import { LIMITS, MINUTE, clock, dayFromKey, dayKey, expandEvents, startOfDay, type Occurrence, type Person, type ScheduleEvent, type Span, type Stored } from "./model";
import { cutTo, type Origin } from "./origin";
import { eventBack } from "./sendOut";

export const SELF = "dev.mini.schedule", FOCUS_APP = "dev.mini.focus";

/** The shortest and the longest block Focus takes, and one for getting ready for something held with others. */
export const BLOCK = { min: 10, max: 180, usual: 25 } as const;
/** How long before the next event a block for this one ends: as Focus itself offers it (its nextEvent.ts). */
const LEAD = 5 * MINUTE;
/** How far ahead a next event can cut a block short. */
const AHEAD = 4 * 60 * MINUTE;

/** Time of the person's own: nobody else is on it and there is nothing to join. */
export const isOwnTime = (v: ScheduleEvent): boolean => v.attendees.length === 0 && !v.link && !v.live;

/** What this person is on that starts next, within a few hours. `me` is null where every event is theirs (a personal schedule). */
export function nextOn(stored: readonly Stored[], me: Person | null, now: number): Occurrence | undefined {
  return expandEvents([...stored], { start: now, end: now + AHEAD })
    .filter((o) => o.value.start > now && !(me && !takesTimeOf(o, me, me)))
    .sort((a, b) => a.value.start - b.value.start)[0];
}

/** How long a block for an event would be, and the event it stops before. `minutes` is null when that one starts too soon for any. */
export interface Block { minutes: number | null; before: { title: string; start: number } | null }

/** Its own length for time of the person's own (what is left of it while it is on), else the usual one; over a little before what comes next. */
export function blockFor(v: ScheduleEvent, at: Span, next: Occurrence | undefined, now: number): Block {
  const on = at.start <= now && at.end > now, own = isOwnTime(v);
  const wanted = own ? Math.floor((at.end - (on ? now : at.start)) / MINUTE) : BLOCK.usual;
  const minutes = Math.min(BLOCK.max, Math.max(BLOCK.min, wanted));
  const free = next ? Math.floor((next.value.start - LEAD - now) / MINUTE) : Number.POSITIVE_INFINITY;
  const before = next && free < minutes ? { title: next.value.title, start: next.value.start } : null;
  return before ? { minutes: free < BLOCK.min ? null : free, before } : { minutes, before: null };
}

/** Beside "Focus on this" in the menu: how long, or why not now. */
export const blockHint = (b: Block, now: number): string =>
  b.minutes === null && b.before ? `${cutTo(b.before.title, 40)} starts in ${shortLength(b.before.start - now)}` : shortLength((b.minutes ?? 0) * MINUTE);
/** Said once the block runs. */
export function startedSaid(b: Block, now: number, hour12: boolean): string {
  return `Focus started, until ${clock(now + (b.minutes ?? 0) * MINUTE, hour12)}.${b.before ? ` “${cutTo(b.before.title, 40)}” is at ${clock(b.before.start, hour12)}.` : ""}`;
}

/** What Focus is asked for: the block, what it is for, and the way back to the event. */
export const focusData = (o: { title: string; minutes: number; eventId: string; day: string; workspace: string; task: string | null }): Record<string, unknown> => ({
  title: o.title, minutes: o.minutes, back: eventBack(o.eventId, o.day), expectedWorkspace: o.workspace, ...(o.task ? { linkedTaskId: o.task } : {}),
});
/** What is said when no block came of it. */
export function notStarted(r: { status?: string; error?: { code?: string } } | null): string {
  if (r?.status === "pending") return "Focus is waiting for your answer in Requests.";
  if (r?.status === "cancelled") return "Focus was not started.";
  if (r?.status === "none") return "Focus is not installed here.";
  if (r?.error?.code === "conflict") return "A focus block is already running. End it first.";
  return "Mini did not confirm a focus block. Look in Focus before you try again.";
}

/** "On now, 35 min left.", "Ended 40 min ago.", or "This has ended." a day later. Empty while it is still to come. */
export function standsSaid(at: Span, now: number): string {
  if (at.end <= now) return now - at.end < 12 * 60 * MINUTE ? `Ended ${shortLength(now - at.end)} ago.` : "This has ended.";
  return at.start <= now ? `On now, ${timeLeft(at.end - now)}.` : "";
}

/** The New event form for what follows: the same weekday of the next week still to come, the same length and people. */
export function followUpDraft(draft: Draft, o: { id: string; from: ScheduleEvent; day: number; now: number; me: Person; visibility: Draft["visibility"] }): Draft {
  const { from: _from, ...copy } = copyDraft(draft, o);
  const title = draft.title.trim() || o.from.title;
  const origin: Origin = { app: SELF, title: cutTo(title, 120), back: eventBack(o.id, dayKey(startOfDay(o.day))) };
  return { ...copy, title: cutTo(/^follow[- ]?up\b/i.test(title) ? title : `Follow-up: ${title}`, LIMITS.title), notes: "", from: origin };
}

/** The event that was made to follow this one, if it is still there: the last of them. */
export function followUpOf(stored: readonly Stored[], id: string, originOf: (s: Stored) => Origin | undefined): Stored | undefined {
  return stored.filter((s) => { const from = originOf(s); return s.id !== id && from?.app === SELF && from.back?.params.eventId === id; })
    .sort((a, b) => b.value.start - a.value.start)[0];
}

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" });
export const shortDay = (ts: number): string => dayFmt.format(ts);
/** "Follow-up to Design review, Thu, Dec 24": the origin of an event that follows another. Null for one another app sent. */
export function followsSaid(o: Origin): string | null {
  if (o.app !== SELF) return null;
  const at = typeof o.back?.params.day === "string" ? dayFromKey(o.back.params.day) : null;
  return `Follow-up to ${o.title}${at === null ? "" : `, ${shortDay(at)}`}`;
}
