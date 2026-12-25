// What is wrong when a model does not answer, and which other model may carry on.
//
// By itself Mini moves a run only to the backup model the person chose, and only where the chat may go: not from a model on
// their own computers to a service on the internet, not from their organization's gateway to one outside it, and not to a
// coding agent. Every other move is offered in words that say where the chat would go, and waits for their press.
// See docs/design/agent-model-down.md.
import { classifyError, outOfCredit, retryAfterMs, statusOf } from "./resilience";
import { familyPriceOf, priceKnown, type PriceTable, prices, usageCost } from "./pricing";
import { modelKey, parseModelKey } from "./tools";
import type { ModelInfo, ModelTrouble } from "./types";

/** Troubles of the whole account or service: another model of the same service would meet them too. */
export const SERVICE_WIDE: ReadonlySet<ModelTrouble> = new Set(["spent", "down", "key"]);
const GONE = /model[_\s-]?not[_\s-]?found|(?:model|deployment)\b[^.\n]{0,120}?\b(?:does not exist|doesn't exist|not found|no longer|deprecated|retired|decommissioned|has no|do(?:es)? not have access|not have access)/i;
const UNREACHABLE = /could not reach|fetch failed|error sending request|econnrefused|econnreset|enotfound|etimedout|dns error|network|socket hang up|failed to connect|connection (?:reset|closed|refused|error)/i;

const messageOf = (e: unknown) => (typeof e === "string" ? e : e && typeof e === "object" ? `${String((e as { code?: unknown }).code ?? "")} ${String((e as { message?: unknown }).message ?? "")}` : "");

/** What is wrong with the model, or undefined when the failure is about the request (too long, not valid) or not known. */
export function troubleOf(err: unknown): ModelTrouble | undefined {
  if (outOfCredit(err)) return "spent";
  const cls = classifyError(err), text = messageOf(err);
  if (cls === "rate_limit") return "limit";
  // Claude's answer names nothing but the model: 404 not_found_error, "model: claude-x".
  if ((GONE.test(text) && cls !== "transient") || (statusOf(err) === 404 && /not[_\s-]?found|\bmodel\b/i.test(text))) return "gone";
  if (cls === "auth") return "key";
  if (cls !== "transient") return undefined;
  const status = statusOf(err);
  return status === undefined && UNREACHABLE.test(text) ? "down" : "busy";
}

/** When the service said it takes requests again. */
export const backAt = (err: unknown, now: number): number | undefined => {
  const ms = retryAfterMs(err);
  return ms === undefined ? undefined : now + ms;
};

const isAgent = (m: Pick<ModelInfo, "provider" | "providerKind">) => m.providerKind === "local_agent" || m.provider?.startsWith("acp_") === true;
/** Why the chosen backup is not used. */
export type BackupRefusal =
  /** No model by that name is set up here now, or two are and it is not clear which was meant. */
  | "missing"
  /** It is the model that failed. */
  | "same"
  /** It is of the same service, and the trouble is the service's or the account's. */
  | "service"
  /** A coding agent works by itself: it cannot go on with a run of Mini's. */
  | "agent"
  /** The chat is on the person's own computers, and this one is on the internet. */
  | "private"
  /** The chat goes through the organization, and this one does not. */
  | "org";
export type BackupPick = { model: ModelInfo } | { refused: BackupRefusal; model?: ModelInfo };

const find = (models: readonly ModelInfo[], key: string, near?: string): ModelInfo | undefined => {
  const { provider, model } = parseModelKey(key.trim());
  const all = models.filter((m) => m.id === model && (provider === undefined || m.provider === provider));
  // A name without a service: the chat's own first. The same name at two others does not say which was meant.
  return all.length > 1 ? all.find((m) => m.provider === near) : all[0];
};

/**
 * The chosen backup, held to where this chat may go. That holds for a bot's own backup too: a bot can come from somebody
 * else, with its backup named in it.
 */
export function backupFor(o: { choice: string; models: readonly ModelInfo[]; from: { provider?: string; model?: string }; trouble?: ModelTrouble }): BackupPick {
  const from = chatModel(o.models, o.from);
  const to = find(o.models, o.choice, from?.provider ?? o.from.provider);
  if (!to) return { refused: "missing" };
  const refused = (why: BackupRefusal): BackupPick => ({ refused: why, model: to });
  if (from ? modelKey(from) === modelKey(to) : to.id === o.from.model) return refused("same");
  if (isAgent(to)) return refused("agent");
  if (from?.gateway && !to.gateway) return refused("org");
  if (from?.local && !to.local) return refused("private");
  if (o.trouble && SERVICE_WIDE.has(o.trouble) && from && to.provider === from.provider) return refused("service");
  return { model: to };
}

/** The model a run is on, in the host's list. Without a name it is the host's default. */
export function chatModel(models: readonly ModelInfo[], from: { provider?: string; model?: string }): ModelInfo | undefined {
  if (from.model) return models.find((m) => m.id === from.model && (from.provider === undefined || m.provider === from.provider));
  return models.find((m) => m.default && (from.provider === undefined || m.provider === from.provider));
}

// ---------------------------------------------------------------- what a move costs

const tableOf = (raw: unknown): PriceTable => {
  try { return prices(raw); } catch { return {}; }
};
/**
 * What the next model pays to read the whole chat: nothing it had read before is in its cache, and on Claude it is written
 * there anew. `kept` is what the same words cost on the model it leaves, from its cache. Undefined when a price is not known.
 */
export function moveCost(o: { tokens: number; to: Pick<ModelInfo, "id" | "local" | "providerKind">; from?: string; modelPrices?: unknown }): { usd: number; kept?: number } | undefined {
  if (o.to.local || o.to.providerKind === "ollama") return { usd: 0 };
  const table = tableOf(o.modelPrices), inputTokens = Math.max(0, Math.round(o.tokens));
  if (!priceKnown(o.to.id, table)) return undefined;
  const usd = usageCost(o.to.id, { inputTokens, outputTokens: 0, cacheWriteInputTokens: inputTokens }, table).usd;
  return { usd, ...(priceKnown(o.from, table) ? { kept: usageCost(o.from, { inputTokens, outputTokens: 0, cachedInputTokens: inputTokens }, table).usd } : {}) };
}

// ---------------------------------------------------------------- what to offer

/** Made for something other than reading and writing text, whatever its family. */
const SPECIAL = /audio|realtime|tts|transcri|whisper|image|embed|moderation|guard/i;
/** Of a line of models ("claude-opus") the newest counts. */
const lineOf = (id: string) => id.toLowerCase().split(/[-_.:/]/).filter((x) => x && !/^\d+$/.test(x) && x !== "latest").join("-");
const versionOf = (id: string) => {
  const [major = 0, minor = 0] = (id.match(/\d+/g) ?? []).map(Number).filter((n) => n < 1000);
  return major * 1000 + minor;
};

/**
 * The models that could go on with this chat, the nearest first: the same service (nobody new sees the chat), then the
 * person's own computers, then the others; within each the one closest in price. Leaves out what cannot do it: a coding
 * agent, a model too small for the chat or not for text, and the same service when the trouble is the service's.
 */
export function otherModels(o: { models: readonly ModelInfo[]; from: { provider?: string; model?: string }; trouble?: ModelTrouble; tokens?: number; first?: string }): ModelInfo[] {
  const from = chatModel(o.models, o.from), first = o.first ? find(o.models, o.first, from?.provider) : undefined;
  const cost = (id: string | undefined) => { const p = familyPriceOf(id); return p && p[0] + p[1]; };
  const own = cost(from?.id ?? o.from.model);
  const far = (m: ModelInfo) => { const c = cost(m.id); return own && c ? Math.abs(Math.log(c / own)) : 9; };
  const rank = (m: ModelInfo) => (first && modelKey(m) === modelKey(first) ? 0 : m.provider === from?.provider ? 1 : m.local ? 2 : 3);
  const fits = o.models.filter((m) => !isAgent(m) && !SPECIAL.test(m.id)
    && !(from ? modelKey(m) === modelKey(from) : m.id === o.from.model)
    && !(from?.gateway && !m.gateway)
    && !(o.trouble && SERVICE_WIDE.has(o.trouble) && m.provider === (from?.provider ?? o.from.provider))
    && !(m.contextWindow !== undefined && o.tokens !== undefined && o.tokens > m.contextWindow * 0.9));
  const newest = new Map<string, ModelInfo>();
  for (const m of fits) {
    const line = `${m.provider ?? ""} ${lineOf(m.id)}`, had = newest.get(line);
    if (!had || versionOf(m.id) > versionOf(had.id) || rank(m) === 0) if (!had || rank(had) !== 0) newest.set(line, m);
  }
  return [...newest.values()].sort((a, b) => rank(a) - rank(b) || far(a) - far(b) || versionOf(b.id) - versionOf(a.id) || (a.id < b.id ? -1 : 1));
}

// ---------------------------------------------------------------- what this window has just learned

/**
 * Models that failed a moment ago, so that the next message, and a helper started meanwhile, do not each find out by
 * themselves. In memory only: after a restart Mini asks again. It decides nothing alone: without a backup the model is tried.
 */
const lately = new Map<string, { trouble: ModelTrouble; until: number }>();
const DEFAULT_REST_MS = 3 * 60_000;
const MOST_REST_MS = 15 * 60_000;
const keyOf = (m: { provider?: string; model?: string }) => `${m.provider ?? ""}::${m.model ?? ""}`;

export function noteTrouble(m: { provider?: string; model?: string }, trouble: ModelTrouble, now: number, until?: number): void {
  const at = Math.min(now + MOST_REST_MS, Math.max(until ?? now + DEFAULT_REST_MS, now + 30_000));
  lately.set(SERVICE_WIDE.has(trouble) && m.provider ? keyOf({ provider: m.provider, model: "*" }) : keyOf(m), { trouble, until: at });
}
export function noteAnswered(m: { provider?: string; model?: string }): void {
  lately.delete(keyOf(m));
  if (m.provider) lately.delete(keyOf({ provider: m.provider, model: "*" }));
}
export function lateTrouble(m: { provider?: string; model?: string }, now: number): ModelTrouble | undefined {
  for (const k of [keyOf(m), keyOf({ provider: m.provider, model: "*" })]) {
    const t = lately.get(k);
    if (t && t.until > now) return t.trouble;
    if (t) lately.delete(k);
  }
  return undefined;
}
/** Tests: forget everything. */
export const forgetTroubles = () => lately.clear();

// ---------------------------------------------------------------- words

export const nameOf = (m: Pick<ModelInfo, "id" | "name"> | string | undefined): string => (typeof m === "string" ? m : m?.name || m?.id) || "The model";
/** "is busy", after the model's name. */
export const TROUBLE_WORDS: Record<ModelTrouble, string> = {
  busy: "is busy",
  limit: "has had too many requests from your account",
  spent: "has no credit left, or reached its spending limit",
  down: "could not be reached",
  gone: "is not available to your account any more",
  key: "did not accept your key",
};
/** "about $0.05", or nothing when it is too little to speak of or not known. */
export const usdWords = (usd: number | undefined): string => (usd !== undefined && usd >= 0.005 ? `about $${usd.toFixed(2)}` : "");

/** The line in the thread when the backup takes over. */
export function tookOver(o: { from: string; to: string; trouble?: ModelTrouble; usd?: number }): string {
  const cost = usdWords(o.usd);
  return `${o.from} ${o.trouble ? TROUBLE_WORDS[o.trouble] : "did not answer"}, so your backup model, ${o.to}, goes on.${cost ? ` It reads the chat from the start, ${cost}.` : ""}`;
}

/** An AI service as people know it. */
const SERVICES: Record<string, string> = { openai: "OpenAI", anthropic: "Anthropic", google: "Google", ollama: "Ollama" };
/** Where the chat goes with another model, and what reading it there costs. Said before the person presses. */
export function moveWords(o: { from?: ModelInfo; to: ModelInfo; service?: string; usd?: number }): string {
  const { from, to } = o, cost = usdWords(o.usd);
  const where = to.local ? "It runs on your own computer or network."
    : from && to.provider === from.provider ? "It is from the same AI service."
    : `Your chat is then sent to ${o.service || SERVICES[to.provider ?? ""] || SERVICES[to.providerKind ?? ""] || to.provider || "another AI service"}.`;
  return `${where}${cost ? ` Reading the chat again costs ${cost}.` : ""}`;
}
/** Why the chosen backup stayed out of it, after its name. */
export const REFUSED_WORDS: Record<BackupRefusal, string> = {
  missing: "is not set up any more",
  same: "is the same model",
  service: "is from the same AI service",
  agent: "is a coding agent, which cannot take over",
  private: "is on the internet, and this chat stays on your own computer unless you say so",
  org: "is outside your organisation, and this chat goes through it",
};
