// Shapes returned by the portal API (docs/PORTAL_API.md). Field names are camelCase as on the wire.
import type { BotLookInfo, TaskAssignee } from "@mini/types";
import type { OrgRole } from "./perms";
import type { FoundBy } from "./profile";

export interface User { id: string; email: string; name: string; isOperator?: boolean }
/** `sharedFrom`: the workspace that owns a project this one takes part in. `sharedWith`: the workspaces that take part in this one's. */
export interface MeProject { id: string; name: string; slug?: string; role: string; sharedFrom?: string; sharedWith?: string[] }
export interface MeWorkspace { id: string; name: string; slug?: string; role: string; projects: MeProject[] }
export interface MeOrg { id: string; name: string; role: OrgRole | string; slug?: string; workspaces: MeWorkspace[] }
export interface Me { user: User; orgs: MeOrg[] }

export interface Org { id: string; slug: string; name: string; logoSvg?: string | null; color?: string | null; createdAt?: number; createdBy?: string; role?: string; [k: string]: unknown }

export type MemberStatus = "active" | "offboarding" | "removed";
/** `title` and `managerUserId` come from portals with company structure, and never to guests. */
export interface Member { userId: string; email: string; name: string; role: OrgRole | string; status: MemberStatus | string; joinedAt?: number; offboardAt?: number; removedAt?: number; restoreUntil?: number; daysLeft?: number; transferTo?: string; title?: string | null; managerUserId?: string | null; /** What of their profile a search found, where their name and title do not say it. */ found?: FoundBy }

/** A team (workspace) a person is in, as the people directory reports it. */
export interface PersonTeam { workspaceId: string; name: string; role: string; lead: boolean }
/** `GET /orgs/{o}/people`: an active member with what the org chart needs. A guest gets `userId` and `name` only. */
export interface Person { userId: string; name: string; email?: string; role?: string; title?: string | null; managerUserId?: string | null; reports?: number; teams?: PersonTeam[] }

export interface Invite { id: string; email: string; role: string; workspaceIds: string[]; orgId?: string; projectIds?: string[]; createdBy?: Brief; status?: string; message?: string; createdAt?: number; expiresAt?: number; acceptedAt?: number | null; revokedAt?: number | null; state?: string }

export interface Workspace { id: string; orgId?: string; slug: string; name: string; createdAt?: number; role?: string; description?: string; leadUserId?: string | null }
/** `description`, `status`, `health`, `targetDate` and `lead` are optional: newer portals may send them, older ones do not. */
export interface Project {
  id: string; workspaceId?: string; slug: string; name: string; createdAt?: number; role?: string;
  description?: string | null; status?: ProjectStatus | string | null; health?: ProjectHealth | string | null; targetDate?: string | null; lead?: Brief | string | null;
  leadUserId?: string | null; updatedAt?: number;
  /** The workspace that owns it, when it is another one. */ sharedFrom?: string;
}
export type ProjectHealth = "on_track" | "at_risk" | "off_track";
export type ProjectStatus = "planned" | "active" | "at_risk" | "paused" | "completed" | "archived";
/** `PATCH /projects/{p}`: `health: null` returns the project to automatic health (owner decision 3). */
export interface ProjectPatch { name?: string; slug?: string; description?: string | null; status?: ProjectStatus; health?: ProjectHealth | null; targetDate?: string | null; leadUserId?: string | null }

/** A project check-in (`GET /projects/{p}/updates`). */
export interface ProjectUpdate { id: string; projectId?: string; health: ProjectHealth | string; title?: string | null; body: string; author?: Brief | null; authorId?: string; createdAt: number }
/** `GET /projects/{p}/milestones`: `doneTasks` counts tasks in the last column of their board. */
export interface Milestone {
  id: string; workspaceId?: string; projectId?: string | null; title: string; description?: string | null; dueDate?: string | null;
  status: "open" | "closed" | string; createdBy?: string | Brief | null; createdAt?: number; updatedAt?: number; totalTasks: number; doneTasks: number;
}
/** `GET /workspaces/{ws}/projects/summary`: the server's rollup of one project. */
export interface ProjectSummary {
  project: Project; lead: Brief | null; memberCount: number;
  tasks: { total: number; open: number; done: number; overdue: number; blocked: number; byColumn: { id: string; name: string; count: number }[] };
  milestones: { open: number; closed: number; nextDue: string | null };
  latestUpdate: ProjectUpdate | null;
}
/** `fromWorkspace`: another workspace takes part in the project and chose this person. */
export interface ScopeMember { userId: string; email: string; name: string; role: string; fromWorkspace?: string }

