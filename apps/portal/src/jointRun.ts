// Runs with partners (Prompt 58): who pays for one job shared by two teams. Pure (unit-tested); the section only renders it.
// Money is whole micro-USD on the wire. A missing price or missing usage is a gap, never an invented number.
import { MAX_MICROS, dollarsToMicros, formatUsd } from "./gateway";

export interface JointWorkspace { id: string; name: string | null }
export interface JointStatement {
  reservedMicros: number; settledMicros: number; chargedMicros: number; unfundedMicros: number;
  heldMicros: number; releasedMicros: number; attempts: number; gaps: number; complete: boolean; closed: boolean;
}
export interface JointAttempt {
  attemptId: string; retryOf: string | null; outcome: string; reference: string | null;
  costMicros?: number | null; gap?: string | null; usageReported?: boolean; model?: string; usage?: { inputTokens: number; outputTokens: number } | null;
}
export interface JointRun {
  id: string; state: "proposed" | "approved" | "declined" | "cancelled" | "reconciled" | string;
  workOrder: { id: string }; requestingWorkspace: JointWorkspace; producingWorkspace: JointWorkspace;
  roles: { requester: boolean; sponsor: boolean; producer: boolean };
  funded: boolean; fundedUpToMicros?: number;
  sponsorWorkspace?: JointWorkspace; ceilingMicros?: number;
  estimate?: { micros: number | null; gap: string | null; exceedsCeiling: boolean; basis: { model: string | null; inputTokens: number | null; outputTokens: number | null; priceSource: string; rates: { inputMicrosPerMtok: number; outputMicrosPerMtok: number } | null } };
  statement?: JointStatement; decisionNote?: string | null;
  capacity?: { scope: string; limitMicros: number | null; usedMicros: number; availableMicros: number | null; wouldHold: number; fits: boolean };
  attempts: JointAttempt[];
  events?: { kind: string; by: string; at?: number }[];
  settlementReview?: string;
  settlementReceipt?: { review: string; by: string };
}

export const GAP_TEXT: Record<string, string> = {
  pricing_unavailable: "No price is known for this model, so no cost is shown.",
  usage_unavailable: "Usage was not reported, so no cost is shown.",
};
export const gapText = (g?: string | null) => (g ? GAP_TEXT[g] ?? "The cost is unknown." : "");

export const STATE_LABEL: Record<string, string> = {
  proposed: "Waiting for the sponsor", approved: "Approved", declined: "Declined", cancelled: "Cancelled", reconciled: "Costs settled",
};
export const stateLabel = (s: string) => STATE_LABEL[s] ?? s;

/** What the viewer can do on one run. The Portal enforces the same; this only hides buttons that would be refused. */
export function actionsFor(r: Pick<JointRun, "state" | "roles" | "statement">): { approve: boolean; decline: boolean; cancel: boolean; reconcile: boolean } {
  const open = r.state === "proposed" || r.state === "approved";
  return {
    approve: r.state === "proposed" && r.roles.sponsor,
    decline: r.state === "proposed" && r.roles.sponsor,
    cancel: open && (r.roles.requester || r.roles.sponsor),
    reconcile: (r.state === "approved" || (r.state === "cancelled" && !!r.statement?.reservedMicros)) && (r.roles.requester || r.roles.sponsor),
  };
}

/** One team's side of "both approve" (PTL-43): the team, its part in the run, where its agreement stands, and who said so. */
export interface AgreementRow { team: string; part: "requests" | "pays"; status: string; tone: "ok" | "warn" | "danger" | "neutral"; by: string | null; at: number | null }

/**
 * Both teams' agreement on one run, from what the portal already records: the requesting team agrees by proposing, the
 * paying team by approving (or declining). Who and when come from the run's events, which only the requesting and paying
 * teams see; a producing team sees where each side stands without names.
 */
