// A trip typed as one line: "Lisbon 3 to 7 May", "Oslo 28 Feb - 3 March", "Rome May 3 for 4 nights", "Visit to Ana next weekend". What
// is not a day is its name. The view shows the reading before anything is kept. Pure.
import { addDays, dayOf, daysBetween, isDay, MONTHS, rangeText } from "./days";

export type TripReading = { ok: true; name: string; /** Both or neither. */ from?: string; to?: string } | { ok: false; help: string };

/** A longer stay is more likely a slip than a trip: "3 May to 2 May" is not eleven months. */
const LONG = 200;
const MONTH = `(${MONTHS.map((m) => { const low = m.toLowerCase(); return low === "september" ? "sep(?:t(?:ember)?)?" : `${low.slice(0, 3)}(?:${low.slice(3)})?`; }).join("|").replace("may(?:)?", "may")})\\b\\.?`;
const DAY = "(\\d{1,2})(?:st|nd|rd|th)?", YEAR = "(?:,? (20\\d\\d))?", TO = "\\s*(?:to|until|till|through|-|–|—)\\s*", LEAD = "(?:(?:,|\\b(?:from|on|between))\\s*)*";
const FOR = /^,?\s*(?:for )?(?:(a|\d{1,3}) (nights?|days?|weeks?))\b/;
const monthOf = (word: string | undefined): number => MONTHS.findIndex((m) => m.toLowerCase().startsWith((word ?? "").slice(0, 3))) + 1;

interface Span { from: string; to: string; at: number; length: number }

/** The first `day` `month` that is not over yet, or the one in `year`. */
function coming(day: string | undefined, month: string | undefined, year: string | undefined, today: string): string | null {
  const m = monthOf(month), d = Number(day);
  if (year) return dayOf(Number(year), m, d);
  const now = Number(today.slice(0, 4));
  return [now, now + 1, now + 2, now + 3, now + 4].map((y) => dayOf(y, m, d)).find((x) => x !== null && x >= today) ?? null;
}
/** The same day and month, on or after `from`. */
const after = (from: string, day: string | undefined, month: string | undefined, year: string | undefined): string | null => coming(day, month, year, from);

function span(low: string, today: string): Span | null {
  const RANGES: readonly [string, (m: RegExpExecArray) => [string | null, string | null]][] = [
    [`(\\d{4}-\\d\\d-\\d\\d)(?:${TO}(\\d{4}-\\d\\d-\\d\\d))?`, (m) => [isDay(m[1]) ? m[1] : null, m[2] ? (isDay(m[2]) ? m[2] : null) : null]],
    // "28 May to 3 June 2027", "28 May 2027 to 3 June 2027"
    [`${DAY} ${MONTH}${YEAR}${TO}${DAY} ${MONTH}${YEAR}`, (m) => { const from = coming(m[1], m[2], m[3] ?? (m[6] && monthOf(m[2]) <= monthOf(m[5]) ? m[6] : undefined), today); return [from, from && after(from, m[4], m[5], m[6])]; }],
    [`${MONTH} ${DAY}${YEAR}${TO}${MONTH} ${DAY}${YEAR}`, (m) => { const from = coming(m[2], m[1], m[3] ?? (m[6] && monthOf(m[1]) <= monthOf(m[4]) ? m[6] : undefined), today); return [from, from && after(from, m[5], m[4], m[6])]; }],
    // "3 to 7 May", "May 3 to 7"
    [`${DAY}${TO}${DAY} ${MONTH}${YEAR}`, (m) => { const from = coming(m[1], m[3], m[4], today); return [from, from && after(from, m[2], m[3], m[4])]; }],
    [`${MONTH} ${DAY}${TO}${DAY}\\b${YEAR}`, (m) => { const from = coming(m[2], m[1], m[4], today); return [from, from && after(from, m[3], m[1], m[4])]; }],
    [`${DAY} ${MONTH}${YEAR}`, (m) => [coming(m[1], m[2], m[3], today), null]],
    [`${MONTH} ${DAY}\\b${YEAR}`, (m) => [coming(m[2], m[1], m[3], today), null]],
    ["(this|next) weekend\\b", (m) => { const sat = addDays(today, (6 - new Date(`${today}T00:00:00Z`).getUTCDay() + 7) % 7 + (m[1] === "next" ? 7 : 0)); return [sat, addDays(sat, 1)]; }],
    ["(today|tomorrow)\\b", (m) => [addDays(today, m[1] === "today" ? 0 : 1), null]],
  ];
  for (const [text, read] of RANGES) {
    const m = new RegExp(`${LEAD}(?<![\\p{L}\\d-])${text}`, "u").exec(low);
    if (!m) continue;
    const [from, last] = read(m);
    if (!from) continue;
    const end = m.index + m[0].length, stay = last ? null : FOR.exec(low.slice(end));
    const n = stay ? (stay[1] === "a" ? 1 : Number(stay[1])) * (stay[2]?.startsWith("week") ? 7 : 1) - (stay[2]?.startsWith("day") ? 1 : 0) : 0;
    return { from, to: last ?? addDays(from, Math.max(0, n)), at: m.index, length: m[0].length + (stay?.[0].length ?? 0) };
  }
  return null;
}

export function readTripLine(line: string, today: string): TripReading {
  const text = line.replace(/\s+/g, " ").trim();
  if (/(?<!\d)\d{1,2}[/.]\d{1,2}(?:[/.]\d{2,4})?(?!\d)/.test(text)) return { ok: false, help: "Write the days with their month in words, like 3 to 7 May." };
  const s = span(text.toLowerCase(), today);
  const name = (s ? `${text.slice(0, s.at)} ${text.slice(s.at + s.length)}` : text).replace(/\s+/g, " ").replace(/^[\s,;:-]+|[\s,;:-]+$/g, "").replace(/\s+(?:from|on|in|for)$/i, "").trim();
  if (!name) return { ok: false, help: "Say where to, like Lisbon 3 to 7 May." };
  if (s && (s.to < s.from || daysBetween(s.from, s.to) > LONG)) return { ok: false, help: "Look at the two days again: the last one comes before the first." };
  return { ok: true, name: name.charAt(0).toUpperCase() + name.slice(1), ...(s ? { from: s.from, to: s.to } : {}) };
}

const nightsText = (n: number): string => (n === 0 ? "1 day" : `${n} ${n === 1 ? "night" : "nights"}`);
/** "3 to 7 May 2027, 4 nights", or how to say the days. */
export const daysText = (r: Extract<TripReading, { ok: true }>, today: string): string =>
  (r.from && r.to ? `${rangeText(r.from, r.to, today)}, ${nightsText(daysBetween(r.from, r.to))}` : "without its days yet. Add them, like 3 to 7 May");

/** Lines to start from, with days that can be typed over: from a Friday at least a week away. */
export function tripStarters(today: string): { name: string; line: string }[] {
  const week = addDays(today, 7), friday = addDays(week, (5 - new Date(`${week}T00:00:00Z`).getUTCDay() + 7) % 7);
  return ([["Weekend away", 2], ["A week away", 7], ["Family visit", 3]] as const).map(([name, nights]) => ({ name, line: `${name} ${rangeText(friday, addDays(friday, nights), friday)}` }));
}
