import type { BundleStatus } from "./catalogbundle";
// One place that knows the portal API. Every endpoint the app uses is a function here;
// every failure is a PortalError with words for people (see host.ts).
import { botLookOf, parseAddress, type OrgNotification } from "@mini/types";
import { mini, toPortalError, type PortalError } from "./host";
import type { IdpMapping, IdpPlan } from "./governance";
import type { AccessApplied, AccessChange, AccessNotice, AccessPreview, AccessReview, AccessReviewItem, AgentRequest, AppConfig, BotInput, EffectivePolicy, GatewayReconcile, GatewayRequest, GatewayRequestLog, GatewayView, Milestone, OrgAccess, OrgTask, Person, ProjectPatch, ProjectSummary, ProjectUpdate, ReviewDecision, Skill, SkillScope, SkillVersion, Snapshot, SnapshotMeta, SsoConfig, TeamBot, AppWithSettings, AuditRow, BoardTemplate, ConfigLevel, CatalogItem, Device, EffectiveItem, Invite, InviteCreated, Listing, Me, Member, Org, Overview, PackageInfo, PackageVersion, PolicyRowDto, Project, ProjectAccess, ScopeMember, Template, TemplateItem, Webhook, WebhookCreated, Workspace } from "./types";
import { normJob, normPools, type ComputeJob, type ComputePools } from "./compute";
import { normRun, type JointRun } from "./jointRun";
import { reviewsByEntry, snapshotMetaOf, type ReviewView } from "./collab";
import { normMyFederation, normOrgFederation } from "./federation";
import type { ExportPreview, IdentityMap, ImportReceipt, MoveBundle } from "./projectmove";
import { isAccessRemoved } from "./projectaccess";
import { normList, normOpened, normPreview, normRecord } from "./partnerShare";
import { activityDays, bare } from "./util";
import { impactApi } from "./policyImpact";
import type { LinkData, LinkListing } from "./portfolioLinks";
import { cleanQuery, normSearch, type ProjectSearch } from "./projectsearch";
import { entryUrlPath, normEntry, normHits, normStamp, normStatus, normTree, type Entry, type RepoStatus, type SearchHit, type Stamp, type Tree } from "./knowledge";

let account = "";
export const setAccount = (id: string) => { account = id; };
export const getAccount = () => account;

async function req<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  if (!account) throw toPortalError({ code: "not_found", message: "No portal account is active." });
  try {
    return (await mini.portal.request<T>(account, method, path, body)) as T;
  } catch (e) {
    throw toPortalError(e);
  }
}

const enc = encodeURIComponent;
function qs(o: Record<string, string | number | undefined | null>): string {
  const p = Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => `${enc(k)}=${enc(String(v))}`);
  return p.length ? `?${p.join("&")}` : "";
}

/** Lists come back as a bare array or wrapped in an object; accept both. */
export function asList<T>(raw: unknown, ...keys: string[]): T[] {
  if (Array.isArray(raw)) return raw as T[];
  if (raw && typeof raw === "object") {
    for (const k of [...keys, "items", "data", "results"]) {
      const v = (raw as any)[k];
      if (Array.isArray(v)) return v as T[];
    }
  }
  return [];
}

const num = (...vals: unknown[]): number => { for (const v of vals) if (typeof v === "number" && Number.isFinite(v)) return v; return 0; };

/** True when the portal does not have this route (an older portal): `404` or `405`, or `not_found` with no status. A removal is a `404` too, but the route is there. */
export function isMissingRoute(e: unknown): boolean {
  const p = toPortalError(e) as PortalError;
  if (isAccessRemoved(p)) return false;
  return p.status === 404 || p.status === 405 || (p.status === 0 && p.code === "not_found");
}
/** Run a call against a newer route; `null` when this portal does not have it, so the caller can fall back. */
export async function orMissing<T>(p: Promise<T>): Promise<T | null> {
  try { return await p; } catch (e) { if (isMissingRoute(e)) return null; throw e; }
}

// ---------------------------------------------------------------- me and organisations

export const me = () => req<Me>("GET", "/me");
export const org = async (o: string) => { const r: any = await req("GET", `/orgs/${enc(o)}`); return (r?.org ?? r) as Org; };
export const patchOrg = (o: string, body: { name?: string; color?: string | null; logoSvg?: string | null; sharedBots?: boolean | null }) => req("PATCH", `/orgs/${enc(o)}`, body);

// ---------------------------------------------------------------- members and invites

export function normMember(r: any): Member {
  const u = r?.user ?? {};
  return {
    userId: String(r?.userId ?? u.id ?? r?.id ?? ""),
    email: String(r?.email ?? u.email ?? ""),
    name: String(r?.name ?? u.name ?? r?.email ?? u.email ?? ""),
    role: r?.role ?? "member",
    status: r?.status ?? "active",
    joinedAt: r?.joinedAt,
    offboardAt: r?.offboardAt ?? undefined,
    transferTo: r?.transferTo ?? undefined,
    title: typeof r?.title === "string" && r.title ? r.title : null,
    managerUserId: typeof r?.managerUserId === "string" && r.managerUserId ? r.managerUserId : null,
  };
}
export async function members(o: string, f: { q?: string; role?: string } = {}): Promise<Member[]> {
  return asList<any>(await req("GET", `/orgs/${enc(o)}/members${qs({ q: f.q, role: f.role })}`), "members").map(normMember);
}
export const setMemberRole = (o: string, user: string, role: string) => req("PATCH", `/orgs/${enc(o)}/members/${enc(user)}`, { role });
export const offboardMember = (o: string, user: string, body: { transferTo: string; at?: number }) => req("POST", `/orgs/${enc(o)}/members/${enc(user)}/offboard`, body);
export const removeMember = (o: string, user: string) => req("DELETE", `/orgs/${enc(o)}/members/${enc(user)}`);
/** Title for an admin or the person themself; manager and role for admins. `null` clears the title or the manager. */
export const patchMember = (o: string, user: string, body: { role?: string; title?: string | null; managerUserId?: string | null }) =>
  req<any>("PATCH", `/orgs/${enc(o)}/members/${enc(user)}`, body).then((r) => normMember(r?.member ?? r));
/** The refusal of a manager that would make a reporting loop (its message names the loop). */
export const isManagerCycle = (e: unknown) => ((toPortalError(e) as PortalError).detail as any)?.code === "manager_cycle";

export function normPerson(r: any): Person {
  const str = (v: unknown) => (typeof v === "string" && v ? v : null);
  return {
    userId: String(r?.userId ?? ""), name: String(r?.name || r?.email || "Someone"),
    ...(typeof r?.email === "string" ? { email: r.email } : {}), ...(typeof r?.role === "string" ? { role: r.role } : {}),
    title: str(r?.title), managerUserId: str(r?.managerUserId), reports: num(r?.reports),
    teams: Array.isArray(r?.teams) ? r.teams.map((t: any) => ({ workspaceId: String(t?.workspaceId ?? ""), name: String(t?.name ?? ""), role: String(t?.role ?? "member"), lead: !!t?.lead })) : [],
  };
}
/** Every page of the people directory; `null` from a portal without it. */
export async function people(o: string): Promise<Person[] | null> {
  const out: Person[] = [];
  let cursor: string | null = null;
  // a few hundred people is one page; the bound only stops a portal that never ends the list
  for (let page = 0; page < 100; page++) {
    const r: any = await orMissing(req("GET", `/orgs/${enc(o)}/people${qs({ limit: 500, cursor })}`));
    if (r === null) return null;
    out.push(...asList<any>(r, "people").map(normPerson));
    cursor = typeof r?.nextCursor === "string" && r.nextCursor ? r.nextCursor : null;
    if (!cursor) break;
  }
  return out;
}

