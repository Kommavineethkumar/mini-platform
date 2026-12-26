// A card that changes lane is seen going there. The lane it left already closes up and the lane it joined makes room
// (useFlipSettled); the card itself only faded in at its new place, so the eye had to look for it. Each lane scrolls and
// clips what is inside it, so a copy makes the trip above the lanes while the real card waits, invisible, where it now
// is. It is there from the first frame: focus, keys, presses and what is read out are never held back.
//
// After Team Board's boardMotion.ts, which does the same between its columns. Only a move this person just made travels:
// one made by someone else is marked "Moved here" and nothing crosses the board. Nothing travels when more cards move
// than the eye can follow, when the card's old or new place is out of sight, or when the card in the hand (Labs,
// tactile.ts) or the finger's carry (HoldCarry.tsx) already draws the trip. Under reduced motion the mark says it alone.
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef } from "preact/hooks";
import { LIST_CROSS, motionLevel, personActed } from "@mini/kit";
import { holding } from "./tactile";

interface Point { x: number; y: number }
interface LaneCards { lane: { id: string }; cards: readonly { id: string }[] }

/** Longer than a flight can take: a hidden window sends no animation events. */
const TIDY_MS = 700;

/** Pure: the cards that are in another lane than before, or none when that is more than the eye can follow. */
export function crossedLanes(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): string[] {
  const out: string[] = [];
  for (const [card, lane] of after) {
    const was = before.get(card);
    if (was === undefined || was === lane) continue;
    out.push(card);
    if (out.length > LIST_CROSS) return [];
  }
  return out;
}

const cardOf = (lanes: HTMLElement, id: string): HTMLElement | undefined =>
  [...lanes.querySelectorAll<HTMLElement>("li.card[data-card]")].find((n) => n.dataset.card === id);

/** The part of a card's list that can be seen, top and bottom, in window coordinates. */
function sightOf(card: HTMLElement): { top: number; bottom: number } {
  const list = card.closest<HTMLElement>("ul")?.getBoundingClientRect();
  return { top: Math.max(list?.top ?? 0, 0), bottom: Math.min(list?.bottom ?? window.innerHeight, window.innerHeight) };
}

/** Copies on their way, by the card they stand for, so a second move carries on from where the first is drawn. */
const flying = new Map<string, { copy: HTMLElement; done: () => void }>();

function fly(lanes: HTMLElement, id: string, card: HTMLElement, from: Point): void {
  const layer = lanes.parentElement;
  if (!layer) return;
  // The trip is the card's entrance. Its own, which starts a little small, would also be measured here.
  const entered = card.dataset.in;
  card.dataset.in = "";
  const to = card.getBoundingClientRect();
  // One lane at a time hides the lane it went to, and a zoomed board (Labs) draws its cards at another size.
  if (to.width === 0 || Math.abs(to.width - card.offsetWidth) > 1 || (Math.abs(from.x - to.left) < 1 && Math.abs(from.y - to.top) < 1)) {
    if (entered === undefined) card.removeAttribute("data-in");
    return;
  }
  const copy = document.createElement("div");
  const picture = card.cloneNode(true) as HTMLElement;
  copy.className = picture.className;
  copy.classList.remove("on", "landed", "arrived", "told", "menu-open", "dragging", "lifting", "back");
  copy.classList.add("card-fly");
  copy.dataset.in = "";
  copy.append(...picture.childNodes);
  for (const n of copy.querySelectorAll("[id]")) n.removeAttribute("id");
  copy.setAttribute("aria-hidden", "true");
  copy.setAttribute("inert", "");
  // Below the fold of a long lane: it goes as far as the lane's edge and fades there, where the person would scroll.
  const sight = sightOf(card);
  const unseen = to.top >= sight.bottom || to.bottom <= sight.top;
  const y = unseen ? Math.min(Math.max(to.top, sight.top), sight.bottom - to.height / 2) : to.top;
  if (unseen) copy.classList.add("away");
  Object.assign(copy.style, { left: "0", top: "0", width: `${to.width}px`, height: `${to.height}px`, animation: "none" });
  layer.appendChild(copy);
  // Whatever it is positioned against, measuring where it landed says how far it still has to go.
  const at = copy.getBoundingClientRect();
  copy.style.left = `${to.left - at.left}px`;
  copy.style.top = `${y - at.top}px`;
  copy.style.setProperty("--fly-x", `${from.x - to.left}px`);
  copy.style.setProperty("--fly-y", `${from.y - y}px`);
  copy.style.animation = "";
  const done = () => {
    if (flying.get(id)?.done !== done) return;
    flying.delete(id);
    clearTimeout(timer);
    copy.remove();
    card.removeAttribute("data-flying");
  };
  const timer = window.setTimeout(done, TIDY_MS);
  flying.set(id, { copy, done });
  card.setAttribute("data-flying", "");
  copy.addEventListener("animationend", (e) => { if (e.target === copy) done(); });
}

