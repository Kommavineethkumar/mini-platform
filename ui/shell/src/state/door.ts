// The door (Labs, `labs.door`): before you join an organisation from an invite, see its door. The organisation's name,
// who invited you and your role come from the portal's invite preview (`GET /portal/v1/invites/{token}/preview`, the same
// unauthenticated endpoint the portal's own invite page reads); the three lists, what it will be able to manage, see and
// never see, come from Portal's own role matrix and policy areas (apps/portal/src/perms.ts, policy.ts) and from what Mini's
// join itself sends. Nothing here is marketing copy: each line says where it comes from, and what Mini cannot know before
// you join is said plainly as unknown rather than guessed.
//
// Pure, apart from `fetchInvitePreview`, which is called only when the person asks to see the door, sends only the invite
// token to the portal address the join itself would use, and changes nothing anywhere. Joining is still the existing join
// (`api.connectAccount`), run only on the person's own press of Accept.
import type { ContextsTree, InstalledApp, OrgPolicyInfo } from "@mini/types";

/** The part of an installed app the lobby reads (an `InstalledApp`, or the shell's slim `ShellApp`). */
export type LobbyApp = Pick<InstalledApp, "required" | "scope" | "installs"> & { manifest: { name: string } };
import { PERMISSIONS, ROLE_BLURB, ROLE_LABEL, isOrgRole, type OrgRole } from "../../../../apps/portal/src/perms";
import { AREAS } from "../../../../apps/portal/src/policy";
import { sentencesFor, type PolicySentence } from "../../../../apps/portal/src/policyRead";

// ---------------------------------------------------------------- the invite preview

export interface InvitePreview {
  org: { id: string; name: string; slug?: string };
  inviter?: { name?: string; email?: string };
  email?: string;
  role?: string;
  message?: string;
  workspaces: { id: string; name: string }[];
  projects: { id: string; name: string; workspaceId?: string }[];
  expiresAt?: number;
  /** pending, accepted, revoked or expired (the portal's own words). */
  status?: string;
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const named = (v: unknown): { id: string; name: string; workspaceId?: string }[] =>
  Array.isArray(v) ? v.flatMap((x) => {
    const id = str((x as { id?: unknown })?.id), name = str((x as { name?: unknown })?.name);
    const workspaceId = str((x as { workspaceId?: unknown })?.workspaceId);
    return id && name ? [{ id, name, ...(workspaceId ? { workspaceId } : {}) }] : [];
  }) : [];

/** Read the portal's preview defensively: anything malformed is left out, and without an organisation there is no preview. */
export function parsePreview(raw: unknown): InvitePreview | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const o = r.org as Record<string, unknown> | undefined;
  const id = str(o?.id), name = str(o?.name);
  if (!id || !name) return undefined;
  const inv = r.inviter as Record<string, unknown> | null | undefined;
  const inviter = inv && (str(inv.name) || str(inv.email)) ? { name: str(inv.name), email: str(inv.email) } : undefined;
  return {
    org: { id, name, ...(str(o?.slug) ? { slug: str(o?.slug) } : {}) },
    inviter, email: str(r.email), role: str(r.role), message: str(r.message),
    workspaces: named(r.workspaces), projects: named(r.projects),
    expiresAt: typeof r.expiresAt === "number" && Number.isFinite(r.expiresAt) ? r.expiresAt : undefined,
    status: str(r.status),
  };
}

/** Where the preview lives: the same portal address the join uses, and only the token. */
export function previewUrl(portalUrl: string, token: string): string {
  return `${portalUrl.replace(/\/+$/, "")}/portal/v1/invites/${encodeURIComponent(token)}/preview`;
}

/** `why`: nothing answered, the portal knows no such invite, it asked to wait, or it said something Mini cannot use. */
export type PreviewResult = { ok: true; preview: InvitePreview } | { ok: false; reason: string; why?: "unreachable" | "unknown" | "busy" | "odd" };

/**
 * Ask the portal for the invite's preview. Read only: a GET with no credentials and no body, sending nothing but the token
 * the person pasted, to the portal it came from. Any failure is a plain reason, never a guess.
 */
