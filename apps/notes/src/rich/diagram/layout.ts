// Where the steps of a chart stand: in ranks from its start to its end, ordered so that few lines cross, each as near as it can
// be to what it is joined to. A line that passes ranks gets a place in each, so it goes round the steps and not through them,
// and its words have a place of their own. Everything here runs downwards; flow.ts turns it for the other directions. Pure.
export interface Box { id: string; /** Across the ranks' direction, and along it. */ w: number; h: number }
export interface Wire { from: string; to: string; /** Room for its words. */ label?: { w: number; h: number }; /** At least so many ranks long. */ far?: number }
export interface Placed { at: Map<string, { x: number; y: number }>; /** For each wire, the places it passes on its way, from its start to its end. */ via: { x: number; y: number; label?: true }[][]; w: number; h: number }

interface Item { w: number; h: number; rank: number; x: number; up: number[]; down: number[] }
const GAP = 26, WIRE_GAP = 14, RANK = 38;

export function layout(boxes: readonly Box[], wires: readonly Wire[]): Placed {
  const index = new Map(boxes.map((b, i) => [b.id, i])), n = boxes.length;
  const ends = wires.map((w) => [index.get(w.from) ?? -1, index.get(w.to) ?? -1] as const);
  // ---- a circle is opened at the line that closes it: the last one written, as people write a chart from its start
  const goes: number[][] = Array.from({ length: n }, () => []), turned = wires.map(() => false), leads = (from: number, to: number): boolean => {
    const seen = new Uint8Array(n), stack = [from];
    while (stack.length) { const k = stack.pop() as number; if (k === to) return true; if (seen[k]) continue; seen[k] = 1; stack.push(...(goes[k] ?? [])); }
    return false;
  };
  ends.forEach(([a, b], e) => { if (a < 0 || b < 0 || a === b) return; if (leads(b, a)) { turned[e] = true; goes[b]?.push(a); } else goes[a]?.push(b); });
  const flows = ends.map(([a, b], e) => (turned[e] ? [b, a] : [a, b]) as [number, number]), long = wires.map((w) => Math.max(w.far ?? 1, w.label ? 2 : 1));
  // ---- ranks: as far down as the longest way there, then each start as near to what follows it as it can be
  const rank = new Array<number>(n).fill(0), wait = new Array<number>(n).fill(0), after: number[][] = Array.from({ length: n }, () => []), order: number[] = [];
  flows.forEach(([a, b], e) => { if (a >= 0 && b >= 0 && a !== b) { after[a]?.push(e); wait[b] = (wait[b] ?? 0) + 1; } });
  const ready = wait.flatMap((w, i) => (w ? [] : [i]));
  for (let i = 0; i < ready.length; i++) {
    const a = ready[i] as number;
    order.push(a);
    for (const e of after[a] ?? []) { const b = (flows[e] as [number, number])[1]; rank[b] = Math.max(rank[b] ?? 0, (rank[a] ?? 0) + (long[e] ?? 1)); wait[b] = (wait[b] ?? 1) - 1; if (!wait[b]) ready.push(b); }
  }
  for (const a of [...order].reverse()) {
    if (flows.some(([, b]) => b === a)) continue;
    const near = Math.min(...(after[a] ?? []).map((e) => (rank[(flows[e] as [number, number])[1]] ?? 0) - (long[e] ?? 1)));
    if (Number.isFinite(near) && near > (rank[a] ?? 0)) rank[a] = near;
  }
  // ---- a place in each rank a wire passes
  const items: Item[] = boxes.map((b, i) => ({ w: b.w, h: b.h, rank: rank[i] ?? 0, x: 0, up: [], down: [] })), real = (i: number) => i < n;
  const chains = wires.map((w, e) => {
    const [a, b] = flows[e] as [number, number], chain: number[] = [];
    if (a < 0 || b < 0 || a === b) return chain;
    const from = rank[a] ?? 0, to = rank[b] ?? 0, mid = Math.floor((from + to) / 2);
    let was = a;
    for (let r = from + 1; r < to; r++) {
      const at = items.length, words = w.label && r === mid;
      items.push({ w: words ? w.label?.w ?? 0 : 2, h: words ? w.label?.h ?? 0 : 0, rank: r, x: 0, up: [was], down: [] });
      items[was]?.down.push(at);
      chain.push(at);
      was = at;
    }
    items[was]?.down.push(b);
    items[b]?.up.push(was);
    return chain;
  });
  const ranks: number[][] = [];
  const seen = new Set<number>(), put = (i: number) => {
    const stack = [i];
    while (stack.length) { const k = stack.pop() as number; if (seen.has(k)) continue; seen.add(k); const r = (items[k] as Item).rank; (ranks[r] ??= []).push(k); stack.push(...[...(items[k] as Item).down].reverse()); }
  };
  for (const i of order) if (!items[i]?.up.length) put(i);
  for (let i = 0; i < items.length; i++) put(i);
  for (let r = 0; r < ranks.length; r++) ranks[r] ??= [];
  // ---- the order in each rank: by the middle of what each is joined to, the best of a few passes
  const place = new Array<number>(items.length).fill(0), number = () => { for (const r of ranks) r.forEach((i, k) => { place[i] = k; }); };
  const crossings = () => {
    let c = 0;
    for (const r of ranks) {
      const lines = r.flatMap((i) => [...(items[i] as Item).down].map((j) => [place[i] ?? 0, place[j] ?? 0] as const));
      if (lines.length > 400) continue;
      for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) { const p = lines[i] as readonly [number, number], q = lines[j] as readonly [number, number]; if ((p[0] - q[0]) * (p[1] - q[1]) < 0) c++; }
    }
    return c;
  };
  number();
  let best = ranks.map((r) => [...r]), least = crossings();
  for (let pass = 0; pass < 12 && least; pass++) {
    const down = pass % 2 === 0;
    for (let k = 1; k < ranks.length; k++) {
      const r = ranks[down ? k : ranks.length - 1 - k] ?? [];
      const mid = new Map(r.map((i) => { const near = down ? (items[i] as Item).up : (items[i] as Item).down; return [i, near.length ? near.reduce((s, j) => s + (place[j] ?? 0), 0) / near.length : place[i] ?? 0]; }));
      r.sort((a, b) => (mid.get(a) ?? 0) - (mid.get(b) ?? 0) || (place[a] ?? 0) - (place[b] ?? 0));
      r.forEach((i, j) => { place[i] = j; });
    }
    const c = crossings();
    if (c < least) { least = c; best = ranks.map((r) => [...r]); }
  }
  ranks.splice(0, ranks.length, ...best);
  number();
  // ---- across: each where its neighbours are, no nearer to the next one than the room between them
  const room = (a: number, b: number) => ((items[a] as Item).w + (items[b] as Item).w) / 2 + (real(a) && real(b) ? GAP : WIRE_GAP);
  for (const r of ranks) r.forEach((i, k) => { const it = items[i] as Item; it.x = k ? (items[r[k - 1] as number] as Item).x + room(r[k - 1] as number, i) : 0; });
  /** The nearest places to `want` that keep the order and the room: neighbours that would meet share the difference. */
  const settle = (r: readonly number[], want: readonly number[], weight: readonly number[]) => {
    const offs: number[] = [];
    r.forEach((i, k) => { offs.push(k ? (offs[k - 1] ?? 0) + room(r[k - 1] as number, i) : 0); });
    const runs: { sum: number; w: number; n: number }[] = [];
    want.forEach((x, k) => {
      const w = weight[k] ?? 1;
      let run = { sum: (x - (offs[k] ?? 0)) * w, w, n: 1 };
      for (let last = runs.at(-1); last && last.sum / last.w > run.sum / run.w; last = runs.at(-1)) { run = { sum: last.sum + run.sum, w: last.w + run.w, n: last.n + run.n }; runs.pop(); }
      runs.push(run);
    });
    let k = 0;
    for (const run of runs) for (let j = 0; j < run.n; j++, k++) (items[r[k] as number] as Item).x = run.sum / run.w + (offs[k] ?? 0);
  };
  for (let pass = 0; pass < 24; pass++) {
    const down = pass % 2 === 0;
    for (let k = 0; k < ranks.length; k++) {
      const r = ranks[down ? k : ranks.length - 1 - k] ?? [];
      const joined = (i: number) => { const it = items[i] as Item, near = pass > 19 ? [...it.up, ...it.down] : down ? it.up : it.down; return near.length ? near : [...it.up, ...it.down]; };
      settle(r, r.map((i) => {
        const near = joined(i).map((j) => (items[j] as Item).x).sort((a, b) => a - b), m = near.length;
        return !m ? (items[i] as Item).x : m % 2 ? near[(m - 1) / 2] as number : ((near[m / 2 - 1] as number) + (near[m / 2] as number)) / 2;
      }), r.map((i) => (real(i) ? 1 : 3)));
    }
  }
  // ---- down
  const tops: number[] = [];
  let y = 0;
  ranks.forEach((r, k) => { const h = Math.max(0, ...r.map((i) => (items[i] as Item).h)); tops[k] = y + h / 2; y += h + (h || k === 0 ? RANK : RANK / 2); });
  const left = items.length ? Math.min(...items.map((i) => i.x - i.w / 2)) : 0, right = items.length ? Math.max(...items.map((i) => i.x + i.w / 2)) : 0;
  const spot = (i: number) => ({ x: (items[i] as Item).x - left, y: tops[(items[i] as Item).rank] ?? 0 });
  return {
    at: new Map(boxes.map((b, i) => [b.id, spot(i)])),
    via: chains.map((chain, e) => { const all = chain.map((i) => ({ ...spot(i), ...(wires[e]?.label && (items[i] as Item).w > 2 ? { label: true as const } : {}) })); return turned[e] ? all.reverse() : all; }),
    w: right - left, h: Math.max(0, y - RANK),
  };
}
