// What the grids and the agenda hand to the kit's list motion (docs/design/design-system/motion.md, section 4).
import type { SettleOptions } from "@mini/kit";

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
