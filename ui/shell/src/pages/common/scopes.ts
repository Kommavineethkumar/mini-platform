// Install and publish scopes, derived from the contexts tree (pure, unit tested).
import type { AccountNode, ContextsTree, Scope, ScopeKind } from "@mini/types";

export interface ScopeOption {
  value: string;           // stable key: "user", "workspace:<id>", "project:<id>"
  scope: Scope;
  label: string;           // "Just me"
  hint: string;
  disabled?: string;       // reason shown when the active context does not allow it
}

export const scopeKey = (s: Scope) => (s.id ? `${s.kind}:${s.id}` : s.kind);
/** Value of the `scope` query parameter for uninstall (same `kind:id` form as `mini app publish --scope`). */
export const scopeParam = scopeKey;

const ADMIN = new Set(["owner", "admin"]);

interface Found { account?: AccountNode; orgRole?: string; orgName?: string; wsName?: string; wsRole?: string; local: boolean; projectName?: string; projectRole?: string; /** The open project is another workspace's, shared with this one. */ shared?: boolean }

/** Locate the active workspace (and project) in the tree. */
export function findActive(tree: ContextsTree | undefined): Found | undefined {
  if (!tree) return undefined;
  const a = tree.active;
  if (!a?.workspace) return undefined;
  const local = tree.local.find((w) => w.id === a.workspace);
  if (local) return { local: true, wsName: local.name };
  for (const acct of tree.accounts) {
    for (const org of acct.orgs) {
      for (const ws of org.workspaces) {
        if (ws.id === a.workspace) {
          const p = a.project ? ws.projects.find((x) => x.id === a.project) : undefined;
          return { local: false, account: acct, orgRole: org.role, orgName: org.name, wsName: ws.name, wsRole: ws.role, projectName: p?.name, projectRole: p?.role, shared: !!p?.sharedFrom };
        }
      }
    }
  }
  return { local: !a.account, wsName: a.workspace };
}

/** Scopes a person may install into from the active context (L2 "Install for"). */
export function installScopes(tree: ContextsTree | undefined): ScopeOption[] {
  const out: ScopeOption[] = [{ value: "user", scope: { kind: "user" }, label: "Just me", hint: "Only you, in every workspace on this computer." }];
  const f = findActive(tree);
  const a = tree?.active;
  if (!f || !a?.workspace) return out;
  const orgAdmin = ADMIN.has(f.orgRole ?? "");
  const wsAdmin = f.local || f.wsRole === "admin" || orgAdmin;
  out.push({
    value: `workspace:${a.workspace}`, scope: { kind: "workspace", id: a.workspace },
    label: "This workspace", hint: f.wsName ? `Everyone in ${f.wsName}.` : "Everyone in this workspace.",
    disabled: wsAdmin ? undefined : "Needs a workspace admin.",
  });
  if (a.project) {
    const pm = (f.shared ? orgAdmin : wsAdmin) || f.projectRole === "manager";
    out.push({
      value: `project:${a.project}`, scope: { kind: "project", id: a.project },
      label: "This project", hint: f.projectName ? `Everyone on ${f.projectName}.` : "Everyone on this project.",
      disabled: pm ? undefined : "Needs a project manager.",
    });
  }
  return out;
}

export function firstEnabled(opts: ScopeOption[]): ScopeOption | undefined {
  return opts.find((o) => !o.disabled);
}

/** Plain label for where an installed app lives. */
export function scopeLabel(scope: Scope, tree?: ContextsTree): string {
  switch (scope.kind) {
    case "user": return "Just me";
    case "public": return "Everyone";
    case "org": return orgName(tree, scope.id) ?? "Organisation";
    case "workspace": return workspaceName(tree, scope.id) ?? "Workspace";
    case "project": return projectName(tree, scope.id) ?? "Project";
  }
}

