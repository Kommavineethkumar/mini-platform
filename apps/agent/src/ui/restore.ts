// Which chat was in front, per workspace, so reopening the Agent shows it again. Only the id is kept here: the transcript
// and each chat's unsent text are already stored (`store.getDraft`, `unsent.ts`). Nothing in this file sends or resumes.
import type { Kv } from "@mini/sdk";

/** The key before records were per workspace (the host's kv is workspace-scoped, so it still means "this workspace's"). */
export const LEGACY_LAST_CONV = "ui:lastConversation";

export const selectionKey = (workspace: string | undefined) => `${LEGACY_LAST_CONV}:${workspace ?? "local"}`;

type KvLike = Pick<Kv, "get" | "set" | "delete">;

type SelectionRead = { state: "found"; id: string } | { state: "absent" } | { state: "unavailable" };

/** A failed lookup is not absence. Only a confirmed empty workspace record permits the legacy fallback. */
export async function readSelection(kv: KvLike, workspace: string | undefined): Promise<SelectionRead> {
  for (const key of [selectionKey(workspace), LEGACY_LAST_CONV]) {
    try {
      const v = await kv.get<unknown>(key, workspace);
      if (typeof v === "string" && v) return { state: "found", id: v };
      if (v !== undefined && v !== null && v !== "") return { state: "unavailable" };
    } catch { return { state: "unavailable" }; }
  }
  return { state: "absent" };
}

/** Remember `id` as `workspace`'s chat in front. Guarded by the workspace, so a late write never lands in another one. */
export async function writeSelection(kv: KvLike, workspace: string | undefined, id: string): Promise<void> {
  await kv.set(selectionKey(workspace), id, workspace).catch(() => undefined);
}

/** Forget it (the chat is gone). */
export async function clearSelection(kv: KvLike, workspace: string | undefined): Promise<void> {
  await Promise.all([kv.delete(selectionKey(workspace), workspace).catch(() => undefined), kv.delete(LEGACY_LAST_CONV, workspace).catch(() => undefined)]);
}
