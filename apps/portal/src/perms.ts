// Who sees what. Pure data and helpers, no UI imports (unit-tested).

export type OrgRole = "owner" | "admin" | "approver" | "developer" | "member" | "guest";
export const ORG_ROLES: OrgRole[] = ["owner", "admin", "approver", "developer", "member", "guest"];

export const ROLE_LABEL: Record<OrgRole, string> = {
  owner: "Owner", admin: "Admin", approver: "Approver", developer: "Developer", member: "Member", guest: "Guest",
};
export const ROLE_BLURB: Record<OrgRole, string> = {
  owner: "Full control, including roles and the organisation itself.",
  admin: "Manages members, workspaces, policies and the catalog.",
  approver: "Decides high-risk agent requests and reviews catalog items.",
  developer: "Can use org apps and publish apps and recipes.",
  member: "Can use org apps and request new ones.",
  guest: "Sees the workspaces they are added to, and changes nothing there.",
};

/** What a person can do once they hold the role, finishing "Dana will …" (PTL-26). */
const ROLE_CONSEQUENCE: Record<OrgRole, string> = {
  owner: "have full control of the organisation, including roles and the organisation itself.",
  admin: "manage members, workspaces, policies and the catalog.",
  approver: "decide high-risk agent requests and review catalog items.",
  developer: "use org apps and publish apps and recipes.",
  member: "use org apps and request new ones.",
  guest: "only reach the workspaces they are added to.",
};
const ROLE_RANK: Record<OrgRole, number> = { owner: 5, admin: 4, approver: 3, developer: 2, member: 1, guest: 0 };
const withArticle = (label: string) => `${/^[AEIOU]/.test(label) ? "an" : "a"} ${label.toLowerCase()}`;

/**
 * The confirmation for one role change (PTL-26), asked for every change: "Make Dana an approver?" with what the new role
 * lets them do and, when the change takes something away, what they lose. Pure, so the wording is unit-tested.
 */
export function roleChangeReview(name: string, from: string, to: string): { title: string; body: string } {
  const next = isOrgRole(to) ? to : undefined;
  const prev = isOrgRole(from) ? from : undefined;
  const label = next ? ROLE_LABEL[next] : to;
  const title = `Make ${name} ${next ? withArticle(label) : label}?`;
  const gains = next ? `They will ${ROLE_CONSEQUENCE[next]}` : `Their role becomes ${label}.`;
  const loses = prev && next && ROLE_RANK[next] < ROLE_RANK[prev]
    ? ` They stop being ${withArticle(ROLE_LABEL[prev])} straight away${prev === "owner" ? ", and lose owner rights" : ""}.`
    : "";
  return { title, body: gains + loses };
}

/** Who may change an owner's role, make somebody an owner, or take an owner out: an owner, or whoever runs the portal. The portal refuses anybody else. */
export const mayChangeOwner = (role: string | undefined, isOperator: boolean) => role === "owner" || isOperator;
/** The same for one person: anybody who manages members may change those who are not owners. */
export const mayChangeMember = (role: string | undefined, isOperator: boolean, memberRole: unknown) => memberRole !== "owner" || mayChangeOwner(role, isOperator);

export function isOrgRole(r: unknown): r is OrgRole {
  return typeof r === "string" && (ORG_ROLES as string[]).includes(r);
}
export const isAdminRole = (r?: string) => r === "owner" || r === "admin";
/** Owner, admin and approver see the Admin group. */
export const seesAdminGroup = (r?: string) => r === "owner" || r === "admin" || r === "approver";

// ---------------------------------------------------------------- sections

export type SectionId =
  | "home" | "messages" | "projects" | "shared" | "announcements" | "knowledge" | "releases" | "rollouts" | "people" | "workspaces" | "thanks" | "teambots" | "compute" | "requests" | "controlroom" | "jointruns"
  | "overview" | "members" | "offboarding" | "groups" | "adminws" | "policies" | "appsettings" | "gateway" | "catalog" | "approvals" | "devices" | "audit" | "organisation"
  | "server";

/** One page of the Portal. `label` is its window title and its tab under a nav item (`nav.ts`), which owns the side nav. */
export interface SectionDef { id: SectionId; label: string; icon: string; group: "org" | "admin" | "operator" }

/**
 * Release readiness (P60) is hidden for the public beta: its UI is unproven (docs/release/EVIDENCE.md AH-54).
 * Off, it is left out of SECTIONS, so the nav (`sectionsFor`, and `navFor` built on it) never lists it and its route (`isSectionId`,
 * `canOpenSection`, used by deep links, `portal.open.v1` and the shell) refuses it. Set true to bring it back.
 * The section's code and the server's release decision routes are unchanged.
 */
export const RELEASE_READINESS_ENABLED = false;

