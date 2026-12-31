// The actions of Invoices. The one place that writes: the view, the launcher and the Agent all come through here, so they follow
// the same rules. The rules themselves are in the pure modules beside this file; storage is in store.ts.
import { type LinkedItem, linkedItems, mineKey, whoAsksLinked } from "@mini/sdk/linked";
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import type { LauncherAnswer, WidgetData } from "@mini/types";
import { type InvoiceOut, invoiceOut, type RowOut, rowOut, type TaxOut, type WaitingOut } from "./answers";
import { finder, keptAgain, keptAt, nameKey } from "./client";
import { type ClientActions, clientActions, partyOf, unkeep, unlast } from "./clientActions";
import { type CreditActions, creditActions, creditHanded, type CreditSetup, isCreditId, setupOfCredits, stillGivenBack, uncredited } from "./creditActions";
import { Credits, creditsBack } from "./creditStore";
import { amountFrom, type Content, dayFrom, needsBeforeSending, textOf, withContent } from "./content";
import { currencyOf, isCurrency } from "@mini/types/currencies";
import { dayOf, daysBetween, isDay, shortDay, yearOf } from "./days";
import { earlierLines, type EarlierOut, fitting } from "./earlier";
import { findScreen, waitingWidget } from "./glances";
import { byUrgency, type Client, CLIENTS_MAX, type Details, DUE_DAYS_MAX, type Invoice, isOpen, leftOf, type Link, matcher, monthEndIn, NAME_MAX, NO_DETAILS, paidOf, type Party, type Row, rowOf, type State, stateOf, TEXT_MAX, waitingOf } from "./invoice";
import { STATE_NAME } from "./words";
import { plainMoney, toDecimal } from "./money";
import { again, follow, KEPT, type MoneyInState, noted, putIn, stateFor, takeOut } from "./moneyIn";
import { canCount, freeFrom, nextAfter, NUMBER_MAX, numberKey, upcomingFor } from "./numbers";
import { type RepeatActions, repeatActions } from "./repeatActions";
import { undoRepeats } from "./repeatStore";
import { clashes, isQuoteId, type QuoteActions, quoteActions, quoteHanded, type QuoteSetup, setupOfQuotes } from "./quoteActions";
import type { Quote } from "./quote";
import { manyQuotes, Quotes, readBack, readQuotes } from "./quoteStore";
import { change, clients, type Draft, invoice, keepLogo, logo, manyInvoices, read, refuse } from "./store";
import { sumsOf, type Tax } from "./sums";
import { entriesOf, type YearBy, yearCsv, yearsOf, yearSums } from "./year";

/** This app's own action that takes a change back, for the launcher's and the widget's Undo. */
export interface Undo { action: "invoices.undo.v1"; input: { change: string; /** Payments that were taken out of Spending with it. */ moneyIn?: string[] }; title: string }
/** The same for a payment that was added to Spending, or taken out of it. */
export interface SpendingUndo { action: "invoices.spending.set.v1"; input: { id: string; payment: string; there: boolean }; title: string }
/** `detail`: one more sentence, like what happens to a number. */
export interface Did { message: string; detail?: string; undo: Undo }
export interface Changed extends Did { invoice: InvoiceOut }
/** What a call that adds answers: `already` when it was there, and nothing was added. */
export type Added = Omit<Changed, "undo"> & { undo: Undo | null; already?: true };
/** An invoice by its id or its number. */
export interface Which { id?: string; number?: string }

export interface ClientOut { id: string; name: string; address: string; taxNumber: string; currency: string; taxes: { name: string; rate: number }[]; pricesIncludeTax: boolean; /** Names they had before, on earlier invoices. */ before?: string[] }
export interface SetupOut {
  details: Details; dueDays: number; /** New invoices are due at the end of the next month instead. */ dueEndOfNextMonth?: true; nextNumber: string;
  currency: { code: string; name: string; symbol: string; decimals: number; decided: boolean };
  /** What a new invoice starts with: the taxes of the last one. */
  taxes: { name: string; rate: number }[]; pricesIncludeTax: boolean;
  clients: ClientOut[];
  invoices: number;
  quotes: QuoteSetup;
  /** Only there with a credit note. */
  creditNotes?: CreditSetup;
}
export interface SetupInput { title?: string; name?: string; address?: string; taxLabel?: string; taxNumber?: string; howToPay?: string; dueDays?: number; dueEndOfNextMonth?: boolean; currency?: string; nextNumber?: string; nextQuoteNumber?: string; nextCreditNumber?: string; logo?: string | null }
export interface ListOut { today: string; waiting: WaitingOut[]; invoices: RowOut[]; count: number; more: number }
export interface YearOut { year: number; quarter?: number; by: YearBy; years: number[]; count: number; totals: { currency: string; count: number; /** Credit notes, or by paid what was given back. Only there with one. */ takenBack?: number; beforeTax: number; taxes: TaxOut[]; tax: number; total: number }[]; file?: { name: string; text: string } }
export type Filter = "open" | "overdue" | "draft" | "paid" | "credited" | "cancelled";

