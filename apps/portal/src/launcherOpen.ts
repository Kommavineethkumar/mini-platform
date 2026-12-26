// Where a row of "Find in your organisation" (launcher.ts) opens the Portal: on a person, on a new message or a task for
// someone, on a project whose board opens next, or on a new check-in of it; and "Invite people" in Mini itself. (A project or workspace alone and a shared page have
// readers of their own: place.ts, orgPages.ts.) Params are someone else's text, and Mini keeps them with the pane: opening a form
// and going on to Board count only for a few minutes after the row was made, so a pane that starts again tomorrow does neither.
import { bare, isEmail } from "./util";

export interface LauncherPlace { section: "people" | "messages" | "projects" | "members"; params: Record<string, string> }

export const FRESH_MS = 10 * 60_000;
const ID = /^[A-Za-z0-9_-]{1,100}$/;
const TO_MAX = 200, MAIL_MAX = 254;
const isId = (v: unknown): v is string => typeof v === "string" && ID.test(v);
const fresh = (v: unknown, now: number): boolean => typeof v === "string" && /^[0-9]{1,16}$/.test(v) && Math.abs(now - Number(v)) <= FRESH_MS;

export function launcherPlace(params: unknown, now = Date.now()): LauncherPlace | undefined {
  const p = params && typeof params === "object" ? (params as Record<string, unknown>) : {};
  if (p.section === "people" && isId(p.person)) return { section: "people", params: { person: p.person, ...(fresh(p.give, now) ? { give: "1" } : {}) } };
  // One recipient on one line: a name or an address, never a list.
  if (p.section === "messages" && typeof p.to === "string" && p.to.trim() && p.to.length <= TO_MAX && !/[\p{Cc}\p{Cf},;]/u.test(p.to) && fresh(p.at, now)) return { section: "messages", params: { to: p.to.trim() } };
  if (p.section === "projects" && isId(p.project) && fresh(p.board, now)) return { section: "projects", params: { project: p.project, board: "1" } };
  if (p.section === "projects" && isId(p.project) && fresh(p.checkin, now)) return { section: "projects", params: { project: p.project, checkin: "1" } };
  // Members with the invite dialog open, the workspace it was asked from already ticked in it, and the one address it is for.
  if (p.section === "members" && fresh(p.invite, now)) return { section: "members", params: { invite: "1", ...(isId(p.workspace) ? { inviteTo: p.workspace } : {}), ...(typeof p.mail === "string" && p.mail.length <= MAIL_MAX && isEmail(p.mail) ? { inviteMail: p.mail } : {}) } };
  return undefined;
}

/** The workspace a project's board is in, from the person's own tree; undefined when they cannot see the project. */
export const boardOf = (project: string, workspaces: readonly { id: string; projects?: readonly { id: string }[] }[]): { workspaceId: string; projectId: string } | undefined => {
  const w = workspaces.find((x) => x.projects?.some((p) => bare(p.id) === project));
  return w && { workspaceId: bare(w.id), projectId: project };
};
