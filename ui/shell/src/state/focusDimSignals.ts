// Focus dims the world's shared state as plain signals (labs.focusdim; state/focusDim.ts), with no store imports, so the store,
// the toast stack, the inbox and the panes can read it without an import cycle.
import { signal } from "@preact/signals";

/** A focus block is running now. */
export const focusDimActive = signal(false);
/** Requests that arrived during the block: still pending and unanswered, shown only as the band chip's soft dot (never a toast or
 *  the island's banner) until the block ends. */
export const focusHeldRequests = signal<ReadonlySet<string>>(new Set());
/** The pane kept lit, and the panes dimmed, while a block runs (empty when none). */
export const focusLit = signal<string | null>(null);
export const focusDimmed = signal<ReadonlySet<string>>(new Set());

/** Two held sets as one (Quiet hour's and the block's), without copying when either is empty. */
export function unionHeld(a: ReadonlySet<string>, b: ReadonlySet<string>): ReadonlySet<string> {
  if (!b.size) return a;
  if (!a.size) return b;
  return new Set([...a, ...b]);
}

/** The block keeps one pane lit and dims everything else, the sidebar and the other panes alike. */
export const focusOnePane = signal(false);

/** Whether pane or frame `id` wears the scrim now. */
export function paneDimmed(id: string, dimmed: ReadonlySet<string>, lit: string | null, onePane: boolean, active: boolean): boolean {
  if (!active) return false;
  if (dimmed.has(id)) return true;
  return onePane && !!lit && id !== lit;
}
