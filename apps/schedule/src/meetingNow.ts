// While a meeting runs: the reminder's card in the island (reminders.ts) stays and counts down to the end instead of leaving at
// the start. Only for an event that was reminded of, so it comes with the same setting and never by itself. Pure, for the worker
// and the tests.
//
// Privacy: this card stays up for as long as the meeting, which is when a screen is most likely shared, so it never carries a
// title or a name, whoever's event it is. Join follows the reminder's own rule (never for an event only the person sees).
import { pickJoinable } from "./joinAction";
import { MINUTE, type Occurrence, type Stored } from "./model";
import { joinActionId, ownOccurrences } from "./reminders";

/** From here on the card says the end is near. */
const SOON_MS = 5 * MINUTE;
/** A longer entry is a day blocked out, not a meeting: nobody waits for its end. */
const LONG_MS = 4 * 60 * MINUTE;
/** The last words stay long enough to be read by someone who is still talking. */
const END_SHOWN_MS = 20_000;

/** What the running card was last told, so a check that changes nothing sends nothing. */
export interface OnNow { key: string; end: number; soon?: boolean }

export const readOnNow = (v: unknown): OnNow | undefined => {
  const r = (typeof v === "object" && v !== null ? v : {}) as Record<string, unknown>;
  return typeof r.key === "string" && typeof r.end === "number" ? { key: r.key, end: r.end, ...(r.soon === true ? { soon: true } : {}) } : undefined;
};

/** The person's event that is on now and was reminded of; with more than one, the one that began last. */
export function runningNow(events: Stored[], now: number, me: readonly string[], sent: Record<string, number>): Occurrence | undefined {
  return ownOccurrences(events, now, me)
    .filter((o) => o.value.start <= now && o.value.end > now && o.value.end - o.value.start <= LONG_MS && `${o.id}|${o.value.start}` in sent)
    .sort((a, b) => b.value.start - a.value.start || a.value.end - b.value.end || (a.id < b.id ? -1 : 1))[0];
}

/** What to tell the card now, and what to remember of it; null when it already says so. */
export function nowUpdate(o: Occurrence, was: OnNow | undefined, now: number): { patch: Record<string, unknown>; on: OnNow } | null {
  const soon = o.value.end - now <= SOON_MS;
  const on: OnNow = { key: `${o.id}|${o.value.start}`, end: o.value.end, ...(soon ? { soon: true } : {}) };
  if (was && was.key === on.key && was.end === on.end && was.soon === on.soon) return null;
  const join = !o.private && "occ" in pickJoinable([o], o.eventId, now) ? joinActionId(o.eventId) : null;
  return {
    on,
    patch: {
      title: !o.private && o.value.kind === "meeting" ? "Your meeting is on" : "Your event is on", subtitle: soon ? "Ends in a few minutes" : "Counting down to the end",
      priority: "normal", startedAt: o.value.start, endsAt: o.value.end, staleAt: o.value.end + 2 * MINUTE, tint: soon ? "warn" : null,
      actions: join ? [{ id: join, label: "Join" }] : null,
    },
  };
}

/** How the card leaves: with a word when its time ran out, without one when the event was moved, removed or left. */
export const nowEnd = (was: OnNow, now: number): Record<string, unknown> =>
  now >= was.end ? { final: { title: "The planned time is up", subtitle: "Your event was planned to end now", icon: "clock" }, dismissAfterMs: END_SHOWN_MS } : { dismissAfterMs: 0 };
