// The Dashboard's view of the host, as one typed interface. The real implementation talks HTTP with the app token and the
// SDK; tests use a fake with the same shape. Everything the person could read as an error is turned into plain words here.
import { cut } from "./core/cut";
import type { ActionsWanted } from "@mini/sdk";
import { widgetOptionProblems, type Context, type WidgetOption } from "@mini/types";
import type { ActionDef, JsonSchema, Size, WidgetDecl } from "./core/types";
import { MIN_REFRESH, SIZES } from "./core/types";
import { normalizeWidgetData } from "./core/data";
import { readBack, type Back } from "./core/pins";
import { appNameFromId } from "@mini/types/appNames";

export class DashError extends Error {
  constructor(public code: string, message: string, public pending?: boolean) { super(message); }
}

export interface PendingRequest {
  id: string; kind: string; summary: string; risk: "low" | "medium" | "high"; appId?: string; actorName?: string; createdAt: number;
  /** Agent IDs (Labs): who an MCP tool call signs in to its server as (`detail.card.agentId`). Information only: it changes no offer. */
  agentId?: RequestAgentId;
}
/** `short`: the agent ("agent/dev.mini.agent"), or `NO_AGENT_ID` outside the server's workspace fence; `text`: the host's sentence. */
export interface RequestAgentId { short: string; text: string; outside?: true }
/** What the row says for an agent outside the server's workspace fence: it gets no agent ID there. */
export const NO_AGENT_ID = "No agent ID here";
export interface ActivityRow { id: string; at: number; appId?: string; action?: string; kind: string; summary: string; result: string; actorKind: string;
  /** The app that did it, when an app did. */ byApp?: string; /** What the action may change (`none` for a read). */ side?: string;
  /** Of a hand-off: what was sent, and the ids that open the thing it is about in the sending app (`back`) and what the other app made of it (`made`). */ intent?: string; back?: Back; made?: Back }
export interface WidgetList { decls: WidgetDecl[]; source: "widgets" | "apps" | "none"; note?: string }
export type RequestsResult = { ok: true; requests: PendingRequest[] } | { ok: false; reason: "forbidden" | "error"; message: string };
export interface AppSummary { count: number | null; apps: { id: string; name: string }[]; sessions: number | null; source: "apps" | "actions" }
export interface HostWidget { status: "loading" | "ok" | "stale" | "error" | "paused" | "off"; data: unknown; updatedAt?: number | null; reason?: string; error?: string }
/** `context`: another place the person has, like a project of this workspace; the shell goes there first. */
export interface OpenArgs { app: string; view?: string; params?: unknown; slot?: string; context?: Context }

/** Schedule's day with titles. Only `readDay` reads it. */
export const DAY_ACTION = "schedule.day.v1";
/** The person's own working hours, as Schedule keeps them. Only `readHours` reads it. */
export const HOURS_ACTION = "schedule.hours.read.v1";
/** The time the person set aside for tasks, named after them. Only `readBlocks` reads it. */
export const BLOCKS_ACTION = "schedule.blocks.list.v1";
/** What was decided in the person's team meetings, and their own next steps. Only `readOutcomes` reads it. */
export const OUTCOMES_ACTION = "schedule.meetings.outcomes.v1";
/** What became of a hand-off: `none` means no app here takes it, `cancelled` that the person closed the chooser. */
export interface SentIntent { ok: boolean; status: string; handler?: string | null; /** What the action of the app that took it answered. */ output?: unknown; message?: string }
/** `onPending`: Mini asks the person first. `onAllowed`: they said yes. `signal`: stop waiting for them. */
export interface PressOptions { onPending?: () => void; onAllowed?: () => void; signal?: AbortSignal }

