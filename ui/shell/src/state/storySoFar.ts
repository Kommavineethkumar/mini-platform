// A workspace's or project's story so far, for someone who joins halfway (docs/design/project-starters.md, "The story so far"): from what
// Board, the Portal, Notes, Schedule and the team shelf keep, to weeks with what happened in them and what is next. Pure. Every value
// was written by a teammate, so what does not read right is left out and titles are drawn as text. storySoFarStore.ts does the reading.
import { titleOf } from "../../../../apps/notes/src/core";
import { eventProblem, expandEvents, type ScheduleEvent } from "../../../../apps/schedule/src/model";
import { parseBoard } from "./newHere";
import { STARTER_APPS } from "./starterApps";
import { dayFromKey, dayKey } from "./starterSets";

const DAY = 864e5;
/** What is next looks this far ahead, apart from milestones, which are always said. */
export const AHEAD_MS = 21 * DAY;
/** Nothing older than this is told: about a year. */
export const BACK_WEEKS = 52;
const TITLE = 160, BODY = 600, NEXT_MAX = 6;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const list = (v: unknown, key: string): Record<string, unknown>[] => { const l = isObj(v) ? v[key] : null; return Array.isArray(l) ? l.filter(isObj) : []; };
const oneLine = (v: unknown, max: number): string => (typeof v === "string" ? [...v.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim()].slice(0, max).join("").trim() : "");
const time = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);

export interface Entry { id: string; value: unknown; /** The account that wrote it last, by the Portal's word. */ by: string; at: number }
export interface Kept { app: string; key: string; view?: string; title: string; at: number; by: string }
export interface Sources {
  board: unknown; /** The Portal's milestones and project updates, as it answers them. */ milestones: unknown; updates: unknown;
  notes: readonly Entry[]; events: readonly Entry[]; shelf: readonly Kept[];
  started: { name: string; by: string; at: number } | null;
  /** People's names by account id. */ names: ReadonlyMap<string, string>;
}

export type Kind = "task" | "note" | "meeting" | "milestone" | "kept" | "update" | "start";
/** Where a row goes: an app's own item. A row without one is only read. */
export interface Goes { app: string; key: string; view?: string }
export interface Moment { key: string; kind: Kind; at: number; title: string; sub: string; goes?: Goes }
export interface Week { /** Its Monday. */ start: number; name: string; /** "3 tasks finished, 1 note written". */ said: string; moments: Moment[] }
export interface Next { key: string; kind: "task" | "meeting" | "milestone"; day: string; title: string; sub: string; late: boolean; goes?: Goes }
export interface Stands { title: string; body: string; health: Health | null; by: string; at: number }
export type Health = "on_track" | "at_risk" | "off_track";
export const HEALTH_WORDS: Record<Health, string> = { on_track: "On track", at_risk: "At risk", off_track: "Off track" };
export interface Story { stands: Stands | null; done: number; open: number; next: Next[]; /** How many more there are of what is next. */ moreNext: number; weeks: Week[] }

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
  milestone: ["milestone", "milestones", "closed"], task: ["task", "tasks", "finished"], note: ["note", "notes", "written"], meeting: ["event", "events", "on the calendar"],
  kept: ["thing", "things", "put on the shelf"], update: ["update", "updates", "posted"], start: ["", "", ""],
};
const ORDER: Kind[] = ["milestone", "task", "note", "meeting", "update", "kept"];
/** What a week comes to, in words: its two or three biggest parts. */
export function weekSaid(moments: readonly Moment[]): string {
  const n = (k: Kind) => moments.filter((m) => m.kind === k).length;
  return ORDER.filter((k) => n(k)).slice(0, 3).map((k) => `${n(k)} ${SAID[k][n(k) === 1 ? 0 : 1]} ${SAID[k][2]}`).join(", ");
}

const names = (all: readonly string[]): string => (all.length < 3 ? all.join(" and ") : `${all[0]} and ${all.length - 1} others`);
const clock = (t: number): string => new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/** Everything that can be told, the newest week first and in it the newest first. */
export function storyOf(s: Sources, now: number): Story {
  const board = parseBoard(s.board), said = new Map(list(s.board, "tasks").map((t) => [t.id, t] as const)), moments: Moment[] = [], next: Next[] = [];
  const who = (id: unknown): string => (typeof id === "string" ? oneLine(s.names.get(id), 60) : ""), day = (at: number) => dayWords(new Date(at), now);
  const add = (m: Moment) => { if (m.at <= now) moments.push(m); };
  const today = dayKey(now), ahead = dayKey(now + AHEAD_MS);

  // A board keeps no list of when each task was finished: a finished one stands where it was last changed, and says so.
  let done = 0;
  for (const t of board.tasks) {
    const raw = said.get(t.id), title = oneLine(t.title, TITLE), has = oneLine(raw?.assigneeLabel, 60) || (t.assignee?.startsWith("user:") ? who(t.assignee.slice(5)) : ""), goes = { app: STARTER_APPS.task.id, key: t.id };
    if (!title) continue;
    if (t.column === board.done) {
      done++;
      const at = time(raw?.updatedAt);
      if (at) add({ key: `task:${t.id}`, kind: "task", at, title, sub: `${has ? `${has}, finished` : "Finished"}, last changed ${lower(day(at))}`, goes });
    } else if (t.due && dayFromKey(t.due) && t.due <= ahead) next.push({ key: `task:${t.id}`, kind: "task", day: t.due, title, sub: has || "Nobody has this yet", late: t.due < today, goes });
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

  const events = s.events.flatMap((e) => (eventProblem(e.value) === null ? [{ id: e.id, value: e.value as ScheduleEvent, private: false, readOnly: true }] : []));
  const with_ = (e: ScheduleEvent) => names([...new Set([e.host, ...e.attendees].map((p) => oneLine(p.name, 60)).filter(Boolean))]);
  const past = new Map<string, { id: string; value: ScheduleEvent; at: number; times: number }>();
  for (const o of expandEvents(events, { start: weekOf(now) - (BACK_WEEKS - 1) * 7 * DAY, end: now })) {
    if (o.value.end > now) continue;
    // A series is one row in a week, not one for each day of it.
    const key = `${o.eventId}@${weekOf(o.value.start)}`, was = past.get(key);
    past.set(key, { id: o.eventId, value: o.value, at: Math.max(o.value.start, was?.at ?? 0), times: (was?.times ?? 0) + 1 });
  }
  for (const [key, p] of past) add({ key: `event:${key}`, kind: "meeting", at: p.at, title: oneLine(p.value.title, TITLE) || "Untitled event", sub: [p.times > 1 ? `${p.times} times` : day(p.at), with_(p.value)].filter(Boolean).join(", "), goes: { app: STARTER_APPS.event.id, key: p.id } });
  const coming = new Set<string>();
  for (const o of expandEvents(events, { start: now, end: now + AHEAD_MS }).sort((a, b) => a.value.start - b.value.start)) {
    if (coming.has(o.eventId)) continue;
    coming.add(o.eventId);
    next.push({ key: `event:${o.eventId}`, kind: "meeting", day: dayKey(o.value.start), title: oneLine(o.value.title, TITLE) || "Untitled event", sub: [o.value.start <= now ? "On now" : clock(o.value.start), with_(o.value)].filter(Boolean).join(", "), late: false, goes: { app: STARTER_APPS.event.id, key: o.eventId } });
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
