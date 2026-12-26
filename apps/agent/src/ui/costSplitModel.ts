// Labs: Where the money went, the model (app setting `labsCostSplit`, off by default; Settings › Labs). A run's cost, call by
// call, split by what it paid for: reading the conversation, reading it again from the provider's cache, writing the
// answer, and helpers (sub-agents a step ran). One sentence says where it went, whether the conversation grew so that each
// call read more than the last, what the cache saved, and which call cost most when one clearly did. Idea from affectUI's
// Cost Waterfall (ideas only). Design note: docs/design/agent-cost-split.md.
//
// Prices: each call is priced with the model's own family rates (core/pricing.ts) to get its shares; when the run carries
// its recorded cost, the shares are scaled to that total, so the figures add up to what the run header shows.
import { usageCost } from "../core/pricing";
import type { Run, Step, Usage } from "../core/types";

export const COST_SPLIT_SETTING = "labsCostSplit";
/** Read like the other labs: only `true` turns it on. */
export const costSplitOn = (settings: Record<string, unknown> | null | undefined): boolean => settings?.[COST_SPLIT_SETTING] === true;

export type CostKind = "reading" | "cached" | "writing" | "helpers";
export const COST_ORDER: readonly CostKind[] = ["reading", "cached", "writing", "helpers"];
export const COST_WORDS: Record<CostKind, string> = { reading: "reading", cached: "reading from the cache", writing: "writing", helpers: "helpers" };

export interface CostCall {
  stepId: string;
  /** 1-based position among the run's priced calls. */
  n: number;
  usd: number;
  parts: Record<CostKind, number>;
  /** Input tokens the call read (model calls only). */
  read?: number;
}
export interface CostSplit {
  calls: CostCall[];
  total: number;
  parts: Record<CostKind, number>;
  /** What reading from the cache saved against reading the same tokens fresh. */
  saved: number;
  /** Some price was the family fallback, not a configured or known one. */
  estimated: boolean;
  /** How many input tokens the first and last model calls read, when the conversation clearly grew. */
  growth?: { from: number; to: number };
  /** The call that clearly cost most. */
  costliest?: CostCall;
}

const zero = (): Record<CostKind, number> => ({ reading: 0, cached: 0, writing: 0, helpers: 0 });
const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;
const usable = (u: Usage | undefined): u is Usage => !!u && finite(u.inputTokens) && finite(u.outputTokens) && u.inputTokens + u.outputTokens > 0;
/** The model a model step called: the loop names the step after the model it used; its own bookkeeping steps use the run's. */
const modelOf = (s: Step, run: Pick<Run, "model">): string | undefined => s.model ?? (s.action && s.action !== "model" && s.action !== "compact" && s.action !== "customs" ? s.action : run.model);

/** The run's cost call by call, or null when no step carries tokens (a run recorded before tokens were kept, or no calls yet). */
export function costSplit(run: Pick<Run, "steps" | "model" | "cost">): CostSplit | null {
  const calls: CostCall[] = [];
  let saved = 0;
  let estimated = false;
  for (const s of run.steps) {
    if (!usable(s.tokens)) continue;
    const u = s.tokens;
    const parts = zero();
    if (s.kind === "model") {
      const model = modelOf(s, run);
      const cached = Math.min(u.inputTokens, Math.max(0, u.cachedInputTokens ?? 0));
      const whole = usageCost(model, u);
      const writing = usageCost(model, { inputTokens: 0, outputTokens: u.outputTokens }).usd;
      const fromCache = usageCost(model, { inputTokens: cached, cachedInputTokens: cached, outputTokens: 0 }).usd;
      parts.writing = writing;
      parts.cached = fromCache;
      parts.reading = Math.max(0, whole.usd - writing - fromCache);
      saved += Math.max(0, usageCost(model, { inputTokens: cached, outputTokens: 0 }).usd - fromCache);
      estimated ||= whole.unpriced;
    } else {
      // A step that ran a sub-agent carries the sub-run's tokens (core/loop.ts, delegate and fan-out).
      const c = usageCost(s.model ?? run.model, u);
      parts.helpers = c.usd;
      estimated ||= c.unpriced;
    }
    const usd = parts.reading + parts.cached + parts.writing + parts.helpers;
    calls.push({ stepId: s.id, n: calls.length + 1, usd, parts, read: s.kind === "model" ? u.inputTokens : undefined });
  }
  const raw = calls.reduce((a, c) => a + c.usd, 0);
  if (!calls.length || raw <= 0) return null;
  // Scale the shares to the run's own recorded cost, so the figures agree with the header.
  const recorded = run.cost && finite(run.cost.usd) && run.cost.usd > 0 ? run.cost.usd : undefined;
  const k = recorded !== undefined ? recorded / raw : 1;
  if (recorded !== undefined) estimated = !!run.cost?.unpriced;
  for (const c of calls) {
    c.usd *= k;
    for (const kind of COST_ORDER) c.parts[kind] *= k;
  }
  saved *= k;
  const parts = zero();
  for (const c of calls) for (const kind of COST_ORDER) parts[kind] += c.parts[kind];
  const total = raw * k;
  const reads = calls.filter((c) => c.read !== undefined);
  const first = reads[0]?.read;
  const last = reads.at(-1)?.read;
  const growth = reads.length >= 3 && first !== undefined && last !== undefined && first > 0 && last >= first * 2 ? { from: first, to: last } : undefined;
  let costliest: CostCall | undefined;
  for (const c of calls) if (!costliest || c.usd > costliest.usd) costliest = c;
  // Only name one when it clearly stands apart: four calls or more, and over a quarter of the whole.
  if (!costliest || calls.length < 4 || costliest.usd / total <= 0.25) costliest = undefined;
  return { calls, total, parts, saved, estimated, growth, costliest };
}

