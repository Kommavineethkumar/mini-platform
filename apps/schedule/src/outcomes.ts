// What came of the person's meetings on some days (`schedule.meetings.outcomes.v1`), for the Dashboard's "Your week in review"
// (Labs): the decisions written under What came of it, and the next steps that are this person's own and not done yet. Pure: the
// worker reads this device's copy of the shared schedule and its agenda and passes them in.
//
// It says no more than each event shows the person already (cameOfIt.ts), and goes to the Dashboard and the person alone
// (`mayAskToday` in about.ts): a decision names what a team talked about. Who took part, the points that came to nothing,
// everybody else's steps, notes and links stay here.
import { isLeftId, readLeft, stepDue } from "./cameOfIt";
import { takesTimeOf } from "./freeTime";
import { LIMITS, addDays, dayFromKey, daysBetween, expandEvents, startOfDay, type Person, type Stored } from "./model";
import { clean } from "./reminders";
import { turnoutOf, type Said } from "./replies";
import { homesOf, type TalkEntry } from "./talk";

const DAYS_MOST = 31, MEETINGS_MOST = 60;

export interface MeetingOutcome {
  event: string;
  /** The local day it was held, `YYYY-MM-DD`. */
  day: string;
  title: string;
  decided: { id: string; text: string; /** The point it settles. */ about?: string }[];
  /** The person's own next steps that nobody ticked off. `task`: the Board task made of it, which knows whether it is done. */
  steps: { id: string; text: string; due?: string; task?: string }[];
}

/** What the agenda's room holds for it: outcomes, steps and what is said of them, and which date became an event of its own. */
export const isOutcomeEntry = (id: string): boolean => isLeftId(id) || id.startsWith("l~");

/** The first moment of the first day and the last of the last, or null when the days make no sense. */
export function outcomeDays(input: unknown): { start: number; end: number } | null {
  const o = typeof input === "object" && input !== null ? input as { from?: unknown; to?: unknown } : {};
  const from = typeof o.from === "string" ? dayFromKey(o.from) : null, to = typeof o.to === "string" ? dayFromKey(o.to) : null;
  return from === null || to === null || to < from || daysBetween(from, to) >= DAYS_MOST ? null : { start: startOfDay(from), end: addDays(startOfDay(to), 1) };
}

/** The shared events that happen in those days: the ones whose answers matter here. */
export const sharedIn = (events: readonly Stored[], days: { start: number; end: number }): string[] =>
  [...new Set(expandEvents(events.filter((s) => !s.private), days).map((o) => o.eventId))];

/** The meetings the person was on and did not say no to, that began by now and left something, in the order they were held. */
export function outcomesOf(o: { events: readonly Stored[]; entries: readonly TalkEntry[]; replies?: ReadonlyMap<string, readonly Said[]> | undefined; me: Person; days: { start: number; end: number }; now: number }): MeetingOutcome[] {
  const shared = o.events.filter((s) => !s.private), values = new Map(shared.map((s) => [s.id, s.value]));
  const left = readLeft(o.entries, homesOf(o.entries, values), new Map(), o.now);
  return expandEvents([...shared], o.days).filter((x) => x.value.start >= o.days.start && x.value.start <= o.now && takesTimeOf(x, o.me, o.me)).sort((a, b) => a.value.start - b.value.start).flatMap((x): MeetingOutcome[] => {
    const event = values.get(x.eventId), came = left(x.eventId, x.day);
    const steps = came.steps.filter((s) => s.who.id === o.me.id && !s.done);
    if (!event || came.outcomes.length + steps.length === 0) return [];
    if (turnoutOf({ event, day: x.day, start: x.value.start, said: o.replies?.get(x.eventId) ?? [], me: o.me }).mine?.answer === "no") return [];
    return [{
      event: x.eventId, day: x.day, title: clean(x.value.title, LIMITS.title) || "An event",
      decided: came.outcomes.map((d) => ({ id: d.id, text: d.text, ...(d.about ? { about: d.about } : {}) })),
      steps: steps.map((s) => { const due = stepDue(s); return { id: s.id, text: s.text, ...(due ? { due } : {}), ...(s.task?.state === "made" ? { task: s.task.id } : {}) }; }),
    }];
  }).slice(-MEETINGS_MOST);
}
