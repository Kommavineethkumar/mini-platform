// Stain in the Editor, amounts written another way (Labs, off by default; round eighty-five). A copy of the reading in
// the Agent's apps/agent/src/core/stain-amount.ts, kept small: the Editor shares no package with the Agent, and a file's
// mark must find an amount the way the Agent's `holdsValue` does, so "22 €", "EUR 22.00" and "22,00 €" in a file are the
// Agent's "€22". A change to one belongs in the other (and in apps/notes/src/stainAmount.ts and ui/shell/src/state/stainAmount.ts).
//
// The canonical form is a number and a currency. The number: grouping by comma, dot, apostrophe or a space (a no-break or
// thin space too, as French text writes "1 250,00 €"), and a last `.` or `,` with one or two digits after it is the decimal
// point; so "1.200" and "1,200" are both 1200 (a third decimal digit is not read as cents), and "1,20" is 1.2. Leading
// zeros and trailing decimal zeros go ("22.00" is 22). The currency: an ISO code, a symbol's code ("€" is EUR), or "$" and
// "¥" alone where the symbol can be several; "US$" is USD. A bare "$" matches any dollar and "¥" yen or yuan, as the Agent
// matches them (it only marks more). Round eighty-nine: a lower-case code or a currency word right after a number reads too
// ("22 eur", "1200 usd", "22 euros", "10 dollars", "5 pounds"), never after a number that is part of a date, a version, a
// time or a phone number. Pure, no I/O; the text is never changed, only read.

/** One amount as written: its number in a fixed form ("1250.5"), its currency ("EUR", "$"), and where it sits in the text. */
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

// The Agent reads normalised text (a no-break or thin space is a space there); a file is read as written, so those spaces
// group thousands here too. Each is one character, so a match's place is its place in the file.
const NUM = String.raw`\d{1,3}(?:[,.'’    ]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?`;
const SYM = String.raw`(?:(?:US|CA|AU|NZ|HK|MX|C|A|S|R)?\$|[€£¥₹₩₽₺₪₫₱₦฿])`;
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

function currencyOf(mark: string): string {
  const m = mark.trim();
  const word = WORDS[m.toLowerCase()];
  if (word) return word;
  if (m.endsWith("$") && m.length > 1) return DOLLAR_PREFIX[m.slice(0, -1)] ?? "$";
  const code = SYMBOL[m] ?? m.toUpperCase();
  return code === "RMB" ? "CNY" : code;
}

/** A written number in the fixed form, or undefined when it is not one. */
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
 * Every amount with a currency mark in a text, in order, with where it sits. A number grouped by spaces also yields its
 * shorter readings at the same place ("2 450 €" is also "450 €"), as the Agent's `amountsIn` does: it only marks more.
 */
export function amountsIn(text: string): Amount[] {
  const out: Amount[] = [];
  const t = String(text ?? "");
  if (!/\d/.test(t)) return out;
  const read = (rawNum: string, mark: string, at: number, len: number) => {
    const cur = currencyOf(mark);
    const num = canonNumber(rawNum);
    if (!num || !cur) return;
    out.push({ num, cur, at, len });
    if (/\s/.test(rawNum)) {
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
    if (out.length >= 4_000) return out;
  }
  // Round eighty-nine: a word or a lower-case code after a number, as the Agent's `amountsIn` reads a page.
  const before = out.length;
  for (const m of t.matchAll(WORDED)) {
    read(m.groups?.n ?? "", m.groups?.w ?? "", m.index ?? 0, m[0].length);
    if (out.length >= 4_000) break;
  }
  // In order of where each sits (a stable sort, so the readings above keep their order among themselves).
  if (out.length > before) out.sort((a, b) => a.at - b.at);
  return out;
}

/** The amount a whole value is ("€22", "22.00 EUR"), or undefined; a bare number is not one. */
export function amountOf(value: string): Amount | undefined {
  const v = String(value ?? "").trim();
  if (!v || v.length > 40) return undefined;
  return amountsIn(v).find((a) => a.at === 0 && a.len === v.length);
}

/** Whether two currencies can be the same money: equal, "$" and any dollar, "¥" and yen or yuan. */
export function sameCurrency(a: string, b: string): boolean {
  if (a === b) return true;
  if (a === "$" || b === "$") return DOLLARS.has(a === "$" ? b : a);
  if (a === "¥" || b === "¥") return YEN.has(a === "¥" ? b : a);
  return false;
}

/** Whether two amounts say the same: the same number and currencies that can be the same. */
export const sameAmount = (a: Pick<Amount, "num" | "cur">, b: Pick<Amount, "num" | "cur">): boolean => a.num === b.num && sameCurrency(a.cur, b.cur);

let seen: { text: string; amounts: Amount[] } = { text: "", amounts: [] };

/** Where an amount value (one with a currency) stands in a text however it is written there; none for any other value. */
export function amountSpans(text: string, value: string): [number, number][] {
  const money = amountOf(value);
  if (!money || !text) return [];
  // One text is read for many values (every marked value of a file): its amounts are read once.
  if (text !== seen.text) seen = { text, amounts: amountsIn(text) };
  const out: [number, number][] = [];
  for (const a of seen.amounts) {
    if (!sameAmount(a, money)) continue;
    if (!out.some(([f, t]) => f === a.at && t === a.at + a.len)) out.push([a.at, a.at + a.len]);
  }
  return out;
}
