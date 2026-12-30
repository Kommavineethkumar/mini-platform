// A workspace's or project's story so far, for someone who joins halfway (docs/design/project-starters.md, "The story so far"): from what
// Board, the Portal, Notes, Schedule, Creative and the team shelf keep, to weeks with what happened in them and what is next. Pure. Every value
// was written by a teammate, so what does not read right is left out and titles are drawn as text. storySoFarStore.ts does the reading.
import { titleOf } from "../../../../apps/notes/src/core";
import { eventsHere } from "../../../../apps/schedule/src/daysHere";
import { expandEvents, type Occurrence, type ScheduleEvent } from "../../../../apps/schedule/src/model";
import { isWholeDays } from "../../../../apps/schedule/src/wholeDays";
import { CREATIVE_APP, sessionId } from "../../../../apps/schedule/src/sessionId";
import { begun, parseBoard } from "./newHere";
import { STARTER_APPS } from "./starterApps";
import { dayFromKey, dayKey } from "./starterSets";
import { oneLine } from "@mini/types/oneLine";

const DAY = 864e5;
/** What is next looks this far ahead, apart from milestones, which are always said. */
export const AHEAD_MS = 21 * DAY;
/** Nothing older than this is told: about a year. */
export const BACK_WEEKS = 52;
const TITLE = 160, BODY = 600, NEXT_MAX = 6, UNDER_MAX = 5;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const list = (v: unknown, key: string): Record<string, unknown>[] => { const l = isObj(v) ? v[key] : null; return Array.isArray(l) ? l.filter(isObj) : []; };
const time = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);

export interface Entry { id: string; value: unknown; /** The account that wrote it last, by the Portal's word. */ by: string; at: number }
export interface Kept { app: string; key: string; view?: string; title: string; at: number; by: string }
export interface Sources {
  board: unknown; /** The Portal's milestones and project updates, as it answers them. */ milestones: unknown; updates: unknown;
  notes: readonly Entry[]; events: readonly Entry[]; /** Creative's list of sessions; empty when Creative is not here. */ sessions: readonly Entry[]; shelf: readonly Kept[];
  started: { name: string; by: string; at: number } | null;
  /** People's names by account id. */ names: ReadonlyMap<string, string>;
}

export type Kind = "task" | "note" | "meeting" | "session" | "milestone" | "kept" | "update" | "start";
/** Where a row goes: an app's own item. A row without one is only read. */
export interface Goes { app: string; key: string; view?: string }
export interface Moment { key: string; kind: Kind; at: number; title: string; sub: string; goes?: Goes }
export interface Week { /** Its Monday. */ start: number; name: string; /** "3 tasks finished, 1 note written". */ said: string; moments: Moment[] }
export interface Next { key: string; kind: "task" | "meeting" | "milestone"; day: string; title: string; sub: string; late: boolean; goes?: Goes }
export interface Stands { title: string; body: string; health: Health | null; by: string; at: number }
export type Health = "on_track" | "at_risk" | "off_track";
export const HEALTH_WORDS: Record<Health, string> = { on_track: "On track", at_risk: "At risk", off_track: "Off track" };
export interface Story { stands: Stands | null; done: number; open: number; /** Begun and not finished, what was touched last first. */ under: Next[]; moreUnder: number; next: Next[]; /** How many more there are of what is next. */ moreNext: number; weeks: Week[] }

// ------------------------------------------------------------------ days

const midnight = (t: number): Date => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); };
/** The Monday of a day's week. */
export function weekOf(t: number): number { const d = midnight(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)).getTime(); }
/** Whole days between two days, whatever the clocks did in between. */
const daysFrom = (a: Date, b: Date): number => Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / DAY);
const sameYear = (a: Date, now: number): boolean => a.getFullYear() === new Date(now).getFullYear();
export function dayWords(d: Date, now: number): string {
  const n = daysFrom(new Date(now), d);
  if (n === 0) return "Today";
  if (n === 1) return "Tomorrow";
  if (n === -1) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", ...(sameYear(d, now) ? {} : { year: "numeric" }) });
}
export function weekName(start: number, now: number): string {
  const weeks = Math.round(daysFrom(new Date(start), new Date(weekOf(now))) / 7), d = new Date(start);
  return weeks <= 0 ? "This week" : weeks === 1 ? "Last week" : `Week of ${d.toLocaleDateString(undefined, { day: "numeric", month: "long", ...(sameYear(d, now) ? {} : { year: "numeric" }) })}`;
}

