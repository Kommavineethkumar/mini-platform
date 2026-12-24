// A receipt as entries for the apps it belongs in: a cost for Spending, what was bought for Belongings (with its warranty)
// and a bill that comes again for Bills. The model reads the photo or the text and calls `agent.receipt.review.v1` with what
// it read; the action checks it here, marks what is not sure and what is in those apps already, and saves nothing. The
// person gets it as one card in the chat (ui/ReceiptCard.tsx), changes what is wrong, and their press saves it.
//
// Two rules hold everywhere: a card number is taken out before anything is kept (`withoutCard`), and what is not sure is
// said, never filled in quietly. Pure: no platform, no storage.
import { redactSecrets, REDACTED } from "./memory/safety";
import { cardNumbersIn } from "./stain-number";
import type { ActionInfo } from "./types";

export const RECEIPT_REVIEW = "agent.receipt.review.v1";
export type ReceiptApp = "spending" | "belongings" | "bills";
/** The action that saves a row, and the app's name on the card. */
export const RECEIPT_APPS: Readonly<Record<ReceiptApp, { app: string; name: string; add: string }>> = {
  spending: { app: "dev.mini.spending", name: "Spending", add: "spending.add.v1" },
  belongings: { app: "dev.mini.belongings", name: "Belongings", add: "belongings.add.v1" },
  bills: { app: "dev.mini.bills", name: "Bills", add: "bills.add.v1" },
};
export const MAX_THINGS = 8;

export type FieldValue = string | number | boolean;
/** One suggested entry. `doubts` holds the fields to look at, each with why. */
export interface ReceiptRow {
  id: string;
  app: ReceiptApp;
  /** Ticked when the card opens: false when it is in the app already. */
  on: boolean;
  fields: Record<string, FieldValue>;
  doubts?: Record<string, string>;
  /** The entry that seems to be this one, in words. */
  there?: string;
}
export interface ReceiptReview {
  /** This review's own id: what was saved from it is kept under it. */
  id: string;
  /** Where Mini keeps that this receipt was saved (`receiptKey`); absent when the receipt has no total to know it by. */
  key?: string;
  shop: string;
  date: string;
  /** Why the day is to be looked at. A receipt has one day, so it is asked once and holds for every row. */
  dateDoubt?: string;
  number?: string;
  rows: ReceiptRow[];
  /** When the same receipt was saved before. */
  savedBefore?: number;
  /** Each app's own currency, by app, for the amounts on the card. */
  currency: Partial<Record<ReceiptApp, string>>;
  /** Spending's categories, for the card's list. */
  categories?: string[];
  /** Apps the receipt has something for that are not installed. */
  missing?: ReceiptApp[];
}

// ------------------------------------------------------------------ card numbers