export async function invites(o: string): Promise<Invite[]> {
  const now = Date.now();
  return asList<Invite>(await req("GET", `/orgs/${enc(o)}/invites`), "invites").map((i) => ({
    ...i,
    workspaceIds: i.workspaceIds ?? [],
    state: i.state ?? (i as any).status ?? (i.revokedAt ? "revoked" : i.acceptedAt ? "accepted" : i.expiresAt && i.expiresAt <= now ? "expired" : "pending"),
  }));
}
/** `projectIds` (newer portals) joins the person to those projects as a member when they accept. */
export async function createInvite(o: string, body: { email: string; role: string; workspaceIds: string[]; projectIds?: string[]; expiresInDays: number; message?: string }): Promise<InviteCreated> {
  const r: any = await req("POST", `/orgs/${enc(o)}/invites`, body);
  return { email: body.email, invite: r?.invite, token: r?.token, url: r?.url ?? undefined };
}
export const revokeInvite = (o: string, id: string) => req("DELETE", `/orgs/${enc(o)}/invites/${enc(id)}`);

// ---------------------------------------------------------------- workspaces and projects

export const workspaces = async (o: string) => asList<Workspace>(await req("GET", `/orgs/${enc(o)}/workspaces`), "workspaces");
export const createWorkspace = (o: string, body: { name: string; slug: string }) => req<any>("POST", `/orgs/${enc(o)}/workspaces`, body).then((r): Workspace => r?.workspace ?? r);
export const patchWorkspace = (ws: string, body: { name?: string; slug?: string; description?: string; leadUserId?: string | null }) => req<any>("PATCH", `/workspaces/${enc(ws)}`, body).then((r): Workspace => r?.workspace ?? r);
export const deleteWorkspace = (ws: string) => req("DELETE", `/workspaces/${enc(ws)}`);
export const projects = async (ws: string) => asList<Project>(await req("GET", `/workspaces/${enc(ws)}/projects`), "projects");
export const createProject = (ws: string, body: { name: string; slug: string }) => req<any>("POST", `/workspaces/${enc(ws)}/projects`, body).then((r): Project => r?.project ?? r);
export const patchProject = (p: string, body: ProjectPatch) => req<any>("PATCH", `/projects/${enc(p)}`, body).then((r): Project => r?.project ?? r);

// ---------------------------------------------------------------- moving a project to another portal (Prompt 37)

export const previewProjectExport = (p: string) => req<ExportPreview>("GET", `/projects/${enc(p)}/export`);
export const exportProject = (p: string, artifactIds: string[]) => req<MoveBundle>("POST", `/projects/${enc(p)}/export`, { artifactIds });
export const importProject = (ws: string, body: { bundle: MoveBundle; identityMap: IdentityMap; name?: string }) => req<ImportReceipt>("POST", `/workspaces/${enc(ws)}/project-imports`, body);

// ---------------------------------------------------------------- project management (migration 9)

export function normSummary(r: any): ProjectSummary {
  const t = r?.tasks ?? {}, m = r?.milestones ?? {};
  return {
    project: (r?.project ?? {}) as Project,
    lead: r?.lead && typeof r.lead === "object" ? r.lead : null,
    memberCount: num(r?.memberCount),
    tasks: { total: num(t.total), open: num(t.open), done: num(t.done), overdue: num(t.overdue), blocked: num(t.blocked), byColumn: Array.isArray(t.byColumn) ? t.byColumn : [] },
    milestones: { open: num(m.open), closed: num(m.closed), nextDue: typeof m.nextDue === "string" && m.nextDue ? m.nextDue : null },
    latestUpdate: r?.latestUpdate && typeof r.latestUpdate === "object" ? normUpdate(r.latestUpdate) : null,
  };
}
/** The server's project rollups for a workspace; `null` from a portal without the route (the caller rolls up tasks). */
export async function projectSummaries(ws: string): Promise<ProjectSummary[] | null> {
  const r = await orMissing(req("GET", `/workspaces/${enc(ws)}/projects/summary`));
  return r === null ? null : asList<any>(r, "projects", "summaries").map(normSummary);
}

export function normMilestone(r: any): Milestone {
  return {
    ...r,
    id: String(r?.id ?? ""), title: String(r?.title ?? ""), status: r?.status === "closed" ? "closed" : "open",
    dueDate: typeof r?.dueDate === "string" && r.dueDate ? r.dueDate : null,
    projectId: r?.projectId ?? null, totalTasks: num(r?.totalTasks), doneTasks: num(r?.doneTasks),
  };
}
export const milestones = async (p: string) => asList<any>(await req("GET", `/projects/${enc(p)}/milestones`), "milestones").map(normMilestone);
export const workspaceMilestones = async (ws: string) => asList<any>(await req("GET", `/workspaces/${enc(ws)}/milestones`), "milestones").map(normMilestone);
export const createMilestone = (p: string, body: { title: string; description?: string; dueDate?: string }) => req<any>("POST", `/projects/${enc(p)}/milestones`, body).then((r) => normMilestone(r?.milestone ?? r));
export const patchMilestone = (id: string, body: { title?: string; description?: string | null; dueDate?: string | null; status?: "open" | "closed" }) => req<any>("PATCH", `/milestones/${enc(id)}`, body).then((r) => normMilestone(r?.milestone ?? r));
export const deleteMilestone = (id: string) => req("DELETE", `/milestones/${enc(id)}`);

export function normUpdate(r: any): ProjectUpdate {
  return { ...r, id: String(r?.id ?? ""), health: String(r?.health ?? "on_track"), body: String(r?.body ?? ""), title: r?.title ?? null, author: r?.author && typeof r.author === "object" ? r.author : null, createdAt: num(r?.createdAt) };
}
export const projectUpdates = async (p: string, limit = 50) => asList<any>(await req("GET", `/projects/${enc(p)}/updates${qs({ limit })}`), "updates").map(normUpdate);
/** Credentials in the text are refused with `400` and `detail.code: "secret_detected"` (see `isSecretDetected`). `syncProjectHealth: false` keeps `project.health` reserved for explicit manager overrides (owner decision 3). */
export const postProjectUpdate = (p: string, body: { health: string; title?: string; body: string }) => req<any>("POST", `/projects/${enc(p)}/updates`, { syncProjectHealth: false, ...body }).then((r) => normUpdate(r?.update ?? r));
export const deleteProjectUpdate = (id: string) => req("DELETE", `/project-updates/${enc(id)}`);
export const isSecretDetected = (e: unknown) => { const d = (toPortalError(e) as PortalError).detail as any; return d?.code === "secret_detected" || d?.reason === "secret_detected"; };
export const deleteProject = (p: string) => req("DELETE", `/projects/${enc(p)}`);

export function normScopeMember(r: any): ScopeMember {
  const u = r?.user ?? {};
  return { userId: String(r?.userId ?? u.id ?? r?.id ?? ""), email: String(r?.email ?? u.email ?? ""), name: String(r?.name ?? u.name ?? r?.email ?? ""), role: String(r?.role ?? "member") };
}
export type MemberScopeKind = "workspace" | "project";
const scopePath = (k: MemberScopeKind, id: string) => (k === "workspace" ? `/workspaces/${enc(id)}/members` : `/projects/${enc(id)}/members`);
export async function scopeMembers(k: MemberScopeKind, id: string): Promise<ScopeMember[]> {
  return asList<any>(await req("GET", scopePath(k, id)), "members").map(normScopeMember);
}
/** PUT replaces the member list of the scope. */
export const putScopeMembers = (k: MemberScopeKind, id: string, list: { userId: string; role: string }[]) => req("PUT", scopePath(k, id), { members: list.map((m) => ({ userId: m.userId, role: m.role })) });
/** Adds one person or changes their role; asking for what is already there changes nothing. `null` from a portal without the route. */
export const addScopeMember = async (k: MemberScopeKind, id: string, userId: string, role: string): Promise<ScopeMember[] | null> => {
  const r = await orMissing(req("POST", scopePath(k, id), { userId, role }));
  return r === null ? null : asList<any>(r, "members").map(normScopeMember);
};
/** Removes one person (a no-op when they are not there). `null` from a portal without the route. */
export const removeScopeMember = async (k: MemberScopeKind, id: string, userId: string): Promise<ScopeMember[] | null> => {
  const r = await orMissing(req("DELETE", `${scopePath(k, id)}/${enc(userId)}`));
  return r === null ? null : asList<any>(r, "members").map(normScopeMember);
};

