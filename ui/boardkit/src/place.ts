// Where each card goes: a column and a row, so that work reads from left to right and few links cross. The same board always gives the
// same places. A board has at most 14 cards and 24 links, so a small search is enough.
import type { Measure } from "./card";
import { NARROW, pillOf } from "./labels";
import type { Link, Part, Rect } from "./types";

export type Cell = readonly [col: number, row: number];
export type Cells = ReadonlyMap<string, Cell>;

const ROWS = 5, COLS = 6, STARTS = 7;
type Point = readonly [number, number];

const side = (p: Point, q: Point, r: Point): number => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
/** Whether the lines a-b and c-d cross, not counting ends that touch. */
export const crosses = (a: Point, b: Point, c: Point, d: Point): boolean => side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;

/** Aside links hang below the main line and may point anywhere. */
const aside = (l: Link): boolean => l[2] === "side" || l[2] === "suggest";
interface Board { ids: string[]; kind: Map<string, string>; links: Link[]; hangs: Set<string>; groups: string[][] }

function boardOf(parts: readonly Part[], all: readonly Link[]): Board {
  const kind = new Map(parts.map((p) => [p.id, p.kind])), links = all.filter((l) => kind.has(l[0]) && kind.has(l[1]) && l[0] !== l[1]);
  const hangs = new Set(parts.map((p) => p.id).filter((id) => { const own = links.filter((l) => l[0] === id || l[1] === id); return own.length > 0 && own.every(aside); }));
  const groups = [...new Set(parts.flatMap((p) => p.group || []))].map((g) => parts.filter((p) => p.group === g).map((p) => p.id));
  return { ids: parts.map((p) => p.id), kind, links, hangs, groups };
}

interface FastBoard {
  n: number;
  ids: string[];
  idToIdx: Map<string, number>;
  isOption: Uint8Array;
  topPenalty: Uint8Array;
  linkA: Int32Array;
  linkB: Int32Array;
  linkAside: Uint8Array;
  groups: Int32Array[];
}

function compileBoard(board: Board): FastBoard {
  const { ids, kind, links, hangs, groups } = board;
  const n = ids.length;
  const idToIdx = new Map<string, number>();
  const isOption = new Uint8Array(n);
  const topPenalty = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const id = ids[i];
    idToIdx.set(id, i);
    const k = kind.get(id);
    if (k === "option" || k === "pick") isOption[i] = 1;
    let pen = 0;
    if (k === "out" || k === "suggestion") pen += 2;
    if (hangs.has(id)) pen += 2;
    topPenalty[i] = pen;
  }
  const m = links.length;
  const linkA = new Int32Array(m);
  const linkB = new Int32Array(m);
  const linkAside = new Uint8Array(m);
  for (let i = 0; i < m; i++) {
    const l = links[i];
    linkA[i] = idToIdx.get(l[0]) ?? -1;
    linkB[i] = idToIdx.get(l[1]) ?? -1;
    if (aside(l)) linkAside[i] = 1;
  }
  const fastGroups: Int32Array[] = [];
  for (const g of groups) {
    const arr: number[] = [];
    for (const id of g) {
      const idx = idToIdx.get(id);
      if (idx !== undefined) arr.push(idx);
    }
    fastGroups.push(Int32Array.from(arr));
  }
  return { n, ids, idToIdx, isOption, topPenalty, linkA, linkB, linkAside, groups: fastGroups };
}

