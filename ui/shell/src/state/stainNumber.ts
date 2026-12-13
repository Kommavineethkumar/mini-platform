// Stain in the shell, card and routing numbers however their digits are separated (Labs, off by default; round two hundred
// and twelve). A copy of the reading in the Agent's apps/agent/src/core/stain-number.ts, as ./stainAmount.ts is of its
// amounts: the shell shares no package with the Agent. A change to one belongs in both.
//
// The rule: written as digits with any common separators between them (spaces, no-break and thin spaces, hyphens and
// dashes, dots, slashes, underscores, alone or mixed; look-alike digits and fullwidth signs read as ASCII), 13 to 19 digits
// that pass the Luhn check are a card number; 9 digits that pass the ABA routing check, all in one or in three groups of
// three, are a routing number, and so are three pairs split by hyphens (a UK sort code). Length and the check keep dates,
// phone numbers and version strings out (`2026-12-10`, `+44 20 7946 0958`, `1.2.3.4`).
//
// The host lists a card number it read masked (it keeps only a hash). The shell reads each value the host lists as another
// kind with this rule too, so a card number the host kept as something else (a long phone number with no country code) is
// still masked, spoken by its kind and never found by a digit: `keptAsListed` on What Stain kept's rows
// (pages/settings/StainKept.tsx) and `stainValuesOf` on a stained card's "Marked:" values (./trustModel.ts).
// A routing number is left to the host, which reads one only where a label introduces it.
//
// Round two hundred and fifteen: the same rule in free text (`cardNumbersIn`), for the checks outside Stain that keep a card
// number out of a recording, the bar's answers, words, fills and previews, and an undo hint (./recdo.ts
// `looksLikeCardNumber`, `hasCardNumberIn`). Pure, no I/O.

/** A Unicode decimal digit (any script). */
const OTHER_DIGIT = /\p{Nd}/u;

/** The value of a decimal digit `c` (its run of ten starts at the nearest code point below that is not a digit, at most 9 back). */
function digitOf(c: string): string {
  const cp = c.codePointAt(0) ?? 0;
  let zero = cp;
  while (cp - zero < 9 && OTHER_DIGIT.test(String.fromCodePoint(zero - 1))) zero--;
  return String(cp - zero);
}

/**
 * The value with look-alike characters read as ASCII: fullwidth forms, no-break and ideographic spaces and mathematical digits
 * (NFKC), then every other decimal digit (`٤٢٤٢`) to its value.
 */
export function asciiNumber(value: string): string {
  const v = value.normalize("NFKC");
  return /[^ -~\s]/.test(v) ? v.replace(/\p{Nd}/gu, (c) => (/[0-9]/.test(c) ? c : digitOf(c))) : v;
}

/** One separator between groups of digits: white space, a hyphen or dash, a dot, a slash or an underscore. */
const SEP = "[\\s._/\\-\\u2010-\\u2015\\u2212]";

/** The separators the rule takes between a number's digits, as a regular expression class, for a check that reads text. */
export const NUMBER_SEP = SEP;

/** A value that is only digits and separators, starting and ending with a digit. */
const NUMBER_ONLY = new RegExp(`^\\d(?:(?:\\d|${SEP})*\\d)?$`);

/** Nine digits in one or in three groups of three, each split by one to three separators (`021.000.021`, `021/000/021`). */
const NINE = new RegExp(`^(?:\\d{9}|\\d{3}${SEP}{1,3}\\d{3}${SEP}{1,3}\\d{3})$`);

/** A UK sort code: three pairs split by single hyphens (`12-34-56`), as the memory sheet has always read it. */
const SORT_CODE = /^\d{2}-\d{2}-\d{2}$/;

/** Whether digits pass the Luhn check, as a payment card number's do. */
export function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

/** Whether nine digits pass the US ABA routing number check. */
export function abaCheck(d: string): boolean {
  if (!/^\d{9}$/.test(d)) return false;
  const n = [...d].map(Number);
  const sum = 3 * ((n[0] ?? 0) + (n[3] ?? 0) + (n[6] ?? 0)) + 7 * ((n[1] ?? 0) + (n[4] ?? 0) + (n[7] ?? 0)) + (n[2] ?? 0) + (n[5] ?? 0) + (n[8] ?? 0);
  return sum % 10 === 0;
}

/** The value's digits, look-alikes read as ASCII, separators and anything else left out. */
export const numberDigits = (value: string): string => asciiNumber(value).replace(/[^0-9]/g, "");

