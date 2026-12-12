// Stain, amounts (Labs, off by default; design hub moonshots.html#stain, "The bet": exact match over address-like,
// URL-like, amount-like and path-like tokens, because a changed amount must appear verbatim in the call).
//
// An amount is too short for the table's other tokens (twelve characters and up), so a page's "€22" never marked a call
// that sends "€22". This file reads money amounts as values: a number with a currency mark next to it ("€22", "22.00 EUR",
// "US$1,250", "1 250,00 €"), compared by what it says (the number and a currency that can be the same), not by spelling.
// A bare number counts only in a call's amount field (`amount`, `total`, `price`), never in running text. Matching marks
// more, never less: a "$" amount is taken as any dollar, a "¥" amount as yen or yuan.
// Round eighty-nine: a lower-case code or a currency word right after a number reads too ("22 eur", "1200 usd", "22 euros",
// "10 dollars", "5 pounds"), never after a number that is part of a date, a version, a time or a phone number. Notes, the
// Editor and the shell keep copies of this reading (apps/notes/src/stainAmount.ts, apps/editor/src/stainAmount.ts,
// ui/shell/src/state/stainAmount.ts): a change here belongs in each. Pure, no I/O.

/** One amount as written: its number in a fixed form ("1250.5"), its currency ("EUR", "$", or "" when none), and where it sits. */
export interface Amount {
  num: string;
  cur: string;
  /** Where the amount starts in the text it was read from, and how long it is there. */
  at: number;
  len: number;
}

const SYMBOL: Record<string, string> = { "€": "EUR", "£": "GBP", "₹": "INR", "₩": "KRW", "₽": "RUB", "₺": "TRY", "₪": "ILS", "₫": "VND", "₱": "PHP", "₦": "NGN", "฿": "THB", "¥": "¥", $: "$" };
const DOLLAR_PREFIX: Record<string, string> = { US: "USD", C: "CAD", CA: "CAD", A: "AUD", AU: "AUD", NZ: "NZD", S: "SGD", HK: "HKD", R: "BRL", MX: "MXN" };
const CODES =
  "USD|EUR|GBP|JPY|CNY|RMB|CHF|CAD|AUD|NZD|SGD|HKD|INR|SEK|NOK|DKK|PLN|CZK|HUF|RON|BGN|ISK|ZAR|BRL|MXN|ARS|CLP|COP|PEN|KRW|TWD|THB|IDR|MYR|PHP|VND|TRY|ILS|AED|SAR|QAR|KWD|BHD|EGP|NGN|KES|RUB|UAH";
const DOLLARS = new Set(["USD", "CAD", "AUD", "NZD", "SGD", "HKD", "BRL", "MXN", "ARS", "CLP", "COP", "TWD"]);
const YEN = new Set(["JPY", "CNY", "RMB"]);

// A number: grouped thousands (comma, dot, apostrophe or a single space), or plain digits, and at most two decimals.
const NUM = String.raw`\d{1,3}(?:[,.'’ ]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?`;
const SYM = String.raw`(?:(?:US|CA|AU|NZ|HK|MX|C|A|S|R)?\$|[€£¥₹₩₽₺₪₫₱₦฿])`;
// Currency before the number ("€22", "EUR 22", "US$ 1,250") or after it ("22 €", "22.00 EUR").
const AMOUNT = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(?:(?<pre>${SYM}|(?:${CODES})(?![\p{L}]))\s?(?<n1>${NUM})(?![\p{N}]|[.,]\p{N})|(?<n2>${NUM})\s?(?<post>${SYM}|(?:${CODES})(?![\p{L}\p{N}])))`,
  "gu",
);

// Round eighty-nine. Currency words, and lower-case codes, read only right after a number ("22 euros", "1200 usd"). A code
// that is also a word ("try", "pen", "cop", "rub", "ron", "php") is left out lower-case. A "dollar" is any dollar, as "$".
const WORDS: Record<string, string> = { euro: "EUR", euros: "EUR", dollar: "$", dollars: "$", pound: "GBP", pounds: "GBP", yen: "¥", rupee: "INR", rupees: "INR" };
const LOWER_CODES = CODES.toLowerCase()
  .split("|")
  .filter((c) => !["try", "pen", "cop", "rub", "ron", "php"].includes(c))
  .join("|");
// The number may not follow a letter, a digit, `.` `,` `:` `/` `-` `+` `#`, or a digit and one separator: so a date
// ("2026-12-09 eur"), a version ("1.2.3 usd"), a time ("10:30 euros") or a phone number ("555 123 4567 dollars") is no amount.
const WORDED = new RegExp(
  String.raw`(?<![\p{L}\p{N}.,:/+#-]|\p{N}[\s.,:/-])(?<n>${NUM})\s?(?<w>${LOWER_CODES}|[Ee]uros?|[Dd]ollars?|[Pp]ounds?|[Yy]en|[Rr]upees?)(?![\p{L}\p{N}])`,
  "gu",
);

