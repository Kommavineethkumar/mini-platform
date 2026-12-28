// Headless actions of the Portal app: the data of its widgets, and the organisation's documents for Notes (`kept.items` v1,
// kept.ts), and publishing one of the person's notes as an organisation page (orgPages.ts). Runs in the host's QuickJS runtime.
// It asks the portal with the app's own `portal.api` capability, and only with GET except for the two page actions, which
// answer the Notes app acting for the person and nobody else. Mini's launcher searches the organisation through it for the
// person alone (launcher.ts), and Schedule reads the days of the organisation's projects for them (`dates.items` v1,
// forSchedule.ts).
import { defineWorker } from "@mini/sdk/worker";
import type { WorkerCtx } from "@mini/sdk/worker";
import { approvalsWidget, notConnected, organisationWidget } from "./widgets";
import type { PortalWidget } from "./widgets";
import { projectsWidget, PROJECTS_TITLE } from "./projectsWidget";
import { datesOfProjects } from "./forSchedule";
import { type DatesInput, type DatesList, datesInRange, datesRefused, mayReadDates, parseDatesInput } from "@mini/sdk/dates";
import { isTeamWorkspace } from "@mini/types/workspace";
import { EMPTY_LIST, keptAbout, keptList, readsDocuments, type KeptReads, type KeptWhere } from "./kept";
import { PAGES_SOURCE, pageIdInput, pageRows, publishInput, publishPage, takeDownPage, type PortalRequest, type Published, type PublishInput } from "./orgPages";
import { CORE_APP } from "@mini/types/coreRoom";
import { asksAsPerson, findScreen, nothingScreen, type LauncherReads } from "./launcher";
import type { LauncherAnswer } from "@mini/types";
import { parseKeptSubject, type KeptAbout, type KeptAboutInput, type KeptList, type KeptListInput } from "@mini/sdk/kept";

