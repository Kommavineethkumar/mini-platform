// What the bills add up to and how it is said: rows, groups, sums, the months ahead, and the same as plain text. Pure. Amounts go
// out as decimals in the app's currency.
import { type Bill, byHand, cancelBy, cancelledOn, costsOf, DECIDE_DAYS, hasPrice, isCancelled, nextPayment, type Payment, paymentsIn, perYear, prices, type Term, termNow, toPay } from "./core";
import { currencyOf } from "@mini/types/currencies";
import { addDays, addMonths, compareDays, dateText, dayOfMonth, daysBetween, fullDate, lastDayOf, monthName, monthOf, monthsOn, rhythmText, type Unit, whenText } from "./days";
import type { Kind } from "./kinds";
import { type Coming, tellDays } from "./tellAhead";
import { type Cash, toDecimal } from "@mini/sdk/money";
import { type PageOut, pageOut, siteOf } from "./pricePage";

/** This near, a payment is "soon", and can be marked as paid from a list. */
export const SOON_DAYS = 7;

export const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

export interface CurrencyOut { code: string; name: string; symbol: string; /** Decimals amounts are kept with. */ keptDecimals: number; /** False until one was chosen or a bill added. */ decided: boolean }
export const currencyOut = (cash: Cash, decided: boolean): CurrencyOut => { const { code, name, symbol } = currencyOf(cash.code); return { code, name, symbol, keptDecimals: cash.scale, decided }; };

export type When = "to-pay" | "soon" | "month" | "later" | "over";
export interface BillOut {
  id: string; name: string; kind: Kind;
  /** Of the next payment, or the oldest that waits; of the last one when it is over. */
  amount: number;
  estimated: boolean;
  /** Where it stands in the list. */
  group: When;
  /** In words: "in 3 days, 27 Dec", "was due 20 Dec". */
  when: string;
  every: number; unit: Unit; howOften: string;
  /** The next payment, or the oldest that waits. */
  next?: string;
  /** Payments that wait to be marked as paid, and what they come to together. */
  waiting: number; waitingAmount: number;
  payMyself: boolean; changesEachTime: boolean; lastDayOfMonth: boolean; freeTrial: boolean;
  paidWith?: string; note?: string; cancelDaysBefore?: number; /** Chosen by the person: days before a payment to be told, 0 for never. */ tellAhead?: number; /** Days ahead the morning reminder says so, chosen or usual. Absent: not ahead. */ toldAhead?: number; cancelBy?: string; ends?: string;
  /** Payments up to the end, for one that ends. */
  paymentsLeft?: number;
  perYear: number;
  /** The price before this one, and the words for how long it held. */
  was?: { amount: number; until: string };
  /** A price that is already known to change. */
  becomes?: { amount: number; from: string };
  cancelled: boolean; cancelledOn?: string;
  /** Each payment is written into Spending, from this day on. */
  intoSpending?: string;
  /** Its price page, while there is a price to compare. */
  pricePage?: PageOut;
  /** The web page it was added from. */
  fromPage?: { url: string; site: string };
}

/** "March" for a price that changed on the 1st of April, else its last day. */
const untilText = (from: string, today: string): string => (dayOfMonth(from) === 1 ? monthName(addMonths(monthOf(from), -1), today) : dateText(addDays(from, -1), today));

const waitingWords = (waiting: readonly Payment[], today: string): string => {
  const first = waiting[0]?.date ?? today, days = daysBetween(first, today), more = waiting.length - 1;
  const since = days === 0 ? "due today" : days === 1 ? "was due yesterday" : `was due ${dateText(first, today)}`;
  return more ? `${since}, and ${more} more since` : since;
};
const LEFT_MAX = 600;

const oftenText = (t: Pick<Term, "every" | "unit" | "once">): string => (t.once ? "once" : rhythmText(t.every, t.unit));

