// "Dates, amounts and duties" (Labs, `labsKeyFacts`): what a busy reader looks for in a contract, a policy or a report, found
// on the device by rules, with no model. A wrong row costs more trust than a missed one, so every rule asks for proof: a year
// or a deadline beside a date, a currency or a percent sign beside an amount, a label or an unmistakable shape for a phone
// number. Numbers that could be section numbers, ids or versions are left alone. Pure: no DOM, no SDK; `today` is handed in.
import type { ReadingModel } from "../reading/model";
import { breather, clipRound, partAt, sentenceAt, sentencesOf, unitsOf, type Unit, type WorkOptions } from "./units";

export type FactKind = "dates" | "amounts" | "duties" | "contacts";
export const FACT_KINDS: readonly FactKind[] = ["dates", "amounts", "duties", "contacts"];
export const FACT_NAMES: Record<FactKind, string> = { dates: "Dates", amounts: "Amounts", duties: "Duties", contacts: "Contacts" };

/** Where a value stands: its page and block, the sentence as it is on that page, and the value's place in it
 *  (`[0, 0]` for a duty, which is its whole sentence). */
export interface Place { page: number; label: string; blockId: string; text: string; mark: [number, number] }
export interface Fact {
  id: string;
  kind: FactKind;
  /** As the document writes it; for a duty, whom it is on. */
  value: string;
  /** What to know about it at a glance: "Deadline", "Must not", "Email". */
  tag?: string;
  /** For a date: how far off it is, or that it is past, or that the order of its numbers is not certain. */
  when?: string;
  sentence: string;
  /** Every place it is found, the one `sentence` is from first; at most one a page. */
  places: Place[];
}
export interface Facts { groups: Record<FactKind, Fact[]>; more: Partial<Record<FactKind, number>> }

/** Rows kept in each group. */
export const FACT_LIMIT = 500;
/** Characters of a sentence shown. */
const SENTENCE_MAX = 320;

interface Hit { kind: FactKind; start: number; end: number; value: string; key: string; tag?: string; date?: DateValue }

// ---------------------------------------------------------------- dates

