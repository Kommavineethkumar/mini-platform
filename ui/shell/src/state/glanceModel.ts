// The glance model: one small, already-redacted summary of what Mini is doing, made in the main shell (the single owner of live
// state, see islandActivities.ts) and handed to the surfaces that live outside the main window: the menu bar popover and the notch
// island. Those surfaces only draw it and say what the person pressed (`GlanceAct`); the main shell checks each press against the
// model it last published (`glanceAllows`) before doing anything. Pure: no signals, no host calls.
import type { ApprovalRequest, RequestKind, Risk } from "@mini/types";
import type { PresentedActivity } from "@mini/sdk/island";
import { cardFor, hostCard, inPlace as cellsAllowInPlace, requestStainHint, safeText, type ApprovalCard, type CardCell, type OfferId, type UndoState } from "./trustModel";
import { summaryShown } from "./summaryShown";

export const GLANCE_VERSION = 1 as const;
export const GLANCE_REQUESTS_MAX = 3;
export const GLANCE_ACTIVITIES_MAX = 4;
export const GLANCE_ACTIVITY_ACTIONS_MAX = 3;
export const GLANCE_STATUS_MAX = 4;
export const GLANCE_ACTIONS_MAX = 6;
export const GLANCE_WIDGETS_MAX = 4;
export const GLANCE_TEXT_MAX = 120;
const ID_MAX = 200;
/** Round one hundred and forty-five: at most this many area ids ride on a stopped row and on its Open in Library press. */
export const GLANCE_AREAS_MAX = 16;

/** Who is looking. `dnd` changes no content: it only quiets the tray mark and the island. */
export type GlanceAudience = "open" | "locked" | "presenting" | "dnd";
const AUDIENCES: readonly GlanceAudience[] = ["open", "locked", "presenting", "dnd"];

/**
 * The Line form of a request's card (TRUST-SPEC 5.11): line 1 "What → Where", line 2 "Cost · Undo glyph and word". Only made
 * from a card the host built, and only when What, Where and Undo are known and each fits one line.
 */
export interface GlanceLine {
  what: string; where: string; cost: string; undo: string; undoState: UndoState;
  /**
   * Agent IDs (Labs): who an MCP tool call signs in to its server as, from the card's `agentId`. Information only: it never
   * changes what the row offers or whether it is decided in place. `short` is the agent ("agent/dev.mini.agent"), or
   * `GLANCE_NO_AGENT_ID` for an agent outside the server's workspace fence; `text` is the host's whole sentence, for a title.
   */
  agent?: GlanceAgentId;
}
export interface GlanceAgentId { short: string; text: string; outside?: true }
export interface GlanceRequest {
  id: string; appId: string; appName: string;
  /** The card's title, or the request's summary when the host built no card. "Needs you" while presenting. */
  summary: string;
  risk: Risk;
  /**
   * May be allowed once, or not allowed, without opening Mini: a host card whose line shows What, Where and Undo, risk below
   * high, nothing flagged or blocked. Otherwise the row offers Review only.
   */
  inPlace: boolean;
  line?: GlanceLine;
  /**
   * Labs Stain: "Carries a value from shop.example" when the lab is on and the request carries values a page showed
   * (`stainHint` in trustModel.ts). It names the site, never a value. Information only: it changes no offer and nothing
   * about `inPlace` (a stained request is never decided in place anyway). Never while presenting.
   */
  stain?: string;
  /** Presenting: the row says only that something needs you. */
  hidden?: true;
}
export interface GlanceActivity {
  key: string; appId: string; appName: string; title: string; subtitle?: string; icon?: string; tint?: string;
  /** 0..1, or `null` for "working, amount unknown". Absent: no bar. */
  progress?: number | null;
  /** The short text for the island's compact view. */
  compact?: string;
  ended?: boolean;
  actions: { id: string; label: string }[];
}
export interface GlanceStatus { appId: string; icon: string; text?: string; tint?: string; progress?: number }
export interface GlanceWidget {
  appId: string; widget: string; title: string; text: string;
  /**
   * Round one hundred and thirty-six: the row says the widget stopped because the person took back an area it needs, so it also
   * offers Open in Library, which opens the app's own page there (`{ library: appId }`). Optional: a presenter that does not
   * know it ignores it and the row only opens the app, as before.
   */
  library?: true;
  /**
   * Round one hundred and forty-five: with `library`, the ids of the areas it stopped for, so Open in Library lands on them
   * (`{ library, areas }`). Never drawn: the row's words name them in plain names. Optional, as `library` is.
   */
  areas?: string[];
}
export interface GlanceAction { appId: string; id: string; label: string; icon?: string }
export interface GlanceCounts { requests: number; urgent: number; activities: number }
export interface GlanceModel {
  v: typeof GLANCE_VERSION;
  audience: GlanceAudience;
  requests: GlanceRequest[];
  /** Pending requests beyond the ones listed. */
  requestsMore: number;
  activities: GlanceActivity[];
  status: GlanceStatus[];
  widgets: GlanceWidget[];
  actions: GlanceAction[];
  counts: GlanceCounts;
}

