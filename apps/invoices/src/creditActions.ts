// The actions of credit notes, and of what is given back to a client because of one. They follow the rules of the ones for invoices
// (worker.ts, which hands over what they share). A credit note is never a draft: it is there with its number once it is made, and nothing on
// its invoice changes while it is. Mini moves no money: giving some back is only noted.
import type { WorkerCtx } from "@mini/sdk/worker";
import { type InvoiceOut, invoiceOut, type RateOut } from "./answers";
import { amountFrom, dayFrom, quantityFrom, textOf } from "./content";
import { type CreditNote, creditedBy, creditSums, leftOfLines, REASON_MAX, takeBack } from "./credit";
import { type CreditOut, creditOut, type CreditRowOut, creditRowOut } from "./creditAnswers";
import { type CreditRow, creditNotes, creditRows, Credits, readCreditBook } from "./creditStore";
import { dayOf, shortDay, yearOf } from "./days";
import { backOf, dueOf, type Invoice, isOpen, leftOf, matcher, paidOf, type Payment, refundedOf, type Row, rowOf, stateOf } from "./invoice";
import { plainMoney, toDecimal } from "./money";
import { numberKey, upcoming } from "./numbers";
import { change, invoice, read, refuse } from "./store";
import type { Did, Undo, Which } from "./worker";

type Num = number | string;
/** `line`: 1 is the first on the invoice. Without a quantity all of it that is left. */
export interface CreditInput extends Which { lines?: { line: number; quantity?: Num }[]; reason?: string; date?: string }
export type CreditAdded = Omit<Did, "undo"> & { undo: Undo | null; already?: true; creditNote: CreditOut; invoice: InvoiceOut };
export interface CreditLook {
  number: string; currency: string;
  /** What the next credit note is called. */
  nextNumber: string;
  /** Every line of the invoice: how much was on it, how much of that can still be taken back, and what is taken back here. */
  lines: { line: number; what: string; quantity: number; left: number; takes: number; amount: number }[];
  discount: number; taxes: (RateOut & { amount: number })[]; pricesIncludeTax: boolean; total: number;
  /** After it: what the client still has to pay, and what is to be given back to them. */
  toPay: number; toGiveBack: number;
}
export interface RefundChanged extends Did { invoice: InvoiceOut }
export interface CreditSetup { count: number; nextNumber: string }

export type CreditActions = {
  "invoices.credit.v1": { input: CreditInput; output: CreditAdded };
  "invoices.credit.preview.v1": { input: Pick<CreditInput, "id" | "number" | "lines">; output: CreditLook };
  "invoices.credit.list.v1": { input: { query?: string; year?: number; limit?: number }; output: { creditNotes: CreditRowOut[]; count: number; more: number } };
  "invoices.credit.get.v1": { input: Which; output: CreditOut };
  "invoices.credit.delete.v1": { input: Which; output: Did & { invoice: InvoiceOut } };
  "invoices.refunded.v1": { input: Which & { amount?: Num; date?: string }; output: RefundChanged };
  "invoices.refund.remove.v1": { input: Which & { refund: string }; output: RefundChanged };
};

/** What worker.ts lends. */
export interface Shared {
  pick: (rows: readonly Pick<Row, "id" | "number" | "client">[], which: Which | undefined, word?: "invoice" | "quote" | "credit note") => string;
  newId: (kind: string) => string;
  assists: (ctx: WorkerCtx) => boolean;
  undoing: (token: string, title: string) => Undo;
}

const LIST_LIMIT = 50, LIST_MAX = 2000;
const today = (): string => dayOf(new Date());
const whichOf = ({ id, number }: Which): Which => ({ ...(id === undefined ? {} : { id }), ...(number === undefined ? {} : { number }) });
const gone = (word: string): Error => refuse(`That ${word} is not here any more.`, "not_found");
const numbersOf = (inv: Pick<Invoice, "credits">): string => (inv.credits ?? []).map((c) => c.number).join(" and ");
/** Nothing else may be done to an invoice while a credit note takes something of it back: what stands on the one belongs to the other. */
export function uncredited(inv: Pick<Invoice, "number" | "credits">): void {
  if (inv.credits?.length) throw refuse(`${inv.number} has credit note${inv.credits.length > 1 ? "s" : ""} ${numbersOf(inv)}, so it stays as it is. Delete ${inv.credits.length > 1 ? "them" : "that"} first.`, "conflict");
}
/** What was given back can only stand while more was paid than is owed. */
const backWithout = (inv: Invoice): string => `${plainMoney(refundedOf({ refunded: inv.refunds }), inv.currency)} was given back on ${inv.number}. Remove that first.`;
export function stillGivenBack(next: Invoice, was: Invoice): void {
  const row = rowOf(next);
  if (row.refunded?.length && paidOf(row) - refundedOf(row) < dueOf(row)) throw refuse(backWithout(was), "conflict");
}

