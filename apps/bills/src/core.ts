// What a bill is, when its payments fall, and every change that can be made to it. Pure: the worker, the view, the launcher and
// the widget all go by these rules.
//
// One record per bill under `bill:<id>`. Its `terms` say what held from which day on: a date to count from, how often, and how
// much. A new price, date or rhythm adds a term, so the payments before it keep what they really were. Every date is counted from
// the term's own start in one step, never from the payment before it, so the 31st stays the 31st after a February.
import { type Cash, fromDecimal, MAX_WHOLE, readMoney } from "@mini/sdk/money";
import { currencyOf } from "@mini/types/currencies";
import { addDays, dateText, dayOfMonth, daysBetween, fullDate, isDay, lastDayOf, monthOf, monthsBetween, monthsOn, type Unit } from "./days";
import { guessKind, isKind, type Kind, KINDS } from "./kinds";
import { answered, choose, chooseAgain, chooseNone, type Costs, fits, looked, type Look, pageAddress, type PricePage, readPage, webPage } from "./pricePage";

export const BILLS_MAX = 300;
const NAME_MAX = 60;
const PAID_WITH_MAX = 60;
export const NOTE_MAX = 1000;
const CANCEL_DAYS_MAX = 365;
export const TELL_DAYS_MAX = 90;
/** Payments marked by hand that are kept for one bill: over fifteen years of a weekly one. */
const LOG_MAX = 800;
const EVERY_MAX: Record<Unit, number> = { day: 365, week: 104, month: 60, year: 10 };
/** How far ahead a last day to cancel shows. */
export const DECIDE_DAYS = 14;
/** With this little time left, a new price is told after one look at its page instead of two. */
const HURRY_DAYS = 2;
/** The most payments looked at in one go: over ten years of a daily one. */
const WALK_MAX = 5000;

export interface Term {
  /** The first day it holds. It ends where the next one begins. */
  from: string;
  /** The payment its dates are counted from. */
  start: string;
  /** The day of the month that is meant, when `start` falls in a month too short for it. */
  day?: number;
  every: number; unit: Unit;
  /** There is one payment, at its start. */
  once?: true;
  /** In the smallest parts of the currency. For a bill that changes each time: the estimate it began with. */
  amount: number;
  /** Nothing is paid while it holds: the bill was cancelled. */
  off?: true;
}

export interface Bill {
  v: 1; id: string; name: string; kind: Kind;
  /** Decimals the amounts below are kept with, see `Cash`. */
  scale: number;
  terms: Term[];
  /** The amount is different each time. */
  varies?: true;
  paidWith?: string; note?: string;
  /** How many days before a payment is the last day to cancel. */
  cancelDays?: number;
  /** How many days before a payment the morning reminder says so, chosen by the person; 0 for never (tellAhead.ts). */
  tell?: number;
  /** No payments after this day. */
  ends?: string;
  /** The day a free trial turns into payments. */
  trial?: string;
  /** The person pays it by hand and marks each payment, from this day on. */
  manual?: string;
  /** By payment date: the day it was marked paid, and what it really came to. */
  log: Record<string, { paid?: string; amount?: number }>;
  /** Each payment is written into Spending, from this day on. Only for a bill that pays itself. */
  spend?: string;
  /** The payment the person decided to let come, so nothing asks about cancelling before it any more. */
  kept?: string;
  /** The public page that says what it costs, and what was last seen there. It never changes the amount by itself. */
  page?: PricePage;
  /** The web page it was added from, to open again. Nothing looks at it. */
  from?: string;
  /** Goes up with every change by the person. A look at the page is none. */
  rev: number;
}

/** A sentence for the person; the worker's errors are all of these. */
export const problem = (message: string, code: "invalid_input" | "not_found" | "conflict" | "forbidden" = "invalid_input"): Error => Object.assign(new Error(message), { code });

// ---------------------------------------------------------------- what is stored

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isUnit = (v: unknown): v is Unit => v === "day" || v === "week" || v === "month" || v === "year";
const goodEvery = (n: unknown, unit: Unit): n is number => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= EVERY_MAX[unit];
const isAmount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v : undefined);

function readTerm(v: unknown, grow: number): Term[] {
  if (!isObj(v) || !isDay(v.from) || !isDay(v.start) || !isUnit(v.unit) || !goodEvery(v.every, v.unit) || !isAmount(v.amount)) return [];
  const day = Number.isInteger(v.day) && (v.day as number) >= 1 && (v.day as number) <= 31 ? { day: v.day as number } : {};
  return [{ from: v.from, start: v.start, ...day, every: v.every, unit: v.unit, ...(v.once === true ? { once: true as const } : {}), amount: v.amount * grow, ...(v.off === true ? { off: true as const } : {}) }];
}

