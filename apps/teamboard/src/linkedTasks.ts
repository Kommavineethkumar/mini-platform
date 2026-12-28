// What a task is called, for links between items of different apps (developer/linked-items.md): its title, its column and its day,
// never its notes or who has it. A task of a personal board has a key of its own kind (`mineKey`); a team's has the one its links
// have (`task:<id>`), and is named only from the board of the workspace or project in front. Pure.
import { linkedItems, mineId, mineKey, parseLinkedAsk, type LinkedItem } from "@mini/sdk/linked";
import { dueInfo } from "./core";
import type { BoardData, Task } from "./core";
import { isDone } from "./widgets";

const TEAM = "task:";
export const taskLinkKey = (id: string, personal: boolean): string => (personal ? mineKey(id) : `${TEAM}${id}`);
/** Mini's key for a whole board, in the workspace or the project it is in: the person's own, or a team's (moveSteps.ts). */
export const OWN_BOARD = mineKey("board"), TEAM_BOARD = "board";
export const isBoardKey = (key: string): boolean => key === OWN_BOARD || key === TEAM_BOARD;

function detailOf(t: Task, data: BoardData, today: string): string {
  if (isDone(t, data)) return "Done";
  const due = dueInfo(t.due, today)?.label;
  return [data.board.columns.find((c) => c.id === t.column)?.name ?? t.column, ...(due ? [due] : [])].join(" · ");
}

/** Its column as its state, and its day. Who has it stays on the board. */
function previewOf(t: Task, data: BoardData, today: string): Pick<LinkedItem, "state" | "facts"> {
  const done = isDone(t, data), due = done ? undefined : dueInfo(t.due, today);
  return { state: { label: done ? "Done" : data.board.columns.find((c) => c.id === t.column)?.name ?? t.column, tone: done ? "ok" : "progress" }, ...(due ? { facts: [{ label: "Due", value: due.label }] } : {}) };
}

/** `read`: the board as this caller may see it, or null when there is none. Not asked when no key can be on it. */
export async function linkedTasks(input: unknown, personal: boolean, today: string, read: () => Promise<BoardData | null>): Promise<{ items: LinkedItem[] }> {
  const ask = parseLinkedAsk(input), own = taskLinkKey("", personal);
  if ("keys" in ask && !ask.keys.some((k) => (personal ? k.startsWith(own) : mineId(k) === null))) return { items: [] };
  const data = await read().catch((e: { code?: unknown } | null) => {
    if (e?.code === "forbidden" || e?.code === "not_found") return null;
    throw e;
  });
  if (!data) return { items: [] };
  // What is open first, then what changed last.
  const tasks = [...data.tasks].sort((a, b) => Number(isDone(a, data)) - Number(isDone(b, data)) || b.updatedAt - a.updatedAt);
  return linkedItems(input, tasks.map((t) => ({ key: taskLinkKey(t.id, personal), title: t.title, kind: "Task", detail: detailOf(t, data, today), ...previewOf(t, data, today) })));
}