export interface HostApi {
  widgets(): Promise<WidgetList>;
  /** The actions here. All of them is a couple of megabytes: whoever knows which it looks for names them in `only`. */
  actions(only?: ActionsWanted): Promise<ActionDef[]>;
  /** Run an action to draw a widget. A `none` action that needs a decision is reported, never waited for. `at`: in another place the person has; the host refuses one they do not. */
  invokeRead(action: string, input: unknown, at?: Context): Promise<unknown>;
  /**
   * The person's days with the titles of their Only me events (Schedule's `schedule.day.v1`, which answers the Dashboard itself),
   * for a card the Dashboard draws on its own; null when Schedule has no such action here. No tile may read it: a tile's action can
   * be chosen by an assistant, and what tiles show is handed to other apps (startPublisher.ts), so the two reads around this refuse it.
   */
  readDay?(input: unknown): Promise<unknown>;
  /** The hours the person works on some days, for the same card and with the same care: no tile may read them. Null when Schedule cannot say. */
  readHours?(input: unknown): Promise<unknown>;
  /** The time set aside for tasks and for focus, for "The week ahead" and with the same care: no tile may read it. Null when Schedule cannot say. */
  readBlocks?(input: unknown): Promise<unknown>;
  /** What came of the person's team meetings on some days, for "Your week in review" and with the same care. Null when Schedule cannot say. */
  readOutcomes?(input: unknown): Promise<unknown>;
  /** Run an action because the person pressed a button: waits for approvals. `o`: told while Mini asks them first, and a way to stop waiting. */
  invokePerson(action: string, input: unknown, o?: PressOptions): Promise<unknown>;
  /** What the host's widget runtime (AK19) knows of an app widget: runs it when due, applies its budgets, and says if it is stale, paused or off. */
  /** `force`: run the widget now instead of answering from the host's cache (a manual Refresh or Retry). */
  widgetRead?(app: string, widget: string, input?: Record<string, unknown>, force?: boolean): Promise<HostWidget>;
  /** The app widgets on screen now (an empty list when hidden): the host refreshes those only. */
  widgetWatch?(list: { app: string; widget: string; input?: Record<string, unknown> }[]): Promise<void>;
  activity(limit: number): Promise<ActivityRow[]>;
  requests(): Promise<RequestsResult>;
  summary(): Promise<AppSummary>;
  appIconUrl(appId: string): string;
  openView(a: OpenArgs): void;
  /** `ask.agent`: the intent chooser first; when no one answers, the Agent's own panel. `asked`: the person typed it here and pressed Ask, so it is not a draft. */
  askAgent(prompt: string, attachments?: { kind: string; title: string; label: string; text: string }[], asked?: boolean): Promise<"intent" | "view" | "cancelled" | "pending">;
  /**
   * Hand something to another app (CONTRACT § 3.8): Mini shows its chooser, or uses the app the person chose for good. `choose`
   * always asks. Rejects only when no answer came at all.
   */
  sendIntent?(intent: string, data: Record<string, unknown>, choose?: boolean): Promise<SentIntent>;
  toast(text: string): void;
  /** The org policy of the current workspace (`GET /api/v1/policy`). Answers "no policy" when there is none or the host cannot say. */
  policy?(): Promise<unknown>;
  /** This app's effective org settings from the portal (`GET /api/v1/apps/{id}/org-config`); null outside an org or when unavailable. */
  orgConfig?(): Promise<{ values: Record<string, unknown>; stale?: boolean } | null>;
}

/** What the network library said comes after the host's colon ("Could not reach the portal: io: ..."); it says nothing to a person. */
export const withoutTail = (msg: string): string => msg.replace(/^(Could not reach the portal): .*$/s, "$1. Check your connection, then try again.");

/** What went wrong, in words a person can act on. */
export function explain(e: unknown, what = "That"): string {
  const code = (e as { code?: string })?.code;
  const msg = (e as { message?: string })?.message ?? String(e);
  switch (code) {
    case "network_error": return "Can't reach Mini right now. Is it still running?";
    case "timeout": return `${what} took too long. Try again.`;
    case "request_denied": return "You said no to that.";
    case "request_expired": return "Nobody answered the approval request in time.";
    case "denied_by_rule": return "A rule blocks that.";
    case "capability_not_granted":
    case "capability_not_declared": return "Dashboard is not allowed to do that. Allow it in the app's settings.";
    case "forbidden": return msg && msg !== "forbidden" ? msg : "Dashboard is not allowed to do that.";
    case "not_found": return "That is no longer there. The app may have been removed.";
    case "worker_error": return msg;
    case "upstream_error": return withoutTail(msg);
    case "unsupported_role": return "That is not available on this Mini.";
    default: return msg || "Something went wrong. Try again.";
  }
}

