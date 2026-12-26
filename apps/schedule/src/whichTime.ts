// Ask which time suits: someone offers two to five times for a meeting, the others say which suit them, and the person who asked
// chooses one, which makes the event. Pure: WhichTimeView.tsx opens the room "schedule-which-time" beside the shared schedule and
// draws, the worker reads its copy for the Agent.
//
// The room holds two kinds of entry, and an entry is only ever written by the person its id ends in (`by`, as the Portal recorded
// it); anything else is nobody's. `q~<question>~<asker>` is the question, which never changes once asked. `a~<question>~<person>`
// is one person's answer to each of its times.
//
// The event that comes of a question has the question's own id. So it cannot be made twice, whichever window or retry makes it,
// and a question is over for everyone from the moment that event is there, even before its entry is gone. The answers stay
// behind it: what a person said of the time the event now starts at is read as their answer to the event (`carried`), always
// from their own entry and never written for them.
import { clashesAt, slotLabel, type Clash } from "./findTime";
import { awayThen, type Away } from "./away";
import { keptSpans, type KeptTime } from "./kept";
import type { SharedBusy } from "./busy";
import { samePerson } from "./freeTime";
import { DAY_MINUTES, LIMITS, MINUTE, eventProblem, expandEvents, type EventKind, type Person, type ScheduleEvent, type Span, type Stored } from "./model";
import type { Said } from "./replies";

export const WHICH_ROOM = "schedule-which-time";
export const TIMES_MIN = 2;
export const TIMES_MAX = 5;
/** Offered times lie this close together, and this close ahead: a question whose asker is gone is over by itself by then. */
export const AHEAD_DAYS = 56;
/** The most questions one person has open here. */
export const OPEN_MAX = 10;
/** Answers are kept this long after their last time, as answers to events are; their own person's Schedule then removes them. */
const KEEP_DAYS = 30;
const PRUNE_MAX = 50;
const NAME_MAX = 80;
const DAY = DAY_MINUTES * MINUTE;

export const SUITS = ["yes", "maybe", "no"] as const;
export type Suit = (typeof SUITS)[number];
export const SUIT_LABEL: Record<Suit, string> = { yes: "Works", maybe: "If need be", no: "Can’t" };

/** What the event will be, but for its time, and the times it could be. */
export interface TimeQuestion {
  title: string;
  kind: EventKind;
  /** Who is asked. Nobody named: everyone here. */
  people: Person[];
  notes?: string;
  link?: string;
  /** Where it will be (where.ts). */
  where?: string;
  live?: boolean;
  /** How long each time lasts, in milliseconds, and when each starts, soonest first. */
  length: number;
  starts: number[];
  /** The asker's name as they had it, for when nothing here names them. */
  name: string;
}
export interface TimeAnswers { choices: Record<string, Suit>; name: string }
export type WhichValue = TimeQuestion | TimeAnswers;
export interface WhichEntry { id: string; value: unknown; by: string; seq: number; pending?: true | undefined }

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isName = (x: unknown): x is string => typeof x === "string" && x.length <= NAME_MAX;
export const nameOf = (name: string): string => name.replace(/\s+/g, " ").trim().slice(0, NAME_MAX).replace(/[\uD800-\uDBFF]$/, "").trim();

/** The event a question becomes at one of its times. */
export const eventAt = (q: TimeQuestion, start: number, host: Person, attendees: Person[] = q.people): ScheduleEvent => ({
  title: q.title, kind: q.kind, start, end: start + q.length, host, attendees,
  ...(q.notes ? { notes: q.notes } : {}), ...(q.link ? { link: q.link } : {}), ...(q.where ? { where: q.where } : {}), ...(q.live ? { live: true } : {}),
});

export function questionProblem(value: unknown): string | null {
  if (!isRecord(value)) return "A question must be an object.";
  const { starts, length, name } = value;
  if (!Array.isArray(starts) || starts.length < TIMES_MIN || starts.length > TIMES_MAX) return `Offer ${TIMES_MIN} to ${TIMES_MAX} times.`;
  if (!starts.every((s) => Number.isSafeInteger(s)) || !Number.isSafeInteger(length)) return "The times are not valid.";
  if (starts.some((s, i) => i > 0 && s <= starts[i - 1])) return "The times are not in order.";
  if (starts[starts.length - 1] - starts[0] > AHEAD_DAYS * DAY) return `Offer times within ${AHEAD_DAYS / 7} weeks of each other.`;
  if (!isName(name)) return "The name is not valid.";
  return eventProblem(eventAt(value as unknown as TimeQuestion, starts[0], { id: "asker", name }, (value as { people?: Person[] }).people));
}
export function answersProblem(value: unknown): string | null {
  if (!isRecord(value) || !isRecord(value.choices) || !isName(value.name)) return "The answer is not valid.";
  const given = Object.entries(value.choices);
  return given.length <= TIMES_MAX && given.every(([k, v]) => /^\d{1,16}$/.test(k) && (SUITS as readonly unknown[]).includes(v)) ? null : "The answer is not valid.";
}
export const questionId = (id: string, asker: string): string => `q~${id}~${asker}`;
export const answersId = (id: string, person: string): string => `a~${id}~${person}`;
/** The question an entry is or answers, when its id ends in the person who wrote it. */
function ofQuestion(kind: "q" | "a", id: string, by: string): string | null {
  const question = /^[qa]~([A-Za-z0-9-]{8,64})~/.exec(id)?.[1];
  return by && question && id === `${kind}~${question}~${by}` ? question : null;
}
/** The room's `validate` option. */
export const validWhich = (id: string, value: unknown): string | null => (id.startsWith("q~") ? questionProblem(value) : answersProblem(value));

