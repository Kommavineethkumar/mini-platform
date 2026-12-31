// What more there is to an answer the command bar worked out (state/calc.ts): a distance in the other units, a time in other cities,
// a day's week, a tip at other rates. The first few are rows under the answer, all of them are on the card beside it, and each is
// worked out here with nothing asked of anybody. Pure.
import { canonicalZone, resolveZone } from "@mini/types/zones";
import { calculate, clock, convert, formatDay, formatNumber, inTwo, isMetric, longSaid, toRadix, unitsLike, wallIn, type CalcResult } from "../../state/calc";
import type { PastAnswer } from "../../state/calcHistory";
import type { PaletteItem } from "../../state/rank";
import type { PaletteGroup } from "./bar";

const DAY_MS = 86_400_000;
export interface MoreAnswer { id: string; /** What it is: "Miles", "New York". */ label: string; display: string; copy: string }

/** How many are rows of the list; the card has the rest. */
export const MORE_ROWS = 3;
const CARD_MAX = 8;

const NAMES: Record<string, string> = {
  mm: "Millimetres", cm: "Centimetres", m: "Metres", km: "Kilometres", in: "Inches", ft: "Feet", yd: "Yards", mi: "Miles", nmi: "Nautical miles",
  mg: "Milligrams", g: "Grams", kg: "Kilograms", oz: "Ounces", lb: "Pounds", st: "Stones", t: "Tonnes", ms: "Milliseconds", s: "Seconds", min: "Minutes", h: "Hours", d: "Days", wk: "Weeks",
  "°C": "Celsius", "°F": "Fahrenheit", K: "Kelvin", ml: "Millilitres", L: "Litres", tsp: "Teaspoons", tbsp: "Tablespoons", "fl oz": "US fluid ounces", cup: "US cups", pint: "US pints", qt: "US quarts", gal: "US gallons",
  "km/h": "Kilometres an hour", mph: "Miles an hour", "m/s": "Metres a second", knots: "Knots", "m²": "Square metres", "ft²": "Square feet", ha: "Hectares", acre: "Acres", "km²": "Square kilometres", "mi²": "Square miles",
  kJ: "Kilojoules", kcal: "Kilocalories", kWh: "Kilowatt hours", B: "Bytes",
};
export const unitName = (label: string): string => NAMES[label] ?? label;
/** To the digits a person can use: 5,468 yards, not 5,468.066492. The answer itself keeps them all. */
const short = (v: number): number => (Math.abs(v) >= 1000 ? Math.round(v) : Number(v.toPrecision(5)));
const withUnit = (n: string, u: string) => (u.startsWith("°") ? `${n}${u}` : `${n} ${u}`);

/** After the units people think in, however near they are in size. */
const SELDOM: ReadonlySet<string> = new Set(["yd", "mm", "mg", "ms", "K", "knots", "pint", "tsp", "kWh", "km²", "mi²", "B"]);
/** Known when they are asked for, and offered last. */
const RARE: ReadonlySet<string> = new Set(["nmi", "st", "t", "qt"]);
function units({ n, from, to }: NonNullable<CalcResult["unit"]>): MoreAnswer[] {
  const size = (u: string) => { const v = Math.abs(convert(n, from, u) ?? 0); return v && v >= 0.01 && v < 1e7; };
  // Like the unit that was asked for first, those near one in size before the rest.
  const far = (u: string) => Math.abs(Math.log10(Math.abs(convert(n, from, u) ?? 1) || 1)) + (isMetric(u) === isMetric(to) ? 0 : 0.5) + (SELDOM.has(u) ? 2 : RARE.has(u) ? 9 : 0);
  // A person's height in feet and inches, a length of time in hours and minutes: what the decimal is read for.
  const pair = to === "ft" || (isMetric(from) && to === "in") ? "ft" as const : to === "h" ? "h" as const : null, two = pair && inTwo(convert(n, from, pair) ?? 0, pair);
  const said: MoreAnswer[] = two ? [{ id: "u:two", label: pair === "ft" ? "Feet and inches" : "Hours and minutes", display: two, copy: two }] : [];
  return [...said, ...unitsLike(from).filter((u) => u !== to && size(u)).sort((a, b) => far(a) - far(b)).map((u) => {
    const v = short(convert(n, from, u) ?? 0);
    return { id: `u:${u}`, label: unitName(u), display: withUnit(formatNumber(v), u), copy: withUnit(formatNumber(v, false), u) };
  })];
}

