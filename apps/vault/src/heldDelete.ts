// A deleted item stays in the vault for a few seconds more, so Undo can keep it. Mini never hands a saved password back to Vault, so
// an item that is really gone could not be put back: holding the delete is the only undo there is. Nothing is stored here: only
// which item waits, in memory. If this view is closed before the delete reaches Mini, the item is still in the vault.

export const HOLD_MS = 10_000;

export interface HeldDelete<T> {
  /** Delete `item` after a moment. One that waits already is deleted now. */
  hold(item: T): void;
  /** Keep it after all: the item that waited, or nothing when none does any more. */
  undo(): T | undefined;
  /** Delete the one that waits now. */
  now(): void;
  /** Do not count down while the person is on the line that offers Undo. The full time starts again after. */
  pause(on: boolean): void;
}

export function heldDelete<T>(run: (item: T) => void, changed: (item: T | undefined) => void, ms = HOLD_MS): HeldDelete<T> {
  let waiting: { item: T } | undefined, timer: ReturnType<typeof setTimeout> | undefined, paused = false;
  const take = () => { clearTimeout(timer); const item = waiting; waiting = undefined; paused = false; return item; };
  const now = () => { const was = take(); if (was) { changed(undefined); run(was.item); } };
  const start = () => { clearTimeout(timer); if (waiting && !paused) timer = setTimeout(now, ms); };
  return {
    now,
    hold(item) { const before = take(); waiting = { item }; start(); changed(item); if (before) run(before.item); },
    undo() { const was = take(); if (was) changed(undefined); return was?.item; },
    pause(on) { paused = on; start(); },
  };
}
