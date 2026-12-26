// A quote as it is kept, how a stored one is read back, and where it stands. A quote is a price somebody may say yes to: nothing on it is
// owed, so it is a record of its own and never among the invoices. What is written on both (client, lines, taxes, sums) is worked out by the
// same modules: `asInvoice` hands them a quote in the shape they know. Pure.
import { isCurrency } from "@mini/types/currencies";
import { type Around, type Content, textOf, withContent } from "./content";
import { daysBetween, isDay, shortDay } from "./days";
import { type Invoice, isObj, type Link, listOf, type Party, readInvoice, readRows, type Row, rowOf, TEXT_MAX } from "./invoice";
import type { Details } from "./invoice";
import type { Discount, Line, Tax } from "./sums";
import { joined, type Writer } from "./words";

export const HOLD_DAYS = 30;
export const REASON_MAX = 200;
/** A quote that holds this many days or fewer is about to expire. */
export const SOON = 7;

export type Answer = "accepted" | "declined";
export interface Quote {
  v: 1;
  id: string;
  number: string;
  client: Party;
  currency: string;
  lines: Line[];
  discount?: Discount;
  taxes: Tax[];
  inclusive: boolean;
  date: string;
  /** The last day the price holds. */
  until: string;
  /** A sentence above the lines. */
  opening: string;
  terms: string;
  note: string;
  /** How to pay stands on it: only when the person wants that. */
  pay: boolean;
  /** The day the person said it went out. From then on `from` is what was on it. */
  sent?: string;
  from?: Details;
  /** It was printed or copied, so its number may be known outside. */
  out?: true;
  answer?: { is: Answer; on: string; why?: string };
  /** The invoice that was made from it. That one may be deleted since: `invoiceFrom` looks. */
  became?: Link;
  /** A corrected one took its place. */
  over?: { on: string; by: Link };
  corrects?: Link;
  /** Goes up with every change, as that of an invoice. */
  rev: number;
}

/** What the list and the sums need of a quote, kept in one record for each year. */
export interface QuoteRow {
  id: string; number: string; client: string; currency: string; date: string; until: string;
  beforeTax: number; taxes: Row["taxes"]; total: number;
  sent?: string; answer?: Quote["answer"]; became?: Link; over?: Quote["over"];
}

/** `expired` is never stored: it is what a sent quote is from the day after its last one, until there is an answer. */
export type QuoteState = "draft" | "sent" | "accepted" | "declined" | "expired" | "replaced";
export const QUOTE_STATES: readonly QuoteState[] = ["draft", "sent", "accepted", "declined", "expired", "replaced"];

export function quoteState(q: Pick<QuoteRow, "sent" | "answer" | "until" | "over">, today: string): QuoteState {
  if (q.over) return "replaced";
  if (q.answer) return q.answer.is;
  if (!q.sent) return "draft";
  return q.until < today ? "expired" : "sent";
}

/** The quote in the shape that the form's checks, the sums and the paper read. */
export const asInvoice = (q: Quote): Invoice => ({
  v: 1, id: q.id, number: q.number, client: q.client, currency: q.currency, lines: q.lines, ...(q.discount ? { discount: q.discount } : {}), taxes: q.taxes, inclusive: q.inclusive, date: q.date, due: q.until, note: q.note, payments: [], rev: q.rev,
  ...(q.sent ? { sent: q.sent } : {}), ...(q.from ? { from: q.from } : {}), ...(q.corrects ? { corrects: q.corrects } : {}),
});

export function quoteRowOf(q: Quote): QuoteRow {
  const { beforeTax, taxes, total } = rowOf(asInvoice(q));
  return {
    id: q.id, number: q.number, client: q.client.name, currency: q.currency, date: q.date, until: q.until, beforeTax, taxes, total,
    ...(q.sent ? { sent: q.sent } : {}), ...(q.answer ? { answer: q.answer } : {}), ...(q.became ? { became: q.became } : {}), ...(q.over ? { over: q.over } : {}),
  };
}

