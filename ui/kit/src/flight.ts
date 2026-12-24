// One motion at a time per element, shared by the kit's in-flow motion (listMotion.ts, unfold.ts) so that two of them
// never pull on the same row: whoever comes second ends the first and carries on from where the row was drawn. Internal
// to the kit, not exported from its index.

/** The motion each element is in now, with the function that ends it. */
const moving = new WeakMap<Element, () => void>();

/** End the motion `el` is in, if any: it is then simply as it is laid out. */
export function land(el: Element): void { moving.get(el)?.(); }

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
  };
  const stop = () => { done(); try { anim.cancel(); } catch { /* already gone */ } };
  moving.set(el, stop);
  anim.onfinish = done;
  anim.oncancel = done;
  // A hidden window sends no animation events; timers still fire.
  timer = setTimeout(done, Number(opts.duration) + Number(opts.delay ?? 0) + 120) as unknown as number;
}