/** What shops print of a card: "VISA ************1234", "card ending in 1234", "xxxx xxxx xxxx 1234". The digits go, the name of the card stays. */
const MASKED = /(?:[*xX•·#.]{2,}[ -]?){1,4}\d{2,6}(?!\d)|(?<=\b(?:ending(?: (?:in|with))?|last (?:four|4)(?: digits)?|endet auf|se terminant par|terminad[ao] en)[: ]{0,2})\d{2,6}(?!\d)|(?<=\b(?:visa|master ?card|maestro|amex|american express|rupay|discover|diners|jcb|debit|credit|card)(?: card)?(?: (?:no|number|nr))?[.:#]? ?)\d{4}(?!\d)/gi;

/** A card's number in its groups, with or without a check digit that fits: a photo can be read wrong by one. */
const LONG = /(?<!\d)(?:\d{4}[ .-]?){3}\d{1,7}(?!\d)|(?<!\d)3[47]\d\d[ .-]?\d{6}[ .-]?\d{5}(?!\d)/g;

/** `text` with every card number taken out: a whole one, and the last digits a shop prints of one. */
export function withoutCard(text: string): string {
  // Whole numbers first: the check for other secrets can take 12 digits of 16 for an identity number, and leave the last four.
  let whole = text;
  for (const at of cardNumbersIn(whole).reverse()) whole = `${whole.slice(0, at.index)}${REDACTED}${whole.slice(at.end)}`;
  const t = redactSecrets(whole.replace(LONG, REDACTED)).text.replace(MASKED, REDACTED);
  return t.includes(REDACTED) ? t.split(REDACTED).join(" ").replace(/[ \t]{2,}/g, " ").replace(/\s+([,.;:)])/g, "$1").trim() : t;
}

/**
 * The words of a PDF with every card number taken out. A PDF's letters are exact, so a long number is a card's only when its check
 * digit fits, and the rest (an invoice number, a barcode) stays. A row of dots is a line that leads to an amount, not a hidden digit.
 */
export function pdfWithoutCards(text: string): string {
  let t = text;
  for (const at of cardNumbersIn(t).reverse()) t = `${t.slice(0, at.index)}${LEFT_OUT}${t.slice(at.end)}`;
  return t.replace(MASKED, (m) => (/[*xX•·#]{2}|^\d+$/.test(m) ? LEFT_OUT : m));
}
const LEFT_OUT = "[card number left out]";

/** What the model sent, with card numbers taken out of every text in it, before the call is kept with the chat. */
export function receiptInputSafe(v: unknown): unknown {
  if (typeof v === "string") return withoutCard(v);
  if (typeof v === "number") return Number.isInteger(v) && Math.abs(v) >= 1e12 ? undefined : v;
  if (Array.isArray(v)) return v.map(receiptInputSafe);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, receiptInputSafe(x)]));
  return v;
}

// ------------------------------------------------------------------ reading what the model sent

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const words = (v: unknown, max: number): string => (typeof v === "string" ? withoutCard(v.slice(0, 2000)).replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim().slice(0, max).trim() : "");
/** An amount above 0. A price is never as long as a card or account number. */
const money = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v > 0 && v < 1e10 ? Math.round(v * 1000) / 1000 : undefined);
const whole = (v: unknown, max: number): number | undefined => (typeof v === "number" && Number.isInteger(v) && v > 0 && v <= max ? v : undefined);
const DAY = /^(\d{4})-(\d\d)-(\d\d)$/;
export function isDay(v: unknown): v is string {
  const m = typeof v === "string" ? DAY.exec(v) : null;
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === v;
}
const dayNumber = (d: string): number => Date.parse(`${d}T00:00:00Z`) / 86_400_000;
const daysApart = (a: string, b: string): number => Math.abs(dayNumber(a) - dayNumber(b));

const RHYTHM = /^(?:every )?(\d{1,2} )?(day|week|month|year)s?$/i;
const RHYTHM_WORDS: Record<string, string> = { daily: "1 day", weekly: "1 week", fortnightly: "2 weeks", monthly: "1 month", quarterly: "3 months", "half-yearly": "6 months", yearly: "1 year", annually: "1 year", annual: "1 year" };
/** "monthly", "every 3 months" or "1 year" as Bills takes it. */
export function rhythmOf(v: unknown): { every: number; unit: "day" | "week" | "month" | "year"; text: string } | undefined {
  const t = words(v, 40).toLowerCase(), m = RHYTHM.exec(RHYTHM_WORDS[t] ?? t);
  if (!m) return undefined;
  const every = m[1] ? Number(m[1]) : 1, unit = m[2]!.toLowerCase() as "month";
  return every > 0 ? { every, unit, text: `${every} ${unit}${every === 1 ? "" : "s"}` } : undefined;
}

/** The first payment after `today`, counted on from the day on the receipt. A 31st falls on the last day of a shorter month. */
export function nextPayment(from: string, every: number, unit: "day" | "week" | "month" | "year", today: string): string {
  const [y, m, d] = from.split("-").map(Number) as [number, number, number];
  for (let i = 1; i < 2000; i++) {
    const n = i * every;
    let at: Date;
    if (unit === "day" || unit === "week") at = new Date(Date.UTC(y, m - 1, d + n * (unit === "week" ? 7 : 1)));
    else {
      const month = m - 1 + n * (unit === "year" ? 12 : 1);
      at = new Date(Date.UTC(y, month, Math.min(d, new Date(Date.UTC(y, month + 1, 0)).getUTCDate())));
    }
    const day = at.toISOString().slice(0, 10);
    if (day > today) return day;
  }
  return today;
}

