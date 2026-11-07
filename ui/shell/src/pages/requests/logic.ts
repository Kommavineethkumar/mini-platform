// Requests (A3) logic: kinds, chains, readable detail, decisions, grouping (pure, unit tested).
import type { Actor, ApprovalRequest, Decision, RequestKind, Risk } from "@mini/types";
import { actorIcon, actorLabel, actorSub, type AppNames } from "../common/actors";
import { dayHeading } from "../common/format";

export type PillKind = "ok" | "agent" | "warn" | "danger" | "progress" | "neutral";

export const KIND_META: Record<RequestKind, { label: string; icon: string; pill: PillKind }> = {
  action: { label: "Action", icon: "zap", pill: "neutral" },
  capability: { label: "Permission", icon: "shield", pill: "progress" },
  credential: { label: "Credential", icon: "key", pill: "warn" },
  agent_connect: { label: "New agent", icon: "link", pill: "progress" },
  install: { label: "Install", icon: "download", pill: "neutral" },
  update: { label: "Update", icon: "refresh", pill: "neutral" },
};

export const RISK_META: Record<Risk, { label: string; pill: PillKind }> = {
  low: { label: "Low", pill: "ok" },
  medium: { label: "Medium", pill: "warn" },
  high: { label: "High", pill: "danger" },
};

export function decisionLabel(d: Decision | undefined, status: ApprovalRequest["status"]): string {
  if (status === "expired") return "Expired";
  switch (d) {
    case "allow_once": return "Allowed once";
    case "allow_task": return "Allowed for the task";
    case "allow_always": return "Always allowed";
    case "deny": return "Denied";
    default: return status === "allowed" ? "Allowed" : status === "denied" ? "Denied" : "Waiting";
  }
}

export function statusPill(r: ApprovalRequest): { kind: PillKind; text: string } {
  if (r.status === "pending") return { kind: "warn", text: "Waiting" };
  if (r.status === "expired") return { kind: "neutral", text: "Expired" };
  return { kind: r.status === "allowed" ? "ok" : "danger", text: decisionLabel(r.decision, r.status) };
}

// ---------------------------------------------------------------- decisions

export interface DecisionButton { decision: Decision; label: string; primary?: boolean }

/** Deny is never primary; the safest useful option is (A3 note 7). */
export function decisionsFor(kind: RequestKind): DecisionButton[] {
  switch (kind) {
    case "credential":
      return [{ decision: "deny", label: "Deny" }, { decision: "allow_once", label: "Fill once", primary: true }, { decision: "allow_task", label: "Allow for this task" }, { decision: "allow_always", label: "Always allow here" }];
    case "agent_connect":
      return [{ decision: "deny", label: "Deny" }, { decision: "allow_always", label: "Allow", primary: true }];
    case "install":
    case "update":
      return [{ decision: "deny", label: "Deny" }, { decision: "allow_once", label: "Allow", primary: true }];
    default:
      return [{ decision: "deny", label: "Deny" }, { decision: "allow_once", label: "Allow once", primary: true }, { decision: "allow_task", label: "Allow for this task" }, { decision: "allow_always", label: "Always allow" }];
  }
}

export interface LimitChoice { for: "default" | "15m" | "1h" | "day"; where: "default" | "site" | "any" }

/** `limits` sent with a decision. Unset choices are omitted so the host applies its defaults. */
export function buildLimits(c: LimitChoice): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  if (c.for !== "default") out.expiresInMs = c.for === "15m" ? 15 * 60_000 : c.for === "1h" ? 3_600_000 : 86_400_000;
  if (c.where !== "default") out.where = c.where;
  return Object.keys(out).length ? out : undefined;
}

/** Whether the request names a site or host the person can narrow the grant to. */
export function siteOf(r: ApprovalRequest): string | undefined {
  const d = (r.detail ?? {}) as Record<string, any>;
  const v = d.site ?? d.host ?? d.domain ?? d.item?.site ?? d.input?.url ?? d.args?.url;
  if (typeof v !== "string" || !v) return undefined;
  try { return new URL(v.includes("://") ? v : `https://${v}`).hostname; } catch { return v; }
}

// ---------------------------------------------------------------- chain

export interface ChainNode { icon: string; label: string; sub?: string }

/** who -> agent -> resource, so delegation is visible (A3 note 4). */
export function chain(r: ApprovalRequest, apps: AppNames, appNameOf?: (id: string) => string | undefined): ChainNode[] {
  const nodes: ChainNode[] = [{ icon: "user", label: "You", sub: "This Mac" }];
  const a: Actor = r.actor;
  if (a.kind !== "user") nodes.push({ icon: actorIcon(a), label: actorLabel(a, apps), sub: actorSub(a, apps) });
  const d = (r.detail ?? {}) as Record<string, any>;
  if (r.kind === "credential") {
    const t = d.item?.title ?? d.item?.site ?? d.title;
    nodes.push({ icon: "key", label: `Vault${t ? ` · ${t}` : ""}` });
  } else if (r.kind === "agent_connect") {
    nodes.push({ icon: "agent", label: "Mini host", sub: "gets an agent token" });
  } else if (r.kind === "install" || r.kind === "update") {
    nodes.push({ icon: "box", label: String(d.app?.name ?? r.appId ?? "App"), sub: d.app?.version ? `version ${d.app.version}` : undefined });
  } else if (r.capability) {
    nodes.push({ icon: "shield", label: r.capability, sub: r.appId ? (apps[r.appId] ?? r.appId) : undefined });
  } else if (r.action) {
    nodes.push({ icon: "zap", label: r.action, sub: r.appId ? (apps[r.appId] ?? appNameOf?.(r.appId) ?? r.appId) : undefined });
  }
  return nodes;
}