// ---------------------------------------------------------------- catalog, listings, packages

export function normCatalog(r: any): CatalogItem {
  const p = r?.package ?? {};
  return {
    packageId: String(r?.packageId ?? r?.id ?? p.id ?? ""),
    version: String(r?.version ?? ""),
    name: String(r?.name ?? p.name ?? r?.packageId ?? ""),
    description: r?.description ?? p.description,
    category: r?.category ?? p.category,
    availability: r?.availability,
    scopeKind: r?.scopeKind ?? r?.scope?.kind,
    scopeId: r?.scopeId ?? r?.scope?.id,
    iconSvg: r?.icon ?? r?.iconSvg ?? p.iconSvg,
    approvedAt: r?.publishedAt ?? r?.decidedAt ?? r?.approvedAt ?? r?.requestedAt,
  };
}
export async function catalog(f: { org: string; workspace?: string; project?: string; q?: string }): Promise<CatalogItem[]> {
  return asList<any>(await req("GET", `/catalog${qs({ org: f.org, workspace: f.workspace, project: f.project, q: f.q })}`), "listings", "catalog").map(normCatalog);
}
export const catalogBundle = async (): Promise<BundleStatus> => (await req("GET", "/catalog/bundle")) as BundleStatus;
export const pkg = async (id: string) => { const r: any = await req("GET", `/packages/${enc(id)}`); return (r?.package ?? r) as PackageInfo; };
export async function packageVersions(id: string): Promise<PackageVersion[]> {
  return asList<PackageVersion>(await req("GET", `/packages/${enc(id)}/versions`), "versions");
}
const idOf = (x: any): string => (typeof x === "string" ? x : x?.id ?? "");
/** Listings carry the people as {id,name,email}; the app works with ids and keeps the names. */
export function normListing(r: any): Listing {
  return {
    ...r,
    scopeKind: r.scopeKind ?? r.scope?.kind, scopeId: r.scopeId ?? r.scope?.id, scopeName: r.scope?.name,
    requestedBy: idOf(r.requestedBy), requestedByName: r.requestedBy?.name,
    decidedBy: idOf(r.decidedBy) || null, decidedByName: r.decidedBy?.name,
  };
}
export async function pendingListings(o: string): Promise<Listing[]> {
  return asList<any>(await req("GET", `/listings/pending${qs({ org: o })}`), "listings").map(normListing);
}
export async function orgListings(o: string, status?: string): Promise<Listing[]> {
  return asList<any>(await req("GET", `/orgs/${enc(o)}/listings${qs({ status })}`), "listings").map(normListing);
}
export const decideListing = (id: string, body: { decision: "approve" | "reject" | "block"; note?: string; availability?: "available" | "required" }) => req("POST", `/listings/${enc(id)}/decide`, body);
export const withdrawListing = (id: string) => req("POST", `/listings/${enc(id)}/withdraw`);

// ---------------------------------------------------------------- staged app rollouts

export type RolloutStage = "pilot" | "paused" | "broad" | "stopped" | "rolledBack";
export type RolloutAction = "promote" | "pause" | "resume" | "stop" | "rollback";
export interface RolloutCheck { workspaceId: string; ok: boolean; note: string | null; by: string; at: number }
export interface Rollout {
  id: string; subject: { kind: string; id: string }; fromVersion: string | null; toVersion: string; stage: RolloutStage;
  pilots: { workspaceId: string; name: string | null; check: RolloutCheck | null }[];
  readyToPromote: boolean; waitingOn: string[]; history: { stage: RolloutStage; by: string; at: number; note: string | null }[];
}
export const rollouts = async (o: string) => asList<Rollout>(await req("GET", `/orgs/${enc(o)}/rollouts`), "rollouts");
export const createRollout = (o: string, body: { subject: { kind: "app"; id: string }; toVersion: string; fromVersion?: string; pilotWorkspaces: string[]; note?: string }) => req("POST", `/orgs/${enc(o)}/rollouts`, body);
export const reportRolloutCheck = (id: string, body: { workspaceId: string; ok: boolean; note?: string }) => req("POST", `/rollouts/${enc(id)}/checks`, body);
export const changeRolloutStage = (id: string, action: RolloutAction, note?: string) => req("POST", `/rollouts/${enc(id)}/${action}`, note ? { note } : {});

// ---------------------------------------------------------------- templates

export function normTemplate(r: any): Template {
  return { id: r.id, orgId: r.orgId, scopeKind: r.scopeKind, scopeId: r.scopeId, name: r.name ?? "", items: asList<TemplateItem>(r.items ?? r.itemsJson ?? []).map((i) => ({ packageId: i.packageId, version: i.version, required: !!i.required })), updatedAt: r.updatedAt };
}
export async function templates(o: string): Promise<Template[]> {
  return asList<any>(await req("GET", `/orgs/${enc(o)}/templates`), "templates").map(normTemplate);
}
export const createTemplate = (o: string, body: { scopeKind: string; scopeId: string; name: string; items: TemplateItem[] }) => req("POST", `/orgs/${enc(o)}/templates`, body);
/** The server only lets a template's name and items change. */
export const putTemplate = (id: string, body: { name: string; items: TemplateItem[] }) => req("PUT", `/templates/${enc(id)}`, body);
export const deleteTemplate = (id: string) => req("DELETE", `/templates/${enc(id)}`);
export async function effectiveTemplate(o: string, workspace?: string): Promise<EffectiveItem[]> {
  const r: any = await req("GET", `/orgs/${enc(o)}/templates/effective${qs({ workspace })}`);
  return asList<any>(r, "apps", "installs", "packages").map((i) => ({ packageId: String(i.packageId ?? i.id ?? ""), version: i.version, required: !!i.required || i.availability === "required", name: i.name }));
}

// ---------------------------------------------------------------- policies

export async function policies(o: string): Promise<PolicyRowDto[]> {
  const r: any = await req("GET", `/orgs/${enc(o)}/policies`);
  const out: PolicyRowDto[] = [];
  for (const e of asList<any>(r, "policies")) {
    if (e && "published" in e || e && "draft" in e) {
      // { area, published: Policy|null, draft: Policy|null }
      for (const p of [e.published, e.draft]) if (p) out.push({ ...p, area: p.area ?? e.area });
    } else if (e?.area) out.push(e);
  }
  return out;
}
export const saveDraftPolicy = (o: string, area: string, json: unknown) => req("PUT", `/orgs/${enc(o)}/policies/${enc(area)}`, { json });
export const publishPolicy = (o: string, area: string, note?: string) => req("POST", `/orgs/${enc(o)}/policies/${enc(area)}/publish`, note ? { note } : {});
/** Impact preview of the Agent policy draft (Prompt 57): simulation only, nothing is dispatched. */
export const policyImpact = impactApi(req);

// ---------------------------------------------------------------- agent requests, audit, devices

export async function agentRequests(o: string, status?: string): Promise<AgentRequest[]> {
  return asList<AgentRequest>(await req("GET", `/orgs/${enc(o)}/agent-requests${qs({ status })}`), "requests");
}
export const decideAgentRequest = (id: string, body: { decision: "allow" | "deny"; note?: string }) => req("POST", `/agent-requests/${enc(id)}/decide`, body);