/** Where people are asked to meet from, the reader's own place first. */
const CITIES = ["San Francisco", "New York", "London", "Berlin", "Dubai", "India", "Singapore", "Tokyo", "Sydney"];
export interface CityTime { label: string; zone: string; time: string; /** 0 to 24, for the line of the day. */ hour: number; /** "Sun", when it is another day there than where the answer is. */ day: string; own?: boolean }
export function cityTimes(c: CalcResult, local: string, locale?: string): CityTime[] {
  if (c.kind !== "tz" || !c.to) return [];
  const at = new Date(c.value), here = wallIn(at, c.to.zone), seen = new Set([canonicalZone(c.to.zone)]);
  const one = (label: string, zone: string, own?: boolean): CityTime[] => {
    const known = canonicalZone(zone);
    if (!known || seen.has(known)) return [];
    seen.add(known);
    const w = wallIn(at, known), other = w.d !== here.d;
    return [{ label, zone: known, time: clock(w), hour: w.h + w.mi / 60, day: other ? new Date(Date.UTC(w.y, w.mo - 1, w.d)).toLocaleDateString(locale, { timeZone: "UTC", weekday: "short" }) : "", ...(own ? { own } : {}) }];
  };
  return [...one("Where you are", local, true), ...(c.from && c.from.zone !== local ? one(c.from.label, c.from.zone) : []), ...CITIES.flatMap((name) => { const z = resolveZone(name); return z ? one(name, z.zone) : []; })];
}
/** Office hours, or near enough, so a time that suits both ends can be seen. */
export const awake = (hour: number): "work" | "day" | "night" => (hour >= 9 && hour < 18 ? "work" : hour >= 7 && hour < 22 ? "day" : "night");

/** Weekdays from the first day up to the last, which is not counted, as "days until" does not count it. */
export function weekdaysIn(from: number, to: number): number {
  const n = Math.round((to - from) / DAY_MS), weeks = Math.floor(n / 7);
  let out = weeks * 5;
  for (let i = weeks * 7; i < n; i++) { const d = new Date(from + i * DAY_MS).getUTCDay(); if (d && d !== 6) out++; }
  return out;
}
/** The ISO week a day is in. */
export function weekOf(day: number): number {
  const d = new Date(day), thu = day + (4 - (d.getUTCDay() || 7)) * DAY_MS, year = Date.UTC(new Date(thu).getUTCFullYear(), 0, 1);
  return Math.ceil(((thu - year) / DAY_MS + 1) / 7);
}
const many = (n: number, one: string): string => `${formatNumber(n)} ${one}${n === 1 ? "" : "s"}`;
/** "2 months, 11 days" between two days. */
function monthsSaid(from: number, to: number): string | null {
  const a = new Date(from), b = new Date(to);
  let m = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth(), d = b.getUTCDate() - a.getUTCDate();
  if (d < 0) { m--; d += new Date(Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), 0)).getUTCDate(); }
  const y = Math.floor(m / 12);
  return m > 0 ? [y ? many(y, "year") : "", m % 12 ? many(m % 12, "month") : "", d ? many(d, "day") : ""].filter(Boolean).join(", ") : null;
}

function days([from, to]: [number, number], today: number, locale?: string): MoreAnswer[] {
  const row = (id: string, label: string, display: string): MoreAnswer => ({ id: `d:${id}`, label, display, copy: display });
  if (from === to) {
    const day = new Date(to), iso = day.toISOString().slice(0, 10), left = Math.round((to - today) / DAY_MS), n = Math.round((to - Date.UTC(day.getUTCFullYear(), 0, 1)) / DAY_MS) + 1;
    return [
      row("long", "In full", formatDay(day, locale, true)), row("iso", "For a file or a form", iso), row("week", "Week of the year", `Week ${weekOf(to)}`),
      ...(Math.abs(left) > 13 ? [row("away", "Weeks away", `${many(Math.floor(Math.abs(left) / 7), "week")}${Math.abs(left) % 7 ? `, ${many(Math.abs(left) % 7, "day")}` : ""}${left < 0 ? " ago" : ""}`)] : []),
      row("nth", "Day of the year", `Day ${n}`),
    ];
  }
  const n = Math.round((to - from) / DAY_MS), months = monthsSaid(from, to);
  return [
    ...(n > 7 ? [row("weeks", "In weeks", `${many(Math.floor(n / 7), "week")}${n % 7 ? `, ${many(n % 7, "day")}` : ""}`)] : []), row("work", "Weekdays", many(weekdaysIn(from, to), "weekday")),
    ...(months ? [row("months", "In months", months)] : []), row("ends", "Weekend days", many(n - weekdaysIn(from, to), "day")), row("hours", "In hours", many(n * 24, "hour")),
  ];
}