export interface GlanceInput {
  audience: GlanceAudience;
  requests: readonly ApprovalRequest[];
  /** Already passed through `buildPresented` with the current audience. */
  activities: readonly PresentedActivity[];
  status: readonly GlanceStatus[];
  /** Already redacted for the menu bar surface. */
  widgets: readonly GlanceWidget[];
  actions: readonly GlanceAction[];
  nameOf: (appId: string) => string;
  /**
   * What the host left after it refused a decision made here, by request id (`DecideRefusal.keep`). A row whose Allow once was
   * refused offers Review only from then on.
   */
  refused?: Readonly<Record<string, readonly OfferId[]>>;
  /** Labs Stain is on: a request that carries values a page showed says so on its row (`GlanceRequest.stain`). */
  stainLab?: boolean;
}

/**
 * `{ request }` opens that request's full card in Mini (the review dialog). `{ library }` opens that app's own page in the Library,
 * and only from a widget row that offers it (`GlanceWidget.library`).
 */
export type GlanceTarget = "mini" | "requests" | "customize" | { appId: string } | { request: string } | { library: string; areas?: string[] };
export type GlanceAct =
  | { kind: "decide"; id: string; decision: "allow" | "deny" }
  | { kind: "activity"; key: string; action: string }
  | { kind: "action"; appId: string; id: string }
  | { kind: "open"; target: GlanceTarget };

const cut = (s: unknown, max = GLANCE_TEXT_MAX): string => (typeof s === "string" ? s.trim().slice(0, max) : "");
const opt = (s: unknown, max = GLANCE_TEXT_MAX): string | undefined => cut(s, max) || undefined;
/** A kit icon name. Images are not carried for activities and actions, which keeps the model small. */
const kitIcon = (s: unknown): string | undefined => (typeof s === "string" && /^[a-z0-9-]{1,40}$/.test(s) ? s : undefined);

/** Kinds that need the full sheet in Mini: a secret, a consent screen, or an answer to type. */
const NEEDS_MINI: readonly RequestKind[] = ["credential", "install", "update", "question", "agent_connect"];
/** The longest a cell may be on the line: a card cell's headline (TRUST-SPEC 5.5 rule 2). */
export const GLANCE_CELL_MAX = 40;
/** What a presenting row says (TRUST-SPEC 5.11: presenting hides everything but "Needs you"). */
export const GLANCE_HIDDEN = "Needs you";

/** The Agent ID cell for an agent outside the server's workspace fence: it gets no ID there. */
export const GLANCE_NO_AGENT_ID = "No agent ID here";

/**
 * The short Agent ID of a card (`card.agentId`), or none. Checked again here, as `hostCard` does, so a malformed one is dropped:
 * text, server and agent must be strings, and the agent must not be empty.
 */
export function agentOf(card: ApprovalCard): GlanceAgentId | undefined {
  const a: unknown = card.agentId;
  if (!a || typeof a !== "object") return undefined;
  const { text, server, agent, outside } = a as Record<string, unknown>;
  if (typeof text !== "string" || typeof server !== "string" || typeof agent !== "string") return undefined;
  const out = outside === true;
  const short = out ? GLANCE_NO_AGENT_ID : safeText(agent.replace(/\s+/g, " ").trim()).slice(0, GLANCE_CELL_MAX);
  if (!short) return undefined;
  const full = safeText(text.replace(/\s+/g, " ").trim()).slice(0, GLANCE_TEXT_MAX) || short;
  return { short, text: full, ...(out ? { outside: true as const } : {}) };
}

/** A cell's headline when it fits one line of the Line form: known, not empty, one line, at most 40 characters. */
export function fits(c: CardCell | undefined): string | undefined {
  if (!c || c.unknown || typeof c.text !== "string") return undefined;
  const t = safeText(c.text.trim());
  return t && t.length <= GLANCE_CELL_MAX && !/[\r\n]/.test(t) ? t : undefined;
}