export interface DateValue {
  /** Days since 1970, or null for one that cannot be placed (`within 30 days`, `03/04/2026`, no year). */
  day: number | null;
  sure: boolean;
  deadline: boolean;
  /** Counted from something else rather than a day of its own: "within 30 days". */
  relative?: boolean;
  /** Only the month is given: `day` is its last one, to sort by, and never said to be the day. */
  month?: boolean;
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONTH = "(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec|JANUARY|FEBRUARY|MARCH|APRIL|MAY|JUNE|JULY|AUGUST|SEPTEMBER|OCTOBER|NOVEMBER|DECEMBER)";
const monthOf = (w: string): number => MONTHS.findIndex((m) => m.startsWith(w.toLowerCase().replace(/\.$/, "").slice(0, 3)));
const DAY_MS = 86_400_000;
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
/** Days since 1970 of a calendar date, or null when there is no such day. */
export const dayNumber = (y: number, m: number, d: number): number | null =>
  (y >= 1900 && y <= 2199 && m >= 0 && m < 12 && d >= 1 && d <= daysIn(y, m) ? Math.round(Date.UTC(y, m, d) / DAY_MS) : null);
/** Today as the person's own calendar has it. */
export const todayNumber = (now: Date): number => dayNumber(now.getFullYear(), now.getMonth(), now.getDate()) ?? 0;

const NUM_DAY = "(\\d{1,2})(?:st|nd|rd|th)?";
const DMY = new RegExp(`(?<![\\p{L}\\p{N}.,/-])${NUM_DAY}(?:\\s+day)?(?:\\s+of)?[\\s-]+(${MONTH})\\.?,?[\\s-]+(\\d{4}|'?\\d{2})(?![\\p{L}\\p{N}/])(?![.,-]\\p{N})`, "gu");
const MDY = new RegExp(`(?<![\\p{L}\\p{N}])(${MONTH})\\.?\\s+${NUM_DAY},?\\s+(\\d{4})(?![\\p{L}\\p{N}/])(?![.,-]\\p{N})`, "gu");
const MY = new RegExp(`(?<![\\p{L}\\p{N}])(?<!\\d\\s)(${MONTH})\\.?,?\\s+(\\d{4})(?![\\p{L}\\p{N}/])(?![.,-]\\p{N})`, "gu");
const ISO = /(?<![\p{L}\p{N}./-])(\d{4})([-/.])(\d{1,2})\2(\d{1,2})(?![\p{L}\p{N}/-])(?!\.\p{N})/gu;
const NUMERIC = /(?<![\p{L}\p{N}./-])(\d{1,2})([-/.])(\d{1,2})\2(\d{4})(?![\p{L}\p{N}/-])(?!\.\p{N})/gu;
/** A day and month with no year is only taken beside words that make it a deadline. */
const DM = new RegExp(`(?<![\\p{L}\\p{N}.,/-])(?:${NUM_DAY}(?:\\s+of)?\\s+(${MONTH})|(${MONTH})\\s+${NUM_DAY})(?![\\p{L}\\p{N}])(?!,?\\s+\\d)`, "gu");

const COUNT_WORDS = "(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fourteen|fifteen|twenty(?:[- ](?:one|eight))?|twenty|thirty|forty(?:[- ]five)?|sixty|ninety|one hundred(?: and)? eighty|\\d{1,3})";
const SPAN = `${COUNT_WORDS}(?:\\s*\\(\\s*\\d{1,3}\\s*\\))?\\s+(?:(?:calendar|business|working|clear|consecutive|full)\\s+)?(?:hours?|days?|weeks?|months?|years?)`;
/** What a stretch of time counts from: "of receipt", "after the Effective Date", and no further than that. */
const FROM = "\\s+(?:of|after|from|before|following|prior to)\\s+(?:(?:the|its|such|a|an|each|any|this|that|your|our|their)\\s+)?(?:date\\s+of\\s+)?\\p{L}+(?:\\s+(?!(?:of|the|a|an|and|or|by|in|to|for|on|at|with|shall|must|may|will|is|are|if|unless|which|that|this|it|we|you|they|from|provided|there\\p{L}*)\\b)\\p{L}+)?";
const NOTICE_TAIL = "['’]?\\s+(?:prior\\s+)?(?:written\\s+)?notice";
const RELATIVE = new RegExp(`(?<![\\p{L}\\p{N}-])(?:within|no later than|not later than)\\s+(?:a\\s+(?:period|maximum)\\s+of\\s+)?(?:the\\s+)?(?:(?:first|next)\\s+)?${SPAN}(?:${NOTICE_TAIL}|${FROM})?`, "giu");
/** "At least three years" is as often experience as a deadline, so it needs the notice or the event it counts from. */
const AT_LEAST = new RegExp(`(?<![\\p{L}\\p{N}-])(?:no more than|not more than|not less than|no less than|at least|not fewer than)\\s+${SPAN}(?:${NOTICE_TAIL}|\\s+(?:before|after|prior to)\\s+(?:(?:the|its|such|each|any)\\s+)?\\p{L}+)`, "giu");
const NOTICE = new RegExp(`(?<![\\p{L}\\p{N}-])${SPAN}['’]?\\s+(?:prior\\s+)?(?:written\\s+)?notice`, "giu");

/** Words right before a date that make it the last day for something. */
const DUE_BEFORE = /(?:\b(?:by|before|until|till|due|no later than|not later than|on or before|prior to|up to(?: and including)?|not after)(?:\s+(?:the|on|by|end of|close of(?: business)?(?: on)?|midnight(?: on)?|noon(?: on)?|\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)?(?: on)?|(?:mon|tues|wednes|thurs|fri|satur|sun)day,?))*\s*|\b(?:expir(?:es?|y|ing|ation)|deadline|due(?!\s+to\b)|closing date|last date|ends?|terminat(?:es?|ion)|lapses?|renewal date|valid (?:until|till|through|to|up to))\b[^.;:!?]{0,28}[:\s]\s*)$/i;
const DUE_AFTER = /^\s*,?\s*(?:is|shall be|will be|being)\s+the\s+(?:last\s+(?:date|day)|deadline|due date|closing date|expiry date)/i;
/** Words that say the date is when something was, whatever stands further back. */
const NOT_DUE = /\b(?:dated|signed|issued|as of|as at|since|published|printed|updated|effective(?: date)?(?: is)?|from|starts?(?: on)?|begins?(?: on)?|commenc\w+(?: on)?)\s*(?:the\s+)?[:(]?\s*$/i;

function dates(text: string, take: (h: Hit) => void) {
  const before = (at: number) => text.slice(Math.max(0, at - 60), at);
  const due = (start: number, end: number) => !NOT_DUE.test(before(start)) && (DUE_BEFORE.test(before(start)) || DUE_AFTER.test(text.slice(end, end + 50)));
  const put = (m: RegExpMatchArray, day: number | null, sure: boolean, key: string, deadline = due(m.index as number, (m.index as number) + m[0].length), month = false) => {
    const start = m.index as number;
    take({ kind: "dates", start, end: start + m[0].length, value: m[0], key, date: { day, sure, deadline, ...(month ? { month } : {}) } });
  };
  const year = (y: string) => { const n = Number(y.replace("'", "")); return y.length >= 4 ? n : n + (n < 70 ? 2000 : 1900); };
  for (const m of text.matchAll(DMY)) {
    const [, d = "", mo = "", y = ""] = m;
    // A two-figure year needs the hyphens or mark that make it one: "12-Mar-26", not "12 May 30 people".
    if (y.length < 4 && !y.startsWith("'") && !/-\d{2}$/.test(m[0])) continue;
    const day = dayNumber(year(y), monthOf(mo), Number(d));
    if (day !== null) put(m, day, true, `d${day}`);
  }
  for (const m of text.matchAll(MDY)) { const [, mo = "", d = "", y = ""] = m; const day = dayNumber(Number(y), monthOf(mo), Number(d)); if (day !== null) put(m, day, true, `d${day}`); }
  for (const m of text.matchAll(ISO)) { const day = dayNumber(Number(m[1]), Number(m[3]) - 1, Number(m[4])); if (day !== null) put(m, day, true, `d${day}`); }
  for (const m of text.matchAll(NUMERIC)) {
    const a = Number(m[1]), b = Number(m[3]), y = Number(m[4]);
    if (ID_LABEL.test(before(m.index))) continue; // "section 3.4.2026", "version 1.2.2026"
    const dmy = dayNumber(y, b - 1, a), mdy = dayNumber(y, a - 1, b);
    if (dmy === null && mdy === null) continue;
    // 13/04/2026 can only be one day; 03/04/2026 is the third of April or the fourth of March, so it is shown as written.
    if (dmy !== null && mdy !== null && dmy !== mdy) put(m, null, false, `n${m[0]}`);
    else { const day = (dmy ?? mdy) as number; put(m, day, true, `d${day}`); }
  }
  for (const m of text.matchAll(MY)) {
    const y = Number(m[2]), mo = monthOf(m[1] ?? "");
    const last = y >= 1900 && y <= 2199 ? dayNumber(y, mo, daysIn(y, mo)) : null;
    if (last !== null) put(m, last, true, `m${y}-${mo}`, undefined, true);
  }
  for (const m of text.matchAll(DM)) {
    const start = m.index as number, d = Number(m[1] ?? m[4]), mo = monthOf(m[2] ?? m[3] ?? "");
    if (d >= 1 && d <= daysIn(2024, mo) && due(start, start + m[0].length)) put(m, null, false, `x${mo}-${d}`, true);
  }
  for (const re of [RELATIVE, AT_LEAST, NOTICE]) for (const m of text.matchAll(re)) {
    const start = m.index as number, value = m[0].replace(/\s+/g, " ").trim();
    take({ kind: "dates", start, end: start + m[0].trimEnd().length, value: value.charAt(0).toUpperCase() + value.slice(1), key: `r${value.toLowerCase()}`, date: { day: null, sure: true, deadline: true, relative: true } });
  }
}

/** How far off `day` is, in words. */
export function whenWords(day: number, today: number): string {
  const n = day - today;
  if (n < 0) return "Past";
  if (n === 0) return "Today";
  if (n === 1) return "Tomorrow";
  if (n < 60) return `In ${n} days`;
  const months = Math.round(n / 30.44);
  if (months < 24) return `In about ${months} months`;
  return `In about ${Math.round(n / 365.25)} years`;
}

/** How far off the month that ends on `last` is: a month is never counted down in days, as no day of it was given. */
export function monthWords(last: number, today: number): string {
  if (last < today) return "Past";
  const at = (d: number) => { const t = new Date(d * DAY_MS); return t.getUTCFullYear() * 12 + t.getUTCMonth(); };
  const n = at(last) - at(today);
  return n === 0 ? "This month" : n === 1 ? "Next month" : n < 24 ? `In ${n} months` : `In about ${Math.round(n / 12)} years`;
}

// ---------------------------------------------------------------- amounts

const SIGN = "(?:(?:US|A|AU|C|CA|NZ|HK|S|SG)?\\$|₹|€|£|¥|₩|₽|₦|₱|₫|Rs\\.?|INR|USD|EUR|GBP|AUD|CAD|NZD|SGD|HKD|AED|SAR|CHF|JPY|CNY|SEK|NOK|DKK|ZAR|BRL|MXN|KRW|PLN|THB|MYR|IDR|PHP|NGN|KES)";
const FIGURE = "\\d{1,3}(?:,\\d{2,3})+(?:\\.\\d+)?|\\d{1,3}(?:[ \\u00a0\\u202f]\\d{3})+(?!\\d)(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d{1,3}(?:\\.\\d{3})*(?:,\\d{1,2})?)?";
const SCALE = "(?:lakhs?|lacs?|crores?|cr|thousand|million|billion|trillion|mn|bn|[kKmM]|[bB])(?![\\p{L}\\p{N}])";
const MONEY = new RegExp(`(?<![\\p{L}\\p{N}$])(${SIGN})\\s?(${FIGURE})(?:\\s?(${SCALE}))?(?:\\s?[-–]\\s?(?:${SIGN})?\\s?(?:${FIGURE})(?:\\s?${SCALE})?|\\s?to\\s?${SIGN}\\s?(?:${FIGURE})(?:\\s?${SCALE})?|\\s?to\\s?(?:${FIGURE})\\s?${SCALE})?(?:\\s?/-)?(?![\\p{N}])`, "gu");
const UNIT_AFTER = "(?:rupees|dollars|euros|pounds(?: sterling)?|yen|dirhams|INR|USD|EUR|GBP|AUD|CAD|SGD|AED|CHF|JPY)";
const MONEY_AFTER = new RegExp(`(?<![\\p{L}\\p{N}$€£₹.,/-])(${FIGURE})(?:\\s?(${SCALE}))?\\s?(${UNIT_AFTER}|€|£)(?![\\p{L}\\p{N}])`, "gu");
/** Lakh and crore are money by themselves, unless a noun after them says what is being counted. */
const INDIAN = /(?<![\p{L}\p{N}$€£₹.,/-])(\d+(?:\.\d+)?)\s?(lakhs?|lacs?|crores?)(?=\s*(?:$|[.,;:)]|rupees\b|only\b|(?:per|a|each|in|for|or|and|to|as|on|by|from|at|shall|is|are|was|will|towards|plus|annually|monthly)\b))/giu;
const PERCENT = /(?<![\p{L}\p{N}.,/-])(\d{1,3}(?:[.,]\d{1,3})?)(?:\s?(?:-|–|to)\s?\d{1,3}(?:\.\d{1,3})?)?\s?(%|per\s?cent\b|percentage points?\b|basis points\b)(?:\s*(?:per annum|p\.\s?a\.|a year|per month))?/giu;