/** A stored value as a bill with its amounts in `cash`, or null when it is not one. Anything odd in it is left out. */
export function readBill(v: unknown, cash: Cash): Bill | null {
  if (!isObj(v) || typeof v.id !== "string" || !v.id || !text(v.name)) return null;
  const scale = isAmount(v.scale) && v.scale <= 3 ? v.scale : cash.scale;
  const grow = 10 ** Math.max(0, cash.scale - scale);
  const terms = (Array.isArray(v.terms) ? v.terms : []).flatMap((t) => readTerm(t, grow)).sort((a, b) => (a.from < b.from ? -1 : 1));
  if (!terms.some((t) => !t.off)) return null;
  const log: Bill["log"] = {};
  for (const [day, e] of Object.entries(isObj(v.log) ? v.log : {})) {
    if (isDay(day) && isObj(e)) log[day] = { ...(isDay(e.paid) ? { paid: e.paid } : {}), ...(isAmount(e.amount) ? { amount: e.amount * grow } : {}) };
  }
  const day = (k: "ends" | "trial" | "manual" | "spend" | "kept") => (isDay(v[k]) ? { [k]: v[k] } : {});
  const paidWith = text(v.paidWith), note = text(v.note), page = readPage(v.page), from = webPage(v.from);
  return {
    v: 1, id: v.id, name: v.name as string, kind: isKind(v.kind) ? v.kind : "Other", scale: cash.scale, terms, log, rev: isAmount(v.rev) ? v.rev : 0,
    ...(v.varies === true ? { varies: true } : {}), ...(paidWith ? { paidWith } : {}), ...(note ? { note } : {}),
    ...(isAmount(v.cancelDays) && v.cancelDays <= CANCEL_DAYS_MAX ? { cancelDays: v.cancelDays } : {}), ...(isAmount(v.tell) && v.tell <= TELL_DAYS_MAX ? { tell: v.tell } : {}), ...day("ends"), ...day("trial"), ...day("manual"), ...day("spend"), ...day("kept"), ...(page ? { page } : {}), ...(from ? { from } : {}),
  };
}

/** Money is never begun again over something that could not be read: it is left as it is, and the person is told. */
export const unreadable = (what: string): Error => problem(`${what} could not be read. Nothing was changed, and what was kept is still there. An update of Bills, or a backup, may bring it back.`, "conflict");

const alike = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
/** Whether its amounts are kept with the same decimals as `b` has them. */
const sameScale = (kept: Record<string, unknown>, b: Bill): boolean => kept.scale === undefined || kept.scale === b.scale;
/** A changed bill as it is written over `kept`. What the change left alone stays as it stands there, whether or not it can be read,
 *  and so does one old price or one payment that cannot be. When none of the payments can be, they are not written over. */
export function toStore(kept: unknown, before: Bill, after: Bill): Record<string, unknown> {
  const out: Record<string, unknown> = { ...after }, was = before as unknown as Record<string, unknown>, raw = isObj(kept) ? kept : {};
  for (const [k, v] of Object.entries(raw)) {
    if (v === undefined || v === null || k === "v" || k === "scale" || k === "rev") continue;
    if (k === "terms") out.terms = [...(Array.isArray(v) ? v.filter((t) => !readTerm(t, 1).length) : []), ...after.terms];
    else if (k === "log" && isObj(v)) {
      const stay = Object.entries(v).filter(([day]) => (sameScale(raw, before) ? alike(before.log[day], after.log[day]) : !before.log[day] && !after.log[day]));
      out.log = { ...after.log, ...Object.fromEntries(stay) };
    } else if (alike(was[k], out[k])) out[k] = v;
    else if (k === "log") throw unreadable(`What you paid for “${before.name}”`);
  }
  return out;
}
/** The bill as it is stored, to put back later: read again it is the same one. */
export const asStored = (kept: unknown, b: Bill): unknown => (isObj(kept) && sameScale(kept, b) ? { ...kept, scale: b.scale } : b);

// ---------------------------------------------------------------- when its payments fall

function nth(t: Term, k: number): string {
  if (t.unit === "day" || t.unit === "week") return addDays(t.start, k * t.every * (t.unit === "week" ? 7 : 1));
  return monthsOn(t.start, k * t.every * (t.unit === "year" ? 12 : 1), t.day);
}
/** The number of the first payment on `day` or later. */
function firstFrom(t: Term, day: string): number {
  if (day <= t.start) return 0;
  if (t.unit === "day" || t.unit === "week") return Math.ceil(daysBetween(t.start, day) / (t.every * (t.unit === "week" ? 7 : 1)));
  let k = Math.floor(monthsBetween(t.start, day) / (t.every * (t.unit === "year" ? 12 : 1)));
  while (nth(t, k) < day) k++;
  return k;
}

export interface Payment { date: string; amount: number; /** An estimate: the bill changes each time and this one is not known yet. */ estimated: boolean }

/** What the payment on `date` came to: what was written down for it, else the latest one known before it, else what was agreed. */
function amountOn(b: Bill, t: Term, date: string): number {
  const own = b.log[date]?.amount;
  if (own !== undefined || !b.varies) return own ?? t.amount;
  // Cancelling is no new estimate: what was known before it still counts.
  const since = t.off ? b.terms.slice(0, b.terms.indexOf(t)).filter((x) => !x.off).pop()?.from ?? t.from : t.from;
  let latest = "", amount = t.amount;
  for (const [day, e] of Object.entries(b.log)) if (e.amount !== undefined && day >= since && day < date && day > latest) { latest = day; amount = e.amount; }
  return amount;
}

/** Goes through the payments from `day` on, in order, until `see` answers true. While a bill is cancelled there are none, but for
 *  those the person had paid already: rent paid early, before the last month was over. */
