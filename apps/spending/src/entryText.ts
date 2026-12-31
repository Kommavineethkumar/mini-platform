// The entry line: "12.50 lunch", "₹120 auto yesterday", "coffee 3.40", "1.234,50 rent 3 dec". One amount, at the start or the
// end, then what it was for, then perhaps a day. The rule for all of it: a reading that could be wrong is not made. The words
// then stay in the text, or the person is told what to type. Pure.
import { currencyOf, isCurrency, isSmallUnit } from "@mini/types/currencies";
import { addDays, dayOf, isDay, makeDay, monthFromWord } from "./days";
import { amountHelp, type AmountProblem, type Cash, decimalsOf, example, readDigits } from "./money";

export const WHAT_MAX = 120;

/** One line without doubled spaces or control characters, cut at `max`, never in the middle of an emoji: half of one is kept as another sign. */
export const oneLine = (text: string, max: number): string => text.replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, max).replace(/[\uD800-\uDBFF]$/, "").trim();

export type Reading =
  | { ok: true; minor: number; what: string; date: string; dated: boolean; /** Its words say that the money came back. */ back: boolean }
  | { ok: false; help: string };

// ------------------------------------------------------------------ the day at the end

/** Before a day, these make it part of the description: "parking until 3 dec", "gift for yesterday". */
const DOUBT = new Set("for of until till since before after by from to not no like than between and or vs the every each next last".split(" "));
/** A date without a year may be from the end of last year ("28 dec" typed in January), but not from long ago. */
const LAST_YEAR_DAYS = 60;
/** "On the 30th" is one of last month while it is no longer ago than a weekday can be. */
const LAST_MONTH_DAYS = 6;

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const FEW = ["", "", "two", "three", "four", "five", "six"];

/** Takes a day off the end of `text`: today, yesterday, last night, on Monday, 3 days ago, on the 12th, 3 dec, dec 3, 3 dec 2025, 2026-12-03 or 31/12/2026. Null when none is certain. */
export function takeDay(text: string, today: string): { rest: string; date: string } | null {
  const found = (at: number, date: string | null): { rest: string; date: string } | null => {
    if (!date) return null;
    const rest = text.slice(0, at).trim().replace(/[\s,]+on$|^on$|,$/i, "");
    const before = /(\S+)$/.exec(rest)?.[1]?.toLowerCase().replace(/[^\p{L}]/gu, "") ?? "";
    return DOUBT.has(before) ? null : { rest, date };
  };
  const word = /(?:^|\s)((?:the )?day before yesterday|yesterday|last night|today)$/i.exec(text);
  if (word) {
    const said = (word[1] ?? "").toLowerCase();
    return found(word.index, addDays(today, said === "today" ? 0 : /^(?:yesterday|last night)$/.test(said) ? -1 : -2));
  }
  const ago = /(?:^|\s)(\d{1,2}|two|three|four|five|six|a|one) (day|week)s? ago$/i.exec(text);
  if (ago) {
    const said = (ago[1] ?? "").toLowerCase(), n = /^(?:a|one)$/.test(said) ? 1 : FEW.indexOf(said) > 0 ? FEW.indexOf(said) : Number(said);
    return found(ago.index, addDays(today, -n * (ago[2]?.toLowerCase() === "week" ? 7 : 1)));
  }
  // The last one there was: "drinks friday" may be the plan for the next one, and on a Monday "on Monday" could be today or a week ago.
  const weekday = new RegExp(`(?:^|\\s)on (${WEEKDAYS.join("|")}|sun|mon|tues?|wed|thu(?:rs?)?|fri|sat)$`, "i").exec(text);
  if (weekday) {
    const back = (new Date(`${today}T00:00:00Z`).getUTCDay() - WEEKDAYS.findIndex((d) => d.startsWith((weekday[1] ?? "").toLowerCase().slice(0, 3))) + 7) % 7;
    return back === 0 ? null : found(weekday.index, addDays(today, -back));
  }
  const ofMonth = /(?:^|\s)on (?:the )?(\d{1,2})(?:st|nd|rd|th)$/i.exec(text);
  if (ofMonth) {
    const day = Number(ofMonth[1]), date = makeDay(Number(today.slice(0, 4)), Number(today.slice(5, 7)), day);
    if (date && date <= today) return found(ofMonth.index, date);
    // "on the 31st" on the 2nd of January: the one of the month before, when it was only a few days ago.
    const before = addDays(`${today.slice(0, 8)}01`, -1), last = makeDay(Number(before.slice(0, 4)), Number(before.slice(5, 7)), day);
    return found(ofMonth.index, last && last >= addDays(today, -LAST_MONTH_DAYS) ? last : null);
  }
  const iso = /(?:^|\s)(\d{4}-\d\d-\d\d)$/.exec(text);
  if (iso) return found(iso.index, isDay(iso[1]) ? iso[1] : null);

  // "31/12/2026" is one day however it is written. "03/12/2026" can be two, so it stays in the words.
  const figures = /(?:^|\s)(\d{1,2})([./-])(\d{1,2})\2(20\d\d)$/.exec(text);
  if (figures) {
    const [a, b, year] = [Number(figures[1]), Number(figures[3]), Number(figures[4])];
    return a > 12 ? found(figures.index, makeDay(year, b, a)) : b > 12 && figures[2] !== "." ? found(figures.index, makeDay(year, a, b)) : null;
  }

  // "3 dec 25" could be the 3rd or the 25th.
  const unclear = /(?:^|\s)\d{1,2}(?:st|nd|rd|th)?\s+(\p{L}+)\.?\s+\d{1,2}$/u.exec(text);
  if (unclear && monthFromWord(unclear[1] ?? "")) return null;
  const dayFirst = /(?:^|\s)(\d{1,2})(?:st|nd|rd|th)?\s+(\p{L}+\.?)(?:,?\s+(\d{4}))?$/iu.exec(text);
  const monthFirst = /(?:^|\s)(\p{L}+\.?)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?$/iu.exec(text);
  const m = dayFirst ?? monthFirst;
  if (!m) return null;
  const month = monthFromWord((dayFirst ? m[2] : m[1]) ?? "");
  const day = Number(dayFirst ? m[1] : m[2]);
  if (!month) return null;
  if (m[3]) return found(m.index, makeDay(Number(m[3]), month, day));
  const year = Number(today.slice(0, 4));
  const thisYear = makeDay(year, month, day), nextYear = makeDay(year + 1, month, day);
  // In December, "5 jan" is as likely the one about to come as the one almost a year ago.
  if (nextYear && nextYear <= addDays(today, LAST_YEAR_DAYS)) return null;
  if (thisYear && thisYear <= today) return found(m.index, thisYear);
  // A day still to come could mean last year's or the next one: only last winter's is certain.
  const lastYear = makeDay(year - 1, month, day);
  return lastYear && lastYear >= addDays(today, -LAST_YEAR_DAYS) ? found(m.index, lastYear) : null;
}