/** A question that is still open. */
export interface Asked { id: string; asker: Person; value: TimeQuestion; pending: boolean }
/** One person's answers to one question. */
export interface Answered { question: string; by: string; name: string; choices: Record<string, Suit>; seq: number; pending: boolean }

/** The open questions, the one whose next time comes first in front. `made`: the event of a question is on the schedule. */
export function openQuestions(entries: readonly WhichEntry[], o: { now: number; made: (id: string) => boolean; names?: ReadonlyMap<string, string> }): Asked[] {
  const next = (q: TimeQuestion) => q.starts.find((s) => s > o.now);
  return entries.flatMap((e): Asked[] => {
    const id = ofQuestion("q", e.id, e.by);
    if (id === null || questionProblem(e.value) !== null) return [];
    const value = e.value as TimeQuestion;
    return next(value) === undefined || o.made(id) ? []
      : [{ id, value, asker: { id: e.by, name: o.names?.get(e.by) || nameOf(value.name) || "Someone" }, pending: e.pending === true }];
  }).sort((a, b) => (next(a.value) ?? 0) - (next(b.value) ?? 0) || (a.id < b.id ? -1 : 1));
}

/** What everyone said, by question. */
export function readAnswers(entries: readonly WhichEntry[]): Map<string, Answered[]> {
  const out = new Map<string, Answered[]>();
  for (const e of entries) {
    const question = ofQuestion("a", e.id, e.by);
    if (question === null || answersProblem(e.value) !== null) continue;
    const { choices, name } = e.value as TimeAnswers;
    out.set(question, [...(out.get(question) ?? []), { question, by: e.by, name, choices, seq: e.seq, pending: e.pending === true }]);
  }
  return out;
}

/** One of the offered times and who said what about it. */
export interface Offered extends Span { passed: boolean; yes: Person[]; maybe: Person[]; no: Person[]; /** Among the best of the times still ahead. */ best: boolean }
export interface Tally {
  id: string;
  title: string;
  asker: Person;
  /** This person asked. */
  mine: boolean;
  value: TimeQuestion;
  times: Offered[];
  /** Who is asked by name, and which of them have not said something about every time still ahead. */
  asked: Person[];
  waiting: { person: Person; /** They answered some of the times. */ some: boolean }[];
  /** How many people answered at all. */
  answered: number;
  /** What this person said, by start. */
  choices: Record<string, Suit>;
  /** This person is asked and has not answered every time still ahead. What their role allows is the caller's to know. */
  asksMe: boolean;
  /** The question, or this person's answer, has not reached the others yet. */
  pending: boolean;
}

