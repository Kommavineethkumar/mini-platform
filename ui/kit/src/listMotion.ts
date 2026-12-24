// Rows that arrive, leave and change place in a list. A row that is deleted, added, pinned or moved used to be there in
// one frame and somewhere else in the next, and the eye had to work out which row went and what closed the gap. With
// useListMotion the row that left fades where it stood, the others slide the short way to their new places, a new row
// settles into the room they made, and a row that jumped the queue travels there on top of the rest.
//
// The layout is final before anything moves (FLIP), so nothing is waited on and every row takes presses at once.
// It runs only as the answer to something the person did (acted.ts): never on first paint, on a refresh, for a change
// made elsewhere, or while they type in a search. A change too large to follow row by row settles as a whole instead.
// Reduced motion keeps the fades and drops every slide; motion off does nothing.
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { personActed } from "./acted";
import { leaveRow } from "./exit";
import { motionLevel } from "./motion";
import { SETTLE_SM, settle } from "./settle";

/** The most rows that may arrive, or leave, one by one. More than this at once is a new list, not a changed one. */
export const LIST_FEW = 6;
/** The most rows that may overtake others at once; a list sorted another way settles as a whole. */
export const LIST_CROSS = 3;
/** Lists longer than this are left alone: measuring them costs more than the motion explains. */
export const LIST_MAX = 400;

export interface ListMotionOptions {
  /** Which rows take part, inside the container. Default: everything that carries `data-flip-key`. */
  selector?: string;
  /** What the list is showing: its folder, filter, tab or search. When this changes the rows are other rows, so the list settles as a whole and none of them slides. */
  view?: string;
  /** Anything else that moves rows without adding or removing one: the row that is unfolded. */
  layout?: string;
}

interface Row { el: HTMLElement; parent: HTMLElement | null; x: number; y: number; w: number; h: number }

/** The motion each row is in now, so a second change can carry on from where the row is drawn. */
const moving = new WeakMap<HTMLElement, () => void>();

/** Pure: the keys that kept their order relative to each other (a longest increasing run); the others overtook them. */
export function keptOrder(before: readonly string[], after: readonly string[]): Set<string> {
  const at = new Map(before.map((k, i) => [k, i]));
  const seq = after.filter((k) => at.has(k));
  const tails: number[] = [];
  const prev: number[] = [];
  seq.forEach((k, i) => {
    const v = at.get(k) as number;
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if ((at.get(seq[tails[mid] as number] as string) as number) < v) lo = mid + 1; else hi = mid; }
    prev[i] = lo > 0 ? (tails[lo - 1] as number) : -1;
    tails[lo] = i;
  });
  const out = new Set<string>();
  for (let i = tails.length ? (tails[tails.length - 1] as number) : -1; i >= 0; i = prev[i] as number) out.add(seq[i] as string);
  return out;
}

const rowsOf = (root: HTMLElement, selector: string) => [...root.querySelectorAll<HTMLElement>(selector)].filter((el) => !el.closest("[data-exit]"));

function measure(root: HTMLElement, selector: string, keys: readonly string[]): Map<string, Row> {
  const out = new Map<string, Row>();
  rowsOf(root, selector).forEach((el, i) => {
    const k = el.dataset.flipKey ?? keys[i];
    if (k === undefined || out.has(k)) return;
    const r = el.getBoundingClientRect();
    out.set(k, { el, parent: el.parentElement, x: r.left, y: r.top, w: r.width, h: r.height });
  });
  return out;
}

function toMs(raw: string, fallback: number): number {
  const m = /^([\d.]+)(ms|s)$/.exec(raw.trim());
  if (!m) return fallback;
  const n = Number(m[1]) * (m[2] === "s" ? 1000 : 1);
  return Number.isFinite(n) ? n : fallback;
}

/** The colour behind `el`: the nearest solid fill. Null where that is not a plain colour (glass, a picture). */
function ground(el: HTMLElement): string | null {
  for (let n: HTMLElement | null = el.parentElement; n; n = n.parentElement) {
    const cs = getComputedStyle(n);
    if (cs.backgroundImage !== "none") return null;
    const c = cs.backgroundColor;
    if (!c || c === "transparent" || /[,/]\s*0\)$/.test(c)) continue;
    return /^rgba\(|\/\s*[\d.]+%?\)$/.test(c) ? null : c;
  }
  return null;
}

/** For the length of a flight, a row that passes over others is above them and covers their words. Returns the undo. */
function lift(el: HTMLElement): () => void {
  const was = { position: el.style.position, zIndex: el.style.zIndex, background: el.style.background, transition: el.style.transition };
  const cs = getComputedStyle(el);
  if (cs.position === "static") el.style.position = "relative";
  el.style.zIndex = "1";
  const under = ground(el);
  if (under && cs.backgroundImage === "none") {
    const own = cs.backgroundColor;
    // Rows ease their hover colour; the cover must be there, and gone, in one frame or words show through and the row blinks.
    el.style.transition = "none";
    el.style.background = `linear-gradient(${own}, ${own}), ${under}`;
  }
  return () => {
    el.style.position = was.position; el.style.zIndex = was.zIndex; el.style.background = was.background;
    if (el.isConnected) void getComputedStyle(el).backgroundColor;
    el.style.transition = was.transition;
  };
}

