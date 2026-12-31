// The fields of an entry as an action is given them: checked, and refused in words that say what is wanted. Pure, but for a new id.
import { type Book, findCategory, visible } from "./book";
import { oneLine } from "./entryText";
import { type Cash, fromDecimal, MAX_WHOLE } from "./money";
import { refuse } from "./store";
import { currencyOf } from "@mini/types/currencies";

export const newId = (kind: string): string => `${kind}_${crypto.randomUUID().replaceAll("-", "").slice(0, 14)}`;

export function needId(v: unknown): string {
  if (typeof v !== "string" || !v.trim()) throw refuse("id is needed: spending.search.v1 and spending.month.v1 give each entry's id.");
  return v.trim();
}

/** `refunds`: whether what is written down can be money back. */
export function amountOf(v: unknown, cash: Cash, refunds = true): number {
  const { name, digits } = currencyOf(cash.code);
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) throw refuse(`amount must be a number above 0, like 12.5.${refunds ? " For a refund, keep it above 0 and set moneyBack." : ""}`);
  if (v >= MAX_WHOLE) throw refuse("That amount is too large to keep. Give one below 10 billion.");
  // An amount kept in a currency with more decimals may still have them, so it can be saved again unchanged.
  const minor = fromDecimal(v, cash) ?? (Math.abs(v * 10 ** cash.scale - Math.round(v * 10 ** cash.scale)) < 1e-4 ? Math.round(v * 10 ** cash.scale) : null);
  if (minor === null) throw refuse(`amount has more decimals than ${name} have (${digits}).`);
  if (minor <= 0) throw refuse("amount must be a number above 0, like 12.5.");
  return minor;
}

export function textOf(v: unknown, field: string, max: number): string {
  if (typeof v !== "string") throw refuse(`${field} must be text.`);
  const t = oneLine(v, max + 1);
  if (t.length > max) throw refuse(`${field} can be up to ${max} characters.`);
  return t;
}

/** A category by name. A hidden one is not for new entries, but one that was written before may have it, or go back to it. */
export function categoryOf(v: unknown, book: Book, hiddenToo = false): string {
  const found = typeof v === "string" ? findCategory(book, v) : undefined;
  if (found && (!found.hidden || hiddenToo)) return found.id;
  throw refuse(`There is no category “${String(v)}”. Use one of these: ${visible(book).map((c) => c.name).join(", ")}.`);
}
