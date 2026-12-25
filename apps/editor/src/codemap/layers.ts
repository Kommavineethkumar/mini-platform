// A layered layout, top to bottom: boxes in rows so that lines run down, ordered within a row so that few of them cross, each as
// near what it is joined to as the room allows, and an empty lane kept wherever a line passes a row. Pure, and the same every time.

export interface Item { w: number; h: number; /** A line's way in at the top or out at the bottom: it has no size and stands in a row of its own. */ port?: "top" | "bottom"; /** Where a port wants to be among the others. */ key?: number }
export interface Room { /** Between boxes in a row. */ gapX: number; /** Between rows. */ gapY: number; /** Rows are not made wider than this, where the lines allow. */ maxW: number; /** Lines run straight for this long before they pass a row, clear of the names over its boxes. */ lead?: number }
export interface Layers {
  /** The top left corner of each box; a port is a point. */
  at: { x: number; y: number }[];
  /** For each line, the points it goes through between its two boxes, in its own direction. */
  via: [number, number][][];
  /** The lines that lead back up. */
  up: boolean[];
  w: number; h: number;
}
/** Between the edge of a frame and its first or last row, where lines come in or leave there. */
export const WAY = 22;
const LANE = 14, SWEEPS = 10, SETTLES = 6;

/** An order in which as few lines as possible lead back up: what is only left first, what is only reached last, else what leaves most. */
export function reading(n: number, edges: readonly (readonly [number, number])[]): number[] {
  const out = Array.from({ length: n }, () => [] as number[]), into = Array.from({ length: n }, () => [] as number[]);
  for (const [a, b] of edges) if (a !== b) { out[a]?.push(b); into[b]?.push(a); }
  const o = out.map((x) => x.length), i = into.map((x) => x.length), left = new Set(Array.from({ length: n }, (_, k) => k)), head: number[] = [], tail: number[] = [];
  const take = (v: number) => { left.delete(v); for (const u of out[v] ?? []) i[u] = (i[u] ?? 0) - 1; for (const u of into[v] ?? []) o[u] = (o[u] ?? 0) - 1; };
  while (left.size) {
    let moved = true;
    while (moved) {
      moved = false;
      for (const v of [...left].reverse()) if (o[v] === 0 && (i[v] ?? 0) > 0) { tail.push(v); take(v); moved = true; }
      for (const v of [...left]) if (i[v] === 0) { head.push(v); take(v); moved = true; }
    }
    let best = -1, most = Number.NEGATIVE_INFINITY;
    for (const v of left) { const d = (o[v] ?? 0) - (i[v] ?? 0); if (d > most) { most = d; best = v; } }
    if (best >= 0) { head.push(best); take(best); }
  }
  return [...head, ...tail.reverse()];
}

/** Middles as near the wanted ones as the room between them allows, keeping their order (pool adjacent violators). */
function settle(wanted: readonly number[], sep: readonly number[], weight: readonly number[]): number[] {
  const off: number[] = [], sum: number[] = [], heft: number[] = [], count: number[] = [];
  let acc = 0;
  wanted.forEach((w, i) => {
    acc += i ? sep[i] ?? 0 : 0;
    off.push(acc);
    sum.push((w - acc) * (weight[i] ?? 1)); heft.push(weight[i] ?? 1); count.push(1);
    while (sum.length > 1 && (sum.at(-2) ?? 0) / (heft.at(-2) ?? 1) > (sum.at(-1) ?? 0) / (heft.at(-1) ?? 1)) {
      const s = sum.pop() ?? 0, h = heft.pop() ?? 0, c = count.pop() ?? 0, k = sum.length - 1;
      sum[k] = (sum[k] ?? 0) + s; heft[k] = (heft[k] ?? 0) + h; count[k] = (count[k] ?? 0) + c;
    }
  });
  const out: number[] = [];
  sum.forEach((s, b) => { const mean = s / (heft[b] ?? 1); for (let k = 0; k < (count[b] ?? 0); k++) out.push(mean + (off[out.length] ?? 0)); });
  return out;
}

