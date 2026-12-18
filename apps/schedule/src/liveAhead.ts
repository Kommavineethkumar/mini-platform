// "Live sessions ahead" (interface `live.events`, action `schedule.live.upcoming.v1`): the live sessions in Mini that this
// schedule holds from now on, for Creative to show before they start (its Labs "Live sessions from the Schedule"). Pure, so
// the worker and the tests share it. Only what Creative needs to show a session and open it travels: never the notes, the
// join link, or an Only me event (those are never live anyway: see ScheduleEvent.live).
import { addDays, expandEvents, startOfDay, statusOf, type Stored } from "./model";
import { liveParams, type LiveParams } from "./live";

export const LIVE_AHEAD_ACTION = "schedule.live.upcoming.v1";
/** How far ahead live sessions are looked for, in days. */
export const AHEAD_DAYS = 14;
/** At most this many sessions in one answer, soonest first. */
export const AHEAD_MAX = 8;

export interface AheadSession {
  /** What Creative is opened with: exactly what "Join in Mini" hands it, so the same occurrence is the same session. */
  params: LiveParams;
  /** The event in Schedule, so Schedule can be opened on it. */
  eventId: string;
  host: { id: string; name: string };
  /** The ids of the people asked to come (not their names), so Creative can say "You're invited". */
  invited: string[];
  repeating: boolean;
}

export interface LiveAhead { sessions: AheadSession[]; updatedAt: number }

/** The live sessions that are on now or still to come in the next fortnight, soonest first. */
export function liveAhead(events: Stored[], now: number, days = AHEAD_DAYS, max = AHEAD_MAX): LiveAhead {
  const live = events.filter((s) => s.value.live === true);
  const occ = expandEvents(live, { start: now, end: addDays(startOfDay(now), days + 1) })
    .filter((o) => statusOf(o.value, now) !== "past" && o.value.start < now + days * 86_400_000)
    .sort((a, b) => a.value.start - b.value.start || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const seen = new Set<string>();
  const sessions: AheadSession[] = [];
  for (const o of occ) {
    const params = liveParams(o.eventId, o.repeating, o.value);
    // Two rooms (a team's and its old personal copy) can hold the same id: one session is shown once.
    if (seen.has(params.session)) continue;
    seen.add(params.session);
    sessions.push({
      params, eventId: o.eventId, repeating: o.repeating,
      host: { id: o.value.host.id, name: o.value.host.name.slice(0, 80) },
      invited: o.value.attendees.map((p) => p.id).filter((id) => id.length <= 200).slice(0, 64),
    });
    if (sessions.length >= max) break;
  }
  return { sessions, updatedAt: now };
}
