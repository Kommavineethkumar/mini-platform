// Workspace kits, the screens' state: which kit dialog is open, which organisation the kits come from, and whether the
// person may publish. The kit's own logic lives in kitActions.ts / workspaceKit.ts; nothing here talks to the Portal.
import { signal } from "@preact/signals";
import { contexts } from "./store";
import type { KitTeam } from "./kitActions";

/** The publish dialog (an admin shares the workspace in front, or a saved recipe, as a kit). */
export const kitPublishOpen = signal(false);
/** The browse dialog (a teammate picks a kit, previews it and creates a workspace). */
export const kitBrowseOpen = signal(false);
/** The update dialog: the id of the workspace whose kit has a newer version to review. */
export const kitUpdateFor = signal<string | null>(null);

export interface KitTeamInfo extends KitTeam {
  orgName: string;
  /** Owners and admins publish kits; the Portal refuses anyone else, so the screen does not offer it. */
  admin: boolean;
}

/**
 * The organisation whose kits the person works with: the one the workspace in front belongs to, else the first
 * organisation of the first account they are signed in to. Null when they are not part of one.
 */
export function kitTeamInfo(): KitTeamInfo | null {
  const tree = contexts.value;
  if (!tree) return null;
  const find = (accountId?: string, orgId?: string) => {
    for (const a of tree.accounts) {
      if (accountId && a.id !== accountId) continue;
      const o = orgId ? a.orgs.find((x) => x.id === orgId) : a.orgs[0];
      if (o) return { account: a.id, org: o.id, orgName: o.name, admin: o.role === "owner" || o.role === "admin" };
    }
    return null;
  };
  const act = tree.active;
  return (act?.account && act.org ? find(act.account, act.org) : null) ?? find();
}

/** A name the Portal accepts for a kit: lower-case letters, digits, "-" and "_", starting with a letter or digit, at most 64. */
export const kitSlug = (s: string): string => s.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^[-_]+|[-_]+$/g, "").slice(0, 64);
