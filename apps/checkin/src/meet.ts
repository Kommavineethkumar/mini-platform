// "Talk about it in a meeting": a blocker that needs more than an answer is brought to a meeting the team already has. Pure:
// useOpenBlockers.ts keeps the room, MeetPick.tsx is the choice, and BlockerList.tsx says where it will be talked about.
//
// What this app keeps is the word of the person who brought the blocker: which meeting, and when. It is copied as it was then and
// does not follow a meeting that moves. The words (`toRaise`) go on that meeting's own list, "What to talk about", with the same
// press (`POINT_ADD`), and off it again when the person takes it back. Where Schedule has no such action, or it was refused, they are
// opened with the meeting instead, and stand in its field until the person adds them.
//
// Two kinds of entry in the room of open blockers (openBlockers.ts). "meet": one for each blocker and person who brought it, over
// for everybody once the meeting is. "still": one for each blocker, from whoever wrote it, that it is still in the way after the
// meetings that ended by then. It counts only from them, as "cleared" does. A check-in after the meeting that lists it says the same.
//
// The room is read by everybody in the project, so a meeting may be named only when they can all see it in Schedule too: one on the
// project's shared schedule, never one that Schedule gives as busy or marks as private (`readMeetings`).
import { localDay } from "./days";
import { shortText, wayKey, when, type OpenBlocker, type RoomEntry } from "./openBlockers";
import { listNames, type Person } from "./round";

export const SCHEDULE = "dev.mini.schedule", LIST_EVENTS = "schedule.events.list.v1", POINT_ADD = "schedule.meeting.point.add.v1", POINT_UNDO = "schedule.meeting.point.undo.v1";
const DAY = 86_400_000, WORDS_MAX = 400, ID_MAX = 200, NAME_MAX = 80, TITLE_MAX = 120;
/** How far ahead a meeting is looked for, and how many are offered. */
export const AHEAD_DAYS = 27, MOST = 5;

/** `event` and `day`: what opens it in Schedule. `title`, `start` and `end`: as they were when it was picked. */
export interface Meeting { event: string; day: string; title: string; start: number; end: number }
/** The line on the meeting's own list. `added`: this put it there, so taking it back takes the line off too. */
export interface OnList { id: string; version?: number; added?: true }
/** `point`: it is on the meeting's list. Versions before 0.26 leave it out. */
export interface MeetValue extends Meeting { kind: "meet"; who: string; words: string; name: string; point?: OnList }
/** `until`: the end of the last meeting this was said after. */
export interface StillValue { kind: "still"; who: string; words: string; name: string; until: number }

const text = (v: unknown, max: number, min = 1): v is string => typeof v === "string" && v.trim().length >= min && v.length <= max;
const isTime = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && Math.abs(v) < 8.64e15;
const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
export const meetId = (key: string, by: string): string => `m:${key}~${by}`;
export const stillId = (key: string): string => `n:${key}`;

/** Why a value cannot be kept, or null. What does not fit is refused on the way out and left out on the way in. */
export function meetProblem(id: string, value: unknown): string | null {
  const v = value as Partial<Record<string, unknown>> | null;
  if (!v || typeof v !== "object" || !text(v.who, ID_MAX) || !text(v.words, WORDS_MAX) || !text(v.name, NAME_MAX, 0)) return "not about a blocker";
  const key = wayKey(v.who, v.words);
  if (v.kind === "still") return id === stillId(key) && isTime(v.until) ? null : "not this blocker’s entry";
  if (v.kind !== "meet" || !id.startsWith(meetId(key, "")) || id === meetId(key, "")) return "not this blocker’s entry";
  return text(v.event, ID_MAX) && isDay(v.day) && text(v.title, TITLE_MAX) && isTime(v.start) && isTime(v.end) && v.start < v.end && v.end - v.start < DAY ? null : "not a meeting";
}

// ------------------------------------------------------------------ where it will be talked about

/** `by`: who brought it there. */
export interface Brought extends Meeting { by: Person; mine: boolean; /** It is on that meeting's list already. */ point?: OnList }
export interface Where {
  /** Still ahead or on now, the first one first. */
  ahead: Brought[];
  /** The last one that is over, until its writer says what came of it. Only while no other is ahead. */
  over?: Brought;
}

/** Where a blocker will be talked about, and whether to ask its writer what came of it. */
export function whereOf(b: OpenBlocker, entries: readonly RoomEntry[], me: string, nameOf: (id: string) => string | undefined, now: number): Where {
  const all = entries.flatMap((e): Brought[] => {
    const v = e.value;
    if (v.kind !== "meet" || e.id !== meetId(b.key, e.by) || when(e) < b.from) return [];
    return [{ event: v.event, day: v.day, title: v.title, start: v.start, end: v.end, by: { id: e.by, name: nameOf(e.by) || v.name || "Someone" }, mine: e.by === me, ...(readPoint(v.point) ? { point: readPoint(v.point) } : {}) }];
  }).sort((x, y) => x.start - y.start || x.by.id.localeCompare(y.by.id));
  const ahead = all.filter(m => m.end > now).filter((m, i, list) => m.mine || !list.some((o, j) => o.event === m.event && o.day === m.day && (o.mine || j < i)));
  const still = entries.find(e => e.id === stillId(b.key) && e.by === b.who)?.value, said = Math.max(b.told, still?.kind === "still" ? still.until : -Infinity);
  const over = ahead.length ? undefined : all.filter(m => m.end > said).sort((x, y) => y.end - x.end)[0];
  return { ahead, ...(over ? { over } : {}) };
}