const SCALES: Record<string, number> = { lakh: 1e5, lac: 1e5, crore: 1e7, cr: 1e7, thousand: 1e3, k: 1e3, million: 1e6, mn: 1e6, m: 1e6, billion: 1e9, bn: 1e9, b: 1e9, trillion: 1e12 };
const CURRENCY: Record<string, string> = { "₹": "INR", rs: "INR", "rs.": "INR", rupees: "INR", $: "$", dollars: "$", "€": "EUR", euros: "EUR", "£": "GBP", pounds: "GBP", "pounds sterling": "GBP", us$: "USD", "¥": "JPY", yen: "JPY", dirhams: "AED" };
const currencyOf = (w: string) => CURRENCY[w.toLowerCase()] ?? w.toUpperCase();
/** A figure's worth: 1,00,000 and 100,000 and 1.000.000,50 all read as people write them. */
export function figure(raw: string): number {
  let t = raw.replace(/[ \u00a0\u202f]/g, "");
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(t) && (t.match(/\./g)?.length ?? 0) + (t.includes(",") ? 1 : 0) > 1) t = t.replace(/\./g, "").replace(",", ".");
  else if (/^\d+,\d{1,2}$/.test(t)) t = t.replace(",", ".");
  else t = t.replace(/,/g, "");
  return Number(t);
}

