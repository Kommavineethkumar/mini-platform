// Where a chat's tokens were wasted, and what would save some. Read from what Mini already keeps on this computer: the use the
// provider reported for each model call (`Step.tokens`), the steps between them, and the chat's memory as it stands. No model
// is called, nothing is sent and nothing is changed here; the person presses the fix (ui/WaysToSave.tsx).
//
// Each finding says whether its size was measured (the provider's own counts) or estimated (the Agent's count of characters).
// The findings overlap (a repeated page is also an old page), so they are never added up. Every number a rule turns on is in
// `WASTE`, with a floor, so an ordinary chat says nothing. Design: docs/design/agent-ways-to-save.md. Pure.
import { compactable } from "./compact";
import { MIN_PIECE_TOKENS, piecesOf } from "./context-fill";
import { type PriceTable, usageCost } from "./pricing";
import type { Conversation, Run, Step, Usage } from "./types";

export const WASTE = {
  /** Under this many tokens in the chat there is nothing worth saying. */
  floorTokens: 20_000,
  /** Copies of the same result, together. */
  repeatTokens: 1_500,
  /** Old results worth shortening: each, and all of them together (or a tenth of the memory). */
  oldTokens: 1_500, oldTotal: 8_000, oldShare: 0.1,
  /** Reading again what the provider had ready: each time, and how much of the last call has to be gone. */
  coldTokens: 8_000, coldKept: 0.5,
  /**
   * After this long without a message a provider may have dropped what it kept ready. Anthropic: 5 minutes, renewed on each
   * use (platform.claude.com/docs/en/build-with-claude/prompt-caching). OpenAI: from 5 to 10 minutes on older models, 30 on
   * newer ones (developers.openai.com/api/docs/guides/prompt-caching). It only words the reason: the re-read is measured.
   */
  breakMs: 5 * 60_000,
  failedTurns: 3, failedTokens: 5_000,
  /** Each message sends this much of the conversation again, and it is this much of the call. */
  longTokens: 40_000, longShare: 0.5,
  thinkingTokens: 5_000, thinkingShare: 0.7, thinkingCalls: 3,
} as const;

export type WasteKind = "repeats" | "old_results" | "cold" | "failed_steps" | "failed_answers" | "long_chat" | "thinking";
export type WasteFix =
  /** Shorten these results in the chat's memory (core/context-fill.ts). */
  | { kind: "shorten"; ids: string[] }
  | { kind: "summarize" }
  | { kind: "run"; runId: string }
  | { kind: "effort" };

export interface Waste {
  kind: WasteKind;
  /** About how many tokens. */
  tokens: number;
  /** Of what the whole chat used, or (`memory`) of what its memory holds now. */
  share: number;
  of: "chat" | "memory";
  /** The provider's own counts, or the Agent's estimate. */
  basis: "measured" | "estimated";
  /** How many times, or how many things. */
  count: number;
  /** For `cold`: how many came after a break, and after the model was changed. */
  breaks?: number;
  switches?: number;
  /** For `repeats` and `failed_steps`: the step it happened with most, as the run names it. */
  step?: string;
  /** What it cost, when it is money already spent. An estimate from the price table. */
  usd?: number;
  fix?: WasteFix;
}

export interface WasteReport {
  /** Tokens the chat's own runs used, in and out. */
  tokens: number;
  calls: number;
  found: Waste[];
}

interface Call { run: Run; step: Step; use: Usage; model: string; start: number; end: number; tools: Step[] }

const total = (u: Usage) => u.inputTokens + u.outputTokens;
/** An outside agent (Claude Code, Codex) keeps its own memory: Mini neither fills it nor can shorten it. */
const outside = (r: Run) => r.provider?.startsWith("acp_") === true;

/** The runs of the open thread, in order, with a stable reading of each call and the tools it asked for. */
function callsOf(runs: readonly Run[]): Call[] {
  const out: Call[] = [];
  for (const run of runs) {
    if (outside(run)) continue;
    let last: Call | undefined;
    for (const step of run.steps) {
      if (step.kind === "model") {
        last = undefined;
        if (!step.tokens || total(step.tokens) <= 0) continue;
        last = { run, step, use: step.tokens, model: step.action ?? run.model ?? "", start: step.startedAt, end: step.endedAt ?? step.startedAt, tools: [] };
        out.push(last);
      } else if (step.kind === "tool" && last) last.tools.push(step);
    }
  }
  return out;
}

