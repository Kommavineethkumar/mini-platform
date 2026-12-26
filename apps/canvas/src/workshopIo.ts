// The workshop's two ways out of the room: private drafts in this device's storage, and publication to Teamboard.
//
// Drafts live in `mini.kv` (storage.kv): app storage on this device, never synced and never sent to the portal, so no
// other client (not even the facilitator's) can read them. Once the facilitator opens the vote each client writes its
// own drafts into the room as ideas, create-only (`ifSeq: 0`) under ids fixed when the draft was made, so a retry, a
// reconnect or a second tab writes each idea once. Drafts for a workshop that has moved past the vote stay on the
// device, marked as too late, until their author discards them.
//
// Teamboard publication sends one exact reviewed workshop to Portal. Portal owns the atomic task write and receipt.
import { leftOut } from "./stored";
import { isMiniError, type CollabEntry, type Kv } from "@mini/sdk";
import type { CollabScope } from "@mini/types";
import {
  LIMITS, decisionNotes, followUpTasks, ideaId, type Decision, type Idea, type Person, type Session, type TaskRef,
} from "./workshop";

export interface Draft { id: string; text: string; at: number; waiting?: true }

// Old keys had no author, so they cannot safely be attributed to whoever opens the workshop next.
const DRAFT_PREFIX = "workshop-drafts:v2:";
export const draftKey = (session: string, scope: string, author: string) =>
  `${DRAFT_PREFIX}${JSON.stringify([scope, session, author])}`;

const isDraft = (d: unknown): d is Draft =>
  typeof d === "object" && d !== null && typeof (d as Draft).id === "string" && typeof (d as Draft).text === "string" && typeof (d as Draft).at === "number";

const draftList = (value: unknown): Draft[] => Array.isArray(value) ? value.filter(isDraft) : [];

export async function loadDrafts(kv: Kv, key: string, workspace: string): Promise<Draft[]> {
  return draftList(await kv.get<unknown>(key, workspace));
}

/** Find drafts from previous sessions without loading draft bodies stored for another person. */
export async function loadEarlierDrafts(kv: Kv, workspace: string, scope: string, author: string, current: string, page: number) {
  const prefix = `${DRAFT_PREFIX}${JSON.stringify([scope]).slice(0, -1)},`;
  const keys: { key: string; session: string }[] = [];
  for (const key of new Set(await kv.list(prefix, workspace))) {
    if (!key.startsWith(prefix)) continue;
    try {
      const parts: unknown = JSON.parse(key.slice(DRAFT_PREFIX.length));
      if (!Array.isArray(parts) || parts.length !== 3 || parts[0] !== scope || parts[2] !== author ||
          typeof parts[1] !== "string" || !/^[a-z0-9]{12}$/.test(parts[1]) || parts[1] === current ||
          draftKey(parts[1], scope, author) !== key) continue;
      keys.push({ key, session: parts[1] });
    } catch { /* An invalid key belongs to no recovery view. */ }
  }
  keys.sort((a, b) => a.session.localeCompare(b.session));
  const size = 12;
  const groups = await Promise.all(keys.slice(page * size, (page + 1) * size)
    .map(async ({ key, session }) => ({ session, drafts: (await loadDrafts(kv, key, workspace)).slice(0, LIMITS.ideasEach) })));
  return { groups: groups.filter(({ drafts }) => drafts.length > 0), hasMore: (page + 1) * size < keys.length };
}

/** Update only the intended drafts. Another pane may have added or removed an idea since this pane opened. */
export async function changeDrafts(kv: Kv, key: string, workspace: string, change: (current: Draft[]) => Draft[]): Promise<Draft[]> {
  for (let tries = 0; tries < 8; tries++) {
    const stored = await kv.get<unknown>(key, workspace);
    const next = change(draftList(stored));
    // An idea that could not be read stays with the rest.
    const all = [...next, ...leftOut(stored, isDraft, "Your ideas that are not shared yet")];
    const swapped = await kv.compareExchange?.(key, stored, all.length ? all : undefined, workspace);
    if (swapped === true) return next;
    if (swapped === undefined) throw new Error("This Mini cannot safely update workshop drafts.");
  }
  throw new Error("Another pane is updating your drafts. Try again.");
}

