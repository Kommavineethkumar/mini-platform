// Who is coming: one answer for each event, day and person, in the collab room "schedule-replies" beside the shared schedule.
// It is a room of its own so that answering never collides with someone changing the event. Pure: RepliesView.tsx opens the
// room and draws, the worker reads its copy for the Agent.
//
// Whose answer an entry is comes from `by`, the person the Portal recorded, never from the value. The entry's id ends in that
// person's id; one that does not is not an answer. An Only me event never has any.
import { samePerson } from "./freeTime";
import { isWholeDays } from "./wholeDays";
import { MINUTE, dayFromKey, dayNear, type Person, type ScheduleEvent } from "./model";

export const REPLIES_ROOM = "schedule-replies";
export const ANSWERS = ["yes", "maybe", "no"] as const;
export type Answer = (typeof ANSWERS)[number];
export const ANSWER_LABEL: Record<Answer, string> = { yes: "Coming", maybe: "Maybe", no: "Can’t" };
export const NOTE_MAX = 80;
/** How late someone can say they will be, in minutes after the start. */
export const LATE = [5, 10, 15, 20, 30, 45, 60] as const;
const LATE_MAX = 120;
const NAME_MAX = 80;
/** An answer is kept this long after its day; its own person's Schedule then removes it. */
export const KEEP_DAYS = 30;
/** The most answers one opening removes: what the Portal takes in one request. */
const PRUNE_MAX = 50;

export interface Reply {
  answer: Answer;
  /** When the time that was answered started, and when the event itself (a series: its first time) did. */
  start: number;
  of: number;
  /** The person's name as they had it, for when nothing here names them. */
  name: string;
  note?: string;
  /** The agent that answered for them, after they said yes to it (apps/platform/src/teamMeetings.ts). */
  via?: string;
  /** They come, but about this many minutes after `start`. An older Schedule reads the answer without it. */
  late?: number;
}

/** An entry of the room as the app and the worker hold it. */
export interface ReplyEntry { id: string; value: unknown; by: string; seq: number; pending?: true | undefined }
/** One read answer. */
export interface Said extends Reply { id: string; eventId: string; by: string; seq: number; pending: boolean }

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
/** One line, cut to length, never ending on half of a character. */
const line = (text: string, max: number): string => text.replace(/\s+/g, " ").trim().slice(0, max).replace(/[\uD800-\uDBFF]$/, "").trim();
export const noteOf = (text: string): string => line(text, NOTE_MAX);

export function replyProblem(value: unknown): string | null {
  if (!isRecord(value)) return "An answer must be an object.";
  const { answer, start, of, name, note, via, late } = value;
  if (!(ANSWERS as readonly unknown[]).includes(answer)) return "Choose Coming, Maybe or Can’t.";
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(of)) return "An answer needs the time it is for.";
  if (typeof name !== "string" || name.length > NAME_MAX) return "The name is not valid.";
  if (note !== undefined && (typeof note !== "string" || note.length > NOTE_MAX)) return `Keep the note under ${NOTE_MAX} characters.`;
  if (via !== undefined && (typeof via !== "string" || via.length > NAME_MAX)) return "Who answered for them is not valid.";
  if (late !== undefined && (answer !== "yes" || !Number.isSafeInteger(late) || (late as number) < 1 || (late as number) > LATE_MAX)) return "Say how many minutes late.";
  return null;
}
/** The room's `validate` option. */
export const validReply = (_id: string, value: unknown): string | null => replyProblem(value);

export const replyId = (eventId: string, day: string, by: string): string => `${eventId}~${day}~${by}`;

/** The event an entry answers, when its id ends in the person who wrote it; null when it is not an answer of theirs. */
export function answeredEvent(id: string, by: string): string | null {
  if (!by || !id.endsWith(`~${by}`)) return null;
  const rest = id.slice(0, -by.length - 1);
  const cut = rest.lastIndexOf("~");
  return cut > 0 && dayFromKey(rest.slice(cut + 1)) !== null ? rest.slice(0, cut) : null;
}

