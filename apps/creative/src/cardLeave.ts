// A card that leaves the board folds away where it was, instead of blinking out. Its neighbours already slide into the
// gap (useFlipSettled); without this the card itself vanished in one frame, so the eye lost track of which card went,
// and a delete by someone else across the room looked like a glitch. Idea from marked.dev references of a delete that
// shows itself happening (https://marked.dev/ref/86fd43d5-66ec-5317-b1e2-b7549f4a9518, a pill that turns into
// "Deleted", and https://marked.dev/ref/c49610b3-791e-540a-9b6a-b2ef2af834d0, a shred with Undo). Mini's take is the
// quiet one: a picture of the card where it stood shrinks a little and fades while the lane closes up, and the Undo
// that already follows a delete brings the real card back.
//
// Only a card that has left the whole board folds away: one moved to another lane is not a delete, and lands there
// with "Moved here". A picture is never pressable, never read out, and goes by itself; under reduced motion, or when
// many cards go at once (a session switching, a reload), cards simply go as before.
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { motionLevel } from "@mini/kit";

/** The most cards that fold away at once; more than this at once is not a delete the eye can follow. */
export const LEAVE_MAX = 3;
/** The longest a picture stays, in case its animation never ends (a hidden tab, a theme without motion). */
export const LEAVE_MS = 700;

interface Place { node: HTMLElement; top: number; left: number; width: number; height: number }

/**
 * Draws a picture of each card that has just left the board, in the list, where it stood. `keys` are the card ids
 * shown, in order; `onBoard` says whether a card that is no longer here is still somewhere on the board.
 */
export function useCardLeave(list: RefObject<HTMLElement>, keys: readonly string[], onBoard: (id: string) => boolean, off = false): void {
  const places = useRef(new Map<string, Place>());
  const shown = useRef<readonly string[]>(keys);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useLayoutEffect(() => () => { for (const t of timers.current) clearTimeout(t); }, []);
  useLayoutEffect(() => {
    const ul = list.current;
    const before = shown.current;
    shown.current = keys;
    if (!ul || off) { places.current.clear(); return; }
    if (before !== keys) {
      const here = new Set(keys);
      const gone = before.filter((id) => !here.has(id) && !onBoard(id));
      if (gone.length > 0 && gone.length <= LEAVE_MAX && motionLevel() === "full") {
        for (const id of gone) {
          const at = places.current.get(id);
          if (at) leave(ul, at, timers.current);
        }
      }
    }
    // Where each card stands now, for the next time one goes (offsets ignore the slides under way).
    const next = new Map<string, Place>();
    for (const n of ul.children) {
      if (!(n instanceof HTMLElement)) continue;
      const id = n.dataset.card;
      if (id) next.set(id, { node: n, top: n.offsetTop, left: n.offsetLeft, width: n.offsetWidth, height: n.offsetHeight });
    }
    places.current = next;
  });
}

function leave(ul: HTMLElement, at: Place, timers: Set<ReturnType<typeof setTimeout>>): void {
  // The picture is a plain list item holding a copy of the card's face. The item itself is not a `.card`, so the lane's
  // own lookups (keyboard steps, where a drop lands) never count it.
  const face = document.createElement("div");
  const copy = at.node.cloneNode(true) as HTMLElement;
  face.className = copy.className;
  face.classList.remove("on", "landed", "arrived", "menu-open", "dragging", "lifting", "back");
  face.dataset.in = "";
  Object.assign(face.style, { boxSizing: "border-box", width: "100%", height: "100%", minHeight: "0", overflow: "hidden" });
  face.append(...copy.childNodes);
  // A picture only: nothing in it is found, focused, dragged or read out.
  for (const el of face.querySelectorAll("[id]")) el.removeAttribute("id");
  const pic = document.createElement("li");
  pic.className = "card-gone";
  pic.setAttribute("aria-hidden", "true");
  pic.setAttribute("inert", "");
  Object.assign(pic.style, { top: `${at.top}px`, left: `${at.left}px`, width: `${at.width}px`, height: `${at.height}px` });
  pic.append(face);
  ul.appendChild(pic);
  let t: ReturnType<typeof setTimeout> | undefined;
  const done = () => {
    pic.remove();
    if (t !== undefined) { clearTimeout(t); timers.delete(t); }
  };
  pic.addEventListener("animationend", (e) => { if (e.target === pic) done(); });
  t = setTimeout(done, LEAVE_MS);
  timers.add(t);
}
