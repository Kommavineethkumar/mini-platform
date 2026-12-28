// Who has room (Labs, Board's own `labsWhoHasRoom` setting, off by default): how the board's open tasks are spread, for
// deciding who to ask next. Pure: the rows and their words. WhoHasRoom.tsx draws them and Board.tsx saves a hand-over.
//
// It counts tasks and nothing else (days away and busy time stand beside them, from roomAhead.ts). It cannot know how big a task is or what anyone does elsewhere, so there is no score, no
// order by load and no word for "too much": people are listed by name and the reader decides.
import type { Address } from "@mini/types";
import { assignedUserId, assigneeKind, assigneeName, assigneeValue, daysUntil } from "./core";
import type { Column, Person, Task } from "./core";
import type { BoardApi } from "./portal";
import { byName, namesById } from "./boardPeople";
import { isBlocked, isOverdue } from "./triage";
import { waitingColumns } from "./waiting";

/** "Due soon" here reaches this many days, today included. */
export const DUE_DAYS = 7;
export type Slice = "open" | "progress" | "due" | "overdue" | "blocked";
export const SLICES: Slice[] = ["open", "progress", "due", "overdue", "blocked"];
/** One person (or bot). The slices overlap: an overdue task can also be in progress and blocked. */
export interface RoomRow extends Record<Slice, Task[]> { key: string; name: string; mark: Pick<Task, "assignee" | "assigneeLabel">; /** Still on the board, so a task can be handed to them. */ here: boolean }
export interface Room { unassigned: Task[]; people: RoomRow[]; bots: RoomRow[] }
export interface RoomInput { tasks: readonly Task[]; columns: readonly Column[]; doneColumn: string | undefined; people: readonly Person[]; meId: string; today: string }

export function roomOf(i: RoomInput): Room {
  const names = namesById(i.people, i.meId);
  const order = new Map(i.columns.map((c, n) => [c.id, n]));
  const waiting = waitingColumns(i.columns, i.doneColumn);
  const blank = (key: string, name: string, mark: RoomRow["mark"], here: boolean): RoomRow => ({ key, name, mark, here, open: [], progress: [], due: [], overdue: [], blocked: [] });
  const people = new Map<string, RoomRow>();
  // everyone on the board has a row, above all those with nothing open
  for (const p of i.people) people.set(`user:${p.id}`, blank(`user:${p.id}`, names.get(p.id) ?? p.name, { assignee: `user:${p.id}` as Address, assigneeLabel: p.name }, true));
  const bots = new Map<string, RoomRow>();
  const unassigned: Task[] = [];
  const open = i.tasks.filter((t) => order.has(t.column) && t.column !== i.doneColumn)
    .sort((a, b) => (order.get(a.column) ?? 0) - (order.get(b.column) ?? 0) || a.order - b.order || a.createdAt - b.createdAt);
  for (const t of open) {
    const kind = assigneeKind(t);
    if (kind === null) { unassigned.push(t); continue; }
    const id = assignedUserId(t);
    const key = id ? `user:${id}` : assigneeValue(t);
    const into = kind === "user" ? people : bots;
    let row = into.get(key);
    if (!row) {
      row = blank(key, kind === "user" ? `${assigneeName(t)} (no longer on this board)` : assigneeName(t), { assignee: t.assignee, assigneeLabel: t.assigneeLabel }, false);
      into.set(key, row);
    }
    row.open.push(t);
    if (!waiting.has(t.column)) row.progress.push(t);
    const days = daysUntil(t.due, i.today);
    if (days !== null && days >= 0 && days < DUE_DAYS) row.due.push(t);
    if (isOverdue(t, i.today)) row.overdue.push(t);
    if (isBlocked(t)) row.blocked.push(t);
  }
  const list = (m: Map<string, RoomRow>) => [...m.values()].sort((a, b) => byName(a, b) || a.key.localeCompare(b.key));
  return { unassigned, people: list(people), bots: list(bots) };
}

export function sliceWords(slice: Slice, n: number): string {
  const what: Record<Slice, string> = { open: "open", progress: "in progress", due: `due in ${DUE_DAYS} days`, overdue: "overdue", blocked: "blocked" };
  return `${n} ${what[slice]}`;
}
/** A row in a few words, for the list a task is handed over from: "3 open, 1 in progress". */
export const loadWords = (r: RoomRow): string => (r.open.length ? [sliceWords("open", r.open.length), ...(r.progress.length ? [sliceWords("progress", r.progress.length)] : [])].join(", ") : "Nothing open on this board");

/**
 * Gives a task to a person, or back to nobody, saying who had it when it was read: the portal refuses with a conflict when a
 * teammate gave it to somebody meanwhile. The answer has to name the same task and assignee, or it is not confirmed.
 */
export async function handOver(api: Pick<BoardApi, "updateTask">, t: Task, to: Address | null): Promise<Task> {
  const saved = await api.updateTask(t.id, { assignee: to, base: t });
  if (saved?.id !== t.id || (saved.assignee ?? null) !== to) throw new Error("Board could not confirm who has this task now. Check it before trying again.");
  return saved;
}

/** Why a task could not be given: a teammate was first. Null for every other refusal. */
export function firstWords(e: unknown, t: Pick<Task, "title">, people: readonly Person[], meId: string): string | null {
  const d = (e as { code?: string; detail?: { reason?: string; field?: string; current?: unknown } } | null)?.detail;
  if ((e as { code?: string } | null)?.code !== "conflict" || d?.reason !== "field_conflict" || d.field !== "assignee") return null;
  const id = typeof d.current === "string" && d.current.startsWith("user:") ? d.current.slice(5) : null;
  if (id === meId) return `“${t.title}” is with you already.`;
  const name = id && (namesById(people, meId).get(id) ?? null);
  return name ? `${name} was first: “${t.title}” is with them now.` : d.current ? `A teammate was first: “${t.title}” is with somebody else now.` : `A teammate changed who has “${t.title}”. Nobody has it now.`;
}
