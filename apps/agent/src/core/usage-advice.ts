// Where a week's tokens went, and what would use fewer. Read from the run list alone (ids, counts, models, times): no prompt or
// answer is read, no model is called, and nothing is changed. Each suggestion names one place and opens it; the person decides.
// "Ask the Agent" (`usageQuestion`) puts the same numbers in a new chat's box, unsent, for a fuller look by a model they choose.
//
// The rules are deliberately few and have floors, so an ordinary week says nothing (docs/superpowers/specs/2026-12-23-usage-
// advice-design.md). Pure.
import { estimatedPrice, type PriceTable, usageCost } from "./pricing";
import type { ConversationSummary, RunSummary } from "./types";

const DAY = 86_400_000;
/** How many runs the store's list keeps (`MAX_INDEX` in store.ts). */
const INDEX_KEEPS = 500;

/** Every number a rule turns on, in one place. Tokens are input and output together. */
export const ADVICE = {
  days: 7,
  /** Under this many tokens in the week there is nothing worth saying. */
  floorTokens: 200_000,
  /** A place is worth naming from this share of the week. */
  share: 0.2,
  botRuns: 5,
  longChatRuns: 4,
  /** Input a chat sends again with each message before a summary would pay. */
  longChatInput: 40_000,
  shortAnswer: 600,
  shortRuns: 8,
  /** A model costs this many times the week's cheapest one before "try a cheaper model" is said. */
  dearer: 3,
  wastedShare: 0.15,
  /** This week against the one before. */
  growth: 2, growthRuns: 5,
  shown: 3,
} as const;

export interface UsagePart { id: string; name: string; kind: "chat" | "bot"; tokens: number; runs: number; share: number }
export type AdviceTarget = { kind: "chat" | "bot"; id: string } | { kind: "issues" };
export interface UsageTip {
  id: "bot_checks" | "long_chat" | "dear_model" | "wasted";
  title: string;
  why: string;
  action: string;
  target: AdviceTarget;
  /** The tokens it is about, for the order. */
  tokens: number;
}
export interface UsageAdvice {
  tokens: number;
  runs: number;
  usd: number;
  /** The three places that used the most. */
  parts: UsagePart[];
  tips: UsageTip[];
  /** This week is this many times the week before; absent when it is not, or there is too little to compare. */
  growth?: number;
}

const total = (r: RunSummary) => r.tokens.inputTokens + r.tokens.outputTokens;
const sum = (list: readonly RunSummary[], of: (r: RunSummary) => number) => list.reduce((n, r) => n + of(r), 0);
const pct = (n: number) => `${Math.round(n * 100)}%`;
const k = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : `${Math.round(n / 1000)}k`);
const priceOf = (model: string | undefined, table: PriceTable) => { const p = (model && Object.hasOwn(table, model) ? table[model] : undefined) ?? estimatedPrice(model); return p.input + p.output; };

