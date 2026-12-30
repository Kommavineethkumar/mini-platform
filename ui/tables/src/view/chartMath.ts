// The sums behind the charts of an answer (AnswerView.tsx, TimeChart.tsx): round numbers for an axis, short ways to write
// them, and which labels fit along it.
import type { Look } from "../types";

export interface Scale { low: number; high: number; ticks: number[] }

/** The smallest and the largest of the values, with nought among them. Not by `Math.min(...values)`: a list as long as a table is more arguments than a call may have. */
export function reach(values: readonly number[]): { low: number; high: number } {
  let low = 0, high = 0;
  for (const v of values) { if (v < low) low = v; if (v > high) high = v; }
  return { low, high };
}
/** Round steps from nought (or from below it, for values that go there) to a little past the largest value. */
export function scaleOf(values: readonly number[], steps = 3): Scale {
  const { low, high } = reach(values);
  if (low === high) return { low: 0, high: 1, ticks: [0] };
  const rough = (high - low) / steps, power = 10 ** Math.floor(Math.log10(rough));
  const step = ([1, 2, 2.5, 5, 10].find((s) => s * power >= rough * 0.999) ?? 10) * power;
  const from = Math.floor(low / step + 1e-9), to = Math.ceil(high / step - 1e-9);
  return { low: from * step, high: to * step, ticks: Array.from({ length: to - from + 1 }, (_, i) => Number(((from + i) * step).toPrecision(12))) };
}
/** Where a value stands between the two ends, from 0 to 1. */
export const share = (v: number, s: Scale): number => (v - s.low) / (s.high - s.low || 1);

/** A round number for an axis: "$12K", "1.5M", "250". */
export function shortNumber(v: number, look?: Pick<Look, "prefix" | "suffix">): string {
  const n = Math.abs(v), by = n >= 1e9 ? [1e9, "B"] as const : n >= 1e6 ? [1e6, "M"] as const : n >= 1e4 ? [1e3, "K"] as const : [1, ""] as const;
  const digits = (n / by[0]).toLocaleString("en-US", n < 1 ? { maximumSignificantDigits: 3 } : { maximumFractionDigits: n / by[0] < 10 ? 2 : 1 });
  return `${v < 0 ? "−" : ""}${look?.prefix.trim() ?? ""}${digits}${by[1]}${look?.suffix.trim() === "%" ? "%" : ""}`;
}

/** "Mar 2026" as what it is called and the year it is in, so an axis says each year once. */
export function splitTime(label: string): { name: string; year: string } {
  const bare = label.replace(/^Week of /i, ""), m = /^(.*?)[\s,]*(\d{4})$/.exec(bare);
  if (!m) return { name: bare, year: "" };
  return m[1] ? { name: m[1].replace(/^(\d+ )?(\p{L}{3})\p{L}{2,}$/u, "$1$2"), year: m[2] ?? "" } : { name: m[2] ?? "", year: "" };
}

export interface Mark { at: number; name: string; year: string }
/** The labels that fit along `width` px: evenly spaced, the year only where it starts. */
export function axisMarks(labels: readonly string[], width: number): Mark[] {
  const all = labels.map(splitTime), widest = Math.max(1, ...all.map((l) => l.name.length)) * 6.6 + 12;
  const rough = Math.max(1, Math.ceil((widest * labels.length) / Math.max(width, 1)));
  const every = labels.length > 8 ? ([1, 2, 3, 4, 6, 7, 12, 14, 24, 28, 52, 91, 182, 365].find((n) => n >= rough) ?? rough) : rough;
  const out: Mark[] = [];
  let year = "";
  for (let i = 0; i < all.length; i += every) { const l = all[i]; if (l) { out.push({ at: i, name: l.name, year: l.year !== year ? l.year : "" }); year = l.year; } }
  return out;
}
