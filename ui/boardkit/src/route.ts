// How each cable runs: a plain curve where the way is clear, and otherwise through the gaps between the cards, so that none passes
// behind a card and few cross. Plain arithmetic: it needs no page, and the same boxes always give the same cables.
import { crosses } from "./place";
import type { Link, Rect } from "./types";

export type Point = [x: number, y: number];
/** `i` is the link's place in the list. `pts` runs from end to end; `d` is the same line as an SVG path, with round corners. */
export interface Cable { i: number; pts: Point[]; d: string }

const LANE = 15, TURN = 26, GAP = 23, PER_UNIT = 0.12;

interface Box extends Rect { id: string }
interface Edge { i: number; from: string; to: string; kind: string; p: Rect; q: Rect }
interface Way { pts: Point[]; d: string; curve: boolean }

/** Whether the box around p-q comes within `m` of `b`. For an upright or level line that is the line itself. */
const hits = (p: Point, q: Point, b: Rect, m: number): boolean =>
  Math.max(p[0], q[0]) > b.x - m && Math.min(p[0], q[0]) < b.x + b.w + m && Math.max(p[1], q[1]) > b.y - m && Math.min(p[1], q[1]) < b.y + b.h + m;
const dotted = (n: Point): string => `${Number(n[0].toFixed(1))} ${Number(n[1].toFixed(1))}`;

/** Heights where a cable may meet the side of a card. */
function sideY(b: Rect): number[] {
  const middle = b.y + Math.min(b.h / 2, 52);
  return b.h > 110 ? [middle, middle - 22, middle + 22] : [middle];
}