/** A whole value that is a payment card or bank routing number (see the rule above), by its kind; undefined for anything else. */
export function numberKind(value: string): "card" | "routing" | undefined {
  const v = asciiNumber(value).trim();
  if (!NUMBER_ONLY.test(v)) return undefined;
  const digits = v.replace(/[^0-9]/g, "");
  if (digits.length >= 13 && digits.length <= 19 && luhn(digits)) return "card";
  if (digits.length === 9 && NINE.test(v) && abaCheck(digits)) return "routing";
  if (SORT_CODE.test(v)) return "routing";
  return undefined;
}

/** How the host masks a card number on a stained card (`card_shown` in crates/mini-host/src/stain_origins.rs): its last four. */
export const cardMasked = (value: string): string => `•••• ${numberDigits(value).slice(-4)}`;

/** One separator in free text, before `asciiNumber`: as `SEP`, its fullwidth forms too, and white space on one line only. */
const TEXT_SEP = "[\\t \\u00A0\\u1680\\u2000-\\u200A\\u202F\\u205F\\u3000._/\\-\\u2010-\\u2015\\u2212\\uFF0D\\uFF0E\\uFF0F\\uFF3F]";

/** Groups of digits (any script) in free text, one separator between two groups. */
const TEXT_RUN = new RegExp(`\\p{Nd}+(?:${TEXT_SEP}\\p{Nd}+)*`, "gu");

/** White space on one line, which may end a number in free text (`4242.4242.4242.4242 12/28`). */
const TEXT_GAP = /[\t \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/u;

/**
 * Do the group lengths read as a card number is printed: all in one, or groups of four with a shorter or full last group
 * (`4-4-4-4`, `4-4-4-4-3`, `4-4-4-1`), or `4-6-5` and `4-6-4` (American Express, Diners Club), as the host reads them
 * (`card_groups`). Free text only: a whole value is read by `numberKind` alone.
 */
export function cardGroups(lens: readonly number[]): boolean {
  if (lens.length === 1) return true;
  if (lens.length === 3 && lens[0] === 4 && lens[1] === 6 && (lens[2] === 5 || lens[2] === 4)) return true;
  const last = lens[lens.length - 1] ?? 0;
  return lens.length > 1 && lens.slice(0, -1).every((l) => l === 4) && last >= 1 && last <= 4;
}

/** Where a card number sits in a text: from `index` up to `end`, as offsets into the text as given. */
export interface NumberSpan {
  index: number;
  end: number;
}

/**
 * Round two hundred and fifteen: every card number in free text, by `numberKind`'s rule, so one written with dots, slashes,
 * underscores, fullwidth signs or mixed separators is found as one with spaces is. A number is groups of digits with one
 * separator between two groups; it may start or stop at a space between groups (a reference before it, an expiry after
 * it), never inside groups another separator joins; its groups are printed as a card's are (`cardGroups`), and it has 13 to
 * 19 digits that pass the Luhn check. The longest such number from each place is taken. Dates, times, phone numbers, IP
 * addresses and version strings are not (their groups and length keep them out). Offsets are into `text` as given, look-
 * alike digits and all.
 */
export function cardNumbersIn(text: string): NumberSpan[] {
  const t = String(text ?? "");
  const out: NumberSpan[] = [];
  for (const m of t.matchAll(TEXT_RUN)) {
    const at = m.index ?? 0;
    // The run's words (split by white space), each with its digits and its groups' lengths.
    const words: { index: number; end: number; digits: number; lens: number[] }[] = [];
    let start = 0;
    const run = m[0];
    for (let i = 0; i <= run.length; i++) {
      if (i < run.length && !TEXT_GAP.test(run[i] ?? "")) continue;
      const word = run.slice(start, i);
      const lens = word.split(new RegExp(TEXT_SEP, "u")).map((g) => numberDigits(g).length);
      words.push({ index: at + start, end: at + i, digits: lens.reduce((a, b) => a + b, 0), lens });
      start = i + 1;
    }
    let i = 0;
    while (i < words.length) {
      let found = -1;
      let digits = 0;
      const lens: number[] = [];
      for (let j = i; j < words.length; j++) {
        const w = words[j];
        if (!w) break;
        digits += w.digits;
        lens.push(...w.lens);
        if (digits > 19) break;
        const first = words[i];
        if (first && digits >= 13 && cardGroups(lens) && numberKind(t.slice(first.index, w.end)) === "card") found = j;
      }
      const first = words[i];
      const last = words[found];
      if (first && last) {
        out.push({ index: first.index, end: last.end });
        i = found + 1;
      } else i++;
    }
  }
  return out;
}
