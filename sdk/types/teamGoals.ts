// A goal of a workspace or project, as the core room `goals` holds it, and how far it is by the work it is linked to
// (docs/design/project-starters.md, "Goals"). Pure: the shell and Platform tools read and write goals with this.
//
// A goal is one entry, `goal-<id>`. It names its work by id only: tasks and milestones of the same place's board, and things on its
// team shelf. Titles and what is finished are read from there each time, by whoever looks, so a goal never says a name its reader
// cannot see, and nobody types in how far it is. It counts work, never people. Any teammate's Mini can write the room, so each part
// is checked, cut, and drawn as text.
import type { CoreEntry } from "./coreRoom";
import { viaName } from "./discussionIndex";

const GOAL = "goal-";
/** More than a few goals at once is a task list. */
export const GOALS_MAX = 5;
export const GOAL_TITLE = 120;
export const LINKS_MAX = 60;
/** A goal that was reached is still listed for this long, and is taken out of the room long after by whoever writes next. */
export const REACHED_MS = 60 * 864e5;
const KEPT_MS = 365 * 864e5;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
export const goalLine = (v: unknown, max: number): string => (typeof v === "string" ? [...v.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim()].slice(0, max).join("").trim() : "");
const ID = /^[a-z0-9][a-z0-9._-]{0,79}$/i;

/** What moves a goal, by id. `shelf`: things to have at hand; they have no "finished", so they do not count. */
export interface Links { tasks: string[]; milestones: string[]; shelf: string[] }
export interface Goal extends Links {
  id: string; title: string; /** The day it should be done by, "2027-01-15". */ day?: string;
  /** Since when the team says it is reached. */ reached?: number;
  /** The agent that added it for a teammate. Gone once a person gives it other words. */ via?: string;
  pos: number; at: number; seq: number; value: unknown;
}
export type GoalWords = Links & { title: string; day?: string };

const ids = (v: unknown): string[] => [...new Set((Array.isArray(v) ? v : []).filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= 256))].slice(0, LINKS_MAX);
/** A day as it is kept, "2027-01-15"; none for one that is no real day. */
export function goalDay(v: unknown): string | undefined {
  const m = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(v) : null, d = m && new Date(+m[1], +m[2] - 1, +m[3]);
  return m && d && d.getFullYear() === +m[1] && d.getMonth() === +m[2] - 1 && d.getDate() === +m[3] ? m[0] : undefined;
}
/** The words of a goal as they may be kept. */
export function cleanGoal(v: { title?: unknown; day?: unknown; tasks?: unknown; milestones?: unknown; shelf?: unknown }): GoalWords {
  const by = goalDay(v.day);
  return { title: goalLine(v.title, GOAL_TITLE), ...(by ? { day: by } : {}), tasks: ids(v.tasks), milestones: ids(v.milestones), shelf: ids(v.shelf) };
}
export const goalId = (id: string): string => `${GOAL}${id}`;
export function parseGoal(e: CoreEntry): Goal | null {
  const id = e.id.startsWith(GOAL) ? e.id.slice(GOAL.length) : "", v = e.value;
  if (!ID.test(id) || !isObj(v) || v.v !== 1) return null;
  const words = cleanGoal(v), via = viaName(v.via), time = typeof v.reached === "number" && Number.isFinite(v.reached) && v.reached > 0 ? v.reached : undefined;
  return words.title ? { id, ...words, ...(time ? { reached: time } : {}), ...(via ? { via } : {}), pos: typeof v.pos === "number" && Number.isFinite(v.pos) ? v.pos : 0, at: e.at, seq: e.seq, value: v } : null;
}
export const goalValue = (g: GoalWords & { reached?: number; via?: string; pos: number }): Record<string, unknown> => ({ v: 1, ...cleanGoal(g), ...(g.reached ? { reached: g.reached } : {}), ...(g.via ? { via: g.via } : {}), pos: g.pos });

