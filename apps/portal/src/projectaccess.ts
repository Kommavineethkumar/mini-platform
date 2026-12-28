// Project access (Prompt 30): who can use a project and why, what one change would do, and whether it did it.
// Pure data and wording, no UI imports (unit-tested in projectaccess.test.ts).
import { PROJECT_ROLES, ROLE_LABEL, isOrgRole } from "./perms";
import type {
  AccessChange, AccessNotice, AccessPerson, AccessPreview, AccessReason, AccessSurface, AccessVerification, ProjectRoleChoice, SurfaceCheck, SurfaceRef,
} from "./types";
import { fmtTime, plural } from "./util";

// ---------------------------------------------------------------- why someone can use the project

/** A short chip for one reason: "Org admin", "Workspace member (Engineering)", "Project viewer". */
export function reasonLabel(r: AccessReason): string {
  const role = r.role ? r.role.toLowerCase() : "";
  switch (r.kind) {
    case "operator": return "Operator";
    case "org": return isOrgRole(r.role) ? `Org ${ROLE_LABEL[r.role].toLowerCase()}` : "Organisation";
    case "workspace": return `Workspace ${role || "member"}${r.scopeName ? ` (${r.scopeName})` : ""}`;
    case "project": return `Project ${role || "member"}`;
    case "share": return r.scopeName ? `From ${r.scopeName}` : "From another workspace";
  }
}

/** Their role in this project, when they are a member of it. */
export const projectRoleOf = (p: AccessPerson): string | null => p.reasons.find((r) => r.kind === "project")?.role ?? null;

// ---------------------------------------------------------------- what can be changed

export interface ChangeChoice { kind: AccessChange["kind"]; label: string }

/** The changes that make sense for this person: only what their reasons say they have can be taken away or changed. */
export function changeChoices(p: AccessPerson): ChangeChoice[] {
  const ws = p.reasons.find((r) => r.kind === "workspace");
  return [
    ...(p.reasons.some((r) => r.kind === "project")
      ? [{ kind: "removeProjectMember" as const, label: "Remove from this project" }, { kind: "setProjectRole" as const, label: "Change project role" }]
      : []),
    ...(ws ? [{ kind: "removeWorkspaceMember" as const, label: `Remove from the workspace${ws.scopeName ? ` “${ws.scopeName}”` : ""}` }] : []),
  ];
}

/** Project roles they could be moved to: every role but the one they have. */
export const roleChoices = (p: AccessPerson): ProjectRoleChoice[] => PROJECT_ROLES.filter((r) => r !== projectRoleOf(p));

export function buildChange(kind: AccessChange["kind"], userId: string, role: ProjectRoleChoice): AccessChange {
  return kind === "setProjectRole" ? { kind, userId, role } : { kind, userId };
}

/** The question the confirmation asks. */
export function changeTitle(c: AccessChange, who: string): string {
  switch (c.kind) {
    case "removeProjectMember": return `Remove ${who} from this project?`;
    case "setProjectRole": return `Make ${who} a project ${c.role}?`;
    case "removeWorkspaceMember": return `Remove ${who} from the workspace?`;
  }
}

export const changeConfirmLabel = (c: AccessChange): string => (c.kind === "setProjectRole" ? "Change role" : c.kind === "removeProjectMember" ? "Remove from project" : "Remove from workspace");

// ---------------------------------------------------------------- the access list

/** What a person can and cannot use, in the registry's order and words. */
export function surfaceSummary(p: AccessPerson, registry: AccessSurface[]): { allowed: string[]; denied: string[] } {
  const on = new Map(p.surfaces.map((s) => [s.key, s.allowed]));
  const allowed: string[] = [];
  const denied: string[] = [];
  for (const s of registry) (on.get(s.key) ? allowed : denied).push(s.label);
  return { allowed, denied };
}

// ---------------------------------------------------------------- the preview

/** "Still has access because …" lines: each reason reads after the person's name. */
export const keptBecause = (p: AccessPreview): string[] => (p.canOpenAfter ? p.keptBecause.map((r) => `${p.person.name} ${r.text}`) : []);

export const labels = (list: SurfaceRef[]): string => (list.length ? list.map((s) => s.label).join(", ") : "nothing");

/** One line per Agent: what it loses and what it keeps. */
export const agentLine = (a: AccessPreview["agents"][number]): string => `${a.name} loses ${labels(a.lost)}${a.kept.length ? ` and keeps ${labels(a.kept)}` : ""}.`;

