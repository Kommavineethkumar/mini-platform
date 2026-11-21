// Impact preview of an Agent policy draft (Prompt 57): the API calls, the shapes the portal answers with, and the plain
// grouping the panel shows. No UI here. The portal evaluates synthetic work orders against the published and the
// proposed policy; nothing is dispatched and no policy changes (`crates/mini-portal/src/policy_preview.rs`).

export type RunState = "queued" | "running";
export type Change = "unchanged" | "becomes_blocked" | "newly_allowed" | "approver_changed";
export type Freshness = "fresh" | "draft_changed" | "draft_gone" | "baseline_moved";

export type Decision =
  | { kind: "allowed" }
  | { kind: "member" }
  | { kind: "admin"; route_to: string; sla_minutes: number }
  | { kind: "blocked" };

export interface Deciding { source: "org" | "team" | "none"; rule: string | null }
export interface Outcome { decision: Decision; deciding: Deciding; conflict?: string | null }

export interface ImpactCase {
  orderId: string;
  teamId: string;
  state: RunState;
  action: string;
  change: Change;
  current: Outcome;
  proposed: Outcome;
  guidance: string;
  freshAuthorizationRequired: boolean;
}

export interface ImpactWarning { code: string; message: string }
export interface ImpactCounts { unchanged: number; becomesBlocked: number; newlyAllowed: number; approverChanged: number }
export interface ImpactTeam { teamId: string; label: string; role?: string | null; current: RuleView[]; proposed: RuleView[] }
export interface RuleView { source: "org" | "team"; action: string; appliesTo: string; decision: Decision }

export interface ImpactReport {
  teams: ImpactTeam[];
  queued: ImpactCase[];
  running: ImpactCase[];
  unevaluated: string[];
  counts: ImpactCounts;
  warnings: ImpactWarning[];
}

export interface PreviewMeta {
  id: string;
  orgId: string;
  area: string;
  draftHash: string;
  draftVersion: number;
  baseVersion: number;
  createdBy: string;
  createdAt: number;
  freshness: Freshness;
  stale: boolean;
}

export interface Preview { preview: PreviewMeta; report: ImpactReport }
export interface PublishedViaPreview { policy: unknown; freshAuthorizationRequired: { orderId: string; teamId: string; state: RunState; action: string; change: Change }[] }

export type Request = <T = any>(method: string, path: string, body?: unknown) => Promise<T>;

/** The three preview routes, over any request function (the portal app passes its own). */
export function impactApi(request: Request) {
  const base = (org: string, area: string) => `/orgs/${encodeURIComponent(org)}/policies/${encodeURIComponent(area)}/previews`;
  return {
    create: (org: string, area = "agent"): Promise<Preview> => request("POST", base(org, area), {}),
    get: (org: string, id: string, opts: { team?: string; area?: string } = {}): Promise<Preview> =>
      request("GET", `${base(org, opts.area ?? "agent")}/${encodeURIComponent(id)}${opts.team ? `?team=${encodeURIComponent(opts.team)}` : ""}`),
    publish: (org: string, id: string, area = "agent"): Promise<PublishedViaPreview> => request("POST", `${base(org, area)}/${encodeURIComponent(id)}/publish`, {}),
  };
}

// ---------------------------------------------------------------- words

export const CHANGE_ORDER: Change[] = ["becomes_blocked", "approver_changed", "newly_allowed", "unchanged"];

export const CHANGE_LABEL: Record<Change, string> = {
  becomes_blocked: "Becomes blocked",
  approver_changed: "Goes to a different approver",
  newly_allowed: "Newly allowed",
  unchanged: "No change",
};

export const FRESHNESS_TEXT: Record<Freshness, string> = {
  fresh: "This preview matches the draft as it is saved now.",
  draft_changed: "The draft was edited after this preview, so it no longer describes what you would publish. Run the preview again.",
  draft_gone: "The draft this preview was made from has been published or discarded. Save a draft and run the preview again.",
  baseline_moved: "A different policy version was published after this preview, so the comparison is out of date. Run the preview again.",
};

export function describeDecision(d: Decision): string {
  switch (d.kind) {
    case "allowed": return "Allowed";
    case "member": return "Allowed once the person approves";
    case "blocked": return "Blocked";
    case "admin": return `Needs ${d.route_to === "approvers" ? "an approver" : d.route_to === "admins" ? "an admin" : d.route_to} to approve (${d.sla_minutes} min)`;
  }
}

