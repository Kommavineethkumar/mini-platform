// One place that knows the portal API. Every endpoint the app uses is a function here;
// every failure is a PortalError with words for people (see host.ts).
import { mini, toPortalError } from "./host";
import type { AgentRequest, AppConfig, BotInput, GatewayView, OrgAccess, TeamBot, AppWithSettings, AuditRow, BoardTemplate, ConfigLevel, CatalogItem, Device, EffectiveItem, Invite, InviteCreated, Listing, Me, Member, Org, Overview, PackageInfo, PackageVersion, PolicyRowDto, Project, ScopeMember, Template, TemplateItem, Workspace } from "./types";
import { activityDays, bare } from "./util";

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

// ---------------------------------------------------------------- me and organisations

export const me = () => req<Me>("GET", "/me");
export const org = async (o: string) => { const r: any = await req("GET", `/orgs/${enc(o)}`); return (r?.org ?? r) as Org; };
export const patchOrg = (o: string, body: { name?: string; color?: string | null; logoSvg?: string | null }) => req("PATCH", `/orgs/${enc(o)}`, body);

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
  };
}
export async function members(o: string, f: { q?: string; role?: string } = {}): Promise<Member[]> {
  return asList<any>(await req("GET", `/orgs/${enc(o)}/members${qs({ q: f.q, role: f.role })}`), "members").map(normMember);
}
export const setMemberRole = (o: string, user: string, role: string) => req("PATCH", `/orgs/${enc(o)}/members/${enc(user)}`, { role });
export const offboardMember = (o: string, user: string, body: { transferTo: string; at?: number }) => req("POST", `/orgs/${enc(o)}/members/${enc(user)}/offboard`, body);
export const removeMember = (o: string, user: string) => req("DELETE", `/orgs/${enc(o)}/members/${enc(user)}`);

export async function invites(o: string): Promise<Invite[]> {
  const now = Date.now();
  return asList<Invite>(await req("GET", `/orgs/${enc(o)}/invites`), "invites").map((i) => ({
    ...i,
    workspaceIds: i.workspaceIds ?? [],
    state: i.state ?? (i as any).status ?? (i.revokedAt ? "revoked" : i.acceptedAt ? "accepted" : i.expiresAt && i.expiresAt <= now ? "expired" : "pending"),
  }));
}
export async function createInvite(o: string, body: { email: string; role: string; workspaceIds: string[]; expiresInDays: number; message?: string }): Promise<InviteCreated> {
  const r: any = await req("POST", `/orgs/${enc(o)}/invites`, body);
  return { email: body.email, invite: r?.invite, token: r?.token, url: r?.url ?? undefined };
}
export const revokeInvite = (o: string, id: string) => req("DELETE", `/orgs/${enc(o)}/invites/${enc(id)}`);

// ---------------------------------------------------------------- workspaces and projects

export const workspaces = async (o: string) => asList<Workspace>(await req("GET", `/orgs/${enc(o)}/workspaces`), "workspaces");
export const createWorkspace = (o: string, body: { name: string; slug: string }) => req<any>("POST", `/orgs/${enc(o)}/workspaces`, body).then((r): Workspace => r?.workspace ?? r);
export const patchWorkspace = (ws: string, body: { name?: string; slug?: string }) => req<any>("PATCH", `/workspaces/${enc(ws)}`, body).then((r): Workspace => r?.workspace ?? r);
export const deleteWorkspace = (ws: string) => req("DELETE", `/workspaces/${enc(ws)}`);
export const projects = async (ws: string) => asList<Project>(await req("GET", `/workspaces/${enc(ws)}/projects`), "projects");
export const createProject = (ws: string, body: { name: string; slug: string }) => req<any>("POST", `/workspaces/${enc(ws)}/projects`, body).then((r): Project => r?.project ?? r);
export const patchProject = (p: string, body: { name?: string; slug?: string }) => req<any>("PATCH", `/projects/${enc(p)}`, body).then((r): Project => r?.project ?? r);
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

// ---------------------------------------------------------------- agent requests, audit, devices

export async function agentRequests(o: string, status?: string): Promise<AgentRequest[]> {
  return asList<AgentRequest>(await req("GET", `/orgs/${enc(o)}/agent-requests${qs({ status })}`), "requests");
}
export const decideAgentRequest = (id: string, body: { decision: "allow" | "deny"; note?: string }) => req("POST", `/agent-requests/${enc(id)}/decide`, body);

export async function audit(o: string, f: { actor?: string; action?: string; since?: number; limit?: number } = {}): Promise<AuditRow[]> {
  return asList<AuditRow>(await req("GET", `/orgs/${enc(o)}/audit${qs({ actor: f.actor, action: f.action, since: f.since, limit: f.limit ?? 200 })}`), "events", "audit");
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

export function normBot(r: any): TeamBot {
  return { ...r, workspaceId: r?.workspaceId ?? null, recommendedModel: r?.recommendedModel ?? null, scheduleHint: r?.scheduleHint ?? null, allowedActions: Array.isArray(r?.allowedActions) ? r.allowedActions : [], defaultMode: r?.defaultMode === "read" ? "read" : "ask" };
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