function walk(b: Bill, day: string, see: (p: Payment) => boolean): void {
  const paid = (date: string): boolean => byHand(b, date) && b.log[date]?.paid !== undefined;
  for (const [i, t] of b.terms.entries()) {
    const until = b.terms[i + 1]?.from, last = t.off ? Object.keys(b.log).filter(paid).sort().pop() ?? "" : undefined;
    if ((until !== undefined && until <= day) || (last !== undefined && last < t.from)) continue;
    for (let k = firstFrom(t, day > t.from ? day : t.from), n = 0; n < WALK_MAX && !(t.once && k > 0); k++, n++) {
      const date = nth(t, k);
      if (until !== undefined && date >= until) break;
      if (b.ends !== undefined && date > b.ends) return;
      if (last !== undefined && date > last) break;
      if (last !== undefined && !paid(date)) continue;
      if (see({ date, amount: amountOn(b, t, date), estimated: !!b.varies && b.log[date]?.amount === undefined })) return;
    }
  }
}

/** The payments from one day to another, both included. */
export function paymentsIn(b: Bill, from: string, to: string): Payment[] {
  const out: Payment[] = [];
  walk(b, from, (p) => { if (p.date <= to) out.push(p); return p.date >= to; });
  return out;
}
export function firstWhere(b: Bill, from: string, fits: (p: Payment) => boolean = () => true): Payment | undefined {
  let found: Payment | undefined;
  walk(b, from, (p) => { if (fits(p)) found = p; return !!found; });
  return found;
}

const lastTerm = (b: Bill): Term => b.terms[b.terms.length - 1] as Term;
export const isCancelled = (b: Bill): boolean => lastTerm(b).off === true;
/** Where the terms of a cancelled bill begin that nothing is paid under: the one from the day it was cancelled, and what was known to change later. */
const offAt = (b: Bill): number => b.terms.map((t) => !t.off).lastIndexOf(true) + 1;
/** The day a cancelled bill was cancelled. */
export const cancelledOn = (b: Bill): string | undefined => b.terms[offAt(b)]?.from;
/** What holds now, or held last when the bill is over. */
export const termNow = (b: Bill, day: string): Term => {
  const live = b.terms.filter((t) => !t.off);
  return live.filter((t) => t.from <= day).pop() ?? (live[0] as Term);
};

/** Whether the person has to mark this payment themselves. */
export const byHand = (b: Bill, date: string): boolean => b.manual !== undefined && date >= b.manual;

/** Payments up to today that wait for “Paid”, oldest first. */
export function toPay(b: Bill, today: string): Payment[] {
  return b.manual === undefined || isCancelled(b) ? [] : paymentsIn(b, b.manual, today).filter((p) => !b.log[p.date]?.paid);
}
/** The next payment still to come. One paid by hand that falls today is in `toPay` instead. */
export function nextPayment(b: Bill, today: string): Payment | undefined {
  return isCancelled(b) ? undefined : firstWhere(b, today, (p) => !byHand(b, p.date) || (p.date > today && !b.log[p.date]?.paid));
}
/** The payment the bill stands at: the oldest that waits, else the next. A bill that has ended gives the one that would come. */
const standsAt = (b: Bill, today: string): Payment | undefined => toPay(b, today)[0] ?? nextPayment(b, today) ?? firstWhere({ ...b, ends: undefined }, today);

/** The next payment that can still be avoided, and the last day to cancel for it. Null when nobody said there is one. */
export function cancelBy(b: Bill, today: string): { by: string; payment: Payment; trial: boolean } | null {
  const trial = b.trial !== undefined && b.trial > today;
  // Without a number of days, a trial can be left until the day before it costs something.
  const days = b.cancelDays ?? (trial ? 1 : undefined);
  if (days === undefined || isCancelled(b)) return null;
  const payment = firstWhere(b, addDays(today, days), (p) => !b.log[p.date]?.paid);
  return payment ? { by: addDays(payment.date, -days), payment, trial: trial && payment.date === b.trial } : null;
}

const TIMES: Record<Unit, number> = { day: 365, week: 52, month: 12, year: 1 };
export const perYear = (t: Pick<Term, "every" | "unit" | "once">, amount: number): number => t.once ? amount : Math.round((amount * TIMES[t.unit]) / t.every);

/** The prices it has had, oldest first, each with its first day. None for a bill that changes each time. */
export function prices(b: Bill): { from: string; amount: number }[] {
  if (b.varies) return [];
  const out: { from: string; amount: number }[] = [];
  for (const t of b.terms) if (!t.off && out[out.length - 1]?.amount !== t.amount) out.push({ from: t.from, amount: t.amount });
  return out;
}

// ---------------------------------------------------------------- what a person gives

/** What the actions take. All of it is optional for a change; a new bill needs a name, an amount and how often. */
export interface BillInput {
  name?: string; amount?: number | string; changesEachTime?: boolean; howOften?: string; next?: string; lastDayOfMonth?: boolean;
  /** For a new bill whose first payment is on the last day of a shorter month: the day it is paid on in the others, like the 30th in February. */ dayOfMonth?: number;
  kind?: string; paidWith?: string; payMyself?: boolean; freeTrial?: boolean; cancelDaysBefore?: number | null; /** Days before a payment to be told; 0 for never, null for what is usual. */ tellAhead?: number | null; ends?: string | null; note?: string; /** Write each payment into Spending by itself. */ intoSpending?: boolean;
  /** The address of its public price page. */ pricePage?: string | null;
  /** The address of the page it was added from. */ fromPage?: string | null;
}
export interface PriceInput { /** The first day of a new price. */ priceFrom?: string; /** The old amount was a mistake: no price change is kept. */ correction?: boolean }

