// Shared Stain money amount detection & canonicalization (used by Agent, Editor, Notes, and Shell).
// Pure; no I/O or framework dependencies.

/** One amount as written: its number in a fixed form ("1250.5"), its currency ("EUR", "$", or "" when none), and where it sits. */
export interface Amount {
  num: string;
  cur: string;
  at: number;
  len: number;
}

const SYMBOL: Record<string, string> = { "€": "EUR", "£": "GBP", "₹": "INR", "₩": "KRW", "₽": "RUB", "₺": "TRY", "₪": "ILS", "₫": "VND", "₱": "PHP", "₦": "NGN", "฿": "THB", "¥": "¥", $: "$" };
const DOLLAR_PREFIX: Record<string, string> = { US: "USD", C: "CAD", CA: "CAD", A: "AUD", AU: "AUD", NZ: "NZD", S: "SGD", HK: "HKD", R: "BRL", MX: "MXN" };
const CODES =
  "USD|EUR|GBP|JPY|CNY|RMB|CHF|CAD|AUD|NZD|SGD|HKD|INR|SEK|NOK|DKK|PLN|CZK|HUF|RON|BGN|ISK|ZAR|BRL|MXN|ARS|CLP|COP|PEN|KRW|TWD|THB|IDR|MYR|PHP|VND|TRY|ILS|AED|SAR|QAR|KWD|BHD|EGP|NGN|KES|RUB|UAH";
const DOLLARS = new Set(["USD", "CAD", "AUD", "NZD", "SGD", "HKD", "BRL", "MXN", "ARS", "CLP", "COP", "TWD"]);
const YEN = new Set(["JPY", "CNY", "RMB"]);

