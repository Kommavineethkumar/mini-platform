// Blocked-job escalation (Prompt 59): pure view logic for the decisions the portal lists at
// GET /orgs/{org}/blocked-decisions (see docs/PORTAL_API.md). The server decides who may act;
// this module only explains the state in words and never grants anything.
import { formatDuration } from "./sla";

export interface EscPerson { id: string; name: string }
export interface EscTeam { id: string; name: string }
export type EscState = "unrouted" | "routed" | "acknowledged";

export interface EscEscalation {
  at: number;
  state: EscState;
  routedTo: EscPerson | null;
  role: "primary" | "fallback" | null;
  reason: string | null;
  routeCount: number;
  acknowledgedBy: EscPerson | null;
  acknowledgedAt: number | null;
}

export interface EscDecision {
  id: string;
  workOrderId: string;
  decisionRef: string;
  kind: "approval" | "acceptance";
  status: "pending" | "resolved";
  deadlineAt: number;
  blocked: boolean;
  blockedReason: { code: string; overdueMs: number; waitingOn: EscTeam; requestedBy: EscTeam } | null;
  requesterTeam: EscTeam;
  deciderTeam: EscTeam;
  owners: { primary: EscPerson | null; fallback: EscPerson | null; primaryAway: boolean };
  escalation: EscEscalation | null;
  resolution: { by: EscPerson | null; at: number | null; outcome: string | null } | null;
  /** Whether the caller independently qualifies to decide this kind right now. */
  callerCanDecide: boolean;
}

const obj = (v: unknown): Record<string, any> => (v && typeof v === "object" ? (v as Record<string, any>) : {});
const str = (v: unknown, d = ""): string => (typeof v === "string" ? v : d);
const numOr = (v: unknown, d = 0): number => (typeof v === "number" && Number.isFinite(v) ? v : d);

function person(v: unknown): EscPerson | null {
  const o = obj(v);
  return typeof o.id === "string" ? { id: o.id, name: str(o.name, "Unknown") } : null;
}
function team(v: unknown): EscTeam {
  const o = obj(v);
  return { id: str(o.id), name: str(o.name, "Unknown team") };
}

/** Accepts the list response or one decision; anything malformed becomes a safe default. */
export function normDecision(raw: unknown): EscDecision {
  const r = obj(raw);
  const e = r.escalation ? obj(r.escalation) : null;
  const res = r.resolution ? obj(r.resolution) : null;
  const br = r.blockedReason ? obj(r.blockedReason) : null;
  const owners = obj(r.owners);
  return {
    id: str(r.id),
    workOrderId: str(r.workOrderId),
    decisionRef: str(r.decisionRef),
    kind: r.kind === "acceptance" ? "acceptance" : "approval",
    status: r.status === "resolved" ? "resolved" : "pending",
    deadlineAt: numOr(r.deadlineAt),
    blocked: r.blocked === true,
    blockedReason: br ? { code: str(br.code), overdueMs: numOr(br.overdueMs), waitingOn: team(br.waitingOn), requestedBy: team(br.requestedBy) } : null,
    requesterTeam: team(r.requesterTeam),
    deciderTeam: team(r.deciderTeam),
    owners: { primary: person(owners.primary), fallback: person(owners.fallback), primaryAway: owners.primaryAway === true },
    escalation: e
      ? {
          at: numOr(e.at),
          state: e.state === "acknowledged" ? "acknowledged" : e.state === "routed" ? "routed" : "unrouted",
          routedTo: person(e.routedTo),
          role: e.role === "fallback" ? "fallback" : e.role === "primary" ? "primary" : null,
          reason: typeof e.reason === "string" ? e.reason : null,
          routeCount: numOr(e.routeCount),
          acknowledgedBy: person(e.acknowledgedBy),
          acknowledgedAt: typeof e.acknowledgedAt === "number" ? e.acknowledgedAt : null,
        }
      : null,
    resolution: res ? { by: person(res.by), at: typeof res.at === "number" ? res.at : null, outcome: typeof res.outcome === "string" ? res.outcome : null } : null,
    callerCanDecide: r.callerCanDecide === true,
  };
}

export function normDecisions(raw: unknown): EscDecision[] {
  const list = Array.isArray(obj(raw).decisions) ? obj(raw).decisions : Array.isArray(raw) ? raw : [];
  return list.map(normDecision);
}

export type EscStatus = "waiting" | "blocked" | "unrouted" | "routed" | "acknowledged" | "resolved";

/** The one state a decision is in, for the pill. A resolved decision stays resolved whatever its escalation said. */
export function escStatus(d: EscDecision): EscStatus {
  if (d.status === "resolved") return "resolved";
  if (!d.blocked) return "waiting";
  return d.escalation ? d.escalation.state : "blocked";
}

