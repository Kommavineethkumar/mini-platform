// "Put a PDF where it belongs" (Labs, `labsPaperTag`): the rules that say what an everyday paper is. On purpose they say nothing
// far more often than they could: a wrong tag costs more trust than a missing one. A kind is only said when the paper calls
// itself that at its head, when several signs of it stand apart from each other, and when the facts it needs are each found
// once. Two kinds at a time are none, but for a booking that also says it was paid. English only. Pure: no DOM, no SDK.
import type { ReadingModel } from "../reading/model";
import { agreed, firstSaid, type Found, type ItemsOf, type Money, moneyKey, Sheet, span } from "./look";
import { PAPER_PAGES } from "./limits";
import { shopOf } from "./names";

export type { Found, Money, Spot } from "./look";

/** How often a bill comes: what Bills reads as "1 month". */
export type Rhythm = "1 week" | "2 weeks" | "1 month" | "2 months" | "3 months" | "6 months" | "1 year";
export type BookingType = "flight" | "train" | "bus" | "car" | "stay" | "ticket";

export interface BillPaper { kind: "bill"; amount: Found<Money>; due: Found<number>; name: Found<string> | null; rhythm: Found<Rhythm> | null;
  /** It says that the money is taken by itself. */
  auto: boolean }
export interface ReceiptPaper { kind: "receipt"; total: Found<Money>; date: Found<number>; shop: Found<string> | null; item: Found<string> | null;
  serial: Found<string> | null; model: Found<string> | null;
  warranty: Found<{ months: number } | { until: number }> | null; back: Found<{ days: number } | { until: number }> | null }
export interface TravelPaper { kind: "travel"; type: BookingType; title: Found<string> | null; code: Found<string>; from: Found<number>; to: Found<number> | null;
  fromTime: Found<string> | null; toTime: Found<string> | null }
export interface RecipePaper { kind: "recipe"; name: Found<string>; serves: Found<number> | null; minutes: Found<number> | null; ingredients: Found<string[]>; steps: Found<string[]> }
export type Paper = BillPaper | ReceiptPaper | TravelPaper | RecipePaper;

/** A bill further back than this has most likely been paid. */
const BILL_BACK = 62, BILL_AHEAD = 400;
const RECEIPT_BACK = 3660, TRAVEL_AHEAD = 731, STAY_MAX = 92;

// ---------------------------------------------------------------- what none of them is

