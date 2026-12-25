import type { AgentPlatform, CompleteRequest, Goal, ModelChunk, Run, RunOptions, Usage } from "./types";
import { costsNothing } from "./resilience";
import { TurnAssembler } from "./stream";

export interface ModelPrice { input: number; output: number; cachedInput: number }
export type PriceTable = Record<string, ModelPrice>;
/** `unpriced` (kept for stored data): priced from a family estimate or the fallback, not from a configured price. */
export interface Cost { usd: number; unpriced: boolean }
/**
 * Exact prices you configure (USD per 1M tokens) win. Anything else is priced by model family, mirroring the org
 * gateway's metering table (crates/mini-portal/src/gateway_proxy/pricing.rs; a test keeps the two in step), and a model
 * no family matches gets the fallback rate: a cost limit is always enforceable and no model is ever free.
 */
export const DEFAULT_PRICES: PriceTable = {};
/**
 * [family needle, input, output] USD per 1M tokens, most specific first. Keep in step with pricing.rs `TABLE`. Read on 2026-12-24
 * from platform.claude.com/docs/en/about-claude/pricing and developers.openai.com/api/docs/pricing.
 */
export const FAMILY_PRICES: readonly (readonly [string, number, number])[] = [
  ["3-opus", 15, 75], ["opus-4-0", 15, 75], ["opus-4-1", 15, 75], ["opus-4-2", 15, 75], ["opus-5-5", 4, 20], ["opus-5-6", 4, 20], ["opus", 5, 25],
  ["sonnet-5", 2, 10], ["sonnet", 3, 15], ["haiku-5-5", 0.1, 0.5], ["haiku", 1, 5],
  ["fable-5-2", 8, 40], ["mythos-5-2", 8, 40], ["fable", 10, 50], ["mythos", 10, 50],
  ["gpt-4o-mini", 0.15, 0.6], ["gpt-4.1-nano", 0.1, 0.4], ["gpt-4.1-mini", 0.4, 1.6], ["gpt-4.1", 2, 8], ["gpt-4o", 2.5, 10],
  ["gpt-6-astra", 10, 50], ["astra", 8, 40], ["gpt-6.1-terra", 1, 5], ["gpt-6-luna", 0.1, 0.5], ["gpt-6", 2, 10],
  ["gpt-5.6-terra", 2, 12], ["gpt-5.6-luna", 0.2, 1.2], ["gpt-5.6", 5, 30], ["gpt-5.5-pro", 30, 180], ["gpt-5.5", 5, 30],
  ["gpt-5.4-pro", 30, 180], ["gpt-5.4-mini", 0.75, 4.5], ["gpt-5.4-nano", 0.2, 1.25], ["gpt-5.4", 2.5, 15], ["gpt-5.2-pro", 21, 168], ["gpt-5.2", 1.75, 14],
  ["gpt-5-nano", 0.05, 0.4], ["gpt-5-mini", 0.25, 2], ["gpt-5", 1.25, 10],
  ["o4-mini", 1.1, 4.4], ["o3-mini", 1.1, 4.4], ["o3", 2, 8], ["o1", 15, 60],
  ["llama", 0.2, 0.6], ["mistral", 0.4, 1.2], ["gemini", 1.25, 5],
];
/** [needle, tokens, input, output]: over this many prompt tokens a request costs this many times the rate. As pricing.rs `LONG_PROMPT`. */
export const LONG_PROMPT: readonly (readonly [string, number, number, number])[] = [
  ["haiku-5-5", 100_000, 5, 5], ["gpt-5.4-mini", Infinity, 1, 1], ["gpt-5.4-nano", Infinity, 1, 1],
  ["gpt-5.4", 272_000, 2, 1.5], ["gpt-5.5", 272_000, 2, 1.5], ["gpt-5.6", 272_000, 2, 1.5], ["gpt-6", 272_000, 2, 1.5],
];
/** What a cache read costs as a share of the input rate, where it is not the usual one. As pricing.rs `CACHE_READ`. */
export const CACHE_READ: readonly (readonly [string, number])[] = [
  ["opus-5-5", 1 / 20], ["opus-5-6", 1 / 20], ["sonnet-5-5", 1 / 20], ["sonnet-5-6", 1 / 20],
  ["fable-5-1", 1 / 40], ["fable-5-2", 1 / 40], ["mythos-5-1", 1 / 40], ["mythos-5-2", 1 / 40],
  ["gpt-4.1", 1 / 4], ["gpt-6.", 1 / 20], ["gpt-6", 1 / 10], ["gpt-5.2-pro", 1], ["gpt-5.4-pro", 1], ["gpt-5.5-pro", 1], ["gpt-5", 1 / 10],
];
/** The id as the tables spell it: lowercase, and `claude-opus-4.5` (as some gateways write it) read as `claude-opus-4-5`. */
function normal(model: string | undefined): string {
  const m = (model ?? "").toLowerCase();
  return m.includes("claude") ? m.replaceAll(".", "-") : m;
}
/** Sonnet-class, like the gateway's FALLBACK. */
export const FALLBACK_PRICE: readonly [number, number] = [3, 15];
const isShortFamily = (needle: string) => needle.length <= 2 || needle.startsWith("o3-") || needle.startsWith("o4-");
function matchesFamily(m: string, needle: string): boolean {
  if (!isShortFamily(needle)) return m.includes(needle);
  const boundary = (c: string | undefined) => c !== undefined && "-_:/. ".includes(c);
  for (let i = m.indexOf(needle); i >= 0; i = m.indexOf(needle, i + 1)) {
    const rest = m[i + needle.length];
    if ((i === 0 || boundary(m[i - 1])) && (rest === undefined || boundary(rest))) return true;
  }
  return false;
}
/** A family estimate for a model with no configured price; a cache read is 1/10 (Claude) or 1/2 of the input rate unless `CACHE_READ` says otherwise. */
export function estimatedPrice(model: string | undefined, inputTokens = 0): ModelPrice {
  const m = normal(model);
  const [input, output] = FAMILY_PRICES.find(([needle]) => matchesFamily(m, needle))?.slice(1) as [number, number] | undefined ?? FALLBACK_PRICE;
  const long = LONG_PROMPT.find(([needle]) => m.includes(needle));
  const [i, o] = long && inputTokens > long[1] ? [long[2], long[3]] : [1, 1];
  const share = CACHE_READ.find(([needle]) => m.includes(needle))?.[1] ?? (m.includes("claude") ? 1 / 10 : 1 / 2);
  return { input: input * i, output: output * o, cachedInput: input * i * share };
}
/** The family rate `[input, output]` (USD per 1M tokens) of a model, or `undefined` when no family matches. Never the fallback: an unknown price is never "cheap". */
export function familyPriceOf(model: string | undefined): readonly [number, number] | undefined {
  const m = normal(model);
  const row = FAMILY_PRICES.find(([needle]) => matchesFamily(m, needle));
  return row ? [row[1], row[2]] : undefined;
}
/** Mini knows what this model costs: from a price you configured, or from its family. */
export const priceKnown = (model: string | undefined, table: PriceTable = DEFAULT_PRICES): boolean => !!model && (Object.hasOwn(table, model) || familyPriceOf(model) !== undefined);
function priceOf(model: string | undefined, table: PriceTable, inputTokens = 0): { price: ModelPrice; estimated: boolean } {
  return model && Object.hasOwn(table, model) ? { price: table[model], estimated: false } : { price: estimatedPrice(model, inputTokens), estimated: true };
}
export function prices(raw?: unknown): PriceTable {
  const table = { ...DEFAULT_PRICES };
  if (raw === undefined || raw === "") return table;
  const value: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Prices must be a JSON object");
  for (const [model, v] of Object.entries(value)) {
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error(`Invalid price for ${model}`);
    const p = { ...(Object.hasOwn(table, model) ? table[model] : estimatedPrice(model)), ...v };
    if (![p.input, p.output, p.cachedInput].every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0)) throw new Error(`Invalid price for ${model}`);
    Object.defineProperty(table, model, { value: p, enumerable: true, configurable: true, writable: true });
  }
  return table;
}
export function usageCost(model: string | undefined, usage: Usage, table = DEFAULT_PRICES): Cost {
  const { price: p, estimated } = priceOf(model, table, usage.inputTokens);
  const cached = Math.min(usage.inputTokens, Math.max(0, usage.cachedInputTokens ?? 0));
  // Anthropic bills cache writes at 125% of the input rate.
  const written = (model ?? "").toLowerCase().includes("claude") ? Math.min(usage.inputTokens - cached, Math.max(0, usage.cacheWriteInputTokens ?? 0)) : 0;
  return { usd: ((usage.inputTokens - cached) * p.input + written * p.input * 0.25 + cached * p.cachedInput + usage.outputTokens * p.output) / 1e6, unpriced: estimated };
}
export function addCost(a?: Cost, b?: Cost): Cost { return { usd: (a?.usd ?? 0) + (b?.usd ?? 0), unpriced: !!(a?.unpriced || b?.unpriced) }; }
export class CostLimit extends Error { constructor(public reason: "cost_budget" | "max_cost", public detail?: string) { super(detail ?? reason); } }
export interface CostLedger { spent: number; reserved: number; limit: number; reason: "cost_budget" | "max_cost" }
/**
 * How a run's money limit is raised: `shortBy` is what the next call is short of, the answer what the person adds (0: stop).
 * Kept beside the ledger and not on it, so that every helper sharing the ledger waits for the same answer and a saved
 * run never holds it.
 */
