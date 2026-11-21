// Headless actions of the Portal app: the data of its widgets. Runs in the host's QuickJS runtime. It reads the portal with the
// app's own `portal.api` capability and only with GET: a widget never changes anything.
import { defineWorker } from "@mini/sdk/worker";
import type { WorkerCtx } from "@mini/sdk/worker";
import { approvalsWidget, notConnected, organisationWidget } from "./widgets";
import type { PortalWidget } from "./widgets";

export type PortalActions = {
  "portal.widget.approvals.v1": { input: Record<string, never> | undefined; output: PortalWidget };
  "portal.widget.organisation.v1": { input: Record<string, never> | undefined; output: PortalWidget };
};

/** "acct_1/org_2" -> "org_2": the portal takes the bare id. */
const bare = (id: string | undefined): string => (id ? id.slice(id.lastIndexOf("/") + 1) : "");
const enc = encodeURIComponent;

/** A GET through `portal.api`: the body of a 2xx answer, otherwise an error carrying the status (so a 403 can be told from a 500). */
async function get(ctx: WorkerCtx, path: string): Promise<any> {
  const r = await ctx.cap<{ status: number; body: any }>("portal.api", "request", { account: ctx.context.account, method: "GET", path });
  if (r.status >= 200 && r.status < 300) return r.body;
  throw Object.assign(new Error(String(r.body?.error?.message ?? `The portal answered ${r.status}.`)), { status: r.status });
}
const list = (raw: any, key: string): any[] => (Array.isArray(raw) ? raw : Array.isArray(raw?.[key]) ? raw[key] : []);
/** A part the person may simply not be allowed to see (403, 404) is left out; anything else is a real failure. */
const optional = async <T>(p: Promise<T>): Promise<T | null> => { try { return await p; } catch (e) { const s = (e as { status?: number }).status; if (s === 403 || s === 404 || s === 405) return null; throw e; } };

/** The org the widget is about, or why there is none (a local workspace has no portal account). */
function where(ctx: WorkerCtx): { org: string } | "account" | "org" {
  if (!ctx.context.account || ctx.context.workspace?.startsWith("local:")) return "account";
  const org = bare(ctx.context.org);
  return org ? { org } : "org";
}

export default defineWorker<PortalActions>({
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