const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").map((x) => x.trim()) : []);
const HARD = "Hard to read";
const OLD_DAYS = 366;

/** Two names for the same thing or shop: a word of three letters or more in common, or one name inside the other. */
export function alike(a: string, b: string): boolean {
  const of = (s: string) => new Set(s.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !COMMON.has(w)));
  const x = of(a), y = of(b);
  return [...x].some((w) => y.has(w));
}
const COMMON = new Set("the and for from with inc ltd llc gmbh pvt limited store shop online com www plan subscription".split(" "));

// ------------------------------------------------------------------ what the apps hold

/** What was found in the three apps. An app that is not installed, or did not answer, is left out. */
export interface AppsNow {
  spending?: { currency: string; categories: string[]; entries: { date: string; amount: number; what: string; moneyBack?: boolean }[] };
  belongings?: { currency: string; things: { name: string; bought?: string; from?: string; serial?: string; model?: string }[] };
  bills?: { currency: string; bills: { name: string; over: boolean; howOften?: string; amount?: number }[] };
}
/** One time a receipt was saved: under `receiptKey`, newest last. */
export interface SavedReceipt { review: string; at: number; shop: string; number?: string; entries: SavedEntry[] }
/** An entry that was saved, by the row it came from, with how its app takes it back. */
export interface SavedEntry { row: string; app: ReceiptApp; title: string; /** What the app calls it, to open it there. */ id?: string; undo?: { action: string; input: unknown } }

/** Where a receipt is remembered. Its day and total are what every reading of it has in common; `sameReceipt` compares the rest. */
export const receiptKey = (date: string, total: number): string => `receipt:${date}:${Math.round(total * 1000)}`;
export function sameReceipt(a: { shop: string; number?: string }, b: { shop: string; number?: string }): boolean {
  if (a.number && b.number) return a.number === b.number;
  return !a.shop || !b.shop || alike(a.shop, b.shop) || a.shop.toLowerCase() === b.shop.toLowerCase();
}
export function readSaved(v: unknown): SavedReceipt[] {
  return Array.isArray(v) ? v.filter((x): x is SavedReceipt => isObj(x) && typeof x.review === "string" && typeof x.at === "number" && typeof x.shop === "string" && Array.isArray(x.entries)) : [];
}

// ------------------------------------------------------------------ the review

const invalid = (message: string): Error => Object.assign(new Error(message), { code: "invalid_input" });

