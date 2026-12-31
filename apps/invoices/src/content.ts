// What somebody gives for an invoice (typed in the form, or by the Agent), checked and put on it. Every refusal is a sentence that
// says what to do. Pure.
import { currencyOf, isCurrency } from "@mini/types/currencies";
import { keptAt } from "./client";
import { isDay } from "./days";
import { type Client, dueAfter, type Invoice, LINES_MAX, NAME_MAX, paidOf, TAXES_MAX, type Terms, TEXT_MAX, WHAT_MAX } from "./invoice";
import { digitsOf, MAX_WHOLE, plainMoney, readAmount, readQuantity, readRate, wholeParts } from "./money";
import { NUMBER_MAX, numberKey } from "./numbers";
import { refuse } from "./store";
import { type Line, sumsOf, type Tax } from "./sums";

type Num = number | string;
export interface LineInput { what: string; quantity?: Num; price: Num; /** In place of the invoice's, for this line alone. */ taxes?: { name: string; rate: Num }[] }
export interface Content {
  client?: string; clientAddress?: string; clientTaxNumber?: string;
  lines?: LineInput[];
  discountPercent?: Num | null; discountAmount?: Num | null;
  taxes?: { name: string; rate: Num }[]; pricesIncludeTax?: boolean;
  date?: string; due?: string; note?: string; currency?: string; number?: string;
}

/** Trimmed text of one line or several, within its length. */
export function textOf(v: unknown, field: string, max: number, lines = false): string {
  if (typeof v !== "string") throw refuse(`${field} must be text.`);
  const t = lines ? v.replace(/\r\n?/g, "\n").replace(/[^\S\n]+$/gm, "").trim() : v.replace(/\s+/g, " ").trim();
  if (t.length > max) throw refuse(`${field} can be up to ${max} characters.`);
  return t;
}
export function dayFrom(v: unknown, field: string): string {
  if (!isDay(v)) throw refuse(`${field} must be a real day written like 2026-12-03.`);
  return v;
}

/** A number, or the text somebody typed for one, as whole parts of `digits` decimals. */
function partsOf(v: unknown, where: string, digits: number, read: (text: string) => { value: number } | { help: string }): number {
  if (typeof v === "string") {
    const r = read(v);
    if ("help" in r) throw refuse(`${where}: ${r.help}`);
    return r.value;
  }
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0) throw refuse(`${where}: give a number, 0 or above.`);
  const n = wholeParts(v, digits);
  // The number written out goes through the same checks as typed text.
  const r = read(v.toFixed(digits));
  if ("help" in r) throw refuse(`${where}: ${r.help}`);
  if (n === null) throw refuse(`${where}: give at most ${digits} decimals.`);
  return n;
}
export const amountFrom = (v: unknown, where: string, code: string): number => partsOf(v, where, digitsOf(code), (t) => readAmount(t, code));
export const quantityFrom = (v: unknown, where: string): number => partsOf(v, where, 3, readQuantity);
const rateFrom = (v: unknown, where: string): number => partsOf(v, where, 3, readRate);

function linesFrom(v: unknown, code: string, word: string): Line[] {
  if (!Array.isArray(v)) throw refuse("lines must be a list, each with what and price.");
  if (v.length > LINES_MAX) throw refuse(`${word === "quote" ? "A quote" : "An invoice"} can have up to ${LINES_MAX} lines.`);
  return v.map((l: Partial<LineInput> | null, i) => ({
    what: textOf(l?.what ?? "", `Line ${i + 1}: the description`, WHAT_MAX),
    quantity: quantityFrom(l?.quantity ?? 1, `Line ${i + 1}, quantity`), price: amountFrom(l?.price, `Line ${i + 1}, price`, code),
    ...(l?.taxes === undefined || l.taxes === null ? {} : { taxes: taxesFrom(l.taxes, word, `Line ${i + 1}`) }),
  }));
}

/** `line`: "Line 2", for the taxes that one line has in place of the others. */
function taxesFrom(v: unknown, word: string, line = ""): Tax[] {
  const at = line && `${line}: `;
  if (!Array.isArray(v)) throw refuse(`${at}taxes must be a list, each with name and rate.`);
  if (v.length > TAXES_MAX) throw refuse(line ? `${line} can have up to ${TAXES_MAX} taxes.` : `${word === "quote" ? "A quote" : "An invoice"} can have up to ${TAXES_MAX} taxes.`);
  return v.map((t: { name?: unknown; rate?: unknown } | null, i) => {
    const name = textOf(t?.name ?? "", line ? `${line}: the name of a tax` : "The name of a tax", 40);
    if (!name) throw refuse(line ? `${line}: give tax ${i + 1} the name it has on your ${word}s, like VAT.` : `Give tax ${i + 1} the name it has on your ${word}s, like VAT.`);
    return { name, rate: rateFrom(t?.rate, line ? `${line}, ${name}` : name) };
  });
}

