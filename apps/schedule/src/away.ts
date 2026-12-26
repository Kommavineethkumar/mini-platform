// Days away: which whole days a person says they are away, who covers, and a few words, in the collab room "schedule-away"
// beside the shared schedule. Nothing is in it until they share it, and it goes when they delete it. Pure: AwayView.tsx opens
// the room and draws, the worker reads its copy for the Agent.
//
// One entry for each stretch of days, first and last included. Whose it is comes from `by`, the person the Portal recorded,
// never from what is written in it. The days are dates and no instants: "Monday to Friday" is Monday to Friday for everyone,
// whatever their time zone, and where the person is stays unsaid.
//
// The status under a person's name in Mini is something else (docs/design/collaboration-framework.md): it is neither read nor
// written here, and none is made from these days.
import { dayLabel, samePerson } from "./freeTime";
import { addDays, dayFromKey, dayKey, daysBetween, startOfDay, type Person, type ScheduleEvent, type Span } from "./model";
import { NAME_MAX, cut, isRecord, oneLine } from "./talk";

export const AWAY_ROOM = "schedule-away";
export const WORDS_MAX = 80;
/** The longest stretch, and how far ahead one can begin. */
export const YEAR = 366;
/** Stretches one person can have ahead of them. */
export const MINE_MAX = 20;
/** Days that are over stay in the weeks behind for this long; then their own person's Schedule removes them. */
export const KEEP_DAYS = 30;

/** `team`: they were among those who can change things here when it was written, so it can be told when they have left. */
export interface AwayValue { from: string; to: string; name: string; team?: true; words?: string; cover?: Person & { team?: true } }
/** An entry of the room as the app and the worker hold it. */
export interface AwayEntry { id: string; value: unknown; by: string; seq?: number; pending?: boolean }

/** One stretch as it is read: `from` and `to` are the first and last day away. */
export interface Away {
  id: string; seq: number; pending: boolean; mine: boolean; person: Person; from: string; to: string; words: string;
  cover: Person | null;
  /** They named somebody who is no longer here. */
  coverLeft: string | null;
  value: AwayValue;
}

const isPerson = (x: unknown): boolean => isRecord(x) && typeof x.id === "string" && x.id.length > 0 && x.id.length <= 200 && typeof x.name === "string" && x.name.length <= NAME_MAX;
const lengthOf = (from: number, to: number): number => daysBetween(from, to) + 1;

export function awayProblem(value: unknown): string | null {
  if (!isRecord(value)) return "This must be an object.";
  const from = typeof value.from === "string" ? dayFromKey(value.from) : null, to = typeof value.to === "string" ? dayFromKey(value.to) : null;
  if (from === null || to === null || to < from || lengthOf(from, to) > YEAR) return "The days away are not valid.";
  if (typeof value.name !== "string" || value.name.length > NAME_MAX) return "This needs a name.";
  if (value.words !== undefined && (typeof value.words !== "string" || value.words.length > WORDS_MAX)) return "The words are too long.";
  return value.cover !== undefined && !isPerson(value.cover) ? "Who covers is not valid." : null;
}
/** The room's `validate` option. */
export const validAway = (_id: string, value: unknown): string | null => awayProblem(value);

export const awayId = (key: string, by: string): string => `${key}~${by}`;
const isTheirs = (e: AwayEntry): boolean => !!e.by && e.id.length > e.by.length + 1 && e.id.endsWith(`~${e.by}`);

/**
 * Everyone's stretches, soonest first. `names`: what people are called here now. `left`: somebody who is no longer here, when
 * that is known. Anything malformed, or written under another person's id, is nobody's.
 */