/** The same input reads the same whatever order its fields came in. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => `${JSON.stringify(k)}:${stable(x)}`).join(",")}}`;
  return JSON.stringify(v) ?? "";
}

/** Where a long result is kept: each call has its own, so two reads of the same thing differ only here. */
const OUT_REF = /\bout:[A-Za-z0-9_.-]+:[A-Za-z0-9_.-]+/g;

/** The most frequent name, for "mostly Read page". */
function most(names: readonly string[]): string | undefined {
  const n = new Map<string, number>();
  for (const x of names) n.set(x, (n.get(x) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0];
}

export interface WasteInput {
  conv: Pick<Conversation, "history" | "context">;
  /** The runs shown in the chat, oldest first. */
  runs: readonly Run[];
  prices?: PriceTable;
  /** The chat's effort can still be lowered. */
  canLowerEffort?: boolean;
}

export function sessionWaste({ conv, runs, prices = {}, canLowerEffort = false }: WasteInput): WasteReport | undefined {
  const real = runs.filter((r) => !r.dryRun);
  const calls = callsOf(real);
  const used = real.reduce((n, r) => n + total(r.tokens), 0);
  if (used < WASTE.floorTokens) return undefined;
  const found: Waste[] = [];
  const ofChat = (tokens: number) => ({ share: Math.min(1, tokens / used), of: "chat" as const });
  const cost = (list: readonly { model: string; use: Usage }[]) => list.reduce((n, x) => n + usageCost(x.model, x.use, prices).usd, 0);

  // ---- the same thing read again: same tool, same input, same result, all of it still in the memory
  const pieces = piecesOf(conv.history);
  const titles = new Map(real.flatMap((r) => r.steps.flatMap((s) => (s.toolUseId ? [[s.toolUseId, s] as const] : []))));
  const groups = new Map<string, typeof pieces>();
  for (const p of pieces) {
    if (!p.tool || p.picture || titles.get(p.id)?.simulated) continue;
    const key = `${p.tool}\u0000${stable(p.input)}\u0000${p.text.replace(OUT_REF, "out:")}`;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  const copies = [...groups.values()].filter((g) => g.length > 1 && g[0].tokens >= MIN_PIECE_TOKENS);
  // The newest copy stays: it is the one the work is using.
  const extra = copies.flatMap((g) => g.slice(0, -1));
  const again = extra.reduce((n, p) => n + p.tokens, 0);
  const held = conv.context?.used ?? 0;
  const ofMemory = (tokens: number) => (held > 0 ? { share: Math.min(1, tokens / held), of: "memory" as const } : ofChat(tokens));
  const repeated = new Set(extra.map((p) => p.id));
  if (again >= WASTE.repeatTokens) {
    const ids = extra.filter((p) => p.old).map((p) => p.id);
    const step = most(extra.flatMap((p) => titles.get(p.id)?.title ?? []));
    found.push({ kind: "repeats", tokens: again, ...ofMemory(again), basis: "estimated", count: extra.length, ...(step ? { step } : {}), ...(ids.length ? { fix: { kind: "shorten", ids } } : {}) });
  }

  // ---- old results that go out again with every message
  const old = pieces.filter((p) => p.old && !repeated.has(p.id) && p.tokens >= WASTE.oldTokens);
  const carried = old.reduce((n, p) => n + p.tokens, 0);
  if (carried >= WASTE.oldTotal || (held > 0 && carried >= WASTE.oldTokens * 2 && carried / held >= WASTE.oldShare)) {
    found.push({ kind: "old_results", tokens: carried, ...ofMemory(carried), basis: "estimated", count: old.length, fix: { kind: "shorten", ids: old.map((p) => p.id) } });
  }

  // ---- the provider had the chat ready to reuse, and read it all again at full price
  const cold: { tokens: number; usd: number; why: "break" | "switch" | "other" }[] = [];
  let reuses = false;
  calls.forEach((c, i) => {
    const p = calls[i - 1];
    const kept = c.use.cachedInputTokens ?? 0;
    if (p && reuses) {
      // A shorter call after a summary has less to reuse: only what both calls could share counts.
      const could = Math.min(p.use.inputTokens, c.use.inputTokens);
      const lost = could - kept;
      if (lost >= WASTE.coldTokens && kept < could * WASTE.coldKept && c.use.inputTokens >= p.use.inputTokens * 0.8) {
        const usd = usageCost(c.model, { inputTokens: lost, outputTokens: 0 }, prices).usd - usageCost(c.model, { inputTokens: lost, cachedInputTokens: lost, outputTokens: 0 }, prices).usd;
        cold.push({ tokens: lost, usd, why: p.model !== c.model ? "switch" : c.start - p.end >= WASTE.breakMs ? "break" : "other" });
      }
    }
    if (kept > 0 || (c.use.cacheWriteInputTokens ?? 0) > 0) reuses = true;
  });
  // One drop with no break and no other model is most likely a summary or a shortened result, which was worth it.
  if (cold.filter((x) => x.why === "other").length === 1) cold.splice(cold.findIndex((x) => x.why === "other"), 1);
  if (cold.length) {
    const tokens = cold.reduce((n, x) => n + x.tokens, 0);
    found.push({
      kind: "cold", tokens, ...ofChat(tokens), basis: "measured", count: cold.length, usd: cold.reduce((n, x) => n + x.usd, 0),
      breaks: cold.filter((x) => x.why === "break").length, switches: cold.filter((x) => x.why === "switch").length,
      ...(held >= WASTE.longTokens && compactable(conv.history) ? { fix: { kind: "summarize" } } : {}),
    });
  }

  // ---- answers that failed, and steps that only failed
  const lost = real.filter((r) => r.status === "error" && total(r.tokens) > 0);
  const lostTokens = lost.reduce((n, r) => n + total(r.tokens), 0);
  if (lostTokens >= WASTE.failedTokens) {
    const usd = lost.reduce((n, r) => n + (r.cost?.usd ?? usageCost(r.model, r.tokens, prices).usd), 0);
    found.push({ kind: "failed_answers", tokens: lostTokens, ...ofChat(lostTokens), basis: "measured", count: lost.length, usd, fix: { kind: "run", runId: lost[lost.length - 1].id } });
  }
  const failing = calls.filter((c) => c.run.status !== "error" && c.tools.length > 0 && c.tools.every((s) => s.status === "error"));
  const failingTokens = failing.reduce((n, c) => n + total(c.use), 0);
  if (failing.length >= WASTE.failedTurns && failingTokens >= WASTE.failedTokens) {
    const step = most(failing.flatMap((c) => c.tools.map((s) => s.title)));
    found.push({ kind: "failed_steps", tokens: failingTokens, ...ofChat(failingTokens), basis: "measured", count: failing.length, usd: cost(failing), ...(step ? { step } : {}), fix: { kind: "run", runId: failing[failing.length - 1].run.id } });
  }

  // ---- a conversation that has grown long: its words, not its results (those are above)
  const talk = conv.context?.breakdown?.history ?? 0;
  if (talk >= WASTE.longTokens && held > 0 && talk / held >= WASTE.longShare && compactable(conv.history)) {
    found.push({ kind: "long_chat", tokens: talk, share: Math.min(1, talk / held), of: "memory", basis: "estimated", count: real.length, fix: { kind: "summarize" } });
  }

  // ---- more thinking than answering
  const thought = calls.filter((c) => (c.use.reasoningTokens ?? 0) > 0);
  const thinking = thought.reduce((n, c) => n + (c.use.reasoningTokens ?? 0), 0);
  const written = thought.reduce((n, c) => n + c.use.outputTokens, 0);
  if (canLowerEffort && thought.length >= WASTE.thinkingCalls && thinking >= WASTE.thinkingTokens && thinking / written >= WASTE.thinkingShare) {
    found.push({ kind: "thinking", tokens: thinking, share: Math.min(1, thinking / written), of: "chat", basis: "measured", count: thought.length, usd: thought.reduce((n, c) => n + usageCost(c.model, { inputTokens: 0, outputTokens: c.use.reasoningTokens ?? 0 }, prices).usd, 0), fix: { kind: "effort" } });
  }

  // What can be fixed now comes first, then the largest.
  found.sort((a, b) => Number(!!b.fix) - Number(!!a.fix) || b.tokens - a.tokens);
  return { tokens: used, calls: calls.length, found };
}
