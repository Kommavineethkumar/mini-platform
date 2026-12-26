// What a column's name says about it: its words, what a person might call it, and whether it names a thing rather than counting
// one. Shared by the starters, which must not ask about an invoice number, and by the reader of plain words.
import type { Sheet } from "../types";
import { once, wordsOf } from "./cells";
import { canAdd } from "./fits";
import { ROW_OF } from "./lexicon";

/** "orderDate", "order_date" and "Order Date" are all "order date". */
export const splitName = (name: string): string[] =>
  name.replace(/([\p{Ll}\d])(\p{Lu})/gu, "$1 $2").replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, "$1 $2").toLowerCase().replace(/['’]/g, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);

const ODD: Record<string, string> = { people: "person", children: "child", men: "man", women: "woman", staff: "staff", status: "status", expenses: "expense", purchases: "purchase", invoices: "invoice", prices: "price", sales: "sale", places: "place", courses: "course", houses: "house", houres: "hour", series: "series", news: "news", gas: "gas", bus: "bus", address: "address", business: "business", class: "class" };
/** One and many are the same word: "categories" and "category", "boxes" and "box". */
export function single(w: string): string {
  if (Object.hasOwn(ODD, w)) return ODD[w];
  if (w.length < 4 || /(ss|us|is)$/.test(w)) return w;
  if (w.endsWith("ies")) return w.length > 4 ? `${w.slice(0, -3)}y` : w.slice(0, -1);
  if (/(ch|sh|x|ss|zz)es$/.test(w)) return w.slice(0, -2);
  return w.endsWith("s") ? w.slice(0, -1) : w;
}

const has = (sheet: Sheet, col: number, words: RegExp): boolean => splitName(sheet.columns[col].name).some((w) => words.test(single(w)));

const ID_WORDS = /^(id|uid|uuid|guid|code|sku|ref|reference|zip|postcode|postal|pin|phone|mobile|tel|telephone|fax|iban|account|isbn|vin|barcode|email|mail|url|link|website|address|password)$/;
const NUMBER_WORDS = /^(no|nr|number|num)$/;
/** Whether a column names one thing (an order number, a phone number, an e-mail) rather than says something many rows share. */
export const isId = (sheet: Sheet, col: number): boolean => once(sheet, `id:${col}`, () => {
  const c = sheet.columns[col], words = splitName(c.name), last = words[words.length - 1] ?? "";
  if (/^#|#$/.test(c.name.trim()) || words.some((w) => ID_WORDS.test(single(w)))) return true;
  if (NUMBER_WORDS.test(last) && !(c.kind === "number" && c.adds)) return true;
  return false;
});

const QUALITY = /^(mark|score|grade|rating|star)$/;
/** The one column that says how good something was: a mark, a score, a rating. What is best goes by it, and not by hours or absences. */
export const qualityOf = (sheet: Sheet): number | null => { const all = sheet.columns.flatMap((c, i) => c.kind === "number" && has(sheet, i, QUALITY) ? [i] : []); return all.length === 1 ? all[0] : null; };

/** A column that numbers what each row is: "Order" with 1001, 1002 and on. */
export const isRowNumber = (sheet: Sheet, col: number): boolean => { const c = sheet.columns[col]; return isId(sheet, col) || (c.kind === "number" && !c.adds && !c.look.percent && splitName(c.name).some((w) => ROW_OF.has(single(w)))); };

const MONEY = /^(amount|total|cost|price|paid|spent|spend|spending|fee|value|revenue|income|sale|expense|payment|budget|debit|credit|charge|bill|salary|wage|pay|earning|profit|tax|vat|subtotal|withdrawal|deposit|turnover|money)$/;
/** Money, by the sign in its cells or by its name. */
export const isMoneyColumn = (sheet: Sheet, col: number): boolean => {
  const c = sheet.columns[col];
  return canAdd(c) && (/\p{Sc}/u.test(c.look.prefix + c.look.suffix) || has(sheet, col, MONEY));
};
/**
 * A column of money that cannot be added up: every cell waits for a formula to be worked out, or they are in several currencies.
 * Whoever asks for "the total" means it, and must not be given the pieces instead.
 */
export const isLostMoney = (sheet: Sheet, col: number): boolean => {
  const c = sheet.columns[col];
  if (canAdd(c) || c.look.percent || isId(sheet, col) || !has(sheet, col, MONEY)) return false;
  return c.kind === "number" || (c.kind === "text" && sheet.rows > 0 && spread(sheet, col).filled === 0);
};
const LEVEL_WITHOUT_UNIT = /^(price|cost|rate|level|value)$/;
const LEVEL = /^(price|rate|rating|score|age|balance|temperature|temp|grade|mark|height|weight|speed|percent|percentage|satisfaction|level|margin|discount|each|unit)$/;
const PIECES = /^(quantity|qty|unit|piece|stock)$/;
/** How many pieces a row stands for. */
export const isPieces = (sheet: Sheet, col: number): boolean => canAdd(sheet.columns[col]) && has(sheet, col, PIECES) && !has(sheet, col, LEVEL_WITHOUT_UNIT);
/**
 * Adding these up is possible and pointless: a price each, a balance, an age, a mark out of ten. So is a cost beside a number
 * of pieces, which is most likely the cost of one.
 */
export const isLevel = (sheet: Sheet, col: number): boolean => !has(sheet, col, /^(total|subtotal)$/) && (has(sheet, col, LEVEL)
  || (has(sheet, col, /^(cost|value)$/) && sheet.columns.some((_, i) => i !== col && isPieces(sheet, i))));

/** A column that says of each row whether money came in or went out, with its word for going out. */
export const outgoing = (sheet: Sheet): { col: number; value: string } | null => once(sheet, "outgoing", () => {
  for (let col = 0; col < sheet.columns.length; col++) {
    if (sheet.columns[col].kind !== "text") continue;
    const { folds, labels } = wordsOf(sheet, col);
    if (folds.length < 3 || folds.length > 8) continue;
    const out = folds.findIndex((f) => /^(expenses?|expenditure|out|outgoings?|debits?|withdrawals?|spending|spent|money out)$/.test(f));
    if (out > 0 && folds.some((f) => /^(incomes?|in|incoming|credits?|deposits?|earnings?|money in)$/.test(f))) return { col, value: labels[out] };
  }
  return null;
});

const WHO = /^(person|name|who|employee|staff|customer|client|member|assignee|owner|attendee|student|rep|salesperson|seller|buyer|colleague|guest|volunteer|user|author|teacher|player|patient|driver|payer|agent|worker|participant|respondent)$/;
/** A column of people, for "who" and "which people". */
export const isWho = (sheet: Sheet, col: number): boolean => {
  const c = sheet.columns[col], words = splitName(c.name).map(single);
  return c.kind === "text" && !isId(sheet, col) && (words.some((w) => WHO.test(w)) || /\bby$/.test(c.name.toLowerCase().trim())) && !words.some((w) => /^(company|product|item|file|event|project|team|street|city)$/.test(w));
};

/** How many different things a column says, and in how many cells. */
export const spread = (sheet: Sheet, col: number): { different: number; filled: number } => {
  const { folds, counts } = wordsOf(sheet, col);
  return { different: folds.length - 1, filled: sheet.rows - counts[0] };
};
