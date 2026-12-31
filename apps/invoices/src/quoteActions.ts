// The actions of quotes. They follow the rules of the ones for invoices (worker.ts, which hands over what both use), and one of their own:
// an accepted or sent quote becomes an invoice once, in one write with it.
import type { WorkerCtx } from "@mini/sdk/worker";
import type { InvoiceOut } from "./answers";
import { invoiceOut } from "./answers";
import { type Around, dayFrom, needsBeforeSending, textOf, withContent } from "./content";
import { dayOf, daysBetween, shortDay } from "./days";
import { type Client, type Invoice, type Link, matcher, type Party, type Row } from "./invoice";
import { toDecimal } from "./money";
import { numberKey, upcoming } from "./numbers";
import { type Answer, asInvoice, byAnswer, expiringSoon, HOLD_DAYS, invoiceFrom, lateBy, type Quote, QUOTE_STATES, type QuoteContent, type QuoteRow, quoteRowOf, type QuoteState, quoteState, quotesWaiting, REASON_MAX, withQuote } from "./quote";
import { type QuoteOut, quoteOut, type QuoteRowOut, quoteRowOut } from "./quoteAnswers";
import { quote, Quotes, readQuotes } from "./quoteStore";
import { change, type Draft, read, refuse } from "./store";
import type { Did, Undo, Which } from "./worker";

export interface QuoteChanged extends Did { quote: QuoteOut }
export type QuoteAdded = Omit<QuoteChanged, "undo"> & { undo: Undo | null; already?: true };
export type QuoteInvoiced = QuoteAdded & { invoice: InvoiceOut };
export type QuoteStatus = "sent" | Answer | "draft";
export interface QuoteListOut { today: string; waiting: { currency: string; total: number; count: number }[]; /** Of those that wait, how many expire within a week. */ expiringSoon: number; /** Accepted, and no invoice was made from them. */ toInvoice: number; quotes: QuoteRowOut[]; /** How many there are in each state, among those the words find. */ states: { state: QuoteState; count: number }[]; count: number; more: number }
export interface QuoteSetup { count: number; nextNumber: string; holdDays: number; terms: string; showHowToPay: boolean }

export type QuoteActions = {
  "invoices.quote.create.v1": { input: QuoteContent; output: QuoteAdded };
  "invoices.quote.list.v1": { input: { query?: string; state?: QuoteState; limit?: number }; output: QuoteListOut };
  "invoices.quote.get.v1": { input: Which; output: QuoteOut };
  "invoices.quote.update.v1": { input: Which & { set: QuoteContent; changeSent?: boolean }; output: QuoteChanged };
  "invoices.quote.status.v1": { input: Which & { status: QuoteStatus; date?: string; reason?: string }; output: QuoteChanged };
  "invoices.quote.invoice.v1": { input: Which; output: QuoteInvoiced };
  "invoices.quote.copy.v1": { input: Which & { corrected?: boolean }; output: QuoteChanged };
  "invoices.quote.delete.v1": { input: Which; output: Did };
};

/** What worker.ts lends: how both kinds of paper are found, numbered, kept and taken back. */
export interface Shared {
  pick: (rows: readonly { id: string; number: string; client: string }[], which: Which | undefined, word: "invoice" | "quote") => string;
  newId: (kind: string) => string;
  assists: (ctx: WorkerCtx) => boolean;
  undoing: (token: string, title: string) => Undo;
  keepClient: (d: Draft, of: Pick<Invoice, "client" | "currency" | "taxes" | "inclusive">, was?: Party) => void;
  blank: (d: Draft, now: string) => Invoice;
  around: (d: Draft, id: string) => Around;
  count: (d: Draft, inv: Invoice) => void;
}

const LIST_LIMIT = 50, LIST_MAX = 2000;
const STATUSES: readonly QuoteStatus[] = ["sent", "accepted", "declined", "draft"];
const today = (): string => dayOf(new Date());
const forWhom = (q: Quote): string => (q.client.name ? ` for ${q.client.name}` : "");
const whichOf = ({ id, number }: Which): Which => ({ ...(id === undefined ? {} : { id }), ...(number === undefined ? {} : { number }) });
const gone = (): Error => refuse("That quote is not here any more.", "not_found");