/** How much of each line is meant, in thousandths. */
function wantedFrom(inv: Invoice, rest: readonly number[], lines: unknown): number[] {
  if (lines === undefined || lines === null) return [...rest];
  if (!Array.isArray(lines)) throw refuse("lines must be a list, each with line and quantity.");
  const wanted = rest.map(() => 0), seen = new Set<number>();
  for (const l of lines as ({ line?: unknown; quantity?: unknown } | null)[]) {
    const n = l?.line;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > rest.length) throw refuse(`line must be the place of a line on ${inv.number}: a whole number from 1 to ${rest.length}.`);
    if (seen.has(n)) throw refuse(`Line ${n} stands there twice.`);
    seen.add(n);
    const left = rest[n - 1] ?? 0, quantity = l?.quantity === undefined || l.quantity === null ? left : quantityFrom(l.quantity, `Line ${n}, quantity`);
    if (quantity > left) throw refuse(left ? `Line ${n}: only ${left / 1000} can still be taken back.` : `Line ${n}: all of it is taken back already.`, left ? "invalid_input" : "conflict");
    wanted[n - 1] = quantity;
  }
  return wanted;
}
function mayCredit(inv: Invoice): void {
  if (!inv.sent) throw refuse(`${inv.number} is still a draft. Change it instead.`, "conflict");
  if (inv.over) throw refuse(`${inv.number} is ${inv.over.by ? `replaced by ${inv.over.by.number}` : "cancelled"}, so there is nothing to take back.`, "conflict");
}

/** For the details: nothing while there is no credit note, and nothing that keeps the rest from being shown. */
export async function setupOfCredits(ctx: WorkerCtx, rows: readonly Row[], now: string, currency: string): Promise<{ creditNotes?: CreditSetup }> {
  const all = creditRows(rows);
  if (!all.length) return {};
  return readCreditBook(ctx).then((book) => ({ creditNotes: { count: all.length, nextNumber: upcoming(book.next, now, currency, new Set([...all.map((c) => numberKey(c.number)), ...book.gone])) } }), () => ({}));
}

export const isCreditId = (id: unknown): id is string => typeof id === "string" && id.startsWith("n_");
/** Notes that one was printed or copied, so its number is not given again. */
export async function creditHanded(ctx: WorkerCtx, id: string): Promise<{ ok: boolean }> {
  await change(ctx, today(), async (d) => { const all = await Credits.open(ctx, d), it = await all.get(id); if (!it) throw gone("credit note"); if (!it.out) { all.note({ ...it, out: true }); all.write(); } });
  return { ok: true };
}