/** Remove only the exact private copies and sharing states that were reviewed. */
export const discardCurrentDrafts = (kv: Kv, key: string, workspace: string, reviewed: readonly Draft[]) =>
  changeDrafts(kv, key, workspace, current => {
    const byId = new Map(reviewed.map(d => [d.id, d]));
    const selected = current.filter(d => byId.has(d.id));
    if (byId.size !== reviewed.length || selected.length !== reviewed.length ||
        new Set(selected.map(d => d.id)).size !== byId.size || selected.some(d => {
          const shown = byId.get(d.id)!;
          return d.text !== shown.text || d.at !== shown.at || d.waiting !== shown.waiting;
        })) {
      throw new Error("The saved ideas changed. Review the current copies before discarding.");
    }
    return current.filter(d => !byId.has(d.id));
  });

export async function discardEarlierDraft(kv: Kv, workspace: string, scope: string, author: string, session: string, reviewed: Draft) {
  const exact = (d: Draft) => d.id === reviewed.id && d.text === reviewed.text && d.at === reviewed.at && !d.waiting;
  await changeDrafts(kv, draftKey(session, scope, author), workspace, current => {
    if (reviewed.waiting || current.filter(d => d.id === reviewed.id).length !== 1 || !current.some(exact)) {
      throw new Error("The saved idea changed. Review the current copy before discarding.");
    }
    return current.filter(d => !exact(d));
  });
}

/** Only a numbered entry matching the original idea can settle a queued reveal. */
export interface IdeaWriter {
  get(id: string): CollabEntry<unknown> | undefined;
  update(id: string, value: Idea, o: { ifSeq: number }): Promise<CollabEntry<unknown>>;
}

export async function revealDrafts(room: IdeaWriter, kv: Kv, key: string, workspace: string, s: Session, me: Person,
  canReveal: () => boolean): Promise<Draft[]> {
  const drafts = await loadDrafts(kv, key, workspace);
  const sent = new Set<string>(), waiting = new Set<string>();
  let firstError: unknown = null;
  for (const d of drafts) {
    const id = ideaId(s.id, d.id);
    const matches = (entry: CollabEntry<unknown> | undefined) => {
      const v = entry?.value as Partial<Idea> | undefined;
      return entry?.id === id && !entry.pending && Number.isSafeInteger(entry.seq) && entry.seq > 0 &&
        entry.by === me.id && v?.kind === "idea" && v.session === s.id && v.author?.id === me.id && v.text === d.text;
    };
    const keepWaiting = () => {
      waiting.add(d.id);
      firstError ??= new Error("Mini has not confirmed the idea. Your draft is still on this device.");
    };
    const existing = room.get(id);
    if (matches(existing)) { sent.add(d.id); continue; }
    if (existing?.pending || d.waiting) { keepWaiting(); continue; }
    // Device reads and earlier sends can outlast the vote. Do not dispatch another private idea into a closed workshop.
    if (!canReveal()) continue;
    try {
      const result = await room.update(id, { kind: "idea", session: s.id, author: me, text: d.text }, { ifSeq: 0 });
      if (matches(result)) sent.add(d.id);
      else keepWaiting();
    } catch (e) {
      if (matches(room.get(id))) sent.add(d.id);
      else firstError ??= e;
    }
  }
  const left = sent.size || waiting.size ? await changeDrafts(kv, key, workspace, current =>
    current.filter(d => !sent.has(d.id)).map(d => waiting.has(d.id) ? { ...d, waiting: true } : d)) : drafts;
  if (firstError) throw firstError;
  return left;
}

// ---------------------------------------------------------------- publication

/** `portal.api` as the signed-in person: `mini.portal.request` bound to the scope's account. */
export type PortalRequest = <T>(method: string, path: string, body?: unknown) => Promise<T>;

const bare = (id: string | undefined) => (id ? id.slice(id.lastIndexOf("/") + 1) : "");

