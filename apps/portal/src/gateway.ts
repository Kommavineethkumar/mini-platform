// Org model gateway: money and form logic. Pure (unit-tested); the section only renders it.
// Money is always whole micro-USD on the wire (1_000_000 = $1) and never a float.
import type { GatewayConfig, GatewayProvider } from "./types";

export const MICROS_PER_USD = 1_000_000;
/** Same ceiling as the portal ($1M in micro-USD). */
export const MAX_MICROS = 1_000_000_000_000;
export const PROVIDER_KINDS: { value: string; label: string }[] = [
  { value: "anthropic", label: "Anthropic" },
  { value: "openai", label: "OpenAI" },
  { value: "openai_compatible", label: "OpenAI-compatible" },
  { value: "google", label: "Google" },
  { value: "bedrock", label: "Amazon Bedrock" },
  { value: "vertex", label: "Google Vertex" },
];
export const providerLabel = (kind: string) => PROVIDER_KINDS.find((k) => k.value === kind)?.label ?? kind;

/** "12.5" -> 12_500_000. Empty means unlimited (0). `null` when it is not a dollar amount the portal would accept. */
export function dollarsToMicros(text: string): number | null {
  const t = text.trim().replace(/^\$/, "").replace(/,/g, "");
  if (t === "") return 0;
  const m = /^(\d+)(?:\.(\d{0,6}))?$/.exec(t);
  if (!m) return null;
  const micros = Number(m[1]) * MICROS_PER_USD + Number((m[2] ?? "").padEnd(6, "0"));
  return Number.isSafeInteger(micros) && micros <= MAX_MICROS ? micros : null;
}

