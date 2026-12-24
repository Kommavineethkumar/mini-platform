import { familyPriceOf, type PriceTable, prices } from "./pricing";
import { THRESHOLDS } from "./run-health";
import { modelKey, parseModelKey } from "./tools";
import type { ModelInfo, ProviderGroup } from "./types";

export type NoModelReason =
  | "explicit_not_found"
  | "explicit_local_agent"
  | "explicit_unpriced"
  | "explicit_over_ceiling"
  | "explicit_small_context"
  | "explicit_ambiguous"
  | "none_known";
export interface BackgroundModel {
  key: string;
  provider?: string;
  model: string;
  name?: string;
  providerKind?: string;
  input: number;
  output: number;
  free: boolean;
  contextWindow?: number;
}
export type Resolution = { kind: "model"; source: "explicit" | "auto"; model: BackgroundModel } | { kind: "none"; reason: NoModelReason };
export interface ResolveInput {
  setting?: string;
  models: readonly ModelInfo[];
  providers?: readonly ProviderGroup[];
  modelPrices?: unknown;
}
export type CallKind = "judge" | "diagnose";

const tableOf = (raw: unknown): PriceTable => {
  try {
    return prices(raw);
  } catch {
    return {};
  }
};
type Rate = { input: number; output: number; free: boolean };
/** A known price: Ollama ($0), a configured price, or a family rate. `undefined` is unknown, never a guess. */
export function rateOf(m: ModelInfo, t: PriceTable): Rate | undefined {
  if (m.providerKind === "ollama") return { input: 0, output: 0, free: true };
  if (Object.hasOwn(t, m.id)) return { input: t[m.id].input, output: t[m.id].output, free: false };
  const f = familyPriceOf(m.id);
  return f ? { input: f[0], output: f[1], free: false } : undefined;
}
const underCeiling = (r: Rate) => r.input + r.output <= THRESHOLDS.bgCeilingPerM;
const usable = (m: ModelInfo, providers?: readonly ProviderGroup[]) => providers?.find((g) => g.id === m.provider)?.available !== false;
const viewOf = (m: ModelInfo, r: Rate): BackgroundModel => ({
  key: modelKey(m),
  ...(m.provider ? { provider: m.provider } : {}),
  model: m.id,
  ...(m.name ? { name: m.name } : {}),
  ...(m.providerKind ? { providerKind: m.providerKind } : {}),
  ...r,
  ...(m.contextWindow !== undefined ? { contextWindow: m.contextWindow } : {}),
});
const none = (reason: NoModelReason): Resolution => ({ kind: "none", reason });

/** The models Mini may suggest: known price under the ceiling, context at least the floor (unknown fails), cheapest first. Never `local_agent`; Ollama only by an explicit choice. */
export function eligibleBackgroundModels(i: Pick<ResolveInput, "models" | "providers" | "modelPrices">): BackgroundModel[] {
  const t = tableOf(i.modelPrices);
  const out: BackgroundModel[] = [];
  for (const m of i.models) {
    if (m.providerKind === "local_agent" || m.providerKind === "ollama" || !usable(m, i.providers)) continue;
    const r = rateOf(m, t);
    if (!r || !underCeiling(r)) continue;
    if (m.contextWindow === undefined || m.contextWindow < THRESHOLDS.bgMinContext) continue;
    out.push(viewOf(m, r));
  }
  return out.sort((a, b) => a.input + a.output - (b.input + b.output) || a.input - b.input || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** Spec section 8: the explicit setting; else the cheapest eligible model (a proposal: spending needs the stored choice); else none. Never the chat's model. */
export function resolveBackground(i: ResolveInput): Resolution {
  const setting = (i.setting ?? "").trim();
  if (setting) return explicitOf(setting, i);
  const best = eligibleBackgroundModels(i)[0];
  return best ? { kind: "model", source: "auto", model: best } : none("none_known");
}

function explicitOf(setting: string, i: ResolveInput): Resolution {
  const { provider, model } = parseModelKey(setting);
  const hits = i.models.filter((x) => x.id === model && (provider === undefined || x.provider === provider));
  if (hits.length > 1) return none("explicit_ambiguous"); // the same id at two providers: which one is spent on must not depend on the list's order
  const m = hits[0];
  if (!m || !usable(m, i.providers)) return none("explicit_not_found");
  if (m.providerKind === "local_agent") return none("explicit_local_agent");
  const r = rateOf(m, tableOf(i.modelPrices));
  if (!r) return none("explicit_unpriced");
  if (!underCeiling(r)) return none("explicit_over_ceiling");
  if (m.contextWindow !== undefined && m.contextWindow < THRESHOLDS.bgMinContext) return none("explicit_small_context");
  return { kind: "model", source: "explicit", model: viewOf(m, r) };
}

/** The most one call can cost: the kind's largest input and output at the model's rates (USD). 0 for a free model. */
export function callUsd(m: Pick<BackgroundModel, "input" | "output">, kind: CallKind): number {
  const [tin, tout] = kind === "judge" ? [THRESHOLDS.bgJudgeInTokens, THRESHOLDS.bgJudgeOutTokens] : [THRESHOLDS.bgDiagnoseInTokens, THRESHOLDS.bgDiagnoseOutTokens];
  return (tin * m.input + tout * m.output) / 1e6;
}
