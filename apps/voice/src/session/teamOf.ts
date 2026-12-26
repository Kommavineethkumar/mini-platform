import type { Mini } from "@mini/sdk";
import { isPersonalWorkspaceId } from "@mini/types/workspace";
import { FIXES_KEY, fixesKeyFor } from "../core/wordFixes";

/** The team this frame is in, as one string that changes when a room has to be opened again; "" in a person's own workspace. */
export function teamOf(mini: Pick<Mini, "collab">): string {
  try {
    const s = mini.collab.scope();
    return s.kind === "personal" || !s.self ? "" : `${s.key} ${s.self.id}`;
  } catch { return ""; }
}

/** Where this person's own word fixes are kept, or null while it is not known whose they would be. */
export function ownFixesKey(mini: Pick<Mini, "collab" | "context">): string | null {
  if (isPersonalWorkspaceId(mini.context?.workspace)) return FIXES_KEY;
  try { const me = mini.collab.scope().self?.id; return me ? fixesKeyFor(me) : null; } catch { return null; }
}