// Control room for shared Agent runs (Prompt 56). Pausing stops new dispatch only; it never undoes work already claimed, running or finished.
export interface ControlRun {
  taskId: string; title: string; team: { id: string; name: string } | null; assignee: string | null; parentId: string | null;
  state: string; step: string; outcome: "finished" | "failed" | "in_flight" | "unknown" | "waiting" | "not_started"; note: string;
  pendingDecision: { kind: string; text: string } | null; lastProgressAt: number; heldByDevice: boolean;
}
export interface ControlState { paused: boolean; revision: number; reason?: string; pausedBy?: { id: string; name: string } | null; pausedAt?: number | null; resumedBy?: { id: string; name: string } | null; resumedAt?: number | null }
export interface ControlOrder {
  id: string; title: string | null; team: { id: string; name: string } | null; rootVisible: boolean; paused: boolean; revision: number;
  control: ControlState; canIntervene: boolean; cannotInterveneBecause: string | null; runs: ControlRun[]; hiddenRuns: number;
  counts: Record<string, number>; limits: string;
}
export async function controlRoom(o: string): Promise<ControlOrder[]> {
  return asList<ControlOrder>(await req("GET", `/orgs/${enc(o)}/control-room`), "orders");
}
export async function taskControl(id: string): Promise<ControlOrder> {
  const r = await req<{ order: ControlOrder }>("GET", `/tasks/${enc(id)}/control`);
  return r.order;
}
export const pauseDispatch = (id: string, body: { revision: number; reason: string }) => req("POST", `/tasks/${enc(id)}/control/pause`, body);
export const resumeDispatch = (id: string, body: { revision: number; reviewed: boolean }) => req("POST", `/tasks/${enc(id)}/control/resume`, body);

/** The server clamps `limit` to 1–1000 (default 100); the Audit section asks for AUDIT_LIMIT. */
export const AUDIT_LIMIT = 300;
export const AUDIT_MAX = 1000;
export interface AuditFilter { actor?: string; action?: string; target?: string; since?: number; limit?: number }
/** `target` is filtered by newer portals; older ones ignore it (the Audit section filters the loaded rows too). */
export async function audit(o: string, f: AuditFilter = {}): Promise<AuditRow[]> {
  const limit = Math.min(AUDIT_MAX, Math.max(1, f.limit ?? 200));
  return asList<AuditRow>(await req("GET", `/orgs/${enc(o)}/audit${qs({ actor: f.actor, action: f.action, target: f.target, since: f.since, limit })}`), "events", "audit");
}
/** Rows the server-side export returns at most. */
export const AUDIT_EXPORT_MAX = 10_000;
/** Server-side CSV of the filtered audit log (`GET /orgs/{o}/audit.csv`); `null` from a portal without it. */
export async function auditCsvExport(o: string, f: AuditFilter = {}): Promise<string | null> {
  const limit = Math.min(AUDIT_EXPORT_MAX, Math.max(1, f.limit ?? AUDIT_EXPORT_MAX));
  const r: any = await orMissing(req("GET", `/orgs/${enc(o)}/audit.csv${qs({ actor: f.actor, action: f.action, target: f.target, since: f.since, limit })}`));
  if (r === null) return null;
  if (typeof r === "string") return r;
  return typeof r?.csv === "string" ? r.csv : null;
}

export async function devices(o: string): Promise<Device[]> {
  return asList<any>(await req("GET", `/orgs/${enc(o)}/devices`), "devices").map((d) => ({ ...d, ownerName: d.ownerName ?? d.user?.name ?? d.userName }));
}
export const approveDevice = (o: string, id: string) => req("POST", `/orgs/${enc(o)}/devices/${enc(id)}/approve`);
export const revokeDevice = (o: string, id: string) => req("POST", `/orgs/${enc(o)}/devices/${enc(id)}/revoke`);

// ---------------------------------------------------------------- overview and operator

/** GET /orgs/{org}/overview: members {active,...}, invited, devices {total, byStatus}, pendingApprovals {total,...}, listings by status, activity [{day,count}]. */
export function normOverview(r: any): Overview {
  const m = r?.members, d = r?.devices, pa = r?.pendingApprovals;
  const act = Array.isArray(r?.activity) ? r.activity : [];
  return {
    members: num(typeof m === "object" ? m?.active : m),
    invited: num(r?.invited),
    devices: num(typeof d === "object" ? d?.total : d),
    devicesWaiting: num(d?.byStatus?.pending),
    approvals: num(typeof pa === "object" ? pa?.total : pa),
    listings: (r?.listings && typeof r.listings === "object" ? r.listings : {}) as Record<string, number>,
    activity: activityDays(act, Math.max(2, Math.ceil(act.length / 7))),
    raw: r,
  };
}
export const overview = async (o: string) => normOverview(await req("GET", `/orgs/${enc(o)}/overview`));
export const adminStats = () => req<Record<string, unknown>>("GET", "/admin/stats");
export type HealthStatus = "healthy" | "degraded" | "down" | "stale" | "unknown";
export interface HealthComponent { id: string; label: string; affectedWorkflow: string; status: HealthStatus; observedAt: number | null; ageMs: number | null; detail: string; nextCheck: string }
export interface HealthReport { generatedAt: number; overall: "healthy" | "attention"; attention: string[]; components: HealthComponent[] }
export const adminHealthExport = () => req<Record<string, unknown>>("GET", "/admin/health/export");
export const adminSetBackupPolicy = (backupMaxAgeHours: number) => req<{ backupMaxAgeHours: number }>("PUT", "/admin/health/policy", { backupMaxAgeHours });
export const adminHealth = () => req<HealthReport>("GET", "/admin/health");
export const adminOrgs = async () => asList<any>(await req("GET", "/admin/orgs"), "orgs");

export { bare };

// ---------------------------------------------------------------- app settings

export const orgApps = async (o: string) => asList<AppWithSettings>(await req("GET", `/orgs/${enc(o)}/apps`), "apps");
/** Effective settings of an app at an organisation, a workspace (`workspace`) or a project (`project`). */
export const appConfig = (o: string, appId: string, scope: { workspace?: string; project?: string } = {}) =>
  req<AppConfig>("GET", `/orgs/${enc(o)}/apps/${enc(appId)}/config${qs({ workspace: scope.workspace, project: scope.project })}`);
/** Sets keys at one level; a `null` value clears the key there so it is inherited again. */
export const putAppConfig = (level: ConfigLevel, id: string, appId: string, values: Record<string, unknown>) =>
  req<AppConfig>("PUT", `${level === "org" ? "/orgs" : level === "workspace" ? "/workspaces" : "/projects"}/${enc(id)}/apps/${enc(appId)}/config`, { values });

export const boardTemplates = async (o: string) => asList<BoardTemplate>(await req("GET", `/orgs/${enc(o)}/board-templates`), "templates");
export const applyBoardTemplate = (o: string, templateId: string, body: { level: ConfigLevel; workspaceId?: string; projectId?: string; moveTasks?: boolean; resetBelow?: boolean; dryRun?: boolean }) =>
  req<any>("POST", `/orgs/${enc(o)}/board-templates/${enc(templateId)}/apply`, body);

// ---------------------------------------------------------------- collaboration: tasks, snapshots, skills, published policy