export function orgName(tree: ContextsTree | undefined, id?: string): string | undefined {
  if (!tree || !id) return undefined;
  for (const a of tree.accounts) for (const o of a.orgs) if (o.id === id) return o.name;
  return undefined;
}
export function workspaceName(tree: ContextsTree | undefined, id?: string): string | undefined {
  if (!tree || !id) return undefined;
  const l = tree.local.find((w) => w.id === id);
  if (l) return l.name;
  for (const a of tree.accounts) for (const o of a.orgs) for (const w of o.workspaces) if (w.id === id) return w.name;
  return undefined;
}
export function projectName(tree: ContextsTree | undefined, id?: string): string | undefined {
  if (!tree || !id) return undefined;
  for (const a of tree.accounts) for (const o of a.orgs) for (const w of o.workspaces) for (const p of w.projects) if (p.id === id) return p.name;
  return undefined;
}

/** Map of org / workspace / project id -> org id (for the Library scope filter). */
export function orgIndex(tree: ContextsTree | undefined): Record<string, string> {
  const m: Record<string, string> = {};
  for (const a of tree?.accounts ?? []) for (const o of a.orgs) {
    m[o.id] = o.id;
    for (const w of o.workspaces) { m[w.id] = o.id; for (const p of w.projects) m[p.id] = o.id; }
  }
  return m;
}

// ---------------------------------------------------------------- publish

export interface PublishScope { value: string; scope: Scope; label: string; hint: string; approver: string; disabled?: string }

/** Who must approve a listing at each scope (PORTAL_API.md roles table). */
export function approverFor(kind: ScopeKind): { who: string; needsApproval: boolean } {
  switch (kind) {
    case "user": return { who: "Nobody. It is private to you.", needsApproval: false };
    case "project": return { who: "A project manager, a workspace admin or an organisation admin.", needsApproval: true };
    case "workspace": return { who: "A workspace admin or an organisation admin.", needsApproval: true };
    case "org": return { who: "An organisation owner or admin.", needsApproval: true };
    case "public": return { who: "The portal operator.", needsApproval: true };
  }
}

/** Publish targets for one connected portal account: private, plus the orgs / workspaces / projects it holds. */
export function publishScopes(account: AccountNode | undefined): PublishScope[] {
  const out: PublishScope[] = [{ value: "user", scope: { kind: "user" }, label: "Just me (private)", hint: "Only you can install it.", approver: approverFor("user").who }];
  if (!account) return out;
  for (const org of account.orgs) {
    if (org.role === "guest") continue;
    out.push({ value: `org:${org.id}`, scope: { kind: "org", id: org.id }, label: `${org.name} (organisation)`, hint: "Everyone in the organisation can install it.", approver: approverFor("org").who, disabled: undefined });
    for (const ws of org.workspaces) {
      out.push({ value: `workspace:${ws.id}`, scope: { kind: "workspace", id: ws.id }, label: `${org.name} / ${ws.name}`, hint: "Members of this workspace can install it.", approver: approverFor("workspace").who });
      for (const p of ws.projects) {
        out.push({ value: `project:${p.id}`, scope: { kind: "project", id: p.id }, label: `${org.name} / ${ws.name} / ${p.name}`, hint: "Members of this project can install it.", approver: approverFor("project").who });
      }
    }
  }
  return out;
}

/** Whether the caller can approve their own submission at this scope (it is then approved at once). */
export function canSelfApprove(account: AccountNode | undefined, ps: PublishScope): boolean {
  if (ps.scope.kind === "user") return true;
  if (!account) return false;
  for (const org of account.orgs) {
    const admin = ADMIN.has(org.role);
    if (ps.scope.kind === "org" && org.id === ps.scope.id) return admin;
    for (const ws of org.workspaces) {
      if (ps.scope.kind === "workspace" && ws.id === ps.scope.id) return admin || ws.role === "admin";
      for (const p of ws.projects) {
        if (ps.scope.kind === "project" && p.id === ps.scope.id) return admin || (ws.role === "admin" && !p.sharedFrom) || p.role === "manager";
      }
    }
  }
  return false;
}
