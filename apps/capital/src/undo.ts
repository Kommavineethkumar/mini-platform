// Capital's own ways back (CONTRACT "Undo from the bar"): each change an action makes answers with `undo`, one of
// Capital's own actions that takes it back, so the bar's Undo and the Agent's Replay ("watch your files, notes, mail and
// calendar return", agent.html#replay) can offer it on a press. A planned hour is what Schedule shows on the calendar.
// Every way back is guarded: it names the record as the change left it (`expectedUpdatedAt`), so one changed since is
// left alone, and the workspace it was made in. Pure: no imports from the worker.
import type { Row } from "./core";

export interface CapitalUndo {
  action: string;
  input: Record<string, unknown>;
  title: string;
}

/** The contract's limit on an undo's input, as JSON. A larger way back is not offered. */
export const UNDO_INPUT_MAX = 8 * 1024;
/** Thrown when a way back finds the record changed since the change it would take back. */
export const CHANGED_SINCE = "That changed since, so it was left as it is.";

/**
 * The `updatedAt` a record is as it was at: its own, or an earlier one when what came after was taken back (`stands`, written by
 * `putBack`). So several changes can be taken back one after the other, the last first. Any later write has another `updatedAt`,
 * and then `stands` says nothing.
 */
export function standsAt(row: Row): unknown {
  const s = row.stands as { at?: unknown; as?: unknown } | undefined;
  return s && s.at === row.updatedAt ? s.as : row.updatedAt;
}
/** `given`, the record as it was before a change or a delete, as it goes back at `updatedAt`. */
export const putBack = (given: Row, updatedAt: string): Row => ({ ...given, updatedAt, stands: { at: updatedAt, as: standsAt(given) } });
/** A record as it is answered: without `stands`, which is for the way back alone. */
export function shown(row: Row): Row { const { stands: _, ...rest } = row; return rest as Row; }
/** Whether `expected`, when a way back names it, is the record as it is now. */
export const asExpected = (expected: unknown, row: Row): boolean => expected === undefined || expected === row.updatedAt || expected === standsAt(row);

const str = (v: unknown) => (typeof v === "string" ? v : "");

/** A short quoted name: “Write the Q3 summary”. */
function quoted(v: unknown): string {
  const t = str(v).replace(/\s+/g, " ").trim() || "Untitled";
  const chars = [...t];
  return `“${chars.length > 36 ? `${chars.slice(0, 35).join("").trimEnd()}…` : t}”`;
}

/** “Write report” at 14:00 on 2026-12-12. */
export function hourName(row: Row): string {
  const when = [str(row.startTime) && `at ${str(row.startTime)}`, str(row.date) && `on ${str(row.date)}`].filter(Boolean).join(" ");
  return when ? `${quoted(row.intention)} ${when}` : quoted(row.intention);
}

function hint(action: string, input: Record<string, unknown>, title: string, workspace: unknown): CapitalUndo | null {
  const full = typeof workspace === "string" ? { ...input, expectedWorkspace: workspace } : input;
  let size: number;
  try { size = new TextEncoder().encode(JSON.stringify(full)).length; } catch { return null; }
  return size > UNDO_INPUT_MAX ? null : { action, input: full, title };
}

type Kind = "hour" | "item";
const DELETE: Record<Kind, string> = { hour: "capital.hour.delete.v1", item: "capital.backlog.delete.v1" };
const RESTORE: Record<Kind, string> = { hour: "capital.hour.restore.v1", item: "capital.backlog.restore.v1" };
const FIELD: Record<Kind, string> = { hour: "hour", item: "item" };
const nameOf = (kind: Kind, row: Row) => (kind === "hour" ? hourName(row) : quoted(row.title));

/** After a record was made: delete it again, only while it is as made. */
export function undoMade(kind: Kind, row: Row, workspace: unknown): CapitalUndo | null {
  const title = kind === "hour" ? `Take ${hourName(row)} off the plan` : `Take ${quoted(row.title)} off the backlog`;
  return hint(DELETE[kind], { id: row.id, expectedUpdatedAt: row.updatedAt }, title, workspace);
}

/** After a record was changed: put it back as it was, only while it is as the change left it. */
export function undoChanged(kind: Kind, before: Row, after: Row, workspace: unknown): CapitalUndo | null {
  return hint(RESTORE[kind], { [FIELD[kind]]: before, expectedUpdatedAt: after.updatedAt }, `Put ${nameOf(kind, before)} back as it was`, workspace);
}

/** After a record was deleted: put it back, only while nothing has its place. */
export function undoDeleted(kind: Kind, before: Row, workspace: unknown): CapitalUndo | null {
  const title = kind === "hour" ? `Put ${hourName(before)} back on the plan` : `Put ${quoted(before.title)} back on the backlog`;
  return hint(RESTORE[kind], { [FIELD[kind]]: before }, title, workspace);
}

/** After a task for the Agent was changed: what the change touched goes back, only while the task is as the change left it. */
export function undoTask(before: Row, after: Row, fields: readonly string[], workspace: unknown): CapitalUndo | null {
  return hint("capital.task.update.v1", { id: before.id, ...Object.fromEntries(fields.map((f) => [f, before[f] ?? (f === "status" ? "inbox" : "")])), expectedUpdatedAt: after.updatedAt }, `Put ${quoted(before.title)} back as it was`, workspace);
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const ID = /^[A-Za-z0-9._-]{1,120}$/;

/** A record to put back, checked: a plain JSON object with an id and the fields its kind needs. Throws otherwise. */
export function restorable(kind: Kind, value: unknown, check: { categories: readonly string[]; modes: readonly string[]; energies: readonly string[] }): Row {
  if (!isObj(value) || typeof value.id !== "string" || !ID.test(value.id)) throw Object.assign(new Error(`Invalid ${FIELD[kind]}`), { code: "invalid_input" });
  let row: Row;
  try { row = JSON.parse(JSON.stringify(value)) as Row; } catch { throw Object.assign(new Error(`Invalid ${FIELD[kind]}`), { code: "invalid_input" }); }
  const text = (f: string) => typeof row[f] === "string" && (row[f] as string).trim() !== "";
  const among = (f: string, list: readonly string[]) => typeof row[f] === "string" && list.includes(row[f] as string);
  const ok = kind === "hour"
    ? text("intention") && /^\d{4}-\d{2}-\d{2}$/.test(str(row.date)) && /^([01]\d|2[0-3]):[0-5]\d$/.test(str(row.startTime))
      && among("category", check.categories) && among("workMode", check.modes) && among("status", ["planned", "completed"])
    : text("title") && among("category", check.categories) && among("energy", check.energies) && among("status", ["open", "completed"])
      && Number.isInteger(row.minutes) && Number(row.minutes) >= 1;
  if (!ok) throw Object.assign(new Error(`Invalid ${FIELD[kind]}`), { code: "invalid_input" });
  return row;
}
