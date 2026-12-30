// A thing as every place shows it, and the lists made of it: what is found, what is coming up, what can be filtered by. Pure.
import type { LinkedItem } from "@mini/sdk/linked";
import { dateText, daysBetween, fullDate, monthText, yearOf } from "./days";
import { plainMoney, toDecimal, toKept } from "./money";
import { compareNames, fold, returnDay, warrantyDay, type Loan, type PastLoan, type Thing } from "./thing";

/** How many days ahead something shows as coming up. */
export const RETURN_DAYS = 14;
export const WARRANTY_DAYS = 60;

/** Fields with nothing in them are left out. Photos are only counted: they are for the person to look at, in the app. */
export interface ThingRow {
  id: string; name: string;
  /** The most useful thing to know now: "Return by 30 Dec · Kitchen", "Lent to Ana since 3 Nov", else "Kitchen · bought 2024". */
  line?: string;
  place?: string; maker?: string; model?: string; serial?: string; notes?: string; bought?: string; from?: string; price?: number;
  returnUntil?: string; returnDays?: number; warrantyUntil?: string; warrantyMonths?: number;
  canReturn: boolean; underWarranty: boolean;
  lent?: Loan; gone?: string;
  photos: number;
}

const daysLeft = (day: string | undefined, today: string): number => (day ? daysBetween(today, day) : -1);
const isNear = (day: string | undefined, today: string, within: number): boolean => { const n = daysLeft(day, today); return n >= 0 && n <= within; };

export const warrantyText = (day: string, today: string): string => `Warranty until ${isNear(day, today, WARRANTY_DAYS) ? dateText(day, today) : monthText(day)}`;

export function rowOf(t: Thing, today: string): ThingRow {
  const { v: _v, returns, warranty, photos, past: _past, loan, price, ...plain } = t;
  const returnUntil = returnDay(t), warrantyUntil = warrantyDay(t);
  const canReturn = !t.gone && daysLeft(returnUntil, today) >= 0, underWarranty = !t.gone && daysLeft(warrantyUntil, today) >= 0;
  const fact = t.gone ? `Sold or gone since ${dateText(t.gone, today)}`
    : returnUntil && isNear(returnUntil, today, RETURN_DAYS) ? `Return by ${dateText(returnUntil, today)}`
    : loan ? `Lent to ${loan.to} since ${dateText(loan.since, today)}`
    : returnUntil && canReturn ? `Return by ${dateText(returnUntil, today)}`
    : warrantyUntil && underWarranty ? warrantyText(warrantyUntil, today) : "";
  const bought = t.bought ? `${t.place ? "bought" : "Bought"} ${yearOf(t.bought)}` : "";
  const line = (fact ? [fact, t.place] : [t.place, bought]).filter(Boolean).join(" · ") || [t.maker, t.model].filter(Boolean).join(" ");
  return {
    ...plain, ...(line ? { line } : {}), ...(price ? { price: toDecimal(price) } : {}),
    ...(returnUntil ? { returnUntil } : {}), ...(returns && "days" in returns ? { returnDays: returns.days } : {}),
    ...(warrantyUntil ? { warrantyUntil } : {}), ...(warranty && "months" in warranty ? { warrantyMonths: warranty.months } : {}),
    canReturn, underWarranty, ...(loan ? { lent: loan } : {}), photos: photos.length,
  };
}

// ---------------------------------------------------------------- finding

export type Filter = "warranty" | "lent" | "returnable" | "gone";
export const FILTERS: readonly Filter[] = ["warranty", "lent", "returnable", "gone"];
const IS: Record<Filter, (r: ThingRow) => boolean> = { warranty: (r) => r.underWarranty, lent: (r) => !!r.lent && !r.gone, returnable: (r) => r.canReturn, gone: (r) => !!r.gone };

const squeeze = (s: string): string => s.replace(/[^\p{L}\p{N}]/gu, "");

/** The rows that hold every word of `query` in any of their fields. A serial number is found with or without its dashes and spaces. */
export function search(rows: readonly ThingRow[], { query = "", place = "", filter }: { query?: string; place?: string; filter?: Filter }): ThingRow[] {
  const words = fold(query).split(/\s+/).filter(Boolean), where = fold(place.trim()), whole = squeeze(fold(query));
  return rows.filter((r) => {
    if ((filter && !IS[filter](r)) || (where && fold(r.place ?? "") !== where)) return false;
    if (!words.length) return true;
    const all = fold([r.name, r.maker, r.model, r.serial, r.place, r.from, r.lent?.to, r.notes].filter(Boolean).join("\n"));
    return words.every((w) => all.includes(w)) || (whole.length > 3 && squeeze(fold(r.serial ?? "")).includes(whole));
  });
}