export const otherProjectLine = (o: NonNullable<AccessPreview["workspace"]>["otherProjects"][number]): string =>
  o.lost.length ? `${o.name}: loses ${labels(o.lost)}${o.canOpenAfter ? "" : ", and can no longer open it"}.` : `${o.name}: no change.`;

/** The history that stays, as counts first and the portal's words after. Zero counts are left out. */
export function historyLines(h: AccessPreview["history"]): string[] {
  const counts = [
    h.tasksCreated && plural(h.tasksCreated, "task created", "tasks created"),
    h.comments && plural(h.comments, "comment"),
    h.tasksAssigned && plural(h.tasksAssigned, "task assigned to them", "tasks assigned to them"),
  ].filter(Boolean);
  return [...(counts.length ? [counts.join(" · ")] : []), h.text, ...(h.assignedText ? [h.assignedText] : [])];
}

// ---------------------------------------------------------------- the check after a change

export interface VerifyRow { who: string; surface: string; expected: boolean; allowed: boolean; ok: boolean }

/** Every check made after the change, for the person, their Agents and the workspace's other projects. */
export function verificationRows(v: AccessVerification, person: string, label: (key: string) => string): VerifyRow[] {
  const rows = (who: string, list: SurfaceCheck[]) => list.map((c) => ({ who, surface: label(c.key), expected: c.expected, allowed: c.allowed, ok: c.ok }));
  return [
    ...rows(person, v.surfaces),
    ...v.agents.flatMap((a) => rows(`${a.name} (Agent)`, a.surfaces)),
    ...v.otherProjects.flatMap((o) => rows(`${person} in ${o.name}`, o.surfaces)),
  ];
}

export function verificationSummary(v: AccessVerification, rows: VerifyRow[]): string {
  const bad = rows.filter((r) => !r.ok).length;
  if (v.ok && !bad) return `Verified: all ${plural(rows.length, "check")} match what the preview said.`;
  return `Check failed: ${bad} of ${plural(rows.length, "check")} did not match the preview. Look at the rows marked as a mismatch, then preview the change again.`;
}

export const allowedText = (allowed: boolean): string => (allowed ? "Can use" : "No access");

// ---------------------------------------------------------------- errors and notices

const detailOf = (e: unknown): Record<string, unknown> => {
  const d = (e as { detail?: unknown } | null | undefined)?.detail;
  return d && typeof d === "object" ? (d as Record<string, unknown>) : {};
};

/** `409 stale_preview`: someone changed the membership after the preview was made. */
export const isStalePreview = (e: unknown): boolean => detailOf(e).code === "stale_preview";

/** `404 access_removed`: the person was removed from this project or workspace (the portal says who and when). */
export const isAccessRemoved = (e: unknown): boolean => detailOf(e).code === "access_removed";

/** The removal notice carried by an `access_removed` error, when it has one. */
export function noticeFromError(e: unknown): AccessNotice | null {
  const n = detailOf(e).notice as Partial<AccessNotice> | undefined;
  return isAccessRemoved(e) && n && typeof n.message === "string" ? (n as AccessNotice) : null;
}

/** "Priya Nair removed you from Harbor on 2 Dec at 16:20." The one line a removal notice opens with. */
export function noticeHeadline(n: AccessNotice): string {
  const who = n.removedBy ? n.removedBy.name || n.removedBy.email : "An administrator";
  const how = n.via === "access_review" ? " in an access review" : "";
  const d = new Date(n.at);
  const when = Number.isFinite(n.at) && n.at > 946_684_800_000
    ? ` on ${d.toLocaleDateString(undefined, { day: "numeric", month: "short" })} at ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`
    : "";
  return `${who} removed you from ${n.scopeName}${how}${when}.`;
}

/** Whether they already asked to be let back in and are waiting. */
export const noticeRequested = (n: AccessNotice): boolean => n.request?.status === "pending";

/** Who removed them, how and when, for the line under the notice's message. */
export function noticeMeta(n: AccessNotice): string {
  const by = n.removedBy ? `Removed by ${n.removedBy.name || n.removedBy.email}` : "Removed";
  return `${by}${n.via === "access_review" ? " in an access review" : ""} · ${fmtTime(n.at)}`;
}
