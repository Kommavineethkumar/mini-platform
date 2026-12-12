// Gravity, with Pins as places (labs, core setting `labs.gravity`; design hub sidebar.html#places, "Open app & split panes":
// "A pin opens in the focused pane, or in the pane that already shows its page"). While the lab is on, the Editor tells the shell
// which pinned file this pane shows: its sidebar row id only, or null when the pane shows nothing pinned. The shell keeps it in
// memory per pane (ui/shell/src/state/gravityPlacePane.ts) so that going back to that place, on the person's press, opens it in
// this pane rather than replacing what another Editor pane shows. Nothing else is told: no words, no spot, no position.
// The switch is a core setting the Editor cannot read: the shell says `labs.gravity {on}` (ui/shell/src/frame/gravityBrowser.ts).
import { useEffect, useRef } from "preact/hooks";

/** The message posted (ui/shell/src/state/gravityPlacePaneMsg.ts `GRAVITY_PLACE`). */
export const GRAVITY_PLACE = "gravity.place";

/** What the shell said of Gravity: on or off, and a way to hear it change. */
export interface GravityWord { readonly on: boolean; subscribe(fn: (on: boolean) => void): () => void }

type Post = (msg: { type: string; row: string | null }) => void;
const postToShell: Post = (msg) => { try { window.parent?.postMessage({ mini: 1, ...msg }, "*"); } catch { /* the shell is gone */ } };

/** Tells the shell only when the pinned file shown changed (it starts out knowing of none). */
export function placeTeller(post: Post = postToShell): (id: string | null) => void {
  let last: string | null = null;
  return (id) => {
    if (id === last) return;
    last = id;
    post({ type: GRAVITY_PLACE, row: id });
  };
}

/**
 * Keep the shell told which pinned file this pane shows (`id`, null for none) while the lab is on: at once when it changes or
 * the lab changes, and null when the lab goes off or the view goes away.
 */
export function useGravityPlace(id: string | null, lab: GravityWord, post?: Post): void {
  const live = useRef(id);
  live.current = id;
  const tell = useRef<(() => void) | null>(null);
  useEffect(() => {
    const teller = placeTeller(post);
    const now = () => teller(lab.on ? live.current : null);
    tell.current = now;
    now();
    const off = lab.subscribe(now);
    return () => { off(); tell.current = null; teller(null); };
  }, []);
  useEffect(() => { tell.current?.(); }, [id]);
}
