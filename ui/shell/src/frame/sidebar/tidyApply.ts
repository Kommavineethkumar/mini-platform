// Tidy loose tabs (flow TAB-07): the review card's state and what its buttons do. "Tidy" opens a local proposal
// (state/tidyProposal.ts, no model call) as a card under the loose tray; "Group all" files the kept stacks into Browser tab
// groups through the Browser's own `browser.tabs.group.v1`, run as the person through the host like any palette action
// (tab ids, names and colours only; nothing leaves the device), and the toast's Undo takes every tab it moved out again,
// only while it is still in the stack Tidy put it in. "Ask the agent to tidy" is the old hand-off, kept as the second way.
import { signal } from "@preact/signals";
import { api } from "../../api/client";
import { announce } from "../../state/announce";
import { appById, failToast, openView, refreshRequests, reviewRequestId, toast } from "../../state/store";
import { tidyPrompt, type Pile, type SbEntry } from "../../state/sidebarModel";
import {
  groupInput, keptStacks, movedFrom, NO_EDITS, proposeTidy, tidiedWords, TIDY_GROUP_ACTION, undoBatches,
  type TidyEdits, type TidyMoved, type TidyProposal,
} from "../../state/tidyProposal";
import { kinTidyHint } from "./kinLoose";

const AGENT = "dev.mini.agent";

/** Hand the loose tabs to the Agent app to sort into piles (the review card's second way, and Tidy before TAB-07). */
export function tidyLoose(loose: readonly SbEntry[], piles: readonly Pile[]) {
  if (!appById.value.get(AGENT)?.enabled) { toast("Install the Agent app to tidy tabs into groups.", { icon: "agent" }); return; }
  // Kin (lab): the sets of loose tabs that came from one another go with the prompt, by tab id, so they stay together.
  const prompt = [tidyPrompt(loose, piles), ...kinTidyHint(loose)].join("\n");
  openView({ appId: AGENT, viewId: "panel", params: { prompt, send: true, source: "sidebar" } });
}

/** How long the toast's Undo stays up. */
export const TIDY_UNDO_MS = 10_000;

export interface TidyReviewState {
  proposal: TidyProposal;
  edits: TidyEdits;
  /** The loose tabs and piles it was made from, for the agent hand-off. */
  loose: readonly SbEntry[];
  piles: readonly Pile[];
  /** Names of the Browser stacks that exist now: a kept stack of the same name adds to it. */
  existing: readonly string[];
  /** "Group all" was pressed and the Browser has not answered yet. */
  busy: boolean;
}

/** The open review card, or null. One at a time, in whichever sidebar layout pressed Tidy. */
export const tidyReview = signal<TidyReviewState | null>(null);

/** Tidy: propose stacks for the loose tabs and open the review card. Nothing moves until "Group all". */
export function openTidy(loose: readonly SbEntry[], piles: readonly Pile[]) {
  const existing = piles.filter((p) => p.id.startsWith("g:") && p.entries[0]?.kind === "tab").map((p) => p.title);
  const proposal = proposeTidy(loose);
  tidyReview.value = { proposal, edits: NO_EDITS, loose, piles, existing, busy: false };
  const n = proposal.stacks.length;
  announce(n ? `Tidy proposes ${n} ${n === 1 ? "group" : "groups"}. Review them before grouping.` : "No ungrouped tabs share a site or words in their titles.");
}

export function closeTidy() { tidyReview.value = null; }

export function editTidy(f: (e: TidyEdits) => TidyEdits) {
  const s = tidyReview.peek();
  if (s && !s.busy) tidyReview.value = { ...s, edits: f(s.edits) };
}

/** The card's second way: hand the same loose tabs to the Agent app, as Tidy did before. */
export function askAgentToTidy() {
  const s = tidyReview.peek();
  if (!s) return;
  closeTidy();
  tidyLoose(s.loose, s.piles);
}

const invoke = (input: Record<string, unknown>) => api.invoke({ action: TIDY_GROUP_ACTION, input });
/** The host's words for a call that did not run. */
const refusal = (r: Awaited<ReturnType<typeof invoke>>, fallback: string) => (r.status === "denied" && r.error?.message) || fallback;

/** The card takes presses again (the Browser said no, or could not be asked). */
function unbusy() {
  const s = tidyReview.peek();
  if (s) tidyReview.value = { ...s, busy: false };
}

/** "Group all": make the kept stacks. Resolves true when the Browser grouped them. */
export async function groupAll(): Promise<boolean> {
  const s = tidyReview.peek();
  if (!s || s.busy) return false;
  const kept = keptStacks(s.proposal, s.edits);
  if (!kept.length) return false;
  const input = groupInput(kept);
  tidyReview.value = { ...s, busy: true };
  let r: Awaited<ReturnType<typeof invoke>>;
  try { r = await invoke(input); } catch (e) {
    failToast(e);
    unbusy();
    return false;
  }
  if (r.status === "pending") {
    closeTidy();
    void refreshRequests().catch(() => {});
    toast("Tidy is waiting for approval.", { icon: "shield", private: true, action: "Review", onAction: () => { reviewRequestId.value = r.request; } });
    return false;
  }
  if (r.status !== "ok") {
    unbusy();
    toast(refusal(r, "The Browser could not group those tabs."), { icon: "warn" });
    return false;
  }
  closeTidy();
  const moved = movedFrom(kept, r.output);
  if (!moved.length) { toast("No tab was moved: they changed since Tidy looked.", { icon: "warn" }); return false; }
  const stacks = new Set(moved.map((m) => m.group.toLowerCase())).size;
  const words = tidiedWords(moved.length, stacks);
  announce(`${words}.`);
  toast(words, { action: "Undo", ttl: TIDY_UNDO_MS, icon: "layers", undo: true, onAction: () => { void undoTidy(moved); } });
  return true;
}

let undoing = false;

/** Undo: every tab Tidy moved goes back to loose, while it is still in the stack Tidy put it in. */
export async function undoTidy(moved: readonly TidyMoved[]): Promise<boolean> {
  if (undoing || !moved.length) return false;
  undoing = true;
  try {
    const listed = await invoke({});
    if (listed.status !== "ok") { toast(refusal(listed, "Tidy could not be undone."), { icon: "warn" }); return false; }
    const { ids, kept } = undoBatches(moved, listed.output);
    let back = 0;
    for (const batch of ids) {
      const r = await invoke({ ungroup: batch });
      if (r.status !== "ok") { toast(refusal(r, "Tidy could not be undone."), { icon: "warn" }); break; }
      back += batch.length;
    }
    const stay = kept ? ` ${kept} moved since ${kept === 1 ? "stays" : "stay"} where ${kept === 1 ? "it is" : "they are"}.` : "";
    const words = `Undone · ${back} ungrouped ${back === 1 ? "tab" : "tabs"} again.${stay}`;
    announce(words);
    toast(words, { icon: "check" });
    return back > 0;
  } catch (e) { failToast(e); return false; }
  finally { undoing = false; }
}
