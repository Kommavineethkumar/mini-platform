// Labs, Ask from where it asked (browse.html#ask-where), round forty-eight: a pointer to an asking chip scrolled out of the
// Browser's own tab strip. Round forty-six put the calm shield mark on a background tab whose card waits; with many tabs that chip
// can sit outside the strip's scrolled view, so the pulse the hub promises ("a background pane shows a pulse on its tab") is never
// seen. When one is out of view, a small pointer sits at that edge of the strip and names it; pressing it only scrolls the strip
// so the chip shows (and moves focus to it). It never brings the tab to the front, never answers a request and changes no grant.
// Pure: ui/AskEdge.tsx measures the strip and feeds it.

/** One chip's horizontal box, in the same coordinates as the view. */
export type ChipBox = { id: string; left: number; right: number };
/** The strip's visible box. */
export type ViewBox = { left: number; right: number };
export type EdgeSide = "left" | "right";

/** A pointer at one edge: the asking tabs out of view on that side, the one a press shows, and what the pointer says. */
export type AskEdge = { side: EdgeSide; ids: string[]; reveal: string; label: string };

/** Half a pixel either way still counts as in view, so rounding never shows a pointer for a chip that is plainly there. */
const SLACK = 0.5;

/**
 * Which side a chip is out of view on, or null when it is wholly in view. A chip cut at both edges (wider than the strip) goes
 * by its middle.
 */
export function outSide(view: ViewBox, chip: Pick<ChipBox, "left" | "right">): EdgeSide | null {
  const cutLeft = chip.left < view.left - SLACK;
  const cutRight = chip.right > view.right + SLACK;
  if (!cutLeft && !cutRight) return null;
  if (cutLeft && cutRight) return (chip.left + chip.right) / 2 < (view.left + view.right) / 2 ? "left" : "right";
  return cutLeft ? "left" : "right";
}

/** What a pointer says: the one tab's own sentence, or how many tabs on that side are asking. */
export function edgeLabel(side: EdgeSide, lines: readonly string[]): string {
  if (lines.length === 1) return `Show the asking tab to the ${side}: ${lines[0]}`;
  return `Show the nearest of ${lines.length} asking tabs to the ${side}`;
}

/**
 * The pointers for a strip: for each side, the asking chips that are not wholly in view there. `lines` holds only the tabs whose
 * mark the strip draws (round forty-six's `stripAsking`: never the tab in front), so a chip without a line is never counted.
 * A press shows the nearest one: on the left the one closest to the left edge, on the right the one closest to the right edge.
 */
export function askEdges(view: ViewBox, chips: readonly ChipBox[], lines: Readonly<Record<string, string>>): { left: AskEdge | null; right: AskEdge | null } {
  const sides: Record<EdgeSide, ChipBox[]> = { left: [], right: [] };
  for (const c of chips) {
    if (!Object.hasOwn(lines, c.id)) continue;
    const side = outSide(view, c);
    if (side) sides[side].push(c);
  }
  const edge = (side: EdgeSide): AskEdge | null => {
    const out = sides[side];
    if (out.length === 0) return null;
    // Left to right on screen, so the label lists the tabs in strip order and the nearest is at the matching end.
    const sorted = [...out].sort((a, b) => a.left - b.left);
    const nearest = side === "left" ? sorted[sorted.length - 1] : sorted[0];
    if (!nearest) return null;
    return { side, ids: sorted.map((c) => c.id), reveal: nearest.id, label: edgeLabel(side, sorted.map((c) => lines[c.id] ?? "")) };
  };
  return { left: edge("left"), right: edge("right") };
}

/**
 * How far to scroll the strip so the chip is wholly in view, clear of the pointer that sits over that edge (`pad`). Negative
 * scrolls left. Zero when it already is.
 */
export function revealDelta(view: ViewBox, chip: Pick<ChipBox, "left" | "right">, pad: number): number {
  // Prefer the edge that is actually clipped. In a narrow strip, make room for the whole chip before padding.
  const inset = Math.max(0, Math.min(pad, (view.right - view.left) - (chip.right - chip.left)));
  const side = outSide(view, chip);
  if (side === "left" || (!side && chip.left < view.left + inset)) return chip.left - view.left - inset;
  if (side === "right" || (!side && chip.right > view.right - inset)) return chip.right - view.right + inset;
  return 0;
}

/** A key for the pointers, so the strip re-renders only when what they show changes. */
export function edgesKey(e: { left: AskEdge | null; right: AskEdge | null }): string {
  const one = (x: AskEdge | null) => (x ? `${x.ids.join(",")}>${x.reveal}|${x.label}` : "");
  return `${one(e.left)}#${one(e.right)}`;
}
