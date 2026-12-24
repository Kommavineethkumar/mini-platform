// What stands where in an open task (TaskSheet.tsx): which of the less used parts are in sight and which wait behind "More
// details", what the quiet lines under it say first, whether the steps or the notes lead, and how tall the notes are.
//
// The places are decided when a part is first drawn and then kept while the task is open, so a value that is typed, a step that
// is added or a late answer never moves a field under the pointer.
import type { FieldDef, FieldValues, Task } from "./core";
import { isEmptyValue } from "./core";
import { isDecision } from "./decisions";
import { onlySteps } from "./steps";

/** The less used parts, in the order they are drawn: a custom field is "field:<id>". */
export type PartId = "milestone" | "labels" | `field:${string}` | "risk" | "blockers";
export interface Part { id: PartId; /** It says something, saved or typed. */ filled: boolean; /** The person has to fill it in. */ needed?: boolean }

export interface PartsInput {
  task: Pick<Task, "milestoneId" | "labels" | "risk" | "fields" | "blockedBy">;
  /** The draft, as typed. */
  milestoneId: string; labels: readonly string[]; risk: string; values: FieldValues;
  fields: readonly FieldDef[];
  /** Required fields that were emptied. */
  cleared: readonly FieldDef[];
  /** Whether the board has milestones to choose from. */
  milestones: boolean;
}

/** The Decision label alone is no detail: the line under the title says it. */
const saysMore = (labels: readonly string[]): boolean => labels.some((l) => l.trim() !== "" && !isDecision({ labels: [l] }));

/** Every part this task has, in its order. A milestone is only a part where there are milestones. */
export function partsOf(i: PartsInput): Part[] {
  const { task } = i;
  return [
    ...(i.milestones || task.milestoneId ? [{ id: "milestone" as const, filled: !!task.milestoneId || !!i.milestoneId }] : []),
    { id: "labels", filled: saysMore(task.labels) || saysMore(i.labels) },
    ...i.fields.map((d): Part => ({
      id: `field:${d.id}`, filled: !isEmptyValue(task.fields?.[d.id]) || !isEmptyValue(i.values[d.id]),
      needed: !!d.required || i.cleared.some((c) => c.id === d.id),
    })),
    { id: "risk", filled: !!task.risk || !!i.risk },
    { id: "blockers", filled: (task.blockedBy?.length ?? 0) > 0 },
  ];
}

/** The parts that are in sight when the task opens: the ones that say something or must be filled in. */
export const inSight = (parts: readonly Part[]): ReadonlySet<PartId> => new Set(parts.filter((p) => p.filled || p.needed).map((p) => p.id));

/** The parts by where they stand. `open`: something behind "More details" says something now, so it is not left folded away. */
export function placeParts(parts: readonly Part[], sight: ReadonlySet<PartId>): { shown: PartId[]; folded: PartId[]; open: boolean } {
  const folded = parts.filter((p) => !sight.has(p.id));
  return { shown: parts.filter((p) => sight.has(p.id)).map((p) => p.id), folded: folded.map((p) => p.id), open: folded.some((p) => p.filled || p.needed) };
}

/** What Mini knows about a task, always in this order: who made it, what it came from, when it is planned, where it was sent, where else it is. */
export const ABOUT = ["created", "origin", "note", "planned", "focused", "went", "elsewhere"] as const;
export type AboutId = (typeof ABOUT)[number];

/**
 * Whether the steps stand over the notes. They do when the notes are nothing but the steps; words are read first otherwise. Asked
 * once, when the list is first drawn. Someone who is typing in the notes keeps their box where it is.
 */
export const stepsLead = (notes: string, inNotes: boolean): boolean => !inNotes && (!notes.trim() || onlySteps(notes));

const LINE = 62, ROWS_MIN = 3, ROWS_MAX = 12;
/** Rows of the notes box: as many as its words take, within reason. */
export function notesRows(notes: string): number {
  let rows = 0;
  for (const line of notes.trimEnd().split("\n")) { rows += Math.max(1, Math.ceil(line.length / LINE)); if (rows >= ROWS_MAX) return ROWS_MAX; }
  return Math.max(ROWS_MIN, rows);
}
