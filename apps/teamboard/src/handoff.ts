// "Run with Agent": hand a card to the Mini agent as a ready-to-review prompt. Pure, so the view and tests share it.
import { PERSONAL_COLUMNS, PERSONAL_FIELDS } from "./personal";
import type { Board, Task } from "./core";

export const AGENT_APP = "dev.mini.agent";
const MAX_NOTES = 4_000;

type BoardShape = Partial<Pick<Board, "columns" | "fields" | "personal">>;

function priorityOf(task: Task, board?: BoardShape): string {
  const defs = board?.fields?.length ? board.fields : PERSONAL_FIELDS;
  const def = defs.find((d) => d.id === "priority" || d.name.toLowerCase() === "priority");
  const v = def ? task.fields?.[def.id] : undefined;
  if (v === undefined || v === null || v === "") return "Not set";
  return def?.options?.find((o) => o.id === v)?.label ?? String(v);
}

/** A clear, actionable prompt: what the card is, where it stands, and what "done" means. */
export function buildTaskPrompt(task: Task, board?: BoardShape): string {
  const columns = board?.columns?.length ? board.columns : PERSONAL_COLUMNS;
  const status = columns.find((c) => c.id === task.column)?.name ?? task.column;
  const doneCol = columns[columns.length - 1]?.name ?? "Done";
  const where = board?.personal ? "personal board" : board ? "team board" : "board";
  const notes = task.notes.trim();
  const who = !task.assignee ? "" : task.assignee.kind === "agent" ? `agent:${task.assignee.name}` : task.assignee.name;
  const lines = [
    `Please work on this task from my ${where}.`,
    "",
    `Card ID: ${task.id}`,
    `Task: ${task.title}`,
    `Status: ${status}`,
    `Priority: ${priorityOf(task, board)}`,
    ...(task.due ? [`Due: ${task.due}`] : []),
    ...(task.labels.length ? [`Labels: ${task.labels.join(", ")}`] : []),
    ...(who ? [`Assignee: ${who}`] : []),
    "",
    "Notes:",
    notes ? (notes.length > MAX_NOTES ? `${notes.slice(0, MAX_NOTES)}…` : notes) : "(none yet)",
    "",
    "Start with a short plan, then do the work in this workspace. Ask me before anything destructive.",
    `When you are done, summarise what changed and what is left, and move the card to ${doneCol} with teamboard.task.update.v1 (id ${task.id}).`,
  ];
  return lines.join("\n");
}

/** What `mini.ui.openView` gets: the Agent's panel in the sidebar, prompt prefilled and not sent. */
export function agentHandoff(task: Task, board?: BoardShape) {
  return {
    app: AGENT_APP,
    view: "panel",
    slot: "sidebar-panel" as const,
    params: { prompt: buildTaskPrompt(task, board), send: false, source: "teamboard" },
  };
}
