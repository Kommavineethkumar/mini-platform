import type { Mini } from "@mini/sdk";
import { isPersonalWorkspaceId } from "@mini/types/workspace";

/** Whose recordings these are: "" in a person's own workspace, their id in a team's, null while that is not known. */
export function ownRecordings(mini: Pick<Mini, "collab" | "context">): string | null {
  if (isPersonalWorkspaceId(mini.context?.workspace)) return "";
  try { return mini.collab.scope().self?.id ?? null; } catch { return null; }
}