type Raise = (shortBy: number) => Promise<number>;
interface Raiser {
  raise: Raise;
  asking?: Promise<boolean>;
  refused?: boolean;
  goalLeft: number;
  /** Calls under way, whose money is held until they end, and who waits for one to end. */
  under: number;
  waiting: (() => void)[];
}
const raisers = new WeakMap<CostLedger, Raiser>();
/** Let the person raise the limit of this run. Only its own cost budget: a goal's limit stops the run as before. */
export function onCostLimit(opts: RunOptions, raise: Raise, goal?: Goal): void {
  const ledger = opts.costLedger;
  if (ledger && (opts.costBudgetUsd ?? 0) > 0) raisers.set(ledger, { raise, goalLeft: goalUsdLeft(goal), under: 0, waiting: [] });
}
/** The run is over: what follows it (the day's tidy of memory) must not bring up a question. */
export function offCostLimit(opts: RunOptions): void {
  if (opts.costLedger) raisers.delete(opts.costLedger);
}
const goalUsdLeft = (goal: Goal | undefined) => goal?.status === "active" && goal.limits.maxCostUsd !== undefined ? Math.max(0, goal.limits.maxCostUsd - (goal.usage.usd ?? 0)) : Infinity;
/** What `costPlatform` hands out: `room` waits until the next call fits, asking the person when it does not, and
 * rejects with `CostLimit` when they say stop. Called before a stream's own clock starts. */