/** Which rule made the call, in a few words: "Org rule “shell.run rm”", "Team rule “email.send”", "No rule matched". */
export function describeDeciding(o: Outcome): string {
  const rule = o.deciding.rule ? ` “${o.deciding.rule}”` : "";
  switch (o.deciding.source) {
    case "org": return `Org rule${rule}`;
    case "team": return `Team rule${rule}`;
    default: return "No rule matched";
  }
}

// ---------------------------------------------------------------- grouping

export interface ImpactGroup { change: Change; label: string; cases: ImpactCase[] }

/** Cases of one state grouped by what changes, the changes first and "no change" last; empty groups are dropped. */
export function groupByChange(cases: ImpactCase[]): ImpactGroup[] {
  return CHANGE_ORDER.map((change) => ({ change, label: CHANGE_LABEL[change], cases: cases.filter((c) => c.change === change) })).filter((g) => g.cases.length > 0);
}

export interface ImpactView {
  queued: ImpactGroup[];
  running: ImpactGroup[];
  /** Everything that must pass a fresh authorisation check before its next protected action. */
  recheck: ImpactCase[];
  counts: ImpactCounts;
  changed: number;
  total: number;
  warnings: ImpactWarning[];
  unevaluated: string[];
  /** Queued first, then running: what the "fresh authorisation" list shows. */
  empty: boolean;
}

export function viewOf(r: ImpactReport): ImpactView {
  const all = [...r.queued, ...r.running];
  const c = r.counts;
  return {
    queued: groupByChange(r.queued),
    running: groupByChange(r.running),
    recheck: all.filter((x) => x.freshAuthorizationRequired),
    counts: c,
    changed: c.becomesBlocked + c.newlyAllowed + c.approverChanged,
    total: all.length,
    warnings: r.warnings,
    unevaluated: r.unevaluated,
    empty: all.length === 0,
  };
}

/** The one-line summary above the groups. */
export function summarize(v: ImpactView): string {
  if (v.empty) return "No work orders were evaluated.";
  if (v.changed === 0) return `No change for any of the ${v.total} cases.`;
  const parts: string[] = [];
  if (v.counts.becomesBlocked) parts.push(`${v.counts.becomesBlocked} would become blocked`);
  if (v.counts.newlyAllowed) parts.push(`${v.counts.newlyAllowed} newly allowed`);
  if (v.counts.approverChanged) parts.push(`${v.counts.approverChanged} would go to a different approver`);
  return `${parts.join(", ")} (of ${v.total} cases).`;
}

// ---------------------------------------------------------------- state of a preview and of publishing

export const isStale = (p: Preview | null | undefined): boolean => !!p && (p.preview.stale || p.preview.freshness !== "fresh");

/** A preview can publish only while it still describes the saved draft. */
export const canPublishThrough = (p: Preview | null | undefined): boolean => !!p && !isStale(p);

/** Plain words for a refused publish-through-preview (409) or any other failure. Falls back to the portal's own message. */
export function publishFailure(e: unknown): { message: string; stale: boolean } {
  const err = e as { code?: string; status?: number; message?: string; detail?: { freshness?: Freshness } } | null;
  const conflict = err?.code === "conflict" || err?.status === 409;
  if (conflict) {
    const f = err?.detail?.freshness;
    const why = f && f in FRESHNESS_TEXT ? FRESHNESS_TEXT[f] : "The draft changed after this preview.";
    return { message: `Nothing was published. ${why}`, stale: true };
  }
  return { message: err?.message || "Could not publish. Try again.", stale: false };
}

/** Case ids that appear in the "needs a fresh check" answer of a publish, for the confirmation text. */
export function recheckSummary(list: PublishedViaPreview["freshAuthorizationRequired"]): string {
  if (list.length === 0) return "No queued or running case is affected.";
  const q = list.filter((c) => c.state === "queued").length;
  const r = list.length - q;
  const bits = [q ? `${q} queued` : "", r ? `${r} running` : ""].filter(Boolean).join(" and ");
  return `${bits} ${list.length === 1 ? "case" : "cases"} will be checked again before the next protected action.`;
}