export function usageAdvice(runs: readonly RunSummary[], convs: readonly ConversationSummary[], now: number, prices: PriceTable = {}): UsageAdvice | undefined {
  const from = now - ADVICE.days * DAY;
  const real = runs.filter((r) => !r.parentRunId && !r.dryRun);
  const week = real.filter((r) => r.startedAt > from && r.startedAt <= now);
  const tokens = sum(week, total);
  if (tokens < ADVICE.floorTokens) return undefined;
  const chats = new Map(convs.map((c) => [c.id, c]));
  const byChat = new Map<string, RunSummary[]>();
  for (const r of week) byChat.set(r.conversationId, [...(byChat.get(r.conversationId) ?? []), r]);
  const places = [...byChat].map(([id, list]) => {
    const c = chats.get(id), used = sum(list, total);
    return { id, list, c, part: { id, name: c?.title || list[0]?.title || "A chat", kind: c?.bot ? "bot" as const : "chat" as const, tokens: used, runs: list.length, share: used / tokens } };
  }).sort((a, b) => b.part.tokens - a.part.tokens);

  const tips: UsageTip[] = [];
  for (const { id, list, c, part } of places) {
    if (part.share < ADVICE.share || !c) continue; // a deleted chat cannot be opened
    const unasked = list.filter((r) => r.triggerSource);
    if (part.kind === "bot" && !c.botTriageModel && unasked.length >= ADVICE.botRuns) {
      tips.push({ id: "bot_checks", title: `${part.name} ran ${unasked.length} times on its own`, why: `It used ${pct(part.share)} of the week. A cheaper check-in model can look first and call the main one only when there is work, or it can run less often.`, action: "Open its settings", target: { kind: "bot", id }, tokens: part.tokens });
    } else if (part.kind === "chat" && list.length >= ADVICE.longChatRuns && sum(list, (r) => r.tokens.inputTokens - (r.tokens.cachedInputTokens ?? 0)) / list.length >= ADVICE.longChatInput) {
      const each = sum(list, (r) => r.tokens.inputTokens) / list.length;
      tips.push({ id: "long_chat", title: `${part.name} has grown long`, why: `Each message sends about ${k(each)} tokens of what came before. Its details show what fills it and what to shorten. For a new subject, start a new chat.`, action: "Open the chat", target: { kind: "chat", id }, tokens: part.tokens });
    }
  }
  const cheapest = Math.min(...week.filter((r) => r.model).map((r) => priceOf(r.model, prices)).filter((n) => n > 0));
  for (const { id, list, c, part } of places) {
    if (!c || tips.some((t) => t.target.kind !== "issues" && t.target.id === id)) continue;
    const short = list.filter((r) => r.status === "done" && r.steps <= 1 && r.tokens.outputTokens <= ADVICE.shortAnswer && priceOf(r.model, prices) >= cheapest * ADVICE.dearer);
    if (short.length < ADVICE.shortRuns || short.length < list.length / 2) continue;
    tips.push({ id: "dear_model", title: `Short answers in ${part.name} use a costly model`, why: `${short.length} of its ${list.length} answers were short and needed no tools. A model you already use costs less than a third as much.`, action: part.kind === "bot" ? "Open its settings" : "Open the chat", target: { kind: part.kind, id }, tokens: sum(short, total) });
  }
  const wasted = week.filter((r) => r.status === "error");
  const lost = sum(wasted, total);
  if (wasted.length > 1 && lost / tokens >= ADVICE.wastedShare) tips.push({ id: "wasted", title: `${wasted.length} runs that failed used ${pct(lost / tokens)}`, why: "Fixing what keeps failing saves the most. Issues groups them by cause.", action: "Open Issues", target: { kind: "issues" }, tokens: lost });

  // The run list keeps the newest `INDEX_KEEPS`: a full one that starts later than two weeks ago cannot be compared with.
  const whole = runs.length < INDEX_KEEPS || runs.some((r) => r.startedAt <= from - ADVICE.days * DAY);
  const before = !whole ? [] : real.filter((r) => r.startedAt > from - ADVICE.days * DAY && r.startedAt <= from);
  const was = sum(before, total);
  const growth = before.length >= ADVICE.growthRuns && was > 0 ? tokens / was : 0;
  return {
    tokens, runs: week.length, usd: week.reduce((n, r) => n + usageCost(r.model, r.tokens, prices).usd, 0),
    parts: places.slice(0, 3).map((p) => p.part),
    tips: tips.sort((a, b) => b.tokens - a.tokens).slice(0, ADVICE.shown),
    ...(growth >= ADVICE.growth ? { growth: Math.round(growth * 10) / 10 } : {}),
  };
}

/** The numbers as a message for the Agent. Only names the person gave and counts; no text from a chat. */
export function usageQuestion(a: UsageAdvice): string {
  return [
    "Help me use fewer tokens. These are my last 7 days in Mini:",
    `- ${a.runs} runs, ${k(a.tokens)} tokens${a.growth ? `, ${a.growth} times the week before` : ""}`,
    ...a.parts.map((p) => `- ${p.kind === "bot" ? "Bot" : "Chat"} "${p.name.replace(/\s+/g, " ").slice(0, 80)}": ${pct(p.share)} of the tokens in ${p.runs} runs`),
    "Tell me what is likely using the most and what I could change, biggest saving first. Do not change anything yet.",
  ].join("\n");
}