// ---------------------------------------------------------------- readable detail

export interface DetailView {
  text?: string;
  rows: [string, string][];
  checks: { ok: boolean | "warn"; text: string }[];
}

const TITLE: Record<string, string> = { taskTitle: "Task", input: "Input", args: "Arguments", constraints: "Limits asked for", item: "Item", sideEffect: "Effect", site: "Site", host: "Site", domain: "Site", field: "Field", fields: "Fields", name: "Name", kind: "Kind", reason: "Why", path: "Path", url: "Address", command: "Command", capabilities: "Capabilities", newCapabilities: "New permissions", usedBy: "Used by", loggedTo: "Logged to" };
const TEXT_KEYS = ["explanation", "description", "message", "text", "why"];
const SECRET = /pass(word)?|secret|token|api[-_]?key|otp|totp/i;
const SKIP = new Set(["checks", ...TEXT_KEYS]);

const EFFECT: Record<string, string> = { none: "Reads or computes", local: "Changes data in Mini", external: "Sends data out of Mini", destructive: "Deletes or overwrites" };
const label = (k: string) => TITLE[k] ?? k.replace(/([A-Z])/g, " $1").replace(/[_-]/g, " ").replace(/^./, (c) => c.toUpperCase());

export function scalar(v: unknown, depth = 0): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v)) return v.map((x) => scalar(x, depth + 1)).join(", ");
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (depth > 1) return JSON.stringify(v);
    return Object.entries(o).filter(([k]) => !SECRET.test(k)).map(([k, x]) => `${k}: ${scalar(x, depth + 1)}`).join(" · ");
  }
  return String(v);
}

/** Render a request's free-form `detail` as a sentence, key/value rows and checks. Secret-looking fields are never shown. */
export function detailView(detail: unknown): DetailView {
  const out: DetailView = { rows: [], checks: [] };
  if (detail === null || detail === undefined) return out;
  if (typeof detail === "string") return { rows: [], checks: [], text: detail };
  if (typeof detail !== "object") return { rows: [["Detail", String(detail)]], checks: [] };
  const d = detail as Record<string, any>;
  for (const k of TEXT_KEYS) if (typeof d[k] === "string" && d[k]) { out.text = d[k]; break; }
  if (Array.isArray(d.checks)) {
    for (const c of d.checks) {
      if (typeof c === "string") out.checks.push({ ok: true, text: c });
      else if (c && typeof c === "object") out.checks.push({ ok: c.ok === "warn" || c.status === "warn" ? "warn" : c.ok === false || c.status === "fail" ? false : true, text: String(c.text ?? c.label ?? c.message ?? "") });
    }
  }
  for (const [k, v] of Object.entries(d)) {
    if (SKIP.has(k) || v === null || v === undefined || v === "") continue;
    if (SECRET.test(k)) continue;
    if (k === "input" || k === "args" || k === "item" || k === "constraints") {
      if (v && typeof v === "object" && !Array.isArray(v)) {
        for (const [ik, iv] of Object.entries(v as Record<string, unknown>)) {
          if (SECRET.test(ik) || iv === null || iv === undefined || iv === "") continue;
          out.rows.push([`${label(k)} · ${label(ik)}`, scalar(iv)]);
        }
        continue;
      }
    }
    out.rows.push([label(k), k === "sideEffect" ? EFFECT[String(v)] ?? scalar(v) : scalar(v)]);
  }
  return out;
}

// ---------------------------------------------------------------- lists

export interface Group { heading: string; items: ApprovalRequest[] }

export const waiting = (rs: ApprovalRequest[]) => rs.filter((r) => r.status === "pending").sort((a, b) => a.expiresAt - b.expiresAt);

export function decidedGroups(rs: ApprovalRequest[], now = Date.now()): Group[] {
  const done = rs.filter((r) => r.status !== "pending").sort((a, b) => (b.decidedAt ?? b.createdAt) - (a.decidedAt ?? a.createdAt));
  const groups: Group[] = [];
  for (const r of done) {
    const h = dayHeading(r.decidedAt ?? r.createdAt, now);
    const g = groups.find((x) => x.heading === h);
    if (g) g.items.push(r); else groups.push({ heading: h, items: [r] });
  }
  return groups;
}

/** Row title: "Agent · Post the summary". */
export function rowTitle(r: ApprovalRequest, apps: AppNames): string {
  const who = actorLabel(r.actor, apps);
  const d = (r.detail ?? {}) as Record<string, any>;
  const t = [d.taskTitle, d.task, r.task].find((x) => typeof x === "string" && x && !/^(run|task|inv)_/i.test(x));
  return r.actor.kind === "agent" && t ? `${who} · ${t}` : who;
}

/** Whether the person can decide: only when routed to them and still waiting. */
export const decidable = (r: ApprovalRequest, now: number) => r.status === "pending" && r.routedTo === "user" && r.expiresAt > now;
