// What a text from another app says about a cost: what it was for, how much, in which currency and on which day. It fills in the form,
// and nothing is kept until the person adds the cost. The text is anybody's: it is read as plain text, cut to size, and what is not in
// it or can be read two ways is left empty. The words it knows are mostly English; signs and figures are read in any text. Pure.
import { CURRENCIES } from "@mini/types/currencies";
import { addDays, dayCount, isDay, MONTHS } from "./days";
import { WHAT_MAX } from "./group";
import { digitsOf, MAX_MINOR, readAmount, toDecimal } from "./money";
import type { CostStart } from "./trip";

export interface Sent { text: string; title: string }
/** As much of a text as is read. */
const TEXT_MAX = 10_000;
const TITLE_MAX = 500;
/** Stands where something was taken out, so that the rest keeps its place. */
const GAP = "\uE000";
const gap = (s: string): string => GAP.repeat(s.length);

/** The words that came with an intent (`share.text`, docs/CONTRACT.md § 3.8), or null when there are none. */
export function sentText(given: { intent: string; data: unknown }): Sent | null {
  const { text, title } = (given.data ?? {}) as { text?: unknown; title?: unknown };
  return given.intent === "share.text" && typeof text === "string" && text.trim() ? { text: text.trimStart().slice(0, TEXT_MAX), title: typeof title === "string" ? title.slice(0, TITLE_MAX) : "" } : null;
}

/** Lines end in \n, every other control character is a space, and what only steers how text is drawn is gone. */
const plain = (s: string): string => s.replace(/\r\n?|[\u2028\u2029]/g, "\n").replace(/[\u00AD\u200B\u200E\u200F\u202A-\u202E\u2060-\u2069\uFEFF\p{Co}]/gu, "").replace(/[^\S\n]|(?!\n)\p{Cc}/gu, " ").replace(/ {2,}/g, " ");

// ------------------------------------------------------------------ days

const MONTH = `(${MONTHS.flatMap((m) => [m, m.slice(0, 3), ...(m === "September" ? ["Sept"] : [])]).flatMap((m) => [m, m.toUpperCase()]).join("|")})`;
const NAMED = new RegExp(`\\b(?:(\\d{1,2})(?:st|nd|rd|th|\\.)? (?:of )?${MONTH}|${MONTH}\\.? (\\d{1,2})(?:st|nd|rd|th)?(?![.,:]?\\d))\\b(?:[.,]{0,2} (20\\d\\d)\\b)?`, "g");
const FIGURES = /(?<![\d.,/-])(?:(20\d\d)([-/.])(\d\d)\2(\d\d)|(\d{1,2})([-/.])(\d{1,2})\6(20\d\d|\d\d))(?![./-]?\d)/g;
const TIMES = /\b\d{1,2}(?:[:.]\d\d)? ?[ap](?:m\b|\.m\.)|\b\d{1,2}(?::\d\d){1,2}\b|\b\d{1,2}h\d\d\b/gi;
/** A day without its year is the last one, unless that is so long ago that another was meant. */
const LATELY = 180;

