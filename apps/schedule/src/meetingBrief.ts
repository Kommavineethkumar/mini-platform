// "What do I need for this meeting?" (`schedule.meeting.brief.v1`): everything Mini already holds about one meeting in one answer, for
// the Agent to write a short brief from before it, or next steps after it. Who is on it and what they answered, its agenda, what last
// time left, the person's own notes and the open tasks of the people on it. Read only: nobody is told, and nothing is made.
//
// People are matched by the id the schedule keeps for them. A name that was only typed is matched to somebody on the Board when
// exactly one person there has that whole name; with two of them, or only a first name, it says so and no task is given to either.
//
// Pure apart from `gatherBrief`, which only calls the client it is given. Every answer is checked: it is another app's word.
import { UNTRUSTED_NOTICE, localStamp } from "./agentEvents";
import { dueSaid, type LeftReader } from "./cameOfIt";
import { earlierTimes } from "./earlier";
import { FIND_NOTES, readFound } from "./meetingNotes";
import { DAY_MINUTES, MINUTE, expandEvents, isJoinLink, type Occurrence, type Person, type ScheduleEvent, type Stored } from "./model";
import { findEvent, keyOf, linesOf, whenWords, type FoundEvent, type MaySee } from "./oneEvent";
import { BOARD_PEOPLE, BOARD_TASKS, ownBoardRows } from "./openWith";
import { boardRows, type BoardRow } from "./overlays";
import { clean } from "./reminders";
import { turnoutOf, type Said } from "./replies";
import type { Talk } from "./talk";

export const GET_NOTE = "notes.get.v1", FIND_IN_NOTES = "notes.search.v1";

export interface BriefAsk {
  /** An event's id, with @ and a day for one time of a repeating one. Left out: the next meeting with other people, or the last one. */
  id?: string;
  when?: "next" | "last";
  /** The Agent says so of a run nobody is in. */
  unattended?: boolean;
}
export interface BriefTask { id: string; title: string; due?: string; column?: string }
export interface BriefPerson {
  /** What `schedule.meeting.steps.v1` takes as `who`. */
  id: string;
  name: string;
  email?: string;
  answer?: "coming" | "maybe" | "cannot" | "noAnswer";
  /** Somebody else here has the same name, so say which one is meant. */
  sameName?: true;
  tasks?: BriefTask[];
  moreTasks?: number;
  /** The name was only typed and these people have it: nobody was chosen. */
  couldBe?: { id: string; name: string; email?: string }[];
}
export interface BriefNote { noteId: string; title: string; text?: string; cut?: true; day?: string; line?: string; about?: string }
export interface MeetingBrief {
  id: string; title: string; when: string; start: string; end: string;
  /** It has ended. */
  over: boolean;
  people: BriefPerson[];
  agenda?: string; link?: string;
  /** Points to talk about that are still open. */
  points?: string[];
  /** What the last earlier time of a repeating meeting left, as everyone on the schedule reads it. */
  lastTime?: { day: string; decided: string[]; steps: string[]; notReached: string[] };
  notes: { this?: BriefNote; last?: BriefNote; mentions?: BriefNote[] };
  /** The person's own open tasks that are due by the day of the meeting. */
  yourTasks?: BriefTask[];
  /** What could not be read or told apart, in sentences. */
  missing: string[];
  private?: true;
  untrusted: { source: string; notice: string };
}

/** People on one meeting that are asked about, tasks of each, and how much of a note is given. */
const PEOPLE_MOST = 12, TASKS_MOST = 5, POINTS_MOST = 12, MENTIONS_MOST = 6;
const TEXT_NEXT = 3000, TEXT_OVER = 12_000, NAME_MAX = 64, LINE_MAX = 200;
const AHEAD = 14 * DAY_MINUTES * MINUTE, BACK = 7 * DAY_MINUTES * MINUTE;
export const NO_MEETING = "There is no meeting with other people in the next two weeks that can be read here. Name an event from schedule.events.list.v1 instead.";
export const NO_LAST = "No meeting with other people ended in the last week that can be read here. Name an event from schedule.events.list.v1 instead.";

