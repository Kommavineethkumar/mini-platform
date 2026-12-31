// Several lines of work at once: pasted into the first box of an invoice, or handed over by another app with "Make an invoice"
// (`share.text`): a list in a note, rows of a table, an event. Each line of words becomes a line of the invoice. A number is only read as a
// price where the words leave no doubt ("Logo design: 400", "3 x 80", a sign, a column of its own), since a wrong amount on an invoice is
// worse than an empty box: "Phase 2" and "Hosting 120" stay words. Somebody else may have written them, so they are cut to size. Pure.
import { LINES_MAX, WHAT_MAX } from "./invoice";
import { readAmount, readQuantity } from "./money";

export interface PastedLine { what: string; quantity: string; price: string }

const TEXT_MAX = 50_000;
const SIGN = "(?:[€$£¥₹₩₺₽₪]|(?:US|A|C|NZ|S|HK)\\$|Rs\\.?|CHF|[A-Z]{3}(?=\\s?\\d))", NUM = "(?:\\d{1,3}(?: \\d{3})+(?:[.,]\\d{1,2})?(?!\\d)|\\d(?:[\\d.,'’\\u00a0\\u202f]*\\d)?)", END = "(?:\\s?(?:€|£|¥|₹|zł|kr|Kč|[A-Z]{3}))";
const AMOUNT = `(?:${SIGN}\\s?)?${NUM}${END}?`;
/** An amount that is plainly money by itself: with a sign or a code, or with cents. */
const MONEY = `(?:${SIGN}\\s?${NUM}|${NUM}${END}|\\d[\\d.,'’]*[.,]\\d{2})`;
const COUNT = "\\d{1,6}(?:[.,]\\d{1,3})?", UNIT = "h|hrs?|hours?|days?|weeks?|months?|pcs?|pieces?|items?|lessons?|sessions?|nights?|pages?|words?|km|miles?";
const GAP = "\\s*(?:[:;|,=–—-]\\s*)?";
/** After the price of one: a bracket, and what it comes to. */
const CLOSE = `\\s*\\)?(?:\\s*=\\s*${AMOUNT})?$`;
/** What stands between the words and a price without a sign. After a digit a comma or a colon belongs to the number or the time: "1,200", "10:30". */
const BEFORE_PRICE = "(?:(?<!\\d)\\s*[:;,|]\\s*|\\s*=\\s*|\\s+[–—-]+\\s*|\\s*\\.{2,}\\s*)";
/** "3 x 400", "2 days @ €450 = €900". */
const TIMES = new RegExp(`^(.*?)${GAP}\\(?\\s*(${COUNT})\\s*(${UNIT})?\\s*[xX×*]\\s*(${AMOUNT})${CLOSE}`);
/** "12 h at 80", "3 @ €80". Only with what is counted, or a sign: "lunch for 3 at 12" is a time. */
const EACH = new RegExp(`^(.*?)${GAP}\\(?\\s*(?:(${COUNT})\\s*(${UNIT})\\s*(?:@|at\\b|à)\\s*(${AMOUNT})|(${COUNT})\\s*(?:@|at\\b|à)\\s*(${MONEY}))${CLOSE}`);
/** "3 x Logo design, 400". */
const FIRST = new RegExp(`^(${COUNT})\\s*[xX×]\\s+(\\D.*?)(?:${BEFORE_PRICE}(${AMOUNT})|\\s+(${MONEY}))?$`);
/** "Logo design, 3, 400": with a space after each comma, or it may be one number. */
const COMMAS = new RegExp(`^(.*\\D)[,;]\\s+(${COUNT})[,;]\\s+(${AMOUNT})$`);
const PRICED = new RegExp(`^(.+?)(?:${BEFORE_PRICE}(${AMOUNT})|\\s+(${MONEY}))$`);
const YEAR = /^(?:19|20)\d\d$/;
/** "Phase 1 200 €": with only a space before it, this is 1,200, or 200 for phase 1. */
const SPACED = /^\d{1,3} \d/;
/** "Discount: -50", "Discount -50", "(-€50)": what is taken off is no price. A dash between spaces, "Logo - 400", only stands between. */
const BELOW_ZERO = new RegExp(`(?:^|[:;,|=(]\\s*|\\s)[-−](?:(?<=[:;,|=(]\\s*[-−])\\s)?(?:${SIGN}\\s?)?${NUM}${END}?\\s*\\)?$`);
const SUM = /^(?:sub\s?-?total|total|grand total|balance(?: due)?|amount due)\b[^\p{L}]*$/iu;

