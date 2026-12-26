// What stands around a thing that grows or shrinks on the page: a fold that opens (unfold.ts), a list that loses a row
// (listMotion.ts). Both slide it the distance it was pushed. Internal to the kit, not exported from its index.
import { land } from "./flight";

/** How far up from the thing its neighbours are followed, and how many of them at most. */
const LEVELS = 8;
export const FEW = 48;
/** Moved sideways by more than this, a thing went to another place in the row and not up or down: it is not slid there. */
export const ASIDE = 24;

export interface Place { x: number; y: number; h: number }

export const isEl = (n: Element): n is HTMLElement => typeof (n as HTMLElement).animate === "function" && (n as HTMLElement).style !== undefined && !n.hasAttribute("data-exit");

/** The boxes a neighbour draws: itself, or its children when it has no box of its own (`display: contents`). */
function boxes(el: Element): HTMLElement[] {
  if (!isEl(el)) return [];
  if (el.childElementCount > 0 && getComputedStyle(el).display === "contents") return [...el.children].flatMap(boxes);
  return [el];
}

/**
 * Everything beside `el`, and beside what holds it. What follows comes first; what comes before only moves when the whole is
 * centred (a dialog that grows). The walk ends at a surface that is out of the flow, since that pushes nothing.
 */
export function beside(el: HTMLElement): Element[] {
  const after: Element[] = [], ahead: Element[] = [];
  let at: HTMLElement | null = el;
  for (let i = 0; at && at !== document.body && i < LEVELS; i++, at = at.parentElement) {
    if (/^(fixed|absolute)$/.test(getComputedStyle(at).position)) break;
    let n = after.length + ahead.length;
    for (let s = at.nextElementSibling; s && n < FEW * 2; s = s.nextElementSibling, n++) after.push(s);
    for (let s = at.previousElementSibling; s && n < FEW * 2; s = s.previousElementSibling, n++) ahead.push(s);
  }
  return [...after, ...ahead];
}

/** Add to `out` where each of `els` stands now: the first few that are near enough to the window to come into sight, or to leave it. */
export function places(els: readonly Element[], out: Map<HTMLElement, Place>): void {
  const vh = window.innerHeight, most = out.size + FEW;
  for (const el of els) for (const box of boxes(el)) {
    if (out.size >= most) return;
    const r = box.getBoundingClientRect();
    if ((r.width > 0 || r.height > 0) && r.bottom > -vh && r.top < 2 * vh) out.set(box, { x: r.left, y: r.top, h: r.height });
  }
}

/** Out of the flow, or placed or moved by something else: a virtual list, an entrance of its own. */
export function placedElsewhere(el: HTMLElement): boolean {
  const own = getComputedStyle(el);
  return /^(fixed|absolute)$/.test(own.position) || !!(own.transform && own.transform !== "none");
}

/** The scrolled surfaces around `el`, and where each is scrolled to. */
function scrolled(el: HTMLElement): [HTMLElement, number][] {
  const out: [HTMLElement, number][] = [];
  for (let n = el.parentElement; n; n = n.parentElement) if (n.scrollHeight > n.clientHeight + 1) out.push([n, n.scrollTop]);
  return out;
}

/**
 * A surface that keeps itself at its end (a chat) answers the new height by scrolling, now or a frame later, and what is
 * sliding in it would then start from the wrong place. When that happens in the first two frames, what it holds lands at once.
 * A size observer made last is heard last, after all of that and still before the frame is drawn.
 */
export function landIfScrolled(from: HTMLElement, moved: readonly HTMLElement[]): void {
  if (typeof ResizeObserver !== "function") return;
  const at = scrolled(from);
  if (!at.length) return;
  const look = (again: boolean) => {
    const ro = new ResizeObserver(() => {
      ro.disconnect();
      const went = at.filter(([el, top]) => Math.abs(el.scrollTop - top) > 1);
      if (went.length) { for (const el of moved) if (went.some(([box]) => box.contains(el))) land(el); }
      else if (again) requestAnimationFrame(() => look(false));
    });
    ro.observe(from);
  };
  look(true);
}