export type ListingStatus = "pending" | "approved" | "rejected" | "blocked" | "withdrawn";
export interface Listing {
  id: string; packageId: string; version: string; scopeKind: string; scopeId?: string | null; orgId?: string | null; scopeName?: string | null;
  availability: "available" | "required"; status: ListingStatus | string;
  requestedBy: string; requestedByName?: string; requestedAt: number;
  decidedBy?: string | null; decidedByName?: string; decidedAt?: number | null; note?: string | null;
  name?: string; description?: string; icon?: string | null;
  sha256?: string; size?: number; scan?: { ok?: boolean; findings?: ScanFinding[] } | null; capabilities?: any[];
  /** Set when the portal operator blocked this version everywhere (who did it is only in the audit log). */
  versionBlockedAt?: number | null;
  /** The vibe check: what the place asks for and what was found (`readListingVibe`). */
  vibe?: unknown;
}
export interface ScanFinding { level: "info" | "warn" | "block" | string; code: string; message: string }
export interface PackageInfo { id: string; name: string; description?: string; category?: string; iconSvg?: string | null; publisherUserId?: string }
export interface PackageVersion { packageId?: string; version: string; manifest: any; sha256: string; size: number; scan?: { ok?: boolean; findings?: ScanFinding[] }; createdAt?: number }

export interface CatalogItem { packageId: string; version: string; name: string; description?: string; category?: string; availability?: string; scopeKind?: string; scopeId?: string | null; iconSvg?: string | null; approvedAt?: number }

export interface TemplateItem { packageId: string; version?: string; required: boolean }
export interface Template { id: string; orgId?: string; scopeKind: "org" | "workspace" | string; scopeId: string; name: string; items: TemplateItem[]; updatedAt?: number }
export interface EffectiveItem { packageId: string; version?: string; required: boolean; name?: string }

export interface PolicyRowDto { id?: string; area: string; version: number; json: unknown; isDraft: boolean; publishedAt?: number; publishedBy?: string }

export interface Brief { id: string; name: string; email?: string | null }
export interface AgentRequest { id: string; userId: string; user?: Brief; summary: string; detail: any; risk: "low" | "medium" | "high" | string; status: "pending" | "allowed" | "denied" | "expired" | string; routedToRole?: string; decidedBy?: string | null; decidedAt?: number | null; note?: string | null; /** What an allowed request covered: `task` (the rest of that task, no rule) or `once`. */ allowedFor?: "once" | "task" | null; createdAt: number; expiresAt: number }

export interface AuditRow { id: string; actor?: Brief | null; actorUserId?: string | null; actorKind: string; action: string; targetKind: string; targetId: string; detail: any; at: number }

export interface Device { id: string; userId: string; user?: Brief; name: string; os: string; miniVersion: string; status: "pending" | "approved" | "revoked" | string; createdAt?: number; lastSeenAt?: number; ownerName?: string }

export interface Overview {
  members: number; invited: number; devices: number; devicesWaiting: number; approvals: number;
  listings: Record<string, number>; /** events per day, oldest first, today last */ activity: number[]; raw: unknown;
}

export interface InviteCreated { invite?: Invite; token?: string; url?: string; email: string; recovered?: boolean }

// ---------------------------------------------------------------- app settings (docs/PORTAL_API.md "App configuration")

export type SettingType = "string" | "text" | "number" | "integer" | "boolean" | "enum" | "json";
export type ConfigLevel = "org" | "workspace" | "project";
/** One setting an app declares in its manifest's `orgSettings`. */
export interface OrgSetting {
  key: string; type: SettingType | string; title: string; description?: string;
  options?: string[]; default?: unknown; min?: number; max?: number; maxLength?: number; levels?: ConfigLevel[];
}
export interface AppWithSettings {
  appId: string; name: string; version: string; icon?: string | null; schema: OrgSetting[];
  configured: { org: number; workspaces: number; projects: number };
}
/** `GET /orgs/{o}/apps/{app}/config`: effective values at a scope, where each came from, and what each level stores. */
export interface AppConfig {
  appId: string; name: string; version: string; orgId: string; workspaceId: string | null; projectId: string | null; level: ConfigLevel;
  schema: OrgSetting[];
  values: Record<string, unknown>;
  sources: Record<string, "default" | ConfigLevel | string>;
  layers: Record<ConfigLevel, Record<string, unknown>>;
  can: { org: boolean; workspace: boolean | null; project: boolean | null };
}

