// The glance model: one small, already-redacted summary of what Mini is doing, made in the main shell (the single owner of live
// state, see islandActivities.ts) and handed to the surfaces that live outside the main window: the menu bar popover and the notch
// island. Those surfaces only draw it and say what the person pressed (`GlanceAct`); the main shell checks each press against the
// model it last published (`glanceAllows`) before doing anything. Pure: no signals, no host calls.
import type { ApprovalRequest, RequestKind, Risk } from "@mini/types";
import type { PresentedActivity } from "@mini/sdk/island";

export const GLANCE_VERSION = 1 as const;
export const GLANCE_REQUESTS_MAX = 3;
export const GLANCE_ACTIVITIES_MAX = 4;
export const GLANCE_ACTIVITY_ACTIONS_MAX = 3;
export const GLANCE_STATUS_MAX = 4;
export const GLANCE_ACTIONS_MAX = 6;
export const GLANCE_WIDGETS_MAX = 4;
export const GLANCE_TEXT_MAX = 120;
const ID_MAX = 200;

/** Who is looking. `dnd` changes no content: it only quiets the tray mark and the island. */
export type GlanceAudience = "open" | "locked" | "presenting" | "dnd";
const AUDIENCES: readonly GlanceAudience[] = ["open", "locked", "presenting", "dnd"];

export interface GlanceRequest { id: string; appId: string; appName: string; summary: string; risk: Risk; /** May be allowed without opening Mini. */ inPlace: boolean }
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
export interface GlanceWidget { appId: string; widget: string; title: string; text: string }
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
}

export type GlanceTarget = "mini" | "requests" | "customize" | { appId: string };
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
const inPlace = (r: ApprovalRequest): boolean => r.risk !== "high" && !NEEDS_MINI.includes(r.kind);

function request(r: ApprovalRequest, input: GlanceInput): GlanceRequest {
  const appId = r.appId ?? "";
  const hidden = input.audience === "presenting";
  return {
    id: r.id, appId, appName: appId ? cut(input.nameOf(appId)) : "Mini",
    summary: hidden ? "Details hidden" : cut(r.summary), risk: r.risk, inPlace: !hidden && inPlace(r),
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
  const counts: GlanceCounts = { requests: pending.length, urgent: pending.filter((r) => r.risk === "high").length, activities: input.activities.length };
  if (input.audience === "locked") {
    return { v: GLANCE_VERSION, audience: "locked", requests: [], requestsMore: 0, activities: [], status: [], widgets: [], actions: [], counts };
  }
  const shown = pending.slice(0, GLANCE_REQUESTS_MAX);
  return {
    v: GLANCE_VERSION,
    audience: input.audience,
    requests: shown.map((r) => request(r, input)),
    requestsMore: pending.length - shown.length,
    activities: input.activities.slice(0, GLANCE_ACTIVITIES_MAX).map(activity),
    status: input.status.slice(0, GLANCE_STATUS_MAX).map((s) => ({ ...s, text: opt(s.text, 40) })).map(dropUndefined),
    widgets: input.widgets.slice(0, GLANCE_WIDGETS_MAX).map((w) => ({ appId: w.appId, widget: w.widget, title: cut(w.title, 40), text: cut(w.text) })),
    actions: input.actions.slice(0, GLANCE_ACTIONS_MAX).map((a) => dropUndefined({ appId: a.appId, id: a.id, label: cut(a.label, 40), icon: kitIcon(a.icon) })),
    counts,
  };
}

function dropUndefined<T extends object>(o: T): T {
  for (const k of Object.keys(o) as (keyof T)[]) if (o[k] === undefined) delete o[k];
  return o;
}

/** Is this press something the model on screen offers? The main shell asks before it acts, so a stale or made-up message does nothing. */
export function glanceAllows(model: GlanceModel, act: GlanceAct): boolean {
  if (act.kind === "open") return model.audience !== "locked" || act.target === "mini";
  if (model.audience === "locked") return false;
  switch (act.kind) {
    case "decide": {
      const r = model.requests.find((x) => x.id === act.id);
      return !!r && (act.decision === "deny" || r.inPlace);
    }
    case "activity": return !!model.activities.find((a) => a.key === act.key)?.actions.some((x) => x.id === act.action);
    case "action": return model.actions.some((a) => a.appId === act.appId && a.id === act.id);
  }
}

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const id = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= ID_MAX;

export function parseGlanceAct(raw: unknown): GlanceAct | null {
  if (!isRec(raw)) return null;
  switch (raw.kind) {
    case "decide": return id(raw.id) && (raw.decision === "allow" || raw.decision === "deny") ? { kind: "decide", id: raw.id, decision: raw.decision } : null;
    case "activity": return id(raw.key) && id(raw.action) ? { kind: "activity", key: raw.key, action: raw.action } : null;
    case "action": return id(raw.appId) && id(raw.id) ? { kind: "action", appId: raw.appId, id: raw.id } : null;
    case "open": {
      const t = raw.target;
      if (t === "mini" || t === "requests" || t === "customize") return { kind: "open", target: t };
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
