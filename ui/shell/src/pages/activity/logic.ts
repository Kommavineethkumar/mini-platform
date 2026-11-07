// Activity (A5) logic: heat grid layout, summary numbers, filters, export (pure, unit tested).
import type { ActivityEvent } from "@mini/types";
import { redactSecrets } from "../common/redact";
import { actorGroup, actorLabel, type ActorGroup, type AppNames } from "../common/actors";

export interface Stats { days: { date: string; count: number }[]; totals?: Record<string, number> }

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
/** Monday = 0 ... Sunday = 6, for an ISO date (YYYY-MM-DD) read as a calendar day. */
export function weekdayIndex(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  const wd = new Date(Date.UTC(y!, (m ?? 1) - 1, d ?? 1)).getUTCDay(); // 0 = Sunday
  return (wd + 6) % 7;
}

/** Counts per day, padded in front so the first column starts on a Monday and each column is one week. */
export function heatDays(days: Stats["days"]): number[] {
  if (!days.length) return [];
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  const pad = weekdayIndex(sorted[0]!.date);
  return [...Array<number>(pad).fill(0), ...sorted.map((d) => d.count)];
}

/** "Tuesday" when Tuesdays carry the most actions (weekdays only, as in A5). */
export function busiestWeekday(days: Stats["days"]): string | undefined {
  const sums = Array<number>(7).fill(0);
  for (const d of days) sums[weekdayIndex(d.date)]! += d.count;
  const max = Math.max(...sums.slice(0, 5));
  return max > 0 ? WEEKDAYS[sums.indexOf(max)] : undefined;
}

export interface Summary { actions: number; allowed: number; denied: number; runs: number }

/** Totals from the host when it reports them, otherwise derived from the loaded events. */
export function summarize(stats: Stats | undefined, events: ActivityEvent[]): Summary {
  const t = stats?.totals ?? {};
  const decided = events.filter((e) => e.kind === "request.decided" || e.detail?.decision !== undefined);
  const deniedEv = decided.filter((e) => e.result === "denied" || e.detail?.decision === "deny").length;
  const actions = t.actions ?? t.total ?? (stats ? stats.days.reduce((a, d) => a + d.count, 0) : events.length);
  const allowed = t.allowed ?? t.grantsAllowed ?? decided.length - deniedEv;
  const denied = t.denied ?? t.grantsDenied ?? deniedEv;
  const runs = t.runs ?? new Set(events.map((e) => e.task).filter(Boolean)).size;
  return { actions, allowed, denied, runs };
}

// ---------------------------------------------------------------- filters

export type ActorFilter = "all" | ActorGroup;
export type RangeKey = "today" | "7d" | "30d" | "90d";

export function sinceFor(range: RangeKey, now = Date.now()): number {
  if (range === "today") { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); }
  return now - (range === "7d" ? 7 : range === "30d" ? 30 : 90) * 86_400_000;
}

export interface Filter { actor: ActorFilter; app: string; q: string; range: RangeKey }

export function applyFilter(events: ActivityEvent[], f: Filter, now = Date.now()): ActivityEvent[] {
  const since = sinceFor(f.range, now);
  const q = f.q.trim().toLowerCase();
  return events.filter((e) => {
    if (e.at < since) return false;
    if (f.actor !== "all" && actorGroup(e.actor) !== f.actor) return false;
    if (f.app && e.appId !== f.app) return false;
    if (q) {
      const hay = [e.summary, e.action, e.kind, e.appId, e.task, JSON.stringify(redactSecrets(e.detail ?? {}))].join(" ").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

// ---------------------------------------------------------------- display

export function resultView(e: ActivityEvent): { text: string; kind: "ok" | "danger" | "progress" | "neutral" | "warn" } {
  const d = e.detail?.decision as string | undefined;
  if (d === "allow_once") return { text: "Allowed once", kind: "ok" };
  if (d === "allow_task") return { text: "Allowed for the task", kind: "ok" };
  if (d === "allow_task_site") return { text: "Allowed on the site for the task", kind: "ok" };
  if (d === "answer") return { text: "Answered", kind: "ok" };
  if (d === "allow_always") return { text: "Always allowed", kind: "ok" };
  if (d === "deny") return { text: "Denied", kind: "danger" };
  switch (e.result) {
    case "ok": return { text: "Done", kind: "ok" };
    case "denied": return { text: "Denied", kind: "danger" };
    case "pending": return { text: "Waiting", kind: "progress" };
    default: return { text: "Failed", kind: "danger" };
  }
}

/** Plain name for an event kind such as `capability.call`. */
export function kindLabel(kind: string): string {
  const m: Record<string, string> = {
    "action.invoke": "Action", "capability.call": "Capability", "request.decided": "Decision", "request.created": "Request",
    "app.installed": "App installed", "app.uninstalled": "App removed", "app.updated": "App updated", "grant.revoked": "Grant revoked", "rule.changed": "Rule changed",
  };
  return m[kind] ?? kind.replace(/[._]/g, " ");
}

/** JSON file name and body for the Export button. */
export function exportPayload(events: ActivityEvent[], apps: AppNames, now = Date.now()): { name: string; body: string } {
  const body = JSON.stringify(events.map((e) => ({ ...e, detail: redactSecrets(e.detail), actorLabel: actorLabel(e.actor, apps) })), null, 2);
  const d = new Date(now);
  const p = (n: number) => String(n).padStart(2, "0");
  return { name: `mini-activity-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}.json`, body };
}

/** Rule suggestion for "Make a rule..." from an event. */
export function ruleFromEvent(e: ActivityEvent): { actionPattern: string; actorKind: "user" | "agent" | "external" | "any"; where: string } {
  const pattern = e.action ?? (e.detail?.capability ? `cap:${e.detail.capability}${e.detail.op ? "." + e.detail.op : ""}` : "*");
  const kind = e.actor.kind === "agent" ? "agent" : e.actor.kind === "external" ? "external" : e.actor.kind === "user" ? "user" : "any";
  const where = typeof e.detail?.site === "string" ? e.detail.site : typeof e.detail?.host === "string" ? e.detail.host : "*";
  return { actionPattern: pattern, actorKind: kind, where };
}

/** Only a safety net for a dropped socket: the live `activity.appended` tick is what normally refreshes the page. */
export const FALLBACK_POLL_MS = 60_000;