export function readAway(entries: readonly AwayEntry[], o: { me: Person | null; names: ReadonlyMap<string, string>; left?: (id: string) => boolean }): Away[] {
  const gone = (id: string, team: unknown): boolean => team === true && !!o.left?.(id);
  return entries.flatMap((e): Away[] => {
    if (!isTheirs(e) || awayProblem(e.value) !== null) return [];
    const value = e.value as AwayValue, mine = o.me?.id === e.by, { cover } = value;
    if (!mine && gone(e.by, value.team)) return [];
    const called = (id: string, name: string): string => cut(oneLine(o.names.get(id) ?? "") || name, NAME_MAX) || "Someone";
    // Nobody covers for themselves.
    const covers = cover && cover.id !== e.by ? { id: cover.id, name: called(cover.id, cover.name) } : null, coverLeft = !!covers && gone(covers.id, cover?.team);
    return [{
      id: e.id, seq: e.seq ?? 0, pending: !!e.pending, mine, person: mine && o.me ? o.me : { id: e.by, name: called(e.by, value.name) },
      from: value.from, to: value.to, words: cut(value.words ?? "", WORDS_MAX), cover: coverLeft ? null : covers, coverLeft: coverLeft && covers ? covers.name : null, value,
    }];
  }).sort((a, b) => (a.from !== b.from ? (a.from < b.from ? -1 : 1) : a.id < b.id ? -1 : 1));
}

/** This person's stretches that were over long ago. */
export const staleAway = (entries: readonly AwayEntry[], me: string, now: number): string[] => {
  const before = dayKey(addDays(startOfDay(now), -KEEP_DAYS));
  return entries.filter((e) => e.by === me && isTheirs(e) && !e.pending && awayProblem(e.value) === null && (e.value as AwayValue).to < before).map((e) => e.id);
};

const covers = (a: Away, day: string): boolean => a.from <= day && day <= a.to;
/** What was written last counts, where one person has two for a day (from two windows, say). What was not stored yet is newest. */
const newer = (a: Away, b: Away): boolean => (a.pending !== b.pending ? a.pending : a.seq !== b.seq ? a.seq > b.seq : a.id > b.id);

/** Who is away on a day, each person once: this person first, then by name. */
export function awayOn(all: readonly Away[], day: string): Away[] {
  const out = new Map<string, Away>();
  for (const a of all) if (covers(a, day)) { const had = out.get(a.person.id); if (!had || newer(a, had)) out.set(a.person.id, a); }
  return [...out.values()].sort((a, b) => Number(b.mine) - Number(a.mine) || a.person.name.localeCompare(b.person.name) || (a.person.id < b.person.id ? -1 : 1));
}
/** Whether this person is away on the day an instant falls on, and with which stretch. */
export const awayAt = (all: readonly Away[], person: Person, at: number): Away | null => awayOn(all, dayKey(at)).find((a) => samePerson(a.person, person)) ?? null;

/** A person away on some of the days of a run. `coverAway`: who covers is away then too. */
export interface AwayWho { away: Away; coverAway: boolean }
/** Days next to each other on which the same people are away, as columns: `at` is the first. */
export interface AwayRun { at: number; span: number; who: AwayWho[] }

export function awayRuns(all: readonly Away[], days: readonly number[]): AwayRun[] {
  const out: AwayRun[] = [];
  let last = "";
  days.forEach((day, at) => {
    const who = whoOn(all, dayKey(day));
    const same = JSON.stringify(who.map((w) => [w.away.id, w.coverAway])), run = out[out.length - 1];
    if (who.length > 0 && run && same === last) run.span++;
    else if (who.length > 0) out.push({ at, span: 1, who });
    last = same;
  });
  return out;
}
function whoOn(all: readonly Away[], day: string): AwayWho[] {
  const on = awayOn(all, day);
  return on.map((away) => ({ away, coverAway: !!away.cover && on.some((x) => away.cover && samePerson(x.person, away.cover)) }));
}