export type Actions = QuoteActions & CreditActions & {
  "invoices.create.v1": { input: Content; output: Added };
  "invoices.list.v1": { input: { query?: string; state?: Filter; year?: number; limit?: number }; output: ListOut };
  "invoices.get.v1": { input: Which; output: InvoiceOut };
  "invoices.update.v1": { input: Which & { set: Content; changeSent?: boolean }; output: Changed };
  "invoices.sent.v1": { input: Which & { sent?: boolean; date?: string }; output: Changed };
  "invoices.paid.v1": { input: Which & { amount?: number | string; date?: string }; output: Changed };
  "invoices.payment.remove.v1": { input: Which & { payment: string }; output: Changed };
  "invoices.spending.state.v1": { input: Which; output: MoneyInState };
  "invoices.spending.set.v1": { input: Which & { payment?: string; there?: boolean }; output: { id: string; payment: string; message: string; detail?: string; undo?: SpendingUndo } };
  "invoices.copy.v1": { input: Which & { corrected?: boolean }; output: Changed };
  "invoices.cancel.v1": { input: Which; output: Changed };
  "invoices.delete.v1": { input: Which; output: Did };
  "invoices.undo.v1": { input: { change?: string; moneyIn?: string[]; /** Its name before: Mini takes a key like this for a secret, and offered no undo that has it. */ token?: string }; output: { message: string } };
  "invoices.handed.v1": { input: { id: string }; output: { ok: boolean } };
  "invoices.setup.v1": { input: { /** The day of an invoice, for the number it would get. */ date?: string }; output: SetupOut };
  "invoices.setup.save.v1": { input: SetupInput; output: Did & { setup: SetupOut } };
  "invoices.lines.v1": { input: { query?: string; currency?: string; limit?: number }; output: EarlierOut };
  "invoices.logo.v1": { input: { logo: string }; output: { image: string | null } };
  "invoices.client.forget.v1": { input: { client: string }; output: Did };
  "invoices.year.v1": { input: { year?: number; /** 1 to 4; the whole year without it. */ quarter?: number; by?: YearBy; file?: boolean }; output: YearOut };
  "invoices.linked.items.v1": { input: { keys?: string[]; query?: string; limit?: number }; output: { items: LinkedItem[] } };
  "invoices.launcher.find.v1": { input: { query?: string }; output: LauncherAnswer };
  "invoices.widget.waiting.v1": { input: Record<string, never>; output: WidgetData };
} & RepeatActions & ClientActions;

const LIST_LIMIT = 50, LIST_MAX = 2000;
/** Texts of lines given at once, and the most papers that are opened for them, the newest first. */
const EARLIER_MAX = 3000, PAPERS_MAX = 5000;
const TITLE_MAX = 80;
const LOGO_MAX = 200_000;
const LOGO = /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+=*$/;

const today = (): string => dayOf(new Date());
const newId = (kind: string): string => `${kind}_${crypto.randomUUID().replaceAll("-", "").slice(0, 14)}`;

/** Asked by an assistant. The same asked for twice is there once then; a person who types it twice gets two. */
const assists = (ctx: WorkerCtx): boolean => !!ctx.task || ctx.actor?.kind === "agent" || ctx.actor?.kind === "external";
/** Everything on it that a person would read, but for its number. */
const plain = (i: Invoice): string => JSON.stringify([i.client.name, i.client.address, i.client.taxNumber, i.currency, i.lines.map((l) => [l.what, l.quantity, l.price, l.taxes?.map((t) => [t.name, t.rate])]), i.discount ? Object.entries(i.discount) : [], i.taxes.map((t) => [t.name, t.rate]), i.inclusive, i.date, i.due, i.note]);
/** A draft with all of the same on it, when an assistant makes it again. */
async function draftAs(d: Draft, inv: Invoice): Promise<Invoice | undefined> {
  for (const r of d.rows()) if (r.client === inv.client.name && r.date === inv.date && !r.sent && !r.over && !r.payments.length) { const there = await d.get(r.id); if (there && !there.corrects && plain(there) === plain(inv)) return there; }
  return undefined;
}

const undoing = (token: string, title: string): Undo => ({ action: "invoices.undo.v1", input: { change: token }, title: title.slice(0, TITLE_MAX) });
const same = (r: Pick<Row, "number" | "client">, q: string): boolean => numberKey(r.number) === numberKey(q) || numberKey(r.client) === numberKey(q);

/** What a search of the invoices goes by, the same in the list and on the find screen. The list is still shown where the clients cannot be read. */
async function searched(ctx: WorkerCtx, query: unknown): Promise<ReturnType<typeof matcher>> {
  const words = typeof query === "string" ? query.slice(0, 200).trim() : "";
  return finder(words, words ? await clients(ctx).catch(() => []) : []);
}

/** The id meant by an id, a number, or a client's name that fits only one invoice, or quote. */
function pick(rows: readonly Pick<Row, "id" | "number" | "client">[], which: Which | undefined, word: "invoice" | "quote" | "credit note" = "invoice"): string {
  const { id, number } = which ?? {};
  if (typeof id === "string" && id) { if (rows.some((r) => r.id === id)) return id; throw refuse(`That ${word} is not here any more.`, "not_found"); }
  if (typeof number !== "string" || !number.trim()) throw refuse(`Say which ${word}: give its id or its number, like ${word === "quote" ? "Q-0001" : word === "credit note" ? "CN-001" : "2026-001"}.`);
  const fits = matcher(number), exact = rows.filter((r) => same(r, number)), found = exact.length ? exact : rows.filter((r) => fits({ number: r.number, client: r.client })), [only, ...others] = found;
  if (!only) throw refuse(`No ${word} has the number ${number.trim()}.`, "not_found");
  if (others.length) throw refuse(`Several ${word}s fit “${number.trim()}”. Say which one: ${found.slice(0, 6).map((r) => `${r.number} for ${r.client || "no client yet"}`).join(", ")}${found.length > 6 ? ` or ${found.length - 6} more` : ""}.`, "conflict");
  return only.id;
}

/** Finds the invoice, changes it, and answers with how it is now. */
async function onOne(ctx: WorkerCtx, which: Which | undefined, work: (d: Draft, inv: Invoice, now: string) => Promise<Said> | Said): Promise<Changed> {
  const now = today();
  return change(ctx, now, async (d) => {
    const inv = await d.get(pick(d.rows(), which));
    if (!inv) throw refuse("That invoice is not here any more.", "not_found");
    const { inv: kept, message, detail, back } = await work(d, inv, now);
    d.settleNext();
    return { invoice: invoiceOut(kept, d.book.details, now), message, ...(detail ? { detail } : {}), undo: undoing(d.remember(), back) };
  });
}
/** `back`: what taking it back does, on the button of the launcher. */
interface Said { inv: Invoice; message: string; detail?: string; back: string }

