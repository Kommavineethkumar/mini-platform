// Collaborative rooms: scope, roles, capabilities and the wire/document shapes shared by the shell, the SDK and tests.
// Design: docs/design/collaborative-sdk-and-accessibility.md (§ 1 scope, § 2 roles, § 4 document model and wire types).
// Everything here is pure: no I/O, no globals.

export type CollabRole = "owner" | "admin" | "manager" | "developer" | "approver" | "member" | "guest" | "viewer";
export const COLLAB_ROLES: readonly CollabRole[] = ["owner", "admin", "manager", "developer", "approver", "member", "guest", "viewer"];

export type CollabScopeKind = "personal" | "workspace" | "project";
export const COLLAB_SCOPE_KINDS: readonly CollabScopeKind[] = ["personal", "workspace", "project"];

export interface CollabCapabilities {
  canRead: boolean;
  /** Change shared entries. */
  canWrite: boolean;
  /** Change the shared arrangement. */
  canArrange: boolean;
  isPersonal: boolean;
}

export interface CollabScope {
  kind: CollabScopeKind;
  /** Stable key: "p:<workspace>" | "w:<account>/<org>/<ws>" | "j:<account>/<org>/<ws>/<prj>". */
  key: string;
  account?: string; orgId?: string; workspaceId: string; projectId?: string;
  /** The workspace that owns the project, when the person's own only takes part in it. Its people are not this workspace's. */
  sharedFrom?: string;
  /** Human names for the pill and announcements. */
  label: { workspace: string; project?: string; org?: string };
  role: CollabRole;
  /** A guest of the organisation, whatever their role in this place says. `role` is "viewer" for a guest who was given a project to look at. */
  guest?: boolean;
  capabilities: CollabCapabilities;
  /** Me, for presence. Absent in personal scope. */
  self?: { id: string; name: string };
}

/** Per-room narrowing of who may write or arrange. It narrows, never widens: a listed role that cannot write still cannot. */
export interface CollabRoomPolicy { write?: CollabRole[]; arrange?: CollabRole[] }

const KNOWN_ROLES: ReadonlySet<string> = new Set(COLLAB_ROLES);
const READ_ONLY_ROLES: ReadonlySet<CollabRole> = new Set<CollabRole>(["guest", "viewer"]);

/**
 * The one role a person acts under in a scope (design § 2.1, first match wins). Fails closed: an unknown role string,
 * or no role at all in a team scope, is `viewer`. A project role only counts in a project scope.
 */
export function effectiveRole(r: { org?: string; workspace?: string; project?: string }, kind: CollabScopeKind): CollabRole {
  if (kind === "personal") return "owner";
  const org = r.org, ws = r.workspace, prj = kind === "project" ? r.project : undefined;
  if (org === "owner") return "owner";
  if (org === "admin") return "admin";
  if (ws === "admin") return kind === "project" ? "manager" : "admin";
  if (prj === "manager") return "manager";
  const given = [org, ws, prj].filter((x) => x !== undefined && x !== null && x !== "");
  if (!given.length) return "viewer";
  if (given.some((x) => typeof x !== "string" || x === "viewer" || !KNOWN_ROLES.has(x))) return "viewer";
  if (org === "guest") return "guest";
  if (org === "developer" || org === "approver") return org;
  return "member";
}

/**
 * The roles that count in one of a workspace's places. A project another workspace owns (`sharedFrom`) goes by the role in the project
 * alone: running this workspace, or only looking at it, says nothing about what somebody may do in the other one's project.
 */
export function rolesInPlace(org: string | undefined, workspace: string | undefined, project?: { role?: string | null; sharedFrom?: string }): { org?: string; workspace?: string; project?: string } {
  return { org, workspace: project?.sharedFrom ? undefined : workspace, project: project?.role ?? undefined };
}

/** The § 2.1 table. Personal scope is always full access, whatever the role says. */
export function capabilitiesFor(role: CollabRole, kind: CollabScopeKind): CollabCapabilities {
  if (kind === "personal") return { canRead: true, canWrite: true, canArrange: true, isPersonal: true };
  const edit = KNOWN_ROLES.has(role) && !READ_ONLY_ROLES.has(role);
  return { canRead: true, canWrite: edit, canArrange: edit, isPersonal: false };
}

