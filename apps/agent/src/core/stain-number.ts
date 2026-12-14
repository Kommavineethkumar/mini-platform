// Stain (labs, moonshots.html#stain), round two hundred and twelve: one reading of whether a value is a payment card number
// or a bank routing number, for every place the Agent names a Stain value (its memory sheet, the washes and vouches it kept,
// the request card's spoken names) and every place that finds one by its words. A card or routing number is masked wherever
// this says it is one, and never found by a digit.
//
// The rule: written as digits with any common separators between them (spaces, no-break and thin spaces, hyphens and
// dashes, dots, slashes, underscores, alone or mixed; look-alike digits and fullwidth signs read as ASCII), 13 to 19 digits
// that pass the Luhn check are a card number; 9 digits that pass the ABA routing check, all in one or in three groups of
// three, are a routing number, and so are three pairs split by hyphens (a UK sort code), as before. Length and the check
// keep dates, phone numbers and version strings out (`2026-12-10`, `+44 20 7946 0958`, `1.2.3.4`).
//
// Round two hundred and fifteen: the same rule in free text (`cardNumbersIn`), for the checks outside Stain that keep a card
// number out of memory and out of an undo hint (core/memory/safety.ts, core/undo-hint.ts), and the separators as one class
// (`NUMBER_SEP`) for a number a label introduces ("routing 021.000.021").
//
// Round two hundred and eighteen: a separator in free text may have white space on either side (`4242 - 4242 - …`), and
// the request card shows what the call carries with every card or routing number masked (`numberMasked`, `numbersMasked`,
// `digitsHidden`), never changing what it sends.
//
// Round two hundred and twenty-one: the request card's diff shows each line with the digits of a card or routing number
// hidden in place (`digitsMasked`), so a line keeps its length and the diff its lines.
//
// Round two hundred and twenty-four: a routing number inside other words is found where a label introduces it
// (`routingNumbersIn`: `routing`, `ABA`, `RTN` or `transit number` within forty characters before it, no digit between, and
// the ABA check with the host's prefixes, `abaValid`), as the host and memory read one; an unlabelled nine-digit number stays
// as written. `numbersMasked` and `digitsMasked` mask it by its last three.
//
// The shell keeps a copy (ui/shell/src/state/stainNumber.ts), and so does the Editor, for its read-only view of a proposed
// change (apps/editor/src/stainNumber.ts, round two hundred and seventy-eight). The host reads card and routing numbers in
// page text with the same separators and stricter guards, since it reads free text (crates/mini-host/src/stain_origins.rs
// `card_at`, `aba_at`).
// Pure; no imports.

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

/** One separator in free text, before `asciiNumber`: as `SEP`, its fullwidth forms too, and white space on one line only. */
const TEXT_SEP = "[\\t \\u00A0\\u1680\\u2000-\\u200A\\u202F\\u205F\\u3000._/\\-\\u2010-\\u2015\\u2212\\uFF0D\\uFF0E\\uFF0F\\uFF3F]";

/** White space on one line, as a regular expression class (`TEXT_GAP`). */
const TEXT_SPACE = "[\\t \\u00A0\\u1680\\u2000-\\u200A\\u202F\\u205F\\u3000]";

/**
 * Groups of digits (any script) in free text, one separator between two groups, which may have white space on either side
 * (round two hundred and eighteen: `4242 - 4242 - 4242 - 4242`, `4242 / 4242`, two spaces), so at most one sign between them.
 */
const TEXT_RUN = new RegExp(`\\p{Nd}+(?:${TEXT_SPACE}?${TEXT_SEP}${TEXT_SPACE}?\\p{Nd}+)*`, "gu");