/** Tasks across every board the caller can read (`GET /orgs/{o}/tasks`). */
export async function orgTasks(o: string, f: { assignee?: string; column?: string; label?: string; q?: string } = {}): Promise<OrgTask[]> {
  return asList<any>(await req("GET", `/orgs/${enc(o)}/tasks${qs(f)}`), "tasks").map(normTask);
}
export function normTask(r: any): OrgTask {
  const ws = r?.scope?.workspace, pr = r?.scope?.project;
  return {
    ...r,
    id: String(r?.id ?? ""),
    title: String(r?.title ?? ""),
    workspaceId: String(r?.workspaceId ?? ws?.id ?? ""),
    projectId: r?.projectId ?? pr?.id ?? null,
    done: !!r?.done,
    labels: Array.isArray(r?.labels) ? r.labels : [],
    due: typeof r?.due === "string" && r.due ? r.due : null,
    assignee: parseAddress(r?.assignee),
    assigneeLabel: typeof r?.assigneeLabel === "string" && r.assigneeLabel ? r.assigneeLabel : null,
  };
}

/** The portfolios this person leads or may view (`GET /orgs/{org}/portfolios`): id, name and role, nothing more. */
export const portfolios = async (o: string) => asList<LinkListing>(await req("GET", `/orgs/${enc(o)}/portfolios`), "portfolios");
/** One portfolio as the caller may see it: the lead's full view or the limited viewer's. */
export const portfolio = (id: string) => req<LinkData>("GET", `/portfolios/${enc(id)}`);

export async function snapshots(o: string, f: { kind?: string; workspace?: string; project?: string; mine?: boolean; limit?: number; before?: number } = {}): Promise<SnapshotMeta[]> {
  return asList<unknown>(await req("GET", `/orgs/${enc(o)}/snapshots${qs({ kind: f.kind, workspace: f.workspace, project: f.project, mine: f.mine ? 1 : undefined, limit: f.limit, before: f.before })}`), "snapshots").map(snapshotMetaOf);
}
/** `GET /snapshots/{id}` answers `{ snapshot, content, readOnly }`: the body is the `content`. */
export const snapshot = async (id: string) => { const r: any = await req("GET", `/snapshots/${enc(id)}`); return { ...snapshotMetaOf(r?.snapshot ?? r), body: r?.content ?? r?.body } as Snapshot; };
/**
 * Teammates' reviews of one research packet. A review is its own `note` snapshot in the packet's project (the Browser
 * writes it), so reading them is the ordinary snapshot list the caller is already allowed to see: nobody gets to see a
 * review of a packet they cannot open. At most 50 notes are read, newest first.
 */
export async function packetReviews(org: string, projectId: string, packetId: string, max = 50): Promise<Map<number, ReviewView[]>> {
  const metas = await snapshots(org, { kind: "note", project: projectId, limit: max });
  const bodies = await Promise.all(metas.map((m) => snapshot(m.id).then((s) => ({ id: m.id, authorId: m.authorId, authorName: m.authorName, createdAt: m.createdAt, body: s.body }), () => null)));
  return reviewsByEntry(packetId, bodies.filter((b): b is NonNullable<typeof b> => !!b));
}
/** Search this project (Prompt 24): its shared task titles, published notes and research packets only. `404` without access. */
export const projectSearch = async (p: string, q: string): Promise<ProjectSearch> => normSearch(await req("GET", `/projects/${enc(bare(p))}/search${qs({ q: cleanQuery(q) })}`), p);
/** One task through the normal checks (`GET /tasks/{id}`). */
export const task = async (id: string): Promise<OrgTask> => { const r: any = await req("GET", `/tasks/${enc(id)}`); return normTask(r?.task ?? r); };
export const deleteSnapshot = (id: string) => req("DELETE", `/snapshots/${enc(id)}`);
/** `POST /orgs/{o}/snapshots/{id}/pin`: pin a project-scoped snapshot to its project's home, or unpin it (Prompt 21). */
export const pinSnapshot = async (o: string, id: string, pinned: boolean) => {
  const r: any = await req("POST", `/orgs/${enc(o)}/snapshots/${enc(id)}/pin`, { pinned });
  return { snapshot: (r?.snapshot ?? r) as SnapshotMeta, changed: !!r?.changed };
};

export const skills = async (o: string) => asList<Skill>(await req("GET", `/orgs/${enc(o)}/skills`), "skills");
/** The base path of a scope's skills: org, workspace or project (owner decision 4). */
export const skillBase = (o: string, scope: SkillScope) => scope.kind === "org" ? `/orgs/${enc(o)}/skills` : scope.kind === "workspace" ? `/workspaces/${enc(scope.id)}/skills` : `/projects/${enc(scope.id)}/skills`;
/** Skills published for one scope; `null` from a portal that has only organisation skills. */
export async function scopedSkills(o: string, scope: SkillScope): Promise<Skill[] | null> {
  if (scope.kind === "org") return (await skills(o)).map((k) => ({ ...k, scope }));
  const r = await orMissing(req("GET", skillBase(o, scope)));
  return r === null ? null : asList<Skill>(r, "skills").map((k) => ({ ...k, scope: (k.scope as SkillScope | undefined) ?? scope }));
}
export const scopedSkill = async (o: string, scope: SkillScope, name: string, version?: number) => { const r: any = await req("GET", `${skillBase(o, scope)}/${enc(name)}${qs({ version })}`); return { ...(r?.skill ?? r), scope } as Skill; };
export const scopedSkillVersions = async (o: string, scope: SkillScope, name: string) => asList<SkillVersion>(await req("GET", `${skillBase(o, scope)}/${enc(name)}/versions`), "versions");
export const publishScopedSkill = async (o: string, scope: SkillScope, body: { name: string; description?: string; body: string }) => { const r: any = await req("POST", skillBase(o, scope), body); return { ...(r?.skill ?? r), scope } as Skill; };
export const retractScopedSkill = (o: string, scope: SkillScope, name: string) => req("DELETE", `${skillBase(o, scope)}/${enc(name)}`);
export const skill = async (o: string, name: string, version?: number) => { const r: any = await req("GET", `/orgs/${enc(o)}/skills/${enc(name)}${qs({ version })}`); return (r?.skill ?? r) as Skill; };
export const skillVersions = async (o: string, name: string) => asList<SkillVersion>(await req("GET", `/orgs/${enc(o)}/skills/${enc(name)}/versions`), "versions");
/** Publishing an unchanged skill returns the current version and writes nothing. */
export const publishSkill = async (o: string, body: { name: string; description?: string; body: string }) => { const r: any = await req("POST", `/orgs/${enc(o)}/skills`, body); return (r?.skill ?? r) as Skill; };
export const retractSkill = (o: string, name: string) => req("DELETE", `/orgs/${enc(o)}/skills/${enc(name)}`);

/** Published policy, any member (`GET /orgs/{o}/policy`). */
export async function effectivePolicy(o: string): Promise<EffectivePolicy> {
  const r: any = await req("GET", `/orgs/${enc(o)}/policy`);
  return { orgId: r?.orgId, policies: r?.policies && typeof r.policies === "object" ? r.policies : {} };
}

// ---------------------------------------------------------------- governance: single sign-on, SIEM webhooks, access reviews
// Newer portals only: each read returns `null` from a portal without the route, so the section can say so.

export function normSso(r: any): SsoConfig {
  const c = r?.sso ?? r ?? {};
  const s = (v: unknown) => (typeof v === "string" ? v : "");
  return {
    enabled: !!c.enabled, issuer: s(c.issuer), authorizationEndpoint: s(c.authorizationEndpoint), tokenEndpoint: s(c.tokenEndpoint), clientId: s(c.clientId),
    clientSecretSet: !!(c.clientSecretSet ?? c.hasClientSecret), defaultRole: s(c.defaultRole) || "member", jitProvisioning: c.jitProvisioning !== false, updatedAt: c.updatedAt ?? null,
    redirectUri: s(c.redirectUri ?? r?.redirectUri) || null,
  };
}
export const sso = async (o: string): Promise<SsoConfig | null> => { const r = await orMissing(req("GET", `/orgs/${enc(o)}/sso`)); return r === null ? null : normSso(r); };
/** `clientSecret` is sent only when the admin typed a new one; leaving it out keeps the saved secret. */
export const putSso = (o: string, body: Omit<SsoConfig, "clientSecretSet" | "updatedAt" | "redirectUri"> & { clientSecret?: string }) => req<any>("PUT", `/orgs/${enc(o)}/sso`, body).then(normSso);