const ALL_SECTIONS: SectionDef[] = [
  { id: "home", label: "Home", icon: "org", group: "org" },
  { id: "messages", label: "Messages", icon: "mail", group: "org" },
  { id: "projects", label: "Projects", icon: "kanban", group: "org" },
  { id: "shared", label: "Shared", icon: "book", group: "org" },
  { id: "announcements", label: "Announcements", icon: "megaphone", group: "org" },
  { id: "knowledge", label: "Knowledge", icon: "book", group: "org" },
  { id: "releases", label: "Release readiness", icon: "flag", group: "org" },
  { id: "rollouts", label: "App rollouts", icon: "box", group: "org" },
  { id: "people", label: "People", icon: "users", group: "org" },
  { id: "workspaces", label: "Workspaces", icon: "layers", group: "org" },
  { id: "thanks", label: "Thanks", icon: "star", group: "org" },
  { id: "teambots", label: "Team bots", icon: "zap", group: "org" },
  { id: "compute", label: "Shared compute", icon: "cpu", group: "org" },
  { id: "requests", label: "Requests", icon: "flag", group: "org" },
  { id: "controlroom", label: "Agent runs", icon: "zap", group: "org" },
  { id: "jointruns", label: "Runs with partners", icon: "layers", group: "org" },
  { id: "overview", label: "Overview", icon: "grid", group: "admin" },
  { id: "members", label: "Members", icon: "user", group: "admin" },
  { id: "offboarding", label: "Offboarding", icon: "logout", group: "admin" },
  { id: "groups", label: "Groups and roles", icon: "users", group: "admin" },
  { id: "adminws", label: "Workspaces", icon: "layers", group: "admin" },
  { id: "policies", label: "Policies", icon: "shield", group: "admin" },
  { id: "appsettings", label: "App settings", icon: "puzzle", group: "admin" },
  { id: "gateway", label: "AI budgets", icon: "cpu", group: "admin" },
  { id: "catalog", label: "Catalog", icon: "box", group: "admin" },
  { id: "approvals", label: "Approvals", icon: "hand", group: "admin" },
  { id: "devices", label: "Devices", icon: "laptop", group: "admin" },
  { id: "audit", label: "Activity", icon: "history", group: "admin" },
  { id: "organisation", label: "Organisation", icon: "gear", group: "admin" },
  { id: "server", label: "Server", icon: "server", group: "operator" },
];

/** Every section a user can reach. Hidden sections are not in it, so nothing can route to them. The side nav groups them (`nav.ts`). */
export const SECTIONS: SectionDef[] = ALL_SECTIONS.filter((s) => s.id !== "releases" || RELEASE_READINESS_ENABLED);

/** Admin sections an approver may open: they decide requests and read the audit log, nothing else. */
const APPROVER_SECTIONS: SectionId[] = ["overview", "catalog", "approvals", "audit"];

/** The sections a person may open. The side nav shows them grouped under nav items (`navFor` in `nav.ts`). */
export function sectionsFor(role: string | undefined, isOperator = false): SectionDef[] {
  return SECTIONS.filter((s) => {
    if (s.group === "org") return true;
    if (s.group === "operator") return isOperator;
    if (!seesAdminGroup(role)) return false;
    if (role === "approver") return APPROVER_SECTIONS.includes(s.id);
    return true;
  });
}

export function canOpenSection(id: SectionId, role: string | undefined, isOperator = false): boolean {
  return sectionsFor(role, isOperator).some((s) => s.id === id);
}

export function isSectionId(x: unknown): x is SectionId {
  return typeof x === "string" && SECTIONS.some((s) => s.id === x);
}

// ---------------------------------------------------------------- permission matrix (PORTAL_API.md "Effective permissions")

/** yes: allowed; no: not allowed; scoped: allowed inside a scope they manage (workspace admin, project manager); policy: only if the org policy allows. */
export type Cell = "yes" | "no" | "scoped" | "policy";

export interface Permission {
  id: string;
  group: string;
  label: string;
  who: Record<OrgRole, Cell>;
  /** Plain-language note about the rule, shown under the label. */
  note?: string;
}

const row = (owner: Cell, admin: Cell, approver: Cell, developer: Cell, member: Cell, guest: Cell): Record<OrgRole, Cell> => ({ owner, admin, approver, developer, member, guest });