/** The Line form of a card, or none when What, Where or Undo is unknown or does not fit (then the row offers Review only). */
export function lineOf(card: ApprovalCard): GlanceLine | undefined {
  const what = fits(card.what), where = fits(card.where), undo = fits(card.undo);
  if (!what || !where || !undo) return undefined;
  const agent = agentOf(card);
  return { what, where, cost: fits(card.cost) ?? "Not stated", undo, undoState: card.undo.state, ...(agent ? { agent } : {}) };
}

/**
 * Whether a request may be decided on a glance surface (spec 5.11, `inPlace`): a card the host built, a line that shows What,
 * Where and Undo, risk below high, all four cells known and nothing flagged or blocked (`inPlace` in trustModel), an Allow once
 * on the card, a kind that needs no sheet, and no refusal from the host that took Allow once away. A request with no host card
 * (a legacy row, or one the shell would build itself) is reviewed in Mini.
 */
export function glanceInPlace(r: ApprovalRequest, card: ApprovalCard | undefined, line: GlanceLine | undefined, refused?: readonly OfferId[]): boolean {
  if (!card || !line || NEEDS_MINI.includes(r.kind)) return false;
  if (refused && !refused.includes("once")) return false;
  return cellsAllowInPlace(card) && card.offers.some((o) => o.id === "once" && o.decision === "allow_once");
}

/** The host's card for a request, narrowed the way every card is (`cardFor`), or none when the host built none. */
const hostCardOf = (r: ApprovalRequest): ApprovalCard | undefined => (hostCard(r) ? cardFor(r) : undefined);

function request(r: ApprovalRequest, input: GlanceInput, card: ApprovalCard | undefined): GlanceRequest {
  const risk = card?.risk ?? r.risk;
  if (input.audience === "presenting") return { id: r.id, appId: "", appName: "Mini", summary: GLANCE_HIDDEN, risk, inPlace: false, hidden: true };
  const appId = r.appId ?? "";
  const line = card ? lineOf(card) : undefined;
  const stain = opt(requestStainHint(r, input.stainLab === true));
  return {
    id: r.id, appId, appName: appId ? cut(input.nameOf(appId)) : "Mini",
    summary: cut(card ? safeText(card.title) : summaryShown(r)), risk, inPlace: glanceInPlace(r, card, line, input.refused?.[r.id]),
    ...(line ? { line: { ...line, what: cut(line.what), where: cut(line.where), cost: cut(line.cost), undo: cut(line.undo) } } : {}),
    ...(stain ? { stain } : {}),
  };
}

function activity(a: PresentedActivity): GlanceActivity {
  const out: GlanceActivity = {
    key: a.key, appId: a.appId, appName: cut(a.appName), title: cut(a.title),
    actions: (a.actions ?? []).slice(0, GLANCE_ACTIVITY_ACTIONS_MAX).map((x) => ({ id: x.id, label: cut(x.label, 40) })),
  };
  const subtitle = opt(a.subtitle), icon = kitIcon(a.compact?.icon) ?? kitIcon(a.icon), tint = opt(a.compact?.tint ?? a.tint, 16), compact = opt(a.compact?.text, 24);
  if (subtitle) out.subtitle = subtitle;
  if (icon) out.icon = icon;
  if (tint) out.tint = tint;
  if (compact) out.compact = compact;
  const p = (a as { progress?: number | null }).progress;
  if (p === null || (typeof p === "number" && Number.isFinite(p))) out.progress = p === null ? null : Math.min(1, Math.max(0, p));
  if (a.endedAt != null) out.ended = true;
  return out;
}

export function buildGlance(input: GlanceInput): GlanceModel {
  const pending = input.requests.filter((r) => r.status === "pending").sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
  const cards = new Map(pending.map((r) => [r.id, hostCardOf(r)] as const));
  const urgent = pending.filter((r) => (cards.get(r.id)?.risk ?? r.risk) === "high").length;
  const counts: GlanceCounts = { requests: pending.length, urgent, activities: input.activities.length };
  if (input.audience === "locked") {
    return { v: GLANCE_VERSION, audience: "locked", requests: [], requestsMore: 0, activities: [], status: [], widgets: [], actions: [], counts };
  }
  const shown = pending.slice(0, GLANCE_REQUESTS_MAX);
  return {
    v: GLANCE_VERSION,
    audience: input.audience,
    requests: shown.map((r) => request(r, input, cards.get(r.id))),
    requestsMore: pending.length - shown.length,
    activities: input.activities.slice(0, GLANCE_ACTIVITIES_MAX).map(activity),
    status: input.status.slice(0, GLANCE_STATUS_MAX).map((s) => ({ ...s, text: opt(s.text, 40) })).map(dropUndefined),
    widgets: input.widgets.slice(0, GLANCE_WIDGETS_MAX).map(widgetRow),
    actions: input.actions.slice(0, GLANCE_ACTIONS_MAX).map((a) => dropUndefined({ appId: a.appId, id: a.id, label: cut(a.label, 40), icon: kitIcon(a.icon) })),
    counts,
  };
}