/** Everyone of these who is away on a day that `span` touches, each once, in the order given. */
export function awayThen(all: readonly Away[], people: readonly Person[], span: Span): AwayWho[] {
  const out: AwayWho[] = [];
  const last = startOfDay(Math.max(span.start, span.end - 1));
  for (let day = startOfDay(span.start); day <= last; day = addDays(day, 1)) {
    for (const w of whoOn(all, dayKey(day))) if (!out.some((x) => x.away.person.id === w.away.person.id) && people.some((p) => samePerson(p, w.away.person))) out.push(w);
  }
  const place = (w: AwayWho) => people.findIndex((p) => samePerson(p, w.away.person));
  return out.sort((a, b) => place(a) - place(b));
}

/** How many of those invited to one time of an event are away then. Whoever hosts it is not among them. */
export interface MostAway { away: number; of: number }
/** The same when it is worth another day: several of them, and at least half. Null otherwise, and once that time is over. */
export function mostAway(all: readonly Away[], e: Pick<ScheduleEvent, "host" | "attendees" | "start" | "end">, now: number): MostAway | null {
  if (all.length === 0 || e.end <= now) return null;
  const invited = e.attendees.filter((p, i, list) => !samePerson(p, e.host) && list.findIndex((x) => samePerson(x, p)) === i);
  const away = awayThen(all, invited, e).length;
  return away >= 2 && away * 2 >= invited.length ? { away, of: invited.length } : null;
}
/** "3 of 5 invited are away", without its full stop. */
export const mostAwaySaid = (m: MostAway): string => (m.away === m.of ? "Everyone invited is away" : `${m.away} of ${m.of} invited are away`);

/** The first stretch of this person's that shares a day with these. */
export const awayWithin = (all: readonly Away[], person: Person, days: Pick<Away, "from" | "to">): Away | undefined =>
  all.find((a) => samePerson(a.person, person) && a.from <= days.to && a.to >= days.from);

/** The days these people are away, as time that is taken. */
export const awaySpans = (all: readonly Away[], people: readonly Person[]): Span[] => all.filter((a) => people.some((p) => samePerson(p, a.person)))
  .map((a) => ({ start: dayFromKey(a.from) ?? 0, end: addDays(dayFromKey(a.to) ?? 0, 1) }));

// ------------------------------------------------------------------ the form

/** What the form holds: two date fields and two lines of text. */
export interface AwayDraft { from: string; to: string; cover: string; words: string }
export type AwayField = keyof AwayDraft;

/**
 * What is wrong with it, by field, in plain words. `others`: this person's other stretches. `began`: the first day of the one
 * that is changed, when it has begun: that day stays, and the last one may be any from there on, so that it can be made shorter.
 */
export function draftProblems(d: AwayDraft, o: { now: number; others: readonly Away[]; covers: readonly Person[]; me: Person; began?: string | undefined }): Partial<Record<AwayField, string>> {
  const out: Partial<Record<AwayField, string>> = {}, today = startOfDay(o.now), from = dayFromKey(d.from), to = dayFromKey(d.to);
  if (from === null) out.from = "Choose the first day.";
  else if (!o.began && from < today) out.from = "Choose today or a later day.";
  else if (!o.began && daysBetween(today, from) > YEAR) out.from = "Choose a day within a year.";
  if (to === null) out.to = "Choose the last day.";
  else if (from !== null && to < from) out.to = "The last day is before the first day.";
  else if (from !== null && lengthOf(from, to) > YEAR) out.to = "Choose a last day within a year of the first.";
  if (!out.from && !out.to) {
    const over = o.others.find((a) => a.from <= d.to && a.to >= d.from);
    if (over) out.from = `You already said you are away ${spanSaid(over, o.now)}. Change that one instead.`;
    else if (!o.began && o.others.filter((a) => a.to >= dayKey(today)).length >= MINE_MAX) out.from = `You can have ${MINE_MAX} at a time. Delete one you no longer need.`;
  }
  const [one, two] = o.covers;
  if (two) out.cover = "Name one person.";
  else if (one && samePerson(one, o.me)) out.cover = "Name somebody other than yourself.";
  else if (one && one.name.length > NAME_MAX) out.cover = `Keep the name under ${NAME_MAX} characters.`;
  if (oneLine(d.words).length > WORDS_MAX) out.words = `Keep it under ${WORDS_MAX} characters.`;
  return out;
}

