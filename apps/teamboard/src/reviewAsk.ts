// Who should hear that a task is ready for review, and which column means that. Only what the board shows this person. Pure.
import { assignedUserId } from "./core";
import type { Board, FieldDef, Person, Task } from "./core";
import { byName, namesById } from "./boardPeople";
import type { Teller } from "./whoWaits";

/** The column where work waits for a review: the board's own rule, else the one named so ("Review", "In review"). Never the last step. */
export function reviewColumnOf(board: Pick<Board, "columns" | "reviewWorkflow"> | undefined, doneColumn: string | undefined): string | undefined {
  const rule = board?.reviewWorkflow?.reviewColumn;
  const found = board?.columns.find((c) => c.id === rule) ?? board?.columns.find((c) => c.id !== doneColumn && /\breview\b/i.test(c.name));
  return found && found.id !== doneColumn ? found.id : undefined;
}

export interface ReviewAsk { /** The one to tell, when the task says who. */ tell: Teller[]; /** Everybody it could be. */ choices: Teller[] }

/**
 * The reviewer the task names in a person field, else the board's reviewer, else whoever assigned the task; nobody when none of
 * them is another person of this board, and then the person picks.
 */
export function whoReviews(task: Task, board: Pick<Board, "reviewWorkflow"> & { fields?: FieldDef[] | undefined } | undefined, people: readonly Person[], meId: string): ReviewAsk {
  if (!meId) return { tell: [], choices: [] }; // not known yet who the reader is, so they could not be left out
  const names = namesById(people, meId);
  const choices = people.filter((p) => p.id !== meId).map((p) => ({ id: p.id, name: names.get(p.id) ?? p.name, why: "On this board" })).sort(byName);
  const field = board?.fields?.find((f) => f.type === "person" && !f.hidden && /\breviewer\b/i.test(f.name));
  const named: [string | null | undefined, string][] = [
    [field && typeof task.fields?.[field.id] === "string" ? task.fields[field.id] as string : null, "Reviewer of this task"],
    [board?.reviewWorkflow?.reviewerId, "Reviews this board"],
    [assignedUserId({ assignee: task.assignedBy ?? null, assigneeLabel: null }), "Assigned this task"],
  ];
  for (const [id, why] of named) {
    const person = id ? choices.find((c) => c.id === id) : undefined;
    if (person) return { tell: [{ ...person, why }], choices };
  }
  return { tell: [], choices };
}
