// The worker's side of an import and an export. The text of the file is read here from scratch, by the same code as the
// window's preview, and planned again on the board as it is, so nothing is taken on trust from whoever calls.
import { FileRefusal } from "@mini/bring/text";
import type { Brought } from "./bringBasket";
import { importInto, planOnBoard, takeBack } from "./bringBoard";
import { boardCsv, exportName } from "./bringExport";
import { addWords, cardsOf, fromWords, groupsOf, knownWords, leftWords, otherWords, type Plan, type PlanChoices, sourceWords, takenBackWords, targetOf, type Target } from "./bringPlan";
import { readTasks } from "./bringRead";
import { NOWHERE } from "./bringStatus";
import { count, tasksWord } from "./bringText";
import { dayString, resolveColumn } from "./core";
import type { BoardData, Milestone } from "./core";
import { type ChangeBoard, type PersonalState, personalBoardMeta } from "./personal";

/** Characters of a file an action takes; the window reads larger files itself. */
export const ACTION_TEXT_MAX = 1_000_000;
export interface FileIn { text: string; name?: string; dayFirst?: boolean; archived?: boolean; lists?: Record<string, string | null> }
export interface PreviewOut {
  message: string; adds: number; alreadyHere: number; leftOut: number; leftReasons: string[];
  /** The lists of the file, and the column each goes to; null is left out. */
  lists: { name: string; tasks: number; column: string | null }[];
  notes: string[];
  sample: { title: string; column: string; due: string | null; labels: string[] }[];
}
export interface ImportOut { id: string; added: number; alreadyHere: number; leftOut: number; message: string; undo?: { action: "teamboard.import.undo.v1"; input: { id: string }; title: string } }
export interface ExportOut { name: string; csv: string; tasks: number }

const refuse = (message: string, code = "invalid_input"): Error => Object.assign(new Error(message), { code });
const columnName = (t: Target, id: string): string => t.columns.find((c) => c.id === id)?.name ?? id;

function open(input: FileIn | undefined, workspace: string): { b: Brought; t: Target; c: PlanChoices } {
  if (typeof input?.text !== "string" || !input.text.trim()) throw refuse('"text" is required: the content of the file.');
  if (input.text.length > ACTION_TEXT_MAX) throw refuse(`This file is too large for this action, which takes ${count(ACTION_TEXT_MAX, "character", "characters")}. Import it in Board, from the More menu.`);
  const name = typeof input.name === "string" ? input.name.slice(0, 200) : "";
  let b: Brought;
  try { b = readTasks(input.text, name, { today: dayString(new Date()), ...(typeof input.dayFirst === "boolean" ? { dayFirst: input.dayFirst } : {}) }); }
  catch (e) { throw e instanceof FileRefusal ? refuse(e.message) : e; }
  const t = targetOf(personalBoardMeta(workspace)), to = new Map<string, string>();
  if (input.lists !== undefined) {
    if (typeof input.lists !== "object" || input.lists === null || Array.isArray(input.lists)) throw refuse('"lists" must be an object like {"Ideas": "To do"}, with null to leave a list out.');
    for (const [list, column] of Object.entries(input.lists)) {
      if (column !== null && typeof column !== "string") throw refuse('"lists" must name a column for each list, or null to leave it out.');
      const known = b.lists.find((l) => l.toLowerCase() === list.trim().toLowerCase());
      if (known === undefined) throw refuse(`This file has no list “${list}”. Lists: ${b.lists.join(", ") || "none"}.`);
      to.set(known, column === null ? NOWHERE : resolveColumn([...t.columns], column) ?? NOWHERE);
    }
  }
  return { b, t, c: { to, archived: input.archived === true } };
}
const planFor = (s: PersonalState, ws: string, o: ReturnType<typeof open>): Plan => { const { cards, left } = cardsOf(o.b, o.t, o.c); return planOnBoard(s, ws, cards, left); };

export function previewImport(s: PersonalState, ws: string, input: FileIn | undefined): PreviewOut {
  const o = open(input, ws), plan = planFor(s, ws, o), known = knownWords(plan.known);
  return {
    message: [addWords(plan.add.length, o.b), ...(known ? [known] : [])].join(" "), adds: plan.add.length, alreadyHere: plan.known, leftOut: plan.left.length, leftReasons: leftWords(plan.left),
    lists: groupsOf(o.b, o.t, o.c).map((g) => ({ name: g.name, tasks: g.tasks, column: g.to === NOWHERE ? null : columnName(o.t, g.to) })),
    notes: otherWords(o.b, plan.add), sample: plan.add.slice(0, 5).map((x) => ({ title: x.title, column: columnName(o.t, x.column), due: x.due, labels: x.labels })),
  };
}

export async function runImport(change: ChangeBoard, ws: string, input: (FileIn & { milestone?: boolean }) | undefined): Promise<ImportOut> {
  const o = open(input, ws), { cards, left } = cardsOf(o.b, o.t, o.c);
  const { id, plan } = await change((s, now) => importInto(s, ws, now, { cards, left, from: fromWords(o.b), milestone: input?.milestone === true ? o.b.name : undefined }));
  const added = plan.add.length, known = knownWords(plan.known);
  return {
    id, added, alreadyHere: plan.known, leftOut: plan.left.length, message: [added ? `Added ${tasksWord(added)} ${sourceWords(o.b)}.` : "Nothing was added.", ...(known ? [known] : [])].join(" "),
    ...(added ? { undo: { action: "teamboard.import.undo.v1" as const, input: { id }, title: `Take back ${tasksWord(added)}` } } : {}),
  };
}

/** `linked`: whether something in another app is linked to a task, read from where the board keeps it. The board itself does not say. */
export async function undoImport(change: ChangeBoard, id: unknown, linked: () => Promise<(task: string) => boolean>): Promise<{ removed: number; kept: number; message: string }> {
  if (typeof id !== "string" || !/^imp_[a-z0-9]{1,40}$/.test(id)) throw refuse('"id" must be an import’s id from teamboard.import.v1.');
  let isLinked: (task: string) => boolean;
  try { isLinked = await linked(); }
  catch { throw refuse("What is linked to these tasks could not be read, so nothing was taken back. Take the import back in Board: open More, then Import tasks.", "unavailable"); }
  const r = await change((s) => takeBack(s, id, isLinked));
  if (!r) throw refuse("That import can no longer be taken back.", "not_found");
  return { removed: r.removed, kept: r.kept, message: takenBackWords(r, r.from) };
}

export function exportOut(d: BoardData, milestones: readonly Milestone[], file: (name: string) => string): ExportOut {
  return { name: file(exportName(d)), csv: boardCsv(d, milestones), tasks: d.tasks.length };
}