/** The invoice a quote became, as it is called now. A corrected copy that took its place counts as it; one that was deleted is none. */
export function invoiceFrom(q: Pick<QuoteRow, "id" | "became">, invoices: readonly Pick<Row, "id" | "number" | "quote" | "over">[]): Link | null {
  const mine = invoices.filter((r) => r.quote === q.id || r.id === q.became?.id), it = mine.find((r) => r.id === q.became?.id && !r.over) ?? mine.find((r) => !r.over) ?? mine[0];
  return it ? { id: it.id, number: it.number } : null;
}

// ------------------------------------------------------------------ in order, and added up

const RANK: Record<QuoteState, number> = { sent: 0, accepted: 1, draft: 2, expired: 3, declined: 4, replaced: 4 };
const byName = (a: QuoteRow, b: QuoteRow): number => a.number.localeCompare(b.number, undefined, { numeric: true });
/** What waits first, the one that expires soonest on top; then what was accepted and has no invoice yet, drafts, what expired, and the rest, newest first. */
export const byAnswer = (today: string, invoiced: (q: QuoteRow) => boolean) => (a: QuoteRow, b: QuoteRow): number => {
  const sa = quoteState(a, today), sb = quoteState(b, today), rank = (q: QuoteRow, s: QuoteState): number => (s === "accepted" && invoiced(q) ? RANK.declined : RANK[s]);
  return rank(a, sa) - rank(b, sb) || (sa === "sent" ? a.until.localeCompare(b.until) || byName(a, b) : b.date.localeCompare(a.date) || byName(b, a));
};

export interface QuotesWaiting { currency: string; total: number; count: number }
/** What waits for an answer, for each currency by itself. An expired quote waits for nothing. */
export function quotesWaiting(rows: readonly QuoteRow[], today: string): QuotesWaiting[] {
  const all = new Map<string, QuotesWaiting>();
  for (const q of rows) {
    if (quoteState(q, today) !== "sent") continue;
    const w = all.get(q.currency) ?? { currency: q.currency, total: 0, count: 0 };
    w.total += q.total; w.count++;
    all.set(q.currency, w);
  }
  return [...all.values()].sort((a, b) => b.count - a.count || a.currency.localeCompare(b.currency));
}

// ------------------------------------------------------------------ in words

export const quotesWord = (n: number): string => `${n} quote${n === 1 ? "" : "s"}`;
/** "₹84,000 in 3 quotes waiting for an answer" */
export const quotesWaitingText = (all: readonly QuotesWaiting[], w: Writer): string =>
  (all.length ? `${joined(all.map((x) => `${w.say(x.total, x.currency)} in ${quotesWord(x.count)}`))} waiting for an answer` : "No quote is waiting for an answer");

const daysWord = (n: number): string => `${n} day${n === 1 ? "" : "s"}`;
/** How many days after its last one a quote was accepted, or 0. */
export const lateBy = (q: Pick<QuoteRow, "answer" | "until">): number => (q.answer?.is === "accepted" ? Math.max(0, daysBetween(q.until, q.answer.on)) : 0);

/** "Draft", "Holds until 19 Jan", "Last day today", "Expired 3 days ago", "Accepted 7 Jan, 4 days late", "Declined 7 Jan" */
export function quoteStands(q: Pick<QuoteRow, "sent" | "answer" | "until" | "over">, today: string): string {
  const s = quoteState(q, today), left = daysBetween(today, q.until);
  if (s === "draft") return "Draft";
  if (s === "replaced") return `Replaced by ${q.over?.by.number}`;
  if (s === "sent") return left === 0 ? "Last day today" : left === 1 ? "Holds until tomorrow" : `Holds until ${shortDay(q.until, today)}`;
  if (s === "expired") return left === -1 ? "Expired yesterday" : left > -14 ? `Expired ${-left} days ago` : `Expired ${shortDay(q.until, today)}`;
  const on = shortDay(q.answer?.on ?? today, today), late = lateBy(q);
  return s === "declined" ? `Declined ${on}` : `Accepted ${on}${late ? `, ${daysWord(late)} late` : ""}`;
}

