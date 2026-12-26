// Sharing an amount out exactly, and settling who owes whom with the fewest payments. Whole numbers only. Pure.

/**
 * Shares `total` out by `weights`, exactly: the parts always add up to the total, and each is within one smallest unit of its
 * true part. The units left over go to the parts that were rounded down the most; parts that are level take turns, starting
 * at `turn`, so the same person does not pay the extra cent every time.
 */
export function shareOut(total: number, weights: readonly number[], turn = 0): number[] {
  const all = weights.reduce((n, w) => n + w, 0);
  if (all <= 0) return weights.map(() => 0);
  const parts = weights.map((w) => divide(total, w, all)), left = total - parts.reduce((n, p) => n + p.whole, 0);
  if (left === 0) return parts.map((p) => p.whole);
  const taking = parts.flatMap((p, i) => ((weights[i] ?? 0) > 0 ? [{ i, rest: p.rest }] : []));
  const order = taking.map((p, k) => ({ ...p, place: (((k - turn) % taking.length) + taking.length) % taking.length })).sort((a, b) => b.rest - a.rest || a.place - b.place);
  const extra = new Set(order.slice(0, left).map((p) => p.i));
  return parts.map((p, i) => p.whole + (extra.has(i) ? 1 : 0));
}

/** total × weight ÷ all, as a whole part and a rest. Plain numbers where they are exact, big ones where they are not. */
function divide(total: number, weight: number, all: number): { whole: number; rest: number } {
  const top = total * weight;
  if (top <= Number.MAX_SAFE_INTEGER) return { whole: (top - (top % all)) / all, rest: top % all };
  const big = BigInt(total) * BigInt(weight), under = BigInt(all);
  return { whole: Number(big / under), rest: Number(big % under) };
}

/** `amount` goes from the person at `from` to the person at `to`. */
export interface Move { from: number; to: number; amount: number }

/** Up to this many people with a balance, the fewest payments are found by looking at every way to group them. */
export const EXACT_UP_TO = 12;

/**
 * Payments that bring every balance to zero. `balances` add up to zero: above zero gets money back, below zero owes.
 *
 * People whose balances add up to zero among themselves can settle without the others, with one payment fewer than there are
 * people. So the fewest payments come from the most such circles. For a larger group, pairs that cancel out are taken first
 * and the rest is settled largest with largest, which needs at most one payment fewer than there are people.
 */
export function settle(balances: readonly number[]): Move[] {
  const open = balances.flatMap((n, i) => (n === 0 ? [] : [i]));
  const circles = open.length <= EXACT_UP_TO ? mostCircles(balances, open) : pairsFirst(balances, open);
  return circles.flatMap((c) => inCircle(balances, c)).sort((a, b) => b.amount - a.amount || a.from - b.from || a.to - b.to);
}

/** Splits `open` into as many groups that add up to zero as there can be. */
function mostCircles(balances: readonly number[], open: readonly number[]): number[][] {
  const size = 1 << open.length;
  const sum = new Array<number>(size).fill(0), most = new Array<number>(size).fill(0), last = new Array<number>(size).fill(0);
  for (let set = 1; set < size; set++) {
    let best = -1;
    for (let k = 0; k < open.length; k++) {
      if (!(set & (1 << k))) continue;
      const rest = set ^ (1 << k);
      sum[set] = (sum[rest] ?? 0) + (balances[open[k] ?? 0] ?? 0);
      if ((most[rest] ?? 0) > best) { best = most[rest] ?? 0; last[set] = k; }
    }
    most[set] = best + (sum[set] === 0 ? 1 : 0);
  }
  const out: number[][] = [];
  for (let set = size - 1; set > 0;) {
    const k = last[set] ?? 0;
    // Each time what is left adds up to zero, a circle is complete and the next one starts.
    if (sum[set] === 0 || !out.length) out.push([]);
    out[out.length - 1]?.push(open[k] ?? 0);
    set ^= 1 << k;
  }
  return out;
}

function pairsFirst(balances: readonly number[], open: readonly number[]): number[][] {
  const left = [...open], out: number[][] = [];
  for (const i of open) {
    const j = left.includes(i) ? left.find((x) => (balances[x] ?? 0) === -(balances[i] ?? 0)) : undefined;
    if (j === undefined) continue;
    out.push([i, j]);
    left.splice(left.indexOf(i), 1);
    left.splice(left.indexOf(j), 1);
  }
  return left.length ? [...out, left] : out;
}

/** The largest debt pays the largest credit, until nothing is open: at most one payment fewer than there are people. */
function inCircle(balances: readonly number[], circle: readonly number[]): Move[] {
  const open = new Map(circle.map((i) => [i, balances[i] ?? 0]));
  const out: Move[] = [];
  for (let step = 0; step < circle.length; step++) {
    let from = -1, to = -1;
    for (const i of [...circle].sort((a, b) => a - b)) {
      const n = open.get(i) ?? 0;
      if (n < 0 && (from < 0 || n < (open.get(from) ?? 0))) from = i;
      if (n > 0 && (to < 0 || n > (open.get(to) ?? 0))) to = i;
    }
    if (from < 0 || to < 0) break;
    const amount = Math.min(-(open.get(from) ?? 0), open.get(to) ?? 0);
    out.push({ from, to, amount });
    open.set(from, (open.get(from) ?? 0) + amount);
    open.set(to, (open.get(to) ?? 0) - amount);
  }
  return out;
}
