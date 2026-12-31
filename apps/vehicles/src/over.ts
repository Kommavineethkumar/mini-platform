// What a vehicle cost, how far a litre went and what a litre cost, over a year or over all of them. It all follows from what is written
// down already, for the page and for the Agent alike. Pure. Money is in thousandths (money.ts). As in core.ts, a figure that cannot be
// known is left out: a comparison where a cost is missing, a price with no cost, a distance with one number of the odometer.
import { type Book, economySaid, economyShown, type FillRow, isUse, rateOf, type VehicleRow, type WorkRow } from "./core";
import { addDays, dateText, daysBetween, fullMonth } from "./days";
import { gone } from "./known";
import { toKept } from "./money";

export const EVERY = "all";
/** Years in a row as long as they fit side by side; past that only the ones with something in them. */
const YEARS_ROW = 12;
/** A number of the odometer this many days before a year still says where that year began. */
const NEAR_DAYS = 31;
/** With fewer numbers of the odometer, what each km cost would swing with every entry. */
const READINGS_MIN = 3;

type Kept = Pick<Book, "fills" | "works">;
/** One bar: a month ("2026-03"), or a year ("2026"). `without`: entries whose cost is not known. `ahead`: it has not come yet. */
export interface Slot { key: string; fuel: number; work: number; fills: number; works: number; without: number; ahead?: true }
export interface Point { id: string; day: string; value: number }
export interface Span {
  /** "2026", or "all". */
  key: string;
  slots: Slot[];
  fuel: number; work: number; all: number; without: number;
  /** The same days of the year before cost this much less (or more, below zero). `soFar`: up to today's date in both. */
  compared?: { before: string; more: number; soFar: boolean };
  distance?: number; economy?: number;
  /** For each litre, and for each km with work and fuel together. */
  price?: number; perDistance?: number;
  /** How far each full tank went or what it used, as it is shown (economyShown), and what each fill-up cost by the litre, oldest first. */
  economies: Point[]; prices: Point[];
}

const costOf = (r: { cost?: number }): number => (r.cost === undefined ? 0 : toKept(r.cost));
const sum = (rows: readonly { cost?: number }[]): number => rows.reduce((all, r) => all + costOf(r), 0);
const byDay = (a: FillRow, b: FillRow): number => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.odometer - b.odometer);
const within = <T extends { day: string }>(rows: readonly T[], at: string): T[] => (at === EVERY ? [...rows] : rows.filter((r) => r.day.startsWith(`${at}-`)));

/** The years something is written down in, newest first. */
export const yearsOf = ({ fills, works }: Kept): string[] => [...new Set([...fills, ...works].map((r) => r.day.slice(0, 4)))].sort().reverse();

/** What was written down in a month or a year, newest first. */
export const entriesIn = ({ fills, works }: Kept, at: string): { fills: FillRow[]; works: WorkRow[] } => ({ fills: within(fills, at), works: within(works, at) });

function slotOf(book: Kept, key: string, today: string): Slot {
  const { fills, works } = entriesIn(book, key);
  return { key, fuel: sum(fills), work: sum(works), fills: fills.length, works: works.length, without: [...fills, ...works].filter((r) => r.cost === undefined).length, ...(key > today.slice(0, key.length) ? { ahead: true as const } : {}) };
}
function yearRow(years: readonly string[]): string[] {
  const last = Number(years[0]), first = Number(years[years.length - 1]);
  return last - first < YEARS_ROW ? Array.from({ length: last - first + 1 }, (_, i) => String(first + i)) : [...years].reverse();
}

/** The way driven: from the last number just before the time began, or else the first one in it, to the highest one in it. */
function distanceIn(book: Kept, at: string): { far: number; readings: number } | null {
  const all = [...book.fills, ...book.works].flatMap((r) => (r.odometer === undefined ? [] : [{ day: r.day, odometer: r.odometer }]));
  const own = within(all, at), numbers = own.map((r) => r.odometer);
  if (!own.length) return null;
  const from = `${at}-01-01`, near = at === EVERY ? [] : all.filter((r) => r.day < from && r.day >= addDays(from, -NEAR_DAYS)).map((r) => r.odometer);
  const start = near.length ? near.reduce((a, b) => Math.max(a, b)) : numbers.reduce((a, b) => Math.min(a, b));
  const far = gone(numbers.reduce((a, b) => Math.max(a, b)), start);
  return far > 0 ? { far, readings: own.length + (near.length ? 1 : 0) } : null;
}

/** Over all full tanks that ended in this time together: a long way counts for more than a short one. */
function economyIn(fills: readonly FillRow[], at: string): number | undefined {
  let far = 0, used = 0, from: number | undefined;
  for (const f of [...fills].sort((a, b) => a.odometer - b.odometer || byDay(a, b))) {
    if (f.economy && from !== undefined && (at === EVERY || f.day.startsWith(`${at}-`))) { far += f.odometer - from; used += (f.odometer - from) / f.economy; }
    if (f.full) from = f.odometer;
  }
  return used > 0 ? far / used : undefined;
}

/** Beside the year before, when both were written down whole: from its first weeks on, and every entry with its cost. */
function comparedWith(book: Kept, year: string, today: string): Span["compared"] {
  const before = String(Number(year) - 1), soFar = year === today.slice(0, 4), rows = [...book.fills, ...book.works];
  const upTo = (y: string) => rows.filter((r) => r.day.startsWith(`${y}-`) && (!soFar || r.day.slice(5) <= today.slice(5)));
  const now = upTo(year), then = upTo(before);
  if (!now.length || !then.length || !rows.some((r) => r.day <= `${before}-01-31`) || [...now, ...then].some((r) => r.cost === undefined)) return undefined;
  return { before, more: sum(now) - sum(then), soFar };
}

