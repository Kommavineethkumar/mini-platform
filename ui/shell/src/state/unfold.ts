// Unfold (lab `labs.unfold`): Mini's opening. index.html plays it before the first frame, from a copy of the switch kept in
// localStorage (`mini.unfold`), because the switch itself is a core setting and the host has not answered by then. This
// keeps the copy in step with the switch, and plays the opening at once when the person turns the switch on, so Labs
// shows what it does without a restart. The motion is frame/unfold.css; docs/design/unfold.md says why it moves as it does.
import { effect } from "@preact/signals";
import { labUnfold, labsKnown } from "./labSignals";

/** The localStorage key index.html reads before the first frame: "1" while the switch is on. */
export const UNFOLD_KEY = "mini.unfold";

type Storage = Pick<globalThis.Storage, "getItem" | "setItem" | "removeItem">;

/** Write the switch where index.html can read it before the host answers. */
export function mirrorUnfold(on: boolean, store: Storage | undefined): void {
  if (!store) return;
  try {
    if (on) store.setItem(UNFOLD_KEY, "1");
    else store.removeItem(UNFOLD_KEY);
  } catch { /* private mode or full storage: the opening just does not play */ }
}

/** index.html's player (`window.__MINI_UNFOLD__`), when the page has one. */
function player(): (() => boolean) | undefined {
  const p = (globalThis as { __MINI_UNFOLD__?: unknown }).__MINI_UNFOLD__;
  return typeof p === "function" ? (p as () => boolean) : undefined;
}

/** Play the opening now (a preview). False when it cannot: no player, motion off, or one is already playing. */
export function playUnfold(): boolean {
  try { return player()?.() === true; } catch { return false; }
}

function localStore(): Storage | undefined {
  try { return typeof localStorage === "undefined" ? undefined : localStorage; } catch { return undefined; }
}

let started = false;
/**
 * Follow the switch in the main window: copy it for the next launch, and play the opening when it is turned on here. The
 * first read of the switches only copies it (the launch already played, or not, from the copy). Idempotent.
 */
export function startUnfold(store: Storage | undefined = localStore(), play: () => boolean = playUnfold): () => void {
  if (started) return () => {};
  started = true;
  let last: boolean | undefined;
  const stop = effect(() => {
    if (!labsKnown.value) return;
    const on = labUnfold.value;
    mirrorUnfold(on, store);
    if (last === false && on) play();
    last = on;
  });
  return () => { stop(); started = false; };
}
