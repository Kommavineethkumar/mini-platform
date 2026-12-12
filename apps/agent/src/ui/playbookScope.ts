import type { Mini } from "@mini/sdk";
import type { CollabScope } from "@mini/types";

/** The local store is workspace-scoped; the Portal role and signed-in person can change without a chat navigation. */
export function playbookScopeKey(mini: Mini): string {
  const { context, collab } = mini;
  let scope: CollabScope | undefined;
  let available = true;
  try { scope = collab?.scope(); } catch { available = false; }
  return JSON.stringify([context?.account, context?.org, context?.workspace, context?.project,
    available, scope?.key, scope?.projectId, scope?.self?.id, scope?.role]);
}

export function watchPlaybookScope(mini: Mini, refresh: () => void): () => void {
  const offScope = mini.collab?.onScope?.(refresh);
  const offContext = mini.on?.("context", refresh);
  return () => { offScope?.(); offContext?.(); };
}
