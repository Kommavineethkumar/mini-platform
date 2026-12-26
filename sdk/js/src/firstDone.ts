// Say that the person finished their first real thing in this app, so that Mini may offer what it can lead to (@mini/types/firstDone).
// Mini decides whether anything shows; the app says it only once the person has paused, never while they type, and takes it back
// when it is no longer so.
//
//   const first = useRef(crossing()).current;
//   const done = first(workspace, !!list, trips.length > 0);          // it was not so when the app was opened, and is now
//   useEffect(() => tellFirstDone(done ? { what: "trip.dates", id, day } : null));
import { FIRST_DONE, type FirstDone, type FirstDoneMessage } from "@mini/types/firstDone";

export type { FirstDone, FirstThing } from "@mini/types/firstDone";

/** A pause after the last key or press. */
export const PAUSE_MS = 4_000;
/** With the keyboard still in something written, a thought is not a pause. */
export const WRITING_PAUSE_MS = 15_000;
/** It is said again after these: the first time may have come while a message was up, or too soon after Mini started. */
const AGAIN_MS = [PAUSE_MS, WRITING_PAUSE_MS, 40_000];
/** While something of the app's own is up, it is looked at this often whether that has gone. */
const LOOK_MS = 1_500;
/** After this long it is old news. */
export const FRESH_MS = 20 * 60_000;

export interface FirstDoneWatch { set(done: FirstDone | null): void; stop(): void }

type Post = (msg: { type: typeof FIRST_DONE } & FirstDoneMessage) => void;
const toShell: Post = (msg) => { try { if (window.parent !== window) window.parent.postMessage({ mini: 1, ...msg }, "*"); } catch { /* the shell is gone */ } };

const writing = (): boolean => {
  const a = document.activeElement as HTMLElement | null;
  if (!a) return false;
  if (a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement) return a.value !== "" && !["checkbox", "radio", "button", "submit"].includes(a.type);
  return a.isContentEditable === true && !!a.textContent?.trim();
};
/** A dialog, or a message of the app's own with its Undo: one thing at a time. */
const taken = (): boolean => !!document.querySelector('[aria-modal="true"], dialog[open], .mini-toast, [role="group"][aria-label^="Undo"]');

export function watchFirstDone(post: Post = toShell): FirstDoneWatch {
  let done: FirstDone | null = null, key = "", said = false, since = 0, touched = 0;
  let timers: ReturnType<typeof setTimeout>[] = [];
  const clear = () => { for (const t of timers) clearTimeout(t); timers = []; };
  const say = () => {
    if (!done || document.hidden || (writing() && Date.now() - touched < WRITING_PAUSE_MS)) return;
    if (taken()) { clear(); if (Date.now() - since < FRESH_MS) timers = [setTimeout(say, LOOK_MS)]; return; }
    said = true;
    post({ type: FIRST_DONE, ...done });
  };
  const arm = () => { clear(); if (done && Date.now() - since < FRESH_MS) timers = AGAIN_MS.map((ms) => setTimeout(say, ms)); };
  const touch = () => { touched = Date.now(); if (done) arm(); };
  window.addEventListener("keydown", touch, true);
  window.addEventListener("pointerdown", touch, true);
  return {
    set(next) {
      const k = next ? JSON.stringify(next) : "";
      if (k === key) return;
      if (done && said && (!next || next.what !== done.what)) post({ type: FIRST_DONE, what: done.what, gone: true });
      if (next && next.what !== done?.what) { since = Date.now(); said = false; }
      done = next;
      key = k;
      arm();
    },
    stop() {
      clear();
      done = null;
      window.removeEventListener("keydown", touch, true);
      window.removeEventListener("pointerdown", touch, true);
    },
  };
}

let one: FirstDoneWatch | null = null;
/** The one thing this page tells, or null when there is none (any more). Cheap to call on every render: only a change counts. */
export function tellFirstDone(done: FirstDone | null): void {
  if (!done && !one) return;
  one ??= watchFirstDone();
  one.set(done);
}

/**
 * Whether something is so now that was not when it was first looked at here: the person did it since. `place` is where it was looked
 * at (a workspace, a note); another one starts over. While it is not `ready` the last answer stands.
 */
export function crossing(): (place: unknown, ready: boolean, so: boolean) => boolean {
  let at: unknown, was: boolean | null = null, answer = false;
  return (place, ready, so) => {
    if (place !== at) { at = place; was = null; answer = false; }
    if (!ready) return answer;
    was ??= so;
    answer = so && !was;
    return answer;
  };
}