export async function fetchInvitePreview(portalUrl: string, token: string, f: typeof fetch = fetch, signal?: AbortSignal): Promise<PreviewResult> {
  let r: Response;
  try { r = await f(previewUrl(portalUrl, token), { method: "GET", credentials: "omit", ...(signal ? { signal } : {}) }); }
  catch { return { ok: false, why: "unreachable", reason: "Mini could not reach the portal to read this invite." }; }
  if (r.status === 404) return { ok: false, why: "unknown", reason: "The portal does not know this invite link." };
  if (r.status === 429) return { ok: false, why: "busy", reason: "The portal asked Mini to slow down, so it could not read this invite just now." };
  if (!r.ok) return { ok: false, why: "odd", reason: `The portal could not show this invite (${r.status}).` };
  let body: unknown;
  try { body = await r.json(); } catch { return { ok: false, why: "odd", reason: "The portal's answer about this invite could not be read." }; }
  const preview = parsePreview(body);
  return preview ? { ok: true, preview } : { ok: false, why: "odd", reason: "The portal's answer about this invite could not be read." };
}

// ---------------------------------------------------------------- the three lists

/** Where a line comes from, said under it. */
export type DoorSource = "invite" | "roles" | "join" | "mini";
export const SOURCE_TEXT: Record<DoorSource, string> = {
  invite: "From the invite",
  roles: "From Portal's role matrix",
  join: "Sent by Mini when you join",
  mini: "How Mini keeps organisations apart",
};

export interface DoorItem { id: string; title: string; detail: string; source: DoorSource }
export type DoorListId = "manage" | "see" | "never";
export interface DoorList {
  id: DoorListId;
  title: string;
  items: DoorItem[];
  /** What Mini cannot know about this list before you join, said plainly. Always present: no list claims to be complete. */
  unknown: string;
}

export interface DoorModel {
  org: string;
  /** The portal's host, as the person can check it against the link they were sent. */
  host: string;
  inviter?: string;
  inviterEmail?: string;
  email?: string;
  role?: OrgRole;
  roleLabel: string;
  roleBlurb?: string;
  guest: boolean;
  message?: string;
  expiresAt?: number;
  /** Why the preview could not be read, when it could not. */
  previewProblem?: string;
  /** Why the invite cannot be used (expired, revoked, already used), in the portal's words. */
  invalid?: string;
  lists: [DoorList, DoorList, DoorList];
}

const ROLE_ORDER: OrgRole[] = ["owner", "admin", "approver", "developer", "member", "guest"];
const listWords = (xs: string[]): string => xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
const plural = (label: string) => `${label}s`;

/** "Owners and admins": the roles the matrix gives an unconditional yes, from Portal's own PERMISSIONS table. */
export function whoCan(permissionId: string): string {
  const p = PERMISSIONS.find((x) => x.id === permissionId);
  if (!p) return "No role";
  const roles = ROLE_ORDER.filter((r) => p.who[r] === "yes").map((r) => plural(ROLE_LABEL[r]));
  if (!roles.length) return "No role";
  const s = listWords(roles);
  return s[0]!.toUpperCase() + s.slice(1).toLowerCase();
}

const host = (portalUrl: string): string => { try { return new URL(portalUrl).host; } catch { return portalUrl; } };
const lowerFirst = (s: string) => s ? s[0]!.toLowerCase() + s.slice(1) : s;

function whereYouWork(p: InvitePreview | undefined): string | undefined {
  if (!p) return undefined;
  const ws = p.workspaces.map((w) => {
    const ps = p.projects.filter((x) => x.workspaceId === w.id).map((x) => x.name);
    return ps.length ? `${w.name} (${ps.join(", ")})` : w.name;
  });
  const loose = p.projects.filter((x) => !x.workspaceId || !p.workspaces.some((w) => w.id === x.workspaceId)).map((x) => x.name);
  const all = [...ws, ...loose];
  return all.length ? listWords(all) : undefined;
}