function line(v: unknown, max: number, what: string): string {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") throw problem(`${what} must be text.`);
  const t = v.replace(/[\s\p{Cc}]+/gu, " ").trim();
  if (t.length > max) throw problem(`${what} can be up to ${max} characters.`);
  return t;
}
function block(v: unknown, max: number, what: string): string {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") throw problem(`${what} must be text.`);
  const t = v.replace(/\r\n?/g, "\n").trim();
  if (t.length > max) throw problem(`${what} can be up to ${max} characters.`);
  return t;
}

/** The check digit of card numbers, so an account or customer number of the same length is let through. */
function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) { const d = Number(digits[digits.length - 1 - i]) * (i % 2 ? 2 : 1); sum += d > 9 ? d - 9 : d; }
  return sum % 10 === 0;
}
/** Whether a text holds what looks like a whole card number: 13 to 19 digits, spaced or dashed as people write them. */
export function hasCardNumber(v: string, strict = false): boolean {
  return (v.match(/\d(?:[ -]?\d){12,}/g) ?? []).map((m) => m.replace(/\D/g, "")).some((d) => d.length <= 19 && (strict || luhn(d)));
}
const NO_CARDS = "That looks like a whole card number. Leave it out: “Visa card” is enough to know which one.";

export function parseAmount(v: unknown, cash: Cash): number {
  const { name, digits } = currencyOf(cash.code);
  if (typeof v === "string") {
    if (!v.trim()) throw problem("Type the amount. For a bill that changes each time, the last one will do.");
    const r = readMoney(v, cash);
    if ("help" in r) throw problem(r.help);
    return r.minor;
  }
  if (typeof v !== "number" || !Number.isFinite(v)) throw problem("Give the amount as a number, like 12.5.");
  if (v <= 0) throw problem("The amount must be above 0.");
  if (v >= MAX_WHOLE) throw problem("That amount is too large to keep. Give one below 10 billion.");
  // An amount kept in a currency with more decimals may still have them, so it can be given back unchanged.
  const whole = v * 10 ** cash.scale, kept = Math.abs(whole - Math.round(whole)) < 1e-4 && digits < cash.scale ? Math.round(whole) : null;
  const minor = fromDecimal(v, cash) ?? kept;
  if (!minor) throw problem(digits === 0 ? `Give a whole number: ${name} have no smaller part.` : `Give at most ${digits} decimals, as ${name} have.`);
  return minor;
}

const RHYTHM_WORDS: Record<string, [number, Unit]> = {
  daily: [1, "day"], weekly: [1, "week"], fortnightly: [2, "week"], fortnight: [2, "week"], monthly: [1, "month"], quarterly: [3, "month"], quarter: [3, "month"],
  "half-yearly": [6, "month"], "half yearly": [6, "month"], yearly: [1, "year"], annually: [1, "year"], annual: [1, "year"],
};
/** “1 month”, “every 2 weeks”, “quarterly”, “once”. */
export function parseRhythm(v: unknown): Pick<Term, "every" | "unit" | "once"> {
  const words = (typeof v === "string" ? v : "").trim().toLowerCase().replace(/^every\s+/, "");
  if (/^(just |only )?once$|^one[ -]time$/.test(words)) return { every: 1, unit: "year", once: true };
  const known = Object.hasOwn(RHYTHM_WORDS, words) ? RHYTHM_WORDS[words] : undefined;
  if (known) return { every: known[0], unit: known[1] };
  const m = /^(?:(\d{1,4})\s+)?(day|week|month|year)s?$/.exec(words);
  if (!m) throw problem("Say how often it is paid, like “1 month”, “3 months”, “1 year” or “once”.");
  const every = Number(m[1] ?? 1), unit = m[2] as Unit;
  if (!goodEvery(every, unit)) throw problem(`How often can be from 1 to ${EVERY_MAX[unit]} ${unit}s.`);
  return { every, unit };
}
const givenDay = (v: unknown, what: string): string => { if (!isDay(v)) throw problem(`${what} must be a real day, like 2026-12-27.`); return v; };
const flag = (v: unknown, what: string): boolean => { if (typeof v !== "boolean") throw problem(`${what} is true or false.`); return v; };