/** 12_500_000 -> "12.5"; 0 -> "" (unlimited), so an empty box reads as "no limit". */
export function microsToInput(micros: number): string {
  if (!micros) return "";
  const whole = Math.floor(micros / MICROS_PER_USD);
  const frac = String(micros % MICROS_PER_USD).padStart(6, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : String(whole);
}

/** "$12.50"; small amounts keep more digits so a $0.0004 request does not read as $0.00. */
export function formatUsd(micros: number): string {
  const usd = micros / MICROS_PER_USD;
  if (micros > 0 && usd < 0.01) return `$${usd.toFixed(4)}`;
  return usd.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function formatTokens(n: number): string {
  // The steps are where a number rounds up to the next one: 999,600 is 1.0M, never "1000K".
  if (n >= 999_500) return `${(n / 1_000_000).toFixed(n >= 9_950_000 ? 0 : 1)}M`;
  if (n >= 9950) return `${Math.round(n / 1000)}K`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
}

export type Level = "none" | "ok" | "warn" | "danger";
/** How full a budget is. `limit` 0 means unlimited: no bar, no level. */
export function utilization(spent: number, limit: number): { pct: number; level: Level } {
  if (!(limit > 0)) return { pct: 0, level: "none" };
  const raw = (spent / limit) * 100;
  const pct = Math.max(0, Math.min(100, Math.round(raw)));
  return { pct, level: raw >= 100 ? "danger" : raw >= 80 ? "warn" : "ok" };
}

/** One model per line or comma separated; trims, drops blanks and repeats. */
export function parseList(text: string): string[] {
  const out: string[] = [];
  for (const part of text.split(/[\n,]+/)) {
    const t = part.trim();
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

// ---------------------------------------------------------------- the form

export interface ProviderDraft {
  /** Absent for a provider that has not been saved yet. */
  id?: string; kind: string; baseUrl: string;
  /** Local identity for an unsaved row. Never included in the request. */
  draftKey?: number;
  /** A key typed in this session. Empty keeps the stored one. */
  secret: string; removeKey: boolean; keySet: boolean; keyHint?: string | null;
}
export interface GatewayDraft {
  enabled: boolean; defaultModel: string; allowedModels: string;
  monthlyUsd: string; dailyUsd: string; workspaceUsd: Record<string, string>; providers: ProviderDraft[];
}

export function draftFromConfig(g: GatewayConfig): GatewayDraft {
  return {
    enabled: g.enabled,
    defaultModel: g.defaultModel ?? "",
    allowedModels: g.allowedModels.join("\n"),
    monthlyUsd: microsToInput(g.monthlyBudgetMicros),
    dailyUsd: microsToInput(g.perMemberDailyMicros),
    workspaceUsd: Object.fromEntries(Object.entries(g.workspaceBudgetsMicros ?? {}).map(([k, v]) => [k, microsToInput(v)])),
    providers: g.providers.map((p: GatewayProvider) => ({ id: p.id, kind: p.kind, baseUrl: p.baseUrl ?? "", secret: "", removeKey: false, keySet: p.keySet, keyHint: p.keyHint })),
  };
}

export type GatewayErrors = Partial<Record<"monthly" | "daily" | "defaultModel" | "providers", string>> & { workspaces?: Record<string, string>; provider?: Record<number, string> };

/** What is wrong with one provider, and in which of its two fields. */
export function providerProblem(p: Pick<ProviderDraft, "baseUrl" | "secret">): { field: "baseUrl" | "secret"; problem: string } | undefined {
  const url = p.baseUrl.trim(), key = p.secret.trim();
  if (url && !/^https:\/\/\S+$/.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/\S*)?$/.test(url)) return { field: "baseUrl", problem: "Use an https:// address (http:// only for localhost)." };
  if (p.secret && (key.length < 8 || /\s/.test(key))) return { field: "secret", problem: "A key is at least 8 characters without spaces." };
}

export function validateGateway(d: GatewayDraft): GatewayErrors {
  const e: GatewayErrors = {};
  if (dollarsToMicros(d.monthlyUsd) === null) e.monthly = "Enter an amount in dollars, like 250 or 12.50. Leave empty for no limit.";
  if (dollarsToMicros(d.dailyUsd) === null) e.daily = "Enter an amount in dollars, like 5 or 0.50. Leave empty for no limit.";
  const allowed = parseList(d.allowedModels);
  const def = d.defaultModel.trim();
  if (/\s/.test(def)) e.defaultModel = "A model id has no spaces.";
  else if (def && allowed.length && !allowed.includes(def)) e.defaultModel = "The default must be one of the allowed models.";
  for (const [ws, v] of Object.entries(d.workspaceUsd)) if (dollarsToMicros(v) === null) (e.workspaces ??= {})[ws] = "Enter an amount in dollars.";
  d.providers.forEach((p, i) => {
    const wrong = providerProblem(p);
    if (wrong) (e.provider ??= {})[i] = wrong.problem;
  });
  if (d.enabled && d.providers.length === 0) e.providers = "Add an upstream provider before turning the gateway on.";
  return e;
}
export const hasErrors = (e: GatewayErrors) => Object.keys(e).length > 0;

/** The body of `PUT /orgs/{org}/gateway`. A key is only sent when one was typed or removed; the portal keeps the stored one otherwise. */
export function gatewayBody(d: GatewayDraft): Record<string, unknown> {
  const ws: Record<string, number> = {};
  for (const [id, v] of Object.entries(d.workspaceUsd)) {
    const m = dollarsToMicros(v) ?? 0;
    if (m > 0) ws[id] = m;
  }
  return {
    enabled: d.enabled,
    defaultModel: d.defaultModel.trim() || null,
    allowedModels: parseList(d.allowedModels),
    monthlyBudgetMicros: dollarsToMicros(d.monthlyUsd) ?? 0,
    perMemberDailyMicros: dollarsToMicros(d.dailyUsd) ?? 0,
    workspaceBudgetsMicros: ws,
    providers: d.providers.map((p) => ({
      ...(p.id ? { id: p.id } : {}),
      kind: p.kind,
      baseUrl: p.baseUrl.trim() || null,
      ...(p.secret.trim() ? { secret: p.secret.trim() } : p.removeKey ? { secret: null } : {}),
    })),
  };
}

/** Has the form changed from what the portal holds? A typed or removed key counts. */
export function isDirty(d: GatewayDraft, saved: GatewayConfig): boolean {
  return JSON.stringify(gatewayBody(d)) !== JSON.stringify(gatewayBody(draftFromConfig(saved)));
}

/** A new, empty provider row. */
export const blankProvider = (kind = "anthropic"): ProviderDraft => ({ kind, baseUrl: "", secret: "", removeKey: false, keySet: false });

// ---------------------------------------------------------------- decision log

/** How a logged decision reads to the person who made the call, and which pill colour it gets. */
export function requestStateView(state: string): { label: string; kind: "ok" | "warn" | "danger" | "neutral" } {
  switch (state) {
    case "allowed": return { label: "Allowed", kind: "ok" };
    case "waiting": return { label: "Waiting for reply", kind: "warn" };
    case "declined": return { label: "Declined", kind: "danger" };
    case "failed": return { label: "Provider failed", kind: "danger" };
    default: return { label: state || "Unknown", kind: "neutral" };
  }
}

/** Why: the rule (or provider outcome) behind a decision, in plain words. */
export function reasonText(reason: string | null, scope: string | null): string {
  if (!reason) return "";
  if (reason === "budget_exceeded") return scope === "member" ? "The daily allowance is used up" : scope === "workspace" ? "This workspace's monthly budget is used up" : "The organisation's monthly budget is used up";
  if (reason === "pricing_unavailable") return "Portal has no price for this model under the monthly limit";
  if (reason === "model_not_allowed") return "That model is not on the organisation's list";
  if (reason === "gateway_disabled") return "The organisation's model gateway is off";
  if (reason === "duplicate_request") return "Already sent once with this request id and still waiting for its reply";
  if (reason === "already_answered") return "Already answered and charged with this request id; a new attempt is charged again";
  if (reason === "usage_estimated") return "Provider usage was incomplete; cost was estimated";
  if (reason === "request_invalid") return "The request could not be read";
  if (reason === "outcome_unknown") return "Lost track of before its reply was booked; the provider may have charged for it";
  if (reason === "usage_attested_correction") return "An administrator corrected the booked estimate";
  if (reason === "usage_attested_charge") return "An administrator recorded provider-confirmed usage and cost";
  if (reason === "usage_hold_released") return "Held capacity released after an administrator recorded no-charge evidence";
  if (reason === "usage_unconfirmed") return "Provider accepted the request; usage is unconfirmed and the estimate is still held";
  if (reason === "provider_sent_nothing") return "The provider closed the reply without sending anything";
  const m = /^provider_status_(\d{3})$/.exec(reason);
  if (m) return `The provider answered ${m[1]}`;
  if (reason.startsWith("provider_")) return `The provider could not be reached (${reason.slice(9).replace(/_/g, " ")})`;
  return reason.replace(/_/g, " ");
}

/** The reconciliation verdict as a pill. */
export function verdictView(verdict: string): { label: string; kind: "ok" | "warn" | "danger" | "neutral" } {
  switch (verdict) {
    case "match": return { label: "Matches the run", kind: "ok" };
    case "released": return { label: "Hold released", kind: "neutral" };
    case "estimated": return { label: "Partly estimated", kind: "warn" };
    case "pending": return { label: "Still waiting", kind: "warn" };
    case "mismatch": return { label: "Differs from the run", kind: "danger" };
    case "unknown_run": return { label: "No usage recorded", kind: "neutral" };
    case "several_members": return { label: "Several members share this run id", kind: "warn" };
    default: return { label: verdict || "Unknown", kind: "neutral" };
  }
}

export const exactUsd = (micros: number) => `$${(micros / 1_000_000).toFixed(6)}`;
export function enteredCost(text: string, allowZero = false) {
  const match = /^(\d{1,7})(?:\.(\d{1,6}))?$/.exec(text.trim());
  if (!match) return undefined;
  const micros = Number(match[1]) * 1_000_000 + Number((match[2] ?? "").padEnd(6,"0"));
  return (micros > 0 || (allowZero && micros === 0)) && micros <= 1_000_000_000_000 ? micros : undefined;
}
export function enteredTokens(text: string) {
  const value = text.trim();
  return /^\d{1,10}$/.test(value) && Number(value) <= 1_000_000_000 ? Number(value) : undefined;
}
