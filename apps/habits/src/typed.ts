// A habit from one line of plain typing: "Piano twice a week", "Gym on Mon and Thu", "Drink water, 8 glasses". What is not
// said is every day, once. The words it knows are English; anything else stays in the name. Pure.
import { AMOUNT_MAX, howOften, NAME_MAX, oneLine, UNIT_MAX } from "./core";
import { DAY_IDS, type DayId } from "./days";
import type { Details } from "./edits";

const NUMBERS: Record<string, number> = { once: 1, one: 1, twice: 2, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7 };
const DAY = "(?:mon(?:days?)?|tue(?:s(?:days?)?)?|wed(?:nesdays?)?|thu(?:rs?(?:days?)?)?|fri(?:days?)?|sat(?:urdays?)?|sun(?:days?)?)";
const WEEK = /[\s,]+(?:(once|twice)|(\d|one|two|three|four|five|six|seven)\s+(?:times|days)|(\d)\s?x)\s+(?:a|per|each|every)\s+week\s*$/i;
const DAYS = new RegExp(`[\\s,]+(?:on\\s+|every\\s+)?(${DAY}(?:\\s*(?:,|&|and|\\s)\\s*(?:and\\s+)?${DAY})*)\\s*$`, "i");
const SETS: readonly [RegExp, DayId[]][] = [
  [/[\s,]+(?:on\s+|every\s+)?(?:weekdays?|work\s?days?)\s*$/i, DAY_IDS.slice(0, 5)],
  [/[\s,]+(?:(?:on|at|every)\s+)?(?:the\s+)?weekends?\s*$/i, DAY_IDS.slice(5)],
];
const EVERY_DAY = /[\s,]+(?:every\s?day|daily|each\s+day)\s*$/i;
const AMOUNT = /,\s*(\d{1,3})\s+(\p{L}[\p{L}\s]*)$/u;

/** What a line says, ready for `habits.add.v1`; null while it holds no name. */
export function readLine(text: string): (Details & { name: string }) | null {
  let left = oneLine(text, 400);
  const said: Details = {};
  const take = (re: RegExp): RegExpExecArray | null => { const m = re.exec(left); if (!m?.index) return null; left = left.slice(0, m.index).trim(); return m; };
  const often = (): boolean => {
    const week = take(WEEK);
    if (week) { const n = Number(week[2] ?? week[3]) || NUMBERS[(week[1] ?? week[2] ?? "").toLowerCase()] || 1; Object.assign(said, n >= 1 && n <= 7 ? { every: "week", times: n } : {}); return true; }
    for (const [re, days] of SETS) if (take(re)) { Object.assign(said, { every: "days", days: [...days] }); return true; }
    const named = take(DAYS);
    if (named) { const all = named[1]?.toLowerCase() ?? ""; Object.assign(said, { every: "days", days: DAY_IDS.filter((d) => new RegExp(`\\b${d}`).test(all)) }); return true; }
    return !!take(EVERY_DAY);
  };
  const amount = (): boolean => {
    const m = take(AMOUNT), n = Number(m?.[1]);
    if (!m) return false;
    if (n >= 1 && n <= AMOUNT_MAX) Object.assign(said, { amount: n, unit: oneLine(m[2], UNIT_MAX) });
    return true;
  };
  // The amount and how often stand in either order at the end of the line.
  if (often()) amount(); else if (amount()) often();
  const name = oneLine(left.replace(/[\s,;:.–-]+$/u, ""), NAME_MAX);
  return name ? { name, ...said } : null;
}

/** How often, in the app's own words: "Twice a week", "Every day, 8 glasses". */
export const oftenOf = (d: Details): string =>
  howOften({ from: 0, every: d.every ?? "day", days: (d.days ?? []).map((x) => DAY_IDS.indexOf(x as DayId)), times: d.times ?? 0, amount: d.amount ?? 1, unit: d.unit ?? "" });