export type PricedPlatform = AgentPlatform & { room(request: CompleteRequest): Promise<void> };
/** A call that has less than this left for its answer is not worth making while somebody can be asked for more. */
const LEAST_ANSWER_TOKENS = 1024;
/** The most one image can take on Claude (platform.claude.com/docs/en/build-with-claude/vision, read 2026-12-24). */
const CLAUDE_IMAGE_TOKENS = 4_784;
const IMAGE_MARK = "[mini-image ";
/** A request as text, in the order it grows. On Claude an image is a mark: its data is far longer than the tokens it takes. */
function requestText(req: CompleteRequest, claude: boolean): string {
  return JSON.stringify([req.system, req.tools, req.messages, req.tail], claude ? function (this: unknown, key, value) {
    return key === "data" && typeof value === "string" && (this as { type?: string }).type === "image" ? `${IMAGE_MARK}${value.length} ${value.slice(0, 64)}]` : value;
  } : undefined);
}
/** Never fewer than the tokens in `text`: a tokenizer that works on bytes makes at most one a byte. */
const mostTokens = (text: string) => utf8Bytes(text) + (text.split(IMAGE_MARK).length - 1) * CLAUDE_IMAGE_TOKENS;
function sameStart(a: string, b: string): number {
  const end = Math.min(a.length, b.length);
  let i = 0;
  while (i < end && a.charCodeAt(i) === b.charCodeAt(i)) i++;
  return i;
}
export function validateCostOptions(opts: RunOptions): void {
  if (opts.costBudgetUsd !== undefined && (!Number.isFinite(opts.costBudgetUsd) || opts.costBudgetUsd < 0)) throw new Error("Cost budget must be a non-negative finite number");
  opts.modelPrices = prices(opts.modelPrices);
}
export function costPlatform(p: AgentPlatform, run: Run, opts: RunOptions, goal?: Goal): PricedPlatform {
  if (opts.costBudgetUsd !== undefined && (!Number.isFinite(opts.costBudgetUsd) || opts.costBudgetUsd < 0)) throw new Error("Cost budget must be a non-negative finite number");
  // On a board the person sees and limits what a task costs, so a run on the host's own choice of model is priced by its name.
  const table = prices(opts.modelPrices), named = (model: string | undefined) => model ?? opts.liveBoard?.model;
  const goalLeft = goalUsdLeft(goal);
  const prior = run.cost;
  // A resumed run keeps what it already spent: its own budget shrinks by that (the goal's usage already includes it). It
  // also keeps the limit the person raised it to.
  const budget = opts.costBudgetUsd === undefined ? undefined : Math.max(opts.costBudgetUsd, prior ? run.costBudgetUsd ?? 0 : 0);
  const runLimit = budget ?? Infinity;
  const runLeft = runLimit - (prior?.usd ?? 0);
  const ledger = opts.costLedger ?? { spent: 0, reserved: 0, limit: Math.min(runLeft, goalLeft), reason: goalLeft <= runLeft ? "max_cost" : "cost_budget" };
  opts.costLedger = ledger;
  run.cost = prior ?? { usd: 0, unpriced: false };
  run.costBudgetUsd = budget;
  const wrapped = Object.create(p) as PricedPlatform;
  /** The last request each model answered, with the tokens it said that was. What is the same in the next one is not counted again. */
  const counted = new Map<string, { text: string; tokens: number }>();
  /**
   * The most a call can cost before its answer. An upper bound, not an estimate: the tokens the provider reported for the part
   * that is the same as last time, a token for each byte of the rest, and a fixed allowance for what it adds. Priced as if all
   * of it were a cache write on Claude (the most it can cost); what the call really used settles it.
   */
  const measure = (req: CompleteRequest) => {
    const model = named(req.model), claude = (model ?? "").toLowerCase().includes("claude"), text = requestText(req, claude), last = counted.get(model ?? "");
    const whole = mostTokens(text);
    const input = (last ? Math.min(whole, last.tokens + mostTokens(text.slice(sameStart(text, last.text)))) : whole) + PROMPT_OVERHEAD_TOKENS;
    const { price } = priceOf(model, table, input);
    const inputUsd = input * Math.max(price.input, price.cachedInput) * (claude ? 1.25 : 1) / 1e6;
    return { model, text, price, inputUsd, least: inputUsd + Math.min(req.maxTokens ?? 4096, LEAST_ANSWER_TOKENS) * price.output / 1e6 };
  };
  const shortBy = (least: number) => least - (ledger.limit - ledger.spent - ledger.reserved);
  /** Somebody can be asked, and it is the run's own limit that is in the way. */
  const askable = () => ledger.reason === "cost_budget" ? raisers.get(ledger) : undefined;
  wrapped.room = async (request) => {
    if (!askable()) return;
    const { least } = measure(request);
    for (let r = askable(); r && shortBy(least) > 0; r = askable()) {
      const asker = r;
      if (asker.refused) throw new CostLimit(ledger.reason);
      // Helpers that go at once hold more than they use: when one ending would make room, wait for that and ask nothing.
      if (asker.under > 0 && ledger.limit - ledger.spent >= least) { await new Promise<void>((go) => asker.waiting.push(go)); continue; }
      asker.asking ??= asker.raise(shortBy(least)).catch(() => 0).then((more) => {
        if (!(more > 0)) { asker.refused = true; return false; }
        ledger.limit += more;
        if (ledger.limit >= asker.goalLeft) { ledger.limit = asker.goalLeft; ledger.reason = "max_cost"; }
        return true;
      }).finally(() => { asker.asking = undefined; });
      await asker.asking;
    }
  };
  // The metering generator below cannot be closed while it is parked on the provider's next chunk (`return()` queues behind
  // that step), so the iterator handed out settles the ledger and closes the provider's iterator itself, at once and without
  // waiting for either. It also answers at once: a hung provider cannot hold the caller.
  wrapped.complete = (request, signal) => ({
    [Symbol.asyncIterator](): MeteredIterator {
      const link: UpstreamLink = { closed: false };
      const gen = meter(request, signal, link);
      const close = (reason: AbandonReason | undefined) => {
        link.reason ??= reason;
        link.closed = true;
        link.settle?.();
        closeUpstream(link);
      };
      return {
        // Once closed the stream is over, even if the generator is still parked on the provider.
        next: () => link.closed ? Promise.resolve({ done: true, value: undefined }) : gen.next(),
        throw: (e?: unknown) => {
          close(undefined);
          gen.throw(e).catch(() => undefined);
          return Promise.reject(e);
        },
        return: (v?: unknown) => {
          close(undefined);
          gen.return(v as never).catch(() => undefined);
          return Promise.resolve({ done: true, value: v as never });
        },
        abandon: (reason: AbandonReason) => {
          close(reason);
          gen.return(undefined as never).catch(() => undefined);
        },
      };
    },
  });
  type UpstreamLink = { upstream?: AsyncIterator<ModelChunk>; closed: boolean; released?: boolean; reason?: AbandonReason; settle?: () => void };
  function closeUpstream(link: UpstreamLink): void {
    if (link.released || !link.upstream) return;
    link.released = true;
    try { void Promise.resolve(link.upstream.return?.()).catch(() => undefined); } catch { /* already closed */ }
  }
  async function* meter(request: CompleteRequest, signal: AbortSignal | undefined, link: UpstreamLink): AsyncGenerator<ModelChunk> {
    const req: CompleteRequest = { ...request };
    const { model, text, price, inputUsd, least } = measure(req);
    if (askable() && shortBy(least) > 0) {
      await wrapped.room(request);
      if (link.closed) return;
    }
    const left = ledger.limit - ledger.spent - ledger.reserved;
    if (left <= 0) throw new CostLimit(ledger.reason);
    if (inputUsd > left) throw new CostLimit(ledger.reason);
    const max = price.output ? Math.floor((left - inputUsd) * 1e6 / price.output) : Infinity;
    req.maxTokens = Math.min(req.maxTokens ?? 4096, max);
    if (req.maxTokens < 1) throw new CostLimit(ledger.reason);
    const reserved = inputUsd + req.maxTokens * price.output / 1e6;
    ledger.reserved += reserved;
    const asker = raisers.get(ledger);
    if (asker) asker.under++;
    const asm = new TurnAssembler();
    let finished = false;
    let settled = false;
    /** It gave nothing and was refused, or was never reached: no service bills that. */
    let refused = false;
    let gave = false;
    // Settles the reservation exactly once, whichever of the generator's `finally`, `return()` or `abandon()` gets there first.
    // A stream that finished, or that the run deliberately walked away from, costs what it reported (nothing, before the
    // first usage chunk). One that failed, stalled, or was dropped by a consumer for no stated reason may still be billed:
    // it is charged the whole reservation rather than released, so the next call cannot spend the same budget again. Not one
    // that was refused before it gave a word: a service that is busy for ten minutes would use up the budget with no work done.
    const settle = () => {
      if (settled) return;
      settled = true;
      const reported = asm.usage.inputTokens + asm.usage.outputTokens > 0;
      if (asm.usage.inputTokens > 0) counted.set(model ?? "", { text, tokens: asm.usage.inputTokens });
      const deliberate = link.reason === "stopped" || (link.reason === undefined && signal?.aborted === true);
      const cost = reported || finished || deliberate || refused ? usageCost(model, asm.usage, table) : { usd: reserved, unpriced: priceOf(model, table).estimated };
      ledger.reserved -= reserved;
      ledger.spent += cost.usd;
      run.cost = addCost(run.cost, cost);
      if (asker) { asker.under--; for (const go of asker.waiting.splice(0)) go(); }
    };
    link.settle = settle;
    try {
      const up = p.complete(req, signal)[Symbol.asyncIterator]();
      link.upstream = up;
      for (;;) {
        const step = await up.next();
        if (step.done || link.closed) break;
        const chunk = step.value;
        if (chunk.type === "error") refused = !gave && costsNothing(chunk);
        else if (chunk.type !== "waiting") gave = true;
        if (["usage", "done", "message_stop"].includes(chunk.type)) asm.push(chunk);
        yield chunk;
      }
      // A stream closed from outside is abandoned even if it then reports "done"; its settlement was decided by its reason.
      finished = !link.closed;
    }
    catch (e) {
      refused = !gave && costsNothing(e);
      throw e;
    }
    finally {
      if (!finished) closeUpstream(link);
      settle();
    }
  }
  return wrapped;
}
/** Why the run walked away from a stream: the person pressed Stop or steered ("stopped": billed what it reported), or
 *  nothing arrived in time ("stalled": billed as a failed call). */