export const foldName = (s: string): string => s.normalize("NFC").replace(/\s+/g, " ").trim().toLocaleLowerCase();
const rec = (x: unknown): Record<string, unknown> | null => (typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : null);
const line = (x: unknown, most = LINE_MAX): string => (typeof x === "string" ? clean(x, most) : "");
/** A name that was only typed into an event is nobody Mini knows. */
export const isTyped = (id: string): boolean => id.startsWith("name:");
const sameId = (a: string, b: string): boolean => a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`);

/** The host and the people on it, once each, without the person asking. On a private event the host is the person. */
export function peopleOn(e: Pick<ScheduleEvent, "host" | "attendees">, isPrivate: boolean, me: readonly string[]): Person[] {
  const all = [...(isPrivate ? [] : [e.host]), ...e.attendees].filter((p) => p.name.trim() && !me.includes(p.id));
  return all.filter((p, i) => all.findIndex((x) => x.id === p.id) === i);
}

/** The next meeting with other people that is the person's own and is on or ahead, or the last one that ended. */
export function nearestMeeting(stored: readonly Stored[], when: "next" | "last", now: number, o: MaySee): FoundEvent {
  const mine = (x: Occurrence) => x.private || !o.me.length || [x.value.host, ...x.value.attendees].some((p) => o.me.includes(p.id));
  const can = stored.filter((s) => (!s.private || o.includePrivate) && !s.value.about);
  const span = when === "next" ? { start: now - DAY_MINUTES * MINUTE, end: now + AHEAD } : { start: now - BACK, end: now };
  const found = can.flatMap((s) => expandEvents([s], span).map((at) => ({ s, at })))
    .filter(({ at }) => (when === "next" ? at.value.end > now : at.value.end <= now) && mine(at) && peopleOn(at.value, at.private, o.me).length > 0)
    .sort((a, b) => (when === "next" ? a.at.value.start - b.at.value.start : b.at.value.end - a.at.value.end) || (a.at.id < b.at.id ? -1 : 1))[0];
  if (!found) throw Object.assign(new Error(when === "next" ? NO_MEETING : NO_LAST), { code: "not_found" });
  return { ...found, key: keyOf(found.s, found.at, o.onlyMe) };
}
export const meetingAsked = (stored: readonly Stored[], input: BriefAsk | undefined, now: number, o: MaySee): FoundEvent => {
  const when = input?.when === "last" ? "last" as const : "next" as const;
  return input?.id === undefined || input.id === "" ? nearestMeeting(stored, when, now, o) : findEvent(stored, input.id, now, o, when === "last");
};

// ------------------------------------------------------------------ who is who

export interface BoardPerson { id: string; name: string; email?: string }
/** The people the Board can give a task to; null when it did not answer with a list. */
export function boardPeople(out: unknown): BoardPerson[] | null {
  const list = rec(out)?.people;
  if (!Array.isArray(list)) return null;
  return list.flatMap((x): BoardPerson[] => {
    const p = rec(x), name = line(p?.name, NAME_MAX), email = line(p?.email);
    return p && typeof p.id === "string" && p.id && p.id.length <= 200 && name ? [{ id: p.id, name, ...(email ? { email } : {}) }] : [];
  });
}

/** Who on the Board somebody on an event is: by their id, or for a typed name the only one with that whole name. `could`: who else it may be. */
export function whoIs(p: Person, there: readonly BoardPerson[]): { is: BoardPerson } | { could: BoardPerson[] } {
  if (!isTyped(p.id)) { const is = there.find((x) => sameId(x.id, p.id)); return is ? { is } : { could: [] }; }
  const name = foldName(p.name), whole = there.filter((x) => foldName(x.name) === name);
  if (whole.length === 1 && whole[0]) return { is: whole[0] };
  return { could: whole.length ? whole : name.includes(" ") ? [] : there.filter((x) => foldName(x.name).split(" ")[0] === name) };
}

const known = ({ id, name, email }: BoardPerson) => ({ id, name, ...(email ? { email } : {}) });
const quoted = (s: string): string => `“${s}”`;
const byDue = (a: BoardRow, b: BoardRow): number => (a.due ?? "9999").localeCompare(b.due ?? "9999");
const taskOf = (t: BoardRow): BriefTask => ({ id: t.id, title: t.title, ...(t.due ? { due: t.due } : {}), ...(t.column ? { column: t.column } : {}) });
const openTasks = (out: unknown): BoardRow[] => (boardRows(out) ?? []).filter((t) => !t.done).sort(byDue);

// ------------------------------------------------------------------ all of it

export interface BriefClient { invoke(action: string, input: unknown): Promise<unknown>; /** The ids of the actions that are here. */ here(): Promise<ReadonlySet<string>> }
export interface BriefSources {
  stored: readonly Stored[];
  now: number;
  team: boolean;
  me: readonly string[];
  /** What people answered, and what was talked about; undefined when it can't be read here. */
  said?: readonly Said[] | undefined;
  talk?: { talk: Talk; left: LeftReader } | undefined;
}

/** What the last time that left something decided and left to do. */
function lastLeft(found: FoundEvent, { stored, talk: t }: BriefSources): MeetingBrief["lastTime"] {
  if (!t || found.s.private) return undefined;
  const events = new Map(stored.filter((s) => !s.private).map((s) => [s.id, s.value]));
  const [last] = earlierTimes({ ...t, events, meeting: { event: found.s.id, start: found.at.value.start } });
  if (!last) return undefined;
  const some = <T>(list: readonly T[], words: (x: T) => string) => list.slice(0, POINTS_MOST).map((x) => line(words(x), 300)).filter(Boolean);
  return {
    day: last.day, decided: some(last.decided, (d) => (d.about ? `${d.about}: ${d.text}` : d.text)),
    steps: some(last.steps.filter((s) => !s.done), (s) => `${s.text} (${s.who.name}${s.due ? `, by ${dueSaid(s.due)}` : ""}${s.task?.state === "made" ? ", on the Board" : ""})`),
    notReached: some(last.open, (p) => p.text),
  };
}

export async function gatherBrief(client: BriefClient, found: FoundEvent, src: BriefSources): Promise<MeetingBrief> {
  const { s, at, key } = found, { now, me, team } = src, e = at.value, over = e.end <= now, missing: string[] = [];
  const all = peopleOn(e, s.private, me), on = all.slice(0, PEOPLE_MOST);
  if (all.length > on.length) missing.push(`${all.length} people are on this meeting; only the first ${on.length} were looked up.`);
  const here = await client.here().catch((): ReadonlySet<string> => new Set());
  const ask = async (action: string, input: unknown, sorry: string): Promise<unknown> => {
    try { return await client.invoke(action, input); } catch { if (!missing.includes(sorry)) missing.push(sorry); return null; }
  };
  const names = on.map((p) => foldName(p.name));

  const board = async (): Promise<{ people: BriefPerson[]; yours?: BriefTask[] }> => {
    const plain = on.map((p): BriefPerson => ({ id: p.id, name: line(p.name, NAME_MAX) }));
    const sorry = "The Board could not be read, so open tasks are missing.";
    if (!here.has(BOARD_TASKS)) return { people: plain };
    if (!team) {
      // A personal board has nobody to give a task to: a task says whose it is in its title, and a name that two of them have says neither.
      const single = on.filter((_, i) => names.filter((n) => n === names[i]).length === 1).map((p) => p.name.trim());
      const rows = single.length ? ownBoardRows(await ask(BOARD_TASKS, { limit: 500 }, sorry), single, now) : [];
      return { people: plain.map((p, i) => {
        const mine = rows.filter((r) => single.includes(r.who) && foldName(r.who) === names[i]);
        return mine.length ? { ...p, tasks: mine.slice(0, TASKS_MOST).map((r) => ({ id: r.id.replace(/^board:/, ""), title: r.words })), ...(mine.length > TASKS_MOST ? { moreTasks: mine.length - TASKS_MOST } : {}) } : p;
      }) };
    }
    const there = here.has(BOARD_PEOPLE) ? boardPeople(await ask(BOARD_PEOPLE, {}, sorry)) : null;
    const yours = ask(BOARD_TASKS, { assignee: "me", limit: 100 }, sorry).then((out) => openTasks(out).filter((t) => t.due && t.due <= at.day).slice(0, TASKS_MOST).map(taskOf));
    const people = await Promise.all(on.map(async (p, i): Promise<BriefPerson> => {
      const base = plain[i] as BriefPerson, who = there ? whoIs(p, there) : null;
      if (!who) return base;
      if ("could" in who) {
        if (who.could.length) missing.push(`${quoted(base.name)} was only typed, and ${who.could.length === 1 ? `it may be ${who.could[0]?.name}` : `${who.could.length} people here have that name`}. Ask which one is meant before giving them anything.`);
        return who.could.length ? { ...base, couldBe: who.could.slice(0, 5).map(known) } : base;
      }
      const open = openTasks(await ask(BOARD_TASKS, { assignee: `user:${who.is.id}`, limit: 100 }, sorry));
      const twin = there?.some((x) => x.id !== who.is.id && foldName(x.name) === foldName(who.is.name));
      return {
        ...base, ...(who.is.email && twin ? { email: who.is.email } : {}), ...(twin ? { sameName: true as const } : {}),
        ...(open.length ? { tasks: open.slice(0, TASKS_MOST).map(taskOf) } : {}), ...(open.length > TASKS_MOST ? { moreTasks: open.length - TASKS_MOST } : {}),
      };
    }));
    const own = await yours;
    return { people, ...(own.length ? { yours: own } : {}) };
  };

  const notes = async (): Promise<MeetingBrief["notes"]> => {
    const sorry = "Your notes could not be read.";
    const read = async (noteId: string | undefined, most: number, more: Partial<BriefNote> = {}): Promise<BriefNote | undefined> => {
      if (!noteId || !here.has(GET_NOTE)) return undefined;
      const note = rec(rec(await ask(GET_NOTE, { id: noteId }, sorry))?.note), text = typeof note?.text === "string" ? note.text.trim() : "";
      return note ? { noteId, title: line(note.title, 120) || line(text.split("\n")[0], 120) || "A note", ...more, text: text.slice(0, most), ...(text.length > most ? { cut: true as const } : {}) } : undefined;
    };
    const known = here.has(FIND_NOTES) ? readFound(await ask(FIND_NOTES, { key, ...(at.repeating ? { series: key.replace(/@.*$/, "") } : {}), before: e.start }, sorry)) : null;
    const [mine, last] = await Promise.all([
      read(known?.note?.noteId, over ? TEXT_OVER : TEXT_NEXT),
      over ? undefined : read(known?.last?.noteId, TEXT_NEXT, known?.last ? { day: known.last.day } : {}),
    ]);
    const out = { ...(mine ? { this: mine } : {}), ...(last ? { last } : {}) };
    // Getting ready only: what else the person wrote that names the meeting, or somebody on it. A name two of them have says neither.
    if (over || !here.has(FIND_IN_NOTES)) return out;
    const title = line(e.title, 120), had = new Set([known?.note?.noteId, known?.last?.noteId]);
    const whole = on.filter((_, i) => names[i]?.includes(" ") && names.filter((n) => n === names[i]).length === 1).slice(0, 6).map((p) => line(p.name, NAME_MAX));
    const asks = [...(foldName(title).length > 3 ? [title] : []), ...whole];
    const hits = await Promise.all(asks.map(async (about) => ({ about, out: await ask(FIND_IN_NOTES, { query: about, limit: 4 }, sorry) })));
    const mentions = hits.flatMap(({ about, out: o }): BriefNote[] => {
      const list = rec(o)?.notes, want = foldName(about);
      return (Array.isArray(list) ? list : []).flatMap((x): BriefNote[] => {
        const n = rec(x), noteId = typeof n?.id === "string" ? n.id : "", text = typeof n?.text === "string" ? n.text : "";
        // Every word somewhere in a note is not the name: only the name itself counts.
        const at_ = text.split("\n").find((l) => foldName(l).includes(want));
        if (!noteId || had.has(noteId) || !at_) return [];
        had.add(noteId);
        return [{ noteId, title: line(n?.title, 120) || line(text.split("\n")[0], 120) || "A note", about, line: line(at_.replace(/^[\s#>*+-]+/, "")) }];
      });
    }).slice(0, MENTIONS_MOST);
    return { ...out, ...(mentions.length ? { mentions } : {}) };
  };

  const [{ people, yours }, found_] = await Promise.all([board(), notes()]);
  const turnout = src.said && !s.private ? turnoutOf({ event: s.value, day: at.day, start: e.start, said: src.said, me: null }) : null;
  const answered = people.map((p): BriefPerson => {
    const a = turnout?.people.find((x) => x.person.id === p.id);
    const twin = names.filter((n) => n === foldName(p.name)).length > 1;
    const answer = a && ({ yes: "coming", maybe: "maybe", no: "cannot" } as const)[(a.changed ? null : a.answer) as "yes"];
    return { ...p, ...(twin ? { sameName: true as const } : {}), ...(a ? { answer: answer ?? "noAnswer" as const } : {}) };
  });
  if (answered.some((p) => p.sameName)) missing.push("Two people here share a name. Say which one is meant, by email where there is one, and never guess.");
  const agenda = linesOf(e.notes), points = src.talk && !s.private ? src.talk.talk.of(s.id, at.day).filter((p) => !p.done).slice(0, POINTS_MOST).map((p) => line(p.text)) : [];
  const lastTime = lastLeft(found, src);
  return {
    id: key, title: line(e.title, 120) || "An event", when: whenWords(e.start, e.end), start: localStamp(e.start), end: localStamp(e.end), over,
    people: answered, ...(agenda ? { agenda } : {}), ...(isJoinLink(e.link) ? { link: e.link } : {}), ...(points.length ? { points } : {}), ...(lastTime ? { lastTime } : {}),
    notes: found_, ...(yours ? { yourTasks: yours } : {}), missing, ...(s.private ? { private: true as const } : {}),
    untrusted: { source: "your schedule, notes and Board", notice: UNTRUSTED_NOTICE.replace("Event titles and notes were", "Titles, notes and tasks may have been") },
  };
}

/** The text of the meeting's own notes, to look for the words a step comes from; null when there are none or they can't be read. */
export async function notesTextOf(client: BriefClient, found: FoundEvent): Promise<string | null> {
  try {
    const here = await client.here();
    if (!here.has(FIND_NOTES) || !here.has(GET_NOTE)) return null;
    const known = readFound(await client.invoke(FIND_NOTES, { key: found.key, before: found.at.value.start }));
    const text = known?.note && rec(rec(await client.invoke(GET_NOTE, { id: known.note.noteId }))?.note)?.text;
    return typeof text === "string" ? text : null;
  } catch { return null; }
}
