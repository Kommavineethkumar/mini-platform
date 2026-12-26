// Number, time and axis formatting. Numbers that change are shown with tabular figures by the CSS (`.num`).

const nf = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
export function fmtNumber(n: number): string {
  if (!Number.isFinite(n)) return "–";
  return nf.format(n);
}
export function fmtValue(v: unknown): string {
  if (typeof v === "number") return fmtNumber(v);
  if (v === null || v === undefined) return "–";
  return String(v);
}
/** 1200 -> "1.2k": for axis ticks and bar labels where space is tight. */
export function fmtShort(n: number): string {
  const a = Math.abs(n);
  // 999,960 rounds to 1000.0 thousands: say "1M", never "1000k"
  const fits = (unit: number) => Math.round(a / unit * 10) / 10 < 1000;
  if (a >= 1e9 || (a >= 1e6 && !fits(1e6))) return `${trim(n / 1e9)}B`;
  if (a >= 1e6 || (a >= 1e4 && !fits(1e3))) return `${trim(n / 1e6)}M`;
  if (a >= 1e4) return `${trim(n / 1e3)}k`;
  return fmtNumber(n);
}
const trim = (n: number) => String(Math.round(n * 10) / 10);

/** Axis labels: a number that looks like a unix time in ms or s becomes a short date; strings pass through. */
export function fmtX(x: number | string): string {
  if (typeof x === "string") return x;
  if (x > 1e11 && x < 4e12) return new Date(x).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  if (x > 1e9 && x < 4e9) return new Date(x * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return fmtNumber(x);
}

/** Round, readable y-axis ticks that include the data range: [0, 25, 50, 75, 100]. */
export function niceTicks(min: number, max: number, count = 4): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  if (min === max) { if (min === 0) return [0, 1]; const d = Math.abs(min) * 0.5; min -= d; max += d; }
  const span = max - min;
  const raw = span / Math.max(1, count);
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / pow;
  const step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * pow;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) out.push(Math.round(v / step * 1e6) / 1e6 * step);
  return out;
}

export function clock(now: number): { time: string; date: string; part: "morning" | "afternoon" | "evening" } {
  const d = new Date(now);
  const h = d.getHours();
  return {
    time: d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }),
    date: d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" }),
    // The same hours as Mini's own greeting (ui/shell state/home.ts), so the two never wish a different time of day side by side.
    part: h >= 5 && h < 12 ? "morning" : h >= 12 && h < 17 ? "afternoon" : "evening",
  };
}

/** A time of day as this person's clock says it, "3:05 PM" or "15:05". */
export const timeOfDay = (ms: number): string => new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

export function clip(s: string, n: number): string { return s.length > n ? `${s.slice(0, n - 1)}…` : s; }
