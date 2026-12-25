// A personal board is one value in this device's storage, and more than this window writes it: an action of another app, the Agent,
// a second window. The host says so (`storage.changed`), for this view's own saves too. The view holds what it saved itself, so
// those are taken off the count: the board is read again only when somebody else wrote it.
import { useEffect, useRef } from "preact/hooks";
import { mini } from "@mini/sdk";
import { personalKey } from "./personal";

const APP = "dev.mini.teamboard";
/** Changes this close together are one read, and a steady stream of them does not put it off for longer than the other. */
const GATHER_MS = 150, MAX_GATHER_MS = 1_000;

const listeners = new Map<string, Set<() => void>>();

/** This view saved the board of `workspace` (viewStore.ts). */
export function savedHere(workspace: string): void {
  for (const told of listeners.get(workspace) ?? []) told();
}

/** Calls `refresh` once per burst of saves of this personal board that were not this view's own. Returns the stop function. */
export function onSavedElsewhere(workspace: string, refresh: () => void): () => void {
  const key = personalKey(workspace);
  let heard = 0, own = 0, began = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const settle = () => {
    const others = heard > own;
    heard = 0; own = 0; began = 0; timer = undefined;
    // A parked view reads the board when it is shown again.
    if (others && mini.visible !== false) refresh();
  };
  const arm = () => {
    const now = Date.now();
    began ||= now;
    clearTimeout(timer);
    timer = setTimeout(settle, Math.max(0, Math.min(GATHER_MS, began + MAX_GATHER_MS - now)));
  };
  const saved = () => { own++; arm(); };
  const mine = listeners.get(workspace) ?? new Set();
  listeners.set(workspace, mine.add(saved));
  const offs = [
    mini.on("storage.changed", (e) => { if (e.appId === APP && e.workspace === workspace && e.key === key) { heard++; arm(); } }),
    // Some were missed: one of them may have been this board.
    mini.on("events.lagged", () => { heard = Number.POSITIVE_INFINITY; arm(); }),
  ];
  return () => { clearTimeout(timer); mine.delete(saved); if (!mine.size && listeners.get(workspace) === mine) listeners.delete(workspace); for (const off of offs) off(); };
}

/** {@link onSavedElsewhere} while a view of a personal board is open. */
export function useSavedElsewhere(enabled: boolean, workspace: string, refresh: () => void): void {
  const now = useRef(refresh);
  now.current = refresh;
  useEffect(() => (enabled ? onSavedElsewhere(workspace, () => now.current()) : undefined), [enabled, workspace]);
}