export function billOut(b: Bill, cash: Cash, today: string): BillOut {
  const money = (minor: number) => toDecimal(minor, cash);
  const cancelled = isCancelled(b), waiting = toPay(b, today), next = nextPayment(b, today), at = waiting[0] ?? next;
  const off = cancelledOn(b) ?? today, term = termNow(b, at?.date ?? today);
  // One that is over shows what its last payments came to.
  const end = cancelled ? off : b.ends ?? today, last = at ?? (term.once ? paymentsIn(b, term.start, term.start) : paymentsIn(b, addDays(end, -400), end)).pop();
  const amount = last?.amount ?? term.amount;
  const list = prices(b), now = list.filter((p) => p.from <= (at?.date ?? today)).length - 1, before = list[now - 1], present = list[now], after = list[now + 1];
  const ahead = at ? tellDays(b, today) : 0, month = monthOf(today), stop = at && !waiting.length ? cancelBy(b, today)?.by : undefined;
  const left = b.ends && at ? paymentsIn(b, at.date, b.ends).filter((p) => !b.log[p.date]?.paid) : [];
  // One that ends within the year costs what is left of it, and not twelve months of it.
  const aYear = at && b.ends && b.ends < monthsOn(at.date, 12) ? left.reduce((n, p) => n + p.amount, 0) : perYear(term, b.varies || term.once ? amount : term.amount);
  const group: When = !at ? "over" : waiting.length ? "to-pay" : daysBetween(today, at.date) <= SOON_DAYS ? "soon" : monthOf(at.date) === month ? "month" : "later";
  const when = waiting.length ? waitingWords(waiting, today) : at ? whenText(at.date, today) : cancelled ? `cancelled ${dateText(off, today)}` : b.ends ? `ended ${dateText(b.ends, today)}` : last ? `paid ${dateText(b.log[last.date]?.paid ?? last.date, today)}` : "";
  return {
    id: b.id, name: b.name, kind: b.kind, group, when, amount: money(amount),
    estimated: waiting.length ? waiting.some((p) => p.estimated) : !!at?.estimated,
    every: term.every, unit: term.unit, howOften: oftenText(term), waiting: waiting.length, waitingAmount: money(waiting.reduce((n, p) => n + p.amount, 0)),
    payMyself: b.manual !== undefined, changesEachTime: !!b.varies, lastDayOfMonth: (term.unit === "month" || term.unit === "year") && (term.day ?? dayOfMonth(term.start)) === 31,
    freeTrial: b.trial !== undefined && b.trial > today && !cancelled, perYear: money(aYear), cancelled,
    ...(at ? { next: at.date } : {}), ...(b.paidWith ? { paidWith: b.paidWith } : {}), ...(b.note ? { note: b.note } : {}),
    ...(b.cancelDays === undefined ? {} : { cancelDaysBefore: b.cancelDays }), ...(b.tell === undefined ? {} : { tellAhead: b.tell }), ...(ahead ? { toldAhead: ahead } : {}), ...(stop ? { cancelBy: stop } : {}), ...(b.ends ? { ends: b.ends } : {}),
    ...(left.length && left.length < LEFT_MAX ? { paymentsLeft: left.length } : {}),
    ...(before && present ? { was: { amount: money(before.amount), until: untilText(present.from, today) } } : {}),
    ...(after ? { becomes: { amount: money(after.amount), from: dateText(after.from, today) } } : {}),
    ...(cancelled ? { cancelledOn: off } : {}), ...(b.spend && b.manual === undefined ? { intoSpending: b.spend } : {}),
    ...(b.page && hasPrice(b, today) ? { pricePage: pageOut(b.page, costsOf(b, cash, today)) } : {}),
    ...(b.from ? { fromPage: { url: b.from, site: siteOf(b.from) } } : {}),
  };
}

/** "Next payment in 3 days, 27 Dec", or for one that comes once "Due in 3 days, 27 Dec". */
export const nextText = (b: Pick<BillOut, "waiting" | "when" | "howOften">): string => (b.waiting ? capital(b.when) : `${b.howOften === "once" ? "Due" : "Next payment"} ${b.when}`);

/** What a row of the list stands for: all that waits, else the next payment. */
export const rowAmount = (b: BillOut): number => (b.waiting ? b.waitingAmount : b.amount);

const PLACE: Record<When, number> = { "to-pay": 0, soon: 1, month: 2, later: 3, over: 4 };
export const byWhen = (a: BillOut, b: BillOut): number => PLACE[a.group] - PLACE[b.group] || compareDays(a.next, b.next) || compareDays(b.cancelledOn ?? b.ends, a.cancelledOn ?? a.ends) || a.name.localeCompare(b.name);

export interface Group { when: When; title: string; bills: BillOut[] }
/** The list in its groups, only those that hold something. What is over is left out. */
export function groups(bills: readonly BillOut[]): Group[] {
  const all: [When, string][] = [["to-pay", "To pay"], ["soon", "Next 7 days"], ["month", "Later this month"], ["later", "Next month and after"]];
  return all.map(([when, title]) => ({ when, title, bills: bills.filter((b) => b.group === when) })).filter((g) => g.bills.length);
}

