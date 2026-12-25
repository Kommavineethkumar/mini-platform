// Since you last looked (Labs, Board's own `labsSinceYou` setting, off by default): what changed on a board between two visits.
// Pure: the small picture of a board that is kept on this device, what differs from it, and in which words.
//
// It compares with that picture and not with `updatedAt`, so an edited note is not "a change" here: only new tasks, tasks that
// are gone, and a task's column, person and due date. It says what changed and never who did it.
import { homeDates } from "@mini/types/region";
import { parseAddress } from "@mini/types";
import { assigneeKind, assigneeName, assigneeValue, bare, isAssignedTo } from "./core";
import type { Column, Ctx, Task } from "./core";
import { isDay, shortDay } from "./plan";

/** Back after at least this long, the board says what changed. A shorter absence is not worth a notice. */
export const AWAY_MS = 30 * 60_000;
/** The board has been in sight this long: what is on it counts as looked at. */
export const SIGHT_MS = 20_000;
/** While it stays in sight, the picture is taken again at most this often, in case nothing tells the board that it is closing. */
export const RESAVE_MS = 60_000;
/** A picture older than this is not compared with any more: almost everything would be news. */
export const STALE_MS = 60 * 86_400_000;
/** Tasks kept in the picture. On a bigger board the finished and the longest unchanged ones are left out. */
export const SEEN_CAP = 600;

type Row = readonly [column: string, assignee: string, due: string];
export interface Seen {
  v: 1;
  board: string;
  /** When it was taken, on this device's clock. */
  at: number;
  /** The newest task's own creation time, as the board says it: on a cut picture, what tells a new task from one left out. */
  newest: number;
  cut: boolean;
  rows: Readonly<Record<string, Row>>;
}

/** One picture per board: the workspace's own, or one project's (the store is the workspace's already). */
export const seenKey = (ctx: Pick<Ctx, "project">): string => `teamboard.seen.${bare(ctx.project) || "workspace"}`;

const rowOf = (t: Task): Row => [t.column, assigneeValue(t), t.due ?? ""];

export function takeSeen(board: string, tasks: readonly Task[], doneColumn: string | undefined, now: number): Seen {
  const cut = tasks.length > SEEN_CAP;
  const done = (t: Task) => (t.column === doneColumn ? 1 : 0);
  const kept = cut ? [...tasks].sort((a, b) => done(a) - done(b) || b.updatedAt - a.updatedAt).slice(0, SEEN_CAP) : tasks;
  return { v: 1, board, at: now, cut, newest: tasks.reduce((m, t) => Math.max(m, t.createdAt || 0), 0), rows: Object.fromEntries(kept.map((t) => [t.id, rowOf(t)])) };
}

/** What was stored, or null when any of it is not what this file writes: then it is a first visit. */
export function parseSeen(raw: unknown): Seen | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Partial<Record<keyof Seen, unknown>>;
  if (o.v !== 1 || typeof o.board !== "string" || typeof o.cut !== "boolean" || !Number.isFinite(o.at) || !Number.isFinite(o.newest)) return null;
  if (!o.rows || typeof o.rows !== "object" || Array.isArray(o.rows)) return null;
  const rows = Object.entries(o.rows);
  if (rows.length > SEEN_CAP * 2 || !rows.every(([, r]) => Array.isArray(r) && r.length === 3 && r.every((x) => typeof x === "string"))) return null;
  return o as Seen;
}

/** Whether a picture is one to compare with after an absence: this board's, old enough, and not too old. */
export const comparable = (seen: Seen, board: string, now: number): boolean => seen.board === board && now - seen.at >= AWAY_MS && now - seen.at <= STALE_MS;

/** The person changed (or, with no `before`, made) a task here: that much of it is no news to them, and the rest still is. */
export function ownChange(seen: Seen, before: Task | undefined, after: Task): Seen {
  const now = rowOf(after), was = before && rowOf(before), had = seen.rows[after.id];
  if (!was) return had ? seen : { ...seen, rows: { ...seen.rows, [after.id]: now } };
  if (!had) return seen;
  const row = [now[0] === was[0] ? had[0] : now[0], now[1] === was[1] ? had[1] : now[1], now[2] === was[2] ? had[2] : now[2]] as const;
  return { ...seen, rows: { ...seen.rows, [after.id]: row } };
}
export function ownRemoval(seen: Seen, id: string): Seen {
  if (!(id in seen.rows)) return seen;
  const { [id]: _gone, ...rows } = seen.rows;
  return { ...seen, rows };
}

