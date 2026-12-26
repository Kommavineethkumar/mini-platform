// What the grid does when a press changes its rows (docs/design/design-system/motion.md). A row put in or taken out used to move
// everything under it in one frame, so the eye had to work out where. Now the rows under it slide the height of a row, the one
// that went fades where it stood, and a new one fades in once there is room. Another order or another set of rows is not followed
// row by row: the table dims and comes back, and the arrow in the heading turns.
//
// The kit's useListMotion is for lists that are all on the page. Here only the rows in sight are, each placed by its top, and an
// element passes from one row to the next, so rows are told apart by what they say. The layout is final before anything moves.
// Only as the answer to a press: never while someone types in Find, for a teammate's change, or for a file that changed on disk.
import { motionLevel, personActed } from "@mini/kit";
import { toMs } from "@mini/kit/src/ms";
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

/** The most rows followed one by one. More of them at once is another table to the eye. */
export const FEW_ROWS = 6;

export interface Splice { /** Place in the window where rows came or went. */ at: number; /** How many: more than 0 came, less than 0 went. */ by: number }

/**
 * Pure: where rows came into a window of rows, or went from it, told by what the rows say. `by` is how many more there are now.
 * Null when that is not all that changed.
 */
export function spliceOf(before: readonly string[], after: readonly string[], by: number): Splice | null {
  if (!by) return null;
  let at = 0;
  while (at < before.length && at < after.length && before[at] === after[at]) at++;
  // When everything in sight reads as it did, it happened at the end or below it, and the loop finds nothing to compare.
  const came = Math.max(0, by), went = Math.max(0, -by);
  for (let i = at; i + went < before.length && i + came < after.length; i++) if (before[i + went] !== after[i + came]) return null;
  return { at, by };
}

export interface Drawn {
  rows: readonly number[];
  /** Changes when the rows are in another order. */
  sort: string;
  /** The first row drawn and the one after the last. */
  from: number;
  to: number;
  /** Height of a row, in px. */
  rowH: number;
  /** What a row says, as far as it is in sight. */
  says: (row: number) => string;
}

interface Before { says: string[]; from: number; count: number; sort: string; look: Map<number, HTMLElement> }

const said = (d: Drawn): string[] => { const out: string[] = []; for (let v = d.from; v < d.to; v++) { const row = d.rows[v]; if (row === undefined) break; out.push(d.says(row)); } return out; };

/** A row as it looks now, to fade where it stood: it is no part of the table any more. */
function lookOf(row: HTMLElement): HTMLElement {
  const copy = row.cloneNode(true) as HTMLElement;
  for (const el of [copy, ...copy.querySelectorAll<HTMLElement>("*")]) for (const a of ["id", "role", "data-v", "data-c", "aria-rowindex", "aria-colindex", "aria-selected"]) el.removeAttribute(a);
  for (const el of copy.querySelectorAll(".on, .sel")) el.classList.remove("on", "sel");
  copy.setAttribute("aria-hidden", "true");
  copy.setAttribute("inert", "");
  copy.setAttribute("data-exit", "");
  return copy;
}