/** The receipt as rows for the apps. `saved` is what is kept under a key (`receiptKey`), for the receipt the input turns out to be. */
export async function reviewReceipt(raw: unknown, ctx: { today: string; id: string; apps: (shape: { date: string; things: string[]; bill: boolean }) => Promise<AppsNow>; saved: (key: string) => Promise<SavedReceipt[]> }): Promise<ReceiptReview> {
  const o = isObj(raw) ? raw : {}, { today } = ctx;
  const shop = words(o.shop, 80), total = money(o.total), number = words(o.number, 60).replace(/\s+/g, "") || undefined;
  const code = words(o.currency, 3).toUpperCase(), currency = /^[A-Z]{3}$/.test(code) ? code : "";
  const unsure = new Set(list(o.unsure));
  const things = (Array.isArray(o.belongings) ? o.belongings : []).filter(isObj).filter((t) => words(t.name, 120)).slice(0, MAX_THINGS);
  const bill = isObj(o.bill) ? o.bill : undefined;
  if (total === undefined && !things.length && !bill) throw invalid("Nothing to suggest: give the receipt's total, what was bought to keep, or the bill that comes again.");

  const date = isDay(o.date) ? o.date : today;
  const dateDoubt = !isDay(o.date) ? "No date found, so this is today" : date > today ? "This day is still to come" : daysApart(date, today) > OLD_DAYS ? "More than a year ago" : unsure.has("date") ? HARD : "";
  const lines = Array.isArray(o.lines) ? o.lines.filter((n): n is number => typeof n === "number" && Number.isFinite(n)) : [];
  const sum = Math.round(lines.reduce((a, b) => a + b, 0) * 100) / 100;
  const totalDoubt = total !== undefined && lines.length && Math.abs(sum - total) > 0.011 ? `The lines add up to ${sum}` : unsure.has("total") ? HARD : "";
  const billRhythm = bill ? rhythmOf(bill.howOften) : undefined;

  const apps = await ctx.apps({ date, things: things.map((t) => words(t.name, 120)), bill: !!bill });
  const before = total === undefined ? [] : (await ctx.saved(receiptKey(date, total))).filter((s) => s.entries.length && sameReceipt({ shop, number }, s));
  const rows: ReceiptRow[] = [], missing: ReceiptApp[] = [];
  const row = (id: string, app: ReceiptApp, fields: Record<string, FieldValue | undefined | "">, doubts: Record<string, string | undefined>, there?: string) => {
    const kept = Object.fromEntries(Object.entries(fields).filter((e): e is [string, FieldValue] => e[1] !== undefined && e[1] !== ""));
    const marks = Object.fromEntries(Object.entries(doubts).filter((e): e is [string, string] => !!e[1]));
    rows.push({ id, app, on: !there && !before.length, fields: kept, ...(Object.keys(marks).length ? { doubts: marks } : {}), ...(there ? { there } : {}) });
  };
  /** The amount in an app's own currency, or nothing and why when the receipt has another one. */
  const inOwn = (app: ReceiptApp, amount: number | undefined, doubt = ""): { amount?: number; doubt?: string } => {
    const own = apps[app]?.currency ?? "";
    if (amount !== undefined && currency && own && currency !== own) return { doubt: `The receipt says ${amount} ${currency}. ${RECEIPT_APPS[app].name} counts in ${own}` };
    return { ...(amount === undefined ? {} : { amount }), doubt: doubt || (amount !== undefined && unsure.has("currency") ? "Not sure of the currency" : "") };
  };

  if (total !== undefined) {
    if (!apps.spending) missing.push("spending");
    else {
      const back = o.moneyBack === true, a = inOwn("spending", total, totalDoubt);
      const what = words(o.what, 120) || shop || "Receipt", given = words(o.category, 60).toLowerCase();
      const same = a.amount === undefined ? [] : apps.spending.entries.filter((e) => e.amount === a.amount && !!e.moneyBack === back && daysApart(e.date, date) <= 1);
      // The same amount within a day is the same cost when its words fit, or when nothing says what it was.
      const there = same.find((e) => !e.what || alike(e.what, `${what} ${shop}`));
      row("cost", "spending", { what, amount: a.amount, date, category: apps.spending.categories.find((c) => c.toLowerCase() === given), moneyBack: back || undefined },
        { amount: a.doubt || (same[0] && !there ? `“${same[0].what}” cost the same that day` : ""), what: unsure.has("what") || (!words(o.what, 120) && unsure.has("shop")) ? HARD : "" },
        there && `${there.what || "A cost"}, ${there.date}`);
    }
  }
  if (things.length && !apps.belongings) missing.push("belongings");
  else things.forEach((t, i) => {
    const name = words(t.name, 120), doubtful = new Set(list(t.unsure)), hard = (f: string) => (doubtful.has(f) ? HARD : "");
    const serial = words(t.serial, 120), a = inOwn("belongings", money(t.price), hard("price"));
    const there = apps.belongings?.things.find((x) => (serial && x.serial === serial) || (alike(x.name, name) && !!x.bought && daysApart(x.bought, date) <= 1));
    row(`thing-${i + 1}`, "belongings", { name, price: a.amount, bought: date, from: shop, warrantyMonths: whole(t.warrantyMonths, 600), returnDays: whole(t.returnDays, 1000), maker: words(t.maker, 120), model: words(t.model, 120), serial },
      { name: hard("name"), price: a.doubt, warrantyMonths: hard("warrantyMonths"), returnDays: hard("returnDays"), model: hard("model"), serial: hard("serial"), maker: hard("maker") },
      there && (there.bought ? `${there.name}, bought ${there.bought}` : there.name));
  });
  if (bill) {
    if (!apps.bills) missing.push("bills");
    else {
      const name = words(bill.name, 60) || shop.slice(0, 60) || "Bill", doubtful = new Set(list(bill.unsure)), hard = (f: string) => (doubtful.has(f) ? HARD : "");
      const a = inOwn("bills", money(bill.amount) ?? total, hard("amount") || (money(bill.amount) === undefined ? totalDoubt : ""));
      const every = billRhythm ?? { every: 1, unit: "month" as const, text: "1 month" };
      const given = isDay(bill.next) && bill.next > today ? bill.next : undefined;
      const there = apps.bills.bills.find((b) => !b.over && alike(b.name, name));
      row("bill", "bills", { name, amount: a.amount, howOften: every.text, next: given ?? nextPayment(date, every.every, every.unit, today) },
        { name: hard("name"), amount: a.doubt, howOften: billRhythm ? hard("howOften") : "The receipt does not say how often", next: given ? hard("next") : "Worked out from the receipt's date" },
        there?.name);
    }
  }
  return {
    id: ctx.id, ...(total === undefined ? {} : { key: receiptKey(date, total) }), shop, date, ...(dateDoubt && rows.some((x) => x.app !== "bills") ? { dateDoubt } : {}), ...(number ? { number } : {}), rows,
    ...(before.length ? { savedBefore: before[before.length - 1]!.at } : {}),
    currency: Object.fromEntries((Object.keys(RECEIPT_APPS) as ReceiptApp[]).flatMap((a) => (apps[a]?.currency ? [[a, apps[a]!.currency]] : []))),
    ...(apps.spending ? { categories: apps.spending.categories } : {}), ...(missing.length ? { missing } : {}),
  };
}

