// The small chart of a watched price as numbers: where the line goes, in percent of the box, and the words around it. Pure; ui/WatchPrice.tsx
// draws it. A price holds until the next one, so the line is made of steps: a slope would show prices nobody was ever asked.
import { dayWords } from "./list";
import { priceWords, spanOf } from "./shop";
import type { PricePoint } from "./types";

/** A stretch with one price. `out`: it could not be bought then. Percent of the box, from the left and from the top. */
export interface Step { x1: number; x2: number; y: number; n: number; from: number; to: number; out?: true }
export interface PriceChart { steps: Step[]; target?: number; /** The price now, and the most and the least it was. */ now: string; low: string; high: string; about: string }

/** Kept free above and below, so the line never touches an edge. */
const ROOM = 14;

/** Null with fewer than two prices: one price is a sentence, not a chart. */
export function chartOf(points: readonly PricePoint[], until: number, now: number, target?: number): PriceChart | null {
  const span = spanOf(points);
  if (!span) return null;
  let last: number | undefined;
  const held = points.flatMap((p) => {
    // Another kind of money is another chart. Sold out without a price goes on at the price it had.
    if (p.n !== undefined && (p.u !== span.u || p.per !== span.per)) { last = undefined; return []; }
    last = p.n ?? last;
    return last === undefined ? [] : [{ at: p.at, n: last, out: p.out }];
  });
  const first = held[0], end = Math.max(until, held[held.length - 1]?.at ?? 0);
  if (!first || new Set(held.map((h) => h.n)).size < 2 || end <= first.at) return null;
  const goal = target !== undefined && target > span.low * 0.4 ? target : undefined, bottom = Math.min(span.low, goal ?? span.low), top = Math.max(span.high, goal ?? span.high);
  const x = (at: number) => ((at - first.at) / (end - first.at)) * 100, y = (n: number) => ROOM + (1 - (n - bottom) / (top - bottom)) * (100 - 2 * ROOM);
  const steps = held.map((h, i): Step => { const to = held[i + 1]?.at ?? end; return { x1: x(h.at), x2: x(to), y: y(h.n), n: h.n, from: h.at, to, ...(h.out ? { out: true as const } : {}) }; });
  return { steps, ...(goal !== undefined ? { target: y(goal) } : {}), ...historyWords(points, now) };
}

/** What the prices come to, without a picture. */
export function historyWords(points: readonly PricePoint[], now: number): { now: string; low: string; high: string; about: string } {
  const span = spanOf(points);
  if (!span) return { now: "", low: "", high: "", about: "" };
  const say = (n: number) => priceWords({ n, u: span.u, ...(span.per ? { per: span.per } : {}) }), since = dayWords(span.first.at, now);
  const about = span.low === span.high ? `The same since ${since}` : span.last.n === span.low ? `The lowest since ${since}` : span.last.n === span.high ? `The highest since ${since}. It was ${say(span.low)} on ${dayWords(span.lowAt, now)}`.replace(/ on (today|yesterday)$/, " $1") : `Lowest ${say(span.low)}, ${dayWords(span.lowAt, now)}`;
  return { now: say(span.last.n), low: say(span.low), high: say(span.high), about };
}
/** One stretch in words: "₹1,099 from 3 March to 12 March, sold out". */
export function stepWords(s: Pick<Step, "n" | "from" | "to" | "out">, points: readonly PricePoint[], now: number): string {
  const span = spanOf(points), from = dayWords(s.from, now), to = dayWords(s.to, now);
  return `${span ? priceWords({ n: s.n, u: span.u, ...(span.per ? { per: span.per } : {}) }) : s.n}${from === to ? `, ${from}` : ` from ${from} to ${to}`}${s.out ? ", sold out" : ""}`;
}