/**
 * Sends a card that changed lane there. `columns` are the lanes as drawn, `view` what they are drawn for: another
 * session, or another kind of session, lays the cards out again, and that is not anyone moving a card.
 */
export function useLaneFlight(lanes: RefObject<HTMLElement>, columns: readonly LaneCards[], view: string): void {
  const places = useMemo(() => new Map(columns.flatMap((l) => l.cards.map((c) => [c.id, l.lane.id] as const))), [columns]);
  const last = useRef({ places, view });
  const from = useRef<Map<string, Point> | null>(null);
  // Where the card was let go, which is where the browser's own picture of it was: the trip starts there.
  const dropped = useRef<{ card: string; at: Point } | null>(null);
  useEffect(() => {
    let grip: { card: string; x: number; y: number } | null = null;
    const start = (e: DragEvent) => {
      const card = (e.target as Element | null)?.closest?.<HTMLElement>("li.card[data-card]");
      const r = card?.getBoundingClientRect();
      grip = card?.dataset.card && r ? { card: card.dataset.card, x: e.clientX - r.left, y: e.clientY - r.top } : null;
    };
    const drop = (e: DragEvent) => { dropped.current = grip && { card: grip.card, at: { x: e.clientX - grip.x, y: e.clientY - grip.y } }; };
    const end = () => { grip = null; };
    document.addEventListener("dragstart", start, true);
    document.addEventListener("drop", drop, true);
    document.addEventListener("dragend", end, true);
    return () => {
      document.removeEventListener("dragstart", start, true);
      document.removeEventListener("drop", drop, true);
      document.removeEventListener("dragend", end, true);
      for (const f of [...flying.values()]) f.done();
    };
  }, []);

  // Read while the old cards are still on the page, as the kit's useListMotion does.
  if (places !== last.current.places && !from.current && lanes.current && view === last.current.view
    && motionLevel() === "full" && personActed() && !holding()) {
    const box = lanes.current, at = new Map<string, Point>();
    for (const id of crossedLanes(last.current.places, places)) {
      if (dropped.current?.card === id) { at.set(id, dropped.current.at); continue; }
      const card = flying.get(id)?.copy ?? cardOf(box, id);
      const r = card?.getBoundingClientRect();
      if (!card || !r || r.width === 0) continue;
      const sight = flying.has(id) ? null : sightOf(card);
      if (!sight || (r.bottom > sight.top && r.top < sight.bottom)) at.set(id, { x: r.left, y: r.top });
    }
    from.current = at;
  }
  useLayoutEffect(() => {
    const was = from.current, box = lanes.current;
    from.current = null;
    if (last.current.places === places) return;
    last.current = { places, view };
    dropped.current = null;
    if (!was || !box || document.visibilityState === "hidden") return;
    for (const [id, at] of was) {
      flying.get(id)?.done();
      const card = cardOf(box, id);
      if (card) fly(box, id, card, at);
    }
  });
}
