// Keyboard helpers for the kit's menus, lists and grids, so they behave like the system's own:
//  - typeahead: type the first letters of an item to move to it (NSMenu, Windows menus and list views all do this);
//  - list stepping: ArrowUp / ArrowDown / Home / End through a vertical list;
//  - grid stepping: the four arrows, Home and End through rows and columns of cards (Finder's icon view, the WAI-ARIA grid keys).
// Pure functions over labels, indexes and boxes: the components pass them in, so tests need no DOM.

/** Folds case and accents so "é" finds "Équipe" and "s" finds "Settings". */
const fold = (s: string): string => s.normalize("NFD").replace(/\p{M}+/gu, "").toLocaleLowerCase().trimStart();

type KeyLike = Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey"> & { isComposing?: boolean };

/**
 * The character a key press adds to a typeahead search, or null when the press is not one: a shortcut (Ctrl, ⌘ or
 * Alt held), a named key (Enter, ArrowDown, Dead …), an IME composition, a control character, or Space (which
 * presses the focused item).
 */
export function typeaheadChar(e: KeyLike): string | null {
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return null;
  const k = e.key;
  if (typeof k !== "string" || [...k].length !== 1 || k === " " || /\p{C}/u.test(k)) return null;
  return k;
}

/**
 * The index a typeahead query lands on among `labels`, or -1 when nothing matches. `from` is the current index (-1
 * for none).
 *  - One character moves to the next item that starts with it, wrapping, so pressing "s" again goes on to the next "s".
 *  - Several characters ("se") keep the current item while it still matches, else move to the next match.
 *  - The same letter typed quickly ("sss") first looks for that exact prefix, then cycles through the items with
 *    that initial, as native lists do.
 */
export function matchTypeahead(labels: readonly string[], query: string, from: number): number {
  const q = fold(query);
  const n = labels.length;
  if (!q || !n) return -1;
  const items = labels.map(fold);
  const find = (needle: string, start: number): number => {
    for (let i = 0; i < n; i++) {
      const at = (((start + i) % n) + n) % n;
      if (items[at]!.startsWith(needle)) return at;
    }
    return -1;
  };
  const chars = [...q];
  if (chars.length === 1) return find(q, from + 1);
  const exact = find(q, Math.max(0, from));
  if (exact >= 0 || chars.some((c) => c !== chars[0])) return exact;
  return find(chars[0]!, from + 1);
}

/** Characters typed within `timeoutMs` of each other join into one typeahead query (500 ms, as in WAI-ARIA's examples). */
export function createTypeahead(timeoutMs = 500, now: () => number = () => Date.now()) {
  let query = "";
  let last = -Infinity;
  return {
    /** Adds a character and returns the whole query. */
    push(ch: string): string {
      const t = now();
      if (t - last > timeoutMs) query = "";
      last = t;
      query += ch;
      return query;
    },
    reset(): void { query = ""; last = -Infinity; },
  };
}

/**
 * Where a key moves in a vertical list of `count` items: ArrowDown and ArrowUp one step (stopping at the ends, or
 * wrapping when `loop`), Home to the first, End to the last. Null for any other key, or an empty list.
 */
export function listStep(key: string, index: number, count: number, loop = false): number | null {
  if (count <= 0) return null;
  const last = count - 1;
  const i = Math.min(index, last);
  switch (key) {
    case "Home": return 0;
    case "End": return last;
    case "ArrowDown": return i < 0 ? 0 : i >= last ? (loop ? 0 : last) : i + 1;
    case "ArrowUp": return i < 0 ? last : i === 0 ? (loop ? last : 0) : i - 1;
    default: return null;
  }
}

/** A cell's box, as `getBoundingClientRect()` gives it. */
export interface GridRect { readonly left: number; readonly top: number; readonly width: number; readonly height: number }

export interface GridStepOptions {
  /** Cells per row, for a grid whose column count is known. */
  columns?: number;
  /**
   * The cells' measured boxes, in item order, for a grid that reflows (`repeat(auto-fill, …)`, wrapping flex): cells whose
   * vertical centres fall inside one band are a row, read by their horizontal position. Used when `columns` is not set.
   */
  rects?: readonly GridRect[];
  /** Right-to-left: ArrowLeft moves forward and ArrowRight back, and a row starts at its right end. */
  rtl?: boolean;
  /** Ctrl (or ⌘) is held: Home and End go to the first and last cell of the grid instead of the row. */
  ctrl?: boolean;
  /** ArrowLeft and ArrowRight carry on into the previous or next row at a row's ends, as reading order does (the default); false stops there. */
  wrap?: boolean;
}

