// The board answers a move. The cards around the one that moved are the kit's (useListMotion): the column it left closes
// up, the one it joined makes room. The card itself crosses from one scrolling column into another, and each column clips
// what is inside it, so a copy makes that trip above the board while the real card waits, invisible, in its new place. A
// card let go by the mouse comes from the pointer, also when it goes back to where it was. The real card is there from
// the first frame: focus, keys and presses are never held back.
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { LIST_CROSS, SETTLE_SM, motionLevel, personActed, settle, useListMotion } from "@mini/kit";
import { toMs } from "@mini/kit/src/ms";

export interface BoardColumnRows { id: string; cards: readonly string[] }
interface Point { x: number; y: number }

/** Longer than a flight can take: a hidden window sends no animation events. */
const TIDY_MS = 700;

/** Pure: the cards that are in another column than before, or none when that is more than the eye can follow. */
export function changedColumn(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): string[] {
  const out = [...after].filter(([card, column]) => before.has(card) && before.get(card) !== column).map(([card]) => card);
  return out.length > LIST_CROSS ? [] : out;
}

const cardOf = (root: HTMLElement, id: string) => [...root.querySelectorAll<HTMLElement>(".task-wrap[data-flip-key]")].find((el) => el.dataset.flipKey === id);
const scrolls = (body: HTMLElement) => body.scrollHeight > body.clientHeight + 1;
const bodies = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>(".col-body")];

/** Copies on their way, by the card they stand for, so a second move carries on from where the first is drawn. */
const flying = new WeakMap<HTMLElement, Map<string, { copy: HTMLElement; done: () => void }>>();

/** Fly a copy of `card` from `from` (window coordinates) to where the card now is. */
function fly(root: HTMLElement, id: string, card: HTMLElement, from: Point): void {
  const layer = root.parentElement;
  const body = card.closest<HTMLElement>(".col-body");
  if (!layer || !body) return;
  const to = card.getBoundingClientRect(), view = body.getBoundingClientRect();
  if (Math.abs(from.x - to.left) < 1 && Math.abs(from.y - to.top) < 1) return;
  const copy = card.cloneNode(true) as HTMLElement;
  for (const n of [copy, ...copy.querySelectorAll<HTMLElement>("*")]) for (const a of ["id", "data-task", "data-flip-key", "draggable", "aria-describedby"]) n.removeAttribute(a);
  // Its own inline style is the kit's, for a slide under way; the chips inside keep theirs, which hold their colours.
  copy.removeAttribute("style");
  copy.setAttribute("aria-hidden", "true");
  copy.setAttribute("inert", "");
  copy.classList.add("task-fly");
  // Below the fold of a long column: it goes as far as the column's edge and fades there, where the person would scroll.
  const hidden = to.top >= view.bottom || to.bottom <= view.top;
  const y = hidden ? Math.min(Math.max(to.top, view.top), view.bottom - to.height / 2) : to.top;
  if (hidden) copy.classList.add("away");
  Object.assign(copy.style, { left: "0", top: "0", width: `${to.width}px`, height: `${to.height}px` });
  layer.appendChild(copy);
  // Whatever it is positioned against, measuring where it landed says how far it still has to go.
  copy.style.animation = "none";
  const at = copy.getBoundingClientRect();
  copy.style.left = `${to.left - at.left}px`;
  copy.style.top = `${y - at.top}px`;
  copy.style.setProperty("--fly-x", `${from.x - to.left}px`);
  copy.style.setProperty("--fly-y", `${from.y - y}px`);
  copy.style.animation = "";
  const all = flying.get(root) ?? new Map<string, { copy: HTMLElement; done: () => void }>();
  flying.set(root, all);
  let timer = 0;
  const done = () => {
    if (all.get(id)?.done !== done) return;
    all.delete(id);
    clearTimeout(timer);
    copy.remove();
    card.removeAttribute("data-flying");
  };
  all.set(id, { copy, done });
  card.setAttribute("data-flying", "");
  copy.addEventListener("animationend", (e) => { if (e.target === copy) done(); });
  timer = window.setTimeout(done, TIDY_MS);
}

/**
 * Motion for the board's cards. `columns` are the cards as drawn, `view` the filters that chose them. Returns `land`:
 * call it when a dragged card is let go, with the place its picture had, before the board is told about the move.
 */
