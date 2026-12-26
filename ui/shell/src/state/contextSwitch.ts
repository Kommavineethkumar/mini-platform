// Cross-context `openView` (CONTRACT § 5): an app may ask to open a view in another workspace the person has, for
// example a project board in an org workspace while they are in Personal. Pure: the store does the switching.
import type { Context, ContextsTree } from "@mini/types";
import { isPersonalWorkspaceId } from "@mini/types/workspace";

const tail = (id: string) => { const i = id.lastIndexOf("/"); return i >= 0 ? id.slice(i + 1) : id; };
const same = (a: string | undefined, b: string | undefined) => (a || undefined) === (b || undefined);

/** Do two contexts name the same place? Missing and empty parts are equal. */
export function sameContext(a: Context | null | undefined, b: Context | null | undefined): boolean {
  if (!a || !b) return false;
  return a.workspace === b.workspace && same(a.account, b.account) && same(a.org, b.org) && same(a.project, b.project);
}

/**
 * The context in `tree` that `want` names, completed from the tree, or null when it is not one of the person's.
 * A local workspace matches by id. A portal workspace matches by its prefixed id (`acct_1/ws_2`) or bare id with
 * `account`; `org`, when given, must be its org. A project the tree does not list yet falls back to its workspace,
 * as the host does.
 */
export function resolveContext(tree: ContextsTree | null | undefined, want: Context | null | undefined): Context | null {
  if (!tree || !want || typeof want.workspace !== "string" || !want.workspace.trim()) return null;
  const ws = want.workspace.trim();
  if (isPersonalWorkspaceId(ws)) {
    if (want.account || want.org || want.project) return null;
    return tree.local.some((l) => l.id === ws) ? { workspace: ws } : null;
  }
  for (const a of tree.accounts ?? []) {
    if (want.account && want.account !== a.id) continue;
    const full = ws.startsWith(`${a.id}/`) ? ws : `${a.id}/${tail(ws)}`;
    if (!want.account && full !== ws && ws.includes("/")) continue; // prefixed for another account
    for (const o of a.orgs ?? []) {
      const node = o.workspaces?.find((w) => w.id === full);
      if (!node) continue;
      if (want.org && tail(want.org) !== tail(o.id)) return null;
      const project = want.project ? node.projects?.find((p) => tail(p.id) === tail(want.project!)) : undefined;
      return { account: a.id, org: o.id, workspace: node.id, ...(project ? { project: project.id } : {}) };
    }
  }
  return null;
}