export interface BoardTemplateColumn { id: string; name: string }
export interface BoardTemplateField { id: string; name: string; type: string; required?: boolean; options?: { id: string; label: string; color?: string }[] }
export interface BoardTemplate {
  id: string; name: string; description?: string; builtin: boolean;
  columns: BoardTemplateColumn[]; fields: BoardTemplateField[]; cardFields: string[];
}

// ---------------------------------------------------------------- collaboration (docs/PORTAL_API.md "Team board", "Shared snapshots", "Team skills")

/**
 * A task from `GET /orgs/{o}/tasks`: a board task plus where it lives and whether it is done. `assignee` is a person or a
 * bot (an address); with none, `assigneeLabel` is a free-text agent from before addresses.
 */
export interface OrgTask extends Partial<TaskAssignee> {
  id: string; boardId?: string; orgId?: string; workspaceId: string; projectId: string | null;
  title: string; column?: string; columnName?: string; done?: boolean;
  due?: string | null; labels?: string[];
  createdBy?: Brief | null; createdAt?: number; updatedAt?: number; commentCount?: number;
  scope?: { workspace: { id: string; name: string }; project: { id: string; name: string } | null };
  blockedBy?: string[];
  /** True while a task it waits on is open (absent from older portals). */
  blocked?: boolean;
  /** A high-risk task's agent-run approval: `pending` once someone asked (absent from older portals). */
  approvalStatus?: string | null;
  /** Who handed the task to its assignee: a person reviews what their bot brings back (Prompt 14). */
  assignedBy?: string | null;
}

export type SnapshotKind = "board" | "run" | "note" | "dashboard" | "report" | "page";
export interface SnapshotMeta {
  id: string; kind: SnapshotKind | string; title: string; authorId: string; authorName?: string;
  orgId?: string; workspaceId?: string | null; projectId?: string | null; size?: number; createdAt: number; expiresAt?: number | null;
  /** When it was pinned to its project's home; `null` when not pinned, absent from portals that predate pins. */
  pinnedAt?: number | null; pinnedBy?: string | null;
  /** 1 unless it is an organisation page that was changed; absent from portals that predate pages. */
  revision?: number; updatedAt?: number | null; updatedBy?: string | null;
}
export interface Snapshot extends SnapshotMeta { body: unknown; packetLineage?: import("./packetHistory").PacketLineage; packetCorrectionVersion?: number }

export interface Skill { name: string; description: string; version: number; bytes: number; body: string; publishedBy?: Brief | null; publishedAt: number; scope?: SkillScope }
/** Where a team skill applies (owner decision 4): the whole organisation, one workspace, or one project. */
export type SkillScope = { kind: "org" } | { kind: "workspace"; id: string } | { kind: "project"; id: string };
export interface SkillVersion { version: number; description: string; bytes: number; publishedBy?: Brief | null; publishedAt: number }

/** `GET /orgs/{o}/policy`: what is in force, by area. */
export interface EffectivePolicy { orgId?: string; policies: Record<string, { version: number; publishedAt?: number; publishedBy?: string | Brief | null; json?: unknown }> }

// ---------------------------------------------------------------- governance (single sign-on, SIEM webhooks, access reviews)

/** `GET/PUT /orgs/{o}/sso`. The client secret is write-only: the portal says whether one is saved, never what it is. */
export interface SsoConfig {
  enabled: boolean; issuer: string; authorizationEndpoint: string; tokenEndpoint: string; clientId: string;
  clientSecretSet: boolean; defaultRole: string; jitProvisioning: boolean; updatedAt?: number | null;
  /** The sign-in callback to register with the identity provider, when the portal says. */
  redirectUri?: string | null;
}
export interface Webhook {
  id: string; url: string; description?: string | null; createdAt?: number; createdBy?: Brief | null;
  lastDeliveryAt?: number | null; lastStatus?: number | string | null; failing?: boolean;
}
/** `POST /orgs/{o}/webhooks` returns the signing secret once. */
export interface WebhookCreated { webhook: Webhook; secret?: string }
export type ReviewDecision = "keep" | "remove";
export interface AccessReviewItem { userId: string; name: string; email: string; role: string; decision: ReviewDecision | null; note?: string | null; decidedBy?: Brief | null; decidedAt?: number | null }
export interface AccessReview {
  id: string; orgId?: string; scopeKind: "org" | "workspace" | string; scopeId?: string | null; title?: string | null;
  status: "open" | "closed" | string; createdBy?: Brief | null; createdAt: number; dueAt?: number | null; closedAt?: number | null;
  total?: number; decided?: number; items?: AccessReviewItem[];
}