/** Papers that ask, offer, teach or show rather than bill, prove or confirm. Looked for at the head. */
const NOT_THE_THING = /\b(?:quotation|quote|estimate|pro[ -]?forma|proposal|purchase order|price list|rate card|brochure|catalogue|catalog|credit (?:note|memo)|delivery note|packing (?:slip|list)|remittance|statement of|(?:bank|account|card) statement|pay ?slip|payroll|tax return|sample|example|template|specimen|draft|how to|guide|tutorial|abstract|syllabus|newsletter|press release|terms (?:of (?:service|use)|and conditions|& conditions)|scope of work|minutes of|application form|order form|expense (?:report|claim)|claim form)\b/iu;
const AGREEMENT = /^(?:[\p{L}'’&-]+\s+){0,5}(?:agreement|contract|addendum|policy wording|lease)$/iu;
/** Said anywhere, these settle it. */
const NEVER = /\b(?:this is not an? (?:\p{L}+\s+)?(?:invoice|bill|receipt|ticket|demand)|opening balance|closing balance|minimum payment|credit limit|balance brought forward|void)\b/iu;

/** Words inside a web address or an email say nothing about the paper. */
const plain = (t: string): string => t.replace(/\S+@\S+|https?:\S+|www\.\S+/giu, " ").trim();
const refused = (s: Sheet): boolean => s.says(NEVER) || s.titled((t) => NOT_THE_THING.test(plain(t)) || AGREEMENT.test(plain(t)));

/** A line at the head that is the paper's own name for itself: "Tax invoice", "Your electricity bill", "Invoice INV-1042". */
const named = (word: string) => new RegExp(`^\\W*(?:(?:your|our|the)\\s+)?(?:[\\p{L}&'’-]+\\s+){0,3}(?:${word})(?:\\s*(?:$|[:#|,–-]|no\\b|number\\b|date\\b|for\\b|from\\b|dated\\b|ref\\b|copy\\b|to\\b|total\\b|summary\\b|[A-Z]*-?\\d))`, "iu");
/** "City Power Ltd        INVOICE": the letterhead and the paper's name on one line. */
const capped = (word: string) => new RegExp(`\\s(?:TAX |SALES )?${word}$`, "u");
const isInvoice = (t: string): boolean => INVOICE.test(t) || capped("(?:INVOICE|BILL)").test(t);
const isReceipt = (t: string): boolean => RECEIPT.test(t) || capped("RECEIPT").test(t);
const INVOICE = named("(?:e-)?invoice|bill(?!\\s+to)"), RECEIPT = named("receipt"), ORDER = /\b(?:order confirmation|confirmation of (?:your )?order|thank you for your (?:order|purchase)|your order (?:is confirmed|has been (?:placed|confirmed)))\b/iu;

/** A number or code of its own, whole: "Invoice no. INV-1042". One set in groups, "8812 4410", is not read as its first group. */
const CODE = /(?=[A-Z0-9./-]*\d)[A-Z0-9](?:[A-Z0-9./-]{1,22}[A-Z0-9])(?![\p{L}\p{N}]|[ ./-]\d)/gu;
/** Every number of that kind, also in a page's first line, which the reading model may leave out. */
const distinct = (s: Sheet, what: string): number => new Set([...numbered(s, what).map((f) => f.value),
  ...s.lines.flatMap((l) => [...l.matchAll(new RegExp(`\\b(?:${what})\\s*(?:no|number|ref|reference|#)\\b\\.?\\s*[:#]?\\s*(${CODE.source})`, "giu"))].map((m) => m[1] ?? ""))]).size;
const numbered = (s: Sheet, what: string) => s.words(new RegExp(`\\b(?:${what})(?!\\s+(?:date|total|amount|period|due))\\s*(?:no|number|nr|num|id|ref|reference|code|#)?\\b\\.?\\s*[:#]?`, "giu"), CODE).filter((f) => !/^\d{1,4}([-/])\d{1,2}\1\d{1,4}$/.test(f.value));

// ---------------------------------------------------------------- a bill

const DUE_AMOUNT = /\b(?:(?:total\s+)?(?:amount|balance)\s+(?:now\s+)?(?:due|payable|to pay|owed|owing)|total\s+(?:amount\s+)?(?:now\s+)?(?:due|payable|to pay)|(?:amount|total) you owe|please pay|to pay|new charges due|payment due(?!\s+(?:date|by|on)))\b/giu;
const TOTAL_AMOUNT = /\b(?:invoice total|bill total|grand total|total (?:invoice|bill) amount|total (?:incl(?:uding|\.)?|inc\.?) (?:vat|gst|tax)|total amount|total)\b/giu;
const DUE_DATE = /\b(?:(?:payment|amount|bill|invoice)?\s*due\s+(?:date|by|on|before)|payment due|(?:please\s+)?pay(?:able|ment)?\s+(?:(?:[A-Z]{3}\s?)?\p{Sc}?\s?\d[\d.,\s]{0,14}(?:\p{Sc}|[A-Z]{3})?\s+)?(?:by|on or before|before|no later than|not later than)|due(?!\s+(?:amount|to|from|within|upon|on receipt|immediately)))\b/giu;
const TAKEN_DATE = /\b(?:direct debit (?:date|on|will be (?:taken|collected) on)|(?:will be|to be) (?:taken|collected|charged|debited)(?: (?:from|to) your (?:bank |card |chosen )?(?:account|card))?(?: on| on or (?:after|around))|payment will be (?:taken|collected) on|(?:next|upcoming) (?:payment|charge|billing) (?:date|on))\b/giu;
const AUTO = /\b(?:(?:by|via|with|your) direct debit|direct debit (?:date|on|will)|auto[- ]?pay(?:ment)?(?: is)?(?: on| enabled| active)?|(?:will be|is) (?:automatically )?(?:charged|debited|taken|collected) (?:automatically|from your|to your)|you (?:do not|don['’]t) need to do anything|nothing to pay now)\b/iu;
/** A letter about a bill that was not paid. */
const CHASING = /\b(?:reminder|final notice|second notice|(?:is|are|now|remains?) (?:over|past )due|days overdue|collection agency|debt)\b/iu;

function bill(s: Sheet): BillPaper | null {
  if (s.titled((t) => /\b(?:overdue|past due|refund)\b/iu.test(t)) || s.says(CHASING)) return null;
  if (!s.titled(isInvoice)) return null;
  // Two invoices in one PDF: neither is the one.
  const numbers = numbered(s, "invoice|bill|account|customer|contract|policy");
  if (distinct(s, "invoice|bill") > 1) return null;
  const issued = s.by(/\b(?:invoice|bill|issue|billing|statement|tax point)\s+date\b|\b(?:date of issue|issued on|date issued)\b|^date\b/giu, s.dates);
  // "Invoice 7731" at the very top is a running head to the reading model, so it is looked for in the page's own lines too.
  if (!numbers.length && !issued.length && !s.titled((t) => /\b(?:invoice|bill)\s*(?:no\.?|number|#)?\s*[:#]?\s*[A-Z]*-?\d{3,}/iu.test(t))) return null;
  const before = s.units.flatMap((u) => s.money(u).filter((m) => /^\s*(?:is\s+)?(?:now\s+)?(?:due|payable|to pay)\b/iu.test(u.text.slice(m.end))).map((m) => s.found(u, m)));
  const amount = firstSaid([() => [...s.by(DUE_AMOUNT, s.money), ...before], () => totals(s, TOTAL_AMOUNT)], moneyKey);
  const due = agreed([...s.by(DUE_DATE, s.dates), ...s.by(TAKEN_DATE, s.dates)]);
  if (!amount || amount.value.amount <= 0 || !due || due.value < s.today - BILL_BACK || due.value > s.today + BILL_AHEAD) return null;
  // Due before it was written is not a date to rely on.
  if (issued.some((d) => d.value > due.value)) return null;
  if (settled(s)) return null;
  return { kind: "bill", amount, due, name: shopOf(s), rhythm: rhythm(s), auto: s.says(AUTO) };
}

/** "Total" and not "Subtotal", "Total VAT" or "Total items". */
function totals(s: Sheet, label: RegExp): Found<Money>[] {
  const strict = new RegExp(`(?<!sub[\\s-]?)${label.source}(?!\\s+(?:vat|gst|tax(?:es)?|savings?|discounts?|items?|qty|quantity|points|nights?|before|excl|ex\\b|net|weight|usage|units?|hours?))`, "giu");
  return s.by(strict, s.money);
}
/** It says that it is paid. "Payment received" alone can be about the bill before. */
const settled = (s: Sheet): boolean => /\b(?:paid in full|paid with thanks|invoice paid|nothing (?:more )?to pay)\b/iu.test(s.text) || s.units.some((u) => /^\W*paid\W*$/iu.test(u.text));

const BY_WORD: [Rhythm, RegExp][] = [
  ["1 week", /week(?:ly)?/], ["2 weeks", /(?:fortnight(?:ly)?|2 weeks|two weeks)/], ["1 month", /(?:month(?:ly)?|calendar month)/], ["2 months", /(?:2 months|two months)/],
  ["3 months", /(?:quarter(?:ly)?|3 months|three months)/], ["6 months", /(?:6 months|six months|half[- ]year(?:ly)?)/], ["1 year", /(?:year(?:ly)?|annum|annual(?:ly)?|12 months|twelve months)/],
];
const CHARGE = "(?:bill|charges?|plan|subscription|rent|rental|fees?|premium|instal?lments?|payments?|membership|service|package|standing charge)";
/** From the days it covers first, since that is what is billed; then from words beside what is charged. */
function rhythm(s: Sheet): Found<Rhythm> | null {
  const spans: Found<Rhythm>[] = [];
  for (const u of s.units) {
    const label = /\b(?:billing period|bill(?:ing)? (?:for|from)|period(?: covered| of supply)?|service period|charges (?:for|from)|for the period|covers|supply (?:from|period)|usage (?:from|period)|subscription period|rent(?:al)? (?:for|period)|period of insurance)\b/iu.exec(u.text), days = s.dates(u);
    const [a, b] = label ? days.filter((d) => d.start > label.index) : [];
    if (!a || !b || !/^[\s,]*(?:to|until|till|through|and|-|–|—)[\s,]*$/iu.test(u.text.slice(a.end, b.start))) continue;
    const n = b.value - a.value, value: Rhythm | null = n >= 6 && n <= 7 ? "1 week" : n >= 13 && n <= 14 ? "2 weeks" : n >= 27 && n <= 31 ? "1 month" : n >= 58 && n <= 62 ? "2 months" : n >= 88 && n <= 93 ? "3 months" : n >= 180 && n <= 185 ? "6 months" : n >= 363 && n <= 366 ? "1 year" : null;
    if (value) spans.push(s.found(u, { value, start: a.start, end: b.end }));
  }
  if (spans.length) return agreed(spans);
  const words: Found<Rhythm>[] = [];
  for (const u of s.units) {
    // "Interest of 1% a month on late payments" is no rhythm.
    if (/\b(?:interest|late|penalt|overdue|warranty|notice|cancel|save|instead)\w*/iu.test(u.text)) continue;
    for (const [value, w] of BY_WORD) {
      const m = new RegExp(`\\b(?:(?:${w.source})\\s+${CHARGE}|${CHARGE}(?:\\s+(?:is|are))?\\s*[,(:-]?\\s*(?:(?:billed|paid|charged|payable|due)\\s+)?(?:every\\s+|per\\s+|each\\s+|an?\\s+)?(?:${w.source}))\\b`, "iu").exec(u.text);
      if (m) words.push(s.found(u, { value, start: m.index, end: m.index + m[0].length }));
    }
  }
  return agreed(words);
}

// ---------------------------------------------------------------- a receipt

const PAID = /\b(?:paid|payment (?:received|method|type)|(?:visa|mastercard|master card|amex|maestro|debit card|credit card|contactless|apple pay|google pay|paypal|upi|cash)\b|change (?:due|given)|card (?:ending|payment)|auth(?:orisation|orization)? code|approved|charged to)\b/iu;
const TOTAL_PAID = /(?<!(?:cash|deposit|already|previously) )\b(?:(?:total\s+)?amount\s+paid|total\s+(?:amount\s+)?(?:paid|charged)|you paid|paid)\b/giu;
const TOTAL_WHOLE = /\b(?:grand total|order total|sale total|receipt total|total (?:incl(?:uding|\.)?|inc\.?) (?:vat|gst|tax)|total amount|total to pay)\b/giu;
const TOTAL = /\btotal\b/giu;
const BOUGHT = /\b(?:(?:purchase|order|transaction|payment|sale)\s+date|date (?:of (?:purchase|sale|payment|order)|paid|purchased|ordered)|(?:paid|purchased|bought|ordered|order placed|sold)(?:\s+on)?)\b/giu;
const DATED = /(?<!(?:due|delivery|expiry|return|birth|ship(?:ping|ped)?|arrival|start|end|valid|warranty)\s)\b(?:(?:receipt|invoice|issue|tax point)\s+date|date (?:of issue|issued|& time|and time|\/ ?time)|date)\b/giu;
const REFUNDED = /\b(?:refund (?:receipt|amount|total|issued)|(?:has been|was|were) (?:refunded|cancelled|canceled)|amount refunded|returned items|exchange receipt|deposit receipt|warehouse receipt|raffle)\b/iu;

function receipt(s: Sheet): ReceiptPaper | null {
  if (s.says(REFUNDED) || s.titled((t) => /^\W*refund\b/iu.test(t))) return null;
  const paidInvoice = s.titled(isInvoice) && settled(s);
  if (!s.titled((t) => isReceipt(t) || ORDER.test(t)) && !paidInvoice) return null;
  // Something is still to be paid.
  if (s.by(DUE_AMOUNT, s.money).some((m) => m.value.amount > 0) || s.by(DUE_DATE, s.dates).some((d) => d.value > s.today)) return null;
  if (!s.says(PAID)) return null;
  const orders = numbered(s, "receipt|order|transaction|invoice|sale|till"), taxed = s.says(/\b(?:sub[- ]?total|vat|gst|sales tax|tax)\b/iu);
  if (!orders.length && !taxed) return null;
  if (["receipt", "order", "invoice"].some((w) => distinct(s, w) > 1)) return null;
  // What was paid and what it came to are the same amount, or it is not clear which one was spent.
  const total = agreed([...s.by(TOTAL_PAID, s.money), ...s.by(TOTAL_WHOLE, s.money), ...totals(s, TOTAL)], moneyKey);
  const date = firstSaid([() => s.by(BOUGHT, s.dates), () => s.by(DATED, s.dates), () => lone(s)]);
  if (!total || total.value.amount <= 0 || !date || date.value > s.today || date.value < s.today - RECEIPT_BACK) return null;
  return { kind: "receipt", total, date, shop: shopOf(s), item: oneItem(s), serial: agreed(numbered(s, "serial|s\\/n|imei")), model: agreed(s.words(/\bmodel(?:\s*(?:no|number|name))?\b\.?\s*[:#]?/giu, CODE)), warranty: warranty(s), back: back(s) };
}
/** The only day the paper names, for a till receipt that writes it beside no word at all. */
const lone = (s: Sheet): Found<number>[] => {
  const all = s.units.flatMap((u) => s.dates(u).map((d) => s.found(u, d)));
  return agreed(all) ? all.slice(0, 1) : [];
};

const COUNTS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, ten: 10, twelve: 12 };
const N = "(\\d{1,3}|one|two|three|four|five|six|ten|twelve)";
const count = (w: string): number => COUNTS[w.toLowerCase()] ?? Number(w);
const everywhere = <T>(s: Sheet, re: RegExp, read: (m: RegExpMatchArray) => T | null): Found<T>[] => s.units.flatMap((u) => [...u.text.matchAll(re)].flatMap((m) => {
  const value = read(m);
  return value === null ? [] : [s.found(u, { value, start: m.index as number, end: (m.index as number) + m[0].length })];
}));

function warranty(s: Sheet): ReceiptPaper["warranty"] {
  const until = s.by(/\b(?:warranty|guarantee)\s+(?:is\s+)?(?:valid\s+)?(?:until|till|to|expires(?:\s+on)?|ends(?:\s+on)?|expiry(?:\s+date)?|end(?:\s+date)?)\b/giu, s.dates).filter((d) => d.value > s.today - RECEIPT_BACK);
  if (until.length) return map(agreed(until), (value) => ({ until: value }));
  const months = everywhere(s, new RegExp(`\\b${N}[\\s-]*(year|month)s?(?:['’]s?)?\\s+(?:(?:limited|full|manufacturer(?:['’]s)?|parts and labou?r|international|extended)\\s+){0,2}(?:warranty|guarantee)\\b`, "giu"), (m) => count(m[1] ?? "") * (/year/i.test(m[2] ?? "") ? 12 : 1));
  const after = everywhere(s, new RegExp(`\\b(?:warranty|guaranteed?)(?:\\s+(?:period|term|length))?\\s*(?::|is|of|for|\\|)?\\s*${N}[\\s-]*(year|month)s?\\b`, "giu"), (m) => count(m[1] ?? "") * (/year/i.test(m[2] ?? "") ? 12 : 1));
  const one = agreed([...months, ...after]);
  return one && one.value > 0 && one.value <= 600 ? { ...one, value: { months: one.value } } : null;
}
function back(s: Sheet): ReceiptPaper["back"] {
  const until = s.by(/\b(?:return(?:able|s|ed)?|exchange[ds]?)\s+(?:it\s+)?(?:by|until|before|accepted until|up to)\b/giu, s.dates);
  if (until.length) return map(agreed(until), (value) => ({ until: value }));
  const days = [
    ...everywhere(s, /\breturn(?:s|ed)?\b[^.;:\n]{0,40}?\b(?:within|for|up to)\s+(\d{1,3})\s+(?:calendar\s+)?days\b/giu, (m) => Number(m[1])),
    ...everywhere(s, /\b(\d{1,3})[\s-]days?\s+(?:free\s+)?(?:returns?|return (?:policy|window|period)|money[- ]back)\b/giu, (m) => Number(m[1])),
  ];
  const one = agreed(days);
  return one && one.value > 0 && one.value <= 365 ? { ...one, value: { days: one.value } } : null;
}
const map = <T, R>(f: Found<T> | null, fn: (v: T) => R): Found<R> | null => (f ? { ...f, value: fn(f.value) } : null);

const TAIL = /^\W*(?:sub[- ]?total|total|vat|gst|tax|sales tax|shipping|delivery|postage|discount|gift ?wrap|cash|card|visa|mastercard|change|paid|balance|amount)\b/iu;
/** What was bought, when the paper lists exactly one thing. */
function oneItem(s: Sheet): Found<string> | null {
  const label = agreed(s.words(/^\W*(?:item|product|description|article)(?:\s*(?:name|description))?\s*[:|]/giu, /\p{L}[^|\n]{2,80}/gu).filter((f) => !/^(?:qty|quantity|price|unit|amount|total|cost|date|details)\b/iu.test(f.value)));
  if (label) return short(label);
  const head = s.units.findIndex((u) => u.cells?.some((c) => /^(?:item|description|product|article|details)s?(?:\s+(?:name|description))?$/iu.test(c.trim())) && u.cells.some((c) => /\b(?:price|amount|total|cost)\b/iu.test(c)));
  const header = s.units[head], col = header?.cells?.findIndex((c) => /^(?:item|description|product|article|details)/iu.test(c.trim())) ?? -1;
  if (!header || col < 0) return null;
  const rows = [];
  for (const u of s.units.slice(head + 1)) {
    if (!u.cells || u.page !== header.page || u.cells.some((c) => TAIL.test(c))) break;
    rows.push(u);
  }
  const only = rows.length === 1 ? rows[0] : undefined, at = only && span(only, col), name = only?.cells?.[col] ?? "";
  return only && at && /\p{L}{3}/u.test(name) ? short(only && s.found(only, { value: name, start: at.start, end: at.end })) : null;
}
const short = (f: Found<string>): Found<string> => ({ ...f, value: f.value.replace(/^\d+\s*[x×]\s*/iu, "").slice(0, 80).trim() });

// ---------------------------------------------------------------- a booking

const BOOKED = /\b(?:booking|reservation|e-?tickets?|tickets?|boarding pass|itinerary|rental)\b/iu;
const NOT_BOOKED = /\b(?:(?:booking|reservation|flight|order|ticket|trip) (?:has been |was |is )?(?:cancelled|canceled|declined|refunded|on hold|not confirmed)|cancellation confirmation|booking request|price alert|wait(?:ing)?[- ]?list(?:ed)?|suggested itinerary|penalty|parking charge|support ticket|raffle|season ticket|gift card|gift voucher|travel insurance|visa application)\b/iu;
const LOCATOR = /(?<![\p{L}\p{N}])(?:(?=[A-Z0-9.-]*\d)[A-Z0-9][A-Z0-9.-]{2,18}[A-Z0-9]|[A-Z]{6})(?![\p{L}\p{N}]|[ .-]\d)/gu;
const BOOKING_CODE = /\b(?:(?:airline |hotel |rail )?(?:booking|reservation|confirmation|collection)\s*(?:reference|ref|code|no|number|id|locator|#)\b\.?(?:\s*(?:no|number|code)\b\.?)?(?:\s*\((?:pnr|ref)\))?|record locator|pnr(?:\s+(?:code|no|number))?|confirmation\s*[:#])\s*[:#|]?/giu;
const TICKET_CODE = /\b(?:(?:e-?)?ticket|order)\s*(?:reference|ref|code|no|number|id|#)\b\.?\s*[:#|]?/giu;
/** Days that are about the paper, not the journey. */
const ABOUT_PAPER = /\b(?:booked|issued|issue date|date of issue|booking date|order date|ordered|purchased|paid|payment|printed|created|reserved|cancel\w*|refund\w*|valid|expir\w*|birth|dob|check[- ]?in (?:opens|closes)|terms|updated|until|before|invoice)\b[^\n]{0,40}$/iu;

/** The day of the one journey: every day the paper names, apart from when it was booked and the like, is that day or the next. */
function journeyDay(s: Sheet, label: RegExp): Found<number> | null {
  const said = s.by(label, s.dates), all = s.units.flatMap((u) => s.dates(u).filter((d) => !ABOUT_PAPER.test(u.text.slice(0, d.start))).map((d) => s.found(u, d)));
  const first = said.length ? agreed(said) : all.reduce<Found<number> | null>((a, b) => (a && a.value <= b.value ? a : b), null);
  return first && all.every((d) => d.value === first.value || d.value === first.value + 1) ? first : null;
}
const CITY = /\p{Lu}[\p{L}'’.-]+(?:\s+\p{Lu}[\p{L}'’.-]+){0,3}/gu;
const NOT_CITY = /^(?:Terminal|Gate|Seat|Platform|Coach|Date|Time|Your|The|Booking|Passenger|Flight|Train|Departure|Arrival|Depart|Arrive|Mon|Tue|Wed|Thu|Fri|Sat|Sun|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Oct|Nov|Dec|Pay|Total)\b/u;
function headingTo(s: Sheet): Found<string> | null {
  const pairs = s.units.filter((u) => u.text.length <= 160).flatMap((u) => [...u.text.matchAll(/(\p{Lu}[\p{L}'’. -]{1,40}?)(?:\s*\([A-Z]{3}\))?\s*(?:\bto\b|→|➔|–>|->|\s[–-]\s)\s*(\p{Lu}[\p{L}'’.-]+(?:\s+\p{Lu}[\p{L}'’.-]+){0,2})/gu)].flatMap((m) => {
    const name = m[2] ?? "", at = (m.index as number) + m[0].lastIndexOf(name);
    return NOT_CITY.test(name) || NOT_CITY.test(m[1] ?? "") ? [] : [s.found(u, { value: name.trim(), start: at, end: at + name.length })];
  }));
  if (pairs.length) return agreed(pairs, (v) => v.toLowerCase());
  return agreed(s.words(/\b(?:to|destination|arrival|arrives?(?:\s+at)?|arriving(?:\s+(?:at|in))?)\s*[:|]/giu, CITY).filter((f) => !NOT_CITY.test(f.value)), (v) => v.toLowerCase());
}

const DEPART = /\b(?:depart(?:ure|s|ing)?|leaves?|leaving)(?:\s+(?:date|time|at|on))?\b/giu, ARRIVE = /\b(?:arriv(?:al|es?|ing))(?:\s+(?:date|time|at|on))?\b/giu;
const TRAVEL_DATE = /\b(?:depart(?:ure|s|ing)?(?:\s+(?:date|on))?|(?:travel|flight|journey) date|date of (?:travel|journey)|outbound)\b/giu;
/** A time by its label, also after the day that stands between them: "Departure 14 May 2027, 10:15". */
function timeBy(s: Sheet, label: RegExp): Found<string> | null {
  const near = s.units.flatMap((u) => [...u.text.matchAll(label)].flatMap((m) => {
    const end = (m.index as number) + m[0].length, t = s.times(u).find((x) => x.start >= end);
    if (!t) return [];
    let gap = u.text.slice(end, t.start);
    for (const d of s.dates(u).filter((x) => x.start >= end && x.end <= t.start).reverse()) gap = u.text.slice(end, d.start) + u.text.slice(d.end, t.start);
    return gap.length <= 60 && !new RegExp(`${DEPART.source}|${ARRIVE.source}|\\b(?:check|gate|boarding|doors|by)\\b`, "iu").test(gap) && !/\d/.test(gap) ? [s.found(u, t)] : [];
  }));
  const list = near.length ? near : s.by(label, s.times);
  return agreed(list);
}

type Trip = Omit<TravelPaper, "kind" | "code">;
/** A pair of days, in and out, each said once. */
function between(s: Sheet, a: RegExp, b: RegExp, max: number): Pick<Trip, "from" | "to" | "fromTime" | "toTime"> | null {
  const from = agreed(s.by(a, s.dates)), to = agreed(s.by(b, s.dates));
  if (!from || !to || to.value < from.value || to.value - from.value > max) return null;
  return { from, to: to.value === from.value ? null : to, fromTime: timeBy(s, a), toTime: timeBy(s, b) };
}
function stay(s: Sheet): Trip | null {
  if (!s.says(/\b(?:hotel|hostel|inn|guest ?house|apartment|resort|lodge|villa|b&b|bed and breakfast|motel|property|accommodation)\b/iu) || !s.says(/\b(?:nights?|rooms?|guests?)\b/iu)) return null;
  const at = between(s, /\bcheck[- ]?in(?:\s+(?:date|on))?\b|\barrival(?:\s+date)?\b/giu, /\bcheck[- ]?out(?:\s+(?:date|on))?\b|\bdeparture(?:\s+date)?\b/giu, STAY_MAX);
  if (!at?.to) return null;
  const label = agreed(s.words(/^\W*(?:hotel|property|accommodation|hostel)(?:\s+name)?\s*[:|]/giu, /\p{Lu}[^|,\n]{2,70}/gu), (v) => v.toLowerCase());
  const places = s.top.filter((u) => u.text.length <= 90).flatMap((u) => [...u.text.matchAll(/(?:\p{Lu}[\p{L}'’&-]+\s+){0,4}(?:Hotel|Hostel|Inn|Resort|Lodge|Villa|Guesthouse|Apartments?)(?:\s+(?!Booking|Reservation|Confirmation|Check|Reference|Details)\p{Lu}[\p{L}'’&-]+){0,3}/gu)].filter((m) => m[0].includes(" ")).map((m) => s.found(u, { value: m[0], start: m.index as number, end: (m.index as number) + m[0].length })));
  const title = label ?? agreed(places.filter((p) => !/^(?:Your|Our|The)\s+\p{L}+$/u.test(p.value)), (v) => v.toLowerCase());
  return { type: "stay", title, ...at };
}
function car(s: Sheet): Trip | null {
  if (!s.says(/\b(?:car (?:hire|rental)|rental (?:car|agreement|vehicle)|vehicle)\b/iu) || !s.says(/\bdriver\b/iu)) return null;
  const at = between(s, /\b(?:pick[- ]?up|collection)(?:\s+(?:date|on|time))?\b/giu, /\b(?:drop[- ]?off|return)(?:\s+(?:date|on|time))?\b/giu, STAY_MAX);
  return at && { type: "car", title: null, ...at };
}
const FLIGHT_NO = /(?<![\p{L}\p{N}])(?:[A-Z]{2}|[A-Z]\d|\d[A-Z])\s?\d{1,4}(?![\p{L}\p{N}])/gu;
/** One leg of a journey: a paper with a way there and a way back, or a change on the way, is more than one booking holds. */
function leg(s: Sheet, type: "flight" | "train" | "bus"): Trip | null {
  if (!s.says(new RegExp(DEPART.source, "iu")) || !s.says(new RegExp(ARRIVE.source, "iu"))) return null;
  if (s.says(/\b(?:return (?:flight|journey|train)|inbound|outbound and|connecting|connection|change at|leg 2|flight 2|2 stops?|1 stop|layover)\b/iu)) return null;
  let number: Found<string> | null = null;
  if (type === "flight") {
    const all = s.words(/\bflight(?:\s*(?:no|number|#))?\b\.?\s*[:#|]?/giu, FLIGHT_NO);
    number = agreed(all, (v) => v.replace(/\s/g, ""));
    if (!number || !s.says(/\b(?:passenger|traveller|traveler|boarding|seat)\b/iu)) return null;
  } else if (!s.titled((t) => (type === "train" ? /\b(?:train|rail|railway)\b/iu : /\bbus\b|\bcoach (?:ticket|travel|booking|reservation)\b/iu).test(t)) || !s.says(/\b(?:passengers?|adults?|seat|coach|platform)\b/iu)) return null;
  const from = journeyDay(s, TRAVEL_DATE);
  if (!from) return null;
  const landed = agreed(s.by(ARRIVE, s.dates)), to = landed && landed.value === from.value + 1 ? landed : null;
  const place = headingTo(s), word = type === "flight" ? "Flight" : type === "train" ? "Train" : "Bus";
  const title = place ? { ...place, value: `${word} to ${place.value}` } : number ? { ...number, value: `Flight ${number.value}` } : null;
  return { type, title, from, to, fromTime: timeBy(s, DEPART), toTime: timeBy(s, ARRIVE) };
}
function event(s: Sheet): Trip | null {
  if (!s.titled((t) => /\b(?:e-?)?tickets?\b/iu.test(t))) return null;
  const signs = [/\bvenue\b/iu, /\bdoors?(?:\s+open)?\b/iu, /\badmi(?:t|ssion|ts)\b/iu, /\bseat\b/iu, /\brow\b/iu, /\bgate\b/iu, /\bevent\b/iu, /\bentry\b/iu].filter((re) => s.says(re)).length;
  if (signs < 2 || s.says(/\b(?:flight|train|coach|bus|passenger|check[- ]?out)\b/iu)) return null;
  const from = journeyDay(s, /\b(?:event date|date of event|date)\b/giu);
  if (!from) return null;
  const title = agreed(s.words(/^\W*(?:event|show|film|exhibition|concert|match|performance)(?:\s+name)?\s*[:|]/giu, /[\p{L}\d][^|\n]{2,80}/gu), (v) => v.toLowerCase());
  return { type: "ticket", title, from, to: null, fromTime: timeBy(s, /\b(?:starts?(?:\s+at)?|start time|time|kick[- ]?off|performance)\b/giu), toTime: null };
}

function travel(s: Sheet): TravelPaper | null {
  if (!s.titled((t) => BOOKED.test(t)) || s.says(NOT_BOOKED) || (s.text.match(/\bday \d{1,2}\b/giu) ?? []).length > 1) return null;
  const code = firstSaid([() => s.words(BOOKING_CODE, LOCATOR), () => s.words(TICKET_CODE, LOCATOR)]);
  if (!code) return null;
  const all = [stay(s), car(s), leg(s, "flight"), leg(s, "train"), leg(s, "bus")].filter((t) => t !== null), one = all.length ? all : [event(s)].filter((t) => t !== null);
  const [trip] = one;
  if (!trip || one.length > 1) return null;
  const end = trip.to?.value ?? trip.from.value;
  return end < s.today || trip.from.value > s.today + TRAVEL_AHEAD ? null : { kind: "travel", code, ...trip };
}

// ---------------------------------------------------------------- a recipe

const INGREDIENTS = /^\W*(?:the\s+)?ingredients\s*:?\W*$/iu, METHOD = /^\W*(?:the\s+)?(?:method|directions|instructions|preparation|steps|how to make it)\s*:?\W*$/iu;
const QUANTITY = /^\W*(?:\d|[½¼¾⅓⅔⅛]|an?\s|one\s|two\s|three\s|half\s|pinch|handful|salt\b|pepper\b|oil\b|a few\b|some\b|juice\b|zest\b|sprig|knob|splash)/iu;
const NOT_STEP = /^\W*(?:notes?|tips?|nutrition(?:al)?(?:\s+\p{L}+)?|storage|to serve with|comments?|related recipes|source|per serving|copyright|©)\b/iu;
/** An address, a link or a long number has no place in a recipe that is handed on. */
const PRIVATE = /\S@\S|https?:|www\.|\d{7,}/iu;
const COOKS = /\b(?:add|bake|beat|blend|boil|bring|chop|combine|cook|cool|cover|cut|drain|fold|fry|grate|grease|grill|heat|knead|leave|mash|melt|mix|peel|place|pour|preheat|put|reduce|remove|rest|rinse|roast|roll|season|serve|sift|simmer|slice|soak|spoon|spread|sprinkle|steam|stir|taste|toss|transfer|turn|warm|wash|whisk)\b/iu;

function recipe(s: Sheet): RecipePaper | null {
  if (s.model.pages.length > 4) return null;
  // More than one list of ingredients is a cookery book or an article.
  const lists = s.units.filter((u) => INGREDIENTS.test(u.text)), methods = s.units.filter((u) => METHOD.test(u.text)), [a] = lists, [b] = methods;
  if (!a || !b || lists.length > 1 || methods.length > 1) return null;
  const i = s.units.indexOf(a), k = s.units.indexOf(b);
  if (k - i < 4) return null;
  const parts: string[] = [];
  for (const u of s.units.slice(i + 1, k)) {
    const t = u.text.replace(/^[\s•▪·*–-]+/u, "").trim(), last = parts.at(-1);
    // The end of a long line, set on the next one.
    if (last && last.length > 30 && /^\p{Ll}/u.test(t) && !QUANTITY.test(t)) parts[parts.length - 1] = `${last} ${t}`; else if (t.length > 1 && !PRIVATE.test(t)) parts.push(t);
  }
  // Steps run over several lines, so they are read as passages; one that holds them all is cut at their numbers.
  const at = s.passages.findIndex((u) => METHOD.test(u.text)), told = s.passages.slice(at + 1).flatMap((u) => u.text.split(/(?<=[.!?])\s+(?=\d{1,2}[.)]\s+\p{Lu})/u).map((text) => ({ text }))), stop = told.findIndex((u) => NOT_STEP.test(u.text)), steps = (stop < 0 ? told : told.slice(0, stop)).filter((u) => !PRIVATE.test(u.text)).map((u) => u.text.replace(/^\W*(?:step\s*)?\d{1,2}\s*[.):]\s*/iu, "").trim()).filter((t) => t.length > 3);
  if (parts.length < 3 || parts.length > 60 || parts.some((t) => t.length > 160) || parts.filter((t) => QUANTITY.test(t)).length < parts.length * 0.6) return null;
  if (!steps.length || steps.length > 40 || steps.filter((t) => COOKS.test(t)).length < steps.length * 0.6) return null;
  const head = s.units.slice(0, i).find((u) => u.type === "heading" && !/^\W*(?:recipe|recipes|serves|prep)\W*$/iu.test(u.text)) ?? s.units[0];
  if (!head || s.units.indexOf(head) >= i || head.text.length > 80 || /[.!?]$/.test(head.text.trim()) || !/\p{L}{3}/u.test(head.text)) return null;
  const whole = (u: typeof a, value: string[]) => s.found(u, { value, start: 0, end: u.text.length });
  const serves = agreed(everywhere(s, /\b(?:serves|servings|makes(?: enough)? for|yield)\s*[:|]?\s*(\d{1,2})(?!\s*(?:[-–]|to|or)\s*\d)\b/giu, (m) => Number(m[1])));
  const minutes = agreed(everywhere(s, /\b(?:total(?: time)?|ready in|takes)\s*[:|]?\s*(?:(\d{1,2})\s*(?:hours?|hrs?|h)\b\.?\s*(?:and\s*)?)?(?:(\d{1,3})\s*(?:minutes?|mins?|m)\b)?/giu, (m) => (m[1] || m[2] ? Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0) : null)));
  return { kind: "recipe", name: s.found(head, { value: head.text.replace(/\s+recipe$/iu, "").trim(), start: 0, end: head.text.length }),
    serves: serves && serves.value > 0 ? serves : null, minutes: minutes && minutes.value > 0 && minutes.value <= 1440 ? minutes : null, ingredients: whole(a, parts), steps: whole(b, steps) };
}

// ---------------------------------------------------------------- which one

/** What this PDF is, or null: the usual answer. `today` is the person's own day, as days since 1970. */
export function readPaper(model: ReadingModel, today: number, items?: ItemsOf): Paper | null {
  if (model.partial || !model.pages.length || model.pages.length > PAPER_PAGES) return null;
  const s = new Sheet(model, today, items);
  const dish = recipe(s);
  if (refused(s)) return null;
  const trip = travel(s), rest = [bill(s), receipt(s), dish].filter((p) => p !== null);
  if (trip) return rest.some((p) => p.kind !== "receipt") ? null : trip;
  return rest.length === 1 ? (rest[0] as Paper) : null;
}