/** What is still being worked toward, in the order it was added, and what was reached lately, the last one first. */
export function goalsOf(entries: readonly CoreEntry[], now: number): { open: Goal[]; reached: Goal[] } {
  const all = entries.flatMap((e) => parseGoal(e) ?? []);
  return {
    open: all.filter((g) => !g.reached).sort((a, b) => a.pos - b.pos || a.id.localeCompare(b.id)).slice(0, GOALS_MAX * 2),
    reached: all.filter((g) => g.reached !== undefined && now - g.reached < REACHED_MS).sort((a, b) => (b.reached ?? 0) - (a.reached ?? 0)),
  };
}
export const oldGoals = (entries: readonly CoreEntry[], now: number): Goal[] => entries.flatMap((e) => parseGoal(e) ?? []).filter((g) => g.reached !== undefined && now - g.reached > KEPT_MS).slice(0, 20);
export const sameGoal = (a: GoalWords, b: GoalWords): boolean => JSON.stringify(cleanGoal(a)) === JSON.stringify(cleanGoal(b));

export interface Task { id: string; title: string; done: boolean; due: string | null; /** The milestone it belongs to. */ milestone: string | null }
export interface Milestone { id: string; title: string; done: boolean; due: string | null }
export interface Work { tasks: ReadonlyMap<string, Task>; milestones: ReadonlyMap<string, Milestone> }

const isRow = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isObj) : []);
const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
/** The board and the milestones as the Portal answers them to whoever is looking. */
export function workOf(board: unknown, milestones: unknown): Work {
  const r = isObj(board) ? board : {}, b = isObj(r.board) ? r.board : r, columns = isRow(b.columns), flow = isObj(b.reviewWorkflow) ? b.reviewWorkflow : {};
  // The column finished tasks are in: the one a review ends in, or the last.
  const end = typeof flow.doneColumn === "string" ? flow.doneColumn : text(columns[columns.length - 1]?.id);
  const tasks = isRow(r.tasks).flatMap((t): Task[] => {
    const id = text(t.id), title = text(t.title), column = text(t.column);
    return id && title && column ? [{ id, title: goalLine(title, 200), done: column === end, due: text(t.due), milestone: text(t.milestoneId) }] : [];
  });
  const marks = isRow(isObj(milestones) ? milestones.milestones : null).flatMap((m): Milestone[] => {
    const id = text(m.id), title = goalLine(m.title, 200);
    return id && title ? [{ id, title, done: m.status !== "open", due: goalDay(m.dueDate) ?? null }] : [];
  });
  return { tasks: new Map(tasks.map((t) => [t.id, t])), milestones: new Map(marks.map((m) => [m.id, m])) };
}

export type Piece = { kind: "task" | "milestone"; id: string; title: string; done: boolean; due: string | null };
export interface Far { done: number; total: number; /** Each piece of work once: what is open first, by the day it is due. */ pieces: Piece[] }
/**
 * How far a goal is, from its work alone. A milestone stands for the tasks in it, and for itself while it has none. A task that is
 * linked and in a linked milestone counts once. What was deleted, or this person cannot see, does not count.
 */
export function farOf(g: Links, work: Work): Far {
  const pieces = new Map<string, Piece>();
  const put = (t: Task) => pieces.set(`t:${t.id}`, { kind: "task", id: t.id, title: t.title, done: t.done, due: t.due });
  for (const id of g.tasks) { const t = work.tasks.get(id); if (t) put(t); }
  for (const id of g.milestones) {
    const m = work.milestones.get(id);
    if (!m) continue;
    const of = [...work.tasks.values()].filter((t) => t.milestone === id);
    if (of.length) of.forEach(put); else pieces.set(`m:${id}`, { kind: "milestone", id, title: m.title, done: m.done, due: m.due });
  }
  const all = [...pieces.values()].sort((a, b) => Number(a.done) - Number(b.done) || (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.title.localeCompare(b.title));
  return { done: all.filter((p) => p.done).length, total: all.length, pieces: all };
}