/** The same amounts in another currency: only where they fit it, since nothing is converted. */
function inCurrency(inv: Invoice, code: string): Pick<Invoice, "lines" | "discount"> {
  const move = (n: number): number => {
    const to = wholeParts(n / 10 ** digitsOf(inv.currency), digitsOf(code));
    if (to === null) throw refuse(`Give the lines again with prices in ${currencyOf(code).name}: ${plainMoney(n, inv.currency)} does not fit.`);
    return to;
  };
  const d = inv.discount;
  return { lines: inv.lines.map((l) => ({ ...l, price: move(l.price) })), ...(d ? { discount: "percent" in d ? d : { amount: move(d.amount) } } : {}) };
}

export interface Around extends Terms { clients: readonly Client[]; /** Keys of numbers that others have, and of those that are never given again. */ used: ReadonlySet<string>; /** What is being written; an invoice without it. */ word?: "invoice" | "quote" }

/** The invoice with what was given put on it. What is not given stays as it is. */
export function withContent(was: Invoice, input: Content, around: Around): Invoice {
  const inv: Invoice = { ...was }, word = around.word ?? "invoice";
  if (input.currency !== undefined && (typeof input.currency !== "string" || !isCurrency(input.currency.trim().toUpperCase()))) throw refuse("currency must be a three-letter code in use today, like EUR, INR or USD.");
  let currency = input.currency?.trim().toUpperCase();
  if (input.client !== undefined) {
    const name = textOf(input.client, "The client's name", NAME_MAX), same = name.toLowerCase() === was.client.name.toLowerCase();
    const known = same ? undefined : around.clients[keptAt(around.clients, name)];
    inv.client = same ? { ...was.client, name } : { name: known?.name ?? name, address: known?.address ?? "", taxNumber: known?.taxNumber ?? "" };
    if (known && was.rev === 0) {
      currency ??= known.currency || undefined;
      if (input.taxes === undefined) { inv.taxes = known.taxes; inv.inclusive = known.inclusive; }
    }
  }
  if (input.clientAddress !== undefined) inv.client = { ...inv.client, address: textOf(input.clientAddress, "The client's address", TEXT_MAX, true) };
  if (input.clientTaxNumber !== undefined) inv.client = { ...inv.client, taxNumber: textOf(input.clientTaxNumber, "The client's tax number", 60) };
  if (currency && currency !== inv.currency) {
    if (inv.payments.length) throw refuse("Something is paid on it already, so its currency stays. Make a corrected copy instead.", "conflict");
    if (input.lines === undefined || (input.discountAmount === undefined && inv.discount)) { const moved = inCurrency(input.lines === undefined ? inv : { ...inv, lines: [] }, currency); inv.lines = moved.lines; if (moved.discount) inv.discount = moved.discount; }
    inv.currency = currency;
  }
  if (input.lines !== undefined) inv.lines = linesFrom(input.lines, inv.currency, word);
  if (input.discountPercent !== undefined || input.discountAmount !== undefined) {
    const percent = input.discountPercent ? rateFrom(input.discountPercent, "Discount") : 0, amount = input.discountAmount ? amountFrom(input.discountAmount, "Discount", inv.currency) : 0;
    if (percent && amount) throw refuse("Give the discount as a percentage or as an amount, not both.");
    if (percent) inv.discount = { percent }; else if (amount) inv.discount = { amount }; else delete inv.discount;
  }
  if (input.taxes !== undefined) inv.taxes = taxesFrom(input.taxes, word);
  if (input.pricesIncludeTax !== undefined) inv.inclusive = input.pricesIncludeTax === true;
  if (input.date !== undefined) { inv.date = dayFrom(input.date, "date"); if (input.due === undefined && (was.rev === 0 || inv.due < inv.date)) inv.due = dueAfter(inv.date, around); }
  if (input.due !== undefined) inv.due = dayFrom(input.due, word === "quote" ? "until" : "due");
  if (inv.due < inv.date) throw refuse(word === "quote" ? "The day it holds until is before the day of the quote. Choose a later one." : "It is due before the day of the invoice. Choose a later due date.");
  if (input.note !== undefined) inv.note = textOf(input.note, "The note", TEXT_MAX, true);
  if (input.number !== undefined) {
    const number = textOf(input.number, "The number", NUMBER_MAX);
    if (!number) throw refuse(`Give the ${word} a number, like ${word === "quote" ? "Q-0001" : "2026-001"}.`);
    if (numberKey(number) !== numberKey(was.number) && around.used.has(numberKey(number))) throw refuse(`${number} is used already. Type a number that no ${word} had before.`, "conflict");
    inv.number = number;
  }

  const sums = sumsOf(inv);
  if (inv.discount && "amount" in inv.discount && inv.discount.amount > sums.subtotal) throw refuse("The discount is more than the lines come to.");
  if (sums.subtotal + sums.tax >= MAX_WHOLE * 10 ** digitsOf(inv.currency)) throw refuse("The total is too large to keep. It has to stay below 10 billion.");
  const paid = paidOf(inv);
  if (paid > sums.total) throw refuse(`${plainMoney(paid, inv.currency)} is paid on it already, so it cannot come to less than that.`, "conflict");
  return inv;
}

/** What has to be there before it can go out. */
export function needsBeforeSending(inv: Pick<Invoice, "client" | "lines">, word: "invoice" | "quote" = "invoice"): string | null {
  if (!inv.client.name) return `Say who the ${word} is for first.`;
  if (!inv.lines.length) return `Add a line with what the ${word} is for first.`;
  return null;
}