export function tallyOf(q: Asked, answers: readonly Answered[], me: Person, now: number, names?: ReadonlyMap<string, string>): Tally {
  // The asker offered the times, so they suit them.
  const said = answers.filter((a) => a.by !== q.asker.id);
  const asked: Person[] = [];
  for (const p of q.value.people) if (!samePerson(p, q.asker) && !asked.some((x) => samePerson(x, p))) asked.push(p);
  // By id first: a name that was only typed is matched to someone nobody was asked as.
  const slots: (Answered | undefined)[] = asked.map((p) => said.find((a) => a.by === p.id));
  const others = said.filter((a) => !slots.includes(a)).flatMap((a): Answered[] => {
    const known = { id: a.by, name: names?.get(a.by) ?? a.name };
    const at = asked.findIndex((p, i) => slots[i] === undefined && samePerson(p, known));
    if (at < 0) return [a];
    slots[at] = a;
    asked[at] = { id: a.by, name: known.name || (asked[at] as Person).name };
    return [];
  });
  const everyone = [
    ...asked.map((person, i) => ({ person, a: slots[i] })),
    ...others.map((a) => ({ person: { id: a.by, name: names?.get(a.by) || nameOf(a.name) || "Someone" }, a })),
  ];
  const ahead = q.value.starts.filter((s) => s > now);
  const times = q.value.starts.map((start): Offered => {
    const who = (suit: Suit) => everyone.filter((x) => x.a?.choices[start] === suit).map((x) => x.person);
    return { start, end: start + q.value.length, passed: start <= now, yes: who("yes"), maybe: who("maybe"), no: who("no"), best: false };
  });
  // The most who can make it, and among those the most it plainly works for.
  const rank = (t: Offered) => (t.passed || t.yes.length + t.maybe.length === 0 ? 0 : (t.yes.length + t.maybe.length) * 1000 + t.yes.length);
  const top = Math.max(...times.map(rank));
  for (const t of times) t.best = top > 0 && rank(t) === top;
  const left = (a: Answered | undefined) => ahead.filter((s) => !a?.choices[s]).length;
  const own = said.find((a) => a.by === me.id);
  const mine = q.asker.id === me.id;
  return {
    id: q.id, title: q.value.title, asker: q.asker, mine, value: q.value, times, asked,
    waiting: everyone.slice(0, asked.length).filter((x) => left(x.a) > 0).map((x) => ({ person: x.person, some: left(x.a) < ahead.length })),
    answered: everyone.filter((x) => q.value.starts.some((s) => x.a?.choices[s])).length,
    choices: own?.choices ?? {},
    asksMe: !mine && (q.value.people.length === 0 || asked.some((p) => samePerson(p, me))) && left(own) > 0,
    pending: q.pending || !!own?.pending,
  };
}

/** Whoever was asked by name has answered every time. Nobody was named: never known. */
export const allAnswered = (t: Tally): boolean => t.asked.length > 0 && t.waiting.length === 0;

const listed = (words: readonly string[], comma = ", "): string =>
  words.length < 2 ? words.join("") : `${words.slice(0, -1).join(comma)} and ${words[words.length - 1]}`;
/** "Asha", "you and Ben", "Asha, Ben and 3 others". */
export function namesSaid(list: readonly Person[], me: Person, most = 4): string {
  const names = list.map((p) => (p.id === me.id ? "you" : p.name));
  return listed(names.length <= most ? names : [...names.slice(0, most - 1), `${names.length - most + 1} others`]);
}

/** Which time is best, in words; ties are said. */
export function bestSaid(t: Tally, me: Person, now: number, hour12: boolean): string {
  if (t.answered === 0) return "Nobody has answered yet.";
  const best = t.times.filter((x) => x.best), [one] = best;
  if (!one) return "None of these times suits anyone who has answered.";
  const far = allAnswered(t) ? "" : " so far";
  const label = (x: Offered) => slotLabel(x, now, hour12);
  if (best.length > 1) return `${best.length} times are equally good${far}: ${listed(best.map(label), "; ")}.`;
  const works = one.yes.length === 0 ? "" : allAnswered(t) && one.yes.length === t.answered ? "for everyone" : `for ${namesSaid(one.yes, me)}`;
  const maybe = one.maybe.length > 0 ? `for ${namesSaid(one.maybe, me)} if need be` : "";
  return `Best${far}: ${label(one)}. It works ${[works, maybe].filter(Boolean).join(", and ")}.`;
}

/** Who has not answered, said plainly; empty when nobody is waited for. */
export function waitingSaid(t: Tally, me: Person): string {
  const none = t.waiting.filter((w) => !w.some).map((w) => w.person), some = t.waiting.filter((w) => w.some).map((w) => w.person);
  return [none.length ? `No answer yet: ${namesSaid(none, me, 12)}.` : "", some.length ? `Answered some of the times: ${namesSaid(some, me, 12)}.` : ""].filter(Boolean).join(" ");
}

/** How far a question of this person's own is, for the line above the schedule. */
export function progressSaid(t: Tally): string {
  if (allAnswered(t)) return "everyone has answered";
  if (t.asked.length === 0) return t.answered === 0 ? "no answers yet" : `${t.answered} ${t.answered === 1 ? "person has" : "people have"} answered`;
  return `${t.asked.length - t.waiting.length} of ${t.asked.length} answered`;
}

/** Everybody on the event when `start` is chosen: who was asked, and who answered unasked and did not say they can’t. */
export function invitedAt(t: Tally, answers: readonly Answered[], start: number): Person[] {
  const extra = answers.filter((a) => a.by !== t.asker.id && a.choices[start] !== "no" && !t.asked.some((p) => p.id === a.by))
    .map((a) => t.times.flatMap((x) => [...x.yes, ...x.maybe, ...x.no]).find((p) => p.id === a.by) ?? { id: a.by, name: nameOf(a.name) || "Someone" });
  return [...t.asked, ...extra].slice(0, LIMITS.attendees);
}