const STATUS_PROBLEM: Record<string, string> = {
  expired: "This invite has expired. Ask the person who invited you to send a new one.",
  revoked: "This invite was withdrawn by the organisation.",
  accepted: "This invite has already been used.",
};

/** The door for an invite, from the preview when there is one and from what Mini's join itself sends. */
export function doorModel(input: { portalUrl: string; preview?: InvitePreview; previewProblem?: string }): DoorModel {
  const p = input.preview;
  const role = p && isOrgRole(p.role) ? p.role : undefined;
  const guest = role === "guest";
  const orgName = p?.org.name ?? host(input.portalUrl);
  const where = whereYouWork(p);

  const manage: DoorItem[] = [
    { id: "membership", title: "Your role and membership", detail: `${whoCan("members.manage")} can change your role or remove you from ${orgName}.`, source: "roles" },
    {
      id: "workspaces", title: "The workspaces and projects you are in",
      detail: where
        ? `You will be added to ${where}. Organisation and workspace admins decide who is in each one.`
        : `${p ? "The invite names no workspace yet." : "Mini could not read which workspaces the invite names."} Organisation and workspace admins decide who is in each one.`,
      source: where ? "invite" : "roles",
    },
    { id: "policy", title: "Policy for Mini on this computer", detail: `Rules in ${AREAS.length} areas: ${listWords(AREAS.map((a) => a.label))}. ${whoCan("policies.edit")} edit and publish it.`, source: "roles" },
    { id: "agent", title: "High-risk requests from your agent", detail: `${whoCan("agent.decide")} decide them when the organisation's policy routes them there.`, source: "roles" },
    { id: "skills", title: "Team skills your agent gets", detail: `${whoCan("skills.publish")} publish them. Each publish adds a version, and members' agents get the latest.`, source: "roles" },
  ];
  // Guests do not use the organisation's AI Gateway (Portal's matrix: every member except guests), so it manages nothing of theirs.
  if (!guest) manage.push({ id: "gateway", title: "AI Gateway budgets", detail: `${whoCan("gateway.manage")} configure the organisation's AI Gateway and its budgets. You can see the budget and your own spend.`, source: "roles" });
  // A cell the matrix marks "policy" is something only the organisation's policy decides for this role.
  if (role) for (const perm of PERMISSIONS) if (perm.who[role] === "policy") manage.push({ id: `perm:${perm.id}`, title: `Whether you may ${lowerFirst(perm.label)}`, detail: perm.note ?? "The organisation's policy decides.", source: "roles" });

  const see: DoorItem[] = [
    { id: "identity", title: "Your name and email address", detail: `You type them here, and joining sends them to ${host(input.portalUrl)}.`, source: "join" },
    { id: "device", title: "This computer's name, system and Mini version", detail: "Mini sends them when it signs in, and Portal lists them under Devices.", source: "join" },
    { id: "activity", title: "What happens in its workspaces", detail: `Events in ${orgName}'s workspaces go to its audit log, which ${lowerFirst(whoCan("audit.read"))} can read.`, source: "roles" },
  ];

  const never: DoorItem[] = [
    { id: "personal", title: "Your Personal workspace and others on this computer", detail: `They are not part of ${orgName}: only events in its own workspaces go to its audit log, and leaving keeps them.`, source: "mini" },
  ];
  // Guests cannot submit shared compute jobs, so the promise about them does not apply.
  if (!guest) never.push({ id: "compute", title: "Your team's shared compute inputs and results", detail: "Nobody sees another team's inputs or results.", source: "roles" });

  const roleUnknown = role ? "" : " Mini could not read which role you will join with, so this list does not change with it.";
  const lists: [DoorList, DoorList, DoorList] = [
    { id: "manage", title: "They can manage", items: manage, unknown: `Which rules ${orgName} has actually set cannot be read before you join: Portal shows its published policy only to members.${roleUnknown}` },
    { id: "see", title: "They can see", items: see, unknown: `How long ${orgName} keeps its audit log is part of its policy, which Mini cannot read before you join.` },
    { id: "never", title: "They can't see", items: never, unknown: "Portal publishes no list of what an organisation cannot see, so anything not named here is unknown." },
  ];

  return {
    org: orgName,
    host: host(input.portalUrl),
    inviter: p?.inviter?.name ?? p?.inviter?.email,
    inviterEmail: p?.inviter?.name ? p.inviter.email : undefined,
    email: p?.email,
    role,
    roleLabel: role ? ROLE_LABEL[role] : p?.role ? p.role : "Unknown",
    roleBlurb: role ? ROLE_BLURB[role] : undefined,
    guest,
    message: p?.message,
    expiresAt: p?.expiresAt,
    previewProblem: p ? undefined : input.previewProblem ?? "Mini has not read this invite yet.",
    invalid: p?.status && p.status !== "pending" ? STATUS_PROBLEM[p.status] ?? `This invite is ${p.status}.` : undefined,
    lists,
  };
}

