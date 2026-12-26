// Where each part goes on the disk space map: a squarified treemap (Bruls, Huizing and van Wijk), so area is size and tiles stay
// close to square, and which tile an arrow key leads to. Numbers in, numbers out. Pure.

export interface Rect { x: number; y: number; w: number; h: number }
export interface Placed extends Rect { id: string }

/** Tiles smaller than this in either direction can be neither seen nor pressed: they are named under the map instead of drawn. */
export const MIN_SIDE = 9;

/** The longest side over the shortest one of the worst tile, when `row` (areas) is laid along a side of length `side`. */
function worst(row: readonly number[], side: number): number {
  const sum = row.reduce((a, b) => a + b, 0);
  const thick = sum / side;
  return Math.max(...row.map((a) => { const long = a / thick; return Math.max(long / thick, thick / long); }));
}

/** Rectangles for `items`, largest first, that fill `box` and are as large as their value. Nothing without a value or without room. */
export function treemap(items: readonly { id: string; value: number }[], box: Rect): Placed[] {
  const left = items.filter((i) => i.value > 0).sort((a, b) => b.value - a.value || (a.id < b.id ? -1 : 1));
  const total = left.reduce((s, i) => s + i.value, 0);
  if (!total || box.w <= 0 || box.h <= 0) return [];
  const scale = (box.w * box.h) / total;
  const out: Placed[] = [];
  let { x, y, w, h } = box;
  while (left.length) {
    const side = Math.min(w, h);
    const row: { id: string; area: number }[] = [];
    // One more tile joins the row for as long as that makes its worst tile squarer.
    while (left.length) {
      const next = left[0].value * scale, areas = row.map((r) => r.area);
      if (row.length && worst([...areas, next], side) > worst(areas, side)) break;
      row.push({ id: left[0].id, area: next });
      left.shift();
    }
    const thick = Math.min(row.reduce((s, r) => s + r.area, 0) / side, Math.max(w, h));
    let at = 0;
    for (const r of row) {
      const long = r.area / thick;
      out.push(w >= h ? { id: r.id, x, y: y + at, w: thick, h: long } : { id: r.id, x: x + at, y, w: long, h: thick });
      at += long;
    }
    if (w >= h) { x += thick; w -= thick; } else { y += thick; h -= thick; }
    if (w <= 0 || h <= 0) break;
  }
  return out;
}

/** The same tiles with a gap between them, and without those too small to draw. */
export function drawn(placed: readonly Placed[], gap: number): Placed[] {
  return placed.map((p) => ({ id: p.id, x: p.x + gap / 2, y: p.y + gap / 2, w: p.w - gap, h: p.h - gap })).filter((p) => p.w >= MIN_SIDE && p.h >= MIN_SIDE);
}

export type Way = "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown";
const WAYS = new Set<string>(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]);

/** The tile a key leads to from `from`: the nearest one in that direction, first those beside it. Null where the key leads nowhere. */
export function nextTile(tiles: readonly Placed[], from: string, key: string): string | null {
  if (key === "Home") return tiles[0]?.id ?? null;
  if (key === "End") return tiles[tiles.length - 1]?.id ?? null;
  const a = tiles.find((t) => t.id === from);
  if (!a || !WAYS.has(key)) return null;
  const across = key === "ArrowLeft" || key === "ArrowRight", back = key === "ArrowLeft" || key === "ArrowUp";
  // Along the direction of the key, and across it.
  const span = (t: Rect, along: boolean): [number, number] => (across === along ? [t.x, t.x + t.w] : [t.y, t.y + t.h]);
  const [a0, a1] = span(a, true), [c0, c1] = span(a, false);
  let best: { id: string; far: number } | null = null;
  for (const t of tiles) {
    if (t.id === from) continue;
    const [b0, b1] = span(t, true), [d0, d1] = span(t, false);
    const ahead = back ? a0 - b1 : b0 - a1;
    if (ahead < -1) continue;
    const beside = Math.min(c1, d1) - Math.max(c0, d0);
    // A tile that is not beside this one is only taken when none is; among those beside it, the one with its start nearest.
    const far = Math.max(0, ahead) * 4 + (beside > 0 ? Math.abs(d0 - c0) * 0.5 : 100_000 - beside);
    if (!best || far < best.far) best = { id: t.id, far };
  }
  return best?.id ?? null;
}