/** Who is busy at one of the times, by the events here and the busy times people share. */
export function inTheWay(o: { stored: Stored[]; people: Person[]; me: Person; span: Span; shared: readonly SharedBusy[]; away?: readonly Away[]; kept?: readonly KeptTime[] }): Clash[] {
  // Away says more than what else is in the way of that person.
  const out = awayThen(o.away ?? [], o.people, o.span), away = o.people.filter((p) => out.some((w) => samePerson(w.away.person, p)));
  const rest = clashesAt(expandEvents(o.stored, o.span), o.people.filter((p) => !away.includes(p)), o.me, o.span, o.shared);
  const [free] = keptSpans(o.kept ?? [], o.span);
  return [...(free ? [{ people: [], title: free.time.words ?? null, kept: true as const }] : []), ...(away.length > 0 ? [{ people: away, title: null, away: true as const }] : []), ...rest];
}

/**
 * What people said of the time an event starts at, as their answers to that event, for events that came of a question. “If need
 * be” is no answer to whether they come, so they are asked. An event moved to a time nobody was asked about carries nothing. A
 * reply a person gives to the event itself is newer than this, whatever its number.
 */
export function carried(answers: ReadonlyMap<string, readonly Answered[]>, eventOf: (id: string) => ScheduleEvent | undefined): Map<string, Said[]> {
  const out = new Map<string, Said[]>();
  for (const [eventId, list] of answers) {
    const event = eventOf(eventId);
    const said = !event ? [] : list.flatMap((a): Said[] => {
      const suit = a.choices[event.start];
      return suit !== "yes" && suit !== "no" ? []
        : [{ id: answersId(eventId, a.by), eventId, by: a.by, seq: -1, pending: a.pending, answer: suit, start: event.start, of: event.start, name: nameOf(a.name) }];
    });
    if (said.length > 0) out.set(eventId, said);
  }
  return out;
}

/** This person's entries that say nothing any more: a question that became an event or whose times are past, and old answers. */
export function staleWhich(entries: readonly WhichEntry[], me: string, now: number, hasEvent: (id: string) => boolean): string[] {
  return entries.filter((e) => {
    if (e.by !== me || e.pending) return false;
    const q = ofQuestion("q", e.id, me);
    if (q !== null) return questionProblem(e.value) === null && (hasEvent(q) || Math.max(...(e.value as TimeQuestion).starts) <= now);
    const a = ofQuestion("a", e.id, me);
    if (a === null || answersProblem(e.value) !== null) return false;
    // Not before its last time: the event can still be on its way here while the question is already gone.
    const last = Math.max(0, ...Object.keys((e.value as TimeAnswers).choices).map(Number));
    return last < now - KEEP_DAYS * DAY || (last < now && !hasEvent(a));
  }).slice(0, PRUNE_MAX).map((e) => e.id);
}

/** One offered time drawn on the calendar. */
export interface TimeMark extends Span { id: string; question: string; title: string; /** What stands under the title. */ said: string; /** For a screen reader, after the title and the time. */ spoken: string }

export function marksOf(tallies: readonly Tally[], canAnswer: boolean): TimeMark[] {
  return tallies.flatMap((t) => t.times.filter((x) => !x.passed).map((x): TimeMark => {
    const mine = t.choices[x.start];
    const works = x.yes.length ? `works for ${x.yes.length}` : "";
    const own = t.mine ? "" : mine ? `you said ${SUIT_LABEL[mine]}` : t.asksMe && canAnswer ? "does it suit you?" : "";
    return {
      id: `${t.id}@${x.start}`, question: t.id, title: t.title, start: x.start, end: x.end,
      said: ["Possible time", own || works].filter(Boolean).join(" · "),
      spoken: ["possible time, not an event yet", t.mine ? "you asked which time suits" : `${t.asker.name} asks which time suits`, own, works].filter(Boolean).join(", "),
    };
  }));
}

// ------------------------------------------------------------------ asking

export interface Row { key: number; date: string; start: string }

/** The first times to offer: the one in the form, when it is still ahead, then the next that look open. */
export function firstTimes(chosen: Span, open: readonly Span[], now: number, count = 3): number[] {
  const out = chosen.start > now ? [chosen.start] : [];
  for (const s of open) if (out.length < count && !out.some((x) => Math.abs(x - s.start) < chosen.end - chosen.start)) out.push(s.start);
  return out.sort((a, b) => a - b);
}

/** Why one time cannot be offered, or undefined. `at`: the instant each row names, null while it names none. */
export function rowProblem(at: readonly (number | null)[], i: number, now: number): string | undefined {
  const start = at[i];
  if (start === null || start === undefined) return "Choose a date and a time.";
  if (start <= now) return "This time has passed.";
  if (start > now + AHEAD_DAYS * DAY) return `Offer a time in the next ${AHEAD_DAYS / 7} weeks.`;
  return at.indexOf(start) < i ? "This time is already in the list." : undefined;
}