export function agreementRows(r: Pick<JointRun, "state" | "requestingWorkspace" | "sponsorWorkspace" | "events">, nameOf: (id: string) => string): AgreementRow[] {
  const ev = (kind: string) => [...(r.events ?? [])].reverse().find((e) => e.kind === kind);
  const who = (e?: { by: string; at?: number }) => ({ by: e?.by ? nameOf(e.by) : null, at: typeof e?.at === "number" ? e.at : null });
  const requests: AgreementRow = { team: r.requestingWorkspace?.name ?? "The requesting team", part: "requests", status: "Proposed", tone: "ok", ...who(ev("proposed")) };
  const approved = ev("approved");
  const pays = (status: string, tone: AgreementRow["tone"], e?: { by: string; at?: number }): AgreementRow =>
    ({ team: r.sponsorWorkspace?.name ?? "The paying team", part: "pays", status, tone, ...who(e) });
  switch (r.state) {
    case "proposed": return [requests, pays("Waiting to approve", "warn")];
    case "approved": case "reconciled": return [requests, pays("Approved", "ok", approved)];
    case "declined": return [requests, pays("Declined", "danger", ev("declined"))];
    case "cancelled": return [requests, approved ? pays("Approved, then cancelled", "neutral", ev("cancelled")) : pays("Cancelled before approving", "neutral", ev("cancelled"))];
    default: return [requests, pays(r.state, "neutral")];
  }
}

/** One plain line for the sponsor before approving: what is held, from what, and whether it fits. */
export function sponsorLine(r: JointRun): string {
  const c = r.capacity;
  if (!c || r.ceilingMicros == null) return "";
  const hold = formatUsd(r.ceilingMicros);
  if (c.limitMicros == null) return `Approving holds up to ${hold}. This workspace has no budget limit set.`;
  const left = formatUsd(c.availableMicros ?? 0);
  return c.fits ? `Approving holds up to ${hold} of the ${left} left in the ${c.scope} budget this month.` : `Approving would hold ${hold}, but only ${left} is left in the ${c.scope} budget. It cannot be approved, and nobody else pays instead.`;
}

export interface ProposeDraft { workOrderId: string; sponsorId: string; ceilingUsd: string; model: string; inputTokens: string; outputTokens: string }
export const blankPropose = (): ProposeDraft => ({ workOrderId: "", sponsorId: "", ceilingUsd: "", model: "", inputTokens: "", outputTokens: "" });

const count = (t: string): number | null | undefined => {
  const v = t.trim();
  if (v === "") return undefined;
  return /^\d{1,10}$/.test(v) ? Number(v) : null;
};

export function validatePropose(d: ProposeDraft): Record<string, string> {
  const e: Record<string, string> = {};
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(d.workOrderId.trim())) e.workOrderId = "Use letters, digits and . _ : - (up to 80).";
  if (!d.sponsorId) e.sponsorId = "Choose the one workspace that pays.";
  const c = dollarsToMicros(d.ceilingUsd);
  if (c === null || c <= 0 || c > MAX_MICROS) e.ceiling = "Enter a ceiling above zero.";
  if (count(d.inputTokens) === null) e.inputTokens = "Whole number of tokens.";
  if (count(d.outputTokens) === null) e.outputTokens = "Whole number of tokens.";
  return e;
}

/** The request body. Only references, amounts and a model name: never a prompt or an input. */
export function proposeBody(d: ProposeDraft, requestingId: string, producingId: string, requestId: string) {
  const model = d.model.trim();
  return {
    requestId,
    workOrder: { id: d.workOrderId.trim(), requestingWorkspaceId: requestingId, producingWorkspaceId: producingId },
    sponsorWorkspaceId: d.sponsorId,
    ceilingMicros: dollarsToMicros(d.ceilingUsd) ?? 0,
    estimate: { model: model || undefined, inputTokens: count(d.inputTokens) ?? undefined, outputTokens: count(d.outputTokens) ?? undefined },
  };
}

export const normRun = (r: any): JointRun => ({ ...r, attempts: Array.isArray(r?.attempts) ? r.attempts : [] });