/** Each place once, as it was first written, in order. */
export function placesOf(rows: readonly ThingRow[]): string[] {
  const seen = new Map<string, string>();
  for (const { place } of rows) if (place && !seen.has(fold(place))) seen.set(fold(place), place);
  return [...seen].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, p]) => p);
}

export interface Counts { have: number; warranty: number; lent: number; returnable: number; gone: number }
export function countsOf(rows: readonly ThingRow[]): Counts {
  const n = (f: Filter) => rows.filter(IS[f]).length, gone = n("gone");
  return { have: rows.length - gone, warranty: n("warranty"), lent: n("lent"), returnable: n("returnable"), gone };
}

const things = (n: number): string => `${n} ${n === 1 ? "thing" : "things"}`;
export const summaryText = (c: Counts): string => `${things(c.have)}${c.lent ? `, ${c.lent} lent out` : ""}`;

// ---------------------------------------------------------------- coming up

export interface Coming { id: string; name: string; kind: "return" | "warranty" | "back"; date: string; text: string; place?: string }

/** What has a day worth knowing soon: the last day to return something, a warranty that ends, a loan that is due back. Soonest first. */
export function coming(rows: readonly ThingRow[], today: string): Coming[] {
  return rows.flatMap((r): Coming[] => {
    if (r.gone) return [];
    const at = (kind: Coming["kind"], date: string, text: string): Coming => ({ id: r.id, name: r.name, kind, date, text, ...(r.place ? { place: r.place } : {}) });
    const { returnUntil, warrantyUntil, lent } = r;
    return [
      ...(returnUntil && isNear(returnUntil, today, RETURN_DAYS) ? [at("return", returnUntil, returnUntil === today ? "Return by today" : `Return by ${dateText(returnUntil, today)}`)] : []),
      ...(lent?.back && lent.back <= today ? [at("back", lent.back, lent.back === today ? `Due back from ${lent.to} today` : `Was due back from ${lent.to} on ${dateText(lent.back, today)}`)] : []),
      ...(warrantyUntil && isNear(warrantyUntil, today, WARRANTY_DAYS) ? [at("warranty", warrantyUntil, warrantyUntil === today ? "Warranty ends today" : `Warranty ends ${dateText(warrantyUntil, today)}`)] : []),
    ];
  }).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : compareNames(a, b)));
}

/** Everything about one thing in a few sentences, for "is the washing machine still under warranty?". */
export function answerText(r: ThingRow, past: readonly PastLoan[], today: string, currency: string): string {
  const last = past[past.length - 1], made = [r.maker, r.model].filter(Boolean).join(" ");
  const said = [
    `${r.name}${made ? ` (${made})` : ""}`,
    r.gone && `Sold or gone since ${fullDate(r.gone)}`,
    r.lent ? `Lent to ${r.lent.to} since ${fullDate(r.lent.since)}${r.lent.back ? `, to be back by ${fullDate(r.lent.back)}` : ""}` : last && `Not lent out; ${last.to} gave it back on ${fullDate(last.returned)}`,
    r.place && `Place: ${r.place}`,
    r.warrantyUntil && (r.warrantyUntil >= today ? `Under warranty until ${fullDate(r.warrantyUntil)}` : `The warranty ended on ${fullDate(r.warrantyUntil)}`),
    r.returnUntil && r.returnUntil >= today && `Can be returned until ${fullDate(r.returnUntil)}`,
    (r.bought || r.from || r.price) && ["Bought", r.bought && `on ${fullDate(r.bought)}`, r.from && `from ${r.from}`, r.price && `for ${plainMoney(toKept(r.price), currency)}`].filter(Boolean).join(" "),
    r.serial && `Serial number: ${r.serial}`,
  ];
  return said.filter(Boolean).map((s) => `${s}.`).join(" ");
}

/** For the preview of a link from another app: how a thing stands and the days it has. Never who has it, a price or a serial number. */
export function linkedFacts(r: ThingRow, today: string): Pick<LinkedItem, "state" | "facts"> {
  const late = !!r.lent?.back && r.lent.back < today;
  const state = r.gone ? { label: "Sold or gone" } : r.lent ? (late ? { label: "Lent, back late", tone: "warn" as const } : { label: "Lent out", tone: "progress" as const }) : undefined;
  const facts = [
    ...(!r.gone && r.lent?.back ? [{ label: "Back by", value: dateText(r.lent.back, today) }] : []),
    ...(r.returnUntil && r.canReturn ? [{ label: "Return by", value: dateText(r.returnUntil, today) }] : []),
    ...(r.warrantyUntil && r.underWarranty ? [{ label: "Warranty until", value: dateText(r.warrantyUntil, today) }] : []),
  ];
  return { ...(state ? { state } : {}), ...(facts.length ? { facts } : {}) };
}
