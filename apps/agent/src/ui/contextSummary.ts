/**
 * AGT-18 "What this run received": the sizes in the context review and the in-thread summary card ("This run will
 * receive 6 items · about 12.4k tokens"), worked out only from what the open review already holds. Nothing is read,
 * fetched or sent to build them.
 *
 * Token counts are the Agent's own estimate (`estimateTokens`, the one the context meter uses), so every figure shown to
 * the person says "about".
 */
import type { DraftItemState } from "../core/context-preview";
import type { ConsumedContext, ContextItem, ContextItemKind } from "../core/context-review";
import type { ContextReviewState } from "./uiState";

/** The review panel's element id, so the summary card can take the person to it. */
export const REVIEW_REGION_ID = "ag-context-review";

export interface ReviewRow { item: ContextItem; removed: boolean; state?: DraftItemState }

/** The rows the review shows: the re-checked items of a reopened draft, or the preview's items. */
export function reviewRows(r: ContextReviewState): ReviewRow[] {
  const removed = new Set(r.removed);
  return r.recheck
    ? r.recheck.items.map((x) => ({ item: x.item, state: x.state, removed: removed.has(x.item.id) }))
    : r.preview.items.map((item) => ({ item, removed: removed.has(item.id) }));
}

export interface RunSummary {
  /** Items in the review, kept or not. */
  total: number;
  /** Items the run will receive. */
  kept: number;
  /** Items the person took out. */
  removed: number;
  /** About how many tokens the kept items add; undefined when a kept item has no size (a review saved before sizes). */
  tokens?: number;
  bytes: number;
  /** Kept items by kind, in the order the review lists them. */
  kinds: { kind: ContextItemKind; count: number }[];
  /** Something changed since the review was saved, so it cannot launch until it is reviewed again. */
  stale: boolean;
}

const usable = (n: number | undefined) => typeof n === "number" && Number.isFinite(n) && n >= 0;

export function runSummary(r: ContextReviewState): RunSummary {
  const rows = reviewRows(r);
  const kept = rows.filter((x) => !x.removed);
  const kinds: RunSummary["kinds"] = [];
  for (const x of kept) {
    const k = kinds.find((y) => y.kind === x.item.kind);
    if (k) k.count++;
    else kinds.push({ kind: x.item.kind, count: 1 });
  }
  const sized = kept.every((x) => usable(x.item.tokens));
  return {
    total: rows.length,
    kept: kept.length,
    removed: rows.length - kept.length,
    ...(sized ? { tokens: kept.reduce((n, x) => n + (x.item.tokens ?? 0), 0) } : {}),
    bytes: kept.reduce((n, x) => n + Math.max(0, x.item.bytes || 0), 0),
    kinds,
    stale: !!r.recheck && !r.recheck.clean,
  };
}

/** A token count the way the vision writes it: 40, 9.1k, 12.4k, 130k. */
export function kTok(n: number): string {
  const t = Math.max(0, Math.round(n));
  if (t < 1000) return String(t);
  return t < 100_000 ? `${(t / 1000).toFixed(1).replace(/\.0$/, "")}k` : `${Math.round(t / 1000)}k`;
}

/** "about 9.1k tokens": always marked as an estimate. */
export function tokenText(n: number): string {
  const t = Math.max(0, Math.round(n));
  return `about ${kTok(t)} token${t === 1 ? "" : "s"}`;
}

export const TOKEN_NOTE = "Estimated the way the Agent's context meter estimates; the provider's own count may differ.";

const KIND_NOUN: Record<ContextItemKind, [string, string]> = {
  attachment: ["attachment", "attachments"],
  pinned: ["pinned item", "pinned items"],
  instruction: ["project instruction", "project instructions"],
  memory: ["memory note", "memory notes"],
  skill: ["skill", "skills"],
};

const items = (n: number) => `${n} item${n === 1 ? "" : "s"}`;

/** The card's headline: what the run will receive, and about how big it is. */
export function summaryHeadline(s: RunSummary): string {
  if (s.kept === 0) return "This run will receive nothing beyond your message";
  return `This run will receive ${items(s.kept)}${s.tokens === undefined ? "" : ` · ${tokenText(s.tokens)}`}`;
}

/** The card's second line: the kinds kept, and what was taken out. */
export function summaryDetail(s: RunSummary): string {
  const parts = s.kinds.map((k) => `${k.count} ${KIND_NOUN[k.kind][k.count === 1 ? 0 : 1]}`);
  if (s.removed > 0) parts.push(`${s.removed} removed, not sent`);
  return parts.join(" · ");
}

/** About how many tokens a run's recorded context came to; undefined when an entry has no size (an older record). */
export function sentTokens(consumed: Pick<ConsumedContext, "sent">): number | undefined {
  return consumed.sent.every((x) => usable(x.tokens)) ? consumed.sent.reduce((n, x) => n + (x.tokens ?? 0), 0) : undefined;
}