// ------------------------------------------------------------------ what happened

const SAID: Record<Kind, [string, string, string]> = {
  milestone: ["milestone", "milestones", "closed"], task: ["task", "tasks", "finished"], note: ["note", "notes", "written"], meeting: ["event", "events", "on the calendar"], session: ["session", "sessions", "in Creative"],
  kept: ["thing", "things", "put on the shelf"], update: ["update", "updates", "posted"], start: ["", "", ""],
};
const ORDER: Kind[] = ["milestone", "task", "note", "meeting", "session", "update", "kept"];
/** What a week comes to, in words: its two or three biggest parts. */
export function weekSaid(moments: readonly Moment[]): string {
  const n = (k: Kind) => moments.filter((m) => m.kind === k).length;
  return ORDER.filter((k) => n(k)).slice(0, 3).map((k) => `${n(k)} ${SAID[k][n(k) === 1 ? 0 : 1]} ${SAID[k][2]}`).join(", ");
}

const names = (all: readonly string[]): string => (all.length < 3 ? all.join(" and ") : `${all[0]} and ${all.length - 1} others`);
const clock = (t: number): string => new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

// ------------------------------------------------------------------ Creative's sessions

/** What a listed session is, by Creative's own rules (`SESSION_ID`, `sessionProblem` and `KIND_LABEL` in apps/creative/src/model.ts). Said again
 *  here because that file brings the whole app with it; storySoFar.test.ts holds the two together. */
const SESSION_ID = /^[a-z0-9][a-z0-9._-]{0,60}$/;
const SESSION_KINDS: ReadonlyMap<unknown, string> = new Map([["meeting", "Meeting"], ["brainstorm", "Brainstorm"], ["build", "Build session"], ["review", "Review"]]);
const isTime = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const isText = (v: unknown, max: number): v is string => typeof v === "string" && v.trim() !== "" && v.length <= max;
const isPerson = (v: unknown): boolean => isObj(v) && isText(v.id, 256) && isText(v.name, 120);
const isCount = (v: unknown, max: number): v is number => isTime(v) && v <= max;
/** The credit line of a session made from another one: not told, but Creative lists no session whose line it cannot read. */
const isCredit = (v: unknown): boolean => isObj(v) && typeof v.session === "string" && SESSION_ID.test(v.session) && isText(v.title, 120) && SESSION_KINDS.has(v.kind)
  && Array.isArray(v.makers) && v.makers.length <= 8 && v.makers.every(isPerson) && isCount(v.people, 10_000) && v.people >= v.makers.length && isCount(v.cards, 400);
export interface Session { id: string; title: string; kind: string; at: number; starts?: number; ends?: number }
/** A session as it is listed, with only what the story says of it; null for what does not read right. */
export function sessionOf({ id, value: v }: Pick<Entry, "id" | "value">): Session | null {
  if (!SESSION_ID.test(id) || !isObj(v) || !isText(v.title, 120) || !isTime(v.at)) return null;
  const kind = SESSION_KINDS.get(v.kind);
  if (!kind || !isPerson(v.by) || (v.from !== undefined && !isCredit(v.from))) return null;
  const told = { id, title: oneLine(v.title, TITLE), kind, at: v.at };
  if (!told.title) return null;
  if (v.starts === undefined && v.ends === undefined) return told;
  return isTime(v.starts) && isTime(v.ends) && v.ends > v.starts ? { ...told, at: v.starts, starts: v.starts, ends: v.ends } : null;
}
/** "Brainstorm: Pricing ideas". A title that starts with its kind, as the ones Creative gives do, does not say it twice. */
const sessionTitle = ({ kind, title }: Session): string => (new RegExp(`^${kind}(?![\\p{L}\\p{N}])`, "iu").test(title) ? title : `${kind}: ${title}`);

