import type { AgentPlatform, CompleteRequest, Goal, Run, RunOptions, Usage } from "./types";
import { TurnAssembler } from "./stream";

export interface ModelPrice { input: number; output: number; cachedInput: number }
export type PriceTable = Record<string, ModelPrice>;
export interface Cost { usd: number; unpriced: boolean }
// Reference: https://developers.openai.com/api/docs/pricing
// USD per million tokens. Override these reference rates for negotiated/provider-specific prices.
export const DEFAULT_PRICES: PriceTable = {
  "gpt-4o": { input: 2.5, output: 10, cachedInput: 1.25 },
  "gpt-4o-mini": { input: 0.15, output: 0.6, cachedInput: 0.075 },
  "gpt-4.1": { input: 2, output: 8, cachedInput: 0.5 },
  "gpt-4.1-mini": { input: 0.4, output: 1.6, cachedInput: 0.1 },
};
export function prices(raw?: unknown): PriceTable {
  const table = { ...DEFAULT_PRICES };
  if (raw === undefined || raw === "") return table;
  const value: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Prices must be a JSON object");
  for (const [model, v] of Object.entries(value)) {
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error(`Invalid price for ${model}`);
    const p = { ...(Object.hasOwn(table, model) ? table[model] : {}), ...v };
    if (![p.input, p.output, p.cachedInput].every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0)) throw new Error(`Invalid price for ${model}`);
    Object.defineProperty(table, model, { value: p, enumerable: true, configurable: true, writable: true });
  }
  return table;
}
export function usageCost(model: string | undefined, usage: Usage, table = DEFAULT_PRICES): Cost {
  const p = model && Object.hasOwn(table, model) ? table[model] : undefined;
  if (!p) return { usd: 0, unpriced: true };
  const cached = Math.min(usage.inputTokens, Math.max(0, usage.cachedInputTokens ?? 0));
  return { usd: ((usage.inputTokens - cached) * p.input + cached * p.cachedInput + usage.outputTokens * p.output) / 1e6, unpriced: false };
}
export function addCost(a?: Cost, b?: Cost): Cost { return { usd: (a?.usd ?? 0) + (b?.usd ?? 0), unpriced: !!(a?.unpriced || b?.unpriced) }; }
export class CostLimit extends Error { constructor(public reason: "cost_budget" | "max_cost", public detail?: string) { super(detail ?? reason); } }
export interface CostLedger { spent: number; reserved: number; limit: number; reason: "cost_budget" | "max_cost" }
export function validateCostOptions(opts: RunOptions): void {
  if (opts.costBudgetUsd !== undefined && (!Number.isFinite(opts.costBudgetUsd) || opts.costBudgetUsd < 0)) throw new Error("Cost budget must be a non-negative finite number");
  opts.modelPrices = prices(opts.modelPrices);
}
export function costPlatform(p: AgentPlatform, run: Run, opts: RunOptions, goal?: Goal): AgentPlatform {
  if (opts.costBudgetUsd !== undefined && (!Number.isFinite(opts.costBudgetUsd) || opts.costBudgetUsd < 0)) throw new Error("Cost budget must be a non-negative finite number");
  const table = prices(opts.modelPrices);
  const goalLeft = goal?.status === "active" && goal.limits.maxCostUsd !== undefined ? Math.max(0, goal.limits.maxCostUsd - (goal.usage.usd ?? 0)) : Infinity;
  const runLimit = opts.costBudgetUsd ?? Infinity;
  // A resumed run keeps what it already spent: its own budget shrinks by that (the goal's usage already includes it).
  const prior = run.cost;
  const runLeft = runLimit - (prior?.usd ?? 0);
  const ledger = opts.costLedger ?? { spent: 0, reserved: 0, limit: Math.min(runLeft, goalLeft), reason: goalLeft <= runLeft ? "max_cost" : "cost_budget" };
  opts.costLedger = ledger;
  run.cost = prior ?? { usd: 0, unpriced: false };
  run.costBudgetUsd = opts.costBudgetUsd;
  const wrapped = Object.create(p) as AgentPlatform;
  wrapped.complete = async function* (request, signal) {
    const req: CompleteRequest = { ...request };
    const price = req.model && Object.hasOwn(table, req.model) ? table[req.model] : undefined;
    // An upper bound, not an estimate: byte-level tokenizers never produce more tokens than UTF-8 bytes, plus a fixed
    // allowance for provider-added prompt overhead. Reserved at the more expensive input rate; actual usage settles it.
    const input = utf8Bytes(JSON.stringify({ system: req.system, messages: req.messages, tools: req.tools })) + PROMPT_OVERHEAD_TOKENS;
    const left = ledger.limit - ledger.spent - ledger.reserved;
    if (left <= 0) throw new CostLimit(ledger.reason);
    // A dollar limit cannot be enforced on a model with no price: refuse rather than spend without a limit.
    if (!price && Number.isFinite(ledger.limit)) throw new CostLimit(ledger.reason, `No price is set for ${req.model ?? "this model"}, so the cost limit cannot be enforced. Add it under the agent's model prices setting, or remove the cost limit.`);
    const inputUsd = input * (price ? Math.max(price.input, price.cachedInput) : 0) / 1e6;
    if (inputUsd > left) throw new CostLimit(ledger.reason);
    const max = price?.output ? Math.floor((left - inputUsd) * 1e6 / price.output) : Infinity;
    req.maxTokens = Math.min(req.maxTokens ?? 4096, max);
    if (req.maxTokens < 1) throw new CostLimit(ledger.reason);
    const reserved = inputUsd + req.maxTokens * (price?.output ?? 0) / 1e6;
    ledger.reserved += reserved;
    const asm = new TurnAssembler();
    let settled = false;
    try { for await (const chunk of p.complete(req, signal)) {
      if (["usage", "done", "message_stop"].includes(chunk.type)) asm.push(chunk);
      yield chunk;
    }
    settled = true; }
    finally {
      const reported = asm.usage.inputTokens + asm.usage.outputTokens > 0;
      // A call that failed or was cancelled before reporting usage may still be billed: charge the whole reservation
      // rather than release it, so the next call cannot spend the same budget again.
      const cost = reported || settled ? usageCost(req.model, asm.usage, table) : { usd: reserved, unpriced: !price };
      ledger.reserved -= reserved;
      ledger.spent += cost.usd;
      run.cost = addCost(run.cost, cost);
    }
  };
  return wrapped;
}
const PROMPT_OVERHEAD_TOKENS = 1024;
function utf8Bytes(text: string): number { return new TextEncoder().encode(text).length; }
export function costLabel(cost?: Cost, limit?: number): string {
  return `$${(cost?.usd ?? 0).toFixed(4)} / ${limit === undefined ? "unlimited" : `$${limit.toFixed(2)}`}${cost?.unpriced ? " · unpriced model" : ""}`;
}