/** Of those that wait, how many expire within a week. */
export const expiringSoon = (rows: readonly QuoteRow[], today: string): number => rows.filter((q) => quoteState(q, today) === "sent" && daysBetween(today, q.until) <= SOON).length;
/** What asks for something to be done: "1 expires within a week, 2 accepted without an invoice". */
export const quotesNote = (soon: number, toInvoice: number): string =>
  [soon ? `${soon} expire${soon === 1 ? "s" : ""} within a week` : "", toInvoice ? `${toInvoice} accepted without an invoice` : ""].filter(Boolean).join(", ");

// ------------------------------------------------------------------ what is given for one

export type QuoteContent = Omit<Content, "due"> & { until?: string; opening?: string; terms?: string; showHowToPay?: boolean };

/** The quote with what was given put on it, by the same checks as an invoice. What is not given stays as it is. */
export function withQuote(was: Quote, input: QuoteContent, around: Omit<Around, "word">): Quote {
  const { until, opening, terms, showHowToPay, ...rest } = input;
  const { due, client, currency, lines, discount, taxes, inclusive, date, note, number } = withContent(asInvoice(was), { ...rest, ...(until === undefined ? {} : { due: until }) }, { ...around, word: "quote" });
  const { discount: _discount, ...kept } = was;
  return {
    ...kept, number, client, currency, lines, ...(discount ? { discount } : {}), taxes, inclusive, date, until: due, note,
    opening: opening === undefined ? was.opening : textOf(opening, "The opening line", TEXT_MAX, true), terms: terms === undefined ? was.terms : textOf(terms, "The terms", TEXT_MAX, true), pay: showHowToPay === undefined ? was.pay : showHowToPay === true,
  };
}

// ------------------------------------------------------------------ reading what is stored

const text = (v: unknown): string => (typeof v === "string" ? v : "");
const linkOf = (v: unknown): Link | undefined => (isObj(v) && text(v.id) ? { id: text(v.id), number: text(v.number) } : undefined);
function marksOf(v: Record<string, unknown>): Pick<QuoteRow, "sent" | "answer" | "became" | "over"> {
  const a = v.answer, o = v.over, by = isObj(o) ? linkOf(o.by) : undefined, became = linkOf(v.became);
  return {
    ...(isDay(v.sent) ? { sent: v.sent } : {}), ...(became ? { became } : {}), ...(isObj(o) && isDay(o.on) && by ? { over: { on: o.on, by } } : {}),
    ...(isObj(a) && (a.is === "accepted" || a.is === "declined") && isDay(a.on) ? { answer: { is: a.is, on: a.on, ...(text(a.why) ? { why: text(a.why) } : {}) } } : {}),
  };
}

/** A stored quote, or null for something that is none. */
export function readQuote(v: unknown): Quote | null {
  const inv = isObj(v) ? readInvoice({ ...v, due: v.until }) : null;
  if (!inv || !isObj(v)) return null;
  const { due, payments: _payments, sent: _sent, over: _over, quote: _quote, ...rest } = inv;
  return { ...rest, until: daysBetween(inv.date, due) < 0 ? inv.date : due, opening: text(v.opening), terms: text(v.terms), pay: v.pay === true, ...marksOf(v) };
}

export const readQuoteRows = (v: unknown): QuoteRow[] => listOf(isObj(v) ? v.rows : undefined).flatMap((r) => {
  if (!isCurrency(r.currency)) return [];
  const [row] = readRows({ rows: [{ ...r, due: r.until, payments: [] }] });
  if (!row) return [];
  const { due, payments: _payments, sent: _sent, over: _over, quote: _quote, ...rest } = row;
  return [{ ...rest, until: due, ...marksOf(r) }];
});