/** Something to decide about while there is still time. */
export interface Decision { id: string; name: string; by: string; payment: string; amount: number; estimated: boolean; freeTrial: boolean; /** "by 2 Jan", "today". */ until: string; why: string }
export function decisions(bills: readonly Bill[], cash: Cash, today: string): Decision[] {
  return bills.flatMap((b) => {
    const at = cancelBy(b, today);
    if (!at || at.payment.date === b.kept || daysBetween(today, at.by) > DECIDE_DAYS) return [];
    const { date, amount, estimated } = at.payment, days = daysBetween(today, at.by), rhythm = termNow(b, date);
    return [{
      id: b.id, name: b.name, by: at.by, payment: date, amount: toDecimal(amount, cash), estimated, freeTrial: at.trial,
      until: days === 0 ? "today" : `by ${dateText(at.by, today)}`,
      why: at.trial ? `The free trial ends ${dateText(date, today)}, then it is paid ${oftenText(rhythm)}` : `Next payment ${dateText(date, today)}, ${oftenText(rhythm)}`,
    }];
  }).sort((a, b) => compareDays(a.by, b.by) || a.name.localeCompare(b.name));
}

/** A new price on a bill's page that waits for an answer. The amounts are the page's own, in `currency`. */
export interface PriceChange {
  id: string; name: string; was: number; amount: number; currency: string;
  /** How often it is paid there, which need not be how often the bill is. */
  every: number; unit: Unit;
  /** The old price is what the bill costs, so the new one can be taken as it is. */
  yours: boolean;
  /** What it makes in a year; below 0 when it is less. */
  aYear: number;
  /** The next payment, and the last day to cancel before it when that is known. */
  payment: string; by?: string;
  why: string;
}
export function priceChanges(bills: readonly Bill[], cash: Cash, today: string): PriceChange[] {
  return bills.flatMap((b) => {
    const change = b.page && hasPrice(b, today) ? pageOut(b.page, costsOf(b, cash, today)).change : undefined, mine = b.page?.mine, next = nextPayment(b, today);
    if (!change || !mine || !next) return [];
    const { since, ...prices } = change, stop = cancelBy(b, today), digits = 10 ** currencyOf(change.currency).digits, year = (n: number) => perYear(mine, Math.round(n * digits));
    return [{
      id: b.id, name: b.name, ...prices, every: mine.every, unit: mine.unit, aYear: (year(change.amount) - year(change.was)) / digits, payment: next.date, ...(stop ? { by: stop.by } : {}),
      why: `Seen on ${siteOf(b.page?.url ?? "")} ${dateText(since, today)}. ${stop ? `Last day to cancel ${dateText(stop.by, today)}` : `Next payment ${dateText(next.date, today)}`}`,
    }];
  }).sort((a, b) => compareDays(a.by ?? a.payment, b.by ?? b.payment) || a.name.localeCompare(b.name));
}

export interface Sum { amount: number; count: number; estimated: boolean }
export const sumOf = (payments: readonly Payment[], cash: Cash): Sum => ({ amount: toDecimal(payments.reduce((n, p) => n + p.amount, 0), cash), count: payments.length, estimated: payments.some((p) => p.estimated) });

/** What waits to be paid and what still comes before the month is over. */
export const stillToCome = (bills: readonly Bill[], cash: Cash, today: string): Sum =>
  sumOf(bills.flatMap((b) => [...toPay(b, today), ...paymentsIn(b, today, lastDayOf(monthOf(today))).filter((p) => !byHand(b, p.date) || (p.date > today && !b.log[p.date]?.paid))]), cash);

const running = (rows: readonly BillOut[]) => rows.filter((r) => r.group !== "over");
/** Sums of decimals, made exact again. */
export const add = (amounts: readonly number[], cash: Cash): number => Math.round(amounts.reduce((n, a) => n + a, 0) * 10 ** cash.scale) / 10 ** cash.scale;

export interface CostRow { name: string; amount: number; id?: string; estimated: boolean }
/** What each running bill costs in a year, largest first, and the same by kind. */
export function costs(rows: readonly BillOut[], cash: Cash): { bills: CostRow[]; kinds: CostRow[]; total: number; estimated: boolean } {
  const largest = (a: CostRow, b: CostRow) => b.amount - a.amount || a.name.localeCompare(b.name);
  const bills = running(rows).map((r) => ({ id: r.id, name: r.name, amount: r.perYear, estimated: r.changesEachTime })).sort(largest);
  const kinds = [...new Set(running(rows).map((r) => r.kind))].map((kind) => {
    const of = running(rows).filter((r) => r.kind === kind);
    return { name: kind, amount: add(of.map((r) => r.perYear), cash), estimated: of.some((r) => r.changesEachTime) };
  }).sort(largest);
  return { bills, kinds, total: add(bills.map((b) => b.amount), cash), estimated: bills.some((b) => b.estimated) };
}