/** The fields that are only kept, not worked with. An empty text or null takes one away. */
function withWords(b: Bill, i: BillInput): Bill {
  const next: Bill = { ...b };
  if (i.name !== undefined) {
    const name = line(i.name, NAME_MAX, "The name");
    if (!name) throw problem("Give the bill a name, like “Rent” or “Music”.");
    if (hasCardNumber(name)) throw problem(NO_CARDS);
    next.name = name;
  }
  if (i.kind !== undefined) {
    const kind = KINDS.find((k) => k.toLowerCase() === String(i.kind).trim().toLowerCase());
    if (!kind) throw problem(`The kind is one of these: ${KINDS.join(", ")}.`);
    next.kind = kind;
  }
  if (i.paidWith !== undefined) {
    const paidWith = line(i.paidWith, PAID_WITH_MAX, "How it is paid");
    if (hasCardNumber(paidWith, true)) throw problem(NO_CARDS);
    if (paidWith) next.paidWith = paidWith; else delete next.paidWith;
  }
  if (i.note !== undefined) {
    const note = block(i.note, NOTE_MAX, "The note");
    if (hasCardNumber(note)) throw problem(NO_CARDS);
    if (note) next.note = note; else delete next.note;
  }
  if (i.cancelDaysBefore !== undefined) {
    const n = i.cancelDaysBefore;
    if (n !== null && (!Number.isInteger(n) || n < 0 || n > CANCEL_DAYS_MAX)) throw problem(`The last day to cancel is from 0 to ${CANCEL_DAYS_MAX} days before a payment.`);
    if (n === null) delete next.cancelDays; else next.cancelDays = n;
  }
  if (i.tellAhead !== undefined) {
    const n = i.tellAhead;
    if (n !== null && (!Number.isInteger(n) || n < 0 || n > TELL_DAYS_MAX)) throw problem(`tellAhead is from 0 to ${TELL_DAYS_MAX} days before a payment.`);
    if (n === null) delete next.tell; else next.tell = n;
  }
  if (i.pricePage !== undefined) {
    if (!i.pricePage) delete next.page;
    else {
      const at = pageAddress(String(i.pricePage));
      if ("help" in at) throw problem(at.help);
      // The same page again keeps the plan that was chosen on it.
      if (at.url !== b.page?.url) next.page = { url: at.url };
    }
  }
  if (i.fromPage !== undefined) {
    const at = i.fromPage ? webPage(i.fromPage) : "";
    if (at === null) throw problem("The page it is from must be a web address, like https://example.com/order.");
    if (at) next.from = at; else delete next.from;
  }
  if (i.ends !== undefined) { if (i.ends) next.ends = givenDay(i.ends, "The day it ends"); else delete next.ends; }
  return next;
}

// ---------------------------------------------------------------- changes

const sameTerm = (a: Term, b: Term): boolean => a.start === b.start && a.day === b.day && a.every === b.every && a.unit === b.unit && !a.once === !b.once && a.amount === b.amount && !a.off === !b.off;
/** Terms in order, without empty ones and without two in a row that say the same. */
function tidy(terms: readonly Term[]): Term[] {
  return terms.filter((t, i) => { const next = terms[i + 1]; return !next || next.from > t.from; }).filter((t, i, all) => { const before = all[i - 1]; return !before || !sameTerm(before, t); });
}
/** The same terms with one beginning at `day`, so what comes after it can change alone. */
const cutAt = (terms: readonly Term[], day: string): Term[] => terms.flatMap((t, i) => {
  const until = terms[i + 1]?.from;
  return t.from < day && (until === undefined || until > day) ? [t, { ...t, from: day }] : [t];
});

/** A new amount from a day on. */
function priced(b: Bill, amount: number, from: string): Bill {
  const first = (b.terms[0] as Term).from;
  if (from < first) throw problem(`This bill is counted from ${fullDate(first)}. Choose that day or a later one for the new price.`);
  const terms = cutAt(b.terms, from).map((t) => (t.from >= from ? { ...t, amount } : t));
  // The estimate of a bill that changes each time begins again here, even at the amount it began with before.
  return { ...b, terms: b.varies ? terms : tidy(terms) };
}
/** The present price was wrong all along: it changes for as long as it has held. */
function corrected(b: Bill, amount: number, today: string): Bill {
  const at = b.terms.indexOf(termNow(b, standsAt(b, today)?.date ?? today));
  const was = b.terms[at]?.amount;
  let first = at, last = at;
  while (b.terms[first - 1]?.amount === was) first--;
  while (b.terms[last + 1]?.amount === was) last++;
  return { ...b, terms: tidy(b.terms.map((t, i) => (i >= first && i <= last ? { ...t, amount } : t))) };
}

/** What a rhythm and a date make of the bill from the payment it stands at on. What was paid before stays as it was. */
function scheduled(b: Bill, i: BillInput, today: string): Bill {
  const at = standsAt(b, today), date = at?.date ?? today, term = termNow(b, date);
  const { every, unit, once } = i.howOften === undefined ? term : parseRhythm(i.howOften);
  const start = i.next === undefined ? date : givenDay(i.next, "The next date");
  const monthly = unit === "month" || unit === "year", wasMonthly = term.unit === "month" || term.unit === "year";
  // Only a bill paid by the month means a day of it: the first day of a weekly one says nothing about the months.
  const meant = start === date && wasMonthly && i.lastDayOfMonth === undefined ? term.day ?? dayOfMonth(term.start) : i.lastDayOfMonth && start === lastDayOf(monthOf(start)) ? 31 : dayOfMonth(start);
  const day = monthly && meant > dayOfMonth(start) ? meant : undefined;
  if (start === date && every === term.every && unit === term.unit && !once === !term.once && (!monthly || meant === (term.day ?? dayOfMonth(term.start)))) return b;
  const from = [start, date].sort()[0] ?? date;
  const fresh: Term = { from, start, ...(day === undefined ? {} : { day }), every, unit, ...(once ? { once } : {}), amount: b.varies || term.once ? at?.amount ?? term.amount : term.amount };
  // What this one payment came to is no price: it goes with the payment when that moves, and the ones after it cost what was agreed.
  const { [date]: own, ...others } = b.log, log = !b.varies && !term.once && start !== date && own?.amount !== undefined && !own.paid ? { ...others, [start]: own } : b.log;
  // A price that is already known to change later still does.
  const later = prices(b).filter((p) => p.from > date);
  const next = { ...b, log, terms: tidy([...b.terms.filter((t) => t.from < from), fresh]), ...(b.manual !== undefined && start < b.manual ? { manual: start } : {}) };
  return later.reduce((bill, p) => priced(bill, p.amount, p.from), next);
}

