// Living seams, the session store: the seam log for this window, in memory only. Nothing here is saved or sent anywhere,
// and a reload starts empty. With the lab switch (`labs.seams`, state/labs.ts) off nothing is recorded, and turning it off
// forgets what was there. The pure model is seams.ts; the drawn seam between panes (frame/SeamMark.tsx) reads `seamPairsNow`.
//
// Recorded today: an intent the shell delivered from one app to another (frame/IntentChooser.tsx), kind "share", which
// covers an app's `intent.send` and a Lasso shortcut that sends one. Pastes and drag-and-drop inside app frames are not
// visible to the shell (the browser handles them inside the iframes): apps report them with `seam.crossed`
// (`mini.seam.crossed`), recorded by seamsCrossed.ts. A Browser tab dropped onto another Browser pane is handled in
// frame/Panes.tsx; `tabDropSeam` is what that drop records. What the Agent itself changes in or reads from another pane's app
// (an action it called), and what it read in one pane's app and then changed in another's, are recorded by seamsAgent.ts.
import { computed, signal } from "@preact/signals";
import type { BrowserTabDrag } from "@mini/types";
import { labSeams } from "./labs";
import type { SeamPlace } from "@mini/types/seam";
import { addSeam, contentOfIntent, makeSeam, seamPairs, SEAM_CAP, type Seam, type SeamApproval, type SeamContent, type SeamEnd, type SeamKind } from "./seams";

/** This window's seam log, oldest first, at most SEAM_CAP entries. */
export const seamLog = signal<readonly Seam[]>([]);
/** The log folded into one row per pair of panes, latest first. */
export const seamPairsNow = computed(() => seamPairs(seamLog.value));
/** Everything that crossed between panes in this window this session, past the log's cap too; back to 0 on Clear seams. */
export const seamTotal = signal(0);

/** Record one crossing. False (and nothing kept) with the lab off or when the parts do not make a crossing. */
export function recordSeam(input: { from: SeamEnd; to: SeamEnd; kind: SeamKind; content: SeamContent; place?: SeamPlace; landing?: string; source?: string; action?: string; approval?: SeamApproval; readAction?: string; cable?: string }, at: number = Date.now()): boolean {
  if (!labSeams.peek()) return false;
  const s = makeSeam(input, at);
  if (!s) return false;
  seamLog.value = addSeam(seamLog.peek(), s, SEAM_CAP);
  seamTotal.value = seamTotal.peek() + 1;
  return true;
}

/**
 * Record an intent the shell delivered: `from` sent it, the handler's app took it. `place` (round sixty-two) is where in the
 * sending app it was made, the app's own view params (`mini.seam.place`, ids only, checked again by `makeSeam`): from a Lasso
 * send, the selection's place; from an app's own `intent.send`, the place the SDK read at the send. It is kept only when the
 * sending pane is known, since only that pane is ever handed it back, on the person's "Go to where it came from".
 */
export function recordIntentSeam(from: SeamEnd, toApp: string, intent: string, data: Record<string, unknown>, at?: number, place?: SeamPlace): boolean {
  if (!labSeams.peek()) return false;
  return recordSeam({ from, to: { app: toApp }, kind: "share", content: contentOfIntent(intent, data), ...(place && from.item ? { place } : {}) }, at);
}

/**
 * The crossing a Browser tab dropped onto another pane makes, or null when it lands in a new pane or window (no seam yet)
 * or back where it came from. `targetInstance` is the layout item it was dropped on.
 */
export function tabDropSeam(tab: BrowserTabDrag, targetInstance: string | undefined): { from: SeamEnd; to: SeamEnd; kind: "drop"; content: "link" } | null {
  if (!targetInstance || !tab.sourceInstance || targetInstance === tab.sourceInstance) return null;
  return { from: { app: tab.appId, item: tab.sourceInstance }, to: { app: tab.appId, item: targetInstance }, kind: "drop", content: "link" };
}

/**
 * Mark the crossing that landed at `landing` in pane `item` as taken back out (the person's Undo, answered ok by that pane's
 * app). True when one was marked.
 */
export function markSeamUndone(item: string, landing: string): boolean {
  const log = seamLog.peek();
  const i = log.findIndex((s) => s.to.item === item && s.landing === landing && !s.undone);
  const was = log[i];
  if (!was) return false;
  const next = log.slice();
  next[i] = { ...was, undone: true };
  seamLog.value = next;
  return true;
}

/**
 * Patch cables took its crossing `cable` back out (the person's Undo, from the seam's ledger or the cable's own list, or a
 * followed paragraph replacing what it carried last): that crossing is marked taken back out. True when one was marked.
 */
export function markCableUndone(cable: string): boolean {
  const log = seamLog.peek();
  const i = log.findIndex((s) => s.kind === "cable" && s.cable === cable && !s.undone);
  const was = log[i];
  if (!was) return false;
  const next = log.slice();
  next[i] = { ...was, undone: true };
  seamLog.value = next;
  return true;
}

/**
 * The pane `item` said that what it lifted under `source` changed there since (`seam.changed`). Marks every crossing that
 * carried it and is still where it landed (not undone). With the lab off, nothing. Returns how many were newly marked.
 */
export function markSourceChanged(item: string, source: string): number {
  if (!labSeams.peek()) return 0;
  const log = seamLog.peek();
  let n = 0;
  const next = log.map((s) => {
    if (s.from.item !== item || s.source !== source || s.undone || s.changed) return s;
    n++;
    return { ...s, changed: true as const };
  });
  if (n) seamLog.value = next;
  return n;
}

/** The person took the change into what landed at `landing` in pane `item`: that crossing is no longer marked changed. */
export function markChangeTaken(item: string, landing: string): boolean {
  const log = seamLog.peek();
  const i = log.findIndex((s) => s.to.item === item && s.landing === landing && s.changed);
  const was = log[i];
  if (!was) return false;
  const { changed: _c, ...rest } = was;
  const next = log.slice();
  next[i] = rest;
  seamLog.value = next;
  return true;
}

/** Forget the session's seams. */
export function clearSeams(): void {
  if (seamLog.peek().length) seamLog.value = [];
  seamTotal.value = 0;
}

// Turning the lab off forgets the log: off means nothing is kept.
labSeams.subscribe((on) => { if (!on) clearSeams(); });
