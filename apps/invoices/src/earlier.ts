// What was billed before, to be written again: every text that stood on an invoice or a quote once, with the price it had last in one
// currency. The worker collects them, the newest first; the form narrows them down while a description is typed. Pure.
import type { RateOut } from "./answers";
import type { Invoice } from "./invoice";
import { toDecimal } from "./money";
import type { Quote } from "./quote";

export interface EarlierLine {
  what: string;
  /** Of one, the newest in the currency that was asked for. Null: it was only billed in others. */
  price: number | null;
  /** The taxes it had in place of the paper's own. */
  taxes?: RateOut[];
  /** The number and the day of the paper it is from. */
  number: string; date: string;
}
export interface EarlierOut { currency: string; lines: EarlierLine[]; /** How many fit, also those not given. */ count: number }

/** The accents of Latin, Greek and Cyrillic letters, and the vowel points of Hebrew and Arabic, which are mostly left out. In other scripts such a sign is a letter of its own. */
const ACCENTS = /[\u0300-\u036f\u0591-\u05bd\u064b-\u065f\u0670]+/g;
/** As typed, whatever its case, its accents and its spaces. */
export const wordsOf = (s: string): string => s.normalize("NFD").replace(ACCENTS, "").toLowerCase().replace(/\s+/g, " ").trim();

/** `papers` the newest first. */
export function earlierLines(papers: Iterable<Pick<Invoice | Quote, "number" | "date" | "currency" | "lines">>, currency: string): EarlierLine[] {
  const all = new Map<string, EarlierLine>();
  for (const p of papers) for (const l of p.lines) {
    const key = wordsOf(l.what), was = all.get(key), here = p.currency === currency;
    if (!key || (was && (was.price !== null || !here))) continue;
    const line: EarlierLine = { what: l.what, price: here ? toDecimal(l.price, currency) : null, ...(l.taxes ? { taxes: l.taxes.map((t) => ({ name: t.name, rate: t.rate / 1000 })) } : {}), number: p.number, date: p.date };
    // Its place stays that of the last time it was billed, in whatever currency. The tax is that of the paper with the price.
    if (was) { delete was.taxes; Object.assign(was, line); } else all.set(key, line);
  }
  return [...all.values()];
}

/** Those with all the words typed: the ones that begin like it first, then the newest. */
export function fitting<T extends { what: string }>(lines: readonly T[], typed: string, most = Number.POSITIVE_INFINITY): T[] {
  const text = wordsOf(typed), words = text.split(" ");
  if (!text) return lines.slice(0, most);
  const found = lines.flatMap((l) => { const what = wordsOf(l.what); return words.every((w) => what.includes(w)) ? [{ l, rank: what.startsWith(text) ? 0 : ` ${what}`.includes(` ${text}`) ? 1 : 2 }] : []; });
  return found.sort((a, b) => a.rank - b.rank).slice(0, most).map((f) => f.l);
}