export function useBoardMotion(cols: RefObject<HTMLElement>, columns: readonly BoardColumnRows[], view: string): (card: string, at: Point) => void {
  const keys = columns.flatMap((c) => c.cards);
  // Which column each card is in: a card that changes column without passing another still has to travel.
  const layout = columns.map((c) => `${c.id}:${c.cards.length}`).join("|");
  const sig = `${view}\u0002${layout}\u0002${keys.join("\u0001")}`;
  const places = new Map(columns.flatMap((c) => c.cards.map((id) => [id, c.id] as const)));
  const last = useRef({ sig, view, places });
  const before = useRef<{ from: Map<string, Point>; scrolled: Set<HTMLElement> } | null>(null);
  const refiltered = view !== last.current.view;
  const nowhere = useRef<HTMLElement>(null);
  const dropped = useRef<{ card: string; at: Point } | null>(null);

  // Read while the old cards are still on the page, as useListMotion does.
  if (sig !== last.current.sig && !before.current && cols.current && motionLevel() !== "off" && personActed()) {
    const root = cols.current, from = new Map<string, Point>();
    if (!refiltered) for (const id of changedColumn(last.current.places, places)) {
      const r = (flying.get(root)?.get(id)?.copy ?? cardOf(root, id))?.getBoundingClientRect();
      if (r) from.set(id, { x: r.left, y: r.top });
    }
    before.current = { from, scrolled: new Set(bodies(root).filter(scrolls)) };
  }
  useLayoutEffect(() => {
    const was = before.current, drop = dropped.current, root = cols.current;
    before.current = null;
    dropped.current = null;
    last.current = { sig, view, places };
    if (!root || (!was && !drop) || motionLevel() === "off" || document.visibilityState === "hidden") return;
    if (was && refiltered) {
      // Other filters: the columns stay as they are, and what each one holds settles in.
      for (const b of bodies(root)) settle(b, SETTLE_SM);
    } else if (was) {
      // A column that shows all its cards need not clip them while they close up: the last one is still on its way in.
      for (const b of bodies(root)) if (!was.scrolled.has(b) && !scrolls(b)) {
        b.setAttribute("data-moving", "");
        window.setTimeout(() => b.removeAttribute("data-moving"), TIDY_MS);
      }
    }
    const from = new Map(was?.from ?? []);
    if (drop) from.set(drop.card, drop.at);
    for (const [id, at] of from) {
      flying.get(root)?.get(id)?.done();
      const card = cardOf(root, id);
      if (!card) continue;
      if (motionLevel() === "full") fly(root, id, card, at);
      else settle(card, SETTLE_SM); // reduced: a short fade says which card it was
    }
  });
  // After the effect above, which reads where the cards are before the kit sets them moving.
  // When the filters changed there is nothing to follow, so the kit is shown no list.
  useListMotion(refiltered ? nowhere : cols, keys, { layout });
  return (card, at) => { dropped.current = { card, at }; };
}

/**
 * The line that says where a held card would go. It used to be at one gap in one frame and at another in the next; now it slides to the
 * next one, so the eye keeps it while it is on the card. `at` is the gap it is in, or null while no card is over the column. The cards
 * make room for it at once: what a drop would do is worked out from them, and never waits.
 */
export function useLineGlide(body: RefObject<HTMLElement | null>, at: number | null): void {
  const last = useRef(at), from = useRef<number | null>(null), run = useRef<Animation | null>(null);
  const line = () => body.current?.querySelector<HTMLElement>(".drop-line") ?? null;
  // Where it is drawn, half way or not, while it is still in its old gap.
  if (at !== last.current && at !== null && last.current !== null && from.current === null && motionLevel() === "full") from.current = line()?.getBoundingClientRect().top ?? null;
  useLayoutEffect(() => {
    if (at === last.current) return;
    last.current = at;
    const was = from.current, el = line();
    from.current = null;
    run.current?.cancel();
    run.current = null;
    if (was === null || !el || typeof el.animate !== "function") return;
    const by = was - el.getBoundingClientRect().top, cs = getComputedStyle(el);
    if (Math.abs(by) < 1) return;
    const a = el.animate([{ transform: `translateY(${by}px)` }, { transform: "none" }], { duration: toMs(cs.getPropertyValue("--dur-layout"), 140), easing: cs.getPropertyValue("--ease").trim() || "cubic-bezier(.2,.8,.2,1)" });
    run.current = a;
    a.finished?.catch(() => { /* taken over by the next gap */ });
  }, [at]);
}