const GRID_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"]);

/** Rows of cell indexes in reading order. One row when nothing says where the cells are. */
function gridRows(count: number, columns: number, rects: readonly GridRect[] | undefined, rtl: boolean): number[][] {
  const all = Array.from({ length: count }, (_, i) => i);
  if (columns > 0) {
    const rows: number[][] = [];
    for (let i = 0; i < count; i += columns) rows.push(all.slice(i, i + columns));
    return rows;
  }
  if (!rects) return [all];
  const midY = (i: number) => rects[i]!.top + rects[i]!.height / 2;
  const midX = (i: number) => rects[i]!.left + rects[i]!.width / 2;
  const rows: number[][] = [];
  let bottom = -Infinity; // the bottom edge of this row's shortest cell: a cell centred above it belongs to the row
  for (const i of [...all].sort((a, b) => midY(a) - midY(b) || a - b)) {
    const end = rects[i]!.top + rects[i]!.height;
    if (rows.length && midY(i) <= bottom) { rows[rows.length - 1]!.push(i); bottom = Math.min(bottom, end); }
    else { rows.push([i]); bottom = end; }
  }
  for (const row of rows) row.sort((a, b) => (rtl ? midX(b) - midX(a) : midX(a) - midX(b)) || a - b);
  return rows;
}

/**
 * Where a key moves focus in a grid of `count` cells, for a roving tab stop (the WAI-ARIA grid keys):
 *  - ArrowRight / ArrowLeft: the next or previous cell in reading order, carrying on across a row's end unless `wrap` is
 *    false (mirrored when `rtl`);
 *  - ArrowDown / ArrowUp: the cell below or above, in the same column with `columns` or the nearest by horizontal centre
 *    with `rects`; the last cell when the row below is shorter; no move from the bottom or top row;
 *  - Home / End: the first or last cell of the row, or of the grid with `ctrl`.
 * `index` -1 means no cell yet: forward keys (ArrowRight, ArrowDown, Home) land on the first cell, the others on the last; a
 * stale index past the end counts as the last cell. Returns null for any other key, or an empty grid, so the caller lets
 * the key through; at an edge it returns `index` itself, so the caller still keeps the key from scrolling the page.
 */
export function gridStep(key: string, index: number, count: number, options: GridStepOptions = {}): number | null {
  if (count <= 0 || !GRID_KEYS.has(key)) return null;
  const columns = Math.floor(options.columns ?? 0);
  const rects = columns > 0 || !options.rects || options.rects.length < count ? undefined : options.rects;
  const rows = gridRows(count, columns, rects, !!options.rtl);
  const order = rows.flat();
  const first = order[0]!, last = order[order.length - 1]!;
  const next = options.rtl ? "ArrowLeft" : "ArrowRight";
  if (index < 0) return key === next || key === "ArrowDown" || key === "Home" ? first : last;
  const i = Math.min(index, count - 1);
  const r = rows.findIndex((row) => row.includes(i));
  const row = rows[r]!;
  const c = row.indexOf(i);
  switch (key) {
    case "Home": return options.ctrl ? first : row[0]!;
    case "End": return options.ctrl ? last : row[row.length - 1]!;
    case "ArrowLeft":
    case "ArrowRight": {
      const step = key === next ? 1 : -1;
      if (options.wrap === false) return row[Math.max(0, Math.min(row.length - 1, c + step))]!;
      return order[Math.max(0, Math.min(order.length - 1, order.indexOf(i) + step))]!;
    }
    default: {
      const to = rows[r + (key === "ArrowDown" ? 1 : -1)];
      if (!to) return i;
      if (!rects) return to[Math.min(c, to.length - 1)]!;
      const x = (k: number) => rects[k]!.left + rects[k]!.width / 2;
      return to.reduce((best, k) => (Math.abs(x(k) - x(i)) < Math.abs(x(best) - x(i)) ? k : best), to[0]!);
    }
  }
}
