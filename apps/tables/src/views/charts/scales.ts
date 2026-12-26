// The sums behind the charts: round steps for numbers that do not start at nought and for dates, how wide words are drawn, which of
// them fit, and the shapes of bars, lines and rings. Pure. Scales that stand on nought are those of an answer (`scaleOf`, chartMath.ts).
import type { Every } from "@mini/tables";
import { nextOf, showDate, startOf } from "@mini/tables/ask";
import type { Scale } from "@mini/tables/view";

/** Round steps around numbers that lie anywhere, for dots: a scale from nought would press 980 to 1,020 into a corner. */
export function around(values: readonly number[], steps = 4): Scale {
  let low = Number.POSITIVE_INFINITY, high = Number.NEGATIVE_INFINITY;
  for (const v of values) { if (v < low) low = v; if (v > high) high = v; }
  if (high < low) return { low: 0, high: 1, ticks: [0, 1] };
  // Near nought it is drawn from nought, where people look for it.
  if (low > 0 && low < (high - low) * 0.5) low = 0;
  if (high < 0 && -high < (high - low) * 0.5) high = 0;
  if (low === high) { const by = Math.abs(low) / 2 || 1; low -= by; high += by; }
  const rough = (high - low) / steps, power = 10 ** Math.floor(Math.log10(rough)), step = ([1, 2, 2.5, 5, 10].find((s) => s * power >= rough * 0.999) ?? 10) * power;
  const from = Math.floor(low / step + 1e-9), to = Math.ceil(high / step - 1e-9);
  return { low: from * step, high: to * step, ticks: Array.from({ length: to - from + 1 }, (_, i) => Number(((from + i) * step).toPrecision(12))) };
}

const DAY = 86_400_000;
/** So many whole days, weeks, months or years between two marks. */
const DATE_STEPS: readonly [Every, number, number][] = [["day", 1, DAY], ["day", 2, 2 * DAY], ["week", 1, 7 * DAY], ["week", 2, 14 * DAY], ["month", 1, 30 * DAY], ["quarter", 1, 91 * DAY], ["month", 6, 182 * DAY], ["year", 1, 365 * DAY], ["year", 2, 730 * DAY], ["year", 5, 1826 * DAY], ["year", 10, 3652 * DAY], ["year", 25, 9131 * DAY], ["year", 100, 36_524 * DAY]];
export interface DateScale extends Scale { labels: string[] }
/** Marks on the first of a day, week, month or year, whichever leaves at most `most` of them. */
export function dates(values: readonly number[], most = 6): DateScale {
  let low = Number.POSITIVE_INFINITY, high = Number.NEGATIVE_INFINITY;
  for (const v of values) { if (v < low) low = v; if (v > high) high = v; }
  if (high < low) return { low: 0, high: 1, ticks: [], labels: [] };
  if (low === high) { low -= DAY; high += DAY; }
  const [every, by] = DATE_STEPS.find(([, , ms]) => (high - low) / ms <= most) ?? DATE_STEPS[DATE_STEPS.length - 1], ticks: number[] = [];
  let t = startOf(low, every);
  // Every fifth year is 2020 and 2025, and half a year begins in January or July.
  if (every === "year") while (new Date(t).getUTCFullYear() % by) t = startOf(t - 1, "year");
  else if (every === "month" && by > 1) while (new Date(t).getUTCMonth() % by) t = startOf(t - 1, "month");
  for (let n = 0; n < 400; n++) { ticks.push(t); if (t >= high) break; for (let k = 0; k < by; k++) t = nextOf(t, every); }
  return { low: ticks[0], high: ticks[ticks.length - 1], ticks, labels: ticks.map((x) => (every === "week" ? showDate(x) : showDate(x, every))) };
}