/** `at`: a year, or EVERY. */
export function spanOf(book: Kept & { vehicle: VehicleRow }, at: string, today: string): Span {
  const { fills, works } = entriesIn(book, at), { currency } = book.vehicle, years = yearsOf(book);
  const keys = at === EVERY ? (years.length ? yearRow(years) : []) : Array.from({ length: 12 }, (_, i) => `${at}-${String(i + 1).padStart(2, "0")}`);
  const slots = keys.map((k) => slotOf(book, k, today)), fuel = sum(fills), work = sum(works), without = slots.reduce((n, s) => n + s.without, 0);
  const paid = fills.filter((f) => f.cost !== undefined).sort(byDay), much = paid.reduce((n, f) => n + f.amount, 0);
  const way = distanceIn(book, at), economy = economyIn(book.fills, at), compared = at === EVERY ? undefined : comparedWith(book, at, today);
  return {
    key: at, slots, fuel, work, all: fuel + work, without, ...(compared ? { compared } : {}),
    ...(way ? { distance: way.far } : {}), ...(economy === undefined ? {} : { economy }),
    ...(much > 0 && fuel > 0 ? { price: rateOf(fuel, much, currency) } : {}),
    ...(way && way.readings >= READINGS_MIN && !without && fuel + work > 0 ? { perDistance: rateOf(fuel + work, way.far, currency) } : {}),
    economies: [...fills].sort(byDay).flatMap((f) => (f.economy === undefined ? [] : [{ id: f.id, day: f.day, value: economyShown(f.economy, book.vehicle) }])),
    prices: paid.flatMap((f) => (f.cost ? [{ id: f.id, day: f.day, value: rateOf(costOf(f), f.amount, currency) }] : [])),
  };
}

// ---------------------------------------------------------------- in words

/** "March 2026", or "2026". */
export const slotName = (key: string): string => (key.length > 4 ? `${fullMonth(`${key}-01`)} ${key.slice(0, 4)}` : key);
const several = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
export const fuelWord = (v: Pick<VehicleRow, "fuel">): string => (v.fuel === "kwh" ? "charging" : "fuel");

/** "₹3,200 on fuel, ₹5,400 on work", and how many have no cost. Nothing for a month with nothing in it. */
export function slotWords(s: Pick<Slot, "fuel" | "work" | "without">, v: VehicleRow, say: (cost: number) => string): string {
  return [s.fuel ? `${say(s.fuel)} on ${fuelWord(v)}` : "", s.work ? `${say(s.work)} on work` : "", s.without ? `${s.without} with no cost` : ""].filter(Boolean).join(", ");
}

/** "₹4,100 more than by this day in 2025". */
export function comparedWords({ before, more, soFar }: NonNullable<Span["compared"]>, say: (cost: number) => string): string {
  const then = soFar ? `by this day in ${before}` : `in ${before}`;
  return more === 0 ? `The same as ${then}` : `${say(Math.abs(more))} ${more > 0 ? "more" : "less"} than ${then}`;
}

/** Two points are no line: from three on, the last one and what it went between. Null with fewer. */
export function lineWords(points: readonly Point[], today: string, say: (value: number) => string): string | null {
  const last = points[points.length - 1], [first] = points;
  if (points.length < 3 || !last || !first) return null;
  // The newest of several that are the same: that is the one a person remembers.
  const low = points.reduce((a, b) => (b.value <= a.value ? b : a), first), high = points.reduce((a, b) => (b.value >= a.value ? b : a), first);
  if (say(low.value) === say(high.value)) return `${say(last.value)} every time.`;
  return `${say(last.value)} last time. Lowest ${say(low.value)} on ${dateText(low.day, today)}, highest ${say(high.value)} on ${dateText(high.day, today)}.`;
}

/** Where each point stands in its picture, 0 to 1 both ways: by its day, and between the lowest and the highest. */
export function placed(points: readonly Point[]): { id: string; x: number; y: number }[] {
  const [first] = points, last = points[points.length - 1];
  if (!first || !last) return [];
  const days = daysBetween(first.day, last.day), values = points.map((p) => p.value), low = values.reduce((a, b) => Math.min(a, b)), high = values.reduce((a, b) => Math.max(a, b));
  return points.map((p, i) => ({ id: p.id, x: days ? daysBetween(first.day, p.day) / days : points.length > 1 ? i / (points.length - 1) : 0.5, y: high > low ? (p.value - low) / (high - low) : 0.5 }));
}

/** One sentence that answers "what did it cost?". */
export function spanSentence(name: string, s: Span, v: VehicleRow, say: (cost: number) => string): string {
  const when = s.key === EVERY ? "in all the years written down" : `in ${s.key}`, count = s.slots.reduce((n, x) => n + x.fills + x.works, 0);
  if (!count) return `Nothing is written down about ${name} ${when}.`;
  if (!s.all) return `${name} has ${several(count, "entry", "entries")} ${when}, and none has a cost.`;
  return `${name} cost ${say(s.all)} ${when}: ${slotWords(s, v, say)}${s.economy === undefined ? "" : `. It ${isUse(v) ? "used" : "went"} ${economySaid(s.economy, v)}`}.`;
}