/** When what whereOf() says changes by itself: the next start or end. */
export const nextTurn = (list: readonly Where[], now: number): number => Math.min(...list.flatMap(w => w.ahead.flatMap(m => [m.start, m.end])).filter(t => t > now));

// ------------------------------------------------------------------ the meetings to choose from

/** `on`: who of those asked about is on it. */
export interface Choice extends Meeting { on: string[] }

const line = (v: unknown, max: number): string => { const t = typeof v === "string" ? v.replace(/[\p{Cc}\s]+/gu, " ").trim() : ""; return t.length > max ? `${t.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…` : t; };
/** Local wall time as Schedule writes it, `YYYY-MM-DDTHH:mm`. */
function wallTime(v: unknown): number | null {
  const m = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v) : null;
  if (!m) return null;
  const [y = 0, mo = 1, d = 1, h = 0, min = 0] = m.slice(1).map(Number), at = new Date(y, mo - 1, d, h, min).getTime();
  return Number.isFinite(at) ? at : null;
}

/**
 * The meetings in Schedule's answer about one person that everybody here can see, or null when it is no answer about them. Left
 * out: what only the reader can see, whatever they let Schedule tell, what nobody else is asked to, and what takes whole days.
 */
export function readMeetings(out: unknown, now: number): Meeting[] | null {
  const answer = out && typeof out === "object" ? out as Record<string, unknown> : null;
  if (!answer || !Array.isArray(answer.events) || typeof answer.problem === "string" || answer.own !== true) return null;
  return answer.events.flatMap((x): Meeting[] => {
    const e = (x && typeof x === "object" ? x : {}) as Record<string, unknown>, title = line(e.title, TITLE_MAX), start = wallTime(e.start), end = wallTime(e.end);
    if (("busy" in e && e.busy !== false) || ("private" in e && e.private !== false) || !text(e.id, ID_MAX) || !isDay(e.day) || !title || !Array.isArray(e.people) || !e.people.length) return [];
    return start === null || end === null || end <= Math.max(start, now) || end - start >= DAY ? [] : [{ event: e.id, day: e.day, title, start, end }];
  });
}
/** The next few, each once with everybody asked about who is on it, and a repeating one with its next time only. */
export function choices(lists: readonly { id: string; meetings: readonly Meeting[] }[]): Choice[] {
  const by = new Map<string, Choice>();
  for (const { id, m } of lists.flatMap(l => l.meetings.map(m => ({ id: l.id, m }))).sort((a, b) => a.m.start - b.m.start)) {
    const had = by.get(m.event);
    if (!had) by.set(m.event, { ...m, on: [id] });
    else if (had.day === m.day && !had.on.includes(id)) had.on.push(id);
  }
  return [...by.values()].slice(0, MOST);
}

/** The line as Schedule or the room says it; undefined when it is not one. */
export function readPoint(v: unknown): OnList | undefined {
  const { id, version, added } = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return text(id, ID_MAX) ? { id, ...(isTime(version) ? { version } : {}), ...(added === true ? { added } : {}) } : undefined;
}

// ------------------------------------------------------------------ in words

/** "today 10:00", "tomorrow 10:00", "Thursday 10:00", then "Thu 8 Jan, 10:00", and "on now". */
export function whenWords(m: Pick<Meeting, "start">, now: number): string {
  if (m.start <= now) return "on now";
  const at = new Date(m.start), away = localDay(m.start) - localDay(now);
  const clock = at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }).replace(/\s+/g, " ");
  const day = away === 0 ? "today" : away === 1 ? "tomorrow" : at.toLocaleDateString(undefined, away < 7 ? { weekday: "long" } : { weekday: "short", day: "numeric", month: "short" });
  return `${day}${away < 7 ? "" : ","} ${clock}`;
}
export const whereWords = (m: Pick<Meeting, "title" | "start">, now: number): string => `${m.title}, ${whenWords(m, now)}`;
/** "with you and Ben": who of the people it is about is on it. */
export const withWords = (c: Choice, me: string, nameOf: (id: string) => string | undefined): string =>
  `with ${listNames([...c.on.filter(id => id === me).map(() => "you"), ...c.on.filter(id => id !== me).map(id => nameOf(id) || "a teammate")])}`;

/** The most characters one point holds in Schedule. */
const POINT_MAX = 200;
/** One line for Schedule's list. The list says who added it, so somebody else's blocker says whose it is. */
export const toRaise = (b: Pick<OpenBlocker, "mine" | "name" | "text">): string => line(b.mine ? b.text : `${b.name}: ${b.text}`, POINT_MAX);
export const quotedShort = (b: Pick<OpenBlocker, "text">): string => `“${shortText(b.text)}”`;
