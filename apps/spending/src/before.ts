// What was written down before, as a help while a new entry is typed: the same shop with its last amounts, to be used again, and an entry
// that is there already. Pure.
import type { EntryOut } from "./answers";
import { dayInWords } from "./days";
import { oneLine, readEntry, WHAT_MAX } from "./entryText";
import { sameWords } from "./guess";
import { decimalsToShow, toDecimal } from "./money";
import type { Money } from "@mini/sdk/view-money";

/** An earlier entry to use again: what to put into the line, and how it is shown. */
export interface Before { line: string; shown: string; when: string; category: string }

const SHOWN = 3;
const plain = (s: string): string => s.normalize("NFKC").toLowerCase();
const minorOf = (amount: number, money: Money): number => Math.round(amount * 10 ** money.cash.scale);

/** The latest different entries whose words begin with, or hold a word that begins with, `words`. `entries` are newest first. */
export function before(entries: readonly EntryOut[], words: string, money: Money, today: string): Before[] {
  const q = plain(oneLine(words, WHAT_MAX)), out: Before[] = [];
  if (!q) return out;
  for (const e of entries) {
    const what = plain(e.what);
    if (e.moneyBack || !(what.startsWith(q) || what.includes(` ${q}`))) continue;
    const minor = minorOf(e.amount, money), line = `${toDecimal(minor, money.cash).toFixed(decimalsToShow(minor, money.cash, true))} ${e.what}`, read = readEntry(line, money.cash, today);
    // Offered only when the line will be read as exactly that entry: "Flight 3 dec" would take its last words for a day.
    if (!read.ok || read.minor !== minor || read.what !== e.what || read.dated || read.back || out.some((b) => b.line === line)) continue;
    out.push({ line, shown: `${money.say(minor)} ${e.what}`, when: dayInWords(e.date, today), category: e.category });
    if (out.length === SHOWN) break;
  }
  return out;
}

/** An entry with the same words, amount and day as what is typed. */
export const twin = (entries: readonly EntryOut[], typed: { minor: number; what: string; date: string }, back: boolean, money: Money): EntryOut | undefined =>
  entries.find((e) => e.date === typed.date && e.moneyBack === back && minorOf(e.amount, money) === typed.minor && (plain(e.what) === plain(typed.what) || sameWords(e.what, typed.what)));
