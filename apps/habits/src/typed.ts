// A habit from one line of plain typing: "Piano twice a week", "Gym on Mon and Thu", "Drink water, 8 glasses". What is not
// said is every day, once. The words it knows are English; anything else stays in the name. Pure.
import { AMOUNT_MAX, howOften, NAME_MAX, oneLine, UNIT_MAX } from "./core";
import { DAY_IDS, type DayId } from "./days";
import type { Details } from "./edits";

const NUMBERS: Record<string, number> = { once: 1, one: 1, twice: 2, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7 };
const DAY = "(?:mon(?:days?)?|tue(?:s(?:days?)?)?|wed(?:nesdays?)?|thu(?:rs?(?:days?)?)?|fri(?:days?)?|sat(?:urdays?)?|sun(?:days?)?)";
const WEEK = /[\s,]+(?:(once|twice)|(\d|one|two|three|four|five|six|seven)\s+(?:times|days)|(\d)\s?x)(?:\s*\/\s*|\s+(?:a|per|each|every)\s+)week\s*$/i;
/** "Gym 3 times weekly", "yoga every week". */
const WEEKLY = /[\s,]+(?:(?:(once|twice)|(\d|one|two|three|four|five|six|seven)\s+(?:times|days)|(\d)\s?x)\s+weekly|weekly|(?:every|each)\s+week)\s*$/i;
const DAYS = new RegExp(`[\\s,]+(?:on\\s+|every\\s+|each\\s+)?(${DAY}(?:\\s*(?:,|/|&|and|\\s)\\s*(?:and\\s+)?${DAY})*)\\s*$`, "i");
const SETS: readonly [RegExp, DayId[]][] = [
  [/[\s,]+(?:on\s+|every\s+)?(?:weekdays?|work\s?days?)\s*$/i, DAY_IDS.slice(0, 5)],
  [/[\s,]+(?:(?:on|at|every)\s+)?(?:the\s+)?weekends?\s*$/i, DAY_IDS.slice(5)],
];
/** "Vitamins twice a day", "Stretch 3x a day": how many a day asks for. */
const PER_DAY = /[\s,]+(?:(once|twice)|(\d{1,3}|one|two|three|four|five|six|seven)(?:\s+times|\s?x))(?:\s*\/\s*|\s+(?:a|per|each|every)\s+)day\s*$/i;
const EVERY_DAY = /[\s,]+(?:every\s?day|daily|each\s+day)\s*$/i;
/** The same said first: "every Sunday call Mum". */
const FIRST = new RegExp(`^((?:every|each)\\s+(?:${DAY}(?:\\s*(?:,|/|&|and)\\s*(?:and\\s+)?${DAY})*|weekdays?|weekends?|day|week))\\s*,?\\s+(\\S.*)$`, "i");
/** "Gym mon to fri". */
const STRETCH = new RegExp(`[\\s,]+(?:on\\s+|every\\s+|from\\s+)?(${DAY})\\s*(?:-|–|—|to|through)\\s*(${DAY})\\s*$`, "i");
/** The comma of "10,000 steps" is part of the number. */
const AMOUNT = /,(?:\s+|(?<!\d,))(\d{1,3}(?:,\d{3})+|\d{1,6}|\d{1,3}k)\s+(\p{L}[\p{L}\s]*)$/u;
/** Without a comma before it, as people say it: "Walk 10,000 steps". Only with a unit that is nothing but one. */
const PLAIN = /\s+(\d{1,3}(?:,\d{3})+|\d{1,6}|\d{1,3}k)\s*(steps|ml|kcal|calories|words)$/iu;
const amountOf = (n = ""): number => Number(n.replace(/,/g, "").replace(/k$/i, "000"));

/** What a line says, ready for `habits.add.v1`; null while it holds no name. */
export function readLine(text: string): (Details & { name: string }) | null {
  let left = oneLine(text, 400);
  const said: Details = {};
  /** Takes what is said at the end off the line; what is not `fits` stays in the name. */
  const take = (re: RegExp, fits: (m: RegExpExecArray) => boolean = () => true): RegExpExecArray | null => { const m = re.exec(left); if (!m?.index || !fits(m)) return null; left = left.slice(0, m.index).trim(); return m; };
  const often = (): boolean => {
    const times = (m: RegExpExecArray): number => { const n = m[2] ?? m[3] ?? m[1] ?? ""; return n ? NUMBERS[n.toLowerCase()] ?? Number(n) : 1; };
    const fits = (m: RegExpExecArray) => times(m) >= 1 && times(m) <= 7, week = take(WEEK, fits) ?? take(WEEKLY, fits);
    if (week) { Object.assign(said, { every: "week", times: times(week) }); return true; }
    for (const [re, days] of SETS) if (take(re)) { Object.assign(said, { every: "days", days: [...days] }); return true; }
    const stretch = take(STRETCH);
    if (stretch) {
      const [a = 0, b = 0] = [stretch[1], stretch[2]].map((d) => DAY_IDS.findIndex((x) => d?.toLowerCase().startsWith(x)));
      Object.assign(said, { every: "days", days: DAY_IDS.filter((_, i) => (i - a + 7) % 7 <= (b - a + 7) % 7) });
      return true;
    }
    const named = take(DAYS);
    if (named) { const all = named[1]?.toLowerCase() ?? ""; Object.assign(said, { every: "days", days: DAY_IDS.filter((d) => new RegExp(`\\b${d}`).test(all)) }); return true; }
    return !!take(EVERY_DAY);
  };
  const amount = (): boolean => {
    const fits = ([, n]: RegExpExecArray) => amountOf(n) >= 1 && amountOf(n) <= AMOUNT_MAX, m = take(AMOUNT, fits) ?? take(PLAIN, fits);
    if (!m) return false;
    Object.assign(said, { amount: amountOf(m[1]), unit: oneLine(m[2], UNIT_MAX) });
    return true;
  };
  const perDay = (): boolean => {
    const times = ([, word, n]: RegExpExecArray): number => { const t = (word ?? n ?? "").toLowerCase(); return NUMBERS[t] ?? Number(t); }, m = take(PER_DAY, (x) => times(x) >= 1);
    if (m && times(m) > 1) said.amount = times(m);
    return !!m;
  };
  // The amount and how often stand in either order at the end of the line.
  const counted = perDay();
  if (often()) { if (!counted && !perDay()) amount(); }
  else if (counted || !amount() || !often()) {
    const first = FIRST.exec(left), was = left;
    if (first) { left = `${first[2]} ${first[1]}`; if (!often()) left = was; else if (!counted && said.amount === undefined && !perDay()) amount(); }
  }
  const name = oneLine(left.replace(/[\s,;:.–-]+$/u, ""), NAME_MAX);
  return name ? { name, ...said } : null;
}

/** How often, in the app's own words: "Twice a week", "Every day, 8 glasses". */
export const oftenOf = (d: Details): string =>
  howOften({ from: 0, every: d.every ?? "day", days: (d.days ?? []).map((x) => DAY_IDS.indexOf(x as DayId)), times: d.times ?? 0, amount: d.amount ?? 1, unit: d.unit ?? "" });