/** What a new quote starts with. A number with a year in it moves on with the year, as those of invoices do. */
export const quoteSetup = ({ book, rows }: { book: Quotes["book"]; rows: readonly QuoteRow[] }, now: string, currency: string): QuoteSetup =>
  ({ count: rows.length, nextNumber: upcoming(book.next, now, currency, new Set([...rows.map((q) => numberKey(q.number)), ...book.gone])), holdDays: book.days, terms: book.terms, showHowToPay: book.pay });
/** For the details, which are read before anything is shown: quotes that cannot be read are told about in their own place, and the invoices still open. */
export const setupOfQuotes = async (ctx: WorkerCtx, now: string, currency: string | Promise<string>): Promise<QuoteSetup> =>
  Promise.all([readQuotes(ctx), currency]).then(([q, code]) => quoteSetup(q, now, code), () => ({ count: 0, nextNumber: "Q-0001", holdDays: HOLD_DAYS, terms: "", showHowToPay: false }));

/** Notes that a draft was printed or copied, so its number is not given again. */
export async function quoteHanded(ctx: WorkerCtx, id: string): Promise<{ ok: boolean }> {
  const q = await quote(ctx, id);
  if (!q) throw gone();
  if (!q.sent && !q.out) await change(ctx, today(), async (d) => { const all = await Quotes.open(ctx, d), it = await all.get(id); if (it) { all.note({ ...it, out: true }); all.write(); } });
  return { ok: true };
}
export const isQuoteId = (id: unknown): id is string => typeof id === "string" && id.startsWith("q_");