/** Money as people say it: cents from a cent up, finer below. */
export function dollars(usd: number): string {
  if (!(usd > 0)) return "$0";
  if (usd < 0.001) return "under $0.001";
  if (usd < 0.01) return `$${usd.toFixed(3)}`;
  return `$${usd.toFixed(2)}`;
}
/** Tokens as a short count: 950, 4.2k, 38k, 1.2M. */
export function tokensShort(n: number): string {
  if (n < 1000) return `${Math.round(n)}`;
  if (n < 10_000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  if (n < 1_000_000) return `${Math.round(n / 1000)}k`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}

/** The kinds with a share, largest first, with their whole-number percentages. */
export function costShares(t: CostSplit): { kind: CostKind; usd: number; pct: number }[] {
  return COST_ORDER.map((kind) => ({ kind, usd: t.parts[kind], pct: Math.round((t.parts[kind] / t.total) * 100) }))
    .filter((p) => p.usd > 0 && p.pct > 0)
    .sort((a, b) => b.usd - a.usd);
}

const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

/** The sentence under the waterfall. */
export function costWords(t: CostSplit, isLive: boolean): string {
  const calls = t.calls.length === 1 ? "1 call" : `${t.calls.length} calls`;
  const about = t.estimated ? "About " : "";
  const shares = costShares(t);
  // Do not turn a merely rounded-away share into a claim that one category was the entire cost.
  const onlyOneKind = shares.length === 1 && COST_ORDER.every((kind) => kind === shares[0]?.kind || t.parts[kind] === 0);
  const head = `${about}${dollars(t.total)}${isLive ? " so far" : ""} over ${calls}${shares.length > 1 || onlyOneKind ? `: ${list(shares.map((p) => `${p.pct}% ${COST_WORDS[p.kind]}`))}` : ""}.`;
  const grew = t.growth ? ` Each call read the conversation again as it grew, from ${tokensShort(t.growth.from)} to ${tokensShort(t.growth.to)} tokens.` : "";
  const cache = t.saved >= 0.01 || (t.saved > 0 && t.saved >= t.total * 0.1) ? ` The cache saved ${t.estimated ? "about " : ""}${dollars(t.saved)}.` : "";
  const top = t.costliest ? ` Call ${t.costliest.n} cost most: ${dollars(t.costliest.usd)}.` : "";
  return `${head}${grew}${cache}${top}`;
}

/** At most `max` columns: consecutive calls share a column when there are more, so the chart keeps its shape. */
export function columns(t: CostSplit, max = 40): { from: number; to: number; before: number; usd: number; parts: Record<CostKind, number> }[] {
  const per = Math.max(1, Math.ceil(t.calls.length / max));
  const out: { from: number; to: number; before: number; usd: number; parts: Record<CostKind, number> }[] = [];
  let before = 0;
  for (let i = 0; i < t.calls.length; i += per) {
    const group = t.calls.slice(i, i + per);
    const parts = zero();
    for (const c of group) for (const kind of COST_ORDER) parts[kind] += c.parts[kind];
    const usd = group.reduce((a, c) => a + c.usd, 0);
    out.push({ from: group[0]?.n ?? i + 1, to: group.at(-1)?.n ?? i + 1, before, usd, parts });
    before += usd;
  }
  return out;
}
