// What a team was asked for with its request forms (forms.ts), for the people who receive it: the requests nobody has picked up yet,
// the longest wait first, and the ones somebody has. Pure: Incoming.tsx draws the list, requestMarks.tsx the days on a card.
//
// Nothing more is kept for this. A request is picked up once it names somebody, or once it is past the columns that work waits in.
import { assigneeKind, assigneeName, type Column, type Task } from "./core";
import { askedWith, type RequestsByTask } from "./forms";
import { waitingColumns } from "./waiting";

const HOUR = 3_600_000, DAY = 24 * HOUR;

export interface Asked { task: Task; form: string; by: string; /** When it was asked (ms). */ at: number }
export interface CameIn { /** Nobody has picked these up. */ waiting: readonly Asked[]; /** Open, and somebody has them or has begun. */ taken: readonly Asked[] }

export function cameIn(i: { tasks: readonly Task[]; requests: RequestsByTask; columns: readonly Column[]; doneColumn: string | undefined }): CameIn {
  const waits = waitingColumns(i.columns, i.doneColumn), here = new Set(i.columns.map((c) => c.id));
  const open = i.tasks.flatMap((task): Asked[] => {
    const form = task.column === i.doneColumn || !here.has(task.column) ? undefined : askedWith(i.requests, task), at = i.requests.get(task.id)?.at;
    return form === undefined || at === undefined ? [] : [{ task, form, by: task.createdBy?.name || "a teammate", at }];
  }).sort((a, b) => a.at - b.at || (a.task.id < b.task.id ? -1 : 1));
  const free = ({ task }: Asked) => assigneeKind(task) === null && waits.has(task.column);
  return { waiting: open.filter(free), taken: open.filter((a) => !free(a)) };
}

/** Whole days since it was asked. A clock that is behind the one of whoever asked counts none. */
export const daysSince = (at: number, now: number): number => Math.max(0, Math.floor((now - at) / DAY));
/** How long it waits: "3 days", "5 hours", "less than an hour". */
export function waitWords(at: number, now: number): string {
  const days = daysSince(at, now), hours = Math.floor((now - at) / HOUR);
  return days > 0 ? `${days} ${days === 1 ? "day" : "days"}` : hours > 0 ? `${hours} ${hours === 1 ? "hour" : "hours"}` : "less than an hour";
}
/** "3 requests nobody has picked up. The longest wait is 4 days." */
export function waitingWords(waiting: readonly Asked[], now: number): string {
  const [first] = waiting, n = waiting.length;
  if (!first) return "Somebody has every request.";
  return n === 1 ? `1 request nobody has picked up. It has waited ${waitWords(first.at, now)}.` : `${n} requests nobody has picked up. The longest wait is ${waitWords(first.at, now)}.`;
}
/** Who has it, for a request that was picked up. */
export const withWords = (t: Task, meId: string): string => (assigneeKind(t) === null ? "Begun, with nobody named" : t.assignee === `user:${meId}` ? "With you" : `With ${assigneeName(t)}`);