export function quoteActions({ pick, newId, assists, undoing, keepClient, blank, around, count }: Shared) {
  /** `back`: what taking it back does, on the button of the launcher. */
  interface Said { q: Quote; message: string; detail?: string; back: string }

  /** Runs a change of quotes and answers with the quote as it is now. */
  async function onOne(ctx: WorkerCtx, which: Which | undefined, work: (d: Draft, all: Quotes, q: Quote, live: Link | null, now: string) => Promise<Said> | Said): Promise<QuoteChanged> {
    const now = today();
    return change(ctx, now, async (d) => {
      const all = await Quotes.open(ctx, d), was = await all.get(pick(all.rows(), which, "quote"));
      if (!was) throw gone();
      const { q, message, detail, back } = await work(d, all, was, invoiceFrom(was, d.rows()), now), undo = undoing(d.remember({ quotes: all.back() }), back);
      all.write();
      return { quote: quoteOut(q, d.book.details, d.rows(), now), message, ...(detail ? { detail } : {}), undo };
    });
  }
  const fresh = (d: Draft, all: Quotes, now: string): Quote => ({
    v: 1, id: newId("q"), number: all.upcoming(), client: { name: "", address: "", taxNumber: "" }, currency: d.book.currency, lines: [], taxes: d.book.taxes, inclusive: d.book.inclusive,
    date: now, until: now, opening: "", terms: all.book.terms, note: "", pay: all.book.pay, rev: 0,
  });
  const beside = (d: Draft, all: Quotes, id: string): { clients: readonly Client[]; dueDays: number; used: Set<string> } => ({ clients: d.clients, dueDays: all.book.days, used: all.used(id) });
  const plain = (q: Quote): string => JSON.stringify({ ...quoteRowOf(q), id: "", number: "", lines: q.lines, address: q.client.address, tax: q.client.taxNumber, opening: q.opening, terms: q.terms, note: q.note, pay: q.pay, inclusive: q.inclusive });
  /** The same draft, when an assistant makes it again. */
  async function draftAs(all: Quotes, q: Quote): Promise<Quote | undefined> {
    for (const r of all.rows()) if (r.client === q.client.name && r.date === q.date && !r.sent && !r.over) { const there = await all.get(r.id); if (there && !there.corrects && plain(there) === plain(q)) return there; }
    return undefined;
  }
  /** The one a corrected copy takes the place of as it goes out. */
  async function replace(d: Draft, all: Quotes, q: Quote, on: string): Promise<string> {
    const old = q.corrects && !q.sent ? await all.get(q.corrects.id) : null;
    if (!old || old.over) return "";
    const live = invoiceFrom(old, d.rows());
    if (live) throw refuse(`${old.number} became invoice ${live.number}, so nothing takes its place. Delete that invoice first.`, "conflict");
    all.put({ ...old, over: { on, by: { id: q.id, number: q.number } } });
    return `${old.number} no longer counts.`;
  }
  async function unreplace(all: Quotes, by: Quote): Promise<void> {
    const old = by.corrects && await all.get(by.corrects.id);
    if (old?.over?.by.id === by.id) { const { over: _over, ...rest } = old; all.put(rest); }
  }
  const settled = (q: Quote, live: Link | null): void => {
    if (q.over) throw refuse(`${q.number} was replaced by ${q.over.by.number}, so it stays as it is.`, "conflict");
    if (live) throw refuse(`${q.number} became invoice ${live.number}, so it stays as it is. Copy it for a new quote, or delete that invoice first.`, "conflict");
  };

  return {
    async "invoices.quote.create.v1"(input: QuoteContent, ctx: WorkerCtx): Promise<QuoteAdded> {
      const now = today();
      return change<QuoteAdded>(ctx, now, async (d) => {
        const all = await Quotes.open(ctx, d), content: QuoteContent = { date: now, ...input }, start = fresh(d, all, now), made = withQuote(start, content, beside(d, all, start.id));
        const there = assists(ctx) && content.number === undefined ? await draftAs(all, made) : undefined;
        if (there) return { quote: quoteOut(there, d.book.details, d.rows(), now), message: `${there.number}${forWhom(there)} is there already, as a draft.`, already: true, undo: null };
        const q = all.put(made);
        keepClient(d, q);
        all.count(q);
        // What the person wrote is there next time. What an assistant wrote is about this one.
        if (!assists(ctx)) {
          if (content.until !== undefined) all.book.days = Math.min(365, daysBetween(q.date, q.until));
          if (content.terms !== undefined) all.book.terms = q.terms;
          if (content.showHowToPay !== undefined) all.book.pay = q.pay;
        }
        const undo = undoing(d.remember({ quotes: all.back() }), `Take back ${q.number}`);
        all.write();
        return { quote: quoteOut(q, d.book.details, d.rows(), now), message: `Saved ${q.number}${forWhom(q)} as a draft.`, undo };
      });
    },

    async "invoices.quote.list.v1"(input: { query?: string; state?: QuoteState; limit?: number }, ctx: WorkerCtx): Promise<QuoteListOut> {
      const now = today(), [{ rows }, { rows: invoices }] = await Promise.all([readQuotes(ctx), read(ctx, now)]), { query, state, limit } = input ?? {};
      if (state !== undefined && !QUOTE_STATES.includes(state)) throw refuse(`state must be one of ${QUOTE_STATES.join(", ")}.`);
      const fits = matcher(typeof query === "string" ? query.slice(0, 200) : ""), named = rows.filter(fits), stand = (q: QuoteRow): QuoteState => quoteState(q, now);
      const invoiced = (q: QuoteRow): boolean => !!q.became && !!invoiceFrom(q, invoices), found = named.filter((q) => state === undefined || stand(q) === state).sort(byAnswer(now, invoiced));
      const shown = found.slice(0, typeof limit === "number" && limit >= 1 ? Math.min(LIST_MAX, Math.floor(limit)) : LIST_LIMIT);
      return {
        today: now, waiting: quotesWaiting(rows, now).map((w) => ({ ...w, total: toDecimal(w.total, w.currency) })), expiringSoon: expiringSoon(rows, now), toInvoice: rows.filter((q) => stand(q) === "accepted" && !invoiced(q)).length, quotes: shown.map((q) => quoteRowOut(q, q.became ? invoices : [], now)),
        states: QUOTE_STATES.map((s) => ({ state: s, count: named.filter((q) => stand(q) === s).length })).filter((s) => s.count), count: found.length, more: found.length - shown.length,
      };
    },

    async "invoices.quote.get.v1"(input: Which, ctx: WorkerCtx): Promise<QuoteOut> {
      const now = today(), [{ rows }, { book, rows: invoices }] = await Promise.all([readQuotes(ctx), read(ctx, now)]), q = await quote(ctx, pick(rows, input, "quote"));
      if (!q) throw gone();
      return quoteOut(q, book.details, invoices, now);
    },

    async "invoices.quote.update.v1"(input: Which & { set: QuoteContent; changeSent?: boolean }, ctx: WorkerCtx): Promise<QuoteChanged> {
      if (typeof input?.set !== "object" || input.set === null) throw refuse("set must hold what to change, like {\"until\": \"2026-12-31\"}.");
      return onOne(ctx, whichOf(input), (d, all, was, live) => {
        settled(was, live);
        if (was.sent && input.changeSent !== true) throw refuse(`${was.number} was sent, so the client has it as it is. Make a corrected copy, or ask the person first and then give changeSent.`, "conflict");
        const next = withQuote(was, input.set, beside(d, all, was.id)), missing = was.sent ? needsBeforeSending(next, "quote") : null;
        if (missing) throw refuse(missing);
        const renamed = numberKey(next.number) !== numberKey(was.number);
        if (renamed && (was.sent || was.out)) all.book.gone = [...all.book.gone, numberKey(was.number)];
        const q = all.put(next);
        keepClient(d, q, was.client);
        if (renamed) all.count(q);
        return { q, message: `Saved ${q.number}${forWhom(q)}.`, ...(renamed ? { detail: `Its number was ${was.number}.` } : {}), back: `Put ${was.number} back as it was` };
      });
    },

    async "invoices.quote.status.v1"(input: Which & { status: QuoteStatus; date?: string; reason?: string }, ctx: WorkerCtx): Promise<QuoteChanged> {
      const status = input?.status;
      if (!STATUSES.includes(status)) throw refuse(`status must be one of ${STATUSES.join(", ")}.`);
      return onOne(ctx, whichOf(input), async (d, all, was, live, now) => {
        settled(was, live);
        const { sent: _sent, from: _from, answer: _answer, ...bare } = was, { answer: _said, ...unanswered } = was;
        if (status === "draft") {
          if (!was.sent) throw refuse(`${was.number} is a draft already.`, "conflict");
          const q = all.put({ ...bare, out: true });
          await unreplace(all, q);
          return { q, message: `${q.number} is a draft again.`, back: `Put ${q.number} back as it was` };
        }
        const missing = needsBeforeSending(was, "quote"), day = input.date === undefined ? now : dayFrom(input.date, "date"), given = input.date !== undefined;
        if (missing) throw refuse(missing);
        if (day > now) throw refuse("Choose today or an earlier day.");
        if (status === "sent") {
          if (was.sent && !was.answer && (!given || day === was.sent)) throw refuse(`${was.number} was marked as sent on ${shortDay(was.sent, now)} already.`, "conflict");
          if (was.answer && !given) return { q: all.put(unanswered), message: `${was.number} has no answer now.`, back: `Mark ${was.number} as ${was.answer.is} again` };
          const replaced = await replace(d, all, was, day), q = all.put({ ...unanswered, sent: day, from: was.from ?? d.book.details });
          return { q, message: `Marked ${q.number} as sent.`, detail: replaced || (q.until < now ? `It held until ${shortDay(q.until, now)}, so it has expired. Mini sent nothing itself.` : `It holds until ${shortDay(q.until, now)}. Mini sent nothing itself.`), back: was.sent ? `Put ${q.number} back as it was` : `Make ${q.number} a draft again` };
        }
        const same = was.answer?.is === status;
        if (same && !given && input.reason === undefined) throw refuse(`${was.number} was marked as ${status} on ${shortDay(was.answer?.on ?? now, now)} already.`, "conflict");
        const on = same && !given ? was.answer?.on ?? now : day, sent = was.sent ?? (daysBetween(was.date, on) < 0 ? on : was.date);
        if (on < sent) throw refuse(`It was sent on ${shortDay(sent, now)}. Choose that day or a later one.`);
        const why = input.reason === undefined ? (same ? was.answer?.why ?? "" : "") : textOf(input.reason, "The reason", REASON_MAX), replaced = await replace(d, all, was, on);
        const q = all.put({ ...was, sent, from: was.from ?? d.book.details, answer: { is: status, on, ...(why ? { why } : {}) } }), late = lateBy(quoteRowOf(q));
        const detail = [replaced, late ? `It held until ${shortDay(q.until, now)}, so this came ${late} day${late === 1 ? "" : "s"} late.` : ""].filter(Boolean).join(" ");
        return { q, message: `Marked ${q.number} as ${status}.`, ...(detail ? { detail } : {}), back: was.answer ? `Put ${q.number} back as it was` : `Take the answer off ${q.number}` };
      });
    },

    async "invoices.quote.invoice.v1"(input: Which, ctx: WorkerCtx): Promise<QuoteInvoiced> {
      const now = today();
      return change<QuoteInvoiced>(ctx, now, async (d) => {
        const all = await Quotes.open(ctx, d), was = await all.get(pick(all.rows(), input, "quote"));
        if (!was) throw gone();
        const live = invoiceFrom(was, d.rows()), there = live && await d.get(live.id), { details } = d.book;
        // Pressed twice, or asked for again: the one that is there, and no second one.
        if (there) return { quote: quoteOut(was, details, d.rows(), now), invoice: invoiceOut(there, details, now), message: `${was.number} became invoice ${there.number} already${there.over ? ", which was cancelled. Copy that one for a new invoice" : ""}.`, already: true, undo: null };
        if (was.over) throw refuse(`${was.number} was replaced by ${was.over.by.number}. Make the invoice from that one.`, "conflict");
        if (!was.sent) throw refuse(`${was.number} is still a draft. Mark it as sent or accepted first.`, "conflict");
        if (was.answer?.is === "declined") throw refuse(`${was.number} was declined. If the client changed their mind, mark it as accepted first.`, "conflict");
        const start = blank(d, now), { due } = withContent(start, { date: now }, around(d, start.id)), { client, currency, lines, discount, taxes, inclusive, note } = asInvoice(was);
        const inv = d.put({ ...start, client, currency, lines, ...(discount ? { discount } : {}), taxes, inclusive, note, due, quote: { id: was.id, number: was.number } });
        count(d, inv);
        d.settleNext();
        // Whoever makes the invoice has the yes, so it no longer waits for one.
        const q = all.put({ ...was, answer: was.answer ?? { is: "accepted", on: now }, became: { id: inv.id, number: inv.number } }), undo = undoing(d.remember({ quotes: all.back() }), `Take ${inv.number} away again`);
        all.write();
        return {
          quote: quoteOut(q, details, d.rows(), now), invoice: invoiceOut(inv, details, now), message: `Made invoice ${inv.number} from ${q.number}.`,
          detail: `${was.answer ? "" : `${q.number} is marked as accepted. `}It is a draft, due ${shortDay(inv.due, now)}.`, undo,
        };
      });
    },

    async "invoices.quote.copy.v1"(input: Which & { corrected?: boolean }, ctx: WorkerCtx): Promise<QuoteChanged> {
      return onOne(ctx, whichOf(input ?? {}), (d, all, was, live, now) => {
        const corrected = input.corrected === true;
        if (corrected && !was.sent) throw refuse(`${was.number} is still a draft. Change it instead.`, "conflict");
        if (corrected) settled(was, live);
        const start = fresh(d, all, now), { client, currency, lines, discount, taxes, inclusive, opening, terms, note, pay } = was, { until } = withQuote(start, { date: now }, beside(d, all, start.id));
        const q = all.put({ ...start, client, currency, lines, ...(discount ? { discount } : {}), taxes, inclusive, opening, terms, note, pay, until, ...(corrected ? { corrects: { id: was.id, number: was.number } } : {}) });
        all.count(q);
        return { q, message: `Made ${q.number} from ${was.number}.`, detail: corrected ? `Once sent, it takes the place of ${was.number}.` : "It is a draft with today's date.", back: `Take back ${q.number}` };
      });
    },

    async "invoices.quote.delete.v1"(input: Which, ctx: WorkerCtx): Promise<Did> {
      const now = today();
      return change(ctx, now, async (d) => {
        const all = await Quotes.open(ctx, d), q = await all.get(pick(all.rows(), input, "quote"));
        if (!q) throw gone();
        const live = invoiceFrom(q, d.rows());
        await unreplace(all, q);
        const number = all.remove(q), undo = undoing(d.remember({ quotes: all.back() }), `Bring back ${q.number}`);
        all.write();
        return { message: `Deleted ${q.number}${forWhom(q)}.`, detail: live ? `Invoice ${live.number} stays. ${number}` : number, undo };
      });
    },
  };
}

/** What stands in the way of an invoice that would come back: the quote it was made from has become another one. */
export function clashes(was: Invoice, all: Quotes | null, invoices: readonly Row[]): string | null {
  const q = was.quote && !was.corrects ? all?.row(was.quote.id) : undefined;
  if (!q?.became || q.became.id === was.id || !invoices.some((r) => r.id === q.became?.id)) return null;
  return `${q.number} became invoice ${q.became.number} meanwhile. Delete that one first, then this can come back.`;
}