// Grouped thousands (comma, dot, apostrophe, space, NBSP, narrow NBSP, thin space), lakhs and crores as India groups them (1,00,000), or
// plain digits, and at most two decimals.
const NUM = String.raw`\d{1,2}(?:,\d{2})+,\d{3}(?:\.\d{1,2})?|\d{1,3}(?:[,.'’ \u00A0\u202F\u2009]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?`;
const SYM = String.raw`(?:(?:US|CA|AU|NZ|HK|MX|C|A|S|R)?\$|[€£¥₹₩₽₺₪₫₱₦฿])`;
const AMOUNT = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(?:(?<pre>${SYM}|(?:${CODES})(?![\p{L}]))\s?(?<n1>${NUM})(?![\p{N}]|[.,]\p{N})|(?<n2>${NUM})\s?(?<post>${SYM}|(?:${CODES})(?![\p{L}\p{N}])))`,
  "gu",
);

const WORDS: Record<string, string> = { euro: "EUR", euros: "EUR", dollar: "$", dollars: "$", pound: "GBP", pounds: "GBP", yen: "¥", rupee: "INR", rupees: "INR" };
const LOWER_CODES = CODES.toLowerCase()
  .split("|")
  .filter((c) => !["try", "pen", "cop", "rub", "ron", "php"].includes(c))
  .join("|");
const WORDED = new RegExp(
  String.raw`(?<![\p{L}\p{N}.,:/+#-]|\p{N}[\s.,:/-])(?<n>${NUM})\s?(?<w>${LOWER_CODES}|[Ee]uros?|[Dd]ollars?|[Pp]ounds?|[Yy]en|[Rr]upees?)(?![\p{L}\p{N}])`,
  "gu",
);

function currencyOf(mark: string): string {
  const m = mark.trim();
  const word = WORDS[m.toLowerCase()];
  if (word) return word;
  if (m.endsWith("$") && m.length > 1) return DOLLAR_PREFIX[m.slice(0, -1)] ?? "$";
  const code = SYMBOL[m] ?? m.toUpperCase();
  return code === "RMB" ? "CNY" : code;
}

/** A written number in a fixed form, or undefined when it is not a number. */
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

/** Every amount with a currency mark in a text, in order. */
export function amountsIn(text: string, whole = false, max = 4_000): Amount[] {
  const out: Amount[] = [];
  const t = String(text ?? "");
  if (!/\d/.test(t)) return out;
  const read = (rawNum: string, mark: string, at: number, len: number) => {
    const cur = currencyOf(mark);
    const num = canonNumber(rawNum);
    if (!num || !cur) return;
    out.push({ num, cur, at, len });
    if (!whole && /\s/.test(rawNum)) {
      const parts = rawNum.split(/\s/);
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
    if (out.length >= max) return out;
  }
  if (whole) return out;
  const before = out.length;
  for (const m of t.matchAll(WORDED)) {
    read(m.groups?.n ?? "", m.groups?.w ?? "", m.index ?? 0, m[0].length);
    if (out.length >= max) break;
  }
  if (out.length > before) out.sort((a, b) => a.at - b.at);
  return out;
}

/** The amount a whole value is ("€22", "22 EUR"); with `bare`, a plain number too ("22", "1,250.00"). */
export function amountOf(value: string, bare = false): Amount | undefined {
  const v = String(value ?? "").trim();
  if (!v || v.length > 40) return undefined;
  const whole = amountsIn(v).find((a) => a.at === 0 && a.len === v.length);
  if (whole) return whole;
  if (bare) {
    const num = canonNumber(v.replace(/^[+]/, ""));
    if (num) return { num, cur: "", at: 0, len: v.length };
  }
  return undefined;
}

/** Whether two currencies can be the same money: equal, "$" and any dollar, "¥" and yen or yuan (plus empty when `allowEmpty`). */
export function sameCurrency(a: string, b: string, allowEmpty = false): boolean {
  if (a === b || (allowEmpty && (!a || !b))) return true;
  if (a === "$" || b === "$") return DOLLARS.has(a === "$" ? b : a);
  if (a === "¥" || b === "¥") return YEN.has(a === "¥" ? b : a);
  return false;
}

/** Whether two amounts say the same: the same number and currencies that can be the same. */
export const sameAmount = (a: Pick<Amount, "num" | "cur">, b: Pick<Amount, "num" | "cur">, allowEmpty = false): boolean =>
  a.num === b.num && sameCurrency(a.cur, b.cur, allowEmpty);

let seen: { text: string; amounts: Amount[] } = { text: "", amounts: [] };

/** Where an amount value (one with a currency) stands in a text however it is written there; none for any other value. */
export function amountSpans(text: string, value: string): [number, number][] {
  const money = amountOf(value);
  if (!money || !text) return [];
  if (text !== seen.text) seen = { text, amounts: amountsIn(text) };
  const out: [number, number][] = [];
  for (const a of seen.amounts) {
    if (!sameAmount(a, money)) continue;
    if (!out.some(([f, t]) => f === a.at && t === a.at + a.len)) out.push([a.at, a.at + a.len]);
  }
  return out;
}

/** The key an amount is kept under in the stain table, and the keys a call's amount looks up. */
export const amountKey = (num: string, cur: string) => `\u0001amount ${num} ${cur}`;

/** The table keys that hold an amount the same as this one: its own currency, equivalent currencies, or any (no currency). */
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

/** An amount as a wash key: "22 EUR", "1250.5 $". */
export const amountWashKey = (a: Pick<Amount, "num" | "cur">): string => (a.cur ? `${a.num} ${a.cur}` : a.num);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Keys of a call's input that hold an amount, where a bare number counts. */
export const AMOUNT_FIELD = /^(?:amount|total|price|sum|fee|cost|payment|amount_?value|total_?amount|unit_?price)$/i;
const CURRENCY_FIELD = /^(?:currency|currency_?code|cur)$/i;
const VALUE_FIELD = /^value$/i;

export interface AmountField {
  field: string;
  value: string;
  amount: Pick<Amount, "num" | "cur">;
}

/** The amount fields of a call's input, at any depth (bounded). */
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