const forWhom = (inv: Invoice): string => (inv.client.name ? ` for ${inv.client.name}` : "");
const wentOut = (inv: Invoice): boolean => !!(inv.sent || inv.out || inv.payments.length);
const whichOf = ({ id, number }: Which): Which => ({ ...(id === undefined ? {} : { id }), ...(number === undefined ? {} : { number }) });

/** The client is kept for next time, with what the last invoice had. `was`: whom one that is changed was for. What an earlier invoice said of them already does not take the place of newer details. */
function keepClient(d: Draft, inv: Pick<Invoice, "client" | "currency" | "taxes" | "inclusive">, was?: Party): void {
  if (!inv.client.name) return;
  const at = keptAt(d.clients, inv.client.name), old = d.clients[at], { name, address, taxNumber } = old && (nameKey(old.name) !== nameKey(inv.client.name) || (was && JSON.stringify(partyOf(was)) === JSON.stringify(partyOf(inv.client)))) ? old : inv.client;
  const kept: Client = { name, address, taxNumber, id: old?.id ?? newId("c"), currency: inv.currency, taxes: inv.taxes, inclusive: inv.inclusive, ...(old?.before ? { before: old.before } : {}) };
  d.clients = [kept, ...d.clients.filter((_c, i) => i !== at)].slice(0, CLIENTS_MAX);
}

/** Puts the number in use: the next one goes on from it. */
function count(d: Draft, inv: Invoice): void { d.book.next = nextAfter(inv.number, d.book.next, d.rows().every((r) => r.id === inv.id)); }

/** A new draft with its number, which goes by the day of the invoice, before anything is put on it. */
function blank(d: Draft, now: string, day = now): Invoice {
  const { book } = d;
  return {
    v: 1, id: newId("i"), number: d.upcoming(day), client: { name: "", address: "", taxNumber: "" }, currency: book.currency, lines: [], taxes: book.taxes, inclusive: book.inclusive,
    date: now, due: now, note: "", payments: [], rev: 0,
  };
}
const around = (d: Draft, id: string) => ({ clients: d.clients, dueDays: d.book.dueDays, ...monthEndIn({ ...d.book }), used: d.used(id) });