/** A first payment that is long past means the bill has run since. One paid by hand waits for its latest payment only. */
export function newBill(id: string, i: BillInput, cash: Cash, today: string): Bill {
  const amount = parseAmount(i.amount ?? "", cash);
  const { every, unit, once } = parseRhythm(i.howOften);
  if (once && !i.next) throw problem("Say on which day it is due.");
  const start = i.next ? givenDay(i.next, "The next date") : nth({ from: today, start: today, every, unit, amount }, 1);
  const ends = start === lastDayOf(monthOf(start));
  if (i.dayOfMonth !== undefined && !(Number.isInteger(i.dayOfMonth) && i.dayOfMonth >= 1 && i.dayOfMonth <= 31)) throw problem("The day of the month is from 1 to 31.");
  const meant = i.lastDayOfMonth === true && ends ? 31 : i.next ? (ends ? i.dayOfMonth ?? 0 : 0) : dayOfMonth(today);
  const day = (unit === "month" || unit === "year") && meant > dayOfMonth(start) ? { day: meant } : {};
  const term: Term = { from: start < today ? start : today, start, ...day, every, unit, ...(once ? { once } : {}), amount };
  const plain: Bill = { v: 1, id, name: "", kind: "Other", scale: cash.scale, terms: [term], log: {}, rev: 1 };
  let bill = withWords(plain, { ...i, name: i.name ?? "" });
  if (i.kind === undefined) bill.kind = guessKind(bill.name);
  if (i.changesEachTime !== undefined && flag(i.changesEachTime, "“changesEachTime”")) bill.varies = true;
  if (i.payMyself !== undefined && flag(i.payMyself, "“payMyself”")) {
    const past = paymentsIn(bill, start, today), latest = past[past.length - 1]?.date;
    bill = { ...bill, manual: latest ?? today };
  }
  return checked(withTrial(withSpending(bill, i, today), i, today), today);
}

/** The switch for Spending counts from the day it is turned on, so nothing older goes there. A bill paid by hand has none: “Paid” offers it. */
function withSpending(b: Bill, i: BillInput, today: string): Bill {
  const { spend, ...rest } = b, on = i.intoSpending === undefined ? spend !== undefined : flag(i.intoSpending, "“intoSpending”");
  if (on && i.intoSpending && b.manual !== undefined) throw problem(`“${b.name}” is paid by hand. Mark a payment as paid, then add that one to Spending.`, "conflict");
  return on && b.manual === undefined ? { ...rest, spend: spend ?? today } : rest;
}

function withTrial(b: Bill, i: BillInput, today: string): Bill {
  const { trial, ...rest } = b;
  const on = i.freeTrial === undefined ? trial !== undefined && trial > today : flag(i.freeTrial, "“freeTrial”");
  if (!on) return i.freeTrial === undefined ? b : rest;
  const first = standsAt(b, today)?.date;
  if (first === undefined || first <= today) throw problem("A free trial ends on a day to come. Choose the day of the first payment.");
  return { ...rest, trial: first };
}

/** A bill whose end leaves no payment is a slip of the date. */
function checked(b: Bill, today: string): Bill {
  const at = standsAt(b, today)?.date;
  if (b.ends !== undefined && at !== undefined && at > b.ends) throw problem(`It ends on ${dateText(b.ends, today)}, before its next payment on ${dateText(at, today)}. Choose a later end, or mark the bill as cancelled.`);
  return b;
}

/** `after` with every payment before `until` at what it came to in `before`: from the first that would say otherwise on, each has its own amount written down. */
function withPast(before: Bill, after: Bill, until: string): Bill {
  const first = (before.terms[0] as Term).from, day = addDays(until, -1);
  if (day < first) return after;
  const now = new Map(paymentsIn(after, first, day).map((p) => [p.date, p.amount])), was = paymentsIn(before, first, day), at = was.findIndex((p) => now.get(p.date) !== p.amount);
  const log = { ...after.log };
  if (at >= 0) for (const p of was.slice(at).slice(-LOG_MAX)) log[p.date] = { ...log[p.date], amount: p.amount };
  return trimmed({ ...after, log });
}