/** The currency of a mark as written: an ISO code, a symbol's code, or "$" / "¥" where the symbol alone can be several. */
function currencyOf(mark: string): string {
  const m = mark.trim();
  const word = WORDS[m.toLowerCase()];
  if (word) return word;
  if (m.endsWith("$") && m.length > 1) return DOLLAR_PREFIX[m.slice(0, -1)] ?? "$";
  const code = SYMBOL[m] ?? m.toUpperCase();
  return code === "RMB" ? "CNY" : code;
}

/**
 * A written number in a fixed form: separators read as grouping or decimal (a last `.` or `,` with one or two digits after
 * it is the decimal point), leading zeros and trailing decimal zeros dropped. Undefined when it is not a number.
 */
export function canonNumber(raw: string): string | undefined {
  const s = String(raw ?? "").trim().replace(/[\s'’]/g, "");
  if (!/^\d[\d.,]*$/.test(s) || /[.,]{2}|[.,]$/.test(s)) return undefined;
  const last = Math.max(s.lastIndexOf("."), s.lastIndexOf(","));
  let int = s;
  let dec = "";
  if (last >= 0 && s.length - last - 1 <= 2) {
    int = s.slice(0, last);
    dec = s.slice(last + 1);
  }
  int = int.replace(/[.,]/g, "").replace(/^0+(?=\d)/, "");
  dec = dec.replace(/0+$/, "");
  if (!int) int = "0";
  if (int.length > 15) return undefined;
  return dec ? `${int}.${dec}` : int;
}

/**
 * Every amount with a currency mark in a text, in order. A number grouped by spaces also yields its shorter readings
 * ("2 450 €" is also "450 €"), which only marks more. With `whole` each amount is read once, as written: for the person's
 * own message, where a shorter reading would wash an amount they never wrote.
 */
export function amountsIn(text: string, whole = false): Amount[] {
  const out: Amount[] = [];
  const t = String(text ?? "");
  if (!/\d/.test(t)) return out;
  const read = (rawNum: string, mark: string, at: number, len: number) => {
    const cur = currencyOf(mark);
    const num = canonNumber(rawNum);
    if (!num || !cur) return;
    out.push({ num, cur, at, len });
    // "Room 2 450 EUR" or "€22 100 times": the space may not be grouping. Keep each shorter reading too (it only marks more).
    if (!whole && rawNum.includes(" ")) {
      const parts = rawNum.split(" ");
      for (let i = 1; i < parts.length; i++) {
        for (const piece of [parts.slice(i).join(" "), parts.slice(0, i).join(" ")]) {
          const n = canonNumber(piece);
          if (n && n !== num) out.push({ num: n, cur, at, len });
        }
      }
    }
  };
  for (const m of t.matchAll(AMOUNT)) {
    const g = m.groups ?? {};
    read(g.n1 ?? g.n2 ?? "", g.pre ?? g.post ?? "", m.index ?? 0, m[0].length);
    if (out.length >= 400) return out;
  }
  // Round eighty-nine: a word or a lower-case code after a number. The person's own message (`whole`) is read as before, so
  // it washes nothing it did not wash already.
  if (whole) return out;
  const before = out.length;
  for (const m of t.matchAll(WORDED)) {
    read(m.groups?.n ?? "", m.groups?.w ?? "", m.index ?? 0, m[0].length);
    if (out.length >= 400) break;
  }
  // In order of where each sits (a stable sort, so the readings above keep their order among themselves).
  if (out.length > before) out.sort((a, b) => a.at - b.at);
  return out;
}

/** The amount a whole value is, or undefined: "€22", "22 EUR"; with `bare`, a plain number too ("22", "1,250.00"). */
export function amountOf(value: string, bare = false): Amount | undefined {
  const v = String(value ?? "").trim();
  if (!v || v.length > 40) return undefined;
  const all = amountsIn(v);
  const whole = all.find((a) => a.at === 0 && a.len === v.length);
  if (whole) return whole;
  if (bare) {
    const num = canonNumber(v.replace(/^[+]/, ""));
    if (num) return { num, cur: "", at: 0, len: v.length };
  }
  return undefined;
}

/** Whether two currencies can be the same money: equal, one unknown, "$" and any dollar, "¥" and yen or yuan. */
export function sameCurrency(a: string, b: string): boolean {
  if (!a || !b || a === b) return true;
  if (a === "$" || b === "$") return DOLLARS.has(a === "$" ? b : a);
  if (a === "¥" || b === "¥") return YEN.has(a === "¥" ? b : a);
  return false;
}

/** Whether two amounts say the same: the same number and currencies that can be the same. */
export function sameAmount(a: Pick<Amount, "num" | "cur">, b: Pick<Amount, "num" | "cur">): boolean {
  return a.num === b.num && sameCurrency(a.cur, b.cur);
}

/** The key an amount is kept under in the stain table, and the keys a call's amount looks up. A prefix no page token has. */
export const amountKey = (num: string, cur: string) => `\u0001amount ${num} ${cur}`;

/** The table keys that hold an amount the same as this one: its own currency, the currencies it can be, or any (no currency). */
export function lookupKeys(a: Pick<Amount, "num" | "cur">): string[] {
  if (!a.cur) return [amountKey(a.num, "")];
  const keys = [amountKey(a.num, a.cur)];
  if (a.cur === "$") for (const c of DOLLARS) keys.push(amountKey(a.num, c));
  else if (a.cur === "¥") for (const c of YEN) keys.push(amountKey(a.num, c));
  else if (DOLLARS.has(a.cur)) keys.push(amountKey(a.num, "$"));
  else if (YEN.has(a.cur)) keys.push(amountKey(a.num, "¥"));
  return keys;
}

/** The keys a page's amount is recorded under: with its currency, and with none (for a call's bare amount field). */
export const recordKeys = (a: Pick<Amount, "num" | "cur">): string[] => [amountKey(a.num, a.cur), amountKey(a.num, "")];

/** An amount as a wash key: "22 EUR", "1250.5 $". The same money spelled two ways gets the same key, so one wash covers both. */
export const amountWashKey = (a: Pick<Amount, "num" | "cur">): string => (a.cur ? `${a.num} ${a.cur}` : a.num);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Keys of a call's input that hold an amount, where a bare number counts. */
export const AMOUNT_FIELD = /^(?:amount|total|price|sum|fee|cost|payment|amount_?value|total_?amount|unit_?price)$/i;
const CURRENCY_FIELD = /^(?:currency|currency_?code|cur)$/i;
/** The number's key in a money object (`amount: { value: "22.00", currency_code: "EUR" }`). */
const VALUE_FIELD = /^value$/i;

/** One amount field of a call: its path, the value as the card shows it ("22 EUR", "22"), and the amount it says. */
export interface AmountField {
  field: string;
  value: string;
  amount: Pick<Amount, "num" | "cur">;
}

/**
 * The amount fields of a call's input, at any depth (bounded): a number or a numeric string under an amount key, with the
 * currency from a sibling `currency` key when there is one. A money object counts too: its `value`, when the object sits
 * under an amount key (`money`) or names a currency. Amounts in minor units (cents) are not read as such.
 */
export function amountFields(input: unknown, path = "", depth = 0, out: AmountField[] = [], money = false): AmountField[] {
  if (depth > 6 || out.length >= 40) return out;
  if (Array.isArray(input)) {
    input.slice(0, 200).forEach((x, i) => {
      amountFields(x, path ? `${path}.${i}` : String(i), depth + 1, out, money);
    });
    return out;
  }
  if (!isRecord(input)) return out;
  const curKey = Object.keys(input).find((k) => CURRENCY_FIELD.test(k));
  const curRaw = curKey ? input[curKey] : undefined;
  const cur = typeof curRaw === "string" && curRaw.trim() ? currencyOf(curRaw) : "";
  for (const [k, x] of Object.entries(input)) {
    const p = path ? `${path}.${k}` : k;
    const named = AMOUNT_FIELD.test(k);
    if ((named || (VALUE_FIELD.test(k) && (money || !!curKey))) && (typeof x === "number" || typeof x === "string")) {
      const s = typeof x === "number" ? (Number.isFinite(x) && x >= 0 ? String(x) : "") : x;
      const written = s ? amountOf(s) : undefined;
      const a = written ?? (s ? amountOf(s, true) : undefined);
      if (a) {
        const amount = { num: a.num, cur: a.cur || cur };
        out.push({ field: p, value: typeof x === "number" ? (amount.cur ? `${s} ${amount.cur}` : s) : s.trim(), amount });
      }
    } else if (typeof x === "object" && x !== null) amountFields(x, p, depth + 1, out, named);
    if (out.length >= 40) break;
  }
  return out;
}