/** The Team board path of the workshop's scope: the project's board, or the workspace's. Personal scope has none. */
export function boardBase(scope: CollabScope): string | null {
  if (scope.kind === "personal" || !scope.account) return null;
  return scope.kind === "project" && scope.projectId
    ? `/projects/${encodeURIComponent(bare(scope.projectId))}`
    : `/workspaces/${encodeURIComponent(bare(scope.workspaceId))}`;
}

export interface PublishResult { decisionTask: TaskRef; tasks: TaskRef[] }

/** Check the connected Portal and identity before changing the room or creating any tasks. */
export async function requireWorkshopPublication(request: PortalRequest, author: string): Promise<void> {
  const me = await request<{ user?: { id?: string }; workshopPublication?: number }>("GET", "/me");
  if (me?.user?.id !== author) throw new Error("Reconnect the organisation account that owns this workshop.");
  if (me.workshopPublication !== 1) throw new Error("This organisation needs an update to publish this workshop safely. This check did not send a publication.");
}

function publicationBody(s: Session, d: Decision) {
  const { before, after } = decisionNotes(s, d, "shared");
  const followUps = followUpTasks(s, d).map(t => {
    if (!t.assignee) throw new Error("A follow-up has no owner, so nothing was published.");
    return { title: t.title, notes: t.notes, assignee: t.assignee.id, due: t.due };
  });
  // Insertion order, including each explicit null due date, matches the stored Portal digest.
  return { workshopKey: s.id, title: d.title.trim(), notesBeforeTasks: before, notesAfterTasks: after, followUps };
}

function exactPublication(result: PublishResult | undefined, body: ReturnType<typeof publicationBody>, facilitator: string): PublishResult {
  const exact = (row: TaskRef | undefined, title: string, owner: string) =>
    !!row?.id && row.title === title && row.assignee?.id === owner;
  if (!result || !exact(result.decisionTask, body.title, facilitator) ||
      !Array.isArray(result.tasks) || result.tasks.length !== body.followUps.length ||
      !body.followUps.every((t, i) => exact(result.tasks[i], t.title, t.assignee)) ||
      new Set([result.decisionTask.id, ...result.tasks.map(t => t.id)]).size !== body.followUps.length + 1) {
    throw new Error("The decision and its follow-ups were not confirmed.");
  }
  return result;
}

/** Publish the frozen decision once, using its original workshop key on an explicit retry. */
export async function publishDecision(request: PortalRequest, base: string, s: Session, d: Decision): Promise<PublishResult> {
  const body = publicationBody(s, d);
  const reply = await request<{ publication?: PublishResult }>("POST", `${base}/workshop-publication`, body);
  return exactPublication(reply?.publication, body, s.facilitator.id);
}

/** Check the same facilitator's exact receipt without resending the decision or its notes. */
export async function checkPublication(request: PortalRequest, base: string, s: Session, d: Decision, signal?: AbortSignal): Promise<PublishResult | null> {
  const who = await request<{ user?: { id?: string }; workshopPublicationReceipt?: number }>("GET", "/me");
  signal?.throwIfAborted();
  if (who?.user?.id !== s.facilitator.id) throw new Error("Reconnect the organisation account that owns this workshop.");
  if (who.workshopPublicationReceipt !== 1) throw new Error("This organisation needs an update to check publication safely. Nothing was sent to the Board.");
  const body = publicationBody(s, d);
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(body)));
  const digest = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
  signal?.throwIfAborted();
  const reply = await request<{ workshopKey: string; digest: string; publication?: PublishResult }>(
    "GET", `${base}/workshop-publication/${encodeURIComponent(s.id)}?digest=${digest}`,
  ).catch(e => {
    if (isMiniError(e) && e.status === 404 && (e.detail as { code?: string } | undefined)?.code === "workshop_publication_missing") return null;
    throw e;
  });
  if (reply === null) return null;
  if (reply?.workshopKey !== s.id || reply?.digest !== digest) throw new Error("The receipt did not match this workshop.");
  return exactPublication(reply.publication, body, s.facilitator.id);
}