// ---------------------------------------------------------------- the lobby, after Accept

export interface LobbyModel {
  org: string;
  roleLabel: string;
  guest: boolean;
  /** Workspaces of the organisation now on this Mac (from Mini's own list), or the invite's names until they arrive. */
  workspaces: string[];
  workspacesFrom: "mini" | "invite" | "none";
  /** Required apps installed on this Mac. */
  required: string[];
  /** The organisation's policy in plain words, from the host's copy of it, or why it is not there yet. */
  policy: { sentences: PolicySentence[] } | { unknown: string };
}

/** The org's account on this Mac after joining: the one the join answered with, or the one holding the invite's org. */
function joinedOrg(tree: ContextsTree | undefined, orgId: string | undefined, accountId: string | undefined) {
  for (const a of tree?.accounts ?? []) {
    if (accountId && a.id !== accountId) continue;
    const o = a.orgs.find((x) => (orgId ? x.id === orgId : true));
    if (o) return { account: a, org: o };
  }
  return undefined;
}

/** A required app that belongs to the joined organisation: scoped to it or to one of its workspaces or projects. */
function inOrg(a: LobbyApp, org: { id: string; workspaces: { id: string; projects: { id: string }[] }[] } | undefined): boolean {
  if (!org) return false;
  const ids = new Set([org.id, ...org.workspaces.flatMap((w) => [w.id, ...w.projects.map((x) => x.id)])]);
  const scopes = [a.scope, ...(a.installs ?? []).filter((i) => i.required).map((i) => i.scope)];
  return scopes.some((s) => s.kind !== "user" && s.kind !== "public" && !!s.id && ids.has(s.id));
}

/** What is being set up: workspaces, required apps and the policy in force, each only as far as Mini already holds it. */
export function lobbyModel(input: { preview?: InvitePreview; portalUrl: string; accountId?: string; tree?: ContextsTree; apps: LobbyApp[]; policy?: OrgPolicyInfo | null }): LobbyModel {
  const p = input.preview;
  const found = joinedOrg(input.tree, p?.org.id, input.accountId);
  const role = isOrgRole(found?.org.role) ? found!.org.role as OrgRole : p && isOrgRole(p.role) ? p.role : undefined;
  const mine = found?.org.workspaces.map((w) => w.name) ?? [];
  const invited = p?.workspaces.map((w) => w.name) ?? [];
  const orgName = found?.org.name ?? p?.org.name ?? host(input.portalUrl);
  const pol = input.policy;
  const policy: LobbyModel["policy"] = pol && found && pol.org === found.org.id && pol.fetchedAt
    ? { sentences: AREAS.flatMap((a) => sentencesFor(a.id, pol.policy?.[a.id])).filter((s) => !s.isDefault) }
    : { unknown: `Mini has not fetched ${orgName}'s policy yet. It shows in its workspaces, with a lock on each setting it decides.` };
  return {
    org: orgName,
    roleLabel: role ? ROLE_LABEL[role] : found?.org.role ?? p?.role ?? "Unknown",
    guest: role === "guest",
    workspaces: mine.length ? mine : invited,
    workspacesFrom: mine.length ? "mini" : invited.length ? "invite" : "none",
    required: input.apps.filter((a) => a.required && inOrg(a, found?.org)).map((a) => a.manifest.name),
    policy,
  };
}
