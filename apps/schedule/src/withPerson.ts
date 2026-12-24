// The events only the person can see that name someone, for that someone's page in People (the action schedule.with.person.v1). Pure.
//
// The person decided this: People may show their private events with someone while that person's page is open, keeps no copy, and no
// AI sees them. So the answer goes to People alone, as the host says who asks, and never with a task behind it (a task is an
// assistant's work, also when it goes through People). Schedule does the looking: People says whom, and hears of an event only when
// its title, its host or its people name them. An event with nobody's name in it stays here, and so do notes and links.
import type { Asker } from "./about";
import { clean } from "./reminders";
import { addDays, dayFromKey, daysBetween, expandEvents, type Occurrence, type Stored } from "./model";
import { localStamp } from "./agentEvents";

const PEOPLE_APP = "dev.mini.people";
/** Whether the asker may have them: People itself, with no task behind it. */
export const mayAskWith = (actor: Asker | undefined, task?: string): boolean => !task && actor?.kind === "app" && actor.appId === PEOPLE_APP;

const WHO_MAX = 6, WHO_LENGTH = 200, DAYS_MAX = 200, EVENTS_MAX = 400, TITLE_MAX = 120, NAME_MAX = 64;

export interface WithEvent {
  id: string;
  title: string;
  /** Local wall time, `YYYY-MM-DDTHH:mm`. */
  start: string;
  end: string;
  day: string;
  repeats?: string;
  host?: string;
  people?: string[];
  private: true;
}
export interface WithPerson {
  events: WithEvent[];
  /** The person keeps the titles of these events in Schedule (the setting `titlesInApps`): none are given. */
  off?: true;
  /** There were more, or not every event could be read. */
  incomplete?: true;
  problem?: string;
}

const same = (s: string): string => s.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();

/** Whom is asked about: full names and addresses, a few of them. Null when that does not read. */
function whoOf(v: unknown): string[] | null {
  if (!Array.isArray(v) || !v.length || v.length > WHO_MAX) return null;
  const who = v.map((s) => (typeof s === "string" && s.length <= WHO_LENGTH ? same(s) : ""));
  return who.every((s) => [...s].length >= 2) ? who : null;
}

const names = (o: Occurrence, who: readonly string[]): boolean =>
  [o.value.title, o.value.host.name, ...o.value.attendees.map((p) => p.name)].some((t) => { const text = same(t); return who.some((w) => text.includes(w)); });

function detail(o: Occurrence): WithEvent {
  const e = o.value, host = clean(e.host.name, NAME_MAX), people = e.attendees.map((p) => clean(p.name, NAME_MAX)).filter(Boolean);
  return {
    id: o.eventId, title: clean(e.title, TITLE_MAX) || "An event", start: localStamp(e.start), end: localStamp(e.end), day: o.day,
    ...(o.repeating && e.repeat && e.repeat !== "none" ? { repeats: e.repeat } : {}), ...(host ? { host } : {}), ...(people.length ? { people } : {}), private: true,
  };
}

/** The ones between two local days, both included, the nearest to now first when there are too many. */
export function eventsWith(stored: readonly Stored[], input: unknown, now: number, opts: { titles: boolean; incomplete: boolean }): WithPerson {
  const asked = typeof input === "object" && input !== null && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  const day = (v: unknown) => (typeof v === "string" ? dayFromKey(v) : null);
  const who = whoOf(asked.who), from = day(asked.from), to = day(asked.to);
  if (!who || from === null || to === null || to < from || daysBetween(from, to) >= DAYS_MAX) return { events: [], problem: "Say who, and the first and last day." };
  if (!opts.titles) return { events: [], off: true };
  const all = expandEvents(stored.filter((s) => s.private), { start: from, end: addDays(to, 1) }).filter((o) => o.private && names(o, who))
    .sort((a, b) => Math.abs(a.value.start - now) - Math.abs(b.value.start - now));
  return { events: all.slice(0, EVENTS_MAX).sort((a, b) => a.value.start - b.value.start).map(detail), ...(opts.incomplete || all.length > EVENTS_MAX ? { incomplete: true as const } : {}) };
}