function amounts(text: string, take: (h: Hit) => void) {
  const put = (m: RegExpMatchArray, currency: string, n: string, scale = "") => {
    const start = m.index as number, raw = m[0].trimEnd(), worth = figure(n) * (SCALES[scale.toLowerCase().replace(/s$/, "")] ?? 1);
    if (!Number.isFinite(worth)) return;
    // A range is its own value, shown as written, never as its first figure.
    const range = /\d[^\d]*(?:-|–|to)\s?[^\d]*\d/.test(raw);
    take({ kind: "amounts", start, end: start + raw.length, value: raw, key: range ? raw.toLowerCase() : `${currencyOf(currency)}${worth}` });
  };
  for (const m of text.matchAll(MONEY)) put(m, m[1] ?? "", m[2] ?? "", m[3]);
  for (const m of text.matchAll(MONEY_AFTER)) put(m, m[3] ?? "", m[1] ?? "", m[2]);
  for (const m of text.matchAll(INDIAN)) put(m, "INR", m[1] ?? "", m[2]);
  for (const m of text.matchAll(PERCENT)) {
    const start = m.index as number, raw = m[0].trimEnd();
    take({ kind: "amounts", start, end: start + raw.length, value: raw, key: raw.toLowerCase().replace(/\s?(?:per\s?cent)/, "%").replace(/\s/g, "") });
  }
}

