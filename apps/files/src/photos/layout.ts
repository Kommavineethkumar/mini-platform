// Go through photos (Labs): photos in rows that fill the width, every one in its own shape, and which part of them is near the view.
// Only numbers go in and come out, so thousands of photos are laid out in a few milliseconds. Pure.

export interface Cell { /** The place in the list of units. */ index: number; x: number; w: number }
export interface Row { kind: "row"; top: number; height: number; cells: Cell[] }
export interface Heading { kind: "day"; top: number; height: number; day: number }
export type Band = Row | Heading;
export interface Layout { bands: Band[]; height: number; /** For each unit, the band it stands in. */ rowOf: number[] }

export interface Measures { width: number; /** The height rows aim for. */ row: number; gap: number; heading: number; /** Between two days. */ between: number }
/** The narrowest and the widest shape a photo is given; what is longer still is cut at its ends in the rows, never in the large view. */
export const SHAPE = { least: 0.5, most: 3.2 };
export const shapeOf = (w: number | undefined, h: number | undefined): number => w && h ? Math.min(SHAPE.most, Math.max(SHAPE.least, w / h)) : 4 / 3;

/** Break one day into rows. A row is closed where its height comes nearest to the one aimed for. */
function rowsOf(shapes: readonly number[], { width, row, gap }: Measures): { from: number; to: number; height: number }[] {
  const rows: { from: number; to: number; height: number }[] = [];
  const high = (sum: number, count: number) => (width - gap * (count - 1)) / sum;
  let from = 0, sum = 0;
  for (let i = 0; i < shapes.length; i++) {
    const shape = shapes[i] ?? 1, with_ = high(sum + shape, i - from + 1);
    if (i > from && with_ < row) {
      const without = high(sum, i - from);
      // Close it before this one when that is nearer to the height aimed for.
      if (without - row < row - with_ || with_ < row * 0.7) { rows.push({ from, to: i, height: without }); from = i; sum = shape; continue; }
      rows.push({ from, to: i + 1, height: with_ }); from = i + 1; sum = 0; continue;
    }
    sum += shape;
  }
  // The last row is not stretched to the edge, unless it nearly reaches it.
  if (from < shapes.length) { const whole = high(sum, shapes.length - from); rows.push({ from, to: shapes.length, height: whole <= row * 1.25 ? whole : row }); }
  return rows;
}

/** `days`: how many units each day has; `shapes`: the width of each unit against its height, day after day. */
export function layOut(days: readonly number[], shapes: readonly number[], m: Measures): Layout {
  const bands: Band[] = [], rowOf: number[] = [];
  if (m.width <= 0) return { bands, height: 0, rowOf };
  let top = 0, start = 0;
  for (const [day, count] of days.entries()) {
    if (day) top += m.between;
    bands.push({ kind: "day", top, height: m.heading, day });
    top += m.heading;
    for (const { from, to, height } of rowsOf(shapes.slice(start, start + count), m)) {
      const cells: Cell[] = [], tall = Math.round(height);
      let x = 0;
      for (let i = from; i < to; i++) {
        const w = (shapes[start + i] ?? 1) * height;
        // Whole pixels, with what rounding leaves over going to the next one, so the right edge stays straight.
        cells.push({ index: start + i, x: Math.round(x), w: Math.round(x + w) - Math.round(x) });
        x += w + m.gap;
        rowOf[start + i] = bands.length;
      }
      bands.push({ kind: "row", top, height: tall, cells });
      top += tall + m.gap;
    }
    top -= m.gap;
    start += count;
  }
  return { bands, height: Math.max(0, top), rowOf };
}

/** The first band that ends after `y`. */
export function bandAt(bands: readonly Band[], y: number): number {
  let low = 0, high = bands.length;
  while (low < high) { const mid = (low + high) >> 1, band = bands[mid]; if (band && band.top + band.height <= y) low = mid + 1; else high = mid; }
  return low;
}
/** The bands near the view: `from` up to, not with, `to`. */
export function nearView(bands: readonly Band[], top: number, height: number, spare: number): { from: number; to: number } {
  const from = bandAt(bands, top - spare);
  let to = from;
  while (to < bands.length && (bands[to]?.top ?? 0) < top + height + spare) to++;
  return { from, to };
}
/** The day whose photos stand at `y`. */
export function dayAt(bands: readonly Band[], y: number): number {
  for (let i = Math.min(bandAt(bands, y), bands.length - 1); i >= 0; i--) { const band = bands[i]; if (band?.kind === "day" && band.top <= y) return band.day; }
  return 0;
}
/** The unit one row up or down that stands nearest under the middle of this one. */
export function besideRow(layout: Layout, index: number, step: 1 | -1): number {
  const at = layout.rowOf[index], own = at === undefined ? undefined : layout.bands[at];
  if (at === undefined || own?.kind !== "row") return index;
  const cell = own.cells.find((one) => one.index === index), middle = cell ? cell.x + cell.w / 2 : 0;
  for (let i = at + step; i >= 0 && i < layout.bands.length; i += step) {
    const band = layout.bands[i];
    if (band?.kind !== "row") continue;
    return band.cells.reduce((best, one) => Math.abs(one.x + one.w / 2 - middle) < Math.abs(best.x + best.w / 2 - middle) ? one : best, band.cells[0] ?? { index, x: 0, w: 0 }).index;
  }
  return index;
}

/** How `count` photos of one shape stand side by side as large as they can in a box; `label` is the room under each. */
export function gridFor(count: number, shape: number, width: number, height: number, gap: number, label: number, atLeast = 180): { columns: number; w: number; h: number } {
  // In a narrow view two still stand beside each other, or there is nothing to compare.
  const least = Math.min(atLeast, Math.max(60, Math.floor((width - gap) / 2)));
  let best = { columns: 1, w: 0, h: 0 };
  for (let columns = 1; columns <= count; columns++) {
    const rows = Math.ceil(count / columns), room = (width - gap * (columns - 1)) / columns, tall = (height - gap * (rows - 1)) / rows - label;
    const w = Math.min(room, tall * shape);
    if (w > best.w + 0.5) best = { columns, w: Math.floor(w), h: Math.floor(w / shape) };
  }
  if (Math.max(best.w, best.h) >= least || count < 2) return best;
  // Too many to show at once: they keep a size worth looking at and the rest is scrolled to.
  const columns = Math.max(1, Math.min(count, Math.floor((width + gap) / (least + gap)))), w = Math.min(least * 1.6, Math.floor((width - gap * (columns - 1)) / columns));
  return { columns, w, h: Math.floor(w / shape) };
}
