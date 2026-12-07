// Where bot work is possible: read from the scope the host gives this view, nothing else. The Work page asks on every
// render and the work controller (`controllerWork.ts`) asks before each portal call, so this stays pure and small enough
// to ship with the view while the controller loads on first use. It decides what the view offers; the portal decides
// what is allowed.
import type { Mini } from "@mini/sdk";

export interface TeamScope { account: string; org: string; owner: string; workspace: string }

/** The team scope this view is in, or `undefined` in a personal workspace or signed out. */
export function teamScope(mini: Mini): TeamScope | undefined {
  try {
    const s = (mini as Partial<Mini>).collab?.scope() as { kind?: string; account?: string; orgId?: string; workspaceId?: string; self?: { id?: string } } | undefined;
    if (!s || s.kind === "personal" || !s.account || !s.orgId || !s.self?.id) return undefined;
    return { account: s.account, org: s.orgId, owner: s.self.id, workspace: (s.workspaceId ?? "").split("/").pop() ?? "" };
  } catch {
    return undefined;
  }
}