/** 0.375 as 3/8, when a small fraction says it exactly. */
export function fractionOf(v: number): string | null {
  const whole = Math.trunc(v), rest = Math.abs(v - whole);
  if (rest < 1e-9 || Math.abs(v) > 1e6) return null;
  for (let d = 2; d <= 64; d++) { const n = Math.round(rest * d); if (n && n < d && Math.abs(n / d - rest) < 1e-9) return `${v < 0 ? "-" : ""}${whole ? `${Math.abs(whole)} ` : ""}${n}/${d}`; }
  return null;
}
function numbers(v: number): MoreAnswer[] {
  const row = (id: string, label: string, display: string, copy = display): MoreAnswer => ({ id: `n:${id}`, label, display, copy });
  const whole = Number.isInteger(Number(v.toPrecision(12))), two = Math.round(v * 100) / 100, fraction = fractionOf(v), big = Math.abs(v);
  const words = big >= 1e6 && big < 1e15 ? ([[1e12, "trillion"], [1e9, "billion"], [1e6, "million"]] as const).find(([n]) => big >= n) : undefined;
  return [
    ...(words ? [row("words", "In words", `${formatNumber(Number((v / words[0]).toPrecision(4)))} ${words[1]}`)] : []),
    ...(!whole && Math.abs(two - v) > 1e-9 ? [row("two", "To two places", two.toLocaleString("en-US", { minimumFractionDigits: 2 }), two.toFixed(2))] : []),
    ...(!whole ? [row("round", "Rounded", formatNumber(Math.round(v)), formatNumber(Math.round(v), false))] : []),
    ...(fraction ? [row("part", "As a fraction", fraction)] : []),
    ...(!whole && big < 10 ? [row("pct", "As a percentage", `${formatNumber(Number((v * 100).toPrecision(8)))}%`)] : []),
    row("double", "Doubled", formatNumber(v * 2), formatNumber(v * 2, false)), row("half", "Halved", formatNumber(v / 2), formatNumber(v / 2, false)),
    ...(whole && big >= 10 && big <= Number.MAX_SAFE_INTEGER ? [row("hex", "In hex", toRadix(Math.round(v), 16))] : []),
  ];
}
function bases(v: number): MoreAnswer[] {
  if (!Number.isSafeInteger(v)) return numbers(v);
  return ([[10, "In decimal"], [16, "In hex"], [2, "In binary"], [8, "In octal"]] as const).map(([r, label]) => ({ id: `b:${r}`, label, display: r === 10 ? formatNumber(v) : toRadix(v, r), copy: toRadix(v, r) }));
}
function lengths(c: CalcResult): MoreAnswer[] {
  if (!/^-?(?:\d+[hms]\s?)+$/.test(c.display)) return []; // A time of day, not a length.
  const row = (u: string, by: number): MoreAnswer => ({ id: `s:${u}`, label: `In ${u}`, display: many(Number((c.value / by).toPrecision(8)), u.slice(0, -1)), copy: formatNumber(c.value / by, false) });
  return [row("minutes", 60), row("hours", 3600), row("seconds", 1), { id: "s:five", label: "Five times", display: longSaid(c.value * 5), copy: longSaid(c.value * 5) }];
}
/** A question of the same bill in a word or two: "20% tip", "Split 3 ways". `said`: the rate in the answer itself. */
function nearLabel(q: string, said: string): string {
  const ways = /split (\d+) ways/.exec(q)?.[1], rate = /(\d+(?:\.\d+)?)%/.exec(q)?.[1];
  if (ways) return `Split ${ways} ways${rate ? ", with tip" : ""}`;
  if (/ with .* tip$/.test(q)) return said.includes(`${rate}%`) ? "With the tip" : `With ${rate}% tip`;
  return `${rate}% ${/off/.test(q) ? "off" : "tip"}`;
}