/** Without the marks that a note puts before a line or round a part of it. */
const bare = (line: string): string => line.replace(/^\s*(?:(?:#{1,6}|>|[-*+•–]|\d{1,3}[.)])\s+)+(?:\[[ xX]\]\s+)?/, "").replace(/(\*\*|__|`)(\S(?:.*?\S)?)\1/g, "$2").trim();
const isBullet = (line: string): boolean => /^\s*(?:[-*+•]|\d{1,3}[.)])\s+\S/.test(line);
const hasWords = (s: string): boolean => /\p{L}/u.test(s);
const words = (s: string): string => s.replace(/\s+/g, " ").replace(/^[\s,;:|–—-]+|[\s,;:|(–—-]+$/g, "").slice(0, WHAT_MAX);

export function readPasted(text: string, code: string): PastedLine[] {
  /** The amount as it goes in the box, or null when it is no number. One in another currency keeps its sign, and the box then says so. */
  const amount = (raw: string | undefined): string | null => {
    const t = raw?.trim().replace(/\/-$/, "").replace(/[\u00a0\u202f]/g, " ");
    if (!t) return null;
    const own = new RegExp(`^(?:${SIGN}\\s?)?(${NUM})${END}?$`).exec(t)?.[1] ?? t;
    return "value" in readAmount(t, code) ? own : own !== t && "value" in readAmount(own, code) ? t : null;
  };
  const count = (raw: string | undefined): string | null => (raw && "value" in readQuantity(raw) ? raw : null);
  const line = (what: string, price: string | null, quantity: string | null = null): PastedLine | null => (hasWords(what) ? { what: words(what), quantity: quantity ?? "1", price: price ?? "" } : null);

  /** A row of a table: the words, then how many and the price of one, or only the price. What they come to is worked out here. */
  function row(cells: string[]): PastedLine | null {
    const at = cells.findIndex((c) => hasWords(c) && amount(c) === null), numbers = cells.slice(at + 1).filter((c) => amount(c) !== null || count(c) !== null), [a, b] = numbers;
    const what = cells[at];
    if (what === undefined) return null;
    const off = cells.slice(at + 1).find((c) => BELOW_ZERO.test(c));
    if (off !== undefined) return line(`${what} ${off}`, null);
    return b === undefined || a === b ? line(what, amount(a)) : line(what, amount(b), count(a));
  }
  function one(raw: string): PastedLine | null {
    if (raw.includes("\t")) return row(raw.split("\t").map((c) => c.trim()).filter(Boolean));
    const s = bare(raw).replace(/\/-$/, "");
    if (BELOW_ZERO.test(s)) return line(s, null);
    const each = EACH.exec(s), times = TIMES.exec(s) ?? (each && [each[0], each[1], each[2] ?? each[5], each[3], each[4] ?? each[6]]), first = FIRST.exec(s), commas = COMMAS.exec(s), priced = PRICED.exec(s);
    if (times && amount(times[4]) !== null && hasWords(times[1] ?? "")) return line(times[3] ? `${words(times[1] ?? "")} (${times[3]})` : times[1] ?? "", amount(times[4]), count(times[2]));
    if (first && hasWords(first[2] ?? "")) return line(first[2] ?? "", amount(first[3] ?? first[4]), count(first[1]));
    if (commas && amount(commas[3]) !== null) return line(commas[1] ?? "", amount(commas[3]), count(commas[2]));
    // "The site, 2026" says which year.
    if (priced && !YEAR.test(priced[2] ?? "") && !SPACED.test(priced[3] ?? "") && amount(priced[2] ?? priced[3]) !== null) return line(priced[1] ?? "", amount(priced[2] ?? priced[3]));
    return line(s, null);
  }
  const found = text.slice(0, TEXT_MAX).split(/\r?\n/).filter((l) => l.trim()).map((raw) => ({ table: raw.includes("\t"), line: one(raw) }));
  const some = found.some((f) => f.line?.price);
  // A sum under the lines, and the names over the columns, are no work of their own.
  return found.flatMap(({ table, line: l }) => (!l || SUM.test(l.what) || (some && table && !l.price && l.quantity === "1" && !BELOW_ZERO.test(l.what)) ? [] : [l])).slice(0, LINES_MAX);
}

/** Whether what is pasted into one box is meant for several: more than one line, or a row of a table. */
export const isSeveral = (text: string): boolean => text.includes("\t") || text.trim().split(/\r?\n/).filter((l) => l.trim()).length > 1;

/** What another app hands over, as the first lines of a new invoice; null when it is no hand-off of words. */
export function sentLines(params: unknown, code: string): PastedLine[] | null {
  const { intent, data } = (params ?? {}) as { intent?: unknown; data?: { text?: unknown; title?: unknown } | null };
  if (intent !== "share.text" || typeof data?.text !== "string") return null;
  const title = typeof data.title === "string" ? words(data.title) : "", text = data.text.slice(0, TEXT_MAX), all = readPasted(text, code), priced = all.filter((l) => l.price);
  // A list by itself is what was done, the lines without a price too. An event's own words begin with when it is, so there the name says it.
  if (isBullet(text.trimStart())) return all;
  if (priced.length) return priced;
  const name = title || (all[0]?.what ?? "");
  return name ? [{ what: name, quantity: "1", price: "" }] : [];
}