// ---------------------------------------------------------------- contacts

const EMAIL = /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}](?:[\p{L}\p{N}._%+-]{0,63})@(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,62})\.)+[\p{L}]{2,24}(?![\p{L}\p{N}@])/gu;
const WEB = /(?<![\p{L}\p{N}@./])(?:https?:\/\/|www\.)[^\s<>"“”‘’(){}[\]|\\^`]{3,300}/giu;
const PHONE = /(?<![\p{L}\p{N}.,/#-])(?:\+\d{1,3}[\s.-]?)?(?:\(\d{1,5}\)[\s.-]?)?\d{2,5}(?:[\s.-]?\d{2,5}){1,4}(?![\p{L}\p{N}/%])(?![.,-]\d)/gu;
const PHONE_LABEL = /(?:\b(?:tel(?:ephone)?|phone|ph|mobile|mob|cell|call|fax|helpline|toll[- ]free|whatsapp|contact (?:no|number))\b\.?(?:\s*(?:no|number|us|at|on))*\.?\s*[:.\-–]?\s*)$/i;
const ID_LABEL = /(?:\b(?:account|a\/c|invoice|order|ref(?:erence)?|id|no|number|policy|registration|reg|gstin|vat|pan|cin|isbn|issn|licen[cs]e|serial|po|customer|employee|version|section|clause)\b\.?|#)\s*(?:no\.?|number|id)?\s*[:.\-–#]?\s*$/i;

function contacts(text: string, take: (h: Hit) => void) {
  for (const m of text.matchAll(EMAIL)) take({ kind: "contacts", start: m.index, end: m.index + m[0].length, value: m[0], key: m[0].toLowerCase(), tag: "Email" });
  for (const m of text.matchAll(WEB)) {
    const value = m[0].replace(/[.,;:!?'*]+$/, "");
    if (!/^(?:https?:\/\/)?[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/iu.test(value)) continue;
    take({ kind: "contacts", start: m.index, end: m.index + value.length, value, key: value.toLowerCase().replace(/^https?:\/\//, "").replace(/\/$/, ""), tag: "Web address" });
  }
  for (const m of text.matchAll(PHONE)) {
    const value = m[0].trim(), digits = value.replace(/\D/g, ""), before = text.slice(Math.max(0, m.index - 40), m.index);
    const labelled = PHONE_LABEL.test(before);
    if (!labelled && ID_LABEL.test(before)) continue;
    const shaped = /^\+\d{1,3}[\s.-]?/.test(value) ? digits.length >= 9 && digits.length <= 15
      : /^\(\d{3}\)\s?\d{3}[\s.-]\d{4}$/.test(value) || /^\d{3}([.-])\d{3}\1\d{4}$/.test(value);
    if (!shaped && !(labelled && digits.length >= 7 && digits.length <= 13)) continue;
    take({ kind: "contacts", start: m.index, end: m.index + value.length, value, key: digits, tag: /fax/i.test(before.slice(-14)) ? "Fax" : "Phone" });
  }
}

// ---------------------------------------------------------------- duties

const MODAL = /\b(must not|shall not|may not|must|shall|(?:is|are) (?:required|obliged|obligated) to|(?:is|are) not (?:permitted|allowed) to|agrees? not to|agrees? to|undertakes? (?:not )?to|(?:is|are) responsible for)\b/i;
/** "Shall" that defines or explains rather than binds anyone. */
const NOT_DUTY = /^\s*(?:be (?:deemed|construed|interpreted|governed|read|understood|considered|void|valid|effective|binding|entitled)|mean|have (?:the|its|their) (?:same )?meanings?|have (?:the )?(?:right|option|discretion)|survive|prevail|apply|remain in (?:full )?force|not (?:be (?:deemed|construed|interpreted|liable)|apply|affect|constitute|limit|mean)|include|refer|commence|terminate|expire|be (?:available|suitable|possible|able|accurate|complete|appropriate|the case|reproduced exactly)|come into|inure|enure|supersede|constitute|take precedence|continue)\b/i;
/** "May not" that says something may turn out otherwise ("past results may not indicate …") rather than forbids it. */
const UNCERTAIN = /^\s+(?:always|necessarily|(?:reflect|indicate|represent|result|match|appear|occur|happen|exist|need|know|reali[sz]e|correspond|equal|add up|sum|reveal|succeed|recover|have been)\b|be (?:the|a|an|able|accurate|available|complete|correct|exact|identical|suitable|possible|sufficient|enough|indicative|representative|comparable|appropriate|applicable|relevant|reliable|visible|obvious|clear|aware|up)\b)/i;
const NEVER = /not/i;
const LEADING = /^(?:and|or|but|that|then|provided that|however|further|also|accordingly|therefore|thereafter|in addition|additionally|moreover|notwithstanding|(?:\(?[a-z0-9]{1,4}[).])|\d+(?:\.\d+)*\.?|[•▪·\-–—])[\s,]+/i;

const OPENER = /^(?:and\s+)?(?:if|when|where|unless|upon|after|before|on|in|at|during|for|within|subject to|except|without|as|once|while|following|notwithstanding|under|by|with|from|save|until|should|to|including|acting|having|being)\b/i;

/** Whom a duty is on: the words before the verb, back to the start of its clause. "" when they do not read as someone. */
export function dutySubject(before: string): string {
  let s = before.replace(/^.*[;:•]\s*/s, "").trim();
  for (let n = 0; n < 4; n++) { const t = s.replace(LEADING, ""); if (t === s) break; s = t; }
  // "If the fee is late, the Customer, at its own cost,": the parts that set the scene are not whom it is on.
  const parts = s.replace(/,$/, "").split(/,\s+/);
  while (parts.length > 1 && OPENER.test(parts.at(-1) as string)) parts.pop();
  s = (OPENER.test(parts[0] as string) ? (parts.at(-1) as string) : parts.join(", ")).replace(LEADING, "");
  s = s.replace(/\s+(?:hereby|also|each|further|always|therefore|thereafter|at all times|jointly and severally)$/i, "").trim();
  const words = s.split(/\s+/).filter(Boolean);
  if (!words.length || words.length > 9 || OPENER.test(s) || /[.!?]\s/.test(s) || !/\p{L}/u.test(s)) return "";
  if (/(?:^|\s)(?:there|this|that|these|those|which|who|what|nothing|and|or|not)$/i.test(s) || /^it$/i.test(s)) return "";
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function duty(sentence: string): Omit<Hit, "kind"> | null {
  if (/\?["'”’)]*$/.test(sentence)) return null;
  let from = 0;
  for (let n = 0; n < 4; n++) {
    const m = MODAL.exec(sentence.slice(from));
    if (!m) return null;
    const at = from + m.index, end = at + m[0].length, after = sentence.slice(end), modal = m[0].toLowerCase();
    from = end;
    // "Must-have", a verb with nothing after it, and "shall mean" bind nobody.
    if (/^-|^\s*[.;:,]?\s*$/.test(after) || NOT_DUTY.test(after) || (modal === "may not" && UNCERTAIN.test(after)) || (modal === "must" && /^\s+(?:have been|be true|surely)\b/i.test(after)) || /\b(?:a|the|this)\s+$/i.test(sentence.slice(0, at))) continue;
    const subject = dutySubject(sentence.slice(0, at));
    if (!subject) continue;
    const no = NEVER.test(modal) !== /^(?:neither|no|nobody|none)\b/i.test(subject); // "Neither party shall"
    return { start: at, end, value: subject, key: sentence.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim(), tag: no ? "Must not" : "Must" };
  }
  return null;
}

// ---------------------------------------------------------------- the whole document

const PROSE: ReadonlySet<Unit["type"]> = new Set(["paragraph", "small", "list", "quote"]);

/** The values in one passage, a longer match winning over one inside it. */
export function factsIn(text: string): Hit[] {
  const all: Hit[] = [];
  const take = (h: Hit) => { all.push(h); };
  contacts(text, take); dates(text, take); amounts(text, take);
  all.sort((a, b) => a.start - b.start || b.end - a.end);
  const out: Hit[] = [];
  for (const h of all) {
    const last = out.at(-1);
    if (last && h.start < last.end) { if (h.end - h.start > last.end - last.start) out[out.length - 1] = h; continue; }
    out.push(h);
  }
  return out;
}

export async function findFacts(model: ReadingModel, today: number, opts: WorkOptions = {}): Promise<Facts> {
  const breathe = breather(opts), units = unitsOf(model);
  type Row = Omit<Fact, "id"> & { date?: DateValue; order: number };
  const rows = new Map<string, Row>();
  let order = 0;
  const add = (u: Unit, s: { start: number; end: number }, h: Hit) => {
    const at = partAt(u, h.start), from = Math.max(s.start, at.at), to = Math.min(s.end, at.at + at.text.length);
    const place: Place = { page: at.page, label: at === u.parts[0] ? u.label : String(at.page), blockId: at.blockId, text: u.text.slice(from, to), mark: h.kind === "duties" ? [0, 0] : [h.start - from, Math.min(h.end, to) - from] };
    const id = `${h.kind}:${h.key}`, there = rows.get(id);
    if (!there) {
      const sentence = u.text.slice(s.start, s.end);
      rows.set(id, { kind: h.kind, value: h.value, ...(h.tag ? { tag: h.tag } : {}), sentence: clipRound(sentence, h.start - s.start, h.end - s.start, SENTENCE_MAX), places: [place], date: h.date, order: order++ });
      return;
    }
    if (!there.places.some((p) => p.page === place.page)) there.places.push(place);
    // The place where it is a deadline says more than one where it is only named.
    if (h.date?.deadline && there.date && !there.date.deadline) { there.date = h.date; there.places = [place, ...there.places.filter((p) => p.page !== place.page)]; there.sentence = clipRound(u.text.slice(s.start, s.end), h.start - s.start, h.end - s.start, SENTENCE_MAX); }
  };
  for (const u of units) {
    const wait = breathe(); if (wait) await wait;
    if (u.type === "code" || u.type === "equation") continue;
    const sentences = u.type === "table" ? [{ start: 0, end: u.text.length }] : sentencesOf(u.text);
    for (const h of factsIn(u.text)) add(u, sentenceAt(u.text, h.start, sentences), h);
    if (PROSE.has(u.type)) for (const s of sentences) {
      const d = duty(u.text.slice(s.start, s.end));
      if (d) add(u, s, { kind: "duties", ...d, start: d.start + s.start, end: d.end + s.start });
    }
  }
  const groups: Record<FactKind, Fact[]> = { dates: [], amounts: [], duties: [], contacts: [] };
  const more: Partial<Record<FactKind, number>> = {};
  /** Coming days first, soonest first; then what counts from something else; then what cannot be placed; past days last, latest first. */
  const rank = (d: DateValue | undefined): [number, number] => !d ? [2, 0] : d.day !== null ? (d.day >= today ? [0, d.day] : [3, -d.day]) : d.relative ? [1, 0] : [2, 0];
  const list = [...rows.values()];
  for (const kind of FACT_KINDS) {
    const mine = list.filter((r) => r.kind === kind);
    if (kind === "dates") mine.sort((a, b) => { const x = rank(a.date), y = rank(b.date); return x[0] - y[0] || x[1] - y[1] || a.order - b.order; });
    groups[kind] = mine.slice(0, FACT_LIMIT).map(({ date, order: _order, ...r }, i): Fact => {
      const when = !date || date.relative ? undefined : date.day !== null ? (date.month ? monthWords : whenWords)(date.day, today) : /\p{L}/u.test(r.value) ? "No year given" : "Day and month order not certain";
      return { id: `${kind}${i + 1}`, ...r, ...(date?.deadline ? { tag: "Deadline" } : {}), ...(when ? { when } : {}) };
    });
    if (mine.length > FACT_LIMIT) more[kind] = mine.length - FACT_LIMIT;
  }
  return { groups, more };
}

// ---------------------------------------------------------------- taking it elsewhere

/** One cell of a pasted table: on one line, and never a formula when a spreadsheet takes it in. Only a plain signed figure
 *  keeps its sign as it is: `+1-415-555-0133` would be worked out as a sum, and the text comes from a file anyone may have made. */
const cell = (t: string): string => {
  const one = t.replace(/[\t\r\n]+/g, " ").trim();
  return /^[=@+-]/.test(one) && !/^[+-]\d[\d\s.,]*%?$/.test(one) ? `'${one}` : one;
};
const HEAD: Record<FactKind, [string, string]> = { dates: ["Date", "Note"], amounts: ["Amount", "Note"], duties: ["Who", "Duty"], contacts: ["Contact", "Kind"] };
const pagesOf = (f: Fact) => f.places.map((p) => p.label).join(", ");
const note = (f: Fact) => [f.tag, f.when].filter(Boolean).join(", ");

/** Tab-separated rows with a heading row, which a spreadsheet pastes as a table. */
export function factsTable(kind: FactKind, facts: readonly Fact[]): string {
  const [a, b] = HEAD[kind], hasNote = facts.some((f) => note(f));
  return [[a, ...(hasNote ? [b] : []), "Sentence", "Pages"], ...facts.map((f) => [f.value, ...(hasNote ? [note(f)] : []), f.sentence, pagesOf(f)])]
    .map((r) => r.map(cell).join("\t")).join("\n");
}
/** The same rows as a list for a note, no longer than `max`: rows that do not fit are counted at its end. */
export function factsNote(kind: FactKind, facts: readonly Fact[], max = 20_000): string {
  const lines = [`## ${FACT_NAMES[kind]}`, ""];
  let size = lines.join("\n").length;
  for (const [i, f] of facts.entries()) {
    const line = `- **${f.value}**${note(f) ? ` (${note(f).toLowerCase()})` : ""}: ${f.sentence} (${f.places.length === 1 ? "page" : "pages"} ${pagesOf(f)})`;
    size += line.length + 1;
    if (size > max - 80) { lines.push("", `${facts.length - i} more ${facts.length - i === 1 ? "row is" : "rows are"} not in this note.`); break; }
    lines.push(line);
  }
  return lines.join("\n");
}
