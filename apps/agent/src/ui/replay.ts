// Replay (labs, app setting `labsReplay`): the controller's side of "Rewind to here" and "Undo rewind". A rewind sets
// the message and every turn after it aside as a branch of the chat (core/branch.ts: nothing is deleted) and puts the
// files their runs changed back through the checked restore of core/rewind-files.ts. Undo, offered until the next
// message is sent, switches back to the thread that was set aside and writes those files again as the runs left them.
// What the runs did outside Mini (mail sent, pages acted on) is listed and never rewound.
import { branchFromItem, switchBranch } from "../core/branch";
import { reapplyScopeFiles, replayScope, rewindScopeFiles, type ReapplyResult, type ReplayScope } from "../core/replay";
import { readSettings } from "../core/settings";
import type { AgentPlatform, Conversation, FileSnapshot, RewindFilesResult } from "../core/types";
import type { UiState } from "./uiState";

/** What "Undo rewind" needs to take the last rewind back. */
export interface ReplayUndo {
  conversationId: string;
  itemId: string;
  /** The branch the rewind made (the chat's state now) and the one it set aside. */
  branchId: string;
  parentBranchId: string;
  /** The chat kept no branch list before the rewind: Undo leaves it without one again. */
  hadBranches: boolean;
  /** Items in the chat right after the rewind: a message sent since grows it, and Undo is gone. */
  itemCount: number;
  /** The snapshots the rewind restored from, and the files it actually put back. */
  files: FileSnapshot[];
  changed: string[];
  /** How the toast names the message. */
  text: string;
}

/** What a rewind would take back, checked without changing anything. */
export interface ReplayPreview {
  scope?: ReplayScope;
  plan?: RewindFilesResult;
  error?: string;
}

export type RewindOutcome = { ok: true; files: RewindFilesResult } | { ok: false; error: string };
export type UndoOutcome = { ok: true; files: ReapplyResult } | { ok: false; error: string };