/** The day in an answer's id. Whole days begin at another instant in every time zone, so for them it is this that tells whether the event moved since. */
const dayAnswered = (s: Said): string => s.id.slice(0, -s.by.length - 1).slice(-10);

/** The answers in the room by event. Anything malformed, or written under another person's id, is left out. */
export function readReplies(entries: readonly ReplyEntry[]): Map<string, Said[]> {
  const out = new Map<string, Said[]>();
  for (const e of entries) {
    const eventId = answeredEvent(e.id, e.by);
    if (eventId === null || replyProblem(e.value) !== null) continue;
    const said = { ...(e.value as Reply), id: e.id, eventId, by: e.by, seq: e.seq, pending: e.pending === true };
    const list = out.get(eventId);
    if (list) list.push(said); else out.set(eventId, [said]);
  }
  return out;
}

/** Two people in different places can see one time of a series an hour apart while only one of them has changed the clocks. */
const SAME_TIME = 90 * MINUTE;
const HALF_DAY = 720 * MINUTE;

/**
 * The day of the event an answer is for now. An event that moved takes its answers along: a series moved from Tuesday to
 * Thursday moves each of its times by as much, so each answer follows its own. Null when that time is gone.
 */
export const dayOfReply = (e: ScheduleEvent, r: Pick<Reply, "start" | "of">): string | null =>
  dayNear(e, r.start, SAME_TIME) ?? dayNear(e, r.start + (e.start - r.of), HALF_DAY);

export interface Attending {
  person: Person;
  /** Null: no answer yet. */
  answer: Answer | null;
  host: boolean;
  /** The host, who counts as coming until they say otherwise. */
  assumed: boolean;
  me: boolean;
  /** The event's time changed after this answer. */
  changed: boolean;
  /** Not confirmed by the team's server yet. */
  pending: boolean;
  note?: string;
  /** The agent that answered for them. */
  via?: string;
  /** Said for the time the event has now: about this many minutes after its start. */
  late?: number;
}

export interface Turnout {
  /** The host, the people invited, then anyone else who answered. */
  people: Attending[];
  mine: Attending | null;
  /** This person is asked: invited and not answered, or answered before the time changed. Whether it is over is the caller's to know. */
  asks: boolean;
  /** How many are coming, the host among them, once anyone has answered; null before that. */
  coming: number | null;
}

/** Who said what about one time of a shared event. `names`: what people are called here, by id. */
export function turnoutOf(o: { event: ScheduleEvent; day: string; start: number; said: readonly Said[]; me: Person | null; names?: ReadonlyMap<string, string> }): Turnout {
  const { event, me } = o;
  const latest = new Map<string, Said>();
  for (const s of o.said) {
    const before = latest.get(s.by);
    if ((!before || s.seq > before.seq) && dayOfReply(event, s) === o.day) latest.set(s.by, s);
  }
  const invited: Person[] = [];
  for (const p of [event.host, ...event.attendees]) if (!invited.some((q) => samePerson(p, q))) invited.push(p);

  // By id first, so that a name someone typed is only ever matched to a person nobody was invited as.
  const slots: (Said | undefined)[] = invited.map((p) => latest.get(p.id));
  const placed = new Set(slots.filter((s) => s !== undefined).map((s) => s.by));
  const extra: Said[] = [];
  for (const s of latest.values()) {
    if (placed.has(s.by)) continue;
    const known = { id: s.by, name: o.names?.get(s.by) ?? s.name };
    const at = invited.findIndex((p, i) => slots[i] === undefined && samePerson(p, known));
    if (at < 0) extra.push(s); else slots[at] = s;
  }
  const mySlot = !me ? -1 : [
    (i: number) => slots[i]?.by === me.id, (i: number) => invited[i]?.id === me.id, (i: number) => slots[i] === undefined && samePerson(invited[i] as Person, me),
  ].reduce((found, is) => (found >= 0 ? found : invited.findIndex((_, i) => is(i))), -1);

  const attending = (person: Person, s: Said | undefined, host: boolean, isMe: boolean): Attending => ({
    person, host, me: isMe, answer: s?.answer ?? (host ? "yes" : null), assumed: host && !s,
    changed: !!s && s.of !== event.start && s.start !== o.start && !(isWholeDays(event) && dayAnswered(s) === o.day), pending: s?.pending ?? false, ...(s?.note ? { note: s.note } : {}), ...(s?.via && line(s.via, NAME_MAX) ? { via: line(s.via, NAME_MAX) } : {}), ...(s?.late && s.start === o.start ? { late: s.late } : {}),
  });
  const people = [
    ...invited.map((p, i) => attending(p, slots[i], i === 0, i === mySlot)),
    ...extra.map((s) => attending({ id: s.by, name: o.names?.get(s.by) || line(s.name, NAME_MAX) || "Someone" }, s, false, s.by === me?.id)),
  ];
  const mine = people.find((p) => p.me) ?? null;
  return {
    people, mine, asks: !!mine && !mine.host && (mine.answer === null || mine.changed),
    coming: latest.size > 0 ? people.filter((p) => p.answer === "yes").length : null,
  };
}