export function creditActions({ pick, newId, assists, undoing }: Shared) {
  const asRow = (c: CreditRow) => ({ id: c.id, number: c.number, client: c.invoice.client });
  const pickCredit = (rows: readonly Row[], which: Which | undefined): string => pick(creditRows(rows).map(asRow), which, "credit note");

  /** Changes what was given back on an invoice, and answers with how it is now. */
  const onRefunds = (ctx: WorkerCtx, which: Which, work: (inv: Invoice, now: string) => { refunds: Payment[]; message: string; detail: string; back: string }): Promise<RefundChanged> => {
    const now = today();
    return change(ctx, now, async (d) => {
      const was = await d.get(pick(d.rows(), which));
      if (!was) throw gone("invoice");
      const { refunds, message, detail, back } = work(was, now), { refunds: _refunds, ...rest } = was, inv = d.put({ ...rest, ...(refunds.length ? { refunds } : {}) });
      return { invoice: invoiceOut(inv, d.book.details, now), message, detail, undo: undoing(d.remember(), back) };
    });
  };

  return {
    async "invoices.credit.v1"(input: CreditInput, ctx: WorkerCtx): Promise<CreditAdded> {
      const now = today(), date = input?.date === undefined ? now : dayFrom(input.date, "date"), reason = input?.reason === undefined ? "" : textOf(input.reason, "The reason", REASON_MAX);
      if (date > now) throw refuse("Choose today or an earlier day.");
      return change<CreditAdded>(ctx, now, async (d) => {
        const inv = await d.get(pick(d.rows(), input && whichOf(input))), { details } = d.book;
        if (!inv) throw gone("invoice");
        mayCredit(inv);
        const first = inv.sent && inv.sent < inv.date ? inv.sent : inv.date;
        if (date < first && first <= now) throw refuse(`${inv.number} is from ${shortDay(first, now)}. Choose that day or a later one.`);
        const all = await Credits.open(ctx, d), notes = await creditNotes(ctx, inv.credits ?? []), rest = leftOfLines(inv, notes);
        if (assists(ctx)) {
          const there = notes.find((n) => n.date === date && n.reason === reason && sameAsked(n, rest, input.lines));
          if (there) return { creditNote: creditOut(there), invoice: invoiceOut(inv, details, now), message: `${there.number} takes that back already.`, already: true, undo: null };
        }
        if (!rowOf(inv).total) throw refuse(`${inv.number} comes to nothing, so there is nothing to take back.`, "conflict");
        if (dueOf(rowOf(inv)) === 0) throw refuse(`All of ${inv.number} is taken back already, with ${numbersOf(inv)}.`, "conflict");
        const taken = takeBack(inv, notes, wantedFrom(inv, rest, input?.lines));
        if (!taken.lines.length) throw refuse("Say how much of which line to take back.");
        const { client, currency, discount, taxes, inclusive } = inv;
        const made: CreditNote = {
          v: 1, id: newId("n"), number: all.upcoming(), invoice: { id: inv.id, number: inv.number }, client, currency, ...taken, ...(discount ? { discount } : {}), taxes, inclusive, date, reason, from: inv.from?.name ? inv.from : details, rev: 0,
        };
        if (!creditSums(made).total) throw refuse("That comes to nothing. Choose a line that has an amount.");
        const note = all.put(made), next = d.put({ ...inv, credits: [...(inv.credits ?? []), creditedBy(note)] }), row = rowOf(next), back = backOf(row), left = leftOf(row);
        all.count(note);
        const undo = undoing(d.remember({ credits: all.back() }), `Take ${note.number} back`);
        all.write();
        return {
          creditNote: creditOut(note), invoice: invoiceOut(next, details, now), undo, message: `Made credit note ${note.number} for ${inv.number}.`,
          detail: back ? `${plainMoney(back, currency)} is to be given back to ${client.name || "the client"}.` : `${plainMoney(creditSums(note).total, currency)}. ${left ? `${plainMoney(left, currency)} is still to pay.` : "Nothing is left to pay."}`,
        };
      });
    },

    async "invoices.credit.preview.v1"(input: Pick<CreditInput, "id" | "number" | "lines">, ctx: WorkerCtx): Promise<CreditLook> {
      const now = today(), { book, rows } = await read(ctx, now), inv = await invoice(ctx, pick(rows, input && whichOf(input)));
      if (!inv) throw gone("invoice");
      mayCredit(inv);
      const notes = await creditNotes(ctx, inv.credits ?? []), own = await readCreditBook(ctx), rest = leftOfLines(inv, notes), wanted = wantedFrom(inv, rest, input.lines), taken = takeBack(inv, notes, wanted), sums = creditSums({ ...taken, taxes: inv.taxes });
      const dec = (n: number): number => toDecimal(n, inv.currency), row = rowOf(inv), after: Row = { ...row, credited: [...(row.credited ?? []), { id: "", number: "", date: now, beforeTax: sums.beforeTax, taxes: [], total: sums.total }] };
      return {
        number: inv.number, currency: inv.currency, nextNumber: upcoming(own.next, now, book.currency, new Set([...creditRows(rows).map((c) => numberKey(c.number)), ...own.gone])),
        lines: inv.lines.map((l, i) => ({ line: i + 1, what: l.what, quantity: l.quantity / 1000, left: (rest[i] ?? 0) / 1000, takes: (wanted[i] ?? 0) / 1000, amount: dec(taken.lines.find((x) => x.at === i)?.amount ?? 0) })),
        discount: dec(sums.discount), taxes: sums.taxes.map((t) => ({ name: t.name, rate: t.rate / 1000, amount: dec(t.amount) })), pricesIncludeTax: inv.inclusive, total: dec(sums.total), toPay: dec(leftOf(after)), toGiveBack: dec(backOf(after)),
      };
    },

    async "invoices.credit.list.v1"(input: { query?: string; year?: number; limit?: number } | undefined, ctx: WorkerCtx) {
      const { rows } = await read(ctx, today()), { query, year, limit } = input ?? {};
      if (year !== undefined && !Number.isInteger(year)) throw refuse("year must be a number like 2026.");
      const fits = matcher(typeof query === "string" ? query.slice(0, 200) : ""), found = creditRows(rows).filter((c) => (year === undefined || yearOf(c.date) === year) && fits({ number: `${c.number} ${c.invoice.number}`, client: c.invoice.client }))
        .sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number, undefined, { numeric: true }));
      const shown = found.slice(0, typeof limit === "number" && limit >= 1 ? Math.min(LIST_MAX, Math.floor(limit)) : LIST_LIMIT);
      return { creditNotes: shown.map(creditRowOut), count: found.length, more: found.length - shown.length };
    },

    async "invoices.credit.get.v1"(input: Which, ctx: WorkerCtx): Promise<CreditOut> {
      const { rows } = await read(ctx, today()), id = pickCredit(rows, input), [note] = await creditNotes(ctx, creditRows(rows).filter((c) => c.id === id));
      if (!note) throw gone("credit note");
      return creditOut(note);
    },

    async "invoices.credit.delete.v1"(input: Which, ctx: WorkerCtx): Promise<Did & { invoice: InvoiceOut }> {
      const now = today();
      return change(ctx, now, async (d) => {
        const all = await Credits.open(ctx, d), id = pickCredit(d.rows(), input), row = creditRows(d.rows()).find((c) => c.id === id), was = row && await d.get(row.invoice.id), note = await all.get(id);
        if (!row || !was) throw gone("credit note");
        if (!note) throw refuse(`Credit note ${row.number} could not be read. Nothing was changed, and what was kept is still there. An update of Invoices, or a backup, may bring it back.`, "conflict");
        const { credits = [], ...rest } = was, left = credits.filter((c) => c.id !== id), next: Invoice = { ...rest, ...(left.length ? { credits: left } : {}) };
        stillGivenBack(next, was);
        const inv = d.put(next), number = all.remove(note), undo = undoing(d.remember({ credits: all.back() }), `Bring back ${note.number}`), open = rowOf(inv);
        all.write();
        return { invoice: invoiceOut(inv, d.book.details, now), message: `Deleted credit note ${note.number}.`, detail: `${isOpen(stateOf(open, now)) ? `${plainMoney(leftOf(open), inv.currency)} is to be paid on ${inv.number} again. ` : ""}${number}`, undo };
      });
    },

    async "invoices.refunded.v1"(input: Which & { amount?: Num; date?: string }, ctx: WorkerCtx): Promise<RefundChanged> {
      return onRefunds(ctx, whichOf(input ?? {}), (inv, now) => {
        const row = rowOf(inv), back = backOf(row), date = input?.date === undefined ? now : dayFrom(input.date, "date"), first = inv.payments.map((p) => p.date).sort()[0] ?? inv.date;
        if (!back) throw refuse(inv.credits?.length ? `Nothing is to be given back on ${inv.number}.` : `Nothing is to be given back on ${inv.number}. Make a credit note for it first.`, "conflict");
        if (date > now) throw refuse("Choose today or an earlier day.");
        if (date < first) throw refuse(`The client paid on ${shortDay(first, now)}. Choose that day or a later one.`);
        const amount = input?.amount === undefined ? back : amountFrom(input.amount, "Amount", inv.currency);
        if (amount === 0) throw refuse("Type an amount above 0.");
        if (amount > back) throw refuse(`Only ${plainMoney(back, inv.currency)} is to be given back on ${inv.number}.`);
        return {
          refunds: [...(inv.refunds ?? []), { id: newId("p"), date, amount }], message: `Wrote down ${plainMoney(amount, inv.currency)} given back on ${inv.number}.`,
          detail: `${shortDay(date, now)}. ${amount < back ? `${plainMoney(back - amount, inv.currency)} is still to give back. ` : ""}Mini moved no money itself.`, back: `Take that off ${inv.number} again`,
        };
      });
    },

    async "invoices.refund.remove.v1"(input: Which & { refund: string }, ctx: WorkerCtx): Promise<RefundChanged> {
      return onRefunds(ctx, whichOf(input ?? {}), (inv) => {
        const it = inv.refunds?.find((p) => p.id === input.refund);
        if (!it) throw refuse("That is not here any more.", "not_found");
        const refunds = (inv.refunds ?? []).filter((p) => p !== it), back = backOf({ ...rowOf(inv), refunded: refunds });
        return { refunds, message: `Removed ${plainMoney(it.amount, inv.currency)} that was given back on ${inv.number}.`, detail: `${plainMoney(back, inv.currency)} is to be given back.`, back: "Put it back" };
      });
    },
  };
}

/** Whether a credit note is what is asked for once more. What was asked for as “all that is left” is it when nothing is left now. */
function sameAsked(note: CreditNote, rest: readonly number[], lines: CreditInput["lines"]): boolean {
  if (!Array.isArray(lines)) return rest.every((n) => n === 0);
  if (lines.length !== note.lines.length) return false;
  return lines.every((l) => {
    const its = note.lines.find((x) => x.at === (l?.line ?? 0) - 1);
    if (!its) return false;
    try { return l.quantity === undefined || l.quantity === null ? rest[its.at] === 0 : quantityFrom(l.quantity, "") === its.quantity; } catch { return false; }
  });
}