/** Apply a room policy. Personal rooms are never narrowed; nothing is ever widened. */
export function narrowCapabilities(caps: CollabCapabilities, role: CollabRole, policy?: CollabRoomPolicy): CollabCapabilities {
  if (!policy || caps.isPersonal) return { ...caps };
  return {
    ...caps,
    canWrite: caps.canWrite && (!policy.write || policy.write.includes(role)),
    canArrange: caps.canArrange && (!policy.arrange || policy.arrange.includes(role)),
  };
}

export function collabScopeKey(kind: CollabScopeKind, ids: { account?: string; orgId?: string; workspaceId: string; projectId?: string }): string {
  if (kind === "personal") return `p:${ids.workspaceId}`;
  const base = `${ids.account ?? ""}/${ids.orgId ?? ""}/${ids.workspaceId}`;
  return kind === "project" ? `j:${base}/${ids.projectId ?? ""}` : `w:${base}`;
}

/** The scope of a local (or personal-copy) workspace: owner, full access, nothing leaves the device. */
export function personalCollabScope(workspaceId: string, label?: { workspace?: string; project?: string; org?: string }): CollabScope {
  return {
    kind: "personal", key: collabScopeKey("personal", { workspaceId }), workspaceId,
    label: { workspace: label?.workspace ?? workspaceId },
    role: "owner", capabilities: capabilitiesFor("owner", "personal"),
  };
}

const isRec = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const str = (x: unknown): x is string => typeof x === "string" && x.length > 0;

/**
 * Strict check of a scope that crossed a boundary (`init.collab`, a `collab.scope` push). Returns a clean copy or a
 * readable problem starting with "collab". Capabilities may be narrower than the role's table, never wider.
 */
export function parseCollabScope(x: unknown): { ok: true; scope: CollabScope } | { ok: false; problem: string } {
  const bad = (problem: string) => ({ ok: false as const, problem });
  if (!isRec(x)) return bad("collab must be an object");
  const kind = x.kind as CollabScopeKind;
  if (!COLLAB_SCOPE_KINDS.includes(kind)) return bad('collab.kind must be "personal", "workspace" or "project"');
  if (!str(x.workspaceId)) return bad("collab.workspaceId must be a non-empty string");
  for (const k of ["account", "orgId", "projectId", "sharedFrom"] as const) if (x[k] !== undefined && !str(x[k])) return bad(`collab.${k} must be a non-empty string when present`);
  if (kind === "project" && !str(x.projectId)) return bad("collab.projectId is required in a project scope");
  if (kind !== "personal" && !str(x.account)) return bad("collab.account is required in a team scope");
  if (!str(x.key)) return bad("collab.key must be a non-empty string");
  const prefix = kind === "personal" ? "p:" : kind === "workspace" ? "w:" : "j:";
  if (!x.key.startsWith(prefix) || x.key.length <= prefix.length) return bad(`collab.key must start with "${prefix}" in a ${kind} scope`);
  const label = x.label;
  if (!isRec(label) || typeof label.workspace !== "string") return bad("collab.label must be {workspace, project?, org?}");
  for (const k of ["project", "org"] as const) if (label[k] !== undefined && typeof label[k] !== "string") return bad(`collab.label.${k} must be a string when present`);
  if (typeof x.role !== "string" || !KNOWN_ROLES.has(x.role)) return bad(`collab.role "${String(x.role)}" is not a known role`);
  const role = x.role as CollabRole;
  const c = x.capabilities;
  if (!isRec(c) || typeof c.canRead !== "boolean" || typeof c.canWrite !== "boolean" || typeof c.canArrange !== "boolean" || typeof c.isPersonal !== "boolean") return bad("collab.capabilities must be {canRead, canWrite, canArrange, isPersonal} booleans");
  if (c.isPersonal !== (kind === "personal")) return bad("collab.capabilities.isPersonal does not match collab.kind");
  if (kind === "personal" && role !== "owner") return bad('collab.role must be "owner" in a personal scope');
  const max = capabilitiesFor(role, kind);
  if ((c.canWrite && !max.canWrite) || (c.canArrange && !max.canArrange)) return bad(`collab.capabilities grant more than the role "${role}" allows`);
  let self: CollabScope["self"];
  if (x.self !== undefined) {
    if (!isRec(x.self) || !str(x.self.id) || typeof x.self.name !== "string") return bad("collab.self must be {id, name}");
    self = { id: x.self.id, name: x.self.name };
  }
  return {
    ok: true,
    scope: {
      kind, key: x.key, workspaceId: x.workspaceId,
      ...(str(x.account) ? { account: x.account } : {}), ...(str(x.orgId) ? { orgId: x.orgId } : {}), ...(str(x.projectId) ? { projectId: x.projectId } : {}), ...(str(x.sharedFrom) ? { sharedFrom: x.sharedFrom } : {}),
      label: { workspace: label.workspace, ...(typeof label.project === "string" ? { project: label.project } : {}), ...(typeof label.org === "string" ? { org: label.org } : {}) },
      role, ...(x.guest === true ? { guest: true } : {}),
      capabilities: { canRead: c.canRead, canWrite: c.canWrite, canArrange: c.canArrange, isPersonal: c.isPersonal },
      ...(x.guest === true ? { guest: true } : {}),
      ...(self ? { self } : {}),
    },
  };
}

