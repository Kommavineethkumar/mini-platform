// Gravity, with Pins as places: report which pinned item a pane currently shows to the shell.
import { useEffect, useRef } from "preact/hooks";

/** The message posted (ui/shell/src/state/gravityPlacePaneMsg.ts `GRAVITY_PLACE`). */
export const GRAVITY_PLACE = "gravity.place";

/** What the shell said of Gravity: on or off, and a way to hear it change. */
export interface GravityWord {
  readonly on: boolean;
  subscribe(fn: (on: boolean) => void): () => void;
}

type Post = (msg: { type: string; row: string | null }) => void;
const postToShell: Post = (msg) => {
  try {
    window.parent?.postMessage({ mini: 1, ...msg }, "*");
  } catch {
    /* the shell is gone */
  }
};

/** Tells the shell only when the pinned item shown changed (it starts out knowing of none). */
export function placeTeller(post: Post = postToShell): (id: string | null) => void {
  let last: string | null = null;
  return (id) => {
    if (id === last) return;
    last = id;
    post({ type: GRAVITY_PLACE, row: id });
  };
}

/**
 * Keep the shell told which pinned item this pane shows (`id`, null for none) while the lab is on: at once when it changes or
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
    return () => {
      off();
      tell.current = null;
      teller(null);
    };
  }, []);
  useEffect(() => {
    tell.current?.();
  }, [id]);
}
