// The web, rewritten for you (Labs, `labsRewrite`): the rewrites open in Reader, one per tab, held in memory only. Nothing
// here is written to storage, and the article is never changed: closing the rewrite, leaving Reader or going to another page
// forgets it. A private tab is never rewritten, not even on this device. The logic is in core/rewrite.ts, the view in ui/Rewrite.tsx.
import { signal } from "@preact/signals";
import type { Article, Block } from "./core/reader";
import { settings, tabs } from "./state";
import type { Rewrite, RewriteAsk, RewriteCondenser } from "./core/rewrite";

export interface RewriteState {
  /** The article the rewrite is of (Reader's own copy); once Reader reads the page again, the rewrite is never shown over it. */
  article: Article;
  /** The rewrite is in front; false shows the original article, with a way back. */
  front: boolean;
  ask: RewriteAsk;
  status: "asking" | "working" | "ready";
  rewrite?: Rewrite;
  preparationFailed?: boolean;
  /** Dropped passages the person put back (`DroppedPassage.id`). */
  restored: string[];
  /** Which run is current, so a late answer for an older ask is ignored. */
  run: number;
}

export const rewrites = signal<Record<string, RewriteState>>({});
// Reopening the same article must not reuse a run id from an earlier session.
let runSequence = 0;
/** Why the person's model didn't answer last time, if it didn't: then only rewrites made on this device are offered. */
export const modelMissing = signal<string | null>(null);

/** The rewrite is allowed for this tab right now: the Labs setting is on and the tab itself (not a caller's say-so) is not private. */
const allowed = (tabId: string, isPrivate: boolean): boolean =>
  !isPrivate && settings.value.labsRewrite && !tabs.value.tabs.find((t) => t.id === tabId)?.private;

const patch = (tabId: string, p: Partial<RewriteState>) => {
  const cur = rewrites.value[tabId];
  if (cur) rewrites.value = { ...rewrites.value, [tabId]: { ...cur, ...p } };
};

/** The tab's rewrite, only while it is of this very article. */
export function rewriteFor(tabId: string, article: Article): RewriteState | undefined {
  const r = rewrites.value[tabId];
  return r && r.article === article ? r : undefined;
}

/** Open (or bring back to the front) the rewrite of this article. A private tab gets nothing. */
export function openRewrite(tabId: string, article: Article, isPrivate: boolean): boolean {
  if (isPrivate || tabs.value.tabs.find((t) => t.id === tabId)?.private) return false;
  const cur = rewriteFor(tabId, article);
  rewrites.value = { ...rewrites.value, [tabId]: cur ? { ...cur, front: true } : { article, front: true, ask: { mode: "shorter" }, status: "asking", restored: [], run: 0 } };
  return true;
}

export const showOriginal = (tabId: string) => patch(tabId, { front: false });
export const showRewrite = (tabId: string) => patch(tabId, { front: true });
export const setAsk = (tabId: string, ask: RewriteAsk) => patch(tabId, { ask });
/** Ask again: back to the form, keeping what was asked. */
export const askAgain = (tabId: string) => patch(tabId, { status: "asking", run: ++runSequence, preparationFailed: undefined });

/** Forget the tab's rewrite (closed, or the tab left Reader or the page). */
export function closeRewrite(tabId: string): void {
  if (!(tabId in rewrites.value)) return;
  const next = { ...rewrites.value };
  delete next[tabId];
  rewrites.value = next;
}

/** Put a dropped passage back, or drop it again. */
export function toggleRestored(tabId: string, id: string): void {
  const cur = rewrites.value[tabId];
  if (!cur) return;
  patch(tabId, { restored: cur.restored.includes(id) ? cur.restored.filter((x) => x !== id) : [...cur.restored, id] });
}

/**
 * Make the rewrite the tab asked for. Never for a private tab. The model is asked only when the ask isn't kept on this device
 * and a model hasn't already failed this session; if it fails, the rewrite is made on this device and `modelMissing` says why.
 */
export async function runRewrite(tabId: string, blocks: readonly Block[], condenser: RewriteCondenser | null, isPrivate: boolean): Promise<void> {
  const cur = rewrites.value[tabId];
  if (!cur || !allowed(tabId, isPrivate)) return;
  const run = ++runSequence;
  const ask: RewriteAsk = modelMissing.value ? { ...cur.ask, local: true } : cur.ask;
  patch(tabId, { status: "working", run, restored: [], rewrite: undefined, preparationFailed: undefined });
  const currentRun = () => {
    const now = rewrites.peek()[tabId];
    return now?.run === run && now.article === cur.article;
  };
  // Loading the rewrite code can yield while the user closes the review or switches it off.
  try {
    const { makeRewrite } = await import("./core/rewrite");
    if (!currentRun()) return;
    if (!allowed(tabId, isPrivate)) { closeRewrite(tabId); return; }
    const { rewrite, modelFailed } = await makeRewrite(blocks, ask, condenser);
    if (!currentRun()) return;
    // The tab may have gone private, or the setting been turned off, while the model was answering: then nothing is shown.
    if (!allowed(tabId, isPrivate)) { closeRewrite(tabId); return; }
    if (modelFailed) modelMissing.value = modelFailed;
    patch(tabId, { status: "ready", rewrite });
  } catch {
    if (!currentRun()) return;
    if (!allowed(tabId, isPrivate)) { closeRewrite(tabId); return; }
    // Normal model refusal is handled inside makeRewrite. An unexpected preparation error leaves the person's ask intact.
    patch(tabId, { status: "asking", preparationFailed: true });
  }
}

/** Test hook. */
export function resetRewritesForTest(): void {
  rewrites.value = {};
  modelMissing.value = null;
}
