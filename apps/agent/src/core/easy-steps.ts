// Easy steps on a cheaper model. The chat's model is the person's choice, so it writes every reply and this never changes
// it. What moves is work that starts from a request of its own, and so loses nothing the provider kept in its cache: the
// summary of older messages, the day's tidy of memory, and a look-up handed to the `explore` helper.
// See docs/design/agent-easy-steps.md.
import { familyPriceOf, type PriceTable, prices, usageCost } from "./pricing";
import { modelKey, parseModelKey } from "./tools";
import type { AgentPlatform, ModelInfo, Run, RunOptions, Usage } from "./types";

export interface EasyModel {
  provider?: string;
  model: string;
  name?: string;
  contextWindow?: number;
}
export interface EasyInput {
  models: readonly ModelInfo[];
  /** The chat's own model. Without one it is the host's default. */
  provider?: string;
  model?: string;
  /** The model the person named for easy steps (`provider::model`); empty: Mini picks. */
  choice?: string;
  modelPrices?: unknown;
}

/** A model Mini picks costs at most this share of the chat's. */
export const EASY_PRICE_SHARE = 0.5;
/** Mini never picks a model that takes less than this: a look-up reads a lot. */
export const EASY_MIN_CONTEXT = 100_000;
/** How long the host may take to say which models it has. After that the step runs on the chat's model. */
export const EASY_LIST_MS = 3_000;

/** Made for something other than reading and writing text, whatever its family. */
const SPECIAL = /audio|realtime|tts|transcri|image|embed|moderation|search|guard|vision/i;

const tableOf = (raw: unknown): PriceTable => {
  try { return prices(raw); } catch { return {}; }
};
/** The version in a model id as numbers ("claude-haiku-4-5-20251001" is 4.5), to take the newest of a line. */
function versionOf(id: string): number {
  const [major = 0, minor = 0] = (id.match(/\d+/g) ?? []).map(Number).filter((n) => n < 1000);
  return major * 1000 + minor;
}
/** A model id without its version ("claude-haiku"): the models that replace one another. */
const lineOf = (id: string) => id.toLowerCase().split(/[-_.:/]/).filter((x) => x && !/^\d+$/.test(x) && x !== "latest").join("-");
const viewOf = (m: ModelInfo): EasyModel => ({
  ...(m.provider ? { provider: m.provider } : {}),
  model: m.id,
  ...(m.name ? { name: m.name } : {}),
  ...(m.contextWindow !== undefined ? { contextWindow: m.contextWindow } : {}),
});
/** A program on this computer (another agent, Ollama) has no price for each step, so there is nothing to save. */
const local = (m: ModelInfo) => m.providerKind === "local_agent" || m.providerKind === "ollama" || m.provider?.startsWith("acp_") === true;

/**
 * The model for this chat's easy steps, or undefined: they stay on the chat's own. One the person named stands as it is.
 * Mini's own pick is from the same AI service (what is in the chat goes nowhere new), has a known price of at most half
 * the chat's, and is the dearest of those: one step down, not the smallest there is.
 */
export function easyModelFor(i: EasyInput): EasyModel | undefined {
  const own = i.model
    ? i.models.filter((m) => m.id === i.model && (i.provider === undefined || m.provider === i.provider))
    : i.models.filter((m) => m.default && (i.provider === undefined || m.provider === i.provider));
  const chat = own.length === 1 ? own[0] : undefined;
  if (!chat || local(chat)) return undefined;
  const named = (i.choice ?? "").trim();
  if (named) {
    const { provider, model } = parseModelKey(named);
    // The same id at two services: the chat's own one, else it is not clear which was meant.
    const all = i.models.filter((m) => m.id === model && (provider === undefined || m.provider === provider));
    const hit = all.length === 1 ? all[0] : all.find((m) => m.provider === chat.provider);
    return hit && hit.providerKind !== "local_agent" && modelKey(hit) !== modelKey(chat) ? viewOf(hit) : undefined;
  }
  const table = tableOf(i.modelPrices);
  /** A price you set, or the family's. Unknown is unknown, never a guess. */
  const price = (m: ModelInfo) => {
    if (local(m)) return undefined;
    const set = Object.hasOwn(table, m.id) ? table[m.id] : undefined, family = familyPriceOf(m.id);
    return set ?? (family && { input: family[0], output: family[1] });
  };
  const top = price(chat);
  if (!top) return undefined;
  const fits = i.models.flatMap((m) => {
    if (m.provider !== chat.provider || m.id === chat.id || SPECIAL.test(m.id) || (m.contextWindow ?? 0) < EASY_MIN_CONTEXT) return [];
    const r = price(m);
    return r && r.input <= top.input * EASY_PRICE_SHARE && r.output <= top.output * EASY_PRICE_SHARE ? [{ m, usd: r.input + r.output }] : [];
  });
  // A small version of the chat's own model ("gpt-5" and "gpt-5-mini") comes before another family.
  const stem = chat.id.toLowerCase().replace(/-\d{4}-?\d{2}-?\d{2}$/, "");
  const kin = fits.filter((f) => f.m.id.toLowerCase().startsWith(`${stem}-`));
  // An older model of a line often costs more than the one that replaced it, so only the newest of each counts.
  const newest = new Map<string, (typeof fits)[number]>();
  for (const f of kin.length ? kin : fits) {
    const line = lineOf(f.m.id), had = newest.get(line);
    if (!had || versionOf(f.m.id) > versionOf(had.m.id)) newest.set(line, f);
  }
  const best = [...newest.values()].sort((a, b) => b.usd - a.usd || versionOf(b.m.id) - versionOf(a.m.id) || (a.m.id < b.m.id ? -1 : 1))[0];
  return best && viewOf(best.m);
}

/** Ask the host which models there are, for a limited time, and pick. Never rejects: with no answer the step runs as before. */
export async function pickEasyModel(p: Pick<AgentPlatform, "listModels">, o: Pick<RunOptions, "easySteps" | "modelPrices"> & { provider?: string; model?: string }): Promise<EasyModel | undefined> {
  if (!o.easySteps || !p.listModels) return undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const models = await Promise.race([p.listModels(), new Promise<undefined>((r) => { timer = setTimeout(() => r(undefined), EASY_LIST_MS); })]);
    return models && easyModelFor({ models, provider: o.provider, model: o.model, choice: o.easySteps.model, modelPrices: o.modelPrices });
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/** What a run's easy steps ran on, what they cost, and what the same tokens cost on the chat's model. */
export interface EasyUse {
  model: string;
  steps: number;
  usd: number;
  chatUsd: number;
}
/** `usd` is what the step really cost when that is known (a helper's own run); without it, its tokens at the model's price. */
export function noteEasy(run: Pick<Run, "easy">, s: { model: string; chatModel: string | undefined; usage: Usage; usd?: number; modelPrices?: unknown }): void {
  const table = tableOf(s.modelPrices);
  run.easy = {
    model: s.model,
    steps: (run.easy?.steps ?? 0) + 1,
    usd: (run.easy?.usd ?? 0) + (s.usd ?? usageCost(s.model, s.usage, table).usd),
    chatUsd: (run.easy?.chatUsd ?? 0) + usageCost(s.chatModel, s.usage, table).usd,
  };
}
/** "1 step on claude-sonnet-5-6, about $0.03 less". The saving is an estimate: another model would have used other tokens. */
export function easyWords(e: EasyUse): string {
  const saved = e.chatUsd - e.usd;
  return `${e.steps} step${e.steps === 1 ? "" : "s"} on ${e.model}${saved >= 0.005 ? `, about $${saved.toFixed(2)} less` : ""}`;
}