/** Everything else the answer says. Never what the answer itself is. */
export function moreAnswers(c: CalcResult, { now = new Date(), zone, locale }: { now?: Date; zone: string; locale?: string }): MoreAnswer[] {
  const w = wallIn(now, zone), today = Date.UTC(w.y, w.mo - 1, w.d);
  const list = c.near?.length ? c.near.flatMap((q): MoreAnswer[] => { const a = calculate(q, { now, zone, locale }); return a ? [{ id: `q:${q}`, label: nearLabel(q, c.detail), display: a.display, copy: a.copy }] : []; })
    : c.unit ? units(c.unit) : c.days ? days(c.days, today, locale) : c.kind === "tz" ? cityTimes(c, zone, locale).map((t) => ({ id: `z:${t.zone}`, label: t.label, display: `${t.time}${t.day ? `, ${t.day}` : ""}`, copy: `${t.time}${t.day ? `, ${t.day}` : ""} ${t.own ? "" : t.label}`.trim() }))
    : c.kind === "math" ? numbers(c.value) : c.kind === "base" ? bases(c.value) : c.kind === "span" ? lengths(c) : [];
  return list.filter((m) => m.display !== c.display).slice(0, CARD_MAX);
}

// ---------------------------------------------------------------- the month a day is in

export interface MonthDay { n: number; at: number; on: boolean; today: boolean; within: boolean }
/** The month of the last day, in weeks: the days from the first to the last are `within`. `null`: a gap before the 1st. */
export function monthOf([from, to]: [number, number], today: number, firstDay = 1): { title: Date; heads: number[]; weeks: (MonthDay | null)[][] } {
  const d = new Date(to), y = d.getUTCFullYear(), m = d.getUTCMonth(), first = Date.UTC(y, m, 1), count = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const lead = (new Date(first).getUTCDay() - firstDay + 7) % 7;
  const cells: (MonthDay | null)[] = [...Array.from({ length: lead }, () => null), ...Array.from({ length: count }, (_, i) => { const at = first + i * DAY_MS; return { n: i + 1, at, on: at === to || at === from, today: at === today, within: at > from && at < to }; })];
  while (cells.length % 7) cells.push(null);
  return { title: d, heads: Array.from({ length: 7 }, (_, i) => (i + firstDay) % 7), weeks: Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7)) };
}

// ---------------------------------------------------------------- rows

const MORE = "calc:", PAST = "past:";
export const ANSWERS_LIST_KEY = "launcher:answers";
export const moreRows = (more: readonly MoreAnswer[], kind: CalcResult["kind"]): PaletteItem[] => more.slice(0, MORE_ROWS).map((m) => ({ id: `${MORE}${m.id}`, kind: "calc", title: m.display, sub: m.label, icon: ANSWER_ICON[kind], data: { kind: "math", value: 0, display: m.display, copy: m.copy, detail: m.label } satisfies CalcResult }));
/** The part of the answer a row is, by its id on the card. */
export const moreIdOf = (it: PaletteItem | undefined): string | null => (it?.id.startsWith(MORE) ? it.id.slice(MORE.length) : null);

const ASK = /^\s*(?:=|(?:(?:my|recent|last|past)\s+)?(?:answers|calculations|sums))\s*$/i;
/** "=" alone, "answers", "recent sums": what was worked out lately is asked for. */
export const asksForAnswers = (q: string): boolean => ASK.test(q);
/** The mark of each kind of answer. */
export const ANSWER_ICON: Record<CalcResult["kind"], string> = { math: "plus", unit: "refresh", base: "code", tz: "clock", date: "cal", share: "split", span: "clock" };
export const pastRow = (a: PastAnswer): PaletteItem => ({ id: `${PAST}${a.q}`, kind: "view", title: a.display, sub: a.q, icon: ANSWER_ICON[a.kind], data: { past: a } });
export const pastOf = (it: PaletteItem | undefined): PastAnswer | null => (it?.id.startsWith(PAST) ? (it.data as { past: PastAnswer }).past : null);
/** First. After "=" alone nothing else follows: there is no word in it to look for. */
export const placeAnswers = (groups: readonly PaletteGroup[], items: PaletteItem[], q: string): PaletteGroup[] => (items.length ? [{ kind: "view", key: ANSWERS_LIST_KEY, title: "Your recent answers", items }, ...(q.trim() === "=" ? [] : groups)] : [...groups]);