// ---------------------------------------------------------------- org model gateway, team bots, org access

/** A provider as the portal returns it: the key itself never comes back, only `keySet` and the last four characters. */
export interface GatewayProvider { id: string; kind: string; keySet: boolean; keyHint?: string | null; baseUrl?: string | null }
export interface GatewayConfig {
  enabled: boolean; defaultModel: string | null; allowedModels: string[];
  /** Micro-USD (1_000_000 = $1); 0 means unlimited. */
  monthlyBudgetMicros: number; perMemberDailyMicros: number; workspaceBudgetsMicros: Record<string, number>;
  providers: GatewayProvider[]; updatedAt?: number | null; updatedBy?: Brief | null;
}
export interface GatewayWorkspaceUsage { workspaceId: string | null; name: string | null; spentMicros: number; inputTokens: number; outputTokens: number; requests: number; budgetMicros: number }
export interface GatewayCapacity {
  bookedMicros: number; bookedEstimatedMicros?: number; pendingMicros: number; unconfirmedMicros?: number; jointReservedMicros: number; jointSettledMicros: number;
  committedMicros: number; limitMicros: number | null; availableMicros: number | null; limitedByOrganization: boolean;
}
export interface GatewayUsage {
  month: string; spentMicros: number; /** null when the month has no limit */ remainingMicros: number | null;
  inputTokens: number; outputTokens: number; requests: number;
  myTodayMicros: number; myTodayRemainingMicros: number | null; byWorkspace: GatewayWorkspaceUsage[];
  budgetCapacity?: { organization: GatewayCapacity; workspaces: { workspaceId: string; capacity: GatewayCapacity }[] };
}
export interface GatewayView { gateway: GatewayConfig; usage: GatewayUsage; canManage: boolean; supportsConditionalSave: boolean }
/** One decision in the gateway's log. Never carries the prompt, the reply or a key. */
export type GatewayRequestState = "waiting" | "allowed" | "declined" | "failed";
export interface GatewayRequest {
  id: string; at: number; updatedAt: number; state: GatewayRequestState | string; reason: string | null; scope: string | null;
  model: string; providerKind: string; workspaceId: string | null; workspaceName: string | null; runId: string | null; clientRequestId: string | null;
  inputTokens: number; outputTokens: number; costMicros: number; heldMicros: number; estimated: boolean; nextStep: string | null;
  /** Only in an admin's view. */ user?: Brief | null;
}
export interface GatewayMemberUsage { user: Brief | null; spentMicros: number; inputTokens: number; outputTokens: number; requests: number }
export interface GatewayRequestLog { requests: GatewayRequest[]; canSeeEveryone: boolean; month: string; byMember: GatewayMemberUsage[] }
export type ReconcileVerdict = "match" | "mismatch" | "estimated" | "pending" | "unknown_run" | "several_members" | "released";
export interface GatewayReconcile {
  runId: string; verdict: ReconcileVerdict | string; explain: string;
  portal: { inputTokens: number; outputTokens: number; costMicros: number; requests: number; waiting: number; declined: number; failed: number; estimated: number; released?: number };
  differences: { field: string; run: number; portal: number }[]; requests: GatewayRequest[];
  /** Admins only, when more than one member's calls carry the run id: each member's booked share. */
  byMember: { user: Brief | null; requests: number; inputTokens: number; outputTokens: number; costMicros: number }[] | null;
}