export const PERMISSIONS: Permission[] = [
  { id: "members.manage", group: "People", label: "Manage members, invites and roles", who: row("yes", "yes", "no", "no", "no", "no") },
  { id: "workspaces.create", group: "Workspaces", label: "Create workspaces", who: row("yes", "yes", "no", "no", "no", "no") },
  { id: "projects.create", group: "Workspaces", label: "Create projects", who: row("yes", "yes", "no", "no", "scoped", "no"), note: "Workspace admins can create projects in their workspace." },
  { id: "listing.project", group: "Catalog", label: "Approve a listing for a project", who: row("yes", "yes", "no", "scoped", "scoped", "no"), note: "Project managers and workspace admins for their own scope." },
  { id: "listing.workspace", group: "Catalog", label: "Approve a listing for a workspace", who: row("yes", "yes", "no", "scoped", "scoped", "no"), note: "Workspace admins for their own workspace." },
  { id: "listing.org", group: "Catalog", label: "Approve a listing for the organisation", who: row("yes", "yes", "policy", "no", "no", "no"), note: "Approvers may if the publishing policy allows." },
  { id: "listing.public", group: "Catalog", label: "Approve a public listing", who: row("no", "no", "no", "no", "no", "no"), note: "Only the portal operator." },
  { id: "publish", group: "Catalog", label: "Publish (submit) an app", who: row("yes", "yes", "yes", "yes", "policy", "no"), note: "Everyone except guests; policy can restrict it to developers and above." },
  { id: "templates.edit", group: "Catalog", label: "Edit templates", who: row("yes", "yes", "no", "no", "no", "no") },
  { id: "gateway.manage", group: "Agent and policy", label: "Set up AI providers and budgets", who: row("yes", "yes", "no", "no", "no", "no"), note: "Every member can see the budget and their own spend." },
  { id: "compute.manage", group: "Agent and policy", label: "Run a shared compute pool and give teams shares of it", who: row("yes", "yes", "no", "no", "no", "no"), note: "Every non-guest member can submit and cancel their own team's jobs; nobody sees another team's inputs or results." },
  { id: "bots.publish", group: "Agent and policy", label: "Publish and edit team bots", who: row("yes", "yes", "no", "yes", "no", "no"), note: "Developers can change the bots they published; admins can change any." },
  { id: "policies.edit", group: "Agent and policy", label: "Edit and publish policies", who: row("yes", "yes", "no", "no", "no", "no") },
  { id: "agent.decide", group: "Agent and policy", label: "Decide high-risk agent requests", who: row("yes", "yes", "yes", "no", "no", "no"), note: "Requests routed to approvers; admin-routed ones need an admin." },
  { id: "audit.read", group: "Activity", label: "Read the activity log", who: row("yes", "yes", "yes", "no", "no", "no") },
  { id: "projects.read", group: "Collaboration", label: "View projects, roadmaps, milestones and check-ins", who: row("yes", "yes", "yes", "yes", "yes", "yes"), note: "Guests see only the workspaces and projects they are added to, read-only." },
  { id: "projects.manage", group: "Collaboration", label: "Edit project status, milestones and post check-ins", who: row("yes", "yes", "scoped", "scoped", "scoped", "no"), note: "Project managers and workspace admins edit milestones and status; non-guest members post check-ins." },
  { id: "skills.read", group: "Collaboration", label: "Read team skills and shared snapshots", who: row("yes", "yes", "yes", "yes", "yes", "yes"), note: "Snapshots shared to a workspace or project are for its members." },
  { id: "skills.publish", group: "Collaboration", label: "Publish a team skill", who: row("yes", "yes", "no", "yes", "no", "no"), note: "Each publish adds a version; members' agents get the latest." },
  { id: "skills.retract", group: "Collaboration", label: "Retract a team skill", who: row("yes", "yes", "no", "no", "no", "no") },
  { id: "snapshots.delete", group: "Collaboration", label: "Delete a shared snapshot", who: row("yes", "yes", "scoped", "scoped", "scoped", "scoped"), note: "Authors delete their own; workspace admins and project managers where it is shared." },
];

export function cellFor(role: string | undefined, permissionId: string): Cell {
  const p = PERMISSIONS.find((x) => x.id === permissionId);
  if (!p || !isOrgRole(role)) return "no";
  return p.who[role];
}
/** True only for an unconditional yes. */
export const can = (role: string | undefined, permissionId: string) => cellFor(role, permissionId) === "yes";
/** True when the role may do it at least in some scope or under some policy (the server decides the rest). */
export const mayTry = (role: string | undefined, permissionId: string) => cellFor(role, permissionId) !== "no";

export function permissionGroups(): { group: string; items: Permission[] }[] {
  const out: { group: string; items: Permission[] }[] = [];
  for (const p of PERMISSIONS) {
    let g = out.find((x) => x.group === p.group);
    if (!g) out.push((g = { group: p.group, items: [] }));
    g.items.push(p);
  }
  return out;
}

// ---------------------------------------------------------------- scoped roles

/** `viewer` reads the boards and writes nothing. */
export const WS_ROLES = ["admin", "member", "viewer"] as const;
export const PROJECT_ROLES = ["manager", "member", "viewer"] as const;