const ORD = "(?:st|nd|rd|th)?";
/** Ways a day or a month ends a text: "3 dec 25", "30 feb", "dec 30 2026", "jan 2025". Its day and its month are caught. */
const DAY_ENDS: readonly RegExp[] = [
  `(?<d>\\d{1,2})${ORD}\\s+(?<m>\\p{L}+)\\.?,?\\s+(?:\\d\\d|20\\d\\d)`, `(?<d>\\d{1,2})${ORD}\\s+(?<m>\\p{L}+)\\.?`, `(?<m>\\p{L}+)\\.?\\s+(?<d>\\d{1,2})${ORD}(?:,?\\s+20\\d\\d)?`, "(?<m>\\p{L}+)\\.?\\s+20\\d\\d",
].map((day) => new RegExp(`(?:^|\\s)${day}$`, "iu"));
/** Where a day that is not used stands at the end of `text`. Its numbers are no amount while there is another one. */
function dayFrom(text: string): number {
  for (const re of DAY_ENDS) {
    const m = re.exec(text), day = Number(m?.groups?.d ?? 1);
    if (!m || !monthFromWord(m.groups?.m ?? "") || day < 1 || day > 31) continue;
    const words = text.slice(0, m.index).trimEnd().split(" ");
    while (DOUBT.has(words[words.length - 1]?.toLowerCase() ?? "")) words.pop();
    const rest = words.join(" ");
    if (/\d/.test(rest)) return rest.length;
  }
  return text.length;
}
/** "3 dec coffee 4": the 3 is a day, or the amount for something of December. Either way a number at the end is another. */
const dayFirst = (text: string): boolean => {
  // "24.12. lunch 12", as days are written in German: 24.12 is no amount with a point behind it and another number to come.
  const [, day = "", month = ""] = /^(\d{1,2})\.(\d{1,2})\.\s.*\s\d[\d.,'’]*$/u.exec(text) ?? [];
  if (makeDay(2000, Number(month), Number(day))) return true;
  const m = new RegExp(`^(\\d{1,2})${ORD}\\s+(\\p{L}+)\\.?\\s.*\\s\\d[\\d.,'’]*$`, "iu").exec(text);
  return !!m && !!monthFromWord(m[2] ?? "") && Number(m[1]) >= 1 && Number(m[1]) <= 31;
};

// ------------------------------------------------------------------ the amount

const SIGNS = "$€£¥₹₽₺₩₫₴₪₦₱฿₡₲₵₸₮₭₼₾֏؋৳៛";
const OTHER_NAMES: Record<string, readonly string[]> = {
  INR: ["rs.", "rs", "/-", "rupees"], USD: ["dollars"], CAD: ["dollars"], AUD: ["dollars"], NZD: ["dollars"], SGD: ["dollars"], THB: ["บาท", "baht"], RUB: ["руб.", "руб"], BRL: ["reais"], MXN: ["pesos"], PHP: ["pesos"], PKR: ["rs.", "/-", "rupees"], LKR: ["rs.", "/-", "rupees"], NPR: ["rs.", "rupees"], MUR: ["rs.", "rupees"], SEK: ["kr."], NOK: ["kr."], DKK: ["kr."], ISK: ["kr."],
  CHF: ["fr.", "sfr."], CNY: ["元", "rmb", "yuan"], JPY: ["円", "yen"], KRW: ["원"], XOF: ["f cfa", "fcfa"], XAF: ["f cfa", "fcfa"], RWF: ["rf", "frw"], GNF: ["fg"], KWD: ["kd"], BHD: ["bd"], JOD: ["jd"], TND: ["dt"], KES: ["sh"], TZS: ["sh"], UGX: ["sh"], EUR: ["eur", "euro", "euros"], AED: ["dhs", "dh"],
};

/** What may stand beside an amount in this currency. Codes count in capitals only: "try", "all" and "pen" are words too. */
export function ownMarks(cash: Cash): { exact: string[]; loose: string[] } {
  const { symbol } = currencyOf(cash.code);
  return { exact: [cash.code, ...(symbol.length === 1 ? [symbol] : []), ...(symbol.endsWith("$") ? ["$"] : [])], loose: [...(symbol.length > 1 ? [symbol] : []), ...(OTHER_NAMES[cash.code] ?? [])].map((m) => m.toLowerCase()) };
}

/** Marks of languages that put no space between words: "1200円ランチ". */
const NO_SPACE = /^[円元원]$/u;
const letterEnds = (s: string): boolean => /[\p{L}\p{N}]$/u.test(s);
const letterStarts = (s: string): boolean => /^[\p{L}\p{N}]/u.test(s);

/** The mark that ends `before`, touching the number or one space away; "" when there is none. */
function markBefore(before: string, cash: Cash): { mark: string; from: number } | null {
  const near = before.replace(/ $/, "");
  const { exact, loose } = ownMarks(cash);
  // The longest first: "R$" is not a word that ends in R before a "$".
  for (const m of [...exact, ...loose].sort((a, b) => b.length - a.length)) {
    const part = near.slice(-m.length);
    if (part !== m && !(loose.includes(m) && part.toLowerCase() === m)) continue;
    const from = near.length - m.length;
    // A mark made of letters is a word of its own, and a single letter (R, K) touches its number, or begins the line.
    if (/^\p{L}/u.test(m) && letterEnds(near.slice(0, from))) continue;
    if (/^\p{L}$/u.test(m) && near !== before && from > 0) continue;
    return { mark: m, from };
  }
  return null;
}

function markAfter(after: string, cash: Cash): { mark: string; to: number } | null {
  const lead = after.startsWith(" ") ? 1 : 0;
  const near = after.slice(lead);
  const { exact, loose } = ownMarks(cash);
  for (const m of [...exact, ...loose].sort((a, b) => b.length - a.length)) {
    const part = near.slice(0, m.length);
    if (part !== m && !(loose.includes(m) && part.toLowerCase() === m)) continue;
    if (/\p{L}$/u.test(m) && letterStarts(near.slice(m.length)) && !(NO_SPACE.test(m) && !lead)) continue;
    if (/^\p{L}$/u.test(m) && lead) continue;
    return { mark: m, to: lead + m.length };
  }
  return null;
}

/** A sign or a code of another currency beside the number. */
function foreignMark(before: string, after: string): string | null {
  const b = before.replace(/ $/, ""), a = after.replace(/^ /, "");
  const sign = (c: string): string | null => (c && SIGNS.includes(c) ? c : null);
  const code = (s: string | undefined): string | null => (isCurrency(s) ? s : null);
  return sign(b.slice(-1)) ?? sign(a.slice(0, 1)) ?? code(/(?:^|\s)([A-Z]{3})$/.exec(b)?.[1]) ?? code(/^([A-Z]{3})(?=\s|$)/.exec(a)?.[1]);
}

interface Found { start: number; end: number; marked: boolean; digits: string; foreign: string | null; signed: boolean }

/** Every number that stands on its own at the start or the end of the text, or anywhere with a currency beside it. A day from `until` on is passed over. */
function candidates(text: string, cash: Cash, until: number): Found[] {
  const out: Found[] = [];
  for (const m of text.matchAll(/\d[\d.,'’]*|(?<![\p{L}\d])[.,]\d+/gu)) {
    if (m.index >= until) break;
    const digits = m[0].replace(/[.,'’]+$/, "");
    let start = m.index, end = m.index + digits.length;
    const before = markBefore(text.slice(0, start), cash), after = markAfter(text.slice(end), cash);
    if (before) start = before.from;
    if (after) end += after.to;
    // "3 pm lunch 40": a time.
    if (!before && !after && /^ ?[ap]\.?m(?![\p{L}\d])/iu.test(text.slice(end))) continue;
    const signed = /(^|\s)[+\-−]$/.test(text.slice(0, start));
    if (signed) start -= 1;
    const left = text.slice(0, start), right = text.slice(end), touches = !!after && NO_SPACE.test(after.mark) && !/[A-Za-z\d.,:/-]$/.test(left);
    // "7up", "B12", "50%", "2x", "10:30", "1/2" and "12-pack" are words, not amounts.
    if (!touches && (left && !/[\s(]$/.test(left)) || (!touches && right && !/^[\s,;)]|^[.:](\s|$)/.test(right))) {
      const foreign = foreignMark(text.slice(0, m.index), text.slice(m.index + digits.length));
      if (!foreign) continue;
      out.push({ start, end, marked: false, digits, foreign, signed });
      continue;
    }
    const marked = !!before || !!after;
    const foreign = marked ? null : foreignMark(left, right);
    if (marked || foreign || !left.trim() || !text.slice(end, until).replace(/[\s.,;:)]/g, "")) out.push({ start, end, marked, digits, foreign, signed });
  }
  return out;
}

/** Written like a price: 8.40, and in dinars 1.250 as well. */
const looksLikeMoney = (f: Found, cash: Cash): boolean => /[.,]\d\d$/.test(f.digits) || (decimalsOf(cash) === 3 && /[.,]\d{3}$/.test(f.digits));
/** "2 coffees 340" in rupees, yen or Chilean pesos: nothing costs 2, so that is how many. */
const isCount = (first: Found, last: Found, cash: Cash): boolean => (isSmallUnit(cash.code) || decimalsOf(cash) === 0) && /^[1-9]$/.test(first.digits) && Number(last.digits.replace(/\D/g, "")) >= 10;

/** Which number is the amount: one with the currency beside it, else the one at the start, unless only the last has decimals ("2 coffees 8.40") or the first can only be a count. */
function pick(found: Found[], cash: Cash): Found | undefined {
  const own = found.filter((f) => !f.foreign);
  const marked = own.find((f) => f.marked);
  if (marked) return marked;
  const foreign = found.find((f) => f.foreign);
  if (foreign) return foreign;
  const [first] = own;
  const last = own[own.length - 1];
  return first && last && first !== last && !looksLikeMoney(first, cash) && (looksLikeMoney(last, cash) || isCount(first, last, cash)) ? last : first;
}

/** Reads an amount typed in a field of its own: "12.50", "₹120", "120 rs". */
export function readMoney(text: string, cash: Cash): { minor: number } | { help: string } {
  const r = amountIn(tidy(text), cash);
  if ("help" in r) return { help: r.missing ? amountHelp("unclear", cash) : r.help };
  return r.what ? { help: amountHelp("unclear", cash) } : { minor: r.minor };
}

/** The first digit of those that a keyboard for Arabic, Persian, Hindi, Bengali or Thai writes, and the wide ones of Japanese. */
const ZEROS = [0x660, 0x6f0, 0x966, 0x9e6, 0xe50, 0xff10];
const WIDE: Record<string, string> = { "٫": ".", "٬": ",", "，": ",", "．": ".", "￥": "¥", "￦": "₩" };
/** The same number in the digits used here: "１２００", "٥٠" and "५०" are amounts too. */
const plainDigits = (text: string): string => text.replace(/[\u0660-\u0669\u06f0-\u06f9\u0966-\u096f\u09e6-\u09ef\u0e50-\u0e59\uff10-\uff19]/g, (c) => String(c.charCodeAt(0) - (ZEROS.find((z) => c.charCodeAt(0) >= z && c.charCodeAt(0) <= z + 9) ?? 0)))
  .replace(/(?<=\d)[٫٬，．](?=\d)|[￥￦]/g, (c) => WIDE[c] ?? c);

/** Spaces that group digits in pasted text (1 234,50 with a no-break space) become apostrophes; the rest become plain ones. */
const tidy = (text: string): string => oneLine(plainDigits(text).replace(/(\d)[\u00a0\u202f](?=\d{3}(?!\d))/g, "$1'"), 400);

/** "2 lakh" is not 2, and "1.500 lakh" or a "4k screen" would be read wrong: the whole amount is asked for. */
const LARGE = "(?:lakhs?|lacs?|crores?|cr|thousand|million)(?![\\p{L}\\d])";
const IN_WORDS = new RegExp(`^\\s?(?:${LARGE}|k(?=\\s|$))`, "iu"), SHORT = new RegExp(`\\d(?:k(?![\\p{L}\\d])|\\s?${LARGE})`, "iu");
const IN_FULL = "Write the whole amount in figures, like 150000.";
const CAME_BACK = /\b(?:refund(?:s|ed)?|cash ?back|money back)\b/i;

function amountIn(text: string, cash: Cash): { minor: number; what: string } | { help: string; missing?: true } {
  const { name, symbol } = currencyOf(cash.code);
  if (/(^|\s|\p{Sc})\d{1,3}( \d{3})+[.,]\d{1,2}(\s|$)|(^|\p{Sc} ?)\d{1,3}( \d{3})+(\s|$)/u.test(text)) return { help: "Write the amount without spaces, like 1234.50." };
  const f = pick(candidates(text, cash, dayFrom(text)), cash);
  if ((!f || f.foreign) && SHORT.test(text)) return { help: IN_FULL };
  if (f && !f.marked && !f.foreign && f.start === 0 && dayFirst(text)) return { help: `Put the day at the end, like ${example(cash)} lunch 3 dec.` };
  if (!f) return { missing: true, help: `Start with the amount, like ${example(cash)} lunch.` };
  if (f.foreign && ownMarks(cash).exact.includes(f.foreign)) return { help: `Leave a space after the amount, like ${example(cash)} lunch.` };
  if (f.foreign) return { help: `Amounts here are in ${name}. Type it in ${symbol}, without ${f.foreign}.` };
  if (f.signed) return { help: `Leave out the plus or minus. For money back, write refund, like ${f.digits} refund shoes.` };
  if (IN_WORDS.test(text.slice(f.end))) return { help: IN_FULL };
  const r = readDigits(f.digits, cash);
  if ("problem" in r) return { help: amountHelp(r.problem satisfies AmountProblem, cash) };
  const left = text.slice(0, f.start).trim(), right = text.slice(f.end).trim().replace(/^[.,;:)\s-]+/, "");
  const what = [left, right].filter(Boolean).join(" ").replace(/[\s,;:(-]+$/, "").replace(/^for (?=\S)/i, "");
  return { minor: r.minor, what: oneLine(what, WHAT_MAX) };
}

/** The whole line. `today` is the day it counts from, and the day an entry gets when the text names none. */
export function readEntry(raw: string, cash: Cash, today: string = dayOf(new Date())): Reading {
  const text = tidy(raw);
  const day = takeDay(text, today);
  // A day never takes the only number there is: "3 dec" is the amount 3.
  const cut = day && /\d/.test(day.rest) ? day : null;
  const r = amountIn(cut?.rest ?? text, cash);
  return "help" in r ? { ok: false, help: r.help } : { ok: true, ...r, date: cut?.date ?? today, dated: !!cut, back: CAME_BACK.test(r.what) };
}
