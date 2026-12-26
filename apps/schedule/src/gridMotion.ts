// What the grids and the agenda hand to the kit's list motion (docs/design/design-system/motion.md, section 4).
import { motionLevel, type SettleOptions } from "@mini/kit";
import { toMs } from "@mini/kit/src/ms";

/** Another week or month in the same grid: the smaller step, from a grid that was already on screen. */
export const REPLACED: SettleOptions = { size: "sm", opacity: 0.35 };

/**
 * A key per drawn piece of an event, for `data-flip-key`: its id and which piece it is, never its day. An event moved to
 * another day is then the same row in a new place and travels there; one that runs over midnight has a key for each day.
 * Make one per render and ask it in the order things are drawn.
 */
export function countedKeys(): (id: string) => string {
  const seen = new Map<string, number>();
  return (id) => {
    const n = seen.get(id) ?? 0;
    seen.set(id, n + 1);
    return `${id}#${n}`;
  };
}

/** Where everything stands, as one string: it changes when an event got another time and only then. */
export function placeSig(entries: readonly { value: { start: number; end: number } }[], timed: readonly { start?: number; end?: number }[] = []): string {
  return [...entries.map((e) => `${e.value.start}-${e.value.end}`), ...timed.map((t) => `${t.start}-${t.end}`)].join();
}

/** A drag was given up: what was held goes back to where it is laid out now, from `from`, where it was drawn. Without motion it is simply there. */
export function goesHome(el: HTMLElement | null | undefined, from: { left: number; top: number }): void {
  if (!el || typeof el.animate !== "function" || motionLevel() !== "full") return;
  const to = el.getBoundingClientRect(), x = from.left - to.left, y = from.top - to.top;
  if (Math.abs(x) < 1 && Math.abs(y) < 1) return;
  const cs = getComputedStyle(el);
  // Over the others on the way, as it was in the hand.
  el.animate([{ transform: `translate(${x}px, ${y}px)`, zIndex: 4 }, { transform: "none", zIndex: 4 }], { duration: toMs(cs.getPropertyValue("--dur-settle"), 320), easing: cs.getPropertyValue("--ease-settle").trim() || "cubic-bezier(.22,1,.36,1)" });  /* style-ok: as high as `.dragging` in the grid */
}