/** The bill with the given fields changed; the others stay. */
export function changeBill(was: Bill, i: BillInput & PriceInput, cash: Cash, today: string): Bill {
  if (isCancelled(was)) throw problem(`“${was.name}” is marked as cancelled. Use it again first, then change it.`, "conflict");
  let b = withWords(was, i);
  const amount = i.amount === undefined ? undefined : parseAmount(i.amount, cash), now = standsAt(b, today);
  if (i.changesEachTime !== undefined && flag(i.changesEachTime, "“changesEachTime”") !== !!b.varies) {
    const { varies: _was, ...rest } = b;
    // From here on it costs the same each time: what it last came to.
    b = withPast(b, i.changesEachTime ? { ...rest, varies: true } : priced(rest, now?.amount ?? termNow(b, today).amount, now?.date ?? today), now?.date ?? today);
  }
  if (i.howOften !== undefined || i.next !== undefined || i.lastDayOfMonth !== undefined) b = scheduled(b, i, today);
  if (amount !== undefined) {
    const from = i.priceFrom === undefined ? standsAt(b, today)?.date ?? today : givenDay(i.priceFrom, "The first day of the new price");
    b = i.correction && !b.varies ? corrected(b, amount, today) : priced(b, amount, from);
    // Whoever changes the price by hand has seen the new one on its page: it is not asked about again.
    if (b.page?.now?.sure) b = { ...b, page: answered(b.page) };
  }
  if (i.payMyself !== undefined && flag(i.payMyself, "“payMyself”") !== (b.manual !== undefined)) {
    const { manual: _was, ...rest } = b;
    b = i.payMyself ? { ...rest, manual: today } : rest;
  }
  b = withTrial(withSpending(b, i, today), i, today);
  return i.ends !== undefined || i.next !== undefined || i.howOften !== undefined ? checked(b, today) : b;
}

/** Marks it as cancelled from today: no payments after this. */
export function cancelBill(b: Bill, today: string): Bill {
  if (isCancelled(b)) throw problem(`“${b.name}” is marked as cancelled already.`, "conflict");
  const at = termNow(b, today), before = b.terms.filter((t) => t.from < today);
  // A price or a rhythm that begins later waits with it, for when it is taken up again.
  const later = b.terms.filter((t) => t.from > today && t !== at).map((t) => ({ ...t, off: true as const }));
  // One added today keeps what it was for a day that has no payment, so there is something to take up again.
  return { ...b, terms: tidy([...(before.length ? before : [{ ...at, from: addDays(today, -1) }]), { ...at, from: today, off: true }, ...later]) };
}
/** Takes it up again. The payments it did not have in between stay away. */
export function resumeBill(b: Bill, today: string): Bill {
  if (!isCancelled(b)) throw problem(`“${b.name}” is not marked as cancelled.`, "conflict");
  const at = offAt(b), open = b.terms.slice(at).map(({ off: _gone, ...live }): Term => live), now = open.filter((t) => t.from <= today).pop() ?? (open[0] as Term);
  const missed = paymentsIn({ ...b, terms: open }, (open[0] as Term).from, addDays(today, -1)).length > 0;
  return { ...b, terms: missed ? [...b.terms.filter((t) => t.from < today), { ...now, from: today }, ...open.filter((t) => t.from > today)] : tidy([...b.terms.slice(0, at), ...open]) };
}
/** Lets the payment come that could still be avoided. */
export function keepBill(b: Bill, today: string): Bill {
  const at = cancelBy(b, today);
  if (!at) throw problem(`“${b.name}” has no last day to cancel.`, "conflict");
  return { ...b, kept: at.payment.date };
}

// ---------------------------------------------------------------- its price page

/** Whether there is a price to compare: one amount that comes again, for a bill that still runs. */
export const hasPrice = (b: Bill, today: string): boolean => !b.varies && !isCancelled(b) && !termNow(b, today).once && nextPayment(b, today) !== undefined;
/** What the bill costs from its next payment on. What that one payment came to is no price. */
export function costsOf(b: Bill, cash: Cash, today: string): Costs {
  const at = nextPayment(b, today), t = termNow(b, at?.date ?? today), less = 10 ** (cash.scale - currencyOf(cash.code).digits);
  return { amount: (b.varies ? at?.amount ?? t.amount : t.amount) / less, currency: cash.code, every: t.every, unit: t.unit };
}
const paged = (b: Bill): PricePage => { if (!b.page) throw problem(`“${b.name}” has no price page.`, "not_found"); return b.page; };

/** How long before the last day to decide the page is read once more. */
const LAST_LOOK_DAYS = 7;
const decideBy = (b: Bill, today: string): string | undefined => cancelBy(b, today)?.by ?? nextPayment(b, today)?.date;
/** Whether the page was read in the days before the bill has to be decided on, or that is still far away. */
export function readInTime(b: Bill, today: string): boolean {
  const by = decideBy(b, today), from = by && addDays(by, -LAST_LOOK_DAYS);
  return !from || today < from || (b.page?.read ?? "") >= from;
}