export interface ReplayHost {
  readonly state: UiState;
  readonly mini: { settings?: Record<string, unknown> | null };
  readonly platform: AgentPlatform;
  set(patch: Partial<UiState>): void;
  /** Change the open chat's stored object (refused while it runs) and show it. */
  editConv(fn: (c: Conversation) => void | false): Promise<Conversation>;
  open(id: string): Promise<boolean>;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const REASONS: Record<string, string> = {
  busy: "Wait for the run to finish first.",
  not_found: "That message is no longer in this chat.",
  compacted: "That part of the chat was summarised, so it cannot be rewound to.",
};

/** The lab's switch: the Agent app setting `labsReplay`, off by default. */
export function replayOn(h: Pick<ReplayHost, "mini">): boolean {
  return readSettings(h.mini.settings ?? undefined).labsReplay;
}

/** True while the open chat has a run going or waiting: rewinding is refused then. */
export function replayLocked(s: Pick<UiState, "conv" | "sessions">): boolean {
  const conv = s.conv;
  if (!conv) return true;
  const sess = s.sessions[conv.id];
  return !!sess?.running || !!sess?.queue?.length || conv.lastStatus === "running" || conv.lastStatus === "waiting";
}

/** The rewind Undo can take back now: the open chat is the one rewound, nothing was sent since, and nothing runs. */
export function undoable(s: Pick<UiState, "conv" | "sessions" | "replayUndo">): ReplayUndo | undefined {
  const u = s.replayUndo;
  const conv = s.conv;
  if (!u || !conv || conv.id !== u.conversationId) return undefined;
  if ((conv.activeBranchId ?? "") !== u.branchId || conv.items.length !== u.itemCount) return undefined;
  return replayLocked(s) ? undefined : u;
}

/** What rewinding to just before message `itemId` would do: the turns set aside, the files put back, what stays done. */
export async function previewReplay(h: ReplayHost, itemId: string): Promise<ReplayPreview> {
  const conv = h.state.conv;
  if (!conv) return { error: "Open the chat first." };
  const r = replayScope(conv, itemId, h.state.runs);
  if (!r.ok) return { error: r.reason };
  try {
    const plan = r.scope.files.length ? await rewindScopeFiles(h.platform, conv, r.scope, { dryRun: true }) : undefined;
    return { scope: r.scope, ...(plan ? { plan } : {}) };
  } catch (e) {
    return { scope: r.scope, error: errText(e) };
  }
}

/**
 * Rewind the open chat to just before the person's message `itemId`: the message and every later turn become a kept
 * branch, and the files their runs changed are put back (a file changed since is left alone). Refused while a run goes.
 */
export async function rewindToMessage(h: ReplayHost, itemId: string): Promise<RewindOutcome> {
  if (!replayOn(h)) return { ok: false, error: "Replay is off." };
  const before = h.state.conv;
  if (!before) return { ok: false, error: "Open the chat first." };
  if (replayLocked(h.state)) return { ok: false, error: REASONS.busy! };
  const r = replayScope(before, itemId, h.state.runs);
  if (!r.ok) return { ok: false, error: r.reason };
  const text = (before.items.find((i) => i.id === itemId) as { text?: string } | undefined)?.text ?? "";
  let made: { branchId: string; parentBranchId: string; hadBranches: boolean } | undefined;
  let refused: string | undefined;
  let saved: Conversation;
  try {
    saved = await h.editConv((c) => {
      const hadBranches = !!c.branches?.length;
      const res = branchFromItem(c, itemId, { label: "Rewound" });
      if (!res.ok) { refused = res.reason; return false; }
      made = { branchId: res.branch.id, parentBranchId: res.branch.parentBranchId!, hadBranches };
    });
  } catch (e) {
    return { ok: false, error: errText(e) };
  }
  if (!made) return { ok: false, error: REASONS[refused ?? ""] ?? "Could not rewind to that message." };
  await h.open(saved.id);
  let files: RewindFilesResult;
  try {
    files = r.scope.files.length ? await rewindScopeFiles(h.platform, saved, r.scope) : { checkpointId: `replay:${itemId}`, plan: [], restored: 0, deleted: 0, skipped: 0, conflicts: [], errors: [], changed: [] };
  } catch (e) {
    files = { checkpointId: `replay:${itemId}`, plan: [], restored: 0, deleted: 0, skipped: 0, conflicts: [], errors: [errText(e)], changed: [] };
  }
  const now = h.state.conv;
  const m = made as { branchId: string; parentBranchId: string; hadBranches: boolean };
  h.set({
    replayUndo: {
      conversationId: saved.id, itemId, ...m,
      itemCount: (now?.id === saved.id ? now : saved).items.length,
      files: r.scope.files, changed: files.changed, text: text.replace(/\s+/g, " ").trim().slice(0, 60),
    },
  });
  return { ok: true, files };
}

/** Take the last rewind back: the thread it set aside is the chat again, and the files it put back are written again. */
export async function undoRewind(h: ReplayHost): Promise<UndoOutcome> {
  const u = undoable(h.state);
  if (!u) return { ok: false, error: "There is no rewind to undo." };
  let ok = false;
  let saved: Conversation;
  try {
    saved = await h.editConv((c) => {
      if (c.activeBranchId !== u.branchId || c.items.length !== u.itemCount) return false;
      if (!switchBranch(c, u.parentBranchId)) return false;
      c.branches = (c.branches ?? []).filter((b) => b.id !== u.branchId);
      if (!u.hadBranches && c.branches.length <= 1) {
        delete c.branches;
        delete c.activeBranchId;
      }
      ok = true;
    });
  } catch (e) {
    return { ok: false, error: errText(e) };
  }
  h.set({ replayUndo: undefined });
  if (!ok) return { ok: false, error: "The chat changed since the rewind, so it was left as it is." };
  await h.open(saved.id);
  try {
    return { ok: true, files: await reapplyScopeFiles(h.platform, saved, u.files, u.changed, u.itemId) };
  } catch (e) {
    return { ok: true, files: { changed: [], skipped: [], errors: [errText(e)] } };
  }
}