export const webhooks = async (o: string): Promise<Webhook[] | null> => { const r = await orMissing(req("GET", `/orgs/${enc(o)}/webhooks`)); return r === null ? null : asList<Webhook>(r, "webhooks"); };
export const createWebhook = (o: string, body: { url: string; description?: string }) => req<any>("POST", `/orgs/${enc(o)}/webhooks`, body).then((r): WebhookCreated => ({ webhook: r?.webhook ?? r, secret: typeof r?.secret === "string" ? r.secret : undefined }));
export const deleteWebhook = (o: string, id: string) => req("DELETE", `/orgs/${enc(o)}/webhooks/${enc(id)}`);
/** Sends one signed test event; resolves with whether the receiver answered 2xx. */
export const testWebhook = (o: string, id: string) => req<any>("POST", `/orgs/${enc(o)}/webhooks/${enc(id)}/test`).then((r) => {
  const d = r?.delivery ?? r ?? {};
  const status = typeof d.status === "number" ? d.status : undefined;
  return { ok: d.ok ?? (status !== undefined ? status >= 200 && status < 300 : true), status, error: typeof d.error === "string" ? d.error : undefined };
});

export function normReviewItem(r: any): AccessReviewItem {
  const u = r?.user ?? {};
  const d = r?.decision;
  return {
    userId: String(r?.userId ?? u.id ?? ""), name: String(r?.name ?? u.name ?? r?.email ?? u.email ?? ""), email: String(r?.email ?? u.email ?? ""),
    role: String(r?.role ?? "member"), decision: d === "keep" || d === "remove" ? d : null, note: r?.note ?? null, decidedBy: r?.decidedBy ?? null, decidedAt: r?.decidedAt ?? null,
  };
}
export function normReview(r: any): AccessReview {
  const v = r?.review ?? r ?? {};
  const items = Array.isArray(r?.items) ? r.items : Array.isArray(v.items) ? v.items : undefined;
  return { ...v, id: String(v.id ?? ""), scopeKind: v.scopeKind ?? v.scope?.kind ?? "org", scopeId: v.scopeId ?? v.scope?.id ?? null, status: v.status === "closed" ? "closed" : "open", createdAt: num(v.createdAt), items: items?.map(normReviewItem) };
}
export const accessReviews = async (o: string): Promise<AccessReview[] | null> => { const r = await orMissing(req("GET", `/orgs/${enc(o)}/access-reviews`)); return r === null ? null : asList<any>(r, "reviews").map(normReview); };
export const startAccessReview = (o: string, body: { scopeKind: "org" | "workspace"; scopeId?: string; title?: string; dueAt?: number }) => req<any>("POST", `/orgs/${enc(o)}/access-reviews`, body).then(normReview);
export const accessReview = (id: string) => req<any>("GET", `/access-reviews/${enc(id)}`).then(normReview);
export const decideAccessReview = (id: string, user: string, body: { decision: ReviewDecision; note: string }) => req<any>("POST", `/access-reviews/${enc(id)}/items/${enc(user)}/decide`, body);
export const closeAccessReview = (id: string) => req<any>("POST", `/access-reviews/${enc(id)}/close`).then(normReview);

// ---------------------------------------------------------------- project access: who can use a project, and what a change would do

export const projectAccess = (p: string) => req<ProjectAccess>("GET", `/projects/${enc(p)}/access`);
/** Read-only: what the change would take away, keep and leave behind. */
export const previewProjectAccess = (p: string, change: AccessChange) => req<AccessPreview>("POST", `/projects/${enc(p)}/access/preview`, change);
/** Carries out the change the preview described; `409 stale_preview` when the membership moved since (see `isStalePreview`). */
export const applyProjectAccess = (p: string, change: AccessChange, fingerprint: string) => req<AccessApplied>("POST", `/projects/${enc(p)}/access/apply`, { change, fingerprint });
/** Projects and workspaces the signed-in person lost and still cannot see; none from a portal without the route. */
export const accessNotices = async (): Promise<AccessNotice[]> => asList<AccessNotice>(await orMissing(req("GET", "/me/access-notices")), "notices");

// ---------------------------------------------------------------- org model gateway, team bots, org access

const n0 = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const nOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** `GET|PUT /orgs/{o}/gateway`: fills in what an older portal leaves out. */
export function normGateway(r: any): GatewayView {
  const g = r?.gateway ?? {}, u = r?.usage ?? {};
  return {
    canManage: !!r?.canManage,
    gateway: {
      enabled: !!g.enabled, defaultModel: g.defaultModel ?? null, allowedModels: Array.isArray(g.allowedModels) ? g.allowedModels : [],
      monthlyBudgetMicros: n0(g.monthlyBudgetMicros), perMemberDailyMicros: n0(g.perMemberDailyMicros),
      workspaceBudgetsMicros: g.workspaceBudgetsMicros && typeof g.workspaceBudgetsMicros === "object" ? g.workspaceBudgetsMicros : {},
      providers: Array.isArray(g.providers) ? g.providers : [], updatedAt: g.updatedAt ?? null, updatedBy: g.updatedBy ?? null,
    },
    usage: {
      month: String(u.month ?? ""), spentMicros: n0(u.spentMicros), remainingMicros: nOrNull(u.remainingMicros),
      inputTokens: n0(u.inputTokens), outputTokens: n0(u.outputTokens), requests: n0(u.requests),
      myTodayMicros: n0(u.myTodayMicros), myTodayRemainingMicros: nOrNull(u.myTodayRemainingMicros),
      byWorkspace: Array.isArray(u.byWorkspace) ? u.byWorkspace : [],
    },
  };
}
export const gateway = async (o: string) => normGateway(await req("GET", `/orgs/${enc(o)}/gateway`));
export const putGateway = async (o: string, body: Record<string, unknown>) => normGateway(await req("PUT", `/orgs/${enc(o)}/gateway`, body));