/** Why an app's widget could not be read, when Mini has what it showed before. Short: a tile's line has some forty letters, and how old it is stands after it. */
export const whyNotRead = (error: string | undefined): string => (/^Sign in again\b/.test(error ?? "") ? "You are signed out" : /^Could not reach the portal\b/.test(error ?? "") ? "Could not reach the portal" : "Couldn't refresh");

export const asDashError = (e: unknown): DashError => (e instanceof DashError ? e : new DashError((e as { code?: string })?.code ?? "internal", explain(e)));

// ---------------------------------------------------------------- parsing what the host sends (never trusted)
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max = 300): string | undefined => (typeof v === "string" && v ? cut(v, max) : undefined);

function parseSizes(v: unknown): Size[] {
  const s = (Array.isArray(v) ? v : []).filter((x): x is Size => (SIZES as unknown[]).includes(x));
  return s.length ? SIZES.filter((z) => s.includes(z)) : ["m"];
}

/** What a person may choose about a widget, when it is all as the contract says; else nothing is offered. */
function parseOptions(v: unknown): WidgetOption[] | undefined {
  if (!Array.isArray(v) || !v.length) return undefined;
  return widgetOptionProblems(v, v.filter(isObj).map((o) => ({ id: o.from, sideEffect: "none" }))).length ? undefined : (v as WidgetOption[]);
}

export function parseDecl(w: unknown, app?: { id: string; name: string; icon?: string }): WidgetDecl | null {
  if (!isObj(w)) return null;
  const appId = str(w.appId, 200) ?? app?.id, id = str(w.id, 100), title = str(w.title, 100);
  // A widget with a `source` (AK19) has no action of its own: the host runs it.
  const action = str(w.action, 200) ?? (typeof w.sourceKind === "string" || isObj(w.source) ? "" : undefined);
  if (!appId || !id || action === undefined || !title) return null;
  const placements = Array.isArray(w.placements) ? w.placements.filter((x): x is string => typeof x === "string") : undefined;
  const sizes = parseSizes(w.sizes);
  const defaultSize = (SIZES as unknown[]).includes(w.defaultSize) && sizes.includes(w.defaultSize as Size) ? (w.defaultSize as Size) : sizes[0];
  const refresh = typeof w.refreshSec === "number" && w.refreshSec > 0 ? Math.max(MIN_REFRESH, w.refreshSec) : 300;
  const options = parseOptions(w.options);
  return { appId, appName: str(w.appName, 100) ?? app?.name ?? appId, icon: str(w.icon, 300) ?? app?.icon, id, title, description: str(w.description, 300), action, sizes, defaultSize, refreshSec: refresh, input: isObj(w.input) ? (w.input as JsonSchema) : undefined, privacy: str(w.privacy, 20), ...(options ? { options } : {}), ...(placements ? { placements } : {}), ...(isObj(w.preview) && typeof w.preview.kind === "string" && JSON.stringify(w.preview).length <= 8192 ? { preview: normalizeWidgetData(w.preview) } : {}) };
}

/** `GET /api/v1/widgets` → `{widgets: [...]}` (or a bare array). */
export function parseWidgets(json: unknown): WidgetDecl[] {
  const list = Array.isArray(json) ? json : isObj(json) && Array.isArray(json.widgets) ? json.widgets : [];
  return list.map((w) => parseDecl(w)).filter((w): w is WidgetDecl => !!w);
}