export interface MonthBill { id: string; name: string; amount: number; estimated: boolean; times: number; /** The first payment in the month. */ date: string }
export interface MonthOut extends Sum { month: string; bills: MonthBill[] }
/** This month, whole, and the eleven after it. */
export function year(bills: readonly Bill[], cash: Cash, today: string): MonthOut[] {
  const first = monthOf(today), months = Array.from({ length: 12 }, (_, n) => addMonths(first, n));
  const all = bills.map((b) => ({ b, payments: paymentsIn(b, `${first}-01`, lastDayOf(months[11] ?? first)) }));
  return months.map((month) => {
    const here = all.map(({ b, payments }) => ({ b, payments: payments.filter((p) => monthOf(p.date) === month) })).filter((x) => x.payments.length);
    return {
      month, ...sumOf(here.flatMap((x) => x.payments), cash),
      bills: here.map(({ b, payments }) => ({ id: b.id, name: b.name, ...sumOf(payments, cash), times: payments.length, date: payments[0]?.date ?? "" }))
        .map(({ count: _same, ...m }) => m).sort((a, c) => compareDays(a.date, c.date) || c.amount - a.amount),
    };
  });
}

export interface PastPayment { date: string; amount: number; estimated: boolean; /** Absent when it is paid by itself. */ paid?: boolean; paidOn?: string; /** Written into Spending. */ inSpending?: true }
export interface BillPage {
  /** Newest first. */
  payments: PastPayment[]; more: number;
  /** Oldest first, only when it changed. */
  prices: { amount: number; from: string }[];
  /** Paid since 1 January, or since the bill has been in the app. */
  thisYear: Sum & { since: string };
}
const PAST_MAX = 60;
export function billPage(b: Bill, cash: Cash, today: string, inSpending: Record<string, number> = {}): BillPage {
  const first = b.terms[0]?.from ?? today, newYear = `${today.slice(0, 4)}-01-01`, since = first > newYear ? first : newYear;
  const early = Object.keys(b.log).filter((d) => d > today && b.log[d]?.paid).sort().pop() ?? today;
  const past = paymentsIn(b, first, early).filter((p) => p.date <= today || b.log[p.date]?.paid).reverse();
  const made = past.filter((p) => (byHand(b, p.date) ? (b.log[p.date]?.paid ?? "") >= newYear : p.date >= newYear && p.date < today));
  return {
    payments: past.slice(0, PAST_MAX).map((p) => { const paidOn = b.log[p.date]?.paid; return { date: p.date, amount: toDecimal(p.amount, cash), estimated: p.estimated, ...(byHand(b, p.date) ? { paid: !!paidOn } : {}), ...(paidOn ? { paidOn } : {}), ...(p.date in inSpending ? { inSpending: true as const } : {}) }; }),
    more: Math.max(0, past.length - PAST_MAX), thisYear: { ...sumOf(made, cash), since },
    prices: prices(b).length > 1 ? prices(b).map((p) => ({ amount: toDecimal(p.amount, cash), from: p.from })) : [],
  };
}

/** The month that costs the most of `months` and the bill that makes it so: the largest of those that do not come every month. Null when all cost about the same. */
export function dearest(months: readonly MonthOut[]): { month: MonthOut; because?: string } | null {
  const most = [...months].sort((a, b) => b.amount - a.amount)[0], usual = months.map((m) => m.amount).sort((a, b) => a - b)[Math.floor(months.length / 2)] ?? 0;
  if (!most?.amount || most.amount < usual * 1.05) return null;
  const often = (id: string) => months.filter((m) => m.bills.some((b) => b.id === id)).length;
  const because = most.bills.filter((b) => often(b.id) <= months.length / 2).sort((a, b) => b.amount - a.amount)[0]?.name;
  return { month: most, ...(because ? { because } : {}) };
}

/** Writes an amount; "about" stands before an estimate. */
export type Say = (amount: number, estimated?: boolean) => string;
const times = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;
export const paymentsWord = (n: number): string => times(n, "payment");
export const billsWord = (n: number): string => times(n, "bill");