/** `known`: the order the boxes are read in, when it was settled before; else it is worked out from the lines. */
export function layers(items: readonly Item[], edges: readonly (readonly [number, number])[], room: Room, known?: readonly number[]): Layers {
  const n = items.length, ports = items.some((i) => i.port);
  if (!n) return { at: [], via: edges.map(() => []), up: [], w: 0, h: 0 };
  const real = items.flatMap((it, i) => (it.port ? [] : [i])), inner = edges.filter(([a, b]) => !items[a]?.port && !items[b]?.port);
  const slot = new Map(real.map((v, i) => [v, i])), order = known ?? reading(real.length, inner.map(([a, b]) => [slot.get(a) ?? 0, slot.get(b) ?? 0] as const)).map((i) => real[i] ?? 0), place = new Map(order.map((v, i) => [v, i]));
  // Every line as it is laid out: down. One that leads back up is turned round here and turned back at the end.
  const down = edges.map(([a, b]): { a: number; b: number; turned: boolean } => {
    const pa = items[a]?.port, pb = items[b]?.port, turned = pa === "bottom" || pb === "top" || (!pa && !pb && (place.get(a) ?? 0) > (place.get(b) ?? 0));
    return turned ? { a: b, b: a, turned } : { a, b, turned };
  });
  const joined = new Set(down.flatMap(({ a, b }) => (a === b ? [] : [a, b])));

  // Rows: each box under everything that uses it, one row further down when a row is full.
  const row = new Array<number>(n).fill(0), wide: number[] = [], put = (v: number, from: number) => {
    let r = from;
    const w = (items[v]?.w ?? 0) + room.gapX;
    while ((wide[r] ?? 0) > 0 && (wide[r] ?? 0) + w > room.maxW + room.gapX) r++;
    wide[r] = (wide[r] ?? 0) + w; row[v] = r;
  };
  for (const v of order) if (joined.has(v)) put(v, Math.max(1, ...down.flatMap((e) => (e.b === v && !items[e.a]?.port && e.a !== v ? [(row[e.a] ?? 0) + 1] : []))));
  // One that uses others comes down next to them when there is room, so its line is short.
  for (const v of [...order].reverse()) {
    if (!joined.has(v) || down.some((e) => e.b === v && !items[e.a]?.port)) continue;
    const to = down.flatMap((e) => (e.a === v && !items[e.b]?.port ? [row[e.b] ?? 0] : [])), w = (items[v]?.w ?? 0) + room.gapX;
    for (let r = Math.min(...to, 1e9) - 1; to.length && r > (row[v] ?? 0); r--) if ((wide[r] ?? 0) + w <= room.maxW + room.gapX) { wide[row[v] ?? 0] = (wide[row[v] ?? 0] ?? 0) - w; wide[r] = (wide[r] ?? 0) + w; row[v] = r; break; }
  }
  let last = Math.max(0, ...real.map((v) => (joined.has(v) ? row[v] ?? 0 : 0)));
  // What is joined to nothing here stands below in rows of its own.
  const loose = real.filter((v) => !joined.has(v));
  if (loose.length) { last++; let w = 0; for (const v of loose) { const add = (items[v]?.w ?? 0) + room.gapX; if (w > 0 && w + add > room.maxW + room.gapX) { last++; w = 0; } row[v] = last; w += add; } }
  items.forEach((it, i) => { if (it.port) row[i] = it.port === "top" ? 0 : last + 1; });
  const rows: number[][] = Array.from({ length: last + 2 }, () => []);
  for (const v of [...order, ...items.flatMap((it, i) => (it.port ? [i] : []))]) rows[row[v] ?? 0]?.push(v);

  // A lane in every row a line passes. Lines to the same box share theirs: they mean the same from there on.
  const lanes = new Map<string, number>();
  const width = items.map((i) => i.w), up: number[][] = items.map(() => []), dn: number[][] = items.map(() => []), chains: number[][] = [];
  const tie = (a: number, b: number) => { if (!dn[a]?.includes(b)) { dn[a]?.push(b); up[b]?.push(a); } };
  for (const { a, b, turned } of down) {
    const chain: number[] = [];
    if (a !== b) {
      let prev = a;
      for (let r = (row[a] ?? 0) + 1; r < (row[b] ?? 0); r++) {
        const key = `${turned} ${b} ${r}`;
        let d = lanes.get(key);
        if (d === undefined) { d = width.length; lanes.set(key, d); width.push(0); up.push([]); dn.push([]); rows[r]?.push(d); }
        tie(prev, d); chain.push(d); prev = d;
      }
      tie(prev, b);
    }
    chains.push(chain);
  }
  const pos: number[] = [], index = (r: readonly number[]) => r.forEach((v, i) => { pos[v] = i; });
  // Ports that know where they lead keep that order, and the rest follows them.
  const fixed = (r: number): boolean => ports && (r === 0 || r === rows.length - 1) && (rows[r]?.length ?? 0) > 0 && (rows[r] ?? []).every((v) => items[v]?.key !== undefined);
  for (const [r, list] of rows.entries()) { if (fixed(r)) list.sort((a, b) => (items[a]?.key ?? 0) - (items[b]?.key ?? 0)); index(list); }
  const crossings = (): number => {
    let c = 0;
    for (const r of rows) for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) for (const x of dn[r[i] ?? 0] ?? []) for (const y of dn[r[j] ?? 0] ?? []) if ((pos[x] ?? 0) > (pos[y] ?? 0)) c++;
    return c;
  };
  const sort = (r: number, near: number[][]) => {
    if (fixed(r)) return;
    const list = rows[r] ?? [], key = new Map(list.map((v) => { const to = near[v] ?? []; return [v, to.length ? to.reduce((s, u) => s + (pos[u] ?? 0), 0) / to.length : pos[v] ?? 0]; }));
    list.sort((a, b) => (key.get(a) ?? 0) - (key.get(b) ?? 0) || (pos[a] ?? 0) - (pos[b] ?? 0));
    index(list);
  };
  let best = rows.map((r) => [...r]), fewest = crossings();
  for (let s = 0; s < SWEEPS && fewest > 0; s++) {
    if (s % 2 === 0) for (let r = 1; r < rows.length; r++) sort(r, up); else for (let r = rows.length - 2; r >= 0; r--) sort(r, dn);
    const now = crossings();
    if (now < fewest) { fewest = now; best = rows.map((r) => [...r]); }
  }
  // Two neighbours change places where that leaves fewer crossings: what the sweeps can't see.
  for (const [r, list] of best.entries()) { rows[r] = list; index(list); }
  for (let again = fewest > 0 && width.length < 400, round = 0; again && round < 4; round++) {
    again = false;
    for (const [r, list] of rows.entries()) if (!fixed(r)) for (let i = 0; i + 1 < list.length; i++) {
      const a = list[i] ?? 0, b = list[i + 1] ?? 0, cross = (x: number, y: number) => { let c = 0; for (const near of [up, dn]) for (const p of near[x] ?? []) for (const q of near[y] ?? []) if ((pos[p] ?? 0) > (pos[q] ?? 0)) c++; return c; };
      if (cross(a, b) > cross(b, a)) { list[i] = b; list[i + 1] = a; pos[a] = i + 1; pos[b] = i; again = true; }
    }
  }

  // Where they stand: packed, then drawn towards what they are joined to. At the end a lane pulls harder, so long lines run straight.
  const mid: number[] = [], lane = (v: number) => v >= n || !!items[v]?.port;
  const seps = rows.map((r) => r.map((v, i) => { const u = r[i - 1]; return u === undefined ? 0 : ((width[u] ?? 0) + (width[v] ?? 0)) / 2 + (lane(u) && lane(v) ? LANE : lane(u) || lane(v) ? Math.min(room.gapX, LANE + 6) : room.gapX); }));
  rows.forEach((r, k) => { let x = 0; const all = (seps[k] ?? []).reduce((s, g) => s + g, 0); r.forEach((v, i) => { x += seps[k]?.[i] ?? 0; mid[v] = x - all / 2; }); });
  const pull = (r: number, sides: number[][][], heavy = 1) => {
    const list = rows[r] ?? [], want = list.map((v) => { const to = sides.flatMap((s) => s[v] ?? []); return to.length ? to.reduce((s, u) => s + (mid[u] ?? 0), 0) / to.length : mid[v] ?? 0; });
    settle(want, seps[r] ?? [], list.map((v) => (v >= n ? heavy : 1))).forEach((x, i) => { mid[list[i] ?? 0] = x; });
  };
  for (let s = 0; s < SETTLES; s++) { for (let r = 1; r < rows.length; r++) pull(r, [up]); for (let r = rows.length - 2; r >= 0; r--) pull(r, [dn]); }
  for (let r = 0; r < rows.length; r++) pull(r, [up, dn], 4);
  // What stands loose is under the middle of the rest.
  if (loose.length && joined.size) {
    const under = new Set(loose), span = (vs: readonly number[]) => { const l = Math.min(...vs.map((v) => (mid[v] ?? 0) - (width[v] ?? 0) / 2)), r = Math.max(...vs.map((v) => (mid[v] ?? 0) + (width[v] ?? 0) / 2)); return (l + r) / 2; };
    const middle = span(rows.flat().filter((v) => !under.has(v)));
    for (const r of rows) if (r.some((v) => under.has(v))) { const own = r.filter((v) => under.has(v)), by = middle - span(own); for (const v of own) mid[v] = (mid[v] ?? 0) + by; }
  }

  const least = Math.min(...mid.map((m, v) => m - (width[v] ?? 0) / 2)), at: Layers["at"] = [], top: number[] = [], foot: number[] = [];
  const inTop = items.some((i) => i.port === "top"), outFoot = items.some((i) => i.port === "bottom");
  let y = inTop ? WAY : 0, right = 0, h = y;
  rows.forEach((r, k) => {
    const boxes = r.filter((v) => v < n && !items[v]?.port), tall = Math.max(0, ...boxes.map((v) => items[v]?.h ?? 0));
    top[k] = y; foot[k] = y + tall;
    for (const v of r) { right = Math.max(right, (mid[v] ?? 0) + (width[v] ?? 0) / 2 - least); if (v < n) at[v] = { x: Math.round((mid[v] ?? 0) - (width[v] ?? 0) / 2 - least), y: Math.round(y + (tall - (items[v]?.h ?? 0)) / 2) }; }
    if (boxes.length) { h = y + tall; y += tall + room.gapY; }
  });
  // Ways in and out are on the edge itself.
  items.forEach((it, i) => { const p = at[i]; if (it.port && p) p.y = it.port === "top" ? 0 : h + WAY; });
  const via = chains.map((chain, e) => { const pts = chain.flatMap((d, i): [number, number][] => { const k = (row[down[e]?.a ?? 0] ?? 0) + 1 + i, x = Math.round((mid[d] ?? 0) - least); return top[k] === foot[k] ? [] : [[x, Math.round((top[k] ?? 0) - (room.lead ?? 0))], [x, Math.round(foot[k] ?? 0)]]; }); return down[e]?.turned ? pts.reverse() : pts; });
  return { at, via, up: down.map((d) => d.turned), w: Math.round(right), h: Math.round(h + (outFoot ? WAY : 0)) };
}
