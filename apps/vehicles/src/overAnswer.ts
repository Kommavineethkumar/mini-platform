// The same costs and mileage as an answer for the Agent (vehicles.costs.v1): plain decimals, and one sentence that says it. Pure.
import { type Book, economySaid, money, problem } from "./core";
import { toDecimal } from "./money";
import { EVERY, spanOf, spanSentence, yearsOf } from "./over";

export interface CostsOut {
  vehicle: string; name: string; currency: string;
  /** Absent: all years together. */
  year?: number;
  years: number[]; answer: string;
  total: number; fuel: number; work: number; withoutCost: number;
  distance?: number; /** Distance for each unit, however it is shown. */ economy?: number; economyText?: string; pricePerUnit?: number; costPerDistance?: number;
  /** Months of a year, or the years; only those with something in them. */
  parts: { when: string; fuel: number; work: number; entries: number }[];
}

export function costsOut(book: Book, year: unknown, today: string): CostsOut {
  if (year !== undefined && !(Number.isInteger(year) && (year as number) >= 1900 && (year as number) < 2200)) throw problem("Give the year in four digits, like 2026.");
  const v = book.vehicle, s = spanOf(book, year === undefined ? EVERY : String(year), today);
  const round = (n: number): number => Math.round(n * 100) / 100;
  return {
    vehicle: v.id, name: v.name, currency: v.currency, ...(year === undefined ? {} : { year: year as number }), years: yearsOf(book).map(Number),
    answer: spanSentence(v.name, s, v, (cost) => money(cost, v.currency)),
    total: toDecimal(s.all), fuel: toDecimal(s.fuel), work: toDecimal(s.work), withoutCost: s.without,
    ...(s.distance === undefined ? {} : { distance: s.distance }), ...(s.economy === undefined ? {} : { economy: round(s.economy), economyText: economySaid(s.economy, v) }),
    ...(s.price === undefined ? {} : { pricePerUnit: toDecimal(s.price) }), ...(s.perDistance === undefined ? {} : { costPerDistance: toDecimal(s.perDistance) }),
    parts: s.slots.filter((x) => x.fills + x.works > 0).map((x) => ({ when: x.key, fuel: toDecimal(x.fuel), work: toDecimal(x.work), entries: x.fills + x.works })),
  };
}
