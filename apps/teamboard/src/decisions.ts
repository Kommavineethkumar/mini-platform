// Decision records: a task labelled "Decision". Pure helpers, shared by the board, the sheet and the tests.
import type { Task } from "./core";

export const DECISION_LABEL = "Decision";
export type KindFilter = "all" | "tasks" | "decisions";
export const SECTIONS = ["Context", "Options", "Decision", "Review date"] as const;

type L = { labels?: string[] };
export const isDecision = (t: L): boolean => (t.labels ?? []).some((l) => l.trim().toLowerCase() === DECISION_LABEL.toLowerCase());

/** Labels with Decision added or removed (case-insensitive, no duplicates). */
export function withDecisionLabel(labels: string[], on: boolean): string[] {
  const rest = labels.filter((l) => l.trim().toLowerCase() !== DECISION_LABEL.toLowerCase());
  return on ? [...rest, DECISION_LABEL] : rest;
}

export function decisionTemplate(): string {
  return SECTIONS.map((s) => `## ${s}\n`).join("\n");
}
const hasTemplate = (notes: string) => /^##\s*Context\b/mi.test(notes) && /^##\s*Review date\b/mi.test(notes);

/** Appends the skeleton after the existing notes; never twice. */
export function applyDecisionTemplate(notes: string): string {
  if (hasTemplate(notes)) return notes;
  const base = notes.trimEnd();
  return base ? `${base}\n\n${decisionTemplate()}` : decisionTemplate();
}

/** The review date written under "Review date" (YYYY-MM-DD), or null. */
export function parseReviewDate(notes: string): string | null {
  const m = /^#{1,6}\s*Review date\s*:?[ \t]*(?:\n+|[ \t]+)?[ \t]*(\d{4})-(\d{2})-(\d{2})/mi.exec(notes) ?? /^Review date\s*:\s*(\d{4})-(\d{2})-(\d{2})/mi.exec(notes);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

/** A decision whose review date is before `today` (YYYY-MM-DD). */
export function reviewOverdue(t: Pick<Task, "labels" | "notes">, today: string): boolean {
  if (!isDecision(t)) return false;
  const d = parseReviewDate(t.notes ?? "");
  return !!d && d < today;
}

export function applyKind(tasks: Task[], kind: KindFilter): Task[] {
  return kind === "decisions" ? tasks.filter(isDecision) : kind === "tasks" ? tasks.filter((t) => !isDecision(t)) : tasks;
}
