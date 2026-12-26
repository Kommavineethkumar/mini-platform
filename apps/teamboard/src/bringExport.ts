// A board's tasks as a CSV file: any spreadsheet opens it, and Board reads it back with every status, date, priority, label and
// checklist as it was (bringTable.ts). Pure.
import { toCsv } from "@mini/bring/csv";
import { dayString, groupByColumn, valueWords, visibleFields } from "./core";
import type { BoardData, Milestone } from "./core";
import { stepsOf } from "./steps";

/** The last column: which task a row is, so a file that comes back does not add what is still here. */
export const ID_COLUMN = "Board task";
const FIRST = ["Title", "Status", "Due date", "Labels", "Notes", "Checklist"];
const LAST = ["Milestone", "Assigned to", "Created", ID_COLUMN];

/** Labels in one cell, with commas between them. One that has a comma in it is in quotes. */
export const joinLabels = (labels: readonly string[]): string => labels.map((l) => (/[",]/.test(l) || l !== l.trim() ? `"${l.replaceAll('"', '""')}"` : l)).join(", ");
export function splitLabels(cell: string): string[] {
  if (!cell.includes('"')) return cell.split(",").map((l) => l.trim()).filter(Boolean);
  const out: string[] = [];
  for (let rest = cell.trim(); rest;) {
    const quoted = /^"((?:[^"]|"")*)"\s*(?:,\s*|$)/.exec(rest), plain = quoted ? null : /^([^,]*)(?:,\s*|$)/.exec(rest);
    const label = quoted?.[1]?.replaceAll('""', '"') ?? plain?.[1]?.trim() ?? "";
    if (label) out.push(label);
    rest = rest.slice((quoted ?? plain)?.[0].length || rest.length);
  }
  return out;
}

/** The whole board, whatever is filtered on screen: column by column, in the order of the cards. */
export function boardCsv(d: Pick<BoardData, "board" | "tasks" | "people">, milestones: readonly Pick<Milestone, "id" | "title">[] = []): string {
  const defs = visibleFields(d.board.fields), groups = groupByColumn(d.board.columns, d.tasks);
  const rows = d.board.columns.flatMap((c) => (groups[c.id] ?? []).map((t) => {
    const steps = stepsOf(t.notes);
    return [
      t.title, c.name, t.due ?? "", joinLabels(t.labels), t.notes, steps.length ? `${steps.filter((s) => s.done).length} of ${steps.length} done` : "",
      ...defs.map((f) => valueWords(f, t.fields?.[f.id], d.people).join(", ")),
      milestones.find((m) => m.id === t.milestoneId)?.title ?? "", t.assigneeLabel ?? "", dayString(new Date(t.createdAt)), t.id,
    ];
  }));
  return toCsv([[...FIRST, ...defs.map((f) => f.name), ...LAST], ...rows]);
}

/** What the file is called: the project, else the workspace. */
export const exportName = (d: Pick<BoardData, "board">): string => d.board.project?.name ?? d.board.workspace?.name ?? "My board";