export const awayValue = (d: AwayDraft, o: { name: string; cover: Person | undefined; team: ReadonlySet<string> | null; me: string }): AwayValue => ({
  from: d.from, to: d.to, name: cut(o.name, NAME_MAX), ...(o.team?.has(o.me) ? { team: true as const } : {}), ...(oneLine(d.words) ? { words: oneLine(d.words) } : {}),
  ...(o.cover ? { cover: { id: o.cover.id, name: o.cover.name, ...(o.team?.has(o.cover.id) ? { team: true as const } : {}) } } : {}),
});

// ------------------------------------------------------------------ in words

/** "Tue, Feb 6", with the year when it is another one. */
export function daySaid(key: string, now: number): string {
  const at = dayFromKey(key);
  return at === null ? key : new Date(at).getFullYear() === new Date(now).getFullYear() ? dayLabel(at) : new Date(at).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
}
/** "on Tue, Feb 6", "from Mon, Feb 5 to Fri, Feb 9". */
export const spanSaid = (a: Pick<Away, "from" | "to">, now: number): string => (a.from === a.to ? `on ${daySaid(a.from, now)}` : `from ${daySaid(a.from, now)} to ${daySaid(a.to, now)}`);
/** The same standing by itself: "Mon, Feb 5 to Fri, Feb 9". */
export const spanAlone = (a: Pick<Away, "from" | "to">, now: number): string => (a.from === a.to ? daySaid(a.from, now) : `${daySaid(a.from, now)} to ${daySaid(a.to, now)}`);

const isMe = (p: Person, me: Person): boolean => samePerson(p, me);
/** "Sam covers", "you cover". */
const coversSaid = (p: Person, me: Person, start: boolean): string => (isMe(p, me) ? `${start ? "You" : "you"} cover` : `${p.name} covers`);
/** Who covers, as a sentence of its own without its full stop; empty when nobody was named. */
export const coverSaid = (w: AwayWho, me: Person): string => {
  const { cover } = w.away;
  return !cover ? "" : !w.coverAway ? coversSaid(cover, me, true) : isMe(cover, me) ? "You cover, but are away too" : `${cover.name} covers, but is away too`;
};
/** One line for a run of days: "Rico away, Sam covers", "Rico and Asha away", "3 away". */
export function runSaid(run: AwayRun, me: Person): string {
  const [one, two] = run.who;
  const name = (w: AwayWho) => (w.away.mine ? "You" : w.away.person.name);
  if (!one) return "";
  if (run.who.length > 2) return `${run.who.length} away`;
  if (two) return `${name(one)} and ${name(two)} away`;
  const { cover } = one.away;
  return `${one.away.mine ? "You are" : name(one)} away${cover && !one.coverAway ? `, ${coversSaid(cover, me, false)}` : ""}`;
}
/** "Asha is away from Mon, Feb 5 to Fri, Feb 9. Sam covers." */
export function awaySaid(w: AwayWho, me: Person, now: number): string {
  const cover = coverSaid(w, me);
  return `${w.away.mine ? "You are" : `${w.away.person.name} is`} away ${spanSaid(w.away, now)}.${cover ? ` ${cover}.` : ""}`;
}

/** People said one by one before the rest are counted. */
const SAID = 3;
/** Who of these people is away at a time that is not over, as sentences, for the form and after a move. */
export function awayThenSaid(all: readonly Away[], o: { people: readonly Person[]; span: Span; me: Person; now: number }): string[] {
  const who = o.span.end <= o.now ? [] : awayThen(all, o.people, o.span), more = who.length - SAID;
  return [...who.slice(0, SAID).map((w) => awaySaid(w, o.me, o.now)), ...(more > 0 ? [`${more} more ${more === 1 ? "person is" : "people are"} away then.`] : [])];
}