/** A twelfth, without decimals once they say nothing. */
const monthly = (year: number, cash: Cash): number => (year >= 1200 ? Math.round(year / 12) : Math.round((year * 10 ** cash.scale) / 12) / 10 ** cash.scale);
/** "On average about ₹4,620 a month, ₹55,440 a year" */
export const averageText = (o: Pick<Overview, "perMonth" | "perYear" | "estimated">, say: Say): string => `On average ${say(o.perMonth, o.estimated)} a month, ${say(o.perYear)} a year`;

export interface Overview { today: string; toCome: Sum; perMonth: number; perYear: number; estimated: boolean; decisions: Decision[]; priceChanges: PriceChange[]; bills: BillOut[]; currency: CurrencyOut }
export function overview(bills: readonly Bill[], cash: Cash, decided: boolean, today: string): Overview {
  const rows = bills.map((b) => billOut(b, cash, today)).sort(byWhen), { total, estimated } = costs(rows, cash);
  return { today, toCome: stillToCome(bills, cash, today), perYear: total, perMonth: monthly(total, cash), estimated, decisions: decisions(bills, cash, today), priceChanges: priceChanges(bills, cash, today), bills: rows, currency: currencyOut(cash, decided) };
}

/** "₹3,240 still to come in December", for the header, the widget and the text. */
export function toComeText(o: Pick<Overview, "today" | "toCome">, say: Say): string {
  const month = monthName(monthOf(o.today), o.today);
  return o.toCome.count ? `${capital(say(o.toCome.amount, o.toCome.estimated))} still to come in ${month}` : `Nothing more to pay in ${month}`;
}

/** How near a last day to cancel or the end of a free trial is when the morning reminder says so. */
const REMIND_DAYS = 3;
/** The morning reminder. It can be seen by others, so it names no bill and no amount. `team`: the ones of a team that wait for this person. `coming`: payments to be told ahead, each once. */
export function reminderText(o: Pick<Overview, "today" | "bills" | "decisions" | "priceChanges">, team: readonly { id: string; by: string }[] = [], questions = 0, coming: readonly Coming[] = []): string | null {
  const near = (day: string) => daysBetween(o.today, day) <= REMIND_DAYS, pay = o.bills.filter((b) => b.group === "to-pay").length;
  const trials = o.decisions.filter((d) => d.freeTrial && (near(d.by) || near(d.payment))).length, last = o.decisions.filter((d) => !d.freeTrial && near(d.by));
  // A bill with a new price that has to be decided on anyway is said once.
  const prices = o.priceChanges.filter((c) => !o.decisions.some((d) => d.id === c.id && near(d.by)) && near(c.by ?? c.payment)).length;
  // A bill of my own that I share is said once.
  const shared = team.filter((t) => t.by >= o.today && near(t.by) && !last.some((d) => d.id === t.id)).length;
  // What this morning says of the same payment already is not said twice. A last day to cancel can be about the one after it.
  const ahead = coming.filter(({ id, date }) => !o.decisions.some((d) => d.id === id && d.payment === date && (near(d.by) || (d.freeTrial && near(d.payment))))
    && !o.priceChanges.some((c) => c.id === id && c.payment === date && near(c.by ?? c.payment))).length;
  const said = [pay && `${billsWord(pay)} to pay`, trials && (trials === 1 ? "1 free trial ends soon" : `${trials} free trials end soon`), last.length > 0 && `${pay ? last.length : billsWord(last.length)} to keep or cancel soon`,
    prices && `${times(prices, "new price")} to look at`, ahead && `${paymentsWord(ahead)} coming up`,
    shared && `${times(shared, "team subscription")} to keep or cancel soon`, questions && `${times(questions, "question")} from your team`].filter(Boolean);
  return said.length ? andWords(said as string[]) : null;
}
/** "a", "a and b", "a, b and c" */
const andWords = (words: readonly string[]): string => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`);

/** The whole list as plain text, for a message or a note. */
export function asText(o: Overview, say: Say): string {
  const row = (b: BillOut) => `${b.name}: ${say(rowAmount(b), b.estimated)}, ${b.when}, ${b.howOften}`;
  return [
    `Bills on ${fullDate(o.today)}`, `${toComeText(o, say)}. ${averageText(o, say)}.`,
    ...groups(o.bills).map((g) => [g.title, ...g.bills.map(row)].join("\n")),
  ].join("\n\n");
}
