// Load progress arrives from the host many times a second. Each write replaces the `pages` signal, so every
// subscriber (shell, tab strip, sidebar publisher) runs again. This gate keeps progress cosmetic and cheap:
//  - quantised: a value is only worth writing when it moved by at least PROGRESS_STEP, or reaches 1;
//  - throttled per tab to one write per animation frame (leading edge now, the latest pending value on the next frame).
import { batch } from "@preact/signals";

export const PROGRESS_STEP = 0.05;

/** True when `next` is far enough from what is shown (`prev`) to be worth a write. */
export function progressWorthWriting(prev: number | undefined, next: number): boolean {
  if (prev === undefined) return true;
  if (prev >= 1) return false; // A late progress tick cannot undo completion before the next load resets it.
  if (next >= 1) return true;
  return Math.abs(next - prev) >= PROGRESS_STEP;
}

type Schedule = (fn: () => void) => void;

const nextFrame: Schedule = (fn) => {
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => fn());
  else setTimeout(fn, 16);
};

export interface ProgressGate {
  /** Offer a progress value for `key`; `shown` is the value currently written. */
  offer(key: string, value: number, shown: number | undefined): void;
  /** Forget anything pending or held for `key` (a load started, ended, or the tab closed). */
  cancel(key: string): void;
}

export function createProgressGate(write: (key: string, value: number) => void, schedule: Schedule = nextFrame): ProgressGate {
  /** Keys written during the current frame: further values wait for the next one. */
  const held = new Set<string>();
  const pending = new Map<string, number>();
  let armed = false;

  const arm = () => { if (!armed) { armed = true; schedule(tick); } };
  const tick = () => {
    armed = false;
    held.clear();
    if (pending.size === 0) return;
    const due = [...pending];
    pending.clear();
    batch(() => { for (const [key, value] of due) { held.add(key); write(key, value); } });
    arm();
  };

  return {
    offer(key, value, shown) {
      if (!progressWorthWriting(pending.get(key) ?? shown, value)) return;
      if (held.has(key)) { pending.set(key, value); return; }
      held.add(key);
      write(key, value);
      arm();
    },
    cancel(key) { held.delete(key); pending.delete(key); },
  };
}
