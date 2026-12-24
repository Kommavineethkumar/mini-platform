// Who waits on a task: the open tasks that depend on it, the person who holds each, who would want to know that it is
// finished, and how a question about a blocker is written. Only what the board already shows this person is read. Pure.
import { assignedUserId, assigneeKind, assigneeName, isAssignedTo } from "./core";
import type { Person, Task } from "./core";
import { namesById } from "./boardPeople";

/** The open tasks of the board that wait on `id`, in the board's order. */
export const waitingOn = (tasks: readonly Task[], id: string, doneColumn: string | undefined): Task[] =>
  tasks.filter((t) => t.id !== id && t.column !== doneColumn && !!t.blockedBy?.some((b) => b.id === id));

export type Holder =
  | { kind: "nobody" }
  | { kind: "me" }
  /** Somebody of this board, who can be asked. `name` tells apart two people who share one. */
  | { kind: "person"; id: string; name: string }
  /** A bot, an agent, or a person who is no longer on the board: named, but nobody to ask. */
  | { kind: "other"; name: string };

export function holderOf(task: Pick<Task, "assignee" | "assigneeLabel">, people: readonly Person[], meId: string): Holder {
  if (!assigneeKind(task)) return { kind: "nobody" };
  if (isAssignedTo(task, meId)) return { kind: "me" };
  const id = assignedUserId(task);
  const person = id ? people.find((p) => p.id === id) : undefined;
  return person ? { kind: "person", id: person.id, name: namesById(people, meId).get(person.id) ?? person.name } : { kind: "other", name: assigneeName(task) };
}

/** Who has it, in a few words. */
export const holderWords = (h: Holder): string => h.kind === "nobody" ? "Nobody has it yet" : h.kind === "me" ? "You have it" : `${h.name} has it`;

export interface Teller { id: string; name: string; /** Why this person would want to know. */ why: string }

/**
 * Who would want to know that `task` is finished: who assigned it, who made it, and who holds a task that waited on it.
 * Each once, people of this board only, never the reader and never a bot.
 */
export function whoToTell(task: Task, tasks: readonly Task[], people: readonly Person[], meId: string, doneColumn: string | undefined): Teller[] {
  if (!meId) return []; // not known yet who the reader is, so they could not be left out
  const names = namesById(people, meId);
  const out = new Map<string, Teller>();
  const add = (id: string | null, why: string) => {
    const name = id ? names.get(id) : undefined;
    if (id && name && id !== meId && !out.has(id)) out.set(id, { id, name, why });
  };
  add(assignedUserId({ assignee: task.assignedBy ?? null, assigneeLabel: null }), "Assigned this task");
  add(task.createdBy.id, "Created this task");
  for (const t of waitingOn(tasks, task.id, doneColumn)) add(assignedUserId(t), `Waited on this for “${t.title}”`);
  return [...out.values()];
}

/** "Asha", "Asha and Cy", "Asha, Ben and Cy". */
export const inWords = (names: readonly string[]): string => names.length < 2 ? names[0] ?? "" : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/**
 * A question to the person who holds a blocker, as a comment on the blocker. The waiting task's title is quoted, so an @ in
 * it must not tell anybody else: a word joiner, which nobody sees, keeps it from being read as a mention.
 */
export const askBody = (holder: string, question: string, waiting: string): string =>
  `@{${holder}} ${question.trim()}\nAsked about: ${waiting.replace(/\s+/g, " ").trim().replace(/@/g, "@\u2060")}`;