export function normGatewayRequest(r: any): GatewayRequest {
  return {
    id: String(r?.id ?? ""), at: n0(r?.at), updatedAt: n0(r?.updatedAt), state: String(r?.state ?? ""), reason: r?.reason ?? null, scope: r?.scope ?? null,
    model: String(r?.model ?? ""), providerKind: String(r?.providerKind ?? ""), workspaceId: r?.workspaceId ?? null, workspaceName: r?.workspaceName ?? null,
    runId: r?.runId ?? null, clientRequestId: r?.clientRequestId ?? null, inputTokens: n0(r?.inputTokens), outputTokens: n0(r?.outputTokens),
    costMicros: n0(r?.costMicros), heldMicros: n0(r?.heldMicros), estimated: !!r?.estimated, nextStep: r?.nextStep ?? null, user: r?.user ?? null,
  };
}
/** `GET /orgs/{o}/gateway/requests`: a member gets their own decisions; an admin gets everyone's plus who spent what. `null` on an older portal. */
export async function gatewayRequests(o: string, q: { user?: string; workspace?: string; run?: string } = {}): Promise<GatewayRequestLog | null> {
  const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => !!v) as [string, string][]).toString();
  const r: any = await orMissing(req("GET", `/orgs/${enc(o)}/gateway/requests${qs ? `?${qs}` : ""}`));
  if (r === null) return null;
  return {
    requests: asList<any>(r, "requests").map(normGatewayRequest), canSeeEveryone: !!r?.canSeeEveryone, month: String(r?.month ?? ""),
    byMember: Array.isArray(r?.byMember) ? r.byMember.map((m: any) => ({ user: m?.user ?? null, spentMicros: n0(m?.spentMicros), inputTokens: n0(m?.inputTokens), outputTokens: n0(m?.outputTokens), requests: n0(m?.requests) })) : [],
  };
}
/** `POST /orgs/{o}/gateway/reconcile`: compares what the Portal booked for an Agent run with the run's own outcome. */
export async function reconcileRun(o: string, body: { runId: string; userId?: string; inputTokens?: number; outputTokens?: number; requests?: number }): Promise<GatewayReconcile> {
  const r: any = await req("POST", `/orgs/${enc(o)}/gateway/reconcile`, body);
  const p = r?.portal ?? {};
  return {
    runId: String(r?.runId ?? body.runId), verdict: String(r?.verdict ?? ""), explain: String(r?.explain ?? ""),
    portal: { inputTokens: n0(p.inputTokens), outputTokens: n0(p.outputTokens), costMicros: n0(p.costMicros), requests: n0(p.requests), waiting: n0(p.waiting), declined: n0(p.declined), failed: n0(p.failed), estimated: n0(p.estimated) },
    differences: Array.isArray(r?.differences) ? r.differences.map((d: any) => ({ field: String(d?.field ?? ""), run: n0(d?.run), portal: n0(d?.portal) })) : [],
    requests: asList<any>(r, "requests").map(normGatewayRequest),
    byMember: Array.isArray(r?.byMember)
      ? r.byMember.map((m: any) => ({ user: m?.user ?? null, requests: n0(m?.requests), inputTokens: n0(m?.inputTokens), outputTokens: n0(m?.outputTokens), costMicros: n0(m?.costMicros) }))
      : null,
  };
}

export function normBot(r: any): TeamBot {
  return { ...r, tagline: typeof r?.tagline === "string" ? r.tagline : "", ...(r?.look && typeof r.look === "object" ? { look: botLookOf(r.look, String(r?.id ?? "")) } : {}), workspaceId: r?.workspaceId ?? null, recommendedModel: r?.recommendedModel ?? null, scheduleHint: r?.scheduleHint ?? null, allowedActions: Array.isArray(r?.allowedActions) ? r.allowedActions : [], defaultMode: r?.defaultMode === "read" ? "read" : "ask" };
}
export async function teamBots(o: string): Promise<{ bots: TeamBot[]; canPublish: boolean }> {
  const r: any = await req("GET", `/orgs/${enc(o)}/bots`);
  return { bots: asList<any>(r, "bots").map(normBot), canPublish: !!r?.canPublish };
}
export const createBot = (o: string, body: BotInput) => req<any>("POST", `/orgs/${enc(o)}/bots`, body).then((r): TeamBot => normBot(r?.bot ?? r));
export const patchBot = (o: string, id: string, body: Partial<BotInput>) => req<any>("PATCH", `/orgs/${enc(o)}/bots/${enc(id)}`, body).then((r): TeamBot => normBot(r?.bot ?? r));
export const deleteBot = (o: string, id: string) => req("DELETE", `/orgs/${enc(o)}/bots/${enc(id)}`);

export async function orgAccess(o: string): Promise<{ access: OrgAccess; canEdit: boolean }> {
  const r: any = await req("GET", `/orgs/${enc(o)}/access`);
  return normAccess(r);
}
export const putOrgAccess = async (o: string, body: { joinMode: string; allowedDomains: string[]; ssoProvider: unknown }) => normAccess(await req("PUT", `/orgs/${enc(o)}/access`, body));
function normAccess(r: any): { access: OrgAccess; canEdit: boolean } {
  const a = r?.access ?? {};
  return { canEdit: !!r?.canEdit, access: { joinMode: ["domain_auto_join", "domain_request"].includes(a.joinMode) ? a.joinMode : "invite_only", allowedDomains: Array.isArray(a.allowedDomains) ? a.allowedDomains : [], ssoProvider: a.ssoProvider ?? null, updatedAt: a.updatedAt ?? null, updatedBy: a.updatedBy ?? null } };
}

/** Whom the org exchanges mail with (docs/PORTAL_API.md § Federation); `null` on a portal without federation routes. */
export const orgFederation = async (o: string) => {
  const r = await orMissing(req("GET", `/orgs/${enc(o)}/federation`));
  return r ? normOrgFederation(r) : null;
};
export const putOrgFederation = async (o: string, body: { enabled: boolean; allow: string[]; deny: string[] }) => normOrgFederation(await req("PUT", `/orgs/${enc(o)}/federation`, body));
/** Where the signed-in person's mail from outside arrives; `null` on a portal without federation routes. */
export const myFederation = async () => {
  const r = await orMissing(req("GET", "/me/federation"));
  return r ? normMyFederation(r) : null;
};
export const putMyFederation = async (receiveOrg: string | null) => normMyFederation(await req("PUT", "/me/federation", { receiveOrg }));

/** Partner review (docs/PORTAL_API.md § Partner review): the pilot switch and the sharing record; `null` on a portal without the routes. */
export const partnerShares = async (o: string) => {
  const r = await orMissing(req("GET", `/orgs/${enc(o)}/partner-shares`));
  return r ? normList(r) : null;
};
export type PartnerShareInput = { snapshotId: string; recipient: string; note?: string };
/** Who will receive it and exactly what leaves, without sending anything. */
export const previewPartnerShare = async (o: string, body: PartnerShareInput) => normPreview(await req("POST", `/orgs/${enc(o)}/partner-shares/preview`, body));
export const createPartnerShare = async (o: string, body: PartnerShareInput) => normRecord((await req<any>("POST", `/orgs/${enc(o)}/partner-shares`, body))?.share);
export const setPartnerPilot = (o: string, enabled: boolean) => req("PUT", `/orgs/${enc(o)}/partner-shares/pilot`, { enabled });
export const revokePartnerShare = async (o: string, id: string) => {
  const r: any = await req("DELETE", `/orgs/${enc(o)}/partner-shares/${enc(id)}`);
  return { share: normRecord(r?.share), alreadyRevoked: r?.alreadyRevoked === true };
};
/** Opens a share someone on another portal sent the signed-in person; the origin checks it on every call. */
export const openPartnerShare = async (reference: string) => normOpened(await req("POST", "/me/partner-shares/open", { reference }));

/** Mentions and assignments (docs/PORTAL_API.md § Team board). */
export const notifications = (org:string) => req<{notifications:OrgNotification[]}>("GET",`/orgs/${enc(org)}/notifications`).then(r=>r.notifications);
export const readNotification = (org:string,id:string) => req("POST",`/orgs/${enc(org)}/notifications/${enc(id)}/read`,{});
/** Reads a linked external review again from its provider (Prompt 39). Never changes the task. */
export const refreshExternalReview = (id:string) => req("POST",`/review-links/${enc(id)}/refresh`,{});

// ---------------------------------------------------------------- shared compute pools (Prompt 53)