/** A widget row as published: words cut to fit; `library` and its `areas` (round one hundred and forty-five) only together. */
function widgetRow(w: GlanceWidget): GlanceWidget {
  const row: GlanceWidget = { appId: w.appId, widget: w.widget, title: cut(w.title, 40), text: cut(w.text) };
  if (w.library !== true) return row;
  const areas = validAreas(w.areas);
  return { ...row, library: true, ...(areas?.length ? { areas } : {}) };
}

function dropUndefined<T extends object>(o: T): T {
  for (const k of Object.keys(o) as (keyof T)[]) if (o[k] === undefined) delete o[k];
  return o;
}

/** Is this press something the model on screen offers? The main shell asks before it acts, so a stale or made-up message does nothing. */
export function glanceAllows(model: GlanceModel, act: GlanceAct): boolean {
  if (act.kind === "open") {
    if (model.audience === "locked") return act.target === "mini";
    const t = act.target;
    if (typeof t !== "object") return true;
    if ("request" in t) return model.requests.some((r) => r.id === t.request);
    // Open in Library only from a row on screen that offers it (a widget stopped because its area was taken back).
    // Round one hundred and forty-five: the areas it names must be ones that row stopped for.
    if ("library" in t) return model.widgets.some((w) => w.appId === t.library && w.library === true && (t.areas ?? []).every((a) => w.areas?.includes(a) ?? false));
    return true;
  }
  if (model.audience === "locked") return false;
  switch (act.kind) {
    case "decide": {
      // Allow once and Don't allow are offered together, and only on a row that shows its line (spec 5.11); otherwise Review.
      const r = model.requests.find((x) => x.id === act.id);
      return !!r && r.inPlace;
    }
    case "activity": return !!model.activities.find((a) => a.key === act.key)?.actions.some((x) => x.id === act.action);
    case "action": return model.actions.some((a) => a.appId === act.appId && a.id === act.id);
  }
}

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const id = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= ID_MAX;
/** Area ids as they may ride on a row or a press: a short list of ids, each once; anything else is not a list of areas. */
const validAreas = (v: unknown): string[] | null =>
  Array.isArray(v) && v.length <= GLANCE_AREAS_MAX && v.every(id) ? [...new Set(v as string[])] : null;

export function parseGlanceAct(raw: unknown): GlanceAct | null {
  if (!isRec(raw)) return null;
  switch (raw.kind) {
    case "decide": return id(raw.id) && (raw.decision === "allow" || raw.decision === "deny") ? { kind: "decide", id: raw.id, decision: raw.decision } : null;
    case "activity": return id(raw.key) && id(raw.action) ? { kind: "activity", key: raw.key, action: raw.action } : null;
    case "action": return id(raw.appId) && id(raw.id) ? { kind: "action", appId: raw.appId, id: raw.id } : null;
    case "open": {
      const t = raw.target;
      if (t === "mini" || t === "requests" || t === "customize") return { kind: "open", target: t };
      if (isRec(t) && id(t.request)) return { kind: "open", target: { request: t.request } };
      if (isRec(t) && id(t.library)) {
        if (t.areas === undefined) return { kind: "open", target: { library: t.library } };
        // Round one hundred and forty-five: a malformed list of areas makes the whole press unreadable, never a wider one.
        const areas = validAreas(t.areas);
        if (!areas) return null;
        return { kind: "open", target: areas.length ? { library: t.library, areas } : { library: t.library } };
      }
      return isRec(t) && id(t.appId) ? { kind: "open", target: { appId: t.appId } } : null;
    }
    default: return null;
  }
}

/** A model as it arrives in a presenter window. The sender is Mini itself, so this checks shape, not every field. */
export function parseGlance(raw: unknown): GlanceModel | null {
  if (!isRec(raw) || raw.v !== GLANCE_VERSION || !AUDIENCES.includes(raw.audience as GlanceAudience)) return null;
  for (const k of ["requests", "activities", "status", "widgets", "actions"]) if (!Array.isArray(raw[k])) return null;
  const c = raw.counts;
  if (!isRec(c) || typeof c.requests !== "number" || typeof c.urgent !== "number" || typeof c.activities !== "number") return null;
  if (typeof raw.requestsMore !== "number") return null;
  return raw as unknown as GlanceModel;
}