export const ESC_STATUS_LABEL: Record<EscStatus, string> = {
  waiting: "Waiting for a decision",
  blocked: "Blocked: past its deadline",
  unrouted: "Blocked: nobody eligible",
  routed: "Escalated",
  acknowledged: "Acknowledged",
  resolved: "Decided",
};

const KIND_LABEL = { approval: "approval", acceptance: "acceptance" } as const;
const ROLE_LABEL = { primary: "primary owner", fallback: "fallback" } as const;

/** Why the job is blocked, naming both teams. Empty when it is not blocked. */
export function blockedWhy(d: EscDecision): string {
  if (d.status !== "pending" || !d.blockedReason) return "";
  const b = d.blockedReason;
  return `${b.requestedBy.name} is waiting on ${b.waitingOn.name} for an ${KIND_LABEL[d.kind]}, ${formatDuration(b.overdueMs)} past the deadline.`;
}

/** Time to or past the deadline, in plain words. */
export function deadlineLabel(d: EscDecision, now: number): string {
  const ms = d.deadlineAt - now;
  return ms > 0 ? `Due in ${formatDuration(ms)}` : `Overdue by ${formatDuration(ms)}`;
}

/** Who the escalation went to and whether that person can act, in one sentence. Elapsed time never counts as approval. */
export function routedWords(d: EscDecision): string {
  const e = d.escalation;
  if (d.status === "resolved") return "";
  if (!e) return d.blocked ? "Not escalated yet." : "";
  if (!e.routedTo) return "Nobody with the right access is named on this job, so nobody was notified. The decision stays pending.";
  const who = e.routedTo.name;
  const role = e.role ? ROLE_LABEL[e.role] : "owner";
  const why =
    e.reason === "primary_away" ? "The primary owner is away."
    : e.reason === "primary_lost_access" ? "The primary owner no longer has the access needed."
    : e.reason === "primary_not_named" ? "No primary owner is named."
    : "";
  const act = e.state === "acknowledged" ? `${who} has acknowledged.` : `${who} (${role}) can acknowledge and decide only if they have the access this decision needs.`;
  return [why, `Routed to ${act}`].filter(Boolean).join(" ");
}

/** Wording both teams see for the acknowledgement. */
export function ackWords(d: EscDecision): string {
  const e = d.escalation;
  if (!e || d.status === "resolved") return "";
  if (e.state === "acknowledged" && e.acknowledgedBy) return `Acknowledged by ${e.acknowledgedBy.name}. This is not a decision.`;
  return e.routedTo ? "Not acknowledged yet." : "";
}

export function resolutionWords(d: EscDecision): string {
  const r = d.resolution;
  if (d.status !== "resolved" || !r) return "";
  const outcome = r.outcome === "rejected" ? "Rejected" : r.outcome === "approved" ? "Approved" : "Decided";
  return r.by ? `${outcome} by ${r.by.name}.` : `${outcome}.`;
}

/** What the caller may do now. The server re-checks every action; this only decides which buttons to show. */
export function actionsFor(d: EscDecision, meId: string): { acknowledge: boolean; resolve: boolean } {
  if (d.status !== "pending") return { acknowledge: false, resolve: false };
  const routedToMe = d.escalation?.routedTo?.id === meId;
  return {
    acknowledge: routedToMe && d.escalation?.state === "routed",
    resolve: d.callerCanDecide,
  };
}

/** Wording for a refused acknowledge or resolve; a late response after another owner decided names who did. */
export function rejectionWords(e: unknown): { late: boolean; message: string } {
  const err = obj(e);
  const detail = obj(err.detail);
  const message = str(err.message, "That could not be applied.");
  if (detail.code === "escalation_already_resolved") {
    const by = obj(detail.resolvedBy);
    const who = typeof by.name === "string" ? ` by ${by.name}` : "";
    const outcome = detail.outcome === "rejected" ? "rejected" : detail.outcome === "approved" ? "approved" : "decided";
    return { late: true, message: `Your response was not applied: ${message} It was ${outcome}${who}.` };
  }
  return { late: false, message };
}

/** Decisions that need attention first: blocked and unacknowledged, then blocked, then waiting, then decided. */
export function sortDecisions(list: EscDecision[]): EscDecision[] {
  const rank: Record<EscStatus, number> = { routed: 0, unrouted: 1, blocked: 2, acknowledged: 3, waiting: 4, resolved: 5 };
  return [...list].sort((a, b) => rank[escStatus(a)] - rank[escStatus(b)] || a.deadlineAt - b.deadlineAt || a.id.localeCompare(b.id));
}

/** Decisions routed to this person that still wait on them: what the inbox counts. */
export function waitingOnMe(list: EscDecision[], meId: string): EscDecision[] {
  return list.filter((d) => d.status === "pending" && d.escalation?.routedTo?.id === meId && d.escalation.state === "routed");
}
