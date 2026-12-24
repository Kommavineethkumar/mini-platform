// "Monthly", "per month", "/mo", "every 3 months", "bi-weekly": how often something comes round, as other tools and people write it.
// English words only. Pure.

export type OftenUnit = "day" | "week" | "month" | "year";
export interface Often { every: number; unit: OftenUnit }

const WORDS: Record<string, readonly [number, OftenUnit]> = {
  daily: [1, "day"], everyday: [1, "day"], weekly: [1, "week"], fortnightly: [2, "week"], fortnight: [2, "week"], biweekly: [2, "week"], monthly: [1, "month"], bimonthly: [2, "month"], quarterly: [3, "month"], quarter: [3, "month"],
  halfyearly: [6, "month"], halfyear: [6, "month"], semiannual: [6, "month"], semiannually: [6, "month"], biannual: [6, "month"], biannually: [6, "month"], twiceayear: [6, "month"], yearly: [1, "year"], annual: [1, "year"], annually: [1, "year"],
};
const ONCE = new Set(["once", "onetime", "oneoff", "never", "none", "no", "doesnotrepeat"]);
const COUNTS: Record<string, number> = { one: 1, other: 2, second: 2, two: 2, three: 3, third: 3, four: 4, five: 5, six: 6, twelve: 12 };
const UNITS: Record<string, OftenUnit> = { d: "day", day: "day", w: "week", wk: "week", week: "week", m: "month", mo: "month", mth: "month", month: "month", y: "year", yr: "year", year: "year" };

/** "once" for something that does not come round, null for words that are not known. A number alone has no unit, so it is null too. */
export function readOften(cell: string): Often | "once" | null {
  if (cell.length > 60) return null;
  const words = cell.toLowerCase().replace(/\s+/g, " ").trim().replace(/\.$/, "").replace(/^(?:(?:per|every|each|an?)\s+|\/\s*)/, ""), bare = words.replace(/[\s-]/g, "");
  if (ONCE.has(bare)) return "once";
  const known = Object.hasOwn(WORDS, bare) ? WORDS[bare] : undefined;
  if (known) return { every: known[0], unit: known[1] };
  const m = /^(?:(\d{1,4}|[a-z]+)[\s-]*)??([a-z]+?)(?:s|\(s\))?$/.exec(words), unit = m?.[2] && Object.hasOwn(UNITS, m[2]) ? UNITS[m[2]] : undefined;
  if (!m || !unit) return null;
  const every = m[1] === undefined ? 1 : /^\d/.test(m[1]) ? Number(m[1]) : Object.hasOwn(COUNTS, m[1]) ? COUNTS[m[1]] ?? 0 : 0;
  return every > 0 ? { every, unit } : null;
}