export type AbandonReason = "stopped" | "stalled";
/** The iterator `costPlatform` hands out: `abandon` is `return()` that states why. */
export type MeteredIterator = AsyncIterator<ModelChunk> & { abandon(reason: AbandonReason): void };
const PROMPT_OVERHEAD_TOKENS = 1024;
function utf8Bytes(text: string): number { return new TextEncoder().encode(text).length; }
export function costLabel(cost?: Cost, limit?: number): string {
  const usd = cost?.usd ?? 0;
  return `$${usd.toFixed(usd > 0 ? 4 : 2)}${limit === undefined ? "" : ` of $${limit.toFixed(2)}`}${cost?.unpriced ? " · estimated price" : ""}`;
}

/** A price in cents from a cent up; below a cent it says so rather than printing a figure that rounds to nothing. */
function cents(usd: number): string {
  return usd > 0 && usd < 0.01 ? "under $0.01" : `$${usd.toFixed(2)}`;
}

/** What a run cost in words a person reads: "$0.11", or "about $0.11" when the price is an estimate. */
function costWords(cost: Cost): string {
  return `${cost.unpriced && cost.usd >= 0.01 ? "about " : ""}${cents(cost.usd)}`;
}

/**
 * The price for the line under a reply: only when the run has a spending cap, set against it ("about $0.11 of $2.00").
 * With no cap there is nothing to measure it against, so the line stays quiet (the tooltip and the run page keep the price).
 */
export function costNote(cost?: Cost, limit?: number): string {
  return cost && limit !== undefined ? `${costWords(cost)} of $${limit.toFixed(2)}` : "";
}

/** The same price for a tooltip, cap or no cap: "Cost about $0.11 of $2.00", "Cost $0.11". */
export function costTip(cost?: Cost, limit?: number): string {
  if (!cost) return "";
  return `Cost ${limit === undefined ? costWords(cost) : costNote(cost, limit)}`;
}
