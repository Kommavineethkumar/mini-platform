// A trip typed as one line: "Lisbon 3 to 7 May", "Oslo 28 Feb - 3 March", "Rome May 3 for 4 nights", "Visit to Ana next weekend". What
// is not a day is its name. The view shows the reading before anything is kept. Pure.
import { sayDaysOf } from "@mini/sdk/days";
import { addDays, dayOf, daysBetween, MONTHS, rangeText } from "./days";

export type TripReading = { ok: true; name: string; /** Both or neither. */ from?: string; to?: string } | { ok: false; help: string };

/** A longer stay is more likely a slip than a trip: "3 May to 2 May" is not eleven months. */
const LONG = 200;
const LOOK_AGAIN = "Look at the two days again: the last one comes before the first.";
const word = (m: string): string => { const low = m.toLowerCase(); return low === "may" ? low : low === "september" ? "sep(?:t(?:ember)?)?" : `${low.slice(0, 3)}(?:${low.slice(3)})?`; };
const month = (n: 1 | 2): string => `(?<m${n}>${MONTHS.map(word).join("|")})(?![\\p{L}\\d])\\.?`;
/** Good Friday and Easter Monday are names, not the day before a date. */
const WEEKDAY = "(?:(?<!\\b(?:good|easter) )(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?\\.?,? )?";
/** A first number over 31 is part of the name, like Area 51. A last one is a slip to ask about. */
const day = (n: 1 | 2): string => `(?<d${n}>${n === 1 ? "0?[1-9]|[12]\\d|3[01]" : "\\d{1,2}"})(?:st|nd|rd|th)?\\b`;
const year = (n: 1 | 2): string => `(?:,? (?<y${n}>20\\d\\d))?`;
const iso = (n: 1 | 2): string => `(?<y${n}>(?:19|20|21)\\d\\d)-(?<m${n}>0[1-9]|1[0-2])-(?<d${n}>\\d\\d)(?!\\d)`;
const dayFirst = (n: 1 | 2): string => `${WEEKDAY}${day(n)} ${month(n)}${year(n)}`, monthFirst = (n: 1 | 2): string => `${WEEKDAY}${month(n)} ${day(n)}${year(n)}`;
const TO = "\\s*(?:to|until|till|through|-|–|—)\\s*", LEAD = "(?:(?:,|\\b(?:from|on|between))\\s*){0,3}";
/** A number that counts something is no day: "May 3 - 4 people", "May 3 to 7 pm". */
const NOT_DAYS = "(?!\\s*(?:people|persons?|of us|friends?|adults?|children|kids|guests?|travell?ers?|nights?|days?|weeks?|hours?|[ap]m|o[’']clock)\\b)";
/** The ways to write the first and the last day, with `to` between them. */
const ranges = (to: string): string[] => [
  `${iso(1)}${to}${iso(2)}`,
  // "28 May to 3 June 2027", "May 28 to June 3", "3 May to May 7", "Dec 28 - 3 Jan"
  ...[dayFirst, monthFirst].flatMap((first) => [dayFirst, monthFirst].map((last) => `${first(1)}${to}${last(2)}`)),
  // "3 to 7 May", "May 3 to 7"
  `${WEEKDAY}${day(1)}${to}${dayFirst(2)}`, `${WEEKDAY}${month(1)} ${day(1)}${to}${WEEKDAY}${day(2)}${year(2)}${NOT_DAYS}`,
  // "3 May to 7", where nothing else is said of the 7: "3 May - 4 people" is one day.
  `${dayFirst(1)}${to}${WEEKDAY}${day(2)}${year(2)}(?=\\s*(?:$|[,;.)]))`,
];
const NAMED = (n: 1 | 2): string => `(?<!\\b(?:good|easter) )(?<w${n}>mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?(?![\\p{L}\\d])`;
/** Ranges come before single days, so that no range is read as one of its days. */
const DAYS = [
  ...ranges(TO), ...ranges("\\s*(?:and|&)\\s*").map((days) => `between ${days}`),
  iso(1),
  dayFirst(1), monthFirst(1),
  "(?<weekend>this|next) weekend\\b", "(?<near>today|tomorrow)\\b",
  // "friday to sunday", "from friday for 3 nights". A day of the week alone can be a name, like Sunday lunch.
  `${NAMED(1)}${TO}${NAMED(2)}`, `(?:on|from|this) ${NAMED(1)}`,
].map((days) => new RegExp(`${LEAD}(?<![\\p{L}\\d-]|\\d[/.])${days}`, "iu"));
const STAY = /^,?\s*(?:for )?(?:a|(\d{1,3})) (night|day|week)s?\b/i;
/** The same in front of the day: "for 4 nights from 3 May". Without "for" only before "from", else it can be a name. */
const STAY_BEFORE = /(?:^|[\s,])(for )?(?:a|(\d{1,3})) (night|day|week)s?,?\s*$/i;
/** Days in numbers, like 3/5: which one is the month depends on who reads it. */
const NUMBERS = "(?<![\\p{L}\\d])\\d{1,2}[/.]\\d{1,2}(?:[/.]\\d{2,4})?(?!\\d)";
const IN_NUMBERS = new RegExp(NUMBERS, "u"), HALF_IN_NUMBERS = new RegExp(`${NUMBERS}${TO}\\n|\\n${TO}${NUMBERS}`, "iu");