/** `root` is the box that scrolls. Call it on every draw, with what is drawn. */
export function useGridMotion(root: RefObject<HTMLElement | null>, drawn: Drawn): void {
  const last = useRef<Drawn>(drawn);
  const before = useRef<Before | null>(null);
  const under = useRef<{ play: Animation[]; ghosts: HTMLElement[]; shifted: HTMLElement | null }>({ play: [], ghosts: [], shifted: null });
  const changed = drawn.rows !== last.current.rows || drawn.sort !== last.current.sort;

  // Read while the old rows are still on the page.
  if (changed && !before.current && root.current && personActed() && motionLevel() !== "off" && document.visibilityState !== "hidden") {
    const was = last.current, look = new Map<number, HTMLElement>();
    const went = was.rows.length - drawn.rows.length;
    if (went > 0 && went <= FEW_ROWS) for (const el of root.current.querySelectorAll<HTMLElement>(".tb-row[data-v]")) look.set(Number(el.dataset.v), lookOf(el));
    before.current = { says: said(was), from: was.from, count: was.rows.length, sort: was.sort, look };
  }

  useLayoutEffect(() => {
    const was = before.current, now = drawn, box = root.current;
    last.current = now;
    before.current = null;
    if (!was || !box) return;
    const cs = getComputedStyle(box), full = motionLevel() === "full";
    const token = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
    const run = under.current, body = box.querySelector<HTMLElement>(".tb-body");
    if (!body || typeof body.animate !== "function") return;
    // A second press before the first came to rest carries on from where the rows are drawn.
    const matrix = run.shifted?.isConnected ? /matrix\(([^)]+)\)/.exec(getComputedStyle(run.shifted).transform)?.[1]?.split(",") : undefined;
    const rest = matrix ? Number(matrix[5]) || 0 : 0;
    const stop = () => { for (const a of run.play) a.cancel(); for (const g of run.ghosts) g.remove(); run.play = []; run.ghosts = []; run.shifted = null; };
    const play = (el: Element, frames: Keyframe[], how: KeyframeAnimationOptions): Animation => { const a = el.animate(frames, how); a.finished?.catch(() => { /* ended early: the row is simply where it is */ }); run.play.push(a); return a; };
    const settle = { duration: toMs(token("--dur-settle", ""), 320), easing: token("--ease-settle", "cubic-bezier(.22,1,.36,1)") }, wait = toMs(token("--dur-fast", ""), 70);
    const by = now.rows.length - was.count, sorted = was.sort !== now.sort;
    const splice = !sorted && was.from === now.from && by && Math.abs(by) <= FEW_ROWS ? spliceOf(was.says, said(now), by) : null;

    if (!splice) {
      const says = said(now);
      if (!sorted && was.count === now.rows.length && was.from === now.from && says.length === was.says.length && says.every((s, i) => s === was.says[i])) return;
      stop();
      play(body, [{ opacity: 0.35 }, { opacity: 1 }], full ? settle : { duration: toMs(token("--dur-base", ""), 90), easing: "linear" });
      if (sorted && full) for (const mark of box.querySelectorAll<SVGElement>(".tb-head .sorted .tb-sort svg")) play(mark, [{ transform: "scaleY(-1)", opacity: 0.35 }, { transform: "none", opacity: 1 }], settle);
      return;
    }

    stop();
    const at = now.from + splice.at, first = at + Math.max(0, by);
    for (const el of body.querySelectorAll<HTMLElement>(".tb-row[data-v]")) {
      const v = Number(el.dataset.v);
      if (v >= at && v < first) play(el, [{ opacity: 0 }, { opacity: 1 }], full ? { ...settle, delay: wait, fill: "backwards" } : { duration: toMs(token("--dur-base", ""), 90), easing: "linear" });
      else if (v >= first && full) { play(el, [{ transform: `translateY(${rest - by * now.rowH}px)` }, { transform: "none" }], settle); run.shifted = el; }
    }
    const more = box.querySelector<HTMLElement>(".tb-add");
    if (more && full) play(more, [{ transform: `translateY(${rest - by * now.rowH}px)` }, { transform: "none" }], settle);
    for (let i = 0; i < -by; i++) {
      const copy = was.look.get(at + i);
      if (!copy) continue;
      body.parentElement?.append(copy);
      run.ghosts.push(copy);
      const out = play(copy, [{ opacity: 1 }, { opacity: 0 }], { duration: toMs(token("--dur-exit", ""), 100), easing: token("--ease-exit", "linear"), fill: "forwards" }), gone = () => copy.remove();
      out.onfinish = gone; out.oncancel = gone;
      // A hidden window sends no animation events.
      setTimeout(gone, 400);
    }
  });
  useLayoutEffect(() => () => { for (const a of under.current.play) a.cancel(); for (const g of under.current.ghosts) g.remove(); }, []);
}
