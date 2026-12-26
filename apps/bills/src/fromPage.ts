// A bill read from a web page (`create.bill`, CONTRACT § 3.8): what the Browser found on the page the person was on, put into Bills' own
// form for them to check. Pure. A page can say anything, so each field is checked and cut here, nothing is worked out that it does not
// say, and nothing is kept before the person presses Add bill. How the Browser reads a page: apps/browser/src/shop/core/bill.ts.
import { currencyOf } from "@mini/types/currencies";
import { addDays, isDay, monthsOn } from "./days";
import type { BillOut } from "./outlook";
import { inTheirs, pageAddress, type PlanPrice, priceKey, readPrice, siteOf, webPage } from "./pricePage";

export const PAGE_INTENT = "create.bill";
const NAME_MAX = 60, PRICES_MAX = 24, SAID_MAX = 40, TRIAL_MAX = 366, /** Days ahead that a next payment may be. */ FAR = 3660;

/** A price without a period: what is due on a bill or an invoice. */
export interface Due { amount: number; currency: string; guessed?: true }
export interface PageBill {
  name: string;
  /** The page, to open again. Undefined when its address is not one to keep. */
  url?: string; site: string;
  /** What is paid again and again there. With more than one the person says which is theirs. */
  prices: PlanPrice[];
  due?: Due;
  /** The day of the next payment, when the page says it. */
  next?: string;
  /** A day the page writes in a way that can be read as two. */
  said?: string;
  /** A free trial: how long it is, or the day it ends for someone who is on it. */
  trial?: { days: number } | { months: number } | { until: string };
  /** The address Bills can look at once a day, for a public page of prices. */
  watch?: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const line = (v: unknown, max: number): string => (typeof v === "string" ? v : "").replace(/[\p{Cf}\p{Cc}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, max).trim();

/** What was sent, or null when Bills was opened for something else. Never throws. */
export function readPageBill(params: unknown, today: string): PageBill | null {
  if (!isObj(params) || params.intent !== PAGE_INTENT || !isObj(params.data)) return null;
  const { data } = params, url = webPage(data.url), seen = new Set<string>();
  const prices = (Array.isArray(data.prices) ? data.prices : []).slice(0, 60).flatMap((p) => { const ok = readPrice(p); if (!ok || ok.intro || seen.has(priceKey(ok))) return []; seen.add(priceKey(ok)); return [ok]; }).slice(0, PRICES_MAX);
  const owed = isObj(data.due) ? readPrice({ ...data.due, plan: "", every: 1, unit: "month" }) : null, t = isObj(data.trial) ? data.trial : {};
  const days = Number.isInteger(t.days) && (t.days as number) > 0 && (t.days as number) <= TRIAL_MAX ? (t.days as number) : 0, months = Number.isInteger(t.months) && (t.months as number) > 0 && (t.months as number) <= 12 ? (t.months as number) : 0, until = isDay(t.until) && t.until >= today ? t.until : "";
  const next = isDay(data.next) && data.next >= today && data.next <= addDays(today, FAR) ? data.next : until, said = line(data.said, SAID_MAX);
  // A number that long is a customer, an account or a card, and no name.
  const name = line(data.title, 200).replace(/\S*\d{5,}\S*/g, " ").replace(/\s+/g, " ").trim().slice(0, NAME_MAX).trim(), site = url ? siteOf(url) : "";
  const at = url && data.open === true && prices.length ? pageAddress(url) : null;
  if (!name && !prices.length && !owed) return null;
  return {
    name, site, prices, ...(url ? { url } : {}), ...(!prices.length && owed ? { due: { amount: owed.amount, currency: owed.currency, ...(owed.guessed ? { guessed: true as const } : {}) } } : {}),
    ...(next ? { next } : said ? { said } : {}), ...(until ? { trial: { until } } : days ? { trial: { days } } : months ? { trial: { months } } : {}), ...(at && "url" in at ? { watch: at.url } : {}),
  };
}

/** The days that "5/1/2027" can be, the day first and the month first, of those still to come. None when it is no such date. */
export function daysSaid(said: string | undefined, today: string): string[] {
  const [, a = "", b = "", y = ""] = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})$/.exec(said ?? "") ?? [], year = y.length === 2 ? `20${y}` : y;
  const day = (m: string, d: string): string => `${year}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  return [...new Set([day(b, a), day(a, b)])].filter((d) => isDay(d) && d >= today && d <= addDays(today, FAR));
}

/** "30 days", "1 month", and the day it is over for someone who begins today. Null when none is offered. */
export function trialFrom(t: PageBill["trial"], today: string): { text: string; until: string } | null {
  if (!t || "until" in t) return null;
  const n = "days" in t ? t.days : t.months;
  return { text: `${n} ${"days" in t ? "day" : "month"}${n === 1 ? "" : "s"}`, until: "days" in t ? addDays(today, n) : monthsOn(today, n) };
}

/** An amount of the page in whole units, as it is typed. */
export const pageAmount = (p: { amount: number; currency: string }): number => p.amount / 10 ** currencyOf(p.currency).digits;
/** Whether it is in the currency the bills are kept in. A bare "$" is taken for the person's own dollar. */
export const isTheirs = (p: Due, code: string): boolean => inTheirs(p, code).currency === code;

/** A bill the person has already that this looks like: one with that name, or one that follows a price on the same site. */
export function alreadyHere(bills: readonly BillOut[], name: string, site: string): BillOut | undefined {
  const same = (s: string) => s.normalize("NFKC").trim().toLowerCase(), n = same(name), here = bills.filter((b) => !b.cancelled);
  return here.find((b) => n && same(b.name) === n) ?? (site ? here.find((b) => b.pricePage?.site === site) : undefined) ?? bills.find((b) => n && same(b.name) === n);
}
