// The workshop's two ways out of the room: private drafts in this device's storage, and publication to Teamboard.
//
// Drafts live in `mini.kv` (storage.kv): app storage on this device, never synced and never sent to the portal, so no
// other client (not even the facilitator's) can read them. Once the facilitator opens the vote each client writes its
// own drafts into the room as ideas, create-only (`ifSeq: 0`) under ids fixed when the draft was made, so a retry, a
// reconnect or a second tab writes each idea once. Drafts for a workshop that has moved past the vote stay on the
// device, marked as too late, until their author discards them.
//
// Publication goes through the portal's Team board API (docs/PORTAL_API.md) as the signed-in facilitator. Each task
// carries one "Workshop ref" word; before creating anything the board is read back, and a task whose ref is already
// there is reused, so retrying a half-finished publication never makes a second copy.
import type { Kv } from "@mini/sdk";
import type { CollabScope } from "@mini/types";
import {
  WORKSHOP_LABEL, decisionTask, followUpTasks, ideaId, refIn, type Decision, type Idea, type Person, type PlannedTask, type Session, type TaskRef,
} from "./workshop";

export interface Draft { id: string; text: string; at: number }

export const draftKey = (session: string) => `workshop-drafts:${session}`;

const isDraft = (d: unknown): d is Draft =>
  typeof d === "object" && d !== null && typeof (d as Draft).id === "string" && typeof (d as Draft).text === "string" && typeof (d as Draft).at === "number";

export async function loadDrafts(kv: Kv, session: string): Promise<Draft[]> {
  const v = await kv.get<unknown>(draftKey(session));
  return Array.isArray(v) ? v.filter(isDraft) : [];
}
export async function saveDrafts(kv: Kv, session: string, drafts: readonly Draft[]): Promise<void> {
  if (drafts.length) await kv.set(draftKey(session), drafts);
  else await kv.delete(draftKey(session));
}

/** The slice of a collab room revealing needs: a create-only write. */
export interface IdeaWriter { update(id: string, value: Idea, o: { ifSeq: number }): Promise<unknown> }

const isConflict = (e: unknown) => e instanceof Error && (e.name === "CollabConflictError" || (e as { code?: string }).code === "conflict");

/**
 * Write my drafts into the room as ideas, then forget the ones that landed. An idea already there (an earlier attempt
 * that lost its answer) counts as landed. Returns the drafts still waiting (refused for another reason).
 */
export async function revealDrafts(room: IdeaWriter, kv: Kv, s: Session, me: Person, drafts: readonly Draft[]): Promise<Draft[]> {
  const left: Draft[] = [];
  let firstError: unknown = null;
  for (const d of drafts) {
    try {
      await room.update(ideaId(s.id, d.id), { kind: "idea", session: s.id, author: me, text: d.text }, { ifSeq: 0 });
    } catch (e) {
      if (isConflict(e)) continue;
      left.push(d);
      firstError ??= e;
    }
  }
  await saveDrafts(kv, s.id, left);
  if (firstError) throw firstError;
  return left;
}

// ---------------------------------------------------------------- publication

/** `portal.api` as the signed-in person: `mini.portal.request` bound to the scope's account. */
export type PortalRequest = <T>(method: string, path: string, body?: unknown) => Promise<T>;

interface BoardTask { id: string; title: string; notes?: string | null; labels?: string[] }

const bare = (id: string | undefined) => (id ? id.slice(id.lastIndexOf("/") + 1) : "");

/** The Team board path of the workshop's scope: the project's board, or the workspace's. Personal scope has none. */
export function boardBase(scope: CollabScope): string | null {
  if (scope.kind === "personal" || !scope.account) return null;
  return scope.kind === "project" && scope.projectId
    ? `/projects/${encodeURIComponent(bare(scope.projectId))}`
    : `/workspaces/${encodeURIComponent(bare(scope.workspaceId))}`;
}

export interface PublishResult { decisionTask: TaskRef; tasks: TaskRef[]; reused: number }

/**
 * Create the follow-up tasks, then the decision record that cites them, skipping any already on the board from an
 * earlier attempt. The decision goes last: when it is on the board, the publication is complete there.
 */
export async function publishDecision(request: PortalRequest, base: string, s: Session, d: Decision, where: string): Promise<PublishResult> {
  const board = await request<{ tasks: BoardTask[] }>("GET", `${base}/board?label=${encodeURIComponent(WORKSHOP_LABEL)}`);
  const existing = new Map<string, BoardTask>();
  for (const t of board.tasks ?? []) {
    const ref = refIn(t.notes);
    if (ref && !existing.has(ref)) existing.set(ref, t);
  }
  let reused = 0;
  const put = async (p: PlannedTask): Promise<TaskRef> => {
    const had = existing.get(p.ref);
    const ref = (id: string): TaskRef => ({ id, title: p.title, ...(p.assignee ? { assignee: p.assignee } : {}) });
    if (had) { reused++; return ref(had.id); }
    const body = { title: p.title, notes: p.notes, labels: p.labels, assignee: p.assignee ? `user:${p.assignee.id}` : null, due: p.due };
    const r = await request<{ task: BoardTask }>("POST", `${base}/tasks`, body);
    return ref(r.task.id);
  };
  const tasks: TaskRef[] = [];
  for (const p of followUpTasks(s, d)) tasks.push(await put(p));
  const decision = await put(decisionTask(s, d, tasks, where));
  return { decisionTask: decision, tasks, reused };
}