/** Fallback: `GET /api/v1/apps` rows carry the manifest, whose `widgets` field has the same declarations. */
/** True when the `GET /api/v1/apps` rows list `id` as an installed, enabled app. An unreadable list says nothing, so callers treat it as present. */
export function hasApp(json: unknown, id: string): boolean {
  return Array.isArray(json) && json.some((a) => isObj(a) && a.id === id && a.enabled !== false);
}

export function widgetsFromApps(json: unknown): WidgetDecl[] {
  const list = Array.isArray(json) ? json : [];
  const out: WidgetDecl[] = [];
  for (const a of list) {
    if (!isObj(a) || a.enabled === false) continue;
    const m = isObj(a.manifest) ? a.manifest : {};
    const app = { id: String(a.id ?? m.id ?? ""), name: String(a.name ?? m.name ?? a.id ?? ""), icon: typeof a.id === "string" ? `/api/v1/apps/${a.id}/icon` : undefined };
    // As the widgets endpoint has it: a widget's action is the app's own and changes nothing.
    const reads = Array.isArray(m.actions) ? new Set(m.actions.filter((x) => isObj(x) && x.sideEffect === "none").map((x) => x.id)) : null;
    for (const w of Array.isArray(m.widgets) ? m.widgets : []) { const d = parseDecl(w, app); if (d && (!d.action || !reads || reads.has(d.action))) out.push(d); }
  }
  return out;
}

export function parseActions(json: unknown): ActionDef[] {
  const list = Array.isArray(json) ? json : isObj(json) && Array.isArray(json.actions) ? json.actions : [];
  const out: ActionDef[] = [];
  for (const a of list) {
    if (!isObj(a) || typeof a.id !== "string") continue;
    const se = a.sideEffect;
    out.push({ id: a.id, appId: String(a.appId ?? ""), title: str(a.title, 200) ?? a.id, description: str(a.description, 400), input: isObj(a.input) ? (a.input as JsonSchema) : undefined, output: isObj(a.output) ? (a.output as JsonSchema) : undefined, /* One the host does not say is taken as the kind that is asked about. */ sideEffect: se === "none" || se === "local" || se === "destructive" ? se : "external", handler: str(a.handler, 20) });
  }
  return out;
}

/** The host card's Agent ID, or none: dropped unless text, server and agent are strings (as the shell's `hostCard` does). */
export function parseAgentId(v: unknown): RequestAgentId | undefined {
  if (!isObj(v) || typeof v.text !== "string" || typeof v.server !== "string" || typeof v.agent !== "string") return undefined;
  const outside = v.outside === true;
  const short = outside ? NO_AGENT_ID : str(v.agent.trim(), 40);
  const text = str(v.text.replace(/\s+/g, " ").trim(), 200);
  if (!short || !text) return undefined;
  return { short, text, ...(outside ? { outside: true as const } : {}) };
}

/** A request's summary: the host names the app that asks. An older one wrote its id ("dev.mini.checkin wants to …"), which is said by its name here. */
function askedBy(summary: unknown, actor: Record<string, unknown>): string | undefined {
  const s = str(summary, 300), id = actor.kind === "app" ? str(actor.appId, 200) : undefined;
  return s && id && s.startsWith(`${id} `) ? `${appNameFromId(id)}${s.slice(id.length)}` : s;
}

export function parseRequests(json: unknown): PendingRequest[] {
  const list = Array.isArray(json) ? json : isObj(json) && Array.isArray(json.requests) ? json.requests : [];
  const out: PendingRequest[] = [];
  for (const r of list) {
    if (!isObj(r) || typeof r.id !== "string" || (r.status !== undefined && r.status !== "pending")) continue;
    const actor = isObj(r.actor) ? r.actor : {};
    // The shown risk is never below the host card's, when the summary carries one (TRUST-SPEC.md 5.3).
    const card = isObj(r.detail) && isObj(r.detail.card) ? r.detail.card : {};
    const risk = [r.risk, card.risk].includes("high") ? "high" : [r.risk, card.risk].includes("medium") ? "medium" : "low";
    const agentId = parseAgentId(card.agentId);
    out.push({ id: r.id, kind: str(r.kind, 30) ?? "action", summary: askedBy(r.summary, actor) ?? "A request needs your decision", risk, appId: str(r.appId, 200), actorName: str(actor.name, 100) ?? (actor.kind === "agent" ? "Agent" : actor.kind === "app" && str(actor.appId, 200) ? appNameFromId(String(actor.appId)) : undefined), createdAt: typeof r.createdAt === "number" ? r.createdAt : Date.now(), ...(agentId ? { agentId } : {}) });
  }
  return out;
}