type Parts = Partial<Record<string, string>>;
interface Range { from: string; to: string }

const monthOf = (m = ""): number => Number(m) || MONTHS.findIndex((x) => x.toLowerCase().startsWith(m.slice(0, 3).toLowerCase())) + 1;
/** "April has 30 days.", or null for a real day. Without a year, 29 February is real. */
function notThere(y: number | undefined, m: number, d: number): string | null {
  if (dayOf(y ?? 2028, m, d)) return null;
  const count = !y && m === 2 ? "28 or 29" : new Date(Date.UTC(y ?? 2028, m, 0)).getUTCDate();
  return `${MONTHS[m - 1]}${y ? ` ${y}` : ""} has ${count} days.`;
}

/** The days in the years given, or else the first ones that are not over yet. What is wrong with them, if they are not real days. */
function dated(p: Parts, nights: number, today: string): Range | string {
  const m1 = monthOf(p.m1 ?? p.m2), m2 = monthOf(p.m2 ?? p.m1), d1 = Number(p.d1), d2 = Number(p.d2 ?? p.d1);
  const newYear = m1 * 100 + d1 > m2 * 100 + d2 ? 1 : 0;
  const y2 = p.y2 ? Number(p.y2) : p.y1 ? Number(p.y1) + newYear : undefined, y1 = p.y1 ? Number(p.y1) : y2 && y2 - newYear;
  const wrong = notThere(y1, m1, d1) ?? notThere(y2, m2, d2);
  if (wrong) return wrong;
  // From last year, for a stay that began in it, to the next leap year.
  const now = Number(today.slice(0, 4));
  for (const y of y2 ? [y2] : [-1, 0, 1, 2, 3, 4].map((n) => now + n)) {
    const from = dayOf(y1 ?? y - newYear, m1, d1), to = p.d2 ? dayOf(y, m2, d2) : from && addDays(from, nights);
    if (from && to && (y2 || to >= today)) return { from, to };
  }
  return LOOK_AGAIN;
}

/** Counted from today. On a Sunday, this weekend is the one that began yesterday. */
function near(p: Parts, nights: number, today: string): Range {
  if (p.weekend) {
    const weekday = new Date(`${today}T00:00:00Z`).getUTCDay(), sat = addDays(today, (weekday === 0 ? -1 : 6 - weekday) + (p.weekend.toLowerCase() === "next" ? 7 : 0));
    return { from: sat, to: addDays(sat, 1) };
  }
  if (p.w1) {
    // The next such day, and today when it is one.
    const next = (name: string, after: string): string => addDays(after, (["sun", "mon", "tue", "wed", "thu", "fri", "sat"].indexOf(name.slice(0, 3).toLowerCase()) - new Date(`${after}T00:00:00Z`).getUTCDay() + 7) % 7);
    const from = next(p.w1, today);
    return { from, to: p.w2 ? next(p.w2, addDays(from, 1)) : addDays(from, nights) };
  }
  const from = addDays(today, p.near?.toLowerCase() === "today" ? 0 : 1);
  return { from, to: addDays(from, nights) };
}

