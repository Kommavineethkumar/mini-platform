// What Car and bike knows and works out: vehicles, fill-ups, work done, and papers that run out. Pure.
// Two rules hold everywhere: a number is kept exactly as it was typed, and a figure that cannot be known is left out.
import { currencyOf, isCurrency } from "@mini/types/currencies";
import { addDays, dateText, daysBetween, fullMonth, isDay } from "./days";
import { fromDecimal, plainMoney, toDecimal } from "./money";

export const KINDS = ["car", "scooter", "bike"] as const;
export const DISTANCES = ["km", "mi"] as const;
export const FUELS = ["l", "gal", "kg", "kwh"] as const;
export type Kind = (typeof KINDS)[number];
export type Distance = (typeof DISTANCES)[number];
export type Fuel = (typeof FUELS)[number];
/** How its fuel use is shown: how far on one unit ("18 km/L"), how much for 100 km or miles ("5.6 L/100 km"), or miles for each UK gallon of fuel written down in litres. */
export const ECONOMIES = ["per_unit", "per_100", "uk_mpg"] as const;
export type Economy = (typeof ECONOMIES)[number];

export interface Vehicle { v: 1; id: string; name: string; kind: Kind; distance: Distance; fuel: Fuel; currency: string; /** Only when the person chose it: how its fuel use is shown (economyOf). */ economy?: Economy; at: number }
export interface Fill { v: 1; id: string; day: string; odometer: number; amount: number; /** In thousandths (money.ts). */ cost?: number; full: boolean; /** Fill-ups before this one were not written down. */ missed?: boolean; at: number }
export interface Work { v: 1; id: string; what: string; day: string; odometer?: number; cost?: number; note?: string; at: number }
export interface Paper { v: 1; id: string; what: string; until?: string; atOdometer?: number; at: number }
export type Entry = Fill | Work | Paper;
export type EntryType = "fill" | "work" | "paper";

export const TEXT_MAX = 80;
export const NOTE_MAX = 1000;
export const VEHICLES_MAX = 30;
/** One read of the storage brings this many. */
export const ENTRIES_MAX = 2000;
export const NUMBER_MAX = 10_000_000;
const SOON_DAYS = 30;
const SOON_DISTANCE = 1000;

export const problem = (message: string, code: "invalid_input" | "not_found" | "conflict" = "invalid_input"): Error => Object.assign(new Error(message), { code });

// ------------------------------------------------------------------ numbers

const FUEL_WORDS: Record<Fuel, { unit: string; one: string; many: string }> = {
  // A capital: "31 l" read as 311.
  l: { unit: "L", one: "litre", many: "Litres" }, gal: { unit: "gal", one: "gallon", many: "Gallons" }, kg: { unit: "kg", one: "kg", many: "Kilograms" }, kwh: { unit: "kWh", one: "kWh", many: "kWh" },
};
export const fuelWords = (f: Fuel) => FUEL_WORDS[f];
export const distanceWord = (d: Distance): string => (d === "km" ? "km" : "miles");

/** Without what counting in fractions leaves behind: 26.740000000000002 is 26.74. Nobody types more than six decimals. */
export const plainly = (n: number): number => { const t = Math.round(n * 1e6) / 1e6; return t || n; };
/** 1234567.5 as "1,234,567.5", or "12,34,567.5" beside rupees. Every decimal that was typed stays. */
export function numberText(n: number, currency = ""): string {
  const [whole = "0", part] = String(plainly(n)).split(".");
  const every = currency === "INR" ? /\B(?=(\d\d)*\d\d\d$)/g : /\B(?=(\d\d\d)+$)/g;
  return whole.replace(every, ",") + (part ? `.${part}` : "");
}
/** A figure that was worked out: one decimal, and none from 100 on. */
export const workedText = (n: number): string => numberText(n >= 100 ? Math.round(n) : Math.round(n * 10) / 10);

export type Mark = "." | ",";
/**
 * A number as a person types it: "23,410", "1,23,456", "35.2", or "35,2" with a decimal comma. Null when it is not one. Of two marks the
 * last one begins the decimals, and one that stands there more than once groups thousands. Only a single mark with three digits after it
 * can be either: `three` says for that one whether decimals begin there.
 */