export type BotMode = "read" | "ask";
export interface TeamBot {
  id: string; orgId: string; workspaceId: string | null; name: string; role: string; instructions: string; defaultMode: BotMode;
  recommendedModel: string | null; scheduleHint: string | null; allowedActions: string[];
  createdBy: string; createdByUser?: Brief | null; createdAt: number; updatedAt: number; canEdit?: boolean;
  /** One line under the name; "" when none. A server that predates it sends none. */
  tagline: string;
  /** The face the bot chose; absent means "draw it from the id". */
  look?: BotLookInfo;
}
export interface BotInput { name: string; role: string; instructions: string; defaultMode: BotMode; recommendedModel: string | null; scheduleHint: string | null; allowedActions: string[]; workspaceId: string | null;
  /** Left out when not set (create) or not changed (update); "" clears the tagline and `look: null` clears the look. */
  tagline?: string; look?: { seed: string; hue?: number; glyph?: string } | null }

export type JoinMode = "invite_only" | "domain_auto_join" | "domain_request";
export interface SsoProvider { kind: "oidc" | "saml"; issuerUrl: string; clientId: string; enforceSso: boolean }
export interface OrgAccess { joinMode: JoinMode; allowedDomains: string[]; ssoProvider: SsoProvider | null; updatedAt?: number | null; updatedBy?: Brief | null }

// ---------------------------------------------------------------- project access (who can use a project, and what a change would do)

export interface AccessReason { kind: "operator" | "org" | "workspace" | "project" | "share"; role?: string; scopeId?: string; scopeName?: string; text: string }
export interface AccessSurface { key: string; label: string; agent: boolean; checks: string[] }
export interface AccessAgent { address: string; name: string; workspaceId: string }
export interface AccessPerson {
  user: Brief & { email: string }; orgRole: OrgRole | null; canOpen: boolean; reasons: AccessReason[];
  surfaces: { key: string; allowed: boolean }[]; agents: AccessAgent[];
}
/** `GET /projects/{p}/access`. */
export interface ProjectAccess {
  project: { id: string; name: string; workspaceId: string; workspaceName: string };
  surfaces: AccessSurface[]; people: AccessPerson[]; operatorNote: string; fingerprint: string;
}
export type ProjectRoleChoice = "manager" | "member" | "viewer";
export type AccessChange =
  | { kind: "removeProjectMember"; userId: string }
  | { kind: "setProjectRole"; userId: string; role: ProjectRoleChoice }
  | { kind: "removeWorkspaceMember"; userId: string };
export interface SurfaceRef { key: string; label: string }
export interface AccessPreview {
  change: AccessChange; person: Brief & { email: string }; membershipChanges: boolean; accessChanges: boolean; summary: string;
  canOpenAfter: boolean; keptBecause: AccessReason[]; lost: SurfaceRef[]; kept: SurfaceRef[]; gained: SurfaceRef[];
  agents: { address: string; name: string; lost: SurfaceRef[]; kept: SurfaceRef[] }[];
  workspace: null | { id: string; name: string; losesWorkspace: boolean; otherProjects: { id: string; name: string; lost: SurfaceRef[]; canOpenAfter: boolean }[] };
  leadsCleared: { kind: "project" | "workspace"; id: string; name: string }[];
  history: { tasksCreated: number; comments: number; tasksAssigned: number; text: string; assignedText: string | null };
  stillReachable: { kind: "snapshotLinks"; count: number; text: string }[];
  exported: { withdrawn: string; notWithdrawable: { key: string; text: string }[] };
  canApply: boolean; applyNote: string | null; fingerprint: string;
}
export interface SurfaceCheck { key: string; expected: boolean; allowed: boolean; ok: boolean }
export interface AccessVerification {
  ok: boolean; surfaces: SurfaceCheck[]; agents: { address: string; name: string; surfaces: SurfaceCheck[] }[];
  otherProjects: { id: string; name: string; surfaces: SurfaceCheck[] }[];
}
/** `POST /projects/{p}/access/apply`. */
export interface AccessApplied { preview: AccessPreview; verification: AccessVerification; fingerprint: string }
/** Why someone can no longer see a project or workspace (`GET /me/access-notices`, or the `404` of that scope). */
export interface AccessNotice {
  id: string; orgId: string; scopeKind: "project" | "workspace"; scopeId: string; scopeName: string;
  removedBy: (Brief & { email: string }) | null; via: "members" | "access_review"; at: number; message: string;
  /** Their own pending request to be let back in, if any (older portals leave it out). */
  request?: { id: string; status: string; createdAt: number } | null;
}