export type PortalActions = {
  "portal.widget.approvals.v1": { input: Record<string, never> | undefined; output: PortalWidget };
  "portal.widget.organisation.v1": { input: Record<string, never> | undefined; output: PortalWidget };
  "portal.widget.projects.v1": { input: Record<string, never> | undefined; output: PortalWidget };
  "portal.kept.list.v1": { input: KeptListInput | undefined; output: KeptList };
  "portal.kept.about.v1": { input: KeptAboutInput | undefined; output: KeptAbout };
  "portal.launcher.search.v1": { input: { query?: string } | undefined; output: LauncherAnswer };
  "portal.dates.list.v1": { input: DatesInput; output: DatesList };
  "portal.page.publish.v1": { input: PublishInput | undefined; output: Published };
  "portal.page.takeDown.v1": { input: { pageId: string } | undefined; output: { ok: true } };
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
/** Any request, with its status: for the page actions, which read a refusal themselves. */
const requester = (ctx: WorkerCtx): PortalRequest => (method, path, body) =>
  ctx.cap<{ status: number; body: any }>("portal.api", "request", { account: ctx.context.account, method, path, ...(body === undefined ? {} : { body }) });

/** The organisation a page action is for: Notes acting for the person, in a team workspace. Anything else is refused before the portal hears of it. */
function pageOrg(ctx: WorkerCtx): string {
  if (!readsDocuments(ctx.actor as never, ctx.task)) throw Object.assign(new Error("Only you can publish or take down a page, from Notes."), { code: "forbidden" });
  const w = where(ctx);
  if (typeof w === "string") throw Object.assign(new Error("Open a team workspace first. A page is for the organisation it belongs to."), { code: "conflict" });
  return w.org;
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

/** What the launcher's search asks the portal. The same short memory as above, so typing on asks for little more than the new name. */
function launcherReads(ctx: WorkerCtx, org: string): LauncherReads {
  const read = (path: string) => get(ctx, path, KNOWLEDGE_MAX_AGE_MS);
  return {
    me: () => read("me"),
    people: (q) => optional(read(`orgs/${enc(org)}/people?q=${enc(q)}&limit=50`)),
    snapshots: () => optional(read(`orgs/${enc(org)}/snapshots?limit=100`)),
    projects: (workspace) => optional(read(`workspaces/${enc(workspace)}/projects`)),
    room: (place, room) => optional(read(`orgs/${enc(org)}/collab/${place.kind}/${enc(place.id)}/${CORE_APP}/${room}`)),
    apps: async () => list(await ctx.cap("actions.invoke", "list", {}), "actions").map((a) => ({ id: a?.appId, name: a?.appName })),
  };
}

export default defineWorker<PortalActions>({
  /** "Find in your organisation" in Mini's launcher. Anyone but the person is answered before the portal hears of it. */
  async "portal.launcher.search.v1"(input, ctx) {
    if (!asksAsPerson(ctx.actor, ctx.task)) return nothingScreen("notYou");
    const w = where(ctx);
    if (typeof w === "string") return nothingScreen(w === "account" ? "personal" : "none");
    return findScreen(input, w.org, launcherReads(ctx, w.org));
  },

  /** `kept.items` v1: the documents of the organisation, workspace and project Notes is in, for Notes alone (kept.ts). */
  async "portal.kept.list.v1"(input, ctx) {
    const at = keptWhere(ctx);
    if (!readsDocuments(ctx.actor as never, ctx.task) || !at) return EMPTY_LIST;
    // Pages are read beside the documents; a portal that has none, or cannot say, leaves the documents as they are.
    const reads = knowledgeReads(ctx, at.org);
    const pages = await get(ctx, `orgs/${enc(at.org)}/snapshots?kind=page&limit=100`, KNOWLEDGE_MAX_AGE_MS).then((raw) => pageRows(raw, at.workspace), () => []);
    return keptList(input ?? {}, reads, at, { source: PAGES_SOURCE, rows: pages });
  },

  /** A note as a page for everyone in the organisation, or the next revision of one (orgPages.ts). */
  async "portal.page.publish.v1"(input, ctx) {
    const org = pageOrg(ctx);
    return publishPage(publishInput(input), org, requester(ctx));
  },

  async "portal.page.takeDown.v1"(input, ctx) {
    const org = pageOrg(ctx);
    return takeDownPage(pageIdInput(input), org, requester(ctx));
  },

  /** `dates.items` v1: target dates and open milestones of the projects this person can see, for them and their Schedule alone (forSchedule.ts). */
  async "portal.dates.list.v1"(input, ctx) {
    if (!mayReadDates(ctx.actor, ctx.task)) throw datesRefused();
    const range = parseDatesInput(input), w = where(ctx);
    if (typeof w === "string") return { icon: "flag", dates: [] };
    const read = (path: string) => optional(get(ctx, path, KNOWLEDGE_MAX_AGE_MS));
    return { icon: "flag", dates: datesInRange(await datesOfProjects(w.org, {
      me: () => get(ctx, "me", KNOWLEDGE_MAX_AGE_MS),
      summaries: (ws) => read(`workspaces/${enc(ws)}/projects/summary`),
      projects: (ws) => read(`workspaces/${enc(ws)}/projects`),
      summary: (p) => read(`projects/${enc(p)}/summary`),
      milestones: (p) => read(`projects/${enc(p)}/milestones`),
    }), range) };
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
    const about = org?.org ?? org;
    return approvalsWidget(list(rows, "requests"), about?.name, Date.now(), about?.role);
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

  /** The projects this person can see in the organisation in front (projectsWidget.ts), for the person and the app that draws the card. */
  async "portal.widget.projects.v1"(_input, ctx) {
    if (ctx.task || !["user", "app", "system"].includes(ctx.actor.kind)) throw Object.assign(new Error("This card is only for you, on your Dashboard or in the sidebar."), { code: "forbidden" });
    const w = where(ctx);
    if (typeof w === "string") return notConnected(PROJECTS_TITLE, w);
    const read = (path: string) => optional(get(ctx, path));
    return projectsWidget(w.org, {
      me: () => get(ctx, "me"),
      summaries: (ws) => read(`workspaces/${enc(ws)}/projects/summary`),
      projects: (ws) => read(`workspaces/${enc(ws)}/projects`),
      summary: (p) => read(`projects/${enc(p)}/summary`),
      tasks: () => read(`orgs/${enc(w.org)}/tasks`),
    });
  },
});
