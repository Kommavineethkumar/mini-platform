// The scale of a line chart: round steps that hold every number, from zero unless the numbers sit far from it.

const STEPS = [1, 2, 2.5, 5, 10];
/** The round step nearest above `raw`. */
function roundStep(raw: number): number {
  const power = 10 ** Math.floor(Math.log10(raw));
  return (STEPS.find((s) => s * power >= raw * 0.999) ?? 10) * power;
}

export interface Scale { min: number; max: number; ticks: number[] }
export function scaleOf(values: readonly (number | null)[], wanted = 4): Scale {
  const all = values.filter((n): n is number => n !== null && Number.isFinite(n));
  // One by one: as arguments of Math.min, a hundred thousand numbers are more than a call holds.
  let lo = all.length ? all.reduce((a, b) => Math.min(a, b)) : 0, hi = all.length ? all.reduce((a, b) => Math.max(a, b)) : 1;
  if (lo === hi) { const by = Math.abs(lo) || 1; if (lo > 0) lo = 0; else if (hi < 0) hi = 0; else { lo -= by; hi += by; } }
  // A line may leave zero out, but only when zero would press it flat.
  else if (lo > 0 && lo < (hi - lo) * 2) lo = 0;
  else if (hi < 0 && -hi < (hi - lo) * 2) hi = 0;
  const step = roundStep((hi - lo) / wanted);
  const from = Math.floor(lo / step + 1e-9), to = Math.ceil(hi / step - 1e-9);
  // Counted in whole steps, so 0.1 three times is 0.3 and not 0.30000000000000004.
  const ticks = Array.from({ length: to - from + 1 }, (_, i) => Number(((from + i) * step).toPrecision(15)));
  return { min: ticks[0], max: ticks[ticks.length - 1], ticks };
}

/** Every digit that counts, for a figure to read rather than a mark on a scale: 1234567.5 is "1,234,567.5", 245.60000000000002 is "245.6". A whole number keeps all of its digits. */
export const numberInFull = (n: number): string => (Number.isSafeInteger(n) ? n : Number(n.toPrecision(15))).toLocaleString("en-US", { maximumFractionDigits: 6 });

/** An average, which has no end of digits: two after the point, or more for one below 1. */
export const averageSaid = (n: number): string => (Math.abs(n) >= 1 ? n.toLocaleString("en-US", { maximumFractionDigits: 2 }) : numberInFull(Number(n.toPrecision(3))));

/** 1200 is "1,200", 1200000 is "1.2M", 0.30000000000000004 is "0.3". */
export function numberSaid(n: number): string {
  const size = Math.abs(n);
  if (size >= 1e6) return `${Number((n / (size >= 1e9 ? 1e9 : 1e6)).toPrecision(4))}${size >= 1e9 ? "B" : "M"}`;
  return Number(n.toPrecision(6)).toLocaleString("en-US", { maximumFractionDigits: 6 });
}

/**
 * Marks that stand together, each as short as they can be told apart: from 1,234,500 to 1,234,900 every one is "1.235M" in short, so
 * they are said in full. Numbers too small to be read either way are as a script writes them ("2.5e-9").
 */
export function numbersSaid(numbers: readonly number[]): string[] {
  const apart = new Set(numbers).size;
  for (const say of [numberSaid, numberInFull]) { const all = numbers.map(say); if (new Set(all).size === apart) return all; }
  return numbers.map((n) => String(Number(n.toPrecision(15))));
}