/** The curve that reads best when nothing is in its way. `i` and `j` move its two ends along the cards. */
function curve(p: Rect, q: Rect, i: number, j: number): Way {
  const dx = q.x + q.w / 2 - (p.x + p.w / 2), dy = q.y + q.h / 2 - (p.y + p.h / 2);
  let a: Point, b: Point, c: Point, d: Point;
  if (Math.abs(dx) >= 60 && (Math.abs(dy) < 120 || Math.abs(dx) >= Math.abs(dy) * 0.8)) { // side to side
    const right = dx > 0;
    a = [right ? p.x + p.w + 3 : p.x - 3, p.y + Math.min(p.h / 2, 52) + i * 22];
    d = [right ? q.x - 13 : q.x + q.w + 13, q.y + Math.min(q.h / 2, 52) + j * 22];
    const m = (a[0] + d[0]) / 2;
    b = [m, a[1]]; c = [m, d[1]];
  } else {
    const down = dy > 0;
    a = [p.x + p.w / 2 + i * 44, down ? p.y + p.h + 7 : p.y - 3];
    d = [q.x + q.w / 2 + j * 44, down ? q.y - 13 : q.y + q.h + 18];
    const m = (a[1] + d[1]) / 2;
    b = [a[0], m]; c = [d[0], m];
  }
  const at = (t: number, k: 0 | 1): number => { const u = 1 - t; return u * u * u * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t * t * t * d[k]; };
  return { pts: Array.from({ length: 15 }, (_, n): Point => [at(n / 14, 0), at(n / 14, 1)]), d: `M${dotted(a)}C${dotted(b)} ${dotted(c)} ${dotted(d)}`, curve: true };
}
/** Straight pieces with their corners rounded. */
function rounded(pts: Point[]): string {
  let d = `M${dotted(pts[0])}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [a, b, c] = [pts[i - 1], pts[i], pts[i + 1]], before = Math.hypot(b[0] - a[0], b[1] - a[1]), after = Math.hypot(c[0] - b[0], c[1] - b[1]), r = Math.min(20, before / 2, after / 2);
    const toward = (z: Point, length: number): Point => [b[0] + ((z[0] - b[0]) / (length || 1)) * r, b[1] + ((z[1] - b[1]) / (length || 1)) * r];
    d += `L${dotted(toward(a, before))}Q${dotted(b)} ${dotted(toward(c, after))}`;
  }
  return `${d}L${dotted(pts[pts.length - 1])}`;
}

/** Whether the box around p-q comes within `m` of `(bx, by, bx + bw, by + bh)`. */
const hitsRaw = (px: number, py: number, qx: number, qy: number, bx: number, by: number, bx2: number, by2: number, m: number): boolean =>
  Math.max(px, qx) > bx - m && Math.min(px, qx) < bx2 + m && Math.max(py, qy) > by - m && Math.min(py, qy) < by2 + m;

/** How much the piece p-q gets in the way of another cable. Cables from one card, or into one, may share a line when `share` is set. */
function clash(p: Point, q: Point, other: Point[], share: boolean): number {
  const px = p[0], py = p[1], qx = q[0], qy = q[1];
  const pMinX = Math.min(px, qx), pMaxX = Math.max(px, qx);
  const pMinY = Math.min(py, qy), pMaxY = Math.max(py, qy);
  const level = Math.abs(py - qy) < 0.5, upright = Math.abs(px - qx) < 0.5;
  const e0 = other[0], eLast = other[other.length - 1];
  const nearEnd0 = pMaxX > e0[0] - 26 && pMinX < e0[0] + 26 && pMaxY > e0[1] - 26 && pMinY < e0[1] + 26;
  const nearEnd1 = pMaxX > eLast[0] - 26 && pMinX < eLast[0] + 26 && pMaxY > eLast[1] - 26 && pMinY < eLast[1] + 26;
  const nearEither = nearEnd0 || nearEnd1;
  const along = (length: number, apart: number): number => (length <= 1 ? 0 : share && apart < 1 ? length * 0.15 : 80 + length * 3);
  let sum = 0;
  for (let i = 1; i < other.length; i++) {
    const a = other[i - 1], b = other[i];
    const ax = a[0], ay = a[1], bx = b[0], by = b[1];
    const aMinX = Math.min(ax, bx), aMaxX = Math.max(ax, bx);
    const aMinY = Math.min(ay, by), aMaxY = Math.max(ay, by);
    if (pMaxX < aMinX - LANE || pMinX > aMaxX + LANE || pMaxY < aMinY - LANE || pMinY > aMaxY + LANE) continue;
    const levelToo = Math.abs(ay - by) < 0.5, uprightToo = Math.abs(ax - bx) < 0.5;
    if (level && levelToo && Math.abs(py - ay) < LANE - 1) sum += along(Math.min(pMaxX, aMaxX) - Math.max(pMinX, aMinX), Math.abs(py - ay));
    else if (upright && uprightToo && Math.abs(px - ax) < LANE - 1) sum += along(Math.min(pMaxY, aMaxY) - Math.max(pMinY, aMinY), Math.abs(px - ax));
    else if (crosses(p, q, a, b)) sum += (share ? 70 : 150) + (nearEither ? 90 : 0);
    else if (!share && ((level && uprightToo) || (upright && levelToo)) && hitsRaw(px, py, qx, qy, aMinX, aMinY, aMaxX, aMaxY, 0.5)) sum += 75; // touches
  }
  return sum;
}

/** A list that gives back its cheapest entry first (flat parallel arrays avoid per-push tuple allocation). */
class Queue {
  private costs: number[] = [];
  private keys: number[] = [];
  lastCost = 0;
  get size(): number { return this.keys.length; }
  push(cost: number, key: number): void {
    const cs = this.costs, ks = this.keys;
    let i = ks.length;
    cs.push(cost); ks.push(key);
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (cs[up] <= cost) break;
      cs[i] = cs[up]; ks[i] = ks[up];
      i = up;
    }
    cs[i] = cost; ks[i] = key;
  }
  popKey(): number {
    const cs = this.costs, ks = this.keys;
    const firstKey = ks[0];
    this.lastCost = cs[0];
    const lastCost = cs.pop() as number;
    const lastKey = ks.pop() as number;
    const len = ks.length;
    if (len) {
      let i = 0;
      for (;;) {
        let next = (i << 1) + 1;
        if (next >= len) break;
        if (next + 1 < len && cs[next + 1] < cs[next]) next++;
        if (lastCost <= cs[next]) break;
        cs[i] = cs[next]; ks[i] = ks[next];
        i = next;
      }
      cs[i] = lastCost; ks[i] = lastKey;
    }
    return firstKey;
  }
}

const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;
const dirOf = (dx: number, dy: number): number => DIRS.findIndex((d) => d[0] === dx && d[1] === dy);
/** A place where a cable can leave or reach a card, and which way it goes from there. */
interface Port { x: number; y: number; dx: number; dy: number; cost: number }
/** A line leaves right at the card's edge and stops short of the next card, where its arrowhead goes. A card's shadow sits below it. */
function ports(b: Rect, leaving: boolean): Port[] {
  const sides = sideY(b).flatMap((y, n) => [[b.x + b.w, y, 1, 0, n * 9], [b.x, y, -1, 0, n * 9]]);
  const ends = [0, -44, 44].flatMap((d, n) => [[b.x + b.w / 2 + d, b.y, 0, -1, 6 + n * 7], [b.x + b.w / 2 + d, b.y + b.h, 0, 1, 6 + n * 7]]);
  return [...sides, ...ends].map(([x, y, dx, dy, cost]) => ({ x: x + dx * (leaving ? 3 : 13), y: y + dy * (leaving ? (dy > 0 ? 7 : 3) : dy > 0 ? 18 : 13), dx, dy, cost }));
}

/** The lines a cable may run along, three on every side of every card, with what is blocked by a card. */
class Grid {
  readonly xs: number[]; readonly ys: number[];
  readonly rows: number; readonly cols: number;
  readonly blocked: Uint8Array; readonly noRight: Uint8Array; readonly noDown: Uint8Array;
  readonly nearRight: Uint8Array; readonly nearDown: Uint8Array;
  constructor(readonly cards: Box[]) {
    const lines = (near: (b: Box) => number[]): number[] => {
      const all = cards.flatMap(near).sort((a, b) => a - b);
      return all.filter((v, i) => i === 0 || v - all[i - 1] >= 2);
    };
    const around = (from: number, size: number): number[] => [-1, 0, 1].flatMap((n) => [from - GAP + n * LANE, from + size + GAP + n * LANE]);
    this.xs = lines((b) => [...around(b.x, b.w), b.x + b.w / 2 - 44, b.x + b.w / 2, b.x + b.w / 2 + 44]);
    this.ys = lines((b) => [...around(b.y, b.h), ...sideY(b)]);
    const { xs, ys } = this, rows = ys.length, cols = xs.length, size = cols * rows;
    this.rows = rows; this.cols = cols;
    this.blocked = new Uint8Array(size); this.noRight = new Uint8Array(size); this.noDown = new Uint8Array(size);
    this.nearRight = new Uint8Array(size); this.nearDown = new Uint8Array(size);
    for (const b of cards) {
      const bx = b.x, by = b.y, bx2 = bx + b.w, by2 = by + b.h;
      for (let i = 0; i < cols; i++) {
        const x = xs[i], xNext = i + 1 < cols ? xs[i + 1] : x;
        if (xNext <= bx - 11 && x <= bx - 11) continue;
        if (x >= bx2 + 11) break;
        const base = i * rows;
        const xInBlock = x > bx - 7 && x < bx2 + 7;
        const rightXHit5 = i + 1 < cols && xNext > bx - 5 && x < bx2 + 5;
        const rightXHit11 = i + 1 < cols && xNext > bx - 11 && x < bx2 + 11;
        const downXHit5 = x > bx - 5 && x < bx2 + 5;
        const downXHit11 = x > bx - 11 && x < bx2 + 11;
        for (let j = 0; j < rows; j++) {
          const y = ys[j], yNext = j + 1 < rows ? ys[j + 1] : y;
          if (yNext <= by - 11 && y <= by - 11) continue;
          if (y >= by2 + 11) break;
          const n = base + j;
          if (xInBlock && y > by - 7 && y < by2 + 11) this.blocked[n] = 1;
          if (rightXHit5 && y > by - 5 && y < by2 + 5) this.noRight[n] = 1;
          if (rightXHit11 && y > by - 11 && y < by2 + 11) this.nearRight[n] = 1;
          if (j + 1 < rows) {
            if (downXHit5 && yNext > by - 5 && y < by2 + 5) this.noDown[n] = 1;
            if (downXHit11 && yNext > by - 11 && y < by2 + 11) this.nearDown[n] = 1;
          }
        }
      }
    }
  }
  at(n: number): Point { return [this.xs[(n / this.rows) | 0], this.ys[n % this.rows]]; }
  /** The next point in a direction, or -1 when a card or the edge is in the way. */
  step(n: number, dir: number): number {
    const rows = this.rows, i = ((n / rows) | 0) + DIRS[dir][0], j = (n % rows) + DIRS[dir][1];
    if (i < 0 || j < 0 || i >= this.cols || j >= rows) return -1;
    const to = i * rows + j, first = dir < 2 ? n : to;
    return this.blocked[to] || (DIRS[dir][1] ? this.noDown : this.noRight)[first] ? -1 : to;
  }
  /** The first free point straight out of a port, or -1. */
  out(port: Port, own: (id: string) => boolean): number {
    const { xs, ys } = this, nearest = (l: number[], v: number): number => l.reduce((best, x, i) => (Math.abs(x - v) < Math.abs(l[best] - v) ? i : best), 0);
    const across = port.dx !== 0, line = across ? xs : ys, way = across ? port.dx : port.dy, from = across ? port.x : port.y, fixed = across ? nearest(ys, port.y) : nearest(xs, port.x);
    for (let k = way > 0 ? 0 : line.length - 1; k >= 0 && k < line.length; k += way) {
      const n = across ? k * ys.length + fixed : fixed * ys.length + k;
      if ((line[k] - from) * way < 4 || this.blocked[n]) continue;
      const to = this.at(n);
      return this.cards.some((b) => hits([port.x, port.y], to, b, own(b.id) ? 1 : 5)) ? -1 : n;
    }
    return -1;
  }
}

/** The most cards, or cables, that are laid with care. */
const MANY = 40;
/** How much looking for a better way a board gets, counted in steps so that every device stops at the same one. A full board stays under it. */
const PATIENCE = 8_000_000;
const TRIES: readonly Point[] = [[0, 0], [0, 1], [0, -1], [1, 0], [-1, 0], [1, 1], [-1, -1], [1, -1], [-1, 1]];

export function route(links: readonly Link[], at: ReadonlyMap<string, Rect>): Cable[] {
  const cards: Box[] = [...at].map(([id, b]) => ({ id, ...b }));
  const edges = links.flatMap((l, i): Edge[] => { const p = at.get(l[0]), q = at.get(l[1]); return p && q && l[0] !== l[1] ? [{ i, from: l[0], to: l[1], kind: l[2] ?? "flow", p, q }] : []; });
  if (!edges.length) return [];
  // More than any board an agent can send (pasted copies, or a frame made to be slow) is not worth a long search: straight there.
  if (edges.length > MANY || cards.length > MANY) return edges.map((e) => { const { pts, d } = curve(e.p, e.q, 0, 0); return { i: e.i, pts, d }; });
  const grid = new Grid(cards), laid = new Map<Edge, Way>();
  const share = (a: Edge, b: Edge): boolean => (a.from === b.from || a.to === b.to) && a.kind === b.kind;

  /** What it costs to meet a card where another cable already does. */
  const meet = (e: Edge, [x, y]: Point, card: string, leaving: boolean): number => {
    let sum = 0;
    for (const [o, way] of laid) if (o !== e) for (const [id, end, out] of [[o.from, way.pts[0], true], [o.to, way.pts[way.pts.length - 1], false]] as const)
      if (id === card && Math.abs(end[0] - x) < 30 && Math.abs(end[1] - y) < 20) sum += out === leaving && o.kind === e.kind ? 4 : 70;
    return sum;
  };
  let work = 0;
  const pieces = (e: Edge, pts: Point[]): number => {
    let sum = 0;
    work += pts.length * (cards.length + laid.size * 3);
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i - 1], q = pts[i];
      sum += Math.hypot(q[0] - p[0], q[1] - p[1]) * PER_UNIT;
      for (const b of cards) if (b.id !== e.from && b.id !== e.to && hits(p, q, b, 4)) sum += 900;
      for (const [o, way] of laid) if (o !== e) sum += clash(p, q, way.pts, share(e, o));
    }
    return sum;
  };
  const price = (e: Edge, way: Way): number =>
    pieces(e, way.pts) + meet(e, way.pts[0], e.from, true) + meet(e, way.pts[way.pts.length - 1], e.to, false) + (way.curve ? 0 : TURN * (way.pts.length - 2));

  const numCells = grid.cols * grid.rows;
  const bestBuf = new Float64Array(numCells * 4);
  const fromBuf = new Int32Array(numCells * 4);
  const knownBuf = new Float64Array(numCells * 2);
  const hasGoalBuf = new Uint8Array(numCells);

  /** The cheapest way through the gaps. The search runs over grid points, each with the direction it was reached in. */
  function seek(e: Edge): Way | null {
    const own = (id: string): boolean => id === e.from || id === e.to;
    const others: { pts: Point[]; share: boolean; minX: number; maxX: number; minY: number; maxY: number }[] = [];
    for (const [o, way] of laid) {
      if (o === e) continue;
      let minX = Number.POSITIVE_INFINITY, maxX = Number.NEGATIVE_INFINITY;
      let minY = Number.POSITIVE_INFINITY, maxY = Number.NEGATIVE_INFINITY;
      for (const pt of way.pts) {
        if (pt[0] < minX) minX = pt[0];
        if (pt[0] > maxX) maxX = pt[0];
        if (pt[1] < minY) minY = pt[1];
        if (pt[1] > maxY) maxY = pt[1];
      }
      others.push({ pts: way.pts, share: share(e, o), minX: minX - LANE, maxX: maxX + LANE, minY: minY - LANE, maxY: maxY + LANE });
    }
    const { xs, ys, rows, nearRight, nearDown } = grid;
    const workStep = cards.length + others.length * 3;
    knownBuf.fill(-1);
    const piece = (n: number, to: number): number => {
      const first = Math.min(n, to);
      const isVert = Math.abs(to - n) === 1;
      const key = (first << 1) | (isVert ? 1 : 0);
      const had = knownBuf[key];
      if (had >= 0) return had;
      const fi = (first / rows) | 0, fj = first % rows;
      const x1 = xs[fi], y1 = ys[fj];
      const x2 = isVert ? x1 : xs[fi + 1], y2 = isVert ? ys[fj + 1] : y1;
      work += workStep;
      const dist = isVert ? y2 - y1 : x2 - x1;
      const near = isVert ? nearDown[first] : nearRight[first];
      let sum = dist * (near ? 0.2 : PER_UNIT); // keep some air
      if (others.length) {
        const p: Point = [x1, y1], q: Point = [x2, y2];
        for (let k = 0; k < others.length; k++) {
          const o = others[k];
          if (x2 < o.minX || x1 > o.maxX || y2 < o.minY || y1 > o.maxY) continue;
          sum += clash(p, q, o.pts, o.share);
        }
      }
      knownBuf[key] = sum;
      return sum;
    };
    bestBuf.fill(Number.POSITIVE_INFINITY);
    fromBuf.fill(-1);
    hasGoalBuf.fill(0);
    const queue = new Queue();
    const starts = new Map<number, Port>(), goals = new Map<number, { dir: number; port: Port; cost: number }[]>();
    for (const port of ports(e.p, true)) {
      const n = grid.out(port, own);
      if (n < 0) continue;
      const key = n * 4 + dirOf(port.dx, port.dy), cost = port.cost + meet(e, [port.x, port.y], e.from, true) + pieces(e, [[port.x, port.y], grid.at(n)]);
      if (cost < bestBuf[key]) { bestBuf[key] = cost; starts.set(key, port); queue.push(cost, key); }
    }
    for (const port of ports(e.q, false)) {
      const n = grid.out(port, own);
      if (n < 0) continue;
      hasGoalBuf[n] = 1;
      goals.set(n, [...(goals.get(n) ?? []), { dir: dirOf(-port.dx, -port.dy), port, cost: port.cost + meet(e, [port.x, port.y], e.to, false) + pieces(e, [grid.at(n), [port.x, port.y]]) }]);
    }
    let low = Number.POSITIVE_INFINITY, end = -1, reached: Port | undefined;
    while (queue.size) {
      const key = queue.popKey();
      const cost = queue.lastCost;
      work += 1;
      if (cost >= low) break;
      if (cost > bestBuf[key]) continue;
      const n = key >> 2, dir = key & 3;
      if (hasGoalBuf[n]) {
        for (const goal of goals.get(n)!) {
          if ((goal.dir ^ dir) === 2) continue; // never straight back
          const sum = cost + (goal.dir === dir ? 0 : TURN) + goal.cost;
          if (sum < low) { low = sum; end = key; reached = goal.port; }
        }
      }
      for (let d = 0; d < 4; d++) {
        const to = (d ^ dir) === 2 ? -1 : grid.step(n, d);
        if (to < 0) continue;
        const sum = cost + (d === dir ? 0 : TURN) + piece(n, to), next = (to << 2) | d;
        if (sum < bestBuf[next]) { bestBuf[next] = sum; fromBuf[next] = key; starts.delete(next); queue.push(sum, next); }
      }
    }
    if (!reached) return null;
    const pts: Point[] = [[reached.x, reached.y]];
    for (let key = end; key >= 0; key = fromBuf[key]) {
      pts.push(grid.at(key >> 2));
      const port = starts.get(key);
      if (port) { pts.push([port.x, port.y]); break; }
    }
    pts.reverse();
    const square = (p: Point, q: Point): void => { for (const k of [0, 1] as const) if (Math.abs(p[k] - q[k]) < 2.5) p[k] = q[k]; }; // the small join between a port and the grid
    square(pts[0], pts[1]); square(pts[pts.length - 1], pts[pts.length - 2]);
    const corners = pts.reduce<Point[]>((out, b, i) => {
      const a = out[out.length - 1], c = pts[i + 1], straight = a && c && ([0, 1] as const).some((k) => Math.abs(a[k] - b[k]) < 0.5 && Math.abs(b[k] - c[k]) < 0.5);
      if (!straight) out.push(b);
      return out;
    }, []);
    return { pts: corners, d: rounded(corners), curve: false };
  }

  const length = (e: Edge): number => Math.abs(e.p.x - e.q.x) + Math.abs(e.p.y - e.q.y);
  const lay = (e: Edge): string => {
    let way: Way | undefined, low = Number.POSITIVE_INFINITY;
    for (const [i, j] of TRIES) { const c = curve(e.p, e.q, i, j), sum = price(e, c) + (Math.abs(i) + Math.abs(j)) * 6; if (sum < low - 1e-6) { low = sum; way = c; } }
    if (work < PATIENCE && low > length(e) * PER_UNIT + 45) { const round = seek(e); if (round && price(e, round) < low) way = round; }
    laid.set(e, way as Way);
    return (way as Way).d;
  };

  const order = [...edges].sort((a, b) => length(a) - length(b) || a.i - b.i);
  let best = new Map<Edge, Way>(), low = Number.POSITIVE_INFINITY;
  const better = (): boolean => {
    const sum = order.reduce((s, e) => s + price(e, laid.get(e) as Way), 0);
    if (sum >= low - 1e-6) return false;
    low = sum; best = new Map(laid);
    return true;
  };
  for (let pass = 0; pass < 3 && (!pass || work < PATIENCE); pass++) {
    let same = true;
    for (const e of order) { const was = laid.get(e)?.d; laid.delete(e); if (lay(e) !== was) same = false; }
    better();
    if (same) break;
  }
  // Two cables still in each other's way: take both out and lay them again in the other order.
  const inTheWay = (a: Edge, b: Edge): boolean => { const p = (best.get(a) as Way).pts, q = (best.get(b) as Way).pts; return p.some((pt, k) => k > 0 && clash(p[k - 1], pt, q, share(a, b)) >= 60); };
  for (let n = 0, again = true; again && n < 2; n++) {
    again = false;
    for (const a of order) for (const b of order) {
      if (work > PATIENCE || a === b || !inTheWay(a, b)) continue;
      laid.clear();
      for (const [e, way] of best) laid.set(e, way);
      laid.delete(a); laid.delete(b);
      lay(a); lay(b);
      laid.delete(a); lay(a);
      if (better()) again = true;
    }
  }
  return edges.map((e) => { const { pts, d } = best.get(e) as Way; return { i: e.i, pts, d }; });
}
