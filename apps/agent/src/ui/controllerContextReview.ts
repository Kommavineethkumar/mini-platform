// The composer's context review (Prompt 35): preview what a run will read, remove items, launch; drafts are saved per
// chat and re-checked against the current state when the chat is opened again. Nothing here refreshes or substitutes an
// item: a draft that no longer matches has to be reviewed again before it can launch.
import { draftKey, loadContextDraft, previewContext, recheckDraft, reviewFrom, saveContextDraft, type ContextDraft } from "../core/context-preview";
import type { ContextReview } from "../core/context-review";
import type { AgentPlatform, ContextAttachment, Conversation, Run, RunOptions } from "../core/types";
import type { ContextReviewState, UiState } from "./uiState";

export interface ContextReviewHost {
  readonly state: UiState;
  platform: AgentPlatform;
  set(patch: Partial<UiState>): void;
  runOptions(conversationId?: string): RunOptions;
  /** Send `text` with exactly `attachments` and the review; true once it is on its way. */
  sendReviewed(text: string, attachments: ContextAttachment[], review: ContextReview): Promise<boolean>;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const openId = (h: ContextReviewHost) => h.state.conv?.id;
const sameAttachment = (a: ContextAttachment, b: ContextAttachment) => JSON.stringify(a) === JSON.stringify(b);

function toDraft(r: ContextReviewState): ContextDraft {
  return { text: r.text, attachments: r.attachments, preview: r.preview, removed: r.removed, savedAt: Date.now() };
}

const persisted = new WeakMap<ContextReviewState, ContextDraft>();
const launching = new WeakSet<ContextReviewState>();
const refreshing = new WeakSet<ContextReviewState>();
const opening = new WeakMap<AgentPlatform, symbol>();

function persist(h: ContextReviewHost, r: ContextReviewState): Promise<void> {
  const draft = toDraft(r);
  persisted.set(r, draft);
  return saveContextDraft(h.platform, r.convId, draft);
}

async function build(h: ContextReviewHost, text: string, attachments: ContextAttachment[], conv: Conversation | undefined, removed: string[]): Promise<ContextReviewState> {
  const preview = await previewContext(h.platform, { text, attachments, conversation: conv, options: h.runOptions(conv?.id) });
  const ids = new Set(preview.items.map((x) => x.id));
  return { convId: conv?.id, text, attachments, preview, removed: removed.filter((id) => ids.has(id)) };
}

/** Open the review for what is in the composer now. */
export async function openReview(h: ContextReviewHost, text: string): Promise<void> {
  const conv = h.state.conv;
  const request = Symbol();
  opening.set(h.platform, request);
  let shown = h.state.contextReview;
  const current = () => opening.get(h.platform) === request && openId(h) === conv?.id && h.state.contextReview === shown;
  if (!text.trim()) { h.set({ contextReview: { convId: conv?.id, text, attachments: [], preview: { scope: {}, destination: {}, items: [], denied: [], createdAt: 0 }, removed: [], error: "Type a message first: what the run reads depends on it." } }); return; }
  try {
    const r = await build(h, text, [...h.state.attachments], conv, []);
    if (!current()) return;
    shown = r;
    h.set({ contextReview: r });
    await persist(h, r);
  } catch (e) {
    if (current()) h.set({ error: `Could not preview the run's context: ${errText(e)}` });
  }
}

/** Take an item out of the run, or put it back. */
export async function toggleItem(h: ContextReviewHost, id: string, expected?: ContextReviewState): Promise<void> {
  const r = h.state.contextReview;
  if (!r || (expected && expected !== r) || launching.has(r) || r.savedCheckFailed || !r.preview.items.some((x) => x.id === id)) return;
  const removed = r.removed.includes(id) ? r.removed.filter((x) => x !== id) : [...r.removed, id];
  const next = { ...r, removed };
  h.set({ contextReview: next });
  await persist(h, next).catch(() => undefined);
}

/** Review again against what a run would read now (the person accepts the changes by looking at them). */
export async function refreshReview(h: ContextReviewHost, expected?: ContextReviewState, live: () => boolean = () => true): Promise<void> {
  const r = h.state.contextReview;
  if (!live() || !r || (expected && expected !== r) || launching.has(r) || refreshing.has(r)) return;
  const conv = h.state.conv;
  if (conv?.id !== r.convId) return;
  refreshing.add(r);
  let shown = r;
  const current = () => live() && openId(h) === r.convId && h.state.contextReview === shown;
  try {
    if (r.savedCheckFailed) {
      // Recheck the saved revisions and exclusions, without accepting changes or writing a new draft.
      const saved = persisted.get(r);
      if (saved) await restoreReview(h, r.convId, saved, current);
      return;
    }
    const next = await build(h, r.text, r.attachments, conv, r.removed);
    if (!current()) return;
    shown = next;
    h.set({ contextReview: next });
    await persist(h, next);
  } catch (e) {
    if (!current()) return;
    const failed = { ...shown, error: `Could not preview the run's context: ${errText(e)}` };
    const draft = persisted.get(shown);
    if (draft) persisted.set(failed, draft);
    h.set({ contextReview: failed });
  } finally { refreshing.delete(r); }
}

/** Launch the reviewed message. A reopened draft that no longer matches must be reviewed again first. */
export async function launchReview(h: ContextReviewHost, onProblem: ContextReview["onProblem"] = "block", expected?: ContextReviewState): Promise<boolean> {
  const r = h.state.contextReview;
  if (!r || (expected && expected !== r) || r.error || !r.text.trim() || launching.has(r)) return false;
  if (r.recheck && !r.recheck.clean) { h.set({ contextReview: { ...r, notice: "Something changed since this review was saved. Review again before launching." } }); return false; }
  launching.add(r);
  const draft = persisted.get(r);
  try {
    const sent = await h.sendReviewed(r.text, r.attachments, reviewFrom(r.preview, r.removed, onProblem));
    if (!sent) return false;
    if (h.state.contextReview === r) h.set({ contextReview: undefined, attachments: h.state.attachments.filter((a) => !r.attachments.some((d) => sameAttachment(a, d))) });
    // An older Host or changed draft is left alone. Never fall back to an unconditional delete.
    if (draft) await h.platform.store.compareExchange?.(draftKey(r.convId), draft, undefined).catch(() => undefined);
    return true;
  } finally { launching.delete(r); }
}

/** Close the review and forget its draft. */
export async function discardReview(h: ContextReviewHost, expected?: ContextReviewState): Promise<void> {
  const r = h.state.contextReview;
  if (expected && expected !== r) return;
  // Discard only forgets the draft; it cannot stop a launch already being checked.
  if (r && launching.has(r)) return;
  opening.delete(h.platform);
  h.set({ contextReview: undefined });
  const draft = r && persisted.get(r);
  // Another view may have saved a replacement under this chat's key.
  if (r && draft) await h.platform.store.compareExchange?.(draftKey(r.convId), draft, undefined).catch(() => undefined);
}

/**
 * A chat was opened: its saved draft comes back, re-checked against what a run would read now. Nothing is written.
 * `saved` is the draft when the caller has already read and checked it (the controller does, so a chat without one never
 * loads this module); `live` says whether the opening this belongs to is still the one on screen.
 */
export async function restoreReview(h: ContextReviewHost, convId: string | undefined, saved?: ContextDraft, live: () => boolean = () => true): Promise<void> {
  if (h.state.contextReview?.convId !== convId) h.set({ contextReview: undefined });
  const displayed = h.state.contextReview;
  const reviewRequest = opening.get(h.platform);
  const draft = saved ?? await loadContextDraft(h.platform, convId).catch(() => undefined);
  const gone = () => !live() || openId(h) !== convId || h.state.contextReview !== displayed || opening.get(h.platform) !== reviewRequest;
  if (!draft || gone()) return;
  const conv = h.state.conv?.id === convId ? h.state.conv : undefined;
  try {
    const fresh = await previewContext(h.platform, { text: draft.text, attachments: draft.attachments, conversation: conv, options: h.runOptions(convId) });
    if (gone()) return;
    const restored = { convId, text: draft.text, attachments: draft.attachments, preview: draft.preview, removed: draft.removed, recheck: recheckDraft(draft, fresh) };
    persisted.set(restored, draft);
    h.set({ contextReview: restored });
  } catch (e) {
    // A check that failed for a chat since left says nothing about the one now shown.
    if (gone()) return;
    const failed = { convId, text: draft.text, attachments: draft.attachments, preview: draft.preview, removed: draft.removed, savedCheckFailed: true, error: `Could not check the saved review: ${errText(e)}` };
    persisted.set(failed, draft);
    h.set({ contextReview: failed });
  }
}

/** A run that a review blocked: open a review of the same message and attachments, marked against what changed. */
export async function reviewRunAgain(h: ContextReviewHost, run: Run): Promise<void> {
  const conv = h.state.conv;
  if (!conv || run.conversationId !== conv.id) return;
  const request = Symbol();
  opening.set(h.platform, request);
  let displayed = h.state.contextReview;
  const current = () => opening.get(h.platform) === request && openId(h) === conv.id && h.state.contextReview === displayed;
  // Tie recovery to the run's place in the transcript, not to wall-clock timestamps that other turns can share.
  const at = conv.items.findIndex((item) => item.kind === "run" && item.runId === run.id);
  const user = at > 0 ? conv.items.slice(0, at).reverse().find((item) => item.kind !== "note") : undefined;
  const text = user?.kind === "user" ? user.text : run.prompt;
  // The chat keeps only a summary of a message's attachments, so they are not re-attached from it: the composer's chips
  // are what this review offers, and the person is told when the blocked message had some.
  const hadAttachments = user?.kind === "user" && !!user.attachments?.length;
  try {
    const r = await build(h, text, [...h.state.attachments], conv, []);
    const problems = run.consumedContext?.blocked?.problems ?? [];
    if (!current()) return;
    const why = problems.length ? `The last launch was blocked: ${problems.map((p) => `${p.label ?? (p.id === "*" ? "the run" : p.id)} (${p.reason.replace("_", " ")})`).join(", ")}. Check the items below and launch again.` : "";
    const notice = [why, hadAttachments ? "Its attachments are not kept in full: attach them again before launching if the run needs them." : ""].filter(Boolean).join(" ") || undefined;
    const next: ContextReviewState = { ...r, notice };
    displayed = next;
    h.set({ contextReview: next });
    await persist(h, next);
  } catch (e) {
    if (current()) h.set({ error: `Could not preview the run's context: ${errText(e)}` });
  }
}
