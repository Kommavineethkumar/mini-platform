// One motion at a time per element, shared by the kit's in-flow motion (listMotion.ts, unfold.ts) so that two of them
// never pull on the same row: whoever comes second ends the first and carries on from where the row was drawn. Internal
// to the kit, not exported from its index.

/** A slide begun in this same turn, before anything was drawn: how far from its place it starts, and how to begin it anew. */
interface Slide { dx: number; dy: number; n: number; stoodAt?: (box: HTMLElement) => number | undefined; again: (dx: number, dy: number) => void }
let fresh = new Map<HTMLElement, Slide>();
let begunSoFar = 0;

/** The motion each element is in now, with the function that ends it. */
const moving = new Map<Element, () => void>();
/** Copies that are fading where a row stood (exit.ts): in the way of a measurement as much as a row under way. */
const leaving = new Set<Element>();
const resting = new Set<() => void>();
let told = false;

/** Something ended: whoever measured around it (scrollEdge.ts) looks again, once for all that ended together. */
function rest(): void {
  if (told || !resting.size) return;
  told = true;
  queueMicrotask(() => { told = false; for (const f of [...resting]) f(); });
}

/** Call `f` whenever something here came to rest. Returns the undo. */
export function onRest(f: () => void): () => void { resting.add(f); return () => { resting.delete(f); }; }

/** Whether anything inside `box` is under way, so its scrolled size says where things are drawn and not where they are. */
export function underWay(box: Element): boolean {
  for (const el of moving.keys()) if (el !== box && box.contains(el)) return true;
  for (const el of leaving) if (box.contains(el)) return true;
  return false;
}

/** A fading copy is on the page. Returns the call for when it is gone. */
export function copyLeaves(copy: Element): () => void { leaving.add(copy); return () => { if (leaving.delete(copy)) rest(); }; }

/** End the motion `el` is in, if any: it is then simply as it is laid out. */
export function land(el: Element): void { moving.get(el)?.(); fresh.delete(el as HTMLElement); }

/** A CSS time as milliseconds. */
export function toMs(raw: string, fallback: number): number {
  const m = /^([\d.]+)(ms|s)$/.exec(raw.trim());
  if (!m) return fallback;
  const n = Number(m[1]) * (m[2] === "s" ? 1000 : 1);
  return Number.isFinite(n) ? n : fallback;
}

/** Play `frames` on `el` once and leave nothing behind; `undo` runs however it ends. */
export function play(el: HTMLElement, frames: Keyframe[], opts: KeyframeAnimationOptions, undo?: () => void): void {
  let anim: Animation;
  try { anim = el.animate(frames, opts); } catch { undo?.(); return; }
  let timer = 0;
  const done = () => {
    if (moving.get(el) !== stop) return;
    clearTimeout(timer);
    moving.delete(el);
    undo?.();
    rest();
  };
  const stop = () => { done(); try { anim.cancel(); } catch { /* already gone */ } };
  moving.set(el, stop);
  anim.onfinish = done;
  anim.oncancel = done;
  // A hidden window sends no animation events; timers still fire.
  timer = setTimeout(done, Number(opts.duration) + Number(opts.delay ?? 0) + 120) as unknown as number;
}

/**
 * Slide `el` from `dx`, `dy` away to where it is laid out. `stoodAt` tells where a box around it stood when its own place was read: a
 * list deeper in the page is read after what is above it has already changed.
 */
export function slide(el: HTMLElement, dx: number, dy: number, opts: KeyframeAnimationOptions, undo?: () => void, stoodAt?: Slide["stoodAt"]): void {
  const go = (x: number, y: number) => {
    play(el, [{ transform: `translate(${x}px, ${y}px)` }, { transform: "none" }], opts, undo);
    fresh.set(el, { dx: x, dy: y, n: ++begunSoFar, stoodAt, again: go });
  };
  if (!fresh.size) queueMicrotask(() => { fresh = new Map(); });
  go(dx, dy);
}

/** The slide `el` was given in this turn, if any. */
export function begun(el: HTMLElement): { dx: number; dy: number } | undefined { return fresh.get(el); }

/** Now, as a number to hold against the slides: what is read now sees the ones begun before it as they are drawn, and none of the later ones. */
export const slidesBegun = (): number => begunSoFar;

/** How far `el` was set moving since `read`, which did not see it. */
export function pushedSince(el: HTMLElement, read = 0): number { const s = fresh.get(el); return s && s.n > read ? s.dy : 0; }

/** The longer of two ways that were read for one thing: a list, or a fold, that is read after something above it changed knows only the rest of the way. */
export const further = (dy: number, other: number): number => (Math.abs(other) > Math.abs(dy) ? other : dy);

/** How far the slides begun in this turn draw `el` from its place, through what holds it. */
export function drawnOff(el: Element): { dx: number; dy: number } {
  const out = { dx: 0, dy: 0 };
  if (fresh.size) for (let n = el.parentElement; n; n = n.parentElement) { const s = fresh.get(n); if (s) { out.dx += s.dx; out.dy += s.dy; } }
  return out;
}

/** `box`, laid out at `top`, is about to be slid by `dy` as a whole. What was set moving inside it a moment ago counted that way too, and would go it twice. `read`: when the place of `box` was read. */
export function carry(box: HTMLElement, top: number, dy: number, read = 0): void {
  const inside = [...fresh].filter(([el, s]) => s.n > read && el !== box && box.contains(el));
  for (const [el, s] of inside) {
    if (inside.some(([other]) => other !== el && other.contains(el))) continue;
    const stood = s.stoodAt?.(box), to = s.dy - (stood === undefined ? dy : stood - top);
    land(el);
    if (Math.abs(s.dx) >= 0.5 || Math.abs(to) >= 0.5) s.again(s.dx, to);
  }
}