/**
 * The session of each time an event took place, by Schedule's rule for its id. Only a sure match counts: the session starts on that day,
 * and no other event could have the same id. A series has the day in the id, by the clock it keeps or that of whoever opened it, which
 * can be a day off here.
 */
function sessionsOfEvents(times: readonly Occurrence[], sessions: ReadonlyMap<string, Session>): ReadonlyMap<string, string> {
  const mine = new Map<string, string>(), claims = new Map<string, number>();
  if (sessions.size) for (const o of times) {
    const d = new Date(o.value.start), ids = [0, -1, 1].map((n) => sessionId(o.eventId, o.repeating, new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12).getTime()));
    const id = ids.find((x) => { const at = sessions.get(x)?.starts; return at !== undefined && dayKey(at) === dayKey(o.value.start); });
    if (id) { mine.set(o.id, id); claims.set(id, (claims.get(id) ?? 0) + 1); }
  }
  return new Map([...mine].filter(([, id]) => claims.get(id) === 1));
}

// ------------------------------------------------------------------ the story

/** Everything that can be told, the newest week first and in it the newest first. */
export function storyOf(s: Sources, now: number): Story {
  const board = parseBoard(s.board), said = new Map(list(s.board, "tasks").map((t) => [t.id, t] as const)), moments: Moment[] = [], next: Next[] = [], under: (Next & { at: number })[] = [];
  const columns = new Map(list(isObj(s.board) ? s.board.board : null, "columns").map((c) => [c.id, oneLine(c.name, 60)] as const));
  const who = (id: unknown): string => (typeof id === "string" ? oneLine(s.names.get(id), 60) : ""), day = (at: number) => dayWords(new Date(at), now);
  const add = (m: Moment) => { if (m.at <= now) moments.push(m); };
  const today = dayKey(now), ahead = dayKey(now + AHEAD_MS);

  // A board keeps no list of when each task was finished: a finished one stands where it was last changed, and says so.
  let done = 0;
  for (const t of board.tasks) {
    const raw = said.get(t.id), title = oneLine(t.title, TITLE), has = oneLine(raw?.assigneeLabel, 60) || (t.assignee?.startsWith("user:") ? who(t.assignee.slice(5)) : ""), goes = { app: STARTER_APPS.task.id, key: `task:${t.id}` };
    if (!title) continue;
    if (t.column === board.done) {
      done++;
      const at = time(raw?.updatedAt);
      if (at) add({ key: `task:${t.id}`, kind: "task", at, title, sub: `${has ? `${has}, finished` : "Finished"}, last changed ${lower(day(at))}`, goes });
    } else if (begun(board, t)) under.push({ key: `task:${t.id}`, kind: "task", day: t.due && dayFromKey(t.due) ? t.due : "", title, sub: [has || "Nobody has this", columns.get(t.column)].filter(Boolean).join(", "), late: !!t.due && t.due < today, goes, at: time(raw?.updatedAt) ?? 0 });
    // What is under way is said there, with its day.
    else if (t.due && dayFromKey(t.due) && t.due <= ahead) next.push({ key: `task:${t.id}`, kind: "task", day: t.due, title, sub: has || "Nobody has this yet", late: t.due < today, goes });
  }

  for (const m of list(s.milestones, "milestones")) {
    const title = oneLine(m.title, TITLE), due = typeof m.dueDate === "string" && dayFromKey(m.dueDate) ? m.dueDate : null;
    if (!title || typeof m.id !== "string") continue;
    const total = typeof m.totalTasks === "number" ? m.totalTasks : 0, ready = typeof m.doneTasks === "number" ? m.doneTasks : 0, at = time(m.updatedAt);
    if (m.status === "closed") { if (at) add({ key: `milestone:${m.id}`, kind: "milestone", at, title, sub: `Milestone, closed, last changed ${lower(day(at))}` }); }
    else if (due) next.push({ key: `milestone:${m.id}`, kind: "milestone", day: due, title, sub: total > 0 ? `Milestone, ${ready} of ${total} tasks finished` : "Milestone", late: due < today });
  }

  const onShelf = new Set(s.shelf.map((k) => `${k.app} ${k.key}`));
  const told = new Set<string>();
  for (const { id, value: v, by } of s.notes) {
    if (!isObj(v) || typeof v.text !== "string" || !v.text.trim() || v.trashedAt !== undefined || v.kind === "notebook") continue;
    const at = time(v.createdAt), wrote = who(by);
    if (!at) continue;
    told.add(`${STARTER_APPS.note.id} ${id}`);
    add({ key: `note:${id}`, kind: "note", at, title: oneLine(titleOf(v.text), TITLE) || "Untitled",
      sub: [wrote ? `Last written by ${wrote}` : "Note", ...(onShelf.has(`${STARTER_APPS.note.id} ${id}`) ? ["on the team shelf"] : [])].join(", "), goes: { app: STARTER_APPS.note.id, key: id } });
  }

  // A planned session is told once its time is over, as an event is: until then its event is under what is next.
  const sessions = new Map(s.sessions.flatMap((e) => { const x = sessionOf(e); return x && time(x.at) && x.at <= now && (x.ends ?? 0) <= now ? [[x.id, x] as const] : []; }));
  for (const x of sessions.values()) {
    const ref = `${CREATIVE_APP} ${x.id}`;
    told.add(ref);
    add({ key: `session:${x.id}`, kind: "session", at: x.at, title: sessionTitle(x), sub: ["Session", lower(day(x.at)), ...(onShelf.has(ref) ? ["on the team shelf"] : [])].join(", "), goes: { app: CREATIVE_APP, key: x.id } });
  }

  const events = eventsHere(s.events);
  const with_ = (e: ScheduleEvent) => names([...new Set([e.host, ...e.attendees].map((p) => oneLine(p.name, 60)).filter(Boolean))]);
  const past = new Map<string, { id: string; value: ScheduleEvent; at: number; times: number }>();
  const times = expandEvents(events, { start: weekOf(now) - (BACK_WEEKS - 1) * 7 * DAY, end: now }), held = sessionsOfEvents(times, sessions);
  for (const o of times) {
    // A time that was held in Creative is told by its session, which has what came of it.
    if (o.value.end > now || held.has(o.id)) continue;
    // A series is one row in a week, not one for each day of it.
    const key = `${o.eventId}@${weekOf(o.value.start)}`, was = past.get(key);
    past.set(key, { id: o.eventId, value: o.value, at: Math.max(o.value.start, was?.at ?? 0), times: (was?.times ?? 0) + 1 });
  }
  for (const [key, p] of past) add({ key: `event:${key}`, kind: "meeting", at: p.at, title: oneLine(p.value.title, TITLE) || "Untitled event", sub: [p.times > 1 ? `${p.times} times` : day(p.at), with_(p.value)].filter(Boolean).join(", "), goes: { app: STARTER_APPS.event.id, key: p.id } });
  const coming = new Set<string>();
  for (const o of expandEvents(events, { start: now, end: now + AHEAD_MS }).sort((a, b) => a.value.start - b.value.start)) {
    if (coming.has(o.eventId)) continue;
    coming.add(o.eventId);
    next.push({ key: `event:${o.eventId}`, kind: "meeting", day: dayKey(o.value.start), title: oneLine(o.value.title, TITLE) || "Untitled event", sub: [o.value.start <= now ? "On now" : isWholeDays(o.value) ? "All day" : clock(o.value.start), with_(o.value)].filter(Boolean).join(", "), late: false, goes: { app: STARTER_APPS.event.id, key: o.eventId } });
  }

  for (const k of s.shelf) {
    const title = oneLine(k.title, TITLE);
    if (title && time(k.at) && !told.has(`${k.app} ${k.key}`)) add({ key: `kept:${k.app}:${k.key}`, kind: "kept", at: k.at, title, sub: `Put on the team shelf${k.by ? ` by ${oneLine(k.by, 60)}` : ""}`, goes: { app: k.app, key: k.key, ...(k.view ? { view: k.view } : {}) } });
  }

  const updates = list(s.updates, "updates").flatMap((u) => {
    const at = time(u.createdAt), title = oneLine(u.title, TITLE), body = typeof u.body === "string" ? [...u.body.replace(/\r\n?/g, "\n").trim()].slice(0, BODY).join("") : "";
    if (!at || at > now || (!title && !body)) return [];
    const by = isObj(u.author) ? oneLine(u.author.name, 60) : "", health = typeof u.health === "string" && u.health in HEALTH_WORDS ? (u.health as Health) : null;
    return [{ id: String(u.id ?? at), title: title || oneLine(body, TITLE), body: title ? body : "", health, by: by || "A teammate", at }];
  }).sort((a, b) => b.at - a.at);
  // The latest one is said on top, so it is not told a second time in its week.
  for (const u of updates.slice(1)) add({ key: `update:${u.id}`, kind: "update", at: u.at, title: u.title, sub: [`Update by ${u.by}`, ...(u.health ? [HEALTH_WORDS[u.health].toLowerCase()] : [])].join(", ") });

  if (s.started) add({ key: "start", kind: "start", at: s.started.at, title: `${oneLine(s.started.by, 60) || "A teammate"} started it with “${oneLine(s.started.name, 60)}”`, sub: day(s.started.at) });

  const oldest = weekOf(now) - (BACK_WEEKS - 1) * 7 * DAY, weeks = new Map<number, Moment[]>();
  for (const m of moments) { const w = weekOf(m.at); if (w >= oldest) weeks.set(w, [...(weeks.get(w) ?? []), m]); }
  next.sort((a, b) => a.day.localeCompare(b.day) || rank(a) - rank(b) || a.title.localeCompare(b.title));
  // What matters most of what is next is never cut for a longer list of tasks: the milestones stay.
  const shown = new Set([...next.filter((n) => n.kind === "milestone").slice(0, 2), ...next.filter((n) => n.kind !== "milestone"), ...next.filter((n) => n.kind === "milestone").slice(2)].slice(0, NEXT_MAX));
  const { id: _id, ...stands } = updates[0] ?? { id: "" };
  return {
    stands: updates.length ? (stands as Stands) : null, done, open: board.tasks.length - done,
    under: under.sort((a, b) => b.at - a.at).slice(0, UNDER_MAX).map(({ at: _at, ...n }) => n), moreUnder: Math.max(0, under.length - UNDER_MAX),
    next: next.filter((n) => shown.has(n)), moreNext: next.length - shown.size,
    weeks: [...weeks].sort(([a], [b]) => b - a).map(([start, ms]) => ({ start, name: weekName(start, now), said: weekSaid(ms), moments: ms.sort((a, b) => b.at - a.at || a.title.localeCompare(b.title)) })),
  };
}
const rank = (n: Next): number => (n.kind === "milestone" ? 0 : n.kind === "meeting" ? 1 : 2);
/** A day inside a sentence: "last changed yesterday", and "last changed Tue, Dec 9". */
const lower = (d: string): string => (/^(Today|Yesterday|Tomorrow)$/.test(d) ? d.toLowerCase() : d);
/** The day of something that is next, and that it has passed. */
export const nextDay = (n: Next, now: number): string => { const d = dayFromKey(n.day), words = d ? dayWords(d, now) : n.day; return n.late ? `Was due ${lower(words)}` : words; };

/** There is something to tell someone who comes now. */
export const hasPast = (s: Story): boolean => s.stands !== null || s.weeks.some((w) => w.moments.some((m) => m.kind !== "start"));