/** Whether there is anything to say: someone besides the host was invited or has answered. */
export const hasOthers = (t: Turnout): boolean => t.people.length > 1 || t.people.some((p) => !p.assumed);

/** What a calendar says to someone who still has to answer. */
export const askWords = (t: Turnout): string => (!t.mine?.changed ? "Are you coming?" : t.mine.answer === "no" ? "Time changed" : "Still coming?");
export const askSaid = (t: Turnout): string => (t.mine?.changed ? "the time changed after you answered" : "you have not answered yet");
export const CANT = "You can’t come";
/** This person said they are not coming, to the time the event has now: it does not take their time. Asked again, it may. */
export const isOut = (t: Turnout | undefined): boolean => t?.mine?.answer === "no" && !t.mine.changed;

// ------------------------------------------------------------------ running late

/** "Ben will be about 10 min late.": who of the others said so and is not due yet. Empty when nobody. */
export function lateSaid(t: Turnout, start: number, now: number): string {
  const due = t.people.filter((p) => !p.me && p.answer === "yes" && p.late && start + p.late * MINUTE > now).sort((a, b) => (a.late as number) - (b.late as number));
  const [one, two] = due;
  if (!one) return "";
  if (!two) return `${one.person.name} will be about ${one.late} min late.`;
  return due.length > 3 ? `${due.length} people are running late, ${one.person.name} about ${one.late} min.`
    : `Running late: ${due.map((p) => `${p.person.name} about ${p.late} min`).join(", ")}.`;
}

/** How long this person said they will be late, while that is still ahead. */
export const myLate = (t: Turnout, start: number, now: number): number | null => (t.mine?.late && start + t.mine.late * MINUTE > now ? t.mine.late : null);

/** What this person can choose from now: three times that are still ahead and before the end. None when nobody waits for them. */
export function lateChoices(t: Turnout, o: { start: number; end: number; now: number }): number[] {
  if (!t.mine || t.mine.answer === "no" || !t.people.some((p) => !p.me)) return [];
  return LATE.filter((m) => o.start + m * MINUTE > o.now + MINUTE && o.start + m * MINUTE < o.end).slice(0, 3);
}

/** This person's answers that can go: their day is long past, or their event is gone. Oldest first, at most one request's worth. */
export function staleReplies(entries: readonly ReplyEntry[], me: string, now: number, exists: (eventId: string) => boolean): string[] {
  const before = now - KEEP_DAYS * 1440 * MINUTE;
  return [...readReplies(entries.filter((e) => e.by === me && !e.pending)).values()].flat()
    .filter((s) => s.start < before || !exists(s.eventId))
    .sort((a, b) => a.start - b.start).slice(0, PRUNE_MAX).map((s) => s.id);
}