export const computePools = async (o: string): Promise<ComputePools> => normPools(await req("GET", `/orgs/${enc(o)}/compute/pools`));
export const computeJobs = async (o: string): Promise<ComputeJob[]> => asList<any>(await req("GET", `/orgs/${enc(o)}/compute/jobs`), "jobs").map(normJob);
export const submitComputeJob = async (o: string, pool: string, body: { kind: string; input: Record<string, unknown> }): Promise<ComputeJob> => normJob((await req<any>("POST", `/orgs/${enc(o)}/compute/pools/${enc(pool)}/jobs`, body))?.job);
export const cancelComputeJob = async (o: string, id: string): Promise<ComputeJob> => normJob((await req<any>("POST", `/orgs/${enc(o)}/compute/jobs/${enc(id)}/cancel`))?.job);
export const createComputePool = (o: string, body: { name: string; maxQueue?: number; leaseMs?: number }) => req("POST", `/orgs/${enc(o)}/compute/pools`, body);
export const putComputeGrant = (pool: string, body: { team: string; maxConcurrent: number; maxQueued: number; termsRef?: string }) => req("PUT", `/compute/pools/${enc(pool)}/grants`, body);
export const removeComputeGrant = (pool: string, team: string) => req("DELETE", `/compute/pools/${enc(pool)}/grants/${enc(team)}`);
export const setComputePoolStatus = (pool: string, status: "open" | "draining") => req("POST", `/compute/pools/${enc(pool)}/status`, { status });
/** The runner's token comes back once, here, and is never shown again. */
export const registerComputeRunner = async (pool: string, body: { name: string; kinds?: string[] }): Promise<string> => String((await req<any>("POST", `/compute/pools/${enc(pool)}/runners`, body))?.runner?.token ?? "");
export const drainComputeRunner = (pool: string, runner: string) => req("POST", `/compute/pools/${enc(pool)}/runners/${enc(runner)}/drain`);

// ---------------------------------------------------------------- joint runs (Prompt 58)
const jr = (o: string, rest = "") => `/orgs/${enc(o)}/joint-runs${rest}`;
export const jointRuns = async (o: string): Promise<JointRun[]> => asList<JointRun>(await req("GET", jr(o)), "jointRuns").map(normRun);
export const proposeJointRun = async (o: string, body: Record<string, unknown>) => normRun((await req("POST", jr(o), body)).jointRun);
export const decideJointRun = async (o: string, id: string, action: "approve" | "cancel" | "reconcile") => normRun((await req("POST", jr(o, `/${enc(id)}/${action}`), {})).jointRun);
export const declineJointRun = async (o: string, id: string, note: string) => normRun((await req("POST", jr(o, `/${enc(id)}/decline`), { decision: "decline", note: note.trim() || undefined })).jointRun);

// ---------------------------------------------------------------- release readiness decision records (PORTAL_API.md § Release decision records)
export interface ReleaseItem { id: string; kind: string; title: string; detail: string; status: string; teamId: string; itemHash: string; currentStatus: string; changedSinceVersion: boolean }
export interface ReleaseTeam { id: string; name: string; lead: string | null; signedOff?: boolean; decision?: string | null }
export interface ReleaseAction { id: string; kind: "signoff" | "decision"; version: number; workspaceId: string; choice: string | null; by: string; note: string; contentHash: string; createdAt: number; onSelectedVersion: boolean }
export interface ReleaseRecordMeta { id: string; title: string; state: "open" | "frozen"; outcome: string | null; latestVersion: number; createdAt: number; frozenAt: number | null; teams: ReleaseTeam[]; viewerIsLead: boolean }
export interface ReleaseRecordView {
  readOnly: true;
  record: { id: string; title: string; teams: ReleaseTeam[]; state: "open" | "frozen"; frozenVersion: number | null; outcome: string | null; latestVersion: number; createdBy: unknown; createdAt: number };
  selected: { version: number; contentHash: string; reason: string; isLatest: boolean; items: ReleaseItem[]; unresolved: { openRisks?: unknown[]; failingChecks?: unknown[] } & Record<string, unknown>; changedSinceVersion: string[]; agreement: string };
  needsSync: boolean;
  versions: { version: number; contentHash: string; reason: string; createdAt: number; signoffs: number; decisions: number }[];
  actions: ReleaseAction[];
  viewer: { workspaceId: string; isLead: boolean; canAct: boolean };
}
const relBase = (o: string) => `/orgs/${enc(o)}/release-records`;
export const releaseRecords = async (o: string): Promise<ReleaseRecordMeta[]> => asList<ReleaseRecordMeta>(await req("GET", relBase(o)), "records");
export const releaseRecord = (o: string, id: string, version?: number): Promise<ReleaseRecordView> => req("GET", `${relBase(o)}/${enc(id)}${qs({ version })}`);
export const releaseSync = (o: string, id: string) => req("POST", `${relBase(o)}/${enc(id)}/sync`, {});
export const releaseSignoff = (o: string, id: string, b: { version: number; contentHash: string; note?: string }) => req("POST", `${relBase(o)}/${enc(id)}/signoff`, b);
export const releaseDecide = (o: string, id: string, b: { version: number; contentHash: string; choice: "proceed" | "hold"; reason: string }) => req("POST", `${relBase(o)}/${enc(id)}/decision`, b);
// ---------------------------------------------------------------- identity-provider group onboarding
export const idpMappings = async (o: string): Promise<IdpMapping[] | null> => { const r = await orMissing(req<any>("GET", `/orgs/${enc(o)}/idp/mappings`)); return r === null ? null : Array.isArray(r?.mappings) ? r.mappings : []; };
export const putIdpMappings = (o: string, mappings: IdpMapping[]) => req<any>("PUT", `/orgs/${enc(o)}/idp/mappings`, { mappings }).then((r) => (Array.isArray(r?.mappings) ? r.mappings as IdpMapping[] : []));
export const idpPreview = (o: string, groups: Record<string, string[]>) => req<IdpPlan>("POST", `/orgs/${enc(o)}/idp/preview`, { groups });
export const idpApply = (o: string, eventId: string, groups: Record<string, string[]>) => req<IdpPlan>("POST", `/orgs/${enc(o)}/idp/apply`, { eventId, groups });

// ---- knowledge repository ---------------------------------------------------------------------------------------
export const knowledgeRepo = async (org: string): Promise<RepoStatus> => normStatus(await req("GET", `/orgs/${enc(org)}/knowledge/repo`));
/** The answer (`{connected, repo}`) is not a status; callers re-read the status after saving. */
export const saveKnowledgeRepo = async (org: string, body: Record<string, unknown>): Promise<void> => { await req("PUT", `/orgs/${enc(org)}/knowledge/repo`, body); };
export const disconnectKnowledge = (org: string) => req<void>("DELETE", `/orgs/${enc(org)}/knowledge/repo`);
export const syncKnowledge = async (org: string): Promise<RepoStatus> => normStatus(await req("POST", `/orgs/${enc(org)}/knowledge/repo/sync`));
export const knowledgeTree = async (org: string, path: string): Promise<Tree> => normTree(await req("GET", `/orgs/${enc(org)}/knowledge/tree${qs({ path })}`));
/** Each segment of the entry path is encoded on its own, so `/` stays a separator. */
export const knowledgeEntry = async (org: string, path: string): Promise<{ entry: Entry | null; stamp: Stamp }> => {
  const raw = await req("GET", `/orgs/${enc(org)}/knowledge/entries/${entryUrlPath(path)}`);
  return { entry: normEntry(raw), stamp: normStamp((raw as { stamp?: unknown } | null)?.stamp) };
};
export const knowledgeSearch = async (org: string, q: string): Promise<{ query: string; results: SearchHit[]; stamp: Stamp }> => normHits(await req("GET", `/orgs/${enc(org)}/knowledge/search${qs({ q })}`));

// ---- document reviews (Prompt 32) ---------------------------------------------------------------------------------
export const documentReviews = async (projectId: string) => asList<import("./docReview").ReviewListing>(await req("GET", `/projects/${enc(projectId)}/document-reviews`), "reviews");
export const documentReview = (id: string) => req<import("./docReview").ReviewDetail>("GET", `/document-reviews/${enc(id)}`);
export const documentRevisionText = (id: string, n: number) => req<import("./docReview").RevisionText>("GET", `/document-reviews/${enc(id)}/revisions/${n}`);
