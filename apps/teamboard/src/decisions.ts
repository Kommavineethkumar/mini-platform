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
export const hasTemplate = (notes: string) => /^##\s*Context\b/mi.test(notes) && /^##\s*Review date\b/mi.test(notes);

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

// ---------------------------------------------------------------- decision versions (docs/PORTAL_API.md § Decision records)
// A decision task's outcome, rationale and evidence live in append-only versions on the portal. A version is suggested,
// then approved or declined by the decision's owner or a project manager; the highest approved version is the decision
// that applies now. Work reviewed under a decision remembers the version that applied then.

export type DecisionStatus = "suggested" | "approved" | "declined";
export type DecisionLinkKind = "task" | "snapshot";
export interface DecisionPerson { id: string; name: string }
/** Evidence as this reader may see it: a link the reader can no longer open says only that it exists. */
export interface DecisionEvidenceView { kind: DecisionLinkKind; id: string; readable: boolean; title?: string }
export interface DecisionVersion {
  taskId: string; version: number; baseVersion: number | null; status: DecisionStatus;
  /** The approved version that applies now. */ current: boolean;
  /** Approved once, replaced by a later approval. */ superseded: boolean;
  owner: DecisionPerson; outcome: string; rationale: string; evidence: DecisionEvidenceView[];
  reviewDate: string | null; reviewDue: boolean;
  createdBy: DecisionPerson; createdAt: number; decidedBy: DecisionPerson | null; decidedAt: number | null;
  /** This reader may approve or decline this suggestion (the portal still checks). */ canDecide?: boolean;
  /** A suggestion written against a version since replaced: it can only be declined. */ stale?: boolean;
}
export interface ReviewedWork { kind: DecisionLinkKind; id: string; title: string; version: number; stillApplies: boolean; reviewedBy: DecisionPerson; reviewedAt: number }
export interface DecisionRecord {
  decision: { taskId: string; title: string; workspaceId: string; projectId: string | null };
  current: DecisionVersion | null; versions: DecisionVersion[]; reviewedWork: ReviewedWork[]; canSuggest: boolean;
}
/** A decision a piece of work was reviewed under, with the version that applied then and the one that applies now. */
export interface WorkDecision { decision: { taskId: string; title: string }; reviewedUnder: DecisionVersion; current: DecisionVersion | null; stillApplies: boolean; reviewedAt: number }
export interface DecisionVersionIn { ownerId: string; outcome: string; rationale: string; evidence: { kind: DecisionLinkKind; id: string }[]; reviewDate?: string | null; baseVersion: number | null }

/** Whether a decision a piece of work was reviewed under still applies, in words. */
export function workDecisionState(w: Pick<WorkDecision, "reviewedUnder" | "current" | "stillApplies">): { applies: boolean; text: string } {
  if (w.stillApplies) return { applies: true, text: `Still applies (version ${w.reviewedUnder.version})` };
  if (!w.current) return { applies: false, text: `Reviewed under version ${w.reviewedUnder.version}; no version applies now` };
  return { applies: false, text: `Reviewed under version ${w.reviewedUnder.version}; superseded by version ${w.current.version}` };
}

/** One line about a version's state, for the history. */
export function versionState(v: DecisionVersion): string {
  if (v.status === "suggested") return v.stale ? `Suggested against version ${v.baseVersion ?? "none"}, which has since been replaced` : "Suggested, waiting for the owner or a manager";
  if (v.status === "declined") return `Declined${v.decidedBy ? ` by ${v.decidedBy.name}` : ""}`;
  if (v.current) return `Applies now${v.decidedBy ? ` · approved by ${v.decidedBy.name}` : ""}`;
  return `Superseded${v.decidedBy ? ` · approved by ${v.decidedBy.name}` : ""}`;
}

/** A new version prefilled from the current one (readable evidence only: the portal refuses links the writer cannot open). */
export function draftFrom(current: DecisionVersion | null, meId: string): DecisionVersionIn {
  return {
    ownerId: current?.owner.id ?? meId,
    outcome: current?.outcome ?? "",
    rationale: current?.rationale ?? "",
    evidence: (current?.evidence ?? []).filter((e) => e.readable).map((e) => ({ kind: e.kind, id: e.id })),
    reviewDate: current?.reviewDate ?? null,
    baseVersion: current?.version ?? null,
  };
}