function play(el: HTMLElement, frames: Keyframe[], opts: KeyframeAnimationOptions, undo?: () => void): void {
  let anim: Animation;
  try { anim = el.animate(frames, opts); } catch { undo?.(); return; }
  let timer = 0;
  const done = () => {
    if (moving.get(el) !== stop) return;
    clearTimeout(timer);
    moving.delete(el);
    undo?.();
  };
  const stop = () => { done(); try { anim.cancel(); } catch { /* already gone */ } };
  moving.set(el, stop);
  anim.onfinish = done;
  anim.oncancel = done;
  // A hidden window sends no animation events; timers still fire.
  timer = setTimeout(done, Number(opts.duration) + Number(opts.delay ?? 0) + 120) as unknown as number;
}

function run(root: HTMLElement, before: Map<string, Row>, after: Map<string, Row>, swapped: boolean): void {
  const level = motionLevel();
  if (level === "off" || document.visibilityState === "hidden" || typeof root.animate !== "function") return;
  const wasKeys = [...before.keys()], keys = [...after.keys()];
  const left = wasKeys.filter((k) => !after.has(k)), came = keys.filter((k) => !before.has(k));
  const kept = keptOrder(wasKeys, keys);
  const crossed = keys.filter((k) => before.has(k) && !kept.has(k));
  if (swapped || left.length > LIST_FEW || came.length > LIST_FEW || crossed.length > LIST_CROSS) { settle(root, SETTLE_SM); return; }

  const cs = getComputedStyle(root);
  const token = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
  const vh = window.innerHeight;
  const seen = (y: number, h: number) => y + h > 0 && y < vh;
  const full = level === "full";
  const duration = full ? toMs(token("--dur-settle", ""), 320) : toMs(token("--dur-base", ""), 90);
  const easing = full ? token("--ease-settle", "cubic-bezier(.22,1,.36,1)") : "linear";
  // A new row waits a beat, so it lands in the room the others have made for it and not on top of them.
  const wait = full && keys.length > came.length ? toMs(token("--dur-fast", ""), 70) : 0;
  const step = full ? toMs(token("--t-stagger", ""), 14) : 0;

  for (const k of left) {
    const r = before.get(k) as Row;
    if (seen(r.y, r.h)) leaveRow(r.el, r.parent?.isConnected ? r.parent : root, r);
  }
  // Work out every flight before starting one: lifting a row must not disturb what the next one measures.
  const flights: (() => void)[] = [];
  if (full) for (const k of keys) {
    const now = after.get(k) as Row, was = before.get(k);
    if (!was) continue;
    const dx = was.x - now.x, dy = was.y - now.y;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
    // A row that travels only outside the window has nothing to show.
    if (Math.max(now.y, was.y) + now.h <= 0 || Math.min(now.y, was.y) >= vh) continue;
    flights.push(() => {
      const undo = kept.has(k) ? undefined : lift(now.el);
      play(now.el, [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration, easing }, undo);
    });
  }
  came.forEach((k, i) => {
    const { el, y, h } = after.get(k) as Row;
    if (!seen(y, h)) return;
    const from = full ? { opacity: 0, transform: `scale(${token("--motion-settle", ".97")})` } : { opacity: 0 };
    flights.push(() => play(el, [from, full ? { opacity: 1, transform: "none" } : { opacity: 1 }], { duration, easing, delay: wait + i * step, fill: "backwards" }));
  });
  for (const f of flights) f();
}

/**
 * Moves the rows of a list when the person adds, removes, pins or reorders one (see the file comment). `keys` are the
 * rows as rendered, in order; give each row `data-flip-key={key}` (or a `selector` that matches rows in that order).
 * The rows may sit in several groups inside `container`: one that changes group travels there.
 */
export function useListMotion(container: RefObject<HTMLElement | null>, keys: readonly string[], opts: ListMotionOptions = {}): void {
  const { selector = "[data-flip-key]", view = "", layout = "" } = opts;
  const rows = keys.length > LIST_MAX ? String(keys.length) : keys.join("\u0001");
  const sig = `${view}\u0002${layout}\u0002${rows}`;
  const last = useRef({ sig, view, keys });
  const before = useRef<Map<string, Row> | null>(null);
  // The places to come from are read while the old rows are still on the page: a render runs before its own changes
  // reach the document. Rows under way are read where they are drawn, so a second change carries on from there.
  if (sig !== last.current.sig && !before.current) {
    const root = container.current;
    if (root && keys.length <= LIST_MAX && last.current.keys.length <= LIST_MAX && motionLevel() !== "off" && personActed()) before.current = measure(root, selector, last.current.keys);
  }
  useLayoutEffect(() => {
    const swapped = last.current.view !== view;
    last.current = { sig, view, keys };
    const was = before.current, root = container.current;
    before.current = null;
    if (!was || !root) return;
    for (const { el } of was.values()) moving.get(el)?.();
    run(root, was, measure(root, selector, keys), swapped);
  }, [sig]);
}
