// Shared Stain card and bank routing number detection & masking (used by Agent, Editor, Files, and Shell).
// Pure; no I/O or framework dependencies.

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

/** A UK sort code: three pairs split by single hyphens (`12-34-56`). */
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

/** A whole value that is a payment card or bank routing number, by its kind; undefined for anything else. */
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

/** White space on one line, as a regular expression class (`TEXT_GAP`). */
const TEXT_SPACE = "[\\t \\u00A0\\u1680\\u2000-\\u200A\\u202F\\u205F\\u3000]";

/** Groups of digits (any script) in free text, one separator between two groups, which may have white space on either side. */
const TEXT_RUN = new RegExp(`\\p{Nd}+(?:${TEXT_SPACE}?${TEXT_SEP}${TEXT_SPACE}?\\p{Nd}+)*`, "gu");

/** White space on one line, which may end a number in free text (`4242.4242.4242.4242 12/28`). */
const TEXT_GAP = /[\t \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/u;

/** A group of digits (any script), kept by `split` with what lies between the groups. */
const TEXT_GROUP = /(\p{Nd}+)/u;

/**
 * Do the group lengths read as a card number is printed: all in one, or groups of four with a shorter or full last group
 * (`4-4-4-4`, `4-4-4-4-3`, `4-4-4-1`), or `4-6-5` and `4-6-4` (American Express, Diners Club).
 */
export function cardGroups(lens: readonly number[]): boolean {
  if (lens.length === 1) return true;
  if (lens.length === 3 && lens[0] === 4 && lens[1] === 6 && (lens[2] === 5 || lens[2] === 4)) return true;
  const last = lens[lens.length - 1] ?? 0;
  return lens.length > 1 && lens.slice(0, -1).every((l) => l === 4) && last >= 1 && last <= 4;
}

/** Where a card or routing number sits in a text: from `index` up to `end`, as offsets into the text as given. */
export interface NumberSpan {
  index: number;
  end: number;
}

/** Every card number in free text, by `numberKind`'s rule. Offsets are into `text` as given. */
export function cardNumbersIn(text: string): NumberSpan[] {
  const t = String(text ?? "");
  const out: NumberSpan[] = [];
  for (const m of t.matchAll(TEXT_RUN)) {
    const at = m.index ?? 0;
    const words: { index: number; end: number; digits: number; lens: number[] }[] = [];
    let word: { index: number; end: number; digits: number; lens: number[] } | undefined;
    let off = at;
    m[0].split(TEXT_GROUP).forEach((part, k) => {
      if (k % 2) {
        const len = numberDigits(part).length;
        word ??= { index: off, end: off, digits: 0, lens: [] };
        word.end = off + part.length;
        word.digits += len;
        word.lens.push(len);
      } else if (word && TEXT_GAP.test(part)) {
        words.push(word);
        word = undefined;
      }
      off += part.length;
    });
    if (word) words.push(word);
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

/** Whether `d` is a valid US ABA routing number in free text (check digit + valid Federal Reserve routing prefix). */
export function abaValid(d: string): boolean {
  if (!abaCheck(d) || /^0+$/.test(d)) return false;
  const p = Number(d.slice(0, 2));
  return p <= 12 || (p >= 21 && p <= 32) || (p >= 61 && p <= 72) || p === 80;
}

const ROUTING_LABEL_GAP = 40;
const ROUTING_LABEL = /routing|aba|rtn|transit[ _\-\u00A0]?(?:number|num|no)/giu;
const ALNUM = /[\p{L}\p{Nd}]/u;

function labelStarts(t: string, p: number): boolean {
  const before = t[p - 1];
  if (before === undefined || !ALNUM.test(before)) return true;
  return /[a-z]/.test(before) && /[A-Z]/.test(t[p] ?? "");
}

function labelEnds(t: string, e: number): boolean {
  const after = t[e];
  if (after === undefined || !ALNUM.test(after)) return true;
  return /[A-Z]/.test(after) && /[a-z]/.test(t[e + 1] ?? "");
}

function routingLabelled(t: string, start: number): boolean {
  const from = Math.max(0, start - ROUTING_LABEL_GAP - 24);
  const before = t.slice(from, start);
  for (const m of before.matchAll(ROUTING_LABEL)) {
    const p = from + (m.index ?? 0);
    const e = p + m[0].length;
    const word = m[0].toLowerCase();
    const whole = !word.startsWith("routing") && !word.endsWith("number");
    if (!labelStarts(t, p) || (whole && !labelEnds(t, e))) continue;
    const gap = t.slice(e, start);
    if (gap.length <= ROUTING_LABEL_GAP && !OTHER_DIGIT.test(gap)) return true;
  }
  return false;
}

const ROUTING_RUN = new RegExp(
  `(?<![\\p{L}\\p{Nd}_/+\\uFF0F\\uFF3F])(?<!\\p{Nd}[,.\\-])(?:\\p{Nd}{9}|\\p{Nd}{3}${TEXT_SEP}\\p{Nd}{3}${TEXT_SEP}\\p{Nd}{3}(?!${TEXT_SEP}\\p{Nd}))(?![\\p{L}\\p{Nd}_/%\\uFF0F\\uFF3F])(?![,.\\-]\\p{Nd})`,
  "gu",
);

/** Every US routing number in free text that a label introduces, as offsets into `text`. */
export function routingNumbersIn(text: string): NumberSpan[] {
  const t = String(text ?? "");
  const out: NumberSpan[] = [];
  for (const m of t.matchAll(ROUTING_RUN)) {
    const index = m.index ?? 0;
    const end = index + m[0].length;
    if (/[.．]/.test(m[0]) && (/[.．]$/.test(t.slice(0, index)) || /^[-+][\p{L}\p{Nd}]/u.test(t.slice(end)))) continue;
    if (abaValid(numberDigits(m[0])) && routingLabelled(t, index)) out.push({ index, end });
  }
  return out;
}

/** A whole value that is a card or routing number masked as `•••• 4242` / `•••••• 021`; undefined for anything else. */
export function numberMasked(value: string): string | undefined {
  const kind = numberKind(value);
  const digits = numberDigits(value);
  if (kind === "card") return `•••• ${digits.slice(-4)}`;
  if (kind === "routing") return `•••••• ${digits.slice(-3)}`;
  return undefined;
}

/** Text with card numbers and labelled routing numbers masked (`•••• 4242`, `•••••• 021`). Only for display. */
export function numbersMasked(text: string): string {
  const t = String(text ?? "");
  const whole = numberMasked(t);
  if (whole) return whole;
  const spans = [...cardNumbersIn(t).map((s) => ({ ...s, keep: 4 })), ...routingNumbersIn(t).map((s) => ({ ...s, keep: 3 }))].sort((a, b) => a.index - b.index);
  if (!spans.length) return t;
  let out = "";
  let at = 0;
  for (const s of spans) {
    if (s.index < at) continue;
    const mask = s.keep === 4 ? "••••" : "••••••";
    out += `${t.slice(at, s.index)}${mask} ${numberDigits(t.slice(s.index, s.end)).slice(-s.keep)}`;
    at = s.end;
  }
  return out + t.slice(at);
}

/** A stretch of a text whose digits are hidden except its last `keep` (`digitsHidden`). */
export interface HiddenSpan extends NumberSpan {
  keep: number;
}

/** Offsets of digits to mask in place while preserving separators and word positions. */
export function digitsHidden(text: string, also: readonly HiddenSpan[] = []): Set<number> {
  const t = String(text ?? "");
  const hide = new Set<number>();
  for (const s of [...cardNumbersIn(t).map((n) => ({ ...n, keep: 4 })), ...routingNumbersIn(t).map((n) => ({ ...n, keep: 3 })), ...also]) {
    const digits: number[] = [];
    let at = s.index;
    for (const ch of t.slice(s.index, s.end)) {
      if (OTHER_DIGIT.test(ch)) digits.push(at);
      at += ch.length;
    }
    for (const d of digits.slice(0, Math.max(0, digits.length - s.keep))) hide.add(d);
  }
  return hide;
}

/** Text with digits of card/routing numbers replaced in place with `•` (preserving line length & diff alignment). */
export function digitsMasked(text: string): string {
  const t = String(text ?? "");
  const body = t.trim();
  const kind = body ? numberKind(body) : undefined;
  const lead = t.length - t.trimStart().length;
  const also: HiddenSpan[] = kind ? [{ index: lead, end: lead + body.length, keep: kind === "card" ? 4 : 3 }] : [];
  const hide = digitsHidden(t, also);
  if (!hide.size) return t;
  let out = "";
  let at = 0;
  for (const ch of t) {
    out += hide.has(at) ? "•" : ch;
    at += ch.length;
  }
  return out;
}
