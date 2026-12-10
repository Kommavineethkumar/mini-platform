// Look again (Labs, browse.html#look-again), "Show what it said before": the switch on the marks controls and what follows from it.
// With it on, the controls (in the diff panel, or a strip under the address bar when the panel is closed) say what the current
// mark's passage said when the person last looked (core/lookAgainBefore.ts). It is shown in Mini only: the page is never sent the
// old text and is not changed. For an added paragraph that rewrote a removed one, the removed paragraph has then been on screen,
// so it counts as seen, as its row in the panel would. The switch is for this Browser view and this session only.
import { signal } from "@preact/signals";
import { changeIds } from "./core/lookAgainSeen";
import { changeNotes, lookAgainOn, markChangesSeen } from "./lookAgain";

/** Whether the marks controls show what the current passage said before. Off to start. */
export const showBefore = signal(false);

export function toggleBefore(): void {
  showBefore.value = !showBefore.peek();
}

/**
 * The removed paragraph `removed` (an index into the tab's note entries) was shown as what the current passage said before: it
 * counts as seen. Only while the switch and the before text are on, for the note the tab still has.
 */
export function sawRewrote(tabId: string, at: number, removed: number): boolean {
  const n = changeNotes.peek()[tabId];
  if (!n || n.at !== at || n.seen || !showBefore.peek() || !lookAgainOn.peek() || n.entries[removed]?.kind !== "removed") return false;
  const id = changeIds(n.entries)[removed];
  return id ? markChangesSeen(tabId, [id]) : false;
}

/** Tests: the switch back off. */
export function resetBeforeForTests(): void { showBefore.value = false; }