/** The days in `text` and where they stand in it, what is wrong with them, or null for none. */
function span(text: string, today: string): (Range & { at: number; end: number }) | string | null {
  let wrong: string | null = null;
  for (const days of DAYS) {
    const m = days.exec(text), p: Parts | undefined = m?.groups;
    if (!m || !p) continue;
    const end = m.index + m[0].length, one = !p.d2 && !p.weekend && !p.w2, stay = one ? STAY.exec(text.slice(end)) : null;
    const said = one && !stay ? STAY_BEFORE.exec(text.slice(0, m.index)) : null, before = said && (said[1] || /^\W*from\b/i.test(m[0])) ? said : null;
    const unit = (stay?.[2] ?? before?.[3])?.toLowerCase(), count = Number(stay?.[1] ?? before?.[2] ?? 1);
    const nights = !unit ? 0 : unit === "week" ? count * 7 : unit === "day" ? Math.max(0, count - 1) : count;
    const range = p.d1 ? dated(p, nights, today) : near(p, nights, today);
    if (typeof range !== "string") return { ...range, at: before ? before.index : m.index, end: end + (stay?.[0].length ?? 0) };
    if (p.d2) return range;
    // "Route 31 June 3": the other way round may be a real day.
    wrong ??= range;
  }
  return wrong;
}

export function readTripLine(line: string, today: string): TripReading {
  const text = line.replace(/\s+/g, " ").trim(), s = span(text, today);
  if (typeof s === "string") return { ok: false, help: s };
  // The line break marks where the days were.
  const rest = s ? `${text.slice(0, s.at)}\n${text.slice(s.end)}` : text;
  if ((s ? HALF_IN_NUMBERS : IN_NUMBERS).test(rest)) return { ok: false, help: `Write the days with their month in words, like ${sayDaysOf(3, 7, "May")}.` };
  const name = rest.replace(/\s+/g, " ").replace(/^[\s,;:-]+|[\s,;:-]+$/g, "").replace(/\s+(?:from|on|in|for)$/i, "").trim();
  if (!name) return { ok: false, help: `Say where to, like Lisbon ${sayDaysOf(3, 7, "May")}.` };
  if (s && (s.to < s.from || daysBetween(s.from, s.to) > LONG)) return { ok: false, help: LOOK_AGAIN };
  return { ok: true, name: name.charAt(0).toUpperCase() + name.slice(1), ...(s ? { from: s.from, to: s.to } : {}) };
}

const nightsText = (n: number): string => (n === 0 ? "1 day" : `${n} ${n === 1 ? "night" : "nights"}`);
/** "3 to 7 May 2027, 4 nights", or how to say the days. */
export const daysText = (r: Extract<TripReading, { ok: true }>, today: string): string =>
  (r.from && r.to ? `${rangeText(r.from, r.to, today)}, ${nightsText(daysBetween(r.from, r.to))}` : `without its days yet. Add them, like ${sayDaysOf(3, 7, "May")}`);

/** Lines to start from, with days that can be typed over: from a Friday at least a week away. */
export function tripStarters(today: string): { name: string; line: string }[] {
  const week = addDays(today, 7), friday = addDays(week, (5 - new Date(`${week}T00:00:00Z`).getUTCDay() + 7) % 7);
  return ([["Weekend away", 2], ["A week away", 7], ["Family visit", 3]] as const).map(([name, nights]) => ({ name, line: `${name} ${rangeText(friday, addDays(friday, nights), friday)}` }));
}