// ------------------------------------------------------------------ rooms

/** Room names: lower-case, 1 to 64 characters. Rooms are per app; the app id comes from the token. */
export const COLLAB_ROOM_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;
/** The portal's caps (crates/mini-portal/src/service/collab.rs): read them here rather than writing the numbers again. */
export const COLLAB_LIMITS = {
  entryBytes: 32 * 1024, entryBytesMax: 64 * 1024, opsPerRequest: 50, peerSilenceMs: 45_000, tombstoneMs: 30 * 86_400_000, presenceMs: 20_000,
  /** Live entries plus arrangement keys of one room, and their total JSON size. */
  roomEntries: 2_000, roomBytes: 4 * 1024 * 1024,
  /** One serialized presence heartbeat. */
  presenceBytes: 4 * 1024,
} as const;

export type CollabErrorCode = "collab_forbidden" | "collab_conflict" | "collab_closed" | "collab_too_large" | "collab_invalid" | "collab_offline";

/** One shared entry. `pending` marks an optimistic local write the server has not numbered yet (`seq` is then `head + 0.5`). */
export interface CollabEntry<T> { id: string; value: T; seq: number; by: string; at: number; pending?: true }

export interface CollabCursor { target?: string; x?: number; y?: number; anchor?: number; head?: number }

export interface CollabPeer {
  id: string; name: string; role: CollabRole; session: string;
  /** Index 0-7 into the kit presence palette; paired with a shape, never colour alone. */
  hue: number;
  selection?: string[]; cursor?: CollabCursor; editing?: string;
  /** Ephemeral state an app shares while it lasts (an in-flight drag). Never stored, never numbered. */
  live?: Record<string, unknown>;
  at: number;
}

export type CollabDocEntry<T> = { value: T; seq: number; by: string; at: number } | { tomb: true; seq: number; by: string; at: number };
export type CollabDocArrangement<A> = { value: A; seq: number; by: string } | { tomb: true; seq: number; by: string };

/** A room's stored document. Merge rule: per entry or arrangement key, the higher `seq` wins. */
export interface CollabDoc<T, A> {
  v: 1;
  room: string;
  /** Highest seq applied. */
  head: number;
  entries: Record<string, CollabDocEntry<T>>;
  arrangement: Record<string, CollabDocArrangement<A>>;
}

/** Where a fork came from. `base` is the fork's own head right after the copy: later seqs are the fork's edits. */
export interface CollabOrigin { scopeKey: string; room: string; head: number; base: number; at: number }

export type WireOp =
  | { op: "set"; id: string; value: unknown; base?: unknown; seq?: number; ifSeq?: number; by?: string; at?: number }
  | { op: "del"; id: string; seq?: number; ifSeq?: number; by?: string; at?: number }
  | { op: "arr"; key: string; value: unknown | null; seq?: number; by?: string; /** Restore only. */ ifSeq?: number };

export interface WirePresence { session: string; id: string; name: string; role: CollabRole; selection?: string[]; cursor?: CollabCursor; editing?: string; live?: Record<string, unknown>; at: number }

/** What travels on the shell's `collab.local` relay between windows of one app. */
export type WireLocal =
  | { k: "ops"; head: number; session: string; ops: WireOp[]; roomGeneration?: string }
  | { k: "presence"; peer: WirePresence }
  | { k: "bye"; session: string };