/** White space on one line, which may end a number in free text (`4242.4242.4242.4242 12/28`). */
const TEXT_GAP = /[\t \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/u;

/** A group of digits (any script), kept by `split` with what lies between the groups. */
const TEXT_GROUP = /(\p{Nd}+)/u;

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
 * separator between two groups, white space on either side of it or not (round two hundred and eighteen: `4242 - 4242`);
 * it may start or stop at white space between groups (a reference before it, an expiry after it), never inside groups
 * another separator joins; its groups are printed as a card's are (`cardGroups`), and it has 13 to 19 digits that pass
 * the Luhn check. The longest such number from each place is taken. Dates, times, phone numbers, IP addresses and version
 * strings are not (their groups and length keep them out). Offsets are into `text` as given, look-alike digits and all.
 */
export function cardNumbersIn(text: string): NumberSpan[] {
  const t = String(text ?? "");
  const out: NumberSpan[] = [];
  for (const m of t.matchAll(TEXT_RUN)) {
    const at = m.index ?? 0;
    // The run's words (groups joined by a separator with no white space in it), each with its digits and its groups'
    // lengths; a separator with white space in it (` `, ` - `) ends a word, and a number may start or stop there.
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

/**
 * Round two hundred and twenty-four: is `d` a US ABA routing number as free text must hold one, as the host reads it
 * (crates/mini-host/src/stain_origins.rs `aba_valid`): nine digits passing `abaCheck`, not all zero, the first two 00 to 12,
 * 21 to 32, 61 to 72 or 80. Stricter than a whole value's reading, since free text holds many nine-digit numbers.
 */
export function abaValid(d: string): boolean {
  if (!abaCheck(d) || /^0+$/.test(d)) return false;
  const p = Number(d.slice(0, 2));
  return p <= 12 || (p >= 21 && p <= 32) || (p >= 61 && p <= 72) || p === 80;
}

/** How many characters may stand between a routing number's label and the number, none of them a digit (the host's `ROUTING_LABEL_GAP`). */
const ROUTING_LABEL_GAP = 40;

/**
 * A routing label, in any case, as the host reads one (`routing_label_at`): `routing` (which may run on: `routingNumber`,
 * `routing_number`), `ABA`, `RTN` and `transit number` (`transit no`, `transit num`), the last three whole words.
 */
const ROUTING_LABEL = /routing|aba|rtn|transit[ _\- ]?(?:number|num|no)/giu;

/** A letter or digit of any script. */
const ALNUM = /[\p{L}\p{Nd}]/u;

/** Does a word start at offset `p` of `t`: nothing alphanumeric before it, or a camel-case join (`bankRouting`). */
function labelStarts(t: string, p: number): boolean {
  const before = t[p - 1];
  if (before === undefined || !ALNUM.test(before)) return true;
  return /[a-z]/.test(before) && /[A-Z]/.test(t[p] ?? "");
}

/** Does a word end at offset `e` of `t`: nothing alphanumeric after it, or a join to a capitalised word (`abaNumber`, `ABANumber`; not `ABACUS`). */
function labelEnds(t: string, e: number): boolean {
  const after = t[e];
  if (after === undefined || !ALNUM.test(after)) return true;
  return /[A-Z]/.test(after) && /[a-z]/.test(t[e + 1] ?? "");
}

/** Does a routing label end at most `ROUTING_LABEL_GAP` characters before offset `start` of `t`, with no digit between. */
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

/**
 * Nine digits in one, or three groups of three with one separator between two groups (`021 000 021`, `021.000-021`), never
 * glued to a letter, a digit, `_`, `/` or `+` before it, nor to a letter, a digit, `_`, `/` or `%` after it, nor joined to
 * more digits by a `,`, `.` or `-`, as the host reads one (`aba_at`, `three_groups_at`).
 */
const ROUTING_RUN = new RegExp(
  `(?<![\\p{L}\\p{Nd}_/+\\uFF0F\\uFF3F])(?<!\\p{Nd}[,.\\-])(?:\\p{Nd}{9}|\\p{Nd}{3}${TEXT_SEP}\\p{Nd}{3}${TEXT_SEP}\\p{Nd}{3}(?!${TEXT_SEP}\\p{Nd}))(?![\\p{L}\\p{Nd}_/%\\uFF0F\\uFF3F])(?![,.\\-]\\p{Nd})`,
  "gu",
);

/**
 * Round two hundred and twenty-four: every US routing number in free text that a label introduces, as the host reads one in
 * page text (crates/mini-host/src/stain_origins.rs `scan_routings`) and memory refuses one (core/memory/safety.ts, the
 * labelled number in `SECRET_PATTERNS`): nine digits in one or in three groups of three (`ROUTING_RUN`), passing the ABA
 * check (`abaValid`), with a routing label (`routing`, `ABA`, `RTN`, `transit number`) at most forty characters before it
 * and no digit between (`"routing": "021000021"`, `ABA 021-000-021`, `Routing number is 021.000.021`; in `Routing
 * 021000021, account 123456789` only the first). A nine-digit number with no label near it (an order number, a zip+4, a
 * phone number) is never one. Offsets are into `text` as given, look-alike digits and all.
 */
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

/**
 * Round two hundred and eighteen: a whole value that is a card or routing number as a card shows it where room is tight,
 * masked as the host masks one (`•••• 4242`, `•••••• 021`); undefined for anything else.
 */
export function numberMasked(value: string): string | undefined {
  const kind = numberKind(value);
  const digits = numberDigits(value);
  if (kind === "card") return `•••• ${digits.slice(-4)}`;
  if (kind === "routing") return `•••••• ${digits.slice(-3)}`;
  return undefined;
}

/**
 * Round two hundred and eighteen: text as the request card shows it. A whole value that is a card or routing number is
 * masked (`numberMasked`); otherwise each card number `cardNumbersIn` finds is shown as `•••• 4242`, each labelled routing
 * number `routingNumbersIn` finds (round two hundred and twenty-four) as `•••••• 021`, and the rest as written.
 * Only for what is shown: what a call sends is never read through this.
 */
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

/** A stretch of a text whose digits are hidden but its last `keep` (`digitsHidden`). */
export interface HiddenSpan extends NumberSpan {
  keep: number;
}

/**
 * Round two hundred and eighteen: text shown word by word (the Vouch panel's page text) with every card number in it, every
 * labelled routing number (`routingNumbersIn`, round two hundred and twenty-four, its last three kept), and each stretch in
 * `also`, kept in place: its digits hidden as `•` but its last four (or `keep`), its separators and everything
 * else as written (`•••• •••• •••• 4242`), so a word is still where it was and can still be ticked. The offsets of the hidden
 * digits, into `text` as given.
 */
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

/**
 * Round two hundred and twenty-one: one line of text as a diff shows it. Every card number `cardNumbersIn` finds, every
 * labelled routing number `routingNumbersIn` finds (round two hundred and twenty-four: `"routing": "••••••021"`), and the
 * whole line when it is a card or routing number (`numberKind`, white space around it kept), stays in place with its digits
 * shown as `•` but its last four (a routing number's last three), its separators and everything else as written
 * (`card: •••• •••• •••• 4242`), so the line keeps its characters and a diff its alignment. Only for what is shown.
 */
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
