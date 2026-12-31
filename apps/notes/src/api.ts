// The UI talks to the same actions an agent would: one code path (src/worker.ts) for both.
import { mini } from "@mini/sdk";
import type { AgentAccess, NoteKind, NotesActions } from "./core";
import type { LookPatch } from "./look/model";
import type { AddInput } from "./bring/model";
import type { WorkCheckInput, WorksAddInput } from "./highlights/serve";

// region client
const notes = mini.typed<NotesActions>();

export const api = {
  /** `kind`: only notes of that kind (clips, recipes and so on); left out, every kind. `limit`: more than the usual 200 (at most 2,000). */
  list: (kind?: NoteKind, limit?: number) => notes.call("notes.list.v1", { ...(kind ? { kind } : {}), ...(limit ? { limit } : {}) }).then((r) => r.notes),
  /** How many notes there are; `undefined` where Mini cannot say. */
  count: () => notes.call("notes.list.v1", { limit: 1, total: true }).then((r) => r.total),
  /** One note as it is stored now. Rejects when it is gone or in Trash. */
  get: (id: string, expectedWorkspace?: string) => notes.call("notes.get.v1", { id, expectedWorkspace }).then((r) => r.note),
  // endregion
  search: (query: string, kind?: NoteKind) => notes.call("notes.search.v1", { query, limit: 100, ...(kind ? { kind } : {}) }).then((r) => r.notes),
  /** `forkOf`: Passing paper's Copy only, the note the new one is a copy of (Notes' own id; the worker keeps it only from Notes itself). */
  create: (text: string, pinned = false, expectedWorkspace?: string, forkOf?: string, kind?: NoteKind, look?: LookPatch) => notes.call("notes.create.v1", {
    text, pinned, expectedWorkspace, ...(forkOf ? { forkOf } : {}), ...(kind ? { kind } : {}), ...(look ? { look } : {}),
  }),
  /** `expectedUpdatedAt`: refuse the write when the note changed after that time (a change made from a text read earlier). */
  update: (id: string, patch: { text?: string; pinned?: boolean; kind?: NoteKind; agentAccess?: AgentAccess; look?: LookPatch; keepVersion?: boolean }, expectedWorkspace?: string, expectedUpdatedAt?: number) => notes.call("notes.update.v1", { id, ...patch, expectedWorkspace, ...(expectedUpdatedAt !== undefined ? { expectedUpdatedAt } : {}) }).then((r) => r.note),
  /** One more to-do in the note kept for them, which is made with the first one. */
  addTodo: (text: string, expectedWorkspace?: string) => notes.call("notes.todo.add.v1", { text, expectedWorkspace }).then((r) => r.note),
  /** Moves the note to Trash; `permanent` deletes it for good. */
  remove: (id: string, expectedWorkspace?: string, permanent = false, expectedTrashedAt?: number) => notes.call("notes.delete.v1", { id, expectedWorkspace, ...(permanent ? { permanent: true, expectedTrashedAt } : {}) }).then((r) => r.deleted),
  /** To Trash and back for a job over many notes (picknotes/): only while the note is as it was then. `toTrash` answers when it went, which `fromTrash` names. */
  toTrash: (id: string, expectedWorkspace: string | undefined, expectedUpdatedAt: number) => notes.call("notes.delete.v1", { id, expectedWorkspace, expectedUpdatedAt }).then((r) => ({ deleted: r.deleted, trashedAt: r.undo?.input.expectedTrashedAt })),
  fromTrash: (id: string, expectedWorkspace: string | undefined, expectedTrashedAt: number) => notes.call("notes.restore.v1", { id, expectedWorkspace, expectedTrashedAt }).then((r) => r.note),
  restore: (id: string, expectedWorkspace?: string) => notes.call("notes.restore.v1", { id, expectedWorkspace }).then((r) => r.note),
  /** `limit`: more than the 200 deleted last (at most 2,000). */
  trash: (kind?: NoteKind, limit?: number) => notes.call("notes.trash.list.v1", { ...(kind ? { kind } : {}), ...(limit ? { limit } : {}) }).then((r) => r.notes),
  revisions: (id: string) => notes.call("notes.revisions.list.v1", { id }).then((r) => r.revisions),
  /** Notes from other tools (bring/): which are here already and what the last import was, add some, take the last import back. */
  importCheck: (marks: string[], expectedWorkspace?: string) => notes.call("notes.import.check.v1", { marks, expectedWorkspace }),
  importAdd: (input: AddInput) => notes.call("notes.import.add.v1", input),
  highlightsCheck: (input: WorkCheckInput) => notes.call("notes.highlights.check.v1", input),
  highlightsAdd: (input: WorksAddInput) => notes.call("notes.highlights.add.v1", input),
  importUndo: (id: string, expectedWorkspace?: string) => notes.call("notes.import.undo.v1", { import: id, expectedWorkspace }),
  /** Every note as files that import brings back exactly, a piece at a time. */
  exportAll: (cursor?: string) => notes.call("notes.export.all.v1", cursor ? { cursor } : {}),
  /** `expectedUpdatedAt`: refuse it when the note changed after that time (an undo of a restore). */
  restoreRevision: (id: string, revisionId: string, expectedWorkspace?: string, expectedUpdatedAt?: number) => notes.call("notes.revisions.restore.v1", { id, revisionId, expectedWorkspace, ...(expectedUpdatedAt === undefined ? {} : { expectedUpdatedAt }) }).then((r) => r.note),
};

// region errors
/** Say what went wrong in plain words. */
export function explain(e: unknown): string {
  const code = (e as { code?: string })?.code;
  const msg = (e as { message?: string })?.message ?? String(e);
  if (/^"text" is too long/.test(msg)) return "This note is longer than the 200,000 characters Notes can keep. Make it shorter, or move part of it to another note.";
  switch (code) {
    case "not_in_mini": return msg;
    case "capability_not_granted":
    case "capability_not_declared": return "Notes is not allowed to store data. Reinstall it, or allow storage in the app's settings.";
    case "request_denied": return "That change was not allowed.";
    case "request_expired": return "Nobody answered the approval request in time.";
    case "network_error": return "Can't reach Mini right now. Is it still running?";
    case "timeout": return "That took too long. Try again.";
    case "worker_error": return `Notes could not do that: ${msg}`;
    default: return msg;
  }
}
// endregion