/** The invoices for one of these new clients that were there, as they are, before `undone` was written. None where the client has other details since. */
async function fromBefore(d: Draft, ctx: WorkerCtx, newClients: readonly string[], undone: readonly Invoice[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (const name of newClients) {
    const key = numberKey(name), its = undone.find((i) => numberKey(i.client.name) === key), now = d.clients.find((c) => numberKey(c.name) === key);
    if (!its || !now || JSON.stringify(partyOf(now)) !== JSON.stringify(partyOf(its.client))) continue;
    const taken = new Set(undone.map((i) => i.id)), ids = d.rows().filter((r) => numberKey(r.client) === key).map((r) => r.id);
    for (const id of ids) if (taken.has(id)) out.add(id);
    for (const inv of await manyInvoices(ctx, ids.filter((id) => !taken.has(id)))) if (inv.rev < its.rev) out.add(inv.id);
  }
  return out;
}

/** Takes the mark "replaced" off the one this took the place of. */
async function unreplace(d: Draft, by: Invoice): Promise<void> {
  const old = by.corrects && await d.get(by.corrects.id);
  if (old?.over?.by?.id === by.id) { const { over: _over, ...rest } = old; d.put(rest); }
}

/** The one a corrected copy takes the place of as it goes out, unless that one counts no longer. What was paid on it moves along, so it has to be in the same currency and come to no less. */
async function replacedBy(d: Draft, inv: Invoice): Promise<Invoice | null> {
  const old = inv.corrects && !inv.sent ? await d.get(inv.corrects.id) : null;
  if (!old || old.over) return null;
  uncredited(old);
  if (old.payments.length && old.currency !== inv.currency) throw refuse(`${plainMoney(paidOf(old), old.currency)} is paid on ${old.number}, and ${inv.number} is in another currency. Remove what was paid from ${old.number}, then write it down on ${inv.number} in ${currencyOf(inv.currency).name}.`, "conflict");
  const paid = paidOf(old), total = sumsOf(inv).total;
  if (paid > total) throw refuse(`${plainMoney(paid, old.currency)} is paid on ${old.number}, and ${inv.number} comes to only ${plainMoney(total, inv.currency)}. Delete ${inv.number} and make a credit note for ${old.number} instead: it says what is to be given back.`, "conflict");
  return old;
}
function replace(d: Draft, old: Invoice, by: Invoice, on: string): string {
  d.put({ ...old, over: { on, by: { id: by.id, number: by.number } } });
  return `${old.number} no longer counts.${old.payments.length ? " Its payments moved here." : ""}`;
}

const clientOut = (c: Client): ClientOut => ({ id: c.id, name: c.name, address: c.address, taxNumber: c.taxNumber, currency: c.currency, taxes: ratesOut(c.taxes), pricesIncludeTax: c.inclusive, ...(c.before ? { before: c.before } : {}) });
const ratesOut = (taxes: readonly Tax[]): { name: string; rate: number }[] => taxes.map((t) => ({ name: t.name, rate: t.rate / 1000 }));
function setupOut(d: Pick<Draft, "book" | "clients">, nextNumber: string, invoices: number, quotes: QuoteSetup, credits: Pick<SetupOut, "creditNotes"> = {}): SetupOut {
  const { book } = d, { code, name, symbol, digits } = currencyOf(book.currency);
  return {
    details: book.details, dueDays: book.dueDays, ...monthEndIn({ ...book }), nextNumber, currency: { code, name, symbol, decimals: digits, decided: book.decided },
    taxes: ratesOut(book.taxes), pricesIncludeTax: book.inclusive, clients: d.clients.map(clientOut), invoices, quotes, ...credits,
  };
}

const FILTER: Record<Filter, (s: State) => boolean> = { open: isOpen, overdue: (s) => s === "overdue", draft: (s) => s === "draft", paid: (s) => s === "paid", credited: (s) => s === "credited", cancelled: (s) => s === "cancelled" || s === "replaced" };

/** How a linked invoice stands, as a color beside its words. */
const LINKED_TONE: Record<State, "neutral" | "ok" | "progress" | "warn"> = { draft: "neutral", waiting: "progress", partly: "progress", overdue: "warn", paid: "ok", credited: "neutral", cancelled: "neutral", replaced: "neutral" };

export default defineWorker<Actions>({
  ...repeatActions({ blank, count, keepClient, around, pick, newId, undoing, assists }),
  ...quoteActions({ pick, newId, assists, undoing, keepClient, blank, around, count }),
  ...clientActions({ newId, undoing, clientOut }),
  ...creditActions({ pick, newId, assists, undoing }),

  async "invoices.create.v1"(input, ctx) {
    const now = today();
    return change<Added>(ctx, now, async (d) => {
      const content: Content = { date: now, ...input }, start = blank(d, now, isDay(content.date) ? content.date : now), made = withContent(start, content, around(d, start.id));
      const there = assists(ctx) && content.number === undefined ? await draftAs(d, made) : undefined;
      if (there) return { invoice: invoiceOut(there, d.book.details, now), message: `${there.number}${forWhom(there)} is there already, as a draft.`, already: true, undo: null };
      const inv = d.put(made);
      keepClient(d, inv);
      if (content.taxes !== undefined) { d.book.taxes = inv.taxes; d.book.inclusive = inv.inclusive; }
      count(d, inv);
      d.settleNext();
      const back = `Take back ${inv.number}`;
      return { invoice: invoiceOut(inv, d.book.details, now), message: `Saved ${inv.number}${forWhom(inv)} as a draft.`, undo: undoing(d.remember(), back) };
    });
  },

  async "invoices.list.v1"(input, ctx) {
    const now = today(), { rows } = await read(ctx, now), { query, state, year, limit } = input ?? {};
    if (state !== undefined && !Object.hasOwn(FILTER, state)) throw refuse(`state must be one of ${Object.keys(FILTER).join(", ")}.`);
    if (year !== undefined && !Number.isInteger(year)) throw refuse("year must be a number like 2026.");
    const fits = await searched(ctx, query);
    const found = rows.filter((r) => fits(r) && (state === undefined || FILTER[state](stateOf(r, now))) && (year === undefined || yearOf(r.date) === year)).sort(byUrgency(now));
    const shown = found.slice(0, typeof limit === "number" && limit >= 1 ? Math.min(LIST_MAX, Math.floor(limit)) : LIST_LIMIT);
    return {
      today: now, waiting: waitingOf(rows, now).map((w) => ({ ...w, total: toDecimal(w.total, w.currency), overdue: toDecimal(w.overdue, w.currency) })),
      invoices: shown.map((r) => rowOut(r, now)), count: found.length, more: found.length - shown.length,
    };
  },

  async "invoices.get.v1"(input, ctx) {
    const now = today(), { book, rows } = await read(ctx, now), inv = await invoice(ctx, pick(rows, input));
    if (!inv) throw refuse("That invoice is not here any more.", "not_found");
    return invoiceOut(inv, book.details, now);
  },

  async "invoices.update.v1"(input, ctx) {
    if (typeof input?.set !== "object" || input.set === null) throw refuse("set must hold what to change, like {\"note\": \"Thank you\"}.");
    return onOne(ctx, whichOf(input), (d, was) => {
      if (was.over) throw refuse(`${was.number} is ${was.over.by ? "replaced" : "cancelled"}, so it stays as it is. Use it for a new invoice instead.`, "conflict");
      uncredited(was);
      if (was.sent && input.changeSent !== true) throw refuse(`${was.number} was sent, so the client has it as it is. Make a corrected copy, or ask the person first and then give changeSent.`, "conflict");
      const next = withContent(was, input.set, around(d, was.id)), missing = was.sent ? needsBeforeSending(next) : null;
      if (missing) throw refuse(missing);
      const renamed = numberKey(next.number) !== numberKey(was.number);
      if (renamed && wentOut(was)) d.book.gone = [...d.book.gone, numberKey(was.number)];
      const inv = d.put(next);
      keepClient(d, inv, was.client);
      if (input.set.taxes !== undefined) { d.book.taxes = inv.taxes; d.book.inclusive = inv.inclusive; }
      if (renamed) count(d, inv);
      return { inv, message: `Saved ${inv.number}${forWhom(inv)}.`, ...(renamed ? { detail: `Its number was ${was.number}.` } : {}), back: `Put ${was.number} back as it was` };
    });
  },

  async "invoices.sent.v1"(input, ctx) {
    return onOne(ctx, input, async (d, was, now) => {
      if (was.over) throw refuse(`${was.number} is ${was.over.by ? "replaced" : "cancelled"}.`, "conflict");
      if (input?.sent === false) {
        if (!was.sent) throw refuse(`${was.number} is a draft already.`, "conflict");
        uncredited(was);
        if (was.payments.length) throw refuse("Something is paid on it. Remove the payments first.", "conflict");
        const { sent: _sent, from: _from, ...rest } = was, inv = d.put({ ...rest, out: true });
        await unreplace(d, inv);
        return { inv, message: `${inv.number} is a draft again.`, back: `Mark ${inv.number} as sent again` };
      }
      const missing = needsBeforeSending(was), date = input?.date === undefined ? now : dayFrom(input.date, "date");
      if (missing) throw refuse(missing);
      if (date > now) throw refuse("Choose today or an earlier day.");
      if (was.sent) throw refuse(`${was.number} was marked as sent on ${shortDay(was.sent, now)} already.`, "conflict");
      const replaces = await replacedBy(d, was);
      const inv = d.put({ ...was, sent: date, from: d.book.details, payments: replaces ? replaces.payments : was.payments });
      return { inv, message: `Marked ${inv.number} as sent.`, detail: replaces ? replace(d, replaces, inv, date) : `Due ${shortDay(inv.due, now)}. Mini sent nothing itself.`, back: `Make ${inv.number} a draft again` };
    });
  },

  async "invoices.paid.v1"(input, ctx) {
    return onOne(ctx, input, async (d, was, now) => {
      const replaces = await replacedBy(d, was), before = replaces ? replaces.payments : was.payments;
      const left = leftOf(rowOf({ ...was, payments: before })), missing = needsBeforeSending(was), date = input?.date === undefined ? now : dayFrom(input.date, "date");
      if (was.over) throw refuse(`${was.number} is ${was.over.by ? "replaced" : "cancelled"}, so nothing is paid on it.`, "conflict");
      if (missing) throw refuse(missing);
      if (date > now) throw refuse("Choose today or an earlier day.");
      if (left === 0) throw refuse(`Nothing is left to pay on ${was.number}.`, "conflict");
      const amount = input?.amount === undefined ? left : amountFrom(input.amount, "Amount", was.currency);
      if (amount === 0) throw refuse("Type an amount above 0.");
      if (amount > left) throw refuse(`Only ${plainMoney(left, was.currency)} is left to pay on ${was.number}.`);
      const inv = d.put({ ...was, ...(was.sent ? {} : { sent: daysBetween(was.date, now) < 0 ? now : was.date, from: d.book.details }), payments: [...before, { id: newId("p"), date, amount }] });
      const all = amount === left, money = plainMoney(amount, was.currency), also = replaces ? ` ${replace(d, replaces, inv, inv.sent ?? now)}` : "";
      return { inv, message: all ? `Marked ${inv.number} as paid.` : `Wrote down ${money} paid on ${inv.number}.`, detail: (all ? `${money}, ${shortDay(date, now)}.` : `${plainMoney(left - amount, was.currency)} is still to pay.`) + also, back: `Take back the payment on ${inv.number}` };
    });
  },

  async "invoices.payment.remove.v1"(input, ctx) {
    const did = await onOne(ctx, whichOf(input ?? {}), (d, was) => {
      const gone = was.payments.find((p) => p.id === input.payment);
      if (!gone) throw refuse("That payment is not here any more.", "not_found");
      if (was.over) throw refuse(`${was.number} no longer counts, so it stays as it is.`, "conflict");
      const next = { ...was, payments: was.payments.filter((p) => p !== gone) };
      stillGivenBack(next, was);
      const inv = d.put(next);
      return { inv, message: `Removed ${plainMoney(gone.amount, was.currency)} from ${was.number}.`, back: `Put the payment on ${was.number} back` };
    });
    const { says, out } = await follow(ctx, [input.payment]);
    return { ...did, ...(says ? { detail: says } : {}), ...(out.length ? { undo: { ...did.undo, input: { ...did.undo.input, moneyIn: out } } } : {}) };
  },

  async "invoices.spending.state.v1"(input, ctx) {
    const { rows } = await read(ctx, today()), inv = await invoice(ctx, pick(rows, input));
    if (!inv) throw refuse("That invoice is not here any more.", "not_found");
    return stateFor(ctx, inv);
  },

  async "invoices.spending.set.v1"(input, ctx) {
    const now = today(), { rows } = await read(ctx, now), inv = await invoice(ctx, pick(rows, input));
    if (!inv) throw refuse("That invoice is not here any more.", "not_found");
    const p = input.payment === undefined ? [...inv.payments].sort((a, b) => a.date.localeCompare(b.date)).pop() : inv.payments.find((x) => x.id === input.payment);
    if (!p) throw refuse(input.payment === undefined ? `Nothing is paid on ${inv.number} yet.` : "That payment is not here any more.", "not_found");
    const there = input.there !== false, about = { id: inv.id, payment: p.id }, money = plainMoney(p.amount, inv.currency), undo = (title: string): { undo: SpendingUndo } => ({ undo: { action: "invoices.spending.set.v1", input: { ...about, there: !there }, title: title.slice(0, TITLE_MAX) } });
    if (!there) {
      const r = await takeOut(ctx, p.id);
      if (r === "gone") throw refuse("That payment is not in Spending.", "not_found");
      return r === "kept" ? { ...about, message: KEPT } : { ...about, message: `Took ${money} on ${inv.number} out of Spending.`, ...undo(`Add ${money} to money in again`) };
    }
    if (inv.over) throw refuse(`${inv.number} no longer counts, so nothing of it is added to Spending.`, "conflict");
    if (!await putIn(ctx, inv, p)) return { ...about, message: `${money} on ${inv.number} is in Spending already.` };
    return { ...about, message: `Added ${money} to money in.`, detail: `It is in Spending, on ${shortDay(p.date, now)}.`, ...undo(`Take ${money} out of Spending`) };
  },

  async "invoices.copy.v1"(input, ctx) {
    return onOne(ctx, whichOf(input ?? {}), (d, was, now) => {
      const corrected = input.corrected === true;
      if (corrected && !was.sent) throw refuse(`${was.number} is still a draft. Change it instead.`, "conflict");
      if (corrected && was.over) throw refuse(`${was.number} is ${was.over.by ? `replaced by ${was.over.by.number} already` : "cancelled"}.`, "conflict");
      if (corrected) uncredited(was);
      const start = blank(d, now), { client, currency, lines, discount, taxes, inclusive, note } = was, link: Link = { id: was.id, number: was.number };
      const { due } = withContent(start, { date: now }, around(d, start.id));
      const inv = d.put({ ...start, client, currency, lines, ...(discount ? { discount } : {}), taxes, inclusive, note, due, ...(corrected ? { corrects: link, ...(was.quote ? { quote: was.quote } : {}) } : {}) });
      count(d, inv);
      return { inv, message: `Made ${inv.number} from ${was.number}.`, detail: corrected ? `Once sent, it takes the place of ${was.number}.` : "It is a draft with today's date.", back: `Take back ${inv.number}` };
    });
  },

  async "invoices.cancel.v1"(input, ctx) {
    return onOne(ctx, input, async (d, was, now) => {
      if (!was.sent) throw refuse(`${was.number} is still a draft. Delete it instead.`, "conflict");
      if (was.over) throw refuse(`${was.number} no longer counts already.`, "conflict");
      uncredited(was);
      const inv = d.put({ ...was, over: { on: now } });
      return { inv, message: `Cancelled ${inv.number}.`, detail: "It stays in the list with its number and no longer counts. Tell the client yourself.", back: `Bring ${inv.number} back` };
    });
  },

  async "invoices.delete.v1"(input, ctx) {
    const now = today();
    return change(ctx, now, async (d) => {
      const inv = await d.get(pick(d.rows(), input));
      if (!inv) throw refuse("That invoice is not here any more.", "not_found");
      uncredited(inv);
      await unreplace(d, inv);
      // The money came in all the same: only removing a payment by itself takes it out of Spending.
      const stays = (await noted(ctx, inv.payments.map((p) => p.id))).length ? " What was paid on it stays in Spending." : "", detail = remove(d, inv).detail + stays, back = `Bring back ${inv.number}`;
      return { message: `Deleted ${inv.number}${forWhom(inv)}.`, detail, undo: undoing(d.remember(), back) };
    });
  },

  async "invoices.undo.v1"(input, ctx) {
    const token = input?.change ?? input?.token, now = today();
    if (typeof token !== "string" || !token) throw refuse("change is needed: the answer of the change has it.");
    let before: string[] = [], since: Invoice[] = [];
    const did = await change(ctx, now, async (d) => {
      before = [];
      const back = await d.undoable(token);
      if (!back) throw refuse("That can no longer be taken back.", "not_found");
      d.spent = token;
      let renumbered = "", made = 0;
      const undone: Invoice[] = [];
      const free = d.book.next === back.next.now, quotes = readBack(back.quotes), credits = creditsBack(back.credits), all = await Quotes.open(ctx, d).catch((e: unknown) => { if (quotes) throw e; return null; });
      for (const { id, was, rev } of back.invoices) {
        const inv = await d.get(id);
        before.push(...(inv?.payments ?? []).map((p) => p.id));
        if ((inv?.rev ?? null) !== rev) throw refuse(`${inv?.number ?? was?.number ?? "The invoice"} was changed since, so this can no longer be taken back.`, "conflict");
        if (inv) undone.push(inv);
        if (!was) {
          if (!inv) continue;
          remove(d, inv);
          // The date of one that a repeating invoice made by itself stays done, or its draft would be there again at once.
          if (inv.repeat && !back.repeats) made++;
          continue;
        }
        const clash = inv ? null : clashes(was, all, d.rows());
        if (clash) throw refuse(clash, "conflict");
        d.book.gone = d.book.gone.filter((g) => g !== numberKey(was.number));
        const number = d.used(id).has(numberKey(was.number)) ? freeFrom(d.upcoming(), d.used(id)) : was.number;
        if (number !== was.number) renumbered = `${was.number} is in use now, so it came back as ${number}.`;
        d.put({ ...was, number, ...(inv?.out || was.out ? { out: true } : {}) }, number === was.number ? was.rev : undefined);
      }
      const repeating = await undoRepeats(d, back);
      if (free) d.book.next = back.next.was;
      if (quotes && all) {
        renumbered ||= await all.takeBack(quotes);
        all.write();
      }
      if (credits) {
        const notes = await Credits.open(ctx, d);
        renumbered ||= await notes.takeBack(credits);
        notes.write();
      }
      if (back.kept) unkeep(d, back.kept);
      if (back.last) unlast(d, back.last);
      // A client who came with that change goes with it, unless an invoice, a quote or a repeating invoice is for them now. An invoice from
      // before it does not count: they were not kept then either, so they had been removed.
      const old = await fromBefore(d, ctx, back.newClients, undone), inUse = new Set([...d.rows().filter((r) => !old.has(r.id)).map((r) => r.client), ...(all?.rows() ?? []).map((r) => r.client), ...repeating].map(numberKey)), gone = new Set(back.newClients.map(numberKey).filter((n) => !inUse.has(n)));
      if (gone.size) d.clients = d.clients.filter((c) => !gone.has(numberKey(c.name)));
      if (back.setup) { const { next, ...setup } = back.setup; delete d.book.dueEndOfNextMonth; Object.assign(d.book, setup); if (free) d.book.next = next; }
      if (back.client && !d.clients.some((c) => c.id === back.client?.id)) d.clients = keptAgain(d.clients, back.client);
      d.settleNext();
      since = (await Promise.all(back.invoices.map((i) => d.get(i.id)))).filter((i) => i !== null);
      return { message: renumbered || (made ? `Undone. ${made === 1 ? "That date is" : "Those dates are"} not made again.` : "Undone.") };
    });
    // A payment that is off its invoice with this goes from Spending too, and one that went from there with what is undone comes back.
    const still = new Set(since.flatMap((i) => i.payments.map((p) => p.id))), said = [(await follow(ctx, before.filter((id) => !still.has(id)))).says];
    for (const id of (Array.isArray(input.moneyIn) ? input.moneyIn : []).filter((x) => !before.includes(x))) { const inv = since.find((i) => !i.over && i.payments.some((p) => p.id === id)), p = inv?.payments.find((x) => x.id === id); if (inv && p) said.push(await again(ctx, inv, p)); }
    return { message: [did.message, ...said].filter(Boolean).join(" ") };
  },

  async "invoices.handed.v1"(input, ctx) {
    if (isQuoteId(input?.id)) return quoteHanded(ctx, input.id);
    if (isCreditId(input?.id)) return creditHanded(ctx, input.id);
    const now = today(), inv = typeof input?.id === "string" ? await invoice(ctx, input.id) : null;
    if (!inv) throw refuse("That invoice is not here any more.", "not_found");
    // Its rev stays, so what was done just before can still be taken back.
    if (!wentOut(inv)) await change(ctx, now, async (d) => { const it = await d.get(inv.id); if (it) d.note({ ...it, out: true }); });
    return { ok: true };
  },

  async "invoices.setup.v1"(input, ctx) {
    const now = today(), day = input?.date === undefined ? now : dayFrom(input.date, "date"), all = read(ctx, now), [{ book, rows }, list, quotes] = await Promise.all([all, clients(ctx), setupOfQuotes(ctx, now, all.then((a) => a.book.currency))]);
    return setupOut({ book, clients: list }, upcomingFor(book.next, day, now, book.currency, new Set([...rows.map((r) => numberKey(r.number)), ...book.gone])), rows.length, quotes, await setupOfCredits(ctx, rows, now, book.currency));
  },

  async "invoices.setup.save.v1"(input, ctx) {
    const now = today(), given = input ?? {}, text = (v: string | undefined, field: string, max: number, was: string, lines = false): string => (v === undefined ? was : textOf(v, field, max, lines));
    let kept: string | null | undefined;
    if (given.logo === null) kept = null;
    else if (given.logo !== undefined) {
      if (typeof given.logo !== "string" || given.logo.length > LOGO_MAX || !LOGO.test(given.logo)) throw refuse("logo must be a small PNG or JPEG as a data: address, up to 200 KB.");
      kept = newId("l");
      await keepLogo(ctx, kept, given.logo);
    }
    return change(ctx, now, async (d) => {
      const { details: was, dueDays, currency, next } = d.book, monthEnd = monthEndIn({ ...d.book });
      const details: Details = {
        title: text(given.title, "The title", 60, was.title) || NO_DETAILS.title, name: text(given.name, "Your name", NAME_MAX, was.name), address: text(given.address, "Your address", TEXT_MAX, was.address, true),
        taxLabel: text(given.taxLabel, "The name of the tax number", 40, was.taxLabel) || NO_DETAILS.taxLabel, taxNumber: text(given.taxNumber, "Your tax number", 60, was.taxNumber), howToPay: text(given.howToPay, "How to pay", TEXT_MAX, was.howToPay, true), logo: kept === undefined ? was.logo : kept,
      };
      if (given.dueDays !== undefined && (typeof given.dueDays !== "number" || !Number.isInteger(given.dueDays) || given.dueDays < 0 || given.dueDays > DUE_DAYS_MAX)) throw refuse(`dueDays must be a whole number from 0 to ${DUE_DAYS_MAX}.`);
      if (given.dueEndOfNextMonth !== undefined && typeof given.dueEndOfNextMonth !== "boolean") throw refuse("dueEndOfNextMonth must be true or false.");
      const code = given.currency === undefined ? currency : String(given.currency).trim().toUpperCase();
      if (!isCurrency(code)) throw refuse("currency must be a three-letter code in use today, like EUR, INR or USD.");
      const number = given.nextNumber === undefined ? next : textOf(given.nextNumber, "The number", NUMBER_MAX);
      if (!canCount(number)) throw refuse("Type a number the app can count on from, like 2026-001 or INV-012.");
      if (given.nextNumber !== undefined && d.used().has(numberKey(number))) throw refuse(`${number} is used already. Type a number that no invoice had before.`, "conflict");
      Object.assign(d.book, { details, dueDays: given.dueDays ?? dueDays, currency: code, next: number });
      // Days that are given count again, unless the end of the month is given with them.
      if (given.dueEndOfNextMonth) d.book.dueEndOfNextMonth = true; else if (given.dueEndOfNextMonth === false || given.dueDays !== undefined) delete d.book.dueEndOfNextMonth;
      const all = given.nextQuoteNumber === undefined ? null : await Quotes.open(ctx, d);
      if (all) {
        const nextQuote = textOf(given.nextQuoteNumber, "The number", NUMBER_MAX);
        if (!canCount(nextQuote)) throw refuse("Type a number the app can count on from, like Q-0001 or EST-012.");
        if (all.used().has(numberKey(nextQuote))) throw refuse(`${nextQuote} is used already. Type a number that no quote had before.`, "conflict");
        all.book.next = nextQuote;
        all.write();
      }
      const notes = given.nextCreditNumber === undefined ? null : await Credits.open(ctx, d);
      if (notes) {
        const nextCredit = textOf(given.nextCreditNumber, "The number", NUMBER_MAX);
        if (!canCount(nextCredit)) throw refuse("Type a number the app can count on from, like CN-001 or CR-012.");
        if (notes.used().has(numberKey(nextCredit))) throw refuse(`${nextCredit} is used already. Type a number that no credit note had before.`, "conflict");
        notes.book.next = nextCredit;
        notes.write();
      }
      const quotes = await setupOfQuotes(ctx, now, code), credits = await setupOfCredits(ctx, d.rows(), now, code), token = d.remember({ setup: { details: was, dueDays, ...monthEnd, currency, next }, ...(all ? { quotes: all.back() } : {}), ...(notes ? { credits: notes.back() } : {}) });
      return { setup: setupOut(d, d.upcoming(), d.rows().length, all ? { ...quotes, nextNumber: all.upcoming() } : quotes, notes && credits.creditNotes ? { creditNotes: { ...credits.creditNotes, nextNumber: notes.upcoming() } } : credits), message: "Saved your details.", undo: undoing(token, "Put your details back as they were") };
    });
  },

  async "invoices.lines.v1"(input, ctx) {
    const { query, limit } = input ?? {}, [{ book, rows }, quotes] = await Promise.all([read(ctx, today()), readQuotes(ctx)]), currency = input?.currency === undefined ? book.currency : String(input.currency).trim().toUpperCase();
    if (!isCurrency(currency)) throw refuse("currency must be a three-letter code in use today, like EUR, INR or USD.");
    if (query !== undefined && typeof query !== "string") throw refuse("query must be text.");
    if (limit !== undefined && (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1)) throw refuse(`limit must be a whole number from 1 to ${EARLIER_MAX}.`);
    // One that was called off or replaced may have been wrong; the one in its place says it again.
    const newest = [...rows.filter((r) => !r.over).map(({ id, date, number }) => ({ id, date, number, quote: false })), ...quotes.rows.filter((q) => !q.over).map(({ id, date, number }) => ({ id, date, number, quote: true }))]
      .sort((a, b) => (a.date === b.date ? b.number.localeCompare(a.number, undefined, { numeric: true }) : a.date < b.date ? 1 : -1)).slice(0, PAPERS_MAX);
    const idsOf = (quote: boolean): string[] => newest.filter((p) => p.quote === quote).map((p) => p.id);
    const papers = new Map<string, Invoice | Quote>([...await manyInvoices(ctx, idsOf(false)), ...await manyQuotes(ctx, idsOf(true))].map((p) => [p.id, p]));
    const found = fitting(earlierLines(newest.flatMap((p) => papers.get(p.id) ?? []), currency), (query ?? "").slice(0, 200));
    return { currency, lines: found.slice(0, Math.min(EARLIER_MAX, limit ?? EARLIER_MAX)), count: found.length };
  },

  async "invoices.logo.v1"(input, ctx) { return { image: typeof input?.logo === "string" ? await logo(ctx, input.logo) : null }; },

  async "invoices.client.forget.v1"(input, ctx) {
    return change(ctx, today(), (d) => {
      const client = d.clients.find((c) => c.id === input?.client) ?? d.clients.find((c) => numberKey(c.name) === numberKey(String(input?.client ?? "")));
      if (!client) throw refuse("That client is not kept here.", "not_found");
      d.clients = d.clients.filter((c) => c !== client);
      const back = `Keep ${client.name} again`;
      return { message: `${client.name} is no longer kept.`, detail: "Invoices for them stay as they are.", undo: undoing(d.remember({ client }), back) };
    });
  },

  async "invoices.year.v1"(input, ctx) {
    const now = today(), { rows } = await read(ctx, now), year = input?.year ?? yearOf(now), by = input?.by ?? "invoiced", quarter = input?.quarter;
    if (!Number.isInteger(year)) throw refuse("year must be a number like 2026.");
    if (by !== "invoiced" && by !== "paid") throw refuse("by must be invoiced or paid.");
    if (quarter !== undefined && ![1, 2, 3, 4].includes(quarter)) throw refuse("quarter must be 1, 2, 3 or 4. Leave it out for the whole year.");
    const entries = entriesOf(rows, year, by, quarter);
    return {
      year, ...(quarter ? { quarter } : {}), by, years: yearsOf(rows, now), count: entries.length,
      totals: yearSums(entries).map((s) => { const dec = (n: number): number => toDecimal(n, s.currency); return { currency: s.currency, count: s.count, ...(s.notes ? { takenBack: s.notes } : {}), beforeTax: dec(s.beforeTax), taxes: s.taxes.map((t) => ({ name: t.name, rate: t.rate / 1000, amount: dec(t.amount) })), tax: dec(s.tax), total: dec(s.total) }; }),
      ...(input?.file === true ? { file: { name: `invoices-${year}${quarter ? `-q${quarter}` : ""}${by === "paid" ? "-paid" : ""}.csv`, text: yearCsv(entries, by) } } : {}),
    };
  },

  async "invoices.linked.items.v1"(input, ctx) {
    whoAsksLinked(ctx.actor, ctx.task);
    const now = today(), { rows } = await read(ctx, now);
    return linkedItems(input, [...rows].sort(byUrgency(now)).map((r) => ({ key: mineKey(r.id), title: r.number, kind: "Invoice", detail: r.client || "No client yet",
      state: { label: STATE_NAME[stateOf(r, now)], tone: LINKED_TONE[stateOf(r, now)] }, ...(isOpen(stateOf(r, now)) ? { facts: [{ label: "Due", value: shortDay(r.due, now) }] } : {}) })));
  },

  async "invoices.launcher.find.v1"(input, ctx) {
    const now = today(), { book, rows } = await read(ctx, now);
    return findScreen(rows.filter(await searched(ctx, input?.query)).sort(byUrgency(now)), rows.length > 0, now, book.currency);
  },

  async "invoices.widget.waiting.v1"(_input, ctx) {
    const now = today(), { book, rows } = await read(ctx, now);
    return waitingWidget(rows, now, book.currency);
  },
});

/** Takes an invoice away and says what becomes of its number: free again if nobody outside can know it, else never given again. */
function remove(d: Draft, inv: Invoice): { detail: string } {
  const before = d.upcoming();
  d.drop(inv);
  if (wentOut(inv)) {
    d.book.gone = [...d.book.gone, numberKey(inv.number)];
    d.settleNext();
    return { detail: `Its number stays used. The next invoice is ${d.upcoming()}.` };
  }
  const after = nextAfter(inv.number, inv.number, false), last = after === before;
  if (after === d.book.next) d.book.next = inv.number;
  d.settleNext();
  return { detail: last ? `The next invoice gets ${d.upcoming()}.` : `No invoice has ${inv.number} now. You can type it on another one.` };
}
