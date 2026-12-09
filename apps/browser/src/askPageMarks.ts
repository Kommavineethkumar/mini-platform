// Labs, Ask from where it asked, round thirteen: the mark on the page's own button lasts as long as the request does, not as long
// as the card is drawn. The card (ui/Prompts.tsx) keeps what it found here; the outline is cleared when the request leaves the
// queue (answered, given up by the engine, the tab closed or navigated) or the switch goes off, even if the tab is in the background
// and its card was never drawn again. When the card comes back it measures the kept outline instead of looking again, since the
// gesture that named the button is long past. Nothing here answers a request.
import { effect, untracked } from "@preact/signals";
import { askWhereOn } from "./askWhere";
import { clearScript, type AskAnchor } from "./core/askAnchor";
import { prompts } from "./live";

type Run = (script: string) => Promise<unknown>;
export interface KeptMark { anchor: AskAnchor | null; run?: Run; clearEngine?: () => Promise<unknown> }

const kept = new Map<string, KeptMark>();
let watching = false;

const waiting = (requestId: string) => askWhereOn.peek() && prompts.peek().some((p) => p.requestId === requestId);

function sweep() {
  for (const [id, k] of [...kept]) {
    if (waiting(id)) continue;
    kept.delete(id);
    if (k.clearEngine) void k.clearEngine().catch(() => {});
    if (k.run) void k.run(clearScript(id)).catch(() => {});
  }
}

/**
 * The card found `anchor` (or nothing) for this request and outlined it through `run`, the tab's page script, or through the
 * engine's page layer (`clearEngine` takes that outline down).
 */
export function keepPageMark(requestId: string, anchor: AskAnchor | null, run?: Run, clearEngine?: () => Promise<unknown>): void {
  kept.set(requestId, { anchor, ...(run ? { run } : {}), ...(clearEngine ? { clearEngine } : {}) });
  if (!watching) {
    watching = true;
    effect(() => { void prompts.value; void askWhereOn.value; untracked(sweep); });
  } else sweep();
}

/** What an earlier card found for this request, while the request still waits. */
export const keptPageMark = (requestId: string): KeptMark | undefined => (waiting(requestId) ? kept.get(requestId) : undefined);

/** How many outlines are kept (tests). */
export const keptPageMarks = () => kept.size;