/** Takes the days and times out of a text, and says which day it was when it names one that is plain and not ahead. */
function takeDays(text: string, today: string): { text: string; date?: string } {
  const days = new Set<string>(), year = Number(today.slice(0, 4));
  const day = (y: number, m: number, d: number): string | null => { const s = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`; return isDay(s) ? s : null; };
  /** Taken out only when it is a day at all. Of two ways to read it, neither is plain. */
  const take = (written: string, read: readonly (string | null)[]): string => {
    const real = [...new Set(read.filter((d) => d !== null))], [only] = real;
    if (only && real.length === 1 && only <= today) days.add(only);
    return real.length ? gap(written) : written;
  };
  const rest = text
    .replace(FIGURES, (all, y, _a, m, d, a, mark, b, end) => take(all, y ? [day(Number(y), Number(m), Number(d))] : [day(2000 + (Number(end) % 100), Number(b), Number(a)), mark === "." ? null : day(2000 + (Number(end) % 100), Number(a), Number(b))]))
    .replace(NAMED, (all, before, one, other, after, y) => {
      const m = MONTHS.findIndex((x) => x.slice(0, 3).toLowerCase() === (one ?? other).slice(0, 3).toLowerCase()) + 1, on = (at: number): string | null => day(at, m, Number(before ?? after));
      const last = [on(year), on(year - 1)].find((d) => d && d <= today && dayCount(today) - dayCount(d) <= LATELY);
      return y ? take(all, [on(Number(y))]) : last ? take(all, [last]) : on(2000) ? gap(all) : all;
    })
    .replace(/\b(?:(yesterday)|today)(?:['’]s)?\b/gi, (all, was) => take(all, [was ? addDays(today, -1) : today]))
    .replace(TIMES, gap);
  const [date] = days;
  return { text: rest, ...(date && days.size === 1 ? { date } : {}) };
}

// ------------------------------------------------------------------ amounts

/** Codes that are words as well: "COFFEE CUP 3.50" on a receipt is not in Cuban pesos. */
const WORDS = new Set("ALL BAM BOB COP CUP GEL LAK MAD MOP PEN PHP SOS TOP TRY".split(" "));
/** What people write besides a currency's own sign and code. */
const ALSO = "US$ USD|A$ AUD|AU$ AUD|CA$ CAD|C$ CAD|NZ$ NZD|S$ SGD|Kr DKK NOK SEK ISK|Rs INR|rs INR|RS INR|euro EUR|euros EUR|dollar USD|dollars USD|pounds GBP|rupees INR|yen JPY";
/** Which one is meant by a sign that several share, when it is not the group's own. The others stay open. */
const USUAL: Record<string, string> = { $: "USD", "£": "GBP", "¥": "JPY", Rs: "INR" };
const MARKS = new Map<string, Set<string>>();
const mark = (sign: string, code: string): void => { MARKS.set(sign, (MARKS.get(sign) ?? new Set()).add(code)); };
for (const { code, symbol } of CURRENCIES) { mark(symbol, code); mark(code, code); if (!WORDS.has(code)) mark(code.toLowerCase(), code); }
for (const row of ALSO.split("|")) { const [sign = "", ...codes] = row.split(" "); for (const c of codes) mark(sign, c); }
const ANY = [...MARKS.keys()].sort((a, b) => b.length - a.length).map((s) => s.replace(/[$/]/g, "\\$&")).join("|");
const BEFORE = new RegExp(`(?:^|[^\\p{L}])(${ANY})[.:]?( ?)$`, "u"), AFTER = new RegExp(`^( ?)(${ANY})(?!\\p{L})`, "u");
const NEAR = 14;

const NUMBER = /\d{1,3}(?: \d{3})+(?!\d)(?:[.,]\d{1,2}(?!\d))?|\d[\d.,'’]*\d|\d/g;
/** What stands before a number that is no amount: part of a word, a range or a date, taken off, times, or the number of something. */
const NOT_AFTER = /[\p{L}\d_#*@/+.,'’−-]$|(?:^|[ \d])[x×*@] $|\b(?:no|nr|ref|order|invoice|booking|pin|code|id|vat|tel|phone|mobile|ending|ending in)[.:]? ?#?$/iu;
/** "₹2 lakh": the word after a number that says how many times it. "Cr" could be crore or credit, so with it nothing is sure. */
const TIMES_WORDS = /^ ?(lakhs?|lacs?|crores?|cr|thousand|million|mn|billion|bn)(?!\p{L})/iu;
const HOW_MANY: Record<string, number> = { lakh: 1e5, lac: 1e5, crore: 1e7, thousand: 1e3, million: 1e6, mn: 1e6, billion: 1e9, bn: 1e9 };
const NOT_BEFORE = /^(?: ?k(?!\p{L})|\p{L}|\p{No}|['’]\p{L}|[-−/:]\d| ?%| ?[x×*] ?\d)/iu;
/** The price of one of them, not what was paid. What something costs a month is. */
const EACH = /^ ?(?:each|apiece|per(?! (?:month|year))|p\.?p|a (?:head|person|night|day)|\/ ?(?!mo|ye|yr)\p{L}+)(?!\p{L})/iu;
const UNIT = /^ ?(?:people|persons?|guests?|nights?|days?|weeks?|months?|hours?|hrs?|min(?:ute)?s?|km|miles?|kg|g|ml|cl|l|ft|pcs|items?|tickets?|stars?|x|×)(?!\p{L})/iu;
const TOTAL = /(?<!\p{L})(grand total|amount due|balance due|amount paid|(?<!sub[- ]|sous[- ])(?:total|totale|totaal|gesamt|gesamtbetrag|summe|suma|razem|celkem))(?!\p{L})(?! (?:savings?|saved|discount|tax|vat|gst|tip)\b)/iu;
/** A line that counts what was bought: a bare number in it is no amount. */
const COUNTS = /(?<!\p{L})(?:total (?:(?:no\.?|number) of )?(?:items?|qty|quantity|pcs|pieces|articles?|units?)|(?:items?|qty|quantity|pcs|pieces|articles?|units?) total)(?!\p{L})/iu;
/** Money that came back: what was handed over is more than what it cost. */
const CHANGE = /^\W*(?:change|cash back|rückgeld|wisselgeld|rendu|resto)(?!\p{L})/imu;
const HANDED = /^amount paid/i;
const STRONG = /^(?:grand|amount|balance)/i;
const PARTIAL = /\b(?:excl|before|without|net)\b/i;

/** `code` is null when a sign could mean several currencies. `line`, `at` and `end`: where it stands, with its sign. */
interface Found { line: number; at: number; end: number; raw: string; minor: number; code?: string | null; /** Written the way amounts are, like 12.50 or 1,250. */ neat: boolean }

function amountsIn(lines: readonly string[], home: string, today: string): Found[] {
  const small = lines.some((l) => /\p{Ll}/u.test(l)), thisYear = Number(today.slice(0, 4));
  const codeOf = (sign: string | undefined): string | null | undefined => {
    const its = sign && MARKS.get(sign);
    if (!its || (WORDS.has(sign) && !small && sign !== home) || (/^[A-Z]$/.test(sign) && !its.has(home))) return undefined;
    return its.has(home) ? home : USUAL[sign] ?? (its.size === 1 ? [...its][0] : null);
  };
  return lines.flatMap((l, line) => [...l.matchAll(NUMBER)].flatMap((m): Found[] => {
    const [raw] = m, start = m.index, word = TIMES_WORDS.exec(l.slice(start + raw.length, start + raw.length + NEAR)), stop = start + raw.length + (word?.[0].length ?? 0), before = l.slice(Math.max(0, start - NEAR), start), after = l.slice(stop, stop + NEAR);
    // A sign between two numbers belongs to the one it touches.
    const b = BEFORE.exec(before), a = AFTER.exec(after), left = b && !(b[2] && /^\d/.test(b[0])) ? codeOf(b[1]) : undefined, right = a && !(a[1] && /^\d/.test(after.slice(a[0].length))) ? codeOf(a[2]) : undefined;
    const at = left === undefined ? start : start - (b?.[0].replace(/^[^\p{L}\p{Sc}]/u, "").length ?? 0), end = right === undefined ? stop : stop + (a?.[0].length ?? 0);
    // "$40 CAD": the code says more than the sign.
    let code = right !== undefined && (left === undefined || /[A-Z]{3}$/i.test(a?.[2] ?? "")) ? right : left;
    if (code === undefined && (/\p{Sc}$/u.test(before) || /^\p{Sc}/u.test(after))) code = null;
    const head = l.slice(Math.max(0, at - NEAR), at), tail = l.slice(end, end + NEAR), signed = code !== undefined;
    if (NOT_BEFORE.test(tail) || EACH.test(tail) || (signed ? /[-−\d]$/.test(head) || /(?:^|[ \d])[x×*@] ?$/i.test(head) : NOT_AFTER.test(head) || UNIT.test(tail))) return [];
    const read = readAmount(raw, code ?? home);
    if (word) {
      // "1.250 lakh" is one and a quarter to some and over a thousand to others.
      if (/^[1-9]\d{0,2}\.\d{3}$/.test(raw) && digitsOf(code ?? home) !== 3) return [];
      const minor = "minor" in read ? read.minor * (HOW_MANY[(word[1] ?? "").toLowerCase().replace(/s$/, "")] ?? 0) : 0;
      return minor > 0 && minor <= MAX_MINOR ? [{ line, at, end, raw: String(toDecimal(minor, code ?? home)), minor, neat: true, ...(code === undefined ? {} : { code }) }] : [];
    }
    const neat = /\d[.,' ’]\d{3}(?!\d)/.test(raw) || (digitsOf(code ?? home) > 0 && new RegExp(`[.,]\\d{${digitsOf(code ?? home)}}$`).test(raw));
    if (!("minor" in read)) return [];
    // A long number, one with a 0 in front and a year near this one are no amounts on their own.
    if (!signed && !neat && (/^0|^\d{8}/.test(raw) || Math.abs(Number(raw) - thisYear) <= 1)) return [];
    // "Beer 3 120" can be 3 beers.
    if (!signed && / \d{3}$/.test(raw)) code = null;
    return [{ line, at, end, raw, minor: read.minor, neat, ...(code === undefined ? {} : { code }) }];
  }));
}

/** The one amount among these: one with a sign before one that is written like money, before any. Null when there are several. */
function oneOf(all: readonly Found[]): Found | null | undefined {
  const its = [all.filter((f) => f.code !== undefined), all.filter((f) => f.neat), all].find((some) => some.length) ?? [], [first] = its;
  return first && its.some((f) => f.minor !== first.minor || f.code !== first.code) ? null : first;
}

/** What the lines that say "total" come to: the number after the word, before it, or on the next line. */
function totalOf(lines: readonly string[], found: readonly Found[]): Found | null | undefined {
  const back = lines.some((l) => CHANGE.test(l)), said = lines.flatMap((l, line) => { const m = PARTIAL.test(l) ? null : TOTAL.exec(l); return m && !(HANDED.test(m[0]) && back) ? [{ line, at: m.index, strong: STRONG.test(m[0]) }] : []; });
  const its = said.flatMap(({ line, at, strong }) => {
    const here = found.filter((f) => f.line === line), after = here.filter((f) => f.at > at);
    const one = oneOf(after.length ? after : here.length ? here : found.filter((f) => f.line === line + 1));
    return one === undefined ? [] : [{ one, strong }];
  });
  const best = (its.some((t) => t.strong) ? its.filter((t) => t.strong) : its).map((t) => t.one);
  return best.includes(null) ? null : oneOf(best.flatMap((f) => f ?? []));
}

// ------------------------------------------------------------------ what it was for

const PAID = new RegExp(`^(?:(?:i|we|you)(?:['’]ve| have)? )?(?:just )?(?:paid|spent)(?!\\p{L})(?: |${GAP})*(?:(?:for|on|at|to) )?(?:(?:the|an?) )?`, "iu");
// Each space has one way to be read, here and in an address below: with two, a long row of them takes for ever.
const JOINED = new RegExp(`(?:(?<!\\p{L})(?:was|is|were|costs?|came to|comes to|for|at|on|in|of|about|around|only|just|total) |(?<![\\p{L}\\d])\\d{1,2} ?(?:to|[–-])|[ ,;:=(~–—-])*${GAP}+(?: ?(?:/-|/ ?\\p{L}+|per \\p{L}+))?[ ,;:=)–—-]*`, "giu");
/** Longer than any name of a cost, with what is taken out of it. */
const PIECE = 600;

/** A piece of the text as the name of a cost: without what was read from it, "I paid" and the marks of a list. "" when nothing is left. */
function nameFrom(piece: string): string {
  const t = piece.slice(0, PIECE).replace(/^[\s>#•|=*+–—-]+(?:\[[ xX]?\] )?/, "").replace(PAID, "").replace(JOINED, " ").replace(/[*`|]+|(?<![\p{L}\d])_+|_+(?![\p{L}\d])/gu, " ").replace(/ {2,}/g, " ").replace(/^[\s,;:.)–—-]+|[\s,;:.!?(=–—-]+$/g, "");
  const cut = t.length > WHAT_MAX ? t.slice(0, WHAT_MAX + 1).replace(/\s+\S*$/, "").slice(0, WHAT_MAX).replace(/[\uD800-\uDBFF]$/, "") : t;
  return /\p{L}/u.test(cut) && !/^(?:it|this|that)$/i.test(cut) ? cut.charAt(0).toUpperCase() + cut.slice(1) : "";
}
const SENTENCE = new RegExp(`(?<=(?:\\p{L}{3}|\\d\\d|${GAP})[.!?]) (?=[\\p{Lu}\\p{Sc}${GAP}])`, "gu");
/** The sentence of a line that a place is in. */
function sentenceAt(line: string, at: number): string {
  let from = 0;
  for (const m of line.matchAll(SENTENCE)) { if (m.index >= at) return line.slice(from, m.index); from = m.index + 1; }
  return line.slice(from);
}

/** `home`: the currency of the group the cost is for. A sign that others share as well means that one. */
export function fromText({ text, title }: Sent, home: string, today: string): CostStart {
  const { text: rest, date } = takeDays(plain(text.slice(0, TEXT_MAX)).replace(/\bhttps?:\/\/\S+|\bwww\.\S+|[^\s@]{1,64}@[^\s@.]+\.[^\s@]+/gi, gap), today);
  // The number of a list's item, and a phone number: a plus in front, or a long row of short numbers.
  const lines = rest.replace(/^\d{1,2}[.)] /gm, gap).replace(/(?<![\p{L}\d.,])(?:\+|00)\d[\d ().-]{6,}\d/gu, gap).replace(/(?<![\p{L}\p{Sc}\d.,])\(?\d{2,5}\)?(?:[ -]\d{2,5})+(?![\d.,])/gu, (s) => (s.replace(/\D/g, "").length >= 9 ? gap(s) : s)).split("\n");
  const found = amountsIn(lines, home, today).filter((f) => f.code !== undefined || f.neat || !COUNTS.test(lines[f.line] ?? "")), total = totalOf(lines, found), one = total === undefined ? oneOf(found) : total;
  // A sign that could be several currencies says that this is not simply the group's.
  const sum = one && one.code !== null ? one : null;
  const named = lines.map((l, i) => (one && one.line === i ? l.slice(0, one.at) + gap(l.slice(one.at, one.end)) + l.slice(one.end) : l)).map((l) => (total ? l.replace(TOTAL, gap) : l));
  // On a receipt the name of the place stands at the top; elsewhere the words are around the amount.
  const near = total ? undefined : one ?? (found[0]?.line === 0 ? found[0] : undefined);
  const what = [...(near ? [sentenceAt(named[near.line] ?? "", near.at)] : []), ...named.map((l) => sentenceAt(l, 0)), plain(title).replace(/\n/g, " ")].map(nameFrom).find(Boolean) ?? "";
  return { what, ...(sum ? { amount: sum.raw } : {}), ...(sum?.code ? { currency: sum.code } : {}), ...(date ? { date } : {}) };
}