export function numberIn(text: string, three: (mark: Mark, head: string) => boolean): number | null {
  const t = text.trim().replace(/[\s\u00a0\u202f'’]/g, "");
  if (/^\d+$/.test(t)) return Number(t);
  if (!/^\d*(?:[.,]\d+)+$/.test(t)) return null;
  const at = Math.max(t.lastIndexOf("."), t.lastIndexOf(",")), mark = t[at] as Mark, head = t.slice(0, at), tail = t.slice(at + 1), other = mark === "." ? "," : ".";
  const single = !head.includes(mark), open = single && !head.includes(other) && tail.length === 3 && /^[1-9]\d{0,2}$/.test(head);
  const decimals = open ? three(mark, head) : single, whole = decimals ? head : t, group = decimals ? other : mark;
  if (/[.,]/.test(whole) && !new RegExp(`^\\d{1,3}(?:\\${group}\\d{2,3})*\\${group}\\d{3}$`).test(whole)) return null;
  return Number(`${whole.replace(/[.,]/g, "") || "0"}${decimals ? `.${tail}` : ""}`);
}
export const readNumber = (text: string): number | null => numberIn(text, (mark) => mark === ".");
/** No odometer shows thousandths and nobody fills up a thousand litres, so "23.410" is 23410 km and "35,125" is 35.125 litres. */
export const readOdometer = (text: string): number | null => numberIn(text, () => false);
export const readAmount = (text: string): number | null => numberIn(text, () => true);

// ------------------------------------------------------------------ how fuel use is shown

type Units = Pick<VehicleRow, "distance" | "fuel" | "currency" | "economy">;
/** Money of where people say L/100 km. Elsewhere it is km for each litre: India, Japan, Brazil, Denmark and many more. */
const HUNDREDS = new Set("ALL AMD AUD AZN BAM BGN BYN CAD CHF CNY CZK EUR GBP GEL HUF ISK KZT MDL MKD NOK NZD PLN RON RSD RUB SEK UAH ZAR".split(" "));
/** The ways that are used for these units, the likeliest first. One alone is no choice. */
export function economiesOf({ distance, fuel, currency }: Units): Economy[] {
  if (distance === "mi") return fuel === "l" ? ["uk_mpg", "per_unit"] : fuel === "kwh" ? ["per_unit", "per_100"] : ["per_unit"];
  if (fuel === "gal") return ["per_unit"];
  return HUNDREDS.has(currency) ? ["per_100", "per_unit"] : ["per_unit", "per_100"];
}
/** The one the person chose, while it fits the units, or else the likeliest. */
export const economyOf = (v: Units): Economy => { const ways = economiesOf(v); return v.economy && ways.includes(v.economy) ? v.economy : ways[0] ?? "per_unit"; };
/** Less is better then. */
export const isUse = (v: Units): boolean => economyOf(v) === "per_100";
const UK_GALLON = 4.54609;
export const economyUnit = (v: Units, as = economyOf(v)): string => (as === "uk_mpg" ? "mpg" : as === "per_100" ? `${FUEL_WORDS[v.fuel].unit}/100 ${v.distance}` : `${v.distance}/${FUEL_WORDS[v.fuel].unit}`);
/** What is worked out is distance for each unit (figures); this is the same as it is shown. */
export const economyShown = (n: number, v: Units): number => { const as = economyOf(v); return as === "uk_mpg" ? n * UK_GALLON : as === "per_100" ? 100 / n : n; };
export const economyText = (n: number, v: Units): string => `${workedText(economyShown(n, v))} ${economyUnit(v)}`;
/** The same for an answer that is read far from the page: a UK gallon is not a US one. */
export const economySaid = (n: number, v: Units): string => economyText(n, v).replace(/mpg$/, "mpg (UK gallons)");
export const distanceText = (n: number, v: Units): string => `${numberText(n, v.currency)} ${distanceWord(v.distance)}`;
export const amountText = (n: number, v: Units): string => `${numberText(n, v.currency)} ${FUEL_WORDS[v.fuel].unit}`;
/** A cost for each km or litre, in thousandths, rounded to the currency's own decimals (small amounts need them all). */
export const rateOf = (cost: number, by: number, currency: string): number => { const step = 10 ** (3 - currencyOf(currency).digits); return Math.round(cost / by / step) * step; };

// ------------------------------------------------------------------ what is stored

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const oneOf = <T extends string>(all: readonly T[], v: unknown): v is T => all.includes(v as T);
const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v < NUMBER_MAX;
const isCost = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const isText = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";

export function readVehicle(x: unknown): Vehicle | null {
  if (!isObj(x) || !isText(x.id) || !isText(x.name) || !oneOf(KINDS, x.kind) || !oneOf(DISTANCES, x.distance) || !oneOf(FUELS, x.fuel) || !isCurrency(x.currency)) return null;
  return { v: 1, id: x.id, name: x.name, kind: x.kind, distance: x.distance, fuel: x.fuel, currency: x.currency, ...(oneOf(ECONOMIES, x.economy) ? { economy: x.economy } : {}), at: Number(x.at) || 0 };
}
const base = (x: Record<string, unknown>) => ({ v: 1 as const, id: String(x.id), at: Number(x.at) || 0 });
export function readFill(x: unknown): Fill | null {
  if (!isObj(x) || !isText(x.id) || !isDay(x.day) || !isNumber(x.odometer) || !isNumber(x.amount) || x.amount === 0) return null;
  return { ...base(x), day: x.day, odometer: x.odometer, amount: x.amount, ...(isCost(x.cost) ? { cost: x.cost } : {}), full: x.full === true, ...(x.missed === true ? { missed: true } : {}) };
}
export function readWork(x: unknown): Work | null {
  if (!isObj(x) || !isText(x.id) || !isText(x.what) || !isDay(x.day)) return null;
  return { ...base(x), what: x.what, day: x.day, ...(isNumber(x.odometer) ? { odometer: x.odometer } : {}), ...(isCost(x.cost) ? { cost: x.cost } : {}), ...(isText(x.note) ? { note: x.note } : {}) };
}
export function readPaper(x: unknown): Paper | null {
  if (!isObj(x) || !isText(x.id) || !isText(x.what)) return null;
  const p: Paper = { ...base(x), what: x.what, ...(isDay(x.until) ? { until: x.until } : {}), ...(isNumber(x.atOdometer) ? { atOdometer: x.atOdometer } : {}) };
  return p.until || p.atOdometer !== undefined ? p : null;
}

// ------------------------------------------------------------------ what was given

export type Given = Record<string, unknown>;
const given = (v: unknown): boolean => v !== undefined && v !== null && v !== "";
export const cleanText = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");

function named(v: unknown, help: string): string {
  const t = cleanText(v);
  if (!t) throw problem(help);
  if (t.length > TEXT_MAX) throw problem(`That is too long. Use up to ${TEXT_MAX} letters.`);
  return t;
}
function dayOf(v: unknown, today: string, future: boolean): string {
  const t = typeof v === "string" ? v.trim().toLowerCase() : v;
  const day = t === "today" ? today : t === "yesterday" ? addDays(today, -1) : t === "tomorrow" ? addDays(today, 1) : t;
  if (!isDay(day)) throw problem("Give the date as year, month and day, like 2026-12-24.");
  if (!future && day > today) throw problem("That date is still to come. Choose today or an earlier day.");
  return day;
}
function odometerOf(v: unknown): number {
  if (!isNumber(v)) throw problem("Give the odometer as a number, like 23410.");
  return plainly(v);
}
function costOf(v: unknown, currency: string): number {
  const kept = typeof v === "number" ? fromDecimal(v, currency) : null;
  if (kept === null) throw problem(`Give the cost as a number, like ${currencyOf(currency).digits ? "1250.50" : "1250"}.`);
  return kept;
}

/** A cost from before the vehicle's currency was changed can have more decimals than the new one has. It stays while nobody gives another. */
const costGiven = (x: unknown, was: number | undefined, currency: string): number => (was !== undefined && x === toDecimal(was) ? was : costOf(x, currency));

/** What was given laid over what was there. What `without` names is taken away. */
function over(was: Given | undefined, i: Given): Given {
  const out: Given = { ...was };
  for (const [k, v] of Object.entries(i)) if (given(v)) out[k] = v;
  if (Array.isArray(i.without)) for (const k of i.without) delete out[String(k)];
  return out;
}
/** A kept cost beside given ones, which are decimals. */
const asGiven = (e: Entry | undefined): Given | undefined => e && { ...e, ...("cost" in e && e.cost !== undefined ? { cost: toDecimal(e.cost) } : {}) };

export function makeVehicle(i: Given, was: Vehicle | undefined, id: string, at: number, currency: string): Vehicle {
  const x = over(was as Given | undefined, i);
  const name = named(x.name, "Give it a name, like Swift or Activa.");
  const kind = x.kind ?? "car", distance = x.distance ?? "km", fuel = x.fuel ?? "l", code = typeof x.currency === "string" ? x.currency.toUpperCase() : currency;
  if (!oneOf(KINDS, kind)) throw problem("Say whether it is a car, a scooter or a bike.");
  if (!oneOf(DISTANCES, distance)) throw problem("Distances are in km or in mi (miles).");
  if (!oneOf(FUELS, fuel)) throw problem("Fuel is in l (litres), gal (gallons), kg or kwh.");
  if (!isCurrency(code)) throw problem("Give the currency as its three letters, like INR.");
  const ways = economiesOf({ distance, fuel, currency: code });
  if (given(i.economy) && !oneOf(ways, i.economy)) throw problem(`economy for ${distance} and ${fuel} is ${ways.length > 1 ? `one of ${ways.join(", ")}` : `always ${ways[0]}`}.`);
  return { v: 1, id: was?.id ?? id, name, kind, distance, fuel, currency: code, ...(oneOf(ECONOMIES, x.economy) ? { economy: x.economy } : {}), at: was?.at ?? at };
}
export function makeFill(i: Given, was: Fill | undefined, id: string, at: number, today: string, v: Vehicle): Fill {
  const x = over(asGiven(was), i);
  if (!given(x.odometer)) throw problem("Give what the odometer shows, like 23410.");
  const unit = FUEL_WORDS[v.fuel];
  if (!isNumber(x.amount) || x.amount === 0) throw problem(`Give how much went in, in ${v.fuel === "l" || v.fuel === "gal" ? unit.many.toLowerCase() : unit.unit}, like 32.5.`);
  return { v: 1, id: was?.id ?? id, day: dayOf(x.day ?? today, today, false), odometer: odometerOf(x.odometer), amount: plainly(x.amount), ...(given(x.cost) ? { cost: costGiven(x.cost, was?.cost, v.currency) } : {}), full: x.full !== false, ...(x.missed === true ? { missed: true } : {}), at: was?.at ?? at };
}
export function makeWork(i: Given, was: Work | undefined, id: string, at: number, today: string, v: Vehicle): Work {
  const x = over(asGiven(was), i), note = typeof x.note === "string" ? x.note.trim() : "";
  if (note.length > NOTE_MAX) throw problem(`That note is too long. Use up to ${NOTE_MAX} letters.`);
  return {
    v: 1, id: was?.id ?? id, what: named(x.what, "Say what was done, like Service or Tyres."), day: dayOf(x.day ?? today, today, false),
    ...(given(x.odometer) ? { odometer: odometerOf(x.odometer) } : {}), ...(given(x.cost) ? { cost: costGiven(x.cost, was?.cost, v.currency) } : {}), ...(note ? { note } : {}), at: was?.at ?? at,
  };
}
export function makePaper(i: Given, was: Paper | undefined, id: string, at: number, today: string): Paper {
  const x = over(was as Given | undefined, i);
  const what = named(x.what, "Say what runs out, like Insurance or Next service.");
  if (!given(x.until) && !given(x.atOdometer)) throw problem("Give the last day, or what the odometer shows when it is due.");
  return { v: 1, id: was?.id ?? id, what, ...(given(x.until) ? { until: dayOf(x.until, today, true) } : {}), ...(given(x.atOdometer) ? { atOdometer: odometerOf(x.atOdometer) } : {}), at: was?.at ?? at };
}

// ------------------------------------------------------------------ the odometer

interface Reading { id: string; day: string; odometer: number }
const readings = (fills: readonly Fill[], works: readonly Work[]): Reading[] =>
  [...fills, ...works].flatMap((e) => (e.odometer === undefined ? [] : [{ id: e.id, day: e.day, odometer: e.odometer }]));

/** The highest number written down, or nothing when there is none. */
export function odometerNow(fills: readonly Fill[], works: readonly Work[]): number | undefined {
  const all = readings(fills, works);
  return all.length ? all.reduce((most, r) => Math.max(most, r.odometer), 0) : undefined;
}

/** How far it goes on a day, and the last day that is known of. */
export interface Pace { day: string; perDay: number }
/** The odometer of a year says how much it is driven, and one of a few weeks may have been a holiday. */
const PACE_DAYS = 365, PACE_MIN_DAYS = 30;
export function paceOf(fills: readonly Fill[], works: readonly Work[], today: string): Pace | undefined {
  const own = readings(fills, works).filter((r) => r.day <= today && r.day > addDays(today, -PACE_DAYS)).sort((a, b) => a.odometer - b.odometer || (a.day < b.day ? -1 : 1)), first = own[0], last = own[own.length - 1];
  if (!first || !last) return undefined;
  const days = daysBetween(first.day, last.day), far = last.odometer - first.odometer;
  return days >= PACE_MIN_DAYS && far > 0 ? { day: last.day, perDay: far / days } : undefined;
}

/** An odometer only goes up: a number that does not fit between the days around it is a slip, and every figure would be wrong. */
export function checkOdometer(e: { id: string; day: string; odometer?: number }, fills: readonly Fill[], works: readonly Work[], v: Vehicle, today: string): void {
  if (e.odometer === undefined) return;
  let before: Reading | undefined, after: Reading | undefined;
  for (const r of readings(fills, works)) {
    if (r.id === e.id) continue;
    if (r.day < e.day && (!before || r.odometer > before.odometer)) before = r;
    if (r.day > e.day && (!after || r.odometer < after.odometer)) after = r;
  }
  if (before && e.odometer < before.odometer) throw problem(`The odometer already showed ${distanceText(before.odometer, v)} on ${dateText(before.day, today)}. Check the number or the date.`);
  if (after && e.odometer > after.odometer) throw problem(`The odometer showed only ${distanceText(after.odometer, v)} on ${dateText(after.day, today)}. Check the number or the date.`);
}

// ------------------------------------------------------------------ fuel

const byDistance = (a: Fill, b: Fill): number => a.odometer - b.odometer || (a.day < b.day ? -1 : a.day > b.day ? 1 : a.at - b.at);

export interface Figures { /** Distance for each litre, by the fill-up that ended the stretch. */ each: Map<string, number>; economy?: number; /** Thousandths for each km or mile. */ perDistance?: number }

/**
 * Only between two full tanks is it known what was used: everything put in after the first, up to and with the second.
 * A fill-up that was not written down breaks the stretch it falls in, and a stretch with a cost left out says nothing about cost.
 */
export function figures(fills: readonly Fill[], currency: string): Figures {
  const each = new Map<string, number>();
  let from: Fill | undefined, used = 0, cost: number | undefined = 0;
  let distance = 0, amount = 0, paidDistance = 0, paid = 0;
  for (const f of [...fills].sort(byDistance)) {
    if (f.missed) from = undefined;
    used += f.amount;
    cost = cost === undefined || f.cost === undefined ? undefined : cost + f.cost;
    if (!f.full) continue;
    if (from && f.odometer > from.odometer) {
      const far = f.odometer - from.odometer;
      each.set(f.id, far / used);
      distance += far; amount += used;
      if (cost !== undefined) { paidDistance += far; paid += cost; }
    }
    // From here the tank is full again, also when it was only topped up at the same number.
    from = f; used = 0; cost = 0;
  }
  return { each, ...(amount > 0 ? { economy: distance / amount } : {}), ...(paidDistance > 0 ? { perDistance: rateOf(paid, paidDistance, currency) } : {}) };
}

// ------------------------------------------------------------------ what runs out

export type DueState = "over" | "soon" | "later";
export interface Due { state: DueState; text: string; days?: number; left?: number }

/** "12 days left", "Today", "3 days ago", without a judgement; the date follows. */
function daysText(days: number): string {
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days === -1) return "Yesterday";
  return days > 0 ? `${numberText(days)} days left` : `${numberText(-days)} days ago`;
}
const tidy = (n: number): number => Math.round(n * 1000) / 1000;

/** No further ahead than this: how much somebody drives changes. */
const LIKELY_DAYS = 730;
/** "likely in June", for what goes by the odometer. Nothing when its last day comes first, or when it is too far away to tell. */
function likely(left: number, until: string | undefined, today: string, pace: Pace): string {
  const far = Math.ceil(left / pace.perDay);
  if (far > LIKELY_DAYS) return "";
  const day = addDays(pace.day, far);
  if (until !== undefined && until <= day) return "";
  return day <= today ? "likely by now" : day.slice(0, 7) === today.slice(0, 7) ? "likely this month" : `likely in ${fullMonth(day)}${day.slice(0, 4) === today.slice(0, 4) ? "" : ` ${day.slice(0, 4)}`}`;
}

export function dueOf(p: Paper, odometer: number | undefined, today: string, v: Vehicle, pace?: Pace): Due {
  const days = p.until === undefined ? undefined : daysBetween(today, p.until);
  const left = p.atOdometer === undefined || odometer === undefined ? undefined : tidy(p.atOdometer - odometer);
  const over = (days !== undefined && days < 0) || (left !== undefined && left <= 0);
  const soon = (days !== undefined && days <= SOON_DAYS) || (left !== undefined && left <= SOON_DISTANCE);
  const parts = [
    ...(days === undefined ? [] : [daysText(days), dateText(p.until as string, today)]),
    ...(left === undefined ? [] : [left > 0 ? `${distanceText(left, v)} left` : left === 0 ? "Reached" : `${distanceText(-left, v)} ago`]),
    ...(left !== undefined && left > 0 && pace ? [likely(left, p.until, today, pace)].filter(Boolean) : []),
    ...(p.atOdometer === undefined ? [] : [`at ${distanceText(p.atOdometer, v)}`]),
  ];
  return { state: over ? "over" : soon ? "soon" : "later", text: parts.join(" · "), ...(days === undefined ? {} : { days }), ...(left === undefined ? {} : { left }) };
}

const STATES: readonly DueState[] = ["over", "soon", "later"];
/** Next first: what is over, what is soon, the rest; by days in each, then what goes by the odometer alone. */
export const compareDue = (a: { due: Due; what: string }, b: { due: Due; what: string }): number =>
  STATES.indexOf(a.due.state) - STATES.indexOf(b.due.state)
  || (a.due.days ?? Number.MAX_SAFE_INTEGER) - (b.due.days ?? Number.MAX_SAFE_INTEGER)
  || (a.due.left ?? Number.MAX_SAFE_INTEGER) - (b.due.left ?? Number.MAX_SAFE_INTEGER)
  || (a.what < b.what ? -1 : a.what > b.what ? 1 : 0);

// ------------------------------------------------------------------ what the answers hold

export interface VehicleRow { id: string; name: string; kind: Kind; distance: Distance; fuel: Fuel; currency: string; /** As in Vehicle: only when it was chosen. */ economy?: Economy }
export interface FillRow { id: string; day: string; odometer: number; amount: number; cost?: number; full: boolean; missed: boolean; /** Distance for each unit, however it is shown. */ economy?: number; economyText?: string; text: string }
export interface WorkRow { id: string; what: string; day: string; odometer?: number; cost?: number; note?: string; text: string }
export interface PaperRow { id: string; what: string; until?: string; atOdometer?: number; state: DueState; text: string }
export interface Book { vehicle: VehicleRow; summary: string; odometer?: number; /** Distance for each unit, however it is shown. */ economy?: number; economyText?: string; costPerDistance?: number; fills: FillRow[]; works: WorkRow[]; papers: PaperRow[] }

export const rowOf = (v: Vehicle): VehicleRow => ({ id: v.id, name: v.name, kind: v.kind, distance: v.distance, fuel: v.fuel, currency: v.currency, ...(v.economy ? { economy: v.economy } : {}) });
export const money = (cost: number, currency: string): string => plainMoney(cost, currency);
/** Finer than anything that is shown: 15.148 rounded to 15.15 first would read as 15.2 on the page, and 15.1 where it is worked out again. */
const FINE = 10_000;
const round = (n: number, by: number): number => Math.round(n * by) / by;
const newest = (a: { day: string; at: number }, b: { day: string; at: number }): number => (a.day < b.day ? 1 : a.day > b.day ? -1 : b.at - a.at);

export function paperRows(papers: readonly Paper[], odometer: number | undefined, today: string, v: Vehicle, pace?: Pace): PaperRow[] {
  return papers.map((p) => ({ p, what: p.what, due: dueOf(p, odometer, today, v, pace) })).sort(compareDue)
    .map(({ p, due }) => ({ id: p.id, what: p.what, ...(p.until ? { until: p.until } : {}), ...(p.atOdometer === undefined ? {} : { atOdometer: p.atOdometer }), state: due.state, text: due.text }));
}

export function bookOf(car: Vehicle, fills: readonly Fill[], works: readonly Work[], papers: readonly Paper[], today: string): Book {
  const v = rowOf(car), { each, perDistance, ...worked } = figures(fills, v.currency), economy = worked.economy === undefined ? undefined : round(worked.economy, FINE), odometer = odometerNow(fills, works);
  const known = [economy === undefined ? "" : economySaid(economy, v), perDistance === undefined ? "" : `${money(perDistance, v.currency)} per ${v.distance === "km" ? "km" : "mile"}`, odometer === undefined ? "" : `odometer at ${distanceText(odometer, v)}`].filter(Boolean);
  return {
    vehicle: v, summary: known.length ? `${v.name}: ${known.join(", ")}` : `${v.name}: nothing worked out yet`,
    ...(odometer === undefined ? {} : { odometer }), ...(economy === undefined ? {} : { economy, economyText: economySaid(economy, v) }), ...(perDistance === undefined ? {} : { costPerDistance: toDecimal(perDistance) }),
    fills: [...fills].sort((a, b) => newest(a, b) || byDistance(b, a)).map((f) => {
      const far = each.get(f.id), e = far === undefined ? undefined : round(far, FINE);
      return {
        id: f.id, day: f.day, odometer: f.odometer, amount: f.amount, ...(f.cost === undefined ? {} : { cost: toDecimal(f.cost) }), full: f.full, missed: !!f.missed, ...(e === undefined ? {} : { economy: e, economyText: economySaid(e, v) }),
        text: [amountText(f.amount, v), f.cost === undefined ? "" : money(f.cost, v.currency), `at ${distanceText(f.odometer, v)}`, f.full ? "" : "not a full tank"].filter(Boolean).join(", "),
      };
    }),
    works: [...works].sort(newest).map((w) => ({
      id: w.id, what: w.what, day: w.day, ...(w.odometer === undefined ? {} : { odometer: w.odometer }), ...(w.cost === undefined ? {} : { cost: toDecimal(w.cost) }), ...(w.note ? { note: w.note } : {}),
      text: [w.what, dateText(w.day, today), w.odometer === undefined ? "" : `at ${distanceText(w.odometer, v)}`, w.cost === undefined ? "" : money(w.cost, v.currency)].filter(Boolean).join(", "),
    })),
    papers: paperRows(papers, odometer, today, car, paceOf(fills, works, today)),
  };
}

const fold = (s: string): string => cleanText(s).toLowerCase();
/** The one that was meant: by id, by name or part of it, or the only one there is. */
export function findVehicle(all: readonly Vehicle[], which: unknown): Vehicle {
  const [only] = all;
  if (!only) throw problem("There is no vehicle yet. Add one first, with its name.", "not_found");
  if (!isText(which)) {
    if (all.length === 1) return only;
    throw problem(`Say which one: ${all.map((v) => v.name).join(", ")}.`);
  }
  const want = fold(which), hits = [all.filter((v) => v.id === which), all.filter((v) => fold(v.name) === want), all.filter((v) => fold(v.name).includes(want))].find((h) => h.length) ?? [];
  const [hit] = hits;
  if (!hit) throw problem(`No vehicle is called “${cleanText(which)}”. There is ${all.map((v) => v.name).join(", ")}.`, "not_found");
  if (hits.length > 1) throw problem(`Several fit: ${hits.map((v) => v.name).join(", ")}. Give the whole name.`);
  return hit;
}