/** After a look at its page. Only what is known of the page changes, never the bill. */
export function seenPage(b: Bill, look: Look, cash: Cash, today: string): Bill {
  const by = decideBy(b, today);
  return { ...b, page: looked(paged(b), look, costsOf(b, cash, today), today, by !== undefined && daysBetween(today, by) <= HURRY_DAYS) };
}
/** Which price on the page is the person's: one of the choices, none of them, or ask again. */
export function choosePrice(b: Bill, i: { key?: string; none?: boolean }): Bill {
  const page = i.none ? chooseNone(paged(b)) : i.key === undefined ? chooseAgain(paged(b)) : choose(paged(b), i.key);
  if (!page) throw problem("The page shows other prices now. Choose again.", "conflict");
  return { ...b, page };
}
/** The answer to a new price. `amount` is the one the person saw, so an answer never goes to a price that came after it. */
export function answerPrice(b: Bill, amount: unknown, use: boolean, cash: Cash, today: string): Bill {
  const page = paged(b), { mine, now } = page, digits = mine && 10 ** currencyOf(mine.currency).digits;
  if (!mine || !now?.sure || !digits) throw problem(`There is no new price to answer for “${b.name}”.`, "not_found");
  if (typeof amount !== "number" || Math.round(amount * digits) !== now.amount) throw problem("The page shows another price now. Look at it again first.", "conflict");
  const done = { ...b, page: answered(page) };
  if (!use) return done;
  if (!fits(mine, costsOf(b, cash, today))) throw problem(`“${b.name}” does not cost what the page said before, so its new price is not known. Change the amount yourself.`, "conflict");
  const at = nextPayment(b, today), next = changeBill(done, { amount, ...(at ? { priceFrom: at.date } : {}) }, cash, today), stop = cancelBy(next, today);
  // Taking the new price is deciding to keep it, so the same payment is not asked about a second time.
  return stop && daysBetween(today, stop.by) <= DECIDE_DAYS ? { ...next, kept: stop.payment.date } : next;
}

/** The log without its oldest days once it is very long. The payments they stood for count as paid. */
function trimmed(b: Bill): Bill {
  const days = Object.keys(b.log).sort();
  if (days.length <= LOG_MAX) return b;
  const kept = days.slice(-LOG_MAX), first = kept[0] ?? "";
  return { ...b, log: Object.fromEntries(kept.map((d) => [d, b.log[d] ?? {}])), ...(b.manual !== undefined && b.manual < first ? { manual: first } : {}) };
}

export interface PaidInput { date?: string; amount?: number | string; paid?: boolean; /** The day it was really paid, when that was not today. */ paidOn?: string }
/** Marks payments as paid, writes down what one came to, or takes the mark away. Without a day it means all that wait, else the next one. */
export function payBill(b: Bill, i: PaidInput, cash: Cash, today: string): { bill: Bill; dates: string[] } {
  const paid = i.paid === undefined ? true : flag(i.paid, "“paid”"), amount = i.amount === undefined ? undefined : parseAmount(i.amount, cash);
  if (b.manual === undefined && amount === undefined) throw problem(`“${b.name}” is paid by itself, so there is nothing to mark. To mark it by hand, turn on “I pay this myself” for it.`, "conflict");
  const on = i.paidOn === undefined ? undefined : givenDay(i.paidOn, "The day it was paid");
  if (on !== undefined && !paid) throw problem("A payment that is not paid has no day it was paid on.");
  if (on !== undefined && on > today) throw problem("The day it was paid can not be a day to come.");
  let dates: string[];
  if (i.date !== undefined) {
    const date = givenDay(i.date, "The day of the payment");
    if (!paymentsIn(b, date, date).length) throw problem(`“${b.name}” has no payment on ${dateText(date, today)}.`, "not_found");
    dates = [date];
  } else if (!paid) throw problem("Say which payment is not paid, by its day.");
  else if (b.manual === undefined) dates = paymentsIn(b, (b.terms[0] as Term).from, today).slice(-1).map((p) => p.date);
  else dates = toPay(b, today).map((p) => p.date);
  if (!dates.length) dates = [nextPayment(b, today)?.date ?? ""].filter(Boolean);
  if (!dates.length) throw problem(`“${b.name}” has no payment to mark.`, "not_found");
  if (amount !== undefined && dates.length > 1) throw problem(`${dates.length} payments of “${b.name}” wait. Say which day the amount is for.`);
  if (on !== undefined && dates.some((d) => !byHand(b, d))) throw problem(`That payment of “${b.name}” is from when it was paid by itself, on its own day.`, "conflict");
  const log = { ...b.log };
  for (const date of dates) {
    const { paid: was, ...rest } = log[date] ?? {};
    const entry = { ...rest, ...(amount === undefined ? {} : { amount }), ...(paid && byHand(b, date) ? { paid: on ?? was ?? today } : {}) };
    if (Object.keys(entry).length) log[date] = entry; else delete log[date];
  }
  return { bill: trimmed({ ...b, log }), dates };
}

// ---------------------------------------------------------------- finding one by name

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export const nameTaken = (bills: readonly Bill[], name: string, but?: string): Bill | undefined => bills.find((b) => b.id !== but && same(b.name, name));

/** The bill a person means by `name`: the exact name, else the only one that holds every word of it. */
export function findByName(bills: readonly Bill[], name: unknown): Bill {
  const q = typeof name === "string" ? name.trim() : "";
  if (!q) throw problem("Say which bill, by its name.");
  const words = q.toLowerCase().split(/\s+/);
  const exact = bills.filter((b) => same(b.name, q));
  const hits = exact.length ? exact : bills.filter((b) => { const n = b.name.toLowerCase(); return words.every((w) => n.includes(w)); });
  const only = hits[0];
  if (only && hits.length === 1) return only;
  if (!only) throw problem(bills.length ? `There is no bill called “${q}”.` : "There are no bills yet. Add one first.", "not_found");
  const names = hits.map((b) => `“${b.name}”`).sort().slice(0, 5);
  throw problem(`Several bills fit “${q}”: ${names.join(", ")}${hits.length > 5 ? ` and ${hits.length - 5} more` : ""}. Say which one.`, "conflict");
}
