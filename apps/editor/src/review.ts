// A proposed change handed over by the Agent for review (the optional `review` of `editor.open.v1` / view params).
// The Editor only shows it: nothing here writes a file. Approving or denying stays in the Agent's request card.
// A review of kind "rewind" comes from the Agent's Replay instead: what rewinding the chat would do to the file as it is
// now, ghosted beside the chat. It is shown the same way, read only; rewinding stays on Replay's own buttons in Agent.

import { relPath } from "./paths";

export const MAX_REVIEW_DIFF = 200_000;
export const MAX_REVIEW_EXCERPT = 2_000;

export interface Review {
  /** Idempotency key: the same review sent twice shows once. */
  id: string;
  stepId?: string;
  /** Workspace-relative file the change targets. */
  path: string;
  /** The proposed change as a unified diff. */
  diff: string;
  /** Where the request came from: a page URL or a local reference, and the excerpt the person chose. */
  sourceUrl?: string;
  excerpt?: string;
  /** The project (and workspace) the run belongs to, and the run that proposed it. */
  project?: string;
  workspace?: string;
  runId: string;
  /** "rewind": what a Replay rewind would do to the file, not a change waiting for approval. */
  kind?: "rewind";
  /** For a rewind, the point it goes back to, in the Agent's words ("after turn 2"). */
  where?: string;
}

const str = (v: unknown, max = 2_000): string | undefined => (typeof v === "string" && v.trim() ? v.slice(0, max) : undefined);

/** Only http(s) and file references are shown as a source; anything else (javascript:, data:) is dropped. */
const safeSource = (v: unknown): string | undefined => {
  const s = str(v);
  if (!s) return undefined;
  try {
    const u = new URL(s);
    return u.protocol === "http:" || u.protocol === "https:" || u.protocol === "file:" ? u.href : undefined;
  } catch {
    return undefined;
  }
};

/** A review from untrusted input, or the reason it is refused. */
export function parseReview(input: unknown): { review: Review } | { error: string } {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { error: "The review is not an object." };
  const r = input as Record<string, unknown>;
  const id = str(r.id, 200), runId = str(r.runId, 200), diff = str(r.diff, MAX_REVIEW_DIFF);
  if (!id || !runId) return { error: "The review has no run or step id." };
  if (!diff) return { error: "The review has no diff." };
  let path: string;
  try {
    path = relPath(r.path);
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
  if (!path) return { error: "The review has no file path." };
  return { review: {
    id, runId, path, diff,
    stepId: str(r.stepId, 200),
    sourceUrl: safeSource(r.sourceUrl),
    excerpt: str(r.excerpt, MAX_REVIEW_EXCERPT),
    project: str(r.project, 200),
    workspace: str(r.workspace, 500),
    ...(r.kind === "rewind" ? { kind: "rewind" as const, where: str(r.where, 200) } : {}),
  } };
}

/** Refuse a review made for another workspace or project than the one the Editor shows. */
export function wrongProject(review: Review, ctx: { workspace?: string; project?: string } | undefined): string | undefined {
  if (review.workspace && ctx?.workspace && review.workspace !== ctx.workspace) return `This change was proposed for workspace "${review.workspace}", but the Editor is showing "${ctx.workspace}".`;
  if (review.project && ctx?.project && review.project !== ctx.project) return `This change was proposed for project "${review.project}", but the Editor is showing "${ctx.project}".`;
  return undefined;
}

/** Reviews by id: a duplicate submission replaces nothing and reports itself. */
export class Reviews {
  private byId = new Map<string, Review>();
  add(review: Review): { duplicate: boolean } {
    const original = this.byId.get(review.id);
    if (original) {
      if (JSON.stringify(original) !== JSON.stringify(review)) throw new Error("A different review already uses this ID.");
      return { duplicate: true };
    }
    this.byId.set(review.id, review);
    return { duplicate: false };
  }
  clear() { this.byId.clear(); }
}
