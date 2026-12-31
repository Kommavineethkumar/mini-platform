// The days of a repeat that a calendar file asks for and Schedule has no repeat for: "the second Tuesday", "the last Friday", "the 1st
// and the 15th", "the fourth Thursday of November". An import brings the coming ones in as events of their own (ics.ts).
// Pure. A day is the midnight of its date in UTC here, so no clock change comes between two of them.
const DAY = 86_400_000;
const CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const KEYS = new Set(["FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY", "BYMONTHDAY", "BYMONTH", "BYSETPOS", "WKST"]);

/** Most coming dates that are brought in, and how far ahead: a year of something monthly. */
const MOST = 12, YEARS = 3;

/** A list of whole numbers of which none is 0, or null. */
const numbers = (list: string | undefined, max: number): number[] | null | undefined => {
  if (list === undefined) return undefined;
  const all = list.split(",").map(Number);
  return all.every((n) => Number.isInteger(n) && n !== 0 && Math.abs(n) <= max) ? all : null;
};

/**
 * The first dates from `from` on that a monthly or yearly RRULE gives, for an event that began on `first`. Its UNTIL is left to the
 * caller, who knows the clock. Null for any other rule, and for one that `first` is not on: what is meant then is a guess.
 */
export function datesOfRule(rule: string, first: number, from: number): number[] | null {
  const r = new Map<string, string>();
  for (const part of rule.trim().toUpperCase().split(";").filter(Boolean)) {
    const [key = "", value = ""] = part.split("=");
    if (!KEYS.has(key) || r.has(key) || !value) return null;
    r.set(key, value);
  }
  const every = Number(r.get("INTERVAL") ?? 1), count = Number(r.get("COUNT") ?? Number.MAX_SAFE_INTEGER), yearly = r.get("FREQ") === "YEARLY";
  if ((!yearly && r.get("FREQ") !== "MONTHLY") || !(Number.isInteger(every) && every > 0) || !(Number.isInteger(count) && count > 0)) return null;
  const months = numbers(r.get("BYMONTH"), 12), dates = numbers(r.get("BYMONTHDAY"), 31), places = numbers(r.get("BYSETPOS"), 31);
  const weekdays = r.get("BYDAY")?.split(",").map((d) => /^([+-]?[1-5])?(SU|MO|TU|WE|TH|FR|SA)$/.exec(d));
  if (months === null || dates === null || places === null || weekdays?.some((d) => !d) || (!weekdays && !dates)) return null;
  // Of a year, only one named month is sure to be read as it was meant.
  if (yearly ? months?.length !== 1 || (months[0] ?? 0) < 1 : months !== undefined) return null;

  const inMonth = (year: number, month: number): number[] => {
    const start = Date.UTC(year, month, 1), length = Math.round((Date.UTC(year, month + 1, 1) - start) / DAY), days: number[] = [];
    for (let d = 1; d <= length; d++) {
      const back = d - length - 1, code = CODES[new Date(start + (d - 1) * DAY).getUTCDay()];
      if (dates && !dates.includes(d) && !dates.includes(back)) continue;
      if (weekdays && !weekdays.some((w) => w?.[2] === code && (!w?.[1] || [Math.ceil(d / 7), -Math.ceil(-back / 7)].includes(Number(w[1]))))) continue;
      days.push(start + (d - 1) * DAY);
    }
    return places ? days.filter((_, i) => places.includes(i + 1) || places.includes(i - days.length)) : days;
  };

  const began = new Date(first), out: number[] = [], end = from + YEARS * 366 * DAY;
  let nth = 0;
  // The months from the first on, at most a century of them.
  for (let k = 0; k < 1200 / every + 1; k++) {
    const month = yearly ? (months?.[0] ?? 1) - 1 : began.getUTCMonth() + k * every, year = began.getUTCFullYear() + (yearly ? k * every : 0);
    for (const day of inMonth(year, month)) {
      if (day < first) continue;
      if (nth === 0 && day !== first) return null;
      if (++nth > count || day > end || out.length === MOST) return out;
      if (day >= from) out.push(day);
    }
    // Nothing in the month it began in: it is not on its own rule.
    if (nth === 0) return null;
  }
  return out;
}
