// Kin (ROOMS-SPEC 3.8, "the Agent run that found it"): which chat a run may name as where a tab it opens came from.
//
// The Browser publishes a tab the Agent opened with a `found` link to the chat whose run opened it, so the sidebar's mark
// reads "Found by Ring buffers chat" and pulling the chat's thread lights its tabs. The Agent says which chat, ids only, on
// `browser.navigate.v1` (`kinFrom`, filled in by the guard, never by the model); the host stamps who the caller is.
import { roomOfContext, writeRoom } from "./memory/rooms";
import type { Run } from "./types";

/** The part of a run this reads. */
export type KinRun = Pick<Run, "conversationId" | "context" | "steps"> & { rootConversationId?: string };

const recOf = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
const marksPrivate = (v: unknown) => { const r = recOf(v); return !!r && (r.private === true || r.incognito === true); };

/**
 * Whether what a run found or opened may name it outside its chat: not a run walled in a Room (Customs tags the run with its
 * Room; the hallway is no Room), and not one that touched a private tab or ran Incognito (any step that says so). Pure.
 */
export function runMayName(run: Pick<KinRun, "context" | "steps">): boolean {
  if (writeRoom(roomOfContext(run.context))) return false;
  if (marksPrivate(run.context)) return false;
  return !(run.steps ?? []).some((s) => s.kind === "tool" && (marksPrivate(s.input) || marksPrivate(s.output)));
}

/**
 * The chat a tab this run opens came from: its chat's own sidebar row id (a sub-agent's root chat, which has the row), or
 * undefined when the run may not name it (`runMayName`). Ids only. Pure.
 */
export function chatKinOfRun(run: KinRun | undefined): string | undefined {
  if (!run || !runMayName(run)) return undefined;
  const id = (run.rootConversationId ?? run.conversationId ?? "").trim();
  return id || undefined;
}
