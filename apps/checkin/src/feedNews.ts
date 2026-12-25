// Which of the host's `portal.invalidate` events can be about the check-ins on screen. Pure.
//
// The host tells Check-ins what changed in the organisation: check-ins, tasks and milestones come under one scope, `tasks`, with
// the workspaces and projects they are in. A read for each task that anybody finishes anywhere would be far too many.
import type { Context } from "@mini/types";

const bare = (id: unknown): string => (typeof id === "string" ? id.slice(id.lastIndexOf("/") + 1) : "");
const names = (v: unknown): string[] => (Array.isArray(v) ? v.map(bare) : []);

/** An event that does not say what it is about counts, so that nothing is missed. */
export function feedNews(event: unknown, ctx: Pick<Context, "account" | "org" | "project">): boolean {
  const e = typeof event === "object" && event !== null ? event as Record<string, unknown> : {};
  if (e.account && ctx.account && e.account !== ctx.account) return false;
  if (e.orgId && ctx.org && bare(e.orgId) !== bare(ctx.org)) return false;
  if (!Array.isArray(e.scopes)) return true;
  if (!e.scopes.includes("tasks")) return false;
  const projects = names(e.projectIds);
  return projects.length === 0 || projects.includes(bare(ctx.project));
}