/** Reads another app makes only to draw the Dashboard's own widgets somewhere else (the Browser's new tab page), and Focus looking at
 *  its own timer. The host logs each one; they are not something the person did, and shown as activity they would push out what was. */
const PLUMBING_ACTIONS: ReadonlySet<unknown> = new Set(["dashboard.widgets.read.v1", "focus.session.status.v1"]);
/** What the Agent looks for by itself as it opens, under this name in place of a run's id: nobody asked it anything yet. */
const PLUMBING_RUNS: ReadonlySet<unknown> = new Set(["Load slash commands"]);
/** One app reading what it shows from another ("List recent PDFs for Notes"): nothing changed, and nobody did anything. */
const onlyRead = (r: Record<string, unknown>, by: unknown): boolean => by === "app" && r.result === "ok" && isObj(r.detail) && r.detail.sideEffect === "none";

export function parseActivity(json: unknown): ActivityRow[] {
  const list = Array.isArray(json) ? json : isObj(json) && Array.isArray(json.events) ? json.events : [];
  const out: ActivityRow[] = [];
  for (const r of list) {
    // What an app's worker wrote to its own log stands right after the action it belongs to, and says nothing a person did.
    if (!isObj(r) || typeof r.id !== "string" || PLUMBING_ACTIONS.has(r.action) || r.kind === "worker.log") continue;
    const actor = isObj(r.actor) ? r.actor : {}, d = isObj(r.detail) ? r.detail : {};
    if (onlyRead(r, actor.kind) || PLUMBING_RUNS.has(actor.runId)) continue;
    const byApp = str(actor.appId, 200), side = str(d.sideEffect, 20), intent = str(d.intent, 80), back = readBack(d.back), made = readBack(d.made);
    out.push({ id: r.id, at: typeof r.at === "number" ? r.at : 0, appId: str(r.appId, 200), action: str(r.action, 200), kind: str(r.kind, 40) ?? "event", summary: str(r.summary, 300) ?? str(r.action, 200) ?? "Something happened", result: str(r.result, 20) ?? "ok", actorKind: str(actor.kind, 20) ?? "user", ...(byApp ? { byApp } : {}), ...(side ? { side } : {}), ...(intent ? { intent } : {}), ...(back ? { back } : {}), ...(made ? { made } : {}) });
  }
  return out;
}

/** What an app handed to another, in the words a person uses for it (crates/mini-host/src/intents.rs writes the intent's own name). */
const HANDED: Record<string, string> = { "share.text": "text", "share.url": "a page", "create.note": "a note", "create.task": "a task", "create.event": "an event", "ask.agent": "a question", "open.url": "a link", "open.file": "a file" };
/** Activity summaries often start with "<app id>: …" or, for the person's own, "You: …"; show the part a person reads. */
export function activityTitle(r: Pick<ActivityRow, "summary"> & Partial<Pick<ActivityRow, "actorKind">>): string {
  const text = r.summary.replace(/^dev\.[\w.-]+:\s*/, "").replace(/^((?:Installed|Updated) .+) \(user\)$/, "$1")
    .replace(/^(.+?) sent ([a-z]+\.[a-z.]+) to (.+?) \(.*\)$/, (_, from: string, what: string, to: string) => `${from} sent ${HANDED[what] ?? "something"} to ${to}`);
  return r.actorKind === "user" ? text.replace(/^You:\s*(?=\S)/, "") : text;
}
export const asView = (app: string, view?: string, params?: unknown): OpenArgs => ({ app, view: view ?? "main", ...(params !== undefined ? { params } : {}) });