function fastCost(fb: FastBoard, xs: Int32Array, ys: Int32Array): number {
  const { n, isOption, topPenalty, linkA, linkB, linkAside, groups } = fb;
  let width = 0, height = 0;
  for (let i = 0; i < n; i++) {
    const x = xs[i], y = ys[i];
    if (x > width) width = x;
    if (y > height) height = y;
  }
  let sum = Math.max(0, width - 3) * 0.8 + Math.max(0, width - 4) * 4 + height * 1.5;
  const m = linkA.length;
  for (let i = 0; i < m; i++) {
    const ai = linkA[i], bi = linkB[i];
    const ax = xs[ai], ay = ys[ai], bx = xs[bi], by = ys[bi];
    const dx = bx - ax, dy = by - ay;
    const left = Math.min(ax, bx), right = Math.max(ax, bx);
    const top = Math.min(ay, by), bottom = Math.max(ay, by);
    sum += (dx < 0 ? -dx : dx) + (dy < 0 ? -dy : dy) * 1.15;
    if (!linkAside[i]) sum += dx < 0 ? 2.5 - dx : dx === 0 ? (dy < 0 ? 2 : 0.4) : 0;
    const denom = dx * dx + dy * dy || 1;
    for (let k = 0; k < n; k++) {
      if (k === ai || k === bi) continue;
      const px = xs[k], py = ys[k];
      if (px >= left && px <= right && py >= top && py <= bottom) {
        const t = ((px - ax) * dx + (py - ay) * dy) / denom;
        if (t > 0.05 && t < 0.95) {
          const ex = px - ax - t * dx, ey = py - ay - t * dy;
          if (ex * ex + ey * ey < 0.1296) sum += 2.4; // 0.36 * 0.36
        }
      }
    }
    for (let j = 0; j < i; j++) {
      const ci = linkA[j], di = linkB[j];
      if (ai === ci || ai === di || bi === ci || bi === di) continue;
      const cx = xs[ci], cy = ys[ci], ddx = xs[di], ddy = ys[di];
      const s1 = dx * (cy - ay) - dy * (cx - ax);
      const s2 = dx * (ddy - ay) - dy * (ddx - ax);
      if ((s1 > 0 && s2 < 0) || (s1 < 0 && s2 > 0)) {
        const cdx = ddx - cx, cdy = ddy - cy;
        const s3 = cdx * (ay - cy) - cdy * (ax - cx);
        const s4 = cdx * (by - cy) - cdy * (bx - cx);
        if ((s3 > 0 && s4 < 0) || (s3 < 0 && s4 > 0)) sum += 4;
      }
    }
  }
  let lastX = -1, lastY = -1;
  for (let i = 0; i < n; i++) {
    const x = xs[i], y = ys[i];
    if (isOption[i]) {
      if (lastX >= 0) {
        const odx = x - lastX, ody = y - lastY;
        sum += ((odx < 0 ? -odx : odx) + (ody < 0 ? -ody : ody) * 1.4 - 1) * 0.9;
      }
      lastX = x;
      lastY = y;
    }
    if (y === 0) sum += topPenalty[i];
    sum += y * 0.12;
  }
  for (let g = 0; g < groups.length; g++) {
    const own = groups[g];
    const ownLen = own.length;
    if (ownLen === 0) continue;
    let left = 1e9, right = -1e9, top = 1e9, bottom = -1e9;
    for (let k = 0; k < ownLen; k++) {
      const idx = own[k], x = xs[idx], y = ys[idx];
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
    let inside = -ownLen;
    for (let k = 0; k < n; k++) {
      const x = xs[k], y = ys[k];
      if (x >= left && x <= right && y >= top && y <= bottom) inside++;
    }
    sum += inside * 9 + ((right - left + 1) * (bottom - top + 1) - ownLen) * 0.6;
  }
  return sum;
}

/** How hard a placing is to read; lower is better. The weights were settled by looking at boards. */
function cost(board: Board, at: ReadonlyMap<string, Cell>): number {
  const fb = compileBoard(board);
  const xs = new Int32Array(fb.n), ys = new Int32Array(fb.n);
  for (let i = 0; i < fb.n; i++) {
    const c = at.get(fb.ids[i]) as Cell;
    xs[i] = c[0];
    ys[i] = c[1];
  }
  return fastCost(fb, xs, ys);
}

/** The longest run of links, which becomes the top row. */
function longest(from: readonly string[], next: (id: string) => string[]): string[] {
  const known = new Map<string, string[]>();
  const walk = (id: string, seen: ReadonlySet<string>): string[] => {
    const had = known.get(id);
    if (had) return had;
    let best = [id];
    for (const n of next(id)) if (!seen.has(n)) { const way = [id, ...walk(n, new Set([...seen, n]))]; if (way.length > best.length) best = way; }
    known.set(id, best);
    return best;
  };
  return from.reduce<string[]>((best, id) => { const way = walk(id, new Set([id])); return way.length > best.length ? way : best; }, []);
}

/** A first placing by rule: the longest run along the top, and every other card under one that it is linked to. */
function start({ ids, kind, links }: Board): Map<string, Cell> {
  const at = new Map<string, Cell>(), used = new Set<string>();
  const put = (id: string, col: number, row: number): void => { while (used.has(`${col},${row}`)) row++; at.set(id, [col, row]); used.add(`${col},${row}`); };
  const apart = (id: string): boolean => {
    const k = kind.get(id);
    return k === "suggestion" || k === "out" || (k === "outside" && links.filter((l) => l[0] === id || l[1] === id).length < 2);
  };
  const next = (id: string): string[] => links.filter((l) => l[0] === id && !aside(l) && !apart(l[1])).map((l) => l[1]);
  const main = ids.filter((id) => !apart(id));
  let top = longest(main, next);
  if (top.length >= 2) top.forEach((id, i) => { put(id, i, 0); });
  else {
    const per = Math.max(3, Math.min(COLS, Math.ceil(main.length / (main.length > 6 ? 2 : 1))));
    main.forEach((id, i) => { put(id, i % per, Math.floor(i / per)); });
    top = main;
  }
  const wide = Math.max(4, top.length), columns = (l: Link[], end: 0 | 1): number[] => l.filter((x) => at.has(x[end])).map((x) => (at.get(x[end]) as Cell)[0]);
  const under = (id: string, link: Link): void => {
    let [col, row] = at.get(link[0] === id ? link[1] : link[0]) as Cell;
    const before = columns(links.filter((l) => l[1] === id), 0), after = columns(links.filter((l) => l[0] === id), 1);
    if (before.length && after.length && Math.min(...after) - Math.max(...before) > 1) col = Math.round((Math.min(...after) + Math.max(...before)) / 2);
    const leads = link[1] === id && next(id).some((n) => !at.has(n)); // more follows it, so it moves on to the right
    row = Math.max(1, row + (leads ? 0 : 1));
    const spots = [[leads ? 1 : 0, row], [-1, row], [1, row], [0, row + 1], [1, row + 1], [-1, row + 1]].map(([d, r]): Cell => [col + d, r]);
    const [c, r] = spots.find((s) => s[0] >= 0 && s[0] < wide && !used.has(`${s[0]},${s[1]}`)) ?? [col, row];
    put(id, c, r);
  };
  let left = ids.filter((id) => !at.has(id));
  while (left.length) {
    const later: string[] = [];
    for (const id of left) { const link = links.find((l) => (l[0] === id && at.has(l[1])) || (l[1] === id && at.has(l[0]))); if (link) under(id, link); else later.push(id); }
    if (later.length === left.length) { // linked to nothing placed: the next free column of the second row, then try the rest again
      let col = 0;
      while (used.has(`${col},1`)) col++;
      put(later.shift() as string, col, 1);
    }
    left = later;
  }
  return at;
}

/** Move one card, or swap two, for as long as that reads better. Only the cards in `free` may move. */
function improve(board: Board, at: Map<string, Cell>, free: readonly string[], compiled?: FastBoard): number {
  const fb = compiled ?? compileBoard(board);
  const xs = new Int32Array(fb.n), ys = new Int32Array(fb.n);
  for (let i = 0; i < fb.n; i++) {
    const c = at.get(fb.ids[i]) as Cell;
    xs[i] = c[0];
    ys[i] = c[1];
  }
  const isFree = new Uint8Array(fb.n);
  const freeIdx = new Int32Array(free.length);
  let freeLen = 0;
  for (let i = 0; i < free.length; i++) {
    const idx = fb.idToIdx.get(free[i]);
    if (idx !== undefined) {
      isFree[idx] = 1;
      freeIdx[freeLen++] = idx;
    }
  }
  const grid = new Int32Array(COLS * ROWS);
  let now = fastCost(fb, xs, ys);
  for (let round = 0; round < 60; round++) {
    let low = now - 1e-6;
    let bestId = -1, bestCol = 0, bestRow = 0, bestOther = -1, bestWasX = 0, bestWasY = 0;
    grid.fill(-1);
    for (let i = 0; i < fb.n; i++) {
      const gx = xs[i], gy = ys[i];
      if (gx >= 0 && gx < COLS && gy >= 0 && gy < ROWS) grid[gx * ROWS + gy] = i;
    }
    for (let fi = 0; fi < freeLen; fi++) {
      const idx = freeIdx[fi];
      const wasX = xs[idx], wasY = ys[idx];
      for (let col = 0; col < COLS; col++) {
        const colBase = col * ROWS;
        for (let row = 0; row < ROWS; row++) {
          const other = grid[colBase + row];
          if (other === idx || (other >= 0 && !isFree[other])) continue;
          xs[idx] = col;
          ys[idx] = row;
          if (other >= 0) {
            xs[other] = wasX;
            ys[other] = wasY;
          }
          const sum = fastCost(fb, xs, ys);
          if (sum < low) {
            low = sum;
            bestId = idx;
            bestCol = col;
            bestRow = row;
            bestOther = other;
            bestWasX = wasX;
            bestWasY = wasY;
          }
          if (other >= 0) {
            xs[other] = col;
            ys[other] = row;
          }
          xs[idx] = wasX;
          ys[idx] = wasY;
        }
      }
    }
    if (bestId < 0) break;
    xs[bestId] = bestCol;
    ys[bestId] = bestRow;
    if (bestOther >= 0) {
      xs[bestOther] = bestWasX;
      ys[bestOther] = bestWasY;
    }
    now = low;
  }
  for (let i = 0; i < fb.n; i++) {
    const prev = at.get(fb.ids[i]) as Cell;
    if (prev[0] !== xs[i] || prev[1] !== ys[i]) at.set(fb.ids[i], [xs[i], ys[i]]);
  }
  return now;
}

/** Cards that were there before stay where they are. Each new one takes the free cell that reads best. */
function add(board: Board, keep: Cells): Map<string, Cell> {
  const at = new Map<string, Cell>(), fresh = board.ids.filter((id) => !keep.has(id));
  for (const id of board.ids) { const c = keep.get(id); if (c) at.set(id, c); }
  const used = new Set([...at.values()].map(String));
  for (const id of fresh) {
    let best: Cell | undefined, low = Number.POSITIVE_INFINITY;
    const seen: Board = { ...board, ids: board.ids.filter((x) => at.has(x) || x === id), links: board.links.filter((l) => (at.has(l[0]) || l[0] === id) && (at.has(l[1]) || l[1] === id)) };
    const fb = compileBoard(seen);
    const xs = new Int32Array(fb.n), ys = new Int32Array(fb.n);
    const curIdx = fb.idToIdx.get(id) as number;
    for (let i = 0; i < fb.n; i++) {
      if (i === curIdx) continue;
      const c = at.get(fb.ids[i]) as Cell;
      xs[i] = c[0];
      ys[i] = c[1];
    }
    for (let col = 0; col < COLS; col++) for (let row = 0; row < ROWS; row++) {
      if (used.has(`${col},${row}`)) continue;
      xs[curIdx] = col;
      ys[curIdx] = row;
      const sum = fastCost(fb, xs, ys);
      if (sum < low) { low = sum; best = [col, row]; }
    }
    const cell: Cell = best ?? [0, Math.max(...[...at.values()].map((c) => c[1])) + 1];
    at.set(id, cell);
    used.add(`${cell}`);
  }
  improve(board, at, fresh);
  return at;
}

/** Take out columns and rows that nothing stands in. */
function close(at: ReadonlyMap<string, Cell>): Map<string, Cell> {
  const line = (n: 0 | 1): number[] => [...new Set([...at.values()].map((c) => c[n]))].sort((a, b) => a - b), cols = line(0), rows = line(1);
  return new Map([...at].map(([id, c]): [string, Cell] => [id, [cols.indexOf(c[0]), rows.indexOf(c[1])]]));
}

/** `keep` holds the cells of the picture before this change. Give it, so a change never shuffles the cards a person already knows. */
export function place(parts: readonly Part[], links: readonly Link[], keep?: Cells): Map<string, Cell> {
  const board = boardOf(parts, links), known = keep ? board.ids.filter((id) => keep.has(id)).length : 0;
  if (keep && known > 0 && known >= board.ids.length / 2) return add(board, keep);
  const first = start(board);
  if (!board.links.length && !board.groups.length) return first;
  const compiled = compileBoard(board);
  const before = cost(board, first);
  let best = first, low = before, seed = 7;
  const random = (n: number): number => { seed = (seed * 16807) % 2147483647; return Math.floor((seed / 2147483647) * n); };
  for (let t = 0; t < STARTS; t++) {
    const at = new Map([...first].map(([id, c]): [string, Cell] => [id, [Math.min(COLS - 1, c[0]), Math.min(ROWS - 1, c[1])]]));
    if (t > 0) { // after the first, begin from cards thrown down at random
      const free: Cell[] = [];
      for (let col = 0; col < 5; col++) for (let row = 0; row < 4; row++) free.push([col, row]);
      for (const id of board.ids) at.set(id, free.splice(random(free.length), 1)[0]);
    } else if (new Set([...at.values()].map(String)).size < board.ids.length) continue;
    const sum = improve(board, at, board.ids, compiled);
    if (sum < low - 1e-6) { low = sum; best = at; }
  }
  return before - low < (board.groups.length ? 1e-6 : 2) ? first : close(best); // the rule's own placing is the easiest to follow, so it stays unless another is clearly better
}

export const CARD_WIDTH = 180;
/** The cells as boxes. A row is as tall as its tallest card, and the gaps leave room for cables, and for the words on those of `links`. */
export function boxes(parts: readonly Part[], cells: Cells, height: (p: Part) => number, gap: Point = [62, 58], links: readonly Link[] = [], measure?: Measure): Map<string, Rect> {
  const left: number[] = [], wide: number[] = [];
  for (const [from, to, , words] of links) {
    const a = cells.get(from)?.[0], b = cells.get(to)?.[0];
    if (words && measure && a !== undefined && b !== undefined && Math.abs(a - b) === 1) wide[Math.min(a, b)] = Math.max(wide[Math.min(a, b)] ?? 0, Math.ceil(pillOf(words, NARROW, measure).w) + 34);
  }
  for (let c = 0, x = 0; c <= Math.max(0, ...[...cells.values()].map((v) => v[0])); c++) { left[c] = x; x += CARD_WIDTH + Math.max(gap[0], wide[c] ?? 0); }
  const tall = new Map(parts.map((p) => [p.id, height(p)])), rows: number[] = [];
  for (const p of parts) { const c = cells.get(p.id); if (c) rows[c[1]] = Math.max(rows[c[1]] ?? 0, tall.get(p.id) as number); }
  const top: number[] = [];
  for (let r = 0, y = 0; r < rows.length; r++) { top[r] = y; y += (rows[r] ?? 0) + gap[1]; }
  return new Map(parts.flatMap((p): [string, Rect][] => { const c = cells.get(p.id); return c ? [[p.id, { x: left[c[0]], y: top[c[1]], w: CARD_WIDTH, h: tall.get(p.id) as number }]] : []; }));
}
