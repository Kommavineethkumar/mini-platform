// Headless actions of the Portal app: the data of its widgets, and the organisation's documents for Notes (`kept.items` v1,
// kept.ts). Runs in the host's QuickJS runtime. It reads the portal with the app's own `portal.api` capability and only with
// GET: none of these actions changes anything.
import { defineWorker } from "@mini/sdk/worker";
import type { WorkerCtx } from "@mini/sdk/worker";
import { approvalsWidget, notConnected, organisationWidget } from "./widgets";
import type { PortalWidget } from "./widgets";
import { isTeamWorkspace } from "@mini/types/workspace";
import { EMPTY_LIST, keptAbout, keptList, readsDocuments, type KeptReads, type KeptWhere } from "./kept";
import { parseKeptSubject, type KeptAbout, type KeptAboutInput, type KeptList, type KeptListInput } from "@mini/sdk/kept";

export type PortalActions = {
  "portal.widget.approvals.v1": { input: Record<string, never> | undefined; output: PortalWidget };
  "portal.widget.organisation.v1": { input: Record<string, never> | undefined; output: PortalWidget };
  "portal.kept.list.v1": { input: KeptListInput | undefined; output: KeptList };
  "portal.kept.about.v1": { input: KeptAboutInput | undefined; output: KeptAbout };
};

/** "acct_1/org_2" -> "org_2": the portal takes the bare id. */
const bare = (id: string | undefined): string => (id ? id.slice(id.lastIndexOf("/") + 1) : "");
const enc = encodeURIComponent;

/**
 * How old an answer the knowledge reads accept from the host's short memory of `portal.api` reads (`maxAgeMs`,
 * CHANGE_REQUESTS portal-kept-PK1). A worker keeps nothing between calls, and Notes' rail, a source's page and a search are
 * different questions that each walk the same tree; with this, one walk serves them for a short while. It stays inside the
 * Portal's rule that a person's access is checked again at least once a minute. An older host ignores the key and asks
 * the portal every time, as before.
 */
export const KNOWLEDGE_MAX_AGE_MS = 20_000;

/** A GET through `portal.api`: the body of a 2xx answer, otherwise an error carrying the status (so a 403 can be told from a 500). */
async function get(ctx: WorkerCtx, path: string, maxAgeMs?: number): Promise<any> {
  const r = await ctx.cap<{ status: number; body: any }>("portal.api", "request", { account: ctx.context.account, method: "GET", path, ...(maxAgeMs ? { maxAgeMs } : {}) });
  if (r.status >= 200 && r.status < 300) return r.body;
  throw Object.assign(new Error(String(r.body?.error?.message ?? `The portal answered ${r.status}.`)), { status: r.status });
}
const list = (raw: any, key: string): any[] => (Array.isArray(raw) ? raw : Array.isArray(raw?.[key]) ? raw[key] : []);
/** A part the person may simply not be allowed to see (403, 404) is left out; anything else is a real failure. */
const optional = async <T>(p: Promise<T>): Promise<T | null> => { try { return await p; } catch (e) { const s = (e as { status?: number }).status; if (s === 403 || s === 404 || s === 405) return null; throw e; } };

/** The org the widget is about, or why there is none (a local workspace has no portal account). */
function where(ctx: WorkerCtx): { org: string } | "account" | "org" {
  if (!isTeamWorkspace(ctx.context)) return "account";
  const org = bare(ctx.context.org);
  return org ? { org } : "org";
}

/**
 * Where Notes is, for `kept.items`: the organisation and, when the context has them, the workspace and project, as bare
 * portal ids. Null for a local workspace or a context with no account or organisation.
 */
function keptWhere(ctx: WorkerCtx): KeptWhere | null {
  const w = where(ctx);
  if (typeof w === "string") return null;
  const workspace = bare(ctx.context.workspace), project = bare(ctx.context.project);
  return { org: w.org, ...(workspace ? { workspace } : {}), ...(workspace && project ? { project } : {}) };
}

/** The knowledge reads, through `portal.api` for the organisation of the context. What the person may not see reads as nothing. */
function knowledgeReads(ctx: WorkerCtx, org: string): KeptReads {
  const base = `orgs/${enc(org)}/knowledge`;
  return {
    tree: (path) => optional(get(ctx, `${base}/tree?path=${enc(path)}`, KNOWLEDGE_MAX_AGE_MS)),
    search: (q, limit) => optional(get(ctx, `${base}/search?q=${enc(q)}&limit=${limit}`, KNOWLEDGE_MAX_AGE_MS)),
  };
}

export default defineWorker<PortalActions>({
  /** `kept.items` v1: the documents of the organisation, workspace and project Notes is in, for Notes alone (kept.ts). */
  async "portal.kept.list.v1"(input, ctx) {
    const at = keptWhere(ctx);
    if (!readsDocuments(ctx.actor as never, ctx.task) || !at) return EMPTY_LIST;
    return keptList(input ?? {}, knowledgeReads(ctx, at.org), at);
  },

  /** `kept.items` v1 "about": a web page's link entries in those folders; any other subject has none. */
  async "portal.kept.about.v1"(input, ctx) {
    const at = keptWhere(ctx);
    const subject = parseKeptSubject((input as { subject?: unknown } | undefined)?.subject);
    if (!readsDocuments(ctx.actor as never, ctx.task) || !at) return { sections: [] };
    return keptAbout(input ?? {}, knowledgeReads(ctx, at.org), at, subject);
  },

  async "portal.widget.approvals.v1"(_input, ctx) {
    const w = where(ctx);
    if (typeof w === "string") return notConnected("Waiting for approval", w);
    const [org, rows] = await Promise.all([
      optional(get(ctx, `orgs/${enc(w.org)}`)),
      get(ctx, `orgs/${enc(w.org)}/agent-requests?status=pending`),
    ]);
    return approvalsWidget(list(rows, "requests"), (org?.org ?? org)?.name);
  },

  async "portal.widget.organisation.v1"(_input, ctx) {
    const w = where(ctx);
    if (typeof w === "string") return notConnected("Organisation", w);
    const base = `orgs/${enc(w.org)}`;
    const raw = await get(ctx, base);
    const org = raw?.org ?? raw;
    const admin = org?.role === "owner" || org?.role === "admin";
    // The overview is for administrators; a member's widget simply has no such rows.
    const [overview, teams] = await Promise.all([admin ? optional(get(ctx, `${base}/overview`)) : Promise.resolve(null), optional(get(ctx, `${base}/workspaces`))]);
    return organisationWidget({ name: org?.name, role: org?.role, overview, teams: teams === null ? null : list(teams, "workspaces") });
  },
});