/** What the model is told: the card is up, what is on it, and that saving is the person's. */
export function reviewText(r: ReceiptReview): string {
  const name = (a: ReceiptApp) => RECEIPT_APPS[a].name;
  const doubts = r.rows.reduce((n, x) => n + Object.keys(x.doubts ?? {}).length, r.dateDoubt ? 1 : 0), there = r.rows.filter((x) => x.there);
  return [
    r.rows.length ? `The person now has this as a card in the chat, with ${r.rows.length === 1 ? "1 entry" : `${r.rows.length} entries`} to check. Nothing is saved. Their press on the card saves it, so do not add these entries yourself.` : "There is nothing to save.",
    ...(r.savedBefore ? ["This receipt was saved before, so nothing on the card is ticked."] : []),
    ...there.map((x) => `Already in ${name(x.app)}: ${x.there}.`),
    ...(doubts ? [`${doubts === 1 ? "1 value is" : `${doubts} values are`} marked to check.`] : []),
    ...(r.missing?.length ? [`Not installed, so left out: ${r.missing.map(name).join(", ")}.`] : []),
    ...(r.rows.length ? ["Say in one short sentence that it is ready to check, and name only what is marked or already there."] : []),
  ].join(" ");
}

/** A review as its step kept it, or nothing when the step holds none (it failed, or its answer was cut). */
export function reviewOf(step: { action?: string; status: string; output?: unknown }): ReceiptReview | undefined {
  if (step.action !== RECEIPT_REVIEW || step.status !== "ok" || !isObj(step.output)) return undefined;
  const r = step.output.review;
  return isObj(r) && typeof r.id === "string" && Array.isArray(r.rows) && isObj(r.currency) ? (r as unknown as ReceiptReview) : undefined;
}

/** How to use it, told once beside the tools that would save each entry without a review. */
export function receiptGuide(loaded: readonly string[], offered: readonly ActionInfo[], tool: (id: string) => string): string {
  const adds: string[] = Object.values(RECEIPT_APPS).map((a) => a.add);
  return offered.some((a) => a.id === RECEIPT_REVIEW) && loaded.some((id) => adds.includes(id) || id === RECEIPT_REVIEW)
    ? `- From a receipt, an invoice or an order mail, use ${tool(RECEIPT_REVIEW)} (find it with find_tools: "review a receipt") in place of adding each entry: the person checks one card, and it notices a receipt that is in already.` : "";
}