interface Change { fresh: boolean; column: boolean; assignee: boolean; due: boolean }
function changeOf(seen: Seen, t: Task, known: ReadonlySet<string>): Change | null {
  const row = seen.rows[t.id];
  if (!row) return !seen.cut || t.createdAt > seen.newest ? { fresh: true, column: false, assignee: false, due: false } : null;
  const now = rowOf(t);
  // A column that is no longer on the board: its tasks were moved by a new set of columns, not one by one.
  const c = { fresh: false, column: now[0] !== row[0] && known.has(row[0]), assignee: now[1] !== row[1], due: now[2] !== row[2] };
  return c.column || c.assignee || c.due ? c : null;
}

/** Ids of the tasks that differ from the picture, and of those it had that are gone. */
export function newsIds(seen: Seen, tasks: readonly Task[], columns: readonly Column[]): { changed: ReadonlySet<string>; gone: ReadonlySet<string> } {
  const known = new Set(columns.map((c) => c.id)), here = new Set(tasks.map((t) => t.id));
  return { changed: new Set(tasks.flatMap((t) => (changeOf(seen, t, known) ? [t.id] : []))), gone: new Set(Object.keys(seen.rows).filter((id) => !here.has(id))) };
}

export interface NewsInput { tasks: readonly Task[]; columns: readonly Column[]; doneColumn: string | undefined; meId: string; changed: ReadonlySet<string>; gone: ReadonlySet<string> }
export interface News {
  /** A few words by task id, for its card. */
  cards: ReadonlyMap<string, string>;
  /** "3 new tasks, 2 moved to Done, 1 now yours". Empty when nothing is left to say. */
  line: string;
}

const count = (n: number, one: string, many = one): string => `${n} ${n === 1 ? one : many}`;

/** What is news among the tasks found on the return, as the board is now: a task put back meanwhile is no longer news. */
export function newsOf(seen: Seen, i: NewsInput): News {
  const known = new Set(i.columns.map((c) => c.id));
  const name = (id: string) => i.columns.find((c) => c.id === id)?.name ?? "another column";
  const cards = new Map<string, string>();
  const movedTo = new Set<string>();
  let fresh = 0, done = 0, moved = 0, yours = 0, other = 0;
  for (const t of i.tasks) {
    if (!i.changed.has(t.id)) continue;
    const c = changeOf(seen, t, known), row = seen.rows[t.id];
    if (!c) continue;
    const mine = isAssignedTo(t, i.meId);
    const wasMine = !!row && isAssignedTo({ assignee: parseAddress(row[1]), assigneeLabel: null }, i.meId);
    const words: string[] = [];
    if (c.fresh) { fresh++; words.push("New"); }
    if (c.column && row) {
      if (t.column === i.doneColumn) done++;
      else { moved++; movedTo.add(t.column); }
      words.push(`Moved from ${name(row[0])} to ${name(t.column)}`);
    }
    if ((c.fresh && mine) || c.assignee) {
      if (mine) { yours++; words.push(c.fresh ? "yours" : "Now yours"); }
      else words.push(!assigneeKind(t) ? "Now unassigned" : `${wasMine ? "Was yours, now" : "Now"} with ${assigneeName(t)}`);
    }
    if (c.due && row) words.push(!isDay(t.due) ? "Due date removed" : isDay(row[2]) ? `Due ${shortDay(t.due)}, was ${shortDay(row[2])}` : `Due ${shortDay(t.due)}, had no date`);
    if (!c.fresh && !c.column && !(c.assignee && mine)) other++;
    // Only the first piece starts with a capital: "Moved from To do to Doing, now yours".
    cards.set(t.id, words.map((w, n) => (n ? w.charAt(0).toLowerCase() + w.slice(1) : w)).join(", "));
  }
  const here = new Set(i.tasks.map((t) => t.id));
  const gone = [...i.gone].filter((id) => id in seen.rows && !here.has(id)).length;
  const [only] = movedTo;
  const parts = [
    fresh && count(fresh, "new task", "new tasks"),
    done && `${done} moved to ${name(i.doneColumn ?? "")}`,
    moved && `${moved} moved${movedTo.size === 1 && only !== undefined ? ` to ${name(only)}` : ""}`,
    yours && `${yours} now yours`,
    other && count(other, "other change", "other changes"),
    gone && `${gone} no longer here`,
  ].filter((x): x is string => !!x);
  return { cards, line: parts.join(", ") };
}

/** When the board was last looked at, in words: "today at 14:10", "yesterday at 9:00", "on Monday at 9:00", "on Mar 5". */
export function whenWords(at: number, now: number): string {
  const a = new Date(at), b = new Date(now);
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000;
  const days = day(b) - day(a);
  const time = a.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (days <= 0) return `today at ${time}`;
  if (days === 1) return `yesterday at ${time}`;
  if (days < 7) return `on ${a.toLocaleDateString(homeDates() ?? "en-US", { weekday: "long" })} at ${time}`;
  return `on ${a.toLocaleDateString(homeDates() ?? "en-US", { month: "short", day: "numeric" })}`;
}
