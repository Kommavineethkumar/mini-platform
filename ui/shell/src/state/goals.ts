// What a team is working toward in a workspace or project (docs/design/project-starters.md, "Goals"): what a goal may hold, and how far
// it is. Pure. What is read and written is goalsStore.ts; the dialog is frame/GoalsDialog.tsx, the rows on Home frame/HomeGoals.tsx.
//
// A goal is one entry of the place's core room `goals`, `goal-<id>`. It names its work by id only: tasks and milestones of the same
// place's board, and things on its team shelf. Titles and what is finished are read from there each time, by whoever looks, so a goal
// never says a name its reader cannot see, and nobody types in how far it is. It counts work, never people. Any teammate's Mini can
// write the room, so each part is checked, cut, and drawn as text.
import type { CoreEntry } from "@mini/types/coreRoom";
import { parseBoard } from "./newHere";
import { dayFromKey, dayKey } from "./starterSets";
import { dayWords } from "./storySoFar";

const GOAL = "goal-";
/** More than a few goals at once is a task list. */
export const GOALS_MAX = 5;
export const GOAL_TITLE = 120;
export const LINKS_MAX = 60;
/** A goal that was reached is still listed for this long, and is taken out of the room long after by whoever writes next. */
export const REACHED_MS = 60 * 864e5;
const KEPT_MS = 365 * 864e5;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const line = (v: unknown, max: number): string => (typeof v === "string" ? [...v.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim()].slice(0, max).join("").trim() : "");
const ID = /^[a-z0-9][a-z0-9._-]{0,79}$/i;

/** What moves a goal, by id. `shelf`: things to have at hand; they have no "finished", so they do not count. */
export interface Links { tasks: string[]; milestones: string[]; shelf: string[] }
export interface Goal extends Links {
  id: string; title: string; /** The day it should be done by, "2027-01-15". */ day?: string;
  /** Since when the team says it is reached. */ reached?: number;
  pos: number; at: number; seq: number; value: unknown;
}
export type GoalWords = Links & { title: string; day?: string };

const ids = (v: unknown): string[] => [...new Set((Array.isArray(v) ? v : []).filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= 256))].slice(0, LINKS_MAX);
const day = (v: unknown): string | undefined => { const d = typeof v === "string" ? dayFromKey(v) : null; return d ? dayKey(d) : undefined; };
/** The words of a goal as they may be kept. */
export function cleanGoal(v: { title?: unknown; day?: unknown; tasks?: unknown; milestones?: unknown; shelf?: unknown }): GoalWords {
  const by = day(v.day);
  return { title: line(v.title, GOAL_TITLE), ...(by ? { day: by } : {}), tasks: ids(v.tasks), milestones: ids(v.milestones), shelf: ids(v.shelf) };
}
export const goalId = (id: string): string => `${GOAL}${id}`;
export function parseGoal(e: CoreEntry): Goal | null {
  const id = e.id.startsWith(GOAL) ? e.id.slice(GOAL.length) : "", v = e.value;
  if (!ID.test(id) || !isObj(v) || v.v !== 1) return null;
  const words = cleanGoal(v), time = typeof v.reached === "number" && Number.isFinite(v.reached) && v.reached > 0 ? v.reached : undefined;
  return words.title ? { id, ...words, ...(time ? { reached: time } : {}), pos: typeof v.pos === "number" && Number.isFinite(v.pos) ? v.pos : 0, at: e.at, seq: e.seq, value: v } : null;
}
export const goalValue = (g: GoalWords & { reached?: number; pos: number }): Record<string, unknown> => ({ v: 1, ...cleanGoal(g), ...(g.reached ? { reached: g.reached } : {}), pos: g.pos });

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

// ------------------------------------------------------------------ the work

export interface Task { id: string; title: string; done: boolean; due: string | null; /** The milestone it belongs to. */ milestone: string | null }
export interface Milestone { id: string; title: string; done: boolean; due: string | null }
export interface Work { tasks: ReadonlyMap<string, Task>; milestones: ReadonlyMap<string, Milestone> }

/** The board and the milestones as the Portal answers them to whoever is looking. */
export function workOf(board: unknown, milestones: unknown): Work {
  const b = parseBoard(board), raw = new Map((isObj(board) && Array.isArray(board.tasks) ? board.tasks : []).filter(isObj).map((t) => [t.id, t] as const));
  const marks = (isObj(milestones) && Array.isArray(milestones.milestones) ? milestones.milestones : []).filter(isObj).flatMap((m): Milestone[] => {
    const title = line(m.title, 200);
    return typeof m.id === "string" && m.id && title ? [{ id: m.id, title, done: m.status !== "open", due: day(m.dueDate) ?? null }] : [];
  });
  return {
    tasks: new Map(b.tasks.map((t) => { const of = raw.get(t.id)?.milestoneId; return [t.id, { id: t.id, title: line(t.title, 200), done: t.column === b.done, due: t.due, milestone: typeof of === "string" && of ? of : null }] as const; })),
    milestones: new Map(marks.map((m) => [m.id, m])),
  };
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

/** "3 of 7 done", "None of 7 done yet", "All 7 done". */
export const farWords = ({ done, total }: Pick<Far, "done" | "total">): string =>
  !total ? "No work linked yet" : done === 0 ? (total === 1 ? "Not done yet" : `None of ${total} done yet`) : done < total ? `${done} of ${total} done` : total === 1 ? "Done" : `All ${total} done`;
export const isLate = (g: Pick<Goal, "day" | "reached">, now: number): boolean => !g.reached && !!g.day && g.day < dayKey(now);
/** Today, Tomorrow and Yesterday inside a sentence. A weekday keeps its capital. */
/** A day in the middle of a sentence. */
export const inside = (s: string): string => (/^(Today|Tomorrow|Yesterday)$/.test(s) ? s.toLowerCase() : s);
export function dueWords(g: Pick<Goal, "day" | "reached">, now: number): string {
  if (g.reached) return `Reached ${inside(dayWords(new Date(g.reached), now))}`;
  const d = g.day ? dayFromKey(g.day) : null;
  return d ? `${isLate(g, now) ? "Was due" : "Due"} ${inside(dayWords(d, now))}` : "";
}