/** About how wide words are drawn, as a multiple of the size of the letters. Nothing has to be drawn to know it. */
export function widthOf(words: string, size: number): number {
  let n = 0;
  for (const c of words) n += /[\u1100-\u9fff\uac00-\ud7af\uff00-\uff60]|\p{Extended_Pictographic}/u.test(c) ? 1 : /[ilj.,:;'|!()]/.test(c) ? 0.29 : /[mwMW%]/.test(c) ? 0.85 : /[A-Z]/.test(c) ? 0.66 : /[frt\s-]/.test(c) ? 0.36 : 0.56;
  return n * size;
}
/** The words, or as many of their letters as fit with "…". All of them are said when the part is read. */
export function fitted(words: string, room: number, size: number): string {
  if (widthOf(words, size) <= room) return words;
  const letters = [...words];
  let n = letters.length;
  while (n > 1 && widthOf(letters.slice(0, n).join(""), size) + size * 0.8 > room) n--;
  return `${letters.slice(0, n).join("").trimEnd()}…`;
}

const n = (v: number): string => String(Math.round(v * 100) / 100);
/** A bar with round corners at the end that stands for its value, and square ones where it stands on nought. `end` says which side that is. */
export function barPath(x: number, y: number, w: number, h: number, end: "up" | "down" | "right" | "left" | "none", round = 4): string {
  if (w <= 0 || h <= 0) return "";
  const r = end === "none" ? 0 : Math.min(round, end === "up" || end === "down" ? h : w, (end === "up" || end === "down" ? w : h) / 2), [a, b, c, d] = [end === "up" || end === "left" ? r : 0, end === "up" || end === "right" ? r : 0, end === "down" || end === "right" ? r : 0, end === "down" || end === "left" ? r : 0];
  const arc = (q: number, dx: number, dy: number) => (q ? `a${n(q)} ${n(q)} 0 0 1 ${n(dx)} ${n(dy)}` : "");
  return `M${n(x + a)} ${n(y)}H${n(x + w - b)}${arc(b, b, b)}V${n(y + h - c)}${arc(c, -c, c)}H${n(x + d)}${arc(d, -d, -d)}V${n(y + a)}${arc(a, a, -a)}Z`;
}
/** A part of a ring, from one share of the way round to another, both from 0 to 1 and beginning at the top. */
export function ringPath(cx: number, cy: number, inner: number, outer: number, from: number, to: number): string {
  const at = (r: number, part: number): string => { const a = part * 2 * Math.PI - Math.PI / 2; return `${n(cx + r * Math.cos(a))} ${n(cy + r * Math.sin(a))}`; };
  if (to - from > 0.9999) return `M${at(outer, 0)}A${n(outer)} ${n(outer)} 0 1 1 ${at(outer, 0.5)}A${n(outer)} ${n(outer)} 0 1 1 ${at(outer, 0)}ZM${at(inner, 0)}A${n(inner)} ${n(inner)} 0 1 0 ${at(inner, 0.5)}A${n(inner)} ${n(inner)} 0 1 0 ${at(inner, 0)}Z`;
  const large = to - from > 0.5 ? 1 : 0;
  return `M${at(outer, from)}A${n(outer)} ${n(outer)} 0 ${large} 1 ${at(outer, to)}L${at(inner, to)}A${n(inner)} ${n(inner)} 0 ${large} 0 ${at(inner, from)}Z`;
}
export interface Spot { x: number; y: number }
/** A line through the points, broken where there is no figure. */
export function linePath(points: readonly (Spot | null)[]): string {
  let out = "", on = false;
  for (const p of points) { if (!p) { on = false; continue; } out += `${on ? "L" : "M"}${n(p.x)} ${n(p.y)}`; on = true; }
  return out;
}
/** The ground between an upper and a lower line, in one piece for each stretch without a gap. */
export function areaPath(points: readonly ({ x: number; top: number; low: number } | null)[]): string {
  let out = "", run: { x: number; top: number; low: number }[] = [];
  const close = () => { if (run.length) out += `M${run.map((p) => `${n(p.x)} ${n(p.top)}`).join("L")}L${run.slice().reverse().map((p) => `${n(p.x)} ${n(p.low)}`).join("L")}Z`; run = []; };
  for (const p of points) if (p) run.push(p); else close();
  close();
  return out;
}
/** Names at the ends of lines: moved apart so that no two touch, or null when they can't all stand near their line. */
export function apart(at: readonly number[], high: number, from: number, to: number): number[] | null {
  if (at.length * high > to - from) return null;
  const order = at.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y), out: number[] = [];
  let last = from - high;
  for (const p of order) { last = Math.max(p.y, last + high); out[p.i] = last; }
  let next = to + high;
  for (const p of order.reverse()) { next = Math.min(out[p.i], next - high); out[p.i] = next; }
  return out.every((y, i) => Math.abs(y - at[i]) <= high * 1.6) ? out : null;
}
