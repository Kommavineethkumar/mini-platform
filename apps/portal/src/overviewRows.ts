// The Admin overview's two summary rows (PTL-24): what waits for an approver and how long the oldest has waited, and the
// server's health in one line. Pure, from records the Overview already reads (`agent-requests?status=pending`,
// `listings/pending`) and, for a server operator, the existing `GET /admin/health` report.
import { healthWords } from "./adminWords";
import type { HealthReport } from "./portal";
import type { AgentRequest, Listing } from "./types";

const DAY = 86_400_000, HOUR = 3_600_000, MINUTE = 60_000;
const n = (k: number, one: string) => `${k} ${one}${k === 1 ? "" : "s"}`;

/** "2 days", "5 hours", "12 minutes", "under a minute": how long something has waited. */
export function waitedFor(ms: number): string {
  if (ms >= DAY) return n(Math.floor(ms / DAY), "day");
  if (ms >= HOUR) return n(Math.floor(ms / HOUR), "hour");
  if (ms >= MINUTE) return n(Math.floor(ms / MINUTE), "minute");
  return "under a minute";
}

export interface WaitingRow { total: number; line: string; oldest: string | null }

/** "2 listings, 1 agent request" and "Oldest waiting 2 days", or null when nothing waits. */
export function waitingRow(agent: readonly { createdAt?: AgentRequest["createdAt"] | null }[], listings: readonly Pick<Listing, "requestedAt">[], now: number): WaitingRow | null {
  const total = agent.length + listings.length;
  if (total === 0) return null;
  const parts = [listings.length ? n(listings.length, "listing") : "", agent.length ? n(agent.length, "agent request") : ""].filter(Boolean);
  const times = [...agent.map((a) => a.createdAt), ...listings.map((l) => l.requestedAt)].filter((t): t is number => typeof t === "number" && Number.isFinite(t) && t > 0);
  const oldestAt = times.length ? Math.min(...times) : null;
  return { total, line: parts.join(", "), oldest: oldestAt === null ? null : `Oldest waiting ${waitedFor(Math.max(0, now - oldestAt))}` };
}

export interface HealthRow { healthy: boolean; title: string; line: string; pill: string }

/** The server's components in one row: "Provider, Backups and Database · All reporting · Healthy", or "Server health" and
 *  which of them need attention: a list that names the working ones too reads as if all of them had failed. */
export function healthRow(report: Pick<HealthReport, "overall" | "components">): HealthRow | null {
  const parts = Array.isArray(report?.components) ? report.components : [];
  if (parts.length === 0) return null;
  const labels = parts.map((c) => c.label || c.id);
  const title = labels.length === 1 ? String(labels[0]) : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`;
  const bad = parts.filter((c) => c.status !== "healthy");
  if (report.overall === "healthy" && bad.length === 0) return { healthy: true, title, line: "All reporting", pill: "Healthy" };
  const named = bad.map((c) => `${c.label || c.id}: ${healthWords(c.status).toLowerCase()}`);
  return { healthy: false, title: "Server health", line: bad.length ? named.join(" · ") : "The server reports something needs attention", pill: "Needs attention" };
}
