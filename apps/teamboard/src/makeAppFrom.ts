// "Make an app from this…": what Builder is handed for a task and for a board. A task goes as its title, its notes and its steps. A
// board goes as its open tasks: a table with typed columns when they hold more than a title, else a plain list. Who a task is given
// to, who made it, its comments and what was decided about it stay behind. The rows make an app that needs no model, and stay on this
// device: a model that is asked in words is shown the first few at most. Pure: the rows that send it use makeAppThis.ts, and the
// SDK's `makeAppRequest` cuts it all to its limits.
import type { AppSeedInput, SeedColumn } from "@mini/sdk";
import { boardDoneColumn, groupByColumn, isEmptyValue, valueWords, visibleFields } from "./core";
import type { Board, FieldDef, FieldType, Person, Task } from "./core";
import { stepsOf } from "./steps";
import { BOARD_WHERE } from "./surface";

export function taskSeed(t: Pick<Task, "id" | "title" | "notes">): AppSeedInput {
  const list = stepsOf(t.notes).filter((s) => s.text).map((s) => ({ text: s.text, done: s.done }));
  // The steps stay in the notes too: what is written under a step is said nowhere else, and Builder tells the model each line once.
  return {
    kind: "task", title: t.title, ...(t.notes.trim() ? { text: t.notes } : {}), ...(list.length ? { list } : {}),
    back: { view: "main", params: { task: t.id } },
  };
}

/** What a field's column holds in Builder's words. A person's or an agent's field has none: it is somebody's name. */
const HOLDS: Partial<Record<FieldType, SeedColumn["type"]>> = { text: "text", longtext: "text", number: "number", select: "choice", multiselect: "text", date: "date", checkbox: "yesno", url: "link", tags: "text" };

interface Held { column: SeedColumn; cell: (t: Task) => string }

function fieldColumn(def: FieldDef, tasks: readonly Task[], isName: (words: string) => boolean): Held | null {
  const type = HOLDS[def.type];
  if (!type || !tasks.some((t) => !isEmptyValue(t.fields?.[def.id]))) return null;
  const words = (t: Task) => (def.type === "url" ? [String(t.fields?.[def.id] ?? "")] : valueWords(def, t.fields?.[def.id]));
  const choices = def.options?.map((o) => o.label) ?? [];
  // A team can keep its people in a field of plain words or choices ("Owner"): one name in it is enough to leave it out.
  if (choices.some(isName) || tasks.some((t) => words(t).some(isName))) return null;
  return { column: { name: def.name, type, known: true, ...(type === "choice" ? { choices } : {}) }, cell: (t) => words(t).join(", ") };
}

export interface BoardInFront { board: Board; tasks: Task[]; people: readonly Person[] }

/** The board, or null when it has no tasks. The whole of it goes, not what a search or a filter left. */
export function boardSeed({ board, tasks, people }: BoardInFront): AppSeedInput | null {
  const doneColumn = boardDoneColumn(board), isDone = (t: Task) => t.column === doneColumn;
  const groups = groupByColumn(board.columns, tasks), all = board.columns.flatMap((c) => groups[c.id] ?? []);
  if (!all.length) return null;
  // What is finished is history, unless there is nothing else.
  const open = all.filter((t) => !isDone(t)), sent = open.length ? open : all;

  const names = new Set([...people.map((p) => p.name), ...tasks.flatMap((t) => [t.assigneeLabel ?? "", t.createdBy.name])].map((n) => n.trim().toLowerCase()).filter(Boolean));
  const isName = (words: string) => names.has(words.trim().toLowerCase());
  const labels = (t: Task) => t.labels.filter((l) => !isName(l));
  const more: Held[] = [
    ...(sent.some((t) => t.due) ? [{ column: { name: "Due", type: "date" as const, known: true as const }, cell: (t: Task) => t.due ?? "" }] : []),
    ...visibleFields(board.fields).flatMap((def) => fieldColumn(def, sent, isName) ?? []),
    ...(sent.some((t) => labels(t).length) ? [{ column: { name: "Labels", type: "text" as const, known: true as const }, cell: (t: Task) => labels(t).join(", ") }] : []),
  ];
  const seed: AppSeedInput = {
    kind: "tasks", title: board.personal ? BOARD_WHERE : board.project?.name ?? board.workspace?.name ?? "Board",
    // Board shows the board of the project in front and no view params name another one, so only the personal board, one for each
    // workspace, is sure to be the one that opens again.
    ...(board.personal ? { back: { view: "main", params: {} } } : {}),
  };
  if (!more.length && new Set(sent.map((t) => t.column)).size < 2) {
    return {
      ...seed, list: sent.map((t) => ({ text: t.title, done: isDone(t) })),
      sheet: { columns: [{ name: "Task", type: "text", known: true }, { name: "Done", type: "yesno", known: true }], rows: sent.map((t) => [t.title, isDone(t) ? "Yes" : "No"]), count: sent.length },
    };
  }
  const held: Held[] = [
    { column: { name: "Task", type: "text", known: true }, cell: (t) => t.title },
    { column: { name: "Status", type: "choice", known: true, choices: board.columns.map((c) => c.name) }, cell: (t) => board.columns.find((c) => c.id === t.column)?.name ?? "" },
    ...more,
  ];
  return { ...seed, table: { columns: held.map((h) => h.column), rows: sent.map((t) => held.map((h) => h.cell(t))), count: sent.length } };
}
