// Shapes returned by the portal API (docs/PORTAL_API.md). Field names are camelCase as on the wire.
import type { OrgRole } from "./perms";

export interface User { id: string; email: string; name: string; isOperator?: boolean }
export interface MeProject { id: string; name: string; role: string }
export interface MeWorkspace { id: string; name: string; role: string; projects: MeProject[] }
export interface MeOrg { id: string; name: string; role: OrgRole | string; slug?: string; workspaces: MeWorkspace[] }
export interface Me { user: User; orgs: MeOrg[] }

export interface Org { id: string; slug: string; name: string; logoSvg?: string | null; color?: string | null; createdAt?: number; createdBy?: string; role?: string; [k: string]: unknown }

export type MemberStatus = "active" | "offboarding" | "removed";
export interface Member { userId: string; email: string; name: string; role: OrgRole | string; status: MemberStatus | string; joinedAt?: number; offboardAt?: number; transferTo?: string }

export interface Invite { id: string; email: string; role: string; workspaceIds: string[]; message?: string; createdAt?: number; expiresAt?: number; acceptedAt?: number | null; revokedAt?: number | null; state?: string }

export interface Workspace { id: string; orgId?: string; slug: string; name: string; createdAt?: number; role?: string }
export interface Project { id: string; workspaceId?: string; slug: string; name: string; createdAt?: number; role?: string }
export interface ScopeMember { userId: string; email: string; name: string; role: string }

export type ListingStatus = "pending" | "approved" | "rejected" | "blocked" | "withdrawn";
export interface Listing {
  id: string; packageId: string; version: string; scopeKind: string; scopeId?: string | null; orgId?: string | null; scopeName?: string | null;
  availability: "available" | "required"; status: ListingStatus | string;
  requestedBy: string; requestedByName?: string; requestedAt: number;
  decidedBy?: string | null; decidedByName?: string; decidedAt?: number | null; note?: string | null;
  name?: string; description?: string; icon?: string | null;
  sha256?: string; size?: number; scan?: { ok?: boolean; findings?: ScanFinding[] } | null; capabilities?: any[];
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
export interface AgentRequest { id: string; userId: string; user?: Brief; summary: string; detail: any; risk: "low" | "medium" | "high" | string; status: "pending" | "allowed" | "denied" | "expired" | string; routedToRole?: string; decidedBy?: string | null; decidedAt?: number | null; note?: string | null; createdAt: number; expiresAt: number }

export interface AuditRow { id: string; actor?: Brief | null; actorUserId?: string | null; actorKind: string; action: string; targetKind: string; targetId: string; detail: any; at: number }

export interface Device { id: string; userId: string; user?: Brief; name: string; os: string; miniVersion: string; status: "pending" | "approved" | "revoked" | string; createdAt?: number; lastSeenAt?: number; ownerName?: string }

export interface Overview {
  members: number; invited: number; devices: number; devicesWaiting: number; approvals: number;
  listings: Record<string, number>; /** events per day, oldest first, today last */ activity: number[]; raw: unknown;
}

export interface InviteCreated { invite?: Invite; token?: string; url?: string; email: string }
